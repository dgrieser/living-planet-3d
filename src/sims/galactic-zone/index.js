/**
 * Simulation: the galactic habitable zone ("galactic-zone") – where in the
 * Milky Way the Sun lives, and why that is a favourable place.
 *
 * Scene (one unit = 1 kly, the galactic plane is y = 0, +y is the north galactic pole):
 *  - The Milky Way is a volume of light and dust (./volume.js) painted from the arms, the bar and the
 *    spur of ./model.js, with the stars, clusters and globular clusters one can tell apart (./starfield.js).
 *    It can be flown through. Around it stand its two companions and the far galaxies (./surroundings.js).
 *  - From the Sun's real place the picture is a measurement: the sky of the Gaia mission (./homesky.js).
 *  - Overlays (./overlays.js): the zones – too dangerous, habitable, too poor in heavy elements – whose
 *    edges come from the config, the Sun with its orbit, and circles around it that show true sizes.
 *  - The Sun can be moved with the slider or by dragging it. While it moves, the zones light up.
 *    The readouts (zone, period, supernova hazard, heavy-element abundance) follow, and the
 *    "conditions in the solar system" box turns the same model into prose.
 *  - Timeline: the spiral pattern rotates rigidly once per 230 Myr and the Sun orbits with the period of
 *    its radius (flat rotation curve), so at 27 kly it stays on the spur, further in it overtakes the
 *    arms, further out it lags behind.
 *  - True to scale: nothing in the galaxy is enlarged any more. The Sun is a point in a marker ring, all
 *    stars are the same small points, and a scale bar and the circles around the Sun tell the sizes.
 *
 * Everything quantitative lives in ./model.js; this module maps it to pixels.
 */
import * as THREE from 'three';
import './style.css';
import { addCinema } from '../../lib/cinema.js';
import { isCompact } from '../../lib/device.js';
import { createObjectDrag } from '../../lib/gestures.js';
import { createLabels } from '../../lib/labels.js';
import { createScene } from '../../lib/scene.js';
import { createTrueScale } from '../../lib/scale.js';
import { createGraphicsSection, createPanel, createPanelShift, createCollapsibleSection, createControlRow, createSlider, createViewToggles, createButton, createResetButton, createInfoCard, createNotice, canvasFoot, el } from '../../lib/ui.js';
import { createViewPrefs } from '../../lib/prefs.js';
import { t, bindText, bindAttr, onLanguageChange } from '../../lib/i18n.js';
import { createCameraRig } from './camera.js';
import { capitalize, createFacts, createLegend, createModelCard, createScaleBar, fillTemplate, fmt, fmtDuration, fmtTimes, KEYS } from './cards.js';
import { createHomeSky } from './homesky.js';
import * as M from './model.js';
import { createOverlays } from './overlays.js';
import { createSurroundings, NEIGHBOURS } from './surroundings.js';
import { createGalaxyVolume } from './volume.js';

/** Adjust the picture here – e.g. `createConfig({ zone: { innerKly: 15, outerKly: 30 } })`. */
const CONFIG = M.createConfig({});

const TIME_MAX_MYR = 2 * CONFIG.patternPeriodMyr; // the timeline covers two pattern rotations
const ORBIT_SECONDS = 60; // scene seconds for one 230 Myr pattern rotation while playing (6°/s – a subtle turn)
const MYR_PER_SECOND = CONFIG.patternPeriodMyr / ORBIT_SECONDS;
const SUN_DIAMETER_KLY = 1.4714e-10; // 1.392 million km

const COLORS = Object.freeze({
  habitable: 0x5ee08c,
  danger: 0xff5a4a,
  metalPoor: 0x8fabd6,
  sun: 0xffd166,
  arm: 0xbcd3ff,
  centre: 0xffd9a0,
  neighbour: 0xcfdcf5,
  dust: 0x9a7660,
  globular: 0xf2e2c4,
});

const DEFAULTS = Object.freeze({
  sunRadiusKly: CONFIG.sun.radiusKly,
  timeMyr: 0,
  playing: true,
});

/** Display toggles – remembered per visitor, see ../../lib/prefs.js. Off to begin with: the
 *  galaxy speaks for itself, and the overlays and labels are one tap away in the panel. */
const VIEW_DEFAULTS = Object.freeze({
  showRing: false,
  showZones: false,
  showArmLabels: false,
  trueScale: false,
});

/**
 * The camera views (./camera.js), in the order the panel's header button steps through them and the
 * order their buttons sit in the panel. Tapping the Sun or the galactic centre in the scene picks the
 * matching one.
 */
const CAMERA_VIEWS = Object.freeze([
  { id: 'overview', labelKey: `${KEYS}.controls.cameraOverview` },
  { id: 'sun', labelKey: `${KEYS}.controls.cameraSun` },
  { id: 'local', labelKey: `${KEYS}.controls.cameraLocal` },
  { id: 'neighbours', labelKey: `${KEYS}.controls.cameraNeighbours` },
]);
const VIEW_FOR = Object.freeze({ sun: 'sun', centre: 'overview' });

/** Arm labels sit at these radii (kly) along the centre lines. */
const ARM_LABEL_RADII = Object.freeze({ scutumCentaurus: 26, sagittarius: 31, perseus: 41, norma: 36, orion: 25.4 });

const TOOLTIP_MS = 3500; // how long a tapped tooltip stays up
const REVEAL_SECONDS = 1.6; // how long the zones stay lit after the Sun was moved
const REST_SECONDS = 1.2; // a paused picture is drawn on for so long, until its noise has averaged out

const { clamp, TAU } = M;
const smoothstep = THREE.MathUtils.smoothstep;
const wrap = (a) => a - TAU * Math.round(a / TAU);

export default function mount(container, meta) {
  const viewPrefs = createViewPrefs(meta.id, VIEW_DEFAULTS);
  const state = { ...DEFAULTS, ...viewPrefs.values };
  const disposers = [];
  let model = null;

  const viewport = el('div', 'lp-sim__viewport gz-viewport');
  container.append(viewport);

  const sim = createScene({
    container: viewport,
    near: 0.1,
    far: 6000,
    background: 0x000000,
    hdr: { glare: 0.06, spread: 0.72, exposure: 1, vignette: 0.16 },
  });
  const { scene, camera, renderer, controls } = sim;

  // --- the galaxy and what surrounds it ------------------------------------------------------------
  const galaxy = createGalaxyVolume({ cfg: CONFIG, renderer, pixels: sim.pixels, quality: isCompact() ? 'low' : 'high' });
  galaxy.attach(scene);
  const surroundings = createSurroundings({ pixels: sim.pixels, onLoad: () => sim.requestRender() });
  scene.add(surroundings.root);
  const homeSky = createHomeSky(sim);
  const skyTimer = setTimeout(homeSky.load, 2500); // in good time, but after everything the first picture needs
  disposers.push(() => clearTimeout(skyTimer), galaxy.dispose, surroundings.dispose);

  const overlays = createOverlays({ cfg: CONFIG, pixels: sim.pixels, colors: COLORS });
  scene.add(overlays.root);
  disposers.push(overlays.dispose);

  // --- the Sun: where it is drawn ------------------------------------------------------------------
  // The drawn place glides after the model. `drift` is its angle to its own place in the spiral pattern:
  // it grows with time wherever the Sun is not in step with the pattern, and it does not jump when only
  // the radius changes.
  const sun = { position: new THREE.Vector3(), azimuth: CONFIG.sunAzimuth, radiusKly: state.sunRadiusKly, drift: 0 };
  const rig = createCameraRig({ sim, places: surroundings.places, sun });
  disposers.push(rig.dispose);

  // --- labels --------------------------------------------------------------------------------------
  const labels = createLabels(sim, viewport);
  disposers.push(labels.dispose);
  const flyTo = (id) => () => {
    hideTooltip();
    if (rig.mode !== id) setCamera(id, { announce: true });
  };
  const kly = (v) => () => t(`${KEYS}.labels.distance`, { n: fmt(v * 1000, 0) });
  const zonePlaces = { habitable: new THREE.Vector3(), outer: new THREE.Vector3() };
  const tags = {
    sun: labels.add({ textKey: `${KEYS}.labels.sun`, position: sun.position, color: COLORS.sun, priority: 4, gap: 14, anchor: ['right', 'left', 'top'], onClick: flyTo('sun') }),
    // the marker ring of the true scale on its own, so that it can fade while the text stays
    sunRing: labels.add({ position: sun.position, color: COLORS.sun, ring: { size: 18, minPixels: 18, width: 1.5, dot: false } }),
    centre: labels.add({ textKey: `${KEYS}.labels.centre`, position: new THREE.Vector3(), color: COLORS.centre, priority: 3, anchor: ['top', 'bottom'], gap: 16, dot: true, onClick: flyTo('overview') }),
    habitable: labels.add({ textKey: `${KEYS}.labels.habitable`, position: zonePlaces.habitable, color: COLORS.habitable, priority: 2 }),
    // below the galactic centre as one sees it, whose own label stands above
    inner: labels.add({ textKey: `${KEYS}.labels.inner`, position: (target) => target.copy(camera.position).setY(0).setLength(CONFIG.zone.innerKly * 0.6), color: 0xff9c8c, priority: 2 }),
    outer: labels.add({ textKey: `${KEYS}.labels.outer`, position: zonePlaces.outer, color: COLORS.metalPoor, priority: 2 }),
    lmc: labels.add({ textKey: `${KEYS}.labels.lmc`, detail: kly(NEIGHBOURS.lmc.distanceKly), position: surroundings.places.lmc, color: COLORS.neighbour, priority: 1, leader: 34, anchor: ['bottomRight', 'bottom'] }),
    smc: labels.add({ textKey: `${KEYS}.labels.smc`, detail: kly(NEIGHBOURS.smc.distanceKly), position: surroundings.places.smc, color: COLORS.neighbour, priority: 1, leader: 28, anchor: ['bottomRight', 'bottom'] }),
  };
  const armTags = [...CONFIG.arms, CONFIG.spur].map((arm) => {
    const anchor = new THREE.Object3D(); // turns with the pattern
    const r = ARM_LABEL_RADII[arm.id] ?? arm.crossKly;
    const phi = M.armAzimuth(r, arm, CONFIG);
    anchor.position.set(r * Math.cos(phi), 0, r * Math.sin(phi));
    galaxy.pattern.add(anchor);
    return labels.add({ textKey: `${KEYS}.arms.${arm.id}`, position: anchor, color: COLORS.arm, priority: arm.major ? 1 : 0, muted: !arm.major });
  });
  const reachTags = overlays.reaches.map((reach) => labels.add({
    textKey: `${KEYS}.reach.${reach.id}`, detailKey: `${KEYS}.reach.${reach.id}Size`, color: 0x9fd0ff, priority: 1, muted: true, gap: 8,
    anchor: camera.aspect < 0.8 ? ['bottom', 'top', 'bottomRight'] : ['right', 'topRight', 'bottomRight', 'bottom'],
    // on the rim: on the right-hand side of the picture, or in front where a tall screen has no room beside it
    position: (target) => target.setFromMatrixColumn(camera.matrixWorld, camera.aspect < 0.8 ? 2 : 0).setY(0).setLength(reach.radius).add(sun.position),
  }));

  /** The outer zones are named on the far side from the Sun, so their labels never collide with it. */
  function placeZoneLabels() {
    const { innerKly, outerKly } = CONFIG.zone;
    const direction = CONFIG.sunAzimuth + Math.PI * 0.86;
    const put = (tag, r) => tag.set(r * Math.cos(direction), 0, r * Math.sin(direction));
    put(zonePlaces.habitable, (innerKly + outerKly) / 2);
    put(zonePlaces.outer, (outerKly + CONFIG.discRadiusKly) / 2 + 1);
    overlays.setZoneEdges(CONFIG);
  }

  // =============================================================================================
  // model → scene
  // =============================================================================================
  const derive = () => ({ sun: M.sunState(state.sunRadiusKly, state.timeMyr, CONFIG) });

  /** Let the Sun and the pattern run on by `myr`; `dt` seconds pass on the screen. */
  function advance(myr, dt) {
    const home = Math.abs(state.sunRadiusKly - CONFIG.sun.radiusKly) < 1e-6;
    sun.drift += (M.angularSpeed(state.sunRadiusKly, CONFIG) - TAU / CONFIG.patternPeriodMyr) * myr;
    if (home) sun.drift = wrap(sun.drift); // back at 27 000 light-years it returns to its place on the spur
    const ease = dt > 0 ? 1 - Math.exp(-dt / 0.16) : 1;
    if (home) sun.drift *= 1 - ease * 0.35;
    sun.radiusKly += (state.sunRadiusKly - sun.radiusKly) * ease;
    if (Math.abs(sun.radiusKly - state.sunRadiusKly) < 1e-4) sun.radiusKly = state.sunRadiusKly;
    sun.azimuth = CONFIG.sunAzimuth + M.patternAngle(state.timeMyr, CONFIG) + sun.drift;
    sun.position.set(sun.radiusKly * Math.cos(sun.azimuth), 0, sun.radiusKly * Math.sin(sun.azimuth));
    galaxy.setPatternAngle(M.patternAngle(state.timeMyr, CONFIG));
  }

  // =============================================================================================
  // before every drawn frame
  // =============================================================================================
  const show = { ring: 0, zones: 0, plain: 0, atSun: 0 };
  let reveal = 0; // seconds the zones stay lit
  let sunPixels = 1; // CSS pixels per kly at the Sun
  const scaleBar = createScaleBar();
  let captioned = '';
  /** Changes whenever the caption has something new to say. */
  const captionKey = () => (rig.mode === 'sun' ? `${homeSky.level > 0.5}|${state.sunRadiusKly}` : sunPixels.toPrecision(2));

  function beforeDraw() {
    rig.beforeDraw();
    const height = renderer.domElement.clientHeight || 1;
    if (lastSize.x !== renderer.domElement.width || lastSize.y !== renderer.domElement.height) {
      lastSize.set(renderer.domElement.width, renderer.domElement.height);
      wake(); // a picture of another size starts from scratch
    }
    const zoom = (camera.projectionMatrix.elements[5] * height) / 2; // CSS pixels per radian
    sunPixels = zoom / Math.max(1e-6, camera.position.distanceTo(sun.position));
    surroundings.height = height;

    // at the Sun's real place the measured sky takes over
    const inSunView = rig.mode === 'sun';
    show.atSun = inSunView ? rig.atSun : 0;
    const atHome = 1 - smoothstep(Math.abs(sun.radiusKly - CONFIG.sun.radiusKly), 0.06, 0.6);
    homeSky.update(inSunView ? show.atSun * atHome : 0, sun.azimuth, CONFIG.sunAzimuth);
    badge.hidden = homeSky.level > 0.5; // that sky is a measurement
    const modelled = 1 - homeSky.level;
    if (Math.abs(galaxy.fade - modelled) > 1e-4) galaxy.fade = modelled;
    surroundings.fade = modelled;

    const lit = smoothstep(reveal, 0, 0.7);
    show.ring = Math.max(state.showRing ? 1 : 0, lit) * (1 - show.atSun);
    show.zones = Math.max(state.showZones ? 1 : 0, lit) * (1 - show.atSun);
    overlays.update(sun, show, sunPixels, camera, renderer.getPixelRatio());

    const outside = 1 - show.atSun;
    tags.sun.opacity = outside;
    tags.sunRing.opacity = outside * show.plain;
    tags.sun.visible = tags.sun.opacity > 0.02;
    tags.sunRing.visible = tags.sunRing.opacity > 0.02;
    tags.centre.visible = state.showArmLabels || inSunView;
    const wide = camera.position.distanceTo(sun.position) > 20; // close to the Sun the zones are larger than the picture
    tags.habitable.visible = wide && show.ring > 0.4;
    tags.inner.visible = tags.outer.visible = wide && show.zones > 0.4;
    tags.lmc.visible = tags.smc.visible = homeSky.level < 0.5 && (state.showArmLabels || rig.mode === 'neighbours');
    for (const tag of armTags) tag.visible = state.showArmLabels && !inSunView;
    overlays.reaches.forEach((reach, i) => {
      reachTags[i].visible = reach.shown > 0.35;
    });

    const target = zoom / Math.max(1e-6, camera.position.distanceTo(controls.target));
    scaleBar.update(show.plain > 0.5 && !inSunView ? target : 0);
    const enlarged = captionKey();
    if (enlarged !== captioned) {
      captioned = enlarged;
      trueScale.refresh();
    }
  }
  sim.onRender(beforeDraw);

  function refresh() {
    wake();
    model = derive();
    advance(0, sim.reducedMotion ? 0 : 1e-6);
    updateReadouts(true);
    syncHint();
    sim.requestRender();
  }

  // --- camera -------------------------------------------------------------------------------------
  /** `announce: true` names the view on the canvas – for a switch made out in the scene. */
  function setCamera(id, { announce = false, duration } = {}) {
    wake();
    if (id === 'sun') homeSky.load();
    rig.go(id, { duration });
    syncCameraButtons({ announce });
    viewShift.sync();
  }

  // =============================================================================================
  // frame
  // =============================================================================================
  let sliderSync = 0;
  function frame(dt) {
    let myr = 0;
    if (state.playing) {
      myr = dt * MYR_PER_SECOND;
      state.timeMyr = (state.timeMyr + myr) % TIME_MAX_MYR;
      sliderSync += dt;
      if (sliderSync > 0.1) {
        sliderSync = 0;
        timeSlider.setValue(Math.round(state.timeMyr), { silent: true });
      }
    }
    if (reveal > 0 && !drag.active) reveal = Math.max(0, reveal - dt);
    model = derive();
    advance(myr, dt);
    rig.update(dt, state.playing);
    updateReadouts();
    rest(dt);
  }
  sim.onFrame(frame);

  // --- paused and nothing moves: stop drawing until something does ----------------------------------
  let still = 0; // seconds since the last movement
  const lastView = new THREE.Matrix4();
  const lastSize = new THREE.Vector2();
  function rest(dt) {
    const moving = state.playing || rig.flying || drag.active || reveal > 0 || !lastView.equals(camera.matrixWorld);
    lastView.copy(camera.matrixWorld);
    still = moving ? 0 : still + dt;
    if (still > REST_SECONDS) sim.setPaused(true);
  }
  function wake() {
    still = 0;
    if (sim.paused) sim.setPaused(false);
  }
  controls.addEventListener('change', wake);
  disposers.push(() => controls.removeEventListener('change', wake));

  // =============================================================================================
  // state setters
  // =============================================================================================
  function setSunRadius(v, { fromSlider = false } = {}) {
    const { min, max, step } = CONFIG.sunRadiusRangeKly;
    const next = clamp(Math.round(v / step) * step, min, max);
    if (!fromSlider) radiusSlider.setValue(next, { silent: true });
    if (next === state.sunRadiusKly) return;
    state.sunRadiusKly = next;
    if (!sim.reducedMotion) reveal = REVEAL_SECONDS;
    refresh();
    if (sim.reducedMotion && (rig.mode === 'sun' || rig.mode === 'local')) rig.go(rig.mode, { duration: 0 });
  }
  function setTime(v, { fromSlider = false } = {}) {
    const next = clamp(v, 0, TIME_MAX_MYR);
    const myr = next - state.timeMyr;
    state.timeMyr = next;
    if (next === 0) sun.drift = 0;
    else advance(myr, 1e-6);
    if (!fromSlider) timeSlider.setValue(Math.round(state.timeMyr), { silent: true });
    refresh();
    if (sim.reducedMotion) rig.update(0);
  }
  function setPlaying(v) {
    state.playing = v && !sim.reducedMotion;
    wake();
    syncPlayButton();
    sim.requestRender();
  }
  function setTrueScale(on, { animate = true, remember = true } = {}) {
    state.trueScale = !!on;
    if (remember) viewPrefs.set('trueScale', state.trueScale);
    panel.setTrueScale(state.trueScale);
    trueScale.set(state.trueScale, { animate });
  }
  /** Rebuild the overlays for new zone edges (used by the dev hook / tests). */
  function setZoneEdges(innerKly, outerKly) {
    CONFIG.zone = { innerKly, outerKly };
    placeZoneLabels();
    modelCard.render();
    refresh();
  }

  // =============================================================================================
  // control panel
  // =============================================================================================
  const viewShift = createPanelShift({ sim, viewport, span: 0.5 });
  const panel = createPanel({
    onToggle: () => viewShift.sync(),
    onReset: reset,
    camera: { views: CAMERA_VIEWS, onSelect: (id) => setCamera(id) },
    scale: { active: state.trueScale, onChange: (on) => setTrueScale(on) },
  });

  // --- controls: the distance slider up front, the rest folded away -------------------------------
  const radiusSlider = createSlider({
    labelKey: `${KEYS}.controls.sunRadius`,
    min: CONFIG.sunRadiusRangeKly.min,
    max: CONFIG.sunRadiusRangeKly.max,
    step: CONFIG.sunRadiusRangeKly.step,
    value: state.sunRadiusKly,
    format: (v) => `${fmt(v * 1000, 0)}\u00a0${t('units.lightYears')}`,
    onChange: (v) => setSunRadius(v, { fromSlider: true }),
  });
  const sunHome = createResetButton({ labelKey: `${KEYS}.controls.sunHome`, onClick: () => setSunRadius(CONFIG.sun.radiusKly) });
  const radiusRow = createControlRow(radiusSlider, sunHome);

  const moreControls = createCollapsibleSection({ titleKey: `${KEYS}.sections.more`, open: false });
  const timeSlider = createSlider({
    labelKey: `${KEYS}.controls.time`,
    min: 0,
    max: TIME_MAX_MYR,
    step: 1,
    value: state.timeMyr,
    format: (v) => `${fmt(v, 0)}\u00a0${t('units.millionYears')}`,
    onChange: (v) => setTime(v, { fromSlider: true }),
  });
  const playBtn = createButton({ labelKey: `${KEYS}.controls.play`, icon: '▶', variant: 'primary', compact: true, onClick: () => setPlaying(!state.playing) });
  const timeRow = createControlRow(timeSlider, playBtn);
  const timeHint = bindText(el('p', 'lp-section__note'), `${KEYS}.controls.timeHint`);

  // no visible heading: the group's aria-label names it
  const cameraRow = el('div', 'lp-presets lp-presets--2 lp-presets--compact', { role: 'group' });
  bindAttr(cameraRow, { 'aria-label': `${KEYS}.controls.camera` });
  const cameraButtons = CAMERA_VIEWS.map(({ id, labelKey }) => {
    const btn = createButton({ labelKey, onClick: () => setCamera(id) });
    btn.el.classList.add('lp-presets__btn');
    cameraRow.append(btn.el);
    return { id, el: btn.el };
  });
  function syncCameraButtons({ announce = false } = {}) {
    for (const { id, el: btn } of cameraButtons) btn.setAttribute('aria-pressed', String(rig.mode === id));
    panel.setCameraView(rig.mode, { announce });
  }

  const view = createViewToggles({ state, prefs: viewPrefs, defaults: VIEW_DEFAULTS, onChange: refresh });
  const toggles = {
    showRing: view.toggle('showRing', `${KEYS}.controls.ring`),
    showZones: view.toggle('showZones', `${KEYS}.controls.zones`),
    showArmLabels: view.toggle('showArmLabels', `${KEYS}.controls.armLabels`),
  };

  moreControls.add(timeRow, timeHint);
  if (sim.reducedMotion) moreControls.add(createNotice({ textKey: 'motion.reducedNotice' }));
  moreControls.add(cameraRow, toggles.showRing, toggles.showZones, toggles.showArmLabels);

  // --- readouts: the conditions box, its follow-up stats, then the legend -------------------------
  const zoneReadout = el('div', 'lp-readout lp-readout--zone');
  const zoneLabel = bindText(el('div', 'lp-readout__label'), `${KEYS}.conditions.label`);
  const zonePill = el('span', 'lp-state');
  // prose paragraphs: zone hint (outside the zone only), catastrophe odds, spiral arms, birthplace chemistry
  const conditionParagraphs = ['zone', 'hazards', 'arms', 'formation'].map(() => el('p', 'lp-state__hint'));
  zoneReadout.append(zoneLabel, zonePill, ...conditionParagraphs);
  const facts = createFacts([
    ['distance', `${KEYS}.facts.distance`],
    ['period', `${KEYS}.facts.period`],
    ['speed', `${KEYS}.facts.speed`],
    ['galacticYears', `${KEYS}.facts.galacticYears`],
    ['orbits', `${KEYS}.facts.orbits`],
    ['supernova', `${KEYS}.facts.supernova`],
    ['metals', `${KEYS}.facts.metals`],
  ]);
  const legend = createLegend([
    [`${KEYS}.legend.bulge`, 0xffc98a],
    [`${KEYS}.legend.arms`, 0xa9c4ff],
    [`${KEYS}.legend.hii`, 0xff80ad],
    [`${KEYS}.legend.dust`, COLORS.dust, 'dust'],
    [`${KEYS}.legend.globulars`, COLORS.globular, 'dot'],
    [`${KEYS}.legend.habitable`, COLORS.habitable, 'zone'],
    [`${KEYS}.legend.danger`, COLORS.danger, 'zone'],
    [`${KEYS}.legend.metalPoor`, COLORS.metalPoor, 'zone'],
    [`${KEYS}.legend.sun`, COLORS.sun],
    [`${KEYS}.legend.orbit`, COLORS.sun, 'dashed'],
  ]);

  // --- prose: the essay, then the relations behind the numbers (with the schematic caveat) -------
  const infoCard = createInfoCard({ titleKey: `${KEYS}.info.title`, bodyKey: `${KEYS}.info.body`, open: !isCompact() });
  const modelCard = createModelCard(CONFIG);
  panel.add(radiusRow, moreControls, createGraphicsSection(sim), zoneReadout, facts, legend, infoCard, modelCard);
  container.append(panel.el);
  viewShift.attach(panel);
  disposers.push(viewShift.dispose);
  disposers.push(addCinema(sim, panel, viewShift, [overlays.guides, overlays.zones]));

  // --- on-canvas: schematic badge, scale caption and bar, tooltip, hint ----------------------------
  const badge = el('div', 'lp-schematic-badge', { role: 'note' });
  badge.append(bindText(el('span', 'lp-schematic-badge__tag'), `${KEYS}.schematic.tag`), bindText(el('span', 'lp-schematic-badge__text'), `${KEYS}.schematic.text`));
  container.append(badge);

  /** The caption under the picture: what of all this is enlarged, and by how much. */
  function scaleCaption(on) {
    if (rig.mode === 'sun') {
      return homeSky.level > 0.5 ? t(`${KEYS}.scale.realSky`) : t(`${KEYS}.scale.modelSky`, { distance: fmt(state.sunRadiusKly * 1000, 0) });
    }
    // the drawn Sun: a core of about 5 pixels, or – true to scale – one pixel of light
    const pixel = 1 / (sunPixels * SUN_DIAMETER_KLY);
    return t(`${KEYS}.scale.${on ? 'on' : 'off'}`, { n: fmtTimes(on ? pixel : pixel * 5) });
  }
  const trueScale = createTrueScale({
    sim, viewport, active: state.trueScale, caption: scaleCaption,
    apply(k) {
      show.plain = k;
      galaxy.stars.uniforms.uPlain.value = k;
    },
  });
  disposers.push(trueScale.dispose);
  canvasFoot(viewport).prepend(scaleBar.el);

  const tooltip = el('div', 'lp-tooltip', { role: 'tooltip', hidden: true });
  const tooltipTitle = el('strong', 'lp-tooltip__title');
  const tooltipBody = el('span', 'lp-tooltip__body');
  // only on the two targets that are also camera views – see VIEW_FOR above
  const tooltipFly = bindText(el('span', 'lp-tooltip__hint'), `${KEYS}.tooltip.flyHint`);
  tooltip.append(tooltipTitle, tooltipBody, tooltipFly);
  container.append(tooltip);

  const hint = el('div', 'lp-sim__hint', { 'aria-hidden': 'true' });
  // the zone half of the hint only holds while there are zones on screen to hover
  const hintZones = el('span');
  hintZones.append(bindText(el('span'), `${KEYS}.hintZones`), document.createTextNode(' · '));
  hint.append(
    bindText(el('span'), 'panel.hint'),
    document.createTextNode(' · '),
    hintZones,
    bindText(el('span'), `${KEYS}.hint`),
    document.createTextNode(' · '),
    bindText(el('span'), `${KEYS}.hintFly`),
  );
  function syncHint() {
    hintZones.hidden = !state.showRing && !state.showZones;
  }
  container.append(hint);

  // --- interaction: drag the Sun, tap the Sun or the centre, hover the zones -------------------------
  const canvas = renderer.domElement;
  const probe = new THREE.Vector3();
  const pointer = new THREE.Vector2();
  const raycaster = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let hovered = null;
  let tooltipTimer = 0;

  /** Place of a pointer in the galactic plane, or null when it points past it. */
  function inPlane(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.ray.intersectPlane(plane, probe);
  }
  /** Distance in CSS pixels between a pointer and a place in the scene. */
  function pixelsTo(e, place) {
    const rect = canvas.getBoundingClientRect();
    probe.copy(place).project(camera);
    if (probe.z > 1) return Infinity;
    return Math.hypot(e.clientX - rect.left - (probe.x * 0.5 + 0.5) * rect.width, e.clientY - rect.top - (0.5 - probe.y * 0.5) * rect.height);
  }
  const centre = new THREE.Vector3();
  function pick(e) {
    if (rig.mode === 'sun') return null;
    const reach = e.pointerType === 'touch' ? 26 : 15;
    if (pixelsTo(e, sun.position) < reach) return 'sun';
    const bulge = (2.4 * renderer.domElement.clientHeight * camera.projectionMatrix.elements[5]) / 2 / Math.max(1, camera.position.length());
    if (pixelsTo(e, centre) < clamp(bulge, reach, 90)) return 'centre';
    if (!state.showRing && !state.showZones) return null;
    const hit = inPlane(e);
    const r = hit ? Math.hypot(hit.x, hit.z) : Infinity;
    if (r > CONFIG.discRadiusKly) return null;
    const zone = M.classifyRadius(r, CONFIG);
    return (zone === 'habitable' ? state.showRing : state.showZones) ? zone : null;
  }

  function placeTooltip(e) {
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (e.pointerType === 'touch') { // above the finger, inside the picture
      const half = tooltip.offsetWidth / 2;
      tooltip.style.left = `${clamp(x, half + 8, rect.width - half - 8)}px`;
      tooltip.style.top = `${Math.max(y - 24 - tooltip.offsetHeight, 64)}px`;
      tooltip.style.transform = 'translateX(-50%)';
      return;
    }
    const flip = x > rect.width - 280;
    tooltip.style.left = `${flip ? x - 16 : x + 16}px`;
    tooltip.style.top = `${y + 14}px`;
    tooltip.style.transform = flip ? 'translateX(-100%)' : '';
  }
  function fillTooltip() {
    tooltipTitle.textContent = t(`${KEYS}.tooltip.${hovered}Title`);
    tooltipBody.textContent = t(`${KEYS}.tooltip.${hovered}`, { distance: fmt(state.sunRadiusKly * 1000, 0) });
    tooltipFly.hidden = !VIEW_FOR[hovered] || rig.mode === VIEW_FOR[hovered];
    tooltip.className = `lp-tooltip lp-tooltip--${hovered}`;
  }
  function showTooltip(kind, e) {
    hovered = kind;
    fillTooltip();
    tooltip.hidden = false;
    placeTooltip(e);
  }
  function hideTooltip() {
    tooltip.hidden = true;
    hovered = null;
    clearTimeout(tooltipTimer);
  }

  let grabbedAt = 0; // radius of the Sun when it was picked up
  let grip = 0; // between the finger and the Sun, in kly
  /** Where along the Sun's radius the pointer is. */
  function radiusUnder(e) {
    const hit = inPlane(e);
    return hit ? hit.x * Math.cos(sun.azimuth) + hit.z * Math.sin(sun.azimuth) : null;
  }
  const drag = createObjectDrag({
    canvas,
    controls,
    pick,
    canDrag: (hit) => hit === 'sun',
    onStart(e) {
      hideTooltip();
      grabbedAt = state.sunRadiusKly;
      grip = (radiusUnder(e) ?? grabbedAt) - grabbedAt;
      reveal = REVEAL_SECONDS;
    },
    onMove(e) {
      const r = radiusUnder(e);
      if (r !== null) setSunRadius(r - grip);
    },
    onCancel: () => setSunRadius(grabbedAt),
    onTap(e, hit) {
      hideTooltip();
      const target = VIEW_FOR[hit];
      if (target && target !== rig.mode) {
        setCamera(target, { announce: true });
      } else if (hit) {
        showTooltip(hit, e);
        tooltipTimer = setTimeout(hideTooltip, TOOLTIP_MS);
      }
    },
    onHover: (hit, e) => (hit ? showTooltip(hit, e) : hideTooltip()),
  });
  disposers.push(drag.dispose, () => clearTimeout(tooltipTimer));
  const onPointerMove = (e) => {
    if (hovered && e.pointerType === 'mouse') placeTooltip(e);
  };
  canvas.addEventListener('pointermove', onPointerMove);
  controls.addEventListener('start', hideTooltip);

  // =============================================================================================
  // readouts
  // =============================================================================================
  function syncPlayButton() {
    playBtn.setIcon(state.playing ? '⏸' : '▶');
    playBtn.setLabel(state.playing ? `${KEYS}.controls.pause` : `${KEYS}.controls.play`);
    playBtn.el.setAttribute('aria-pressed', String(state.playing));
    playBtn.el.disabled = sim.reducedMotion;
  }

  let lastReadoutKey = '';
  function updateReadouts(force = false) {
    const s = model.sun;
    const key = `${s.radiusKly}|${s.zone}|${s.orbits.toFixed(2)}|${rig.mode}`;
    if (!force && key === lastReadoutKey) return;
    lastReadoutKey = key;

    const distance = `${fmt(s.radiusLy, 0)} ${t('units.lightYears')}`;
    panel.setStatus({ value: distance, note: t(`${KEYS}.status.${s.zone}Short`) });
    zonePill.textContent = t(`${KEYS}.status.${s.zone}`);
    zonePill.className = `lp-state lp-state--gz-${s.zone}`;
    updateConditions(s.neighbourhood, s.zone);
    zoneReadout.className = `lp-readout lp-readout--zone is-${s.zone}`;
    tags.sun.detail = rig.mode === 'neighbours' ? '' : distance; // out there the figure would cover the disc

    facts.set('distance', `${distance} · ${fmt(s.radiusKpc, 1, 1)} ${t('units.kiloparsec')}`);
    facts.set('period', `${fmt(s.periodMyr, 0)} ${t('units.millionYears')}`);
    facts.set('speed', `${fmt(s.speedKmS, 0)} ${t('units.kilometersPerSecond')}`);
    facts.set('galacticYears', fmt(s.galacticYears, s.galacticYears < 10 ? 1 : 0));
    facts.set('supernova', `${fmt(s.supernovaRate, s.supernovaRate < 10 ? 1 : 0, 1)}×`);
    facts.set('metals', `${fmt(s.metallicity, 2, 2)}×`);
    facts.set('orbits', fmt(s.orbits, 2, 2));
  }

  /**
   * The "conditions in the solar system" prose. Every number is a scaled present-day
   * anchor (see neighbourhoodState() in model.js); the reference is today's Earth.
   */
  const today = M.neighbourhoodState(CONFIG.sun.radiusKly, CONFIG);
  let lastConditions = null;
  function updateConditions(n, zone) {
    const C = `${KEYS}.conditions`;
    const signature = `${n.radiusKly}|${zone}|${t(`${C}.label`)}`;
    if (signature === lastConditions) return; // the orbit count changes far more often than the prose
    lastConditions = signature;
    const [zoneHint, hazards, arms, formation] = conditionParagraphs;
    zoneHint.textContent = zone === 'habitable' ? '' : t(`${KEYS}.status.${zone}Hint`);
    fillTemplate(hazards, `${C}.${n.isToday ? 'hazardsToday' : 'hazards'}`, {
      supernova: fmtDuration(n.supernovaIntervalMyr),
      supernovaToday: fmtDuration(today.supernovaIntervalMyr),
      chance: `${fmt(n.supernovaChancePercent, 0)} %`,
      chanceToday: `${fmt(today.supernovaChancePercent, 0)} %`,
      passage: fmtDuration(n.encounterIntervalKyr / 1000),
      passageToday: fmtDuration(today.encounterIntervalKyr / 1000),
      oort: `${fmt(n.oortCloudFactor, 2, 2)}×`,
    });
    if (n.armCrossingIntervalMyr > M.NEIGHBOURHOOD.neverCrossingMyr) fillTemplate(arms, `${C}.armsCorotation`, {});
    else fillTemplate(arms, `${C}.arms${n.overtakesPattern ? 'Inside' : 'Outside'}`, { interval: fmtDuration(n.armCrossingIntervalMyr) });
    fillTemplate(formation, `${C}.formation${capitalize(n.metallicityTier)}`, {
      metals: `${fmt(n.metallicity, 2, 2)}×`,
      giant: `${fmt(n.giantPlanetFactor, n.giantPlanetFactor < 1 ? 2 : 1, 1)}×`,
    });
  }

  /** The panel header's reset: parameters, display toggles, scale and view alike. Returns the way back. */
  function reset() {
    const before = { ...state };
    const { mode } = rig;
    view.reset();
    setTrueScale(false);
    setSunRadius(DEFAULTS.sunRadiusKly);
    setTime(DEFAULTS.timeMyr);
    setPlaying(DEFAULTS.playing);
    hideTooltip();
    setCamera('overview');
    return () => {
      for (const [name, control] of Object.entries(toggles)) {
        state[name] = before[name];
        viewPrefs.set(name, before[name]);
        control.setChecked(before[name], { silent: true });
      }
      setTrueScale(before.trueScale);
      setTime(before.timeMyr);
      setSunRadius(before.sunRadiusKly);
      setPlaying(before.playing);
      setCamera(mode);
    };
  }

  // --- language ---------------------------------------------------------------------------------
  disposers.push(
    onLanguageChange(() => {
      syncPlayButton();
      modelCard.render();
      scaleBar.refresh();
      updateReadouts(true);
      if (hovered) fillTooltip();
      sim.requestRender();
    }),
  );

  // --- go ----------------------------------------------------------------------------------------
  placeZoneLabels();
  syncPlayButton();
  syncCameraButtons();
  refresh();
  rig.open();
  beforeDraw();
  sim.start();

  // dev-only hook for automated checks; stripped from production builds
  if (import.meta.env.DEV) {
    window.__lpGalacticZone = {
      sim, state, config: CONFIG, rig, galaxy, surroundings, homeSky, overlays, labels,
      get model() {
        return model;
      },
      get cameraMode() {
        return rig.mode;
      },
      get sunPosition() {
        return sun.position.clone();
      },
      setSunRadius,
      setTime,
      setPlaying,
      setCamera,
      setZoneEdges,
      setTrueScale: (on, { animate = false } = {}) => setTrueScale(on, { animate, remember: false }),
      reset,
      frame,
      refresh,
    };
  }

  return () => {
    if (import.meta.env.DEV) delete window.__lpGalacticZone;
    canvas.removeEventListener('pointermove', onPointerMove);
    controls.removeEventListener('start', hideTooltip);
    disposers.forEach((dispose) => dispose());
    panel.dispose();
    for (const node of [badge, tooltip, hint, scaleBar.el]) node.remove();
    sim.dispose();
    viewport.remove();
  };
}
