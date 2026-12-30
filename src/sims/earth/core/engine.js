/**
 * The engine of the Living Earth: renderer, frame, camera, light, the modules and the picture.
 *
 * Everything is drawn in the frame of one hero area (core/frame.js) minus a floating anchor near the camera, so that
 * single precision is enough from orbit down to a blade of grass. `view` holds the camera in the area frame in double
 * precision; objects of the area hang below `world` (which carries −anchor), one group per 1024 m chunk.
 *
 * A module is `create(ctx) → { update?(tick), dispose?() }`; `tick` is
 * { dt, time, date, eye, anchor, camera, height, agl, moved }.
 */
import * as THREE from 'three/webgpu';
import { createEnv } from './env.js';
import { createFrame } from './frame.js';
import { createResolutionControl, tierOf } from './quality.js';
import { createAtmosphere } from '../sky/atmosphere.js';
import { createEnclosure } from '../sky/enclosure.js';
import { createEnvironment } from '../sky/environment.js';
import { createSunLight } from '../sky/shadows.js';
import { createLight } from '../sky/light.js';
import { createPost } from '../post/post.js';
import { createTerrain } from '../world/terrain.js';
import { createSources, AREAS } from '../data/sources.js';
import { createMaterials } from './materials.js';
import { createLamps } from '../sky/lamps.js';
import { createSurfaces } from '../world/surfaces.js';

const ANCHOR = 1024;

// A failed GPU allocation can leave an attribute only partly registered
// with Three. Its disposal must not strand the other resources or the retry.
export function disposeResources(resources, onDiagnostic) {
  for (const resource of resources) {
    try {
      resource?.dispose?.();
    } catch (error) {
      onDiagnostic?.('Dispose', error);
      console.warn('[living-earth] disposal:', error);
    }
  }
}

export async function createEngine({ container, area: areaId = 'luebbecke', quality: tier = 'auto', forceWebGL = false, sources, onError, onDiagnostic }) {
  const quality = tierOf(tier);
  const renderer = new THREE.WebGPURenderer({ antialias: false, alpha: false, forceWebGL, reversedDepthBuffer: true, powerPreference: 'high-performance', requiredLimits: undefined });
  await renderer.init();
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the last pass encodes the picture itself
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x000000, 0);
  container.append(renderer.domElement);
  renderer.domElement.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';

  const area = AREAS[areaId];
  const env = createEnv();
  const frame = createFrame(area.origin.lat, area.origin.lon);
  const scene = new THREE.Scene();
  const world = new THREE.Group();
  world.name = 'area';
  world.matrixAutoUpdate = false;
  scene.add(world);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1e8);

  const center = new THREE.Vector3(...frame.fromEcef(0, 0, 0));
  const axis = new THREE.Vector3(...frame.rotateEcef(0, 0, 1));
  const view = {
    position: new THREE.Vector3(0, 400, 600), quaternion: new THREE.Quaternion(), fov: 50, center, axis,
  };
  const state = {
    areaId, hero: true, /** load as fast as possible, for captures and cuts */ fast: false, date: new Date(), ev: 0,
    adaptive: tier === 'auto', renderScale: 1, /** speed of waves, wind and drifting clouds (0 holds them still) */ timeScale: 1, paused: false,
    /** CSS pixels the picture is moved to the left and up, out from under the panel */ viewShift: { x: 0, y: 0 },
  };
  const ctx = { renderer, scene, world, camera, env, frame, quality, state, view, area, areaId, container };
  ctx.atmosphere = createAtmosphere(ctx);
  ctx.light = createLight(ctx);
  const sun = createSunLight(ctx);
  scene.add(sun.light, sun.light.target);
  ctx.shadow = sun.shadow;
  ctx.enclosure = sun.shadow.enclosure = createEnclosure(ctx);
  ctx.environment = createEnvironment(ctx);
  [ctx.sources, ctx.materials] = await Promise.all([sources ?? createSources(areaId), createMaterials(ctx)]);
  ctx.surfaces = createSurfaces(ctx);
  ctx.lamps = createLamps(ctx);
  ctx.terrain = createTerrain(ctx, ctx.sources);
  ctx.post = createPost(ctx);

  const modules = [];
  /** A module that fails rests for a while: the world without it is better than none. */
  const resting = new Map();
  function attempt(mod, method, tick) {
    if (!mod[method]) return;
    const rest = resting.get(mod);
    if (rest && rest.until > frames) return;
    try {
      mod[method](tick);
    } catch (error) {
      const times = (rest?.times ?? 0) + 1;
      resting.set(mod, { times, until: frames + 60 * 4 ** Math.min(times, 6) });
      if (times < 4) {
        const name = Object.keys(ctx.modules).find((key) => ctx.modules[key] === mod);
        onDiagnostic?.(name ?? method, error);
        console.error(error);
      }
    }
  }
  const anchor = new THREE.Vector3(0, 0, 0);
  const tick = { dt: 0, time: 0, date: state.date, eye: view.position, anchor, camera, height: 0, agl: 0, moved: false, cut: true };
  const previousEye = new THREE.Vector3();
  const previousRotation = new THREE.Quaternion();
  const previousProjection = new THREE.Matrix4();
  let previousAgl;
  let cut = true;
  let elapsed = 0;
  let frames = 0;
  let last = 0;
  let size = { width: 0, height: 0 };
  const up = new THREE.Vector3();
  const forward = new THREE.Vector3();
  const motion = new THREE.Vector3();
  tick.lead = new THREE.Vector3();
  const stats = { cpu: 0, frame: 0, fps: 0 };
  let failures = 0;

  const resolution = createResolutionControl(quality.id === 'eco');
  function resize(adaptiveScale) {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const scale = Math.min(1, Math.sqrt(ctx.quality.maxPixels / (w * h * dpr * dpr))) * ctx.quality.renderScale;
    const pixelRatio = dpr * scale * state.renderScale * adaptiveScale;
    const pw = Math.max(2, Math.floor(w * pixelRatio));
    const ph = Math.max(2, Math.floor(h * pixelRatio));
    if (size.width !== pw || size.height !== ph) {
      size = { width: pw, height: ph };
      renderer.setPixelRatio(1);
      renderer.setSize(pw, ph, false);
      ctx.post.setSize(pw, ph);
    }
    camera.aspect = w / h;
  }

  /** Height of a point above the ellipsoid (m); cheap and exact enough everywhere. */
  function heightOf(p) {
    const e = frame.toLonLat(p.x, p.y, p.z);
    tick.lon = e.lon;
    tick.lat = e.lat;
    return e.h;
  }

  /** Share of woodland around the eye when it is below the crowns, 0 … 1. */
  let wooded = 0;
  function lookForTrees(eye, agl) {
    if (frames % 8 && !cut) return;
    wooded = 0;
    if (agl > 14) return;
    for (let k = 0; k < 9; k++) {
      const r = k ? 14 : 0;
      const cls = ctx.terrain.coverAt(eye.x + Math.cos(k * 0.785) * r, eye.z + Math.sin(k * 0.785) * r);
      if (cls === 31) wooded += 1 / 9;
      else if (cls === 30 || cls === 32) wooded += (0.3 + 0.7 * env.leaves.value) / 9;
    }
    wooded *= 1 - THREE.MathUtils.smoothstep(agl, 7, 14);
  }

  function step(now, forcedDt) {
    const start = performance.now();
    const dt = forcedDt ?? Math.min(0.1, last ? (now - last) / 1000 : 0.016);
    if (last && forcedDt === undefined) stats.fps += (1000 / Math.max(1, now - last) - stats.fps) * 0.05;
    const sample = cut || state.fast || frames < 120 || forcedDt !== undefined ? 0 : now - last;
    const adaptiveScale = resolution(sample, state.adaptive && !state.fast && forcedDt === undefined);
    last = now;
    elapsed += dt * state.timeScale;
    frames++;
    resize(adaptiveScale);
    tick.dt = dt;
    tick.time = elapsed;
    tick.date = state.date;
    tick.cut = cut;
    // before the camera is read: controls, clock, weather
    for (const m of modules) attempt(m, 'before', tick);

    const eye = view.position;
    const height = heightOf(eye);
    const groundHeight = ctx.terrain.heightAtLonLat(tick.lon, tick.lat);
    tick.height = height;
    if (height < 2e6) ctx.materials.approach();
    tick.agl = height - groundHeight;
    tick.ground = groundHeight;
    const far = Math.max(Math.abs(eye.x), Math.abs(eye.z));
    state.hero = far < 40000 && height < 30000;

    const ax = Math.round(eye.x / ANCHOR) * ANCHOR;
    const ay = height < 20000 ? 0 : Math.round(eye.y / ANCHOR) * ANCHOR;
    const az = Math.round(eye.z / ANCHOR) * ANCHOR;
    if (ax !== anchor.x || ay !== anchor.y || az !== anchor.z || frames === 1) {
      anchor.set(ax, ay, az);
      world.position.copy(anchor).negate();
      world.updateMatrix();
      world.matrixWorldNeedsUpdate = true;
    }
    camera.position.copy(eye).sub(anchor);
    camera.quaternion.copy(view.quaternion);
    camera.fov = view.fov;
    camera.near = THREE.MathUtils.clamp(tick.agl * 0.02, 0.08, 2000);
    camera.far = Math.max(60000, height * 6 + 2e7);
    const perPixel = size.width / Math.max(1, container.clientWidth);
    const [shiftX, shiftY] = [state.viewShift.x * perPixel, state.viewShift.y * perPixel];
    const setOffset = (x, y) => (x || y ? camera.setViewOffset(size.width, size.height, x, y, size.width, size.height) : camera.clearViewOffset());
    setOffset(shiftX, shiftY);
    camera.updateMatrixWorld(true);

    // Visibility changes with the unjittered view or newly loaded ground under the camera.
    tick.moved = cut || previousAgl !== tick.agl || !previousEye.equals(eye)
      || !previousRotation.equals(camera.quaternion) || !previousProjection.equals(camera.projectionMatrix);
    // Predict about a second of travel. Cuts and teleports have no velocity.
    motion.subVectors(eye, previousEye);
    if (cut || dt <= 0 || motion.lengthSq() > 250 ** 2) tick.lead.setScalar(0);
    else tick.lead.lerp(motion.divideScalar(dt).clampLength(0, 220), 1 - Math.exp(-dt * 6));
    previousEye.copy(eye);
    previousRotation.copy(camera.quaternion);
    previousProjection.copy(camera.projectionMatrix);
    previousAgl = tick.agl;

    // shared uniforms
    env.anchor.value.copy(anchor);
    const m = (v) => ((v % 8192) + 8192) % 8192;
    env.anchorXZ.value.set(m(anchor.x), m(anchor.z));
    env.earthCenter.value.copy(center).sub(anchor);
    env.earthAxis.value.copy(axis);
    env.cameraAgl.value = tick.agl;
    env.cameraHeight.value = height;
    env.time.value = elapsed % 4096;
    env.frame.value = frames % 64;
    const wo = env.windOffset.value;
    wo.set(m(wo.x + env.wind.value.x * dt * state.timeScale), m(wo.y + env.wind.value.y * dt * state.timeScale));

    const spaceBlend = THREE.MathUtils.smoothstep(height, 60000, 400000);
    lookForTrees(eye, tick.agl);
    tick.light = ctx.light.update({ date: state.date, eye, height: Math.max(0, groundHeight), spaceBlend, wooded, dt: cut ? 10 : dt, ev: state.ev });
    // real skies are never as clean as the model: haze and thin cloud fill the shadows
    scene.environmentIntensity = (1 + 0.12 * env.night.value) * tick.light.fill;
    const light = sun.light;
    light.color.copy(env.lightColor.value);
    light.intensity = 1;
    light.position.copy(env.lightDir.value).multiplyScalar(1000);
    light.target.position.set(0, 0, 0);
    light.castShadow = height < 40000;
    sun.shadow.distance = THREE.MathUtils.clamp(tick.agl * 7, 420, 14000);
    sun.shadow.nearSplit = THREE.MathUtils.clamp(tick.agl * 0.9, 18, 1500);
    sun.shadow.agl = tick.agl;
    if (light.castShadow) sun.shadow.fit(camera, anchor, cut);

    up.copy(eye).sub(center);
    ctx.atmosphere.update({ cameraFromCenter: up, height, groundRadius: up.length() - height });
    ctx.environment.look({ x: eye.x, z: eye.z, agl: tick.agl, date: state.date, dt: cut ? 10 : dt });
    ctx.environment.update(cut);

    const focal = size.height / 2 / Math.tan((camera.fov * Math.PI) / 360);
    ctx.surfaces.update(tick);
    ctx.lamps.update(tick);
    ctx.terrain.update({ eye, anchor, camera, focal, center, lead: tick.lead, moved: tick.moved, shadowDistance: sun.shadow.distance * 1.6, dt });
    for (const mod of modules) attempt(mod, 'update', tick);
    ctx.enclosure.update({ eye, anchor, forward: forward.set(0, 0, -1).applyQuaternion(camera.quaternion), agl: tick.agl, ground: eye.y - tick.agl });

    // draw with the sub-pixel shift, resolve without it
    const jitter = ctx.post.taa.jitter();
    ctx.post.setCamera(camera, [jitter[0] + shiftX, jitter[1] + shiftY]);
    if (cut) ctx.post.taa.reset();
    setOffset(jitter[0] + shiftX, jitter[1] + shiftY);
    renderer.setRenderTarget(ctx.post.scene);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    setOffset(shiftX, shiftY);
    ctx.post.render(camera, eye);
    cut = false;
    stats.cpu += (performance.now() - start - stats.cpu) * 0.05;
    stats.frame = frames;
  }

  let running = false;
  function loop(now) {
    try {
      // Limit Eco to about 30 draws per second on high-refresh screens.
      // Simulation time still uses the actual interval between draws.
      if (!state.paused && (quality.id !== 'eco' || state.fast || cut || now - last >= 1000 / 30 - 1)) step(now);
      failures = 0;
    } catch (error) {
      onDiagnostic?.('Frame', error);
      console.error(error);
      if (++failures > 3) {
        renderer.setAnimationLoop(null);
        onError?.(error);
      }
    }
  }

  Object.assign(ctx, {
    stats, tick, step,
    /** the next frame starts without history: after jumps of the camera or the clock */
    cut() { cut = true; },
    async add(create, ...args) {
      const module = await create(ctx, ...args);
      if (module) modules.push(module);
      return module;
    },
    start() {
      if (running) return;
      running = true;
      renderer.setAnimationLoop(loop);
    },
    dispose() {
      renderer.setAnimationLoop(null);
      disposeResources([...modules].reverse(), onDiagnostic);
      disposeResources([
        ctx.terrain, ctx.materials, ctx.surfaces, ctx.lamps,
        ctx.enclosure, ctx.post, ctx.environment, ctx.atmosphere, sun.light,
      ], onDiagnostic);
      renderer.domElement.remove();
      renderer.dispose().catch((error) => {
        onDiagnostic?.('Dispose renderer', error);
        console.warn('[living-earth] renderer disposal:', error);
        // This engine owns the device. Three may have stopped before
        // reaching backend.dispose() when freeing incomplete buffers.
        renderer.backend.device?.destroy();
      });
    },
  });
  return ctx;
}
