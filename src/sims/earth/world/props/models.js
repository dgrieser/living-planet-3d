/**
 * The models of the street furniture. `model(kind, variant, size, seed, detail)` returns a template (shape.js); templates are cached per
 * rounded size and style. Model space: metres, foot at y = 0, front towards −z. `detail` 1 = up close, 0 = from a distance.
 */
import { M, Shape } from './shape.js';
import { SIGN } from './signs.js';

const GREY = [122, 126, 128];
const ZINC = [150, 154, 156];
const DARK = [38, 41, 43];
const WHITE = [232, 232, 226];
const OAK = [140, 112, 82];
const OLD_WOOD = [128, 120, 108];
const GREEN = [40, 74, 52];
const CONCRETE = [168, 164, 156];

const { sin, cos, PI, max, min, round, hypot } = Math;
const circle = (r, n, cx = 0, cy = 0, from = 0) => Array.from({ length: n }, (_, i) => [cx + r * cos(from + (i / n) * PI * 2), cy + r * sin(from + (i / n) * PI * 2)]);

// --- lamps ----------------------------------------------------------------------------------------------------------------------

/** Height and forward reach of the light source of a lamp. */
export function lampHead(variant, h) {
  if (variant === 'arm') return { y: h - 0.06, forward: 1.35 };
  if (variant === 'wall') return { y: h - 0.2, forward: 0.55 };
  if (variant === 'floodlight') return { y: h - 0.4, forward: 0.4 };
  return { y: h - 0.16, forward: 0 };
}

function streetLamp(s, variant, h, style, d, danish) {
  const n = d ? 14 : 6;
  if (variant === 'arm') {
    s.use(M.steel, ZINC).lathe(0, 0, [[0.085, -0.3], [0.085, 1.1], [0.062, 1.16], [0.045, h * 0.8]], n);
    if (d) s.use(M.paint, GREY).box(0, 0.55, -0.083, 0.09, 0.32, 0.012, 0.003);
    const top = h * 0.8;
    s.use(M.steel, ZINC).tube([[0, top, 0], [0, h - 0.55, -0.02], [0, h - 0.22, -0.16], [0, h - 0.08, -0.46], [0, h, -0.95]], [0.045, 0.042, 0.038, 0.034, 0.03], d ? 8 : 5);
    const from = s.count;
    s.use(M.paint, [92, 97, 100]).box(0, h - 0.03, -1.32, 0.3, 0.075, 0.78, d ? 0.025 : 0);
    s.use(M.lamp, [255, 244, 226]).quad([-0.12, h - 0.034, -1.66], [0.12, h - 0.034, -1.66], [0.12, h - 0.034, -1.06], [-0.12, h - 0.034, -1.06]);
    return s.tilt(from, 0.07, h, -0.95);
  }
  if (variant === 'wall') {
    s.use(M.iron, DARK).box(0, h - 0.62, -0.02, 0.09, 0.4, 0.03, 0.006);
    s.tube([[0, h - 0.34, -0.02], [0, h - 0.28, -0.3], [0, h + 0.02, -0.46], [0, h + 0.08, -0.55]], 0.014, d ? 7 : 4);
    if (d) s.tube([[0, h - 0.56, -0.03], [0, h - 0.46, -0.24], [0, h - 0.28, -0.3]], 0.009, 5);
    return lantern(s, h - 0.44, -0.55, 0.5, d);
  }
  if (variant === 'lantern') {
    s.use(M.iron, danish ? [30, 44, 38] : DARK);
    s.lathe(0, 0, [[0.14, -0.2], [0.14, 0.12], [0.115, 0.16], [0.11, 0.55], [0.075, 0.62], [0.06, 0.7], [0.052, h * 0.55], [0.062, h * 0.55 + 0.02], [0.062, h * 0.55 + 0.06], [0.04, h * 0.55 + 0.09],
      [0.034, h - 0.58], [0.075, h - 0.5], [0.05, h - 0.47]], n);
    if (d) s.tube([[-0.26, h - 0.82, 0], [0.26, h - 0.82, 0]], 0.012, 6);
    return lantern(s, h - 0.48, 0, 0.52, d);
  }
  if (variant === 'floodlight') {
    s.use(M.steel, ZINC).lathe(0, 0, [[0.28, -0.5], [0.24, h * 0.3], [0.1, h]], n);
    s.use(M.steel, GREY).box(0, h - 0.35, 0, 2.6, 0.1, 0.1);
    for (const x of [-1.05, -0.35, 0.35, 1.05]) {
      const from = s.count;
      s.use(M.paint, DARK).box(x, h - 0.7, -0.2, 0.52, 0.46, 0.2, d ? 0.03 : 0);
      s.use(M.lamp, [250, 250, 245]).quad([x + 0.22, h - 0.66, -0.302], [x - 0.22, h - 0.66, -0.302], [x - 0.22, h - 0.28, -0.302], [x + 0.22, h - 0.28, -0.302]);
      s.tilt(from, -0.6, h - 0.4, -0.1);
    }
    return s;
  }
  // post top: the mushroom lamp of the housing estates, a slim light column, or a Danish shade
  const pole = danish ? [66, 78, 74] : style === 1 ? [70, 73, 76] : [104, 110, 108];
  s.use(M.paint, pole).lathe(0, 0, [[0.06, -0.3], [0.06, 0.95], [0.042, 1.0], [0.036, h - 0.3]], n);
  if (d) s.use(M.paint, pole.map((c) => c * 0.8)).box(0, 0.45, -0.058, 0.07, 0.3, 0.012, 0.003);
  if (danish) {
    s.use(M.paint, [58, 70, 66]).lathe(0, 0, [[0.036, h - 0.34], [0.05, h - 0.3], [0.05, h - 0.24]], n);
    if (d) for (const a of [0.4, 2.5, 4.6]) s.tube([[0.045 * cos(a), h - 0.28, 0.045 * sin(a)], [0.2 * cos(a), h - 0.2, 0.2 * sin(a)], [0.24 * cos(a), h - 0.03, 0.24 * sin(a)]], 0.007, 4);
    s.use(M.lamp, [255, 238, 210]).lathe(0, 0, [[0.06, h - 0.24], [0.1, h - 0.18], [0.1, h - 0.07], [0.06, h - 0.04]], n);
    s.use(M.paint, [58, 70, 66]).lathe(0, 0, [[0.27, h - 0.075], [0.275, h - 0.06], [0.19, h + 0.01], [0.05, h + 0.04], [0, h + 0.045]], d ? 24 : 8);
    return s.use(M.paint, WHITE).lathe(0, 0, [[0.05, h - 0.045], [0.18, h - 0.045], [0.27, h - 0.075]], d ? 24 : 8);
  }
  if (style === 1) {
    s.use(M.lamp, [255, 246, 232]).lathe(0, 0, [[0.05, h - 0.3], [0.05, h - 0.1]], n, { sharp: true });
    s.use(M.paint, pole).lathe(0, 0, [[0.038, h - 0.34], [0.062, h - 0.33], [0.062, h - 0.3]], n, { sharp: true });
    s.lathe(0, 0, [[0.062, h - 0.1], [0.24, h - 0.075], [0.24, h - 0.05], [0.05, h - 0.02], [0, h - 0.02]], d ? 24 : 8, { sharp: true });
    return s;
  }
  s.use(M.lamp, [255, 243, 222]).lathe(0, 0, [[0.07, h - 0.34], [0.115, h - 0.27], [0.125, h - 0.14], [0.11, h - 0.06]], n);
  s.use(M.paint, [84, 90, 92]).lathe(0, 0, [[0.036, h - 0.42], [0.08, h - 0.36], [0.08, h - 0.33]], n);
  s.lathe(0, 0, [[0.11, h - 0.085], [0.235, h - 0.11], [0.25, h - 0.085], [0.2, h + 0.0], [0.09, h + 0.05], [0, h + 0.06]], d ? 22 : 8);
  return s;
}

/** Six-sided lantern hanging or standing at height y. */
function lantern(s, y, z, h, d) {
  const n = d ? 6 : 4;
  s.use(M.iron, DARK).lathe(0, z, [[0, y - 0.03], [0.07, y - 0.02], [0.085, y + 0.02]], n, { sharp: true });
  s.use(M.lamp, [255, 226, 176]).lathe(0, z, [[0.085, y + 0.02], [0.15, y + h * 0.58]], n, { sharp: true });
  s.use(M.iron, DARK).lathe(0, z, [[0.15, y + h * 0.58], [0.185, y + h * 0.58], [0.19, y + h * 0.62], [0.09, y + h * 0.8], [0.08, y + h * 0.9], [0.03, y + h * 0.96], [0.012, y + h * 1.06], [0, y + h * 1.08]], n, { sharp: true });
  if (d) for (let i = 0; i < 6; i++) { const a = (i / 6) * PI * 2; s.bar([0.087 * cos(a), y + 0.02, z + 0.087 * sin(a)], [0.153 * cos(a), y + h * 0.58, z + 0.153 * sin(a)], 0.012); }
  return s;
}

// --- signs and signals -----------------------------------------------------------------------------------------------------------

/** Plate with a face of the sign atlas: `cell` = [u0, v0, u1, v1] (v downwards), `outline` in metres around its middle. */
function face(s, outline, cell, y, z = -0.045) {
  const xs = outline.map((p) => p[0]);
  const ys = outline.map((p) => p[1]);
  const [x0, x1, y0, y1] = [min(...xs), max(...xs), min(...ys), max(...ys)];
  s.use(M.sign, [255, 255, 255]);
  // seen from the front (−z) x runs to the left
  return s.plate(outline.map(([a, b]) => [a, b + y]), z, 0.004, { kind: M.steel, rgb: [128, 131, 132] }, (a, b) => {
    const u = (x1 - a) / (x1 - x0);
    const v = 1 - (b - y - y0) / (y1 - y0);
    return [cell[0] + u * (cell[2] - cell[0]), cell[1] + v * (cell[3] - cell[1])];
  });
}
const panel = (w, h, r = 0) => (r ? [[w / 2 - r, -h / 2], [w / 2, -h / 2 + r], [w / 2, h / 2 - r], [w / 2 - r, h / 2], [r - w / 2, h / 2], [-w / 2, h / 2 - r], [-w / 2, r - h / 2], [r - w / 2, -h / 2]]
  : [[w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2]]);
const pole = (s, h, x = 0, r = 0.03) => s.use(M.steel, ZINC).post(x, -0.2, 0, r, r, h + 0.2, 8);

function trafficSign(s, variant, d, danish, slot) {
  const round12 = d ? 28 : 10;
  if (variant === 'street_name') {
    pole(s, 2.75);
    face(s, panel(0.78, 0.15), slot(0), 2.62, -0.04);
    const from = s.count;
    face(s, panel(0.78, 0.15), slot(1), 2.44, -0.04);
    return s.turn(from, PI / 2);
  }
  if (variant === 'town') {
    const w = danish ? 1.25 : 1.0;
    const h = danish ? 0.75 : 0.66;
    pole(s, 2.55, -w * 0.32);
    pole(s, 2.55, w * 0.32);
    face(s, panel(w, h, 0.03), slot(0), 2.2);
    return s;
  }
  if (variant === 'guidepost') {
    s.use(M.wood, danish ? OLD_WOOD : [205, 205, 198]).box(0, -0.2, 0, 0.1, 2.6, 0.1, 0.012);
    for (const [y, a] of [[2.12, 0.4], [1.9, 3.3], [1.68, 1.9]]) {
      const from = s.count;
      s.use(M.paint, danish ? [150, 40, 34] : [236, 234, 226]).plate([[0.62, -0.08], [0.72, 0], [0.62, 0.08], [0.05, 0.08], [0.05, -0.08]].map(([x, v]) => [x, v + y]), -0.06, 0.018, { kind: M.paint, rgb: [205, 203, 196] });
      s.turn(from, a);
    }
    return s;
  }
  if (variant === 'level_crossing') {
    pole(s, 2.7);
    for (const a of [0.62, -0.62]) {
      const from = s.count;
      face(s, panel(1.2, 0.17), SIGN.cross, 0);
      const c = cos(a);
      const q = sin(a);
      s.map(from, (x, y, z) => [x * c - y * q, x * q + y * c + 2.45, z - (a > 0 ? 0.006 : 0)], (x, y, z) => [x * c - y * q, x * q + y * c, z]);
    }
    return s;
  }
  if (variant === 'canal_notice') {
    pole(s, 2.2);
    return face(s, panel(0.7, 0.5), slot(0), 1.95);
  }
  if (variant === 'bus_stop') {
    pole(s, 2.75);
    if (danish) face(s, panel(0.42, 0.42, 0.04), SIGN.busDk, 2.5);
    else face(s, circle(0.24, round12), SIGN.bus, 2.5);
    s.use(M.sign, [255, 255, 255]);
    face(s, panel(0.44, 0.13), slot(0), 2.15);
    s.use(M.paint, [236, 236, 232]).plate(panel(0.32, 0.46).map(([x, y]) => [x, y + 1.35]), -0.05, 0.02, { kind: M.paint, rgb: [150, 154, 156] });
    return s;
  }
  pole(s, variant === 'zone_30' ? 2.7 : 2.62);
  const y = 2.3;
  if (variant === 'give_way') return face(s, [[0, -0.42], [0.45, 0.36], [-0.45, 0.36]], SIGN.giveWay, y);
  if (variant === 'stop') return face(s, circle(0.4, 8, 0, 0, PI / 8), SIGN.stop, y);
  if (variant === 'priority_road') return face(s, [[0, -0.42], [0.42, 0], [0, 0.42], [-0.42, 0]], SIGN.priority, y);
  if (variant === 'zone_30') return face(s, panel(0.6, 0.6, 0.04), danish ? SIGN.zoneDk : SIGN.zone, y);
  if (variant === 'speed_limit') return face(s, circle(0.3, round12), slot(0), y);
  if (variant === 'crossing') return face(s, panel(0.6, 0.6, 0.04), SIGN.crossing, y);
  if (variant === 'no_cars') return face(s, circle(0.3, round12), SIGN.noCars, y);
  return face(s, panel(0.5, 0.5), SIGN.crossing, y);
}

function trafficLight(s, variant, d) {
  const n = d ? 14 : 6;
  if (variant === 'level_crossing') {
    s.use(M.steel, ZINC).post(0, -0.2, 0, 0.05, 0.045, 2.6, 8);
    s.use(M.paint, [24, 25, 26]).plate(circle(0.32, n, 0, 2.05), -0.07, 0.02, { kind: M.paint, rgb: [24, 25, 26] });
    for (const y of [1.93, 2.17]) s.use(M.signal, [52, 16, 14]).plate(circle(0.09, n, 0, y), -0.09, 0.02);
    return s;
  }
  const small = variant === 'pedestrian';
  const h = small ? 2.35 : 3.05;
  s.use(M.paint, [92, 98, 92]).post(0, -0.2, 0, 0.055, 0.05, h + 0.1, 10);
  const lights = small ? [[200, 34, 26], [20, 46, 34]] : [[210, 32, 24], [54, 44, 16], [18, 46, 34]];
  const step = small ? 0.23 : 0.3;
  const r = small ? 0.09 : 0.105;
  s.use(M.paint, [28, 30, 30]).box(0, h - step * lights.length, -0.13, r * 2.7, step * lights.length + 0.03, 0.16, d ? 0.02 : 0);
  lights.forEach((c, i) => {
    const y = h - step * (i + 0.5) + 0.01;
    s.use(M.signal, c).plate(circle(r, n, 0, y), -0.215, 0.012);
    if (d) s.use(M.paint, [24, 25, 26]).lathe(0, 0, [[r * 1.08, -0.2], [r * 1.04, 0]], 10, { from: PI * 0.02, sweep: PI * 0.96 });
    if (d) {
      const k = 22;
      s.map(s.count - k, (a, b, c2) => [a, y + c2, b - 0.21], (a, b, c2) => [a, c2, b]);
    }
  });
  if (small || !d) return s;
  return s.use(M.paint, [214, 170, 24]).box(0, 1.0, -0.09, 0.11, 0.2, 0.08, 0.015);
}

// --- things to use ------------------------------------------------------------------------------------------------------------------

function bench(s, variant, style, d) {
  const wood = style ? OAK : [118, 84, 58];
  const b = d ? 0.008 : 0;
  const w = 1.8;
  for (const x of [-0.68, 0.68]) {
    if (style) s.use(M.iron, DARK).bar([x, 0, -0.22], [x, 0.43, -0.24], 0.045).bar([x, 0, 0.2], [x, 0.43, 0.14], 0.045).bar([x, 0.42, -0.25], [x, 0.42, 0.2], 0.04);
    else s.use(M.concrete, CONCRETE).box(x, -0.05, -0.02, 0.1, 0.46, 0.42, d ? 0.02 : 0);
  }
  const slats = d ? 5 : 1;
  for (let i = 0; i < slats; i++) s.use(M.wood, wood).box(0, 0.43, d ? -0.21 + i * 0.098 : -0.01, w, 0.038, d ? 0.082 : 0.47, b);
  if (variant === 'backrest') {
    const from = s.count;
    for (const x of [-0.68, 0.68]) s.use(style ? M.iron : M.steel, style ? DARK : GREY).bar([x, 0.4, 0.24], [x, 0.86, 0.24], 0.04);
    for (let i = 0; i < (d ? 3 : 1); i++) s.use(M.wood, wood).box(0, 0.54 + i * 0.115, 0.205, w, d ? 0.09 : 0.32, 0.034, b);
    s.tilt(from, 0.2, 0.42, 0.22);
  }
  return s;
}

function bin(s, variant, style, d) {
  if (variant === 'recycling_container') {
    const c = [[52, 98, 60], [226, 228, 224], [104, 66, 40]][style % 3];
    s.use(M.plastic, c).lathe(0, 0, [[0.62, 0.05], [0.72, 0.3], [0.74, 0.8], [0.66, 1.3], [0.42, 1.62], [0, 1.72]], d ? 20 : 8);
    if (d) for (const a of [0.2, PI + 0.2]) s.use(M.plastic, DARK).lathe(0.66 * cos(a) * 0.9, 0.66 * sin(a) * 0.9, [[0.13, 1.12], [0.13, 1.26], [0, 1.27]], 12);
    return s.use(M.sign, [255, 255, 255]);
  }
  const c = [[58, 66, 62], [92, 96, 98], GREEN][style % 3];
  s.use(M.steel, ZINC).post(0, -0.1, 0.24, 0.03, 0.03, 1.2, 8);
  s.use(M.paint, c).lathe(0, 0, [[0.17, 0.32], [0.19, 0.34], [0.21, 0.86], [0.225, 0.88]], d ? 18 : 7);
  s.use(M.iron, [22, 22, 22]).lathe(0, 0, [[0.2, 0.8], [0, 0.8]], d ? 18 : 7);
  s.use(M.paint, c).lathe(0, 0, [[0.23, 1.02], [0.225, 1.06], [0.12, 1.12], [0, 1.13]], d ? 18 : 7);
  if (d) for (const a of [0.6, 2.5, 4.7]) s.bar([0.21 * cos(a), 0.86, 0.21 * sin(a)], [0.215 * cos(a), 1.04, 0.215 * sin(a)], 0.014);
  return s;
}

function busShelter(s, variant, d, danish) {
  if (variant === 'hut') {
    const wall = danish ? [120, 52, 40] : [150, 116, 82];
    const kind = danish ? M.brick : M.boards;
    s.use(M.concrete, CONCRETE).box(0, -0.1, 0, 3.3, 0.16, 1.9);
    s.use(kind, wall).box(0, 0.05, 0.8, 3.1, 2.15, 0.12);
    for (const x of [-1.5, 1.5]) s.box(x, 0.05, 0.05, 0.12, 2.15, 1.5);
    s.box(-1.1, 0.05, -0.68, 0.8, 2.15, 0.1).box(1.1, 0.05, -0.68, 0.8, 2.15, 0.1);
    s.use(M.wood, OAK).box(0, 0.48, 0.55, 2.7, 0.05, 0.36, 0.01);
    const roof = danish ? [120, 58, 44] : [82, 72, 66];
    s.use(M.paint, roof);
    const y = 2.2;
    s.quad([-1.8, y, -1.05], [-1.8, y + 0.62, 0.05], [1.8, y + 0.62, 0.05], [1.8, y, -1.05]);
    s.quad([1.8, y, 1.15], [1.8, y + 0.62, 0.05], [-1.8, y + 0.62, 0.05], [-1.8, y, 1.15]);
    s.use(M.wood, OAK).box(0, y - 0.05, -1.03, 3.6, 0.1, 0.05).box(0, y - 0.05, 1.12, 3.6, 0.1, 0.05);
    for (const x of [-1.55, 1.55]) {
      const i = s.count;
      const k = x > 0 ? 1 : -1;
      for (const p of [[x, y - 0.02, -0.95], [x, y + 0.56, 0.05], [x, y - 0.02, 0.95]]) s.vertex(...p, k, 0, 0, p[2], p[1]);
      s.index.push(...(k > 0 ? [i, i + 1, i + 2] : [i, i + 2, i + 1]));
    }
    return s;
  }
  const frame = [72, 78, 82];
  const w = 4.0;
  const e = d ? 0.012 : 0;
  s.use(M.paint, frame);
  for (const x of [-w / 2, -w / 6, w / 6, w / 2]) s.box(x, -0.1, 0.62, 0.07, 2.42, 0.07, e);
  for (const x of [-w / 2, w / 2]) s.box(x, -0.1, -0.62, 0.07, 2.42, 0.07, e);
  s.box(0, 2.3, -0.02, w + 0.3, 0.1, 1.62, d ? 0.03 : 0);
  s.use(M.glass, [150, 170, 168]);
  for (const x of [-w / 3, 0, w / 3]) s.box(x, 0.25, 0.62, w / 3 - 0.1, 1.95, 0.012);
  for (const x of [-w / 2, w / 2]) s.box(x, 0.25, 0, 0.012, 1.95, 1.12);
  s.use(M.wood, OAK).box(-0.4, 0.44, 0.34, 2.2, 0.045, 0.34, e);
  s.use(M.steel, GREY);
  for (const x of [-1.3, 0.5]) s.box(x, 0, 0.4, 0.05, 0.44, 0.05);
  return s.use(M.paint, [226, 226, 220]).box(1.35, 0.95, 0.575, 0.8, 0.95, 0.03, e);
}

function bollard(s, variant, style, d) {
  const n = d ? 16 : 7;
  if (variant === 'mooring') {
    s.use(M.iron, [26, 27, 28]).box(0, -0.02, 0, 0.62, 0.06, 0.4, 0.01);
    return s.lathe(0, 0, [[0.16, 0.03], [0.13, 0.08], [0.12, 0.34], [0.2, 0.4], [0.21, 0.46], [0.12, 0.52], [0, 0.53]], n);
  }
  if (variant === 'block') return s.use(M.rock, [150, 144, 132]).box(0, -0.1, 0, 0.62, 0.55, 0.5, d ? 0.05 : 0);
  if (style === 0) {
    s.use(M.steel, [196, 200, 202]).lathe(0, 0, [[0.045, -0.2], [0.045, 0.94], [0.035, 0.97], [0, 0.98]], n);
    return s.use(M.paint, [188, 34, 28]).lathe(0, 0, [[0.0462, 0.72], [0.0462, 0.84]], n, { sharp: true });
  }
  return s.use(M.iron, DARK).lathe(0, 0, [[0.085, -0.2], [0.085, 0.1], [0.06, 0.14], [0.05, 0.76], [0.07, 0.79], [0.07, 0.83], [0.045, 0.86], [0.06, 0.92], [0.05, 0.98], [0, 1.0]], n);
}

function postBox(s, d) {
  s.use(M.steel, GREY).box(0, -0.2, 0.05, 0.09, 1.0, 0.09, 0.01);
  s.use(M.paint, [250, 196, 0]).box(0, 0.72, 0, 0.5, 0.74, 0.38, d ? 0.03 : 0);
  s.use(M.paint, [20, 20, 20]).box(0, 1.28, -0.193, 0.34, 0.035, 0.012);
  return s.use(M.paint, [240, 240, 236]).box(0, 0.98, -0.193, 0.24, 0.2, 0.008);
}

function infoBoard(s, variant, d) {
  const e = d ? 0.015 : 0;
  if (variant === 'tactile_model') {
    s.use(M.rock, [142, 136, 126]).box(0, -0.1, 0, 0.95, 0.95, 0.95, 0.03);
    s.use(M.iron, [74, 58, 34]).box(0, 0.85, 0, 0.86, 0.05, 0.86, 0.015);
    let k = 7;
    const r = () => { k = (k * 16807) % 2147483647; return k / 2147483647; };
    if (d) for (let i = 0; i < 26; i++) s.box((r() - 0.5) * 0.7, 0.9, (r() - 0.5) * 0.7, 0.05 + r() * 0.05, 0.02 + r() * 0.035, 0.04 + r() * 0.05);
    return s.box(0.05, 0.9, 0.02, 0.1, 0.05, 0.05).box(-0.02, 0.9, 0.02, 0.035, 0.12, 0.035);
  }
  s.use(M.wood, OAK);
  for (const x of [-0.75, 0.75]) s.box(x, -0.2, 0, 0.1, 2.3, 0.1, e);
  s.box(0, 0.75, 0, 1.4, 0.07, 0.07, e).box(0, 1.85, 0, 1.4, 0.07, 0.07, e);
  face(s, panel(1.36, 1.02), SIGN.map, 1.33, -0.02);
  s.use(M.boards, [96, 78, 62]);
  s.quad([-1.0, 2.05, -0.36], [-1.0, 2.32, 0.02], [1.0, 2.32, 0.02], [1.0, 2.05, -0.36]);
  s.quad([1.0, 2.05, 0.4], [1.0, 2.32, 0.02], [-1.0, 2.32, 0.02], [-1.0, 2.05, 0.4]);
  s.quad([1.0, 2.04, -0.36], [1.0, 2.31, 0.02], [-1.0, 2.31, 0.02], [-1.0, 2.04, -0.36]);
  return s.quad([-1.0, 2.04, 0.4], [-1.0, 2.31, 0.02], [1.0, 2.31, 0.02], [1.0, 2.04, 0.4]);
}

function flagpole(s, h, d) {
  s.use(M.concrete, CONCRETE).lathe(0, 0, [[0.2, -0.1], [0.2, 0.04], [0, 0.05]], d ? 14 : 6);
  s.use(M.paint, WHITE).lathe(0, 0, [[0.058, 0], [0.05, h * 0.5], [0.024, h - 0.08]], d ? 12 : 5);
  s.use(M.steel, [214, 172, 74]).lathe(0, 0, [[0.0, h - 0.09], [0.06, h - 0.05], [0.062, h], [0.035, h + 0.05], [0, h + 0.06]], d ? 12 : 5);
  if (!d) return s;
  return s.use(M.plastic, [210, 210, 200]).bar([0.07, 1.1, 0], [0.032, h - 0.15, 0], 0.007).use(M.steel, GREY).box(0.075, 1.02, 0, 0.03, 0.16, 0.02);
}

function gate(s, variant, w, d) {
  const e = d ? 0.01 : 0;
  if (variant === 'lift_gate' || variant === 'level_crossing') {
    const c = variant === 'lift_gate' ? [208, 60, 40] : [200, 30, 26];
    s.use(M.paint, variant === 'lift_gate' ? [90, 96, 98] : [176, 178, 176]).box(-w / 2, -0.1, 0, 0.22, 1.15, 0.22, e * 2);
    const n = max(3, round(w / 0.55));
    for (let i = 0; i < n; i++) s.use(M.paint, i % 2 ? WHITE : c).box(-w / 2 + (w * (i + 0.5)) / n, 0.94, -0.14, w / n, 0.09, 0.05);
    return variant === 'lift_gate' ? s.use(M.paint, [90, 96, 98]).box(w / 2, -0.1, -0.14, 0.08, 1.04, 0.08) : s;
  }
  if (variant === 'cycle_barrier') {
    for (const [x, z] of [[-w * 0.2, -0.7], [w * 0.2, 0.7]]) {
      s.use(M.paint, [196, 36, 30]).tube([[x - 0.5, -0.1, z], [x - 0.5, 0.85, z], [x - 0.42, 0.95, z], [x + 0.42, 0.95, z], [x + 0.5, 0.85, z], [x + 0.5, -0.1, z]], 0.03, d ? 8 : 4);
      s.use(M.paint, WHITE).tube([[x - 0.48, 0.55, z], [x + 0.48, 0.55, z]], 0.028, d ? 8 : 4);
    }
    return s;
  }
  for (const x of [-w / 2, w / 2]) s.use(M.wood, OLD_WOOD).box(x, -0.3, 0, 0.17, 1.65, 0.17, e * 2);
  s.use(M.steel, ZINC);
  for (const y of [0.22, 0.42, 0.62, 0.84, 1.1]) s.tube([[-w / 2 + 0.12, y, -0.05], [w / 2 - 0.12, y, -0.05]], 0.021, d ? 6 : 3);
  for (const x of [-w / 2 + 0.12, 0, w / 2 - 0.12]) s.tube([[x, 0.2, -0.05], [x, 1.12, -0.05]], 0.021, d ? 6 : 3);
  return s;
}

function cabinet(s, variant, style, d) {
  if (variant === 'charging_post') {
    s.use(M.paint, [226, 230, 230]).box(0, -0.05, 0, 0.42, 1.55, 0.26, d ? 0.03 : 0);
    s.use(M.glass, [18, 22, 26]).box(0, 1.15, -0.135, 0.22, 0.16, 0.01);
    return s.use(M.paint, [40, 130, 74]).box(0, 0.9, -0.133, 0.42, 0.05, 0.01);
  }
  const w = [0.8, 1.25, 1.6][style % 3];
  s.use(M.concrete, [140, 136, 130]).box(0, -0.1, 0, w, 0.18, 0.34);
  s.use(M.plastic, [148, 154, 146]).box(0, 0.08, 0, w, 1.06, 0.36, d ? 0.018 : 0);
  s.use(M.plastic, [138, 144, 136]).box(0, 1.14, 0, w + 0.05, 0.05, 0.42, d ? 0.015 : 0);
  if (d) s.use(M.plastic, [96, 100, 94]).box(0, 0.12, -0.182, 0.012, 0.98, 0.006).box(0.08, 0.62, -0.184, 0.03, 0.12, 0.014);
  return s;
}

function tableSet(s, variant, style, d) {
  const n = d ? 20 : 8;
  s.use(M.steel, [70, 72, 74]).post(0, 0, 0, 0.03, 0.03, 0.7, 6).lathe(0, 0, [[0.24, 0], [0.24, 0.02], [0.03, 0.04]], n);
  s.use(style ? M.wood : M.paint, style ? OAK : [206, 206, 200]).lathe(0, 0, [[0, 0.71], [0.4, 0.71], [0.41, 0.725], [0.4, 0.74], [0, 0.74]], n);
  const seat = [[52, 54, 56], [150, 112, 74], [176, 170, 156]][style % 3];
  for (let i = 0; i < 4; i++) {
    const from = s.count;
    s.use(M.plastic, seat).box(0, 0.43, 0.62, 0.44, 0.03, 0.42, d ? 0.012 : 0);
    s.box(0, 0.47, 0.84, 0.42, 0.4, 0.025, d ? 0.01 : 0);
    s.use(M.steel, [80, 82, 84]);
    if (d) for (const [x, z] of [[-0.2, 0.44], [0.2, 0.44], [-0.2, 0.82], [0.2, 0.82]]) s.bar([x * 1.08, 0, z], [x, 0.44, z], 0.02);
    s.turn(from, i * (PI / 2) + 0.3);
  }
  if (variant !== 'parasol') return s;
  const c = [[222, 214, 192], [150, 34, 32], [52, 92, 70]][style % 3];
  s.use(M.wood, OAK).post(0, 0.7, 0, 0.022, 0.02, 1.85, 6);
  s.use(M.fabric, c).lathe(0, 0, [[1.42, 2.02], [1.44, 2.18], [0.75, 2.45], [0.06, 2.66], [0, 2.7]], 8, { sharp: true });
  return s;
}

function picnicTable(s, d) {
  const b = d ? 0.008 : 0;
  const k = d ? 5 : 1;
  for (let i = 0; i < k; i++) s.use(M.wood, OLD_WOOD).box(0, 0.72, d ? -0.3 + i * 0.15 : 0, 1.8, 0.04, d ? 0.13 : 0.75, b);
  for (const z of [-0.72, 0.72]) for (let i = 0; i < (d ? 2 : 1); i++) s.box(0, 0.44, z + (d ? (i - 0.5) * 0.14 : 0), 1.8, 0.04, d ? 0.13 : 0.28, b);
  for (const x of [-0.62, 0.62]) {
    s.bar([x, 0, -0.62], [x, 0.72, -0.22], 0.075).bar([x, 0, 0.62], [x, 0.72, 0.22], 0.075);
    s.bar([x, 0.41, -0.8], [x, 0.41, 0.8], 0.08);
  }
  return s;
}

function bicycleStand(s, length, d) {
  const n = max(2, round(length / 0.9));
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n - 0.5) * length;
    s.use(M.steel, ZINC).tube([[x, -0.1, -0.35], [x, 0.68, -0.35], [x, 0.8, -0.23], [x, 0.8, 0.23], [x, 0.68, 0.35], [x, -0.1, 0.35]], 0.024, d ? 8 : 4);
  }
  return s;
}

// --- stones and monuments ----------------------------------------------------------------------------------------------------------

/** Rounded stone: a sphere pushed in and out by a few waves. */
function boulder(s, style, d, r = 0.5) {
  const n = d ? 14 : 7;
  const m = d ? 9 : 5;
  const from = s.count;
  s.use(M.rock, [[150, 142, 130], [126, 120, 114], [160, 140, 122]][style % 3]);
  s.lathe(0, 0, Array.from({ length: m + 1 }, (_, i) => { const a = (i / m) * PI - PI / 2; return [max(0, cos(a)) * r, sin(a) * r]; }), n);
  const wave = (x, y, z) => 1 + 0.16 * sin(x * 5.1 / r * 0.5 + style * 2.1) * cos(z * 4.3 / r * 0.5 + style) + 0.12 * sin(y * 6.1 / r * 0.5 + x * 3 / r * 0.5 + style * 4);
  return s.map(from, (x, y, z) => { const k = wave(x, y, z); return [x * k * 1.12, y * k * 0.74 + r * 0.42, z * k * 0.95]; });
}

function gravestone(s, variant, style, d) {
  const c = [[62, 62, 64], [120, 116, 112], [96, 66, 58], [168, 160, 146]][style % 4];
  const e = d ? 0.02 : 0;
  s.use(M.rock, [146, 142, 134]);
  if (variant === 'cross') return s.use(M.rock, c).box(0, -0.05, 0, 0.42, 0.2, 0.24, e).box(0, 0.14, 0, 0.13, 0.9, 0.1, e).box(0, 0.66, 0, 0.5, 0.13, 0.1, e);
  if (variant === 'low') return s.use(M.rock, c).box(0, -0.05, 0, 0.55, 0.9, 0.5, e).tilt(0, 0.35, 0, 0);
  const w = variant === 'wide' ? 1.15 : 0.58;
  s.box(0, -0.06, 0, w + 0.16, 0.18, 0.32, e);
  s.use(M.rock, c).box(0, 0.12, 0.02, w, 0.86, 0.15, e * 1.5);
  if (d) {
    s.use(M.concrete, [150, 146, 138]).box(0, -0.04, -1.0, w + 0.3, 0.1, 0.06).box(-(w + 0.3) / 2, -0.04, -0.55, 0.06, 0.1, 0.95).box((w + 0.3) / 2, -0.04, -0.55, 0.06, 0.1, 0.95);
    s.use(M.iron, [92, 70, 40]).box(w * 0.3, 0.06, -0.24, 0.12, 0.24, 0.12, 0.02);
  }
  return s;
}

function statue(s, variant, style, d) {
  const n = d ? 14 : 6;
  const e = d ? 0.03 : 0;
  const stone = [150, 142, 128];
  s.use(M.rock, stone);
  if (variant === 'war_memorial') return s.box(0, -0.1, 0, 1.5, 0.3, 1.5, e).box(0, 0.2, 0, 1.05, 0.22, 1.05, e).lathe(0, 0, [[0.52, 0.42], [0.4, 0.9]], 4, { sharp: true, from: PI / 4 }).lathe(0, 0, [[0.34, 0.9], [0.22, 0.98]], 4, { sharp: true, from: PI / 4 }).lathe(0, 0, [[0.22, 0.98], [0, 1.0]], 4, { sharp: true, from: PI / 4 });
  if (variant === 'pillory') return s.lathe(0, 0, [[0.3, -0.1], [0.3, 0.12], [0.13, 0.16], [0.12, 0.9], [0.17, 0.94], [0.15, 1.0], [0, 1.02]], n);
  if (variant === 'cross') return s.box(0, -0.05, 0, 0.42, 0.14, 0.3, e).box(0, 0.09, 0, 0.1, 0.91, 0.08, e / 2).box(0, 0.62, 0, 0.42, 0.1, 0.08, e / 2);
  if (variant === 'milestone') return s.box(0, -0.1, 0, 0.5, 0.86, 0.32, e).lathe(0, 0, [[0.25, 0.76], [0.17, 0.94], [0, 1]], n, { squash: 0.64 });
  if (variant === 'stone') { boulder(s, style, d, 0.62); return s.use(M.iron, [84, 64, 38]).box(0, 0.42, -0.62, 0.36, 0.22, 0.03); }
  if (variant === 'cannon') {
    s.use(M.wood, [84, 68, 54]).box(0, 0.16, 0.1, 0.36, 0.2, 0.9, 0.02);
    const from = s.count;
    s.use(M.iron, [30, 31, 32]).lathe(0, 0, [[0.05, -0.7], [0.13, -0.68], [0.13, -0.5], [0.1, 0.55], [0.12, 0.6], [0.1, 0.7], [0.05, 0.7], [0.05, 0.5]], n);
    s.map(from, (x, y, z) => [x, 0.46 - z, -y], (x, y, z) => [x, -z, -y]);
    for (const z of [-0.2, 0.42]) for (const x of [-0.24, 0.24]) { const f = s.count; s.use(M.wood, [70, 58, 48]).lathe(0, 0, [[0, -0.04], [0.16, -0.04], [0.16, 0.04], [0, 0.04]], n, { sharp: true }); s.map(f, (a, b, c) => [x + b, 0.16 + c, z + a], (a, b, c) => [b, c, a]); }
    return s;
  }
  if (variant === 'anchor') {
    const from = s.count;
    s.use(M.iron, [28, 30, 32]).tube([[0, 0.1, 0], [0, 0.92, 0]], 0.035, 8).tube([[-0.32, 0.8, 0], [0.32, 0.8, 0]], 0.028, 8);
    s.tube([[-0.42, 0.36, 0], [-0.3, 0.18, 0], [0, 0.08, 0], [0.3, 0.18, 0], [0.42, 0.36, 0]], [0.012, 0.035, 0.045, 0.035, 0.012], 8);
    s.tube(circle(0.07, 10).concat([[0.07, 0]]).map(([x, y]) => [x, y + 0.98, 0]), 0.012, 5);
    s.tilt(from, 0.12);
    return s.use(M.rock, stone).box(0, -0.1, 0, 0.7, 0.2, 0.4, e);
  }
  // a bronze figure on a plinth, kept simple and slender
  s.box(0, -0.1, 0, 0.44, 0.42, 0.44, e);
  s.use(M.iron, [72, 78, 62]).lathe(0, 0, [[0.09, 0.32], [0.13, 0.36], [0.1, 0.5], [0.075, 0.62], [0.1, 0.7], [0.115, 0.8], [0.05, 0.86], [0.035, 0.885], [0.052, 0.93], [0.045, 0.975], [0, 1.0]], n, { squash: 0.72 });
  if (d) s.tube([[-0.1, 0.8, 0], [-0.15, 0.68, -0.03], [-0.06, 0.6, -0.1]], [0.03, 0.026, 0.018], 7).tube([[0.1, 0.8, 0], [0.17, 0.7, 0.02], [0.14, 0.56, 0]], [0.03, 0.026, 0.018], 7);
  return s;
}

function fountain(s, variant, r, d) {
  const n = d ? (variant === 'basin' ? 8 : 40) : 8;
  const c = variant === 'basin' ? [164, 152, 130] : [146, 138, 126];
  s.use(M.rock, c).lathe(0, 0, [[r, -0.2], [r, 0.42], [r * 1.02, 0.44], [r * 1.02, 0.54], [r - 0.34, 0.54], [r - 0.34, 0.2]], n, { sharp: true });
  s.use(M.water, [60, 84, 84]).lathe(0, 0, [[r - 0.34, 0.4], [0, 0.4]], n, { sharp: true });
  s.use(M.rock, c).lathe(0, 0, [[0.42, 0.1], [0.4, 0.6], [0.24, 0.72], [0.2, 1.35], [0.3, 1.42], [0.34, 1.5]], d ? 16 : 6);
  s.lathe(0, 0, [[0.24, 1.42], [0.75, 1.66], [0.8, 1.74], [0.7, 1.74], [0.2, 1.62]], d ? 22 : 8);
  if (variant === 'basin') return s.lathe(0, 0, [[0.12, 1.6], [0.09, 2.0], [0.16, 2.1], [0.1, 2.26], [0, 2.3]], d ? 14 : 6);
  // around the middle column stand the figures of the brewers
  s.lathe(0, 0, [[0.2, 1.6], [0.15, 2.4], [0.26, 2.5], [0.26, 2.62], [0.1, 2.7], [0, 2.74]], d ? 16 : 6);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI * 2 + 0.5;
    const x = cos(a) * 1.25;
    const z = sin(a) * 1.25;
    s.use(M.rock, c).lathe(x, z, [[0.36, 0.1], [0.34, 0.62], [0, 0.63]], d ? 12 : 5);
    s.use(M.iron, [86, 74, 48]).lathe(x, z, [[0.2, 0.62], [0.22, 0.9], [0.17, 1.2], [0.24, 1.5], [0.2, 1.72], [0.08, 1.82], [0.12, 1.94], [0.1, 2.06], [0, 2.1]], d ? 12 : 5, { squash: 0.8 });
  }
  return s;
}

// --- play --------------------------------------------------------------------------------------------------------------------------------

function playground(s, variant, d) {
  const n = d ? 8 : 4;
  const e = d ? 0.012 : 0;
  const post = [156, 122, 84];
  const blue = [44, 88, 140];
  const red = [186, 44, 36];
  const yellow = [226, 176, 40];
  const log = (a, b, r = 0.06) => s.use(M.wood, post).tube([a, b], r, n);
  if (variant === 'swing' || variant === 'nest_swing') {
    for (const x of [-1.7, 1.7]) { log([x * 1.12, -0.1, -0.85], [x, 2.35, 0]); log([x * 1.12, -0.1, 0.85], [x, 2.35, 0]); }
    log([-1.85, 2.35, 0], [1.85, 2.35, 0], 0.07);
    if (variant === 'nest_swing') {
      s.use(M.plastic, [40, 74, 120]).tube(circle(0.58, 16).concat([[0.58, 0]]).map(([x, z]) => [x, 0.5, z]), 0.05, d ? 7 : 4);
      s.use(M.plastic, [60, 62, 60]);
      for (let i = -3; i <= 3; i++) { const w = Math.sqrt(0.33 - (i * 0.16) ** 2); s.bar([-w, 0.49, i * 0.16], [w, 0.49, i * 0.16], 0.015).bar([i * 0.16, 0.5, -w], [i * 0.16, 0.5, w], 0.015); }
      for (const x of [-1, 1]) for (const z of [-0.38, 0.38]) s.bar([x * 0.42, 0.5, z], [x * 0.75, 2.3, 0], 0.014);
      return s;
    }
    for (const x of [-0.8, 0.8]) {
      s.use(M.plastic, [30, 30, 32]).box(x, 0.45, 0, 0.44, 0.035, 0.18, e);
      s.use(M.steel, ZINC).bar([x - 0.2, 0.47, 0], [x - 0.2, 2.32, 0], 0.01).bar([x + 0.2, 0.47, 0], [x + 0.2, 2.32, 0], 0.01);
    }
    return s;
  }
  if (variant === 'sandpit') {
    for (const [x, z, w, l] of [[0, -1.5, 3.2, 0.2], [0, 1.5, 3.2, 0.2], [-1.5, 0, 0.2, 3.0], [1.5, 0, 0.2, 3.0]]) s.use(M.wood, post).box(x, -0.05, z, w, 0.32, l, e);
    return s.use(M.plastic, [214, 190, 142]).quad([-1.42, 0.14, 1.42], [1.42, 0.14, 1.42], [1.42, 0.14, -1.42], [-1.42, 0.14, -1.42]);
  }
  if (variant === 'spring_rider') {
    if (d) s.use(M.steel, DARK).tube(Array.from({ length: 41 }, (_, i) => [0.09 * cos(i * 0.785), 0.02 + i * 0.0092, 0.09 * sin(i * 0.785)]), 0.014, 5);
    else s.use(M.steel, DARK).post(0, 0, 0, 0.09, 0.09, 0.4, 5);
    const from = s.count;
    s.use(M.paint, red).plate([[0.42, 0.42], [0.5, 0.72], [0.34, 0.98], [0.2, 0.8], [-0.12, 0.68], [-0.4, 0.86], [-0.5, 0.6], [-0.3, 0.42]], 0, 0.05, { kind: M.paint, rgb: red });
    s.turn(from, PI / 2);
    return s.use(M.paint, yellow).box(0, 0.66, 0.05, 0.34, 0.04, 0.3, e).tube([[-0.24, 0.92, -0.18], [0.24, 0.92, -0.18]], 0.018, n);
  }
  if (variant === 'seesaw') {
    s.use(M.wood, post).post(0, -0.1, 0, 0.13, 0.13, 0.55, n);
    const from = s.count;
    s.box(0, 0.5, 0, 0.18, 0.12, 3.4, e);
    for (const z of [-1.5, 1.5]) s.use(M.plastic, blue).box(0, 0.62, z, 0.34, 0.035, 0.36, e).use(M.steel, ZINC).tube([[-0.18, 0.62, z * 0.85], [-0.18, 0.9, z * 0.85], [0.18, 0.9, z * 0.85], [0.18, 0.62, z * 0.85]], 0.016, n);
    return s.tilt(from, 0.17, 0.5);
  }
  if (variant === 'climbing_frame') {
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) log([x, -0.1, z], [x * 0.92, 2.5, z * 0.92], 0.055);
    s.use(M.paint, blue);
    for (const y of [0.6, 1.2, 1.8, 2.4]) for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) s.tube([[a[0] * 0.96, y, a[1] * 0.96], [b[0] * 0.96, y, b[1] * 0.96]], 0.02, n);
    return s;
  }
  if (variant === 'slide') return slide(s, 0, 1.6, d, true);
  if (variant === 'zipwire') {
    for (const z of [-12, 12]) { log([-1.1, -0.1, z], [0, 3.1, z], 0.08); log([1.1, -0.1, z], [0, 3.1, z], 0.08); }
    s.use(M.steel, DARK).bar([0, 3.05, -12], [0, 2.75, 12], 0.016).bar([0, 0.6, -6], [0, 2.95, -6], 0.012);
    return s.use(M.plastic, [40, 40, 42]).lathe(0, -6, [[0, 0.52], [0.17, 0.55], [0.17, 0.6], [0, 0.63]], 12);
  }
  if (variant === 'ship') {
    for (const k of [-1, 1]) s.use(M.wood, post).quad([k * 0.9, 0, k * 1.8], [k * 0.9, 0, -k * 1.2], [k * 1.05, 1.0, -k * 1.2], [k * 1.05, 1.0, k * 1.8]).quad([k * 1.05, 1, k * 1.8], [k * 1.05, 1, -k * 1.2], [k * 0.9, 0, -k * 1.2], [k * 0.9, 0, k * 1.8]);
    s.quad([0.9, 0, -1.2], [0, 0.2, -2.6], [0, 1.35, -2.8], [1.05, 1, -1.2]).quad([0, 0.2, -2.6], [-0.9, 0, -1.2], [-1.05, 1, -1.2], [0, 1.35, -2.8]);
    s.box(0, 0.5, 0.3, 1.8, 0.06, 3.0).box(0, 0, 1.8, 1.9, 1.2, 0.08);
    log([0, 0, 0.2], [0, 3.6, 0.2], 0.06);
    log([-0.9, 2.7, 0.2], [0.9, 2.7, 0.2], 0.035);
    return s.use(M.fabric, [226, 220, 204]).quad([0.8, 1.5, 0.16], [-0.8, 1.5, 0.16], [-0.8, 2.66, 0.16], [0.8, 2.66, 0.16]).quad([-0.8, 1.5, 0.18], [0.8, 1.5, 0.18], [0.8, 2.66, 0.18], [-0.8, 2.66, 0.18]);
  }
  // a tower with a roof and a slide
  for (const [x, z] of [[-0.65, -0.65], [0.65, -0.65], [0.65, 0.65], [-0.65, 0.65]]) log([x, -0.1, z], [x, 2.75, z], 0.055);
  s.use(M.wood, post).box(0, 1.4, 0, 1.36, 0.06, 1.36, e);
  for (const [x, z, w, l] of [[0, 0.66, 1.3, 0.03], [-0.66, 0, 0.03, 1.3]]) s.use(M.paint, yellow).box(x, 1.55, z, w, 0.62, l, e);
  s.use(M.paint, red);
  s.lathe(0, 0, [[1.18, 2.62], [0, 3.5]], 4, { sharp: true, from: PI / 4 });
  s.lathe(0, 0, [[0, 3.44], [1.18, 2.6]].reverse().map(([r, y]) => [r, y]), 4, { sharp: true, from: PI / 4 });
  for (let i = 0; i < 5; i++) s.use(M.steel, ZINC).tube([[0.7, 0.25 + i * 0.27, -0.3], [0.7, 0.25 + i * 0.27, 0.3]], 0.018, n);
  return slide(s, -0.65, 1.45, d, false);
}

function slide(s, z0, h, d, ladder) {
  const n = d ? 9 : 4;
  const path = Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [z0 - t * h * 1.75, h * (1 - t) ** 1.18 + 0.22 * (t > 0.85 ? 1 : 1) * t * (1 - (t - 1) ** 2 * 0.2)]; });
  s.use(M.steel, [188, 192, 194]);
  for (let i = 0; i < n; i++) {
    const [za, ya] = path[i];
    const [zb, yb] = path[i + 1];
    s.quad([-0.23, ya, za], [0.23, ya, za], [0.23, yb, zb], [-0.23, yb, zb]);
    s.quad([-0.23, yb - 0.02, zb], [0.23, yb - 0.02, zb], [0.23, ya - 0.02, za], [-0.23, ya - 0.02, za]);
  }
  for (const x of [-0.24, 0.24]) s.use(M.paint, [186, 44, 36]).tube(path.map(([z, y]) => [x, y + 0.1, z]), 0.03, d ? 6 : 3);
  if (!ladder) return s;
  for (const x of [-0.25, 0.25]) s.use(M.steel, ZINC).tube([[x, -0.1, z0 + 0.85], [x, h, z0 + 0.06], [x, h + 0.7, z0 + 0.02]], 0.022, 5);
  for (let i = 1; i < 7; i++) { const t = i / 7; s.box(0, h * t, z0 + 0.85 - 0.79 * t, 0.5, 0.025, 0.12); }
  return s;
}

// --- masts, towers, hunting stands ------------------------------------------------------------------------------------------------------------

/** Lattice shaft with four legs: `at(y)` = half width at a height. */
function lattice(s, h, at, step, size, d) {
  const ys = [0];
  while (ys.at(-1) < h - 0.3) ys.push(min(h, ys.at(-1) + max(step, at(ys.at(-1)) * 1.9)));
  const corner = (y, i) => { const w = at(y); return [[-w, y, -w], [w, y, -w], [w, y, w], [-w, y, w]][i % 4]; };
  for (let i = 0; i < 4; i++) for (let k = 0; k + 1 < ys.length; k++) s.bar(corner(ys[k], i), corner(ys[k + 1], i), size);
  for (let k = 0; k + 1 < ys.length; k++) {
    for (let i = 0; i < 4; i++) {
      s.bar(corner(ys[k], i), corner(ys[k + 1], i + 1), size * 0.5);
      if (d) s.bar(corner(ys[k], i + 1), corner(ys[k + 1], i), size * 0.5);
      if (d) s.bar(corner(ys[k + 1], i), corner(ys[k + 1], i + 1), size * 0.5);
    }
  }
  return s;
}

/** Cross-arms of the overhead lines, as in the bundle's `powerArms`: [height above the lowest arm, conductor offsets]. */
export const ARMS = {
  '110kV_one_level': [[0, [-7.5, -5, -2.5, 2.5, 5, 7.5]]], '110kV_donau': [[0, [-7, -3.8, 3.8, 7]], [4.5, [-4.5, 4.5]]],
  '380kV': [[0, [-13.5, -8, 8, 13.5]], [9.5, [-9.5, 9.5]]], '60kV': [[0, [-4.5, 4.5]], [2.8, [-3.6, 3.6]], [5.6, [-2.8, 2.8]]], minor: [[0, [-1, 0, 1]]], portal: [[0, [-4, 0, 4]]],
};
/** Tip above the lowest cross-arm, as in the pipeline. */
export const TIP = { '110kV_one_level': 3.0, '110kV_donau': 9.5, '380kV': 17, '60kV': 7.5, minor: 0.4, portal: 2 };
/** Length of the insulators: the wires hang this much below the arms. */
export const HANG = { '110kV_one_level': 1.4, '110kV_donau': 1.4, '380kV': 3.6, '60kV': 1.0, minor: -0.18, portal: 0.8 };

/** Model x runs across the line (rot = direction of the line). */
function powerTower(s, variant, h, d) {
  const steel = [138, 146, 140];
  const first = h - TIP[variant];
  if (variant === 'portal') {
    for (const x of [-5, 5]) { const from = s.count; s.use(M.steel, steel); lattice(s, h, () => 0.35, 0.9, 0.07, d); s.move(from, x, 0, 0); }
    return s.use(M.steel, steel).bar([-5, first, 0], [5, first, 0], 0.3);
  }
  const base = h * 0.095;
  const waist = first * 0.86;
  const narrow = max(0.35, h * 0.018);
  const at = (y) => (y < waist ? base + (narrow * 1.5 - base) * (y / waist) ** 0.75 : narrow * 1.5 + (narrow * 0.6 - narrow * 1.5) * ((y - waist) / (h - waist)));
  s.use(M.steel, steel);
  lattice(s, h, at, 1.6, h > 40 ? 0.2 : 0.13, d);
  for (const [up, offsets] of ARMS[variant]) {
    const y = first + up;
    const reach = max(...offsets) + 0.3;
    const deep = reach * 0.13 + 0.4;
    const w = at(y);
    for (const k of [-1, 1]) {
      for (const z of [-w, w]) {
        s.bar([k * w, y, z], [k * reach, y, 0], 0.1);
        s.bar([k * w, y + deep, z], [k * reach, y, 0], 0.08);
        const n = d ? max(2, round(reach / 1.7)) : 2;
        for (let i = 0; i < n; i++) {
          const a = i / n;
          const b = (i + 0.5) / n;
          const p = (t, top) => [k * (w + (reach - w) * t), y + (top ? deep * (1 - t) : 0), z * (1 - t)];
          s.bar(p(a, false), p(b, true), 0.05).bar(p(b, true), p((i + 1) / n, false), 0.05);
        }
      }
    }
    for (const x of offsets) {
      s.use(M.glass, [92, 74, 58]);
      const hang = HANG[variant];
      if (d) s.lathe(x, 0, Array.from({ length: 13 }, (_, i) => [i % 2 ? 0.13 : 0.045, y - hang + (i / 12) * hang]), 7);
      else s.bar([x, y - hang, 0], [x, y, 0], 0.13);
      s.use(M.steel, steel);
    }
  }
  s.use(M.concrete, CONCRETE);
  for (const [x, z] of [[-base, -base], [base, -base], [base, base], [-base, base]]) s.box(x, -0.4, z, 0.9, 0.75, 0.9, 0.05);
  return s;
}

function powerPole(s, h, d) {
  s.use(M.wood, [108, 92, 74]).lathe(0, 0, [[0.16, -0.5], [0.1, h], [0, h + 0.02]], d ? 9 : 5);
  s.use(M.steel, ZINC).box(0, h - 0.42, -0.12, 2.3, 0.1, 0.07);
  for (const x of [-1, 0, 1]) s.use(M.glass, [82, 60, 44]).lathe(x, -0.12, [[0.03, h - 0.32], [0.075, h - 0.24], [0.045, h - 0.2], [0.07, h - 0.14], [0, h - 0.1]], d ? 8 : 4);
  return s;
}

function mast(s, variant, h, d) {
  const n = d ? 20 : 8;
  if (variant === 'chimney') return s.use(M.brick, [150, 84, 62]).lathe(0, 0, [[h * 0.055 + 0.4, -0.5], [h * 0.028 + 0.3, h - 1.2], [h * 0.028 + 0.5, h - 1.0], [h * 0.028 + 0.5, h], [h * 0.02, h]], n);
  if (variant === 'tube') {
    s.use(M.steel, ZINC).lathe(0, 0, [[0.55, -0.5], [0.22, h], [0, h]], n);
    for (const y of [h - 1.2, h - 4.2]) for (let i = 0; i < 3; i++) { const a = i * 2.094 + y; s.use(M.paint, WHITE).box(0.5 * cos(a), y - 1, 0.5 * sin(a), 0.22, 2.0, 0.22, 0.03); }
    return s;
  }
  if (variant === 'light_beacon') {
    s.use(M.paint, [226, 226, 220]).lathe(0, 0, [[0.9, 0], [0.55, h - 1.4], [0.95, h - 1.3], [0.95, h - 1.15]], n);
    s.use(M.glass, [120, 40, 34]).lathe(0, 0, [[0.42, h - 1.15], [0.42, h - 0.45]], n);
    return s.use(M.paint, [178, 34, 28]).lathe(0, 0, [[0.55, h - 0.45], [0.3, h - 0.15], [0, h]], n);
  }
  if (variant === 'observation_tower') {
    s.use(M.wood, OAK);
    lattice(s, h - 3, (y) => 2.4 - (y / h) * 0.7, 3.2, 0.24, true);
    s.use(M.boards, OAK);
    for (let y = 3.2; y < h - 4; y += 3.2) s.box(0, y, 0, 3.6, 0.1, 3.6);
    s.box(0, h - 3, 0, 4.4, 0.16, 4.4);
    s.use(M.wood, OAK);
    for (const [x, z] of [[-2.1, -2.1], [2.1, -2.1], [2.1, 2.1], [-2.1, 2.1]]) s.box(x, h - 3, z, 0.16, 2.2, 0.16);
    for (const y of [h - 2.4, h - 2.0, h - 1.75]) s.box(0, y, -2.1, 4.2, 0.08, 0.06).box(0, y, 2.1, 4.2, 0.08, 0.06).box(-2.1, y, 0, 0.06, 0.08, 4.2).box(2.1, y, 0, 0.06, 0.08, 4.2);
    return s.use(M.boards, [96, 82, 68]).lathe(0, 0, [[3.5, h - 0.9], [0, h]], 4, { sharp: true, from: PI / 4 });
  }
  const w = variant === 'crane' ? 1.0 : max(0.35, h * 0.018);
  s.use(M.steel, variant === 'crane' ? [214, 160, 40] : [176, 178, 176]);
  lattice(s, h, (y) => (variant === 'crane' ? w : w * (1.8 - (y / h) * 1.35)), 1.4, 0.1, d);
  if (variant === 'crane') {
    s.box(0, h - 1.2, 0, 2.4, 1.2, 2.4);
    for (const y of [0, 1.4]) s.bar([0, h + y, -h * 0.9], [0, h + y, h * 0.3], 0.22);
    for (let z = -h * 0.88; z < h * 0.28; z += 2) s.bar([0, h, z], [0, h + 1.4, z + 1], 0.1);
    return s;
  }
  for (const y of [0.72, 0.86, 0.95]) for (let i = 0; i < 3; i++) { const a = i * 2.094 + y * 9; const r = w * 1.1; s.use(M.paint, WHITE).box(r * cos(a), h * y, r * sin(a), 0.26, min(2, h * 0.05), 0.22, 0.03); }
  if (d) s.use(M.paint, [214, 214, 210]).lathe(w * 1.4, 0, [[0.05, h * 0.6], [0.5, h * 0.6 + 0.2], [0.5, h * 0.6 + 0.3]], 14);
  return s;
}

function huntingStand(s, style, d) {
  const n = d ? 7 : 4;
  const h = 3.2;
  s.use(M.wood, OLD_WOOD);
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s.tube([[x * 0.95, -0.2, z * 0.95], [x * 0.62, h, z * 0.62]], 0.07, n);
  for (const [x0, z0, x1, z1] of [[-0.9, -0.9, 0.7, -0.7], [0.9, 0.9, -0.7, 0.7]]) s.tube([[x0, 0.3, z0], [x1, h - 0.4, z1]], 0.045, n);
  s.use(M.boards, OLD_WOOD).box(0, h, 0, 1.5, 0.07, 1.5);
  if (style) {
    s.box(0, h + 0.07, -0.72, 1.44, 1.0, 0.04).box(0, h + 0.07, 0.72, 1.44, 1.85, 0.04).box(-0.72, h + 0.07, 0, 0.04, 1.0, 1.44).box(0.72, h + 0.07, 0, 0.04, 1.0, 1.44);
    s.use(M.wood, OLD_WOOD);
    for (const x of [-0.7, 0.7]) s.box(x, h + 1.0, -0.7, 0.08, 1.0, 0.08);
    s.use(M.paint, [70, 72, 62]).quad([-0.95, h + 2.0, -1.0], [-0.95, h + 1.85, 1.0], [0.95, h + 1.85, 1.0], [0.95, h + 2.0, -1.0]).quad([0.95, h + 1.97, -1.0], [0.95, h + 1.82, 1.0], [-0.95, h + 1.82, 1.0], [-0.95, h + 1.97, -1.0]);
  } else {
    s.use(M.wood, OLD_WOOD).box(0, h + 0.45, 0.4, 1.3, 0.05, 0.3);
    for (const [x, z, w, l] of [[0, -0.66, 1.4, 0.06], [-0.66, 0, 0.06, 1.4], [0.66, 0, 0.06, 1.4]]) s.box(x, h + 0.9, z, w, 0.08, l);
    for (const [x, z] of [[-0.66, -0.66], [0.66, -0.66]]) s.box(x, h, z, 0.07, 0.95, 0.07);
  }
  for (const x of [-0.24, 0.24]) s.use(M.wood, OLD_WOOD).tube([[x, -0.1, 1.9], [x, h + 0.7, 0.75]], 0.035, n);
  for (let i = 1; i < 10; i++) { const t = i / 10; s.tube([[-0.26, h * t, 1.9 - 1.0 * t], [0.26, h * t, 1.9 - 1.0 * t]], 0.024, n); }
  return s;
}

// --- water's edge -------------------------------------------------------------------------------------------------------------------------------

/** Hull lofted through stations [z, half beam, keel y, deck y] from bow (−z) to stern. */
function hull(s, stations, rgb, line, d) {
  const n = d ? 6 : 3;
  const section = ([z, b, k, y]) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [b * t ** 0.42, k + (y - k) * t ** 1.5, z]; });
  const rows = stations.map(section);
  for (const side of [-1, 1]) {
    for (let a = 0; a + 1 < rows.length; a++) {
      for (let i = 0; i < n; i++) {
        const q = [rows[a][i], rows[a + 1][i], rows[a + 1][i + 1], rows[a][i + 1]].map(([x, y, z]) => [x * side, y, z]);
        s.use(M.paint, q[2][1] < line ? [92, 34, 30] : rgb);
        if (side > 0) s.quad(q[1], q[0], q[3], q[2]);
        else s.quad(...q);
      }
    }
  }
  const last = rows.at(-1);
  s.use(M.paint, rgb);
  for (let i = 0; i < n; i++) s.quad([-last[i][0], last[i][1], last[i][2]], [last[i][0], last[i][1], last[i][2]], [last[i + 1][0], last[i + 1][1], last[i][2]], [-last[i + 1][0], last[i + 1][1], last[i][2]]);
  for (let a = 0; a + 1 < rows.length; a++) {
    const [p, q] = [rows[a].at(-1), rows[a + 1].at(-1)];
    s.use(M.wood, [176, 158, 130]).quad([-p[0], p[1] - 0.06, p[2]], [-q[0], q[1] - 0.06, q[2]], [q[0], q[1] - 0.06, q[2]], [p[0], p[1] - 0.06, p[2]]);
  }
  return s;
}

/** Unit length along z (−0.5 bow … 0.5 stern), scaled by the boat's length; heights in the same unit. */
function boat(s, variant, style, d) {
  const white = [[236, 236, 230], [28, 48, 84], [232, 230, 222]][style % 3];
  if (variant === 'barge') {
    hull(s, [[-0.5, 0.012, 0.0, 0.034], [-0.47, 0.045, -0.02, 0.03], [-0.42, 0.059, -0.028, 0.026], [0.44, 0.059, -0.028, 0.026], [0.49, 0.045, -0.01, 0.03]], [40, 44, 50], -0.004, d);
    s.use(M.paint, [112, 72, 58]).box(0, 0.02, -0.05, 0.1, 0.022, 0.72, 0.002);
    s.use(M.paint, [226, 226, 218]).box(0, 0.022, 0.4, 0.096, 0.034, 0.1, 0.002);
    s.use(M.glass, [24, 30, 34]).box(0, 0.056, 0.385, 0.06, 0.018, 0.04);
    return s.use(M.paint, [236, 236, 230]).box(0, 0.074, 0.385, 0.066, 0.002, 0.046);
  }
  if (variant === 'dinghy') {
    hull(s, [[-0.5, 0.01, 0.0, 0.14], [-0.3, 0.13, -0.04, 0.12], [0.1, 0.18, -0.05, 0.11], [0.5, 0.15, -0.02, 0.12]], [white, [150, 110, 70], [60, 104, 88]][style % 3], 0, d);
    for (const z of [-0.1, 0.22]) s.use(M.wood, OAK).box(0, 0.1, z, 0.33, 0.012, 0.07);
    return s;
  }
  const ashore = variant === 'yacht_ashore';
  if (variant === 'sailing_yacht' || ashore) {
    const up = ashore ? 0.17 : 0;
    const from = s.count;
    hull(s, [[-0.5, 0.004, 0.02, 0.115], [-0.36, 0.075, -0.02, 0.108], [-0.1, 0.145, -0.045, 0.1], [0.2, 0.15, -0.04, 0.096], [0.5, 0.1, 0.0, 0.1]], white, 0.004, d);
    s.use(M.paint, [230, 230, 224]).box(0, 0.09, -0.05, 0.15, 0.05, 0.36, 0.02);
    s.use(M.glass, [26, 32, 38]).box(0, 0.108, -0.06, 0.152, 0.016, 0.26);
    s.use(M.steel, [206, 208, 208]).post(0, 0.1, -0.08, 0.0075, 0.006, 1.18, d ? 8 : 4);
    s.tube([[0, 0.22, -0.07], [0, 0.21, 0.36]], 0.007, d ? 7 : 4);
    s.use(M.fabric, [40, 62, 104]).tube([[0, 0.235, -0.05], [0, 0.23, 0.34]], [0.022, 0.012], d ? 8 : 4);
    s.use(M.steel, [150, 152, 152]).bar([0, 0.115, -0.49], [0, 1.24, -0.08], 0.0028).bar([0, 0.1, 0.49], [0, 1.27, -0.08], 0.0028);
    for (const x of [-1, 1]) s.bar([x * 0.14, 0.1, -0.06], [x * 0.055, 0.72, -0.08], 0.0028).bar([x * 0.055, 0.72, -0.08], [0, 1.2, -0.08], 0.0028);
    s.box(0, 0.72, -0.08, 0.11, 0.004, 0.006);
    if (ashore) { s.use(M.paint, [92, 34, 30]).box(0, -0.17, 0, 0.03, 0.16, 0.24); s.move(from, 0, up, 0); s.use(M.wood, OLD_WOOD); for (const [x, z] of [[-0.16, -0.2], [0.16, -0.2], [-0.16, 0.2], [0.16, 0.2]]) s.bar([x, 0, z], [x * 0.55, up + 0.02, z], 0.014); }
    return s;
  }
  if (variant === 'cutter') {
    const blue = [[36, 78, 128], [150, 40, 34], [52, 92, 70]][style % 3];
    hull(s, [[-0.5, 0.008, 0.02, 0.2], [-0.38, 0.1, -0.03, 0.17], [-0.1, 0.16, -0.05, 0.12], [0.3, 0.16, -0.05, 0.115], [0.5, 0.12, -0.01, 0.13]], blue, 0.004, d);
    s.use(M.paint, [234, 234, 228]).box(0, 0.11, -0.16, 0.19, 0.17, 0.17, 0.01);
    s.use(M.glass, [24, 30, 34]).box(0, 0.205, -0.162, 0.193, 0.045, 0.168);
    s.use(M.paint, blue).box(0, 0.28, -0.16, 0.21, 0.012, 0.2, 0.004);
    s.use(M.steel, [190, 176, 120]).post(0, 0.29, -0.13, 0.01, 0.007, 0.36, 7).tube([[0, 0.34, -0.12], [0, 0.52, 0.26]], 0.007, 6).bar([0, 0.62, -0.13], [0, 0.53, 0.25], 0.003).bar([0, 0.62, -0.13], [0, 0.2, -0.48], 0.003);
    s.post(0, 0.1, 0.36, 0.008, 0.007, 0.34, 7).bar([-0.13, 0.42, 0.36], [0.13, 0.42, 0.36], 0.009);
    return s.use(M.steel, GREY).box(0, 0.11, 0.05, 0.1, 0.04, 0.05);
  }
  hull(s, [[-0.5, 0.006, 0.02, 0.17], [-0.34, 0.1, -0.02, 0.15], [-0.05, 0.16, -0.04, 0.135], [0.5, 0.15, -0.02, 0.13]], white, 0.006, d);
  s.use(M.paint, [236, 236, 232]).box(0, 0.12, -0.08, 0.22, 0.09, 0.3, 0.02);
  s.use(M.glass, [22, 28, 34]).box(0, 0.165, -0.085, 0.205, 0.04, 0.26, 0.01);
  s.use(M.paint, [236, 236, 232]).box(0, 0.2, -0.04, 0.2, 0.012, 0.24, 0.005);
  return s.use(M.steel, GREY).box(0, 0.06, 0.52, 0.05, 0.13, 0.05, 0.01);
}

function buoy(s, variant, h, d) {
  const n = d ? 14 : 7;
  const red = [196, 34, 28];
  const green = [22, 122, 72];
  const yellow = [236, 190, 24];
  const black = [26, 26, 28];
  if (variant === 'swim_area') return s.use(M.plastic, yellow).lathe(0, 0, [[0, -0.35], [0.3, -0.2], [0.42, 0.1], [0.3, 0.4], [0, 0.52]], n);
  if (variant.startsWith('beacon')) {
    const c = variant === 'beacon_port' ? red : variant === 'beacon_starboard' ? green : yellow;
    s.use(M.wood, OLD_WOOD).lathe(0, 0, [[0.16, -0.5], [0.12, h - 0.6]], n);
    return variant === 'beacon_port' ? s.use(M.paint, c).lathe(0, 0, [[0.3, h - 0.65], [0.3, h], [0, h]], n, { sharp: true }) : s.use(M.paint, c).lathe(0, 0, [[0.36, h - 0.7], [0, h]], n, { sharp: true });
  }
  const bands = { port: [red], starboard: [green], cardinal_n: [yellow, black], cardinal_e: [black, yellow, black], cardinal_s: [black, yellow], cardinal_w: [yellow, black, yellow], special: [yellow], safe_water: [red, WHITE, red] }[variant] ?? [yellow];
  const r = max(0.35, h * 0.2);
  s.use(M.paint, bands[0]).lathe(0, 0, [[r * 0.8, -0.6], [r, -0.1], [r, h * 0.12], [r * 0.5, h * 0.2]], n);
  const low = h * 0.2;
  const high = h * 0.78;
  bands.forEach((c, i) => {
    const a = low + ((high - low) * i) / bands.length;
    const b = low + ((high - low) * (i + 1)) / bands.length;
    const w = (y) => r * (0.5 - 0.3 * ((y - low) / (high - low)));
    s.use(M.paint, c).lathe(0, 0, [[w(a), a], [w(b), b]], n, { sharp: true });
  });
  s.use(M.paint, bands.at(-1)).lathe(0, 0, [[r * 0.2, high], [0.04, high + 0.02], [0.04, high + 0.1]], n);
  const top = variant.startsWith('cardinal') ? black : bands[0];
  s.use(M.paint, top);
  const y = high + 0.1;
  const t = h - y;
  if (variant === 'port') return s.lathe(0, 0, [[0, y], [r * 0.4, y], [r * 0.4, h], [0, h]], n, { sharp: true });
  if (variant === 'starboard') return s.lathe(0, 0, [[0, y], [r * 0.45, y], [0, h]], n, { sharp: true });
  const up = (a, b) => s.lathe(0, 0, [[0, a], [r * 0.42, a], [0, b]], n, { sharp: true });
  const down = (a, b) => s.lathe(0, 0, [[0, a], [r * 0.42, b], [0, b]], n, { sharp: true });
  if (variant === 'cardinal_n') return up(y, y + t / 2) && up(y + t / 2, h);
  if (variant === 'cardinal_s') return down(y, y + t / 2) && down(y + t / 2, h);
  if (variant === 'cardinal_e') return down(y, y + t / 2) && up(y + t / 2, h);
  if (variant === 'cardinal_w') return up(y, y + t / 2) && down(y + t / 2, h);
  return s.bar([-r * 0.4, y, 0], [r * 0.4, h, 0], 0.06).bar([r * 0.4, y, 0], [-r * 0.4, h, 0], 0.06);
}

function beachMarker(s, variant, d) {
  const n = d ? 10 : 5;
  if (variant === 'wooden_post') return s.use(M.wood, OLD_WOOD).lathe(0, 0, [[0.13, -0.5], [0.12, 0.96], [0.09, 1.0], [0, 1.0]], n);
  s.use(M.wood, OLD_WOOD).lathe(0, 0, [[0.07, -0.4], [0.06, 1.0], [0, 1.0]], n);
  if (variant === 'no_cars') return face(s, circle(0.14, d ? 24 : 8), SIGN.noCars, 0.84, -0.08);
  return s.use(M.paint, [40, 130, 80]).plate(panel(0.18, 0.12).map(([x, y]) => [x, y + 0.86]), -0.08, 0.01);
}

function manhole(s, variant, d) {
  if (variant === 'gully') {
    s.use(M.iron, [62, 62, 60]);
    if (!d) return s.quad([-0.25, 0.004, 0.15], [0.25, 0.004, 0.15], [0.25, 0.004, -0.15], [-0.25, 0.004, -0.15]);
    s.use(M.iron, [8, 8, 8]).quad([-0.23, 0.002, 0.15], [0.23, 0.002, 0.15], [0.23, 0.002, -0.15], [-0.23, 0.002, -0.15]);
    s.use(M.iron, [66, 64, 60]);
    for (const z of [-0.155, 0.155]) s.box(0, -0.01, z, 0.52, 0.018, 0.035, 0.004);
    for (const x of [-0.245, 0.245]) s.box(x, -0.01, 0, 0.03, 0.018, 0.29, 0.004);
    for (let i = -4; i <= 4; i++) s.box(i * 0.05, -0.01, 0, 0.022, 0.015, 0.29);
    return s;
  }
  // the ring lies flush with the road, the lid shows its pattern
  s.use(M.iron, [70, 68, 64]).lathe(0, 0, [[0.36, -0.01], [0.355, 0.006], [0.315, 0.006]], d ? 32 : 10);
  s.use(M.concrete, [120, 116, 108]).lathe(0, 0, [[0.315, 0.005], [0, 0.005]], d ? 32 : 10, { sharp: true });
  if (!d) return s;
  s.use(M.iron, [66, 63, 58]);
  for (const r of [0.29, 0.19]) s.lathe(0, 0, [[r, 0.004], [r, 0.0075], [r - 0.05, 0.0075], [r - 0.05, 0.004]], 32, { sharp: true });
  for (let i = 0; i < 8; i++) { const a = (i / 8) * PI * 2; const from = s.count; s.box(0.165, 0.003, 0, 0.2, 0.0045, 0.03); s.turn(from, a); }
  return s;
}

function christmasTree(s, d) {
  // trunk, stand, sprays of a spruce (their colour's blue = 0 tells the material) and fairy lights
  s.use(M.wood, [92, 70, 52]).lathe(0, 0, [[0.022, -0.02], [0.004, 0.94]], d ? 9 : 5);
  s.use(M.wood, OAK).box(0, -0.01, 0, 0.16, 0.035, 0.16);
  const sprays = d ? 900 : 170;
  const size = d ? 0.085 : 0.17;
  for (let i = 0; i < sprays; i++) {
    const t = ((i + 0.5) / sprays) ** 0.6;
    const y = 0.06 + (1 - t) * 0.9;
    const a = i * 2.39996;
    const out = [cos(a), 0.12 - t * 0.3, sin(a)];
    const side = [-sin(a), 0.2 * sin(i * 7.1), cos(a)];
    const r = 0.27 * t * (0.72 + 0.28 * sin(i * 3.7));
    const at = (u, v) => [out[0] * (r + v * size) + side[0] * u * size, y + out[1] * (r + v * size) + side[1] * u * size, out[2] * (r + v * size) + side[2] * u * size];
    const cu = (i % 2) * 0.5;
    const cv = ((i >> 1) % 2) * 0.5;
    s.use(M.leaf, [128, 0, 0]).quad(at(-0.5, 0), at(0.5, 0), at(0.5, 1), at(-0.5, 1), [cu + 0.01, cv + 0.49, cu + 0.49, cv + 0.01]);
  }
  const n = d ? 260 : 60;
  for (let i = 0; i < n; i++) {
    const t = ((i * 0.618034) % 1) ** 0.72;
    const y = 0.1 + (1 - t) * 0.86;
    const r = 0.3 * t + 0.012;
    const a = i * 2.39996;
    const w = 0.0035;
    s.use(M.signal, [255, 206, 128]).lathe(r * cos(a), r * sin(a), [[0, y - w], [w, y], [0, y + w]], 4);
  }
  s.use(M.steel, [226, 186, 90]);
  for (const k of [0, PI / 2]) { const from = s.count; s.plate([[0, 0.93], [0.014, 0.955], [0.04, 0.96], [0.018, 0.978], [0.024, 1.005], [0, 0.99], [-0.024, 1.005], [-0.018, 0.978], [-0.04, 0.96], [-0.014, 0.955]], 0, 0.004, { kind: M.steel, rgb: [226, 186, 90] }); s.turn(from, k); }
  return s;
}

// --- lookup -----------------------------------------------------------------------------------------------------------------------------------------

/** How `scale` enters: the model is built for a rounded height, or a unit model is scaled. Everything else is built once per style. */
const SIZED = { street_lamp: 0.5, flagpole: 1, mast: 2, power_tower: 4, power_pole: 1, gate: 0.5, bicycle_stand: 1, fountain: 0.5, buoy: 0.5 };
const UNIT = new Set(['boat', 'boulder', 'statue', 'gravestone', 'christmas_tree', 'beach_marker']);
const STYLES = { street_lamp: 2, bench: 2, bin: 3, bollard: 2, street_cabinet: 3, table_set: 3, boulder: 3, gravestone: 4, statue: 3, hunting_stand: 2, boat: 3 };

/**
 * @param {object} o { danish, slot: (k) => atlas cell of the k-th line of the sign's label }
 * @returns {{ template, scale }} null for kinds without a solid model
 */
export function createModels({ danish }) {
  const cache = new Map();
  const build = (s, kind, variant, size, style, d, slot) => {
    switch (kind) {
      case 'street_lamp': return streetLamp(s, variant, size, style, d, danish);
      case 'bench': return bench(s, variant, style, d);
      case 'bin': return bin(s, variant, style, d);
      case 'traffic_sign': return trafficSign(s, variant, d, danish, slot);
      case 'traffic_light': return trafficLight(s, variant, d);
      case 'bus_shelter': return busShelter(s, variant, d, danish);
      case 'bollard': return bollard(s, variant, style, d);
      case 'post_box': return postBox(s, d);
      case 'info_board': return infoBoard(s, variant, d);
      case 'flagpole': return flagpole(s, size, d);
      case 'mast': return mast(s, variant, size, d);
      case 'power_tower': return powerTower(s, variant, size, d);
      case 'power_pole': return powerPole(s, size, d);
      case 'statue': return statue(s, variant, style, d);
      case 'fountain': return fountain(s, variant, size / 2, d);
      case 'playground': return playground(s, variant, d);
      case 'picnic_table': return picnicTable(s, d);
      case 'manhole': return manhole(s, variant, d);
      case 'boulder': return boulder(s, style, d);
      case 'beach_marker': return beachMarker(s, variant, d);
      case 'buoy': return buoy(s, variant, size, d);
      case 'boat': return boat(s, variant, style, d);
      case 'table_set': return tableSet(s, variant, style, d);
      case 'christmas_tree': return christmasTree(s, d);
      case 'bicycle_stand': return bicycleStand(s, size, d);
      case 'gravestone': return gravestone(s, variant, style, d);
      case 'gate': return gate(s, variant, size, d);
      case 'hunting_stand': return huntingStand(s, style, d);
      case 'street_cabinet': return cabinet(s, variant, style, d);
      default: return null;
    }
  };
  return {
    /** @returns {{ template, scale: number | [sx, sy, sz] } | null} */
    get(kind, variant, size, seed, d, slot = null, slotKey = '') {
      const step = SIZED[kind];
      const rounded = step ? max(step, round(size / step) * step) : 1;
      const style = Math.floor(seed * (STYLES[kind] ?? 1));
      const key = `${kind}|${variant}|${rounded}|${style}|${d}|${slotKey}`;
      let template = cache.get(key);
      if (template === undefined) {
        const shape = build(new Shape(), kind, variant, rounded, style, d, slot);
        template = shape?.count ? shape.done() : null;
        if (!slotKey) cache.set(key, template);
      }
      if (!template) return null;
      if (UNIT.has(kind)) return { template, scale: size };
      return { template, scale: step ? [1, size / rounded, 1] : 1 };
    },
    /** distance between a point and the origin of the model, for tests */
    radius: (t) => hypot(t.radius, t.top),
  };
}
