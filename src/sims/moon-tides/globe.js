/**
 * Earth under the tide: the globe with its air, the ocean around it (water.js), and the drawn helpers – the
 * undisturbed sea level as a dashed circle and the tide staff. Lengths are Earth radii; the height of the
 * bulges is exaggerated by `factor`, true to scale they are flatter than any screen could show.
 */
import * as THREE from 'three';
import { AIR_SCALE_HEIGHT, EARTH_GLSL, EARTH_VERTEX, airUniforms, createAir, followEye, loadEarthMaps } from '../../lib/earth.js';
import { createTrail } from '../../lib/lines.js';
import { markGuide } from '../../lib/pipeline.js';
import { mixLog } from '../../lib/scale.js';
import { createWater } from './water.js';

const AIR_STRETCH = 1.5; // the readable drawing shows the air a little higher than it is
const DEPTH = 0.012; // Earth radii of water that are left where the tide is lowest
const STAFF_TOP = 0.8; // metres above the undisturbed level – how far the painted staff reaches

const GLOBE_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uCover;     // clouds on the ground; they rise with the water, see water.js
  uniform vec3 uSunDir;
  uniform vec3 uSunlight;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying vec3 vToEye;
  ${EARTH_GLSL}
  void main() {
    vec3 texel = texture2D(uMap, vUv).rgb;
    vec3 color = uLoaded
      ? lightEarth(texel, normalize(vNormalW), uSunDir, normalize(vToEye), uSunlight, earthWater(texel), uCover, 1.)
      : vec3(0.);
    gl_FragColor = vec4(color, 1.);
  }
`;

// The gauge is a tide staff as it stands in a harbour: red and white, one band per 10 cm of real
// height. It stands on the ground, and the water climbs it.
const STAFF_VERTEX = /* glsl */ `
  varying float vHeight;
  varying vec3 vNormalV;
  void main() {
    vHeight = position.y;
    vNormalV = normalize(normalMatrix * vec3(normal.x, 0., normal.z));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;
const STAFF_FRAGMENT = /* glsl */ `
  uniform vec2 uRange;      // metres at the lower and at the upper end
  uniform float uOpacity;
  varying float vHeight;
  varying vec3 vNormalV;
  void main() {
    float x = mix(uRange.x, uRange.y, vHeight) / .2;
    float w = max(fwidth(x), 1e-4);
    float red = clamp((abs(fract(x) - .5) - .25) / w + .5, 0., 1.);
    red = mix(red, .5, smoothstep(.4, 1., w));
    vec3 color = mix(vec3(.92, .93, .95), vec3(.86, .055, .07), red);
    gl_FragColor = vec4(color * (.35 + .55 * max(0., normalize(vNormalV).z)), uOpacity);
  }
`;

/** Circle of radius 1 in the xz plane, counter-clockwise seen from +y, starting at +x. */
export function circle(segments = 256) {
  const points = new Float32Array(segments * 3);
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * 2 * Math.PI;
    points[i * 3] = Math.cos(a);
    points[i * 3 + 2] = -Math.sin(a);
  }
  return points;
}

/**
 * @param sim    from createScene()
 * @param opts   sunDir  { value: Vector3 }, shared world direction to the Sun
 *               sunlight  THREE.Color
 */
export function createGlobe(sim, { sunDir, sunlight }) {
  const root = new THREE.Group();
  root.name = 'earth';
  const tilt = new THREE.Group(); // turns +y into the direction of the axis
  root.add(tilt);

  const airLight = airUniforms({ stretch: AIR_STRETCH });
  const uniforms = { ...airLight, uTime: { value: 0 }, uCover: { value: 1 }, uSunDir: sunDir, uSunlight: { value: sunlight } };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader: EARTH_VERTEX, fragmentShader: GLOBE_FRAGMENT });
  loadEarthMaps(sim, material);
  const globe = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 128), material);
  followEye(globe);
  tilt.add(globe);

  const air = createAir(airLight, { sunDir, sunlight });
  air.renderOrder = 2;
  const water = createWater({ sunDir, sunlight, globe, airLight });
  root.add(air, water);
  sim.scene.add(root);

  // the silhouette of the undisturbed sphere: a dashed circle that always faces the camera
  const outline = createTrail(circle(180), { color: 0xcfe0ff, width: 1.3, closed: true, dash: { count: 84, duty: 0.6 } });
  outline.renderOrder = 5;
  markGuide(outline);
  sim.scene.add(outline);

  // how far the water at the pole has sunk below it
  const drop = createTrail([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1, 0)], { color: 0xcfe0ff, width: 1.3 });
  drop.renderOrder = 5;
  markGuide(drop);
  sim.scene.add(drop);

  const staffUniforms = { uRange: { value: new THREE.Vector2(0, STAFF_TOP) }, uOpacity: { value: 1 } };
  const staff = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12, 1).translate(0, 0.5, 0), new THREE.ShaderMaterial({
    uniforms: staffUniforms, vertexShader: STAFF_VERTEX, fragmentShader: STAFF_FRAGMENT, transparent: true,
  }));
  staff.renderOrder = 3;
  markGuide(staff);
  sim.scene.add(staff);

  const shape = new THREE.Matrix4();
  const elements = new Float64Array(9);
  const gaugeDir = new THREE.Vector3(1, 0, 0);
  const gauge = new THREE.Vector3(1, 0, 0); // where the staff leaves the water
  const up = new THREE.Vector3(0, 1, 0);
  const toEye = new THREE.Vector3();
  let staffLength = 0;
  let amount = 0; // ΣA
  let bed = 0; // DEPTH, as far as it is drawn
  let readable = 1; // 1 in the readable drawing of the tides, 0 true to scale and in the axis view
  let guides = { level: 1, staff: 1 };

  function stretchBy(size, dir) {
    const v = [dir.x, dir.y, dir.z];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) elements[i * 3 + j] += 1.5 * size * v[i] * v[j];
    }
  }

  return {
    group: root,
    globe,
    tilt,
    uniforms,
    /** Radius of the undisturbed sea in the drawing. */
    get level() {
      return 1 + bed + amount / 2;
    },
    /** World position of the gauge at the water line, live. */
    gauge,
    /** Largest radius of the drawn Earth, crest of the water included. */
    get reach() {
      return 1 + bed + 1.5 * amount;
    },
    /** S of water.js: turns the unit sphere into the surface of the ocean. */
    get matrix() {
      return shape;
    },

    /**
     * @param {{ moonDir: THREE.Vector3, moonHeight: number, sunHeight: number, factor: number, k: number, shown: number }} tide
     *   heights in metres, factor = scene units per metre of drawn height, k = 0 readable … 1 true to scale,
     *   shown = 0 … 1 while the ocean comes and goes with the story
     */
    setTide({ moonDir, moonHeight, sunHeight, factor, k, shown }) {
      readable = (1 - k) * shown;
      bed = DEPTH * readable;
      amount = (moonHeight + sunHeight) * factor;
      elements.fill(0);
      elements[0] = elements[4] = elements[8] = 1 + bed;
      stretchBy(moonHeight * factor, moonDir);
      stretchBy(sunHeight * factor, sunDir.value);
      const e = elements;
      shape.set(e[0], e[1], e[2], 0, e[3], e[4], e[5], 0, e[6], e[7], e[8], 0, 0, 0, 0, 1);
      water.shape(shape);
      water.visible = readable > 0.002;
      water.uniforms.uOpacity.value = THREE.MathUtils.smoothstep(readable, 0, 0.2);
      uniforms.uCover.value = 1 - water.uniforms.uOpacity.value;
      airLight.uAirHeight.value = AIR_SCALE_HEIGHT * mixLog(AIR_STRETCH, 1, k);
      air.fit(1);
    },

    /** Where on the equator the gauge stands (angle in the inertial frame) and how high the water is there. */
    setGauge(angle, level, factor) {
      gaugeDir.set(Math.cos(angle), 0, -Math.sin(angle));
      // straight above its foot: the water stands 1 / |S⁻¹u| high in the direction u
      gauge.copy(gaugeDir).divideScalar(toEye.copy(gaugeDir).applyMatrix3(water.uniforms.uUnshape.value).length());
      staff.quaternion.setFromUnitVectors(up, gaugeDir);
      staff.position.copy(gaugeDir);
      const mean = this.level - 1; // height of the undisturbed level over the ground
      const top = Math.max(mean + Math.max(STAFF_TOP, level + 0.25) * factor, gauge.length() - 1 + 0.05);
      staffLength = top;
      staffUniforms.uRange.value.set(-mean / factor, (top - mean) / factor);
    },

    /** How much of the undisturbed sea level, and of the gauge, is drawn: 0 … 1. */
    setGuides(next) {
      guides = next;
    },
    get guidesShown() {
      return guides.level > 0.5;
    },
    get gaugeShown() {
      return guides.staff > 0.5;
    },

    /** Follows the camera; called before every drawn frame. `focal` = CSS pixels per unit at distance 1. */
    face(camera, focal) {
      const d = camera.position.length();
      const { level } = this;
      outline.opacity = d > 1.05 * level ? 0.6 * readable * Math.min(1, amount / 0.03) * guides.level : 0;
      drop.opacity = outline.opacity;
      drop.position.y = 1 + bed;
      drop.scale.setScalar(Math.max(1e-4, amount / 2));
      if (outline.visible) {
        // The circle in which a cone from the eye touches the sphere of the undisturbed sea, moved up that
        // cone until it is in front of the planet: Earth never cuts it, the Moon still can.
        const plane = d - (level * level) / d;
        const q = Math.max(0.05, Math.min(1, (d - 1.04 * (1 + bed + 1.5 * amount)) / plane));
        outline.position.copy(camera.position).multiplyScalar(1 - (plane * q) / d);
        outline.scale.setScalar(level * Math.sqrt(1 - (level * level) / (d * d)) * q);
        outline.quaternion.setFromUnitVectors(up, toEye.copy(camera.position).divideScalar(d));
      }

      staffUniforms.uOpacity.value = readable * guides.staff;
      staff.visible = staffUniforms.uOpacity.value > 0.02;
      if (staff.visible) {
        // a slim pole in the close-up, never thinner than a readable stroke from afar
        const thick = Math.max(0.006, (1.9 * camera.position.distanceTo(gauge)) / focal);
        staff.scale.set(thick, staffLength, thick);
      }
    },
  };
}
