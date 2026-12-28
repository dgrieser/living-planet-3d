/**
 * Shared scene bootstrap for all simulations.
 *
 * const sim = createScene({ container });
 * sim.onFrame((dt, elapsed) => { ... });   // dt in seconds, clamped
 * sim.start();
 * ...
 * sim.dispose();
 *
 * Features: linear HDR pipeline with adaptive resolution, capped devicePixelRatio (≤ 2),
 * OrbitControls with touch, damping and double-tap zoom, resize handling, delta-time loop,
 * auto-pause when the tab is hidden, prefers-reduced-motion support (static frame, render on
 * demand), and an animated view shift that fits the picture into the part of the canvas an
 * overlaying panel leaves free.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createFrameGate, GRAPHICS_IDS, graphicsBudget, sceneScale } from './graphics.js';
import { createViewPrefs } from './prefs.js';
import { createDoubleTapZoom } from './gestures.js';
import { createGovernor, createPipeline, GUIDE_LAYER, LABEL_LAYER } from './pipeline.js';

const MAX_PIXEL_RATIO = 2;
const MAX_DELTA = 0.1; // seconds – avoids huge jumps after a tab was hidden
const VIEW_SHIFT_MS = 420; // how long setViewShift() takes to slide the picture across

export { isWebGLAvailable } from './webgl.js';

export function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * @param {{
 *   container: HTMLElement,
 *   cameraPosition?: [number, number, number],
 *   fov?: number,
 *   near?: number, far?: number,
 *   controls?: Partial<{ minDistance:number, maxDistance:number, enablePan:boolean, autoRotate:boolean, autoRotateSpeed:number, doubleTap:boolean }>,
 *   background?: number,
 *   hdr?: { glare?: number, spread?: number, exposure?: number, vignette?: number, samples?: number },
 * }} opts
 * The picture goes through the linear HDR pipeline (see pipeline.js, `hdr` holds its options): materials write
 * linear light, labels go on LABEL_LAYER, and the resolution of the scene follows what the GPU can do.
 */
export function createScene({
  container,
  cameraPosition = [0, 2, 8],
  fov = 45,
  near = 0.1,
  far = 2000,
  controls: controlOpts = {},
  background = 0x030510,
  hdr = {},
} = {}) {
  const prefs = createViewPrefs('graphics', { quality: 'auto' });
  let quality = [new URLSearchParams(location.search).get('quality'), prefs.values.quality].find((id) => GRAPHICS_IDS.includes(id)) ?? 'auto';
  let budget = graphicsBudget(quality);
  // the scene has its own multisampled buffer, the canvas only receives finished pixels
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'lp-canvas';
  container.append(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);

  const camera = new THREE.PerspectiveCamera(fov, 1, near, far);
  camera.position.set(...cameraPosition);
  camera.layers.enable(GUIDE_LAYER);
  camera.layers.enable(LABEL_LAYER);

  const pipeline = createPipeline({ renderer, scene, camera, ...hdr });
  const governor = createGovernor(renderer, pipeline);
  const pixels = { value: 1 }; // drawn scene pixels per CSS pixel – the unit of every gl_PointSize

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enablePan = controlOpts.enablePan ?? false;
  controls.minDistance = controlOpts.minDistance ?? 2;
  controls.maxDistance = controlOpts.maxDistance ?? 60;
  controls.autoRotate = controlOpts.autoRotate ?? false;
  controls.autoRotateSpeed = controlOpts.autoRotateSpeed ?? 0.4;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  // --- animation loop -------------------------------------------------------
  const timer = new THREE.Timer();
  const frameCallbacks = new Set();
  const renderCallbacks = new Set();
  let elapsed = 0; // seconds of *animated* time (excludes pauses)
  let running = false;
  let rafId = 0;
  let renderRequested = false;
  let reducedMotion = prefersReducedMotion();
  let userPaused = false;
  let inTick = false;
  let interacting = false;
  const frameGate = createFrameGate();
  let inSequence = false; // the frame before was drawn too, so the time between them tells the pace

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onMotionChange = (e) => {
    reducedMotion = e.matches;
    syncLoop();
    requestRender();
  };
  motionQuery.addEventListener('change', onMotionChange);

  /** Animation is active only when running, visible, not user-paused and motion is allowed. */
  const animating = () => running && !document.hidden && !userPaused && !reducedMotion;

  function tick(timestamp) {
    rafId = 0;
    if (!running) return;
    const sample = frameGate(timestamp, budget, interacting);
    if (sample < 0) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    inTick = true;
    timer.update(timestamp);
    const shouldAnimate = animating();
    // A queued frame can predate timer.reset() at startup or resume.
    const dt = shouldAnimate ? THREE.MathUtils.clamp(timer.getDelta(), 0, MAX_DELTA) : 0;
    if (shouldAnimate) {
      elapsed += dt;
      for (const cb of frameCallbacks) cb(dt, elapsed);
    }
    // OrbitControls dispatches "change" from inside update() while damping settles (and when the
    // camera was moved programmatically); that only flags renderRequested while inTick is set.
    const controlsMoved = controls.update(dt || 1 / 60);
    const needsFrame = shouldAnimate || controlsMoved || renderRequested;
    if (needsFrame) {
      renderRequested = false; // before the callbacks: one of them may ask for the next frame
      governor.frame(draw, inSequence ? sample : 0);
    }
    inSequence = needsFrame;
    inTick = false;
    // Keep looping while animating or while damping still settles – exactly one pending frame at a time.
    if (needsFrame && !rafId) rafId = requestAnimationFrame(tick);
  }

  /** One picture. The callbacks belong to it: some of them draw passes of their own, which the governor has to count. */
  function draw() {
    pixels.value = renderer.getPixelRatio() * pipeline.scale;
    for (const cb of renderCallbacks) cb();
    pipeline.render();
  }

  function requestRender() {
    renderRequested = true;
    // During a tick the render (and the follow-up frame) is handled by tick() itself; scheduling a
    // second requestAnimationFrame here would double the number of ticks per frame.
    if (inTick) return;
    if (running && !rafId) rafId = requestAnimationFrame(tick);
  }

  function syncLoop() {
    if (animating()) {
      timer.reset(); // avoid a large delta after a pause
      if (!rafId) rafId = requestAnimationFrame(tick);
    }
  }

  const onVisibility = () => syncLoop();
  document.addEventListener('visibilitychange', onVisibility);
  controls.addEventListener('change', requestRender);
  controls.addEventListener('start', () => {
    interacting = true;
    requestRender();
  });
  controls.addEventListener('end', () => {
    interacting = false;
  });

  const doubleTap = (controlOpts.doubleTap ?? true)
    ? createDoubleTapZoom({ canvas: renderer.domElement, camera, controls, requestRender, reducedMotion: () => reducedMotion })
    : null;

  // --- view shift -----------------------------------------------------------
  // A panel floating over one side of the canvas can be compensated for by sliding and shrinking the
  // picture: the scene keeps its own centre – the orbit target, the controls and picking all stay where
  // they are – while the projection is fitted into the free part. Positive x moves the picture to the
  // left, positive y moves it up, in CSS pixels; `scale` ≤ 1 shrinks it around its centre.
  const shift = { x: 0, y: 0, scale: 1 };
  const shiftFrom = { ...shift };
  const shiftTo = { ...shift };
  let shiftStart = 0;
  let shiftMs = VIEW_SHIFT_MS;
  let shiftOut = false; // ease out only: the picture follows a sheet that is already moving
  let shiftRaf = 0;

  function applyViewShift() {
    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    const { x, y, scale } = shift;
    if (scale > 0.999 && Math.abs(x) < 0.5 && Math.abs(y) < 0.5) camera.clearViewOffset();
    else camera.setViewOffset(width * scale, height * scale, x - (width * (1 - scale)) / 2, y - (height * (1 - scale)) / 2, width, height);
  }

  function stepShift(now) {
    shiftRaf = 0;
    const k = Math.min(1, Math.max(0, (now - shiftStart) / shiftMs));
    const e = shiftOut ? 1 - (1 - k) ** 3.4 : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    for (const key of ['x', 'y', 'scale']) shift[key] = shiftFrom[key] + (shiftTo[key] - shiftFrom[key]) * e;
    applyViewShift();
    requestRender();
    if (k < 1) shiftRaf = requestAnimationFrame(stepShift);
  }

  // --- resize ---------------------------------------------------------------
  function applyBudget(reset = false) {
    const { width, height } = renderer.domElement;
    pipeline.setBudget(budget);
    governor.setCeiling(sceneScale(budget, width, height), reset);
    pixels.value = renderer.getPixelRatio() * pipeline.scale;
  }

  function resize() {
    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    renderer.setSize(width, height, false);
    applyBudget();
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    applyViewShift();
    requestRender();
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  return {
    scene,
    camera,
    renderer,
    controls,
    get quality() { return quality; },
    setQuality(id) {
      if (!GRAPHICS_IDS.includes(id)) return;
      prefs.set('quality', id);
      quality = id;
      budget = graphicsBudget(id);
      applyBudget(true);
      requestRender();
    },
    get reducedMotion() {
      return reducedMotion;
    },
    get paused() {
      return userPaused;
    },
    get elapsed() {
      return elapsed;
    },
    setPaused(v) {
      userPaused = v;
      syncLoop();
      requestRender();
    },
    onFrame(cb) {
      frameCallbacks.add(cb);
      return () => frameCallbacks.delete(cb);
    },
    /**
     * Called right before a frame is drawn – also for frames without animation time, when only the camera
     * moved. The place for everything that follows the camera (labels, markers, near and far planes).
     */
    onRender(cb) {
      renderCallbacks.add(cb);
      return () => renderCallbacks.delete(cb);
    },
    requestRender,
    /** Draw one frame now. */
    render: pipeline.render,
    /** Uniform-shaped: drawn pixels per CSS pixel. Multiply every gl_PointSize with it. */
    pixels,
    /** The HDR pipeline (`uniforms.uExposure`, `uniforms.uGlareAmount`, …). */
    pipeline,
    /** How much the picture is shrunk right now (≤ 1). Text drawn in world units divides by it to stay readable. */
    get viewScale() {
      return shift.scale;
    },
    /**
     * Fit the rendered picture into a part of the canvas without moving the camera or its target.
     * @param {number} px  CSS pixels to move the picture to the left (0 = centred).
     * @param {{ y?: number, scale?: number, animate?: boolean, duration?: number }} [opts]
     *   `y`: CSS pixels to move it up; `scale`: ≤ 1 shrinks it around its centre; `duration` in ms:
     *   follow something that is already moving (a released sheet) with an ease-out of that length.
     */
    setViewShift(px, { y = 0, scale = 1, animate = true, duration = 0 } = {}) {
      const next = {
        x: Number.isFinite(px) ? px : 0,
        y: Number.isFinite(y) ? y : 0,
        scale: THREE.MathUtils.clamp(Number.isFinite(scale) ? scale : 1, 0.2, 1),
      };
      if (next.x === shiftTo.x && next.y === shiftTo.y && next.scale === shiftTo.scale && (animate || !shiftRaf)) return;
      Object.assign(shiftTo, next);
      if (shiftRaf) {
        cancelAnimationFrame(shiftRaf);
        shiftRaf = 0;
      }
      if (!animate || reducedMotion) {
        Object.assign(shift, next);
        applyViewShift();
        requestRender();
        return;
      }
      Object.assign(shiftFrom, shift);
      shiftMs = duration || VIEW_SHIFT_MS;
      shiftOut = duration > 0;
      shiftStart = performance.now();
      shiftRaf = requestAnimationFrame(stepShift);
    },
    start() {
      if (running) return;
      running = true;
      syncLoop();
      requestRender();
    },
    stop() {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    },
    dispose() {
      this.stop();
      if (shiftRaf) cancelAnimationFrame(shiftRaf);
      doubleTap?.dispose();
      motionQuery.removeEventListener('change', onMotionChange);
      document.removeEventListener('visibilitychange', onVisibility);
      resizeObserver.disconnect();
      timer.dispose();
      controls.dispose();
      disposeSceneGraph(scene);
      governor.dispose();
      pipeline.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      renderer.forceContextLoss();
    },
  };
}

const occlusionRay = new THREE.Vector3();
const occlusionToCentre = new THREE.Vector3();
/**
 * How much of a point behind a sphere the camera still sees: 1 in the clear, 0 once the sphere
 * covers it, fading over `softness` of a radius at the limb. Sprites that ignore depth – a glow, a
 * marker, the label riding with it – are drawn over everything, so a body standing between the
 * camera and what they mark has to hide them by hand.
 *
 * @param {THREE.Vector3} cameraPos
 * @param {THREE.Vector3} targetPos    what the sprite marks (the Sun, a star, a point on a globe)
 * @param {THREE.Vector3} sphereCentre the body that may stand in front of it
 * @param {number} radius              that body's radius
 * @param {number} [softness]          width of the fade at the limb, as a fraction of the radius
 * @returns {number} 0 … 1
 */
export function visibilityPastSphere(cameraPos, targetPos, sphereCentre, radius, softness = 0.12) {
  const distance = occlusionRay.copy(targetPos).sub(cameraPos).length();
  if (distance < 1e-6) return 1;
  occlusionRay.divideScalar(distance);
  occlusionToCentre.copy(sphereCentre).sub(cameraPos);
  const along = occlusionToCentre.dot(occlusionRay); // the sphere's centre, projected onto the ray
  if (along <= 0 || along >= distance) return 1; // the sphere is behind the camera, or beyond the target
  const miss = Math.sqrt(Math.max(0, occlusionToCentre.lengthSq() - along * along)); // how far the ray passes from that centre
  return Math.min(1, Math.max(0, (miss - radius) / (radius * softness) + 1));
}

/** Recursively free geometries, materials and textures. */
export function disposeSceneGraph(root) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    const materials = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const m of materials) {
      for (const value of Object.values(m)) {
        if (value && value.isTexture) value.dispose();
      }
      m.dispose();
    }
  });
  root.clear();
}
