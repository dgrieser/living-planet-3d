/**
 * Drawn helpers of the Solar System: the orbits as trails of light and the habitable zone as a glow on
 * the plane of Earth's orbit. Everything adds light to the HDR scene and belongs on the guide layer.
 */
import * as THREE from 'three';

const SEGMENTS = 640;

const TRAIL_VERTEX = /* glsl */ `
  uniform vec3 uP;        // semi-major axis towards the perihelion …
  uniform vec3 uQ;        // … and the semi-minor axis in the direction of travel
  uniform float uE;       // eccentric anomaly of the planet
  uniform float uPixel;   // size of a CSS pixel at distance 1
  uniform float uWidth;
  uniform vec2 uClear;    // the line fades in between these distances from the planet
  attribute vec2 aPoint;  // place on the line −1 … 1 (0 = the planet), side
  varying float vSide;
  varying float vAngle;
  varying float vFade;
  void main() {
    // The line is worked out relative to the planet, so it runs exactly through it at any scale:
    // the difference of two points on the ellipse is a product, nothing large cancels out.
    float d = 3.14159265 * aPoint.x * aPoint.x * aPoint.x;
    float h = .5 * d;
    vec3 rel = 2. * sin(h) * (uQ * cos(uE + h) - uP * sin(uE + h));
    vec4 view = modelViewMatrix * vec4(rel, 1.);
    vec3 along = mat3(modelViewMatrix) * (uQ * cos(uE + d) - uP * sin(uE + d));
    vec3 side = cross(along, view.xyz);
    float reach = .5 * uWidth + 1.;
    view.xyz += side / max(length(side), 1e-20) * aPoint.y * reach * uPixel * -view.z;
    vSide = aPoint.y * reach;
    vAngle = d;
    vFade = smoothstep(uClear.x, uClear.y, length(rel));
    gl_Position = projectionMatrix * view;
  }
`;
const TRAIL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  uniform float uWidth;
  uniform float uE;
  uniform float uDashes;
  varying float vSide;
  varying float vAngle;
  varying float vFade;
  void main() {
    float cover = 1. - smoothstep(.5 * uWidth - .5, .5 * uWidth + .5, abs(vSide));
    // brightest right behind the planet, fading along the way it came
    float back = fract(-vAngle / 6.2831853);
    float light = mix(.2, 1., pow(1. - back, 2.4));
    if (uDashes > 0.) {
      float x = (uE + vAngle) * uDashes / 6.2831853;
      float soft = fwidth(x);
      light = .75 * mix(smoothstep(-soft, soft, .3 - abs(fract(x) - .5)), .6, smoothstep(.3, .8, soft));
    }
    gl_FragColor = vec4(uColor * cover * light * vFade * uStrength, 1.);
  }
`;

let trailGeometry = null;
function buildTrailGeometry() {
  const points = new Float32Array((SEGMENTS + 1) * 4);
  const index = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    const s = (i / SEGMENTS) * 2 - 1;
    points.set([s, -1, s, 1], i * 4);
    if (i < SEGMENTS) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('aPoint', new THREE.BufferAttribute(points, 2));
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEGMENTS + 1) * 6), 3));
  geometry.setIndex(index);
  return geometry;
}

/** One orbit. `follow()` every frame; `strength` is its linear brightness right behind the planet. */
export function createTrail({ color, width = 1.5, dashes = 0 }) {
  trailGeometry ??= buildTrailGeometry();
  const uniforms = {
    uP: { value: new THREE.Vector3() }, uQ: { value: new THREE.Vector3() }, uE: { value: 0 },
    uPixel: { value: 1e-3 }, uWidth: { value: width }, uClear: { value: new THREE.Vector2() },
    uColor: { value: new THREE.Color(color) }, uStrength: { value: 0.3 }, uDashes: { value: dashes },
  };
  // a line of light: a saturated colour would sink into the black
  uniforms.uColor.value.lerp(new THREE.Color(1, 1, 1), 0.12);
  const mesh = new THREE.Mesh(trailGeometry, new THREE.ShaderMaterial({
    uniforms, vertexShader: TRAIL_VERTEX, fragmentShader: TRAIL_FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  }));
  mesh.name = 'orbit';
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  const normal = new THREE.Vector3();
  return {
    mesh, uniforms,
    /** Half-axes in scene units, eccentric anomaly in radians. */
    setEllipse(p, q, anomaly) {
      uniforms.uP.value.copy(p);
      uniforms.uQ.value.copy(q);
      uniforms.uE.value = anomaly;
    },
    /** 0 … 1: how edge-on the camera sees the orbit (0 = it stands in its plane). */
    tilt(eye) {
      normal.crossVectors(uniforms.uP.value, uniforms.uQ.value).normalize();
      return Math.abs(normal.dot(eye)) / Math.max(1e-9, eye.length());
    },
  };
}

const ZONE_FRAGMENT = /* glsl */ `
  uniform vec2 uEdges;    // inner and outer edge
  uniform float uFade;
  uniform float uPixels;
  uniform vec3 uEye;
  varying vec3 vPlace;
  void main() {
    float r = length(vPlace.xz);
    float x = (r - uEdges.x) / (uEdges.y - uEdges.x);  // 0 at the hot edge, 1 at the cold one
    vec3 hot = vec3(1., .50, .22), mild = vec3(.22, .74, .55), cold = vec3(.26, .55, .95);
    vec3 color = mix(mix(hot, mild, smoothstep(-.05, .24, x)), cold, smoothstep(.45, 1.05, x));
    // A glow without an outline, because the zone has none: water does not freeze or boil away from one
    // kilometre to the next. It swells quickly at the hot side, where the climate tips over, and dies away
    // slowly towards the cold.
    float glow = smoothstep(-.12, .07, x) * (1. - smoothstep(.55, 1.12, x));
    float light = glow * (.012 + .030 * exp(-max(0., x) * 5.)) + .010 * exp(-(x - .9) * (x - .9) * 60.);
    // the two limits themselves are only hinted at, by a hair line
    float px = max(fwidth(r), 1e-9);
    float edge = min(abs(r - uEdges.x), abs(r - uEdges.y)) / px;
    light += .028 * (1. - smoothstep(.2 * uPixels, .2 * uPixels + 1.2, edge));
    float grazing = abs(normalize(uEye - vPlace).y);
    gl_FragColor = vec4(color * light * smoothstep(.02, .2, grazing) * uFade, 1.);
  }
`;

/** The conservative habitable zone: amber where water starts to boil away, blue where it freezes. */
export function createZone({ inner, outer, pixels }) {
  const margin = (outer - inner) * 0.13; // the glow reaches a little beyond both limits
  const uniforms = {
    uEdges: { value: new THREE.Vector2(inner, outer) }, uFade: { value: 1 }, uPixels: pixels, uEye: { value: new THREE.Vector3() },
  };
  const mesh = new THREE.Mesh(
    new THREE.RingGeometry(inner - margin, outer + margin, 256, 1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vPlace;
        void main() {
          vPlace = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: ZONE_FRAGMENT,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    }),
  );
  mesh.name = 'habitable zone';
  mesh.renderOrder = -2;
  mesh.raycast = () => {};
  mesh.onBeforeRender = (renderer, scene, camera) => uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld);
  return { mesh, uniforms };
}

export function disposeOrbits() {
  trailGeometry?.dispose();
  trailGeometry = null;
}
