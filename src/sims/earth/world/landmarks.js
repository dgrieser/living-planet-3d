/**
 * Buildings everybody knows by sight, modelled in code at their surveyed place: churches, windmills, the watchtower.
 * All share one material; each is one mesh, plus the moving parts of the mills. And the two ferries of Fanø on their route.
 */
import * as THREE from 'three/webgpu';
import { texture } from 'three/tsl';
import { highDetail } from '../core/quality.js';
import { landmarkContact } from './landmarks/contact.js';
import { Model } from './landmarks/kit.js';
import { FRONTS, frontage } from './landmarks/frontages.js';
import { CANVASES, SHEETS, distantFerry, paintSize } from './landmarks/paint.js';
import { MARINA, marina, marinaAt } from './landmarks/marina.js';
import { RESORT, resort } from './landmarks/resort.js';
import { GOLF, golf } from './landmarks/golf.js';
import { FOREST, playground, TEMPO, tempo } from './landmarks/playground.js';
import { SHOPS } from './landmarks/shops.js';
import { QUAY, quay, quayWalkAt } from './landmarks/quay.js';
import { andreas, nordby, sonderho } from './landmarks/churches.js';
import { mill, wartturm } from './landmarks/mills.js';
import { FERRY, createRoute, ferry, loadingRamp, timetable } from './landmarks/ferry.js';
import { harbour } from './landmarks/harbour.js';
import { HINGE } from '../model/passage.js';
import { deckAt, LANDING_HEIGHT, FERRYQUAY, ferryquay } from './landmarks/ferryquay.js';
import { FORESHORE, foreshore, jettyAt } from './landmarks/foreshore.js';
import { bunkers } from './landmarks/bunkers.js';
import { createSeals } from './landmarks/seals.js';
import { KIKKEBJERG, kikkebjerg, summitAt } from './landmarks/kikkebjerg.js';
import { PAELEBJERG, paelebjerg, platformAt } from './landmarks/paelebjerg.js';
import { HONEN, honen } from './landmarks/honen.js';
import { createWildlife } from './landmarks/wildlife.js';
import { createKites } from './landmarks/kites.js';
import { DANIBO, danibo, forecourtAt } from './landmarks/danibo.js';
import { createLandmarkMaterial } from './landmarks/material.js';
import { DATA_URL } from '../data/sources.js';

const MILLS = new Set(['sonderho_mill', 'koenigsmuehle', 'struckhof']);
/** models without a name on the map, seen from nearby only: the square and the quay of the ferry in Nordby, the house at the old quay */
const HARBOUR = { id: 'harbour', model: 'harbour', x: 170, z: -5550, range: 1800 };
const UNNAMED = [HARBOUR, HONEN, KIKKEBJERG, PAELEBJERG, FOREST, TEMPO, GOLF, RESORT, MARINA, ...SHOPS, ...FRONTS, { id: 'danibo', model: 'danibo', x: DANIBO.x, z: DANIBO.z, rot: -DANIBO.turn, range: 5000 }, QUAY, FERRYQUAY, FORESHORE]
  .map((p) => ({ ...p, y: -(p.x ** 2 + p.z ** 2) / (2 * 6371000) })); // their heights are above the sea, and the sea falls away from the flat frame of the area
/** model → { build, flood: floodlight at the foot (klux), sheet: painted picture on some of its faces, floor: (x, z) → what one stands on } */
const MODELS = {
  andreas: { build: andreas, flood: 0.004 }, nordby: { build: nordby, flood: 0.001 }, sonderho: { build: sonderho, flood: 0.0015 }, wartturm: { build: wartturm, flood: 0 },
  harbour: { build: (m) => m.at([-HARBOUR.x, 0, -HARBOUR.z], 0, () => harbour(m)), flood: 0 },
  kikkebjerg: { build: kikkebjerg, flood: 0, sheet: 'pilot', floor: summitAt },
  paelebjerg: { build: paelebjerg, flood: 0, floor: platformAt },
  honen: { build: honen, flood: 0 },
  tempo: { build: tempo, flood: 0 },
  golf: { build: golf, flood: 0, sheet: 'village' },
  marina: { build: marina, flood: 0, sheet: 'village', floor: marinaAt },
  resort: { build: resort, flood: 0, sheet: 'village' },
  front: { build: frontage, flood: 0, sheet: 'village' },
  playground: { build: playground, flood: 0 },
  shop: { build: (m, p) => m.at([0, p.level, 0], 0, () => p.build(m)), flood: 0, sheet: 'shops' },
  quay: { build: quay, flood: 0, floor: quayWalkAt },
  ferryquay: { build: ferryquay, flood: 0, floor: deckAt }, foreshore: { build: foreshore, flood: 0, floor: jettyAt },
  bunkers: { build: (m, place) => bunkers(m, place.bunkers), flood: 0 },
  danibo: { build: danibo, flood: 0, sheet: 'danibo', floor: forecourtAt },
};
/** m – bunkers are drawn by squares of this size */
const BUNKER_FIELD = 1500;
/** m – top of the models above the ground, for their labels */
const HEIGHTS = { andreas: 58, nordby: 19, sonderho: 13.5, wartturm: 10.5, sonderho_mill: 21, koenigsmuehle: 23, struckhof: 21 };
/** names of the buildings in the baked house data → model that replaces them */
const REPLACES = {
  'St.-Andreas-Kirche': 'andreas', Wartturm: 'wartturm', 'Königsmühle': 'koenigsmuehle', 'Windmühle Struckhof': 'struckhof',
  'Sønderho Mølle': 'sonderho_mill', 'Sønderho Kirke': 'sonderho', 'Nordby Kirke': 'nordby',
};
const RANGE = 14000; // m

const turnTowards = (from, to, most) => { const d = ((((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI; return from + Math.max(-most, Math.min(most, d)); };

export async function create(ctx) {
  /** Neighbouring bunkers are one model. */
  async function bunkerFields() {
    const list = await fetch(`${ctx.sources.base}bunkers.json`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    const fields = new Map();
    for (const b of list) {
      const key = `${Math.floor(b.x / BUNKER_FIELD)}_${Math.floor(b.z / BUNKER_FIELD)}`;
      if (!fields.has(key)) fields.set(key, { id: `bunkers ${key}`, model: 'bunkers', x: b.x, y: 0, z: b.z, range: 4500, bunkers: [] });
      const field = fields.get(key);
      field.bunkers.push({ ...b, x: b.x - field.x, z: b.z - field.z });
    }
    return [...fields.values()];
  }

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
  if (ctx.areaId === 'fanoe') places = [...places, ...UNNAMED.map((p) => ({ ...p }))];
  if (ctx.areaId === 'fanoe') places.push(...await bunkerFields());
  if (!places.length && !route) return { list: [], draws: () => false, dispose() {} };

  const { env } = ctx;
  const scans = ctx.materials.get('facade');
  const material = createLandmarkMaterial(ctx);
  const group = new THREE.Group();
  group.name = 'landmarks';
  ctx.world.add(group);
  const models = new Set(places.map((p) => p.model));
  const seals = ctx.areaId === 'fanoe' ? createSeals(ctx) : null;
  let wildlife;
  const kites = ctx.areaId === 'fanoe' ? createKites(ctx) : null;
  let lightsChanged = false;
  const floors = places.map((p) => MODELS[p.model]?.floor).filter(Boolean);
  for (const f of floors) ctx.terrain.floors.add(f);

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

  // --- painted sheets --------------------------------------------------------------------------------------------------------
  const paints = {};
  const pending = new Map();
  let decoder;

  async function decode(name, distant, signal) {
    const spec = SHEETS[name];
    const { renderer, quality } = ctx;
    const base = `${DATA_URL}models/${name}`;
    if (!distant && spec.compressed && highDetail(quality) &&
        ['bc', 'astc', 'etc2', 's3tc'].some((format) => renderer.hasFeature('texture-compression-' + format))) {
      try {
        const { createDecoder } = await import('./landmarks/compressed.js');
        if (signal.aborted) return;
        decoder ??= createDecoder(renderer);
        return await decoder.load(base + '.ktx2', spec.compressed);
      } catch (error) {
        if (signal.aborted) return;
        console.warn('earth compressed paint:', error);
      }
    }
    const res = await fetch(base + '.webp', { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const [resizeWidth, resizeHeight] = paintSize(name, quality, distant, false);
    const image = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', resizeWidth, resizeHeight, resizeQuality: 'high' });
    return new THREE.Texture(image);
  }

  function discard(sheet) {
    sheet.image.close?.();
    sheet.dispose();
  }

  function install(name, sheet, distant) {
    Object.assign(sheet, {
      name, flipY: false, colorSpace: THREE.SRGBColorSpace, needsUpdate: true,
      anisotropy: ctx.quality.anisotropy, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: !sheet.isCompressedTexture,
    });
    if (name === 'coats') {
      wildlife = createWildlife(ctx, sheet);
      return;
    }
    const existing = paints[name];
    if (existing) {
      const old = existing.binding.value;
      existing.binding.value = sheet;
      existing.distant = distant;
      discard(old);
    } else {
      const binding = texture(sheet);
      paints[name] = { binding, distant, material: createLandmarkMaterial(ctx, binding) };
    }
  }

  function loadPaint(name, distant = false) {
    if (pending.has(name) || paints[name]?.distant === distant) return;
    if (CANVASES[name]) return install(name, new THREE.CanvasTexture(CANVASES[name]()), distant);
    const request = new AbortController();
    pending.set(name, request);
    decode(name, distant, request.signal).catch((error) => {
      if (request.signal.aborted) return;
      console.warn('earth paint:', error);
      return new THREE.DataTexture(new Uint8Array(SHEETS[name].blank), 1, 1);
    }).then((sheet) => {
      if (!sheet) return;
      if (request.signal.aborted) discard(sheet);
      else install(name, sheet, distant);
    }).finally(() => {
      if (pending.get(name) === request) pending.delete(name);
    });
  }

  function releasePaint(name) {
    pending.get(name)?.abort();
    pending.delete(name);
    const paint = paints[name];
    if (paint) {
      paint.material.dispose();
      discard(paint.binding.value);
      delete paints[name];
    }
  }

  function painted({ sheet }) {
    if (!sheet) return true;
    loadPaint(sheet);
    return !!paints[sheet];
  }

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
    } else root.add(mesh((m) => MODELS[place.model].build(m, place), MODELS[place.model].flood, paints[MODELS[place.model].sheet]?.material));
    root.updateMatrixWorld(); // (has no parent yet: positions in the area)
    const at = new THREE.Vector3();
    const lamps = [];
    root.traverse((o) => { for (const l of o.userData.lamps ?? []) { at.set(l.x, l.y, l.z).applyMatrix4(o.matrixWorld); lamps.push({ ...l, x: at.x, y: at.y, z: at.z }); } });
    place.lamps = lamps;
    if (lamps.length) lightsChanged = true;
    group.add(root);
    place.root = root;
  }

  // --- ferries ---------------------------------------------------------------------------------------------------------------
  const course = route && createRoute(route.points);
  const ships = [];
  const where = {};
  let distant = true;
  const decks = [];
  function sail({ time, height }) {
    const eye = ctx.view.position;
    const minutes = env.localMinutes.value;
    let nearest = Infinity;
    for (let i = 0; i < 2; i++) {
      timetable(minutes % 1440, i, where);
      course.at(where.way, where);
      // ships pass each other port to port
      const aside = 26 * Math.min(1, where.way * 8, (1 - where.way) * 8) * where.direction;
      const [x, z] = [where.x - where.dz * aside, where.z + where.dx * aside];
      const distance = Math.hypot(x - eye.x, z - eye.z, height);
      nearest = Math.min(nearest, distance);
      const near = distance < RANGE && !!paints.ferry; // (no wake without a ship)
      env.ships.array[i].set(x, z, near ? where.moving : 0, near ? FERRY.length / 2 : 0);
      env.shipCourses.array[i].set(where.dx * where.direction, where.dz * where.direction, 0, 0);
      if (!ships[i]) {
        if (!near) continue;
        ships[i] = ships[1 - i]?.clone() ?? mesh(ferry, 0, paints.ferry.material);
        if (!ships[i].children.length) {
          const ramp = mesh(loadingRamp, 0);
          ships[i].add(ramp, ramp.clone());
        }
        ships[i].name = `ferry ${i}`;
        ships[i].castShadow = ships[i].receiveShadow = true;
        ships[i].userData.flood = 0;
        group.add(ships[i]);
      }
      const ship = ships[i];
      ship.visible = near;
      if (near) ship.material = paints.ferry.material;
      decks[i] = null;
      if (!near) continue;
      const swell = Math.min(1, env.wind.value.length() / 14) * (0.35 + 0.65 * where.moving);
      const ground = ctx.terrain.heightAt(x, z); // the surveyed bed is less deep than the dredged channel: only dry ground lifts the ship
      const drop = (x * x + z * z) / (2 * 6371000); // the area frame is flat, the sea is not
      const level = Math.max(env.seaLevel.value + Math.sin(time * 0.7 + i) * 0.05 * swell, ground > -900 ? ground + 0.3 : -99);
      const { dx, dz, way } = where;
      ship.position.set(x, level - drop, z);
      ship.rotation.set(0, Math.atan2(dx, dz), 0, 'YXZ');
      const end = way === 0 ? -1 : way === 1 ? 1 : 0;
      const deck = decks[i] = { x, z, dx, dz, height: level + 1.5, end };
      // Distance from the ship centre to the top of each surveyed slip.
      if (end < 0) Object.assign(deck, { reach: 29.85, shore: LANDING_HEIGHT });
      if (end > 0) Object.assign(deck, { reach: 42, shore: 2.05 });
      ship.children.forEach((ramp, k) => {
        const side = k ? 1 : -1;
        const span = side === end ? deck.reach - HINGE : 0.24;
        const rise = side === end ? deck.shore - deck.height : 1.58;
        ramp.position.set(0, 1.51, side * HINGE);
        ramp.rotation.set(-Math.atan2(rise, span), k ? 0 : Math.PI, 0, 'YXZ');
        ramp.scale.z = Math.hypot(span, rise);
      });
    }
    if (nearest > RANGE * 1.25) releasePaint('ferry');
    else if (nearest < RANGE * 1.1) {
      const focal = ctx.renderer.domElement.height / (2 * Math.tan(ctx.camera.fov * Math.PI / 360));
      distant = distantFerry(FERRY.length * focal / Math.max(1, nearest), distant);
      loadPaint('ferry', distant);
    }
  }

  return {
    obstacleAt: landmarkContact(places),
    footing(x, z) {
      if (ctx.areaId !== 'fanoe') return;
      if (Number.isFinite(jettyAt(x, z)) || Number.isFinite(marinaAt(x, z))) return 'wood';
      if (Number.isFinite(quayWalkAt(x, z)) || Number.isFinite(deckAt(x, z))) return 'paving';
    },
    ships, seals, decks, sail: course ? sail : null,
    get ferrySheet() { return paints.ferry?.binding.value; },
    /** for labels: { id, name: { en, de }, info: { en, de }, x, y, z, top } */
    list: named,
    /** true when a building of the house data is drawn here instead */
    draws: (name) => models.has(REPLACES[name]),
    get idle() { return !pending.size && places.every((p) => p.root || p.far); },
    update(tick) {
      const { dt, eye, date, cut } = tick;
      // Keep local paint through short climbs, then free it in orbit.
      if (ctx.areaId === 'fanoe' && tick.height < 12000 && !wildlife) loadPaint('coats');
      if (tick.height > 20000) {
        releasePaint('coats');
        wildlife?.dispose();
        wildlife = null;
      }
      seals?.update(tick);
      kites?.update(tick);
      wildlife?.update(tick);
      let budget = ctx.state.fast ? Infinity : 1;
      const wind = env.wind.value;
      const speed = wind.length();
      for (const p of places) {
        const distance = Math.hypot(p.x - eye.x, p.z - eye.z, p.y - eye.y);
        const range = p.range ?? RANGE;
        p.far = distance > range;
        // A tour used to pin every village and playground until changing
        // area. Keep a return margin and leave animated mills undisturbed.
        if (p.root && !p.cap && distance > range * 1.4 + 500) {
          group.remove(p.root);
          p.root.traverse((o) => o.geometry?.dispose());
          if (p.lamps.length) lightsChanged = true;
          p.root = p.cells = p.lamps = null;
        }
        if (!p.root && !p.far && painted(MODELS[p.model] ?? {}) && budget-- > 0) build(p);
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
      if (tick.height > 20000) {
        for (const name of [...Object.keys(CANVASES), 'danibo']) {
          if (!places.some((p) => p.root && MODELS[p.model]?.sheet === name)) releasePaint(name);
        }
      }
      if (lightsChanged) {
        ctx.lamps.set('landmarks', places.flatMap((p) => p.lamps ?? []));
        lightsChanged = false;
      }
    },
    dispose() {
      ctx.lamps.set('landmarks', []);
      seals?.dispose();
      kites?.dispose();
      wildlife?.dispose();
      for (const f of floors) ctx.terrain.floors.delete(f);
      group.removeFromParent();
      group.traverse((o) => o.geometry?.dispose());
      material.dispose();
      for (const request of pending.values()) request.abort();
      for (const name of Object.keys(paints)) releasePaint(name);
      decoder?.dispose();
    },
  };
}
