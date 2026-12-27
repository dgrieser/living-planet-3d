/** A small diesel heard through the bulkhead. Crossfade between idle and
 * load as the gearbox changes the crank speed. Tyres follow road speed. */
export async function createEngineSound(context, output, signal) {
  const data = await fetch(new URL('./motor.mp3', import.meta.url), { signal }).then((response) => response.arrayBuffer());
  const buffer = await context.decodeAudioData(data);
  if (signal.aborted) return null;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1400;
  filter.Q.value = 0.1;
  filter.connect(output);
  const sources = new Set();

  function source(offset, length, volume, loop = false) {
    const node = context.createBufferSource();
    node.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = volume;
    node.connect(gain).connect(offset < 8 ? filter : output);
    sources.add(node);
    node.onended = () => sources.delete(node);
    if (loop) {
      node.loop = true;
      node.loopStart = offset;
      node.loopEnd = offset + length;
      node.start(0, offset);
    } else node.start(0, offset, length);
    return (v, rate) => {
      gain.gain.setTargetAtTime(v, context.currentTime, 0.06);
      node.playbackRate.setTargetAtTime(rate, context.currentTime, 0.04);
    };
  }
  const idle = source(0, 4, 0, true);
  const engine = source(4, 4, 0, true);
  const road = source(8, 4, 0, true);
  const gravel = source(12, 2, 0, true);
  source(14, 1.8, 0.38);
  const start = context.currentTime;
  return {
    update(car, rough) {
      const { rpm, speed, load } = car;
      const revs = Math.min(1, Math.max(0, (rpm - 850) / 1350));
      const moving = Math.min(1, Math.abs(speed) / 23);
      const running = Math.min(1, Math.max(0, (context.currentTime - start - 0.67) * 2)) + load;
      idle((0.42 - 0.33 * revs) * Math.min(1, running), Math.min(2.15, rpm / 835));
      engine((0.18 + load * 0.25) * revs, rpm / 2490);
      road(0.35 * moving, 0.6 + moving * 0.55);
      gravel(rough * Math.min(0.25, moving * 0.6), 0.7 + moving);
      filter.frequency.setTargetAtTime(930 + 870 * load, context.currentTime, 0.15);
    },
    impact(kind, force) {
      if (kind === 'metal') source(17.8, 1.2, force);
      else source(kind === 'wall' ? 15.8 : 16.8, 1, force);
    },
    dispose() {
      for (const node of sources) node.stop();
      filter.disconnect();
    },
  };
}
