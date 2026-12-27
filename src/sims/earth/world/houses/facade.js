/** Where the windows, doors, gates and shop fronts sit: a grid of bays and storeys for every wall. */
import { OPENING, UNIT } from './format.js';
import { STYLE, insideRing } from './parse.js';
import { LINTEL } from './look.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

const variant = ({ sashes = 1, top = false, muntins = 0, shutter = false, curtain = 0 }) => (clamp(sashes, 1, 4) - 1) | (top ? 4 : 0) | (muntins << 3) | (shutter ? 32 : 0) | (curtain << 6);
/** Doors keep their pattern in `muntins`: 0 glazed strip, 1 panels with glass above, 2 all glass, 3 boards. */
const extra = ({ frame = 0, lintel = 0, leaf = 0 }) => frame | (lintel << 3) | (leaf << 5);

/** Writes an opening into the 8 bytes of a cell. */
export function writeCell(cells, at, seed, o) {
  cells[at] = o.type;
  cells[at + 1] = seed;
  cells[at + 2] = clamp(Math.round(o.w / 2 / UNIT.halfWidth), 1, 255);
  cells[at + 3] = clamp(Math.round(o.h / UNIT.height), 1, 255);
  cells[at + 4] = clamp(Math.round((o.shift ?? 0) / UNIT.shift) + 128, 0, 255);
  cells[at + 5] = clamp(Math.round(o.sill / UNIT.sill), 0, 255);
  cells[at + 6] = variant(o);
  cells[at + 7] = extra(o);
}

/** Does the opening fit into the wall with some masonry around it? */
function fits(wall, x, y, w, h, side = 0.14) {
  const top = y + h + 0.14;
  const bottom = Math.max(y, wall.bottom + 0.05);
  const l = x - w / 2 - side;
  const r = x + w / 2 + side;
  const m = (bottom + top) / 2;
  for (const [u, v] of [[l, bottom], [r, bottom], [l, top], [r, top], [x, top], [l, m], [r, m]]) if (!insideRing(wall.ring, u, v)) return false;
  return !wall.holes.some((hole) => insideRing(hole, x, y + h / 2));
}

/** Another wall of the same house stands a little in front of this place (buttresses, doubled walls of the survey). */
const covered = (b, wall, p) => b.walls.some((q) => {
  if (q === wall || q.n[0] * wall.n[0] + q.n[2] * wall.n[2] < 0.95) return false;
  const o = q.points[0];
  const d = (p[0] - o[0]) * q.n[0] + (p[2] - o[2]) * q.n[2];
  return d < 0.02 && d > -0.8 && insideRing(q.ring, ...q.flat(p));
});

/**
 * Which side of the house is the front: towards the nearest road, else where the most free space is.
 * @param {((x, z) => [dx, dz] | null) | null} toRoad vector to the nearest road
 */
function findFront(b, footprints, toRoad) {
  const road = toRoad?.(b.x, b.z);
  let best = null;
  let bestScore = -Infinity;
  for (const wall of b.walls) {
    wall.party = wall.kind === 3;
    wall.free = 0;
    if (wall.party || wall.bottom > 0 || wall.width < 2) continue;
    const c = wall.point(wall.width / 2, 1);
    let free = 1;
    while (free < 14 && !footprints.at(b.x + c[0] + wall.n[0] * free, b.z + c[2] + wall.n[2] * free, -Infinity, b.id)) free += 1.5;
    wall.free = free;
    wall.street = !!road && Math.hypot(road[0] - c[0], road[1] - c[2]) < 8;
    let score = Math.min(wall.width, 12) * 0.5 + free * 0.45;
    if (road) score += ((road[0] * wall.n[0] + road[1] * wall.n[2]) / (Math.hypot(...road) || 1)) * 11;
    if (free < 2) score -= 20;
    if (score > bestScore) { bestScore = score; best = wall; }
  }
  return best;
}

/** Fills `wall.grid` for all walls of a building. */
export function planFacades(b, look, rnd, footprints, toRoad) {
  const { window: w } = look;
  const s = b.style;
  const tall = s === STYLE.hall || s === STYLE.church || s === STYLE.barn;
  const front = findFront(b, footprints, toRoad);
  const shopFront = look.shops && (s === STYLE.shop || ((s === STYLE.oldTown || s === STYLE.timber || (b.use === 1100 && b.floors > 1)) && b.use !== 1000 && (b.use !== 9998 || front?.street) && rnd() < 0.72));
  const foot = front?.point(front.width / 2, 0) ?? [0, 0, 0];
  const base = clamp(b.ground(foot[0], foot[2]) + (shopFront ? 0.08 : look.base), 0.05, 2.6);
  const height = Math.max(2, b.eave - base);
  // storeys as the register knows them, unless they would be impossibly low
  let storeys = clamp(b.floors, 1, 20);
  while (storeys > 1 && height / storeys < 2.2) storeys--;
  let ground = shopFront ? Math.min(w.ground || 3.3, height * 0.62) : 0;
  const rest = storeys > 1 ? (height - ground) / (storeys - (ground ? 1 : 0)) : Math.min(height, w.storey * 1.12);
  if (w.level) storeys = Math.max(1, Math.round(height / w.level));
  const storey = w.level ?? clamp(rest, 2.2, tall ? 60 : 4.4);
  if (!ground) ground = tall ? Math.max(2.4, height) : storey;
  const garden = !shopFront && (look.house || s === STYLE.summer)
    ? b.walls.filter((q) => q !== front && !q.party && q.bottom <= 0 && q.width > 4 && front && q.n[0] * front.n[0] + q.n[2] * front.n[2] < 0.3).sort((p, q) => q.free + q.width - p.free - p.width)[0]
    : null;
  Object.assign(look, { floor: base, storey, ground, storeys, shopFront, front, garden: garden ?? null });

  for (const wall of b.walls) {
    const isFront = wall === front;
    // shops face every street and square they stand at
    const isShop = shopFront && !wall.party && wall.bottom <= 0 && (isFront || (wall.free > 6 && wall.width > 4.5));
    let bay = w.bay;
    if (isShop) bay = Math.max(bay, 2.6);
    if (s === STYLE.garage) bay = wall.width < 4.4 ? wall.width : wall.width < 6.4 ? 6.4 : 2.75;
    const room = wall.width - Math.min(w.margin, wall.width * 0.14) * 2;
    const measured = !isShop && !tall && s !== STYLE.garage && s !== STYLE.canopy && wall.bays;
    const bays = measured ? measured[0] : clamp(Math.round(room / bay - 0.12), 1, 255);
    const bw = measured ? measured[1] : Math.max(0.5, Math.min(room / bays, bay * 1.3));
    const rows = clamp(1 + Math.ceil((wall.top - base - ground) / storey), 1, 40);
    const grid = { bw, fh: storey, u0: measured ? measured[2] : (wall.width - bw * bays) / 2, v0: base, h0: ground, bays, rows, cells: null, openings: [] };
    wall.grid = grid;
    if (wall.party || wall.width < 1.25 || s === STYLE.tower) continue;
    const rise = wall.top - wall.bottom;
    if (wall.bottom > 0.8 && wall.width < 5.5 && rise > 0.55 && rise < 4.4 && (!tall || s === STYLE.hall)) {
      // the front of a dormer: one window where there is room for it below the sloping sides
      const wide = Math.min(wall.width > 3 ? 1.9 : 1.5, wall.width - 0.36);
      const o = { type: OPENING.window, sashes: wall.width > 1.7 ? 2 : 1, top: false, muntins: w.muntins, frame: w.frame, curtain: 1, lintel: 0, w: wide, h: Math.min(1.15, rise - (rise > 0.95 ? 0.4 : 0.3)) };
      const low = rise > 0.95 ? 0.2 : 0.1;
      const places = [0.5, 0.42, 0.58, 0.34, 0.66].flatMap((x) => [low, low + 0.35, low + 0.8].map((sill) => [x * wall.width, sill]));
      const place = o.w > 0.4 && places.find(([x, sill]) => fits(wall, x, wall.bottom + sill, o.w, o.h, 0.04));
      if (place) {
        const [x, sill] = place;
        Object.assign(grid, { bw: wall.width, fh: 60, u0: x - wall.width / 2, v0: wall.bottom, h0: 60, bays: 1, rows: 1, cells: new Uint8Array(8) });
        const seed = Math.floor(rnd() * 256);
        writeCell(grid.cells, 0, seed, { ...o, sill });
        grid.openings.push({ ...o, sill, x, y: wall.bottom + sill, row: 0, col: 0, seed });
      }
      continue;
    }
    const cells = new Uint8Array(bays * rows * 8);
    const widths = Array.from({ length: bays }, () => pickWidth(rnd, w));
    const doorBay = isFront || isShop ? (s === STYLE.skipper || look.old ? Math.floor(bays / 2) : Math.floor(rnd() * bays)) : -1;
    const at = { b, look, rnd, wall, bays, bw, isFront, isGarden: wall === garden, isShop, doorBay };
    for (let row = 0; row < rows; row++) {
      const v0 = row ? base + ground + (row - 1) * storey : base;
      // in the narrowing part of a gable
      const attic = row > 0 && !(insideRing(wall.ring, 0.25, v0 + 2) && insideRing(wall.ring, wall.width - 0.25, v0 + 2));
      for (let col = 0; col < bays; col++) {
        const x = grid.u0 + (col + 0.5) * bw;
        const o = opening({ ...at, row, col, attic, width: widths[col], storey: row ? storey : ground });
        if (!o) continue;
        const wide = o.type === OPENING.garage || o.type === OPENING.glass;
        if (!wide) o.w = Math.min(o.w, bw - 0.12);
        // small windows in the gable, tried in two sizes
        if (attic && o.type === OPENING.window && !fits(wall, x, v0 + o.sill, o.w, o.h)) Object.assign(o, { w: Math.min(o.w, 0.85), h: 1, sill: 0.85, sashes: 1 });
        // under low eaves the windows sit lower and are smaller; the reed of a thatched roof hangs over the top of the wall
        const under = wall.top - (b.soffits.length ? 0.38 : 0.14);
        const low = () => v0 + o.sill + o.h > under || !fits(wall, x, v0 + o.sill, o.w, o.h);
        for (let k = 0; k < 4 && o.type === OPENING.window && !attic && low(); k++) Object.assign(o, { sill: Math.max(0.5, o.sill - 0.14), h: Math.max(0.8, o.h - 0.12) });
        if (o.w < 0.4 || !fits(wall, x, v0 + o.sill, o.w, o.h, wide ? 0.02 : 0.14)) continue;
        if (covered(b, wall, wall.point(x, v0 + o.sill + o.h * 0.5))) continue;
        // hidden behind the garage next door
        const c = wall.point(x, v0 + o.sill + o.h * 0.5, 0.45);
        if (footprints.at(b.x + c[0], b.z + c[2], b.y + c[1] - 0.3, b.id)) continue;
        // below the ground on the uphill side
        if (b.ground(c[0], c[2]) > v0 + o.sill + (o.sill < 0.2 ? 0.6 : 0)) continue;
        const seed = Math.floor(rnd() * 256);
        const whole = { sashes: w.sashes, top: w.top, muntins: w.muntins, shutter: w.shutter, curtain: rnd() < w.curtains ? 1 + Math.floor(rnd() * 3) : 0, frame: w.frame, lintel: w.lintel, leaf: look.door, ...o };
        writeCell(cells, (row * bays + col) * 8, seed, whole);
        grid.openings.push({ ...whole, x, y: v0 + o.sill, row, col, seed });
      }
    }
    if (grid.openings.length) grid.cells = cells;
  }
}

function pickWidth(rnd, w) {
  const r = rnd() * (1 + w.vary);
  if (r < 1) return w.width;
  return r < 1.3 ? 0.7 : r < 1.65 ? w.width * 1.35 : w.width * 0.8;
}

/** What sits in one bay of one storey; null leaves the wall closed. */
function opening({ b, look, rnd, wall, row, col, bays, bw, isFront, isGarden, attic, isShop, width, doorBay, storey }) {
  const { window: w } = look;
  const s = b.style;
  const ground = row === 0;
  const T = OPENING;
  const plain = () => {
    const h = Math.min(w.height, storey - w.sill - 0.18);
    if (h < 0.4) return null;
    const small = width < 0.85;
    const own = small ? Math.min(h, 1) : h;
    return { type: T[w.type], w: width, h: own, sill: w.sill + h - own, sashes: width > 1.9 ? Math.max(2, w.sashes + 1) : width < 0.95 && !w.muntins ? 1 : w.sashes };
  };
  if (look.closed) return isFront && ground && col === Math.floor(bays / 2) ? { type: T.door, w: 0.9, h: 1.85, sill: 0, leaf: look.wood, muntins: 3 } : null;
  if (s === STYLE.garage) {
    if (!isFront || !ground) return ground && !isFront && wall.width > 4 && rnd() < 0.25 ? { type: T.window, w: 0.8, h: 0.6, sill: 1.3, curtain: 0 } : null;
    // garden houses and sheds have a door, garages their gate
    if (b.use === 1310 || b.use === 9998 || wall.width < 2.4 || b.eave < 1.9) return col === Math.floor(bays / 2) ? { type: T.door, w: 0.85, h: 1.85, sill: 0, leaf: look.wood, muntins: 3 } : null;
    return { type: T.garage, w: Math.min(bw - 0.3, 5), h: clamp(b.eave - 0.55, 1.9, 2.2), sill: 0, leaf: look.garage };
  }
  if (s === STYLE.greenhouse) return { type: T.glass, w: bw - 0.02, h: storey - 0.2, sill: 0.1 };
  if (s === STYLE.barn) {
    if (ground && isFront && col === Math.floor(bays / 2) && storey > 2.6) return { type: T.gate, w: Math.min(3.4, bw - 0.3), h: clamp(storey - 0.5, 2.2, 3.6), sill: 0, leaf: look.wood };
    return rnd() < 0.45 ? plain() : null;
  }
  if (s === STYLE.hall) {
    if (!ground) return null;
    if (col % 4 === b.seed % 4 && (isFront || wall.width > 25)) return { type: T.roller, w: Math.min(4, bw - 0.5), h: clamp(storey - 0.6, 2.3, 4.2), sill: 0, leaf: b.seed % 3 ? 6 : 4 };
    if (isFront && col % 4 === (b.seed + 1) % 4) return { type: T.door, w: 1.1, h: 2.1, sill: 0, leaf: 6, muntins: 3 };
    return { type: T.strip, w: bw - 0.7, h: 1, sill: clamp(storey - 1.9, 1.1, 5), sashes: 4, curtain: 0 };
  }
  if (s === STYLE.church) return ground ? { type: T.church, w: 1.4, h: clamp(storey * 0.55, 1.6, 6.3), sill: clamp(storey * 0.22, 1, 2.6), sashes: 2, muntins: 3 } : null;
  if (ground && isShop) {
    if (col === doorBay) return { type: T.door, w: 1.25, h: 2.3, sill: 0, leaf: 2, frame: 2, lintel: LINTEL.none, muntins: 2 };
    return { type: T.shop, w: bw - 0.36, h: clamp(storey - 1.05, 1.6, 2.4), sill: 0.3, sashes: bw > 3 ? 2 : 1, top: false, muntins: 0, shutter: false, curtain: 0, frame: b.seed % 3 ? 2 : 6, lintel: LINTEL.none };
  }
  if (ground && isFront && col === doorBay) {
    // the barn door of the old farmhouses
    if (s === STYLE.farm && look.old && wall.width > 7 && storey > 2.8) return { type: T.gate, w: 2.9, h: Math.min(2.9, storey - 0.25), sill: 0, leaf: look.wood };
    const wide = s === STYLE.apartments || s === STYLE.office || s === STYLE.hotel;
    return { type: T.door, w: wide ? 1.7 : 1.08, h: Math.min(2.12, storey - 0.25), sill: 0, leaf: s === STYLE.farm ? look.wood : look.door, muntins: wide ? 2 : look.doorKind };
  }
  if (attic) {
    // the gable's windows gather around the middle
    if (Math.abs(col - (bays - 1) / 2) > 1.2 || rnd() < 0.12) return null;
    const o = plain();
    return o && { ...o, w: Math.min(o.w, 1.15), h: Math.min(o.h, 1.25), sashes: Math.min(o.sashes, 2) };
  }
  if ((s === STYLE.apartments || s === STYLE.hotel) && isGarden && col % 2 === 0) return { type: T.french, w: 1.9, h: Math.min(2.15, storey - 0.3), sill: 0.05, sashes: 2, muntins: 0, top: false, balcony: row > 0 };
  if (isGarden && ground && width > 1) return { type: T.french, w: Math.min(width * 1.4, 2.4), h: Math.min(2.12, storey - 0.28), sill: 0.02, sashes: 2, top: false };
  if (s === STYLE.summer && ground && isFront && rnd() < 0.4) return { type: T.french, w: 1.8, h: Math.min(2, storey - 0.25), sill: 0.02, sashes: 2 };
  // the side walls have fewer windows
  if (!isFront && !isGarden && look.house && rnd() < 0.3) return null;
  return plain();
}
