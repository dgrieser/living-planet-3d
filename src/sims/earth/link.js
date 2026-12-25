/**
 * Links to a view. The router of the site owns the hash, so the state travels in the query:
 * ?area=fanoe&view=55.4322,8.3535,1.7,292,-3&time=2026-08-27T18:20Z&weather=fair&water=drained#/sim/earth
 */
import { PRESETS } from './model/weatherModel.js';
import { findMoment } from './model/moments.js';
import { AREAS } from './data/sources.js';

/** @returns {{ area?: string, pose?: object, time?: number|'live', weather?: string, moment?: object, water?: number|'drained' }} only what is there and valid */
export function readLink(query) {
  const link = {};
  const area = query.get('area');
  if (Object.hasOwn(AREAS, area ?? '')) link.area = area;
  const moment = findMoment(query.get('moment'));
  if (moment) {
    link.moment = moment;
    link.area = moment.area;
  }
  const view = query.get('view')?.split(',').map(Number) ?? [];
  if (view.length === 5 && view.every(Number.isFinite) && Math.abs(view[0]) <= 90 && Math.abs(view[1]) <= 180) {
    const [lat, lon, agl, heading, pitch] = view;
    link.pose = { lat, lon, agl: Math.min(5e7, Math.max(1.5, agl)), heading, pitch: Math.min(86, Math.max(-90, pitch)) };
  }
  const time = query.get('time');
  if (time === 'live') link.time = 'live';
  else if (time && Number.isFinite(Date.parse(time))) link.time = Date.parse(time);
  if (Object.hasOwn(PRESETS, query.get('weather') ?? '')) link.weather = query.get('weather');
  const water = query.get('water');
  if (water === 'drained') link.water = water;
  else if (water && Number.isFinite(Number(water))) link.water = Number(water);
  return link;
}

export function writeLink({ area, pose, time, weather, moment, water }) {
  const query = new URLSearchParams({
    area,
    view: [pose.lat.toFixed(6), pose.lon.toFixed(6), pose.agl.toFixed(pose.agl < 100 ? 1 : 0), pose.heading.toFixed(1), pose.pitch.toFixed(1)].join(),
    time: time === 'live' ? time : `${new Date(time).toISOString().slice(0, 16)}Z`,
  });
  if (moment) query.set('moment', moment);
  if (weather) query.set('weather', weather);
  if (water !== undefined) query.set('water', String(water));
  // commas and colons are fine in a query and keep the link readable
  return `${location.origin}${location.pathname}?${query.toString().replace(/%2C/g, ',').replace(/%3A/g, ':')}#/sim/earth`;
}
