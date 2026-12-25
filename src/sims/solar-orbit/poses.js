/**
 * Where the camera stands in each view. The planets are never twice in the same places, so every view is
 * composed for the date on show: a number of directions is tried and the one that puts the most into the
 * picture – lit globes, a giant in the background, the Moon beside Earth – wins.
 */
import * as THREE from 'three';
import { bodyAxes } from './orientation.js';

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

/** Single globes: phase angle (Sun – globe – camera), elevation over the ecliptic, share of the picture. */
const GLOBES = Object.freeze({
  mercury: [62, 6, 0.56], venus: [58, 6, 0.56], mars: [52, 10, 0.58],
  uranus: [44, 6, 0.44], neptune: [46, 6, 0.54],
});
/** Views of the whole system: radius that has to fit (au), and what should be seen well besides the Sun. */
const SYSTEMS = Object.freeze({
  overview: { extent: 1.74, raise: 0, elevation: { float: 24, sheet: 56, side: 30 }, wishes: { jupiter: 1.3, saturn: 0.8, earth: 1.2, venus: 0.4, mars: 0.5 } },
  outerSystem: { extent: 30.6, raise: 1, elevation: { float: 30, sheet: 56, side: 34 }, wishes: { jupiter: 1.2, saturn: 1.2, uranus: 0.9, neptune: 0.9 } },
});

const smooth = (a, b, v) => {
  const k = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/**
 * @param {{
 *   byId: Map<string, { position: THREE.Vector3, def: object }>, unit: number,
 *   lens: () => { x: number, y: number },   tangents of half the free picture
 *   covered: () => [left, right, bottom, top][]   what lies over the picture, in the units of project()
 *   mode: () => 'float' | 'sheet' | 'side',
 *   companion: (id: 'earth' | 'moon', target: THREE.Vector3) => THREE.Vector3   the other one of the pair, in radii of `id`
 *   moons: () => THREE.Vector3[]   the big moons of Jupiter as seen from it, in its radii
 *   radius: (id) => number,   drawn radius of a body seen from near by, scene units
 *   camera: THREE.Camera,
 * }} opts
 */
export function createPoses({ byId, unit, lens, covered, mode, companion, moons, radius, camera }) {
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const away = new THREE.Vector3();
  const sunward = new THREE.Vector3();
  const other = new THREE.Vector3();

  /** Distance, in radii, at which a ball fills the share `f` of the narrower side. */
  const fit = (f) => {
    const { x, y } = lens();
    return 1 / Math.sin(Math.atan(f * Math.min(x, y)));
  };

  /** Direction that lies `azimuth` beside `reference` in the ecliptic and `elevation` above it. */
  function direction(reference, azimuth, elevation, target) {
    target.set(reference.x, 0, reference.z).normalize().applyAxisAngle(UP, azimuth);
    return target.multiplyScalar(Math.cos(elevation)).addScaledVector(UP, Math.sin(elevation));
  }

  /** Place in the picture (−1 … 1 = its edges) of a point relative to what the camera looks at. */
  function project(point, towardsCamera, distance, { x, y }) {
    right.crossVectors(UP, towardsCamera).normalize();
    up.crossVectors(towardsCamera, right);
    const depth = distance - point.dot(towardsCamera);
    return { depth, x: point.dot(right) / depth / x, y: point.dot(up) / depth / y };
  }
  const inPicture = ({ depth, x, y }) => (depth <= 0 ? 0 : smooth(1, 0.84, Math.abs(x)) * smooth(1, 0.86, Math.abs(y)));
  /** Would a ball at this place, `radius` large, be cut by the panel, the card or the header? */
  function veiled({ depth, x, y }, size, view, rects) {
    if (depth <= size) return false;
    const rx = size / depth / view.x;
    const ry = size / depth / view.y;
    return rects.some(([left, right, bottom, top]) => x + rx > left && x - rx < right && y + ry > bottom && y - ry < top);
  }
  /** How much of its day side a body turns to the camera, 0 … 1. */
  function lit(body, towardsCamera, distance) {
    away.copy(towardsCamera).multiplyScalar(distance).sub(body.position).normalize();
    return 0.5 - 0.5 * away.dot(sunward.copy(body.position).normalize());
  }

  /** Smallest distance from which a circle around the Sun fits into the picture. */
  function reach(radius, elevation, { x, y }) {
    let distance = 0;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * 2 * Math.PI;
      const near = Math.sin(a) * Math.cos(elevation);
      distance = Math.max(distance, Math.abs(Math.cos(a)) / x + near, Math.abs(Math.sin(a) * Math.sin(elevation)) / y + near);
    }
    return distance * radius;
  }

  function system(id, out) {
    const { extent, elevation: elevations, raise, wishes } = SYSTEMS[id];
    const view = lens();
    const elevation = elevations[mode()] * DEG;
    const distance = reach(extent * unit, elevation, view) * 1.03;
    const best = new THREE.Vector3();
    let bestScore = -Infinity;
    for (let i = 0; i < 180; i++) {
      out.set(Math.cos(i * 2 * DEG) * Math.cos(elevation), Math.sin(elevation), Math.sin(i * 2 * DEG) * Math.cos(elevation));
      let score = 0;
      for (const [name, weight] of Object.entries(wishes)) {
        const body = byId.get(name);
        const at = project(body.position, out, distance, view);
        // seen, sunlit, and not in the glare
        score += weight * inPicture(at) * (0.35 + lit(body, out, distance)) * smooth(0.06, 0.24, Math.hypot(at.x, at.y * 0.7));
      }
      if (score > bestScore) {
        bestScore = score;
        best.copy(out);
      }
    }
    out.copy(best);
    // seen at a slant the near half of a circle hangs lower than the far half stands high
    const near = Math.sin(elevation) / (distance / (extent * unit) - Math.cos(elevation));
    const far = Math.sin(elevation) / (distance / (extent * unit) + Math.cos(elevation));
    return { focus: 'sun', distance, absolute: true, lift: raise * (near - far) / 4 / view.y };
  }

  /** Earth and the Moon: a well-lit globe, with the other one in the background if the date allows it. */
  function pair(id, out) {
    const body = byId.get(id);
    const view = lens();
    const distance = fit(id === 'earth' ? 0.6 : 0.56);
    companion(id, other);
    const size = id === 'earth' ? 0.27 : 3.67; // of the other one, in radii of this one
    const rects = covered();
    const best = new THREE.Vector3();
    let bestScore = -Infinity;
    const sun = body.position.clone().negate().normalize();
    for (let elevation = -24; elevation <= 28; elevation += 4) {
      for (let azimuth = 0; azimuth < 360; azimuth += 5) {
        direction(sun, azimuth * DEG, elevation * DEG, out);
        const phase = Math.acos(THREE.MathUtils.clamp(out.dot(sun), -1, 1)) / DEG;
        const at = project(other, out, distance, view);
        const clear = Math.hypot(at.x * view.x, at.y * view.y) - (0.6 + size / Math.max(1, at.depth)) * Math.min(view.x, view.y);
        const hidden = veiled(at, size, view, rects);
        const seen = hidden ? 0 : inPicture(at) * smooth(0, 0.08, clear) * (at.depth > distance * 0.8 ? 1 : 0);
        const score = 1.6 * smooth(105, 62, phase) - 0.5 * smooth(45, 15, phase) + 1.1 * seen - (hidden ? 1.2 : 0) - 0.006 * Math.abs(elevation - 8);
        if (score > bestScore) {
          bestScore = score;
          best.copy(out);
        }
      }
    }
    out.copy(best);
    return { focus: id, distance };
  }

  /**
   * The Sun: from the side we are on – the flight should not circle it – but with no planet right before the
   * lens or half under the card.
   */
  function star(out) {
    const distance = fit(0.66);
    const { x, z } = camera.position;
    const reference = x || z ? camera.position.clone() : new THREE.Vector3(1, 0, 0);
    const view = lens();
    const rects = covered();
    const away = distance * radius('sun');
    let best = 0;
    let bestScore = -Infinity;
    for (let azimuth = -180; azimuth < 180; azimuth += 4) {
      direction(reference, azimuth * DEG, 7 * DEG, out);
      let score = -Math.abs(azimuth) / 180;
      for (const name of ['mercury', 'venus', 'earth']) {
        const at = project(byId.get(name).position, out, away, view);
        const size = radius(name) / Math.max(1e-6, at.depth) / view.y;
        if (size > 0.012 && veiled(at, radius(name), view, rects)) score -= 1.5;
      }
      out.multiplyScalar(away);
      for (const name of ['mercury', 'venus']) score -= 3 * smooth(16, 5, out.distanceTo(byId.get(name).position) / radius(name));
      if (score > bestScore) {
        bestScore = score;
        best = azimuth;
      }
    }
    direction(reference, best * DEG, 7 * DEG, out);
    return { focus: 'sun', distance };
  }

  /** Jupiter: with the shadow of a moon on its clouds, if one falls there, and a moon beside or behind it. */
  function jovian(id, out) {
    const view = lens();
    const distance = fit(0.64);
    const sun = byId.get(id).position.clone().negate().normalize();
    const places = moons();
    const shadows = places.flatMap((place) => {
      const along = place.dot(sun);
      const spot = place.clone().addScaledVector(sun, -along);
      const beside = spot.lengthSq();
      return along > 0 && beside < 0.94 ? [spot.addScaledVector(sun, Math.sqrt(1 - beside))] : [];
    });
    const best = new THREE.Vector3();
    let bestScore = -Infinity;
    for (let elevation = -4; elevation <= 12; elevation += 4) {
      for (let azimuth = -64; azimuth <= 64; azimuth += 2) {
        direction(sun, azimuth * DEG, elevation * DEG, out);
        let score = -0.012 * Math.abs(Math.abs(azimuth) - 38) - 0.01 * Math.abs(elevation - 4) - (azimuth < 0 ? 0.02 : 0);
        for (const spot of shadows) score += smooth(0.45, 0.85, spot.dot(out));
        for (const place of places) {
          const at = project(place, out, distance, view);
          const clear = Math.hypot(at.x * view.x, at.y * view.y) / Math.min(view.x, view.y);
          if (at.depth > 1.5) score += 0.25 * inPicture(at) * (at.depth < distance ? 1 : smooth(0.68, 0.78, clear));
        }
        if (score > bestScore) {
          bestScore = score;
          best.copy(out);
        }
      }
    }
    out.copy(best);
    return { focus: id, distance };
  }

  /** Saturn: from the sunlit side of its rings, a good 15° above their plane. */
  function ringed(id, out) {
    const body = byId.get(id);
    const reference = body.position.clone().negate();
    const pole = new THREE.Vector3(...bodyAxes(body.def).pole);
    const side = Math.sign(pole.dot(reference)) || 1;
    let best = 0;
    let error = Infinity;
    for (let e = -40; e <= 40; e++) {
      const miss = Math.abs(side * pole.dot(direction(reference, 40 * DEG, e * DEG, out)) - Math.sin(17 * DEG)) + Math.abs(e) * 1e-4;
      if (miss < error) {
        error = miss;
        best = e;
      }
    }
    direction(reference, 40 * DEG, best * DEG, out);
    return { focus: id, distance: 2.33 * fit(0.9) };
  }

  /**
   * Pose of a view. Writes the direction from the body to the camera into `out` and returns the body and
   * the distance, in its radii or – `absolute` – in scene units; `lift` is the share of the height by which
   * the picture has to be raised to stand in the middle.
   */
  return function poseFor(id, out) {
    if (SYSTEMS[id]) return system(id, out);
    if (id === 'earth' || id === 'moon') return pair(id, out);
    if (id === 'saturn') return ringed(id, out);
    if (id === 'jupiter') return jovian(id, out);
    if (id === 'sun') return star(out);
    const [azimuth, elevation, share] = GLOBES[id];
    direction(sunward.copy(byId.get(id).position).negate(), azimuth * DEG, elevation * DEG, out);
    return { focus: id, distance: fit(share) };
  };
}
