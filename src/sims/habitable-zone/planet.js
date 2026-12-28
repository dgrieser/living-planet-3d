/**
 * The planet: one Earth, taken through every climate its orbit can give it.
 *
 * All looks are built on the same globe – the maps of the real Earth plus the relief of its
 * continents *and* its sea floor – so freezing, drying out and melting happen to this planet instead
 * of swapping it for another one:
 *
 *   cold   snow comes down from the poles and the mountains, the sea freezes floe by floe behind the
 *          ice edge, until a snowball with fractured blue-white ice is left
 *   hot    the green goes, clouds and haze thicken, the sea level falls down the real continental
 *          slopes and leaves mud and salt, and a cloud deck like that of Venus closes over it
 *   lava   the deck burns off, magma fills the ocean basins and the continents stay as dark crust
 *
 * Ground, sea and clouds of the living planet are lit by lib/earth.js, the air by its scattering
 * model; the cloud deck and the lava bring their own light. Everything is linear radiance.
 */
import * as THREE from 'three';
import { airUniforms, createAir, EARTH_GLSL, followEye, loadEarthMaps } from '../../lib/earth.js';
import { isCompact } from '../../lib/device.js';
import { clamp, GLOW_K, MOLTEN_K, smoothstep, subsolarTemperatureK } from './physics.js';
import { createPatterns } from './patterns.js';

const TILT_RAD = THREE.MathUtils.degToRad(23.4); // Earth-like axial tilt, fixed in space while the planet orbits
const SPIN_RAD_PER_S = 0.16; // visual spin at 1× speed, one rotation every ≈ 40 s
const SEA_LEVEL = 0.6; // of today's ocean in the relief map
const DRAINED = 0.02; // the deepest trenches
const CLIMATE_LAG_S = 0.32; // the ice and the sea follow a change of the orbit instead of jumping there
const lerp = THREE.MathUtils.lerp;

// The light of a star by temperature (linear RGB, brightest channel 1), between black bodies.
const STARLIGHT = [
  [2600, 1, 0.36, 0.1], [3200, 1, 0.5, 0.19], [3800, 1, 0.63, 0.33], [4500, 1, 0.75, 0.52],
  [5200, 1, 0.88, 0.76], [5778, 1, 0.965, 0.93], [6500, 0.95, 0.96, 1], [7500, 0.8, 0.87, 1],
];

const VERTEX = /* glsl */ `
  uniform vec3 uEye;
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vEast;
  varying vec3 vToEye;
  varying vec2 vUv;
  void main() {
    vPos = position;
    vUv = uv;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vEast = mat3(modelMatrix) * vec3(position.z, 0., -position.x);
    vToEye = mat3(modelMatrix) * (uEye - position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform sampler2D uRelief;     // slope east, slope north
  uniform sampler2D uHeights;    // see groundHeight()
  uniform sampler2D uVenus;
  uniform samplerCube uPatterns; // see patterns.js
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunlight;
  uniform float uIceLine;        // everything beyond this |sin latitude| is frozen
  uniform float uDeep;           // 0 … 1, how thick the ice has become
  uniform float uDry;            // 0 … 1, how far the land has dried out
  uniform float uSeaLevel;       // in units of the relief map
  uniform float uDeck;           // 0 … 1, the closed cloud deck
  uniform float uMelt;           // 0 … 1, the lava world
  uniform float uClouds;         // cover of the ordinary clouds
  uniform float uLivable;        // 1 while the lights are on
  varying vec3 vPos;
  varying vec3 vNormalW;
  varying vec3 vToEye;
  varying vec2 vUv;
  ${EARTH_GLSL}

  const vec3 SNOW = vec3(.80, .845, .90);
  const vec3 PACK = vec3(.70, .775, .85);      // old sea ice under snow
  const vec3 YOUNG = vec3(.20, .275, .335);    // thin ice, the water still shows
  const vec3 BLUE_ICE = vec3(.33, .52, .68);
  const vec3 LEAD = vec3(.016, .060, .115);
  const vec3 SAND = vec3(.40, .235, .105);
  const vec3 SAND_PALE = vec3(.60, .435, .255);
  const vec3 SHELF = vec3(.46, .335, .205);
  const vec3 SLOPE = vec3(.235, .150, .088);
  const vec3 SALT = vec3(.86, .82, .74);
  const vec3 BASALT = vec3(.034, .030, .029);

  /**
   * Height of land and sea floor, 0.6 = the coast. The map stores the root of the metres with the coast at
   * 0.5; it is a map of its own, as a third colour channel would come out of the compression in blocks – and
   * a falling sea draws a shoreline around every one of them.
   */
  float groundHeight(float h) {
    return h < .42 ? .044 + 1.24 * h : h < .60 ? .565 + .417 * (h - .42) : .106 + .89 * h;
  }

  /** Glow of rock by heat, 0 = dark at 900 K … 1 = 1900 K (Planck, exposed for the embers). */
  vec3 ember(float t) {
    t = max(t, 0.);
    float t2 = t * t;
    return vec3(1., .030 + .30 * t2, .001 + .075 * t2 * t2) * (4.6 * t2 * t2 * t + .34 * t2);
  }

  void main() {
    vec3 p = normalize(vPos);
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(vToEye);
    vec3 L = uSunDir;
    float sun = dot(N, L);

    vec3 day = texture2D(uMap, vUv).rgb;
    float height = groundHeight(texture2D(uHeights, vUv).r);
    vec2 slope = texture2D(uRelief, vUv).rg * 2. - 1.;
    float steep = length(slope);
    vec4 pattern = textureCube(uPatterns, p);
    float grain = pattern.b;
    float broad = textureLod(uPatterns, p, 5.).b;
    float open = earthWater(day) * (1. - smoothstep(.64, .70, height));
    float green = clamp((day.g - max(day.r * .92, day.b)) * 34., 0., 1.);

    vec3 ground = day;
    float water = open;

    // --- drying out: first the land, then the sea level falls down the slopes of the real sea floor
    if (uDry > 0.) {
      vec3 sand = mix(SAND, SAND_PALE, smoothstep(.35, .65, grain)) * (.50 + 1.7 * clamp(dot(day, vec3(.4)), 0., .4));
      ground = mix(ground, sand, uDry * (.30 + .70 * green) * (1. - open));
      float shore = height + (grain - .5) * .030 - uSeaLevel;   // above 0 the ground is dry
      float edge = max(fwidth(shore), .012);                   // a wet beach, not a cut
      // the texels of the coast are half sea in the map, and would stay behind as a dark line
      float dry = min(1., open * 3.) * smoothstep(-edge, edge, shore) * smoothstep(${SEA_LEVEL.toFixed(3)}, ${(SEA_LEVEL - 0.03).toFixed(3)}, uSeaLevel);
      // mud on the shelves, bare rock on the slopes – and the salt of the whole ocean ends up in the deepest basins
      float rough = clamp(steep * 1.4 + (grain - .5) * .9, 0., 1.);
      vec3 bed = mix(SLOPE, SHELF, smoothstep(.26, .57, height + (grain - .5) * .12)) * (.70 + .60 * grain);
      float basin = smoothstep(.30, .13, height + (broad - .5) * .22) * (1. - smoothstep(.12, .55, rough));
      float age = clamp(shore * 6., 0., 1.);
      // every pause of the falling sea has left a line as well, the latest ones are the brightest
      float lines = pow(.5 + .5 * sin(shore * 210. + (broad - .5) * 9.), 6.) * smoothstep(.030, .008, fwidth(shore) * 6.);
      // – on the shelves the rain still washes them away, the brine has to thicken first
      float salty = (1. - age) * (1. - age) * smoothstep(.54, .34, uSeaLevel);
      bed = mix(bed, SALT * (.90 + .20 * grain), clamp(basin * .88 + salty * (.42 + .30 * lines), 0., .94));
      // what is left turns from blue to a shallow brine
      float depth = clamp((uSeaLevel - height) * 9., 0., 1.);
      vec3 brine = mix(vec3(.085, .260, .225), vec3(.006, .060, .085), depth);
      ground = mix(ground, brine, open * smoothstep(${SEA_LEVEL.toFixed(2)}, .42, uSeaLevel));
      // the slopes of the sea floor: earth.js only knows those of the land
      float bump = clamp(1. + 2.6 * (dot(vEast, L) * slope.x + dot(cross(N, normalize(vEast)), L) * slope.y) / max(sun + .12, .16), .25, 1.9);
      ground = mix(ground, bed * mix(1., bump, smoothstep(-.02, .10, sun)), dry);
      water *= 1. - dry;
    }

    // --- freezing: the ice line moves over the globe, ragged, earlier over land and in the mountains
    float frozen = 0.;
    if (uIceLine < 1.15) {
      float front = abs(p.y) + (broad - .5) * .50 + (grain - .5) * .13;
      float alpine = max(0., height - .66) * .9;
      float snow = smoothstep(uIceLine - .035, uIceLine + .075, front + alpine) * (1. - open);
      // rock breaks through on the steepest slopes until the deep freeze buries it; forests stay dark longest
      float bare = smoothstep(.42, .80, steep + (grain - .5) * .25) * (1. - .75 * uDeep);
      vec3 cover = SNOW * (.90 + .20 * (grain - .5));
      cover = mix(cover, BLUE_ICE * 1.25, uDeep * .32 * smoothstep(.45, .7, broad));
      ground = mix(ground, cover, snow * (1. - .82 * bare) * (1. - .45 * green * (1. - uDeep) * (1. - smoothstep(.0, .22, front - uIceLine))));

      float reach = front - .045 - uIceLine;                      // how far behind the ice edge
      float freeze = smoothstep(-.10, .13, reach);
      float ice = open * smoothstep(-.03, .05, freeze * 1.10 - pattern.g);
      float age = clamp(smoothstep(-.06, .20, reach) + uDeep * .7, 0., 1.);
      // big floes are old and white, what has frozen between them is young, thin and dark
      vec3 pack = mix(YOUNG, PACK, smoothstep(.05, .60, age + (.55 - pattern.g) * .8 * (1. - age)));
      float blue = smoothstep(.50, .72, broad + (grain - .5) * .4) * mix(.35, .75, uDeep);
      pack = mix(pack, BLUE_ICE, blue * age);
      pack *= .93 + .28 * (grain - .5);
      float crack = clamp((.5 - pattern.r) * 2.2, 0., 1.) * smoothstep(.15, .6, age);
      pack = mix(pack, LEAD, crack * mix(.92, .80, uDeep));
      pack += vec3(.26, .29, .32) * clamp((pattern.r - .5) * 2.2, 0., 1.) * age;
      ground = mix(ground, pack, ice);
      water *= 1. - ice;
      frozen = max(snow, ice);
    }

    vec3 color = lightEarth(ground, N, L, V, uSunlight, water, uClouds, uLivable * (1. - frozen));

    // --- the cloud deck: sulphur-yellow, almost featureless, lit softly far around the terminator ---
    float covered = 0.;
    if (uDeck > 0.) {
      vec2 at = vUv + vec2(uTime * .0052 - .10 * pow(abs(p.y), 1.6), 0.);
      vec3 veil = texture2D(uVenus, at).rgb;
      float fine = texture2D(uVenus, at * vec2(3., 2.) + vec2(uTime * .0031, .17)).g;
      float swirl = clamp((dot(veil, vec3(.2, .3, .5)) - .66) * 3.2 + (fine - .78) * .9, -.6, .6);
      float gaps = .5 * broad + .28 * grain + .22 * texture2D(uCloudMap, vUv + vec2(uTime * .0007, 0.)).r;
      covered = smoothstep(.0, .22, uDeck * 1.30 - (.86 - gaps));
      float mu = max(dot(N, V), .03);
      float lit = pow(max(0., (sun + .10) / 1.10), 1.08) * pow(mu, -.10);
      vec3 deck = mix(vec3(.72, .575, .36), vec3(.90, .81, .62), clamp(.62 + swirl, 0., 1.));
      deck = mix(deck, vec3(.86, .82, .76), (1. - uDeck) * .8);      // still steam while the last seas boil
      vec3 warm = mix(vec3(1., .62, .34), vec3(1.), smoothstep(-.05, .34, sun));
      color = mix(color, deck * warm * uSunlight * lit * .60, covered);
    }

    // --- lava: magma stands in the ocean basins, the continents are crust with glowing cracks --------
    if (uMelt > 0.) {
      // the ground is hottest under the star and cools through the night
      float heat = (.35 + .65 * uMelt) * mix(.58, 1., pow(clamp(sun * .92 + .08, 0., 1.), .55));
      // the rafts are pushed back and forth by slow currents, each region its own way
      vec3 current = textureLod(uPatterns, p, 6.).rgb + textureLod(uPatterns, p.yzx, 6.).brg - 1.;
      vec3 at = p + cross(p, current) * .16 * sin(uTime * .035 + 5. * current.x) + p.zxy * .004 * sin(uTime * .22 + 9. * p);
      vec4 crust = textureCube(uPatterns, at);
      float churn = textureCube(uPatterns, at.zxy).b;
      float level = mix(-.12, .635, smoothstep(.0, .62, uMelt)) + (grain - .5) * .030;
      float shore = level - height;
      float edge = max(fwidth(shore), .002);
      float sea = smoothstep(-edge, edge, shore);

      // the hotter it is, the wider the seams between the rafts
      float open = pow(crust.a, mix(1.7, .62, heat));
      open = max(open, .55 * smoothstep(.055, .0, abs(shore)) * smoothstep(.2, .7, churn)); // the shore keeps breaking up
      float t = heat * (.24 + .74 * open + .42 * (churn - .5) + .34 * (broad - .5));
      // plates of land: cracks that only show the glow from below
      float vein = clamp((.5 - pattern.r) * 2.2, 0., 1.);
      float lowland = 1. - smoothstep(.0, .20, height - level);
      float landT = heat * (.74 * vein * (.40 + .60 * lowland) + .50 * smoothstep(.45, .95, pattern.a) * lowland);

      vec3 east = normalize(vEast);
      vec3 rough = normalize(N + (east * slope.x + cross(N, east) * slope.y) * .55 * (1. - .75 * sea));
      vec3 beam = uSunlight * (max(0., dot(rough, L)) * smoothstep(-.03, .05, sun) + .006);
      vec3 rock = BASALT * mix(.75 + 1.3 * grain, .8 + .5 * churn, sea);
      vec3 half_ = normalize(L + V);
      float glass = pow(max(dot(rough, half_), 0.), 38.) * .035;    // fresh crust is a little glassy
      vec3 lava = rock * beam * 1.05 + beam * glass + mix(ember(landT), ember(t), sea);
      // hot vapour glows along the limb
      lava += vec3(1., .16, .02) * .10 * heat * pow(1. - max(dot(N, V), 0.), 4.);
      color = mix(color, lava, smoothstep(0., .10, uMelt) * (1. - covered));
    }

    gl_FragColor = vec4(color, 1.);
  }
`;

/**
 * What the model's state means for the picture. Inside the zone the ice caps grow towards its cold
 * edge the way they did in the ice ages; everything beyond an edge follows physics.stateMix().
 */
export function climateFor({ teqK, edgeTemps, mix }) {
  const { thaw, scorch, cold, livable } = mix;
  const chill = clamp((edgeTemps.scorched - teqK) / (edgeTemps.scorched - edgeTemps.frozen), 0, 1); // 0 at the hot edge … 1 at the cold one
  // Once the ice has come down to about 30° it reflects so much light that nothing holds it any more:
  // within a few kelvin beyond the edge of the zone it closes over the equator
  const open = smoothstep(edgeTemps.frozen - 11, edgeTemps.frozen, teqK) ** 1.6;
  const closed = smoothstep(0.66, 1, scorch);
  const ground = subsolarTemperatureK(teqK);
  const burnt = smoothstep(GLOW_K, GLOW_K + 160, ground); // the deck stays shut until the ground glows
  const deck = closed * (1 - burnt);
  const melt = smoothstep(GLOW_K, MOLTEN_K, ground);
  const steam = smoothstep(0, 0.05, scorch); // right behind the edge the air fills with vapour
  const thinned = smoothstep(0.16, 0.55, scorch); // the clouds rain out for good while the seas shrink
  const hostile = smoothstep(0, 0.3, Math.max(closed, melt));
  return {
    iceLine: lerp(-0.42, lerp(1.2, 0.5, smoothstep(0.1, 1, chill) ** 1.4), open),
    deep: cold,
    dry: smoothstep(0, 0.16, scorch),
    seaLevel: scorch > 0.05 ? lerp(SEA_LEVEL, DRAINED, ((scorch - 0.05) / 0.95) ** 0.6) : SEA_LEVEL,
    deck,
    melt,
    clouds: lerp(lerp(0.25, 1, open), lerp(2.1, 0.22, thinned), steam) * (1 - closed),
    livable,
    // blue air on a living world, almost none left over a cloud deck or a sea of lava – there the haze has the word
    airDensity: lerp(lerp(lerp(0.8, 1, thaw), 0.55, thinned), lerp(0.10, 0.045, melt), hostile),
    haze: lerp(lerp(0.03, 0.16, thinned) + 0.45 * steam * (1 - thinned), lerp(lerp(3.2, 0.5, burnt), 2.2, melt), hostile),
    warmth: Math.max(thinned * 0.6, hostile),
    ember: melt,
  };
}

/** Average brightness of the lit globe, which the exposure makes up for. */
const paleness = (c) => {
  const white = (1 - smoothstep(-0.2, 0.9, c.iceLine)) * 0.12;
  return Math.max(white, c.deck * 0.9, 0.25 * c.dry * (1 - c.deck)) * (1 - c.melt);
};

/**
 * @param {ReturnType<typeof import('../../lib/scene.js').createScene>} sim
 * `position` is live: move it and call update().
 */
export function createPlanet(sim) {
  const compact = isCompact();
  const { renderer } = sim;
  const group = new THREE.Group();
  group.name = 'planet';
  const tilt = new THREE.Group(); // the axis leans towards +x and keeps its direction around the orbit
  tilt.rotation.z = -TILT_RAD;
  const patterns = createPatterns(compact ? 640 : 1024);
  const air = airUniforms({ stretch: 1.6 });
  const sunDir = { value: new THREE.Vector3(1, 0, 0) };
  const sunlight = new THREE.Color(1.5, 1.5, 1.5);

  const extra = [];
  const loadMap = (file, { color = false, format = THREE.RGBAFormat } = {}) => {
    const texture = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/${file}`, sim.requestRender);
    texture.format = format;
    if (color) texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.anisotropy = Math.min(compact ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
    extra.push(texture);
    return texture;
  };

  const uniforms = {
    ...air,
    uEye: { value: new THREE.Vector3(0, 0, 4) },
    uSunDir: sunDir,
    uSunlight: { value: sunlight },
    uTime: { value: 0 },
    uRelief: { value: loadMap('2k_earth_relief.jpg', { format: THREE.RGFormat }) },
    uHeights: { value: loadMap('2k_earth_heights.webp', { format: THREE.RedFormat }) },
    uVenus: { value: loadMap('2k_venus.webp', { color: true }) },
    uPatterns: { value: patterns.texture },
    uIceLine: { value: 1.2 }, uDeep: { value: 0 }, uDry: { value: 0 }, uSeaLevel: { value: SEA_LEVEL },
    uDeck: { value: 0 }, uMelt: { value: 0 }, uClouds: { value: 1 }, uLivable: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT });
  loadEarthMaps(sim, material);
  const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 100), material);
  globe.name = 'globe';
  globe.rotation.y = 3.2; // Africa and Europe face the visitor in the opening view
  const shell = createAir(air, { sunDir, sunlight });
  shell.renderOrder = 4;
  tilt.add(globe);
  group.add(tilt, shell);

  followEye(globe); // worked out in doubles: at true scale the globe is 20,000 times smaller than its orbit
  material.addEventListener('dispose', () => {
    patterns.dispose();
    for (const texture of extra) texture.dispose();
  });

  let radius = 1;
  let climate = null; // on screen
  let goal = null; // where it is heading
  let exposure = 1;
  let frontal = 0; // see setPhase()
  const star = new THREE.Color(1, 1, 1);

  function apply() {
    const c = climate;
    uniforms.uIceLine.value = c.iceLine;
    uniforms.uDeep.value = c.deep;
    uniforms.uDry.value = c.dry;
    uniforms.uSeaLevel.value = c.seaLevel;
    uniforms.uDeck.value = c.deck;
    uniforms.uMelt.value = c.melt;
    uniforms.uClouds.value = c.clouds;
    uniforms.uLivable.value = c.livable;
    air.uAirDensity.value = c.airDensity * lerp(1, 0.62, frontal);
    air.uHaze.value = c.haze;
    air.uAirTint.value.setRGB(1, lerp(lerp(1, 0.90, c.warmth), 0.42, c.ember), lerp(lerp(1, 0.66, c.warmth), 0.14, c.ember));
    shine();
  }
  /** The light belongs to the star as well as to the ground it falls on, so either of them may change it. */
  function shine() {
    const pale = paleness(climate);
    sunlight.copy(star).multiplyScalar(exposure * lerp(1.5, 1.02, pale) * lerp(1, 1.18, frontal * (1 - pale)));
  }

  return {
    group, globe, air: shell, material, uniforms,
    /** Drawn radius in scene units. */
    get radius() {
      return radius;
    },
    setRadius(r) {
      radius = r;
      globe.scale.setScalar(r);
      shell.fit(r);
    },
    /** 1.6 = the air is drawn a little higher than it is, 1 = to scale. */
    setAirStretch(stretch) {
      air.uAirHeight.value = (8.4 / 6371) * stretch;
      shell.fit(radius);
    },
    /** Light from a star of this temperature; the exposure follows the insolation most of the way. */
    setLight(direction, teffK, insolation) {
      sunDir.value.copy(direction);
      let i = 0;
      while (i < STARLIGHT.length - 2 && teffK > STARLIGHT[i + 1][0]) i++;
      const [t0, ...a] = STARLIGHT[i];
      const [t1, ...b] = STARLIGHT[i + 1];
      const k = clamp((teffK - t0) / (t1 - t0), 0, 1);
      // the eye adapts to the colour of the light, too – about half of the way
      star.setRGB(...a.map((v, n) => lerp(1, lerp(v, b[n], k), 0.62)));
      exposure = Math.pow(clamp(insolation, 0.02, 120), 0.09);
      if (climate) shine();
    },
    /**
     * How full the planet is, 0 = half lit or less … 1 = the Sun behind our back. A full Earth is flat
     * and veiled in blue air, so it is photographed the way it is done in practice: through a haze
     * filter, and a little brighter.
     */
    setPhase(cosine) {
      const next = smoothstep(0.55, 0.97, cosine);
      if (Math.abs(next - frontal) < 0.004) return;
      frontal = next;
      if (climate) apply();
    },
    setClimate(next) {
      goal = next;
      if (!climate || sim.reducedMotion) climate = { ...next };
      apply();
    },
    /** Draw what is missing of the pattern maps, one face per call; true while there is more to come. */
    prepare: () => patterns.step(renderer),
    /** Spin, clouds and lava run on scene time, the change of climate on real time. Returns true while the climate is changing. */
    update(sceneDt, dt) {
      patterns.step(renderer);
      globe.rotation.y = (globe.rotation.y + SPIN_RAD_PER_S * sceneDt) % (Math.PI * 2);
      uniforms.uTime.value += sceneDt;
      if (!goal || !patterns.ready) return true; // ice, salt and lava are drawn with the pattern maps
      const k = 1 - Math.exp(-dt / CLIMATE_LAG_S);
      let moving = false;
      for (const key of Object.keys(goal)) {
        const gap = goal[key] - climate[key];
        if (gap === 0) continue;
        climate[key] = Math.abs(gap) < 1e-4 ? goal[key] : climate[key] + gap * k;
        moving = true;
      }
      if (moving) apply();
      return moving;
    },
  };
}
