// These limits apply to the HDR scene. Labels and controls stay at the
// display resolution even when the scene uses temporal or spatial upscaling.
export const GRAPHICS_IDS = ['auto', 'eco', 'medium', 'high'];
const presets = {
  eco: { pixels: 600000, samples: 0, glare: 145000, interval: 1000 / 30 - 1 },
  medium: { pixels: 1250000, samples: 2, glare: 230000, interval: 1000 / 60 - 1 },
  high: { pixels: Infinity, samples: 4, glare: 324000, interval: 10.5 },
};

export function graphicsBudget(id, {
  coarse = globalThis.matchMedia?.('(pointer: coarse)').matches,
  memory = globalThis.navigator?.deviceMemory,
  cores = globalThis.navigator?.hardwareConcurrency,
} = {}) {
  if (Object.hasOwn(presets, id)) return presets[id];
  if (memory <= 2 || cores <= 2 || (coarse && memory <= 4 && cores <= 4)) return presets.eco;
  return coarse || memory < 4 || cores <= 4 ? presets.medium : presets.high;
}

export function sceneScale(budget, width, height) {
  return Math.min(1, Math.sqrt(budget.pixels / Math.max(1, width * height)));
}

/** Return -1 to skip a refresh, otherwise the frame time to give the
 * resolution governor. A 90 Hz display on Medium has 22 ms between draws,
 * but two timely 11 ms callbacks. Count actual stalls, not deliberate waits. */
export function createFrameGate() {
  let lastDraw = 0;
  let lastTick = 0;
  let longest = 0;
  return (time, budget, interacting) => {
    longest = Math.max(longest, time - lastTick);
    lastTick = time;
    const interval = time - lastDraw;
    if (!interacting && interval < budget.interval) return -1;
    lastDraw = time;
    // Eco allows two 60 Hz beats for one frame, including on slow hardware.
    const pace = !interacting && budget.interval > 30 ? interval / 2 : interval;
    const sample = Math.min(longest, pace);
    longest = 0;
    return interval > 250 ? 0 : sample;
  };
}
