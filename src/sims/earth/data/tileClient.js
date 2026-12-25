/** Runs tile jobs in a few workers: most urgent first, a bounded number at a time per server – a slow one must not hold up the others. */
const laneOf = (job) => (job.source.archives ? 'own' : job.source.url.slice(8, 40));

export function createTileClient({ workers = Math.min(6, Math.max(2, (navigator.hardwareConcurrency ?? 4) - 3)), parallel = 10 } = {}) {
  const lanes = new Map(); // server → jobs running
  const pool = Array.from({ length: workers }, () => new Worker(new URL('./tileWorker.js', import.meta.url), { type: 'module' }));
  const waiting = [];
  const running = new Map();
  let nextId = 1;
  let disposed = false;

  for (const worker of pool) {
    worker.onmessage = ({ data }) => {
      const job = running.get(data.id);
      running.delete(data.id);
      if (job) lanes.set(laneOf(job), lanes.get(laneOf(job)) - 1);
      if (job && !disposed) job.done(data.error ? { error: data.error } : { result: data.result });
    };
  }

  return {
    get pending() { return waiting.length + running.size; },
    get waiting() { return waiting.length; },
    /** @param {object} job { kind, source, z, x, y, size?, priority, done({ result | error }) } lower priority = sooner */
    request(job) {
      waiting.push(job);
      return job;
    },
    cancel(job) {
      const i = waiting.indexOf(job);
      if (i >= 0) waiting.splice(i, 1);
      return i >= 0;
    },
    /** Starts jobs; call once per frame after the priorities were refreshed. */
    pump() {
      if (!waiting.length) return;
      waiting.sort((a, b) => a.priority - b.priority);
      for (let i = 0; i < waiting.length; i++) {
        const job = waiting[i];
        const lane = laneOf(job);
        const count = lanes.get(lane) ?? 0;
        if (count >= parallel) continue;
        lanes.set(lane, count + 1);
        waiting.splice(i--, 1);
        const id = nextId++;
        running.set(id, job);
        const { kind, source, z, x, y, size } = job;
        pool[id % pool.length].postMessage({ id, kind, source, z, x, y, size });
      }
    },
    dispose() {
      disposed = true;
      for (const w of pool) w.terminate();
      waiting.length = 0;
      running.clear();
    },
  };
}
