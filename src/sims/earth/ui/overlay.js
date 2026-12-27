/** What lies on the picture itself: the caption, the small round buttons, the thumb stick and the gesture hint. All of it stays quiet. */
import { t, bindAttr, onLanguageChange } from '../../../lib/i18n.js';
import { el } from '../../../lib/ui.js';
import { earthIcon } from './icons.js';

const KEYS = 'sims.earth';

/** Title, time and a sentence in the lower third; fades away by itself. */
export function createCaption(container) {
  const root = el('div', 'lp-earth-caption', { role: 'status' });
  const title = el('p', 'lp-earth-caption__title');
  const meta = el('p', 'lp-earth-caption__meta');
  const text = el('p', 'lp-earth-caption__text');
  root.append(title, meta, text);
  container.append(root);
  let timer = 0;
  let current = null;
  const render = () => {
    if (!current) return;
    title.textContent = t(current.titleKey);
    meta.textContent = current.meta?.() ?? '';
    text.textContent = t(current.textKey);
  };
  const unsubscribe = onLanguageChange(render);
  /** Now, or after some seconds; with `only` nothing happens when another caption has taken its place. */
  const hide = (seconds = 0, only = current) => {
    if (only !== current) return;
    clearTimeout(timer);
    if (seconds) timer = setTimeout(hide, seconds * 1000);
    else root.classList.remove('is-shown');
  };
  return {
    /** Without `seconds` it stays until hide(). @param {{ titleKey: string, textKey: string, meta?: () => string, seconds?: number }} next */
    show(next) {
      clearTimeout(timer);
      current = next;
      render();
      root.classList.add('is-shown');
      if (next.seconds) hide(next.seconds);
      return next;
    },
    hide,
    dispose() {
      clearTimeout(timer);
      unsubscribe();
      root.remove();
    },
  };
}

/** Compass, zoom (pointer devices without a wheel, switch access) and walking. */
export function createTools(container, { onNorth, onZoom, onWalk, onDrive, onPedal, onAhead, onJump, sounds, onSound }) {
  const root = el('div', 'lp-earth-tools', { role: 'group' });
  bindAttr(root, { 'aria-label': `${KEYS}.tools.label` });
  const button = (icon, key, onClick, className = '') => {
    const b = el('button', `lp-earth-tools__btn ${className}`.trim(), { type: 'button' });
    b.append(earthIcon(icon));
    bindAttr(b, { 'aria-label': `${KEYS}.tools.${key}`, title: `${KEYS}.tools.${key}` });
    b.addEventListener('click', onClick);
    root.append(b);
    return b;
  };
  const compass = button('needle', 'north', onNorth, 'lp-earth-tools__btn--compass');
  button('plus', 'closer', () => onZoom(-0.8), 'lp-earth-tools__btn--zoom');
  button('minus', 'away', () => onZoom(0.8), 'lp-earth-tools__btn--zoom');
  const walk = button('walk', 'walk', onWalk);
  const drive = button('drive', 'drive', onDrive);
  const ahead = button('ahead', 'ahead', onAhead);
  const pad = el('div', 'lp-earth-pedals', { hidden: true });
  for (const [icon, key] of [['left', 'KeyA'], ['right', 'KeyD'], ['brake', 'KeyS'], ['gas', 'KeyW']]) {
    const b = button(icon, icon, () => {});
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      onPedal(key, true);
    });
    const up = () => onPedal(key, false);
    for (const evt of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(evt, up);
    pad.append(b);
  }
  const speed = el('span', 'lp-earth-pedals__speed');
  pad.append(speed);
  container.append(pad);
  const jump = button('jump', 'jump', (e) => {
    if (e.detail === 0) onJump(); // keyboard / assistive activation
  }, 'lp-earth-tools__btn--jump');
  jump.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    onJump();
  });
  const sound = button('sound', 'sound', () => {
    sounds = !sounds;
    onSound(sounds);
    updateSound();
  });
  function updateSound() {
    sound.replaceChildren(earthIcon(sounds ? 'sound' : 'mute'));
    sound.setAttribute('aria-pressed', String(sounds));
  }
  const actions = [compass, walk, drive, sound];
  for (const action of actions) {
    action.className = 'lp-panel__action lp-earth-action';
  }
  updateSound();
  jump.hidden = sound.hidden = ahead.hidden = true;
  let walking = false;
  container.append(root);
  let shown = null;
  return {
    actions,
    heading(degrees) {
      const v = Math.round(degrees);
      if (v === shown) return;
      shown = v;
      compass.firstElementChild.style.transform = `rotate(${-v}deg)`;
    },
    driving(car) {
      // The centre instrument cluster is beyond the edge on tall phones.
      const speedText = Math.round(Math.abs(car.speed) * 3.6) + ' km/h';
      if (speed.textContent !== speedText) speed.textContent = speedText;
    },
    swimming(inWater) {
      if (jump.hidden !== (!walking || inWater)) jump.hidden = !walking || inWater;
    },
    mode(mode) {
      walking = mode === 'walk';
      const driving = mode === 'drive';
      pad.hidden = ahead.hidden = !driving;
      compass.hidden = driving;
      for (const zoom of root.querySelectorAll('.lp-earth-tools__btn--zoom')) zoom.hidden = walking || driving;
      sound.hidden = !walking && !driving;
      jump.hidden = !walking;
      const car = driving ? 'fly' : 'drive';
      drive.replaceChildren(earthIcon(car));
      bindAttr(drive, { 'aria-label': `${KEYS}.tools.${car}`, title: `${KEYS}.tools.${car}` });
      const key = mode === 'walk' ? 'fly' : 'walk';
      walk.replaceChildren(earthIcon(key));
      bindAttr(walk, { 'aria-label': `${KEYS}.tools.${key}`, title: `${KEYS}.tools.${key}` });
    },
    dispose() { root.remove(); pad.remove(); },
  };
}

/** A transparent thumb stick for walking on touch screens. Writes x (right) and y (ahead), −1 … 1, into `output()`. */
export function createStick(container, output, unlock) {
  const root = el('div', 'lp-earth-stick', { hidden: true });
  bindAttr(root, { 'aria-label': `${KEYS}.tools.stick` });
  const knob = el('span', 'lp-earth-stick__knob');
  root.append(knob);
  container.append(root);
  let pointer = null;
  const set = (x, y) => {
    const target = output();
    if (target) { target.x = x; target.y = y; }
    knob.style.transform = `translate(${x * 34}px, ${-y * 34}px)`;
  };
  const onMove = (e) => {
    if (e.pointerId !== pointer) return;
    const box = root.getBoundingClientRect();
    const dx = (e.clientX - box.left - box.width / 2) / (box.width * 0.42);
    const dy = -(e.clientY - box.top - box.height / 2) / (box.height * 0.42);
    const size = Math.hypot(dx, dy);
    // a small dead zone, full pace at the rim
    const pace = Math.min(1, Math.max(0, size - 0.12) / 0.88);
    set(size ? (dx / size) * pace : 0, size ? (dy / size) * pace : 0);
  };
  const onDown = (e) => {
    if (pointer !== null) return;
    unlock();
    pointer = e.pointerId;
    root.setPointerCapture(pointer);
    root.classList.add('is-held');
    e.preventDefault();
    onMove(e);
  };
  const onUp = (e) => {
    if (e.pointerId !== pointer) return;
    unlock();
    pointer = null;
    root.classList.remove('is-held');
    set(0, 0);
  };
  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onUp);
  root.addEventListener('lostpointercapture', onUp);
  return {
    show(visible) {
      root.hidden = !visible;
      if (!visible) {
        pointer = null;
        root.classList.remove('is-held');
        set(0, 0);
      }
    },
    dispose: () => root.remove(),
  };
}
