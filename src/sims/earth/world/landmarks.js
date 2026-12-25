/**
 * Buildings everybody knows by sight, modelled in code at their surveyed place: churches, windmills, the watchtower.
 * All share one material; each is one mesh, plus the moving parts of the mills. And the two ferries of Fanø on their route.
 */
import * as THREE from 'three/webgpu';
import { Model } from './landmarks/kit.js';
import { andreas, nordby, sonderho } from './landmarks/churches.js';
import { mill, wartturm } from './landmarks/mills.js';
import { FERRY, createRoute, ferry, timetable } from './landmarks/ferry.js';
import { harbour } from './landmarks/harbour.js';
import { createLandmarkMaterial } from './landmarks/material.js';
import { DATA_URL } from '../data/sources.js';

const MILLS = new Set(['sonderho_mill', 'koenigsmuehle', 'struckhof']);
/** the square of the ferry in Nordby: a model without a name on the map, seen from nearby only */
const HARBOUR = { id: 'harbour', model: 'harbour', x: 170, y: 0, z: -5550, range: 1800 };
HARBOUR.y = -(HARBOUR.x ** 2 + HARBOUR.z ** 2) / (2 * 6371000); // its heights are above the sea, and the sea falls away from the flat frame of the area
/** model → { build, flood: floodlight at the foot (klux) } */
const MODELS = {
  andreas: { build: andreas, flood: 0.004 }, nordby: { build: nordby, flood: 0.001 }, sonderho: { build: sonderho, flood: 0.0015 }, wartturm: { build: wartturm, flood: 0 },
  harbour: { build: (m) => m.at([-HARBOUR.x, 0, -HARBOUR.z], 0, () => harbour(m)), flood: 0 },
};
/** m – top of the models above the ground, for their labels */
const HEIGHTS = { andreas: 58, nordby: 19, sonderho: 11.5, wartturm: 10.5, sonderho_mill: 21, koenigsmuehle: 23, struckhof: 21 };
/** names of the buildings in the baked house data → model that replaces them */
const REPLACES = {
  'St.-Andreas-Kirche': 'andreas', Wartturm: 'wartturm', 'Königsmühle': 'koenigsmuehle', 'Windmühle Struckhof': 'struckhof',
  'Sønderho Mølle': 'sonderho_mill', 'Sønderho Kirke': 'sonderho', 'Nordby Kirke': 'nordby',
};
const RANGE = 14000; // m

const turnTowards = (from, to, most) => { const d = ((((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI; return from + Math.max(-most, Math.min(most, d)); };

export async function create(ctx) {
  let places = [];
  try {
    const res = await fetch(`${ctx.sources.base}landmarks.json`);
    if (res.ok) places = await res.json();
  } catch (error) {
    console.warn('earth landmarks:', error);
  }
  places = places.filter((p) => MODELS[p.model] || MILLS.has(p.model));
  const route = ctx.areaId === 'fanoe' ? await fetch(`${ctx.sources.base}ferry-route.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
  for (const p of places) p.top = HEIGHTS[p.model];
  const named = places;
  if (ctx.areaId === 'fanoe') places = [...places, { ...HARBOUR }];
  if (!places.length && !route) return { list: [], draws: () => false, dispose() {} };

  const { env } = ctx;
  const scans = ctx.materials.get('facade');
  const material = createLandmarkMaterial(ctx);
  const group = new THREE.Group();
  group.name = 'landmarks';
  ctx.world.add(group);
  const models = new Set(places.map((p) => p.model));
  const lamps = [];

  const mesh = (build, flood, paint = material) => {
    const m = new Model((name) => scans.index(name));
    build(m);
    const out = new THREE.Mesh(m.geometry(), paint);
    out.castShadow = true;
    out.receiveShadow = true;
    out.userData.flood = flood;
    out.userData.lamps = m.lamps;
    return out;
  };

  function build(place) {
    const root = new THREE.Group();
    root.name = place.id;
    root.position.set(place.x, place.y, place.z);
    root.rotation.y = -(place.rot ?? 0);
    if (MILLS.has(place.model)) {
      const parts = mill(place.model);
      const cap = mesh((m) => parts.cap(m), 0);
      cap.position.y = parts.capY;
      const sails = mesh((m) => parts.sails(m), 0);
      sails.position.set(0, parts.hub.y, parts.hub.z);
      // the shaft slopes a little towards the back
      sails.rotation.x = -0.12;
      cap.add(sails);
      root.add(mesh((m) => parts.body(m), 0.001), cap);
      place.cap = cap;
      place.sails = sails;
      place.angle = 0.4 + place.x * 0.01;
      place.speed = 0;
    } else root.add(mesh(MODELS[place.model].build, MODELS[place.model].flood));
    root.traverse((o) => { for (const l of o.userData.lamps ?? []) lamps.push({ ...l, x: l.x + place.x, y: l.y + place.y, z: l.z + place.z }); });
    if (lamps.length) ctx.lamps.set('landmarks', lamps);
    group.add(root);
    place.root = root;
  }

  // --- ferries ---------------------------------------------------------------------------------------------------------------
  const course = route && createRoute(route.points);
  const ships = [];
  const where = {};
  /** the painted sheet of the ferries and the material that shows it, once it has arrived */
  let paint = null;
  let gone = false;
  if (course) {
    loadSheet().catch((error) => {
      console.warn('earth ferry:', error);
      // without its paint the ship is white all over and has no railings
      if (!gone) use(new THREE.DataTexture(new Uint8Array([214, 214, 206, 0]), 1, 1), {});
    });
  }
  function use(sheet, options) {
    Object.assign(sheet, { name: 'ferry', flipY: false, colorSpace: THREE.SRGBColorSpace, needsUpdate: true, ...options });
    paint = { sheet, material: createLandmarkMaterial(ctx, sheet) };
  }
  async function loadSheet() {
    const res = await fetch(`${DATA_URL}models/ferry.webp`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const small = ctx.quality.materialSize < 1024 ? { resizeWidth: 2048, resizeHeight: 1024, resizeQuality: 'high' } : {};
    const image = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...small });
    if (gone) { image.close(); return; }
    use(new THREE.Texture(image), { anisotropy: ctx.quality.anisotropy, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true });
  }
  function sail({ eye, date, time }) {
    const minutes = env.localMinutes.value + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60000;
    for (let i = 0; i < 2; i++) {
      timetable(minutes % 1440, i, where);
      course.at(where.way, where);
      // ships pass each other port to port
      const aside = 26 * Math.min(1, where.way * 8, (1 - where.way) * 8) * where.direction;
      const [x, z] = [where.x - where.dz * aside, where.z + where.dx * aside];
      const near = Math.hypot(x - eye.x, z - eye.z) < RANGE && !!paint; // (no wake without a ship)
      env.ships.array[i].set(x, z, near ? where.moving : 0, near ? FERRY.length / 2 : 0);
      env.shipCourses.array[i].set(where.dx * where.direction, where.dz * where.direction, 0, 0);
      if (!ships[i]) {
        if (!near) continue;
        ships[i] = ships[1 - i]?.clone() ?? mesh(ferry, 0, paint.material);
        ships[i].name = `ferry ${i}`;
        ships[i].castShadow = ships[i].receiveShadow = true;
        ships[i].userData.flood = 0;
        group.add(ships[i]);
      }
      const ship = ships[i];
      ship.visible = near;
      if (!near) continue;
      const swell = Math.min(1, env.wind.value.length() / 14) * (0.35 + 0.65 * where.moving);
      const ground = ctx.terrain.heightAt(x, z); // the surveyed bed is less deep than the dredged channel: only dry ground lifts the ship
      const drop = (x * x + z * z) / (2 * 6371000); // the area frame is flat, the sea is not
      ship.position.set(x, Math.max(env.seaLevel.value + Math.sin(time * 0.7 + i) * 0.05 * swell, ground > -900 ? ground + 0.3 : -99) - drop, z);
      ship.rotation.set(Math.sin(time * 0.83 + i * 2) * 0.006 * swell, Math.atan2(where.dx, where.dz), Math.sin(time * 0.61 + i) * 0.012 * swell, 'YXZ');
    }
  }

  return {
    ships,
    /** for labels: { id, name: { en, de }, info: { en, de }, x, y, z, top } */
    list: named,
    /** true when a building of the house data is drawn here instead */
    draws: (name) => models.has(REPLACES[name]),
    get idle() { return (!course || !!paint) && places.every((p) => p.root || p.far); },
    update(tick) {
      const { dt, eye, date, cut } = tick;
      if (course) sail(tick);
      let budget = ctx.state.fast ? Infinity : 1;
      const wind = env.wind.value;
      const speed = wind.length();
      for (const p of places) {
        const distance = Math.hypot(p.x - eye.x, p.z - eye.z, p.y - eye.y);
        p.far = distance > (p.range ?? RANGE);
        if (!p.root && !p.far && budget-- > 0) build(p);
        if (!p.root) continue;
        p.root.visible = !p.far;
        if (!p.cap || p.far) continue;
        // sails face the wind; they turn by day in a fair breeze and are braked in a gale
        const yaw = Math.atan2(-wind.x, -wind.y);
        p.cap.rotation.y = cut ? yaw : turnTowards(p.cap.rotation.y, yaw, 0.03 * dt);
        const hour = date.getUTCHours() + 1;
        const target = speed < 3.5 || speed > 15 || hour < 9 || hour > 18 ? 0 : 0.35 + (speed - 3.5) * 0.11;
        p.speed = cut ? target : p.speed + Math.max(-0.1 * dt, Math.min(0.06 * dt, target - p.speed));
        p.angle = (p.angle + p.speed * dt) % (2 * Math.PI);
        p.sails.rotation.z = -p.angle;
      }
    },
    dispose() {
      ctx.lamps.set('landmarks', []);
      group.removeFromParent();
      group.traverse((o) => o.geometry?.dispose());
      material.dispose();
      gone = true;
      paint?.material.dispose();
      paint?.sheet.image.close?.();
      paint?.sheet.dispose();
    },
  };
}
