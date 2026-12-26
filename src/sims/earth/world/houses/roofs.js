/** Roofs: which edges are eaves, verges and ridges, the overhang the surveyed volumes lack, dormers, roof windows, solar panels. */
import { OPENING } from './format.js';
import { STYLE, axes, insideRing, newell } from './parse.js';
import { writeCell } from './facade.js';
import { add, cross, dot, distance, sub, unit } from './mesh.js';

/** The highest roof of the building (or another of its surfaces) at a place, { roof, y }, or null beside it. */
export function roofAt(b, x, z, surfaces = b.roofs) {
  let best = null;
  for (const roof of surfaces) {
    if (Math.abs(roof.n[1]) < 0.05) continue;
    const o = roof.points[0];
    const y = o[1] - ((x - o[0]) * roof.n[0] + (z - o[2]) * roof.n[2]) / roof.n[1];
    if ((!best || y > best.y) && insideRing(roof.ring, ...roof.flat([x, y, z]))) best = { roof, y };
  }
  return best;
}

/** Distance of p from the segment ab. */
function fromSegment(p, a, b) {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(1e-6, dot(ab, ab))));
  return distance(p, add(a, ab, t));
}

/**
 * Adds to every roof surface: `edges` [{ a, b (surveyed corners), oa, ob (with overhang), kind, out, offset, other }] and
 * `outline`, the ring in surface coordinates including the overhang.
 * kind: 'eave' (water runs over it), 'verge' (sloping), 'high' (upper end of a lean-to), 'rim' (flat roof), 'ridge', 'hip',
 * 'valley' (shared with another surface), 'abut' (against a wall or the neighbour)
 */
export function analyseRoofs(b, look, footprints) {
  const ready = b.soffits.length > 0; // the survey already has the overhang
  const canopy = b.style === STYLE.canopy;
  for (const roof of b.roofs) {
    roof.level = roof.n[1] > 0.985;
    roof.edges = roof.points.map((p, i) => {
      const q = roof.points[(i + 1) % roof.points.length];
      const along = unit(sub(q, p));
      const out = cross(along, roof.n); // in the plane, away from the surface
      const edge = { a: p, b: q, along, out, length: distance(p, q), kind: 'verge', offset: 0 };
      const at = (t) => add(p, sub(q, p), t);
      let hits = 0;
      for (const t of [0.15, 0.5, 0.85]) {
        const m = at(t);
        for (const other of b.roofs) {
          if (other === roof) continue;
          let found = false;
          for (let k = 0; k < other.points.length && !found; k++) found = fromSegment(m, other.points[k], other.points[(k + 1) % other.points.length]) < 0.07;
          if (found) { hits++; edge.other = other; break; }
        }
      }
      if (hits >= 2) {
        const c = edge.other.point(...centre(edge.other.ring));
        const convex = dot(sub(c, p), roof.n) < 0;
        edge.kind = !convex ? 'valley' : Math.abs(along[1]) < 0.12 ? 'ridge' : 'hip';
        return edge;
      }
      // it runs into a higher part of the house
      const level = Math.hypot(out[0], out[2]) || 1;
      const under = [0.15, 0.5, 0.85].filter((t) => {
        const p = add(at(t), [out[0] / level, 0, out[2] / level], 0.15);
        return (roofAt(b, p[0], p[2])?.y ?? -Infinity) > p[1] + 0.1;
      });
      const m = at(0.5);
      // a wall goes on above the edge
      const above = add(m, [0, 1, 0], 0.3);
      const near = add(above, out, 0.02);
      const wall = b.walls.some((w) => Math.abs(dot(sub(above, w.points[0]), w.n)) < 0.12 && insideRing(w.ring, ...w.flat(above)));
      const beside = [near[0] + (out[0] / level) * 0.3, near[2] + (out[2] / level) * 0.3];
      if (under.length > 1 || wall || footprints.at(b.x + beside[0], b.z + beside[1], b.y + m[1] - 0.4, b.id)) {
        edge.kind = 'abut';
        return edge;
      }
      edge.kind = roof.level ? 'rim' : Math.abs(along[1]) > 0.1 ? 'verge' : out[1] < 0 ? 'eave' : 'high';
      if (!ready) {
        const { overhang, verge } = look.roof;
        const reach = canopy ? 0 : edge.kind === 'rim' ? 0.03 : edge.kind === 'eave' ? overhang : edge.kind === 'verge' ? verge : verge * 0.8;
        edge.offset = Math.min(reach, 0.2 * Math.sqrt(roof.area)) / Math.max(0.3, level);
      }
      return edge;
    });
    outline(roof);
  }
}

const centre = (ring) => [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];

/** Moves the free edges outwards in the plane of the roof; neighbouring edges meet where their lines cross. */
function outline(roof) {
  const { ring, edges } = roof;
  const n = ring.length;
  roof.outline = ring.map((p, i) => {
    const before = edges[(i + n - 1) % n];
    const after = edges[i];
    if (!before.offset && !after.offset) return p;
    const dir = (e) => [dot(e.along, roof.along), dot(e.along, roof.up)];
    const [ax, ay] = dir(before);
    const [bx, by] = dir(after);
    // outward = right of the direction of travel
    const p1 = [p[0] + ay * before.offset, p[1] - ax * before.offset];
    const p2 = [p[0] + by * after.offset, p[1] - bx * after.offset];
    const d = ax * by - ay * bx;
    if (Math.abs(d) < 0.12) return before.offset > after.offset ? p1 : p2;
    const t = ((p2[0] - p1[0]) * by - (p2[1] - p1[1]) * bx) / d;
    const x = [p1[0] + ax * t, p1[1] + ay * t];
    const most = 2.6 * Math.max(before.offset, after.offset);
    const l = Math.hypot(x[0] - p[0], x[1] - p[1]);
    return l > most ? [p[0] + ((x[0] - p[0]) * most) / l, p[1] + ((x[1] - p[1]) * most) / l] : x;
  });
  edges.forEach((e, i) => {
    e.oa = roof.point(...roof.outline[i]);
    e.ob = roof.point(...roof.outline[(i + 1) % n]);
  });
}

/** Dormers: small houses on the roof with a window of their own. Returns extra walls and roofs like those of the survey. */
export function planDormers(b, look, rnd) {
  const extra = [];
  const chance = b.style === STYLE.oldTown ? 0.4 : b.style === STYLE.detached || b.style === STYLE.row ? 0.24 : b.style === STYLE.apartments || b.style === STYLE.hotel ? 0.35 : 0;
  if (look.pitch < 36 || look.pitch > 62 || b.roofMat === 4 || rnd() > chance) return extra;
  const gabled = look.old ? rnd() < 0.75 : rnd() < 0.35;
  const face = { layer: rnd() < 0.5 ? 'slate' : look.layer, tint: rnd() < 0.5 ? [66, 70, 76] : look.tint };
  if (face.layer !== 'slate') face.tint = look.tint;
  for (const roof of b.roofs) {
    if (roof.level || roof.area < 28) continue;
    const eave = roof.edges.find((e) => e.kind === 'eave' && e.length > 5);
    if (!eave) continue;
    const slope = Math.acos(Math.min(1, roof.n[1]));
    const tan = Math.tan(slope);
    const deep = roof.top - roof.bottom; // length of the slope
    if (deep < 4.2) continue;
    const width = look.old ? 1.35 : 1.6 + rnd() * 1.6;
    const height = 1.35;
    const inward = unit([-roof.n[0], 0, -roof.n[2]]);
    const start = 0.9 + rnd() * 0.5; // horizontal distance of the front from the eave
    const count = Math.min(3, Math.floor(eave.length / (width + 2.4)));
    const rise = gabled ? (width / 2) * 0.85 : 0;
    const back = start + (height + rise) / tan;
    if (back > deep * Math.cos(slope) - 0.25) continue;
    for (let k = 0; k < count; k++) {
      if (count > 1 && rnd() < 0.15) continue;
      const t = (k + 0.5) / count;
      const foot = add(eave.a, sub(eave.b, eave.a), t);
      // all four corners must lie on this surface
      const uv = [-1, 1].flatMap((q) => [start, back].map((d) => roof.flat(add(add(foot, eave.along, (q * width) / 2), add([0, d * tan, 0], inward, d)))));
      if (!uv.every((p) => insideRing(roof.ring, p[0], p[1]))) continue;
      const at = (x, y, d) => add(add([foot[0], foot[1] + start * tan + y, foot[2]], eave.along, x), inward, d);
      const w = width / 2;
      const h = height;
      const s1 = start + h / tan;
      const front = [at(-w, -0.05, start), at(w, -0.05, start), at(w, h, start), ...(gabled ? [at(0, h + rise, start)] : []), at(-w, h, start)];
      extra.push({ wall: true, points: front, face, window: { w: Math.min(width - 0.4, look.old ? 0.85 : 1.9), h: 0.98 } });
      extra.push({ wall: true, points: [at(w, 0, start), at(w, h, s1), at(w, h, start)], face });
      extra.push({ wall: true, points: [at(-w, 0, start), at(-w, h, start), at(-w, h, s1)], face });
      const o = 0.14;
      if (gabled) {
        const drop = o * 0.85;
        const ridge = (d) => at(0, h + rise + 0.02, d);
        const left = (d) => at(-w - o, h - drop, d);
        const right = (d) => at(w + o, h - drop, d);
        const s2 = start + (h - drop) / tan;
        extra.push({ points: [right(start - o), right(s2), ridge(back), ridge(start - o)], roof });
        extra.push({ points: [left(s2), left(start - o), ridge(start - o), ridge(back)], roof });
      } else {
        extra.push({ points: [at(-w - o, h + 0.1, start - 0.2), at(w + o, h + 0.1, start - 0.2), at(w + o, h + 0.14, s1 + 0.1), at(-w - o, h + 0.14, s1 + 0.1)], lid: true });
        extra.push({ wall: true, points: [at(-w - o, h - 0.08, start - 0.2), at(w + o, h - 0.08, start - 0.2), at(w + o, h + 0.1, start - 0.2), at(-w - o, h + 0.1, start - 0.2)], face: { layer: 'slate', tint: [92, 92, 92] } });
      }
      (roof.dormers ??= []).push(roof.flat(at(0, 0, start)));
    }
  }
  return extra;
}

/** Roof windows and solar panels: a grid of cells like that of a wall. */
export function planRoofCells(b, look, rnd) {
  const house = look.house || b.style === STYLE.farm || b.style === STYLE.garage;
  if (look.closed || b.roofMat === 4 || b.roofMat === 7 || b.style === STYLE.church || b.style === STYLE.canopy) return;
  const sunny = rnd() < (b.style === STYLE.hall || b.style === STYLE.barn ? 0.3 : look.fanoe ? 0.05 : look.house ? 0.2 : 0.06);
  const windows = house && look.pitch > 24 && b.style !== STYLE.garage && rnd() < 0.34;
  for (const roof of b.roofs) {
    if (roof.level || roof.dormers || roof.area < 22 || roof.n[1] < 0.42) continue;
    const solar = sunny && roof.n[2] > 0.18 && !roof.holes.length;
    if (!solar && !windows) continue;
    const width = roof.width;
    const deep = roof.top - roof.bottom;
    const bays = solar ? Math.max(1, Math.round(width / 9)) : Math.max(1, Math.round(width / 3.4));
    const bw = width / bays;
    const cells = new Uint8Array(bays * 8);
    let any = false;
    for (let col = 0; col < bays; col++) {
      const x = (col + 0.5) * bw;
      let o;
      if (solar) {
        const nx = Math.min(9, Math.floor((bw - 0.8) / 1.05));
        const ny = Math.min(3, Math.floor((deep - 1.3) / 1.74));
        if (nx < 2 || ny < 1) continue;
        o = { type: OPENING.solar, w: nx * 1.05, h: ny * 1.74, sill: Math.min(5, (deep - ny * 1.74) * 0.6), frame: 2 };
      } else {
        if (rnd() < 0.55) continue;
        o = { type: OPENING.skylight, w: rnd() < 0.5 ? 0.78 : 1.14, h: rnd() < 0.5 ? 1.18 : 1.4, sill: Math.min(5, deep * (0.42 + rnd() * 0.1)), frame: rnd() < 0.8 ? 2 : 1, curtain: rnd() < 0.3 ? 2 : 0 };
      }
      const l = x - o.w / 2 - 0.25;
      const r = x + o.w / 2 + 0.25;
      if (![[l, o.sill - 0.2], [r, o.sill - 0.2], [l, o.sill + o.h + 0.2], [r, o.sill + o.h + 0.2]].every((p) => insideRing(roof.ring, p[0], p[1]))) continue;
      writeCell(cells, col * 8, Math.floor(rnd() * 256), o);
      any = true;
    }
    if (any) roof.grid = { bw, fh: 60, u0: 0, v0: 0, h0: 60, bays, rows: 1, cells };
  }
}

/** Corner points of a planar polygon → what the shell needs to draw it. */
export function facet(points) {
  const n = unit(newell(points));
  const { along, up } = axes(n);
  let u0 = Infinity;
  let v0 = Infinity;
  for (const p of points) {
    u0 = Math.min(u0, dot(p, along));
    v0 = Math.min(v0, dot(p, up));
  }
  const ring = points.map((p) => [dot(p, along) - u0, dot(p, up) - v0]);
  return { n, points, ring, width: Math.max(...ring.map((p) => p[0])), top: Math.max(...ring.map((p) => p[1])) };
}
