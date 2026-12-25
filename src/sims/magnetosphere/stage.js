/**
 * Everything that is drawn. `update()` takes the state of the model and eases the picture towards it;
 * `follow()` runs before every drawn frame and does what depends on the camera.
 *
 * A mass ejection reaches things in their real order: the sheath and the boundary give way at once, the
 * plasma sheet lights up half a second later, a pulse runs home along the stretched field lines, and
 * then the aurora breaks out.
 */
import * as THREE from 'three';
import { mixLog } from '../../lib/scale.js';
import { addSky } from '../../lib/sky.js';
import { createAurora } from './aurora.js';
import { createEmissionHistory, SAMPLES } from './escape.js';
import { createGlobe, SUNLIGHT } from './globe.js';
import { contourPoint, createGuides } from './guides.js';
import { createFieldLines } from './lines.js';
import * as P from './physics.js';
import { createPlasma } from './plasma.js';
import { createShape, pauseSquare } from './shape.js';
import { createWind } from './wind.js';

const { clamp, smoothstep } = P;

/** Without a field the ionosphere stops the wind, close above the ground, and flares much less. */
const BARE_NOSE = 1.12;
const BARE_FLARE = 1.4;
const BARE_SHOCK = 1.45;
/** Without a wind there is no boundary. The drawing lets it recede to here, long after it has faded out. */
const FAR_NOSE = 80;
/** log₁₀ of the range of ram pressure that the sliders cover. */
const PRESSURE_DECADES = Math.log10(2500);
export const WIND_RE_PER_S = 4.2; // at 400 km/s, in seconds of scene time
const PLUME_RE = 30; // drawn length of the ion tail
const TAIL_RE = [60, 220]; // where the drawing of the magnetotail ends: shortened, true to scale
export const AIR_STRETCH = 1.6; // height of the atmosphere in the readable drawing

const ease = (value, target, dt, tau) => (dt === null ? target : value + (target - value) * (1 - Math.exp(-dt / tau)));

export function createStage(sim, { small = false } = {}) {
  const { camera } = sim;
  const sunDir = { value: new THREE.Vector3(1, 0, 0) };
  const sunlight = new THREE.Color(SUNLIGHT, SUNLIGHT, SUNLIGHT);

  addSky(sim, { frame: 'ecliptic', brightness: 1.1 });
  const shape = createShape();
  const plasma = createPlasma(sim, shape, { small });
  const { uCut } = plasma.uniforms;
  const globe = createGlobe(sim, sunDir);
  const aurora = createAurora(sim, shape, { small });
  const lines = createFieldLines(sim, shape, { small }); // no guide: Cinema view keeps the field
  const guides = createGuides(sim, shape, { cut: uCut, sunDir, sunlight, equator: globe.earth });

  // The wind around the magnetosphere, a dense beam for the close view of the bare planet, and long
  // faint streaks that fill the wide true-to-scale view.
  const wind = createWind(sim, shape, { cut: uCut, count: small ? 2600 : 5200, start: 46, length: 120, radius: 30, exposure: 1.5, crowd: 0.62 });
  const beam = createWind(sim, shape, { cut: uCut, count: small ? 700 : 1300, segments: 40, start: 13, length: 34, radius: 4.6, exposure: 0.8, crowd: 0.6 });
  const wide = createWind(sim, shape, { cut: uCut, count: small ? 1200 : 2400, segments: 18, start: 130, length: 380, radius: 105, exposure: 7, crowd: 0.55 });
  const streams = [wind, beam, wide];

  const escape = createEmissionHistory();
  plasma.uniforms.uEmission.value = escape.values;
  plasma.uniforms.uPlumeReach.value = PLUME_RE;

  // what the picture shows right now
  const now = { nose: 10.9, flare: 2.26, shock: 14.2, shield: 1, far: 1, storm: 0, sheet: 1, glow: 0, gust: 0, lean: 0, wake: 0 };
  let plumePhase = 0;
  let windTravel = 0;
  let scale = 0;
  let sheathLight = 0;
  let cloudLight = 0;
  let show = { showFieldLines: true, showBoundaries: true, showAurora: true };

  /**
   * dt: seconds since the last call, null = jump to the target
   * view: { model, vis, steam, time, state, cme: { x, opacity, sinceImpact } }
   */
  function update(dt, { model: m, vis, steam, time, state, cme }) {
    const step = dt ?? 0;
    show = state;
    const hasWind = Number.isFinite(m.standoff);
    const presence = smoothstep(0, 0.02, m.pressureRatio); // everything that only exists because of the wind
    const lean = clamp(Math.log10(Math.max(m.pressureRatio, 1e-3)) / PRESSURE_DECADES, 0, 1);
    const air = smoothstep(0, 0.02, vis.atm);
    const shielded = state.fieldOn;

    // --- the boundary: it breathes on a logarithmic scale, and comes down hard when the field goes
    const nose = shielded ? (hasWind ? Math.min(FAR_NOSE, m.standoff) : FAR_NOSE) : BARE_NOSE - 0.06 * lean;
    const switching = Math.abs(now.shield - (shielded ? 1 : 0)) > 0.02;
    const tau = switching ? 0.36 : 0.18;
    now.nose = Math.exp(ease(Math.log(now.nose), Math.log(nose), dt, tau));
    now.flare = Math.exp(ease(Math.log(now.flare), Math.log(shielded ? 4 ** m.alpha : BARE_FLARE), dt, tau));
    now.shock = Math.exp(ease(Math.log(now.shock), Math.log(shielded ? nose * P.BOW_SHOCK_FACTOR : BARE_SHOCK * nose / BARE_NOSE), dt, tau));
    now.shield = ease(now.shield, shielded ? 1 : 0, dt, 0.3);
    now.far = ease(now.far, shielded ? 1 - smoothstep(18, 45, hasWind ? m.standoff : FAR_NOSE) : 1, dt, 0.3);
    now.gust = ease(now.gust, presence, dt, 0.4);
    now.lean = ease(now.lean, lean, dt, 0.3);
    now.storm = ease(now.storm, smoothstep(2.4, 7.5, m.kp), dt, 0.9);
    now.glow = ease(now.glow, m.auroraIntensity, dt, m.auroraIntensity > now.glow ? 0.55 : 1.2);
    now.sheet = ease(now.sheet, 0.6 + 1.2 * smoothstep(0, 6, m.kp), dt, 0.5);
    shape.uR0.value = now.nose;
    shape.uC.value = now.nose * now.flare;
    shape.uBs.value = now.shock;
    shape.uShield.value = now.shield;
    shape.uTime.value = time;
    windTravel += step * WIND_RE_PER_S * (m.speed / P.WIND_NOMINAL.speed);
    shape.uFlow.value = windTravel;

    // --- plasma
    const pu = plasma.uniforms;
    const bare = 1 - now.shield;
    const load = Math.sqrt(Math.max(0, m.density) / P.WIND_NOMINAL.density);
    // a bare planet's shock is small and faint, and there is none once the wind hits the ground
    const sheath = 0.014 * Math.min(5, load * (0.6 + 0.4 * m.speed / P.WIND_NOMINAL.speed)) * now.gust * now.far;
    sheathLight = sheath * (now.shield + bare * 3 * air) * (show.showBoundaries ? 1 : 0);
    pu.uSheet.value = now.sheet * now.gust * now.far * (1 - 0.55 * scale); // a longer tail is looked through further
    pu.uCmeX.value = cme.x;
    cloudLight = 0.04 * cme.opacity;
    pu.uLean.value = now.lean;

    // --- escaping air: what still feeds the plume is the air or, once that is gone, the ice
    const sublimation = 1 - smoothstep(0, P.TRIPLE_POINT_FRACTION, vis.atm);
    const supply = vis.atm + sublimation * 0.08 * m.world.water + 0.8 * steam;
    const emission = shielded ? 0 : (0.35 + 0.65 * lean) * supply * presence;
    plumePhase += (step * WIND_RE_PER_S * 1.1 * (m.speed / P.WIND_NOMINAL.speed)) / PLUME_RE;
    escape.advance(plumePhase, emission, dt === null || (shielded && now.shield > 0.98));
    pu.uEmissionShift.value = plumePhase * SAMPLES - Math.floor(plumePhase * SAMPLES);
    let trail = 0;
    for (const value of escape.values) trail = Math.max(trail, value);
    pu.uPlume.value = trail * bare;

    // --- streaks
    const exposure = Math.pow(Math.max(0.05, m.speed / P.WIND_NOMINAL.speed), 0.7);
    const gain = Math.min(1, 0.2 + 0.11 * Math.sqrt(m.density)) * now.gust;
    const ground = !shielded && vis.atm < 0.02 ? 1 : 0;
    for (const { uniforms: u } of streams) {
      u.uCmeX.value = cme.opacity > 0 ? cme.x : 1e4;
      u.uCloud.value = cme.opacity * 1.1;
      u.uGround.value = ground;
    }
    wind.uniforms.uExposure.value = 1.5 * exposure;
    beam.uniforms.uExposure.value = 0.8 * exposure;
    wide.uniforms.uExposure.value = 7 * exposure;
    wind.uniforms.uGain.value = gain;
    beam.uniforms.uGain.value = gain * bare * 0.8;
    wide.uniforms.uGain.value = gain * scale;

    // --- field lines
    const lu = lines.uniforms;
    lu.uAlpha.value = m.alpha;
    lu.uCalm.value = 1 - now.far;
    const since = cme.sinceImpact;
    lu.uPulse.value = since > 0.4 && since < 2.4 ? 34 - (since - 0.4) * 17 : -100;
    lines.mesh.visible = show.showFieldLines && now.shield > 0.02;

    // --- aurora
    const au = aurora.uniforms;
    aurora.group.visible = show.showAurora && now.glow * now.shield * air > 0.004;
    au.uEquatorward.value = (90 - m.aurora.equatorwardLatDeg) * THREE.MathUtils.DEG2RAD;
    au.uHalfWidth.value = m.aurora.halfWidth;
    au.uStorm.value = now.storm;
    au.uGain.value = (0.16 + 2.3 * now.glow) * smoothstep(0, 0.05, now.glow) * now.shield * air;

    // --- hairlines along the boundaries, and the orbit that a storm lays bare
    const edges = show.showBoundaries ? now.far * now.shield ** 2 : 0;
    guides.pause.material.uniforms.uGain.value = 0.2 * edges;
    guides.shock.material.uniforms.uGain.value = 0.16 * edges;
    guides.pause.visible = guides.shock.visible = edges > 0.01;

    globe.update(vis, steam, 1 + (AIR_STRETCH - 1) * (1 - scale), time);
    globe.spin.rotation.y += step * 0.05;
  }

  const offRender = sim.onRender(follow);
  function follow() {
    const distance = Math.max(0.01, camera.position.length());
    // the Moon can come much closer to the camera than Earth
    const moon = scale > 0 ? camera.position.distanceTo(guides.moonPosition) : Infinity;
    const near = clamp(Math.min(distance - 1, moon - 0.3) * 0.02, 0.004, 1);
    if (Math.abs(camera.near - near) / near > 0.2) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
    // from close by one looks through the belts at Earth, so they step back
    plasma.uniforms.uInner.value = now.shield ** 2 * mixLog(0.06, 1, smoothstep(4, 26, distance));
    // seen along the axis the whole depth of the shocked wind and of the cloud adds up: thin them out
    const across = smoothstep(0.12, 0.72, Math.hypot(camera.position.y, camera.position.z) / distance);
    plasma.uniforms.uSheath.value = sheathLight * (0.42 + 0.58 * across);
    plasma.uniforms.uCme.value = cloudLight * (0.12 + 0.88 * across);
    lines.uniforms.uGain.value = (small ? 0.14 : 0.17) * now.shield ** 3 * mixLog(0.6, 1, smoothstep(5, 24, distance));
    guides.follow(camera, shape.uTime.value, distance, scale);
    wind.uniforms.uFar.value = 95;
    wind.uniforms.uNear.value = Math.min(1.5, distance * 0.05);
    beam.uniforms.uFar.value = 14;
    beam.uniforms.uNear.value = Math.min(0.6, distance * 0.05);
    wide.uniforms.uNear.value = 40;
    wide.uniforms.uFar.value = 700;
    plasma.render();
    aurora.render();
  }

  const side = (target, x, rho) => target.set(x, uCut.value.y * rho, -uCut.value.x * rho);

  return {
    shape, plasma, globe, aurora, lines, guides, streams, now,
    update, follow,
    /** A point on the drawn outline of a boundary; t: −1 … 1 from one end over the nose to the other. */
    boundaryPoint: (target, isShock, t) => contourPoint(target, shape, uCut.value, camera.position, isShock, t),
    /** In the lobe above the plasma sheet. */
    tailPoint(target) {
      const x = -mixLog(16, 70, scale);
      return side(target, x, 0.52 * Math.sqrt(pauseSquare(shape, x)));
    },
    /** The guides that Cinema view hides. */
    helpers: [guides.pause, guides.shock, guides.geostationary, guides.gps, guides.iss, guides.moonPath],
    /** k: 0 = readable drawing … 1 = true to scale */
    setScale(k) {
      scale = k;
      shape.uTail.value = mixLog(TAIL_RE[0], TAIL_RE[1], k);
      guides.setScale(k);
    },
    get scale() {
      return scale;
    },
    /** Back to the first second. */
    rewind() {
      plumePhase = 0;
      windTravel = 0;
      globe.spin.rotation.y = 0;
    },
    dispose() {
      offRender();
      plasma.dispose();
      aurora.dispose();
      shape.uNoise.value.dispose();
    },
  };
}
