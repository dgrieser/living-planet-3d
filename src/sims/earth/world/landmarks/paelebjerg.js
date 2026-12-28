/** Pælebjerg. The railing and both approaches follow the summit paths.
 * Heights sampled along the stair runs in the local terrain model. */
import { KIND } from './kit.js';

export const PAELEBJERG = { id: 'paelebjerg', model: 'paelebjerg', x: 345, z: 1356, range: 750 };
const level = 19.42;
const red = { scan: 'wood_planks', turned: true, color: [0.34, 0.045, 0.029] };
const grey = { scan: 'wood_planks', color: [0.35, 0.307, 0.25] };
const metal = { kind: KIND.metal, color: [0.195, 0.191, 0.178] };
const granite = { scan: 'plaster_rough', color: [0.38, 0.356, 0.32] };
const bronze = { kind: KIND.metal, color: [0.063, 0.05, 0.041] };

const paths = [
  [[344.5, 1353.4, level], [345.75, 1350.95, 19.26], [346.65, 1349.2, 18.55], [341.2, 1341.3, 14.86], [330.2, 1330.2, 11.32]],
  [[346.6, 1358.7, level], [349.6, 1361.8, 17.73], [353.2, 1363.3, 16.44], [359.7, 1366, 12.69]],
];

export function platformAt(x, z) {
  return x >= 341.8 && x <= 347.6 && z >= 1353.4 && z <= 1358.7 ? level : -Infinity;
}

function rails(m, points, fromDeck = false) {
  for (const [i, [x, z, y]] of points.entries()) {
    if (!i && fromDeck) continue;
    m.box([x - 0.025, y - 0.29, z - 0.025], [x + 0.025, y + 0.94, z + 0.025], metal);
    if (!i) continue;
    const [a, b, h] = points[i - 1];
    for (const dh of [0.37, 0.94]) {
      m.beam([a, h + dh, b], [x, y + dh, z], 0.073, 0.116, red);
      m.oval([x, y + dh, z], [0.05, 0.016, 0.05], metal, 6);
    }
  }
}

function stairs(m, path) {
  // Share each cross-section between successive flights so the outer
  // ends of both the boards and the railing meet around the bends.
  const sides = path.map(([x, z], i) => {
    const [a, b] = path[Math.max(0, i - 1)];
    const [c, d] = path[Math.min(i + 1, path.length - 1)];
    if (!i) return [Math.sign(d - z) * 0.73, 0];
    const before = Math.atan2(x - a, z - b);
    const after = i + 1 < path.length ? Math.atan2(c - x, d - z) : before;
    const angle = (before + after) / 2;
    const width = 0.73 / Math.cos((before - after) / 2);
    return [width * Math.cos(angle), -width * Math.sin(angle)];
  });
  const posts = [];
  for (let i = 1; i < path.length; i++) {
    const [x, z, h] = path[i - 1], [a, b, y] = path[i];
    const edge = (j, t, side) => {
      const u = path[i - 1][j] + sides[i - 1][j] * side;
      return u + (path[i][j] + sides[i][j] * side - u) * t;
    };
    const pairs = Math.ceil(Math.hypot(a - x, b - z) / 1.85);
    for (let k = i === 1 ? 0 : 1; k <= pairs; k++) {
      const t = k / pairs;
      posts.push([edge(0, t, -1), edge(1, t, -1), h + (y - h) * t]);
    }
    if (i === path.length - 1 && path === paths[0]) continue; // the lower sandy path
    const n = Math.max(Math.ceil((h - y) / 0.164), Math.ceil(Math.hypot(a - x, b - z) / 0.55));
    for (let k = 0; k < n; k++) {
      const top = h + (y - h) * (k + 0.7) / n;
      const point = (t, side) => [edge(0, t, side), top, edge(1, t, side)];
      const l = point((k + 1) / n, -1), r = point((k + 1) / n, 1);
      m.slab([point(k / n, -1), l, r, point(k / n, 1)], grey, 0.67);
      m.beam(l, r, 0.042, 0.012, metal);
    }
  }
  rails(m, posts, true);
}

export function paelebjerg(m) {
  m.at([-PAELEBJERG.x, 0, -PAELEBJERG.z], 0, () => {
    for (const path of paths) stairs(m, path);
    m.at([345, level, 1356], 0, () => {
      m.box([-3.2, -0.65, -2.6], [2.6, -0.075, 2.7], grey);
      for (let i = 0; i < 32; i++) {
        const z = i * 5.3 / 32 - 2.6;
        m.box([-3.2, -0.08, z], [2.6, 0, z + 0.16], grey);
      }
      rails(m, [[-1.42, -2.56, 0], [-3.15, -2.56, 0], [-3.15, -0.85, 0], [-3.15, 0.85, 0], [-3.15, 2.65, 0], [-1.12, 2.65, 0], [0.87, 2.65, 0]]);
      rails(m, [[2.55, 2.65, 0], [2.55, 0.91, 0], [2.55, -0.86, 0], [2.55, -2.56, 0], [0.23, -2.56, 0]]);
      // Geodetic pillar on its original foot, oval G.S. plate towards the table.
      m.at([-2.14, 0, 0.94], 1.93, () => {
        m.box([-0.64, -0.03, -0.64], [0.64, 0.093, 0.64], granite);
        m.box([-0.212, 0.09, -0.212], [0.212, 1.51, 0.212], granite);
        m.oval([0, 1.07, 0.21], [0.14, 0.19, 0.023], bronze, 20);
        for (const dy of [-0.14, 0.14]) m.oval([0, 1.07 + dy, 0.229], [0.008, 0.008, 0.006], metal);
        for (let i = -3; i <= 3; i++) m.box([-0.077, 1.07 + 0.021 * i, 0.231], [0.077, 1.075 + 0.021 * i, 0.234], metal);
      });
      m.at([-1.63, 0, -1.35], 1.54, () => {
        for (const d of [-1, 1]) {
          const x = d * 0.69;
          m.beam([x, 0.39, -0.87], [x, 0.39, 0.87], 0.1, 0.095, red);
          for (const s of [-1, 1]) m.beam([x, 0, s * 0.57], [x, 0.73, s * 0.18], 0.09, 0.12, red);
          for (const t of [0.62, 0.78]) m.beam([-0.97, 0.46, d * t], [0.97, 0.46, d * t], 0.15, 0.057, grey);
        }
        for (let j = -2; j <= 2; j++) m.beam([-1, 0.762, j * 0.15], [1, 0.762, j * 0.15], 0.145, 0.062, grey);
      });
    });
  });
}
