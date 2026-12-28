/**
 * Simulation: Axial tilt, seasons & day length ("axial-tilt").
 *
 * Earth orbits the Sun. The axial tilt (0–90°) and rotation period (6–300 h) are adjustable; Earth can be
 * dragged along its orbit (in the views that look at the whole orbit – the close-ups spend the gesture on the
 * camera and on the pinned place) or animated through the year. The globe shows the climate of the moment:
 * from each latitude's seasonal mean the surface gets its snow and sea ice, turns brown and then to sand where
 * it is hot, and keeps its city lights only where a latitude is livable all year (./surface.js, with the ramps
 * of ./climate.js), eased over half a second so the picture flows with the slider. Two colour overlays – the
 * daily mean insolation and the seasonal-mean temperature – and the livable region can be laid over it.
 *
 * Small labels put numbers on the globe: the day value at local noon of the selected latitude, the night value
 * at local midnight – or, once a place is pinned, the temperature it has at this hour – and the temperature
 * where the Sun stands in the zenith. Clicking Earth pins a place: the camera follows it and the readout
 * switches to its latitude. All physics lives in ./physics.js, the habitability estimates in ./climate.js.
 *
 * Scene: Sun at the origin, ecliptic plane y = 0, Earth orbits counter-clockwise seen from +y. The rotation
 * axis leans towards −x, so the June solstice is at orbit angle 0° (Earth on +x), the December solstice at
 * 180° (Earth on −x). One unit is one Earth radius in both scales; the switch to the true scale only changes
 * the size of the Sun and the distance to it.
 */
import * as THREE from 'three';
import { addCinema } from '../../lib/cinema.js';
import { isCompact, isTouch, layoutMode, onLayoutChange } from '../../lib/device.js';
import { airUniforms, AIR_SCALE_HEIGHT, createAir } from '../../lib/earth.js';
import { createObjectDrag } from '../../lib/gestures.js';
import { createLabels } from '../../lib/labels.js';
import { createTrail } from '../../lib/lines.js';
import { markGuide } from '../../lib/pipeline.js';
import { createTrueScale, mixLog } from '../../lib/scale.js';
import { createScene } from '../../lib/scene.js';
import { addSky } from '../../lib/sky.js';
import { createStar } from '../../lib/sun.js';
import { createGraphicsSection, createPanel, createPanelShift, createCollapsibleSection, createControlRow, createSlider, createViewToggles, createButton, createResetButton, createInfoCard, createNotice, el } from '../../lib/ui.js';
import { createViewPrefs } from '../../lib/prefs.js';
import { t, bindText, bindAttr, onLanguageChange, formatNumber, getLocale } from '../../lib/i18n.js';
import * as S from './physics.js';
import * as C from './climate.js';
import { createCallout, setPlate } from './callouts.js';
import { createCameraRig } from './camera.js';
import { createFacts, createHeatLegend, createLegend, createPhysicsCard, createReadout } from './cards.js';
import { arcPoints, createOrbitPlane, orbitBrightness, orbitPoints, rayPoints } from './guides.js';
import { createSurface, ROWS } from './surface.js';

const KEYS = 'sims.axialTilt';
/** Radii in Earth radii, which are the scene's unit: Earth is always 1, only the Sun and the distance change. */
const SCHEMATIC = Object.freeze({ orbit: 9, sun: 1.5 });
const TRUE = Object.freeze({ orbit: 149597870.7 / 6371, sun: 695700 / 6371 });
const SUN_WIDTH_DEG = (2 * Math.asin(TRUE.sun / TRUE.orbit) * 180) / Math.PI; // of its disc in the real sky
const AIR_STRETCH = 1.6; // height of the atmosphere in the drawing; 1 at true scale
const AXIS_LENGTH = 1.36; // how far the axis reaches from the centre
const ARC_RADIUS = 1.22; // of the arc that shows the tilt
const SPIN_REV_PER_SECOND_AT_24H = 0.15; // visual spin (a 24 h day takes ≈ 6.7 s), scaled by 24 h / P
const START_SPIN = 2.05; // rad – Africa and Europe face the opening view
const HEAT_SCALE_W_M2 = 550; // heat-map colour ramp saturates at this daily mean insolation
const SUNLIGHT = 1.5;

/** How large things are in the picture, whatever the shape of the screen. */
const FIT = Object.freeze({
  earth: 0.295, // Earth's radius as a share of the picture's height …
  earthLow: 0.24, // … on a phone held sideways, where the header and the caption take a third of it …
  earthNarrow: 0.34, // … and at most this share of its width
  orbit: 1.32, // the overview shows the orbit out to this many radii …
  orbitNarrow: 1.19, // … on a narrow screen just the calendar around it
  orbitLow: 1.5, // … on a phone held sideways …
});

const SPEED_RANGE = Object.freeze({ min: 1, max: 60 }); // days per second
const VISUAL_EASE = 0.45; // s – the surface follows the climate with this lag, so tilt drags and season jumps flow instead of popping
const OVERLAY_EASE = 0.16; // s – the overlays fade in and out
const PIN_DISTANCE = Object.freeze({ min: 2.2, max: 6 }); // camera distance from Earth's centre when flying to a pin
const PIN_SPIN_MAX_RAD_S = 30 * (Math.PI / 180); // visual spin cap while the camera rides on a pinned place
const LINE_CLEARANCE_PX = 21; // two lines of text stand this far above or below the ray
const SAME_PLACE_PX = 38; // closer than this the numbers at noon and under the zenith are one
const PIN_HEIGHT_PX = 38; // the pin keeps its size on screen
const HIT_RADIUS = Object.freeze({ touch: 24, mouse: 14 }); // CSS px around Earth's centre that count as Earth however small it is
const PINNABLE_PX = 26; // a smaller Earth is flown to instead of being pinned
const UP = new THREE.Vector3(0, 1, 0);
const PIN_LEAN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.85); // ≈49° off the vertical, so the needle stays visible from above
const VERDICT_STATE = Object.freeze({ uniform: 'frozen', moderate: 'habitable', severe: 'scorched', extreme: 'scorched' });
const VERDICT_ZONE = Object.freeze({ uniform: 'is-outer', moderate: 'is-habitable', severe: 'is-inner', extreme: 'is-inner' });
const COLORS = Object.freeze({
  equator: 0xdce6f5,
  tropics: 0xffc65c,
  polar: 0x8fd8ff,
  terminator: 0xff8a80,
  axis: 0xf0f4ff,
  orbit: 0x7cc4ff,
  subsolar: 0xffe9a8,
  dayTemp: 0xffc37a,
  nightTemp: 0x9dbcff,
  selected: 0xf58fdc,
  season: 0xc7d3ea,
  livable: 0x5adc8c,
  pinHead: 0xd8231a,
  pinNeedle: 0xcfd4dc,
});

/**
 * The camera views the panel's header button steps through, in that order. The pinned place is a view too, but
 * it is not part of the cycle: it only exists while a place is pinned, and clicking Earth is how it is reached.
 */
const CAMERA_VIEWS = Object.freeze([
  { id: 'earth', labelKey: `${KEYS}.view.cameraEarth`, icon: '🌍' },
  { id: 'sunrise', labelKey: `${KEYS}.view.cameraSunrise`, icon: '🌅' },
  { id: 'overview', labelKey: `${KEYS}.view.cameraOverview`, icon: '◎' },
  { id: 'top', labelKey: `${KEYS}.view.cameraTop`, icon: '⤓' },
]);
const PIN_VIEW = Object.freeze({ id: 'pin', labelKey: `${KEYS}.view.cameraPin`, icon: '📍' });
const STOP_ANCHORS = Object.freeze({ march: 'topRight', june: 'bottomLeft', september: 'bottomRight', december: 'bottomRight' });
const ORBIT_VIEWS = Object.freeze(['overview', 'top']); // those that look at the whole orbit

const DEFAULTS = Object.freeze({
  tiltDeg: S.EARTH_TILT_DEG,
  periodH: S.EARTH_ROTATION_H,
  dayOfYear: 171.5, // June solstice
  playing: true,
  daysPerSecond: 10,
  latitudeDeg: 0,
});

/** Display toggles – remembered per visitor, see ../../lib/prefs.js. Earth arrives with the climate story
 *  already on – the surface conditions painted on the globe, the subsolar point and the temperature labels that
 *  put numbers on them – and everything drawn *over* the globe, the colour overlays and the livable region's
 *  rings and darkening alike, is one tap away in the panel. */
const VIEW_DEFAULTS = Object.freeze({
  trueScale: false, // the ruler in the panel's header
  showSurface: true, // ice, snow, browning and drying painted per latitude and season
  showHeat: false, // insolation heat map – exclusive with showClimate
  showClimate: false, // seasonal-mean temperature bands – off by default, they would paint over the ice caps
  showLivable: false, // livable-region view – off by default, its darkening and border rings cover the surface
  showTerminator: false,
  showEquator: false,
  showCircles: false, // tropics + polar circles
  showAxis: true,
  showSubsolar: true,
  showTemps: true, // day / night temperature of the selected latitude, on the globe
  showSubsolarTemp: true, // temperature where the sun ray lands
  showGrid: true, // plane of the orbit, months and season stops – it only appears in the views of the whole orbit
  showLabels: true,
});

const { clamp } = S;
const DEG = Math.PI / 180;
const { smoothstep, lerp } = THREE.MathUtils;
const fmt = (v, digits, min = 0) => formatNumber(v, { maximumFractionDigits: digits, minimumFractionDigits: min });

export default function mount(container, meta) {
  const viewPrefs = createViewPrefs(meta.id, VIEW_DEFAULTS);
  const state = { ...DEFAULTS, ...viewPrefs.values, activePreset: 'earth', cameraMode: 'earth' }; // cameraMode: earth | sunrise | overview | top | pin
  if (state.showHeat && state.showClimate) state.showClimate = false; // the two colour overlays are exclusive (hand-edited storage)
  const disposers = [];

  const viewport = el('div', 'lp-sim__viewport');
  container.append(viewport);

  const sim = createScene({
    container: viewport,
    cameraPosition: [0, 16, 20],
    near: 0.05,
    far: 3000,
    controls: { minDistance: 1.35, maxDistance: 90 },
    hdr: { glare: 0.06, spread: 0.72, exposure: 1, vignette: 0.14 },
  });
  const { scene, camera, renderer, controls } = sim;
  const canvas = renderer.domElement;

  // The March equinox lies in the direction in which the Sun is seen on that date: Earth is at orbit angle
  // 270° then, on +z, and looks towards −z. Turned like this the sky's pole stands where the axis points at
  // 23.4° – at Polaris.
  const sky = addSky(sim, { frame: 'ecliptic', equinox: Math.PI / 2, brightness: 1 });

  // --- the two bodies and their scale -------------------------------------------------------------------
  const size = { orbit: SCHEMATIC.orbit, sun: SCHEMATIC.sun };
  const sunDir = new THREE.Vector3(1, 0, 0); // Earth → Sun (unit)
  const earthPos = new THREE.Vector3();
  const earthBody = { position: earthPos, radius: 1 };

  const star = createStar(scene);
  star.setOccluders([earthBody]);

  const earthPivot = new THREE.Group(); // translated to the orbit position
  const tiltGroup = new THREE.Group(); // rotation.z = tilt (axis leans towards −x)
  const spinGroup = new THREE.Group(); // rotation.y = spin
  earthPivot.add(tiltGroup);
  tiltGroup.add(spinGroup);
  scene.add(earthPivot);
  spinGroup.rotation.y = START_SPIN;

  const sunlight = new THREE.Color(SUNLIGHT, SUNLIGHT, SUNLIGHT);
  const airShared = airUniforms({ stretch: AIR_STRETCH });
  const surface = createSurface(sim, { air: airShared, sunDir: { value: sunDir }, sunlight, heatScale: HEAT_SCALE_W_M2 / S.SOLAR_CONSTANT_W_M2 });
  disposers.push(surface.dispose);
  spinGroup.add(surface.mesh);
  const air = createAir(airShared, { sunDir: { value: sunDir }, sunlight });
  earthPivot.add(air);

  // --- guides: drawn helpers, hidden in Cinema view --------------------------------------------------------
  // everything that belongs to the line Sun – Earth lives in a frame that turns with Earth: +x away from the
  // Sun, −z the way Earth moves. The coordinates stay small and exact there, at true scale as well.
  const orbitFrame = new THREE.Group();
  scene.add(orbitFrame);
  const orbitLine = createTrail(orbitPoints(size.orbit), { color: COLORS.orbit, width: 1.5, intensity: 0.8, fade: orbitBrightness(size.orbit), clear: [earthBody], near: [1.2, 4] });
  const sunRay = createTrail(rayPoints(size.orbit, size.sun), { color: COLORS.subsolar, width: 1.3, intensity: 0.9 });
  orbitFrame.add(orbitLine, sunRay);

  // the axis, the perpendicular to the orbit it is measured against, and the angle between them
  const axisLines = [1, -1].map((side) => createTrail([0, side * 0.98, 0, 0, side * AXIS_LENGTH, 0], { color: COLORS.axis, width: 1.7, intensity: 0.95 }));
  tiltGroup.add(...axisLines);
  const plumb = createTrail([0, 1, 0, 0, AXIS_LENGTH, 0], { color: COLORS.season, width: 1.1, intensity: 0.8, opacity: 0.55, dash: { count: 9, duty: 0.55 } });
  const arc = createTrail(arcPoints(state.tiltDeg, ARC_RADIUS), { color: COLORS.subsolar, width: 1.5, intensity: 0.9 });
  earthPivot.add(plumb, arc);

  const plane = createOrbitPlane(sim, COLORS.orbit);
  scene.add(plane);
  for (const guide of [orbitFrame, ...axisLines, plumb, arc, plane]) markGuide(guide);

  // pin marker: a small map pin (needle + ball head), leaning slightly, its tip anchored at the pinned
  // surface point – in spinGroup so it rotates with Earth
  const pinMarker = new THREE.Group();
  const pinNeedle = new THREE.Mesh(new THREE.CylinderGeometry(0.0028, 0.0012, 0.075, 12), new THREE.MeshStandardMaterial({ color: COLORS.pinNeedle, metalness: 0.6, roughness: 0.35 }));
  pinNeedle.position.y = 0.0375; // tip at the group origin
  const pinHead = new THREE.Mesh(new THREE.SphereGeometry(0.017, 32, 20), new THREE.MeshStandardMaterial({ color: COLORS.pinHead, roughness: 0.28, emissive: COLORS.pinHead, emissiveIntensity: 0.55 }));
  pinHead.position.y = 0.082; // resting on the needle top
  pinMarker.add(pinNeedle, pinHead);
  pinMarker.visible = false;
  spinGroup.add(pinMarker);
  const pinLight = new THREE.DirectionalLight(0xffffff, 3.4); // only the pin is lit by three's lights
  scene.add(pinLight, pinLight.target, new THREE.AmbientLight(0xbfd4ff, 0.55));

  // --- labels ------------------------------------------------------------------------------------------------
  const view = { distance: 1, focal: 1, earthPx: 1, wide: 0 }; // where the camera is, see measureView()
  const sunPlace = { at: new THREE.Vector3(), radius: 0, arrow: '', room: 0 }; // see placeSunTag()
  const labels = createLabels(sim, viewport, { occluders: [earthBody] });
  disposers.push(labels.dispose);
  const fromEarth = (dir, height) => (target) => target.copy(earthPos).addScaledVector(dir, height);
  const dayDirWorld = new THREE.Vector3(1, 0, 0); // Earth's centre → local noon at the selected latitude
  const nightDirWorld = new THREE.Vector3(-1, 0, 0); // … → local midnight
  const axisDir = new THREE.Vector3(0, 1, 0);
  const arcDir = new THREE.Vector3(0, 1, 0);
  const tiltPlace = new THREE.Vector3(0, ARC_RADIUS, 0); // of the angle's value, seen from Earth's centre
  const tags = {
    north: labels.add({ textKey: `${KEYS}.labels.north`, position: fromEarth(axisDir, AXIS_LENGTH + 0.015), color: COLORS.axis, priority: 3, gap: 9, anchor: ['top', 'right'] }),
    south: labels.add({ textKey: `${KEYS}.labels.south`, position: fromEarth(axisDir, -AXIS_LENGTH - 0.015), color: COLORS.axis, priority: 3, gap: 9, anchor: ['bottom', 'right'] }),
    tilt: labels.add({ text: '', position: (target) => target.copy(earthPos).add(tiltPlace), color: COLORS.subsolar, priority: 2, gap: 6, anchor: ['top', 'topLeft', 'topRight'] }),
    globe: labels.add({ text: '', body: earthBody, occluders: [] }), // no words: it keeps the other labels off the disc
    pin: labels.add({ text: '', position: pinHead, color: 0xffffff, priority: 6, gap: 12, anchor: ['top', 'right', 'left'] }),
    earth: labels.add({ textKey: `${KEYS}.labels.earth`, body: earthBody, ring: true, color: COLORS.orbit, priority: 6, occluders: [], visible: false, onClick: () => setCamera('earth', { announce: true }) }),
    sun: labels.add({ text: () => `${sunPlace.arrow}${t(`${KEYS}.labels.sun`)}`, detail: () => (state.trueScale && view.wide < 0.5 && !(sunPlace.arrow && layoutMode() === 'sheet') ? t(`${KEYS}.labels.sunSize`, { value: fmt(SUN_WIDTH_DEG, 2) }) : ''), body: { position: (target) => target.copy(sunPlace.at), radius: () => sunPlace.radius }, color: COLORS.subsolar, priority: 1, gap: 12, anchor: ['bottom', 'top', 'left', 'right'], onClick: () => setCamera(state.cameraMode === 'sunrise' ? 'earth' : 'sunrise', { announce: true }) }),
  };
  setPlate(tags.pin, true);
  const calloutScene = { labels, parent: earthPivot, centre: earthPos };
  const callouts = {
    day: createCallout(calloutScene, { direction: dayDirWorld, color: COLORS.dayTemp, priority: 5 }),
    night: createCallout(calloutScene, { direction: nightDirWorld, color: COLORS.nightTemp, priority: 5 }),
    zenith: createCallout(calloutScene, { direction: sunDir, color: COLORS.subsolar, priority: 6, mast: () => !state.showSubsolar }), // the ray of the Sun is its mast
  };
  const stopTags = S.SEASON_STOPS.map((stop) => {
    const a = stop.angleDeg * DEG;
    const direction = new THREE.Vector3(Math.cos(a), 0, -Math.sin(a)); // times the orbit's radius
    return {
      stop,
      direction,
      // inside the orbit and below the line of the solstices, where nothing crosses the text
      tag: labels.add({ gap: 20, anchor: [STOP_ANCHORS[stop.id], 'bottomRight', 'bottomLeft', 'topRight', 'topLeft'], textKey: `${KEYS}.seasons.${stop.season}`, detailKey: `${KEYS}.stopDates.${stop.id}`, position: (target) => target.copy(direction).multiplyScalar(size.orbit), dot: true, color: COLORS.season, visible: false, onClick: () => setDayOfYear(stop.dayOfYear) }),
    };
  });

  const tmpMeridian = new THREE.Vector3();
  const tmpPin = new THREE.Vector3();
  const tmpV = new THREE.Vector3();
  const eyeDir = new THREE.Vector3(0, 0, 1); // Earth's centre → camera
  const cameraUp = new THREE.Vector3(0, 1, 0);
  const cameraRight = new THREE.Vector3(1, 0, 0);
  const tiltQuat = new THREE.Quaternion();
  const tiltQuatInv = new THREE.Quaternion();

  // --- derived model -------------------------------------------------------------------------------------------------
  let model = null;
  let annualCache = { key: '', insolation: 0, polar: null, extremes: null, livable: false };

  function derive() {
    const orbitAngleDeg = S.orbitAngleFromDay(state.dayOfYear);
    const orbitAngleRad = orbitAngleDeg * DEG;
    const declDeg = S.declinationDeg(state.tiltDeg, orbitAngleDeg);
    const cacheKey = `${state.latitudeDeg}|${state.tiltDeg}`;
    if (annualCache.key !== cacheKey) {
      const insolation = S.annualMeanInsolation(state.latitudeDeg, state.tiltDeg);
      const extremes = C.seasonalExtremes(state.latitudeDeg, state.tiltDeg, insolation);
      annualCache = { key: cacheKey, insolation, polar: S.polarDays(state.latitudeDeg, state.tiltDeg), extremes, livable: C.isLivable(extremes) };
    }
    const fraction = S.dayFraction(state.latitudeDeg, declDeg);
    return {
      orbitAngleDeg,
      orbitAngleRad,
      declDeg,
      fraction,
      dayLengthH: fraction * state.periodH,
      temps: S.temperatureEstimate(state.latitudeDeg, state.tiltDeg, declDeg, state.periodH, annualCache.insolation),
      polar: annualCache.polar,
      extremes: annualCache.extremes,
      livable: annualCache.livable,
      zone: S.climateZone(state.latitudeDeg, state.tiltDeg),
      season: S.seasonAt(orbitAngleDeg),
    };
  }

  /**
   * Unit direction (world space) from Earth's centre to the point at `latitudeDeg` on the meridian
   * facing the Sun (`toward` – local noon, the warmest hour) or on the one opposite it (local
   * midnight, the coldest): where the day and night temperatures of that latitude belong.
   */
  function meridianDirection(out, latitudeDeg, toward) {
    sunMeridian();
    if (!toward) tmpMeridian.multiplyScalar(-1);
    const phi = latitudeDeg * DEG;
    const c = Math.cos(phi);
    return out.set(tmpMeridian.x * c, Math.sin(phi), tmpMeridian.z * c).applyQuaternion(tiltQuat);
  }

  /** The Sun's meridian in Earth's tilted frame (unit, in the equatorial plane) – written to tmpMeridian. */
  function sunMeridian() {
    tiltGroup.getWorldQuaternion(tiltQuat); // the tilted frame – its +y is the rotation axis
    tiltQuatInv.copy(tiltQuat).invert();
    tmpMeridian.copy(sunDir).applyQuaternion(tiltQuatInv);
    tmpMeridian.y = 0; // the Sun's direction projected onto the equatorial plane
    if (tmpMeridian.lengthSq() < 1e-8) tmpMeridian.set(1, 0, 0); // Sun straight above a pole – any meridian will do
    return tmpMeridian.normalize();
  }

  /**
   * The pinned place's local solar hour angle (rad): 0 at its local noon, ±π at local midnight – the
   * angle between its own meridian and the Sun's. The spin group turns about the axis, so the pin's
   * meridian is its direction turned by the spin. Over a pole, where a meridian means nothing, the
   * day–night swing is zero anyway, so any hour gives the same temperature.
   */
  function pinHourAngle() {
    tmpPin.copy(pin.dirLocal).applyAxisAngle(UP, spinGroup.rotation.y);
    const horizontal = Math.hypot(tmpPin.x, tmpPin.z);
    if (horizontal < 1e-6) return 0;
    const px = tmpPin.x / horizontal;
    const pz = tmpPin.z / horizontal;
    sunMeridian();
    return Math.atan2(tmpMeridian.z * px - tmpMeridian.x * pz, tmpMeridian.x * px + tmpMeridian.z * pz);
  }

  // temperature where the sun ray lands: the subsolar latitude is the declination, and the Sun stands
  // there in the zenith, so it is that latitude's local-noon value. Cached – the declination only
  // moves with the date.
  let subsolarTempCache = { key: '', value: 0 };
  function subsolarTempC(declDeg) {
    const key = `${declDeg.toFixed(2)}|${state.tiltDeg}|${state.periodH}`;
    if (subsolarTempCache.key !== key) {
      const annual = S.annualMeanInsolation(declDeg, state.tiltDeg, 90);
      subsolarTempCache = { key, value: S.temperatureEstimate(declDeg, state.tiltDeg, declDeg, state.periodH, annual).dayC };
    }
    return subsolarTempCache.value;
  }

  // --- habitability (tilt-dependent) -----------------------------------------------------------------------------------
  // livable latitude bands, their exact area fraction and the verdict tier; feeds the shader, the border lines and the readout
  let habitability = { tilt: NaN, bands: [], fraction: 0, verdict: 'moderate' };
  function ensureHabitability() {
    if (habitability.tilt === state.tiltDeg) return habitability;
    const bands = C.livableBands(state.tiltDeg);
    habitability = { tilt: state.tiltDeg, bands, fraction: C.bandsFraction(bands), verdict: C.verdictFor(state.tiltDeg) };
    surface.setBands(bands);
    return habitability;
  }

  // per-row quantities that depend on the tilt alone – annual-mean insolation, permanent ice and the
  // year-round lights – are cached per tilt; the seasonal rest is recomputed on the declination
  const climateAnnual = { tilt: NaN, values: new Float64Array(ROWS), annualC: new Float32Array(ROWS), permIce: new Float32Array(ROWS), lights: new Float32Array(ROWS) };
  const rowLatitude = (row) => -90 + ((row + 0.5) / ROWS) * 180; // row 0 = south pole (texture v = 0)
  function ensureClimateAnnual() {
    if (climateAnnual.tilt === state.tiltDeg) return;
    climateAnnual.tilt = state.tiltDeg;
    for (let row = 0; row < ROWS / 2; row++) { // over a year both hemispheres get the same
      const lat = rowLatitude(row);
      const annual = S.annualMeanInsolation(lat, state.tiltDeg, 90);
      const { annualC } = S.temperatureEstimate(lat, state.tiltDeg, 0, S.EARTH_ROTATION_H, annual);
      const ice = S.iceCoverFraction(annual);
      const lights = C.lightsFactor(C.seasonalExtremes(lat, state.tiltDeg, annual));
      for (const i of [row, ROWS - 1 - row]) {
        climateAnnual.values[i] = annual;
        climateAnnual.annualC[i] = annualC;
        climateAnnual.permIce[i] = ice;
        climateAnnual.lights[i] = lights;
      }
    }
  }

  // the temperature bands: the seasonal mean of each row as a place on the colour ramp
  let bandKey = '';
  const bandValues = new Float32Array(ROWS);
  function updateBandRows(declDeg) {
    if (!state.showClimate) return;
    const key = `${state.tiltDeg}|${state.periodH}|${declDeg.toFixed(2)}`;
    if (key === bandKey) return;
    bandKey = key;
    ensureClimateAnnual();
    const { min, max } = C.TEMP_COLOR_RANGE_C;
    for (let row = 0; row < ROWS; row++) {
      const { meanC } = S.temperatureEstimate(rowLatitude(row), state.tiltDeg, declDeg, state.periodH, climateAnnual.values[row]);
      bandValues[row] = clamp((meanC - min) / (max - min), 0, 1);
    }
    surface.bandRows.set(bandValues);
  }

  // surface conditions: the model's seasonal mean per row is the target; the picture eases towards it
  const surfaceTarget = { key: '', tempC: new Float32Array(ROWS) };
  const surfaceVis = { ready: false, tempC: new Float32Array(ROWS), annualC: new Float32Array(ROWS), permIce: new Float32Array(ROWS), lights: new Float32Array(ROWS) };
  function updateSurfaceTargets(declDeg) {
    const key = `${state.tiltDeg}|${declDeg.toFixed(2)}`; // the mean does not depend on the rotation period
    if (key === surfaceTarget.key) return;
    surfaceTarget.key = key;
    ensureClimateAnnual();
    for (let row = 0; row < ROWS; row++) {
      surfaceTarget.tempC[row] = S.temperatureEstimate(rowLatitude(row), state.tiltDeg, declDeg, state.periodH, climateAnnual.values[row]).meanC;
    }
  }
  /** Ease every row towards the model and rewrite the texture only where a byte changed; `dt = null` snaps (start-up, reduced motion, paused). */
  function syncSurface(dt) {
    const k = dt === null || !surfaceVis.ready ? 1 : 1 - Math.exp(-dt / VISUAL_EASE);
    surfaceVis.ready = true;
    const { data, texture } = surface.rows;
    let changed = false;
    let scorched = 0;
    for (let row = 0; row < ROWS; row++) {
      surfaceVis.tempC[row] += (surfaceTarget.tempC[row] - surfaceVis.tempC[row]) * k;
      surfaceVis.permIce[row] += (climateAnnual.permIce[row] - surfaceVis.permIce[row]) * k;
      surfaceVis.lights[row] += (climateAnnual.lights[row] - surfaceVis.lights[row]) * k;
      surfaceVis.annualC[row] += (climateAnnual.annualC[row] - surfaceVis.annualC[row]) * k;
      scorched += smoothstep(surfaceVis.tempC[row], C.SURFACE.dry.onsetC, C.SURFACE.dry.fullC) * Math.cos(rowLatitude(row) * DEG);
      const r = Math.round(C.encodeSurfaceTemp(surfaceVis.tempC[row]) * 255);
      const g = Math.round(surfaceVis.permIce[row] * 255);
      const b = Math.round(surfaceVis.lights[row] * 255);
      const a = Math.round(C.encodeSurfaceTemp(surfaceVis.annualC[row]) * 255);
      const i = row * 4;
      if (data[i] !== r || data[i + 1] !== g || data[i + 2] !== b || data[i + 3] !== a) {
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = a;
        changed = true;
      }
    }
    if (changed) texture.needsUpdate = true;
    // air full of vapour and dust: the more of the globe has gone past the livable limit, the hazier and warmer
    const haze = clamp((scorched / ROWS) * 4, 0, 1) * surface.uniforms.uSurface.value;
    airShared.uHaze.value = 0.03 + 0.12 * haze;
    airShared.uAirTint.value.setRGB(1, 1 - 0.18 * haze, 1 - 0.42 * haze);
  }

  /** The switches of the panel fade their overlay in and out; `dt = null` snaps. */
  function easeOverlays(dt) {
    const { uSurface, uHeat, uTemps, uLivable, uTerminator } = surface.uniforms;
    const k = dt === null ? 1 : 1 - Math.exp(-dt / OVERLAY_EASE);
    const glide = (now, on) => {
      const next = now + ((on ? 1 : 0) - now) * k;
      return Math.abs(next - (on ? 1 : 0)) < 0.004 ? (on ? 1 : 0) : next;
    };
    uSurface.value = glide(uSurface.value, state.showSurface);
    uHeat.value = glide(uHeat.value, state.showHeat);
    uTemps.value = glide(uTemps.value, state.showClimate);
    uLivable.value = glide(uLivable.value, state.showLivable);
    uTerminator.value.w = glide(uTerminator.value.w, state.showTerminator);
  }
  const terminatorColor = new THREE.Color(COLORS.terminator);
  surface.uniforms.uTerminator.value.set(terminatorColor.r, terminatorColor.g, terminatorColor.b, 0);
  surface.uniforms.uNightColor.value.set(COLORS.nightTemp);

  /** The circles drawn on the globe. */
  let linesKey = '';
  function updateLines() {
    const { bands } = ensureHabitability();
    const key = `${state.tiltDeg}|${state.latitudeDeg}|${state.showEquator}|${state.showCircles}|${state.showLivable}|${state.showTemps}`;
    if (key === linesKey) return;
    linesKey = key;
    const lines = [];
    const add = (latitude, color, more) => lines.push({ latitude, color, ...more });
    if (state.showEquator) add(0, COLORS.equator);
    if (state.showCircles && state.tiltDeg > 0.05) {
      for (const side of [1, -1]) {
        add(side * state.tiltDeg, COLORS.tropics);
        add(side * (90 - state.tiltDeg), COLORS.polar);
      }
    }
    if (state.showLivable) {
      for (const lat of bands.flat()) if (Math.abs(lat) < 89.9) add(lat, COLORS.livable, { width: 1.8 }); // the poles are not a border
    }
    // the selected latitude, warm where it is day and blue where it is night, like the two temperatures on it
    if (state.showTemps) add(state.latitudeDeg, COLORS.dayTemp, { width: 1.2, opacity: 0.62, dayNight: true });
    else add(state.latitudeDeg, COLORS.selected, { width: 1.2, opacity: 0.8 });
    surface.setLines(lines);
  }

  /** Push the model into the scene graph (camera-independent). */
  let arcTilt = NaN;
  function updateScene() {
    const { orbitAngleRad, declDeg } = model;
    sunDir.set(-Math.cos(orbitAngleRad), 0, Math.sin(orbitAngleRad));
    earthPos.copy(sunDir).multiplyScalar(-size.orbit);
    earthPivot.position.copy(earthPos);
    orbitFrame.position.copy(earthPos);
    orbitFrame.rotation.y = orbitAngleRad;
    tiltGroup.rotation.z = state.tiltDeg * DEG;
    tiltGroup.updateWorldMatrix(true, false);
    axisDir.set(-Math.sin(state.tiltDeg * DEG), Math.cos(state.tiltDeg * DEG), 0);
    arcDir.set(-Math.sin((state.tiltDeg * DEG) / 2), Math.cos((state.tiltDeg * DEG) / 2), 0);
    if (arcTilt !== state.tiltDeg) {
      arcTilt = state.tiltDeg;
      arc.setPoints(arcPoints(state.tiltDeg, ARC_RADIUS));
    }
    surface.uniforms.uDecl.value = declDeg * DEG;
    updateBandRows(declDeg);
    updateSurfaceTargets(declDeg);
    updateLines();
    meridianDirection(dayDirWorld, state.latitudeDeg, true);
    meridianDirection(nightDirWorld, state.latitudeDeg, false);
    pinMarker.visible = !!pin;
    pinLight.target.position.copy(earthPos);
    pinLight.position.copy(earthPos).addScaledVector(sunDir, 10);
  }

  /**
   * Where the word "Sun" goes: on the Sun, or, while that is outside the picture, to the point where the ray
   * from Earth towards it leaves the picture, with an arrow.
   */
  const clipStart = new THREE.Vector4();
  const clipStep = new THREE.Vector4();
  const viewProjection = new THREE.Matrix4();
  const EDGE_ARROWS = ['← ', '→ ', '↓ ', '↑ '];
  function placeSunTag() {
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    clipStart.set(0, 0, 0, 1).applyMatrix4(viewProjection);
    let arrow = '';
    if (clipStart.w > 0 && Math.abs(clipStart.x) < clipStart.w && Math.abs(clipStart.y) < clipStart.w) {
      sunPlace.at.set(0, 0, 0);
      sunPlace.radius = size.sun;
    } else {
      // how far along the ray until it meets one of the four edges, each a plane in clip space
      sunPlace.at.copy(earthPos).addScaledVector(sunDir, 1.15);
      clipStart.set(sunPlace.at.x, sunPlace.at.y, sunPlace.at.z, 1).applyMatrix4(viewProjection);
      clipStep.set(sunDir.x, sunDir.y, sunDir.z, 0).applyMatrix4(viewProjection);
      const { left, top, width, height } = freeArea;
      const margin = layoutMode() === 'sheet' ? 36 : 52; // half the width of the word
      const inner = [(left + margin) / canvasSize.x, (left + width - margin) / canvasSize.x, 1 - (top + height - 40) / canvasSize.y, 1 - (top + 44) / canvasSize.y].map((v) => 2 * v - 1);
      let reach = Infinity;
      ['x', 'x', 'y', 'y'].forEach((axis, i) => {
        const side = i % 2 ? -1 : 1;
        const from = side * (clipStart[axis] - inner[i] * clipStart.w);
        const slope = side * (clipStep[axis] - inner[i] * clipStep.w);
        if (slope < 0 && -from / slope < reach) {
          reach = -from / slope;
          arrow = EDGE_ARROWS[i];
        }
      });
      sunPlace.at.addScaledVector(sunDir, clamp(reach, 0, size.orbit));
      sunPlace.radius = 0;
      const tip = tmpV.copy(sunPlace.at).project(camera);
      const middle = tmpPin.copy(earthPos).project(camera);
      const across = (tip.x - middle.x) * canvasSize.x;
      const down = (tip.y - middle.y) * canvasSize.y;
      sunPlace.room = Math.hypot(across, down) / 2 - view.earthPx; // px between globe and arrow
      // the word stands under the ray, or beside it where the ray runs up or down
      if (Math.abs(down) > Math.abs(across)) {
        const depth = clipStart.set(sunPlace.at.x, sunPlace.at.y, sunPlace.at.z, 1).applyMatrix4(viewProjection).w;
        sunPlace.at.addScaledVector(cameraRight, ((34 + 14 * Math.abs(across / down)) * depth) / view.focal);
      }
    }
    if (arrow !== sunPlace.arrow) {
      sunPlace.arrow = arrow;
      tags.sun.refresh();
    }
  }

  // --- everything that depends on where the camera is -----------------------------------------------------------------------
  const canvasSize = new THREE.Vector2();
  let freeArea = { left: 0, top: 0, width: 1, height: 1 }; // what the panel leaves of the canvas, CSS px
  let areaAge = Infinity;
  function measureView() {
    renderer.getSize(canvasSize);
    view.distance = Math.max(1.0001, camera.position.distanceTo(earthPos));
    view.focal = (camera.projectionMatrix.elements[5] * canvasSize.y) / 2; // CSS px per unit at distance 1
    view.earthPx = view.focal / Math.sqrt(view.distance * view.distance - 1);
    // 0 close to Earth … 1 where the orbit is the subject, whatever the panel leaves of the picture
    view.wide = 1 - smoothstep(view.earthPx / Math.min(freeArea.width, freeArea.height), 0.065, 0.15);
  }

  /** How far one may zoom. Has to be right before OrbitControls next looks at the camera, or it pulls a flight back. */
  function limitZoom() {
    const orbitView = rig.frame === 'sun';
    controls.minDistance = rig.flying ? 0 : orbitView ? size.sun * 1.8 : 1.35;
    controls.maxDistance = rig.flying ? Infinity : size.orbit * (orbitView ? 9 : 5);
    // between Earth and its orbit lie four powers of ten at true scale: the wheel takes larger steps in the void
    controls.zoomSpeed = size.orbit > 100 && !orbitView ? 1 + 2.5 * smoothstep(Math.log(view.distance), 2.5, 4) : 1;
  }

  /**
   * The text under the zenith stands beside the ray of the Sun: above it, or below while noon at the selected
   * latitude or the axis is just above. Where noon and zenith are nearly one place, one number is enough.
   */
  let noonIsZenith = false;
  let zenithSide = 1;
  const zenithShift = new THREE.Vector2(0, LINE_CLEARANCE_PX); // on screen, y up
  let shiftedAt = 0;
  function arrangeZenith(temps, shown) {
    const unit = view.distance / view.focal; // scene units per CSS pixel at Earth's distance
    callouts.zenith.end(tmpV);
    const above = (other) => other.sub(tmpV).dot(cameraUp) / unit; // px
    let nearest = Infinity;
    const heed = (other) => {
      const px = other.distanceTo(tmpV) / unit;
      const up = above(other);
      if (px < nearest && px < 130) {
        nearest = px;
        if (Math.abs(up) > 6) zenithSide = up > 0 ? -1 : 1;
      }
      return px;
    };
    if (temps) noonIsZenith = heed(tmpPin.copy(dayDirWorld).multiplyScalar(tmpV.length())) < SAME_PLACE_PX + (noonIsZenith ? 4 : 0);
    if (state.showAxis) for (const side of [1, -1]) heed(tmpPin.copy(axisDir).multiplyScalar(side * AXIS_LENGTH));
    // the ray may run up or down through the picture: clear the far end of the text, or step aside from a steep ray
    const run = sunDir.dot(cameraRight);
    const rise = sunDir.dot(cameraUp);
    const steep = Math.abs(rise) > Math.abs(run);
    const width = layoutMode() === 'sheet' ? 52 : 98; // px of the text, roughly
    const climb = steep ? 0 : Math.max(0, zenithSide * (rise / Math.abs(run))) * width;
    const goalX = steep ? (LINE_CLEARANCE_PX * run) / Math.abs(rise) : 0;
    const goalY = steep ? 0 : zenithSide * (LINE_CLEARANCE_PX + climb);
    const now = performance.now();
    const k = shown && !sim.reducedMotion ? 1 - Math.exp(-Math.min(100, now - shiftedAt) / 90) : 1;
    shiftedAt = now;
    if (Math.hypot(goalX - zenithShift.x, goalY - zenithShift.y) < 0.5) zenithShift.set(goalX, goalY);
    else {
      zenithShift.set(lerp(zenithShift.x, goalX, k), lerp(zenithShift.y, goalY, k));
      queueMicrotask(sim.requestRender); // still gliding, also while paused
    }
    callouts.zenith.shift.copy(cameraUp).multiplyScalar(zenithShift.y * unit).addScaledVector(cameraRight, zenithShift.x * unit);
  }

  let polePlates = false;
  const besidePlumb = { goal: 0, share: 0, at: 0 }; // the value of the tilt gliding between the arc (0) and the side of the plumb line (1)
  function updateOverlay() {
    if (++areaAge > 15) { // reads the layout, so not in every frame
      areaAge = 0;
      freeArea = viewShift.free();
    }
    measureView();
    const { distance, focal, earthPx, wide } = view;
    const toSun = Math.max(1e-3, camera.position.length() - size.sun);
    const toTarget = camera.position.distanceTo(controls.target);
    const near = clamp(0.3 * Math.min(distance - 1, toSun), 0.004, 0.02 * Math.max(toTarget, 1));
    const far = 2.5 * (toTarget + distance + size.orbit * 2);
    if (Math.abs(camera.near / near - 1) > 0.15 || Math.abs(camera.far / far - 1) > 0.15) {
      camera.near = near;
      camera.far = far;
      camera.updateProjectionMatrix();
    }

    // a sunlit globe outshines the sky, as it does on every photograph
    eyeDir.copy(camera.position).sub(earthPos).divideScalar(distance);
    cameraRight.setFromMatrixColumn(camera.matrixWorld, 0);
    cameraUp.setFromMatrixColumn(camera.matrixWorld, 1);
    const lit = 0.5 * (1 + eyeDir.dot(sunDir)); // phase
    sky.brightness = 1 - 0.68 * smoothstep((lit * earthPx) / canvasSize.y, 0.02, 0.3);

    const axes = state.showAxis && earthPx > 14;
    for (const line of axisLines) line.visible = axes;
    const measuring = axes && state.tiltDeg > 0.5 && earthPx > 60;
    // the angle lies in the plane x–y: seen from its edge, around the equinoxes, there is nothing to measure
    const facing = smoothstep(Math.abs(eyeDir.z), 0.24, 0.32);
    plumb.visible = arc.visible = measuring && facing > 0;
    arc.opacity = facing;
    plumb.opacity = 0.55 * facing;
    // the value stands on the middle of the arc, or beside the plumb line where the arc is narrower than the text
    const arcPx = 2 * ARC_RADIUS * Math.sin((state.tiltDeg * DEG) / 2) * Math.abs(cameraRight.x) * earthPx;
    const beside = arcPx < (besidePlumb.goal ? 46 : 42) ? 1 : 0;
    const now = performance.now();
    const k = tags.tilt.visible && !sim.reducedMotion ? 1 - Math.exp(-Math.min(100, now - besidePlumb.at) / 90) : 1;
    besidePlumb.goal = beside;
    besidePlumb.at = now;
    besidePlumb.share = Math.abs(beside - besidePlumb.share) < 0.01 ? beside : lerp(besidePlumb.share, beside, k);
    if (besidePlumb.share !== beside) queueMicrotask(sim.requestRender); // still gliding, also while paused
    tiltPlace.copy(arcDir).lerp(tmpV.set(0, 1, 0), besidePlumb.share).multiplyScalar(ARC_RADIUS + 0.03)
      .addScaledVector(cameraRight, (Math.sign(cameraRight.x) * besidePlumb.share * 26 * distance) / focal);
    orbitLine.opacity = lerp(0.42, 1, wide);
    // close up only the piece of the orbit around Earth: its far side would be a second, unrelated line
    if (wide < 0.5) orbitLine.material.uniforms.uDistance.value.set(9, 30);
    else orbitLine.material.uniforms.uDistance.value.set(0, 0);
    surface.uniforms.uLineInk.value = smoothstep(earthPx, 40, 110);
    surface.uniforms.uGlobePx.value = earthPx;
    // The air is thinner to look through where a ray ends on the ground. Its ground lies just under the globe's, or the
    // pixels the outline only partly covers let more of the sky through than their neighbours and dot the night limb.
    air.fit(1 - Math.min(0.008, 0.8 / earthPx));
    sunRay.visible = state.showSubsolar && earthPx > 14;
    sunRay.opacity = lerp(0.6, 0.35, wide);
    plane.visible = state.showGrid && wide > 0.01;
    plane.material.uniforms.uOpacity.value = wide;

    const { showLabels } = state;
    const close = earthPx > 70;
    // seen from above the pole lies on the globe: close up its letter gets a plate, a small globe is named instead
    const northward = axisDir.dot(eyeDir); // > 0: looking down on the northern hemisphere
    // which ends of the axis stand clear of the disc, as the camera sees it
    const clearOfDisc = (cos) => (AXIS_LENGTH * Math.sqrt(Math.max(0, (1 - cos * cos) * (distance * distance - 1)))) / Math.max(0.01, distance - AXIS_LENGTH * cos) > 1.06;
    const nearClear = clearOfDisc(Math.abs(northward));
    const farClear = clearOfDisc(-Math.abs(northward));
    const onDisc = !nearClear;
    if (onDisc !== polePlates) {
      polePlates = onDisc;
      setPlate(tags.north, onDisc);
      setPlate(tags.south, onDisc);
    }
    const poles = showLabels && axes && earthPx > 24;
    tags.north.visible = poles && (northward > 0 ? nearClear || close : farClear);
    tags.south.visible = poles && (northward > 0 ? farClear : nearClear || close);
    // yellow on the bright disc of the Sun could not be read; the panel shows the same number
    const sunward = tmpPin.copy(earthPos).add(tiltPlace).sub(camera.position).angleTo(tmpV.copy(camera.position).negate());
    const onSun = sunward < Math.asin(Math.min(1, size.sun / camera.position.length())) + 20 / focal;
    tags.tilt.visible = showLabels && measuring && facing > 0.5 && !onSun;
    tags.pin.visible = showLabels && state.showTemps && !!pin;
    const temps = showLabels && close && state.showTemps && !pin;
    const zenith = showLabels && close && (state.showSubsolar || state.showSubsolarTemp);
    callouts.night.update(temps, eyeDir, distance);
    callouts.zenith.update(zenith, eyeDir, distance);
    arrangeZenith(temps, zenith);
    callouts.day.update(temps && !(zenith && noonIsZenith), eyeDir, distance);
    tags.earth.visible = earthPx < 7 || (showLabels && (earthPx < 24 || (onDisc && !close)));
    for (const { tag, direction } of stopTags) {
      tag.visible = showLabels && state.showGrid && wide > 0.5 && direction.dot(sunDir) > -0.985; // Earth stands there otherwise
    }
    placeSunTag();
    // the great disc of the sunrise view needs no name, and an arrow at the edge needs room beside the globe
    tags.sun.visible = showLabels && (sunPlace.arrow ? sunPlace.room > 44 : (size.sun * focal) / camera.position.length() < 75);
    if (pin) pinMarker.scale.setScalar(clamp((PIN_HEIGHT_PX * Math.max(0.3, distance - 1)) / focal / 0.1, 0.12, 1.6));
  }

  /** The words and numbers on the globe. */
  let tagKey = '';
  function updateTags() {
    const zenith = state.showSubsolarTemp ? formatTemperature(subsolarTempC(model.declDeg)) : '';
    const day = pin ? formatTemperature(S.temperatureAtHour(model.temps, pinHourAngle())) : formatTemperature(model.temps.dayC);
    const night = formatTemperature(model.temps.nightC);
    const zenithName = t(`${KEYS}.labels.${state.showSubsolar && layoutMode() !== 'sheet' ? 'subsolar' : 'zenith'}`); // phones have a hand's breadth of sky beside Earth
    const key = `${day}|${night}|${zenith}|${zenithName}|${state.tiltDeg}|${getLocale()}`;
    if (key === tagKey) return;
    tagKey = key;
    if (pin) tags.pin.text = day;
    callouts.day.set(day, t(`${KEYS}.labels.day`));
    callouts.night.set(night, t(`${KEYS}.labels.night`));
    callouts.zenith.set(zenith || zenithName, zenith && zenithName);
    tags.tilt.text = `${fmt(state.tiltDeg, 1)}°`;
  }

  // --- camera ------------------------------------------------------------------------------------------------------------------
  const rig = createCameraRig(sim, { position: earthPos, angle: () => model.orbitAngleRad, orbit: () => size.orbit });
  const onControlsStart = () => rig.release();
  controls.addEventListener('start', onControlsStart);
  disposers.push(() => controls.removeEventListener('start', onControlsStart));

  /** Half the field of view as tangents, for the part of the canvas the picture is composed in. */
  function frameShape() {
    const vertical = Math.tan((camera.fov * DEG) / 2);
    const { clientWidth: width, clientHeight: height } = viewport;
    // phones: the picture as a whole shrinks into the free part (createPanelShift); a floating panel only moves it
    const free = layoutMode() === 'float' ? viewShift.free().width : width;
    return { vertical, horizontal: (vertical * Math.max(320, free)) / Math.max(1, height), narrow: free < height };
  }
  /** Distance at which Earth's disc has the size of FIT, times `zoom`. */
  function earthDistance(zoom = 1) {
    const { vertical, horizontal } = frameShape();
    const share = layoutMode() === 'side' ? FIT.earthLow : FIT.earth;
    return Math.hypot(1, 1 / (zoom * Math.min(2 * share * vertical, 2 * FIT.earthNarrow * horizontal)));
  }
  /** Distance (in orbit radii) from which the whole orbit fits the picture, seen from `direction`. */
  function orbitDistance(direction) {
    const { vertical, horizontal, narrow } = frameShape();
    const reach = layoutMode() === 'side' ? FIT.orbitLow : narrow ? FIT.orbitNarrow : FIT.orbit;
    const right = new THREE.Vector3().crossVectors(UP, direction);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(direction, right);
    const p = new THREE.Vector3();
    let distance = 0;
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * 2 * Math.PI;
      p.set(Math.cos(a), 0, Math.sin(a)).multiplyScalar(reach);
      // |x| / (distance − depth) ≤ horizontal, the same for the height
      distance = Math.max(distance, p.dot(direction) + Math.abs(p.dot(right)) / horizontal, p.dot(direction) + Math.abs(p.dot(up)) / vertical);
    }
    return distance;
  }

  /**
   * Behind Earth, with the Sun rising over its limb. Solved for the scale of the moment: in the drawing the
   * Sun is a large disc close by, in reality one of half a degree, far away.
   */
  function sunrisePose(pose) {
    const { narrow } = frameShape();
    const distance = pose.position.length() || earthDistance(0.84);
    const slant = (narrow ? 62 : 38) * DEG; // where on the limb, counted from the horizontal
    const limb = Math.asin(1 / distance);
    let low = 0;
    let high = Math.PI / 2;
    const place = (offset) => pose.position.set(Math.cos(offset), Math.sin(offset) * Math.sin(slant), Math.sin(offset) * Math.cos(slant)).multiplyScalar(distance);
    for (let i = 0; i < 26; i++) {
      const offset = (low + high) / 2;
      const eye = place(offset);
      const toSun = tmpV.set(-size.orbit, 0, 0).sub(eye);
      const radius = Math.asin(size.sun / toSun.length());
      const angle = toSun.angleTo(tmpPin.copy(eye).negate());
      if (angle < limb + radius * 0.72 + 0.35 * DEG) low = offset;
      else high = offset;
    }
    place(low);
  }

  const cameraPresets = {
    /** Beside Earth, in the frame that turns with it: the Sun keeps its place to the left. */
    earth(opts) {
      const position = new THREE.Vector3(-0.333, 0.249, 0.91).setLength(earthDistance());
      rig.flyTo({ frame: 'earth', position, target: new THREE.Vector3() }, opts);
    },
    sunrise(opts) {
      const pose = { frame: 'earth', position: new THREE.Vector3(), target: new THREE.Vector3() };
      sunrisePose(pose);
      pose.live = (p) => {
        if (rig.flying || trueScale.k % 1 !== 0) sunrisePose(p); // while the Sun is changing its size
      };
      rig.flyTo(pose, opts);
    },
    overview(opts) {
      const rise = (frameShape().narrow ? 50 : 33) * DEG;
      const direction = new THREE.Vector3(0, Math.sin(rise), Math.cos(rise));
      rig.flyTo({ frame: 'sun', position: direction.clone().multiplyScalar(orbitDistance(direction)), target: new THREE.Vector3() }, opts);
    },
    top(opts) {
      const direction = new THREE.Vector3(0, 1, 0.0004).normalize();
      rig.flyTo({ frame: 'sun', position: direction.clone().multiplyScalar(orbitDistance(direction)), target: new THREE.Vector3() }, opts);
    },
    /** Above the pinned place, and staying there (zoom is kept, orbiting the camera is disabled). */
    pin(opts) {
      if (!pin) return;
      const pose = { frame: 'earth', position: new THREE.Vector3(), target: new THREE.Vector3(), sticky: true };
      pose.position.setScalar(1).setLength(clamp(camera.position.distanceTo(earthPos), PIN_DISTANCE.min, PIN_DISTANCE.max));
      pose.live = (p) => {
        if (pin) pinDirection(p.position);
      };
      rig.flyTo(pose, opts);
    },
  };

  /** Fly to a camera view and keep the panel – its preset row and its header button – in step. */
  function setCamera(id, { announce = false, ...opts } = {}) {
    if (!cameraPresets[id] || (id === 'pin' && !pin)) return;
    if (id === 'pin') {
      if (state.cameraMode !== 'pin') pinReturnMode = state.cameraMode;
    } else pinReturnMode = id;
    state.cameraMode = id;
    controls.enableRotate = id !== 'pin';
    viewShift.sync(); // each view asks for its own share of the canvas
    controls.minDistance = 0; // the limits of the view it leaves must not stop the flight
    controls.maxDistance = Infinity;
    cameraPresets[id](opts);
    limitZoom();
    syncHint();
    syncCameraButtons({ announce });
  }

  // --- pinned place ------------------------------------------------------------------------------------------------------
  // pin = { dirLocal: unit vector in spinGroup space, lonRad }; its latitude is state.latitudeDeg, so every
  // per-latitude readout describes the pinned place. Set by clicking Earth, moved along its meridian by the
  // latitude slider, released by Unpin / a click on the sky / Reset.
  let pin = null;
  let pinReturnMode = 'earth'; // camera mode to go back to when the pin is released
  const pinQuat = new THREE.Quaternion();
  const pinDir = new THREE.Vector3();

  /** Turns `position` (in the camera rig's Earth frame) to stand above the pinned place, at the distance it has. */
  function pinDirection(position) {
    spinGroup.updateWorldMatrix(true, false); // tilt, orbit and spin were just changed
    pinDir.copy(pin.dirLocal).applyQuaternion(spinGroup.getWorldQuaternion(pinQuat)).applyAxisAngle(UP, -model.orbitAngleRad);
    const y = clamp(pinDir.y, -0.995, 0.995); // straight above a pole the camera would not know which way is up
    const flat = Math.hypot(pinDir.x, pinDir.z);
    const radial = Math.sqrt(1 - y * y) / Math.max(flat, 1e-9);
    if (flat < 1e-4) pinDir.set(Math.sqrt(1 - y * y), y, 0);
    else pinDir.set(pinDir.x * radial, y, pinDir.z * radial);
    position.copy(pinDir.multiplyScalar(position.length()));
  }
  function placePinMarker() {
    pinMarker.position.copy(pin.dirLocal); // tip on the surface
    pinMarker.quaternion.setFromUnitVectors(UP, pin.dirLocal).multiply(PIN_LEAN);
  }
  function setPin(worldPoint) {
    const dirLocal = spinGroup.worldToLocal(worldPoint.clone()).normalize(); // matrixWorld = the frame the user clicked on
    pin = { dirLocal, lonRad: Math.atan2(dirLocal.z, dirLocal.x) };
    placePinMarker();
    setLatitude(Math.round((Math.asin(clamp(dirLocal.y, -1, 1)) / DEG) * 10) / 10); // readout + selected circle follow the pin
    setCamera('pin');
  }
  /** Slides the pin along its meridian to the selected latitude (slider, latitude presets). */
  function movePinToLatitude(latitudeDeg) {
    const phi = latitudeDeg * DEG;
    pin.dirLocal.set(Math.cos(phi) * Math.cos(pin.lonRad), Math.sin(phi), Math.cos(phi) * Math.sin(pin.lonRad));
    placePinMarker();
  }
  function unpin({ restoreCamera = true } = {}) {
    if (!pin) return;
    pin = null;
    controls.enableRotate = true;
    if (restoreCamera && state.cameraMode === 'pin') setCamera(pinReturnMode);
    else syncCameraButtons();
    refresh();
    updateReadouts(true);
  }

  // --- interaction: drag Earth along its orbit, click Earth to pin a place --------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const eclipticPlane = new THREE.Plane(UP.clone(), 0);
  const earthSphere = new THREE.Sphere(earthPos, 1);
  let hintAction = null; // the second half of the hint line under the canvas – it names the gestures Earth answers to
  let dayBeforeDrag = 0;

  function aim(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return rect;
  }
  /** Whether the pointer is on Earth – on its disc, or near enough to the point it has become. */
  function pickEarth(e) {
    const rect = aim(e);
    tmpV.copy(earthPos).project(camera);
    if (tmpV.z > 1) return null;
    const dx = ((tmpV.x - pointer.x) * rect.width) / 2;
    const dy = ((tmpV.y - pointer.y) * rect.height) / 2;
    const reach = Math.max(view.earthPx, e.pointerType === 'touch' ? HIT_RADIUS.touch : HIT_RADIUS.mouse);
    return Math.hypot(dx, dy) <= reach ? 'earth' : null;
  }
  /**
   * Dragging Earth along its orbit belongs to the views that look at the whole orbit. The close-ups leave the
   * gesture alone: there it is how one turns the camera around the planet, and while the camera rides on a
   * pinned place the drag would pull that place out from under it. In them only the click – pin a place – stays
   * Earth's.
   */
  const canDragOrbit = () => ORBIT_VIEWS.includes(state.cameraMode);
  function dragTo(e) {
    aim(e);
    if (!raycaster.ray.intersectPlane(eclipticPlane, tmpV) || tmpV.lengthSq() < 1e-6) return;
    setDayOfYear(S.dayFromOrbitAngle(Math.atan2(-tmpV.z, tmpV.x) / DEG));
  }
  function tapEarth(e) {
    if (view.earthPx < PINNABLE_PX) {
      setCamera('earth', { announce: true });
      return;
    }
    aim(e);
    const point = raycaster.ray.intersectSphere(earthSphere, new THREE.Vector3());
    if (point) setPin(point);
    else unpin();
  }
  const drag = createObjectDrag({
    canvas, controls,
    pick: pickEarth,
    canDrag: canDragOrbit,
    onStart: () => { dayBeforeDrag = state.dayOfYear; },
    onMove: dragTo,
    onCancel: () => setDayOfYear(dayBeforeDrag),
    onTap: (e, hit) => (hit ? tapEarth(e) : unpin()),
    onHover: (hit) => canvas.classList.toggle('is-pin', !!hit && !canDragOrbit()),
  });
  disposers.push(drag.dispose);
  /** Keeps the hint line in step with what Earth currently answers to. */
  function syncHint() {
    if (hintAction) bindText(hintAction, canDragOrbit() ? `${KEYS}.hint` : `${KEYS}.hintNoDrag`);
  }

  // --- animation -----------------------------------------------------------------------------------------------------------
  function frame(dt) {
    rig.hold();
    if (state.playing && !drag.active) {
      const before = Math.floor(state.dayOfYear * 2);
      state.dayOfYear = S.normalizeDay(state.dayOfYear + dt * state.daysPerSecond);
      if (Math.floor(state.dayOfYear * 2) !== before) daySlider.setValue(state.dayOfYear, { silent: true });
    }
    let spinStep = 2 * Math.PI * SPIN_REV_PER_SECOND_AT_24H * (S.EARTH_ROTATION_H / state.periodH) * dt;
    if (state.cameraMode === 'pin') spinStep = Math.min(spinStep, PIN_SPIN_MAX_RAD_S * dt); // the camera rides along – keep it calm
    spinGroup.rotation.y = (spinGroup.rotation.y + spinStep) % (2 * Math.PI);
    model = derive();
    updateScene();
    surface.uniforms.uTime.value += dt;
    star.starMaterial.uniforms.uTime.value += dt;
    easeOverlays(dt);
    syncSurface(dt);
    rig.step(dt);
    limitZoom();
    rig.follow();
    updateTags();
    updateReadouts();
  }
  sim.onFrame(frame);
  sim.onRender(updateOverlay);

  /** After a change from outside the animation: everything at once, also while no frames run. */
  function refresh() {
    rig.hold();
    model = derive();
    updateScene();
    if (sim.reducedMotion || sim.paused || !surfaceVis.ready) { // no frames run to ease it, so snap
      easeOverlays(null);
      syncSurface(null);
    }
    rig.follow();
    updateTags();
    updateReadouts();
    sim.requestRender();
  }

  /** k = 0 the readable drawing … 1 the real sizes and distances; Earth stays the unit of both. */
  function applyScale(k) {
    rig.hold();
    size.orbit = mixLog(SCHEMATIC.orbit, TRUE.orbit, k);
    size.sun = mixLog(SCHEMATIC.sun, TRUE.sun, k);
    star.starMesh.scale.setScalar(size.sun);
    airShared.uAirHeight.value = AIR_SCALE_HEIGHT * lerp(AIR_STRETCH, 1, k);
    orbitLine.setPoints(orbitPoints(size.orbit));
    sunRay.setPoints(rayPoints(size.orbit, size.sun));
    plane.scale.setScalar(size.orbit);
    updateScene();
    limitZoom();
    rig.follow();
  }
  let scaleShown = state.trueScale; // the first switch of a visit flies to where the difference is seen
  function setTrueScale(on, { animate = true } = {}) {
    state.trueScale = !!on;
    viewPrefs.set('trueScale', state.trueScale);
    panel.setTrueScale(state.trueScale);
    physicsCard.renderScale();
    tags.sun.refresh();
    trueScale.set(state.trueScale, { animate });
    if (state.trueScale && !scaleShown && state.cameraMode === 'earth' && animate) setCamera('sunrise');
    scaleShown ||= state.trueScale;
  }

  // --- state setters ------------------------------------------------------------------------------------------------------------
  function setTilt(deg, { fromSlider = false } = {}) {
    state.tiltDeg = clamp(Math.round(deg * 10) / 10, S.TILT_RANGE_DEG.min, S.TILT_RANGE_DEG.max);
    if (!fromSlider) tiltSlider.setValue(state.tiltDeg, { silent: true });
    syncPresets();
    syncLatitudeButtons();
    refresh();
  }
  function setPeriod(hours, { fromSlider = false } = {}) {
    state.periodH = clamp(hours, S.ROTATION_RANGE_H.min, S.ROTATION_RANGE_H.max);
    if (!fromSlider) periodSlider.setValue(Math.log10(state.periodH), { silent: true });
    syncPresets();
    refresh();
  }
  function setDayOfYear(day, { fromSlider = false } = {}) {
    state.dayOfYear = S.normalizeDay(day);
    if (!fromSlider) daySlider.setValue(state.dayOfYear, { silent: true });
    refresh();
  }
  function setLatitude(deg, { fromSlider = false } = {}) {
    state.latitudeDeg = clamp(deg, -90, 90);
    if (!fromSlider) latitudeSlider.setValue(state.latitudeDeg, { silent: true });
    if (pin) movePinToLatitude(state.latitudeDeg);
    syncLatitudeButtons();
    refresh();
  }
  function setPlaying(v) {
    state.playing = v;
    syncPlayButtons();
  }
  function applyPreset(preset) {
    state.activePreset = preset.id;
    if (preset.tiltDeg !== undefined) {
      state.tiltDeg = preset.tiltDeg;
      tiltSlider.setValue(state.tiltDeg, { silent: true });
    }
    if (preset.periodH !== undefined) {
      state.periodH = preset.periodH;
      periodSlider.setValue(Math.log10(state.periodH), { silent: true });
    }
    syncPresets();
    syncLatitudeButtons();
    refresh();
  }
  const presetMatches = (preset) =>
    (preset.tiltDeg === undefined || Math.abs(state.tiltDeg - preset.tiltDeg) < 0.05) && (preset.periodH === undefined || Math.abs(state.periodH - preset.periodH) < 0.05);

  // --- UI ----------------------------------------------------------------------------------------------------------------------
  // the picture moves (and on phones shrinks) into the part of the canvas the controls leave free; the views of
  // the whole orbit are wide and flat, the close-ups need more of the height
  const viewShift = createPanelShift({ sim, viewport, span: () => (canDragOrbit() ? 0.5 : 0.7) });
  let restingPlayBtn = null; // see tiltRow; the panel reports its first shape before there is one
  const panel = createPanel({
    onToggle: () => {
      viewShift.sync();
      syncRestingPlay();
    },
    onReset: resetAll,
    camera: { views: CAMERA_VIEWS, onSelect: (id) => setCamera(id) },
    scale: { active: state.trueScale, onChange: (on) => setTrueScale(on) },
  });

  // --- controls: the tilt and the date up front, the rest folded away ---------------------------------------------
  const tiltSlider = createSlider({
    labelKey: `${KEYS}.controls.tilt`,
    unitKey: 'units.degrees',
    min: S.TILT_RANGE_DEG.min,
    max: S.TILT_RANGE_DEG.max,
    step: 0.1,
    value: state.tiltDeg,
    decimals: 1,
    onChange: (v) => setTilt(v, { fromSlider: true }),
  });
  // At its resting height the sheet of a phone shows this row only. The date runs on meanwhile, so the button that
  // stops it is here as well; pulled further up, the one in the row of the date takes over.
  restingPlayBtn = createPlayButton();
  const tiltRow = createControlRow(tiltSlider, createResetButton({ onClick: () => setTilt(DEFAULTS.tiltDeg) }), restingPlayBtn);
  function syncRestingPlay() {
    if (restingPlayBtn) restingPlayBtn.el.style.display = panel.el.classList.contains('is-peek') ? '' : 'none';
  }

  const daySlider = createSlider({
    labelKey: `${KEYS}.controls.dayOfYear`,
    min: 0,
    max: 365,
    step: 0.5,
    value: state.dayOfYear,
    format: (v) => formatDate(v),
    onChange: (v) => setDayOfYear(v, { fromSlider: true }),
  });
  const playBtn = createPlayButton();
  function createPlayButton() {
    return createButton({ labelKey: `${KEYS}.controls.pause`, icon: '⏸', variant: 'primary', compact: true, onClick: () => setPlaying(!state.playing) });
  }
  function syncPlayButtons() {
    for (const button of [playBtn, restingPlayBtn]) {
      button.setIcon(state.playing ? '⏸' : '▶');
      button.setLabel(state.playing ? `${KEYS}.controls.pause` : `${KEYS}.controls.play`);
      button.el.setAttribute('aria-pressed', String(state.playing));
    }
  }
  const dayRow = createControlRow(daySlider, playBtn);

  const moreControls = createCollapsibleSection({ titleKey: `${KEYS}.sections.more`, open: false });

  const periodSlider = createSlider({
    labelKey: `${KEYS}.controls.rotationPeriod`,
    min: Math.log10(S.ROTATION_RANGE_H.min),
    max: Math.log10(S.ROTATION_RANGE_H.max),
    step: 0.002,
    value: Math.log10(state.periodH),
    format: (v) => `${fmt(Math.pow(10, v), Math.pow(10, v) < 10 ? 1 : 0)}\u2009${t('units.hours')}`,
    onChange: (v) => setPeriod(Math.round(Math.pow(10, v) * 10) / 10, { fromSlider: true }),
  });
  const periodRow = createControlRow(periodSlider, createResetButton({ onClick: () => setPeriod(DEFAULTS.periodH) }));
  const presetRow = el('div', 'lp-whatif', { role: 'group' });
  bindAttr(presetRow, { 'aria-label': `${KEYS}.controls.presets` });
  const presetButtons = S.WHAT_IF_PRESETS.map((preset) => {
    const btn = createButton({ labelKey: `${KEYS}.presets.${preset.id}`, onClick: () => applyPreset(preset) });
    btn.el.classList.add('lp-whatif__btn');
    presetRow.append(btn.el);
    return { preset, el: btn.el };
  });
  const presetNote = el('p', 'lp-preset-note', { role: 'status' });
  function syncPresets() {
    if (!S.WHAT_IF_PRESETS.some((p) => p.id === state.activePreset && presetMatches(p))) {
      state.activePreset = S.WHAT_IF_PRESETS.find(presetMatches)?.id ?? null;
    }
    for (const { preset, el: btn } of presetButtons) btn.setAttribute('aria-pressed', String(preset.id === state.activePreset));
    presetNote.hidden = !state.activePreset;
    if (state.activePreset) presetNote.textContent = t(`${KEYS}.presetNotes.${state.activePreset}`);
  }
  const presetsTitle = bindText(el('p', 'lp-subheading'), `${KEYS}.controls.presets`);

  const stopRow = el('div', 'lp-presets lp-presets--compact', { role: 'group' });
  bindAttr(stopRow, { 'aria-label': `${KEYS}.controls.stops` });
  for (const stop of S.SEASON_STOPS) {
    const btn = createButton({ labelKey: `${KEYS}.seasons.${stop.season}`, onClick: () => setDayOfYear(stop.dayOfYear) });
    btn.el.classList.add('lp-presets__btn', 'lp-presets__btn--stack');
    btn.el.append(bindText(el('span', 'lp-presets__value'), `${KEYS}.stopDates.${stop.id}`));
    stopRow.append(btn.el);
  }
  const speedSlider = createSlider({
    labelKey: `${KEYS}.controls.speed`,
    unitKey: 'units.daysPerSecond',
    min: SPEED_RANGE.min,
    max: SPEED_RANGE.max,
    step: 1,
    value: state.daysPerSecond,
    decimals: 0,
    onChange: (v) => {
      state.daysPerSecond = v;
    },
  });
  const speedRow = createControlRow(speedSlider, createResetButton({
    onClick: () => {
      state.daysPerSecond = DEFAULTS.daysPerSecond;
      speedSlider.setValue(state.daysPerSecond, { silent: true });
    },
  }));

  // which latitude the readout describes – the slider and its four presets pick it
  const latitudeSlider = createSlider({
    labelKey: `${KEYS}.controls.latitude`,
    min: -90,
    max: 90,
    step: 0.5,
    value: state.latitudeDeg,
    format: (v) => formatLatitude(v, 1),
    onChange: (v) => setLatitude(v, { fromSlider: true }),
  });
  const latitudeSliderRow = createControlRow(latitudeSlider, createResetButton({ onClick: () => setLatitude(DEFAULTS.latitudeDeg) }));
  const latitudeRow = el('div', 'lp-presets lp-presets--compact', { role: 'group' });
  bindAttr(latitudeRow, { 'aria-label': `${KEYS}.controls.latitudePresets` });
  const presetLatitude = (preset) => (preset.id === 'polarCircle' ? Math.round((90 - state.tiltDeg) * 10) / 10 : preset.latitudeDeg);
  const latitudeButtons = S.LATITUDE_PRESETS.map((preset) => {
    const btn = createButton({ labelKey: `${KEYS}.latitudes.${preset.id}`, onClick: () => setLatitude(presetLatitude(preset)) });
    btn.el.classList.add('lp-presets__btn', 'lp-presets__btn--stack');
    const value = el('span', 'lp-presets__value');
    btn.el.append(value);
    latitudeRow.append(btn.el);
    return { preset, el: btn.el, value };
  });
  function syncLatitudeButtons() {
    for (const { preset, el: btn, value } of latitudeButtons) {
      const lat = presetLatitude(preset);
      value.textContent = formatLatitude(lat, 1);
      btn.setAttribute('aria-pressed', String(Math.abs(state.latitudeDeg - lat) < 0.01));
    }
  }

  const switched = () => {
    legend.sync();
    refresh();
  };
  const viewToggles = createViewToggles({ state, prefs: viewPrefs, defaults: VIEW_DEFAULTS, onChange: switched });
  const viewToggle = (name, labelKey, onChange = switched) => viewToggles.toggle(name, labelKey, onChange);
  // the two colour overlays share the hue ramp but mean different things (W/m² vs °C) – only one at a time
  const toggles = {
    showSurface: viewToggle('showSurface', `${KEYS}.view.surface`),
    showHeat: viewToggle('showHeat', `${KEYS}.view.heatMap`, (v) => {
      if (v && state.showClimate) toggles.showClimate.setChecked(false);
      heatLegend.el.hidden = !v;
      switched();
    }),
    showClimate: viewToggle('showClimate', `${KEYS}.view.climateBands`, (v) => {
      if (v && state.showHeat) toggles.showHeat.setChecked(false);
      climateLegend.el.hidden = !v;
      switched();
    }),
    showLivable: viewToggle('showLivable', `${KEYS}.view.livable`),
    showTerminator: viewToggle('showTerminator', `${KEYS}.view.terminator`),
    showEquator: viewToggle('showEquator', `${KEYS}.view.equator`),
    showCircles: viewToggle('showCircles', `${KEYS}.view.circles`),
    showAxis: viewToggle('showAxis', `${KEYS}.view.axis`),
    showSubsolar: viewToggle('showSubsolar', `${KEYS}.view.subsolar`),
    showTemps: viewToggle('showTemps', `${KEYS}.view.temps`),
    showSubsolarTemp: viewToggle('showSubsolarTemp', `${KEYS}.view.subsolarTemp`),
    showGrid: viewToggle('showGrid', `${KEYS}.view.grid`),
    showLabels: viewToggle('showLabels', `${KEYS}.view.labels`),
  };
  const heatLegend = createHeatLegend(`${KEYS}.legend.heatTitle`, `${KEYS}.legend.heatLow`, `${KEYS}.legend.heatHigh`);
  heatLegend.el.hidden = !state.showHeat;
  const climateLegend = createHeatLegend(`${KEYS}.legend.climateTitle`, `${KEYS}.legend.climateLow`, `${KEYS}.legend.climateHigh`);
  climateLegend.el.hidden = !state.showClimate;
  const cameraRow = el('div', 'lp-presets lp-presets--2 lp-presets--compact', { role: 'group' });
  bindAttr(cameraRow, { 'aria-label': `${KEYS}.controls.camera` });
  const cameraButtons = [...CAMERA_VIEWS, PIN_VIEW].map(({ id, labelKey, icon }) => {
    const btn = createButton({ labelKey, icon, onClick: () => setCamera(id) });
    btn.el.classList.add('lp-presets__btn');
    cameraRow.append(btn.el);
    return { id, el: btn.el };
  });
  function syncCameraButtons({ announce = false } = {}) {
    for (const { id, el: btn } of cameraButtons) {
      btn.setAttribute('aria-pressed', String(state.cameraMode === id));
      if (id === 'pin') btn.disabled = !pin;
    }
    panel.setCameraView(state.cameraMode, { announce });
  }

  function syncControls() {
    tiltSlider.setValue(state.tiltDeg, { silent: true });
    periodSlider.setValue(Math.log10(state.periodH), { silent: true });
    daySlider.setValue(state.dayOfYear, { silent: true });
    speedSlider.setValue(state.daysPerSecond, { silent: true });
    latitudeSlider.setValue(state.latitudeDeg, { silent: true });
    syncPresets();
    syncLatitudeButtons();
    syncPlayButtons();
  }
  /** The panel header's reset: the simulation's parameters and the display toggles alike. Returns the way back. */
  function resetAll() {
    const before = { ...state };
    unpin({ restoreCamera: false });
    Object.assign(state, DEFAULTS, { activePreset: 'earth' });
    viewToggles.reset();
    setTrueScale(VIEW_DEFAULTS.trueScale);
    syncControls();
    refresh();
    setCamera('earth');
    return () => {
      for (const name of Object.keys(DEFAULTS)) state[name] = before[name];
      state.activePreset = before.activePreset;
      for (const [name, toggle] of Object.entries(toggles)) if (state[name] !== before[name]) toggle.setChecked(before[name]);
      setTrueScale(before.trueScale);
      syncControls();
      refresh();
      setCamera(before.cameraMode === 'pin' ? 'earth' : before.cameraMode);
    };
  }

  moreControls.add(
    bindText(el('p', 'lp-subheading'), `${KEYS}.sections.orbit`), stopRow, speedRow, periodRow, presetsTitle, presetRow, presetNote,
    bindText(el('p', 'lp-subheading'), `${KEYS}.sections.readout`), latitudeSliderRow, latitudeRow);
  if (sim.reducedMotion) moreControls.add(createNotice({ textKey: 'motion.reducedNotice' }));
  moreControls.add(
    bindText(el('p', 'lp-subheading'), `${KEYS}.sections.view`), cameraRow,
    toggles.showSurface, toggles.showHeat, heatLegend, toggles.showClimate, climateLegend, toggles.showLivable,
    toggles.showTerminator, toggles.showEquator, toggles.showCircles, toggles.showAxis, toggles.showSubsolar,
    toggles.showTemps, toggles.showSubsolarTemp, toggles.showGrid, toggles.showLabels,
  );

  // --- readouts: one verdict box, then every number in one table --------------------------------------
  // the box carries the year-round livable share of the surface with its verdict, and under it what the
  // chosen latitude makes of that tilt: its climate zone and whether it is livable all year round
  const habReadout = createReadout(`${KEYS}.readout.livableSurface`);
  habReadout.el.classList.add('lp-readout--zone');
  const habState = el('span', 'lp-state', { role: 'status' });
  const habHint = el('p', 'lp-state__hint');
  const zoneRow = el('div', 'lp-zone');
  const zonePill = el('span', 'lp-state', { role: 'status' });
  const zoneHint = el('p', 'lp-state__hint');
  zoneRow.append(bindText(el('span', 'lp-zone__label'), `${KEYS}.readout.zone`), zonePill, zoneHint);
  const livableRow = el('div', 'lp-zone');
  const livablePill = el('span', 'lp-state', { role: 'status' });
  livableRow.append(bindText(el('span', 'lp-zone__label'), `${KEYS}.readout.livableYearRound`), livablePill);
  habReadout.el.append(habState, habHint, zoneRow, livableRow);

  // every figure in one listing: what the year does to the planet first, then the chosen latitude
  const facts = createFacts([
    ['season', `${KEYS}.readout.season`],
    ['subsolar', `${KEYS}.readout.subsolar`],
    ['tropics', `${KEYS}.readout.tropics`],
    ['polarCircles', `${KEYS}.readout.polarCircles`],
    ['pinned', `${KEYS}.readout.pinned`],
    ['dayLength', `${KEYS}.readout.dayLength`],
    ['midnightSun', `${KEYS}.readout.midnightSun`],
    ['polarNight', `${KEYS}.readout.polarNightDays`],
    ['insolation', `${KEYS}.readout.insolation`],
    ['temperature', `${KEYS}.readout.temperature`],
    ['dayNight', `${KEYS}.readout.dayNight`],
    ['seasonalMeans', `${KEYS}.readout.seasonalMeans`],
  ]);
  // two rows carry more than a number: the pinned place its release button, the day length its polar tag
  const pinValue = el('span');
  const unpinBtn = createButton({ labelKey: `${KEYS}.pin.unpin`, icon: '✕', compact: true, onClick: () => unpin() });
  facts.cell('pinned').classList.add('lp-facts__cell');
  facts.cell('pinned').append(pinValue, unpinBtn.el);
  const dayValue = el('span');
  const dayTag = el('span', 'lp-state lp-state--inline', { role: 'status', hidden: true });
  facts.cell('dayLength').classList.add('lp-facts__cell');
  facts.cell('dayLength').append(dayValue, dayTag);
  const pinHint = bindText(el('p', 'lp-section__note'), isTouch() ? `${KEYS}.pin.hintTouch` : `${KEYS}.pin.hint`);

  const legend = createLegend([
    { key: `${KEYS}.legend.equator`, color: COLORS.equator, shown: () => state.showEquator },
    { key: `${KEYS}.legend.tropics`, color: COLORS.tropics, shown: () => state.showCircles },
    { key: `${KEYS}.legend.polarCircles`, color: COLORS.polar, shown: () => state.showCircles },
    { key: `${KEYS}.legend.terminator`, color: COLORS.terminator, shown: () => state.showTerminator },
    { key: `${KEYS}.legend.subsolar`, color: COLORS.subsolar, shown: () => state.showSubsolar },
    { key: `${KEYS}.legend.dayTemp`, color: COLORS.dayTemp, shown: () => state.showTemps },
    { key: `${KEYS}.legend.nightTemp`, color: COLORS.nightTemp, shown: () => state.showTemps },
    { key: `${KEYS}.legend.selected`, color: COLORS.selected, shown: () => !state.showTemps },
    { key: `${KEYS}.legend.livableBorder`, color: COLORS.livable, shown: () => state.showLivable },
  ]);
  legend.sync();

  const infoCard = createInfoCard({ titleKey: `${KEYS}.info.title`, bodyKey: `${KEYS}.info.body`, open: !isCompact() });
  const physicsCard = createPhysicsCard(KEYS, () => state.trueScale);
  panel.add(
    tiltRow, dayRow, moreControls, createGraphicsSection(sim),
    habReadout, facts, pinHint,
    legend, infoCard, physicsCard,
  );
  container.append(panel.el);
  syncRestingPlay();
  viewShift.attach(panel);
  disposers.push(viewShift.dispose);
  disposers.push(addCinema(sim, panel, viewShift));

  const hint = el('div', 'lp-sim__hint', { 'aria-hidden': 'true' });
  hintAction = el('span');
  hint.append(bindText(el('span'), 'panel.hint'), document.createTextNode(' · '), hintAction);
  syncHint();
  const credit = el('div', 'lp-sim__credit');
  const creditLink = el('a', '', { href: 'https://www.solarsystemscope.com/textures/', target: '_blank', rel: 'noopener noreferrer license' });
  bindText(creditLink, `${KEYS}.credit`);
  credit.append(creditLink);
  container.append(hint, credit);

  // --- readouts -------------------------------------------------------------------------------------------------------------------------
  let lastReadoutKey = '';
  function updateReadouts(force = false) {
    const { declDeg, dayLengthH, fraction, temps, polar, extremes, livable, zone, season } = model;
    const key = `${declDeg.toFixed(2)}|${dayLengthH.toFixed(2)}|${state.tiltDeg}|${state.periodH}|${state.latitudeDeg}|${Math.floor(state.dayOfYear)}|${pin ? 1 : 0}`;
    if (!force && key === lastReadoutKey) return;
    lastReadoutKey = key;

    const { fraction: livableFraction, verdict } = ensureHabitability();
    const share = `${fmt(livableFraction * 100, 0)}${t('units.percent')}`;
    habReadout.value.textContent = share;
    panel.setStatus({ value: share, note: t(`${KEYS}.readout.statusNote`) });
    habState.className = `lp-state lp-state--${VERDICT_STATE[verdict]}`;
    habState.textContent = t(`${KEYS}.verdictLabel.${verdict}`);
    habHint.textContent = t(`${KEYS}.verdict.${verdict}`);
    habReadout.el.classList.remove('is-inner', 'is-habitable', 'is-outer');
    habReadout.el.classList.add(VERDICT_ZONE[verdict]);

    const noSeasons = state.tiltDeg < 0.05;
    facts.set('season', noSeasons ? t(`${KEYS}.readout.noSeasons`) : t(`${KEYS}.readout.seasonLine`, { north: t(`${KEYS}.seasons.${season.north}`), south: t(`${KEYS}.seasons.${season.south}`) }));
    facts.set('subsolar', formatLatitude(declDeg, 1));
    facts.set('tropics', noSeasons ? t(`${KEYS}.readout.none`) : t(`${KEYS}.readout.plusMinus`, { n: fmt(state.tiltDeg, 1) }));
    facts.set('polarCircles', noSeasons ? t(`${KEYS}.readout.none`) : t(`${KEYS}.readout.plusMinus`, { n: fmt(90 - state.tiltDeg, 1) }));

    dayValue.textContent = formatDuration(dayLengthH);
    const polarTag = fraction >= 1 - 1e-6 ? 'polarDay' : fraction <= 1e-6 ? 'polarNight' : null;
    dayTag.hidden = !polarTag;
    if (polarTag) {
      dayTag.textContent = t(`${KEYS}.readout.${polarTag}`);
      dayTag.className = `lp-state lp-state--inline lp-state--${polarTag === 'polarDay' ? 'scorched' : 'frozen'}`;
    }
    const daysText = (n) => (n > 0 ? t(`${KEYS}.readout.${n === 1 ? 'day' : 'days'}`, { n: fmt(n, 0) }) : t(`${KEYS}.readout.none`));
    facts.set('midnightSun', daysText(polar.midnightSun));
    facts.set('polarNight', daysText(polar.polarNight));
    facts.set('insolation', `${fmt(temps.insolation, 0)} ${t('units.wattsPerSquareMeter')}`);
    facts.set('temperature', `≈ ${formatTemperature(temps.meanC)}`);
    facts.set('dayNight', `${formatTemperature(temps.dayC)} / ${formatTemperature(temps.nightC)}`);
    facts.set('seasonalMeans', `${formatTemperature(extremes.summerC)} / ${formatTemperature(extremes.winterC)}`);
    zonePill.textContent = t(`${KEYS}.readout.zones.${zone}`);
    zonePill.className = `lp-state lp-state--zone-${zone}`;
    zoneHint.textContent = t(`${KEYS}.readout.zoneHints.${zone}`);
    livablePill.textContent = t(`${KEYS}.pin.${livable ? 'livable' : 'notLivable'}`);
    livablePill.className = `lp-state lp-state--${livable ? 'habitable' : 'scorched'}`;

    // the pinned place is one row of the table: where it is. Its season, its temperature and whether it
    // is livable are the rows and the box around it – the readout follows the pin's latitude
    unpinBtn.el.hidden = !pin;
    pinHint.hidden = !!pin;
    pinValue.textContent = pin ? formatLatitude(state.latitudeDeg, 1) : '–';
  }

  // --- language -------------------------------------------------------------------------------------------------------------------------
  disposers.push(
    onLanguageChange(() => {
      updateTags();
      updateReadouts(true);
      syncPresets();
      syncLatitudeButtons();
      syncPlayButtons();
      physicsCard.render();
      sim.requestRender();
    }),
  );

  // --- go ------------------------------------------------------------------------------------------------------------------------------------
  model = derive();
  const trueScale = createTrueScale({
    sim, viewport, active: state.trueScale, apply: applyScale,
    caption: (on) => t(`${KEYS}.scale.${on ? 'true' : 'drawn'}`, on
      ? { sun: fmt(TRUE.sun, 0), distance: fmt(TRUE.orbit, 0) }
      : { earth: fmt(TRUE.orbit / SCHEMATIC.orbit, 0), sun: fmt((SCHEMATIC.sun / SCHEMATIC.orbit) / (TRUE.sun / TRUE.orbit), 0) }),
  });
  disposers.push(trueScale.dispose);
  easeOverlays(null);
  syncControls();
  setTrueScale(state.trueScale, { animate: false });
  refresh();
  updateReadouts(true);
  setCamera('earth', { duration: 0 });
  updateOverlay();
  // turned from portrait to landscape the views are composed anew
  disposers.push(onLayoutChange(() => setCamera(state.cameraMode, { duration: 0.5 })));
  sim.start();

  // dev-only hook for automated checks; stripped from production builds
  if (import.meta.env.DEV) {
    window.__lpAxialTilt = { sim, state, get model() { return model; }, get pin() { return pin; }, get pinHourAngle() { return pin ? pinHourAngle() : null; }, get habitability() { return habitability; }, get surface() { return { target: surfaceTarget, vis: surfaceVis }; }, get view() { return view; }, get flying() { return rig.flying; }, size, sky, star, globe: surface, air, tags, setTilt, setPeriod, setDayOfYear, setLatitude, setPlaying, applyPreset, setPin, unpin, setCamera, setTrueScale, cameraPresets, frame, refresh, presets: S.WHAT_IF_PRESETS };
  }

  return () => {
    if (import.meta.env.DEV) delete window.__lpAxialTilt;
    disposers.forEach((d) => d());
    panel.dispose();
    hint.remove();
    credit.remove();
    sim.dispose();
    viewport.remove();
  };
}

// ============================================================================================================
// formatting helpers
// ============================================================================================================
let dateFormatter = null;
let dateFormatterLocale = null;
const DATE_EPOCH_MS = Date.UTC(2001, 0, 1); // any non-leap year; only month + day are shown
function formatDate(dayOfYear) {
  const locale = getLocale();
  if (!dateFormatter || dateFormatterLocale !== locale) {
    dateFormatter = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
    dateFormatterLocale = locale;
  }
  return dateFormatter.format(new Date(DATE_EPOCH_MS + Math.floor(S.normalizeDay(dayOfYear)) * 86400000));
}

function formatLatitude(deg, digits) {
  const abs = Math.abs(deg);
  const hemisphere = abs < 0.05 ? '' : ` ${t(`${KEYS}.hemisphere.${deg > 0 ? 'north' : 'south'}`)}`;
  return `${fmt(abs, digits)}°${hemisphere}`;
}

function formatDuration(hours) {
  let h = Math.floor(hours);
  let m = Math.round((hours - h) * 60);
  if (m === 60) {
    h += 1;
    m = 0;
  }
  return `${fmt(h, 0)}\u2009${t('units.hours')} ${String(m).padStart(2, '0')}\u2009${t('units.minutes')}`;
}

function formatTemperature(c) {
  return `${fmt(c, 0).replace('-', '−')}\u2009${t('units.celsius')}`;
}
