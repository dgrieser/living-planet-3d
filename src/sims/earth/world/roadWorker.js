/** Fetch, inflate and unpack road meshes away from the render thread. */
import { loadBundle } from '../core/bundle.js';

/**
 * Bundle → geometry; interleaved so that few vertex buffers are bound. A vertex is stored as the difference to the corner
 * before its first use in the index, in planes of bytes.
 */
function decode({ meta, data }) {
  const n = meta.vertices;
  const m = meta.triangles * 3;
  const index = n < 65536 ? new Uint16Array(m) : new Uint32Array(m);
  const before = new Uint32Array(n);
  for (let i = 0, next = 0; i < m; i++) {
    const back = data.index[i] | data.index[m + i] << 8 | data.index[2 * m + i] << 16;
    index[i] = next - back;
    if (back === 0) before[next++] = i ? index[i - 1] : 0;
  }
  const floats = new Float32Array(n * 6);
  const { place, look } = data;
  const whole = new Int32Array(n);
  for (let c = 0; c < 6; c++) {
    const [lo, mid, hi] = [c * 3 * n, (c * 3 + 1) * n, (c * 3 + 2) * n];
    const unit = 1 / 256 / meta.scale[c];
    whole[0] = 0; // in the upper three bytes, so that the sums wrap like the writer's 24 bits
    for (let i = 0; i < n; i++) {
      whole[i] = whole[before[i]] + (place[lo + i] << 8 | place[mid + i] << 16 | place[hi + i] << 24);
      floats[i * 6 + c] = whole[i] * unit;
    }
  }
  const bytes = new Uint8Array(n * 12);
  for (let c = 0; c < 9; c++) {
    const at = c < 3 ? c : c < 5 ? c + 1 : c + 3; // normal, material and marking, edge: each starts at a multiple of 4
    for (let i = 0; i < n; i++) bytes[i * 12 + at] = (i ? bytes[before[i] * 12 + at] : 0) + look[c * n + i];
  }
  let low = Infinity;
  let high = -Infinity;
  for (let i = 1; i < floats.length; i += 6) {
    if (floats[i] < low) low = floats[i];
    if (floats[i] > high) high = floats[i];
  }
  return { meta, index, floats, bytes, low, high };
}

const pending = new Map();
self.onmessage = async ({ data: { id, url } }) => {
  if (!url) {
    pending.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  pending.set(id, controller);
  try {
    const bundle = await loadBundle(url, { signal: controller.signal });
    const result = bundle?.meta.version === 3 ? decode(bundle) : null;
    self.postMessage({ id, result }, result ? [result.index.buffer, result.floats.buffer, result.bytes.buffer] : []);
  } catch (error) {
    if (!controller.signal.aborted) self.postMessage({ id, error: String(error) });
  } finally {
    pending.delete(id);
  }
};
