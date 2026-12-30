/**
 * The Earth's surface: one web-mercator quadtree from the whole globe down to 47 m tiles, drawn as a handful of
 * instanced meshes. Tiles are streamed into texture array layers (heights, normals, photo); a tile without data of its
 * own uses the matching part of its nearest ancestor.
 *
 * Two square windows of tiles around the camera (zoom 17 and 14) are additionally kept as an indirection table, so that
 * any shader can look up the height, the land cover and the photo at a world position: grass, roads, rain, water.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, float, int, uint, ivec2, vec2, vec3, vec4, uniform, texture, attribute, varying, floor, fract, mix, normalize, cross, dot, max, min, sqrt, select, renderGroup, clamp, mod, step, positionWorld,
} from 'three/tsl';
import { createLayerPool } from '../core/layers.js';
import { highDetail } from '../core/quality.js';
import { coverClass } from '../data/cover.js';
import { createTileClient } from '../data/tileClient.js';
import { lonLatToTile, tileToLonLat, tileSize } from '../core/frame.js';
import { WGS84 } from '../model/geodesy.js';
import { SHADOW_LAYER } from '../sky/shadows.js';

const GRID = 33; // positions per tile side in the grid texture
const H = 259; // height samples per tile side (257 + border)
const PHOTO = 512;
const ROOT_ZOOM = 2;
/** Levels that are loaded first. */
const KEY_ZOOMS = new Set([2, 5, 8, 11, 13, 15]);
const FAR_ZOOM = 14; // deepest zoom away from the hero areas
const NEAR_ZOOM = 19;
const STRIDE = 29; // tile data, parent photo, blend weight, satellite photo below the survey
const PHOTO_FADE = 0.32; // seconds
/** Windows of tiles the shaders can address: zoom and radius in tiles. */
export const WINDOWS = Object.freeze([{ zoom: 17, radius: 2 }, { zoom: 15, radius: 1 }, { zoom: 13, radius: 2 }]);
const WINDOW = 8;

const key = (z, x, y) => `${z}/${x}/${y}`;
const E2 = (WGS84.a ** 2 - WGS84.b ** 2) / WGS84.a ** 2;

// Heights stop at z17. Inside a split z17 tile each z18 quadrant may
// independently split once more, still using the same height layer.
export function meshGrid(node, tick) {
  for (let tile = node; tile; tile = tile.parent) {
    if (tile.selectedAt === tick) return { zoom: tile.z, finer: 0 };
  }
  let finer = 0;
  for (const [i, child] of node.children?.entries() ?? []) {
    if (child.split) finer |= 1 << i;
  }
  return { zoom: node.z + 1, finer };
}

export function triangleHeight(u, v, at) {
  const i = Math.floor(u), j = Math.floor(v);
  const x = u - i, y = v - j;
  if ((i + j) & 1) {
    if (x + y <= 1) return (1 - x - y) * at(i, j) + x * at(i + 1, j) + y * at(i, j + 1);
    return (x + y - 1) * at(i + 1, j + 1) + (1 - y) * at(i + 1, j) + (1 - x) * at(i, j + 1);
  }
  return (1 - Math.max(x, y)) * at(i, j) + Math.min(x, y) * at(i + 1, j + 1)
    + (x > y ? (x - y) * at(i + 1, j) : (y - x) * at(i, j + 1));
}

function tileGeometry(segments) {
  const n = segments + 1;
  const position = [];
  const index = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) position.push(i / segments, j / segments, 0);
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i;
      // alternate the diagonals: slopes look the same in both directions
      if ((i + j) & 1) index.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
      else index.push(a, a + n, a + n + 1, a, a + n + 1, a + 1);
    }
  }
  const skirt = (from, step, flip) => {
    const base = position.length / 3;
    for (let k = 0; k < n; k++) {
      const v = (from + step * k) * 3;
      position.push(position[v], position[v + 1], 1);
    }
    for (let k = 0; k < segments; k++) {
      const a = from + step * k;
      const b = from + step * (k + 1);
      if (flip) index.push(a, b, base + k, b, base + k + 1, base + k);
      else index.push(a, base + k, b, b, base + k, base + k + 1);
    }
  };
  skirt(0, 1, true);
  skirt(segments * n, 1, false);
  skirt(0, n, false);
  skirt(segments, n, true);
  return { position: new THREE.Float32BufferAttribute(position, 3), index };
}

/**
 * @param {object} ctx engine context (core/engine.js)
 * @param {object} sources { height(z,x,y), photo(z,x,y), cover(z,x,y) } → tile source or null
 */
export function createTerrain(ctx, sources) {
  const { renderer, env, frame, quality } = ctx;
  const small = !highDetail(quality);
  const client = createTileClient(small ? { workers: 2, parallel: 5 } : undefined);
  const photoSize = quality.photoSize ?? PHOTO;
  const pools = {
    grid: createLayerPool(renderer, { name: 'tile grids', size: GRID, layers: 256, type: 'f32', filter: 'nearest' }),
    height: createLayerPool(renderer, { name: 'heights', size: H, layers: quality.geoLayers, format: 'rg', filter: 'nearest' }),
    surface: createLayerPool(renderer, { name: 'surface', size: 257, layers: quality.geoLayers }),
    photo: createLayerPool(renderer, { name: 'photo', size: photoSize, layers: quality.orthoLayers, srgb: true, mips: Math.log2(photoSize) + 1, anisotropy: quality.anisotropy }),
    cover: createLayerPool(renderer, { name: 'land cover', deferred: true, size: PHOTO, layers: quality.classLayers, format: 'rg', filter: 'nearest' }),
  };
  const nodes = new Map();
  let tick = 1;
  let elapsed = 0;
  // At this range the z12 satellite tile splits into z13 survey tiles.
  const surveyReach = uniform(1).setGroup(renderGroup);
  const surveySize = tileSize(sources.area.tiles13.y0, 13);

  // --- nodes ----------------------------------------------------------------------------------------------------
  const lonLat = [0, 0, 0];
  function createNode(z, x, y, parent) {
    const size = tileSize(y, z);
    const [lonC, latC] = tileToLonLat(x + 0.5, y + 0.5, z);
    frame.fromLonLat(lonC, latC, 0, lonLat);
    const center = new THREE.Vector3(...lonLat);
    // local basis at the tile's centre, for distances
    const o = frame.fromLonLat(lonC, latC, 100, [0, 0, 0]);
    const up = new THREE.Vector3(...o).sub(center).normalize();
    const node = {
      z, x, y, key: key(z, x, y), parent, children: null, size, center, up,
      radius: size * 0.72 + (z < 8 ? size * 0.12 : 0), used: 0,
      grid: -1, height: { state: 'none', layer: -1, min: 0, max: 0 }, photo: { state: 'none', layer: -1 }, cover: { state: 'none', layer: -1 },
    };
    nodes.set(node.key, node);
    return node;
  }
  const getNode = (z, x, y) => {
    const n = 2 ** z;
    if (y < 0 || y >= n) return null;
    const wrapped = ((x % n) + n) % n;
    const found = nodes.get(key(z, wrapped, y));
    if (found) return found;
    const parent = z > ROOT_ZOOM ? getNode(z - 1, wrapped >> 1, y >> 1) : null;
    return createNode(z, wrapped, y, parent);
  };
  const roots = [];
  for (let y = 0; y < 2 ** ROOT_ZOOM; y++) for (let x = 0; x < 2 ** ROOT_ZOOM; x++) roots.push(createNode(ROOT_ZOOM, x, y, null));

  /** Positions of the tile's 33 × 33 grid relative to its centre, at height 0. */
  function gridOf(node) {
    const out = new Float32Array(GRID * GRID * 4);
    const n = 2 ** node.z;
    const cosLon = new Float64Array(GRID);
    const sinLon = new Float64Array(GRID);
    for (let i = 0; i < GRID; i++) {
      const lon = ((node.x + i / (GRID - 1)) / n) * 2 * Math.PI - Math.PI;
      cosLon[i] = Math.cos(lon);
      sinLon[i] = Math.sin(lon);
    }
    const p = [0, 0, 0];
    let maxR = 0;
    for (let j = 0; j < GRID; j++) {
      let lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (node.y + j / (GRID - 1))) / n)));
      if (node.y === 0 && j === 0) lat = Math.PI / 2; // the last row closes the pole
      if (node.y === n - 1 && j === GRID - 1) lat = -Math.PI / 2;
      const s = Math.sin(lat);
      const c = Math.cos(lat);
      const nu = WGS84.a / Math.sqrt(1 - E2 * s * s);
      for (let i = 0; i < GRID; i++) {
        frame.fromEcef(nu * c * cosLon[i], nu * c * sinLon[i], nu * (1 - E2) * s, p);
        const o = (j * GRID + i) * 4;
        out[o] = p[0] - node.center.x;
        out[o + 1] = p[1] - node.center.y;
        out[o + 2] = p[2] - node.center.z;
        maxR = Math.max(maxR, out[o] ** 2 + out[o + 1] ** 2 + out[o + 2] ** 2);
      }
    }
    node.radius = Math.sqrt(maxR);
    return out;
  }

  // --- streaming ------------------------------------------------------------------------------------------------
  const LAYERS = {
    height: {
      kind: 'height', source: sources.height,
      store(node, slot, r) {
        const drop = () => { slot.state = 'none'; slot.layer = -1; slot.packed = null; };
        const layer = pools.height.put([r.packed], tick, drop);
        if (layer < 0) return false;
        const twin = pools.surface.put([r.surface], tick, () => {});
        Object.assign(slot, { layer, surface: twin, packed: r.packed, min: r.min, max: r.max, scale: r.scale, vegMax: r.vegMax });
        return true;
      },
    },
    photo: {
      kind: 'photo', source: sources.photo, size: photoSize,
      store(node, slot, r) {
        const layer = pools.photo.put(r.levels, tick, () => { slot.state = 'none'; slot.layer = -1; });
        if (layer < 0) return false;
        slot.layer = layer;
        return true;
      },
    },
    cover: {
      kind: 'cover', source: sources.cover,
      store(node, slot, r) {
        const layer = pools.cover.put([r.bytes], tick, () => { slot.state = 'none'; slot.layer = -1; slot.bytes = null; });
        if (layer < 0) return false;
        slot.layer = layer;
        slot.bytes = r.bytes;
        return true;
      },
    },
  };
  const arrivals = [];
  function request(node, name, priority, extra = false) {
    const slot = node[name];
    if (name !== 'cover' && !extra && slot.state !== 'missing' && slot.counted !== tick) {
      demand[name]++;
      slot.counted = tick;
    }
    if (slot.state === 'loading') {
      if (slot.job) slot.job.priority = slot.wanted === tick ? Math.min(priority, slot.job.priority) : priority;
      slot.wanted = tick;
      return;
    }
    if (slot.state === 'ready') { // what is asked for stays, even when finer tiles cover it at the moment
      pools[name].touch(slot.layer, tick);
      if (name === 'height') pools.surface.touch(slot.surface, tick);
      return;
    }
    if (slot.state === 'missing') return;
    if (slot.state === 'failed' && tick < slot.retry) { settled = false; return; }
    const layer = LAYERS[name];
    const source = layer.source(node.z, node.x, node.y);
    if (!source) {
      slot.state = 'missing';
      return;
    }
    slot.state = 'loading';
    slot.wanted = tick;
    if (sources.preloaded?.size) {
      const id = `${name}/${node.z}/${node.x}/${node.y}`;
      const result = sources.preloaded.get(id);
      if (result) {
        sources.preloaded.delete(id);
        if (name === 'photo' && photoSize < PHOTO) result.levels.splice(0, Math.log2(PHOTO / photoSize));
        arrivals.push({ node, slot, layer, result });
        return;
      }
    }
    slot.job = client.request({
      kind: layer.kind, source, z: node.z, x: node.x, y: node.y, size: layer.size, priority,
      stale: () => slot.wanted < tick - 2,
      done({ result, error, cancelled }) {
        slot.job = null;
        if (cancelled) slot.state = 'none';
        else if (error) {
          stats.errors++;
          stats.lastError = `${name} ${node.key} · ${error}`;
          slot.state = 'failed';
          slot.tries = (slot.tries ?? 0) + 1;
          slot.retry = tick + 60 * 2 ** Math.min(6, slot.tries);
          if (slot.tries > 4) slot.state = 'missing';
        } else if (!result) slot.state = 'missing';
        else arrivals.push({ node, slot, layer, result });
      },
    });
  }
  /** More than 1: the view needs more tiles than the pools hold, so all of them get coarser until they fit. */
  let pressure = 1;
  /** layers this frame's view asks for */
  const demand = { height: 0, photo: 0, unseen: 0 };
  /** … and there are layers left for the tiles behind the camera */
  let room = true;
  function relieve() {
    const load = Math.max(demand.height / quality.geoLayers, demand.photo / quality.orthoLayers);
    room = Math.max((demand.height + demand.unseen) / quality.geoLayers, (demand.photo + demand.unseen) / quality.orthoLayers) < 0.9;
    stats.load = load;
    demand.height = demand.photo = demand.unseen = 0;
    if (load > 0.94) pressure = Math.min(4, pressure * Math.min(1.25, Math.sqrt(load / 0.88)));
    else if (load < 0.74 && tick % 20 === 0) pressure = Math.max(1, pressure / 1.04);
  }
  /** Uploads a few arrived tiles per frame. */
  function storeArrivals(budget) {
    for (let i = 0; i < budget && arrivals.length; i++) {
      const { node, slot, layer, result } = arrivals.shift();
      if (slot.wanted < tick - 2) { // the camera went on
        slot.state = 'none';
        i--; // discarded tiles use no upload budget
        continue;
      }
      if (layer.store(node, slot, result)) {
        slot.state = 'ready';
        slot.since = ctx.state.fast ? -Infinity : elapsed;
        revision++;
      } else {
        slot.state = 'failed'; // every layer is on screen: try again later
        slot.retry = tick + 120;
      }
    }
  }
  let revision = 0;

  /** Nearest node with the data, seen from `node`: writes layer, u, v, scale into `out` and marks it as used. */
  function inherit(node, name, out, o, skip = null, maxZoom = Infinity) {
    let n = node;
    let u = 0;
    let v = 0;
    let s = 1;
    while (n && (n.z > maxZoom || n === skip || n[name].layer < 0)) {
      u = (n.x & 1) * 0.5 + u * 0.5;
      v = (n.y & 1) * 0.5 + v * 0.5;
      s *= 0.5;
      n = n.parent;
    }
    if (!n) {
      out[o] = -1;
      return null;
    }
    pools[name === 'height' ? 'height' : name].touch(n[name].layer, tick);
    if (name === 'height') pools.surface.touch(n.height.surface, tick);
    out[o] = n[name].layer;
    out[o + 1] = u;
    out[o + 2] = v;
    out[o + 3] = s;
    return n;
  }

  // --- selection --------------------------------------------------------------------------------------------------
  const selected = [];
  let meshRevision = 0;
  const local = new THREE.Vector3();
  const south = new THREE.Vector3();
  function distanceTo(node, eye) {
    local.subVectors(eye, node.center);
    const upDistance = local.dot(node.up);
    const planar = Math.sqrt(Math.max(0, local.lengthSq() - upDistance * upDistance));
    const half = node.size * 0.6;
    const h = nearestHeight(node);
    return Math.max(node.size * 0.004, Math.hypot(Math.max(0, planar - half), Math.max(0, upDistance - h)));
  }
  function nearestHeight(node) {
    let n = node;
    while (n && n.height.layer < 0) n = n.parent;
    return n ? n.height.max : 0;
  }
  const maxZoomOf = (z, x, y) => (sources.isHero(z, x, y) ? NEAR_ZOOM : FAR_ZOOM);
  /** below the horizon of a sphere (only the globe view needs it) */
  function hidden(node, eye, center) {
    if (node.z > 9) return false;
    const dir = local.subVectors(node.center, center);
    const r = dir.length();
    const e = south.subVectors(eye, center);
    const d = e.length();
    const horizon = Math.acos(Math.min(1, r / d)) + Math.acos(Math.min(1, r / (r + 9000)));
    return dir.angleTo(e) > horizon + (node.size * 0.75) / r;
  }
  const ahead = new THREE.Vector3();
  function visit(node, view) {
    node.used = tick;
    if (hidden(node, view.eye, view.center)) return;
    const d = distanceTo(node, view.eye);
    node.distance = d;
    sphere.center.copy(node.center).sub(view.anchor);
    sphere.radius = node.radius + 60 + (node.z < 12 ? 3000 : 0);
    // what is out of view only casts shadows and waits for the camera to turn: coarser will do
    const seen = frustum.intersectsSphere(sphere);
    const coarser = seen ? 1 : d < 400 ? 2 : 5;
    const error = (node.size * view.focal) / (d * PHOTO * quality.tileError * coarser * pressure);
    // Keep the finer grid over a small return band instead of thrashing at the split.
    const wantsSplit = node.z < maxZoomOf(node.z, node.x, node.y) && error > (node.split ? 0.9 : 1);
    if (wantsSplit !== node.split) meshRevision++;
    node.split = wantsSplit;
    node.detail = THREE.MathUtils.smoothstep(error, 0.9, 1.22);
    // A tile without data of its own shows its ancestor's, so splitting never has to wait. A few levels are loaded before
    // everything else, so that there always is an ancestor; then what is drawn, near first.
    // Reserve the first uploads for the ground underfoot. Give tiles
    // we are approaching a head start, even just outside the frustum.
    const approaching = view.predict && node.z >= 13 && d < 800 && distanceTo(node, ahead) < d - 2;
    const priority = d / node.size + (seen ? 0 : 4) + (wantsSplit ? node.z * 0.1 - 20 : 0)
      - (approaching ? 3 : 0) - (d < 30 && node.z >= 15 ? 6 : 0);
    const extra = !seen && !approaching && !(wantsSplit && KEY_ZOOMS.has(node.z));
    if (extra && !wantsSplit) demand.unseen++;
    if ((!wantsSplit || KEY_ZOOMS.has(node.z)) && (!extra || room)) {
      request(node, 'height', priority, extra);
      request(node, 'photo', priority + 0.4, extra);
    }
    if (wantsSplit) {
      node.children ??= [0, 1, 2, 3].map((k) => getNode(node.z + 1, node.x * 2 + (k & 1), node.y * 2 + (k >> 1)));
      for (const child of node.children) visit(child, view);
      return;
    }
    node.selectedAt = tick;
    selected.push(node);
  }

  // --- shader side ------------------------------------------------------------------------------------------------
  const geometries = new Map();
  const geometryOf = (segments) => {
    if (!geometries.has(segments)) geometries.set(segments, tileGeometry(segments));
    return geometries.get(segments);
  };
  const uvOf = (a, uv) => a.yz.add(uv.mul(a.w));

  /** Packed height (m) at a tile coordinate 0 … 1 of a layer, bilinear. */
  const sampleHeight = Fn(([layer, uv, range]) => {
    const t = clamp(uv, 0, 1).mul(256).add(1);
    const i = floor(t).toVar();
    const f = t.sub(i);
    const at = (x, y) => {
      const c = texture(pools.height.texture).load(ivec2(i.add(vec2(x, y)))).depth(int(layer)).rg;
      return c.x.mul(65280).add(c.y.mul(255));
    };
    const value = mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
    return value.mul(range.x).add(range.y);
  });
  const sampleSurface = (layer, uv) => texture(pools.surface.texture, clamp(uv, 0, 1).mul(256).add(0.5).div(257)).depth(int(layer)).level(0);
  const sampleGrid = Fn(([layer, uv]) => {
    const t = uv.mul(GRID - 1);
    const i = clamp(floor(t), 0, GRID - 2).toVar();
    const f = t.sub(i);
    const at = (x, y) => texture(pools.grid.texture).load(ivec2(i.add(vec2(x, y)))).depth(int(layer)).xyz;
    return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
  });

  const upAt = (p) => normalize(p.sub(env.earthCenter));
  /** Tangent-frame normal (x east, z south) at position p → drawing frame. */
  const orient = (n, p) => {
    const up = upAt(p);
    const east = normalize(cross(env.earthAxis, up));
    const southward = cross(east, up);
    return normalize(east.mul(n.x).add(up.mul(n.y)).add(southward.mul(n.z)));
  };
  const unpackNormal = (s) => {
    const xz = s.xy.mul(2).sub(1).mul(255 / 254);
    return vec3(xz.x, sqrt(max(0.02, float(1).sub(dot(xz, xz)))), xz.y);
  };

  const surfaces = [];
  /**
   * An instanced mesh over the selected tiles. `build(nodes)` returns its material.
   * @param {object} o { name, segments, accept(node), build, shadowOnly }
   */
  function addSurface({ name, segments = quality.tileSegments, accept, build, shadowOnly = false, renderOrder = 0 }) {
    const base = geometryOf(segments);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', base.position);
    geometry.setIndex(base.index);
    const capacity = 512;
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * STRIDE), STRIDE);
    buffer.setUsage(THREE.DynamicDrawUsage);
    const names = ['tileA', 'tileB', 'tileC', 'tileD', 'tileE', 'tileParent'];
    names.forEach((n, i) => geometry.setAttribute(n, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));
    geometry.instanceCount = 0;
    geometry.setAttribute('tileBlend', new THREE.InterleavedBufferAttribute(buffer, 1, 24));
    geometry.setAttribute('tileRegion', new THREE.InterleavedBufferAttribute(buffer, 4, 25));
    const [a, b, c, d, e, parent] = names.map((n) => attribute(n, 'vec4'));
    const flat = (n, label) => varying(n, label).setInterpolation?.('flat', 'first') ?? varying(n, label);
    const local2 = attribute('position', 'vec3');
    const uv = varying(local2.xy, 'vTileUv');
    const vb = flat(b, 'vTileB');
    const vc = flat(c, 'vTileC');
    const vd = flat(d, 'vTileD');
    const ve = flat(e, 'vTileE');
    const coarse = flat(parent, 'vTileParent');
    const amount = flat(attribute('tileBlend', 'float'), 'vTileBlend');
    const region = flat(attribute('tileRegion', 'vec4'), 'vTileRegion');
    const basePosition = a.xyz.add(sampleGrid(a.w, local2.xy));
    const tile = {
      /** 0 … 1 across the tile, v south; usable in both stages */
      uv,
      /** vertex stage: drawing-frame position at height 0, its up vector, terrain height, 1 on skirt vertices */
      base: basePosition, up: upAt(basePosition), height: sampleHeight(b.x, uvOf(b, local2.xy), d.xy), skirt: local2.z, skirtDepth: d.z, heroVertex: e.y, seaFloorVertex: e.w,
      surfaceVertex: sampleSurface(b.x, uvOf(b, local2.xy)),
      /** fragment stage */
      size: vd.w, zoom: ve.x, hero: ve.y,
      /** 1 where the heights outside the baked area know the sea floor; `surface().z` is its share there, not vegetation */
      seaFloor: ve.w,
      /** zoom of the photo that is drawn: an ancestor's until the tile's own has arrived; −1 none */
      photoZoom: select(vc.x.lessThan(-0.5), float(-1), ve.z),
      heightAt: (at = uv) => sampleHeight(vb.x, uvOf(vb, at), vd.xy),
      surface: (at = uv) => sampleSurface(vb.x, uvOf(vb, at)),
      /** photo (linear albedo), `softer` mip levels coarser than needed; a neutral green while there is none */
      photo: (at = uv, softer = float(0)) => {
        const sample = (layer) => texture(pools.photo.texture, uvOf(layer, at)).depth(int(max(layer.x, 0))).bias(softer);
        const color = mix(vec4(0.055, 0.07, 0.035, 1), sample(vc), step(-0.5, vc.x)).toVar();
        If(amount.lessThan(1), () => { color.assign(mix(sample(coarse), color, amount)); });
        return color;
      },
      /** Satellite coverage at the same place, even after the photo has finished fading in. */
      hasRegion: region.x.greaterThanEqual(0),
      regionalPhoto: () => texture(pools.photo.texture, uvOf(region, uv)).depth(int(max(region.x, 0))).level(0).rgb,
      photoLayer: vc,
      orient, unpackNormal, upAt,
    };
    const material = build(tile);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    mesh.matrixAutoUpdate = false;
    if (shadowOnly) {
      mesh.layers.set(SHADOW_LAYER);
      mesh.castShadow = true;
    } else mesh.receiveShadow = true;
    ctx.scene.add(mesh); // tiles carry their own position relative to the anchor
    const surface = { mesh, geometry, buffer, accept, accepted: accept && new Set(), shadowOnly, capacity };
    settled = false;
    surfaces.push(surface);
    return mesh;
  }

  // --- windows around the camera ------------------------------------------------------------------------------------
  const TEXELS = 4;
  const windowData = new Float32Array(WINDOW * TEXELS * WINDOW * WINDOWS.length * 4);
  const windowTexture = new THREE.DataTexture(windowData, WINDOW * TEXELS, WINDOW * WINDOWS.length, THREE.RGBAFormat, THREE.FloatType);
  windowTexture.name = 'tile windows';
  const windows = WINDOWS.map(({ zoom, radius }) => ({
    zoom, radius,
    // tile coordinate minus `base` as a quadratic of positionWorld.xz
    x: uniform(new THREE.Vector4()).setGroup(renderGroup), y: uniform(new THREE.Vector4()).setGroup(renderGroup),
    x2: uniform(new THREE.Vector3()).setGroup(renderGroup), y2: uniform(new THREE.Vector3()).setGroup(renderGroup),
    baseMod: uniform(new THREE.Vector2()).setGroup(renderGroup),
    /** centre in tiles and half size where every tile is addressable */
    center: uniform(new THREE.Vector2()).setGroup(renderGroup),
    base: [0, 0],
  }));

  /** Window lookup for a drawing-frame position. @returns {{ valid, uv, cover, height, range, photo }} */
  function lookup(xz, level) {
    const w = windows[level];
    const q = vec3(xz.x.mul(xz.x), xz.x.mul(xz.y), xz.y.mul(xz.y));
    const t = vec2(w.x.x.add(xz.x.mul(w.x.y)).add(xz.y.mul(w.x.z)).add(dot(q, w.x2)), w.y.x.add(xz.x.mul(w.y.y)).add(xz.y.mul(w.y.z)).add(dot(q, w.y2))).toVar();
    const cell = floor(t).toVar();
    const slot = ivec2(mod(cell.add(w.baseMod), WINDOW)).toVar();
    const row = slot.y.add(level * WINDOW);
    const load = (k) => texture(windowTexture).load(ivec2(slot.x.mul(TEXELS).add(k), row));
    const inside = t.sub(w.center).abs().lessThan(vec2(w.radius)).all();
    return { uv: fract(t), inside, load, tile: t };
  }
  const window = {
    /**
     * Land cover at a drawing-frame position: x class id, y field id, z row direction (0 … 1 = 0 … 180°), w 1 where known.
     * `offset` (tile fractions) lets callers jitter the lookup.
     */
    cover: Fn(([xz]) => {
      const entry = vec4(-1).toVar();
      const uv = vec2(0).toVar();
      // finest window that has the place
      const from = (level) => {
        const w = lookup(xz, level);
        const e = w.load(0).toVar();
        If(w.inside.and(e.x.greaterThanEqual(0)), () => {
          entry.assign(e);
          uv.assign(w.uv);
        }).Else(() => { if (level + 1 < windows.length) from(level + 1); });
      };
      from(0);
      const known = entry.x.greaterThanEqual(0);
      const texel = ivec2(clamp(uvOf(entry, uv).mul(PHOTO), 0, PHOTO - 1));
      // Inverse of data/cover.js. Use the same packed buffer for CPU queries.
      const c = texture(pools.cover.texture).load(texel).depth(int(max(entry.x, 0))).toVar();
      const code = c.r.mul(255).add(0.5).floor().toVar();
      const field = code.greaterThanEqual(96);
      const cls = select(field, code.div(16).floor().add(select(code.lessThan(128), float(5), float(12))), code);
      const variant = select(field, code.mod(16), c.g.mul(255).add(0.5).floor());
      return select(known, vec4(cls, variant, select(field, c.g, float(0)), 1), vec4(0, 0, 0, 0));
    }),
    /** Height of the rendered triangle under a plant or splash (−1000 outside). */
    height: Fn(([xz]) => {
      const w = lookup(xz, 0);
      const e = w.load(1).toVar();
      const range = w.load(2).toVar();
      const quadrant = floor(w.uv.mul(2)).toVar();
      const finer = uint(range.w).shiftRight(uint(quadrant.x.add(quadrant.y.mul(2)))).bitAnd(uint(1));
      // Grid cells per height layer. Each tile has an even number of
      // segments, so the alternating diagonals line up across tiles.
      const n = max(range.z.mul(float(finer).add(1)), 1).toVar();
      const grid = uvOf(e, w.uv).mul(n).toVar();
      const cell = floor(grid).toVar();
      const f = fract(grid).toVar();
      // Mirror odd cells in y, then interpolate the three vertices just
      // as in triangleHeight. A raw height sample can float above a dune.
      const flip = mod(cell.x.add(cell.y), 2).toVar();
      const x = f.x, y = mix(f.y, f.y.oneMinus(), flip).toVar();
      const at = (offset) => sampleHeight(max(e.x, 0), cell.add(offset).div(n), range.xy);
      const a = at(vec2(0, flip)), b = at(vec2(1, flip.oneMinus()));
      const c = at(select(x.greaterThan(y), vec2(1, flip), vec2(0, flip.oneMinus())));
      const h = a.mul(max(x, y).oneMinus()).add(b.mul(min(x, y))).add(c.mul(x.sub(y).abs()));
      return select(w.inside.and(e.x.greaterThanEqual(0)), h, float(-1000));
    }),
    /** Normal (drawing frame) xyz and vegetation height (m) w. */
    normal: Fn(([xz]) => {
      const w = lookup(xz, 0);
      const e = w.load(1).toVar();
      const s = sampleSurface(max(e.x, 0), uvOf(e, w.uv)).toVar();
      return select(w.inside.and(e.x.greaterThanEqual(0)), vec4(unpackNormal(s), s.z.mul(63.75)), vec4(0, 1, 0, 0));
    }),
    /** Linear photo colour. */
    photo: Fn(([xz, level]) => {
      const w = lookup(xz, 0);
      const e = w.load(3).toVar();
      const c = texture(pools.photo.texture, uvOf(e, w.uv)).depth(int(max(e.x, 0))).level(float(level).add(Math.log2(photoSize / PHOTO))).rgb;
      return select(e.x.greaterThanEqual(0), c, vec3(0.08));
    }),
  };

  // Outside the local area the layers are free to be reused. Invalidate
  // their indices and force a fresh table even on a return to the same tile.
  function clearWindows() {
    for (const w of windows) {
      w.stateKey = null;
      w.members = [];
    }
    for (let o = 0; o < windowData.length; o += TEXELS * 4) {
      windowData[o] = windowData[o + 4] = windowData[o + 12] = -1;
    }
    windowTexture.needsUpdate = true;
  }
  clearWindows();

  function updateWindows(eye, anchor, hero) {
    if (!hero) {
      if (windows[0].stateKey) clearWindows();
      return;
    }
    const g = frame.toLonLat(eye.x, eye.y, eye.z);
    const k = `${anchor.x},${anchor.z}`;
    let dirty = false;
    for (let l = 0; l < windows.length; l++) {
      const w = windows[l];
      const [tx, ty] = lonLatToTile(g.lon, g.lat, w.zoom);
      if (w.fitKey !== k) {
        w.fitKey = k;
        // The horizontal anchor can stay fixed from orbit to the beach.
        // Fit ground coordinates independently of camera altitude.
        const at = (x, z) => {
          const p = frame.toLonLat(anchor.x + x, 0, anchor.z + z);
          return lonLatToTile(p.lon, p.lat, w.zoom);
        };
        const h = [700, 1800, 9000][l];
        const o = at(0, 0);
        const px = at(h, 0), mx = at(-h, 0), pz = at(0, h), mz = at(0, -h), pp = at(h, h);
        w.base = [Math.floor(o[0]), Math.floor(o[1])];
        const fit = (i) => {
          const c0 = o[i];
          const cx = (px[i] - mx[i]) / (2 * h);
          const cz = (pz[i] - mz[i]) / (2 * h);
          const xx = (px[i] + mx[i] - 2 * c0) / (2 * h * h);
          const zz = (pz[i] + mz[i] - 2 * c0) / (2 * h * h);
          const xz = (pp[i] - c0 - (cx + cz) * h - (xx + zz) * h * h) / (h * h);
          return [c0 - w.base[i], cx, cz, xx, xz, zz];
        };
        const fx = fit(0);
        const fy = fit(1);
        w.x.value.set(fx[0], fx[1], fx[2], 0);
        w.x2.value.set(fx[3], fx[4], fx[5]);
        w.y.value.set(fy[0], fy[1], fy[2], 0);
        w.y2.value.set(fy[3], fy[4], fy[5]);
        w.baseMod.value.set(w.base[0] % WINDOW, w.base[1] % WINDOW);
      }
      w.center.value.set(tx - w.base[0], ty - w.base[1]);
      const cx = Math.floor(tx);
      const cy = Math.floor(ty);
      const stateKey = `${cx},${cy},${revision},${l === 0 ? meshRevision : 0}`;
      // keep the window's tiles loaded, nearest first
      for (let dy = -w.radius; dy <= w.radius; dy++) {
        for (let dx = -w.radius; dx <= w.radius; dx++) {
          const node = getNode(w.zoom, cx + dx, cy + dy);
          if (!node || !sources.isHero(w.zoom, node.x, node.y)) continue;
          for (let n = node; n; n = n.parent) n.used = tick;
          const p = Math.hypot(dx, dy) * 1.5 + l * 2;
          request(node, 'cover', p);
          if (l === 0) {
            request(node, 'height', p + 0.3);
            request(node, 'photo', p + 3);
          }
          pools.cover.touch(node.cover.layer, tick);
        }
      }
      if (w.stateKey === stateKey) {
        // still mark the layers as used
        for (const n of w.members ?? []) {
          if (n.height.layer >= 0) { pools.height.touch(n.height.layer, tick); pools.surface.touch(n.height.surface, tick); }
          if (n.photo.layer >= 0) pools.photo.touch(n.photo.layer, tick);
        }
        continue;
      }
      w.stateKey = stateKey;
      w.members = [];
      dirty = true;
      for (let dy = -4; dy < 4; dy++) {
        for (let dx = -4; dx < 4; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          const o = ((((y % WINDOW) + WINDOW) % WINDOW) + l * WINDOW) * WINDOW * TEXELS * 4 + (((x % WINDOW) + WINDOW) % WINDOW) * TEXELS * 4;
          const node = getNode(w.zoom, x, y);
          const reach = Math.max(Math.abs(dx), Math.abs(dy)) <= w.radius;
          if (!node || !reach) {
            windowData[o] = windowData[o + 4] = windowData[o + 12] = -1;
            continue;
          }
          w.members.push(node);
          inherit(node, 'cover', windowData, o);
          // A coarser selected tile must ignore finer heights that have
          // already arrived in the window but aren't drawn by the ground.
          const grid = l === 0 ? meshGrid(node, tick) : null;
          const geo = inherit(node, 'height', windowData, o + 4, null, grid?.zoom);
          windowData[o + 8] = geo?.height.scale ?? 0;
          windowData[o + 9] = geo?.height.min ?? 0;
          windowData[o + 10] = grid && geo ? quality.tileSegments * 2 ** (grid.zoom - geo.z) : 0;
          windowData[o + 11] = grid?.finer ?? 0;
          inherit(node, 'photo', windowData, o + 12);
        }
      }
    }
    if (dirty) windowTexture.needsUpdate = true;
  }

  // --- per frame ----------------------------------------------------------------------------------------------------
  const frustum = new THREE.Frustum();
  const matrix = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const stats = { selected: 0, drawn: 0, pending: 0, errors: 0 };

  // A stationary view can keep its instance buffers and tile leases. The
  // selection tick does not advance on these frames (meshHeightAt uses it).
  // Check dynamic surface predicates, notably the tide, before reusing them.
  let settled = false;
  let previousFocal, previousHero, previousFast, previousShadow;
  let reuse = 0;
  function sameSurfaces() {
    for (const surface of surfaces) {
      if (!surface.accept) continue;
      for (const node of selected) {
        if (surface.accept(node) !== surface.accepted.has(node)) return false;
      }
    }
    return true;
  }
  function update({ eye, anchor, camera, focal, center, lead, moved = true, shadowDistance, dt }) {
    elapsed += dt;
    if (!moved && settled && reuse < 15 && focal === previousFocal && shadowDistance === previousShadow
      && previousHero === ctx.state.hero && previousFast === ctx.state.fast && sameSurfaces()) {
      reuse++;
      return;
    }
    tick++;
    reuse = 0;
    previousHero = ctx.state.hero;
    previousFast = ctx.state.fast;
    previousFocal = focal;
    previousShadow = shadowDistance;
    settled = true;
    storeArrivals(ctx.state.fast ? 24 : 4);
    relieve();
    surveyReach.value = (2 * surveySize * focal) / (PHOTO * quality.tileError * pressure);
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
    frustum.planes[5].constant = Infinity; // no far plane
    selected.length = 0;
    const predict = ctx.state.hero && lead?.lengthSq() > 4;
    if (predict) ahead.addVectors(eye, lead);
    const view = { eye, focal, center, anchor, predict };
    for (const root of roots) visit(root, view);
    updateWindows(eye, anchor, ctx.state.hero);
    // Don't decode faster than we can drain the upload queue.
    if (arrivals.length < (small ? 6 : 16) || ctx.state.fast) client.pump();

    for (const s of surfaces) {
      s.count = 0;
      if (s.accept) {
        s.accepted.clear();
        for (const node of selected) if (s.accept(node)) s.accepted.add(node);
      }
    }
    let grids = 0;
    for (const node of selected) {
      sphere.center.copy(node.center).sub(anchor);
      const top = nearestHeight(node);
      sphere.center.addScaledVector(node.up, top / 2);
      sphere.radius = node.radius + Math.abs(top) / 2 + 40;
      const visible = frustum.intersectsSphere(sphere);
      const casts = node.distance < shadowDistance;
      if (!visible && !casts) continue;
      if (node.grid < 0) {
        if (!visible && grids >= 60 && !ctx.state.fast) { settled = false; continue; }
        grids++;
        node.grid = pools.grid.put([gridOf(node)], tick, () => { node.grid = -1; });
        if (node.grid < 0) { settled = false; continue; }
      } else pools.grid.touch(node.grid, tick);
      if (visible) stats.drawnNext = (stats.drawnNext ?? 0) + 1;
      let filled = null;
      let start = 0;
      for (const s of surfaces) {
        if (!(s.shadowOnly ? casts : visible) || s.count >= s.capacity || (s.accept && !s.accepted.has(node))) continue;
        const out = s.buffer.array;
        const o = s.count * STRIDE;
        if (filled) {
          for (let i = 0; i < STRIDE; i++) out[o + i] = filled[start + i];
        } else {
          out[o] = node.center.x - anchor.x;
          out[o + 1] = node.center.y - anchor.y;
          out[o + 2] = node.center.z - anchor.z;
          out[o + 3] = node.grid;
          const geo = inherit(node, 'height', out, o + 4);
          const photo = inherit(node, 'photo', out, o + 8);
          if (!geo) out[o + 4] = 0; // flat until heights arrive
          out[o + 12] = geo?.height.scale ?? 0;
          out[o + 13] = geo?.height.min ?? 0;
          out[o + 14] = Math.min(node.size * 0.06, 4000);
          out[o + 15] = node.size;
          out[o + 16] = node.z;
          out[o + 17] = sources.isHero(node.z, node.x, node.y) ? 1 : 0;
          out[o + 18] = photo?.z ?? 0;
          out[o + 19] = geo && sources.hasSeaFloor(geo.z, geo.x, geo.y) ? 1 : 0;
          out[o + 25] = -1;
          if (out[o + 17] && photo?.z >= 13) inherit(node, 'photo', out, o + 25, null, 12);
          // Fade both a newly arrived photo and a cached one reached by zooming.
          // Inherit from the original node so the parent UV also works across skipped levels.
          out[o + 24] = 1;
          if (photo) {
            const age = THREE.MathUtils.smoothstep(elapsed - photo.photo.since, 0, PHOTO_FADE);
            if (age < 1) settled = false;
            // The survey handoff uses fragment distance. A per-parent
            // split weight here would put the square edge back into that blend.
            const surveyEdge = photo.z === 13 && out[o + 25] >= 0;
            const amount = surveyEdge ? age : Math.min(age, photo.parent?.detail ?? 1);
            if (amount < 1) {
              const parent = inherit(node, 'photo', out, o + 20, photo);
              if (parent) {
                out[o + 24] = amount;
                out[o + 18] = THREE.MathUtils.lerp(parent.z, photo.z, amount);
              }
            }
          }
          filled = out;
          start = o;
        }
        s.count++;
      }
    }
    for (const s of surfaces) {
      s.geometry.instanceCount = s.count;
      s.mesh.visible = s.count > 0;
      if (s.count) {
        s.buffer.clearUpdateRanges();
        s.buffer.addUpdateRange(0, s.count * STRIDE);
        s.buffer.needsUpdate = true;
      }
    }
    stats.selected = selected.length;
    stats.drawn = stats.drawnNext ?? 0;
    stats.drawnNext = 0;
    stats.pending = client.pending + arrivals.length;
    stats.pressure = pressure;
    const load = Math.max(demand.height / quality.geoLayers, demand.photo / quality.orthoLayers);
    if (stats.pending || stats.load !== load || (pressure < 4 && load > 0.94) || (pressure > 1 && load < 0.74)) settled = false;
    if (tick % 300 === 0) prune();
  }

  /** Forgets nodes nobody visited for a while (their layers are reused through the pools' eviction). */
  function prune() {
    for (const node of [...nodes.values()].sort((p, q) => q.z - p.z)) {
      if (node.z <= ROOT_ZOOM || tick - node.used < 900) continue;
      if (node.children?.some((c) => nodes.has(c.key))) continue;
      if ([node.height, node.photo, node.cover].some((s) => s.state === 'loading' && !(s.job && client.cancel(s.job)))) continue;
      if (node.grid >= 0) pools.grid.release(node.grid);
      if (node.height.layer >= 0) { pools.height.release(node.height.layer); pools.surface.release(node.height.surface); }
      if (node.photo.layer >= 0) pools.photo.release(node.photo.layer);
      if (node.cover.layer >= 0) pools.cover.release(node.cover.layer);
      if (node.parent) node.parent.children = null;
      nodes.delete(node.key);
    }
  }

  // --- CPU lookups ----------------------------------------------------------------------------------------------------
  const FINEST = 17;
  /** floors of models that stand higher than the ground below them: (x, z) in the area frame → height above the sea or −Infinity */
  const floors = new Set();
  const spot = [0, 0, 0];
  /** Finest loaded height (m) of the ground, or of the terrace built over it, at area-frame x, z – or at a longitude / latitude. */
  function heightAtLonLat(lon, lat) {
    const ground = groundAtLonLat(lon, lat);
    if (!floors.size) return ground;
    const [x, , z] = frame.fromLonLat(lon, lat, 0, spot);
    let height = ground;
    for (const floor of floors) height = Math.max(height, floor(x, z));
    return height;
  }
  function groundAtLonLat(lon, lat) {
    const [tx, ty] = lonLatToTile(lon, lat, FINEST);
    for (let z = FINEST; z >= ROOT_ZOOM; z--) {
      const k = 2 ** (FINEST - z);
      const x = Math.floor(tx / k);
      const y = Math.floor(ty / k);
      const slot = nodes.get(key(z, x, y))?.height;
      if (!slot || slot.layer < 0) continue;
      return packedHeight(slot, tx / k - x, ty / k - y);
    }
    return 0;
  }
  function packedHeight(slot, s, t) {
    const u = s * 256 + 1, v = t * 256 + 1;
    const i = Math.floor(u), j = Math.floor(v);
    const at = (a, b) => { const o = (b * H + a) * 2; return slot.packed[o] * 256 + slot.packed[o + 1]; };
    const fu = u - i, fv = v - j;
    const value = (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
    return value * slot.scale + slot.min;
  }

  // Small animals stand on the rendered land, which can differ noticeably
  // from the finer samples on steep dunes. Match tileGeometry's triangles
  // and inherit the selected tile's height source just as the GPU does.
  function meshHeightAt(x, z) {
    const { lon, lat } = frame.toLonLat(x, 0, z);
    const [tx, ty] = lonLatToTile(lon, lat, NEAR_ZOOM);
    const n = quality.tileSegments;
    for (let zoom = NEAR_ZOOM; zoom >= ROOT_ZOOM; zoom--) {
      const k = 2 ** (NEAR_ZOOM - zoom);
      const tile = nodes.get(key(zoom, Math.floor(tx / k), Math.floor(ty / k)));
      if (tile?.selectedAt !== tick) continue;
      let source = tile;
      while (source && source.height.layer < 0) source = source.parent;
      if (!source) return 0;
      const scale = 2 ** (zoom - source.z);
      const u = (tx / k - tile.x) * n, v = (ty / k - tile.y) * n;
      const at = (i, j) => packedHeight(source.height, (tile.x + i / n) / scale - source.x, (tile.y + j / n) / scale - source.y);
      return triangleHeight(u, v, at);
    }
    return groundAtLonLat(lon, lat);
  }

  const heightAt = (x, z) => {
    const p = frame.toLonLat(x, 0, z);
    return heightAtLonLat(p.lon, p.lat);
  };
  /** Land-cover class at area-frame x, z; −1 when unknown. */
  function coverAt(x, z) {
    const p = frame.toLonLat(x, 0, z);
    for (const { zoom } of WINDOWS) {
      const [tx, ty] = lonLatToTile(p.lon, p.lat, zoom);
      const slot = nodes.get(key(zoom, Math.floor(tx), Math.floor(ty)))?.cover;
      if (!slot?.bytes) continue;
      return coverClass(slot.bytes[(Math.floor((ty % 1) * PHOTO) * PHOTO + Math.floor((tx % 1) * PHOTO)) * 2]);
    }
    return -1;
  }

  return {
    surveyReach, pools, floors, addSurface, update, heightAt, meshHeightAt, heightAtLonLat, coverAt, window, stats, sampleHeight, upAt, orient,
    /** xz of the drawing frame at the current fragment / vertex */
    worldXZ: positionWorld.xz,
    get revision() { return revision; },
    /** true when nothing is loading any more */
    get idle() { return client.pending === 0 && arrivals.length === 0; },
    dispose() {
      client.dispose();
      for (const p of Object.values(pools)) p.dispose();
      for (const s of surfaces) { ctx.scene.remove(s.mesh); s.geometry.dispose(); s.mesh.material.dispose(); }
      windowTexture.dispose();
      nodes.clear();
    },
  };
}
