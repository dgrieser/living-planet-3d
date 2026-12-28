/**
 * Shared UI kit. Every component pulls its strings from i18n keys and
 * re-renders on language change. Components return { el, dispose, ... }.
 */
import { GRAPHICS_IDS } from './graphics.js';
import { haptic, isTouch, layoutMode, onLayoutChange } from './device.js';
import { t, bindText, bindAttr, onLanguageChange, formatNumber } from './i18n.js';

let idCounter = 0;
const uid = (prefix) => `${prefix}-${++idCounter}`;

/** Controls that listen for the language: element → how it lets go. A panel does that for everything inside it. */
const letGo = new WeakMap();

/**
 * Inline icons for the places where an emoji glyph is too soft-edged: they are stroked
 * with `currentColor`, so they take the colour and the hover state of their button.
 */
// Each one is balanced by eye on the middle of a round button, not by its bounding box:
// what the eye centres on is the body of the shape – the camera's back, the flask's cone,
// the walls of the house – while the light bits above it (the viewfinder bump, the neck,
// the roof ridge) are allowed to overhang.
export const ICONS = Object.freeze({
  expand: '<path d="M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5"/>',
  contract: '<path d="M8 3v6H2m20 0h-6V3m0 18v-6h6M2 15h6v6"/>',
  home: '<path d="M3.4 11.3 12 4l8.6 7.3"/><path d="M5.9 10V20h12.2V10"/><path d="M9.9 20v-5.2h4.2V20"/>',
  // a ruler laid diagonally: true sizes and distances
  ruler: '<path d="M2.9 16.2 16.2 2.9l4.9 4.9L7.8 21.1z"/><path d="m13.4 5.7 2.2 2.2M10.6 8.5l1.5 1.5M7.8 11.3 10 13.5M5 14.1l1.5 1.5"/>',
  camera: '<rect x="2.6" y="5.9" width="18.8" height="12.6" rx="2.2"/><path d="M8.4 5.9 9.9 3.3h4.2l1.5 2.6"/><circle cx="12" cy="12.2" r="3.4"/>',
  // play and pause are the only solid ones: that is how everybody knows them
  play: '<path d="M7.4 4.6v14.8L19.4 12z" fill="currentColor"/>',
  pause: '<path d="M8.6 5v14M15.4 5v14" stroke-width="3.4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  arrow: '<path d="M4.5 12h15M13.5 6l6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="8.6"/><path d="M12 11.2v5M12 7.9v.1"/>',
  flask: '<path d="M8.6 3h6.8"/><path d="M9.9 3v6.2L4.2 17.8A1.7 1.7 0 0 0 5.6 20.5h12.8a1.7 1.7 0 0 0 1.4-2.7L14.1 9.2V3"/><path d="M7.2 15h9.6"/>',
  overview: '<circle cx="12" cy="12" r="2.4"/><ellipse cx="12" cy="12" rx="9.6" ry="4.6" transform="rotate(-24 12 12)"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  flare: '<path d="M3.2 5.2a9.6 9.6 0 0 1 0 13.6"/><path d="M9.4 9.4c3.6-2.6 7.4-3.2 11.4-2M9.8 12h11M9.4 14.6c3.6 2.6 7.4 3.2 11.4 2"/>',
  globe: '<circle cx="12" cy="12" r="8.8"/><path d="M3.2 12h17.6M12 3.2c5 5 5 12.6 0 17.6M12 3.2c-5 5-5 12.6 0 17.6"/>',
  satellite: '<rect x="9.2" y="9.2" width="5.6" height="5.6" rx="1" transform="rotate(45 12 12)"/><path d="m3.4 8 4.6-4.6 3 3L6.4 11zM16 20.6l4.6-4.6-3-3L13 17.6z"/>',
  pin: '<path d="M12 21.2c4.6-4.8 6.8-8.3 6.8-11.2a6.8 6.8 0 0 0-13.6 0c0 2.9 2.2 6.4 6.8 11.2z"/><circle cx="12" cy="9.9" r="2.3"/>',
  top: '<path d="M12 3v10.5M7.6 9.4l4.4 4.4 4.4-4.4"/><ellipse cx="12" cy="18.2" rx="8.6" ry="2.7"/>',
  galaxy: '<circle cx="12" cy="12" r="1.7"/><path d="M13.7 12c.4 4-5 5.6-7.7 2.7C3.5 11.9 5 7.3 8.8 5.4M10.3 12c-.4-4 5-5.6 7.7-2.7 2.5 2.8 1 7.4-2.8 9.3"/>',
  halfMoon: '<circle cx="12" cy="12" r="8.4"/><path d="M12 3.6a8.4 8.4 0 0 0 0 16.8z" fill="currentColor" stroke="none"/>',
  fit: '<path d="M14.5 4H20v5.5M9.5 20H4v-5.5M20 4l-6.6 6.6M4 20l6.6-6.6"/>',
  magnet: '<path d="M5.2 4.2v8a6.8 6.8 0 0 0 13.6 0v-8h-4.4v8a2.4 2.4 0 0 1-4.8 0v-8z"/><path d="M5.2 8.2h4.4M14.4 8.2h4.4"/>',
  air: '<path d="M3 9.2h10.2a2.7 2.7 0 1 0-2.6-3.4M3 13h15a2.7 2.7 0 1 1-2.6 3.4M3 16.8h7.2a2.2 2.2 0 1 1-2.1 2.8"/>',
  drain: '<path d="M3 5q2.25-2 4.5 0t4.5 0 4.5 0 4.5 0M3 9q2.25-2 4.5 0t4.5 0 4.5 0 4.5 0M12 13v8m-4-4 4 4 4-4"/>',
  refill: '<path d="M3 15q2.25-2 4.5 0t4.5 0 4.5 0 4.5 0M3 19q2.25-2 4.5 0t4.5 0 4.5 0 4.5 0M12 11V3M8 7l4-4 4 4"/>',
  wave: '<path d="M2.6 9.3c2.3-2.5 4.5-2.5 6.8 0s4.5 2.5 6.8 0c1.6-1.7 3.3-2.2 5.2-1.2M2.6 15.3c2.3-2.5 4.5-2.5 6.8 0s4.5 2.5 6.8 0c1.6-1.7 3.3-2.2 5.2-1.2"/>',
  axis: '<circle cx="12" cy="12" r="6"/><path d="M8.3 2.6 9.9 6.4M14.1 17.6l1.6 3.8M6.5 14.3c3.4.6 7.9-1.3 11-4.6"/>',
  moon: '<path d="M19.8 14.3A8.2 8.2 0 1 1 9.7 4.2a6.6 6.6 0 0 0 10.1 10.1z"/>',
  orbits: '<circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="12" r="5.4"/><circle cx="12" cy="12" r="9.3"/>',
  live: '<circle cx="12" cy="12" r="2.8" fill="currentColor"/><circle cx="12" cy="12" r="8.2"/>',
  walk: '<circle cx="13.2" cy="4.3" r="1.7"/><path d="M12.6 8.6 10.7 14l3.1 2.5 1 4.7M10.7 14l-1.5 3.5-2.9 3M12.6 8.6 9 10.2l-1.3 3M12.6 8.6l2 2.9 3 1.2"/>',
  // the circle arrow of every reset in the UI, drawn anticlockwise like the ↺ glyph it replaces:
  // a ring with its gap in the upper left, and the arrowhead on the gap's lower end
  reset: '<path d="M4.8 9.4A7.7 7.7 0 1 0 10 4.6"/><path d="m11.6 2.2-1.6 2.4 2.7 1.3"/>',
});

/** Glyphs that buttons ask for by habit, and the line icon that stands in for each: one drawn set in every panel. */
const GLYPH_ICONS = Object.freeze({
  '▶': 'play', '⏸': 'pause', '↺': 'reset', '✕': 'close', '×': 'close', '◎': 'overview', '☉': 'sun', '☀': 'flare', '🌍': 'globe', '🛰️': 'satellite',
  '📍': 'pin', '⤓': 'top', '🌌': 'galaxy', '◐': 'halfMoon', '⤢': 'fit', '🧲': 'magnet', '🌫': 'air', '🌊': 'wave', '🧭': 'axis', '🌑': 'moon',
  '⟳': 'orbits', '◉': 'live', '🚶': 'walk',
});

/** A 24-grid line icon from ICONS, ready to drop into a button. */
export function createIcon(name, className = 'lp-icon') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = ICONS[name] ?? '';
  return svg;
}

export function el(tag, className, attrs = {}) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    node.setAttribute(k, v === true ? '' : v);
  }
  return node;
}

const DRAG_SLOP = 5; // px – below this a press is still a click, not a drag
const FLICK = 0.45; // px/ms – faster than this and the sheet goes on in that direction
const GLIDE_MS = 160; // how far a release is projected ahead
const LEAN = 0.4; // a slow pull counts this much further than it went: it was meant
export const SHEET_MS = 300; // the sheet's own movement, mirrors the CSS transition
const STOPS = ['bar', 'peek', 'half', 'full'];
const STOP_KEY = 'lp-sheet'; // the sheet keeps its height from one demo to the next (sessionStorage)

function readStop() {
  try {
    const stop = sessionStorage.getItem(STOP_KEY);
    // 'full' hides the picture: a demo never opens like that
    return stop === 'full' ? 'half' : STOPS.includes(stop) ? stop : null;
  } catch {
    return null;
  }
}
function writeStop(stop) {
  try {
    sessionStorage.setItem(STOP_KEY, stop);
  } catch {
    /* privacy mode: every demo starts at the resting height */
  }
}

/** Height of the bar that floats over the top of the canvas. */
function topBarHeight() {
  const bar = document.querySelector('.lp-header');
  return bar && getComputedStyle(bar).position === 'fixed' ? bar.offsetHeight : 0;
}

// --- text on the canvas -----------------------------------------------------------------------------

/**
 * The column at the lower edge of the canvas that everything written over the picture shares – toasts, the
 * scale caption, the hint line – so nothing can cover anything else and all of it stays clear of the panel.
 */
export function canvasFoot(node) {
  if (!node?.isConnected) return null;
  const page = node.closest('.lp-sim') ?? node;
  let foot = page.querySelector(':scope > .lp-sim__foot');
  if (!foot) {
    foot = el('div', 'lp-sim__foot');
    page.append(foot);
  }
  return foot;
}

const TOAST_MS = 1900;
const shownToast = new WeakMap(); // column at the lower edge → hide() of the message it shows, one at a time

/**
 * Short messages on the canvas, above the controls: the camera view just switched to, "Everything reset · Undo".
 * @returns {{ show: (key: string, opts?: { params?: object, dots?: [number, number], ms?: number, long?: boolean,
 *             action?: { labelKey: string, onClick: () => void } }) => void, hide: () => void, dispose: () => void }}
 */
export function createToast(getHost) {
  const box = el('div', 'lp-toast', { role: 'status' });
  const text = el('span', 'lp-toast__text');
  const dots = el('span', 'lp-toast__dots', { 'aria-hidden': 'true' });
  let timer = 0;

  function hide() {
    clearTimeout(timer);
    box.classList.remove('is-visible');
  }

  return {
    show(key, { params, dots: at, action, long = false, ms = action ? 6000 : TOAST_MS } = {}) {
      const host = getHost();
      if (!host) return;
      if (box.parentElement !== host) host.prepend(box);
      if (shownToast.get(host) !== hide) shownToast.get(host)?.();
      shownToast.set(host, hide);
      // a long one is a list of hints joined by dots: one to a line
      text.replaceChildren(...t(key, params).split(long ? ' · ' : '\n').map((line) => {
        const span = el('span');
        span.textContent = line;
        return span;
      }));
      dots.replaceChildren();
      if (at && at[1] > 1 && at[0] >= 0) {
        for (let i = 0; i < at[1]; i++) dots.append(el('i', i === at[0] ? 'is-on' : ''));
      }
      box.replaceChildren(text, ...(dots.childElementCount ? [dots] : []));
      if (action) {
        const btn = bindText(el('button', 'lp-toast__action', { type: 'button' }), action.labelKey);
        btn.addEventListener('click', () => {
          hide();
          action.onClick();
        });
        box.append(btn);
      }
      void box.offsetWidth; // so that a message right after the first append fades in as well
      box.classList.toggle('is-long', long);
      box.classList.add('is-visible');
      clearTimeout(timer);
      timer = setTimeout(hide, ms);
    },
    hide,
    dispose() {
      clearTimeout(timer);
      box.remove();
    },
  };
}

// --- the panel --------------------------------------------------------------------------------------

/**
 * The control panel, in one of three shapes (see device.js):
 *
 *   float  a card over the top-right corner of the canvas, folded away with its chevron
 *   sheet  portrait phones: a bottom sheet with four stops – `bar` (header only), `peek` (plus the headline
 *          control, the resting height), `half` and `full`. Pull it by its header or by its content, flick it,
 *          or tap the grip; the grip is a real button, so keyboard and screen readers have it too
 *   side   landscape phones: a sheet on the right that folds into a rail of buttons
 *
 * With `camera` the header carries a button that steps to the next view in the list; the view's name appears
 * for a moment on the canvas. The simulation keeps the cycle in step by calling `setCameraView()` whenever its
 * own camera changes (its preset row, a click in the scene, a reset).
 *
 * With `scale` there is a ruler beside it: a switch between the readable drawing and true sizes.
 *
 * With `onReset` the header has the simulation's overall reset – the one button that puts *everything* back,
 * the parameters and the remembered display settings alike (see `createViewToggles()`). When `onReset` returns
 * a function, that is taken as the way back and offered as "Undo".
 *
 * @param {{ titleKey?: string, collapsedByDefault?: boolean, onToggle?: (collapsed: boolean) => void,
 *           onReset?: () => (void | (() => void)),
 *           camera?: { views: Array<{ id: string, labelKey: string }>, onSelect: (id: string) => void },
 *           scale?: { active: boolean, onChange: (on: boolean) => void } }} opts
 */
export function createPanel({ titleKey = 'panel.title', collapsedByDefault, onToggle, onReset, camera, scale } = {}) {
  const disposers = [];
  const layoutListeners = new Set();
  const panel = el('aside', 'lp-panel', { 'aria-labelledby': uid('panel-title') });
  const header = el('div', 'lp-panel__header');
  const title = bindText(el('h2', 'lp-panel__title', { id: panel.getAttribute('aria-labelledby') }), titleKey);
  const status = el('div', 'lp-panel__status', { hidden: true });
  const statusValue = el('strong', 'lp-panel__status-value');
  const statusNote = el('span', 'lp-panel__status-note');
  status.append(statusValue, statusNote);
  const actions = el('div', 'lp-panel__actions');
  // a chevron on wide screens, the grip of the sheet on phones
  const toggle = el('button', 'lp-panel__action lp-panel__toggle', { type: 'button', 'aria-expanded': 'true' });
  toggle.innerHTML = '<span class="lp-panel__chevron" aria-hidden="true"></span>';
  const body = el('div', 'lp-panel__body');
  body.id = uid('panel-body');
  toggle.setAttribute('aria-controls', body.id);

  const toast = createToast(() => canvasFoot(panel.parentElement));
  disposers.push(toast.dispose);

  // --- the camera button: one press, the next view ---------------------------
  let views = camera?.views ?? [];
  let cursor = -1; // the view the last press landed on – where the next one carries on from

  const announceView = (index) => toast.show(views[index].labelKey, { dots: [index, views.length] });

  function nextView() {
    if (!views.length) return;
    cursor = (cursor + 1) % views.length;
    const { id } = views[cursor];
    haptic();
    announceView(cursor);
    camera.onSelect?.(id);
  }
  if (views.length) {
    // no pressed state: the button steps through the views, it does not switch one on and off
    const cameraBtn = el('button', 'lp-panel__action lp-panel__camera', { type: 'button' });
    bindAttr(cameraBtn, { 'aria-label': 'panel.cameraNext', title: 'panel.cameraNext' });
    cameraBtn.append(createIcon('camera', 'lp-panel__action-icon'));
    cameraBtn.addEventListener('click', nextView);
    actions.append(cameraBtn);
  }

  // --- the ruler: sizes and distances as they really are ---------------------
  let scaleBtn = null;
  let trueScale = !!scale?.active;
  function renderScale() {
    scaleBtn.setAttribute('aria-pressed', String(trueScale));
    bindAttr(scaleBtn, { 'aria-label': 'panel.scaleOn', title: trueScale ? 'panel.scaleOff' : 'panel.scaleOn' });
  }
  if (scale) {
    scaleBtn = el('button', 'lp-panel__action lp-panel__scale', { type: 'button' });
    scaleBtn.append(createIcon('ruler', 'lp-panel__action-icon'));
    scaleBtn.addEventListener('click', () => {
      trueScale = !trueScale;
      haptic();
      renderScale();
      // the caption on the canvas says it in more detail (scale.js); a demo without one gets a toast
      if (!canvasFoot(panel.parentElement)?.querySelector('.lp-scale-note')) toast.show(trueScale ? 'panel.scaleIsOn' : 'panel.scaleIsOff');
      scale.onChange?.(trueScale);
    });
    renderScale();
    actions.append(scaleBtn);
  }

  // --- the reset button: everything back to the defaults ----------------------
  if (onReset) {
    const resetBtn = el('button', 'lp-panel__action lp-panel__reset', { type: 'button' });
    bindAttr(resetBtn, { 'aria-label': 'panel.resetAll', title: 'panel.resetAll' });
    resetBtn.append(createIcon('reset', 'lp-panel__action-icon'));
    resetBtn.addEventListener('click', () => {
      const undo = onReset();
      haptic(14);
      toast.show('panel.resetDone', typeof undo === 'function' ? { action: { labelKey: 'panel.undo', onClick: undo } } : {});
    });
    actions.prepend(resetBtn);
  }

  actions.append(toggle);
  header.append(title, status, actions);
  panel.append(header, body);

  // --- shape and height --------------------------------------------------------
  let mode = layoutMode();
  let folded = collapsedByDefault ?? false; // float and side: the body is put away
  let stop = collapsedByDefault ? 'bar' : readStop() ?? 'peek';
  let headline = null; // the control that stays in view at `peek`; null = the first one
  let shown = 0; // px of the sheet above the lower edge of the canvas
  let settling = 0;

  const isCollapsed = () => (mode === 'sheet' ? stop === 'bar' : folded);

  /** The heights of the four stops, measured: labels wrap differently in every language. */
  function stopHeights() {
    const area = (panel.offsetParent ?? panel.parentElement)?.clientHeight || window.innerHeight;
    const safe = safeAreaBottom();
    const bar = header.offsetHeight + safe;
    const head = headline?.isConnected ? headline : body.firstElementChild;
    const top = panel.getBoundingClientRect().top;
    const peek = head ? Math.round(head.getBoundingClientRect().bottom + body.scrollTop - top + 8 + safe) : bar;
    const full = Math.max(bar, area - topBarHeight() - 8);
    const half = Math.min(full, Math.max(Math.min(peek, full) + 80, Math.round(area * 0.46)));
    return { bar, peek: Math.min(peek, half), half, full };
  }
  /** env(safe-area-inset-bottom) in px: the padding below the sheet's content is 20px plus that. */
  function safeAreaBottom() {
    return Math.max(0, (parseFloat(getComputedStyle(body).paddingBottom) || 20) - 20);
  }

  /** Draw the sheet `height` px high; `visible` px of it can be scrolled through. */
  function drawSheet(height, full, visible = height) {
    shown = height;
    panel.style.height = `${full}px`;
    panel.style.transform = `translate3d(0, ${Math.round((full - height) * 10) / 10}px, 0)`;
    body.style.maxHeight = `${Math.max(0, Math.round(visible) - header.offsetHeight)}px`;
  }

  /** Bring classes, sizes and labels in line with the state. */
  function render({ animate = true, notify = true } = {}) {
    const collapsed = isCollapsed();
    panel.dataset.layout = mode;
    panel.classList.toggle('is-collapsed', collapsed);
    for (const s of STOPS) panel.classList.toggle(`is-${s}`, mode === 'sheet' && s === stop);
    body.inert = collapsed;
    if (mode === 'sheet') {
      if (stop === 'bar' || stop === 'peek') body.scrollTop = 0;
      const at = stopHeights();
      const from = shown;
      clearTimeout(settling);
      panel.classList.toggle('is-still', !animate);
      // while it grows or shrinks the larger of the two heights is filled with content
      drawSheet(at[stop], at.full, Math.max(from, at[stop]));
      settling = setTimeout(() => {
        panel.classList.remove('is-still');
        if (mode === 'sheet' && !drag) drawSheet(at[stop], at.full);
      }, animate ? SHEET_MS : 0);
    } else {
      clearTimeout(settling);
      panel.classList.remove('is-still');
      shown = 0;
      panel.style.height = panel.style.transform = body.style.maxHeight = '';
    }
    const smaller = mode === 'sheet' ? stop === 'half' || stop === 'full' : !collapsed;
    toggle.setAttribute('aria-expanded', String(!collapsed));
    const key = smaller ? 'panel.collapse' : 'panel.expand';
    bindAttr(toggle, { 'aria-label': key, title: key });
    if (notify) onToggle?.(collapsed);
    layoutListeners.forEach((cb) => cb({ animate, duration: mode === 'sheet' ? SHEET_MS : 0 }));
  }

  function setStop(next, opts) {
    if (next !== stop) {
      if (opts?.touch) haptic();
      writeStop(next);
    }
    stop = next;
    render(opts);
  }

  /** The grip and the header: from the bar up to the resting height, on to half, and back again. */
  function stepStop() {
    setStop(stop === 'bar' ? 'peek' : stop === 'peek' ? 'half' : 'peek', { touch: true });
  }
  function setFolded(next) {
    folded = next;
    render();
  }
  toggle.addEventListener('click', () => (mode === 'sheet' ? stepStop() : setFolded(!folded)));
  toggle.addEventListener('keydown', (e) => {
    if (mode !== 'sheet' || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const i = STOPS.indexOf(stop) + (e.key === 'ArrowUp' ? 1 : -1);
    setStop(STOPS[Math.min(STOPS.length - 1, Math.max(0, i))]);
  });

  // --- pulling the sheet ---------------------------------------------------------
  let drag = null; // { x, y, from, at, trail, moved, take }

  const beyond = (h, { bar, full }) => (h < bar ? bar - (bar - h) * 0.35 : h > full ? full + (h - full) * 0.35 : h);

  function dragStart(x, y, now) {
    drag = { x, y, from: shown, at: null, trail: [{ now, x, y }], moved: false };
  }
  function dragTo(x, y, now) {
    if (!drag) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.x = x; // from here on the sheet sticks to the finger, without a jump over the slop
      drag.y = y;
      clearTimeout(settling);
      panel.classList.add('is-dragging');
      if (mode === 'sheet') {
        // pick it up where it is, even in the middle of its own movement
        const area = panel.offsetParent?.clientHeight ?? window.innerHeight;
        drag.from = area - (panel.getBoundingClientRect().top - (panel.offsetParent?.getBoundingClientRect().top ?? 0));
        drag.at = stopHeights();
        body.inert = false;
        panel.classList.remove('is-bar');
      }
    }
    drag.trail.push({ now, x, y });
    while (drag.trail.length > 2 && now - drag.trail[0].now > 100) drag.trail.shift();
    if (mode !== 'sheet') return;
    drawSheet(beyond(drag.from + drag.y - y, drag.at), drag.at.full, drag.at.full);
    layoutListeners.forEach((cb) => cb({ animate: false }));
  }
  function dragEnd(now) {
    const ended = drag;
    drag = null;
    panel.classList.remove('is-dragging');
    if (!ended?.moved) return false;
    const first = ended.trail[0];
    const last = ended.trail[ended.trail.length - 1];
    const span = Math.max(16, last.now - first.now);
    const still = now - last.now > 80; // the finger rested before it let go
    if (mode === 'side') {
      const vx = still ? 0 : (last.x - first.x) / span;
      const dx = last.x - ended.x;
      if (Math.abs(vx) > FLICK || Math.abs(dx) > 48) setFolded((Math.abs(vx) > FLICK ? vx : dx) > 0);
      return true;
    }
    if (mode !== 'sheet') return true;
    const v = still ? 0 : (first.y - last.y) / span; // px/ms, up is positive
    const { at } = ended;
    const aim = shown + v * GLIDE_MS + (shown - ended.from) * LEAN;
    let next = STOPS.reduce((a, b) => (Math.abs(at[b] - aim) < Math.abs(at[a] - aim) ? b : a));
    if (Math.abs(v) > FLICK) {
      // a flick never falls back to where it came from
      const i = STOPS.indexOf(next);
      if (v > 0 && at[next] <= shown) next = STOPS[Math.min(i + 1, STOPS.length - 1)];
      if (v < 0 && at[next] >= shown) next = STOPS[Math.max(i - 1, 0)];
    }
    setStop(next, { touch: true });
    return true;
  }

  // by the header, its buttons included: they get their click only when the pointer has not moved.
  // A press on the header itself that does not move is a tap on the grip
  let headerPointer = null;
  let headerTap = false; // still a tap: one finger that has not moved
  header.addEventListener('pointerdown', (e) => {
    if (headerPointer !== null) headerTap = false; // a second finger
    if (mode === 'float' || headerPointer !== null || e.button > 0) return;
    headerPointer = e.pointerId;
    headerTap = !e.target.closest('button');
    dragStart(e.clientX, e.clientY, e.timeStamp);
  });
  const onHeaderMove = (e) => {
    if (e.pointerId !== headerPointer || !drag) return;
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= DRAG_SLOP) headerTap = false;
    if (!drag.moved) {
      const travel = mode === 'side' ? Math.abs(e.clientX - drag.x) : Math.abs(e.clientY - drag.y);
      if (travel < DRAG_SLOP) return;
      header.setPointerCapture?.(e.pointerId); // only now: a captured press would swallow the grip's click
    }
    dragTo(e.clientX, e.clientY, e.timeStamp);
  };
  const onHeaderUp = (e) => {
    if (e.pointerId !== headerPointer) return;
    headerPointer = null;
    const tapped = headerTap && drag && !drag.moved && e.type === 'pointerup';
    dragEnd(e.timeStamp);
    if (tapped && mode === 'sheet') stepStop();
  };
  header.addEventListener('pointermove', onHeaderMove);
  header.addEventListener('pointerup', onHeaderUp);
  header.addEventListener('pointercancel', onHeaderUp);

  // by its content: the first few pixels decide between scrolling, a slider and the sheet. Touch events,
  // because the browser cancels the pointer as soon as it scrolls.
  let touch = null; // { id, x, y, owner: null | 'sheet' | 'browser' }
  body.addEventListener('touchstart', (e) => {
    if (mode !== 'sheet' || e.touches.length > 1) {
      touch = null;
      return;
    }
    const { identifier: id, clientX: x, clientY: y } = e.changedTouches[0];
    touch = { id, x, y, owner: null };
  }, { passive: true });
  body.addEventListener('touchmove', (e) => {
    if (!touch) return;
    const finger = [...e.changedTouches].find((c) => c.identifier === touch.id);
    if (!finger) return;
    const dx = finger.clientX - touch.x;
    const dy = finger.clientY - touch.y;
    if (!touch.owner) {
      if (Math.hypot(dx, dy) < DRAG_SLOP + 1) return;
      const vertical = Math.abs(dy) > Math.abs(dx);
      const inner = e.target.closest?.('.lp-table-wrap, .lp-sheet-ignore');
      const pull = dy < 0 ? stop !== 'full' : body.scrollTop <= 0;
      touch.owner = vertical && pull && !inner ? 'sheet' : 'browser';
      if (touch.owner === 'sheet') {
        releaseRange(); // a slider under the finger gives its value back
        dragStart(finger.clientX, finger.clientY, e.timeStamp);
      }
    }
    if (touch.owner !== 'sheet') return;
    if (e.cancelable) e.preventDefault();
    dragTo(finger.clientX, finger.clientY, e.timeStamp);
  }, { passive: false });
  const onTouchEnd = (e) => {
    if (!touch || ![...e.changedTouches].some((c) => c.identifier === touch.id)) return;
    const mine = touch.owner === 'sheet';
    touch = null;
    if (mine) dragEnd(e.timeStamp);
  };
  body.addEventListener('touchend', onTouchEnd);
  body.addEventListener('touchcancel', onTouchEnd);

  // --- following the screen --------------------------------------------------------
  function relayout() {
    if (drag?.moved) return;
    render({ animate: false, notify: false });
  }
  disposers.push(onLayoutChange((next) => {
    mode = next;
    drag = null;
    touch = null;
    headerPointer = null;
    panel.classList.remove('is-dragging');
    render({ animate: false });
  }));
  window.addEventListener('resize', relayout);
  disposers.push(() => window.removeEventListener('resize', relayout));
  // a label that wraps after a language change, a control that appears: the resting height follows
  let lastHeadHeight = -1;
  const headObserver = new ResizeObserver(() => {
    const height = header.offsetHeight + (headline ?? body.firstElementChild)?.offsetHeight;
    if (height === lastHeadHeight) return;
    lastHeadHeight = height;
    if (mode === 'sheet') relayout();
  });
  headObserver.observe(header);
  disposers.push(() => headObserver.disconnect(), () => clearTimeout(settling));

  let statusText = '';
  render({ animate: false });

  const api = {
    el: panel,
    body,
    /** Only the header is visible. */
    get collapsed() {
      return isCollapsed();
    },
    /** 'bar' | 'peek' | 'half' | 'full' on a portrait phone, 'open' | 'folded' elsewhere. */
    get stop() {
      return mode === 'sheet' ? stop : folded ? 'folded' : 'open';
    },
    /** What the panel covers of the canvas once it has come to rest – or right now while it is pulled. */
    get covered() {
      if (panel.parentElement?.classList.contains('is-cinema')) return { right: 0, bottom: 0 };
      if (mode === 'sheet') return { right: 0, bottom: Math.round(shown) };
      if (mode === 'side') return { right: panel.offsetWidth, bottom: 0 };
      return { right: 0, bottom: 0 };
    },
    add(...components) {
      for (const c of components) {
        body.append(c.el ?? c);
        if (typeof c.dispose === 'function') disposers.push(c.dispose);
      }
      if (!headline && body.firstElementChild) headObserver.observe(body.firstElementChild);
      return this;
    },
    setCollapsed(v) {
      if (mode === 'sheet') setStop(v ? 'bar' : stop === 'bar' ? 'peek' : stop);
      else setFolded(!!v);
    },
    /** Move the sheet to one of its stops; elsewhere everything above `bar` means open. */
    setStop(next) {
      if (!STOPS.includes(next)) return;
      if (mode === 'sheet') setStop(next);
      else setFolded(next === 'bar');
    },
    /** The control that stays visible at the sheet's resting height; default: the first one. */
    setHeadline(component) {
      if (headline) headObserver.unobserve(headline);
      headline = component?.el ?? component ?? null;
      if (headline) headObserver.observe(headline);
      relayout();
    },
    /**
     * The live result in two short, ready-made strings, for the header of the sheet (and of a folded panel):
     * `{ value: '5 °C', note: 'Habitable' }`. Unchanged strings cost nothing, so it may be called every frame.
     */
    setStatus({ value = '', note = '' } = {}) {
      const next = `${value}\n${note}`;
      if (next === statusText) return;
      statusText = next;
      statusValue.textContent = value;
      statusNote.textContent = note;
      status.hidden = !value && !note;
      panel.classList.toggle('has-status', !status.hidden);
    },
    /**
     * Tell the header which camera view is showing, so the next press carries on from it – `null` (or an id
     * that is not in the list) for a view the visitor set up themselves, which leaves the cycle where the last
     * preset left it. `{ announce: true }` names it on the canvas as well, for a switch made elsewhere.
     */
    setCameraView(id, { announce: say = false } = {}) {
      const index = views.findIndex((v) => v.id === id);
      if (index >= 0) cursor = index;
      if (say && index >= 0) announceView(index);
    },
    /** Step to the next camera view, as the button does. */
    nextView,
    get viewCount() {
      return views.length;
    },
    /** Tell the header whether the picture is drawn to true scale – for a reset or a stored preference. */
    setTrueScale(on) {
      if (!scaleBtn) return;
      trueScale = !!on;
      renderScale();
    },
    /**
     * Replace the list the camera button cycles through – for a simulation whose views depend on where the
     * visitor is (the earth sim's places). The next press starts from `currentId`, or from the top of the new
     * list. Only works for a panel created with a camera list.
     */
    setCameraViews(next, currentId = null) {
      views = next;
      cursor = views.findIndex((v) => v.id === currentId);
    },
    /** A short message on the canvas, see createToast(). */
    toast: toast.show,
    /**
     * A card that floats over the canvas on wide screens and is the first block of the panel on phones.
     * Call it once the card is in the document. Returns a function that puts it back for good.
     */
    dock(card) {
      const home = document.createComment('docked card');
      card.before(home);
      const place = () => {
        const inside = layoutMode() !== 'float';
        if (inside) body.prepend(card);
        else home.after(card);
        card.classList.toggle('is-docked', inside);
        relayout();
      };
      place();
      const off = onLayoutChange(place);
      const undock = () => {
        off();
        card.classList.remove('is-docked');
        if (home.isConnected) home.replaceWith(card);
      };
      disposers.push(off, () => home.remove());
      return undock;
    },
    /** Called after every change of shape, stop or height with `{ animate, duration }`. Returns unsubscribe. */
    onLayout(cb) {
      layoutListeners.add(cb);
      return () => layoutListeners.delete(cb);
    },
    /** Measure again; needed once after the panel was put into the document. */
    relayout,
    dispose() {
      disposers.forEach((d) => d());
      layoutListeners.clear();
      for (const node of panel.querySelectorAll('*')) letGo.get(node)?.();
      panel.remove();
    },
  };
  return api;
}

const MIN_FREE_WIDTH = 320; // px of canvas that must be left over for shifting to be worth it
const ROOMY_WIDTH = 480; // from here on the picture only moves, below it also shrinks
const SPAN = 0.62; // share of the canvas height an ordinary composition needs

/**
 * Fits the picture into the part of the canvas that the controls leave free.
 *
 * On a wide screen the panel floats over the top-right corner; while it is open the picture slides left by
 * half of what the panel covers, so the subject sits centred in the rest. On phones the picture moves up from
 * under the sheet (or left from under the side sheet) and shrinks as far as it has to. The camera, its target
 * and picking all stay where they are – only the projection changes (see `setViewShift()` in scene.js). A
 * viewport that only knows the sideways shift, like the one of Living Earth, ignores the rest.
 *
 *   const viewShift = createPanelShift({ sim, viewport, span: () => (state.view === 'close' ? 0.88 : 0.62) });
 *   const panel = createPanel({ onToggle: () => viewShift.sync() });
 *   …
 *   container.append(panel.el);
 *   viewShift.attach(panel);            // measures from here on
 *   disposers.push(viewShift.dispose);
 *
 * It also publishes what is covered as `--covered-top`, `--covered-right` and `--covered-bottom` on the page, for
 * everything else that is laid out over the canvas.
 *
 * @param {{ sim: { setViewShift: Function }, viewport: HTMLElement, minFreeWidth?: number,
 *           span?: number | (() => number) }} opts
 */
export function createPanelShift({ sim, viewport, minFreeWidth = MIN_FREE_WIDTH, span = SPAN }) {
  let panel = null;
  let offLayout = null;
  let foot = null; // the lines written over the lower edge of the picture – it stays clear of them too
  const footObserver = new ResizeObserver(() => sync({ duration: SHEET_MS }));
  const clampScale = (v) => Math.min(1, Math.max(0.5, v));

  function measure() {
    const { width, height } = viewport.getBoundingClientRect();
    const mode = layoutMode();
    const cinema = !!viewport.closest('.is-cinema');
    let top = 0;
    let right = 0;
    let bottom = 0;
    if (panel && !cinema && width) {
      top = topBarHeight();
      if (mode === 'float') {
        const rect = panel.collapsed ? null : panel.el.getBoundingClientRect();
        if (rect?.width) right = Math.max(0, viewport.getBoundingClientRect().right - rect.left);
      } else {
        ({ right, bottom } = panel.covered);
      }
    }
    return { width, height, mode, top, right, bottom };
  }

  function target({ width, height, mode, top, right, bottom }) {
    if (!width || !height) return { x: 0, y: 0, scale: 1 };
    const need = typeof span === 'function' ? span() : span;
    if (mode === 'float') {
      const free = width - right;
      const y = Math.round(-top / 2);
      if (!right || free < minFreeWidth) return { x: 0, y, scale: 1 };
      return { x: Math.round(right / 2), y, scale: free < ROOMY_WIDTH ? clampScale(free / (width * 0.8)) : 1 };
    }
    // pulled up beyond the middle, the sheet covers the picture
    const low = Math.min(bottom, height * 0.46) + (foot?.offsetHeight ? foot.offsetHeight + 8 : 0);
    const freeHeight = height - top - low;
    const scale = Math.min(freeHeight / (height * need), (width - right) / (width * Math.min(0.66, need)));
    return { x: Math.round(right / 2), y: Math.round((low - top) / 2), scale: clampScale(scale) };
  }

  function sync({ animate = true, duration = 0 } = {}) {
    const area = measure();
    const page = viewport.closest('.lp-sim');
    if (page) {
      page.style.setProperty('--covered-top', `${Math.round(area.top)}px`);
      page.style.setProperty('--covered-right', `${Math.round(area.right)}px`);
      page.style.setProperty('--covered-bottom', `${Math.round(area.bottom)}px`);
    }
    const { x, y, scale } = target(area);
    sim.setViewShift(x, { y, scale, animate, duration });
  }
  const onResize = () => sync({ animate: false });
  window.addEventListener('resize', onResize);

  return {
    /** Re-measure and move the picture; animated unless `{ animate: false }`. */
    sync,
    /** The part of the canvas nothing covers, in CSS pixels from its top-left corner. */
    free() {
      const { width, height, top, right, bottom } = measure();
      return { left: 0, top, width: width - right, height: height - top - bottom };
    },
    /** Start following this panel – call once it is in the DOM. */
    attach(p) {
      panel = p;
      offLayout?.();
      foot = canvasFoot(viewport);
      if (foot) footObserver.observe(foot);
      offLayout = p.onLayout?.((opts) => sync(opts)) ?? null;
      p.relayout?.();
      sync({ animate: false });
    },
    dispose() {
      offLayout?.();
      footObserver.disconnect();
      window.removeEventListener('resize', onResize);
    },
  };
}

/** Section heading inside a panel. */
export function createSection(titleKey) {
  const section = el('div', 'lp-section');
  section.append(bindText(el('h3', 'lp-section__title'), titleKey));
  return { el: section, add(...c) { c.forEach((x) => section.append(x.el ?? x)); return this; } };
}

/**
 * Section whose body folds away behind its heading – for secondary controls that
 * should not push the readouts down. Mirrors createSection's API.
 * @param {{ titleKey: string, open?: boolean }} opts
 */
export function createCollapsibleSection({ titleKey, open = true }) {
  const disposers = [];
  const details = el('details', 'lp-collapse');
  if (open) details.open = true;
  const summary = el('summary', 'lp-collapse__summary');
  summary.append(bindText(el('span', 'lp-section__title'), titleKey));
  const body = el('div', 'lp-collapse__body');
  details.append(summary, body);
  return {
    el: details,
    body,
    add(...components) {
      for (const c of components) {
        body.append(c.el ?? c);
        if (typeof c.dispose === 'function') disposers.push(c.dispose);
      }
      return this;
    },
    dispose() {
      disposers.forEach((d) => d());
    },
  };
}

/**
 * A control (usually a slider) with small action buttons sitting inline on its right,
 * e.g. a slider plus the button that resets it.
 */
export function createControlRow(control, ...actions) {
  const row = el('div', 'lp-control-row');
  for (const c of [control, ...actions]) row.append(c.el ?? c);
  return {
    el: row,
    dispose() {
      for (const c of [control, ...actions]) c.dispose?.();
    },
  };
}

const SNAP = 0.015; // of a slider's range: this close to the default a finger lands on it
let releaseRange = () => {}; // gives back the slider that a finger is touching but has not moved sideways yet

/** The filled part of the track. */
function fillRange(input, value = Number(input.value)) {
  const min = Number(input.min);
  const p = (value - min) / (Number(input.max) - min || 1);
  input.style.setProperty('--p', String(Math.round(Math.min(1, Math.max(0, p)) * 1000) / 1000));
}

/**
 * Keeps a scroll that begins on a slider from changing it. A finger on the track makes the browser jump
 * the thumb there at once; the value is held back until the finger moves sideways or lets go, and forgotten
 * when the gesture turns out to be a scroll (or a pull on the sheet).
 * `createSlider()` has it built in; a hand-made `<input type="range">` needs it as well.
 */
export function guardRange(input) {
  let before = null; // the value while the gesture is undecided
  let wanted = null;
  let x = 0;
  let y = 0;
  const forget = () => {
    before = wanted = null;
  };
  const accept = () => {
    const value = wanted;
    forget();
    if (value === null || value === input.value) return;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  input.addEventListener('pointerdown', (e) => {
    forget();
    if (e.pointerType !== 'touch') return;
    before = input.value;
    x = e.clientX;
    y = e.clientY;
    releaseRange = forget;
  });
  input.addEventListener('input', (e) => {
    if (before === null) {
      fillRange(input);
      return;
    }
    wanted = input.value;
    input.value = before;
    e.stopImmediatePropagation();
  }, { capture: true });
  input.addEventListener('pointermove', (e) => {
    if (before === null) return;
    const dx = Math.abs(e.clientX - x);
    if (dx > DRAG_SLOP && dx > Math.abs(e.clientY - y)) accept();
  });
  input.addEventListener('pointerup', () => before !== null && accept());
  input.addEventListener('pointercancel', forget);
  fillRange(input);
  return input;
}

/**
 * Range slider with live, locale-formatted value + unit.
 * @param {{ labelKey: string, unitKey?: string, min: number, max: number, step?: number,
 *           value: number, decimals?: number, format?: (v:number)=>string, onChange: (v:number)=>void }} opts
 *   `format` replaces the default "number + unit" readout (e.g. for log-scaled sliders).
 *   `snapTo` is the value a finger snaps to when it comes close – the default, which is usually where it starts.
 */
export function createSlider({ labelKey, unitKey, min, max, step = 1, value, decimals = 1, format, snapTo = value, onChange }) {
  const id = uid('slider');
  const wrap = el('div', 'lp-control lp-slider');
  const row = el('div', 'lp-control__row');
  const label = bindText(el('label', 'lp-control__label', { for: id }), labelKey);
  const output = el('output', 'lp-slider__value', { for: id, 'aria-live': 'off' });
  const input = el('input', 'lp-slider__input', { type: 'range', id, min, max, step, value });
  bindAttr(input, { 'aria-label': labelKey });

  let current = value;
  let shown = null;
  const renderValue = () => {
    let text;
    if (format) {
      text = format(current);
    } else {
      const unit = unitKey ? t(unitKey) : '';
      const num = formatNumber(current, { maximumFractionDigits: decimals });
      // Degree sign and percent stick to the number; other units get a normal space.
      text = unit === '°' || unit === '%' ? `${num}${unit}` : `${num}\u2009${unit}`.trimEnd();
    }
    text = text.replace(/(\d\.?) (?=[^\s·(])/g, '$1\u00a0').replace(/\u2009/g, '\u202f'); // a number keeps its unit on its line
    fillRange(input, current);
    if (text === shown) return; // simulations write the running value every frame
    shown = text;
    output.textContent = text;
    input.setAttribute('aria-valuetext', text);
  };
  guardRange(input);
  let near = false; // on the default already – the tick in the hand comes once
  input.addEventListener('input', () => {
    current = Number(input.value);
    if (input.matches(':active') && isTouch()) {
      // a thumb is too blunt to find 23.4° or 1 AU again: the default catches it
      const caught = Math.abs(current - snapTo) < (input.max - input.min) * SNAP;
      if (caught) {
        current = snapTo;
        input.value = String(snapTo);
        if (!near) haptic();
      }
      near = caught;
    }
    renderValue();
    onChange?.(current);
  });
  const unsub = onLanguageChange(renderValue);
  letGo.set(wrap, unsub);
  renderValue();

  row.append(label, output);
  wrap.append(row, input);

  return {
    el: wrap,
    input,
    get value() {
      return current;
    },
    setValue(v, { silent = false } = {}) {
      current = v;
      input.value = String(v);
      renderValue();
      if (!silent) onChange?.(current);
    },
    dispose: unsub,
  };
}

/** Switch-style toggle (checkbox). */
export function createToggle({ labelKey, checked = false, onChange }) {
  const id = uid('toggle');
  const wrap = el('div', 'lp-control lp-toggle');
  const input = el('input', 'lp-toggle__input', { type: 'checkbox', id, role: 'switch' });
  input.checked = checked;
  input.setAttribute('aria-checked', String(checked));
  const label = el('label', 'lp-toggle__label', { for: id });
  const track = el('span', 'lp-toggle__track', { 'aria-hidden': 'true' });
  const text = bindText(el('span', 'lp-toggle__text'), labelKey);
  label.append(track, text);
  input.addEventListener('change', () => {
    input.setAttribute('aria-checked', String(input.checked));
    haptic();
    onChange?.(input.checked);
  });
  wrap.append(input, label);
  return {
    el: wrap,
    input,
    get checked() {
      return input.checked;
    },
    setChecked(v, { silent = false } = {}) {
      input.checked = v;
      input.setAttribute('aria-checked', String(v));
      if (!silent) onChange?.(v);
    },
    dispose() {},
  };
}

/**
 * Toggle wired to a state object and, optionally, persisted view prefs.
 * Keeps `state[name]`, storage and the checkbox in sync; `onChange` only has to
 * carry the side effects (a refresh, hiding a legend, …).
 * @param {{ labelKey: string, state: object, name: string,
 *           prefs?: { set: (name: string, value: boolean) => void },
 *           onChange?: (v: boolean) => void }} opts
 */
export function createStateToggle({ labelKey, state, name, prefs, onChange }) {
  return createToggle({
    labelKey,
    checked: state[name],
    onChange: (v) => {
      state[name] = v;
      prefs?.set(name, v);
      onChange?.(v);
    },
  });
}

/**
 * The display toggles of one panel, kept together so the panel's overall reset can
 * put them all back – the half of the state that `createViewPrefs()` remembers.
 *
 *   const view = createViewToggles({ state, prefs: viewPrefs, defaults: VIEW_DEFAULTS, onChange: refresh });
 *   const toggles = { showRing: view.toggle('showRing', `${KEYS}.controls.ring`), … };
 *   view.reset();   // every one of them back to its default: state, storage, checkbox, side effects
 *
 * `reset()` only touches what actually differs, and runs each changed toggle's own
 * `onChange` afterwards – once the whole group is in its default state, so a handler
 * that looks at its neighbours (two overlays that exclude each other) sees the truth.
 *
 * @param {{ state: object, prefs?: { set: Function }, defaults: object, onChange?: (v: boolean) => void }} opts
 */
export function createViewToggles({ state, prefs, defaults, onChange }) {
  const entries = [];
  return {
    /** Same arguments as the sims' old local `viewToggle()` helper, plus the bookkeeping. */
    toggle(name, labelKey, handler = onChange) {
      const control = createStateToggle({ labelKey, state, name, prefs, onChange: handler });
      entries.push({ name, control, handler });
      return control;
    },
    reset() {
      const changed = entries.filter(({ name }) => state[name] !== defaults[name]);
      for (const { name, control } of changed) {
        state[name] = defaults[name];
        prefs?.set(name, state[name]);
        control.setChecked(state[name], { silent: true });
      }
      for (const { name, handler } of changed) handler?.(state[name]);
    },
  };
}

/**
 * The circle-arrow button that puts one control back to its default, sized to sit
 * inline on a slider's right (`createControlRow()`). Pass `labelKey` when the sim can
 * say something better than "Reset to default" – "back to today", "back to the Sun's orbit".
 */
export function createResetButton({ labelKey = 'panel.resetControl', onClick }) {
  return createButton({ labelKey, iconName: 'reset', compact: true, onClick });
}

/**
 * Button. variant: 'primary' | 'ghost'
 * `iconName` is a line icon from ICONS (e.g. 'reset'), `icon` a glyph – the usual ones are replaced by their
 * line icon, so every play, pause and "back to the default" in the UI looks the same.
 * `compact` shrinks it to an icon-sized square and hides the label visually – the
 * label still names the button for screen readers and as its tooltip.
 * `slim` keeps the label but trims the button's height, for a full-width action.
 */
export function createButton({ labelKey, ariaKey, onClick, variant = 'ghost', icon, iconName, compact = false, slim = false }) {
  const btn = el('button', `lp-button lp-button--${variant}${compact ? ' lp-button--compact' : ''}${slim ? ' lp-button--slim' : ''}`, { type: 'button' });
  let iconEl = null;
  let iconNow = null;
  /** `name` is an icon name or a glyph. */
  function drawIcon(name) {
    if (!name || name === iconNow) return;
    iconNow = name;
    const drawn = name in ICONS ? name : GLYPH_ICONS[name];
    let next;
    if (drawn) {
      next = createIcon(drawn, 'lp-button__icon lp-icon');
    } else {
      next = el('span', 'lp-button__icon', { 'aria-hidden': 'true' });
      next.textContent = name;
    }
    if (iconEl) iconEl.replaceWith(next);
    else btn.prepend(next);
    iconEl = next;
  }
  drawIcon(iconName ?? icon);
  const label = bindText(el('span', compact ? 'visually-hidden' : null), labelKey);
  btn.append(label);
  if (compact) bindAttr(btn, { 'aria-label': labelKey, title: labelKey });
  if (ariaKey) bindAttr(btn, { 'aria-label': ariaKey });
  btn.addEventListener('click', (e) => onClick?.(e));
  return {
    el: btn,
    /** Re-point the label at another key – for buttons that flip meaning (play ↔ pause). */
    setLabel(key) {
      bindText(label, key);
      if (compact && !ariaKey) bindAttr(btn, { 'aria-label': key, title: key });
    },
    setIcon: drawIcon,
    dispose() {},
  };
}

/**
 * Info card with title + paragraphs (bodyKey may resolve to a string or an array).
 * Collapsible via <details> so it stays out of the way on small screens.
 */
export function createInfoCard({ titleKey, bodyKey, open = true }) {
  const details = el('details', 'lp-info');
  if (open) details.open = true;
  const summary = el('summary', 'lp-info__summary');
  const heading = bindText(el('span', 'lp-info__title'), titleKey);
  summary.append(heading);
  const body = el('div', 'lp-info__body');
  details.append(summary, body);

  const render = () => {
    body.replaceChildren();
    const value = t(bodyKey);
    for (const paragraph of Array.isArray(value) ? value : [value]) {
      const p = el('p');
      p.textContent = paragraph;
      body.append(p);
    }
  };
  render();
  const unsub = onLanguageChange(render);
  letGo.set(details, unsub);
  return { el: details, dispose: unsub };
}

/** Small status pill / notice, e.g. reduced-motion hint. */
export function createNotice({ textKey, tone = 'info' }) {
  const box = el('div', `lp-notice lp-notice--${tone}`, { role: 'status' });
  box.append(bindText(el('span'), textKey));
  return { el: box, dispose() {} };
}

/** Full-screen message (errors, WebGL fallback). */
export function createMessage({ titleKey, bodyKey, actions = [] }) {
  const wrap = el('div', 'lp-message', { role: 'alert' });
  const card = el('div', 'lp-message__card');
  card.append(bindText(el('h2', 'lp-message__title'), titleKey), bindText(el('p', 'lp-message__body'), bodyKey));
  if (actions.length) {
    const row = el('div', 'lp-message__actions');
    actions.forEach((a) => row.append(a.el ?? a));
    card.append(row);
  }
  wrap.append(card);
  return { el: wrap, dispose() {} };
}

/** A live setting shared by the astronomy demos. No scene restart or clock reset. */
export function createGraphicsSection(sim) {
  const section = createCollapsibleSection({ titleKey: 'graphics.title', open: false });
  const row = el('div', 'lp-presets lp-presets--compact lp-graphics', { role: 'group' });
  bindAttr(row, { 'aria-label': 'graphics.title' });
  function select(id) {
    for (const button of row.children) button.setAttribute('aria-pressed', String(button.value === id));
  }
  for (const id of GRAPHICS_IDS) {
    const button = createButton({ labelKey: `graphics.${id}`, onClick() {
      sim.setQuality(id);
      select(id);
    } }).el;
    button.classList.add('lp-presets__btn');
    button.value = id;
    row.append(button);
  }
  select(sim.quality);
  return section.add(row, bindText(el('p', 'lp-quality-help'), 'graphics.help'));
}
