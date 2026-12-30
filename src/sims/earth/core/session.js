/**
 * One visit to an area: its engine with the parts of the world, the camera controls and the water level. The clock and
 * the visitor's choices live longer than that and are handed in.
 */
import { t, formatNumber } from '../../../lib/i18n.js';
import { createEngine, disposeResources } from './engine.js';
import { createControls } from './controls.js';
import { createFanoeWater } from '../data/fanoeWater.js';

/** m – the sea withdraws from the flats and the channels between the islands */
const DRAINED = -60;
/** s – how fast the sea follows: the tide at once, a hand on the slider or the plug more slowly */
const FOLLOW = { tide: 0.35, set: 0.5, drained: 1.6 };

/**
 * @param {object} opts
 * @param {HTMLElement} opts.container
 * @param {string} opts.area
 * @param {Promise<object>} opts.sources  area data shared with the preload worker
 * @param {string} opts.quality
 * @param {boolean} opts.forceWebGL
 * @param {Array<[string, () => Promise<{ create: Function }>]>} opts.parts  modules in the order they are created
 * @param {object} opts.clock  model/clock.js
 * @param {{ water: 'tide'|'set'|'drained', waterLevel: number }} opts.state
 * @param {object} opts.controls  options of createControls()
 * @param {() => boolean} opts.cancelled  true when nobody waits for the result any more
 * @param {(share: number, stage: string) => void} opts.onProgress
 * @param {(tick: object) => void} opts.onBefore  start of a frame, before the camera moves
 * @param {(tick: object) => void} opts.onFrame  the camera of the frame is set
 * @param {(error: Error) => void} opts.onError  the picture stopped for good
 * @param {(source: string, error: Error) => void} opts.onDiagnostic  recoverable module and frame failures
 * @returns {Promise<object|null>} null when cancelled
 */
export async function createSession({ container, area, sources, quality, forceWebGL, parts, clock, state, controls: controlOptions, cancelled, onProgress, onBefore, onFrame, onError, onDiagnostic }) {
  onProgress(0.06, 'engine');
  // Fetch code concurrently with device setup, still installing modules in dependency order.
  const loading = parts.map(([, load]) => load().catch((error) => ({ error })));
  const engine = await createEngine({ container, area, sources, quality, forceWebGL, onError, onDiagnostic });
  if (cancelled()) {
    engine.dispose();
    return null;
  }
  engine.renderer.onDeviceLost = (info) => onError(new Error(`${info.api} device lost: ${info.message}`));
  engine.i18n = { t, formatNumber };
  const controls = createControls(engine, controlOptions);
  const water = area === 'fanoe' ? createFanoeWater({}) : null;
  const { env } = engine;
  const date = new Date(clock.simTime);
  engine.state.date = date;

  function followSea(tick) {
    if (!water) return;
    const ms = clock.simTime;
    water.update(ms, { allowFetch: clock.effectiveRate <= 3600 });
    const wanted = state.water === 'tide' ? water.level(ms).level : state.water === 'drained' ? DRAINED : state.waterLevel;
    const k = tick.cut ? 1 : 1 - Math.exp(-tick.dt / FOLLOW[state.water]);
    env.seaLevel.value += (wanted - env.seaLevel.value) * k;
  }

  await engine.add(() => ({
    before(tick) {
      // Auto and a manual setting can resolve to the same resident tier.
      engine.state.adaptive = state.quality === 'auto';
      if (engine.state.date !== date) {
        // somebody set another date (captures): the clock follows and stands still
        clock.setTime(+engine.state.date);
        clock.setPlaying(false);
      }
      onBefore(tick);
      tick.mode = controls.mode;
      tick.flying = controls.flying;
      clock.tick(tick.dt);
      date.setTime(clock.simTime);
      engine.state.date = tick.date = date;
      followSea(tick);
    },
    update: onFrame,
  }));

  const modules = {};
  engine.modules = modules;
  for (const [i, [name]] of parts.entries()) {
    onProgress(0.3 + 0.3 * (i / parts.length), 'world');
    try {
      const part = await loading[i];
      if (part.error) throw part.error;
      modules[name] = await engine.add(part.create);
    } catch (error) {
      onDiagnostic?.(name, error);
      console.error(`earth module ${name}:`, error);
    }
    if (cancelled()) break;
  }

  // Weather sets local time. Move the ferries before their passengers
  // and read the resulting camera pose in the same frame.
  if (modules.landmarks?.sail) await engine.add(() => ({ before: modules.landmarks.sail }));
  await engine.add(() => ({ before: controls.before }));

  const session = {
    area, engine, modules, controls, water,
    /** Is everything around the camera loaded? */
    get idle() {
      return engine.terrain.idle && engine.materials.idle && Object.values(modules).every((m) => m?.idle !== false);
    },
    dispose() {
      disposeResources([controls, water, engine], onDiagnostic);
    },
  };
  if (cancelled()) {
    session.dispose();
    return null;
  }
  return session;
}
