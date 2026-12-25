/**
 * Small modelling kit of the street furniture: parts are added to a `Shape` (a template in model space: metres, foot at y = 0,
 * front towards −z), and `Batch` writes many placed templates into the arrays of one mesh, so that a whole block of streets is one draw.
 */

/** Materials of the solid parts, `kind` in the shader (materials.js). */
export const M = Object.freeze({
  paint: 0, steel: 1, wood: 2, brick: 3, stone: 4, glass: 5, concrete: 6, plastic: 7, lamp: 8, sign: 9, mesh: 10, pickets: 11, rock: 12, iron: 13, bars: 14,
  water: 15, signal: 16, fabric: 17, paling: 18, lattice: 19, leaf: 20, hedge: 21, boards: 22,
});

const TAU = Math.PI * 2;

export class Shape {
  constructor() {
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.color = [];
    this.index = [];
    this.rgb = [128, 128, 128];
    this.kind = M.paint;
  }

  get count() { return this.position.length / 3; }

  /** Colour (sRGB 0 … 255) and material of the parts that follow. */
  use(kind, rgb = this.rgb) {
    this.kind = kind;
    this.rgb = rgb;
    return this;
  }

  vertex(x, y, z, nx, ny, nz, u, v) {
    this.position.push(x, y, z);
    this.normal.push(nx, ny, nz);
    this.uv.push(u, v);
    this.color.push(...this.rgb, this.kind);
    return this.count - 1;
  }

  /** Flat quad a b c d, counter-clockwise seen from outside; `uv` = [u0, v0, u1, v1] for the corners a (left bottom) and c. */
  quad(a, b, c, d, uv = null) {
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    if (Math.hypot(...n) < 1e-12) {
      const g = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      n = [g[1] * f[2] - g[2] * f[1], g[2] * f[0] - g[0] * f[2], g[0] * f[1] - g[1] * f[0]];
    }
    const l = Math.hypot(...n) || 1;
    const w = Math.hypot(...e);
    const h = Math.hypot(...f);
    let [u0, v0, u1, v1] = uv ?? [0, 0, w, h];
    // the grain of the scanned wood runs along v: turn it to the long side
    const turned = !uv && w > h && (this.kind === M.wood || this.kind === M.boards);
    if (turned) [u1, v1] = [h, w];
    const i = this.vertex(...a, n[0] / l, n[1] / l, n[2] / l, u0, v0);
    this.vertex(...b, n[0] / l, n[1] / l, n[2] / l, ...(turned ? [u0, v1] : [u1, v0]));
    this.vertex(...c, n[0] / l, n[1] / l, n[2] / l, u1, v1);
    this.vertex(...d, n[0] / l, n[1] / l, n[2] / l, ...(turned ? [u1, v0] : [u0, v1]));
    this.index.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  /** Box around (x, y, z) = middle of its bottom; `bevel` breaks the edges (a thin chamfer that catches the light). */
  box(x, y, z, w, h, d, bevel = 0) {
    const X = w / 2;
    const Z = d / 2;
    const b = Math.min(bevel, w / 3, h / 3, d / 3);
    const at = (sx, sy, sz, ix, iy, iz) => [x + sx * (X - ix * b), y + (sy > 0 ? h - iy * b : iy * b), z + sz * (Z - iz * b)];
    const face = (p, q, r, s) => this.quad(p, q, r, s);
    // six faces, moved in by the chamfer
    face(at(-1, -1, 1, 1, 1, 0), at(1, -1, 1, 1, 1, 0), at(1, 1, 1, 1, 1, 0), at(-1, 1, 1, 1, 1, 0));
    face(at(1, -1, -1, 1, 1, 0), at(-1, -1, -1, 1, 1, 0), at(-1, 1, -1, 1, 1, 0), at(1, 1, -1, 1, 1, 0));
    face(at(1, -1, 1, 0, 1, 1), at(1, -1, -1, 0, 1, 1), at(1, 1, -1, 0, 1, 1), at(1, 1, 1, 0, 1, 1));
    face(at(-1, -1, -1, 0, 1, 1), at(-1, -1, 1, 0, 1, 1), at(-1, 1, 1, 0, 1, 1), at(-1, 1, -1, 0, 1, 1));
    face(at(-1, 1, 1, 1, 0, 1), at(1, 1, 1, 1, 0, 1), at(1, 1, -1, 1, 0, 1), at(-1, 1, -1, 1, 0, 1));
    face(at(-1, -1, -1, 1, 0, 1), at(1, -1, -1, 1, 0, 1), at(1, -1, 1, 1, 0, 1), at(-1, -1, 1, 1, 0, 1));
    if (b > 0) {
      // the upper four and the upright four edges; nobody sees the lower ones
      for (const s of [1, -1]) {
        const l = [at(-s, 1, s, 1, 1, 0), at(s, 1, s, 1, 1, 0), at(s, 1, s, 1, 0, 1), at(-s, 1, s, 1, 0, 1)];
        face(...l);
        const e = [at(s, 1, s, 0, 1, 1), at(s, 1, -s, 0, 1, 1), at(s, 1, -s, 1, 0, 1), at(s, 1, s, 1, 0, 1)];
        face(...e);
        face(at(s, -1, s, 1, 1, 0), at(s, -1, s, 0, 1, 1), at(s, 1, s, 0, 1, 1), at(s, 1, s, 1, 1, 0));
        face(at(s, -1, -s, 0, 1, 1), at(s, -1, -s, 1, 1, 0), at(s, 1, -s, 1, 1, 0), at(s, 1, -s, 0, 1, 1));
      }
    }
    return this;
  }

  /** Surface of revolution around the vertical through (x, z): `profile` = [[radius, y], …] from the bottom up; sharp = flat rings. */
  lathe(x, z, profile, sides, { sharp = false, from = 0, sweep = TAU, squash = 1 } = {}) {
    let run = 0;
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0] = profile[k];
      const [r1, y1] = profile[k + 1];
      const normalAt = (i) => {
        if (sharp) return [y1 - y0, r0 - r1];
        const p = profile[Math.max(0, i - 1)];
        const q = profile[Math.min(profile.length - 1, i + 1)];
        return [q[1] - p[1], p[0] - q[0]];
      };
      const n0 = normalAt(k);
      const n1 = normalAt(k + 1);
      const l0 = Math.hypot(...n0) || 1;
      const l1 = Math.hypot(...n1) || 1;
      const step = Math.hypot(r1 - r0, y1 - y0);
      const first = this.count;
      for (let s = 0; s <= sides; s++) {
        const a = from + (s / sides) * sweep;
        const c = Math.cos(a);
        const d = Math.sin(a) * squash;
        const u = (a - from) * Math.max(r0, r1);
        this.vertex(x + c * r0, y0, z + d * r0, (c * n0[0]) / l0, n0[1] / l0, (d * n0[0]) / l0, u, run);
        this.vertex(x + c * r1, y1, z + d * r1, (c * n1[0]) / l1, n1[1] / l1, (d * n1[0]) / l1, u, run + step);
      }
      for (let s = 0; s < sides; s++) {
        const i = first + s * 2;
        if (r0 > 1e-6) this.index.push(i, i + 1, i + 2);
        if (r1 > 1e-6) this.index.push(i + 1, i + 3, i + 2);
      }
      run += step;
    }
    return this;
  }

  /** Upright (tapered) post with a lid. */
  post(x, y, z, r0, r1, h, sides) {
    this.lathe(x, z, [[r0, y], [r1, y + h]], sides, { sharp: true });
    return this.lathe(x, z, [[r1, y + h], [0, y + h]], sides, { sharp: true });
  }

  /** Round bar through points [[x, y, z], …]. */
  tube(points, radius, sides) {
    const n = points.length;
    let run = 0;
    const rings = [];
    let side = null;
    for (let i = 0; i < n; i++) {
      const p = points[Math.max(0, i - 1)];
      const q = points[Math.min(n - 1, i + 1)];
      const t = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const l = Math.hypot(...t) || 1;
      t.forEach((v, k) => { t[k] = v / l; });
      side ??= Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const e = cross(t, side);
      const m = Math.hypot(...e) || 1;
      e.forEach((v, k) => { e[k] = v / m; });
      const f = cross(e, t);
      side = f;
      if (i) run += Math.hypot(...points[i].map((v, k) => v - points[i - 1][k]));
      rings.push(this.count);
      const r = Array.isArray(radius) ? radius[i] : radius;
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * TAU;
        const d = [0, 1, 2].map((k) => e[k] * Math.cos(a) + f[k] * Math.sin(a));
        this.vertex(points[i][0] + d[0] * r, points[i][1] + d[1] * r, points[i][2] + d[2] * r, ...d, a * r, run);
      }
    }
    for (let i = 0; i + 1 < n; i++) {
      for (let s = 0; s < sides; s++) {
        const a = rings[i] + s;
        const b = rings[i + 1] + s;
        this.index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    return this;
  }

  /** Flat bar of a square cross-section between two points (trusses, frames). */
  bar(a, b, size) {
    return this.tube([a, b], size * 0.707, 4);
  }

  /** Upright plate in the x-y plane, seen from the front (−z) and the back; `outline` = [[x, y], …] counter-clockwise seen from the front's back side. */
  plate(outline, z, thickness, back = { kind: M.steel, rgb: [120, 122, 122] }, uvOf = null) {
    const n = outline.length;
    const cx = outline.reduce((s, p) => s + p[0], 0) / n;
    const cy = outline.reduce((s, p) => s + p[1], 0) / n;
    const side = (at, nz, flip) => {
      const centre = this.vertex(cx, cy, at, 0, 0, nz, ...(uvOf && nz < 0 ? uvOf(cx, cy) : [cx, cy]));
      const first = this.count;
      for (const [x, y] of outline) this.vertex(x, y, at, 0, 0, nz, ...(uvOf && nz < 0 ? uvOf(x, y) : [x, y]));
      for (let i = 0; i < n; i++) {
        const a = first + i;
        const b = first + ((i + 1) % n);
        if (flip) this.index.push(centre, b, a);
        else this.index.push(centre, a, b);
      }
    };
    side(z - thickness / 2, -1, true);
    const { kind, rgb } = this;
    this.use(back.kind, back.rgb);
    side(z + thickness / 2, 1, false);
    for (let i = 0; i < n; i++) {
      const [x0, y0] = outline[i];
      const [x1, y1] = outline[(i + 1) % n];
      this.quad([x0, y0, z + thickness / 2], [x0, y0, z - thickness / 2], [x1, y1, z - thickness / 2], [x1, y1, z + thickness / 2]);
    }
    return this.use(kind, rgb);
  }

  /** Moves / turns / scales everything added since vertex `from` with a function (x, y, z) → [x, y, z]; `turn` does the same with normals. */
  map(from, move, turn = null) {
    for (let i = from; i < this.count; i++) {
      const o = i * 3;
      [this.position[o], this.position[o + 1], this.position[o + 2]] = move(this.position[o], this.position[o + 1], this.position[o + 2]);
      if (turn) [this.normal[o], this.normal[o + 1], this.normal[o + 2]] = turn(this.normal[o], this.normal[o + 1], this.normal[o + 2]);
    }
    return this;
  }

  /** Turns everything since `from` around the vertical through (x, z), clockwise seen from above. */
  turn(from, angle, x = 0, z = 0) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const f = (px, py, pz) => [px * c - pz * s, py, px * s + pz * c];
    return this.map(from, (px, py, pz) => {
      const p = f(px - x, py, pz - z);
      return [p[0] + x, p[1], p[2] + z];
    }, f);
  }

  /** Tilts everything since `from` around the axis through (0, y, z) along x. */
  tilt(from, angle, y = 0, z = 0) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const f = (px, py, pz) => [px, py * c - pz * s, py * s + pz * c];
    return this.map(from, (px, py, pz) => {
      const p = f(px, py - y, pz - z);
      return [px, p[1] + y, p[2] + z];
    }, f);
  }

  move(from, x, y, z) { return this.map(from, (a, b, c) => [a + x, b + y, c + z]); }

  /** Typed arrays, ready to be placed many times. */
  done() {
    let radius = 0;
    let top = 0;
    for (let i = 0; i < this.count; i++) {
      radius = Math.max(radius, Math.hypot(this.position[i * 3], this.position[i * 3 + 2]));
      top = Math.max(top, this.position[i * 3 + 1]);
    }
    return {
      position: new Float32Array(this.position), normal: new Float32Array(this.normal), uv: new Float32Array(this.uv), color: new Uint8Array(this.color.map((c) => Math.round(c))),
      index: new Uint32Array(this.index), count: this.count, radius, top,
    };
  }
}

/**
 * What draws a thing at which distance: the detailed model near the camera, the simple one beyond; or one model up to its range.
 * `beyond` takes over where the detailed model of something large ends.
 */
export const TIER = Object.freeze({ near: 0, far: 1, all: 2, beyond: 3 });
/** Added to the tier of what floats on the sea. */
export const AFLOAT = 4;
/** The farthest range that can be told (m). */
export const FARTHEST = 6500;

/** Growing vertex arrays of placed templates; reused for one cell after the other. */
export class Batch {
  constructor(vertices = 8192) {
    this.index = new Uint32Array(0);
    this.count = 0;
    this.reserve(vertices, vertices * 2);
    this.clear();
  }

  reserve(vertices, indices) {
    const grow = (old, Type, n) => {
      const array = new Type(n);
      if (old) array.set(old.subarray(0, Math.min(old.length, n)));
      return array;
    };
    if (vertices !== this.capacity) {
      this.capacity = vertices;
      this.position = grow(this.position, Float32Array, vertices * 3);
      this.uv = grow(this.uv, Float32Array, vertices * 2);
      this.normal = grow(this.normal, Int8Array, vertices * 4);
      this.color = grow(this.color, Uint8Array, vertices * 4);
      this.info = grow(this.info, Uint8Array, vertices * 4);
    }
    if (indices > this.index.length) this.index = grow(this.index, Uint32Array, indices);
  }

  clear() {
    this.count = 0;
    this.indices = 0;
    this.low = Infinity;
    this.high = -Infinity;
  }

  room(vertices, indices) {
    if (this.count + vertices > this.capacity) this.reserve(Math.max(this.capacity * 2, this.count + vertices), 0);
    if (this.indices + indices > this.index.length) this.reserve(this.capacity, Math.max(this.index.length * 2, this.indices + indices));
  }

  /**
   * @param {object} t template of Shape.done()
   * @param {object} o { x, y, z, rot (clockwise from north), scale | [sx, sy, sz], range (m, where it has faded out), seed 0 … 1,
   *   tint (factor on the colour), sway 0 … 1, tier }
   */
  add(t, { x, y, z, rot = 0, scale = 1, range = FARTHEST, seed = 0, tint = 1, sway = 0, tier = TIER.all }) {
    this.room(t.count, t.index.length);
    const [sx, sy, sz] = typeof scale === 'number' ? [scale, scale, scale] : scale;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const { position, uv, normal, color, info } = this;
    const first = this.count;
    const far = rangeCode(range);
    const id = Math.round(seed * 255);
    const move = Math.round(sway * 255);
    for (let i = 0; i < t.count; i++) {
      const o = (first + i) * 4;
      const p = (first + i) * 3;
      const px = t.position[i * 3] * sx;
      const pz = t.position[i * 3 + 2] * sz;
      position[p] = x + px * c - pz * s;
      position[p + 1] = y + t.position[i * 3 + 1] * sy;
      position[p + 2] = z + px * s + pz * c;
      uv[(first + i) * 2] = t.uv[i * 2];
      uv[(first + i) * 2 + 1] = t.uv[i * 2 + 1];
      const nx = t.normal[i * 3];
      const nz = t.normal[i * 3 + 2];
      normal[o] = Math.round((nx * c - nz * s) * 127);
      normal[o + 1] = Math.round(t.normal[i * 3 + 1] * 127);
      normal[o + 2] = Math.round((nx * s + nz * c) * 127);
      for (let k = 0; k < 3; k++) color[o + k] = Math.min(255, t.color[i * 4 + k] * tint);
      color[o + 3] = t.color[i * 4 + 3];
      info[o] = far;
      info[o + 1] = id;
      info[o + 2] = move;
      info[o + 3] = tier;
    }
    const n = t.index.length;
    for (let i = 0; i < n; i++) this.index[this.indices + i] = first + t.index[i];
    this.count += t.count;
    this.indices += n;
    this.low = Math.min(this.low, y);
    this.high = Math.max(this.high, y + t.top * sy);
  }

  /** A single vertex of the line builders (lines.js), attributes as in `add`. */
  vertex(x, y, z, nx, ny, nz, u, v, rgb, kind, flags) {
    if (this.count >= this.capacity) this.reserve(this.capacity * 2, 0);
    const i = this.count++;
    this.position[i * 3] = x;
    this.position[i * 3 + 1] = y;
    this.position[i * 3 + 2] = z;
    this.uv[i * 2] = u;
    this.uv[i * 2 + 1] = v;
    const o = i * 4;
    this.normal[o] = Math.round(nx * 127);
    this.normal[o + 1] = Math.round(ny * 127);
    this.normal[o + 2] = Math.round(nz * 127);
    this.color[o] = rgb[0];
    this.color[o + 1] = rgb[1];
    this.color[o + 2] = rgb[2];
    this.color[o + 3] = kind;
    this.info[o] = flags[0];
    this.info[o + 1] = flags[1];
    this.info[o + 2] = flags[2];
    this.info[o + 3] = flags[3];
    if (y < this.low) this.low = y;
    if (y > this.high) this.high = y;
    return i;
  }

  face(...corners) {
    if (this.indices + 6 > this.index.length) this.reserve(this.capacity, this.index.length * 2);
    const [a, b, c, d] = corners;
    this.index[this.indices++] = a;
    this.index[this.indices++] = b;
    this.index[this.indices++] = c;
    if (d === undefined) return;
    this.index[this.indices++] = a;
    this.index[this.indices++] = c;
    this.index[this.indices++] = d;
  }
}

/** First part of `info`: where a thing has faded out (m). */
export const rangeCode = (range) => Math.min(255, Math.ceil(Math.sqrt(range / FARTHEST) * 255));
