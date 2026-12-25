/**
 * Jupiter's four big moons at their real places (Lieske's theory in astronomy-engine), with their shadows
 * on the clouds and their eclipses. They belong to Jupiter's own scale: whatever size Jupiter is drawn in,
 * distances and sizes of the moons keep their true proportion to it.
 *
 * Code and maps are only fetched when somebody comes close to Jupiter for the first time.
 */
import * as THREE from 'three';
import { J2000_JD, AU_KM } from './kepler.js';
import { equatorialToScene } from './orientation.js';
import { JUPITER_MOONS } from './planets.js';

const SUN_HALF_ANGLE = 0.00089; // of the Sun seen from Jupiter, in radians – how fast a shadow blurs
const smoothstep = THREE.MathUtils.smoothstep;

export function createJupiterMoons(sim, { globes, labels, jupiter, labelKey }) {
  const kmPerRadius = jupiter.def.equatorKm;
  const shadows = jupiter.globe.uniforms.uMoons.value;
  let theory = null;
  let wanted = false;
  let moons = [];
  const toSun = new THREE.Vector3();
  const inverse = new THREE.Quaternion();
  const turned = new THREE.Vector3();
  const across = new THREE.Vector3();

  let lesson = null;
  /** Fetches the theory of their motion, without the maps. */
  const learn = () => (lesson ??= import('astronomy-engine').then(({ JupiterMoons }) => {
    theory = JupiterMoons;
  }, (err) => console.warn('[solar-orbit] the moons of Jupiter are not available', err)));

  /** Place of a moon seen from Jupiter, in Jupiter's radii along the axes of the scene. */
  const offsetOf = ({ x, y, z }, target) => target.set(...equatorialToScene([x, y, z])).multiplyScalar(AU_KM / kmPerRadius);

  async function load() {
    wanted = true;
    await learn();
    if (!theory) return;
    if (!labels.el.isConnected) return; // the visitor has left
    moons = JUPITER_MOONS.map((def) => {
      const globe = globes.create(def);
      sim.scene.add(globe.group);
      const moon = { def, globe, offset: new THREE.Vector3(), position: new THREE.Vector3(), radius: 0, px: 0 };
      moon.gain = globe.uniforms.uGain.value.clone();
      moon.label = labels.add({
        textKey: labelKey(def.id), body: { position: moon.position, radius: () => moon.radius },
        ring: { size: 14, minPixels: 2.4, dot: false }, anchor: ['bottom', 'top', 'right'], color: 0xd8d2c6, muted: true, priority: -1,
      });
      return moon;
    });
    sim.requestRender();
  }

  return {
    learn,
    /** Where the moons stand at a date, see offsetOf(); empty as long as the theory is on its way. */
    offsets(jd) {
      if (!theory) return [];
      const places = theory(jd - J2000_JD);
      return JUPITER_MOONS.map(({ id }) => offsetOf(places[id], new THREE.Vector3()));
    },
    /** Distance from the eye to the nearest surface of a moon that is drawn. */
    gap(eye) {
      return moons.reduce((least, moon) => (moon.globe.group.visible ? Math.min(least, eye.distanceTo(moon.position) - moon.radius) : least), Infinity);
    },
    /**
     * @param {{ jd: number, eye: THREE.Vector3, pixel: number, presence: number }} view
     *   `pixel`: size of a CSS pixel at distance 1 · `presence`: 0 … 1, how much of the system is on stage
     */
    update({ jd, eye, pixel, presence }) {
      if (presence > 0 && !wanted) load();
      if (!moons.length) return;
      const places = presence > 0 ? theory(jd - J2000_JD) : null;
      toSun.copy(jupiter.position).negate().normalize();
      inverse.copy(jupiter.globe.mesh.quaternion).invert();
      moons.forEach((moon, i) => {
        const { def, globe, offset, position } = moon;
        if (!places) {
          globe.group.visible = moon.label.visible = false;
          shadows[i].w = 0;
          return;
        }
        offsetOf(places[def.id], offset);
        const size = def.equatorKm / kmPerRadius;
        position.copy(offset).multiplyScalar(jupiter.radius).add(jupiter.position);
        moon.radius = jupiter.radius * size * presence;
        const scale = pixel * eye.distanceTo(position);
        moon.px = moon.radius / scale;
        globe.group.visible = moon.px > 0.25;
        globe.place(position, Math.max(moon.radius, 1e-9), jd, 0, eye, moon.px);

        // behind Jupiter it is in the dark
        const along = offset.dot(toSun);
        const miss = across.copy(offset).addScaledVector(toSun, -along).length();
        const light = along > 0 ? 1 : smoothstep(miss, 1 - size + along * SUN_HALF_ANGLE, 1 + size - along * SUN_HALF_ANGLE);
        globe.uniforms.uGain.value.copy(moon.gain).multiplyScalar(light);

        turned.copy(offset).applyQuaternion(inverse);
        shadows[i].set(turned.x, turned.y, turned.z, presence > 0.5 ? size : 0);
        const apart = (offset.length() * jupiter.radius) / scale;
        moon.label.visible = presence > 0.5 && moon.px < 40 && apart > 34;
        moon.label.opacity = 0.35 + 0.65 * light;
      });
    },
  };
}
