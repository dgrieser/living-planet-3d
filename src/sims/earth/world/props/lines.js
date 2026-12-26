/**
 * Fences, walls, hedges, guard rails and groynes along baked lines. The lines are cut into pieces; each
 * piece writes itself into the batch of its cell, in two degrees of detail.
 */
import { M, TIER, rangeCode } from './shape.js';

/** How a piece ends: cut through a straight run, at a bend of the line, or freely. */
export const JOINT = { cut: 0, bend: 1, end: 2, mitre: 3 };
/** Longest piece (m); hedges are cut shorter, they take the longest to build. */
export const PIECE = { hedge: 8, other: 16 };

const { abs, floor, sin, cos, PI, max, min, hypot, ceil, round } = Math;

const hash = (n) => { const v = sin(n * 127.1 + 11.7) * 43758.5453; return v - floor(v); };
/** Smooth noise 0 … 1 on the plane; the grid is 1 unit. */
function noise(x, y) {
  const ix = floor(x);
  const iy = floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const s = (t) => t * t * (3 - 2 * t);
  const h = (a, b) => hash(a * 1.37 + b * 57.31);
  const u = s(fx);
  return (h(ix, iy) * (1 - u) + h(ix + 1, iy) * u) * (1 - s(fy)) + (h(ix, iy + 1) * (1 - u) + h(ix + 1, iy + 1) * u) * s(fy);
}

/** Metres where each kind has faded out. */
/** Metres where each kind has faded out. */
export const RANGE = { fence_wood: 330, fence_wire: 170, fence_metal: 220, wall_brick: 620, wall_stone: 620, hedge: 900, guard_rail: 420, dike_edge: 900, groyne: 1500 };

const WOODS = [[146, 122, 94], [122, 116, 106], [96, 74, 56], [226, 224, 216], [112, 104, 92]];

/** Coordinates along a piece: s = metres from its start, y = above the ground, t = to its right. */
function frame(batch, piece, ox, oz, flags) {
  const dx = piece.bx - piece.ax;
  const dz = piece.bz - piece.az;
  const length = hypot(dx, dz) || 1e-3;
  const ux = dx / length;
  const uz = dz / length;
  const slope = (piece.by - piece.ay) / length;
  const X = (s, t) => piece.ax - ox + ux * s - uz * t;
  const Z = (s, t) => piece.az - oz + uz * s + ux * t;
  const Y = (s, y) => piece.ay + slope * s + y;
  /** n = [along, up, right] */
  const vertex = (s, y, t, n, u, v, rgb, kind, f = flags) => batch.vertex(X(s, t), Y(s, y), Z(s, t), n[0] * ux - n[2] * uz, n[1], n[0] * uz + n[2] * ux, u, v, rgb, kind, f);
  const quad = (a, b, c, d, n, uv, rgb, kind, f = flags) => batch.face(...[a, b, c, d].map((p, i) => vertex(...p, n, ...uv[i], rgb, kind, f)));
  return {
    length, vertex, quad, x: X, y: Y, z: Z, ux, uz,
    /** Box from s0 to s1; `ends` draws the end faces. */
    slab(s0, s1, y0, y1, t0, t1, rgb, kind, ends = false) {
      const o = piece.run;
      const high = [[o + s0, y0], [o + s1, y0], [o + s1, y1], [o + s0, y1]];
      quad([s0, y0, t1], [s1, y0, t1], [s1, y1, t1], [s0, y1, t1], [0, 0, 1], high, rgb, kind);
      quad([s1, y0, t0], [s0, y0, t0], [s0, y1, t0], [s1, y1, t0], [0, 0, -1], [high[1], high[0], high[3], high[2]], rgb, kind);
      quad([s0, y1, t1], [s1, y1, t1], [s1, y1, t0], [s0, y1, t0], [0, 1, 0], [[o + s0, 0], [o + s1, 0], [o + s1, t1 - t0], [o + s0, t1 - t0]], rgb, kind);
      if (!ends) return;
      const w = [[t0, y0], [t1, y0], [t1, y1], [t0, y1]];
      quad([s1, y0, t1], [s1, y0, t0], [s1, y1, t0], [s1, y1, t1], [1, 0, 0], w, rgb, kind);
      quad([s0, y0, t0], [s0, y0, t1], [s0, y1, t1], [s0, y1, t0], [-1, 0, 0], w, rgb, kind);
    },
    post(s, w, h, rgb, kind, t = 0) { this.slab(s - w / 2, s + w / 2, -0.3, h, t - w / 2, t + w / 2, rgb, kind, true); },
    /** Upright card whose pattern the material draws. */
    card(y0, y1, rgb, kind, t = 0) {
      const o = piece.run;
      quad([0, y0, t], [length, y0, t], [length, y1, t], [0, y1, t], [0, 0, 1], [[o, y0], [o + length, y0], [o + length, y1], [o, y1]], rgb, kind);
    },
    /** Positions (m from the start of the piece) of posts at a regular distance along the whole line. */
    * every(step, offset = 0) {
      for (let s = (ceil((piece.run - offset) / step - 1e-6) * step) + offset - piece.run; s < length - 1e-6; s += step) yield s;
    },
  };
}

/** Cross-section of a clipped hedge from the right foot to the left one: across (of the width), up (of the height). */
const PROFILE = [[0.5, 0], [0.54, 0.3], [0.5, 0.68], [0.43, 0.9], [0.26, 1], [0, 1.03], [-0.26, 1], [-0.43, 0.9], [-0.5, 0.68], [-0.54, 0.3], [-0.5, 0]];
const SIMPLE = [[0.5, 0], [0.5, 0.72], [0.3, 1], [-0.3, 1], [-0.5, 0.72], [-0.5, 0]];
/** Sprays of leaves per square metre of a hedge close by. */
const SPRAYS = 34;

const hedgeWidth = (piece) => min(1.5, 0.34 + 0.34 * piece.height) * (0.85 + piece.seed * 0.3);

/** Metres between the ends of two hedges that count as one. */
const MEET = 1.1;

/** Hedges that bend or meet get a common oblique cut (`skewFrom`, `skewTo`: metres along per metre to the right); only free ends stay round. */
export function joinHedges(pieces) {
  const places = new Map();
  const cell = (x, z) => Math.round(x / MEET) * 1000003 + Math.round(z / MEET);
  const all = [];
  for (const p of pieces) {
    if (p.kind !== 'hedge') continue;
    const length = hypot(p.bx - p.ax, p.bz - p.az) || 1e-3;
    const [ux, uz] = [(p.bx - p.ax) / length, (p.bz - p.az) / length];
    // ux, uz: from the end into the hedge
    if (p.from) all.push({ p, side: 'from', skew: 'skewFrom', x: p.ax, z: p.az, ux, uz, length, run: p.run });
    if (p.to) all.push({ p, side: 'to', skew: 'skewTo', x: p.bx, z: p.bz, ux: -ux, uz: -uz, length, run: p.run + length });
  }
  for (const end of all) {
    const key = cell(end.x, end.z);
    if (!places.has(key)) places.set(key, []);
    places.get(key).push(end);
  }
  for (const end of all) {
    let other = null;
    let gap = MEET;
    for (let k = 0; k < 9; k++) {
      for (const o of places.get(cell(end.x + ((k % 3) - 1) * MEET, end.z + (floor(k / 3) - 1) * MEET)) ?? []) {
        const d = hypot(o.x - end.x, o.z - end.z);
        if (o.p !== end.p && d < gap) [other, gap] = [o, d];
      }
    }
    if (!other) continue;
    const same = other.p.seed === end.p.seed && abs(other.run - end.run) < 1e-3;
    const skew = (end.ux * other.uz - end.uz * other.ux) / max(1e-3, 1 - end.ux * other.ux - end.uz * other.uz);
    const fits = gap < 0.15 && abs(skew) < 1.6 && abs(skew) * max(hedgeWidth(end.p), hedgeWidth(other.p)) * 1.3 < min(end.length, other.length);
    end.p[end.side] = fits && same ? JOINT.mitre : JOINT.bend;
    end.p[end.skew] = fits ? skew : 0;
    end.p[`${end.side}Extra`] = fits ? 0.02 : hedgeWidth(end.p) * 0.42 + gap / 2;
  }
}

function hedge(batch, piece, ox, oz, tier, variant) {
  const near = tier === TIER.near;
  const flags = [rangeCode(RANGE.hedge), round(piece.seed * 255), 60, tier];
  const f = frame(batch, piece, ox, oz, flags);
  const h = piece.height;
  const w = hedgeWidth(piece);
  const outline = near ? PROFILE : SIMPLE;
  const over = (joint, bend = w * 0.42) => (joint === JOINT.cut ? 0.02 : joint === JOINT.mitre ? 0 : joint === JOINT.bend ? bend : w * 0.3);
  const extra = [over(piece.from, piece.fromExtra), over(piece.to, piece.toExtra)];
  /** Metres along the hedge that a point `t` to the right is moved by the oblique cuts at its ends. */
  const slant = (s, t) => t * ((piece.skewFrom ?? 0) * (1 - s / f.length) + ((piece.skewTo ?? 0) * s) / f.length);
  const span = f.length + extra[0] + extra[1];
  const n = max(1, ceil(span / (near ? 0.5 : 4)));
  const wild = variant === 1 ? 0.12 : 0.08;
  const rgb = [round(piece.seed * 255), 128, 128];
  /** Point k of the cross-section at s: uneven growth, rounded ends. */
  const point = (s, k, out) => {
    const [a, b] = outline[k];
    const r = piece.run + s;
    const end = min(1, max(0, min(piece.from === JOINT.end ? s + extra[0] : w, piece.to === JOINT.end ? f.length + extra[1] - s : w) / (0.5 * w)));
    const round1 = 0.4 + 0.6 * Math.sqrt(end);
    const push = (noise(r * 1.4 + piece.seed * 91, k * 0.8) - 0.5) * 2 * wild + (noise(r * 0.31, piece.seed * 50) - 0.5) * wild * 3;
    const top = b > 0.8 ? (noise(r * 0.55 + 7, piece.seed * 70) - 0.5) * wild * 3 : 0;
    out[0] = (a * w + Math.sign(a) * push) * round1;
    out[1] = b < 0.05 ? -0.12 : (b * h + b * push + top) * (0.9 + 0.1 * round1);
    return out;
  };
  let run = 0;
  const along = outline.map((p, k) => {
    if (k) run += hypot((p[0] - outline[k - 1][0]) * w, (p[1] - outline[k - 1][1]) * h);
    return run;
  });
  const normals = outline.map((p, k) => {
    const a = outline[max(0, k - 1)];
    const b = outline[min(outline.length - 1, k + 1)];
    const nx = (b[1] - a[1]) * h;
    const ny = (a[0] - b[0]) * w;
    const l = hypot(nx, ny) || 1;
    return [0, ny / l, nx / l];
  });
  const p = [0, 0];
  let last = null;
  for (let i = 0; i <= n; i++) {
    const s = (span * i) / n - extra[0];
    const face = i === 0 && piece.from === JOINT.end ? -0.8 : i === n && piece.to === JOINT.end ? 0.8 : 0;
    // v = way from the foot, over either side
    const ring = outline.map((_, k) => {
      point(s, k, p);
      const at = s + slant(s, p[0]);
      return f.vertex(at, p[1], p[0], [face, normals[k][1] * (1 - abs(face) * 0.5), normals[k][2] * (1 - abs(face) * 0.5)], piece.run + at, min(along[k], run - along[k]), rgb, M.hedge);
    });
    if (last) for (let k = 0; k + 1 < ring.length; k++) batch.face(last[k], ring[k], ring[k + 1], last[k + 1]);
    const joint = i === 0 ? piece.from : i === n ? piece.to : JOINT.cut;
    if (joint === JOINT.bend || joint === JOINT.end) {
      // the end has coordinates of its own: across and up, in metres
      const out = i === 0 ? -1 : 1;
      const cap = outline.map((_, k) => {
        point(s, k, p);
        return f.vertex(s + slant(s, p[0]), p[1], p[0], [out * 0.94, max(0.05, normals[k][1] * 0.35), normals[k][2] * 0.3], piece.run + p[0], p[1], rgb, M.hedge);
      });
      const middle = f.vertex(s, h * 0.5, 0, [out, 0.1, 0], piece.run, h * 0.5, rgb, M.hedge);
      for (let k = 0; k < cap.length; k++) batch.face(middle, cap[k], cap[(k + 1) % cap.length]);
    }
    last = ring;
  }
  if (near) sprays(batch, f, piece, { along, normals, run, point, slant, extra, span, rgb });
}

/** Leaves that stand out of the clipped surface; the farther away, the fewer of them are drawn. */
function sprays(batch, f, piece, { along, normals, run, point, slant, extra, span, rgb }) {
  const count = round(span * run * SPRAYS);
  let state = floor(piece.seed * 233280) + floor(piece.run * 7) + 1;
  const random = () => {
    state = (state * 9301 + 49297) % 233280;
    return state / 233280;
  };
  const { x: X, y: Y, z: Z, ux, uz } = f;
  const p = [0, 0];
  const q = [0, 0];
  const flags = [0, 0, 150, TIER.near];
  const tone = [rgb[0], 128, 128];
  batch.room(count * 4, count * 6);
  for (let i = 0; i < count; i++) {
    const at = random() * run;
    let k = 0;
    while (k + 2 < along.length && along[k + 1] < at) k++;
    const g = (at - along[k]) / (along[k + 1] - along[k] || 1);
    const even = random() * span - extra[0];
    point(even, k, p);
    point(even, k + 1, q);
    const nt = normals[k][2] * (1 - g) + normals[k + 1][2] * g;
    const ny = normals[k][1] * (1 - g) + normals[k + 1][1] * g;
    const lift = random();
    const deep = 0.07 - lift * 0.05;
    const t0 = p[0] + (q[0] - p[0]) * g - nt * deep;
    const y0 = p[1] + (q[1] - p[1]) * g - ny * deep;
    const s = even + slant(even, t0);
    if (y0 < 0.02) continue;
    // young shoots above the cut, only seen close by: they break the straight outline
    const shoot = ny > 0.3 && random() < 0.3;
    const size = shoot ? 0.16 + random() * 0.16 : 0.09 + random() * 0.09;
    // the stem's direction: outwards and up, in all directions along the hedge
    let us = (random() * 1.6 - 0.8) * (shoot ? 0.5 : 1);
    let uy = 0.3 + ny * 0.6 + random() * 0.4 + (shoot ? 0.6 : 0);
    let ut = nt * 0.9 + random() * 0.4 - 0.2;
    let l = hypot(us, uy, ut);
    us /= l;
    uy /= l;
    ut /= l;
    // the card's width: across the stem, more or less along the surface
    const a = random() * PI * 2;
    let ws = cos(a);
    let wy = sin(a) * abs(nt);
    let wt = -sin(a) * ny;
    const d = ws * us + wy * uy + wt * ut;
    ws -= d * us;
    wy -= d * uy;
    wt -= d * ut;
    l = hypot(ws, wy, wt) || 1;
    ws *= size / l;
    wy *= size / l;
    wt *= size / l;
    let ns = us * 0.5;
    let nn = ny * 0.8 + 0.25;
    let nr = nt * 0.8;
    l = hypot(ns, nn, nr);
    ns /= l;
    nn /= l;
    nr /= l;
    const wx = ns * ux - nr * uz;
    const wz = ns * uz + nr * ux;
    const far = random();
    flags[0] = rangeCode(shoot ? 14 + 16 * far : 9 + 62 * far * far * far + 10 * lift);
    flags[1] = floor(random() * 255);
    tone[1] = 90 + floor(lift * 150); // how far it stands out: deeper leaves are darker
    const cell = floor(random() * 3.999);
    const cu = (cell % 2) * 0.5;
    const cv = floor(cell / 2) * 0.5;
    const first = batch.count;
    for (let c = 0; c < 4; c++) {
      const e = c === 1 || c === 2 ? 0.5 : -0.5;
      const v = c > 1 ? size : 0;
      const ps = s + ws * e + us * v;
      const pt = t0 + wt * e + ut * v;
      batch.vertex(X(ps, pt), Y(ps, y0 + wy * e + uy * v), Z(ps, pt), wx, nn, wz, cu + (c === 1 || c === 2 ? 0.49 : 0.01), cv + (c > 1 ? 0.01 : 0.49), tone, M.leaf, flags);
    }
    batch.face(first, first + 1, first + 2, first + 3);
  }
}

/** Heap of stones along a line. */
function rubble(batch, piece, ox, oz, width, height, rgb, flags) {
  const f = frame(batch, piece, ox, oz, flags);
  const n = max(1, ceil(f.length / 0.7));
  const k = 7;
  let last = null;
  for (let i = 0; i <= n; i++) {
    const s = (f.length * i) / n;
    const ring = [];
    for (let j = 0; j < k; j++) {
      const a = j / (k - 1);
      const r = piece.run + s;
      const bump = (noise(r * 1.9, j * 1.3) - 0.5) * 0.5 * height;
      const t = (a - 0.5) * width + (noise(r * 2.3 + 40, j) - 0.5) * 0.3;
      const y = height * min(1, (0.5 - abs(a - 0.5)) * 3.4) - 0.12 + bump * (j && j < k - 1 ? 1 : 0.2);
      ring.push(f.vertex(s, y, t, [(noise(r * 2.1, j * 2) - 0.5) * 0.9, 0.8, (a - 0.5) * 1.4 + (noise(r * 1.7, j * 3) - 0.5) * 0.9], r, a * width, rgb, M.rock));
    }
    if (last) for (let j = 0; j + 1 < k; j++) batch.face(last[j], last[j + 1], ring[j + 1], ring[j]);
    last = ring;
  }
}

/**
 * Writes one piece.
 * @param {Batch} batch
 * @param {object} piece { kind, variant (names), ax, ay, az, bx, by, bz, height, run (m along the line), seed }
 * @param {number} tier TIER.near = detailed parts only near the camera, TIER.far = everything else
 */
export function buildPiece(batch, piece, ox, oz, tier) {
  const { kind, variant, seed, height: h } = piece;
  const near = tier === TIER.near;
  const range = rangeCode(RANGE[kind]);
  if (kind === 'hedge') {
    hedge(batch, piece, ox, oz, tier, variant === 'evergreen' ? 0 : 1);
    return;
  }
  // most fences are simple enough to need one model only; it goes into the large cells
  const flags = [range, round(seed * 255), 0, near ? TIER.near : TIER.all];
  if (kind === 'fence_wood' && variant === 'pickets') {
    const f = frame(batch, piece, ox, oz, [range, flags[1], 0, tier]);
    const rgb = piece.white ? [236, 235, 230] : WOODS[floor(seed * 4)];
    if (!near) {
      f.card(0.06, h, rgb, M.pickets);
      return;
    }
    for (const s of f.every(2)) f.post(s, 0.09, h + 0.04, rgb, M.wood, -0.055);
    for (const y of [0.22, h - 0.26]) f.slab(0, f.length, y, y + 0.075, -0.04, -0.012, rgb, M.wood);
    for (const s of f.every(0.11, 0.055)) {
      const a = s - 0.035;
      const b = s + 0.035;
      const o = piece.run;
      const top = h + (noise(o + s, 3) - 0.5) * 0.01;
      const front = [f.vertex(a, 0.06, 0.012, [0, 0, 1], o + a, 0, rgb, M.wood), f.vertex(b, 0.06, 0.012, [0, 0, 1], o + b, 0, rgb, M.wood), f.vertex(b, top - 0.04, 0.012, [0, 0, 1], o + b, top, rgb, M.wood),
        f.vertex(s, top, 0.012, [0, 0, 1], o + s, top, rgb, M.wood), f.vertex(a, top - 0.04, 0.012, [0, 0, 1], o + a, top, rgb, M.wood)];
      const back = [f.vertex(a, 0.06, -0.012, [0, 0, -1], o + a, 0, rgb, M.wood), f.vertex(b, 0.06, -0.012, [0, 0, -1], o + b, 0, rgb, M.wood), f.vertex(b, top - 0.04, -0.012, [0, 0, -1], o + b, top, rgb, M.wood),
        f.vertex(s, top, -0.012, [0, 0, -1], o + s, top, rgb, M.wood), f.vertex(a, top - 0.04, -0.012, [0, 0, -1], o + a, top, rgb, M.wood)];
      for (const [q, w] of [[front, 0], [back, 1]]) {
        batch.face(...(w ? [q[1], q[0], q[4], q[2]] : [q[0], q[1], q[2], q[4]]));
        batch.face(...(w ? [q[2], q[4], q[3]] : [q[4], q[2], q[3]]));
      }
      f.quad([b, 0.06, 0.012], [b, 0.06, -0.012], [b, top - 0.04, -0.012], [b, top - 0.04, 0.012], [1, 0, 0], [[0, 0], [0.02, 0], [0.02, h], [0, h]], rgb, M.wood, [range, flags[1], 0, tier]);
      f.quad([a, 0.06, -0.012], [a, 0.06, 0.012], [a, top - 0.04, 0.012], [a, top - 0.04, -0.012], [-1, 0, 0], [[0, 0], [0.02, 0], [0.02, h], [0, h]], rgb, M.wood, [range, flags[1], 0, tier]);
    }
    return;
  }
  const f = frame(batch, piece, ox, oz, flags);
  if (near) {
    // the small parts that only show close by
    if (kind === 'fence_wood' && variant === 'boards') for (const y of [h * 0.18, h * 0.8]) f.slab(0, f.length, y, y + 0.08, -0.075, -0.015, WOODS[floor(seed * 3)], M.wood);
    return;
  }
  if (kind === 'fence_wood') {
    const rgb = WOODS[floor(seed * (variant === 'boards' ? 3 : 4))];
    if (variant === 'dune') {
      for (const s of f.every(2.5)) f.post(s, 0.08, h + 0.15, WOODS[1], M.wood);
      f.card(-0.1, h, [120, 98, 76], M.paling);
    } else if (variant === 'boards') {
      for (const s of f.every(1.8)) f.post(s, 0.09, h + 0.05, rgb, M.wood);
      f.slab(0, f.length, 0.05, h, -0.015, 0.015, rgb, M.wood, true);
    } else {
      for (const s of f.every(2.4)) f.post(s, 0.12, h + 0.06, rgb, M.wood);
      for (const y of h > 1.05 ? [0.3, 0.62, 0.94] : [0.36, h - 0.18]) f.slab(0, f.length, y, y + 0.11, 0.06, 0.09, rgb, M.wood);
    }
  } else if (kind === 'fence_wire') {
    if (variant === 'pasture') {
      for (const s of f.every(3.6)) f.post(s, 0.09, h + 0.08, WOODS[1], M.wood);
      f.card(0.2, h, [110, 108, 104], M.lattice, 0.05);
    } else {
      const rgb = seed < 0.6 ? [62, 82, 66] : [140, 144, 144];
      for (const s of f.every(2.5)) f.post(s, 0.045, h + 0.05, rgb, M.paint);
      f.card(0.04, h, rgb, M.mesh);
      f.slab(0, f.length, h - 0.004, h + 0.004, -0.004, 0.004, rgb, M.paint);
    }
  } else if (kind === 'fence_metal') {
    if (variant === 'high_security') {
      for (const s of f.every(2.5)) f.post(s, 0.07, h, [138, 142, 142], M.steel);
      f.card(0.03, h, [92, 104, 96], M.mesh);
    } else {
      const rgb = seed < 0.55 ? [34, 38, 38] : [58, 74, 62];
      for (const s of f.every(2)) f.post(s, 0.06, h + 0.04, rgb, M.paint);
      for (const y of [0.14, h - 0.12]) f.slab(0, f.length, y, y + 0.035, -0.018, 0.018, rgb, M.paint);
      f.card(0.08, h, rgb, M.bars);
    }
  } else if (kind === 'wall_brick') {
    const rgb = [[158, 84, 62], [140, 72, 56], [172, 104, 78]][floor(seed * 3)];
    f.slab(0, f.length, -0.4, h - 0.07, -0.12, 0.12, rgb, M.brick, true);
    f.slab(-0.02, f.length + 0.02, h - 0.07, h, -0.155, 0.155, seed < 0.5 ? [150, 146, 138] : rgb.map((c) => c * 0.86), seed < 0.5 ? M.concrete : M.brick, true);
  } else if (kind === 'wall_stone') {
    f.slab(0, f.length, -0.4, h, -0.2, 0.2, [158, 148, 130], M.stone, true);
    f.slab(-0.02, f.length + 0.02, h, h + 0.06, -0.24, 0.24, [146, 138, 124], M.rock, true);
  } else if (kind === 'guard_rail') {
    for (const s of f.every(2)) f.post(s, 0.1, h - 0.06, [150, 154, 156], M.steel, -0.08);
    // W-beam
    const profile = [[0.0, 0], [0.075, 0.05], [0.075, 0.12], [0.02, 0.155], [0.075, 0.19], [0.075, 0.26], [0.0, 0.31]];
    for (let k = 0; k + 1 < profile.length; k++) {
      const [t0, y0] = profile[k];
      const [t1, y1] = profile[k + 1];
      const l = hypot(t1 - t0, y1 - y0);
      const o = h - 0.31;
      f.quad([0, o + y0, t0], [f.length, o + y0, t0], [f.length, o + y1, t1], [0, o + y1, t1], [0, (t0 - t1) / l, (y1 - y0) / l], [[0, y0], [f.length, y0], [f.length, y1], [0, y1]], [172, 176, 178], M.steel);
    }
  } else if (kind === 'dike_edge') rubble(batch, piece, ox, oz, 2.6, 0.3, [120, 114, 106], flags);
  else if (variant === 'timber') for (const s of f.every(0.42)) f.post(s, 0.26, h * (0.8 + hash(piece.run + s) * 0.3), [88, 78, 66], M.wood);
  else rubble(batch, piece, ox, oz, 4.2, h, [104, 100, 96], flags);
}
