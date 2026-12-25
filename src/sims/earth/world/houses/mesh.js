/** Growing vertex buffers and the few solid shapes the houses are made of. */
import earcut, { deviation } from 'three/src/extras/lib/earcut.js';

/** A typed array that grows. */
export class Column {
  constructor(Type, capacity = 1024) {
    this.array = new Type(capacity);
    this.length = 0;
  }

  /** Makes room for n more values and returns where they start. */
  reserve(n) {
    const at = this.length;
    this.length += n;
    if (this.length > this.array.length) {
      const bigger = new this.array.constructor(Math.max(this.length, this.array.length * 2));
      bigger.set(this.array);
      this.array = bigger;
    }
    return at;
  }

  push(...values) {
    const at = this.reserve(values.length);
    for (let i = 0; i < values.length; i++) this.array[at + i] = values[i];
  }

  finish() { return this.array.slice(0, this.length); }
}

const byte = (x) => Math.max(-127, Math.min(127, Math.round(x * 127)));

/** Vertices with a position, two surface coordinates + one value, a normal; details also a colour. */
export class Mesh {
  constructor({ tint = false } = {}) {
    this.position = new Column(Float32Array, 4096);
    this.coord = new Column(Float32Array, 4096);
    this.normal = new Column(Int8Array, 4096);
    this.tint = tint ? new Column(Uint8Array, 4096) : null;
    this.index = new Column(Uint32Array, 4096);
    this.count = 0;
    this.color = [255, 255, 255, 0];
  }

  vertex(x, y, z, u, v, n, w = 0) {
    this.position.push(x, y, z);
    if (this.tint) {
      this.coord.push(u, v);
      this.tint.push(...this.color);
    } else this.coord.push(u, v, w);
    this.normal.push(byte(n[0]), byte(n[1]), byte(n[2]), 0);
    return this.count++;
  }

  triangle(a, b, c) { this.index.push(a, b, c); }

  /** Four corners, counter-clockwise from outside; (u, v) run along a→b and a→d in metres. */
  quad(a, b, c, d, n = null, u0 = 0, v0 = 0) {
    const normal = n ?? normalOf(a, b, d);
    const du = distance(a, b);
    const dv = distance(a, d);
    const i = this.vertex(...a, u0, v0, normal);
    this.vertex(...b, u0 + du, v0, normal);
    this.vertex(...c, u0 + du, v0 + dv, normal);
    this.vertex(...d, u0, v0 + dv, normal);
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  finish() {
    const index = this.index.finish();
    const out = { position: this.position.finish(), coord: this.coord.finish(), normal: this.normal.finish(), index: this.count < 65536 ? Uint16Array.from(index) : index };
    if (this.tint) out.tint = this.tint.finish();
    return out;
  }
}

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const normalOf = (a, b, c) => unit(cross(sub(b, a), sub(c, a)));

/** Triangles of a polygon with holes; rings of [x, y]. */
export function triangulate(rings) {
  const holes = [];
  let count = 0;
  for (const ring of rings) {
    if (count) holes.push(count);
    count += ring.length;
  }
  const run = (list) => {
    const flat = list.flatMap((ring) => ring.flatMap((p) => [p[0], p[1]]));
    const triangles = earcut(flat, holes.length ? holes : null, 2);
    return { triangles, error: holes.length ? deviation(flat, holes, 2, triangles) : 0 };
  };
  const plain = run(rings);
  if (plain.error < 0.02) return plain.triangles;
  // the hole of a dormer touches the ridge: ear clipping fails unless there is a hair's breadth between them
  const loose = run(rings.map((ring, i) => {
    if (!i) return ring;
    const c = [0, 1].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / ring.length);
    return ring.map((p) => p.slice(0, 2).map((v, k) => v + (c[k] - v) * 0.012));
  }));
  return loose.error < plain.error ? loose.triangles : plain.triangles;
}

/**
 * A box: o = centre of the back face's lower edge, along (unit), out (unit), size along × up × out.
 * `skip` names faces that nobody sees: 'back', 'bottom', 'top'.
 */
export function box(mesh, o, along, out, w, h, d, { skip = '', up = [0, 1, 0] } = {}) {
  const at = (a, b, c) => [o[0] + along[0] * a + up[0] * b + out[0] * c, o[1] + along[1] * a + up[1] * b + out[1] * c, o[2] + along[2] * a + up[2] * b + out[2] * c];
  const x = w / 2;
  mesh.quad(at(-x, 0, d), at(x, 0, d), at(x, h, d), at(-x, h, d));
  mesh.quad(at(x, 0, d), at(x, 0, 0), at(x, h, 0), at(x, h, d));
  mesh.quad(at(-x, 0, 0), at(-x, 0, d), at(-x, h, d), at(-x, h, 0));
  if (!skip.includes('top')) mesh.quad(at(-x, h, d), at(x, h, d), at(x, h, 0), at(-x, h, 0));
  if (!skip.includes('bottom')) mesh.quad(at(-x, 0, 0), at(x, 0, 0), at(x, 0, d), at(-x, 0, d));
  if (!skip.includes('back')) mesh.quad(at(x, 0, 0), at(-x, 0, 0), at(-x, h, 0), at(x, h, 0));
}

/** A tube (or part of one) between two points; `side` and `up` span its section, angles in radians from `side` towards `up`. */
export function tube(mesh, a, b, side, up, radius, { from = 0, to = Math.PI * 2, sides = 7, inside = false, squash = 1 } = {}) {
  const first = mesh.count;
  const length = distance(a, b);
  for (let i = 0; i <= sides; i++) {
    const t = from + ((to - from) * i) / sides;
    const c = Math.cos(t);
    const s = Math.sin(t) * squash;
    const d = [side[0] * c + up[0] * s, side[1] * c + up[1] * s, side[2] * c + up[2] * s];
    const n = unit(inside ? [-d[0], -d[1], -d[2]] : d);
    mesh.vertex(a[0] + d[0] * radius, a[1] + d[1] * radius, a[2] + d[2] * radius, radius * t, 0, n);
    mesh.vertex(b[0] + d[0] * radius, b[1] + d[1] * radius, b[2] + d[2] * radius, radius * t, length, n);
  }
  // which way round is outside depends on the handedness of (side, up, a→b)
  const turn = dot(cross(side, up), sub(b, a)) > 0 !== inside;
  for (let i = 0; i < sides; i++) {
    const k = first + i * 2;
    if (turn) mesh.index.push(k, k + 2, k + 3, k, k + 3, k + 1);
    else mesh.index.push(k, k + 3, k + 2, k, k + 1, k + 3);
  }
}
