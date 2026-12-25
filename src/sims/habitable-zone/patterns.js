/**
 * Everything fractured, frozen or molten on the planet that does not change by itself, drawn once
 * into a cube map: 27-cell searches are far too expensive for every pixel of every frame, and the
 * mip levels of a texture keep fine cracks from flickering when they get thinner than a pixel.
 *
 *   R  ice: 0.5 smooth, darker = open cracks, brighter = the ridges pushed up beside them
 *   G  sea ice: how early a floe freezes, 0 … 1 (gaps between the floes last)
 *   B  mottling, fractal noise from 1/4 of the globe down to 1/250
 *   A  crust on magma: 0 = closed and cold … 1 = the middle of an open seam
 *
 * A quarter of a face is drawn per call, so the work can be spread over 24 frames.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const FRAGMENT = /* glsl */ `
  uniform int uFace;
  varying vec2 vUv;

  vec3 random(ivec3 cell, uint seed) {
    uvec3 v = (uvec3(cell + 4096) + uvec3(seed, seed * 7u, seed * 13u)) * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return vec3(v >> 8) * (1. / 16777216.);
  }
  float wave(vec3 p, uint seed) { // gradient noise, about −0.8 … 0.8
    ivec3 i = ivec3(floor(p));
    vec3 f = fract(p);
    vec3 u = f * f * f * (f * (f * 6. - 15.) + 10.);
    float v[8];
    for (int k = 0; k < 8; k++) {
      ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2);
      v[k] = dot(random(i + o, seed) * 2. - 1., f - vec3(o));
    }
    return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
  }
  float waves(vec3 p, int octaves, uint seed) {
    float sum = 0., a = .6;
    for (int i = 0; i < octaves; i++) {
      sum += a * wave(p, seed + uint(i) * 17u);
      p = p * 2.03 + vec3(3.1, 1.7, 5.3);
      a *= .54;
    }
    return sum;
  }
  vec3 bend(vec3 p, uint seed) { return vec3(waves(p, 3, seed), waves(p, 3, seed + 101u), waves(p, 3, seed + 202u)); }

  // Voronoi cells in space, cut by the sphere: plates of every size that meet in T and Y junctions.
  // x: distance to the nearest wall, y: distance to the centre, z: a number per cell, w: one per wall
  vec4 cells(vec3 p, uint seed) {
    ivec3 base = ivec3(floor(p));
    vec3 f = fract(p);
    ivec3 home = ivec3(0);
    vec3 toHome = vec3(0.);
    float best = 9.;
    for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec3 o = ivec3(i, j, k);
      vec3 r = vec3(o) + random(base + o, seed) - f;
      float d = dot(r, r);
      if (d < best) { best = d; toHome = r; home = o; }
    }
    float self = random(base + home, seed + 31u).x;
    float wall = 9., gate = 0.;
    for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec3 o = home + ivec3(i, j, k);
      vec3 r = vec3(o) + random(base + o, seed) - f;
      vec3 between = r - toHome;
      float len = dot(between, between);
      if (len < 1e-5) continue;
      float d = dot(.5 * (toHome + r), between) / sqrt(len);
      if (d < wall) { wall = d; gate = fract(self + random(base + o, seed + 31u).x); }
    }
    return vec4(wall, sqrt(best), self, gate);
  }

  void main() {
    vec2 c = vUv * 2. - 1.;
    vec3 p = uFace == 0 ? vec3(1., -c.y, -c.x) : uFace == 1 ? vec3(-1., -c.y, c.x)
           : uFace == 2 ? vec3(c.x, 1., c.y) : uFace == 3 ? vec3(c.x, -1., -c.y)
           : uFace == 4 ? vec3(c.x, -c.y, 1.) : vec3(-c.x, -c.y, -1.);
    p = normalize(p);
    vec3 soft = bend(p * 2.3, 11u);
    vec3 crisp = bend(p * 11., 23u);
    float mottle = waves(p * 3.6, 7, 41u);

    // --- ice: long fractures that run for thousands of kilometres, and a net of shorter ones that
    // gathers in the weak places. All of them get thinner towards their ends instead of just stopping.
    float crack = 0., ridge = 0.;
    vec3 q = normalize(p + soft * .26 + crisp * .014);
    for (int i = 0; i < 30; i++) {
      vec3 a = normalize(random(ivec3(i, 7, 3), 5u) * 2. - 1.);
      vec3 b = random(ivec3(i, 2, 9), 6u);
      float d = abs(dot(q, a) - (b.x - .5) * 1.2);
      float reach = smoothstep(-.10, .22, wave(p * 1.5 + a * 9., 51u) + (b.y - .5) * .3);
      float width = mix(.0012, .0052, b.z * b.z * b.z) * reach;
      crack = max(crack, smoothstep(0., .0012, width) * smoothstep(width * 1.6, width * .4, d));
      ridge = max(ridge, reach * exp(-pow((d - width * 3.2 - .001) / (width * 1.4 + .0012), 2.)));
    }
    float weak = waves(p * 2.1 + 3.7, 4, 91u);           // where the ice is under tension
    vec4 big = cells(p * 2.7 + soft * .42 + crisp * .04, 61u);
    vec4 fine = cells(p * 8.5 + soft * .5 + crisp * .12, 62u);
    float widthA = .015 * smoothstep(-.25, .45, weak + (big.w - .5) * .7);
    float widthB = .026 * smoothstep(-.02, .55, weak + (fine.w - .5) * .7);
    float netA = smoothstep(0., .005, widthA) * smoothstep(widthA + .002, widthA * .25, big.x);
    float netB = smoothstep(0., .010, widthB) * smoothstep(widthB + .004, widthB * .25, fine.x) * .75;
    crack = max(crack, max(netA * .92, netB));
    ridge = max(ridge, smoothstep(.002, .012, widthA) * exp(-pow((big.x - widthA * 1.7 - .004) / .008, 2.)) * .6);
    float ice = .5 + .36 * ridge * (1. - crack) - .5 * crack;

    // --- sea ice near its edge: large floes, small floes between them, slush last --------------------
    vec4 floe = cells(p * 15. + crisp * .30, 71u);
    vec4 brash = cells(p * 38. + crisp * .55, 72u);
    float rank = mix(.05, .70, floe.z) + mottle * .22;
    float gap = smoothstep(.10, .03, floe.x);
    float small = mix(.45, .95, brash.z) + smoothstep(.12, .03, brash.x) * .2;
    rank = clamp(mix(rank, max(rank, small), gap), 0., 1.);

    // --- crust on the magma: rafts of every size. Light is lost with the distance from a seam, so each
    // one is a thin bright core in a wide red margin; where hot rock wells up the crust is torn open.
    vec4 raft = cells(p * 3.4 + soft * .75 + crisp * .20, 81u);
    vec4 piece = cells(p * 8.6 + soft * 1.1 + crisp * .34, 82u);
    vec4 chip = cells(p * 24. + soft * 1.9 + crisp * .55, 83u);
    float well = waves(p * 2.4 + soft * .5 + 8.1, 6, 84u);
    float torn = smoothstep(-.12, .55, well);
    float seams = .95 * exp(-raft.x / mix(.022, .075, torn));
    seams = 1. - (1. - seams) * (1. - .80 * smoothstep(.30, .75, piece.w + torn * .55) * exp(-piece.x / mix(.020, .070, torn)));
    seams = 1. - (1. - seams) * (1. - .55 * smoothstep(.45, .85, chip.w * .6 + torn * .6) * exp(-chip.x / .055));
    float open = 1. - (1. - seams) * (1. - .62 * smoothstep(.12, .62, well + mottle * .5));

    gl_FragColor = vec4(ice, rank, clamp(.5 + .62 * mottle, 0., 1.), clamp(open, 0., 1.));
  }
`;

/** @returns {{ texture: THREE.CubeTexture, ready: boolean, step(renderer: THREE.WebGLRenderer): boolean, dispose(): void }} */
export function createPatterns(size) {
  const target = new THREE.WebGLCubeRenderTarget(size, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    colorSpace: THREE.NoColorSpace, depthBuffer: false, anisotropy: 4,
  });
  const material = new THREE.ShaderMaterial({
    uniforms: { uFace: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: FRAGMENT, depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
  });
  const quad = new FullScreenQuad(material);
  const half = size / 2;
  target.scissorTest = true;
  let part = 0;

  return {
    texture: target.texture,
    get ready() {
      return part >= 24;
    },
    /** Draw the next part; false when there is nothing left to do. */
    step(renderer) {
      if (part >= 24) return false;
      const before = renderer.getRenderTarget();
      const { autoClear } = renderer;
      const face = part >> 2;
      renderer.autoClear = false;
      target.scissor.set((part & 1) * half, ((part >> 1) & 1) * half, half, half);
      target.texture.generateMipmaps = part === 23;
      material.uniforms.uFace.value = face;
      renderer.setRenderTarget(target, face);
      quad.render(renderer);
      renderer.setRenderTarget(before);
      renderer.autoClear = autoClear;
      part++;
      return true;
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.dispose();
    },
  };
}
