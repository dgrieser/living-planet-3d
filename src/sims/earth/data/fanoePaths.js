/** Hønevejen, between Sønderho's harbour and Hønen. April aerials and
 * the OSM paths 37601655, 104303485, 556251433, 1370061041.
 * Southing, easting and half-width across a horizontal section in metres.
 * Keep the same line in the materials, walking surface and pasture. */
const route = [
  [5756, 4355, 1], [5773, 4347, 0.85], [5800, 4335, 0.8], [5821, 4323, 0.8],
  [5834, 4314, 1], [5841, 4304, 1], [5872, 4284, 0.85], [5888, 4274, 0.83],
  [5907, 4260, 0.86], [5946, 4233, 0.9], [5959, 4226, 1], [5971, 4220, 1.15],
  [5977, 4219.6, 1.75], [5987, 4219.2, 1.95], [5995, 4216, 2.3], [6006, 4206, 2.6],
  [6016, 4197, 2.5], [6075, 4163, 2.25], [6116, 4135, 2], [6243, 4067, 1.9],
  [6283, 4048, 1.9], [6306, 4038.5, 1.8], [6330, 4030.3, 1.75], [6394, 4019.8, 1.52],
  [6414, 4019.4, 1.43], [6477, 4023.2, 1.38], [6501, 4023.3, 1.75],
  [6508, 4023.6, 1.1], [6580, 4018.3, 1], [6594, 4016.1, 1.15], [6609, 4013.8, 1.25],
  [6655, 4019.1, 1.6], [6684, 4029.6, 2.1], [6707, 4038, 3.2], [6748, 4037.7, 3.8],
];

export function beachPath(z) {
  for (let i = 1; i < route.length; i++) {
    const [b, u, v] = route[i];
    if (z > b) continue;
    const [a, x, r] = route[i - 1];
    if (z < a) return null;
    const t = (z - a) / (b - a);
    return { x: x + t * (u - x), radius: r + t * (v - r) };
  }
  return null;
}

export function fitRoads(cx, cz, index, floats, bytes) {
  if (cx === 0 && cz === -6) {
    // The two unmarked asphalt wedges abutting the hut's footprint
    // are part of the paved island. Leave the actual road ribbons alone.
    for (let i = 0; i < floats.length / 6; i++) {
      if (bytes[i * 12 + 4] || bytes[i * 12 + 5] || floats[i * 6 + 5]) continue;
      const x = floats[i * 6], z = floats[i * 6 + 2] - 6144;
      if (x > 128.7 && x < 131.8 && z > -5401.7 && z < -5384.4) bytes[i * 12 + 4] = 2;
    }
  }
  if (cx === 0 && cz === -5) {
    // Remove the flat bridge across the zebra. The dike is already
    // paved in the land-cover tiles. Use that surface all the way up,
    // instead of intersecting it with a second, coarser slab mesh.
    for (let t = 0; t < index.length; t += 3) {
      const i = index[t];
      const mat = bytes[i * 12 + 4];
      if (mat !== 8 && mat !== 2) continue;
      const x = floats[i * 6], z = floats[i * 6 + 2] - 5120;
      if (mat === 8 && x > 72 && x < 99 && z > -4993 && z < -4989) index[t + 1] = i;
      if (mat === 2 && x > 75 && x < 89.5 && z > -4992.7 && z < -4988.6 &&
        floats[i * 6 + 4] < 30) index[t + 1] = i;
    }
  }
  if ((cx !== 3 && cx !== 4) || (cz !== 5 && cz !== 6)) return;
  for (let i = 0; i < floats.length / 6; i++) {
    const z = floats[i * 6 + 2] + cz * 1024;
    const x = floats[i * 6] + cx * 1024;
    if (x < 4005 || x > 4360 || z < 5756 || z > 6748) continue;
    const path = beachPath(z);
    if (Math.abs(x - path.x) > path.radius + 3) continue;
    const mat = bytes[i * 12 + 4];
    // Use a spare flag so interpolating a boundary triangle cannot
    // select unrelated material indices between asphalt and gravel.
    if (z < 6504 && (mat === 1 || mat === 5 || mat === 13)) bytes[i * 12 + 6] = 255;
    // Beyond the stones a footpath, not wheel ruts in a 10 m wide road.
    if (z >= 6504 && mat === 13) bytes[i * 12 + 7] = 255;
  }
}
