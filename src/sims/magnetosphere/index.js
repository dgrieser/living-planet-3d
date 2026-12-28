/**
 * Simulation: Earth's magnetosphere ("magnetosphere") – the first layer of the "double shield" (magnetic
 * field + atmosphere).
 *
 * Lengths are Earth radii, Earth stands in the origin. +x points at the Sun, so the solar wind flows towards
 * −x; +y is the magnetic axis (north), +z is dusk.
 *
 *  - physics.js   every number: pressure, boundaries, storm index, and the budget of air, water and climate
 *                 that runs once the shield is off or the air is gone
 *  - stage.js     the picture; it eases towards the state worked out here (plasma volume, field lines, wind,
 *                 aurora, globe, Moon and Sun each have their own module)
 *  - camera.js    the views
 *  - readouts.js  the texts of the panel
 *
 * This module holds the state, runs the clocks and wires the controls. Switching the field off, removing the
 * atmosphere or switching the volcanoes off starts a clock in millions of years per second, on which
 * `physics.stepWorld` runs the history of the planet.
 */
import * as THREE from 'three';
import { addCinema } from '../../lib/cinema.js';
import { isCompact, onLayoutChange } from '../../lib/device.js';
import { t, bindText, bindAttr, onLanguageChange } from '../../lib/i18n.js';
import { createLabels } from '../../lib/labels.js';
import { createViewPrefs } from '../../lib/prefs.js';
import { createTrueScale } from '../../lib/scale.js';
import { createScene } from '../../lib/scene.js';
import { createGraphicsSection, createPanel, createPanelShift, createCollapsibleSection, createControlRow, createSlider, createToggle, createViewToggles, createButton, createResetButton, createInfoCard, createNotice, el } from '../../lib/ui.js';
import { createCamera, MAX_DISTANCE, VIEW_IDS } from './camera.js';
import { GPS_RE, ISS_RE, MOON, SUN_DEG } from './guides.js';
import * as P from './physics.js';
import { CLOCK_STEPS, clockFromSlider, createLegend, createPhysicsCard, createReadouts, createRuler, fmt, formatShare, formatYears, KEYS, sliderFromClock } from './readouts.js';
import { AIR_STRETCH, createStage, WIND_RE_PER_S } from './stage.js';
import { NO_ICE_EDGE } from './globe.js';
import './style.css';

const DEG = Math.PI / 180;
const { clamp } = P;

const DEFAULTS = Object.freeze({
  density: P.DENSITY_RANGE.default,
  speed: P.SPEED_RANGE.default,
  fieldOn: true,
  timeLapse: P.CLOCK.timeLapse.defaultMyrPerS, // Myr of the geological clock per second of scene time
  airRemoved: false, // the thought experiment: take every last bit of gas away
  carbonCycle: true, // volcanoes, weathering and the ocean's buffer in the model – off, the air is a fixed inventory
});

/** Display settings – remembered per visitor, see ../../lib/prefs.js. */
const VIEW_DEFAULTS = Object.freeze({
  showFieldLines: true,
  showBoundaries: true,
  showAurora: true,
  showLabels: true,
  trueScale: false,
});

const CAMERA_VIEWS = Object.freeze(VIEW_IDS.map((id) => ({ id, labelKey: `${KEYS}.controls.camera${id[0].toUpperCase()}${id.slice(1)}` })));

/** The boiling oceans right after the air is taken: a flash that fades over this many seconds. */
const STEAM_FADE = 2.5;
/** The picture of the planet follows the model with this time constant (s), so a scrubbed clock does not pop. */
const VISUAL_EASE = 0.45;
/** Seconds between the launch button and the impact. */
const CME_WARNING = 2.8;
/** Where a CME meets the quiet-time bow shock – the trigger when there is no wind and no boundary at all. */
const CALM_SHOCK = 14.2;

const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
const TONES = Object.freeze({
  bowShock: 0xffb27a, magnetopause: 0x86cfff, tail: 0xc9a6ff, sun: 0xffe3b8, earth: 0xa9d4ff, moon: 0xd6dbe6, orbit: 0xb4c4d2, pole: 0xe8eef8,
});

export default function mount(container, meta) {
  const viewPrefs = createViewPrefs(meta.id, VIEW_DEFAULTS);
  const state = { ...DEFAULTS, ...viewPrefs.values };
  const disposers = [];
  let time = 0; // seconds of animated time
  let cme = null; // { t, x, speed, impacted, sinceImpact }
  let staticStorm = false; // reduced-motion fallback for the CME button
  let model = null;
  // The world on the geological clock: the air budget, the water, the ground – see physics.stepWorld.
  let world = P.todayWorld();
  let steam = 0; // the oceans flashing to vapour when the air goes
  let scrubPointer = false; // the clock slider is being dragged – the running clock must not fight it
  let scrubKeyAt = -Infinity;
  // What the globe currently shows; eased towards the model every frame.
  const vis = { atm: 1, iceEdge: NO_ICE_EDGE, deep: 0, veg: 0, lights: 1, landSnow: 1, migrate: 0, capEdge: 1, rust: 0, haze: 0 };
  /** The settings the budget runs under. */
  const settings = () => ({ density: state.density, speed: state.speed, fieldOn: state.fieldOn, carbonCycle: state.carbonCycle });
  /** Today's Earth with its shield is a steady state; anything else has a history worth running. */
  const clockRunning = () => !state.fieldOn || state.airRemoved;

  const viewport = el('div', 'lp-sim__viewport');
  container.append(viewport);
  const sim = createScene({
    container: viewport,
    fov: 45,
    near: 0.1,
    far: 6000,
    background: 0x000000,
    hdr: { glare: 0.06, spread: 0.72, exposure: 1, vignette: 0.16 },
    controls: { minDistance: 1.45, maxDistance: MAX_DISTANCE[0] },
  });
  const { camera, controls } = sim;
  const stage = createStage(sim, { small: isCompact() });
  const flight = createCamera(sim, viewport, { onTaken: () => { autoFrame = false; } });
  disposers.push(flight.dispose);

  // =============================================================================================
  // model
  // =============================================================================================
  function derive() {
    const envelope = staticStorm ? 1 : cme?.impacted ? P.cmeEnvelope(cme.sinceImpact) : 0;
    const effective = P.effectiveWind(state.density, state.speed, envelope);
    const active = P.magnetosphereState(effective.density, effective.speed, { fieldOn: state.fieldOn });
    let phase = 'none';
    if (staticStorm) phase = 'impact';
    else if (cme) phase = !cme.impacted ? 'incoming' : cme.sinceImpact < P.CME.riseSeconds + P.CME.holdSeconds ? 'impact' : 'decay';
    return {
      ...active,
      // the budget integrates the steady wind: a CME sheath lasts a day, which is nothing on this clock
      world: P.worldState(world, settings()),
      envelope,
      phase,
      cmeActive: phase !== 'none',
    };
  }

  /**
   * What the globe should show. The ice edge is remapped so that today's ice line adds nothing to the texture
   * (which already has its polar ice) and a snowball freezes the equator too.
   */
  function visualTargets(w) {
    const iceShare = clamp(w.climate.iceSin / P.TODAY_ICE_SIN, 0, 1);
    const dead = w.lifeGone ? 1 : 0;
    return {
      atm: Math.min(w.fraction, 1),
      iceEdge: -0.22 + (NO_ICE_EDGE + 0.22) * iceShare,
      deep: clamp((P.CLIMATE.iceThresholdC - w.climate.meanC) / 35, 0, 1),
      // plants starve of CO₂ as the air goes, freeze before that if the cold comes first – and never
      // come back once the world has been sterilised
      veg: Math.max(P.smoothstep(0.65, 0.3, w.fraction), P.smoothstep(8, -5, w.climate.meanC), dead),
      // the lights go out between "Everest base camp" and "the death zone", or when the world freezes
      lights: P.smoothstep(0.32, 0.6, w.fraction) * P.smoothstep(-22, -6, w.climate.meanC) * (1 - dead),
      // snow needs weather: an airless freeze ices the seas over but leaves the land bare, save for frost
      landSnow: w.airless ? 0.15 : 1,
      migrate: w.migration,
      capEdge: Math.sin(w.capLatDeg * DEG),
      rust: w.rust,
      haze: w.co2Fraction,
    };
  }
  /** Ease the globe towards the model; `dt = null` snaps (start-up, reset, reduced motion). */
  function syncVisuals(dt) {
    const target = visualTargets(model.world);
    for (const key of Object.keys(vis)) {
      // the lights go out before the ice arrives
      const tau = key === 'lights' && target.lights < vis.lights ? VISUAL_EASE / 3 : VISUAL_EASE;
      vis[key] += (target[key] - vis[key]) * (dt === null ? 1 : 1 - Math.exp(-dt / tau));
    }
  }

  const cloud = { x: 0, opacity: 0, sinceImpact: -1 };
  function draw(dt) {
    if (staticStorm) Object.assign(cloud, { x: 6, opacity: 0.7, sinceImpact: 3 });
    else if (cme) {
      cloud.x = cme.x;
      // it streams past for as long as the storm holds, and thins out while the storm dies down
      const spent = cme.sinceImpact - P.CME.riseSeconds - P.CME.holdSeconds;
      cloud.opacity = cme.impacted ? 1 - P.smoothstep(0, 0.8 * P.CME.decaySeconds, spent) : Math.min(1, cme.t / 0.4);
      cloud.sinceImpact = cme.impacted ? cme.sinceImpact : -1;
    } else Object.assign(cloud, { x: 1e3, opacity: 0, sinceImpact: -1 });
    stage.update(dt, { model, vis, steam, time, state, cme: cloud });
  }

  /** After a change of the settings. While the scene is animated the next frame eases towards it. */
  function refresh() {
    model = derive();
    if (sim.reducedMotion) {
      syncVisuals(null);
      draw(null);
    }
    updateReadouts(true);
    sim.requestRender();
  }

  // =============================================================================================
  // frame
  // =============================================================================================
  function frame(dt) {
    time += dt;
    if (cme) stepCme(dt);
    if (clockRunning()) {
      // Myr per second of scene time, the budget run under the current settings
      world = P.stepWorld(world, settings(), dt * state.timeLapse * 1e6);
      syncClockSlider();
    }
    steam *= Math.exp(-dt / STEAM_FADE);
    model = derive();
    syncVisuals(dt);
    draw(dt);
    flight.step(dt);
    updateReadouts();
  }
  sim.onFrame(frame);

  /** One constant speed from the Sun to far down the tail – a shock front does not pause for anything. */
  function stepCme(dt) {
    cme.t += dt;
    cme.x = Math.max(cme.x - dt * cme.speed, -400);
    if (!cme.impacted) {
      // the storm starts when the leading edge reaches the bow shock
      const shock = Number.isFinite(model.bowShock) ? Math.min(model.bowShock, 26) : CALM_SHOCK;
      if (cme.x <= shock) {
        cme.impacted = true;
        cme.sinceImpact = 0;
      }
      return;
    }
    cme.sinceImpact += dt;
    if (cme.sinceImpact > P.CME_TOTAL_SECONDS) {
      cme = null;
    }
  }

  // =============================================================================================
  // camera and scale
  // =============================================================================================
  // Auto-frame the loss experiment only from the untouched overview. A deliberate preset, drag or zoom
  // always takes precedence.
  let autoFrame = true;
  function setCamera(id, { announce = false, auto = false, duration } = {}) {
    flight.show(id, { duration });
    autoFrame = auto;
    syncCameraButtons({ announce });
    viewShift.sync();
  }
  function frameExperiment() {
    if (!autoFrame) return;
    const id = state.airRemoved || !state.fieldOn ? 'atmosphere' : 'side';
    if (id !== flight.view) setCamera(id, { auto: true, announce: true });
  }
  disposers.push(onLayoutChange(() => flight.recompose()));

  const trueScale = createTrueScale({
    sim, viewport, active: state.trueScale,
    apply: (k) => {
      stage.setScale(k);
      if (sim.reducedMotion && model) draw(null);
    },
    caption: (on) => t(`${KEYS}.scale.${on ? 'true' : 'readable'}`, {
      air: fmt(AIR_STRETCH, 1), sun: fmt(SUN_DEG.drawn / SUN_DEG.real, 0),
    }),
  });
  disposers.push(trueScale.dispose);
  const ruler = createRuler(sim, viewport, () => trueScale.active);
  disposers.push(ruler.dispose);
  function setTrueScale(on, { animate = true } = {}) {
    state.trueScale = on;
    viewPrefs.set('trueScale', on);
    panel.setTrueScale(on);
    trueScale.set(on, { animate });
    flight.setReal(on, { duration: animate ? 1.4 : 0 });
  }

  // =============================================================================================
  // state setters
  // =============================================================================================
  function setDensity(v, { fromSlider = false } = {}) {
    state.density = clamp(Math.round(v), P.DENSITY_RANGE.min, P.DENSITY_RANGE.max);
    if (!fromSlider) densitySlider.setValue(state.density, { silent: true });
    refresh();
  }
  function setSpeed(v, { fromSlider = false } = {}) {
    state.speed = clamp(Math.round(v / 25) * 25, P.SPEED_RANGE.min, P.SPEED_RANGE.max);
    if (!fromSlider) speedSlider.setValue(state.speed, { silent: true });
    refresh();
  }
  function setFieldOn(on) {
    if (state.fieldOn === on) return;
    state.fieldOn = on;
    frameExperiment();
    syncSwitches();
    refresh();
  }
  /** Take the air away – or hand today's back; the ground keeps whatever the run did to it. */
  function setAirRemoved(removed) {
    if (state.airRemoved === removed) return;
    state.airRemoved = removed;
    frameExperiment();
    world = removed ? P.removeAtmosphere(world) : P.restoreAtmosphere(world);
    if (removed) {
      steam = model.world.water;
      // this story plays out in thousands to millions of years, so the clock slows down for it
      setTimeLapse(P.CLOCK.timeLapse.removedMyrPerS);
    } else steam = 0;
    syncSwitches();
    refresh();
  }
  function setCarbonCycle(on) {
    if (state.carbonCycle === on) return;
    state.carbonCycle = on;
    cycleToggle.setChecked(on, { silent: true });
    syncSwitches();
    refresh();
  }
  function setTimeLapse(myrPerS, { fromSlider = false } = {}) {
    const { minMyrPerS, maxMyrPerS } = P.CLOCK.timeLapse;
    state.timeLapse = clamp(myrPerS, minMyrPerS, maxMyrPerS);
    if (!fromSlider) timeLapseSlider.setValue(Math.log10(state.timeLapse), { silent: true });
    updateReadouts(true);
  }
  /** Scrub the clock: the world is re-run from today under the settings set now, held constant. */
  function setElapsed(yr, { fromSlider = false } = {}) {
    world = P.historyAt(settings(), yr, { airRemoved: state.airRemoved });
    if (!fromSlider) syncClockSlider(true);
    refresh();
  }
  let clockReading = '';
  function syncClockSlider(force = false) {
    const scrubbing = scrubPointer || performance.now() - scrubKeyAt < 1500;
    if (scrubbing && !force) return;
    const reading = formatYears(world.elapsedYr);
    if (reading === clockReading && !force) return;
    clockReading = reading;
    clockSlider.setValue(sliderFromClock(world.elapsedYr), { silent: true });
  }
  function launchCme() {
    if (sim.reducedMotion) {
      staticStorm = !staticStorm;
      refresh();
      return;
    }
    if (cme) return;
    // on the scene's clock the cloud has its own speed, so it overtakes the wind it runs into
    const speed = (WIND_RE_PER_S * P.effectiveWind(state.density, state.speed, 1).speed) / P.WIND_NOMINAL.speed;
    const shock = Number.isFinite(model.bowShock) ? Math.min(model.bowShock, 26) : CALM_SHOCK;
    cme = { t: 0, x: shock + speed * CME_WARNING, speed, impacted: false, sinceImpact: 0 };
    refresh();
  }

  // =============================================================================================
  // control panel
  // =============================================================================================
  const SPAN = { side: 0.6, tail: 0.62, polar: 0.8, atmosphere: 0.62 };
  const viewShift = createPanelShift({ sim, viewport, span: () => SPAN[flight.view] });
  const panel = createPanel({
    onToggle: () => viewShift.sync(),
    onReset: reset,
    camera: { views: CAMERA_VIEWS, onSelect: (id) => setCamera(id) },
    scale: { active: state.trueScale, onChange: (on) => setTrueScale(on) },
  });

  // --- the three switches, then the wind ---------------------------------------------------------
  const cmeButton = createButton({ labelKey: `${KEYS}.controls.launchCme`, iconName: 'flare', variant: 'primary', slim: true, onClick: launchCme });
  const fieldButton = createButton({ labelKey: `${KEYS}.controls.fieldOff`, iconName: 'magnet', slim: true, onClick: () => setFieldOn(!state.fieldOn) });
  const airButton = createButton({ labelKey: `${KEYS}.controls.removeAir`, iconName: 'air', slim: true, onClick: () => setAirRemoved(!state.airRemoved) });
  const switchRow = el('div', 'lp-button-row lp-button-row--split');
  switchRow.append(cmeButton.el, fieldButton.el, airButton.el);
  const densitySlider = createSlider({
    labelKey: `${KEYS}.controls.density`,
    unitKey: 'units.perCubicCentimeter',
    min: P.DENSITY_RANGE.min,
    max: P.DENSITY_RANGE.max,
    step: 1,
    value: state.density,
    decimals: 0,
    onChange: (v) => setDensity(v, { fromSlider: true }),
  });
  const densityRow = createControlRow(densitySlider, createResetButton({ onClick: () => setDensity(DEFAULTS.density) }));
  const speedSlider = createSlider({
    labelKey: `${KEYS}.controls.speed`,
    unitKey: 'units.kilometersPerSecond',
    min: P.SPEED_RANGE.min,
    max: P.SPEED_RANGE.max,
    step: 25,
    value: state.speed,
    decimals: 0,
    onChange: (v) => setSpeed(v, { fromSlider: true }),
  });
  const speedRow = createControlRow(speedSlider, createResetButton({ onClick: () => setSpeed(DEFAULTS.speed) }));

  // --- the unshielded clock: how fast it runs, and where it stands ---------------------------------
  const timeLapseSlider = createSlider({
    labelKey: `${KEYS}.controls.timeLapse`,
    min: Math.log10(P.CLOCK.timeLapse.minMyrPerS),
    max: Math.log10(P.CLOCK.timeLapse.maxMyrPerS),
    step: 0.05,
    value: Math.log10(state.timeLapse),
    format: (u) => t(`${KEYS}.controls.timeLapseValue`, { n: formatYears(Math.pow(10, u) * 1e6) }),
    onChange: (u) => setTimeLapse(Math.pow(10, u), { fromSlider: true }),
  });
  const timeLapseRow = createControlRow(timeLapseSlider, createResetButton({ onClick: () => setTimeLapse(DEFAULTS.timeLapse) }));
  const clockSlider = createSlider({
    labelKey: `${KEYS}.controls.elapsed`,
    min: 0,
    max: CLOCK_STEPS,
    step: 1,
    value: 0,
    // the bar has a thousand notches, the clock runs between them
    format: (u) => formatYears(u === sliderFromClock(world.elapsedYr) ? world.elapsedYr : clockFromSlider(u)),
    onChange: (u) => setElapsed(clockFromSlider(u), { fromSlider: true }),
  });
  clockSlider.input.addEventListener('pointerdown', () => {
    scrubPointer = true;
  });
  clockSlider.input.addEventListener('keydown', () => {
    scrubKeyAt = performance.now();
  });
  const endScrub = () => {
    scrubPointer = false;
  };
  window.addEventListener('pointerup', endScrub);
  window.addEventListener('pointercancel', endScrub);
  disposers.push(() => {
    window.removeEventListener('pointerup', endScrub);
    window.removeEventListener('pointercancel', endScrub);
  });
  // the clock has no play button of its own – it runs whenever the planet is left unshielded,
  // so what its scrub bar needs is the way back: today, before any of this happened
  const clockRow = createControlRow(clockSlider, createResetButton({ labelKey: `${KEYS}.controls.elapsedReset`, onClick: () => setElapsed(0) }));
  const clockControls = el('div', 'lp-clock');
  clockControls.append(clockRow.el, timeLapseRow.el);
  const cycleToggle = createToggle({ labelKey: `${KEYS}.controls.carbonCycle`, checked: state.carbonCycle, onChange: (v) => setCarbonCycle(v) });

  // --- what is shown -------------------------------------------------------------------------------
  const viewSection = createCollapsibleSection({ titleKey: `${KEYS}.sections.view`, open: false });
  const view = createViewToggles({ state, prefs: viewPrefs, defaults: VIEW_DEFAULTS, onChange: refresh });
  const toggles = {
    showFieldLines: view.toggle('showFieldLines', `${KEYS}.controls.fieldLines`),
    showBoundaries: view.toggle('showBoundaries', `${KEYS}.controls.boundaries`),
    showAurora: view.toggle('showAurora', `${KEYS}.controls.aurora`),
    showLabels: view.toggle('showLabels', `${KEYS}.controls.labels`),
  };
  const cameraRow = el('div', 'lp-presets lp-presets--2 lp-presets--compact', { role: 'group' });
  bindAttr(cameraRow, { 'aria-label': `${KEYS}.controls.camera` });
  const cameraButtons = CAMERA_VIEWS.map(({ id, labelKey }) => {
    const btn = createButton({ labelKey, onClick: () => setCamera(id) });
    btn.el.classList.add('lp-presets__btn');
    cameraRow.append(btn.el);
    return { id, el: btn.el };
  });
  function syncCameraButtons({ announce = false } = {}) {
    for (const { id, el: btn } of cameraButtons) btn.setAttribute('aria-pressed', String(flight.view === id));
    panel.setCameraView(flight.view, { announce });
  }
  if (sim.reducedMotion) viewSection.add(createNotice({ textKey: 'motion.reducedNotice' }));
  viewSection.add(cameraRow, ...Object.values(toggles), cycleToggle);

  // --- readouts --------------------------------------------------------------------------------------
  // what the flipped switches do is explained inside the box of the current conditions
  const switchNotice = el('div', 'lp-conditions__row lp-conditions__note', { role: 'status', hidden: true });
  const readouts = createReadouts(switchNotice);
  const numbers = createCollapsibleSection({ titleKey: `${KEYS}.sections.numbers`, open: !isCompact() });
  numbers.add(readouts.facts);
  const legendSection = createCollapsibleSection({ titleKey: `${KEYS}.sections.legend`, open: !isCompact() });
  legendSection.add(createLegend([
    ['fieldLines', 'linear-gradient(90deg, #4c4f86, #3f74c4 50%, #b4d8f4)'],
    ['magnetopause', css(TONES.magnetopause)],
    ['bowShock', css(TONES.bowShock)],
    ['wind', '#c9b8a6'],
    ['sheath', 'linear-gradient(90deg, #5c3a63, #b5562c 55%, #eab05c)'],
    ['tail', 'linear-gradient(90deg, #7a3444, #d07a3c)'],
    ['cme', 'linear-gradient(90deg, #a83a1c, #f09a4a)'],
    ['aurora', 'linear-gradient(90deg, #ff4fae, #4dff8a 45%, #ff4a58)'],
    ['erosion', 'linear-gradient(90deg, #6fc0ff, #9a66ff)'],
  ]));
  const infoCard = createInfoCard({ titleKey: `${KEYS}.info.title`, bodyKey: `${KEYS}.info.body`, open: !isCompact() });
  panel.add(
    switchRow, densityRow, speedRow, clockControls,
    bindText(el('p', 'lp-subheading'), `${KEYS}.conditions.title`), readouts.conditions,
    viewSection, createGraphicsSection(sim), numbers, legendSection, infoCard, createPhysicsCard(),
  );
  panel.setHeadline(switchRow);
  container.append(panel.el);
  viewShift.attach(panel);
  disposers.push(viewShift.dispose);
  disposers.push(addCinema(sim, panel, viewShift, stage.helpers));

  const hint = el('div', 'lp-sim__hint', { 'aria-hidden': 'true' });
  hint.append(bindText(el('span'), 'panel.hint'), document.createTextNode(' · '), bindText(el('span'), `${KEYS}.hint`));
  const credit = el('div', 'lp-sim__credit');
  const creditLink = el('a', '', { href: 'https://www.solarsystemscope.com/textures/', target: '_blank', rel: 'noopener noreferrer license' });
  credit.append(bindText(creditLink, `${KEYS}.credit`));
  container.append(hint, credit);

  /** One warning for whatever is switched off, and the controls that only make sense in that state. */
  function syncSwitches() {
    const { fieldOn, airRemoved } = state;
    fieldButton.setLabel(`${KEYS}.controls.${fieldOn ? 'fieldOff' : 'fieldOn'}`);
    airButton.setLabel(`${KEYS}.controls.${airRemoved ? 'restoreAir' : 'removeAir'}`);
    airButton.setIcon(airRemoved ? 'reset' : 'air');
    for (const [button, flipped] of [[fieldButton, !fieldOn], [airButton, airRemoved]]) {
      button.el.classList.toggle('lp-button--primary', flipped);
      button.el.classList.toggle('lp-button--ghost', !flipped);
    }
    syncNotice();
    for (const id of ['showFieldLines', 'showBoundaries', 'showAurora']) toggles[id].el.hidden = !fieldOn;
    clockControls.hidden = !(clockRunning() || world.elapsedYr > 0);
  }

  /**
   * What the box says follows the air there is, not the switch that was pressed: the volcanoes give a robbed
   * planet a new one, and a strong wind can take today's away without it.
   */
  function syncNotice() {
    const { fieldOn, airRemoved, carbonCycle } = state;
    const { airless, elapsedYr, climate } = model.world;
    const parts = [];
    if (clockRunning() && elapsedYr >= P.OCEANS_END_YR) parts.push('brighterSun');
    if (airless) parts.push(fieldOn ? 'airRemoved' : 'both');
    else if (airRemoved) parts.push('newAir', ...(climate.snowball ? ['newAirFrozen'] : []), ...(fieldOn ? [] : ['newAirNoField']));
    else if (!fieldOn) parts.push('fieldOff');
    // the closing sentence depends on whether the carbon cycle is in the model
    if (parts.length) parts.push(carbonCycle ? 'cycleOn' : 'cycleOff');
    const text = parts.map((key) => t(`${KEYS}.warn.${key}`)).join(' ');
    if (switchNotice.textContent !== text) switchNotice.textContent = text;
    switchNotice.hidden = !text;
    readouts.conditions.classList.toggle('is-switched', !!text);
  }

  /** The button tells where the cloud is: on its way, striking, or dying down. */
  function syncCmeButton() {
    cmeButton.setLabel(`${KEYS}.${model.cmeActive ? `storm.phase.${model.phase}` : 'controls.launchCme'}`);
    cmeButton.el.disabled = !!cme && !sim.reducedMotion;
    cmeButton.el.setAttribute('aria-pressed', String(model.cmeActive));
  }

  function updateReadouts(force = false) {
    const running = clockRunning();
    if (!readouts.update(model, state, running, force)) return;
    syncCmeButton();
    syncNotice();
    clockControls.hidden = !(running || world.elapsedYr > 0);
    // the headline of the folded panel: the storm while there is a shield, the air once there is none
    if (running) panel.setStatus({ value: formatShare(model.world.fraction), note: t(`${KEYS}.status.air`) });
    else panel.setStatus({ value: `Kp ${fmt(model.kp, 1, 1)}`, note: t(`${KEYS}.storm.level.${model.level}`) });
  }

  /** The panel header's reset: the simulation's parameters and the display settings alike; returns the way back. */
  function reset() {
    const before = { ...state };
    const worldBefore = world;
    const { view: viewBefore, free } = flight;
    const eyeBefore = camera.position.clone();
    Object.assign(state, DEFAULTS);
    view.reset();
    cme = null;
    staticStorm = false;
    time = 0;
    stage.rewind();
    world = P.todayWorld();
    steam = 0;
    if (state.trueScale) setTrueScale(false);
    writeControls();
    setCamera('side', { auto: true });
    model = derive();
    syncVisuals(null);
    refresh();
    return () => {
      Object.assign(state, before);
      for (const id of Object.keys(VIEW_DEFAULTS)) viewPrefs.set(id, state[id]);
      for (const [id, toggle] of Object.entries(toggles)) toggle.setChecked(state[id], { silent: true });
      world = worldBefore;
      if (state.trueScale) setTrueScale(true);
      writeControls();
      if (free) setCamera(viewBefore);
      else {
        flight.show(viewBefore, { duration: 0 });
        camera.position.copy(eyeBefore);
        controls.dispatchEvent({ type: 'start' });
        controls.dispatchEvent({ type: 'end' });
      }
      refresh();
    };
  }

  function writeControls() {
    densitySlider.setValue(state.density, { silent: true });
    speedSlider.setValue(state.speed, { silent: true });
    timeLapseSlider.setValue(Math.log10(state.timeLapse), { silent: true });
    cycleToggle.setChecked(state.carbonCycle, { silent: true });
    syncClockSlider(true);
    syncSwitches();
  }

  // =============================================================================================
  // labels
  // =============================================================================================
  const { guides } = stage;
  const earthBody = { position: new THREE.Vector3(), radius: 1 };
  const moonBody = { position: guides.moonPosition, radius: MOON.radius };
  const labels = createLabels(sim, viewport, { occluders: [earthBody] });
  disposers.push(labels.dispose);
  const name = (key, opts) => labels.add({ textKey: `${KEYS}.labels.${key}`, ...opts });
  const radii = (v, digits = 0) => `${fmt(v, digits)} R⊕`;
  const atNose = (v) => t(`${KEYS}.labels.atNose`, { r: radii(v, 1) });
  const orbitLabel = { color: TONES.orbit, muted: true, leader: 14, anchor: ['bottomLeft', 'bottom', 'left'] };
  const marks = {
    earth: name('earth', { body: earthBody, ring: true, minPixels: 16, color: TONES.earth, priority: 3, onClick: () => setCamera('atmosphere') }),
    moon: name('moon', { body: moonBody, ring: true, minPixels: 12, color: TONES.moon, priority: 2, detail: () => radii(MOON.distance) }),
    sun: name('sun', { position: guides.sunAnchor, color: TONES.sun, priority: 2, anchor: ['bottom', 'left'], gap: 18, detail: () => radii(P.AU / P.EARTH.radius) }),
    bowShock: name('bowShock', { position: (target) => stage.boundaryPoint(target, true, 0.15), color: TONES.bowShock, priority: 1, leader: true, anchor: ['topRight', 'right'] }),
    magnetopause: name('magnetopause', { position: (target) => stage.boundaryPoint(target, false, -0.2), color: TONES.magnetopause, priority: 1, leader: true, anchor: ['bottomRight', 'right'] }),
    tail: name('magnetotail', { position: stage.tailPoint, color: TONES.tail, priority: 0, occluders: [] }),
    geostationary: name('geostationary', { position: guides.ringPoint(guides.geostationary, P.GEOSYNC_RE), ...orbitLabel, detail: () => radii(P.GEOSYNC_RE, 1) }),
    gps: name('gps', { position: guides.ringPoint(guides.gps, GPS_RE), ...orbitLabel, detail: () => radii(GPS_RE, 1) }),
    iss: name('iss', { position: guides.ringPoint(guides.iss, ISS_RE), ...orbitLabel, detail: () => `${fmt((ISS_RE - 1) * 6371, 0)} km` }),
    north: name('north', { position: new THREE.Vector3(0, 1.1, 0), color: TONES.pole, muted: true, leader: 12, anchor: ['top', 'topRight'] }),
    south: name('south', { position: new THREE.Vector3(0, -1.1, 0), color: TONES.pole, muted: true, leader: 12, anchor: ['bottom', 'bottomRight'] }),
  };
  disposers.push(sim.onRender(syncLabels));
  function syncLabels() {
    const distance = camera.position.length();
    const { k } = trueScale;
    const edges = stage.now.shield > 0.7 && stage.now.far > 0.3 && state.showBoundaries && distance > 9;
    labels.visible = state.showLabels;
    marks.earth.visible = distance > 30 && k > 0.5;
    marks.moon.visible = k > 0.5;
    marks.bowShock.visible = marks.magnetopause.visible = edges;
    marks.bowShock.detail = Number.isFinite(model.bowShock) ? atNose(model.bowShock) : '';
    marks.magnetopause.detail = Number.isFinite(model.standoff) ? atNose(model.standoff) : '';
    marks.tail.visible = state.fieldOn && state.showFieldLines && stage.now.far > 0.3 && distance > 9;
    marks.geostationary.visible = guides.geostationary.visible && distance > 14 && distance < 70;
    marks.gps.visible = guides.gps.visible && k > 0.5 && distance > 8;
    marks.iss.visible = guides.iss.visible && k > 0.5;
    // from high above a pole its name would lie across the globe
    const steep = Math.abs(camera.position.y) / distance > 0.55;
    marks.north.visible = marks.south.visible = state.fieldOn && distance < 20 && !steep;
  }

  // --- language ---------------------------------------------------------------------------------
  disposers.push(
    onLanguageChange(() => {
      for (const slider of [densitySlider, speedSlider, timeLapseSlider, clockSlider]) slider.setValue(slider.value, { silent: true });
      syncSwitches();
      updateReadouts(true);
      sim.requestRender();
    }),
  );

  // --- go ----------------------------------------------------------------------------------------
  model = derive();
  syncVisuals(null);
  draw(null);
  writeControls();
  flight.setReal(state.trueScale, { duration: 0 });
  flight.open('side');
  syncCameraButtons();
  refresh();
  sim.start();

  // dev-only hook for automated checks; stripped from production builds
  if (import.meta.env.DEV) {
    window.__lpMagnetosphere = {
      sim, state, stage, labels, vis, flight,
      get model() {
        return model;
      },
      get cme() {
        return cme;
      },
      get time() {
        return time;
      },
      get world() {
        return world;
      },
      setDensity, setSpeed, setFieldOn, setAirRemoved, setCarbonCycle, setTimeLapse, setElapsed, launchCme, setCamera, setTrueScale, reset, refresh,
      frame(dt) {
        frame(dt);
        stage.follow();
      },
    };
  }

  return () => {
    if (import.meta.env.DEV) delete window.__lpMagnetosphere;
    disposers.forEach((d) => d());
    stage.dispose();
    panel.dispose();
    hint.remove();
    credit.remove();
    sim.dispose();
    viewport.remove();
  };
}
