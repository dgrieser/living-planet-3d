/**
 * The path of a camera flight – pure maths, no three.js.
 *
 * Height and ground distance follow the "smooth and efficient" zoom path of van Wijk and Nuij (2003): the ground passes
 * at a constant pace on the screen, so a long way climbs high and a short hop stays low. Between the ends the view tilts
 * with the height (`naturalPitch`) and turns into the direction of travel on long ways.
 */
const DEG = Math.PI / 180;
const RADIUS = 6371000;
/** curvature of the arc (ρ² of the paper): the top of a long flight is about a quarter of the way as high */
const ARC = 1.2;
/** width of the ground in view per metre of height */
const VIEW_WIDTH = 2.2;
/** added to the heights: leaving the ground from 1.7 m takes no longer than from the roofs */
const LOW = 12;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
/** the shorter way round from a to b (rad) */
export const turn = (a, b) => { const d = (b - a) % (2 * Math.PI); return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d; };

/** Pitch (rad) that suits a height above the ground: straight down from space, level on the ground. */
const PITCHES = [[1.7, -1], [10, -5], [40, -11], [150, -17], [600, -25], [2500, -36], [10000, -54], [40000, -76], [120000, -90]].map(([h, p]) => [Math.log(h), p * DEG]);
export function naturalPitch(agl) {
  const x = Math.log(Math.max(1, agl));
  if (x <= PITCHES[0][0]) return PITCHES[0][1];
  for (let i = 1; i < PITCHES.length; i++) {
    const [x1, p1] = PITCHES[i];
    if (x <= x1) return mix(PITCHES[i - 1][1], p1, (x - PITCHES[i - 1][0]) / (x1 - PITCHES[i - 1][0]));
  }
  return -Math.PI / 2;
}

const normal = (lat, lon) => [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];

/** Distance (m) and initial bearing (rad, clockwise from north) between two places in degrees. */
export function course(from, to) {
  const [a, b] = [from.lat * DEG, to.lat * DEG];
  const d = (to.lon - from.lon) * DEG;
  const y = Math.sin(d) * Math.cos(b);
  const x = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d);
  const h = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(d / 2) ** 2;
  return { distance: 2 * RADIUS * Math.asin(Math.min(1, Math.sqrt(h))), bearing: Math.atan2(y, x) };
}

/** A place at a distance (m) and bearing (rad) from another one. */
export function offsetPlace({ lat, lon }, distance, bearing) {
  const a = lat * DEG;
  const d = distance / RADIUS;
  const b = Math.asin(Math.sin(a) * Math.cos(d) + Math.cos(a) * Math.sin(d) * Math.cos(bearing));
  const l = lon * DEG + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(a), Math.cos(d) - Math.sin(a) * Math.sin(b));
  return { lat: b / DEG, lon: ((l / DEG + 540) % 360) - 180 };
}

/**
 * @param {{ lat, lon, agl, heading, pitch }} from  degrees, metres; heading and pitch in rad
 * @param {{ lat, lon, agl, heading, pitch }} to
 * @returns {{ duration: number, at(t: number): { lat, lon, agl, heading, pitch, blend } }} t = 0 … 1; `blend` weighs the ground heights of the ends
 */
export function createFlight(from, to, duration) {
  const { distance, bearing } = course(from, to);
  const w0 = (Math.max(0, from.agl) + LOW) * VIEW_WIDTH;
  const w1 = (Math.max(0, to.agl) + LOW) * VIEW_WIDTH;
  const rho = Math.sqrt(ARC);
  let length;
  let path; // s → [height, share of the way]
  // on foot distances there is nothing to climb for
  if (distance < Math.max(0.5, 0.02 * Math.min(w0, w1)) || (distance < 45 && from.agl < 4 && to.agl < 4)) {
    length = Math.max(Math.abs(Math.log(w1 / w0)) / rho, distance / 14);
    path = (k) => [w0 * (w1 / w0) ** k, k];
  } else {
    const b0 = (w1 * w1 - w0 * w0 + ARC * ARC * distance * distance) / (2 * w0 * ARC * distance);
    const b1 = (w1 * w1 - w0 * w0 - ARC * ARC * distance * distance) / (2 * w1 * ARC * distance);
    const r0 = -Math.asinh(b0);
    const r1 = -Math.asinh(b1);
    length = (r1 - r0) / rho;
    path = (k) => {
      const r = r0 + (r1 - r0) * k;
      return [(w0 * Math.cosh(r0)) / Math.cosh(r), (w0 / ARC) * (Math.cosh(r0) * Math.tanh(r) - Math.sinh(r0)) / distance];
    };
  }

  const n0 = normal(from.lat * DEG, from.lon * DEG);
  const n1 = normal(to.lat * DEG, to.lon * DEG);
  const angle = distance / RADIUS;
  const place = (share) => {
    if (angle < 1e-9) return { lat: mix(from.lat, to.lat, share), lon: from.lon + turn(from.lon * DEG, to.lon * DEG) / DEG * share };
    const a = Math.sin((1 - share) * angle) / Math.sin(angle);
    const b = Math.sin(share * angle) / Math.sin(angle);
    const [x, y, z] = n0.map((v, i) => v * a + n1[i] * b);
    return { lat: Math.atan2(z, Math.hypot(x, y)) / DEG, lon: Math.atan2(y, x) / DEG };
  };

  // long ways look ahead: turn into the course, fly, turn to the final view – unless that would mean spinning round
  const direct = turn(from.heading, to.heading);
  const out = turn(from.heading, bearing);
  const back = turn(bearing, to.heading);
  const ahead = distance > 1200 && distance > 5 * Math.max(from.agl, to.agl) && Math.abs(out) + Math.abs(back) < Math.abs(direct) + 3.4;
  const tilt0 = from.pitch - naturalPitch(from.agl);
  const tilt1 = to.pitch - naturalPitch(to.agl);

  return {
    duration: duration ?? clamp(length * 0.85 + 1, 1.2, 12),
    at(t) {
      const k = mix(smooth(0, 1, t), t * t * t * (t * (6 * t - 15) + 10), 0.6);
      const [w, share] = path(k);
      const agl = w / VIEW_WIDTH - LOW;
      return {
        ...place(clamp(share, 0, 1)), agl, blend: smooth(0, 1, share),
        heading: ahead ? from.heading + out * smooth(0, 0.4, k) + back * smooth(0.6, 1, k) : from.heading + direct * k,
        pitch: clamp(naturalPitch(agl) + mix(tilt0, tilt1, k), -Math.PI / 2, 1.5),
      };
    },
  };
}
