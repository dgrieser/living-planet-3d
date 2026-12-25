/**
 * The two small curves of the panel: the tide table of the gauge and the history of the axial tilt.
 * `onStale` is called when a curve comes into view or changes its size and has to be drawn again.
 */
import { bindAttr, bindText } from '../../lib/i18n.js';
import { el } from '../../lib/ui.js';

const INK = '#7cc4ff';
const MUTED = '#a7b4cc';
const LEFT = 46; // px for the scale
const RIGHT = 10;
const PAD = 11;

function createCanvas(labelKey, onStale) {
  const wrap = el('div', 'lp-chart-wrap');
  const canvas = el('canvas', 'lp-chart', { role: 'img' });
  bindAttr(canvas, { 'aria-label': labelKey });
  wrap.append(canvas, bindText(el('span', 'lp-chart__label'), labelKey));
  const ctx = canvas.getContext('2d');
  // nothing is drawn while the curve is folded away or scrolled out of the panel
  const size = { width: 0, height: 0 };
  let onScreen = false;
  let dirty = true;
  const seen = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    size.width = canvas.clientWidth;
    size.height = canvas.clientHeight;
    dirty = true;
    if (onScreen) onStale?.();
  });
  seen.observe(canvas);
  const resized = new ResizeObserver(() => {
    size.width = canvas.clientWidth;
    size.height = canvas.clientHeight;
    dirty = true;
    if (onScreen) onStale?.();
  });
  resized.observe(canvas);

  return {
    el: wrap,
    /** The cleared drawing surface, or null when there is nothing to do. */
    begin(changed) {
      if (changed) dirty = true;
      if (!dirty || !onScreen || !size.width) return null;
      dirty = false;
      const ratio = Math.min(window.devicePixelRatio || 1, 3);
      const w = Math.round(size.width * ratio);
      const h = Math.round(size.height * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, size.width, size.height);
      ctx.font = '10.5px system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      return { ctx, width: size.width, height: size.height };
    },
    dispose() {
      seen.disconnect();
      resized.disconnect();
    },
  };
}

function line(ctx, x0, y0, x1, y1, color, dash = []) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.setLineDash([]);
}

function dot(ctx, x, y) {
  ctx.fillStyle = '#060913';
  ctx.beginPath();
  ctx.arc(x, y, 5, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(x, y, 3.4, 0, 2 * Math.PI);
  ctx.fill();
}

/**
 * A tide table: the water level around "now" in the middle, what has been on the left, what is coming on the right.
 * The equilibrium tide is a closed formula, so the whole curve always belongs to the present settings.
 */
export function createTideChart({ labelKey, hours, formatY, onStale }) {
  const base = createCanvas(labelKey, onStale);
  let last = '';
  return {
    el: base.el,
    dispose: base.dispose,
    /** @param {(t: number) => number} level  metres at t hours from now   @param {number} high  crest, metres */
    draw(level, high, low, key) {
      const surface = base.begin(key !== last);
      if (!surface) return;
      last = key;
      const { ctx, width, height } = surface;
      const span = Math.max(high - low, 0.02);
      const px = (t) => LEFT + (t / hours + 0.5) * (width - LEFT - RIGHT);
      const py = (h) => height - PAD - ((h - low) / span) * (height - 2 * PAD);
      const steps = Math.max(24, Math.round((width - LEFT - RIGHT) / 2));
      const curve = new Path2D();
      const area = new Path2D();
      area.moveTo(px(-hours / 2), height);
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps - 0.5) * hours;
        const x = px(t);
        const y = py(level(t));
        if (i === 0) curve.moveTo(x, y);
        else curve.lineTo(x, y);
        area.lineTo(x, y);
      }
      area.lineTo(px(hours / 2), height);
      const water = ctx.createLinearGradient(0, py(high), 0, height);
      water.addColorStop(0, 'rgba(79, 179, 255, 0.34)');
      water.addColorStop(1, 'rgba(79, 179, 255, 0.04)');
      ctx.fillStyle = water;
      ctx.fill(area);
      line(ctx, LEFT, py(0), width - RIGHT, py(0), 'rgba(207, 224, 255, 0.4)', [3, 3]);

      const now = px(0);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.stroke(curve);
      // what has not happened yet lies under a veil
      ctx.fillStyle = 'rgba(10, 16, 32, 0.5)';
      ctx.fillRect(now, 0, width - now, height);
      line(ctx, now, 2, now, height - 2, 'rgba(232, 238, 248, 0.45)');
      dot(ctx, now, py(level(0)));

      ctx.fillStyle = MUTED;
      ctx.fillText(formatY(high), LEFT - 6, py(high));
      if (py(low) - py(high) > 14) ctx.fillText(formatY(low), LEFT - 6, py(low));
    },
  };
}

/** Samples (x, y) inside a sliding window of `span`, on a fixed scale with one shaded band. */
export function createHistoryChart({ labelKey, span, range: [lo, hi], band, formatY, onStale }) {
  const base = createCanvas(labelKey, onStale);
  const xs = [];
  const ys = [];
  let changed = true;
  return {
    el: base.el,
    dispose: base.dispose,
    push(x, y) {
      if (xs.length && x <= xs[xs.length - 1]) {
        if (x === xs[xs.length - 1]) {
          ys[ys.length - 1] = y;
          changed = true;
          return;
        }
        xs.length = ys.length = 0;
      }
      xs.push(x);
      ys.push(y);
      let drop = 0;
      while (drop < xs.length - 1 && xs[drop + 1] < x - span) drop++;
      if (drop) {
        xs.splice(0, drop);
        ys.splice(0, drop);
      }
      changed = true;
    },
    clear() {
      xs.length = ys.length = 0;
      changed = true;
    },
    draw() {
      const surface = base.begin(changed);
      changed = false;
      if (!surface) return;
      const { ctx, width, height } = surface;
      const end = xs.length ? xs[xs.length - 1] : 0;
      const px = (x) => LEFT + ((x - end) / span + 1) * (width - LEFT - RIGHT);
      const py = (y) => height - PAD - ((y - lo) / (hi - lo)) * (height - 2 * PAD);
      ctx.fillStyle = 'rgba(90, 220, 140, 0.2)';
      ctx.fillRect(LEFT, py(band[1]), width - LEFT - RIGHT, py(band[0]) - py(band[1]));
      line(ctx, LEFT, py(lo), width - RIGHT, py(lo), 'rgba(167, 180, 204, 0.3)');
      ctx.fillStyle = MUTED;
      ctx.fillText(formatY(hi), LEFT - 6, py(hi));
      ctx.fillText(formatY(lo), LEFT - 6, py(lo));
      if (!xs.length) return;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      xs.forEach((x, i) => (i ? ctx.lineTo(px(x), py(ys[i])) : ctx.moveTo(px(x), py(ys[i]))));
      ctx.stroke();
      dot(ctx, px(end), py(ys[ys.length - 1]));
    },
  };
}
