/**
 * Checks the orientation of the real sky (src/lib/sky.js) and its star catalogue:
 * `sky.direction()` against the independent rotations of astronomy-engine, for both frames, and the
 * places, magnitudes and colours of well-known stars in public/textures/bright_stars.bin.
 *
 *   node scripts/check-sky.mjs
 */
import { readFileSync } from 'node:fs';
import * as Astronomy from 'astronomy-engine';
import * as THREE from 'three';
import { addSky, decodeStars, starColor } from '../src/lib/sky.js';

let failures = 0;
function check(name, value, expected, tolerance, unit = '') {
  const ok = Math.abs(value - expected) <= tolerance;
  if (!ok) failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}: ${value.toFixed(3)}${unit} (expected ${expected} ± ${tolerance}${unit})`);
}
const degrees = (a, b) => THREE.MathUtils.radToDeg(a.angleTo(b));

// addSky() without a browser: the textures are never asked for, only the directions matter here
globalThis.createImageBitmap ??= () => {};
THREE.ImageBitmapLoader.prototype.load = () => {};
THREE.FileLoader.prototype.load = () => {};
globalThis.window ??= { innerWidth: 0 };
const skyOf = (options) => addSky({ scene: new THREE.Scene(), renderer: { capabilities: { maxTextureSize: 0 } } }, options);

// right ascension and declination in degrees, J2000
const PLACES = {
  Polaris: [37.9546, 89.2641],
  'north ecliptic pole': [270, 66.5607],
  'Galactic centre': [266.405, -28.936],
  'north Galactic pole': [192.8595, 27.1283],
  Sirius: [101.2872, -16.7161],
  'March equinox': [0, 0],
  'June solstice': [90, 23.4393],
};

console.log('Directions');
const toEcliptic = Astronomy.Rotation_EQJ_ECL();
for (const [frame, rotate] of [
  ['ecliptic', (v) => Astronomy.RotateVector(toEcliptic, v)],
  ['equatorial', (v) => v],
]) {
  for (const equinox of [0, Math.PI / 2, -1.1]) {
    const sky = skyOf({ frame, equinox });
    let worst = 0;
    for (const [ra, dec] of Object.values(PLACES)) {
      const sphere = new Astronomy.Spherical(dec, ra, 1);
      const { x, y, z } = rotate(Astronomy.VectorFromSphere(sphere, new Date('2000-01-01T12:00:00Z')));
      // astronomy axes (z up) → scene axes (y up), turned about the pole
      const expected = new THREE.Vector3(x, z, -y).applyAxisAngle(new THREE.Vector3(0, 1, 0), equinox);
      worst = Math.max(worst, degrees(sky.direction(ra, dec), expected));
    }
    check(`${frame}, equinox ${equinox.toFixed(2)}: worst of ${Object.keys(PLACES).length} places`, worst, 0, 0.002, '°');
  }
}

const up = new THREE.Vector3(0, 1, 0);
const ecliptic = skyOf({ frame: 'ecliptic' });
const equatorial = skyOf({ frame: 'equatorial' });
const at = (sky, name) => sky.direction(...PLACES[name]);
check('ecliptic: north ecliptic pole to +y', degrees(at(ecliptic, 'north ecliptic pole'), up), 0, 0.001, '°');
check('ecliptic: March equinox to +x', degrees(at(ecliptic, 'March equinox'), new THREE.Vector3(1, 0, 0)), 0, 0.001, '°');
check('ecliptic: June solstice to −z', degrees(at(ecliptic, 'June solstice'), new THREE.Vector3(0, 0, -1)), 0, 0.001, '°');
check('ecliptic: latitude of Polaris', 90 - degrees(at(ecliptic, 'Polaris'), up), 66.1, 0.02, '°');
check('ecliptic: latitude of the Galactic centre', 90 - degrees(at(ecliptic, 'Galactic centre'), up), -5.54, 0.02, '°');
check('ecliptic: latitude of Sirius', 90 - degrees(at(ecliptic, 'Sirius'), up), -39.61, 0.02, '°');
check('equatorial: Polaris to +y', degrees(at(equatorial, 'Polaris'), up), 0.736, 0.002, '°');
check('equatorial: ecliptic pole to +y', degrees(at(equatorial, 'north ecliptic pole'), up), 23.439, 0.001, '°');
check('equatorial: declination of Sirius', 90 - degrees(at(equatorial, 'Sirius'), up), -16.716, 0.001, '°');
check('Galactic pole to Galactic centre', degrees(at(ecliptic, 'north Galactic pole'), at(ecliptic, 'Galactic centre')), 90, 0.01, '°');

console.log('Catalogue');
const file = readFileSync(new URL('../public/textures/bright_stars.bin', import.meta.url));
const stars = decodeStars(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
check('number of stars', stars.length, 9096, 0);
check('stars out of order (brightest first)', stars.filter((s, i) => i && s.mag < stars[i - 1].mag).length, 0, 0);

// Position, V magnitude and B−V from the Hipparcos main catalogue, an independent source. It counts close
// double stars as one, so the light of everything at the place is added up; the colours of the red
// supergiants vary.
for (const [name, ra, dec, mag, bv, spread = 0.05] of [
  ['Sirius', 101.2885, -16.7131, -1.44, 0.009],
  ['Canopus', 95.9879, -52.6957, -0.62, 0.164],
  ['Vega', 279.2341, 38.783, 0.03, -0.001],
  ['Rigel', 78.6345, -8.2016, 0.18, -0.03],
  ['Betelgeuse', 88.7929, 7.407, 0.45, 1.5, 0.4],
  ['Antares', 247.3519, -26.4319, 1.06, 1.865],
  ['Acrux', 186.6498, -63.0991, 0.77, -0.243],
  ['Dubhe', 165.9327, 61.7511, 1.81, 1.061],
  ['Polaris', 37.9461, 89.2641, 1.97, 0.636],
  ['Kaus Australis', 276.0431, -34.3843, 1.79, -0.031],
]) {
  const place = ecliptic.direction(ra, dec);
  const here = stars.filter((s) => degrees(ecliptic.direction(s.ra, s.dec), place) < 0.02);
  if (!here.length) {
    failures++;
    console.log(` FAIL  ${name}: no star within 0.02° of its place`);
    continue;
  }
  check(`${name}: magnitude`, -2.5 * Math.log10(here.reduce((sum, s) => sum + 10 ** (-0.4 * s.mag), 0)), mag, 0.12);
  check(`${name}: B−V`, here[0].bv, bv, spread);
}

console.log('Colours');
for (const bv of [-0.3, 0, 0.65, 1.2, 1.85]) {
  const { r, g, b } = starColor(bv);
  check(`luminance at B−V ${bv}`, 0.2126 * r + 0.7152 * g + 0.0722 * b, 1, 0.001);
}
const redness = (bv) => starColor(bv).r / starColor(bv).b;
check('Betelgeuse is redder than the Sun', Number(redness(1.85) > redness(0.65)), 1, 0);
check('the Sun is redder than Rigel', Number(redness(0.65) > redness(-0.03)), 1, 0);
check('Rigel is bluish', Number(redness(-0.03) < 1), 1, 0);

console.log(failures ? `${failures} check(s) failed` : 'All sky checks passed');
process.exit(failures ? 1 : 0);
