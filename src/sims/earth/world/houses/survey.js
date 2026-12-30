/** Stream a neighbourhood of local facade and roof atlases. Page 0 is always the regular material. */
import { detailTier, SURVEY_SIZE } from '../../core/quality.js';
import * as THREE from 'three/webgpu';
import { createLayerPool } from '../../core/layers.js';
import { createTileClient } from '../../data/tileClient.js';

export function createSurvey(ctx) {
  const survey = ctx.sources.survey;
  if (!survey?.pages?.length) return null;
  const capacity = { low: 6, medium: 12, high: 12, ultra: 12 }[detailTier(ctx.quality)] ?? 12;
  const pool = createLayerPool(ctx.renderer, { name: 'Skråfoto', deferred: true, size: SURVEY_SIZE, layers: capacity, srgb: true, mips: 2 });
  const client = createTileClient({ workers: 1, parallel: 2 });
  const pages = survey.pages.map(([name, x0, z0, x1, z1], i) => ({
    name, x0, z0, x1, z1, at: (i + 1) * 4, layer: -1, fade: 0, pending: false, failed: false, wanted: false,
  }));
  const rows = Math.ceil((pages.length + 1) / 256);
  const data = new Float32Array(rows * 256 * 4);
  const table = new THREE.DataTexture(data, 256, rows, THREE.RGBAFormat, THREE.FloatType);
  table.needsUpdate = true;
  let frame = 0;
  let idle = false;
  const active = new Set();
  // Keep decoded pages until the old owners have faded away. Count them
  // against the same three-job budget as in-flight requests.
  const ready = new Map();

  function load(page) {
    page.pending = true;
    client.request({
      source: { url: `${survey.base}atlas/${page.name}.webp` }, kind: 'photo', size: SURVEY_SIZE, priority: page.distance,
      stale: () => !page.wanted,
      done({ result, cancelled }) {
        page.pending = false;
        if (cancelled || !page.wanted) return;
        if (!result) { page.failed = true; return; }
        ready.set(page, result.levels.slice(0, 2));
      },
    });
  }

  return {
    table, texture: pool.texture,
    get idle() { return idle; },
    update(eye, height, dt) {
      frame++;
      const nearest = [];
      for (const p of pages) {
        const d = Math.hypot(Math.max(0, p.x0 - eye.x, eye.x - p.x1), Math.max(0, p.z0 - eye.z, eye.z - p.z1), height);
        p.distance = d - (p.wanted ? 14 : 0); // hysteresis at the edge of a full pool
        p.wanted = false;
        if (p.distance < 430 && !p.failed) nearest.push(p);
      }
      nearest.sort((a, b) => a.distance - b.distance);
      idle = true;
      for (const p of nearest.slice(0, capacity)) {
        p.wanted = true;
        if (p.layer >= 0) continue;
        idle = false;
        if (!p.pending && !ready.has(p) && client.pending + ready.size < 3) load(p);
      }
      for (const p of active) {
        const amount = ctx.state.fast ? 1 : dt / 0.4;
        const fade = p.wanted ? Math.min(1, p.fade + amount) : Math.max(0, p.fade - amount);
        if (fade > 0) pool.touch(p.layer, frame);
        if (fade !== p.fade) {
          data[p.at + 1] = p.fade = fade;
          table.needsUpdate = true;
        }
      }
      for (const [page, levels] of ready) {
        if (!page.wanted) { ready.delete(page); continue; }
        page.layer = pool.put(levels, frame, () => {
          active.delete(page);
          page.layer = -1;
          page.fade = 0;
          data[page.at + 1] = 0;
          table.needsUpdate = true;
        });
        if (page.layer < 0) continue;
        data[page.at] = page.layer;
        active.add(page);
        ready.delete(page);
      }
      client.pump();
      return active.size;
    },
    dispose() {
      ready.clear();
      client.dispose();
      table.dispose();
      pool.dispose();
    },
  };
}
