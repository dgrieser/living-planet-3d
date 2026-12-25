/**
 * The aurora as light that fills space. Electrons follow the field lines down, so the picture has two
 * parts: a map of where they arrive (thin folded arcs, drawn into a texture around the oval), and the
 * column of air above each of those places, which glows according to its height: a magenta edge of
 * nitrogen at 97 km in a storm, green oxygen from 100 to 200 km, red oxygen up to 400 km.
 *
 * The oval is not a circle around the pole. It sits further from the pole at midnight, where the tail
 * feeds it, and it is wider and brighter there.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const TOP = 1 + 390 / 6371;
const CAP = 0.98; // rad from the pole; further than the oval of the strongest storm reaches

const MAP_FRAGMENT = /* glsl */ `
  uniform sampler3D uNoise;
  uniform float uTime, uStorm;
  varying vec2 vUv;
  float n(vec3 p) { return textureLod(uNoise, p, 0.).r; }
  float m(vec3 p) { return textureLod(uNoise, p, 0.).g; }
  void main() {
    // x: once around the pole, from midnight through dawn; y: across the oval, pole at the bottom.
    // The noise is read on a circle, so there is no seam and no repeating wave.
    float a = vUv.x * 6.2831853;
    float d = (vUv.y - .5) * 3.;
    vec2 c = vec2(cos(a), sin(a));
    float night = .5 + .5 * c.x;
    float t = uTime;
    float warp = (n(vec3(c * .075, t * .0035)) - .5) * 1.4;
    // the arcs do not only shift, they fold over and curl up
    float curl = (m(vec3(c * .9, d * .10 + t * .012)) - .5) * .09 * (.5 + 1.9 * uStorm)
               + (n(vec3(c * 3.1, d * .22 + t * .02)) - .5) * .022 * (.6 + 1.6 * uStorm);
    vec2 bent = vec2(cos(a + curl), sin(a + curl));
    float fine = (n(vec3(bent * 2.6, t * .03 + d * .05)) - .5) * .14 * (.4 + 1.3 * uStorm);
    float rays = smoothstep(.30, .74, n(vec3(bent * 11., t * .06)) * .4 + m(vec3(bent * 31., t * .09)) * .6);
    // a storm breaks open before midnight and surges towards the pole
    float surge = uStorm * smoothstep(.55, .98, dot(c, vec2(.94, -.34)));
    float arcs = 0.;
    for (int k = 0; k < 5; k++) {
      float f = float(k);
      // each arc wanders on its own, so they run together, part and end in the dark
      float own = (n(vec3(bent * (.22 + .05 * f), t * .008 + f * .31)) - .5) * (.9 + .9 * uStorm)
                + (m(vec3(bent * (.75 + .1 * f), t * .014 + f * .43)) - .5) * (.28 + .5 * uStorm);
      float place = .66 - .31 * f * (1. + .55 * surge) + warp * (.6 + .1 * f) + own + fine;
      float lit = smoothstep(.40, .68, m(vec3(c * (.21 + .07 * f), t * .009 + f * .27)));
      lit = lit * mix(.10, 1., night) * (k < 2 ? 1. : .72) + surge * .5;
      float width = (mix(.034, .014, uStorm) + .040 * n(vec3(c * .7, f * .37))) * (1. + .5 * surge); // a quiet arc is a soft band
      float x = (d - place) / width;             // sharp towards the equator, soft towards the pole
      arcs += lit * (x > 0. ? exp(-x * x) : exp(-abs(x) * .42) * mix(.8, .38, uStorm) + mix(.2, .62, uStorm) * exp(-abs(x) * 2.2));
    }
    float veil = exp(-(d + .05) * (d + .05) * 2.) * mix(.13, .045, uStorm) * mix(.3, 1., night) * (.5 + 1.1 * n(vec3(bent * .9, d * .2 + t * .01)));
    // after midnight a storm breaks up into patches that pulsate
    float beat = .5 + .5 * sin(t * 1.7 + 40. * m(vec3(c * .5, d * .15)));
    float patches = smoothstep(.54, .72, n(vec3(c * 1.7, d * .24))) * smoothstep(-.1, .4, d) * smoothstep(1.1, .5, d)
                  * smoothstep(-.1, .6, c.y) * .20 * uStorm * (.4 + .6 * beat);
    gl_FragColor = vec4(arcs * (.38 + 1.0 * rays) + veil + patches, arcs + veil, 0., 1.);
  }
`;

const VERTEX = /* glsl */ `
  uniform vec3 uEye;
  varying vec3 vPlace;
  varying vec3 vRay;
  void main() {
    vPlace = position;
    vRay = position - uEye;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uEquatorward, uHalfWidth; // colatitude at midnight, rad
  uniform float uStorm, uGain, uMirror;
  uniform float uPixel;                   // width of a pixel at distance 1
  varying vec3 vPlace;
  varying vec3 vRay;
  void main() {
    const float FLOOR = 1. + 94. / 6371.;
    float distance = length(vRay);
    vec3 d = vRay / distance;
    float b = dot(vPlace, d);
    if (b >= 0.) discard;
    float disc = b * b - dot(vPlace, vPlace) + FLOOR * FLOOR;
    float path = min(.55, disc > 0. ? -b - sqrt(disc) : -2. * b);
    float steps = clamp(ceil(path / .012), 10., float(MAX_STEPS));
    float dt = path / steps;
    vec3 light = vec3(0.);
    for (int i = 0; i < MAX_STEPS; i++) {
      if (float(i) >= steps) break;
      vec3 p = vPlace + d * dt * (float(i) + .5);
      float r = length(p);
      float height = (r - 1.) * 6371.;
      // down the field line to the height where the map is drawn
      float ring = length(p.xz);
      float colat = asin(min(1., ring / r / sqrt(r / 1.0173)));
      float noon = .5 + .5 * p.x / max(1e-4, ring);
      float across = (colat - uEquatorward + uHalfWidth + .095 * noon) / (3. * uHalfWidth * mix(1., .62, noon)) + .5;
      if (across <= 0. || across >= 1.) continue;
      // where a pixel or a slanting step covers several texels a coarser level is read: no shimmer
      // from afar, no bands along the limb
      float tangential = sqrt(max(0., 1. - pow(dot(p, d) / r, 2.)));
      float lod = log2(max(1., max(distance * uPixel, dt * tangential * .7) / .0011));
      vec2 feet = textureLod(uMap, vec2(atan(p.z * uMirror, -p.x) * .15915494, across), lod).rg;
      float green = smoothstep(94., 108., height) * exp(-max(0., height - 114.) / mix(24., 44., uStorm));
      float red = exp(-(height - 235.) * (height - 235.) / 5200.);
      float edge = exp(-(height - 98.) * (height - 98.) / 34.);
      vec3 e = feet.r * (vec3(.075, 1., .19) * green + vec3(.95, .10, .55) * edge * .8 * uStorm * uStorm)
             + feet.g * vec3(1., .045, .10) * red * .24 * (.25 + uStorm)
             + feet.r * vec3(.22, .05, .95) * .12 * uStorm * smoothstep(130., 200., height) * exp(-max(0., height - 200.) / 70.);
      light += e * (1. - .97 * smoothstep(-.04, .11, p.x / r)); // drowned by daylight
    }
    gl_FragColor = vec4(light * dt * uGain * 34., 1.);
  }
`;

export function createAurora(sim, shape, { small = false } = {}) {
  const storm = { value: 0 };
  const map = new THREE.WebGLRenderTarget(small ? 1024 : 2048, small ? 128 : 192, {
    type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
  });
  map.texture.wrapS = THREE.RepeatWrapping;
  const draw = new THREE.ShaderMaterial({
    uniforms: { uNoise: shape.uNoise, uTime: shape.uTime, uStorm: storm },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: MAP_FRAGMENT,
    depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
  });
  const quad = new FullScreenQuad(draw);

  const uniforms = {
    uMap: { value: map.texture },
    uEye: { value: new THREE.Vector3() },
    uEquatorward: { value: 0.46 },
    uHalfWidth: { value: 0.05 },
    uStorm: storm,
    uGain: { value: 0 },
    uPixel: { value: 0.001 },
  };
  const group = new THREE.Group();
  const geometry = new THREE.SphereGeometry(TOP, 192, 40, 0, Math.PI * 2, 0, CAP);
  const eye = new THREE.Vector3();
  for (const mirror of [1, -1]) {
    // the southern oval is the northern one seen in a mirror: both ends of the same field lines
    const cap = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uEye: { value: new THREE.Vector3() }, uMirror: { value: mirror } },
      defines: { MAX_STEPS: small ? 20 : 30 },
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));
    cap.rotation.x = mirror < 0 ? Math.PI : 0;
    cap.renderOrder = 3; // over the air
    cap.onBeforeRender = (renderer, scene, camera) => {
      cap.material.uniforms.uEye.value.copy(cap.worldToLocal(eye.setFromMatrixPosition(camera.matrixWorld)));
      const height = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
      uniforms.uPixel.value = 2 / (camera.projectionMatrix.elements[5] * height);
    };
    group.add(cap);
  }
  sim.scene.add(group);

  return {
    group, uniforms,
    /** Redraw the map of the arcs. Call before each frame that shows them. */
    render() {
      if (!group.visible) return;
      const { renderer } = sim;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(map);
      quad.render(renderer);
      renderer.setRenderTarget(previous);
    },
    dispose() {
      map.dispose();
      draw.dispose();
      quad.dispose();
    },
  };
}
