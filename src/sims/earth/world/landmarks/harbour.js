/**
 * What stands on the square in front of the ferry in Nordby and on the quay beside it: benches of stone, bollards with chains along the
 * lanes, the clock with its notice board, the sign on the information hut, the advertising column, the barrier at the ramp. Places from
 * the aerial photo, heights from the terrain model; coordinates of the area.
 */
import { KIND } from './kit.js';

const STONE = { scan: 'plaster_rough', color: [0.3, 0.29, 0.27] };
const PALE = { scan: 'plaster_rough', color: [0.5, 0.49, 0.46] };
const BLACK = { color: [0.012, 0.012, 0.014] };
const BOARDS = { scan: 'wood_planks', color: [0.02, 0.019, 0.018] };
const TIMBER = { scan: 'wood_planks', color: [0.09, 0.075, 0.06] };
const WHITE = { color: [0.72, 0.73, 0.73] };
const RED = { color: [0.42, 0.025, 0.02] };
const ZINC = { color: [0.32, 0.34, 0.36], kind: KIND.metal };
const CLAY = { scan: 'roof_tiles', color: [0.36, 0.112, 0.045] };
const TEXT = { color: [0.34, 0.33, 0.3] };

/** along the square, x, z, height of the ground */
const BENCHES = [
  [149, -5542, 2.73], [147, -5534, 2.69], [153, -5535, 2.64], [158, -5533, 2.57], [156, -5528, 2.54], [145, -5524, 2.63], [147, -5520, 2.58], [152.5, -5519, 2.51],
  [144.5, -5514, 2.56], [142.5, -5503, 2.52],
];
const BEAMS = [[201, -5607, 2.83], [210, -5605, 2.54], [204, -5601, 2.65], [198, -5595, 2.77], [203, -5593, 2.55], [196, -5586, 2.67]];
const CUBES = [[168.6, -5571.6, 2.58], [169.9, -5570.5, 2.56], [171.2, -5569.4, 2.55], [172.5, -5568.3, 2.54], [173.8, -5567.2, 2.53]];
/** chain between the lanes: from, to, height at both ends, number of posts */
const CHAINS = [[[166.5, 2.42, -5529], [137, 2.4, -5491], 20]];
/** black railing beside the way to the ship */
const FENCE = [[184.5, 2.48, -5554.6], [191.8, 2.44, -5562.2], [199.4, 2.4, -5570.2]];
/** The lanes run to the north-east. */
const ALONG = 0.915;

function chain(m, [from, to, count]) {
  const at = (i) => from.map((v, k) => v + ((to[k] - v) * i) / (count - 1));
  for (let i = 0; i < count; i++) {
    const [x, y, z] = at(i);
    m.at([x, y, z], 0, () => m.turned([[0.055, -0.1], [0.055, 0.86], [0.075, 0.88], [0.075, 0.93], [0, 0.96]], BLACK, { sides: 8, smooth: true }));
    if (i + 1 === count) break;
    const [a, b] = [at(i), at(i + 1)];
    const sag = (t) => a.map((v, k) => v + (b[k] - v) * t + (k === 1 ? 0.78 - 0.34 * 4 * t * (1 - t) : 0));
    m.tube([0, 0.2, 0.4, 0.6, 0.8, 1].map(sag), 0.014, BLACK, 4);
  }
}

function fence(m, points) {
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, b] = [points[k], points[k + 1]];
    const n = Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.16);
    for (const h of [0.12, 1.02]) m.beam([a[0], a[1] + h, a[2]], [b[0], b[1] + h, b[2]], 0.05, 0.03, BLACK);
    for (let i = 0; i <= n; i++) {
      const [x, y, z] = a.map((v, j) => v + ((b[j] - v) * i) / n);
      const w = i % 10 ? 0.012 : 0.045;
      m.box([x - w / 2, y - (i % 10 ? -0.12 : 0.1), z - w / 2], [x + w / 2, y + 1.04, z + w / 2], BLACK, 'yY');
    }
  }
}

/** Black tower with the clock and a board that says what the ferry does today. */
function clock(m) {
  m.at([198.45, 2.45, -5576.75], -0.6435, () => {
    m.box([-1.35, -0.3, -1.35], [1.35, 4.7, 1.35], BOARDS);
    m.box([-1.42, 4.3, -1.42], [1.42, 4.42, 1.42], RED, '');
    m.box([-1.42, 4.7, -1.42], [1.42, 4.8, 1.42], BLACK, '');
    m.at([0, 0, 0], Math.PI / 4, () => m.turned([[1.98, 4.8], [0.7, 5.35], [0, 6.1]], ZINC, { sides: 4, smooth: false }));
    m.tube([[0, 6, 0], [0, 7.2, 0]], 0.03, BLACK, 5);
    m.box([-0.5, 6.75, -0.015], [0.35, 7.05, 0.015], ZINC, '');
    for (const turn of [0, Math.PI / 2]) {
      m.at([0, 0, 0], turn, () => {
        m.box([-1.05, 0.9, 1.35], [1.05, 2.9, 1.4], BLACK, 'z');
        for (let i = 0; i < 6; i++) {
          // words of a notice, too far away to be read
          let x = -0.85 + ((i * 37) % 11) * 0.02;
          for (let k = 0; x < 0.7; k++) {
            const w = 0.12 + (((i * 7 + k * 13) % 9) / 9) * 0.3;
            m.quad([x, 2.6 - i * 0.28, 1.402], [Math.min(0.86, x + w), 2.6 - i * 0.28, 1.402], [Math.min(0.86, x + w), 2.73 - i * 0.28, 1.402], [x, 2.73 - i * 0.28, 1.402], TEXT);
            x += w + 0.08;
          }
        }
        const disc = (r, z, paint) => m.face(Array.from({ length: 24 }, (_, i) => [Math.cos((i / 12) * Math.PI) * r, 3.62 + Math.sin((i / 12) * Math.PI) * r, z]), paint);
        disc(0.46, 1.36, BLACK);
        disc(0.41, 1.37, WHITE);
        for (let i = 0; i < 12; i++) {
          const a = (i / 6) * Math.PI;
          m.beam([Math.cos(a) * 0.31, 3.62 + Math.sin(a) * 0.31, 1.375], [Math.cos(a) * 0.38, 3.62 + Math.sin(a) * 0.38, 1.375], 0.025, 0.012, BLACK);
        }
        m.beam([0, 3.62, 1.38], [-0.17, 3.74, 1.38], 0.035, 0.012, BLACK);
        m.beam([0, 3.62, 1.385], [0.05, 3.95, 1.385], 0.028, 0.012, BLACK);
      });
    }
  });
}

function column(m) {
  const PAPER = [[0.02, 0.11, 0.35], [0.6, 0.42, 0.03], [0.55, 0.53, 0.48], [0.4, 0.05, 0.05], [0.05, 0.2, 0.09], [0.6, 0.6, 0.58], [0.1, 0.28, 0.42]];
  m.at([185, 2.5, -5563.7], 0.4, () => {
    m.turned([[0.72, -0.2], [0.72, 0.3], [0.62, 0.34]], STONE, { sides: 16 });
    m.turned([[0.6, 0.34], [0.6, 2.75]], WHITE, { sides: 16 });
    for (let i = 0; i < 14; i++) {
      // posters, one over the other
      const a = ((i * 5) % 14) * 0.45;
      const y = 0.55 + ((i * 3) % 5) * 0.42;
      m.turned([[0.603 + i * 0.0007, y], [0.603 + i * 0.0007, y + 0.55 + (i % 3) * 0.14]], { color: PAPER[i % PAPER.length] }, { sides: 3, start: a, sweep: 0.62 + (i % 2) * 0.24, smooth: true });
    }
    m.turned([[0.86, 2.72], [0.86, 2.8], [0, 3.55]], CLAY, { sides: 8, smooth: false });
  });
}

export function harbour(m) {
  for (const [x, z, h] of BENCHES) m.at([x, h, z], ALONG, () => m.box([-1.9, -0.15, -0.25], [1.9, 0.46, 0.25], STONE));
  for (const [x, z, h] of BEAMS) m.at([x, h, z], ALONG - 0.06, () => m.box([-2, -0.15, -0.16], [2, 0.32, 0.16], TIMBER));
  for (const [x, z, h] of CUBES) m.at([x, h, z], ALONG - 0.2, () => m.box([-0.5, -0.15, -0.42], [0.5, 0.78, 0.42], PALE));
  for (const c of CHAINS) chain(m, c);
  fence(m, FENCE);
  clock(m);
  column(m);
  // sign on the gable of the information hut
  m.at([178.85, 2.5, -5562.4], Math.atan2(-0.696, 0.718), () => {
    m.box([-0.13, 1.0, 0.04], [0.13, 1.72, 0.1], WHITE, '');
    m.box([-0.23, 1.0, 0.04], [0.23, 1.12, 0.1], WHITE, '');
    m.box([-0.23, 1.6, 0.04], [0.02, 1.72, 0.1], WHITE, '');
    m.face(Array.from({ length: 12 }, (_, i) => [Math.cos((i / 6) * Math.PI) * 0.15, 1.98 + Math.sin((i / 6) * Math.PI) * 0.15, 0.1]), WHITE);
  });
  // barrier, open
  m.box([202.6, 2.2, -5567.9], [203, 3.35, -5567.5], WHITE);
  for (let i = 0; i < 8; i++) m.beam([202.8 + i * 0.09, 3.2 + i * 0.62, -5567.7], [202.8 + (i + 1) * 0.09, 3.2 + (i + 1) * 0.62, -5567.7], 0.08, 0.08, i % 2 ? RED : WHITE);
}
