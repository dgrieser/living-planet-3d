/**
 * Views and flights. Every view circles Earth itself: the target stays in the origin, so the planet sits in
 * the middle of the picture and dragging turns the scene rather than swinging it out of frame.
 */
import * as THREE from 'three';
import { layoutMode } from '../../lib/device.js';

/**
 * Camera positions in Earth radii. `real` is the pose for the true scale, where the side and the tail view
 * step back far enough for the orbit of the Moon. A portrait screen is a tall slit: the side view turns a
 * little towards the Sun there, so that both boundaries fit beside the day side of Earth, and at the true
 * scale the axis from the Sun to the tail runs from top to bottom instead of from side to side.
 */
const POSES = Object.freeze({
  side: { drawn: [13, 9, 33], real: [-18, 40, 140], drawnTall: [39, 20, 60], realTall: [-156, 178, 42] },
  polar: { drawn: [-1.9, 2.55, 1], drawnTall: [-2.7, 3.7, 1.4] },
  tail: { drawn: [-60, 5.6, 23], real: [-148, 13, 50], drawnTall: [-72, 7, 10], realTall: [-164, 20, 28] },
  atmosphere: { drawn: [1.35, 1.1, 6.1], drawnTall: [1.9, 1.7, 8.8] },
});
export const VIEW_IDS = Object.freeze(['side', 'polar', 'tail', 'atmosphere']);
export const MAX_DISTANCE = Object.freeze([90, 400]); // drawn, true to scale

const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOut = (x) => 1 - Math.pow(1 - x, 3);

export function createCamera(sim, viewport, { onTaken } = {}) {
  const { camera, controls } = sim;
  const at = new THREE.Spherical();
  let flight = null;
  let view = 'side';
  let real = false;
  let taken = false; // the visitor has moved the camera since the last flight

  function pose(id) {
    const { clientWidth: w, clientHeight: h } = viewport;
    const tall = layoutMode() === 'sheet' || w < h * 0.8;
    const p = POSES[id];
    const point = (real && ((tall && p.realTall) || p.real)) || (tall && p.drawnTall) || p.drawn;
    return new THREE.Spherical().setFromCartesianCoords(...point);
  }

  function place(spherical) {
    camera.position.setFromSpherical(spherical);
    controls.target.set(0, 0, 0);
    camera.lookAt(0, 0, 0);
  }

  /** Around the planet at an even pace: angles and the logarithm of the distance glide, not the position. */
  function fly(to, { duration = 1.2, ease = easeInOut } = {}) {
    taken = false;
    if (sim.reducedMotion || duration <= 0) {
      flight = null;
      place(to);
      controls.update();
      sim.requestRender();
      return;
    }
    const from = new THREE.Spherical().setFromVector3(camera.position);
    const turn = THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI, 2 * Math.PI) - Math.PI;
    flight = { from, to, turn, t: 0, duration, ease };
  }

  const onStart = () => {
    flight = null;
    taken = true;
    onTaken?.();
  };
  controls.addEventListener('start', onStart);

  return {
    get view() {
      return view;
    },
    /** Untouched since the last flight. */
    get free() {
      return !taken;
    },
    show(id, opts) {
      view = id;
      fly(pose(id), opts);
    },
    /** The opening: the camera comes to rest over a few seconds, which shows at once that this is a space. */
    open(id) {
      view = id;
      const to = pose(id);
      const from = to.clone();
      from.theta -= 0.2;
      from.phi -= 0.07;
      from.radius *= 1.16;
      place(sim.reducedMotion ? to : from);
      controls.update();
      if (!sim.reducedMotion) fly(to, { duration: 7, ease: easeOut });
    },
    /** Another scale: an untouched wide view moves to its other pose, one the visitor chose stays. */
    setReal(on, { duration = 1.4 } = {}) {
      real = on;
      controls.maxDistance = MAX_DISTANCE[1]; // until the flight is over
      if (!taken) fly(pose(view), { duration });
      else {
        at.setFromVector3(camera.position);
        if (!on && at.radius > MAX_DISTANCE[0]) {
          at.radius = MAX_DISTANCE[0] * 0.98;
          fly(at.clone(), { duration });
          taken = true;
        }
      }
      if (!flight) controls.maxDistance = MAX_DISTANCE[real ? 1 : 0];
    },
    /** After a rotation of the phone: the same view, composed for the new shape of the picture. */
    recompose() {
      if (!taken) fly(pose(view), { duration: 0 });
    },
    step(dt) {
      if (!flight) return;
      flight.t = Math.min(1, flight.t + dt / flight.duration);
      const k = flight.ease(flight.t);
      const { from, to, turn } = flight;
      at.set(from.radius * Math.pow(to.radius / from.radius, k), from.phi + (to.phi - from.phi) * k, from.theta + turn * k);
      place(at);
      if (flight.t >= 1) {
        flight = null;
        controls.maxDistance = MAX_DISTANCE[real ? 1 : 0];
      }
    },
    dispose() {
      controls.removeEventListener('start', onStart);
    },
  };
}
