/**
 * Entry point: renders the app shell (header with language toggle) and a tiny
 * hash router that loads either the overview page or a simulation module.
 *
 * Routes:  #/            overview
 *          #/sim/<id>    simulation
 */
import './style.css';
import { isCompact, isTouch, layoutMode } from './lib/device.js';
import { t, setLanguage, getLanguage, onLanguageChange, applyTranslations, bindText, bindAttr, LANGUAGES } from './lib/i18n.js';
import { canvasFoot, createButton, createIcon, createMessage, createToast, el } from './lib/ui.js';
import { canDrawFloats, isWebGLAvailable } from './lib/webgl.js';
import { listSimulations, findSimulation } from './sims/index.js';

const app = document.getElementById('app');
let disposeCurrentPage = null;
let routeCount = 0; // tells a page that is still loading that the visitor has moved on

// Work-in-progress simulations are kept off the overview grid; the header toggle lists them again.
const HIDDEN_STORAGE_KEY = 'lp-show-wip';
let showHidden = readShowHidden();

function readShowHidden() {
  try {
    return localStorage.getItem(HIDDEN_STORAGE_KEY) === '1';
  } catch {
    /* localStorage unavailable (privacy mode) – stay in memory */
    return false;
  }
}
function writeShowHidden(value) {
  try {
    localStorage.setItem(HIDDEN_STORAGE_KEY, value ? '1' : '0');
  } catch {
    /* ignore persistence failure */
  }
}

// ---------- shell ------------------------------------------------------------
function renderShell() {
  const skip = bindText(el('a', 'lp-skip', { href: '#main' }), 'app.skipToContent');

  const header = el('header', 'lp-header');
  const brand = el('a', 'lp-brand', { href: '#/' });
  const logo = el('img', 'lp-brand__logo', { src: './favicon.svg', alt: '', width: 26, height: 26 });
  brand.append(logo, bindText(el('span'), 'app.title'), bindText(el('span', 'lp-brand__sub'), 'app.tagline'));

  // on a simulation page: its name, which opens the switcher
  const title = el('button', 'lp-title', { type: 'button', hidden: true, 'aria-haspopup': 'dialog' });
  const titleText = el('span', 'lp-title__text');
  title.append(titleText);
  title.addEventListener('click', () => openSwitcher(parseRoute().id));

  const nav = el('nav', 'lp-header__nav');
  // icon only: the house is the way back to the overview on every simulation page
  const back = el('a', 'lp-icon-btn lp-header__back', { href: '#/', hidden: true });
  back.append(createIcon('home'), bindText(el('span', 'visually-hidden'), 'app.backToOverview'));
  bindAttr(back, { 'aria-label': 'app.backToOverview', title: 'app.backToOverview' });
  nav.append(createLanguageToggle(), createHiddenToggle());
  header.append(back, brand, title, nav);

  const main = el('main', 'lp-main', { id: 'main', tabindex: '-1' });
  app.append(skip, header, main);
  return { main, back, title, titleText };
}

function createLanguageToggle() {
  const wrap = el('div', 'lp-lang', { role: 'group' });
  bindAttr(wrap, { 'aria-label': 'app.language' });
  const buttons = LANGUAGES.map((lang, i) => {
    const btn = el('button', 'lp-lang__btn', { type: 'button', lang });
    btn.textContent = lang.toUpperCase();
    bindAttr(btn, { 'aria-label': lang === 'de' ? 'app.switchToDe' : 'app.switchToEn' });
    btn.addEventListener('click', () => setLanguage(lang));
    if (i > 0) {
      const sep = el('span', 'lp-lang__sep', { 'aria-hidden': 'true' });
      sep.textContent = '|';
      wrap.append(sep);
    }
    wrap.append(btn);
    return btn;
  });
  const sync = () => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('lang') === getLanguage())));
  onLanguageChange(sync);
  sync();
  return wrap;
}

/** Tiny header button that lists / unlists the work-in-progress simulations on the overview. */
function createHiddenToggle() {
  const btn = el('button', 'lp-icon-btn lp-wip-toggle', { type: 'button' });
  btn.append(createIcon('flask')); // a lab flask: these simulations are the experiments
  const sync = () => {
    btn.setAttribute('aria-pressed', String(showHidden));
    bindAttr(btn, { 'aria-label': showHidden ? 'app.hideWip' : 'app.showWip', title: showHidden ? 'app.hideWip' : 'app.showWip' });
    applyTranslations(btn);
  };
  btn.addEventListener('click', () => {
    showHidden = !showHidden;
    writeShowHidden(showHidden);
    sync();
    if (parseRoute().name === 'home') route(shell); // relist the grid
  });
  onLanguageChange(sync);
  sync();
  return btn;
}

// ---------- pages ------------------------------------------------------------
/** Every simulation one tap away, from inside any of them. */
function openSwitcher(currentId) {
  const dialog = el('dialog', 'lp-switch', { 'aria-labelledby': 'lp-switch-title' });
  const head = el('div', 'lp-switch__head');
  const close = el('button', 'lp-icon-btn', { type: 'button' });
  close.append(createIcon('close'));
  bindAttr(close, { 'aria-label': 'app.close', title: 'app.close' });
  close.addEventListener('click', () => dialog.close());
  head.append(bindText(el('h2', 'lp-switch__title', { id: 'lp-switch-title' }), 'app.switchSim'), close);

  const grid = el('div', 'lp-switch__grid');
  for (const sim of listSimulations({ includeHidden: showHidden || findSimulation(currentId)?.hidden })) {
    const item = el('a', 'lp-switch__item', { href: `#/sim/${sim.id}`, 'aria-current': sim.id === currentId ? 'page' : null });
    if (sim.preview) item.append(el('img', '', { src: sim.preview, alt: '', width: 908, height: 604, decoding: 'async' }));
    else item.append(simIcon(sim, 'lp-switch__icon'));
    item.append(bindText(el('span', 'lp-switch__name'), sim.nameKey));
    item.addEventListener('pointerdown', () => preload(sim), { once: true });
    item.addEventListener('click', () => dialog.close());
    grid.append(item);
  }
  dialog.append(head, grid);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close(); // the backdrop
  });
  const onHash = () => dialog.close();
  window.addEventListener('hashchange', onHash);
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', onHash);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  grid.querySelector('[aria-current]')?.focus({ preventScroll: true });
}

function simIcon(sim, className) {
  const icon = el('div', className, { 'aria-hidden': 'true' });
  icon.textContent = sim.icon ?? '✦';
  return icon;
}

/** Fetch a simulation's code as soon as a finger comes down on its link; errors are reported when it opens. */
function preload(sim) {
  sim.load().catch(() => {});
}

const STAGE_MS = 7000; // how long the overview stays with one simulation's picture

/**
 * The large picture behind the overview: it shows the simulations in turn, and the one a visitor points at.
 * Only the first picture is loaded with the page, the others once everything else has arrived.
 */
function createStage(sims, onShow) {
  const node = el('div', 'lp-stage', { 'aria-hidden': 'true' });
  const images = new Map();
  let current = null;
  let timer = 0;
  let held = false;
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  function imageOf(sim, first = false) {
    let img = images.get(sim);
    if (!img) {
      const small = sim.wide.replace(/\.webp$/, '-s.webp');
      img = el('img', 'lp-stage__img', { alt: '', decoding: 'async', fetchpriority: first ? 'high' : 'low', sizes: '(max-width: 720px) 160vw, 100vw' });
      img.srcset = `${small} 1200w, ${sim.wide} 1920w`;
      img.src = sim.wide;
      images.set(sim, img);
      node.append(img);
    }
    return img;
  }
  function show(sim, first) {
    if (sim === current) return;
    current = sim;
    const img = imageOf(sim, first);
    const reveal = () => {
      if (current !== sim) return;
      for (const other of images.values()) other.classList.toggle('is-on', other === img);
    };
    if (img.complete && img.naturalWidth) reveal();
    else img.addEventListener('load', reveal, { once: true });
    onShow(sim);
  }
  function next() {
    clearTimeout(timer);
    if (calm.matches || sims.length < 2) return;
    timer = setTimeout(() => {
      if (!held && !document.hidden) show(sims[(sims.indexOf(current) + 1) % sims.length]);
      next();
    }, STAGE_MS);
  }
  if (sims.length) show(sims[0], true);
  next();

  return {
    el: node,
    /** Show this one and stay with it until release(). */
    hold(sim) {
      held = true;
      if (sim.wide) show(sim);
    },
    release() {
      held = false;
      next();
    },
    dispose: () => clearTimeout(timer),
  };
}

function renderHome(main) {
  const page = el('section', 'lp-home');
  const sims = listSimulations({ includeHidden: showHidden });
  const cards = new Map();
  const stage = createStage(sims.filter((sim) => sim.wide), (sim) => {
    for (const [other, card] of cards) card.classList.toggle('is-on', other === sim);
  });

  const hero = el('div', 'lp-hero');
  const text = el('div', 'lp-hero__text');
  text.append(bindText(el('h1', 'lp-home__heading'), 'home.heading'), bindText(el('p', 'lp-home__intro'), 'home.intro'));

  const grid = el('div', 'lp-grid');
  sims.forEach((sim, i) => {
    const card = el('a', 'lp-card', { href: `#/sim/${sim.id}` });
    if (sim.preview) {
      const art = el('div', 'lp-card__art');
      art.append(el('img', '', { src: sim.preview, alt: '', width: 908, height: 604, decoding: 'async', loading: i > 3 ? 'lazy' : null }));
      card.append(art);
    } else {
      card.append(simIcon(sim, 'lp-card__icon'));
    }
    const body = el('div', 'lp-card__text');
    body.append(bindText(el('h2', 'lp-card__title'), sim.nameKey), bindText(el('p', 'lp-card__desc'), sim.descriptionKey));
    card.append(body);
    if (sim.hidden) card.prepend(bindText(el('span', 'lp-card__badge'), 'home.workInProgress'));
    card.addEventListener('pointerdown', () => preload(sim), { once: true });
    if (!isTouch()) {
      card.addEventListener('pointerenter', () => stage.hold(sim));
      card.addEventListener('pointerleave', stage.release);
    }
    card.addEventListener('focus', () => card.matches(':focus-visible') && stage.hold(sim));
    card.addEventListener('blur', stage.release);
    cards.set(sim, card);
    grid.append(card);
  });
  cards.get(sims.find((sim) => sim.wide))?.classList.add('is-on');
  hero.append(text, grid);
  page.append(stage.el, hero);
  main.append(page);

  const footer = el('footer', 'lp-footer');
  const credit = el('a', 'lp-footer__credit', { href: 'https://www.solarsystemscope.com/textures/', target: '_blank', rel: 'noopener noreferrer license' });
  footer.append(bindText(el('span'), 'app.footer'), el('br'), bindText(credit, 'app.footerCredit'));
  main.append(footer);

  document.title = t('app.title');
  return () => {
    stage.dispose();
    page.remove();
    footer.remove();
  };
}

/** Former simulation ids that now live on under another id (keeps published deep links working). */
const ROUTE_ALIASES = Object.freeze({ seasons: 'axial-tilt' });

/** Shown while the code of a simulation arrives and its first frame is prepared: its preview, out of focus. */
function createLoading(sim) {
  const node = el('div', 'lp-loading', { role: 'status' });
  if (sim.preview) node.append(el('img', 'lp-loading__art', { src: sim.preview, alt: '' }));
  const text = el('div', 'lp-loading__text');
  text.append(bindText(el('span'), 'app.loading'), el('span', 'lp-loading__bar', { 'aria-hidden': 'true' }));
  node.append(text);
  return {
    el: node,
    /** Fade to the picture once the simulation has drawn it. */
    async finish() {
      for (let i = 0; i < 2; i++) await new Promise((next) => requestAnimationFrame(next));
      node.classList.add('is-done');
      setTimeout(() => node.remove(), 700);
    },
  };
}

const HINT_KEY = 'lp-hint:'; // + simulation id: its gestures have been explained

/**
 * Put what a simulation has written on its canvas where there is room for it: the hint line into the column at
 * the lower edge, the picture credit to the end of the panel. A phone gets the hint as a message instead, once.
 */
function furnish(page, sim) {
  const cinema = page.querySelector('.lp-cinema');
  if (cinema) shell.back.after(cinema);
  const foot = canvasFoot(page);
  const hint = page.querySelector(':scope > .lp-sim__hint');
  const credit = page.querySelector(':scope > .lp-sim__credit');
  const body = page.querySelector('.lp-panel__body');
  if (hint) foot.append(hint);
  if (hint && isTouch()) hint.hidden = true; // written for a mouse; the message below is for fingers
  if (credit && body) body.append(credit);

  const canvas = page.querySelector('.lp-canvas');
  const toast = createToast(() => foot);
  const known = () => {
    hint?.classList.add('is-known');
    toast.hide();
  };
  canvas?.addEventListener('wheel', known, { once: true, passive: true });
  canvas?.addEventListener('pointermove', (e) => e.buttons && known());
  page.querySelector('.lp-panel')?.addEventListener('pointerdown', toast.hide); // already at work

  let timer = 0;
  if (sim.touchHintKey && (isTouch() || isCompact())) {
    timer = setTimeout(() => {
      // under a sheet that is pulled up there is no room for it: it waits for the next visit
      if (layoutMode() === 'sheet' && page.querySelector('.lp-panel:is(.is-half, .is-full)')) return;
      if (!seen(HINT_KEY + sim.id)) toast.show(sim.touchHintKey, { ms: 7000, long: true });
    }, 900);
  }
  return () => {
    clearTimeout(timer);
    toast.dispose();
  };
}

/** True from the second call with this key on, across visits. */
function seen(key) {
  try {
    if (localStorage.getItem(key)) return true;
    localStorage.setItem(key, '1');
  } catch {
    /* privacy mode: explain it again */
  }
  return false;
}

async function renderSimulation(main, id, isCurrent) {
  if (ROUTE_ALIASES[id]) {
    location.replace(`#/sim/${ROUTE_ALIASES[id]}`);
    return () => {};
  }
  const sim = findSimulation(id);
  if (!sim) return renderError(main, 'errors.notFoundTitle', 'errors.notFoundBody');
  if (!isWebGLAvailable()) return renderError(main, 'errors.webglTitle', 'errors.webglBody');
  if (sim.floatTargets && !canDrawFloats()) return renderError(main, 'errors.floatsTitle', 'errors.floatsBody');

  const page = el('section', 'lp-sim');
  const loading = createLoading(sim);
  page.append(loading.el);
  main.append(page);

  const updateTitle = () => {
    document.title = `${t(sim.titleKey)} · ${t('app.title')}`;
  };
  const unsubTitle = onLanguageChange(updateTitle);
  updateTitle();

  let disposeSim = null;
  let unfurnish = null;
  const dispose = () => {
    unsubTitle();
    unfurnish?.();
    if (typeof disposeSim === 'function') disposeSim();
    page.remove();
  };
  try {
    const mod = await sim.load();
    if (!isCurrent()) return dispose; // the visitor has already gone on to another page
    disposeSim = await mod.default(page, sim);
    if (!isCurrent()) return dispose;
    unfurnish = furnish(page, sim);
    loading.finish();
  } catch (err) {
    console.error(`[living-planet] failed to load simulation "${id}"`, err);
    loading.el.remove();
    if (isCurrent()) {
      const msg = createMessage({ titleKey: 'errors.loadFailedTitle', bodyKey: 'errors.loadFailedBody' });
      page.append(msg.el);
    }
  }
  return dispose;
}

function renderError(main, titleKey, bodyKey) {
  const page = el('section', 'lp-home');
  const home = createButton({ labelKey: 'app.backToOverview', variant: 'primary', onClick: () => (location.hash = '#/') });
  const msg = createMessage({ titleKey, bodyKey, actions: [home] });
  page.append(msg.el);
  main.append(page);
  document.title = `${t(titleKey)} · ${t('app.title')}`;
  return () => page.remove();
}

// ---------- router -------------------------------------------------------------
function parseRoute() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const match = hash.match(/^\/sim\/([\w-]+)\/?$/);
  if (match) return { name: 'sim', id: match[1] };
  return { name: 'home' };
}

const viewportMeta = document.querySelector('meta[name="viewport"]');
const VIEWPORT = viewportMeta.content;

async function route({ main, back, title, titleText }) {
  const count = ++routeCount;
  const isCurrent = () => count === routeCount;
  if (typeof disposeCurrentPage === 'function') disposeCurrentPage();
  disposeCurrentPage = null;
  main.replaceChildren();
  const r = parseRoute();
  const sim = r.name === 'sim' ? findSimulation(r.id) : null;
  back.hidden = r.name === 'home';
  title.hidden = !sim;
  if (sim) {
    bindText(titleText, sim.nameKey);
    bindAttr(title, { title: 'app.switchSim' });
  }
  document.documentElement.classList.toggle('is-home', r.name === 'home');
  document.documentElement.classList.toggle('is-sim', r.name === 'sim');
  // a page that was pinched on the overview would stay zoomed in, with no way back from a canvas that zooms itself
  viewportMeta.content = sim ? `${VIEWPORT}, maximum-scale=1` : VIEWPORT;
  if (r.name === 'sim') window.scrollTo(0, 0);
  const dispose = r.name === 'sim' ? await renderSimulation(main, r.id, isCurrent) : renderHome(main);
  if (!isCurrent()) {
    dispose();
    return;
  }
  disposeCurrentPage = dispose;
  applyTranslations(main);
}

// Safari sends its own pinch events, which touch-action does not stop
document.addEventListener('gesturestart', (e) => {
  if (document.documentElement.classList.contains('is-sim')) e.preventDefault();
});

const shell = renderShell();
// Keep the document title in sync with the language on the home page.
onLanguageChange(() => {
  if (parseRoute().name === 'home') document.title = t('app.title');
});
window.addEventListener('hashchange', () => route(shell));
// A phone takes the graphics context from a page in the background. three.js rebuilds its own objects, but not the
// maps and noise the simulations have drawn on the GPU, so the simulation starts afresh. (The event does not bubble.)
shell.main.addEventListener('webglcontextrestored', () => setTimeout(() => route(shell)), true);
route(shell);
