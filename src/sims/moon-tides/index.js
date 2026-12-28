/**
 * Simulation: The Moon & the tides ("moon-tides").
 *
 * Two stories about the Earth–Moon system:
 *  A) Tides – Earth is stretched into the shape of the equilibrium tide (h = h₀ · P₂(cos θ),
 *     h₀ = 2GMR/r³ · R/(2g)) raised by the Moon and, optionally, the Sun (spring and neap tides). Earth turns
 *     beneath the bulges; a tide gauge on the equator records the semi-diurnal cycle.
 *  B) Axis stability – Earth's axis moves round the real stars on a cone while its tilt breathes 23.3° ± 1.2°
 *     (with the Moon); "Remove Moon" switches to a clearly flagged schematic chaotic wobble (0°–60°).
 * The Moon's distance (0.5×–2× today's) and its presence are shared by both. All physics lives in physics.js,
 * the picture in stage.js, the camera in rig.js and views.js; this file holds the state, the clocks and the panel.
 */
import * as THREE from 'three';
import { addCinema } from '../../lib/cinema.js';
import { isCompact } from '../../lib/device.js';
import { createObjectDrag } from '../../lib/gestures.js';
import { bindAttr, bindText, formatNumber, onLanguageChange, t } from '../../lib/i18n.js';
import { createViewPrefs } from '../../lib/prefs.js';
import { createTrueScale } from '../../lib/scale.js';
import { createScene } from '../../lib/scene.js';
import {
  createButton, createCollapsibleSection, createControlRow, createInfoCard, createNotice, createGraphicsSection, createPanel, createPanelShift, createResetButton,
  createSlider, createStateToggle, createToggle, el,
} from '../../lib/ui.js';
import { KEYS, createComparisonCard, createFacts, createLegend, createPhysicsCard, phaseIcon } from './cards.js';
import { createHistoryChart, createTideChart } from './chart.js';
import * as P from './physics.js';
import { createRig } from './rig.js';
import { COLORS, MOON_RADIUS, NEAR_MOON, TRUE_MOON, createStage, drawnExaggeration, signed } from './stage.js';
import { bestOffset, measureRoom, poseFor, spanOf } from './views.js';
import './style.css';

const DEG = Math.PI / 180;
const TIDE_CHART_H = 48;
const AXIS_CHART_YR = 400000;
const TILT_BLEND_YR = 30000; // smooth hand-over between the stable and the chaotic model
const STORY_S = 1.1; // seconds the picture takes from one story to the other, like the camera
const SHARE_S = 0.8; // … a body to come or go
const GLIDE_S = 1.2; // … the Moon to a chosen phase
const SWING_S = 3.4; // … the camera to the sunlit side
const MOON_BESIDE = 98 * DEG; // in the axis view the Moon starts beside Earth, on the far side of its orbit
const FAST_MOON = 5 * DEG; // rad per second: beyond it the camera no longer changes sides

const DEFAULTS = Object.freeze({
  view: 'tides',
  distanceFactor: 1,
  moonPresent: true,
  exaggeration: 2e6,
  tideSpeed: 1, // simulated hours per second
  axisSpeed: 2, // simulated kyr per second
  playing: true,
  sunTide: false,
  gaugeLongitude: -30 * DEG, // the St Peter and St Paul Rocks, mid-Atlantic
});

/** Display switches – remembered per visitor, see ../../lib/prefs.js. */
const VIEW_DEFAULTS = Object.freeze({
  trueScale: false,
  showLabels: true,
  showHeights: true,
  showTrace: true,
  showCone: true,
  showOrbitPlane: true,
});
const DEFAULT_ELONGATION = 45 * DEG; // the Moon starts to the right of Earth, both of them sunlit

const { clamp } = P;
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const smoothstep = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const normalizeDeg = (d) => ((d % 360) + 360) % 360;
const fmt = (v, digits, min = 0) => formatNumber(v, { maximumFractionDigits: digits, minimumFractionDigits: min });
/** Moves a share towards its goal at constant speed; eased where it is used. */
const approach = (from, to, step) => (from < to ? Math.min(to, from + step) : Math.max(to, from - step));

/** The views in the order the panel's header button steps through them. */
const CAMERA_VIEWS = Object.freeze({
  tides: [
    { id: 'side', labelKey: `${KEYS}.controls.cameraSide` },
    { id: 'earth', labelKey: `${KEYS}.controls.cameraEarth` },
    { id: 'moon', labelKey: `${KEYS}.controls.cameraMoon` },
    { id: 'top', labelKey: `${KEYS}.controls.cameraTop` },
  ],
  axis: [
    { id: 'side', labelKey: `${KEYS}.controls.cameraAxis` },
    { id: 'pole', labelKey: `${KEYS}.controls.cameraPole` },
    { id: 'top', labelKey: `${KEYS}.controls.cameraTop` },
  ],
});
const PHASE_PRESETS = Object.freeze([
  { id: 'new', elongation: 0 },
  { id: 'firstQuarter', elongation: 90 },
  { id: 'full', elongation: 180 },
  { id: 'lastQuarter', elongation: 270 },
]);

export default function mount(container, meta) {
  const viewPrefs = createViewPrefs(meta.id, VIEW_DEFAULTS);
  const state = { ...DEFAULTS, ...viewPrefs.values };
  /** Everything that runs. */
  const clock = {
    tideH: 0, // hours (tides)
    elongation0: DEFAULT_ELONGATION, // angle Moon–Sun at tideH = 0
    axisYr: 0, // years (axis)
    precession: 0, // rad, integrated because the rate changes with the Moon
    tilt: { fromDeg: P.tiltWithMoonDeg(0), sinceYr: -Infinity, switchYr: 0 }, // hand-over when the Moon goes or comes back
    spin: 0, // what Earth and the Moon do in the axis view, where a day is far too short to be shown
    moon: MOON_BESIDE,
    seconds: 0, // clouds and the Sun's surface
  };
  // shares 0 … 1 that glide when something is switched
  const glide = { story: state.view === 'axis' ? 1 : 0, moon: 1, sun: 0 };
  let moonRide = null; // { from, to, t }: the Moon on its way to a chosen phase
  let held = null; // what the visitor is dragging: { angle }
  let dropped = null; // which bodies were in the picture before a drag that has just ended
  const cameraMode = { tides: 'side', axis: 'side' };
  let offset = null; // which side of the Earth–Moon line the camera stands on, degrees
  const disposers = [];

  const viewport = el('div', 'lp-sim__viewport');
  container.append(viewport);
  const sim = createScene({
    container: viewport, fov: 30, near: 0.05, far: 1500, background: 0x000000,
    hdr: { glare: 0.055, spread: 0.72, exposure: 1, vignette: 0.14 },
    controls: { minDistance: 1.2, maxDistance: 60 },
  });
  const { camera, controls } = sim;
  const stage = createStage(sim, viewport, { onPick: (body) => setCamera(body === 'moon' ? 'moon' : 'earth', { announce: true }) });
  disposers.push(stage.dispose);

  // =============================================================================================
  // the model, once per frame
  // =============================================================================================
  let model = null;
  const moonAngleNow = () => P.tideGeometry(clock.tideH, state.distanceFactor, clock.elongation0).moonAngle;
  /** Set the clock so that the Moon stands at this angle from the Sun now. */
  function putMoonAt(angle) {
    clock.elongation0 = angle - (2 * Math.PI * clock.tideH) / (P.synodicMonthDays(state.distanceFactor) * 24);
  }
  const tideAt = (hours) => P.markerSeaLevel(clock.tideH + hours, state.distanceFactor, clock.elongation0, state.gaugeLongitude, { moon: state.moonPresent, sun: state.sunTide });

  function derive() {
    const k = state.distanceFactor;
    const lunar = P.lunarTide(k);
    const solar = P.solarTide();
    const geometry = P.tideGeometry(clock.tideH, k, clock.elongation0);
    const elongation = geometry.moonAngle - geometry.sunAngle;
    const markerLevel = tideAt(0);
    let rangeKind = 'none';
    if (state.moonPresent && state.sunTide) rangeKind = P.springNeap(elongation).kind;
    else if (state.moonPresent) rangeKind = 'lunarOnly';
    else if (state.sunTide) rangeKind = 'solarOnly';

    const stableTilt = P.tiltWithMoonDeg(clock.axisYr);
    const targetTilt = state.moonPresent ? stableTilt : P.tiltWithoutMoonDeg(clock.axisYr - clock.tilt.switchYr);
    const w = smoothstep((clock.axisYr - clock.tilt.sinceYr) / TILT_BLEND_YR);
    return {
      lunar,
      solar,
      geometry,
      elongation,
      phase: P.moonPhase(elongation),
      markerLevel,
      rising: tideAt(0.01) > markerLevel, // Earth turns, so the gauge is on its way east
      range: P.tidalRange(state.moonPresent ? lunar.height : 0, state.sunTide ? solar.height : 0, elongation),
      rangeKind,
      sceneMoonDistance: stage.gap,
      tiltDeg: clock.tilt.fromDeg * (1 - w) + targetTilt * w,
      precessionPeriodYr: state.moonPresent ? P.PRECESSION_PERIOD_YR.withMoon : P.PRECESSION_PERIOD_YR.withoutMoon,
      siderealMonthDays: P.siderealMonthDays(k),
      lunarDayHours: P.lunarDayHours(k),
    };
  }

  // =============================================================================================
  // the camera
  // =============================================================================================
  let room = null;
  let lastMoonAngle = null;
  const mode = () => cameraMode[state.view];
  const rig = createRig(sim, {
    line: (f, out) => out.copy(stage.moonDir).multiplyScalar(f * stage.gap),
    poseOf: (out) => poseFor(out, {
      story: state.view, view: mode(), room, offset, moonAngle: drawnMoonAngle(), gap: stage.gap, reach: stage.globe.reach,
      moonRadius: MOON_RADIUS, moonPresent: state.moonPresent, k: scale.k,
    }),
  });

  /** Where the Moon is drawn: each story has its own clock, the picture turns from one to the other. */
  function drawnMoonAngle() {
    const tides = model.geometry.moonAngle;
    const share = ease(glide.story);
    return share ? tides + wrap(clock.moon - tides) * share : tides;
  }

  function setCamera(id, { announce = false, animate = true } = {}) {
    if (!CAMERA_VIEWS[state.view].some((v) => v.id === id)) return;
    cameraMode[state.view] = id;
    offset = bestOffset(room, id, model.geometry.moonAngle, null);
    syncCameraButtons({ announce });
    viewShift.sync();
    rig.go({ animate });
    sim.requestRender();
  }

  function limitCamera() {
    const k = scale.k;
    const reach = stage.globe.reach;
    // the target slides from Earth to the Moon while the visitor zooms in
    const atMoon = clamp(controls.target.length() / Math.max(stage.gap, 1e-6), 0, 1);
    controls.minDistance = atMoon > 0.9 ? 1.35 * MOON_RADIUS : atMoon < 0.1 ? 1.12 * reach : 0.5;
    controls.maxDistance = 90 * Math.pow(6, k); // the whole orbit at twice today's distance, drawn or true, on a phone
    // never inside a planet
    const d = camera.position.length();
    if (d < 1.06 * reach) camera.position.multiplyScalar((1.06 * reach) / Math.max(d, 1e-6));
  }

  // =============================================================================================
  // one frame
  // =============================================================================================
  /** Animated time. */
  function advance(dt) {
    clock.seconds += dt;
    if (state.view === 'tides') {
      const angle = moonRide || held ? moonAngleNow() : null;
      clock.tideH += dt * state.tideSpeed;
      if (angle !== null) putMoonAt(angle); // it is on its way somewhere else, or in the visitor's hand
      return;
    }
    const years = dt * state.axisSpeed * 1000;
    clock.axisYr += years;
    clock.precession = (clock.precession + (2 * Math.PI * years) / model.precessionPeriodYr) % (2 * Math.PI);
    clock.spin = (clock.spin + dt * 0.25) % (2 * Math.PI);
    clock.moon = (clock.moon + dt * 0.035) % (2 * Math.PI);
  }

  /** Everything between the state and the picture; runs before every drawn frame, `dt` in real seconds. */
  function update(dt) {
    glide.story = approach(glide.story, state.view === 'axis' ? 1 : 0, sim.reducedMotion ? 1 : dt / STORY_S);
    glide.moon = approach(glide.moon, state.moonPresent ? 1 : 0, sim.reducedMotion ? 1 : dt / SHARE_S);
    glide.sun = approach(glide.sun, state.sunTide ? 1 : 0, sim.reducedMotion ? 1 : dt / SHARE_S);
    if (moonRide) {
      moonRide.t = sim.reducedMotion ? 1 : Math.min(1, moonRide.t + dt / GLIDE_S);
      putMoonAt(moonRide.from + (moonRide.to - moonRide.from) * ease(moonRide.t));
      if (moonRide.t >= 1) moonRide = null;
    }
    model = derive();

    const story = ease(glide.story);
    const moonAngle = drawnMoonAngle();
    stage.place({
      story, k: scale.k, time: clock.seconds, distanceFactor: state.distanceFactor,
      moonShare: ease(glide.moon), sunShare: ease(glide.sun), moonAngle,
      spin: model.geometry.earthAngle + wrap(clock.spin - model.geometry.earthAngle) * story,
      gaugeAngle: model.geometry.earthAngle + state.gaugeLongitude, level: model.markerLevel, exaggeration: state.exaggeration,
      tiltDeg: model.tiltDeg, precessionAngle: clock.precession, lookingUp: mode() !== 'side',
      show: { heights: state.showHeights, trace: state.showTrace, cone: state.showCone, plane: state.showOrbitPlane },
    });
    if (glide.story === 1 && state.playing) stage.precession.record();

    const cinema = container.classList.contains('is-cinema');
    if (cinema !== wasCinema) {
      wasCinema = cinema;
      room = measureRoom(viewport, viewShift.free());
    }
    // the visitor's own camera travels round with the Moon, except when it looks down on the whole orbit
    const turn = lastMoonAngle === null || held || mode() === 'top' || state.view !== 'tides' ? 0 : wrap(moonAngle - lastMoonAngle);
    lastMoonAngle = moonAngle;
    changeSides(dt);
    limitCamera();
    rig.update(dt, turn);
    if (dropped) {
      camera.updateMatrixWorld();
      keepInPicture(dropped);
      dropped = null;
    }
    stage.face({ showLabels: state.showLabels, view: mode(), flying: rig.busy, phase: model.phase, room });
    updateReadouts();

    // a flight or a fade goes on although nobody else asks for frames (paused, or reduced motion)
    if (rig.busy || moonRide || glide.story % 1 || glide.moon % 1 || glide.sun % 1) queueMicrotask(sim.requestRender);
  }
  let wasCinema = false;

  /** Once in half a month the camera would look at two night sides: swing round to the day. */
  let lastOffsetCheck = 0;
  function changeSides(dt) {
    lastOffsetCheck += dt;
    if (lastOffsetCheck < 0.5 || !rig.attached || rig.busy || moonRide || held || state.view !== 'tides') return;
    lastOffsetCheck = 0;
    if ((2 * Math.PI * state.tideSpeed) / (P.synodicMonthDays(state.distanceFactor) * 24) > FAST_MOON) return;
    const next = bestOffset(room, mode(), model.geometry.moonAngle, offset);
    if (next === offset) return;
    offset = next;
    rig.go({ seconds: SWING_S });
  }

  let lastUpdate = 0;
  sim.onFrame(advance);
  sim.onRender(() => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastUpdate) / 1000);
    lastUpdate = now;
    update(dt);
  });
  /** The next drawn frame shows the present state, also while paused. */
  const refresh = () => {
    scale.refresh();
    sim.requestRender();
  };

  // =============================================================================================
  // state setters
  // =============================================================================================
  function setView(next) {
    if (state.view === next || !(next in CAMERA_VIEWS)) return;
    state.view = next;
    if (next === 'axis') {
      clock.spin = normalizeDeg(model.geometry.earthAngle / DEG) * DEG; // Earth turns on from where it is
      stage.precession.clearTrace(state.moonPresent ? COLORS.trace : COLORS.chaos);
    }
    panel.setCameraViews(CAMERA_VIEWS[next], mode());
    syncViewButtons();
    setCamera(mode());
    refresh();
  }
  function setDistance(k, { fromSlider = false } = {}) {
    const angle = moonAngleNow(); // the Moon stays where it is although the month gets longer or shorter
    state.distanceFactor = clamp(Math.round(k * 100) / 100, P.DISTANCE_RANGE.min, P.DISTANCE_RANGE.max);
    putMoonAt(angle);
    if (moonRide) moonRide = null;
    if (!fromSlider) distanceSlider.setValue(state.distanceFactor, { silent: true });
    syncExaggeration();
    refresh();
  }
  function setExaggeration(v, { fromSlider = false } = {}) {
    state.exaggeration = clamp(v, P.EXAGGERATION_RANGE.min, P.EXAGGERATION_RANGE.max);
    if (!fromSlider) exaggerationSlider.setValue(Math.log10(state.exaggeration), { silent: true });
    refresh();
  }
  /** @param {number} deg  angle of the Moon from the Sun   @param {{ glide?: boolean }} [opts] travel there instead of jumping */
  function setElongation(deg, { fromSlider = false, glide: travel = false } = {}) {
    const from = moonAngleNow();
    if (travel && !sim.reducedMotion) moonRide = { from, to: from + wrap(deg * DEG - from), t: 0 };
    else {
      moonRide = null;
      putMoonAt(deg * DEG);
    }
    if (!fromSlider && !travel) elongationSlider.setValue(normalizeDeg(deg), { silent: true });
    refresh();
  }
  function setPlaying(v) {
    state.playing = v;
    syncPlayButtons();
    sim.setPaused(!v);
  }
  function setMoonPresent(present) {
    if (state.moonPresent === present) return;
    clock.tilt = { fromDeg: model.tiltDeg, sinceYr: clock.axisYr, switchYr: clock.axisYr };
    state.moonPresent = present;
    stage.precession.clearTrace(present ? COLORS.trace : COLORS.chaos);
    syncMoonButton();
    syncExaggeration();
    if (rig.attached && state.view === 'tides') rig.go(); // alone, Earth moves to the middle of the picture
    refresh();
  }
  function setSunTide(v) {
    state.sunTide = v;
    syncExaggeration();
    refresh();
  }
  /** `animate: false` for a stored preference or a reset that has its own flight. */
  function setTrueScale(on, { animate = true } = {}) {
    state.trueScale = !!on;
    viewPrefs.set('trueScale', state.trueScale);
    panel.setTrueScale(state.trueScale);
    const from = scale.k;
    const to = state.trueScale ? 1 : 0;
    if (animate && !sim.reducedMotion && from !== to) rig.ride(() => (scale.k - from) / (to - from));
    scale.set(state.trueScale, { animate });
    syncExaggeration();
    refresh();
  }
  function setGauge(longitude) {
    state.gaugeLongitude = wrap(longitude);
    refresh();
  }

  // =============================================================================================
  // control panel
  // =============================================================================================
  const viewShift = createPanelShift({ sim, viewport, span: () => spanOf(state.view, mode()) });
  const panel = createPanel({
    onReset: reset,
    camera: { views: CAMERA_VIEWS[state.view], onSelect: (id) => setCamera(id) },
    scale: { active: state.trueScale, onChange: (on) => setTrueScale(on) },
  });

  /** One of several choices as a row of buttons; returns `sync(id)`. */
  function createChoice({ className, labelKey, options, make, onSelect }) {
    const row = el('div', className, { role: 'group' });
    bindAttr(row, { 'aria-label': labelKey });
    const buttons = options.map((option) => {
      const button = make(option, () => onSelect(option));
      row.append(button.el);
      return { id: option.id, el: button.el };
    });
    return {
      el: row,
      sync: (id) => buttons.forEach((button) => button.el.setAttribute('aria-pressed', String(button.id === id))),
    };
  }

  const viewSwitch = createChoice({
    className: 'lp-view-switch', labelKey: `${KEYS}.views.label`, options: [{ id: 'tides', iconName: 'wave' }, { id: 'axis', iconName: 'axis' }],
    onSelect: ({ id }) => setView(id),
    make: ({ id, iconName }, onClick) => {
      const button = createButton({ labelKey: `${KEYS}.views.${id}`, iconName, onClick });
      button.el.classList.add('lp-view-switch__btn');
      return button;
    },
  });

  // --- the experiments: what raises the tide, and from how far away -----------------------------------
  const phases = createChoice({
    className: 'lp-presets lp-presets--tight mt-phases', labelKey: `${KEYS}.controls.phases`, options: PHASE_PRESETS,
    onSelect: ({ elongation }) => setElongation(elongation, { glide: true }),
    make: ({ id, elongation }, onClick) => {
      const button = createButton({ labelKey: `${KEYS}.phases.${id}`, onClick });
      button.el.classList.add('lp-presets__btn', 'lp-presets__btn--stack');
      button.el.prepend(phaseIcon(elongation));
      return button;
    },
  });
  const distanceSlider = createSlider({
    labelKey: `${KEYS}.controls.distance`,
    min: P.DISTANCE_RANGE.min,
    max: P.DISTANCE_RANGE.max,
    step: 0.01,
    value: state.distanceFactor,
    format: (v) => `${fmt(v * P.MOON.distanceKm, 0)} ${t('units.kilometers')} (${fmt(v, 2, 2)}×)`,
    onChange: (v) => setDistance(v, { fromSlider: true }),
  });
  const distanceRow = createControlRow(distanceSlider, createResetButton({ onClick: () => setDistance(DEFAULTS.distanceFactor) }));
  const sunToggle = createToggle({ labelKey: `${KEYS}.controls.sun`, checked: state.sunTide, onChange: setSunTide });
  const sunHint = bindText(el('p', 'lp-section__note'), `${KEYS}.tides.sunHint`);
  const tidesMain = el('div', 'lp-group');
  tidesMain.append(phases.el, distanceRow.el, sunToggle.el, sunHint);

  const moonBtn = createButton({ labelKey: `${KEYS}.controls.removeMoon`, iconName: 'moon', onClick: () => setMoonPresent(!state.moonPresent) });
  moonBtn.el.classList.add('mt-moon');
  const moonRemovedNote = bindText(el('p', 'lp-preset-note lp-preset-note--warn'), `${KEYS}.moonFacts.removed`);
  function syncMoonButton() {
    moonBtn.setLabel(state.moonPresent ? `${KEYS}.controls.removeMoon` : `${KEYS}.controls.restoreMoon`);
    moonBtn.el.classList.toggle('lp-button--primary', !state.moonPresent);
    moonBtn.el.classList.toggle('lp-button--ghost', state.moonPresent);
    moonRemovedNote.hidden = state.moonPresent;
  }

  // --- time -------------------------------------------------------------------------------------------------
  const createPlayButton = (variant) => createButton({ labelKey: `${KEYS}.controls.pause`, iconName: 'pause', variant, compact: true, onClick: () => setPlaying(!state.playing) });
  const playButtons = [createPlayButton('primary'), createPlayButton('primary'), createPlayButton()];
  playButtons[2].el.classList.add('mt-pause'); // phones: next to the two stories, in reach at the sheet's resting height
  viewSwitch.el.append(playButtons[2].el);
  function syncPlayButtons() {
    for (const button of playButtons) {
      button.setIcon(state.playing ? 'pause' : 'play');
      button.setLabel(state.playing ? `${KEYS}.controls.pause` : `${KEYS}.controls.play`);
    }
  }
  const speedSlider = createSlider({
    labelKey: `${KEYS}.controls.speed`,
    min: Math.log10(P.TIDE_SPEED_RANGE_H_PER_S.min),
    max: Math.log10(P.TIDE_SPEED_RANGE_H_PER_S.max),
    step: 0.01,
    value: Math.log10(state.tideSpeed),
    format: (v) => `${fmt(Math.pow(10, v), Math.pow(10, v) < 2 ? 2 : 1)} ${t('units.hoursPerSecond')}`,
    onChange: (v) => {
      state.tideSpeed = Math.pow(10, v);
    },
  });
  const axisSpeedSlider = createSlider({
    labelKey: `${KEYS}.controls.axisSpeed`,
    unitKey: 'units.kyrPerSecond',
    min: P.AXIS_SPEED_RANGE_KYR_PER_S.min,
    max: P.AXIS_SPEED_RANGE_KYR_PER_S.max,
    step: 0.5,
    value: state.axisSpeed,
    decimals: 1,
    onChange: (v) => {
      state.axisSpeed = v;
    },
  });
  const tidesTime = createControlRow(speedSlider, playButtons[0]);
  const axisTime = createControlRow(axisSpeedSlider, playButtons[1]);

  // --- everything else, folded away ----------------------------------------------------------------------------
  const moreControls = createCollapsibleSection({ titleKey: `${KEYS}.sections.more`, open: false });
  const switches = {};
  const displaySwitch = (name, labelKey) => {
    switches[name] = createStateToggle({ labelKey: `${KEYS}.controls.${labelKey}`, state, name, prefs: viewPrefs, onChange: refresh });
    return switches[name].el;
  };
  const roundTo = (v, step) => Math.round(v / step) * step;
  const sliderExaggeration = (v) => roundTo(Math.pow(10, v), 1000);
  const heightsNow = () => (state.moonPresent ? P.lunarTide(state.distanceFactor).height : 0) + (state.sunTide ? P.solarTide().height : 0);
  const exaggerationSlider = createSlider({
    labelKey: `${KEYS}.controls.exaggeration`,
    min: Math.log10(P.EXAGGERATION_RANGE.min),
    max: Math.log10(P.EXAGGERATION_RANGE.max),
    step: 0.05,
    value: Math.log10(state.exaggeration),
    format: (v) => {
      if (state.trueScale) return t(`${KEYS}.controls.exaggerationTrue`);
      const wanted = sliderExaggeration(v);
      const drawn = drawnExaggeration(wanted, heightsNow());
      const text = `${fmt(wanted, 0)}×`;
      return drawn < wanted * 0.99 ? t(`${KEYS}.controls.exaggerationCapped`, { wanted: text, drawn: `${fmt(roundTo(drawn, 10000), 0)}×` }) : text;
    },
    onChange: (v) => setExaggeration(sliderExaggeration(v), { fromSlider: true }),
  });
  const exaggerationReset = createResetButton({ onClick: () => setExaggeration(DEFAULTS.exaggeration) });
  /** The slider has nothing to say at true scale, and what it says depends on the height of the tide. */
  function syncExaggeration() {
    exaggerationSlider.input.disabled = exaggerationReset.el.disabled = state.trueScale;
    exaggerationSlider.setValue(Math.log10(state.exaggeration), { silent: true });
  }
  const elongationSlider = createSlider({
    labelKey: `${KEYS}.controls.elongation`,
    unitKey: 'units.degrees',
    min: 0,
    max: 360,
    step: 1,
    value: normalizeDeg(DEFAULT_ELONGATION / DEG),
    decimals: 0,
    onChange: (v) => setElongation(v, { fromSlider: true }),
  });
  const tidesControls = el('div', 'lp-group');
  tidesControls.append(
    createControlRow(elongationSlider, createResetButton({ onClick: () => setElongation(DEFAULT_ELONGATION / DEG, { glide: true }) })).el,
    createControlRow(exaggerationSlider, exaggerationReset).el,
    displaySwitch('showHeights', 'heights'),
  );
  const axisControls = el('div', 'lp-group');
  axisControls.append(
    displaySwitch('showTrace', 'trace'),
    displaySwitch('showCone', 'cone'),
    displaySwitch('showOrbitPlane', 'orbitPlane'),
  );
  const cameras = Object.fromEntries(Object.entries(CAMERA_VIEWS).map(([story, options]) => [story, createChoice({
    className: 'lp-presets lp-presets--2 lp-presets--compact', labelKey: `${KEYS}.controls.camera`, options,
    onSelect: ({ id }) => setCamera(id),
    make: ({ labelKey }, onClick) => {
      const button = createButton({ labelKey, onClick });
      button.el.classList.add('lp-presets__btn');
      return button;
    },
  })]));
  function syncCameraButtons({ announce = false } = {}) {
    for (const story of Object.keys(cameras)) cameras[story].sync(cameraMode[story]);
    panel.setCameraView(mode(), { announce });
  }
  moreControls.add(tidesControls, axisControls);
  if (sim.reducedMotion) moreControls.add(createNotice({ textKey: 'motion.reducedNotice' }));
  moreControls.add(
    displaySwitch('showLabels', 'labels'),
    bindText(el('p', 'lp-subheading'), `${KEYS}.controls.camera`), cameras.tides, cameras.axis,
  );

  // --- readouts: whichever story is showing, then the Moon's numbers ----------------------------------------------
  const tidesReadouts = el('div', 'lp-group');
  const rangeReadout = el('div', 'lp-readout');
  const rangeValue = el('div', 'lp-readout__value', { 'aria-live': 'off' });
  const rangePill = el('span', 'lp-state');
  const phaseNote = el('p', 'lp-state__hint');
  rangeReadout.append(bindText(el('div', 'lp-readout__label'), `${KEYS}.tides.range`), rangeValue, rangePill, phaseNote);
  const gaugeReadout = el('div', 'lp-readout');
  const gaugeValue = el('div', 'lp-readout__value', { 'aria-live': 'off' });
  const gaugePill = el('span', 'lp-state');
  const tideChart = createTideChart({ labelKey: `${KEYS}.tides.chartLabel`, hours: TIDE_CHART_H, formatY: signed, onStale: sim.requestRender });
  const gaugeTime = el('p', 'lp-state__hint');
  gaugeReadout.append(bindText(el('div', 'lp-readout__label'), `${KEYS}.tides.gaugeTitle`), gaugeValue, gaugePill, tideChart.el, gaugeTime);
  tidesReadouts.append(gaugeReadout, rangeReadout);

  const axisReadouts = el('div', 'lp-group');
  const tiltReadout = el('div', 'lp-readout');
  const tiltValue = el('div', 'lp-readout__value', { 'aria-live': 'off' });
  const tiltPill = el('span', 'lp-state');
  const tiltChart = createHistoryChart({
    labelKey: `${KEYS}.axis.chartLabel`, span: AXIS_CHART_YR, range: [0, 62], band: [P.EARTH.tiltMinDeg, P.EARTH.tiltMaxDeg], formatY: (v) => `${fmt(v, 0)}°`, onStale: sim.requestRender,
  });
  tiltReadout.append(
    bindText(el('div', 'lp-readout__label'), `${KEYS}.axis.tilt`), tiltValue, tiltPill, tiltChart.el,
    bindText(el('p', 'lp-state__hint'), `${KEYS}.axis.stableBand`),
  );
  const axisFacts = createFacts([
    ['poleStar', `${KEYS}.axis.poleStar`],
    ['elapsed', `${KEYS}.axis.elapsed`],
    ['precession', `${KEYS}.axis.precession`],
  ]);
  // the pair states what the axis does with the Moon and without it – live, so it stays with the readout
  const stableNote = createNotice({ textKey: `${KEYS}.axis.stableNote`, tone: 'info' });
  const schematicNotice = createNotice({ textKey: `${KEYS}.axis.schematic`, tone: 'warn' });
  axisReadouts.append(tiltReadout, axisFacts.el, stableNote.el, schematicNotice.el);
  disposers.push(tideChart.dispose, tiltChart.dispose);

  const moonFacts = createFacts([
    ['distance', `${KEYS}.moonFacts.distance`],
    ['acceleration', `${KEYS}.moonFacts.acceleration`],
    ['height', `${KEYS}.moonFacts.height`],
    ['relative', `${KEYS}.moonFacts.relative`],
    ['month', `${KEYS}.moonFacts.month`],
    ['lunarDay', `${KEYS}.moonFacts.lunarDay`],
  ]);

  const tidesLegend = createLegend([
    [`${KEYS}.legend.bulge`, COLORS.water],
    [`${KEYS}.legend.seaLevel`, COLORS.seaLevel, 'dashed'],
    [`${KEYS}.legend.marker`, COLORS.gauge],
    [`${KEYS}.legend.moonLine`, COLORS.moonLine],
  ]);
  const axisLegend = createLegend([
    [`${KEYS}.legend.axis`, COLORS.axis],
    [`${KEYS}.legend.trace`, COLORS.trace],
    [`${KEYS}.legend.eclipticPole`, COLORS.ecliptic, 'dashed'],
  ]);

  panel.add(
    viewSwitch, tidesMain, moonBtn, moonRemovedNote, tidesTime, axisTime, tidesReadouts, axisReadouts, moreControls, createGraphicsSection(sim),
    bindText(el('p', 'lp-subheading'), `${KEYS}.sections.moon`), moonFacts, tidesLegend, axisLegend,
    createInfoCard({ titleKey: `${KEYS}.info.title`, bodyKey: `${KEYS}.info.body`, open: !isCompact() }), createComparisonCard(), createPhysicsCard(),
  );
  const only = {
    tides: [tidesMain, tidesTime.el, tidesReadouts, tidesControls, tidesLegend, cameras.tides.el],
    axis: [axisTime.el, axisReadouts, axisControls, axisLegend, cameras.axis.el],
  };
  function syncViewButtons() {
    viewSwitch.sync(state.view);
    for (const [story, groups] of Object.entries(only)) for (const group of groups) group.hidden = state.view !== story;
    panel.setHeadline(state.view === 'tides' ? phases : moonBtn);
  }
  container.append(panel.el);
  viewShift.attach(panel);
  disposers.push(viewShift.dispose);

  const hint = el('div', 'lp-sim__hint', { 'aria-hidden': 'true' });
  hint.append(bindText(el('span'), 'panel.hint'), document.createTextNode(' · '), bindText(el('span'), `${KEYS}.hint`));
  const credit = el('div', 'lp-sim__credit');
  const creditLink = el('a', '', { href: 'https://www.solarsystemscope.com/textures/', target: '_blank', rel: 'noopener noreferrer license' });
  bindText(creditLink, `${KEYS}.credit`);
  const creditMoon = el('a', '', { href: 'https://svs.gsfc.nasa.gov/4720/', target: '_blank', rel: 'noopener noreferrer' });
  bindText(creditMoon, `${KEYS}.creditMoon`);
  credit.append(creditLink, document.createTextNode(' · '), creditMoon);
  container.append(hint, credit);

  const scale = createTrueScale({
    sim, viewport, active: state.trueScale,
    apply: () => sim.requestRender(),
    caption: (on) => {
      if (on) return t(`${KEYS}.scale.${state.view === 'tides' && heightsNow() ? 'true' : 'trueAxis'}`, { h: fmt(heightsNow(), 2, 2) });
      const near = fmt(TRUE_MOON / NEAR_MOON, 0);
      if (!state.moonPresent && (state.view === 'axis' || !state.sunTide)) return ''; // nothing in the picture is out of scale
      if (state.view === 'axis') return t(`${KEYS}.scale.readableAxis`, { near });
      return t(`${KEYS}.scale.${state.moonPresent ? 'readable' : 'readableSun'}`, { near, high: fmt(roundTo(drawnExaggeration(state.exaggeration, heightsNow()), 10000), 0) });
    },
  });
  disposers.push(scale.dispose);

  // the free part of the canvas decides how large everything can be shown
  const measure = () => {
    room = measureRoom(viewport, viewShift.free());
    sim.requestRender();
  };
  disposers.push(panel.onLayout(measure));
  const resized = new ResizeObserver(measure);
  resized.observe(viewport);
  disposers.push(() => resized.disconnect());
  measure();

  /** The header's reset: parameters, clocks and display switches alike; only the story on show survives it. */
  function reset() {
    const before = { state: { ...state }, clock: { ...clock }, camera: { ...cameraMode } };
    const restore = (from) => {
      const trueScale = from.state.trueScale;
      Object.assign(state, from.state, { view: state.view, trueScale: state.trueScale });
      Object.assign(clock, from.clock);
      Object.assign(cameraMode, from.camera);
      for (const [name, control] of Object.entries(switches)) {
        viewPrefs.set(name, state[name]);
        control.setChecked(state[name], { silent: true });
      }
      moonRide = null;
      stage.precession.clearTrace(state.moonPresent ? COLORS.trace : COLORS.chaos);
      tiltChart.clear();
      distanceSlider.setValue(state.distanceFactor, { silent: true });
      speedSlider.setValue(Math.log10(state.tideSpeed), { silent: true });
      axisSpeedSlider.setValue(state.axisSpeed, { silent: true });
      sunToggle.setChecked(state.sunTide, { silent: true });
      syncMoonButton();
      setPlaying(state.playing);
      setTrueScale(trueScale);
      model = derive();
      setCamera(mode());
      refresh();
    };
    restore({
      state: { ...DEFAULTS, ...VIEW_DEFAULTS },
      clock: { ...clock, tideH: 0, elongation0: DEFAULT_ELONGATION, axisYr: 0, precession: 0, spin: 0, moon: MOON_BESIDE, tilt: { fromDeg: P.tiltWithMoonDeg(0), sinceYr: -Infinity, switchYr: 0 } },
      camera: { tides: 'side', axis: 'side' },
    });
    return () => restore(before);
  }

  // =============================================================================================
  // readouts
  // =============================================================================================
  let lastReadoutKey = '';
  let lastTiltSample = -Infinity;
  const toPole = new THREE.Vector3();
  function nearestPoleStar() {
    let best = null;
    let nearest = 12 * DEG;
    toPole.copy(stage.precession.axis);
    for (const candidate of stage.stars) {
      const away = candidate.direction.angleTo(toPole);
      if (away < nearest) {
        nearest = away;
        best = candidate;
      }
    }
    return best ? `${best.name} (${fmt(nearest / DEG, 0)}°)` : t(`${KEYS}.axis.poleStarNone`);
  }

  function updateReadouts() {
    const m = model;
    const tides = state.view === 'tides';
    if (tides) {
      const crest = 1.5 * (m.lunar.height * state.moonPresent + m.solar.height * state.sunTide);
      tideChart.draw(tideAt, (crest * 2) / 3 + 0.02, -crest / 3 - 0.02, `${clock.tideH.toFixed(2)}|${clock.elongation0.toFixed(3)}|${state.distanceFactor}|${state.gaugeLongitude.toFixed(3)}|${state.moonPresent}|${state.sunTide}`);
    } else {
      if (clock.axisYr - lastTiltSample >= 500 || clock.axisYr < lastTiltSample) {
        lastTiltSample = clock.axisYr;
        tiltChart.push(clock.axisYr, m.tiltDeg);
      }
      tiltChart.draw();
    }

    const key = [
      state.view, state.distanceFactor, state.moonPresent, state.sunTide, m.markerLevel.toFixed(2), m.rising, m.range.toFixed(2), Math.round(m.elongation / DEG),
      m.tiltDeg.toFixed(1), Math.floor(clock.axisYr / 1000), Math.floor(clock.tideH),
    ].join('|');
    if (key === lastReadoutKey) return;
    lastReadoutKey = key;

    const none = t(`${KEYS}.moonFacts.none`);
    const live = (text) => (state.moonPresent ? text() : none);
    moonFacts.set('distance', `${fmt(state.distanceFactor * P.MOON.distanceKm, 0)} ${t('units.kilometers')}`);
    moonFacts.set('acceleration', live(() => `${formatSci(m.lunar.acceleration)} ${t('units.metersPerSecondSquared')}`));
    moonFacts.set('height', live(() => `${fmt(m.lunar.height, 2, 2)} ${t('units.meters')}`));
    moonFacts.set('relative', live(() => `${fmt(m.lunar.relativeToToday, m.lunar.relativeToToday < 1 ? 2 : 1)}×`));
    moonFacts.set('month', live(() => `${fmt(m.siderealMonthDays, 1, 1)} ${t('units.days')}`));
    moonFacts.set('lunarDay', live(() => formatHours(m.lunarDayHours)));

    if (tides) {
      const kind = t(`${KEYS}.tides.rangeKind.${m.rangeKind}`);
      const degrees = Math.round(normalizeDeg(m.elongation / DEG));
      rangeValue.textContent = `${fmt(m.range, 2, 2)} ${t('units.meters')}`;
      rangePill.textContent = kind;
      rangePill.className = `lp-state lp-state--${m.rangeKind}`;
      phaseNote.textContent = state.moonPresent ? `${t(`${KEYS}.phases.${m.phase}`)} · ${fmt(degrees, 0)}°` : t(`${KEYS}.tides.${state.sunTide ? 'noMoon' : 'noBodies'}`);
      gaugeValue.textContent = signed(m.markerLevel);
      gaugePill.hidden = !state.moonPresent && !state.sunTide;
      gaugePill.textContent = t(`${KEYS}.tides.${m.rising ? 'rising' : 'falling'}`);
      gaugePill.className = `lp-state lp-state--${m.rising ? 'rising' : 'falling'}`;
      const days = Math.floor(clock.tideH / 24);
      gaugeTime.textContent = `${t(`${KEYS}.tides.simTime`)}: ${t(`${KEYS}.tides.time`, { days: fmt(days, 0), hours: fmt(Math.floor(clock.tideH - days * 24), 0) })}`;
      phases.sync(PHASE_PRESETS.find(({ elongation }) => Math.abs(wrap(m.elongation - elongation * DEG)) < 12 * DEG)?.id);
      if (state.moonPresent && degrees !== Math.round(elongationSlider.value)) elongationSlider.setValue(degrees, { silent: true });
      panel.setStatus({ value: `${fmt(m.range, 2, 2)} ${t('units.meters')}`, note: kind });
    } else {
      const mood = t(`${KEYS}.axis.${state.moonPresent ? 'stable' : 'chaotic'}`);
      tiltValue.textContent = `${fmt(m.tiltDeg, 1, 1)}°`;
      tiltPill.textContent = mood;
      tiltPill.className = `lp-state lp-state--${state.moonPresent ? 'stable' : 'chaotic'}`;
      axisFacts.set('poleStar', nearestPoleStar());
      axisFacts.set('elapsed', formatYears(clock.axisYr));
      axisFacts.set('precession', formatYears(m.precessionPeriodYr));
      stableNote.el.hidden = !state.moonPresent;
      schematicNotice.el.hidden = state.moonPresent;
      panel.setStatus({ value: `${fmt(m.tiltDeg, 1, 1)}°`, note: mood });
    }
  }
  disposers.push(onLanguageChange(() => {
    lastReadoutKey = '';
    sim.requestRender();
  }));

  // =============================================================================================
  // hands on: drag the Moon, move the tide gauge
  // =============================================================================================
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const spot = new THREE.Vector3();
  const local = new THREE.Ray();
  const toLocal = new THREE.Matrix4();
  const unitSphere = new THREE.Sphere(new THREE.Vector3(), 1);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const canvas = sim.renderer.domElement;

  function aim(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    ray.setFromCamera(ndc, camera);
    return r;
  }
  /** Distance in CSS pixels between the pointer and a place in the scene; Infinity behind the camera. */
  function pixelsTo(place, r) {
    spot.copy(place).project(camera);
    if (spot.z > 1) return Infinity;
    return Math.hypot((spot.x - ndc.x) * r.width, (spot.y - ndc.y) * r.height) / 2;
  }
  /** Place on the globe under the pointer, as a direction on the undisturbed sphere. */
  function globeUnder(target) {
    local.copy(ray.ray).applyMatrix4(toLocal.copy(stage.globe.matrix).invert());
    return local.intersectSphere(unitSphere, target);
  }
  function pick(e) {
    if (state.view !== 'tides') return null;
    const r = aim(e);
    const touch = e.pointerType !== 'mouse';
    const onGlobe = globeUnder(spot);
    if (state.moonPresent && pixelsTo(stage.moon.position, r) < Math.max(stage.pixels.moonPixels + 8, touch ? 30 : 16)) return 'moon';
    if (stage.label.gauge.shown?.alpha > 0.3 && pixelsTo(stage.globe.gauge, r) < (touch ? 26 : 13)) return 'gauge';
    return onGlobe ? 'earth' : null;
  }
  function moveGauge(e) {
    aim(e);
    const hit = globeUnder(spot);
    if (hit) setGauge(Math.atan2(-hit.z, hit.x) - model.geometry.earthAngle);
  }
  function moveMoon(e) {
    aim(e);
    const { origin, direction } = ray.ray;
    const unit = stage.gap / state.distanceFactor; // scene units at today's distance
    let radius;
    if (Math.abs(direction.y) > 0.36) {
      if (!ray.ray.intersectPlane(plane, spot)) return;
      radius = spot.length();
      held.angle = Math.atan2(-spot.z, spot.x);
    } else {
      // seen from the side: along its line only – the point of it that is nearest to the ray of sight
      const m = stage.moonDir;
      const b = m.dot(direction);
      radius = (m.dot(origin) - b * direction.dot(origin)) / Math.max(1e-6, 1 - b * b);
    }
    let factor = radius / unit;
    if (Math.abs(factor - 1) < 0.045) factor = 1; // today's distance holds it a little
    setDistance(factor);
    if (held.angle !== null) putMoonAt(moonAngleNow() + wrap(held.angle - moonAngleNow()));
  }
  const EARTH = new THREE.Vector3(); // stands at the origin
  const MARGIN = 8; // px between a body and the edge of the free part
  const inView = new THREE.Vector3();
  const side = new THREE.Vector3();
  const upward = new THREE.Vector3();
  /** Which of the two bodies would be wholly in the free part of the picture from `factor` times as far away? */
  function insideAt(factor) {
    const free = viewShift.free();
    const { clientWidth: width, clientHeight: height } = canvas;
    const focal = (height / 2 / Math.tan((camera.fov * DEG) / 2)) * sim.viewScale;
    spot.copy(controls.target).project(camera);
    const cx = ((spot.x + 1) / 2) * width;
    const cy = ((1 - spot.y) / 2) * height;
    side.setFromMatrixColumn(camera.matrixWorld, 0);
    upward.setFromMatrixColumn(camera.matrixWorld, 1);
    const away = camera.position.distanceTo(controls.target) * factor;
    const inside = (place, radius) => {
      inView.copy(place).sub(controls.target);
      const depth = away + inView.dot(camera.getWorldDirection(spot));
      const x = cx + (inView.dot(side) * focal) / depth;
      const y = cy - (inView.dot(upward) * focal) / depth;
      const r = (radius * focal) / depth + MARGIN;
      return depth > 0 && x - r > free.left && x + r < free.left + free.width && y - r > free.top && y + r < free.top + free.height;
    };
    return { earth: inside(EARTH, stage.globe.reach), moon: inside(stage.moon.position, MOON_RADIUS) };
  }
  /** After the Moon has been moved: step back just as far as it takes to see again what was in the picture before. */
  function keepInPicture(before) {
    let factor = 1;
    const lost = () => {
      const now = insideAt(factor);
      return (before.earth && !now.earth) || (before.moon && !now.moon);
    };
    while (lost() && factor < 8) factor *= 1.03;
    if (factor > 1 && factor < 8) rig.retreat(factor);
  }

  const drag = createObjectDrag({
    canvas, controls, pick,
    canDrag: (hit) => hit === 'gauge' || (hit === 'moon' && mode() !== 'moon'),
    onStart(e, hit) {
      held = { hit, angle: null, gauge: state.gaugeLongitude, distance: state.distanceFactor, moon: moonAngleNow() };
      moonRide = null;
      if (hit !== 'moon') return;
      held.inside = insideAt(1);
      rig.hold(true);
    },
    onMove: (e, hit) => (hit === 'moon' ? moveMoon(e) : moveGauge(e)),
    onEnd(e, hit) {
      if (hit === 'moon') {
        rig.keep(); // the Moon stays under the finger that has put it there
        dropped = held.inside;
      }
      letGo();
    },
    onCancel() {
      setDistance(held.distance);
      putMoonAt(held.moon);
      setGauge(held.gauge);
      letGo();
    },
    onTap(e, hit) {
      if (hit === 'earth') moveGauge(e);
      else if (hit === 'moon' && mode() !== 'moon') setCamera('moon', { announce: true });
    },
  });
  function letGo() {
    held = null;
    rig.hold(false);
    sim.requestRender();
  }
  disposers.push(drag.dispose);

  // --- go ---------------------------------------------------------------------------------------------------
  disposers.push(addCinema(sim, panel, viewShift));
  model = derive();
  offset = bestOffset(room, mode(), model.geometry.moonAngle, null);
  syncMoonButton();
  syncPlayButtons();
  syncViewButtons();
  syncCameraButtons();
  syncExaggeration();
  measure();
  // Two passes: the pose depends on where the bodies are, and that is only known once they have been placed.
  update(0);
  rig.go({ animate: false });
  sim.start();

  // dev-only hook for automated checks; stripped from production builds
  if (import.meta.env.DEV) {
    window.__lpMoonTides = {
      sim,
      state,
      clock,
      stage,
      rig,
      get model() {
        return model;
      },
      get tideTimeH() {
        return clock.tideH;
      },
      get axisTimeYr() {
        return clock.axisYr;
      },
      setView,
      setDistance,
      setExaggeration,
      setElongation,
      setPlaying,
      setMoonPresent,
      setSunTide,
      setTrueScale,
      setCamera,
      setGauge,
      reset,
      frame(dt) {
        if (state.playing) advance(dt);
        update(dt);
      },
      refresh,
    };
  }

  return () => {
    if (import.meta.env.DEV) delete window.__lpMoonTides;
    disposers.forEach((dispose) => dispose());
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
const SUPERSCRIPT = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
/** 1.0992e-6 → "1.10 × 10⁻⁶" */
function formatSci(v) {
  const exp = Math.floor(Math.log10(Math.abs(v)));
  const sup = String(exp).split('').map((c) => SUPERSCRIPT[c] ?? c).join('');
  return `${fmt(v / Math.pow(10, exp), 2, 2)} × 10${sup}`;
}
function formatHours(h) {
  const minutes = Math.round(h * 60);
  return `${fmt(Math.floor(minutes / 60), 0)} ${t('units.hours')} ${fmt(minutes % 60, 0)} ${t('units.minutes')}`;
}
function formatYears(yr) {
  if (yr >= 1e6) return t(`${KEYS}.axis.myr`, { n: fmt(yr / 1e6, 2, 2) });
  return t(`${KEYS}.axis.kyr`, { n: fmt(yr / 1000, 1, yr >= 1e5 ? 0 : 1) });
}
