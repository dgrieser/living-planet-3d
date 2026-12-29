import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three/webgpu';
import { readFileSync, readdirSync } from 'node:fs';
import { createFrame } from '../src/sims/earth/core/frame.js';
import { meshGrid, triangleHeight } from '../src/sims/earth/world/terrain.js';
import { Model } from '../src/sims/earth/world/landmarks/kit.js';
import { QUAY, quay, quayWalkAt } from '../src/sims/earth/world/landmarks/quay.js';
import { beachPath, fitRoads } from '../src/sims/earth/data/fanoePaths.js';
import { markings, nordbyPaint } from '../src/sims/earth/world/nordbyPaint.js';
import { createPopulation } from '../src/sims/earth/model/wildlife.js';
import { PAELEBJERG, paelebjerg, platformAt } from '../src/sims/earth/world/landmarks/paelebjerg.js';
import { KIKKEBJERG, kikkebjerg, summitAt } from '../src/sims/earth/world/landmarks/kikkebjerg.js';
import { harbour } from '../src/sims/earth/world/landmarks/harbour.js';
import { GOLF, golf } from '../src/sims/earth/world/landmarks/golf.js';
import { createWildlife } from '../src/sims/earth/world/landmarks/wildlife.js';
import { MARINA, marinaAt, marina } from '../src/sims/earth/world/landmarks/marina.js';
import { RESORT, resort } from '../src/sims/earth/world/landmarks/resort.js';
import { FRONTS, frontage } from '../src/sims/earth/world/landmarks/frontages.js';
import { FOREST, playground, TEMPO, tempo } from '../src/sims/earth/world/landmarks/playground.js';
import { SHOPS } from '../src/sims/earth/world/landmarks/shops.js';
import { landmarkContact } from '../src/sims/earth/world/landmarks/contact.js';
import { contact, walk } from '../src/sims/earth/model/contact.js';
import { loadBundle } from '../src/sims/earth/core/bundle.js';
import { createRoute, FERRY } from '../src/sims/earth/world/landmarks/ferry.js';
import { retail } from '../src/sims/earth/world/houses/retail.js';
import { createFootprints, readBuildings } from '../src/sims/earth/world/houses/parse.js';
import { MOMENTS, PLACES } from '../src/sims/earth/model/moments.js';
import { attendance, BANK, createColony, MAX_SEALS } from '../src/sims/earth/model/seals.js';
import { CHUNK, DETAIL_CELL, FINISH, SIGN_ROWS, SIGNS } from '../src/sims/earth/world/houses/format.js';
import { cottageAt } from '../src/sims/earth/world/houses/cottages.js';
import { known } from '../src/sims/earth/world/houses/known.js';
import { houseSign, signColumns, signNames } from '../src/sims/earth/world/houses/names.js';

assert.equal(new Set(MOMENTS.map((m) => m.id)).size, MOMENTS.length, 'distinct moment links');
assert.equal(attendance(11, 0.1), 7);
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
  assert.equal(seals.filter((s) => s.phase === 'rest' && height(s.x) > 0.1).length, 7);
  play(115, 11, 0.1);
  assert.deepEqual([...phases], ['rest', 'out', 'round', 'in']);
  assert.equal(first.phase, 'rest');
  play(70, 6, -0.75);
  assert.ok(seals.every((s) => s.phase !== 'away'));
  assert.equal(seals.length, 16);
  for (const s of seals) assert.ok([s.x, s.z, s.yaw, s.target, s.scale, s.coat].every(Number.isFinite));
  play(60, 6, 0.7);
  assert.ok(seals.every((s) => s.phase === 'away'));
  play(1, 11, 0);
  assert.equal(first.phase, 'in');
  play(1, 11, -60);
  assert.ok(seals.every((s) => s.phase === 'away'));
}
console.log('✔ Nordby seals haul out, swim, return and leave with tide and season');

// Test the real meshes in the same frame used by first-person collision.
const frame = createFrame(55.4, 8.405);
function checkView(place, build, pose, level, checkAccess) {
  const model = new Model(() => 0);
  build(model);
  const geometry = model.geometry();
  const root = { visible: true, children: [{ geometry }] };
  const entry = { ...place, y: -(place.x ** 2 + place.z ** 2) / 12742000, root };
  const landmarks = { obstacleAt: landmarkContact([entry]) };
  const [x, , z] = frame.fromLonLat(pose.lon, pose.lat, 0);
  const ctx = { terrain: { heightAt: () => level }, modules: { landmarks } };
  assert.equal(contact(ctx, x, z, 0.29, level).hit, null, place.id + ' view is clear');
  assert.ok(geometry.attributes.position.array.every(Number.isFinite));
  checkAccess?.(ctx);
  geometry.dispose();
  const heading = pose.heading * Math.PI / 180;
  return (east, south) => {
    const dx = east - x, dz = south - z;
    const ahead = dx * Math.sin(heading) - dz * Math.cos(heading);
    assert.ok(ahead > 0 && Math.abs(dx * Math.cos(heading) + dz * Math.sin(heading)) < ahead * 0.45, place.id + ' is in view');
  };
}

// Walk both ways through each mapped gap. An uninterrupted retaining
// wall would stop the uphill approach, even if steps were drawn on it.
function checkStairs(ctx) {
  for (const [x, z, nx, nz] of [
    [101.18, -5211.16, 0.982, 0.19], [108.16, -5243.99, 0.982, 0.19], [122.15, -5309.45, 0.978, 0.21],
    [135.95, -5367.85, 0.94, 0.34], [154.34, -5416.72, 0.944, 0.329],
  ]) {
    const start = quayWalkAt(x - 0.8 * nx, z - 0.8 * nz);
    let feet = start;
    for (const direction of [1, -1]) {
      for (let i = 0; i < 22; i++) {
        const d = direction === 1 ? 0.8 + i / 10 : 3 - i / 10;
        const next = walk(ctx, x - d * nx, z - d * nz, -direction * nx / 10, -direction * nz / 10, feet, false);
        assert.ok(next.travelled > 0.099 && Math.abs(next.floor - feet) < 0.2, 'Clear, even treads at ' + z);
        feet = next.floor;
      }
      assert.ok(direction === 1 ? feet > start + 0.48 : feet < start + 0.06);
    }
  }
}

const sealsView = MOMENTS.find((m) => m.id === 'nordbySeals').camera;
const [qx, , qz] = frame.fromLonLat(sealsView.lon, sealsView.lat, 0);
const level = quayWalkAt(qx, qz);
assert.ok(level > 1.4 && level < 1.55, 'Seal view stands on the lower promenade');
assert.equal(quayWalkAt(154, qz), -Infinity, 'Channel stays open');
checkView(QUAY, quay, sealsView, level, checkStairs)(BANK.x, BANK.z);
checkView(FOREST, playground, PLACES.fanoe.find((p) => p.id === FOREST.id), 8.02, (ctx) => {
  assert.equal(contact(ctx, 1194, 2144.4, 0.29, 7.94).hit, 'wall', 'Owl by the parking area');
  assert.equal(contact(ctx, 1191, 2146, 0.29, 7.95).hit, null, 'Clear view of the owl');
  assert.equal(contact(ctx, 1201.95, 2130.33, 0.29, 7.86).hit, 'wall', 'Red gate');
  assert.equal(contact(ctx, 1294.1, 2102.5, 0.29, 8.2).hit, 'wall', 'Crocodile bench');
})(1283.17, 2123.19);
checkView(TEMPO, tempo, PLACES.fanoe.find((p) => p.id === TEMPO.id), 6.69, (ctx) => {
  for (let x = -935; x < -913; x += 0.25) {
    assert.equal(contact(ctx, x, -4354, 0.29, 6.69).hit, null, 'Trail between the eagle and biplane');
  }
  for (const [x, z] of [[-918.4, -4360.13], [-918.04, -4352.13], [-930.25, -4350], [-929.42, -4371.81]]) {
    assert.equal(contact(ctx, x, z, 0.29, 6.69).hit, 'wall', 'Shelter, biplane, swing and hill at ' + x);
  }
})(-918.4, -4361);
for (const [site, build, y, x, z] of [[GOLF, golf, 4.65, -782.55, -3390.47], [RESORT, resort, 7.68, RESORT.x, RESORT.z]]) {
  checkView(site, build, PLACES.fanoe.find((p) => p.id === site.id), y)(x, z);
}
assert.ok(Math.abs(marinaAt(111, -5029.36) - 2.175) < 0.001);
assert.equal(marinaAt(154, -4833), 1.41);
assert.equal(marinaAt(154, -4826), -Infinity);
assert.equal(marinaAt(112, -4900), -Infinity);
for (const site of [null, ...FRONTS]) {
  const m = new Model(() => 0);
  if (site) frontage(m, site);
  else {
    marina(m);
    const geometry = m.geometry();
    const root = { visible: true, children: [{ geometry }] };
    const y = -(MARINA.x ** 2 + MARINA.z ** 2) / 12742000;
    const obstacleAt = landmarkContact([{ ...MARINA, y, root }]);
    for (const [x, z, h] of [[110.5, -5015.5, 2.06], [131.1, -4955.7, 2.31]]) {
      const ctx = { terrain: { heightAt: () => h }, modules: { landmarks: { obstacleAt } } };
      assert.equal(contact(ctx, x, z, 0.29, h).hit, 'wall', 'Cannon at ' + z);
    }
    geometry.dispose();
  }
  assert.ok(m.index.length > 0 && m.position.every(Number.isFinite) && m.uv.every(Number.isFinite));
}
assert.equal(new Set(FRONTS.map((s) => s.id)).size, FRONTS.length);
assert.ok(known('fanoe', 1304, 2052.6).open);
assert.equal(known('luebbecke', 1304, 2052.6), null);
for (const shop of SHOPS) {
  const pose = PLACES.fanoe.find((p) => p.id === shop.id);
  const build = (model) => model.at([0, shop.level, 0], 0, () => shop.build(model));
  checkView(shop, build, pose, shop.level)(shop.x, shop.z);
}
console.log('✔ Promenade, rope course and shop cameras face their landmarks with room to stand');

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

// The two buildings at Kirkevejen 75 share one model. Neither may
// receive generic shop lettering or a second set of walls.
const rindby = readBuildings(await loadBundle('buildings/-2_-3.bin.gz'));
const restaurant = SHOPS.find((s) => s.id === 'stoppestedet');
const replaced = rindby.filter((b) => {
  const x = b.x - 2 * CHUNK, z = b.z - 3 * CHUNK;
  return Math.hypot(x - restaurant.x, z - restaurant.z) < 30 && known('fanoe', x, z)?.hidden;
});
assert.deepEqual(replaced.map((b) => b.use).sort(), [323, 333]);

// The road tile leaves a hole for the black hut, but the building
// inventory omits it. Check the custom mesh and both flanking lanes.
const island = new Model(() => 0);
harbour(island);
const hutGeometry = island.geometry();
const hutRoot = { visible: true, children: [{ geometry: hutGeometry }] };
const hutContact = landmarkContact([{ x: 0, y: -(170 ** 2 + 5550 ** 2) / 12742000, z: 0, root: hutRoot }]);
const islandCtx = { terrain: { heightAt: () => 2.15 }, modules: { landmarks: { obstacleAt: hutContact } } };
assert.equal(contact(islandCtx, 130.9, -5395.22, 0.29, 2.15).hit, 'wall', 'Hut faces the approach');
for (const x of [126, 135]) assert.equal(contact(islandCtx, x, -5397, 0.29, 2.15).hit, null, 'Lanes clear of hut');
hutGeometry.dispose();

// Both ends of the green gable trim by Nordby harbour must terminate
// on the surveyed roof. The uncorrected strip overshoots it by 2.12 m.
const nordby = readBuildings(await loadBundle('buildings/0_-6.bin.gz'));
const gable = nordby.find((b) => Math.hypot(b.x - 108.54, b.z - 599.25) < 0.1);
assert.ok(gable.soffits.length > 0);
assert.ok(gable.soffits.every((f) => f.points.every((p) => p[1] <= gable.ridge + 0.03)));
assert.ok(gable.soffits.some((f) => f.points.some(([x, y, z]) => Math.hypot(x + 7.96, y - 5.46, z + 1.24) < 0.03)));
const platform = PLACES.fanoe.find((p) => p.id === 'paelebjerg');
const [px, , pz] = frame.fromLonLat(platform.lon, platform.lat, 0);
assert.ok(Number.isFinite(platformAt(px, pz)));
checkView(PAELEBJERG, paelebjerg, platform, platformAt(px, pz), (ctx) => {
  assert.equal(contact(ctx, 344.5, 1353.44, 0.29, platformAt(px, pz)).hit, 'wall', 'Rail behind the table');
  // Descend both flights over a lower terrain surface. The actual
  // treads must support the walker continuously, including at the bends.
  ctx.terrain.heightAt = () => 10;
  for (const route of [
    [[346.72, 1353.4], [346.93, 1351.2], [346.65, 1349.2], [341.2, 1341.3]],
    [[346.6, 1358.7], [349.6, 1361.8], [353.2, 1363.3], [359.7, 1366]],
  ]) {
    let feet = platformAt(px, pz);
    for (let i = 1; i < route.length; i++) {
      const [x, z] = route[i - 1], [u, v] = route[i];
      for (let k = 0; k < 100; k++) {
        const next = contact(ctx, x + (u - x) * k / 100, z + (v - z) * k / 100, 0.29, feet);
        assert.equal(next.hit, null, 'Pælebjerg steps are clear');
        assert.ok(Math.abs(next.floor - feet) < 0.2, 'Continuous treads');
        feet = next.floor;
      }
    }
  }
})(342.86, 1356.94);
checkView(KIKKEBJERG, kikkebjerg, PLACES.fanoe.find((p) => p.id === 'kikkebjerg'), 17.49, (ctx) => {
  for (let v = -3.5; v < 0; v += 0.1) {
    const x = KIKKEBJERG.x - v * 0.1, z = KIKKEBJERG.z + v;
    assert.equal(contact(ctx, x, z, 0.29, summitAt(x, z)).hit, null, 'Open pilot hut');
  }
})(KIKKEBJERG.x, KIKKEBJERG.z);

let reply;
globalThis.self = { postMessage(message) { reply = message; } };
await import('../src/sims/earth/world/houses/worker.js');
const names = signNames('fanoe');
const labels = new Set();
const expected = [];
const placed = [];
let finishes = 0;
const outlets = new Set();
assert.ok(signColumns('fanoe') * 256 <= 4096);
assert.equal(names[houseSign(null, -982.9, -1249.4)], 'Ancor');
for (const file of readdirSync(new URL('buildings/', base))) {
  if (!file.endsWith('.bin.gz')) continue;
  const key = file.split('.')[0];
  const [cx, cz] = key.split('_').map(Number);
  if (cz < -6) continue;
  const bundle = await loadBundle('buildings/' + file);
  const { meta, data } = bundle;
  const fronts = FRONTS.filter(({ x, z }) => Math.floor(x / CHUNK) === cx && Math.floor(z / CHUNK) === cz);
  if (fronts.length) {
    const footprints = createFootprints(readBuildings(bundle));
    for (const { id, x, z, rot } of fronts) {
      const wall = footprints.at(x - cx * CHUNK - 0.9 * Math.sin(rot), z - cz * CHUNK + 0.9 * Math.cos(rot));
      assert.ok(!wall, id + ' entrance faces a wall');
    }
  }
  const cells = new Set();
  for (let i = 0; i < meta.count; i++) {
    const x = data.bx[i], z = data.bz[i];
    const id = houseSign(meta.names[data.bName[i]], cx * CHUNK + x, cz * CHUNK + z);
    if (known('fanoe', cx * CHUNK + x, cz * CHUNK + z)?.store) {
      for (const [name, , , bx, bz] of retail) {
        if (Math.abs(bx - cx * CHUNK - x) < 0.11 && Math.abs(bz - cz * CHUNK - z) < 0.11) outlets.add(name);
      }
    }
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

assert.deepEqual(outlets, new Set(FRONTS.map((s) => s.id)));
// The same loaded z17 dune can span several mesh resolutions as the
// camera zooms out. Old split flags must not override a selected parent.
const parent = { z: 16 };
const dune = { z: 17, parent, children: [true, false, false, true].map((split) => ({ split })) };
assert.deepEqual(meshGrid(dune, 1), { zoom: 18, finer: 0b1001 });
dune.children[0].split = false;
assert.deepEqual(meshGrid(dune, 2), { zoom: 18, finer: 0b1000 });
dune.selectedAt = 3;
assert.deepEqual(meshGrid(dune, 3), { zoom: 17, finer: 0 });
parent.selectedAt = 4;
assert.deepEqual(meshGrid(dune, 4), { zoom: 16, finer: 0 });

// Check both possible diagonals of the terrain grid with a single
// raised corner. Bilinear samples would leave paws hanging in the air.
const corner = (x, y) => x === 1 && y === 1 ? 1 : 0;
for (const [u, v, h] of [[0.25, 0.75, 0.25], [0.75, 0.5, 0.5], [1.25, 0.5, 0.5], [1.75, 0.75, 0.25]]) {
  assert.equal(triangleHeight(u, v, corner), h);
}

// Road corrections in the packed attributes stay local to their
// Fanø chunks. The two disjoint paint regions share one stroke texture.
const flags = new Uint8Array(2 * 12);
const vertices = new Float32Array([4036 - 3072, 1, 6313 - 6144, 0, 0, 0, 4023 - 3072, 1, 6509 - 6144, 0, 0, 0]);
flags[4] = 5;
flags[16] = 13;
fitRoads(3, 6, [], vertices, flags);
assert.equal(flags[6], 255);
assert.equal(flags[19], 255);
assert.equal(beachPath(6750), null);
assert.ok(Math.abs(beachPath(6480).x - 4023) < 0.3);
const paint = nordbyPaint();
const strokes = markings();
assert.ok(strokes.every((s) => s.every(Number.isFinite) && s[4] > 0 && s[5] > 0));
assert.ok(strokes.filter(([x]) => x < 0).length >= 60, 'SuperBrugsen bay dividers');
const waterfront = strokes.filter(([, z]) => z > -5341 && z < -5319);
assert.ok(waterfront.length >= 3 && waterfront.every(([x, z]) => {
  const offset = x - 114 + (z + 5320) * 0.217;
  return offset > -0.2 && offset < 3.65;
}), 'Lane lines stay between the Langelinie kerbs');
const floats = paint.image.data;
for (let i = 0; i < floats[0]; i++) assert.ok(floats[i * 4] + 2 * floats[i * 4 + 1] <= floats.length / 4);
paint.dispose();

// The same isolated deer should react well before it is underfoot.
// Repeat with a slow frame to exercise the internal gait substeps.
for (const [mode, range] of [['walk', 22], ['drive', 41]]) {
  for (const fps of [10, 60]) {
    const local = createPopulation(() => 6);
    const start = { x: -1100, y: 7, z: -2080 };
    const seen = local.update(start, 0);
    const animal = seen.find((a) => a.kind === 'deer' && seen.filter((b) => b.group === a.group).length === 1);
    const x = animal.x;
    const eye = { x: x - range, z: animal.z, y: 7 };
    for (let i = 0; i < fps * 2; i++) local.update(eye, 1 / fps, mode);
    assert.ok(animal.alert && animal.x > x + 1 && animal.gait > 1, mode + ' flight at ' + fps + ' fps');
  }
}
const visitor = { x: -1300, y: 7, z: -2080 };
const sizes = { deer: new Set(), rabbit: new Set(), pheasant: new Set() };
for (const x of [-1500, -1300, -1100]) {
  const local = createPopulation(() => 6);
  const seen = local.update({ ...visitor, x }, 0);
  const groups = new Map();
  for (const a of seen) {
    if (!groups.has(a.group)) groups.set(a.group, []);
    groups.get(a.group).push(a);
  }
  for (const members of groups.values()) {
    const { kind } = members[0];
    sizes[kind].add(members.length);
    assert.ok(members.every((a) => a.kind === kind));
    const young = members.filter((a) => a.fawn);
    assert.equal(young.length, Number(kind === 'deer' && members.length === 3));
    assert.ok(young.every((a) => a.scale < 0.7 && !a.buck));
  }
  // Startle the group at the fawn's end. Keep the whole family in
  // range, including when the view distance cuts through the group.
  const baby = seen.find((a) => a.fawn);
  const family = groups.get(baby.group);
  const observer = { x: baby.x + 2, z: baby.z, y: 7 };
  for (let i = 0; i < 160; i++) {
    local.update(observer, 0.05);
    if (i === 0) assert.ok(family.every((a) => a.alert));
    assert.ok(Math.hypot(baby.x - family[0].x, baby.z - family[0].z) <= 5.75);
  }
  const edge = local.update({ ...observer, x: baby.x + 127.9, z: baby.z }, 0);
  assert.equal(edge.filter((a) => a.group === baby.group).length, 3);
}
assert.deepEqual(sizes, { deer: new Set([1, 2, 3]), rabbit: new Set([1, 3, 5]), pheasant: new Set([1]) });
const population = createPopulation((x) => x < -1230 ? 6 : NaN);
const herd = population.update(visitor, 0.016);
assert.deepEqual(new Set(herd.map((a) => a.kind)), new Set(['deer', 'rabbit', 'pheasant']));
const animal = herd[0];
const origin = { x: animal.x, z: animal.z };
visitor.x = animal.x - 3;
visitor.z = animal.z;
for (let i = 0; i < 12; i++) population.update(visitor, 1 / 60);
assert.ok(animal.alert && animal.attention > 0.7 && animal.speed < 0.05, 'Look up before fleeing');
for (let i = 12; i < 75; i++) population.update(visitor, 1 / 60);
assert.ok(animal.alert && animal.x > origin.x && animal.stride > 0);
for (let i = 0; i < 350; i++) {
  for (const a of population.update(visitor, 0.08)) assert.ok(a.x < -1230 && a.y === 6);
}
assert.equal(population.update({ ...visitor, y: 700 }, 1).length, 0);
// Exercise skinning, slope alignment and the pool through an altitude change.
const world = new Group();
const animals = createWildlife({
  world, modules: {}, env: { seaLevel: { value: 0 } },
  terrain: { heightAt: (x) => 6 + (x + 1300) * 0.02, coverAt: () => 10 },
});
const eye = { x: -1300, y: 7, z: -2080 };
animals.update({ eye, dt: 1 / 60, time: 0 });
const bodies = world.getObjectByName('Fanø wildlife').children;
assert.deepEqual(new Set(bodies.map((m) => m.name)), new Set(['deer', 'fawn', 'rabbit', 'pheasant']));
assert.equal(new Set(bodies.map((m) => m.material)).size, 1, 'All animals share a coat atlas');
assert.equal(new Set(bodies.map((m) => m.skeleton)).size, bodies.length, 'Independent poses');
const count = bodies.length;
world.updateMatrixWorld();
const shapes = new Map();
for (const mesh of bodies) {
  const { geometry, name } = mesh;
  if (shapes.has(name)) assert.equal(shapes.get(name), geometry);
  else shapes.set(name, geometry);
  const point = new Vector3();
  for (let i = 0; i < geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, point);
    assert.ok(mesh.boundingSphere.containsPoint(point), name + ' skin lies within the culling sphere');
  }
}
animals.update({ eye: { ...eye, y: 700 }, dt: 0.05, time: 1 });
assert.ok(bodies.every((m) => !m.visible));
animals.update({ eye, dt: 0.05, time: 2 });
assert.equal(bodies.length, count);
assert.ok(bodies.every((m) => m.visible));
animals.update({ eye: { x: 4023, y: 3.6, z: 6483 }, mode: 'walk', dt: 1 / 30, time: 3 });
world.updateMatrixWorld();
for (const name of ['cow', 'restingCow']) {
  const mesh = bodies.find((body) => body.name === name && body.visible);
  assert.ok(mesh);
  const point = new Vector3();
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i, point);
    assert.ok(mesh.boundingSphere.containsPoint(point), name + ' skin lies within the culling sphere');
  }
}
animals.dispose();
assert.equal(world.children.length, 0);
console.log('✔ Shopfronts, carved figures, resort pool, cannons, marina footing and animated wildlife');
