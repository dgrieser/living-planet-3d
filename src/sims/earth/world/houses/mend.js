/**
 * Mends the surveyed volumes before they are dressed: walls that stick out above the roof are cut off, and where a roof ends in the
 * air, with neither a wall nor a neighbour below its edge, the missing piece of wall is put in, also the cheeks of the dormers.
 */
import { cross, dot, sub, unit } from './mesh.js';
import { STYLE, insideRing, keepSurvey, surface } from './parse.js';
import { roofAt } from './roofs.js';

const FOOT = -0.5; // the walls of the survey end half a metre below the ground

/** Height of the roof over a corner of a wall: the highest one around it, because walls and roofs do not meet exactly. */
function roofOver(b, q) {
  let y = null;
  for (const [dx, dz] of [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) {
    const found = roofAt(b, q[0] + dx, q[2] + dz);
    if (found && (y === null || found.y > y)) y = found.y;
  }
  return y;
}

function cutWalls(b) {
  b.walls = b.walls.flatMap((w) => {
    const tops = w.points.map((q) => roofOver(b, q));
    const high = w.points.map((q, i) => tops[i] !== null && q[1] > tops[i] + 0.6);
    if (!high.includes(true)) return [w];
    const points = w.points.flatMap((p, i) => {
      const k = (i + 1) % w.points.length;
      const q = w.points[k];
      const own = high[i] ? [p[0], tops[i], p[2]] : p;
      if (high[i] === high[k] || Math.hypot(q[0] - p[0], q[2] - p[2]) < 0.3) return [own];
      // from the end above the roof to where the wall meets it: there is the step of the outline
      const [from, to] = high[i] ? [p, q] : [q, p];
      const steps = Math.min(200, Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) / 0.25));
      for (let n = 1; n < steps; n++) {
        const m = from.map((v, a) => v + ((to[a] - v) * n) / steps);
        const y = roofOver(b, m);
        if (y === null || m[1] > y + 0.15) continue;
        const foot = [m[0], tops[high[i] ? i : k], m[2]];
        return high[i] ? [own, foot, m] : [own, m, foot];
      }
      return [own];
    });
    const cut = surface(w.kind, [points], w.color);
    return cut ? [keepSurvey(w, cut)] : [];
  });
}

/** Does a wall stand under the edge of a roof? `p` lies on the edge, `out` points away from the house. */
function wallBelow(b, p, out, reach) {
  return b.walls.some((w) => {
    if (Math.abs(dot(w.n, out)) < 0.5) return false;
    // from the edge back to the wall, square to the wall
    const d = dot(sub(p, w.points[0]), w.n);
    if (Math.abs(d) > reach) return false;
    return insideRing(w.ring, ...w.flat([p[0] - w.n[0] * d, p[1], p[2] - w.n[2] * d]));
  });
}

function closeRoofs(b, footprints) {
  const inset = b.soffits.length ? 0.3 : 0.01;
  const added = [];
  for (const roof of b.roofs) {
    if (roof.n[1] < 0.2) continue;
    roof.points.forEach((a, i) => {
      const c = roof.points[(i + 1) % roof.points.length];
      const length = Math.hypot(c[0] - a[0], c[2] - a[2]);
      if (length < 0.6) return;
      const out = unit(cross([c[0] - a[0], 0, c[2] - a[2]], [0, 1, 0]));
      // along the edge itself: large surveyed roofs are not quite plane
      const at = (t, back) => [a[0] + (c[0] - a[0]) * t - out[0] * back, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t - out[2] * back];
      /** Where the wall below this place of the edge has to end; null when nothing is missing. */
      const missing = (t) => {
        const m = at(t, 0);
        const [x, z] = [m[0] + out[0] * 0.15, m[2] + out[2] * 0.15];
        const beside = roofAt(b, x, z);
        const [nx, nz] = [b.x + m[0] + out[0] * 0.3, b.z + m[2] + out[2] * 0.3];
        const neighbour = footprints.at(nx, nz, -Infinity, b.id);
        const shared = neighbour && roofAt(neighbour, nx - neighbour.x, nz - neighbour.z);
        const foot = Math.max(beside ? beside.y : FOOT, shared ? shared.y + neighbour.y - b.y : FOOT);
        // a boarded underside: the overhang of a thatched roof or of a veranda
        if (foot > m[1] - 0.7 || roofAt(b, m[0] - out[0] * 0.12, m[2] - out[2] * 0.12, b.soffits)) return null;
        return wallBelow(b, [m[0], m[1] - 0.3, m[2]], out, inset + 0.5) ? null : foot;
      };
      const steps = Math.min(40, Math.ceil(length / 0.5));
      let from = -1;
      let foot = 0;
      for (let k = 0; k <= steps; k++) {
        const f = k < steps ? missing((k + 0.5) / steps) : null;
        if (f !== null && from >= 0 && Math.abs(f - foot) < 0.4) continue;
        if (from >= 0 && ((k - from) * length) / steps > 0.6) {
          const [p, q] = [at(from / steps, inset), at(k / steps, inset)];
          const wall = surface(0, [[[p[0], foot, p[2]], [q[0], foot, q[2]], q, p].filter((v, j, all) => j < 2 || v[1] > all[0][1] + 0.02)], null);
          if (wall) added.push(wall);
        }
        from = f === null ? -1 : k;
        foot = f ?? 0;
      }
    });
  }
  b.walls.push(...added);
  return added.length;
}

/** The cheeks: an edge that runs above one other surface of the same roof is joined to it, whatever its height. */
function closeCheeks(b) {
  const added = [];
  for (const roof of b.roofs) {
    if (roof.n[1] < 0.2) continue;
    roof.points.forEach((a, i) => {
      const c = roof.points[(i + 1) % roof.points.length];
      const length = Math.hypot(c[0] - a[0], c[2] - a[2]);
      if (length < 0.4) return;
      const out = unit(cross([c[0] - a[0], 0, c[2] - a[2]], [0, 1, 0]));
      const at = (t) => a.map((v, k) => v + (c[k] - v) * t - out[k] * 0.04);
      const below = [0.2, 0.5, 0.8].map((t) => {
        const m = at(t);
        const found = roofAt(b, m[0] + out[0] * 0.16, m[2] + out[2] * 0.16);
        return found && found.roof !== roof ? found.roof : null;
      });
      if (!below[0] || below.some((r) => r !== below[0])) return;
      const [o, n] = [below[0].points[0], below[0].n];
      const foot = (p) => o[1] - ((p[0] - o[0]) * n[0] + (p[2] - o[2]) * n[2]) / n[1];
      const [p, q] = [at(0), at(1)];
      const [hp, hq] = [p[1] - foot(p), q[1] - foot(q)];
      if (Math.max(hp, hq) < 0.25 || Math.min(hp, hq) < -0.15) return;
      const m = at(hp > hq ? 0.2 : 0.8);
      if (wallBelow(b, [m[0], (m[1] + foot(m)) / 2, m[2]], out, 0.5)) return;
      const ring = [[p[0], foot(p), p[2]], [q[0], foot(q), q[2]], ...(hq > 0.02 ? [q] : []), ...(hp > 0.02 ? [p] : [])];
      const wall = surface(3, [ring], null);
      if (wall) added.push(wall);
    });
  }
  b.walls.push(...added);
  return added.length;
}

/** Returns how many pieces of wall were missing. */
export function mend(b, footprints) {
  if (b.style === STYLE.canopy || b.style === STYLE.tower || b.style === STYLE.windmill || !b.roofs.length) return 0;
  cutWalls(b);
  return closeRoofs(b, footprints) + closeCheeks(b);
}
