/**
 * What the unshielded planet has been losing, as a function of time: the emission of the ion tail in
 * plasma.js. A parcel keeps the brightness it had when it left, so the tail thins out from the planet
 * downwards once the air is gone, and an abrupt change of the wind never cuts it.
 */
export const SAMPLES = 64;

export function createEmissionHistory() {
  const values = new Float32Array(SAMPLES);
  let previous = 0;
  return {
    values,
    /** phase counts lengths of the tail that the wind has travelled; snap fills the whole tail at once. */
    advance(phase, emission, snap = false) {
      const current = Math.floor(phase * SAMPLES);
      const n = Math.min(SAMPLES, current - previous);
      if (snap || current < previous) values.fill(emission);
      else if (n > 0) {
        values.copyWithin(n, 0, SAMPLES - n);
        values.fill(emission, 0, n);
      }
      values[0] = emission;
      previous = current;
    },
  };
}
