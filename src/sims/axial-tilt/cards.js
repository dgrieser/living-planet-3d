/** The parts of the axial-tilt panel that no other simulation uses. */
import * as THREE from 'three';
import { bindText, t } from '../../lib/i18n.js';
import { el } from '../../lib/ui.js';

/** Definition list of live facts: set(id, text) updates a value. */
export function createFacts(rows) {
  // --wrap: the labels are long enough to overflow a 340 px panel if they were sized to fit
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
    /** The value cell of a row – for the few that carry a pill or a button beside their text. */
    cell(id) {
      return values.get(id);
    },
  };
}

/** Labelled headline value (label above, value + optional pills beside it). */
export function createReadout(labelKey) {
  const box = el('div', 'lp-readout');
  const value = el('div', 'lp-readout__value', { 'aria-live': 'off' });
  box.append(bindText(el('div', 'lp-readout__label'), labelKey), value);
  return { el: box, value };
}

/**
 * The key to the lines on the globe; only what is drawn is listed.
 * @param {Array<{ key: string, color: number, shown: () => boolean }>} items
 */
export function createLegend(items) {
  const wrap = el('div', 'lp-legend');
  const rows = items.map(({ key, color, shown }) => {
    const row = el('div', 'lp-legend__item');
    const swatch = el('span', 'lp-legend__swatch', { 'aria-hidden': 'true' });
    swatch.style.color = `#${new THREE.Color(color).getHexString()}`;
    row.append(swatch, bindText(el('span'), key));
    wrap.append(row);
    return { row, shown };
  });
  return {
    el: wrap,
    sync() {
      for (const { row, shown } of rows) row.hidden = !shown();
      wrap.hidden = rows.every(({ row }) => row.hidden);
    },
  };
}

/** Colour-ramp legend (the bar's gradient in style.css matches both the shader ramp and climate.js). */
export function createHeatLegend(titleKey, lowKey, highKey) {
  const wrap = el('div', 'lp-heat-legend');
  const title = bindText(el('span', 'lp-heat-legend__title'), titleKey);
  const bar = el('div', 'lp-heat-legend__bar', { 'aria-hidden': 'true' });
  const scale = el('div', 'lp-heat-legend__scale');
  scale.append(bindText(el('span'), lowKey), bindText(el('span'), highKey));
  wrap.append(title, bar, scale);
  return { el: wrap };
}

/**
 * Collapsible "Physics" card listing the formulas used.
 * @param {string} keys             i18n prefix
 * @param {() => boolean} trueScale the last paragraph says what the picture leaves out
 */
export function createPhysicsCard(keys, trueScale) {
  const details = el('details', 'lp-info lp-physics');
  const summary = el('summary', 'lp-info__summary');
  summary.append(bindText(el('span', 'lp-info__title'), `${keys}.physics.title`));
  const body = el('div', 'lp-info__body');
  details.append(summary, body);
  const entries = ['declination', 'dayLength', 'insolation', 'temperature', 'surface', 'swing', 'seasonalMeans', 'livable', 'livableFraction', 'tiers'];
  const scaleNote = el('p', 'lp-formula__note');
  const renderScale = () => {
    scaleNote.textContent = t(`${keys}.physics.${trueScale() ? 'scaleNoteTrue' : 'scaleNote'}`);
  };
  function render() {
    body.replaceChildren();
    // the caveat that qualifies every temperature the panel shows
    const caveat = el('div', 'lp-notice lp-notice--info', { role: 'note' });
    caveat.textContent = t(`${keys}.readout.modelNote`);
    body.append(caveat);
    for (const id of entries) {
      const block = el('div', 'lp-formula');
      const label = el('p', 'lp-formula__label');
      label.textContent = t(`${keys}.physics.${id}Label`);
      const code = el('code', 'lp-formula__code');
      code.textContent = t(`${keys}.physics.${id}Formula`);
      const note = el('p', 'lp-formula__note');
      note.textContent = t(`${keys}.physics.${id}Note`);
      block.append(label, code, note);
      body.append(block);
    }
    renderScale();
    body.append(scaleNote);
  }
  render();
  return { el: details, render, renderScale };
}
