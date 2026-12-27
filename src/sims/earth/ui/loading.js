/**
 * The curtain: a dark horizon with the place's name while the first picture is being made, and the last picture of the old
 * area while the next one opens.
 */
import { t, bindText, bindAttr, onLanguageChange, formatNumber } from '../../../lib/i18n.js';
import { el } from '../../../lib/ui.js';

const KEYS = 'sims.earth';

export function createCurtain(container) {
  const root = el('div', 'lp-earth-curtain', { role: 'status' });
  const still = el('canvas', 'lp-earth-curtain__still', { 'aria-hidden': 'true' });
  const sky = el('div', 'lp-earth-curtain__sky', { 'aria-hidden': 'true' });
  const text = el('div', 'lp-earth-curtain__text');
  const name = el('p', 'lp-earth-curtain__name');
  const region = el('p', 'lp-earth-curtain__region');
  const bar = el('div', 'lp-earth-curtain__bar', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 });
  bindAttr(bar, { 'aria-label': `${KEYS}.loading.label` });
  const step = el('p', 'lp-earth-curtain__step');
  text.append(name, region, bar, step);
  root.append(still, sky, text);
  container.append(root);

  let area = null;
  let shown = 0;
  let timer = 0;
  function renderRegion() {
    if (!area) return;
    const degrees = (v) => formatNumber(v, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    region.textContent = t(`${KEYS}.areas.${area.id}.position`, { lat: degrees(area.lat), lon: degrees(area.lon) });
  }
  const unsubscribe = onLanguageChange(renderRegion);

  return {
    el: root,
    /** @param {{ id: string, lat: number, lon: number }} next @param {HTMLCanvasElement} [picture] shown instead of the dark horizon */
    show(next, picture) {
      clearTimeout(timer);
      area = next;
      shown = 0;
      bindText(name, `${KEYS}.areas.${next.id}.name`);
      renderRegion();
      root.classList.toggle('has-still', !!picture);
      if (picture) {
        still.width = picture.width;
        still.height = picture.height;
        still.getContext('2d').drawImage(picture, 0, 0);
      }
      root.hidden = false;
      root.classList.remove('is-gone');
      this.progress(0, 'start');
    },
    /** @param {number} share 0 … 1, never runs backwards @param {string} [stage] key under sims.earth.loading */
    progress(share, stage) {
      shown = Math.max(shown, Math.min(1, share));
      root.style.setProperty('--lp-earth-progress', shown.toFixed(3));
      bar.setAttribute('aria-valuenow', String(Math.round(shown * 100)));
      if (stage) bindText(step, `${KEYS}.loading.${stage}`);
    },
    /** Fades out; the picture behind must be ready. */
    hide({ immediate = false } = {}) {
      clearTimeout(timer);
      root.classList.add('is-gone');
      const end = () => {
        root.hidden = true;
        still.width = still.height = 0;
      };
      if (immediate) end();
      else timer = setTimeout(end, 1700);
    },
    dispose() {
      clearTimeout(timer);
      unsubscribe();
      root.remove();
    },
  };
}
