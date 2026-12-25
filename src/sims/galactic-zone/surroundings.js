/**
 * What lies beyond the Milky Way, at true places and sizes: the two Magellanic Clouds, which orbit it,
 * the great spirals Andromeda and Triangulum as they stand in the sky, and the faint smudges of
 * galaxies far behind them. Seen from outside there are no stars between the galaxies.
 *
 * The pictures of the clouds are measured, not painted: cut out of the sum of 1.7 billion stars in
 * "Deep Star Maps 2020" (NASA/Goddard Space Flight Center Scientific Visualization Studio, Gaia DR2:
 * ESA/Gaia/DPAC), the stars of the Milky Way in front of them removed.
 */
import * as THREE from 'three';
import { createRandom } from './model.js';
import cloudsUrl from './magellanic-clouds.webp';

const RAD = Math.PI / 180;
const SUN_KLY = 27; // the distances below are measured from where the Sun is today

/** Galactic longitude and latitude (degrees), distance from the Sun (kly), width of the picture (degrees). */
export const NEIGHBOURS = Object.freeze({
  lmc: Object.freeze({ l: 280.47, b: -32.89, distanceKly: 163, widthDeg: 12.5 }),
  smc: Object.freeze({ l: 302.8, b: -44.3, distanceKly: 203, widthDeg: 6.6 }),
  andromeda: Object.freeze({ l: 121.17, b: -21.57, distanceKly: 2540, widthDeg: 3.2, ratio: 0.3, angleDeg: 43, light: 0.5 }),
  triangulum: Object.freeze({ l: 133.61, b: -31.33, distanceKly: 2730, widthDeg: 1.15, ratio: 0.6, angleDeg: 30, light: 0.2 }),
});

/** Galactic longitude and latitude to the scene's axes: +z from the Sun to the centre, +x where the Sun is heading. */
export function galacticDirection(l, b, target = new THREE.Vector3()) {
  return target.set(Math.cos(b * RAD) * Math.sin(l * RAD), Math.sin(b * RAD), Math.cos(b * RAD) * Math.cos(l * RAD));
}

const CLOUD_VERTEX = /* glsl */ `
  attribute vec4 aPlace;      // centre, half the width
  attribute float aCell;
  varying vec2 vUv;
  varying vec2 vEdge;
  varying float vVeil;
  void main() {
    // Seen through the disc from outside they would be a smear on one of its arms: like a photographer
    // who picks another angle, the picture leaves them out there. From within the disc they stay.
    vec3 eye = cameraPosition, ray = aPlace.xyz - eye;
    float through = -eye.y / ray.y;
    float past = through > 0. && through < 1. ? smoothstep(50., 66., length(eye.xz + ray.xz * through)) : 1.;
    vVeil = mix(1., past, smoothstep(.1, .6, abs(eye.y)));
    vec4 centre = modelViewMatrix * vec4(aPlace.xyz, 1.);
    // facing the camera, upright with respect to the galactic pole
    vec3 pole = mat3(modelViewMatrix) * vec3(0., 1., 0.);
    vec3 towards = normalize(-centre.xyz);
    vec3 right = normalize(cross(pole, towards) + vec3(1e-4, 0., 0.));
    vec3 up = cross(towards, right);
    vEdge = position.xy;
    vUv = vec2((position.x * .5 + .5 + aCell) * .5, position.y * .5 + .5);
    gl_Position = projectionMatrix * vec4(centre.xyz + (position.x * right + position.y * up) * aPlace.w, 1.);
  }
`;

const CLOUD_FRAGMENT = /* glsl */ `
  uniform sampler2D uClouds;
  uniform float uLight;
  varying vec2 vUv;
  varying vec2 vEdge;
  varying float vVeil;
  void main() {
    vec3 c = texture2D(uClouds, vUv).rgb;      // stored as the square root of the light
    gl_FragColor = vec4(c * c * uLight * vVeil * (1. - smoothstep(.88, 1., max(abs(vEdge.x), abs(vEdge.y)))), 1.);
  }
`;

const FAR_VERTEX = /* glsl */ `
  uniform float uPixels, uScreen;
  attribute vec4 aShape;      // width in radians, axis ratio, position angle, light
  attribute vec3 aColor;
  varying vec3 vColor;
  varying vec2 vAxis;
  varying float vRatio, vSize;
  vec4 sky(vec3 d) { return projectionMatrix * vec4(mat3(modelViewMatrix) * d, 1.); }
  void main() {
    vec4 p = sky(position);
    gl_Position = p.xyww;
    float width = aShape.x * uScreen * projectionMatrix[1][1] * .5;     // CSS pixels
    vSize = clamp(width, 2., 220.);
    gl_PointSize = vSize * uPixels;
    vec4 north = sky(normalize(position + vec3(0., .01, 0.)));
    vec2 up = normalize(north.xy / north.w - p.xy / p.w + vec2(0., 1e-7));
    float c = cos(aShape.z), s = sin(aShape.z);
    vAxis = vec2(up.x * c - up.y * s, -(up.x * s + up.y * c));          // gl_PointCoord counts downwards
    vRatio = aShape.y;
    // what is smaller than two pixels keeps its light: the same amount spread over a larger spot
    vColor = aColor * aShape.w * min(1., width * width / (vSize * vSize));
  }
`;

const FAR_FRAGMENT = /* glsl */ `
  uniform float uLight;
  varying vec3 vColor;
  varying vec2 vAxis;
  varying float vRatio, vSize;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    vec2 q = vec2(dot(p, vAxis), dot(p, vec2(-vAxis.y, vAxis.x)) / vRatio);
    float r = length(q);
    if (r > 1.) discard;
    float bulge = exp(-r * 13.) * 2.2;
    float rings = 1. + .3 * sin(r * 17. - 1.) * smoothstep(24., 60., vSize);
    float disc = exp(-r * 4.2) * rings;
    vec3 c = vColor * (disc + bulge * vec3(1.15, 1., .8));
    gl_FragColor = vec4(c * (1. - r * r) * uLight, 1.);
  }
`;

const additive = {
  transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
};

/** @param {{ pixels: { value: number }, count?: number, onLoad?: () => void }} opts */
export function createSurroundings({ pixels, count = 380, onLoad }) {
  const root = new THREE.Group();
  root.name = 'surroundings';
  const light = { value: 1 };
  const screen = { value: 800 };

  // --- the Magellanic Clouds ---------------------------------------------------------------------------------
  const places = {};
  const cloudPlaces = new Float32Array(8);
  ['lmc', 'smc'].forEach((id, i) => {
    const { l, b, distanceKly, widthDeg } = NEIGHBOURS[id];
    places[id] = galacticDirection(l, b).multiplyScalar(distanceKly);
    places[id].z -= SUN_KLY;
    places[id].toArray(cloudPlaces, i * 4);
    cloudPlaces[i * 4 + 3] = distanceKly * Math.tan((widthDeg / 2) * RAD);
  });
  const texture = new THREE.TextureLoader().load(cloudsUrl, onLoad);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  const quad = new THREE.InstancedBufferGeometry();
  quad.setIndex([0, 1, 2, 2, 1, 3]);
  quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  quad.setAttribute('aPlace', new THREE.InstancedBufferAttribute(cloudPlaces, 4));
  quad.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array([0, 1]), 1));
  quad.instanceCount = 2;
  const clouds = new THREE.Mesh(quad, new THREE.ShaderMaterial({
    uniforms: { uClouds: { value: texture }, uLight: light }, vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, ...additive,
  }));
  clouds.frustumCulled = false;
  clouds.renderOrder = -7; // behind the Milky Way, whose dust dims them

  // --- the far galaxies ----------------------------------------------------------------------------------------
  const rnd = createRandom(2718);
  const positions = [];
  const shapes = [];
  const colors = [];
  const put = (direction, width, ratio, angle, power, color) => {
    positions.push(direction.x, direction.y, direction.z);
    shapes.push(width, ratio, angle, power);
    colors.push(...color);
  };
  for (const id of ['andromeda', 'triangulum']) {
    const { l, b, distanceKly, widthDeg, ratio, angleDeg, light: power } = NEIGHBOURS[id];
    const direction = galacticDirection(l, b);
    places[id] = direction.clone().multiplyScalar(distanceKly);
    put(direction, widthDeg * RAD, ratio, angleDeg * RAD, power, id === 'andromeda' ? [1, 0.88, 0.76] : [0.8, 0.9, 1]);
  }
  // they stand in groups and strings, not evenly spread
  const centres = Array.from({ length: 46 }, () => new THREE.Vector3(rnd.gauss(), rnd.gauss(), rnd.gauss()).normalize());
  for (let i = 0; i < count; i++) {
    const direction = new THREE.Vector3(rnd.gauss(), rnd.gauss(), rnd.gauss()).normalize();
    if (rnd() < 0.55) direction.multiplyScalar(0.09).add(centres[Math.floor(rnd() * centres.length)]).normalize();
    const near = Math.pow(rnd(), 5); // very few of them are close
    const old = rnd() < 0.45;
    const tone = old ? [1, 0.8, 0.6] : [0.78, 0.88, 1];
    put(direction, 0.0016 + 0.0095 * near, old ? 0.6 + 0.4 * rnd() : 0.22 + 0.78 * rnd(), rnd() * Math.PI, (0.16 + 0.35 * rnd() * rnd()) * (1 + near), tone);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aShape', new THREE.Float32BufferAttribute(shapes, 4));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3));
  const far = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: { uPixels: pixels, uScreen: screen, uLight: light }, vertexShader: FAR_VERTEX, fragmentShader: FAR_FRAGMENT, ...additive,
  }));
  far.frustumCulled = false;
  far.renderOrder = -8;
  root.add(clouds, far);

  return {
    root,
    /** Scene positions (kly) of the four named galaxies. */
    places,
    /** 0 … 1 */
    set fade(value) {
      light.value = value;
      root.visible = value > 0;
    },
    /** Height of the canvas in CSS pixels – the galaxies keep their angular size. */
    set height(value) {
      screen.value = value;
    },
    dispose() {
      texture.dispose();
      for (const object of [clouds, far]) {
        object.geometry.dispose();
        object.material.dispose();
      }
    },
  };
}
