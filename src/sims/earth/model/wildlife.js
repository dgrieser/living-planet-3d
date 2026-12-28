/** Local wildlife in Fanø's dunes and holiday cottage belts. One stable
 * home range per group. Only walk nearby groups, in real seconds. */
const { cos, sin, hypot, atan2, PI } = Math;
const CELL = 76;
const ranges = [
  [-2290, -4200, -860, -2800], [-1710, -2800, -410, -1300],
  [-1160, -1300, 360, 20], [1850, 3950, 4350, 6750],
];
const traits = {
  deer: { speed: 5.3, walk: 0.73, shy: 13, stride: 2.45, space: 1.15 },
  rabbit: { speed: 3.9, walk: 0.49, shy: 7, stride: 1.1, space: 0.54 },
  pheasant: { speed: 3.1, walk: 0.44, shy: 9, stride: 0.72, space: 0.6 },
};
const random = (seed) => {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
};

const habitat = (x, z) => ranges.some(([a, b, c, d]) => x > a && x < c && z > b && z < d);

function family(id, kind, hx, hz, height, rnd, ground) {
  // Use a separate sequence for size. Neighbouring cells should not all
  // have the same number of animals even where the first site always fits.
  const size = (rnd() + (Math.imul(id, 1597334677) >>> 0) / 4294967296) % 1;
  const count = kind === 'deer' ? (size < 0.34 ? 3 : size < 0.67 ? 2 : 1) :
    kind === 'rabbit' ? (size < 0.46 ? 1 : size < 0.8 ? 3 : 5) : 1;
  const members = [];
  const { space } = traits[kind];
  // Try different patches around the same home. If there's too little
  // room, keep the largest complete party that fits on dry, open ground.
  for (let i = 0; i < count; i++) {
    const fawn = kind === 'deer' && i === 2;
    let x = hx, y = height, z = hz;
    if (i) {
      y = NaN;
      for (let n = 0; n < 12; n++) {
        const angle = rnd() * 2 * PI, r = space * (1.45 + rnd() * (fawn ? 0.75 : 2.65));
        x = hx + sin(angle) * r;
        z = hz + cos(angle) * r;
        if (!habitat(x, z) || members.some((a) => hypot(a.x - x, a.z - z) < space * 1.32)) continue;
        const h = ground(x, z, kind);
        if (!Number.isFinite(h) || Math.abs(h - height) > 0.21 + r * 0.55) continue;
        y = h;
        break;
      }
      if (!Number.isFinite(y)) break;
    }
    const yaw = i ? members[0].yaw + (rnd() - 0.5) * 2.9 : rnd() * 2 * PI;
    const buck = kind === 'deer' && !fawn && (count === 1 || i === 1) && rnd() < 0.65;
    const scale = fawn ? 0.54 + rnd() * 0.09 : (buck ? 0.98 : 0.86) + rnd() * 0.14;
    members.push({ group: id, kind, fawn, buck, scale, x, y, z, yaw, goal: yaw, speed: 0, stride: 0,
      rest: true, wait: rnd() * 3, panic: 0, detour: 0, attention: 0, glance: 0, phase: rnd() * 13 });
  }
  if (kind === 'rabbit' && members.length % 2 === 0) members.pop();
  return { hx, hz, members, rnd };
}

function move(a, group, eye, distance, dt, ground) {
  const { hx, hz, members, rnd } = group;
  const { speed, walk, shy, stride, space } = traits[a.kind];
  const lead = members[0];
  const dx = a.x - eye.x, dz = a.z - eye.z;
  a.wait -= dt;
  a.panic = Math.max(0, a.panic - dt);
  if (distance < shy && a.panic < 1) {
    // Listen first. Stagger the start, but run in the same general direction.
    a.wait = a.panic || distance < 1 ? 0 : 0.36 + a.phase * 0.022;
    a.rest = a.wait > 0;
    a.goal = a.yaw;
    a.panic = 2.4 + rnd() + a.wait;
  }
  a.alert = a.panic > 0 || distance < shy * 1.65;
  a.attention += ((a.alert ? 1 : 0) - a.attention) * Math.min(1, dt * (a.alert ? 9 : 2));
  const look = atan2(-dx, -dz) - a.yaw;
  const glance = a.alert && (!a.panic || a.rest) ? Math.max(-1, Math.min(1, atan2(sin(look), cos(look)))) : 0;
  a.glance += (glance - a.glance) * Math.min(1, dt * 7);
  const gap = hypot(lead.x - a.x, lead.z - a.z);
  const follow = gap > space * (a.fawn ? 2.55 : 5);
  if (a.wait <= 0) {
    const home = hypot(hx - a.x, hz - a.z);
    a.goal = a.panic ? atan2(lead.x - eye.x, lead.z - eye.z) + (rnd() - 0.5) * 0.28 :
      home > 23 ? atan2(hx - a.x, hz - a.z) : a.yaw + (rnd() - 0.5) * 3;
    a.wait = a.panic || 2.6 + rnd() * 4;
    a.rest = !a.panic && !a.rest && home < 23;
  }
  // Rejoin after scattering. Leave time to turn around an obstacle.
  a.detour = Math.max(0, a.detour - dt);
  const catchUp = follow && !a.detour && (!a.panic || gap > space * 7);
  if (catchUp) {
    a.goal = atan2(lead.x - a.x, lead.z - a.z);
    a.rest = false;
    a.wait = 0.65;
  }
  const turn = atan2(sin(a.goal - a.yaw), cos(a.goal - a.yaw));
  a.yaw += turn * Math.min(1, dt * (a.panic ? 11 : 4));
  const target = a.rest || Math.abs(turn) > 1.1 ? 0 : a.panic ? speed : catchUp ? walk * 2.2 : walk;
  a.speed += (target - a.speed) * Math.min(1, dt * 8);
  const step = a.speed * dt;
  if (step <= 0.0001) return;
  const x = a.x + sin(a.yaw) * step, z = a.z + cos(a.yaw) * step;
  const next = ground(x, z, a.kind);
  // Don't clip through a neighbour, or let a group split at a wall.
  for (const other of members) {
    if (other === a) continue;
    const d = hypot(x - other.x, z - other.z);
    if (d < space) {
      a.speed = 0;
      a.goal = atan2(a.x - other.x, a.z - other.z);
      a.wait = a.detour = 0.46;
      return;
    }
    const limit = space * (a.fawn || other.fawn ? 5 : 10);
    if ((a === lead || other === lead) && d > limit && d > hypot(a.x - other.x, a.z - other.z)) {
      a.speed = 0;
      if (a !== lead) {
        a.goal = atan2(lead.x - a.x, lead.z - a.z);
        a.detour = 0;
      }
      return;
    }
  }
  if (Number.isFinite(next) && Math.abs(next - a.y) < 0.08 + step * 0.79) {
    a.x = x;
    a.z = z;
    a.y = next;
    a.stride = (a.stride + step * 2 * PI / (stride * a.scale * (0.53 + 0.47 * a.speed / speed))) % (2 * PI);
  } else {
    a.speed = 0;
    a.goal = a.yaw + (rnd() < 0.5 ? -1 : 1) * (1.1 + rnd() * 1.4);
    a.wait = a.detour = 0.72;
  }
}

export function createPopulation(ground) {
  const cells = new Map();
  const active = [];
  let lastX = Infinity, lastZ = Infinity, retry = 0;
  function refresh(x, z) {
    lastX = x;
    lastZ = z;
    for (const [k, g] of cells) if (hypot(g.hx - x, g.hz - z) > 226) cells.delete(k);
    const ix = Math.floor(x / CELL), iz = Math.floor(z / CELL);
    for (let i = ix - 2; i <= ix + 2; i++) for (let j = iz - 2; j <= iz + 2; j++) {
      const k = i * 65536 + j;
      if (cells.has(k)) continue;
      const rnd = random(Math.imul(k, 747796405) ^ 19873);
      const kind = ['deer', 'rabbit', 'rabbit', 'pheasant'][Math.floor(rnd() * 4)];
      for (let n = 0; n < 14; n++) {
        const hx = (i + rnd()) * CELL, hz = (j + rnd()) * CELL;
        if (hypot(hx - x, hz - z) > 166 || !habitat(hx, hz)) continue;
        const y = ground(hx, hz, kind);
        if (!Number.isFinite(y)) continue;
        cells.set(k, family(k, kind, hx, hz, y, rnd, ground));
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
    for (const [k, group] of cells) {
      const { members } = group;
      let distance = Infinity;
      for (const a of members) distance = Math.min(distance, hypot(a.x - eye.x, a.z - eye.z, a.y - eye.y));
      if (distance > 128) continue;
      // Validate and cull the whole group together, even across a tile edge.
      for (const a of members) a.y = ground(a.x, a.z, a.kind);
      if (members.some((a) => !Number.isFinite(a.y))) {
        cells.delete(k);
        continue;
      }
      for (const a of members) {
        move(a, group, eye, distance, dt, ground);
        active.push(a);
      }
    }
    return active;
  }
  return { update };
}
