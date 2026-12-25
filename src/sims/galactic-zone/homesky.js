/**
 * The view from the Sun where it really is needs no model: 1.7 billion stars measured by ESA's Gaia and
 * the bright ones of the Yale catalogue (lib/sky.js), turned the way they stand around the galaxy.
 * They take over from the volumetric Milky Way when the eye arrives at the Sun, and hand back to it
 * as soon as the Sun is moved to a place nobody has photographed.
 */
import * as THREE from 'three';
import { addSky } from '../../lib/sky.js';

const BRIGHTNESS = 2; // a longer exposure than the night skies of the other demos
const PARTS = 2; // Milky Way and stars

// Equatorial (J2000) to the scene's axes: x towards galactic longitude 90°, y to the north galactic pole,
// z to the galactic centre
const TO_GALAXY = new THREE.Matrix4().set(
  0.4941094279, -0.44482963, 0.7469822445, 0,
  -0.867666149, -0.1980763734, 0.4559837762, 0,
  -0.0548755604, -0.8734370902, -0.4838350155, 0,
  0, 0, 0, 1,
);

export function createHomeSky(sim) {
  const turn = new THREE.Matrix4();
  let sky = null;
  let level = 0;

  return {
    /** Fetch the maps; until they have arrived the volume goes on showing the sky. */
    load() {
      sky ??= addSky(sim, { brightness: 0 });
    },
    /** 0 … 1: how much of the real sky is shown. */
    get level() {
      return level;
    },
    /** @param {number} wanted 0 … 1  @param {number} azimuth of the Sun  @param {number} today its azimuth now */
    update(wanted, azimuth, today) {
      level = sky?.group.children.length === PARTS ? wanted : 0;
      if (!sky) return;
      sky.group.visible = level > 0;
      if (level <= 0) return;
      sky.brightness = level * BRIGHTNESS;
      sky.group.matrix.copy(TO_GALAXY).premultiply(turn.makeRotationY(today - azimuth));
      sky.group.matrixWorldNeedsUpdate = true;
    },
  };
}
