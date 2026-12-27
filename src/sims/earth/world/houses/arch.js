/**
 * The entrance of the old thatched houses of Fanø: over the door a round gable with a hatch to the loft rises through the eave, and
 * the reed runs over it in one swelling line. The laser scan shows where (`b.bumps`); a house without one gets it at the door.
 * `planArches` takes the openings behind it away and cuts the overhanging eave; `buildArch` makes the shapes that close the house again and are seen from anywhere,
 * `fitArch` what is added near by: panels, frames, hinges, the step.
 *
 * Coordinates: x along the wall from the middle of the door, y above the base of the house, s from the wall into the house (m).
 */
import { DOORS, FINISH, OPENING } from './format.js';
import { STYLE, randomOf } from './parse.js';
import { roofLook } from './look.js';
import { roofAt } from './roofs.js';
import { overDoor } from './kvist.js';
import { add, box, distance, dot, sub, triangulate, unit } from './mesh.js';

const HALF = 1.22; // of the round gable
const SWELL = 2.25; // half the width of the swelling in the reed
const REED = 0.37; // its thickness
const DOOR = { w: 1, h: 1.98 };
const WHITE = [226, 224, 216];
const SHARE = { [STYLE.skipper]: 1, [STYLE.detached]: 0.6, [STYLE.farm]: 0.6, [STYLE.shop]: 0.5, [STYLE.office]: 0.5, [STYLE.hotel]: 0.7, [STYLE.summer]: 0.1 };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const shade = (c, k) => c.map((v) => clamp(Math.round(v * k), 1, 255));

/** The part of a ring where f ≥ 0; f is linear in its two coordinates. */
function clip(ring, f) {
  const out = [];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const [a, c] = [f(p), f(q)];
    if (a >= 0) out.push(p);
    if (a * c < 0) out.push([0, 1].map((k) => p[k] + ((q[k] - p[k]) * a) / (a - c)));
  });
  return out.length > 2 ? out : null;
}

/**
 * Narrow dormers that rise from this eave: what the laser saw of a real round gable.
 * @returns {{ roof, from, to, depth }[]} their extent along the wall and into the house
 */
function eaveDormers(b, wall, main, height, slope) {
  const origin = wall.point(0, 0);
  return b.roofs.map((roof) => {
    if (roof === main || roof.level || roof.n[0] * wall.n[0] + roof.n[2] * wall.n[2] < 0.25) return null;
    const xs = roof.points.map((p) => dot(sub(p, origin), wall.along));
    const ss = roof.points.map((p) => -dot(sub(p, origin), wall.n));
    const [from, to, front, depth] = [Math.min(...xs), Math.max(...xs), Math.min(...ss), Math.max(...ss)];
    const eave = Math.min(...roof.points.map((p) => p[1]));
    const fits = to - from > 1 && to - from < 3.3 && front < 0.35 && front > -1 && depth > 0.8 && depth < 5.5 && eave > height + front * slope + 0.25;
    return fits ? { roof, from, to, depth } : null;
  }).filter(Boolean);
}

/** @returns {object[]} the round gables of a house, kept as `b.arches` */
export function planArches(b, look, footprints) {
  if (!look.fanoe || b.roofMat !== 4 || !b.soffits.length || !(b.style in SHARE)) return [];
  const list = [];
  const measured = b.bumps.filter(overDoor).sort((p, q) => q.high - p.high);
  // dormers but no gable: then there is none
  for (const bump of measured.length || b.bumps.length ? measured : [null]) {
    const arch = planArch(b, look, footprints, bump, list);
    if (arch) list.push(arch);
  }
  return list;
}

/** @param {object | null} bump the measured place  @param {object[]} others gables of this house planned before */
function planArch(b, look, footprints, bump, others) {
  const rnd = randomOf(b.seed * 53 + b.id * 3 + 1);
  if (rnd() > SHARE[b.style] * (look.year < 1900 || b.style === STYLE.skipper ? 1 : 0.45) && !bump) return null;
  // a long wall below an eave: the front if it is one
  const places = b.walls.filter((w) => !w.party && w.bottom <= 0 && w.width > 5.2 && w.grid).map((wall) => {
    const m = wall.point(wall.width / 2, 0);
    let best = null;
    for (const roof of b.roofs) {
      const flat = Math.hypot(roof.n[0], roof.n[2]);
      if (roof.level || flat < 0.3 || (roof.n[0] * wall.n[0] + roof.n[2] * wall.n[2]) / flat < 0.97) continue;
      const height = roof.points[0][1] - ((m[0] - roof.points[0][0]) * roof.n[0] + (m[2] - roof.points[0][2]) * roof.n[2]) / roof.n[1];
      const reach = Math.max(...roof.points.map((p) => dot(sub(p, m), wall.n)));
      if (Math.abs(height - wall.top) > 0.9 || reach < 0.1 || reach > 0.9) continue;
      if (!best || roof.area > best.roof.area) best = { roof, height, reach, slope: flat / roof.n[1] };
    }
    return best && { wall, ...best, score: wall.width + Math.min(wall.free ?? 0, 14) * 0.7 + (wall === look.front ? 9 : 0) };
  }).filter(Boolean).sort((p, q) => q.score - p.score);
  for (const { wall, roof, height, reach, slope } of places) {
    const { grid, along } = wall;
    const floor = clamp(look.floor, 0.05, 0.6);
    const middle = grid.openings.find((o) => o.type === OPENING.door)?.x ?? grid.u0 + (Math.floor(grid.bays / 2) + 0.5) * grid.bw;
    if (wall.width < SWELL * 2 + 0.3) continue;
    const seen = bump && sub([bump.x, 0, bump.z], wall.point(0, 0));
    if (seen && (Math.abs(dot(seen, wall.n)) > 1.2 || dot(seen, along) < SWELL * 0.6 || dot(seen, along) > wall.width - SWELL * 0.6)) continue;
    // in place of a narrow dormer near the door, else at the door, or as near to it as the outline of the roof allows
    // (another dormer may stand beside the gable, where the swelling runs out)
    const plain = (x) => [-SWELL, -HALF - 0.1, 0, HALF + 0.1, SWELL].every((d) => [0.25, 1.1, 2].every((s) => {
      const p = wall.point(x + d, 0, -s);
      const above = (roofAt(b, p[0], p[2])?.y ?? -9) - height - s * slope;
      return above > -0.3 && (above < 0.3 || Math.abs(d) > HALF + 0.2);
    }));
    const within = (x) => x >= SWELL + 0.15 && x <= wall.width - SWELL - 0.15;
    const centre = (d) => (d.from + d.to) / 2;
    const old = bump ? null : eaveDormers(b, wall, roof, height, slope).filter((d) => within(centre(d)) && Math.abs(centre(d) - middle) < 4)
      .sort((p, q) => Math.abs(centre(p) - middle) - Math.abs(centre(q) - middle))[0] ?? null;
    const wanted = clamp(middle, SWELL + 0.15, wall.width - SWELL - 0.15);
    let at = bump ? clamp(dot(seen, along), SWELL + 0.15, wall.width - SWELL - 0.15) : old && centre(old);
    if (others.some((o) => distance(o.point(0, 0, 0), wall.point(at ?? 0, 0)) < SWELL * 2)) continue;
    for (let d = 0; d < wall.width && at === null; d += 0.4) at = [wanted + d, wanted - d].find((x) => within(x) && plain(x)) ?? null;
    if (at === null) continue;
    const spring = height - reach * slope - 0.1; // where the round part begins
    const crown = Math.max(spring + 1.2, floor + DOOR.h + 1.14);
    const rise = crown + 0.42 - height;
    if (rise < 0.6 || rise / slope > roof.top * roof.n[1] / Math.max(0.2, slope) || crown + 0.7 > b.ridge) continue;
    // the reed above the whole swelling belongs to this surface
    const point = (x, y, s) => wall.point(at + x, y, -s);
    const free = [-SWELL, 0, SWELL].every((x) => {
      const p = point(x, 0, -1.6);
      return !footprints.at(b.x + p[0], b.z + p[2], -Infinity, b.id);
    });
    if (!free) continue;
    const origin = point(0, 0, 0);
    const inOld = (p) => {
      const d = sub(p, origin);
      const [x, s] = [dot(d, along), -dot(d, wall.n)];
      return old !== null && Math.abs(x) < (old.to - old.from) / 2 + 0.12 && s > -1 && s < old.depth + 0.12;
    };
    const part = (f) => f.points.every(inOld);
    // the eave is cut away below the swelling
    const edge = SWELL - 0.03;
    const cuts = [];
    let torn = false;
    for (const face of [...b.roofs, ...b.soffits]) {
      if (face === old?.roof || part(face)) continue;
      const rings = face.pieces ?? [face.ring];
      const x = ([u, v]) => dot(sub(face.point(u, v), origin), along);
      const s = ([u, v]) => -dot(sub(face.point(u, v), origin), wall.n);
      const middleOf = clip(face.ring, (p) => x(p) + edge);
      const strip = middleOf && clip(middleOf, (p) => edge - x(p));
      const outside = strip && clip(strip, (p) => 0.02 - s(p));
      if (!outside || !clip(outside, (p) => s(p) + 1.2)) continue;
      // only the eave itself, not that of a dormer or of a lean-to
      if (Math.min(...outside.map((p) => Math.abs(face.point(...p)[1] - height - s(p) * slope + (face.kind === 4 ? 0.3 : 0)))) > 0.35) continue;
      const holes = face.holes.filter((h) => !h.every((q) => inOld(face.point(...q))));
      // the hole of another dormer must not lie across a cut
      torn ||= holes.some((h) => [(q) => x(q) + edge, (q) => x(q) - edge, (q) => s(q) - 0.02].some((side) => h.some((q) => side(q) > 0) && h.some((q) => side(q) < 0)));
      const pieces = rings.flatMap((ring) => {
        const across = clip(ring, (p) => x(p) + edge);
        const inside = across && clip(across, (p) => edge - x(p));
        return [clip(ring, (p) => -edge - x(p)), clip(ring, (p) => x(p) - edge), inside && clip(inside, (p) => s(p) - 0.02)];
      }).filter(Boolean);
      cuts.push({ face, holes, pieces });
    }
    if (torn) continue;
    for (const { face, holes, pieces } of cuts) Object.assign(face, { holes, pieces });
    if (old) {
      b.roofs = b.roofs.filter((r) => r !== old.roof);
      b.walls = b.walls.filter((w) => w === wall || !part(w));
      b.soffits = b.soffits.filter((f) => !part(f));
    }
    const gone = (o) => Math.abs(o.x - at) < HALF + o.w / 2 - 0.04;
    for (const o of grid.openings.filter(gone)) if (grid.cells) grid.cells[(o.row * grid.bays + o.col) * 8] = OPENING.none;
    grid.openings = grid.openings.filter((o) => !gone(o));
    // no second front door
    for (const w of b.walls) {
      for (const o of w.grid?.openings ?? []) if (o.type === OPENING.door && w.grid.cells && w === look.front) w.grid.cells[(o.row * w.grid.bays + o.col) * 8] = OPENING.none;
      if (w === look.front && w.grid) w.grid.openings = w.grid.openings.filter((o) => o.type !== OPENING.door);
    }
    // white, or in the colour of the house, with a white band around it
    const pale = !look.brick && look.tint[0] * 0.3 + look.tint[1] * 0.59 + look.tint[2] * 0.11 > 175;
    const leaf = hex(DOORS[look.door] ?? DOORS[3]);
    const from = floor + DOOR.h + 0.2;
    const tall = Math.min(0.92, crown - 0.3 - from);
    return {
      wall, roof, point, floor, height, slope, reach: reach + 0.05, spring, crown, rise, leaf,
      depth: Math.max(rise / slope + 0.75, old ? old.depth + 0.3 : 0), // of the reed, from the wall into the roof
      band: pale || rnd() < 0.75 ? WHITE : look.tint,
      field: pale || (look.brick && rnd() < 0.5) ? WHITE : look.tint,
      trim: rnd() < 0.6 ? WHITE : shade(leaf, 0.9),
      hatch: tall > 0.45 ? { from, tall, wide: 0.84, window: rnd() < 0.35 } : null,
    };
  }
  return null;
}

/** @param {(mesh, color, layer: string, opening?, width?) => void} paint sets colour, scanned layer and door or window of the next shapes */
export function buildArch(mesh, b, look, arch, paint) {
  const { wall, roof, point, floor, height, slope, reach, spring, crown, rise, depth, band, field, leaf, trim, hatch } = arch;
  const { along, n } = wall;
  const inward = n.map((v) => -v);
  const own = roofLook(b, roof);
  const outer = (x) => height + rise * Math.cos((Math.PI * clamp(x, -SWELL, SWELL)) / (2 * SWELL)) ** 2.3;
  const lift = (x) => ramp(0, 0.45 * rise, outer(x) - height);
  /** Top of the reed. */
  const top = (x, s) => {
    const own = outer(x) + (s < 0 ? s * slope * (1 - lift(x)) : 0);
    const under = height + s * slope;
    const k = 0.24 * lift(x);
    return 0.5 * (own + under + Math.sqrt((own - under) ** 2 + k * k));
  };
  const inner = (x) => spring + (crown - spring) * Math.sqrt(Math.max(0, 1 - (x / HALF) ** 2));

  // --- the reed
  const X = 24;
  const S = 8;
  paint(mesh, shade(own.tint, 0.97), own.scan ?? 'thatch');
  const first = mesh.count;
  for (let i = 0; i <= X; i++) {
    const x = (i / X - 0.5) * 2 * SWELL;
    let v = 0;
    let before = null;
    for (let j = 0; j <= S; j++) {
      const s = -reach + (depth + reach) * (j / S) ** 1.25;
      const y = top(x, s) - (j === S ? 0.05 : 0) - (j === 0 ? 0.035 : 0);
      const p = point(x, y, s);
      if (before) v += distance(p, before);
      before = p;
      const e = 0.05;
      const dx = [2 * e, top(x + e, s) - top(x - e, s)];
      const ds = [2 * e, top(x, s + e) - top(x, s - e)];
      const normal = unit(add(add([0, 1, 0], along, -dx[1] / dx[0]), inward, -ds[1] / ds[0]));
      mesh.vertex(...p, x, v, normal);
    }
  }
  for (let i = 0; i < X; i++) {
    for (let j = 0; j < S; j++) {
      const k = first + i * (S + 1) + j;
      mesh.index.push(k, k + S + 1, k + S + 2, k, k + S + 2, k + 1);
    }
  }
  // its cut edge and the underside
  const xs = [];
  for (let i = 0; i <= 5; i++) xs.push(-SWELL + ((SWELL - HALF) * i) / 5);
  for (let i = 1; i <= 16; i++) xs.push(-HALF * Math.cos((Math.PI * i) / 16));
  for (let i = 1; i <= 5; i++) xs.push(HALF + ((SWELL - HALF) * i) / 5);
  const low = (x) => (Math.abs(x) < HALF ? inner(x) : Math.min(top(x, -reach) - REED * (0.75 + 0.25 * ramp(SWELL, HALF, Math.abs(x))), spring + 0.02 + (Math.abs(x) - HALF) * 0.02));
  for (let i = 0; i < xs.length - 1; i++) {
    const [p, q] = [xs[i], xs[i + 1]];
    const at = (x, y, s) => point(x, y, s);
    paint(mesh, shade(own.tint, 0.86), 'thatch');
    mesh.quad(at(p, low(p), -reach + 0.04), at(q, low(q), -reach + 0.04), at(q, top(q, -reach) - 0.035, -reach), at(p, top(p, -reach) - 0.035, -reach));
    paint(mesh, shade(own.tint, 0.6), 'thatch');
    mesh.quad(at(p, low(p), 0), at(q, low(q), 0), at(q, low(q), -reach + 0.04), at(p, low(p), -reach + 0.04));
  }

  // --- the gable
  const finish = (c) => (c === WHITE ? 'plaster_smooth' : look.layer);
  const polygon = (ring, s) => {
    const start = mesh.count;
    for (const [x, y] of ring) mesh.vertex(...point(x, y, s), x, y, n);
    for (const i of triangulate([ring])) mesh.index.push(start + i);
  };
  const half = DOOR.w / 2 + 0.07;
  const lintel = floor + DOOR.h + 0.07;
  const shape = (width, ceiling) => {
    const ring = [[-width, -0.5], [-half, -0.5], [-half, lintel], [half, lintel], [half, -0.5], [width, -0.5]];
    for (let i = 0; i <= 14; i++) {
      const t = (Math.PI * i) / 14;
      ring.push([width * Math.cos(t), spring + (ceiling - spring) * Math.sin(t)]);
    }
    return ring;
  };
  paint(mesh, band, finish(band));
  polygon(shape(HALF, crown + 0.02), -0.05);
  for (const side of [-1, 1]) {
    mesh.quad(...(side > 0 ? [[HALF, -0.5, -0.05], [HALF, -0.5, 0.02], [HALF, spring, 0.02], [HALF, spring, -0.05]] : [[-HALF, -0.5, 0.02], [-HALF, -0.5, -0.05], [-HALF, spring, -0.05], [-HALF, spring, 0.02]]).map((p) => point(...p)));
    mesh.quad(...(side > 0 ? [[half, -0.5, 0.02], [half, -0.5, -0.05], [half, lintel, -0.05], [half, lintel, 0.02]] : [[-half, -0.5, -0.05], [-half, -0.5, 0.02], [-half, lintel, 0.02], [-half, lintel, -0.05]]).map((p) => point(...p)));
  }
  if (field !== band) {
    paint(mesh, field, finish(field));
    polygon(shape(HALF - 0.17, crown - 0.15), -0.062);
  }
  // the wall behind the ends of the swelling
  paint(mesh, look.tint, look.layer);
  for (const side of [-1, 1]) {
    const ring = [];
    for (let i = 0; i <= 4; i++) ring.push([side * (HALF + ((SWELL - HALF) * i) / 4), 0]);
    const line = ring.map(([x]) => [x, low(x) + 0.12]);
    const foot = [[side * SWELL, spring - 0.35], [side * HALF, spring - 0.35]];
    polygon(side > 0 ? [foot[1], foot[0], ...line.reverse()] : [foot[0], foot[1], ...line], -0.006);
  }

  // --- door and hatch without their fittings
  const board = (w, y, h, s) => mesh.quad(point(-w / 2, y, s), point(w / 2, y, s), point(w / 2, y + h, s), point(-w / 2, y + h, s));
  paint(mesh, trim, 'plaster_smooth', { type: OPENING.door, w: DOOR.w, h: DOOR.h, sill: 0, muntins: 1, leaf: look.door }, DOOR.w + 0.14);
  board(DOOR.w + 0.14, floor, DOOR.h + 0.07, -0.012);
  if (hatch) {
    if (hatch.window) paint(mesh, trim, 'plaster_smooth', { type: OPENING.window, w: hatch.wide, h: hatch.tall, sill: 0, sashes: 2, muntins: 1, frame: look.window.frame }, hatch.wide);
    else paint(mesh, leaf, 'plaster_smooth');
    board(hatch.wide, hatch.from, hatch.tall, -0.078);
  }
}

/** @param {(mesh, color, finish) => void} paint of details.js */
export function fitArch(mesh, arch, paint) {
  const { wall, point, floor, leaf, trim, hatch } = arch;
  const { along, n } = wall;
  const block = (x, y, s, w, h, d, options) => box(mesh, point(x, y, s), along, n, w, h, d, options);
  paint(mesh, trim, FINISH.gloss);
  for (const side of [-1, 1]) block(side * (DOOR.w / 2 + 0.035), floor - 0.02, 0, 0.09, DOOR.h + 0.09, 0.075, { skip: 'back' });
  block(0, floor + DOOR.h, 0, DOOR.w + 0.16, 0.09, 0.075, { skip: 'back' });
  if (hatch) {
    const { from, tall, wide, window } = hatch;
    paint(mesh, trim, FINISH.gloss);
    // the window has its casements in the shell: a frame around them; shutters lie on a board
    if (window) {
      for (const side of [-1, 1]) block(side * (wide / 2 + 0.03), from, -0.04, 0.06, tall, 0.05, { skip: 'back' });
      for (const y of [from - 0.06, from + tall]) block(0, y, -0.04, wide + 0.12, 0.06, 0.05, { skip: 'back' });
    } else block(0, from - 0.06, -0.04, wide + 0.12, tall + 0.12, 0.05, { skip: 'back' });
    for (const side of window ? [] : [-1, 1]) {
      paint(mesh, leaf, FINISH.gloss);
      block(side * (wide / 4 + 0.006), from, -0.09, wide / 2 - 0.012, tall, 0.012, { skip: 'back' });
      paint(mesh, [44, 42, 40], FINISH.metal);
      for (const k of [0.16, 0.8]) block(side * (wide / 4 + 0.04), from + tall * k, -0.102, wide / 2 - 0.12, 0.035, 0.008, { skip: 'back' });
    }
  }
  paint(mesh, [152, 148, 138], 'concrete_panel');
  block(0, floor - 0.2, 0, 1.5, 0.17, 0.42, { skip: 'back bottom' });
  block(0, floor - 0.4, 0, 1.7, 0.2, 0.74, { skip: 'back bottom' });
}
