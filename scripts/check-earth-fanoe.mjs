import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadBundle } from '../src/sims/earth/core/bundle.js';
import { createRoute, FERRY } from '../src/sims/earth/world/landmarks/ferry.js';
import { readBuildings } from '../src/sims/earth/world/houses/parse.js';
import { MOMENTS, PLACES } from '../src/sims/earth/model/moments.js';
import { attendance, createColony, MAX_SEALS } from '../src/sims/earth/model/seals.js';
import { CHUNK, DETAIL_CELL, FINISH, SIGN_ROWS, SIGNS } from '../src/sims/earth/world/houses/format.js';
import { cottageAt } from '../src/sims/earth/world/houses/cottages.js';
import { houseSign, signColumns, signNames } from '../src/sims/earth/world/houses/names.js';

assert.equal(new Set(MOMENTS.map((m) => m.id)).size, MOMENTS.length, 'distinct moment links');
assert.equal(attendance(11, 0.1), 3);
assert.equal(attendance(6, 0.1), MAX_SEALS);
assert.equal(attendance(6, 0.11), 0);
assert.equal(attendance(6, -60), 0);

// Cross-section from the channel onto the shallow shelf. Exercise a
// complete round trip, including the turn, at several frame rates.
const height = (x) => Math.max(-2, Math.min(0.25, x < 169 ? (x - 169) * 0.09 : (x - 169) * 0.008));
for (const fps of [15, 60]) {
  const { seals, update } = createColony(height);
  let frame = 0;
  const first = seals[0];
  const phases = new Set();
  function play(seconds, month, level) {
    for (let i = 0; i < fps * seconds; i++) {
      const { x, z, phase } = first;
      update(1 / fps, frame++ / fps, month, level);
      phases.add(first.phase);
      if (phase !== 'away') assert.ok(Math.hypot(first.x - x, first.z - z) < 3 / fps, 'continuous movement');
    }
  }
  play(1, 11, 0.1);
  assert.equal(seals.filter((s) => s.phase === 'rest' && height(s.x) > 0.1).length, 3);
  play(115, 11, 0.1);
  assert.deepEqual([...phases], ['rest', 'out', 'round', 'in']);
  assert.equal(first.phase, 'rest');
  play(70, 6, -0.75);
  assert.ok(seals.every((s) => s.phase !== 'away'));
  play(60, 6, 0.7);
  assert.ok(seals.every((s) => s.phase === 'away'));
  play(1, 11, 0);
  assert.equal(first.phase, 'in');
  play(1, 11, -60);
  assert.ok(seals.every((s) => s.phase === 'away'));
}
console.log('✔ Nordby seals haul out, swim, return and leave with tide and season');

// Run the actual detail worker on the cells with named houses. A generic
// storefront must never receive a house name, even in the expanded atlas.
const base = new URL('../public/earth/fanoe/', import.meta.url);
globalThis.fetch = async (url) => new Response(readFileSync(new URL(url, base)));
// No survey tree crowns inside either ferry at its berth.
const route = createRoute(JSON.parse(readFileSync(new URL('ferry-route.json', base))).points);
for (const end of [0, 1]) {
  const { x, z, dx, dz } = route.at(end, {});
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
  const { tx, tz, tRadius } = (await loadBundle(`trees/${cx}_${cz}.bin.gz`)).data;
  for (let i = 0; i < tx.length; i++) {
    const a = tx[i] / 64 + cx * CHUNK - x, b = tz[i] / 64 + cz * CHUNK - z;
    const r = tRadius[i] / 10;
    assert.ok(Math.abs(a * dx + b * dz) > FERRY.length / 2 + r || Math.abs(a * dz - b * dx) > FERRY.beam / 2 + r);
  }
}

// Both ends of the green gable trim by Nordby harbour must terminate
// on the surveyed roof. The uncorrected strip overshoots it by 2.12 m.
const nordby = readBuildings(await loadBundle('buildings/0_-6.bin.gz'));
const gable = nordby.find((b) => Math.hypot(b.x - 108.54, b.z - 599.25) < 0.1);
assert.ok(gable.soffits.length > 0);
assert.ok(gable.soffits.every((f) => f.points.every((p) => p[1] <= gable.ridge + 0.03)));
assert.ok(gable.soffits.some((f) => f.points.some(([x, y, z]) => Math.hypot(x + 7.96, y - 5.46, z + 1.24) < 0.03)));
assert.equal(PLACES.fanoe.find((p) => p.id === 'lookout').agl, 8);

let reply;
globalThis.self = { postMessage(message) { reply = message; } };
await import('../src/sims/earth/world/houses/worker.js');
const names = signNames('fanoe');
const labels = new Set();
const expected = [];
const placed = [];
let finishes = 0;
assert.ok(signColumns('fanoe') * 256 <= 4096);
assert.equal(names[houseSign(null, -982.9, -1249.4)], 'Ancor');
for (const file of readdirSync(new URL('buildings/', base))) {
  if (!file.endsWith('.bin.gz')) continue;
  const key = file.split('.')[0];
  const [cx, cz] = key.split('_').map(Number);
  if (cz < -6) continue;
  const { meta, data } = await loadBundle('buildings/' + file);
  const cells = new Set();
  for (let i = 0; i < meta.count; i++) {
    const x = data.bx[i], z = data.bz[i];
    const id = houseSign(meta.names[data.bName[i]], cx * CHUNK + x, cz * CHUNK + z);
    if (cottageAt(cx * CHUNK + x, cz * CHUNK + z)?.paint) finishes++;
    if (id == null) continue;
    expected.push(id);
    const ix = Math.floor(x / DETAIL_CELL.near), iz = Math.floor(z / DETAIL_CELL.near);
    const cell = ix + '_' + iz;
    if (cells.has(cell)) continue;
    cells.add(cell);
    await globalThis.self.onmessage({ data: { key, base: '', area: 'fanoe', skip: [], layers: {}, kind: 'details', level: 'near', ix, iz } });
    assert.ok(reply.result, reply.error);
    const { coord, tint } = reply.result.geometry;
    for (let j = 0; j < tint.length / 4; j++) {
      if (tint[j * 4 + 3] !== FINISH.text) continue;
      const column = Math.round(coord[j * 2] * signColumns('fanoe'));
      const row = Math.round(coord[j * 2 + 1] * SIGN_ROWS) - 1;
      const index = column * SIGN_ROWS + row;
      if (index >= SIGNS.fanoe.length) {
        labels.add(names[index]);
        placed.push(index);
      }
      j += 3;
    }
  }
}
assert.equal(houseSign(null, 0, 0), null);
assert.equal(signColumns('luebbecke'), 2);
assert.deepEqual(labels, new Set(names.slice(SIGNS.fanoe.length)));
assert.deepEqual(placed.sort(), expected.sort(), 'Include every occurrence of repeated names');
assert.equal(finishes, 501);
console.log(`✔ ${finishes} cottage finishes, ${placed.length} façades carry ${labels.size} distinct house names`);
