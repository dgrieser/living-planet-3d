/** Reads the buildings of a chunk (tools/earth-pipeline/PRODUCTS.md) into walls and roofs with their own flat coordinates. */
import { cross, dot, sub, unit } from './mesh.js';

export const STYLE = Object.freeze({
  generic: 0, detached: 1, row: 2, apartments: 3, oldTown: 4, timber: 5, farm: 6, barn: 7, garage: 8, hall: 9, office: 10, shop: 11, church: 12,
  tower: 13, greenhouse: 14, skipper: 15, summer: 16, hotel: 17, windmill: 18, harbour: 19, canopy: 20,
});

/** Random numbers of one building: always the same ones. */
export function randomOf(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Twice the area vector of a ring. */
export function newell(ring) {
  const n = [0, 0, 0];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

/** Drops repeated and collinear corners. */
function clean(ring) {
  let out = ring.filter((p, i) => {
    const q = ring[(i + ring.length - 1) % ring.length];
    return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 0.03;
  });
  // needles: the outline runs to a point and back along the same line
  for (let i = 0; i < out.length && out.length > 3;) {
    const u = sub(out.at(i - 1), out[i]);
    const v = sub(out[(i + 1) % out.length], out[i]);
    const width = Math.hypot(...cross(u, v)) / Math.max(Math.hypot(...u), Math.hypot(...v));
    if (dot(u, v) > 0 && width < 0.12 && width < 0.05 * Math.min(Math.hypot(...u), Math.hypot(...v))) {
      out = out.filter((p, k) => k !== i);
      i = Math.max(0, i - 2);
    } else i++;
  }
  return out.filter((p, i) => {
    const a = out[(i + out.length - 1) % out.length];
    const b = out[(i + 1) % out.length];
    const u = sub(p, a);
    const v = sub(b, p);
    return Math.hypot(...cross(u, v)) > 0.004 * Math.hypot(...u) * Math.hypot(...v) || dot(u, v) < 0;
  });
}

/** Axes of a surface with the outward normal n: `along` runs level to the right seen from outside, `up` along the surface. */
export function axes(n) {
  const l = Math.hypot(n[0], n[2]);
  const along = l > 0.02 ? [n[2] / l, 0, -n[0] / l] : [1, 0, 0];
  return { along, up: cross(n, along) };
}

/** Is (x, y) inside the ring of [x, y]? */
export function insideRing(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function surface(kind, rings, color) {
  const outer = clean(rings[0]);
  if (outer.length < 3) return null;
  const vector = newell(outer);
  const area = Math.hypot(...vector) / 2;
  if (area < 0.02) return null;
  let n = unit(vector);
  if (kind === 0 || kind === 3) n = unit([n[0], 0, n[2]]);
  const { along, up } = axes(n);
  // origin: the left end; walls keep their height above the building's base as v
  let u0 = Infinity;
  let v0 = Infinity;
  for (const p of outer) {
    u0 = Math.min(u0, dot(p, along));
    v0 = Math.min(v0, dot(p, up));
  }
  if (kind === 0 || kind === 3) v0 = 0;
  const offset = dot(outer[0], n);
  const flat = (p) => [dot(p, along) - u0, dot(p, up) - v0];
  const point = (u, v, out = 0) => [
    along[0] * (u + u0) + up[0] * (v + v0) + n[0] * (offset + out),
    along[1] * (u + u0) + up[1] * (v + v0) + n[1] * (offset + out),
    along[2] * (u + u0) + up[2] * (v + v0) + n[2] * (offset + out),
  ];
  const ring = outer.map(flat);
  const holes = rings.slice(1).map((r) => clean(r).map(flat)).filter((r) => r.length > 2);
  let width = 0;
  let top = -Infinity;
  let bottom = Infinity;
  for (const p of ring) {
    width = Math.max(width, p[0]);
    top = Math.max(top, p[1]);
    bottom = Math.min(bottom, p[1]);
  }
  return { kind, color, raw: rings[0], n, along, up, ring, holes, points: outer, point, flat, width, top, bottom, area };
}

/** A coplanar repair keeps the photo in building coordinates. Window offsets
 * are local to the original left edge and must move to the new origin. */
export function keepSurvey(before, after) {
  if (!after || !before.survey) return after;
  after.survey = before.survey;
  if (before.bays) {
    const [count, pitch, start] = before.bays;
    after.bays = [count, pitch, after.flat(before.point(start, 0))[0]];
  }
  return after;
}

// Some surveyed gable trims continue past the ridge. A separate
// triangular filler connects the two overshooting corners to the true
// ridge vertex. Bring both corners of the strip back to that vertex,
// preserving the thickness of the reed, and discard the collapsed filler.
function fitGables(b) {
  const tips = [];
  for (const f of b.soffits) {
    if (f.points.length !== 3) continue;
    const [high, low, ridge] = [...f.points].sort((a, c) => c[1] - a[1]);
    if (high[1] < b.ridge + 0.3 || Math.hypot(high[0] - low[0], high[2] - low[2]) > 0.05) continue;
    if (b.roofs.some((r) => r.points.some((p) => Math.hypot(...sub(p, ridge)) < 0.06))) tips.push({ high, low, ridge });
  }
  if (!tips.length) return;
  b.soffits = b.soffits.flatMap((f) => {
    let changed = false;
    const points = f.points.map((p) => {
      for (const { high, low, ridge } of tips) {
        if (p === high || p === low || Math.hypot(...sub(p, high)) < 0.03 || Math.hypot(...sub(p, low)) < 0.03) {
          changed = true;
          return [ridge[0], ridge[1] + p[1] - high[1], ridge[2]];
        }
      }
      return p;
    });
    if (!changed) return [f];
    const repaired = surface(4, [points, ...f.holes.map((h) => h.map((q) => f.point(...q)))], f.color);
    return repaired ? [keepSurvey(f, repaired)] : [];
  });
}

/**
 * Single corners of the surveyed roofs that shoot metres into the air: the corner sits at the height of the eave in the neighbouring
 * surface, and the roof runs to it as a needle. Returns the faces without them.
 */
function withoutSpikes(faces) {
  const roofs = faces.filter((f) => f.kind === 1 || f.kind === 2);
  const near = (p, q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 0.15;
  const spikes = [];
  for (const f of roofs) {
    f.raw.forEach((p, i) => {
      const before = sub(f.raw.at(i - 1), p);
      const after = sub(f.raw[(i + 1) % f.raw.length], p);
      if (before[1] > -2.4 || after[1] > -2.4 || dot(unit(before), unit(after)) < 0.985) return;
      const right = roofs.filter((r) => r !== f).flatMap((r) => r.points).find((q) => near(p, q) && q[1] < p[1] - 2.4);
      if (right) spikes.push({ p, drop: p[1] - right[1] });
    });
  }
  if (!spikes.length) return faces;
  return faces.flatMap((f) => {
    const hit = (q) => spikes.find((s) => near(s.p, q) && Math.abs(q[1] - s.p[1]) < 0.6);
    if (!f.points.some(hit)) return [f];
    // the edge boards of a needle run across the gable
    if (f.kind === 4 && f.points.length > 3) return [];
    const points = f.kind === 4 ? f.points.map((q) => (hit(q) ? [q[0], q[1] - hit(q).drop, q[2]] : q)) : f.points.filter((q) => !hit(q));
    const mended = points.length > 2 && surface(f.kind, [points, ...f.holes.map((h) => h.map((q) => f.point(...q)))], f.color);
    return mended ? [keepSurvey(f, mended)] : [];
  });
}

/**
 * Standard roofs of the official model that slope from the ridge of a tall house down to the pavement: the house has a lower part
 * there, which the model does not know. The plane is laid flatter, so that a wall with a storey or more remains below it.
 */
function liftRoofs(b) {
  if ([STYLE.garage, STYLE.canopy, STYLE.church, STYLE.tower, STYLE.greenhouse].includes(b.style)) return;
  for (let k = 0; k < b.roofs.length; k++) {
    const roof = b.roofs[k];
    const ys = roof.points.map((p) => p[1]);
    const top = Math.max(...ys);
    const low = Math.min(...ys);
    if (roof.kind !== 1 || low > 1.4 + b.slope * 0.5 || top - low < 4.2 || roof.n[1] > 0.9 || roof.n[1] < 0.5) continue;
    const slope = Math.sqrt(1 - roof.n[1] ** 2) / roof.n[1];
    const run = (top - low) / slope;
    const factor = Math.min(0.62, (Math.tan(0.66) * run) / (top - low), (top - 2.7 - b.slope * 0.5) / (top - low));
    const on = (p) => Math.abs(dot(sub(p, roof.points[0]), roof.n)) < 0.06;
    const lift = (p) => [p[0], top - (top - p[1]) * factor, p[2]];
    // other roof surfaces may only touch its upper edge
    if (b.roofs.some((r) => r !== roof && r.points.some((p) => p[1] < top - 0.3 && roof.points.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 0.1)))) continue;
    const old = roof.points;
    b.walls = b.walls.map((w) => {
      const touches = (p) => on(p) && old.some((q, i) => onSegment(p, q, old[(i + 1) % old.length]));
      if (!w.points.some(touches)) return w;
      const raised = surface(w.kind, [w.points.map((p) => (touches(p) ? lift(p) : p))], w.color);
      return keepSurvey(w, raised) ?? w;
    });
    b.roofs[k] = surface(roof.kind, [old.map(lift), ...roof.holes.map((h) => h.map((q) => lift(roof.point(...q))))], roof.color) ?? roof;
    b.eave = Math.max(b.eave, Math.min(...b.roofs[k].points.map((p) => p[1])));
  }
}
/** Lies p on the segment ab (5 cm)? */
function onSegment(p, a, b) {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(1e-6, dot(ab, ab))));
  return Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t, p[2] - a[2] - ab[2] * t) < 0.05;
}

/** @returns {object[]} the buildings of the chunk; walls, roofs in metres relative to the building's origin */
export function readBuildings({ meta, data: s }) {
  const list = [];
  const chimneys = new Map();
  for (let c = 0; c < (s.cOwner?.length ?? 0); c++) {
    if (!chimneys.has(s.cOwner[c])) chimneys.set(s.cOwner[c], []);
    chimneys.get(s.cOwner[c]).push([s.cTop[c * 3], s.cTop[c * 3 + 1], s.cTop[c * 3 + 2]]);
  }
  const bumps = new Map();
  for (let d = 0; d < (s.dOwner?.length ?? 0); d++) {
    const [x, z, wide, back, low, high] = s.dAt.subarray(d * 6, d * 6 + 6);
    if (!bumps.has(s.dOwner[d])) bumps.set(s.dOwner[d], []);
    bumps.get(s.dOwner[d]).push({ x, z, wide, back, low, high });
  }
  for (let i = 0; i < meta.count; i++) {
    const b = {
      id: i, x: s.bx[i], y: s.by[i], z: s.bz[i], slope: s.bGroundMax[i] - s.by[i], eave: s.bEave[i], ridge: s.bRidge[i], style: s.bStyle[i], use: s.bFunction[i], year: s.bYear[i],
      floors: Math.max(1, s.bFloors[i]), wallMat: s.bWallMat[i], wallColor: [...s.bWallColor.subarray(i * 3, i * 3 + 3)], roofMat: s.bRoofMat[i], seed: s.bSeed[i], flags: s.bFlags[i],
      name: meta.names[s.bName[i]] ?? null, chimneys: chimneys.get(i) ?? null, bumps: bumps.get(i) ?? [], walls: [], roofs: [], soffits: [],
    };
    const faces = [];
    for (let k = s.bFirstSurf[i]; k < s.bFirstSurf[i] + s.bSurfCount[i]; k++) {
      const rings = [];
      for (let r = s.sFirstRing[k]; r < s.sFirstRing[k] + s.sRingCount[k]; r++) {
        const ring = [];
        for (let v = s.rFirstVert[r]; v < s.rFirstVert[r] + s.rCount[r]; v++) ring.push([s.v[v * 3] * 0.02, s.v[v * 3 + 1] * 0.02, s.v[v * 3 + 2] * 0.02]);
        rings.push(ring);
      }
      const color = [...s.sColor.subarray(k * 3, k * 3 + 3)];
      const face = surface(s.sKind[k], rings, color[0] + color[1] + color[2] ? color : null);
      if (face && s.sSurvey?.[k * 9 + 8] && s.sBounds) {
        face.survey = { uv: s.sSurvey.subarray(k * 9, k * 9 + 9), bounds: s.sBounds.subarray(k * 4, k * 4 + 4) };
        if (s.sBays?.[k * 3]) face.bays = s.sBays.subarray(k * 3, k * 3 + 3);
      }
      if (face) faces.push(face);
    }
    for (const face of withoutSpikes(faces)) (face.kind === 4 ? b.soffits : face.kind === 1 || face.kind === 2 ? b.roofs : b.walls).push(face);
    if (b.roofs.length) b.ridge = Math.max(...b.roofs.flatMap((r) => r.points.map((p) => p[1])));
    if (b.soffits.length && b.roofs.length) fitGables(b);
    if (!b.soffits.length) liftRoofs(b);
    list.push(b);
  }
  return list;
}

/**
 * Which building covers a place? Footprints in squares of 32 m, from the outlines of all roof surfaces: the lines between two of
 * them are crossed twice and cancel out. (The walls do not close the outline where a house stands against its neighbour.)
 */
export function createFootprints(buildings) {
  const SIZE = 32;
  const cells = new Map();
  const edges = buildings.map((b) => {
    if (b.style === STYLE.canopy) return null;
    const list = [];
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const roof of b.roofs) {
      for (const points of [roof.points, ...roof.holes.map((h) => h.map((q) => roof.point(...q)))]) {
        for (let i = 0; i < points.length; i++) {
          const [ax, , az] = points[i];
          const [bx, , bz] = points[(i + 1) % points.length];
          list.push(ax + b.x, az + b.z, bx + b.x, bz + b.z);
          bounds[0] = Math.min(bounds[0], ax + b.x);
          bounds[1] = Math.min(bounds[1], az + b.z);
          bounds[2] = Math.max(bounds[2], ax + b.x);
          bounds[3] = Math.max(bounds[3], az + b.z);
        }
      }
    }
    if (list.length < 12) return null;
    for (let cz = Math.floor(bounds[1] / SIZE); cz <= Math.floor(bounds[3] / SIZE); cz++) {
      for (let cx = Math.floor(bounds[0] / SIZE); cx <= Math.floor(bounds[2] / SIZE); cx++) {
        const key = cz * 256 + cx;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(b.id);
      }
    }
    return { list, bounds };
  });
  const covers = (id, x, z) => {
    const { list, bounds } = edges[id];
    if (x < bounds[0] || z < bounds[1] || x > bounds[2] || z > bounds[3]) return false;
    let inside = false;
    for (let i = 0; i < list.length; i += 4) {
      const az = list[i + 1];
      const bz = list[i + 3];
      if (az > z !== bz > z && x < ((list[i + 2] - list[i]) * (z - az)) / (bz - az) + list[i]) inside = !inside;
    }
    return inside;
  };
  return {
    edges,
    /** the building (not `self`) that stands at (x, z) and is higher than y, or null */
    at(x, z, y = -Infinity, self = -1) {
      for (const id of cells.get(Math.floor(z / SIZE) * 256 + Math.floor(x / SIZE)) ?? []) {
        const b = buildings[id];
        if (id !== self && b.y + (b.eave + b.ridge) / 2 > y && covers(id, x, z)) return b;
      }
      return null;
    },
    /** Tables for the main thread: building bounds and edges, relative to the chunk. */
    pack() {
      const bounds = [];
      const first = [0];
      const all = [];
      edges.forEach((e, id) => {
        if (!e || buildings[id].open) return;
        bounds.push(...e.bounds);
        for (const v of e.list) all.push(v);
        first.push(all.length / 4);
      });
      return { bounds: Float32Array.from(bounds), first: Uint32Array.from(first), edges: Float32Array.from(all) };
    },
  };
}

/**
 * `b.ground(x, z)`: height of the terrain beside a building above its base. The survey only gives the lowest and the highest
 * ground below each footprint; the lie of the land between them follows from the buildings around it.
 */
export function estimateGround(buildings) {
  const SIZE = 80;
  const cells = new Map();
  const keyOf = (x, z) => Math.floor(z / SIZE) * 256 + Math.floor(x / SIZE);
  for (const b of buildings) {
    const key = keyOf(b.x, b.z);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(b);
  }
  for (const b of buildings) {
    let [xx, xz, zz, xh, zh] = [40, 0, 40, 0, 0];
    const own = b.y + b.slope / 2;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const q of cells.get(keyOf(b.x + dx * SIZE, b.z + dz * SIZE)) ?? []) {
          const x = q.x - b.x;
          const z = q.z - b.z;
          const d = x * x + z * z;
          if (d > SIZE * SIZE || q === b) continue;
          const w = 1 / (1 + d / 900);
          const h = q.y + q.slope / 2 - own;
          xx += w * x * x;
          xz += w * x * z;
          zz += w * z * z;
          xh += w * x * h;
          zh += w * z * h;
        }
      }
    }
    const det = xx * zz - xz * xz;
    const gx = (xh * zz - zh * xz) / det;
    const gz = (zh * xx - xh * xz) / det;
    b.ground = (x, z) => Math.max(0, Math.min(b.slope, b.slope / 2 + gx * x + gz * z));
  }
}
