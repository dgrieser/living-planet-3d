/**
 * What the volumetric Milky Way is made of, painted once on the GPU:
 *
 *  - the disc map: seen from the galactic pole, in the frame of the spiral pattern
 *      R  light of young stars – arms, star clouds, associations, clusters
 *      G  H II regions, the red glow of gas around new-born stars
 *      B  dust, as visual optical depth straight through the disc
 *      A  light of old stars – the smooth disc and the thin outer bar
 *    R, G and A are face-on surface brightness (1 ≈ white paper in the HDR pipeline).
 *  - a small tiling 3D noise that breaks the map up along the third axis and adds the detail the
 *    map is too coarse for when the camera flies into it. Small on purpose: at 64³ it fits into the
 *    cache of the GPU, at 96³ it does not and a ray through the disc costs almost three times as much.
 *
 * The arms are those of ./model.js – same phases, same pitch, same spur – so labels, zones and the
 * Sun sit where the picture says they do. Everything on top (warps, star clouds, lanes, spurs) is
 * noise wound up by differential rotation: rotating the noise's coordinates by an angle that grows
 * with log r shears round blobs into trailing filaments of one constant pitch, like the real thing.
 */
import * as THREE from 'three';
import { armAzimuth, barAngle, spiralK } from './model.js';

/** Half the width of the square the disc map covers, in kly. */
export const MAP_EXTENT = 56;
const TILE_CELLS = 64; // period of the 2D noise
const SAMPLES = 512; // resolution of the copy the star positions are drawn from

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * .5 + .5;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

const NOISE_GLSL = /* glsl */ `
  // integer hash (PCG): the same galaxy on every GPU, unlike fract(sin())
  uvec3 pcg(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
  }
  vec3 rand(ivec2 cell, int seed) { return vec3(pcg(uvec3(ivec3(cell + 32768, seed)))) / 4294967295.; }
`;

// Plain gradient noise, painted once and read many times: a texture fetch is far cheaper to run,
// and above all to compile, than evaluating the noise a hundred times per texel of the map.
const TILE_FRAGMENT = /* glsl */ `
  precision highp float;
  precision highp int;
  varying vec2 vUv;
  uniform int uSeed;
  ${NOISE_GLSL}
  float grad(ivec2 cell, vec2 d) {
    float a = 6.2831853 * rand(cell & (int(TILE_CELLS) - 1), uSeed).x;
    return dot(vec2(cos(a), sin(a)), d);
  }
  void main() {
    vec2 p = vUv * TILE_CELLS;
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
    float n = mix(
      mix(grad(i, f), grad(i + ivec2(1, 0), f - vec2(1., 0.)), u.x),
      mix(grad(i + ivec2(0, 1), f - vec2(0., 1.)), grad(i + ivec2(1, 1), f - 1.), u.x), u.y);
    gl_FragColor = vec4(n, 0., 0., 1.);
  }
`;

const MAP_FRAGMENT = /* glsl */ `
  precision highp float;
  precision highp int;
  varying vec2 vUv;
  uniform vec4 uArms[ARMS];       // phase, half-width (kly), weight, major
  uniform vec4 uSpur;
  uniform vec2 uSpurRange;
  uniform vec2 uHome;          // where the Sun is
  uniform vec2 uBar;
  uniform float uExtent, uPitch, uScale, uStart;
  ${NOISE_GLSL}

  uniform sampler2D uTile;
  // gradient noise, standard deviation about 1/4; every seed reads another part of the tile
  float noise(vec2 p, int seed) {
    return textureLod(uTile, p / TILE_CELLS + fract(float(seed) * vec2(.7548777, .5698403)), 0.).r;
  }
  const mat2 TURN = mat2(1.62, 1.18, -1.18, 1.62);
  // fractal noise scaled to unit variance
  float fbm(vec2 p, int seed, int octaves, float gain) {
    float sum = 0., amp = 1., power = 0.;
    for (int i = 0; i < octaves; i++) {
      sum += amp * noise(p, seed + i);
      power += amp * amp;
      amp *= gain;
      p = TURN * p + 3.7;
    }
    return 4. * sum / sqrt(power);
  }
  // thin bright filaments where the noise changes its sign; 0 … 1
  float ridge(vec2 p, int seed, int octaves) {
    float sum = 0., amp = .5, carry = 1.;
    for (int i = 0; i < octaves; i++) {
      float n = 1. - min(1., 3.1 * abs(noise(p, seed + i)));
      n *= n;
      sum += n * amp * carry;
      carry = clamp(n * 1.6, 0., 1.);
      amp *= .55;
      p = TURN * p + 5.1;
    }
    return sum;
  }
  mat2 spin(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
  // Fractal noise in a differentially rotating disc. Large complexes live long enough to be wound up
  // into arcs, small clouds are gone before that: the shear fades from octave to octave.
  float shear(vec2 p, float lr, float wavelength, float amount, int seed, int octaves, float gain) {
    float sum = 0., amp = 1., power = 0., f = 1. / wavelength;
    for (int i = 0; i < octaves; i++) {
      sum += amp * noise(spin(lr * amount + float(i) * 1.7) * p * f + float(i) * 4.3, seed + i);
      power += amp * amp;
      amp *= gain;
      f *= 2.03;
      amount *= .68;
    }
    return 4. * sum / sqrt(power);
  }
  vec2 drift(vec2 p, int seed, int octaves) { return vec2(fbm(p, seed, octaves, .5), fbm(p, seed + 40, octaves, .5)); }
  // No real arm is a perfect spiral: bend them on the scale of the gaps, then of the arms themselves.
  vec2 bends(vec2 p) { return smoothstep(4., 17., length(p)) * (.66 * drift(p / 17., 1, 2) + .30 * drift(p / 5.5, 5, 2)); }
  float wrap(float a) { return mod(a + 3.14159265, 6.2831853) - 3.14159265; }
  float gauss(float x) { return exp(-.5 * x * x); }

  // Compact sources scattered on a jittered grid: many faint, few bright.
  float knots(vec2 p, float share, int seed) {
    ivec2 i = ivec2(floor(p - .5));
    vec2 f = p - vec2(i);
    float sum = 0.;
    for (int k = 0; k < 4; k++) {
      ivec2 c = ivec2(k & 1, k >> 1);
      vec3 a = rand(i + c, seed);
      vec3 b = fract(a.zxy * 97.31 + a.yzx * 13.7);
      vec2 d = vec2(c) + a.xy - f;
      float size = mix(.055, .26, b.x * b.x);
      sum += step(a.z, share) * (.25 + 2.2 * b.y * b.y * b.y) * exp(-dot(d, d) / (size * size));
    }
    return sum;
  }

  void main() {
    vec2 p = (vUv * 2. - 1.) * uExtent;
    float R = length(p);
    float bar1 = dot(p, uBar), bar2 = dot(p, vec2(-uBar.y, uBar.x)); // along and across the bar

    vec2 home = p - uHome; // only the Orion spur must not be bent away from the Sun
    vec2 q = p + bends(p) - bends(uHome) * exp(-dot(home, home) / 60.);
    float r = max(length(q), .4);
    float lr = log(r);
    float wind = atan(q.y, q.x) + lr / uPitch; // constant along an arm
    vec2 swirl = .20 * drift(q / 1.9, 11, 3);
    vec2 eddy = q + 1.5 * swirl;
    vec2 open = spin(lr * 1.25) * (q + 1.2 * swirl); // spurs and feathers: a far more open pitch

    float clump = shear(q + swirl, lr, 6.5, 2.6, 21, 6, .72);  // star clouds, the big ones drawn out along the arms
    float grain = fbm(eddy / 1.15, 31, 5, .7);
    float patch1 = fbm(p / 11., 41, 2, .5);
    float gas = shear(q + 1.6 * swirl, lr, 5.2, 2.4, 101, 7, .74);
    float thick = exp(.75 * gas - .28);

    float ridgeLight = 0., broad = 0., birth = 0., lanes = 0., reach = 0., local = 0., nurseries = 0.;
    float wobble = .24 * shear(q, lr, 4.4, 1.8, 51, 5, .62);
    float strand = shear(q + swirl, lr, 7., 2.2, 61, 4, .62);
    for (int i = 0; i <= ARMS; i++) {
      vec4 arm = i < ARMS ? uArms[i] : uSpur;
      bool spur = i == ARMS;
      // distance from the ridge of the arm, positive on its outer (convex) side
      float d = r * wrap(wind - arm.x) * sin(atan(uPitch));
      float major = arm.w;
      float on = spur ? smoothstep(uSpurRange.x + 1., uSpurRange.x + 4., r) * (1. - smoothstep(uSpurRange.y - 4.5, uSpurRange.y - 1., r))
        : smoothstep(uStart * mix(.78, .92, major), uStart * mix(1.12, 1.12, major), r) * (1. - .55 * (1. - major) * smoothstep(26., 44., r));
      float w = arm.y * (.62 + .0105 * r);
      // an arm is a chain of star-forming complexes, not a hose
      float beat = exp(.55 * fbm(vec2(lr * 5.2 + float(i) * 7.3, float(i) * 3.1 + .5), 71, 3, .7) - .15);
      float a = arm.z * on * beat;
      if (spur) {
        // short, but where it is it shines like a big arm (Xu et al. 2016) – with two nurseries like Cygnus X and Vela
        a = 2.1 * on * max(beat, .85);
        local = on * gauss(d / (1.6 * w));
        float along = (r - length(uHome)) / sin(atan(uPitch));
        nurseries = gauss(length(vec2(along + 5., d - .15)) / .34) + .7 * gauss(length(vec2(along - 5.5, d + .1)) / .27);
      }
      // gas is compressed on the inner edge, the stars born there drift outward through the arm
      ridgeLight += a * (d < 0. ? gauss(d / (.58 * w)) : mix(gauss(d / (1.1 * w)), exp(-d / (1.5 * w)), .5));
      broad += arm.z * on * gauss((d - .3 * w) / (2.4 * w));
      birth += a * gauss((d - .02 * w) / (.55 * w));
      float lane = d + .90 * w + wobble * (1. + .02 * r);
      float slim = (.15 + .0055 * r) * (spur ? .8 : 1.) * (1. + .35 * clamp(gas, -1.5, 1.5));
      float cut = arm.z * on * (spur ? .3 : 1.) * smoothstep(50., 27., r);
      lanes += cut * (gauss(lane / slim) * clamp(.75 + .55 * strand, .12, 1.8)
        + .5 * gauss((lane - .42 - .012 * r) / slim) * smoothstep(-.3, 1.3, -strand + .5 * gas));
      reach += cut * smoothstep(-1.2 * w, -.7 * w, d) * (1. - smoothstep(1. * w, 3.4 * w, d));
    }

    float ends = 1. - smoothstep(30., 54., R + 2.6 * patch1);
    ends *= ends;
    vec2 barred = vec2(bar1, bar2);
    float oval = length(barred / (uStart * vec2(.98, .66)));     // the region the bar has swept
    float inner = smoothstep(.72, 1.12, oval);

    // ---- dust ---------------------------------------------------------------------------------
    float feather = ridge(open / 2.7, 81, 5);
    float web = ridge(eddy / 3.6 + 1.2 * swirl, 91, 6);
    float spread = exp(-max(R - 9., 0.) / 17.) * inner * ends;
    float dust = 2.7 * lanes * (.25 + .8 * thick) * (.3 + .7 * exp(-max(R - 12., 0.) / 24.));
    dust += spread * (2.4 * reach * smoothstep(.32, .95, feather) * thick
      + 1.15 * smoothstep(.36, 1., web) * thick * (.35 + 1.1 * broad)
      + .20 * thick * thick);
    dust *= 1. - .8 * local; // the lanes of its big neighbours pass the spur by
    // the bar: two lanes on its leading edges, curling into a ring around the nucleus
    float side = sign(bar1), s = abs(bar1), t = bar2 * side, along = s / uStart;
    float veins = ridge(p / 1.7 + .8 * swirl, 111, 5);
    float barGas = fbm(vec2(s * .55, side * 3.) + p * .3, 113, 4, .6);
    float bend = 1.85 * smoothstep(-.12, .52, along) + .25 * along - .5 * smoothstep(.85, 1.08, along);
    float across = t - bend - .20 * barGas - .05 * grain;
    float barLane = (gauss(across / (.17 + .022 * s)) + .3 * gauss((across + .5) / .2)) * smoothstep(.6, 5.5, s) * (1. - smoothstep(.92, 1.14, along));
    dust += 3.4 * barLane * clamp(.75 + .5 * barGas, .25, 1.6);
    // feathers that feed the lanes from the leading side
    dust += (1. - inner) * .7 * smoothstep(.5, 1.1, veins) * smoothstep(.2, 2.5, abs(across)) * (1. - smoothstep(1.5, 5.5, abs(across)))
      * smoothstep(1.02, .7, along);
    float ring = length(barred * vec2(1., 1.2));
    dust += .9 * gauss((ring - 1.2 + .1 * grain) / .17) * (.4 + veins);

    // ---- young stars --------------------------------------------------------------------------
    float youth = .46 * exp(-R / 32.) + 1.0 * exp(-R / 13.);
    float clouds = exp(.66 * clump + .46 * grain - .33);            // lognormal, like turbulence makes it
    float mottled = exp(.45 * grain + .45 * clump - .2);
    float young = ridgeLight * (.16 + 1.05 * clouds)
      + .20 * broad * mottled
      + .42 * reach * smoothstep(.22, 1., ridge(open / 3.1 + 3.3, 121, 4)) * mottled
      + .022 * mottled * (1. + .5 * patch1);
    // the 3-kpc arms, a faint oval of younger stars around the bar
    young += .15 * gauss((oval - 1. + .07 * clump) / .09) * mottled * smoothstep(1., 5., abs(bar2)) * smoothstep(-.6, .9, clump);
    // gas piles up at the ends of the bar: there it breaks up into the clusters the arms begin with
    float tips = gauss((along - 1.02 + .05 * clump) / .10) * gauss(bar2 / 1.9);
    young += .7 * tips * clouds;
    float hot = birth * (.3 + .7 * clouds) + .22 * reach * smoothstep(.5, 1., feather);
    vec2 k = q + .5 * swirl;
    float clusters = knots(k * .95, .5, 131) + .8 * knots(k * 2.1 + 7., .5, 133) + .6 * knots(k * 4.7 + 3., .5, 135);
    young += hot * clusters * .85;
    young *= youth * max(inner, .5 * smoothstep(.8, 1.2, oval)) * ends;
    young *= 1. - .6 * smoothstep(.4, 2.2, dust);                  // the lanes have yet to form their stars

    // ---- H II regions -------------------------------------------------------------------------
    vec2 h = k + .10 * drift(q / .55, 141, 2);
    float hii = birth * (2.6 * knots(h * .62 + 2., .42, 151) + 2.0 * knots(h * 1.4 + 5., .45, 153))
      + .45 * reach * smoothstep(.45, 1., feather) * knots(h * 1.2 + 8., .34, 155);
    hii += .05 * birth * clouds;
    hii *= (.35 + .65 * exp(.5 * grain)) * youth * inner * ends;
    hii += .12 * gauss((ring - 1.4) / .22) * knots(p * 1.4, .5, 157) + .9 * tips * knots(h * 1.1 + 3., .45, 159) + .8 * nurseries;

    // ---- old stars ----------------------------------------------------------------------------
    // the bar has swept the disc beside it clean of gas and, in part, of light
    float swept = 1. - .86 * (1. - smoothstep(.75, 1.2, oval)) * smoothstep(1.5, 3.4, abs(bar2));
    float old = .85 * exp(-R / uScale) * swept * (1. + .5 * broad) * exp(.10 * clump) + .014 * exp(-R / 17.);
    old *= ends;
    // ... and the thin outer bar: blunt, and ragged where it hands over to the arms
    float body = pow(pow(along * 1.02, 3.5) + pow(abs(bar2) / 1.55, 3.5), 1. / 3.5);
    old += .34 * exp(-1.1 * body * body * body) * (1. - smoothstep(.62, 1.05, along) * clamp(.45 - .5 * clump, 0., .9));

    gl_FragColor = vec4(max(vec3(young, hii, dust), 0.), old);
  }
`;

const VOLUME_FRAGMENT = /* glsl */ `
  precision highp float;
  precision highp int;
  varying vec2 vUv;
  uniform float uSlice;
  ${NOISE_GLSL}
  vec3 dir(ivec3 c, int period, int seed) {
    c = ((c % period) + period) % period;
    vec3 u = vec3(pcg(uvec3(c + ivec3(seed * 97, seed * 31, seed * 57)))) / 4294967295. * 2. - 1.;
    return u / max(length(u), .2);
  }
  float noise3(vec3 p, int period, int seed) {
    ivec3 i = ivec3(floor(p));
    vec3 f = fract(p), u = f * f * f * (f * (f * 6. - 15.) + 10.);
    float n[8];
    for (int k = 0; k < 8; k++) {
      ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2);
      n[k] = dot(dir(i + o, period, seed), f - vec3(o));
    }
    return mix(mix(mix(n[0], n[1], u.x), mix(n[2], n[3], u.x), u.y), mix(mix(n[4], n[5], u.x), mix(n[6], n[7], u.x), u.y), u.z);
  }
  void main() {
    vec3 p = vec3(vUv, uSlice);
    vec3 w = vec3(noise3(p * 4., 4, 1), noise3(p * 4., 4, 2), noise3(p * 4., 4, 3)) * .11;
    float cloud = 0., vein = 0., a = 1., carry = 1.;
    int period = 4;
    for (int i = 0; i < 3; i++) {
      float f = float(period);
      cloud += a * noise3((p + w) * f, period, 11 + i);
      float n = 1. - min(1., 2.6 * abs(noise3((p + w * 1.4) * f, period, 21 + i)));
      n *= n;
      vein += a * n * carry;
      carry = clamp(1.5 * n, 0., 1.);
      a *= .62;
      period *= 2;
    }
    gl_FragColor = vec4(clamp(.5 + .64 * cloud, 0., 1.), clamp(vein * .74, 0., 1.), 0., 1.);
  }
`;

/** Uniforms that describe the arms and the bar of ./model.js to a shader. */
export function armUniforms(cfg) {
  const k = spiralK(cfg);
  const bar = barAngle(cfg);
  const describe = (arm) => new THREE.Vector4(armAzimuth(1, arm, cfg), arm.widthKly, arm.weight, arm.major ? 1 : 0);
  return {
    uArms: { value: cfg.arms.map(describe) },
    uSpur: { value: describe(cfg.spur) },
    uSpurRange: { value: new THREE.Vector2(cfg.spur.fromKly, cfg.spur.toKly) },
    uBar: { value: new THREE.Vector2(Math.cos(bar), Math.sin(bar)) },
    uPitch: { value: k },
    uScale: { value: cfg.discScaleLengthKly },
    uStart: { value: cfg.armStartKly },
    uExtent: { value: MAP_EXTENT },
    uHome: { value: new THREE.Vector2(Math.cos(cfg.sunAzimuth), Math.sin(cfg.sunAzimuth)).multiplyScalar(cfg.sun.radiusKly) },
  };
}

/** One triangle that covers the screen, with its own scene and camera. */
export function createScreenPass() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false;
  const camera = new THREE.Camera();
  return {
    geometry,
    render(renderer, material, target, layer = 0) {
      mesh.material = material;
      renderer.setRenderTarget(target, layer);
      renderer.render(mesh, camera);
    },
    dispose: () => geometry.dispose(),
  };
}

export const screenMaterial = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({
  vertexShader: VERTEX, fragmentShader, uniforms, defines,
  depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
});

/**
 * Paint the disc map and the 3D noise. Takes a few tens of milliseconds, once.
 * @returns {{ map: THREE.WebGLRenderTarget, noise: THREE.WebGL3DRenderTarget, samples: Float32Array,
 *             sampleSize: number, dispose: () => void }}
 */
export function bakeGalaxy(renderer, cfg, { mapSize = 2048, noiseSize = 64, anisotropy = 8, seed = 4 } = {}) {
  const previous = renderer.getRenderTarget();
  const { autoClear } = renderer;
  renderer.autoClear = false;
  const pass = createScreenPass();

  const tile = new THREE.WebGLRenderTarget(TILE_CELLS * 16, TILE_CELLS * 16, {
    type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  });
  const cells = { TILE_CELLS: TILE_CELLS.toFixed(1) };
  const tileMaterial = screenMaterial(TILE_FRAGMENT, { uSeed: { value: seed } }, cells);
  pass.render(renderer, tileMaterial, tile);
  tileMaterial.dispose();

  const map = new THREE.WebGLRenderTarget(mapSize, mapSize, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    anisotropy: Math.min(anisotropy, renderer.capabilities.getMaxAnisotropy()),
  });
  const mapMaterial = screenMaterial(MAP_FRAGMENT, { ...armUniforms(cfg), uTile: { value: tile.texture } }, { ARMS: cfg.arms.length, ...cells });
  pass.render(renderer, mapMaterial, map);

  // the same picture once more, small enough to read back: the resolved stars are drawn from it
  // (some phones draw into half floats only: those are read as they are and converted here)
  const wide = renderer.extensions.has('EXT_color_buffer_float');
  const small = new THREE.WebGLRenderTarget(SAMPLES, SAMPLES, { type: wide ? THREE.FloatType : THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false });
  const pixels = new (wide ? Float32Array : Uint16Array)(SAMPLES * SAMPLES * 4);
  pass.render(renderer, mapMaterial, small);
  renderer.readRenderTargetPixels(small, 0, 0, SAMPLES, SAMPLES, pixels);
  const samples = wide ? pixels : Float32Array.from(pixels, (half) => THREE.DataUtils.fromHalfFloat(half));
  small.dispose();
  tile.dispose();
  mapMaterial.dispose();

  const noise = new THREE.WebGL3DRenderTarget(noiseSize, noiseSize, noiseSize, { depthBuffer: false });
  noise.texture.format = THREE.RGFormat;
  noise.texture.wrapS = noise.texture.wrapT = noise.texture.wrapR = THREE.RepeatWrapping;
  noise.texture.minFilter = THREE.LinearMipmapLinearFilter;
  noise.texture.magFilter = THREE.LinearFilter;
  const noiseMaterial = screenMaterial(VOLUME_FRAGMENT, { uSlice: { value: 0 } });
  for (let i = 0; i < noiseSize; i++) {
    noiseMaterial.uniforms.uSlice.value = (i + 0.5) / noiseSize;
    noise.texture.generateMipmaps = i === noiseSize - 1; // once, when every slice is there
    pass.render(renderer, noiseMaterial, noise, i);
  }
  noiseMaterial.dispose();

  pass.dispose();
  renderer.autoClear = autoClear;
  renderer.setRenderTarget(previous);
  return {
    map,
    noise,
    samples,
    sampleSize: SAMPLES,
    dispose() {
      map.dispose();
      noise.dispose();
    },
  };
}
