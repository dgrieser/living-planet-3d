/**
 * The weather of the area at the simulated instant, written into env every frame.
 *
 * Real weather comes from Open-Meteo (hourly model analyses and forecasts, no key): the days around now from the forecast
 * service, older dates since 1940 from the archive. Beyond the forecast, or offline, the climatological generator of
 * model/weatherModel.js answers with typical weather for the date; `status.source` says which one is on. Presets and single
 * values can be set by hand on top.
 */
import {
  ARCHIVE_VARIABLES, DAY, FORECAST_VARIABLES, HOUR, PRESET_IDS, PRESETS, RANGES, applyOverride, climateSeries, condition, covers, derive, fromOpenMeteo, monthly, sample, SITES,
  solarElevation, windFrom,
} from '../model/weatherModel.js';
import { dayOfYear, season, seasonShift } from '../model/phenology.js';
import { localMinuteOfDay, timeZoneOffsetMinutes } from '../model/clock.js';
import { createGlobalClouds } from './globalClouds.js';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
const PAST_DAYS = 12;
const FORECAST_DAYS = 16;
const ARCHIVE_START = Date.UTC(1940, 0, 1);
const ARCHIVE_FROM = ARCHIVE_START + 9 * DAY;
const CLIMATE_BLOCK = 20 * DAY;
/** A block of data is asked for once the clock has stayed with it this long (s): scrubbing does not flood the service. */
const SETTLE = 0.35;
const TIMEOUT = 12000;
const EASE = 2; // s, when the user or the source changes the weather

const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const smooth = (t) => t * t * (3 - 2 * t);

/** Weather data by date, cached in memory; nothing is asked twice. */
function createClient(siteId, place) {
  const series = new Map(); // key → series | null (not available)
  const climate = new Map();
  const loading = new Map();
  let wanted = null;
  let since = 0;
  let blocked = 0; // no requests before this time, after a failure

  const query = (extra) => new URLSearchParams({ latitude: place.lat, longitude: place.lon, wind_speed_unit: 'ms', timeformat: 'unixtime', timezone: 'GMT', ...extra });
  async function load(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
    if (!response.ok) throw new Error(`weather service: ${response.status}`);
    return response.json();
  }

  /** Which block of real data holds this instant; null where none exists. */
  function blockOf(ms, now) {
    if (ms < ARCHIVE_FROM || ms > now + (FORECAST_DAYS - 1) * DAY) return null;
    if (ms > now - (PAST_DAYS - 2) * DAY) return `now-${Math.floor(now / HOUR)}`;
    return iso(ms).slice(0, 7);
  }
  function urlOf(key, now) {
    if (key.startsWith('now')) return `${FORECAST_URL}?${query({ hourly: FORECAST_VARIABLES.join(), past_days: PAST_DAYS, forecast_days: FORECAST_DAYS })}`;
    const [y, m] = key.split('-').map(Number);
    // a few days more: ground and sea remember them
    const end = Math.min(Date.UTC(y, m, 1), now - DAY);
    return `${ARCHIVE_URL}?${query({ hourly: ARCHIVE_VARIABLES.join(), start_date: iso(Math.max(ARCHIVE_START, Date.UTC(y, m - 1, 1) - 6 * DAY)), end_date: iso(end) })}`;
  }
  function request(key, now) {
    if (loading.has(key) || series.has(key) || now < blocked) return;
    const job = load(urlOf(key, now)).then((answer) => {
      series.set(key, fromOpenMeteo(answer, siteId, place));
      if (key.startsWith('now')) for (const old of series.keys()) if (old.startsWith('now') && old !== key) series.delete(old);
      if (series.size > 30) series.delete(series.keys().next().value);
    }).catch(() => { blocked = Date.now() + 20000; }).finally(() => loading.delete(key));
    loading.set(key, job);
  }

  function climateAt(ms) {
    const block = Math.floor(ms / CLIMATE_BLOCK);
    if (!climate.has(block)) {
      if (climate.size > 4) climate.delete(climate.keys().next().value);
      climate.set(block, climateSeries(siteId, place, block * CLIMATE_BLOCK, CLIMATE_BLOCK / HOUR + 1));
    }
    return climate.get(block);
  }

  return {
    get loading() { return loading.size > 0; },
    /** @returns {{ series, source }} the best data for the instant that is here already; starts loading better ones */
    at(ms, dt, urgent) {
      const now = Date.now();
      const key = blockOf(ms, now);
      if (key !== wanted) { wanted = key; since = 0; }
      since += dt;
      if (key && (since >= SETTLE || urgent)) request(key, now);
      let data = key ? series.get(key) : null;
      // the hour has turned: keep the last forecast until the next one is here
      if (!data && key?.startsWith('now')) for (const [k, s] of series) if (k.startsWith('now')) data = s;
      if (data && covers(data, ms)) return { series: data, source: Math.abs(ms - now) < 90 * 60000 ? 'live' : ms > now ? 'forecast' : 'archive' };
      return { series: climateAt(ms), source: 'climate' };
    },
    /** Is the data for the wanted instant still on its way? */
    waiting: () => !!wanted && !series.has(wanted) && Date.now() >= blocked,
    load, query,
  };
}

/** How warm a year's spring and autumn were and how dry the ground is: daily means of that year against the climate. */
function createYear(client, siteId, place) {
  const site = SITES[siteId];
  const years = new Map();
  let shift = seasonShift({ latitude: place.lat });
  let shiftKey = '';
  async function load(year, now) {
    years.set(year, null);
    const end = Math.min(Date.UTC(year, 9, 31), now - 3 * DAY);
    const start = Date.UTC(year, 1, 1);
    if (end - start < 40 * DAY) return;
    try {
      const { daily } = await client.load(`${ARCHIVE_URL}?${client.query({ daily: 'temperature_2m_mean,precipitation_sum', start_date: iso(start), end_date: iso(end) })}`);
      const days = daily.time.map((t, i) => ({ day: dayOfYear(t * 1000), t: daily.temperature_2m_mean[i], rain: daily.precipitation_sum[i] ?? 0 })).filter((d) => Number.isFinite(d.t));
      const anomaly = (a, b) => {
        const part = days.filter((d) => d.day >= a && d.day < b);
        return part.length < (b - a) * 0.6 ? 0 : part.reduce((sum, d) => sum + d.t - monthly(site.temperature, d.day), 0) / part.length;
      };
      // water left for the grass: rain against what a day of the season evaporates, 80 mm of storage
      let store = 80;
      const dry = new Map(days.map((d) => {
        store = Math.min(80, Math.max(0, store + d.rain - Math.max(0.2, 0.19 * d.t)));
        return [Math.floor(d.day), 1 - store / 80];
      }));
      years.set(year, { springAnomaly: anomaly(46, 106), autumnAnomaly: anomaly(244, 304), dry });
    } catch {
      // the average year stands in
    }
  }
  return {
    at(ms, now, settled) {
      const year = new Date(ms).getUTCFullYear();
      if (settled && ms <= now + 16 * DAY && ms >= ARCHIVE_FROM && !years.has(year)) load(year, now);
      const known = years.get(year);
      const key = `${year}|${!!known}`;
      if (key !== shiftKey) {
        shiftKey = key;
        shift = seasonShift({ latitude: place.lat, springAnomaly: known?.springAnomaly, autumnAnomaly: known?.autumnAnomaly });
      }
      return { shift, dryness: Math.max(0, ((known?.dry.get(Math.floor(dayOfYear(ms))) ?? 0) - 0.6) / 0.4) };
    },
  };
}

/** Values that blend when the weather changes; the rest follows at once. */
const BLENDED = Object.freeze([
  'temperature', 'dewPoint', 'humidity', 'rain', 'snowfall', 'cloudLow', 'cloudMid', 'cloudHigh', 'cloudBase', 'cloudTop', 'convective', 'windX', 'windZ', 'gust', 'haze', 'fogDensity', 'fogHeight',
  'fogBase', 'snow', 'wetness', 'waveHeight', 'waveX', 'waveZ', 'thunder',
]);

export function create(ctx) {
  const { env, state, areaId } = ctx;
  const place = ctx.area.origin;
  const client = createClient(areaId, place);
  const year = createYear(client, areaId, place);
  const globalClouds = createGlobalClouds(ctx);

  const raw = {};
  const target = {};
  const values = {};
  const from = {};
  const seasonNow = { leaves: 1, autumn: 0, spring: 0, grass: 1 };
  const seasonTarget = {};
  const status = { source: 'climate', time: new Date(), values, condition: 'clear', season: seasonNow, shift: seasonShift({ latitude: place.lat }) };
  let override = null;
  let lastSource = '';
  let blend = 1;
  let started = false;
  let settled = 0;
  let previous = 0;
  let zoneHour = NaN;
  let zoneOffset = 0;
  let waited = 0;

  if (import.meta.env.DEV) {
    const preset = new URLSearchParams(globalThis.location?.search).get('weather');
    if (PRESETS[preset]) override = preset;
  }

  function ease() {
    for (const k of BLENDED) from[k] = values[k];
    blend = 0;
  }

  function writeEnv(time) {
    const v = values;
    // squalls: the mean wind itself swells and falls within some ten seconds
    const swell = Math.sin(time * 0.61) * 0.5 + Math.sin(time * 0.27 + 1.3) * 0.5;
    const speed = Math.hypot(v.windX, v.windZ);
    const gusty = 1 + 0.22 * swell * Math.min(1.5, Math.max(0, v.gust - speed) / Math.max(1, speed));
    env.wind.value.set(v.windX * gusty, v.windZ * gusty);
    env.wetness.value = v.wetness;
    env.snow.value = v.snow;
    env.rain.value = v.rain;
    env.snowfall.value = v.snowfall;
    env.cloudCover.value.set(v.cloudLow, v.cloudMid, v.cloudHigh);
    env.cloudBase.value = v.cloudBase;
    env.cloudTop.value = v.cloudTop;
    if (env.cloudType) env.cloudType.value = v.convective;
    // the atmosphere's tables are computed again when the haze changes: small steps instead of every frame
    env.haze.value = Math.round(v.haze * 25) / 25;
    env.fogDensity.value = v.fogDensity;
    env.fogHeight.value = v.fogHeight;
    env.fogBase.value = v.fogBase;
    env.waveHeight.value = v.waveHeight;
    const wave = Math.hypot(v.waveX, v.waveZ) || 1;
    env.waveDir.value.set(v.waveX / wave, v.waveZ / wave);
    env.leaves.value = seasonNow.leaves;
    env.autumn.value = seasonNow.autumn;
    env.spring.value = seasonNow.spring;
    env.grass.value = seasonNow.grass;
  }

  return {
    status, values, globalClouds,
    presets: PRESET_IDS, ranges: RANGES,
    /** False while the weather of the shown date is loading (at most a few seconds). */
    get idle() { return (!client.waiting() || waited > 6) && globalClouds.idle; },
    get override() { return override; },
    /** null: the weather of the date; a preset name; or single values ({ rain: 5, cloudLow: 1, … }, see `ranges`). */
    setOverride(next) {
      override = typeof next === 'string' ? (PRESETS[next] ? next : null) : next ? { ...next } : null;
      if (started) ease();
    },
    before(tick) {
      const ms = +tick.date;
      const now = Date.now();
      const { dt } = tick;
      // time-lapse: single hours would flicker past, and no block stays long enough to be loaded
      settled = Math.abs(ms - previous) > 3 * DAY * Math.max(dt, 0.001) && previous ? 0 : settled + dt;
      previous = ms;
      const { series, source } = client.at(ms, dt, state.fast || !started);
      waited = client.waiting() ? waited + dt : 0;
      sample(series, ms, raw);
      derive(raw, areaId, solarElevation(ms, place.lat, place.lon), target);
      if (override) applyOverride(target, override, areaId);

      const yearState = year.at(ms, now, settled > SETTLE);
      const day = dayOfYear(ms);
      season(day, yearState.shift, yearState.dryness, seasonTarget);
      status.shift = yearState.shift;

      const data = override ? 'manual' : source;
      const immediate = !started || tick.cut || state.fast;
      if (data !== lastSource) {
        if (!immediate && blend >= 1) ease();
        lastSource = data;
      }
      if (immediate) blend = 1;
      if (blend < 1) {
        blend = Math.min(1, blend + dt / EASE);
        const k = smooth(blend);
        for (const name of BLENDED) values[name] = from[name] + (target[name] - from[name]) * k;
      } else {
        const k = immediate ? 1 : 1 - Math.exp(-dt / 0.3);
        for (const name of BLENDED) values[name] = values[name] === undefined ? target[name] : values[name] + (target[name] - values[name]) * k;
      }
      const s = immediate ? 1 : 1 - Math.exp(-dt / 0.6);
      for (const name of ['leaves', 'autumn', 'spring', 'grass']) seasonNow[name] += (seasonTarget[name] - seasonNow[name]) * s;
      started = true;

      env.dayOfYear.value = day;
      const hour = Math.floor(ms / HOUR);
      if (hour !== zoneHour) {
        zoneHour = hour;
        zoneOffset = timeZoneOffsetMinutes(ctx.area.timeZone, ms);
      }
      env.localMinutes.value = localMinuteOfDay(ms, zoneOffset);
      writeEnv(tick.time);

      status.source = data;
      status.time = tick.date;
      status.windSpeed = Math.hypot(values.windX, values.windZ);
      status.windFrom = windFrom(values.windX, values.windZ);
      status.condition = condition(values);
      globalClouds.update(ms, now, dt);
    },
    dispose() { globalClouds.dispose(); },
  };
}
