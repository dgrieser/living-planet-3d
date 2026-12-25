/**
 * The control panel, in the order every simulation of this site uses: what the visitor plays with (time, place, moments,
 * water), one folded section for the rest, the readouts, the legend, and what is real about it.
 *
 * The panel holds no state of its own: it shows `state` and calls `actions`.
 */
import { t, bindText, bindAttr, onLanguageChange, formatNumber } from '../../../lib/i18n.js';
import {
  el, createPanel, createPanelShift, createCollapsibleSection, createControlRow, createSlider, createButton, createResetButton, createViewToggles, createInfoCard,
} from '../../../lib/ui.js';
import { addCinema } from '../../../lib/cinema.js';
import { QUALITY_IDS } from '../core/quality.js';
import { PRESET_IDS } from '../model/weatherModel.js';
import { PLACES, MOMENTS } from '../model/moments.js';
import { AREA_IDS } from '../data/sources.js';
import { topocentric, moonPhase } from '../model/ephemeris.js';
import { createTimeControls, formatInstant } from './time.js';
import { createFilmstrip } from './moments.js';

const KEYS = 'sims.earth';
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const PROVENANCE = [['measured', '#8fd6a8'], ['modelled', '#7cc4ff'], ['invented', '#f0c27a']];

export const WATER = Object.freeze({ min: -8, max: 6, step: 0.1 });

const number = (v, digits = 0) => formatNumber(v, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const signed = (v, digits = 1) => `${v > 0.04 ? '+' : ''}${number(Math.abs(v) < 0.05 ? 0 : v, digits)}`;
const distance = (m) => (m < 1000 ? `${number(m, m < 10 ? 1 : 0)}\u2009m` : `${number(m / 1000, m < 20000 ? 1 : 0)}\u2009km`);

function chips(ids, { labelKey, onSelect, className }) {
  const root = el('div', className, { role: 'group' });
  const buttons = ids.map((id) => {
    const b = createButton({ labelKey: labelKey(id), onClick: () => onSelect(id) });
    b.el.classList.add('lp-presets__btn');
    root.append(b.el);
    return { id, el: b.el };
  });
  return {
    el: root,
    select(id) {
      for (const b of buttons) b.el.setAttribute('aria-pressed', String(b.id === id));
    },
  };
}

/**
 * @param {{ container: HTMLElement, viewport: HTMLElement, clock: object, state: object, prefs: object, defaults: object,
 *   place: () => object, setViewShift: (px: number, opts?: object) => void, actions: Record<string, Function> }} opts
 */
export function createEarthPanel({ container, viewport, clock, state, prefs, defaults, place, setViewShift, actions }) {
  const disposers = [];
  // the shared cinema helper wants a three.js scene for its guide layers; here the guides are page elements
  const stage = { setViewShift, scene: { traverse() {} }, camera: { layers: { enable() {}, disable() {} } }, requestRender() {} };
  const viewShift = createPanelShift({ sim: stage, viewport });
  const viewsOf = (area) => [...PLACES[area].map(({ id }) => ({ id, labelKey: `${KEYS}.places.${id}` })), { id: 'space', labelKey: `${KEYS}.places.space` }];
  const panel = createPanel({
    onToggle: () => viewShift.sync(),
    onReset: () => { view.reset(); actions.reset(); },
    camera: { views: viewsOf(state.area), onSelect: (id) => actions.goToPlace(id) },
  });

  // --- when ----------------------------------------------------------------------------------------------------------------
  const time = createTimeControls({ clock, place, onChange: actions.timeChanged });

  // --- where ---------------------------------------------------------------------------------------------------------------
  const areas = chips([...AREA_IDS, 'space'], {
    className: 'lp-presets lp-presets--3 lp-earth-areas',
    labelKey: (id) => `${KEYS}.areas.${id}.name`,
    onSelect: (id) => (id === 'space' ? actions.goToPlace('space') : actions.goToArea(id)),
  });
  bindAttr(areas.el, { 'aria-label': `${KEYS}.sections.places` });
  const places = Object.fromEntries(AREA_IDS.map((area) => {
    const row = chips(PLACES[area].map((p) => p.id), { className: 'lp-earth-chips', labelKey: (id) => `${KEYS}.places.${id}`, onSelect: actions.goToPlace });
    bindAttr(row.el, { 'aria-label': `${KEYS}.areas.${area}.name` });
    return [area, row];
  }));
  const film = createFilmstrip({ moments: MOMENTS, onSelect: (moment) => actions.playMoment(moment.id) });

  // --- water ---------------------------------------------------------------------------------------------------------------
  const water = el('div', 'lp-group');
  const level = createSlider({
    labelKey: `${KEYS}.water.level`, min: WATER.min, max: WATER.max, step: WATER.step, value: 0, format: (v) => `${signed(v)}\u2009m`,
    onChange: (v) => actions.setWater('set', v),
  });
  const tideNow = createResetButton({ labelKey: `${KEYS}.water.tide`, onClick: () => actions.setWater('tide') });
  const levelRow = createControlRow(level, tideNow);
  const drain = createButton({ labelKey: `${KEYS}.water.drain`, slim: true, onClick: () => actions.setWater(state.water === 'drained' ? 'tide' : 'drained') });
  water.append(levelRow.el, drain.el);

  panel.add(time, areas.el, ...Object.values(places).map((p) => p.el), bindText(el('p', 'lp-subheading'), `${KEYS}.sections.moments`), film.el, water);

  // --- the rest, folded ------------------------------------------------------------------------------------------------------
  const more = createCollapsibleSection({ titleKey: `${KEYS}.sections.more`, open: false });
  const weather = chips(['real', ...PRESET_IDS], {
    className: 'lp-earth-chips lp-earth-chips--row',
    labelKey: (id) => `${KEYS}.weather.${id}`,
    onSelect: (id) => actions.setWeather(id === 'real' ? null : id),
  });
  bindAttr(weather.el, { 'aria-label': `${KEYS}.sections.weather` });
  const walk = createButton({ labelKey: `${KEYS}.controls.walk`, slim: true, onClick: () => actions.toggleWalk() });
  const share = createButton({ labelKey: `${KEYS}.controls.share`, slim: true, onClick: () => actions.share() });
  const buttons = el('div', 'lp-button-row');
  buttons.append(walk.el, share.el);
  const slider = (name, options, onChange) => {
    const s = createSlider({ labelKey: `${KEYS}.controls.${name}`, value: state[name], snapTo: defaults[name], onChange: (v) => { state[name] = v; onChange(v); }, ...options });
    const row = createControlRow(s, createResetButton({ onClick: () => s.setValue(defaults[name]) }));
    return { slider: s, row };
  };
  const exposure = slider('exposure', { min: -3, max: 3, step: 0.1, format: (v) => `${signed(v)}\u2009EV` }, actions.setExposure);
  const fov = slider('fov', { min: 20, max: 90, step: 1, unitKey: 'units.degrees', decimals: 0 }, actions.setFov);
  const quality = chips(QUALITY_IDS, { className: 'lp-presets lp-presets--compact lp-earth-quality', labelKey: (id) => `${KEYS}.quality.${id}`, onSelect: actions.setQuality });
  bindAttr(quality.el, { 'aria-label': `${KEYS}.controls.quality` });
  const view = createViewToggles({ state, prefs, defaults, onChange: actions.viewChanged });
  const toggles = Object.fromEntries(['labels', 'clouds', 'trees'].map((name) => [name, view.toggle(name, `${KEYS}.controls.${name}`)]));
  more.add(
    bindText(el('p', 'lp-subheading'), `${KEYS}.sections.weather`), weather.el,
    buttons,
    exposure.row, fov.row,
    bindText(el('p', 'lp-subheading'), `${KEYS}.controls.quality`), quality.el,
    ...Object.values(toggles),
  );

  // --- readouts ----------------------------------------------------------------------------------------------------------------
  const facts = el('dl', 'lp-facts lp-facts--accent');
  const rows = Object.fromEntries(['localTime', 'sun', 'moon', 'weather', 'wind', 'clouds', 'water', 'nextWater', 'camera', 'source'].map((id) => {
    const dt = bindText(el('dt'), `${KEYS}.readout.${id}`);
    const dd = el('dd');
    facts.append(dt, dd);
    return [id, { dt, dd }];
  }));
  const show = (id, text) => {
    const { dt, dd } = rows[id];
    dt.hidden = dd.hidden = text === null;
    if (text !== null && dd.textContent !== text) dd.textContent = text;
  };
  const legend = el('div', 'lp-legend');
  for (const [id, color] of PROVENANCE) {
    const item = el('div', 'lp-legend__item');
    const swatch = el('span', 'lp-legend__swatch lp-legend__swatch--dot', { 'aria-hidden': 'true' });
    swatch.style.color = color;
    item.append(swatch, bindText(el('span'), `${KEYS}.legend.${id}`));
    legend.append(item);
  }
  panel.add(
    more, facts, legend,
    createInfoCard({ titleKey: `${KEYS}.info.title`, bodyKey: `${KEYS}.info.body`, open: false }),
    createInfoCard({ titleKey: `${KEYS}.model.title`, bodyKey: `${KEYS}.model.body`, open: false }),
  );
  panel.setHeadline(time.headline); // phones: the time of day stays in reach under the picture
  container.append(panel.el);
  viewShift.attach(panel);
  disposers.push(viewShift.dispose, addCinema(stage, panel, viewShift));

  const zone = () => place().zone;
  const clockTime = (ms) => formatInstant(ms, zone(), { hour: '2-digit', minute: '2-digit' });

  /** Everything that follows the world; a few times a second is enough. @param {object|null} session the running engine with its parts */
  function update(session) {
    time.update();
    const report = session?.modules.weather?.status;
    const here = report?.windSpeed !== undefined && state.hero;
    const v = report?.values;
    const weatherNow = here ? t(`${KEYS}.readout.weatherValue`, { condition: t(`${KEYS}.conditions.${report.condition}`), temperature: number(v.temperature) }) : null;
    const height = session ? distance(Math.max(0, session.controls.pose.agl)) : null;
    panel.setStatus({ value: weatherNow ?? height ?? '', note: here ? t(state.place ? `${KEYS}.places.${state.place}` : `${KEYS}.areas.${state.area}.name`) : height ? t(`${KEYS}.readout.camera`) : '' });
    if (panel.collapsed) return;
    const ms = clock.simTime;
    const date = new Date(ms);
    const { lat, lon } = place();
    show('localTime', formatInstant(ms, zone(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
    const sun = topocentric('sun', date, lat, lon, 0, { refraction: true });
    const direction = (degrees) => t(`${KEYS}.compass.${COMPASS[Math.round(degrees / 45) % 8]}`);
    show('sun', t(`${KEYS}.readout.${sun.altitudeDeg > -0.3 ? 'above' : 'below'}`, { angle: number(Math.abs(sun.altitudeDeg), Math.abs(sun.altitudeDeg) < 10 ? 1 : 0), direction: direction(sun.azimuthDeg) }));
    const phase = moonPhase(date);
    show('moon', t(`${KEYS}.readout.moonValue`, { phase: t(`${KEYS}.moonPhases.${phase.name}`), lit: number(phase.fraction * 100) }));

    show('weather', weatherNow);
    show('wind', here ? t(`${KEYS}.readout.windValue`, { speed: number(report.windSpeed * 3.6), direction: direction(report.windFrom) }) : null);
    show('clouds', here ? `${number((1 - (1 - v.cloudLow) * (1 - v.cloudMid) * (1 - v.cloudHigh)) * 100)}\u2009%` : null);
    show('source', here ? t(`${KEYS}.weatherSource.${report.source}`) : null);

    const tide = state.area === 'fanoe' ? session?.water : null;
    water.hidden = state.area !== 'fanoe';
    if (tide) {
      const now = tide.level(ms);
      show('water', state.water === 'tide' ? t(`${KEYS}.readout.waterValue`, { level: signed(now.level), trend: t(`${KEYS}.water.${now.rising ? 'rising' : 'falling'}`), source: t(`${KEYS}.water.source.${now.source}`) })
        : t(`${KEYS}.readout.waterByHand`, { level: signed(session.engine.env.seaLevel.value) }));
      const next = tide.next(ms);
      show('nextWater', next.high && next.low ? t(`${KEYS}.readout.nextWaterValue`, { high: clockTime(next.high.t ?? next.high.time), low: clockTime(next.low.t ?? next.low.time) }) : null);
      if (state.water !== 'set' && document.activeElement !== level.input) level.setValue(Math.min(WATER.max, Math.max(WATER.min, session.engine.env.seaLevel.value)), { silent: true });
    } else {
      show('water', null);
      show('nextWater', null);
    }
    show('camera', height);
  }

  /** Buttons and lists that follow the visitor's choices. */
  function sync(session) {
    areas.select(state.place === 'space' ? 'space' : state.area);
    for (const [area, row] of Object.entries(places)) {
      row.el.hidden = area !== state.area;
      row.select(state.place);
    }
    film.select(state.moment);
    weather.select(state.weather === null ? 'real' : typeof state.weather === 'string' ? state.weather : null);
    quality.select(state.quality);
    walk.setLabel(`${KEYS}.controls.${state.mode === 'walk' ? 'fly' : 'walk'}`);
    drain.setLabel(`${KEYS}.water.${state.water === 'drained' ? 'refill' : 'drain'}`);
    drain.el.setAttribute('aria-pressed', String(state.water === 'drained'));
    if (state.water === 'set') level.setValue(state.waterLevel, { silent: true });
    if (session) for (const name of ['clouds', 'trees']) toggles[name].el.hidden = !session.modules[name]?.setVisible;
    update(session);
  }

  let area = null;
  disposers.push(onLanguageChange(() => level.setValue(level.value, { silent: true })));

  return {
    el: panel.el,
    time, update, sync,
    get collapsed() { return panel.collapsed; },
    setCollapsed: (v) => panel.setCollapsed(v),
    setArea(next) {
      if (next === area) return;
      area = next;
      film.order(next);
      panel.setCameraViews(viewsOf(next), state.place);
    },
    showPlace: (id, announce) => panel.setCameraView(id, { announce }),
    setExposure: (v) => exposure.slider.setValue(v),
    setFov: (v) => fov.slider.setValue(v),
    dispose() {
      disposers.forEach((d) => d());
      levelRow.dispose();
      panel.dispose();
    },
  };
}
