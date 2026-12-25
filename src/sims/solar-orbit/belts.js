/**
 * The small bodies: the asteroid belt, Jupiter's Trojans and the Kuiper belt.
 *
 * Every dot is a body on an orbit of its own; the vertex shader solves Kepler's equation for all of
 * them, so they obey the same laws as the planets at any speed of time. The orbits are drawn at random
 * from the measured distributions – with the gaps that Jupiter keeps swept clean – not taken from a
 * catalogue. Each dot stands for about a hundred asteroids larger than a kilometre.
 */
import * as THREE from 'three';

const VERTEX = /* glsl */ `
  uniform float uDays;     // since J2000
  uniform float uUnit;     // scene units per AU
  uniform float uPixels;
  uniform float uPixel;    // size of a CSS pixel at distance 1
  uniform vec2 uNear;      // dots closer to the lens than this fade out
  uniform float uLight;
  attribute vec4 aOrbit;   // semi-major axis (AU), eccentricity, sine of the inclination, mean anomaly at J2000
  attribute vec4 aPlane;   // node, argument of perihelion, size, tint
  varying vec3 vColor;
  void main() {
    float a = aOrbit.x, e = aOrbit.y;
    float M = mod(aOrbit.w + .01720209895 * uDays / (a * sqrt(a)), 6.28318531);
    float E = M + e * sin(M);
    E -= (E - e * sin(E) - M) / (1. - e * cos(E));
    E -= (E - e * sin(E) - M) / (1. - e * cos(E));
    vec2 q = a * vec2(cos(E) - e, sqrt(1. - e * e) * sin(E));
    float cw = cos(aPlane.y), sw = sin(aPlane.y), cn = cos(aPlane.x), sn = sin(aPlane.x);
    float si = aOrbit.z, ci = sqrt(1. - si * si);
    vec2 n = vec2(cw * q.x - sw * q.y, sw * q.x + cw * q.y); // along the node, across it
    vec3 ecl = vec3(cn * n.x - sn * ci * n.y, sn * n.x + cn * ci * n.y, si * n.y);
    vec4 view = modelViewMatrix * vec4(vec3(ecl.x, ecl.z, -ecl.y) * uUnit, 1.);
    gl_Position = projectionMatrix * view;
    float size = mix(1.2, 2., aPlane.z * aPlane.z);
    gl_PointSize = max(1.5, size * uPixels);
    float d = length(view.xyz);
    float light = mix(.12, 1., pow(aPlane.z, 6.)) * smoothstep(uNear.x, uNear.y, d);
    vColor = mix(vec3(.92, .62, .38), vec3(.66, .64, .66), aPlane.w) * light * uLight;
  }
`;
const FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float light = max(0., 1. - dot(p, p));
    gl_FragColor = vec4(vColor * light * light, 1.);
  }
`;

const random = (() => { // the same belts at every visit
  let s = 0;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.reset = (seed) => { s = seed; };
  return next;
})();
const rayleigh = (sigma, cap) => {
  let v;
  do v = sigma * Math.sqrt(-2 * Math.log(1 - random())); while (v > cap);
  return v;
};
const TAU = Math.PI * 2;

// Kirkwood's gaps: periods in resonance with Jupiter's (4:1, 3:1, 5:2, 7:3, 2:1)
const GAPS = [[2.065, 0.02], [2.502, 0.028], [2.825, 0.022], [2.958, 0.014], [3.279, 0.03]];
const CROWDS = [[2.2, 0.06, 0.12], [2.36, 0.07, 0.2], [2.57, 0.05, 0.1], [2.68, 0.07, 0.22], [3.0, 0.05, 0.1], [3.12, 0.07, 0.26]];

function mainBelt() {
  let a;
  do {
    let pick = random();
    const [centre, width] = CROWDS.find(([, , share]) => (pick -= share) < 0) ?? CROWDS[3];
    a = centre + (random() + random() + random() - 1.5) * 2 * width;
  } while (a < 2.07 || a > 3.3 || GAPS.some(([gap, half]) => Math.abs(a - gap) < half));
  return { a, e: rayleigh(0.1, 0.32), i: rayleigh(0.1, 0.36), node: random() * TAU, peri: random() * TAU, M: random() * TAU, tint: (a - 2.1) / 1.2 * 0.7 + random() * 0.3 };
}

/** Two clouds that share Jupiter's orbit, 60° ahead of and behind it. */
function trojans(jupiter) {
  const side = random() < 0.6 ? 1 : -1;
  const spread = (random() + random() + random() - 1.5) * 0.5;
  const node = random() * TAU;
  const e = rayleigh(0.05, 0.14);
  const peri = random() * TAU;
  // mean longitude = node + argument of perihelion + mean anomaly
  const M = jupiter.L + side * (Math.PI / 3 + 0.03) + spread - node - peri;
  return { a: jupiter.a, e, i: rayleigh(0.14, 0.45), node, peri, M, tint: 0.2 + random() * 0.3 };
}

function kuiperBelt() {
  const resonant = random() < 0.24;
  const scattered = !resonant && random() < 0.14;
  const a = resonant ? 39.4 + (random() - 0.5) * 0.4 : scattered ? 45 + random() * random() * 30 : 42 + (random() + random()) * 2.9;
  return {
    a, e: resonant ? rayleigh(0.17, 0.32) : scattered ? 0.25 + random() * 0.2 : rayleigh(0.05, 0.16),
    i: rayleigh(resonant || scattered ? 0.2 : 0.09, 0.5), node: random() * TAU, peri: random() * TAU, M: random() * TAU, tint: random() * 0.6,
  };
}

function createCloud(count, draw, uniforms) {
  const orbit = new Float32Array(count * 4);
  const plane = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const b = draw();
    orbit.set([b.a, b.e, b.i, b.M % TAU], i * 4);
    plane.set([b.node, b.peri, random(), b.tint], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aOrbit', new THREE.BufferAttribute(orbit, 4));
  geometry.setAttribute('aPlane', new THREE.BufferAttribute(plane, 4));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  points.frustumCulled = false;
  points.renderOrder = -1;
  points.raycast = () => {};
  return points;
}

/** @param {{ unit: number, pixels: { value: number }, jupiter: { a: number, L: number }, compact: boolean }} opts  L: mean longitude at J2000 (radians) */
export function createBelts({ unit, pixels, jupiter, compact }) {
  random.reset(20261225);
  const shared = { uDays: { value: 0 }, uUnit: { value: unit }, uPixels: pixels };
  const asteroidLight = { value: 1 };
  const kuiperLight = { value: 1 };
  const group = new THREE.Group();
  group.name = 'belts';
  const inner = { ...shared, uLight: asteroidLight, uNear: { value: new THREE.Vector2(0.15 * unit, 0.9 * unit) } };
  const asteroids = createCloud(compact ? 7000 : 18000, mainBelt, inner);
  const camps = createCloud(compact ? 500 : 1100, () => trojans(jupiter), inner);
  const kuiper = createCloud(compact ? 7000 : 18000, kuiperBelt, { ...shared, uLight: kuiperLight, uNear: { value: new THREE.Vector2(2 * unit, 10 * unit) } });
  group.add(asteroids, camps, kuiper);
  return {
    group,
    /** Days since J2000 and the brightness of the inner and the outer cloud. */
    update(days, inside, outside) {
      shared.uDays.value = days;
      asteroidLight.value = inside;
      kuiperLight.value = outside;
      asteroids.visible = camps.visible = inside > 0.002;
      kuiper.visible = outside > 0.002;
    },
  };
}
