/**
 * The churches. Masses, heights and orientation: LoD2 model of the state of North Rhine-Westphalia (Lübbecke), Danmarks Højdemodel
 * (Fanø); look after aerial and street photographs.
 */
import { KIND } from './kit.js';

const SANDSTONE = { scan: 'stone_wall', color: [0.43, 0.34, 0.215] };
const DRESSED = { scan: 'plaster_rough', color: [0.44, 0.37, 0.26] };
const RED_TILES = { scan: 'roof_tiles', color: [0.33, 0.125, 0.07] };
const SLATE = { scan: 'slate', color: [0.075, 0.09, 0.115] };
const GOLD = { color: [0.9, 0.62, 0.22], kind: KIND.metal };
const IRON = { color: [0.02, 0.02, 0.022] };
const OAK = { scan: 'wood_planks', color: [0.09, 0.05, 0.028] };
const LOUVRES = { scan: 'wood_planks', color: [0.05, 0.047, 0.042] };
const LEADED = { color: [0.13, 0.75, 0.16], kind: KIND.glass };
const COPPER = { scan: 'metal_corrugated', color: [0.16, 0.3, 0.24] };
const PAINT = { color: [0.72, 0.71, 0.68] };
const CLEAR = { color: [0, 0, 0.12], kind: KIND.glass };
const TAR = { color: [0.012, 0.012, 0.013] };

const DEG = Math.PI / 180;

/** Walls around a rectangle, each through `build(length)` in its own plane: x along the wall from its middle, z = 0 its face. */
function around(m, [x0, x1], [z0, z1], sides) {
  const [cx, cz, w, d] = [(x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0];
  if (sides.south) m.at([cx, 0, z1], 0, () => sides.south(w));
  if (sides.east) m.at([x1, 0, cz], 90 * DEG, () => sides.east(d));
  if (sides.north) m.at([cx, 0, z0], 180 * DEG, () => sides.north(w));
  if (sides.west) m.at([x0, 0, cz], -90 * DEG, () => sides.west(d));
}

/** Saddle roof along x with eaves overhanging by `over` and gables ending at x0, x1. */
function saddle(m, [x0, x1], [z0, z1], eave, ridge, material, { over = 0.35, thickness = 0.22, edge = OAK } = {}) {
  const cz = (z0 + z1) / 2;
  const slope = (ridge - eave) / (z1 - cz);
  const drop = eave - over * slope;
  m.slab([[x0, drop, z1 + over], [x1, drop, z1 + over], [x1, ridge, cz], [x0, ridge, cz]], material, thickness, edge);
  m.slab([[x1, drop, z0 - over], [x0, drop, z0 - over], [x0, ridge, cz], [x1, ridge, cz]], material, thickness, edge);
  m.tube([[x0, ridge + 0.02, cz], [x1, ridge + 0.02, cz]], 0.14, material, 8);
}

const gable = (w, eave, ridge) => [[-w / 2, 0], [w / 2, 0], [w / 2, eave], [0, ridge], [-w / 2, eave]];
const plain = (w, h) => [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]];

/** St.-Andreas-Kirche, Lübbecke: Romanesque west tower, Gothic hall under one steep roof, choir with two sacristies. */
export function andreas(m) {
  m.at([0, 0, 0], -2 * DEG, () => {
    const [x0, x1] = [-15.6, 16.7];
    const [z0, z1] = [-12.9, 12.75];
    const [eave, ridge] = [10.6, 25.7];
    const bay = (x, w = 2.7, h = 6.6) => ({ x, y: 2.5, w, h, arch: 'gothic', depth: 0.55, fill: LEADED, reveal: DRESSED, tracery: DRESSED, lights: w > 2.4 ? 3 : 2, surround: { width: 0.24, out: 0.06, material: DRESSED } });
    const portal = { x: 2.4 - 0.55, y: 0, w: 2.2, h: 3.6, arch: 'gothic', depth: 0.7, fill: OAK, reveal: DRESSED, surround: { width: 0.4, out: 0.14, material: DRESSED, sill: false } };
    const mid = (x0 + x1) / 2;
    const wall = (openings) => (w) => m.wall(plain(w, eave), SANDSTONE, openings);
    around(m, [x0, x1], [z0, z1], {
      south: wall([bay(-12 - mid), bay(-4.6 - mid), { ...bay(portal.x, 2.2, 3.7), y: 5.2 }, portal, bay(11 - mid)]),
      north: wall([bay(mid - 11.2), bay(mid - 3.6), bay(mid + 4), bay(mid + 11.4)]),
      east: (w) => m.wall(gable(w, eave, ridge), SANDSTONE, [
        { x: 0, y: 19.6, w: 0.9, h: 2.4, arch: 'gothic', fill: LOUVRES, reveal: DRESSED },
        { x: -9.6, y: 4.2, w: 1.7, h: 5, arch: 'gothic', depth: 0.5, fill: LEADED, reveal: DRESSED, tracery: DRESSED },
        { x: 9.6, y: 4.2, w: 1.7, h: 5, arch: 'gothic', depth: 0.5, fill: LEADED, reveal: DRESSED, tracery: DRESSED }]),
      west: (w) => m.wall(gable(w, eave, ridge), SANDSTONE, [
        { x: -8.6, y: 4, w: 1.6, h: 4.6, arch: 'gothic', depth: 0.5, fill: LEADED, reveal: DRESSED, tracery: DRESSED },
        { x: 8.6, y: 4, w: 1.6, h: 4.6, arch: 'gothic', depth: 0.5, fill: LEADED, reveal: DRESSED, tracery: DRESSED }]),
    });
    saddle(m, [x0 + 0.05, x1 - 0.3], [z0, z1], eave, ridge, RED_TILES, { over: 0.42 });
    // verge of the east gable, a little above the tiles
    for (const s of [-1, 1]) m.beam([x1 - 0.18, eave - 0.1, s > 0 ? z1 + 0.1 : z0 - 0.1], [x1 - 0.18, ridge + 0.2, (z0 + z1) / 2], 0.42, 0.34, DRESSED);
    m.box([x0, 0, z0 - 0.12], [x1, 0.9, z1 + 0.12], DRESSED);
    m.box([x0, eave - 0.45, z0 - 0.16], [x1, eave - 0.15, z1 + 0.16], DRESSED, 'xX');
    // small dormers on the wide roof
    for (const [x, t] of [[-8, 0.34], [4, 0.34], [-2, 0.62], [10, 0.62]]) {
      for (const s of [-1, 1]) {
        const y = eave + (ridge - eave) * t;
        const z = (z0 + z1) / 2 + s * ((z1 - z0) / 2) * (1 - t);
        m.at([x, y, z], s > 0 ? 0 : Math.PI, () => {
          m.wall([[-0.45, -0.1], [0.45, -0.1], [0.45, 0.55], [-0.45, 0.55]], LOUVRES);
          m.slab([[-0.6, 0.52, 0.18], [0.6, 0.52, 0.18], [0.6, 1.12, -1], [-0.6, 1.12, -1]], RED_TILES, 0.08);
          m.quad([0.45, -0.1, 0], [0.45, 0.55, -0.55], [0.45, 0.55, 0], [0.45, 0.55, 0], SLATE);
          m.quad([-0.45, -0.1, 0], [-0.45, 0.55, 0], [-0.45, 0.55, -0.55], [-0.45, 0.55, -0.55], SLATE);
        });
      }
    }
    // stepped buttresses
    const buttress = () => {
      m.box([-0.6, 0, -0.3], [0.6, 4.4, 1.45], SANDSTONE);
      m.face([[-0.6, 4.4, 1.45], [0.6, 4.4, 1.45], [0.6, 5, 1], [-0.6, 5, 1]], DRESSED);
      m.box([-0.6, 4.4, -0.3], [0.6, 8, 1], SANDSTONE);
      m.face([[-0.7, 7.95, 1.12], [0.7, 7.95, 1.12], [0.7, 9.4, -0.05], [-0.7, 9.4, -0.05]], DRESSED);
      for (const s of [-1, 1]) m.face([[0.6 * s, 8, 1], [0.6 * s, 8, 0], [0.6 * s, 9.35, 0]], SANDSTONE, { flip: s < 0 });
    };
    for (const x of [-8.1, -1.4, 5.5]) { m.at([x, 0, z1], 0, buttress); m.at([x + 0.4, 0, z0], Math.PI, buttress); }
    for (const [x, z, a] of [[x1, z1, 45], [x1, z0, 135], [x0, z0, 225], [x0, z1, 315]]) m.at([x, 0, z], a * DEG, buttress);

    // choir
    const c = { x: [x1, 24.1], z: [-5.1, 6.2], eave: 9.6, ridge: 18.4 };
    const choirWindow = (x) => ({ ...bay(x, 2, 5.6), y: 2.8 });
    around(m, c.x, c.z, {
      south: (w) => m.wall(plain(w, c.eave), SANDSTONE), north: (w) => m.wall(plain(w, c.eave), SANDSTONE),
      east: (w) => m.wall(gable(w, c.eave, c.ridge), SANDSTONE, [choirWindow(-3.2), { ...choirWindow(0), w: 2.7, h: 7.4, lights: 3 }, choirWindow(3.2)]),
    });
    saddle(m, [c.x[0], c.x[1] + 0.25], c.z, c.eave, c.ridge, SLATE, { over: 0.3 });
    for (const s of [0, 1]) {
      const z = s ? [c.z[1], 10.5] : [-9.6, c.z[0]];
      const [low, high] = [4.5, 7.3];
      m.at([22.5, 0, (z[0] + z[1]) / 2], 90 * DEG, () => m.wall(plain(z[1] - z[0], low), SANDSTONE, [{ x: 0, y: 1.6, w: 1.1, h: 2, arch: 'gothic', fill: LEADED, reveal: DRESSED, surround: { width: 0.18, out: 0.04, material: DRESSED } }]));
      const face = [[x1, 0], [22.5, 0], [22.5, low], [x1, high]];
      m.face((s ? face : [...face].reverse()).map(([x, y]) => [x, y, s ? z[1] : z[0]]), SANDSTONE);
      m.slab([[22.8, low - 0.12, z[1] + (s ? 0.25 : 0)], [22.8, low - 0.12, z[0] - (s ? 0 : 0.25)], [x1, high, z[0] - (s ? 0 : 0.25)], [x1, high, z[1] + (s ? 0.25 : 0)]], RED_TILES, 0.16, OAK);
    }
  });

  // west tower
  m.at([-19.15, 0, -0.85], -3.4 * DEG, () => {
    const h = 29.8;
    const r = 4.85;
    const belfry = (x, y, w, tall) => [-0.31, 0.31].map((o) => ({ x: x + o * w * 1.75, y, w, h: tall, arch: 'round', depth: 0.75, fill: LOUVRES, reveal: DRESSED, surround: { width: 0.17, out: 0.05, material: DRESSED } }));
    const face = (extra) => (w) => m.wall(plain(w, h), SANDSTONE, [...belfry(-2.05, 24.6, 0.85, 2.7), ...belfry(2.05, 24.6, 0.85, 2.7), ...belfry(0, 20.1, 1.05, 2.9), { x: 0, y: 14.4, w: 0.45, h: 1.7, arch: 'round', depth: 0.8, fill: LOUVRES, reveal: DRESSED }, ...extra], { depth: 0.6 });
    around(m, [-r, r], [-r, r], {
      south: face([{ x: 0.6, y: 8.2, w: 0.45, h: 1.6, arch: 'round', depth: 0.8, fill: LOUVRES, reveal: DRESSED }]),
      north: face([]), east: face([]),
      west: face([{ x: 0, y: 0, w: 2.4, h: 4.2, arch: 'round', depth: 1, fill: OAK, reveal: DRESSED, surround: { width: 0.45, out: 0.12, material: DRESSED, sill: false } },
        { x: 0, y: 6.6, w: 1.3, h: 3.4, arch: 'round', depth: 0.8, fill: LEADED, reveal: DRESSED }]),
    });
    for (const [y, out, t] of [[0, 0.16, 1], [12.6, 0.1, 0.25], [18.9, 0.1, 0.25], [23.9, 0.1, 0.25], [h - 0.35, 0.22, 0.4]]) m.box([-r - out, y, -r - out], [r + out, y + t, r + out], DRESSED, y ? '' : 'y');
    // spire: from the square to an eight-sided needle
    const base = r + 0.55;
    const [y0, y1, top] = [h, h + 5.2, 54];
    const oct = (k, y, rad) => { const a = (k * 45 + 22.5) * DEG; return [Math.sin(a) * rad, y, Math.cos(a) * rad]; };
    const rad = 3.75;
    const corner = (k) => { const a = (k * 90 + 45) * DEG; return [Math.sin(a) * base * Math.SQRT2, y0, Math.cos(a) * base * Math.SQRT2]; };
    for (let k = 0; k < 4; k++) {
      m.face([corner(k + 3), corner(k), oct(2 * k, y1, rad), oct(2 * k + 7, y1, rad)], SLATE);
      m.face([corner(k), oct(2 * k + 1, y1, rad), oct(2 * k, y1, rad)], SLATE);
    }
    for (let k = 0; k < 8; k++) {
      m.face([oct(k + 7, y1, rad), oct(k, y1, rad), [0, top, 0]], SLATE);
      m.beam(oct(k, y1, rad), [0, top, 0], 0.12, 0.08, SLATE);
    }
    m.box([-base, y0 - 0.12, -base], [base, y0, base], OAK, '');
    // the clock looks out of a dormer at the foot of the spire
    for (const a of [0, 90, 180, 270]) {
      m.at([0, 0, 0], a * DEG, () => m.at([0, h + 1.9, 5.12], 0, () => {
        m.wall([[-1.05, -1.2], [1.05, -1.2], [1.05, 1], [0, 1.75], [-1.05, 1]], { color: [0.03, 0.032, 0.036] });
        m.turned([[0.92, 0.03], [0.92, 0.05], [0, 0.05]].map(([q, y]) => [q, y]), { color: [0.75, 0.73, 0.68] }, { sides: 1, smooth: false });
        const disc = (rr, z, mat) => m.face(Array.from({ length: 24 }, (_, i) => [Math.cos((i / 12) * Math.PI) * rr, Math.sin((i / 12) * Math.PI) * rr, z]), mat);
        disc(0.95, 0.03, GOLD);
        disc(0.87, 0.045, { color: [0.02, 0.025, 0.035] });
        for (let i = 0; i < 12; i++) { const t = i * 30 * DEG; m.beam([Math.sin(t) * 0.68, Math.cos(t) * 0.68, 0.055], [Math.sin(t) * 0.82, Math.cos(t) * 0.82, 0.055], i % 3 ? 0.045 : 0.08, 0.02, GOLD); }
        for (const s of [-1, 1]) {
          m.face([[1.05 * s, -1.2, 0], [1.05 * s, -1.2, -0.6], [1.05 * s, 1, -2.4], [1.05 * s, 1, 0]], SLATE, { flip: s < 0 });
          const q = [[0, 1.8, 0.14], [0, 1.8, -3], [1.2 * s, 0.92, -2.6], [1.2 * s, 0.92, 0.14]];
          m.face(s > 0 ? [q[0], q[3], q[2], q[1]] : q, SLATE);
        }
      }));
    }
    m.turned([[0.12, top - 0.6], [0.09, top + 0.5]], IRON, { sides: 8 });
    m.turned([[0.03, top + 0.45], [0.26, top + 0.62], [0.34, top + 0.85], [0.26, top + 1.08], [0.03, top + 1.25]], GOLD, { sides: 14 });
    m.beam([0, top + 1.2, 0], [0, top + 3.2, 0], 0.08, 0.08, GOLD);
    m.beam([-0.6, top + 2.35, 0], [0.6, top + 2.35, 0], 0.08, 0.08, GOLD);
    m.face([[-0.5, top + 3.2, 0], [0.45, top + 3.2, 0], [0.75, top + 3.75, 0], [0.35, top + 3.6, 0], [-0.2, top + 3.65, 0], [-0.55, top + 4, 0], [-0.72, top + 3.6, 0]], GOLD);
    m.face([[-0.5, top + 3.2, 0.01], [0.45, top + 3.2, 0.01], [0.75, top + 3.75, 0.01], [0.35, top + 3.6, 0.01], [-0.2, top + 3.65, 0.01], [-0.55, top + 4, 0.01], [-0.72, top + 3.6, 0.01]].reverse(), GOLD);
  });
}

/** Nordby Kirke: brick meeting house of 1786 under a hipped roof with a copper turret. */
export function nordby(m) {
  const BRICK = { scan: 'brick_old', color: [0.26, 0.14, 0.098] };
  const TILES = { scan: 'roof_tiles_dark', color: [0.032, 0.034, 0.04] };
  const RIDGE = { color: [0.55, 0.54, 0.5] };
  m.at([-0.8, 0, 0], -15.7 * DEG, () => {
    const [l, w] = [14.7, 8.85];
    const [eave, ridge, hip] = [4.7, 12.2, 5.7];
    const window = (x) => ({ x, y: 1.55, w: 1.25, h: 1.95, arch: 'flat', depth: 0.16, fill: CLEAR, reveal: BRICK, sill: PAINT, frame: PAINT, frameWidth: 0.08, mullions: 1, transoms: 2 });
    const wall = (xs) => (len) => { m.wall(plain(len, eave), BRICK, xs.map(window)); };
    around(m, [-l, l], [-w, w], { south: wall([-12.4, -8.6, 2.2, 5.9, 9.4, 12.6]), north: wall([-12.6, -9.4, -5.6, 6.6, 9.6, 12.6]), east: wall([-6.2, 6.2]), west: wall([-5.4, 0, 5.4]) });
    m.box([-l - 0.06, 0, -w - 0.06], [l + 0.06, 0.55, w + 0.06], TAR);
    m.box([-l - 0.14, eave - 0.42, -w - 0.14], [l + 0.14, eave - 0.2, w + 0.14], PAINT, '');
    m.box([-l - 0.26, eave - 0.2, -w - 0.26], [l + 0.26, eave, w + 0.26], PAINT, '');
    const o = 0.42;
    const [a, b, c, d] = [[-l - o, eave - 0.05, w + o], [l + o, eave - 0.05, w + o], [l + o, eave - 0.05, -w - o], [-l - o, eave - 0.05, -w - o]];
    const [r0, r1] = [[-l + hip, ridge, 0], [l - hip, ridge, 0]];
    m.face([a, b, r1, r0], TILES); m.face([c, d, r0, r1], TILES); m.face([b, c, r1], TILES); m.face([d, a, r0], TILES);
    m.quad(d, c, b, a, PAINT);
    for (const q of [[r0, r1], [a, r0], [d, r0], [b, r1], [c, r1]]) m.beam(q[0], q[1], 0.28, 0.12, RIDGE);
    // porches
    const porch = (at, turn, half, deep, peak, door) => m.at(at, turn, () => {
      const e = 3.1;
      m.wall(gable(half * 2, e, peak), BRICK, door ? [{ x: 0, y: 0.1, w: 1.5, h: 2.5, arch: 'segment', depth: 0.25, fill: OAK, reveal: BRICK, frame: PAINT, mullions: 1 }] : [window(0)].map((q) => ({ ...q, w: 0.9, h: 1.3 })));
      for (const s of [-1, 1]) {
        m.face([[half * s, 0, 0], [half * s, 0, -deep], [half * s, e, -deep], [half * s, e, 0]], BRICK, { flip: s < 0 });
        const q = [[0, peak + 0.1, 0.2], [0, peak + 0.1, -deep - 3.5], [(half + 0.3) * s, e - 0.15, -deep - 3.5], [(half + 0.3) * s, e - 0.15, 0.2]];
        m.face(s > 0 ? [q[0], q[3], q[2], q[1]] : q, TILES);
        m.beam([half * 1.08 * s, e - 0.2, 0.12], [0, peak + 0.12, 0.12], 0.22, 0.28, PAINT);
        m.box([half * s - (s > 0 ? 0 : 0.05), 0, -deep], [half * s + (s > 0 ? 0.05 : 0), 0.55, 0.05], TAR);
      }
      m.tube([[0, peak + 0.12, 0.1], [0, peak + 0.12, -deep - 3]], 0.12, RIDGE, 6);
    });
    porch([-2.8, 0, w + 3.9], 0, 3.3, 3.9, 6.3, true);
    porch([2.2, 0, -w - 4.1], Math.PI, 3.3, 4.1, 6.3, true);
    porch([l + 4.6, 0, 0.9], Math.PI / 2, 3.35, 4.6, 6.7, false);
    // turret
    m.turned([[1.25, ridge - 1.2], [1.2, 13.4], [1.35, 13.5]], COPPER, { sides: 8, smooth: false, start: 22.5 * DEG });
    for (let k = 0; k < 8; k++) { const t = (k * 45 + 22.5) * DEG; m.beam([Math.sin(t) * 1.02, 13.5, Math.cos(t) * 1.02], [Math.sin(t) * 1.02, 15.1, Math.cos(t) * 1.02], 0.2, 0.2, COPPER); }
    m.turned([[0.02, 13.75], [0.38, 13.75], [0.3, 14.3], [0.12, 14.6], [0.02, 14.62]], { color: [0.3, 0.2, 0.08], kind: KIND.metal }, { sides: 12 });
    m.turned([[1.3, 15.05], [1.34, 15.2], [1.18, 15.6], [0.95, 16.2], [0.62, 16.7], [0.24, 16.95], [0.2, 17.15], [0.1, 17.3], [0.05, 17.5]], COPPER, { sides: 16 });
    m.turned([[0.04, 17.45], [0.03, 19]], IRON, { sides: 6 });
    m.turned([[0.02, 17.75], [0.16, 17.92], [0.02, 18.1]], GOLD, { sides: 10 });
    m.face([[0.05, 18.4, 0], [0.7, 18.35, 0], [0.55, 18.55, 0], [0.7, 18.75, 0], [0.05, 18.7, 0]], GOLD);
    m.face([[0.05, 18.4, 0.01], [0.7, 18.35, 0.01], [0.55, 18.55, 0.01], [0.7, 18.75, 0.01], [0.05, 18.7, 0.01]].reverse(), GOLD);
  });
}

/** Sønderho Kirke: broad hall of 1782, bare brick, on both gables a small arch for the bell under a cross (photos on Wikimedia Commons). */
export function sonderho(m) {
  const ROOF = { scan: 'slate', color: [0.105, 0.115, 0.13] };
  const BRICK = { scan: 'brick_old', color: [0.2, 0.105, 0.078] };
  const LIME = { scan: 'plaster_smooth', color: [0.62, 0.6, 0.55] };
  m.at([1.15, 0, -1.45], 8 * DEG, () => {
    const [l, w] = [13, 8.6];
    const [eave, ridge] = [4.2, 9.7];
    const iron = { fill: CLEAR, reveal: BRICK, frame: IRON, frameWidth: 0.05, arch: 'round', depth: 0.22 };
    const window = (x) => ({ ...iron, x, y: 1.2, w: 0.82, h: 1.75, mullions: 2, transoms: 4 });
    const wall = (xs) => (len) => m.wall(plain(len, eave), BRICK, xs.map(window));
    around(m, [-l, l], [-w, w], { south: wall([-10.8, 2.2, 5.6, 9.2]), north: wall([-10, -6, -2, 2, 6, 10]) });
    saddle(m, [-l + 0.4, l - 0.4], [-w, w], eave, ridge, ROOF, { over: 0.3, thickness: 0.14, edge: PAINT });
    const disc = (x, y, r, z, material) => m.face(Array.from({ length: 20 }, (_, i) => [x + Math.cos((i / 10) * Math.PI) * r, y + Math.sin((i / 10) * Math.PI) * r, z]), material);
    for (const s of [-1, 1]) {
      m.at([l * s, 0, 0], s > 0 ? Math.PI / 2 : -Math.PI / 2, () => {
        const [half, knee, foot, top] = [w + 0.12, eave + 1.35, ridge + 0.35, ridge + 2.65];
        const shape = [[-half, 0], [half, 0], [half, knee], [half - 0.95, knee], [1.05, foot], [1.05, top - 0.55], [0, top], [-1.05, top - 0.55], [-1.05, foot], [-half + 0.95, knee], [-half, knee]];
        const small = { ...iron, w: 0.66, h: 1.25, y: 5.15, mullions: 1, transoms: 3 };
        m.wall(shape, BRICK, [
          ...[-6.1, -2.05, 2.05, 6.1].map(window),
          { ...small, x: -1.25, frame: PAINT }, { ...small, x: 1.25, frame: PAINT }, { ...small, x: 0, h: 1.1 }, { ...small, x: 0, y: 7.1, w: 0.75, h: 1.3 },
          { x: 0, y: foot + 0.35, w: 1.05, h: 1.55, arch: 'round', depth: 0.6, reveal: BRICK, fill: { color: [0.42, 0.55, 0.75] } },
        ]);
        m.at([0, 0, -0.6], Math.PI, () => m.wall(shape, BRICK, [{ x: 0, y: foot + 0.35, w: 1.05, h: 1.55, arch: 'round', depth: 0.05, reveal: BRICK, fill: { color: [0.42, 0.55, 0.75] } }]));
        for (const x of [-3.8, 3.8]) { disc(x, 5.75, 0.62, 0.01, { scan: 'brick_old', color: [0.17, 0.09, 0.07] }); disc(x, 5.75, 0.5, 0.02, PAINT); }
        for (const x of [-1.3, 1.3]) { disc(x, 7.6, 0.36, 0.01, { scan: 'brick_old', color: [0.17, 0.09, 0.07] }); disc(x, 7.6, 0.27, 0.02, PAINT); }
        // white coping along the top
        for (let i = 2; i < shape.length - 1; i++) {
          const [p, q] = [shape[i], shape[i + 1]];
          if (p[0] === q[0]) continue;
          m.beam([p[0], p[1] + 0.05, -0.3], [q[0], q[1] + 0.05, -0.3], 0.78, 0.12, LIME);
        }
        // iron anchors of the beams
        for (const x of [-7.2, -4.1, 0, 4.1, 7.2]) m.beam([x, 3.9, 0.04], [x, 4.6, 0.04], 0.06, 0.04, IRON);
        m.beam([0, top, -0.3], [0, top + 1.15, -0.3], 0.09, 0.09, IRON);
        m.beam([-0.34, top + 0.78, -0.3], [0.34, top + 0.78, -0.3], 0.09, 0.09, IRON);
      });
    }
    m.box([-l - 0.05, 0, -w - 0.05], [l + 0.05, 0.35, w + 0.05], TAR);
    // south porch
    m.at([-4.9, 0, w + 5.7], 0, () => {
      const [h, e, p] = [2.7, 3.45, 5.3];
      m.wall(gable(h * 2, e + 0.2, p + 0.25), BRICK, [{ x: 0, y: 0.1, w: 1.5, h: 2.4, arch: 'round', depth: 0.35, fill: { scan: 'wood_planks', color: [0.05, 0.1, 0.075] }, reveal: LIME }]);
      for (const s of [-1, 1]) {
        m.face([[h * s, 0, 0], [h * s, 0, -5.7], [h * s, e, -5.7], [h * s, e, 0]], BRICK, { flip: s < 0 });
        const q = [[0, p, -0.25], [0, p, -8.5], [(h + 0.25) * s, e - 0.2, -8.5], [(h + 0.25) * s, e - 0.2, -0.25]];
        m.face(s > 0 ? [q[0], q[3], q[2], q[1]] : q, ROOF);
        m.beam([h * s * 1.02, e + 0.25, -0.1], [0, p + 0.3, -0.1], 0.42, 0.1, LIME);
      }
    });
  });
}
