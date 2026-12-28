/**
 * Places and moments worth a visit: a place is where to stand, a moment adds the day, the light and the weather.
 *
 * Cameras are { lat, lon, agl, heading, pitch } in degrees and metres above the ground; the texts live in the language files
 * under sims.earth.places and sims.earth.moments. A moment's `when` is either an instant (`iso`) or a rule: a day of the
 * year with a time that hangs on the Sun (`at: 'sunrise' | 'sunset'`, minutes `offset`) or on the clock (`hour`). Rules may look
 * a few days around (`within`) for the day on which the tide is lowest at that time or the Moon is new.
 * `weather`: a preset or single values of sky/weather.js; null keeps the real weather of the date.
 */
import { riseSet, moonPhase } from './ephemeris.js';
import { localDayStart, timeZoneOffsetMinutes, MS_PER_DAY } from './clock.js';
import { TIDE_STATIONS } from './tideConstants.js';
import { predictTide } from './tides.js';

/** The first of each area is where a visit begins; `inbound` heading of the flight that leads there, when the place itself looks away from the land. */
export const PLACES = Object.freeze({
  luebbecke: [
    { id: 'oldTown', lat: 52.30655, lon: 8.62265, agl: 95, heading: 205, pitch: -13 },
    { id: 'market', lat: 52.30292, lon: 8.61862, agl: 1.7, heading: 188, pitch: 5 },
    { id: 'reineberg', lat: 52.2944, lon: 8.6296, agl: 48, heading: 325, pitch: -11 },
    { id: 'wurzelbrink', lat: 52.28315, lon: 8.61515, agl: 24, heading: 352, pitch: -9 },
    { id: 'beechForest', lat: 52.29015, lon: 8.6054, agl: 1.7, heading: 150, pitch: 4 },
    { id: 'canal', lat: 52.33408, lon: 8.6236, agl: 6, heading: 284, pitch: -5 },
    { id: 'moor', lat: 52.32378, lon: 8.677, agl: 8.5, heading: 60, pitch: -5 },
  ],
  fanoe: [
    { id: 'beach', lat: 55.4186, lon: 8.3772, agl: 1.7, heading: 330, pitch: -5, inbound: 20 },
    { id: 'sonderho', lat: 55.35024, lon: 8.471762, agl: 1.7, heading: 42, pitch: 2 },
    { id: 'mill', lat: 55.35418, lon: 8.46378, agl: 1.7, heading: 334, pitch: 8 },
    { id: 'harbour', lat: 55.4477, lon: 8.4082, agl: 5, heading: 335, pitch: -3 },
    { id: 'paelebjerg', lat: 55.38781, lon: 8.41041, agl: 3, heading: 150, pitch: -4 },
    { id: 'kikkebjerg', lat: 55.4511262, lon: 8.3941267, agl: 2, heading: 352, pitch: -4 },
    { id: 'nyform', lat: 55.433614, lon: 8.3653331, agl: 1.7, heading: 136, pitch: 2 },
    { id: 'vesterhavet', lat: 55.43415174, lon: 8.36449846, agl: 1.94, heading: 315, pitch: -6 },
    { id: 'piratgolf', lat: 55.430507, lon: 8.392691, agl: 1.7, heading: 211, pitch: 1 },
    { id: 'temposkoven', lat: 55.43913459, lon: 8.39036971, agl: 1.7, heading: 55, pitch: -6 },
    { id: 'skovlegeplads', lat: 55.38100985, lon: 8.4252883, agl: 1.7, heading: 199, pitch: -5 },
    { id: 'stoppestedet', lat: 55.42054572, lon: 8.37795358, agl: 1.7, heading: 8, pitch: -1 },
    { id: 'letkob', lat: 55.42257383, lon: 8.3824873, agl: 1.7, heading: 156, pitch: 2 },
    { id: 'spar', lat: 55.43829866, lon: 8.38612005, agl: 1.7, heading: 352, pitch: 1 },
    { id: 'superbrugsen', lat: 55.4426923, lon: 8.3999121, agl: 1.7, heading: 286, pitch: 4 },
    { id: 'lookout', lat: 55.45306, lon: 8.34904, agl: 8, heading: 124, pitch: -4 },
    { id: 'southTip', lat: 55.3385, lon: 8.464, agl: 60, heading: 300, pitch: -10 },
    { id: 'islandView', lat: 55.348, lon: 8.408, agl: 900, heading: 18, pitch: -16 },
  ],
});

/** The whole globe above Europe; the height is fitted to the picture. */
export const SPACE = Object.freeze({ id: 'space', lat: 38, lon: 12, heading: 0, pitch: -90 });

export const MOMENTS = Object.freeze([
  {
    id: 'marketEvening', area: 'luebbecke', camera: { lat: 52.30292, lon: 8.61862, agl: 1.7, heading: 188, pitch: 6 },
    when: { month: 7, day: 4, at: 'sunset', offset: -75 }, weather: 'fair', mood: 'evening', scene: 'town',
  },
  {
    id: 'ridgeDawn', area: 'luebbecke', camera: { lat: 52.28315, lon: 8.61515, agl: 26, heading: 62, pitch: -7 },
    when: { month: 10, day: 8, at: 'sunrise', offset: 14 },
    weather: { cloudLow: 0, cloudMid: 0.1, cloudHigh: 0.35, rain: 0, snowfall: 0, fogDensity: 0.011, fogHeight: 22, fogBase: 62, haze: 1.3, wetness: 0.3, windX: 0.6, windZ: 0.2 }, mood: 'dawn', scene: 'ridge',
  },
  {
    id: 'beechMay', area: 'luebbecke', camera: { lat: 52.29651, lon: 8.62148, agl: 1.7, heading: 314, pitch: 6 },
    when: { month: 5, day: 8, hour: 9.5 }, weather: 'clear', mood: 'spring', scene: 'forest',
  },
  {
    id: 'rapeseed', area: 'luebbecke', camera: { lat: 52.31715, lon: 8.63395, agl: 2.6, heading: 186, pitch: -2 },
    when: { month: 5, day: 10, at: 'sunset', offset: -150 }, weather: 'cumulus', mood: 'bloom', scene: 'fields',
  },
  {
    id: 'moorMist', area: 'luebbecke', camera: { lat: 52.3262, lon: 8.6868, agl: 2.2, heading: 98, pitch: -1 },
    when: { month: 9, day: 24, at: 'sunrise', offset: 24 },
    weather: { cloudLow: 0, cloudMid: 0, cloudHigh: 0.2, rain: 0, snowfall: 0, fogDensity: 0.02, fogHeight: 7, fogBase: 49, haze: 1.2, wetness: 0.3, windX: 0.4, windZ: 0 }, mood: 'mist', scene: 'bog',
  },
  {
    id: 'firstSnow', area: 'luebbecke', camera: { lat: 52.304921, lon: 8.616477, agl: 1.7, heading: 166, pitch: 5 },
    when: { month: 12, day: 8, at: 'sunset', offset: 22 }, weather: 'snow', mood: 'snow', scene: 'town',
  },
  {
    id: 'winterStars', area: 'luebbecke', camera: { lat: 52.3165, lon: 8.6345, agl: 2, heading: 183, pitch: 14 },
    when: { month: 1, day: 16, hour: 22.5, moon: 0, within: 15 }, weather: 'clear', mood: 'night', scene: 'ridge',
  },
  {
    id: 'nordbySeals', area: 'fanoe', camera: { lat: 55.44762988, lon: 8.40688844, agl: 1.7, heading: 87, pitch: -4 },
    when: { month: 7, day: 4, hour: 15.5, tide: 'low', within: 8 }, weather: 'fair', mood: 'noon', scene: 'seals',
  },
  {
    id: 'beachSunset', area: 'fanoe', camera: { lat: 55.4322, lon: 8.3535, agl: 1.7, heading: 292, pitch: -3 },
    when: { month: 8, day: 27, at: 'sunset', offset: -14, tide: 'low', within: 7 }, weather: 'fair', mood: 'sunset', scene: 'beach',
  },
  {
    id: 'stormSurge', area: 'fanoe', camera: { lat: 55.4488, lon: 8.4079, agl: 3.4, heading: 338, pitch: -4 },
    when: { iso: '2013-12-05T14:40:00Z' }, weather: null, mood: 'storm', scene: 'harbour',
  },
  {
    id: 'heather', area: 'fanoe', camera: { lat: 55.38, lon: 8.4522, agl: 1.7, heading: 285, pitch: -3 },
    when: { month: 8, day: 18, at: 'sunset', offset: -95 }, weather: 'cumulus', mood: 'heather', scene: 'heath',
  },
  {
    id: 'sonderhoLanes', area: 'fanoe', camera: { lat: 55.34795, lon: 8.471321, agl: 1.7, heading: 355, pitch: 3 },
    when: { month: 6, day: 14, hour: 9.25 }, weather: 'fair', mood: 'morning', scene: 'lanes',
  },
  {
    id: 'millAutumn', area: 'fanoe', camera: { lat: 55.35418, lon: 8.46378, agl: 1.7, heading: 334, pitch: 9 },
    when: { month: 10, day: 3, at: 'sunset', offset: -40 }, weather: 'cumulus', mood: 'evening', scene: 'mill',
  },
  {
    id: 'harbourNight', area: 'fanoe', camera: { lat: 55.4477, lon: 8.4082, agl: 4, heading: 335, pitch: -2 },
    when: { month: 11, day: 20, at: 'sunset', offset: 55 }, weather: { cloudLow: 0.15, cloudMid: 0.2, cloudHigh: 0.3, rain: 0, snowfall: 0, fogDensity: 0, haze: 1.2, wetness: 0.85, windX: 2, windZ: -1 }, mood: 'blue', scene: 'harbour',
  },
  {
    id: 'sealBank', area: 'fanoe', camera: { lat: 55.3395, lon: 8.483, agl: 120, heading: 282, pitch: -13 },
    when: { month: 6, day: 20, hour: 13, tide: 'low', within: 9 }, weather: 'fair', mood: 'noon', scene: 'flats',
  },
]);

export const findMoment = (id) => MOMENTS.find((m) => m.id === id) ?? null;

/**
 * The instant (ms) a rule means, in the year of `now`.
 * @param {object} when @param {{ origin: { lat: number, lon: number }, timeZone: string }} area
 */
export function resolveMoment(when, area, now = Date.now()) {
  if (when.iso) return Date.parse(when.iso);
  const { lat, lon } = area.origin;
  const middle = Date.UTC(new Date(now).getUTCFullYear(), when.month - 1, when.day, 12);
  const timeOn = (noon) => {
    const midnight = localDayStart(noon, timeZoneOffsetMinutes(area.timeZone, noon));
    if (when.hour !== undefined) return midnight + when.hour * 3600000;
    const { rise, set } = riseSet('sun', new Date(midnight), lat, lon);
    return +(when.at === 'sunrise' ? rise : set) + (when.offset ?? 0) * 60000;
  };
  const wanting = when.tide === 'low' ? (t) => predictTide(TIDE_STATIONS.nordby, t) // the lowest water at that time of day
    : when.moon !== undefined ? (t) => Math.abs(((moonPhase(new Date(t)).angleDeg - when.moon + 540) % 360) - 180)
      : null;
  if (!wanting) return timeOn(middle);
  let best = Infinity;
  let found = middle;
  for (let d = -when.within; d <= when.within; d++) {
    const t = timeOn(middle + d * MS_PER_DAY);
    const score = wanting(t);
    if (score < best) { best = score; found = t; }
  }
  return found;
}
