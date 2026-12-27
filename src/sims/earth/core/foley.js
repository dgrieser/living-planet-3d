import { createEngineSound } from '../drive/audio.js';

// Eight isolated contacts per material, in padded half-second slots.
// Arm strokes use the final four 900 ms slots. Wading and landing in
// water share the same pool, with a deeper pitch for the landing.
const samples = { paving: 0, grass: 4, gravel: 8, sand: 12, wade: 16, splash: 16, wood: 20, deck: 24, swim: 28 };

export function createFoley(enabled) {
  let context, output, steps, loading;
  const pools = new Map();
  let motor, drive;
  const controller = new AbortController();
  function unlock() {
    if (!enabled || !window.AudioContext || controller.signal.aborted) return;
    try {
      if (!context) {
        context = new AudioContext();
        output = context.createGain();
        output.gain.value = 0.58;
        output.connect(context.destination);
      }
      if (context.state === 'suspended') context.resume().catch(() => {});
      if (!loading) {
        loading = fetch(new URL('./steps.mp3', import.meta.url), { signal: controller.signal })
          .then((response) => response.arrayBuffer()).then((data) => context.decodeAudioData(data))
          .then((buffer) => { steps = buffer; }).catch(() => { loading = null; });
      }
    } catch { /* Movement still works without browser audio. */ }
  }

  return {
    unlock,
    driving(active) {
      drive?.abort();
      motor?.dispose();
      drive = motor = null;
      if (!active) return;
      unlock();
      if (!context || !enabled) return;
      drive = new AbortController();
      createEngineSound(context, output, drive.signal).then((audio) => {
        if (audio) motor = audio;
      }).catch(() => {});
    },
    update(car, rough) { motor?.update(car, rough); },
    impact(kind, force) { motor?.impact(kind, force); },
    setEnabled(on) {
      enabled = on;
      if (on) unlock();
      if (output) output.gain.setTargetAtTime(on ? 0.58 : 0, context.currentTime, 0.012);
    },
    play(kind, force, side) {
      if (!enabled || !steps || context.state !== 'running') return;
      const start = samples[kind];
      const stroke = kind === 'swim';
      const duration = stroke ? 0.9 : 0.5;
      // Shuffle without replacement. Keep the last two contacts out of
      // the first draw of the next bag as well.
      let pool = pools.get(start);
      if (!pool) {
        pool = { slots: Array.from({ length: stroke ? 4 : 8 }, (_, i) => i), next: 0 };
        pools.set(start, pool);
      }
      const { slots, next } = pool;
      const choice = next + Math.floor(Math.random() * (slots.length - (next ? next : 2)));
      [slots[next], slots[choice]] = [slots[choice], slots[next]];
      pool.next = (next + 1) % slots.length;
      const source = context.createBufferSource();
      source.buffer = steps;
      const pitch = kind === 'splash' ? 0.77 : force > 1.3 ? 0.9 : 1 + side * 0.012;
      const rate = pitch + (Math.random() - 0.5) * 0.093;
      source.playbackRate.value = rate;

      const gain = context.createGain();
      const level = Math.min(1.32, force) * (0.45 + Math.random() * 0.095);
      const now = context.currentTime;
      const end = now + duration / rate;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(level, now + 0.009);
      gain.gain.setValueAtTime(level, end - 0.085);
      gain.gain.linearRampToValueAtTime(0, end);
      const pan = context.createStereoPanner();
      pan.pan.value = side * (stroke ? 0.26 : 0.083);
      source.connect(gain).connect(pan).connect(output);
      source.start(now, start + slots[next] * duration, duration);
      source.stop(end);
    },
    dispose() {
      this.driving(false);
      controller.abort();
      context?.close().catch(() => {});
    },
  };
}
