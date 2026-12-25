/**
 * Everything drawn in the plane of the orbit: the habitable zone as a band of light, the orbit with
 * its fading trail, and the distance grid.
 *
 * The plane is one quad whose picture is worked out per pixel, so its edges are exact at every zoom
 * and need no geometry. All lengths are taken relative to the planet: near it – where a true-to-scale
 * globe is a millionth of the plane – 32-bit numbers still have digits to spare.
 */
import * as THREE from 'three';
import { GUIDE_LAYER } from '../../lib/pipeline.js';

const PLANE_VERTEX = /* glsl */ `
  varying vec3 vRay;
  uniform vec3 uCorner;   // camera, relative to the planet
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.);
    vRay = (vec4(view.xyz, 0.) * viewMatrix).xyz;   // from the camera to this corner, world axes
    gl_Position = projectionMatrix * view;
  }
`;

const PLANE_FRAGMENT = /* glsl */ `
  uniform vec3 uCorner;       // camera, relative to the planet
  uniform vec2 uOut;          // unit vector star → planet, in the plane (x, z)
  uniform float uOrbit;       // distance of the planet from the star
  uniform vec2 uZone;         // inner and outer edge
  uniform vec2 uToday;        // the same for today's Sun, 0 = not shown
  uniform float uBand;        // strength of the band
  uniform float uGrid;        // strength of the grid
  uniform float uUnit;        // scene units per astronomical unit
  uniform vec2 uBodies;       // drawn radii of star and planet
  uniform float uPixels;      // drawn pixels per CSS pixel
  varying vec3 vRay;

  float hash(float x) { return fract(sin(x * 127.1) * 43758.5453); }
  float grain(float x) { float i = floor(x), f = fract(x); return mix(hash(i), hash(i + 1.), f * f * (3. - 2. * f)); }
  // a line that is width CSS pixels wide wherever it runs; d = distance, per = distance per drawn pixel
  float line(float d, float per, float width) {
    float w = width * uPixels;
    return clamp(.5 + .5 * w - abs(d) / per, 0., 1.) * min(1., w);
  }

  void main() {
    vec3 ray = normalize(vRay);
    if (abs(ray.y) < 1e-7) discard;
    float t = -uCorner.y / ray.y;
    if (t <= 0.) discard;
    vec2 q = uCorner.xz + ray.xz * t;                  // the point in the plane, seen from the planet
    float along = dot(q, uOut);
    float r = length(q + uOut * uOrbit);               // distance from the star …
    float off = (2. * along * uOrbit + dot(q, q)) / (r + uOrbit); // … and from the orbit, without cancellation
    vec2 slope = vec2(dFdx(r), dFdy(r));
    float per = max(length(slope), 1e-7);
    float graze = abs(ray.y);

    // nothing of this may cut through a body or sit on the lens
    float near = length(q);
    float clear = smoothstep(1.25, 3.2, near / uBodies.y) * smoothstep(1.15, 2.6, r / uBodies.x)
                * smoothstep(0., 1., t / (uBodies.y * 2.5));

    vec3 light = vec3(0.);
    float cover = 0.;

    if (uBand > 0.) {
      float width = uZone.y - uZone.x;
      float x = (r - uZone.x) / width;                 // 0 at the warm edge … 1 at the cold one
      float inner = (r - uZone.x) / per, outer = (uZone.y - r) / per;
      float inside = clamp(min(inner, outer) + .5, 0., 1.);
      // light gathers towards both edges and thins out in between, over fine rings like a disc of dust
      float body = .36 + .72 * (exp(-7.5 * max(x, 0.)) + .8 * exp(-7.5 * max(1. - x, 0.)));
      float fine = min(1., .22 / (per / width * 90.));  // the rings fade before they get too narrow to draw
      float rings = 1. + fine * (.55 * (grain(x * 46.) - .5) + .35 * (grain(x * 131. + 7.) - .5));
      vec3 warm = vec3(.42, .92, .26), mild = vec3(.05, .80, .33), cold = vec3(.04, .62, .72);
      vec3 tint = x < .5 ? mix(warm, mild, smoothstep(0., .34, x)) : mix(mild, cold, smoothstep(.55, 1., x));
      // a thin veil seen from the side is brighter – up to a point, or it would become a wall
      float depth = min(1. / max(graze, .16), 3.2);
      // the planet's shadow falls outwards through the band
      float across = length(q - uOut * along);
      float shadow = along > 0. ? smoothstep(uBodies.y * .75, uBodies.y * 1.25, across) : 1.;
      shadow = mix(1., shadow, exp(-max(along, 0.) / (uBodies.y * 26.)) * .8);
      float veil = .062 * body * rings * depth * inside * shadow;
      // the glow spills a little over the edges
      float spill = exp(-abs(min(r - uZone.x, uZone.y - r)) / (width * .045)) * (1. - inside) * .030 * depth;
      float edges = line(r - uZone.x, per, 1.5) + line(r - uZone.y, per, 1.5);
      float seen = smoothstep(.004, .05, graze) * clear;
      light += (tint * (veil + spill) + mix(vec3(.62, 1., .55), vec3(.45, .95, 1.), step(.5, x)) * edges * .62) * uBand * seen;
      cover = max(cover, inside * .12 * uBand * seen);
    }
    if (uToday.y > 0.) {
      float angle = atan(q.y + uOut.y * uOrbit, q.x + uOut.x * uOrbit);
      float dash = smoothstep(.40, .46, abs(fract(angle * 28.) - .5) * 2. );
      light += vec3(.62, 1., .74) * (line(r - uToday.x, per, 1.25) + line(r - uToday.y, per, 1.25)) * dash * .32 * clear;
    }
    if (uGrid > 0.) {
      float au = r / uUnit, unit = per / uUnit;
      float major = au - floor(au + .5), half_ = au * 2. - floor(au * 2. + .5), tenth = au * 10. - floor(au * 10. + .5);
      float limit = smoothstep(5.02, 4.99, au);
      float rings = .16 * line(major, unit, 1.2) * step(.5, au) + .055 * line(half_ * .5, unit, 1.)
                  + .040 * line(tenth * .1, unit, 1.) * step(au, 1.02) * smoothstep(.10, .03, unit * 10. / max(uPixels, .5) * .5);
      float angle = atan(q.y + uOut.y * uOrbit, q.x + uOut.x * uOrbit) * ${(12 / (2 * Math.PI)).toFixed(6)};
      float spoke = abs(angle - floor(angle + .5)) * r * ${((2 * Math.PI) / 12).toFixed(6)};
      vec2 turn = q + uOut * uOrbit;
      float perAcross = max(length(vec2(dFdx(turn.x) * turn.y - dFdx(turn.y) * turn.x, dFdy(turn.x) * turn.y - dFdy(turn.y) * turn.x)) / max(r, 1e-6), 1e-7);
      rings += .045 * line(spoke, perAcross, 1.) * smoothstep(.1, .5, au);
      light += vec3(.62, .74, 1.) * rings * limit * smoothstep(.01, .08, graze) * clear * uGrid;
    }
    if (light.g + light.b < 1e-5) discard;
    gl_FragColor = vec4(light, 1. - cover);
  }
`;

const ORBIT_VERTEX = /* glsl */ `
  uniform float uOrbit;
  uniform vec2 uOut;
  uniform vec2 uView;       // half the canvas in CSS pixels
  uniform float uNear;
  uniform vec2 uBodies;
  attribute vec2 aArc;      // where this piece begins and ends, as an angle ahead of the planet
  varying float vSide;
  varying float vArc;
  varying float vClear;
  // relative to the planet, exact also a planet radius away from it
  vec3 at(float angle) {
    float s = sin(angle * .5);
    vec2 across = vec2(-uOut.y, uOut.x);   // clockwise seen from +y …
    vec2 p = uOut * (-2. * uOrbit * s * s) - across * (uOrbit * sin(angle)); // … and the planet runs the other way
    return vec3(p.x, 0., p.y);
  }
  void main() {
    vec3 a = (modelViewMatrix * vec4(at(aArc.x), 1.)).xyz;
    vec3 b = (modelViewMatrix * vec4(at(aArc.y), 1.)).xyz;
    // cut the piece off where it passes the lens
    if (a.z > -uNear && b.z > -uNear) { gl_Position = vec4(2., 2., 2., 1.); return; }
    float arcA = aArc.x, arcB = aArc.y;
    if (a.z > -uNear) { float k = (a.z + uNear) / (a.z - b.z); a = mix(a, b, k); arcA = mix(arcA, arcB, k); }
    else if (b.z > -uNear) { float k = (b.z + uNear) / (b.z - a.z); b = mix(b, a, k); arcB = mix(arcB, arcA, k); }
    vec4 ca = projectionMatrix * vec4(a, 1.), cb = projectionMatrix * vec4(b, 1.);
    vec2 along = (cb.xy / cb.w - ca.xy / ca.w) * uView;
    float len = length(along);
    along = len > 1e-4 ? along / len : vec2(1., 0.);
    bool end = position.x > .5;
    vec4 clip = end ? cb : ca;
    vec3 place = end ? b : a;
    vArc = end ? arcB : arcA;
    vSide = position.y * 1.75;                         // half a pixel of the ribbon is its soft edge
    clip.xy += vec2(-along.y, along.x) * vSide / uView * clip.w;
    vec3 planet = modelViewMatrix[3].xyz;
    vClear = smoothstep(1.35, 3.4, distance(place, planet) / uBodies.y) * smoothstep(0., 1., -place.z / (uBodies.y * 1.5));
    gl_Position = clip;
  }
`;

const ORBIT_FRAGMENT = /* glsl */ `
  uniform float uStrength;
  uniform float uPixels;
  uniform float uArc;       // how far from the planet the line is drawn, radians
  varying float vSide;
  varying float vArc;
  varying float vClear;
  void main() {
    float body = clamp((.75 - abs(vSide)) * uPixels + .5, 0., 1.);
    // brightest just behind the planet, fading along the way it came
    float behind = vArc <= 0. ? -vArc : 6.2831853 - vArc;
    float trail = .16 + .84 * exp(-behind * 1.05);
    trail *= 1. - smoothstep(uArc * .5, uArc, abs(vArc));
    gl_FragColor = vec4(vec3(.42, .62, 1.) * body * trail * vClear * uStrength, 1.);
  }
`;

const SHELL_VERTEX = /* glsl */ `
  varying vec3 vRay;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.);
    vRay = (vec4(view.xyz, 0.) * viewMatrix).xyz;
    gl_Position = projectionMatrix * view;
  }
`;
// The zone as the volume it really is: light grows with the way the eye looks through the shell.
const SHELL_FRAGMENT = /* glsl */ `
  uniform vec3 uEye;      // camera, star at the origin
  uniform vec2 uZone;
  uniform float uStrength;
  varying vec3 vRay;
  float chord(float r2, float b, float d2) {      // length of the ray inside a sphere, in front of the camera
    float h = r2 - d2;
    if (h <= 0.) return 0.;
    h = sqrt(h);
    return max(0., -b + h) - max(0., -b - h);
  }
  void main() {
    vec3 rd = normalize(vRay);
    float b = dot(uEye, rd);
    float d2 = max(0., dot(uEye, uEye) - b * b);
    float way = chord(uZone.y * uZone.y, b, d2) - chord(uZone.x * uZone.x, b, d2);
    float x = way / (uZone.y - uZone.x);
    float r = sqrt(d2);
    float rim = exp(-abs(r - uZone.y) / (uZone.y * .012)) + .7 * exp(-abs(r - uZone.x) / (uZone.x * .012));
    vec3 tint = mix(vec3(.10, .86, .34), vec3(.05, .62, .70), smoothstep(uZone.x, uZone.y, r));
    gl_FragColor = vec4(tint * (.020 * (1. - exp(-.55 * x)) * 1.7 + .030 * rim) * uStrength, 1.);
  }
`;

const ORBIT_PIECES = 420;

/** @param {{ unit: number }} opts  scene units per AU */
export function createOrbitPlane(sim, { unit }) {
  const group = new THREE.Group();
  group.name = 'orbit plane';
  const additive = {
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  };
  const shared = {
    uOut: { value: new THREE.Vector2(1, 0) },
    uOrbit: { value: unit },
    uBodies: { value: new THREE.Vector2(1, 1) },
    uZone: { value: new THREE.Vector2(1, 2) },
    uPixels: sim.pixels,
  };

  const reach = 9 * unit; // the widest zone, that of a ten-fold Sun, ends at 5.2 AU
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * reach, 2 * reach).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
    uniforms: {
      ...shared, uCorner: { value: new THREE.Vector3() }, uToday: { value: new THREE.Vector2() },
      uBand: { value: 0 }, uGrid: { value: 0 }, uUnit: { value: unit },
    },
    vertexShader: PLANE_VERTEX, fragmentShader: PLANE_FRAGMENT, ...additive,
    blendDst: THREE.SrcAlphaFactor, // the band dims the sky behind it a little, or it would look like a hole in space
  }));
  plane.renderOrder = -2;
  const corner = new THREE.Vector3();
  plane.onBeforeRender = (_renderer, _scene, camera) => {
    plane.material.uniforms.uCorner.value.setFromMatrixPosition(camera.matrixWorld).sub(corner.setFromMatrixPosition(orbit.matrixWorld));
    u.uGrid.value = camera.layers.isEnabled(GUIDE_LAYER) ? gridLevel : 0;
  };

  const pieces = new THREE.InstancedBufferGeometry();
  pieces.setIndex([0, 1, 2, 2, 1, 3]);
  pieces.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0], 3));
  // the pieces get shorter and shorter towards the planet, so the curve stays round at any zoom
  const joints = [];
  for (let i = 0; i <= ORBIT_PIECES; i++) {
    const u = (i / ORBIT_PIECES) * 2 - 1;
    joints.push(Math.sign(u) * Math.PI * (0.55 * Math.abs(u) ** 9 + 0.45 * Math.abs(u) ** 2.2));
  }
  const arcs = new Float32Array(ORBIT_PIECES * 2);
  for (let i = 0; i < ORBIT_PIECES; i++) arcs.set([joints[i], joints[i + 1]], i * 2);
  pieces.setAttribute('aArc', new THREE.InstancedBufferAttribute(arcs, 2));
  const view = new THREE.Vector2();
  const orbit = new THREE.Mesh(pieces, new THREE.ShaderMaterial({
    uniforms: { ...shared, uView: { value: view }, uNear: { value: 0.01 }, uStrength: { value: 0.55 }, uArc: { value: 7 } },
    vertexShader: ORBIT_VERTEX, fragmentShader: ORBIT_FRAGMENT, ...additive,
  }));
  orbit.renderOrder = -1;
  orbit.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getSize(view).multiplyScalar(0.5);
    orbit.material.uniforms.uNear.value = camera.near * 1.01;
    orbit.material.uniforms.uStrength.value = camera.layers.isEnabled(GUIDE_LAYER) || u.uBand.value > 0 ? 0.55 : 0;
  };

  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), new THREE.ShaderMaterial({
    uniforms: { ...shared, uEye: { value: new THREE.Vector3() }, uStrength: { value: 1 } },
    vertexShader: SHELL_VERTEX, fragmentShader: SHELL_FRAGMENT, ...additive, side: THREE.BackSide,
  }));
  shell.renderOrder = -3;
  shell.onBeforeRender = (_renderer, _scene, camera) => shell.material.uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld);

  for (const mesh of [plane, orbit, shell]) {
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    group.add(mesh);
  }
  // Cinema view switches the guide layer off. The band *is* the picture and stays, with the orbit in it; the
  // grid shares its shader, so both read the layer in onBeforeRender instead of being put on it.
  const u = plane.material.uniforms;
  let gridLevel = 0;

  return {
    group,
    /** Everything the picture depends on. Radii in scene units; `today` null or { inner, outer }; `arc` = part of the orbit shown, radians to either side. */
    set({ planet, starRadius, planetRadius, zone, today, band, shell: volume, grid, arc }) {
      const distance = Math.hypot(planet.x, planet.z);
      shared.uOrbit.value = distance;
      shared.uOut.value.set(planet.x / distance, planet.z / distance);
      shared.uBodies.value.set(starRadius, planetRadius);
      shared.uZone.value.set(zone.inner * unit, zone.outer * unit);
      u.uToday.value.set(today ? today.inner * unit : 0, today ? today.outer * unit : 0);
      orbit.material.uniforms.uArc.value = arc;
      u.uBand.value = band;
      gridLevel = grid;
      plane.visible = band > 0 || grid > 0 || !!today;
      orbit.position.copy(planet);
      shell.visible = volume > 0;
      shell.material.uniforms.uStrength.value = volume;
      shell.scale.setScalar(zone.outer * unit * 1.03);
    },
  };
}
