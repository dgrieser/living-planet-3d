/**
 * Where the camera stands in each view, and how it gets from one to the next.
 *
 * A view is a pose: a target, the direction from the target to the camera, their distance and a field
 * of view. Poses are worked out from the bodies as they are drawn, so they hold at any orbit, for any
 * star and at true scale, where the planet is 23,000 times smaller than its orbit.
 */
import * as THREE from 'three';

const { clamp, degToRad, lerp, radToDeg, smoothstep } = THREE.MathUtils;
const UP = THREE.Object3D.DEFAULT_UP;
const FOV = Object.freeze({ night: 58, system: 42, star: 34 });

const outward = new THREE.Vector3();
const across = new THREE.Vector3();
const point = new THREE.Vector3();
const side = new THREE.Vector3();
const above = new THREE.Vector3();

const smooth = (x) => x * x * x * (x * (x * 6 - 15) + 10);

/**
 * @param {{ camera: THREE.PerspectiveCamera, free: () => number, bodies: {
 *   planet: THREE.Vector3, planetRadius: () => number, starRadius: () => number, reach: () => number, unit: number } }} opts
 *   free     share of the canvas width that no panel covers
 *   reach    radius of what the system view has to show, scene units
 *   unit     scene units per astronomical unit
 */
export function createViews({ camera, free, bodies }) {
  const { planet } = bodies;

  /** Unit vectors at the planet: away from the star, and the way the orbit runs. */
  function frame() {
    outward.copy(planet).setY(0).normalize();
    across.set(outward.z, 0, -outward.x);
  }

  /** Half-angles of the free part of the picture. */
  function room(fov) {
    const v = Math.tan(degToRad(fov / 2));
    return { v, h: v * camera.aspect * free() };
  }

  /**
   * Star and planet in one picture, both with their bright side towards us: a telescope far beyond the
   * star, on the line on to the planet, brings the two together. Any place beside the planet would
   * either lose the star or look at the night side, as the two are sixty planet radii apart.
   * In landscape the star stands on the left, in portrait above, in between in the upper left corner.
   * @param {(wide: number, ratio: number) => { size: number[], at: number[], limb: number[] }} compose
   *   In halves of the picture's height, each for landscape and for portrait: radius of the planet, and where its
   *   centre and the edge of the star stand, across in landscape and upright in portrait. wide: half the free
   *   width, ratio: how much larger than the planet the star appears.
   */
  function pastStar(compose) {
    frame();
    const { v, h } = room(FOV.system);
    const wide = h / v;
    const tall = smoothstep(v / h, 0.85, 1.25);
    const orbit = planet.length();
    const rs = bodies.starRadius(), rp = bodies.planetRadius();
    const back = orbit * 3; // of the camera behind the star
    const ratio = (rs / rp) * (4 / 3);
    const { size, at, limb } = compose(wide, ratio);
    const half = rs / (ratio * lerp(...size, tall)); // half the height of the picture where the star stands, scene units
    // From star to planet across the picture. The way between them turns from landscape to portrait at full
    // length, or the planet would slip behind the star. A planet close to its star cannot get farther away
    // than its orbit.
    const apart = rs / half + lerp(at[0] - limb[0], limb[1] - at[1], tall);
    const slant = lerp(-Math.asin(Math.min(1, 0.14 / apart)), -Math.PI / 2, tall);
    let dx = apart * Math.cos(slant);
    let dy = apart * Math.sin(slant);
    let deep = orbit;
    let turn = 0, rise = 0;
    for (let i = 0; i < 4; i++) {
      const scale = (half * (back + deep)) / back;
      const most = (0.93 * orbit) / (Math.hypot(dx, dy) * scale);
      if (most < 1) {
        dx *= most;
        dy *= most;
      }
      rise = Math.asin(clamp((dy * scale) / orbit, -1, 1));
      turn = Math.asin(clamp((dx * scale) / (orbit * Math.cos(rise)), -1, 1));
      deep = orbit * Math.cos(rise) * Math.cos(turn);
    }
    const dir = outward.clone().negate().applyAxisAngle(UP, turn);
    dir.multiplyScalar(Math.cos(rise)).addScaledVector(UP, Math.sin(rise));
    const position = dir.clone().multiplyScalar(back);
    side.copy(UP).cross(dir).normalize();
    above.copy(dir).cross(side);
    const scale = (half * (back + deep)) / back;
    const target = planet.clone().addScaledVector(side, -lerp(at[0], 0, tall) * scale).addScaledVector(above, -lerp(-0.08, at[1], tall) * scale);
    dir.copy(position).sub(target);
    const distance = dir.length();
    return { target, dir: dir.divideScalar(distance), distance, fov: 2 * radToDeg(Math.atan(half / back)) };
  }

  /** The planet large with its whole day side, as the star sees it; the edge of the star glows at the side of the picture. */
  const planetView = () => pastStar((wide, ratio) => {
    const give = Math.min(1, (6 / ratio) ** 0.35); // a little less beside a giant
    return { size: [Math.min(0.62, 0.5 * wide) * give, 0.72 * wide * give], at: [0.3 * wide, -0.3], limb: [-0.66 * wide, 0.5] };
  });

  /** Star and planet as equals. */
  const pairView = () => pastStar((wide, ratio) => {
    // farther out the planet also stands farther from the star
    const out = clamp(Math.log(planet.length() / bodies.unit) / 1.6, -1, 1);
    // The planet keeps its size until its star is several times larger; then the two share the difference,
    // up to a wall of light with a dot beside it at true scale.
    const give = Math.min(1, (4.4 / ratio) ** 0.8);
    return {
      size: [0.33 * give, 0.44 * wide * give],
      at: [(0.47 + 0.09 * out) * wide, -0.33 - 0.07 * out],
      limb: [-0.17 * wide, 0.36],
    };
  });

  /** The way the camera has to look so that something in this direction appears at (x, y) in the picture, horizon level. */
  function lookSo(direction, x, y, v) {
    const pitch = Math.asin(clamp(direction.y * Math.hypot(1, x * v, y * v) / Math.hypot(1, y * v), -1, 1)) - Math.atan(y * v);
    const forward = Math.cos(pitch) - y * v * Math.sin(pitch);
    const yaw = Math.atan2(direction.x, -direction.z) - Math.atan2(x * v, forward);
    return new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
  }

  /** The planet's night side with its lights and a crescent of day, the star blazing beside (or, in portrait, above) it. */
  function nightView() {
    frame();
    const { v, h } = room(FOV.night);
    const wide = h / v;
    const tall = smoothstep(v / h, 0.85, 1.25);
    const distance = bodies.planetRadius() / Math.sin(Math.atan(v * lerp(0.52, 0.74 * wide, tall)));
    const [sx, sy, px, py] = [[-0.65 * wide, 0.05], [0.44, 0.62], [0.36 * wide, 0.04], [-0.12, -0.36]].map(([a, b]) => lerp(a, b, tall));
    const position = new THREE.Vector3(), toPlanet = new THREE.Vector3(), look = new THREE.Vector3();
    /** Where the star lands if the camera stands at this turn and rise around the planet, which stays in its place. */
    const starAt = (turn, rise) => {
      look.copy(outward).applyAxisAngle(UP, turn).multiplyScalar(Math.cos(rise)).addScaledVector(UP, Math.sin(rise));
      position.copy(planet).addScaledVector(look, distance);
      const clearance = bodies.starRadius() * 1.6; // a swollen star close by must not swallow the camera
      if (position.length() < clearance) position.setLength(clearance);
      toPlanet.copy(planet).sub(position).normalize();
      look.copy(lookSo(toPlanet, px, py, v));
      side.copy(look).cross(UP).normalize();
      above.copy(side).cross(look);
      const depth = Math.max(-position.dot(look), 1e-3 * position.length());
      return [-position.dot(side) / depth / v - sx, -position.dot(above) / depth / v - sy];
    };
    let turn = -lerp(0.8, 0.1, tall), rise = lerp(0.1, -0.8, tall);
    for (let i = 0; i < 6; i++) {
      const [x, y] = starAt(turn, rise);
      if (Math.abs(x) + Math.abs(y) < 1e-4) break;
      const [xt, yt] = starAt(turn + 1e-3, rise);
      const [xr, yr] = starAt(turn, rise + 1e-3);
      const a = (xt - x) * 1e3, b = (xr - x) * 1e3, c = (yt - y) * 1e3, d = (yr - y) * 1e3;
      const det = a * d - b * c;
      if (Math.abs(det) < 1e-6) break;
      turn += clamp((b * y - d * x) / det, -0.4, 0.4);
      rise = clamp(rise + clamp((c * x - a * y) / det, -0.4, 0.4), -1.4, 1.4);
    }
    starAt(turn, rise);
    const depth = position.distanceTo(planet);
    return { target: position.clone().addScaledVector(look, depth), dir: look.clone().negate(), distance: depth, fov: FOV.night };
  }

  /** Distance from which a ring of radius r around the star just fits the free part of the picture. */
  function fitDistance(r, dir, fov) {
    const { v, h } = room(fov);
    side.copy(dir).cross(UP).normalize();
    above.copy(side).cross(dir).normalize();
    let distance = r * 3;
    for (let i = 0; i < 8; i++) {
      let over = 0;
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * Math.PI * 2;
        point.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        const depth = Math.max(distance - point.dot(dir), distance * 0.05);
        over = Math.max(over, Math.abs(point.dot(side)) / depth / h, Math.abs(point.dot(above)) / depth / v);
      }
      distance *= lerp(1, over, 0.85);
    }
    return distance;
  }

  /**
   * Star, orbit and zone from above; steeper in portrait, so the ellipse fills the height.
   * @param {number} [r]  radius to show, scene units
   * @param {{ dir?: THREE.Vector3, share?: number }} [opts]  a direction to keep, and how much of the picture to fill
   */
  function systemView(r = bodies.reach(), { dir, share = 0.9 } = {}) {
    if (!dir) {
      frame();
      const { v, h } = room(FOV.system);
      const steep = degToRad(lerp(27, 58, smoothstep(v / h, 0.55, 1.5)));
      // the planet stands beyond the star, off to the right, so that its lit face is turned to us
      dir = outward.clone().applyAxisAngle(UP, degToRad(-122));
      dir.multiplyScalar(Math.cos(steep)).addScaledVector(UP, Math.sin(steep)).normalize();
    }
    return { target: new THREE.Vector3(), dir, distance: Math.max(fitDistance(r, dir, FOV.system) / share, bodies.starRadius() * 3), fov: FOV.system };
  }

  /** The star by itself, its corona filling the picture. */
  function starView() {
    frame();
    const { v, h } = room(FOV.star);
    const distance = bodies.starRadius() / Math.sin(Math.atan(Math.min(v * 0.56, h * 0.62)));
    const dir = outward.clone().applyAxisAngle(UP, degToRad(-34)).addScaledVector(UP, 0.12).normalize();
    return { target: new THREE.Vector3(), dir, distance, fov: FOV.star };
  }

  return { planetView, pairView, nightView, systemView, starView };
}

/**
 * Flights between poses. The path zooms and pans the way van Wijk and Nuij worked out to be the
 * smoothest for the eye: out until both places are in the picture, across, and in again – the only way
 * to get from a planet to its star when one is ten thousand times smaller than the distance.
 */
export function createFlight({ camera, controls, reducedMotion, onFov }) {
  let flight = null;
  const direction = new THREE.Vector3();
  const pan = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const half = new THREE.Quaternion();

  function put(target, dir, distance, fov) {
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(dir, distance);
    if (Math.abs(camera.fov - fov) > 1e-4) onFov(fov);
  }

  /** @param {() => { target: THREE.Vector3, dir: THREE.Vector3, distance: number, fov: number }} goal  re-read while flying */
  function to(goal, seconds) {
    const end = goal();
    if (reducedMotion() || seconds === 0) {
      flight = null;
      put(end.target, end.dir, end.distance, end.fov);
      controls.update();
      return;
    }
    direction.copy(camera.position).sub(controls.target);
    const distance = Math.max(direction.length(), 1e-9);
    flight = { goal, t: 0, seconds, target: controls.target.clone(), dir: direction.divideScalar(distance).clone(), distance, fov: camera.fov };
  }

  function step(dt) {
    if (!flight) return false;
    const end = flight.goal();
    // widths of the picture at both ends, and the way between the two targets
    const w0 = flight.distance * Math.tan(degToRad(flight.fov / 2));
    const w1 = end.distance * Math.tan(degToRad(end.fov / 2));
    pan.copy(end.target).sub(flight.target);
    const way = pan.length();
    let length; // of the path, in the units of van Wijk and Nuij
    let at; // share of the path → [share of the way across, width of the picture]
    if (way < 1e-6 * Math.max(w0, w1)) {
      const zoom = Math.log(w1 / w0);
      length = Math.abs(zoom) / Math.SQRT2;
      at = (s) => [s, w0 * Math.exp(s * zoom)];
    } else {
      const b0 = (w1 * w1 - w0 * w0 + 4 * way * way) / (4 * w0 * way);
      const b1 = (w1 * w1 - w0 * w0 - 4 * way * way) / (4 * w1 * way);
      const r0 = -Math.asinh(b0), r1 = -Math.asinh(b1);
      length = (r1 - r0) / Math.SQRT2;
      const cosh0 = Math.cosh(r0), sinh0 = Math.sinh(r0);
      at = (s) => {
        const x = Math.SQRT2 * s * length + r0;
        return [clamp((w0 / (2 * way)) * (cosh0 * Math.tanh(x) - sinh0), 0, 1), (w0 * cosh0) / Math.cosh(x)];
      };
    }
    const seconds = flight.seconds ?? clamp(0.9 + 0.16 * Math.abs(length), 0.9, 2.6);
    flight.t = Math.min(1, flight.t + dt / seconds);
    if (flight.t >= 1) {
      flight = null;
      put(end.target, end.dir, end.distance, end.fov);
      return true;
    }
    const k = smooth(flight.t);
    const [way01, width] = at(k);
    const fov = lerp(flight.fov, end.fov, k);
    turn.setFromUnitVectors(flight.dir, end.dir);
    half.identity().slerp(turn, k);
    direction.copy(flight.dir).applyQuaternion(half);
    point.copy(flight.target).addScaledVector(pan, way01);
    put(point, direction, width / Math.tan(degToRad(fov / 2)), fov);
    return true;
  }

  return {
    to,
    step,
    get active() {
      return !!flight;
    },
    stop() {
      flight = null;
    },
  };
}
