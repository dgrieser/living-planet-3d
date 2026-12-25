/** Where the tiles come from: the baked archives inside the hero areas, open tile services elsewhere. */
import areas from '../shared/areas.json';

export const DATA_URL = (import.meta.env?.VITE_EARTH_DATA_URL ?? `${import.meta.env?.BASE_URL ?? '/'}earth/`).replace(/\/?$/, '/');
const absolute = (path) => new URL(path, globalThis.location?.href).href;

const MAPTERHORN = { url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp', encoding: 'terrarium' };
/** 256 px tiles: a 512 px tile is put together from the four of the next zoom */
const SENTINEL = { url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg', tileSize: 256 };

/**
 * Places where the laser's ground is not the ground: corners (lon, lat, in order), the real height (m) and whether it is above or below what
 * was measured.
 */
const MENDED = {
  // the ferry's ramp in Nordby hangs above the water; measured as ground it came through its own roadway. The quay reaches to its hinge.
  fanoe: [
    { corners: [[8.408220, 55.450098], [8.408427, 55.450215], [8.408513, 55.450166], [8.408312, 55.450046]], atMost: -0.7 },
    { corners: [[8.408179, 55.450073], [8.408212, 55.450091], [8.408310, 55.450035], [8.408277, 55.450017]], atLeast: 2.12 },
  ],
};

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
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('html')) return null;
    return await res.json();
  } catch {
    return null;
  }
};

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
  const [heights, ortho, global, hasHeight, hasCover] = await Promise.all([
    json(`${base}height.meta.json`), json(`${base}ortho.json`), json(absolute(`${DATA_URL}global/height.meta.json`)), exists(`${base}height.pmtiles`), exists(`${base}class.pmtiles`),
  ]);
  const photoFiles = ortho?.files ?? ortho?.archives ?? ['ortho.pmtiles'];
  const hero = {
    height: { archives: (heights?.files ?? ['height.pmtiles']).map((f) => base + f), encoding: 'lp', box: area.tiles13, mended: MENDED[areaId] },
    photo: { archives: photoFiles.map((f) => `${base}${typeof f === 'string' ? f : f.file ?? f.name}`) },
    cover: { archives: [`${base}class.pmtiles`], box: area.tiles13 },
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
    area, base,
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
