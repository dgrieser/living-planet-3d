/** Turns the baked volumes of a chunk into drawable houses off the main thread. */
import { loadBundle } from '../../core/bundle.js';
import { CHUNK, DETAIL_CELL, OPENING } from './format.js';
import { STYLE, createFootprints, estimateGround, insideRing, randomOf, readBuildings } from './parse.js';
import { mend } from './mend.js';
import { houseSign } from './names.js';
import { known } from './known.js';
import { lookOf, roofLook } from './look.js';
import { planFacades, writeCell } from './facade.js';
import { buildArch, planArches } from './arch.js';
import { buildKvist, planKviste } from './kvist.js';
import { analyseRoofs, facet, planDormers, planRoofCells } from './roofs.js';
import { createDetails } from './details.js';
import { Column, Mesh, triangulate } from './mesh.js';

let layers = {};
let details = null;
/** The last planned chunks: the details of one are asked for cell by cell. */
const plans = new Map();
const KEEP = 4;

/** Vector to the nearest road from a place in the chunk, from the road product if there is one. */
async function loadRoads(url) {
  const bundle = await loadBundle(url).catch(() => null);
  if (!bundle?.data.px) return null;
  const { px, pz, pMat } = bundle.data;
  const SIZE = 24;
  const cells = new Map();
  for (let i = 0; i < px.length; i++) {
    if (pMat[i] > 4) continue; // carriageways and pavements
    const key = Math.floor(pz[i] / SIZE) * 256 + Math.floor(px[i] / SIZE);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(px[i], pz[i]);
  }
  return (x, z) => {
    const cx = Math.floor(x / SIZE);
    const cz = Math.floor(z / SIZE);
    let best = null;
    let least = 60 * 60;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const list = cells.get((cz + dz) * 256 + cx + dx) ?? [];
        for (let i = 0; i < list.length; i += 2) {
          const d = (list[i] - x) ** 2 + (list[i + 1] - z) ** 2;
          if (d < least) { least = d; best = [list[i] - x, list[i + 1] - z]; }
        }
      }
    }
    return best;
  };
}

async function planChunk({ key, base, area, skip, local, pageOffset }) {
  if (plans.has(key)) {
    const plan = plans.get(key);
    plans.delete(key);
    plans.set(key, plan);
    return plan;
  }
  const loadHouses = async () => (local && await loadBundle(local).catch(() => null)) || loadBundle(`${base}buildings/${key}.bin.gz`);
  const [bundle, toRoad] = await Promise.all([loadHouses(), loadRoads(`${base}roads/${key}.bin.gz`)]);
  if (!bundle) return null;
  const buildings = readBuildings(bundle);
  const [cx, cz] = key.split('_').map(Number);
  const footprints = createFootprints(buildings);
  estimateGround(buildings);
  for (const b of buildings) mend(b, footprints);
  for (const b of buildings) {
    const own = known(area, b.x + cx * CHUNK, b.z + cz * CHUNK);
    b.hidden = own?.hidden || ((b.flags & 16) !== 0 && skip.includes(b.name));
    if (own?.open) b.open = true;
    if (b.hidden) continue;
    const rnd = randomOf(b.seed * 977 + b.id);
    if (own) b.style = own.style ?? b.style;
    const look = lookOf(b, rnd, area === 'fanoe', own, b.z + cz * CHUNK);
    if (area === 'fanoe') look.sign = houseSign(b.name, b.x + cx * CHUNK, b.z + cz * CHUNK);
    if (own?.store) look.store = own.store;
    b.look = look;
    analyseRoofs(b, look, footprints);
    planFacades(b, look, rnd, footprints, toRoad);
    b.arches = planArches(b, look, footprints);
    b.kviste = planKviste(b, look, rnd);
    b.dormers = planDormers(b, look, rnd);
    planRoofCells(b, look, rnd);
  }
  const plan = { buildings, footprints, pageOffset };
  plans.set(key, plan);
  if (plans.size > KEEP) plans.delete(plans.keys().next().value);
  return plan;
}

const rgb = (c) => Math.round(c[0]) + Math.round(c[1]) * 256 + Math.round(c[2]) * 65536;

/** Walls and roofs of all buildings with the tables of their faces and openings. */
function buildShell({ buildings, footprints, pageOffset }) {
  const mesh = new Mesh();
  const faces = new Column(Float32Array, 4096);
  const cells = new Column(Uint8Array, 4096);
  const lights = [];
  const rows = new Map();
  let count = 0;
  const face = ({ layer, tint, tint2 = [120, 118, 112], gable = null, flags = 0, seed = 0, plinth = 0, grid = null, width = 0 }) => {
    let first = -1;
    if (grid?.cells) {
      first = cells.length / 8;
      const at = cells.reserve(grid.cells.length); // may replace the array
      cells.array.set(grid.cells, at);
    }
    const own = layers[layer] ?? 0;
    const row = [];
    const above = gable ? Math.min(1023, Math.round(gable.from / 0.05)) : 0;
    row.push(
      grid?.bw ?? 1, grid?.fh ?? 60, grid?.u0 ?? 0, grid?.v0 ?? 0,
      first, grid ? grid.bays + grid.rows * 256 : 0, grid?.h0 ?? 60, width,
      own + (gable ? layers[gable.layer] ?? own : own) * 32 + flags * 1024, rgb(tint), rgb(gable ? gable.tint : tint2), (seed & 255) + Math.min(63, Math.round(plinth / 0.05)) * 256 + above * 16384,
    );
    // surfaces without openings share their row
    const key = first < 0 ? row.join() : '';
    if (key && rows.has(key)) return rows.get(key);
    faces.push(...row);
    if (key) rows.set(key, count);
    return count++;
  };
  const spans = [];
  const add = (b, rings, point, n, id, survey) => {
    const first = mesh.count;
    for (const ring of rings) {
      for (const [u, v] of ring) {
        const p = point(u, v);
        mesh.vertex(p[0] + b.x, p[1] + b.y, p[2] + b.z, u, v, n, id);
      }
    }
    if (survey) spans.push({ first, end: mesh.count, b, survey });
    for (const i of triangulate(rings)) mesh.index.push(first + i);
  };
  const flat = (b, points, look) => {
    const f = facet(points);
    const first = mesh.count;
    const id = face({ ...look, seed: b.seed & 255 });
    f.ring.forEach(([u, v], i) => mesh.vertex(points[i][0] + b.x, points[i][1] + b.y, points[i][2] + b.z, u, v, f.n, id));
    for (const i of triangulate([f.ring])) mesh.index.push(first + i);
  };

  /** Lets shapes in the coordinates of a building be drawn into the shell; `paint` sets the face they belong to, with an opening in a bay of `width`. */
  const inside = (b) => ({
    id: 0,
    index: mesh.index,
    get count() { return mesh.count; },
    vertex(x, y, z, u, v, n) { return mesh.vertex(x + b.x, y + b.y, z + b.z, u, v, n, this.id); },
    quad: Mesh.prototype.quad,
    paint: (target, tint, layer, opening = null, width = 0) => {
      let grid = null;
      if (opening) {
        const cellsOf = new Uint8Array(8);
        writeCell(cellsOf, 0, b.seed & 255, opening);
        grid = { bw: width, fh: 60, u0: 0, v0: 0, h0: 60, bays: 1, rows: 1, cells: cellsOf };
      }
      target.id = face({ layer, tint, seed: b.seed & 255, grid });
    },
  });

  for (const b of buildings) {
    if (b.hidden) continue;
    const { look } = b;
    for (const arch of b.arches) {
      const target = inside(b);
      buildArch(target, b, look, arch, target.paint);
    }
    for (const dormer of b.kviste) {
      const target = inside(b);
      buildKvist(target, b, look, dormer, target.paint);
    }
    for (const wall of b.walls) {
      const { grid } = wall;
      // boards or slates above the eaves
      const from = grid.v0 + grid.h0 + (Math.round((b.eave - grid.v0 - grid.h0) / grid.fh)) * grid.fh - 0.12;
      const above = look.gable?.above === undefined ? from : b.eave + look.gable.above;
      const gable = look.gable && wall.top > b.eave + 1.6 && above > 1.5 ? { ...look.gable, from: above } : null;
      add(b, [wall.ring, ...wall.holes], wall.point, wall.n, face({
        ...(look.ends && wall.top > b.eave + 1.6 ? look.ends : { layer: look.layer, tint: look.tint }), tint2: look.tint2, gable, flags: look.flags, seed: b.seed, plinth: look.plinth > 0.12 && !look.shopFront && wall.bottom <= 0 ? look.floor * 0.92 : 0, grid, width: wall.width,
      }), wall.survey);
      for (const o of grid.openings) {
        if (o.type !== OPENING.shop) continue;
        const p = wall.point(o.x, o.y + o.h * 0.6, 0.6);
        lights.push(p[0] + b.x, p[1] + b.y, p[2] + b.z);
      }
    }
    for (const roof of b.roofs) {
      const own = roofLook(b, roof);
      const id = face({ ...own, layer: own.scan ?? own.layer, seed: b.seed & 255, grid: roof.grid, width: 0 });
      if (roof.pieces) {
        // the holes go with the piece they lie in
        const free = new Set(roof.holes);
        for (const ring of roof.pieces) {
          const holes = [...free].filter((h) => insideRing(ring, ...h[0]));
          for (const h of holes) free.delete(h);
          add(b, [ring, ...holes], roof.point, roof.n, id, roof.survey);
        }
      } else add(b, [roof.outline, ...roof.holes], roof.point, roof.n, id, roof.survey);
      if (b.style === STYLE.canopy) {
        // seen from below and from the side as well
        const t = 0.16;
        const board = { layer: 'wood_planks', tint: look.roof.board };
        flat(b, roof.points.map((p) => [p[0], p[1] - t, p[2]]).reverse(), board);
        for (const e of roof.edges) if (e.length > 0.05) flat(b, [[e.a[0], e.a[1] - t, e.a[2]], [e.b[0], e.b[1] - t, e.b[2]], e.b, e.a], board);
      }
    }
    for (const part of b.dormers) {
      let grid = null;
      if (part.window) {
        const w = part.window.w + 0.4;
        const cellsOf = new Uint8Array(8);
        writeCell(cellsOf, 0, b.seed & 255, { type: OPENING.window, w: part.window.w, h: part.window.h, sill: 0.24, sashes: part.window.w > 1.1 ? 2 : look.window.sashes, muntins: look.window.muntins, frame: look.window.frame, curtain: 1 + (b.seed % 3) });
        grid = { bw: w, fh: 60, u0: 0, v0: 0, h0: 60, bays: 1, rows: 1, cells: cellsOf };
      }
      if (part.wall) flat(b, part.points, { ...part.face, grid });
      else {
        const own = part.lid ? { layer: 'bitumen', tint: [92, 92, 92] } : roofLook(b, part.roof);
        flat(b, part.points, { ...own, layer: own.scan ?? own.layer });
      }
    }
  }
  const geometry = mesh.finish();
  if (spans.length) {
    const uv = geometry.survey = new Uint16Array(mesh.count * 4);
    const p = geometry.position;
    for (const { first, end, b, survey: { uv: s, bounds } } of spans) {
      for (let i = first; i < end; i++) {
        const x = p[3 * i] - b.x;
        const y = p[3 * i + 1] - b.y;
        const z = p[3 * i + 2] - b.z;
        for (const k of [0, 4]) {
          const value = s[k] * x + s[k + 1] * y + s[k + 2] * z + s[k + 3];
          // Overhangs may extend beyond the photographed roof perimeter.
          const axis = k / 4;
          const texel = Math.max(bounds[axis], Math.min(bounds[axis + 2], value * 1024));
          uv[4 * i + axis] = Math.round(texel * (65535 / 1024));
        }
        uv[4 * i + 2] = s[8] + pageOffset; // zero is reserved for untextured triangles
      }
    }
  }
  let low = Infinity;
  let high = -Infinity;
  for (let i = 1; i < geometry.position.length; i += 3) {
    low = Math.min(low, geometry.position[i]);
    high = Math.max(high, geometry.position[i]);
  }
  return { geometry, faces: faces.finish(), cells: cells.finish(), low, high, footprints: footprints.pack(), lights: Float32Array.from(lights), count: buildings.length };
}

function buildDetails({ buildings }, level, ix, iz) {
  const size = DETAIL_CELL[level];
  const mesh = new Mesh({ tint: true });
  const last = CHUNK / size - 1;
  const cell = (v) => Math.min(last, Math.max(0, Math.floor(v / size)));
  for (const b of buildings) if (!b.hidden && cell(b.x) === ix && cell(b.z) === iz) details.build(level, mesh, b, b.look);
  return mesh.count ? { geometry: mesh.finish() } : null;
}

const buffersOf = (o) => Object.values(o ?? {}).flatMap((v) => (ArrayBuffer.isView(v) ? [v.buffer] : v && typeof v === 'object' ? buffersOf(v) : []));

self.onmessage = async ({ data: job }) => {
  try {
    if (job.layers) {
      layers = job.layers;
      details = createDetails(layers, job.area);
    }
    const plan = await planChunk(job);
    const result = plan && (job.kind === 'shell' ? buildShell(plan) : buildDetails(plan, job.level, job.ix, job.iz));
    self.postMessage({ result }, buffersOf(result));
  } catch (error) {
    self.postMessage({ error: String(error?.stack ?? error) });
  }
};
