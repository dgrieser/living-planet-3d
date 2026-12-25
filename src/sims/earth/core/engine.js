/**
 * The engine of the Living Earth: renderer, frame, camera, light, the modules and the picture.
 *
 * Everything is drawn in the frame of one hero area (core/frame.js) minus a floating anchor near the camera, so that
 * single precision is enough from orbit down to a blade of grass. `view` holds the camera in the area frame in double
 * precision; objects of the area hang below `world` (which carries −anchor), one group per 1024 m chunk.
 *
 * A module is `create(ctx) → { update?(tick), setQuality?(q), dispose?() }`; `tick` is
 * { dt, time, date, eye, anchor, camera, height, agl, moved }.
 */
import * as THREE from 'three/webgpu';
import { createEnv } from './env.js';
import { createFrame } from './frame.js';
import { QUALITY, autoQuality } from './quality.js';
import { createAtmosphere } from '../sky/atmosphere.js';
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

export async function createEngine({ container, area: areaId = 'luebbecke', quality: tier = 'auto', forceWebGL = false, onError }) {
  const quality = QUALITY[tier] ?? QUALITY[autoQuality()];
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
    renderScale: 1, /** speed of waves, wind and drifting clouds (0 holds them still) */ timeScale: 1, paused: false,
    /** CSS pixels the picture is moved to the left, out from under the panel */ viewShift: 0,
  };
  const ctx = { renderer, scene, world, camera, env, frame, quality, state, view, area, areaId, container };
  ctx.atmosphere = createAtmosphere(ctx);
  ctx.light = createLight(ctx);
  scene.environmentIntensity = 1.45; // real skies are never as clean as the model: haze and thin cloud fill the shadows
  const sun = createSunLight(ctx);
  scene.add(sun.light, sun.light.target);
  ctx.shadow = sun.shadow;
  ctx.environment = createEnvironment(ctx);
  [ctx.sources, ctx.materials] = await Promise.all([createSources(areaId), createMaterials(ctx)]);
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
      if (times < 4) console.error(error);
    }
  }
  const anchor = new THREE.Vector3(0, 0, 0);
  const tick = { dt: 0, time: 0, date: state.date, eye: view.position, anchor, camera, height: 0, agl: 0, moved: false, cut: true };
  let cut = true;
  let elapsed = 0;
  let frames = 0;
  let last = 0;
  let size = { width: 0, height: 0 };
  const up = new THREE.Vector3();
  const stats = { cpu: 0, frame: 0, fps: 0 };
  let failures = 0;

  function resize() {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const scale = Math.min(1, Math.sqrt(ctx.quality.maxPixels / (w * h * dpr * dpr))) * ctx.quality.renderScale;
    const pixelRatio = dpr * scale * state.renderScale;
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

  function step(now, forcedDt) {
    const start = performance.now();
    const dt = forcedDt ?? Math.min(0.1, last ? (now - last) / 1000 : 0.016);
    if (last && forcedDt === undefined) stats.fps += (1000 / Math.max(1, now - last) - stats.fps) * 0.05;
    last = now;
    elapsed += dt * state.timeScale;
    frames++;
    resize();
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
    const shift = (state.viewShift * size.width) / Math.max(1, container.clientWidth);
    const setOffset = (x, y) => (x || y ? camera.setViewOffset(size.width, size.height, x, y, size.width, size.height) : camera.clearViewOffset());
    setOffset(shift, 0);
    camera.updateMatrixWorld(true);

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
    tick.light = ctx.light.update({ date: state.date, eye, height: Math.max(0, groundHeight), spaceBlend, dt: cut ? 10 : dt, ev: state.ev });
    const light = sun.light;
    light.color.copy(env.lightColor.value);
    light.intensity = 1;
    light.position.copy(env.lightDir.value).multiplyScalar(1000);
    light.target.position.set(0, 0, 0);
    light.castShadow = height < 40000;
    sun.shadow.anchor.copy(anchor);
    sun.shadow.distance = THREE.MathUtils.clamp(tick.agl * 7, 420, 14000);
    sun.shadow.nearSplit = THREE.MathUtils.clamp(tick.agl * 0.9, 18, 1500);

    up.copy(eye).sub(center);
    ctx.atmosphere.update({ cameraFromCenter: up, height, groundRadius: up.length() - height });
    ctx.environment.update(cut);

    const focal = size.height / 2 / Math.tan((camera.fov * Math.PI) / 360);
    ctx.surfaces.update(tick);
    ctx.lamps.update(tick);
    ctx.terrain.update({ eye, anchor, camera, focal, center, shadowDistance: sun.shadow.distance * 1.6 });
    for (const mod of modules) attempt(mod, 'update', tick);

    // draw with the sub-pixel shift, resolve without it
    const jitter = ctx.post.taa.jitter();
    ctx.post.setCamera(camera, [jitter[0] + shift, jitter[1]]);
    if (cut) ctx.post.taa.reset();
    setOffset(jitter[0] + shift, jitter[1]);
    renderer.setRenderTarget(ctx.post.scene);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    setOffset(shift, 0);
    ctx.post.render(camera, eye);
    cut = false;
    stats.cpu += (performance.now() - start - stats.cpu) * 0.05;
    stats.frame = frames;
  }

  let running = false;
  function loop(now) {
    try {
      if (!state.paused) step(now);
      failures = 0;
    } catch (error) {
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
    setQuality(id) {
      ctx.quality = QUALITY[id] ?? QUALITY[autoQuality()];
      ctx.post.setQuality(ctx.quality);
      for (const mod of modules) mod.setQuality?.(ctx.quality);
      size = { width: 0, height: 0 };
    },
    dispose() {
      renderer.setAnimationLoop(null);
      for (const mod of [...modules].reverse()) mod.dispose?.();
      ctx.terrain.dispose();
      ctx.materials.dispose();
      ctx.surfaces.dispose();
      ctx.lamps.dispose();
      ctx.post.dispose();
      ctx.environment.dispose();
      ctx.atmosphere.dispose();
      sun.light.dispose();
      renderer.domElement.remove();
      renderer.dispose();
    },
  });
  return ctx;
}
