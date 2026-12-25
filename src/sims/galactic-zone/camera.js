/**
 * Where the camera of the galaxy stands, and how it gets from one place to the next.
 *
 *  - `overview`    the whole disc from above, the Sun's side towards the viewer
 *  - `sun`         at the Sun: the camera stands in the disc and only turns its head. Zooming changes the
 *                  focal length, dragging takes hold of the sky
 *  - `local`       the Sun's surroundings from outside; the wheel goes from the galaxy down to a few light-years
 *  - `neighbours`  the Milky Way with its two companions, the Magellanic Clouds
 *
 * OrbitControls does all the turning. For the view from the Sun its target sits a hair's breadth in front
 * of the eye – half a light-year – so that turning around it is turning the head, and that distance is
 * read as the focal length.
 *
 * Flights run in cylindrical coordinates about the galactic centre: the camera circles the bulge
 * instead of cutting through it, and it is down in the disc before it arrives.
 */
import * as THREE from 'three';
import { layoutMode } from '../../lib/device.js';
import { TAU } from './model.js';

const DEG = Math.PI / 180;
const FOV = 45;
const SUN_FOV = 75;
const EYE_HEIGHT = 0.07; // kly – the Sun stands about 60 light-years above the plane
const REACH = 0.0005; // kly from the eye to the target in the view from the Sun; ten times less is still far above rounding
const FOV_RANGE = [18, 96];
const MAX_DISTANCE = 900;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap = (a) => a - TAU * Math.round(a / TAU);
const mix = (a, b, k) => a + (b - a) * k;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const easeOut = (x) => 1 - (1 - x) ** 3;

/**
 * @param {{ sim: object, places: object, sun: { position: THREE.Vector3, azimuth: number } }} opts
 *   `sun` is live: the Sun's place in the scene; `places` the positions of the neighbouring galaxies
 */
export function createCameraRig({ sim, places, sun }) {
  const { camera, controls } = sim;
  const eye = new THREE.Vector3();
  const focus = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const goal = { eye: new THREE.Vector3(), focus: new THREE.Vector3(), fov: FOV };
  let mode = 'overview';
  let flight = null;
  let autopilot = true; // a slow drift, until the visitor takes hold of the view
  let azimuth = 0; // of the Sun, when the camera last followed it
  let time = 0;

  /** Distance at which `width` kly fill the free part of the picture from side to side. */
  function fit(width, share) {
    const half = Math.tan((FOV / 2) * DEG) * camera.aspect;
    return width / (2 * half * share);
  }
  const place = (centre, distance, elevation, direction) => goal.eye.set(
    centre.x + distance * Math.cos(elevation * DEG) * Math.cos(direction),
    centre.y + distance * Math.sin(elevation * DEG),
    centre.z + distance * Math.cos(elevation * DEG) * Math.sin(direction),
  );

  /** Fills `goal` with the place a view belongs to right now – the Sun may be moving. */
  function poseOf(id) {
    const portrait = camera.aspect < 0.8;
    const share = layoutMode() === 'float' ? 0.76 : 1;
    goal.fov = FOV;
    if (id === 'sun') {
      goal.eye.copy(sun.position).setY(EYE_HEIGHT);
      const drift = autopilot && !sim.reducedMotion ? 5 * DEG * Math.sin((time / 70) * TAU) : 0;
      const inwards = sun.azimuth + Math.PI + drift;
      const depth = Math.max(8, sun.position.length());
      goal.focus.set(goal.eye.x + depth * Math.cos(inwards), 0, goal.eye.z + depth * Math.sin(inwards));
      goal.fov = SUN_FOV;
    } else if (id === 'local') {
      const drift = autopilot && !sim.reducedMotion ? (portrait ? 5 : 9) * DEG * Math.sin((time / 64) * TAU) : 0;
      goal.focus.copy(sun.position);
      // low over the disc, so that the bulge stands on the horizon
      place(goal.focus, portrait ? 9 : 8, 15, sun.azimuth + (portrait ? 4 : 17) * DEG + drift);
    } else if (id === 'neighbours') {
      goal.focus.addVectors(places.lmc, places.smc).multiplyScalar(portrait ? 0.27 : 0.2);
      // on a tall screen the companions stand below the Milky Way, on a wide one beside it
      if (portrait) place(goal.focus, Math.max(380, fit(150, 1)), 14, -8 * DEG);
      else place(goal.focus, Math.max(280, fit(250, share)), 20, -60 * DEG);
    } else {
      goal.focus.set(0, 0, 0);
      const distance = portrait ? fit(102, 1) : Math.max(104, fit(110, share));
      // from this side the Magellanic Clouds are out of the picture: one would hang in front of a spiral
      // arm like a smear on the lens
      place(goal.focus, distance, portrait ? 50 : 32, -Math.PI / 2 - (portrait ? 60 : 15) * DEG);
    }
    return goal;
  }

  function limits() {
    if (flight) {
      controls.minDistance = 0;
      controls.maxDistance = Infinity;
    } else if (mode === 'sun') {
      controls.minDistance = (REACH * FOV_RANGE[0]) / SUN_FOV;
      controls.maxDistance = (REACH * FOV_RANGE[1]) / SUN_FOV;
    } else {
      controls.minDistance = mode === 'local' ? 0.12 : 1;
      controls.maxDistance = MAX_DISTANCE;
    }
  }

  function setFov(fov) {
    if (Math.abs(camera.fov - fov) < 1e-3) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  /** Stand there. */
  function settle(at) {
    camera.position.copy(at.eye);
    controls.target.copy(at.focus);
    if (mode === 'sun') controls.target.sub(at.eye).setLength(REACH).add(at.eye);
    setFov(at.fov);
  }

  function follow() {
    const turned = wrap(sun.azimuth - azimuth);
    azimuth = sun.azimuth;
    if (mode !== 'sun' && mode !== 'local') return;
    if (autopilot) {
      settle(poseOf(mode));
      return;
    }
    offset.subVectors(camera.position, controls.target);
    if (Math.abs(turned) > 1e-9) offset.applyAxisAngle(THREE.Object3D.DEFAULT_UP, -turned);
    if (mode === 'sun') {
      eye.copy(sun.position).setY(EYE_HEIGHT);
      camera.position.copy(eye);
      controls.target.copy(eye).sub(offset);
    } else {
      controls.target.copy(sun.position);
      camera.position.copy(controls.target).add(offset);
    }
  }

  function fly(dt) {
    flight.t = Math.min(1, flight.t + dt / flight.duration);
    const k = flight.ease(flight.t);
    const to = poseOf(mode);
    const { from } = flight;
    // both ends as seen from the galactic centre; the way round is the shorter one
    const r1 = Math.hypot(to.eye.x, to.eye.z);
    const a1 = r1 > 1e-6 ? Math.atan2(to.eye.z, to.eye.x) : from.azimuth;
    const turn = wrap(a1 - from.azimuth);
    const radius = mix(from.radius, r1, k);
    const angle = from.azimuth + turn * k;
    // height is lost first and gained last: the way leads through the disc, not down onto it
    const steep = to.eye.y < from.eye.y ? 1 - (1 - k) ** 1.7 : k ** 1.7;
    eye.set(radius * Math.cos(angle), mix(from.eye.y, to.eye.y, steep), radius * Math.sin(angle));
    focus.lerpVectors(from.focus, to.focus, k);
    camera.position.copy(eye);
    controls.target.copy(focus);
    setFov(mix(from.fov, to.fov, k));
    if (flight.t >= 1) {
      flight = null;
      limits();
      settle(to);
    }
  }

  function start(duration, ease = easeInOut) {
    // what the eye looks at now: with the target right in front of it, something as far off as the centre
    const reach = Math.max(camera.position.distanceTo(controls.target), Math.max(8, camera.position.length() * 0.9));
    const near = camera.position.distanceTo(controls.target) < 0.01;
    offset.subVectors(controls.target, camera.position);
    if (near) offset.setLength(reach);
    flight = {
      t: 0, duration, ease,
      from: {
        eye: camera.position.clone(), focus: camera.position.clone().add(offset), fov: camera.fov,
        azimuth: Math.atan2(camera.position.z, camera.position.x), radius: Math.hypot(camera.position.x, camera.position.z),
      },
    };
    limits();
  }

  const onStart = () => {
    autopilot = false;
    if (flight && mode !== 'sun') { // a hand on the picture ends the flight where it is
      flight = null;
      limits();
    }
  };
  controls.addEventListener('start', onStart);

  return {
    get mode() {
      return mode;
    },
    get flying() {
      return !!flight;
    },
    /** 1 while the eye is at the Sun, 0 a few hundred light-years away from it. */
    get atSun() {
      const d = Math.hypot(camera.position.x - sun.position.x, camera.position.z - sun.position.z, camera.position.y - EYE_HEIGHT);
      return 1 - clamp((d - 0.06) / 0.3, 0, 1);
    },
    /** Go to a view; `duration` 0 cuts to it. */
    go(id, { duration } = {}) {
      const inOrOut = id === 'sun' || mode === 'sun';
      mode = id;
      autopilot = true;
      azimuth = sun.azimuth;
      const seconds = duration ?? (inOrOut ? 4.2 : 3);
      if (sim.reducedMotion || seconds <= 0) {
        flight = null;
        limits();
        settle(poseOf(id));
        controls.update();
        sim.requestRender();
      } else {
        start(seconds);
      }
    },
    /** The opening: from low over the rim up to the overview. */
    open() {
      const to = poseOf('overview');
      const distance = to.eye.length();
      camera.position.copy(to.eye).setY(to.eye.y * 0.42).applyAxisAngle(THREE.Object3D.DEFAULT_UP, -0.5).setLength(distance * 1.12);
      controls.target.set(0, 0, 0);
      if (sim.reducedMotion) this.go('overview', { duration: 0 });
      else start(5.5, easeOut);
    },
    /** Every animated frame, after the Sun has moved. `sway` false: a paused picture stands still. */
    update(dt, sway = true) {
      if (autopilot && sway) time += dt;
      if (flight) {
        azimuth = sun.azimuth;
        fly(dt);
      } else {
        follow();
      }
    },
    /** Right before drawing: the controls have turned the view, now keep the eye where the Sun is. */
    beforeDraw() {
      const distance = camera.position.distanceTo(controls.target);
      if (mode === 'sun' && !flight) {
        offset.subVectors(camera.position, controls.target);
        eye.copy(sun.position).setY(EYE_HEIGHT);
        camera.position.copy(eye);
        controls.target.copy(eye).sub(offset);
        setFov(clamp((SUN_FOV * distance) / REACH, ...FOV_RANGE));
        controls.rotateSpeed = -camera.fov / 360; // the sky sticks to the finger
      } else {
        controls.rotateSpeed = 1;
      }
      const near = clamp((mode === 'sun' ? 1 : distance) * 0.01, 0.0005, 4);
      if (Math.abs(camera.near / near - 1) > 0.2) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
    },
    dispose() {
      controls.removeEventListener('start', onStart);
    },
  };
}
