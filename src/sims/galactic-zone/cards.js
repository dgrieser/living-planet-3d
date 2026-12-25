/** The panel's own pieces: fact rows, the legend, prose with live numbers and the "About the model" card. */
import * as THREE from 'three';
import { bindText, formatNumber, t } from '../../lib/i18n.js';
import { el } from '../../lib/ui.js';
import * as M from './model.js';

export const KEYS = 'sims.galacticZone';

export const fmt = (v, digits = 1, min = 0) => formatNumber(v, { maximumFractionDigits: digits, minimumFractionDigits: Math.min(min, digits) });
export const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

/** Round to `digits` significant figures. */
export const roundSignificant = (v, digits) => (v === 0 ? 0 : Number(v.toPrecision(digits)));

/** Durations in Myr rendered as "51,000 years" / "128 million years" / "1.35 billion years". */
export function fmtDuration(myr) {
  const E = `${KEYS}.conditions`;
  if (myr < 1) return t(`${E}.years`, { n: fmt(roundSignificant(myr * 1e6, 2), 0) });
  if (myr < 1000) return t(`${E}.millionYears`, { n: fmt(myr, myr < 10 ? 1 : 0) });
  return t(`${E}.billionYears`, { n: fmt(myr / 1000, 2) });
}

/** "700 million", "2 billion": large factors with one significant digit. */
export function fmtTimes(n) {
  const v = roundSignificant(n, 1);
  if (v < 1e6) return fmt(v, 0);
  const [unit, one, many] = v < 1e9 ? [1e6, 'oneMillion', 'million'] : [1e9, 'oneBillion', 'billion'];
  return t(`${KEYS}.scale.${v === unit ? one : many}`, { n: fmt(v / unit, 0) });
}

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
 * Render an i18n template into `node`, setting every interpolated value in bold:
 * the text between placeholders becomes text nodes, each {name} a <strong>.
 */
export function fillTemplate(node, key, params) {
  const parts = t(key).split(/\{(\w+)\}/g);
  node.replaceChildren();
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) {
      if (parts[i]) node.append(document.createTextNode(parts[i]));
    } else {
      const strong = el('strong', 'lp-state__figure');
      strong.textContent = parts[i] in params ? String(params[parts[i]]) : `{${parts[i]}}`;
      node.append(strong);
    }
  }
}

export function createLegend(items) {
  const wrap = el('div', 'lp-legend');
  for (const [key, color, style] of items) {
    const li = el('div', 'lp-legend__item');
    const swatch = el('span', `lp-legend__swatch${style ? ` lp-legend__swatch--${style}` : ''}`, { 'aria-hidden': 'true' });
    const hex = `#${new THREE.Color(color).getHexString()}`;
    swatch.style.color = hex;
    if (style === 'zone') swatch.style.background = `${hex}55`;
    if (style === 'dust') swatch.style.background = `${hex}99`;
    li.append(swatch, bindText(el('span'), key));
    wrap.append(li);
  }
  return wrap;
}

const RELATIONS = ['zone', 'period', 'galacticYear', 'supernova', 'metals', 'spiral', 'nearestStar', 'encounters', 'supernovaInterval', 'giantPlanets', 'armCrossings'];

/** Collapsible "About the model" card listing the relations used (values filled from the config). */
export function createModelCard(cfg) {
  const details = el('details', 'lp-info lp-physics');
  const summary = el('summary', 'lp-info__summary');
  summary.append(bindText(el('span', 'lp-info__title'), `${KEYS}.model.title`));
  const body = el('div', 'lp-info__body');
  details.append(summary, body);
  const paragraph = (className, key, params) => {
    const node = el('p', className);
    node.textContent = t(key, params);
    return node;
  };
  function render() {
    // the schematic caveat first: it qualifies every relation listed below it
    const caveat = el('div', 'lp-notice lp-notice--info', { role: 'note' });
    caveat.textContent = t(`${KEYS}.notice`);
    const params = {
      inner: fmt(cfg.zone.innerKly * 1000, 0),
      outer: fmt(cfg.zone.outerKly * 1000, 0),
      innerKpc: fmt(cfg.zone.innerKly / M.LY_PER_KPC, 1, 1),
      outerKpc: fmt(cfg.zone.outerKly / M.LY_PER_KPC, 1, 1),
      sun: fmt(cfg.sun.radiusKly * 1000, 0),
      period: fmt(cfg.sun.orbitPeriodMyr, 0),
      speed: fmt(M.sunSpeedKmS(cfg), 0),
      galacticYears: fmt(M.galacticYearsSinceFormation(cfg.sun.radiusKly, cfg), 0),
      scaleLength: fmt(cfg.discScaleLengthKly, 1, 1),
      pitch: fmt(cfg.pitchDeg, 1, 1),
      arms: String(cfg.arms.length),
      nearest: fmt(M.NEIGHBOURHOOD.nearestStarLy, 2, 2),
      nakedEye: fmt(M.NEIGHBOURHOOD.nakedEyeStars, 0),
      encounters: fmt(M.NEIGHBOURHOOD.encountersPerMyr, 1, 1),
      snPerGyr: fmt(M.NEIGHBOURHOOD.supernovaPerGyr, 1, 1),
      slope: fmt(M.NEIGHBOURHOOD.giantPlanetSlopeDex, 1, 1),
      patternPeriod: fmt(cfg.patternPeriodMyr, 0),
    };
    const blocks = RELATIONS.map((id) => {
      const block = el('div', 'lp-formula');
      const code = el('code', 'lp-formula__code');
      code.textContent = t(`${KEYS}.model.${id}Formula`, params);
      block.append(paragraph('lp-formula__label', `${KEYS}.model.${id}Label`, params), code, paragraph('lp-formula__note', `${KEYS}.model.${id}Note`, params));
      return block;
    });
    body.replaceChildren(caveat, ...blocks, paragraph('lp-formula__note', `${KEYS}.model.scaleNote`, params), paragraph('lp-formula__note', `${KEYS}.model.sourceNote`, params));
  }
  render();
  return { el: details, render, dispose() {} };
}

const STEPS_LY = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 1e4, 2e4, 5e4, 1e5, 2e5];

/** A map's scale bar: the longest round distance that stays below `max` CSS pixels. */
export function createScaleBar(max = 130) {
  const node = el('div', 'gz-bar', { 'aria-hidden': 'true' });
  const text = el('span', 'gz-bar__text');
  const line = el('span', 'gz-bar__line');
  node.append(line, text);
  let shown = 0;
  let width = 0;
  return {
    el: node,
    /** @param {number} pxPerKly  0 hides it */
    update(pxPerKly) {
      const px = pxPerKly / 1000;
      const visible = px > 0;
      node.classList.toggle('is-shown', visible);
      if (!visible) return;
      const ly = STEPS_LY.findLast((step) => step * px <= max) ?? STEPS_LY[0];
      if (ly !== shown) {
        shown = ly;
        text.textContent = `${fmt(ly, 0)} ${t('units.lightYears')}`;
      }
      const next = Math.round(ly * px);
      if (next !== width) line.style.width = `${width = next}px`;
    },
    refresh() {
      shown = 0;
    },
  };
}
