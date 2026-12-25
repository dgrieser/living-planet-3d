/**
 * The solar wind as fine streaks: each one is the path of a parcel of plasma during a short exposure,
 * bent along the flow of shape.js. Where the wind is slowed down behind the bow shock the streaks get
 * shorter and closer together by themselves, which is what the density jump is.
 *
 * All positions follow from four numbers per streak and the distance the wind has travelled, so a
 * changing speed changes how fast the stream moves, never which way.
 */
import * as THREE from 'three';
import { SHAPE_GLSL } from './shape.js';

const VERTEX = /* glsl */ `
  attribute vec4 aStreak;   // distance from the axis (0 … 1), azimuth, start, depth
  uniform vec2 uViewport;
  uniform vec3 uCut;
  uniform float uFlow, uTime;
  uniform float uStart, uLength, uRadius; // the stretch of space that is filled, R⊕
  uniform float uExposure;  // length of a streak in free flight, R⊕
  uniform float uWidth, uGain, uCloud, uCmeX;
  uniform float uGround;    // radius of what the wind runs into without a field, 0 = it flows around
  uniform float uNear, uFar;
  varying vec3 vColor;
  varying float vSide;
  ${SHAPE_GLSL}

  vec3 place(float free, float rho, float phi, out float hot) {
    vec2 flow;
    if (uGround > .5) {
      // nothing deflects it: the wake behind the bare globe closes over a few radii, as behind the Moon
      hot = 0.;
      flow = vec2(free, rho - .92 * smoothstep(0., 13., -free) * exp(-max(0., rho - 1.) * .9) * step(1., rho));
    } else flow = streamline(free, rho, hot);
    float x = flow.x;
    // the shocked wind is turbulent: a slow meander that grows behind the shock
    float swirl = hot * .10 * uR0 / 10.9 * smoothstep(0., .5 * uR0, uBs - x);
    vec2 stray = vec2(sin(x * 1.1 + aStreak.z * 43. + uTime * .9), cos(x * .9 + aStreak.z * 71. - uTime * .7)) * swirl;
    return vec3(x, flow.y * vec2(cos(phi), sin(phi)) + stray);
  }

  void main() {
    float rho = aStreak.x * uRadius;
    float trip = fract(aStreak.z + uFlow * (.88 + .24 * aStreak.w) / uLength);
    float head = uStart - trip * uLength;
    float exposure = uExposure * (.45 + 1.1 * aStreak.w);
    float t = uv.x;
    float hot, unused;
    vec3 p = place(head + exposure * t, rho, aStreak.y, hot);
    vec3 q = place(head + exposure * t + .02, rho, aStreak.y, unused);

    float cut = dot(p.yz, uCut.xy) / uCut.z;
    float light = exp(-cut * cut) * smoothstep(0., .07, trip) * (1. - smoothstep(.80, 1., trip));
    light *= .30 + .70 * fract(aStreak.z * 91.7);
    // stopped by the ground or the thin air above it
    if (uGround > .5 && rho < 1.) light *= smoothstep(-.01, .06, p.x - sqrt(1. - rho * rho));

    // the front of a mass ejection recolours what it has run over
    float struck = smoothstep(0., 1.4, p.x - uCmeX - rho * rho / 150.);
    float amount = mix(uGain, uCloud, struck * step(.001, uCloud));
    vec3 quiet = mix(vec3(.62, .50, .40), vec3(1.15, .52, .22), hot);
    vec3 cloud = mix(vec3(1., .22, .09), vec3(1.3, .55, .2), hot);
    light *= amount * (1. + 1.1 * hot);

    vec4 a = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    light *= smoothstep(uNear, uNear * 3. + .5, a.w) * (1. - smoothstep(uFar, uFar * 1.6, a.w));
    if (light < .002) { gl_Position = vec4(2., 2., 2., 1.); return; }
    vec4 b = projectionMatrix * modelViewMatrix * vec4(q, 1.);
    vec2 d = (b.xy * a.w - a.xy * b.w) * uViewport;
    float run = length(d);
    vec2 normal = vec2(-d.y, d.x) / max(1e-6, run);
    vSide = (uv.y * 2. - 1.) * 2.2;
    a.xy += normal * vSide * 1.65 * uWidth * (.75 + .6 * aStreak.w) * a.w / uViewport;
    gl_Position = a;
    // an exposure is evenly bright from end to end; only the ends themselves are soft
    vColor = mix(quiet, cloud, struck * step(.001, uCloud)) * light * smoothstep(0., .12, t) * (1. - smoothstep(.35, 1., t));
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vSide;
  void main() {
    gl_FragColor = vec4(vColor * exp(-vSide * vSide * 1.9), 1.);
  }
`;

/**
 * @param {{ cut: { value: THREE.Vector3 }, count: number, segments?: number, start: number, length: number,
 *           radius: number, exposure: number, crowd?: number }} opts
 *   cut: the drawn section, see plasma.js; crowd > .5 gathers the streaks near the axis
 */
export function createWind(sim, shape, { cut, count, segments = 14, start, length, radius, exposure, crowd = 0.5 }) {
  let seed = 20240517;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const streaks = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    streaks.set([random() ** crowd, random() * 2 * Math.PI, random(), random()], i * 4);
  }
  const strip = new THREE.PlaneGeometry(1, 1, segments, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = strip.index;
  geometry.setAttribute('position', strip.attributes.position);
  geometry.setAttribute('uv', strip.attributes.uv);
  geometry.setAttribute('aStreak', new THREE.InstancedBufferAttribute(streaks, 4));
  geometry.instanceCount = count;
  const uniforms = {
    ...shape,
    uViewport: { value: new THREE.Vector2(1, 1) },
    uCut: cut,
    uStart: { value: start },
    uLength: { value: length },
    uRadius: { value: radius },
    uExposure: { value: exposure },
    uWidth: { value: 0.8 }, // CSS pixels, at half brightness
    uGain: { value: 0 },
    uCloud: { value: 0 },
    uCmeX: { value: 1e3 },
    uGround: { value: 0 },
    uNear: { value: 1 },
    uFar: { value: 1e4 },
  };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.onBeforeRender = (renderer) => renderer.getSize(uniforms.uViewport.value);
  sim.scene.add(mesh);
  return { mesh, uniforms };
}
