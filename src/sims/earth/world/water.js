/**
 * Water: the sea with its waves and surf (water/sea.js), the inland waters (water/inland.js), and what both share – the wave
 * textures, the light at the surface, the foam.
 */
import { createWaves } from './water/waves.js';
import { createShore } from './water/shore.js';
import { createFoam } from './water/foam.js';
import { createOptics } from './water/optics.js';
import { createSea } from './water/sea.js';
import { createInland } from './water/inland.js';

export async function create(ctx) {
  const { env, state } = ctx;
  const maritime = ctx.areaId === 'fanoe';
  const waves = createWaves(ctx);
  const foam = createFoam(ctx);
  const optics = createOptics(ctx);
  const shore = maritime ? createShore(ctx) : null;
  const sea = maritime ? createSea(ctx, { waves, shore, foam, optics }) : null;
  let inland = null;
  let loading = false;
  const leaving = new AbortController();
  async function loadInland() {
    loading = true;
    try {
      const made = await createInland(ctx, { waves, foam, optics, signal: leaving.signal });
      if (leaving.signal.aborted) made?.dispose();
      else inland = made;
    } catch (error) {
      if (!leaving.signal.aborted) console.warn('earth inland water:', error);
    } finally {
      loading = false;
    }
  }
  let requested = false;

  return {
    get inland() { return inland; },
    sea, waves, shore,
    get idle() { return !loading && (!shore || shore.idle); },
    update(tick) {
      // Start well before the 14 km draw distance. An orbit-only visit
      // never needs the local river and lake mesh.
      if (!requested && tick.height < 2e6) {
        requested = true;
        loadInland();
      }
      const wind = env.wind.value;
      const dt = tick.dt * state.timeScale;
      const speed = Math.max(0.01, wind.length());
      const direction = maritime ? env.waveDir.value : { x: wind.x / speed, y: wind.y / speed };
      waves.setAnchor(tick.anchor);
      inland?.update(tick);
      const ocean = sea?.meshes.some((mesh) => mesh.visible);
      const ripples = ocean || inland?.group.children.some((mesh) => mesh.visible);
      waves.update({ dt, cut: tick.cut, ocean, ripples }, { height: Math.max(0.05, env.waveHeight.value), wind: speed, dirX: direction.x, dirZ: direction.y });
      shore?.update({ dt: tick.dt, anchor: tick.anchor });
      sea?.update({ dt, height: tick.height, cut: tick.cut });
    },
    dispose() {
      leaving.abort();
      inland?.dispose();
      waves.dispose();
      foam.dispose();
      optics.dispose();
      shore?.dispose();
    },
  };
}
