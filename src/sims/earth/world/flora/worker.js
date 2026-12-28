/** Grows tree models and prepares the chunks of the tree inventory off the main thread. */
import { loadBundle } from '../../core/bundle.js';
import { BIN, FLAGS, MODELS, pickModel } from './species.js';
import { growTree, randomOf } from './grow.js';

const CHUNK = 1024;
const BINS = CHUNK / BIN;
const NEIGHBOUR = 9; // m

/** Counts the neighbours of every tree: trees in a closed stand have bare trunks and high crowns. */
function crowding(n, x, z, height, radius) {
  const size = 8;
  const cells = CHUNK / size;
  const start = new Uint32Array(cells * cells + 1);
  const cellOf = (i) => Math.min(cells - 1, Math.floor(z[i] / size)) * cells + Math.min(cells - 1, Math.floor(x[i] / size));
  for (let i = 0; i < n; i++) start[cellOf(i) + 1]++;
  for (let c = 0; c < cells * cells; c++) start[c + 1] += start[c];
  const fill = start.slice();
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[fill[cellOf(i)]++] = i;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(x[i] / size);
    const cz = Math.floor(z[i] / size);
    let sum = 0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const a = cx + dx;
        const b = cz + dz;
        if (a < 0 || b < 0 || a >= cells || b >= cells) continue;
        const c = b * cells + a;
        for (let k = start[c]; k < start[c + 1]; k++) {
          const j = order[k];
          if (j === i || height[j] < height[i] * 0.55) continue;
          const d = Math.hypot(x[j] - x[i], z[j] - z[i]);
          const reach = Math.max(NEIGHBOUR, radius[i] + radius[j] + 2);
          if (d < reach) sum += Math.min(1.4, radius[j] / 3.5) * (1 - 0.5 * (d / reach));
        }
      }
    }
    // the neighbours beyond the edge of the chunk are unknown: assume more of the same
    const seen = Math.min(1, (Math.min(x[i], NEIGHBOUR) + Math.min(CHUNK - x[i], NEIGHBOUR)) / (2 * NEIGHBOUR)) * Math.min(1, (Math.min(z[i], NEIGHBOUR) + Math.min(CHUNK - z[i], NEIGHBOUR)) / (2 * NEIGHBOUR));
    out[i] = Math.min(1, sum / seen / 3.4);
  }
  return out;
}

async function chunk({ url, local, area, cx, cz }) {
  const bundle = (local && await loadBundle(local).catch(() => null)) || await loadBundle(url);
  if (!bundle) return null;
  const { tx, tz, ty, tHeight, tRadius, tSpecies, tFlags, tTint } = bundle.data;
  let n = tx.length;
  const x = Float32Array.from(tx, (v) => v / 64);
  const z = Float32Array.from(tz, (v) => v / 64);
  const height = Float32Array.from(tHeight, (v) => Math.max(0.6, v * 0.2));
  const radius = Float32Array.from(tRadius, (v) => Math.max(0.3, v * 0.1));
  const crowd = crowding(n, x, z, height, radius);
  const rng = randomOf((cx * 73856093) ^ (cz * 19349663));
  // any beginning of the list is spread over the whole chunk, large trees a little earlier: distant chunks draw only a part
  const random = Float32Array.from({ length: n }, rng);
  let order = Uint32Array.from({ length: n }, (_, i) => i);
  const priority = Float32Array.from({ length: n }, (_, i) => random[i] - height[i] * 0.02);
  order.sort((a, b) => priority[a] - priority[b]);

  // Two canopy detections are the lintel of the pirate golf gate.
  // Remove them from the inventory before rendering and collision share it.
  if (area === 'fanoe' && cx === -1 && cz === -4) {
    order = order.filter((i) => Math.hypot(x[i] - CHUNK + 782.55, z[i] - 4 * CHUNK + 3390.47) > 2.45);
    n = order.length;
  }
  // Playground equipment can also register as crowns in the survey.
  if (area === 'fanoe' && cx === -1 && cz === -5) {
    order = order.filter((i) => {
      const u = x[i] - CHUNK, v = z[i] - 5 * CHUNK;
      if (u > -936.8 && u < -920.65 && v > -4378.6 && v < -4365) return false;
      return Math.hypot(u + 927.9, v + 4350.4) > 3.28;
    });
    n = order.length;
  }
  // Keep the new north-east stair clear of the low pine at its lip.
  if (area === 'fanoe' && cx === 0 && cz === 1) {
    order = order.filter((i) => Math.hypot(x[i] - 348.22, z[i] + CHUNK - 1353.3) > 0.45);
    n = order.length;
  }
  if (area === 'fanoe' && cx === 1 && cz === 2) {
    order = order.filter((i) => height[i] > 2 || Math.abs(x[i] + CHUNK - 1274.5) > 1.4 || Math.abs(z[i] + 2 * CHUNK - 2137) > 4.5);
    n = order.length;
  }
  // Signal mast mistaken for two willows, and the hand-modelled
  // spreading roadside pine below the Kikkebjerg lookout.
  if (area === 'fanoe' && cx === -1 && cz === -6) {
    order = order.filter((i) => {
      const u = x[i] - CHUNK, v = z[i] - 6 * CHUNK;
      return Math.hypot(u + 683.5, v + 5687) > 2.4 && Math.hypot(u + 651.33, v + 5668.14) > 3.8;
    });
    n = order.length;
  }
  const data = new Float32Array(n * 8);
  const used = new Set();
  let top = -Infinity;
  let bottom = Infinity;
  for (let k = 0; k < n; k++) {
    const i = order[k];
    const y = ty[i] / 32;
    const own = (random[i] * 7919) % 1;
    const model = pickModel(tSpecies[i], height[i], radius[i], (tFlags[i] & FLAGS.urban) ? crowd[i] * 0.4 : crowd[i], own);
    used.add(model.index);
    const timing = Math.floor(((random[i] * 104729) % 1) * 8);
    const rank = Math.floor((k / n) * 255);
    data.set([
      x[i], y, z[i], height[i],
      radius[i], model.index * 32 + tSpecies[i], timing + Math.floor(own * 255) * 8 + rank * 2048, tTint[i] + Math.round(crowd[i] * 255) * 256,
    ], k * 8);
    top = Math.max(top, y + height[i]);
    bottom = Math.min(bottom, y);
  }
  // trees by square, for the ones drawn as grown models and for lookups
  const start = new Uint32Array(BINS * BINS + 1);
  const binOf = (k) => Math.min(BINS - 1, Math.floor(data[k * 8 + 2] / BIN)) * BINS + Math.min(BINS - 1, Math.floor(data[k * 8] / BIN));
  for (let k = 0; k < n; k++) start[binOf(k) + 1]++;
  for (let b = 0; b < BINS * BINS; b++) start[b + 1] += start[b];
  const fill = start.slice();
  const items = new Uint32Array(n);
  for (let k = 0; k < n; k++) items[fill[binOf(k)]++] = k;
  return { count: n, data, start, items, top, bottom, models: [...used] };
}

self.onmessage = async ({ data: job }) => {
  try {
    const result = job.kind === 'model' ? growTree(MODELS[job.index].spec, 1009 + job.index * 7717, job.limits) : await chunk(job);
    const buffers = result ? Object.values(result).filter(ArrayBuffer.isView).map((v) => v.buffer) : [];
    self.postMessage({ id: job.id, result }, buffers);
  } catch (error) {
    self.postMessage({ id: job.id, error: String(error?.stack ?? error) });
  }
};
