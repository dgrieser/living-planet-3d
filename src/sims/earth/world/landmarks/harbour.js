/**
 * What stands on the square in front of the ferry in Nordby (the quay beside it: ferryquay.js): benches of stone, bollards with chains along the
 * lanes, the clock with its notice board, the sign on the information hut, the advertising column, the barrier at the ramp. Places from
 * the aerial photo, heights from the terrain model; coordinates of the area.
 */
import { KIND } from './kit.js';

const STONE = { scan: 'plaster_rough', color: [0.3, 0.29, 0.27] };
const PALE = { scan: 'plaster_rough', color: [0.5, 0.49, 0.46] };
const BLACK = { color: [0.012, 0.012, 0.014] };
const BOARDS = { scan: 'wood_planks', color: [0.02, 0.019, 0.018] };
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

// Poul Isbak, De to hunde (1991). The two bronze Staffordshire
// spaniels look out over the water. Irregular squares of gold leaf
// follow the casting, including the back seen from the town.
function spaniel(m) {
  const bronze = { kind: KIND.metal, color: [0.128, 0.097, 0.062] };
  const gilding = { kind: KIND.metal, color: [0.97, 0.59, 0.157] };
  // Horizontal sections from haunches to crown, offset towards the muzzle.
  const profile = [
    [0, 0.14, 0.249, -0.02], [0.098, 0.177, 0.263, -0.019], [0.19, 0.171, 0.249, -0.011],
    [0.29, 0.142, 0.188, 0.05], [0.351, 0.137, 0.14, 0.103], [0.416, 0.112, 0.113, 0.11],
    [0.478, 0.136, 0.136, 0.118], [0.558, 0.141, 0.14, 0.123], [0.611, 0.112, 0.106, 0.12],
    [0.645, 0.043, 0.04, 0.112],
  ];
  const section = (j, angle) => {
    const [y, a, b, z] = profile[j];
    const c = Math.sin(angle), s = Math.cos(angle);
    const flare = 1 + 0.034 * Math.sin(6 * angle + j * 0.4);
    return [a * c * flare, y, z + b * s * flare];
  };
  const normal = (j, a) => {
    const p = section(Math.max(0, j - 1), a);
    const q = section(Math.min(profile.length - 1, j + 1), a);
    const x = Math.sin(a) / profile[j][1], z = Math.cos(a) / profile[j][2];
    return [x, -(x * (q[0] - p[0]) + z * (q[2] - p[2])) / (q[1] - p[1]), z];
  };
  const sides = 36;
  for (let j = 1; j < profile.length; j++) for (let i = 0; i < sides; i++) {
    const a = i * Math.PI / 18, b = a + Math.PI / 18;
    const points = [section(j - 1, a), section(j - 1, b), section(j, b), section(j, a)];
    const normals = [normal(j - 1, a), normal(j - 1, b), normal(j, b), normal(j, a)];
    // Give the edges of each gilded patch a little variation without
    // breaking the smooth bronze silhouette at the colour changes.
    const band = j === 1 || j === 3 || j === 5 || j === 7 || j === 9;
    const gold = band && (i + j + (j === 3 ? 1 : 0)) % 6 < (i % 5 ? 3 : 2);
    m.face(points, gold ? gilding : bronze, { normals });
  }
  m.face(Array.from({ length: sides }, (_, i) => section(profile.length - 1, i * Math.PI / 18)), gilding);
  m.tube([[-0.067, 0.128, -0.22], [-0.05, 0.074, -0.267], [0.07, 0.044, -0.255], [0.134, 0.051, -0.174]], 0.033, bronze);
  for (const d of [-1, 1]) {
    const oval = (x, y, z, sizes, material = bronze) => m.oval([d * x, y, z], sizes, material, 12);
    oval(0.127, 0.112, -0.1, [0.066, 0.109, 0.116]);
    oval(0.186, 0.121, -0.105, [0.011, 0.036, 0.046], gilding);
    oval(0.135, 0.503, 0.084, [0.054, 0.118, 0.091]); // dropped ear
    oval(0.16, 0.467, 0.083, [0.035, 0.048, 0.05], gilding);
    oval(0.067, 0.54, 0.24, [0.021, 0.023, 0.018], BLACK);
    oval(0.046, 0.479, 0.258, [0.058, 0.046, 0.047]);
    oval(0.066, 0.112, 0.204, [0.046, 0.114, 0.055]);
    oval(0.066, 0.033, 0.231, [0.057, 0.037, 0.068], gilding);
  }
  m.oval([0, 0.509, 0.292], [0.044, 0.027, 0.025], BLACK);
  m.oval([0, 0.396, 0.112], [0.132, 0.025, 0.135], gilding, 16);
}

function dogs(m) {
  m.box([-0.53, -0.23, -0.51], [0.53, 0.17, 0.51], STONE);
  m.box([-0.298, 0.17, -0.298], [0.298, 0.458, 0.298], PALE);
  m.turned([[0.236, 0.458], [0.236, 0.5], [0.206, 0.523], [0.178, 2.854],
    [0.21, 2.87], [0.21, 2.91], [0.197, 2.924], [0.213, 2.991], [0.27, 3.04], [0.27, 3.07]], STONE);
  m.box([-0.28, 3.07, -0.28], [0.28, 3.13, 0.28], STONE, '');
  m.box([-0.683, 3.13, -0.378], [0.683, 3.249, 0.378], PALE, '');
  for (const d of [-1, 1]) m.at([d * 0.334, 3.249, 0], 0.23 - d * 0.14, () => spaniel(m));
}

// The black timber hut on the narrow island south of the ferry queue.
// The road bake already cuts out its footprint, but the building tile
// omits it. April 2025 Skråfoto, looking north, west and straight down.
function islandHut(m) {
  const boards = { ...BOARDS, turned: true };
  const felt = { scan: 'plaster_rough', color: [0.09, 0.091, 0.089] };
  const door = { scan: 'wood_planks', turned: true, color: [0.024, 0.085, 0.063] };
  const window = (x) => ({
    x, y: 1.07, w: 0.89, h: 0.86, depth: 0.08, frame: WHITE, reveal: WHITE,
    mullions: 1, frameWidth: 0.085, fill: { kind: KIND.glass, color: [0.02, 0.031, 0.04] },
  });
  const w = 1.41, l = 1.8;
  m.box([-w - 0.04, -0.29, -l - 0.04], [w + 0.04, 0.1, l + 0.04], STONE);
  for (const d of [-1, 1]) {
    m.at([0, 0, l * d], d > 0 ? 0 : Math.PI, () => {
      m.wall([[-w, 0.1], [w, 0.1], [w, 2.26], [0, 2.86], [-w, 2.26]], boards, d > 0 ? [window(0)] : []);
      for (const side of [-1, 1]) m.beam([0, 2.86, 0.123], [side * 1.55, 2.21, 0.123], 0.043, 0.09, WHITE);
    });
    m.at([w * d, 0, 0], d * Math.PI / 2, () => {
      const entrance = { x: 1, y: 0.12, w: 0.88, h: 1.93, fill: door, depth: 0.075, frame: BOARDS };
      m.wall([[-l, 0.1], [l, 0.1], [l, 2.28], [-l, 2.28]], boards, d > 0 ? [window(-0.88), entrance] : [window(0.94)]);
      for (const side of [-1, 1]) m.box([side * l - 0.047, 0.085, -0.058], [side * l + 0.047, 2.23, 0.035], BOARDS);
      if (d > 0) {
        m.box([0.63, 1.04, -0.08], [0.77, 1.073, 0.014], ZINC);
        m.box([0.46, 0, -0.03], [1.54, 0.12, 0.24], STONE);
      }
    });
    // Felt strips run down each pitch. The white fascia follows both gables.
    m.slab([[0, 2.953, 1.94 * d], [1.56 * d, 2.298, 1.94 * d],
      [1.56 * d, 2.298, -1.94 * d], [0, 2.953, -1.94 * d]], felt, 0.095, BLACK);
    for (let i = -2; i <= 2; i++) m.beam([0, 2.959, 0.73 * i], [d * 1.56, 2.304, 0.73 * i], 0.035, 0.012, BLACK);
  }
  m.beam([0, 2.96, -1.95], [0, 2.96, 1.95], 0.11, 0.053, felt);
  // Freestanding notice facing traffic approaching from the south.
  m.at([0.68, 0, 3.78], 0.19, () => {
    for (const x of [-0.46, 0.46]) m.log([x, -0.2, 0], [x, 1.47, 0], 0.033, ZINC);
    m.box([-0.56, 0.29, 0], [0.56, 1.51, 0.066], ZINC, '');
    m.box([-0.53, 0.32, 0.066], [0.53, 1.48, 0.073], WHITE);
    // Only the faint bands on the white notice resolve in the photographs.
    for (const [y, w] of [[0.66, 0.28], [0.73, 0.32], [1.01, 0.24]]) {
      m.quad([-w, y, 0.075], [w, y, 0.075], [w, y + 0.028, 0.075], [-w, y + 0.028, 0.075], TEXT);
    }
  });
}

export function harbour(m) {
  // 2.15 m DVR90, plus the 13 cm fall of the harbour model's origin.
  m.at([131.02, 2.28, -5397.08], -0.081, () => islandHut(m));
  m.at([150.84, 2.72, -5526.38], 1.03, () => dogs(m));
  for (const [x, z, h] of BENCHES) m.at([x, h, z], ALONG, () => m.box([-1.9, -0.15, -0.25], [1.9, 0.46, 0.25], STONE));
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
  // Open barrier, with its motor on the kerb beside the loading lane.
  m.box([203.9, 2.2, -5566.6], [204.3, 3.35, -5566.2], WHITE);
  const arm = (i) => [204.1 + i * 0.09, 3.2 + i * 0.62, -5566.4];
  for (let i = 0; i < 8; i++) m.beam(arm(i), arm(i + 1), 0.08, 0.08, i % 2 ? RED : WHITE);
}
