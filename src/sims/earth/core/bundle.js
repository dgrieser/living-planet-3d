/**
 * Reader of the LPB container (gzip of a JSON header + named typed arrays), the format of every baked object
 * product. Writer: tools/earth-pipeline/lp/bundle.py. Works in the page, in workers and in Node.
 */
const TYPES = { u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i16: Int16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array };

/** @param {ArrayBuffer} buffer uncompressed bundle  @returns {{ meta: object, data: Record<string, ArrayBufferView> }} */
export function parseBundle(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, false) !== 0x4c504231) throw new Error('not an LPB bundle');
  const headLength = view.getUint32(4, true);
  const { sections, ...meta } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, headLength)));
  const data = {};
  for (const [name, s] of Object.entries(sections)) data[name] = new TYPES[s.type](buffer, 8 + headLength + s.offset, s.length);
  return { meta, data };
}

/** Gunzips unless the server already did (some hosts serve .gz files with Content-Encoding: gzip). */
export async function gunzip(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

/** Fetches and parses a bundle; null when the file does not exist (an empty chunk). */
export async function loadBundle(url, { signal } = {}) {
  const res = await fetch(url, { signal });
  // dev servers answer a missing file with index.html
  if (res.status === 404 || (res.headers.get('content-type') ?? '').includes('text/html')) return null;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return parseBundle(await gunzip(await res.arrayBuffer()));
}
