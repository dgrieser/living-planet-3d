/**
 * The camera of the Moon & tides simulation.
 *
 * A *pose* says where the camera stands: { target, azimuth, elevation, distance, fov }, angles in radians
 * around +y. While nobody has touched the picture the camera follows the pose of the chosen view frame by
 * frame – the Moon may travel, change its distance or switch to true scale and stays framed. As soon as the
 * visitor turns or zooms or has moved the Moon, the camera is theirs: it only keeps travelling round with
 * the Moon, and when they zoom in, the point it turns around glides from the empty middle of the picture to
 * a body.
 */
import * as THREE from 'three';

const TWEEN = 1.1; // seconds of a flight between two views
const RETREAT = 0.7; // seconds of a step back
const RAD = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const lerp = (a, b, x) => a + (b - a) * x;
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));

export const createPose = () => ({ target: new THREE.Vector3(), azimuth: 0, elevation: 0, distance: 10, fov: 32, along: 0, anchor: 0 });

/**
 * Distance and aim that put two spheres on the x axis (A at 0, B at `gap`) as large as possible into a
 * picture, centred. The camera looks from (azimuth, elevation), azimuth 0 = from B's side.
 * @param {{ azimuth: number, elevation: number, fov: number, gap: number, a: number, b: number,
 *           height: number, halfWidth: number, halfHeight: number }} view
 *   a, b radii; height of the canvas in CSS pixels, halfWidth × halfHeight the room around its centre
 * @returns {{ distance: number, along: number }}  along = place of the target between A (0) and B (1)
 */
export function fitPair({ azimuth, elevation, fov, gap, a, b, height, halfWidth, halfHeight }) {
  const focal = height / 2 / Math.tan((fov * RAD) / 2);
  const ce = Math.cos(elevation);
  const dir = [ce * Math.cos(azimuth), Math.sin(elevation), ce * Math.sin(azimuth)];
  // camera axes for a look from `dir` towards the target
  const right = [-Math.sin(azimuth), 0, Math.cos(azimuth)].map((v) => -v);
  const upX = -dir[1] * Math.cos(azimuth);
  /** Edges of a sphere on the axis, in tangents of the angle from the picture's centre. */
  const edges = (x, radius, distance, along) => {
    const dx = x - along * gap - distance * dir[0];
    const dy = -distance * dir[1];
    const dz = -distance * dir[2];
    const depth = -(dx * dir[0] + dy * dir[1] + dz * dir[2]);
    const px = dx * right[0] + dz * right[2];
    const py = dx * upX + dy * ce + dz * -dir[1] * Math.sin(azimuth);
    const span = (p) => {
      const mid = Math.atan2(p, depth);
      const half = Math.asin(Math.min(0.999, radius / Math.max(1e-6, Math.hypot(p, depth))));
      return [Math.tan(mid - half), Math.tan(mid + half)];
    };
    return depth > radius * 1.02 ? [span(px), span(py)] : null;
  };
  const box = (distance, along) => {
    const one = edges(0, a, distance, along);
    const two = edges(gap, b, distance, along);
    if (!one || !two) return null;
    return [0, 1].map((i) => [Math.min(one[i][0], two[i][0]), Math.max(one[i][1], two[i][1])]);
  };
  const upright = Math.abs(upX) > Math.abs(right[0]); // is the pair stacked rather than side by side?
  const axis = upright ? 1 : 0;
  const forward = (upright ? upX : right[0]) > 0 ? 1 : -1; // moving the aim to B moves the picture the other way
  const centred = (distance) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      const found = box(distance, mid);
      if (!found) return null;
      if ((found[axis][0] + found[axis][1]) * forward > 0) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  let lo = Math.log(1.4 * a);
  let hi = Math.log(gap * 40);
  let along = 0.5;
  for (let i = 0; i < 26; i++) {
    const mid = (lo + hi) / 2;
    const distance = Math.exp(mid);
    const f = centred(distance);
    const found = f === null ? null : box(distance, f);
    const fits = found
      && Math.max(-found[0][0], found[0][1]) * focal <= halfWidth
      && Math.max(-found[1][0], found[1][1]) * focal <= halfHeight;
    if (fits) {
      hi = mid;
      along = f;
    } else lo = mid;
  }
  return { distance: Math.exp(hi), along };
}

/**
 * @param sim   from createScene()
 * @param opts
 *   poseOf(out)      writes the pose of the current view for this moment, and in out.along / out.anchor where
 *                    on the Earth–Moon line (0 … 1) it aims, and which end of it a visitor zooms in to
 *   line(f, out)     the point at f on that line, now
 *   onIdle()         a flight has ended or was interrupted
 */
export function createRig(sim, { poseOf, line, onIdle }) {
  const { camera, controls } = sim;
  const wanted = createPose();
  const from = createPose();
  const between = createPose();
  const placed = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const free = { along: 0, anchor: 0, distance: 1, rest: new THREE.Vector3() };
  let attached = true;
  let held = false;
  let retreat = null; // { t, done, total }: a free camera stepping back, in logarithms of its distance
  let flight = null; // { t, seconds } on its own clock, { progress } on somebody else's

  function apply(pose) {
    const flat = Math.cos(pose.elevation) * pose.distance;
    camera.position.set(flat * Math.cos(pose.azimuth), Math.sin(pose.elevation) * pose.distance, flat * Math.sin(pose.azimuth)).add(pose.target);
    controls.target.copy(pose.target);
    camera.lookAt(controls.target);
    if (Math.abs(camera.fov - pose.fov) > 1e-4) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    placed.copy(camera.position);
  }

  function capture(out) {
    offset.copy(camera.position).sub(controls.target);
    out.distance = offset.length();
    out.azimuth = Math.atan2(offset.z, offset.x);
    out.elevation = Math.asin(THREE.MathUtils.clamp(offset.y / out.distance, -1, 1));
    out.target.copy(controls.target);
    out.fov = camera.fov;
  }

  function blend(p) {
    const distance = Math.exp(lerp(Math.log(from.distance), Math.log(wanted.distance), p));
    // the aim moves in step with the zoom: from far away a long way is a short one on the screen
    const zooming = Math.abs(Math.log(from.distance / wanted.distance)) > 0.25;
    between.target.copy(from.target).lerp(wanted.target, zooming ? (from.distance - distance) / (from.distance - wanted.distance) : p);
    between.azimuth = from.azimuth + wrap(wanted.azimuth - from.azimuth) * p;
    between.elevation = lerp(from.elevation, wanted.elevation, p);
    between.distance = distance;
    between.fov = lerp(from.fov, wanted.fov, p);
    apply(between);
  }

  /** True once the visitor (or the scene's double tap) has moved the camera away from where it was put. */
  function released() {
    if (!attached) return true;
    const moved = placed.distanceTo(camera.position);
    if (moved < 2e-5 * placed.distanceTo(controls.target)) return false;
    attached = false;
    free.anchor = wanted.anchor;
    free.along = wanted.along;
    settle();
    if (flight) {
      flight = null;
      onIdle?.();
    }
    return true;
  }

  /** Take the present aim as the one a free camera keeps. */
  function settle() {
    free.distance = camera.position.distanceTo(controls.target);
    free.rest.copy(controls.target).sub(line(free.along, aim)); // not zero when a flight or a drag has ended there
  }

  function stepBack(dt) {
    retreat.t = sim.reducedMotion ? 1 : Math.min(1, retreat.t + dt / RETREAT);
    const done = retreat.total * ease(retreat.t);
    offset.copy(camera.position).sub(controls.target).multiplyScalar(Math.exp(done - retreat.done));
    camera.position.copy(controls.target).add(offset);
    retreat.done = done;
    if (retreat.t >= 1) retreat = null;
  }

  /** Aim a free camera: at the place it was released at, or at a body once the visitor has zoomed in to it. */
  function steer() {
    const distance = camera.position.distanceTo(controls.target);
    const near = 0.35 * free.distance;
    const far = smooth(Math.log(distance / near) / Math.log(free.distance / near));
    line(lerp(free.anchor, free.along, far), aim).addScaledVector(free.rest, far);
    camera.position.add(offset.copy(aim).sub(controls.target));
    controls.target.copy(aim);
  }

  /** Take the last bit of swing out of the controls: it would look like the visitor's hand on a flight. */
  function calm() {
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    placed.copy(camera.position);
  }

  return {
    get attached() {
      return attached;
    },
    get busy() {
      return !!flight || !!retreat;
    },
    /** Keep the camera where it is while something in the picture is being dragged. */
    hold(on) {
      held = on;
    },
    /** The visitor has composed the picture by moving something in it: the camera stays where it is, theirs from now on. */
    keep() {
      attached = false;
      free.anchor = wanted.anchor;
      free.along = wanted.along;
      settle();
    },
    /** Move a free camera away from what it looks at, by this factor. */
    retreat(factor) {
      retreat = { t: 0, done: 0, total: Math.log(factor) };
      sim.requestRender();
    },
    /** Fly to the current view. */
    go({ animate = true, seconds = TWEEN } = {}) {
      attached = true;
      retreat = null;
      calm();
      if (!animate || sim.reducedMotion) {
        flight = null;
        poseOf(wanted);
        apply(wanted);
        sim.requestRender();
      } else {
        capture(from);
        flight = { t: 0, seconds };
      }
    },
    /** Let another clock bring a free camera back to the current view: `progress()` runs 0 … 1, eased. */
    ride(progress) {
      if (attached && !flight) return; // follows its pose anyway
      attached = true;
      retreat = null;
      calm();
      capture(from);
      flight = { progress };
    },
    /**
     * Once per drawn frame, after the world has moved and the controls have read the visitor's hand.
     * @param {number} dt
     * @param {number} turn  radians a camera of the visitor's own travels round Earth with the Moon
     */
    update(dt, turn) {
      if (released()) {
        camera.position.applyAxisAngle(UP, turn);
        controls.target.applyAxisAngle(UP, turn);
        free.rest.applyAxisAngle(UP, turn);
        if (retreat) stepBack(dt);
        if (!held) steer();
        return;
      }
      if (held) return;
      poseOf(wanted);
      if (!flight) {
        apply(wanted);
        return;
      }
      let p;
      if (flight.progress) p = flight.progress();
      else {
        flight.t = Math.min(1, flight.t + dt / flight.seconds);
        p = ease(flight.t);
      }
      if (p < 1) blend(p);
      else {
        flight = null;
        apply(wanted);
        onIdle?.();
      }
    },
  };
}
