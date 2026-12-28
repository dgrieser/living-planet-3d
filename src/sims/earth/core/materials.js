/**
 * The library of scanned surfaces (public/earth/materials, CC0; written by tools/earth-pipeline/steps/materials.py) as texture
 * arrays: one pair of arrays per set. Shared by the ground, the roads, the houses and the plants.
 */
import * as THREE from 'three/webgpu';
import { texture, uniformArray, vec2, vec3, int, max, sqrt, dot, float } from 'three/tsl';
import { createLayerPool } from './layers.js';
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
  let available = ctx.quality.materialSize <= 512 ? 4 : 8;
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
    const size = Math.min(set.size ?? 1024, ctx.quality.materialSize);
    const names = set.layers.filter((n) => set.materials[n]);
    const mips = Math.log2(size) + 1;
    const deferred = name !== 'ground';
    const options = { size, deferred, layers: names.length, mips, anisotropy: ctx.quality.anisotropy, wrap: THREE.RepeatWrapping };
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
      } finally {
        loading--;
      }
    })();
    const tile = uniformArray(info.map((m) => m.tile ?? 2), 'float');
    // (one array for both: the number of uniform buffers is limited)
    const means = uniformArray(info.map((m) => new THREE.Vector4(...(m.albedo ?? [0.2, 0.2, 0.2]), m.relief ?? 0)), 'vec4');
    const mean = { element: (i) => means.element(i).xyz };
    /** m – from the lowest to the highest point of the surface */
    const relief = { element: (i) => means.element(i).w };
    const entry = {
      albedo: albedo.texture, normal: normal.texture, names, info, ready, tile, mean, relief, size,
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
