/**
 * The shore field as a texture for the water's shaders: x time a wave still needs to the shore (s), y wave height there (m),
 * z smoothed depth (m), w height of the surf that reaches the nearest beach (m). Computed in a worker whenever the tide or the
 * waves have changed noticeably.
 */
import * as THREE from 'three/webgpu';
import { Fn, floor, fract, length, max, min, renderGroup, texture, uniform, vec2, vec4 } from 'three/tsl';
import { highDetail } from '../../core/quality.js';

/** the swell of the open North Sea that always arrives from the west-north-west, as a share of the local waves */
const SWELL = { x: 0.95, z: 0.31, share: 0.45, least: 0.18 };
const REST = 1.5; // s between two solutions

export function createShore(ctx) {
  const { sources, area, quality, env } = ctx;
  const start = new THREE.DataTexture(new Uint16Array([0x57f0, 0, 0x4900, 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType); // 127 s, 10 m
  start.magFilter = THREE.LinearFilter; // the sampler made for the first texture may stay in use for all later ones
  start.minFilter = THREE.LinearFilter;
  start.needsUpdate = true;
  const field = texture(start);
  /** x, z of the grid's corner in the drawing frame, 1 / its size */
  const box = uniform(new THREE.Vector4(0, 0, 1e-6, 1e-6)).setGroup(renderGroup);
  const texels = uniform(new THREE.Vector2(1, 1)).setGroup(renderGroup);
  const ready = uniform(0).setGroup(renderGroup);

  let grid = null;
  let busy = true;
  let failed = false;
  let last = null;
  let rest = 0;
  const worker = new Worker(new URL('./shoreWorker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    busy = false;
    if (data.error) {
      failed = true;
      console.warn('earth shore:', data.error);
    } else if (data.grid) {
      grid = data.grid;
      texels.value.set(grid.w, grid.h);
    } else {
      const next = new THREE.DataTexture(data.field, grid.w, grid.h, THREE.RGBAFormat, THREE.HalfFloatType);
      next.magFilter = THREE.LinearFilter;
      next.minFilter = THREE.LinearFilter;
      next.name = 'shore field';
      next.needsUpdate = true;
      field.value.dispose();
      field.value = next;
      ready.value = 1;
    }
  };
  worker.postMessage({ load: { url: sources.height(13, area.tiles13.x0, area.tiles13.y0)?.archives[0], origin: area.origin, tiles: area.tiles13, cell: highDetail(quality) ? 16 : 24 } });

  const uvOf = (xz) => xz.sub(box.xy).mul(box.zw);
  return {
    ready,
    get idle() { return failed || (!busy && !!last); },
    /** The field at a drawing-frame position. */
    at: (xz) => field.sample(uvOf(xz)).level(0),
    /** Signed distance to the edge of the field in metres, negative inside. */
    edgeDistance: (xz) => {
      const uv = uvOf(xz);
      const d = max(uv.negate(), uv.sub(1)).div(box.zw).toVar();
      return length(max(d, 0)).add(min(max(d.x, d.y), 0));
    },
    /** The same through a cubic B-spline (four taps): smooth lines of surf, also between the 16 m cells. */
    smooth: Fn(([xz]) => {
      const p = uvOf(xz).mul(texels).sub(0.5).toVar();
      const i = floor(p).toVar();
      const f = fract(p).toVar();
      const g = f.oneMinus().toVar();
      const w0 = g.mul(g).mul(g).div(6).toVar();
      const w3 = f.mul(f).mul(f).div(6).toVar();
      const w1 = f.mul(f).mul(f.sub(2)).mul(0.5).add(2 / 3).toVar();
      const w2 = vec2(1).sub(w0).sub(w1).sub(w3).toVar();
      const a = w0.add(w1).toVar();
      const b = w2.add(w3).toVar();
      const lo = i.sub(0.5).add(w1.div(a)).div(texels).toVar();
      const hi = i.add(1.5).add(w3.div(b)).div(texels).toVar();
      const tap = (x, y) => field.sample(vec2(x, y)).level(0);
      return vec4(tap(lo.x, lo.y).mul(a.x.mul(a.y)).add(tap(hi.x, lo.y).mul(b.x.mul(a.y))).add(tap(lo.x, hi.y).mul(a.x.mul(b.y))).add(tap(hi.x, hi.y).mul(b.x.mul(b.y))));
    }),
    update({ dt, anchor }) {
      if (!grid) return;
      box.value.set(grid.x0 - anchor.x, grid.z0 - anchor.z, 1 / (grid.w * grid.cell), 1 / (grid.h * grid.cell));
      rest -= dt;
      if (busy || rest > 0) return;
      const level = env.seaLevel.value;
      const height = env.waveHeight.value;
      const { x, y: z } = env.waveDir.value;
      if (last && Math.abs(level - last.level) < 0.04 && Math.abs(height / last.height - 1) < 0.07 && x * last.x + z * last.z > 0.985) return;
      last = { level, height, x, z };
      busy = true;
      rest = REST;
      worker.postMessage({ solve: { level, waves: [{ height, x, z }, { height: Math.max(SWELL.least, height * SWELL.share), x: SWELL.x, z: SWELL.z }] } });
    },
    dispose() {
      worker.terminate();
      field.value.dispose();
    },
  };
}
