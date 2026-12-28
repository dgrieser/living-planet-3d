/** Fanø Skovlegeplads. Positions from the 2025 Skråfoto and OSM,
 * construction and colours after fanoeskovlegeplads.dk/galleri.
 * The three sections tagged as ships form one long fishing-net course. */
import { Matrix4 } from 'three/webgpu';
import { owl, crocodile } from './carvings.js';

export const FOREST = { id: 'skovlegeplads', model: 'playground', x: 1285, z: 2096, range: 520 };
const log = { scan: 'wood_planks', color: [0.26, 0.194, 0.126] };
const grey = { scan: 'wood_planks', color: [0.28, 0.254, 0.207] };
const bark = { scan: 'wood_planks', color: [0.109, 0.067, 0.039] };
const rope = { color: [0.102, 0.083, 0.061] };
const seine = { color: [0.012, 0.245, 0.201] };
const hoop = { color: [0.043, 0.47, 0.39] };
const rubber = { color: [0.016, 0.017, 0.017] };
const chain = { color: [0.19, 0.192, 0.171] };

function post(m, x, z, h, r = 0.123, paint = grey) {
  m.at([x, 0, z], 0, () => m.turned([[r, -0.36], [r, h], [r * 0.89, h + 0.019], [0, h + 0.019]], paint, { sides: 8, smooth: true }));
}

function tunnel(m) {
  for (const x of [-4.25, 4.25]) {
    for (const z of [-1.52, 1.52]) {
      post(m, x, z, 2.74);
      m.tube([[x, -0.14, z], [x, 2.64, 0]], 0.091, grey, 8);
    }
    m.tube([[x, 2.61, -1.73], [x, 2.61, 1.73]], 0.108, grey, 8);
  }
  m.tube([[-4.58, 2.64, 0], [4.58, 2.64, 0]], 0.115, grey, 8);
  // A sagging fyke net with four stiff hoops. The two sets of
  // diagonals follow the same rings so the knots meet around the seam.
  const point = (i, j) => {
    const t = i / 18, a = j * Math.PI / 12;
    const r = 0.84 + 0.032 * Math.cos(i * Math.PI / 3);
    return [t * 4.2 - 2.1, 1.14 + 0.23 * (2 * t - 1) ** 2 + r * Math.cos(a), r * Math.sin(a)];
  };
  for (const i of [0, 6, 12, 18]) {
    const p = point(i, 0);
    m.tube([[p[0], 2.64, 0], p], 0.029, rope);
    m.tube(Array.from({ length: 25 }, (_, j) => point(i, j)), 0.043, hoop);
  }
  for (let j = 0; j < 24; j++) {
    for (const d of [-1, 1]) {
      m.tube(Array.from({ length: 19 }, (_, i) => point(i, j + d * i)), 0.014, seine, 4);
      m.tube([point(d < 0 ? 0 : 18, j), [4.25 * d, 1.16, 0]], 0.013, seine, 4);
    }
  }
  for (const x of [-4.25, 4.25]) {
    for (let j = -4; j <= 4; j++) m.tube([[x, 0.2, j * 0.3], [x, 2.61, j * 0.3]], 0.019, rope, 4);
    for (let i = 1; i < 9; i++) m.tube([[x, 0.3 * i, -1.5], [x, 0.3 * i - 0.1, 0], [x, 0.3 * i, 1.5]], 0.018, rope, 4);
  }
}

const red = { color: [0.464, 0.041, 0.025] };
function gate(m) {
  for (const x of [-1.62, 1.62]) m.box([x - 0.076, -0.29, -0.08], [x + 0.076, 1.19, 0.08], red);
  m.beam([-1.58, 0.935, 0], [1.58, 0.935, 0], 0.101, 0.13, red);
  m.beam([-1.58, 0.218, 0], [0.25, 0.932, 0], 0.078, 0.103, red);
  m.box([-1.51, 0.132, -0.044], [-1.387, 1.015, 0.044], red);
}

function cartWheel(m, x, y, z) {
  m.under(new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, y, z), () => {
    m.turned([[0.068, -0.042], [0.126, -0.042], [0.144, -0.028], [0.144, 0.028], [0.126, 0.042], [0.068, 0.042]], rubber, { sides: 12 });
    m.turned([[0, -0.051], [0.071, -0.051], [0.071, 0.051], [0, 0.051]], red, { sides: 12 });
    m.turned([[0, -0.061], [0.019, -0.061], [0.019, 0.061], [0, 0.061]], chain, { sides: 8 });
  });
}

function wagon(m) {
  m.box([-0.53, 0.237, -0.273], [0.53, 0.275, 0.273], bark, '');
  for (const s of [-1, 1]) {
    const x = s * 0.392, z = s * 0.264;
    m.box([-0.53, 0.26, z - 0.016], [0.53, 0.551, z + 0.016], bark, '');
    m.box([s * 0.519 - 0.015, 0.26, -0.264], [s * 0.519 + 0.015, 0.622, 0.264], bark, '');
    m.box([x - 0.057, 0.118, -0.307], [x + 0.057, 0.25, 0.307], chain);
    for (const d of [-1, 1]) {
      cartWheel(m, x, 0.141, d * 0.328);
      m.box([x - 0.015, 0.25, d * 0.282 - 0.012], [x + 0.015, 0.56, d * 0.282 + 0.012], chain);
    }
    m.tube([[0.423, 0.165, z * 0.69], [0.724, 0.238, 0], [1.441, 0.394, 0]], 0.018, chain);
  }
  m.tube([[1.44, 0.395, -0.13], [1.44, 0.395, 0.13]], 0.026, rubber);
}

function barrow(m) {
  const yellow = { color: [0.93, 0.557, 0.026] };
  m.slab([[-0.41, 0.385, 0.18], [0.27, 0.385, 0.18], [0.27, 0.385, -0.18], [-0.41, 0.385, -0.18]], chain, 0.037);
  for (const d of [-1, 1]) {
    const z = d * 0.178;
    m.beam([-0.439, 0.178, z * 1.55], [0.329, 0.296, z * 1.55], 0.031, 0.292, chain);
    m.tube([[-0.648, 0.202, z * 0.54], [-0.32, 0.39, z], [-0.102, 0.392, z], [0.051, 0.701, z],
      [0.19, 0.706, z], [0.29, 0.388, z], [1.01, 0.401, z * 1.29]], 0.021, yellow);
    m.tube([[0.917, 0.403, z * 1.24], [1.067, 0.404, z * 1.32]], 0.025, rubber);
    m.beam([-0.403, 0.359, z], [-0.403, 0.056, z * 1.55], 0.34, 0.03, chain);
  }
  cartWheel(m, -0.648, 0.164, 0);
}

function traverse(m) {
  for (const d of [-1, 1]) {
    for (const x of [-2.7, 2.7]) post(m, x, d * 0.74, 2.5);
    m.tube([[-2.93, 2.51, 0.74 * d], [2.93, 2.51, 0.74 * d]], 0.11, grey);
  }
  for (let j = 0; j < 8; j++) {
    const x = -2.21 + j * 0.64, y = 0.51 + 0.096 * Math.sin(j * 2.4);
    for (const d of [-1, 1]) m.tube([[x, 2.5, 0.74 * d], [x, y, 0.53 * d]], 0.018, rope);
    m.tube([[x, y, -0.58], [x, y, 0.58]], 0.087, log);
  }
}

function swing(m) {
  for (const x of [-2.4, 2.4]) for (const z of [-1.24, 1.24]) m.tube([[x, -0.32, z], [x, 2.86, 0]], 0.11, log);
  m.tube([[-2.68, 2.83, 0], [2.68, 2.83, 0]], 0.132, log);
  for (const x of [-1.04, 1.04]) {
    for (const d of [-1, 1]) m.tube([[x + d * 0.33, 2.8, 0], [x + d * 0.23, 0.51, 0]], 0.014, chain);
    m.box([x - 0.27, 0.48, -0.12], [x + 0.27, 0.54, 0.12], rubber, '');
  }
}

export function playground(m) {
  const at = (x, y, z, turn, build) => m.at([x - FOREST.x, y, z - FOREST.z], turn, () => build(m));
  climbingTrail(m, at);
  at(1283.17, 8.06, 2123.19, -0.055, tunnel);
  at(1194, 7.95, 2144.4, -0.84, owl);
  at(1201.95, 7.86, 2130.33, -0.78, gate);
  at(1199.7, 7.72, 2143.6, 0, () => {
    m.tube([[0, 0.18, -2.02], [0, 0.18, 2.45]], 0.206, grey, 10);
    for (const z of [-1.52, -0.26, 1.08]) m.at([-1.53, 0.074, z], z * 0.12, () => wagon(m));
    m.at([1.13, -0.02, 0], Math.PI, () => barrow(m));
    m.at([1.13, -0.02, 1.19], Math.PI, () => barrow(m));
  });
  at(1294.1, 8.16, 2102.5, -0.25, crocodile);
  at(1246.3, 8.1, 2105, 1.07, traverse);
  at(1241, 8.12, 2113, 0.39, traverse);
  at(1288.11, 8.13, 2081.41, 0.53, swing);
  at(1331.17, 8.39, 2053.88, 1.53, swing);
  at(1321.75, 8.29, 2054.66, 0.16, sandpit);
  at(1314.95, 8.29, 2036.61, -0.34, seesaw);
  at(1304, 8.28, 2052.6, 1.392, grillHouse);
  at(1314.3, 8.4, 2027.2, 0, fireCircle);
  at(1318, 8.36, 2024, 0.23, () => picnic(m, 2));
  at(1310.2, 8.36, 2030, 0.78, () => picnic(m, 2));
  at(1293, 8.14, 2118, 0.47, teamLift);
  at(1293, 8.14, 2109, 0.59, teamLift);
  at(1281.3, 8.06, 2120, -0.3, () => {
    for (let i = 0; i < 8; i++) post(m, -3.1 + i * 0.82, -0.19 * (i % 2), 0.18 + i * 0.06, 0.15);
  });
  // Southern loop beside the sandy footpath. The trail changes direction
  // twice before the final low beam leads back towards the car park.
  at(1265, 8.02, 2146, -0.45, steppingStones);
  at(1261.6, 7.98, 2153.1, 0.93, traverse);
  at(1254.3, 7.83, 2159.3, 0.33, ropeBridge);
  at(1245.5, 7.82, 2157.6, -0.66, () => steppingStones(m, 9));
  at(1245.55, 8.04, 2156.79, 1.89, cradleNet);
  at(1256, 7.96, 2151.1, 1.12, () => {
    for (const x of [-2, 2]) post(m, x, 0, 0.42);
    m.tube([[-2.25, 0.5, 0], [2.25, 0.5, 0]], 0.13, log);
  });
  at(1319, 8.19, 2158, 0.4, () => leanTo(m));
  at(1229, 8, 2112, 0.4, () => leanTo(m));
  // Balance stumps around the western clearing.
  at(1245, 8.07, 2098, -0.22, () => {
    for (let i = 0; i < 13; i++) {
      const x = i * 0.72 - 4.32, z = 0.87 * Math.sin(i * 0.51);
      post(m, x, z, 0.46 + 0.16 * Math.cos(i * 2.2), 0.16, log);
      if (i % 2) post(m, x, z + 0.5, 1.92, 0.145, log);
    }
  });
  at(1300.23, 8.29, 2105.14, 1.43, () => {
    for (const d of [-1, 1]) {
      m.tube([[-1.84, -0.19, d * 1.34], [-1.84, 2.6, 0]], 0.12, grey);
      m.tube([[1.84, -0.19, d * 1.34], [1.84, 2.6, 0]], 0.12, grey);
      for (let i = 1; i < 8; i++) {
        const x = i * 0.46 - 1.84;
        m.tube([[x, 0.18, 1.15 * d], [x, 2.6, 0]], 0.018, rope);
        m.tube([[-1.84, i * 0.319, d * (2.6 - i * 0.319) * 0.48], [1.84, i * 0.319, d * (2.6 - i * 0.319) * 0.48]], 0.016, rope);
      }
    }
    m.tube([[-2.12, 2.6, 0], [2.12, 2.6, 0]], 0.14, grey);
  });
  // The square game in the wood chips in front of the net.
  at(1283, 8.1, 2113.6, 0.57, () => {
    for (let i = 1; i <= 3; i++) {
      const r = i * 0.65;
      for (let j = 0; j < 4; j++) m.at([0, 0, 0], j * Math.PI / 2, () => {
        m.beam([-r, 0.08, r], [r, 0.08, r], 0.11, 0.15, log);
        post(m, r, r, 0.23, 0.11, bark);
      });
    }
  });
}

const sand = { scan: 'plaster_rough', color: [0.56, 0.453, 0.29] };
const iron = { color: [0.046, 0.043, 0.042] };

function sandpit(m) {
  const rim = [];
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    rim.push([2.42 * Math.cos(a), 0.225, -2.42 * Math.sin(a)]);
    m.at([0, 0, 0], a, () => {
      m.beam([-1.24, 0.14, 2.09], [1.24, 0.14, 2.09], 0.24, 0.35, grey);
      if (i % 2) m.box([-1.19, 0.317, 1.89], [1.19, 0.375, 2.26], log, '');
    });
  }
  m.slab(rim, sand, 0.36);
  for (const d of [-1, 1]) {
    const x = 1.1 * d;
    m.at([x, 0.22, 0.43 * d], 0, () => m.turned([[0.44, 0], [0.27, 0.13], [0.15, 0.18], [0, 0.185]], sand));
  }
}

function seesaw(m) {
  for (const k of [-1, 1]) {
    post(m, 0, k * 0.23, 0.71, 0.093, bark);
    post(m, 1.85 * k, 0, 0.173, 0.22, rubber);
  }
  m.tube([[0, 0.62, -0.36], [0, 0.62, 0.36]], 0.062, chain);
  m.beam([-2.14, 0.32, 0], [2.14, 0.92, 0], 0.24, 0.19, log);
  for (const d of [-1, 1]) {
    const x = 1.36 * d, y = 0.62 + 0.14 * x;
    m.tube([[x, y, -0.11], [x, y + 0.4, -0.11], [x, y + 0.4, 0.11], [x, y, 0.11]], 0.028, chain);
    m.beam([1.54 * d, 0.74 + 0.216 * d, 0], [2.09 * d, 0.74 + 0.293 * d, 0], 0.35, 0.07, bark);
  }
}

function picnic(m, length) {
  const r = length / 2;
  for (const x of [0.24 - r, r - 0.24]) {
    m.beam([x, 0.36, -0.9], [x, 0.36, 0.9], 0.115, 0.13, bark);
    for (const s of [-1, 1]) m.beam([x, -0.17, 0.59 * s], [x, 0.71, 0.21 * s], 0.12, 0.12, log);
  }
  for (let i = -1; i <= 1; i++) {
    const z = i * 0.239;
    m.box([-r, 0.7, z - 0.114], [r, 0.76, z + 0.114], grey, '');
  }
  for (const z of [-0.73, 0.73]) m.box([-r, 0.42, z - 0.145], [r, 0.487, z + 0.145], grey, '');
}

function fireCircle(m) {
  m.turned([[0.81, -0.14], [0.75, 0.45], [0.6, 0.45], [0.57, 0.32], [0, 0.32]], grey, { sides: 12 });
  m.turned([[0.56, 0.314], [0, 0.341]], iron);
  for (let i = -4; i <= 4; i++) {
    const dz = Math.sqrt(0.35 - (i * 0.13) ** 2);
    m.tube([[i * 0.13, 0.46, -dz], [i * 0.13, 0.46, dz]], 0.013, iron, 4);
  }
  for (const d of [-1, 1]) m.beam([-0.59, 0.45, d * 0.57], [0.59, 0.45, d * 0.57], 0.036, 0.032, iron);
}

function grillHouse(m) {
  // Open ends and cross-braced sides. A raised second roof vents the two grills.
  for (const d of [-1, 1]) {
    for (const x of [-4.16, -2.1, 0, 2.1, 4.16]) {
      post(m, x, 3.42 * d, 2.38, 0.124, bark);
      post(m, x, 0.76 * d, 3.63, 0.12, log);
      m.beam([x, 3.41, d * 0.28], [x, 2.01, d * 4], 0.16, 0.16, bark);
    }
    for (const x of [-1, 1]) m.beam([4.16 * x, 2.16, 3.42 * d], [0, 0.12, 3.42 * d], 0.11, 0.13, bark);
    for (const z of [0.76, 3.42]) {
      const y = z < 1 ? 3.59 : 2.26;
      m.box([-4.72, y - 0.1, d * z - 0.085], [4.72, y + 0.1, d * z + 0.085], bark, '');
    }
    for (const [a, b, y, h] of [[0.35, 4.24, 3.56, 2.11], [0, 1.31, 4.37, 3.89]]) {
      const roof = [[-4.8, h, b * d], [4.8, h, b * d], [4.8, y, a * d], [-4.8, y, a * d]];
      m.slab(d > 0 ? roof : roof.reverse(), grey, 0.138, bark);
      for (let i = -19; i <= 19; i++) m.beam([i * 0.246, y, a * d], [i * 0.246, h, b * d], 0.043, 0.044, log);
    }
    m.at([0, 0, 2.17 * d], 0, () => picnic(m, 7.53));
    m.at([2.74 * d, 0, 0], 0, () => fireCircle(m), 0.76);
  }
}

function leanTo(m) {
  for (const x of [-1.76, 1.76]) {
    post(m, x, 1.32, 2, 0.118, bark);
    m.box([x - 0.09, 0.12, -1.51], [x + 0.09, 1.47, 1.31], log);
  }
  m.box([-1.8, -0.14, -1.55], [1.8, 1.49, -1.41], bark);
  m.box([-1.85, 0, -1.5], [1.85, 0.33, 1.52], grey);
  m.slab([[-2, 2.23, 1.8], [2, 2.23, 1.8], [2, 1.55, -1.8], [-2, 1.55, -1.8]], bark);
}

function teamLift(m) {
  // Four loose ropes meet at the lifting ring above the wooden block.
  for (let i = 0; i < 4; i++) m.at([0, 0, 0], i * Math.PI / 2, () => {
    post(m, 1.59, 1.59, 2.66);
    m.tube([[-1.85, 2.56, 1.59], [1.85, 2.56, 1.59]], 0.107, grey);
    post(m, 0.92, 0, 0.39, 0.18, bark);
    m.tube([[0, 0.87, 0], [0, 2.49, 1.59], [0, 0.96, 2]], 0.013, rope);
    m.tube([[-0.12, 0.96, 2], [0.12, 0.96, 2]], 0.033, log);
    m.box([0.82, 0.41, -0.09], [1, 0.57, 0.09], log, '');
  });
  post(m, 0, 0, 0.33, 0.17, grey);
  m.box([-0.117, 0.5, -0.117], [0.117, 0.76, 0.117], log, '');
  m.tube([[-0.06, 0.75, 0], [0, 0.9, 0], [0.06, 0.75, 0]], 0.018, chain);
}

// The low green trough beside the pine, just before the balance logs.
// A common grid keeps both sets of diamond ropes tied to the edge cables.
function cradleNet(m) {
  const count = 60, half = 10, span = 1.91;
  const knot = (i, j) => {
    const t = (i % 20) / 20, v = j / half;
    const sag = 4 * t * (1 - t);
    return [span * i / 20, 0.44 + 0.76 * v * v - (0.17 + 0.12 * v * v) * sag,
      (0.694 - 0.092 * sag) * Math.sin(v * 1.18)];
  };
  for (const d of [-1, 1]) {
    const border = Array.from({ length: count + 1 }, (_, i) => knot(i, d * half));
    m.tube(border, 0.021, seine, 6);
    for (let i = 0; i <= count; i += 20) {
      const p = border[i], x = p[0];
      m.log([x, -0.35, 0.551 * d], [x, 1.53, 0.924 * d], 0.114, grey);
      m.log(p, [x, 1.21, 0.84 * d], 0.016, chain);
      m.oval(p, [0.038, 0.032, 0.038], rubber);
    }
    for (let j = -half; j < half; j++) for (let i = 0; i < count; i++) {
      if ((i + j) % 2) continue;
      const k = d === 1 ? j : -j;
      m.tube([knot(i, k), knot(i + 1, k + d)], 0.008, seine, 4);
    }
    post(m, -0.35, d * 1.42, 0.31, 0.107);
  }
  post(m, -0.35, 0, 0.31, 0.107);
  m.log([-0.35, 0.4, -1.62], [-0.35, 0.4, 1.62], 0.105, grey);
  for (const i of [0, count]) m.tube(Array.from({ length: 21 }, (_, j) => knot(i, j - half)), 0.017, seine);
}

function steppingStones(m, first = 0) {
  for (let i = first; i < 14; i++) {
    const x = i * 0.58 - 3.78, z = (i % 2 - 0.5) * 0.52;
    post(m, x, z, 0.44 + 0.19 * Math.sin(i * 1.3), 0.178, log);
    if (i % 3 === 0) post(m, x, z * 3, 1.87 + i * 0.022, 0.14, bark);
  }
}

function ropeBridge(m) {
  for (const d of [-1, 1]) {
    for (const x of [-3.6, 3.6]) post(m, x, d * 0.67, 1.87, 0.135, log);
    for (const y of [0.65, 1.64]) m.tube([[-3.6, y, d * 0.67], [0, y - 0.22, d * 0.67], [3.6, y, d * 0.67]], 0.023, rope);
  }
  for (let i = -8; i <= 8; i++) {
    const x = i * 0.42, y = 0.43 + Math.abs(x) * 0.061;
    m.box([x - 0.17, y - 0.05, -0.7], [x + 0.17, y + 0.037, 0.7], log, '');
    if (i % 2 === 0) for (const z of [-0.67, 0.67]) m.tube([[x, y, z], [x, y + 1, z]], 0.016, rope);
  }
}

export const TEMPO = { id: 'temposkoven', model: 'tempo', x: -924, z: -4358, range: 390 };

// Connect the southern balance trail to the fyke with the missing
// zigzag, suspended handholds, tightrope and standing cargo net.
function climbingTrail(m, at) {
  function run([x, z], [u, v], build) {
    const length = Math.hypot(u - x, v - z);
    at(x, 8, z, Math.atan2(z - v, u - x), () => build(length));
  }
  const joins = [[1248.5, 2160], [1250.8, 2160.47], [1257.7, 2158.1], [1259.9, 2155.7],
    [1263.7, 2150.12], [1266.7, 2147], [1268.95, 2147.6], [1270, 2144]];
  for (let i = 0; i < joins.length; i += 2) run(joins[i], joins[i + 1], (l) => {
    for (const x of [0.26, l - 0.26]) post(m, x, 0, 0.3);
    m.log([0, 0.411, 0], [l, 0.411, 0], 0.112, log);
  });
  run([1270, 2144], [1274, 2137], (l) => {
    let last = null;
    for (let i = 0; i <= 8; i++) {
      const x = l * i / 8, z = (i % 2 - 0.5) * 0.88;
      post(m, x, z, 1.87 + 0.16 * Math.cos(i), 0.136, log);
      if (last) {
        const [u, v] = last;
        m.log([u, 0.33, v], [x, 0.33, z], 0.091, grey);
        m.tube([[u, 1.42, v], [(x + u) / 2, 1.31, 0], [x, 1.42, z]], 0.028, rope);
      }
      last = [x, z];
    }
  });
  run([1274, 2137], [1276, 2130], (l) => {
    for (const x of [0, l]) {
      for (const z of [-0.73, 0.73]) post(m, x, z, 2.71);
      m.log([x, 2.62, -0.91], [x, 2.62, 0.91], 0.12, grey);
    }
    for (const z of [-0.44, 0.44]) m.log([-0.43, 2.79, z], [l + 0.43, 2.79, z], 0.126, grey);
    for (let i = 1; i < 10; i++) {
      const x = i * l / 10, h = 0.39 + 0.086 * Math.sin(i);
      for (const z of [-0.44, 0.44]) {
        m.tube([[x, 2.79, z], [x, h, z]], 0.019, rope);
        if (i % 2) {
          m.tube([[x, 2.23, z], [x - 0.17, 1.56, z], [x + 0.17, 1.56, z], [x, 2.23, z]], 0.017, rope);
          m.log([x - 0.18, 1.56, z], [x + 0.18, 1.56, z], 0.036, log);
        }
      }
      m.log([x, h, -0.56], [x, h, 0.56], 0.099, log);
    }
  });
  run([1276, 2130], [1276, 2125], (l) => {
    for (const x of [0, l]) post(m, x, 0, 2.33);
    m.log([-0.23, 2.19, 0], [l + 0.21, 2.19, 0], 0.119, grey);
    m.tube([[0, 0.47, 0], [l / 2, 0.31, 0], [l, 0.47, 0]], 0.043, rope);
    for (let j = 0; j < 5; j++) m.tube([[j, 2.19, 0], [j + 0.5, 1.18, 0], [j + 1, 2.19, 0]], 0.02, rope);
  });
  run([1274, 2123], [1278.7, 2123], (l) => {
    for (const x of [0, l]) post(m, x, 0, 2.86);
    m.log([-0.23, 2.74, 0], [l + 0.23, 2.74, 0], 0.125, grey);
    for (let i = 0; i <= 7; i++) {
      const y = 0.37 + i * 0.336;
      m.tube([[0, y, 0], [l / 2, y - 0.066, 0], [l, y, 0]], 0.018, rope);
    }
    for (let j = 1; j < 13; j++) m.tube([[l * j / 13, 0.32, 0], [l * j / 13, 2.74, 0]], 0.018, rope);
  });
}

const honey = { scan: 'wood_planks', color: [0.46, 0.232, 0.102] };

function eagle(m) {
  // The eagle is the roof itself. Its body runs front to back between
  // two slightly folded, overlapping fans of boards.
  for (const d of [-1, 1]) {
    for (const x of [1.73, 3.64]) {
      for (const z of [-1.57, 1.57]) {
        post(m, x * d, z, 3.05, 0.147, honey);
        m.log([x * d, 2.26, z], [(x + (x < 2 ? 0.84 : -0.84)) * d, 2.97, z], 0.069, honey);
      }
      m.log([x * d, 3.02, -2.13], [x * d, 3.02, 2.14], 0.123, honey);
    }
    for (let j = 0; j < 19; j++) {
      const t = j / 18;
      const z = (t - 0.5) * 4.13;
      m.beam([0, 2.98, z * 0.88], [d * (4.39 - 0.32 * Math.cos(6.28 * t)), 3.19 + 0.06 * Math.sin(t * 3.14), z - 0.06], 0.222, 0.09, honey);
    }
    m.at([d * 2.03, 0, 0], 0, () => picnic(m, 2.84));
  }
  for (const z of [-1.94, 1.87]) post(m, 0, z, 2.94, 0.095, honey);
  m.log([0, 2.89, -2.05], [0, 2.97, 2.02], 0.308, honey, 14);
  for (let i = -4; i <= 4; i++) m.beam([0, 2.84, -1.7], [i * 0.215, 2.65, -2.91 + 0.018 * i * i], 0.228, 0.07, honey);
  m.oval([0, 3.032, 2.18], [0.307, 0.34, 0.503], honey, 16);
  m.oval([0, 3.081, 2.571], [0.163, 0.173, 0.211], log, 12);
  m.tube([[0, 3.095, 2.67], [0, 3.02, 2.74], [0, 2.948, 2.74]], 0.064, log);
  for (const d of [-1, 1]) {
    m.oval([0.232 * d, 3.116, 2.443], [0.028, 0.037, 0.04], bark);
    m.log([0.254 * d, 3.19, 2.35], [0.168 * d, 3.16, 2.57], 0.033, honey);
  }
}

// The southern clearing has one large net seat hung from the long crossbar.
function nestSwing(m) {
  for (const d of [-1, 1]) {
    for (const side of [-1, 1]) {
      m.log([2.31 * d + side * 0.091, -0.3, side * 1.21], [2.12 * d + side * 0.091, 3.2, -side * 0.105], 0.097, grey);
    }
    m.log([2.12 * d - 0.21, 2.76, 0.044], [2.12 * d + 0.21, 2.76, 0.044], 0.023, chain);
    const hanger = [0.86 * d, 2.88, 0];
    m.oval(hanger, [0.047, 0.098, 0.064], chain);
    for (const z of [-0.446, 0.446]) {
      m.tube([hanger, [0.77 * d, 2.37, z * 0.21], [0.446 * d, 0.56, z]], 0.015, rope);
      m.oval([0.446 * d, 0.58, z], [0.033, 0.047, 0.033], rubber);
    }
  }
  m.log([-2.94, 2.99, 0], [3.02, 2.99, 0], 0.121, grey, 12);
  const seat = (r, i) => [r * Math.cos(i * Math.PI / 12), 0.411 + 0.375 * r * r, r * Math.sin(i * Math.PI / 12)];
  for (let k = 1; k <= 6; k++) m.tube(Array.from({ length: 25 }, (_, i) => seat(k * 0.105, i)), k === 6 ? 0.045 : 0.012, k === 6 ? chain : rope);
  for (let i = 0; i < 12; i++) m.tube(Array.from({ length: 13 }, (_, j) => seat((j - 6) * 0.105, i)), 0.012, rope);
}

function biplane(m) {
  m.log([0, 0.36, -1.86], [0, 0.63, 1.68], 0.218, grey, 12);
  m.log([0, 0.553, 0.26], [0, 0.69, 1.72], 0.346, grey, 14);
  m.log([-1.47, 0.14, 0.91], [1.47, 0.14, 0.91], 0.173, grey);
  m.oval([0, 0.72, -1.63], [0.057, 0.58, 0.283], grey);
  m.beam([-0.76, 0.37, -1.71], [0.76, 0.37, -1.71], 0.43, 0.074, grey);
  for (const h of [0.361, 1.433]) {
    m.beam([-2.14, h, 0.91], [2.14, h, 0.91], 0.63, 0.082, grey);
    for (const d of [-1, 1]) m.oval([d * 2.14, h, 0.91], [0.31, 0.041, 0.31], grey);
  }
  for (const d of [-1, 1]) for (const z of [-1, 1]) m.log([d * 1.59, 0.38, 0.91 + z * 0.23], [d * 1.59, 1.42, 0.91 + z * 0.052], 0.032, bark);
  m.beam([-0.36, 1.13, 1.773], [0.36, 0.25, 1.773], 0.085, 0.147, grey);
  m.log([0, 0.69, 1.74], [0, 0.69, 1.87], 0.107, bark);
  m.box([-0.218, 0.47, -0.84], [0.218, 0.57, 0], grey);
  m.oval([0, 0.69, -0.78], [0.226, 0.28, 0.066], grey);
  // Three tiers of horizontal sleepers banked into the rise behind the tail.
  for (let i = 0; i < 3; i++) {
    const z = -2.52 - i * 0.44, h = 0.225 + i * 0.207;
    m.box([-3.02, -0.26, z - 0.46], [3.02, h, z], grey);
    for (const x of [-2.7, -0.78, 0.78, 2.7]) m.log([x, h - 0.104, z], [x, h - 0.104, z + 0.012], 0.018, chain);
  }
}

function crawlHill(m) {
  // An open, blue-lined bore through the mound. Taper the wooden
  // retaining wall on each end to match the fall of the sand.
  const lining = { color: [0.013, 0.048, 0.148] };
  m.under(new Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0.56, 0), () => {
    m.turned([[0.544, 1.733], [0.544, -1.733]], lining, { sides: 28 });
    m.turned([[0.544, -1.734], [0.583, -1.734], [0.583, 1.734], [0.544, 1.734]], rubber, { sides: 28 });
  });
  const point = (i, t) => {
    const a = i * Math.PI / 16;
    return [(1.37 + 2.08 * t) * Math.sin(a), 1.33 - 1.61 * t ** 1.58, (0.97 + 1.52 * t) * Math.cos(a)];
  };
  for (let i = 0; i < 32; i++) for (let j = 0; j < 6; j++) {
    const p = (a, b) => point(i + a, (j + b) / 6);
    // Clip the faces at both portals.
    const corners = [p(0, 0), p(0, 1), p(1, 1), p(1, 0)];
    if (corners.some(([x, y, z]) => Math.abs(z) > 1.38 && Math.abs(x) < 0.81 && y < 1.13)) continue;
    m.face(corners, sand);
  }
  m.at([0, 1.33, 0], 0, () => m.turned([[1, 0], [0, 0]], sand), [1.41, 1, 1.01]);
  for (const d of [-1, 1]) {
    m.box([-0.786, 1.098, d * 1.56 - 0.14], [0.786, 1.354, d * 1.56 + 0.14], honey, '');
    for (const side of [-1, 1]) {
      for (let i = 0; i < 6; i++) post(m, side * (0.672 + i * 0.189), d * 1.594, 1.345 - 0.154 * i, 0.1, honey);
      post(m, side * 0.86, d * 0.65, 2.41, 0.092, honey);
    }
    m.log([-0.93, 2.41, d * 0.65], [0.93, 2.41, d * 0.65], 0.093, honey);
    for (let i = -4; i <= 4; i++) m.beam([i * 0.173, 1.39, d * 0.65], [i * 0.173, 2.4, d * 0.65], 0.141, 0.058, honey);
    for (const x of [1.21, 5.86]) post(m, x, d * 0.64, 3.16, 0.102, honey);
    m.log([1.13, 3.18, d * 0.64], [6.03, 3.08, d * 0.64], 0.095, honey);
    for (let i = 0; i < 9; i++) {
      const x = 1.39 + 0.488 * i, h = 1.276 - i * 0.111;
      m.tube([[x, 3.18 - 0.02 * (x - 1.13), d * 0.64], [x, h, d * 0.533]], 0.014, chain, 5);
      if (d > 0) m.log([x, h, -0.666], [x, h, 0.666], 0.094, honey);
    }
  }
  m.box([-0.98, 1.32, -0.712], [1.26, 1.424, 0.712], honey, '');
  post(m, -3.55, -0.52, 1.1, 0.101, honey);
  m.tube([[-3.55, 1.07, -0.52], [-2.32, 1.22, -0.57], [-0.85, 2.16, -0.65]], 0.024, seine);
  m.log([-3.66, 0.199, 0], [-0.88, 1.333, 0], 0.117, honey);
  m.log([5.8, 0.248, 0], [8.68, 0.173, 0.41], 0.116, honey);
}

export function tempo(m) {
  m.at([5.6, 6.65, -4], -0.09, () => eagle(m));
  // Low black barbecue off the west wing, bins on the opposite verge.
  m.at([-0.76, 6.6, -4.1], 0, () => {
    m.turned([[0.38, -0.14], [0.39, 0.41], [0.456, 0.429], [0.456, 0.45], [0.39, 0.45],
      [0.35, 0.412], [0.35, 0.31], [0, 0.31]], iron);
    for (let i = -6; i <= 6; i++) {
      const x = i * 0.055, reach = Math.sqrt(0.39 ** 2 - x ** 2);
      m.log([x, 0.438, -reach], [x, 0.438, reach], 0.008, chain, 5);
    }
  });
  for (const x of [11.32, 12.21]) m.at([x, 6.61, -4.34], 0, () => {
    m.turned([[0.28, -0.2], [0.214, 0.71], [0.252, 0.737], [0.244, 0.788], [0.2, 0.796],
      [0.186, 0.714], [0, 0.714]], chain, { sides: 12 });
    m.turned([[0.19, 0.722], [0, 0.722]], rubber);
  });
  // Opposite the eagle across the east–west path. The propeller
  // faces north-west and the wings cross the chip bed diagonally.
  m.at([6.83, 6.65, 7.24], -2.55, () => biplane(m));
  m.at([-3.9, 6.54, 7.6], 0.21, () => nestSwing(m));
  m.at([-10, 6.8, -1], -0.34, () => picnic(m, 2.2));
  for (const x of [-7.27, -4.65]) m.at([x, 6.7, -5.15], 1.31, () => {
    m.log([0, 0.33, -0.95], [0, 0.33, 0.91], 0.214, grey);
    for (const d of [-1, 1]) {
      m.log([-0.42, 0.168, d * 0.59], [0.42, 0.168, d * 0.59], 0.18, grey);
      m.oval([0, 0.53, d * 0.351], [0.204, 0.243, 0.041], grey);
    }
    m.log([0, 0.48, 0.51], [0, 0.711, 0.43], 0.033, bark);
    m.log([0, 0.71, 0.46], [0, 0.71, 0.39], 0.131, bark);
  });
  m.at([-10.2, 6.78, -5.71], 1.42, () => {
    m.beam([-1.66, 0.15, 0], [1.66, 0.15, 0], 0.318, 0.073, grey);
    for (const x of [-1.47, 1.47]) for (const z of [-0.39, 0.39]) {
      post(m, x, z, 0.47);
      m.tube([[x, 0.398, z], [x, 0.15, z / 3]], 0.013, chain);
    }
  });
  // North-west continuation of the car clearing. The stepping logs
  // curve back from the rope bridge towards the hanging drums.
  m.at([-5.95, 6.56, -15.45], -0.085, () => crawlHill(m));
  m.at([-7.8, 6.49, -19.58], 0.07, () => swing(m));
  m.at([-7.23, 6.66, -8.88], -0.15, () => steppingStones(m));
  m.at([-11.58, 6.67, -13.69], 1.4, () => ropeBridge(m), 0.77);
  m.at([-1.26, 6.61, -11.24], 0.34, () => {
    for (const x of [-2.32, 2.32]) post(m, x, 0, 2.46, 0.087, honey);
    m.log([-2.47, 2.49, 0], [2.47, 2.49, 0], 0.093, honey);
    for (let i = 0; i < 7; i++) {
      const x = i * 0.63 - 1.92;
      m.tube([[x, 0.065, 0], [x, 2.49, 0]], 0.014, seine);
      m.log([x, 0.36 + i % 2 * 0.16, 0], [x, 0.717 + i % 2 * 0.16, 0], 0.132, honey);
    }
  });
  m.at([0.93, 6.51, -18.38], 0.19, () => {
    for (const x of [-0.73, 0.73]) for (const z of [-0.73, 0.73]) post(m, x, z, 2.16, 0.086, honey);
    m.box([-0.77, 1.187, -0.77], [0.77, 1.29, 0.77], honey, '');
    m.beam([0, 1.28, 0.74], [0, 0.23, 3.05], 0.62, 0.046, chain);
    for (const d of [-1, 1]) {
      m.log([d * 0.73, 2.12, -0.8], [d * 0.73, 2.12, 0.8], 0.078, honey);
      m.tube([[d * 0.313, 1.65, 0.26], [d * 0.313, 1.416, 0.74], [d * 0.313, 0.31, 3.05]], 0.047, chain);
      for (let i = 0; i < 5; i++) m.tube([[d * 0.73, 2.14, i * 0.35 - 0.7], [d * 1.73, 0.03, i * 0.35 - 0.7]], 0.018, seine);
      for (let i = 1; i < 8; i++) m.tube([[d * (0.73 + i / 8), 2.14 - i * 0.264, -0.7], [d * (0.73 + i / 8), 2.14 - i * 0.264, 0.7]], 0.017, seine);
    }
  });
}
