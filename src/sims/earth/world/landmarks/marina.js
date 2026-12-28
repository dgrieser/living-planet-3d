/** Nordby south of Langelinie. The land survey leaves the jetty and the
 * marina at seabed height. Use the same sections for decking and footing. */
import { alongLine, KIND, LAYING } from './kit.js';
import { board } from './lettering.js';

export const MARINA = { id: 'marina', model: 'marina', x: 148, z: -4920, range: 1700 };
const PILES = { scan: 'wood_planks', color: [0.063, 0.051, 0.04] };
const timber = { scan: 'wood_planks', color: [0.246, 0.208, 0.166] };
const grey = { kind: KIND.metal, color: [0.31, 0.326, 0.32] };
const iron = { kind: KIND.metal, color: [0.023, 0.024, 0.025] };
const cap = { color: [0.71, 0.706, 0.642] };
const stone = { kind: KIND.paving, laying: LAYING.cast, color: [0.195, 0.186, 0.171] };
const red = { color: [0.55, 0.022, 0.013] };
const decks = [
  // Postvejen, Mastebro, Nordlig bro, Jollebro and Sydlige bro.
  [[107, -5026], [140.8, -5054.7], 3.13, 2.17, 2.21],
  [[136, -5056.8], [143, -5048.5], 1.65, 2.21, 2.21],
  [[115, -4864], [135, -4861.8], 2.88, 2.28, 1.41],
  [[135, -4861.8], [157, -4863.1], 2.87, 1.41, 1.41],
  [[109, -4830.1], [126, -4831.5], 1.39, 2.23, 1.41],
  [[126, -4831.5], [221.3, -4836.6], 2.46, 1.41, 1.41],
  [[124, -4788.5], [129.4, -4831.7], 1.78, 1.41, 1.41],
  [[104.5, -4787.6], [120, -4788.3], 1.38, 2.27, 1.41],
  [[120, -4788.3], [210.6, -4793.3], 2.45, 1.41, 1.41],
];
const drop = (x, z) => (x * x + z * z) / 12742000;
const pos = (x, h, z) => [x - MARINA.x, h - drop(x, z) + drop(MARINA.x, MARINA.z), z - MARINA.z];

export function marinaAt(x, z) {
  if (x < 103 || x > 224 || z < -5060 || z > -4785 || (z > -5023 && z < -4867)) return -Infinity;
  for (const [a, b, w, h, end] of decks) {
    const [t, d] = alongLine(a, b, x, z);
    if (t >= 0 && t <= 1 && Math.abs(d) <= w / 2) return h + (end - h) * t;
  }
  return -Infinity;
}

function jetty(m, [a, b, w, h, end], index) {
  const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz);
  const rise = end - h + drop(...a) - drop(...b);
  m.at(pos(a[0], h, a[1]), Math.atan2(-dz, dx), () => {
    const n = Math.ceil(length / 4.7), r = w / 2;
    m.slab([[0, 0, r], [length, rise, r], [length, rise, -r], [0, 0, -r]], timber, 0.193, PILES);
    for (const d of [-1, 1]) {
      const z = (r - 0.082) * d;
      m.beam([0, -0.22, z], [length, rise - 0.22, z], 0.21, 0.22, PILES);
      if (w < 1.6 || (index === 0 && d < 0)) {
        for (const y of [0.56, 1.06]) m.beam([0, y, z], [length, y + rise, z], 0.062, 0.074, grey);
      }
      for (let j = 0; j <= n; j++) {
        const x = length * j / n, y = rise * j / n;
        const top = w < 1.6 || (index === 0 && d < 0) ? 1.07 : 0.27;
        if (index === 0 && j === 0 || index === 6 && (j === 0 || j === n)) continue;
        m.tube([[x, -5, z], [x, y + top, z]], 0.104, PILES, 8);
        m.box([x - 0.1, y + top - 0.037, z - 0.1], [x + 0.1, y + top + 0.019, z + 0.1], cap);
        if (index === 5 || index === 8) {
          m.beam([x - 0.15, y + 0.14, z], [x + 0.15, y + 0.14, z], 0.053, 0.05, grey);
          if (index === 5 || d < 0) m.tube([[x, -5, d * 11], [x, 1.16, d * 11]], 0.078, PILES, 6);
        }
      }
    }
    for (let i = 1; i < length / 0.35; i++) {
      const x = i * 0.35, y = rise * x / length;
      m.beam([x, y, -r], [x, y, r], 0.014, 0.014, PILES);
    }
  });
}

// Black 24-pounder on a stepped wooden naval carriage. See Fanø
// Marineforening's photograph of the restored gun and plinth.
function cannon(m) {
  m.box([-0.94, -0.38, -1.46], [0.94, 0.18, 1.46], stone);
  for (const x of [-0.46, 0.46]) {
    for (let i = 0; i < 4; i++) {
      m.box([x - 0.105, 0.39 + 0.164 * i, -1.08 + i * 0.284], [x + 0.105, 0.55 + 0.164 * i, 0.94 - i * 0.076], PILES, '');
    }
    for (const z of [-0.721, 0.724]) {
      m.tube([[0, 0.42, z], [x * 1.7, 0.42, z]], 0.083, iron);
      m.tube([[x * 1.23, 0.42, z], [x * 1.54, 0.42, z]], 0.243, iron, 14);
      m.box([x * 1.59 - 0.041, 0.36, z - 0.057], [x * 1.59 + 0.041, 0.48, z + 0.057], grey);
    }
  }
  m.tube([[-0.62, 1.01, 0.21], [0.62, 1.01, 0.21]], 0.117, iron);
  const p = (z) => [0, 1.075 + z * 0.091, z];
  m.tube([p(-1.18), p(1.59)], 0.196, iron, 18);
  m.tube([p(-1.07), p(-0.02)], 0.244, iron, 18);
  for (const z of [-1.12, -0.68, -0.094, 1.47]) m.tube([p(z), p(z + 0.077)], z > 0 ? 0.23 : 0.26, iron, 18);
  m.face(Array.from({ length: 20 }, (_, j) => [Math.cos(j * 0.31416) * 0.198, 1.22 + Math.sin(j * 0.31416) * 0.198, 1.592]), iron);
  m.tube([p(1.52), p(1.62)], 0.107, { color: [0.004, 0.004, 0.004] }, 16);
  m.box([-0.32, 0.44, -1.117], [0.32, 0.781, -1.079], { kind: KIND.metal, color: [0.415, 0.279, 0.097] });
}

function post(m, x, z, y, tall) {
  const h = tall ? 1.04 : 0.62;
  m.at(pos(x, y, z), 0, () => {
    m.turned([[0.139, -0.48], [0.127, h], [0, h + 0.026]], PILES, { sides: 8 });
    if (tall) m.turned([[0.134, h - 0.2], [0.134, h - 0.1]], cap, { sides: 8 });
  });
}

export function marina(m) {
  decks.forEach((s, i) => jetty(m, s, i));
  for (const [x, z, y] of [[110.5, -5015.5, 2.16], [131.1, -4955.7, 2.31]]) m.at(pos(x, y, z), 1.775, () => cannon(m));
  // Timber baulks bound the parking apron and leave the two accesses free.
  for (const [x, z, u, v, n] of [[108, -4964, 130, -4962, 4], [132, -4961, 201, -4906, 12], [199, -4899, 112, -4889, 13],
    [104, -4947, 113, -4944, 2], [101, -4933, 92, -4895, 5], [116, -5009, 125, -4972, 5]]) {
    for (let i = 0; i < n; i++) {
      const t = i / n, px = x + (u - x) * t, pz = z + (v - z) * t;
      const y = pz < -4970 ? 2.23 : 2.39;
      const angle = Math.atan2(z - v, u - x);
      for (const d of [-1, 1]) post(m, px + Math.cos(angle) * d * 0.75, pz - Math.sin(angle) * d * 0.75, y, false);
      m.at(pos(px, y + 0.52, pz), angle, () => m.box([-1.01, -0.09, -0.1], [1.01, 0.08, 0.1], timber, ''));
    }
  }
  for (const [x, z, y, yaw, name] of [[107, -4946, 2.37, 3.32, 'P'], [101, -4931, 2.29, -0.4, 'P'], [134.2, -5467, 1.91, 2.58, 'P'],
    [141, -5551, 2.39, 0.3, 'P'], [145, -5513, 2.15, 0.42, 'Fanø Bad  →'], [129.2, -5454.3, 2, 2.98, 'Sønderho  ↑']]) {
    m.at(pos(x, y, z), yaw, () => {
      m.tube([[0, -0.46, 0], [0, 2.65, 0]], 0.044, grey);
      board(m, name, 0, 2.32, 0.113, name === 'P' ? 0.66 : 2.25, 0.65, iron);
    });
  }
  for (const z of [-4997, -4986]) {
    m.at(pos(99.1, 2.37, z), 0, () => {
      m.box([-0.885, -0.41, -1.24], [0.885, 0.148, 1.24], stone);
      m.turned([[0.097, 0.11], [0.094, 1.13], [0, 1.14]], cap);
      for (const h of [0.36, 0.74]) m.turned([[0.098, h], [0.098, h + 0.198]], red);
    });
  }
  // Clubhouse terrace and dinghy cradles on the lawn by the slip.
  m.at(pos(81, 3.23, -4802), 1.19, () => {
    m.box([-4.7, -0.65, -2.7], [4.7, 0.03, 1.8], timber);
    m.box([-4.8, 2.44, -2.75], [4.8, 2.56, 1.94], cap, '');
    for (const x of [-4.6, -1.55, 1.55, 4.6]) m.box([x - 0.065, 0, 1.61], [x + 0.065, 2.48, 1.74], cap);
  });
  for (let i = 0; i < 7; i++) m.at(pos(87 + i * 3.07, 2.81, -4842 + i * 0.97), 0.38, () => {
    for (const z of [-1.32, 1.32]) m.box([-0.88, -0.45, z - 0.076], [0.88, 0.34, z + 0.076], PILES);
    m.box([-0.74, 0.29, -1.91], [0.74, 0.57, 1.71], cap);
    m.beam([0, 0.43, 1.66], [0, 0.41, 2.15], 0.84, 0.24, cap);
    m.box([-0.07, 0.57, -1.83], [0.07, 0.64, 1.72], grey);
  });
}
