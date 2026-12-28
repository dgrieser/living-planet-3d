/**
 * Simulation: The habitable zone ("habitable-zone").
 *
 * A star whose type, size and age can be changed, and one planet that can be put on any orbit around
 * it. The conservative habitable zone (Kopparapu et al. 2014, with their temperature-dependent flux
 * limits) lies in the plane of the orbit as a band of light and follows the star live. The planet is
 * the real Earth taken through every climate its orbit can give it (planet.js): a snowball beyond the
 * zone, a drying, clouding over and finally molten world inside it. An evolution mode ages a Sun-like
 * star from 0 to 10 Gyr and shows the zone migrating outward past Earth.
 *
 * Scene units: 1 AU = AU_UNITS; the orbital plane is y = 0, the planet orbits counter-clockwise seen
 * from above (+y), the star stands at the origin. All physics lives in ./physics.js.
 *
 *   planet.js, patterns.js   the planet and its climates
 *   zone.js                  band, orbit and grid in the orbital plane
 *   camera.js                camera poses and the flights between them
 *   cards.js                 parts of the panel, and the distance scale shown while dragging
 */
import * as THREE from 'three';
import './style.css';
import { addCinema } from '../../lib/cinema.js';
import { haptic, isCompact, layoutMode } from '../../lib/device.js';
import { createObjectDrag } from '../../lib/gestures.js';
import { bindAttr, bindText, formatNumber, onLanguageChange, t } from '../../lib/i18n.js';
import { createLabels } from '../../lib/labels.js';
import { createViewPrefs } from '../../lib/prefs.js';
import { createTrueScale, mixLog } from '../../lib/scale.js';
import { createScene } from '../../lib/scene.js';
import { addSky } from '../../lib/sky.js';
import { createStar } from '../../lib/sun.js';
import {
  createButton, createCollapsibleSection, createControlRow, createInfoCard, createNotice, createGraphicsSection, createPanel, createPanelShift,
  createResetButton, createSlider, createViewToggles, el,
} from '../../lib/ui.js';
import { createFlight, createViews } from './camera.js';
import { createClimateStrip, createDistanceScale, createFacts, createLegend, createPhysicsCard, createSegmented, distanceAt, scalePlace } from './cards.js';
import * as HZ from './physics.js';
import { climateFor, createPlanet } from './planet.js';
import { createOrbitPlane } from './zone.js';

const KEYS = 'sims.habitableZone';
const { clamp } = HZ;

const AU_UNITS = 10; // scene units per astronomical unit
// Distances are always to scale. The two bodies are drawn larger than life – by factors that the
// caption on the canvas states – until the visitor asks for the true scale.
const PLANET_EXAGGERATION = 375; // 1× would be a speck of 1/23,000 of its orbit
const PLANET_TRUE_RADIUS = HZ.EARTH_RADIUS_AU * AU_UNITS;
const STAR_TRUE_UNIT_RADIUS = HZ.SOLAR_RADIUS_AU * AU_UNITS; // 1 R☉ in scene units
const STAR_SCALE_RANGE = Object.freeze({ min: 1, max: 60, default: 11 }); // the default keeps the surface legible without swallowing a close-in orbit
const STAR_ORBIT_SHARE = 0.6; // an enlarged star never fills more than this of the planet's orbit

/**
 * The camera views, in the order of the header button and of the row in the panel. 'follow' and
 * 'pair' ride along with the planet, 'fit' keeps star, orbit and zone framed, 'free' is what is left
 * when the visitor has taken an overview.
 */
const CAMERA_VIEWS = Object.freeze([
  { id: 'follow', labelKey: `${KEYS}.view.followPlanet` },
  { id: 'pair', labelKey: `${KEYS}.view.pair` },
  { id: 'night', labelKey: `${KEYS}.view.night` },
  { id: 'fit', labelKey: `${KEYS}.view.frameZone` },
  { id: 'star', labelKey: `${KEYS}.view.star` },
  { id: 'overview', labelKey: `${KEYS}.view.overview` },
]);
const CAMERA_MODES = Object.freeze(['pair', 'follow', 'night', 'fit', 'star', 'free']);
const VIEW_HINTS = Object.freeze(['follow', 'night', 'star']); // views in which other gestures count than in the rest
const RIDING_MODES = Object.freeze(['pair', 'follow', 'night']);
const PAST_STAR = Object.freeze(['pair', 'follow']); // … and look past the star at the planet, through a telescope
const FIT_TOLERANCE = 1.06; // how far the framing may drift before the fit mode re-frames
const FIT_TOLERANCE_PLAYING = 1.3; // ... and while stellar evolution runs, so the camera does not creep along with it

const REST_SECONDS = 0.6; // without any motion, before the loop rests at 0× speed
const SECONDS_PER_ORBIT_YEAR = 60; // at 1× speed a 1-year orbit takes a minute
const MAX_ANGULAR_SPEED = 1.2; // rad/s at 1× speed – close-in planets would otherwise flicker
const MAX_RIDING_SPEED = 0.11; // rad/s while the camera rides along: the sky turns past at this rate
const EVOLUTION_GYR_PER_SECOND = 0.4; // at 1× speed: 10 Gyr in 25 s
const SPEED_RANGE = Object.freeze({ min: 0, max: 5, step: 0.1, default: 1 }); // overall animation speed, 0 freezes the scene

/**
 * Dragging the planet. Where the orbit lies open to the view the planet stays under the pointer. In
 * the close-ups, where the camera rides along, only the way outwards counts, on a logarithmic scale:
 * the full 0.1–5 AU always take DRAG_SPAN canvas heights, whatever the scale of the picture, so that a
 * nudge on a phone does not sweep the planet across the zone. There a planet that fills much of the
 * picture is also where a finger lands to turn the view, so it lets go of the drag.
 */
const DRAG_SPAN = 1.4;
const CLOSE_UPS = Object.freeze(['follow', 'night']);
const LARGE_PLANET = 0.25; // of the shorter side of the free canvas
const DRAG_EASE_S = 0.09; // the planet eases after the pointer over this time
const EDGE_SLOWDOWN = 0.45; // gain within EDGE_REACH of a zone edge, so the edge can be found by hand
const EDGE_REACH = 0.06;
const DISTANCE_RATIO = Math.log(HZ.DISTANCE_RANGE_AU.max / HZ.DISTANCE_RANGE_AU.min);
/** Dragging the star: up = hotter; the whole range of types takes this much of the canvas height. */
const STAR_DRAG_SPAN = 0.6;
const STAR_DRAG_TRAVEL_PX = Object.freeze({ min: 260, max: 900 });
const TEFF_DECADES = Math.log10(HZ.TEFF_RANGE_K.max / HZ.TEFF_RANGE_K.min); // ≈ 0.44
const HIT_PX = Object.freeze({ touch: 26, mouse: 16 }); // the smallest radius a body can be grabbed by

const STATE_COLORS = Object.freeze({ frozen: 0xa9dcff, habitable: 0x7be8a5, scorched: 0xff9a78 });
const GRID_LABEL_AU = Object.freeze([0.5, 1, 2, 3, 4, 5]);
const TEMP_UNITS = Object.freeze(['both', 'kelvin', 'celsius']);
const STAR_CENTRE = new THREE.Vector3();
const UP = THREE.Object3D.DEFAULT_UP;

const DEFAULTS = Object.freeze({
  // the star is set by what a visitor can point at: how hot it is and how big it is.
  // Its luminosity follows from those two (Stefan–Boltzmann), not the other way round.
  teffK: HZ.SOLAR_TEFF_K,
  radiusSolar: 1,
  distanceAU: 1,
  ageGyr: HZ.SUN_AGE_GYR,
  evolution: false,
  speed: SPEED_RANGE.default, // overall animation speed multiplier
});

/** Display settings – remembered per visitor, see ../../lib/prefs.js. The scene opens on the planet
 *  alone; the zone lights up when it is switched on, or by itself in the view that is about it. */
const VIEW_DEFAULTS = Object.freeze({
  showZone: false,
  showZoneSurface: false, // the band in the plane of the orbit
  showZoneShell: false, // the zone as the volume it is
  showTempLabels: true,
  showGrid: false,
  tempUnit: 'celsius', // 'both' | 'kelvin' | 'celsius' – for the star and the planet alike
  starScale: STAR_SCALE_RANGE.default, // how far the star's disc is drawn larger than life (display only)
  trueScale: false,
  cameraMode: 'follow',
});

const fmt = (v, digits, min = digits) => formatNumber(v, { maximumFractionDigits: digits, minimumFractionDigits: min });

export default function mount(container, meta) {
  const viewPrefs = createViewPrefs(meta.id, VIEW_DEFAULTS);
  const state = { ...DEFAULTS, ...viewPrefs.values, playing: false, angle: Math.PI * 0.15 };
  if (!TEMP_UNITS.includes(state.tempUnit)) state.tempUnit = VIEW_DEFAULTS.tempUnit;
  state.starScale = Number.isFinite(state.starScale) ? clamp(state.starScale, STAR_SCALE_RANGE.min, STAR_SCALE_RANGE.max) : VIEW_DEFAULTS.starScale;
  if (!CAMERA_MODES.includes(state.cameraMode)) state.cameraMode = VIEW_DEFAULTS.cameraMode;
  const disposers = [];

  const viewport = el('div', 'lp-sim__viewport');
  container.append(viewport);
  const sim = createScene({
    container: viewport,
    cameraPosition: [0, 22, 30],
    near: 0.01,
    far: 5000,
    background: 0x000000,
    controls: { minDistance: 1e-6, maxDistance: 400 },
    hdr: { glare: 0.06, spread: 0.72, exposure: 1, vignette: 0.16 },
  });
  const { scene, camera, renderer, controls } = sim;
  const canvas = renderer.domElement;
  // one finger on the planet moves it, so two fingers turn the view as well as zoom, wherever they land
  controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE;
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;

  // the planet's axis leans towards +x: with the March equinox there, the sky stands the way it does over Earth
  const sky = addSky(sim, { frame: 'ecliptic', equinox: -Math.PI / 2 });
  const star = createStar(scene);
  const planet = createPlanet(sim);
  scene.add(planet.group);
  const plane = createOrbitPlane(sim, { unit: AU_UNITS });
  scene.add(plane.group);

  const planetPos = new THREE.Vector3();
  let starRadius = 1; // as drawn, scene units
  let starFactor = 1; // how much larger than life that is
  let planetFactor = 1;
  const planetBody = { position: planetPos, radius: () => planet.radius };
  const starBody = { position: STAR_CENTRE, radius: () => starRadius };
  const starTag = new THREE.Vector3(); // see placeStarTag()
  let starTagRadius = 0;
  star.setOccluders([{ position: planetPos, get radius() { return planet.radius; } }]);

  // --- derived model ---------------------------------------------------------------------------------
  let model = derive();
  function derive() {
    const now = state.evolution ? HZ.sunAtAge(state.ageGyr) : HZ.starFromTeffRadius(state.teffK, state.radiusSolar);
    // both zone edges follow the star's temperature, not only its luminosity (Kopparapu et al. 2014)
    const zone = HZ.zoneEdgesAU(now.luminosity, now.teffK);
    const teqK = HZ.equilibriumTemperatureK(now.luminosity, state.distanceAU);
    return {
      star: now,
      zone,
      edgeTemps: HZ.edgeTemperaturesK(now.teffK),
      teqK,
      status: HZ.classify(teqK, now.teffK),
      mix: HZ.stateMix(teqK, now.teffK),
      type: HZ.spectralType(now.teffK),
      insolation: HZ.insolation(now.luminosity, state.distanceAU),
      periodYears: HZ.orbitalPeriodYears(state.distanceAU, now.massSolar),
      apparentDiameterDeg: HZ.angularDiameterDeg(now.radiusSolar, state.distanceAU),
      luminosityClass: HZ.luminosityClass(now.radiusSolar, now.teffK),
      inflation: HZ.inflationFactor(now.radiusSolar, now.teffK),
      // a star like the Sun, at whatever age – what the evolution track describes
      isSunLike: state.evolution || (Math.abs(now.teffK / HZ.SOLAR_TEFF_K - 1) < 0.004 && Math.abs(now.radiusSolar - 1) < 0.01),
    };
  }
  const isEarthOrbit = () => Math.abs(state.distanceAU - 1) < 0.005 && model.isSunLike;
  const sunToday = HZ.sunAtAge(HZ.SUN_AGE_GYR);
  const todayZone = HZ.zoneEdgesAU(sunToday.luminosity, sunToday.teffK);
  const showsToday = () => state.showZone && state.evolution && Math.abs(state.ageGyr - HZ.SUN_AGE_GYR) > 0.03;

  /** Temperature in the visitor's chosen unit(s), with a true minus sign and without "−0". */
  function formatTemp(kelvin) {
    const number = (v) => fmt(Math.round(v) + 0, 0).replace('-', '−');
    const k = `${number(kelvin)} ${t('units.kelvin')}`;
    const c = `${number(kelvin - 273.15)} ${t('units.celsius')}`;
    if (state.tempUnit === 'kelvin') return k;
    if (state.tempUnit === 'celsius') return c;
    return `${k} · ${c}`;
  }
  const formatFactor = (factor) => fmt(factor, factor < 9.95 && factor > 1.02 ? 1 : 0);
  const formatDistance = (au) => `${fmt(au, 2)} ${t('units.au')}`;

  // --- the scene -------------------------------------------------------------------------------------
  const inward = new THREE.Vector3(); // from the planet to the star
  const seenFrom = new THREE.Vector3();
  let bandLevel = 0; // the zone lights up and goes out softly
  let shellLevel = 0;
  let stillFor = 0; // seconds without any motion
  let held = false; // the visitor has a hand on the view
  // more than all of it, but the views past the star show only the part around the planet, as the rest would cross the star
  const orbitArcGoal = () => (PAST_STAR.includes(state.cameraMode) ? 1.3 : 7);
  let orbitArc = orbitArcGoal();

  /** Sizes of the two bodies: enlarged, true, or on the way from one to the other. */
  function updateSizes() {
    const { k } = trueScale;
    planetFactor = mixLog(PLANET_EXAGGERATION, 1, k);
    planet.setRadius(PLANET_TRUE_RADIUS * planetFactor);
    const wanted = STAR_TRUE_UNIT_RADIUS * model.star.radiusSolar;
    starRadius = Math.min(wanted * mixLog(state.starScale, 1, k), Math.max(wanted, state.distanceAU * AU_UNITS * STAR_ORBIT_SHARE));
    starFactor = starRadius / wanted;
    star.starMesh.scale.setScalar(starRadius);
  }

  /** What depends on the model, but not on the moment: colours, climate, words. */
  function applyModel() {
    const { teffK } = model.star;
    const u = star.starMaterial.uniforms;
    u.uTeff.value = teffK;
    u.uColor.value.setRGB(...HZ.starColorRGB(teffK), THREE.SRGBColorSpace);
    u.uContrast.value = clamp(0.3 + (4500 - teffK) / 7000, 0.26, 0.55);
    // cooler stars are more heavily spotted; M dwarfs are flare stars
    u.uSpots.value = clamp((7200 - teffK) / 4200, 0.1, 1);
    u.uFlare.value = HZ.smoothstep(4300, 3300, teffK);
    planet.setClimate(climateFor(model));
    updateTexts();
  }

  function updateTexts() {
    labels.planet.text = t(`${KEYS}.planet.${isEarthOrbit() ? 'earth' : 'name'}`);
    labels.planet.color = STATE_COLORS[model.status];
    labels.planet.detail = state.showTempLabels ? `${formatTemp(model.teqK)} ${t(`${KEYS}.planet.noGreenhouse`)}` : '';
    labels.star.text = t(`${KEYS}.star.${model.isSunLike ? 'sun' : 'name'}`);
    labels.star.detail = state.showTempLabels ? `${formatTemp(model.star.teffK)} · ${model.type}` : '';
    const digits = model.zone.outer < 0.2 ? 3 : 2;
    labels.inner.text = `${fmt(model.zone.inner, digits)} ${t('units.au')}`;
    labels.outer.text = `${fmt(model.zone.outer, digits)} ${t('units.au')}`;
  }

  /** Push the moment into the scene graph: positions, light, the plane. */
  function updateScene(dt = 0) {
    updateSizes();
    const d = state.distanceAU * AU_UNITS;
    planetPos.set(d * Math.cos(state.angle), 0, -d * Math.sin(state.angle));
    planet.group.position.copy(planetPos);
    planet.setLight(inward.copy(planetPos).normalize().negate(), model.star.teffK, model.insolation);

    const band = state.showZone && state.showZoneSurface ? 1 : 0;
    const shell = state.showZone && state.showZoneShell ? 1 : 0;
    const k = dt > 0 && !sim.reducedMotion ? 1 - Math.exp(-dt / 0.28) : 1; // without motion no further frames would finish the fade
    bandLevel = Math.abs(band - bandLevel) < 0.004 ? band : bandLevel + (band - bandLevel) * k;
    shellLevel = Math.abs(shell - shellLevel) < 0.004 ? shell : shellLevel + (shell - shellLevel) * k;
    orbitArc += (orbitArcGoal() - orbitArc) * k;
    plane.set({
      planet: planetPos, starRadius, planetRadius: planet.radius, zone: model.zone, today: showsToday() ? todayZone : null,
      band: bandLevel, shell: shellLevel, grid: state.showGrid ? 1 : 0, arc: orbitArc,
    });
    const named = state.showZone && (state.showZoneSurface || state.showZoneShell);
    labels.zone.visible = named;
    labels.today.visible = showsToday();
    // where the zone is lit, its own two numbers say enough
    labels.grid.forEach((label, i) => {
      label.visible = state.showGrid && (!named || GRID_LABEL_AU[i] > model.zone.outer * 1.1);
    });
  }

  /** Have the zone, the shell and the orbit line finished fading in or out? */
  const settled = () => bandLevel % 1 === 0 && shellLevel % 1 === 0 && Math.abs(orbitArc - orbitArcGoal()) < 0.01;

  /** What follows the camera: clipping planes, how close it may get, how bright the sky is. */
  function updateOptics() {
    const toPlanet = camera.position.distanceTo(planetPos) - planet.radius;
    const toStar = camera.position.length() - starRadius;
    const near = clamp(0.25 * Math.min(toPlanet, toStar), 1e-5, 2);
    if (Math.abs(camera.near / near - 1) > 0.15) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    // whatever the view turns around must not swallow the camera
    if (controls.target.distanceTo(planetPos) < planet.radius * 4) controls.minDistance = planet.radius * 1.12;
    else if (controls.target.length() < starRadius * 2) controls.minDistance = starRadius * 1.25;
    else controls.minDistance = 0.02;
    if (flight.active) controls.minDistance = 1e-6;
    // an exposure made for the bright disc of the star leaves nothing of the night sky, and through the
    // telescope of the views past the star its stars would race past while the camera rides along
    const sunlitGlobe = clamp(planet.radius / Math.max(toPlanet + planet.radius, 1e-9) * 3, 0, 1);
    sky.brightness = (1 - 0.35 * sunlitGlobe) * (1 - 0.96 * star.filter) * HZ.smoothstep(3, 26, camera.fov);
    planet.setPhase(seenFrom.copy(camera.position).sub(planetPos).normalize().dot(inward));
    // beside the bright disc of the star's own view, the planet on the far side of its orbit is a burnt-out
    // dot that crawls behind it. It comes and goes where the orbit is out of the picture.
    const far = state.cameraMode === 'star' && !flight.active && planetPos.dot(camera.position) < 0 && camera.position.length() < planetPos.length();
    planet.group.visible = labels.planet.visible = !far;
    placeStarTag();
    // these labels wait for the end of a flight, so that they find the best places for the picture that
    // stays; from far away the numbers of the zone's edges would only crowd those of the grid
    labels.star.visible = !flight.active;
    labels.inner.visible = labels.outer.visible = labels.zone.visible && !flight.active
      && model.zone.outer * AU_UNITS * pixelsPerUnit(camera.position.length()) > (state.showGrid ? 230 : 100);
    if (planet.prepare()) sim.requestRender();
  }
  /**
   * Where the star's label belongs: beside the disc – or, when the disc is so large that its centre lies
   * near the edge or outside, on the limb that is in the picture. With the star behind the camera it is a
   * place just outside the picture on that side, so the label waits at the edge and points to it.
   */
  function placeStarTag() {
    const v = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const at = starTag.copy(STAR_CENTRE).applyMatrix4(camera.matrixWorldInverse);
    const aside = Math.hypot(at.x, at.y);
    starTagRadius = 0;
    if (-at.z < 0.2 * aside) {
      at.z = -0.2 * aside;
      at.y = clamp(at.y, 0.35 * v * at.z, -0.35 * v * at.z); // clear of the lines in the lower corner
      const outside = -1.4 * v * camera.aspect * at.z; // a star straight below or behind would end up in the picture otherwise
      if (Math.abs(at.x) < outside) at.x = at.x > 0 ? outside : -outside;
    } else if (starRadius / -at.z / v > 0.45 && aside / -at.z / v > 0.4) {
      const lift = Math.min(0.42, (0.5 * v * -at.z) / starRadius); // off the line to the planet, but still in the picture
      const turn = Math.atan2(-at.y, -at.x) + lift * (Math.abs(at.x) > Math.abs(at.y) ? Math.sign(-at.x) : 1);
      const pixel = (-at.z * v * 2) / Math.max(canvas.clientHeight, 1);
      at.x += Math.cos(turn) * (starRadius + 64 * pixel); // half the width of the text, and a little air
      at.y += Math.sin(turn) * (starRadius + 16 * pixel);
    } else starTagRadius = starRadius;
    at.applyMatrix4(camera.matrixWorld);
  }
  disposers.push(sim.onRender(updateOptics));

  function refresh() {
    wake();
    model = derive();
    applyModel();
    updateScene();
    ride();
    updateReadouts();
    scale.refresh();
    sim.requestRender();
  }

  // --- true scale ------------------------------------------------------------------------------------
  // created below, once the panel exists; the sizes are needed before that
  let scale = { refresh() {} };
  const trueScale = { k: state.trueScale ? 1 : 0 };
  function setTrueScale(on, { animate = true, persist = true } = {}) {
    state.trueScale = !!on;
    if (persist) viewPrefs.set('trueScale', state.trueScale);
    panel.setTrueScale(state.trueScale);
    starScaleSlider.input.disabled = state.trueScale;
    starScaleRow.el.classList.toggle('is-disabled', state.trueScale);
    scale.set(state.trueScale, { animate });
    updateReadouts(true);
  }

  // --- labels ----------------------------------------------------------------------------------------
  const labelSet = createLabels(sim, viewport, { occluders: [planetBody, starBody], avoid: [starBody] });
  disposers.push(() => labelSet.dispose());
  const flat = new THREE.Vector3();
  /** A place on a ring in the orbital plane, seen from the camera: turn 0 = the near side, + = to the right. */
  const onRing = (radius, turn) => (target) => {
    flat.copy(camera.position).setY(0);
    if (flat.lengthSq() < 1e-9) flat.set(0, 0, 1);
    return target.copy(flat).normalize().applyAxisAngle(UP, turn).multiplyScalar(radius() * AU_UNITS);
  };
  const labels = {
    planet: labelSet.add({
      text: '', body: planetBody, ring: { size: 22, minPixels: 9 }, priority: 3, anchor: ['topRight', 'right', 'bottomRight', 'topLeft', 'left'],
      onClick: () => setCameraMode('follow', { announce: true }),
    }),
    star: labelSet.add({
      text: '', body: { position: starTag, radius: () => starTagRadius }, occluders: [planetBody],
      priority: 2, strong: false, anchor: ['bottom', 'right', 'left', 'top'], color: 0xffe9c8, edge: 'clamp',
      onClick: () => setCameraMode('star', { announce: true }),
    }),
    zone: labelSet.add({ textKey: `${KEYS}.zone.edges`, position: onRing(() => (model.zone.inner + model.zone.outer) / 2, -0.62), color: 0x9ff5bd, priority: 1 }),
    inner: labelSet.add({ text: '', position: onRing(() => model.zone.inner, 0.5), color: 0xc9f7b0, priority: 1, gap: 8, anchor: ['topLeft', 'bottomRight', 'top', 'bottom'] }),
    outer: labelSet.add({ text: '', position: onRing(() => model.zone.outer, 0.66), color: 0xa5e8f2, priority: 1, anchor: ['topLeft', 'bottomRight', 'top', 'bottom'] }),
    today: labelSet.add({ textKey: `${KEYS}.zone.today`, position: onRing(() => todayZone.outer, -1.1), color: 0x9ff5bd, muted: true, anchor: ['bottom', 'top'] }),
    grid: GRID_LABEL_AU.map((au) => labelSet.add({
      text: () => `${fmt(au, au % 1 ? 1 : 0)} ${t('units.au')}`, position: onRing(() => au, 0.9), color: 0xa7b4cc, muted: true, priority: -1, anchor: ['bottom', 'top'],
    })),
  };

  // --- camera ----------------------------------------------------------------------------------------
  /** Radius the system view has to show: the orbit, the zone while it is lit, and the star itself. */
  const reach = () => Math.max(state.distanceAU * AU_UNITS * 1.04, state.showZone ? model.zone.outer * AU_UNITS : 0, starRadius * 2.4);
  const canvasSize = new THREE.Vector2();
  /** Share of the picture's width that no panel covers – read from what the last layout has left behind, as it is asked for every frame. */
  function freeShare() {
    const { width } = renderer.getSize(canvasSize);
    const covered = parseFloat(container.style.getPropertyValue('--covered-right')) || 0;
    return clamp((1 - covered / width) / sim.viewScale, 0.3, 1);
  }
  const views = createViews({
    camera,
    free: freeShare,
    bodies: { planet: planetPos, planetRadius: () => planet.radius, starRadius: () => starRadius, reach, unit: AU_UNITS },
  });
  const POSES = Object.freeze({
    follow: views.planetView,
    pair: views.pairView,
    night: views.nightView,
    fit: () => views.systemView(),
    star: views.starView,
    overview: () => views.systemView(HZ.DISTANCE_RANGE_AU.max * AU_UNITS),
  });
  const flight = createFlight({
    camera, controls,
    reducedMotion: () => sim.reducedMotion,
    onFov(fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    },
  });
  const riding = () => RIDING_MODES.includes(state.cameraMode);

  /**
   * Riding along with the planet. Left alone the camera keeps the view's own pose; once the visitor
   * has taken hold of it, it keeps their angle and distance – measured in planet radii – and is
   * carried around with the planet.
   */
  let autopilot = true;
  const rodeFrom = new THREE.Vector3();
  let rodeAngle = 0;
  let rodeRadius = 1;
  function ride() {
    if (riding() && !flight.active) {
      if (autopilot) flight.to(POSES[state.cameraMode], 0);
      else {
        const turn = state.angle - rodeAngle;
        const grow = planet.radius / rodeRadius;
        for (const v of [camera.position, controls.target]) v.sub(rodeFrom).applyAxisAngle(UP, turn).multiplyScalar(grow).add(planetPos);
        // where the planet stands beside the middle of the picture, zooming in brings it there
        const zoom = camera.position.distanceTo(controls.target) / (rodeDistance * grow);
        if (Math.abs(zoom - 1) > 1e-6) {
          spot.copy(controls.target).sub(planetPos).multiplyScalar(zoom ** (zoom < 1 ? 1.7 : 1) - 1);
          camera.position.add(spot);
          controls.target.add(spot);
        }
      }
    } else if (state.cameraMode === 'star' && !flight.active && rodeStar !== starRadius) {
      camera.position.multiplyScalar(starRadius / rodeStar); // the star keeps its size on screen, the target is its centre
    }
    rodeFrom.copy(planetPos);
    rodeAngle = state.angle;
    rodeRadius = planet.radius;
    rodeDistance = camera.position.distanceTo(controls.target);
    rodeStar = starRadius;
  }
  let rodeStar = 1;
  let rodeDistance = 1;

  /**
   * The fit mode's re-frame, called when a gesture ends rather than while it runs, so the view does
   * not pump in and out under the visitor's finger. It keeps the direction the visitor has chosen.
   */
  function fitViewIfAuto(tolerance = FIT_TOLERANCE) {
    if (state.cameraMode !== 'fit' || flight.active) return;
    const dir = autopilot ? undefined : camera.position.clone().sub(controls.target).normalize();
    const ideal = views.systemView(reach(), { dir }).distance;
    const now = camera.position.distanceTo(controls.target);
    if (now < ideal * tolerance && now > ideal / tolerance) return;
    flight.to(() => views.systemView(reach(), { dir }), 0.9);
    wake();
  }

  let zoneLent = false; // the zone view switched the zone on, so leaving it switches it off again
  let gridLent = false; // … and so did the overview with the grid
  /** Without a word from the visitor the zone is lit exactly in the view that is about it. */
  function lendZone(on) {
    if (on === state.showZone || (!on && !zoneLent)) return;
    zoneLent = on;
    state.showZone = on;
    if (on && !state.showZoneShell) state.showZoneSurface = true;
    zoneToggle.setChecked(on, { silent: true });
    surfaceToggle.setChecked(state.showZoneSurface, { silent: true });
    syncZoneToggles();
  }

  function lendGrid(on) {
    if (on === state.showGrid || (!on && !gridLent)) return;
    gridLent = on;
    state.showGrid = on;
    gridToggle.setChecked(on, { silent: true });
  }

  function setCameraMode(mode, { fly = true, duration, announce = false } = {}) {
    state.cameraMode = CAMERA_MODES.includes(mode) ? mode : 'free';
    viewPrefs.set('cameraMode', state.cameraMode);
    lendZone(state.cameraMode === 'fit');
    lendGrid(false);
    wake();
    autopilot = true; // a mode always starts on its own framing again
    syncCameraButtons({ announce });
    scale.refresh();
    updateScene(1e-3);
    viewShift.sync();
    if (fly && POSES[state.cameraMode]) flight.to(POSES[state.cameraMode], duration);
    sim.requestRender();
  }
  /** The view ids of the header button and the panel – 'overview' is a wide shot, not a mode. */
  function selectCameraView(id, opts = {}) {
    if (id !== 'overview') {
      setCameraMode(id, opts);
      return;
    }
    setCameraMode('free', { fly: false });
    lendZone(true);
    lendGrid(true);
    updateScene(1e-3);
    panel.setCameraView('overview', opts);
    flight.to(POSES.overview, opts.duration);
  }

  // --- interaction: move the planet, change the star ---------------------------------------------------
  const pointer = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  const orbitPlane = new THREE.Plane(UP.clone(), 0);
  const spot = new THREE.Vector3();
  const seen = new THREE.Vector3();
  const scaleCard = createDistanceScale();
  container.append(scaleCard.el);
  disposers.push(() => scaleCard.dispose());

  /** Where a point lands on the canvas, in CSS pixels; z = distance in front of the camera. */
  function toScreen(world, out) {
    out.copy(world).applyMatrix4(camera.matrixWorldInverse);
    const depth = -out.z;
    out.applyMatrix4(camera.projectionMatrix);
    return out.set((out.x * 0.5 + 0.5) * canvas.clientWidth, (0.5 - out.y * 0.5) * canvas.clientHeight, depth);
  }
  const pixelsPerUnit = (depth) => (camera.projectionMatrix.elements[5] * canvas.clientHeight) / 2 / Math.max(depth, 1e-9);

  /**
   * Which body is under the pointer: 'planet' | 'star' | null. The planet is the small target and the
   * one the visitor means, so it wins wherever both could be hit – unless the star's disc hides it.
   */
  function pick(e) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const reachPx = e.pointerType === 'touch' ? HIT_PX.touch : HIT_PX.mouse;
    const away = (centre, radius) => {
      toScreen(centre, seen);
      if (seen.z <= 0) return { off: Infinity, depth: Infinity, disc: 0 };
      const disc = radius * pixelsPerUnit(Math.sqrt(Math.max(seen.z * seen.z - radius * radius, 1e-12)));
      return { off: Math.hypot(x - seen.x, y - seen.y), depth: seen.z, disc };
    };
    const p = away(planetPos, planet.radius);
    const s = away(STAR_CENTRE, starRadius);
    const onStar = s.off < Math.max(s.disc * 1.02, reachPx);
    if (planet.group.visible && p.off < Math.max(p.disc * 1.02, reachPx) && !(p.depth > s.depth && s.off < s.disc)) return 'planet';
    return onStar ? 'star' : null;
  }

  /** In a close-up the planet is the picture: a drag that starts on it turns the view. */
  function planetFillsView() {
    if (!CLOSE_UPS.includes(state.cameraMode)) return false;
    const free = viewShift.free();
    return 2 * planet.radius * pixelsPerUnit(camera.position.distanceTo(planetPos)) > LARGE_PLANET * Math.min(free.width, free.height);
  }

  function aim(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray.intersectPlane(orbitPlane, spot);
  }

  let grab = null; // what a drag needs to know about its beginning
  let dragTarget = null; // where the pointer wants the planet: { distanceAU, angle } – it eases there

  function startPlanetDrag(e) {
    const before = { distanceAU: state.distanceAU, angle: state.angle };
    dragTarget = { ...before };
    // is the orbit laid out before us, seen from well above it?
    const lookDown = Math.abs(camera.position.y) / Math.max(camera.position.distanceTo(planetPos), 1e-9);
    if (!riding() && lookDown > 0.2 && aim(e)) {
      grab = { before, offset: planetPos.clone().sub(spot) };
    } else {
      // the screen direction of "away from the star": seen past the star it is the one from disc to disc;
      // where it points at us, up means outwards
      const outward = planetPos.clone().normalize();
      const step = camera.position.distanceTo(planetPos) * 1e-3;
      const from = toScreen(planetPos, new THREE.Vector3());
      const to = toScreen(spot.copy(planetPos).addScaledVector(outward, step), new THREE.Vector3());
      const u = new THREE.Vector2(to.x - from.x, to.y - from.y);
      const centre = toScreen(STAR_CENTRE, new THREE.Vector3());
      if (centre.z > 0 && centre.z < from.z) u.set(from.x - centre.x, from.y - centre.y);
      else if (u.length() < 0.25 * step * pixelsPerUnit(from.z)) u.set(0, -1);
      u.normalize();
      grab = { before, u, x: e.clientX, y: e.clientY, travel: DRAG_SPAN * canvas.clientHeight, log: Math.log(state.distanceAU) };
    }
    scaleCard.show(true);
    updateScaleCard();
  }
  function movePlanet(e) {
    if (grab.offset) {
      if (!aim(e)) return;
      spot.add(grab.offset);
      dragTarget.distanceAU = clamp(Math.hypot(spot.x, spot.z) / AU_UNITS, HZ.DISTANCE_RANGE_AU.min, HZ.DISTANCE_RANGE_AU.max);
      dragTarget.angle = Math.atan2(-spot.z, spot.x);
    } else {
      const moved = (e.clientX - grab.x) * grab.u.x + (e.clientY - grab.y) * grab.u.y;
      grab.x = e.clientX;
      grab.y = e.clientY;
      const at = Math.exp(grab.log);
      const nearEdge = Math.min(Math.abs(at / model.zone.inner - 1), Math.abs(at / model.zone.outer - 1)) < EDGE_REACH;
      grab.log = clamp(grab.log + ((moved * DISTANCE_RATIO) / grab.travel) * (nearEdge ? EDGE_SLOWDOWN : 1),
        Math.log(HZ.DISTANCE_RANGE_AU.min), Math.log(HZ.DISTANCE_RANGE_AU.max));
      dragTarget.distanceAU = Math.exp(grab.log);
    }
    dragTarget.distanceAU = Math.round(dragTarget.distanceAU * 1000) / 1000;
    if (sim.reducedMotion) {
      stepPlanetDrag(Infinity); // no frames to ease over
      refresh();
    }
    sim.requestRender();
  }
  /** Move the planet a step towards the drag target; true while it moves, which holds its orbital motion back. */
  function stepPlanetDrag(dt) {
    if (!dragTarget) return false;
    const k = 1 - Math.exp(-dt / DRAG_EASE_S);
    const ratio = Math.log(dragTarget.distanceAU / state.distanceAU);
    const turn = Math.atan2(Math.sin(dragTarget.angle - state.angle), Math.cos(dragTarget.angle - state.angle)); // the short way round
    const landed = Math.abs(ratio) < 0.0008 && Math.abs(turn) < 0.0008;
    const was = model.status;
    state.distanceAU = landed || k >= 1 ? dragTarget.distanceAU : state.distanceAU * Math.exp(ratio * k);
    state.angle = landed || k >= 1 ? dragTarget.angle : state.angle + turn * k;
    if (landed && !grab) dragTarget = null;
    model = derive();
    if (model.status !== was) haptic(10); // over an edge of the zone
    syncDistance();
    return true;
  }
  function updateScaleCard() {
    scaleCard.set({
      zone: model.zone, distanceAU: state.distanceAU, status: model.status,
      text: formatDistance(state.distanceAU), detail: `${formatTemp(model.teqK)} · ${t(`${KEYS}.planet.${model.status}`)}`,
    });
  }

  /**
   * The star is dragged up and down, and that one axis moves the whole star: up towards hotter,
   * larger and brighter, down towards cooler, smaller and fainter, the way the types follow one
   * another along the main sequence. Its place relative to the main sequence stays fixed, so a giant
   * stays a giant while its type changes. Dragging leaves evolution mode.
   */
  function startStarDrag(e) {
    grab = {
      star: { teffK: state.teffK, radiusSolar: state.radiusSolar, evolution: state.evolution, playing: state.playing },
      y: e.clientY,
      log: Math.log10(model.star.teffK),
      inflation: model.inflation,
      pxPerDecade: clamp(canvas.clientHeight * STAR_DRAG_SPAN, STAR_DRAG_TRAVEL_PX.min, STAR_DRAG_TRAVEL_PX.max) / TEFF_DECADES,
    };
  }
  function moveStar(e) {
    const teffK = clamp(10 ** (grab.log - (e.clientY - grab.y) / grab.pxPerDecade), HZ.TEFF_RANGE_K.min, HZ.TEFF_RANGE_K.max);
    setStar(teffK, HZ.mainSequenceRadius(teffK) * grab.inflation);
  }

  function endDrag() {
    grab = null;
    scaleCard.show(false);
    if (sim.reducedMotion) dragTarget = null;
    if (!dragTarget) fitViewIfAuto(); // otherwise once the planet has settled
    sim.requestRender();
  }
  const drag = createObjectDrag({
    canvas, controls, pick,
    canDrag: (hit) => hit !== 'planet' || !planetFillsView(),
    onStart(e, hit) {
      wake();
      flight.stop();
      if (hit === 'planet') startPlanetDrag(e);
      else startStarDrag(e);
    },
    onMove(e, hit) {
      if (hit === 'planet') movePlanet(e);
      else moveStar(e);
    },
    onEnd: endDrag,
    onCancel(hit) {
      if (hit === 'planet') {
        Object.assign(state, grab.before);
        dragTarget = null;
        syncDistance();
      } else {
        const { teffK, radiusSolar, evolution, playing } = grab.star;
        Object.assign(state, { teffK, radiusSolar, evolution });
        if (playing) setPlaying(true);
      }
      grab = null;
      scaleCard.show(false);
      refresh();
      syncStarSliders();
      syncPresetButtons();
    },
    // a tap on something small and far away flies there
    onTap(_e, hit) {
      if (hit === 'planet' && state.cameraMode !== 'follow') setCameraMode('follow', { announce: true });
      else if (hit === 'star' && state.cameraMode !== 'star') setCameraMode('star', { announce: true });
    },
  });
  disposers.push(() => drag.dispose());

  // --- animation -------------------------------------------------------------------------------------
  function frame(dt) {
    // one slider scales scene time, so planet spin, orbit, stellar evolution and the surfaces stay in step
    const sdt = dt * state.speed;
    let changed = false;
    if (state.playing) {
      const next = state.ageGyr + sdt * EVOLUTION_GYR_PER_SECOND;
      state.ageGyr = Math.min(next, HZ.MAX_AGE_GYR);
      if (next >= HZ.MAX_AGE_GYR) setPlaying(false);
      ageSlider.setValue(state.ageGyr, { silent: true });
      model = derive();
      changed = true;
    }
    // the drag eases on real time – it is the visitor's hand, not scene time – and holds the orbit still
    const settling = !!dragTarget;
    if (stepPlanetDrag(dt)) {
      changed = true;
      if (scaleCard.shown) updateScaleCard();
      if (settling && !dragTarget) fitViewIfAuto();
    } else if (!grab) {
      const limit = riding() ? MAX_RIDING_SPEED : MAX_ANGULAR_SPEED;
      state.angle = (state.angle + Math.min(limit, (2 * Math.PI) / (model.periodYears * SECONDS_PER_ORBIT_YEAR)) * sdt) % (Math.PI * 2);
    }
    if (changed) applyModel();
    star.starMaterial.uniforms.uTime.value += sdt;
    updateScene(dt);
    const changing = planet.update(sdt, dt);
    // while evolution runs there is no pointer to wait for, so the fit mode follows the growing zone
    if (state.playing && !grab) fitViewIfAuto(FIT_TOLERANCE_PLAYING);
    flight.step(dt); // camera work is interface motion, not scene time
    ride();
    updateReadouts();
    // at 0× speed the loop rests as soon as nothing moves any more
    const busy = state.speed > 0 || changing || flight.active || held || grab || dragTarget || !settled();
    stillFor = busy ? 0 : stillFor + dt;
    if (stillFor > REST_SECONDS) sim.setPaused(true);
  }
  sim.onFrame(frame);
  function wake() {
    stillFor = 0;
    if (sim.paused) sim.setPaused(false);
  }

  const onControlsEnd = () => {
    held = false;
    scale.refresh(); // from another angle it may no longer be the view past the star
  };
  const onControlsStart = () => {
    held = true;
    wake();
    autopilot = false; // the view keeps the visitor's own angle from here on
    flight.stop();
  };
  controls.addEventListener('start', onControlsStart);
  controls.addEventListener('end', onControlsEnd);
  // a rotated phone or a resized window changes what fits on screen
  const frameObserver = new ResizeObserver(() => reframe());
  frameObserver.observe(viewport);
  function reframe() {
    if (!autopilot || flight.active) return;
    if (POSES[state.cameraMode]) flight.to(POSES[state.cameraMode], 0);
    sim.requestRender();
  }
  disposers.push(() => {
    controls.removeEventListener('start', onControlsStart);
    controls.removeEventListener('end', onControlsEnd);
    frameObserver.disconnect();
  });

  // --- state setters ---------------------------------------------------------------------------------
  /** Leaving evolution mode: the star stays where the Sun's track had put it. */
  function leaveEvolution() {
    if (!state.evolution) return;
    state.teffK = model.star.teffK;
    state.radiusSolar = model.star.radiusSolar;
    state.evolution = false;
    setPlaying(false);
  }
  /**
   * The star's two physical controls. Temperature is bounded by the range Kopparapu's flux
   * limits are fitted over; the radius by what that temperature allows – never less than half
   * the main-sequence radius, never so large that the zone leaves the scene (see radiusRangeFor).
   */
  function setStar(teffK, radiusSolar) {
    leaveEvolution();
    state.teffK = clamp(teffK, HZ.TEFF_RANGE_K.min, HZ.TEFF_RANGE_K.max);
    const range = HZ.radiusRangeFor(state.teffK);
    state.radiusSolar = clamp(radiusSolar, range.min, range.max);
    refresh(); // the sliders quote the model (spectral type, luminosity class), so recompute it first
    syncStarSliders();
    syncPresetButtons();
  }
  const setTemperature = (teffK) => setStar(teffK, state.radiusSolar);
  const setRadius = (radiusSolar) => setStar(state.teffK, radiusSolar);
  /** Put the star back on the main sequence, keeping its temperature. */
  const setMainSequence = () => setStar(state.teffK, HZ.mainSequenceRadius(state.teffK));
  /** The main-sequence star of this luminosity – what the presets and the reset button set. */
  function setLuminosity(L) {
    const ms = HZ.mainSequenceStar(clamp(L, HZ.LUMINOSITY_RANGE.min, HZ.LUMINOSITY_RANGE.max));
    setStar(ms.teffK, ms.radiusSolar);
  }
  function setAge(age) {
    state.ageGyr = clamp(age, 0, HZ.MAX_AGE_GYR);
    state.evolution = true;
    ageSlider.setValue(state.ageGyr, { silent: true });
    refresh();
    syncStarSliders(); // both follow the Sun's track while it runs
    syncPresetButtons();
  }
  function setPlaying(v) {
    wake();
    state.playing = v;
    if (v) {
      state.evolution = true;
      if (state.ageGyr >= HZ.MAX_AGE_GYR - 1e-6) state.ageGyr = 0;
      syncPresetButtons();
    }
    syncPlayButton();
  }
  function setSpeed(multiplier, { silent = false } = {}) {
    state.speed = clamp(multiplier, SPEED_RANGE.min, SPEED_RANGE.max);
    wake();
    if (!silent) speedSlider.setValue(state.speed, { silent: true });
  }
  function setDistance(dAU) {
    dragTarget = null;
    state.distanceAU = clamp(dAU, HZ.DISTANCE_RANGE_AU.min, HZ.DISTANCE_RANGE_AU.max);
    syncDistance();
    refresh();
  }
  /** How far the disc is drawn larger than the star really is – display only, no physics depends on it. */
  function setStarScale(factor, { persist = true } = {}) {
    state.starScale = clamp(factor, STAR_SCALE_RANGE.min, STAR_SCALE_RANGE.max);
    starScaleSlider.setValue(Math.log10(state.starScale), { silent: true });
    if (persist) viewPrefs.set('starScale', state.starScale);
    refresh();
  }
  function setTempUnit(unit) {
    if (!TEMP_UNITS.includes(unit)) return;
    state.tempUnit = unit;
    viewPrefs.set('tempUnit', unit);
    unitSwitch.set(unit);
    updateTexts();
    updateReadouts(true);
    sim.requestRender();
  }

  // --- panel -----------------------------------------------------------------------------------------
  /** Share of the canvas height each picture needs, for the part of the screen a panel or sheet leaves free. */
  function span() {
    const upright = layoutMode() === 'sheet';
    if (RIDING_MODES.includes(state.cameraMode)) return upright ? 0.86 : 0.8;
    if (state.cameraMode === 'star') return upright ? 0.62 : 0.86;
    return upright ? 0.7 : 0.8;
  }
  const viewShift = createPanelShift({ sim, viewport, span });
  disposers.push(viewShift.dispose);
  const panel = createPanel({
    onToggle: () => viewShift.sync(),
    onReset: resetAll,
    camera: { views: CAMERA_VIEWS, onSelect: (id) => selectCameraView(id) },
    scale: { active: state.trueScale, onChange: (on) => setTrueScale(on) },
  });

  // the planet's distance up front: a logarithmic scale, so that every star's zone is wide enough to aim at
  const distanceSlider = createSlider({
    labelKey: `${KEYS}.planet.distance`,
    min: 0,
    max: 1,
    step: 0.001,
    value: scalePlace(state.distanceAU),
    snapTo: scalePlace(DEFAULTS.distanceAU),
    format: () => formatDistance(state.distanceAU),
    onChange(place) {
      dragTarget = null;
      state.distanceAU = Math.abs(place - scalePlace(1)) < 6e-4 ? 1 : Math.round(distanceAt(place) * 1000) / 1000;
      syncDistance();
      refresh();
    },
  });
  const climateStrip = createClimateStrip();
  distanceSlider.el.append(climateStrip.el);
  function syncDistance() {
    distanceSlider.setValue(scalePlace(state.distanceAU), { silent: true });
  }
  distanceSlider.input.addEventListener('change', () => fitViewIfAuto());
  const distanceRow = createControlRow(distanceSlider, createResetButton({
    onClick: () => {
      setDistance(DEFAULTS.distanceAU);
      fitViewIfAuto();
    },
  }));

  const presetRow = el('div', 'lp-presets lp-presets--tight', { role: 'group' });
  bindAttr(presetRow, { 'aria-label': `${KEYS}.star.presets` });
  const presetButtons = HZ.STAR_PRESETS.map((preset) => {
    const btn = createButton({
      labelKey: `${KEYS}.star.preset${preset.id}`,
      ariaKey: `${KEYS}.star.preset${preset.id}Aria`,
      onClick: () => {
        setLuminosity(preset.luminosity);
        fitViewIfAuto();
      },
    });
    btn.el.classList.add('lp-presets__btn');
    const swatch = el('span', 'lp-presets__swatch', { 'aria-hidden': 'true' });
    const [r, g, b] = HZ.starColorRGB(HZ.mainSequenceStar(preset.luminosity).teffK);
    swatch.style.background = `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
    btn.el.prepend(swatch);
    presetRow.append(btn.el);
    return { preset, el: btn.el };
  });
  function syncPresetButtons() {
    for (const { preset, el: btn } of presetButtons) {
      // a preset is a main-sequence star, so both controls have to match it
      const ms = HZ.mainSequenceStar(preset.luminosity);
      const active = !state.evolution
        && Math.abs(Math.log10(state.teffK / ms.teffK)) < 0.002
        && Math.abs(Math.log10(state.radiusSolar / ms.radiusSolar)) < 0.005;
      btn.setAttribute('aria-pressed', String(active));
    }
  }
  // The star's two physical controls, the same pair the drag gesture moves: how hot it is
  // (its spectral type) and how large it is. Its luminosity follows from both and is a readout.
  const teffSlider = createSlider({
    labelKey: `${KEYS}.star.temperatureControl`,
    min: Math.log10(HZ.TEFF_RANGE_K.min),
    max: Math.log10(HZ.TEFF_RANGE_K.max),
    step: 0.001,
    value: Math.log10(state.teffK),
    format: (v) => `${formatTemp(10 ** v)} · ${HZ.spectralType(10 ** v)}`,
    onChange: (v) => setTemperature(10 ** v),
  });
  teffSlider.input.addEventListener('change', () => fitViewIfAuto());
  const teffRow = createControlRow(teffSlider, createResetButton({
    onClick: () => {
      setTemperature(DEFAULTS.teffK);
      fitViewIfAuto();
    },
  }));
  const radiusSlider = createSlider({
    labelKey: `${KEYS}.star.radiusControl`,
    min: Math.log10(HZ.RADIUS_RANGE_SOLAR.min),
    max: Math.log10(HZ.RADIUS_RANGE_SOLAR.max),
    step: 0.002,
    value: Math.log10(state.radiusSolar),
    format: (v) => `${fmt(10 ** v, 2)} ${t('units.solarRadius')} · ${t(`${KEYS}.star.classes.${model.luminosityClass}`)}`,
    onChange: (v) => setRadius(10 ** v),
  });
  radiusSlider.input.addEventListener('change', () => fitViewIfAuto());
  const mainSequenceBtn = createResetButton({
    labelKey: `${KEYS}.star.backToMainSequence`,
    onClick: () => {
      setMainSequence();
      fitViewIfAuto();
    },
  });
  const radiusRow = createControlRow(radiusSlider, mainSequenceBtn);
  /**
   * Both star sliders, refreshed from the current model – so they also follow the star while
   * evolution mode drives it. The radius a star may take depends on its temperature, so that
   * slider's own bounds move with it: a hot star runs into the scene's luminosity ceiling long
   * before a red one does.
   */
  function syncStarSliders() {
    const { teffK, radiusSolar } = model.star;
    const range = HZ.radiusRangeFor(teffK);
    teffSlider.setValue(Math.log10(teffK), { silent: true });
    radiusSlider.input.min = String(Math.log10(range.min));
    radiusSlider.input.max = String(Math.log10(range.max));
    radiusSlider.setValue(Math.log10(radiusSolar), { silent: true });
    mainSequenceBtn.el.disabled = Math.abs(Math.log10(model.inflation)) < 0.01;
  }

  const ageSlider = createSlider({
    labelKey: `${KEYS}.evolution.age`,
    min: 0,
    max: HZ.MAX_AGE_GYR,
    step: 0.01,
    value: state.ageGyr,
    format: (v) => `${fmt(v, 2)} ${t('units.gigayears')}${Math.abs(v - HZ.SUN_AGE_GYR) < 0.03 ? ` (${t(`${KEYS}.evolution.today`)})` : ''}`,
    onChange: (v) => {
      setPlaying(false);
      setAge(v);
    },
  });
  ageSlider.input.addEventListener('change', () => fitViewIfAuto());
  const playBtn = createButton({ labelKey: `${KEYS}.evolution.play`, icon: '▶', variant: 'primary', compact: true, onClick: () => setPlaying(!state.playing) });
  function syncPlayButton() {
    playBtn.setIcon(state.playing ? '⏸' : '▶');
    playBtn.setLabel(state.playing ? `${KEYS}.evolution.pause` : `${KEYS}.evolution.play`);
    playBtn.el.setAttribute('aria-pressed', String(state.playing));
  }
  const todayBtn = createResetButton({
    labelKey: `${KEYS}.evolution.resetToday`,
    onClick: () => {
      setPlaying(false);
      setAge(HZ.SUN_AGE_GYR);
    },
  });
  const ageRow = createControlRow(ageSlider, playBtn, todayBtn);

  const view = createViewToggles({ state, prefs: viewPrefs, defaults: VIEW_DEFAULTS, onChange: refresh });
  // the zone toggle owns two sub-toggles (flat band / 3D shell) so either representation can be shown alone
  const zoneToggle = view.toggle('showZone', `${KEYS}.view.zone`, (on) => {
    zoneLent = false; // now it is the visitor's own choice
    if (on && !state.showZoneSurface && !state.showZoneShell) {
      // switching the zone on with both representations off would show nothing – bring the band back
      state.showZoneSurface = true;
      viewPrefs.set('showZoneSurface', true);
      surfaceToggle.setChecked(true, { silent: true });
    }
    syncZoneToggles();
    updateScene(1e-3);
    refreshZone();
  });
  const surfaceToggle = view.toggle('showZoneSurface', `${KEYS}.view.zoneSurface`, () => refreshZone());
  const shellToggle = view.toggle('showZoneShell', `${KEYS}.view.zoneShell`, () => refreshZone());
  surfaceToggle.el.classList.add('lp-toggle--sub');
  shellToggle.el.classList.add('lp-toggle--sub');
  function refreshZone() {
    wake();
    if (sim.reducedMotion) updateScene();
    updateReadouts(true);
    fitViewIfAuto(); // the zone joins or leaves what has to fit on screen
    sim.requestRender();
  }
  function syncZoneToggles() {
    surfaceToggle.input.disabled = shellToggle.input.disabled = !state.showZone;
  }
  const tempToggle = view.toggle('showTempLabels', `${KEYS}.view.tempLabels`);
  const unitSwitch = createSegmented({
    labelKey: `${KEYS}.view.tempUnit`,
    value: state.tempUnit,
    options: [
      { id: 'kelvin', labelKey: `${KEYS}.view.unitKelvin`, ariaKey: `${KEYS}.view.unitKelvinAria` },
      { id: 'celsius', labelKey: `${KEYS}.view.unitCelsius`, ariaKey: `${KEYS}.view.unitCelsiusAria` },
      { id: 'both', labelKey: `${KEYS}.view.unitBoth`, ariaKey: `${KEYS}.view.unitBothAria` },
    ],
    onChange: setTempUnit,
  });
  const gridToggle = view.toggle('showGrid', `${KEYS}.view.grid`, () => {
    gridLent = false;
    refresh();
  });
  const starScaleSlider = createSlider({
    labelKey: `${KEYS}.view.starSize`,
    min: Math.log10(STAR_SCALE_RANGE.min),
    max: Math.log10(STAR_SCALE_RANGE.max),
    step: 0.005,
    value: Math.log10(state.starScale),
    format: (v) => `${formatFactor(10 ** v)}${t('units.times')}`,
    onChange: (v) => setStarScale(10 ** v, { persist: false }),
  });
  starScaleSlider.input.addEventListener('change', () => {
    viewPrefs.set('starScale', state.starScale);
    fitViewIfAuto();
  });
  const starScaleRow = createControlRow(starScaleSlider, createResetButton({
    onClick: () => {
      setStarScale(VIEW_DEFAULTS.starScale);
      fitViewIfAuto();
    },
  }));
  const starScaleNote = bindText(el('p', 'lp-section__note'), `${KEYS}.view.starSizeNote`);
  const speedSlider = createSlider({
    labelKey: `${KEYS}.view.speed`,
    min: SPEED_RANGE.min,
    max: SPEED_RANGE.max,
    step: SPEED_RANGE.step,
    value: state.speed,
    format: (v) => `${fmt(v, 1)}${t('units.times')}`,
    onChange: (v) => setSpeed(v, { silent: true }),
  });
  const speedRow = createControlRow(speedSlider, createResetButton({ onClick: () => setSpeed(DEFAULTS.speed) }));
  const speedNote = bindText(el('p', 'lp-section__note'), `${KEYS}.view.speedNote`);

  const cameraRow = el('div', 'lp-presets lp-presets--3 lp-presets--compact', { role: 'group' });
  bindAttr(cameraRow, { 'aria-label': `${KEYS}.view.camera` });
  const cameraButtons = CAMERA_VIEWS.map(({ id, labelKey }) => {
    const btn = createButton({ labelKey, ariaKey: `${labelKey}Aria`, onClick: () => selectCameraView(id) });
    btn.el.classList.add('lp-presets__btn');
    cameraRow.append(btn.el);
    return { id, el: btn.el };
  });
  function syncCameraButtons({ announce = false } = {}) {
    for (const { id, el: btn } of cameraButtons) btn.setAttribute('aria-pressed', String(id === state.cameraMode));
    panel.setCameraView(state.cameraMode, { announce });
    bindText(viewHint, `${KEYS}.hints.${VIEW_HINTS.includes(state.cameraMode) ? state.cameraMode : 'system'}`);
  }

  /** The panel header's reset: the simulation's parameters and the display settings alike. Returns the way back. */
  function resetAll() {
    const before = { ...state };
    const lent = [zoneLent, gridLent];
    apply({ ...DEFAULTS, ...VIEW_DEFAULTS, playing: false, angle: state.angle });
    return () => {
      [zoneLent, gridLent] = lent;
      apply(before);
    };
  }
  function apply(next) {
    setPlaying(false);
    dragTarget = null;
    const { trueScale: real, cameraMode, playing } = next;
    Object.assign(state, next, { trueScale: state.trueScale, cameraMode: state.cameraMode, playing: false });
    for (const [name, toggle] of Object.entries({ showZone: zoneToggle, showZoneSurface: surfaceToggle, showZoneShell: shellToggle, showTempLabels: tempToggle, showGrid: gridToggle })) {
      viewPrefs.set(name, state[name] && !(name === 'showZone' && zoneLent) && !(name === 'showGrid' && gridLent));
      toggle.setChecked(state[name], { silent: true });
    }
    syncZoneToggles();
    syncDistance();
    ageSlider.setValue(state.ageGyr, { silent: true });
    speedSlider.setValue(state.speed, { silent: true });
    setTempUnit(state.tempUnit);
    setStarScale(state.starScale);
    syncStarSliders();
    syncPresetButtons();
    if (playing) setPlaying(true);
    if (real !== state.trueScale) setTrueScale(real);
    // last, so the camera lands on the scene the rest has just rebuilt
    setCameraMode(cameraMode);
  }

  const moreControls = createCollapsibleSection({ titleKey: `${KEYS}.sections.more`, open: false });
  moreControls.add(bindText(el('p', 'lp-subheading'), `${KEYS}.sections.evolution`), ageRow);
  if (sim.reducedMotion) moreControls.add(createNotice({ textKey: 'motion.reducedNotice' }));
  moreControls.add(
    bindText(el('p', 'lp-subheading'), `${KEYS}.sections.view`),
    cameraRow, zoneToggle, surfaceToggle, shellToggle, tempToggle, unitSwitch, gridToggle,
    starScaleRow, starScaleNote, speedRow, speedNote,
  );

  // --- readouts: the planet's temperature, then the numbers behind it ----------------------------------
  const readout = el('div', 'lp-readout');
  const readoutValue = el('div', 'lp-readout__value', { 'aria-live': 'off' });
  const readoutLabel = bindText(el('div', 'lp-readout__label'), `${KEYS}.planet.teq`);
  const statePill = el('span', 'lp-state', { role: 'status' });
  const stateHint = el('p', 'lp-state__hint');
  readout.append(readoutLabel, readoutValue, statePill, stateHint);
  const planetFacts = createFacts([
    ['insolation', `${KEYS}.planet.insolation`],
    ['period', `${KEYS}.planet.period`],
  ]);
  const windowNote = el('p', 'lp-window-note', { role: 'status' });
  const starFacts = createFacts([
    ['type', `${KEYS}.star.type`],
    ['teff', `${KEYS}.star.temperature`],
    ['radius', `${KEYS}.star.radius`],
    ['luminosity', `${KEYS}.star.luminosity`],
    ['mass', `${KEYS}.star.mass`],
    ['apparent', `${KEYS}.star.apparent`],
    ['zone', `${KEYS}.zone.edges`],
    ['width', `${KEYS}.zone.width`],
  ]);

  const infoCard = createInfoCard({ titleKey: `${KEYS}.info.title`, bodyKey: `${KEYS}.info.body`, open: !isCompact() });
  // the thresholds and the exaggerations are not fixed numbers – they follow the star and the view
  const physicsCard = createPhysicsCard(() => {
    const limits = HZ.zoneFluxLimits(model.star.teffK);
    // the star as a football of 22 cm: how large the planet is then, and how far away
    const football = 22 / (2 * HZ.SOLAR_RADIUS_AU * model.star.radiusSolar); // cm per AU
    return {
      teff: fmt(model.star.teffK, 0),
      sInner: fmt(limits.inner, 2),
      sOuter: fmt(limits.outer, 2),
      frozen: fmt(model.edgeTemps.frozen, 0),
      scorched: fmt(model.edgeTemps.scorched, 0),
      lava: fmt(model.edgeTemps.scorched + HZ.HEAT_RAMP_K, 0),
      inflation: fmt(model.inflation, model.inflation < 10 ? 1 : 0),
      starScale: formatFactor(starFactor),
      planetScale: formatFactor(planetFactor),
      bead: fmt(2 * HZ.EARTH_RADIUS_AU * football * 10, 1),
      away: fmt((state.distanceAU * football) / 100, state.distanceAU * football < 1000 ? 1 : 0),
    };
  });
  panel.add(
    distanceRow, readout, presetRow, teffRow, radiusRow, moreControls, createGraphicsSection(sim),
    planetFacts, windowNote,
    bindText(el('p', 'lp-subheading'), `${KEYS}.sections.star`), starFacts,
    createLegend(), infoCard, physicsCard,
  );
  container.append(panel.el);
  viewShift.attach(panel);
  disposers.push(addCinema(sim, panel, viewShift));

  scale = createTrueScale({
    sim, viewport, active: state.trueScale,
    apply(k) {
      trueScale.k = k;
      wake();
      updateScene(1e-3);
      ride();
    },
    caption(on) {
      if (!on) return t(`${KEYS}.scale.enlarged`, { star: formatFactor(starFactor), planet: formatFactor(planetFactor) });
      // seen through a telescope past the star, the planet seems to hang right beside its limb
      const past = PAST_STAR.includes(state.cameraMode) && (autopilot || camera.position.distanceTo(planetPos) > camera.position.length());
      if (!past) return t(`${KEYS}.scale.true`);
      return t(`${KEYS}.scale.telescope`, { n: fmt(state.distanceAU / (HZ.SOLAR_RADIUS_AU * model.star.radiusSolar), 0) });
    },
  });
  disposers.push(() => scale.dispose());

  const hint = el('div', 'lp-sim__hint', { 'aria-hidden': 'true' });
  const viewHint = el('span'); // follows the view, see syncCameraButtons()
  hint.append(bindText(el('span'), 'panel.hint'), document.createTextNode(' · '), viewHint);
  const credit = el('div', 'lp-sim__credit');
  const creditLink = el('a', '', { href: 'https://www.solarsystemscope.com/textures/', target: '_blank', rel: 'noopener noreferrer license' });
  bindText(creditLink, `${KEYS}.credit`);
  credit.append(creditLink);
  container.append(hint, credit);

  let lastReadoutKey = '';
  function updateReadouts(force = false) {
    const { star: now, zone, teqK, status } = model;
    // the exaggeration is in the key because the physics card states it
    const key = `${now.teffK.toFixed(2)}|${now.radiusSolar.toFixed(5)}|${state.distanceAU.toFixed(3)}|${state.evolution}|${status}|${state.tempUnit}|${starFactor.toFixed(3)}`;
    if (!force && key === lastReadoutKey) return;
    lastReadoutKey = key;
    climateStrip.set(zone);
    // the spectral type says how hot the star is, the luminosity class how far it has left the main sequence
    starFacts.set('type', `${t(`${KEYS}.star.types.${model.type}`)} · ${t(`${KEYS}.star.classes.${model.luminosityClass}`)}`);
    starFacts.set('teff', formatTemp(now.teffK));
    const mass = `${fmt(now.massSolar, 2)} ${t('units.solarMass')}`;
    // temperature and radius do not say how heavy a star is that has left the main sequence
    const evolved = !state.evolution && ['subgiant', 'giant'].includes(model.luminosityClass);
    starFacts.set('mass', evolved ? t(`${KEYS}.star.massAssumed`, { mass }) : mass);
    starFacts.set('radius', `${fmt(now.radiusSolar, 2)} ${t('units.solarRadius')}`);
    starFacts.set('luminosity', formatLuminosity(now.luminosity)); // L = R²·(T/T☉)⁴, not an input
    // the true angular size of the star in the planet's sky – the disc on screen may be exaggerated, this is not
    const apparent = model.apparentDiameterDeg;
    starFacts.set('apparent', `${fmt(apparent, apparent < 0.1 ? 3 : 2)}${t('units.degrees')}`);
    const zoneDigits = zone.outer < 0.2 ? 3 : 2;
    starFacts.set('zone', `${fmt(zone.inner, zoneDigits)} – ${fmt(zone.outer, zoneDigits)} ${t('units.au')}`);
    starFacts.set('width', `${fmt(zone.outer - zone.inner, zoneDigits)} ${t('units.au')}`);
    const temperature = formatTemp(teqK);
    const word = t(`${KEYS}.planet.${status}`);
    readoutValue.textContent = temperature;
    statePill.textContent = word;
    statePill.className = `lp-state lp-state--${status}`;
    // the change begins at the edge and takes its time: no boiling oceans beside blue seas
    stateHint.textContent = t(`${KEYS}.planet.${status === 'scorched' && model.mix.scorch < 0.5 ? 'scorching' : status}Hint`);
    // here the number stands without its label, so it has to say itself what it is
    panel.setStatus({ value: `${temperature} · ${word}`, note: t(`${KEYS}.planet.noGreenhouse`) });
    planetFacts.set('insolation', `${fmt(model.insolation, model.insolation < 0.1 ? 3 : 2)} ${t('units.solarFlux')}`);
    const days = model.periodYears * 365.25;
    planetFacts.set('period', days < 1000 ? t(`${KEYS}.planet.days`, { n: fmt(days, days < 10 ? 1 : 0, 0) }) : t(`${KEYS}.planet.years`, { n: fmt(model.periodYears, 2) }));
    // the evolution track belongs to a star like the Sun, so nothing is claimed about the others
    windowNote.hidden = !model.isSunLike;
    if (model.isSunLike) {
      const win = HZ.habitableWindowGyr(state.distanceAU);
      const d = fmt(state.distanceAU, 2);
      windowNote.textContent = win
        ? t(`${KEYS}.evolution.window`, { d, from: fmt(win.from, 1), to: fmt(win.to, 1) })
        : t(`${KEYS}.evolution.never`, { d });
    }
    physicsCard.update(); // its thresholds and flux limits belong to this star
    scale.refresh();
  }

  disposers.push(onLanguageChange(() => {
    updateTexts();
    updateReadouts(true);
    physicsCard.render();
    syncPlayButton();
    sim.requestRender();
  }));

  // --- go --------------------------------------------------------------------------------------------
  starScaleSlider.input.disabled = state.trueScale;
  lendZone(state.cameraMode === 'fit');
  syncZoneToggles();
  syncPresetButtons();
  syncPlayButton();
  syncCameraButtons();
  refresh();
  syncStarSliders();
  viewShift.sync({ animate: false });
  if (state.cameraMode === 'free') state.cameraMode = 'fit'; // nothing is left of the visitor's own view
  flight.to(POSES[state.cameraMode], 0);
  updateScene();
  planet.update(0, 0);
  updateOptics();
  sim.start();

  // dev-only hook for automated checks; stripped from production builds
  if (import.meta.env.DEV) {
    window.__lpHabitableZone = {
      sim, state, planet, star, sky, plane, labels, flight, views,
      get model() {
        return model;
      },
      setLuminosity, setDistance, setAge, setPlaying, setSpeed, setTempUnit, setStarScale, setCameraMode, selectCameraView, setTrueScale,
      setStar, setTemperature, setRadius, setMainSequence, frame, fitViewIfAuto, refresh, zoneToggle, shellToggle, surfaceToggle, gridToggle,
    };
  }

  return () => {
    if (import.meta.env.DEV) delete window.__lpHabitableZone;
    disposers.forEach((d) => d());
    panel.dispose();
    hint.remove();
    credit.remove();
    sim.dispose();
    viewport.remove();
  };
}

function formatLuminosity(L) {
  const digits = L < 0.01 ? 4 : L < 0.1 ? 3 : 2;
  return `${formatNumber(L, { maximumFractionDigits: digits, minimumFractionDigits: digits })} ${t('units.solarLuminosity')}`;
}
