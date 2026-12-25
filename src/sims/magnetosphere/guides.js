/**
 * Drawn helpers: hairlines along the two boundaries, the orbits that give the size of all this away, and
 * the Moon and the Sun that go with them.
 */
import * as THREE from 'three';
import { markGuide } from '../../lib/pipeline.js';
import { createMoon } from '../../lib/moon.js';
import { createStar } from '../../lib/sun.js';
import * as P from './physics.js';
import { pauseSquare, SHAPE_GLSL, shockSquare } from './shape.js';

const DEG = Math.PI / 180;
const SKY_DISTANCE = 4000; // where the Sun's disc is drawn, always in the same direction from the camera
export const SUN_DEG = Object.freeze({ drawn: 1.6, real: 0.533 }); // apparent diameter
export const MOON = Object.freeze({ distance: 60.34, radius: 0.2727, phaseDeg: 165, inclinationDeg: 5 });
export const GPS_RE = 4.17;
export const ISS_RE = 1.066;
/** Where the slab of shocked wind has faded away, in units of its thickness. */
const SLAB = 1.5;

const HAIRLINE_VERTEX = /* glsl */ `
  uniform vec2 uViewport;
  uniform float uWidth;
  varying float vSide;
  varying vec3 vColor;
  ${SHAPE_GLSL}
  // clip-space point a, moved sideways from the direction to b
  vec4 widen(vec4 a, vec4 b) {
    vec2 d = (b.xy * a.w - a.xy * b.w) * uViewport;
    vSide = (uv.y * 2. - 1.) * 2.2;
    a.xy += vec2(-d.y, d.x) / max(1e-6, length(d)) * vSide * 1.65 * uWidth * a.w / uViewport;
    return a;
  }
`;
const HAIRLINE_FRAGMENT = /* glsl */ `
  varying float vSide;
  varying vec3 vColor;
  void main() { gl_FragColor = vec4(vColor * exp(-vSide * vSide * 1.9), 1.); }
`;

function hairline(shape, segments, vertexShader, uniforms) {
  const material = new THREE.ShaderMaterial({
    uniforms: { ...shape, uViewport: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 0.9 }, uGain: { value: 1 }, ...uniforms },
    vertexShader: HAIRLINE_VERTEX + vertexShader, fragmentShader: HAIRLINE_FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, segments, 1), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.onBeforeRender = (renderer) => renderer.getSize(material.uniforms.uViewport.value);
  return markGuide(mesh);
}

/**
 * The outline of a boundary as the eye e sees it. Where a surface ρ² = f(x) turns its edge to the viewer, its
 * normal is at right angles to the line of sight: such a point lies
 *
 *     h = (f(x) − ½ f′(x) (x − eₓ)) / |e⊥|
 *
 * off the axis towards the viewer and √(ρ² − h²) to either side. For a paraboloid ρ² = c (n − x) that is
 * h = c (2n − eₓ − x) / (2 |e⊥|). An outline begins where h = ρ, which from behind is well past the nose.
 *
 * The shocked wind is only drawn as a slab around the section that faces the viewer, so the outline of the
 * shock stays at the edge of that slab (uReach). From inside a boundary there is no outline: it fades to the
 * plain section and goes out. contourPoint() below is the same curve for the labels.
 */
const OUTLINE_GLSL = /* glsl */ `
  uniform vec3 uCut;       // direction from the axis to the viewer, thickness of the slab
  uniform float uShock;
  float outside;           // 1 = the eye is well outside this boundary
  float ring;              // 1 = seen from the front, where the outline closes
  float square(float x) { return uShock > .5 ? shockSquare(x) : pauseSquare(x); }
  float towards(float x) {
    float v = 1. + max(0., -x / uR0) / 2.7;
    float slope = uShock > .5 ? 4. * uR0 : uC / (v * v);
    float h = (square(x) + .5 * slope * (x - cameraPosition.x)) / max(.01, length(cameraPosition.yz));
    float reach = uShock > .5 ? ${SLAB.toFixed(2)} * uCut.z : 1e4;
    return outside * h / sqrt(sqrt(1. + pow(h / reach, 4.)));
  }
  vec4 at(float t) {
    float nose = uShock > .5 ? uBs : uR0, c = uShock > .5 ? 4. * uR0 : uC;
    float off2 = max(1e-4, dot(cameraPosition.yz, cameraPosition.yz));
    outside = smoothstep(0., .25, 1. - max(0., square(cameraPosition.x)) / off2);
    float a = nose - cameraPosition.x, b = 2. * off2 / c - a;
    float root = sqrt(max(0., b * b - a * a));
    // the first station where the surface is wider than h; level with the eye it always is
    float start = 0., step = abs(a), end = b + root;
    for (int i = 0; i < 14; i++) {
      step *= .5;
      float x = nose - start - step, h = towards(x);
      if (square(x) < h * h) start += step;
    }
    float span = .72 * min(uTail, 7. * uR0);
    ring = a < 0. && (uShock > .5 || end < uR0) ? 1. - smoothstep(.5, 1., end / span) : 0.;
    if (ring > 0.) span = min(span, end);
    float x = nose - mix(start, max(1.5 * start, span), mix(t * t, .5 - .5 * cos(3.14159265 * t), ring));
    float h = towards(x);
    return vec4(x, h * uCut.xy + sqrt(max(0., square(x) - h * h)) * sign(t) * vec2(uCut.y, -uCut.x), h);
  }
`;

/**
 * The same in JavaScript; t = −1 … 1 runs from one end of the outline over its nose to the other. Where there is
 * no outline a label still needs a place: it gets one on the section, further down the flank to clear Earth.
 */
export function contourPoint(target, shape, cut, eye, isShock, t) {
  const R = shape.uR0.value;
  const nose = isShock ? shape.uBs.value : R;
  const c = isShock ? 4 * R : shape.uC.value;
  const square = (x) => (isShock ? shockSquare(shape, x) : pauseSquare(shape, x));
  const off2 = Math.max(1e-4, eye.y * eye.y + eye.z * eye.z);
  let outside = P.smoothstep(0, 0.25, 1 - Math.max(0, square(eye.x)) / off2);
  const towards = (x) => {
    const v = 1 + Math.max(0, -x / R) / 2.7;
    const h = (square(x) + 0.5 * (isShock ? c : c / (v * v)) * (x - eye.x)) / Math.sqrt(off2);
    return (outside * h) / (1 + (isShock ? (h / (SLAB * cut.z)) ** 4 : 0)) ** 0.25;
  };
  const a = nose - eye.x;
  const b = (2 * off2) / c - a;
  const root = Math.sqrt(Math.max(0, b * b - a * a));
  let start = 0;
  for (let i = 0, step = Math.abs(a) / 2; i < 14; i++, step /= 2) {
    const x = nose - start - step;
    if (square(x) < towards(x) ** 2) start += step;
  }
  if (start > 0.999 * Math.abs(a)) outside = start = 0;
  t *= 2.2 - 1.2 * outside;
  const end = b + root;
  let span = 0.72 * Math.min(shape.uTail.value, 7 * R);
  const ring = a < 0 && (isShock || end < R) ? 1 - P.smoothstep(0.5, 1, end / span) : 0;
  if (ring > 0) span = Math.min(span, end);
  const s = t * t + (0.5 - 0.5 * Math.cos(Math.PI * t) - t * t) * ring;
  const x = nose - (start + (Math.max(1.5 * start, span) - start) * s);
  const h = towards(x);
  const w = Math.sqrt(Math.max(0, square(x) - h * h)) * Math.sign(t);
  return target.set(x, h * cut.x + w * cut.y, h * cut.y - w * cut.x);
}

function createContour(shape, uniforms) {
  return hairline(shape, 160, /* glsl */ `
    uniform vec3 uColor;
    uniform float uGain;
    ${OUTLINE_GLSL}
    void main() {
      float t = uv.x * 2. - 1.;
      vec4 p = at(t);
      float room = square(p.x) - p.w * p.w; // < 0: the surface has no edge at this station
      float light = uGain * outside * smoothstep(-.03, 0., room / max(.01, square(p.x)))
                  * mix(1. - smoothstep(.55, 1., abs(t)), 1., ring);
      mat4 toClip = projectionMatrix * modelViewMatrix;
      gl_Position = widen(toClip * vec4(p.xyz, 1.), toClip * vec4(at(t + .002).xyz, 1.));
      vColor = uColor * light;
    }`, uniforms);
}

/** A circular orbit in the x–z plane of its own frame. */
function createOrbit(shape, radius, color) {
  return hairline(shape, 256, /* glsl */ `
    uniform vec3 uColor;
    uniform float uGain, uRadius, uWatch;
    vec4 at(float t) { return vec4(uRadius * cos(t), 0., uRadius * sin(t), 1.); }
    void main() {
      float t = uv.x * 6.2831853;
      mat4 toClip = projectionMatrix * modelViewMatrix;
      gl_Position = widen(toClip * at(t), toClip * at(t + .01));
      vec3 p = (modelMatrix * at(t)).xyz;
      // the part of the orbit that the boundary has been pushed past is out in the wind
      float exposed = uWatch * smoothstep(-.1, .1, (dot(p.yz, p.yz) - pauseSquare(p.x)) / (uR0 * uR0));
      vColor = mix(uColor, vec3(1.4, .42, .08), exposed) * uGain * (1. + 1.5 * exposed);
    }`, { uColor: { value: new THREE.Color(color) }, uRadius: { value: radius }, uWatch: { value: 0 } });
}

export function createGuides(sim, shape, { cut, sunDir, sunlight, equator }) {
  const { scene } = sim;
  const pause = createContour(shape, { uCut: cut, uColor: { value: new THREE.Color(0.32, 0.72, 1) }, uShock: { value: 0 } });
  const shock = createContour(shape, { uCut: cut, uColor: { value: new THREE.Color(1, 0.62, 0.34) }, uShock: { value: 1 } });
  scene.add(pause, shock);

  const geostationary = createOrbit(shape, P.GEOSYNC_RE, 0x9fb6c8);
  geostationary.material.uniforms.uWatch.value = 1;
  const gps = createOrbit(shape, GPS_RE, 0x9fb6c8);
  gps.rotation.x = 55 * DEG;
  const iss = createOrbit(shape, ISS_RE, 0x9fb6c8);
  iss.rotation.x = 51.6 * DEG;
  equator.add(geostationary, gps, iss); // orbits belong to the rotation axis, not to the magnetic one

  // --- Sun: a disc at infinity --------------------------------------------------------------------
  const star = createStar(scene);
  const sunAnchor = new THREE.Vector3();
  let sunRadius = 1;

  // --- Moon: a day before full, inside the tail -------------------------------------------
  const moonOrbit = new THREE.Group();
  moonOrbit.rotation.x = MOON.inclinationDeg * DEG;
  const moon = createMoon(sim, { sunDir, sunlight });
  const phase = MOON.phaseDeg * DEG;
  moon.scale.setScalar(MOON.radius);
  moon.position.set(Math.cos(phase), 0, Math.sin(phase)).multiplyScalar(MOON.distance);
  moon.rotation.y = -phase + Math.PI; // its near side faces Earth
  const moonPath = createOrbit(shape, MOON.distance, 0x8a93a6);
  moonOrbit.add(moon, moonPath);
  scene.add(moonOrbit);
  moonOrbit.updateMatrixWorld(true);
  const moonPosition = new THREE.Vector3().setFromMatrixPosition(moon.matrixWorld);
  star.setOccluders([{ position: new THREE.Vector3(), radius: 1 }, { position: moonPosition, get radius() { return moonOrbit.visible ? MOON.radius : 0; } }]);

  const ringFrame = new THREE.Quaternion();
  return {
    /** For the label of an orbit: its place nearest to the viewer's lower left. */
    ringPoint: (orbit, radius) => (target) => {
      orbit.getWorldQuaternion(ringFrame);
      const e = sim.camera.matrixWorld.elements;
      target.set(e[8] - e[0], e[9] - e[1], e[10] - e[2]).applyQuaternion(ringFrame.invert());
      target.y = 0;
      return target.setLength(radius).applyQuaternion(ringFrame.invert());
    },
    pause, shock, geostationary, gps, iss, star, moon, moonPosition, moonPath, moonOrbit, sunAnchor,
    /** k: 0 = drawing … 1 = true to scale */
    setScale(k) {
      const angle = SUN_DEG.drawn * Math.pow(SUN_DEG.real / SUN_DEG.drawn, k) * DEG;
      sunRadius = SKY_DISTANCE * Math.tan(angle / 2);
      star.starMesh.scale.setScalar(sunRadius);
      moonOrbit.visible = k > 0.001;
      moon.scale.setScalar(Math.max(1e-4, MOON.radius * P.smoothstep(0, 0.5, k)));
      moonPath.material.uniforms.uGain.value = 0.12 * P.smoothstep(0.2, 1, k);
    },
    /** Before each frame: the Sun stays at infinity, whatever the camera does. */
    follow(camera, time, distance, k) {
      sunAnchor.setFromMatrixPosition(camera.matrixWorld);
      sunAnchor.x += SKY_DISTANCE;
      star.starMesh.position.copy(sunAnchor);
      star.starMesh.updateMatrixWorld();
      star.starMaterial.uniforms.uTime.value = time;
      // satellites' orbits only mean something once their size can be judged
      const near = 1 - P.smoothstep(24, 60, distance);
      geostationary.material.uniforms.uGain.value = 0.1 * P.smoothstep(11, 18, distance);
      gps.material.uniforms.uGain.value = 0.07 * k * near * P.smoothstep(5, 9, distance);
      iss.material.uniforms.uGain.value = 0.16 * k * (1 - P.smoothstep(7, 16, distance));
      geostationary.visible = geostationary.material.uniforms.uGain.value > 0.002;
      gps.visible = gps.material.uniforms.uGain.value > 0.002;
      iss.visible = iss.material.uniforms.uGain.value > 0.002;
    },
  };
}
