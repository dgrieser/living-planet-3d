import { bindAttr } from './i18n.js';
import { createIcon, el } from './ui.js';

// Move guides to a separate camera layer. Simulation state, picking, and
// individual visibility toggles continue to work while the panel is hidden.
export function addCinema(sim, panel, viewShift, guides = []) {
  const page = panel.el.parentElement;
  const actions = panel.el.querySelector('.lp-panel__actions');
  const button = el('button', 'lp-panel__action lp-cinema', { type: 'button' });
  const layer = 2;
  sim.scene.traverse(obj => {
    if (obj.isSprite && obj.renderOrder === 10) obj.layers.set(layer);
  });
  for (const guide of guides) guide.traverse(obj => obj.layers.set(layer));

  function show(active) {
    page.classList.toggle('is-cinema', active);
    if (active) {
      sim.camera.layers.disable(layer);
      page.append(button);
    } else {
      sim.camera.layers.enable(layer);
      actions.insertBefore(button, actions.querySelector('.lp-panel__toggle'));
    }
    const key = active ? 'panel.leaveCinema' : 'panel.cinema';
    bindAttr(button, { title: key, 'aria-label': key });
    button.replaceChildren(createIcon(active ? 'contract' : 'expand', 'lp-panel__action-icon'));
    viewShift.sync({ animate: false });
    sim.requestRender();
  }

  show(false);
  function toggle() {
    show(!page.classList.contains('is-cinema'));
    button.focus({ preventScroll: true });
  }
  function onKey(e) {
    if (e.key === 'Escape' && page.classList.contains('is-cinema')) toggle();
  }
  button.addEventListener('click', toggle);
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', onKey);
    button.remove();
  };
}
