import { haptic, isTouch } from './device.js';
import { bindAttr } from './i18n.js';
import { GUIDE_LAYER, LABEL_LAYER } from './layers.js';
import { createIcon, el } from './ui.js';

const IDLE_MS = 3000; // the two buttons and the mouse pointer leave the picture alone after this long

/**
 * Cinema view: nothing but the picture – no panel, no labels, no drawn helpers, and real full screen where the
 * browser offers it. Guides move to a separate camera layer, so simulation state, picking and the individual
 * visibility toggles go on working while they are hidden.
 *
 * Leaving: the button, Escape, or the back gesture that ends full screen on a phone.
 */
export function addCinema(sim, panel, viewShift, guides = []) {
  const page = panel.el.parentElement;
  sim.scene.traverse((obj) => {
    if (obj.isSprite && obj.renderOrder === 10) obj.layers.set(LABEL_LAYER);
  });
  // a guide that already sits on the label layer stays there: it is hidden just the same
  for (const guide of guides) {
    guide.traverse((obj) => {
      if (!obj.layers.isEnabled(LABEL_LAYER)) obj.layers.set(GUIDE_LAYER);
    });
  }

  // The shell moves this beside Home once this simulation has finished mounting.
  const enter = el('button', 'lp-icon-btn lp-cinema', { type: 'button' });
  bindAttr(enter, { title: 'panel.cinema', 'aria-label': 'panel.cinema' });
  enter.append(createIcon('expand'));

  const bar = el('div', 'lp-cinema-bar', { hidden: true });
  const camera = roundButton('lp-cinema-bar__camera', 'camera', 'panel.cameraNext');
  const exit = roundButton('lp-cinema-bar__exit', 'contract', isTouch() ? 'panel.leaveCinemaTouch' : 'panel.leaveCinema');
  if (panel.viewCount > 1) bar.append(camera);
  bar.append(exit);
  bar.append(enter);
  page.append(bar);

  let active = false;
  let fullscreen = false; // we asked for it, so we also give it back
  let idleTimer = 0;

  function wake() {
    if (!active) return;
    page.classList.remove('is-idle');
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => page.classList.add('is-idle'), IDLE_MS);
  }

  function show(on) {
    if (on === active) return;
    active = on;
    page.classList.toggle('is-cinema', on);
    page.classList.remove('is-idle');
    clearTimeout(idleTimer);
    bar.hidden = !on;
    for (const layer of [GUIDE_LAYER, LABEL_LAYER]) {
      if (on) sim.camera.layers.disable(layer);
      else sim.camera.layers.enable(layer);
    }
    if (on) enterFullscreen();
    else leaveFullscreen();
    haptic();
    viewShift.sync({ animate: false });
    sim.requestRender();
    (on ? exit : enter).focus({ preventScroll: true });
    wake();
  }

  function enterFullscreen() {
    if (document.fullscreenElement || !document.fullscreenEnabled) return;
    document.documentElement
      .requestFullscreen({ navigationUI: 'hide' })
      .then(() => {
        fullscreen = true;
        if (!active) leaveFullscreen(); // closed again while the browser was still switching
      })
      .catch(() => {
        /* refused (no user gesture, a permissions policy): the page itself is still clear of everything else */
      });
  }
  function leaveFullscreen() {
    if (fullscreen && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    fullscreen = false;
  }

  const onKey = (e) => {
    if (!active) return;
    if (e.key === 'Escape') show(false);
    else wake();
  };
  const onFullscreenChange = () => {
    if (active && fullscreen && !document.fullscreenElement) {
      fullscreen = false;
      show(false);
    }
  };
  enter.addEventListener('click', () => show(!active));
  exit.addEventListener('click', () => show(false));
  camera.addEventListener('click', () => {
    panel.nextView();
    wake();
  });
  page.addEventListener('pointermove', wake);
  page.addEventListener('pointerdown', wake);
  window.addEventListener('keydown', onKey);
  document.addEventListener('fullscreenchange', onFullscreenChange);

  return () => {
    clearTimeout(idleTimer);
    leaveFullscreen();
    page.classList.remove('is-cinema', 'is-idle');
    page.removeEventListener('pointermove', wake);
    page.removeEventListener('pointerdown', wake);
    window.removeEventListener('keydown', onKey);
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    enter.remove();
    bar.remove();
  };
}

function roundButton(className, icon, key) {
  const button = el('button', `lp-panel__action ${className}`, { type: 'button' });
  bindAttr(button, { title: key, 'aria-label': key });
  button.append(createIcon(icon, 'lp-panel__action-icon'));
  return button;
}
