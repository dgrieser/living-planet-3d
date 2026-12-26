/**
 * The house at the quay of Nordby where the summer houses of Fanø are let out: a tall gable with a Greek key, a low wing with two gables
 * of glass, a spire behind it, and the terrace with its walls of concrete above the raised walk along the quay. After a photo, with the
 * footprint of GeoDanmark and the heights of the laser survey.
 *
 * Coordinates: x along the front to the north, z towards the quay, from the corner line of the front; y = height above the sea.
 * The ground below is cut away, see `LEVELS` in tools/earth-pipeline/steps/terrain.py; `forecourtAt` is what one stands on.
 */
import * as THREE from 'three/webgpu';
import { KIND } from './kit.js';

/** where the front begins, the turn of the model about y */
export const DANIBO = { x: 108.05, z: -5407.25, turn: 1.4469 };

/** places in the painted sheet (tools/earth-pipeline/steps/danibo_paint.py): x, y in pixels, metres wide and high, pixels per metre */
const SHEET_SIZE = [2048, 1024];
const REGIONS = {
  frieze: [0, 0, 10.85, 1, 180], gable: [0, 200, 4.9, 0.9, 250], bay: [1250, 200, 1.8, 0.7, 250], bay2: [1250, 390, 1.8, 0.6, 250],
  upper: [0, 560, 1.7, 2.3, 190], upper2: [340, 560, 1.7, 2.3, 190], lower: [680, 560, 1.7, 1.95, 190], lower2: [1020, 560, 1.7, 1.95, 190], hall: [1360, 560, 1.7, 2.1, 190],
};
/** @returns position in the sheet of the point (x, y), 0 … 1 from the lower left corner of a region */
const on = (name, x, y) => {
  const [px, py, w, h, k] = REGIONS[name];
  const pixels = (m) => Math.floor(m * k + 1e-6); // whole pixels, as the painter counts them
  return [(px + 0.5 + x * (pixels(w) - 1)) / SHEET_SIZE[0], (py + 0.5 + (1 - y) * (pixels(h) - 1)) / SHEET_SIZE[1]];
};

const CREAM = { scan: 'plaster_smooth', color: [0.88, 0.71, 0.405] };
const WHITE = { scan: 'plaster_smooth', color: [0.78, 0.775, 0.74] };
const FRAME = { color: [0.76, 0.765, 0.755] };
const TILES = { scan: 'roof_tiles', color: [0.5, 0.135, 0.042] };
const RIDGE = { scan: 'plaster_rough', color: [0.42, 0.115, 0.04] };
const ZINC = { color: [0.3, 0.33, 0.37], kind: KIND.metal };
const LEAD = { scan: 'bitumen', color: [0.13, 0.15, 0.18] };
const CHEEK = { color: [0.24, 0.31, 0.4] };
const PLINTH = { scan: 'plaster_rough', color: [0.09, 0.105, 0.14] };
const CONCRETE = { scan: 'concrete_panel', color: [0.4, 0.395, 0.375] };
const COPING = { scan: 'plaster_rough', color: [0.47, 0.465, 0.44] };
const GROUT = { scan: 'plaster_rough', color: [0.11, 0.1, 0.085] };
const TURF = { scan: 'plaster_rough', color: [0.075, 0.15, 0.028] };
const BARK = { scan: 'plaster_rough', color: [0.05, 0.037, 0.026] };
const STEEL = { color: [0.55, 0.56, 0.57], kind: KIND.metal };
const BLACK = { color: [0.02, 0.02, 0.022] };
const LAMP = { color: [0.9, 0.72, 0.45], kind: KIND.lamp };
const SIGN = { color: [0.8, 0, 0], kind: KIND.rail }; // red = the least roughness
const PLASTER = { color: [0.8, 0, 0], kind: KIND.sheet };

/** levels: street, raised walk, terrace */
const STREET = 2.3;
const WALK = 3.56;
const TERRACE = 4.47;
const DEEP = 2.2;

const room = (name) => ({ color: [0, 0, 1], kind: KIND.sheet, at: (x, y) => on(name, x, y) });
/** casements with two lights above them, cut out of photos of windows with three: number of the picture, left or right part */
const casement = (n) => {
  const [column, row, from] = [n % 2, (n >> 1) % 2, (n >> 2) % 2];
  return { scan: 'windows_three', kind: KIND.picture, color: [n % 3 ? 0 : 0.0016, 0.7, 0], at: (x, y) => [(column + 0.012 + (from + x * 2) * 0.3253) / 2, (row + 0.012 + (1 - y) * 0.965) / 2] };
};
let count = 0;
const cross = (x, y, w, h, more = {}) => ({ x, y, w, h, depth: 0.13, fill: casement([1, 4, 0, 5, 1, 0, 6, 4][count++ % 8]), frame: FRAME, frameWidth: 0.045, reveal: more.reveal, ...more });

/** An outline in x, y drawn out from z0 to z1 (z1 > z0). */
function prism(m, outline, z0, z1, material, top = material) {
  m.face(outline.map(([x, y]) => [x, y, z1]), material);
  m.face([...outline].reverse().map(([x, y]) => [x, y, z0]), material);
  outline.forEach(([x, y], i) => {
    const [a, b] = outline[(i + 1) % outline.length];
    m.quad([x, y, z1], [x, y, z0], [a, b, z0], [a, b, z1], a < x - 1e-6 ? top : material);
  });
}

/** Two planes from a ridge along z; eaves [x, y] on both sides. */
function saddle(m, [x, y], left, right, z0, z1, material, { ridge = RIDGE, thickness = 0.14 } = {}) {
  const along = (p, q) => m.slab([[p[0], p[1], z0], [p[0], p[1], z1], [q[0], q[1], z1], [q[0], q[1], z0]], material, thickness, ridge);
  along(left, [x, y]);
  along([x, y], right);
  if (ridge) m.tube([[x, y - 0.02, z0], [x, y - 0.02, z1]], 0.1, ridge, 6);
}

const gutter = (m, a, b) => m.tube([a, b], 0.065, ZINC, 6);

/** Dormer in the plane of a roof that rises towards −z by `pitch`: x, y of the sill, z of the face. */
function dormer(m, x, y, z, { w = 1.45, wall = 1.62, rise = 0.92, cheek = CHEEK, roof = LEAD, pitch = 1 } = {}) {
  const top = y + wall;
  const h = w / 2;
  m.at([x, 0, z], 0, () => {
    m.wall([[-h, y - 0.15], [h, y - 0.15], [h, top], [0, top + rise], [-h, top]], cheek,
      [{ x: 0, y: y + 0.12, w: w - 0.42, h: wall + 0.12, arch: 'gable', rise: 0.42, depth: 0.08, fill: room('upper'), frame: FRAME, frameWidth: 0.07, mullions: 1, transoms: 1, transomAt: wall - 0.42 }]);
    const back = (level) => -(level - y) / pitch - 0.3;
    for (const s of [-1, 1]) m.face([[s * h, y - 0.2, 0], [s * h, top, 0], [s * h, top, back(top)]], cheek, { flip: s > 0 });
    const over = 0.16;
    const slope = rise / h;
    saddle(m, [0, top + rise + 0.06], [-h - over, top - slope * over + 0.06], [h + over, top - slope * over + 0.06], back(top + rise), over, roof, { ridge: roof === TILES ? RIDGE : LEAD, thickness: 0.09 });
    for (const s of [-1, 1]) m.beam([s * (h + over), top - slope * over, over + 0.02], [0, top + rise + 0.02, over + 0.02], 0.04, 0.17, cheek);
  });
}

/** Tall house with the gable towards the quay. */
function main(m) {
  const [L, R, C] = [3.5, 14.35, 8.925];
  const [RIDGE_Y, PITCH, BACK] = [16.3, 1.02, -26.3];
  const roofAt = (x) => RIDGE_Y - Math.abs(x - C) * PITCH;
  const windows = [-2.25, 0, 2.25].flatMap((d) => [cross(C + d, 5.36, 1, 1.62), cross(C + d, 8.52, 1, 1.86)]);
  windows.push(...[-1.5, 1.5].map((d) => cross(C + d, 11.8, 0.97, 1.42)));
  const steps = [[R, 11.75], [R - 0.55, 11.75], [C + 0.5, 16.55], [C + 0.5, 17.1], [C - 0.5, 17.1], [C - 0.5, 16.55], [L + 0.55, 11.75], [L, 11.75]];
  m.wall([[L, DEEP], [R, DEEP], ...steps], CREAM, windows);
  // the gable stands above the roof: its top and its back
  steps.forEach(([x, y], i) => { const n = steps[i + 1]; if (n) m.quad([x, y, 0], [x, y, -0.36], [n[0], n[1], -0.36], [n[0], n[1], 0], WHITE); });
  m.face([[L, 9.6], [R, 9.6], ...steps].reverse().map(([x, y]) => [x, y, -0.36]), CREAM);
  for (const x of [L, R]) m.quad([x, 9.6, 0], [x, 9.6, -0.36], [x, 11.75, -0.36], [x, 11.75, 0], CREAM, { flip: x === L });
  // round window
  const disc = (r, z, paint, y = 15.05) => m.face(Array.from({ length: 24 }, (_, i) => [C + Math.cos((i / 12) * Math.PI) * r, y + Math.sin((i / 12) * Math.PI) * r, z]), paint);
  disc(0.33, 0.03, FRAME);
  disc(0.21, 0.035, { color: [0, 0, 0], kind: KIND.glass });
  for (const a of [0, Math.PI / 2]) m.beam([C - Math.cos(a) * 0.21, 15.05 - Math.sin(a) * 0.21, 0.04], [C + Math.cos(a) * 0.21, 15.05 + Math.sin(a) * 0.21, 0.04], 0.03, 0.02, FRAME);
  // frieze between two mouldings, lintels, sills
  m.quad([L, 7.44, 0.05], [R, 7.44, 0.05], [R, 8.4, 0.05], [L, 8.4, 0.05], PLASTER, { uv: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => on('frieze', x, y)) });
  m.box([L - 0.03, 8.4, 0], [R + 0.03, 8.49, 0.14], WHITE, 'z');
  m.box([L - 0.02, 7.36, 0], [R + 0.02, 7.44, 0.1], WHITE, 'z');
  for (const d of [-2.25, 0, 2.25]) {
    const x = C + d;
    m.quad([x - 0.56, 7, 0.035], [x + 0.56, 7, 0.035], [x + 0.68, 7.36, 0.035], [x - 0.68, 7.36, 0.035], WHITE);
    m.quad([x - 0.56, 7, 0], [x + 0.56, 7, 0], [x + 0.56, 7, 0.035], [x - 0.56, 7, 0.035], WHITE);
    m.box([x - 0.09, 6.98, 0], [x + 0.09, 7.36, 0.06], WHITE, 'z');
  }
  m.box([L + 2, 5.13, 0], [R, 5.22, 0.09], WHITE, 'z');
  for (const d of [-1.5, 1.5]) m.box([C + d - 0.9, 11.62, 0], [C + d + 0.9, 11.71, 0.1], WHITE, 'z');
  const sign = (name, x, y, w, h, z) => m.quad([x, y, z], [x + w, y, z], [x + w, y + h, z], [x, y + h, z], SIGN, { uv: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => on(name, a, b)) });
  sign('gable', C - 2.45, 10.52, 4.9, 0.9, 0.012);
  m.box([L - 0.02, DEEP, 0], [R + 0.02, TERRACE + 0.12, 0.03], PLINTH, 'z');
  // side walls and the back
  const eave = roofAt(R) + 0.06;
  m.at([R, 0, 0], Math.PI / 2, () => m.wall([[0, DEEP], [-BACK, DEEP], [-BACK, eave], [0, eave]], CREAM,
    [2.4, 6.7, 11, 15.3, 19.6, 23.9].flatMap((x) => [cross(x, 5.36, 1, 1.62), cross(x, 8.2, 1, 1.7)])));
  m.at([L, 0, 0], -Math.PI / 2, () => m.wall([[BACK, 4], [0, 4], [0, eave], [BACK, eave]], CREAM, [-23.5, -19.5].flatMap((x) => [cross(x, 5.36, 1, 1.62), cross(x, 8.2, 1, 1.7)])));
  m.at([0, 0, BACK], Math.PI, () => m.wall([[-R, 3.4], [-L, 3.4], [-L, eave], [-C, RIDGE_Y - 0.05], [-R, eave]], CREAM, [6.4, 11.4].flatMap((x) => [cross(-x, 5.36, 1, 1.62), cross(-x, 8.2, 1, 1.7)])));
  // roof
  const out = 0.36;
  saddle(m, [C, RIDGE_Y], [L - out, roofAt(L - out)], [R + out, roofAt(R + out)], BACK - 0.15, -0.36, TILES);
  for (const x of [L - out - 0.05, R + out + 0.05]) gutter(m, [x, roofAt(R + out) - 0.06, BACK], [x, roofAt(R + out) - 0.06, -0.36]);
  m.tube([[R + 0.1, roofAt(R + out) - 0.1, -0.6], [R + 0.1, 3, -0.6]], 0.05, ZINC, 6);
  const small = { w: 1.35, wall: 0.95, rise: 0.62, cheek: WHITE, roof: TILES, pitch: PITCH };
  // the kit builds dormers for a roof that falls towards +z: seen from the north and from the south
  m.at([R - 1.35, 0, 0], Math.PI / 2, () => { for (const z of [-3.4, -7.3, -11.1, -15, -18.9]) dormer(m, -z, roofAt(R - 1.35), 0, small); });
  m.at([L + 1.25, 0, 0], -Math.PI / 2, () => { for (const z of [-3.6, -11.7, -17]) dormer(m, z, roofAt(L + 1.25), 0, small); });
  for (const z of [-8.3, -17]) {
    m.box([C - 0.42, RIDGE_Y - 0.7, z - 0.36], [C + 0.42, 17.35, z + 0.36], CREAM);
    m.box([C - 0.5, 17.35, z - 0.44], [C + 0.5, 17.47, z + 0.44], WHITE, '');
    m.box([C - 0.28, 17.47, z - 0.2], [C + 0.28, 17.6, z + 0.2], BLACK);
  }
}

/** Low wing with the entrance, its dormers, the wing behind it and the spire in the corner of the yard. */
function wing(m) {
  const [L, R, FRONT, REAR] = [-12.95, 3.5, -0.35, -7.4];
  const [RIDGE_Y, C, PITCH] = [10.95, -3.87, 0.985];
  const eave = RIDGE_Y - (FRONT - C) * PITCH;
  const arched = (x) => cross(x, 5.03, 0.92, 1.5, { arch: 'segment', depth: 0.1 });
  m.at([0, 0, FRONT], 0, () => {
    m.wall([[L, 3.3], [R, 3.3], [R, eave], [L, eave]], CREAM, [arched(-11.6), arched(-9.95), arched(-2.6), arched(-1.12), arched(0.3),
      { x: 2.16, y: 4.62, w: 1.62, h: 2.06, arch: 'segment', depth: 0.22, fill: room('hall'), frame: FRAME, frameWidth: 0.1, mullions: 1, transoms: 1, sill: COPING }]);
    // white bands around door and windows are part of the plaster; two lamps beside the door
    for (const x of [1.03, 3.27]) {
      m.beam([x, 6.32, 0], [x, 6.32, 0.16], 0.05, 0.05, ZINC);
      m.at([x, 6.26, 0.2], 0, () => m.turned([[0, -0.1], [0.085, -0.06], [0.1, 0.02], [0.05, 0.09], [0, 0.1]], LAMP, { sides: 8, smooth: true }));
      m.lamp([x, 6.2, 0.35], 0.05, [1, 0.72, 0.42]);
    }
    m.box([-3.9, 3.3, 0], [R, TERRACE + 0.1, 0.03], PLINTH, 'z');
  });
  // roofs: this one falls towards the quay, turn the saddle by a quarter
  const out = 0.4;
  const low = RIDGE_Y - (FRONT + out - C) * PITCH;
  m.at([0, 0, 0], Math.PI / 2, () => saddle(m, [-C, RIDGE_Y], [-FRONT - out, low], [-C * 2 + FRONT + out, low], L - 0.2, R + 0.02, TILES));
  gutter(m, [L - 0.2, low - 0.08, FRONT + out + 0.05], [-8.67, low - 0.08, FRONT + out + 0.05]);
  gutter(m, [-3.93, low - 0.08, FRONT + out + 0.05], [R, low - 0.08, FRONT + out + 0.05]);
  for (const x of [-3.72, 3.32]) m.tube([[x, low - 0.1, FRONT + out], [x, low - 0.35, FRONT + 0.07], [x, 4.4, FRONT + 0.07]], 0.045, ZINC, 6);
  m.at([L, 0, 0], -Math.PI / 2, () => m.wall([[REAR, 3.3], [FRONT, 3.3], [FRONT, eave], [C, RIDGE_Y - 0.05], [REAR, eave]], CREAM, [cross(-2.2, 5.1, 0.95, 1.4), cross(-5.2, 5.1, 0.95, 1.4), cross(-3.8, 7.9, 0.95, 1.35)]));
  m.at([0, 0, REAR], Math.PI, () => m.wall([[-R, 4], [4.7, 4], [4.7, eave], [-R, eave]], CREAM, [cross(-0.4, 5.1, 0.95, 1.4), cross(2.6, 5.1, 0.95, 1.4)]));
  for (const x of [-1.15, -11.7]) dormer(m, x, 7.5, -0.42, { pitch: PITCH });
  m.at([0, 0, 2 * C], Math.PI, () => { for (const x of [0.2, 3]) dormer(m, x, 8.3, 0.42 - 0.9, { pitch: PITCH, cheek: WHITE, wall: 1.05, rise: 0.4, roof: LEAD }); });

  // the wing behind it, to the west
  const [W, E, X, TOP, END] = [-12.75, -4.75, -8.75, 10.7, -17.1];
  const side = TOP - 4 * 0.9;
  saddle(m, [X, TOP], [W - 0.4, TOP - 4.4 * 0.9], [E + 0.4, TOP - 4.4 * 0.9], END - 0.2, -4.1, TILES);
  m.at([E, 0, 0], Math.PI / 2, () => m.wall([[-REAR, 4], [-END, 4], [-END, side], [-REAR, side]], CREAM, [cross(9.6, 5.1, 0.95, 1.4), cross(12, 5.1, 0.95, 1.4), cross(14.6, 5.1, 0.95, 1.4)]));
  m.at([W, 0, 0], -Math.PI / 2, () => m.wall([[END, 4], [REAR, 4], [REAR, side], [END, side]], CREAM));
  m.at([X, 0, END], Math.PI, () => m.wall([[-4, 4], [4, 4], [4, side], [0, TOP - 0.05], [-4, side]], CREAM, [cross(-1.6, 5.1, 0.95, 1.4), cross(1.6, 5.1, 0.95, 1.4), cross(0, 7.9, 0.95, 1.35)]));
  m.box([-14.25, 4, -14.2], [W, 6.8, -7.9], CREAM);
  m.box([-14.35, 6.8, -14.3], [W, 6.9, -7.8], ZINC, '');
  m.box([0.7, 4, -16.4], [3.5, 7.9, -9.3], CREAM);
  m.slab([[0.5, 7.9, -9.2], [3.6, 8.35, -9.2], [3.6, 8.35, -16.5], [0.5, 7.9, -16.5]], ZINC, 0.1);
  m.at([3.1, 0, -7.3], Math.PI / 8, () => {
    m.turned([[1.28, 4], [1.28, 10.75]], CREAM, { sides: 8, smooth: false });
    m.turned([[1.38, 10.75], [1.38, 11]], WHITE, { sides: 8, smooth: false });
    m.turned([[1.56, 10.98], [1.5, 11.08], [0.05, 15.2]], ZINC, { sides: 8, smooth: false });
    // seams: on the edges and in the middle of every side
    for (let i = 0; i < 16; i++) {
      const [a, r] = [(i / 16) * Math.PI * 2, i % 2 ? 1.51 * Math.cos(Math.PI / 8) : 1.51];
      m.tube([[Math.sin(a) * r, 11.09, Math.cos(a) * r], [0, 15.24, 0]], 0.022, ZINC, 4);
    }
    m.tube([[0, 15.1, 0], [0, 15.45, 0]], 0.025, ZINC, 5);
    m.turned([[0, 15.42], [0.1, 15.47], [0.13, 15.55], [0.1, 15.63], [0, 15.68]], ZINC, { sides: 10, smooth: true });
  });
}

/** Two gables of glass that stand out from the wing. */
function bays(m) {
  const [L, M, R, FRONT] = [-8.65, -6.3, -3.95, 2];
  const [TOP, SLOPE] = [10.68, 1.148];
  const under = (x, c) => TOP - 0.1 - Math.abs(x - c) * SLOPE;
  const pane = (x, name, upper) => (upper
    ? { x, y: 7.62, w: 1.72, h: 2.24, arch: 'gable', rise: 0.96, depth: 0.09, fill: room(name), frame: FRAME, frameWidth: 0.06, mullions: 1, transoms: 1 }
    : { x, y: 4.76, w: 1.7, h: 1.94, depth: 0.09, fill: room(name), frame: FRAME, frameWidth: 0.06, mullions: 1, transoms: 1 });
  const [A, B] = [(L + M) / 2, (M + R) / 2];
  m.at([0, 0, FRONT], 0, () => {
    m.wall([[L, 3.3], [R, 3.3], [R, under(R, B)], [B, under(B, B)], [M, under(M, B)], [A, under(A, A)], [L, under(L, A)]], CREAM,
      [pane(A, 'lower'), pane(B, 'lower2'), pane(A, 'upper', true), pane(B, 'upper2', true)]);
    const sign = (name, x, y, w, h) => m.quad([x, y, 0.012], [x + w, y, 0.012], [x + w, y + h, 0.012], [x, y + h, 0.012], SIGN, { uv: [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, b]) => on(name, a, b)) });
    sign('bay', A - 0.93, 6.84, 1.8, 0.7);
    sign('bay2', B - 0.88, 6.85, 1.8, 0.6);
    m.box([L - 0.02, 3.3, 0], [R + 0.02, TERRACE + 0.13, 0.03], PLINTH, 'z');
    m.tube([[M, 9.15, 0.2], [M, 8.9, 0.07], [M, 4.5, 0.07]], 0.045, ZINC, 6);
    // broad white boards along the gables
    for (const [c, from, to] of [[A, L - 0.35, M], [B, M, R + 0.35]]) {
      const y = (x) => TOP + 0.03 - Math.abs(x - c) * SLOPE;
      for (const x of [from, to]) {
        const points = [[x, y(x) - 0.38], [c, y(c) - 0.42], [c, y(c)], [x, y(x)]];
        prism(m, x < c ? points : [points[1], points[0], points[3], points[2]], 0.24, 0.31, FRAME);
      }
    }
  });
  const narrow = (z) => [{ x: z, y: 4.86, w: 0.8, h: 1.82, depth: 0.09, fill: room('lower'), frame: FRAME, frameWidth: 0.055, transoms: 1 }, { x: z, y: 7.6, w: 0.62, h: 1.3, depth: 0.09, fill: room('upper'), frame: FRAME, frameWidth: 0.055 }];
  for (const [x, turn, s, c] of [[R, Math.PI / 2, -1, B], [L, -Math.PI / 2, 1, A]]) {
    const ends = [s * -0.35, s * FRONT].sort((a, b) => a - b);
    m.at([x, 0, 0], turn, () => {
      m.wall([[ends[0], 3.3], [ends[1], 3.3], [ends[1], under(x, c)], [ends[0], under(x, c)]], CREAM, narrow(s * 1.05));
      m.box([ends[0], 3.3, 0], [ends[1], TERRACE + 0.13, 0.03], PLINTH, 'z');
    });
  }
  const roof = (c, from, to) => saddle(m, [c, TOP], [from, TOP - (c - from) * SLOPE], [to, TOP - (to - c) * SLOPE], -3.6, FRONT + 0.24, TILES, { thickness: 0.1 });
  roof(A, L - 0.35, M);
  roof(B, M, R + 0.35);
  m.box([M - 0.09, 9.27, -1.9], [M + 0.09, 9.36, FRONT + 0.24], ZINC, '');
  for (const x of [L - 0.38, R + 0.38]) gutter(m, [x, 8.86, -0.2], [x, 8.86, FRONT + 0.22]);
}

/** Edge of the raised walk above the street, from south to north */
const EDGE = [[-12.9, 7.95], [-10.3, 7.93], [-1, 7.6], [8.2, 7.18]];
const edgeAt = (x) => { const i = Math.max(1, EDGE.findIndex((p) => p[0] >= x)); const [a, b] = [EDGE[i - 1], EDGE[i]]; return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]); };

/** the steps to the street: where they begin, depth of a tread */
const TOP = 5.2;
const TREAD = 0.32;

function railing(m, points, { heights = [0.55, 0.95], every = 1.25 } = {}) {
  const up = ([x, y, z], h) => [x, y + h, z];
  for (const h of heights) m.tube(points.map((p) => up(p, h)), 0.022, STEEL, 6);
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, b] = [points[k], points[k + 1]];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / every));
    for (let i = k ? 1 : 0; i <= n; i++) { const p = a.map((v, j) => v + ((b[j] - v) * i) / n); m.tube([p, up(p, heights.at(-1))], 0.022, STEEL, 6); }
  }
}

/** Terrace, steps, walls and the paved walk in front. */
function forecourt(m) {
  const [S, OUT, IN] = [-12.9, 4.07, 3.85]; // south end; outer and inner face of the wall
  // lawn of plastic, a strip of pebbles around the bays, the landing at the door
  const flat = (x0, x1, z0, z1, y, material, uv) => m.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], material, uv ? { uv: [[x0, z1], [x1, z1], [x1, z0], [x0, z0]].map(([x, z]) => [x * uv, -z * uv]) } : {});
  for (const [x0, x1, z0] of [[S, -8.6, -0.35], [-8.6, -4, 2], [-4, -0.7, -0.35]]) flat(x0, x1, z0, IN, TERRACE, TURF);
  const PEBBLES = { scan: 'stone_wall', color: [0.36, 0.34, 0.3] };
  flat(-9, -3.6, 2, 2.4, TERRACE + 0.015, PEBBLES, 4);
  for (const x of [-9, -3.95]) flat(x, x + 0.35, -0.3, 2, TERRACE + 0.015, PEBBLES, 4);
  m.box([-0.7, 3.3, -0.35], [4.1, TERRACE, IN], COPING);
  m.box([0.9, TERRACE, -0.35], [3.4, TERRACE + 0.07, 1.05], COPING);
  // walls: in front of the lawn, below the gable, around the bed of shrubs
  m.box([S, 3.1, IN], [4.1, TERRACE + 0.1, OUT], CONCRETE);
  m.box([4.1, 3.1, 0], [8.45, TERRACE, 1.55], COPING, 'yz');
  m.box([5.9, 3.1, 1.55], [8.5, TERRACE + 0.1, 1.75], CONCRETE);
  m.box([4.1, 3.1, 1.55], [5.9, TERRACE + 0.1, 1.75], CONCRETE);
  const BED = [[8.42, 1.65], [10.9, 4.75], [12.4, 4.75], [12.4, -0.1]];
  for (let i = 0; i + 1 < BED.length; i++) {
    const [a, b] = [BED[i], BED[i + 1]];
    const foot = i > 1 ? 2 : 3.1;
    const middle = (foot + TERRACE + 0.12) / 2;
    m.beam([a[0], middle, a[1]], [b[0], middle, b[1]], 0.24, TERRACE + 0.12 - foot, CONCRETE);
  }
  m.face([[8.4, TERRACE - 0.04, 0], [8.42, TERRACE - 0.04, 1.65], [10.9, TERRACE - 0.04, 4.75], [12.4, TERRACE - 0.04, 4.75], [12.4, TERRACE - 0.04, 0]], BARK);
  // round lamps in the walls
  for (const [x, y, z] of [[6.7, 4.2, 1.75], [7.9, 4.2, 1.75], [-11, 4.2, OUT], [-7.4, 4.2, OUT], [-3.6, 4.2, OUT]]) {
    m.at([x, y, z], 0, () => m.under(new THREE.Matrix4().makeRotationX(Math.PI / 2), () => m.turned([[0.12, 0], [0.12, 0.05], [0.09, 0.08], [0, 0.09]], ZINC, { sides: 12, smooth: true })));
  }
  // steps down to the walk
  const [N, FROM, RUN] = [6, 4.1, 0.31];
  for (let i = 0; i < N - 1; i++) m.box([FROM + i * RUN, 3.2, 1.75], [FROM + (i + 1) * RUN, TERRACE - ((i + 1) * (TERRACE - WALK)) / N, IN], COPING, 'yx');
  prism(m, [[FROM, 3.1], [FROM + 1.75, 3.1], [FROM + 1.75, WALK + 0.22], [FROM, TERRACE + 0.1]], IN, OUT, CONCRETE);
  railing(m, [[-0.7, TERRACE + 0.1, 3.96], [4.1, TERRACE + 0.1, 3.96], [5.8, WALK + 0.25, 3.96]]);
  railing(m, [[3.9, TERRACE, 1.85], [5.75, WALK + 0.02, 1.85]]);
  // slabs of the walk, each a little different, on a bed of grout
  const front = (x) => (x < 5.9 ? OUT : x < 8.42 ? 1.76 : x < 10.9 ? 1.8 + (x - 8.42) * 1.25 : 4.87);
  const back = (x) => (x < 8.2 ? edgeAt(x) - 0.1 : TOP);
  const SIDE = 0.5;
  for (const [a, b] of [[S, -10.3], [-10.3, -1], [-1, 5.9], [5.9, 8.2], [8.2, 8.42], [8.42, 10.9], [10.9, 12.3]]) {
    const near = [a + 1e-3, b - 1e-3].map(front);
    const far = [a + 1e-3, b - 1e-3].map(back);
    m.quad([a, WALK - 0.02, far[0]], [b, WALK - 0.02, far[1]], [b, WALK - 0.02, near[1]], [a, WALK - 0.02, near[0]], GROUT);
  }
  for (let i = Math.ceil(S / SIDE); i * SIDE < 12.3; i++) {
    const x = i * SIDE;
    const end = Math.min(x + SIDE, 12.3) - 0.006;
    for (let k = 3; k * SIDE < 8; k++) {
      const z = k * SIDE;
      const near = Math.max(z, front(end));
      const far = Math.min(z + SIDE, back(x + SIDE / 2));
      if (far - near < 0.08) continue;
      const h = Math.abs(Math.sin(i * 127.1 + k * 311.7) * 43758.5453) % 1;
      const tone = 0.86 + h * 0.26;
      const y = WALK + ((h * 7) % 1) * 0.006;
      m.quad([x + 0.006, y, far - 0.006], [end, y, far - 0.006], [end, y, near + 0.006], [x + 0.006, y, near + 0.006], { scan: 'plaster_rough', color: [0.335 * tone, 0.305 * tone, 0.255 * tone] });
    }
  }
  // the wall above the street, with a low parapet, and its ends
  for (let i = 0; i + 1 < EDGE.length; i++) {
    const [a, b] = [EDGE[i], EDGE[i + 1]];
    m.beam([a[0], 2.85, a[1]], [b[0], 2.85, b[1]], 0.24, 1.9, CONCRETE);
    m.beam([a[0], 3.84, a[1]], [b[0], 3.84, b[1]], 0.34, 0.08, COPING);
  }
  m.box([S - 0.2, 1.9, OUT], [S, WALK + 0.24, EDGE[0][1]], CONCRETE);
  m.box([S - 0.2, 3, -0.35], [S, TERRACE + 0.1, OUT], CONCRETE);
  // broad steps down to the street
  const STEPS = 8;
  const rise = (WALK - STREET) / STEPS;
  for (let i = 0; i < STEPS - 1; i++) m.box([8.2, STREET - 0.3, TOP + i * TREAD], [12.3, WALK - (i + 1) * rise, TOP + (i + 1) * TREAD], COPING, 'yz');
  m.quad([8.2, WALK - rise, TOP], [12.3, WALK - rise, TOP], [12.3, WALK, TOP], [8.2, WALK, TOP], COPING);
  const foot = TOP + (STEPS - 1) * TREAD;
  for (const x of [8.2, 12.42]) m.at([x, 0, 0], Math.PI / 2, () => prism(m, [[-foot - 0.1, 2], [-TOP + 0.1, 2], [-TOP + 0.1, WALK + 0.24], [-foot - 0.1, STREET + 0.24]], -0.12, 0.12, CONCRETE));
  for (const x of [8.2, 12.42]) railing(m, [[x, WALK + 0.24, TOP], [x, STREET + 0.24, foot]]);
  // tubs beside the steps
  for (const [x, z, y] of TUBS) m.at([x, y, z], 0, () => m.turned([[0.2, 0], [0.33, 0.32], [0.36, 0.5], [0.32, 0.56], [0.3, 0.5], [0, 0.48]], { color: [0.012, 0.02, 0.075] }, { sides: 16, smooth: true }));
}

/** Height above the sea of the forecourt at x, z of the area frame; −Infinity beside it. */
export function forecourtAt(x, z) {
  const [dx, dz] = [x - DANIBO.x, z - DANIBO.z];
  if (Math.abs(dx) > 30 || Math.abs(dz) > 30) return -Infinity;
  const [s, c] = [Math.sin(DANIBO.turn), Math.cos(DANIBO.turn)];
  const u = dx * c - dz * s;
  const v = dx * s + dz * c;
  if (v < -0.4 || u < -12.9 || u > 12.4) return -Infinity;
  if (u > 8.2 && v > TOP) return v < TOP + 8 * TREAD ? WALK - Math.ceil((v - TOP) / TREAD) * ((WALK - STREET) / 8) : -Infinity;
  if (v > (u > 8.2 ? TOP : edgeAt(Math.max(u, -12.8)) + 0.12)) return -Infinity;
  const inBed = u > 8.42 && v < 1.65 + Math.min(u - 8.42, 2.48) * 1.25;
  if (inBed || v < (u < 4.1 ? 4.07 : 1.75)) return TERRACE;
  return u < 5.9 && u > 4.1 && v < 4.07 ? TERRACE - Math.ceil((u - 4.1) / 0.31) * ((TERRACE - WALK) / 6) : WALK;
}

/** big blue tubs with shrubs (the shrubs: `BY_HAND` in tools/earth-pipeline/steps/trees.py) */
const TUBS = [[-4.6, 4.6, WALK], [1.6, 4.6, WALK], [7.3, 2.3, WALK]];

export function danibo(m) {
  count = 0;
  main(m);
  wing(m);
  bays(m);
  forecourt(m);
}
