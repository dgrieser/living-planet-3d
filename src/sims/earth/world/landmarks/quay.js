/**
 * The quay of Nordby from the marina to the ferry: rusty sheet piles under a kerb of concrete, behind it a low walk and the wall that keeps
 * the street. Edge, step and levels from the laser scan, look after a photo on Wikimedia Commons (Nordby havn Fanø).
 */
import { KIND, LAYING } from './kit.js';
import { bench, mooringPost, relief } from './promenade.js';

/** x, z of the edge (from south to north, coordinates of the area), height of the walk, of the street, width of the walk (0: no step) */
const LINE = [
  [96.9, -5180.0, 1.65, 1.98, 0.0], [98.0, -5189.3, 1.35, 2.00, 2.8], [99.1, -5199.2, 1.35, 2.01, 2.8], [100.8, -5209.2, 1.36, 2.02, 2.8], [102.7, -5219.0, 1.34, 2.01, 2.8],
  [104.9, -5228.7, 1.32, 2.02, 2.8], [107.1, -5238.5, 1.33, 2.02, 2.8], [109.0, -5248.3, 1.34, 2.01, 2.8], [111.2, -5258.0, 1.34, 2.01, 2.8], [113.2, -5267.8, 1.35, 2.01, 2.7],
  [115.5, -5277.6, 1.34, 2.01, 2.8], [117.4, -5287.4, 1.33, 2.01, 2.5], [119.9, -5297.1, 1.33, 2.01, 2.8], [121.6, -5306.9, 1.34, 2.01, 2.8], [123.7, -5316.7, 1.33, 2.01, 2.4],
  [126.1, -5326.4, 1.32, 2.00, 2.8], [128.1, -5336.2, 1.29, 2.00, 2.8], [130.3, -5346.0, 1.29, 2.00, 2.8], [132.6, -5355.7, 1.29, 1.94, 2.5], [135.1, -5365.5, 1.29, 1.93, 2.9],
  [138.5, -5374.9, 1.29, 1.99, 2.8], [142.1, -5384.3, 1.28, 1.98, 3.2], [145.6, -5393.6, 1.28, 1.97, 3.2], [149.3, -5402.9, 1.28, 1.98, 2.8], [152.8, -5412.3, 1.28, 1.98, 2.8],
  [156.0, -5421.5, 1.28, 1.98, 2.8], [157.2, -5431.3, 1.28, 1.98, 2.8], [158.2, -5441.1, 1.49, 1.99, 2.6], [159.8, -5451.1, 1.90, 1.97, 0.0], [161.6, -5460.9, 1.90, 1.82, 0.0],
  [164.3, -5470.6, 1.84, 1.80, 0.0], [167.7, -5480.1, 1.83, 1.84, 0.0], [171.4, -5489.4, 1.84, 1.88, 0.0], [175.4, -5498.6, 1.85, 1.89, 0.0], [180.1, -5507.4, 1.94, 1.96, 0.0],
  [185.2, -5516.1, 2.04, 2.01, 0.0], [190.7, -5524.4, 2.23, 2.10, 0.0], [194.8, -5533.3, 2.30, 2.24, 0.0], [198.1, -5542.8, 2.28, 2.37, 0.0], [201.4, -5552.2, 2.30, 2.43, 0.0],
  [204.9, -5561.6, 2.33, 2.39, 0.0], [206.6, -5566.4, 2.31, 2.39, 0.0],
];
export const QUAY = { id: 'quay', model: 'quay', x: LINE[18][0], z: LINE[18][1], range: 6000 };

const CONCRETE = { scan: 'plaster_rough', color: [0.33, 0.32, 0.285] };
const WORN = { scan: 'plaster_rough', color: [0.22, 0.212, 0.185] };
const ASPHALT = { kind: KIND.paving, laying: LAYING.asphalt, color: [0.115, 0.112, 0.105] };
const SLABS = { kind: KIND.paving, laying: LAYING.square, color: [0.283, 0.268, 0.237] };
const SETTS = { kind: KIND.paving, laying: LAYING.oblong, color: [0.20, 0.19, 0.174] };
const CAST = { kind: KIND.paving, laying: LAYING.cast, color: [0.243, 0.232, 0.203] };
const GRATING = { kind: KIND.paving, laying: LAYING.grating, color: [0.092, 0.063, 0.046] };
const SILVERED = { scan: 'wood_planks', color: [0.174, 0.145, 0.114] };
const RUST = { scan: 'metal_corrugated', color: [0.115, 0.058, 0.032] };
const WET = { scan: 'metal_corrugated', color: [0.028, 0.026, 0.017] };
const TIMBER = { scan: 'wood_planks', color: [0.05, 0.04, 0.03] };
const IRON = { color: [0.014, 0.014, 0.016] };
const YELLOW = { color: [0.55, 0.36, 0.03], kind: KIND.metal };
const OUT = 0.55; // m – the piles stand this far in front of the surveyed edge, clear of the slope of the terrain
const KERB = [0.5, 0.26]; // width, height
const TIDE = 0.55; // m above the sea: below it the piles are overgrown

const WALK = 0.15;
// Gaps in the surveyed Langelinie barrier, as fractions of the ten-metre
// segments. The posts and the stair cheeks share the very same openings.
const STAIRS = new Map([[3, 0.2], [6, 0.56], [13, 0.26], [19, 0.25], [24, 0.48]]);
const SEATS = new Map([[2, 0.52], [5, 0.36], [8, 0.47], [10, 0.38], [12, 0.55], [15, 0.51], [18, 0.55], [21, 0.4], [23, 0.36], [26, 0.42]]);

// The metre-grid terrain rounds the retaining wall into a bank. Keep its
// foot on the flat part of the survey and carry the cap back to the road.
const wallOffset = (i) => Math.min(2.12, LINE[i][4] - 0.25);

// The paving sits above the terrain's sloping approximation of the quay.
// Interpolate along the same stations for the flying camera and walkers.
export function quayWalkAt(x, z, margin = 0) {
  if (x < 94 || x > 159 || z > LINE[1][1] || z < LINE[27][1]) return -Infinity;
  for (let i = 1; i < 27; i++) {
    const a = LINE[i], b = LINE[i + 1];
    if (z < b[1]) continue;
    const t = (z - a[1]) / (b[1] - a[1]);
    const setback = a[0] + (b[0] - a[0]) * t - x;
    if (setback < -margin || setback > wallOffset(i) + t * (wallOffset(i + 1) - wallOffset(i)) + margin) return -Infinity;
    return a[2] + t * (b[2] - a[2]) + WALK;
  }
  return -Infinity;
}

export function quay(m) {
  const drop = (x, z) => (x * x + z * z) / (2 * 6371000);
  const zero = drop(QUAY.x, QUAY.z);
  const n = LINE.map((p, i) => {
    const [a, b] = [LINE[Math.max(0, i - 1)], LINE[Math.min(LINE.length - 1, i + 1)]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; // towards the water
  });
  /** Point `out` metres in front of the edge at station i, `y` above the sea */
  const at = (i, out, y) => {
    const [x, z] = [LINE[i][0] + n[i][0] * out, LINE[i][1] + n[i][1] * out];
    return [x - QUAY.x, y - drop(x, z) + zero, z - QUAY.z];
  };
  const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
  m.at([97 - QUAY.x, 3.98 + zero - drop(97, -5328), -5328 - QUAY.z], 1.353, () => terrace(m));
  for (let i = 0; i + 1 < LINE.length; i++) {
    const j = i + 1;
    const low = [LINE[i][2], LINE[j][2]];
    const step = Math.min(LINE[i][4], LINE[j][4]);
    /** strip along the quay between two lines (distance in front of the edge, height above `level`) */
    const strip = (level, [o0, h0], [o1, h1], material) => m.quad(at(i, o0, level[0] + h0), at(i, o1, level[0] + h1), at(j, o1, level[1] + h1), at(j, o0, level[1] + h0), material);
    const zeroes = [0, 0];
    strip(low, [OUT - KERB[0], 0], [OUT - KERB[0], KERB[1]], WORN);
    strip(low, [OUT - KERB[0], KERB[1]], [OUT + 0.06, KERB[1]], CONCRETE);
    strip(low, [OUT + 0.06, KERB[1]], [OUT + 0.06, -0.3], WORN);
    strip(low, [OUT + 0.06, -0.3], [OUT, -0.3], WORN);
    m.quad(at(i, OUT, low[0] - 0.3), at(i, OUT, TIDE), at(j, OUT, TIDE), at(j, OUT, low[1] - 0.3), RUST);
    strip(zeroes, [OUT, TIDE], [OUT, -4], WET);
    const walk = WALK;
    if (step) {
      // Follow the bend with the joints, the gutter and the narrow granite
      // border right up to the foot of the wall.
      const pavement = (s, offset) => at(s, offset, LINE[s][2] + walk);
      const foot = (s) => 0.4 - wallOffset(s);
      const row = i * 12;
      m.quad(pavement(i, foot(i)), pavement(i, -0.11), pavement(j, -0.11), pavement(j, foot(j)), SLABS,
        { uv: [[row, 0], [row, 3.6], [row + 12, 3.6], [row + 12, 0]] });
      const border = (s) => at(s, -wallOffset(s), LINE[s][2] + walk + 0.071);
      m.quad(border(i), pavement(i, foot(i)), pavement(j, foot(j)), border(j), SETTS,
        { uv: [[0, 0], [1.6, 0], [1.6, 25.6], [0, 25.6]] });
      strip(low, [-0.11, walk], [OUT - KERB[0], walk], GRATING);
      strip(low, [OUT - KERB[0], KERB[1] + 0.018], [OUT + 0.07, KERB[1] + 0.018], TIMBER);
      strip(low, [OUT + 0.07, KERB[1] + 0.018], [OUT + 0.07, KERB[1] - 0.1], TIMBER);

      const between = (t, point) => mix(point(i), point(j), t);
      const wall = (t, out, up) => between(t, (s) => at(s, out - wallOffset(s), LINE[s][3] + up));
      const base = (t, out) => between(t, (s) => pavement(s, out - wallOffset(s)));
      // Paved verge on the street side, also under the top landing.
      m.quad(wall(0, -1.65, 0), wall(0, -0.5, 0), wall(1, -0.5, 0), wall(1, -1.65, 0), WORN);
      const opening = STAIRS.get(i);
      function section(a, b) {
        m.quad(wall(a, -0.55, -0.3), wall(a, -0.55, 0.22), wall(b, -0.55, 0.22), wall(b, -0.55, -0.3), WORN);
        m.quad(wall(a, -0.55, 0.22), wall(a, 0, 0.22), wall(b, 0, 0.22), wall(b, -0.55, 0.22), CONCRETE);
        m.quad(wall(a, 0, 0.22), base(a, 0.21), base(b, 0.21), wall(b, 0, 0.22), CAST,
          { uv: [[a * 12, 1], [a * 12, 0.2], [b * 12, 0.2], [b * 12, 1]] });
      }
      if (opening) {
        const a = opening - 0.125, b = opening + 0.125;
        section(0, a);
        section(b, 1);
        for (const t of [a, b]) {
          m.quad(base(t, -0.55), base(t, 0.21), wall(t, 0, 0.22), wall(t, -0.55, 0.22), WORN, { flip: t === a });
        }
        // Three treads and a landing. Interpolate each corner between
        // the street and the walk, so the first riser meets the slabs.
        const tread = (t, o, h) => mix(base(t, o), wall(t, o, 0.05), h / 4);
        for (let h = 1; h <= 4; h++) {
          const front = 1.04 - 0.31 * h, back = h === 4 ? -0.9 : front - 0.31;
          m.quad(tread(a, front, h - 1), tread(b, front, h - 1), tread(b, front, h), tread(a, front, h), WORN);
          m.quad(tread(a, back, h), tread(a, front, h), tread(b, front, h), tread(b, back, h), CONCRETE);
          for (const t of [a, b]) {
            m.quad(base(t, back), base(t, front), tread(t, front, h), tread(t, back, h), WORN, { flip: t === b });
          }
        }
        for (const t of [a + 0.008, b - 0.008]) {
          const rail = (out, h) => { const p = base(t, out); p[1] += h; return p; };
          m.tube([rail(0.8, 0), rail(0.8, 0.81), rail(0.75, 0.88), wall(t, -0.28, 0.9), wall(t, -0.4, 0.9),
            wall(t, -0.47, 0.84), wall(t, -0.47, 0.02)], 0.029, IRON, 8);
        }
      } else section(0, 1);

      const yaw = (a, b) => Math.atan2(a[2] - b[2], b[0] - a[0]);
      const turn = yaw(base(0, 0), base(1, 0));
      for (let k = 0; k < 5; k++) {
        const t = (k + 0.5) / 5;
        if (opening && Math.abs(t - opening) < 0.145) continue;
        m.at(wall(t, -0.22, 0.22), 0, () => m.turned([[0.093, 0], [0.052, 0.39], [0.078, 0.59], [0.1, 0.62], [0, 0.64]], IRON, { sides: 8, smooth: true }));
      }
      if (SEATS.has(i)) m.at(base(SEATS.get(i), 0), turn, () => bench(m, i === 12));
      const along = yaw(pavement(i, 0), pavement(j, 0));
      if (i % 2 === 0) {
        // Centre of one of the ten flags in this bay, in the middle row.
        const tile = between(opening ? 0.15 : 0.45, (s) => pavement(s, (foot(s) - 0.11) / 2));
        m.at(tile, along, () => relief(m, i / 2 - 1));
      }
      for (let k = 0; k < (i % 2 ? 1 : 2); k++) {
        const t = i % 2 ? 0.5 : 0.16 + 0.67 * k;
        m.at(between(t, (s) => pavement(s, 0.72)), along, () => mooringPost(m, i + k));
      }
    } else strip(low, [-1.1, walk - 0.18], [OUT - KERB[0], walk], ASPHALT);
    // the profile of the piles, fenders of timber, now and then a ladder
    const length = Math.hypot(LINE[j][0] - LINE[i][0], LINE[j][1] - LINE[i][1]);
    const count = Math.round(length / 0.8);
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count;
      const side = (o, y) => mix(at(i, o, y), at(j, o, y), t);
      const top = low[0] + (low[1] - low[0]) * t - 0.3;
      if (k % 5 === 2) m.beam(side(OUT + 0.15, -2), side(OUT + 0.15, top + 0.4), 0.24, 0.24, TIMBER);
      else {
        m.beam(side(OUT, TIDE), side(OUT, top), 0.4, 0.2, RUST);
        m.beam(side(OUT, -2), side(OUT, TIDE), 0.4, 0.2, WET);
      }
    }
    if (i % 4 === (step ? 0 : 1)) {
      const top = low[0] + KERB[1];
      for (const t of [0.48, 0.48 + 0.45 / length]) {
        const side = (o, y) => mix(at(i, o, y), at(j, o, y), t);
        m.tube([side(OUT + 0.24, -1.5), side(OUT + 0.24, top + 0.5), side(OUT - 0.1, top + 0.62), side(OUT - 0.42, top)], 0.028, YELLOW, 6);
      }
      for (let y = -1.2; y < top; y += 0.3) m.beam(mix(at(i, OUT + 0.24, y), at(j, OUT + 0.24, y), 0.48), mix(at(i, OUT + 0.24, y), at(j, OUT + 0.24, y), 0.48 + 0.45 / length), 0.03, 0.03, IRON);
    }
  }
}

// Fanø Krogaard's raised terrace. The spring orthophoto shows a pair
// of square shades near the house and small parasols along the sea wall.
function terrace(m) {
  const cream = { color: [0.79, 0.743, 0.604] };
  const lime = { scan: 'plaster_rough', color: [0.71, 0.69, 0.62] };
  const brick = { kind: KIND.paving, laying: LAYING.oblong, color: [0.335, 0.185, 0.12] };
  m.box([-7.8, -0.8, 0.85], [18.3, 0, 9.84], brick);
  m.box([-7.92, -0.74, 0.8], [-7.65, 0.78, 9.88], lime);
  for (const [a, b] of [[-7.9, 6.96], [8.52, 18.33]]) {
    m.box([a, -2.02, 9.7], [b, 0.76, 9.93], lime);
    m.box([a, 0.76, 9.66], [b, 0.82, 9.98], CONCRETE);
    m.box([a, 0.82, 9.7], [b, 0.89, 9.92], TIMBER);
  }
  for (let i = 0; i < 10; i++) {
    m.box([7, -1.88, 9.84 + i * 0.28], [8.51, -0.17 * i, 10.12 + i * 0.28], CONCRETE);
  }
  function shade(r, sides) {
    m.tube([[0, 0, 0], [0, 2.85, 0]], 0.032, TIMBER);
    m.turned([[r, 2.19], [r, 2.31], [0.34 * r, 2.56], [0, 2.77]], cream, { sides, start: Math.PI / sides });
    m.turned([[0, 2.75], [r, 2.28]], WORN, { sides, start: Math.PI / sides });
    m.turned([[0.38, 0], [0.38, 0.07], [0.081, 0.09], [0.081, 0.72], [0.54, 0.73], [0.54, 0.79], [0, 0.79]], SILVERED, { sides: 10 });
    for (const d of [-1, 1]) m.at([0.82 * d, 0, 0], d * Math.PI / 2, () => {
      m.box([-0.22, 0.41, -0.21], [0.22, 0.46, 0.22], TIMBER, '');
      for (const x of [-0.19, 0.19]) {
        m.beam([x, 0, -0.19], [x, 0.86, 0.23], 0.038, 0.042, IRON);
        m.beam([x, 0, 0.19], [x, 0.45, -0.18], 0.038, 0.042, IRON);
      }
      for (const h of [0.69, 0.8]) m.box([-0.21, h, 0.16], [0.21, h + 0.083, 0.21], SILVERED, '');
    });
  }
  for (const x of [-6.25, -2.92, 0.54, 4.07, 10.58, 14.19, 16.97]) m.at([x, 0, 8.29], 0, () => shade(1.21, 8));
  for (const x of [2.26, 13.44]) m.at([x, 0, 4.02], 0, () => shade(2.23, 4));
}
