/**
 * Earth as seen from space, shared by the simulations: the light on ground, sea and clouds, and the
 * air above them. Everything here is *linear light* for the HDR pipeline (pipeline.js); a white
 * sheet facing the Sun has radiance 1.
 *
 * The atmosphere is a single-scattering model around a unit sphere: Rayleigh scattering by air,
 * Mie scattering by haze and absorption by ozone, with the Chapman function for the path of the
 * sunlight. The blue rim, the reddened terminator and the blue twilight arc behind it all follow
 * from the same three optical depths. Only its height may be stretched (`uAirHeight`): the real
 * 8.4 km are 1/760 of the radius, a hair line on a globe 500 pixels wide.
 */
import * as THREE from 'three';

const base = `${import.meta.env.BASE_URL}textures/`;

export const AIR_SCALE_HEIGHT = 8.4 / 6371; // of the real atmosphere, in Earth radii
const SHELL_HEIGHTS = 8; // the drawn shell reaches this many scale heights up (e⁻⁸ ≈ 0.0003 of the density)

export const AIR_GLSL = /* glsl */ `
  uniform float uAirHeight;   // scale height in planet radii
  uniform float uAirDensity;  // 1 = today's Earth
  uniform vec3 uAirTint;      // colour of the haze (white on Earth)
  uniform float uHaze;        // haze (Mie) optical depth, straight up

  // vertical optical depths of the clear air at 680 / 550 / 440 nm
  const vec3 TAU_RAYLEIGH = vec3(.0464, .1085, .2650);
  const vec3 TAU_OZONE = vec3(.0098, .0282, .0013);

  // Optical path through an exponential atmosphere, in units of the vertical path from the ground.
  // Schueler's approximation of the Chapman function; x = 1 / scale height, h = altitude in scale heights.
  float airPath(float h, float mu) {
    float x = 1. / uAirHeight + h;
    float c = sqrt(x);
    if (mu >= 0.) return c / (c * mu + 1.) * exp(-h);
    // below the horizon the path dips to a lower tangent height first
    float grazing = sqrt(max(0., 1. - mu * mu)) * x;
    float dip = clamp(1. / uAirHeight - grazing, -60., 40.);
    return max(0., 2. * sqrt(grazing) * exp(dip) - c / (1. - c * mu) * exp(-h));
  }
  float ozonePath(float mu) {
    // a thin layer about 25 km up: its slant path stays finite at the horizon
    return 1. / sqrt(mu * mu + 6. * uAirHeight);
  }
  // Light left over on the way from an altitude (scale heights) out to space, in direction cosine mu.
  vec3 airTransmittance(float h, float mu) {
    float path = airPath(h, mu);
    return exp(-uAirDensity * (TAU_RAYLEIGH * path + TAU_OZONE * ozonePath(mu) + uHaze * 1.1 * path));
  }

  // The first scattering of sunlight along the view ray, from where it enters the shell.
  // p: entry point, planet at the origin with radius 1. Returns radiance and, in w, what is left of
  // the light from behind.
  vec4 airlight(vec3 p, vec3 rd, vec3 L, vec3 sunlight) {
    float b = min(-1e-5, dot(p, rd));         // an edge sample can start past its closest point
    float closest = length(p - b * rd);       // distance of the ray from the planet's centre
    bool ground = closest < 1.;
    float tNear = 0.;
    float tFar = ground ? -b - sqrt(max(0., 1. - closest * closest)) : -b;
    float mu = dot(rd, L);
    float rayleigh = .1875 * (1. + mu * mu);  // 3/16π(1+μ²) for a Sun of irradiance π
    const float g = .78;
    float mie = .375 * (1. - g*g) / (2. + g*g) * (1. + mu*mu) / pow(1. + g*g - 2.*g*mu, 1.5);
    vec3 beta = TAU_RAYLEIGH * uAirDensity / uAirHeight;
    float betaHaze = uHaze * uAirDensity / uAirHeight;
    vec3 depth = vec3(0.);
    vec3 light = vec3(0.);
    float legs = ground ? 1. : 2.;            // a ray past the limb leaves the air the way it came in
    const int STEPS = 9;
    for (int leg = 0; leg < 2; leg++) {
      if (float(leg) >= legs) break;
      float last = leg == 0 ? tNear : tFar;
      for (int i = 0; i < STEPS; i++) {
        float u = (float(i) + 1.) / float(STEPS);
        // steps shrink towards the lowest point, where the air is
        float s = 1. - (1. - u) * (1. - u);
        float next = leg == 0 ? mix(tNear, tFar, s) : tFar + (tFar - tNear) * u * u;
        float dt = next - last;
        vec3 q = p + rd * (last + .5 * dt);
        last = next;
        float r = length(q);
        float h = max(0., (r - 1.) / uAirHeight);
        float air = exp(-h) * dt;
        float murk = exp(-4. * h) * 4. * dt;    // haze stays in the lowest two kilometres
        vec3 step = beta * air + betaHaze * 1.1 * murk;
        float up = dot(q, L) / r;
        vec3 sun = airTransmittance(h, up);
        // light scattered more than once fills the shadow a little beyond the terminator
        float dusk = smoothstep(-.19, .32, up);
        vec3 again = vec3(.044, .066, .100) * dusk * dusk;
        light += exp(-depth - .5 * step)
               * (beta * air * (sun * rayleigh + again) + betaHaze * murk * uAirTint * (sun * mie + again));
        depth += step;
      }
    }
    vec3 left = exp(-depth);
    return vec4(light * sunlight, ground ? 1. : dot(left, vec3(.3, .5, .2)));
  }
`;

/**
 * Light on the ground. The caller provides the varyings `vUv` and `vEast` (world-space east) and the
 * uniforms of earthMaps(); `uTime` drives the clouds.
 */
export const EARTH_GLSL = /* glsl */ `
  uniform sampler2D uCloudMap;
  uniform sampler2D uTerrain;
  uniform sampler2D uNightMap;
  uniform bool uLoaded;
  varying vec3 vEast;
  ${AIR_GLSL}

  // 0 … 1, how much of this place is open water. Pass the untouched texel of uMap at vUv.
  float earthWater(vec3 texel) {
    return smoothstep(.15, .5, (texel.b - max(texel.r, texel.g)) / (texel.b + .002));
  }

  // Sky light on a horizontal surface, from full day through the blue hour to night.
  vec3 skyLight(float sun) {
    vec3 day = vec3(.052, .092, .165) * smoothstep(-.02, .55, sun);
    vec3 dusk = vec3(.012, .020, .052) * smoothstep(-.19, .06, sun);
    return (day + dusk) * uAirDensity;
  }

  /**
   * albedo      ground colour (linear)       water   0 … 1, open water
   * N, L, V     world-space normal, direction to the Sun and to the eye
   * sunlight    colour × strength of the star, 1 = Sun at Earth
   * cover       0 … 1 how much of the cloud map to show
   * cities      0 … 1 night lights
   */
  vec3 lightEarth(vec3 albedo, vec3 N, vec3 L, vec3 V, vec3 sunlight, float water, float cover, float cities) {
    vec3 east = normalize(vEast);
    vec3 north = cross(N, east);
    float mu = max(.001, dot(N, V));
    float sun = dot(N, L);

    // clouds drift slowly over the surface; offsets are tangent-space radians put back on the map
    vec2 uv = vUv + vec2(uTime * .00045, 0.);
    float cosLat = max(.16, sin(vUv.y * 3.14159265));
    vec2 toMap = vec2(.15915494 / cosLat, .31830989);
    vec2 eye = vec2(dot(east, V), dot(north, V)) / max(.22, mu);
    vec2 lit = vec2(dot(east, L), dot(north, L)) / max(.16, abs(sun));
    const float TOP = .0022;                    // cloud tops about 14 km up, twice the real height
    vec2 at = uv - toMap * eye * TOP;
    float cloud = texture2D(uCloudMap, at).r;
    float toward = texture2D(uCloudMap, at + toMap * lit * .0026).r;
    float wide = texture2D(uCloudMap, at + toMap * lit * .0075, 1.5).r;
    float shade = texture2D(uCloudMap, uv + toMap * lit * TOP, .7).r;
    float thick = cloud * cover;
    float opacity = 1. - exp(-(1.1 * thick + 5.2 * thick * thick) / max(.35, mu));

    // --- ground ---
    vec3 terrain = texture2D(uTerrain, vUv).xyz;
    vec2 slope = terrain.xy * 2. - 1.;
    vec3 normal = normalize(N + (east * slope.x + north * slope.y) * 1.5 * (1. - water));
    vec3 beam = sunlight * airTransmittance(0., sun);
    vec3 sky = sunlight * skyLight(sun);
    float shadow = 1. - .72 * (1. - exp(-3.4 * shade * shade * cover));
    float relief = max(0., dot(normal, L));
    // the map paints the sea in the blue one sees from above the air; below it, deep water is nearly black
    albedo *= mix(vec3(1.), vec3(.30, .36, .38), water);
    vec3 ground = albedo * (beam * relief * shadow + sky * (1. - .35 * cloud * cover) + vec3(.0009, .0013, .0024));

    // sunlight mirrored by wind-roughened water: Cox and Munk's wave slopes at 7 m/s
    vec3 H = normalize(L + V);
    float nh = max(1e-3, dot(N, H));
    float slope2 = (1. - nh * nh) / (nh * nh);
    const float WAVES = .038;
    float facets = exp(-slope2 / WAVES) / (WAVES * nh * nh * nh * nh);
    float fresnel = .021 + .979 * pow(1. - clamp(dot(H, V), 0., 1.), 5.);
    float glint = facets * fresnel / (4. * max(.08, mu)) * smoothstep(-.01, .06, sun);
    ground += water * shadow * (1. - opacity) * (glint / (1. + .22 * glint)) * beam; // never a mirror: foam and swell cap it
    ground += water * sky * (.05 + .55 * pow(1. - mu, 5.));

    // --- night lights, softened where cloud lies over them ---
    float night = 1. - smoothstep(-.16, .03, sun);
    float lamps = texture2D(uNightMap, vUv).r;  // the map holds square roots
    float town = texture2D(uNightMap, vUv, 2.5).r;
    lamps *= lamps;
    vec3 city = (vec3(1., .66, .33) * lamps * (1.6 + 5. * lamps) + vec3(1., .52, .2) * town * town * .55) * cities * night;
    ground += city * (1. - .8 * opacity);

    // --- clouds: sunlit tops, relief from the light that is left behind thicker cloud ---
    float self = clamp(1. + 1.9 * (cloud - toward) + 1.1 * (cloud - wide), .34, 1.5);
    float wrap = max(0., (sun + .06) / 1.06);   // light diffuses through the cloud past its edge
    vec3 high = sunlight * airTransmittance(1.05, sun);
    vec3 cloudColor = (.30 + .62 * smoothstep(.1, .8, thick)) * high * (.24 * smoothstep(-.03, .12, sun) + .86 * wrap) * self
                    + (.72 * sky) + vec3(.0011, .0014, .0021) + city * .42;

    // extinction on the way up – most of the air lies below the cloud tops; the light the air adds is
    // drawn by the shell
    return mix(ground * airTransmittance(0., mu), cloudColor * airTransmittance(1.05, mu), opacity);
  }
`;

/**
 * Vertex shader for a globe that uses EARTH_GLSL: a SphereGeometry of radius 1 that may be scaled,
 * turned and slightly deformed by its matrix. Gives the fragment shader `vUv`, `vEast`, `vNormalW`
 * (normal in world space) and `vToEye` (towards the camera in world space; normalise both). The eye
 * comes from the CPU, see followEye(): cameraPosition − position in 32 bits jitters far from the origin.
 */
export const EARTH_VERTEX = /* glsl */ `
  uniform vec3 uEye;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vToEye;
  varying vec3 vEast;
  void main() {
    vUv = uv;
    vNormalW = transpose(inverse(mat3(modelMatrix))) * normal;
    vEast = mat3(modelMatrix) * vec3(position.z, 0., -position.x);
    vToEye = mat3(modelMatrix) * (uEye - position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const inverseWorld = new THREE.Matrix4();
/** Keep `uniforms.uEye` at the camera's place in the mesh's own coordinates, worked out in doubles. */
export function followEye(mesh, uniforms = mesh.material.uniforms) {
  uniforms.uEye ??= { value: new THREE.Vector3() };
  const before = mesh.onBeforeRender;
  mesh.onBeforeRender = function (renderer, scene, camera, ...rest) {
    inverseWorld.copy(mesh.matrixWorld).invert();
    uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverseWorld);
    before.call(this, renderer, scene, camera, ...rest);
  };
}

const AIR_VERTEX = /* glsl */ `
  varying vec3 vShell;
  void main() {
    vShell = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const AIR_FRAGMENT = /* glsl */ `
  uniform vec3 uEye;      // camera in planet radii, planet at the origin
  uniform vec3 uSunDir;
  uniform vec3 uSunlight;
  uniform float uAirGain;
  varying vec3 vShell;
  ${AIR_GLSL}
  void main() {
    float top = 1. + ${SHELL_HEIGHTS}. * uAirHeight;
    vec3 rd = normalize(vShell * top - uEye);
    vec3 p = normalize(vShell) * top;
    vec4 air = airlight(p, rd, uSunDir, uSunlight);
    gl_FragColor = vec4(air.rgb * uAirGain, mix(1., air.a, uAirGain));
  }
`;

/** Uniforms every material that includes AIR_GLSL needs. Share one object between ground and shell. */
export function airUniforms({ stretch = 1.6, density = 1, haze = 0.03 } = {}) {
  return {
    uAirHeight: { value: AIR_SCALE_HEIGHT * stretch },
    uAirDensity: { value: density },
    uAirTint: { value: new THREE.Color(1, 1, 1) },
    uHaze: { value: haze },
  };
}

/**
 * The air over a planet: a shell slightly larger than the globe that adds the scattered light in
 * front of the ground and draws the limb. Add it next to the globe with the same position and
 * scale, but without the planet's spin.
 */
export function createAir(uniforms, { sunDir, sunlight = new THREE.Color(1, 1, 1) } = {}) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...uniforms,
      uEye: { value: new THREE.Vector3() },
      uSunDir: sunDir ?? { value: new THREE.Vector3(1, 0, 0) },
      uSunlight: { value: sunlight },
      uAirGain: { value: 1 },
    },
    vertexShader: AIR_VERTEX, fragmentShader: AIR_FRAGMENT,
    transparent: true, depthWrite: false,
    // light added, what lies behind dimmed by the alpha that says how much of it gets through
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 160, 100), material);
  mesh.name = 'air';
  const inverse = new THREE.Matrix4();
  const base = new THREE.Vector3();
  const grown = new THREE.Vector3();
  mesh.onBeforeRender = (renderer, scene, camera) => {
    // in doubles on the CPU: at true scale the globe is thousands of times smaller than its distance
    const top = 1 + SHELL_HEIGHTS * uniforms.uAirHeight.value;
    inverse.copy(mesh.matrixWorld).invert();
    material.uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(inverse).multiplyScalar(top);
  };
  /** Follow the globe: its world radius times the height of the shell. */
  mesh.fit = (radius) => {
    base.setScalar(radius);
    grown.copy(base).multiplyScalar(1 + SHELL_HEIGHTS * uniforms.uAirHeight.value);
    mesh.scale.copy(grown);
  };
  mesh.fit(1);
  return mesh;
}

/**
 * The maps for a material that includes EARTH_GLSL: `uMap` (ground, sRGB), `uNightMap` (square root of the city lights),
 * `uCloudMap`, `uTerrain` (relief) and `uLoaded`, which turns true once the ground can be drawn.
 */
export function loadEarthMaps(sim, material) {
  const size = sim.renderer.capabilities.maxTextureSize >= 4096 && window.innerWidth >= 900 ? '4k' : '2k';
  const load = (file, color = false, format = THREE.RGBAFormat) => {
    const texture = new THREE.TextureLoader().load(base + file, sim.requestRender, undefined,
      () => console.warn(`Missing texture: ${file}`));
    texture.format = format;
    if (color) texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.anisotropy = Math.min(8, sim.renderer.capabilities.getMaxAnisotropy());
    return texture;
  };
  const maps = {
    uMap: load(`${size}_earth_daymap.jpg`, true),
    uNightMap: load(`${size}_earth_lights.webp`, false, THREE.RedFormat),
    uCloudMap: load(`${size}_earth_cover.webp`, false, THREE.RedFormat),
    uTerrain: load('2k_earth_normal.jpg'),
  };
  for (const [key, texture] of Object.entries(maps)) material.uniforms[key] = { value: texture };
  material.uniforms.uLoaded = { value: false };
  material.onBeforeRender = () => {
    material.uniforms.uLoaded.value = !!maps.uMap.image;
  };
  material.addEventListener('dispose', () => Object.values(maps).forEach((texture) => texture.dispose()));
}
