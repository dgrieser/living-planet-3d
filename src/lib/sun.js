/**
 * A star for the HDR pipeline (pipeline.js), from a blazing point to a filtered close-up.
 *
 *   const star = createStar(scene);
 *   star.starMesh.scale.setScalar(radius);        // unit sphere; position, scale and tilt are the caller's
 *   star.starMaterial.uniforms.uTime.value += dt; // drives everything that moves
 *
 * Nothing else has to be done per frame: corona, prominences and glare follow the mesh by themselves,
 * whatever the camera does. (`corona.scale` and `corona.lookAt()` of the former star module are
 * harmless and no longer needed.)
 *
 * Uniforms, all in `starMaterial.uniforms` and shared by every part of the star:
 *   uColor       colour of the star. Its temperature is read from it unless `uTeff` is set
 *   uTeff        effective temperature in kelvin, 0 = derive from uColor
 *   uTime        seconds; one rotation takes 2π / 0.02 s
 *   uContrast    0 … 1 contrast of the granulation (Sun 0.3)
 *   uSpots       0 … 1 activity: 0.1 a quiet F star, 0.35 the Sun near its maximum, 1 a spotted M dwarf
 *   uFlare       0 … 1 how violently it flares (M dwarfs)
 *   uBrilliance  brightness of disc and glare, 1 = natural, 0.5 = through a grey filter, 2 = dazzling
 *   uFilter      −1 = automatic (default). 0 forces the overexposed naked-eye look, 1 the filtered one
 *   uStarFrac    1 / how many stellar radii the corona is drawn out to
 *
 * Exposure: like a camera, the picture adapts to how large the star appears. As a small disc it has a
 * radiance of 10 to 50 and burns out to white; once it takes up a good part of the view a filter
 * slides in and the photosphere, the chromosphere and the corona become visible. `star.filter` tells
 * how far (0 … 1), in case the caller wants to dim something along with it.
 *
 * The glare arises inside the camera and lies over everything in front of the star, so bodies that
 * cover the star have to dim it: `star.setOccluders([{ position, radius }, …])` once, with live
 * vectors – the visible part of the disc is worked out every frame. Without occluders the glare is
 * simply cut off by whatever stands in front.
 *
 * Cost: noise, cells and lanes come from one tile that is drawn on the GPU in the first frame. Its mip
 * levels also keep the fine structure from flickering when it gets smaller than a pixel.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const CORONA_EXTENT = 5; // the corona fades out this many stellar radii from the centre

const SPIN = 0.02; // radians per second of uTime, eastward like the Sun and the planets
const TILE = 1024; // texels
const GRID = [128, 64]; // longitude × latitude cells of the sunspot index
const MAX_SPOTS = 254;
const GROUPS = 26; // active regions at most
const LOOPS = 72; // per active region
const STREAMERS = 8;

export const NOISE_GLSL = /* glsl */ `
  // integer hash of the lattice point: no visible pattern, and the same on every GPU
  float hash(vec3 p) {
    uvec3 q = uvec3(ivec3(floor(p))) * uvec3(1597334673u, 3812015801u, 2798796415u);
    uint n = (q.x ^ q.y ^ q.z) * 1597334673u;
    n = (n ^ (n >> 15)) * 2246822519u;
    return float(n >> 8) * (1. / 16777216.);
  }
  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  // each octave is turned against the one before, which hides the axes of the lattice
  float fbm(vec3 p, int octaves) {
    const mat3 turn = mat3(0., 1.616, 1.212, -1.616, .7272, -.9696, -1.212, -.9696, 1.2928);
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 6; i++) {
      if (i >= octaves) break;
      v += a * noise(p);
      p = turn * p + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return v;
  }
  vec3 rotateY(vec3 p, float angle) {
    float c = cos(angle);
    float s = sin(angle);
    return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  }
  // occasional short bursts (0 most of the time, spikes up to ≈ 1) – shared by the star surface and its corona
  float flareBurst(float time) {
    float clock = time * 0.35;
    return pow(max(0.0, noise(vec3(clock, 17.3, 4.2)) * 1.9 - 0.95), 3.0) * 1.2;
  }
`;

// ---------------------------------------------------------------------------------------------------
// The tile: R granules, G fibrils, B the bright network between supergranules, A broad clouds
// ---------------------------------------------------------------------------------------------------

const TILE_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  vec3 random(ivec2 cell, int period, uint seed) {
    ivec2 m = ivec2(cell.x - period * int(floor(float(cell.x) / float(period))), cell.y - period * int(floor(float(cell.y) / float(period))));
    uvec3 v = uvec3(uint(m.x), uint(m.y), seed) * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return vec3(v >> 8) * (1. / 16777216.);
  }
  float wave(vec2 p, int period, uint seed) { // gradient noise that repeats after period cells, −1 … 1
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6. - 15.) + 10.);
    float v[4];
    for (int k = 0; k < 4; k++) {
      ivec2 o = ivec2(k & 1, k >> 1);
      float a = 6.2831853 * random(i + o, period, seed).x;
      v[k] = dot(vec2(cos(a), sin(a)), f - vec2(o));
    }
    return 1.5 * mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y);
  }
  float waves(vec2 uv, int period, int octaves, uint seed) {
    float sum = 0., a = .55;
    for (int i = 0; i < octaves; i++) {
      sum += a * wave(uv * float(period), period, seed + uint(i) * 7u);
      period *= 2;
      a *= .55;
    }
    return sum;
  }
  // Voronoi cells. x: distance to the walls (a soft minimum, which rounds the corners off),
  // y: distance to the centre, z: a number per cell
  vec3 cells(vec2 p, int period, uint seed, float sharp) {
    ivec2 base = ivec2(floor(p));
    vec2 f = fract(p);
    ivec2 home = ivec2(0);
    vec2 toHome = vec2(0.);
    float best = 9.;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 o = ivec2(i, j);
      vec2 r = vec2(o) + .08 + .84 * random(base + o, period, seed).xy - f;
      float d = dot(r, r);
      if (d < best) { best = d; toHome = r; home = o; }
    }
    float walls = 0.;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      ivec2 o = home + ivec2(i, j);
      vec2 r = vec2(o) + .08 + .84 * random(base + o, period, seed).xy - f;
      vec2 between = r - toHome;
      if (dot(between, between) > 1e-5) walls += exp(-sharp * dot(.5 * (toHome + r), normalize(between)));
    }
    return vec3(-log(walls) / sharp, sqrt(best), random(base + home, period, seed).z);
  }
  void main() {
    // granules: bright cushions of uneven size and brightness, the lanes between them widest where three meet
    vec2 warp = vec2(waves(vUv, 11, 3, 11u), waves(vUv, 11, 3, 23u));
    vec3 c = cells(vUv * 34. + warp * 1.25, 34, 3u, 11.);
    float grit = waves(vUv, 68, 3, 37u);
    float wall = c.x + .05 * grit;
    float cushion = smoothstep(-.06, .20, wall);
    float granule = .10 + .50 * cushion + .10 * smoothstep(.12, .42, wall)
                  + (.26 * (c.z - .5) + .12 * waves(vUv, 51, 2, 31u) + .10 * grit) * (.3 + .7 * cushion);
    // a few grow a dark dimple before they burst
    granule -= .22 * step(.86, c.z) * smoothstep(.24, .04, c.y);

    float fibrils = .5 + .62 * waves(vUv, 14, 5, 41u);

    vec2 bend = vec2(waves(vUv, 10, 4, 53u), waves(vUv, 10, 4, 61u));
    vec3 s = cells(vUv * 8. + bend * .95, 8, 71u, 40.);
    float grain = waves(vUv, 40, 3, 83u);
    float network = exp(-s.x * 7.5) * (.62 + .8 * grain) + .16 * grain + .10;

    float clouds = .5 + .72 * waves(vUv, 3, 4, 97u);
    gl_FragColor = clamp(vec4(granule, fibrils, network, clouds), 0., 1.);
  }
`;

const TILE_GLSL = /* glsl */ `
  uniform sampler2D uTile;
  // The tile is projected onto the sphere from three sides. The weights leave most of the surface to
  // a single side; the others are not even read there, which the explicit mip level makes legal.
  vec3 sides(vec3 p) {
    vec3 w = p * p;
    w *= w * w;
    w = max(w / (w.x + w.y + w.z) - .06, 0.);
    return w / (w.x + w.y + w.z);
  }
  vec4 around(vec3 p, vec3 w, float scale, vec2 shift, float lod) {
    vec4 sum = vec4(0.);
    if (w.x > 0.) sum += textureLod(uTile, p.zy * scale + shift, lod) * w.x;
    if (w.y > 0.) sum += textureLod(uTile, p.xz * scale + shift.yx + .37, lod) * w.y;
    if (w.z > 0.) sum += textureLod(uTile, p.xy * scale + shift + .71, lod) * w.z;
    return sum;
  }
`;

const COMMON_GLSL = /* glsl */ `
  uniform vec3 uEye;        // camera in stellar radii, in the frame of the star
  uniform float uPixel;     // angle covered by one pixel
  uniform float uFilterIn;  // 0 naked eye … 1 filtered close-up
  uniform float uTime;
`;

// ---------------------------------------------------------------------------------------------------
// Photosphere
// ---------------------------------------------------------------------------------------------------

const STAR_VERTEX = /* glsl */ `
  uniform vec3 uEye;
  uniform float uTime;
  uniform float uFlare;
  uniform sampler2D uTile;
  varying vec3 vLocal;
  flat varying float vBurst;
  flat varying float vMean;  // average of the granules, which fine detail fades into
  ${NOISE_GLSL}
  void main() {
    // position holds a direction in the picture and the share of the way to the limb: the few
    // triangles always cover exactly the part of the sphere the camera sees
    float far = max(length(uEye), 1.00001);
    vec3 axis = uEye / far;
    vec3 side = normalize(cross(abs(axis.y) > .99 ? vec3(1., 0., 0.) : vec3(0., 1., 0.), axis));
    float angle = position.z * acos(1. / far);
    vLocal = axis * cos(angle) + (side * position.x + cross(axis, side) * position.y) * sin(angle);
    vBurst = uFlare > 0. ? uFlare * flareBurst(uTime) : 0.;
    vMean = textureLod(uTile, vec2(.5), 10.).r;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(vLocal, 1.);
  }
`;

const STAR_FRAGMENT = /* glsl */ `
  ${COMMON_GLSL}
  uniform vec3 uTint;       // colour of the disc's centre (linear)
  uniform float uRadiance;
  uniform vec3 uPlanck;     // how strongly red, green and blue react to a change of temperature
  uniform vec3 uLimb;       // exponents of the limb darkening law
  uniform float uContrast;
  uniform float uSpots;
  uniform vec4 uFlareSite;  // direction and size
  uniform sampler2D uSpotGrid;
  uniform sampler2D uSpotData;
  uniform sampler2D uPlage;
  varying vec3 vLocal;
  flat varying float vBurst;
  flat varying float vMean;
  ${TILE_GLSL}

  // Sunspots at a point of the surface. x: temperature drop (0 … 1 = umbra), y: how much of the
  // convection is suppressed. px: size of a pixel on the surface.
  vec2 spots(vec3 q, vec2 map, float px) {
    vec4 ids = texelFetch(uSpotGrid, ivec2(min(map * vec2(${GRID[0]}., ${GRID[1]}.), vec2(${GRID[0] - 1}., ${GRID[1] - 1}.))), 0) * 255. + .5;
    vec2 sum = vec2(0.);
    for (int i = 0; i < 4; i++) {
      int id = int(ids[i]);
      if (id == 0) break;
      vec4 a = texelFetch(uSpotData, ivec2(id, 0), 0); // direction, radius
      vec4 b = texelFetch(uSpotData, ivec2(id, 1), 0); // orientation, stretch, seed, share of penumbra
      vec3 east = normalize(vec3(-a.z, 0., a.x));
      vec2 v = vec2(dot(q, east), dot(q, cross(east, a.xyz))) / a.w;
      float s = sin(b.x), c = cos(b.x);
      v = vec2(c * v.x + s * v.y, c * v.y - s * v.x) * vec2(1. / b.y, b.y);
      float straight = length(v);
      if (straight > 1.68) continue;
      float blur = px / a.w;                       // a pixel in spot radii
      vec4 blob = textureLod(uTile, v * .11 + b.z * vec2(7.3, 3.1), log2(max(1., blur * 1024. * .11)));
      // the outline is bent by broad noise, never by the filaments: those only fray it
      float r = straight * (1. + .95 * (blob.a - .5) + .28 * (blob.g - .5));
      // filaments run from the umbra outwards: noise that is long in radius and short in angle
      float turn = atan(v.y, v.x) * .15915494 + .035 * (blob.a - .5) * straight;
      float fine = log2(max(1., blur / max(.35, straight) * 1024. * .48));
      vec2 along = vec2(turn * 3. + b.z * 5.7, r * .075 + b.z);
      float hair = textureLod(uTile, along, fine).g * .58 + textureLod(uTile, along * vec2(3., 1.4) + .4, fine + 1.6).g * .42 - .5;
      hair = clamp(2.1 * hair, -.6, .6);
      float soft = .09 + .7 * blur;
      float inner = (b.w > .1 ? .48 : .68) + .20 * hair;
      float umbra = 1. - smoothstep(inner - .7 * soft, inner + soft, r);
      // every filament ends at a distance of its own and thins out before it does
      float outer = 1.02 + .42 * hair;
      float penumbra = b.w * (1. - smoothstep(outer - .26 - soft, outer + soft, r));
      float drop = penumbra * (.35 - .32 * hair - .07 * smoothstep(.45, 1., r));
      // the umbra is darkest in the middle and sprinkled with faint dots
      drop = mix(drop, .80 + .34 * smoothstep(.45, .05, r) - .20 * smoothstep(.52, .8, blob.g), umbra);
      if (b.z > .62 && b.w > .1) {
        // a light bridge breaks old umbrae apart
        float gap = abs(v.y * .9 + .22 * v.x + .5 * (blob.g - .5) + .12 * sin(v.x * 5.));
        drop -= umbra * .52 * (1. - smoothstep(.02, .10 + blur, gap)) * (.8 + .8 * hair);
      }
      vec2 own = vec2(max(0., drop), max(penumbra * .9, umbra));
      sum += own * own * own * own;                // merges neighbours without a crease between them
    }
    return sqrt(sqrt(sum));
  }

  vec3 turned(vec3 p, float a) {
    float c = cos(a), s = sin(a);
    return vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x);
  }

  void main() {
    // the true sphere under this pixel – neither the limb nor the shading depends on the triangles
    vec3 ray = normalize(vLocal - uEye);
    vec3 nearest = vLocal - ray * dot(vLocal, ray);
    float b = length(nearest);
    float mu = sqrt(max(0., 1. - b * b));
    vec3 p = normalize(nearest - ray * mu);
    float px = uPixel * distance(p, uEye);
    float edge = (1. - b) / px;             // pixels to the limb

    vec3 light = uTint;
    if (uFilterIn > .004) {
      vec3 q = turned(p, ${-SPIN} * uTime);
      vec3 w = sides(q);
      vec2 map = vec2(atan(q.z, q.x) * .15915494 + .5, asin(clamp(q.y, -1., 1.)) * .31830989 + .5);

      float lod = log2(${TILE}. * px) - .75 * log2(max(mu, .02)); // of a tile one radius wide
      vec4 clouds = around(q, w, .42, vec2(.21, uTime * .0003), lod - 1.25);
      vec3 bent = q + .16 * (clouds.a - .5) * vec3(1., .6, -.8) + .012 * (clouds.gar - .5);
      vec4 wide = around(bent, w, 1.9, vec2(uTime * .0005, .13), lod + .93);

      // granules live for minutes: two generations take turns, each on a new part of the tile, and the
      // turn comes at a different moment in every region
      float age = uTime * .045 + 2.6 * clouds.a + .8 * wide.a;
      vec2 life = fract(vec2(age, age + .5));
      vec2 born = floor(vec2(age, age + .5));
      float first = smoothstep(.28, .72, 1. - abs(2. * life.x - 1.));
      vec3 drift = q + .0009 * vec3(sin(uTime * .21 + q.y * 40.), cos(uTime * .17 + q.x * 40.), 0.);
      vec4 grain = vec4(0.);
      if (first > 0.) grain += first * around(drift, w, 4.6, fract(born.x * vec2(.381, .727)), lod + 2.75);
      if (first < 1.) grain += (1. - first) * around(drift, w, 4.6, fract(born.y * vec2(.381, .727) + .5), lod + 2.75);
      float fine = 0.;
      if (lod < 1.) { // close up
        if (first > 0.) fine += first * (around(drift, w, 13.7, fract(born.x * vec2(.617, .281)), lod + 3.78).r - vMean);
        if (first < 1.) fine += (1. - first) * (around(drift, w, 13.7, fract(born.y * vec2(.617, .281) + .5), lod + 3.78).r - vMean);
        fine *= smoothstep(1., -.4, lod);
      }
      // the closer the camera, the more the smaller cells take over
      float near = smoothstep(.2, -1.4, lod);
      float even = 1. / sqrt((first * first + (1. - first) * (1. - first)) * dot(w, w)); // averaged patterns lose contrast
      float granules = even * (mix(1., .22, near) * (grain.r - vMean) + fine);

      vec2 spot = spots(q, map, px / max(.25, mu));
      float plage = texture2D(uPlage, map).r;
      float lively = smoothstep(.10, .62, plage * (.45 + 1.1 * clouds.g));
      // the magnetic network: a web of bright grains around the supergranules, denser in active regions
      float web = mix(wide.b, grain.b, .35);
      float slant = 1. - mu;

      // everything as a change of temperature; the colour follows from Planck's law
      float convection = uContrast * (1. - spot.y) * (1. - .4 * lively);
      // seen from close up the cells take over from the broad pattern of the chromosphere
      float broad = .36 * (clouds.a - .5) + .30 * (wide.a - .5) + .22 * (wide.g - .5) + .50 * (web - .22);
      float heat = convection * (mix(.55, .85, near) * granules + broad * mix(1.3, .7, near));
      float faculae = (lively * (.25 + 2.2 * web) + web * web * (.35 + .7 * uSpots)) * (1. - spot.y);
      heat += faculae * (.030 + .17 * slant * sqrt(slant));
      heat -= .46 * spot.x;
      light *= exp(uPlanck * heat / (1. + heat));

      // Two ribbons of a flare light up on either side of the line between the polarities. They are
      // strings of bright kernels: sharp towards the outside, with an afterglow where they have passed.
      if (vBurst > .002 && dot(q, uFlareSite.xyz) > .5) {
        vec3 east = normalize(vec3(-uFlareSite.z, 0., uFlareSite.x));
        vec2 v = vec2(dot(q, east), dot(q, cross(east, uFlareSite.xyz))) / uFlareSite.w;
        float bow = v.x + .30 * v.y * v.y * sign(v.x) + .34 * (clouds.g - .5) + .30 * (wide.g - .5) + .12 * (grain.g - .5);
        float front = .16 + .26 * vBurst;
        float behind = front - abs(bow);          // > 0: between the ribbons
        float reach = exp(-pow(abs(v.y + .25 * sign(v.x)) / .62, 3.));
        float kernels = smoothstep(.30, .85, grain.g + .5 * (grain.r - .5));
        float ribbon = reach * (behind > 0. ? exp(-behind / .085) : exp(-behind * behind / .0009));
        float halo = exp(-dot(v, v) * 1.6);
        light *= 1. + 1.2 * vBurst * halo;
        light += vBurst * (ribbon * (vec3(1.3, .42, .10) + kernels * vec3(3.8, 2.2, .85) * ribbon) + halo * vec3(.22, .07, .012));
      }
    } else {
      light += vBurst * .4;
    }
    light *= pow(vec3(sqrt(mu * mu + .012)), uLimb);
    // An edge between a radiance of 40 and black cannot be antialiased by averaging samples. The
    // last pixels before the limb run down to ordinary brightness first.
    float peak = uRadiance * max(light.r, max(light.g, light.b));
    float soft = smoothstep(-.2, 1.8, edge);
    gl_FragColor = vec4(light * uRadiance * (peak > 1. ? pow(peak, soft - 1.) : 1.), 1.);
  }
`;

// ---------------------------------------------------------------------------------------------------
// Chromosphere and corona
// ---------------------------------------------------------------------------------------------------

const CORONA_VERTEX = /* glsl */ `
  uniform vec3 uEye;
  uniform float uFilterIn;
  uniform float uStarFrac;
  uniform mat4 uFrame;       // star radii → clip space
  uniform mat4 uRays;        // clip space → directions in the frame of the star
  varying vec3 vRay;
  varying vec3 vFrom;        // a point on the ray, close to the star
  void main() {
    if (uFilterIn < .004) { gl_Position = vec4(2., 2., 2., 1.); return; }
    float extent = 1. / uStarFrac;
    float far = length(uEye);
    vec4 centre = uFrame * vec4(0., 0., 0., 1.);
    if (far > 1.15 * extent) {
      // a billboard through the star's centre, wide enough for the outline in perspective
      vec3 out_ = uEye / far;
      vec3 side = normalize(cross(abs(out_.y) > .99 ? vec3(1., 0., 0.) : vec3(0., 1., 0.), out_));
      vec3 p = (side * position.x + cross(out_, side) * position.y) * extent * far / sqrt(far * far - extent * extent);
      vFrom = p;
      vRay = p - uEye;
      gl_Position = uFrame * vec4(p, 1.);
    } else {
      // the camera is inside: cover the whole view, at the depth of the star
      vFrom = uEye;
      vec4 ray = uRays * vec4(position.xy, -1., 1.); // on the near plane, where nothing cancels out
      vRay = ray.xyz / ray.w;
      gl_Position = vec4(position.xy, centre.w > 0. ? min(centre.z / centre.w, .99999) : .99999, 1.);
    }
  }
`;

const CORONA_FRAGMENT = /* glsl */ `
  ${COMMON_GLSL}
  uniform float uSpots;
  uniform float uStarFrac;
  uniform vec3 uTint;
  uniform float uGlow;       // exposure of everything outside the disc
  varying vec3 vRay;
  varying vec3 vFrom;
  ${TILE_GLSL}

  uniform vec4 uStreamers[${STREAMERS}]; // direction, strength
  uniform vec2 uStreamerShape[${STREAMERS}]; // width at the base, bend

  vec3 turned(vec3 p) {
    float a = ${SPIN} * uTime;
    float c = cos(a), s = sin(a);
    return vec3(c * p.x - s * p.z, p.y, c * p.z + s * p.x);
  }

  // Fine rays at a point of the corona, 0 … 1. Field lines are followed down to the surface, where the
  // pattern is looked up: over the poles they spread like those of a dipole, elsewhere the solar wind
  // pulls them straight. at: in the frame of the rotating star.
  float rays(vec3 at, float lod) {
    float r = length(at);
    vec3 m = at / r;
    float rho = sqrt(max(0., 1. - m.y * m.y));
    float rho0 = rho * pow(1. + .56 * (1. - exp(-2.2 * (r - 1.))), -.25 * smoothstep(1., .5, rho));
    vec3 foot = vec3(m.x * rho0 / max(rho, 1e-3), sign(m.y) * sqrt(max(0., 1. - rho0 * rho0)), m.z * rho0 / max(rho, 1e-3));
    vec3 w = sides(foot);
    vec4 broad = around(foot, w, .50, vec2(.13 + .006 * r, uTime * .0004), max(0., lod - .8));
    float fine = around(foot + .015 * (broad.gar - .5), w, 2.3, vec2(.004 * r, .4), max(0., lod + 1.4)).g;
    float fans = smoothstep(.24, .80, .45 * broad.a + .55 * broad.g);
    return fans * (.62 + .76 * smoothstep(.25, .80, fine)) + .10 * smoothstep(.40, .85, fine);
  }

  void main() {
    vec3 ray = normalize(vRay);
    vec3 nearest = vFrom - ray * dot(vFrom, ray);
    float b = length(nearest);
    float extent = 1. / uStarFrac;
    float ahead = dot(nearest - uEye, ray);
    float px = uPixel * max(ahead, .02);
    float far = length(uEye);
    // share of the line of sight that lies in front of the camera, which may be inside the corona
    float share = smoothstep(-.8, .8, ahead / sqrt(.6 * b * b + ahead * ahead));
    if (ahead < 0.) b = far;   // looking away from the star: nothing is closer than the camera itself
    // the disc hides what is behind it; at the very limb the depth test does so for every sample
    if (b > extent || share < .004 || b < 1. - 2. * px) discard;
    b = max(b, 1.);
    float h = b - 1.;
    float lod = log2(max(1., ${TILE}. * px / b));

    vec3 dir = nearest / max(1e-4, length(nearest));
    vec3 turnedRay = turned(ray), m = turned(dir);

    // Rays are collected on three cones around the axis from the star to the camera: near the plane of
    // the sky, in front of it and behind it. Points of one cone keep their place on the star all the way
    // out, so a radial strand is drawn as a radial strand in any perspective.
    vec3 axis = turned(uEye / far);
    vec3 outward = turnedRay - axis * dot(turnedRay, axis);
    outward /= max(1e-5, length(outward));
    float bow = asin(min(1., b / far));   // how far the nearest point leans towards the camera
    float strands = 0.;
    for (int i = 0; i < 3; i++) {
      float angle = i == 0 ? .05 : i == 1 ? .50 : -.44;
      float reached = cos(angle - bow);
      if (reached < .15) continue;
      strands += rays((outward * cos(angle) + axis * sin(angle)) * b / reached, lod) * (i == 0 ? .44 : .28) * smoothstep(.15, .5, reached);
    }

    // Helmet streamers: closed arches low down, drawn out by the solar wind into a long, thin stalk.
    // Where the line of sight comes closest to the axis of a streamer is known, so each is one term.
    float helmets = 0.;
    for (int i = 0; i < ${STREAMERS}; i++) {
      vec4 s = uStreamers[i];
      if (s.w <= 0.) continue;
      float depth = dot(s.xyz, turnedRay);
      vec3 sky = s.xyz - turnedRay * depth;
      float c = max(length(sky), .05);
      float r = b / c;
      vec2 shape = uStreamerShape[i];
      float off = atan(dot(cross(sky, m), turnedRay), dot(sky, m)) * c + shape.y * (r - 1.) / (r + 1.5);
      float up_ = (r - 1.) / .9;
      float width = shape.x * (.15 + .85 * exp(-up_ * up_)) * (1.15 / (.55 + .6 * r) );
      float x = off / width;
      float profile = exp(-x * x);
      if (profile < .015) continue;
      // threads that follow the outline of the helmet, and arches under its cusp
      float seed = float(i) * .137;
      float threads = textureLod(uTile, vec2(x * .10 + seed, r * .018 + seed), max(0., log2(1024. * .10 * px / (width * b)))).g;
      float dome = sqrt(x * x * .8 + up_ * up_ * 1.6);
      float arches = textureLod(uTile, vec2(dome * .13 + seed, .5 + .009 * atan(up_, x)), max(0., log2(1024. * .13 * px / (width * b)))).g;
      float inside = smoothstep(1.15, .75, dome);
      threads = mix(threads, mix(arches, .56, .35), inside);
      helmets += s.w * c * profile * (.45 + 1.5 * smoothstep(.30, .80, threads)) * pow(r, -2.6) * (1. - .30 * inside * smoothstep(0., .5, up_));
    }

    // Baumbach's law, compressed like the many exposures of an eclipse composite
    float inner = .55 * pow(b, -20.) + .085 * pow(b, -5.5);
    float outer = .060 * pow(b, -2.7);
    float fade = 1. - smoothstep(.30 * extent, extent, b);
    // sunlight scattered by electrons is as white as the star itself; dust further out reddens nothing
    vec3 pearl = mix(vec3(1., .80, .64), vec3(.99, .94, .95), smoothstep(0., .10, h));
    pearl = mix(pearl, vec3(.72, .86, 1.10), smoothstep(.08, .75, h));
    vec3 light = pearl * (inner * (.55 + .75 * strands) + outer * strands * strands * 2. + .24 * helmets) * fade * share;

    // chromosphere: a ragged rim of spicules, never thinner than the pixel that has to show it
    vec3 w = sides(dir);
    dir += .35 * h * cross(ray, dir) * sin(dot(dir, vec3(23., 31., 27.))); // the jets lean
    float grass = around(dir, w, 31., vec2(uTime * .0025, .3), max(0., lod + 5.)).g;
    float tuft = around(dir, w, 3.1, vec2(.6, uTime * .0012), max(0., lod + 1.6)).g;
    float tall = .0012 + .0125 * smoothstep(.30, .85, grass) * smoothstep(.25, .75, tuft);
    float thick = max(tall, 1.05 * px);
    float jets = exp(-1.4 * h / thick) * smoothstep(1.9, 1., h / thick) + .22 * exp(-h / .0065);
    light *= uGlow;
    light += vec3(1., .17, .030) * (.45 + .75 * tuft) * jets * pow(tall / thick, .8) * pow(uGlow, .6);
    gl_FragColor = vec4(light, 1.);
  }
`;

// ---------------------------------------------------------------------------------------------------
// Prominences
// ---------------------------------------------------------------------------------------------------

const PROMINENCE_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uGlow;
  uniform vec3 uEye;
  attribute vec4 aPlace;   // direction, heading on the surface
  attribute vec4 aShape;   // length, height (stellar radii), 0 hedgerow … 1 arch, seed
  varying vec3 vAt;        // along, up, across – in stellar radii, from the point on the surface
  flat varying vec3 vEye;  // the camera in the same frame
  flat varying vec3 vHalf; // half the size of the box, its middle lies vHalf.y - vShape.w above the surface
  flat varying vec4 vShape;
  flat varying float vSink;
  void main() {
    if (uGlow < .004) { gl_Position = vec4(2., 2., 2., 1.); return; }
    float a = ${SPIN} * uTime;
    vec3 up = vec3(cos(a) * aPlace.x + sin(a) * aPlace.z, aPlace.y, cos(a) * aPlace.z - sin(a) * aPlace.x);
    vec3 east = normalize(vec3(up.z, 0., -up.x));
    vec3 along = east * cos(aPlace.w) + cross(up, east) * sin(aPlace.w);
    vec3 across = cross(along, up);
    vShape = aShape;
    vShape.y *= .88 + .12 * sin(uTime * .05 + aShape.w * 31.); // it breathes over minutes
    vSink = aShape.x * aShape.x * .125 + .002;
    vHalf = vec3(.52 * aShape.x, .5 * (vShape.y * 1.1 + vSink), vShape.y * .42);
    vAt = position * 2. * vHalf + vec3(0., vHalf.y - vSink, 0.);
    vec3 e = uEye - up;
    vEye = vec3(dot(e, along), dot(e, up), dot(e, across));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(up + along * vAt.x + up * vAt.y + across * vAt.z, 1.);
  }
`;

// Cool plasma held up in the corona by magnetic fields, as a volume: rays are followed through a box
// around each prominence. It shines in front of the sky and swallows light in front of the disc, where
// the very same clouds are seen as dark filaments.
const PROMINENCE_FRAGMENT = /* glsl */ `
  uniform float uPixel;
  uniform float uTime;
  uniform float uGlow;
  uniform sampler2D uTile;
  varying vec3 vAt;
  flat varying vec3 vEye;
  flat varying vec3 vHalf;
  flat varying vec4 vShape;
  flat varying float vSink;

  float noise1(vec2 at, float lod) { return textureLod(uTile, at, lod).g; }

  void main() {
    vec3 ray = normalize(vAt - vEye);
    vec3 far = (sign(ray) * vHalf + vec3(0., vHalf.y - vSink, 0.) - vAt) / ray;
    float reach = min(far.x, min(far.y, far.z));
    // the surface of the star ends the ray
    vec3 o = vAt + vec3(0., 1., 0.);
    float half_ = dot(o, ray), under = dot(o, o) - 1.;
    if (under < 0.) discard;
    float root = half_ * half_ - under;
    bool ends_ = root > 0. && half_ < 0.;
    if (ends_) reach = min(reach, -half_ - sqrt(root));
    if (reach <= 0.) discard;

    float L = vShape.x, H = vShape.y, seed = vShape.w * 13.7;
    float px = uPixel * distance(vAt, vEye) / H;
    float lod = log2(max(1., px * 1024. * .19));
    float t = uTime * .004;
    float close = smoothstep(1.6, -.2, lod); // finer threads for the closer view
    int steps = ends_ ? 11 : 18; // in front of the disc there is less to see
    float dt = reach / float(steps);
    vec3 light = vec3(0.);
    float through = 1.;
    for (int i = 0; i < steps; i++) {
      vec3 p = vAt + ray * dt * (float(i) + .5);
      float v = (length(p + vec3(0., 1., 0.)) - 1.) / H;
      if (v < 0. || v > 1.) continue;
      float u = p.x / H, span = .5 * L / H;
      vec4 cloud = textureLod(uTile, vec2(u * .045 + seed, v * .05 + seed * .7 - t * .35), max(0., lod - 2.));
      float ends = smoothstep(1., .66, abs(u) / span);
      float density;
      if (vShape.z < .5) {
        // hedgerow: a curtain of hanging threads with a ragged top, hollow domes and trunks on the ground
        float sheet = p.z / H - .10 * sin(u * 1.7 + seed * 20.) - .04 * sin(u * 4.3 + seed) - .12 * (cloud.a - .5);
        float thick = .045 + .05 * v;
        float body = exp(-sheet * sheet / (thick * thick));
        if (body < .02) continue;
        float top = (.30 + 1.05 * textureLod(uTile, vec2(u * .035 + seed, t * .4 + seed), 1.).a) * ends;
        float lean = u + .30 * (cloud.g - .5) * v + .7 * (cloud.a - .5) * v * v;
        float threads = noise1(vec2(lean * .20 + seed, v * .024 + t * 1.2 + seed), lod) * noise1(vec2(lean * .55 + sheet * .22 - seed, v * .045 + t * 1.6 + .3), lod + 1.4) * 2.;
        if (close > 0.) threads *= mix(1., .55 + .95 * noise1(vec2(lean * 1.9 + seed, v * .13 + t * 2.4), lod + 2.4), close);
        threads = smoothstep(.40, .92, threads);
        float hollow = smoothstep(.36, .62, noise1(vec2(u * .10 + seed, v * .12 - t * .9 + .5 * seed), max(0., lod - 1.)));
        density = body * (threads * (.12 + hollow) * 1.6 + .05 * hollow) * smoothstep(top, top * .30, v) * (.45 + 1.4 * exp(-v * 4.5));
      } else {
        // arch: a twisted rope of field lines that widens towards its top, with plasma flowing through it
        vec2 q = vec2(u / (span * .80), v / .80);
        float e = length(q);
        float phi = atan(q.y, q.x) / 3.14159265;
        float wide = .045 + .13 * sin(phi * 3.14159265);
        vec2 s = vec2((e - .94 + .16 * (cloud.a - .5)) * .8, p.z / H - .20 * sin(phi * 4. + seed * 9.) * phi * (1. - phi) * 2. - .16 * (cloud.g - .5)) / wide;
        float square = dot(s, s);
        if (square > 4.5) continue;
        float twist = phi * 2.6 + seed;
        s = vec2(cos(twist) * s.x - sin(twist) * s.y, sin(twist) * s.x + cos(twist) * s.y);
        float flow = t * (vShape.w > .5 ? 2.2 : -2.2);
        float threads = noise1(vec2(phi * .08 + seed + flow, s.x * .11 + seed), lod + .6) * noise1(vec2(phi * .11 + flow - seed, s.y * .11), lod + .6) * 2.;
        if (close > 0.) threads *= mix(1., .40 + 1.25 * noise1(vec2(phi * .27 + flow * 1.5, s.x * .37 + s.y * .21 + seed), lod + 2.2), close);
        threads = smoothstep(.42, .95, threads);
        float clumps = .30 + 1.4 * smoothstep(.36, .74, noise1(vec2(phi * .20 + flow * .7 + seed, seed + s.x * .035 + s.y * .025), 1.));
        density = exp(-square * 1.1) * (threads * 2.2 + .05) * clumps * (.7 + .9 * exp(-v * 5.));
      }
      density *= smoothstep(1., .84, v);
      if (ends_) density *= 3. * exp(-6. * v); // in front of the disc only the dense foot of the curtain is dark enough to see
      float tau = density * dt / H * 16.;
      float open = exp(-tau);
      // dense knots and foot points are hotter to the eye
      vec3 glow = mix(vec3(.95, .060, .010), vec3(2., .42, .045), smoothstep(.2, 1.5, density + .5 * exp(-v * 9.)));
      light += through * (1. - open) * glow;
      through *= open;
      if (through < .02) break;
    }
    float shown = pow(uGlow, .6);
    if (ends_) light *= .22; // the exposure is made for the disc here, the clouds are but shadows on it
    gl_FragColor = vec4(light * shown, (1. - through) * .8 * shown);
  }
`;

// ---------------------------------------------------------------------------------------------------
// Coronal loops
// ---------------------------------------------------------------------------------------------------

// Hot plasma traces the magnetic field between the two polarities of an active region. Every loop is a
// ribbon that faces the camera, an arc of a circle through both foot points – which is what the field
// lines between two opposite poles look like.
const LOOP_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uGlow;
  uniform float uPixel;
  uniform vec3 uEye;
  uniform float uFlare;
  uniform float uFlareTurn;
  uniform sampler2D uLoops; // see createActivity()
  varying vec2 vAcross;    // −1 … 1 across the ribbon, 0 … 1 along it
  varying float vShine;
  flat varying float vSeed;
  flat varying float vHot;
  ${NOISE_GLSL}
  vec3 turned(vec3 p) {
    float a = ${SPIN} * uTime;
    return vec3(cos(a) * p.x + sin(a) * p.z, p.y, cos(a) * p.z - sin(a) * p.x);
  }
  vec3 mid, along, lift;
  float chord, height, bow, reach;
  vec3 arc(float t) {
    float angle = (2. * t - 1.) * reach;
    return mid + along * bow * sin(angle) + lift * (bow * cos(angle) - (bow - height));
  }
  void main() {
    vec4 aFrom = texelFetch(uLoops, ivec2(gl_InstanceID, 0), 0);
    vec4 aTo = texelFetch(uLoops, ivec2(gl_InstanceID, 1), 0);
    vec4 aArc = texelFetch(uLoops, ivec2(gl_InstanceID, 2), 0);
    if (uGlow < .004 || aTo.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
    vec3 a = turned(aFrom.xyz), b = turned(aTo.xyz);
    mid = .5 * (a + b);
    chord = .5 * distance(a, b);
    along = (b - a) / (2. * chord);
    vec3 up = normalize(mid);
    float tilt = aArc.y + .03 * sin(uTime * .11 + aFrom.w * 40.);
    lift = up * cos(tilt) + cross(along, up) * sin(tilt);
    height = chord * aArc.x * (1. + .02 * sin(uTime * .16 + aFrom.w * 70.));
    bow = (chord * chord + height * height) / (2. * height);
    reach = height > chord ? 3.14159265 - asin(chord / bow) : asin(chord / bow);
    float t = position.x;
    vec3 p = arc(t);
    vec3 tangent = arc(t + .01) - arc(t - .01);
    vec3 view = p - uEye;
    vec3 side = normalize(cross(tangent, view));
    float burst = uFlare > 0. && abs(aArc.z - uFlareTurn) < .5 ? uFlare * flareBurst(uTime) : 0.;
    bool diffuse = aFrom.w > .74;               // unresolved ones blend into a soft glow
    float width = (diffuse ? .0075 : .0005 + .0009 * fract(aFrom.w * 7.7)) * (1. + .9 * sin(3.14159265 * t)) * (1. + burst);
    float drawn = max(width, .85 * uPixel * length(view));
    p += side * position.y * drawn * 1.6;
    vAcross = vec2(position.y, t);
    vHot = burst;
    vSeed = aFrom.w;
    // the plasma thins out with height: of the tallest loops only the legs shine
    // (and in front of the bright disc the exposure leaves little of any of them)
    float over = dot(p, view) < 0. && length(cross(p, normalize(view))) < 1. ? .05 : 1.;
    vShine = aTo.w * (diffuse ? .26 : .85) * width / drawn * (exp(-(length(p) - 1.) / .055) + .05) * mix(over, .30, min(1., 2. * burst) * step(over, .5)) * (1. + 4. * burst);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
  }
`;

const LOOP_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uGlow;
  uniform sampler2D uTile;
  varying vec2 vAcross;
  varying float vShine;
  flat varying float vSeed;
  flat varying float vHot;
  void main() {
    float t = vAcross.y;
    float low = min(t, 1. - t);
    float core = exp(-3.2 * vAcross.x * vAcross.x) - .04;
    // blobs of plasma drift along the loop, its feet are the brightest part
    float drift = uTime * .0035 * (vSeed > .5 ? 1. : -1.);
    float blobs = texture2D(uTile, vec2(t * .16 + drift + vSeed * 9., vSeed * 5.3)).g;
    float feet = exp(-low * 11.);
    float shine = (.30 + 1.9 * smoothstep(.36, .76, blobs) + .9 * feet) * smoothstep(0., .02, low) * 1.5;
    vec3 gold = mix(vec3(1., .34, .07), vec3(1., .66, .30), smoothstep(.2, .9, fract(vSeed * 3.3) * .7 + .5 * feet));
    gold = mix(gold, vec3(1., .72, .42), min(1., vHot * 1.4));
    gl_FragColor = vec4(gold * max(0., core) * shine * vShine * uGlow, 1.);
  }
`;

// ---------------------------------------------------------------------------------------------------
// Glare
// ---------------------------------------------------------------------------------------------------

const GLARE_VERTEX = /* glsl */ `
  uniform vec4 uSpotlight;   // centre in clip space (xy), depth, strength
  uniform vec2 uHalf;        // half the shorter side of the picture, in clip space
  uniform float uSize;       // apparent radius of the star, in halves of the shorter side
  uniform float uTime;
  uniform float uFlare;
  varying vec2 vP;
  flat varying float vBurst;
  ${NOISE_GLSL}
  void main() {
    vBurst = uFlare > 0. ? uFlare * flareBurst(uTime) : 0.;
    if (uSpotlight.w < .002) { gl_Position = vec4(2., 2., 2., 1.); return; }
    vP = position.xy * (uSize + sqrt(min(1., uSpotlight.w)));
    gl_Position = vec4(uSpotlight.xy + vP * uHalf, uSpotlight.z, 1.);
  }
`;

const GLARE_FRAGMENT = /* glsl */ `
  uniform vec4 uSpotlight;
  uniform vec3 uTint;
  uniform float uSize;
  uniform float uDot;        // size of a pixel in the same unit
  uniform float uCore;       // radiance of the disc
  varying vec2 vP;
  flat varying float vBurst;
  uniform sampler2D uTile;
  float random(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

  // the blades of the aperture: a few slim rays, unevenly spaced and of uneven length
  float blades(float angle, float r, float e, float reach) {
    const float COUNT = 7.;
    float at = angle * COUNT * .15915494 + .37;
    float id = mod(floor(at), COUNT);
    float where = .5 + .5 * (random(id + 2.) - .5);
    float along = 1. - e / (reach * (.3 + .42 * random(id * 1.7 + 5.)));
    if (along <= 0.) return 0.;
    float across = r * abs(fract(at) - where) * 6.2831853 / COUNT;
    float slim = .0021 + .0052 * along * along;
    float w = max(slim, .9 * uDot);
    float shape = exp(-across * across / (w * w)) + .16 * exp(-across / (3.5 * w));
    return shape * along * along * along * (.5 + .5 * random(id * 2.3)) * slim / w;
  }

  void main() {
    float r = length(vP);
    float e = max(0., r - uSize);
    float strength = uSpotlight.w * (1. + 1.5 * vBurst);
    float reach = sqrt(min(1., strength));
    float angle = atan(vP.y, vP.x);
    // light scattered in the lens: a steep glow that melts the edge of the disc …
    float glow = 1.25 * exp(-e / .009) + .34 / (1. + pow(e / .030, 1.7)) + .012 / (1. + 7. * e * e);
    glow *= mix(.10, 1., smoothstep(-.014 - 5. * uDot, -2. * uDot, r - uSize)); // a planet in transit stays dark
    // … made of countless fine needles, the brighter the longer
    float lod = log2(max(1., 1024. * uDot / (6.2831853 * max(r, uDot))));
    float turn = angle * .15915494;
    float hair = textureLod(uTile, vec2(turn * 3., .317), lod + 1.6).g * .6 + textureLod(uTile, vec2(turn * 7., .733), lod + 2.8).g * .4;
    hair = smoothstep(.36, .78, hair);
    float needles = exp(-e / (reach * (.012 + .10 * hair * hair * hair)));
    float rim = 1. - smoothstep(.5, .98, e / max(.05, reach));
    // diffraction bends red light further than blue
    vec3 spread = exp(-e / max(.02, reach) * vec3(1.5, 1.9, 2.5));
    vec3 light = uTint * (glow * (.72 + .5 * hair) * rim + (needles * .17 + blades(angle, r, e, reach) * .2) * smoothstep(-.02, 0., r - uSize) * spread) * strength;
    // a star of only a few pixels: a round spot of its own, steady while it moves across the grid
    float small = 1. - smoothstep(3.5, 7., uSize / uDot);
    if (small > 0.) {
      float radius = max(uSize, 1.1 * uDot);
      light += uTint * small * min(1., strength * 2.) * uCore * smoothstep(radius + .8 * uDot, radius - .8 * uDot, r);
    }
    gl_FragColor = vec4(light, 1.);
  }
`;

// ---------------------------------------------------------------------------------------------------

// Linear RGB by temperature. First the light as it is – black body, a touch more saturated at the cool
// end –, then the disc through the filter, which shows the colour the naked eye is too dazzled to see.
const TINTS = [
  [2600, 1, 0.16, 0.02, 1, 0.13, 0.012], [3200, 1, 0.26, 0.05, 1, 0.2, 0.025], [3800, 1, 0.45, 0.16, 1, 0.3, 0.05],
  [4500, 1, 0.68, 0.42, 1, 0.42, 0.09], [5200, 1, 0.8, 0.63, 1, 0.47, 0.12], [5800, 1, 0.9, 0.8, 1, 0.64, 0.28],
  [6300, 1, 0.96, 0.95, 1, 0.85, 0.64], [6900, 0.84, 0.91, 1, 0.78, 0.89, 1], [10000, 0.55, 0.7, 1, 0.48, 0.68, 1],
];
// Blue-to-red ratio of the colour the caller chose → temperature.
const RATIOS = [[0.006, 2400], [0.023, 3000], [0.042, 3700], [0.147, 4500], [0.367, 5200], [0.578, 5800], [0.89, 6500], [1.27, 7500], [1.98, 10000]];

function lookUp(table, x, column) {
  let i = 0;
  while (i < table.length - 2 && x > table[i + 1][0]) i++;
  const k = THREE.MathUtils.clamp((x - table[i][0]) / (table[i + 1][0] - table[i][0]), 0, 1);
  return table[i][column] + (table[i + 1][column] - table[i][column]) * k;
}

const { clamp, smoothstep, lerp } = THREE.MathUtils;

function randomSequence(seed) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** Sunspot groups for a given activity, with a spatial index the shader can look them up in. */
function createActivity() {
  const grid = new THREE.DataTexture(new Uint8Array(GRID[0] * GRID[1] * 4), GRID[0], GRID[1]);
  const data = new THREE.DataTexture(new Float32Array((MAX_SPOTS + 1) * 2 * 4), MAX_SPOTS + 1, 2, THREE.RGBAFormat, THREE.FloatType);
  const plage = new THREE.DataTexture(new Uint8Array(GRID[0] * GRID[1]), GRID[0], GRID[1], THREE.RedFormat);
  plage.unpackAlignment = 1;
  plage.minFilter = plage.magFilter = THREE.LinearFilter;
  plage.wrapS = THREE.RepeatWrapping;
  const sites = []; // the larger groups: where flares happen
  const streamers = Array.from({ length: STREAMERS }, () => new THREE.Vector4());
  const streamerShapes = Array.from({ length: STREAMERS }, () => new THREE.Vector2());
  // Coronal loops, one column each: foot point and seed, foot point and brightness, height, tilt and region.
  // (A texture, because attributes changed while a frame is being drawn arrive one frame late.)
  const loops = new THREE.DataTexture(new Float32Array(GROUPS * LOOPS * 3 * 4), GROUPS * LOOPS, 3, THREE.RGBAFormat, THREE.FloatType);
  const dir = new THREE.Vector3();
  const east = new THREE.Vector3();
  const north = new THREE.Vector3();
  const field = new Float32Array(GRID[0] * GRID[1]);
  let count = 0;

  const direction = (lon, lat, out) => out.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
  // centres of the cells, looked up while the activity changes with every step of a slider
  const centres = new Float32Array(GRID[0] * GRID[1] * 3);
  for (let y = 0, i = 0; y < GRID[1]; y++) {
    for (let x = 0; x < GRID[0]; x++, i += 3) {
      direction(((x + 0.5) / GRID[0] - 0.5) * 2 * Math.PI, ((y + 0.5) / GRID[1] - 0.5) * Math.PI, dir).toArray(centres, i);
    }
  }

  /** Visit the cells within `reach` radians of (lon, lat). */
  function eachCell(lon, lat, reach, visit) {
    const [nx, ny] = GRID;
    const y0 = Math.max(0, Math.floor(((lat - reach) / Math.PI + 0.5) * ny));
    const y1 = Math.min(ny - 1, Math.floor(((lat + reach) / Math.PI + 0.5) * ny));
    for (let y = y0; y <= y1; y++) {
      const edge = Math.max(Math.abs(y / ny - 0.5), Math.abs((y + 1) / ny - 0.5)) * Math.PI;
      const span = edge + reach > 1.5 ? Math.PI : reach / Math.cos(Math.min(1.5, edge)) + (2 * Math.PI) / nx;
      const x0 = Math.floor(((lon - span) / (2 * Math.PI) + 0.5) * nx);
      const x1 = Math.min(x0 + nx - 1, Math.floor(((lon + span) / (2 * Math.PI) + 0.5) * nx));
      for (let x = x0; x <= x1; x++) if (visit((((x % nx) + nx) % nx) + y * nx) === false) return false;
    }
    return true;
  }

  function addSpot(lon, lat, radius, { turn = 0, stretch = 1, seed, penumbra }) {
    if (count >= MAX_SPOTS || radius < 0.0012) return;
    const reach = radius * 1.7 * Math.max(stretch, 1 / stretch);
    const cells = grid.image.data;
    // a spot that does not fit into every cell it touches would be cut off at the cell's border
    if (!eachCell(lon, lat, reach, (cell) => cells[cell * 4 + 3] === 0)) return;
    count++;
    eachCell(lon, lat, reach, (cell) => {
      let slot = cell * 4;
      while (cells[slot]) slot++;
      cells[slot] = count;
    });
    direction(lon, lat, dir);
    data.image.data.set([dir.x, dir.y, dir.z, radius], count * 4);
    data.image.data.set([turn, stretch, seed, penumbra], (MAX_SPOTS + 1 + count) * 4);
  }

  /** Loops between the leading spot of a group and those that follow it, in bundles that share a height and a tilt. */
  function addLoops(group, lon, poles, site, slot) {
    const random = randomSequence(104729 + 31 * slot);
    const { data: texels, width } = loops.image;
    let bundle = null;
    for (let i = 0; i < LOOPS; i++) {
      const strand = (i % 12) / 11;
      if (i % 12 === 0) {
        const spread = () => (random() - 0.5) * 2;
        bundle = {
          pole: poles[Math.floor(random() ** 1.5 * poles.length)], height: 0.42 + 0.55 * random(), tilt: 1.1 * (random() - 0.5), bright: 0.3 + 0.7 * random(),
          from: [spread(), spread()], to: [spread(), spread()], fromStep: [spread(), spread()], toStep: [spread(), spread()],
        };
      }
      const column = slot * LOOPS + i;
      const wide = 1 / Math.cos(group.lat);
      // the strands of a bundle stand side by side like the hoops of a barrel, the outer ones taller
      const near = (from, step) => (0.75 * from + 0.8 * step * (strand - 0.3) + 0.12 * (random() - 0.5)) * group.size;
      const { pole } = bundle;
      direction(lon + near(bundle.from[0], bundle.fromStep[0]) * wide, group.lat + near(bundle.from[1], bundle.fromStep[1]), dir);
      texels.set([dir.x, dir.y, dir.z, random()], column * 4);
      direction(pole.lon + near(bundle.to[0], bundle.toStep[0]) * wide, pole.lat + near(bundle.to[1], bundle.toStep[1]), dir);
      const bright = group.grown * smoothstep(group.size, 0.008, 0.032) * bundle.bright * (0.35 + 0.9 * random() ** 2);
      texels.set([dir.x, dir.y, dir.z, bright], (width + column) * 4);
      texels.set([bundle.height * (0.72 + 0.5 * strand + 0.05 * random()), bundle.tilt + 0.45 * (strand - 0.5) + 0.04 * (random() - 0.5), site, 0], (2 * width + column) * 4);
    }
  }

  /** Helmet streamers stand on the neutral line: around the equator when the star is quiet, anywhere when it is active. */
  function placeStreamers(activity) {
    const random = randomSequence(60013);
    streamers.forEach((streamer, i) => {
      const lon = i * 2.39996 + 0.5 * random();
      const lat = (0.10 + 0.75 * smoothstep(activity, 0.1, 0.75) * random()) * Math.sin(2 * lon + 0.6 + i) + 0.12 * (random() - 0.5);
      direction(lon, lat, dir);
      streamer.set(dir.x, dir.y, dir.z, 0.45 + 0.55 * random());
      streamerShapes[i].set(0.24 + 0.16 * random(), (random() - 0.5) * 0.30);
    });
  }

  return {
    grid, data, plage, sites, loops, streamers, streamerShapes,
    groups: 0, // active regions in use
    build(activity) {
      count = 0;
      sites.length = 0;
      this.groups = 0;
      grid.image.data.fill(0);
      const cool = smoothstep(activity, 0.5, 0.95); // M dwarfs: few, huge, at all latitudes
      const groups = Array.from({ length: GROUPS }, (_, i) => {
        const own = randomSequence(7919 * (i + 1)); // every group keeps its shape while others come and go
        const r = Array.from({ length: 8 }, own);
        const wanted = activity * 1.15 * 26;
        const grown = clamp((wanted - i * 0.9) / 3.5, 0, 1); // appears by growing, never by popping up
        const south = i % 2 ? -1 : 1;
        return {
          grown, r, random: own,
          lon: i * 2.39996 + r[0] * 0.9 - Math.PI,
          lat: south * lerp(0.13 + 0.38 * r[1], 0.12 + 1.05 * r[1], cool),
          size: lerp(0.02 + 0.042 * r[2] * r[2], 0.055 + 0.15 * r[2] * r[2], cool) * Math.sqrt(grown),
        };
      });
      // the largest first: they are the ones that must not be missing
      const order = [...groups].sort((a, b) => b.size - a.size);
      for (const [slot, g] of order.entries()) {
        if (g.grown <= 0) break;
        this.groups = slot + 1;
        const { random } = g;
        const lon = Math.atan2(Math.sin(g.lon), Math.cos(g.lon));
        const spread = 1 / Math.cos(g.lat);
        const tilt = -Math.sign(g.lat) * (0.1 + 0.25 * g.r[3]); // Joy's law: the leading spot lies closer to the equator
        // eastward rotation runs towards smaller longitudes in this frame, so the leader does too
        addSpot(lon, g.lat, g.size, { turn: g.r[4] * 3, stretch: 1 + 0.22 * g.r[5], seed: g.r[6], penumbra: 1 });
        if (g.size > 0.028) sites.push([lon + g.size * 1.6 * spread, g.lat, g.size * 3]);
        const site = g.size > 0.028 ? sites.length - 1 : -9;
        const followers = 2 + Math.floor(g.r[7] * 4);
        const poles = [];
        for (let k = 0; k < followers; k++) {
          const away = g.size * (2.2 + 1.35 * k + random());
          const pole = { lon: lon + away * spread, lat: g.lat + away * tilt + g.size * (random() - 0.5) * 1.6 };
          poles.push(pole);
          addSpot(pole.lon, pole.lat,
            g.size * (0.68 - 0.13 * k) * (0.6 + 0.5 * random()),
            { turn: random() * 3, stretch: 1 + 0.4 * random(), seed: random(), penumbra: k < 2 ? 1 : 0.75 });
        }
        for (let k = 0; k < 9; k++) {
          const away = g.size * (random() * 7.5 - 1.2);
          const radius = g.size * lerp(0.07 + 0.14 * random(), 0.03 + 0.09 * random(), cool);
          addSpot(lon + away * spread, g.lat + away * tilt + g.size * (random() - 0.5) * 3.2, radius,
            { turn: random() * 3, stretch: 1 + 0.5 * random(), seed: random(), penumbra: radius > 0.011 ? 0.7 : 0 });
        }
        addLoops(g, lon, poles, site, slot);
      }
      // plage: around every group, larger and fainter where a group has decayed already
      const random = randomSequence(90121);
      const patches = groups.map((g) => {
        const lon = g.lon + (g.size * 2.4) / Math.cos(g.lat);
        return { dir: direction(lon, g.lat, new THREE.Vector3()), lon, lat: g.lat, wide: 0.05 + g.size * 2.3, weight: 0.95 * g.grown };
      });
      for (let i = 0; i < 22; i++) {
        const lon = i * 2.39996 + 1.1;
        const lat = (i % 2 ? -1 : 1) * lerp(0.14 + 0.36 * random(), 0.1 + random(), cool);
        patches.push({ dir: direction(lon, lat, new THREE.Vector3()), lon, lat, wide: 0.07 + 0.09 * random(), weight: activity * (0.25 + 0.4 * random()) });
      }
      field.fill(0);
      for (const { dir: centre, lon, lat, wide, weight } of patches) {
        if (weight <= 0) continue;
        east.set(-Math.sin(lon), 0, Math.cos(lon));
        north.crossVectors(east, centre);
        eachCell(Math.atan2(Math.sin(lon), Math.cos(lon)), lat, Math.min(1.5, wide * 3.2), (cell) => {
          const cx = centres[cell * 3];
          const cy = centres[cell * 3 + 1];
          const cz = centres[cell * 3 + 2];
          if (cx * centre.x + cy * centre.y + cz * centre.z < 0) return;
          const x = (cx * east.x + cz * east.z) / (wide * 1.55); // the rotation shears old regions along the parallels
          const y = (cx * north.x + cy * north.y + cz * north.z) / wide;
          const square = x * x + y * y;
          if (square < 7) field[cell] = 1 - (1 - field[cell]) * (1 - weight * Math.exp(-square));
        });
      }
      for (let i = 0; i < field.length; i++) plage.image.data[i] = Math.round(255 * field[i]);
      placeStreamers(activity);
      grid.needsUpdate = data.needsUpdate = plage.needsUpdate = loops.needsUpdate = true;
    },
    dispose() {
      for (const texture of [grid, data, plage, loops]) texture.dispose();
    },
  };
}

/** Rings of points from the middle of the visible cap to its limb, the outermost one dense enough to look round. */
function capGeometry() {
  const RINGS = [[0, 1], [0.3, 8], [0.6, 16], [0.86, 48], [1, 192]];
  const positions = [];
  const index = [];
  let inner = 0;
  RINGS.forEach(([share, count], ring) => {
    const outer = positions.length / 3;
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count;
      positions.push(Math.cos(angle), Math.sin(angle), share);
    }
    if (ring) {
      // zip the two rings together: always advance on the one that lags behind
      const before = RINGS[ring - 1][1];
      let a = 0;
      let b = 0;
      while (a < before || b < count) {
        const onOuter = b < count && (before === 1 || a >= before || (b + 0.5) / count <= (a + 0.5) / before);
        if (onOuter) index.push(inner + (a % before), outer + b, outer + ((b + 1) % count));
        else if (before > 1) index.push(inner + a, outer + (b % count), inner + ((a + 1) % before));
        if (onOuter) b++;
        else a++;
      }
    }
    inner = outer;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  geometry.boundingBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  return geometry;
}

function createProminences(uniforms) {
  const random = randomSequence(5077);
  const COUNT = 30;
  const place = new Float32Array(COUNT * 4);
  const shape = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    const crown = i % 4 === 3; // quiet ones around the poles lie along the parallels, the others cross them
    const lon = i * 2.39996 + 0.7 * random();
    const lat = (i % 2 ? -1 : 1) * (crown ? 0.95 + 0.2 * random() : 0.08 + 0.62 * random());
    const heading = crown ? 0.3 * (random() - 0.5) : Math.PI / 2 + 1.5 * (random() - 0.5);
    const arch = !crown && random() < 0.45 ? 1 : 0;
    const height = arch ? 0.05 + 0.11 * random() ** 2 : 0.035 + 0.055 * random() ** 1.5;
    const length = arch ? height * (1.9 + 1.0 * random()) : height * (3 + 3.5 * random());
    place.set([Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon), heading], i * 4);
    shape.set([length, height, arch, random()], i * 4);
  }
  const box = new THREE.BoxGeometry(1, 1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = box.index;
  geometry.setAttribute('position', box.getAttribute('position'));
  geometry.setAttribute('aPlace', new THREE.InstancedBufferAttribute(place, 4));
  geometry.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 4));
  geometry.instanceCount = COUNT;
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, vertexShader: PROMINENCE_VERTEX, fragmentShader: PROMINENCE_FRAGMENT,
    // light is added, and what lies behind is dimmed
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  mesh.name = 'prominences';
  return mesh;
}

function createLoops(uniforms) {
  const SEGMENTS = 30;
  const positions = [];
  const index = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    // closer together at the feet, where the small loops bend most
    const t = 0.5 - 0.5 * Math.cos((Math.PI * i) / SEGMENTS);
    positions.push(0.6 * t + 0.4 * (i / SEGMENTS), -1, 0, 0.6 * t + 0.4 * (i / SEGMENTS), 1, 0);
    if (i < SEGMENTS) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, vertexShader: LOOP_VERTEX, fragmentShader: LOOP_FRAGMENT,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  mesh.name = 'loops';
  return mesh;
}

/** Draw the tile. Runs once per renderer, inside the first frame that shows the star. */
function bakeTile(renderer) {
  const target = new THREE.WebGLRenderTarget(TILE, TILE, {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  });
  const material = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: TILE_FRAGMENT, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  });
  const quad = new FullScreenQuad(material);
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(previous);
  quad.dispose();
  material.dispose();
  return target;
}

/**
 * Photosphere, chromosphere, prominences, corona and glare. See the top of the file.
 * @param {THREE.Object3D} scene
 */
export function createStar(scene) {
  const activity = createActivity();
  const size = new THREE.Vector2();
  const eye = new THREE.Vector3();
  const centre = new THREE.Vector3();
  const ball = new THREE.Sphere();
  const limb = new THREE.Vector3();
  const uniforms = {
    uColor: { value: new THREE.Color(0xffedc4) },
    uTeff: { value: 0 },
    uTime: { value: 0 },
    uContrast: { value: 0.3 },
    uSpots: { value: 0.35 },
    uFlare: { value: 0 },
    uBrilliance: { value: 1 },
    uFilter: { value: -1 },
    uStarFrac: { value: 1 / CORONA_EXTENT },
    // worked out every frame, see update()
    uTile: { value: null },
    uSpotGrid: { value: activity.grid },
    uSpotData: { value: activity.data },
    uPlage: { value: activity.plage },
    uEye: { value: new THREE.Vector3(0, 0, 10) },
    uPixel: { value: 0.001 },
    uFilterIn: { value: 0 },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uRadiance: { value: 1 },
    uPlanck: { value: new THREE.Vector3() },
    uLimb: { value: new THREE.Vector3() },
    uFlareSite: { value: new THREE.Vector4(1, 0, 0, 0.1) },
    uFlareTurn: { value: -1 },
    uLoops: { value: activity.loops },
    uStreamers: { value: activity.streamers },
    uStreamerShape: { value: activity.streamerShapes },
    uGlow: { value: 0 },
    uFrame: { value: new THREE.Matrix4() },
    uRays: { value: new THREE.Matrix4() },
  };
  const glareUniforms = {
    uSpotlight: { value: new THREE.Vector4() },
    uHalf: { value: new THREE.Vector2() },
    uSize: { value: 0 },
    uDot: { value: 0 },
    uCore: { value: 1 },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uTile: uniforms.uTile,
    uTime: uniforms.uTime,
    uFlare: uniforms.uFlare,
  };

  const starMaterial = new THREE.ShaderMaterial({ uniforms, vertexShader: STAR_VERTEX, fragmentShader: STAR_FRAGMENT });
  const starMesh = new THREE.Mesh(capGeometry(), starMaterial);
  starMesh.name = 'star';
  // the triangles exist only on the GPU, so a ray is tested against the sphere itself
  starMesh.raycast = (raycaster, hits) => {
    ball.set(centre.setFromMatrixPosition(starMesh.matrixWorld), starMesh.matrixWorld.getMaxScaleOnAxis());
    const point = raycaster.ray.intersectSphere(ball, new THREE.Vector3());
    if (!point) return;
    const distance = point.distanceTo(raycaster.ray.origin);
    if (distance >= raycaster.near && distance <= raycaster.far) hits.push({ distance, point, object: starMesh });
  };
  const prominences = createProminences(uniforms);
  prominences.renderOrder = 3;
  const loops = createLoops(uniforms);
  loops.renderOrder = 4;
  starMesh.add(prominences, loops);

  const plane = new THREE.PlaneGeometry(2, 2);
  const corona = new THREE.Mesh(plane, new THREE.ShaderMaterial({
    uniforms, vertexShader: CORONA_VERTEX, fragmentShader: CORONA_FRAGMENT,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  corona.name = 'corona';
  corona.renderOrder = 2;
  const glare = new THREE.Mesh(plane, new THREE.ShaderMaterial({
    uniforms: glareUniforms, vertexShader: GLARE_VERTEX, fragmentShader: GLARE_FRAGMENT,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  }));
  glare.name = 'glare';
  glare.renderOrder = 20; // it happens in the lens, in front of everything
  scene.add(starMesh, corona, glare);

  const toStar = new THREE.Vector3();
  const toBody = new THREE.Vector3();
  const clip = new THREE.Vector4();
  const inverse = new THREE.Matrix4();
  let occluders = [];
  let builtFor = -1;
  let tile = null;
  let filter = 0;
  let leftOver = 1;
  let drawnFrame = -1;
  let drawnCamera = null;

  /**
   * Share of the disc that no occluder covers; `toStar` is moved to the middle of what is left and
   * `leftOver` becomes its size. A small body in transit only dims the light.
   */
  function visiblePart(radius) {
    leftOver = 1;
    const distance = toStar.length();
    if (!occluders.length || distance <= radius) return 1;
    const disc = Math.asin(Math.min(1, radius / distance));
    let visible = 1;
    for (const body of occluders) {
      if (body.visible === false) continue;
      toBody.copy(body.position).sub(eye);
      const near = toBody.length();
      if (near > distance || !(body.radius > 0)) continue;
      const cover = Math.asin(Math.min(1, body.radius / near));
      const apart = toBody.angleTo(toStar);
      if (apart >= disc + cover) continue;
      let hidden;
      if (apart <= Math.abs(cover - disc)) hidden = Math.min(1, (cover / disc) ** 2);
      else {
        // the lens two overlapping circles have in common
        const a = Math.acos(clamp((apart ** 2 + disc ** 2 - cover ** 2) / (2 * apart * disc), -1, 1));
        const b = Math.acos(clamp((apart ** 2 + cover ** 2 - disc ** 2) / (2 * apart * cover), -1, 1));
        hidden = (disc ** 2 * (a - Math.sin(a) * Math.cos(a)) + cover ** 2 * (b - Math.sin(b) * Math.cos(b))) / (Math.PI * disc ** 2);
      }
      hidden = clamp(hidden, 0, 1);
      visible *= 1 - hidden;
      const bite = smoothstep(cover / disc, 0.45, 0.8) * smoothstep(apart, 0, Math.max(1e-6, 0.6 * (disc - cover)));
      if (visible > 0 && bite > 0) {
        // to the middle of the crescent's widest part: away from the body, across the line of sight
        const hiddenWidth = clamp((disc + cover - apart) / (2 * disc), 0, 1);
        leftOver *= lerp(1, 1 - hiddenWidth, bite);
        toBody.multiplyScalar(distance / (near * Math.cos(apart))).sub(toStar).normalize();
        toStar.addScaledVector(toBody, -radius * hiddenWidth * bite);
      }
    }
    return visible;
  }

  function update(renderer, camera) {
    const { frame } = renderer.info.render;
    if (frame === drawnFrame && camera === drawnCamera) return;
    drawnFrame = frame;
    drawnCamera = camera;
    if (!tile) {
      tile = bakeTile(renderer);
      uniforms.uTile.value = tile.texture;
      drawnFrame = renderer.info.render.frame; // the bake counted as a frame of its own
    }
    const u = uniforms;
    const spots = Math.round(clamp(u.uSpots.value, 0, 1) * 100) / 100;
    if (spots !== builtFor) {
      builtFor = spots;
      activity.build(spots);
      loops.geometry.instanceCount = activity.groups * LOOPS;
    }

    const target = renderer.getRenderTarget();
    if (target) size.set(target.width, target.height);
    else renderer.getDrawingBufferSize(size);
    const shorter = Math.min(size.x, size.y);
    const { elements: projection } = camera.projectionMatrix;
    centre.setFromMatrixPosition(starMesh.matrixWorld);
    eye.setFromMatrixPosition(camera.matrixWorld);
    toStar.copy(centre).sub(eye);
    const distance = toStar.length();
    const radius = starMesh.matrixWorld.getMaxScaleOnAxis();
    inverse.copy(starMesh.matrixWorld).invert();
    u.uEye.value.copy(eye).applyMatrix4(inverse);
    u.uPixel.value = 2 / (projection[5] * size.y);
    u.uFrame.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(starMesh.matrixWorld);
    // directions only: the camera's own position is left out
    u.uRays.value.copy(camera.matrixWorld).setPosition(0, 0, 0).multiply(camera.projectionMatrixInverse);
    u.uRays.value.premultiply(inverse.setPosition(0, 0, 0));

    // apparent radius in halves of the shorter side
    const tangent = distance > radius * 1.0001 ? radius / Math.sqrt(distance * distance - radius * radius) : 50;
    const apparent = (tangent * projection[5] * size.y) / shorter;
    const wanted = u.uFilter.value;
    if (wanted >= 0) filter = clamp(wanted, 0, 1);
    else {
      const k = clamp(Math.log(apparent / 0.13) / Math.log(0.38 / 0.13), 0, 1);
      filter = k * k * (3 - 2 * k);
    }
    u.uFilterIn.value = filter;

    // colour and brightness follow the temperature
    const color = u.uColor.value;
    const teff = u.uTeff.value > 0 ? u.uTeff.value : lookUp(RATIOS, color.b / Math.max(1e-4, color.r), 1);
    const brilliance = u.uBrilliance.value;
    const hot = clamp((teff / 5772) ** 4.4, 0.05, 2.2); // Stefan and Boltzmann, as the eye sees it
    const blaze = Math.max(2.6, 44 * hot) * brilliance;
    const stop = filter * (2 - filter); // the disc is tamed before the glare has gone: never a bare white circle
    u.uRadiance.value = Math.exp(lerp(Math.log(Math.max(1e-3, blaze)), Math.log(Math.max(1e-3, (2.2 - 0.1 * smoothstep(teff, 5900, 7000)) * Math.sqrt(brilliance))), stop));
    const [r, g, b, rf, gf, bf] = [1, 2, 3, 4, 5, 6].map((column) => lookUp(TINTS, teff, column));
    u.uTint.value.set(lerp(r, rf, stop), lerp(g, gf, stop), lerp(b, bf, stop));
    glareUniforms.uTint.value.set(r, g, b);
    // hc / λkT for 640, 545 and 455 nm, spread a little further apart: dark regions glow red, not brown
    u.uPlanck.value.set(17500 / teff, 28500 / teff, 39000 / teff);
    const darkening = clamp(5772 / teff, 0.8, 1.6);
    const hotter = smoothstep(teff, 5000, 7000); // the limb is always redder than the middle, least so on hot stars
    u.uLimb.value.set(lerp(0.85, 0.6, hotter), lerp(1.7, 0.8, hotter), lerp(2.6, 1.05, hotter)).multiplyScalar(darkening);
    limb.set(0.3, 0.36, 0.44).multiplyScalar(darkening * darkening);
    u.uLimb.value.lerp(limb, 1 - stop); // no coloured edge around an overexposed disc
    // the closer the view, the more the exposure is made for the disc
    u.uGlow.value = filter * filter * Math.sqrt(brilliance) * lerp(1, 0.28, smoothstep(apparent, 0.42, 1.2)) * lerp(1, 0.55, smoothstep(apparent, 1.2, 4));

    // flares happen in one of the larger groups; the site changes between two bursts
    const { sites } = activity;
    if (sites.length && u.uFlare.value > 0) {
      const turn = Math.floor(u.uTime.value * 0.35 + 0.5);
      const site = (turn * 7 + 3) % sites.length;
      const [lon, lat, reach] = sites[site];
      u.uFlareTurn.value = site;
      u.uFlareSite.value.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon), reach);
    }

    // glare: as strong as the light that reaches the lens, fading as the filter slides in
    const visible = visiblePart(radius);
    centre.copy(eye).add(toStar);
    clip.set(centre.x, centre.y, centre.z, 1).applyMatrix4(camera.matrixWorldInverse);
    const inFront = clip.z < 0;
    clip.applyMatrix4(camera.projectionMatrix);
    const bySize = clamp((apparent / 0.1) ** 0.3, 0.22, 1);
    const strength = inFront ? Math.sqrt(visible) * bySize * (1 - filter) ** 1.6 * Math.min(1.3, hot ** 0.18) * Math.min(2, brilliance) : 0;
    glareUniforms.uSpotlight.value.set(clip.x / clip.w, clip.y / clip.w, occluders.length ? 0 : clamp(clip.z / clip.w - 1e-5, -1, 1), strength);
    glareUniforms.uHalf.value.set(shorter / size.x, shorter / size.y);
    glareUniforms.uSize.value = apparent * leftOver;
    glareUniforms.uDot.value = 2 / shorter;
    glareUniforms.uCore.value = blaze;
    glare.material.depthTest = !occluders.length;
  }

  for (const part of [starMesh, prominences, loops, corona, glare]) {
    if (part !== starMesh) {
      part.frustumCulled = false; // placed by their shaders
      part.raycast = () => {};
    }
    part.onBeforeRender = (renderer, _scene, camera) => update(renderer, camera);
  }
  starMaterial.addEventListener('dispose', () => {
    tile?.dispose();
    tile = null;
    activity.dispose();
  });

  return {
    starMesh, starMaterial, corona, prominences, loops, glare,
    /** Bodies that can stand in front of the star: `[{ position: Vector3, radius: number }]`, read every frame. */
    setOccluders(list) {
      occluders = list;
    },
    /** 0 = the star is a dazzling disc, 1 = seen through the filter (as of the last drawn frame). */
    get filter() {
      return filter;
    },
  };
}
