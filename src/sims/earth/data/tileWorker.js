/**
 * Decodes map tiles off the main thread: height tiles into packed heights + a normal map, photos into a mip chain,
 * land-cover tiles into bytes. Encodings of the baked tiles: tools/earth-pipeline/lp/tiles.py.
 */
import { packCover } from './cover.js';
import { PMTiles } from 'pmtiles';
import { correctSurvey } from './fanoeSurvey.js';
import { tileSize } from '../core/frame.js';

const archives = new Map();
const archive = (url) => {
  if (!archives.has(url)) archives.set(url, new PMTiles(url));
  return archives.get(url);
};
const aborts = new Map();

async function fetchTile(source, z, x, y, signal) {
  if (source.archives) {
    for (const url of source.archives) {
      const tile = await archive(url).getZxy(z, x, y, signal);
      if (tile) return new Blob([tile.data]);
    }
    return null;
  }
  const res = await fetch(source.url.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal });
  if (source.fallback && (!res.ok || res.status === 204)) return fetchTile(source.fallback, z, x, y, signal);
  if (res.status === 404 || res.status === 204) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

const canvases = new Map();
function context(w, h = w) {
  const key = `${w}x${h}`;
  if (!canvases.has(key)) canvases.set(key, new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true }));
  return canvases.get(key);
}
const bitmap = (blob) => createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
async function pixels(blob) {
  const image = await bitmap(blob);
  try {
    const ctx = context(image.width, image.height);
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    return { data, size: image.width };
  } finally {
    image.close();
  }
}

const N = 259;
const INNER = 257;

/** 259² heights (m) and vegetation (0.25 m) → packed heights, surface map (normal x, z, vegetation, occlusion). */
function packHeights(h, veg, z, y) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < h.length; i++) {
    if (h[i] < min) min = h[i];
    if (h[i] > max) max = h[i];
  }
  const scale = Math.max(1 / 64, (max - min) / 65000);
  const packed = new Uint8Array(N * N * 2);
  for (let i = 0; i < h.length; i++) {
    const v = Math.round((h[i] - min) / scale);
    packed[i * 2] = v >> 8;
    packed[i * 2 + 1] = v & 255;
  }
  const surface = new Uint8Array(INNER * INNER * 4);
  const cell = tileSize(y, z) / 256;
  let vegMax = 0;
  for (let j = 0; j < INNER; j++) {
    for (let i = 0; i < INNER; i++) {
      const k = (j + 1) * N + i + 1;
      const dx = (h[k + 1] - h[k - 1]) / (2 * cell);
      const dz = (h[k + N] - h[k - N]) / (2 * cell);
      const l = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
      const o = (j * INNER + i) * 4;
      surface[o] = Math.round((-dx * l * 0.5 + 0.5) * 255);
      surface[o + 1] = Math.round((-dz * l * 0.5 + 0.5) * 255);
      surface[o + 2] = veg ? veg[k] : 0;
      if (veg && veg[k] > vegMax) vegMax = veg[k];
      // concavity as a cheap large-scale occlusion
      const mean = (h[k + 1] + h[k - 1] + h[k + N] + h[k - N]) / 4;
      surface[o + 3] = Math.max(120, Math.min(255, 255 - Math.max(0, (mean - h[k]) / cell) * 420));
    }
  }
  return { packed, surface, min, max, scale, vegMax: vegMax / 4 };
}

const RIM = 26; // m
/**
 * The baked sea floor is wrong in the last metres of the area, where its photo ended: they repeat the ones before. Land is right up to there.
 * @param {number} size samples per side, `border` of them outside the tile on each side
 * @param {(to: number, from: number) => void} mend repeats a sample, if it is sea floor
 */
function mendRim(size, border, box, z, x, y, mend) {
  const s = 2 ** (z - 13);
  const k = border + Math.ceil(RIM / (tileSize(y, z) / (size - 2 * border)));
  const last = size - 1 - k;
  const [west, east, north, south] = [x === box.x0 * s, x === (box.x1 + 1) * s - 1, y === box.y0 * s, y === (box.y1 + 1) * s - 1];
  for (let i = 0; i < size && (west || east); i++) {
    for (let o = 0; o < k; o++) {
      if (west) mend(i * size + o, i * size + k);
      if (east) mend(i * size + size - 1 - o, i * size + last);
    }
  }
  for (let i = 0; i < size && (north || south); i++) {
    for (let o = 0; o < k; o++) {
      if (north) mend(o * size + i, k * size + i);
      if (south) mend((size - 1 - o) * size + i, last * size + i);
    }
  }
}

const JOBS = {
  async height({ source, z, x, y }, signal) {
    const blob = await fetchTile(source, z, x, y, signal);
    if (!blob) return null;
    const { data, size } = await pixels(blob);
    const h = new Float32Array(N * N);
    let veg = null;
    if (source.encoding === 'lp') {
      veg = new Uint8Array(N * N);
      for (let i = 0; i < N * N; i++) {
        h[i] = (data[i * 4] * 256 + data[i * 4 + 1]) / 32 - 100;
        veg[i] = data[i * 4 + 2];
      }
      if (source.box) mendRim(N, 1, source.box, z, x, y, (to, from) => { if (h[to] < 1 && h[from] < 1) h[to] = h[from]; });
    } else if (size === N) {
      for (let i = 0; i < N * N; i++) h[i] = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768;
    } else {
      // pixel-registered Terrarium tile: resample to the corners, clamped at the border
      const step = size / 256;
      const at = (px, py) => {
        const i = (Math.min(size - 1, Math.max(0, py)) * size + Math.min(size - 1, Math.max(0, px))) * 4;
        return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768;
      };
      for (let j = 0; j < N; j++) {
        const py = (j - 1) * step - 0.5;
        const y0 = Math.floor(py);
        const fy = py - y0;
        for (let i = 0; i < N; i++) {
          const px = (i - 1) * step - 0.5;
          const x0 = Math.floor(px);
          const fx = px - x0;
          h[j * N + i] = (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
        }
      }
    }
    const result = packHeights(h, veg, z, y);
    return { result, transfer: [result.packed.buffer, result.surface.buffer] };
  },

  async photo({ source, z, x, y, size }, signal) {
    const split = source.tileSize === 256 ? 2 : 1;
    const parts = await Promise.all(Array.from({ length: split * split }, (_, k) => fetchTile(source, z + split - 1, x * split + (k % split), y * split + Math.floor(k / split), signal)));
    if (parts.every((p) => !p)) return null;
    const images = await Promise.all(parts.map((p) => (p ? bitmap(p) : null)));
    // several tiles are in work at the same time: no waiting between here and reading the pixels
    const ctx = context(size);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, size, size);
    ctx.imageSmoothingQuality = 'high';
    if (source.filter) ctx.filter = source.filter;
    try {
      images.forEach((image, k) => image && ctx.drawImage(image, (k % split) * (size / split), Math.floor(k / split) * (size / split), size / split, size / split));
    } finally {
      ctx.filter = 'none';
      for (const image of images) image?.close();
    }
    const levels = [];
    let previous = ctx.getImageData(0, 0, size, size).data;
    if (source.areaId === 'fanoe') correctSurvey(previous, size, z, x, y, true);
    levels.push(new Uint8Array(previous.buffer));
    for (let s = size >> 1; s >= 1; s >>= 1) {
      const next = new Uint8Array(s * s * 4);
      const w = s * 2;
      for (let j = 0; j < s; j++) {
        for (let i = 0; i < s; i++) {
          const a = (j * 2 * w + i * 2) * 4;
          const o = (j * s + i) * 4;
          for (let c = 0; c < 4; c++) next[o + c] = (previous[a + c] + previous[a + 4 + c] + previous[a + w * 4 + c] + previous[a + w * 4 + 4 + c] + 2) >> 2;
        }
      }
      levels.push(next);
      previous = next;
    }
    return { result: { levels }, transfer: levels.map((l) => l.buffer) };
  },

  async cover({ source, z, x, y }, signal) {
    const blob = await fetchTile(source, z, x, y, signal);
    if (!blob) return null;
    const { data } = await pixels(blob);
    if (data.length !== 512 * 512 * 4) throw new Error('Unexpected land-cover tile size');
    const bytes = new Uint8Array(data.buffer);
    // beach, flats and sea
    const wet = (id) => (id >= 44 && id <= 46) || id === 53;
    if (source.box) mendRim(512, 0, source.box, z, x, y, (to, from) => { if (wet(bytes[to * 4]) && wet(bytes[from * 4])) bytes.copyWithin(to * 4, from * 4, from * 4 + 4); });
    if (source.areaId === 'fanoe') correctSurvey(bytes, 512, z, x, y, false);
    const packed = packCover(bytes);
    return { result: { bytes: packed }, transfer: [packed.buffer] };
  },
};

self.onmessage = async ({ data }) => {
  const { id, kind, abort } = data;
  if (abort) {
    aborts.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  aborts.set(id, controller);
  try {
    const out = await JOBS[kind](data, controller.signal);
    self.postMessage({ id, result: out?.result ?? null }, out?.transfer ?? []);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  } finally {
    aborts.delete(id);
  }
};
