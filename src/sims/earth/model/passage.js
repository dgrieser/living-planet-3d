/** The deck moves in the area's east/south frame. +Z aboard always
 * points to Esbjerg, even on the return trip. Heights are above sea datum. */
export const HINGE = 24.7;

export function passage(decks, x, z, radius = 0) {
  if (!decks) return null;
  for (let i = 0; i < decks.length; i++) {
    const d = decks[i];
    if (!d || Math.abs(x - d.x) > 46 || Math.abs(z - d.z) > 46) continue;
    const along = (x - d.x) * d.dx + (z - d.z) * d.dz;
    const across = (x - d.x) * d.dz - (z - d.z) * d.dx;
    const u = Math.abs(along);
    const v = Math.abs(across);
    const open = along * d.end > 0;
    const ramp = open && u > HINGE;
    if (u > (open ? d.reach : HINGE + 0.4) || v > (ramp ? 3.9 : 6.7) + radius) continue;
    const height = ramp ? d.height + (d.shore - d.height) * (u - HINGE) / (d.reach - HINGE) : d.height;
    // The car saloon is narrower than the hull, with posts beside both gates.
    const half = u < 16.65 + radius ? 4.6 : u < 20 - radius ? 5.4 : 3.85;
    const side = v + radius - half;
    const end = open ? -Infinity : u + radius - HINGE;
    const penetration = Math.max(0, side, end);
    const normal = side > end ? -Math.sign(across) : 0;
    const back = side > end ? 0 : -Math.sign(along);
    return {
      i, along, across, height, ramp, deck: d, blocked: penetration > 0, penetration,
      nx: normal * d.dz + back * d.dx, nz: back * d.dz - normal * d.dx,
    };
  }
  return null;
}

/** Preserve a passenger's position and bearing on a moving deck. The
 * loading bridge belongs to the quay when the ferry departs. */
export function carry(decks, ride, clearance = 0.3) {
  if (!ride || ride.ramp) return null;
  const d = decks[ride.i];
  if (!d) return null;
  const { deck, across } = ride;
  // Bring a passenger straddling a closing hinge just inside the gate.
  const limit = HINGE - clearance;
  const along = ride.along * d.end > 0 ? ride.along : Math.max(-limit, Math.min(limit, ride.along));
  return {
    x: d.x + d.dx * along + d.dz * across,
    z: d.z + d.dz * along - d.dx * across,
    turn: Math.atan2(d.dz * deck.dx - d.dx * deck.dz, d.dx * deck.dx + d.dz * deck.dz),
    lift: d.height - deck.height,
  };
}
