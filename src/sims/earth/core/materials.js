/**
 * The library of scanned surfaces (public/earth/materials, CC0; written by tools/earth-pipeline/steps/materials.py) as texture
 * arrays: one pair of arrays per set. Shared by the ground, the roads, the houses and the plants.
 */
import * as THREE from 'three/webgpu';
import { If, texture, uniformArray, vec2, vec3, int, max, min, sqrt, dot, float, fract, floor, mix, smoothstep, length } from 'three/tsl';
import { createLayerPool } from './layers.js';
import { highDetail, scanLayout } from './quality.js';
import { DATA_URL } from '../data/sources.js';

export async function createMaterials(ctx) {
  const base = `${DATA_URL}materials/`;
  let library = { sets: {} };
  try {
    const res = await fetch(`${base}materials.json`);
    if (res.ok) library = await res.json();
  } catch (error) {
    console.warn('earth materials:', error);
  }
  const sets = new Map();
  let loading = 0;
  // Bound decoded bitmaps across all sets, including during area switches.
  // At the initial orbital view only the ground shader uses a scan.
  // Keep the other sets as metadata until descent, well before any model
  // is visible. The same promises serve a direct start at street level.
  let approach;
  const descending = new Promise((resolve) => { approach = resolve; });
  const queue = [];
  let available = highDetail(ctx.quality) ? 8 : 4;
  /** ends the requests when the visitor leaves while pictures are on their way */
  const leaving = new AbortController();

  async function image(path, size) {
    const res = await fetch(base + path, { signal: leaving.signal });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    const blob = await res.blob();
    // no canvas on the way: it would premultiply the colours with the height in the alpha channel
    return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
  }

  /**
   * @param {string} name a set of materials.json ('ground', 'facade', 'roof', 'bark', …)
   * @returns {{ albedo, normal, index(material) → layer, tile, mean, sample, ready: Promise, info } | null}
   */
  function get(name) {
    if (sets.has(name)) return sets.get(name);
    const set = library.sets[name];
    if (!set) return null;
    const { size, names, slots, layers } = scanLayout(name, set, ctx.quality);
    const mips = Math.log2(size) + 1;
    const deferred = name !== 'ground';
    const options = { size, deferred, layers, mips, anisotropy: ctx.quality.anisotropy, wrap: THREE.RepeatWrapping };
    const albedo = createLayerPool(ctx.renderer, { name: `${name} albedo`, srgb: true, ...options });
    const normal = createLayerPool(ctx.renderer, { name: `${name} normal`, ...options });
    const info = names.map((n) => set.materials[n]);
    const gone = () => leaving.signal.aborted;
    const place = async (pool, layer, path) => {
      if (available) available--;
      else await new Promise((resume) => queue.push(resume));
      let picture = null;
      try {
        if (gone()) return;
        picture = await image(path, size);
        if (!gone()) pool.writeImage(layer, picture);
      } catch (error) {
        if (!gone()) console.warn(`earth materials ${name}:`, error);
      } finally {
        picture?.close();
        if (queue.length) queue.shift()();
        else available++;
      }
    };
    let loaded = false;
    const ready = (async () => {
      if (deferred) await descending;
      if (gone()) return;
      loading++;
      try {
        await Promise.all(names.flatMap((n, i) => {
          const m = set.materials[n];
          return [place(albedo, i, m.a), m.n && place(normal, i, m.n)];
        }));
        if (gone()) return;
        albedo.buildMips();
        normal.buildMips();
        loaded = true;
      } finally {
        loading--;
      }
    })();
    // Tile size, first high-resolution quadrant, fade. Keep the two existing
    // samplers: the ground fragment shader already uses all 16 bindings.
    const params = info.map((m) => new THREE.Vector3(m.tile ?? 2, -1, 0));
    const mapping = uniformArray(params, 'vec3');
    const tile = { element: (i) => mapping.element(i).x };
    const cache = Array.from({ length: slots }, (_, i) => ({ first: names.length + i * 4, layer: -1, busy: false }));
    const failed = new Set();

    async function promote(slot, layer) {
      slot.busy = true;
      slot.layer = layer;
      loading++;
      try {
        for (const [pool, path] of [[albedo, info[layer].a], [normal, info[layer].n]]) {
          const large = await image(path, size * 2);
          try {
            for (let k = 0; k < 4 && !gone(); k++) {
              const crop = await createImageBitmap(large, (k & 1) * size, (k >> 1) * size, size, size,
                { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
              try { if (!gone()) pool.writeImage(slot.first + k, crop); } finally { crop.close(); }
            }
          } finally { large.close(); }
          if (gone()) return;
        }
        params[layer].y = slot.first;
      } catch (error) {
        if (!gone()) console.warn('earth detail:', error);
        failed.add(layer);
        slot.layer = -1;
      } finally {
        slot.busy = false;
        loading--;
      }
    }

    // One upload at a time. Never reuse a slot while it can still be sampled.
    function focus(layers, dt) {
      if (!loaded || !slots || gone()) return;
      const wanted = layers.filter((i) => info[i]?.n && !failed.has(i)).slice(0, slots);
      const step = ctx.state.fast ? 1 : dt * 4;
      for (const slot of cache) {
        if (slot.busy || slot.layer < 0) continue;
        const p = params[slot.layer];
        p.z = THREE.MathUtils.clamp(p.z + (wanted.includes(slot.layer) ? step : -step), 0, 1);
        if (!p.z && !wanted.includes(slot.layer)) p.y = slot.layer = -1;
      }
      if (cache.some((slot) => slot.busy)) return;
      const free = cache.find((slot) => slot.layer < 0);
      const next = wanted.find((i) => !cache.some((slot) => slot.layer === i));
      if (free && next != null) promote(free, next);
    }
    // (one array for both: the number of uniform buffers is limited)
    const means = uniformArray(info.map((m) => new THREE.Vector4(...(m.albedo ?? [0.2, 0.2, 0.2]), m.relief ?? 0)), 'vec4');
    const mean = { element: (i) => means.element(i).xyz };
    /** m – from the lowest to the highest point of the surface */
    const relief = { element: (i) => means.element(i).w };
    const entry = {
      albedo: albedo.texture, normal: normal.texture, names, info, ready, tile, mean, relief, size, slots, focus,
      index: (n) => names.indexOf(n),
      /**
       * Samples a layer. `uv` in tiles (metres / tile size); pass `grad` = [dFdx(uv), dFdy(uv)] when uv jumps between pixels.
       * @returns {{ color, height, normal (tangent space, y = image up), roughness, ao }} nodes
       */
      sample(layer, uv, grad = null) {
        const at = (tex) => {
          const t = texture(tex, uv).depth(int(layer));
          return (grad ? t.grad(grad[0], grad[1]) : t).toVar();
        };
        const a = at(albedo.texture);
        const n = at(normal.texture);
        if (slots && grad) {
          const detail = mapping.element(int(layer)).toVar();
          const footprint = max(length(grad[0]), length(grad[1])).mul(size * 2).toVar();
          If(detail.z.greaterThan(0).and(footprint.lessThan(2)), () => {
            const q = floor(fract(uv).mul(2)).toVar();
            const p = fract(uv.mul(2)).toVar();
            // The high-resolution level adds detail only under magnification.
            // Fall back to the continuous base at the edges of each quadrant.
            const border = min(p, p.oneMinus()).mul(size);
            const weight = detail.z.mul(smoothstep(0.5, 2, min(border.x, border.y))).mul(smoothstep(0.7, 2, footprint).oneMinus());
            const k = int(detail.y.add(q.x).add(q.y.mul(2)));
            a.assign(mix(a, texture(albedo.texture, p).depth(k).level(0), weight));
            n.assign(mix(n, texture(normal.texture, p).depth(k).level(0), weight));
          });
        }
        const xy = n.rg.mul(2).sub(1);
        return { color: a.rgb, height: a.a.sub(0.06).div(0.94), normal: vec3(xy, sqrt(max(0.05, float(1).sub(dot(xy, xy))))), roughness: n.b, ao: n.a };
      },
      /** Only the height, 0 … 1. */
      heightAt: (layer, uv, grad) => texture(albedo.texture, uv).depth(int(layer)).grad(grad[0], grad[1]).a.sub(0.06).div(0.94),
      dispose() { albedo.dispose(); normal.dispose(); },
    };
    sets.set(name, entry);
    return entry;
  }

  return {
    get, library, base,
    approach() {
      approach?.();
      approach = null;
    },
    /** false while textures are loading */
    get idle() { return loading === 0; },
    dispose() {
      leaving.abort();
      approach?.();
      for (const s of sets.values()) s.dispose();
    },
  };
}
/** Rotates a tile coordinate by a per-tile angle; for breaking up repetition. */
export const rotate2 = (p, c, s) => vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
