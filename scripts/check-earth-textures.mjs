// Resident texture capacity, including all cache slots, even on a cold start.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FloatType, Group, RedFormat, RGFormat } from 'three/webgpu';
import { createEnv } from '../src/sims/earth/core/env.js';
import { createMaterials } from '../src/sims/earth/core/materials.js';
import { createGlobe } from '../src/sims/earth/world/globe.js';
import { createFrame } from '../src/sims/earth/core/frame.js';
import { detailTier, globeWidth, impostorLayout, QUALITY, scanLayout, TEXTURE_CAP } from '../src/sims/earth/core/quality.js';
import { instruments } from '../src/sims/earth/drive/instruments.js';
import { mirrors } from '../src/sims/earth/drive/mirrors.js';
import { finishes, parts } from '../src/sims/earth/drive/trim.js';
import { steeringWheel } from '../src/sims/earth/drive/wheel.js';
import { windshield } from '../src/sims/earth/drive/windshield.js';
import { BANK } from '../src/sims/earth/model/seals.js';
import { plantLayout } from '../src/sims/earth/world/flora/tables.js';
import { HOUSE_DETAIL } from '../src/sims/earth/world/buildings.js';
import { signTexture } from '../src/sims/earth/world/houses/material.js';
import { createHouseTables } from '../src/sims/earth/world/houses/tables.js';
import { createSurvey } from '../src/sims/earth/world/houses/survey.js';
import { CANVASES, distantFerry, paintSize, SHEETS } from '../src/sims/earth/world/landmarks/paint.js';
import { createSeals } from '../src/sims/earth/world/landmarks/seals.js';
import { createSigns, SIGN } from '../src/sims/earth/world/props/signs.js';
import { createTerrain } from '../src/sims/earth/world/terrain.js';

const MiB = 1024 ** 2;
const sum = (values) => values.reduce((a, b) => a + b, 0);
function bytes(w, h, layers = 1, stride = 4, mips = true) {
  let total = 0;
  for (;;) {
    total += w * h * stride * layers;
    if (!mips || (w === 1 && h === 1)) return total;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
}
function storage({ image, format, type, generateMipmaps }) {
  const channels = format === RedFormat ? 1 : format === RGFormat ? 2 : 4;
  return bytes(image.width, image.height, image.depth, channels * (type === FloatType ? 4 : 1), generateMipmaps);
}

// Use exact mip chains for the rounded category limits (1.33, 2.67, … MiB).
const caps = {
  prop: bytes(512, 512), furniture: bytes(512, 512, 2), animal: bytes(1024, 1024),
  building: bytes(2048, 1024), landmark: bytes(2048, 2048), hero: 30 * MiB,
};
function check(name, category, cost) {
  assert.ok(cost > 0 && cost <= caps[category], `${name} exceeds ${category} budget at ${cost / MiB} MiB`);
  return cost;
}

// Let the real canvas painters and pool constructors choose sizes without a GPU.
const gradient = () => ({ addColorStop() {} });
const context = new Proxy({
  createLinearGradient: gradient, createRadialGradient: gradient, measureText: () => ({ width: 90 }),
  getImageData: (_x, _y, w, h) => ({ data: new Uint8Array(w * h * 4) }),
}, { get: (obj, key) => obj[key] ?? (() => {}) });
globalThis.document = { createElement: () => ({ getContext: () => context }) };
globalThis.Path2D = class {};
globalThis.Worker = class { terminate() {} };

const quality = QUALITY.high;
const env = createEnv();
const paint = { coats: 'animal', ferry: 'hero', danibo: 'building', village: 'landmark', pilot: 'building', shops: 'building' };
// Validate the checked-in Basis payloads, including every mip level. The
// supported alpha formats use at most 16 bytes per 4 × 4 block.
function compressedSize(name) {
  const size = SHEETS[name].compressed;
  if (!size) return 0;
  const file = readFileSync(`public/earth/models/${name}.ktx2`);
  assert.equal(file.subarray(0, 12).toString('hex'), 'ab4b5458203230bb0d0a1a0a');
  assert.equal(file.readUInt32LE(12), 0);
  assert.deepEqual([file.readUInt32LE(20), file.readUInt32LE(24)], size);
  const levels = Math.floor(Math.log2(Math.max(...size))) + 1;
  assert.equal(file.readUInt32LE(40), levels);
  let cost = 0;
  for (let i = 0; i < levels; i++) {
    const at = 80 + 24 * i;
    const end = file.readBigUInt64LE(at) + file.readBigUInt64LE(at + 8);
    assert.ok(end <= file.length);
    cost += Math.ceil(Math.max(1, size[0] >> i) / 4) * Math.ceil(Math.max(1, size[1] >> i) / 4) * 16;
  }
  return cost;
}
const compressed = Object.fromEntries(Object.keys(SHEETS).map((name) => [name, compressedSize(name)]));
assert.deepEqual(paintSize('ferry', quality), [3072, 1536]);
assert.deepEqual(paintSize('ferry', QUALITY.medium), [2048, 1024]);
assert.deepEqual(paintSize('ferry', quality, true), [1024, 512]);
assert.equal(distantFerry(180, true), true);
assert.equal(distantFerry(180, false), false);
assert.equal(distantFerry(225, true), false);
assert.equal(distantFerry(145, false), true);
const canvases = sum(Object.entries(CANVASES).map(([name, make]) => {
  const { width, height } = make();
  return check(name, paint[name], bytes(width, height));
}));
const seals = createSeals({ env, world: new Group(), terrain: { heightAt: (x) => Math.max(-2, Math.min(0.25, (x - 169) * 0.09)) } });
seals.update({ eye: { ...BANK, y: 1 }, time: 0, date: new Date('2026-07-01') });
const seal = check('Seal coat', 'animal', storage(seals.group.children[0].material.map));
seals.dispose();

const trim = finishes();
const cabin = check('Cockpit', 'hero', sum([
  trim.grain, trim.ink, steeringWheel(parts(new Group(), trim)), instruments({}, {}).texture,
  mirrors({ env, modules: {} }, {}).texture, windshield(new Group(), env).map,
].map(storage)));

const { sets } = JSON.parse(readFileSync('public/earth/materials/materials.json'));
const sky = bytes(2048, 1024) + bytes(1024, 512) + bytes(1024, 1024, 2) + 2 * (128 ** 3 + 64 ** 3);
const water = bytes(512, 512) + bytes(256, 256, 5, 8) + bytes(128, 128, 3, 8, false);
// Allow for small lookup tables, surface noise, lighting, atmosphere and working space.
const reserve = 32 * MiB;
const areas = JSON.parse(readFileSync('src/sims/earth/shared/areas.json'));
assert.equal(TEXTURE_CAP, 500_000_000);
for (const quality of Object.values(QUALITY)) {
  // Two seasonal maps, cloud target, packed masks, live infrared, fallback and background.
  const width = globeWidth(quality);
  const orbit = bytes(width, width / 2, 4) + (width ** 2 / 2 + 4096 * 2048 + 1024 * 512 * 2);
  const scans = sum(Object.entries(sets).filter(([name]) => name !== 'litter').map(([name, set]) => {
    const { size, layers } = scanLayout(name, set, quality);
    return bytes(size, size, 2 * layers);
  }));
  const { grid, frame, layers } = impostorLayout(quality);
  const models = plantLayout(quality);
  const trees = bytes(grid * frame, grid * frame, 2 * layers) + bytes(models.size, models.size, models.layers, 16, false);
  // Assume the larger of the GPU-compressed and fallback paths. Include
  // both hull resolutions even while the outgoing texture is being freed.
  const sheets = sum(Object.keys(SHEETS).map((name) => {
    const fallback = bytes(...paintSize(name, quality, false, false));
    const overlap = SHEETS[name].distant ? bytes(...paintSize(name, quality, true)) : 0;
    return check(name, paint[name], Math.max(compressed[name], fallback) + overlap);
  }));
  for (const [areaId, area] of Object.entries(areas)) {
    const fanoe = areaId === 'fanoe';
    const frame = createFrame(area.origin.lat, area.origin.lon);
    const renderer = { initTexture() {} };
    const ctx = { quality, areaId, frame, env, renderer, sources: { area } };
    const houses = createHouseTables(renderer, HOUSE_DETAIL[detailTier(quality)]);
    const buildingsBytes = storage(houses.faces) + storage(houses.cells) + storage(signTexture(areaId));
    houses.dispose();
    const terrain = createTerrain(ctx, ctx.sources);
    const tiles = sum(Object.values(terrain.pools).map((pool) => storage(pool.texture)));
    terrain.dispose();
    const signs = createSigns(ctx);
    const { width, height } = signs.texture.image;
    const faces = { ...SIGN };
    for (const style of ['street', 'stop', 'town', 'limit', 'canal']) faces[style] = signs.slot(style, '30');
    for (const [name, [x, y, u, v]] of Object.entries(faces)) {
      check(name, name === 'map' ? 'furniture' : 'prop', bytes((u - x) * width, (v - y) * height));
    }
    // Shared traffic sheet and scans count once across all props and buildings.
    const shared = scans + trees + tiles + buildingsBytes + storage(signs.texture) + orbit + sky + water + cabin + reserve;
    signs.dispose();
    const local = fanoe ? sheets + canvases + seal + bytes(694, 1214, 1, 8, false) : 0;
    const survey = fanoe && createSurvey({ ...ctx, sources: { survey: { pages: [['sample', 0, 0, 1, 1]] } } });
    // Three allocates the full chain even though Skråfoto uploads only two levels.
    const extra = survey ? storage(survey.texture) : 0;
    if (survey) survey.dispose();
    const total = shared + local;
    if (quality.id === 'eco') assert.ok(total + extra < 280 * MiB, `${areaId} exceeds the Eco budget`);
    assert.ok(total + extra <= TEXTURE_CAP, `${areaId} ${quality.id} exceeds 500 MB: ${total + extra} bytes`);
    console.log(`✔ ${areaId} ${quality.id} textures including reserve: ${(total / MiB).toFixed(2)} MiB` +
      (extra ? `, ${((total + extra) / MiB).toFixed(2)} MiB with local survey` : ''));
  }
}

// Drive the real promotion queue with deterministic decodes. A busy slot
// and a slot still fading out must never be reused by an incoming surface.
const uploads = [];
const renderer = {
  initTexture() {},
  backend: {
    isWebGPUBackend: true, get: (texture) => ({ texture }), generateMipmaps() {},
    device: { queue: { copyExternalImageToTexture(_, { texture, origin }) { uploads.push([texture.name, origin.z]); } } },
  },
};
let closed = 0, opened = 0;
globalThis.fetch = async () => ({ ok: true, json: () => ({ sets }), blob: () => ({}) });
globalThis.createImageBitmap = async () => { opened++; return { close() { closed++; } }; };
globalThis.OffscreenCanvas = class { getContext() { return context; } };
const ctx = { quality, renderer, env, state: { fast: false, hero: true }, frame: createFrame(55.4, 8.405) };
const materials = await createMaterials(ctx);
const ground = materials.get('ground');
await ground.ready;
assert.equal(ground.slots, 3);
assert.equal(ground.size, 256);
const base = ground.names.length;
assert.equal(ground.albedo.image.depth, base + 12);
uploads.length = 0;
const drain = () => new Promise((resolve) => setImmediate(resolve));
for (let i = 0; i < 4; i++) {
  ground.focus([0, 1, 2, 3], 1);
  await drain();
}
assert.deepEqual(uploads.filter(([name]) => name === 'ground albedo').map(([, i]) => i),
  Array.from({ length: 12 }, (_, i) => base + i));
assert.equal(uploads.length, 24);
ground.focus([3, 1, 2], 0.05);
await drain();
assert.equal(uploads.length, 24);
ground.focus([3, 1, 2], 1);
ground.focus([4, 1, 2], 1);
await drain();
assert.equal(uploads.length, 32);
assert.ok(uploads.slice(24).every(([, i]) => i >= base && i < base + 4));
ground.focus([4, 1, 2], 1);
materials.dispose();
await drain();
assert.equal(uploads.length, 32);
assert.equal(closed, opened);
console.log('✔ Ground promotions respect slot capacity, fades and disposal');

// A return to orbit on the same day must restore the ice mask as well
// as both seasonal maps, including after a descent during decoding.
ctx.terrain = { idle: true };
const globe = createGlobe(ctx);
const date = new Date('2026-07-07');
const rise = (height) => globe.update({ height, date });
const descend = () => globe.update({ height: 100, date });
rise(5000);
assert.ok(globe.idle, 'Defer the initial request on a local start');
rise(100000);
descend();
await drain();
descend();
assert.equal(globe.ready.value, 0);
for (const [height, hero] of [[100000, true], [3000, true], [100, false]]) {
  rise(2200);
  assert.ok(globe.idle, 'Stay unloaded inside the altitude return margin');
  ctx.state.hero = hero;
  rise(height);
  await drain();
  rise(height);
  assert.equal(globe.ready.value, 1);
  const old = Object.values(globe.maps).map((slot) => slot.value);
  const disposed = [];
  for (const map of old) map.addEventListener('dispose', () => disposed.push(map));
  ctx.state.hero = true;
  globe.update({ height: 100, date, eye: { x: 38000, z: 0 } });
  assert.equal(globe.ready.value, 1, 'Keep the maps near the local boundary');
  globe.update({ height: 100, date, flying: true });
  assert.equal(globe.ready.value, 1, 'Keep the maps throughout descent');
  ctx.terrain.idle = false;
  descend();
  assert.equal(globe.ready.value, 1, 'Keep the maps until local tiles are ready');
  Object.values(globe.maps).forEach((slot, i) => assert.equal(slot.value, old[i]));
  assert.equal(disposed.length, 0);
  ctx.terrain.idle = true;
  descend();
  assert.equal(globe.ready.value, 0);
  assert.equal(new Set(disposed).size, 3);
}
globe.dispose();
assert.equal(opened, closed);
console.log('✔ Orbit textures release after descent and reload on re-entry');
