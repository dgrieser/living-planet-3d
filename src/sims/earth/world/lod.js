/** Fraction of the range at which the next representation starts taking over. */
export const TREE_BLEND = 0.72;
export const CANOPY_BLEND = 0.78;

/** Fade in streamed geometry independently of wind and the simulation clock. */
export function advanceFade(value, dt, fast) {
  return fast ? 1 : Math.min(1, value + dt / 0.35);
}
