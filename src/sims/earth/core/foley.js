import { createEngineSound } from '../drive/audio.js';

// Four recordings per surface. Half-second slots for shoes and splashes,
// followed by four 900 ms strokes. A little pan follows the planted foot.
const samples = { paving: 0, grass: 2, sand: 4, gravel: 6, wade: 8, splash: 8, swim: 10 };

export function createFoley(enabled) {
  let context, output, steps, loading;
  let previous = -1;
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
      previous = (previous + 1 + Math.floor(Math.random() * 3)) % 4;
      const duration = kind === 'swim' ? 0.9 : 0.5;
      const source = context.createBufferSource();
      source.buffer = steps;
      source.playbackRate.value = (kind === 'splash' ? 0.74 : 0.96) + 0.09 * Math.random();
      const gain = context.createGain();
      gain.gain.value = force * (kind === 'sand' || kind === 'grass' ? 0.46 : 0.76);
      const pan = context.createStereoPanner();
      pan.pan.value = side * (kind === 'swim' ? 0.3 : 0.105);
      source.connect(gain).connect(pan).connect(output);
      source.start(0, samples[kind] + previous * duration, duration);
    },
    dispose() {
      this.driving(false);
      controller.abort();
      context?.close().catch(() => {});
    },
  };
}
