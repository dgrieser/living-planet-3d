/**
 * Interface parts that only this simulation has: the date row, the picker with the ten bodies, the
 * legend and the card with the facts about one body.
 */
import * as THREE from 'three';
import { t, bindText, bindAttr, formatNumber, getLocale } from '../../lib/i18n.js';
import { isTouch } from '../../lib/device.js';
import { createButton, el } from '../../lib/ui.js';
import { planetPosition, orbitalPeriodDays, apsides, dateToJD, jdToDate, AU_KM, DAYS_PER_YEAR } from './kepler.js';
import { SUN } from './planets.js';
import './style.css';

const KEYS = 'sims.solarOrbit';
const EARTH_RADIUS_KM = 6371;
const FADE = 36; // px over which the strip of globes fades out at an end that goes on

const dt = (key) => bindText(el('dt'), key);
const dd = (text) => {
  const node = el('dd');
  node.textContent = text;
  return node;
};
const cssColor = (hex) => `#${new THREE.Color(hex).getHexString()}`;
const fixed = (value, digits) => formatNumber(value, { maximumFractionDigits: digits, minimumFractionDigits: digits });

export function formatDistance(au) {
  return `${fixed((au * AU_KM) / 1e6, 1)} ${t('units.millionKm')} (${fixed(au, 3)} ${t('units.au')})`;
}

let formatter = null;
let formatterLocale = null;
/** "25 Dec 2026" in the visitor's language. */
export function formatDate(jd) {
  const locale = getLocale();
  if (formatterLocale !== locale) {
    formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
    formatterLocale = locale;
  }
  return formatter.format(jdToDate(jd));
}

function toISODate(date) {
  const pad = (value, length) => String(value).padStart(length, '0');
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

/** Date picker (1800–2050) with the running date of the simulation. */
export function createDateControl({ getJD, onChange }) {
  const id = `date-${Math.random().toString(36).slice(2, 8)}`;
  const wrap = el('div', 'lp-control lp-date');
  const row = el('div', 'lp-control__row');
  const label = bindText(el('label', 'lp-control__label', { for: id }), `${KEYS}.controls.date`);
  const current = el('output', 'lp-date__current', { for: id, 'aria-live': 'off' });
  row.append(label, current);
  const inputRow = el('div', 'lp-date__row');
  const input = el('input', 'lp-date__input', { type: 'date', id, min: '1800-01-01', max: '2050-12-31', required: true });
  bindAttr(input, { 'aria-label': `${KEYS}.controls.date` });
  const today = createButton({ labelKey: `${KEYS}.controls.today`, onClick: () => onChange(dateToJD(new Date())) });
  inputRow.append(input, today.el);
  const warning = bindText(el('p', 'lp-date__warning', { role: 'status' }), `${KEYS}.controls.dateOutOfRange`);
  wrap.append(row, inputRow, warning);

  let shownDay = null;
  input.addEventListener('change', () => {
    if (!input.value) return;
    const [y, m, d] = input.value.split('-').map(Number);
    if (![y, m, d].every(Number.isFinite)) return;
    const date = new Date(Date.UTC(2000, 0, 1, 12));
    date.setUTCFullYear(y, m - 1, d);
    onChange(dateToJD(date));
  });
  return {
    el: wrap,
    /** Show the simulation's date; `force` also after a change of language. */
    sync(force) {
      const jd = getJD();
      const day = Math.floor(jd + 0.5);
      if (!force && day === shownDay) return;
      shownDay = day;
      current.textContent = formatDate(jd);
      if (document.activeElement !== input) input.value = toISODate(jdToDate(jd));
    },
    setOutOfRange(v) {
      warning.classList.toggle('is-visible', v);
    },
  };
}

/** Ten small globes to fly to. */
export function createWorldPicker({ bodies, onSelect }) {
  const wrap = el('div', 'so-worlds', { role: 'group' });
  bindAttr(wrap, { 'aria-label': `${KEYS}.sections.worlds` });
  const buttons = bodies.map((def) => {
    const button = el('button', 'so-world', { type: 'button', 'aria-pressed': 'false' });
    const globe = el('span', `so-world__globe so-world__globe--${def.id}`, { 'aria-hidden': 'true' });
    globe.style.color = cssColor(def.color);
    globe.style.setProperty('--size', `${Math.round(11 + 5 * (def.radiusKm / EARTH_RADIUS_KM) ** 0.3)}px`);
    button.append(globe, bindText(el('span', null), `${KEYS}.planets.${def.id}`));
    button.addEventListener('click', () => onSelect(def.id));
    wrap.append(button);
    return { id: def.id, button };
  });
  // on phones the globes are a strip to swipe through: it fades out where it goes on
  const showMore = () => {
    const rest = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft;
    wrap.style.setProperty('--before', `${Math.min(FADE, Math.max(0, wrap.scrollLeft))}px`);
    wrap.style.setProperty('--after', `${Math.min(FADE, Math.max(0, rest))}px`);
  };
  wrap.addEventListener('scroll', showMore, { passive: true });
  const sizes = new ResizeObserver(showMore);
  sizes.observe(wrap);
  return {
    el: wrap,
    /** Mark the world on show and bring it into sight; null = none, the strip goes back to its start. */
    setActive(id) {
      let left = 0;
      for (const { id: own, button } of buttons) {
        button.setAttribute('aria-pressed', String(own === id));
        if (own === id) left = button.offsetLeft - (wrap.clientWidth - button.offsetWidth) / 2;
      }
      wrap.scrollTo({ left, behavior: 'smooth' });
    },
    dispose: () => sizes.disconnect(),
  };
}

export function createLegend() {
  const wrap = el('div', 'lp-legend');
  const item = (key, swatchClass, color) => {
    const li = el('div', 'lp-legend__item');
    const swatch = el('span', `lp-legend__swatch ${swatchClass}`, { 'aria-hidden': 'true' });
    if (color) swatch.style.color = color;
    li.append(swatch, bindText(el('span'), key));
    wrap.append(li);
    return li;
  };
  const zone = item(`${KEYS}.legend.habitableZone`, 'so-legend__zone');
  const orbit = item(`${KEYS}.legend.earthOrbit`, '', '#7cc4ff');
  const eccentric = item(`${KEYS}.legend.eccentricOrbit`, 'lp-legend__swatch--dashed', '#ff6a50');
  return {
    el: wrap,
    /** Only what is drawn right now. */
    sync({ showZone, showOrbits, showEccentric }) {
      zone.hidden = !showZone;
      orbit.hidden = !showOrbits;
      eccentric.hidden = !showEccentric;
      wrap.hidden = !showZone && !showOrbits && !showEccentric;
    },
  };
}

const formatDays = (days) => {
  const d = Math.abs(days);
  if (d < 3) return t(`${KEYS}.card.hours`, { n: fixed(d * 24, 1) });
  if (d < 1000) return t(`${KEYS}.card.days`, { n: formatNumber(d, { maximumFractionDigits: 1 }) });
  return t(`${KEYS}.card.years`, { n: formatNumber(d / DAYS_PER_YEAR, { maximumFractionDigits: 1 }) });
};

/** Facts about the body the camera is looking at. `getState()` gives `{ def, jd, distanceAU, earthDistanceKm }`. */
export function createBodyCard({ getState, onClose }) {
  const card = el('section', 'lp-planet-card so-card', { hidden: true });
  const header = el('div', 'lp-planet-card__header');
  const title = el('h2', 'lp-planet-card__title');
  const dot = el('span', 'lp-planet-card__dot', { 'aria-hidden': 'true' });
  const name = el('span');
  title.append(dot, name);
  const close = el('button', 'lp-planet-card__close', { type: 'button' });
  close.textContent = '×';
  bindAttr(close, { 'aria-label': `${KEYS}.card.close`, title: `${KEYS}.card.close` });
  close.addEventListener('click', () => onClose());
  header.append(title, close);
  const kind = el('p', 'lp-planet-card__sub');
  const facts = el('dl', 'lp-facts');
  const tip = el('p', 'lp-planet-card__sub so-card__tip');
  card.append(header, kind, facts, tip);

  let live = []; // cells whose value changes with the date
  let shown = '';

  function render() {
    const state = getState();
    card.hidden = !state;
    if (!state) return;
    const { def, jd } = state;
    name.textContent = t(`${KEYS}.planets.${def.id}`);
    card.setAttribute('aria-label', name.textContent);
    kind.textContent = t(`${KEYS}.card.kinds.${def.id}`);
    tip.hidden = def.id !== 'jupiter'; // nothing else tells that its moons are there
    if (!tip.hidden) tip.textContent = t(`${KEYS}.card.${isTouch() ? 'moonsPinch' : 'moonsScroll'}`);
    dot.style.color = cssColor(def.orbitColor ?? def.color);
    facts.replaceChildren();
    live = [];
    const fact = (key, value) => facts.append(dt(`${KEYS}.card.${key}`), dd(value));
    const liveFact = (key, read) => {
      const cell = dd('');
      facts.append(dt(`${KEYS}.card.${key}`), cell);
      live.push({ cell, read });
    };
    const radius = `${formatNumber(def.radiusKm, { maximumFractionDigits: 0 })} ${t('units.kilometers')}`;
    const inEarths = def.radiusKm / EARTH_RADIUS_KM;
    const size = def.id === 'earth' ? radius
      : `${radius} (${t(`${KEYS}.card.earthRadii`, { n: formatNumber(inEarths, { maximumFractionDigits: inEarths > 20 ? 0 : 2 }) })})`;

    if (def.kind === 'star') {
      fact('radius', size);
      fact('rotation', formatDays(def.rotationDays));
      fact('sunTemperature', `${formatNumber(5772, { maximumFractionDigits: 0 })} ${t('units.kelvin')}`);
    } else if (def.kind === 'moon') {
      liveFact('distanceToEarth', (s) => `${formatNumber(Math.round(s.earthDistanceKm / 100) * 100, { maximumFractionDigits: 0 })} ${t('units.kilometers')}`);
      fact('period', formatDays(def.periodDays));
      fact('radius', size);
      fact('rotation', formatDays(def.rotationDays));
    } else {
      const { perihelion, aphelion } = apsides(def.id, jd);
      liveFact('distanceNow', (s) => formatDistance(s.distanceAU));
      fact('range', `${fixed(perihelion, 2)} – ${fixed(aphelion, 2)} ${t('units.au')}`);
      fact('period', formatDays(orbitalPeriodDays(def.id)));
      fact('eccentricity', fixed(planetPosition(def.id, jd).elements.e, 4));
      fact('radius', size);
      fact('rotation', `${formatDays(def.rotationDays)}${def.rotationDays < 0 ? ` (${t(`${KEYS}.card.retrograde`)})` : ''}`);
      // how large the Sun stands in this planet's sky
      liveFact('sunSize', (s) => {
        const degrees = 2 * Math.asin(SUN.radiusKm / (s.distanceAU * AU_KM)) * 180 / Math.PI;
        return `${fixed(degrees, degrees < 0.1 ? 3 : 2)}°`;
      });
    }
    shown = '';
    tick();
  }

  /** Refresh the live values; touches the page only when a displayed digit changes. */
  function tick() {
    if (card.hidden || !live.length) return;
    const state = getState();
    const texts = live.map(({ read }) => read(state));
    const key = texts.join('|');
    if (key === shown) return;
    shown = key;
    live.forEach(({ cell }, i) => {
      cell.textContent = texts[i];
    });
  }
  return { el: card, render, tick, dispose: () => card.remove() };
}
