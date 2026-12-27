/**
 * The parts of a house that stick out of its walls and roofs. Middle level: boards and undersides of the roof overhang, chimneys,
 * parapets, balconies, posts of canopies. Near level: gutters, downpipes, ridge tiles, sills, steps, porches, awnings, shutters.
 */
import { DOORS, FINISH, OPENING, SIGN_ROWS, SIGNS } from './format.js';
import { STYLE, insideRing, randomOf } from './parse.js';
import { signColumns, signPlace } from './names.js';
import { roofLook } from './look.js';
import { roofAt } from './roofs.js';
import { fitArch } from './arch.js';
import { add, box, cross, distance, dot, sub, triangulate, tube, unit } from './mesh.js';

const UP = [0, 1, 0];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const DOOR_PAINT = DOORS.map(hex);
const ZINC = [142, 147, 150];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const shade = (c, k) => c.map((v) => Math.max(1, Math.min(255, Math.round(v * k))));
const lower = (p, d) => [p[0], p[1] - d, p[2]];
const middle = (a, b) => add(a, sub(b, a), 0.5);

export function createDetails(layers, area) {
  const columns = signColumns(area);
  /** Colour (sRGB) and finish of the next shapes; a name is a scanned layer. */
  const paint = (mesh, color, finish) => { mesh.color = [Math.round(color[0]), Math.round(color[1]), Math.round(color[2]), typeof finish === 'string' ? layers[finish] ?? FINISH.matt : finish]; };

  /** Moves the shapes added since `first` from the building's to the chunk's coordinates. */
  function place(mesh, first, b) {
    const p = mesh.position.array;
    for (let i = first * 3; i < mesh.count * 3; i += 3) {
      p[i] += b.x;
      p[i + 1] += b.y;
      p[i + 2] += b.z;
    }
  }

  function roofEdges(mesh, b, look, roof) {
    const own = roofLook(b, roof);
    const { thickness, board } = look.roof;
    for (const e of roof.edges) {
      if (!e.offset || e.kind === 'rim' || e.length < 0.05) continue;
      const [a, c, oa, oc] = [e.a, e.b, e.oa, e.ob];
      if (own.layer === 'thatch') {
        // the cut edge of the reed is thick and soft
        paint(mesh, shade(own.tint, 0.95), 'thatch');
        const level = unit([e.out[0], 0, e.out[2]]);
        const ring = [[0, 0, 0.5, 0.86], [0.07, 0.07, 0.94, 0.34], [0.05, 0.24, 0.94, -0.34], [-0.06, thickness, 0.4, -0.92]];
        for (let i = 0; i < ring.length - 1; i++) {
          const first = mesh.count;
          for (const [o, d, nx, ny] of [ring[i], ring[i + 1]]) {
            for (const [q, u] of [[oa, 0], [oc, distance(oa, oc)]]) mesh.vertex(q[0] + level[0] * o, q[1] - d, q[2] + level[2] * o, u, -d, [level[0] * nx, ny, level[2] * nx]);
          }
          mesh.index.push(first + 2, first + 3, first + 1, first + 2, first + 1, first);
        }
        mesh.quad(lower(a, thickness), lower(c, thickness), lower(oc, thickness), lower(oa, thickness));
        continue;
      }
      if (e.kind === 'verge') {
        // tiles end in a dark line above the board
        paint(mesh, shade(own.tint, 0.8), FINISH.matt);
        mesh.quad(lower(oa, 0.055), lower(oc, 0.055), oc, oa);
        paint(mesh, board, FINISH.gloss);
        mesh.quad(lower(oa, thickness), lower(oc, thickness), lower(oc, 0.055), lower(oa, 0.055));
      } else {
        paint(mesh, board, FINISH.gloss);
        mesh.quad(lower(oa, thickness), lower(oc, thickness), oc, oa);
      }
      paint(mesh, shade(board, 0.9), 'wood_planks');
      mesh.quad(lower(a, thickness), lower(c, thickness), lower(oc, thickness), lower(oa, thickness));
    }
  }

  /** Parapet with a metal cap around a flat roof; garages only have the edge trim. */
  function parapet(mesh, b, look, roof) {
    const height = b.style === STYLE.garage || roof.area < 14 ? 0.07 : b.style === STYLE.hall ? 0.45 : 0.3;
    const thick = height < 0.1 ? 0.1 : 0.28;
    for (const e of roof.edges) {
      if (e.kind !== 'rim' || e.length < 0.12) continue;
      const out = unit([e.out[0], 0, e.out[2]]);
      const m = add(middle(e.a, e.b), out, 0.03 - thick);
      if (height > 0.1) {
        paint(mesh, look.tint, look.layer);
        box(mesh, lower(m, 0.02), e.along, out, e.length + 0.05, height, thick, { skip: 'top bottom' });
      }
      paint(mesh, height > 0.1 ? shade(ZINC, 0.95) : look.roof.board, FINISH.metal);
      box(mesh, add(add(m, UP, height > 0.1 ? height - 0.03 : -0.2), out, -0.02), e.along, out, e.length + 0.09, height > 0.1 ? 0.06 : height + 0.2, thick + 0.05);
    }
  }

  /** The place of a chimney moved in from the edge until its whole foot stands on the roof. */
  function seated(b, [x, y, z]) {
    for (let step = 0; step < 6; step++) {
      let [dx, dz, off] = [0, 0, 0];
      for (let i = 0; i < 8; i++) {
        const [cx, cz] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)];
        if (roofAt(b, x + cx * 0.6, z + cz * 0.6)) continue;
        dx -= cx;
        dz -= cz;
        off++;
      }
      const l = Math.hypot(dx, dz);
      if (!off || l < 0.01) break;
      x += (dx / l) * 0.18;
      z += (dz / l) * 0.18;
    }
    return [x, y, z];
  }

  function chimney(mesh, b, look, top, rnd, large) {
    const size = large ? 0.62 : 0.46;
    // it ends just below the roof, so that it does not come through the wall of a low house
    const below = roofAt(b, top[0], top[2]);
    const tall = below ? clamp(top[1] - below.y + (below.roof.level ? 0.02 : size), 0.6, 5) : 1.2;
    if (look.stack) {
      // whitewashed, bare or with both ends in white; a wider foot and a crown of three courses
      const along = look.main?.along ?? [1, 0, 0];
      const out = unit(cross(along, UP));
      const part = (y, h, w) => box(mesh, add([top[0], top[1] - y, top[2]], out, -w / 2), along, out, w, h, w, { skip: 'bottom' });
      const lime = () => paint(mesh, [226, 224, 216], 'brick_white');
      const bare = () => paint(mesh, [128, 92, 78], 'brick_old');
      if (look.stack === 'white') lime();
      else bare();
      part(tall, tall - 0.34, 0.5);
      if (look.stack === 'banded') lime();
      part(tall, tall - 0.62, 0.6);
      part(0.36, 0.1, 0.57);
      part(0.26, 0.1, 0.64);
      if (look.stack === 'banded') bare();
      part(0.16, 0.16, 0.52);
      paint(mesh, [30, 28, 27], FINISH.matt);
      box(mesh, add([top[0], top[1] - 0.004, top[2]], out, -0.15), along, out, 0.3, 0.012, 0.3, { skip: 'bottom' });
      return;
    }
    const kind = look.brick ? 'brick' : rnd() < 0.45 ? 'slate' : rnd() < 0.5 ? 'brick' : 'plaster';
    if (kind === 'brick') paint(mesh, look.brick ? shade(look.tint, 0.92) : [132, 74, 58], 'brick_red');
    else if (kind === 'slate') paint(mesh, [78, 80, 84], 'slate');
    else paint(mesh, shade(look.tint, 0.9), 'plaster_rough');
    const along = look.main?.along ?? [1, 0, 0];
    const out = unit(cross(along, UP));
    const o = add([top[0], top[1] - tall, top[2]], out, -size / 2);
    box(mesh, o, along, out, size * (large ? 1.7 : 1.25), tall - 0.08, size, { skip: 'top bottom' });
    paint(mesh, [150, 148, 142], 'concrete_panel');
    box(mesh, add([top[0], top[1] - 0.09, top[2]], out, -size / 2 - 0.05), along, out, size * (large ? 1.7 : 1.25) + 0.1, 0.09, size + 0.1);
    paint(mesh, [142, 88, 66], FINISH.matt);
    for (const x of large ? [-0.26, 0.26] : [0]) {
      const p = add(top, along, x);
      tube(mesh, p, add(p, UP, 0.24), along, out, 0.1, { sides: 6 });
    }
  }

  /** The invented chimney: beside the ridge of the largest roof. */
  function chimneyPlace(look, rnd) {
    const roof = look.main;
    const ridge = roof?.edges.filter((e) => e.kind === 'ridge').sort((p, q) => q.length - p.length)[0];
    if (!ridge) return null;
    const p = add(ridge.a, sub(ridge.b, ridge.a), 0.2 + rnd() * 0.6);
    const down = unit([roof.n[0], 0, roof.n[2]]);
    const q = add(p, down, 0.25 + rnd() * 0.7);
    return [q[0], p[1] + 0.65 + rnd() * 0.45, q[2]];
  }

  function balcony(mesh, look, wall, o) {
    const at = wall.point(o.x, o.y - 0.02);
    const w = Math.min(3.4, wall.grid.bw - 0.2);
    paint(mesh, [172, 170, 164], 'concrete_panel');
    box(mesh, lower(at, 0.18), wall.along, wall.n, w, 0.18, 1.45, { skip: 'back' });
    const solid = look.year < 1990;
    paint(mesh, solid ? shade(look.tint, 0.94) : [170, 178, 184], solid ? FINISH.gloss : FINISH.glass);
    const front = add(at, wall.n, 1.38);
    box(mesh, add(front, UP, 0.08), wall.along, wall.n, w, 0.85, 0.05);
    for (const side of [-1, 1]) {
      const p = add(add(at, wall.along, (side * (w - 0.05)) / 2), wall.n, 0.7);
      box(mesh, add(add(p, UP, 0.08), wall.along, -0.02), wall.n, wall.along, 1.36, 0.85, 0.05);
    }
    paint(mesh, ZINC, FINISH.metal);
    box(mesh, add(front, UP, 0.95), wall.along, wall.n, w + 0.04, 0.05, 0.07);
  }

  function posts(mesh, b, look, roof) {
    const { ring } = roof;
    paint(mesh, b.seed % 3 ? [118, 84, 58] : [150, 153, 155], b.seed % 3 ? 'wood_planks' : FINISH.metal);
    const c = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      const n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 4.5));
      for (let k = 0; k < n; k++) {
        const u = p[0] + ((q[0] - p[0]) * k) / n;
        const v = p[1] + ((q[1] - p[1]) * k) / n;
        const l = Math.hypot(c[0] - u, c[1] - v) || 1;
        const top = roof.point(u + ((c[0] - u) * 0.22) / l, v + ((c[1] - v) * 0.22) / l);
        box(mesh, [top[0], -0.5, top[2] - 0.06], [1, 0, 0], [0, 0, 1], 0.12, top[1] + 0.4, 0.12, { skip: 'top bottom' });
      }
    }
  }

  /** Undersides and edges of the roof as surveyed (Fanø). */
  function soffits(mesh, b, look) {
    if (!b.soffits.length) return;
    const own = roofLook(b, look.main ?? b.roofs[0] ?? {});
    for (const { ring: whole, pieces = [whole], holes, point, n } of b.soffits) {
      if (own.layer === 'thatch') paint(mesh, shade(own.tint, 0.95), 'thatch');
      else paint(mesh, look.roof.board, n[1] < -0.3 ? 'wood_planks' : FINISH.gloss);
      for (const ring of pieces) {
        const first = mesh.count;
        const rings = [ring, ...(pieces.length > 1 ? holes.filter((h) => insideRing(ring, ...h[0])) : holes)];
        for (const r of rings) for (const [u, v] of r) mesh.vertex(...point(u, v), u, v, n);
        for (const i of triangulate(rings)) mesh.index.push(first + i);
      }
    }
  }

  /** Boards along the reed of a gable and a beam across it at the height of the eaves (Fanø). */
  function gableBoards(mesh, b, look) {
    const { verge, beam } = look.trim;
    for (const wall of b.walls) {
      if (wall.party || wall.kind !== 0 || wall.width < 4 || wall.top < b.eave + 1.6) continue;
      const at = (u, v, out) => wall.point(u, v, out);
      if (verge) paint(mesh, verge, FINISH.gloss);
      const { ring } = wall;
      for (let i = 0; verge && i < ring.length; i++) {
        const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
        const [du, dv] = [q[0] - p[0], q[1] - p[1]];
        const l = Math.hypot(du, dv);
        if (l < 1 || Math.abs(dv) < 0.35 * l || Math.abs(du) < 0.2 * l) continue;
        // the ring runs counter-clockwise: the wall lies to the left of the edge
        const [nu, nv] = [(-dv / l) * 0.2, (du / l) * 0.2];
        const [a, c, d, e] = [p, q, [q[0] + nu, q[1] + nv], [p[0] + nu, p[1] + nv]];
        mesh.quad(at(...e, 0.05), at(...a, 0.05), at(...c, 0.05), at(...d, 0.05));
        mesh.quad(at(...d, 0), at(...e, 0), at(...e, 0.05), at(...d, 0.05));
      }
      if (beam) {
        const y = b.eave - 0.02;
        paint(mesh, beam, FINISH.gloss);
        box(mesh, at(wall.width / 2, y, 0), wall.along, wall.n, wall.width - 0.06, 0.17, 0.06, { skip: 'back' });
      }
    }
  }

  function middleLevel(mesh, b, look, rnd) {
    if (b.style === STYLE.canopy) {
      for (const roof of b.roofs) posts(mesh, b, look, roof);
      return;
    }
    if (look.store) {
      const { name, x, z, color } = look.store;
      const front = b.walls.find((w) => {
        const p = w.point(w.width / 2, 0);
        return Math.hypot(p[0] - x, p[2] - z) < 0.4;
      });
      if (front) {
        const y = Math.min(front.top - 0.82, 2.76);
        const mid = front.width / 2;
        const width = name === 'SuperBrugsen' ? 8 : 6;
        paint(mesh, color, FINISH.sign);
        box(mesh, front.point(mid, y), front.along, front.n, width + 0.2, width / 8, 0.14);
        lettering(mesh, front.point(mid, y, 0.15), front.along, front.n, width, [255, 254, 248], SIGNS.fanoe.indexOf(name));
      }
    }
    soffits(mesh, b, look);
    for (const arch of b.arches ?? []) fitArch(mesh, arch, paint);
    if (look.trim) gableBoards(mesh, b, look);
    for (const roof of b.roofs) {
      roofEdges(mesh, b, look, roof);
      if (roof.level && b.style !== STYLE.greenhouse) parapet(mesh, b, look, roof);
    }
    if (b.chimneys) {
      // several echoes of one shaft, or of a tree beside the house, are not several chimneys
      const kept = [];
      for (const measured of b.chimneys) {
        const top = seated(b, measured);
        const below = roofAt(b, top[0], top[2]);
        if (!below || (below.roof.level && top[1] - below.y > 2) || kept.some((q) => Math.hypot(q[0] - top[0], q[2] - top[2]) < 1.6)) continue;
        kept.push(top);
        chimney(mesh, b, look, top, rnd, false);
      }
    }
    else if (look.chimney) {
      const top = chimneyPlace(look, rnd);
      if (top) chimney(mesh, b, look, top, rnd, look.old || b.style === STYLE.apartments);
    }
    for (const wall of b.walls) for (const o of wall.grid?.openings ?? []) if (o.balcony) balcony(mesh, look, wall, o);
  }

  // --- near ------------------------------------------------------------------------------------------------------------------------

  function gutters(mesh, b, look, roof, rnd) {
    const metal = look.gutterColor;
    for (const e of roof.edges) {
      if (e.kind !== 'eave' || e.length < 1.2 || !e.offset) continue;
      const out = unit([e.out[0], 0, e.out[2]]);
      const r = 0.068;
      const a = add(lower(e.oa, 0.035), out, r + 0.01);
      const c = add(lower(e.ob, 0.035), out, r + 0.01);
      paint(mesh, metal, FINISH.metal);
      tube(mesh, a, c, out, UP, r, { from: Math.PI, to: Math.PI * 2, sides: 5 });
      paint(mesh, shade(metal, 0.55), FINISH.metal);
      tube(mesh, a, c, out, UP, r - 0.006, { from: Math.PI, to: Math.PI * 2, sides: 4, inside: true });
      paint(mesh, metal, FINISH.metal);
      const n = e.length > 13 ? 2 : 1;
      const flip = rnd() < 0.5;
      for (let k = 0; k < n; k++) {
        const end = k !== +flip;
        const wallEnd = end ? add(e.b, e.along, -0.22) : add(e.a, e.along, 0.22);
        const foot = add(wallEnd, out, 0.07);
        const bend = add([foot[0], foot[1] - look.roof.thickness - 0.35, foot[2]], out, 0);
        const start = add([foot[0], 0, foot[2]], out, e.offset * Math.hypot(e.out[0], e.out[2]) + r - 0.06);
        start[1] = e.oa[1] - 0.09;
        tube(mesh, start, bend, e.along, UP, 0.042, { sides: 5 });
        tube(mesh, bend, [foot[0], -0.4, foot[2]], e.along, out, 0.042, { sides: 6 });
      }
    }
  }

  /**
   * The parts of a ridge that have no cap yet. The survey often has a narrow level strip along it: one cap covers both of its edges.
   * @param {object[]} capped  the ridges of this house that already have one
   */
  function uncapped(e, capped) {
    const steps = Math.ceil(e.length / 0.25);
    const free = (k) => k < steps && !capped.some((q) => {
      const p = add(e.a, e.along, ((k + 0.5) / steps) * e.length);
      const t = dot(sub(p, q.a), q.along);
      return Math.abs(dot(q.along, e.along)) > 0.97 && t > 0 && t < q.length && distance(p, add(q.a, q.along, t)) < 0.45;
    });
    const parts = [];
    for (let k = 0, from = -1; k <= steps; k++) {
      if (free(k)) {
        if (from < 0) from = k;
      } else if (from >= 0) {
        const [t0, t1] = [from, k].map((v) => (v / steps) * e.length);
        if (t1 - t0 > 0.4) parts.push({ ...e, a: add(e.a, e.along, t0), b: add(e.a, e.along, t1), length: t1 - t0 });
        from = -1;
      }
    }
    return parts;
  }

  function ridges(mesh, b, look, roof, capped) {
    const own = roofLook(b, roof);
    const all = b.roofs.indexOf(roof);
    const edges = roof.edges.filter((e) => (e.kind === 'ridge' || e.kind === 'hip') && b.roofs.indexOf(e.other) >= all && e.length >= 0.5);
    for (const e of own.layer === 'thatch' ? edges.flatMap((q) => (q.kind === 'ridge' ? uncapped(q, capped) : [])) : edges) {
      const side = unit(cross(e.along, UP));
      const up = unit(cross(side, e.along));
      if (own.layer === 'thatch') {
        capped.push(e);
        // the ridge of turf or heather, held by crossed oak sticks
        // on many houses of Fanø grass grows on it
        const grassy = look.fanoe && b.seed % 5 < 3;
        paint(mesh, grassy ? [66, 71, 42] : look.fanoe ? [74, 68, 48] : [104, 92, 70], look.fanoe ? 'thatch_moss' : 'thatch');
        // fall of the roof on both sides, measured where the cap ends, beyond such a strip
        const drop = [1, -1].map((down) => {
          const planes = [roof, e.other].map((r) => (dot(r.n, side) * down) / Math.max(0.1, r.n[1]));
          const falls = [0.25, 0.5, 0.75].map((t) => {
            const p = add(add(e.a, e.along, e.length * t), side, down * 0.46);
            const under = roofAt(b, p[0], p[2]);
            return under ? (p[1] - under.y) / 0.46 : Math.max(...planes);
          }).sort((p, q) => p - q);
          return { down, slope: clamp(falls[1], 0, 1.6) };
        });
        // it lies on both slopes: (sideways, up from the roof)
        const cap = [[0.46, 0], [0.44, 0.09], [0.2, 0.13], [0, 0.12], [-0.2, 0.13], [-0.44, 0.09], [-0.46, 0]].map(([s, h]) => [s, h - Math.abs(s) * drop[s < 0 ? 1 : 0].slope]);
        const lie = (p, [s, h]) => add(add(p, side, s), UP, h);
        // turf is neither level nor straight
        const sods = look.fanoe ? Math.max(1, Math.round(e.length / 0.7)) : 1;
        const uneven = Array.from({ length: sods + 1 }, (_, k) => {
          const wave = Math.sin(k * 1.9 + b.seed) * 0.5 + Math.sin(k * 4.3 + b.seed * 2) * 0.5;
          const high = look.fanoe ? (grassy ? 0.05 : 0.025) * wave : 0;
          return cap.map(([s, h], i) => [s + (look.fanoe ? 0.04 * Math.sin(k * 2.7 + i) : 0), h + (i && i < cap.length - 1 ? high : 0)]);
        });
        for (let k = 0; k < sods; k++) {
          const [p, q] = [add(e.a, sub(e.b, e.a), k / sods), add(e.a, sub(e.b, e.a), (k + 1) / sods)];
          const [c, d] = [uneven[k], uneven[k + 1]];
          for (let i = 0; i < cap.length - 1; i++) mesh.quad(lie(p, c[i]), lie(q, d[i]), lie(q, d[i + 1]), lie(p, c[i + 1]));
        }
        paint(mesh, [96, 86, 72], 'wood_planks');
        // most ridges of the island are bare turf
        for (let d = 0.4; d < e.length && (!look.fanoe || b.seed % 4 === 0); d += 0.75) {
          const p = add(e.a, e.along, d);
          for (const s of [-1, 1]) {
            const { slope } = drop[s < 0 ? 1 : 0];
            tube(mesh, lie(p, [s * 0.52, 0.1 - 0.52 * slope]), lie(p, [-s * 0.08, 0.17 + 0.08 * slope]), e.along, side, look.fanoe ? 0.024 : 0.035, { sides: 4 });
          }
        }
        continue;
      }
      if (!own.layer.startsWith('roof_tiles') && own.layer !== 'slate') continue;
      paint(mesh, shade(own.tint, 0.92), FINISH.matt);
      const n = Math.max(1, Math.round(e.length / 0.42));
      for (let k = 0; k < n; k++) {
        const p = add(e.a, sub(e.b, e.a), k / n);
        const q = add(e.a, sub(e.b, e.a), (k + 1.12) / n);
        tube(mesh, add(p, up, -0.045 + (k % 2) * 0.004), add(q, up, -0.03), side, up, 0.128, { from: -0.65, to: Math.PI + 0.65, sides: 5, squash: 0.95 });
      }
    }
  }

  function steps(mesh, b, look, wall, o) {
    // they go down into the ground: the terrain decides how many of them are seen
    const rise = 0.17;
    const at = wall.point(o.x, o.y);
    const high = look.floor - b.ground(at[0], at[2]);
    const n = Math.max(1, Math.min(12, Math.ceil((high + 0.35) / rise)));
    paint(mesh, look.brick ? [138, 104, 88] : [158, 154, 146], look.brick ? 'brick_red' : 'concrete_panel');
    const deep = high > 0.5 ? 1 : 0.34;
    for (let k = 0; k < n; k++) box(mesh, lower(at, (k + 1) * rise - 0.02), wall.along, wall.n, o.w + 0.5 + (high > 0.5 ? 0.3 : 0) + k * 0.02, rise, deep + k * 0.29, { skip: 'back bottom' });
    if (high > 0.9) {
      paint(mesh, ZINC, FINISH.metal);
      const x = o.w / 2 + 0.36;
      for (const s of [-1, 1]) {
        const p = add(at, wall.along, s * x);
        const a = add(add(p, wall.n, 0.08), UP, 0.9);
        const c = add(add(p, wall.n, deep), UP, 0.9);
        const d = add(add(p, wall.n, deep + (n - 2) * 0.29), UP, 0.9 - (n - 2) * rise);
        tube(mesh, a, c, wall.along, UP, 0.022, { sides: 5 });
        tube(mesh, c, d, wall.along, UP, 0.022, { sides: 5 });
        for (const q of [a, c, d]) tube(mesh, q, lower(q, 0.95), wall.along, wall.n, 0.018, { sides: 4 });
      }
    }
  }

  function doorway(mesh, b, look, wall, o, rnd) {
    steps(mesh, b, look, wall, o);
    if (b.style === STYLE.garage || b.style === STYLE.hall) return;
    const at = wall.point(o.x, o.y);
    const top = o.h + 0.22;
    const free = wall.top - o.y - top;
    if (free > 0.5 && !look.shopFront && !look.old && rnd() < 0.62) {
      const w = o.w + 0.7;
      const glass = rnd() < 0.5;
      paint(mesh, glass ? [196, 206, 208] : look.roof.board, glass ? FINISH.glass : FINISH.gloss);
      box(mesh, add(at, UP, top), wall.along, wall.n, w, glass ? 0.03 : 0.12, 0.95);
      paint(mesh, ZINC, FINISH.metal);
      for (const s of [-1, 1]) tube(mesh, add(add(at, wall.along, s * w * 0.4), UP, top - 0.42), add(add(add(at, wall.along, s * w * 0.4), UP, top), wall.n, 0.75), wall.along, UP, 0.016, { sides: 4 });
    }
    const side = rnd() < 0.5 ? -1 : 1;
    const beside = add(at, wall.along, side * (o.w / 2 + 0.3));
    paint(mesh, [255, 214, 160], FINISH.lamp);
    box(mesh, add(beside, UP, 1.75), wall.along, wall.n, 0.13, 0.2, 0.12, { skip: 'back' });
    paint(mesh, rnd() < 0.4 ? [225, 225, 220] : [70, 74, 78], FINISH.gloss);
    box(mesh, add(beside, UP, 0.95), wall.along, wall.n, 0.36, 0.34, 0.1, { skip: 'back' });
  }

  /** One name of the sign atlas; o = middle of the lower edge, the letters are an eighth as high as the field is wide. */
  function lettering(mesh, o, along, out, w, color, name) {
    paint(mesh, color, FINISH.text);
    const u = Math.floor(name / SIGN_ROWS) / columns;
    const v = (name % SIGN_ROWS) / SIGN_ROWS;
    const h = w / 8;
    const first = mesh.count;
    for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const p = add(add(o, along, (x - 0.5) * w), UP, y * h);
      mesh.vertex(...p, u + x / columns, v + (1 - y) / SIGN_ROWS, out);
    }
    mesh.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  function shopDressing(mesh, look, wall, shops, rnd) {
    const first = shops[0];
    const y = first.y + first.h;
    const l = Math.min(...shops.map((o) => o.x - o.w / 2));
    const r = Math.max(...shops.map((o) => o.x + o.w / 2));
    const sign = [[46, 58, 78], [138, 40, 34], [36, 74, 56], [44, 44, 46], [96, 62, 40], [62, 66, 70]][Math.floor(rnd() * 6)];
    const w = Math.min(r - l, wall.width - 0.5);
    const generic = Math.floor(rnd() * SIGN_ROWS * 2);
    const name = look.sign ?? generic;
    // a board across the front, or letters on the wall
    const board = look.timbered || rnd() < 0.6;
    if (board) {
      paint(mesh, sign, FINISH.sign);
      box(mesh, wall.point((l + r) / 2, y + 0.16), wall.along, wall.n, w, 0.46, 0.09, { skip: 'back' });
    }
    lettering(mesh, wall.point((l + r) / 2, y + 0.2, board ? 0.095 : 0.03), wall.along, wall.n, Math.min(w, 3.1), board ? [240, 236, 224] : sign, name);
    if (rnd() < 0.42) {
      // awning
      const cloth = [[176, 52, 44], [226, 218, 198], [58, 92, 72], [52, 74, 112], [208, 150, 60]][Math.floor(rnd() * 5)];
      const a = wall.point(l - 0.05, y + 0.12, 0.05);
      const c = wall.point(r + 0.05, y + 0.12, 0.05);
      const d = add(add(c, wall.n, 1.25), UP, -0.48);
      const e = add(add(a, wall.n, 1.25), UP, -0.48);
      paint(mesh, cloth, FINISH.cloth);
      mesh.quad(e, d, c, a);
      mesh.quad(lower(a, 0.012), lower(c, 0.012), lower(d, 0.012), lower(e, 0.012));
      mesh.quad(lower(e, 0.2), lower(d, 0.2), d, e);
      mesh.quad(d, e, lower(e, 0.2), lower(d, 0.2), [-wall.n[0], 0, -wall.n[2]]);
    }
    if (rnd() < 0.6) {
      // sign hanging over the street
      const p = wall.point(rnd() < 0.5 ? l + 0.2 : r - 0.2, y + 0.95);
      paint(mesh, [40, 40, 42], FINISH.metal);
      tube(mesh, add(p, UP, 0.62), add(add(p, UP, 0.62), wall.n, 0.95), wall.along, UP, 0.016, { sides: 4 });
      paint(mesh, sign, FINISH.gloss);
      box(mesh, add(add(p, wall.n, 0.55), wall.along, -0.03), wall.n, wall.along, 0.74, 0.55, 0.06);
      const back = wall.along.map((v) => -v);
      const at = add(add(p, wall.n, 0.55), UP, 0.22);
      lettering(mesh, add(at, wall.along, 0.034), wall.n.map((v) => -v), wall.along, 0.7, [240, 236, 224], name);
      lettering(mesh, add(at, wall.along, -0.034), wall.n, back, 0.7, [240, 236, 224], name);
    }
  }

  function windowParts(mesh, look, wall, o, shutters) {
    if (o.type === OPENING.french || o.type === OPENING.glass || o.type === OPENING.strip) return;
    const stone = look.timbered ? look.tint2 : look.brick ? shade(look.tint, 0.8) : look.old ? [172, 168, 158] : [196, 197, 195];
    paint(mesh, stone, look.brick ? 'brick_dark' : look.timbered ? 'timber_beam' : FINISH.gloss);
    box(mesh, wall.point(o.x, o.y - 0.055, -0.01), wall.along, wall.n, o.w + 0.1, 0.055, 0.075, { skip: 'back' });
    if (!shutters || o.w > 1.3) return;
    paint(mesh, DOOR_PAINT[shutters], FINISH.gloss);
    const leaf = Math.min(o.w / 2, wall.grid.bw / 2 - o.w / 2 - 0.06);
    if (leaf < 0.22) return;
    for (const s of [-1, 1]) {
      const p = wall.point(o.x + s * (o.w / 2 + leaf / 2 + 0.03), o.y);
      box(mesh, p, wall.along, wall.n, leaf, o.h, 0.045, { skip: 'back' });
      for (const k of [0.12, 0.8]) box(mesh, add(add(p, UP, o.h * k), wall.n, 0.045), wall.along, wall.n, leaf - 0.08, 0.09, 0.02, { skip: 'back' });
    }
  }

  function roofParts(mesh, b, look, roof, rnd) {
    if (roof.grid) {
      const { bw, bays, cells } = roof.grid;
      for (let c = 0; c < bays; c++) {
        if (cells[c * 8] !== OPENING.skylight) continue;
        const w = cells[c * 8 + 2] * 0.04 + 0.08;
        const h = cells[c * 8 + 3] * 0.025 + 0.08;
        const u = (c + 0.5) * bw;
        const v = cells[c * 8 + 5] * 0.02 - 0.04;
        paint(mesh, [62, 64, 68], FINISH.metal);
        const at = (x, y) => roof.point(u + x, v + y);
        for (const s of [-1, 1]) box(mesh, at((s * w) / 2, 0), roof.along, roof.n, 0.07, h, 0.075, { skip: 'back', up: roof.up });
        for (const y of [-0.035, h - 0.035]) box(mesh, at(0, y), roof.along, roof.n, w, 0.07, 0.075, { skip: 'back', up: roof.up });
      }
    }
    if (roof.level || roof !== look.main || !look.house) return;
    // vent pipe and satellite dish
    const [u, v] = [roof.width * (0.3 + rnd() * 0.4), (roof.top - roof.bottom) * 0.72];
    const p = roof.point(u, v);
    paint(mesh, [92, 82, 76], FINISH.matt);
    tube(mesh, p, add(p, UP, 0.38), [1, 0, 0], [0, 0, 1], 0.06, { sides: 6 });
    if (rnd() < 0.42 && b.style !== STYLE.oldTown) {
      const q = roof.point(roof.width * (0.2 + rnd() * 0.6), (roof.top - roof.bottom) * 0.5);
      paint(mesh, ZINC, FINISH.metal);
      const head = add(q, UP, 0.95);
      tube(mesh, q, head, [1, 0, 0], [0, 0, 1], 0.022, { sides: 5 });
      // Astra: south-south-east, 29° up
      const aim = unit([0.17, 0.5, 0.86]);
      const side = unit(cross(UP, aim));
      const up = cross(aim, side);
      paint(mesh, rnd() < 0.6 ? [208, 208, 204] : [104, 72, 58], FINISH.gloss);
      const centre = add(head, aim, 0.06);
      for (const back of [false, true]) {
        const first = mesh.count;
        mesh.vertex(...centre, 0, 0, back ? aim.map((x) => -x) : aim);
        for (let i = 0; i <= 10; i++) {
          const t = (i / 10) * Math.PI * 2;
          const d = add(side.map((x) => x * Math.cos(t)), up, Math.sin(t));
          mesh.vertex(...add(add(centre, d, 0.4), aim, 0.09), 0, 0, unit(add(back ? aim.map((x) => -x) : aim, d, back ? 0.4 : -0.4)));
        }
        for (let i = 1; i <= 10; i++) mesh.index.push(first, first + (back ? i + 1 : i), first + (back ? i : i + 1));
      }
      tube(mesh, add(centre, up, -0.36), add(centre, aim, 0.42), side, aim, 0.014, { sides: 4 });
    }
  }

  function nearLevel(mesh, b, look, rnd) {
    if (b.style === STYLE.canopy) return;
    look.gutterColor = rnd() < 0.62 ? ZINC : rnd() < 0.5 ? [98, 66, 48] : [126, 84, 62];
    if (look.sign != null && !b.walls.some((wall) => wall.grid?.openings.some((o) => o.type === OPENING.shop))) {
      const place = signPlace(b, look);
      if (place) {
        const { wall, x, y, w } = place;
        const [r, g, blue] = wall.color ?? look.tint;
        const ink = 0.3 * r + 0.6 * g + 0.1 * blue > 148 ? [39, 43, 46] : [246, 244, 233];
        lettering(mesh, wall.point(x, y, 0.024), wall.along, wall.n, w, ink, look.sign);
      }
    }
    const shutters = (look.old || look.timbered) && !look.fanoe && !look.shopFront && rnd() < 0.3 ? [3, 1, 5][Math.floor(rnd() * 3)] : 0;
    const capped = [];
    for (const roof of b.roofs) {
      if (look.roof.gutter && !b.soffits.length) gutters(mesh, b, look, roof, rnd);
      ridges(mesh, b, look, roof, capped);
      roofParts(mesh, b, look, roof, rnd);
    }
    for (const wall of b.walls) {
      const { openings = [] } = wall.grid ?? {};
      for (const o of openings) {
        if (o.type === OPENING.door) doorway(mesh, b, look, wall, o, rnd);
        else if (o.type === OPENING.window || o.type === OPENING.french || o.type === OPENING.shop || o.type === OPENING.church) windowParts(mesh, look, wall, o, shutters);
      }
      const shops = openings.filter((o) => o.type === OPENING.shop);
      if (shops.length && !look.store) shopDressing(mesh, look, wall, shops, rnd);
    }
  }

  return {
    /** Adds the details of a level ('middle' or 'near') of one planned building to the mesh. */
    build(level, mesh, b, look) {
      const first = mesh.count;
      const rnd = randomOf(b.seed * 31 + b.id * 7 + (level === 'near' ? 5 : 0));
      if (level === 'near') nearLevel(mesh, b, look, rnd);
      else middleLevel(mesh, b, look, rnd);
      place(mesh, first, b);
    },
  };
}
