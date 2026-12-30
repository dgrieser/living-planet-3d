/**
 * Living Earth – mount point of the simulation: the visit from the first picture on. It owns the clock and the visitor's
 * choices, opens an area (core/session.js) behind the curtain, flies in, and hands over from one area to the other.
 *
 * Query parameters: area, quality, renderer=webgl, only / without (names of MODULES), and the links of link.js.
 */
import * as THREE from 'three/webgpu';
import { bindAttr } from '../../lib/i18n.js';
import { el, createMessage, createButton } from '../../lib/ui.js';
import { createFoley } from './core/foley.js';
import { createViewPrefs } from '../../lib/prefs.js';
import { isWebGLAvailable } from '../../lib/webgl.js';
import { createSession } from './core/session.js';
import { course } from './core/flight.js';
import { QUALITY_IDS, tierOf } from './core/quality.js';
import { createDestinations } from './data/destinations.js';
import { AREAS } from './data/sources.js';
import { createClock, placeTimeZone } from './model/clock.js';
import { PLACES, SPACE, findMoment, resolveMoment } from './model/moments.js';
import { readLink, writeLink } from './link.js';
import { createEarthPanel, WATER } from './ui/panel.js';
import { createDiagnostics } from './ui/diagnostics.js';
import { createCurtain } from './ui/loading.js';
import { createCaption, createTools, createStick } from './ui/overlay.js';
import { createLabels } from './ui/labels.js';
import { createAttribution } from './ui/attribution.js';
import { formatInstant } from './ui/time.js';

/** The parts of the world in the order they are created and updated. Each file exports `create(ctx)`. */
const MODULES = {
  ground: () => import('./world/ground.js'),
  water: () => import('./world/water.js'),
  buildings: () => import('./world/buildings.js'),
  roads: () => import('./world/roads.js'),
  props: () => import('./world/props.js'),
  landmarks: () => import('./world/landmarks.js'),
  trees: () => import('./world/trees.js'),
  grass: () => import('./world/grass.js'),
  celestial: () => import('./sky/celestial.js'),
  weather: () => import('./sky/weather.js'),
  clouds: () => import('./sky/clouds.js'),
  precipitation: () => import('./sky/precipitation.js'),
};

const KEYS = 'sims.earth';

/** What a visit starts from; not remembered. */
const DEFAULTS = Object.freeze({
  place: null, moment: null, /** null: the real weather of the date; a preset; or single values */ weather: null,
  water: 'tide', waterLevel: 0, exposure: 0, mode: 'fly',
});
/** Remembered per visitor, see ../../lib/prefs.js. */
const VIEW_DEFAULTS = Object.freeze({ area: 'luebbecke', quality: 'auto', fov: 55, sounds: true, labels: true, clouds: true, trees: true });

/** Between the areas, high enough to see both: here one engine hands over to the other. */
const HALFWAY = Object.freeze({ ...SPACE, agl: 330000 });
/** Close to the other area below this height its engine takes over by itself. */
const TAKE_OVER = Object.freeze({ distance: 14000, height: 14000 });
const SHIFT_SECONDS = 0.13;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const distanceTo = (area, pose) => course(pose, AREAS[area].origin).distance;
const placeOf = (id) => {
  for (const [area, list] of Object.entries(PLACES)) {
    const place = list.find((p) => p.id === id);
    if (place) return { area, place };
  }
  return null;
};

// A tab killed during descent gets no device-loss callback. Keep only the
// named destination in this tab, and consume it once on the same page.
const FLIGHT_KEY = 'lp-earth-flight';
function saveFlight(id) {
  try {
    if (id) sessionStorage.setItem(FLIGHT_KEY, JSON.stringify({ id, page: location.href, time: Date.now() }));
    else sessionStorage.removeItem(FLIGHT_KEY);
  } catch { /* Storage is optional in private browsing. */ }
}
function takeFlight() {
  try {
    const data = sessionStorage.getItem(FLIGHT_KEY);
    if (!data) return null;
    sessionStorage.removeItem(FLIGHT_KEY);
    const { id, page, time } = JSON.parse(data);
    if (page === location.href && Date.now() - time < 90000) return placeOf(id);
  } catch { /* No usable flight to resume. */ }
  return null;
}

export default function mount(container, meta) {
  const query = new URLSearchParams(location.search);
  const link = readLink(query);
  let forceWebGL = query.get('renderer') === 'webgl';
  const prefs = createViewPrefs(meta.id, VIEW_DEFAULTS);
  const state = { ...DEFAULTS, ...prefs.values, hero: true };
  state.area = link.area ?? (Object.hasOwn(AREAS, state.area) ? state.area : VIEW_DEFAULTS.area);
  state.quality = [query.get('quality'), state.quality].find((q) => QUALITY_IDS.includes(q)) ?? 'auto';
  const resume = takeFlight();
  if (resume) {
    state.area = resume.area;
    link.pose = resume.place;
    link.moment = undefined;
  }
  state.fov = Math.min(90, Math.max(20, state.fov));
  const only = query.get('only')?.split(',');
  const without = query.get('without')?.split(',') ?? [];
  const parts = Object.entries(MODULES).filter(([name]) => (!only || only.includes(name)) && !without.includes(name));

  const clock = createClock();
  const destinations = createDestinations();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const touch = window.matchMedia('(pointer: coarse)');

  let session = null;
  /** counts the areas opened; a visit that is no longer the current one stops at the next step */
  let visit = 0;
  let disposed = false;
  /** a flight in, a cut or a change of area is under way */
  let busy = true;
  /** counts the changes of place that set `busy`: only the latest one may clear it */
  let turn = 0;
  /** Where the camera is on its way to, { area, to | moment }, until it is there or the visitor takes over: an engine that has to be replaced meanwhile goes on to it. */
  let goal = null;
  /** the development hook has taken over */
  let captured = false;
  let failed = false;
  let lastLoss = -Infinity;
  /** how far the picture has moved out from under the panel, and where to (CSS pixels) */
  const shift = { now: { x: 0, y: 0 }, to: { x: 0, y: 0 } };

  // --- the page -------------------------------------------------------------------------------------------------------------
  container.classList.add('lp-earth');
  const viewport = el('div', 'lp-sim__viewport');
  container.append(viewport);
  const diagnostics = createDiagnostics(container, () => session, query.get('debug'));
  if (resume) diagnostics.log(`Resuming interrupted flight to ${resume.place.id}`);
  const labels = createLabels(container, { areas: AREAS, onArea: (id) => goToArea(id) });
  labels.visible = state.labels;
  const attribution = createAttribution(container);
  const caption = createCaption(container);
  const sound = createFoley(state.sounds);
  const stick = createStick(container, () => session?.controls.stick, sound.unlock);
  const tools = createTools(container, {
    onShare: share,
    onZoom: (step) => session?.controls.zoomBy(step),
    onWalk: () => toggleWalk(),
    onDrive() {
      session?.engine.renderer.domElement.focus({ preventScroll: true });
      session?.controls.setMode(state.mode === 'drive' ? 'fly' : 'drive');
    },
    onPedal(key, down) {
      if (down) session?.controls.pedals.add(key);
      else session?.controls.pedals.delete(key);
    },
    onJump: () => session?.controls.jump(),
    sounds: state.sounds,
    onSound(on) {
      state.sounds = on;
      prefs.set('sounds', on);
      sound.setEnabled(on);
      if (state.mode === 'drive') sound.driving(on);
    },
  });
  const veil = el('div', 'lp-earth-veil', { 'aria-hidden': 'true' });
  container.append(veil);
  const curtain = createCurtain(container);

  // --- where and when the visitor is ------------------------------------------------------------------------------------------
  const spot = { lat: 0, lon: 0, zone: null, key: '' };
  /** The place whose clock and Sun the panel shows: the area, or the ground below the camera far away from it. */
  function place() {
    const { origin, timeZone } = AREAS[state.area];
    const pose = session?.controls.pose;
    const away = pose && pose.agl < 3e6 && distanceTo(state.area, pose) > 1.2e6;
    const key = away ? `${Math.round(pose.lat)}|${Math.round(pose.lon)}` : state.area;
    if (key !== spot.key) {
      Object.assign(spot, away ? { lat: Math.round(pose.lat), lon: Math.round(pose.lon), zone: placeTimeZone({ lonDeg: pose.lon }) } : { ...origin, zone: placeTimeZone({ timeZone }) }, { key });
    }
    return spot;
  }
  const localTime = () => formatInstant(clock.simTime, place().zone);

  function setStartTime() {
    if (typeof link.time === 'number') {
      clock.setTime(link.time);
      clock.setPlaying(false);
    } else clock.goLive();
  }

  // --- per frame ----------------------------------------------------------------------------------------------------------------
  let sinceUpdate = 1;
  let restingFor = 0;
  let orbit = 0;
  let preloading = false;
  function onBefore(tick) {
    panel.time.advance(tick.dt);
    // Drift around the two destinations without speeding up the clock or its weather.
    const controls = session?.controls;
    if (state.place !== 'space') orbit = 0;
    else if (!busy && !captured && !motion.matches && controls?.mode === 'fly' && !controls.flying && controls.pose.agl > 1e6) {
      orbit += tick.dt / 32;
      controls.orbitTo(SPACE.lon - 24 * Math.sin(orbit));
    }
    const { now, to } = shift;
    for (const k of ['x', 'y']) {
      now[k] += (to[k] - now[k]) * (1 - Math.exp(-tick.dt / SHIFT_SECONDS));
      if (Math.abs(to[k] - now[k]) < 0.4) now[k] = to[k];
    }
  }
  function onFrame(tick) {
    if (!session) return;
    const { engine, controls } = session;
    labels.update(engine, viewport.clientWidth, viewport.clientHeight);
    tools.swimming(controls.swimming);
    sinceUpdate += tick.dt;
    if (sinceUpdate < 0.25) return;
    restingFor = controls.flying || busy ? 0 : restingFor + sinceUpdate;
    sinceUpdate = 0;
    state.hero = engine.state.hero;
    if (!preloading && !busy && !captured && controls.pose.agl > 1e6) {
      preloading = true;
      destinations.start(state.area).catch(() => {}); // optional, the foreground loader can retry
    }
    panel.update(session);
    if (restingFor > 0.5 && !captured) takeOver(controls.pose);
  }
  /** The visitor has come down near the other area: its own engine continues from the same place. */
  function takeOver(pose) {
    if (pose.agl > TAKE_OVER.height) return;
    const near = Object.keys(AREAS).find((id) => id !== state.area && distanceTo(id, pose) < TAKE_OVER.distance);
    if (near) changeArea(near, { from: pose });
  }

  // --- opening an area ------------------------------------------------------------------------------------------------------------
  /** Resolves when the ground around the camera has come up, or after `max` seconds. @returns {Promise<boolean>} still wanted */
  async function ready(mine, max, from = null) {
    const { engine, modules, controls } = session;
    const orbitView = controls.pose.agl > 1e6;
    const start = performance.now();
    const firstFrame = engine.stats.frame;
    let calm = 0;
    let most = 1;
    while (mine === visit && !disposed && session) {
      await wait(80);
      if (mine !== visit || !session) return false; // another visit began meanwhile
      const elapsed = (performance.now() - start) / 1000;
      const pending = engine.terrain.stats.pending ?? 0;
      most = Math.max(most, pending);
      if (from !== null) curtain.progress(from + (0.99 - from) * Math.min(1, Math.max(1 - pending / most, 0) * Math.min(1, elapsed / 1.2)), 'ground');
      // Orbital frames use the global maps. Local tiles and ground objects
      // can keep loading after the curtain lifts, including on an area change.
      const readyToShow = orbitView ? modules.ground?.idle !== false && (modules.weather?.idle !== false || elapsed > 2) : session.idle;
      calm = engine.stats.frame > firstFrame + 6 && readyToShow ? calm + 1 : 0;
      if (calm > 2 || elapsed > max || captured) return mine === visit && !disposed;
    }
    return false;
  }

  function fail(error) {
    if (disposed || failed) return;
    diagnostics.error('Load', error);
    diagnostics.attach(null);
    console.error('[living-earth]', error);
    failed = true;
    visit++;
    veil.classList.remove('is-drawn');
    session?.dispose();
    session = null;
    curtain.hide({ immediate: true });
    const kind = isWebGLAvailable() ? 'loadFailed' : 'webgl';
    const again = createButton({ labelKey: `${KEYS}.loading.retry`, variant: 'primary', onClick: () => location.reload() });
    container.append(createMessage({ titleKey: `errors.${kind}Title`, bodyKey: `errors.${kind}Body`, actions: [again] }).el);
  }
  /** The picture stopped. The graphics device may just have been taken away (a phone waking up): once, start over in place. */
  function onStopped(error) {
    if (disposed || !session) return;
    diagnostics.error('Renderer stopped', error);
    const pose = session.controls.pose;
    if (performance.now() - lastLoss < 60000) {
      fail(error);
      return;
    }
    lastLoss = performance.now();
    console.warn('[living-earth] starting over:', error.message);
    if (session.engine.renderer.backend.isWebGPUBackend && query.get('renderer') !== 'webgpu') {
      forceWebGL = true;
      diagnostics.log('Retrying with WebGL2 after WebGPU stopped');
    }
    const { area = state.area, to, moment } = goal ?? {};
    // Retry at the destination without replaying a failed descent.
    const target = to === SPACE ? spacePose() : to ?? pose;
    changeArea(area, { from: moment ? undefined : target, moment, recovery: true });
  }

  /** Opens an area behind the curtain. @returns {Promise<number>} the number of the visit, 0 when it was given up */
  async function open(area, picture) {
    const mine = ++visit;
    diagnostics.log(`Opening ${area} · ${state.quality} · ${forceWebGL ? 'WebGL2' : 'automatic renderer'}`);
    diagnostics.attach(null);
    curtain.show(picture);
    session?.dispose();
    session = null;
    state.area = area;
    attribution.setArea(area);
    labels.setArea(area);
    panel.setArea(area);
    let next;
    try {
      let tier;
      do {
        next?.dispose(); // the visitor chose another quality while this one was loading
        tier = tierOf(state.quality);
        next = await createSession({
          container: viewport, area, sources: destinations.get(area), quality: state.quality, forceWebGL, parts, clock, state,
          controls: { sound, reducedMotion: () => motion.matches, onMode, onInput },
          cancelled: () => disposed || mine !== visit,
          onProgress: (share, stage) => curtain.progress(share, stage),
          onDiagnostic: diagnostics.error,
          onBefore, onFrame, onError: (error) => { if (mine === visit) onStopped(error); },
        });
      } while (next && tierOf(state.quality) !== tier);
    } catch (error) {
      if (mine === visit) fail(error);
      return 0;
    }
    if (!next) return 0;
    session = next;
    diagnostics.attach(session);
    const { engine, controls } = session;
    if (engine.sources.survey) attribution.setArea(area, engine.sources.survey.credit);
    labels.setPlaces(session.modules.landmarks?.list, area);
    const canvas = engine.renderer.domElement;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    bindAttr(canvas, { 'aria-label': `${KEYS}.tools.canvas` });
    controls.fov = state.fov;
    engine.state.ev = state.exposure;
    engine.state.viewShift = Object.assign(shift.now, shift.to); // the same object from here on
    applyWeather();
    applyView();
    onMode(controls.mode); // the last engine may have been left on foot
    if (import.meta.env.DEV) exposeHook();
    return mine;
  }
  /** Shows the picture at a pose as soon as it is complete. @returns {Promise<boolean>} still wanted */
  async function reveal(mine, pose, max = 14) {
    const { engine, controls } = session;
    if (!captured) {
      stand(pose);
      engine.state.fast = true;
    }
    engine.start();
    const go = await ready(mine, max, 0.6);
    if (!captured) engine.state.fast = false;
    if (!go) return false;
    if (!captured) {
      controls.place(pose); // the ground may have come up in finer detail
      engine.cut();
    }
    curtain.progress(1);
    curtain.hide({ immediate: captured });
    diagnostics.log(`Loaded ${state.area} · ${engine.terrain.stats.drawn} terrain tiles`);
    return true;
  }
  /** Puts the camera somewhere, on foot when that is at eye level. */
  function stand(pose) {
    session.controls.setMode(pose.agl < 2.5 ? 'walk' : 'fly', { move: false });
    session.controls.place(pose);
    session.engine.cut();
  }

  const spacePose = () => ({ ...SPACE, agl: session.controls.globeHeight() });

  async function arrive() {
    const first = PLACES[state.area][0];
    if (link.moment) applyMoment(link.moment);
    if (link.weather) state.weather = link.weather;
    if (link.water !== undefined) setWater(typeof link.water === 'number' ? 'set' : link.water, link.water);
    if (link.time !== undefined || !link.moment) setStartTime();
    const mine = await open(state.area);
    if (!mine) return;
    const resetDuringLoad = !!goal;
    goal = null;
    const target = resetDuringLoad ? spacePose() : link.pose ?? link.moment?.camera ?? (link.area ? first : spacePose());
    if (!(await reveal(mine, target)) || captured) return;
    if (link.moment && !resetDuringLoad) announceMoment(link.moment);
    else {
      state.place = target.id ?? null;
      const titleKey = state.place === 'space' ? `${KEYS}.places.space` : `${KEYS}.areas.${state.area}.name`;
      const textKey = state.place === 'space' ? `${KEYS}.placeTexts.space` : `${KEYS}.hints.${touch.matches ? 'touch' : 'mouse'}`;
      caption.show({ titleKey, meta: localTime, textKey, seconds: 9 });
    }
    busy = false;
    panel.sync(session);
  }

  /**
   * Hands over to the engine of another area. Without `from` the camera first climbs to a point from which both look the same.
   * @param {{ from?: object, to?: object, moment?: object, recovery?: boolean }} way  poses; a moment cuts straight to its place
   */
  async function changeArea(area, { from, to, moment, recovery = false } = {}) {
    if (failed) return;
    saveFlight(null);
    busy = true;
    const own = ++turn;
    const old = session;
    // whatever was under way, a flight in or a moment, ends here
    const way = to || moment ? { area, to, moment } : null;
    goal = way;
    veil.classList.remove('is-drawn');
    if (old) old.engine.state.fast = false;
    if (!from && !moment && old) {
      caption.hide();
      const now = old.controls.pose;
      old.controls.setMode('fly', { move: false });
      if (now.agl < HALFWAY.agl * 0.7 && !motion.matches && !(await old.controls.flyTo({ ...HALFWAY, duration: 5.5 }))) {
        if (goal === way) goal = null;
        // the visitor took over
        if (own === turn) {
          busy = false;
          applyQuality();
        }
        return;
      }
      if (session !== old) return;
    }
    const start = from ?? moment?.camera ?? (motion.matches ? to : { ...HALFWAY, ...pick(old) });
    let picture = null;
    if (old && !failed && !recovery) {
      try {
        old.engine.step(performance.now()); // the canvas can only be copied right after drawing
        picture = old.engine.renderer.domElement;
      } catch (error) {
        // an engine that starts over because it cannot draw any more: the curtain falls without a picture
        console.warn('[living-earth] no picture to hand over:', error.message);
      }
    }
    prefs.set('area', area);
    if (moment) applyMoment(moment);
    const mine = await open(area, picture);
    if (!mine || !(await reveal(mine, start))) return;
    if (goal?.to) await flyToPlace(goal.to); // not always `to`: everything may have been reset while the engine was loading
    else if (moment) announceMoment(moment);
    if (mine !== visit) return;
    if (goal === way) goal = null;
    if (own === turn) busy = false;
    panel.sync(session);
  }
  /** From high above the camera stays where it is. */
  const pick = (from) => {
    const pose = from?.controls.pose;
    return pose && pose.agl > HALFWAY.agl * 0.7 ? { lat: pose.lat, lon: pose.lon, agl: pose.agl, heading: pose.heading, pitch: pose.pitch } : {};
  };

  // --- what the visitor can do ----------------------------------------------------------------------------------------------------
  function onMode(mode) {
    if (mode !== 'fly' && state.place === 'space') onInput();
    state.mode = mode;
    tools.mode(mode);
    stick.show(mode === 'walk' && touch.matches);
    panel.sync(session);
  }
  function onInput() {
    caption.hide();
    if (state.place === null) return;
    state.place = null;
    panel.sync(session);
  }

  async function flyToPlace(target) {
    const { controls } = session;
    controls.setMode('fly', { move: false });
    Object.assign(state, { place: target.id ?? null, moment: null });
    panel.sync(session);
    const title = target.id && caption.show({ titleKey: `${KEYS}.places.${target.id}`, meta: localTime, textKey: `${KEYS}.placeTexts.${target.id}` });
    const way = { area: state.area, to: target };
    goal = way;
    orbit = 0;
    diagnostics.log(`Flying to ${target.id} from ${Math.round(controls.pose.agl)} m`);
    saveFlight(target.id !== 'space' && controls.pose.agl > TAKE_OVER.height ? target.id : null);
    const arrived = await controls.flyTo(target === SPACE ? spacePose() : target);
    diagnostics.log(`${arrived ? 'Arrived at' : 'Interrupted flight to'} ${target.id}`);
    if (goal === way) {
      goal = null;
      saveFlight(null);
    }
    if (title) caption.hide(arrived ? 7 : 0, title);
    if (arrived && target.agl < 2.5) controls.setMode('walk', { move: false });
    return arrived;
  }
  function goToPlace(id) {
    if (!session) return;
    if (id === 'space') {
      flyToPlace(spacePose());
      return;
    }
    const { area, place: target } = placeOf(id);
    if (area !== state.area) changeArea(area, { to: target });
    else flyToPlace(target);
  }
  function goToArea(id) {
    if (id !== state.area) changeArea(id, { to: PLACES[id][0] });
    else goToPlace(PLACES[id][0].id);
  }

  /** The time, the weather and the water of a moment; the camera follows separately. */
  function applyMoment(moment) {
    clock.setTime(resolveMoment(moment.when, AREAS[moment.area]));
    clock.setPlaying(false);
    panel.time.stop();
    Object.assign(state, { moment: moment.id, place: null, weather: moment.weather, water: 'tide' });
    applyWeather();
  }
  const announceMoment = (moment) => caption.show({ titleKey: `${KEYS}.moments.${moment.id}.title`, meta: localTime, textKey: `${KEYS}.moments.${moment.id}.text`, seconds: 12 });
  /** Cuts to a moment like a film does: dark for a blink, then the new picture, still turning into place. */
  async function playMoment(id) {
    const moment = findMoment(id);
    if (!session) return;
    saveFlight(null);
    if (moment.area !== state.area) {
      changeArea(moment.area, { moment });
      return;
    }
    const mine = visit;
    const { engine, controls } = session;
    busy = true;
    const own = ++turn;
    controls.cancel();
    const way = { area: state.area, moment };
    goal = way;
    caption.hide();
    veil.classList.add('is-drawn');
    await wait(motion.matches ? 0 : 420);
    if (own !== turn || mine !== visit) return; // another transition took over, and the veil with it
    applyMoment(moment);
    const { camera } = moment;
    stand(motion.matches ? camera : { ...camera, heading: camera.heading - 9, pitch: camera.pitch + 1.5 });
    engine.state.fast = true;
    panel.sync(session);
    const go = await ready(mine, 6);
    if (own !== turn) return;
    engine.state.fast = false;
    veil.classList.remove('is-drawn');
    if (goal === way) goal = null;
    if (!go || state.moment !== id) {
      busy = false;
      return;
    }
    announceMoment(moment);
    if (!motion.matches) await controls.flyTo({ ...camera, duration: 7 });
    if (own === turn) busy = false;
  }

  function applyWeather() {
    const weather = session?.modules.weather;
    if (weather && (weather.override ?? null) !== state.weather) weather.setOverride(state.weather);
  }
  function setWeather(weather) {
    Object.assign(state, { weather, moment: null });
    applyWeather();
    panel.sync(session);
  }
  function setWater(water, level) {
    state.water = water;
    if (water === 'set') state.waterLevel = Math.min(WATER.max, Math.max(WATER.min, level));
    panel.sync(session);
  }
  function timeChanged() {
    // now means now: the real weather and the real tide
    if (clock.live) Object.assign(state, { weather: null, water: 'tide' });
    state.moment = null;
    applyWeather();
    panel.sync(session);
  }
  function applyView() {
    labels.visible = state.labels;
    for (const name of ['clouds', 'trees']) session?.modules[name]?.setVisible?.(state[name]);
  }
  function toggleWalk() {
    if (state.mode !== 'walk') sound.unlock();
    session?.engine.renderer.domElement.focus({ preventScroll: true });
    session?.controls.setMode(state.mode === 'walk' ? 'fly' : 'walk');
  }
  async function share() {
    if (!session) return;
    const preset = typeof state.weather === 'string' ? state.weather : null;
    const url = writeLink({
      area: state.area, pose: session.controls.pose, time: clock.live ? 'live' : clock.simTime, weather: preset,
      moment: state.moment && !preset ? state.moment : null, water: state.water === 'tide' ? undefined : state.water === 'drained' ? 'drained' : state.waterLevel,
    });
    let done = 'copied';
    try {
      if (touch.matches && navigator.share) {
        await navigator.share({ url });
        return;
      }
      await navigator.clipboard.writeText(url);
    } catch (error) {
      if (error.name === 'AbortError') return;
      done = 'failed';
      window.history.replaceState(null, '', url);
    }
    caption.show({ titleKey: `${KEYS}.share.${done}`, textKey: `${KEYS}.share.${done}Text`, seconds: 6 });
  }
  /** Sizes of textures, shadows and tables are fixed when an engine starts: another tier gets a new one at the same place. */
  function applyQuality() {
    const { area = state.area, to, moment } = goal ?? {};
    // (while one is loading, or on the way to the other area, the next one gets it anyway)
    if (session && session.engine.quality !== tierOf(state.quality) && area === state.area) changeArea(area, { from: moment ? undefined : session.controls.pose, to, moment });
    else panel.sync(session);
  }
  function setQuality(quality) {
    state.quality = quality;
    prefs.set('quality', quality);
    applyQuality();
  }
  function reset() {
    Object.assign(state, DEFAULTS);
    link.time = undefined;
    panel.time.stop();
    setStartTime();
    panel.setExposure(DEFAULTS.exposure);
    panel.setFov(VIEW_DEFAULTS.fov);
    state.quality = VIEW_DEFAULTS.quality;
    prefs.set('quality', state.quality);
    orbit = 0;
    if (!session) goal = { area: state.area, to: SPACE };
    else if (session.engine.quality !== tierOf(state.quality)) {
      state.place = 'space';
      changeArea(state.area, { from: spacePose() });
    } else {
      applyWeather();
      goToPlace('space');
    }
  }

  const panel = createEarthPanel({
    container, viewport, clock, state, prefs, defaults: { ...DEFAULTS, ...VIEW_DEFAULTS }, place, diagnostics,
    setViewShift(x, { y = 0, animate = true } = {}) {
      Object.assign(shift.to, { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0 });
      if (!animate || motion.matches) Object.assign(shift.now, shift.to);
    },
    actions: {
      reset, goToPlace, goToArea, playMoment, setWeather, setWater, timeChanged, setQuality, viewChanged: applyView,
      setExposure: (v) => { if (session) session.engine.state.ev = v; },
      setFov: (v) => { prefs.set('fov', v); if (session) session.controls.fov = v; },
    },
  });

  panel.el.querySelector('.lp-panel__actions').prepend(...tools.actions);

  // --- development hook ---------------------------------------------------------------------------------------------------------------
  function exposeHook() {
    const mine = session;
    const { engine, modules, controls } = mine;
    let last = null;
    let dated = false;
    /** Stands at a place and looks: { lat, lon, agl | height, heading, pitch, fov, date }. Takes the camera, hides the page's own elements. */
    const look = (options) => {
      last = options;
      if (!captured) {
        captured = true;
        ui(false);
      }
      busy = false;
      goal = null;
      if (options.date || !dated) {
        clock.setTime(+new Date(options.date ?? '2026-07-10T15:00:00Z')); // without a date: a summer afternoon
        clock.setPlaying(false);
        dated = true;
      }
      controls.setMode('fly', { move: false });
      controls.place({ fov: 60, ...options });
      engine.start();
      engine.cut();
    };
    const ui = (visible) => {
      for (const node of container.children) if (node !== viewport) node.style.visibility = visible ? '' : 'hidden';
      if (!visible) curtain.hide({ immediate: true });
      if (!visible) Object.assign(shift.to, { x: 0, y: 0 });
      Object.assign(shift.now, shift.to);
    };
    const hook = {
      engine, modules, controls, clock, state, look, ui, THREE,
      idle: () => {
        if (last) controls.place({ fov: 60, ...last }); // the ground may have come up in finer detail
        return mine.idle;
      },
      get busy() { return busy; },
      ready: true,
    };
    window.__lpEarth = hook;
  }

  const onVisibility = () => { if (session) session.engine.state.paused = document.hidden; };
  document.addEventListener('visibilitychange', onVisibility);

  arrive();

  return () => {
    disposed = true;
    saveFlight(null);
    visit++;
    document.removeEventListener('visibilitychange', onVisibility);
    delete window.__lpEarth;
    diagnostics.dispose();
    destinations.dispose();
    session?.dispose();
    session = null;
    for (const part of [sound, panel, labels, attribution, caption, stick, tools, curtain]) part.dispose();
    veil.remove();
    viewport.remove();
    container.classList.remove('lp-earth');
  };
}
