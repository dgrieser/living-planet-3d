import { passage } from './passage.js';

// Metres above the local surface. Keep the same obstacle shapes for the
// car's bumper discs and the walker, with different step clearance.
export function contact(ctx, x, z, radius, feet, driving = false) {
  const { modules, terrain } = ctx;
  const ride = passage(modules.landmarks?.decks, x, z, radius);
  // A passing hull must not lift a swimmer onto the car deck.
  const below = ride && feet != null && feet < ride.height - 0.72;
  const base = ride && !below ? ride.height : terrain.heightAt(x, z);
  const bottom = feet ?? base;
  const probe = {
    x, z, radius, base, floor: base, ride, hit: null, penetration: 0,
    step: bottom + (driving ? 0.22 : 0.68),
    head: bottom + (driving ? 1.65 : 1.84),
    // A solid within stepping range becomes support. Retain the normal of
    // the deepest overlap for sliding and recovery after a tile loads.
    touch(kind, dx, dz, width = 0, top = Infinity) {
      const distance = Math.hypot(dx, dz);
      const depth = radius + width - distance;
      if (depth <= 0) return;
      if (top <= this.step) {
        this.floor = Math.max(this.floor, top);
      } else if (depth > this.penetration) {
        this.hit = kind;
        this.penetration = depth;
        this.nx = dx / (distance || 1);
        this.nz = dz / (distance || 1);
      }
    },
  };
  if (ride) {
    if (below) {
      probe.ride = null;
      probe.hit = 'metal';
      probe.penetration = Math.min(6.7 - Math.abs(ride.across), 25.1 - Math.abs(ride.along)) + radius;
    } else if (ride.blocked) {
      probe.hit = 'metal';
      probe.penetration = ride.penetration;
      probe.nx = ride.nx;
      probe.nz = ride.nz;
    }
    return probe;
  }
  const wall = modules.buildings?.nearestFacade(x, z, radius);
  if (wall) probe.touch('wall', x - wall.x, z - wall.z);
  if (modules.buildings?.insideBuilding(x, z)) {
    probe.hit = 'wall';
    probe.penetration = radius + (wall?.distance ?? radius);
    if (wall) { probe.nx = -wall.nx; probe.nz = -wall.nz; }
  }
  modules.props?.obstacleAt(probe);
  modules.landmarks?.obstacleAt?.(probe);
  for (const tree of modules.trees?.treesNear(x, z, radius + 0.46) ?? []) {
    if (tree.height > 2.5) probe.touch('bump', x - tree.x, z - tree.z, Math.min(0.46, 0.07 + tree.height * 0.011));
  }
  return probe;
}

/** Short sweeps keep a sprint from passing through a thin fence in a slow frame. */
export function walk(ctx, x, z, dx, dz, feet, airborne) {
  const radius = 0.29;
  const steps = Math.ceil(Math.hypot(dx, dz) / 0.18);
  let support = feet;
  let previous;
  let travelled = 0;
  function attempt(a, b) {
    const next = contact(ctx, x + a, z + b, radius, support);
    if (next.hit) {
      previous ??= contact(ctx, x, z, radius, support);
      // A building loaded around the player must still allow an exit.
      if (!previous.hit || next.penetration > previous.penetration) return next;
    }
    if (next.floor > support + 0.68) return next;
    previous = next;
    x += a;
    z += b;
    travelled += Math.hypot(a, b);
    if (!airborne) support = Math.max(support, next.floor);
    return null;
  }
  for (let i = 0; i < steps; i++) {
    const a = dx / steps;
    const b = dz / steps;
    const block = attempt(a, b);
    if (!block) continue;
    if (block.nx || block.nz) {
      const inward = a * block.nx + b * block.nz;
      const tx = a - inward * block.nx;
      const tz = b - inward * block.nz;
      if (Math.hypot(tx, tz) > 0.0001 && !attempt(tx, tz)) continue;
    }
    if (a && !attempt(a, 0)) continue;
    if (b && !attempt(0, b)) continue;
    break;
  }
  return { x, z, travelled, floor: previous?.floor };
}
