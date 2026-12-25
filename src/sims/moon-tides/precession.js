/**
 * The drawn part of the axis view: Earth's axis as a hand, the sky as its dial.
 *
 * Frame: +y is the north pole of the ecliptic. The axis points at (sin ε cos φ, cos ε, sin ε sin φ); φ = 0 is
 * today, when it points at Polaris, and φ grows by 360° in 25,772 years. With ecliptic longitude λ = 90° − φ
 * that is the real, westward precession, so the pole passes the real stars at the real dates.
 */
import * as THREE from 'three';
import { createTrail } from '../../lib/lines.js';
import { markGuide } from '../../lib/pipeline.js';
import { circle } from './globe.js';

export const AXIS_LENGTH = 2.1; // Earth radii from the centre to the tip
const SKY = 900; // scene units – "infinitely" far, but in front of the far plane
const TRACE = 420; // points of the path the tip leaves behind
const TRACE_STEP = 0.0065; // radians of the sky between two of them: one turn of the axis fills the path
const DEG = Math.PI / 180;

/** Stars the pole passes, J2000 (degrees). The year follows from the angle, see yearOf(). */
export const POLE_STARS = Object.freeze([
  { id: 'thuban', name: 'Thuban', ra: 211.097, dec: 64.376, anchor: ['bottom', 'bottomRight', 'right'] },
  { id: 'polaris', name: 'Polaris', ra: 37.955, dec: 89.264 },
  { id: 'errai', name: 'Errai', ra: 354.837, dec: 77.632 },
  { id: 'alderamin', name: 'Alderamin', ra: 319.645, dec: 62.586 },
  { id: 'deneb', name: 'Deneb', ra: 310.358, dec: 45.28 },
  { id: 'vega', name: 'Vega', ra: 279.235, dec: 38.784, anchor: ['left', 'top', 'bottom'] },
]);

/** The calendar year in which the axis points nearest to a direction of the sky. */
export function yearOf(direction, periodYr) {
  return 2000 + (Math.atan2(direction.z, direction.x) / (2 * Math.PI)) * periodYr;
}

export function axisDirection(tiltDeg, angle, target) {
  const tilt = tiltDeg * DEG;
  return target.set(Math.sin(tilt) * Math.cos(angle), Math.cos(tilt), Math.sin(tilt) * Math.sin(angle));
}

const CONE_VERTEX = /* glsl */ `
  varying float vHeight;
  varying vec3 vNormalV;
  varying vec3 vView;
  varying vec3 vAxis;
  void main() {
    vHeight = position.y;
    vAxis = normalMatrix * vec3(0., 1., 0.);
    vNormalV = normalMatrix * normal;
    vec4 p = modelViewMatrix * vec4(position, 1.);
    vView = p.xyz;
    gl_Position = projectionMatrix * p;
  }
`;
// A veil of light: densest where the eye looks along the surface, nothing at Earth, brightest at the rim.
const CONE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vAxis;
  varying float vHeight;
  varying vec3 vNormalV;
  varying vec3 vView;
  void main() {
    // looked into from above it would lie over the whole planet like milk: only its edge is left then
    float across = 1. - smoothstep(.6, .95, abs(dot(normalize(vView), normalize(vAxis))));
    float grazing = 1. - abs(dot(normalize(vNormalV), normalize(vView)));
    float rise = smoothstep(.42, 1., vHeight);
    gl_FragColor = vec4(uColor * (.035 + .20 * grazing * grazing) * across * rise * uOpacity, 1.);
  }
`;

const PLANE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  varying vec3 vPlace;
  void main() {
    // light laid over Earth's disc would brighten its night side: gone where the line of sight meets the globe
    vec3 ray = normalize(vPlace - cameraPosition);
    float miss = length(cameraPosition - dot(cameraPosition, ray) * ray);
    float edge = max(fwidth(miss), 1e-4);
    float veil = smoothstep(1. - edge, 1. + edge, miss) * (1. - smoothstep(1.5, 9., length(vPlace)));
    gl_FragColor = vec4(uColor * veil, 1.);
  }
`;

export function createPrecession(sim, { colors }) {
  const group = new THREE.Group();
  group.name = 'precession';
  sim.scene.add(group);
  const axis = new THREE.Vector3(0, 1, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const point = new THREE.Vector3();

  const glow = (options) => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, ...options,
  });

  // --- the ecliptic: a faint sheet of light that keeps clear of Earth, and its normal ---------------
  const plane = new THREE.Mesh(new THREE.RingGeometry(1, 9, 128, 1).rotateX(-Math.PI / 2), glow({
    uniforms: { uColor: { value: new THREE.Color(0.0042, 0.0085, 0.019) } },
    vertexShader: 'varying vec3 vPlace; void main() { vPlace = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: PLANE_FRAGMENT,
  }));
  plane.renderOrder = -3;
  const normal = createTrail([new THREE.Vector3(0, -2.5, 0), new THREE.Vector3(0, 2.5, 0)], {
    color: colors.ecliptic, intensity: 0.7, width: 1.2, opacity: 0.6, dash: { count: 44, duty: 0.5 },
  });

  // --- Earth's axis: a bright rod near the planet and a ray that runs on to the sky --------------------
  const rod = new THREE.Group();
  const tip = createTrail([new THREE.Vector3(0, -AXIS_LENGTH, 0), new THREE.Vector3(0, AXIS_LENGTH, 0)], {
    color: colors.axis, width: 2.2, opacity: 0.95, fade: [0.12, 0.02],
  });
  const ray = createTrail([new THREE.Vector3(0, AXIS_LENGTH, 0), new THREE.Vector3(0, SKY, 0)], {
    color: colors.trace, width: 1.2, opacity: 0.4,
  });
  rod.add(tip, ray);

  // --- the cone and the path of the tip -------------------------------------------------------------------
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(1, 0, 1, 128, 1, true).translate(0, 0.5, 0), glow({
    uniforms: { uColor: { value: new THREE.Color(colors.trace) }, uOpacity: { value: 1 } }, vertexShader: CONE_VERTEX, fragmentShader: CONE_FRAGMENT,
  }));
  cone.renderOrder = 3;
  const round = circle(192);
  const rims = [0, 1].map(() => {
    const rim = createTrail(round, { color: colors.trace, width: 1, opacity: 0.3, closed: true });
    group.add(rim);
    return rim;
  });
  const history = new Float32Array(TRACE * 3);
  let filled = 0;
  const trace = createTrail(history.slice(), { color: colors.trace, width: 2.4, opacity: 0.95, fade: 'trail', tail: 0, head: 1 });
  trace.renderOrder = 6;
  trace.frustumCulled = false;

  // --- the dial: the circle of the pole among the stars ----------------------------------------------------
  const heaven = new THREE.Group(); // follows the camera, so it is infinitely far away
  const dial = createTrail(round, { color: colors.trace, width: 1.3, opacity: 0.5, closed: true, dash: { count: 180, duty: 0.55 } });
  const path = createTrail(history.slice(), { color: colors.trace, width: 2.4, opacity: 0.95, fade: 'trail', tail: 0, head: 1 });
  path.frustumCulled = false;
  heaven.add(dial, path);
  group.add(plane, normal, rod, cone, trace, heaven);
  markGuide(group);

  trace.scale.setScalar(AXIS_LENGTH);
  path.scale.setScalar(SKY);

  // everything fades together while the picture changes from the tides to the axis
  const strength = new Map([tip, ray, normal, trace, path, dial].map((mesh) => [mesh, mesh.opacity]));
  const planeLight = plane.material.uniforms.uColor.value.clone();

  const lineUp = new Float32Array(TRACE * 3);
  /** Draws the recorded path; the points not reached yet lie on the oldest one. */
  function drawTrace() {
    for (let i = 0; i < TRACE; i++) {
      const from = Math.max(i, TRACE - filled) * 3;
      lineUp[i * 3] = history[from];
      lineUp[i * 3 + 1] = history[from + 1];
      lineUp[i * 3 + 2] = history[from + 2];
    }
    trace.setPoints(lineUp);
    path.setPoints(lineUp);
  }

  return {
    group,
    /** Unit vector along the axis, live. */
    axis,
    /** The rod: its +y is the axis. */
    rod,
    /** Place of a star for a label: infinitely far in this direction. */
    skyAt: (direction) => (target) => target.copy(sim.camera.position).addScaledVector(direction, SKY),

    /**
     * @param {{ tiltDeg: number, angle: number, present: number, stable: [number, number], shown: number }} now
     *   present = 1 with the Moon … 0 without, stable = the band the tilt stays in with it (degrees),
     *   shown = 0 … 1 while this view comes and goes
     */
    update({ tiltDeg, angle, present, stable, shown }) {
      axisDirection(tiltDeg, angle, axis);
      group.visible = shown > 0.002;
      if (!group.visible) return;
      for (const [mesh, opacity] of strength) mesh.material.uniforms.uOpacity.value = opacity * shown;
      plane.material.uniforms.uColor.value.copy(planeLight).multiplyScalar(shown);
      rod.quaternion.setFromUnitVectors(up, axis);
      const tilt = tiltDeg * DEG;
      cone.scale.set(Math.max(1e-3, Math.sin(tilt)) * AXIS_LENGTH, Math.cos(tilt) * AXIS_LENGTH, Math.max(1e-3, Math.sin(tilt)) * AXIS_LENGTH);
      cone.material.uniforms.uOpacity.value = present * shown;
      cone.visible = cone.userData.wanted && present > 0.01;
      rims.forEach((rim, i) => {
        rim.position.y = Math.cos(stable[i] * DEG) * AXIS_LENGTH;
        rim.scale.setScalar(Math.sin(stable[i] * DEG) * AXIS_LENGTH);
        rim.opacity = cone.userData.wanted ? 0.3 * present * shown : 0;
      });
      const middle = ((stable[0] + stable[1]) / 2) * DEG;
      dial.position.y = Math.cos(middle) * SKY;
      dial.scale.setScalar(Math.sin(middle) * SKY);
    },

    /** Let the bright end of the path follow the tip; a new point is kept every degree of its way. */
    record() {
      const end = (TRACE - 1) * 3;
      if (!filled || point.fromArray(history, end - 3).angleTo(axis) > TRACE_STEP) {
        history.copyWithin(0, 3);
        filled = Math.min(TRACE, filled + 1);
      }
      axis.toArray(history, end);
      if (filled > 1) drawTrace();
    },
    clearTrace(color) {
      filled = 0;
      trace.color = path.color = color;
    },

    setGuides({ trace: showTrace, cone: showCone, plane: showPlane }) {
      trace.visible = path.visible = showTrace && filled > 1;
      cone.userData.wanted = showCone;
      plane.visible = normal.visible = showPlane;
    },

    get planeShown() {
      return plane.visible;
    },

    /** Before every drawn frame. */
    face(camera) {
      heaven.position.copy(camera.position);
    },
  };
}
