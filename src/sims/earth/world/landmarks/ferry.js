/**
 * The ferry between Nordby and Esbjerg: a double-ended electric ferry (50 × 13.4 m) and its timetable. It never turns round, both ends are
 * bows. The model's z axis runs along the ship, y = 0 is the waterline. Hull, houses, windows and decks show one painted sheet
 * (tools/earth-pipeline/steps/ferry_paint.py).
 */
import { KIND, vec } from './kit.js';

const LENGTH = 49.9;
const BEAM = 13.4;
const DRAUGHT = 2;
const WHITE = { color: [0.74, 0.76, 0.77] };
const BEIGE = { color: [0.45, 0.41, 0.36] };
const BLUE = { color: [0.015, 0.035, 0.21] };
const GREY = { color: [0.24, 0.25, 0.26] };
const DARK = { color: [0.03, 0.03, 0.032] };
const ORANGE = { color: [0.75, 0.16, 0.02] };
const RED = { color: [0.55, 0.015, 0.02] };
const LAMP = { color: [1, 0.93, 0.78], kind: KIND.lamp };
const SHEET = { color: [0, 0, 0], kind: KIND.sheet }; // red = the least roughness
const RAIL = { color: [0, 0, 0], kind: KIND.rail };

/** Where the parts are in the painted sheet: x, y (pixels), height (m), pixels per metre, metres at the lower left corner. */
const SIZE = [4096, 2048];
const REGIONS = {
  side: [0, 0, 13.5, 80, -25, -1.3], front: [0, 1092, 5.6, 80, -6.7, 2.5], tower: [1086, 1092, 5.1, 80, -5.1, 7.3], deck: [1920, 1092, 13.4, 40, -25, -6.7],
  sun: [1920, 1640, 13.4, 30, -15, -6.7], inner: [2830, 1640, 3.6, 38, -16.5, 1.5], rail: [2830, 1790, 1.1, 80, 0, 0],
};
/** Point of the sheet that shows (a, b), in metres of the region. */
function on(name, a, b) {
  const [x, y, h, scale, a0, b0] = REGIONS[name];
  return [(x + (a - a0) * scale) / SIZE[0], (y + Math.min(h - 0.03, Math.max(0.03, h - (b - b0))) * scale) / SIZE[1]];
}
/** A face that shows a region of the sheet; place(p) → its metres there. */
const show = (m, points, name, place, options) => m.face(points, SHEET, { uv: points.map((p) => on(name, ...place(p))), ...options });

/** Half the breadth of the hull at z (−1 … 1 of the length) and height y. */
function breadth(t, y) {
  const flare = Math.min(1, Math.max(0, (y + DRAUGHT) / (DRAUGHT + 1.6)));
  // full amidships, fine at the waterline of the bows, wide on deck for the ramp
  const deck = 1 - 0.42 * Math.abs(t) ** 7;
  const water = 1 - 0.86 * Math.abs(t) ** 3.2;
  return (BEAM / 2) * (0.72 + 0.28 * Math.min(1, flare * 1.8)) * (water + (deck - water) * flare ** 1.6);
}
/** The bows rake: lower down the ship is shorter. */
const reach = (y) => LENGTH / 2 - Math.max(0, 1.6 - y) * 1.05;

/** Half the length of the houses at a height: their ends lean back. */
const lean = (y) => 16.2 - (y - 2.65) * 0.37;
const TOP = 7.56; // m – edge of the sun deck
const FLOOR = 7.3;

function hull(m) {
  const at = (t, y, side) => [side * breadth(t, y), y, t * reach(y)];
  const normal = (t, y, side) => {
    const e = 0.01;
    const [a, b, c, d] = [at(Math.min(1, t + e), y, side), at(Math.max(-1, t - e), y, side), at(t, y + e, side), at(t, y - e, side)];
    const n = vec.normalize(vec.cross(vec.sub(c, d), vec.sub(a, b)));
    return n[0] * side < 0 ? n.map((v) => -v) : n;
  };
  const rows = [-DRAUGHT, -0.6, 0.55, 1.6, 2.65];
  const n = 28;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      // closer together towards the ends
      const [t0, t1] = [i, i + 1].map((k) => Math.sin(((k / n) * 2 - 1) * (Math.PI / 2)));
      for (let k = 0; k + 1 < rows.length; k++) {
        const [y0, y1] = [rows[k], rows[k + 1]];
        if (y1 > 2 && Math.max(Math.abs(t0), Math.abs(t1)) > 0.985) continue; // open for the ramps
        const p = [[t0, y0], [t1, y0], [t1, y1], [t0, y1]];
        const ring = side > 0 ? [p[1], p[0], p[3], p[2]] : p;
        const points = ring.map(([t, y]) => at(t, y, side));
        show(m, points, 'side', (q) => [-side * q[2], q[1]], { normals: ring.map(([t, y]) => normal(t, y, side)) });
        // the bulwark has an inner side and a rail on top
        if (y1 > 2 && Math.min(Math.abs(t0), Math.abs(t1)) > 0.6) {
          const inside = [...points].reverse().map((q) => [q[0] - side * 0.14, q[1], q[2]]);
          m.face(inside, WHITE);
          const [a, b] = [at(t0, y1, side), at(t1, y1, side)];
          m.quad(a, b, [b[0] - side * 0.14, y1, b[2]], [a[0] - side * 0.14, y1, a[2]], WHITE, { flip: side > 0 });
        }
      }
      const [a, b] = [at(t0, 1.5, side), at(t1, 1.5, side)];
      show(m, [[0, 1.5, a[2]], [0, 1.5, b[2]], b, a], 'deck', (q) => [q[2], q[0]], { flip: side < 0 });
    }
  }
  // the blunt ends below the ramps
  for (const end of [-1, 1]) {
    for (let k = 0; k + 2 < rows.length; k++) {
      const q = [at(end, rows[k], -1), at(end, rows[k], 1), at(end, rows[k + 1], 1), at(end, rows[k + 1], -1)];
      show(m, end > 0 ? q : [q[1], q[0], q[3], q[2]], 'side', (p) => [end * p[0] + 20, p[1]]);
    }
  }
}

/** Railing along points: one picture of posts and bars, seen from both sides. */
function rail(m, points) {
  let run = 0;
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, b] = [points[k], points[k + 1]];
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const pieces = Math.max(1, Math.ceil(length / 8));
    for (let i = 0; i < pieces; i++) {
      const [p, q] = [vec.mix(a, b, i / pieces), vec.mix(a, b, (i + 1) / pieces)];
      // whole gaps between the posts; the life buoy hangs on every other piece
      const [u0, u1] = [0, Math.max(1, Math.round(length / pieces / 1.6)) * 1.6].map((u) => u + (run % 2 && length / pieces < 4.9 ? 3.2 : 0));
      const ring = [p, q, [q[0], q[1] + 1.1, q[2]], [p[0], p[1] + 1.1, p[2]]];
      const uv = [on('rail', u0, 0), on('rail', Math.min(8, u1), 0), on('rail', Math.min(8, u1), 1.1), on('rail', u0, 1.1)];
      m.face(ring, RAIL, { uv });
      m.face([...ring].reverse(), RAIL, { uv: [...uv].reverse() });
      run++;
    }
  }
}

// Unit length, stretched along local +Z from the deck hinge to the quay.
export function loadingRamp(m) {
  m.box([-3.9, -0.17, 0], [3.9, 0, 1], GREY);
  for (const x of [-3.8, 3.8]) {
    m.box([x - 0.09, 0, 0], [x + 0.09, 0.13, 1], BEIGE);
    m.box([x - 0.04, 0.13, 0], [x + 0.04, 0.14, 1], ORANGE);
  }
  for (const x of [-1.95, 0, 1.95]) m.box([x - 0.035, 0, 0], [x + 0.035, 0.009, 1], DARK);
}

export function ferry(m) {
  hull(m);
  // --- houses on both sides of the car deck, the saloon above it
  for (const side of [-1, 1]) {
    const x = side * 6.62;
    const wall = [[x, 2.6, side * lean(2.6)], [x, 2.6, -side * lean(2.6)], [x, TOP, -side * lean(TOP)], [x, TOP, side * lean(TOP)]];
    show(m, wall, 'side', (p) => [-side * p[2], p[1]]);
    const inner = [[side * 4.6, 1.5, -side * lean(1.5)], [side * 4.6, 1.5, side * lean(1.5)], [side * 4.6, 5, side * lean(5)], [side * 4.6, 5, -side * lean(5)]];
    show(m, inner, 'inner', (p) => [Math.max(-16.4, Math.min(16.4, side * p[2])), p[1]]);
    // lamps under the deck above, along the lanes
    for (let z = -13; z <= 13; z += 5.2) m.box([side * 2.4 - 0.12, 4.93, z - 0.6], [side * 2.4 + 0.12, 5, z + 0.6], LAMP, 'Y');
  }
  m.quad([-4.6, 5, -lean(5)], [4.6, 5, -lean(5)], [4.6, 5, lean(5)], [-4.6, 5, lean(5)], WHITE, { flip: false });
  for (const end of [-1, 1]) {
    // front: a gate for the cars, seven windows above it
    const outline = [[-6.62, 1.5], [-4.6, 1.5], [-4.6, 5], [4.6, 5], [4.6, 1.5], [6.62, 1.5], [6.62, TOP], [-6.62, TOP]];
    m.at([0, 0, 0], end > 0 ? 0 : Math.PI, () => {
      show(m, outline.map(([x, y]) => [x, y, lean(y)]), 'front', (p) => [p[0], p[1]]);
      for (const x of [-2.2, 2.2]) m.box([x - 0.25, 6.86, lean(6.9)], [x + 0.25, 7.05, lean(6.9) + 0.16], LAMP, '');
      // parapet of the sun deck
      m.quad([-6.62, TOP, lean(TOP)], [6.62, TOP, lean(TOP)], [6.62, TOP, lean(TOP) - 0.12], [-6.62, TOP, lean(TOP) - 0.12], WHITE);
      rail(m, [[-6.55, TOP - 0.1, lean(TOP) - 0.1], [6.55, TOP - 0.1, lean(TOP) - 0.1]]);
      rail(m, [[-6.55, TOP - 0.1, 5.2], [-6.55, TOP - 0.1, lean(TOP) - 0.1]]);
      rail(m, [[6.55, TOP - 0.1, lean(TOP) - 0.1], [6.55, TOP - 0.1, 5.2]]);
      // way for people beside the cars
      const way = [16.9, 19, 21, 23].map((z) => [breadth(z / 24.9, 2.6) - 1.75, 1.5, z]);
      rail(m, way);
      // life rafts in their canisters, benches in the sun
      for (const x of [-5.7, 5.7]) {
        m.tube([[x, 8.25, 11.68], [x, 8.25, 13.12]], 0.42, WHITE, 12);
        m.box([x - 0.5, FLOOR, 11.9], [x + 0.5, 7.86, 12.0], GREY, 'y');
        m.box([x - 0.5, FLOOR, 12.8], [x + 0.5, 7.86, 12.9], GREY, 'y');
        for (const z of [-0.74, 0.7]) m.box([x - 0.33, 7.92, 12.4 + z], [x + 0.33, 8.58, 12.44 + z], WHITE, '');
      }
      for (const z of [7.4, 8.9, 10.4]) {
        for (const x of [-2.4, 1.1]) {
          m.box([x, 7.68, z], [x + 2.6, 7.75, z + 0.42], GREY, '');
          m.box([x, 7.82, z - 0.06], [x + 2.6, 8.16, z], GREY, '');
          m.box([x + 0.1, FLOOR, z + 0.05], [x + 0.2, 7.68, z + 0.35], DARK, 'yY');
          m.box([x + 2.4, FLOOR, z + 0.05], [x + 2.5, 7.68, z + 0.35], DARK, 'yY');
        }
      }
      m.box([-6.2, FLOOR, 6.2], [-5.4, 8.2, 7.3], BLUE);
      // Posts either side of the hinged ramp.
      for (const x of [-4.15, 4.15]) m.box([x - 0.16, 1.5, 23.3], [x + 0.16, 3.1, 23.75], WHITE);
      const bollard = [[0.13, 1.5], [0.13, 1.95], [0.19, 1.96], [0.19, 2.05], [0, 2.05]];
      for (const x of [-4.3, 3.6]) for (const z of [20.6, 21.3]) m.at([x, 0, z], 0, () => m.turned(bollard, BLUE, { sides: 10 }));
    });
  }
  const sun = [[-6.6, FLOOR, lean(FLOOR)], [6.6, FLOOR, lean(FLOOR)], [6.6, FLOOR, -lean(FLOOR)], [-6.6, FLOOR, -lean(FLOOR)]];
  show(m, sun, 'sun', (p) => [p[2], p[0]]);
  // --- tower with the stairs, wheelhouse with leaning panes and cut corners
  const [foot, neck] = [[5.1, 5.2], [4.3, 3.75]];
  for (let k = 0; k < 4; k++) {
    m.at([0, 0, 0], (k * Math.PI) / 2, () => {
      const [w0, d0, w1, d1] = k % 2 ? [foot[1], foot[0], neck[1], neck[0]] : [...foot, ...neck];
      show(m, [[-w0, FLOOR, d0], [w0, FLOOR, d0], [w1, 9.95, d1], [-w1, 9.95, d1]], k % 2 ? 'side' : 'tower', (p) => [p[0], p[1]]);
      rail(m, [[-w1, 9.95, d1 - 0.05], [w1, 9.95, d1 - 0.05]]);
    });
  }
  m.quad([-neck[0], 9.95, neck[1]], [neck[0], 9.95, neck[1]], [neck[0], 9.95, -neck[1]], [-neck[0], 9.95, -neck[1]], BLUE);
  const [wide, deep, cut] = [3.3, 2.75, 0.9];
  const ring = [[-wide + cut, deep], [wide - cut, deep], [wide, deep - cut], [wide, cut - deep], [wide - cut, -deep], [cut - wide, -deep], [-wide, cut - deep], [-wide, deep - cut]];
  const panes = [4, 1, 3, 1, 4, 1, 3, 1];
  const PANE = 1.36;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % 8];
    const from = (i * 2) % (6 - panes[i]);
    const [u0, u1] = [-3.4 + from * PANE, -3.4 + (from + panes[i]) * PANE];
    for (const [y0, y1, s0, s1, t0, t1] of [[9.95, 10.35, 1, 1, 1, 1], [10.35, 11.75, 1, 1.09, 1, 1.09], [11.75, 12.35, 1.13, 1.13, 1, 1]]) {
      const p = [[a[0] * s0, y0, a[1] * s0], [b[0] * s0, y0, b[1] * s0], [b[0] * s1, y1, b[1] * s1], [a[0] * s1, y1, a[1] * s1]];
      const uv = [[u0 * t0, y0 + 0.03], [u1 * t0, y0 + 0.03], [u1 * t1, y1 - 0.03], [u0 * t1, y1 - 0.03]].map((q) => on('tower', ...q));
      m.face(p, SHEET, { uv });
    }
  });
  const roof = (s, y) => ring.map(([x, z]) => [x * s, y, z * s]);
  m.face(roof(1.13, 12.35), WHITE);
  m.face(roof(1.13, 11.75).reverse(), WHITE);
  rail(m, [...roof(1.08, 12.35), roof(1.08, 12.35)[0]]);
  // --- mast with radar, aerials and lights, a flag
  m.tube([[0, 12.35, -0.6], [0, 17.2, 0]], 0.11, WHITE, 8);
  for (const x of [-0.8, 0.8]) m.tube([[x, 12.35, 0.7], [0, 15.4, -0.15]], 0.045, WHITE, 6);
  m.beam([-1.25, 15.2, -0.1], [1.25, 15.2, -0.1], 0.08, 0.08, WHITE);
  m.beam([-0.7, 16.3, -0.05], [0.7, 16.3, -0.05], 0.06, 0.06, WHITE);
  for (const x of [-1.2, -0.7, 1.2]) m.tube([[x, 15.2, -0.1], [x, 17.4, -0.1]], 0.018, WHITE, 5);
  for (const [x, z] of [[-1.7, 1.1], [1.7, -1]]) {
    m.box([x - 0.12, 12.35, z - 0.12], [x + 0.12, 13.2, z + 0.12], WHITE);
    m.box([x - 1.05, 13.2, z - 0.09], [x + 1.05, 13.36, z + 0.09], BLUE, '');
  }
  for (const [x, z] of [[2, 1.3], [-2, -1.3]]) m.at([x, 0, z], 0, () => m.turned([[0.1, 12.35], [0.1, 12.8], [0.32, 12.85], [0.36, 13.05], [0.28, 13.3], [0, 13.42]], WHITE, { sides: 12 }));
  for (const y of [15.35, 17.2]) m.box([-0.1, y, -0.1], [0.1, y + 0.2, 0.1], LAMP, '');
  for (const s of [-1, 1]) {
    const flag = (x0, x1, y0, y1, paint, off) => m.quad([s * off, y0, -s * x0], [s * off, y0, -s * x1], [s * off, y1, -s * x1], [s * off, y1, -s * x0], paint);
    flag(...(s > 0 ? [0.2, 1.2] : [-1.2, -0.2]), 13.9, 14.66, RED, 0.02);
    flag(...(s > 0 ? [0.2, 1.2] : [-1.2, -0.2]), 14.22, 14.34, WHITE, 0.024);
    flag(...(s > 0 ? [0.5, 0.62] : [-0.62, -0.5]), 13.9, 14.66, WHITE, 0.024);
  }
  // rescue boat
  m.box([-6.35, 7.9, -1.6], [-5.35, 8.45, 1.6], ORANGE, '');
}

/** min – crossing and stay at the berth; the first ferries leave at 5 o'clock, the last ones arrive before midnight */
const SAIL = 12;
const STAY = 8;
const ROUND = 2 * (SAIL + STAY);
const FIRST = 5 * 60;
const LAST = FIRST + 28 * ROUND;

/** Share of the way after the share `u` of the time: gathers way and slows down before the berth. */
function way(u, a = 0.14) {
  const s = u < a ? (u * u) / (2 * a) : u > 1 - a ? 1 - a - (1 - u) ** 2 / (2 * a) : u - a / 2;
  return s / (1 - a);
}

/**
 * Where one of the two ferries is. @param {number} minutes local time of day @param {number} ship 0 starts in Nordby, 1 in Esbjerg
 * @returns {{ way: number, direction: number, moving: number }} way 0 Nordby … 1 Esbjerg; direction ±1; moving 0 … 1 (share of the full speed)
 */
export function timetable(minutes, ship, out = {}) {
  const t = minutes < FIRST || minutes >= LAST ? SAIL + STAY - 1e-3 + (1 - ship) * (SAIL + STAY) : (minutes - FIRST + ship * (SAIL + STAY)) % ROUND;
  const back = t >= SAIL + STAY;
  const u = Math.min(1, (back ? t - SAIL - STAY : t) / SAIL);
  out.way = back ? 1 - way(u) : way(u);
  out.direction = back ? -1 : 1;
  out.moving = u >= 1 ? 0 : Math.min(1, u / 0.14, (1 - u) / 0.14);
  return out;
}

/** The route with its running length: `at(share, out)` → { x, z, dx, dz } (direction towards Esbjerg, unit). */
export function createRoute(points, off = LENGTH / 2 + 1.5) {
  const run = [0];
  for (let i = 1; i < points.length; i++) run.push(run[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const length = run.at(-1);
  const place = (s) => {
    let i = 1;
    while (i < run.length - 1 && run[i] < s) i++;
    const t = Math.min(1, Math.max(0, (s - run[i - 1]) / Math.max(1e-6, run[i] - run[i - 1])));
    return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
  };
  return {
    length,
    at(share, out) {
      const s = off + share * (length - 2 * off);
      const [bx, bz] = place(Math.max(0, s - LENGTH / 2));
      const [fx, fz] = place(Math.min(length, s + LENGTH / 2));
      const [x, z] = place(s);
      const l = Math.hypot(fx - bx, fz - bz) || 1;
      return Object.assign(out, { x, z, dx: (fx - bx) / l, dz: (fz - bz) / l });
    },
  };
}

export const FERRY = { length: LENGTH, beam: BEAM, draught: DRAUGHT };
