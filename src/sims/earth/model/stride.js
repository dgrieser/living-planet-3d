/** First-person locomotion, in metres and real seconds. Visual sway is
 * separate from the position used for walking, steering and links. */
export const EYE_HEIGHT = 1.7;
const GRAVITY = 16;
const WALK_SPEED = 1.52;
const RUN_SPEED = 8.5;
const clamp = (x) => Math.min(1, Math.max(0, x));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);

/** The class raster comes from the same survey as the ground shader. */
export function surfaceOf(id) {
  if ([1, 2, 3, 4, 5, 9, 60, 61].includes(id)) return 'paving';
  if ([41, 43, 44, 45, 46, 48, 50, 51, 52, 53].includes(id)) return 'sand';
  if ([6, 7, 8].includes(id)) return 'gravel';
  if (id === 14 || id === 26) return 'sand';
  return 'grass';
}

export function createStride(impact) {
  const view = { bob: 0, sway: 0, roll: 0 };
  let swimming, airborne, velocity, foot, phase, heave, settle, queued, grace, strength, immersion;
  function reset() {
    foot = null;
    swimming = airborne = false;
    queued = grace = 0;
    velocity = heave = settle = strength = immersion = 0;
    phase = 0.62;
    view.bob = view.sway = view.roll = 0;
  }
  reset();

  function speed(run, depth) {
    if (swimming) return run ? 1.64 : 0.94;
    const wade = clamp((depth - 0.03) / 1.27);
    return mix(run ? RUN_SPEED : WALK_SPEED, 0.82, Math.sqrt(wade));
  }

  /** Floor and water are absolute elevations. A jump follows a ballistic
   * arc even over descending ground. Catch it at water entry or touchdown. */
  function advance(dt, speed, floor, water, reduce) {
    const depth = water - floor;
    const deep = depth >= (swimming ? 1.22 : 1.38);
    if (foot === null) {
      foot = deep ? water - 1.38 : floor;
      swimming = deep;
    }
    const contact = (kind, force) => impact(kind, force, Math.floor(phase) % 2 ? -1 : 1);
    // Keep a short grace period over a ledge and remember a jump
    // pressed just before landing. A takeoff consumes both allowances.
    if (!airborne && !swimming && foot > Math.max(floor, water) + 0.38) {
      airborne = true;
      velocity = 0;
      grace = 0.1;
    }
    if (queued > 0 && (!airborne || grace > 0) && !swimming && depth < 0.75) {
      queued = grace = 0;
      velocity = 6.4 * (1 - 0.6 * Math.max(0, depth));
      airborne = true;
      contact(depth > 0.04 ? 'wade' : 'step', 0.68);
    }
    queued -= dt;
    grace -= dt;
    if (airborne) {
      foot += velocity * dt - GRAVITY * dt * dt * 0.5;
      velocity -= GRAVITY * dt;
      if (foot <= floor + 1e-6 || (depth > 0.2 && foot <= water && velocity < 0)) {
        airborne = false;
        foot = Math.max(foot, floor);
        settle = deep ? 0.09 : 0.075;
        phase = 0;
        contact(depth > 0.04 ? 'splash' : 'step', 1.45);
      }
    }
    if (!airborne) {
      if (deep && !swimming && settle < 0.001 && speed > 0.12) contact('splash', 1.12);
      if (deep !== swimming) phase = 0.24;
      swimming = deep;
      const target = deep ? water - 1.38 : floor;
      foot += (target - foot) * ease(dt, deep ? 0.19 : 0.075);
      foot = Math.max(foot, floor - 0.36, water - 1.46);
    }

    // One whole phase per step or arm pull. Distance controls cadence,
    // with longer strides on the run and a slower recovery in water.
    const run = clamp((speed - WALK_SPEED) / (RUN_SPEED - WALK_SPEED));
    const stride = swimming ? 1.08 : mix(0.78, 2.15, run);
    const moving = !airborne && speed > 0.16;
    if (moving) {
      const was = Math.floor(phase);
      phase += dt * speed / stride;
      if (Math.floor(phase) !== was) {
        contact(swimming ? 'swim' : depth > 0.04 ? 'wade' : 'step', clamp(speed / 1.35) * (0.87 + run * 0.35));
      }
    }
    strength += ((moving ? clamp(speed / (swimming ? 0.85 : 1.4)) : 0) - strength) * ease(dt, 0.105);
    immersion += ((swimming ? 1 : 0) - immersion) * ease(dt, 0.24);
    settle *= Math.exp(-dt / 0.092);
    heave += 2.13 * dt;
    const weight = reduce ? 0 : strength;
    const angle = phase * Math.PI;
    const wave = Math.sin(angle - 0.65);
    const dip = -Math.cos(angle * 2 - 0.48);
    // Keep the horizon steady on foot while retaining the full swimming stroke.
    view.bob = reduce ? 0 : weight * dip * mix(0.009 + 0.006 * run, 0.046, immersion) + immersion * Math.sin(heave) * 0.024 - settle;
    view.sway = weight * wave * mix(0.01, 0.084, immersion);
    view.roll = weight * wave * mix(0.001 + 0.0005 * run, 0.036, immersion);
    return foot + EYE_HEIGHT;
  }

  return {
    reset, advance, speed, view,
    jump() { if (!swimming) queued = 0.14; },
    lift(dy) { if (foot !== null) foot += dy; },
    get foot() { return foot; },
    get swimming() { return swimming; },
    get airborne() { return airborne; },
  };
}
