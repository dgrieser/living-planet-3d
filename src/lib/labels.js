/**
 * Labels and marker rings for the things in a scene: always the same size on screen, never on top of
 * each other, and gone when a body, the panel or the edge of the picture is in the way.
 *
 *   const labels = createLabels(sim, viewport, { occluders: [{ position: earth.position, radius: 1 }] });
 *   const moon = labels.add({ textKey: 'sims.x.moon', body: { position: moon.position, radius: () => r }, ring: true });
 *   moon.detail = `${formatNumber(km)} km`;   moon.visible = state.showLabels;   moon.dispose();
 *
 * The text is HTML (crisp on every screen, whatever resolution the scene is drawn at), the rings, dots
 * and leader lines are one draw call on LABEL_LAYER, so they sit on their body to a fraction of a
 * pixel. Text snaps to whole screen pixels. Placement follows the map maker's rules: the more important label chooses
 * first among eight places around its anchor, then among eight further out with a leader line, and
 * fades out when all of them are taken. A place once taken is kept as long as it stays free.
 *
 * Per frame there are no layout reads: sizes come from a ResizeObserver, the panel's and the other
 * overlays' rectangles from an IntersectionObserver.
 */
import * as THREE from 'three';
import './labels.css';
import { onLanguageChange, t } from './i18n.js';
import { LABEL_LAYER } from './pipeline.js';
import { visibilityPastSphere } from './scene.js';
import { el } from './ui.js';

const FADE_IN = 0.24; // seconds
const FADE_OUT = 0.16;
const GLIDE = 0.075; // time constant of a label moving to another place
const LONG_WAY = 64; // px – beyond this it fades out and in again instead of gliding across the picture
const LEADER = 26; // px between the body and a label that had to move away
const EDGE = 8; // px kept free along the edge of the free canvas area
const RETURN_AFTER = 1.4; // seconds a better place has to wait before a label goes back to it
const MEASURE_EVERY = 0.2; // seconds between two looks at the panel and the other overlays

// the eight places, as directions from the anchor (y down)
const D = Math.SQRT1_2;
const DIRECTIONS = {
  right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1],
  topRight: [D, -D], bottomRight: [D, D], topLeft: [-D, -D], bottomLeft: [-D, D],
  center: [0, 0],
};
const ORDER = ['right', 'left', 'topRight', 'bottomRight', 'topLeft', 'bottomLeft', 'top', 'bottom'];

const MARK_VERTEX = /* glsl */ `
  uniform vec2 uView;
  attribute vec4 aSpan;   // ring, dot: centre · line: both ends (CSS px)
  attribute vec4 aShape;  // radius, half width, opacity, 0 = ring, 1 = dot, 2 = line
  attribute vec3 aColor;
  varying vec2 vP;
  varying float vLength;
  varying vec4 vShape;
  varying vec3 vColor;
  void main() {
    vShape = aShape;
    vColor = aColor;
    vec2 along = aSpan.zw - aSpan.xy;
    vLength = aShape.w > 1.5 ? length(along) : 0.;
    vec2 x = vLength > 0. ? along / vLength : vec2(1., 0.);
    vec2 extent = vec2(aShape.x + aShape.y + 5.);
    vP = vec2(position.x > 0. ? vLength + extent.x : -extent.x, position.y * extent.y);
    vec2 px = aSpan.xy + x * vP.x + vec2(-x.y, x.x) * vP.y;
    gl_Position = vec4(px / uView * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
  }
`;
const MARK_FRAGMENT = /* glsl */ `
  uniform float uRatio;
  varying vec2 vP;
  varying float vLength;
  varying vec4 vShape;
  varying vec3 vColor;
  void main() {
    float d = length(vec2(vP.x - clamp(vP.x, 0., vLength), vP.y)) - vShape.x;
    if (vShape.w < .5) d = abs(d);
    d -= vShape.y;
    float line = clamp(.5 - d * uRatio, 0., 1.);
    float halo = .42 * exp(-max(d, 0.) * max(d, 0.) * .32) * (1. - line); // keeps it readable on a bright ground
    gl_FragColor = vec4(vColor * line, line + halo) * vShape.z;
  }
`;

const point = new THREE.Vector3();
const origin = new THREE.Vector3();
const eye = new THREE.Vector3();
const tint = new THREE.Color();
const rgb = {};
const viewProjection = new THREE.Matrix4();

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a, b, v) => {
  const k = clamp((v - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};
const valueOf = (v) => (typeof v === 'function' ? v() : v);

/** A live place: a Vector3 in world coordinates, an Object3D, or a function that fills a vector. */
function locate(source, target) {
  if (source.isVector3) return target.copy(source);
  if (source.isObject3D) {
    source.updateWorldMatrix(true, false);
    return target.setFromMatrixPosition(source.matrixWorld);
  }
  return source(target) ?? target;
}

/**
 * @param {{ occluders?: Array<Body>, avoid?: Array<Body> }} opts  bodies ({ position: object, radius: number | (() => number) })
 *   that hide every label behind them, and bodies without a label of their own that no text should cover
 */
export function createLabels(sim, viewport, { occluders: shared = [], avoid = [] } = {}) {
  const { camera, renderer, scene } = sim;
  const canvas = renderer.domElement;
  const root = el('div', 'lp-labels');
  viewport.append(root);

  const entries = [];
  let sorted = [];
  let dirtyOrder = false;
  let visible = true;
  let last = 0;

  // --- rings, dots and leader lines: one instanced quad -------------------------------------------
  let capacity = 0;
  let count = 0;
  let spans, shapes, colors;
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  const material = new THREE.ShaderMaterial({
    uniforms: { uView: { value: new THREE.Vector2(1, 1) }, uRatio: { value: 1 } },
    vertexShader: MARK_VERTEX, fragmentShader: MARK_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const marks = new THREE.Mesh(geometry, material);
  marks.name = 'label marks';
  marks.frustumCulled = false;
  marks.renderOrder = 9; // below the sprites a simulation may have on this layer
  marks.layers.set(LABEL_LAYER);
  marks.raycast = () => {};
  scene.add(marks);

  function reserve(n) {
    if (n <= capacity) return;
    capacity = Math.max(n, 24);
    geometry.dispose();
    const attribute = (size) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * size), size).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aSpan', (spans = attribute(4)));
    geometry.setAttribute('aShape', (shapes = attribute(4)));
    geometry.setAttribute('aColor', (colors = attribute(3)));
  }

  function mark(x0, y0, x1, y1, radius, halfWidth, opacity, kind, color) {
    if (opacity < 0.01) return;
    spans.setXYZW(count, x0, y0, x1, y1);
    shapes.setXYZW(count, radius, halfWidth, opacity, kind);
    colors.setXYZ(count, color[0], color[1], color[2]);
    count++;
  }

  // --- measuring without forcing a layout -----------------------------------------------------------
  const sizes = new ResizeObserver((changes) => {
    for (const { target, borderBoxSize } of changes) {
      const entry = target.lpLabel;
      if (!entry) continue;
      entry.w = borderBoxSize[0].inlineSize;
      entry.h = borderBoxSize[0].blockSize;
    }
    sim.requestRender();
  });

  const area = { l: 0, t: 0, r: 0, b: 0 }; // the part of the canvas no panel or bar covers
  let overlays = []; // smaller things on the canvas: legend, credit line, scale caption …
  let frame = null; // the canvas itself, in page coordinates
  const rects = new Map();
  const observer = new IntersectionObserver((changes) => {
    let changed = false;
    for (const { target, boundingClientRect: r } of changes) {
      const old = rects.get(target);
      if (old && old.left === r.left && old.top === r.top && old.right === r.right && old.bottom === r.bottom) continue;
      rects.set(target, r);
      changed = true;
    }
    if (changed) arrange();
  });
  let sinceMeasure = Infinity;

  /** Ask for the current rectangles; the answer arrives with the browser's own next layout. */
  function measure() {
    observer.disconnect();
    const seen = new Set();
    const look = (node) => {
      seen.add(node);
      observer.observe(node);
    };
    look(viewport);
    const header = document.querySelector('.lp-header');
    if (header) look(header);
    for (const parent of [viewport, viewport.parentElement]) {
      for (const child of parent?.children ?? []) {
        if (child === viewport || child === root || child === canvas || child.classList.contains('lp-tooltip')) continue;
        look(child);
      }
    }
    const toast = viewport.parentElement?.querySelector('.lp-toast.is-visible'); // hangs above the column it belongs to
    if (toast) look(toast);
    let left = false;
    for (const node of rects.keys()) if (!seen.has(node)) left = rects.delete(node);
    if (left) arrange(); // its place is free again
  }

  function arrange() {
    frame = rects.get(viewport);
    if (!frame?.width) return;
    const { width: W, height: H } = frame;
    Object.assign(area, { l: 0, t: 0, r: W, b: H });
    overlays = [];
    for (const [node, r] of rects) {
      if (node === viewport || r.width < 2 || r.height < 2) continue;
      const box = { // the visible part: a bottom sheet reaches far below the canvas
        l: Math.max(0, r.left - frame.left), t: Math.max(0, r.top - frame.top),
        r: Math.min(W, r.right - frame.left), b: Math.min(H, r.bottom - frame.top),
      };
      if (box.r - box.l < 2 || box.b - box.t < 2) continue;
      const wide = box.r - box.l > W * 0.8;
      const tall = box.b - box.t > H * 0.8;
      if (wide && tall) continue; // a message over everything – nothing to dodge
      if (wide && box.b >= H - 24) area.b = Math.min(area.b, box.t);
      else if (wide && box.t <= 24) area.t = Math.max(area.t, box.b);
      else if (tall && box.r >= W - 24) area.r = Math.min(area.r, box.l);
      else if (tall && box.l <= 24) area.l = Math.max(area.l, box.r);
      else overlays.push(box);
    }
    sim.requestRender();
  }

  // --- placement --------------------------------------------------------------------------------------
  const placed = []; // text boxes already put down in this frame
  const discs = []; // bodies and rings the text should not cover

  /** Top left corner of the text for a slot. Slots 0 … n−1 are close by, n … 2n−1 on a leader line. */
  function corner(entry, slot, out) {
    const n = entry.places.length;
    const [dx, dy] = DIRECTIONS[entry.places[slot % n]];
    const reach = entry.clear + (slot >= n ? entry.leaderLength : 0);
    const { w, h, ax, ay } = entry;
    out.x = ax + dx * reach - (dx > 0 ? 0 : dx < 0 ? w : w / 2);
    out.y = ay + dy * reach - (dx !== 0 && dy === 0 ? h / 2 : dy > 0 ? 0 : dy < 0 ? h : h / 2);
    // on a diagonal the text starts beside the line instead of hanging from its corner
    if (dx !== 0 && dy !== 0) out.y += dy > 0 ? -h * 0.32 : h * 0.32;
    return out;
  }

  /** Radius on the screen of a ball at the depth w. */
  function pixels(radius, w, focal) {
    if (!(radius > 0)) return 0;
    const gap = w * w - radius * radius;
    return gap > 0 ? (focal * radius) / Math.sqrt(gap) : 1e5;
  }

  const spot = { x: 0, y: 0 };
  function isFree(entry, slot, margin, heedDiscs) {
    const { x, y } = corner(entry, slot, spot);
    const l = x - margin;
    const r = x + entry.w + margin;
    const top = y - margin;
    const b = y + entry.h + margin;
    if (l < area.l + EDGE || r > area.r - EDGE || top < area.t + EDGE || b > area.b - EDGE) return false;
    for (const o of overlays) if (l < o.r && r > o.l && top < o.b && b > o.t) return false;
    for (const o of placed) if (l < o.r && r > o.l && top < o.b && b > o.t) return false;
    if (heedDiscs) {
      for (const o of discs) {
        if (o.entry === entry) continue;
        const reach = (entry.ax - o.x) ** 2 + (entry.ay - o.y) ** 2;
        if (reach < o.r * o.r) continue; // it stands on that body itself
        const ex = clamp(o.x, l, r) - o.x;
        const ey = clamp(o.y, top, b) - o.y;
        if (ex * ex + ey * ey < o.r * o.r) return false;
      }
    }
    return true;
  }

  function findSlot(entry, margin, limit = Infinity) {
    const n = entry.places.length;
    const first = entry.leader ? n : 0;
    const end = Math.min(limit, entry.places[0] === 'center' ? n : 2 * n);
    for (let slot = first; slot < end; slot++) if (isFree(entry, slot, margin, true)) return slot;
    if (limit < Infinity) return -1;
    for (let slot = first; slot < end; slot++) if (isFree(entry, slot, margin, false)) return slot;
    return -1;
  }

  /** Decides where the text goes; false when there is no room for it. */
  function place(entry, now) {
    const shown = entry.alpha > 0.02 && entry.slot >= 0;
    if (shown && entry.leaving) return true; // on its way out: it comes back in the better place
    let next = entry.slot;
    if (shown && isFree(entry, entry.slot, -2, true)) {
      if (now - entry.since > RETURN_AFTER) {
        const better = findSlot(entry, 6, entry.slot);
        if (better >= 0) next = better;
        entry.since = now;
      }
    } else {
      next = findSlot(entry, shown ? 2 : 6);
      if (next < 0 && shown && isFree(entry, entry.slot, -2, false)) next = entry.slot;
    }
    if (next < 0) return false;
    if (next !== entry.slot) {
      const { x, y } = corner(entry, next, spot);
      const jumpX = entry.x - x;
      const jumpY = entry.y - y;
      if (shown && Math.hypot(jumpX, jumpY) > LONG_WAY && !sim.reducedMotion) {
        entry.leaving = true; // fades out here, comes back there
        return true;
      }
      entry.restX = shown ? jumpX : 0;
      entry.restY = shown ? jumpY : 0;
      entry.slot = next;
      entry.since = now;
      const side = DIRECTIONS[entry.places[next % entry.places.length]][0];
      entry.node.dataset.side = side > 0 ? 'right' : side < 0 ? 'left' : 'middle';
    }
    entry.leaving = false;
    return true;
  }

  // --- one frame ----------------------------------------------------------------------------------------
  function update() {
    const on = visible && camera.layers.isEnabled(LABEL_LAYER);
    if (root.classList.contains('is-off') === on) root.classList.toggle('is-off', !on);
    marks.visible = on;
    if (!on) return;
    const now = performance.now() / 1000;
    const dt = clamp(now - last, 0, 0.1);
    last = now;
    sinceMeasure += dt;
    if (sinceMeasure > MEASURE_EVERY) {
      sinceMeasure = 0;
      measure();
    }
    if (!frame) return;
    if (dirtyOrder) {
      dirtyOrder = false;
      sorted = entries.slice().sort((a, b) => b.priority - a.priority || a.index - b.index);
    }

    camera.updateMatrixWorld();
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const m = viewProjection.elements;
    eye.setFromMatrixPosition(camera.matrixWorld);
    const W = frame.width;
    const H = frame.height;
    const focal = camera.projectionMatrix.elements[5] * H * 0.5;
    const snap = window.devicePixelRatio || 1;
    const cell = (v) => Math.floor(v * snap + 0.501) / snap; // a tie must not flip with the last bits of the projection
    placed.length = discs.length = count = 0;
    reserve(entries.length * 3);

    // 1. where everything is, and how much of it can be seen
    for (const entry of sorted) {
      if (!entry.visible && entry.alpha <= 0 && entry.ringAlpha <= 0) continue;
      const p = locate(entry.position, point);
      const w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
      const behind = w <= 0;
      const k = 1 / (Math.abs(w) || 1e-9);
      entry.ax = ((m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]) * k * 0.5 + 0.5) * W;
      entry.ay = (0.5 - (m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]) * k * 0.5) * H;
      entry.bodyPx = entry.body && !behind ? pixels(valueOf(entry.body.radius), w, focal) : 0;
      entry.inside = !behind && entry.ax > area.l && entry.ax < area.r && entry.ay > area.t && entry.ay < area.b;
      if (behind) { // point the way to it from the edge of the picture
        const far = 1e4 / (Math.hypot(entry.ax - W / 2, entry.ay - H / 2) || 1);
        entry.ax = W / 2 + (entry.ax - W / 2) * far;
        entry.ay = H / 2 + (entry.ay - H / 2) * far;
      }

      let clear = behind ? 0 : 1;
      for (const o of entry.occluders ?? shared) {
        if (clear <= 0) break;
        if (o === entry.body || o.position === entry.position) continue;
        clear = Math.min(clear, visibilityPastSphere(eye, p, locate(o.position, origin), valueOf(o.radius)));
      }
      entry.clearSight = clear;

      const { ring } = entry;
      entry.ringWish = ring ? 1 - smooth(ring.minPixels, ring.minPixels * 1.7, entry.bodyPx * 2) : 0;
      entry.ringPx = ring ? Math.max(ring.size / 2, entry.bodyPx + 4) : 0;
      entry.clear = Math.max(entry.bodyPx, entry.ringWish > 0.05 ? entry.ringPx : 0) + entry.gap;
      if (entry.visible && entry.inside && clear > 0 && entry.bodyPx < 1e4) {
        const r = Math.max(entry.bodyPx, entry.ringWish > 0.05 ? entry.ringPx : 0);
        if (r > 2) discs.push({ entry, x: entry.ax, y: entry.ay, r: r + 2 });
      }
    }

    for (const body of avoid) {
      const p = locate(body.position, point);
      const w = m[3] * p.x + m[7] * p.y + m[11] * p.z + m[15];
      if (w <= 0) continue;
      const x = ((m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12]) / w * 0.5 + 0.5) * W;
      const y = (0.5 - (m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13]) / w * 0.5) * H;
      discs.push({ entry: null, x, y, r: pixels(valueOf(body.radius), w, focal) });
    }

    // 2. the text, the most important first
    let busy = false;
    for (const entry of sorted) {
      if (!entry.visible && entry.alpha <= 0 && entry.ringAlpha <= 0) continue;
      const wanted = entry.visible && entry.clearSight > 0;
      let pinned = false;
      let room = false;
      if (wanted && entry.w > 0) {
        if (entry.inside) room = place(entry, now);
        else if (entry.edge === 'clamp') {
          room = pinned = true;
          entry.leaving = false; // wherever it was going, it waits at the edge now
        }
      }
      const goal = room && !entry.leaving ? 1 : 0;
      if (sim.reducedMotion) entry.alpha = goal;
      else entry.alpha = clamp(goal, entry.alpha - dt / FADE_OUT, entry.alpha + dt / FADE_IN);
      if (entry.leaving && entry.alpha <= 0) entry.slot = -1;
      const ringGoal = entry.visible && entry.inside ? 1 : 0;
      entry.ringAlpha = sim.reducedMotion ? ringGoal : clamp(ringGoal, entry.ringAlpha - dt / FADE_OUT, entry.ringAlpha + dt / FADE_IN);

      let away = false;
      if (pinned) {
        entry.x = clamp(entry.ax - entry.w / 2, area.l + EDGE, area.r - EDGE - entry.w);
        entry.y = clamp(entry.ay - entry.h / 2, area.t + EDGE, area.b - EDGE - entry.h);
        entry.slot = -1;
      } else if (entry.slot >= 0) {
        const fade = Math.exp(-dt / GLIDE);
        entry.restX = Math.abs(entry.restX) < 0.3 ? 0 : entry.restX * fade;
        entry.restY = Math.abs(entry.restY) < 0.3 ? 0 : entry.restY * fade;
        const { x, y } = corner(entry, entry.slot, spot);
        entry.x = x + entry.restX;
        entry.y = y + entry.restY;
        away = entry.slot >= entry.places.length;
      }
      const alpha = entry.alpha * entry.clearSight * entry.opacity * (pinned ? 0.75 : 1);
      if (goal > 0 || entry.alpha > 0.4) placed.push({ l: entry.x - 3, t: entry.y - 1, r: entry.x + entry.w + 3, b: entry.y + entry.h + 1 });
      if (entry.alpha !== goal || entry.restX || entry.restY || entry.ringAlpha !== ringGoal) busy = true;
      write(entry, alpha, cell(entry.x), cell(entry.y));

      // 3. its ring, dot and leader line
      const seen = entry.ringAlpha * entry.clearSight * entry.opacity;
      const { ax, ay, tone } = entry;
      const ring = seen * entry.ringWish;
      mark(ax, ay, ax, ay, entry.ringPx, entry.lineWidth / 2, ring * 0.9, 0, tone);
      if (entry.ring?.dot !== false) mark(ax, ay, ax, ay, 0.4, 0.7, ring * (1 - smooth(0.6, 1.4, entry.bodyPx)), 1, tone);
      if (entry.dot) mark(ax, ay, ax, ay, 0.8, 1, seen, 1, tone);
      if ((away || pinned) && alpha > 0.01) {
        const ex = clamp(ax, entry.x - 4, entry.x + entry.w + 4);
        const ey = clamp(ay, entry.y, entry.y + entry.h);
        const length = Math.hypot(ax - ex, ay - ey);
        const stop = pinned ? Math.max(0, length - EDGE) : Math.max(entry.bodyPx, ring > 0.05 ? entry.ringPx : 0);
        if (length > stop + 2) {
          const k = 1 - stop / length;
          mark(ex, ey, ex + (ax - ex) * k, ey + (ay - ey) * k, 0, 0.5, alpha * 0.6, 2, tone);
          if (!pinned && stop < 2) mark(ax, ay, ax, ay, 0.8, 1, alpha, 1, tone);
        }
      }
      if (entry.spot) {
        const usable = seen > 0.3 && entry.bodyPx < 22;
        entry.spot.classList.toggle('is-shown', usable);
        if (usable) entry.spot.style.transform = `translate3d(${ax.toFixed(1)}px,${ay.toFixed(1)}px,0)`;
      }
    }

    geometry.instanceCount = count;
    marks.visible = count > 0;
    if (count) {
      for (const attribute of [spans, shapes, colors]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
      material.uniforms.uView.value.set(W, H);
      material.uniforms.uRatio.value = renderer.getPixelRatio();
    }
    // still fading while the simulation stands still: ask for the next frame once this one is through
    if (busy) queueMicrotask(sim.requestRender);
  }

  /** Touches the DOM only for what changed since the last frame. */
  function write(entry, alpha, x, y) {
    const level = Math.round(alpha * 50) / 50;
    const { node } = entry;
    if (level !== entry.level) {
      if ((level > 0) !== (entry.level > 0)) node.classList.toggle('is-shown', level > 0);
      entry.level = level;
      node.style.opacity = level;
    }
    if (level > 0 && (x !== entry.shownX || y !== entry.shownY)) {
      entry.shownX = x;
      entry.shownY = y;
      node.style.transform = `translate3d(${x}px,${y}px,0)`;
    }
  }

  // --- clicks that do not get in the way of turning the scene ---------------------------------------------
  let press = null; // the pointer that rests on a label and may become a click
  const pointers = new Set(); // everything that is down anywhere on the page

  /** The press belongs to the canvas after all (orbit, pinch, drag). */
  function handOver() {
    const { event } = press;
    press = null;
    canvas.dispatchEvent(new PointerEvent('pointerdown', event));
  }
  function onPointerDown(e) {
    if (press && !pointers.has(press.id)) press = null; // was lifted somewhere else
    if (press && press.id !== e.pointerId) handOver(); // a second finger: this is a pinch, wherever the two landed
    pointers.add(e.pointerId);
  }
  function onPointerEnd(e) {
    pointers.delete(e.pointerId);
    if (e.type === 'pointercancel' && press?.id === e.pointerId) press = null;
  }
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointerup', onPointerEnd, true);
  window.addEventListener('pointercancel', onPointerEnd, true);

  /** A press on a label is a click; as soon as it moves or gets company it is passed on to the canvas. */
  function makeClickable(node, entry) {
    node.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      press = { id: e.pointerId, node, x: e.clientX, y: e.clientY, event: e };
      if (pointers.size > 1) handOver();
    });
    node.addEventListener('pointermove', (e) => {
      if (!press || e.pointerId !== press.id || Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
      handOver();
      canvas.dispatchEvent(new PointerEvent('pointermove', e));
    });
    node.addEventListener('click', (e) => {
      // a mouse that dragged the scene still ends in a click on the label it started on
      const tapped = press?.node === node || e.detail === 0; // detail 0: the keyboard
      press = null;
      if (tapped) entry.onClick(e);
    });
    node.addEventListener('wheel', (e) => {
      e.preventDefault();
      canvas.dispatchEvent(new WheelEvent('wheel', e));
    }, { passive: false });
  }

  // --- interface ------------------------------------------------------------------------------------------
  const resolve = (source, key, params) => (key ? t(key, valueOf(params)) : (valueOf(source) ?? ''));

  /**
   * @param {{
   *   text?: string | (() => string), textKey?: string, params?: object | (() => object),
   *   detail?: string | (() => string), detailKey?: string,
   *   position?: THREE.Vector3 | THREE.Object3D | ((target: THREE.Vector3) => THREE.Vector3),
   *   body?: { position: object, radius: number | (() => number) },
   *   ring?: boolean | { size?: number, minPixels?: number, width?: number, dot?: boolean }, minPixels?: number,
   *   dot?: boolean, leader?: boolean | number, anchor?: string | string[], gap?: number,
   *   color?: number | string, priority?: number, strong?: boolean, muted?: boolean,
   *   occluders?: Array<{ position: object, radius: number | (() => number) }>,
   *   edge?: 'hide' | 'clamp', opacity?: number, visible?: boolean, onClick?: (e: Event) => void,
   * }} opts  explained in the module's documentation
   */
  function add({
    text, textKey, params, detail, detailKey, body, position = body?.position, ring = false, minPixels = 10,
    dot = false, leader = false, anchor, gap, color = 0xe8eef8, priority = 0, strong = priority >= 2, muted = false,
    occluders, edge = 'hide', opacity = 1, visible: shown = true, onClick,
  }) {
    const free = !body && !ring && !dot && !leader; // text that names a region stands on its place
    const wishes = [anchor ?? (free ? 'center' : 'right')].flat();
    const places = [...wishes, ...ORDER.filter((name) => !wishes.includes(name))];
    const node = el(onClick ? 'button' : 'div', `lp-label${strong ? ' is-strong' : muted ? ' is-muted' : ''}`,
      onClick ? { type: 'button', tabindex: '0' } : { 'aria-hidden': 'true' });
    const textNode = el('span', 'lp-label__text');
    const detailNode = el('span', 'lp-label__detail');
    node.append(textNode, detailNode);

    const entry = {
      index: entries.length ? entries[entries.length - 1].index + 1 : 0,
      node, position, body, occluders, places, priority, edge, opacity, visible: shown, dot, onClick,
      ring: ring ? { size: 20, minPixels, ...(typeof ring === 'object' ? ring : null) } : null,
      lineWidth: ring?.width ?? 1.25,
      leader: !!leader, leaderLength: typeof leader === 'number' ? leader : LEADER,
      gap: gap ?? (free ? 4 : 7),
      tone: [1, 1, 1], spot: null, level: 0, alpha: 0, ringAlpha: 0, slot: -1, since: 0, leaving: false,
      x: 0, y: 0, shownX: NaN, shownY: NaN, restX: 0, restY: 0, w: 0, h: 0,
      ax: 0, ay: 0, bodyPx: 0, ringPx: 0, ringWish: 0, clear: 0, clearSight: 1, inside: false,
    };
    node.lpLabel = entry;

    let currentText = null;
    let currentDetail = null;
    function renderText() {
      const nextText = String(resolve(text, textKey, params));
      const nextDetail = String(resolve(detail, detailKey, params));
      if (nextText !== currentText) textNode.textContent = currentText = nextText;
      if (nextDetail !== currentDetail) detailNode.textContent = currentDetail = nextDetail;
    }
    function setColor(value) {
      tint.set(value).getRGB(rgb, THREE.SRGBColorSpace); // the marks are drawn after the film curve, in screen colours
      entry.tone = [rgb.r, rgb.g, rgb.b];
      node.style.color = `#${tint.getHexString()}`;
      sim.requestRender();
    }
    entry.renderText = renderText;
    renderText();
    setColor(color);
    if (onClick) {
      makeClickable(node, entry);
      if (body || ring) {
        entry.spot = el('div', 'lp-label-spot', { 'aria-hidden': 'true' });
        makeClickable(entry.spot, entry);
        root.append(entry.spot);
      }
    }
    root.append(node);
    sizes.observe(node, { box: 'border-box' });
    entries.push(entry);
    dirtyOrder = true;
    sim.requestRender();

    const change = (key, value) => {
      if (entry[key] === value) return;
      entry[key] = value;
      sim.requestRender();
    };
    return {
      el: node,
      get text() {
        return currentText;
      },
      set text(value) {
        text = value;
        textKey = undefined;
        renderText();
      },
      get detail() {
        return currentDetail;
      },
      set detail(value) {
        detail = value;
        detailKey = undefined;
        renderText();
      },
      /** Another i18n key, with parameters. */
      setText(key, nextParams = params) {
        textKey = key;
        params = nextParams;
        renderText();
      },
      /** Ask the text functions and parameters again. */
      refresh: renderText,
      get visible() {
        return entry.visible;
      },
      set visible(value) {
        change('visible', !!value);
      },
      get opacity() {
        return entry.opacity;
      },
      set opacity(value) {
        change('opacity', clamp(value, 0, 1));
      },
      set color(value) {
        setColor(value);
      },
      get priority() {
        return entry.priority;
      },
      set priority(value) {
        dirtyOrder ||= entry.priority !== value;
        change('priority', value);
      },
      /** What is on screen right now: 0 … 1 for the text, radius of the body and place of the anchor in CSS px. */
      get shown() {
        return { alpha: entry.level, bodyPx: entry.bodyPx, x: entry.ax, y: entry.ay };
      },
      dispose() {
        const at = entries.indexOf(entry);
        if (at < 0) return;
        entries.splice(at, 1);
        dirtyOrder = true;
        sizes.unobserve(node);
        node.remove();
        entry.spot?.remove();
        sim.requestRender();
      },
    };
  }

  const offRender = sim.onRender(update);
  const offLanguage = onLanguageChange(() => entries.forEach((entry) => entry.renderText()));
  reserve(24);

  return {
    el: root,
    add,
    /** All of them at once – for a "show labels" switch. */
    get visible() {
      return visible;
    },
    set visible(value) {
      if (visible === !!value) return; // set before every frame by some: must not ask for the next one
      visible = !!value;
      sim.requestRender();
    },
    dispose() {
      offRender();
      offLanguage();
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointerup', onPointerEnd, true);
      window.removeEventListener('pointercancel', onPointerEnd, true);
      sizes.disconnect();
      observer.disconnect();
      scene.remove(marks);
      geometry.dispose();
      material.dispose();
      root.remove();
      entries.length = 0;
    },
  };
}
