/**
 * Magnetic field lines, worked out in the vertex shader from the wind alone: nothing is rebuilt when the
 * boundary moves, so a storm costs no more than calm.
 *
 * Closed lines are the dipole bent by deformPoint() of physics.js, with its two clamps rounded so that no
 * corner is left. Open lines start in the polar caps: they sweep over the poles into the two lobes and
 * run down the tail below the magnetopause – they are the magnetotail.
 */
import * as THREE from 'three';
import * as P from './physics.js';
import { SHAPE_GLSL } from './shape.js';

const DEG = Math.PI / 180;
const { TAIL } = P;
// [L-shell, number of meridians]
const SHELLS = [[1.5, 8], [2, 10], [2.7, 12], [3.6, 14], [4.8, 16], [6.2, 18], [8, 20], [10.5, 22]];
// Shells that only close on the day side, pressed flat against the boundary – all around without a wind.
const DAY_SHELLS = [[14, 24], [22, 24], [40, 20]];
// [degrees from the magnetic pole, number of meridians]
const CAPS = [[4.5, 5], [8, 9], [11.5, 14], [14.8, 20]];

const VERTEX = /* glsl */ `
  attribute vec4 aLine;     // shell or cap angle, azimuth from noon, kind (0 closed, 1 day, 2 open), hemisphere
  uniform vec2 uViewport;   // CSS pixels
  uniform float uAlpha, uWidth, uGain, uCalm, uPulse, uDistance;
  varying vec3 vColor;
  varying float vSide;
  ${SHAPE_GLSL}

  // Distance of the magnetopause in the direction with this cosine from the Sun: the drawn paraboloid on the
  // day side, the curve of Shue et al. behind – they meet at the terminator.
  float boundary(float cosine) {
    if (cosine <= 0.) return uR0 * pow(2. / (1. + max(cosine, -.995)), uAlpha);
    return 2. * uC * uR0 / (uC * cosine + sqrt(uC * uC * cosine * cosine + 4. * uC * uR0 * (1. - cosine * cosine)));
  }

  vec3 closedLine(float shell, float azimuth, float t) {
    float lat = acos(sqrt(1. / shell)) * t;
    float c = cos(lat), r = shell * c * c;
    vec3 p = vec3(r * c * cos(azimuth), r * sin(lat), r * c * sin(azimuth));
    float away = smoothstep(1., 2., r);          // the footpoints stay where they are
    float cosine = p.x / r;
    float nightside = smoothstep(-.3, -.8, cosine);
    float night = nightside * away;
    float u = r / boundary(cosine);
    float squeezed = r / pow(1. + u * u * u, 1. / 3.);
    float s = mix(1., squeezed / r, (1. - nightside) * away);
    float beyond = max(0., r - ${TAIL.tailStart} * uR0) / uR0;
    float reach = beyond / ${TAIL.tailScale};
    reach = reach * reach / (reach + .35);
    reach = ${TAIL.reachMax}. * reach / (${TAIL.reachMax}. + reach);
    float flatness = beyond / ${TAIL.flatScale};
    flatness /= pow(1. + flatness * flatness * flatness, 1. / 3.);
    return p * s * vec3(1. + ${TAIL.gain} * night * reach, 1. - ${TAIL.flatten} * night * flatness, 1. + ${TAIL.flare} * night * flatness);
  }

  // up from the polar cap, over the pole and into the lobe, then along the boundary down the tail
  vec3 openLine(float cap, float azimuth, float t) {
    vec3 foot = vec3(sin(cap) * cos(azimuth), cos(cap), sin(cap) * sin(azimuth));
    vec2 q = vec2(cos(azimuth), sin(azimuth)) * cap / .285;
    float z = q.y * .90;
    float day = clamp(q.x / sqrt(max(.03, 1. - q.y * q.y)), -1., .82);
    float y = mix(.12, .95, .5 + .5 * day) * sqrt(max(0., 1. - z * z));
    float enter = -.75 * uR0;
    float radius = sqrt(pauseSquare(enter));
    vec3 lobe = vec3(enter, y * radius, z * radius);
    float span = distance(foot, lobe);
    vec3 up = normalize(foot + vec3(.10 * day, 0., 0.)) * span * 1.5;
    float flare = (pauseSquare(enter - .1) - pauseSquare(enter + .1)) / (.4 * radius);
    vec3 along = vec3(-1., y * flare, z * flare) * span * 1.25;
    const float TURN = .5;
    if (t < TURN) {
      float s = t / TURN, s2 = s * s, s3 = s2 * s;
      return (2. * s3 - 3. * s2 + 1.) * foot + (s3 - 2. * s2 + s) * up + (3. * s2 - 2. * s3) * lobe + (s3 - s2) * along;
    }
    float s = (t - TURN) / (1. - TURN);
    float x = mix(enter, -uTail, s * (.45 + .55 * s));
    radius = sqrt(pauseSquare(x));
    return vec3(x, y * radius, z * radius);
  }

  vec3 at(float t) {
    vec3 p = aLine.z < 1.5 ? closedLine(aLine.x, aLine.y, t * 2. - 1.) : openLine(aLine.x, aLine.y, t);
    if (aLine.z > 1.5) p.y *= aLine.w;
    return p;
  }

  void main() {
    // how much of this line there is: without a wind the open ones close again, far out
    float share = 1.;
    if (aLine.z > 1.5) share = 1. - uCalm;
    else if (aLine.z > .5) share = mix(smoothstep(.30, .80, cos(aLine.y)), .8, uCalm);
    if (share < .01 || uGain < .001) { gl_Position = vec4(2., 2., 2., 1.); return; }

    float t = uv.x;
    if (aLine.z > 1.5) t = t * (.55 + .45 * t);       // shorter pieces where the line bends
    else { t = t * 2. - 1.; t = (t * 1.35 - .35 * t * t * t) * .5 + .5; }
    vec3 p = at(t);
    vec4 a = projectionMatrix * modelViewMatrix * vec4(p, 1.);
    vec4 b = projectionMatrix * modelViewMatrix * vec4(at(t + .002), 1.);
    vec2 d = (b.xy * a.w - a.xy * b.w) * uViewport;
    vec2 normal = vec2(-d.y, d.x) / max(1e-5, length(d));
    vSide = (uv.y * 2. - 1.) * 2.6;
    a.xy += normal * vSide * 1.8 * uWidth * a.w / uViewport;
    gl_Position = a;

    // colour follows the strength of the field, in decades of nanotesla
    float r = length(p), sinLat = p.y / r;
    float field = log(31000. * sqrt(1. + 3. * sinLat * sinLat) / (r * r * r) + 5.) * .4342945;
    vec3 color = mix(vec3(.17, .19, .46), vec3(.13, .33, .80), smoothstep(.8, 2.2, field));
    color = mix(color, vec3(.42, .68, .95), smoothstep(2.2, 4.4, field));
    // where the wind squeezes it, the field is stronger than the dipole's
    float squeeze = smoothstep(.62, .95, r / boundary(p.x / r)) * smoothstep(-.1, .5, p.x / r) * (1. - uCalm);
    color = mix(color, vec3(.60, .66, .86), squeeze * .55);

    float light = uGain * share * (.45 + .75 * fract(sin(dot(aLine, vec4(12.98, 78.23, 37.7, 4.1))) * 4375.5));
    if (aLine.z > 1.5) light *= .74 * (1. - smoothstep(.5 * uTail, uTail, -p.x)) * smoothstep(1.02, 3.4, r);
    else light *= mix(.30, 1., smoothstep(1.02, 2.8, r));
    // all of them meet at the two poles: where that leaves no room on the screen, each one gives up light,
    // or they would melt into a glaring knot around the planet
    float room = r * projectionMatrix[1][1] * .5 * uViewport.y / a.w; // CSS pixels
    light *= mix(.10, 1., smoothstep(12., 170., room));
    // seen end on, a line would pile up into a bright dot
    vec3 step3 = at(t + .002) - p;
    float reach = length(step3) * projectionMatrix[1][1] / a.w;
    light *= mix(.25, 1., smoothstep(.05, .5, length(d) / uViewport.y / a.w / a.w / max(1e-6, reach)));
    // over the globe they are only a hint
    vec3 eye = cameraPosition, look = normalize(p - eye);
    float near = -dot(eye, look);
    float miss = length(eye + look * near);
    light *= mix(1., .22, (1. - smoothstep(.98, 1.12, miss)) * step(distance(p, eye), near));
    // what lies behind Earth steps back
    light *= mix(1., .26, smoothstep(.78, 1.5, a.w / uDistance)) * smoothstep(.2, 2.5, a.w);
    // after an impact the stretched tail snaps back: a pulse runs home along the lines
    float pulse = (r - uPulse) / (.5 + .14 * r);
    light *= 1. + 5. * exp(-pulse * pulse) * smoothstep(.2, -.6, p.x / r);
    vColor = color * light;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vSide;
  void main() {
    float d = vSide * vSide;
    gl_FragColor = vec4(vColor * (exp(-d * 2.2) + .11 * exp(-d * .55)), 1.);
  }
`;

export function createFieldLines(sim, shape, { small = false } = {}) {
  const lines = [];
  const thin = small ? 0.7 : 1; // fewer meridians where the picture is small
  const around = (count, add) => {
    const n = Math.max(4, Math.round(count * thin));
    for (let k = 0; k < n; k++) add(k, n);
  };
  // every other shell is turned by half a step, so the meridians do not hide each other
  SHELLS.forEach(([shell, count], i) => around(count, (k, n) => lines.push(shell, ((k + (i % 2) * 0.5) / n) * 2 * Math.PI, 0, 1)));
  DAY_SHELLS.forEach(([shell, count], i) => around(count, (k, n) => lines.push(shell, ((k + ((i + 1) % 2) * 0.5) / n) * 2 * Math.PI, 1, 1)));
  for (const [cap, count] of CAPS) {
    for (const side of [1, -1]) around(count, (k, n) => lines.push(cap * DEG, ((k + 0.5) / n) * 2 * Math.PI, 2, side));
  }

  const strip = new THREE.PlaneGeometry(1, 1, small ? 96 : 128, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = strip.index;
  geometry.setAttribute('position', strip.attributes.position);
  geometry.setAttribute('uv', strip.attributes.uv);
  geometry.setAttribute('aLine', new THREE.InstancedBufferAttribute(new Float32Array(lines), 4));
  geometry.instanceCount = lines.length / 4;
  const uniforms = {
    ...shape,
    uViewport: { value: new THREE.Vector2(1, 1) },
    uAlpha: { value: 0.588 },
    uWidth: { value: 1 },       // CSS pixels, at half brightness
    uGain: { value: 0 },
    uCalm: { value: 0 },        // 1 = no wind at all, an undisturbed dipole
    uPulse: { value: -100 },    // distance from Earth of the pulse that follows an impact
    uDistance: { value: 40 },   // of the camera
  };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  }));
  mesh.frustumCulled = false; // the shader places it
  mesh.renderOrder = 4;
  mesh.onBeforeRender = (renderer, scene, camera) => {
    renderer.getSize(uniforms.uViewport.value);
    uniforms.uDistance.value = camera.position.length();
  };
  sim.scene.add(mesh);
  return { mesh, uniforms, count: geometry.instanceCount };
}
