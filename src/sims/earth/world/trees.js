/**
 * The trees of the area, one by one from the inventory (tools/earth-pipeline/PRODUCTS.md, trees/).
 *
 * Near the camera they are grown models: one draw call per class of detail shows any mix of species, because the shaders read
 * the geometry from tables; with the distance a tree is drawn with fewer and larger sprays. Farther away every chunk of 1024 m
 * is one draw of impostors, photographed from the same models; beyond `quality.treeDistance` the ground shows the canopy.
 */
import { detailTier } from '../core/quality.js';
import * as THREE from 'three/webgpu';
import { CASCADE_LAYER } from '../sky/shadows.js';
import { BIN, SPECIES } from './flora/species.js';
import { createPlantTables } from './flora/tables.js';
import { createWind } from './flora/nodes.js';
import { INSTANCE_STRIDE, createPlantMaterials, sprayGeometry, woodGeometry } from './flora/materials.js';
import { createImpostors, tintJs } from './flora/impostors.js';
import { TREE_BLEND, advanceFade } from './lod.js';

const CHUNK = 1024;
const BINS = CHUNK / BIN;
/** Candidates for grown models per frame. */
const MAX_NEAR = 4096;
/** lod: distance factor of the impostors; spray: smallest size of a spray on the screen (pixels) before some are left out. */
const DETAIL = {
  // shadow: share of the sprays that cast one, larger ones instead; far: share of the trees drawn at the end of the forest
  low: { lod: 0.42, spray: 24, shadow: 0.2, far: 0.1 },
  medium: { lod: 0.6, spray: 18, shadow: 0.35, far: 0.15 },
  high: { lod: 1, spray: 12, shadow: 0.6, far: 0.28 },
  ultra: { lod: 1.5, spray: 9, shadow: 1, far: 0.4 },
};

const NEEDLES = new Set(['spruce', 'scots_pine', 'larch', 'mountain_pine', 'sitka_spruce', 'lodgepole_pine', 'douglas_fir']);

/** Patches of wood of a tree far away. */
const WOOD_FAR = 72;
/** Distance (m) at which an impostor replaces the grown tree; the shader in impostors.js uses the same formula. */
const handover = (height, radius, crowd, lod) => (Math.max(height, radius * 2) * 4.2 + 20) * (1 - crowd * 0.25) * lod;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Workers that grow models and decode chunks; models first, then the nearest chunk. */
function createPool(count) {
  const workers = Array.from({ length: count }, () => {
    const worker = new Worker(new URL('./flora/worker.js', import.meta.url), { type: 'module' });
    const entry = { worker, job: null };
    worker.onmessage = ({ data }) => {
      const { job } = entry;
      entry.job = null;
      if (data.error) console.error('earth trees:', data.error);
      job.done(data.result ?? null);
      pump();
    };
    return entry;
  });
  const waiting = [];
  let disposed = false;
  function pump() {
    if (disposed) return;
    for (const w of workers) {
      if (w.job || !waiting.length) continue;
      let best = 0;
      for (let i = 1; i < waiting.length; i++) if (waiting[i].priority < waiting[best].priority) best = i;
      w.job = waiting.splice(best, 1)[0];
      w.worker.postMessage(w.job.message);
    }
  }
  return {
    request(message, priority, done) {
      const job = { message, priority, done };
      waiting.push(job);
      pump();
      return job;
    },
    cancel(job) {
      const i = waiting.indexOf(job);
      if (i >= 0) waiting.splice(i, 1);
      return i >= 0;
    },
    get busy() { return waiting.length > 0 || workers.some((w) => w.job); },
    dispose() {
      disposed = true;
      for (const w of workers) w.worker.terminate();
    },
  };
}

/** Instances of one class of detail: written front to back every frame. */
function createList(scene, geometry, material, { capacity, name, layer = null, receive = true }) {
  const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * INSTANCE_STRIDE), INSTANCE_STRIDE);
  buffer.setUsage(THREE.DynamicDrawUsage);
  ['iA', 'iB', 'iC', 'iD', 'iE'].forEach((n, i) => geometry.setAttribute(n, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));
  geometry.instanceCount = 0;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  if (layer === null) mesh.receiveShadow = receive;
  else {
    mesh.castShadow = true;
    mesh.layers.set(layer);
  }
  scene.add(mesh);
  return {
    mesh, data: buffer.array, count: 0, capacity, triangles: geometry.index.count / 3,
    begin() { this.count = 0; },
    end() {
      geometry.instanceCount = this.count;
      mesh.visible = this.count > 0;
      if (!this.count) return;
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, this.count * INSTANCE_STRIDE);
      buffer.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
    },
  };
}

export async function create(ctx) {
  const { scene, world, env } = ctx;
  if (!ctx.materials.get('leaves') || !ctx.materials.get('bark')) return null;
  const base = `${ctx.sources.base}trees/`;
  const index = await fetch(`${base}index.json`).then((r) => (r.ok && !(r.headers.get('content-type') ?? '').includes('html') ? r.json() : null)).catch(() => null);
  const available = new Set(index?.chunks ?? []);
  const tables = createPlantTables(ctx);
  const wind = createWind(ctx);
  const pool = createPool(ctx.quality.trees >= 1 ? 3 : 2);
  const detail = DETAIL[detailTier(ctx.quality)] ?? DETAIL.high;
  let texturesReady = false;
  Promise.all([tables.leaves.ready, tables.bark.ready]).then(() => { texturesReady = true; });

  // --- chunks -------------------------------------------------------------------------------------------------------------------
  const chunks = new Map(); // key → { cx, cz, state, … }
  let draws = null; // lists and impostors, made with the first frame's environment

  function askModels(list) {
    for (const i of list) {
      const m = tables.models[i];
      if (m.asked) continue;
      m.asked = true;
      pool.request({ kind: 'model', index: i, limits: tables.limits }, -1, (grown) => { if (grown) tables.store(i, grown); });
    }
  }

  const streamed = new THREE.Vector2(Infinity, Infinity);
  function stream(eye) {
    // Translation alone controls membership, distance and job priority.
    if (streamed.x === eye.x && streamed.y === eye.z) return;
    streamed.set(eye.x, eye.z);
    const reach = ctx.quality.treeDistance + 150;
    const near = (c) => Math.hypot(Math.max(0, Math.abs(eye.x - (c.cx + 0.5) * CHUNK) - CHUNK / 2), Math.max(0, Math.abs(eye.z - (c.cz + 0.5) * CHUNK) - CHUNK / 2));
    const n = Math.ceil(reach / CHUNK);
    const ex = Math.floor(eye.x / CHUNK);
    const ez = Math.floor(eye.z / CHUNK);
    for (let dz = -n; dz <= n; dz++) {
      for (let dx = -n; dx <= n; dx++) {
        const key = `${ex + dx}_${ez + dz}`;
        if (!available.has(key) || chunks.has(key)) continue;
        const chunk = { key, cx: ex + dx, cz: ez + dz, state: 'loading', distance: 0 };
        if (near(chunk) > reach) continue;
        chunks.set(key, chunk);
        const survey = ctx.sources.survey;
        const local = survey?.trees.has(key) ? `${survey.base}trees/${key}.bin.gz` : null;
        chunk.job = pool.request({ kind: 'chunk', area: ctx.areaId, url: `${base}${key}.bin.gz`, local, cx: chunk.cx, cz: chunk.cz }, near(chunk), (result) => {
          chunk.job = null;
          if (!result || chunk.state === 'gone') {
            chunk.state = result ? 'gone' : 'empty';
            return;
          }
          Object.assign(chunk, result, { state: 'ready', fade: 0 });
          askModels(result.models);
        });
      }
    }
    for (const [key, chunk] of chunks) {
      chunk.distance = near(chunk);
      if (chunk.job) chunk.job.priority = chunk.distance;
      if (chunk.distance < reach * 1.25 + 400) continue;
      if (chunk.job) pool.cancel(chunk.job);
      chunk.state = 'gone';
      if (chunk.mesh) {
        world.remove(chunk.mesh, chunk.shadow);
        chunk.mesh.geometry.dispose();
      }
      chunks.delete(key);
    }
  }

  /** The chunk's impostors: one static buffer. */
  function buildChunk(chunk) {
    const { impostors } = draws;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', impostors.geometry.getAttribute('position'));
    geometry.setIndex(impostors.geometry.index);
    const buffer = new THREE.InstancedInterleavedBuffer(chunk.data, 8);
    geometry.setAttribute('iA', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
    geometry.setAttribute('iB', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
    geometry.instanceCount = chunk.count;
    const middle = (chunk.top + chunk.bottom) / 2;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(CHUNK / 2, middle, CHUNK / 2), Math.hypot(CHUNK / 2 + 8, CHUNK / 2 + 8, (chunk.top - chunk.bottom) / 2 + 4));
    const make = (material, name) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.position.set(chunk.cx * CHUNK, 0, chunk.cz * CHUNK);
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      world.add(mesh);
      return mesh;
    };
    chunk.mesh = make(impostors.material, 'distant trees');
    chunk.mesh.receiveShadow = true;
    chunk.shadow = make(impostors.shadow, 'distant tree shadows');
    chunk.shadow.castShadow = true;
    chunk.shadow.layers.mask = 0;
  }

  // --- drawing ---------------------------------------------------------------------------------------------------------------------
  function createDraws() {
    const { cards, wood, woodFar } = tables.limits;
    const materials = createPlantMaterials(ctx, tables, wind);
    const impostors = createImpostors(ctx, tables, wind);
    const steps = [cards, 4096, 2048, 1024, 512, 256].filter((n, i) => !i || n < cards);
    const woodSteps = [{ n: wood, sides: 4, room: 128 }, { n: Math.min(wood, 420), sides: 4, room: 256 }, { n: woodFar, sides: 3, room: 512 }, { n: WOOD_FAR, sides: 3, room: 3072 }];
    const list = (geometry, material, capacity, name, layer) => createList(scene, geometry, material, { capacity, name, layer });
    const shadowCards = [Math.min(2048, cards), 1024, 384, 256].map((n) => Math.round(n * detail.shadow));
    const shadowWood = [woodFar, detail.shadow < 1 ? WOOD_FAR * 2 : woodFar, WOOD_FAR, WOOD_FAR].map((n) => Math.min(n, woodFar));
    return {
      materials, impostors, steps, woodSteps, shadowCards, shadowWood,
      bent: list(sprayGeometry(cards, true), materials.leaf, 48, 'sprays close up'),
      leaves: steps.map((n, i) => list(sprayGeometry(n, false), materials.leaf, i ? Math.min(3072, 128 << i) : 64, `sprays ${i}`)),
      wood: woodSteps.map(({ n, sides, room }, i) => list(woodGeometry(n, sides), materials.wood, room, `wood ${i}`)),
      leafShadows: shadowCards.slice(0, ctx.quality.cascades).map((n, i) => list(sprayGeometry(n, false), materials.leafShadow, [192, 512, 2048, 2048][i], `spray shadows ${i}`, CASCADE_LAYER + i)),
      woodShadows: shadowCards.slice(0, ctx.quality.cascades).map((n, i) => list(woodGeometry(shadowWood[i], 3), materials.woodShadow, [192, 512, 2048, 2048][i], `wood shadows ${i}`, CASCADE_LAYER + i)),
    };
  }

  const near = Array.from({ length: MAX_NEAR }, () => ({ chunk: null, k: 0, distance: 0, seen: false, x: 0, y: 0, z: 0 }));
  const order = new Uint16Array(MAX_NEAR);
  const byDistance = (a, b) => near[a].distance - near[b].distance;
  const matrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const sphere = new THREE.Sphere();
  const stats = { near: 0, chunks: 0, impostors: 0, triangles: 0, shadowTriangles: 0 };

  function write(list, tree, anchor, count, size, girth, first, fade) {
    if (list.count >= list.capacity) return;
    const { data } = tree.chunk;
    const i = tree.k * 8;
    const o = list.count++ * INSTANCE_STRIDE;
    const out = list.data;
    const packed = data[i + 5];
    const model = tables.models[Math.floor(packed / 32)];
    const rest = data[i + 6] % 2048;
    const phase = Math.floor(rest / 8) / 255;
    out[o] = tree.x - anchor.x;
    out[o + 1] = tree.y;
    out[o + 2] = tree.z - anchor.z;
    out[o + 3] = phase * Math.PI * 2;
    out[o + 4] = data[i + 4] / model.radius;
    out[o + 5] = data[i + 3] / model.height;
    out[o + 6] = model.layer;
    out[o + 7] = count;
    out[o + 8] = packed % 32;
    out[o + 9] = rest % 8;
    out[o + 10] = phase;
    out[o + 11] = size;
    tintJs(data[i + 7] % 256, phase, out, o + 12);
    out[o + 15] = fade;
    out[o + 16] = Math.floor(data[i + 7] / 256) / 255;
    out[o + 17] = data[i + 3];
    out[o + 18] = first;
    out[o + 19] = girth;
  }

  function drawNear(tick, focal) {
    const { eye, anchor, camera } = tick;
    const { impostors, bent, leaves, wood, leafShadows, woodShadows, steps, woodSteps, shadowCards, shadowWood } = draws;
    const lod = detail.lod * (focal / 800) ** 0.6;
    impostors.range.lod.value = lod;
    const all = [bent, ...leaves, ...wood, ...leafShadows, ...woodShadows];
    for (const list of all) list.begin();
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
    frustum.planes[5].constant = Infinity;
    const farthest = lod * 200;
    let n = 0;
    for (const chunk of chunks.values()) {
      if (chunk.state !== 'ready' || chunk.distance > farthest || eye.y - chunk.top > farthest) continue;
      const { data, start, items } = chunk;
      const ox = eye.x - chunk.cx * CHUNK;
      const oz = eye.z - chunk.cz * CHUNK;
      const from = (v) => clamp(Math.floor((v - farthest) / BIN), 0, BINS);
      const to = (v) => clamp(Math.ceil((v + farthest) / BIN), 0, BINS);
      for (let bz = from(oz); bz < to(oz); bz++) {
        for (let bx = from(ox); bx < to(ox); bx++) {
          for (let q = start[bz * BINS + bx]; q < start[bz * BINS + bx + 1]; q++) {
            const k = items[q];
            const i = k * 8;
            const h = data[i + 3];
            const r = data[i + 4];
            const x = data[i] + chunk.cx * CHUNK;
            const y = data[i + 1];
            const z = data[i + 2] + chunk.cz * CHUNK;
            if (n >= MAX_NEAR) continue;
            const d2 = (x - eye.x) ** 2 + (y + h * 0.5 - eye.y) ** 2 + (z - eye.z) ** 2;
            if (d2 > handover(h, r, Math.floor(data[i + 7] / 256) / 255, lod) ** 2) continue;
            if (!tables.models[Math.floor(data[i + 5] / 32)].ready) continue;
            sphere.center.set(x - anchor.x, y + h * 0.5 - anchor.y, z - anchor.z);
            sphere.radius = Math.hypot(h * 0.5, r) * 1.15 + 0.5;
            const tree = near[n];
            tree.chunk = chunk;
            tree.k = k;
            tree.x = x;
            tree.y = y;
            tree.z = z;
            tree.distance = Math.sqrt(d2);
            tree.seen = frustum.intersectsSphere(sphere);
            order[n] = n++;
          }
        }
      }
    }
    // Don't retain the previous forest's entire chunks through scratch slots.
    for (let i = n; i < stats.near; i++) near[i].chunk = null;
    order.subarray(0, n).sort(byDistance);
    const light = env.lightDir.value;
    const { cascades, size: mapSize } = ctx.shadow;
    for (let q = 0; q < n; q++) {
      const tree = near[order[q]];
      const { data } = tree.chunk;
      const i = tree.k * 8;
      const h = data[i + 3];
      const r = data[i + 4];
      const model = tables.models[Math.floor(data[i + 5] / 32)];
      const d = Math.max(0.5, tree.distance - r * 0.5);
      const across = r / model.radius;
      const up = h / model.height;
      const scale = Math.cbrt(across * across * up);
      // a small tree has fewer sprays than its model, and slightly smaller ones
      const full = Math.min(model.cardCount, model.cardCount * Math.max(scale, 0.1));
      const natural = Math.sqrt(scale) * (NEEDLES.has(model.species) ? 1 : 1.17); // the gaps in the sprays of leaves (materials.js) need larger ones
      const spray = model.cardSize * natural;
      if (tree.seen) {
        const start = handover(h, r, Math.floor(data[i + 7] / 256) / 255, lod);
        const fade = model.fade * THREE.MathUtils.smoothstep(tree.distance, start * TREE_BLEND, start);
        const pixels = (focal * spray) / d;
        const keep = clamp((pixels / detail.spray) ** 2, Math.min(1, 240 / full), 1);
        const count = full * keep;
        const factor = natural * keep ** -0.46;
        if (pixels > 62) write(bent, tree, anchor, count, factor, scale, 0, fade);
        else write(leaves[steps.findLastIndex((most) => count <= most)], tree, anchor, count, factor, scale, 0, fade);
        const close = d < 40 * lod;
        const patches = close ? model.woodCount * clamp((24 * lod) / d, 0.25, 1) : Math.min(model.woodFarCount, d < 80 * lod ? Infinity : WOOD_FAR);
        write(wood[close ? (patches > woodSteps[1].n ? 0 : 1) : patches > WOOD_FAR ? 2 : 3], tree, anchor, patches, 1, scale, close ? tables.offsets.wood : tables.offsets.woodFar, fade);
      }
      for (let c = 0; c < leafShadows.length; c++) {
        const { center, radius } = cascades[c];
        const vx = tree.x - center.x;
        const vy = tree.y + h * 0.5 - center.y;
        const vz = tree.z - center.z;
        const along = vx * light.x + vy * light.y + vz * light.z;
        const reach = radius * 1.12 + Math.max(h * 0.5, r) + 1;
        if (along < -reach || vx * vx + vy * vy + vz * vz - along * along > reach * reach) continue;
        const texels = (spray * mapSize) / (2 * radius);
        const keep = clamp((texels / 11) ** 2, 60 / full, 1);
        const count = Math.min(full * keep, shadowCards[c]);
        write(leafShadows[c], tree, anchor, count, natural * (count / full) ** -0.46, scale, 0, 0);
        write(woodShadows[c], tree, anchor, Math.min(model.woodFarCount, shadowWood[c]), 1, scale, tables.offsets.woodFar, 0);
      }
    }
    for (const list of all) list.end();
    stats.near = n;
    stats.triangles = stats.shadowTriangles = 0;
    for (const list of all) stats[leafShadows.includes(list) || woodShadows.includes(list) ? 'shadowTriangles' : 'triangles'] += list.count * list.triangles;
  }

  function drawFar(tick, focal) {
    const { impostors } = draws;
    impostors.range.far.value = ctx.quality.treeDistance;
    impostors.range.focal.value = focal;
    impostors.cameraOfView.value.copy(tick.camera.position);
    // cascades that show anything beyond the grown models
    let mask = 0;
    const { cascades } = ctx.shadow;
    for (let c = 0; c < ctx.quality.cascades; c++) if (cascades[c].uRange.value.y > 45 * impostors.range.lod.value) mask |= 1 << (CASCADE_LAYER + c);
    const shadows = ctx.shadow.distance * (ctx.quality.cascades > 3 ? 1.3 : 0.75);
    stats.chunks = stats.impostors = 0;
    for (const chunk of chunks.values()) {
      if (chunk.state !== 'ready') continue;
      if (!chunk.mesh) buildChunk(chunk);
      // Distance to the chunk's closest possible crown, including the vertical
      // separation. A flight above the forest can skip most of its instances.
      const vertical = Math.max(0, tick.eye.y - chunk.top, chunk.bottom - tick.eye.y);
      const distance = Math.hypot(chunk.distance, vertical);
      const visible = ctx.state.hero && distance < ctx.quality.treeDistance;
      chunk.fade = advanceFade(chunk.fade, tick.dt, ctx.state.fast);
      chunk.mesh.userData.fade = chunk.fade;
      const keep = clamp((800 * detail.lod) / Math.max(1, distance), detail.far, 1);
      chunk.mesh.visible = visible;
      chunk.mesh.userData.keep = chunk.shadow.userData.keep = keep;
      chunk.mesh.geometry.instanceCount = Math.min(chunk.count, Math.ceil(chunk.count * (keep + 0.09)));
      chunk.shadow.visible = visible && mask !== 0 && chunk.distance < shadows && chunk.fade > 0.5;
      chunk.shadow.layers.mask = mask;
      if (visible) { stats.chunks++; stats.impostors += chunk.mesh.geometry.instanceCount; }
    }
  }

  function updateImpostors(dt) {
    if (!texturesReady) return;
    for (const model of tables.models) {
      if (!model.ready) continue;
      const state = tables.fullness[model.row ??= SPECIES.findIndex((s) => s.name === model.species)];
      if (model.photographed !== state && draws.impostors.request(model)) model.photographed = state;
      if (model.impostor >= 0 && model.fade < 1) {
        model.fade = advanceFade(model.fade, dt, ctx.state.fast);
        tables.writeInfo(model);
      }
    }
    draws.impostors.update(ctx.state.fast ? 64 : 5);
  }

  // Once models and their fades are complete the near instance lists
  // depend only on the camera and shadow projections. Wind is shader-side.
  const lastLight = new THREE.Vector3();
  const lastCascades = ctx.shadow.cascades.map(() => new THREE.Sphere());
  let lastFocal = 0;
  let settled = false;
  function refreshNear(tick, focal) {
    const { cascades } = ctx.shadow;
    const light = env.lightDir.value;
    if (!tick.moved && settled && focal === lastFocal && lastLight.equals(light)
      && lastCascades.every((s, i) => s.radius === cascades[i].radius && s.center.equals(cascades[i].center))) return;
    drawNear(tick, focal);
    lastFocal = focal;
    lastLight.copy(light);
    for (let i = 0; i < cascades.length; i++) lastCascades[i].set(cascades[i].center, cascades[i].radius);
  }

  // The atlas is a render target, so hiding its quads alone retains all
  // layers. Keep the growth recipes and rebuild views on the next descent.
  function releaseDraws() {
    if (!draws) return;
    for (const chunk of chunks.values()) {
      if (!chunk.mesh) continue;
      world.remove(chunk.mesh, chunk.shadow);
      chunk.mesh.geometry.dispose();
      chunk.mesh = chunk.shadow = null;
      chunk.fade = 0;
    }
    const { materials, impostors, bent, leaves, wood, leafShadows, woodShadows } = draws;
    for (const list of [bent, ...leaves, ...wood, ...leafShadows, ...woodShadows]) list.dispose();
    for (const material of Object.values(materials)) material.dispose();
    impostors.dispose();
    draws = null;
    for (const model of tables.models) {
      model.impostor = -1;
      model.photographed = null;
      model.fade = 0;
      tables.writeInfo(model);
    }
    streamed.set(Infinity, Infinity);
    settled = false;
  }

  let loading = true;
  return {
    stats, tables,
    get idle() { return !loading; },
    update(tick) {
      if (!available.size || !scene.environment) { loading = available.size > 0; return; }
      const active = ctx.state.hero && tick.agl < ctx.quality.treeDistance * 1.6;
      if (tick.height > 20000) releaseDraws();
      if (!draws) {
        if (!active) { loading = false; return; }
        draws = createDraws();
      }
      tables.updateSeason(tick.date);
      if (active) stream(tick.eye);
      else streamed.set(Infinity, Infinity);
      updateImpostors(tick.dt);
      const focal = ctx.renderer.domElement.height / 2 / Math.tan((tick.camera.fov * Math.PI) / 360);
      refreshNear(tick, focal);
      drawFar(tick, focal);
      loading = pool.busy || !texturesReady || draws.impostors.pending > 0;
      if (!loading) for (const chunk of chunks.values()) {
        if (chunk.state === 'loading') { loading = true; break; }
      }
      settled = !loading && !tables.models.some((model) => model.ready && model.impostor >= 0 && model.fade < 1);
    },
    /**
     * Trees around a place (area frame) that are loaded, for other modules: leaf litter, drip lines, footpaths.
     * @returns {{ x, y, z, height, radius, species: string }[]}
     */
    treesNear(x, z, radius) {
      const found = [];
      for (const chunk of chunks.values()) {
        if (chunk.state !== 'ready') continue;
        const ox = x - chunk.cx * CHUNK;
        const oz = z - chunk.cz * CHUNK;
        if (ox < -radius || oz < -radius || ox > CHUNK + radius || oz > CHUNK + radius) continue;
        const { data, start, items } = chunk;
        const from = (v) => clamp(Math.floor((v - radius) / BIN), 0, BINS);
        const to = (v) => clamp(Math.ceil((v + radius) / BIN), 0, BINS);
        for (let bz = from(oz); bz < to(oz); bz++) {
          for (let q = start[bz * BINS + from(ox)]; q < start[bz * BINS + to(ox)]; q++) {
            const i = items[q] * 8;
            if ((data[i] - ox) ** 2 + (data[i + 2] - oz) ** 2 > radius * radius) continue;
            found.push({ x: data[i] + chunk.cx * CHUNK, y: data[i + 1], z: data[i + 2] + chunk.cz * CHUNK, height: data[i + 3], radius: data[i + 4], species: SPECIES[data[i + 5] % 32]?.name });
          }
        }
      }
      return found;
    },
    dispose() {
      pool.dispose();
      releaseDraws();
      chunks.clear();
      tables.dispose();
    },
  };
}
