/**
 * Earth itself: the shared globe and its air, plus everything that happens to the surface once the
 * shield is off or the air is gone.
 *
 * The run follows the order that physics.js gives. Vegetation dies back to soil as the CO₂ goes (uVeg),
 * ice grows from the poles behind a ragged front and thickens as the world freezes over (uIceEdge,
 * uDeep), the lights go out (uLights). Below the triple point the ice between the caps sublimates away
 * (uMigrate, uCapEdge) and leaves dry basins with salt in the deep ones and bare land that rusts and
 * darkens over the aeons (uRust); only then are the depths of the oceans loaded and shaded. Ice is always a layer over the world that is there, never a swap.
 *
 * The globe is turned so that its magnetic pole (80.7° N, 72.7° W) points along +y, the axis of the drawn
 * field; the aurora then lies over Canada, Greenland and Iceland, where it belongs.
 */
import * as THREE from 'three';
import { EARTH_GLSL, EARTH_VERTEX, airUniforms, createAir, followEye, loadEarthMaps } from '../../lib/earth.js';
import { NOISE_GLSL } from '../../lib/sun.js';

const MAGNETIC_POLE = new THREE.Vector3(0.0481, 0.9869, 0.1543).normalize(); // in the axes of SphereGeometry
export const SUNLIGHT = 1.5;
export const NO_ICE_EDGE = 1.08; // an ice edge up here adds nothing to the map, which has its own polar ice

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uIceEdge;  // ice where |sin φ| (+ noise) exceeds this; ≥ 1.08 adds nothing, −0.22 freezes the equator
  uniform float uDeep;     // 0…1 how far below −10 °C the world is – thicker, bluer ice
  uniform float uVeg;      // 0 living vegetation … 1 dead
  uniform float uLights;   // city lights 0…1
  uniform float uLandSnow; // 1 snow covers the frozen land, 0.15 only frost – an airless freeze has no weather
  uniform float uMigrate;  // 0…1 low-latitude ice sublimated away to the poles
  uniform float uCapEdge;  // sin(latitude) where the polar caps begin once the air is gone
  uniform float uRust;     // 0…1 oxidised and space-weathered bare surface
  uniform float uCover;    // clouds
  uniform sampler2D uHeights; // coast 0.5, heights above and depths below it
  uniform vec3 uSunLocal;  // direction of the Sun in the axes of the globe
  uniform float uSteam;    // the oceans flashing to vapour the moment the air is gone
  varying vec2 vUv;
  varying vec3 vNormalW, vToEye, vLocal;
  ${EARTH_GLSL}
  ${NOISE_GLSL}
  const vec3 SOIL_DARK = vec3(.16, .11, .06);
  const vec3 SOIL_PALE = vec3(.36, .25, .12);
  const vec3 ICE = vec3(.78, .84, .90);
  const vec3 ICE_SHADE = vec3(.43, .55, .68);
  const vec3 SEA_ICE = vec3(.58, .69, .80);
  const vec3 SEA_ICE_DARK = vec3(.38, .51, .65);
  const vec3 LEAD = vec3(.03, .07, .14);
  const vec3 SEABED = vec3(.075, .058, .042);
  const vec3 SEABED_PALE = vec3(.26, .20, .13);
  const vec3 SALT = vec3(.72, .68, .60);
  const vec3 RUST = vec3(.34, .13, .05);

  void main() {
    vec3 p = normalize(vLocal);
    vec3 N = normalize(vNormalW), V = normalize(vToEye);
    vec3 tex = uLoaded ? texture2D(uMap, vUv).rgb : vec3(.01, .03, .09);
    float open = earthWater(tex);
    float land = 1. - open;
    vec3 surface = tex;
    float iced = 0., cleared = 0.;

    if (uVeg > .001 || uIceEdge < 1.07 || uMigrate > .001) {
      float lat = abs(p.y);
      float detail = fbm(p * 6.5 + 7., 4);
      float lum = dot(tex, vec3(.333));
      float shelf = smoothstep(.10, .34, lum) * open;
      float green = clamp((tex.g - max(tex.r, tex.b)) * 5., 0., 1.);
      float relief = clamp(lum * 4., 0., 1.);

      // 1. the vegetation dies back to bare soil
      vec3 soil = mix(SOIL_DARK, SOIL_PALE, smoothstep(.3, .75, detail));
      vec3 ground = mix(tex, soil, uVeg * land * (.45 + .55 * green));

      // 2. ice: sea ice criss-crossed by leads, snow on the land; young ice lets the water darken it, a
      //    deep freeze buries everything
      float edgeOfIce = lat + (fbm(p * 3.4 + vec3(17., 2., 41.), 4) - .5) * .28;
      iced = smoothstep(uIceEdge - .07, uIceEdge + .07, edgeOfIce);
      vec3 frozen = ground;
      if (iced > .001) {
        float leadField = fbm(p * 7. + vec3(21., 3., 8.), 4);
        float frost = fbm(p * 48. + detail * 2., 3);
        float crack = abs(leadField * 2. - 1. + .065 * (frost - .5));
        // they open here and there and end again; a closed net of them would look like borders on a map
        float torn = smoothstep(.50, .66, fbm(p * 4.3 + vec3(3., 31., 12.), 3));
        float leads = exp(-32. * crack) * (1. - uDeep * .57) * torn;
        vec3 seaIce = mix(SEA_ICE, SEA_ICE_DARK, smoothstep(.4, .7, fbm(p * 3.5 + 9., 3)) * .6);
        float pack = mix(.78, 1., uDeep) * (1. - leads * .85);
        vec3 icedSea = mix(mix(ground, LEAD, leads * .5), seaIce, pack);
        icedSea *= .62 + .64 * frost + .21 * exp(-pow(abs(crack - .065) * 34., 2.)) * torn;
        float snow = clamp(mix(.55, 1., uDeep) + (relief - .5) * .35, 0., 1.) * uLandSnow;
        vec3 snowy = mix(ground, mix(ICE_SHADE, ICE, .45 + .55 * relief), snow);
        frozen = mix(mix(icedSea, snowy, land), vec3(.60, .71, .88), uDeep * .25);
      }
      surface = mix(ground, frozen, iced);

      // 3. no air: between the caps the ice sublimates away. The basins come up dry – pale sediment on
      //    the shelves, dark floor with salt where the last brine froze –, the land is bare soil, and both
      //    rust and darken with the aeons; the caps thicken with what left the tropics.
      if (uMigrate > .001) {
        float edgeOfCap = lat + (fbm(p * 2.6 + vec3(5., 23., 8.), 4) - .5) * .16;
        float inCap = smoothstep(uCapEdge - .05, uCapEdge + .05, edgeOfCap);
        cleared = uMigrate * (1. - inCap);
        float depth = max(0., .5 - texture2D(uHeights, vUv).r) * 2.;
        shelf = open * (1. - smoothstep(.05, .30, depth));
        // the last brine froze in the deepest plains; its salt follows their shores
        float pans = smoothstep(.86, .92, depth + .07 * (detail - .5)) * .45;
        vec3 seabed = mix(SEABED * mix(1.9, 1., smoothstep(.55, .88, depth)), SEABED_PALE, shelf) * (.8 + .4 * detail);
        seabed = mix(seabed, SALT, pans * (.9 - .6 * uRust));
        vec3 dry = mix(seabed, mix(ground, soil, .45), land);
        // ridges, trenches and the edges of the continents stand out in the low light
        const vec2 STEP = vec2(1.5 / 2048., 1.5 / 1024.);
        float east = texture2D(uHeights, vUv + vec2(STEP.x, 0.)).r - texture2D(uHeights, vUv - vec2(STEP.x, 0.)).r;
        float north = texture2D(uHeights, vUv + vec2(0., STEP.y)).r - texture2D(uHeights, vUv - vec2(0., STEP.y)).r;
        float parallel = max(.15, length(p.xz));
        vec3 eastward = vec3(p.z, 0., -p.x) / parallel;
        vec3 slope = eastward * east / parallel + cross(p, eastward) * north;
        dry *= clamp(1. - 8. * dot(slope, uSunLocal) / max(.30, dot(p, uSunLocal)), .40, 1.7);
        vec3 tinted = dry * vec3(1.55, .92, .6) * (.75 + .25 * detail);
        surface = mix(surface, mix(dry, mix(tinted, RUST, .3), uRust * .9), cleared);
        surface = mix(surface, mix(frozen, mix(ICE_SHADE, ICE, .5 + .5 * relief), .6), uMigrate * inCap);
      }
    }

    float water = open * (1. - iced) * (1. - cleared);
    vec3 color = lightEarth(surface, N, uSunDir, V, vec3(${SUNLIGHT.toFixed(2)}), water * mix(.3, 1., uCover), uCover * (1. - iced), uLights * (1. - iced));

    // the first minutes without air: warm oceans boil at the surface until a lid of ice stops them
    if (uSteam > .001) {
      float puff = smoothstep(.40, .72, fbm(p * 7. + vec3(uTime * .35, uTime * .22, 0.), 4));
      float day = smoothstep(-.05, .35, dot(N, uSunDir));
      color = mix(color, vec3(.82, .90, 1.) * ${SUNLIGHT.toFixed(2)} * (.004 + .62 * day), puff * uSteam * open * .85);
    }
    gl_FragColor = vec4(color, 1.);
  }
`;

const CO2_HAZE = new THREE.Color(1, 0.8, 0.6);
const WHITE = new THREE.Color(1, 1, 1);

export function createGlobe(sim, sunDir) {
  const air = airUniforms({ stretch: 1.6 });
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...air,
      uSunDir: sunDir,
      uTime: { value: 0 },
      uIceEdge: { value: NO_ICE_EDGE },
      uDeep: { value: 0 },
      uVeg: { value: 0 },
      uLights: { value: 1 },
      uLandSnow: { value: 1 },
      uMigrate: { value: 0 },
      uCapEdge: { value: 1 },
      uRust: { value: 0 },
      uCover: { value: 1 },
      uSteam: { value: 0 },
      uHeights: { value: null },
      uSunLocal: { value: new THREE.Vector3(1, 0, 0) },
    },
    vertexShader: EARTH_VERTEX.replace('void main() {', 'varying vec3 vLocal;\n  void main() {\n    vLocal = position;'),
    fragmentShader: FRAGMENT,
  });
  loadEarthMaps(sim, material);
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 128), material);
  earth.name = 'earth';
  earth.quaternion.setFromUnitVectors(MAGNETIC_POLE, new THREE.Vector3(0, 1, 0));
  followEye(earth);
  const spin = new THREE.Group();
  spin.add(earth);

  const shell = createAir(air, { sunDir, sunlight: new THREE.Color(SUNLIGHT, SUNLIGHT, SUNLIGHT) });
  shell.renderOrder = 2;
  sim.scene.add(spin, shell);

  const turn = new THREE.Quaternion();
  function loadHeights() {
    const heights = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/2k_earth_heights.webp`, sim.requestRender);
    heights.format = THREE.RedFormat;
    heights.wrapS = THREE.RepeatWrapping;
    material.uniforms.uHeights.value = heights;
    material.addEventListener('dispose', () => heights.dispose());
  }

  return {
    earth, spin, shell, uniforms: material.uniforms,
    /** vis: the eased state of the unshielded run, see syncVisuals() in index.js; steam: 0 … 1 */
    update(vis, steam, stretch, time) {
      const u = material.uniforms;
      u.uTime.value = time;
      u.uIceEdge.value = vis.iceEdge;
      u.uDeep.value = vis.deep;
      u.uVeg.value = vis.veg;
      u.uLights.value = vis.lights;
      u.uLandSnow.value = vis.landSnow;
      u.uMigrate.value = vis.migrate;
      if (vis.migrate > 0.001) {
        if (!u.uHeights.value) loadHeights();
        u.uSunLocal.value.copy(sunDir.value).applyQuaternion(earth.getWorldQuaternion(turn).invert());
      }
      u.uCapEdge.value = vis.capEdge;
      u.uRust.value = vis.rust;
      u.uCover.value = Math.min(1, vis.atm * 1.4);
      u.uSteam.value = steam;
      // boiling oceans give the planet a thin sky of vapour for a moment; CO₂ air is hazier and paler
      air.uAirHeight.value = (8.4 / 6371) * stretch;
      air.uAirDensity.value = Math.max(vis.atm, 0.35 * steam);
      air.uHaze.value = 0.03 + 0.1 * vis.haze + 0.25 * steam;
      air.uAirTint.value.lerpColors(WHITE, CO2_HAZE, vis.haze * 0.8);
      shell.visible = air.uAirDensity.value > 1e-4;
      shell.fit(1);
    },
  };
}
