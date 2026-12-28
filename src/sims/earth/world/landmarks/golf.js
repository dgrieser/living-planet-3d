/** Feldberg's Pirat Minigolf, Kirkevejen. Course axes traced in the
 * spring orthophoto. Themed obstacles after the operator's gallery. */
import { KIND, LAYING } from './kit.js';
import { board } from './lettering.js';

export const GOLF = { id: 'piratgolf', model: 'golf', x: -800, z: -3380, range: 630 };
const wood = { scan: 'wood_planks', color: [0.12, 0.058, 0.032] };
const black = { scan: 'wood_planks', color: [0.026, 0.024, 0.024] };
const bone = { color: [0.68, 0.604, 0.418] };
const turf = { scan: 'plaster_rough', color: [0.052, 0.231, 0.091] };
const blue = { color: [0.023, 0.193, 0.376] };
const red = { color: [0.52, 0.034, 0.011] };
const brass = { kind: KIND.metal, color: [0.57, 0.322, 0.071] };
const gravel = { kind: KIND.paving, laying: LAYING.pebbles, color: [0.385, 0.357, 0.306] };

// Tee to cup, in metres relative to the course centre.
const holes = [
  [11, -11, 6, -4, 'bridge'], [3, -6, -3, -15, 'ramp'], [8, -2, 13, 5, 'rocks'],
  [15, 5, 20, 10, 'gate'], [17, 7, 11, 11, 'bank'], [9, 10, 5, 3, 'gate'],
  [8, -15, 5, -19, 'bank'], [2, -17, -8, -18, 'loop'], [-9, -17, -15, -13, 'rocks'],
  [-10, -5, -18, -9, 'bridge'], [-20, -8, -18, 8, 'bank'], [-15, 5, -14, -4, 'gate'],
  [-12, 7, -9, -4, 'ramp'], [-4, 12, -9, 10, 'gate'], [5, 11, -1, 13, 'rocks'],
  [2, 6, -5, 9, 'bridge'], [-5, 6, -1, -3, 'loop'], [2, -1, 4, 6, 'gate'],
];

function barrel(m) {
  m.turned([[0.295, 0], [0.355, 0.43], [0.293, 0.89], [0, 0.89]], wood, { sides: 12 });
  for (const [r, y] of [[0.329, 0.12], [0.358, 0.46], [0.329, 0.78]]) m.turned([[r, y - 0.034], [r, y + 0.034]], black, { sides: 12 });
}

function lane(m, len, obstacle, i) {
  const edge = i % 3 ? wood : red;
  const green = i % 4 ? turf : blue;
  m.box([-0.65, -0.3, 0], [0.65, 0.07, len], green);
  m.at([0, 0, len], 0, () => {
    m.turned([[1.1, -0.27], [1.1, 0.076], [0, 0.076]], green, { sides: 20 });
    m.turned([[0.084, 0.07], [0.084, 0.083], [0, 0.083]], black);
    const arc = Array.from({ length: 19 }, (_, k) => {
      const t = (k / 18 - 0.5) * 4.93;
      return [1.074 * Math.sin(t), 0.11, 1.074 * Math.cos(t)];
    });
    m.tube(arc, 0.056, edge);
  });
  for (const x of [-0.65, 0.65]) m.box([x - 0.04, -0.15, -0.05], [x + 0.04, 0.16, len - 0.84], edge);
  m.box([-0.31, 0.07, 0.25], [0.31, 0.081, 0.59], bone);
  m.at([0, 0.07, len * 0.46], 0, () => {
    if (obstacle === 'loop') {
      const rim = (j, d) => {
        const a = j * Math.PI / 14;
        return [0.48 * (j / 28 - 0.5) + d, 0.68 * (1 - Math.cos(a)) + 0.012, 0.68 * Math.sin(a)];
      };
      for (let j = 0; j < 28; j++) m.slab([rim(j, -0.22), rim(j + 1, -0.22), rim(j + 1, 0.22), rim(j, 0.22)], green, 0.035);
      for (const d of [-0.22, 0.22]) m.tube(Array.from({ length: 29 }, (_, j) => rim(j, d)), 0.037, brass);
    } else if (obstacle === 'bridge' || obstacle === 'ramp') {
      for (const d of [-1, 1]) {
        m.beam([0, 0, 1.41 * d], [0, 0.46, 0], 1.24, 0.075, turf);
        if (obstacle === 'bridge') for (const x of [-0.59, 0.59]) {
          m.beam([x, 0.34, d * 1.41], [x, 0.8, 0], 0.055, 0.055, wood);
          for (let j = 0; j < 5; j++) m.box([x - 0.025, 0.44 - j * 0.11, d * j * 0.34 - 0.025], [x + 0.025, 0.8 - j * 0.11, d * j * 0.34 + 0.025], wood);
        }
      }
    } else if (obstacle === 'rocks') {
      for (const d of [-1, 1]) m.at([0.38 * d, 0, 0.8 * d], i, () => m.turned([[0.36, 0], [0.24, 0.32], [0, 0.41]], bone, { sides: 6 }));
    } else if (obstacle === 'bank') {
      m.beam([-0.6, 0.34, 0], [0.12, 0, 0], 2.4, 0.063, green);
    } else {
      for (const d of [-1, 1]) m.at([0.46 * d, 0, 0], 0, () => barrel(m), 0.87);
      m.box([-0.79, 0.74, -0.32], [0.79, 0.83, 0.32], wood, '');
    }
  });
}

function skull(m) {
  for (const d of [-1, 1]) {
    m.tube([[-0.36, -0.25 * d, 0], [0.36, 0.25 * d, 0]], 0.033, bone);
    for (const x of [-1, 1]) m.box([x * 0.35 - 0.057, x * d * 0.25 - 0.054, -0.04], [x * 0.35 + 0.057, x * d * 0.25 + 0.054, 0.04], bone);
  }
  m.turned([[0.115, -0.22], [0.13, -0.1], [0.22, 0.02], [0.19, 0.17], [0, 0.23]], bone);
  for (const x of [-0.08, 0.08]) m.box([x - 0.053, -0.04, 0.13], [x + 0.053, 0.07, 0.22], black);
  for (let i = -2; i <= 2; i++) m.box([i * 0.039, -0.22, 0.082], [i * 0.039 + 0.009, -0.15, 0.129], black);
}

function captain(m) {
  for (const d of [-1, 1]) {
    m.beam([d * 0.22, 0, 0], [d * 0.1, 0.98, 0], 0.16, 0.18, black);
    m.box([d * 0.22 - 0.09, 0, -0.05], [d * 0.22 + 0.09, 0.13, 0.27], black);
    m.tube([[d * 0.19, 1.31, 0], [d * 0.4, 1, 0.1], [d * 0.39, 1.21, 0.44]], 0.095, wood);
  }
  m.turned([[0.34, 0.66], [0.21, 1.02], [0.29, 1.33], [0.1, 1.46]], wood);
  m.turned([[0.26, 0.94], [0.237, 1.03]], red);
  m.at([0, 1.59, 0.075], 0, () => skull(m), 0.65);
  m.turned([[0.34, 1.69], [0.32, 1.74], [0.19, 1.75], [0.14, 1.89], [0, 1.91]], black);
}

export function golf(m) {
  m.at([0, 4.77, 0], 0, () => {
    holes.forEach(([x, z, u, v, obstacle], i) => m.at([x, 0, z], Math.atan2(u - x, v - z), () => lane(m, Math.hypot(u - x, v - z), obstacle, i)));
    m.at([17.45, 0, -10.47], 2.105, () => {
      for (const d of [-1, 1]) {
        m.box([d * 2 - 0.085, -0.48, -0.09], [d * 2 + 0.085, 3.94, 0.09], black);
        m.at([d * 2, 3.96, 0.08], 0, () => skull(m));
        m.at([2.57 * d, -0.1, 0], -d * 0.28, () => captain(m));
      }
      board(m, 'Pirat Golf', 0, 3.51, 0.13, 4.46, 0.6, wood);
      // Suspended shark with dorsal fin, flukes and teeth.
      for (const x of [-0.67, 0.59]) m.tube([[x, 2.71, 0], [x, 3.29, 0]], 0.012, black);
      m.tube([[-1.1, 2.72, 0], [-0.37, 2.61, 0], [0.83, 2.66, 0]], 0.208, blue);
      m.beam([0.81, 2.66, 0], [1.25, 2.76, 0], 0.2, 0.17, blue);
      for (const d of [-1, 1]) {
        m.beam([0.96, 2.71, 0], [1.25, 2.72 + 0.4 * d, 0], 0.09, 0.13, blue);
        m.beam([-0.25, 2.66, 0], [0.09, 2.66 + d * 0.49, 0], 0.071, 0.143, blue);
      }
      for (let j = 0; j < 7; j++) m.beam([-1.01 + j * 0.06, 2.66, 0.2], [-1.01 + j * 0.06, 2.55, 0.2], 0.043, 0.029, bone);
    });
    for (const [x, z, yaw] of [[-8.2, -7.5, 0.27], [2.4, 0.56, 1.31]]) m.at([x, 0, z], yaw, () => {
      m.box([-1.39, -0.31, -1.26], [1.39, 2.8, 1.26], black);
      m.box([-1.56, 2.77, -1.39], [1.56, 2.95, 1.39], wood, '');
      m.at([0, 2.95, 0], 0, () => captain(m));
      m.tube([[-1, 2.93, 0], [-1, 5.42, 0]], 0.04, wood);
      m.box([-1.94, 4.61, -0.025], [-1, 5.37, 0.025], black, '');
      m.at([-1.46, 4.98, 0.04], 0, () => skull(m), 0.72);
      m.at([0, 1.75, 1.33], 0, () => skull(m), 1.52);
      for (const d of [-1, 1]) m.at([d, 0, 1.62], 0, () => barrel(m));
    });
    m.at([11.9, 0, -12.4], 0.534, () => {
      m.box([-2.36, -0.37, -2.72], [2.36, 2.15, 2.72], black);
      for (const d of [-1, 1]) {
        const roof = [[2.72 * d, 2.11, 3.11], [2.72 * d, 2.11, -3.11], [0, 3.17, -3.11], [0, 3.17, 3.11]];
        m.slab(d < 0 ? roof.reverse() : roof, { scan: 'roof_tiles', color: [0.35, 0.089, 0.043] });
        m.face([[-2.37, 2.14, 2.72 * d], [2.37, 2.14, 2.72 * d], [0, 3.1, 2.72 * d]], black, { flip: d < 0 });
      }
      m.box([-1.18, 1, 2.72], [1.18, 1.89, 2.77], gravel);
      m.box([-1.42, 0.96, 2.73], [1.42, 1.03, 3.18], wood, '');
      board(m, 'Pirat Minigolf', 0, 2.26, 2.81, 2.55, 0.44, wood);
    });
  });
}
