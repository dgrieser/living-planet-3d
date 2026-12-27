/**
 * The dormers of the thatched houses of Fanø ("kviste"): a small upright field with a window stands on the slope and the reed runs over
 * it in a low wave. The survey measured where they are, how wide and how high; the slope below stays closed, the dormer lies on it.
 *
 * Coordinates: x along the eave from the middle of the dormer, y above the base of the house, s from the eave up into the roof (level, m).
 */
import { DOORS, OPENING } from './format.js';
import { roofLook } from './look.js';
import { roofAt } from './roofs.js';
import { add, distance, triangulate, unit } from './mesh.js';

const WHITE = [228, 226, 218];
const REED = 0.27;
const FRONT = 0.3; // how far the reed hangs over the window

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const shade = (c, k) => c.map((v) => clamp(Math.round(v * k), 1, 255));

/** A gable over a door rises right at the eave, a dormer only further up the slope. */
export const overDoor = (bump) => bump.low > 0.4;

/** Fills `b.kviste`; the round gable over the door (arch.js) is planned already. */
export function planKviste(b, look, rnd) {
  if (b.roofMat !== 4) return [];
  const list = [];
  const share = rnd();
  const field = share < 0.62 ? WHITE : share < 0.86 ? shade(hex(DOORS[look.door] ?? DOORS[3]), 1.15) : look.tint;
  for (const bump of b.bumps) {
    if (bump.wide > 4.2) continue;
    // a hand's breadth inside the eave, to be on the roof
    const found = b.roofs.find((roof) => {
      if (roof.level) return false;
      const inward = unit([-roof.n[0], 0, -roof.n[2]]);
      return roofAt(b, bump.x + inward[0] * 1.6, bump.z + inward[2] * 1.6)?.roof === roof && roof.edges.some((e) => e.kind === 'eave' && near(e, bump));
    });
    if (!found) continue;
    const { n } = found;
    const flat = Math.hypot(n[0], n[2]);
    const slope = flat / n[1];
    if (slope < 0.6) continue;
    const out = [n[0] / flat, 0, n[2] / flat];
    const along = [out[2], 0, -out[0]];
    const o = found.points[0];
    const height = o[1] - ((bump.x - o[0]) * n[0] + (bump.z - o[2]) * n[2]) / n[1]; // of the slope at the eave
    const point = (x, y, s) => [bump.x + along[0] * x - out[0] * s, y, bump.z + along[2] * x - out[2] * s];
    // beside the gable of the door there is no room for the wave of a second one
    if (b.arches.some((a) => {
      const p = a.point(0, 0, 0);
      return a.roof === found && Math.hypot(p[0] - bump.x, p[2] - bump.z) < 2.7;
    })) continue;
    const half = clamp(bump.wide * 0.4, 0.68, 1.35);
    const swell = half + 0.72;
    const tall = clamp(bump.high + 0.12, 0.86, 1.12); // of the field
    const start = clamp(bump.back + 0.35, 0.95, 1.7);
    const depth = (tall + REED) / Math.max(0.3, slope - 0.14) + 0.45;
    const fits = [-swell, 0, swell].every((x) => [start - 0.2, start + depth].every((s) => {
      const p = point(x, 0, s);
      return roofAt(b, p[0], p[2])?.roof === found;
    }));
    if (!fits) continue;
    list.push({ roof: found, point, out, along, slope, half, swell, tall, start, depth, foot: height + start * slope, field });
  }
  return list;
}

/** Is the place at this edge? */
function near(e, bump) {
  const [ax, az] = [e.b[0] - e.a[0], e.b[2] - e.a[2]];
  const l = Math.hypot(ax, az) || 1;
  const t = ((bump.x - e.a[0]) * ax + (bump.z - e.a[2]) * az) / l;
  return t > 0 && t < l && Math.abs((bump.x - e.a[0]) * az - (bump.z - e.a[2]) * ax) / l < 1;
}

/** @param {(mesh, color, layer: string, opening?, width?) => void} paint sets colour, scanned layer and window of the next shapes */
export function buildKvist(mesh, b, look, dormer, paint) {
  const { roof, point, out, along, slope, half, swell, tall, start, depth, foot, field } = dormer;
  const own = roofLook(b, roof);
  const inward = out.map((v) => -v);
  /** Upper edge of the field: nearly level, falling off steeply at the sides. */
  const inner = (x) => foot + tall * Math.max(0, 1 - Math.abs(x / half) ** 2.6) ** 0.62;
  /** Top of the reed above the field. */
  const crest = (x) => foot - 0.12 + (tall + REED + 0.12) * Math.max(0, Math.cos((Math.PI * clamp(x, -swell, swell)) / (2 * swell))) ** 1.35;
  const under = (s) => foot + (s - start) * slope;
  const top = (x, s) => {
    const [a, c] = [crest(x) + (s - start) * 0.14, under(s)];
    const k = 0.22 * clamp((crest(x) - foot) / tall, 0, 1);
    return 0.5 * (a + c + Math.sqrt((a - c) ** 2 + k * k));
  };

  // --- the wave of reed
  const X = 14;
  const S = 6;
  const front = start - FRONT;
  paint(mesh, shade(own.tint, 0.97), own.scan ?? 'thatch');
  const first = mesh.count;
  for (let i = 0; i <= X; i++) {
    const x = (i / X - 0.5) * 2 * swell;
    let v = 0;
    let before = null;
    for (let j = 0; j <= S; j++) {
      const s = front + (depth + FRONT) * (j / S) ** 1.2;
      const rim = i === 0 || i === X || j === S;
      const p = point(x, top(x, s) + (rim ? -0.04 : 0.012) - (j === 0 ? 0.04 : 0), s);
      if (before) v += distance(p, before);
      before = p;
      const e = 0.06;
      const normal = unit(add(add([0, 1, 0], along, -(top(x + e, s) - top(x - e, s)) / (2 * e)), inward, -(top(x, s + e) - top(x, s - e)) / (2 * e)));
      mesh.vertex(...p, x, v, normal);
    }
  }
  for (let i = 0; i < X; i++) {
    for (let j = 0; j < S; j++) {
      const k = first + i * (S + 1) + j;
      mesh.index.push(k, k + S + 1, k + S + 2, k, k + S + 2, k + 1);
    }
  }
  // its cut edge, and the underside back to the field
  const xs = [-swell, -(swell + half) / 2];
  for (let i = 0; i <= 12; i++) xs.push(-half * Math.cos((Math.PI * i) / 12));
  xs.push((swell + half) / 2, swell);
  const low = (x) => (Math.abs(x) < half ? Math.max(inner(x), under(front) - 0.02) : under(front) - 0.02);
  for (let i = 0; i < xs.length - 1; i++) {
    const [p, q] = [xs[i], xs[i + 1]];
    const lip = (x) => Math.max(top(x, front) - 0.03, low(x) + 0.01);
    paint(mesh, shade(own.tint, 0.84), 'thatch');
    mesh.quad(point(p, low(p), front + 0.05), point(q, low(q), front + 0.05), point(q, lip(q), front), point(p, lip(p), front));
    if (Math.abs(p + q) / 2 > half) continue;
    paint(mesh, shade(own.tint, 0.5), 'thatch');
    mesh.quad(point(p, inner(p), start), point(q, inner(q), start), point(q, low(q), front + 0.05), point(p, low(p), front + 0.05));
  }

  // --- the field with its window
  const wide = half > 0.98 ? 1.5 : Math.min(1.02, half * 1.42);
  const high = Math.min(0.78, tall - 0.22);
  const ring = [[-half, foot - 0.12], [half, foot - 0.12]];
  for (let i = 0; i <= 12; i++) {
    const x = half * Math.cos((Math.PI * i) / 12);
    ring.push([x, inner(x) + 0.015]);
  }
  const boarded = field !== WHITE && field !== look.tint;
  paint(mesh, field, boarded ? 'wood_planks' : field === WHITE ? 'plaster_smooth' : look.layer);
  const from = mesh.count;
  for (const [x, y] of ring) mesh.vertex(...point(x, y, start), x, y, out);
  for (const i of triangulate([ring])) mesh.index.push(from + i);
  paint(mesh, field === look.tint ? WHITE : field, 'plaster_smooth', { type: OPENING.window, w: wide, h: high, sill: 0.03, sashes: wide > 1.2 ? 3 : 2, muntins: look.window.muntins, frame: look.window.frame, curtain: 1 }, wide + 0.1);
  const y = foot + 0.03;
  const s = start - 0.03;
  mesh.quad(point(-wide / 2 - 0.05, y, s), point(wide / 2 + 0.05, y, s), point(wide / 2 + 0.05, y + high + 0.08, s), point(-wide / 2 - 0.05, y + high + 0.08, s));
}
