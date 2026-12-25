/**
 * The ferry between Nordby and Esbjerg: a double-ended electric ferry (50 × 13.4 m) and its timetable. It never turns round, both ends are
 * bows. The model's z axis runs along the ship, y = 0 is the waterline.
 */
import { KIND, vec } from './kit.js';

const LENGTH = 49.9;
const BEAM = 13.4;
const DRAUGHT = 2;
const BLUE = { color: [0.012, 0.045, 0.13] };
const GREEN = { color: [0.09, 0.33, 0.07] };
const BOTTOM = { color: [0.1, 0.022, 0.018] };
const WHITE = { color: [0.74, 0.75, 0.75] };
const DECK = { color: [0.035, 0.055, 0.05] };
const GREY = { color: [0.24, 0.25, 0.26] };
const DARK = { color: [0.03, 0.03, 0.032] };
const ORANGE = { color: [0.75, 0.16, 0.02] };
const GLASS = { color: [0, 0, 0.16], kind: KIND.glass };
const LAMP = { color: [1, 0.93, 0.78], kind: KIND.lamp };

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

function hull(m) {
  const at = (t, y, side) => [side * breadth(t, y), y, t * reach(y)];
  const normal = (t, y, side) => {
    const e = 0.01;
    const [a, b, c, d] = [at(Math.min(1, t + e), y, side), at(Math.max(-1, t - e), y, side), at(t, y + e, side), at(t, y - e, side)];
    const n = vec.normalize(vec.cross(vec.sub(c, d), vec.sub(a, b)));
    return n[0] * side < 0 ? n.map((v) => -v) : n;
  };
  const bands = [[-DRAUGHT, -0.9, BOTTOM], [-0.9, 0.02, BOTTOM], [0.02, 0.7, BLUE], [0.7, 1.35, BLUE], [1.35, 1.6, GREEN], [1.6, 2.65, BLUE]];
  const n = 28;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      // closer together towards the ends
      const [t0, t1] = [i, i + 1].map((k) => Math.sin(((k / n) * 2 - 1) * (Math.PI / 2)));
      for (const [y0, y1, paint] of bands) {
        if (y1 > 2 && Math.max(Math.abs(t0), Math.abs(t1)) > 0.96) continue; // open for the ramps
        const p = [[t0, y0], [t1, y0], [t1, y1], [t0, y1]];
        const ring = side > 0 ? [p[1], p[0], p[3], p[2]] : p;
        m.face(ring.map(([t, y]) => at(t, y, side)), paint, { normals: ring.map(([t, y]) => normal(t, y, side)) });
        // the bulwark has an inner side
        if (y1 > 2) m.face([...ring].reverse().map(([t, y]) => { const q = at(t, y, side); return [q[0] - side * 0.12, q[1], q[2]]; }), WHITE);
      }
      const [a, b] = [at(t0, 1.5, side), at(t1, 1.5, side)];
      m.quad([0, 1.5, a[2]], [0, 1.5, b[2]], b, a, DECK, { flip: side < 0 });
    }
  }
  // the blunt ends below the ramps
  for (const end of [-1, 1]) {
    const c = [[-DRAUGHT, 0.02, BOTTOM], [0.02, 1.35, BLUE], [1.35, 1.6, GREEN]];
    for (const [y0, y1, paint] of c) {
      const q = [at(end, y0, -1), at(end, y0, 1), at(end, y1, 1), at(end, y1, -1)];
      m.face(end > 0 ? q : [q[1], q[0], q[3], q[2]], paint);
    }
  }
}

/** Railing along points: posts and three bars. */
function rail(m, points, height = 1.05) {
  for (let k = 0; k + 1 < points.length; k++) {
    const [a, b] = [points[k], points[k + 1]];
    const up = (p, h) => [p[0], p[1] + h, p[2]];
    for (const h of [0.4, 0.72, height]) m.beam(up(a, h), up(b, h), h === height ? 0.06 : 0.03, h === height ? 0.05 : 0.03, WHITE);
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 1.6));
    for (let i = 0; i <= n; i++) { const p = vec.mix(a, b, i / n); m.beam(p, up(p, height), 0.045, 0.045, WHITE); }
  }
}

/** Long wall (length along z, on side x) with a row of windows. */
function sideWall(m, x, side, [z0, z1], [y0, y1], windows) {
  const w = z1 - z0;
  m.at([x, 0, (z0 + z1) / 2], side > 0 ? Math.PI / 2 : -Math.PI / 2, () => m.wall([[-w / 2, y0], [w / 2, y0], [w / 2, y1], [-w / 2, y1]], WHITE, windows, { depth: 0.08 }));
}
const row = (count, width, gap, y, h) => Array.from({ length: count }, (_, i) => ({ x: (i - (count - 1) / 2) * (width + gap), y, w: width, h, fill: GLASS, depth: 0.08, reveal: DARK }));

export function ferry(m) {
  hull(m);
  // houses along both sides of the car deck
  for (const side of [-1, 1]) {
    const [outer, inner] = [side * 6.45, side * 4.55];
    sideWall(m, outer, side, [-16.5, 16.5], [1.5, 5.2], row(9, 0.75, 2.6, 3.3, 0.75));
    sideWall(m, inner, -side, [-16.5, 16.5], [1.5, 5.2], []);
    for (const end of [-1, 1]) {
      const [a, b] = [Math.min(outer, inner), Math.max(outer, inner)];
      const q = [[a, 1.5, end * 16.5], [b, 1.5, end * 16.5], [b, 5.2, end * 16.5], [a, 5.2, end * 16.5]];
      m.face(end > 0 ? q : [q[1], q[0], q[3], q[2]], WHITE);
    }
    // lamps under the deck above, along the lanes
    for (let z = -13; z <= 13; z += 5.2) m.box([side * 2.4 - 0.12, 5.02, z - 0.6], [side * 2.4 + 0.12, 5.08, z + 0.6], LAMP, 'Y');
    // fender along the hull
    m.beam([side * 6.62, 1.75, -15], [side * 6.62, 1.75, 15], 0.16, 0.22, DARK);
  }
  // deck over the cars, saloon with a band of windows
  m.slab([[-6.6, 5.4, 17.6], [6.6, 5.4, 17.6], [6.6, 5.4, -17.6], [-6.6, 5.4, -17.6]], DECK, 0.35, WHITE);
  for (const side of [-1, 1]) {
    sideWall(m, side * 5.5, side, [-11.8, 11.8], [5.4, 8.1], row(11, 1.75, 0.32, 6.3, 1.25));
    m.at([0, 0, side * 11.8], side > 0 ? 0 : Math.PI, () => m.wall([[-5.5, 5.4], [5.5, 5.4], [5.5, 8.1], [-5.5, 8.1]], WHITE,
      [...row(4, 1.8, 0.3, 6.3, 1.25).map((o) => ({ ...o, x: o.x * 0.9 }))], { depth: 0.08 }));
    // open deck ahead of the saloon
    rail(m, [[-6.45, 5.4, side * 12.5], [-6.45, 5.4, side * 17.45], [6.45, 5.4, side * 17.45], [6.45, 5.4, side * 12.5]]);
    rail(m, [[side * 6.45, 5.4, -12.5], [side * 6.45, 5.4, 12.5]]);
    // green line below the windows
    m.quad(...(side > 0 ? [[5.512, 5.75, 11.8], [5.512, 5.75, -11.8], [5.512, 6, -11.8], [5.512, 6, 11.8]] : [[-5.512, 5.75, -11.8], [-5.512, 5.75, 11.8], [-5.512, 6, 11.8], [-5.512, 6, -11.8]]), GREEN);
  }
  m.slab([[-6.1, 8.3, 12.6], [6.1, 8.3, 12.6], [6.1, 8.3, -12.6], [-6.1, 8.3, -12.6]], GREY, 0.24, WHITE);
  rail(m, [[-5.9, 8.3, -12.3], [-5.9, 8.3, 12.3], [5.9, 8.3, 12.3], [5.9, 8.3, -12.3], [-5.9, 8.3, -12.3]]);
  // the bridge looks both ways; its windows lean outwards
  const bridge = [[-3.4, 2.9], [3.4, 2.9], [3.4, -2.9], [-3.4, -2.9]];
  bridge.forEach(([x0, z0], i) => {
    const [x1, z1] = bridge[(i + 1) % 4];
    const wide = (v, k) => v * k;
    m.quad([x0, 8.3, z0], [x1, 8.3, z1], [x1, 9.4, z1], [x0, 9.4, z0], WHITE);
    m.quad([x0, 9.4, z0], [x1, 9.4, z1], [wide(x1, 1.07), 10.65, wide(z1, 1.08)], [wide(x0, 1.07), 10.65, wide(z0, 1.08)], GLASS);
    const n = i % 2 ? 4 : 5;
    for (let k = 0; k <= n; k++) {
      const [x, z] = [x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n];
      m.beam([x * 1.004, 9.4, z * 1.004], [x * 1.075, 10.65, z * 1.085], 0.09, 0.09, WHITE);
    }
  });
  m.slab([[-3.95, 10.95, 3.5], [3.95, 10.95, 3.5], [3.95, 10.95, -3.5], [-3.95, 10.95, -3.5]], WHITE, 0.3, WHITE);
  // mast with radar, navigation lights and aerials
  m.tube([[0, 10.95, 0], [0, 15.6, 0]], 0.14, WHITE, 8);
  m.beam([-1.3, 13.4, 0], [1.3, 13.4, 0], 0.1, 0.1, WHITE);
  m.box([-1.1, 12.5, -0.12], [1.1, 12.72, 0.12], WHITE, '');
  for (const x of [-1.2, 1.2]) m.tube([[x, 13.4, 0], [x, 15.2, 0]], 0.025, DARK, 5);
  for (const y of [14.2, 15.6]) m.box([-0.11, y, -0.11], [0.11, y + 0.24, 0.11], LAMP, '');
  // life rafts and boats on the roof of the saloon
  for (const side of [-1, 1]) {
    for (const z of [-9.2, -7.4, 7.4, 9.2]) m.at([side * 4.9, 8.95, z], 0, () => m.tube([[0, 0, -0.75], [0, 0, 0.75]], 0.36, WHITE, 10));
    m.box([side * 4.9 - 0.75, 8.5, -2.1], [side * 4.9 + 0.75, 9.3, 2.1], ORANGE, '');
  }
  // ramps, raised at sea, between two posts
  for (const end of [-1, 1]) {
    m.at([0, 0, 0], end > 0 ? 0 : Math.PI, () => {
      const [foot, top] = [[1.6, 23.6], [5.1, 25.9]];
      m.slab([[-3.6, top[0], top[1]], [-3.6, foot[0], foot[1]], [3.6, foot[0], foot[1]], [3.6, top[0], top[1]]], GREY, 0.2, BLUE);
      for (const x of [-3.9, 3.9]) {
        m.beam([x, 1.5, 22.4], [x, 5.9, 22.4], 0.4, 0.5, WHITE);
        m.tube([[x, 5.6, 22.4], [x * 0.93, 5, 25.8]], 0.05, DARK, 5);
      }
      for (const x of [-2.2, 2.2]) m.box([x - 0.25, 7.75, 12.6], [x + 0.25, 7.95, 12.75], LAMP, '');
    });
  }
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
