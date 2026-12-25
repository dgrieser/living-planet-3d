/**
 * What is drawn over the galaxy by hand: the zones of the galactic habitable zone, the Sun's marker and
 * orbit, and – true to scale – circles around the Sun that tell how small our own world is in here.
 */
import * as THREE from 'three';
import { createTrail } from '../../lib/lines.js';
import { markGuide, markLabel } from '../../lib/pipeline.js';
import { TAU } from './model.js';

/** Screen colour as numbers: the zones are drawn after the film curve, in the colours of the legend. */
const screenColor = (hex) => new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);

const ZONE_VERTEX = /* glsl */ `
  varying vec3 vPlace;
  void main() {
    vPlace = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }
`;

// All three zones in one disc: a breath of colour, denser towards the edges that define them, and the
// edges themselves as lines of constant width on the screen.
const ZONE_FRAGMENT = /* glsl */ `
  uniform vec3 uEdges;        // inner and outer edge of the habitable zone, end of the disc
  uniform vec3 uHabitable, uDanger, uPoor;
  uniform float uRing, uZones, uPixels;
  uniform vec3 uEye;
  varying vec3 vPlace;
  float line(float r, float edge, float width) {
    float px = abs(r - edge) / max(fwidth(r), 1e-5);
    return clamp(.5 * width + .5 - px, 0., 1.);
  }
  void main() {
    float r = length(vPlace.xz);
    float inner = uEdges.x, outer = uEdges.y, end = uEdges.z;
    float soft = fwidth(r);
    float within = smoothstep(inner - soft, inner + soft, r) * (1. - smoothstep(outer - soft, outer + soft, r));
    // habitable: clear in the middle, filled towards both edges
    float ring = within * (.075 + .20 * exp(-(r - inner) / 1.6) + .20 * exp(-(outer - r) / 1.6));
    ring = max(ring, .95 * max(line(r, inner, 1.5 * uPixels), line(r, outer, 1.5 * uPixels)));
    float danger = (1. - smoothstep(inner - soft, inner + soft, r)) * (.13 + .22 * exp(-(inner - r) / 2.2));
    float poor = smoothstep(outer - soft, outer + soft, r) * (.10 + .16 * exp(-(r - outer) / 3.)) * (1. - smoothstep(end - 9., end, r));
    vec4 c = vec4(uHabitable, 1.) * ring * uRing;
    c += (vec4(uDanger, 1.) * danger + vec4(uPoor, 1.) * poor) * uZones * (1. - c.a);
    // a plane seen from its own height would lie across half of the picture
    vec3 ray = vPlace - uEye;
    float slant = abs(ray.y) / length(ray);
    c *= smoothstep(.012, .09, slant);
    // half a step of noise against bands in the faint gradients
    float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
    gl_FragColor = c + (noise - .5) / 255. * step(.004, c.a);
  }
`;

const SUN_VERTEX = /* glsl */ `
  uniform float uPixels, uPlain;
  void main() {
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    gl_PointSize = mix(44., 7., uPlain) * uPixels;
  }
`;
// A star as a lens draws it: a small burnt-out core in a wide, faint wing. True to scale only a point is left.
// The picture is darkened a little around it: in front of the bulge it would be white on white.
const SUN_FRAGMENT = /* glsl */ `
  uniform float uPlain, uLight;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float r2 = dot(p, p);
    if (r2 > 1.) discard;
    float core = 30. * exp(-r2 * 260.), wing = .55 / (1. + r2 * 220.) * (1. - r2);
    float point = 3. * exp(-r2 * 26.);
    vec3 c = mix(core * vec3(1., .93, .78) + wing * vec3(1., .72, .32), point * vec3(1., .95, .85), uPlain);
    float shade = .8 * exp(-r2 * 11.) * (1. - uPlain);
    gl_FragColor = vec4(c, shade) * uLight;
  }
`;

/** Circles around the Sun, in kly. */
export const REACHES = Object.freeze([
  { id: 'stars', radius: 1 }, // most of the stars visible to the naked eye
  { id: 'radio', radius: 0.1 }, // as far as our radio programmes have got
  { id: 'oort', radius: 0.0032 }, // the outer edge of the Oort cloud, ≈ 200 000 au
]);

const circle = (n) => Array.from({ length: n }, (_, i) => new THREE.Vector3(Math.cos((i / n) * TAU), 0, Math.sin((i / n) * TAU)));

export function createOverlays({ cfg, pixels, colors }) {
  const root = new THREE.Group();

  // --- the zones: flat in the galactic plane, they do not turn with the arms ---------------------
  const zoneUniforms = {
    uEdges: { value: new THREE.Vector3() },
    uHabitable: { value: screenColor(colors.habitable) }, uDanger: { value: screenColor(colors.danger) }, uPoor: { value: screenColor(colors.metalPoor) },
    uRing: { value: 0 }, uZones: { value: 0 }, uPixels: { value: 1 }, uEye: { value: new THREE.Vector3() },
  };
  const zones = new THREE.Mesh(
    new THREE.CircleGeometry(cfg.outerOverlayKly * 1.02, 96).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: zoneUniforms, vertexShader: ZONE_VERTEX, fragmentShader: ZONE_FRAGMENT,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }),
  );
  zones.frustumCulled = false;
  zones.renderOrder = 1;
  markLabel(zones);

  // --- the Sun -------------------------------------------------------------------------------------
  const sunUniforms = { uPixels: pixels, uPlain: { value: 0 }, uLight: { value: 1 } };
  const point = new THREE.BufferGeometry();
  point.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
  const sun = new THREE.Points(point, new THREE.ShaderMaterial({
    uniforms: sunUniforms, vertexShader: SUN_VERTEX, fragmentShader: SUN_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  sun.frustumCulled = false;
  sun.renderOrder = 6;

  // its orbit: a unit circle that is stretched to the radius, bright where the Sun is and fading behind it.
  // It starts a little way off, or it would strike through the Sun's label.
  const gap = { position: sun.position, radius: 0 };
  const orbit = createTrail(circle(256), {
    color: colors.sun, intensity: 0.8, width: 1.5, closed: true, fade: 'trail', tail: 0.1, clear: [{ position: gap.position, radius: () => gap.radius }],
  });
  orbit.renderOrder = 4;
  orbit.material.depthTest = false;

  const reaches = REACHES.map(({ id, radius }) => {
    const line = createTrail(circle(128), { color: 0x9fd0ff, intensity: 0.55, width: 1.2, closed: true });
    line.material.depthTest = false;
    line.scale.setScalar(radius);
    line.renderOrder = 5;
    return { id, radius, line, shown: 0 };
  });

  const guides = new THREE.Group();
  guides.add(sun, orbit, ...reaches.map((r) => r.line));
  markGuide(guides);
  root.add(zones, guides);

  return {
    root,
    zones,
    guides,
    reaches,
    setZoneEdges(c) {
      zoneUniforms.uEdges.value.set(c.zone.innerKly, c.zone.outerKly, c.outerOverlayKly);
    },
    /**
     * @param {{ position: THREE.Vector3, azimuth: number, radiusKly: number }} place  of the Sun
     * @param {{ ring: number, zones: number, plain: number, atSun: number }} show  0 … 1 each
     * @param {number} pxPerKly  at the Sun, in CSS pixels
     */
    update(place, show, pxPerKly, camera, ratio) {
      const { position, azimuth, radiusKly } = place;
      zoneUniforms.uRing.value = show.ring;
      zoneUniforms.uZones.value = show.zones;
      zoneUniforms.uPixels.value = ratio;
      zoneUniforms.uEye.value.copy(camera.position);
      zones.visible = show.ring + show.zones > 0.003;

      const away = 1 - show.atSun;
      sun.position.copy(position);
      sunUniforms.uPlain.value = show.plain;
      sunUniforms.uLight.value = away;
      sun.visible = away > 0;
      gap.radius = 36 / pxPerKly;
      orbit.scale.set(radiusKly, 1, radiusKly);
      orbit.head = azimuth / TAU;
      // from the side it would be a ruler laid across the galaxy
      const slant = Math.abs(camera.position.y) / Math.max(1e-6, camera.position.distanceTo(position));
      orbit.opacity = 0.75 * THREE.MathUtils.smoothstep(slant, 0.02, 0.14) * (1 - 0.5 * show.plain) * away;
      for (const reach of reaches) {
        const px = reach.radius * pxPerKly;
        reach.shown = show.plain * away * THREE.MathUtils.smoothstep(px, 12, 24) * (1 - THREE.MathUtils.smoothstep(px, 900, 2200));
        reach.line.position.copy(position);
        reach.line.opacity = reach.shown * 0.8;
      }
    },
    dispose() {
      zones.geometry.dispose();
      zones.material.dispose();
      point.dispose();
      sun.material.dispose();
      orbit.dispose();
      for (const { line } of reaches) line.dispose();
    },
  };
}
