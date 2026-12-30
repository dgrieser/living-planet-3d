// Exercise the streaming queue with deterministic worker completions, then unpack a real road tile.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { createFrame } from '../src/sims/earth/core/frame.js';
import { QUALITY } from '../src/sims/earth/core/quality.js';
import { AREAS, inArea } from '../src/sims/earth/data/sources.js';
import { PLACES } from '../src/sims/earth/model/moments.js';
import { createTerrain } from '../src/sims/earth/world/terrain.js';
import { keepSurvey, surface } from '../src/sims/earth/world/houses/parse.js';
import { createSurvey } from '../src/sims/earth/world/houses/survey.js';
import { createTileClient } from '../src/sims/earth/data/tileClient.js';
import { fitRoads } from '../src/sims/earth/data/fanoePaths.js';
import { advanceFade } from '../src/sims/earth/world/lod.js';

function fadeAt(fps, seconds) {
  let fade = 0;
  for (let i = 0; i < fps * seconds; i++) fade = advanceFade(fade, 1 / fps, false);
  return fade;
}
assert.ok(Math.abs(fadeAt(30, 0.2) - fadeAt(120, 0.2)) < 1e-6);
assert.ok(fadeAt(60, 0.2) > 0 && fadeAt(60, 0.2) < 1);
assert.equal(fadeAt(30, 1), 1);
assert.equal(advanceFade(0, 0, true), 1);
console.log('✔ Streamed detail fades at the same speed across frame rates and is ready immediately for captures');

const sent = [];
const finished = [];
globalThis.Worker = class {
  postMessage({ id, x }) {
    sent.push({ x, finish: () => this.onmessage({ data: { id, result: x } }) });
  }
  terminate() {}
};
const tiles = createTileClient({ workers: 2, parallel: 1 });
function tile(x, priority, source = { archives: ['local'] }) {
  return tiles.request({ x, priority, source, stale: () => false, done: (reply) => finished.push(reply) });
}
tile(0, 5);
const obsolete = tile(1, 4);
tile(2, 1);
tile(3, 10, { url: 'https://example.org/a' });
tile(4, 20, { url: 'https://example.org/b' });
tiles.pump();
assert.deepEqual(sent.map((s) => s.x), [2, 3]);
assert.equal(tiles.pending, 5);
obsolete.stale = () => true;
sent[0].finish();
tiles.pump();
assert.deepEqual(finished, [{ result: 2 }, { cancelled: true }]);
assert.deepEqual(sent.map((s) => s.x), [2, 3, 0]);
assert.equal(tiles.pending, 3);
tiles.dispose();
sent[1].finish();
assert.equal(tiles.pending, 0);
assert.equal(finished.length, 2);
console.log('✔ Tile requests respect server limits and priorities, drop stale work and ignore late replies');

const renderer = { initTexture() {}, backend: { isWebGPUBackend: true, get: () => ({}), device: { queue: { writeTexture() {} } } } };

// On the last part of the flight to Fanø the horizontal anchor can stay
// fixed for hundreds of kilometres of descent. Check the point from which
// the terrain fits its shader lookups, including after a return to orbit.
{
  const area = AREAS.fanoe;
  const beach = PLACES.fanoe.find((p) => p.id === 'beach');
  const frame = createFrame(area.origin.lat, area.origin.lon);
  const center = new Vector3(...frame.fromEcef(0, 0, 0));
  const camera = new PerspectiveCamera(55, 1, 0.08, 2e7);
  const state = { hero: false };
  const empty = () => null;
  const terrain = createTerrain({ quality: QUALITY.high, frame, state, renderer }, {
    area, isHero: (z, x, y) => inArea(area, z, x, y), height: empty, photo: empty, cover: empty,
  });
  const anchor = new Vector3(-2048, 0, -2048);
  const toLonLat = frame.toLonLat.bind(frame);
  let projected;
  frame.toLonLat = (x, y, z) => {
    const point = toLonLat(x, y, z);
    if (x === anchor.x && z === anchor.z) projected = point;
    return point;
  };
  for (const altitude of [560000, 10, 560000, 10]) {
    const eye = new Vector3(...frame.fromLonLat(beach.lon, beach.lat, altitude));
    anchor.y = Math.round(eye.y / 1024) * 1024;
    assert.ok(Math.max(Math.abs(eye.x - anchor.x), Math.abs(eye.z - anchor.z)) < 512);
    camera.position.copy(eye).sub(anchor);
    camera.updateMatrixWorld();
    state.hero = altitude < 30000;
    terrain.update({ eye, anchor, camera, center, focal: 400, shadowDistance: 0, dt: 1 / 60 });
    if (state.hero) assert.deepEqual(projected, toLonLat(anchor.x, 0, anchor.z), 'Grass must sample the ground after landing');
  }
  terrain.dispose();
}
console.log('✔ Fanø beach keeps its ground coordinates on descent from orbit');

const wall = (left) => surface(0, [[[left, 0, 0], [8, 0, 0], [8, 3, 0], [left, 3, 0]]], null);
const source = wall(0);
source.bays = [3, 2, 1];
source.survey = { uv: new Float32Array(9) };
const repaired = keepSurvey(source, wall(0.5));
assert.equal(repaired.survey, source.survey);
assert.deepEqual(repaired.bays, [3, 2, 0.5]);
assert.deepEqual(repaired.point(repaired.bays[2], 0), source.point(source.bays[2], 0));
console.log('✔ Repaired walls retain their photograph and measured window positions');

// No source photographs or GPU needed. Simulate a full pool and a camera
// jumping across the island while old layers are protected by the fade.
const requests = [];
globalThis.Worker = class {
  postMessage({ id, source }) {
    requests.push(source.url);
    this.onmessage({ data: { id, result: { levels: [new Uint8Array(4)] } } });
  }
  terminate() {}
};
const pages = Array.from({ length: 7 }, (_, i) => [String(i), i * 100, 0, i * 100, 0]);
const survey = createSurvey({
  sources: { survey: { pages, base: 'http://localhost/' } },
  quality: { id: 'low' }, state: { fast: false },
  renderer,
});
const move = (x, count) => {
  for (let i = 0; i < count; i++) survey.update({ x, z: 0 }, 0, 1 / 60);
};
move(200, 36);
assert.equal(requests.length, 6);
assert.equal(survey.table.image.data[5], 1);
move(500, 10);
assert.equal(requests.length, 7);
assert.equal(survey.table.image.data[29], 0);
move(500, 60);
assert.equal(requests.length, 7);
assert.equal(survey.table.image.data[5], 0);
assert.equal(survey.table.image.data[29], 1);
assert.ok(survey.idle);
survey.dispose();
console.log('✔ Facade pages wait for fading slots without being requested again');

const file = readFileSync(new URL('../public/earth/fanoe/roads/0_-6.bin.gz', import.meta.url));
globalThis.fetch = async () => new Response(file);
let reply;
globalThis.self = { postMessage(message, transfer) { reply = structuredClone(message, { transfer }); } };
await import('../src/sims/earth/world/roadWorker.js');
await globalThis.self.onmessage({ data: { id: 8, url: 'roads/0_-6.bin.gz' } });
assert.equal(reply.id, 8);
assert.ok(reply.result, reply.error);
const { meta, index, floats, bytes, low, high } = reply.result;
assert.equal(index.length, meta.triangles * 3);
assert.equal(floats.length, meta.vertices * 6);
assert.equal(bytes.length, meta.vertices * 12);
assert.ok(index.every((i) => i < meta.vertices));
assert.ok(floats.every(Number.isFinite));
assert.ok(low < high && floats.every((v, i) => i % 6 !== 1 || (v >= low && v <= high)));
const before = bytes.slice();
fitRoads(0, -6, index, floats, bytes);
let north = false, south = false;
for (let i = 0; i < meta.vertices; i++) {
  const offset = i * 12 + 4;
  if (bytes[offset] === before[offset]) continue;
  const x = floats[i * 6], z = floats[i * 6 + 2] - 6144;
  assert.ok(Math.abs(x - 131) < 3 && Math.abs(z + 5397) < 13, 'Only the traffic island is repaved');
  assert.equal(bytes[offset], 2);
  assert.equal(before[offset + 1], 0, 'No lane markings on filled wedges');
  if (z < -5398) north = true;
  if (z > -5395) south = true;
}
assert.ok(north && south, 'Continuous paving at both gables of the ferry hut');
console.log('✔ The road worker transfers a complete, bounded Nordby mesh');
