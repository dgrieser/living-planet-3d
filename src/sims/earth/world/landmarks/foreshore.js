/**
 * Between the dike and the water north of the ferry of Nordby: the bank of broken rock that guards the path, the old jetty of timber, the
 * bollards along the car park and the steps over the dike. Places from the aerial photo of GeoDanmark,
 * heights from the laser survey; coordinates of the area, y = height above the sea.
 */
import { insideRing } from '../houses/parse.js';
import { alongLine, KIND, LAYING, Model } from './kit.js';

export const FORESHORE = { id: 'foreshore', model: 'foreshore', x: 232, z: -5700, range: 1600 };

const rock = (color) => ({ kind: KIND.paving, laying: LAYING.rock, color });
const ROCKS = [[0.29, 0.28, 0.262], [0.225, 0.214, 0.198], [0.335, 0.325, 0.305], [0.18, 0.174, 0.166], [0.27, 0.238, 0.205], [0.24, 0.243, 0.245]].map(rock);
const DECK = { scan: 'wood_planks', color: [0.165, 0.152, 0.135] };
const PILE = { scan: 'wood_planks', color: [0.045, 0.038, 0.032] };
const GULLS = { color: [0.55, 0.55, 0.52] };
const IRON = { color: [0.12, 0.125, 0.13], kind: KIND.metal };
const CAP = { color: [0.05, 0.052, 0.055] };
const STEP = { kind: KIND.paving, laying: LAYING.cast, color: [0.3, 0.29, 0.26] };

/** outer edge of the path (x, z), heights of the ground 0, 2, 4 and 6 m from it towards the beach */
const BANK = [
  [204.3, -5634, 2.92, 2.6, 2.24, 1.92], [206.5, -5645, 3.01, 2.55, 2.13, 1.78], [209.5, -5655, 2.99, 2.44, 1.84, 1.45], [213, -5667, 2.99, 2.48, 1.83, 1.23], [216.5, -5678, 2.96, 2.43, 1.74, 1.11],
  [219.5, -5690, 2.97, 2.57, 1.87, 1.09], [221, -5700, 3, 2.64, 1.94, 1.16], [221.6, -5710, 2.96, 2.53, 1.84, 1.1], [221, -5720, 2.87, 2.31, 1.61, 1.11], [219, -5730, 2.79, 2.24, 1.66, 1.39],
  [215.5, -5738, 2.97, 2.5, 2.03, 1.71], [212, -5744, 3.26, 3, 2.6, 2.23],
];
/** bollards on the inner side of the dike: x, z, height of the ground */
const BOLLARDS = [
  [185.5, -5619.8, 2.88], [190.2, -5631.2, 3.02], [193.2, -5641, 3.04], [196.2, -5650.6, 3.07], [198.9, -5660.8, 3.02], [202, -5671, 3.03], [205.2, -5681, 3.05], [208.3, -5691.2, 3.04],
  [210.2, -5701.5, 3.04], [210.2, -5711.5, 3.02], [208.8, -5722.5, 3.11], [205.5, -5732.5, 3.15],
];
/** steps over the dike, up from the car park and down to the quay: height of each tread, m above the sea */
const UP = [3.11, 3.28, 3.46, 3.65, 3.84, 4.04, 4.23, 4.42, 4.59, 4.7, 4.74];
const DOWN = [4.66, 4.5, 4.33, 4.15, 3.97, 3.79, 3.61, 3.43, 3.26, 3.1];
/** jetty: from the land to its head, m */
const JETTY = { from: [242.6, -5789.1], to: [298, -5751.6], width: 3.5, y: 1.62 };
const HEAD = [[297.9, -5753.5], [297, -5750], [299.2, -5738.6], [302.6, -5736.4], [313, -5752.8], [310.1, -5755]];
/** gangplank from the beach to the jetty, m; it starts at the height `y` */
const PLANK = { from: [232.6, -5795.9], to: [242.8, -5789], width: 1.3, y: 1.98 };

const drop = (x, z) => (x * x + z * z) / (2 * 6371000);
const zero = drop(FORESHORE.x, FORESHORE.z);
const at = (x, z, y) => [x - FORESHORE.x, y - drop(x, z) + zero, z - FORESHORE.z];
const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);

/** Normal of a face from its first three corners. */
function normalOf([a, b, c]) {
  const [u, v] = [b.map((q, k) => q - a[k]), c.map((q, k) => q - a[k])];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(...n) || 1;
  return n.map((q) => q / l);
}

/** Random numbers that are the same every time. */
function dice(seed) {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Boulder: uneven outline, widest a little above the ground, a crown that leans; facets with softened edges; 1 m across. */
export function boulder(m, material, rnd) {
  const sides = 6;
  const [dir, lean] = [rnd() * 6.3, 0.1 + rnd() * 0.22];
  const long = 0.78 + rnd() * 0.44;
  const tall = 0.34 + rnd() * 0.3;
  const spokes = Array.from({ length: sides }, (_, i) => [-(i + rnd() * 0.55) * ((2 * Math.PI) / sides), 0.43 + rnd() * 0.15, 0.62 + rnd() * 0.2, rnd()]);
  /** ring of corners: share of the radius, height, how much the lean shows */
  const ring = (share, h, tilt) => spokes.map(([a, r, crown, chance]) => {
    const k = share ?? crown;
    return [Math.cos(a) * r * k * long, h + (Math.cos(a + dir) * lean + (chance - 0.5) * 0.2) * tilt, (Math.sin(a) * r * k) / long];
  });
  const [foot, belly, crown] = [ring(0.92, -0.3, 0), ring(1, tall * 0.42, 0.35), ring(null, tall, 1)];
  const soft = (points) => {
    const n = normalOf(points);
    return points.map((p) => {
      const out = [p[0], (p[1] + 0.1) * 1.3, p[2]];
      const l = Math.hypot(...out) || 1;
      const v = n.map((c, k) => c * 0.55 + (out[k] / l) * 0.45);
      const w = Math.hypot(...v);
      return v.map((c) => c / w);
    });
  };
  const facet = (...points) => m.face(points, material, { normals: soft(points) });
  facet(...crown);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    facet(foot[i], foot[j], belly[j], belly[i]);
    facet(belly[i], belly[j], crown[i]);
    facet(belly[j], crown[j], crown[i]);
  }
}

function bank(m) {
  const rnd = dice(7);
  // some shapes in all colours; turned and stretched, no two look the same
  const shapes = Array.from({ length: 36 }, (_, i) => {
    const shape = new Model(m.layerOf);
    boulder(shape, ROCKS[i % ROCKS.length], rnd);
    return shape;
  });
  const stone = (x, z, y, size) => {
    const [a, b] = [0.88 + rnd() * 0.24, 0.8 + rnd() * 0.4];
    m.at(at(x, z, y), rnd() * 6.3, () => m.add(shapes[Math.floor(rnd() * shapes.length)]), [size * a, size * b, size / a]);
  };
  for (let k = 0; k + 1 < BANK.length; k++) {
    const [a, b] = [BANK[k], BANK[k + 1]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    const pitch = 0.54;
    // the bank ends in the north where the dunes begin, and is narrower at both ends
    const width = (t) => { const s = k + t; return 6.2 * Math.min(1, 0.72 + s * 0.14, 0.45 + (BANK.length - 1 - s) * 0.28); };
    for (let i = 0; i < length / pitch; i++) {
      const w = width((i * pitch) / length);
      for (let j = 0; j * pitch < w; j++) {
        const t = Math.min(1, ((i + rnd()) * pitch) / length);
        const out = 0.6 + (j + rnd() * 0.9) * pitch;
        const p = mix(a, b, t);
        const s = Math.min(2.99, out / 2);
        const ground = p[2 + Math.floor(s)] + (p[Math.min(5, 3 + Math.floor(s))] - p[2 + Math.floor(s)]) * (s % 1);
        // small ones at the path, some rolled down to the sand
        const size = (0.48 + rnd() * rnd() * 0.62) * (j === 0 ? 0.7 : 1);
        stone(p[0] + n[0] * out, p[1] + n[1] * out, ground - 0.04, size);
      }
      if (rnd() < 0.3) {
        const p = mix(a, b, Math.min(1, ((i + rnd()) * pitch) / length));
        const out = w + 1.2 + rnd() * 1.6;
        stone(p[0] + n[0] * out, p[1] + n[1] * out, p[5] - Math.max(0, out - 6) * 0.25 - 0.08, 0.25 + rnd() * 0.35);
      }
    }
  }
}

function jetty(m) {
  const { from, to, width, y } = JETTY;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const side = [-(to[1] - from[1]) / length, (to[0] - from[0]) / length];
  const p = (t, aside, h) => { const [x, z] = mix(from, to, t); return at(x + side[0] * aside, z + side[1] * aside, h); };
  const w = width / 2;
  const post = (x, z, top, foot = -3.5) => {
    m.at(at(x, z, 0), 0, () => {
      m.turned([[0.15, foot], [0.13, top]], PILE, { sides: 8, smooth: true });
      m.turned([[0.135, top - 0.03], [0.13, top + 0.02], [0, top + 0.03]], GULLS, { sides: 8 });
    });
  };
  const bays = 17;
  for (let i = 0; i <= bays; i++) {
    const t = i / bays;
    for (const s of [-1, 1]) {
      const [x, z] = mix(from, to, t);
      if (i < bays) post(x + side[0] * s * (w + 0.12), z + side[1] * s * (w + 0.12), y + 0.42);
    }
    m.beam(p(t, -w - 0.25, y - 0.42), p(t, w + 0.25, y - 0.42), 0.2, 0.26, PILE);
    if (i % 2) m.beam(p(t, -w, -0.6), p(t, w, y - 0.5), 0.08, 0.2, PILE);
  }
  for (const s of [-w + 0.1, 0, w - 0.1]) m.beam(p(0, s, y - 0.2), p(1, s, y - 0.2), 0.16, 0.2, PILE);
  /** planks across: one face with the scan running across the way */
  const deck = (ring, axis) => {
    const uv = ring.map(([x, z]) => [x * axis[0] + z * axis[1], -x * axis[1] + z * axis[0]]);
    m.face(ring.map(([x, z]) => at(x, z, y)), DECK, { normals: ring.map(() => [0, 1, 0]), uv });
    m.face([...ring].reverse().map(([x, z]) => at(x, z, y - 0.09)), PILE);
    ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; m.quad(at(...a, y - 0.09), at(...b, y - 0.09), at(...b, y), at(...a, y), PILE); });
  };
  const corner = (t, s) => { const [x, z] = mix(from, to, t); return [x + side[0] * s, z + side[1] * s]; };
  const steps = 8;
  for (let i = 0; i < steps; i++) deck([corner(i / steps, w), corner((i + 1) / steps, w), corner((i + 1) / steps, -w), corner(i / steps, -w)], side);
  deck(HEAD, side);
  // fender piles close together around the head
  HEAD.forEach((a, i) => {
    const b = HEAD[(i + 1) % HEAD.length];
    if (i === 0) return; // here the way arrives
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.round(l / 1.15);
    for (let k = 0; k < n; k++) { const [x, z] = mix(a, b, k / n); post(x, z, y + (k % 5 ? 0.06 : 0.5)); }
    m.beam(at(...a, y - 0.3), at(...b, y - 0.3), 0.24, 0.3, PILE);
    m.beam(at(...a, 0.25), at(...b, 0.25), 0.2, 0.24, PILE);
  });
  for (const [x, z] of [[302.5, -5737], [312.4, -5752.9]]) m.at(at(x, z, y), 0, () => m.turned([[0.07, 0], [0.045, 3.6]], IRON, { sides: 8 }).box([-0.12, 3.3, -0.12], [0.12, 3.7, 0.12], CAP, ''));
  // gangplank from the beach
  const { from: a, to: b } = PLANK;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const q = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
  const g = (t, s, h) => { const [x, z] = mix(a, b, t); return at(x + q[0] * s, z + q[1] * s, PLANK.y + (y - PLANK.y) * t + h); };
  m.quad(g(0, 0.65, 0), g(1, 0.65, 0), g(1, -0.65, 0), g(0, -0.65, 0), DECK, { uv: [[0.65, 0], [0.65, l], [-0.65, l], [-0.65, 0]], normals: Array(4).fill([0, 1, 0]) });
  for (const s of [-0.62, 0.62]) {
    m.beam(g(0, s, -0.12), g(1, s, -0.12), 0.1, 0.2, PILE);
    m.beam(g(0, s, 0.95), g(1, s, 0.95), 0.06, 0.1, DECK);
    for (let i = 0; i <= 5; i++) m.beam(g(i / 5, s, -2), g(i / 5, s, 0.98), 0.09, 0.09, DECK);
  }
}

/** Height above the sea of jetty and gangplank at x, z of the area frame; −Infinity beside them. */
export function jettyAt(x, z) {
  if (Math.abs(x - 273) > 45 || Math.abs(z + 5766) > 35) return -Infinity;
  const [t, aside] = alongLine(JETTY.from, JETTY.to, x, z);
  if ((t >= 0 && t <= 1 && Math.abs(aside) <= JETTY.width / 2) || insideRing(HEAD, x, z)) return JETTY.y;
  const [u, off] = alongLine(PLANK.from, PLANK.to, x, z);
  return u >= 0 && u <= 1 && Math.abs(off) <= PLANK.width / 2 ? PLANK.y + (JETTY.y - PLANK.y) * u : -Infinity;
}

export function foreshore(m) {
  bank(m);
  jetty(m);
  for (const [x, z, y] of BOLLARDS) m.at(at(x, z, y), 0, () => {
    m.turned([[0.09, -0.2], [0.09, 0.82]], IRON, { sides: 12, smooth: true });
    m.turned([[0.075, 0.82], [0.075, 0.9]], { color: [0.4, 0.4, 0.38] }, { sides: 12, smooth: true });
    m.turned([[0.1, 0.9], [0.1, 0.97], [0, 1]], CAP, { sides: 12, smooth: true });
  });
  // steps over the dike between low kerbs, slabs on its crest
  const along = (s) => [185.2 + s * 0.972, -5613.2 + s * 0.236];
  const tread = (s, y, half) => m.at(at(...along(s), y + 0.03), -0.238, () => m.box([-half, -0.3, -0.95], [half, 0.04, 0.95], STEP));
  UP.forEach((y, i) => tread(0.2 + i * 0.47, y, 0.26));
  tread(5.4, 4.74, 0.55);
  DOWN.forEach((y, i) => tread(6.15 + i * 0.5, y, 0.27));
  for (const [ends, [y0, y1]] of [[[0, 4.9], [3.05, 4.78]], [[5.9, 11], [4.78, 3.08]]]) {
    m.at(at(...along(0), 0), -0.238, () => {
      for (const v of [-1.05, 1.05]) m.beam([ends[0], y0 - 0.02, v], [ends[1], y1 - 0.02, v], 0.14, 0.3, STEP);
    });
  }
}
