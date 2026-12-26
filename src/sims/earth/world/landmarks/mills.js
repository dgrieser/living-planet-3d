/** Windmills: a fixed body, a cap that turns into the wind and the sails on its shaft. */
import * as THREE from 'three/webgpu';
import { KIND } from './kit.js';

const DEG = Math.PI / 180;
const rotationZ = (a) => new THREE.Matrix4().makeRotationZ(a);
const rotationX = (a) => new THREE.Matrix4().makeRotationX(a);
const OAK = { scan: 'wood_planks', color: [0.09, 0.055, 0.032] };
const GREY_WOOD = { scan: 'wood_planks', color: [0.16, 0.145, 0.125] };
const WHITE_WOOD = { color: [0.66, 0.65, 0.61] };
const RED_WOOD = { color: [0.3, 0.035, 0.022] };
const BLACK_WOOD = { color: [0.014, 0.013, 0.013] };
const IRON = { color: [0.03, 0.03, 0.032] };
const CLEAR = { color: [0, 0, 0.1], kind: KIND.glass };
const BRICK = { scan: 'brick_red', color: [0.27, 0.15, 0.09] };
const DARK_WOOD = { scan: 'wood_planks', color: [0.11, 0.088, 0.068] };

/** One of the four sails, pointing up from the shaft: stock, bars and hemlaths, the cloth partly set. */
function sail(m, length, { width = 1.75, lead = 0.28, cloth = 0.55, wood = WHITE_WOOD, stock = wood } = {}) {
  m.beam([0, 0, 0], [0, length * 0.55, 0], 0.26, 0.28, stock);
  m.beam([0, length * 0.55, 0.02], [0, length, 0.02], 0.17, 0.18, stock);
  const from = length * 0.17;
  const n = Math.round((length - from) / 0.36);
  // the bars are twisted towards the tip like a propeller
  const pitch = (y) => (18 - 17 * ((y - from) / (length - from))) * DEG;
  const at = (x, y, off = 0) => [x * Math.cos(pitch(y)), y, 0.1 - x * Math.sin(pitch(y)) + off];
  for (let i = 0; i <= n; i++) {
    const y = from + ((length - 0.1 - from) * i) / n;
    m.beam(at(-lead, y), at(width, y), 0.05, 0.05, wood);
  }
  for (const x of [-lead, width * 0.5, width]) for (let i = 0; i < 4; i++) { const [a, b] = [i / 4, (i + 1) / 4].map((t) => from + (length - 0.1 - from) * t); m.beam(at(x, a), at(x, b), 0.045, 0.045, wood); }
  if (!cloth) return;
  const canvas = { scan: 'plaster_rough', color: [0.5, 0.43, 0.32] };
  for (let i = 0; i < 6; i++) {
    const [a, b] = [i / 6, (i + 1) / 6].map((t) => from + (length - 0.15 - from) * t);
    const wide = 0.1 + (width - 0.12) * cloth;
    const q = [at(0.08, a, 0.05), at(wide, a, 0.05), at(wide, b, 0.05), at(0.08, b, 0.05)];
    m.face(q, canvas);
    m.face([...q].reverse().map(([x, y, z]) => [x, y, z - 0.02]), canvas);
  }
}
function sails(m, length, options) {
  for (let k = 0; k < 4; k++) m.under(rotationZ(k * 90 * DEG), () => sail(m, length, options));
  m.under(rotationX(90 * DEG), () => m.turned([[0.36, -0.5], [0.4, 0.25], [0.3, 0.45], [0, 0.5]], IRON, { sides: 12 }));
}

/** Shingled cap like an upturned boat with a fantail behind. */
function boatCap(m, r, h, material) {
  const ribs = 12;
  const section = (z) => {
    const t = Math.abs(z) / (r * 1.12);
    const half = r * 1.05 * Math.sqrt(Math.max(0, 1 - t ** 2.6));
    return Array.from({ length: 9 }, (_, i) => { const a = (i / 8) * Math.PI; return [Math.cos(a) * half, Math.sin(a) ** 0.8 * h * (0.72 + 0.28 * (1 - t * t)), z]; });
  };
  for (let i = 0; i < ribs; i++) {
    const [a, b] = [section(-r * 1.12 + (2.24 * r * i) / ribs), section(-r * 1.12 + (2.24 * r * (i + 1)) / ribs)];
    for (let k = 0; k < 8; k++) m.face([b[k], a[k], a[k + 1], b[k + 1]].filter((p, j, all) => all.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < 1e-4) === j), material);
  }
  m.turned([[r * 1.08, -0.35], [r * 1.08, 0]], DARK_WOOD, { sides: 28 });
  m.box([-r * 0.55, -0.1, r * 0.6], [r * 0.55, h * 0.66, r * 1.12], material, '');
  const back = -r - 2.1;
  for (const s of [-1, 1]) {
    m.beam([0.75 * s, 0.4, -r * 0.4], [0.45 * s, 0.7, back], 0.18, 0.2, DARK_WOOD);
    m.beam([0.7 * s, 0.1, -r], [0.3 * s, h + 0.7, back], 0.14, 0.14, DARK_WOOD);
  }
  m.beam([-0.45, 0.7, back], [0.45, 0.7, back], 0.14, 0.14, DARK_WOOD);
  m.at([0, h + 0.7, back], 90 * DEG, () => {
    for (let k = 0; k < 8; k++) {
      m.under(rotationZ(k * 45 * DEG), () => {
        m.beam([0, 0, 0], [0, 1.75, 0], 0.06, 0.06, DARK_WOOD);
        for (const z of [0, 0.02]) { const q = [[0.05, 0.5, z], [0.5, 0.6, z + 0.25], [0.5, 1.7, z + 0.25], [0.05, 1.7, z]]; m.face(z ? q : [...q].reverse(), DARK_WOOD); }
      });
    }
  });
}

/** Onion-shaped cap with a finial, a small wheel behind turns it into the wind. */
function onionCap(m, r, h, material) {
  m.turned([[r * 1.06, -0.25], [r * 1.12, 0.1], [r * 1.14, h * 0.2], [r * 1.02, h * 0.42], [r * 0.72, h * 0.62], [r * 0.38, h * 0.76], [r * 0.16, h * 0.9], [r * 0.07, h]], material, { sides: 24 });
  m.turned([[0.05, h - 0.05], [0.14, h + 0.12], [0.05, h + 0.3], [0.02, h + 1]], IRON, { sides: 8 });
  m.box([-r * 0.62, -0.1, r * 0.55], [r * 0.62, h * 0.42, r * 1.1], material, '');
  const back = -r - 1.15;
  for (const s of [-1, 1]) {
    m.beam([0.7 * s, 0.35, -r * 0.7], [0.32 * s, 0.75, back], 0.15, 0.16, DARK_WOOD);
    m.beam([0.6 * s, 0.7, back + 0.2], [0.18 * s, h * 0.86, back], 0.1, 0.1, DARK_WOOD);
  }
  m.at([0, h * 0.86, back], 90 * DEG, () => {
    for (let k = 0; k < 8; k++) {
      m.under(rotationZ(k * 45 * DEG), () => {
        m.beam([0, 0, 0], [0, 1.25, 0], 0.05, 0.05, WHITE_WOOD);
        for (const z of [0, 0.02]) for (const [a, b, paint] of [[0.4, 1.02, WHITE_WOOD], [1.02, 1.22, RED_WOOD]]) { const q = [[0.04, a, z], [0.36, a, z + 0.2], [0.36, b, z + 0.2], [0.04, b, z]]; m.face(z ? q : [...q].reverse(), paint); }
      });
    }
  });
}

const windowOn = (side, y, w = 0.7, h = 1.05, extra = {}) => ({ side, x: 0, y, w, h, arch: 'flat', depth: 0.18, fill: CLEAR, frame: WHITE_WOOD, frameWidth: 0.05, mullions: 1, transoms: 1, reveal: WHITE_WOOD, ...extra });
const doorOn = (side, y = 0.05, w = 1.15, h = 2.05, material = OAK) => ({ side, x: 0, y, w, h, arch: 'segment', depth: 0.25, fill: material, reveal: WHITE_WOOD });

/**
 * The parts are built separately because they move.
 * @returns {{ body(m), cap(m), sails(m), hub: { y, z }, capY }}
 */
export function mill(name) {
  if (name === 'sonderho_mill') {
    // eight-sided body under tarred felt on a whitewashed ground floor; gallery on black struts, everything of wood that turns or is a
    // railing is red and white (photos by Ragnar1904 on Wikimedia Commons)
    const TAR = { scan: 'bitumen', color: [0.03, 0.033, 0.039] };
    const WASH = { scan: 'plaster_smooth', color: [0.72, 0.71, 0.67] };
    const start = 8 * DEG;
    return {
      capY: 11.55, hub: { y: 0.75, z: 2.95 },
      body(m) {
        m.drum([5.7, 0], [5.55, 3.35], WASH, { sides: 8, start, smooth: false, openings: [doorOn(0, 0.05, 1.5, 2.3, { scan: 'wood_planks', color: [0.05, 0.1, 0.07] }), doorOn(4), ...[1, 2, 3, 5, 6, 7].map((s) => windowOn(s, 1.05, 0.95, 1.25))] });
        m.drum([5.84, 0], [5.8, 1.15], WASH, { sides: 8, start, smooth: false });
        m.turned([[5.5, 3.2], [7, 3.3], [7, 3.5], [3.4, 3.6]], BLACK_WOOD, { sides: 8, start: start - 22.5 * DEG, smooth: false });
        const post = (k, r, y) => { const a = start + (k - 0.5) * 45 * DEG; return [Math.sin(a) * r, y, Math.cos(a) * r]; };
        for (let k = 0; k < 8; k++) {
          const [a, b] = [(y) => post(k, 6.9, y), (y) => post(k + 1, 6.9, y)];
          for (const y of [3.62, 3.98, 4.34, 4.7]) m.beam(a(y), b(y), y > 4.5 ? 0.12 : 0.1, 0.05, RED_WOOD);
          for (let i = 0; i < 3; i++) {
            const on = (from, to) => from.map((v, j) => v + ((to[j] - v) * i) / 3);
            const p = on(a(3.35), b(3.35));
            m.beam(p, [p[0], 4.74, p[2]], 0.1, 0.1, RED_WOOD);
            // joists under the deck and the struts that carry them
            m.beam(on(post(k, 5.2, 3.22), post(k + 1, 5.2, 3.22)), on(post(k, 7.12, 3.22), post(k + 1, 7.12, 3.22)), 0.16, 0.2, BLACK_WOOD);
            m.beam(on(post(k, 5.86, 1.15), post(k + 1, 5.86, 1.15)), on(post(k, 6.75, 3.2), post(k + 1, 6.75, 3.2)), 0.15, 0.15, BLACK_WOOD);
          }
        }
        m.drum([3.95, 3.5], [2.2, 11.35], TAR, { sides: 8, start, smooth: false, openings: [doorOn(0, 0.12, 0.95, 1.9, RED_WOOD), doorOn(4, 0.12, 0.95, 1.9, RED_WOOD), windowOn(2, 3.1, 0.65, 0.85), windowOn(6, 3.1, 0.65, 0.85), windowOn(1, 5.7, 0.5, 0.7), windowOn(5, 5.7, 0.5, 0.7)] });
        for (let k = 0; k < 8; k++) { const a = start + (k - 0.5) * 45 * DEG; m.beam([Math.sin(a) * 3.96, 3.5, Math.cos(a) * 3.96], [Math.sin(a) * 2.22, 11.35, Math.cos(a) * 2.22], 0.14, 0.05, TAR); }
      },
      cap(m) {
        onionCap(m, 2.35, 2.75, TAR);
        m.turned([[2.5, -0.55], [2.62, -0.5], [2.6, 0.35], [2.4, 0.4]], TAR, { sides: 24 });
      },
      sails: (m) => sails(m, 7.75, { width: 1.3, lead: 0.42, cloth: 0, stock: RED_WOOD }),
    };
  }
  // round tower mills of the Wiehen hills, turned into the wind by a fantail
  const royal = name === 'koenigsmuehle';
  const [r0, r1, top] = royal ? [4.15, 3.1, 12.2] : [5.05, 3.05, 10.4];
  const rad = (y) => r0 + ((r1 - r0) * y) / top;
  const WALL = royal ? { scan: 'stone_wall', color: [0.32, 0.255, 0.165] } : { scan: 'plaster_rough', color: [0.7, 0.69, 0.65] };
  const pane = (side, y) => windowOn(side, y, 0.55, 0.85, { arch: 'segment', depth: 0.4, frame: OAK, reveal: royal ? BRICK : WALL });
  const SHINGLES = { scan: 'wood_planks', color: royal ? [0.17, 0.145, 0.115] : [0.13, 0.105, 0.085] };
  const drum = (y0, y1, material, openings) => m0.drum([rad(y0), y0], [rad(y1), y1], material, { sides: 32, openings });
  let m0 = null;
  return {
    capY: top + 0.2, hub: { y: 1.25, z: r1 + 1.05 },
    body(m) {
      m0 = m;
      if (royal) {
        const deck = 2.95;
        drum(-0.5, deck, WALL, [{ ...doorOn(4, 0.55, 0.72, 2), reveal: BRICK }, { ...doorOn(20, 0.55, 0.72, 2), reveal: BRICK }, pane(12, 1.6), pane(28, 1.6)]);
        drum(deck, 10.4, WALL, [{ ...doorOn(8, 0.06, 0.68, 1.95), reveal: BRICK }, { ...doorOn(24, 0.06, 0.68, 1.95), reveal: BRICK }, pane(0, 1.4), pane(16, 1.4), pane(4, 4.6), pane(20, 4.6), pane(12, 4.6)]);
        drum(10.4, top, BRICK, []);
        gallery(m, deck, rad(deck), 6.45, 30);
      } else {
        drum(-0.6, top, WALL, [{ ...doorOn(8, 0.65, 0.85, 2.1) }, { ...doorOn(24, 0.65, 0.85, 2.1) }, pane(0, 1.9), pane(16, 1.9), pane(4, 5.2), pane(20, 5.2), pane(12, 7.8), pane(28, 7.8)]);
        m.drum([rad(0) + 0.07, -0.6], [rad(0) + 0.05, 0.4], { color: [0.05, 0.05, 0.05] }, { sides: 32 });
      }
    },
    cap: (m) => boatCap(m, r1 + 0.1, 2.35, SHINGLES),
    sails: (m) => sails(m, royal ? 9.6 : 8.6, { width: 1.95, cloth: 0, wood: DARK_WOOD }),
  };
}

/** Wooden gallery around a tower on slanting struts. */
function gallery(m, y, inner, outer, posts) {
  m.turned([[inner - 0.1, y - 0.14], [outer, y - 0.14], [outer, y], [inner - 0.1, y]], GREY_WOOD, { sides: posts, smooth: false });
  const p = (k, r, h) => { const a = (k / posts) * Math.PI * 2; return [Math.sin(a) * r, h, Math.cos(a) * r]; };
  for (let k = 0; k < posts; k++) {
    m.beam(p(k, inner - 0.1, y - 0.24), p(k, outer + 0.1, y - 0.24), 0.14, 0.2, DARK_WOOD);
    m.beam(p(k, inner - 0.05, y - 1.5), p(k, outer - 0.35, y - 0.3), 0.13, 0.13, DARK_WOOD);
    m.beam(p(k, outer - 0.05, y - 0.2), p(k, outer + 0.22, y + 1.02), 0.09, 0.09, GREY_WOOD);
    for (const h of [0.5, 0.98]) m.beam(p(k, outer + 0.05 + h * 0.16, y + h), p(k + 1, outer + 0.05 + h * 0.16, y + h), 0.05, 0.12, GREY_WOOD);
  }
}

/** Wartturm on the Wurzelbrink: round lookout of rubble stone with battlements, 1857. */
export function wartturm(m) {
  const STONE = { scan: 'stone_wall', color: [0.28, 0.22, 0.145] };
  const DRESSED = { scan: 'plaster_rough', color: [0.21, 0.18, 0.13] };
  const DARK = { color: [0.006, 0.006, 0.006] };
  const [sides, start] = [20, 0.15];
  const arch = (side, y, w = 0.56, h = 1.75) => ({ side, x: 0, y, w, h, arch: 'round', depth: 0.65, fill: DARK, reveal: STONE });
  m.drum([2.3, -0.6], [2.12, 8.7], STONE, { sides, start, openings: [arch(4, 0.75, 0.64, 2.35), arch(0, 5.6), arch(5, 5.3), arch(10, 5.6), arch(15, 5.5), arch(12, 2.6, 0.4, 1.1)] });
  m.turned([[2.34, -0.6], [2.31, 0.25], [2.25, 0.4]], STONE, { sides: 28 });
  // corbels carry the parapet
  for (let k = 0; k < 26; k++) m.at([0, 0, 0], (k / 26) * Math.PI * 2, () => m.beam([0, 8.55, 2.05], [0, 8.9, 2.32], 0.24, 0.3, DRESSED));
  m.turned([[2.12, 8.7], [2.38, 8.86], [2.42, 8.92], [2.42, 9.05], [2.36, 9.08], [2.36, 9.62], [2.02, 9.62], [2.02, 8.75], [0, 8.75]], STONE, { sides: 40 });
  const merlons = 11;
  for (let k = 0; k < merlons; k++) {
    m.at([0, 0, 0], ((k + 0.5) / merlons) * Math.PI * 2, () => {
      m.box([-0.27, 9.55, 2.02], [0.27, 10.25, 2.36], STONE);
      m.box([-0.32, 10.25, 1.97], [0.32, 10.36, 2.41], DRESSED, '');
    });
  }
  for (let k = 0; k < merlons; k++) { const p = (i) => { const a = ((i + 0.5) / merlons) * Math.PI * 2; return [Math.sin(a) * 2.16, 9.98, Math.cos(a) * 2.16]; }; m.beam(p(k), p(k + 1), 0.04, 0.04, IRON); }
}
