/**
 * Parked cars: a few simple bodies, drawn once and copied to every place in the paint they have there. The big car park behind the dike at
 * the ferry of Nordby is as full as on the aerial photo of GeoDanmark.
 */
import * as THREE from 'three/webgpu';
import { KIND, Model } from './kit.js';

export const CARPARK = { id: 'cars', model: 'cars', x: 182, z: -5672, range: 1100 };

const PAINT = {
  white: [0.66, 0.67, 0.67], silver: [0.4, 0.415, 0.43], grey: [0.13, 0.135, 0.14], slate: [0.04, 0.05, 0.06], black: [0.011, 0.011, 0.013], navy: [0.012, 0.022, 0.06], blue: [0.02, 0.11, 0.36],
  sky: [0.17, 0.27, 0.36], red: [0.36, 0.018, 0.015], maroon: [0.1, 0.012, 0.014], orange: [0.5, 0.13, 0.015], yellow: [0.58, 0.38, 0.035], beige: [0.34, 0.28, 0.19],
};

/** Middle (x, −z), height of the ground above the sea, body, paint. Bodies: h small car, e estate, u high car, v van, t trailer. */
const PARKED = `182.3 5723.2 2.75 e white | 192.5 5721.6 2.76 h black | 180.6 5712 2.76 h blue | 185.7 5710.9 2.74 e silver | 188.3 5710.2 2.76 e slate | 190.8 5709.8 2.78 e slate | 193.3 5709 2.86 h grey | 196.2 5708.4 2.81 e maroon
  176.4 5707.7 2.77 t white | 184.3 5706 2.71 e silver | 186.9 5705.2 2.74 e grey | 191.9 5702.9 2.79 v maroon | 205.9 5699.8 2.93 e white | 177.4 5695.5 2.75 h white | 180 5694.6 2.73 e black | 187.6 5692.6 2.76 e white
  195 5690.5 2.78 e grey | 199.7 5689 2.81 e black | 181 5689.1 2.72 h orange | 183.6 5688.3 2.74 e navy | 186.4 5686.9 2.78 v white | 191.4 5686.3 2.77 u black | 196.2 5684.3 2.84 h slate | 198.7 5684.2 2.82 h slate
  201.3 5683 2.87 h grey | 171.2 5679.4 2.86 u black | 174.4 5678.3 2.82 h maroon | 176.7 5678 2.80 v white | 170 5674.5 2.86 h white | 173.1 5673.6 2.83 e white | 175.5 5672.7 2.82 e white | 178 5672.4 2.83 e grey
  181 5672.1 2.81 h white | 182.9 5671 2.80 e maroon | 185.3 5669.8 2.79 h navy | 187 5675.4 2.81 v white | 187.9 5669 2.80 u red | 190.5 5668.4 2.81 v white | 191.9 5673.5 2.80 h white | 194.3 5673.2 2.82 e silver
  192.8 5667.1 2.85 h white | 198.3 5673.1 2.85 e black | 196.4 5667.2 2.87 e maroon | 168.5 5662.8 2.86 h white | 170.9 5662.4 2.80 u silver | 176.1 5660.1 2.82 h yellow | 181 5659 2.83 t beige | 183.5 5659 2.83 u grey
  186.1 5658 2.82 u silver | 188.5 5658.1 2.83 h black | 191.2 5656.7 2.89 h red | 193.6 5655.6 2.89 e grey | 167.3 5657.3 2.89 u white | 169.8 5656.7 2.85 h navy | 172 5655.6 2.82 e navy | 174.8 5655.2 2.83 h sky
  176.9 5654.5 2.81 u white | 179.8 5654 2.82 u white | 182.1 5653.2 2.84 u navy | 184.7 5652.4 2.82 u sky | 187.2 5651.6 2.85 u silver | 189.5 5650.8 2.85 e white | 192 5650 2.92 h silver | 164.8 5645.3 2.87 h black
  166.9 5639.7 2.81 h white | 169 5639 2.80 e white | 175.9 5643.3 2.82 u blue | 178 5642.6 2.82 u sky | 180.3 5641.8 2.88 e silver | 183 5641.8 2.77 e slate | 185.4 5641 2.82 e black | 174.1 5637.8 2.79 h navy
  176.3 5636.7 2.74 h silver | 178.6 5636.3 2.79 h red | 181.6 5635.8 2.76 e white | 183.9 5635.9 2.78 h black | 186.5 5634.7 2.87 h black | 162 5628.2 2.85 h yellow | 164.1 5627.7 2.84 e white | 167 5627.6 2.75 e navy
  169.3 5626.3 2.79 e silver | 171.6 5625.6 2.73 e silver | 174.1 5624.6 2.83 e silver | 176.7 5623.9 2.76 h white | 179.1 5623.8 2.81 h red`;
/** The rows are square to the road along the dike. */
const TURN = 1.349;

/**
 * Bodies along x (front at +x), standing on y = 0. `cabin`: share of the length from the front to the foot of the windscreen, its top, the end
 * of the roof, the foot of the rear window. `panels`: closed sides, windows only for the driver.
 */
const BODIES = {
  h: { length: 4.05, width: 1.74, height: 1.47, cabin: [0.235, 0.41, 0.83, 0.965], waist: 0.92, bonnet: 0.78, panels: false },
  e: { length: 4.65, width: 1.81, height: 1.47, cabin: [0.27, 0.42, 0.87, 0.97], waist: 0.92, bonnet: 0.76, panels: false },
  u: { length: 4.45, width: 1.85, height: 1.66, cabin: [0.25, 0.4, 0.86, 0.97], waist: 1.06, bonnet: 0.94, panels: false },
  v: { length: 5.0, width: 1.95, height: 1.96, cabin: [0.14, 0.28, 0.975, 0.99], waist: 1.12, bonnet: 0.98, panels: true },
};
const BODY = { color: [1, 1, 1], kind: KIND.gloss };
const GLASS = { color: [0, 0, 0], kind: KIND.glass };
const DARK = { color: [0.012, 0.012, 0.013] };
const TYRE = { color: [0.018, 0.018, 0.019] };
const RIM = { color: [0.34, 0.35, 0.37], kind: KIND.metal };
const LENS = { color: [0.62, 0.64, 0.66], kind: KIND.metal };
const TAIL = { color: [0.3, 0.008, 0.01] };
const PLATE = { color: [0.6, 0.6, 0.58] };

function wheel(m, x, z, r) {
  const side = Math.sign(z);
  const ring = (radius, out, from = 0, to = 2 * Math.PI, n = 14) => Array.from({ length: n }, (_, i) => {
    const a = from + ((to - from) * i) / (n - (to - from > 6.2 ? 0 : 1));
    return [x + Math.cos(a) * radius * side, r + Math.sin(a) * radius, z + out * side];
  });
  m.face(ring(r * 1.18, 0.004, -0.35, Math.PI + 0.35, 12), DARK); // the arch
  m.face(ring(r, 0.016), TYRE);
  m.face(ring(r * 0.68, 0.022), RIM);
  for (let i = 0; i < 5; i++) { // between the spokes
    const a = (i / 5) * 2 * Math.PI;
    const p = (b, q) => [x + Math.cos(b) * q * r * side, r + Math.sin(b) * q * r, z + 0.026 * side];
    m.face([p(a, 0.2), p(a - 0.36, 0.58), p(a + 0.36, 0.58)], DARK);
  }
  m.under(new THREE.Matrix4().makeTranslation(x, r, z - 0.1 * side + 0.016 * side).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)), () => m.turned([[r, -0.1], [r, 0.1]], TYRE, { sides: 14 }));
}

function trailer(m) {
  m.box([-1.15, 0.42, -0.66], [1.15, 0.95, 0.66], BODY, '');
  m.box([-1.1, 0.951, -0.61], [1.1, 0.96, 0.61], { color: [0.09, 0.095, 0.1] });
  m.beam([1.1, 0.45, 0], [2.1, 0.45, 0], 0.07, 0.07, RIM);
  for (const z of [-0.78, 0.78]) wheel(m, -0.1, z, 0.27);
}

function car(m, { length, width, height, cabin, waist, bonnet, panels }) {
  const W = width / 2;
  const X = (s) => length * (0.5 - s);
  const [screen, roof, back, tail] = cabin;
  const STATIONS = [ // share of the length, of half the width, underside, waist
    [0, 0.74, 0.3, bonnet - 0.24], [0.014, 0.86, 0.24, bonnet - 0.13], [0.06, 0.945, 0.2, bonnet - 0.03], [screen * 0.62, 0.985, 0.19, bonnet + 0.03], [screen, 1, 0.19, waist - 0.02],
    [0.55, 1, 0.19, waist + 0.01], [0.86, 0.995, 0.2, waist + 0.03], [0.955, 0.95, 0.24, waist + 0.02], [0.988, 0.89, 0.3, waist - 0.06], [1, 0.78, 0.36, waist - 0.2],
  ];
  const section = ([s, w, low, top]) => {
    const h = w * W;
    const half = [[h * 0.93, low], [h, low + (top - low) * 0.28], [h * 0.998, low + (top - low) * 0.68], [h * 0.955, top - 0.05], [h * 0.86, top], [0, top + 0.035]];
    return [...half.map(([z, y]) => [X(s), y, z]), ...half.slice(0, -1).reverse().map(([z, y]) => [X(s), y, -z])];
  };
  const grid = STATIONS.map(section);
  const n = grid[0].length;
  const sub = (a, b) => new THREE.Vector3(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const normal = (i, j) => sub(grid[Math.max(0, i - 1)][j], grid[Math.min(grid.length - 1, i + 1)][j]).cross(sub(grid[i][Math.min(n - 1, j + 1)], grid[i][Math.max(0, j - 1)])).normalize().toArray();
  for (let i = 0; i + 1 < grid.length; i++) {
    for (let j = 0; j + 1 < n; j++) {
      const q = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]];
      m.face(q.map(([a, b]) => grid[a][b]), BODY, { normals: q.map(([a, b]) => normal(a, b)), uv: q.map(([a, b]) => [grid[a][b][0], grid[a][b][1]]) });
    }
  }
  m.face([...grid[0]].reverse(), DARK);
  m.face(grid.at(-1), BODY);
  // cabin
  const foot = waist + 0.005;
  const [zf, zr] = [W * 0.86, W * 0.86 - (height - waist) * (panels ? 0.12 : 0.3)];
  const y1 = height - 0.05;
  const P = { a: [X(screen), foot, zf], b: [X(roof), y1, zr], c: [X(back), y1, zr], d: [X(tail), foot, zf] };
  const mirror = ([x, y, z]) => [x, y, -z];
  const lerp = (p, q, t) => p.map((v, k) => v + (q[k] - v) * t);
  const both = (ring, material) => m.face(ring, material).face(ring.map(mirror).reverse(), material);
  m.quad(P.a, mirror(P.a), mirror(P.b), P.b, GLASS);
  m.quad(mirror(P.d), P.d, P.c, mirror(P.c), panels ? BODY : GLASS);
  // side: glass up to the last pillar, paint behind it
  const last = panels ? 0.2 : 0.8;
  const [low, high] = [lerp(P.d, P.a, 1 - last), lerp(P.c, P.b, 1 - last)];
  both([low, P.a, P.b, high], GLASS);
  both([P.d, low, high, P.c], BODY);
  // pillars and frames in front of the glass
  const strip = (p, q, w, material) => both([[p[0] - w / 2, p[1], p[2] + 0.006], [p[0] + w / 2, p[1], p[2] + 0.006], [q[0] + w / 2, q[1], q[2] + 0.006], [q[0] - w / 2, q[1], q[2] + 0.006]], material);
  strip(P.a, P.b, 0.09, BODY);
  if (!panels) for (const t of [0.4, 0.72]) strip(lerp(P.a, P.d, t), lerp(P.b, P.c, t), 0.07, DARK);
  // roof, rounded towards the sides
  const r0 = [X(roof) - 0.02, height, 0];
  const r1 = [X(back) + 0.02, height, 0];
  const [up, out] = [[0, 1, 0], [0, 0.55, 0.83]];
  m.face([P.b, r0, r1, P.c], BODY, { normals: [out, up, up, out] });
  m.face([P.c, r1, r0, P.b].map(mirror), BODY, { normals: [out, up, up, out].map(mirror) });
  // wheels, lamps, plates, mirrors, seams of the doors
  const r = panels ? 0.34 : height > 1.6 ? 0.35 : 0.31;
  for (const s of [0.19, 0.8]) for (const z of [-W, W]) wheel(m, X(s), z, r);
  for (const z of [-1, 1]) {
    m.beam([X(0.008), bonnet - 0.2, z * W * 0.5], [X(0.05), bonnet - 0.13, z * W * 0.9], 0.06, 0.13, LENS);
    m.beam([X(0.992), waist - 0.13, z * W * 0.6], [X(0.965), waist - 0.11, z * W * 0.9], 0.06, 0.17, TAIL);
    m.box([X(screen + 0.035) - 0.07, waist + 0.02, Math.min(z * W * 0.98, z * W * 1.12)], [X(screen + 0.035) + 0.07, waist + 0.15, Math.max(z * W * 0.98, z * W * 1.12)], BODY, '');
    for (const s of panels ? [screen + 0.03, 0.36] : [screen + 0.05, screen + 0.05 + 0.25, 0.75]) m.beam([X(s), 0.3, z * (W + 0.001)], [X(s), waist - 0.06, z * W * 0.985], 0.012, 0.012, DARK);
    m.beam([X(0.26), 0.22, z * W * 0.985], [X(0.73), 0.22, z * W * 0.985], 0.05, 0.1, DARK);
  }
  m.beam([X(-0.002), 0.42, -0.26], [X(-0.002), 0.42, 0.26], 0.03, 0.11, PLATE);
  m.beam([X(1.002), waist - 0.32, -0.26], [X(1.002), waist - 0.32, 0.26], 0.03, 0.11, PLATE);
}

export function cars(m) {
  const drawn = {};
  const drop = (x, z) => (x * x + z * z) / (2 * 6371000);
  PARKED.split(/\s*\|\s*|\n/).forEach((entry, i) => {
    const [x, z, y, body, paint] = entry.trim().split(' ');
    if (!drawn[body]) {
      drawn[body] = new Model(m.layerOf);
      if (body === 't') trailer(drawn[body]);
      else car(drawn[body], BODIES[body]);
    }
    const about = (k) => ((Math.sin((i + 1) * k) * 43758.5453) % 1 + 1) % 1; // the same every time
    const turn = TURN + (about(12.9898) < 0.42 ? Math.PI : 0) + (about(78.233) - 0.5) * 0.05;
    m.at([Number(x) - CARPARK.x, Number(y) - drop(x, z) + drop(CARPARK.x, CARPARK.z), -Number(z) - CARPARK.z], turn, () => m.add(drawn[body], PAINT[paint]));
  });
}
