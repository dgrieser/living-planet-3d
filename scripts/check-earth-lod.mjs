// Exercise the streaming queue with deterministic worker completions, then unpack a real road tile.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTileClient } from '../src/sims/earth/data/tileClient.js';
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
console.log('✔ The road worker transfers a complete, bounded Nordby mesh');
