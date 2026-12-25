// Checks the weather and the seasons of the Living Earth (model/weatherModel.js, model/phenology.js): the climatological
// generator reproduces the monthly climate of both areas and never jumps, answers of the weather service become a clean series,
// wet ground dries within an hour or two of sun and wind, presets stay within their ranges, plants keep their calendar.
import * as Astronomy from 'astronomy-engine';
import {
  DAY, HOUR, PRESET_IDS, PRESETS, RANGES, SITES, applyOverride, climateSeries, condition, covers, derive, fromOpenMeteo, humidityOf, sample, solarElevation, windFrom, windSea,
} from '../src/sims/earth/model/weatherModel.js';
import { CROP_NAMES, cropState, dayOfYear, meadowState, season, seasonShift, speciesState, wildState } from '../src/sims/earth/model/phenology.js';

let failed = 0;
const check = (label, actual, expected, tolerance, unit = '') => {
  const ok = Math.abs(actual - expected) <= tolerance;
  if (!ok) failed++;
  console.log(`${ok ? '✔' : '✖'} ${label}: ${Number(actual.toPrecision(5))}${unit} (expected ${expected}${unit} ± ${tolerance}${unit})`);
};
const assert = (label, condition) => {
  if (!condition) failed++;
  console.log(`${condition ? '✔' : '✖'} ${label}`);
};

const PLACES = { luebbecke: { lat: 52.3028, lon: 8.6183 }, fanoe: { lat: 55.4, lon: 8.405 } };
const RAD = Math.PI / 180;

console.log('— basics —');
{
  const { lat, lon } = PLACES.luebbecke;
  const observer = new Astronomy.Observer(lat, lon, 0);
  let worst = 0;
  for (let i = 0; i < 400; i++) {
    const date = new Date(Date.UTC(2026, 0, 1) + i * 22.3 * HOUR);
    const e = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, true);
    const altitude = Astronomy.Horizon(date, observer, e.ra, e.dec).altitude;
    worst = Math.max(worst, Math.abs(Math.asin(solarElevation(+date, lat, lon)) / RAD - altitude));
  }
  check('Sun altitude against the ephemeris, worst of 400', worst, 0, 0.6, '°');
  check('relative humidity at 20 °C, dew point 9.3 °C', humidityOf(20, 9.3), 0.5, 0.01);
  check('wind that blows to the east comes from', windFrom(5, 0), 270, 1e-9, '°');
  check('wind that blows to the south comes from', windFrom(0, 5) % 360, 0, 1e-9, '°');
  check('North Sea waves off Fanø after a day of 15 m/s from the west', windSea(SITES.fanoe, 15, 270), 4.8, 1.2, ' m');
  assert('an east wind raises only small waves there', windSea(SITES.fanoe, 15, 90) < 0.8);
}

for (const [id, place] of Object.entries(PLACES)) {
  const site = SITES[id];
  const YEARS = 40;
  console.log(`— climatological generator, ${id}, ${YEARS} years —`);
  const start = Date.UTC(2031, 0, 1);
  const spinUp = 45 * 24;
  const series = climateSeries(id, place, start, YEARS * 8766, spinUp);
  const months = Array.from({ length: 12 }, () => ({ n: 0, temperature: 0, precipitation: 0, cover: 0, wind: 0 }));
  const raw = {};
  const v = {};
  let bad = 0;
  const extremes = { temperature: [99, -99], rain: 0, snow: 0, wave: 0, fogHours: 0, thunderHours: 0 };
  for (let i = spinUp; i < series.count; i++) {
    const ms = series.start + i * HOUR;
    sample(series, ms, raw);
    derive(raw, id, solarElevation(ms, place.lat, place.lon), v);
    if (Object.values(v).some((x) => !Number.isFinite(x)) || v.cloudTop <= v.cloudBase || v.wetness < 0 || v.wetness > 1 || v.cloudLow > 1) bad++;
    const m = months[new Date(ms).getUTCMonth()];
    m.n++;
    m.temperature += v.temperature;
    m.precipitation += raw.rain + raw.snowfall;
    m.cover += 1 - (1 - v.cloudLow) * (1 - v.cloudMid * 0.8) * (1 - v.cloudHigh * 0.5);
    m.wind += Math.hypot(v.windX, v.windZ);
    extremes.temperature = [Math.min(extremes.temperature[0], v.temperature), Math.max(extremes.temperature[1], v.temperature)];
    extremes.rain = Math.max(extremes.rain, v.rain);
    extremes.snow = Math.max(extremes.snow, v.snow);
    extremes.wave = Math.max(extremes.wave, v.waveHeight);
    extremes.fogHours += (v.fogDensity > 0.004) / YEARS;
    extremes.thunderHours += v.thunder / YEARS;
  }
  const worst = (f) => Math.max(...months.map((m, i) => Math.abs(f(m, i))));
  check('monthly mean temperature, worst month', worst((m, i) => m.temperature / m.n - site.temperature[i]), 0, 1.3, ' K');
  check('monthly precipitation, worst month', worst((m, i) => (m.precipitation / YEARS) / site.precipitation[i] - 1), 0, 0.4);
  check('yearly precipitation', months.reduce((a, m) => a + m.precipitation, 0) / YEARS, site.precipitation.reduce((a, b) => a + b, 0), 110, ' mm');
  check('monthly cloud cover, worst month', worst((m, i) => m.cover / m.n - site.cover[i]), 0, 0.14);
  check('monthly wind speed, worst month', worst((m, i) => m.wind / m.n / site.wind[i] - 1), 0, 0.2);
  assert(`every hour is finite and in range (${bad} bad)`, bad === 0);
  assert(`extremes are believable (${extremes.temperature.map((t) => t.toFixed(0)).join(' … ')} °C, rain ≤ ${extremes.rain.toFixed(0)} mm/h, snow ≤ ${(extremes.snow * 100).toFixed(0)} cm, waves ≤ ${extremes.wave.toFixed(1)} m)`,
    extremes.temperature[0] > -24 && extremes.temperature[1] < 41 && extremes.rain < 45 && extremes.snow < 1 && extremes.wave < 7.5);
  assert(`fog ${extremes.fogHours.toFixed(0)} h and thunder ${extremes.thunderHours.toFixed(0)} h in a year`, extremes.fogHours > 60 && extremes.fogHours < 700 && extremes.thunderHours > 5 && extremes.thunderHours < 90);

  const again = climateSeries(id, place, start + 20 * DAY, 48);
  const [a, b] = [{}, {}];
  let seam = 0;
  for (let h = 0; h < 47; h++) {
    sample(series, start + 20 * DAY + h * HOUR, a);
    sample(again, start + 20 * DAY + h * HOUR, b);
    seam = Math.max(seam, Math.abs(a.temperature - b.temperature), Math.abs(a.wetness - b.wetness), Math.abs(a.waveHeight - b.waveHeight), 10 * Math.abs(a.snow - b.snow));
  }
  check('the same date has the same weather in every block', seam, 0, 0.02);
}

console.log('— answers of the weather service —');
{
  const start = Date.UTC(2026, 6, 10) / 1000;
  const n = 48;
  const hours = Array.from({ length: n }, (_, i) => i);
  const wetHour = (i) => i >= 4 && i < 7;
  const hourly = {
    time: hours.map((i) => start + i * 3600),
    temperature_2m: hours.map((i) => (i > 44 ? null : 18 + 6 * Math.sin(((i - 9) / 24) * 2 * Math.PI))),
    dew_point_2m: hours.map(() => 11),
    rain: hours.map((i) => (wetHour(i) ? 2 : 0)), showers: hours.map(() => 0), snowfall: hours.map(() => 0), snow_depth: hours.map(() => 0),
    weather_code: hours.map((i) => (wetHour(i) ? 61 : 1)),
    cloud_cover_low: hours.map((i) => (wetHour(i) ? 95 : 15)), cloud_cover_mid: hours.map(() => 20), cloud_cover_high: hours.map(() => 30),
    visibility: hours.map((i) => (i === 30 ? 400 : 24000)),
    wind_speed_10m: hours.map(() => 4), wind_direction_10m: hours.map(() => 270), wind_gusts_10m: hours.map(() => 8),
  };
  const place = PLACES.luebbecke;
  const series = fromOpenMeteo({ hourly }, 'luebbecke', place);
  check('hours without data are cut off at the end', series.count, 45, 0);
  const at = (h) => sample(series, (start + h * 3600) * 1000);
  check('west wind blows to the east', at(10).windX, 4, 1e-4, ' m/s');
  check('sums of an hour give the rate in its middle', at(5).rain, 2, 1e-6, ' mm/h');
  check('ground in the rain', at(6).wetness, 1, 0.02);
  assert(`dry two hours after the rain on a summer morning (${at(9.5).wetness.toFixed(2)})`, at(9.5).wetness < 0.35);
  const fog = derive(at(30), 'luebbecke', 0);
  check('visibility of 400 m in fog', 3.912 / fog.fogDensity, 400, 60, ' m');
  assert('an instant outside the series is not covered', !covers(series, (start - 60) * 1000) && covers(series, (start + 3600) * 1000));
  assert('an empty answer gives no series', fromOpenMeteo({ hourly: { time: [] } }, 'luebbecke', place) === null && fromOpenMeteo(null, 'luebbecke', place) === null);
  // nothing jumps between two frames of a fast time-lapse
  let jump = 0;
  const [a, b] = [{}, {}];
  for (let m = 0; m < 40 * 60; m += 5) {
    derive(at(m / 60), 'luebbecke', 0.3, a);
    derive(at((m + 1) / 60), 'luebbecke', 0.3, b);
    jump = Math.max(jump, Math.abs(a.cloudLow - b.cloudLow), Math.abs(a.temperature - b.temperature) / 5, Math.abs(a.cloudBase - b.cloudBase) / 1500, Math.abs(a.wetness - b.wetness));
  }
  check('largest change within a minute', jump, 0, 0.03);
}

console.log('— presets —');
for (const id of Object.keys(PLACES)) {
  const day = {};
  derive(sample(climateSeries(id, PLACES[id], Date.UTC(2032, 6, 1), 24), Date.UTC(2032, 6, 1, 12)), id, 0.8, day);
  const wrong = PRESET_IDS.filter((name) => {
    const v = applyOverride({ ...day }, name, id);
    return Object.entries(RANGES).some(([k, [lo, hi]]) => !(v[k] >= lo && v[k] <= hi)) || v.cloudTop <= v.cloudBase;
  });
  assert(`all ${PRESET_IDS.length} presets stay within the ranges at ${id}${wrong.length ? `: ${wrong.join()}` : ''}`, wrong.length === 0);
  const words = PRESET_IDS.map((name) => condition(applyOverride({ ...day }, name, id)));
  assert(`their names agree with the readout (${words.join(', ')})`, ['clear', 'partlyCloudy', 'partlyCloudy', 'overcast', 'rain', 'heavyRain', 'thunderstorm', 'fog', 'snow', 'blizzard'].every((w, i) => words[i] === w || (i === 1 && words[i] === 'fair')));
  assert('single values can be set', applyOverride({ ...day }, { rain: 500, cloudLow: 0.5 }, id).rain === RANGES.rain[1]);
}
assert('no preset names an unknown value', Object.values(PRESETS).every((p) => Object.keys(p).every((k) => k === 'wind' || RANGES[k])));

console.log('— seasons —');
{
  const day = (m, d) => dayOfYear(Date.UTC(2026, m - 1, d));
  const west = seasonShift({ latitude: 52.3 });
  const island = seasonShift({ latitude: 55.4 });
  const firstDay = (name, key, level, shift, from = 1) => { for (let d = from; d < 366; d++) if (speciesState(name, d, shift)[key] >= level) return d; return 366; };
  check('Lübbecke: birch in half leaf', firstDay('birch', 'leaves', 0.5, west), day(4, 20), 8, '. day');
  check('Lübbecke: beech in half leaf', firstDay('beech', 'leaves', 0.5, west), day(5, 1), 7, '. day');
  check('Fanø is later in spring by', firstDay('birch', 'leaves', 0.5, island) - firstDay('birch', 'leaves', 0.5, west), 10, 4, ' days');
  check('a spring 2 K warmer brings the leaves forward by', firstDay('beech', 'leaves', 0.5, west) - firstDay('beech', 'leaves', 0.5, seasonShift({ latitude: 52.3, springAnomaly: 2 })), 8, 2, ' days');
  const june = season(day(6, 15), west);
  assert(`full green in mid June (leaves ${june.leaves.toFixed(2)}, autumn ${june.autumn.toFixed(2)})`, june.leaves > 0.98 && june.autumn < 0.02);
  const october = season(day(10, 22), west);
  assert(`autumn colour in late October (leaves ${october.leaves.toFixed(2)}, autumn ${october.autumn.toFixed(2)})`, october.leaves > 0.5 && october.autumn > 0.5);
  assert(`bare in December (${season(day(12, 5), west).leaves.toFixed(2)})`, season(day(12, 5), west).leaves < 0.03);
  assert('rapeseed yellow on 5 May, not on 5 April or 5 June', cropState('rapeseed', day(5, 5), west).bloom > 0.8 && cropState('rapeseed', day(4, 5), west).bloom < 0.05 && cropState('rapeseed', day(6, 5), west).bloom < 0.05);
  assert('wheat golden in late July, stubble in mid August', cropState('winter_wheat', day(7, 25), west).ripe > 0.9 && cropState('winter_wheat', day(8, 15), west).stubble > 0.5);
  assert('maize higher than a man in August, gone in November', cropState('maize', day(8, 20), west).height > 2 && cropState('maize', day(11, 5), west).height < 0.3);
  assert('heather blooms at the end of August only', wildState(day(8, 25), west).heather > 0.9 && wildState(day(7, 15), west).heather < 0.05 && wildState(day(10, 10), west).heather < 0.05);
  assert('a meadow is short after the first cut in late May and tall before', meadowState(day(5, 17), west).height > 0.45 && meadowState(day(5, 21), west).height < 0.12);
  let rough = 0;
  let outside = 0;
  for (let d = 1; d < 365; d++) {
    for (const f of [(x) => season(x, island), (x) => speciesState('oak', x, island), (x) => wildState(x, island)]) {
      const [p, q] = [{ ...f(d) }, f(d + 1)];
      for (const k of Object.keys(p)) {
        rough = Math.max(rough, Math.abs(p[k] - q[k]));
        if (!(p[k] >= 0 && p[k] <= 1)) outside++;
      }
    }
    for (const name of CROP_NAMES) {
      const c = cropState(name, d, island, 0.7);
      if (Object.entries(c).some(([k, x]) => !(x >= 0 && x <= (k === 'height' ? 3 : 1)))) outside++;
    }
  }
  check('largest change from one day to the next', rough, 0, 0.2);
  assert(`all states within 0 … 1 (${outside} outside)`, outside === 0);
  const [before, after] = [season(365.9, west), season(1, west)];
  assert('no jump at New Year', Object.keys(after).every((k) => Math.abs(before[k] - after[k]) < 0.03));
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
