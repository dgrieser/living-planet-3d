/**
 * The Earth as a whole: seasonal Blue Marble colours, sea ice, city lights and the share of water, for the ground's shader
 * when a pixel covers kilometres. Loaded when the camera first rises above the area.
 */
import * as THREE from 'three/webgpu';
import { Fn, atan, dot, float, log2, max, mix, normalize, renderGroup, smoothstep, sqrt, texture, uniform, vec2 } from 'three/tsl';
import { DATA_URL } from '../data/sources.js';

const DAYS = [['jan', 15], ['apr', 105], ['jul', 196], ['oct', 288]];
/** e² of WGS84 */
const E2 = 0.00669438;

export function createGlobe(ctx) {
  const { env } = ctx;
  const width = ctx.quality.materialSize >= 1024 ? 4096 : 2048;
  /** Placeholders, one per slot: nodes that start with the same texture would be merged into one binding for good. */
  const blanks = [0, 1, 2].map(() => {
    const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    t.needsUpdate = true;
    return t;
  });
  const day0 = texture(blanks[0]);
  const day1 = texture(blanks[1]);
  /** R water, G sea ice of the season, B city lights */
  const masks = texture(blanks[2]);
  const blend = uniform(0).setGroup(renderGroup);
  const ready = uniform(0).setGroup(renderGroup);

  const images = new Map();
  const maps = new Map();
  let state = 'idle';
  let maskKey = '';
  let maskData = null;

  const load = async (name) => {
    const res = await fetch(`${DATA_URL}global/${name}.webp`);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return createImageBitmap(await res.blob(), { resizeWidth: width, resizeHeight: width / 2, resizeQuality: 'high' });
  };
  function dayMap(name) {
    if (!maps.has(name)) {
      const t = new THREE.Texture(images.get(`day-${name}`));
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.generateMipmaps = true;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.flipY = false;
      t.anisotropy = 4;
      t.needsUpdate = true;
      maps.set(name, t);
    }
    return maps.get(name);
  }
  const pixels = (image, w, h) => {
    const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0, w, h);
    return g.getImageData(0, 0, w, h).data;
  };
  const MASK_W = 2048;
  const MASK_H = 1024;
  /** Packs water, the season's sea ice and the city lights. */
  function packMasks(index, t) {
    maskData ??= { water: pixels(images.get('water'), MASK_W, MASK_H), ice: pixels(images.get('ice'), MASK_W * 2, MASK_H * 2), night: pixels(images.get('night'), MASK_W, MASK_H) };
    const out = new Uint8Array(MASK_W * MASK_H * 4);
    const quarter = (q, x, y) => maskData.ice[((y + (q >> 1) * MASK_H) * MASK_W * 2 + x + (q & 1) * MASK_W) * 4];
    for (let y = 0; y < MASK_H; y++) {
      for (let x = 0; x < MASK_W; x++) {
        const o = (y * MASK_W + x) * 4;
        out[o] = maskData.water[o];
        out[o + 1] = quarter(index, x, y) * (1 - t) + quarter((index + 1) % 4, x, y) * t;
        out[o + 2] = maskData.night[o];
        out[o + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(out, MASK_W, MASK_H);
    tex.wrapS = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    masks.value.dispose();
    masks.value = tex;
  }

  async function start() {
    state = 'loading';
    try {
      const names = [...DAYS.map(([n]) => `day-${n}`), 'water', 'ice', 'night'];
      await Promise.all(names.map(async (n) => images.set(n, await load(n))));
      state = 'ready';
      ready.value = 1;
    } catch (error) {
      state = 'missing';
      console.warn('earth globe:', error);
    }
  }

  /** directions of longitude 0° and 90° E on the equator, in the drawing frame */
  const v = [0, 0, 0];
  const direction = (x, y) => { ctx.frame.rotateEcef(x, y, 0, v); return new THREE.Vector3(...v).normalize(); };
  const meridian = uniform(direction(1, 0));
  const eastward = uniform(direction(0, 1));

  /** Longitude / latitude texture coordinate of a drawing-frame position. */
  const coordinate = Fn(([p]) => {
    const d = p.sub(env.earthCenter).toVar();
    const z = dot(d, env.earthAxis).toVar();
    const x = dot(d, meridian).toVar();
    const y = dot(d, eastward).toVar();
    const lat = atan(z.div(max(sqrt(x.mul(x).add(y.mul(y))), 1).mul(1 - E2)));
    return vec2(atan(y, x).div(2 * Math.PI).add(0.5), float(0.5).sub(lat.div(Math.PI)));
  });
  return {
    ready, coordinate, blend, maps: { day0, day1, masks },
    /** Colour of the land and sea for the season; `footprint` = metres per pixel. */
    day(uv, footprint) {
      const lod = max(log2(footprint.div(40_000_000 / width)), 0);
      return mix(day0.sample(uv).level(lod).rgb, day1.sample(uv).level(lod).rgb, blend);
    },
    /** water share, sea ice, city lights (0 … 1) */
    masks: (uv, footprint) => masks.sample(uv).level(max(log2(footprint.div(40_000_000 / MASK_W)), 0)).rgb,
    /** 1 where it is night at a drawing-frame position */
    nightAt: (p) => smoothstep(0.06, -0.12, dot(normalize(p.sub(env.earthCenter)), env.sunDir)),
    get idle() { return state !== 'loading'; },
    update({ height, date }) {
      if (state === 'idle' && height > 20000) start();
      if (state !== 'ready') return;
      const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000;
      let i = DAYS.findIndex(([, d]) => d > day);
      i = i < 0 ? 3 : (i + 3) % 4;
      const a = DAYS[i];
      const b = DAYS[(i + 1) % 4];
      const t = ((day - a[1] + 366) % 366) / ((b[1] - a[1] + 366) % 366);
      blend.value = t;
      if (day0.value !== dayMap(a[0])) {
        day0.value = dayMap(a[0]);
        day1.value = dayMap(b[0]);
      }
      const key = `${i}|${Math.round(t * 6)}`;
      if (key !== maskKey) {
        maskKey = key;
        packMasks(i, t);
      }
    },
    dispose() {
      for (const t of maps.values()) t.dispose();
      for (const image of images.values()) image.close?.();
      masks.value.dispose();
      for (const t of blanks) t.dispose();
    },
  };
}
