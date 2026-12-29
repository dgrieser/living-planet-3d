/**
 * The clouds of the whole Earth for the view from space: the infrared picture of the geostationary satellites (EUMETView,
 * every three hours since June 2021) turned into cloud opacity. Warm ground is told from cold cloud tops by the warmest
 * view of the same place at the same hour on other days: deserts, oceans and ice sheets disappear, what is colder than its
 * own background stays. Where no satellite looks (the poles) and before the first picture arrives, the baked cloud map
 * (global/clouds.webp) fills in.
 *
 * Read it in a shader with `sample(uv, level)`: r opacity, g coldness of the top (0 low cloud … 1 high ice cloud).
 * uv = (longitude / 360 + 0.5, 0.5 − latitude / 180), north at v = 0.
 */
import * as THREE from 'three/webgpu';
import { Fn, abs, exp, float, max, mix, screenUV, smoothstep, texture, uniform, vec4 } from 'three/tsl';
import { globeWidth } from '../core/quality.js';
import { createPass } from '../core/pass.js';
import { readRed } from '../data/redPlane.js';
import { DATA_URL } from '../data/sources.js';

const WMS = 'https://view.eumetsat.int/geoserver/wms';
const FALLBACK = `${DATA_URL}global/clouds.webp`;
const STEP = 3 * 3600000;
const DAY = 86400000;
const FIRST = Date.UTC(2021, 5, 20);
/** pictures appear about two hours after they were taken */
const DELAY = 2.2 * 3600000;
const BACKGROUND_DAYS = [-1, -2, -4, -6, -8, -11];
const [BW, BH] = [1024, 512];
const NEEDED_ABOVE = 9000; // m
const TIMEOUT = 40000;
const FADE = 1.2; // s

const load = async (url, leaving) => {
  const request = new AbortController();
  const stop = () => request.abort();
  const timer = setTimeout(stop, TIMEOUT);
  leaving.addEventListener('abort', stop);
  try {
    const response = await fetch(url, { signal: request.signal });
    if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('image/')) throw new Error(`cloud picture: ${response.status}`);
    return await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
  } finally {
    clearTimeout(timer);
    leaving.removeEventListener('abort', stop);
  }
};
const pictureUrl = (ms, width, height) => `${WMS}?${new URLSearchParams({
  service: 'WMS', version: '1.3.0', request: 'GetMap', layers: 'mumi:worldcloudmap_ir108', styles: '', crs: 'EPSG:4326', bbox: '-90,-180,90,180', width, height, format: 'image/jpeg',
  time: `${new Date(ms).toISOString().slice(0, 19)}Z`,
})}`;

/**
 * The time of the picture that stands for an instant. Without a picture of its own (the future, the time before the
 * archive) the same day and hour of another year has clouds typical for the season.
 */
export function pictureTime(ms, now) {
  const latest = Math.floor((now - DELAY) / STEP) * STEP;
  const slot = Math.floor(ms / STEP) * STEP;
  if (slot >= FIRST && slot <= latest) return { time: slot, typical: false };
  if (slot > latest && slot - latest <= 3 * STEP) return { time: latest, typical: false };
  const d = new Date(slot);
  const year = new Date(latest).getUTCFullYear();
  for (let y = d < FIRST ? 2022 + (Math.abs(d.getUTCFullYear()) % 4) : year; y > 2020; y--) {
    const same = Date.UTC(y, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours());
    if (same >= FIRST && same <= latest) return { time: same, typical: true };
  }
  return { time: latest, typical: true };
}

/** Clear-sky brightness (r) and whether any satellite sees the place (g): the darkest valid pixel of several days. */
function clearSky(bitmaps) {
  const canvas = new OffscreenCanvas(BW, BH);
  const c = canvas.getContext('2d', { willReadFrequently: true });
  const lowest = new Uint8Array(BW * BH).fill(255);
  for (const bitmap of bitmaps) {
    c.drawImage(bitmap, 0, 0, BW, BH);
    const { data } = c.getImageData(0, 0, BW, BH);
    for (let i = 0; i < lowest.length; i++) if (data[i * 4] > 14 && data[i * 4] < lowest[i]) lowest[i] = data[i * 4];
  }
  const out = new Uint8Array(BW * BH * 2);
  const valid = new Float32Array(BW * BH);
  for (let y = 0; y < BH; y++) {
    for (let x = 0; x < BW; x++) {
      // the brightest neighbour: hot land beside a cool sea must not leave a line of false cloud along the coast
      let v = 0;
      let seen = 1;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const n = lowest[Math.min(BH - 1, Math.max(0, y + dy)) * BW + ((x + dx + BW) % BW)];
          if (n === 255) seen = 0;
          else if (n > v) v = n;
        }
      }
      const o = (y * BW + x) * 2;
      out[o] = v;
      valid[y * BW + x] = seen;
    }
  }
  // no hard edge where the satellites' view ends
  blur(valid, 12);
  for (let i = 0; i < valid.length; i++) out[i * 2 + 1] = valid[i] * 255;
  return out;
}

/** Running mean along rows (around the globe) and columns. */
function blur(field, radius) {
  const line = new Float32Array(BW);
  const n = 2 * radius + 1;
  for (let y = 0; y < BH; y++) {
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += field[y * BW + ((x + BW) % BW)];
    for (let x = 0; x < BW; x++) {
      line[x] = sum / n;
      sum += field[y * BW + ((x + radius + 1) % BW)] - field[y * BW + ((x - radius + BW) % BW)];
    }
    field.set(line, y * BW);
  }
  for (let x = 0; x < BW; x++) {
    const at = (y) => field[Math.min(BH - 1, Math.max(0, y)) * BW + x];
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += at(y);
    for (let y = 0; y < BH; y++) {
      line[y] = sum / n;
      sum += at(y + radius + 1) - at(y - radius);
    }
    for (let y = 0; y < BH; y++) field[y * BW + x] = line[y];
  }
}

export function createGlobalClouds(ctx) {
  const { renderer, env, quality } = ctx;
  const width = globeWidth(quality);
  const target = new THREE.RenderTarget(width, width / 2, {
    type: THREE.UnsignedByteType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, wrapS: THREE.RepeatWrapping,
  });
  target.texture.name = 'global clouds';
  target.texture.anisotropy = 4;

  // Only the source luminance is sampled. The target still needs alpha
  // for cross-fading successive observations on WebGPU.
  const scalar = () => new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat);
  const picture = scalar();
  const fallback = scalar();
  function store(t, image) {
    const { width, height } = image;
    const data = readRed(image);
    if (t.image.width !== width || t.image.height !== height) t.dispose();
    t.image = { data, width, height };
    t.needsUpdate = true;
  }
  for (const t of [picture, fallback]) {
    t.colorSpace = THREE.NoColorSpace;
    t.flipY = false;
    t.generateMipmaps = false;
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
  }
  picture.name = 'infrared picture';
  const background = new THREE.DataTexture(new Uint8Array(BW * BH * 2), BW, BH, THREE.RGFormat, THREE.UnsignedByteType);
  background.magFilter = background.minFilter = THREE.LinearFilter;
  background.wrapS = THREE.RepeatWrapping;
  background.name = 'clear-sky infrared';
  const real = uniform(0);
  const alpha = uniform(1);
  let pass = null;
  function createDevelop() {
    const p = createPass('global clouds', Fn(() => {
      const uv = screenUV;
      // the cloud map shows the ice caps as cloud
      const map = texture(fallback, uv).r.mul(mix(float(1), float(0.3), smoothstep(0.36, 0.44, abs(uv.y.sub(0.5))))).toVar();
      const seen = texture(picture, uv).r.toVar();
      const clear = texture(background, uv).toVar();
      const colder = max(seen.sub(clear.r).sub(0.026), 0);
      const cloud = float(1).sub(exp(colder.mul(-6.5))).toVar();
      const valid = real.mul(smoothstep(0.5, 0.98, clear.g)).mul(smoothstep(0.02, 0.06, seen));
      return vec4(mix(map, cloud, valid), mix(map.mul(0.4), smoothstep(0.32, 0.85, seen).mul(cloud), valid), 0, alpha);
    })());
    p.material.transparent = true;
    return p;
  }

  /** ends the requests when the visitor leaves while pictures are on their way */
  const leaving = new AbortController();
  const small = new Map(); // time → bitmap of the background days
  let current = null; // time of the picture in the target
  let loading = null;
  let failed = 0;
  let fade = 0; // 1 → 0 while a new picture replaces the old one
  let started = false;
  let wantedSince = 0;
  let wanted = null;
  const status = { time: null, typical: false, ready: false };

  function draw(a) {
    alpha.value = a;
    pass ??= createDevelop();
    pass.render(renderer, target);
  }
  async function fetchPicture(slot) {
    const times = BACKGROUND_DAYS.map((d) => slot.time + d * DAY);
    const jobs = times.map(async (t) => {
      if (!small.has(t)) small.set(t, await load(pictureUrl(t, BW, BH), leaving.signal));
      return small.get(t);
    });
    const [main, ...days] = await Promise.allSettled([load(pictureUrl(slot.time, width, width / 2), leaving.signal), ...jobs]);
    if (leaving.signal.aborted) {
      main.value?.close();
      for (const day of days) day.value?.close();
      return;
    }
    const views = days.filter((d) => d.status === 'fulfilled').map((d) => d.value);
    for (const [t, bitmap] of small) if (!times.includes(t)) { bitmap.close(); small.delete(t); }
    if (main.status !== 'fulfilled' || views.length < 3) {
      main.value?.close();
      throw new Error('no cloud picture');
    }
    background.image.data.set(clearSky(views));
    background.needsUpdate = true;
    store(picture, main.value);
    real.value = 1;
    current = slot.time;
    Object.assign(status, { time: new Date(slot.time), typical: slot.typical });
    fade = 1;
  }

  const node = texture(target.texture);
  return {
    texture: target.texture, target, status,
    /** TSL: opacity (r) and coldness of the top (g) at uv, `level` = mip level where derivatives are not allowed */
    sample: (uv, level) => (level === undefined ? node.sample(uv) : node.sample(uv).level(level)).rg,
    /** False while a picture that is needed now is loading. */
    get idle() { return !(started && loading && env.cameraHeight.value > 40000); },
    update(ms, now, dt) {
      if (env.cameraHeight.value < NEEDED_ABOVE) return;
      if (!started) {
        started = true;
        new THREE.ImageBitmapLoader().setOptions({ colorSpaceConversion: 'none' }).load(FALLBACK, (bitmap) => {
          if (leaving.signal.aborted) {
            bitmap.close();
            return;
          }
          store(fallback, bitmap);
          status.ready = true;
          if (!current) draw(1);
        });
      }
      const slot = pictureTime(ms, now);
      if (slot.time !== wanted) { wanted = slot.time; wantedSince = 0; }
      wantedSince += dt;
      if (!loading && slot.time !== current && wantedSince > 0.4 && now > failed) {
        loading = fetchPicture(slot).catch(() => { failed = Date.now() + 30000; }).finally(() => { loading = null; });
      }
      if (fade > 0 && status.ready) {
        const next = ctx.state.fast ? 0 : Math.max(0, fade - dt / FADE);
        draw(1 - next / fade);
        fade = next;
      }
    },
    dispose() {
      leaving.abort();
      pass?.dispose();
      for (const t of [target, picture, fallback, background]) t.dispose();
      for (const bitmap of small.values()) bitmap.close();
    },
  };
}
