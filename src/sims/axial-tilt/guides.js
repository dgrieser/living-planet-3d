/**
 * Drawn helpers of the axial-tilt simulation: the course of the orbit and the ray from the Sun as seen from
 * Earth, the arc that measures the tilt, and the plane of the orbit with its calendar.
 *
 * Orbit and ray are given in Earth's own frame (+x away from the Sun, −z the way Earth moves) with points
 * that crowd together near Earth. At true scale the orbit is 23,481 Earth radii wide: evenly spaced points
 * around the Sun would miss Earth by more than its own size, and their 32-bit coordinates would shake.
 */
import * as THREE from 'three';
import * as S from './physics.js';

const NEAR = 110; // points from Earth out to a seventh of a radian along the orbit, at growing distances
const FAR = 130; // evenly spaced from there to the opposite side
const FIRST_STEP = 0.05; // Earth radii
const RAY_POINTS = 90;
const DEG = Math.PI / 180;

/** Distances along the orbit from Earth to the opposite point, in Earth radii. */
function* distances(orbit) {
  const near = orbit * 0.15;
  for (let i = 1; i <= NEAR; i++) yield FIRST_STEP * Math.pow(near / FIRST_STEP, i / NEAR);
  for (let i = 1; i <= FAR; i++) yield near + ((orbit * Math.PI - near) * i) / FAR;
}

/** Angles along the orbit relative to Earth, from half a year ago to half a year ahead. */
function orbitAngles(orbit) {
  const ahead = [...distances(orbit)].map((s) => s / orbit);
  return [...ahead.toReversed().map((a) => -a), 0, ...ahead];
}

/** The orbit around Earth as a flat x y z list. */
export function orbitPoints(orbit) {
  return orbitAngles(orbit).flatMap((a) => {
    const half = Math.sin(a / 2);
    return [-2 * orbit * half * half, 0, -orbit * Math.sin(a)]; // orbit · (cos a − 1) without losing the small digits
  });
}

/** Bright where Earth has just been, fading back over the year; the way ahead stays faint. */
export function orbitBrightness(orbit) {
  const angles = orbitAngles(orbit);
  return angles.map((a) => {
    const ago = a <= 0 ? -a : 2 * Math.PI - a;
    return 0.2 + 0.8 * Math.pow(1 - ago / (2 * Math.PI), 1.7);
  });
}

/** From the subsolar point to the edge of the Sun. */
export function rayPoints(orbit, sun) {
  const length = orbit - sun * 1.01 - 1.003;
  const points = [-1.003, 0, 0];
  for (let i = 0; i < RAY_POINTS; i++) points.push(-1.003 - 0.02 * Math.pow(length / 0.02, i / (RAY_POINTS - 1)), 0, 0);
  return points;
}

/** The angle between the perpendicular to the orbit (+y) and the axis, which leans towards −x. */
export function arcPoints(tiltDeg, radius) {
  const count = 48;
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = (tiltDeg * DEG * i) / count;
    return [-Math.sin(a) * radius, Math.cos(a) * radius, 0];
  }).flat();
}

const PLANE_REACH = 1.36; // of the orbit's radius

const PLANE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uPixels;
  uniform vec2 uMonths[12];
  varying vec2 vP;       // 1 = the orbit's radius
  float stroke(float distance, float width) {
    float perPixel = max(length(vec2(dFdx(distance), dFdy(distance))), 1e-9);
    float w = width * uPixels;
    return clamp(.5 * max(w, 1.) + .5 - abs(distance) / perPixel, 0., 1.) * min(w, 1.);
  }
  void main() {
    float r = length(vP);
    float light = .030 * (1. - smoothstep(.55, ${PLANE_REACH.toFixed(2)}, r)) * smoothstep(.02, .3, r);
    light += .16 * (stroke(r - 1. / 3., 1.) + stroke(r - 2. / 3., 1.));
    // the calendar: a scale just outside the orbit, a tick where each month begins, a longer one per season
    light += .22 * stroke(r - 1.07, 1.);
    float ticks = 0.;
    for (int i = 0; i < 12; i++) {
      float month = stroke(vP.x * uMonths[i].y - vP.y * uMonths[i].x, 1.2);
      ticks = max(ticks, month * step(0., dot(vP, uMonths[i])) * step(r, 1.115));
    }
    vec2 axis = abs(vP);
    float cardinal = stroke(min(axis.x, axis.y), 1.);
    ticks = max(ticks, cardinal * step(r, 1.16)) * step(1.07, r);
    light += .5 * ticks;
    // the lines through the Sun that join the solstices and the equinoxes
    light += .10 * cardinal * smoothstep(.0, .25, r) * step(r, 1.07);
    if (light < .002) discard;
    gl_FragColor = vec4(uColor, light * uOpacity);
  }
`;

/** The plane of the orbit: rings, a calendar with the months, and the axes of the solstices and equinoxes. */
export function createOrbitPlane(sim, color) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const day = (Date.UTC(2001, i, 1) - Date.UTC(2001, 0, 1)) / 86400000;
    const a = S.orbitAngleFromDay(day) * DEG;
    return new THREE.Vector2(Math.cos(a), -Math.sin(a));
  });
  const material = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 1 }, uPixels: sim.pixels, uMonths: { value: months } },
    vertexShader: `varying vec2 vP;
      void main() { vP = position.xz * ${PLANE_REACH.toFixed(2)}; gl_Position = projectionMatrix * modelViewMatrix * vec4(position * ${PLANE_REACH.toFixed(2)}, 1.); }`,
    fragmentShader: PLANE_FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), material);
  mesh.name = 'orbit plane';
  mesh.renderOrder = -1;
  mesh.raycast = () => {};
  return mesh;
}
