/**
 * Linear HDR render pipeline shared by the simulations.
 *
 * The scene is drawn in *linear light* into a multisampled half-float buffer, so a star can be
 * a hundred times brighter than the ground it lights. From there:
 *
 *   scene (MSAA, HDR)  →  glare (energy-preserving blur pyramid)  →  exposure, filmic curve,
 *   vignette, dither  →  canvas  →  labels on top, at the full resolution of the screen
 *
 * What that means for a material: write linear radiance to gl_FragColor and leave tone mapping and
 * the sRGB curve alone (`#include <colorspace_fragment>` turns into a no-op in here). White paper
 * in sunlight is about 1; light sources go far above it and get their glow from the pyramid.
 *
 * Camera layers: GUIDE_LAYER holds orbit lines, axes and other drawn helpers (part of the scene, so
 * planets hide them); LABEL_LAYER holds text and markers that are drawn after the tone curve and
 * therefore keep their exact colours and stay sharp whatever the scene's resolution is.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GUIDE_LAYER, LABEL_LAYER } from './layers.js';

export { GUIDE_LAYER, LABEL_LAYER };

const LEVELS = 6; // blur pyramid, every level half the size of the one before
const GLARE_PIXELS = 324000; // maximum area of the first glow level
const GLARE_WEIGHT = 0.06; // how much a very bright pixel is held back there, see DOWN_FRAGMENT

const PASS_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

// A broken pixel (0/0 in some material) must not flood the whole pyramid, an infinite one neither:
// half floats end at 65504. The bvec form of mix() selects, it does not calculate with the NaN.
// Without float buffers the scene arrives in 8 bits that end at 1: guess the light above it.
const READ_GLSL = /* glsl */ `
  vec3 sane(vec3 c) {
    c = mix(vec3(0.), min(c, 6e4), greaterThanEqual(c, vec3(0.)));
    #ifdef LDR
      float peak = smoothstep(.9, 1., max(c.r, max(c.g, c.b)));
      c *= 1. + 9. * peak * peak;
    #endif
    return c;
  }
`;

// A tent of two output pixels' width. Neighbouring tents add up to one everywhere, so the glow of a small
// source keeps its strength while the source moves across the grid – no shimmer. Halving takes four
// bilinear taps ([1 3 3 1]²); the first step can be up to 4 : 1 and then takes sixteen.
const DOWN_FRAGMENT = /* glsl */ `
  uniform sampler2D uSource;
  uniform vec2 uTexel; // of the target
  uniform int uMode;   // 0 inside the pyramid, 1 first step up to 2.3 : 1, 2 first step beyond
  varying vec2 vUv;
  ${READ_GLSL}
  vec4 tap(float x, float y) {
    vec3 c = sane(texture2D(uSource, vUv + uTexel * vec2(x, y)).rgb);
    // single hot pixels (sparks, city lights) count a little less, which keeps them from blinking
    return vec4(c, 1.) / (1. + ${GLARE_WEIGHT.toFixed(2)} * max(c.r, max(c.g, c.b)));
  }
  void main() {
    if (uMode == 0) {
      vec3 sum = texture2D(uSource, vUv + uTexel * vec2(-.375, -.375)).rgb + texture2D(uSource, vUv + uTexel * vec2(.375, -.375)).rgb
        + texture2D(uSource, vUv + uTexel * vec2(-.375, .375)).rgb + texture2D(uSource, vUv + uTexel * vec2(.375, .375)).rgb;
      gl_FragColor = vec4(sum * .25, 1.);
      return;
    }
    vec4 sum;
    if (uMode == 1) {
      sum = tap(-.375, -.375) + tap(.375, -.375) + tap(-.375, .375) + tap(.375, .375);
    } else {
      sum = 9. * (tap(-.25, -.25) + tap(.25, -.25) + tap(-.25, .25) + tap(.25, .25));
      sum += 3. * (tap(-.75, -.25) + tap(-.75, .25) + tap(.75, -.25) + tap(.75, .25));
      sum += 3. * (tap(-.25, -.75) + tap(.25, -.75) + tap(-.25, .75) + tap(.25, .75));
      sum += tap(-.75, -.75) + tap(.75, -.75) + tap(-.75, .75) + tap(.75, .75);
    }
    gl_FragColor = vec4(sum.rgb / sum.a, 1.);
  }
`;

// All levels in one pass, the small ones enlarged with cubic B-splines (four bilinear taps): perfectly
// smooth halos, and a tile-based phone GPU changes its render target five times less.
const COMBINE_FRAGMENT = /* glsl */ `
  ${Array.from({ length: LEVELS }, (_, i) => `uniform sampler2D uLevel${i};`).join('\n  ')}
  uniform vec2 uSize[${LEVELS}];
  uniform float uWeight[${LEVELS}];
  varying vec2 vUv;
  vec3 enlarge(sampler2D level, vec2 size) {
    vec2 p = vUv * size - .5, i = floor(p), f = p - i, g = 1. - f;
    vec2 w0 = g * g * g / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6.;
    vec2 near = w0 + w1, far = 1. - near;
    vec2 a = (i - .5 + w1 / near) / size, b = (i + 1.5 + w3 / far) / size;
    return (texture2D(level, a).rgb * near.x + texture2D(level, vec2(b.x, a.y)).rgb * far.x) * near.y
      + (texture2D(level, vec2(a.x, b.y)).rgb * near.x + texture2D(level, b).rgb * far.x) * far.y;
  }
  void main() {
    vec3 sum = texture2D(uLevel0, vUv).rgb * uWeight[0];
    ${Array.from({ length: LEVELS - 1 }, (_, i) => `sum += enlarge(uLevel${i + 1}, uSize[${i + 1}]) * uWeight[${i + 1}];`).join('\n    ')}
    gl_FragColor = vec4(sum, 1.);
  }
`;

/**
 * The film: a photographic S-curve per channel after a little crosstalk between the channels, so a
 * bright colour burns out towards white the way it does on a sensor instead of sticking at a
 * saturated primary. Middle tones pass almost unchanged, which keeps the planet maps' colours; the
 * shoulder is long – light eight times as bright as white paper still has a gradation.
 */
export const FILM_GLSL = /* glsl */ `
  vec3 filmCurve(vec3 x) {
    const float TOE = .22, START = .5; // straight in between
    vec3 toe = TOE * pow(x / TOE, vec3(1.22));
    vec3 room = 1. + (x - START); // slope 1 where it leaves the straight part
    vec3 shoulder = 1. - START / (room * room);
    vec3 low = mix(toe, x, smoothstep(0., TOE, x));
    return mix(low, shoulder, greaterThan(x, vec3(START)));
  }
  vec3 film(vec3 rgb) {
    const mat3 mixIn = mat3(0.8810,0.0510,0.0510, 0.0748,0.9048,0.0748, 0.0442,0.0442,0.8742);
    const mat3 mixOut = mat3(1.0955,-0.0409,-0.0409, -0.0600,1.0764,-0.0600, -0.0355,-0.0355,1.1009);
    vec3 c = filmCurve(mixIn * max(rgb, 0.));
    return clamp(mixOut * c, 0., 1.);
  }
  vec3 toDisplay(vec3 c) {
    return mix(1.055 * pow(c, vec3(1. / 2.4)) - .055, 12.92 * c, lessThanEqual(c, vec3(.0031308)));
  }
`;

const OUTPUT_FRAGMENT = /* glsl */ `
  uniform sampler2D uImage;
  uniform sampler2D uGlare;
  uniform vec2 uTexel;
  uniform float uGlareAmount;
  uniform float uExposure;
  uniform float uSharpen;
  uniform bool uSmoothEdges;
  uniform float uVignette;
  uniform float uAspect;
  uniform vec2 uCenter;
  varying vec2 vUv;
  ${READ_GLSL}
  ${FILM_GLSL}
  float peak(vec3 c) { return max(c.r, max(c.g, c.b)); }
  // light squeezed into 0 … 1, so a star a hundred times brighter than its surroundings gets no dark rim
  vec3 squeeze(vec3 c) { return c / (1. + uExposure * peak(c)); }
  vec3 tap(float x, float y) { return squeeze(sane(texture2D(uImage, vec2(x, y) * uTexel).rgb)); }

  // A scene drawn below the screen's resolution: Catmull-Rom in five taps, then the edges are steepened
  // again. Nothing leaves the range of the neighbouring pixels, so there are no halos around a limb.
  vec3 enlarged() {
    vec2 at = vUv / uTexel, c = floor(at - .5) + .5, f = at - c;
    vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
    vec2 w = w1 + w2, m = c + w2 / w;
    vec3 middle = tap(m.x, m.y);
    vec3 left = tap(c.x - 1., m.y), right = tap(c.x + 2., m.y);
    vec3 low = tap(m.x, c.y - 1.), high = tap(m.x, c.y + 2.);
    vec4 k = vec4(w0.x * w.y, w3.x * w.y, w.x * w0.y, w.x * w3.y);
    float k0 = w.x * w.y;
    vec3 sum = (middle * k0 + left * k.x + right * k.y + low * k.z + high * k.w) / (k0 + k.x + k.y + k.z + k.w);
    vec3 around = (left + right + low + high) * .25;
    vec3 darkest = min(middle, min(min(left, right), min(low, high)));
    vec3 lightest = max(middle, max(max(left, right), max(low, high)));
    // With no multisample buffer, tame jagged diagonal edges using the
    // taps already in registers. A single bright star has no gradient
    // across the opposite taps, so it retains the normal reconstruction.
    float sharpening = uSharpen;
    if (uSmoothEdges) {
      vec2 grad = abs(vec2(peak(right) - peak(left), peak(high) - peak(low)));
      float diagonal = smoothstep(.025, .24, min(grad.x, grad.y) * uExposure);
      sharpening = mix(sharpening, -.4, diagonal);
    }
    sum = clamp(sum + sharpening * (sum - around), darkest, lightest);
    return sum / max(1. - uExposure * peak(sum), 1e-5);
  }

  void main() {
    vec3 image = (uSharpen > 0. || uSmoothEdges) ? enlarged() : sane(texture2D(uImage, vUv).rgb);
    // light is moved into the glow, never added: the picture keeps its overall brightness
    vec3 color = mix(image, texture2D(uGlare, vUv).rgb, uGlareAmount) * uExposure;
    vec2 p = (vUv - uCenter) * vec2(uAspect, 1.);
    float fall = 1. + uVignette * dot(p, p);
    color = film(color / (fall * fall));
    // half a step of noise hides the 8-bit bands in dark gradients
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    gl_FragColor = vec4(toDisplay(color) + (noise - .5) / 255., 1.);
  }
`;

function passMaterial(fragmentShader, uniforms, defines = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: PASS_VERTEX, fragmentShader, uniforms, defines,
    depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
  });
}

/**
 * @param {{ renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera,
 *           glare?: number, spread?: number, exposure?: number, vignette?: number, samples?: number }} opts
 *   glare     share of the light that is scattered in the lens (0 … 0.3)
 *   spread    0 … 1, how far the glow reaches
 *   samples   per pixel; default 4, on a dense screen 2 – there a pixel is smaller than the eye resolves
 */
export function createPipeline({
  renderer, scene, camera, glare = 0.06, spread = 0.72, exposure = 1, vignette = 0.16,
  samples = renderer.getPixelRatio() >= 1.75 ? 2 : 4, floatBuffers = true,
}) {
  const gl = renderer.getContext();
  const size = new THREE.Vector2();
  const wide = floatBuffers && gl.getExtension('EXT_color_buffer_float') !== null;
  const hdr = wide || (floatBuffers && gl.getExtension('EXT_color_buffer_half_float') !== null);
  const linear = { format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace };
  const half = { ...linear, type: THREE.HalfFloatType };
  // very old GPUs: 8 bits with the sRGB curve inside the buffer, blending still happens in linear light
  const simple = { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace };
  const packed = wide ? { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type, colorSpace: THREE.NoColorSpace } : hdr ? half : simple;

  const image = new THREE.WebGLRenderTarget(1, 1, {
    ...(hdr ? half : simple), samples, depthBuffer: true, resolveDepthBuffer: false, storeMultisampledDepthBuffer: false,
  });
  const levels = Array.from({ length: LEVELS }, () => new THREE.WebGLRenderTarget(1, 1, { ...packed, depthBuffer: false }));
  const glow = new THREE.WebGLRenderTarget(1, 1, { ...(hdr ? half : simple), depthBuffer: false });

  const defines = hdr ? {} : { LDR: 1 };
  const down = passMaterial(DOWN_FRAGMENT, { uSource: { value: null }, uTexel: { value: new THREE.Vector2() }, uMode: { value: 0 } }, defines);
  const combine = passMaterial(COMBINE_FRAGMENT, {
    ...Object.fromEntries(levels.map((level, i) => [`uLevel${i}`, { value: level.texture }])),
    uSize: { value: levels.map(() => new THREE.Vector2()) }, uWeight: { value: levels.map(() => 0) },
  });
  const output = passMaterial(OUTPUT_FRAGMENT, {
    uImage: { value: image.texture }, uGlare: { value: glow.texture }, uTexel: { value: new THREE.Vector2() },
    uGlareAmount: { value: glare }, uExposure: { value: exposure }, uSharpen: { value: 0 }, uSmoothEdges: { value: false },
    uVignette: { value: vignette }, uAspect: { value: 1 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) },
  }, defines);
  const quad = new FullScreenQuad(output);
  let scale = 1;
  let glarePixels = GLARE_PIXELS;
  const cameraLayers = new THREE.Layers();

  /** Every octave of the glow gets `spread` times the light of the one inside it. */
  function setSpread(value) {
    spread = value;
    let sum = 0;
    for (let i = 0; i < LEVELS; i++) sum += value ** i;
    for (let i = 0; i < LEVELS; i++) combine.uniforms.uWeight.value[i] = value ** i / sum;
  }
  setSpread(spread);

  function resize() {
    renderer.getDrawingBufferSize(size);
    const width = Math.max(1, Math.round(size.x * scale));
    const height = Math.max(1, Math.round(size.y * scale));
    if (image.width !== width || image.height !== height) {
      image.setSize(width, height);
      output.uniforms.uTexel.value.set(1 / width, 1 / height);
      output.uniforms.uSharpen.value = scale < 0.995 ? 0.35 + 0.9 * (1 - scale) : 0;
    }
    // the pyramid depends on the canvas only: a new step of the governor leaves the glow alone
    const share = Math.min(0.5, Math.sqrt(glarePixels / Math.max(1, size.x * size.y)));
    let w = Math.max(1, Math.round(size.x * share));
    let h = Math.max(1, Math.round(size.y * share));
    if (glow.width === w && glow.height === h) return;
    glow.setSize(w, h);
    levels.forEach((level, i) => {
      level.setSize(w, h);
      combine.uniforms.uSize.value[i].set(w, h);
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    });
  }

  function draw(material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    // every pass writes every pixel: spare a phone the work of loading the old content into its tiles
    if (target) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
    quad.render(renderer);
  }

  function render() {
    if (gl.isContextLost()) return;
    resize();
    const { autoClear } = renderer;
    const labelsOn = camera.layers.isEnabled(LABEL_LAYER);
    cameraLayers.mask = camera.layers.mask;

    // 1. the scene, without its labels
    camera.layers.disable(LABEL_LAYER);
    renderer.autoClear = true;
    renderer.setRenderTarget(image);
    renderer.render(scene, camera);

    // 2. the glare: down the pyramid, then all levels at once
    renderer.autoClear = false;
    if (output.uniforms.uGlareAmount.value > 0) {
      let source = image;
      for (const level of levels) {
        down.uniforms.uSource.value = source.texture;
        down.uniforms.uTexel.value.set(1 / level.width, 1 / level.height);
        down.uniforms.uMode.value = source !== image ? 0 : image.width > 2.3 * level.width ? 2 : 1;
        draw(down, level);
        source = level;
      }
      draw(combine, glow);
    }

    // 3. exposure and film curve, onto the canvas
    const projection = camera.projectionMatrix.elements; // the vignette follows a shifted picture
    output.uniforms.uCenter.value.set(0.5 - 0.5 * projection[8], 0.5 - 0.5 * projection[9]);
    output.uniforms.uAspect.value = size.x / Math.max(1, size.y);
    draw(output, null);

    // 4. labels, untouched by exposure and glare
    if (labelsOn) {
      const { background } = scene;
      const { shadowMap } = renderer;
      const shadows = shadowMap.autoUpdate;
      shadowMap.autoUpdate = false;
      scene.background = null;
      scene.matrixWorldAutoUpdate = false;
      camera.layers.set(LABEL_LAYER);
      renderer.clearDepth();
      renderer.render(scene, camera);
      scene.matrixWorldAutoUpdate = true;
      scene.background = background;
      shadowMap.autoUpdate = shadows;
    }
    camera.layers.mask = cameraLayers.mask;
    renderer.autoClear = autoClear;
  }

  return {
    render,
    image,
    setBudget(budget) {
      glarePixels = budget.glare;
      const next = Math.min(samples, budget.samples);
      output.uniforms.uSmoothEdges.value = next === 0;
      if (next === image.samples) return;
      image.dispose();
      image.samples = next;
    },
    uniforms: output.uniforms,
    /** false on a GPU without float buffers: 8 bits per channel, light above 1 is estimated. */
    hdr,
    /** Resolution of the scene relative to the canvas (labels always use the full canvas). */
    get scale() {
      return scale;
    },
    set scale(next) {
      scale = next;
      resize();
    },
    get spread() {
      return spread;
    },
    set spread(value) {
      setSpread(value);
    },
    dispose() {
      for (const target of [image, glow, ...levels]) target.dispose();
      for (const material of [down, combine, output]) material.dispose();
      quad.dispose();
    },
  };
}

/** Put text and markers on the layer that is drawn after the film curve. */
export function markLabel(object) {
  object.traverse((child) => child.layers.set(LABEL_LAYER));
  return object;
}

/** Put drawn helpers (orbit lines, axes, zones) on the layer that Cinema view hides. */
export function markGuide(object) {
  object.traverse((child) => child.layers.set(GUIDE_LAYER));
  return object;
}

const STEPS = [1, 0.87, 0.75, 0.65, 0.56, 0.5];
const LATE_MS = 20.5; // a frame that missed the beat of a 60 Hz screen
const WINDOW = 45; // frames per verdict
const WARM_UP = 90; // frames in which shaders compile and textures arrive
const GPU_IDLE_MS = 7; // below that the graphics chip is not what holds the frames up
const GPU_FULL_MS = 11.5; // predicted cost above which a finer step is not tried
const PATIENCE = 600; // calm frames before a finer step is tried, doubled whenever it did not hold
const MIN_PIXELS = 800000; // a large canvas is not drawn with fewer pixels than this

/**
 * Keeps the simulation fluid by trading resolution of the scene – never of the labels or the panel.
 * The verdict comes from frames that arrive late, because that is what the eye sees; the measured GPU
 * time alone misleads, for a chip that has little to do clocks down and looks slow. Where timer queries
 * exist they are the second opinion: they acquit the GPU when the processor is the bottleneck.
 *
 * Coarser pixels do not always help (a power saver that caps the screen at 30 Hz, a busy processor):
 * when the coarsest step is no faster than the start, the picture gets its resolution back.
 */
export function createGovernor(renderer, pipeline) {
  const gl = renderer.getContext();
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const size = new THREE.Vector2();
  let ceiling = 1;
  let step = 0;
  let query = null;
  let sinceQuery = 0;
  let gpu = 0; // smoothed milliseconds per frame, 0 = unknown

  let warmUp = WARM_UP;
  let frames = 0;
  let late = 0;
  let time = 0;
  let slowWindows = 0;
  let calm = 0;
  let patience = PATIENCE;
  let climbed = false; // the last change was a step up that still has to prove itself
  let descent = null; // { step, pace } where a series of steps down began

  function scaleOf(index) {
    renderer.getDrawingBufferSize(size);
    const floor = Math.min(1 / renderer.getPixelRatio(), Math.sqrt(MIN_PIXELS / Math.max(1, size.x * size.y)));
    return Math.max(Math.min(ceiling, floor * ceiling), STEPS[index] * ceiling);
  }
  const canDescend = () => step < STEPS.length - 1 && scaleOf(step + 1) < pipeline.scale - 0.01;

  function apply(next) {
    gpu *= (STEPS[next] / STEPS[step]) ** 2;
    step = next;
    pipeline.scale = scaleOf(step);
    calm = 0;
    slowWindows = 0;
    frames = late = time = 0;
    warmUp = 6; // new buffers cost a frame or two
  }

  function judge(pace, share) {
    if (share < 0.25) {
      slowWindows = 0;
      descent = null;
      calm = share < 0.06 ? calm + WINDOW : 0;
      if (calm >= 180) climbed = false;
      if (step === 0 || calm < patience) return;
      const gain = (scaleOf(step - 1) / pipeline.scale) ** 2;
      if (gpu * gain > GPU_FULL_MS) return;
      climbed = true;
      apply(step - 1);
      return;
    }
    calm = 0;
    if (gpu > 0 && gpu < GPU_IDLE_MS) return;
    if (++slowWindows < 2 && share < 0.7) return;
    if (climbed) {
      climbed = false;
      patience = Math.min(PATIENCE * 16, patience * 2);
    }
    if (canDescend()) {
      descent ??= { step, pace };
      apply(Math.min(STEPS.length - 1, step + (pace > 34 ? 2 : 1)));
    } else if (descent && pace > descent.pace * 0.92) {
      const { step: start } = descent;
      descent = null;
      apply(start);
      warmUp = PATIENCE * 6; // it is not the pixels; do not try again soon
    }
  }

  return {
    setCeiling(scale, reset = false) {
      ceiling = scale;
      // Browser chrome can resize a phone's viewport repeatedly. Re-evaluate
      // the pixel floor at the current step without discarding frame history.
      if (!reset) {
        pipeline.scale = scaleOf(step);
        return;
      }
      descent = null;
      climbed = false;
      patience = PATIENCE;
      apply(0);
      warmUp = WARM_UP;
      gpu = 0;
    },
    /** Wrap one rendered frame. `interval`: milliseconds since the previous one, 0 after a pause. */
    frame(draw, interval) {
      if (timer && query && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
          const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
          gpu = gpu ? gpu + (ms - gpu) * 0.3 : ms;
        }
        gl.deleteQuery(query);
        query = null;
      }
      const measure = timer && !query && ++sinceQuery >= 6;
      if (measure) {
        sinceQuery = 0;
        query = gl.createQuery();
        gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      }
      draw();
      if (measure) gl.endQuery(timer.TIME_ELAPSED_EXT);

      if (!(interval > 0) || interval > 250) return;
      if (warmUp > 0) {
        warmUp--;
        return;
      }
      frames++;
      time += interval;
      if (interval > LATE_MS) late++;
      if (frames < WINDOW) return;
      const pace = time / frames;
      const share = late / frames;
      frames = late = time = 0;
      judge(pace, share);
    },
    get step() {
      return step;
    },
    dispose() {
      if (query) gl.deleteQuery(query);
    },
  };
}
