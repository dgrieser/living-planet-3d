/**
 * Earth's surface under any climate: the globe of the axial-tilt simulation.
 *
 * The maps of the shared Earth (../../lib/earth.js) are taken through the climate of the moment before the
 * Sun lights them. Per latitude the caller hands over the seasonal mean, the permanent ice, the year-round
 * livability and the annual mean (setRows), and the shader turns them into what a place looks like with the
 * ramps of C.SURFACE, the same ones climate.js applies: snow settles on the land and thins out in forests,
 * the sea freezes into plates with leads between them, the land goes dormant, parched and finally baked,
 * the hot seas retreat from their shelves and leave salt behind, and the ice sheets the map paints melt off
 * the rock where the *year* is warm. Fronts follow the ground: heights are colder, and noise makes the
 * rest ragged – every front the same way, so a locally colder spot is both snowier and browner.
 *
 * On top of the lit globe the shader draws what belongs to the surface itself and has to stay exactly on
 * it: the insolation and temperature overlays, the shading of what is not livable, and the latitude
 * circles and the day–night boundary as lines of constant width in CSS pixels.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { EARTH_GLSL, EARTH_VERTEX, followEye, loadEarthMaps } from '../../lib/earth.js';
import { GUIDE_LAYER } from '../../lib/pipeline.js';
import { NOISE_GLSL } from '../../lib/sun.js';
import * as C from './climate.js';
import * as S from './physics.js';

export const ROWS = 128; // latitude rows of the climate texture (row 0 = south pole)
export const MAX_LINES = 16; // latitude circles drawn on the globe
const MAX_BANDS = 4; // livable latitude bands; the model never produces more than 2
const RAMP_STEPS = 256;

const SURF = C.SURFACE;
const FADE = C.OVERLAY_FADE;
const num = (v) => v.toFixed(4);
const decodeTemp = (channel) => `(${channel} * ${num(SURF.tempRangeC.max - SURF.tempRangeC.min)} + ${num(SURF.tempRangeC.min)})`;
const coldRamp = (ramp) => `(1. - smoothstep(${num(ramp.fullC)}, ${num(ramp.onsetC)}, tC))`; // GLSL wants ascending edges
const hotRamp = (ramp) => `smoothstep(${num(ramp.onsetC)}, ${num(ramp.fullC)}, tC)`;

/**
 * Noise on the whole globe, drawn once into a map with mip levels – cheaper than working it out in every
 * pixel, and it cannot flicker when the planet is small.
 * R: fine detail, G: raggedness of the climate fronts, B: broad patches, A: plates (0 on their borders)
 */
const GRAIN_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  ${NOISE_GLSL}
  vec3 scatter(vec3 cell) {
    return vec3(hash(cell), hash(cell + vec3(37., 11., 5.)), hash(cell + vec3(3., 71., 29.)));
  }
  // distance to the border between two cells of a Voronoi pattern
  float plates(vec3 p) {
    vec3 base = floor(p), f = fract(p);
    float first = 9., second = 9.;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
      vec3 o = vec3(x, y, z);
      float d = length(o + scatter(base + o) - f);
      if (d < first) { second = first; first = d; }
      else if (d < second) second = d;
    }
    return second - first;
  }
  void main() {
    float lon = vUv.x * 6.28318530718, lat = (vUv.y - .5) * 3.14159265359;
    vec3 p = vec3(-cos(lon) * cos(lat), sin(lat), sin(lon) * cos(lat));
    float detail = fbm(p * 7. + 7., 6);
    float front = fbm(p * 3.4 + vec3(17., 2., 41.), 5);
    float broad = fbm(p * 1.9 + vec3(19., 4., 27.), 4);
    vec3 bent = p + .05 * (vec3(noise(p * 9.), noise(p * 9. + 31.), noise(p * 9. + 67.)) - .5)
                  + .016 * (vec3(noise(p * 34.), noise(p * 34. + 31.), noise(p * 34. + 67.)) - .5);
    float floes = min(plates(bent * 15.) * 1.5, .16 + plates(bent * 38.) * 1.3);
    gl_FragColor = clamp(vec4((vec3(detail, front, broad) - .5) * 1.5 + .5, floes), 0., 1.);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uRelief;    // coast (0.5), heights above and depths below it
  uniform bool uHasRelief;
  uniform sampler2D uGrain;     // baked noise, see GRAIN_FRAGMENT
  uniform sampler2D uRows;      // per latitude: R seasonal mean, G permanent ice, B year-round livability, A annual mean
  uniform sampler2D uRamp;      // the colour ramp of the overlays, as in the panel's legend
  uniform sampler2D uBandRows;  // per latitude: seasonal mean on that ramp (R)
  uniform float uCoarse;        // mip level of uMap that blurs away the landscape
  uniform vec3 uSunDir;
  uniform vec3 uSunlight;
  uniform float uDecl;          // solar declination (rad)
  uniform float uTime;
  uniform float uSurface;       // the switches of the panel, 0 … 1
  uniform float uHeat;
  uniform float uHeatScale;     // insolation (fraction of S0) at the end of the ramp
  uniform float uTemps;
  uniform float uLivable;
  uniform float uGuides;        // 0 in Cinema view
  uniform float uLineInk;       // the lines fade out while the globe is small
  uniform float uGlobePx;       // its radius in CSS pixels
  uniform vec2 uBands[${MAX_BANDS}]; // livable latitudes [from, to] (rad)
  uniform int uBandCount;
  uniform float uPixels;        // drawn pixels per CSS pixel
  uniform int uLineCount;
  uniform vec4 uLines[${MAX_LINES}];      // latitude (rad), width (CSS px), opacity, 1 = changes colour at night
  uniform vec3 uLineColors[${MAX_LINES}];
  uniform vec3 uNightColor;
  uniform vec4 uTerminator;     // colour, opacity
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vToEye;
  const float PI = 3.141592653589793;
  ${EARTH_GLSL}

  // what a place is made of: linear albedos
  const vec3 SNOW = vec3(.80, .84, .89);
  const vec3 OLD_ICE = vec3(.62, .74, .86);
  const vec3 PACK = vec3(.60, .68, .76);
  const vec3 YOUNG_ICE = vec3(.20, .29, .38);
  const vec3 LEAD = vec3(.012, .030, .055);
  const vec3 DORMANT = vec3(.23, .165, .085);
  const vec3 SOIL_DARK = vec3(.150, .098, .056);
  const vec3 SOIL_PALE = vec3(.33, .235, .135);
  const vec3 FLUSH = vec3(.13, .20, .065);
  const vec3 OCHRE = vec3(.40, .255, .125);
  const vec3 BLEACH = vec3(.55, .45, .31);
  const vec3 BAKED = vec3(.215, .088, .048);
  const vec3 PLAYA = vec3(.50, .40, .30);
  const vec3 CRUST = vec3(.76, .73, .67);
  const vec3 DUST = vec3(.50, .34, .19);
  const vec3 ROCK = vec3(.135, .120, .102);
  const vec3 TUNDRA = vec3(.115, .125, .050);
  const vec3 DEEP_SEA = vec3(.006, .020, .055);
  const vec3 BRINE = vec3(.026, .060, .050);
  const vec3 SHELF_MUD = vec3(.30, .235, .155);
  const vec3 ABYSS = vec3(.105, .088, .074);

  float luma(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
  float heightAt(vec2 uv) { return texture2D(uRelief, uv).r; }
  // a front that eats its way through the landscape: 0 … 1 cover becomes patches with an edge of their own
  float ragged(float amount, float grain, float edge) {
    return smoothstep(-edge, edge, amount * (1. + 2. * edge) - edge - grain) ;
  }

  /** The ground of the moment. Changes land (0 … 1) and returns what the lighting needs to know in out values. */
  vec3 climate(vec3 base, vec4 row, vec4 grain, float q, vec3 N, inout float land, out float open, out float cover, out float hot) {
    float relief = uHasRelief ? heightAt(vUv) : mix(.2, .62, land);
    land *= smoothstep(.40, .50, relief);      // reefs and polar ice the map paints on the sea are not land
    float height = pow(max(0., relief - .56) / .44, 2.) * 6.5;   // km
    float depth = pow(max(0., .44 - relief) / .44, 2.) * 7.;
    float coarse = luma(textureLod(uMap, vUv, uCoarse).rgb);
    float grit = clamp((luma(base) + .012) / (coarse + .012), .6, 1.6); // the landscape itself, whatever covers it
    float detail = grain.r;

    float tC = ${decodeTemp('row.r')} + (detail - .5) * 4. - 4. * max(0., height - .5) * land;
    float annualC = ${decodeTemp('row.a')};
    float permIce = row.g, perennial = row.b;
    float green = smoothstep(-.10, .16, (base.g - base.r) / (base.g + base.r + .004)) * land;
    float forest = green * (1. - smoothstep(.03, .10, luma(base)));

    // ice sheets the map paints: gone where the annual mean has been above freezing for good
    float thaw = smoothstep(${num(SURF.thaw.onsetC)}, ${num(SURF.thaw.fullC)}, annualC);
    float mapIce = smoothstep(.22, .50, luma(base)) * smoothstep(-.10, .0, base.b - base.r) * smoothstep(.86, 1.02, abs(vUv.y - .5) * PI);
    float melted = mapIce * thaw;
    float warm = smoothstep(2., 15., annualC) * perennial;
    vec3 bare = mix(ROCK, TUNDRA, warm * smoothstep(.25, .7, detail)) * (.55 + .9 * detail);
    vec3 ground = mix(base, mix(DEEP_SEA, bare, land), melted);
    green = max(green, .5 * warm * melted * land);
    float ice = mapIce * (1. - thaw);

    // perennial green needs the whole year; elsewhere bare soil, with a flush of annuals in the mild season
    vec3 soil = mix(SOIL_DARK, SOIL_PALE, smoothstep(.25, .8, detail)) * grit;
    ground = mix(ground, soil, (1. - perennial) * land * (.30 + .70 * green) * (1. - ice));
    float bloom = (1. - perennial) * smoothstep(${num(SURF.bloom.onsetC)}, ${num(SURF.bloom.fullC)}, tC) * (1. - smoothstep(${num(SURF.bloom.fadeC)}, ${num(SURF.bloom.goneC)}, tC));
    ground = mix(ground, FLUSH * grit, ${num(SURF.bloom.strength)} * bloom * land * (.3 + .7 * green) * smoothstep(.35, .7, grain.b));
    green *= perennial;

    // brown for the cold season, sand in the heat
    float dormant = ${coldRamp(SURF.dormant)};
    ground = mix(ground, mix(ground * vec3(1.15, .80, .52), DORMANT * grit, .45), dormant * land * green * (1. - .55 * forest));
    float parch = ${hotRamp(SURF.parch)};
    ground = mix(ground, mix(OCHRE, BLEACH, smoothstep(.3, .75, detail)) * mix(1., grit, .8), parch * land * (.50 + .50 * green));

    // beyond the livable limit the dead land bakes, and salt collects in the low ground
    float scorch = ${hotRamp(SURF.scorch)} * land;
    float dry = ${hotRamp(SURF.dry)} * (1. - land);
    hot = max(scorch, dry);
    float exposed = 0.;
    if (hot > .001) {
      float low = (1. - smoothstep(.15, .9, height)) * smoothstep(.55, .75, grain.b);
      vec3 baked = mix(BAKED, PLAYA, smoothstep(.42, .85, detail) * .8) * mix(1., grit, .9);
      baked = mix(baked, CRUST, low * smoothstep(.3, 1., scorch) * .75);
      float cracks = 1. - smoothstep(.02, .14, grain.a);
      baked *= 1. - .35 * cracks * scorch;
      ground = mix(ground, baked, scorch);

      // the sea withdraws: shelves first, the abyss only half – one summer cannot evaporate an ocean
      float drop = 4.4 * dry * dry + .5 * dry;
      float beach = drop - depth + (detail - .5) * .35;
      exposed = smoothstep(-.06, .10, beach) * smoothstep(.02, .25, dry) * (1. - land);
      vec2 step = vec2(.0012, .0016);
      float rise = relief - heightAt(vUv - vec2(step.x * sign(dot(uSunDir, normalize(vEast)) + 1e-4), 0.));
      vec3 bed = mix(SHELF_MUD, ABYSS, smoothstep(.1, 3.2, depth)) * (.75 + .5 * detail) * clamp(1. + 9. * rise, .45, 1.7);
      float salt = (1. - smoothstep(.0, .9, beach)) * .75 + .55 * smoothstep(.60, .80, grain.b);
      bed = mix(bed, CRUST, clamp(salt, 0., .85) * smoothstep(.2, .8, dry));
      ground = mix(ground, BRINE, .85 * dry);
      ground = mix(ground, bed, exposed);
    }

    // the cold: snow on the land …
    float snow = max(${coldRamp(SURF.snow)}, permIce) * land * (1. - ice);
    float lying = ragged(snow, .15 + .70 * (1. - detail), .22);
    float gust = texture2D(uGrain, vUv * vec2(2., 1.) + vec2(uTime * .0011, 0.)).r;
    vec3 white = SNOW * (.90 + .16 * gust) * mix(1., grit, .22 * (1. - permIce));
    vec3 snowy = mix(white, mix(ground, SNOW, .22), .72 * forest * (1. - permIce));
    ground = mix(ground, snowy, lying);
    ground = mix(ground, mix(OLD_ICE, SNOW, .35 + .6 * detail), permIce * .55 * land);

    // … and ice on the sea: closed pack in the cold, drifting plates at its edge, leads in between.
    // The pack closes just under freezing once the Sun no longer rises (C.seaIceDarkness, C.seaIceFullC)
    float darkness = 1. - smoothstep(0., ${num(SURF.seaIce.darkBelowWm2 / S.SOLAR_CONSTANT_W_M2)}, q);
    float full = mix(${num(SURF.seaIce.fullC)}, ${num(SURF.seaIce.darkFullC)}, darkness);
    float freeze = max(1. - smoothstep(full, ${num(SURF.seaIce.onsetC)}, tC), permIce) * (1. - land);
    float pack = 0.;
    if (freeze > .001) {
      float floe = clamp(.62 * detail + .55 * (1. - grain.a) - .10, 0., 1.);
      pack = ragged(freeze, floe * mix(1., .55, permIce), .16);
      float lead = (1. - smoothstep(.0, .055 + .05 * (1. - freeze), grain.a)) * (1. - .75 * permIce);
      vec3 plate = mix(PACK, SNOW, clamp(.25 + .75 * freeze + .7 * (grain.b - .5), 0., 1.)) * (.90 + .20 * gust);
      plate = mix(plate, mix(YOUNG_ICE, LEAD, .5 * (1. - freeze)), lead * .72);
      ground = mix(ground, mix(YOUNG_ICE, plate, smoothstep(.25, .9, pack)), pack);
    }

    // the deck over a hot sea does not end at the coast: it follows a blurred one
    float offshore = uHasRelief ? 1. - smoothstep(.36, .62, textureLod(uRelief, vUv, 4.5).r) : 1. - land;
    float hotSea = ${hotRamp(SURF.dry)} * offshore * (1. - exposed * .4);
    open = (1. - land) * (1. - max(pack, exposed)) * (1. - .6 * dry);
    // the air over it: convection piles up over the hot seas, the baked land raises dust, and over the ice it clears
    cover = mix(1., .55, max(snow, freeze)) * (1. - .9 * scorch * (1. - hotSea)) + 2.4 * hotSea;
    float drift = texture2D(uGrain, vUv + vec2(uTime * .0021, .0)).b;
    float streaks = texture2D(uGrain, vUv * vec2(1., 3.) + vec2(uTime * .0034, .3)).r;
    float dust = scorch * (.10 + .50 * smoothstep(.45, .85, drift) * smoothstep(.35, .70, streaks));
    ground = mix(ground, DUST, clamp(dust, 0., .6));
    return ground;
  }

  // Overlay strength for a position on the ramp – mirrors C.overlayAlpha(): the middle, where a place lives the
  // temperatures of today's Earth, is only tinted, the frozen and the scorching end paint at full strength.
  float overlayAlpha(float x) {
    float cold = 1. - smoothstep(${num(FADE.danger[0])}, ${num(FADE.comfort[0])}, x);
    float hot = smoothstep(${num(FADE.comfort[1])}, ${num(FADE.danger[1])}, x);
    return ${num(FADE.minAlpha)} + ${num(1 - FADE.minAlpha)} * max(cold, hot);
  }
  float slope(float value) { return max(length(vec2(dFdx(value), dFdy(value))), 1e-9); } // change per drawn pixel
  // coverage of a line \`width\` CSS pixels wide, \`distance\` being the value that is 0 on it
  float lineAt(float distance, float perPixel, float width) {
    float w = width * uPixels;
    return clamp(.5 * max(w, 1.) + .5 - abs(distance) / perPixel, 0., 1.) * min(w, 1.);
  }

  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vToEye);
    vec3 L = uSunDir;
    float sun = dot(N, L);
    float lat = (vUv.y - .5) * PI;
    vec3 base = uLoaded ? texture2D(uMap, vUv).rgb : vec3(.008, .024, .06);
    vec4 grain = texture2D(uGrain, vUv);

    // daily mean insolation at this latitude, as a fraction of the solar constant
    float sinLat = sin(lat), cosLat = cos(lat), sd = sin(uDecl), cd = cos(uDecl);
    float H0 = acos(clamp(-(sinLat * sd) / max(cosLat * cd, 1e-4), -1., 1.));
    float q = max(0., (H0 * sinLat * sd + cosLat * cd * sin(H0)) / PI);

    float water = earthWater(base);
    float open = water, cover = 1., hot = 0., cities = 1.;
    vec3 ground = base;
    if (uSurface > 0.) {
      vec4 row = texture2D(uRows, vec2(.5, clamp(vUv.y + (grain.g - .5) * .036, 0., 1.)));
      float land = 1. - water, openNow, coverNow;
      vec3 now = climate(base, row, grain, q, N, land, openNow, coverNow, hot);
      ground = mix(base, now, uSurface);
      open = mix(open, openNow, uSurface);
      cover = mix(cover, coverNow, uSurface);
      cities = mix(1., row.b, uSurface);
    }

    // the overlays are painted on a grey globe without clouds, so their colours are those of the legend
    float overlay = max(uHeat, uTemps);
    vec3 color = lightEarth(ground, N, L, V, uSunlight, open * (1. - overlay), cover * (1. - overlay), cities * (1. - .7 * overlay));
    if (overlay > 0.) {
      float value = uHeat > uTemps ? clamp(q / uHeatScale, 0., 1.) : texture2D(uBandRows, vec2(.5, vUv.y)).r;
      float grey = luma(color);
      float light = .30 + .70 * smoothstep(-.10, .30, sun);
      float shape = mix(.80, 1.18, smoothstep(.02, .55, luma(base)));
      vec3 tint = texture2D(uRamp, vec2(value, .5)).rgb * light * shape;
      float strength = overlayAlpha(value);
      vec3 muted = mix(color, vec3(grey) * vec3(.92, .98, 1.08), .45);
      color = mix(color, mix(muted, tint, .46 + .46 * strength), overlay);
      // contours every tenth of the ramp: 10 K, or 55 W/m²
      float contour = lineAt(fract(value * 10. + .5) - .5, slope(value * 10.), .8) * step(.02, value) * step(value, .985);
      color = mix(color, color * 1.5 + .05, contour * .38 * overlay);
    }

    // what is not livable all year sinks into the dark; the limit itself is one of the lines below
    if (uLivable > 0.) {
      float inside = 0.;
      float edge = (grain.g - .5) * .03;
      for (int i = 0; i < ${MAX_BANDS}; i++) {
        if (i >= uBandCount) break;
        inside = max(inside, smoothstep(-.03, .012, lat + edge - uBands[i].x) * smoothstep(-.03, .012, uBands[i].y - lat - edge));
      }
      vec3 dead = mix(color, vec3(luma(color)), .55) * .26;
      color = mix(color, dead, uLivable * (1. - inside));
    }

    // lines on the surface
    // The last triangles before the limb are seen from their edge: a whole degree fits into one pixel there, any
    // line would cover it, and the outline of the globe would be dotted. So nothing is drawn where latitude runs
    // through the picture many times faster than it does in the middle of the disc.
    float latSlope = slope(lat), sunSlope = slope(sun);
    float rush = max(latSlope, sunSlope) * uGlobePx * uPixels;
    float ink = uGuides * uLineInk * smoothstep(.02, .14, dot(N, V)) * (1. - smoothstep(5., 9., rush));
    if (ink > 0.) {
      for (int i = 0; i < ${MAX_LINES}; i++) {
        if (i >= uLineCount) break;
        vec4 line = uLines[i];
        float at = lat - line.x;
        float shade = lineAt(at, latSlope, line.y + 2.6);
        float strength = line.z * ink;
        vec3 tone = mix(uLineColors[i], uNightColor, line.w * (1. - smoothstep(-.03, .03, sun)));
        color = mix(color * (1. - .30 * shade * strength), tone, lineAt(at, latSlope, line.y) * strength);
      }
      if (uTerminator.a > 0.) color = mix(color, uTerminator.rgb, lineAt(sun, sunSlope, 1.4) * uTerminator.a * ink);
    }
    gl_FragColor = vec4(color, 1.);
  }
`;

/** Draws the noise map. A quarter of the texels on small screens – the globe is smaller there, too. */
function bakeGrain(renderer, width) {
  const target = new THREE.WebGLRenderTarget(width, width / 2, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, depthBuffer: false,
  });
  target.texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: GRAIN_FRAGMENT, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  }));
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  quad.render(renderer);
  renderer.setRenderTarget(previous);
  quad.material.dispose();
  quad.dispose();
  return target;
}

function rowTexture() {
  const data = new Uint8Array(ROWS * 4);
  const texture = new THREE.DataTexture(data, 1, ROWS, THREE.RGBAFormat);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return { data, texture };
}

/** One number per latitude row, fine enough for contour lines: half floats, which every device can interpolate. */
function valueTexture() {
  const data = new Uint16Array(ROWS);
  const texture = new THREE.DataTexture(data, 1, ROWS, THREE.RedFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return {
    texture,
    set(values) {
      for (let row = 0; row < ROWS; row++) data[row] = THREE.DataUtils.toHalfFloat(values[row]);
      texture.needsUpdate = true;
    },
  };
}

/** The colour ramp of climate.js and of the legend, brightest at 1 = white paper in the Sun. */
function rampTexture() {
  const data = new Uint8Array(RAMP_STEPS * 4);
  const { min, max } = C.TEMP_COLOR_RANGE_C;
  for (let i = 0; i < RAMP_STEPS; i++) data.set([...C.temperatureColor(min + (i / (RAMP_STEPS - 1)) * (max - min)), 255], i * 4);
  const texture = new THREE.DataTexture(data, RAMP_STEPS, 1, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * @param {object} sim
 * @param {{ air: object, sunDir: { value: THREE.Vector3 }, sunlight: THREE.Color, heatScale: number }} opts
 *   `air`: the uniforms of airUniforms(), shared with the shell of createAir()
 */
export function createSurface(sim, { air, sunDir, sunlight, heatScale }) {
  const { renderer } = sim;
  const small = Math.max(window.screen.width, window.screen.height) * renderer.getPixelRatio() < 2200 && window.innerWidth < 900;
  const grain = bakeGrain(renderer, small ? 1024 : 2048);
  const rows = rowTexture();
  const bandRows = valueTexture();
  const ramp = rampTexture();
  const relief = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/2k_earth_heights.webp`, () => {
    uniforms.uHasRelief.value = true;
    sim.requestRender();
  });
  relief.format = THREE.RedFormat;
  relief.wrapS = THREE.RepeatWrapping;
  relief.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());

  const uniforms = {
    ...air,
    uSunDir: sunDir,
    uSunlight: { value: sunlight },
    uRelief: { value: relief },
    uHasRelief: { value: false },
    uGrain: { value: grain.texture },
    uRows: { value: rows.texture },
    uBandRows: { value: bandRows.texture },
    uRamp: { value: ramp },
    uCoarse: { value: 5 },
    uDecl: { value: 0 },
    uTime: { value: 0 },
    uSurface: { value: 0 },
    uHeat: { value: 0 },
    uHeatScale: { value: heatScale },
    uTemps: { value: 0 },
    uLivable: { value: 0 },
    uGuides: { value: 1 },
    uLineInk: { value: 1 },
    uGlobePx: { value: 300 },
    uBands: { value: Array.from({ length: MAX_BANDS }, () => new THREE.Vector2()) },
    uBandCount: { value: 0 },
    uPixels: sim.pixels,
    uLineCount: { value: 0 },
    uLines: { value: Array.from({ length: MAX_LINES }, () => new THREE.Vector4()) },
    uLineColors: { value: Array.from({ length: MAX_LINES }, () => new THREE.Color()) },
    uNightColor: { value: new THREE.Color() },
    uTerminator: { value: new THREE.Vector4() },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: EARTH_VERTEX, fragmentShader: FRAGMENT });
  loadEarthMaps(sim, material);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 112), material);
  mesh.name = 'earth';
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    uniforms.uGuides.value = camera.layers.isEnabled(GUIDE_LAYER) ? 1 : 0;
    material.uniformsNeedUpdate = true; // the same material may draw a second globe in this frame
  };
  followEye(mesh, uniforms);

  return {
    mesh, material, uniforms,
    rows,
    bandRows,
    /** The circles on the globe: `[{ latitude (deg), color, width, opacity, dayNight }]`. */
    setLines(lines) {
      const n = Math.min(MAX_LINES, lines.length);
      uniforms.uLineCount.value = n;
      for (let i = 0; i < n; i++) {
        const { latitude, color, width = 1.3, opacity = 0.9, dayNight = false } = lines[i];
        uniforms.uLines.value[i].set(THREE.MathUtils.degToRad(latitude), width, opacity, dayNight ? 1 : 0);
        uniforms.uLineColors.value[i].set(color);
      }
    },
    setBands(bands) {
      uniforms.uBandCount.value = Math.min(bands.length, MAX_BANDS);
      bands.slice(0, MAX_BANDS).forEach(([lo, hi], i) => uniforms.uBands.value[i].set(THREE.MathUtils.degToRad(lo), THREE.MathUtils.degToRad(hi)));
    },
    dispose() {
      grain.dispose();
      for (const texture of [rows.texture, bandRows.texture, ramp, relief]) texture.dispose();
    },
  };
}
