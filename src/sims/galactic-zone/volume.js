/**
 * A volumetric Milky Way: light and dust integrated along every line of sight, from any place –
 * high above the disc, edge-on, or in the middle of it.
 *
 * ./bake.js paints what the disc is made of (seen from the pole) into one texture. Here a ray
 * marcher gives it its third dimension: each component thins out exponentially away from the plane
 * with its own scale height – dust and young stars hug it, old stars reach three times as far – and
 * the bar is an analytic boxy ellipsoid, the shape fitted to the COBE infrared maps. Dust absorbs
 * by the interstellar reddening law, so what shines through it turns brown before it goes dark.
 *
 * Two ideas make that affordable:
 *  - inside a step the vertical profiles are integrated in closed form, so a step may be longer than
 *    the disc is thick and the total is still right;
 *  - steps are equally spaced in *importance* rather than in distance: dense where the ray crosses
 *    the plane, near the eye and near the centre, long everywhere else. From above a dozen suffice.
 *
 * The volume is drawn into its own buffer right before the scene (scene.onBeforeRender), at a
 * resolution that follows the view: high from outside, where dust lanes are a pixel wide, half
 * from within, where clouds are large and rays are long. Linear HDR throughout.
 *
 *   const galaxy = createGalaxyVolume({ cfg, renderer, pixels: sim.pixels, quality: 'high' });
 *   galaxy.attach(scene);                       // adds it and hooks the pre-pass
 *   galaxy.setPatternAngle(angle);              // the spiral pattern turns rigidly
 */
import * as THREE from 'three';
import { armUniforms, bakeGalaxy, createScreenPass, MAP_EXTENT, screenMaterial } from './bake.js';
import { createGalaxyStars } from './starfield.js';

/** Exponential scale heights in kly: dust ≈ 85 pc, young stars and H II ≈ 70 pc, old stars ≈ 300 pc. */
const SCALE_HEIGHTS = Object.freeze({ dust: 0.28, young: 0.23, old: 0.95 });

const QUALITY = Object.freeze({
  // detail: importance per step (smaller = more steps) · outside / inside: buffer scale in those views,
  // as long as it does not exceed so many megapixels; inside also counts low above the disc
  high: Object.freeze({ mapSize: 2048, noiseSize: 64, anisotropy: 8, detail: 0.95, outside: 0.8, inside: 0.48, megapixels: 1.4, stars: 34000, near: 15000 }),
  low: Object.freeze({ mapSize: 1024, noiseSize: 64, anisotropy: 2, detail: 1, outside: 0.62, inside: 0.42, megapixels: 0.5, stars: 14000, near: 6000 }),
});

/** What lies at a point of the disc. */
const DISC_GLSL = /* glsl */ `
  uniform sampler2D uMap;      // young, H II, dust, old – see bake.js
  uniform vec3 uHeights;       // scale heights of dust, young and old stars
  uniform float uDust;
  // extinction in the red, green and blue relative to the visual band
  const vec3 REDDENING = vec3(.74, 1., 1.36);
  const float MAP_SCALE = .5 / ${MAP_EXTENT.toFixed(1)};
`;

const MARCH_FRAGMENT = /* glsl */ `
  precision highp float;
  precision highp sampler3D;
  varying vec2 vUv;
  uniform mat4 uRays;          // clip space → directions in the frame of the pattern
  uniform vec3 uEye;           // the eye in that frame, kly
  uniform vec2 uBar;
  uniform float uDetail;       // importance per step
  uniform float uPixel;        // angle a drawn pixel covers
  uniform float uInside;       // 1 with the eye in the disc
  uniform vec2 uCrisp;         // sharp slices through the clouds: everywhere, only close to the eye
  uniform float uNear;         // how densely the steps crowd around an eye in the disc
  uniform float uEdge;         // 1 with the disc seen from its side
  uniform float uClearing;     // how much of the dust around an eye in the disc is left
  uniform float uPhase;        // 0 … 1, another start of the steps in every frame
  uniform vec2 uShake;         // offset of the ray inside its pixel, in clip space
  uniform float uLight;
  uniform vec4 uTint;          // young, H II, old, bulge
  uniform sampler3D uNoise;
  ${DISC_GLSL}

  const vec3 YOUNG = vec3(.42, .66, 1.12);
  const vec3 HOT = vec3(.33, .58, 1.25);
  const vec3 HII = vec3(1., .19, .35);
  const vec3 OLD = vec3(1., .75, .52);
  const vec3 BULGE = vec3(1., .74, .47);
  const vec2 BOUND = vec2(55., 11.); // the galaxy ends inside this ellipsoid

  // ∫ exp(−|y|/h) / 2h dy from the plane to y
  vec4 column(float y, vec4 h) { return .5 * sign(y) * (1. - exp(-abs(y) / h)); }

  void main() {
    vec4 far = uRays * vec4(vUv * 2. - 1. + uShake, 1., 1.);
    vec3 ray = normalize(far.xyz);
    gl_FragColor = vec4(0., 0., 0., 1.);

    vec3 squash = 1. / vec3(BOUND.x, BOUND.y, BOUND.x);
    vec3 so = uEye * squash, sd = ray * squash;
    float a = dot(sd, sd), b = dot(so, sd), c = dot(so, so) - 1.;
    float disc = b * b - a * c;
    if (disc <= 0.) return;
    disc = sqrt(disc);
    float t = max(0., (-b - disc) / a), end = (-b + disc) / a;
    if (end <= t) return;

    // Importance of a stretch of the ray: its density along t, whose integral is known.
    float dy = abs(ray.y);
    float axis = -dot(uEye.xz, ray.xz) / max(dot(ray.xz, ray.xz), 1e-4);  // closest to the centre
    float miss = 5. + length(uEye.xz + ray.xz * axis);
    float even = 7. / 110.;
    float layer = uHeights.x * 1.25;

    vec3 light = vec3(0.), clear = vec3(1.);
    float level = length(ray.xz);
    vec2 forward = level > 1e-3 ? ray.xz / level : vec2(1., 0.), across = vec2(-forward.y, forward.x);
    float slant = 1. / max(dy, .12);
    float crossing = -uEye.y / (dy > 1e-4 ? ray.y : 1e-4);
    float sheet = crossing > 0. ? .85 * uCrisp.y * (1. - uCrisp.x) * (1. - smoothstep(14., 45., crossing)) : 0.;

    // Seen from the side a ray meets so many clouds that they average out to a lane as straight as a ruler.
    // What frays its rim is gas thrown up by supernovae: one slice through it, where the ray passes the centre.
    float fray = 1., wisps = 1.;
    if (uEdge > 0.) {
      vec3 at = uEye + ray * max(axis, 0.);
      vec2 f1 = textureLod(uNoise, at * vec3(.061, .13, .061), 0.).rg, f2 = textureLod(uNoise, at.zyx * vec3(.19, .21, .19) + f1.x * .2, 0.).rg;
      fray = mix(1., .3 + 1.9 * f1.g + .5 * f2.g, uEdge);
      wisps = mix(1., .5 + .6 * f1.r + .7 * f2.g, uEdge);
    }

    // Equal steps would cut the clouds into terraces: every ray starts a little differently, and differently
    // again in the next frame. What is left of the pattern averages out over time (RESOLVE_FRAGMENT).
    // Not from within: there every step is a sharp slice through clouds much smaller than itself, and
    // averaging over many of them would leave a fog.
    float shift = mix(fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))) + uPhase), .7, smoothstep(.0, .6, uCrisp.x));
    for (int i = 0; i < 96; i++) {
      float share = i == 0 ? uDetail * shift : uDetail;
      float y = uEye.y + ray.y * t;
      float g = dy / sqrt(y * y + layer * layer) + even + uNear * uInside / (t + .25) + 1.6 / sqrt((t - axis) * (t - axis) + miss * miss);
      float mid = t + .5 * share / g;
      y = uEye.y + ray.y * mid;
      g = dy / sqrt(y * y + layer * layer) + even + uNear * uInside / (mid + .25) + 1.6 / sqrt((mid - axis) * (mid - axis) + miss * miss);
      float next = min(t + share / g, end);
      float dt = next - t;
      mid = .5 * (t + next);
      vec3 q = uEye + ray * mid;
      float r2 = dot(q.xz, q.xz);
      float foot = mid * uPixel;
      float tall = abs(q.y);

      // The footprint of the step in the map: long along the ray, a pixel across it. Structure is flat:
      // it loses its fine detail and drifts sideways with height, or it would stand up like a curtain.
      float fine = foot + .32 * tall;
      vec4 m;
      float lump = 0., vein = 0., puff = 0., ripple = 0., shells = 1.;
      if (tall < 5.5 * uHeights.x) {
        // Detail the map does not have. From outside it blurs away with the step, as an integral would.
        // From within, each step shows one sharp slice through the clouds instead: that keeps their edges.
        // From low above, only the clouds nearby are cut like that; far ones would turn into gravel.
        float crisp = max(uCrisp.x, uCrisp.y * (1. - smoothstep(4., 18., mid)));
        float blur = max(foot, dt * .10 * (1. - crisp));
        // Seen from low above, the layers of clouds behind each other would average out to a blur. Most of
        // what the ray meets is taken from where it crosses the plane.
        vec3 cloud = mix(q, uEye + ray * crossing, sheet * (1. - smoothstep(.7, 1.6, tall)));
        vec2 n1 = textureLod(uNoise, cloud * .17, log2(blur * .17 * NOISE_SIZE)).rg;
        vec2 n2 = textureLod(uNoise, cloud.zxy * .71 + n1.x * .22, log2(blur * .71 * NOISE_SIZE)).rg;
        lump = (n1.x - .5) * 2.6 + (n2.x - .5) * 1.9;
        vein = (n1.y - .28) * 2.0 + (n2.y - .28) * 1.6;
        if (crisp > 0. && mid < 14.) {
          vec2 n3 = textureLod(uNoise, cloud.yzx * 2.9 + n2.x * .3, log2(max(foot, 1e-4) * 2.9 * NOISE_SIZE)).rg;
          float seen = crisp * (1. - smoothstep(8., 14., mid));
          lump += (n3.x - .5) * 1.3 * seen;
          vein += (n3.y - .28) * 1.3 * seen;
        }
        shells = .25 + 4.2 * n2.y * (.4 + n1.y);                 // glowing gas is all sheets and filaments
        puff = n1.y;                                             // dust is thrown up out of the plane in places
        ripple = (n1.x - .5) * .8 * uHeights.x;                  // and the layer is not flat
        float stretch = max(length(ray.xz) * dt * (.8 - .55 * sheet), max(foot * slant, fine));
        vec2 sway = (vec2(n1.x, n2.x) - .5) * tall * 1.6;
        m = textureGrad(uMap, (cloud.xz + sway) * MAP_SCALE + .5, forward * stretch * MAP_SCALE, across * fine * MAP_SCALE);
      } else {
        // far above the gas there are only old stars: no detail, and nothing to look it up for
        m = vec4(0., 0., 0., textureLod(uMap, q.xz * MAP_SCALE + .5, log2(fine * MAP_SCALE * MAP_SIZE)).a);
      }

      float flare = 1. + .011 * max(sqrt(r2) - 14., 0.);
      vec4 heights = vec4(uHeights, uHeights.y * .6) * flare;      // dust, young, old, H II
      heights.x *= (.75 + .85 * puff) * fray;
      float y0 = uEye.y + ray.y * t + ripple, y1 = uEye.y + ray.y * next + ripple;
      vec4 rise = abs(y1 - y0) > .004 * uHeights.x
        ? abs(column(y1, heights) - column(y0, heights)) / dy
        : exp(-abs(.5 * (y0 + y1)) / heights) * .5 / heights * dt;

      float sharp = 1. + .25 * uInside;
      // along the plane the lanes line up: what counts from within are the gaps between them
      m.b /= 1. + .9 * m.b * uInside;
      float tau = m.b * rise.x * uDust * wisps * (exp(sharp * (.95 * vein + .75 * lump) - .28 * sharp * sharp * sharp) * mix(1., .8, uInside) + .45 * uInside);
      // the last wisps end softly: at the height where the look-up stops, the horizon would show a line
      tau *= 1. - smoothstep(3., 5.5, tall / uHeights.x);
      // the eye sits in a cavity of the dust, like the Sun in the Local Bubble, and even in the middle of
      // a dust lane it can see a little way
      tau *= mix(1., smoothstep(.12, .9, mid) * mix(uClearing, 1., smoothstep(2., 9., mid)), uInside);
      float knotty = exp(.95 * lump - .22);
      vec3 glow = m.r * rise.y * knotty * uTint.x * mix(YOUNG, HOT, clamp(m.r * 1.1 - .12, 0., 1.));
      // seen through the length of the disc, light of many ages mixes
      glow *= mix(vec3(1.), vec3(.95, .72, .58), uInside);
      glow += m.g * rise.w * shells * uTint.y * HII * mix(1., .25, uInside);
      glow += m.a * rise.z * uTint.z * mix(BULGE, OLD, smoothstep(2., 16., sqrt(r2)));
      // around the eye the light comes from single stars (starfield.js), not from a glow
      glow *= mix(1., 1. - exp(-mid * mid / 55.), uInside);

      // the bar: COBE's boxy G2 model (Dwek et al. 1995), a spheroid and the bright nucleus
      if (r2 < 230.) {
        vec2 plane = vec2(dot(q.xz, uBar), dot(q.xz, vec2(-uBar.y, uBar.x))) / vec2(5.15, 2.05);
        // boxy, not a lens; and only the inner part is thick, the long outer bar is as thin as the disc (Wegg et al. 2015)
        float thick = mix(1.8, .85, smoothstep(.6, 1.7, abs(plane.x)));
        float high = tall / thick;
        plane *= plane * abs(plane);
        float box = pow(plane.x + plane.y, .6667), rs2 = pow(box * box + high * high * high * high, .65);
        float ball = sqrt(r2 + q.y * q.y * 1.4);
        glow += uTint.w * dt * BULGE * (.15 * 1.8 / thick * exp(-.5 * rs2) + .11 * exp(-ball / 1.7) + 1.3 * exp(-ball / .36));
      }

      vec3 absorb = tau * REDDENING;
      vec3 pass = exp(-absorb);
      // half of what dust removes it scatters: lanes keep a little of the light around them
      vec3 haze = absorb * (.050 * m.a + .030 * m.r) * vec3(.8, .92, 1.) * mix(1., .5, uInside);
      light += clear * (glow + haze) * mix(vec3(1.), (1. - pass) / max(absorb, 1e-4), step(1e-4, absorb));
      clear *= pass;
      t = next;
      if (t >= end || clear.r < .012) break;
    }
    light *= uLight;
    float grey = dot(light, vec3(.2126, .7152, .0722));
    light = max(mix(vec3(grey), light, mix(1.2, .85, uInside)), 0.); // as pale as the measured sky
    // Photographs of the Milky Way have the glow of the sky taken out: the faint haze in which the
    // eye sits falls away, the band stands out.
    light *= mix(1., grey / (grey + .09), uInside);
    gl_FragColor = vec4(min(light, 6e4), dot(clear, vec3(.25, .55, .2)));
  }
`;

// Catmull-Rom in five bilinear taps
const BICUBIC_GLSL = /* glsl */ `
  uniform vec2 uTexels;        // size of the buffers
  vec4 tap(sampler2D image, vec2 p, vec2 used) { return textureLod(image, clamp(p, vec2(.5), used - .5) / uTexels, 0.); }
  vec4 bicubic(sampler2D image, vec2 p, vec2 used) {
    vec2 c = floor(p - .5) + .5, f = p - c;
    vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
    vec2 w12 = w1 + w2, o = c + w2 / w12;
    vec4 sum = tap(image, o, used) * w12.x * w12.y;
    sum += tap(image, vec2(c.x - 1., o.y), used) * w0.x * w12.y + tap(image, vec2(c.x + 2., o.y), used) * w3.x * w12.y;
    sum += tap(image, vec2(o.x, c.y - 1.), used) * w12.x * w0.y + tap(image, vec2(o.x, c.y + 2.), used) * w12.x * w3.y;
    sum /= w12.x * w12.y + (w0.x + w3.x) * w12.y + w12.x * (w0.y + w3.y);
    return max(sum, 0.);
  }
`;

// Every frame samples the volume in slightly other places; here they add up to a clean picture. The
// last result is looked up where this piece of the galaxy was then – the disc is thin, so its distance
// is known – and kept as far as it agrees with what the new frame shows around the pixel.
const RESOLVE_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uFresh, uPast;
  uniform vec2 uUsed, uPastUsed;   // the drawn part of the buffers, in texels
  uniform vec2 uOffset;            // of the rays in the fresh frame, in texels
  uniform mat4 uRays, uPastView;
  uniform vec3 uEye;
  uniform float uInside, uShare;   // weight of the fresh frame
  ${BICUBIC_GLSL}
  vec4 squeeze(vec4 c) { return vec4(c.rgb / (1. + max(c.r, max(c.g, c.b))), c.a); }
  vec4 release(vec4 c) { return vec4(c.rgb / max(1. - max(c.r, max(c.g, c.b)), 1e-3), c.a); }
  void main() {
    vec2 p = vUv * uUsed;
    vec4 fresh = vec4(0.), mean = vec4(0.), square = vec4(0.);
    float weights = 0.;
    for (int k = 0; k < 9; k++) {
      vec2 o = vec2(float(k % 3), float(k / 3)) - 1.;
      vec4 c = squeeze(tap(uFresh, p + o, uUsed));
      vec2 d = o + uOffset;
      float w = exp(-2.3 * dot(d, d));
      fresh += c * w;
      weights += w;
      mean += c;
      square += c * c;
    }
    fresh /= weights;
    mean /= 9.;
    vec4 spread = sqrt(max(square / 9. - mean * mean, 0.));

    vec3 ray = normalize((uRays * vec4(vUv * 2. - 1., 1., 1.)).xyz);
    float level = max(dot(ray.xz, ray.xz), 1e-6);
    float axis = -dot(uEye.xz, ray.xz) / level;                                 // nearest to the centre
    float plane = abs(ray.y) > 1e-4 ? -uEye.y / ray.y : -1.;
    float rim = axis + sqrt(max(2700. - dot(uEye.xz, uEye.xz) + axis * axis * level, 0.) / level);
    float t = plane > 0. && plane < rim ? plane : max(axis, 1.);
    t = mix(t, clamp(plane > 0. ? plane : 9., 1., 9.), uInside);
    vec4 then = uPastView * vec4(uEye + ray * t, 1.);
    vec2 was = then.xy / then.w * .5 + .5;
    float share = then.w > 0. && all(greaterThan(was, vec2(0.))) && all(lessThan(was, vec2(1.))) ? uShare : 1.;
    if (share < 1.) {
      vec4 past = squeeze(bicubic(uPast, was * uPastUsed, uPastUsed));
      vec4 reach = 1.4 * spread + .002;
      past = clamp(past, mean - reach, mean + reach);
      fresh = mix(past, fresh, share);
    }
    gl_FragColor = release(fresh);
  }
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uVolume;
  uniform vec2 uUsed;          // the part of it that was drawn, in texels
  uniform mat4 uRays;
  uniform float uDot;          // radius of a star in drawn pixels
  uniform float uInside, uGrain, uFade;
  vec4 rand(uvec4 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
    v ^= v >> 16u;
    v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
    return vec4(v) / 4294967295.;
  }
  // One star per cell of a grid on the sky, many faint and few bright, with an average of 1:
  // the band is not a mist, it is made of stars too faint to be told apart.
  vec3 stars(vec3 dir, float cells) {
    vec3 a = abs(dir);
    vec3 f = a.x > a.y && a.x > a.z ? vec3(dir.yz / a.x, dir.x > 0. ? 0. : 1.)
      : a.y > a.z ? vec3(dir.zx / a.y, dir.y > 0. ? 2. : 3.) : vec3(dir.xy / a.z, dir.z > 0. ? 4. : 5.);
    vec2 g = mat2(cos(cells), sin(cells), -sin(cells), cos(cells)) * f.xy * cells, c = floor(g);
    vec4 r = rand(uvec4(ivec4(ivec2(c) + 4096, int(f.z), int(cells))));
    // distance to the star in pixels, whatever the projection does to the sky out there
    mat2 perPixel = mat2(dFdx(g), dFdy(g));
    float area = abs(determinant(perPixel));
    float size = 1. / sqrt(clamp(area, 1e-5, 1.));            // of a cell, in pixels
    vec2 away = g - c - .5 - (r.xy - .5) * clamp(1. - 5. * uDot / size, .3, 1.);
    float d = (area > 1e-7 && area < 1. ? length(inverse(perPixel) * away) : 1e3) / uDot;
    float power = 13. * pow(r.z, 12.) * size * size / (6.2831853 * uDot * uDot);
    return power * exp(-.5 * d * d) * mix(vec3(.72, .88, 1.25), vec3(1.25, .98, .70), r.w);
  }
  ${BICUBIC_GLSL}
  void main() {
    vec4 sum = bicubic(uVolume, vUv * uUsed, uUsed);
    if (uInside > 0.) {
      vec3 dir = normalize((uRays * vec4(vUv * 2. - 1., 1., 1.)).xyz);
      vec3 grain = .46 * stars(dir, 310.) + .32 * stars(dir, 190.) + .16 * stars(dir, 97.) + .06 * stars(dir, 41.);
      sum.rgb *= mix(vec3(1.), grain, uInside * uGrain);
    }
    gl_FragColor = vec4(sum.rgb * uFade, mix(1., min(sum.a, 1.), uFade));
  }
`;

const SCREEN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * .5 + .5;
    gl_Position = vec4(position.xy, 0., 1.);
  }
`;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * @param {{ cfg: object, renderer: THREE.WebGLRenderer, pixels?: { value: number },
 *           quality?: 'high'|'low' }} opts
 *   pixels      drawn pixels per CSS pixel (`sim.pixels`), the unit of point sizes
 */
export function createGalaxyVolume({ cfg, renderer, pixels = { value: 1 }, quality = 'high' }) {
  const settings = QUALITY[quality];
  const baked = bakeGalaxy(renderer, cfg, settings);
  const pass = createScreenPass();
  const arms = armUniforms(cfg);

  const uniforms = {
    uMap: { value: baked.map.texture },
    uNoise: { value: baked.noise.texture },
    uHeights: { value: new THREE.Vector3(SCALE_HEIGHTS.dust, SCALE_HEIGHTS.young, SCALE_HEIGHTS.old) },
    uDust: { value: 1 },
    uEdge: { value: 0 },
    uTint: { value: new THREE.Vector4(1, 1, 1, 1) },
    uLight: { value: 1 },
    uEye: { value: new THREE.Vector3() },
    uInside: { value: 0 },
    uCrisp: { value: new THREE.Vector2() },
    uNear: { value: 2.6 },
    uClearing: { value: 1 },
    uBar: arms.uBar,
    uRays: { value: new THREE.Matrix4() },
    uDetail: { value: settings.detail },
    uPixel: { value: 0.001 },
    uFade: { value: 1 },
    uPhase: { value: 0 },
    uShake: { value: new THREE.Vector2() },
  };
  const march = screenMaterial(MARCH_FRAGMENT, uniforms, {
    NOISE_SIZE: settings.noiseSize.toFixed(1), MAP_SIZE: settings.mapSize.toFixed(1),
  });
  // one fresh frame, and two pictures that take turns in collecting them
  const [fresh, ...collected] = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(4, 4, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  }));
  const texels = { value: new THREE.Vector2(4, 4) };
  const used = { value: new THREE.Vector2(4, 4) };
  const resolve = screenMaterial(RESOLVE_FRAGMENT, {
    uFresh: { value: fresh.texture }, uPast: { value: null }, uTexels: texels, uUsed: used, uPastUsed: { value: new THREE.Vector2() },
    uOffset: { value: new THREE.Vector2() }, uRays: uniforms.uRays, uPastView: { value: new THREE.Matrix4() }, uEye: uniforms.uEye,
    uInside: uniforms.uInside, uShare: { value: 1 },
  });
  let frames = 0; // collected in the current picture

  const composite = new THREE.Mesh(pass.geometry, new THREE.ShaderMaterial({
    uniforms: { uVolume: { value: null }, uTexels: texels, uUsed: used,
      uRays: uniforms.uRays, uInside: uniforms.uInside, uFade: uniforms.uFade, uGrain: { value: 0.22 }, uDot: { value: 0.7 } },
    vertexShader: SCREEN_VERTEX, fragmentShader: COMPOSITE_FRAGMENT,
    // light adds up, and what is behind the galaxy is dimmed by its dust (alpha = transmission)
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  }));
  composite.frustumCulled = false;
  composite.renderOrder = -5;

  const pattern = new THREE.Group(); // everything that turns with the arms
  const root = new THREE.Group();
  root.name = 'milky-way';
  const stars = createGalaxyStars({ cfg, uniforms, pixels, samples: baked.samples, sampleSize: baked.sampleSize, count: settings.stars, near: settings.near });
  pattern.add(stars.disc, stars.near);
  root.add(composite, pattern, stars.globulars);

  const size = new THREE.Vector2();
  const toPattern = new THREE.Matrix4();
  const rays = new THREE.Matrix4();
  let count = 0;

  /** Optical depth through the disc at a place of the pattern, averaged over about half a kly. */
  function dustAt(x, z) {
    const { samples, sampleSize: n } = baked;
    const col = Math.round((x / MAP_EXTENT * 0.5 + 0.5) * n - 0.5);
    const row = Math.round((z / MAP_EXTENT * 0.5 + 0.5) * n - 0.5);
    let sum = 0;
    for (let i = -1; i <= 1; i++) {
      for (let k = -1; k <= 1; k++) {
        if (col + i >= 0 && col + i < n && row + k >= 0 && row + k < n) sum += samples[((row + k) * n + col + i) * 4 + 2];
      }
    }
    return sum / 9;
  }

  /** Dust in the few thousand light-years between a place in the disc and the centre. */
  function veilAt(x, z) {
    const r = Math.max(4, Math.hypot(x, z));
    let sum = 0;
    for (const step of [0.6, 1.2, 1.8, 2.4, 3]) sum += dustAt(x * (1 - step / r), z * (1 - step / r));
    return Math.max(0.05, sum / 5);
  }
  const homeVeil = veilAt(cfg.sun.radiusKly * Math.cos(cfg.sunAzimuth), cfg.sun.radiusKly * Math.sin(cfg.sunAzimuth));

  /** Draw the volume for this camera. Runs by itself once attached to a scene. */
  function update(drawTo, camera) {
    if (!root.visible) return;
    if (drawTo) size.set(drawTo.width, drawTo.height);
    else renderer.getDrawingBufferSize(size);

    // the eye and the view rays in the frame of the pattern
    root.updateMatrixWorld();
    toPattern.copy(pattern.matrixWorld).invert();
    const eye = uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(toPattern);
    rays.multiplyMatrices(toPattern, camera.matrixWorld).setPosition(0, 0, 0);
    uniforms.uRays.value.multiplyMatrices(rays, camera.projectionMatrixInverse);

    const height = Math.abs(eye.y);
    const within = 1 - smooth(46, 62, Math.hypot(eye.x, eye.z));
    const inside = (1 - smooth(0.35, 2.5, height)) * within;
    uniforms.uInside.value = inside;
    uniforms.uCrisp.value.set(1 - smooth(0.15, 1, height), 1 - smooth(2.5, 9, height)).multiplyScalar(within);

    // A slanted line of sight passes through more disc. A photographer would shorten the exposure.
    const elevation = height / Math.max(eye.length(), 1e-3);
    const outsideLight = Math.pow(Math.hypot(elevation, 0.09), 0.42) * 1.25;
    // Along the disc the clouds the map is too coarse for stand one behind the other: the lane closes, and
    // the young stars and nebulae shine in the middle of it, not in front.
    const edge = (1 - smooth(0.02, 0.2, elevation)) * (1 - inside);
    uniforms.uEdge.value = edge;
    // Right behind the dust lane of an arm the sky would be black: never much more dust than the Sun has in front.
    const thin = Math.min(1, Math.max(0.2, (1.8 * homeVeil) / veilAt(eye.x, eye.z)));
    const clearing = Math.min(1, 0.4 / Math.max(0.05, dustAt(eye.x, eye.z)));
    uniforms.uDust.value = (1 + 1.2 * edge) * (1 - inside * (1 - thin));
    uniforms.uTint.value.set(1 - 0.82 * edge, 1 - 0.82 * edge, 1, 1);
    // the exposure opens up in the thin outer disc and closes down near the bulge
    const outward = (Math.hypot(eye.x, eye.z) - cfg.sun.radiusKly) / cfg.discScaleLengthKly;
    const insideLight = 1.15 * Math.exp(outward < 0 ? -0.35 * (-outward) ** 1.5 : 0.05 * outward) * Math.min(1.7, clearing ** -0.35);
    uniforms.uClearing.value = clearing;
    // low above the bright inner disc the picture would burn out
    const glare = 1 - 0.5 * uniforms.uCrisp.value.y * (1 - smooth(6, 20, Math.hypot(eye.x, eye.z)));
    uniforms.uLight.value = (outsideLight * glare) + (insideLight - outsideLight * glare) * inside;

    // low above the disc and in it every ray is long and the clouds are large
    const close = Math.max(smooth(0, 0.5, inside), uniforms.uCrisp.value.y);
    const wanted = settings.outside + (settings.inside - settings.outside) * close;
    uniforms.uDetail.value = settings.detail * (1 + 0.18 * close);
    // dense screens get their sharpness from the stars, not from clouds in six million pixels
    const load = drawTo ? pixels.value / renderer.getPixelRatio() : 1; // the resolution the governor allows
    const fit = Math.min(1, Math.sqrt((settings.megapixels * load * 1e6) / (size.x * size.y)));
    const largest = Math.min(fit, Math.max(settings.outside, settings.inside));
    const scale = Math.min(fit, wanted);
    const width = Math.max(2, Math.round(size.x * scale));
    const rows = Math.max(2, Math.round(size.y * scale));
    // the buffers keep their largest size: a flight into the disc changes the used part, not the memory
    const fullX = Math.max(2, Math.ceil(size.x * largest)) + 1;
    const fullY = Math.max(2, Math.ceil(size.y * largest)) + 1;
    if (fresh.width !== fullX || fresh.height !== fullY) {
      for (const target of [fresh, ...collected]) target.setSize(fullX, fullY);
      texels.value.set(fullX, fullY);
      frames = 0;
    }
    uniforms.uPixel.value = 2 / (camera.projectionMatrix.elements[5] * rows);
    composite.material.uniforms.uDot.value = 0.35 + 0.3 * pixels.value;

    // low-discrepancy sequences: any stretch of consecutive frames covers the pixel and the step evenly
    count = (count + 1) % 1024;
    const shakeX = (count * 0.7548777) % 1 - 0.5;
    const shakeY = (count * 0.5698403) % 1 - 0.5;
    uniforms.uPhase.value = (count * 0.6180340) % 1;
    uniforms.uShake.value.set((2 * shakeX) / width, (2 * shakeY) / rows);
    const { uOffset, uPast, uPastUsed, uPastView, uShare } = resolve.uniforms;
    uOffset.value.set(shakeX, shakeY);
    uPastUsed.value.copy(used.value);
    used.value.set(width, rows);
    uShare.value = Math.max(1 / (frames + 1), 0.075);
    frames++;

    const target = renderer.getRenderTarget();
    const layer = renderer.getActiveCubeFace();
    const { autoClear } = renderer;
    renderer.autoClear = false;
    fresh.viewport.set(0, 0, width, rows);
    pass.render(renderer, march, fresh);
    collected.reverse();
    collected[0].viewport.set(0, 0, width, rows);
    uPast.value = collected[1].texture;
    pass.render(renderer, resolve, collected[0]);
    composite.material.uniforms.uVolume.value = collected[0].texture;
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(target, layer);
    uPastView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(pattern.matrixWorld);
    // above the dust nothing hides the stars of half the galaxy any more: they would bury the picture
    stars.update(eye, size.y, toPattern, (1 - 0.7 * smooth(0.1, 0.7, height) * inside) * (1 - (0.45 - 0.4 * smooth(0.3, 1.4, -outward)) * inside));
  }

  let scene = null;
  let before = null;
  return {
    pattern,
    stars,
    uniforms,
    /** Add the galaxy to a scene and draw the volume ahead of each of its frames. */
    attach(target) {
      scene = target;
      before = scene.onBeforeRender;
      scene.onBeforeRender = (gl, s, camera, drawTo) => {
        before.call(scene, gl, s, camera, drawTo);
        if (camera.layers.test(composite.layers)) update(drawTo, camera); // not for the label pass
      };
      scene.add(root);
    },
    /** 0 … 1: how much of the galaxy is there; at 0 it costs nothing. */
    set fade(value) {
      if (value > 0 && !root.visible) frames = 0;
      uniforms.uFade.value = value;
      root.visible = value > 0;
    },
    get fade() {
      return uniforms.uFade.value;
    },
    /** Rotation of the spiral pattern (model.patternAngle): positive is clockwise from the north pole. */
    setPatternAngle(angle) {
      pattern.rotation.y = -angle;
    },
    dispose() {
      if (scene) {
        scene.onBeforeRender = before;
        scene.remove(root);
      }
      baked.dispose();
      for (const target of [fresh, ...collected]) target.dispose();
      march.dispose();
      resolve.dispose();
      composite.material.dispose();
      stars.dispose();
      pass.dispose();
    },
  };
}
