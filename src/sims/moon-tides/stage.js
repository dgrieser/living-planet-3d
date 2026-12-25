/**
 * What is seen in the Moon & tides simulation: the sky with the Sun, Earth under the tide, the Moon, and the
 * lines and labels between them. The state comes from outside once per frame; nothing here knows the panel.
 *
 * Scene unit: Earth's radius. Two stories share one set of bodies, `story` glides between them:
 *   0  tides   +y is the north celestial pole; Moon and Sun stand in the plane of the equator (see physics.js)
 *   1  axis    +y is the north pole of the ecliptic, Earth's axis leans away from it
 */
import * as THREE from 'three';
import { isCompact } from '../../lib/device.js';
import { formatNumber, t } from '../../lib/i18n.js';
import { createLabels } from '../../lib/labels.js';
import { createTrail } from '../../lib/lines.js';
import { createMoon } from '../../lib/moon.js';
import { markGuide } from '../../lib/pipeline.js';
import { mixLog } from '../../lib/scale.js';
import { addSky, equatorial, skyRotation } from '../../lib/sky.js';
import { createStar } from '../../lib/sun.js';
import { KEYS } from './cards.js';
import { circle, createGlobe } from './globe.js';
import * as P from './physics.js';
import { AXIS_LENGTH, POLE_STARS, createPrecession, yearOf } from './precession.js';

export const MOON_RADIUS = P.MOON.radius / P.EARTH.radius; // ≈ 0.27 – the sizes are to scale in both drawings
export const NEAR_MOON = 6; // Earth radii: where the Moon stands in the readable drawing
export const TRUE_MOON = P.MOON.distance / P.EARTH.radius; // ≈ 60.3
/** The bulges are never drawn higher than this together: beyond it the ocean would turn into a spindle. */
const PHASES_SEEN = new Set(['new', 'firstQuarter', 'full', 'lastQuarter']);
const MAX_BULGE = 0.4;
const SUN_DISTANCE = 1000; // it travels with the camera: infinitely far, at its real size in the sky
const SUN_RADIUS = SUN_DISTANCE * Math.tan(THREE.MathUtils.degToRad(0.2664));
/** Next to the sunlit Earth the sky is dimmed; the axis view, where the stars are the dial, shows it in full. */
const SKY_LIGHT = 0.36;
/** The direction of the March equinox, radians from the Sun: the season decides which stars are behind what. */
const EQUINOX = Object.freeze({
  equatorial: THREE.MathUtils.degToRad(221), // the Milky Way crosses the opening view
  ecliptic: -Math.PI / 2, // today's axis leans towards the Sun, as precession.js wants it
});

export const COLORS = Object.freeze({
  water: 0x3fb6d8,
  crest: 0xb6ecf7,
  seaLevel: 0xcfe0ff,
  gauge: 0xffa9b0,
  moonLine: 0xffd166,
  sun: 0xffe2a8,
  moon: 0xe8ecf4,
  earth: 0x9fd0ff,
  axis: 0xf4f7ff,
  trace: 0x7cc4ff,
  chaos: 0xff8a80,
  ecliptic: 0xa7b4cc,
  orbit: 0x8fc8e8,
});

const TWO_LINES = 46; // px a label with a value needs above its place

const { lerp } = THREE.MathUtils;
const sight = new THREE.Vector3();
/** Does the eye see this place past the solid Earth (radius 1 at the origin)? */
function inSight(eye, place) {
  sight.copy(place).sub(eye);
  const nearest = Math.min(1, -eye.dot(sight) / sight.lengthSq()); // where the line of sight is closest to the centre
  return sight.multiplyScalar(nearest).add(eye).lengthSq() > 1;
}
/** Height with its sign; ± when it rounds to nothing. */
export const signed = (metres) => `${metres >= 0.005 ? '+' : metres <= -0.005 ? '−' : '±'}${formatNumber(Math.abs(metres), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${t('units.meters')}`;

/** What height factor the bulges are really drawn with. `heights` = sum of the bulges in metres. */
export function drawnExaggeration(wanted, heights) {
  return heights > 0 ? Math.min(wanted, (MAX_BULGE * P.EARTH.radius) / heights) : wanted;
}

/**
 * @param sim, viewport
 * @param {{ onPick: (body: 'moon' | 'earth') => void }} opts  a click on a body's label
 */
export function createStage(sim, viewport, { onPick }) {
  const { scene, camera } = sim;
  const sunDir = { value: new THREE.Vector3(1, 0, 0) };

  // --- sky and Sun -------------------------------------------------------------------------------------
  const sky = addSky(sim, { frame: 'equatorial', equinox: EQUINOX.equatorial, brightness: SKY_LIGHT });
  const skies = ['equatorial', 'ecliptic'].map((frame) => new THREE.Quaternion().setFromRotationMatrix(skyRotation({ frame, equinox: EQUINOX[frame] })));
  const skyTurn = new THREE.Quaternion();
  const star = createStar(scene);
  star.starMesh.scale.setScalar(SUN_RADIUS);

  // --- the bodies -----------------------------------------------------------------------------------------
  const globe = createGlobe(sim, { sunDir, sunlight: new THREE.Color(1.42, 1.42, 1.42) });
  const moon = createMoon(sim, { sunDir, sunlight: new THREE.Color(1.12, 1.11, 1.09) });
  scene.add(moon);
  const earthBody = { position: new THREE.Vector3(), radius: 1 }; // with its ocean: what labels and lines stay clear of
  const ground = { position: earthBody.position, radius: 1 }; // … and what really hides something
  const moonBody = { position: moon.position, radius: MOON_RADIUS, visible: true };
  star.setOccluders([ground, moonBody]);

  // --- lines ------------------------------------------------------------------------------------------------
  const orbit = createTrail(circle(256), {
    color: COLORS.orbit, intensity: 0.6, width: 1.3, opacity: 0.62, closed: true, fade: 'trail', tail: 0.16, clear: [moonBody],
  });
  const stretch = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0)];
  const moonLine = createTrail(stretch, { color: COLORS.moonLine, width: 1.3, clear: [earthBody, moonBody] });
  const sunLine = createTrail(stretch, { color: COLORS.sun, width: 1.3, fade: [0.02, 0.8], clear: [earthBody] });
  // true to scale the same line becomes a ruler: one dash and one gap are as long as Earth is wide
  const ruler = createTrail(stretch, { color: COLORS.moonLine, width: 2, dash: { count: 30, duty: 0.5 } });
  for (const line of [orbit, moonLine, sunLine, ruler]) {
    markGuide(line);
    scene.add(line);
  }

  const precession = createPrecession(sim, { colors: COLORS });

  let story = 0;
  let gap = NEAR_MOON;

  // --- labels -------------------------------------------------------------------------------------------------
  // Places on the water are hidden as a whole once the globe is in the way (see inSight), never half faded.
  const labels = createLabels(sim, viewport, { occluders: [ground, moonBody] });
  const beyondEarth = [ground];
  const ring = { size: 24, minPixels: 13 };
  const now = { moonDistance: 0, crest: 0, trough: 0, level: 0, earthPixels: 0, moonPixels: 0 };
  const crest = new THREE.Vector3(); // top of one of the two bulges
  const crests = [new THREE.Vector3(), new THREE.Vector3()]; // where they are labelled
  const trough = new THREE.Vector3();
  let fromAbove = false; // then the Sun is beside the camera, and only a place near the scene has a direction on the screen
  const sunPlace = (target) => (fromAbove
    ? target.copy(sunDir.value).multiplyScalar(4 * gap)
    : target.copy(camera.position).addScaledVector(sunDir.value, SUN_DISTANCE));
  const middle = (target) => target.copy(moon.position).multiplyScalar(0.5);

  const label = {
    // on the side away from Earth, or else clear of the line that leads there; one for each direction it can take
    moons: [['right', 'topLeft', 'top'], ['right', 'bottomLeft', 'bottom'], ['left', 'topRight', 'top'], ['left', 'bottomRight', 'bottom']].map((anchor) => labels.add({
      textKey: `${KEYS}.labels.moon`, body: moonBody, ring, color: COLORS.moon, anchor, priority: 4, occluders: beyondEarth, onClick: () => onPick('moon'),
    })),
    earth: labels.add({ textKey: `${KEYS}.labels.earth`, body: earthBody, ring, color: COLORS.earth, priority: 4, occluders: [moonBody], onClick: () => onPick('earth') }),
    sun: labels.add({ textKey: `${KEYS}.labels.sun`, body: { position: sunPlace, radius: SUN_RADIUS }, color: COLORS.sun, priority: 1, edge: 'clamp' }),
    // beside the ruler, whichever way it runs on the screen: level, falling or rising to the right
    distances: [['top', 'bottom'], ['topRight', 'bottomLeft'], ['topLeft', 'bottomRight']].map((anchor) => labels.add({
      position: middle, color: COLORS.moonLine, anchor, leader: 10, priority: 3,
    })),
    gauge: labels.add({
      textKey: `${KEYS}.labels.marker`, position: globe.gauge, color: COLORS.gauge, leader: 22, anchor: ['bottomRight', 'bottomLeft', 'bottom', 'right', 'left'], priority: 3, occluders: [moonBody],
    }),
    // the first one belongs to the crest further left on the screen
    crests: ['left', 'right'].map((side, i) => labels.add({
      textKey: `${KEYS}.labels.crest`, position: crests[i], color: COLORS.crest, priority: 1, occluders: [moonBody],
      // a small screen has no room beside the globe, but in the corners below and above the bulge, clear of the disc
      ...(isCompact() ? { leader: 96, anchor: ['bottom', 'top'] } : { leader: 14, anchor: side === 'left' ? ['bottomLeft', 'left', 'topLeft'] : ['topRight', 'right', 'bottomRight'] }),
    })),
    trough: labels.add({
      textKey: `${KEYS}.labels.trough`, position: trough, color: COLORS.seaLevel, leader: 6, anchor: ['top', 'topRight', 'topLeft'], priority: 1, muted: true,
    }),
  };

  label.gauge.el.classList.add('mt-label-plate'); // it often lies on bright clouds

  const tip = (sign, reach = AXIS_LENGTH) => (target) => target.copy(precession.axis).multiplyScalar(sign * reach);
  const axisLabels = [
    labels.add({ textKey: `${KEYS}.labels.north`, position: tip(1), color: COLORS.axis, anchor: ['top', 'right', 'left'], gap: 8, priority: 3 }),
    labels.add({ textKey: `${KEYS}.labels.south`, position: tip(-1), color: COLORS.axis, anchor: ['bottom', 'right', 'left'], gap: 8, priority: 3 }),
  ];
  const planeLabels = [
    labels.add({ textKey: `${KEYS}.labels.eclipticPole`, position: new THREE.Vector3(0, 2.5, 0), color: COLORS.ecliptic, anchor: ['top', 'left', 'right'], gap: 8, muted: true }),
  ];
  const stars = POLE_STARS.map(({ id, name, ra, dec, anchor = ['right', 'left', 'top', 'bottom'] }) => {
    const direction = equatorial(ra, dec).transformDirection(skyRotation({ frame: 'ecliptic', equinox: EQUINOX.ecliptic }));
    const year = Math.round(yearOf(direction, P.PRECESSION_PERIOD_YR.withMoon) / 100) * 100;
    const mark = labels.add({
      text: name, position: precession.skyAt(direction), color: 0xdfe9ff, dot: false, ring: { size: 16, minPixels: 99, dot: false },
      body: { position: precession.skyAt(direction), radius: 0.01 }, anchor, priority: id === 'polaris' ? 3 : 2, occluders: beyondEarth,
      detail: () => t(`${KEYS}.axis.${year < 0 ? 'yearBC' : 'yearAD'}`, { year: formatNumber(Math.abs(year), { maximumFractionDigits: 0, useGrouping: Math.abs(year) >= 1e4 }) }),
    });
    return { id, name, direction, mark };
  });

  // --- one frame ---------------------------------------------------------------------------------------------------
  const moonDir = new THREE.Vector3(1, 0, 0);
  const seen = new THREE.Vector3();
  const toCamera = new THREE.Vector3();
  /**
   * Move a crest to where its bulge ends on the screen, so that its label stands beside the water and not on it:
   * the place on the outline of the water that lies furthest out in the direction of the crest.
   */
  function outermost(place) {
    const distance = camera.position.length();
    toCamera.copy(camera.position).divideScalar(distance);
    const lean = Math.min(0.95, globe.reach / distance); // from near by the outline is on this side of the middle
    place.addScaledVector(toCamera, -place.dot(toCamera)).normalize().multiplyScalar(Math.sqrt(1 - lean * lean)).addScaledVector(toCamera, lean);
    place.applyMatrix4(globe.matrix);
    return place.divideScalar(place.length()).applyMatrix4(globe.matrix);
  }

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  let k = 0;

  return {
    sky,
    star,
    globe,
    moon,
    moonBody,
    earthBody,
    precession,
    labels,
    label,
    stars,
    sunDir: sunDir.value,
    moonDir,
    get gap() {
      return gap;
    },
    /** Apparent sizes of the two bodies, radius in CSS pixels, as of the last frame. */
    pixels: now,

    /**
     * Put everything in its place.
     * @param {{
     *   story: number, k: number, time: number, distanceFactor: number, moonShare: number, sunShare: number,
     *   moonAngle: number, spin: number, lookingUp: boolean, gaugeAngle: number, level: number, exaggeration: number,
     *   tiltDeg: number, precessionAngle: number,
     *   show: { labels: boolean, heights: boolean, trace: boolean, cone: boolean, plane: boolean },
     * }} at  shares 0 … 1: how much of the Moon (of the Sun's tide) is there, they glide when one is switched
     */
    place(at) {
      ({ story, k } = at);
      const { show } = at;
      const tides = 1 - story;
      moonDir.set(Math.cos(at.moonAngle), 0, -Math.sin(at.moonAngle));
      gap = mixLog(NEAR_MOON, TRUE_MOON, k) * at.distanceFactor;

      sky.brightness = lerp(SKY_LIGHT, 1, story);
      sky.group.matrix.makeRotationFromQuaternion(skyTurn.slerpQuaternions(skies[0], skies[1], story));
      sky.group.matrixWorldNeedsUpdate = true;

      const moonHeight = P.lunarTide(at.distanceFactor).height * at.moonShare;
      const sunHeight = P.solarTide().height * at.sunShare;
      const factor = (mixLog(drawnExaggeration(at.exaggeration, moonHeight + sunHeight), 1, k) * tides) / P.EARTH.radius;
      globe.setTide({ moonDir, moonHeight, sunHeight, factor, k, shown: tides });
      globe.setGauge(at.gaugeAngle, at.level, factor);
      globe.setGuides({ level: show.heights ? tides : 0, staff: tides });
      globe.globe.rotation.y = at.spin;
      globe.uniforms.uTime.value = at.time;
      star.starMaterial.uniforms.uTime.value = at.time;
      earthBody.radius = globe.reach;

      const present = at.moonShare;
      moon.visible = moonBody.visible = present > 0.01;
      moon.position.copy(moonDir).multiplyScalar(gap);
      moonBody.radius = MOON_RADIUS * Math.max(present, 1e-3);
      moon.scale.setScalar(moonBody.radius);
      moon.rotation.y = at.moonAngle + Math.PI; // always the same face towards Earth
      // Seen from the Moon, Earth is full at new moon. Its light is some 20,000 times weaker than the Sun's; it
      // is lifted here the way a long exposure would, so the night side can be made out.
      moon.uniforms.uEarthshine.value = 0.045 * (0.5 + 0.5 * moonDir.dot(sunDir.value));

      orbit.scale.setScalar(gap);
      orbit.head = at.moonAngle / (2 * Math.PI);
      orbit.opacity = 0.62 * present * (story > 0.5 && !show.plane ? 0 : 1);
      for (const line of [moonLine, ruler]) {
        line.scale.setScalar(gap);
        line.rotation.y = at.moonAngle;
      }
      moonLine.opacity = 0.5 * present * tides * (1 - k);
      ruler.opacity = 0.85 * present * tides * THREE.MathUtils.smoothstep(k, 0.8, 1);
      ruler.material.uniforms.uDash.value.x = gap / 2;
      sunLine.scale.setScalar(5);
      sunLine.opacity = 0.5 * at.sunShare * tides * (1 - k);

      precession.update({
        tiltDeg: at.tiltDeg * story, angle: at.precessionAngle, present, shown: story, stable: [P.EARTH.tiltMinDeg, P.EARTH.tiltMaxDeg],
      });
      precession.setGuides({ ...show, plane: show.plane && !at.lookingUp });
      globe.tilt.quaternion.copy(precession.rod.quaternion);

      now.moonDistance = at.distanceFactor;
      now.level = at.level;
      this.placeExtremes(at.moonAngle, moonHeight, sunHeight);
    },

    /** Where the water stands highest and lowest along the equator, for the labels of the close-up. */
    placeExtremes(moonAngle, moonHeight, sunHeight) {
      const high = 0.5 * Math.atan2(moonHeight * Math.sin(2 * moonAngle), sunHeight + moonHeight * Math.cos(2 * moonAngle));
      const bodies = [{ angle: moonAngle, height: moonHeight }, { angle: 0, height: sunHeight }];
      now.crest = P.seaLevel(high, bodies);
      now.trough = -0.5 * (moonHeight + sunHeight); // at the poles, a quarter turn away from both bodies
      crest.set(Math.cos(high), 0, -Math.sin(high)).applyMatrix4(globe.matrix);
      trough.set(0, globe.level, 0); // over the pole, on the line of the undisturbed level: the text stays clear of it
    },

    /** Everything that follows the camera; right before a frame is drawn. */
    face({ showLabels, view, flying, phase, room }) {
      star.starMesh.position.copy(camera.position).addScaledVector(sunDir.value, SUN_DISTANCE);
      const toMoon = seen.copy(moon.position).sub(camera.position).length();
      const toEarth = camera.position.length();
      const surface = Math.min(toEarth - globe.reach, moonBody.visible ? toMoon - moonBody.radius : Infinity);
      const near = THREE.MathUtils.clamp(0.04 * surface, 0.002, 2);
      if (Math.abs(camera.near / near - 1) > 0.15) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      const focal = (sim.renderer.domElement.clientHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * sim.viewScale;
      now.earthPixels = (focal * globe.reach) / toEarth;
      now.moonPixels = (focal * moonBody.radius) / toMoon;

      globe.face(camera, focal);
      precession.face(camera);

      const tides = story < 0.5;
      fromAbove = view === 'top' && Math.abs(camera.position.y) > 0.9 * toEarth;
      const large = now.earthPixels > 95;
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      up.setFromMatrixColumn(camera.matrixWorld, 1);
      const side = (moon.position.dot(right) > 0 ? 0 : 2) + (moon.position.dot(up) > 0 ? 0 : 1);
      // we do not look from Earth: the Moon may well stand here half lit although it is new
      const phaseSeen = tides && k < 0.5 && view !== 'top' && PHASES_SEEN.has(phase) ? t(`${KEYS}.labels.phaseSeen`, { phase: t(`${KEYS}.phases.${phase}`) }) : '';
      label.moons.forEach((mark, i) => {
        mark.visible = showLabels && moonBody.visible && now.moonPixels < 90 && i === side;
        if (mark.visible) mark.detail = phaseSeen;
      });
      label.earth.visible = showLabels && now.earthPixels < 16;
      label.sun.visible = showLabels && (tides || view !== 'pole');
      label.gauge.visible = showLabels && tides && now.earthPixels > 88 && globe.gaugeShown && k < 0.5 && !flying
        && inSight(camera.position, globe.gauge);
      // while the camera flies they would settle in places that are wrong once it has arrived
      const heights = showLabels && tides && large && view !== 'top' && globe.guidesShown && now.crest > 0.004 && k < 0.5 && !flying;
      // seen end-on the crest is in the middle of the disc, where nothing stands out
      const sideways = Math.abs(crest.dot(camera.position)) < 0.7 * toEarth * globe.reach;
      const first = crest.dot(right) > 0 ? -1 : 1;
      label.crests.forEach((mark, i) => {
        mark.visible = heights && sideways;
        if (mark.visible) outermost(crests[i].copy(crest).multiplyScalar(i ? -first : first));
      });
      // from higher up the pole is inside the disc, and on a low screen the text would end up there for want of room
      const above = (0.5 - 0.5 * up.copy(trough).project(camera).y) * room.height - room.top;
      label.trough.visible = heights && Math.abs(camera.position.y) < 0.4 * toEarth && above > TWO_LINES;
      if (label.gauge.visible) label.gauge.detail = signed(now.level);
      if (heights) {
        label.trough.detail = signed(now.trough);
        for (const mark of label.crests) mark.detail = signed(now.crest);
      }
      const slope = moon.position.dot(up.setFromMatrixColumn(camera.matrixWorld, 1)) / moon.position.dot(right);
      const course = Math.abs(slope) < 0.4 ? 0 : slope < 0 ? 1 : 2;
      const measured = showLabels && tides && k > 0.98 && moonBody.visible && view === 'side';
      label.distances.forEach((distance, i) => {
        distance.visible = measured && i === course;
        if (!distance.visible) return;
        distance.text = `${formatNumber(now.moonDistance * P.MOON.distanceKm, { maximumFractionDigits: 0 })} ${t('units.kilometers')}`;
        distance.detail = t(`${KEYS}.labels.earths`, { n: formatNumber((now.moonDistance * TRUE_MOON) / 2, { maximumFractionDigits: 0 }) });
      });
      for (const mark of axisLabels) mark.visible = showLabels && !tides;
      for (const mark of planeLabels) mark.visible = showLabels && !tides && precession.planeShown && view !== 'pole';
      for (const { mark } of stars) mark.visible = showLabels && !tides && view !== 'side';
    },

    dispose() {
      labels.dispose();
    },
  };
}
