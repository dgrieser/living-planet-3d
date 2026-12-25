/**
 * The realistic-scale switch: one number that glides between the readable drawing (k = 0, bodies
 * enlarged) and the real sizes and distances (k = 1), plus the caption that says which of the two is
 * on screen. The button itself sits in the panel header (`createPanel({ scale })`).
 *
 *   const scale = createTrueScale({
 *     sim, viewport, active: state.trueScale,
 *     apply: (k) => { … },                      // k eased 0 … 1; interpolate sizes logarithmically: a^(1-k) · b^k
 *     caption: (on) => t('sims.x.scale.true'),  // one short line, re-read on language changes
 *   });
 *   const panel = createPanel({ …, scale: { active: state.trueScale, onChange: (on) => { …; scale.set(on); } } });
 */
import { onLanguageChange } from './i18n.js';
import { canvasFoot, createIcon, el } from './ui.js';

const DURATION = 1.4; // seconds – long enough to see what shrinks and what stays
const FRESH_MS = 3200; // how long the caption stands out after the switch

/** Geometric interpolation: a body that shrinks 400-fold does so evenly instead of vanishing at once. */
export const mixLog = (a, b, k) => a * Math.pow(b / a, k);

export function createTrueScale({ sim, viewport, active = false, apply, caption }) {
  let on = active;
  let from = on ? 1 : 0;
  let k = from;
  let start = 0;
  let raf = 0;

  let fresh = 0;

  // the caption stands in the column at the lower edge of the canvas, clear of panel, sheet and hint
  const note = caption ? el('p', 'lp-scale-note', { role: 'status' }) : null;
  const text = el('span');
  function renderNote() {
    if (!note) return;
    const next = caption(on);
    if (text.textContent !== next) text.textContent = next; // it may be refreshed every frame
    note.classList.toggle('is-true', on);
    note.hidden = !next; // nothing on screen is out of scale
  }
  if (note) {
    note.append(createIcon('ruler'), text);
    (canvasFoot(viewport) ?? viewport).append(note);
    renderNote();
  }
  function highlightNote() {
    if (!note) return;
    note.classList.add('is-fresh');
    clearTimeout(fresh);
    fresh = setTimeout(() => note.classList.remove('is-fresh'), FRESH_MS);
  }
  const offLanguage = onLanguageChange(renderNote);

  function step(now) {
    raf = 0;
    const u = Math.min(1, (now - start) / 1000 / DURATION);
    const eased = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    k = from + ((on ? 1 : 0) - from) * eased;
    apply(k);
    sim.requestRender();
    if (u < 1) raf = requestAnimationFrame(step);
  }

  apply(k);

  return {
    get active() {
      return on;
    },
    /** 0 = enlarged … 1 = true to scale, eased. */
    get k() {
      return k;
    },
    set(next, { animate = true } = {}) {
      const switched = on !== !!next;
      on = !!next;
      renderNote();
      if (switched && animate) highlightNote();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (!animate || sim.reducedMotion) {
        k = on ? 1 : 0;
        apply(k);
        sim.requestRender();
        return;
      }
      from = k;
      start = performance.now();
      raf = requestAnimationFrame(step);
    },
    /** Re-read the caption, for one that names live numbers. */
    refresh: renderNote,
    dispose() {
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(fresh);
      offLanguage();
      note?.remove();
    },
  };
}
