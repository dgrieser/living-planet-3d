/**
 * Date and time: the hour of the day with sunrise and sunset on its track, the day of the year, live or running at a chosen
 * pace. All times are the local time of the place.
 */
import { t, bindAttr, onLanguageChange, formatNumber, getLanguage, getLocale } from '../../../lib/i18n.js';
import { el, createSlider, createButton, createControlRow, createResetButton } from '../../../lib/ui.js';
import { localDayStart, localMinuteOfDay, MS_PER_DAY, TIME_RANGE } from '../model/clock.js';
import { riseSet } from '../model/ephemeris.js';

const KEYS = 'sims.earth';
/** simulated seconds per second */
const RATES = [{ id: 'real', rate: 1 }, { id: 'minute', rate: 60 }, { id: 'tenMinutes', rate: 600 }, { id: 'hour', rate: 3600 }];
/** the year passes at this pace, always at the same time of day */
const DAYS_PER_SECOND = 9;
const yearLength = (year) => (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / MS_PER_DAY;

const pad = (v) => String(v).padStart(2, '0');
const clockText = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(Math.floor(minutes % 60))}`;

/** Local date and time of an instant, e.g. „4. Juli 2026, 20:34“. */
export function formatInstant(ms, zone, options = { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) {
  // at sea there is only an offset, no named time zone
  const local = zone.timeZone ? ms : ms + zone.offsetMinutes(ms) * 60000;
  return new Intl.DateTimeFormat(getLanguage() === 'de' ? getLocale() : 'en-GB', { ...options, hourCycle: 'h23', timeZone: zone.timeZone ?? 'UTC' }).format(local);
}

/**
 * @param {{ clock: object, place: () => { lat: number, lon: number, zone: object }, onChange: () => void }} opts
 *   zone: { timeZone, offsetMinutes(ms) }; onChange runs after the visitor changed the time
 */
export function createTimeControls({ clock, place, onChange }) {
  const root = el('div', 'lp-group lp-earth-time');
  const offset = (ms) => place().zone.offsetMinutes(ms);
  let yearPlaying = false;
  let days = 0;

  // --- the day ----------------------------------------------------------------------------------------------------------
  const day = createSlider({
    labelKey: `${KEYS}.time.day`, min: 0, max: 1439, step: 1, value: 720, snapTo: NaN, format: clockText, // no minute of the day is a default to snap to
    onChange: (minutes) => {
      clock.setTime(localDayStart(clock.simTime, offset(clock.simTime)) + minutes * 60000);
      clock.setPlaying(false);
      changed();
    },
  });
  day.el.classList.add('lp-earth-day');
  const marks = el('div', 'lp-earth-marks', { 'aria-hidden': 'true' });
  const sunrise = el('span', 'lp-earth-marks__mark lp-earth-marks__mark--rise');
  const sunset = el('span', 'lp-earth-marks__mark lp-earth-marks__mark--set');
  marks.append(sunrise, sunset);
  day.el.append(marks);
  const play = createButton({
    labelKey: `${KEYS}.time.play`, icon: '▶', variant: 'primary', compact: true,
    onClick: () => {
      yearPlaying = false;
      if (clock.live) clock.setRate(60);
      else {
        if (!clock.playing && clock.rate === 1) clock.setRate(60);
        clock.setPlaying(!clock.playing);
      }
      changed();
    },
  });
  const live = createButton({
    labelKey: `${KEYS}.time.live`, ariaKey: `${KEYS}.time.liveHint`, slim: true,
    onClick: () => {
      yearPlaying = false;
      clock.goLive();
      changed();
    },
  });
  live.el.classList.add('lp-earth-live');
  bindAttr(live.el, { title: `${KEYS}.time.liveHint` });
  const dayRow = createControlRow(day, play, live);
  dayRow.el.classList.add('lp-earth-row');

  const rates = el('div', 'lp-presets lp-presets--compact lp-earth-rates', { role: 'group' });
  bindAttr(rates, { 'aria-label': `${KEYS}.time.rate` });
  const rateButtons = RATES.map(({ id, rate }) => {
    const b = createButton({ labelKey: `${KEYS}.time.rates.${id}`, onClick: () => { clock.setRate(rate); clock.setPlaying(true); changed(); } });
    b.el.classList.add('lp-presets__btn');
    rates.append(b.el);
    return { rate, el: b.el };
  });

  // --- the year ---------------------------------------------------------------------------------------------------------
  const localNoon = (ms) => localDayStart(ms, offset(ms)) + MS_PER_DAY / 2;
  const yearOf = (ms) => new Date(ms + offset(ms) * 60000).getUTCFullYear();
  const dayOf = (ms) => Math.floor((ms + offset(ms) * 60000 - Date.UTC(yearOf(ms), 0, 1)) / MS_PER_DAY) + 1;
  /** The same time of day on another day, across changes between summer and winter time. */
  function toDay(year, dayOfYear) {
    const minutes = localMinuteOfDay(clock.simTime, offset(clock.simTime));
    const noon = Date.UTC(year, 0, dayOfYear, 12);
    clock.setTime(localDayStart(noon, offset(noon)) + minutes * 60000);
  }
  const year = createSlider({
    labelKey: `${KEYS}.time.date`, min: 1, max: 365, step: 1, value: 180, snapTo: NaN,
    format: (v) => formatNumber(v, { maximumFractionDigits: 0 }),
    onChange: (v) => {
      yearPlaying = false;
      toDay(yearOf(clock.simTime), v);
      clock.setPlaying(false);
      changed();
    },
  });
  year.el.classList.add('lp-earth-year');
  // Any year, not only this one: a date field lies over the value of the slider. It is invisible because it would show the
  // date in the browser's language instead of the page's.
  const field = el('span', 'lp-earth-year__date');
  const dateText = el('span', null, { 'aria-hidden': 'true' });
  const date = el('input', null, { type: 'date', min: new Date(TIME_RANGE.min).toISOString().slice(0, 10), max: new Date(TIME_RANGE.max).toISOString().slice(0, 10), required: true });
  bindAttr(date, { 'aria-label': `${KEYS}.time.dateField` });
  date.addEventListener('change', () => {
    if (!date.value || !date.validity.valid) return;
    const [y, m, d] = date.value.split('-').map(Number);
    yearPlaying = false;
    toDay(y, Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / MS_PER_DAY) + 1);
    clock.setPlaying(false);
    changed();
  });
  date.addEventListener('click', () => {
    try {
      date.showPicker();
    } catch {
      /* an older browser: the field can still be typed into */
    }
  });
  field.append(dateText, date);
  year.el.querySelector('.lp-slider__value').replaceWith(field);
  const months = el('div', 'lp-earth-months', { 'aria-hidden': 'true' });
  year.el.append(months);
  const seasons = createButton({
    labelKey: `${KEYS}.time.playYear`, icon: '▶', compact: true,
    onClick: () => {
      yearPlaying = !yearPlaying;
      if (yearPlaying) {
        clock.setTime(clock.simTime);
        clock.setPlaying(false);
        days = 0;
      }
      changed();
    },
  });
  const today = createResetButton({
    labelKey: `${KEYS}.time.today`,
    onClick: () => {
      yearPlaying = false;
      const now = Date.now();
      toDay(yearOf(now), dayOf(now));
      changed();
    },
  });
  const yearRow = createControlRow(year, seasons, today);
  yearRow.el.classList.add('lp-earth-row');

  root.append(dayRow.el, rates, yearRow.el);

  // --- following the clock ------------------------------------------------------------------------------------------------
  let trackKey = '';
  function renderTrack(ms) {
    const start = localDayStart(ms, offset(ms));
    const { lat, lon } = place();
    const key = `${start}|${lat.toFixed(2)}|${lon.toFixed(2)}|${getLanguage()}`;
    if (key === trackKey) return;
    trackKey = key;
    const { rise, set } = riseSet('sun', new Date(start), lat, lon);
    const share = (at) => ((+at - start) / MS_PER_DAY) * 100;
    const [a, b] = [rise ? share(rise) : null, set ? share(set) : null];
    for (const [node, at, value, key2] of [[sunrise, a, rise, 'sunriseAt'], [sunset, b, set, 'sunsetAt']]) {
      node.hidden = at === null;
      if (at === null) continue;
      // sunrise ends and sunset begins at its mark: they never meet, however short the day
      node.style.width = `${(node === sunrise ? at : 100 - at).toFixed(1)}%`;
      node.textContent = t(`${KEYS}.time.${key2}`, { time: clockText(localMinuteOfDay(+value, offset(+value))) });
    }
    const [night, dusk, noon] = ['#1b2a55', '#e79a5e', '#9fd0f5'];
    day.input.style.setProperty('--lp-earth-track', a === null || b === null
      ? night
      : `linear-gradient(90deg, ${night} ${a - 6}%, ${dusk} ${a}%, ${noon} ${a + 7}%, ${noon} ${b - 7}%, ${dusk} ${b}%, ${night} ${b + 6}%)`);
  }
  function renderMonths() {
    months.replaceChildren(...Array.from({ length: 12 }, (_, i) => {
      const m = el('span');
      m.textContent = new Intl.DateTimeFormat(getLocale(), { month: 'narrow', timeZone: 'UTC' }).format(Date.UTC(2026, i, 15));
      return m;
    }));
    trackKey = '';
  }
  renderMonths();
  const unsubscribe = onLanguageChange(renderMonths);

  function update() {
    const ms = clock.simTime;
    const local = ms + offset(ms) * 60000;
    if (document.activeElement !== day.input || clock.live || clock.playing) day.setValue(Math.floor(localMinuteOfDay(ms, offset(ms))), { silent: true });
    year.input.max = String(yearLength(yearOf(ms)));
    if (document.activeElement !== year.input || clock.live || clock.playing || yearPlaying) year.setValue(dayOf(ms), { silent: true });
    const text = new Date(local).toISOString().slice(0, 10);
    if (document.activeElement !== date && date.value !== text) date.value = text;
    const long = formatInstant(ms, place().zone, { day: 'numeric', month: 'long', year: 'numeric' });
    if (dateText.textContent !== long) dateText.textContent = long;
    if (year.input.getAttribute('aria-valuetext') !== long) year.input.setAttribute('aria-valuetext', long);
    renderTrack(localNoon(ms));
    const running = !clock.live && clock.playing;
    play.setIcon(running ? '⏸' : '▶');
    play.setLabel(`${KEYS}.time.${running ? 'pause' : 'play'}`);
    seasons.setIcon(yearPlaying ? '⏸' : '▶');
    seasons.setLabel(`${KEYS}.time.${yearPlaying ? 'pauseYear' : 'playYear'}`);
    live.el.setAttribute('aria-pressed', String(clock.live));
    rates.hidden = !running;
    for (const { rate, el: b } of rateButtons) b.setAttribute('aria-pressed', String(clock.rate === rate));
  }
  function changed() {
    update();
    onChange();
  }

  return {
    /** the control that matters most */ headline: dayRow.el,
    el: root,
    update,
    get yearPlaying() { return yearPlaying; },
    stop() { yearPlaying = false; },
    /** Lets the year pass while its button is on. */
    advance(dt) {
      if (!yearPlaying) return;
      days += dt * DAYS_PER_SECOND;
      const whole = Math.floor(days);
      if (!whole) return;
      days -= whole;
      const ms = clock.simTime;
      toDay(yearOf(ms), dayOf(ms) + whole);
    },
    dispose() {
      unsubscribe();
      for (const c of [dayRow, yearRow]) c.dispose();
    },
  };
}
