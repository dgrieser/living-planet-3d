/** Fanø Skovlegeplads. Positions from the 2025 Skråfoto and OSM,
 * construction and colours after fanoeskovlegeplads.dk/galleri.
 * The three sections tagged as ships form one long fishing-net course. */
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

function crocodile(m) {
  // A carved log with a broad open jaw and a row of teeth.
  const carved = { scan: 'wood_planks', color: [0.162, 0.158, 0.122] };
  for (const x of [-1.23, 1.06]) post(m, x, 0, 0.37, 0.26, bark);
  m.tube([[-1.45, 0.54, 0], [1.01, 0.61, 0]], 0.45, carved, 10);
  m.tube([[0.81, 0.55, 0], [2.26, 0.33, 0], [2.96, 0.31, 0.32]], 0.25, carved);
  for (const z of [-1, 1]) {
    for (const x of [-0.87, 0.88]) m.tube([[x, 0.58, z * 0.2], [x + 0.24, 0.35, z * 0.61], [x - 0.11, -0.17, z * 0.79]], 0.15, carved);
    m.tube([[-1.49, 0.86, 0.27 * z], [-1.48, 1.03, 0.27 * z]], 0.128, grey);
    m.box([-1.61, 0.94, 0.25 * z - 0.056], [-1.56, 1.03, 0.25 * z + 0.056], rubber);
    for (let i = 0; i < 6; i++) {
      const x = -2.63 + i * 0.195, y = 0.9 - i * 0.048;
      m.face([[x, y, z * 0.29], [x + 0.071, y - 0.15, z * 0.29], [x + 0.14, y - 0.03, z * 0.29]], grey, { flip: z < 0 });
    }
  }
  m.beam([-2.77, 0.29, 0], [-1.24, 0.42, 0], 0.64, 0.22, carved);
  m.beam([-2.78, 0.99, 0], [-1.27, 0.76, 0], 0.69, 0.25, carved);
  for (let i = 0; i < 11; i++) {
    const x = i * 0.204 - 1.18;
    m.beam([x, 1.01, -0.21], [x + 0.1, 1.016, 0.21], 0.127, 0.124, grey);
  }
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
  at(1294.1, 8.18, 2102.5, -0.25, crocodile);
  at(1246.3, 8.1, 2105, 1.07, traverse);
  at(1241, 8.12, 2113, 0.39, traverse);
  at(1288.11, 8.13, 2081.41, 0.53, swing);
  at(1331.17, 8.39, 2053.88, 1.53, swing);
  at(1321.75, 8.2, 2054.66, 0.16, () => {
    for (let i = 0; i < 6; i++) m.at([0, 0, 0], i * Math.PI / 3, () => {
      m.beam([-1.24, 0.14, 2.09], [1.24, 0.14, 2.09], 0.24, 0.31, grey);
    });
  });
  at(1314.95, 8.23, 2036.61, -0.34, () => {
    post(m, 0, 0, 0.61, 0.24, bark);
    m.beam([-2, 0.33, 0], [2, 0.93, 0], 0.27, 0.15, log);
    for (const d of [-1, 1]) {
      const x = 1.36 * d, y = 0.63 + 0.15 * x;
      m.tube([[x, y, -0.11], [x, y + 0.34, -0.11], [x, y + 0.34, 0.11], [x, y, 0.11]], 0.028, chain);
    }
  });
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
