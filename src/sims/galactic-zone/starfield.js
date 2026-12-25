/**
 * The stars one can tell apart in the volumetric Milky Way (./volume.js) – a small number of
 * points that give the diffuse light its grain and its sparkle:
 *
 *  - `disc`: luminous stars and clusters all over the galaxy, drawn from the painted disc map, so
 *    they sit in the very star clouds the volume shows. They turn with the pattern.
 *  - `near`: the field around the eye. One box of random stars repeats through space and travels
 *    with the camera; each star is kept or dropped by the density of the disc at its place. A flight
 *    through the disc therefore always passes stars, wherever it goes.
 *  - `globulars`: the 150 globular clusters of the halo, which do not follow the arms.
 *
 * The dust between the eye and a star is summed up in the vertex shader, eight samples per star:
 * stars redden and vanish behind dark clouds and shine in front of nearer ones.
 */
import * as THREE from 'three';
import { createRandom, generateGlobularClusters } from './model.js';
import { MAP_EXTENT } from './bake.js';

const BOX = 8; // kly, edge of the repeating box of nearby stars
const STAR_LIGHT = 0.075;

const COMMON_VERTEX = /* glsl */ `
  uniform sampler2D uMap;
  uniform highp sampler3D uNoise;
  uniform vec3 uHeights, uEye;
  uniform float uDust, uPixels, uStarLight, uInside, uFade, uPlain;
  varying vec3 vColor;
  varying float vSize;
  const vec3 REDDENING = vec3(.74, 1., 1.36);
  const float MAP_SCALE = .5 / ${MAP_EXTENT.toFixed(1)};

  // optical depth of the dust between the eye and p, both in the frame of the pattern
  float dustTo(vec3 p) {
    vec3 d = p - uEye;
    float reach = 5. * uHeights.x, slope = abs(d.y) < 1e-4 ? 1e-4 : d.y;
    float a = (-reach - uEye.y) / slope, b = (reach - uEye.y) / slope;
    float t0 = max(0., min(a, b)), t1 = min(1., max(a, b));
    if (t1 <= t0) return 0.;
    float tau = 0.;
    for (int i = 0; i < 8; i++) {
      vec3 q = uEye + d * mix(t0, t1, (float(i) + .5) / 8.);
      vec2 n = textureLod(uNoise, q * .17, 1.).rg;
      float h = uHeights.x * (.8 + n.y);
      tau += textureLod(uMap, q.xz * MAP_SCALE + .5, 1.).b * exp(-abs(q.y + (n.x - .5) * .75 * uHeights.x) / h) * .5 / h
        * exp(2.3 * (n.y - .28) + 1.4 * (n.x - .5) - .1);
    }
    return tau * (t1 - t0) * length(d) / 8. * uDust;
  }
  // a star is a point: brighter ones are drawn a little larger, the rest is the glare of the lens
  void shine(vec3 color, float flux) {
    vSize = clamp(1.5 + .62 * pow(flux, .34) * (1. - uPlain), 1.5, 4.2);
    gl_PointSize = vSize * uPixels;
    vColor = color * uFade * min(flux, 40.) / (vSize * vSize) * 2.2;
    if (max(vColor.r, max(vColor.g, vColor.b)) < .004) gl_Position = vec4(0., 0., 2., 1.);
  }
`;

const STAR_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vSize;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float r2 = dot(p, p);
    if (r2 > 1.) discard;
    gl_FragColor = vec4(vColor * exp(-3.6 * r2) * (1. - r2 * r2), 1.);
  }
`;

const DISC_VERTEX = /* glsl */ `
  ${COMMON_VERTEX}
  attribute vec4 aStar;       // colour, luminosity
  attribute float aHeight;    // which layer it belongs to: 0 young … 1 old
  void main() {
    vec3 p = position;
    p.y *= mix(uHeights.y, uHeights.z, aHeight);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    float d = max(distance(p, uEye), .05);
    float flux = aStar.w * uStarLight * pow(100. / d, mix(1., 1.25, uInside));
    flux *= smoothstep(.1, .6, d);
    if (flux < .01) { gl_Position = vec4(0., 0., 2., 1.); return; }
    shine(aStar.rgb * exp(-dustTo(p) * REDDENING), flux);
  }
`;

const NEAR_VERTEX = /* glsl */ `
  ${COMMON_VERTEX}
  attribute vec4 aStar;
  attribute float aPick;
  void main() {
    vec3 cell = fract(position - uEye / ${BOX.toFixed(1)}) - .5;
    vec3 p = uEye + cell * ${BOX.toFixed(1)};
    vec4 m = textureLod(uMap, p.xz * MAP_SCALE + .5, 3.);
    float dense = m.a * exp(-abs(p.y) / uHeights.z) * 7. + m.r * exp(-abs(p.y) / uHeights.y) * 1.1;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    if (aPick > dense || uInside <= 0.) { gl_Position = vec4(0., 0., 2., 1.); return; }
    float d = length(cell) * ${BOX.toFixed(1)};
    vec3 edge = abs(cell);
    // squared: from above the dust the box would lie over the clouds like snow
    float fade = (1. - smoothstep(.36, .5, max(edge.x, max(edge.y, edge.z)))) * smoothstep(.02, .12, d) * uInside * uInside;
    shine(aStar.rgb * exp(-dustTo(p) * REDDENING), aStar.w * uStarLight * fade * 9. / (d * d + .05));
  }
`;

const GLOBULAR_VERTEX = /* glsl */ `
  ${COMMON_VERTEX}
  uniform mat3 uToPattern;
  uniform float uScreen;
  attribute float aSize;
  varying float vSeed;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * view;
    float d = max(-view.z, .05);
    // a globular cluster is 100 – 200 light-years across; from far away that is a point
    float px = .15 * aSize * uScreen * projectionMatrix[1][1] / d;
    vSize = clamp(px, mix(2.4, 1.5, uPlain), 90.);
    gl_PointSize = vSize * uPixels;
    float flux = mix(.55, .2, uInside) * uStarLight / .075;
    vColor = vec3(1., .83, .62) * uFade * flux * exp(-dustTo(uToPattern * position) * REDDENING) * smoothstep(.2, 1., d);
    vSeed = fract(position.x * 13.7 + position.z * 7.3);
  }
`;

const GLOBULAR_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vSize, vSeed;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + vSeed * 91.) * 43758.5453); }
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float r2 = dot(p, p);
    if (r2 > 1.) discard;
    // King-like profile; seen close by it breaks up into stars
    float core = pow(1. + r2 * 26., -1.6) * (1. - r2);
    float close = smoothstep(9., 26., vSize);
    vec2 g = floor(p * vSize * .55);
    float grain = mix(1., .45 + 2.6 * pow(hash(g), 5.), close);
    gl_FragColor = vec4(vColor * core * grain, 1.);
  }
`;

const YOUNG_COLORS = [[0.36, 0.58, 1.3], [0.52, 0.72, 1.2], [0.8, 0.9, 1.05]];
const OLD_COLORS = [[1, 0.84, 0.62], [1.1, 0.66, 0.34], [1.2, 0.44, 0.18]];

/** Random places distributed like one channel of the painted map. */
function mapSampler(samples, size, rnd, weight) {
  const sums = new Float64Array(size * size);
  let total = 0;
  for (let i = 0; i < sums.length; i++) {
    total += Math.max(0, weight(samples, i * 4));
    sums[i] = total;
  }
  return (out) => {
    const u = rnd() * total;
    let lo = 0;
    let hi = sums.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sums[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    out.x = (((lo % size) + rnd()) / size * 2 - 1) * MAP_EXTENT;
    out.z = ((Math.floor(lo / size) + rnd()) / size * 2 - 1) * MAP_EXTENT;
    return out;
  };
}

export function createGalaxyStars({ cfg, uniforms: shared, pixels, samples, sampleSize, count = 30000, near: nearCount = 12000 }) {
  const rnd = createRandom(4711);
  const uniforms = {
    uMap: shared.uMap, uNoise: shared.uNoise, uHeights: shared.uHeights, uEye: shared.uEye,
    uDust: shared.uDust, uInside: shared.uInside, uFade: shared.uFade, uPixels: pixels, uStarLight: { value: STAR_LIGHT },
    uPlain: { value: 0 }, // 1 = every star the same small point, however bright it is
    uScreen: { value: 800 }, uToPattern: { value: new THREE.Matrix3() },
  };
  const material = (vertexShader, fragmentShader) => new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthTest: false, depthWrite: false,
    toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const luminosity = (cap) => Math.min(cap, Math.pow(Math.max(rnd(), 1e-4), -0.85)); // many faint, few bright
  const tint = (palette, out, at, strength) => {
    const a = palette[Math.floor(rnd() * palette.length)];
    const b = palette[Math.floor(rnd() * palette.length)];
    for (let c = 0; c < 3; c++) out[at + c] = (a[c] + b[c]) / 2;
    out[at + 3] = strength;
  };
  const points = (attributes, mat, order) => {
    const geometry = new THREE.BufferGeometry();
    for (const [name, [array, itemSize]] of Object.entries(attributes)) geometry.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
    const object = new THREE.Points(geometry, mat);
    object.frustumCulled = false;
    object.renderOrder = order;
    return object;
  };

  // --- all over the disc ---------------------------------------------------------------------------
  const places = new Float32Array(count * 3);
  const lights = new Float32Array(count * 4);
  const layers = new Float32Array(count);
  const pickYoung = mapSampler(samples, sampleSize, rnd, (s, i) => Math.pow(s[i], 1.25) + 0.4 * s[i + 1]);
  const pickOld = mapSampler(samples, sampleSize, rnd, (s, i) => Math.sqrt(Math.max(0, s[i + 3])) * 0.3);
  const at = { x: 0, z: 0 };
  for (let i = 0; i < count; i++) {
    const young = i % 4 !== 0;
    (young ? pickYoung : pickOld)(at);
    places[i * 3] = at.x;
    places[i * 3 + 1] = Math.log(Math.max(rnd(), 1e-4)) * (rnd() < 0.5 ? -1 : 1); // exponential layer, in scale heights
    places[i * 3 + 2] = at.z;
    layers[i] = young ? 0 : 1;
    tint(young && rnd() > 0.06 ? YOUNG_COLORS : OLD_COLORS, lights, i * 4, luminosity(70) * (young ? 1 : 0.7));
  }
  const disc = points({ position: [places, 3], aStar: [lights, 4], aHeight: [layers, 1] }, material(DISC_VERTEX, STAR_FRAGMENT), -4);

  // --- the repeating field around the eye -----------------------------------------------------------
  const cells = new Float32Array(nearCount * 3);
  const nearLights = new Float32Array(nearCount * 4);
  const picks = new Float32Array(nearCount);
  for (let i = 0; i < nearCount; i++) {
    for (let c = 0; c < 3; c++) cells[i * 3 + c] = rnd();
    picks[i] = rnd();
    tint(rnd() < 0.6 ? YOUNG_COLORS : OLD_COLORS, nearLights, i * 4, luminosity(160));
  }
  const near = points({ position: [cells, 3], aStar: [nearLights, 4], aPick: [picks, 1] }, material(NEAR_VERTEX, STAR_FRAGMENT), -3);

  // --- the halo --------------------------------------------------------------------------------------
  const halo = generateGlobularClusters(cfg);
  const globulars = points({ position: [halo.positions, 3], aSize: [halo.sizes, 1] }, material(GLOBULAR_VERTEX, GLOBULAR_FRAGMENT), -4);

  return {
    disc,
    near,
    globulars,
    uniforms,
    /** `exposure` 0 … 1 dims them all */
    update(eye, height, toPattern, exposure) {
      uniforms.uStarLight.value = STAR_LIGHT * exposure;
      near.visible = shared.uInside.value > 0;
      uniforms.uScreen.value = height / Math.max(pixels.value, 0.1);
      uniforms.uToPattern.value.setFromMatrix4(toPattern);
    },
    dispose() {
      for (const object of [disc, near, globulars]) {
        object.geometry.dispose();
        object.material.dispose();
      }
    },
  };
}
