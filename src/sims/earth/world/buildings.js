/**
 * The buildings of the area: real volumes (tools/earth-pipeline/PRODUCTS.md, buildings/) dressed as houses.
 *
 * Every chunk of 1024 m is one draw of walls and roofs whose windows, doors and shop fronts live in the shader (houses/material.js).
 * Within a few hundred metres the overhangs, chimneys, parapets and balconies are added in squares of 512 m, within a hundred
 * metres gutters, sills, steps, awnings … in squares of 128 m. Workers build all geometry (houses/worker.js).
 */
import { detailTier } from '../core/quality.js';
import * as THREE from 'three/webgpu';
import { CASCADE_LAYER } from '../sky/shadows.js';
import { LAMP_COLOR } from '../sky/lamps.js';
import { CHUNK, DETAIL_CELL } from './houses/format.js';
import { createHouseTables } from './houses/tables.js';
import { createHouseMaterials } from './houses/material.js';
import { createSurvey } from './houses/survey.js';
import { advanceFade } from './lod.js';

/** Ranges (m) of the shell and of the two levels of detail; shadow cascades that show these details; pages of the tables. */
export const HOUSE_DETAIL = {
  low: { shell: 3000, middle: 150, near: 40, cascades: { middle: 0, near: 0 }, faces: 7, cells: 12 },
  medium: { shell: 4500, middle: 210, near: 50, cascades: { middle: 1, near: 0 }, faces: 11, cells: 18 },
  high: { shell: 11000, middle: 480, near: 115, cascades: { middle: 2, near: 1 }, faces: 11, cells: 18 },
  ultra: { shell: 11000, middle: 700, near: 160, cascades: { middle: 2, near: 1 }, faces: 11, cells: 18 },
};
const LEVELS = ['middle', 'near'];
/** Height above ground and distance (m) up to which these shadows can be told from those of the plain volumes. */
const SHADOW_HEIGHT = { middle: 140, near: 40 };
const SHADOW_RANGE = 160;
/** minutes after midnight at which the shop windows go dark (material.js: households and shops) */
const SHOPS_CLOSE = 22 * 60 + 30;

export async function create(ctx) {
  const { world, renderer, area, env } = ctx;
  const scans = ctx.materials.get('facade');
  if (!scans) return null;
  const detail = HOUSE_DETAIL[detailTier(ctx.quality)] ?? HOUSE_DETAIL.high;
  const tables = createHouseTables(renderer, detail);
  const survey = createSurvey(ctx);
  const materials = createHouseMaterials(ctx, tables, survey);
  const layers = Object.fromEntries(scans.names.map((name, i) => [name, i]));

  // --- workers: the first one also builds the details, so that it can keep the plans of the chunks around
  const jobs = [];
  let disposed = false;
  const workers = Array.from({ length: 2 }, (_, i) => {
    const entry = { worker: new Worker(new URL('./houses/worker.js', import.meta.url), { type: 'module' }), job: null, fresh: true, first: i === 0 };
    entry.worker.onmessage = ({ data }) => {
      const { job } = entry;
      entry.job = null;
      if (data.error) console.error('earth buildings:', data.error);
      job.done(data.result ?? null);
      pump();
    };
    return entry;
  });
  function pump() {
    if (disposed) return;
    for (const w of workers) {
      if (w.job) continue;
      let best = -1;
      for (let i = 0; i < jobs.length; i++) {
        if (jobs[i].message.kind === 'details' && !w.first) continue;
        if (best < 0 || jobs[i].priority < jobs[best].priority) best = i;
      }
      if (best < 0) continue;
      w.job = jobs.splice(best, 1)[0];
      w.worker.postMessage(w.fresh ? { ...w.job.message, layers } : w.job.message);
      w.fresh = false;
    }
  }
  function request(message, priority, done) {
    const pageOffset = ctx.sources.survey?.buildings?.[message.key];
    const local = pageOffset == null ? null : `${ctx.sources.survey.base}buildings/${message.key}.bin.gz`;
    const job = { message: { base: ctx.sources.base, local, pageOffset, area: ctx.areaId, skip, ...message }, priority, done };
    jobs.push(job);
    return job;
  }
  function cancel(job) {
    const i = jobs.indexOf(job);
    if (i >= 0) jobs.splice(i, 1);
    return i >= 0;
  }

  // --- chunks: all places of the grid that touch the area's tiles ---------------------------------------------------------------
  const { tiles13 } = area;
  const n = 2 ** 13;
  const corner = (x, y) => ctx.frame.fromLonLat((x / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI, 0);
  const west = corner(tiles13.x0, tiles13.y0);
  const east = corner(tiles13.x1 + 1, tiles13.y1 + 1);
  const chunks = [];
  for (let cz = Math.floor(west[2] / CHUNK); cz <= Math.floor(east[2] / CHUNK); cz++) {
    for (let cx = Math.floor(west[0] / CHUNK); cx <= Math.floor(east[0] / CHUNK); cx++) {
      chunks.push({ key: `${cx}_${cz}`, cx, cz, state: 'new', distance: Infinity, refused: 0, slim: false, job: null, cells: new Map(), mesh: null, footprints: null });
    }
  }
  /** names of the buildings that landmarks.js draws */
  let skip = [];

  function geometryOf({ position, coord, normal, tint, index, survey: uv }) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('coord', new THREE.BufferAttribute(coord, tint ? 2 : 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
    if (tint) geometry.setAttribute('tint', new THREE.BufferAttribute(tint, 4, true));
    if (!tint && survey) geometry.setAttribute('surveyUv', new THREE.BufferAttribute(uv ?? new Uint16Array((position.length / 3) * 4), 4, true));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    return geometry;
  }
  function add(chunk, geometry, material, name) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.userData.fade = 0;
    mesh.position.set(chunk.cx * CHUNK, 0, chunk.cz * CHUNK);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    world.add(mesh);
    return mesh;
  }

  function unload(chunk, state) {
    for (const [key, cell] of chunk.cells) removeCell(chunk, key, cell);
    world.remove(chunk.mesh);
    chunk.mesh.geometry.dispose();
    tables.remove(chunk.place);
    Object.assign(chunk, { mesh: null, footprints: null, lights: null, state, refused: chunk.distance });
    lampsDirty = true;
  }

  /** The graphics card has its copy: the arrays in memory are not needed any more. */
  function slim(mesh) {
    const { attributes, index } = mesh.geometry;
    const list = [...Object.values(attributes), index];
    const { backend } = renderer;
    // asking with get() for something unknown would create an empty entry, which the WebGL backend then takes for the finished buffer
    if (!list.every((a) => backend.has(a) && (backend.get(a).buffer || backend.get(a).bufferGPU))) return false;
    for (const a of list) a.array = new a.array.constructor(0);
    return true;
  }

  let lampsDirty = false;
  function received(chunk, result) {
    chunk.job = null;
    if (disposed) return;
    if (!result || !result.geometry.index.length) { chunk.state = 'empty'; return; }
    const { geometry, faces, cells, footprints, lights } = result;
    let place = tables.add(faces, cells);
    while (!place) {
      // the farthest chunk makes room
      const farthest = chunks.reduce((best, c) => (c.mesh && c.distance > (best?.distance ?? chunk.distance) ? c : best), null);
      if (!farthest) break;
      unload(farthest, 'full');
      place = tables.add(faces, cells);
    }
    if (!place) { chunk.state = 'full'; return; }
    chunk.place = place;
    const { coord } = geometry;
    for (let i = 2; i < coord.length; i += 3) coord[i] += place.face;
    chunk.fade = 0;
    chunk.mesh = add(chunk, geometryOf(geometry), materials.shell, 'houses');
    chunk.mesh.castShadow = true;
    chunk.mesh.receiveShadow = true;
    chunk.footprints = { ...footprints, grid: gridOf(footprints) };
    chunk.lights = lights;
    chunk.state = 'ready';
    chunk.slim = false;
    lampsDirty = true;
  }

  function gridOf({ bounds }) {
    const grid = new Map();
    for (let i = 0; i < bounds.length / 4; i++) {
      for (let z = Math.floor(bounds[i * 4 + 1] / 32); z <= Math.floor(bounds[i * 4 + 3] / 32); z++) {
        for (let x = Math.floor(bounds[i * 4] / 32); x <= Math.floor(bounds[i * 4 + 2] / 32); x++) {
          const key = z * 256 + x;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(i);
        }
      }
    }
    return grid;
  }

  // --- details -------------------------------------------------------------------------------------------------------------------
  function streamDetails(chunk, eye, height, dt) {
    for (const level of LEVELS) {
      const size = DETAIL_CELL[level];
      const range = detail[level];
      const count = CHUNK / size;
      const distanceOf = (ix, iz) => Math.hypot(
        Math.max(0, Math.abs(eye.x - chunk.cx * CHUNK - (ix + 0.5) * size) - size / 2), Math.max(0, Math.abs(eye.z - chunk.cz * CHUNK - (iz + 0.5) * size) - size / 2), height,
      );
      const preload = range * 1.25;
      if (chunk.distance < preload && height < preload) {
        const ox = Math.floor((eye.x - chunk.cx * CHUNK) / size);
        const oz = Math.floor((eye.z - chunk.cz * CHUNK) / size);
        const reach = Math.ceil(preload / size);
        for (let iz = Math.max(0, oz - reach); iz <= Math.min(count - 1, oz + reach); iz++) {
          for (let ix = Math.max(0, ox - reach); ix <= Math.min(count - 1, ox + reach); ix++) {
            const key = `${level}${ix}_${iz}`;
            const distance = distanceOf(ix, iz);
            if (chunk.cells.has(key) || distance > preload) continue;
            const cell = { level, ix, iz, distance, meshes: null, job: null };
            chunk.cells.set(key, cell);
            cell.job = request({ kind: 'details', key: chunk.key, level, ix, iz }, distance * 0.5, (result) => {
              cell.job = null;
              if (disposed || chunk.cells.get(key) !== cell || !result) return;
              const geometry = geometryOf(result.geometry);
              const mesh = add(chunk, geometry, materials[level], `house details ${level}`);
              mesh.receiveShadow = true;
              const shadow = add(chunk, geometry, materials.shadow, `house detail shadows ${level}`);
              shadow.castShadow = true;
              cell.meshes = [mesh, shadow];
            });
          }
        }
      }
      for (const [key, cell] of chunk.cells) {
        if (cell.level !== level) continue;
        cell.distance = distanceOf(cell.ix, cell.iz);
        if (cell.job) cell.job.priority = cell.distance * 0.5;
        if (cell.meshes) {
          const [mesh, shadow] = cell.meshes;
          mesh.visible = cell.distance < range;
          mesh.userData.fade = advanceFade(mesh.userData.fade, dt, ctx.state.fast);
          const cascades = detail.cascades[level];
          shadow.layers.mask = ((1 << cascades) - 1) << CASCADE_LAYER;
          shadow.visible = cascades > 0 && mesh.userData.fade > 0.5 && cell.distance < Math.min(range, ctx.quality.cascades > 3 ? SHADOW_RANGE : SHADOW_RANGE * 0.4) && height < SHADOW_HEIGHT[level];
        }
        if (cell.distance > range * 1.4 + 60) removeCell(chunk, key, cell);
      }
    }
  }
  function removeCell(chunk, key, cell) {
    if (cell.job) cancel(cell.job);
    if (cell.meshes) {
      world.remove(...cell.meshes);
      cell.meshes[0].geometry.dispose();
    }
    chunk.cells.delete(key);
  }

  /** The shop windows shed light on the pavement until they go dark. */
  let shopsLit = null;
  function updateShops() {
    const minutes = env.localMinutes.value;
    const lit = env.night.value > 0.05 && minutes > 420 && minutes < SHOPS_CLOSE;
    if (!lampsDirty && lit === shopsLit) return;
    lampsDirty = false;
    shopsLit = lit;
    const list = [];
    if (lit) {
      for (const { lights, cx, cz } of chunks) {
        for (let i = 0; i < (lights?.length ?? 0); i += 3) list.push({ x: lights[i] + cx * CHUNK, y: lights[i + 1], z: lights[i + 2] + cz * CHUNK, color: LAMP_COLOR.window, kcd: 0.03 });
      }
    }
    ctx.lamps.set('shop windows', list);
  }

  /** The building that covers a place: its index within the chunk and the chunk, or null. */
  function buildingAt(x, z) {
    // a building belongs to the chunk of its centre and may reach into the next one
    for (const chunk of chunks) {
      if (!chunk.footprints) continue;
      const lx = x - chunk.cx * CHUNK;
      const lz = z - chunk.cz * CHUNK;
      if (lx < -150 || lz < -150 || lx > CHUNK + 150 || lz > CHUNK + 150) continue;
      const { bounds, first, edges, grid } = chunk.footprints;
      for (const i of grid.get(Math.floor(lz / 32) * 256 + Math.floor(lx / 32)) ?? []) {
        if (lx < bounds[i * 4] || lz < bounds[i * 4 + 1] || lx > bounds[i * 4 + 2] || lz > bounds[i * 4 + 3]) continue;
        let inside = false;
        for (let e = first[i] * 4; e < first[i + 1] * 4; e += 4) {
          const az = edges[e + 1];
          const bz = edges[e + 3];
          if (az > lz !== bz > lz && lx < ((edges[e + 2] - edges[e]) * (lz - az)) / (bz - az) + edges[e]) inside = !inside;
        }
        if (inside) return { chunk: chunk.key, index: i };
      }
    }
    return null;
  }

  /**
   * The nearest house wall within `range` (≤ 32 m) of a place outside the houses, or null: the point on the wall, the unit vector from
   * it towards the place and the distance.
   */
  function nearestFacade(x, z, range = 10) {
    let best = null;
    let distance = range;
    for (const chunk of chunks) {
      if (!chunk.footprints) continue;
      const lx = x - chunk.cx * CHUNK;
      const lz = z - chunk.cz * CHUNK;
      if (lx < -150 || lz < -150 || lx > CHUNK + 150 || lz > CHUNK + 150) continue;
      const { bounds, first, edges, grid } = chunk.footprints;
      for (let gz = Math.floor((lz - range) / 32); gz <= Math.floor((lz + range) / 32); gz++) {
        for (let gx = Math.floor((lx - range) / 32); gx <= Math.floor((lx + range) / 32); gx++) {
          for (const i of grid.get(gz * 256 + gx) ?? []) {
            if (lx < bounds[i * 4] - distance || lz < bounds[i * 4 + 1] - distance || lx > bounds[i * 4 + 2] + distance || lz > bounds[i * 4 + 3] + distance) continue;
            for (let e = first[i] * 4; e < first[i + 1] * 4; e += 4) {
              const dx = edges[e + 2] - edges[e];
              const dz = edges[e + 3] - edges[e + 1];
              const t = Math.max(0, Math.min(1, ((lx - edges[e]) * dx + (lz - edges[e + 1]) * dz) / (dx * dx + dz * dz || 1)));
              const px = edges[e] + dx * t;
              const pz = edges[e + 1] + dz * t;
              const d = Math.hypot(lx - px, lz - pz);
              if (d >= distance) continue;
              distance = d;
              best = { x: x - lx + px, z: z - lz + pz, nx: (lx - px) / (d || 1), nz: (lz - pz) / (d || 1), distance: d };
            }
          }
        }
      }
    }
    return best;
  }

  let idle = false;
  const stats = { chunks: 0, cells: 0, triangles: 0 };
  return {
    stats, materials,
    get idle() { return idle; },
    /** Is there a house at (x, z) of the area frame? Knows the loaded chunks. */
    insideBuilding: (x, z) => buildingAt(x, z) !== null,
    buildingAt,
    nearestFacade,
    update({ eye, agl, dt }) {
      if (!ctx.state.hero) { idle = true; return; }
      if (!skip.length && ctx.modules?.landmarks?.draws) {
        skip = ['St.-Andreas-Kirche', 'Wartturm', 'Sønderho Mølle', 'Sønderho Kirke', 'Nordby Kirke', ...(ctx.modules.landmarks.names ?? [])].filter((name) => ctx.modules.landmarks.draws(name));
      }
      const height = Math.max(0, agl);
      if (survey) stats.atlases = survey.update(eye, height, dt);
      materials.ranges.middle.value = detail.middle;
      materials.ranges.near.value = detail.near;
      let waiting = 0;
      // from the ground the far towns stand behind the near houses and trees
      const sight = detail.shell * Math.min(1, 0.55 + height / 220);
      stats.chunks = stats.cells = stats.triangles = 0;
      for (const chunk of chunks) {
        chunk.distance = Math.hypot(Math.max(0, Math.abs(eye.x - (chunk.cx + 0.5) * CHUNK) - CHUNK / 2), Math.max(0, Math.abs(eye.z - (chunk.cz + 0.5) * CHUNK) - CHUNK / 2));
        const reach = Math.hypot(chunk.distance, height);
        if (chunk.job && reach > detail.shell * 1.3 && cancel(chunk.job)) {
          chunk.job = null;
          chunk.state = 'new';
        }
        // turned away for want of room: try again from clearly nearer
        if (chunk.state === 'full' && chunk.distance < chunk.refused * 0.6) chunk.state = 'new';
        if (chunk.state === 'new' && reach < detail.shell) {
          chunk.state = 'loading';
          chunk.job = request({ kind: 'shell', key: chunk.key }, chunk.distance, (result) => received(chunk, result));
        }
        if (chunk.job) {
          chunk.job.priority = chunk.distance;
          waiting++;
        }
        if (!chunk.mesh) continue;
        if (reach > detail.shell * 1.3) {
          unload(chunk, 'new');
          continue;
        }
        chunk.mesh.visible = reach < sight;
        chunk.fade = advanceFade(chunk.fade, dt, ctx.state.fast);
        chunk.mesh.userData.fade = chunk.fade * (1 - THREE.MathUtils.smoothstep(reach, 0.8 * sight, sight));
        chunk.slim ||= slim(chunk.mesh);
        if (chunk.cells.size || reach < detail.middle * 1.25) streamDetails(chunk, eye, height, dt);
        for (const cell of chunk.cells.values()) {
          if (cell.job) waiting++;
          else stats.cells++;
        }
        stats.chunks++;
        stats.triangles += chunk.mesh.geometry.index.count / 3;
      }
      pump();
      updateShops();
      idle = waiting === 0 && jobs.length === 0 && (!survey || survey.idle);
    },
    dispose() {
      disposed = true;
      for (const w of workers) w.worker.terminate();
      for (const chunk of chunks) {
        if (chunk.mesh) unload(chunk, 'new');
      }
      ctx.lamps.set('shop windows', null);
      materials.dispose();
      tables.dispose();
      survey?.dispose();
    },
  };
}
