/** Local wildlife in Fanø's dunes and holiday cottage belts. One stable
 * home range per grid square. Only walk nearby animals, in real seconds. */
const { cos, sin, hypot, atan2, PI } = Math;
const CELL = 76;
const ranges = [
  [-2290, -4200, -860, -2800], [-1710, -2800, -410, -1300],
  [-1160, -1300, 360, 20], [1850, 3950, 4350, 6750],
];
const traits = {
  deer: { speed: 5.3, walk: 0.73, shy: 13, stride: 2.45 },
  rabbit: { speed: 3.9, walk: 0.49, shy: 7, stride: 1.1 },
  pheasant: { speed: 3.1, walk: 0.44, shy: 9, stride: 0.72 },
};
const random = (seed) => {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
};

export function createPopulation(ground) {
  const cells = new Map();
  const active = [];
  let lastX = Infinity, lastZ = Infinity, retry = 0;
  function refresh(x, z) {
    lastX = x;
    lastZ = z;
    for (const [k, a] of cells) if (hypot(a.hx - x, a.hz - z) > 226) cells.delete(k);
    const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
    for (let i = ix - 2; i <= ix + 2; i++) for (let j = iz - 2; j <= iz + 2; j++) {
      const k = i * 65536 + j;
      if (cells.has(k)) continue;
      const rnd = random(Math.imul(k, 747796405) ^ 19873);
      const kind = ['deer', 'rabbit', 'rabbit', 'pheasant'][Math.floor(rnd() * 4)];
      for (let n = 0; n < 14; n++) {
        const hx = (i + rnd()) * CELL, hz = (j + rnd()) * CELL;
        if (hypot(hx - x, hz - z) > 166 || !ranges.some(([a, b, c, d]) => hx > a && hx < c && hz > b && hz < d)) continue;
        const y = ground(hx, hz, kind);
        if (!Number.isFinite(y)) continue;
        const yaw = rnd() * 2 * PI;
        cells.set(k, { hx, hz, x: hx, z: hz, y, yaw, goal: yaw, kind, rnd, speed: 0, stride: 0, wait: rnd() * 3, panic: 0, attention: 0, glance: 0, scale: 0.86 + rnd() * 0.19, phase: rnd() * 13 });
        break;
      }
    }
  }

  function update(eye, dt) {
    active.length = 0;
    if (eye.y > 110) return active;
    dt = Math.max(0, Math.min(0.08, dt));
    retry -= dt;
    if (hypot(eye.x - lastX, eye.z - lastZ) > 24 || retry <= 0) {
      refresh(eye.x, eye.z);
      retry = 1.5;
    }
    for (const [k, a] of cells) {
      const dx = a.x - eye.x, dz = a.z - eye.z, distance = hypot(dx, dz, a.y - eye.y);
      if (distance > 128) continue;
      const { speed, walk, shy, stride } = traits[a.kind];
      const y = ground(a.x, a.z, a.kind);
      if (!Number.isFinite(y)) {
        cells.delete(k);
        continue;
      }
      a.y = y;
      a.wait -= dt;
      a.panic = Math.max(0, a.panic - dt);
      if (distance < shy && a.panic < 1) {
        // Freeze briefly and look up on first noticing a visitor. Once
        // running, keep going if pursued instead of pausing on every turn.
        a.wait = a.panic || distance < 1 ? 0 : 0.36 + a.phase * 0.022;
        a.rest = a.wait > 0;
        a.goal = a.yaw;
        a.panic = 2.4 + a.rnd() + a.wait;
      }
      a.alert = a.panic > 0 || distance < shy * 1.65;
      a.attention += ((a.alert ? 1 : 0) - a.attention) * Math.min(1, dt * (a.alert ? 9 : 2));
      const look = atan2(-dx, -dz) - a.yaw;
      const glance = a.alert && (!a.panic || a.rest) ? Math.max(-1, Math.min(1, atan2(sin(look), cos(look)))) : 0;
      a.glance += (glance - a.glance) * Math.min(1, dt * 7);
      if (a.wait <= 0) {
        const home = hypot(a.hx - a.x, a.hz - a.z);
        a.goal = a.panic ? atan2(dx, dz) + (a.rnd() - 0.5) * 0.78 :
          home > 23 ? atan2(a.hx - a.x, a.hz - a.z) : a.yaw + (a.rnd() - 0.5) * 3;
        a.wait = a.panic || 2.6 + a.rnd() * 4;
        a.rest = !a.panic && !a.rest && home < 23;
      }
      const turn = atan2(sin(a.goal - a.yaw), cos(a.goal - a.yaw));
      a.yaw += turn * Math.min(1, dt * (a.panic ? 11 : 4));
      const target = a.rest || Math.abs(turn) > 1.1 ? 0 : a.panic ? speed : walk;
      a.speed += (target - a.speed) * Math.min(1, dt * 8);
      const step = a.speed * dt;
      if (step > 0.0001) {
        const x = a.x + sin(a.yaw) * step, z = a.z + cos(a.yaw) * step;
        const next = ground(x, z, a.kind);
        if (Number.isFinite(next) && Math.abs(next - y) < 0.08 + step * 0.79) {
          a.x = x;
          a.z = z;
          a.y = next;
          a.stride = (a.stride + step * 2 * PI / (stride * (0.53 + 0.47 * a.speed / speed))) % (2 * PI);
        } else {
          a.speed = 0;
          a.goal = a.yaw + (a.rnd() < 0.5 ? -1 : 1) * (1.1 + a.rnd() * 1.4);
          a.wait = 0.72;
        }
      }
      active.push(a);
    }
    return active;
  }
  return { update };
}
