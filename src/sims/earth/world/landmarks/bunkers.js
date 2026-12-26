/** Bunkers of the Atlantic Wall: blocks of cast concrete that the dunes have half swallowed or the sea has washed free. */

const BOARDS = { scan: 'wood_planks', turned: true, color: [0.29, 0.272, 0.23] };
const STAINED = { scan: 'wood_planks', turned: true, color: [0.075, 0.07, 0.06] };
const BROKEN = { scan: 'plaster_rough', color: [0.185, 0.175, 0.145] };
const TURF = { scan: 'plaster_rough', color: [0.13, 0.125, 0.06] };
const LICHEN = [0.36, 0.19, 0.035];
const DARK = { color: [0.006, 0.006, 0.007] };
const DEEP = 1.5; // m into the ground
const BEVEL = 0.5; // m, at most a third of what stands out

const random = (seed) => { const v = Math.sin(seed * 12.9898) * 43758.5453; return v - Math.floor(v); };

/**
 * @param {import('./kit.js').Model} m
 * @param {{ x: number, y: number, z: number, high: number, ring: number[] }[]} list footprints (counter-clockwise seen from above, x and z in
 *   turn), foot and height, relative to the origin of the model
 */
export function bunkers(m, list) {
  for (const b of list) {
    const seed = b.x * 0.37 + b.z * 0.73;
    m.at([b.x, b.y, b.z], 0, () => {
      const points = [];
      for (let i = 0; i < b.ring.length; i += 2) points.push([b.ring[i], b.ring[i + 1]]);
      const edges = points.map((p, i) => {
        const q = points[(i + 1) % points.length];
        return { p, q, length: Math.hypot(q[0] - p[0], q[1] - p[1]) };
      });
      const longest = edges.reduce((a, e) => (e.length > a.length ? e : a));
      const bevel = Math.min(BEVEL, b.high / 3);
      const rim = b.high - bevel;
      const inset = points.map(([x, z]) => { const r = Math.hypot(x, z) || 1; const k = Math.max(0.5, (r - bevel * 1.5) / r); return [x * k, z * k]; });
      for (const [i, e] of edges.entries()) {
        const { p, q, length } = e;
        const turn = Math.atan2(-(q[1] - p[1]), q[0] - p[0]);
        const openings = [];
        // a slit for the gun, a way in
        if (e === longest && length > 4 && b.high > 1.9) openings.push({ x: 0, y: DEEP + rim - 1.25, w: Math.min(2.6, length * 0.45), h: 0.7, arch: 'flat', depth: 0.7, fill: DARK, reveal: STAINED });
        else if (length > 2.6 && b.high > 2 && random(seed + i) < 0.45) openings.push({ x: (random(seed + i * 3) - 0.5) * (length - 2), y: DEEP + Math.max(0.05, rim - 2.5), w: 0.95, h: 1.9, arch: 'flat', depth: 0.8, fill: DARK, reveal: STAINED });
        m.at([(p[0] + q[0]) / 2, -DEEP, (p[1] + q[1]) / 2], turn, () => {
          m.wall([[-length / 2, 0], [length / 2, 0], [length / 2, DEEP + rim], [-length / 2, DEEP + rim]], BOARDS, openings);
          // rain has run down from the edge in dark stripes
          for (let k = 0; k < length * 1.6; k++) {
            const x = (random(seed + i * 7 + k * 1.7) - 0.5) * (length - 0.5);
            if (openings.some((o) => Math.abs(o.x - x) < o.w / 2 + 0.35)) continue;
            const [w, h] = [0.15 + random(k + seed) * 0.6, rim * (0.4 + 0.6 * random(k * 2.3 + seed))];
            const top = DEEP + rim;
            // dark in its middle, fading out to both sides and downwards
            for (const s of [-1, 1]) {
              m.face([[x + (s * w) / 2, top, 0.012], [x, top, 0.012], [x, top - h, 0.012], [x + (s * w) / 3, top - h, 0.012]], BOARDS, { colors: [BOARDS.color, STAINED.color, BOARDS.color, BOARDS.color] });
            }
          }
        });
        const [r, s] = [inset[i], inset[(i + 1) % points.length]];
        m.quad([p[0], rim, p[1]], [q[0], rim, q[1]], [s[0], b.high, s[1]], [r[0], b.high, r[1]], BROKEN);
        // orange lichen on the slope of the edge
        for (let k = 0; k < length * 0.8; k++) {
          const [t, w] = [0.05 + 0.88 * random(seed + i * 5 + k * 3.1), (0.12 + 0.3 * random(seed + k * 7.7)) / length];
          const at = (u, v) => [0, 1].map((c) => (p[c] + (q[c] - p[c]) * u) * (1 - v) + (r[c] + (s[c] - r[c]) * u) * v);
          const spot = (u, v) => { const [x, z] = at(u, v); return [x * 1.002, rim + bevel * v + 0.012, z * 1.002]; };
          const [low, high] = [0.05 + 0.3 * random(k * 1.3 + seed), 0.6 + 0.35 * random(k * 2.9 + seed)];
          const middle = [low, high].map((v) => (v + low + high) / 3);
          m.face([spot(t, low), spot(t + w, middle[0]), spot(t + w * 0.6, high), spot(t - w * 0.5, middle[1])], BROKEN, { colors: [BROKEN.color, LICHEN, BROKEN.color, LICHEN] });
        }
      }
      m.face(inset.map(([x, z]) => [x, b.high, z]), random(seed) < 0.55 ? TURF : BROKEN);
    });
  }
}
