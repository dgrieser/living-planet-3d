/**
 * The weather as numbers (pure JS): hourly series from the weather service or from the climatological generator, what
 * follows from their history (wet ground, snow, waves), and the state of the sky at one instant.
 *
 * Hourly series: `{ start (ms), count, <column>: Float32Array }`. Columns: temperature, dewPoint (°C), rain, snowfall (mm/h of water),
 * low, mid, high (cloud cover 0 … 1), visibility (m, NaN = unknown), windX, windZ (m/s, direction the air moves to: x east,
 * z south), gust (m/s), shower, thunder (0 … 1), and from the history: snow (m), wetness (0 … 1), waveHeight (m), waveX, waveZ.
 */

export const HOUR = 3600000;
export const DAY = 24 * HOUR;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const RAD = Math.PI / 180;

/** Monthly climate, 1991–2020 (DWD, DMI; rounded). `wetHours`: share of the hours with precipitation; `cover`: mean cloud cover. */
export const SITES = Object.freeze({
  luebbecke: {
    seed: 4211, ground: 78, fogBase: 48, maritime: 0,
    temperature: [2.3, 2.7, 5.6, 9.6, 13.4, 16.4, 18.4, 18.0, 14.4, 10.2, 6.1, 3.2],
    daily: [3.8, 5, 7.4, 9.8, 10.4, 10.4, 10.6, 10.6, 9.4, 7.2, 4.8, 3.6], // mean daily range (K)
    precipitation: [66, 52, 54, 42, 59, 66, 77, 74, 62, 61, 63, 73],
    wetHours: [0.135, 0.12, 0.105, 0.075, 0.075, 0.07, 0.07, 0.068, 0.08, 0.1, 0.13, 0.15],
    cover: [0.78, 0.73, 0.68, 0.61, 0.6, 0.61, 0.6, 0.58, 0.62, 0.68, 0.77, 0.8],
    wind: [4.3, 4.1, 4, 3.5, 3.2, 3, 3, 2.8, 3, 3.4, 3.8, 4.1],
    windFrom: 235,
  },
  fanoe: {
    seed: 7703, ground: 5, fogBase: 1, maritime: 1,
    temperature: [1.9, 1.7, 3.4, 7.1, 11.1, 14.3, 16.7, 16.9, 14.2, 10.1, 6.1, 3.3],
    daily: [3, 3.6, 5, 7, 7.2, 7, 6.8, 6.6, 5.8, 4.6, 3.6, 3],
    precipitation: [72, 51, 47, 38, 47, 62, 66, 87, 92, 98, 85, 84],
    wetHours: [0.14, 0.115, 0.1, 0.07, 0.065, 0.065, 0.065, 0.08, 0.1, 0.13, 0.15, 0.155],
    cover: [0.77, 0.71, 0.63, 0.55, 0.52, 0.55, 0.57, 0.58, 0.62, 0.68, 0.76, 0.79],
    wind: [8, 7.4, 7, 6.3, 6, 5.9, 5.8, 6, 6.7, 7.4, 7.8, 8],
    windFrom: 265,
  },
});

const COLUMNS = ['temperature', 'dewPoint', 'rain', 'snowfall', 'low', 'mid', 'high', 'visibility', 'windX', 'windZ', 'gust', 'shower', 'thunder'];
const HISTORY = ['snow', 'wetness', 'waveHeight', 'waveX', 'waveZ'];

/** Value of a monthly table on a day of the year, linear between the middles of the months. */
export function monthly(table, day) {
  const m = (((day - 15.5) / 30.4375) % 12 + 12) % 12;
  const i = Math.floor(m);
  return mix(table[i], table[(i + 1) % 12], m - i);
}
const dayOf = (ms) => (ms - Date.UTC(new Date(ms).getUTCFullYear(), 0, 1)) / DAY + 1;

/** Sine of the Sun's altitude, within half a degree: enough for drying, fog and the daily course. */
export function solarElevation(ms, lat, lon) {
  const day = dayOf(ms);
  const g = (2 * Math.PI * (day - 1)) / 365.25;
  const declination = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
  const equation = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g)); // minutes
  const hour = ((ms % DAY) / HOUR + lon / 15 + equation / 60 - 12) * 15 * RAD;
  return Math.sin(lat * RAD) * Math.sin(declination) + Math.cos(lat * RAD) * Math.cos(declination) * Math.cos(hour);
}

/** Relative humidity (0 … 1) from temperature and dew point (°C), Magnus formula. */
export const humidityOf = (t, td) => clamp(Math.exp((17.62 * td) / (243.12 + td) - (17.62 * t) / (243.12 + t)));
const dewPointOf = (t, rh) => { const a = Math.log(Math.max(rh, 0.05)) + (17.62 * t) / (243.12 + t); return (243.12 * a) / (17.62 - a); };

// --- history --------------------------------------------------------------------------------------------------------------

/** Fetch (m) of the sea off Fanø for a wind from `from` degrees: open North Sea in the west, the tidal flats in the east. */
const FANOE_FETCH = [[0, 60e3], [30, 6e3], [60, 4e3], [150, 5e3], [180, 60e3], [205, 260e3], [240, 480e3], [290, 620e3], [325, 900e3], [345, 250e3], [360, 60e3]];
function fetchOf(site, from) {
  if (!site.maritime) return 900; // the canal and the ponds
  const d = ((from % 360) + 360) % 360;
  const i = FANOE_FETCH.findIndex((k) => k[0] > d);
  const a = FANOE_FETCH[i - 1];
  const b = FANOE_FETCH[i];
  return mix(a[1], b[1], (d - a[0]) / (b[0] - a[0]));
}

/** Significant height (m) of the waves a steady wind raises: JONSWAP growth with the fetch, capped by the fully developed sea. */
export function windSea(site, speed, from) {
  return Math.min(0.0016 * speed * Math.sqrt(fetchOf(site, from) / 9.81), 0.0214 * speed * speed, 6.5);
}

/**
 * Fills the columns that depend on the past. `given.snow`: snow depth from the weather service (m), else the snowpack is
 * modelled from snowfall and melt.
 */
function addHistory(series, site, place, given = {}) {
  for (const name of HISTORY) series[name] = new Float32Array(series.count);
  let water = 0.3; // film and puddles (mm)
  let pack = 0; // snowpack (mm of water)
  let depth = 0; // (m)
  let height = series.count ? 0.7 * windSea(site, Math.hypot(series.windX[0], series.windZ[0]), windFrom(series.windX[0], series.windZ[0])) : 0;
  let dirX = 1;
  let dirZ = 0;
  for (let i = 0; i < series.count; i++) {
    const t = series.temperature[i];
    const humidity = humidityOf(t, series.dewPoint[i]);
    const speed = Math.hypot(series.windX[i], series.windZ[i]);
    const cover = Math.max(series.low[i], series.mid[i] * 0.8, series.high[i] * 0.3);
    const sun = Math.max(0, solarElevation(series.start + i * HOUR, place.lat, place.lon)) * (1 - 0.72 * cover);

    const melt = pack > 0 ? Math.min(pack, Math.max(0, t - 0.2) * (0.16 + 0.04 * speed / 4) + Math.max(0, t + 1.5) * sun * 0.35) : 0;
    pack += series.snowfall[i] - melt;
    depth = pack > 0 ? Math.max(pack / 420, depth * (1 - 0.012) + series.snowfall[i] / 95 - (melt / 260)) : 0;
    series.snow[i] = given.snow ? given.snow[i] : depth;

    // a film that dries in about an hour of sun and wind, and stays for most of a dull humid day
    water += series.rain[i] + melt * 0.6;
    water -= Math.max(0, water - 0.9) * 0.45; // runs off
    const dew = sun <= 0 ? 0.03 * ramp(1.6, 0.4, t - series.dewPoint[i]) * ramp(4, 1.5, speed) : 0;
    water = clamp(water + dew - (0.02 + 0.09 * speed * (1 - humidity) + 1.5 * sun * (1.15 - humidity)), 0, 2.2);
    series.wetness[i] = clamp(water / 0.85) ** 0.7;

    const from = windFrom(series.windX[i], series.windZ[i]);
    const target = windSea(site, speed, from);
    const k = target > height ? 1 - Math.exp(-1 / (site.maritime ? 5 : 0.5)) : 1 - Math.exp(-1 / (site.maritime ? 13 : 0.7));
    height += (target - height) * k;
    const push = k * clamp(target / Math.max(0.1, height), 0.15, 1.4);
    if (speed > 0.1) {
      dirX += (series.windX[i] / speed - dirX) * push;
      dirZ += (series.windZ[i] / speed - dirZ) * push;
    }
    series.waveHeight[i] = Math.max(height, site.maritime ? 0.22 : 0.01); // the North Sea always sends some swell
    series.waveX[i] = dirX;
    series.waveZ[i] = dirZ;
  }
  return series;
}

/** Direction the wind comes from, degrees clockwise from north. */
export const windFrom = (x, z) => ((Math.atan2(-x, z) / RAD) % 360 + 360) % 360;

// --- weather service --------------------------------------------------------------------------------------------------------

/** Variables asked from the forecast service; the archive has no visibility. */
export const FORECAST_VARIABLES = Object.freeze([
  'temperature_2m', 'dew_point_2m', 'rain', 'showers', 'snowfall', 'snow_depth', 'weather_code', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high',
  'visibility', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m',
]);
export const ARCHIVE_VARIABLES = Object.freeze(FORECAST_VARIABLES.filter((v) => v !== 'visibility' && v !== 'showers'));

/**
 * An Open-Meteo answer (hourly, unixtime, m/s) as a series. Hours without data at the end are cut off.
 * @returns {object | null} null when the answer holds no usable hour
 */
export function fromOpenMeteo(answer, siteId, place) {
  const h = answer?.hourly;
  if (!h?.time?.length || !h.temperature_2m) return null;
  let first = 0;
  let last = h.time.length - 1;
  const ok = (i) => Number.isFinite(h.temperature_2m[i]) && Number.isFinite(h.cloud_cover_low?.[i]) && Number.isFinite(h.wind_speed_10m?.[i]);
  while (first <= last && !ok(first)) first++;
  while (last >= first && !ok(last)) last--;
  const count = last - first + 1;
  if (count < 2) return null;
  const series = { start: h.time[first] * 1000, count };
  for (const name of COLUMNS) series[name] = new Float32Array(count);
  const value = (name, i, fallback = 0) => { const v = h[name]?.[i]; return Number.isFinite(v) ? v : fallback; };
  // sums of the hour before → rate at the full hour
  const rate = (name, i) => (value(name, i) + value(name, Math.min(last, i + 1))) / 2;
  const snow = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const i = k + first;
    const t = value('temperature_2m', i, k ? series.temperature[k - 1] : 8);
    const code = value('weather_code', i);
    const speed = value('wind_speed_10m', i);
    const to = (value('wind_direction_10m', i) + 180) * RAD;
    series.temperature[k] = t;
    series.dewPoint[k] = Math.min(t, value('dew_point_2m', i, t - 3));
    const showers = rate('showers', i);
    series.rain[k] = rate('rain', i) + showers;
    series.snowfall[k] = rate('snowfall', i) / 0.7; // cm of fresh snow → mm of water
    series.low[k] = value('cloud_cover_low', i) / 100;
    series.mid[k] = value('cloud_cover_mid', i) / 100;
    series.high[k] = value('cloud_cover_high', i) / 100;
    series.visibility[k] = h.visibility ? value('visibility', i, NaN) : NaN;
    series.windX[k] = Math.sin(to) * speed;
    series.windZ[k] = -Math.cos(to) * speed;
    series.gust[k] = Math.max(speed, value('wind_gusts_10m', i, speed * 1.5));
    series.shower[k] = (code >= 80 && code <= 86) || code >= 95 || showers > 0.1 ? 1 : 0;
    series.thunder[k] = code >= 95 ? 1 : 0;
    snow[k] = value('snow_depth', i, k ? snow[k - 1] : 0);
  }
  return addHistory(series, SITES[siteId], place, { snow });
}

// --- climatological generator --------------------------------------------------------------------------------------------------

/** Uniform random number of a lattice point. */
function hash(seed, i) {
  let x = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i | 0, 0xc2b2ae35);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 4294967296;
}
const gauss = (seed, i) => Math.sqrt(-2 * Math.log(1 - hash(seed, i) * 0.999999)) * Math.cos(2 * Math.PI * hash(seed + 7919, i));
/** Smooth noise with a normal distribution (0, 1) at every point; `x` in lattice steps. */
function noise(seed, x) {
  const i = Math.floor(x);
  const f = x - i;
  const b = f * f * (3 - 2 * f);
  return ((1 - b) * gauss(seed, i) + b * gauss(seed, i + 1)) / Math.hypot(1 - b, b);
}
/** Cumulative normal distribution and its inverse. */
function phi(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const p = 0.3989423 * Math.exp(-x * x / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
function phiInverse(p) {
  const q = p < 0.5 ? p : 1 - p;
  const t = Math.sqrt(-2 * Math.log(Math.max(q, 1e-9)));
  const z = t - (2.515517 + t * (0.802853 + t * 0.010328)) / (1 + t * (1.432788 + t * (0.189269 + t * 0.001308)));
  return p < 0.5 ? -z : z;
}

const COVER_SPREAD = 0.55;

/**
 * Typical weather for dates without data: lows and fronts from noise that depends only on the date, scaled so that the
 * monthly means of the place come out. The same date always has the same weather.
 * @param {number} start first hour (ms) @param {number} count hours @param {number} [spinUp] hours computed before `start` for the history
 */
export function climateSeries(siteId, place, start, count, spinUp = 45 * 24) {
  const site = SITES[siteId];
  const n = count + spinUp;
  const series = { start: start - spinUp * HOUR, count: n };
  for (const name of COLUMNS) series[name] = new Float32Array(n);
  series.visibility.fill(NaN);
  const s = site.seed;
  for (let i = 0; i < n; i++) {
    const ms = series.start + i * HOUR;
    const d = ms / DAY;
    const day = dayOf(ms);
    const summer = ramp(100, 160, day) * (1 - ramp(235, 290, day));
    // lows (4 days), fronts (half a day), showers (two hours)
    const wet = 0.72 * noise(s, d / 3.7) + 0.58 * noise(s + 1, d / 0.55) + 0.38 * noise(s + 2, d * 11);
    const sun = solarElevation(ms, place.lat, place.lon);

    const meanCover = monthly(site.cover, day);
    const x = 0.86 * wet + 0.51 * noise(s + 3, d / 0.8);
    const cover = phi((x + Math.hypot(1, COVER_SPREAD) * phiInverse(meanCover)) / COVER_SPREAD);

    const share = monthly(site.wetHours, day);
    const above = (phi(wet) - (1 - share)) / share; // 0 … 1 within the wet hours
    const meanRate = monthly(site.precipitation, day) / (30.44 * 24 * share);
    const amount = above > 0 ? Math.min(28, -meanRate * Math.log(1 - above * 0.9995)) : 0;

    const warm = noise(s + 4, d / 5.3) * mix(3.9, 3.1, summer);
    const hour = ((ms % DAY) / HOUR + place.lon / 15 - 15) * 15 * RAD; // warmest at 15 h
    const t = monthly(site.temperature, day) + warm + (monthly(site.daily, day) / 2) * 1.25 * Math.cos(hour) * (1 - 0.65 * cover) - (amount > 0 ? 1.2 * summer : 0);
    const dry = clamp(0.8 + 0.14 * cover - 0.1 * summer - 0.2 * Math.cos(hour) * (1 - 0.6 * cover) * (0.35 + 0.65 * summer) + 0.06 * noise(s + 5, d / 1.7) + 0.05 * site.maritime, 0.3, 0.99);
    const humidity = amount > 0 ? Math.max(dry, 0.93) : dry;
    const strong = phi(0.62 * noise(s + 6, d / 1.6) + 0.55 * wet + 0.56 * noise(s + 7, d / 0.3));
    // inland the wind sleeps at night; the mean of the day stays
    const calm = 0.3 * (1 - site.maritime);
    const nights = 0.49 + 0.18 * Math.cos((2 * Math.PI * (day + 10)) / 365.25); // share of the day
    const speed = monthly(site.wind, day) * 1.128 * Math.sqrt(-Math.log(1 - strong * 0.9999)) * ((1 - calm * ramp(0.1, -0.1, sun)) / (1 - calm * nights));
    // fronts turn the wind from south to north-west; quiet highs bring any direction
    const to = (site.windFrom + 180 + 42 * noise(s + 8, d / 2.1) + (wet < -0.6 ? 90 * (-0.6 - wet) * Math.sign(noise(s + 9, d / 6)) : 0)) * RAD;

    const front = noise(s + 10, d / 0.7);
    const shower = above > 0 && hash(s + 11, Math.floor(d * 2)) < mix(0.25, 0.75, summer) ? 1 : 0;
    const cumulus = summer * Math.max(0, sun) * 0.45 * phi(1.4 * noise(s + 12, d / 1.2));
    const snowing = ramp(1.9, 0.3, t);
    series.temperature[i] = t;
    series.dewPoint[i] = dewPointOf(t, humidity);
    series.rain[i] = amount * (1 - snowing);
    series.snowfall[i] = amount * snowing;
    series.low[i] = Math.max(cover * clamp(0.62 + 0.4 * front), cumulus * (1 - cover * 0.5), above > 0 ? 0.82 : 0);
    series.mid[i] = clamp(cover * (0.62 - 0.42 * front), above > 0 && !shower ? 0.75 : 0, 1);
    series.high[i] = clamp(cover ** 0.7 * (0.55 + 0.45 * noise(s + 13, d / 0.9)));
    series.windX[i] = Math.sin(to) * speed;
    series.windZ[i] = -Math.cos(to) * speed;
    series.gust[i] = speed * (1.45 + 0.35 * summer * Math.max(0, sun)) + (shower ? 4 : 0);
    series.shower[i] = shower;
    series.thunder[i] = shower && summer > 0.4 && t > 15 && above > 0.72 ? 1 : 0;
  }
  return addHistory(series, site, place);
}

// --- one instant ----------------------------------------------------------------------------------------------------------------

/** Does the series cover this instant? */
export const covers = (series, ms) => !!series && ms >= series.start && ms <= series.start + (series.count - 1) * HOUR;

/** Raw values at an instant, linear between the hours. */
export function sample(series, ms, out = {}) {
  const x = clamp((ms - series.start) / HOUR, 0, series.count - 1);
  const i = Math.min(series.count - 2, Math.floor(x));
  const f = x - i;
  for (const name of COLUMNS) out[name] = mix(series[name][i], series[name][i + 1], f);
  for (const name of HISTORY) out[name] = mix(series[name][i], series[name][i + 1], f);
  return out;
}

/**
 * The state of the air at an instant, everything the picture needs.
 * @param {object} raw sample(…) @param {string} siteId
 * @param {number} [sun] sine of the Sun's altitude
 */
export function derive(raw, siteId, sun = 0, out = {}) {
  const site = SITES[siteId];
  const spread = Math.max(0, raw.temperature - raw.dewPoint);
  const humidity = humidityOf(raw.temperature, raw.dewPoint);
  const speed = Math.hypot(raw.windX, raw.windZ);
  const falling = raw.rain + raw.snowfall;
  Object.assign(out, {
    temperature: raw.temperature, dewPoint: raw.dewPoint, humidity, rain: raw.rain < 0.02 ? 0 : raw.rain, snowfall: raw.snowfall < 0.02 ? 0 : raw.snowfall,
    cloudLow: raw.low, cloudMid: raw.mid, cloudHigh: raw.high, windX: raw.windX, windZ: raw.windZ, gust: Math.max(raw.gust, speed), snow: raw.snow, wetness: raw.wetness,
    waveHeight: raw.waveHeight, waveX: raw.waveX, waveZ: raw.waveZ, thunder: raw.thunder,
  });

  // heaps of air rising from warm ground, or sheets sliding up a front
  const heaps = ramp(1.5, 5.5, spread) * (1 - ramp(0.72, 0.97, raw.low));
  out.convective = clamp(Math.max(heaps, raw.shower * 0.85, raw.thunder));
  // lifted air cools to its dew point after 122 m per kelvin of spread
  const lifted = 122 * spread;
  const sheet = clamp(lifted * 0.85 + 130, 150, 1600) * (1 - 0.3 * ramp(0.2, 2, falling));
  out.cloudBase = site.ground + mix(sheet, clamp(lifted + 60, 350, 2900), out.convective);
  const deepHeap = 380 + 1500 * ramp(0.05, 0.7, raw.low) + 3600 * raw.shower + 5200 * raw.thunder;
  const deepSheet = 320 + 480 * raw.low + 2300 * ramp(0.1, 1.5, falling);
  out.cloudTop = out.cloudBase + mix(deepSheet, deepHeap, out.convective);

  // aerosol swells in humid air; visibility in rain says nothing about haze
  const known = Number.isFinite(raw.visibility);
  const swollen = 0.5 * (1.03 - Math.min(humidity, 0.98)) ** -0.45;
  const seen = known && falling < 0.05 ? clamp((3912 / Math.max(raw.visibility, 2500) - 0.0136) / 0.06, 0.3, 6) : swollen;
  out.haze = clamp(mix(swollen, seen, 0.35) * (1 - 0.15 * site.maritime) * (1 + 0.25 * ramp(18, 30, raw.temperature)), 0.4, 5);

  // fog: thick fog as the service sees it, otherwise from humidity and calm; shallow mist over cool valley ground
  const calm = ramp(3.4, 1.2, speed);
  const saturated = ramp(1.1, 0.15, spread);
  const low = ramp(0.45, 0.02, sun); // the Sun clears it in the course of the morning
  const reported = known && falling < 0.3 ? (3.912 / Math.max(raw.visibility, 60)) * ramp(3500, 1200, raw.visibility) : 0;
  const radiation = 0.011 * saturated * calm * low * (1 - 0.5 * raw.low);
  const sea = 0.003 * ramp(0.7, 0.1, spread) * ramp(2, 5, speed) * raw.low * site.maritime;
  const thick = Math.max(reported, radiation, sea);
  const mist = 0.0045 * ramp(3, 0.8, spread) * ramp(4, 1.6, speed) * low * (1 - 0.7 * raw.low);
  out.fogDensity = thick + mist > 2e-5 ? thick + mist : 0;
  const tall = mix(28, 130, ramp(2.5, 6, speed));
  out.fogHeight = out.fogDensity ? (thick * tall + mist * 7) / (thick + mist) : 20;
  out.fogBase = site.fogBase;
  return out;
}

/** Names of the values that can be set by hand, with their ranges. */
export const RANGES = Object.freeze({
  cloudLow: [0, 1], cloudMid: [0, 1], cloudHigh: [0, 1], cloudBase: [100, 4000], cloudTop: [300, 13000], convective: [0, 1], rain: [0, 60], snowfall: [0, 12], windX: [-35, 35], windZ: [-35, 35],
  gust: [0, 55], haze: [0.3, 8], fogDensity: [0, 0.06], fogHeight: [3, 400], fogBase: [-10, 400], snow: [0, 1.5], wetness: [0, 1], waveHeight: [0, 7], thunder: [0, 1], temperature: [-25, 42],
});

/** wind: [speed (m/s), from (degrees)]; from null: the direction of the day */
export const PRESETS = Object.freeze({
  clear: { cloudLow: 0, cloudMid: 0, cloudHigh: 0.04, convective: 1, rain: 0, snowfall: 0, fogDensity: 0, haze: 0.75, wetness: 0, thunder: 0, wind: [2.5, null] },
  fair: { cloudLow: 0.16, cloudMid: 0.05, cloudHigh: 0.35, convective: 1, cloudBase: 1300, cloudTop: 1900, rain: 0, snowfall: 0, fogDensity: 0, haze: 0.85, wetness: 0, thunder: 0, wind: [3.5, null] },
  cumulus: { cloudLow: 0.42, cloudMid: 0.05, cloudHigh: 0.12, convective: 1, cloudBase: 1150, cloudTop: 2500, rain: 0, snowfall: 0, fogDensity: 0, haze: 0.8, wetness: 0, thunder: 0, wind: [5, null] },
  overcast: { cloudLow: 0.97, cloudMid: 0.6, cloudHigh: 0.5, convective: 0, cloudBase: 650, cloudTop: 1350, rain: 0, snowfall: 0, fogDensity: 0, haze: 1.3, wetness: 0.1, thunder: 0, wind: [4, null] },
  rain: { cloudLow: 0.95, cloudMid: 0.95, cloudHigh: 0.9, convective: 0, cloudBase: 420, cloudTop: 3600, rain: 3.5, snowfall: 0, fogDensity: 0, haze: 1.7, wetness: 1, thunder: 0, wind: [5.5, 235] },
  storm: { cloudLow: 0.92, cloudMid: 0.85, cloudHigh: 0.7, convective: 0.35, cloudBase: 420, cloudTop: 3400, rain: 8, snowfall: 0, fogDensity: 0, haze: 1.6, wetness: 1, thunder: 0, wind: [18, 285], gust: 30 },
  thunderstorm: { cloudLow: 0.85, cloudMid: 0.7, cloudHigh: 0.9, convective: 1, cloudBase: 850, cloudTop: 10500, rain: 11, snowfall: 0, fogDensity: 0, haze: 1.5, wetness: 1, thunder: 1, wind: [9, 240], gust: 22 },
  fog: { cloudLow: 0.1, cloudMid: 0.1, cloudHigh: 0.2, convective: 0, rain: 0, snowfall: 0, fogDensity: 0.016, fogHeight: 45, haze: 1.8, wetness: 0.35, thunder: 0, wind: [0.8, null] },
  snow: { cloudLow: 0.97, cloudMid: 0.9, cloudHigh: 0.8, convective: 0, cloudBase: 380, cloudTop: 2600, rain: 0, snowfall: 1.6, fogDensity: 0, haze: 1.2, snow: 0.14, wetness: 0, thunder: 0, temperature: -2, wind: [2.5, null] },
  blizzard: { cloudLow: 1, cloudMid: 1, cloudHigh: 1, convective: 0, cloudBase: 260, cloudTop: 3200, rain: 0, snowfall: 6, fogDensity: 0.004, fogHeight: 160, haze: 1.8, snow: 0.38, wetness: 0, thunder: 0, temperature: -6, wind: [17, 320], gust: 27 },
});
export const PRESET_IDS = Object.freeze(Object.keys(PRESETS));

/** Puts a preset or single values over the state of the day. */
export function applyOverride(values, override, siteId) {
  const site = SITES[siteId];
  const set = typeof override === 'string' ? PRESETS[override] : override;
  const { wind, ...rest } = set;
  for (const [name, value] of Object.entries(rest)) {
    if (!RANGES[name]) continue;
    values[name] = clamp(value + (name === 'cloudBase' || name === 'cloudTop' ? site.ground : 0), ...RANGES[name]);
  }
  if (rest.convective !== undefined && rest.cloudTop === undefined) values.cloudTop = Math.max(values.cloudTop, values.cloudBase + 350);
  const touched = wind || rest.windX !== undefined || rest.windZ !== undefined;
  if (wind) {
    const from = (wind[1] ?? windFrom(values.windX, values.windZ)) * RAD;
    values.windX = -Math.sin(from) * wind[0];
    values.windZ = Math.cos(from) * wind[0];
  }
  if (touched) {
    const speed = Math.hypot(values.windX, values.windZ);
    if (rest.gust === undefined) values.gust = speed * 1.5;
    if (rest.waveHeight === undefined) {
      values.waveHeight = Math.max(windSea(site, speed, windFrom(values.windX, values.windZ)), site.maritime ? 0.22 : 0.01);
      if (speed > 3) { values.waveX = values.windX / speed; values.waveZ = values.windZ / speed; }
    }
  }
  values.humidity = humidityOf(values.temperature, Math.min(values.dewPoint, values.temperature));
  return values;
}

/** The weather in one word, for the readout and its icon. */
export function condition(v) {
  if (v.thunder > 0.5) return 'thunderstorm';
  if (v.snowfall > 0.05 && v.snowfall > v.rain) return v.snowfall > 2.5 && Math.hypot(v.windX, v.windZ) > 10 ? 'blizzard' : v.rain > 0.1 ? 'sleet' : 'snow';
  if (v.rain > 4) return 'heavyRain';
  if (v.rain > 0.5) return 'rain';
  if (v.rain > 0.04) return 'drizzle';
  if (v.fogDensity > 0.0035) return 'fog';
  const cover = 1 - (1 - v.cloudLow) * (1 - v.cloudMid * 0.8) * (1 - v.cloudHigh * 0.35);
  return cover > 0.88 ? 'overcast' : cover > 0.55 ? 'cloudy' : cover > 0.25 ? 'partlyCloudy' : cover > 0.1 ? 'fair' : 'clear';
}
