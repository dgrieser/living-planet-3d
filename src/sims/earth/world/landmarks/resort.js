/** Feriecenter Vesterhavet, Strandvejen 61. Retain the surveyed hipped
 * roofs and brick ends. Dimensions from the survey, bays from the apartment
 * plan and photographs of the seaward elevation and pool courtyard. */
import { KIND, LAYING } from './kit.js';
import { board } from './lettering.js';

export const RESORT = { id: 'vesterhavet', model: 'resort', x: -2573.7, z: -3812.3, range: 1250 };
const glass = { kind: KIND.glass, color: [0, 0, 0.022] };
const trim = { color: [0.68, 0.65, 0.582] };
const dark = { scan: 'wood_planks', color: [0.058, 0.068, 0.069] };
const rail = { kind: KIND.metal, color: [0.385, 0.401, 0.39] };
const brick = { kind: KIND.paving, laying: LAYING.oblong, color: [0.352, 0.122, 0.068] };
const water = { kind: KIND.metal, color: [0.042, 0.423, 0.534] };

// Wall midpoints and normals measured independently. The three western
// sections step back along the dunes. A has 11 + 12 + 11 bays, B 4 + 4, C 16.
const wings = [
  [-2629.94, -3818.41, -1.022, 39.5, 11, 3], [-2610.76, -3781.01, -1.022, 43.4, 12, 3],
  [-2591.4, -3743.65, -1.022, 40.5, 11, 3], [-2615.08, -3826.65, 2.12, 40.98, 11, 3],
  [-2595.89, -3789, 2.12, 43.3, 12, 3], [-2576.72, -3751.83, 2.119, 39.2, 11, 3],
  [-2600.1, -3825.1, 0.549, 19.17, 4, 2], [-2578.4, -3828.36, 0.549, 20.3, 4, 2],
  [-2606.76, -3837.22, -2.592, 20.5, 4, 2], [-2585.09, -3840.52, -2.592, 19, 4, 2],
  [-2539.15, -3751.69, 0.543, 58.59, 16, 2], [-2547.97, -3766.29, -2.598, 58.6, 16, 2],
];

function wing(m, width, n, levels, balcony) {
  const r = width / 2 - 0.23, step = 2 * r / n, depth = balcony ? 1.56 : 0.88;
  const storey = levels === 3 ? 2.72 : 2.85;
  m.box([-r, -0.46, 0.01], [r, levels * storey, 0.17], dark);
  for (let j = 0; j < levels; j++) {
    const y = j * storey;
    m.box([-r, j ? y - 0.16 : -0.61, 0.03], [r, y + 0.045, depth], trim, '');
    for (const h of [0.23, 0.96]) m.box([-r, y + h, depth - 0.082], [r, y + h + 0.054, depth], rail, '');
    m.box([-r, y + 0.283, depth - 0.067], [r, y + 0.95, depth - 0.037], dark, '');
    for (let i = 0; i < n; i++) {
      const x = step * i - r;
      m.box([x + 0.13, y + 0.1, 0.17], [x + step - 0.13, y + 2.39, 0.2], glass);
      for (const offset of [0.12, 1.06, step - 0.12]) m.box([x + offset - 0.033, y + 0.07, 0.2], [x + offset + 0.033, y + 2.45, 0.228], trim);
      if (balcony && (i + j) % 4 === 1) m.box([x + step - 1.04, y + 0.21, 0.204], [x + step - 0.22, y + 2.35, 0.218], trim);
      m.box([x - 0.055, y, depth - 0.123], [x + 0.055, y + storey, depth + 0.032], trim);
      if (balcony) m.box([x - 0.034, y, 0.13], [x + 0.034, y + 1.63, depth - 0.1], dark, '');
    }
  }
  m.box([-r, 0, depth - 0.11], [-r + 0.09, levels * storey, depth], trim);
  m.box([r - 0.075, 0, depth - 0.138], [r + 0.074, levels * storey, depth], trim);
  m.box([-r, levels * storey - 0.135, 0], [r, levels * storey, depth + 0.14], trim, '');
}

function basin(m, w, l) {
  m.box([-w, 0, -l], [w, 0.048, l], water);
  for (const s of [-1, 1]) {
    m.box([s * w - 0.125, -0.1, -l], [s * w + 0.125, 0.127, l], trim);
    m.box([-w - 0.125, -0.1, s * l - 0.127], [w + 0.125, 0.131, s * l + 0.127], trim);
    for (const dz of [-0.283, 0.283]) m.tube([[s * (w - 0.24), 0.04, dz], [s * (w - 0.24), 0.73, dz],
      [s * w, 0.83, dz], [s * (w + 0.34), 0.69, dz], [s * (w + 0.34), 0, dz]], 0.029, rail, 8);
  }
}

function courtyard(m) {
  m.box([-7.75, -1.39, -10.37], [7.75, 0, 13.42], brick);
  basin(m, 3.92, 7.79);
  m.at([2.62, 0, 10.36], 0, () => basin(m, 1.26, 2.14));
  // Water slide, with a curved runout, two side rails and steps.
  for (const x of [-1.9, -1.26]) {
    m.tube([[x, 0, 11.84], [x, 2.76, 11.16], [x, 2.76, 10.73], [x, 2.06, 10.56]], 0.036, rail);
    m.tube([[x, 0, 10.73], [x, 2.15, 10.73]], 0.053, rail);
  }
  for (let i = 1; i <= 8; i++) {
    const z = 11.84 - i * 0.067;
    m.box([-1.9, i * 0.26 - 0.049, z - 0.091], [-1.26, i * 0.26, z + 0.091], rail, '');
  }
  const chute = [[11.36, 2.08], [10.51, 2.07], [10.08, 1.94], [8.36, 0.62], [7.77, 0.37], [7.26, 0.35]];
  for (let i = 1; i < chute.length; i++) {
    const [z, y] = chute[i - 1], [v, h] = chute[i];
    m.beam([-1.58, y, z], [-1.58, h, v], 0.69, 0.079, trim);
    for (const x of [-1.9, -1.26]) m.beam([x, y + 0.046, z], [x, h + 0.046, v], 0.064, 0.17, trim);
  }
  for (const x of [-7.58, 7.58]) {
    for (const y of [0.14, 0.97]) m.beam([x, y, -10.33], [x, y, 13.3], 0.066, 0.068, dark);
    for (let j = 0; j <= 79; j++) m.box([x - 0.04, 0, -10.32 + j * 0.298], [x + 0.04, 1.01, -10.21 + j * 0.298], dark);
    for (let i = 0; i < 5; i++) {
      const z = i * 2.1 - 8;
      m.at([x * 0.795, 0, z], x > 0 ? 0.14 : -0.19, () => {
        m.box([-0.38, 0.19, -0.97], [0.38, 0.251, 0.94], trim, '');
        m.beam([0, 0.25, -0.31], [0, 0.76, -0.92], 0.76, 0.067, trim);
        for (const d of [-0.62, 0.62]) m.box([-0.32, 0, d - 0.047], [0.32, 0.2, d + 0.047], rail);
      });
    }
  }
}

export function resort(m) {
  wings.forEach(([x, z, angle, width, count, levels], i) => {
    const base = i >= 10 ? 7.03 : 7.41;
    m.at([x - RESORT.x, base, z - RESORT.z], angle, () => wing(m, width, count, levels, i < 3 || i === 6 || i === 7 || i === 10));
  });
  m.at([0, 7.68, 0], 0.548, () => courtyard(m));
  // The reception and indoor swimming hall share block F. Solar panels
  // slope down to the pool on its west side.
  m.at([-2555.27 - RESORT.x, 6.27, -3806.8 - RESORT.z], -1.023, () => {
    m.box([-18, 0, 0.014], [18, 4.93, 0.28], glass);
    for (let i = -10; i <= 10; i++) m.box([i * 1.8 - 0.07, 0, 0.28], [i * 1.8 + 0.07, 5, 0.41], trim);
    for (let i = -8; i <= 8; i++) m.beam([i * 1.46, 5.94, -0.4], [i * 1.46, 7.26, -3.69], 1.41, 0.115, { kind: KIND.metal, color: [0.026, 0.069, 0.149] });
  });
  m.at([-2540.82 - RESORT.x, 6.61, -3815.62 - RESORT.z], 2.119, () => {
    m.box([-5.69, 0, 0], [5.69, 2.73, 0.23], glass);
    for (let i = -4; i <= 4; i++) m.box([1.37 * i - 0.055, 0, 0.23], [1.37 * i + 0.055, 2.73, 0.33], trim);
    m.box([-5.91, 2.69, 0], [5.91, 2.94, 2.15], dark, '');
    board(m, 'Feriecenter Vesterhavet', 0, 2.87, 2.24, 5.1, 0.58, trim);
    for (const x of [-5.7, 5.7]) m.box([x - 0.1, -0.47, 1.85], [x + 0.1, 2.7, 2.05], dark);
  });
}
