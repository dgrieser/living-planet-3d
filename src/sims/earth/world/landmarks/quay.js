/**
 * The quay of Nordby from the marina to the ferry: rusty sheet piles under a kerb of concrete, behind it a low walk and the wall that keeps
 * the street. Edge, step and levels from the laser scan, look after a photo on Wikimedia Commons (Nordby havn Fanø).
 */
import { KIND } from './kit.js';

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
const ASPHALT = { scan: 'plaster_rough', color: [0.115, 0.112, 0.105] };
const RUST = { scan: 'metal_corrugated', color: [0.115, 0.058, 0.032] };
const WET = { scan: 'metal_corrugated', color: [0.028, 0.026, 0.017] };
const TIMBER = { scan: 'wood_planks', color: [0.05, 0.04, 0.03] };
const IRON = { color: [0.014, 0.014, 0.016] };
const YELLOW = { color: [0.55, 0.36, 0.03], kind: KIND.metal };
const OUT = 0.55; // m – the piles stand this far in front of the surveyed edge, clear of the slope of the terrain
const KERB = [0.5, 0.26]; // width, height
const TIDE = 0.55; // m above the sea: below it the piles are overgrown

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
  for (let i = 0; i + 1 < LINE.length; i++) {
    const j = i + 1;
    const [low, high] = [[LINE[i][2], LINE[j][2]], [LINE[i][3], LINE[j][3]]];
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
    const walk = 0.15;
    if (step) {
      strip(low, [-step - 0.5, walk], [OUT - KERB[0], walk], ASPHALT);
      const wall = -step + 0.25;
      strip(high, [wall - 0.55, -0.3], [wall - 0.55, 0.22], WORN);
      strip(high, [wall - 0.55, 0.22], [wall, 0.22], CONCRETE);
      m.quad(at(i, wall, high[0] + 0.22), at(i, wall, low[0]), at(j, wall, low[1]), at(j, wall, high[1] + 0.22), WORN);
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
    if (i % 4 === 1) {
      const top = low[0] + KERB[1];
      for (const t of [0.48, 0.48 + 0.45 / length]) {
        const side = (o, y) => mix(at(i, o, y), at(j, o, y), t);
        m.tube([side(OUT + 0.24, -1.5), side(OUT + 0.24, top + 0.5), side(OUT - 0.1, top + 0.62), side(OUT - 0.42, top)], 0.028, YELLOW, 6);
      }
      for (let y = -1.2; y < top; y += 0.3) m.beam(mix(at(i, OUT + 0.24, y), at(j, OUT + 0.24, y), 0.48), mix(at(i, OUT + 0.24, y), at(j, OUT + 0.24, y), 0.48 + 0.45 / length), 0.03, 0.03, IRON);
    }
  }
}
