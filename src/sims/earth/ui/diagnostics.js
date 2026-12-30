/** Opt-in flight log. A bounded copy in this tab survives a browser process restart. */
import { bindAttr, bindText, t } from '../../../lib/i18n.js';
import { createButton, el } from '../../../lib/ui.js';

const KEY = 'lp-earth-diagnostics';
const LABEL = 'sims.earth.diagnostics.';
const LIMIT = 180;

function previousLog() {
  try {
    const data = JSON.parse(sessionStorage.getItem(KEY));
    if (Array.isArray(data)) return data.slice(-LIMIT).filter((line) => typeof line === 'string');
  } catch { /* Storage can be unavailable. */ }
  return null;
}

export function createDiagnostics(container, current, debug) {
  const prior = previousLog();
  const lines = prior ?? [];
  let active = false;
  let timer, feedback, detach;
  const root = el('aside', 'lp-earth-diagnostics', { hidden: true });
  bindAttr(root, { 'aria-label': LABEL + 'title' });
  const button = (key, onClick, iconName) => createButton({ labelKey: LABEL + key, onClick, iconName, compact: !!iconName });
  const toggle = button('title', () => enable(!active));
  toggle.el.setAttribute('aria-pressed', 'false');
  const head = el('div', 'lp-earth-diagnostics__head');
  const rate = el('span', 'lp-earth-diagnostics__fps');
  const body = el('div', 'lp-earth-diagnostics__body');
  const summary = el('div', 'lp-earth-diagnostics__summary');
  const events = el('pre', 'lp-earth-diagnostics__log', { tabindex: 0 });
  bindAttr(events, { 'aria-label': LABEL + 'log' });
  const fold = button('minimize', () => {
    body.hidden = !body.hidden;
    fold.setIcon(body.hidden ? 'expand' : 'contract');
    fold.setLabel(LABEL + (body.hidden ? 'expand' : 'minimize'));
    fold.el.setAttribute('aria-expanded', String(!body.hidden));
    if (!body.hidden) events.scrollTop = events.scrollHeight;
  }, 'contract');
  fold.el.setAttribute('aria-expanded', 'true');
  head.append(bindText(el('strong'), LABEL + 'title'), rate, fold.el, button('stop', () => enable(false), 'close').el);

  const report = () => lines.join('\n') + '\n';
  function download() {
    const url = URL.createObjectURL(new Blob([report()], { type: 'text/plain;charset=utf-8' }));
    const link = el('a', null, { href: url, download: `earth-${new Date().toISOString().replaceAll(':', '-')}.txt` });
    root.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  const copy = button('copy', async () => {
    try {
      await navigator.clipboard.writeText(report());
      copy.setLabel(LABEL + 'copied');
    } catch {
      copy.setLabel(LABEL + 'useExport');
    }
    clearTimeout(feedback);
    feedback = setTimeout(() => copy.setLabel(LABEL + 'copy'), 2500);
  });
  const actions = el('div', 'lp-earth-diagnostics__actions');
  actions.append(button('export', download).el, copy.el, button('clear', () => {
    lines.length = 0;
    events.replaceChildren();
    startLog('Cleared');
  }).el);
  body.append(summary, events, actions);
  root.append(head, body);
  container.append(root);

  function render(line) {
    const follow = events.scrollHeight - events.clientHeight - events.scrollTop < 16;
    const row = el('div', line.includes(' ERROR ') ? 'is-error' : null);
    // Keep the live timeline readable. The exported log includes the full details.
    row.textContent = line.slice(11, 19) + '  ' + line.slice(25).split(' | ')[0];
    events.append(row);
    if (events.childElementCount > LIMIT) events.firstChild.remove();
    if (follow) events.scrollTop = events.scrollHeight;
  }
  function log(message) {
    if (!active) return;
    // Keep diagnostic details local and omit URLs from browser error messages.
    const line = new Date().toISOString() + ' ' + String(message).replace(/https?:\/\/\S+/g, '[URL]').replace(/\s+/g, ' ').slice(0, 480);
    lines.push(line);
    if (lines.length > LIMIT) lines.shift();
    render(line);
    try { sessionStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* Still exportable in memory. */ }
  }
  const error = (source, reason) => log(`ERROR ${source} · ${reason?.message ?? reason}`);
  const onError = (event) => error('Script', event.error ?? event.message);
  const onRejection = (event) => error('Promise', event.reason);
  const visibility = () => log(document.visibilityState);

  // Observe only the current renderer. Preserve Three's normal error handling.
  function attach(session) {
    detach?.();
    detach = null;
    // The terrain count spans the whole visit, including time spent with
    // diagnostics off. Only newly failed requests get a timestamp here.
    failures = session?.engine.terrain.stats.errors ?? 0;
    lastSample = -Infinity;
    if (!session || !active) return;
    const { renderer, quality, areaId } = session.engine;
    const { device, gl } = renderer.backend;
    const limit = gl ? gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) : device?.limits.maxSampledTexturesPerShaderStage;
    const filtering = gl ? '' : ` · float32-filterable ${renderer.hasFeature('float32-filterable')}`;
    log(`${areaId} · ${gl ? 'WebGL2' : 'WebGPU'} · ${quality.id} | ${limit} fragment textures${filtering} · modules ${Object.keys(session.modules).join(', ')}`);
    const gpuError = (event) => error('WebGPU', event.error);
    device?.addEventListener('uncapturederror', gpuError);
    const previous = renderer.debug.onShaderError;
    if (gl) renderer.debug.onShaderError = (context, program, vertex, fragment) => {
      const message = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)].filter(Boolean).join(' ');
      error('Shader', message);
      if (previous) previous(context, program, vertex, fragment);
      else console.error(message);
    };
    detach = () => {
      device?.removeEventListener('uncapturederror', gpuError);
      renderer.debug.onShaderError = previous;
    };
  }

  let lastSample = 0;
  let failures = 0;
  function sample() {
    const session = current();
    if (!session) {
      rate.textContent = '…';
      summary.textContent = t(LABEL + 'loading');
      return;
    }
    const { engine, modules, controls } = session;
    const { stats, terrain, renderer, tick, quality } = engine;
    const { drawn, pending, pressure, errors, lastError } = terrain.stats;
    const { width, height } = renderer.domElement;
    const api = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
    const tier = engine.state.adaptive ? `auto (${quality.id})` : quality.id;
    const mode = `${api} · ${tier} · ${width} × ${height}`;
    const agl = Math.round(tick.agl);
    rate.textContent = Math.round(stats.fps) + ' fps';
    summary.textContent = mode + '\n' + t(LABEL + 'stats', { drawn, pending, agl });
    if (errors > failures) error(`Tiles (${errors})`, lastError);
    failures = errors;
    const now = performance.now();
    if (!controls.flying && now - lastSample < 5000) return;
    lastSample = now;
    const layers = Object.entries(terrain.pools).map(([name, p]) => `${name} ${p.used}/${p.capacity}`).join(', ');
    const mesh = modules.ground?.mesh;
    const ground = `ground ${tick.ground?.toFixed(2)} m · ${mesh?.visible ? mesh.geometry.instanceCount : 0} ground instances · globe ${modules.ground?.globe.ready.value ? 'on' : 'off'}`;
    log(`${agl} m AGL · ${drawn} tiles · ${pending} pending | ${engine.areaId} · ${mode} · ${rate.textContent} · frame ${stats.frame} · ${ground} · ${errors} total tile failures · pressure ${pressure?.toFixed(2)} · ${layers} · ${renderer.info.memory.textures} textures · grass ${modules.grass?.stats.cells.join('/') ?? 'off'}`);
  }
  function startLog(action) {
    log(`${action} · ${new URL(import.meta.url).pathname.split('/').pop()} | ${navigator.userAgent} · ${innerWidth} × ${innerHeight} @${devicePixelRatio} · touch ${navigator.maxTouchPoints}`);
    attach(current());
    sample();
  }
  function enable(on) {
    root.hidden = !on;
    active = on;
    toggle.el.setAttribute('aria-pressed', String(on));
    if (!on) {
      stop();
      try { sessionStorage.removeItem(KEY); } catch { /* Nothing to persist. */ }
      return;
    }
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    document.addEventListener('visibilitychange', visibility);
    startLog('Started');
    events.scrollTop = events.scrollHeight;
    timer = setInterval(sample, 1000);
  }
  function stop() {
    active = false;
    clearInterval(timer);
    clearTimeout(feedback);
    detach?.();
    detach = null;
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    document.removeEventListener('visibilitychange', visibility);
  }
  for (const line of lines) render(line);
  if (debug === '1' || (prior && debug !== '0')) enable(true);
  return { toggle, log, error, attach, dispose() { stop(); root.remove(); } };
}
