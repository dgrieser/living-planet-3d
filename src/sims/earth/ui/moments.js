/** The filmstrip: curated moments as a row of small landscapes; those of the other area come after them and say where they lead. */
import { bindText, bindAttr } from '../../../lib/i18n.js';
import { el } from '../../../lib/ui.js';
import { createScene } from './art.js';

const KEYS = 'sims.earth';

export function createFilmstrip({ moments, onSelect }) {
  const root = el('div', 'lp-earth-film', { role: 'group' });
  bindAttr(root, { 'aria-label': `${KEYS}.sections.moments` });
  // Use a vertical mouse wheel across the film. Leave zoom, horizontal
  // gestures and scrolling past either end to the browser.
  root.addEventListener('pointerdown', (event) => {
    root.classList.toggle('is-touch', event.pointerType === 'touch');
  });
  root.addEventListener('wheel', (event) => {
    if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? root.clientWidth : 1;
    root.classList.remove('is-touch'); // even a small wheel step must get past the current snap point
    const before = root.scrollLeft;
    root.scrollLeft += event.deltaY * unit;
    if (before !== root.scrollLeft) event.preventDefault();
  }, { passive: false });
  const cards = moments.map((moment) => {
    const card = el('button', 'lp-earth-film__card', { type: 'button' });
    const picture = el('span', 'lp-earth-film__picture');
    picture.append(createScene(moment.scene, moment.mood), bindText(el('span', 'lp-earth-film__area'), `${KEYS}.areas.${moment.area}.name`));
    card.append(picture, bindText(el('span', 'lp-earth-film__title'), `${KEYS}.moments.${moment.id}.title`));
    card.addEventListener('click', () => onSelect(moment));
    return { moment, card };
  });
  return {
    el: root,
    /** The current area's moments come first. */
    order(area) {
      const sorted = [...cards.filter((c) => c.moment.area === area), ...cards.filter((c) => c.moment.area !== area)];
      root.replaceChildren(...sorted.map((c) => c.card));
      cards.forEach((c) => c.card.classList.toggle('is-elsewhere', c.moment.area !== area));
      root.scrollLeft = 0;
    },
    select(id) {
      for (const { moment, card } of cards) card.setAttribute('aria-pressed', String(moment.id === id));
    },
  };
}
