/** Langelinie, Nordby. Dimensions in metres, local +z faces the channel.
 * Seal bench and the food chain in the paving after Nationalpark Vadehavet's
 * 2023 and 2024 annual reports. The individual tile designs are interpretive. */
import { Matrix4 } from 'three/webgpu';
import { KIND, LAYING } from './kit.js';

const bronze = { kind: KIND.metal, color: [0.103, 0.095, 0.082] };
const worn = { kind: KIND.metal, color: [0.195, 0.178, 0.154] };
const black = { color: [0.008, 0.008, 0.009] };
const iron = { kind: KIND.metal, color: [0.073, 0.06, 0.049] };
const zinc = { kind: KIND.metal, color: [0.31, 0.33, 0.34] };
const seat = { scan: 'wood_planks', turned: true, color: [0.098, 0.061, 0.033] };
const grain = { scan: 'wood_planks', color: [0.19, 0.16, 0.128] };
const damp = { scan: 'wood_planks', color: [0.046, 0.038, 0.026] };
const stone = { kind: KIND.paving, laying: LAYING.pebbles, color: [0.148, 0.144, 0.135] };

export function mooringPost(m, seed) {
  const h = 1.85 + 0.086 * Math.sin(seed * 71);
  // Sawn piles lean back towards the quay, dark up to the splash line.
  const at = (x, y, z) => [x, y, z - y * 0.052];
  const corner = (x, z) => at(x, h + z * 0.6, z);
  const corners = [[-0.113, 0.113], [0.113, 0.113], [0.113, -0.113], [-0.113, -0.113]];
  m.face(corners.map(([x, z]) => corner(x, z)), grain);
  for (let i = 0; i < 4; i++) {
    const [x, z] = corners[i], [u, v] = corners[(i + 1) % 4];
    m.quad(at(x, -3, z), at(u, -3, v), at(u, -0.4, v), at(x, -0.4, z), damp);
    m.quad(at(x, -0.4, z), at(u, -0.4, v), corner(u, v), corner(x, z), grain);
  }
  m.beam(at(0, 0.28, 0), at(0, 0.354, 0), 0.244, 0.244, iron);
  m.beam(at(0, 0.57, -0.118), at(0, 0.87, -0.118), 0.068, 0.018, iron);
  for (const y of [0.61, 0.83]) m.tube([at(0, y, -0.126), at(0, y, -0.153)], 0.018, zinc);
  m.tube([at(0, 0.64, -0.12), at(0, 0.66, -0.219), at(0, 0.78, -0.219), at(0, 0.8, -0.12)], 0.017, iron);
}

export function bench(m, sculpture) {
  for (const x of [-0.78, -0.26, 0.26, 0.78]) {
    m.beam([x, 0.18, 0.129], [x, 0.42, 0.08], 0.07, 0.036, zinc);
    m.beam([x, 0.388, 0.053], [x, 0.388, 0.467], 0.052, 0.04, zinc);
    m.beam([x, 0.21, 0.119], [x, 0.386, 0.388], 0.032, 0.032, zinc);
  }
  if (sculpture) {
    m.box([-1.2, 0.408, 0.06], [1.2, 0.467, 0.528], bronze, '');
    m.at([-0.61, 0.467, 0.29], -0.15, () => sealHead(m));
    m.at([0.938, 0.467, 0.299], -0.12, () => sealTail(m));
  } else {
    for (let j = 0; j < 4; j++) {
      const z = 0.06 + j * 0.12;
      m.box([-1.2, 0.408, z], [1.2, 0.467, z + 0.111], seat, '');
      for (const x of [-0.78, 0.78]) m.box([x - 0.01, 0.466, z + 0.045], [x + 0.01, 0.47, z + 0.065], zinc);
    }
  }
}

function oval(m, center, radii, material) {
  m.at(center, 0, () => m.turned([[0, -1], [0.71, -0.71], [1, 0], [0.71, 0.71], [0, 1]], material, { sides: 12, smooth: true, rounded: true }), radii);
}

function sealHead(m) {
  m.turned([[0.221, -0.012], [0.193, 0.036], [0.162, 0.087], [0.149, 0.131], [0.148, 0.171], [0.143, 0.207],
    [0.124, 0.25], [0.088, 0.29], [0.047, 0.307], [0, 0.313]], bronze, { sides: 20, rounded: true });
  oval(m, [0, 0.152, 0.113], [0.081, 0.055, 0.069], bronze);
  for (const s of [-1, 1]) {
    oval(m, [s * 0.079, 0.221, 0.109], [0.021, 0.02, 0.015], black);
    oval(m, [s * 0.034, 0.179, 0.145], [0.057, 0.043, 0.049], worn);
    for (const y of [0.164, 0.181]) m.tube([[s * 0.04, y, 0.193], [s * 0.079, y - 0.007, 0.177], [s * 0.119, y - 0.027, 0.112]], 0.003, bronze, 4);
  }
  oval(m, [0, 0.207, 0.191], [0.033, 0.018, 0.014], black);
}

function sealTail(m) {
  // A back disappearing into the seat, with paired, webbed hind flippers.
  // Shear the vertical profile, leaving a flat base flush to the bronze.
  m.under(new Matrix4().makeShear(0, 0, 0.92, 0, 0, 0), () => {
    m.turned([[0.216, -0.006], [0.19, 0.051], [0.149, 0.113], [0.093, 0.175], [0.071, 0.222], [0, 0.246]], bronze, { sides: 20, rounded: true });
  });
  m.under(new Matrix4().makeRotationZ(-0.74), () => {
    for (const side of [-1, 1]) {
      m.at([0, 0.375, side * 0.044], 0, () => {
        oval(m, [0, 0, 0], [0.085, 0.159, 0.045], bronze);
        for (let k = -2; k <= 2; k++) {
          const x = k * 0.031;
          m.tube([[x * 0.34, -0.12, side * 0.024], [x, 0, side * (0.046 - 3 * x * x)], [x * 0.71, 0.136 - x * x * 6, side * 0.022]], 0.008, worn);
        }
      });
    }
  });
}

// Small bronze silhouettes on inset stone flags. All are part of the
// existing quay mesh, with no extra textures, draw calls or animation.
const patina = { color: [0.039, 0.057, 0.049] };
const brass = { kind: KIND.metal, color: [0.48, 0.335, 0.163] };
export function relief(m, index) {
  m.box([-0.294, -0.02, -0.294], [0.294, 0.007, 0.294], stone);
  m.box([-0.258, 0.007, -0.258], [0.258, 0.012, 0.258], worn);
  m.box([-0.244, 0.012, -0.244], [0.244, 0.016, 0.244], patina);
  // Design coordinates in cm, viewed from the street.
  const shape = (points, detail = false) => m.face(points.map(([x, y]) => [x * 0.01, detail ? 0.024 : 0.02, -y * 0.01]),
    detail ? patina : brass);
  const ellipse = (x, y, rx, ry, detail) => shape(Array.from({ length: 16 }, (_, i) =>
    [x + Math.cos(i * Math.PI / 8) * rx, y + Math.sin(i * Math.PI / 8) * ry]), detail);
  for (const x of [-21, 21]) for (const y of [-21, 21]) ellipse(x, y, 0.95, 0.95);
  switch (index % 6) {
    case 0: // diatom
      ellipse(0, 0, 11, 20);
      for (let k = -4; k <= 4; k++) {
        const y = k * 3.6, w = 9 - k * k * 0.21;
        for (const s of [-1, 1]) ellipse(s * w * 0.57, y, w * 0.43, 0.78, true);
      }
      break;
    case 1: // cockle
      shape([[-7, -15], [-5, -10], [-17, 0], [-18, 6], [-14, 11], [-8, 15], [0, 17], [8, 15], [14, 11], [18, 6], [17, 0], [5, -10], [7, -15]].reverse());
      for (let i = -4; i <= 4; i++) {
        const a = i * 0.212, x = 20 * Math.sin(a), y = 24 * Math.cos(a) - 10;
        shape([[i * 0.9, -10], [x + 0.96, y - a], [x - 0.96, y + a]], true);
      }
      break;
    case 2: // shore crab
      ellipse(0, 0, 11, 8);
      for (const s of [-1, 1]) {
        const limb = (p) => shape((s > 0 ? p : p.reverse()).map(([x, y]) => [x * s, y]));
        limb([[9, 4], [16, 8], [11, 9], [9, 16], [14, 12], [15, 18], [20, 12], [19, 7], [10, 1]].reverse());
        for (let i = 0; i < 3; i++) {
          const y = -3.4 * i;
          limb([[7, y], [19 - i, y + 2], [21 - i, y - 6], [17 - i, y], [7, y - 2]].reverse());
        }
        ellipse(s * 5, 4, 1, 1, true);
      }
      break;
    case 3: // plaice
      shape([[-20, 0], [-11, -7], [-2, -11], [12, -3], [20, -8], [18, 0], [20, 8], [12, 3], [-2, 11], [-11, 7]]);
      for (const [x, y] of [[-13, 1], [-10, 4], [-6, -4], [-4, 2], [2, 4], [3, -3], [8, 0]]) ellipse(x, y, 1.2, 1.2, true);
      break;
    case 4: // oystercatcher
      shape([[-21, 9], [-11, 8], [-9, 0], [-4, -5], [2, -6], [18, -4], [14, -2], [19, -1], [6, 4], [-3, 5], [-5, 11], [-8, 13], [-11, 11]]);
      for (const x of [-3, 2]) shape([[x, -5], [x - 1, -14], [x - 4, -16], [x + 0.6, -16], [x + 1, -5]]);
      ellipse(-8, 10, 0.95, 0.95, true);
      ellipse(4, 0, 7, 2.2, true);
      break;
    default: // seal
      shape([[-20, 6], [-15, 3], [-13, -3], [-8, -8], [-4, -9], [-6, -13], [1, -9], [8, -7], [15, -3], [21, -4], [17, 0],
        [21, 6], [15, 4], [11, 0], [1, 4], [-8, 4], [-10, 10], [-13, 12], [-17, 11]]);
      ellipse(-14, 8, 1.2, 1.2, true);
      shape([[-6, -7], [-1, -4], [-5, -4]], true);
  }
}
