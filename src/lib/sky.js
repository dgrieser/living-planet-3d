/**
 * The real night sky for the HDR pipeline: the Milky Way and the bright stars, oriented the way they
 * stand around the Solar System.
 *
 *   const sky = addSky(sim, { frame: 'ecliptic', equinox: 0, brightness: 1 });
 *   sky.direction(ra, dec, target)   // scene direction of a place in the sky (degrees, J2000)
 *
 * frame 'ecliptic'   the scene's x–z plane is the plane of Earth's orbit, +y the north ecliptic pole and
 *                    (at equinox 0) +x the direction of the March equinox; ecliptic (x, y, z) → (x, z, −y)
 * frame 'equatorial' the same with Earth's equator and the north celestial pole
 * equinox            turns the sky about +y by this angle (radians) for scenes whose March equinox
 *                    direction is not +x
 *
 * Milky Way: the summed light of 1.7 billion stars, NASA/Goddard Space Flight Center Scientific
 * Visualization Studio, "Deep Star Maps 2020" (Gaia DR2: ESA/Gaia/DPAC).
 * Stars: the 9 096 of the Yale Bright Star Catalogue – everything the naked eye can see.
 * Both files are built by tools/sky-pipeline/.
 */
import * as THREE from 'three';

const base = `${import.meta.env?.BASE_URL ?? '/'}textures/`;
const OBLIQUITY = THREE.MathUtils.degToRad(23.4392911); // J2000
const WHITE = new THREE.Color(1, 1, 1);
const FADE_MS = 700;

// How the light is spread between the stars. Real starlight spans a factor of 1500 from Sirius to the
// faintest star; the exponent takes a little off that, the way a photograph's burnt-out cores do.
const FAINTEST = 6.5;
const FAINT_LIGHT = 0.085; // light of a star of that magnitude: radiance × CSS px²
const COMPRESSION = 0.95;
// the picture of a point, in CSS pixels: standard deviation of the core, width of the wing, its share
const CORE = 0.5;
const WING = 1.7;
const WING_SHARE = 0.25;

const MILKY_WAY_LIGHT = 0.48; // radiance of the brightest star cloud

const DRAW_AFTER_SOLIDS = 1000; // render order: everything opaque first, so covered sky costs nothing

/** Rotation from equatorial axes (x to the March equinox, z to the celestial pole) to the scene's. */
export function skyRotation({ frame = 'ecliptic', equinox = 0 } = {}) {
  const swap = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  if (frame === 'ecliptic') swap.multiply(new THREE.Matrix4().makeRotationX(-OBLIQUITY));
  return new THREE.Matrix4().makeRotationY(equinox).multiply(swap);
}

/** Unit vector of right ascension and declination (degrees) in equatorial axes. */
export function equatorial(ra, dec, target = new THREE.Vector3()) {
  const a = THREE.MathUtils.degToRad(ra);
  const d = THREE.MathUtils.degToRad(dec);
  return target.set(Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d));
}

/** The catalogue file: 6 bytes per star, brightest first (see tools/sky-pipeline/build_stars.py). */
export function decodeStars(buffer) {
  const view = new DataView(buffer);
  return Array.from({ length: Math.floor(buffer.byteLength / 6) }, (_, i) => ({
    ra: (view.getUint16(i * 6, true) / 65536) * 360,
    dec: (view.getInt16(i * 6 + 2, true) / 32767) * 90,
    mag: view.getUint8(i * 6 + 4) / 25 - 2,
    bv: view.getInt8(i * 6 + 5) / 50,
  }));
}

/** Linear colour of a star with this B−V index, luminance 1. */
export function starColor(bv, target = new THREE.Color()) {
  // temperature after Ballesteros (2012), then the blackbody's place on the Planckian locus
  // (Kim et al. 2002) – good from 1 700 to 25 000 K, which is where all of these stars are
  const c = 0.92 * THREE.MathUtils.clamp(bv, -0.32, 2);
  const T = THREE.MathUtils.clamp(4600 * (1 / (c + 1.7) + 1 / (c + 0.62)), 1700, 25000);
  const t = 1000 / T;
  const x = T < 4000
    ? ((-0.2661239 * t - 0.2343589) * t + 0.8776956) * t + 0.17991
    : ((-3.0258469 * t + 2.1070379) * t + 0.2226347) * t + 0.24039;
  const y = T < 2222
    ? ((-1.1063814 * x - 1.3481102) * x + 2.18555832) * x - 0.20219683
    : T < 4000
      ? ((-0.9549476 * x - 1.37418593) * x + 2.09137015) * x - 0.16748867
      : ((3.081758 * x - 5.8733867) * x + 3.75112997) * x - 0.37001483;
  const X = x / y;
  const Z = (1 - x - y) / y;
  target.setRGB(
    Math.max(0, 3.2404542 * X - 1.5371385 - 0.4985314 * Z),
    Math.max(0, -0.969266 * X + 1.8760108 + 0.041556 * Z),
    Math.max(0, 0.0556434 * X - 0.2040259 + 1.0572252 * Z),
    THREE.LinearSRGBColorSpace,
  );
  target.multiplyScalar(1 / (0.2126 * target.r + 0.7152 * target.g + 0.0722 * target.b));
  // The eye sees star colours paler than they are, the blue ones most of all.
  return target.lerp(WHITE, bv < 0.3 ? 0.5 : 0.25);
}

const milkyWayMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms,
  depthWrite: false,
  // One triangle over the whole picture, on the far plane. The direction is worked out per pixel, so
  // there is no sphere whose triangles could pinch the map at the poles.
  vertexShader: /* glsl */ `
    varying vec3 vDirection;
    void main() {
      // The view ray, taken from the four numbers that matter: a full inverse of the matrix loses all its
      // digits when the near and far planes lie many powers of ten apart (true scale).
      vec2 ray = (position.xy + projectionMatrix[2].xy) / vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
      // both matrices are rotations here: the transpose turns the ray back into the sky's axes
      vDirection = transpose(mat3(viewMatrix) * mat3(modelMatrix)) * vec3(ray, -1.);
      gl_Position = vec4(position.xy, 1., 1.);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D uSky;
    uniform vec2 uSize;
    uniform float uLight;
    varying vec3 vDirection;
    // Cubic B-spline in four taps: the map is magnified two to five times, and straight bilinear
    // filtering would show its texels as little diamonds in the star clouds.
    vec3 smoothTexture(vec2 uv) {
      vec2 p = uv * uSize - .5, i = floor(p), f = p - i;
      vec2 f2 = f * f, f3 = f2 * f;
      vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6.;
      vec2 g0 = w0 + w1, g1 = 1. - g0;
      vec2 a = (i - .5 + w1 / g0) / uSize, b = (i + 1.5 + w3 / g1) / uSize;
      return g0.y * (g0.x * texture2D(uSky, a).rgb + g1.x * texture2D(uSky, vec2(b.x, a.y)).rgb)
           + g1.y * (g0.x * texture2D(uSky, vec2(a.x, b.y)).rgb + g1.x * texture2D(uSky, b).rgb);
    }
    void main() {
      vec3 d = normalize(vDirection);
      // the map: right ascension 0 h in the middle, growing to the left; top row = north pole
      vec2 uv = vec2(.5 - atan(d.y, d.x) * ${1 / (2 * Math.PI)}, .5 - asin(clamp(d.z, -1., 1.)) * ${1 / Math.PI});
      gl_FragColor = vec4(smoothTexture(uv) * uLight, 1.);
    }`,
});

const starMaterial = (uniforms) => new THREE.ShaderMaterial({
  uniforms,
  depthWrite: false,
  transparent: true,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  // Every star is the same picture – what a lens makes of a point: a small Gaussian core with a faint
  // wide wing, together holding exactly the star's light. A brighter star only grows on the screen
  // because more of it burns out. The core never gets narrower than .7 drawn pixels: then the sum over
  // the pixels does not depend on where between them the star stands, and nothing flickers while the
  // camera turns.
  vertexShader: /* glsl */ `
    uniform float uPixels;
    uniform float uLight;
    attribute vec3 light;
    varying vec3 vLight;
    varying float vRadius;
    varying vec4 vShape; // core: height, falloff · wing: height, 1 / width²
    void main() {
      vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * (mat3(modelMatrix) * position), 0.);
      gl_Position = p.xyww;
      vLight = light * uLight * uPixels * uPixels;
      float sigma = max(.7, ${CORE} * uPixels);
      float wing = ${WING} * uPixels;
      vShape = vec4(${1 - WING_SHARE} / (6.2831853 * sigma * sigma), .5 / (sigma * sigma),
                    ${WING_SHARE} / (3.14159265 * wing * wing), 1. / (wing * wing));
      // the point is as big as its wing stays visible
      float peak = max(vLight.r, max(vLight.g, vLight.b));
      vRadius = ceil(max(3.2 * sigma, wing * pow(peak * vShape.z / .0012, .25)));
      gl_PointSize = 2. * vRadius + 1.;
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vLight;
    varying float vRadius;
    varying vec4 vShape;
    void main() {
      vec2 p = (gl_PointCoord - .5) * (2. * vRadius + 1.);
      float d2 = dot(p, p), rim = max(0., 1. - d2 / (vRadius * vRadius)), k = 1. + d2 * vShape.w;
      gl_FragColor = vec4(vLight * (vShape.x * exp(-d2 * vShape.y) + vShape.z / (k * k)) * min(1., rim * 2.), 0.);
    }`,
});

function starGeometry(stars) {
  const position = new Float32Array(stars.length * 3);
  const light = new Float32Array(stars.length * 3);
  const direction = new THREE.Vector3();
  const color = new THREE.Color();
  stars.forEach(({ ra, dec, mag, bv }, i) => {
    equatorial(ra, dec, direction).toArray(position, i * 3);
    const flux = FAINT_LIGHT * 10 ** (0.4 * COMPRESSION * (FAINTEST - mag));
    starColor(bv, color).multiplyScalar(flux).toArray(light, i * 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('light', new THREE.BufferAttribute(light, 3));
  return geometry;
}

export function addSky(sim, { frame = 'ecliptic', equinox = 0, brightness = 1 } = {}) {
  const toScene = skyRotation({ frame, equinox });
  const group = new THREE.Group();
  group.name = 'sky';
  group.matrixAutoUpdate = false;
  group.matrix.copy(toScene);
  sim.scene.add(group);

  let light = brightness;
  const disposed = () => !group.parent; // disposing the scene takes the sky out of it

  /** Hang one part into the sky and let it come up softly instead of popping in. */
  function show(object, gain) {
    const { uLight } = object.material.uniforms;
    const start = performance.now();
    const fade = () => Math.min(1, (performance.now() - start) / FADE_MS);
    object.frustumCulled = false;
    object.onBeforeRender = () => {
      uLight.value = gain * light * fade() ** 2;
    };
    group.add(object);
    const step = () => {
      if (disposed()) return;
      sim.requestRender();
      if (fade() < 1) requestAnimationFrame(step);
    };
    step();
  }

  // Phones get the small map: four times less memory, and their screen covers less of the sky.
  const { innerWidth, innerHeight } = window;
  const large = innerWidth >= 900 && innerHeight >= 500 && sim.renderer.capabilities.maxTextureSize >= 4096;
  const bitmaps = new THREE.ImageBitmapLoader(); // decodes off the main thread
  bitmaps.load(`${base}${large ? '4k' : '2k'}_milky_way.jpg`, (image) => {
    if (disposed()) {
      image.close();
      return;
    }
    const texture = new THREE.Texture(image);
    // The shell recreates the demo on context restoration. Drop the decoded
    // bitmap once the GPU has it, even on a long-running visit.
    texture.onUpdate = () => image.close();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.flipY = false;
    texture.needsUpdate = true;
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const milkyWay = new THREE.Mesh(triangle, milkyWayMaterial({
      uSky: { value: texture }, uSize: { value: new THREE.Vector2(image.width, image.height) }, uLight: { value: 0 },
    }));
    milkyWay.name = 'milky-way';
    milkyWay.renderOrder = DRAW_AFTER_SOLIDS;
    milkyWay.material.addEventListener('dispose', () => {
      texture.dispose();
      image.close();
    });
    show(milkyWay, MILKY_WAY_LIGHT);
  });

  const files = new THREE.FileLoader().setResponseType('arraybuffer');
  files.load(`${base}bright_stars.bin`, (buffer) => {
    if (disposed()) return;
    const stars = new THREE.Points(starGeometry(decodeStars(buffer)), starMaterial({
      uPixels: sim.pixels, uLight: { value: 0 },
    }));
    stars.name = 'stars';
    stars.renderOrder = -DRAW_AFTER_SOLIDS; // first of the transparent things: atmospheres lie in front
    show(stars, 1);
  });

  return {
    group,
    get brightness() {
      return light;
    },
    set brightness(value) {
      if (value === light) return;
      light = value;
      sim.requestRender();
    },
    /** Scene direction (unit vector) of right ascension and declination in degrees. */
    direction(ra, dec, target = new THREE.Vector3()) {
      return equatorial(ra, dec, target).transformDirection(toScene);
    },
  };
}
