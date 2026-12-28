/**
 * The furniture of streets and land (tools/earth-pipeline/PRODUCTS.md, props.bin.gz): lamps, signs, benches, fences, hedges, masts, boats …
 * Everything that stands still is merged by cells into meshes with one material: detailed models in cells of 64 m around the
 * camera, simple ones in cells of 256 m, tall things in cells of 4 km. Flags, rotors, wires and the glow of the lamps are drawn by
 * modules of their own (props/).
 */
import * as THREE from 'three/webgpu';
import { loadBundle } from '../core/bundle.js';
import { LAMP_COLOR } from '../sky/lamps.js';
import { AFLOAT, Batch, TIER } from './props/shape.js';
import { createModels, lampHead } from './props/models.js';
import { createSigns } from './props/signs.js';
import { createPropMaterial } from './props/materials.js';
import { JOINT, PIECE, RANGE as LINE_RANGE, buildPiece, joinHedges } from './props/lines.js';
import { BURN, createGlow } from './props/lights.js';
import { createWires } from './props/wires.js';
import { createTurbines } from './props/turbines.js';
import { CLOTH, createFlags } from './props/flags.js';
import { terraceFlags } from './landmarks/stoppestedet.js';
import { quayWalkAt } from './landmarks/quay.js';
import { quayAt } from './landmarks/ferryquay.js';

const SMALL = 64;
const LARGE = 256;
const WIDE = 4096;
const PER = LARGE / SMALL;
/** Metres up to which the cells of 256 m are drawn, at quality.props = 1. */
const REACH = 540;
const WIDE_REACH = 6400;
/** Metres up to which the cells of each tier cast shadows. */
const SHADOW = { near: 90, far: 200, wide: 0 };

/** Milliseconds per frame for building cells. */
const BUDGET = 2.5;

/** Metres where each kind has faded out. */
const RANGE = {
  street_lamp: 540, bench: 190, bin: 170, traffic_sign: 260, traffic_light: 380, bus_shelter: 480, bollard: 160, post_box: 190, info_board: 240, flagpole: 520, statue: 300, fountain: 420,
  playground: 340, picnic_table: 230, manhole: 45, boulder: 320, beach_marker: 300, table_set: 260, christmas_tree: 520, bicycle_stand: 160, gravestone: 190, gate: 260, hunting_stand: 520, street_cabinet: 200,
};
/** Large things: detailed in the cells of 256 m, simple in those of 4 km. */
const WIDE_RANGE = { mast: 6000, power_tower: 5600, power_pole: 1500, buoy: 1300, boat: 1900 };

/** Same random number for the same place. */
const chance = (x, z, salt = 0) => {
  const v = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return v - Math.floor(v);
};

export async function create(ctx) {
  const { world, env } = ctx;
  if (!ctx.materials.get('facade') || !ctx.materials.get('leaves')) return null;
  const bundle = await loadBundle(`${ctx.sources.base}props.bin.gz`).catch(() => null);
  if (!bundle) return null;
  const { meta, data } = bundle;
  const danish = ctx.areaId === 'fanoe';
  const signs = createSigns(ctx);
  const models = createModels({ danish });
  const look = createPropMaterial(ctx, signs);
  const batch = new Batch();
  const share = ctx.quality.props;

  // --- what stands where ------------------------------------------------------------------------------------------------------
  const kindName = (i) => meta.pointKinds[data.kind[i]];
  const variantName = (kind, v) => meta.variants[kind]?.[v] ?? v;
  const small = [];
  const wide = [];
  const lamps = [];
  const glows = [];
  const turbines = [];
  const poles = danish ? terraceFlags(CLOTH.dannebrog) : [];
  for (let i = 0; i < meta.count; i++) {
    const kind = kindName(i);
    // Keep the bench on the verge of the trail beside the eagle.
    if (danish && kind === 'bench' && Math.hypot(data.x[i] + 913.88, data.z[i] + 4354.84) < 0.5) data.z[i] = -4357.18;
    const [x, z] = [data.x[i], data.z[i]];
    if (danish && (kind === 'statue' || kind === 'picnic_table') && Math.hypot(x - 342, z - 1356) < 5) continue;
    if (danish && kind === 'bench' && Math.hypot(x + 685.14, z + 5693.5) < 1) continue;
    // The pair of spaniels on the ferry square is part of the harbour mesh.
    if (danish && kind === 'statue' && Math.hypot(x - 150.84, z + 5526.38) < 0.6) continue;
    if (danish && kind === 'statue' && variantName(kind, data.variant[i]) === 'cannon' &&
        (Math.hypot(x - 110.5, z + 5015.5) < 1 || Math.hypot(x - 131.1, z + 4955.7) < 1)) continue;
    if (danish && kind === 'gate' && Math.hypot(x - 1201.95, z - 2130.33) < 1) continue;
    // The log and rope courses at Skovlegeplads have their own meshes and collision.
    if (danish && kind === 'playground' && (Math.hypot(x - 1285, z - 2096) < 88 || Math.hypot(x + 924, z + 4358) < 32)) continue;
    // The quay mesh includes the surveyed waterside posts, down to the
    // mooring irons. Don't leave a second, invisible obstacle in the walk.
    if (danish && kind === 'bollard' && Number.isFinite(quayWalkAt(x, z, 0.7))) continue;
    // The survey caught the Esbjerg boarding lane with its boom down.
    // The ferry's working gate now controls access instead.
    if (danish && kind === 'gate' && Math.hypot(x - 2237.39, z + 6791.34) < 0.5) continue;
    // what stands on the quay of the ferry: the ground of the survey lies below its model
    if (danish) data.y[i] = Math.max(data.y[i], quayAt(x, z) - (x * x + z * z) / (2 * 6371000));
    const y = data.y[i];
    const seed = chance(x, z);
    if (kind === 'wind_turbine') {
      turbines.push({ x, y, z, hub: data.scale[i], diameter: Math.max(20, data.variant[i]), seed });
      continue;
    }
    if (kind === 'street_lamp') addLamp(i, x, y, z, seed);
    if (kind === 'flagpole') addFlag(i, x, y, z, seed);
    if (kind === 'mast' && data.scale[i] > 60) glows.push({ x, y: y + data.scale[i] + 0.5, z, kcd: 0.05, color: [1, 0.05, 0.02], up: 1, burn: BURN.blink });
    if (kind in WIDE_RANGE) wide.push(i);
    else if (kind in RANGE) small.push(i);
  }

  function addLamp(i, x, y, z, seed) {
    const variant = variantName('street_lamp', data.variant[i]);
    const h = data.scale[i] || 5;
    const { y: up, forward } = lampHead(variant, h);
    const lamp = { x: x + Math.sin(data.rot[i]) * forward, y: y + up, z: z - Math.cos(data.rot[i]) * forward };
    if (variant === 'floodlight' && !danish) return;
    const road = variant === 'arm';
    lamp.color = road ? (seed < 0.28 ? LAMP_COLOR.sodium : LAMP_COLOR.neutral) : LAMP_COLOR.warm;
    lamp.kcd = variant === 'floodlight' ? 4 : road ? 0.55 + h * 0.03 : variant === 'wall' ? 0.3 : 0.42;
    // Danish villages put part of their lamps out in the small hours
    lamp.late = !(danish && !road && variant !== 'floodlight' && chance(x, z, 5) < 0.45);
    lamps.push(lamp);
    const color = [[1, 0.7, 0.4], [1, 0.84, 0.66], [1, 0.52, 0.14]][lamp.color];
    glows.push({ x: lamp.x, y: lamp.y, z: lamp.z, kcd: lamp.kcd, color, up: road || variant === 'floodlight' ? 0.22 : 0.45, burn: lamp.late ? BURN.always : BURN.untilOne });
  }

  function addFlag(i, x, y, z, seed) {
    const variant = variantName('flagpole', data.variant[i]);
    const h = data.scale[i] || 8;
    if (variant === 'bare') return;
    const top = { x, y: y + h - 0.14, z, seed };
    if (variant === 'pennant' || variant === 'signal') poles.push({ ...top, cloth: variant === 'signal' ? CLOTH.signal : CLOTH.pennant, length: h * 0.42, height: Math.min(0.34, h * 0.035) * (variant === 'signal' ? 3 : 1) });
    else if (variant === 'national_flag') {
      // the flag is a fifth of the pole high; at sunset it is taken in, a pennant may stay
      const height = h * (danish ? 0.2 : 0.17);
      poles.push({ ...top, cloth: danish ? CLOTH.dannebrog : CLOTH.german, length: (height * (danish ? 37 : 5)) / (danish ? 28 : 3), height, lowered: danish });
    } else if (variant === 'emblem' || variant === 'coast') poles.push({ ...top, cloth: CLOTH[variant], length: h * 0.2, height: h * 0.135 });
    else poles.push({ ...top, cloth: CLOTH.banner, length: 1.2, height: Math.min(3.4, h * 0.4) });
  }

  /**
   * In the old villages of Fanø the gardens lie behind white pickets and hedges one can look over. The survey knows where a fence or a
   * hedge stands, but not what it looks like, and takes the shrubs behind a hedge for its height.
   */
  const VILLAGES = [[4130, 5860, 750], [-150, -5150, 1000]]; // Sønderho, Nordby: x, z, radius (m)
  function dress(line, x, z) {
    if (!danish || !VILLAGES.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r)) return line;
    const { kind, variant, height, seed } = line;
    const pickets = { ...line, kind: 'fence_wood', variant: 'pickets', height: 0.85 + seed * 0.2 };
    const pick = chance(x, z, 9);
    if (kind === 'fence_wood' && height < 1.3) return { ...pickets, white: pick < 0.8 };
    if (kind === 'fence_wire' && variant === 'mesh' && pick < 0.6) return { ...pickets, white: pick < 0.52 };
    if (kind === 'hedge') return height < 2.8 && pick < 0.24 ? { ...pickets, white: true } : { ...line, height: height < 1.3 ? height : 1.3 + (height - 1.3) * 0.55 };
    return line;
  }

  // --- lines: cut into pieces; overhead lines go their own way
  const pieces = [];
  const wires = [];
  for (let l = 0; l < meta.lines; l++) {
    const surveyed = meta.lineKinds[data.lKind[l]];
    const first = data.lFirst[l];
    const n = data.lCount[l];
    if (danish && surveyed === 'fence_metal' && Math.hypot(data.lx[first] - 339.36, data.lz[first] - 1355.25) < 0.5) continue;
    if (surveyed === 'power_line') {
      wires.push({ variant: variantName(surveyed, data.lVariant[l]), points: Array.from({ length: n }, (_, k) => [data.lx[first + k], data.ly[first + k], data.lz[first + k]]) });
      continue;
    }
    const seed = chance(data.lx[first], data.lz[first], 2);
    const { kind, variant, height, white = false } = dress({ kind: surveyed, variant: variantName(surveyed, data.lVariant[l]), height: data.lHeight[l] || 1, seed }, data.lx[first], data.lz[first]);
    let run = 0;
    for (let k = first; k + 1 < first + n; k++) {
      const [x0, y0, z0, x1, y1, z1] = [data.lx[k], data.ly[k], data.lz[k], data.lx[k + 1], data.ly[k + 1], data.lz[k + 1]];
      const length = Math.hypot(x1 - x0, z1 - z0);
      const parts = Math.max(1, Math.ceil(length / (PIECE[kind] ?? PIECE.other)));
      for (let p = 0; p < parts; p++) {
        const a = p / parts;
        const b = (p + 1) / parts;
        const mid = (a + b) / 2;
        // The golf gate and its signed timber fence replace this stretch of hedge.
        if (danish && (kind === 'hedge' || kind === 'fence_wire')) {
          const dx = x0 + (x1 - x0) * mid + 782.55, dz = z0 + (z1 - z0) * mid + 3390.47;
          if (Math.hypot(dx, dz) < 3.75 || (Math.abs(0.86 * dx - 0.51 * dz) < 1.9 && Math.abs(0.51 * dx + 0.86 * dz) < 10.3)) continue;
        }
        // The mapped barrier here is the row of posts on the sea wall.
        if (danish && kind === 'guard_rail' && Number.isFinite(quayWalkAt(x0 + (x1 - x0) * mid, z0 + (z1 - z0) * mid, 2.3))) continue;
        pieces.push({
          kind, variant, height, white, seed, run: run + length * a,
          from: p > 0 ? JOINT.cut : k > first ? JOINT.bend : JOINT.end, to: p + 1 < parts ? JOINT.cut : k + 2 < first + n ? JOINT.bend : JOINT.end,
          ax: x0 + (x1 - x0) * a, ay: y0 + (y1 - y0) * a, az: z0 + (z1 - z0) * a, bx: x0 + (x1 - x0) * b, by: y0 + (y1 - y0) * b, bz: z0 + (z1 - z0) * b,
        });
      }
      run += length;
    }
  }

  joinHedges(pieces);

  // --- cells --------------------------------------------------------------------------------------------------------------------
  const cells = new Map(); // key of the 256 m cell → { cx, cz, points[16], pieces[16] }
  const file = (x, z, name, item) => {
    const cx = Math.floor(x / LARGE);
    const cz = Math.floor(z / LARGE);
    const key = `${cx},${cz}`;
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { points: [], pieces: [] }));
    const sub = Math.floor((x - cx * LARGE) / SMALL) + PER * Math.floor((z - cz * LARGE) / SMALL);
    (cell[name][sub] ??= []).push(item);
  };
  for (const i of [...small, ...wide]) file(data.x[i], data.z[i], 'points', i);
  for (const p of pieces) file((p.ax + p.bx) / 2, (p.az + p.bz) / 2, 'pieces', p);
  // Probe only the subcells within half a line piece of the bumper.
  // Approximate footprints in metres. Long seats and shelters follow
  // their surveyed orientation. Signs collide only at the supporting post.
  const sizes = {
    bench: [0.27, 0.67, 0.6], bus_shelter: [0.54, 1.08], picnic_table: [0.72, 0.38, 0.78],
    street_cabinet: [0.25, 0.22, 1.05], bin: [0.23, 0, 0.98], bicycle_stand: [0.18, 0.63, 0.8],
    gate: [0.12, 1.15, 1.1], gravestone: [0.16, 0.24, 0.82], boulder: [0.45, 0, 0.54],
    statue: [0.45], fountain: [0.94, 0, 0.85], bollard: [0.1, 0, 0.86], post_box: [0.23],
    playground: [0.65], power_tower: [1.5], mast: [0.4], hunting_stand: [0.82], table_set: [0.7],
  };
  function obstacleAt(probe) {
    const { x, z, radius, base } = probe;
    const reach = radius + PIECE.other / 2;
    for (let iz = Math.floor((z - reach) / SMALL); iz <= (z + reach) / SMALL; iz++) {
      for (let ix = Math.floor((x - reach) / SMALL); ix <= (x + reach) / SMALL; ix++) {
        const cx = Math.floor(ix / PER);
        const cz = Math.floor(iz / PER);
        const cell = cells.get(`${cx},${cz}`);
        if (!cell) continue;
        const sub = ix - cx * PER + PER * (iz - cz * PER);
        for (const i of cell.points[sub] ?? []) {
          const dx = x - data.x[i], dz = z - data.z[i];
          if (dx * dx + dz * dz > (radius + 2.2) ** 2) continue;
          const kind = kindName(i);
          if (kind === 'manhole' || kind === 'buoy' || kind === 'boat') continue;
          if ((kind === 'christmas_tree' && !(seasonWas & 1)) || (kind === 'table_set' && !(seasonWas & 2))) continue;
          const [width, half = 0, height = Infinity] = sizes[kind] ?? [0.105];
          const c = Math.cos(data.rot[i]), s = Math.sin(data.rot[i]);
          const u = Math.max(-half, Math.min(half, dx * c + dz * s));
          probe.touch(kind === 'boulder' ? 'bump' : 'metal', dx - u * c, dz - u * s, width, base + height);
        }
        for (const p of cell.pieces[sub] ?? []) {
          if (p.kind === 'dike_edge') continue;
          const dx = p.bx - p.ax, dz = p.bz - p.az;
          const t = Math.max(0, Math.min(1, ((x - p.ax) * dx + (z - p.az) * dz) / (dx * dx + dz * dz || 1)));
          const hedge = p.kind === 'hedge';
          const wall = p.kind.startsWith('wall');
          const kind = wall ? 'wall' : hedge || p.kind === 'fence_wood' ? 'bump' : 'metal';
          probe.touch(kind, x - p.ax - dx * t, z - p.az - dz * t, hedge ? 0.32 : wall ? 0.13 : 0.045, base + p.height);
        }
      }
    }
  }

  const wideCells = new Map();
  for (const i of wide) {
    const key = `${Math.floor(data.x[i] / WIDE)},${Math.floor(data.z[i] / WIDE)}`;
    if (!wideCells.has(key)) wideCells.set(key, []);
    wideCells.get(key).push(i);
  }

  /** Christmas trees stand from late November to the 6th of January; parasols come out in the warm half of the year. */
  function season() {
    const day = env.dayOfYear.value;
    return (day > 330 || day < 7 ? 1 : 0) + (day > 105 && day < 290 ? 2 : 0);
  }
  let seasonWas = season();

  // Additional occupied berths visible in the spring aerial. Use the same
  // boat meshes, tide displacement and distance tiers as the surveyed fleet.
  if (danish) {
    for (const [north, side, berths] of [
      [true, -1, [144, 148, 157, 161, 168, 177, 182, 199, 205]],
      [true, 1, [135, 147, 155, 162, 166, 171, 178, 184, 197, 204, 211, 217]],
      [false, -1, [149, 169, 173, 180, 185, 197, 202, 207]],
    ]) {
      for (const x of berths) {
        const seed = chance(x, side);
        const size = 5.3 + seed * 2.96;
        const z = (north ? -4831.5 : -4788.6) - 0.054 * (x - 126) + side * (size * 0.5 + 1.94);
        const key = `${Math.floor(x / WIDE)},${Math.floor(z / WIDE)}`;
        if (!wideCells.has(key)) wideCells.set(key, []);
        wideCells.get(key).push({ x, z, seed, size, rot: side < 0 ? Math.PI - 0.054 : -0.054 });
      }
    }
  }

  function moored({ x, z, seed, size, rot }, ox, oz) {
    const variant = seed > 0.71 ? 'sailing_yacht' : 'motor_boat';
    for (const detail of [0, 1]) {
      const found = models.get('boat', variant, size, seed, detail, blank(variant), '');
      batch.add(found.template, { x: x - ox, y: -(x * x + z * z) / 12742000, z: z - oz, rot, scale: found.scale,
        range: detail ? look.detail.value : WIDE_RANGE.boat, seed, tint: 1, sway: 0, tier: (detail ? TIER.all : TIER.beyond) + AFLOAT });
    }
  }

  const rangeOf = (kind) => WIDE_RANGE[kind] ?? RANGE[kind] * Math.max(0.6, share);

  function placePoint(i, ox, oz, tier) {
    const kind = kindName(i);
    const variant = variantName(kind, data.variant[i]);
    if (kind === 'christmas_tree' && !(seasonWas & 1)) return;
    if (kind === 'table_set' && !(seasonWas & 2)) return;
    const large = kind in WIDE_RANGE;
    const far = tier === TIER.far && !large;
    if ((far && kind === 'manhole') || (large && tier === TIER.near)) return;
    const [x, y, z] = [data.x[i], data.y[i], data.z[i]];
    const seed = chance(x, z);
    const size = data.scale[i] || 1;
    const label = data.label[i] >= 0 ? meta.labels[data.label[i]] : '';
    let slot = null;
    if (tier === TIER.near && kind === 'traffic_sign') slot = lettering(variant, label);
    const detail = tier === TIER.near || (large && tier === TIER.far) ? 1 : 0;
    const found = models.get(kind, variant, size, seed, detail, slot ?? blank(variant), slot ? `${variant}|${label}` : '');
    if (!found) return;
    const { scale } = found;
    const range = large && tier === TIER.far ? look.detail.value : rangeOf(kind);
    const dark = kind === 'street_lamp' ? (variant === 'floodlight' && !danish ? 0.3 : danish && variant !== 'arm' && variant !== 'floodlight' && chance(x, z, 5) < 0.45 ? 1 : 0) : 0;
    const float = (kind === 'boat' && variant !== 'yacht_ashore') || kind === 'buoy' ? AFLOAT : 0;
    batch.add(found.template, { x: x - ox, y, z: z - oz, rot: data.rot[i], scale, range, seed, tint: 0.9 + chance(x, z, 3) * 0.2, sway: dark, tier: (large && tier === TIER.far ? TIER.all : tier) + (danish ? float : 0) });
  }

  /** Lettering of a sign close by: function k → cell of the texture. */
  function lettering(variant, label) {
    const style = { street_name: 'street', town: 'town', bus_stop: 'stop', speed_limit: 'limit', canal_notice: 'canal' }[variant];
    if (!style || !label) return null;
    const rows = label.split('\n');
    return (k) => signs.slot(style, rows[k] ?? rows[0]);
  }
  /** The same signs from afar or without a text: a plain plate in the right colour. */
  function blank(variant) {
    const cell = signs.plain(variant);
    return () => cell;
  }

  // --- meshes ----------------------------------------------------------------------------------------------------------------------
  const live = { near: new Map(), far: new Map(), wide: new Map() };
  const stats = { near: 0, far: 0, wide: 0, triangles: 0, lamps: lamps.length };

  function mesh(ox, oz, size) {
    if (!batch.count) return null;
    const n = batch.count;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(batch.position.slice(0, n * 3), 3));
    geometry.setAttribute('propUv', new THREE.BufferAttribute(batch.uv.slice(0, n * 2), 2));
    geometry.setAttribute('normal', new THREE.BufferAttribute(batch.normal.slice(0, n * 4), 4, true));
    geometry.setAttribute('propColor', new THREE.BufferAttribute(batch.color.slice(0, n * 4), 4, true));
    geometry.setAttribute('propInfo', new THREE.BufferAttribute(batch.info.slice(0, n * 4), 4, true));
    const index = batch.index.subarray(0, batch.indices);
    geometry.setIndex(new THREE.BufferAttribute(n < 65536 ? Uint16Array.from(index) : Uint32Array.from(index), 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(size / 2, (batch.low + batch.high) / 2, size / 2), Math.hypot(size / 2 + 12, size / 2 + 12, (batch.high - batch.low) / 2 + 3));
    const m = new THREE.Mesh(geometry, look.material);
    m.name = 'street furniture';
    m.receiveShadow = true;
    m.position.set(ox, 0, oz);
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    world.add(m);
    return m;
  }

  /** Fill the batch with a cell, pausing after each thing; the last step returns the mesh. */
  const builders = {
    * near(cx, cz) {
      const cell = cells.get(`${Math.floor(cx / PER)},${Math.floor(cz / PER)}`);
      const sub = (((cx % PER) + PER) % PER) + PER * (((cz % PER) + PER) % PER);
      const [ox, oz] = [cx * SMALL, cz * SMALL];
      for (const i of cell?.points[sub] ?? []) yield placePoint(i, ox, oz, TIER.near);
      for (const p of cell?.pieces[sub] ?? []) yield buildPiece(batch, p, ox, oz, TIER.near);
      return mesh(ox, oz, SMALL);
    },
    * far(cx, cz) {
      const cell = cells.get(`${cx},${cz}`);
      const [ox, oz] = [cx * LARGE, cz * LARGE];
      const things = (cell?.points ?? []).flat().map((i) => [kindName(i) in WIDE_RANGE ? look.detail.value : rangeOf(kindName(i)), i]);
      for (const p of (cell?.pieces ?? []).flat()) things.push([LINE_RANGE[p.kind], p]);
      // what is seen from farthest comes first: from there only the beginning of the index is drawn
      things.sort((a, b) => b[0] - a[0]);
      const marks = [];
      for (const [range, thing] of things) {
        yield typeof thing === 'number' ? placePoint(thing, ox, oz, TIER.far) : buildPiece(batch, thing, ox, oz, TIER.far);
        if (marks.at(-1)?.[0] === range) marks.at(-1)[1] = batch.indices;
        else marks.push([range, batch.indices]);
      }
      const m = mesh(ox, oz, LARGE);
      if (m) m.userData.marks = marks;
      return m;
    },
    * wide(cx, cz) {
      const [ox, oz] = [cx * WIDE, cz * WIDE];
      for (const i of wideCells.get(`${cx},${cz}`) ?? []) yield typeof i === 'number' ? placePoint(i, ox, oz, TIER.beyond) : moored(i, ox, oz);
      return mesh(ox, oz, WIDE);
    },
  };

  const away = (eye, cx, cz, size) => Math.hypot(Math.max(0, Math.abs(eye.x - (cx + 0.5) * size) - size / 2), Math.max(0, Math.abs(eye.z - (cz + 0.5) * size) - size / 2));
  let waiting = false;
  let work = null; // the cell under construction

  /** Builds the nearest missing cell of a tier (returns true), drops those left behind. */
  function stream(tier, eye, height, size, reach, keep) {
    const map = live[tier];
    const flat = Math.sqrt(Math.max(0, reach * reach - height * height));
    let best = null;
    let nearest = Infinity;
    if (height < reach) {
      const n = Math.ceil(flat / size);
      const ex = Math.floor(eye.x / size);
      const ez = Math.floor(eye.z / size);
      for (let dz = -n; dz <= n; dz++) {
        for (let dx = -n; dx <= n; dx++) {
          const d = away(eye, ex + dx, ez + dz, size);
          if (d >= flat || d >= nearest) continue;
          const key = (ex + dx) * 100003 + ez + dz;
          if (map.has(key)) continue;
          nearest = d;
          best = [key, ex + dx, ez + dz];
        }
      }
    }
    for (const [key, cell] of map) {
      const d = away(eye, cell.cx, cell.cz, size);
      if (cell.mesh) {
        cell.mesh.visible = d < flat;
        cell.mesh.castShadow = d < SHADOW[tier] * (ctx.quality.cascades > 3 ? 1 : 0.45);
        const { marks } = cell.mesh.userData;
        if (marks) cell.mesh.geometry.setDrawRange(0, marks.findLast((mark) => mark[0] > Math.hypot(d, height))?.[1] ?? 0);
      }
      if (d > flat + keep || height > reach + keep) drop(map, key);
    }
    if (!best) return false;
    batch.clear();
    work = { map, key: best[0], cell: { cx: best[1], cz: best[2], mesh: null }, steps: builders[tier](best[1], best[2]) };
    return true;
  }

  /** Goes on with the cell under construction until `until` (ms); → false when it is done. */
  function build(until) {
    do {
      const { done, value } = work.steps.next();
      if (done) {
        work.cell.mesh = value;
        work.map.set(work.key, work.cell);
        work = null;
        return false;
      }
    } while (performance.now() < until);
    return true;
  }

  function drop(map, key) {
    const { mesh: m } = map.get(key);
    if (m) {
      world.remove(m);
      m.geometry.dispose();
    }
    map.delete(key);
  }
  function clear() {
    work = null;
    for (const map of Object.values(live)) for (const key of [...map.keys()]) drop(map, key);
  }

  // --- things that move or shine
  const flags = createFlags(ctx, poles);
  const rotors = createTurbines(ctx, turbines);
  const lines = createWires(ctx, wires);
  for (const b of rotors?.beacons ?? []) glows.push({ ...b, kcd: 0.1, color: [1, 0.05, 0.02], up: 1, burn: BURN.blink });
  const glow = createGlow(ctx);
  glow.set(glows);
  let late = null;
  function lampHours() {
    const minutes = env.localMinutes.value;
    const now = minutes > 60 && minutes < 300;
    if (now === late) return;
    late = now;
    ctx.lamps.set('street', now ? lamps.filter((l) => l.late) : lamps);
  }

  return {
    stats, material: look.material, lamps, obstacleAt,
    get idle() { return !waiting; },
    update(tick) {
      const { eye, anchor, agl } = tick;
      lampHours();
      look.update(eye, anchor);
      const height = Math.max(0, agl);
      const now = season();
      if (!ctx.state.hero) {
        if (live.wide.size) clear();
        waiting = false;
      } else if (waiting || tick.moved || now !== seasonWas) {
        if (now !== seasonWas) {
          seasonWas = now;
          clear();
        }
        const near = look.near.value + 8;
        const reach = REACH * Math.max(0.6, share);
        const until = performance.now() + (ctx.state.fast ? 40 : BUDGET);
        do {
          waiting = Boolean(work) || stream('near', eye, height, SMALL, near, SMALL) || stream('far', eye, height, LARGE, reach, LARGE) || stream('wide', eye, height, WIDE, WIDE_REACH, WIDE);
          if (!waiting || build(until)) break;
        } while (performance.now() < until);
      }
      flags?.update(tick);
      rotors?.update(tick);
      lines.update(tick);
      glow.update(tick);
      stats.near = live.near.size;
      stats.far = live.far.size;
      stats.wide = live.wide.size;
      stats.triangles = 0;
      for (const map of Object.values(live)) for (const cell of map.values()) {
        if (cell.mesh?.visible) stats.triangles += Math.min(cell.mesh.geometry.index.count, cell.mesh.geometry.drawRange.count) / 3;
      }
    },
    dispose() {
      clear();
      ctx.lamps.set('street', null);
      for (const part of [flags, rotors, lines, glow, look, signs]) part?.dispose();
    },
  };
}
