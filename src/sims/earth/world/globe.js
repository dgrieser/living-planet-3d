/**
 * The Earth as a whole: seasonal Blue Marble colours, sea ice, city lights and the share of water, for the ground's shader
 * when a pixel covers kilometres. Loaded when the camera first rises above the area.
 */
import * as THREE from 'three/webgpu';
import { Fn, atan, dot, float, log2, max, mix, normalize, renderGroup, smoothstep, sqrt, texture, uniform, vec2 } from 'three/tsl';
import { readRed } from '../data/redPlane.js';
import { globeWidth } from '../core/quality.js';
import { DATA_URL } from '../data/sources.js';

const DAYS = [['jan', 15], ['apr', 105], ['jul', 196], ['oct', 288]];
/** e² of WGS84 */
const E2 = 0.00669438;

export function createGlobe(ctx) {
  const { env } = ctx;
  const width = globeWidth(ctx.quality);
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

  const leaving = new AbortController();
  const maps = new Map();
  let loading = false;
  let requested = false;
  const retryAfter = DAYS.map(() => 0);
  const failures = DAYS.map(() => 0);
  let maskKey = '';
  let ice;

  const load = async (name) => {
    const res = await fetch(`${DATA_URL}global/${name}.webp`, { signal: leaving.signal });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return createImageBitmap(await res.blob(), { resizeWidth: width, resizeHeight: width / 2, resizeQuality: 'high' });
  };
  async function dayMap(name) {
    if (!maps.has(name)) {
      const image = await load(`day-${name}`);
      if (leaving.signal.aborted) { image.close(); return; }
      const t = new THREE.Texture(image);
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
  const MASK_W = width;
  const MASK_H = width / 2;
  async function loadMasks() {
    const out = new Uint8Array(MASK_W * MASK_H * 4);
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
    ice = new Uint8Array(MASK_W * 2 * MASK_H * 2);
    readRed(await load('water'), MASK_W, MASK_H, out, 0, 4);
    readRed(await load('night'), MASK_W, MASK_H, out, 2, 4);
    readRed(await load('ice'), MASK_W * 2, MASK_H * 2, ice, 0, 1);
    if (leaving.signal.aborted) return;
    const tex = new THREE.DataTexture(out, MASK_W, MASK_H);
    tex.wrapS = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    masks.value = tex;
  }

  // The other channels and the GPU allocation survive date changes.
  function packMasks(index, t) {
    const out = masks.value.image.data;
    const offset = (q) => (q >> 1) * MASK_H * MASK_W * 2 + (q & 1) * MASK_W;
    const a = offset(index);
    const b = offset((index + 1) % 4);
    for (let y = 0; y < MASK_H; y++) {
      for (let x = 0; x < MASK_W; x++) {
        const i = y * MASK_W * 2 + x;
        out[(y * MASK_W + x) * 4 + 1] = ice[a + i] * (1 - t) + ice[b + i] * t;
      }
    }
    masks.value.needsUpdate = true;
  }

  function trimMaps() {
    for (const [name, map] of maps) {
      if (map === day0.value || map === day1.value) continue;
      map.dispose();
      map.image.close();
      maps.delete(name);
    }
  }

  // Wait for both decodes even after a failure, so an old request can't
  // overwrite a retry. Back off only the failed pair, never the active one.
  async function start(index) {
    loading = true;
    const results = await Promise.allSettled([
      dayMap(DAYS[index][0]), dayMap(DAYS[(index + 1) % 4][0]),
      masks.value === blanks[2] && loadMasks(),
    ]);
    loading = false;
    if (leaving.signal.aborted) return;
    const failure = results.find((result) => result.status === 'rejected');
    if (!failure) {
      failures[index] = retryAfter[index] = 0;
      return;
    }
    // Keep successful decodes for the retry. Only a complete, active pair
    // can evict images. Persistent failures back off to five minutes.
    const delay = Math.min(300000, 10000 * 2 ** failures[index]);
    failures[index]++;
    retryAfter[index] = performance.now() + delay;
    console.warn('earth globe:', failure.reason);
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
    get idle() { return !loading; },
    update({ height, date, eye, flying }) {
      // In the local survey the horizon is supplied by the terrain tiles.
      // Keep the globe through the approach, then release all three maps.
      // Wait for outstanding decodes so a late result cannot repopulate them.
      // Leave a margin inside the 40 km local frame as well as in altitude.
      const interior = !eye || Math.max(Math.abs(eye.x), Math.abs(eye.z)) < 35000;
      if (ctx.state.hero && interior && height < 2000) {
        // Avoid replacing the ground shader's maps during a flight or
        // while the terrain streamer is still filling the local view.
        if (!flying && ctx.terrain.idle && !loading && (maps.size || masks.value !== blanks[2])) {
          ready.value = 0;
          day0.value = blanks[0];
          day1.value = blanks[1];
          trimMaps();
          if (masks.value !== blanks[2]) masks.value.dispose();
          masks.value = blanks[2];
          ice = null;
          maskKey = '';
        }
        return;
      }
      // A cold local start can defer the globe. After eviction, bring it
      // back on a much smaller climb, or immediately outside the local area.
      if (ctx.state.hero && masks.value === blanks[2] && height <= (requested ? 2500 : 20000)) return;
      requested = true;
      const day = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000;
      let i = DAYS.findIndex(([, d]) => d > day);
      i = i < 0 ? 3 : (i + 3) % 4;
      const a = DAYS[i];
      const b = DAYS[(i + 1) % 4];
      // Commit only a complete pair for the current date. The user may
      // have scrubbed to a different season while the images decoded.
      if (day0.value !== maps.get(a[0]) || day1.value !== maps.get(b[0])) {
        if (loading) return;
        if (!maps.has(a[0]) || !maps.has(b[0]) || masks.value === blanks[2]) {
          if (performance.now() >= retryAfter[i]) start(i);
          return;
        }
        day0.value = maps.get(a[0]);
        day1.value = maps.get(b[0]);
        ready.value = 1;
      }
      if (!loading && maps.size > 2) trimMaps();
      const t = ((day - a[1] + 366) % 366) / ((b[1] - a[1] + 366) % 366);
      blend.value = t;
      const key = `${i}|${Math.round(t * 6)}`;
      if (key !== maskKey) {
        maskKey = key;
        packMasks(i, t);
      }
    },
    dispose() {
      leaving.abort();
      for (const t of maps.values()) {
        t.dispose();
        t.image.close();
      }
      maps.clear();
      ice = null;
      masks.value.dispose();
      for (const t of blanks) t.dispose();
    },
  };
}
