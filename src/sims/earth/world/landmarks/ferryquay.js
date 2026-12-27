/**
 * The quay north of the ferry ramp in Nordby: a level apron of four kinds of paving behind a wall of sheet piles, the slot with the
 * gangway, railings, benches of concrete, fender piles, and the ramp the cars drive over. Outline and places from the aerial photo of
 * GeoDanmark, heights from the laser survey.
 *
 * Coordinates of the area (x east, z south), y = height above the sea. The ground below is cut away, see `LEVELS` in
 * tools/earth-pipeline/steps/terrain.py, and so are the ways, `MODELLED` in roads_net.py; `deckAt` is what one stands on.
 */
import * as THREE from 'three/webgpu';
import { insideRing } from '../houses/parse.js';
import { alongLine, KIND, LAYING } from './kit.js';

const { ShapeUtils, Vector2 } = THREE;

export const FERRYQUAY = { id: 'ferryquay', model: 'ferryquay', x: 214, z: -5602, range: 5000 };

const paving = (laying, color) => ({ kind: KIND.paving, laying, color });
const SQUARE = paving(LAYING.square, [0.262, 0.255, 0.222]);
const OBLONG = paving(LAYING.oblong, [0.278, 0.273, 0.243]);
const PEBBLES = paving(LAYING.pebbles, [0.268, 0.248, 0.212]);
const ASPHALT = paving(LAYING.asphalt, [0.145, 0.144, 0.138]);
const CAST = paving(LAYING.cast, [0.31, 0.304, 0.275]);
const BENCH = paving(LAYING.cast, [0.19, 0.2, 0.195]);
const CONCRETE = { scan: 'plaster_rough', color: [0.33, 0.32, 0.285] };
const WORN = { scan: 'plaster_rough', color: [0.2, 0.192, 0.168] };
const RUST = { scan: 'metal_corrugated', color: [0.115, 0.058, 0.032] };
const WET = { scan: 'metal_corrugated', color: [0.028, 0.026, 0.017] };
const BLACK = { color: [0.013, 0.013, 0.015] };
const RUBBER = { scan: 'plaster_rough', color: [0.016, 0.016, 0.017] };
const ZINC = { color: [0.3, 0.33, 0.35], kind: KIND.metal };
const PALE = { color: [0.44, 0.53, 0.54] };
const GRATING = paving(LAYING.grating, [0.2, 0.215, 0.22]);
const SANDED = paving(LAYING.asphalt, [0.43, 0.33, 0.215]);
const STEEL = { scan: 'plaster_rough', color: [0.045, 0.047, 0.05] };
const OCHRE = { scan: 'plaster_rough', color: [0.4, 0.19, 0.08] };
const CREAM = { color: [0.5, 0.45, 0.33] };
const YELLOW = { color: [0.6, 0.42, 0.03] };
const WHITE = { color: [0.72, 0.73, 0.73] };
const GREEN = { scan: 'wood_planks', color: [0.02, 0.07, 0.05] };

/** m – height of the tide on the piles; below it they are overgrown */
const TIDE = 0.75;

/** Height of the apron: it falls from the path at the dike to the water. */
export function level(x, z) {
  const [u, v] = [(x - 215) / 10, (z + 5610) / 10];
  const h = 2.5665 - 0.1753 * u - 0.177 * v + 0.0519 * u * u + 0.0367 * u * v + 0.0003 * v * v + 0.0088 * u ** 3 + 0.0506 * u * u * v + 0.0306 * u * v * v + 0.0117 * v ** 3;
  return Math.min(2.95, Math.max(2.42, h));
}

/** The edge above the water and the beach, the water to the right: from the tower along the ferry, around the slot, to the dike */
const EDGE = [[201.66, -5577.65], [222.86, -5603.55], [209.2, -5616.7], [213.3, -5620.6], [227.3, -5607.85], [239.3, -5620.1], [239.1, -5622.4], [204.2, -5631.8]];
/** where the apron meets the path at the foot of the dike, from north to south */
const PATH = [[203.7, -5630.6], [202.7, -5626], [201.9, -5622], [200.7, -5618], [199.2, -5614], [197.7, -5610], [196.9, -5606], [195.8, -5602], [194.6, -5598], [193.5, -5594], [192.3, -5590], [191.3, -5586], [190.2, -5582], [189.9, -5580.9]];
/** the other side of the path, a little below the grass of the dike */
const DIKE = [[202, -5633.4], [200.9, -5630], [200.1, -5626], [199.3, -5622], [198, -5617.5], [196.6, -5613.5], [195, -5609], [193.8, -5604.5], [192.6, -5600], [191.4, -5595.5], [190.2, -5591], [189, -5586.5], [187.5, -5581.3]];
const SOUTH = [[198.1, -5579.1], [200.3, -5577.9]];
const OUTLINE = [...EDGE, ...DIKE, PATH.at(-1), ...SOUTH];
/** land in front of the ramp and its edge */
const FRONT = [[207.2, -5566.3], [206.3, -5568.2], [200.75, -5574.75], [201.66, -5577.65]];
/** … and the ground on both sides of the road */
const LANDING = [
  [[203.3, -5571.8], [200.75, -5574.75], [201.66, -5577.65], [200.3, -5577.9], [197.6, -5574.6], [200.9, -5570.7]],
  [[207.2, -5566.3], [206.3, -5568.2], [205.5, -5569.1], [204.45, -5566.9], [204.25, -5565.2], [205.4, -5564.2]],
];
const LANDING_Y = 2.425;
/** gangway for foot passengers: hinge, upper end and its height, half the width between the railings */
const GANGWAY = { from: [211.2, -5618.6], to: [225.0, -5605.75], high: 4.75, half: 1.85 };

/** railing, 1.5 m behind the edge: along the ferry, around the slot, along the ferry to the tip */
const RAILS = [
  [[200.5, -5578.6], [221.7, -5604.5], [209.35, -5616.35]],
  [[213.55, -5620.35], [226.25, -5608.8], [236.4, -5619.2], [236.2, -5622.8]],
];
/** parts of the paving: ring, material, direction of the joints (radians) */
const ALONG_PATH = Math.atan2(0.972, -0.233);
const PARTS = [
  [[[204.2, -5631.8], ...PATH.slice(0, 2), [202.1, -5623], [211.9, -5621.5], [213.3, -5620.6], [226.25, -5608.8], [236.4, -5619.2], [236.2, -5623.15]], SQUARE, 0.245],
  [[[202.1, -5623], PATH[2], [201.2, -5619.6], [209.6, -5617.1], [213.3, -5620.6], [211.9, -5621.5]], ASPHALT, 0],
  [[[201.2, -5619.6], ...PATH.slice(3), [191.4, -5580.2], [199.4, -5608.6], [200.7, -5613.7], [209.2, -5616.7], [209.6, -5617.1]], PEBBLES, 0],
  [[[191.4, -5580.2], [198.1, -5579.1], [200.3, -5577.9], [200.5, -5578.6], [221.7, -5604.65], [209.2, -5616.7], [200.7, -5613.7], [199.4, -5608.6]], OBLONG, ALONG_PATH],
  [[[204.2, -5631.8], [204.5, -5633.4], ...DIKE, ...PATH.toReversed()], ASPHALT, 0],
];
/** benches: middle, half length, turn */
const BENCHES = [[202.3, -5607.05], [207.45, -5610.6], [211.3, -5604.15], [205.15, -5600.35], [198.35, -5594.2], [203.75, -5593.15], [196.1, -5585.2]];
/** fender piles, black boxes: middle, turn of the edge they stand at */
const FENDERS = [[222.15, -5602.85, 0.886], [228.35, -5608.75, 0.79], [234.1, -5614.75, 0.79], [239.0, -5619.7, 0.79]];

const drop = (x, z) => (x * x + z * z) / (2 * 6371000);
const zero = drop(FERRYQUAY.x, FERRYQUAY.z);
/** A point of the area in the coordinates of the model */
const at = (x, z, y) => [x - FERRYQUAY.x, y - drop(x, z) + zero, z - FERRYQUAY.z];
const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);

/** Lays a material over the apron: cut into triangles small enough to follow its height. */
function drape(m, ring, material, turn = 0, height = level) {
  const flat = ring.map(([x, z]) => new Vector2(x, -z)); // seen from above, north up
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const lay = (a, b, d) => {
    const edges = [[a, b, d], [b, d, a], [d, a, b]].map((e) => [Math.hypot(e[0][0] - e[1][0], e[0][1] - e[1][1]), e]).sort((p, q) => q[0] - p[0]);
    const [length, [p, q, r]] = edges[0];
    if (length > 4) {
      const half = mix(p, q, 0.5);
      lay(p, half, r);
      lay(half, q, r);
      return;
    }
    m.face([a, b, d].map(([x, z]) => at(x, z, height(x, z))), material, {
      normals: Array(3).fill([0, 1, 0]), uv: [a, b, d].map(([x, z]) => [(x - 200) * c + (z + 5600) * s, (z + 5600) * c - (x - 200) * s]),
    });
  };
  const up = ShapeUtils.area(flat) > 0 ? ring : [...ring].reverse();
  for (const t of ShapeUtils.triangulateShape(up.map(([x, z]) => new Vector2(x, -z)), [])) lay(...t.map((i) => up[i]));
}

/** Railing of black steel: a post every 1.6 m, thin bars in between. */
function railing(m, points, material = BLACK, { height = level, bars = 0.16, post = 10 } = {}) {
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, b] = [points[k], points[k + 1]];
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / bars));
    const p = (t, h) => { const [x, z] = mix(a, b, t); return at(x, z, height(x, z) + h); };
    for (const [h, w] of [[0.12, 0.03], [1.05, 0.04]]) for (let i = 0; i < 4; i++) m.beam(p(i / 4, h), p((i + 1) / 4, h), 0.05, w, material);
    for (let i = 0; i <= n; i++) {
      const [x, y, z] = p(i / n, 0);
      const stands = i % post === 0;
      const w = stands ? 0.05 : 0.014;
      m.box([x - w / 2, y + (stands ? -0.05 : 0.12), z - w / 2], [x + w / 2, y + 1.05, z + w / 2], material, 'yY');
    }
  }
}

/** Wall of sheet piles under a cap of concrete along the edge from a to b, the water to the right. */
function piles(m, a, b, top, foot = -3.5) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  const p = (t, out, y) => { const [x, z] = mix(a, b, t); return at(x + n[0] * out, z + n[1] * out, y(x, z)); };
  const parts = Math.ceil(length / 5);
  const cap = (x, z) => top(x, z) - 0.55;
  const tide = () => TIDE;
  const down = () => foot;
  for (let i = 0; i < parts; i++) {
    const [s, t] = [i / parts, (i + 1) / parts];
    m.quad(p(s, 0.1, cap), p(t, 0.1, cap), p(t, 0.1, top), p(s, 0.1, top), CONCRETE);
    m.quad(p(s, 0.1, top), p(t, 0.1, top), p(t, -0.02, top), p(s, -0.02, top), CONCRETE);
    m.quad(p(s, -0.02, cap), p(t, -0.02, cap), p(t, 0.1, cap), p(s, 0.1, cap), WORN);
    m.quad(p(s, 0, tide), p(t, 0, tide), p(t, 0, cap), p(s, 0, cap), RUST);
    m.quad(p(s, 0, down), p(t, 0, down), p(t, 0, tide), p(s, 0, tide), WET);
  }
  for (let i = 0, count = Math.round(length / 0.8); i < count; i++) {
    const t = (i + 0.5) / count;
    m.beam(p(t, 0, tide), p(t, 0, cap), 0.4, 0.2, RUST);
    m.beam(p(t, 0, down), p(t, 0, tide), 0.4, 0.2, WET);
  }
}

/** The way on board for people on foot: two lanes between three trusses, raised towards the sea. */
function gangway(m) {
  const { from, to, high } = GANGWAY;
  const low = level(...from) + 0.12;
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const side = [(to[1] - from[1]) / length, -(to[0] - from[0]) / length]; // to the north-east
  const p = (t, aside, h) => at(from[0] + (to[0] - from[0]) * t + side[0] * aside, from[1] + (to[1] - from[1]) * t + side[1] * aside, low + (high - low) * t + h);
  const bays = 14;
  for (const aside of [-1.95, 0, 1.95]) {
    for (const [h, w] of [[1.1, 0.12], [0.55, 0.05], [-0.2, 0.16]]) m.beam(p(0, aside, h), p(1, aside, h), w, w, BLACK);
    for (let i = 0; i <= bays; i++) {
      m.beam(p(i / bays, aside, -0.2), p(i / bays, aside, 1.1), 0.08, 0.08, BLACK);
      if (i < bays) m.beam(p((i + (i % 2)) / bays, aside, -0.2), p((i + 1 - (i % 2)) / bays, aside, 1.1), 0.07, 0.07, BLACK);
    }
  }
  for (const [a, b] of [[-1.85, -0.08], [0.08, 1.85]]) {
    const uv = [[0, a], [length, a], [length, b], [0, b]];
    m.quad(p(0, a, 0), p(1, a, 0), p(1, b, 0), p(0, b, 0), GRATING, { uv });
    m.quad(p(0, b, -0.05), p(1, b, -0.05), p(1, a, -0.05), p(0, a, -0.05), STEEL);
  }
  for (let i = 0; i <= bays; i += 2) m.beam(p(i / bays, -1.95, -0.16), p(i / bays, 1.95, -0.16), 0.1, 0.14, BLACK);
  // the frame that lifts it
  for (const aside of [-2.35, 2.35]) {
    m.beam(p(0.86, aside, -9), p(0.86, aside, 0.1), 0.32, 0.32, BLACK);
    m.beam(p(0.97, aside, -9), p(0.86, aside, -0.6), 0.18, 0.18, BLACK);
  }
  for (const h of [-0.5, -1.9]) m.beam(p(0.86, -2.4, h), p(0.86, 2.4, h), 0.24, 0.3, BLACK);
  for (const aside of [-1.2, 1.2]) m.tube([p(0.86, aside, -1.9), p(0.74, aside, -0.25)], 0.09, ZINC, 8);
  // hinge, side rails and control box at the land end
  const end = [[208.45, -5616.55], [212.55, -5620.55]];
  m.beam(at(...end[0], level(...end[0]) + 0.09), at(...end[1], level(...end[1]) + 0.09), 0.34, 0.2, PALE);
  for (const [q, back] of [[end[0], [207.1, -5617.9]], [end[1], [211.2, -5621.9]]]) {
    for (const h of [0.55, 1.05]) m.beam(at(...q, level(...q) + h), at(...back, level(...back) + h), 0.05, 0.05, PALE);
    for (const t of [0, 0.5, 1]) { const [x, z] = mix(q, back, t); m.beam(at(x, z, level(x, z) - 0.05), at(x, z, level(x, z) + 1.07), 0.06, 0.06, PALE); }
  }
  const box = (x, z, w, h, material) => m.at(at(x, z, level(x, z)), 0.76, () => m.box([-w / 2, -0.05, -w / 2], [w / 2, h, w / 2], material, ''));
  box(213.1, -5621.05, 0.42, 1.15, CREAM);
  box(212.2, -5622.0, 0.3, 0.45, STEEL);
  box(208.1, -5615.7, 0.5, 0.16, GREEN);
}

/** along and across the ramp, from the northern corner at the land */
const RAMP = { x: 200.95, z: -5574.9, along: [0.702, -0.712], length: 21.2 };
const onRamp = (u, v) => [RAMP.x + RAMP.along[0] * u - RAMP.along[1] * v, RAMP.z + RAMP.along[1] * u + RAMP.along[0] * v];
const WALK = [0.1, 3.3]; // m across: way for people
const LANE = [3.55, 7.95]; // m across: way for cars
const laneAt = (u) => 2.37 - Math.max(0, u - 1) * 0.063;
const WALK_Y = 2.4;

/** Bridge for the cars, its sea end follows the deck of the ferry; beside it the old way for people. */
function ramp(m) {
  const p = (u, v, y) => at(...onRamp(u, v), y);
  const end = RAMP.length;
  /** strip across the ramp from v0 to v1 with the height y(u) */
  const strip = (v0, v1, y, material, steps = 1) => {
    for (let i = 0; i < steps; i++) {
      const [a, b] = [(end * i) / steps, (end * (i + 1)) / steps];
      m.quad(p(a, v1, y(a)), p(b, v1, y(b)), p(b, v0, y(b)), p(a, v0, y(a)), material, { uv: [[a, v1], [b, v1], [b, v0], [a, v0]], normals: Array(4).fill([0, 1, 0]) });
    }
  };
  const girder = (v, w, top, foot, material) => { // a beam of the height top(u) … foot(u)
    const n = 6;
    for (let i = 0; i < n; i++) {
      const [a, b] = [(end * i) / n, (end * (i + 1)) / n];
      m.quad(p(a, v + w, foot(a)), p(b, v + w, foot(b)), p(b, v + w, top(b)), p(a, v + w, top(a)), material);
      m.quad(p(b, v, foot(b)), p(a, v, foot(a)), p(a, v, top(a)), p(b, v, top(b)), material);
      m.quad(p(a, v + w, top(a)), p(b, v + w, top(b)), p(b, v, top(b)), p(a, v, top(a)), material);
    }
    m.quad(p(end, v + w, foot(end)), p(end, v, foot(end)), p(end, v, top(end)), p(end, v + w, top(end)), material);
  };
  strip(...LANE, laneAt, paving(LAYING.grating, [0.052, 0.054, 0.058]), 6);
  strip(...WALK, () => WALK_Y, SANDED);
  // painted line between the lanes, steel strips along the edges
  strip(5.7, 5.82, (u) => laneAt(u) + 0.012, { color: [0.4, 0.41, 0.4] }, 6);
  girder(WALK[0] - 0.1, 0.22, () => WALK_Y + 0.08, () => WALK_Y - 0.75, CONCRETE);
  girder(WALK[1], 0.25, () => WALK_Y + 0.12, (u) => laneAt(u) - 0.8, PALE);
  girder(LANE[1], 0.3, (u) => laneAt(u) + 0.55, (u) => laneAt(u) - 0.8, PALE);
  m.quad(p(0, WALK[0], WALK_Y - 0.6), p(end, WALK[0], WALK_Y - 0.6), p(end, WALK[1], WALK_Y - 0.6), p(0, WALK[1], WALK_Y - 0.6), STEEL);
  m.quad(p(0, LANE[0], 1.6), p(end, LANE[0], laneAt(end) - 0.7), p(end, LANE[1], laneAt(end) - 0.7), p(0, LANE[1], 1.6), STEEL);
  // the end: beam in the colour of rust, flaps that lie on the deck of the ship
  m.quad(p(end, WALK[1], WALK_Y - 0.75), p(end, WALK[0], WALK_Y - 0.75), p(end, WALK[0], WALK_Y), p(end, WALK[1], WALK_Y), OCHRE);
  m.quad(p(end, LANE[1], laneAt(end) - 0.8), p(end, LANE[0], laneAt(end) - 0.8), p(end, LANE[0], laneAt(end)), p(end, LANE[1], laneAt(end)), OCHRE);
  for (let i = 0; i < 4; i++) {
    const [a, b] = [LANE[0] + 0.06 + i * 1.1, LANE[0] + 1.1 + i * 1.1];
    const y = laneAt(end);
    m.slab([p(end, b, y), p(end + 1.5, b, y - 0.14), p(end + 1.5, a, y - 0.14), p(end, a, y)], OCHRE, 0.05);
  }
  // railings of zinc
  const rail = (v, y) => railing(m, [onRamp(0.2, v), onRamp(end, v)], ZINC, { height: (x, z) => y((x - RAMP.x) * RAMP.along[0] + (z - RAMP.z) * RAMP.along[1]), bars: 0.2, post: 8 });
  rail(WALK[0], () => WALK_Y + 0.05);
  rail(WALK[1] + 0.12, () => WALK_Y + 0.08);
  rail(LANE[1] + 0.15, (u) => laneAt(u) + 0.5);
  // a pipe with the cables beside the walk
  m.tube([p(0.2, -0.45, 1.75), p(9.5, -0.45, 1.75), p(9.5, -0.45, 1.2)], 0.14, ZINC, 8);
  // pile beside the sea end with the winch, mast with the signal for the master
  const pile = (u, v, w, top) => m.at(p(u, v, 0), 0.79, () => {
    m.box([-w / 2, -4, -w / 2], [w / 2, top, w / 2], RUBBER);
    m.box([-w / 2 - 0.05, top, -w / 2 - 0.05], [w / 2 + 0.05, top + 0.08, w / 2 + 0.05], ZINC, '');
  });
  pile(end - 1.2, 9.2, 1.3, 3.6);
  pile(end - 1.2, -0.95, 0.9, 3.3);
  m.at(p(end - 1.2, 9.2, 3.6), 0.79, () => {
    m.box([-0.5, 0.05, -0.2], [0.5, 0.7, 0.25], WHITE);
    m.turned([[0.07, 0], [0.055, 3.4]], ZINC, { sides: 8 });
    m.box([-0.14, 2.7, -0.1], [0.14, 3.3, 0.1], BLACK, '');
    m.face(Array.from({ length: 10 }, (_, i) => [Math.cos((i / 5) * Math.PI) * 0.08, 3.12 + Math.sin((i / 5) * Math.PI) * 0.08, 0.105]), { color: [0.02, 0.6, 0.12], kind: KIND.lamp });
  });
}

/** Mast with a light at the tip of the quay. */
function beacon(m) {
  const [x, z] = [238.35, -5620.9];
  const p = (a, b, y) => at(x + a, z + b, level(x, z) + y);
  const legs = [[-0.22, -0.22], [0.22, -0.22], [0.22, 0.22], [-0.22, 0.22]];
  legs.forEach(([a, b], i) => {
    const [c, d] = legs[(i + 1) % 4];
    m.beam(p(a, b, -0.05), p(a * 0.6, b * 0.6, 4.4), 0.045, 0.045, ZINC);
    for (let k = 0; k < 8; k++) m.beam(p(a, b, k * 0.54 + 0.05), p(c, d, k * 0.54 + 0.55), 0.022, 0.022, ZINC);
  });
  m.at(at(x, z, level(x, z)), 0, () => {
    m.box([-0.28, 1.1, -0.28], [0.28, 1.75, 0.28], { color: [0.06, 0.062, 0.065] }, '');
    m.box([-0.2, 4.4, -0.2], [0.2, 4.45, 0.2], ZINC, '');
    m.turned([[0.11, 4.45], [0.11, 4.72], [0, 4.8]], { color: [0.02, 0.5, 0.1], kind: KIND.lamp }, { sides: 10 });
  });
  m.lamp(at(x, z, level(x, z) + 4.6), 0.02, [0.2, 1, 0.4]);
}

export function ferryquay(m) {
  for (const [ring, material, turn] of PARTS) drape(m, ring, material, turn);
  // the kerb between railing and water, in sections of 3 m
  for (const [a, b, c, d] of [[[200.5, -5578.6], [201.66, -5577.65], [222.86, -5603.55], [221.7, -5604.5]], [[226.25, -5608.8], [227.3, -5607.85], [239.3, -5620.1], [236.4, -5619.2]]]) {
    drape(m, [a, b, c, d], CAST, Math.atan2(c[1] - b[1], c[0] - b[0]));
  }
  drape(m, [[236.4, -5619.2], [239.3, -5620.1], [239.1, -5622.4], [236.2, -5623.15]], CAST);
  for (const ring of LANDING) drape(m, ring, ASPHALT, 0, () => LANDING_Y);
  for (let i = 0; i + 1 < EDGE.length; i++) piles(m, EDGE[i], EDGE[i + 1], level);
  for (let i = 0; i < 3; i++) piles(m, FRONT[i], FRONT[i + 1], () => LANDING_Y);
  for (const line of RAILS) railing(m, line);
  for (const [x, z] of BENCHES) m.at(at(x, z, level(x, z)), 0.9, () => m.box([-1.72, -0.12, -0.24], [1.72, 0.5, 0.24], BENCH));
  for (const [x, z, turn] of FENDERS) {
    m.at(at(x, z, level(x, z)), turn, () => {
      m.box([-0.85, -6, -0.45], [0.85, 3.15, 0.45], RUBBER);
      for (const y of [-0.6, 0.7, 2.0]) m.box([-0.9, y, 0.45], [0.9, y + 0.22, 0.52], STEEL, '');
      m.box([-0.9, 3.15, -0.5], [0.9, 3.23, 0.5], STEEL, '');
    });
  }
  // dashes on the cycle path
  for (let k = 0; k < 13; k++) {
    const p = (along, aside) => { const [x, z] = [188.95 + along * 0.262 + aside * 0.966, -5583 - along * 0.966 + aside * 0.262]; return at(x, z, level(x, z) + 0.012); };
    const a = k * 2.25;
    m.quad(p(a, 0.05), p(a + 1, 0.05), p(a + 1, -0.05), p(a, -0.05), WHITE);
  }
  // mooring posts: a yellow one at the beach, two black ones at the ferry
  const post = (x, z, color) => m.at(at(x, z, level(x, z)), 0, () => m.turned([[0.2, -0.05], [0.16, 0.06], [0.15, 0.36], [0.24, 0.42], [0.24, 0.52], [0, 0.56]], color, { sides: 14, smooth: true }));
  post(224.6, -5625.2, YELLOW);
  post(212.75, -5592.95, YELLOW);
  post(232.0, -5613.1, BLACK);
  // seat on the dike side of the path
  m.at(at(200.7, -5628.2, 2.93), Math.atan2(0.95, 0.3), () => {
    for (let i = 0; i < 4; i++) m.box([-0.95, 0.42, -0.22 + i * 0.12], [0.95, 0.455, -0.13 + i * 0.12], GREEN, '');
    for (let i = 0; i < 3; i++) m.beam([-0.95, 0.56 + i * 0.13, -0.27 - i * 0.03], [0.95, 0.56 + i * 0.13, -0.27 - i * 0.03], 0.03, 0.095, GREEN);
    for (const x of [-0.8, 0.8]) {
      m.tube([[x, 0, -0.32], [x, 0.4, -0.22], [x, 0.9, -0.36]], 0.022, BLACK, 6);
      m.tube([[x, 0, 0.24], [x, 0.4, 0.2], [x, 0.62, 0.24], [x, 0.64, 0.1], [x, 0.6, -0.26]], 0.022, BLACK, 6);
      m.beam([x, 0.4, -0.24], [x, 0.4, 0.22], 0.03, 0.04, BLACK);
    }
  });
  gangway(m);
  ramp(m);
  beacon(m);
}

/** Height above the sea of what one stands on: the gangway, else quay and ramp; −Infinity beside them. */
export function deckAt(x, z) {
  const { from, to, high, half } = GANGWAY;
  const [t, aside] = alongLine(from, to, x, z);
  if (t < 0 || t > 1 || Math.abs(aside) > half) return quayAt(x, z);
  const low = level(...from) + 0.12;
  return low + (high - low) * t;
}

/** Height above the sea of the paving of quay and ramp at x, z of the area frame; −Infinity beside them. */
export function quayAt(x, z) {
  if (Math.abs(x - FERRYQUAY.x) > 28 || Math.abs(z - FERRYQUAY.z) > 38) return -Infinity;
  if (insideRing(OUTLINE, x, z)) return level(x, z);
  const [dx, dz] = [x - RAMP.x, z - RAMP.z];
  const u = dx * RAMP.along[0] + dz * RAMP.along[1];
  const v = dz * RAMP.along[0] - dx * RAMP.along[1];
  if (u > -0.3 && u < RAMP.length && v > WALK[0] && v < LANE[1]) return v < WALK[1] + 0.2 ? WALK_Y : laneAt(u);
  return LANDING.some((ring) => insideRing(ring, x, z)) ? LANDING_Y : -Infinity;
}
