/** A small, per-visit head start for both flights from orbit. No second renderer or GPU pools. */
import { createFrame, lonLatToTile } from '../core/frame.js';
import { PLACES } from '../model/moments.js';
import { AREA_IDS, createSources } from './sources.js';
import { createTileClient } from './tileClient.js';

export function createDestinations() {
  const sources = new Map();
  const leaving = new AbortController();
  const { signal } = leaving;
  let client;

  function get(area) {
    if (!sources.has(area)) sources.set(area, createSources(area));
    return sources.get(area);
  }

  // Object workers fetch these same URLs on descent. Only the HTTP cache
  // holds them, still compressed. Keep at most one speculative fetch in flight.
  async function objects(id, active) {
    const { base, area, survey } = await get(id);
    const { lat, lon } = PLACES[id][0];
    const [x, , z] = createFrame(area.origin.lat, area.origin.lon).fromLonLat(lon, lat);
    const key = `${Math.floor(x / area.chunkSize)}_${Math.floor(z / area.chunkSize)}`;
    const files = ['roads', 'buildings', 'trees'].map((kind) => {
      const local = kind === 'trees' ? survey?.trees.has(key) : kind === 'buildings' && survey?.buildings?.[key] != null;
      return `${local ? survey.base : base}${kind}/${key}.bin.gz`;
    });
    if (id !== active) files.push(...['props.bin.gz', 'water.bin.gz'].map((file) => base + file));
    for (const url of files) {
      if (signal.aborted) return;
      try {
        const response = await fetch(url, { signal, priority: 'low' });
        if (response.ok) await response.blob();
      } catch { /* Optional. The foreground loader can retry. */ }
    }
  }

  async function warmObjects(ids, active) {
    for (const id of ids) {
      if (signal.aborted) return;
      await objects(id, active);
    }
  }

  async function start(active) {
    const connection = navigator.connection;
    if (signal.aborted || connection?.saveData || /2g/.test(connection?.effectiveType)) return;
    const ids = [active, ...AREA_IDS.filter((id) => id !== active)];
    const areas = await Promise.all(ids.map(get));
    if (signal.aborted) return;
    warmObjects(ids, active).catch(() => {});
    // Decode the centre tile at two scales in one worker. Range requests
    // aren't reliably cached. Retain the transferred arrays until first use
    // (under 10 MiB total), independent of which area engine opens next.
    const jobs = [];
    for (const z of [13, 17]) {
      areas.forEach((source, i) => {
        const { lat, lon } = PLACES[ids[i]][0];
        const [x, y] = lonLatToTile(lon, lat, z).map(Math.floor);
        for (const kind of z === 13 ? ['height', 'photo'] : ['height', 'photo', 'cover']) {
          const tile = source[kind](z, x, y);
          if (!tile?.archives && !tile?.fallback) continue;
          jobs.push({ source: tile, kind, z, x, y, size: 512, cache: source.preloaded });
        }
      });
    }
    client = createTileClient({ workers: 1, parallel: 1 });
    const next = () => {
      const job = jobs.shift();
      if (!job) { client.dispose(); client = null; return; }
      client.request({
        ...job, priority: 0, stale: () => signal.aborted,
        done({ result }) {
          if (result) job.cache.set(`${job.kind}/${job.z}/${job.x}/${job.y}`, result);
          next();
        },
      });
      client.pump();
    };
    next();
  }

  return {
    get,
    start,
    dispose() {
      leaving.abort();
      client?.dispose();
      sources.clear();
    },
  };
}
