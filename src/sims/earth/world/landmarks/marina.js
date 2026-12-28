/** Nordby south of Langelinie. The land survey leaves the jetty and the
 * marina at seabed height. Use the same sections for decking and footing. */
import { Matrix4 } from 'three/webgpu';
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

// The restored 24-pounder, after Fanø Marineforening's photograph.
// The four solid trucks run on timber axles under stepped oak cheeks.
function navalGun(m) {
  const oak = { scan: 'wood_planks', turned: true, color: [0.043, 0.029, 0.022] };
  const brass = { kind: KIND.metal, color: [0.624, 0.454, 0.185] };
  const axle = { color: [0.041, 0.034, 0.031] };
  m.box([-0.967, -0.37, -1.52], [0.967, 0.112, 1.16], axle);
  m.box([-0.947, 0.112, -1.5], [0.947, 0.128, 1.14], stone);
  // Breeching crosspiece and the wedge under the breech.
  m.box([-0.413, 0.564, -0.885], [0.413, 0.711, -0.251], oak, '');
  m.beam([0, 0.758, -0.97], [0, 0.754, -0.38], 0.395, 0.092, PILES);
  for (const z of [-0.641, 0.613]) {
    m.box([-0.612, 0.333, z - 0.088], [0.612, 0.526, z + 0.088], oak, '');
    m.under(new Matrix4().makeRotationZ(-Math.PI / 2).setPosition(0, 0.415, z), () => {
      m.turned([[0, -0.868], [0.077, -0.868], [0.077, 0.868], [0, 0.868]], axle, { sides: 14 });
    });
    for (const d of [-1, 1]) {
      m.under(new Matrix4().makeRotationZ(-d * Math.PI / 2).setPosition(d * 0.597, 0.415, z), () => {
        m.turned([[0.075, -0.081], [0.257, -0.081], [0.279, -0.068], [0.279, 0.078], [0.263, 0.089],
          [0.122, 0.089], [0.11, 0.124], [0.074, 0.124]], oak, { sides: 20 });
        for (const y of [-0.065, 0.041]) m.turned([[0.279, y], [0.286, y], [0.286, y + 0.022], [0.279, y + 0.022]], iron, { sides: 20 });
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3;
          m.at([0.191 * Math.sin(a), 0.087, 0.191 * Math.cos(a)], 0, () =>
            m.turned([[0.019, 0], [0.017, 0.012], [0, 0.012]], iron, { sides: 6 }));
        }
      });
      m.beam([d * 0.785, 0.294, z - 0.023], [d * 0.785, 0.534, z + 0.023], 0.025, 0.029, iron);
    }
  }
  for (const d of [-1, 1]) {
    const plate = ([x0, y0, z0], [x1, y1, z1], paint, skip) =>
      m.box([d < 0 ? -x1 : x0, y0, z0], [d < 0 ? -x0 : x1, y1, z1], paint, skip);
    for (const [i, rear] of [-1.084, -0.73, -0.562, -0.389, -0.226].entries()) {
      const floor = 0.493 + i * 0.136;
      plate([0.286, floor, rear], [0.483, floor + 0.134, 0.858 - 0.042 * i], oak, '');
    }
    // Cap square, straps, ring bolt and maker's plate.
    const band = Array.from({ length: 11 }, (_, i) =>
      [d * 0.481, 1.18 + 0.121 * Math.sin(i * Math.PI / 10), 0.216 + 0.122 * Math.cos(i * Math.PI / 10)]);
    m.tube(band, 0.022, iron);
    for (const z of [0.094, 0.338]) plate([0.481, 0.734, z - 0.025], [0.502, 1.183, z + 0.025], iron);
    plate([0.484, 0.923, -0.192], [0.497, 1.137, -0.034], brass);
    for (let i = 0; i < 5; i++) plate([0.497, 0.964 + i * 0.028, -0.166], [0.499, 0.968 + i * 0.028, -0.064], PILES);
    m.tube([[d * 0.487, 0.793, -0.34], [d * 0.548, 0.632, -0.392]], 0.023, iron);
    m.tube(Array.from({ length: 13 }, (_, i) => [d * 0.548, 0.57 + 0.061 * Math.cos(i * Math.PI / 6),
      -0.392 + 0.061 * Math.sin(i * Math.PI / 6)]), 0.013, iron);
  }
  barrel(m, 1.146, 0.523);
  m.at([0, 0.128, -1.211], 0, () => roundShot(m));
}

// Both barrels point along local +Z. One continuous casting from the
// cascabel at the breech to the flared muzzle and back into the bore.
function barrel(m, h, reach) {
  const black = { color: [0.007, 0.008, 0.009] };
  const casting = { color: [0.034, 0.036, 0.04] };
  m.under(new Matrix4().makeRotationX(Math.PI / 2 - 0.095).setPosition(0, h, 0), () => {
    m.turned([[0, -1.285], [0.046, -1.274], [0.079, -1.23], [0.081, -1.18], [0.049, -1.14],
      [0.051, -1.06], [0.103, -1.06], [0.121, -1.032], [0.128, -1.003], [0.259, -1.003],
      [0.273, -0.982], [0.273, -0.93], [0.26, -0.917], [0.244, -0.02], [0.251, 0], [0.25, 0.025],
      [0.233, 0.042], [0.187, 1.013], [0.198, 1.025], [0.198, 1.05], [0.183, 1.063],
      [0.174, 1.39], [0.19, 1.47], [0.205, 1.48], [0.205, 1.53], [0.19, 1.547], [0.094, 1.547],
      [0.086, 1.535]], casting, { sides: 28 });
    m.turned([[0.086, 1.535], [0.086, 1.09], [0, 1.09]], black, { sides: 24 });
    m.box([-0.025, -1.006, -0.29], [0.025, -0.78, -0.252], iron, '');
    m.box([-0.017, 1.472, -0.223], [0.017, 1.525, -0.2], iron);
    m.under(new Matrix4().makeRotationZ(-Math.PI / 2).setPosition(0, 0.215, 0), () =>
      m.turned([[0, -reach], [0.086, -reach], [0.095, 0.013 - reach], [0.095, reach - 0.013], [0.086, reach], [0, reach]], casting, { sides: 16 }));
  });
}

// The gun at the walking jetty sits on oak sleepers, with a separate
// pyramid of round shot on a black tray to the right of the carriage.
function fixedGun(m) {
  const oak = { scan: 'wood_planks', turned: true, color: [0.35, 0.132, 0.045] };
  const base = { color: [0.032, 0.03, 0.028] };
  m.box([-0.424, -0.24, -1.012], [0.424, 0.095, 0.645], base);
  m.box([-0.404, 0.095, -0.995], [0.404, 0.111, 0.629], base);
  m.box([-0.352, 0.228, -0.929], [0.352, 0.361, 0.56], oak, '');
  m.box([-0.15, 0.36, -0.864], [0.15, 0.446, -0.57], oak);
  for (const d of [-1, 1]) {
    const x = d * 0.277;
    for (const [y, rear, front] of [[0.106, -0.93, 0.56], [0.362, -0.712, 0.553], [0.494, -0.527, 0.545], [0.626, -0.058, 0.537]]) {
      m.box([x - 0.074, y, rear], [x + 0.074, y + 0.129, front], oak, '');
    }
    for (const z of [-0.437, 0.429]) m.box([x - 0.075, 0.25, z], [x + 0.075, 0.625, z + 0.006], PILES);
  }
  barrel(m, 0.702, 0.369);
  m.at([-0.945, 0.086, 0.66], 0, () => roundShot(m));
}

function roundShot(m) {
  m.box([-0.257, -0.093, -0.254], [0.257, 0.048, 0.254], iron);
  for (let i = 0; i < 3; i++) {
    const row = 3 - i;
    for (let x = 0; x < row; x++) for (let z = 0; z < row; z++) {
      m.at([(x - 1 + i * 0.5) * 0.146, 0.121 + 0.104 * i, (z - 1 + i * 0.5) * 0.146], 0, () =>
        m.turned([[0, -0.073], [0.056, -0.047], [0.073, 0], [0.056, 0.047], [0, 0.073]], iron, { sides: 10, smooth: true, rounded: true }));
    }
  }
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
  m.at(pos(110.5, 2.06, -5015.5), 1.775, () => fixedGun(m));
  m.at(pos(131.1, 2.31, -4955.7), 1.775, () => navalGun(m));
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
