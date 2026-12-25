/**
 * Where the waves arrive: from the sea floor of the whole area, the water level and the offshore waves this worker computes
 * for every 16 m how long a wave still runs to the shore, how high the waves are there after breaking on the bars before it, and
 * how strong the surf is that reaches the water's edge.
 */
import { PMTiles } from 'pmtiles';
import { createFrame, lonLatToTile } from '../../core/frame.js';

const G = 9.81;
/** a wave breaks when it is higher than this share of the depth */
const BREAK = 0.55;
const SHELTERED = 0.12; // m, waves that enter the area from the side of the mainland
const ZOOM = 13;
/** longest travel time that is kept (s): half floats still resolve 1/16 s there */
const REACH = 127;

let grid = null;

async function heightsOf(url, x, y) {
  const tile = await url.getZxy(ZOOM, x, y);
  if (!tile) return null;
  const image = await createImageBitmap(new Blob([tile.data]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const g = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const { data } = g.getImageData(0, 0, image.width, image.height);
  const h = new Float32Array(image.width * image.height);
  for (let i = 0; i < h.length; i++) h[i] = (data[i * 4] * 256 + data[i * 4 + 1]) / 32 - 100;
  return h;
}

/** Mean over a (2r + 1)² window, in place. */
function blur(a, w, h, r) {
  const line = new Float32Array(Math.max(w, h));
  const pass = (count, length, start, step) => {
    for (let k = 0; k < count; k++) {
      const o = start(k);
      for (let i = 0; i < length; i++) line[i] = a[o + i * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += line[Math.min(length - 1, Math.max(0, i))];
      for (let i = 0; i < length; i++) {
        a[o + i * step] = sum / (2 * r + 1);
        sum += line[Math.min(length - 1, i + r + 1)] - line[Math.max(0, i - r)];
      }
    }
  };
  pass(h, w, (k) => k * w, 1);
  pass(w, h, (k) => k, w);
}
/** Largest value in a (2r + 1)² window, in place. */
function dilate(a, w, h, r) {
  const line = new Float32Array(Math.max(w, h));
  const pass = (count, length, start, step) => {
    for (let k = 0; k < count; k++) {
      const o = start(k);
      let any = false;
      for (let i = 0; i < length; i++) if ((line[i] = a[o + i * step]) > 0) any = true;
      if (!any) continue;
      for (let i = 0; i < length; i++) {
        let m = 0;
        for (let j = Math.max(0, i - r); j <= Math.min(length - 1, i + r); j++) if (line[j] > m) m = line[j];
        a[o + i * step] = m;
      }
    }
  };
  pass(h, w, (k) => k * w, 1);
  pass(w, h, (k) => k, w);
}

/** Reads the area's heights (zoom 13, ≈ 11 m) into a regular grid of the area frame. */
async function load({ url, origin, tiles, cell }) {
  const archive = new PMTiles(url);
  const frame = createFrame(origin.lat, origin.lon);
  const nx = tiles.x1 - tiles.x0 + 1;
  const ny = tiles.y1 - tiles.y0 + 1;
  const all = await Promise.all(Array.from({ length: nx * ny }, (_, i) => heightsOf(archive, tiles.x0 + (i % nx), tiles.y0 + Math.floor(i / nx)).catch(() => null)));
  if (!all.some(Boolean)) throw new Error('no heights');
  // corners of the box in the area frame
  const n = 2 ** ZOOM;
  const corner = (x, y) => frame.fromLonLat((x / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI, 0, [0, 0, 0]);
  const c = [corner(tiles.x0, tiles.y0), corner(tiles.x1 + 1, tiles.y0), corner(tiles.x0, tiles.y1 + 1), corner(tiles.x1 + 1, tiles.y1 + 1)];
  const x0 = Math.max(c[0][0], c[2][0]);
  const x1 = Math.min(c[1][0], c[3][0]);
  const z0 = Math.max(c[0][2], c[1][2]);
  const z1 = Math.min(c[2][2], c[3][2]);
  const w = Math.floor((x1 - x0) / cell);
  const h = Math.floor((z1 - z0) / cell);
  const height = new Float32Array(w * h);
  const at = (x, z) => {
    const p = frame.toLonLat(x, 0, z);
    return lonLatToTile(p.lon, p.lat, ZOOM);
  };
  for (let j = 0; j < h; j++) {
    const z = z0 + (j + 0.5) * cell;
    const a = at(x0, z);
    const m = at(x0 + (w * cell) / 2, z);
    const b = at(x0 + w * cell, z);
    for (let i = 0; i < w; i++) {
      const t = (i + 0.5) / w;
      const [la, lm, lb] = [(1 - t) * (1 - 2 * t), 4 * t * (1 - t), t * (2 * t - 1)];
      const tx = a[0] * la + m[0] * lm + b[0] * lb - tiles.x0;
      const ty = a[1] * la + m[1] * lm + b[1] * lb - tiles.y0;
      const k = Math.min(nx - 1, Math.max(0, Math.floor(tx)));
      const l = Math.min(ny - 1, Math.max(0, Math.floor(ty)));
      const tile = all[l * nx + k];
      const u = Math.min(255.99, Math.max(0, (tx - k) * 256)) + 1;
      const v = Math.min(255.99, Math.max(0, (ty - l) * 256)) + 1;
      const iu = Math.floor(u);
      const iv = Math.floor(v);
      const o = iv * 259 + iu;
      height[j * w + i] = tile ? (tile[o] * (1 - u + iu) + tile[o + 1] * (u - iu)) * (1 - v + iv) + (tile[o + 259] * (1 - u + iu) + tile[o + 260] * (u - iu)) * (v - iv) : -8;
    }
  }
  blur(height, w, h, 1);
  blur(height, w, h, 1);
  grid = { w, h, cell, height, x0, z0 };
  return { w, h, cell, x0, z0 };
}

/** Travel time to the nearest shore through water that slows the waves down: |∇t| = 1 / √(g·depth), by fast sweeping. */
function travelTimes(depth) {
  const { w, h, cell } = grid;
  const t = new Float32Array(w * h);
  for (let i = 0; i < t.length; i++) t[i] = depth[i] > 0.02 ? 1e6 : 0;
  const relax = (i, j) => {
    const o = j * w + i;
    const d = depth[o];
    if (d <= 0.02) return;
    const a = Math.min(i ? t[o - 1] : 1e6, i < w - 1 ? t[o + 1] : 1e6);
    const b = Math.min(j ? t[o - w] : 1e6, j < h - 1 ? t[o + w] : 1e6);
    if (a > REACH && b > REACH) return;
    const f = cell / Math.sqrt(G * Math.max(d, 0.12));
    const v = Math.abs(a - b) >= f ? Math.min(a, b) + f : (a + b + Math.sqrt(2 * f * f - (a - b) ** 2)) / 2;
    if (v < t[o]) t[o] = v;
  };
  for (let round = 0; round < 2; round++) {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) relax(i, j);
    for (let j = 0; j < h; j++) for (let i = w - 1; i >= 0; i--) relax(i, j);
    for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) relax(i, j);
    for (let j = h - 1; j >= 0; j--) for (let i = 0; i < w; i++) relax(i, j);
  }
  return t;
}

/** Wave height after everything the waves crossed on their way: carried along their direction, cut down where they break. */
function march(depth, height, dx, dz) {
  const { w, h } = grid;
  const out = new Float32Array(w * h);
  const alongX = Math.abs(dx) >= Math.abs(dz);
  const n = alongX ? w : h; // steps
  const m = alongX ? h : w; // across
  const main = alongX ? dx : dz;
  const shift = (alongX ? dz : dx) / Math.abs(main);
  const index = alongX ? (s, c) => c * w + s : (s, c) => s * w + c;
  // from the east and the north the waves only have the tidal flats to grow on
  let before = new Float32Array(m).fill((alongX ? main < 0 : main > 0) ? Math.min(height, SHELTERED) : height);
  let now = new Float32Array(m);
  for (let k = 0; k < n; k++) {
    const s = main > 0 ? k : n - 1 - k;
    for (let c = 0; c < m; c++) {
      const from = c - shift;
      const i = Math.floor(from);
      const f = from - i;
      const at = (q) => before[Math.min(m - 1, Math.max(0, q))];
      // the waves of a real sea come from an angle of ± 30°: neighbours fill in behind an obstacle
      const incoming = 0.28 * (at(i - 1) * (1 - f) + at(i) * f) + 0.44 * (at(i) * (1 - f) + at(i + 1) * f) + 0.28 * (at(i + 1) * (1 - f) + at(i + 2) * f);
      const o = index(s, c);
      now[c] = Math.min(incoming, BREAK * Math.max(0, depth[o]));
      out[o] = now[c];
    }
    [before, now] = [now, before];
  }
  return out;
}

const bits = new Float32Array(1);
const asInt = new Uint32Array(bits.buffer);
/** half float of a value in 0 … 65000 */
function half(v) {
  if (v < 6e-5) return 0;
  bits[0] = v;
  return ((asInt[0] - 0x38000000 + 0x1000) >>> 13) & 0x7fff;
}

function solve({ level, waves }) {
  const { w, h, height } = grid;
  const depth = new Float32Array(w * h);
  for (let i = 0; i < depth.length; i++) depth[i] = level - height[i];
  const time = travelTimes(depth);
  const high = new Float32Array(w * h);
  for (const { height: size, x, z } of waves) {
    const part = march(depth, size, x, z);
    for (let i = 0; i < high.length; i++) if (part[i] > high[i]) high[i] = part[i];
  }
  // the surf that reaches the water's edge, also known a little way up the beach
  const edge = Float32Array.from(high, (v, i) => (time[i] < 45 ? v : 0));
  dilate(edge, w, h, Math.round(72 / grid.cell));
  blur(edge, w, h, 2);
  blur(high, w, h, 1);
  const out = new Uint16Array(w * h * 4);
  for (let i = 0; i < time.length; i++) {
    out[i * 4] = half(Math.min(REACH, time[i]));
    out[i * 4 + 1] = half(high[i]);
    out[i * 4 + 2] = half(Math.max(0, depth[i]));
    out[i * 4 + 3] = half(edge[i]);
  }
  return out;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.load) self.postMessage({ grid: await load(data.load) });
    else {
      const field = solve(data.solve);
      self.postMessage({ field }, [field.buffer]);
    }
  } catch (error) {
    self.postMessage({ error: String(error?.message ?? error) });
  }
};
