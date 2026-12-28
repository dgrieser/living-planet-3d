/** Hønevejen, where the road bends inland and the track continues to the beach. */
import { beachPath } from '../../data/fanoePaths.js';
import { KIND, LAYING } from './kit.js';
import { boulder } from './foreshore.js';

export const HONEN = { id: 'honen', model: 'honen', x: 4023, z: 6503, range: 560 };
const post = { scan: 'wood_planks', color: [0.19, 0.155, 0.113] };
const wire = { kind: KIND.metal, color: [0.165, 0.151, 0.138] };
// Terrain samples along the slightly lower pasture side, every 10 m.
const heights = [2.69, 2.78, 2.66, 2.59, 2.5, 2.47, 2.34, 2.41, 2.41, 2.22, 2.12, 2.06, 2.03, 2.09, 2, 2, 2.06,
  2, 1.91, 2, 1.97, 2, 1.88, 1.91, 1.88, 1.88, 1.88, 1.81, 1.72];

export function honen(m) {
  const pos = (x, y, z) => [x - HONEN.x, y + (HONEN.x ** 2 + HONEN.z ** 2 - x * x - z * z) / 12742000, z - HONEN.z];
  const previous = [];
  for (let i = 0; i <= 70; i++) {
    const z = 6380 + i * 4 + 0.25 * Math.sin(i * 3.9);
    const path = beachPath(z);
    const x = path.x + (z < 6504 ? path.radius + 1.04 : 4.6) + Math.sin(i * 1.7) * 0.11;
    const t = (z - 6380) / 10, j = Math.floor(t);
    const y = heights[j] + ((heights[j + 1] ?? heights[j]) - heights[j]) * (t - j);
    const lean = 0.084 * Math.sin(4.35 * i);
    const at = (h) => pos(x + h * lean, y + h, z + h * 0.053 * Math.cos(i * 1.3));
    m.tube([at(-0.49), at(1.02 + 0.088 * Math.cos(i * 2))], i % 9 ? 0.053 : 0.073, post, 7);
    for (let k = 0; k < 2; k++) {
      const pin = at(0.44 + 0.39 * k);
      const last = previous[k];
      if (last) {
        const mid = last.map((v, j) => (v + pin[j]) / 2 - (j === 1 ? 0.046 : 0));
        m.tube([last, mid, pin], 0.006, wire, 4);
      }
      previous[k] = pin;
    }
  }
  // Field stones leave a pedestrian gap on either side of the centre bollard.
  let seed = 127;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const [x, y, z] of [[4017.6, 2.58, 6502.7], [4018.5, 2.48, 6503.6], [4019.7, 2.3, 6504.2],
    [4021, 2.13, 6504.6], [4022, 2.05, 6504.7], [4025.3, 2, 6504.5], [4026.4, 2, 6504.2]]) {
    const shade = 0.16 + rnd() * 0.16;
    m.at(pos(x, y, z), rnd() * 6.28, () => boulder(m, {
      kind: KIND.paving, laying: LAYING.rock, color: [shade, shade * 0.95, shade * 0.89],
    }, rnd), 0.61 + rnd() * 0.41);
  }
}
