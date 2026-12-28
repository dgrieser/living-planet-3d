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
  [12, -2.2, 7.72, -9.1, 'octopus'], [3, -6, -3, -15, 'cannon'], [8, -2, 13, 5, 'rocks'],
  [15, 5, 20, 10, 'gate'], [17, 7, 11, 11, 'bank'], [9, 10, 5, 3, 'gate'],
  [8, -15, 5, -19, 'bank'], [2, -17, -8, -18, 'loop'], [-9, -17, -15, -13, 'rocks'],
  [-10, -5, -18, -9, 'bridge'], [-20, -8, -18, 8, 'bank'], [-15, 5, -14, -4, 'chest'],
  [-12, 7, -9, -4, 'ramp'], [-4, 12, -9, 10, 'gate'], [5, 11, -1, 13, 'rocks'],
  [2, 6, -5, 9, 'bridge'], [-5, 6, -1, -3, 'loop'], [2, -1, 4, 6, 'gate'],
];

function barrel(m) {
  m.turned([[0.295, 0], [0.355, 0.43], [0.293, 0.89], [0, 0.89]], wood, { sides: 12 });
  for (const [r, y] of [[0.329, 0.12], [0.358, 0.46], [0.329, 0.78]]) m.turned([[r, y - 0.034], [r, y + 0.034]], black, { sides: 12 });
}

function lane(m, len, obstacle, i) {
  const edge = { scan: 'brick_red', color: [0.335, 0.15, 0.098] };
  const green = [0, 6, 9, 15].includes(i) ? blue : turf;
  m.box([-0.65, -0.3, 0], [0.65, 0.07, len], green);
  m.at([0, 0, len], 0, () => {
    m.turned([[1.1, -0.27], [1.1, 0.076], [0, 0.076]], green, { sides: 20 });
    m.turned([[0.084, 0.07], [0.084, 0.083], [0, 0.083]], black);
    m.log([0, 0.083, 0], [0, 1.27, 0], 0.011, bone, 5);
    for (const yaw of [0, Math.PI]) m.at([0.168, 1.125, 0], yaw, () => {
      const corners = [[-0.173, -0.139, 0], [0.173, -0.113, 0], [0.173, 0.124, 0], [-0.173, 0.143, 0]];
      const x = 1024 + (i % 8) * 128, y = 1728 + Math.floor(i / 8) * 96;
      m.face(corners, { kind: KIND.sheet, color: [0.59, 0, 0] },
        { uv: [[x + 2, y + 94], [x + 126, y + 94], [x + 126, y + 2], [x + 2, y + 2]].map(([u, v]) => [u / 2048, v / 2048]) });
    });
    const arc = Array.from({ length: 19 }, (_, k) => {
      const t = (k / 18 - 0.5) * 4.93;
      return [1.074 * Math.sin(t), 0.11, 1.074 * Math.cos(t)];
    });
    for (let j = 1; j < arc.length; j++) m.beam(arc[j - 1], arc[j], 0.097, 0.12, edge);
  });
  for (const x of [-0.65, 0.65]) m.box([x - 0.04, -0.15, -0.05], [x + 0.04, 0.16, len - 0.84], edge);
  m.box([-0.31, 0.07, 0.25], [0.31, 0.081, 0.59], bone);
  m.at([0, 0.07, len * 0.46], 0, () => {
    if (obstacle === 'octopus') octopus(m);
    else if (obstacle === 'cannon') cannon(m);
    else if (obstacle === 'chest') {
      for (const d of [-1, 1]) m.box([d * 0.56 - 0.28, 0, -0.51], [d * 0.56 + 0.28, 0.62, 0.51], wood);
      m.box([-0.84, 0.43, -0.51], [0.84, 0.7, 0.51], wood, '');
      m.beam([-0.84, 1.04, 0.67], [0.84, 1.04, 0.67], 0.13, 0.8, wood);
      for (const x of [-0.64, 0.64]) m.box([x - 0.049, 0.04, -0.521], [x + 0.049, 0.72, 0.527], brass);
      m.box([-0.087, 0.507, 0.503], [0.087, 0.69, 0.544], brass);
      for (let j = 0; j < 17; j++) m.oval([-0.69 + j * 0.085, 0.72, 0.31 * Math.sin(j * 3.5)], [0.093, 0.034, 0.112], gold, 6);
    } else if (obstacle === 'loop') {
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

// Life-size figures at the entrance and on the fort.
const coat = { color: [0.026, 0.04, 0.074] };
const skin = { color: [0.48, 0.226, 0.128] };
const boots = { color: [0.099, 0.045, 0.026] };
const gold = { color: [0.79, 0.477, 0.086] };

const chain = { kind: KIND.metal, color: [0.255, 0.255, 0.24] };
function captain(m, toast = true) {
  if (toast) m.at([-0.177, 0.188, 0.238], 0, () => {
    m.log([0, 0, -0.216], [0, 0, 0.216], 0.185, wood, 12);
    for (const z of [-0.19, 0.154]) m.log([0, 0, z], [0, 0, z + 0.036], 0.191, black, 12);
  });
  for (const d of [-1, 1]) {
    const bent = d < 0 && toast;
    const foot = [0.183 * d, bent ? 0.429 : 0.062, bent ? 0.249 : 0.018];
    const knee = [0.152 * d, bent ? 0.752 : 0.493, bent ? 0.323 : 0.018];
    m.oval([foot[0], foot[1], foot[2] + 0.034], [0.091, 0.076, 0.189], boots);
    m.log(foot, knee, 0.089, boots);
    m.oval([knee[0], knee[1] - 0.077, knee[2] - 0.023], [0.112, 0.09, 0.118], wood);
    m.tube([knee, [0.141 * d, knee[1] + 0.092, knee[2]], [d * 0.113, 0.973, 0]], 0.113, bone, 9);
    m.oval([0.194 * d, 0.943, -0.067], [0.119, 0.551, 0.195], coat);
    m.oval([0.243 * d, 1.343, 0], [0.111, 0.139, 0.15], coat);
    const hand = d < 0 && toast ? [-0.274, 1.379, 0.401] : [0.326 * d, 0.998, 0.246];
    const elbow = [0.334 * d, 1.113, 0.061];
    m.tube([[d * 0.244, 1.368, 0], elbow, hand], 0.094, coat, 9);
    m.oval(elbow, [0.094, 0.098, 0.096], coat);
    m.oval(hand, [0.071, 0.083, 0.074], skin);
    m.tube([[d * 0.058, 1.461, 0.113], [d * 0.178, 1.32, 0.119], [d * 0.146, 1.061, 0.149]], 0.034, bone);
  }
  m.oval([0, 1.165, 0], [0.247, 0.338, 0.172], bone, 12);
  m.turned([[0.229, 0.9], [0.237, 0.95], [0.211, 1.049]], boots, { sides: 14 });
  m.box([-0.061, 0.948, 0.204], [0.061, 1.04, 0.242], brass, '');
  m.box([-0.044, 0.961, 0.235], [0.044, 1.024, 0.248], black);
  m.tube([[-0.214, 1.417, 0.084], [0, 1.234, 0.199], [0.199, 1.035, 0.127]], 0.056, boots);
  for (let i = 0; i < 4; i++) m.oval([-0.13 + i * 0.033, 1.352 - i * 0.029, 0.193 + i * 0.017], [0.017, 0.017, 0.017], gold);
  m.log([0.325, 0.174, 0.288], [0.325, 1.083, 0.277], 0.018, chain);
  m.oval([0.325, 0.914, 0.277], [0.098, 0.021, 0.073], brass);
  m.oval([0, 1.598, -0.029], [0.172, 0.218, 0.146], black);
  m.oval([0, 1.59, 0.059], [0.129, 0.171, 0.124], skin, 12);
  m.oval([0, 1.574, 0.178], [0.024, 0.046, 0.03], skin);
  for (const d of [-1, 1]) {
    m.oval([d * 0.129, 1.523, 0.078], [0.044, 0.17, 0.059], black);
    m.oval([d * 0.046, 1.611, 0.173], [0.024, 0.011, 0.009], bone);
    m.oval([d * 0.046, 1.611, 0.181], [0.009, 0.009, 0.006], black);
    m.tube([[d * 0.021, 1.627, 0.178], [d * 0.077, 1.642, 0.151]], 0.009, black);
    m.tube([[0, 1.536, 0.176], [d * 0.042, 1.526, 0.169], [d * 0.073, 1.492, 0.13]], 0.015, black);
    m.tube([[d * 0.018, 1.492, 0.164], [d * 0.03, 1.395, 0.172]], 0.018, black);
    m.oval([d * 0.157, 1.496, 0.114], [0.016, 0.027, 0.011], gold);
  }
  m.turned([[0.175, 1.655], [0.175, 1.707], [0.159, 1.739]], red);
  m.oval([0, 1.752, 0], [0.186, 0.139, 0.179], boots);
  const brim = [[0, 1.873, 0.228], [-0.295, 1.811, -0.108], [0.295, 1.811, -0.108], [0, 1.873, 0.228]];
  for (let i = 0; i < 3; i++) {
    const low = ([x,,z]) => [x * 0.77, 1.724, z * 0.77];
    m.quad(brim[i], brim[i + 1], low(brim[i + 1]), low(brim[i]), wood);
  }
  m.tube(brim, 0.016, boots);
  if (!toast) return;
  m.at([-0.188, 1.298, 0.445], 0, () => {
    m.turned([[0, 0], [0.068, 0], [0.072, 0.192], [0, 0.192]], gold);
    m.tube([[-0.053, 0.014, 0], [-0.12, 0.035, 0], [-0.12, 0.142, 0], [-0.056, 0.17, 0]], 0.017, brass);
    m.oval([0, 0.199, 0], [0.079, 0.046, 0.079], bone);
    m.oval([0.017, 0.165, 0.067], [0.013, 0.049, 0.013], bone);
  });
  m.oval([0.237, 1.543, 0], [0.069, 0.123, 0.071], red);
  m.oval([0.265, 1.642, 0.022], [0.066, 0.068, 0.061], red);
  m.oval([0.295, 1.542, 0.014], [0.025, 0.093, 0.065], blue);
  m.oval([0.295, 1.626, 0.084], [0.027, 0.031, 0.025], gold);
  m.oval([0.283, 1.66, 0.08], [0.008, 0.008, 0.008], black);
}

// The gate shark is one tapered shell. Each cross-section gives the
// centre height, vertical radius and half-width, from tail to snout.
function shark(m) {
  const back = [0.049, 0.159, 0.294], flank = [0.157, 0.356, 0.506], belly = [0.67, 0.698, 0.633];
  const body = [
    [-1.077, 0.063, 0.034, 0.016], [-0.95, 0.033, 0.049, 0.035], [-0.83, 0.01, 0.064, 0.054],
    [-0.68, -0.013, 0.101, 0.082], [-0.48, -0.027, 0.147, 0.12], [-0.23, -0.028, 0.202, 0.161],
    [0.05, -0.008, 0.241, 0.204], [0.27, 0.006, 0.25, 0.225], [0.47, 0.019, 0.238, 0.22],
    [0.595, 0.029, 0.21, 0.209], [0.683, 0.073, 0.158, 0.192], [0.789, 0.092, 0.122, 0.171],
    [0.897, 0.095, 0.095, 0.137], [0.99, 0.102, 0.059, 0.084], [1.046, 0.102, 0.023, 0.038],
    [1.054, 0.101, 0.004, 0.005],
  ];
  const section = (x) => {
    const j = body.findIndex(([u]) => u >= x);
    const a = body[j - 1], b = body[j];
    return b.map((v, k) => a[k] + (v - a[k]) * (x - a[0]) / (b[0] - a[0]));
  };
  const oval = ([x, y, h, w], a, gap = 0) => [x, y + (h + gap) * Math.cos(a), (w + gap) * Math.sin(a)];
  function shell(rows, tone) {
    const point = (i, j) => {
      const row = rows[i], a = j * Math.PI / 12;
      const before = oval(rows[Math.max(i - 1, 0)], a), after = oval(rows[Math.min(i + 1, rows.length - 1)], a);
      const y = Math.cos(a) / row[2], z = Math.sin(a) / row[3];
      const x = -(y * (after[1] - before[1]) + z * (after[2] - before[2])) / (after[0] - before[0]);
      const n = Math.hypot(x, y, z);
      return { p: oval(row, a), normal: [x / n, y / n, z / n], color: tone(Math.cos(a)) };
    };
    for (let i = 1; i < rows.length; i++) for (let j = 0; j < 24; j++) {
      const face = [point(i - 1, j), point(i - 1, j + 1), point(i, j + 1), point(i, j)];
      m.face(face.map((v) => v.p), {}, { normals: face.map((v) => v.normal), colors: face.map((v) => v.color) });
    }
    for (const i of [0, rows.length - 1]) m.face(Array.from({ length: 24 }, (_, j) => point(i, j).p), { color: tone(0) }, { flip: i === 0 });
  }
  shell(body, (c) => c < -0.21 ? belly : c < 0.46 ? flank : back);
  shell([[0.49, -0.109, 0.085, 0.156], [0.62, -0.134, 0.068, 0.178], [0.731, -0.128, 0.049, 0.154],
    [0.827, -0.11, 0.039, 0.115], [0.904, -0.083, 0.021, 0.057], [0.923, -0.078, 0.006, 0.021]],
  (c) => c > 0.35 ? [0.22, 0.068, 0.051] : belly);
  m.oval([0.732, -0.056, 0], [0.163, 0.064, 0.132], { color: [0.052, 0.009, 0.008] }, 16);
  // Thick leading edges taper down to the trailing edge on each fin.
  function fin(outline, core, offset) {
    for (const d of [-1, 1]) {
      const mid = core.map((v, k) => v + d * offset[k]);
      for (let j = 0; j < outline.length; j++) {
        const edge = [outline[j], outline[(j + 1) % outline.length], mid];
        const shade = { color: j % 3 ? back : [0.064, 0.196, 0.33] };
        m.face(edge, shade, { flip: d < 0 });
      }
    }
  }
  fin([[0.146, 0.18, 0], [0.063, 0.315, 0], [-0.074, 0.448, 0], [-0.162, 0.473, 0],
    [-0.157, 0.346, 0], [-0.214, 0.241, 0], [-0.322, 0.156, 0], [-0.13, 0.136, 0]], [-0.077, 0.252, 0], [0, 0, 0.056]);
  fin([[-0.894, 0.02, 0], [-1.024, 0.187, 0], [-1.195, 0.354, 0], [-1.373, 0.431, 0],
    [-1.194, 0.194, 0], [-1.144, 0.058, 0], [-1.185, -0.059, 0], [-1.295, -0.26, 0],
    [-1.146, -0.195, 0], [-1.017, -0.08, 0]], [-1.081, 0.047, 0], [0, 0, 0.039]);
  for (const d of [-1, 1]) {
    const wing = (x, y, z) => [x, y, d * z];
    const blade = [wing(0.39, -0.054, 0.16), wing(0.21, -0.077, 0.17), wing(0.094, -0.18, 0.314),
      wing(-0.141, -0.289, 0.531), wing(0.028, -0.272, 0.515), wing(0.261, -0.158, 0.351)];
    fin(d > 0 ? blade : blade.reverse(), wing(0.194, -0.164, 0.341), [0, 0.029, d * 0.017]);
    m.oval(wing(0.764, 0.125, 0.168), [0.027, 0.025, 0.012], { color: [0.022, 0.037, 0.045] }, 12);
    m.oval(wing(0.772, 0.133, 0.179), [0.006, 0.006, 0.002], { color: belly });
    m.oval(wing(0.949, 0.068, 0.096), [0.016, 0.005, 0.008], black);
    for (let j = 0; j < 5; j++) {
      const row = section(0.425 + 0.033 * j);
      m.tube([1.37, 1.53, 1.72, 1.94 - 0.023 * j].map((a) => oval(row, a * d, 0.001)), 0.004, { color: back }, 4);
    }
    for (let j = 0; j < 10; j++) {
      const t = j / 9;
      const x = 0.659 + 0.026 * j, z = (0.145 - 0.078 * t * t) * d;
      const [, centre, h, w] = section(x);
      const y = centre - h * Math.sqrt(1 - (z / w) ** 2);
      m.at([x, y, z], 0, () => m.turned([[0, -0.043 + 0.01 * t], [0.014, 0.011]], bone, { sides: 5 }));
    }
  }

  // A single open sling. Both diagonals share their knots and follow
  // the changing girth under the fish. The selvedges sag between rings.
  const twine = { color: [0.185, 0.139, 0.084] };
  const n = 22;
  const knot = (i, j) => {
    const t = i / n, sag = 4 * t * (1 - t);
    const x = -0.905 + 1.132 * t + 0.025 * Math.sin(j * Math.PI / 10) * sag;
    const row = section(x);
    const arc = Math.max(-7, Math.min(j, 7));
    const p = oval(row, Math.PI - arc * 0.303, 0.015 + 0.012 * sag);
    if (Math.abs(j) <= 7) return p;
    const pull = (Math.abs(j) - 7) / 3;
    const h = 0.305 + 0.124 * t - 0.16 * sag;
    return [x, p[1] + pull * (h - p[1]), p[2] * (1 - pull * (0.91 - 0.68 * sag))];
  };
  for (let i = 0; i < n; i++) for (let j = -10; j < 10; j++) {
    const flip = (i + j) & 1;
    m.tube([knot(i, j + flip), knot(i + 1, j + 1 - flip)], 0.0039, twine, 4);
  }
  for (const d of [-10, 10]) m.tube(Array.from({ length: n + 1 }, (_, i) => knot(i, d)), 0.007, twine);
  for (const i of [0, n]) {
    const [x, y] = knot(i, 10);
    const eye = [x, y + 0.02, 0];
    m.tube([eye, ...Array.from({ length: 21 }, (_, j) => knot(i, j - 10)), eye], 0.006, twine);
    m.tube([eye, [x + 0.034, 0.56, 0]], 0.007, brass);
    m.oval(eye, [0.016, 0.018, 0.016], brass);
  }
}

export function golf(m) {
  m.at([0, 4.77, 0], 0, () => {
    holes.forEach(([x, z, u, v, obstacle], i) => m.at([x, 0, z], Math.atan2(u - x, v - z), () => lane(m, Math.hypot(u - x, v - z), obstacle, i)));
    m.at([17.45, 0, -10.47], 2.105, () => {
      for (const d of [-1, 1]) {
        m.box([d * 2 - 0.085, -0.48, -0.09], [d * 2 + 0.085, 3.94, 0.09], black);
        m.at([d * 2, 3.96, 0.08], 0, () => skull(m));
        if (d === -1) m.at([-1.49, -0.035, 0.28], 0.28, () => captain(m));
      }
      board(m, 'Pirat Golf', 0, 3.51, 0.13, 4.46, 0.6, wood);
      m.at([0.11, 2.67, 0.13], 0, () => shark(m));
      for (const d of [-1, 1]) {
        m.log([2 * d, 3.91, 0], [2 * d, 5.84, 0], 0.036, black);
        pirateFlag(m, 2 * d, 5.8, 0);
      }
    });
    m.at([-8.2, 0, -7.5], 1.41, () => {
      m.box([-1.61, -0.31, -1.32], [1.61, 2.8, 1.32], black);
      m.box([-1.71, 2.77, -1.47], [1.71, 2.95, 1.47], wood, '');
      m.at([-1.03, 2.95, 0.57], 0.41, () => captain(m, false));
      m.at([1.13, 2.95, 0.73], -0.29, () => captain(m, false), 0.92);
      m.box([-0.59, 2.94, -1.2], [0.59, 4.12, -0.24], black);
      for (const d of [-1, 1]) {
        m.beam([d * 0.75, 4.03, -0.68], [0, 4.64, -0.68], 1.39, 0.11, black);
        m.at([d * 1.21, 0, 1.73], 0, () => barrel(m));
      }
      m.at([0, 2.95, 0.28], 0, () => cannon(m));
      m.log([-0.31, 4.3, -0.68], [-0.31, 5.67, -0.68], 0.035, wood);
      pirateFlag(m, -0.31, 5.61, -0.68);
      m.at([0, 1.74, 1.4], 0, () => skull(m), 1.53);
      m.at([-1.07, 3.84, 1.01], 0, () => {
        const ring = Array.from({ length: 25 }, (_, i) => [0.36 * Math.sin(i * Math.PI / 12), 0.36 * Math.cos(i * Math.PI / 12), 0]);
        m.tube(ring, 0.038, wood);
        for (let i = 0; i < 12; i += 3) m.log(ring[i], ring[i + 12], 0.029, brass, 6);
      });
    });
    entrance(m);
    m.at([11.9, 0, -12.4], 0.534, () => {
      m.box([-2.36, -0.37, -2.72], [2.36, 2.15, 2.72], black);
      for (const d of [-1, 1]) {
        const roof = [[2.72 * d, 2.11, 3.11], [2.72 * d, 2.11, -3.11], [0, 3.17, -3.11], [0, 3.17, 3.11]];
        m.slab(d < 0 ? roof.reverse() : roof, black);
        m.beam([2.72 * d, 2.11, 3.12], [0, 3.17, 3.12], 0.094, 0.184, wood);
        m.face([[-2.37, 2.14, 2.72 * d], [2.37, 2.14, 2.72 * d], [0, 3.1, 2.72 * d]], black, { flip: d < 0 });
      }
      m.box([-1.18, 1, 2.72], [1.18, 1.89, 2.77], { kind: KIND.glass, color: [0, 0, 0.048] });
      for (const x of [-1.19, 0, 1.19]) m.box([x - 0.04, 1, 2.72], [x + 0.04, 1.9, 2.85], black);
      board(m, 'Billetter', -0.6, 1.27, 2.81, 0.73, 0.26, wood);
      board(m, 'Minigolf', 0.63, 1.64, 2.81, 0.69, 0.24, wood);
      m.box([-1.42, 0.96, 2.73], [1.42, 1.03, 3.18], wood, '');
      board(m, 'Pirat Minigolf', 0, 2.26, 2.81, 2.55, 0.44, wood);
    });
  });
}

function pirateFlag(m, x, y, z) {
  m.at([x - 0.45, y - 0.28, z], -0.15, () => {
    m.box([-0.46, -0.29, -0.01], [0.46, 0.29, 0.01], black, '');
    for (const yaw of [0, Math.PI]) m.at([0, 0, 0], yaw, () => m.at([0, 0, 0.021], 0, () => skull(m), [0.73, 0.73, 0.068]));
  });
}

function octopus(m) {
  m.oval([0, 0.667, 0], [0.325, 0.443, 0.344], blue, 12);
  for (const d of [-1, 1]) {
    m.oval([d * 0.136, 0.62, 0.305], [0.084, 0.097, 0.046], bone);
    m.oval([d * 0.136, 0.616, 0.354], [0.043, 0.058, 0.028], black);
  }
  for (let i = 0; i < 8; i++) m.at([0, 0, 0], i * Math.PI / 4, () => {
    const tip = 0.856 + 0.179 * Math.sin(i * 3);
    const path = [[0, 0.46, 0], [0.3, 0.32, 0], [0.54, 0.153, 0.03], [tip, 0.077, 0.084], [tip + 0.119, 0.173, 0.12], [tip + 0.107, 0.246, 0.116]];
    for (let j = 0; j < 5; j++) {
      const r = 0.127 - 0.022 * j;
      m.log(path[j], path[j + 1], r, blue);
      m.oval(path[j + 1], [r, r, r], blue, 6);
    }
  });
}

function cannon(m) {
  for (const d of [-1, 1]) {
    m.beam([d * 0.214, 0.217, -0.47], [d * 0.214, 0.305, 0.365], 0.127, 0.192, wood);
    for (const z of [-0.31, 0.29]) m.log([0.27 * d, 0.159, z], [0.36 * d, 0.159, z], 0.157, black);
  }
  m.log([0, 0.377, -0.35], [0, 0.64, 0.74], 0.145, black, 14);
  m.log([0, 0.61, 0.6], [0, 0.642, 0.75], 0.165, brass, 14);
  m.log([0, 0.636, 0.74], [0, 0.65, 0.756], 0.109, black, 14);
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3 - j; i++) m.oval([0.51, 0.079 + j * 0.137, (i + j / 2) * 0.151], [0.079, 0.079, 0.079], black);
}

function entrance(m) {
  // Gravel strip, protective grids and two clipped trees outside the gate.
  m.at([17.45, -0.043, -10.47], 2.105, () => {
    m.box([-1.9, -0.34, -4.7], [1.9, 0, 0.46], gravel);
    for (const d of [-1, 1]) m.at([d * 4.12, -0.09, 3.64], 0, () => {
      m.turned([[0.89, -0.26], [0.69, 0.34], [0, 0.34]], gravel);
      m.log([0, 0.14, 0], [0, 1.45, 0], 0.081, wood);
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        m.oval([Math.cos(a) * 0.34, 1.61 + 0.12 * Math.cos(i * 2.7), Math.sin(a) * 0.34], [0.44, 0.666, 0.403],
          { scan: 'plaster_rough', color: [0.032, 0.061 + 0.013 * (i % 3), 0.017] });
      }
    });
    for (const d of [-1, 1]) {
      for (let j = 0; j <= 4; j++) m.log([d * (2.14 + 1.97 * j), -0.46, 0], [d * (2.14 + 1.97 * j), 1.14, 0], 0.069, wood, 6);
      for (let j = 0; j < 6; j++) m.beam([d * 2.1, 0.11 + 0.18 * j, 0], [d * 10.1, 0.11 + 0.18 * j, 0], 0.064, 0.117, wood);
    }
    board(m, 'P', -3.4, 1.08, 0.36, 0.5, 0.56, wood);
    board(m, 'PIRAT MINIGOLF  ►', -7.3, 1.04, 0.32, 3.63, 0.48, wood);
  });
  for (const [x, z, turn] of [[4.8, -8, 0.38], [-9.1, 0, -0.8], [-2, 5, 0.67]]) m.at([x, 0, z], turn, () => {
    for (const x of [-1.4, 1.4]) m.log([x, -0.23, 0], [x, 2.03, 0], 0.054, wood);
    for (let i = -6; i <= 6; i++) m.tube([[i * 0.2, 0, 0], [i * 0.2, 2, 0]], 0.007, black, 4);
    for (let i = 0; i <= 10; i++) m.tube([[-1.4, i * 0.2, 0], [1.4, i * 0.2, 0]], 0.007, black, 4);
  });
}
