/**
 * The texts of the control panel: what the numbers of physics.js say, in the visitor's language.
 */
import { t, bindText, formatNumber, getLanguage } from '../../lib/i18n.js';
import { canvasFoot, el } from '../../lib/ui.js';
import * as P from './physics.js';

export const KEYS = 'sims.magnetosphere';
export const fmt = (v, digits = 1, min = 0) => formatNumber(v, { maximumFractionDigits: digits, minimumFractionDigits: Math.min(min, digits) });

/** Years on the geological clock: 0 yr, 12 kyr, 1.5 Myr, 4.6 Gyr – and ∞ for a wind that never gets there. */
export function formatYears(yr) {
  if (!Number.isFinite(yr)) return '∞';
  const steps = [
    [1e9, 'units.gigayears'],
    [1e6, 'units.millionYears'],
    [1e3, 'units.kyr'],
  ];
  for (const [scale, unit] of steps) {
    if (yr >= scale * 0.9995) {
      const v = yr / scale;
      return `${fmt(v, v < 10 ? 1 : 0)} ${t(unit)}`;
    }
  }
  return `${fmt(yr, 0)} ${t('units.years')}`;
}

function formatDuration(hours) {
  if (hours >= 48) return t(`${KEYS}.facts.days`, { n: fmt(hours / 24, 1, 1) });
  return `${fmt(hours, 1, 1)} ${t('units.hours')}`;
}

/** Mass-loss rate: kg/s up to a tonne, t/s beyond. */
function formatRate(kgS) {
  if (kgS >= 1000) return `${fmt(kgS / 1000, kgS < 1e4 ? 1 : 0)} ${t('units.tonnesPerSecond')}`;
  return `${fmt(kgS, kgS < 10 ? 1 : 0)} ${t('units.kilogramsPerSecond')}`;
}

export const formatShare = (fraction) => {
  const pct = fraction * 100;
  return `${fmt(pct, pct < 1 ? 2 : pct < 10 ? 1 : 0)} %`;
};

const FACTS = [
  ['pressure', 'facts.pressure'],
  ['ratio', 'facts.pressureRatio'],
  ['standoff', 'facts.standoff'],
  ['bowShock', 'facts.bowShock'],
  ['transit', 'facts.transit'],
  ['aurora', 'storm.aurora'],
  ['geosync', 'storm.geosync'],
  ['elapsed', 'world.elapsed'],
  ['surfacePressure', 'world.pressure'],
  ['strip', 'world.strip'],
  ['outgas', 'world.outgas'],
  ['weather', 'world.weather'],
  ['net', 'world.net'],
  ['temp', 'world.temp'],
  ['radiation', 'world.radiation'],
  ['air', 'world.air'],
  ['ice', 'world.ice'],
  ['ocean', 'world.ocean'],
];

/**
 * One box for the current conditions – the geomagnetic index and what is left of the air, always on show,
 * so the two switches can be compared at a glance – and the list of every number behind them.
 */
export function createReadouts(warning) {
  const conditions = el('div', 'lp-readout lp-readout--conditions');
  const row = (labelKey) => {
    const node = el('div', 'lp-conditions__row');
    const value = el('div', 'lp-readout__value', { 'aria-live': 'off' });
    const pill = el('span', 'lp-state');
    const note = el('span', 'lp-state lp-state--phase', { hidden: true });
    node.append(bindText(el('div', 'lp-readout__label'), `${KEYS}.${labelKey}`), value, pill, note);
    conditions.append(node);
    return { value, pill, note };
  };
  const storm = row('storm.kp');
  const planet = row('world.atmosphere');
  conditions.append(warning);

  const facts = el('dl', 'lp-facts lp-facts--accent lp-facts--wrap');
  const cells = new Map();
  for (const [id, key] of FACTS) {
    const dd = el('dd');
    facts.append(bindText(el('dt'), `${KEYS}.${key}`), dd);
    cells.set(id, dd);
  }
  const set = (id, text) => {
    const dd = cells.get(id);
    if (dd.textContent !== text) dd.textContent = text;
  };

  function writeStorm(m, w, fieldOn) {
    const noBoundary = t(`${KEYS}.storm.noBoundary`);
    const noWind = t(`${KEYS}.storm.noWind`);
    const hasWind = Number.isFinite(m.standoff);
    set('pressure', `${fmt(m.pressureNPa, m.pressureNPa < 10 ? 2 : 1, 1)} ${t('units.nanopascal')}`);
    set('ratio', `${fmt(m.pressureRatio, m.pressureRatio < 10 ? 1 : 0, 1)}×`);
    set('standoff', !fieldOn ? noBoundary : !hasWind ? noWind : `${fmt(m.standoff, 1, 1)} ${t('units.earthRadii')} · ${fmt(m.standoffKm, 0)} ${t('units.kilometers')}`);
    set('bowShock', !fieldOn ? noBoundary : !hasWind ? noWind : `${fmt(m.bowShock, 1, 1)} ${t('units.earthRadii')}`);
    set('transit', m.density > 0 && Number.isFinite(m.transitHours) ? formatDuration(m.transitHours) : noWind);
    const level = fieldOn ? m.level : 'unshielded';
    storm.value.textContent = fieldOn ? `Kp ${fmt(m.kp, 1, 1)}` : '—';
    storm.pill.textContent = t(`${KEYS}.storm.level.${level}`);
    storm.pill.className = `lp-state lp-state--kp-${level}`;
    if (!fieldOn || (m.auroraIntensity <= 0 && w.fraction >= 0.02)) set('aurora', t(`${KEYS}.storm.noOval`));
    else if (w.fraction < 0.02) set('aurora', t(`${KEYS}.storm.noGlow`));
    else set('aurora', `${fmt(m.aurora.equatorwardLatDeg, 1, 1)}° ${t(`${KEYS}.storm.latitude`)}`);
    set('geosync', t(`${KEYS}.storm.${!fieldOn || m.geosyncExposed ? 'geosyncExposed' : 'geosyncSafe'}`));
    conditions.classList.toggle('is-storm', m.cmeActive || (fieldOn && m.kp >= 4.5));
    storm.note.hidden = m.phase === 'none';
    if (m.phase !== 'none') storm.note.textContent = t(`${KEYS}.storm.phase.${m.phase}`);
  }

  function writeWorld(w, { fieldOn, carbonCycle }, running) {
    const K = `${KEYS}.world`;
    planet.value.textContent = formatShare(w.fraction);
    planet.pill.textContent = t(`${K}.stage.${w.stage}`);
    planet.pill.className = `lp-state lp-state--world-${w.stage}`;
    // a stopped clock is only worth a word once it has run
    const note = running ? (w.beyondSun ? 'beyondSun' : w.elapsedYr >= P.OCEANS_END_YR ? 'airOnly' : null) : w.elapsedYr > 0 ? 'halted' : null;
    planet.note.hidden = !note;
    if (note) planet.note.textContent = t(`${K}.${note}`);
    conditions.classList.toggle('is-airless', w.airless);

    set('elapsed', formatYears(w.elapsedYr));
    const pressure = w.pressureHPa < 1 ? `${fmt(w.pressureHPa * 100, 1)} Pa` : `${fmt(w.pressureHPa, w.pressureHPa < 10 ? 1 : 0)} ${t('units.hectopascal')}`;
    set('surfacePressure', w.co2Fraction >= 0.005 ? `${pressure} · ${t(`${K}.co2Share`, { n: fmt(w.co2Fraction * 100, w.co2Fraction < 0.1 ? 1 : 0) })}` : pressure);
    // the three flows that make the budget – blank where nothing flows
    set('strip', fieldOn ? t(`${K}.none`) : formatRate(w.stripKgS));
    set('outgas', carbonCycle ? formatRate(w.outgasKgS) : t(`${K}.none`));
    set('weather', carbonCycle && w.weatherKgS > 0.05 ? formatRate(w.weatherKgS) : t(`${K}.none`));
    set('net', !carbonCycle && fieldOn ? t(`${K}.none`) : Math.abs(w.netKgS) < 0.05 ? t(`${K}.balanced`) : `${w.netKgS > 0 ? '+' : '−'}${formatRate(Math.abs(w.netKgS))}`);
    const degC = (k) => `${fmt(k - 273.15, 0)} ${t('units.celsius')}`;
    set('temp', w.airless && w.migration > 0.5
      ? t(`${K}.tempAirless`, { mean: degC(w.meanK), noon: degC(w.bare.noonK), night: degC(w.bare.nightK) })
      : t(`${K}.tempMean`, { mean: degC(w.meanK) }));
    const dose = w.doseMSvYr < 10 ? fmt(w.doseMSvYr, w.doseMSvYr < 1 ? 2 : 1) : fmt(w.doseMSvYr, 0);
    const storms = w.fraction < 0.1 ? ` · ${t(`${K}.${fieldOn ? 'stormsPolar' : 'stormsEverywhere'}`)}` : '';
    set('radiation', `${dose} ${t('units.millisievertPerYear')}${storms}`);
    const airKey = `${K}.air${w.breathability[0].toUpperCase()}${w.breathability.slice(1)}`;
    set('air', w.breathability === 'none' || w.breathability === 'toxic' ? t(airKey) : t(airKey, { alt: fmt(Math.min(w.altitudeM, 99999), 0) }));
    if (w.migration > 0.5) set('ice', t(`${K}.caps`, { lat: fmt(w.capLatDeg, 0) }));
    else if (w.airless || w.climate.snowball) set('ice', t(`${K}.frozenOver`));
    else set('ice', t(`${K}.iceTo`, { lat: fmt(w.climate.iceLineLatDeg, 0) }));
    let ocean;
    if (w.stage === 'decompression') ocean = t(`${K}.oceanBoiling`);
    else if (w.migration > 0.5) ocean = t(w.airless ? `${K}.oceanCaps` : `${K}.oceanMelting`);
    else if (w.airless) ocean = t(`${K}.oceanMigrating`);
    else ocean = t(`${K}.${w.climate.snowball ? 'oceanFrozen' : 'oceanLiquid'}`);
    const lost = (1 - w.water) * 100;
    if (lost >= 0.05) ocean += ` · ${t(`${K}.waterLost`, { n: fmt(lost, lost < 10 ? 1 : 0) })}`;
    set('ocean', ocean);
  }

  let last = '';
  return {
    conditions, facts,
    /** Called every frame; only a change that would show writes to the page. Returns whether it did. */
    update(m, state, running, force = false) {
      const w = m.world;
      const key = [
        state.fieldOn, state.carbonCycle, state.airRemoved, running, m.phase, m.level, w.stage, w.airless, w.climate.snowball, w.beyondSun, w.elapsedYr >= P.OCEANS_END_YR,
        m.pressureNPa.toFixed(2), m.standoff.toFixed(2), m.kp.toFixed(2), m.speed.toFixed(0), m.density.toFixed(0),
        w.pressureHPa.toPrecision(3), w.co2Fraction.toFixed(2), w.elapsedYr.toPrecision(3), w.meanC.toFixed(0),
        w.water.toFixed(3), w.capLatDeg.toFixed(0), w.doseMSvYr.toPrecision(2), w.weatherKgS.toPrecision(2),
      ].join('|');
      if (!force && key === last) return false;
      last = key;
      writeStorm(m, w, state.fieldOn);
      writeWorld(w, state, running);
      return true;
    },
  };
}

/** The collapsible "Physics" card: the caveats of the picture, then the formulas used. */
export function createPhysicsCard() {
  const details = el('details', 'lp-info lp-physics');
  const summary = el('summary', 'lp-info__summary');
  summary.append(bindText(el('span', 'lp-info__title'), `${KEYS}.physics.title`));
  const body = el('div', 'lp-info__body');
  details.append(summary, body);
  const caveats = ['storm.schematic', 'controls.cmeHint', 'world.schematic', 'physics.pictureNote'];
  const formulas = ['pressure', 'standoff', 'shue', 'shock', 'kp', 'aurora', 'escape', 'volcanism', 'greenhouse', 'iceLine', 'sublimation', 'radiation'];
  for (const key of caveats) body.append(bindText(el('div', 'lp-notice lp-notice--info', { role: 'note' }), `${KEYS}.${key}`));
  for (const id of formulas) {
    const block = el('div', 'lp-formula');
    block.append(
      bindText(el('p', 'lp-formula__label'), `${KEYS}.physics.${id}Label`),
      bindText(el('code', 'lp-formula__code'), `${KEYS}.physics.${id}Formula`),
      bindText(el('p', 'lp-formula__note'), `${KEYS}.physics.${id}Note`),
    );
    body.append(block);
  }
  body.append(bindText(el('p', 'lp-formula__note'), `${KEYS}.physics.scaleNote`));
  return details;
}

/** The scale bar on the canvas, in round numbers of Earth radii. It is valid at the distance of Earth. */
export function createRuler(sim, viewport, isShown) {
  const node = el('div', 'lp-ms-ruler', { hidden: true });
  const bar = el('span', 'lp-ms-ruler__bar', { 'aria-hidden': 'true' });
  const text = el('span');
  node.append(bar, text);
  const foot = canvasFoot(viewport);
  foot.insertBefore(node, foot.querySelector('.lp-scale-note'));
  let drawn = '';
  const offRender = sim.onRender(() => {
    if (node.hidden === isShown()) node.hidden = !isShown();
    if (node.hidden) return;
    const { camera } = sim;
    const pixels = (viewport.clientHeight * camera.projectionMatrix.elements[5]) / 2 / camera.position.length();
    const wish = 130 / pixels;
    const decade = 10 ** Math.floor(Math.log10(wish));
    const radii = decade * [5, 2, 1].find((step) => step * decade <= wish);
    const width = Math.round(radii * pixels);
    const next = `${radii} ${width} ${getLanguage()}`;
    if (next === drawn) return;
    drawn = next;
    bar.style.width = `${width}px`;
    const km = radii * (P.EARTH.radius / 1000);
    text.textContent = `${fmt(radii, 1)} R⊕ · ${fmt(Number(km.toPrecision(3)), 0)} ${t('units.kilometers')}`;
  });
  return {
    dispose() {
      offRender();
      node.remove();
    },
  };
}

/** entries: [key, CSS colour or gradient] */
export function createLegend(entries) {
  const legend = el('div', 'lp-legend');
  for (const [key, paint] of entries) {
    const item = el('div', 'lp-legend__item');
    const swatch = el('span', 'lp-legend__swatch lp-ms-swatch', { 'aria-hidden': 'true' });
    swatch.style.background = paint;
    item.append(swatch, bindText(el('span'), `${KEYS}.legend.${key}`));
    legend.append(item);
  }
  return legend;
}

// --- the clock slider: 0 is the moment of the switch, then 1 kyr … 100 Gyr on a log scale ------------------
export const CLOCK_STEPS = 1000;
const CLOCK_MIN_YR = 1e3; // new air shows up within thousands of years
const DECADES = Math.log10(P.CLOCK.maxYr / CLOCK_MIN_YR);
export const clockFromSlider = (u) => (u <= 0 ? 0 : CLOCK_MIN_YR * Math.pow(10, (DECADES * u) / CLOCK_STEPS));
export function sliderFromClock(yr) {
  if (yr < CLOCK_MIN_YR * 0.5) return 0;
  return P.clamp(Math.round((CLOCK_STEPS * Math.log10(Math.max(yr, CLOCK_MIN_YR) / CLOCK_MIN_YR)) / DECADES), 0, CLOCK_STEPS);
}
