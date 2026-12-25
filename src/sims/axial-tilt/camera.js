/**
 * The camera of the axial-tilt simulation: poses that belong to a moving planet or to the resting Sun,
 * and flights between them that work at any scale.
 *
 * A pose lives in one of two frames:
 *   'earth'  offsets from Earth's centre, turning with it around the Sun – the Sun keeps its place on screen
 *   'sun'    positions around the Sun in units of the orbit's radius – the picture stays the same when the
 *            orbit grows to its true size
 * Between two frames of the animation the visitor turns and zooms with OrbitControls; hold() writes down
 * where that has left the camera, follow() puts it back once Earth has moved or the scale has changed.
 *
 * Flights run on the logarithm of the distance to Earth: at true scale the overview is 15,000 times
 * further away than the close-up, and a straight path would spend its whole time in the last per mille.
 */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3();
const { lerp } = THREE.MathUtils;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

const from = new THREE.Vector3();
const to = new THREE.Vector3();
const axis = new THREE.Vector3();

/** Turn the direction of `a` towards `b` by the share `k`, and take the length between them in logarithm. */
function swing(out, a, b, k) {
  const la = Math.max(a.length(), 1e-9);
  const lb = Math.max(b.length(), 1e-9);
  from.copy(a).divideScalar(la);
  to.copy(b).divideScalar(lb);
  const angle = from.angleTo(to);
  axis.crossVectors(from, to);
  if (axis.lengthSq() < 1e-12) axis.copy(Math.abs(from.y) < 0.9 ? UP : new THREE.Vector3(1, 0, 0)); // opposite or equal
  out.copy(from).applyAxisAngle(axis.normalize(), angle * k);
  return out.multiplyScalar(Math.exp(lerp(Math.log(la), Math.log(lb), k)));
}

/**
 * @param {object} sim
 * @param {{ position: THREE.Vector3, angle: () => number, orbit: () => number }} earth
 *   live position, orbit angle (rad) and orbit radius (scene units)
 */
export function createCameraRig(sim, earth) {
  const { camera, controls } = sim;
  const makePose = () => ({ frame: 'earth', position: new THREE.Vector3(), target: new THREE.Vector3(), live: null, sticky: false });
  const held = makePose();
  let ready = false;
  let flight = null;
  const p0 = new THREE.Vector3();
  const t0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const look0 = new THREE.Vector3();
  const look1 = new THREE.Vector3();
  const pivot = new THREE.Vector3();

  function toFrame(pose) {
    pose.position.copy(camera.position);
    pose.target.copy(controls.target);
    if (pose.frame === 'sun') {
      pose.position.divideScalar(earth.orbit());
      pose.target.divideScalar(earth.orbit());
    } else {
      pose.position.sub(earth.position).applyAxisAngle(UP, -earth.angle());
      pose.target.sub(earth.position).applyAxisAngle(UP, -earth.angle());
    }
    return pose;
  }
  function toWorld(pose, position, target) {
    position.copy(pose.position);
    target.copy(pose.target);
    if (pose.frame === 'sun') {
      position.multiplyScalar(earth.orbit());
      target.multiplyScalar(earth.orbit());
    } else {
      position.applyAxisAngle(UP, earth.angle()).add(earth.position);
      target.applyAxisAngle(UP, earth.angle()).add(earth.position);
    }
  }

  function adopt(pose) {
    held.frame = pose.frame;
    held.live = pose.live ?? null;
    held.sticky = pose.sticky ?? false;
  }

  function land() {
    const { pose, onLand } = flight;
    adopt(pose);
    flight = null;
    onLand?.();
  }

  function fly() {
    const { start, pose } = flight;
    pose.live?.(pose);
    toWorld(start, p0, t0);
    toWorld(pose, p1, t1);
    const k = easeInOut(flight.t);
    pivot.copy(start.frame === 'sun' && pose.frame === 'sun' ? ORIGIN : earth.position);
    look0.copy(t0).sub(p0);
    look1.copy(t1).sub(p1);
    swing(camera.position, p0.sub(pivot), p1.sub(pivot), k).add(pivot);
    swing(controls.target, look0, look1, k).add(camera.position);
    camera.lookAt(controls.target);
  }

  return {
    get flying() {
      return !!flight;
    },
    get frame() {
      return flight ? flight.pose.frame : held.frame;
    },
    /** Before Earth moves or the scale changes: remember where the camera is. */
    hold() {
      if (ready && !flight) toFrame(held);
    },
    /** Afterwards: the camera goes along. */
    follow() {
      if (flight) fly();
      else if (ready) {
        held.live?.(held);
        toWorld(held, camera.position, controls.target);
      }
      camera.lookAt(controls.target);
    },
    /**
     * Fly to a pose and stay with it. `live(pose)` corrects one that moves by itself, in every frame – until
     * the visitor turns or zooms, unless the pose is `sticky`.
     * @param {{ frame: 'earth' | 'sun', position: THREE.Vector3, target: THREE.Vector3, live?: (pose: object) => void, sticky?: boolean }} pose
     */
    flyTo(pose, { duration = null, onLand = null } = {}) {
      const start = makePose();
      start.frame = held.frame;
      toFrame(start);
      pose.live?.(pose);
      flight = { start, pose, onLand, t: 0, duration: 1 };
      toWorld(start, p0, t0);
      toWorld(pose, p1, t1);
      const travel = Math.abs(Math.log(p1.distanceTo(earth.position) / Math.max(1e-6, p0.distanceTo(earth.position))));
      flight.duration = duration ?? 0.95 + 0.15 * travel;
      ready = true;
      if (sim.reducedMotion || sim.paused || flight.duration <= 0) {
        flight.t = 1;
        fly();
        land();
        controls.update();
      }
      sim.requestRender();
    },
    step(dt) {
      if (!flight) return;
      flight.t = Math.min(1, flight.t + dt / flight.duration);
      if (flight.t < 1) return;
      fly();
      land();
      toFrame(held);
    },
    /** The visitor takes over: a flight ends where it is, in the frame it was heading for. */
    release() {
      if (flight) {
        adopt(flight.pose);
        flight = null;
        toFrame(held);
      }
      if (!held.sticky) held.live = null;
    },
  };
}
