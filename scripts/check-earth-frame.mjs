// Checks the Living Earth's area frame (core/frame.js) against its Python twin (tools/earth-pipeline/lp/geo.py), the
// tile maths, the LPB container reader and the shared id tables. The reference values were printed by lp.geo.
import zlib from 'node:zlib';
import fs from 'node:fs';
import { createFrame, lonLatToTile, tileToLonLat, tileSize } from '../src/sims/earth/core/frame.js';
import { parseBundle, gunzip } from '../src/sims/earth/core/bundle.js';

let failed = 0;
const assert = (label, ok) => {
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✖'} ${label}`);
};
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const json = (name) => JSON.parse(fs.readFileSync(new URL(`../src/sims/earth/shared/${name}.json`, import.meta.url), 'utf8'));

const areas = json('areas');
// lp.geo.Frame(area).from_lonlat(lon, lat, h)
const REFERENCE = {"luebbecke": [[8.6183, 52.3028, 75, -0.0, 75.0, -0.0], [8.7451, 52.3605, 50, 8638.30707, 40.92209, -6428.10192], [8.5254, 52.268, 319.8, -6342.33164, 315.47985, 3868.41794]], "fanoe": [[8.405, 55.4, 0, 0.0, 0.0, -0.0], [8.4667, 55.3497, 3.5, 3914.02426, -0.15478, 5598.18763], [8.4814, 55.5037, -12, 4827.70239, -24.27551, -11547.73196]]};
for (const [id, points] of Object.entries(REFERENCE)) {
  const f = createFrame(areas[id].origin.lat, areas[id].origin.lon);
  for (const [lon, lat, h, x, y, z] of points) {
    assert(`${id}: ${lat}, ${lon} matches the pipeline's frame within 0.1 mm`, near(f.fromLonLat(lon, lat, h), [x, y, z], 1e-4));
    const back = f.toLonLat(x, y, z);
    assert(`${id}: … and back`, near([back.lon, back.lat], [lon, lat], 1e-8) && Math.abs(back.h - h) < 1e-3);
  }
}
const t = lonLatToTile(8.6183, 52.3028, 17);
assert('tile ↔ lon/lat round trip', near(tileToLonLat(t[0], t[1], 17), [8.6183, 52.3028], 1e-10));
assert('a zoom-17 tile is ≈ 187 m wide in Lübbecke', Math.abs(tileSize(Math.floor(t[1]), 17) - 187) < 0.5);

// a bundle as the Python writer lays it out
const values = new Float32Array([1.5, -2.25]);
const ids = new Uint8Array([7, 8, 9]);
let head = JSON.stringify({ area: 'test', sections: { ids: { type: 'u8', offset: 0, length: 3 }, values: { type: 'f32', offset: 4, length: 2 } } });
head += ' '.repeat((4 - (head.length % 4)) % 4);
const raw = Buffer.concat([Buffer.from('LPB1'), Buffer.from(new Uint32Array([head.length]).buffer), Buffer.from(head), Buffer.from(ids), Buffer.alloc(1), Buffer.from(values.buffer)]);
const packed = zlib.gzipSync(raw);
const { meta, data } = parseBundle(await gunzip(packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength)));
assert('LPB bundle: header and sections', meta.area === 'test' && [...data.ids].join() === '7,8,9' && [...data.values].join() === '1.5,-2.25');

const classes = json('classes');
assert('every ground class names a known material', Object.values(classes.classes).every((c) => classes.materials.includes(c.ground)));
assert('species ids are their positions', json('species').species.every((s, i) => s.id === i));

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
