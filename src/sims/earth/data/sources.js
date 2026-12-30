/** Where the tiles come from: the baked archives inside the hero areas, open tile services elsewhere. */
import areas from '../shared/areas.json' with { type: 'json' };

export const DATA_URL = (import.meta.env?.VITE_EARTH_DATA_URL ?? `${import.meta.env?.BASE_URL ?? '/'}earth/`).replace(/\/?$/, '/');
const absolute = (path) => new URL(path, globalThis.location?.href).href;

const MAPTERHORN = { url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp', encoding: 'terrarium' };
/** 256 px tiles: a 512 px tile is put together from the four of the next zoom */
const SENTINEL = { url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg', tileSize: 256 };

export const AREAS = areas;
export const AREA_IDS = Object.keys(areas);

/** Is a tile (z ≥ 13) inside the area's box? */
export function inArea(area, z, x, y) {
  if (z < 13) return false;
  const k = z - 13;
  const t = area.tiles13;
  const tx = x >> k;
  const ty = y >> k;
  return tx >= t.x0 && tx <= t.x1 && ty >= t.y0 && ty <= t.y1;
}

const json = async (url) => {
  try {
    const res = await fetch(url);
    if (!res.ok || res.status === 204 || (res.headers.get('content-type') ?? '').includes('html')) return null;
    return await res.json();
  } catch {
    return null;
  }
};

async function localSurvey(areaId) {
  if (!import.meta.env?.DEV || areaId !== 'fanoe' || new URLSearchParams(location.search).get('survey') === 'off') return null;
  const base = absolute('/__fanoe/');
  const [ground, objects] = await Promise.all([json(base + 'ground.json'), json(base + 'objects.json')]);
  if (!ground && !objects) return null;
  return { credit: 'Klimadatastyrelsen, Skråfoto 2025', ...objects, base, ground: new Set(ground), trees: new Set(objects?.trees) };
}

/** Does a baked archive exist? (A development server answers a missing file with a page.) */
const exists = async (url) => {
  try {
    const res = await fetch(url, { headers: { range: 'bytes=0-6' } });
    return res.ok && (await res.text()).startsWith('PMTiles');
  } catch {
    return false;
  }
};

export async function createSources(areaId) {
  const area = areas[areaId];
  const base = absolute(`${DATA_URL}${areaId}/`);
  const [heights, ortho, global, hasHeight, hasCover, survey] = await Promise.all([
    json(`${base}height.meta.json`), json(`${base}ortho.json`), json(absolute(`${DATA_URL}global/height.meta.json`)), exists(`${base}height.pmtiles`), exists(`${base}class.pmtiles`),
    localSurvey(areaId),
  ]);
  const photoFiles = ortho?.files ?? ortho?.archives ?? ['ortho.pmtiles'];
  const hero = {
    height: { archives: (heights?.files ?? ['height.pmtiles']).map((f) => base + f), encoding: 'lp', box: area.tiles13 },
    photo: { areaId, archives: photoFiles.map((f) => `${base}${typeof f === 'string' ? f : f.file ?? f.name}`) },
    cover: { areaId, archives: [`${base}class.pmtiles`], box: area.tiles13 },
  };
  const hasPhoto = await exists(hero.photo.archives[0]);
  const world = global ? { archives: [absolute(`${DATA_URL}global/height.pmtiles`)], encoding: 'terrarium' } : null;
  // Fanø: the country and the tidal flats around the box, zoom 10 – 12
  const around = heights?.around ? { archives: [`${base}${heights.around.file}`], encoding: 'lp', ...heights.around } : null;
  const inAround = (z, x, y) => {
    if (!around || z < around.zoom[0] || z > around.zoom[1]) return false;
    const k = z - around.zoom[0];
    return x >> k >= around.x10[0] && x >> k <= around.x10[1] && y >> k >= around.y10[0] && y >> k <= around.y10[1];
  };
  const regions = global?.stats?.regions ?? []; // zooms 6 – 9 exist only around the North Sea
  return {
    area, base, survey, preloaded: new Map(),
    isHero: (z, x, y) => inArea(area, z, x, y),
    /** Heights outside the baked area that know the sea floor. */
    hasSeaFloor: inAround,
    height(z, x, y) {
      if (inArea(area, z, x, y)) return hasHeight ? (z <= 17 ? hero.height : null) : z <= 16 ? MAPTERHORN : null;
      if (world && z <= 5) return world;
      if (inAround(z, x, y)) return around;
      if (world && regions.some((r) => inRegion(r, z, x, y))) return world;
      return z <= 12 ? MAPTERHORN : null;
    },
    photo(z, x, y) {
      if (survey && z >= 17 && z <= 19 && survey.ground.has(`${x >> (z - 17)}_${y >> (z - 17)}`)) {
        return { areaId, url: `${survey.base}ground/{z}_{x}_{y}.webp`, fallback: hero.photo };
      }
      if (hasPhoto && inArea(area, z, x, y)) return hero.photo;
      return z <= 14 ? SENTINEL : null;
    },
    cover: (z, x, y) => (hasCover && inArea(area, z, x, y) ? hero.cover : null),
  };
}

function inRegion(region, z, x, y) {
  const n = 2 ** z;
  const lon = ((x + 0.5) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI;
  const [w, s, e, t] = region.bounds;
  return z >= region.minZoom && z <= region.maxZoom && lon > w && lon < e && lat > s && lat < t;
}
