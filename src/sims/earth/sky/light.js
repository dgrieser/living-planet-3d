/**
 * Sun, Moon, sky light and exposure for the current instant and camera, written into env.
 *
 * Physical units: klux for irradiance, kcd/m² for radiance. The exposure follows the light level computed here (not the
 * picture), so it never pumps; it adapts only part of the way at night, which keeps nights dark and blue.
 */
import * as THREE from 'three/webgpu';
import { bodyEcef, eqjToEcefMatrix, moonPhase } from '../model/ephemeris.js';
import { transmittanceToSpace } from './atmosphere.js';
import { EXTINCTION, MID_DEPTH, THIN } from './cloudNoise.js';

const SUN_KLUX = 128;
const FULL_MOON_KLUX = 0.00027;
/** airglow, starlight and the skyglow of the towns on open ground (klux) */
const NIGHT_KLUX = { luebbecke: 0.000016, fanoe: 0.000007 };
/** share of the lamps' light that reaches places they do not shine on */
const STRAY = 0.035;
/** no camera opens further than this */
const MAX_EXPOSURE = 5000;
/** warmer than it is measured, as pictures show it next to the blue shade; low down the air sees to that */
const SUN_COLOR = [1.08, 1, 0.88];
const LOW_SUN_COLOR = [1.02, 1, 0.97];

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/** Diffuse sky irradiance (klux) under a clear sky for the Sun's altitude in degrees; fit to CIE clear skies and twilight tables. */
export function skyKlux(altitude) {
  if (altitude > 0) return 0.75 + 15.5 * Math.sin((Math.min(90, altitude) * Math.PI) / 180) ** 0.62;
  // civil 3 lx at −6°, nautical 0.008 lx at −12°, 0.0006 lx at −18°
  const table = [[0, 0.75], [-2, 0.2], [-4, 0.03], [-6, 0.0034], [-9, 0.00012], [-12, 0.000008], [-18, 0.0000006]];
  for (let i = 1; i < table.length; i++) {
    const [a1, e1] = table[i];
    const [a0, e0] = table[i - 1];
    if (altitude >= a1) return Math.exp(mix(Math.log(e1), Math.log(e0), (altitude - a1) / (a0 - a1)));
  }
  return 0.0000006;
}

export function createLight(ctx) {
  const { env, frame } = ctx;
  const sun = { altitude: 0, dir: new THREE.Vector3(), transmittance: [1, 1, 1] };
  const moon = { altitude: 0, dir: new THREE.Vector3(), fraction: 1, angle: 180, transmittance: [1, 1, 1] };
  /** EQJ (J2000) → drawing frame, for the stars */
  const starMatrix = new THREE.Matrix4();
  const v = [0, 0, 0];
  const up = new THREE.Vector3();
  let adapted = 0;
  /** measured sky light / the formula's (clouds.js), and the light it was measured for */
  let gain = 1;
  const measured = { ratio: 1, at: 0 };
  const state = { clear: 0, eSky: 0 };
  /** direct light at the camera, relative to the mean below the clouds */
  let local = null;
  let shade = 1;
  const night = NIGHT_KLUX[ctx.areaId] ?? 0.000005;

  function exposureFor(klux) {
    // full adaptation would give π / E; the eye and the camera keep part of the darkness
    const day = 100;
    const keep = klux < day ? (klux / day) ** 0.17 : 1;
    return (Math.PI / Math.max(klux, 1e-7)) * 2.25 * keep;
  }

  return {
    sun, moon, starMatrix, state,
    /** Share of the direct light that comes through the clouds at the camera; null: not known, their mean counts. */
    shade(share) { local = share; },
    /** The sky as drawn is `ratio` times as bright as the formula below has it, which said `at`. */
    correct(ratio, at) { Object.assign(measured, { ratio: Math.min(6, Math.max(0.25, ratio)), at }); },
    /**
     * @param {{ date: Date, eye: THREE.Vector3 (area frame), height: number, spaceBlend: number, wooded: number (0 … 1 below the crowns of trees), dt: number }} s
     */
    update({ date, eye, height, spaceBlend, wooded = 0, dt, ev = 0 }) {
      const matrix = eqjToEcefMatrix(date);
      const s = bodyEcef('sun', date, matrix);
      const m = bodyEcef('moon', date, matrix);
      frame.rotateEcef(...s.direction, v);
      sun.dir.set(...v);
      // the Moon is close enough for parallax
      const e = frame.toEcef(eye.x, eye.y, eye.z);
      const d = [m.position[0] - e[0], m.position[1] - e[1], m.position[2] - e[2]];
      frame.rotateEcef(...d, v);
      moon.dir.set(...v).normalize();
      const phase = moonPhase(date);
      moon.fraction = phase.fraction;
      moon.angle = phase.angleDeg;
      // rows of the EQJ → ECEF matrix, then into the frame
      const col = (i) => { frame.rotateEcef(matrix[0][i], matrix[1][i], matrix[2][i], v); return [...v]; };
      const [cx, cy, cz] = [col(0), col(1), col(2)];
      starMatrix.set(cx[0], cy[0], cz[0], 0, cx[1], cy[1], cz[1], 0, cx[2], cy[2], cz[2], 0, 0, 0, 0, 1);

      up.copy(eye).sub(ctx.view.center).normalize();
      const muSun = up.dot(sun.dir);
      const muMoon = up.dot(moon.dir);
      sun.altitude = (Math.asin(muSun) * 180) / Math.PI;
      moon.altitude = (Math.asin(muMoon) * 180) / Math.PI;
      const h = Math.min(30, Math.max(0, height / 1000));
      const haze = env.haze.value;
      sun.transmittance = transmittanceToSpace(h, muSun, haze);
      moon.transmittance = transmittanceToSpace(h, muMoon, haze);
      const moonE0 = FULL_MOON_KLUX * phase.fraction ** 2.2;

      // the clouds: how much of the sky they close, how much light comes through them
      const cover = env.cloudCover.value;
      const overcast = (1 - (1 - cover.x) * (1 - cover.y * 0.85) * (1 - cover.z * 0.15)) * (1 - spaceBlend);
      const direct = (1 - 0.97 * smooth(0.55, 1, overcast));
      const deck = Math.max(250, env.cloudTop.value - env.cloudBase.value) * 0.55 * mix(...EXTINCTION, env.cloudType.value);
      const passed = 1 / (1 + THIN * (Math.min(cover.x * 1.05, 1) ** 2 * Math.min(deck, 90) + cover.y ** 2 * MID_DEPTH * 1.6 + 3));
      const eClouds = SUN_KLUX * sun.transmittance[1] * Math.max(0, muSun) * passed + skyKlux(sun.altitude) * passed * 0.8;
      const eSun = SUN_KLUX * sun.transmittance[1] * Math.max(0, muSun) * direct;
      const estimate = mix(skyKlux(sun.altitude) * (1 + 0.8 * smooth(0.2, 0.7, overcast)), eClouds, smooth(0.6, 1, overcast));
      state.clear = skyKlux(sun.altitude);
      state.eSky = estimate;
      // what was measured under another sky says little about this one
      const same = measured.at > 0 ? Math.exp(-2 * Math.max(0, Math.abs(Math.log((estimate + 1e-9) / (measured.at + 1e-9))) - 0.2)) : 0;
      gain += (1 + (measured.ratio - 1) * same - gain) * (1 - Math.exp(-dt / 0.7));
      const drawnSky = estimate * mix(1, gain, smooth(-6, -3, sun.altitude) * (1 - spaceBlend));
      // The clouds are drawn brighter than thin ones are, so that they stand out from the blue. As long as the Sun shines, its shadows
      // must not drown in their light: most of what they add does not count.
      const full = estimate * 1.15;
      const eSky = drawnSky > full ? mix(full + (drawnSky - full) * 0.25, drawnSky, smooth(0.45, 0.85, overcast)) : drawnSky;
      const eMoon = moonE0 * moon.transmittance[1] * Math.max(0, muMoon) * direct;
      env.night.value = 1 - smooth(-5, 0.5, sun.altitude - overcast * 2);
      // in the shadow of a cloud the camera opens a little, as a photographer's does
      const wanted = local === null || direct < 0.02 ? 1 : local / direct;
      shade = dt < 1 ? shade + (wanted - shade) * (1 - Math.exp(-dt / 0.9)) : wanted;
      const total = eSun * mix(1, Math.min(shade, 1.6), 0.62) + eSky + eMoon + night + (ctx.lamps?.level ?? 0) * env.night.value;
      // from space the picture is exposed for the daylit side
      // a low Sun lights the sky around it and everything upright far more than the level ground measured here
      const lowSun = smooth(-7, -1, sun.altitude) * (1 - smooth(8, 26, sun.altitude)) * (1 - smooth(0.6, 1, overcast));
      // overcast days look dull, fresh snow needs a shorter exposure, a moonlit night stays deep blue
      const dull = (1 - (0.36 + 0.16 * smooth(0.2, 3, env.rain.value)) * smooth(0.7, 1, overcast) * (1 - env.night.value)) * (1 - 0.3 * smooth(0.004, 0.05, env.snow.value)) * (1 - 0.3 * smooth(0.00001, 0.0001, eMoon) * env.night.value);
      const blueHour = smooth(-0.5, -4, sun.altitude) * smooth(-13, -8, sun.altitude);
      // … and below trees the aperture opens
      const target = Math.log(mix(Math.min(MAX_EXPOSURE, exposureFor(total) * dull * (1 + 1.1 * wooded * (1 - env.night.value)) * (1 - 0.38 * lowSun) * (1 - 0.4 * blueHour * (1 - 0.7 * overcast))), exposureFor(100) * 0.9, spaceBlend)) + ev * Math.LN2;
      adapted = adapted && dt < 1 ? adapted + (target - adapted) * (1 - Math.exp(-dt / 0.7)) : target;
      const exposure = Math.exp(adapted);

      env.exposure.value = exposure;
      const glow = (exposure / Math.PI) * (1 - spaceBlend) * smooth(4, -8, sun.altitude) * (1 + overcast * 1.5);
      // in a town the light that streets, walls and air throw back fills the shadows
      const stray = STRAY * (ctx.lamps?.level ?? 0);
      env.nightSky.value.setRGB(glow * (night * 0.62 + stray * 0.98), glow * (night * 0.78 + stray * 0.82), glow * (night * 1.15 + stray * 0.78));
      env.sunDir.value.copy(sun.dir);
      env.moonDir.value.copy(moon.dir);
      env.sunE0.value = SUN_KLUX * exposure;
      env.moonE0.value = sun.altitude < 2 || spaceBlend > 0 ? moonE0 * exposure : 0;
      const useSun = sun.altitude > -1.2 || eMoon <= 0;
      const [body, e0] = useSun ? [sun, SUN_KLUX] : [moon, moonE0];
      env.lightDir.value.copy(body.dir);
      const t = body.transmittance;
      const k = e0 * direct * exposure;
      const high = smooth(8, 32, body.altitude);
      const hue = SUN_COLOR.map((c, i) => mix(LOW_SUN_COLOR[i], c, high));
      env.lightColor.value.setRGB(t[0] * k * hue[0], t[1] * k * hue[1], t[2] * k * hue[2]);
      // hue of the sky light: blue under a clear sky, grey when overcast, dim at night
      const low = 1 - smooth(-3, 12, sun.altitude);
      const grey = smooth(0.3, 0.95, overcast);
      // clouds throw the towns' light back
      const ek = (eSky + night * (1 + overcast * 2.5)) * exposure;
      env.skyIrradiance.value.setRGB(ek * mix(0.72 + low * 0.1, 0.96, grey), ek * mix(0.98 - low * 0.02, 1, grey), ek * mix(1.5, 1.08, grey));
      return { eSun, eSky, eMoon, total: eSun + eSky + eMoon + night, /** the clouds' mean dimming contained in lightColor */ direct, /** share of the light of the drawn sky that counts */ fill: eSky / Math.max(drawnSky, 1e-12) };
    },
  };
}
