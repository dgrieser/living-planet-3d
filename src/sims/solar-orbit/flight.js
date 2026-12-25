/**
 * Camera flights between places of very different size. Pure mathematics, no Three.js.
 *
 * From a globe the size of Earth to another one five astronomical units away the distance changes by a
 * factor of a hundred thousand. Moving in a straight line would spend all the time in empty space, so
 * the path follows van Wijk and Nuij, "Smooth and efficient zooming and panning" (2003): pull back until
 * both ends are in view, cross over, move in – at a constant perceived speed.
 */
const RHO = 1.35; // how much it prefers zooming to travelling

/**
 * @param {number} gap  distance between the two targets
 * @param {number} from distance of the camera from the first one
 * @param {number} to   … and from the second one
 * @returns {{ length: number, at: (k: number) => { along: number, distance: number } }}
 *   `length` measures how much there is to see on the way; `along` runs from 0 (first target) to 1.
 */
export function planFlight(gap, from, to) {
  if (gap < 1e-6 * Math.min(from, to)) {
    const total = Math.log(to / from);
    return { length: Math.abs(total) / RHO, at: (k) => ({ along: k, distance: from * Math.exp(total * k) }) };
  }
  const r2 = RHO * RHO;
  const b0 = (to * to - from * from + r2 * r2 * gap * gap) / (2 * from * r2 * gap);
  const b1 = (to * to - from * from - r2 * r2 * gap * gap) / (2 * to * r2 * gap);
  const start = -Math.asinh(b0);
  const length = (-Math.asinh(b1) - start) / RHO;
  const cosh0 = Math.cosh(start);
  const sinh0 = Math.sinh(start);
  return {
    length,
    at(k) {
      const s = RHO * k * length + start;
      return {
        along: k >= 1 ? 1 : (from / (r2 * gap)) * (cosh0 * Math.tanh(s) - sinh0),
        distance: (from * cosh0) / Math.cosh(s),
      };
    },
  };
}
