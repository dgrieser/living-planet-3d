/**
 * Static physical data for the Sun, the eight planets and the Moon.
 *
 * radiusKm     IAU mean radius, the one the info card quotes
 * equatorKm    equatorial radius, polar: polar ÷ equatorial radius – the shape that is drawn
 * rotationDays sidereal rotation period (negative = retrograde)
 * pole         north pole in the sky, right ascension and declination (degrees, J2000)
 * spin         [W0, Wd]: angle of the prime meridian, W = W0 + Wd · (JD − 2451545), degrees
 *              (poles and meridians: IAU Working Group on Cartographic Coordinates, 2015; Earth: sidereal time)
 * magnitude    brightness as seen from 1 AU away at 1 AU from the Sun, fully lit
 * k            limb darkening of a cloudy globe per colour channel, Minnaert's I = A · μ0^k · μ^(k−1)
 * gain         brings the map to the exposure of the picture (the maps are normalised, see their sources)
 */
import { zoneEdgesAU, SOLAR_TEFF_K } from '../habitable-zone/physics.js';

export const SUN = Object.freeze({
  id: 'sun', kind: 'star', radiusKm: 695700, equatorKm: 695700, rotationDays: 25.38,
  pole: [286.13, 63.87], spin: [84.176, 14.1844], color: 0xffe2b0,
});

export const PLANETS = Object.freeze([
  {
    id: 'mercury', kind: 'rock', radiusKm: 2439.7, equatorKm: 2440.5, polar: 0.9993, rotationDays: 58.646,
    pole: [281.0103, 61.4155], spin: [329.5988, 6.1385108], magnitude: -0.6,
    map: '2k_mercury.webp', closeUp: '4k_mercury.webp', gain: [0.98, 0.98, 0.98], relief: 0.5,
    color: 0x989286, orbitColor: 0xa8a297,
  },
  {
    id: 'venus', kind: 'cloud', radiusKm: 6051.8, equatorKm: 6051.8, polar: 1, rotationDays: -243.025,
    pole: [272.76, 67.16], spin: [160.2, -1.4813688], magnitude: -4.4,
    map: '2k_venus.webp', gain: [0.86, 0.85, 0.84], k: [0.9, 0.92, 0.95], twilight: 0.07,
    color: 0xeee9d4, orbitColor: 0xe0cc94,
  },
  {
    id: 'earth', kind: 'earth', radiusKm: 6371.0, equatorKm: 6378.1, polar: 0.99665, rotationDays: 0.99727,
    pole: [0, 90], spin: [190.46062, 360.98564737], magnitude: -3.9,
    color: 0x5f8fd0, orbitColor: 0x6fb6ff,
  },
  {
    id: 'mars', kind: 'rock', radiusKm: 3389.5, equatorKm: 3396.2, polar: 0.99411, rotationDays: 1.02596,
    pole: [317.68143, 52.8865], spin: [176.63, 350.89198226], magnitude: -1.5,
    map: '2k_mars.webp', closeUp: '4k_mars.webp', gain: [1.18, 1.18, 1.18], relief: 0.32, dust: 1,
    color: 0xa47453, orbitColor: 0xe08a5c,
  },
  {
    id: 'jupiter', kind: 'cloud', radiusKm: 69911, equatorKm: 71492, polar: 0.93513, rotationDays: 0.41354,
    pole: [268.056595, 64.495303], spin: [284.95, 870.536], magnitude: -9.4,
    map: '2k_jupiter.webp', closeUp: '4k_jupiter.webp', gain: [0.86, 0.86, 0.86], k: [0.98, 0.95, 0.93], twilight: 0.02, moons: 4,
    color: 0xc4bbaa, orbitColor: 0xd9b58a,
  },
  {
    id: 'saturn', kind: 'cloud', radiusKm: 58232, equatorKm: 60268, polar: 0.90204, rotationDays: 0.44401,
    pole: [40.589, 83.537], spin: [38.9, 810.7939024], magnitude: -8.9,
    map: '2k_saturn.webp', gain: [0.9, 0.9, 0.9], k: [0.8, 0.79, 0.82], twilight: 0.03,
    ring: { map: '2k_saturn_rings.png', innerKm: 74000, outerKm: 140600 },
    color: 0xd4c8a7, orbitColor: 0xdcc98c,
  },
  {
    id: 'uranus', kind: 'cloud', radiusKm: 25362, equatorKm: 25559, polar: 0.97707, rotationDays: -0.71833,
    pole: [257.311, -15.175], spin: [203.81, -501.1600928], magnitude: -7.1,
    hoopKm: 51149, map: '1k_uranus.webp', gain: [0.55, 0.55, 0.55], k: [0.74, 0.79, 0.82], twilight: 0.04,
    color: 0xb3dae2, orbitColor: 0x9fdbe6,
  },
  {
    id: 'neptune', kind: 'cloud', radiusKm: 24622, equatorKm: 24764, polar: 0.98292, rotationDays: 0.6713,
    pole: [299.36, 43.46], spin: [249.978, 541.1397757], magnitude: -7.0,
    map: '2k_neptune.webp', gain: [0.8, 0.8, 0.8], k: [0.72, 0.79, 0.84], twilight: 0.04,
    color: 0x97c5da, orbitColor: 0x7fa6ef,
  },
]);

/** Earth's companion: always turns the same side to Earth, so it needs no rotation of its own. */
export const MOON = Object.freeze({
  id: 'moon', kind: 'moon', parent: 'earth', radiusKm: 1737.4, equatorKm: 1737.4, rotationDays: 27.32166,
  semiMajorAxisKm: 384400, periodDays: 27.32166, magnitude: 0.2, color: 0xa9a49b, orbitColor: 0xc3beb4,
});

/** Jupiter's big moons. Like ours they always turn the same side to their planet; moons.js knows where they are. */
export const JUPITER_MOONS = Object.freeze([
  { id: 'io', radiusKm: 1821.6, pole: [268.05, 64.5], spin: [200.39, 203.4889538], color: 0xd6c491 },
  { id: 'europa', radiusKm: 1560.8, pole: [268.08, 64.51], spin: [36.022, 101.3747235], color: 0xd0cab8 },
  { id: 'ganymede', radiusKm: 2631.2, pole: [268.2, 64.57], spin: [44.064, 50.3176081], color: 0xb4ada1 },
  { id: 'callisto', radiusKm: 2410.3, pole: [268.72, 64.83], spin: [259.51, 21.5710715], color: 0x8d8679 },
].map((moon) => Object.freeze({
  ...moon, kind: 'rock', parent: 'jupiter', equatorKm: moon.radiusKm, polar: 1, map: `1k_${moon.id}.webp`,
  gain: [0.92, 0.92, 0.92], relief: 0.25,
})));

/**
 * Conservative circumstellar habitable zone of the Sun: runaway greenhouse to maximum greenhouse,
 * 0.95–1.68 AU. Taken from the habitable-zone simulation's physics module rather than written out
 * again, so the two simulations cannot drift apart on the same number.
 */
const sunZone = zoneEdgesAU(1, SOLAR_TEFF_K);
export const HABITABLE_ZONE_AU = Object.freeze({ inner: sunZone.inner, outer: sunZone.outer });

/** Hypothetical eccentric Earth orbit used for comparison. */
export const HYPOTHETICAL_ECCENTRICITY = 0.3;
