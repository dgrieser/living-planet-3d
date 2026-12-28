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
  at(1245.5, 7.82, 2157.6, -0.66, steppingStones);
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

function steppingStones(m) {
  for (let i = 0; i < 14; i++) {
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

export function tempo(m) {
  // Temposkoven, east of SPAR. The path runs between two obstacle lines.
  m.at([-6.8, 6.69, -10], 1.49, () => traverse(m));
  m.at([5.5, 6.55, -10], 1.52, () => ropeBridge(m));
  m.at([-3.5, 6.68, 6.7], 0.04, () => steppingStones(m));
  m.at([20, 6.49, -17], 0.12, () => swing(m));
  m.at([-10, 6.8, -1], -0.34, () => picnic(m, 2.2));
  m.at([5.6, 6.78, -3], -0.11, () => {
    // Mound around a clear pipe, with timber steps up either side.
    for (const d of [-1, 1]) {
      m.beam([d * 3.5, 0, 0], [d * 1.05, 0.97, 0], 2.81, 0.75, sand);
      for (let i = 0; i < 7; i++) {
        const x = d * (3.4 - i * 0.36), y = 0.24 + i * 0.185;
        m.box([x - 0.19, y - 0.25, -0.71], [x + 0.19, y, 0.71], log, '');
        for (const z of [-0.76, 0.76]) if (i % 3 === 0) post(m, x, z, y + 0.99);
      }
      for (const z of [-0.76, 0.76]) {
        m.beam([d * 3.4, 1.21, z], [d * 1.24, 2.32, z], 0.089, 0.093, log);
        m.beam([d * 1.24, 2.32, z], [0, 2.32, z], 0.089, 0.093, log);
      }
      m.box([d * 0.83 - 0.23, -0.2, -1.5], [d * 0.83 + 0.23, 1.18, 1.5], bark);
    }
    m.box([-1.08, 1.11, -1.55], [1.08, 1.35, 1.55], log, '');
    m.tube([[0, 0.53, -1.56], [0, 0.53, 1.56]], 0.58, rubber, 16);
  });
}
