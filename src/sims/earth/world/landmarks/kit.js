/**
 * A small modelling kit for the landmarks: walls with real openings, roofs, turned and extruded parts, collected into one
 * geometry per model. Metres, x to the right (east at rotation 0), y up, z towards the viewer (south).
 */
import * as THREE from 'three/webgpu';

const { ShapeUtils, Vector2 } = THREE;

/**
 * What a face shows; `aLook.w`. sheet, rail = a place in a painted picture of the whole model, the second with see-through gaps;
 * picture = one of the photographed windows of the facade materials; paving = laid or cast ground (`laying`).
 */
export const KIND = Object.freeze({ scan: 0, paint: 1, glass: 2, lamp: 3, metal: 4, sheet: 5, rail: 6, picture: 7, paving: 8, carved: 9 });
/** How paving looks: square slabs, oblong slabs with staggered joints, washed pebbles, asphalt, concrete in long sections, steel grating, broken rock */
export const LAYING = Object.freeze({ square: 0, oblong: 1, pebbles: 2, asphalt: 3, cast: 4, grating: 5, rock: 6 });

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const normalize = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** Where x, z lies along the line from a to b on the ground: share of the way 0 … 1, and distance beside it, m */
export function alongLine(a, b, x, z) {
  const [ux, uz] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(ux, uz);
  const [dx, dz] = [x - a[0], z - a[1]];
  return [(dx * ux + dz * uz) / length ** 2, (dz * ux - dx * uz) / length];
}

/** Outline of an opening, counter-clockwise from the lower left corner; x, y = middle of the sill. `rise`: height of the gable on top */
export function openingOutline({ x, y, w, h, arch = 'flat', rise: gable = w / 2 }, inset = 0, steps = 10) {
  const r = w / 2 - inset;
  const points = [[x - r, y + inset], [x + r, y + inset]];
  if (arch === 'flat') points.push([x + r, y + h - inset], [x - r, y + h - inset]);
  else if (arch === 'gable') {
    const slope = (2 * gable) / w;
    const down = inset * Math.hypot(1, slope); // an even border along the slopes
    points.push([x + r, y + h - down - slope * r], [x, y + h - down], [x - r, y + h - down - slope * r]);
  }
  else if (arch === 'round') {
    const spring = y + h - w / 2;
    for (let i = 0; i <= steps; i++) { const a = (Math.PI * i) / steps; points.push([x + r * Math.cos(a), spring + r * Math.sin(a)]); }
  } else if (arch === 'segment') {
    const rise = w * 0.14;
    const radius = (w * w) / 8 / rise + rise / 2;
    const half = Math.asin(w / 2 / radius);
    for (let i = 0; i <= steps; i++) {
      const a = half - (2 * half * i) / steps;
      points.push([x + Math.sin(a) * (radius * (r / (w / 2))), y + h - rise + (Math.cos(a) - Math.cos(half)) * radius - inset]);
    }
  } else {
    // pointed: two arcs of radius w about the opposite springing points
    const rise = w * 0.866;
    const spring = y + h - rise;
    const n = Math.ceil(steps / 2);
    const apex = Math.acos((w / 2) / (w - inset));
    for (let i = 0; i <= n; i++) { const a = (apex * i) / n; points.push([x - w / 2 + (w - inset) * Math.cos(a), spring + (w - inset) * Math.sin(a)]); }
    for (let i = n - 1; i >= 0; i--) { const a = (apex * i) / n; points.push([x + w / 2 - (w - inset) * Math.cos(a), spring + (w - inset) * Math.sin(a)]); }
  }
  return points;
}

export class Model {
  /** @param {(name: string) => number} layerOf layer of a scanned facade material */
  constructor(layerOf) {
    this.layerOf = layerOf;
    this.position = [];
    this.normal = [];
    this.uv = []; // metres along and up the face, layer
    this.look = []; // albedo (or tint of the scan), kind
    this.index = [];
    this.stack = [new THREE.Matrix4()];
    this.lamps = [];
  }

  /** Runs `build` with everything moved, turned about y (radians, counter-clockwise from above) and scaled. */
  at([x, y, z], turn, build, scale = 1) {
    const m = new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z);
    if (scale !== 1) m.scale(new THREE.Vector3(...(Array.isArray(scale) ? scale : [scale, scale, scale])));
    return this.under(m, build);
  }

  under(matrix, build) {
    this.stack.push(this.stack.at(-1).clone().multiply(matrix));
    build();
    this.stack.pop();
    return this;
  }

  /** A light for the lamp field, in model coordinates */
  lamp(p, kcd, color) {
    const v = new THREE.Vector3(...p).applyMatrix4(this.stack.at(-1));
    this.lamps.push({ x: v.x, y: v.y, z: v.z, kcd, color });
  }

  /**
   * One flat polygon (or smooth, with own normals). `material` = { scan, color, kind }: a scanned surface tinted with `color` (linear albedo
   * the face should have on average; default as scanned) or paint in that colour, or paving with its `laying`. `turned`: the scan lies on its side.
   * `colors`: one per point instead, blended in between.
   */
  face(points, material, { holes = [], normals = null, flip = false, uv = null, colors = null } = {}) {
    const m = this.stack.at(-1);
    const v = new THREE.Vector3();
    const place = (p) => { v.set(...p).applyMatrix4(m); return [v.x, v.y, v.z]; };
    const all = [points, ...holes].map((ring) => ring.map(place));
    let n = [0, 0, 0];
    const ring = all[0];
    // The first and last cross product in a closed fan are zero.
    for (let i = 1; i + 1 < ring.length; i++) {
      const area = cross(sub(ring[i], ring[0]), sub(ring[i + 1], ring[0]));
      n[0] += area[0];
      n[1] += area[1];
      n[2] += area[2];
    }
    n = normalize(n);
    if (flip) n = n.map((c) => -c);
    const flat = Math.abs(n[1]) > 0.999;
    const right = flat ? [1, 0, 0] : normalize(cross([0, 1, 0], n));
    const up = cross(n, right);
    const start = this.position.length / 3;
    const layer = material.scan ? this.layerOf(material.scan) : material.laying ?? -1;
    const kind = material.kind ?? (material.scan ? KIND.scan : KIND.paint);
    const color = material.color ?? [-1, -1, -1];
    const nm = normals && new THREE.Matrix3().getNormalMatrix(m);
    let k = 0;
    for (const r of all) {
      for (const p of r) {
        this.position.push(...p);
        if (normals) { v.set(...normals[k]).applyMatrix3(nm).normalize(); this.normal.push(v.x, v.y, v.z); } else this.normal.push(...n);
        const at = uv ? uv[k] : [dot(p, right), dot(p, up)];
        this.uv.push(...(material.turned ? [at[1], at[0]] : at), layer);
        this.look.push(...(colors?.[k] ?? color), kind);
        k++;
      }
    }
    // The overwhelming majority are triangles or quads. Test the same
    // winding without building a projected Vector2 array for every face.
    if (!holes.length && (ring.length === 3 || ring.length === 4)) {
      const x = dot(ring[0], right), y = dot(ring[0], up);
      let bx = dot(ring[1], right) - x, by = dot(ring[1], up) - y;
      for (let i = 2; i < ring.length; i++) {
        const cx = dot(ring[i], right) - x, cy = dot(ring[i], up) - y;
        const ccw = bx * cy - by * cx > 0;
        this.index.push(start, start + (ccw ? i - 1 : i), start + (ccw ? i : i - 1));
        bx = cx;
        by = cy;
      }
      return this;
    }
    const flat2 = all.map((r) => r.map((p) => new Vector2(dot(p, right), dot(p, up))));
    const triangles = ShapeUtils.triangulateShape(flat2[0], flat2.slice(1));
    const flatAll = flat2.flat();
    for (const [a, b, c] of triangles) {
      const [p, q, s] = [flatAll[a], flatAll[b], flatAll[c]];
      const ccw = (q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x) > 0;
      this.index.push(start + a, ...(ccw ? [start + b, start + c] : [start + c, start + b]));
    }
    return this;
  }

  /** Copies another model to the current place. */
  add(other) {
    const m = this.stack.at(-1);
    const nm = new THREE.Matrix3().getNormalMatrix(m);
    const v = new THREE.Vector3();
    const start = this.position.length / 3;
    for (let i = 0; i < other.position.length; i += 3) {
      v.fromArray(other.position, i).applyMatrix4(m);
      this.position.push(v.x, v.y, v.z);
      v.fromArray(other.normal, i).applyMatrix3(nm).normalize();
      this.normal.push(v.x, v.y, v.z);
      this.uv.push(other.uv[i], other.uv[i + 1], other.uv[i + 2]);
    }
    for (const value of other.look) this.look.push(value);
    for (const i of other.index) this.index.push(start + i);
    return this;
  }

  quad(a, b, c, d, material, options) { return this.face([a, b, c, d], material, options); }

  /** Box between two corners; `skip` = faces left out, of 'x', 'X', 'y', 'Y', 'z', 'Z' (capital = the far side) */
  box([x0, y0, z0], [x1, y1, z1], material, skip = 'y') {
    const p = (x, y, z) => [x, y, z];
    const f = {
      z: [p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0)],
      Z: [p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)],
      x: [p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)],
      X: [p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1)],
      Y: [p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0)],
      y: [p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)],
    };
    for (const [k, q] of Object.entries(f)) if (!skip.includes(k)) this.face(q, material);
    return this;
  }

  /** Smooth rounded forms, scaled independently on the three local axes. */
  oval(center, radii, material, sides = 8) {
    return this.at(center, 0, () => this.turned([[0, -1], [0.71, -0.71], [1, 0], [0.71, 0.71], [0, 1]],
      material, { sides, smooth: true, rounded: true }), radii);
  }

  /** Round timber with sawn ends (unlike open-ended rope and wire). */
  log(a, b, radius, material, sides = 9) {
    const axis = new THREE.Vector3(...sub(b, a));
    const length = axis.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
    return this.under(new THREE.Matrix4().makeRotationFromQuaternion(q).setPosition(...a), () =>
      this.turned([[0, 0], [radius, 0], [radius, length], [0, length]], material, { sides, smooth: true }));
  }

  /** Straight beam of a rectangular section between two points. */
  beam(a, b, width, height, material) {
    const dir = normalize(sub(b, a));
    const side = normalize(Math.abs(dir[1]) > 0.98 ? cross(dir, [0, 0, 1]) : cross(dir, [0, 1, 0]));
    const up = cross(side, dir);
    const o = (p, i, j) => p.map((v, k) => v + side[k] * i * width * 0.5 + up[k] * j * height * 0.5);
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    c.forEach((q, i) => { const r = c[(i + 1) % 4]; this.quad(o(a, ...r), o(a, ...q), o(b, ...q), o(b, ...r), material); });
    this.quad(...[...c].reverse().map((q) => o(b, ...q)), material);
    this.quad(...c.map((q) => o(a, ...q)), material);
    return this;
  }

  /**
   * Outline (x, y) standing in the plane z = 0, facing +z, with openings. Every opening is cut with its reveal and closed by glass, a door or
   * louvres: { x, y, w, h, arch, depth, fill: material, reveal, frame: material, mullions, transoms, surround }. A fill with
   * `at: (x, y) => uv` shows a picture: x, y = 0 … 1 from the lower left corner of the opening.
   * `radius`: the wall is one facet of a round tower and shades smoothly; `along`: where its texture starts.
   */
  wall(outline, material, openings = [], { depth = 0.35, radius = 0, along = 0 } = {}) {
    const to3 = ([x, y], z = 0) => [x, y, z];
    const holes = openings.map((o) => openingOutline(o).reverse());
    const points = [outline, ...holes].flat();
    const round = radius ? { normals: points.map(([x]) => normalize([x, 0, Math.sqrt(Math.max(0.01, radius * radius - x * x))])), uv: points.map(([x, y]) => [x + along, y]) } : {};
    this.face(outline.map((p) => to3(p)), material, { holes: holes.map((h) => h.map((p) => to3(p))), ...round });
    for (const o of openings) {
      const ring = openingOutline(o);
      const deep = o.depth ?? depth;
      const n = ring.length;
      // reveals: smooth around the arch
      for (let i = 0; i < n; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % n];
        this.quad(to3(a), to3(b), to3(b, -deep), to3(a, -deep), i === 0 ? (o.sill ?? o.reveal ?? material) : (o.reveal ?? material));
      }
      const picture = o.fill.at && { uv: ring.map(([x, y]) => o.fill.at((x - o.x) / o.w + 0.5, (y - o.y) / o.h)) };
      this.face(ring.map((p) => to3(p, -deep)), o.fill, picture);
      const frame = o.frame;
      if (frame) {
        const t = o.frameWidth ?? 0.07;
        const inner = openingOutline(o, t);
        const z = -deep + 0.06;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          this.quad(to3(ring[i], z), to3(ring[j], z), to3(inner[j], z), to3(inner[i], z), frame);
          this.quad(to3(inner[i], z), to3(inner[j], z), to3(inner[j], -deep), to3(inner[i], -deep), frame);
        }
        const top = (x) => outlineTop(ring, x);
        for (let i = 1; i <= (o.mullions ?? 0); i++) {
          const x = o.x - o.w / 2 + (o.w * i) / (o.mullions + 1);
          this.box([x - t / 2, o.y, -deep], [x + t / 2, top(x) - t * 0.5, z + 0.01], frame, 'yYz');
        }
        for (let i = 1; i <= (o.transoms ?? 0); i++) {
          const y = o.y + (o.transomAt ?? ((o.arch === 'flat' || !o.arch ? o.h : o.h - o.w * 0.5) * i) / (o.arch === 'flat' || !o.arch ? o.transoms + 1 : o.transoms));
          this.box([o.x - o.w / 2, y - t / 2, -deep], [o.x + o.w / 2, y + t / 2, z], frame, 'xXz');
        }
      }
      if (o.tracery) this.tracery(o, -deep, o.tracery);
      if (o.surround) {
        const { width = 0.22, out = 0.05, material: stone } = o.surround;
        const outer = openingOutline(o, -width);
        const from = o.surround.sill === false ? 1 : 0;
        for (let i = from; i < n; i++) {
          const j = (i + 1) % n;
          this.quad(to3(ring[i], out), to3(outer[i], out), to3(outer[j], out), to3(ring[j], out), stone);
          this.quad(to3(outer[i], out), to3(outer[i]), to3(outer[j]), to3(outer[j], out), stone);
          this.quad(to3(ring[i]), to3(ring[i], out), to3(ring[j], out), to3(ring[j]), stone);
        }
      }
    }
    return this;
  }

  /** Gothic tracery: lancets under a circle. */
  tracery(o, z, stone) {
    const lights = o.lights ?? 2;
    const t = 0.13;
    const rise = o.w * 0.866;
    const spring = o.y + o.h - rise;
    const w = o.w / lights;
    for (let i = 1; i < lights; i++) {
      const x = o.x - o.w / 2 + w * i;
      this.box([x - t / 2, o.y, z], [x + t / 2, spring + w * 0.2, z + 0.16], stone, 'yYz');
    }
    const strip = (outer, inner) => {
      for (let i = 0; i + 1 < outer.length; i++) {
        const [a, b, c, d] = [outer[i], outer[i + 1], inner[i + 1], inner[i]];
        this.quad([...a, z + 0.16], [...b, z + 0.16], [...c, z + 0.16], [...d, z + 0.16], stone);
        this.quad([...d, z + 0.16], [...c, z + 0.16], [...c, z], [...d, z], stone);
        this.quad([...b, z + 0.16], [...a, z + 0.16], [...a, z], [...b, z], stone);
      }
    };
    for (let i = 0; i < lights; i++) {
      const lancet = { x: o.x - o.w / 2 + w * (i + 0.5), y: spring - w * 0.55, w, h: w * 1.35, arch: 'gothic' };
      strip(openingOutline(lancet).slice(1), openingOutline(lancet, t * 0.6).slice(1));
    }
    const radius = o.w * (lights === 2 ? 0.215 : 0.24);
    const cy = spring + rise * (lights === 2 ? 0.52 : 0.5);
    const circle = (r) => Array.from({ length: 17 }, (_, i) => [o.x + Math.cos((i / 8) * Math.PI) * r, cy + Math.sin((i / 8) * Math.PI) * r]);
    strip(circle(radius), circle(radius - t * 0.75));
  }

  /** Surface of revolution about y (or a prism with few `sides`): profile [[radius, y], …] from bottom to top. */
  turned(profile, material, { sides = 24, smooth = sides > 12, rounded = false, start = 0, sweep = Math.PI * 2, tile = null } = {}) {
    // Most turned pieces have hard creases at the profile knots.
    // For rounded castings, share a normal across neighbouring bands.
    const tangents = rounded && profile.map(([r, y], i) => {
      const [a, b] = profile[i - 1] ?? [r, y];
      const [c, d] = profile[i + 1] ?? [r, y];
      return r === 0 ? [0, Math.sign(a - c)] : [d - b, a - c];
    });
    let run = 0;
    for (let k = 0; k + 1 < profile.length; k++) {
      const [r0, y0] = profile[k];
      const [r1, y1] = profile[k + 1];
      const slope = Math.hypot(r1 - r0, y1 - y0);
      const ny = (r0 - r1) / slope;
      const nr = (y1 - y0) / slope;
      for (let i = 0; i < sides; i++) {
        const [a, b] = [start + (sweep * i) / sides, start + (sweep * (i + 1)) / sides];
        const p = (r, y, t) => [Math.sin(t) * r, y, Math.cos(t) * r];
        const n = (t, end) => {
          const [radial, vertical] = rounded ? tangents[k + end] : [nr, ny];
          return [Math.sin(t) * radial, vertical, Math.cos(t) * radial];
        };
        const r = Math.max(r0, r1);
        const corners = [[r0, y0, a], [r0, y0, b], [r1, y1, b], [r1, y1, a]].filter(([q], j, all) => j < 1 || !(q < 1e-6 && all[j - 1][0] < 1e-6));
        const uv = tile === 'own' ? null : corners.map(([, y, t]) => [t * r, run + (y === y0 ? 0 : slope)]);
        this.face(corners.map((c) => p(...c)), material, { normals: smooth ? corners.map((c) => n(c[2], c[1] === y0 ? 0 : 1)) : null, uv: smooth ? uv : null });
      }
      run += slope;
    }
    return this;
  }

  /**
   * Round or many-sided tower wall from (r0, y0) to (r1, y1), one flat facet per side, with openings: { side, …opening } where x is measured
   * from the middle of the facet and y from its foot.
   */
  drum([r0, y0], [r1, y1], material, { sides = 32, start = 0, openings = [], smooth = true, depth = 0.4 } = {}) {
    const step = (Math.PI * 2) / sides;
    const half = Math.tan(step / 2);
    const lean = Math.atan2(r0 - r1, y1 - y0);
    const rise = Math.hypot((r0 - r1) * Math.cos(step / 2), y1 - y0);
    const apothem = Math.cos(step / 2);
    const [w0, w1] = [r0 * apothem * half, r1 * apothem * half];
    for (let i = 0; i < sides; i++) {
      const m = new THREE.Matrix4().makeRotationY(start + i * step)
        .multiply(new THREE.Matrix4().makeTranslation(0, y0, r0 * apothem)).multiply(new THREE.Matrix4().makeRotationX(-lean));
      this.under(m, () => this.wall([[-w0, 0], [w0, 0], [w1, rise], [-w1, rise]], material, openings.filter((o) => o.side === i), { depth, radius: smooth ? (r0 + r1) / 2 : 0, along: i * w0 * 2 }));
    }
    return this;
  }

  /** Tube along points. */
  tube(points, radius, material, sides = 6) {
    for (let k = 0; k + 1 < points.length; k++) {
      const dir = normalize(sub(points[k + 1], points[k]));
      const side = normalize(Math.abs(dir[1]) > 0.98 ? cross(dir, [0, 0, 1]) : cross(dir, [0, 1, 0]));
      const up = cross(side, dir);
      const ring = (p, i) => { const a = (i / sides) * Math.PI * 2; return p.map((v, j) => v + (side[j] * Math.cos(a) + up[j] * Math.sin(a)) * radius); };
      const n = (i) => { const a = (i / sides) * Math.PI * 2; return side.map((v, j) => v * Math.cos(a) + up[j] * Math.sin(a)); };
      for (let i = 0; i < sides; i++) this.face([ring(points[k], i + 1), ring(points[k], i), ring(points[k + 1], i), ring(points[k + 1], i + 1)], material, { normals: [n(i + 1), n(i), n(i), n(i + 1)] });
    }
    return this;
  }

  /** Roof plane with thickness: polygon seen from above, counter-clockwise as seen from outside. */
  slab(points, material, thickness = 0.18, edge = material) {
    this.face(points, material);
    const down = (p) => [p[0], p[1] - thickness, p[2]];
    points.forEach((p, i) => { const q = points[(i + 1) % points.length]; this.quad(down(p), down(q), q, p, edge); });
    this.face([...points].reverse().map(down), edge);
    return this;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 3));
    g.setAttribute('aLook', new THREE.Float32BufferAttribute(this.look, 4));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}

/** Highest point of an outline at x. */
function outlineTop(ring, x) {
  let top = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    if ((a[0] <= x && b[0] >= x) || (b[0] <= x && a[0] >= x)) top = Math.max(top, a[0] === b[0] ? Math.max(a[1], b[1]) : a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]));
  }
  return top;
}

export const vec = { sub, cross, dot, normalize, mix };
