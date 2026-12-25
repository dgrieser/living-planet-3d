/** Panel parts of the habitable-zone simulation, and the distance scale that shows where the zone lies. */
import { bindAttr, bindText, formatNumber, onLanguageChange, t } from '../../lib/i18n.js';
import { createButton, el } from '../../lib/ui.js';
import * as HZ from './physics.js';

const KEYS = 'sims.habitableZone';

const { min: NEAREST, max: FARTHEST } = HZ.DISTANCE_RANGE_AU;
/** Place of a distance on the logarithmic scale, 0 … 1. */
export const scalePlace = (au) => Math.log(au / NEAREST) / Math.log(FARTHEST / NEAREST);
export const distanceAt = (place) => NEAREST * (FARTHEST / NEAREST) ** place;

/**
 * The orbit's range as a strip of climates: molten, dried out, habitable, frozen. The same logarithmic
 * scale as the distance slider, so the zone keeps its width whatever star it belongs to.
 */
export function createClimateStrip() {
  const strip = el('div', 'hz-strip', { 'aria-hidden': 'true' });
  const zone = el('span', 'hz-strip__zone');
  strip.append(zone);
  let shown = '';
  return {
    el: strip,
    set({ inner, outer }) {
      const a = Math.min(1, Math.max(0, scalePlace(inner)));
      const b = Math.min(1, Math.max(0, scalePlace(outer)));
      const key = `${a.toFixed(4)} ${b.toFixed(4)}`;
      if (key === shown) return;
      shown = key;
      strip.style.setProperty('--a', String(a));
      strip.style.setProperty('--b', String(b));
      zone.hidden = b - a < 0.001;
    },
  };
}

const TICKS = [0.1, 0.2, 0.5, 1, 2, 5];
/** The scale on the canvas while the planet is being dragged: where it is, how warm it is there, and what that means. */
export function createDistanceScale() {
  const card = el('div', 'hz-scale', { 'aria-hidden': 'true' });
  const value = el('strong', 'hz-scale__value');
  const note = el('span', 'hz-scale__note');
  const head = el('div', 'hz-scale__head');
  head.append(value, note);
  const strip = createClimateStrip();
  const dot = el('span', 'hz-scale__dot');
  strip.el.append(dot);
  const ticks = el('div', 'hz-scale__ticks');
  function renderTicks() {
    ticks.replaceChildren(...TICKS.map((au) => {
      const tick = el('span');
      tick.style.left = `${scalePlace(au) * 100}%`;
      tick.textContent = formatNumber(au, { maximumFractionDigits: 1 });
      return tick;
    }));
  }
  renderTicks();
  const offLanguage = onLanguageChange(renderTicks);
  card.append(head, strip.el, ticks);
  return {
    el: card,
    set({ zone, distanceAU, status, text, detail }) {
      strip.set(zone);
      dot.style.left = `${scalePlace(distanceAU) * 100}%`;
      card.dataset.status = status;
      value.textContent = text;
      note.textContent = detail;
    },
    show(on) {
      card.classList.toggle('is-shown', on);
    },
    get shown() {
      return card.classList.contains('is-shown');
    },
    dispose() {
      offLanguage();
      card.remove();
    },
  };
}

/** Definition list of live facts: set(id, text) updates a value. */
export function createFacts(rows) {
  const dl = el('dl', 'lp-facts lp-facts--accent lp-facts--wrap');
  const values = new Map();
  for (const [id, labelKey] of rows) {
    const dd = el('dd');
    dl.append(bindText(el('dt'), labelKey), dd);
    values.set(id, dd);
  }
  return {
    el: dl,
    set(id, text) {
      const dd = values.get(id);
      if (dd && dd.textContent !== text) dd.textContent = text;
    },
    dispose() {},
  };
}

/**
 * Segmented control: a labelled row of mutually exclusive buttons (aria-pressed marks the active one).
 * @param {{ labelKey: string, value: string, options: { id: string, labelKey: string, ariaKey?: string }[], onChange: (id: string) => void }} opts
 */
export function createSegmented({ labelKey, value, options, onChange }) {
  const wrap = el('div', 'lp-control lp-unit-switch');
  const row = el('div', 'lp-control__row');
  row.append(bindText(el('span', 'lp-control__label'), labelKey));
  const group = el('div', `lp-presets lp-presets--${options.length}`, { role: 'group' });
  bindAttr(group, { 'aria-label': labelKey });
  let current = value;
  const buttons = options.map((opt) => {
    const btn = createButton({ labelKey: opt.labelKey, ariaKey: opt.ariaKey, onClick: () => onChange(opt.id) });
    btn.el.classList.add('lp-presets__btn');
    group.append(btn.el);
    return { id: opt.id, el: btn.el };
  });
  const set = (id) => {
    current = id;
    for (const b of buttons) b.el.setAttribute('aria-pressed', String(b.id === id));
  };
  set(value);
  wrap.append(row, group);
  return {
    el: wrap,
    set,
    get value() {
      return current;
    },
    dispose() {},
  };
}

export function createLegend() {
  const wrap = el('div', 'lp-legend');
  const item = (key, swatchClass, color) => {
    const li = el('div', 'lp-legend__item');
    const swatch = el('span', `lp-legend__swatch ${swatchClass}`, { 'aria-hidden': 'true' });
    if (color) swatch.style.color = color;
    li.append(swatch, bindText(el('span'), key));
    return li;
  };
  wrap.append(
    item(`${KEYS}.legend.zone`, 'lp-legend__swatch--zone'),
    item(`${KEYS}.legend.orbit`, '', '#7cc4ff'),
    item(`${KEYS}.legend.todayZone`, 'lp-legend__swatch--dashed', '#9ff5bd'),
  );
  return { el: wrap, dispose() {} };
}

/**
 * Physics card. Every line is translated *and* interpolated with `values()`, so the numbers that
 * depend on the star (its flux limits and the temperatures they map to) or on the view (how far
 * the bodies are exaggerated) stay honest instead of being frozen into the copy.
 */
export function createPhysicsCard(values = () => ({})) {
  const details = el('details', 'lp-info lp-physics');
  const summary = el('summary', 'lp-info__summary');
  summary.append(bindText(el('span', 'lp-info__title'), `${KEYS}.physics.title`));
  const body = el('div', 'lp-info__body');
  details.append(summary, body);
  const live = new Map(); // node → i18n key, re-interpolated by update()
  const entries = [
    ['zone', true],
    ['teq', true],
    ['state', true],
    ['appearance', true],
    ['evolution', true],
    ['star', true],
    ['period', false],
  ];
  const liveText = (node, key) => {
    live.set(node, key);
    node.textContent = t(key, values());
    return node;
  };
  function render() {
    body.replaceChildren();
    live.clear();
    for (const [id, hasNote] of entries) {
      const block = el('div', 'lp-formula');
      const label = el('p', 'lp-formula__label');
      label.textContent = t(`${KEYS}.physics.${id}Label`);
      block.append(label, liveText(el('code', 'lp-formula__code'), `${KEYS}.physics.${id}Formula`));
      if (hasNote) block.append(liveText(el('p', 'lp-formula__note'), `${KEYS}.physics.${id}Note`));
      // the plain-language consequence of the brightening, next to the relation it follows from
      if (id === 'evolution') block.append(liveText(el('p', 'lp-formula__note'), `${KEYS}.evolution.note`));
      body.append(block);
    }
    for (const id of ['scaleNote', 'footballNote']) body.append(liveText(el('p', 'lp-formula__note'), `${KEYS}.physics.${id}`));
  }
  /** Refresh only the interpolated numbers – no DOM is rebuilt. */
  function update() {
    const params = values();
    for (const [node, key] of live) node.textContent = t(key, params);
  }
  render();
  return { el: details, render, update, dispose() {} };
}
