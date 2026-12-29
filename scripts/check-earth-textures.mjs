// Resident texture capacity, including all cache slots, even on a cold start.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FloatType, Group, RedFormat, RGFormat } from 'three/webgpu';
import { createEnv } from '../src/sims/earth/core/env.js';
import { createFrame } from '../src/sims/earth/core/frame.js';
import { globeWidth, impostorLayout, QUALITY, scanLayout } from '../src/sims/earth/core/quality.js';
import { instruments } from '../src/sims/earth/drive/instruments.js';
import { mirrors } from '../src/sims/earth/drive/mirrors.js';
import { finishes, parts } from '../src/sims/earth/drive/trim.js';
import { steeringWheel } from '../src/sims/earth/drive/wheel.js';
import { windshield } from '../src/sims/earth/drive/windshield.js';
import { BANK } from '../src/sims/earth/model/seals.js';
import { HOUSE_DETAIL } from '../src/sims/earth/world/buildings.js';
import { signTexture } from '../src/sims/earth/world/houses/material.js';
import { createHouseTables } from '../src/sims/earth/world/houses/tables.js';
import { createSurvey } from '../src/sims/earth/world/houses/survey.js';
import { CANVASES, paintSize, SHEETS } from '../src/sims/earth/world/landmarks/paint.js';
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
for (const tier of Object.values(QUALITY)) {
  for (const name of Object.keys(SHEETS)) check(name, paint[name], bytes(...paintSize(name, tier)));
}
assert.deepEqual(paintSize('ferry', quality), [3072, 1536]);
assert.deepEqual(paintSize('ferry', QUALITY.medium), [2048, 1024]);
const sheets = sum(Object.keys(SHEETS).map((name) => bytes(...paintSize(name, quality))));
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
const scans = sum(Object.entries(sets).filter(([name]) => name !== 'litter').map(([, set]) => {
  const { size, names } = scanLayout(set, quality);
  return bytes(size, size, 2 * names.length);
}));
const { grid, frame, layers } = impostorLayout(quality);
const trees = bytes(grid * frame, grid * frame, 2 * layers) + bytes(185, 185, 33, 16, false);
const width = globeWidth(quality);
// Two seasonal maps, cloud target, packed masks, live infrared, fallback and background.
const orbit = bytes(width, width / 2, 3) + bytes(2048, 1024) + (width ** 2 / 2 + 4096 * 2048 + 1024 * 512 * 2);
const sky = bytes(2048, 1024) + bytes(1024, 512) + bytes(1024, 1024, 2) + 2 * (128 ** 3 + 64 ** 3);
const water = bytes(512, 512) + bytes(256, 256, 5, 8) + bytes(128, 128, 3, 8, false);
// Allow for small lookup tables, surface noise, lighting, atmosphere and working space.
const reserve = 32 * MiB;
const areas = JSON.parse(readFileSync('src/sims/earth/shared/areas.json'));
for (const [areaId, area] of Object.entries(areas)) {
  const fanoe = areaId === 'fanoe';
  const frame = createFrame(area.origin.lat, area.origin.lon);
  const renderer = { initTexture() {} };
  const ctx = { quality, areaId, frame, env, renderer, sources: { area } };
  const houses = createHouseTables(renderer, HOUSE_DETAIL[quality.id]);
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
  // Three allocates the full chain even though Skråfoto uploads only four levels.
  const extra = survey ? storage(survey.texture) : 0;
  if (survey) survey.dispose();
  const total = shared + local;
  assert.ok(total + extra <= 1024 * MiB, `${areaId} exceeds 1 GiB on High`);
  console.log(`✔ ${areaId} High textures including reserve: ${(total / MiB).toFixed(2)} MiB` +
    (extra ? `, ${((total + extra) / MiB).toFixed(2)} MiB with local survey` : ''));
}
