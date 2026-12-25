/** Panel furniture of the Moon & tides simulation: number rows, legends, the two reference cards, icons. */
import * as THREE from 'three';
import { bindText, formatNumber, onLanguageChange, t } from '../../lib/i18n.js';
import { el } from '../../lib/ui.js';
import * as P from './physics.js';

export const KEYS = 'sims.moonTides';

/** Rows of label and value; `set(id, text)` touches the page only when the text has changed. */
export function createFacts(rows) {
  const dl = el('dl', 'lp-facts lp-facts--accent');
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
      if (dd.textContent !== text) dd.textContent = text;
    },
  };
}

export function createLegend(items) {
  const wrap = el('div', 'lp-legend');
  for (const [key, color, style] of items) {
    const item = el('div', 'lp-legend__item');
    const swatch = el('span', `lp-legend__swatch${style ? ` lp-legend__swatch--${style}` : ''}`, { 'aria-hidden': 'true' });
    swatch.style.color = `#${new THREE.Color(color).getHexString()}`;
    item.append(swatch, bindText(el('span'), key));
    wrap.append(item);
  }
  return wrap;
}

/** A folded card whose content is written anew when the language changes. */
function createCard(className, titleKey, fill) {
  const details = el('details', className);
  const summary = el('summary', 'lp-info__summary');
  summary.append(bindText(el('span', 'lp-info__title'), titleKey));
  const body = el('div', 'lp-info__body');
  details.append(summary, body);
  const render = () => {
    body.replaceChildren();
    fill(body);
  };
  render();
  return { el: details, dispose: onLanguageChange(render) };
}

function paragraph(className, key) {
  const p = el('p', className);
  p.textContent = t(key);
  return p;
}

/** How large the moons of the Solar System are next to their planets. */
export function createComparisonCard() {
  return createCard('lp-info', `${KEYS}.comparison.title`, (body) => {
    const table = el('table', 'lp-compare');
    const head = el('tr');
    for (const column of ['system', 'ratio']) {
      const th = el('th', '', { scope: 'col' });
      th.textContent = t(`${KEYS}.comparison.${column}`);
      head.append(th);
    }
    const thead = el('thead');
    thead.append(head);
    const tbody = el('tbody');
    const largest = Math.max(...P.MOON_COMPARISON.map((row) => row.ratio));
    for (const row of P.MOON_COMPARISON) {
      const tr = el('tr', row.id === 'earthMoon' ? 'is-highlight' : '');
      const name = el('td');
      const title = el('span', 'lp-compare__name');
      title.textContent = `${t(`${KEYS}.comparison.names.${row.planet}`)} / ${t(`${KEYS}.comparison.names.${row.moon}`)}`;
      const diameters = el('span', 'lp-compare__sub');
      diameters.textContent = `${t(`${KEYS}.comparison.diameters`)}: ${formatNumber(row.moonKm, { maximumFractionDigits: row.moonKm < 100 ? 1 : 0 })} / ${formatNumber(row.planetKm, { maximumFractionDigits: 0 })} ${t('units.kilometers')}`;
      name.append(title, diameters);
      const ratio = el('td', 'lp-compare__ratio');
      const percent = row.ratio * 100;
      const digits = percent < 1 ? 2 : 1;
      ratio.textContent = `${formatNumber(percent, { maximumFractionDigits: digits, minimumFractionDigits: digits })} ${t('units.percent')}`;
      const track = el('span', 'lp-compare__bar-wrap', { 'aria-hidden': 'true' });
      const bar = el('span', 'lp-compare__bar');
      bar.style.width = `${Math.max(2, (row.ratio / largest) * 100)}%`;
      track.append(bar);
      ratio.append(track);
      tr.append(name, ratio);
      tbody.append(tr);
    }
    table.append(thead, tbody);
    const wrap = el('div', 'lp-table-wrap');
    wrap.append(table);
    body.append(paragraph('', `${KEYS}.comparison.intro`), wrap, paragraph('', `${KEYS}.comparison.note`));
  });
}

/** The formulas behind the numbers. */
export function createPhysicsCard() {
  return createCard('lp-info lp-physics', `${KEYS}.physics.title`, (body) => {
    // the caveat behind every height in the panel: the numbers are real, the drawn bulge is not
    const caveat = el('div', 'lp-notice lp-notice--info', { role: 'note' });
    caveat.textContent = t(`${KEYS}.tides.realHeightNote`);
    body.append(caveat);
    for (const id of ['acceleration', 'height', 'range', 'kepler', 'stability']) {
      const block = el('div', 'lp-formula');
      const code = el('code', 'lp-formula__code');
      code.textContent = t(`${KEYS}.physics.${id}Formula`);
      block.append(paragraph('lp-formula__label', `${KEYS}.physics.${id}Label`), code, paragraph('lp-formula__note', `${KEYS}.physics.${id}Note`));
      body.append(block);
    }
    body.append(paragraph('lp-formula__note', `${KEYS}.physics.scaleNote`));
  });
}

const SVG = 'http://www.w3.org/2000/svg';
function svg(content) {
  const node = document.createElementNS(SVG, 'svg');
  node.setAttribute('viewBox', '0 0 24 24');
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('class', 'lp-icon');
  node.innerHTML = content;
  return node;
}

/** The Moon's disc as it stands in a northern sky, `elongation` degrees east of the Sun. */
export function phaseIcon(elongation) {
  const r = 8.4;
  const lit = (1 - Math.cos((elongation * Math.PI) / 180)) / 2;
  const waxing = elongation <= 180;
  const bulge = r * Math.abs(1 - 2 * lit); // half width of the ellipse the terminator is part of
  const outer = waxing ? 1 : 0; // which half of the disc is lit
  const inner = lit > 0.5 ? outer : 1 - outer;
  const path = lit > 0.001
    ? `<path d="M12 ${12 - r}A${r} ${r} 0 0 ${outer} 12 ${12 + r}A${bulge.toFixed(2)} ${r} 0 0 ${inner} 12 ${12 - r}z" fill="#e8ecf4"/>`
    : '';
  return svg(`<circle cx="12" cy="12" r="${r}" fill="#232b3e" stroke="#7f8ba3" stroke-width="1"/>${path}`);
}
