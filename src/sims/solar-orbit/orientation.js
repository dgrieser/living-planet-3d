/**
 * Where the bodies' axes point, which side they turn to the Sun, and where the Moon is.
 * Pure JavaScript like kepler.js, so scripts/check-orbits.mjs can test it with Node.
 *
 * Scene axes: ecliptic (x, y, z) → scene (x, z, −y); +x points to the March equinox of J2000,
 * +y to the north pole of the ecliptic.
 */
import { J2000_JD } from './kepler.js';

const DEG = Math.PI / 180;
const OBLIQUITY = 23.4392911 * DEG;
const COS_E = Math.cos(OBLIQUITY);
const SIN_E = Math.sin(OBLIQUITY);

/** Equatorial J2000 → scene axes. */
export function equatorialToScene([x, y, z]) {
  return [x, -y * SIN_E + z * COS_E, -(y * COS_E + z * SIN_E)];
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The body's north pole and the point where its equator rises over Earth's, as unit vectors in the scene. */
export function bodyAxes({ pole: [ra, dec] }) {
  const a = ra * DEG;
  const d = dec * DEG;
  const pole = equatorialToScene([Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)]);
  const node = equatorialToScene([-Math.sin(a), Math.cos(a), 0]);
  return { pole, node, side: cross(pole, node) };
}

/** Angle of the prime meridian from the node, in radians, 0 … 2π. */
export function spinAngle({ spin: [w0, rate] }, jd) {
  const w = (w0 + rate * (jd - J2000_JD)) % 360;
  return (w < 0 ? w + 360 : w) * DEG;
}

/** Latitude over which the Sun stands (degrees), for a body at the scene position `position`. */
export function subsolarLatitude(def, position) {
  const { pole } = bodyAxes(def);
  const r = Math.hypot(...position);
  return Math.asin(-dot(pole, position) / r) / DEG;
}

/** Longitude (degrees, east positive, −180 … 180) over which the Sun stands. */
export function subsolarLongitude(def, position, jd) {
  const { node, side } = bodyAxes(def);
  const angle = Math.atan2(-dot(side, position), -dot(node, position)) - spinAngle(def, jd);
  return ((angle / DEG + 540) % 360 + 360) % 360 - 180;
}

/**
 * The Moon relative to Earth, in kilometres along the scene axes: the largest terms of its theory
 * (Astronomical Almanac), good to about 0.3° and 1,000 km.
 */
export function moonPosition(jd) {
  const d = jd - J2000_JD;
  const L = (218.316 + 13.176396 * d) % 360;
  const M = ((134.963 + 13.064993 * d) % 360) * DEG;
  const F = ((93.272 + 13.22935 * d) % 360) * DEG;
  const D = ((297.85 + 12.190749 * d) % 360) * DEG;
  const sunM = ((357.529 + 0.98560028 * d) % 360) * DEG;
  // ecliptic longitude of date → J2000: precession 50.29″ a year
  const lon = (L + 6.289 * Math.sin(M) + 1.274 * Math.sin(2 * D - M) + 0.658 * Math.sin(2 * D)
    + 0.214 * Math.sin(2 * M) - 0.185 * Math.sin(sunM) - 0.114 * Math.sin(2 * F) - 3.8247e-5 * d) * DEG;
  const lat = (5.128 * Math.sin(F) + 0.281 * Math.sin(M + F) + 0.278 * Math.sin(M - F) + 0.173 * Math.sin(2 * D - F)) * DEG;
  const distance = 385001 - 20905 * Math.cos(M) - 3699 * Math.cos(2 * D - M) - 2956 * Math.cos(2 * D);
  return {
    x: distance * Math.cos(lat) * Math.cos(lon),
    y: distance * Math.sin(lat),
    z: -distance * Math.cos(lat) * Math.sin(lon),
    distance,
  };
}

/** Pole of the Moon's orbit–spin system: 1.5° from the ecliptic pole, close enough to be drawn as that. */
export const MOON_POLE = Object.freeze([0, 1, 0]);
