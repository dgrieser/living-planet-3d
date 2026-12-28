/** West lip of the tidal bank opposite Nordby, in metres in the Fanø frame.
 * The bank joins the flats at low water. Swimmers round the exposed end on
 * the channel side, where there is still water even at spring low tide. */
export const BANK = { x: 175, z: -5305 };
const CHANNEL = 149;
const HALF_PI = Math.PI / 2;
// Offset along the bank, distance above the wash, bearing, scale and coat.
// Keep the first visitors together, then spread the summer group along
// the surveyed shelf where there is still a dry landing at +10 cm.
const rows = [
  [0, 0.57, -0.38, 1, 0x939fa5], [-1.84, 1.8, 0.63, 0.88, 0x72818c],
  [2.48, 1.2, -1.08, 1.07, 0x766f64], [-5.25, 0.5, -0.75, 0.97, 0x9ca5a6],
  [4.12, 2.23, 0.18, 0.79, 0x797470], [-6.72, 1.34, 0.95, 0.65, 0x88969c],
  [7.7, 0.5, -0.52, 0.72, 0x626f77], [6.26, 1.9, 0.55, 1.02, 0x918b82],
  [-9.8, 2.7, 0.16, 0.93, 0x6a716e], [10.33, 1.13, -0.67, 1.06, 0x7f888d],
  [-11.4, 0.57, 0.76, 0.74, 0xa2a69f], [11.89, 2.64, -0.1, 0.83, 0x827565],
  [-14.45, 1.2, -0.35, 1.05, 0x818e98], [14.37, 0.79, 0.93, 0.91, 0x686967],
  [-16.24, 2.84, 0.66, 0.81, 0x9ba19e], [15.91, 2.45, -0.44, 0.68, 0x8e8477],
];
export const MAX_SEALS = rows.length;

// Illustrative counts. A small year-round group, with more visitors in
// late spring and over the summer (https://visitfanoe.dk/en/seals/).
// Allow for the sea level approaching the slider's +10 cm from above.
const months = [7, 7, 7, 9, 12, 16, 16, 14, 11, 9, 8, 7];
export function attendance(month, level) {
  if (level < -1.55 || level > 0.100001) return 0;
  return months[month];
}

/** Trace each resting place up the beach from the channel. The top of
 * the survey is quantised in 1/32 m steps; stop just beyond the wash. */
function landing(height, z, level, inland) {
  let x = CHANNEL + 3;
  while (x < 202 && height(x, z) < level + 0.018) x += 1;
  return x + inland;
}

function turn(from, to, step) {
  const delta = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + Math.max(-step, Math.min(step, delta));
}

/** Arc along the western edge and back on the bank side of the channel.
 * A wider course fits around the spit when the water is higher. Step by
 * arc length so a seal swims through the bend at the same speed. */
function roundBank(s, dt, home) {
  const a = Math.sin(s.arc);
  const b = Math.cos(s.arc);
  const dx = -7 * b + 2 * a * b * (s.bend - 4 * b) + 4 * a ** 3 + s.width * a / 2;
  const dz = 2 * s.run * a * b;
  s.yaw = Math.atan2(dx, dz);
  s.arc = Math.min(Math.PI, s.arc + 2.25 * dt / Math.hypot(dx, dz));
  const u = Math.sin(s.arc);
  const v = Math.cos(s.arc);
  s.x = CHANNEL - 7 * u + (s.bend - 4 * v) * u * u + s.width * (1 - v) / 2;
  s.z = home + s.run * u * u;
  s.moving = true;
}

/** The calendar and tide control visits; motions run on the wave clock,
 * even when a visitor holds the date still to look around. */
export function createColony(height) {
  const seals = rows.map(([offset, inland, bearing, scale, coat]) => ({
    home: BANK.z + offset, rest: -HALF_PI + bearing, inland, scale, coat,
    z: BANK.z + offset, x: CHANNEL, yaw: HALF_PI, phase: 'away',
    target: CHANNEL, wait: 0, delay: 0, dive: 1, moving: false,
  }));
  let sampled = Infinity;
  let resample = 0;
  let initial = true;
  let previousCount = 0;

  function update(dt, time, month, level) {
    const count = attendance(month, level);
    resample -= dt;
    const trace = count && (Math.abs(level - sampled) > 0.012 || resample <= 0);
    if (trace) {
      sampled = level;
      resample = 2;
    }
    for (const [i, s] of seals.entries()) {
      const here = i < count;
      const { home, rest } = s;
      if (level < -1.55) { // the channel itself is draining
        s.phase = 'away';
        continue;
      }
      if (here !== (i < previousCount)) s.delay = i * 0.81;
      s.delay = Math.max(0, s.delay - dt);
      if (here && (trace || i >= previousCount)) s.target = landing(height, home, level, s.inland);
      if (initial && here) {
        s.phase = 'rest';
        s.x = s.target;
        s.yaw = rest;
        s.dive = 0;
        s.wait = 10 + (i * 37) % 181;
      }
      if (s.phase === 'away') {
        if (!here || s.delay > 0) continue;
        s.phase = 'in';
        s.x = CHANNEL;
        s.z = home;
        s.dive = 1;
        s.yaw = HALF_PI;
      }
      const depth = level - height(s.x, s.z);
      s.moving = false;
      if (s.phase === 'rest') {
        s.wait -= dt;
        // Move with a changing waterline without sliding resting animals.
        if ((!here && (s.delay <= 0 || depth > 0.14)) || s.wait <= 0) s.phase = 'out';
        else if (here && (depth > 0.09 || s.target < s.x - 3)) s.phase = 'follow';
        else s.yaw = turn(s.yaw, rest + 0.22 * Math.sin(time * 0.14 + i), dt * 0.8);
      }
      if (s.phase === 'round') {
        roundBank(s, dt, home);
        if (!here && depth > 0.6) {
          s.dive = Math.min(1, s.dive + dt * 0.58);
          if (s.dive === 1) s.phase = 'away';
        }
        if (s.phase === 'round' && s.arc === Math.PI) s.phase = here ? 'in' : 'out';
      } else if (s.phase !== 'rest') {
        if (!here) s.phase = 'out';
        const dest = s.phase === 'out' ? CHANNEL : s.target;
        const dx = dest - s.x;
        const heading = Math.sign(dx) * HALF_PI;
        const swim = Math.min(1, Math.max(0, depth / 0.32));
        const speed = (0.76 + 0.48 * Math.sin(time * 5 + i)) * (1 - swim) + 2.25 * swim;
        if (Math.abs(dx) > 1e-6) {
          s.yaw = turn(s.yaw, heading, dt * 1.7);
          const step = dt * speed * Math.max(0, Math.cos(s.yaw - heading));
          s.x += Math.sign(dx) * Math.min(step, Math.abs(dx));
          s.moving = true;
        } else if (s.phase !== 'out') {
          if (s.phase === 'in') s.wait = 89 + i * 9;
          s.phase = 'rest';
        } else if (here) {
          s.phase = 'round';
          s.arc = 0;
          const tide = Math.min(1, Math.max(0, (level + 1.5) / 1.2));
          s.width = 2 + 8 * tide;
          s.bend = 3 + 10 * tide;
          s.run = (i % 2 ? -1 : 1) * (12 + 15 * tide + i % 3 * 2);
        } else {
          s.dive = Math.min(1, s.dive + dt * 0.58);
          if (s.dive === 1) s.phase = 'away';
        }
      }
      if (here) s.dive = Math.max(0, s.dive - dt * 0.58);
    }
    previousCount = count;
    initial = false;
  }
  return { seals, update };
}
