"""The ground: bare earth, sea floor, beds of inland waters and vegetation height → height.pmtiles.

    python steps/terrain.py <luebbecke|fanoe|all> [dem|sea|veg|bake|check …]      (default: all parts in this order)

dem    cache/<area>/dem_1m.tif          final heights, float32, 1 m, EPSG:25832, no gaps: land, sea floor, pond and canal beds
                                        (Fanø: terrain/land_1m.tif, land only)
       cache/<area>/water_level.tif     level of the inland water surfaces (float32, NaN = no open water), same grid
       cache/<area>/water_bodies.gpkg   the same as polygons: kind, level, depth, area
sea    cache/fanoe/dem_1m.tif           the same with the sea floor of terrain_sea.py
veg    cache/<area>/veg_1m.tif          height of the vegetation alone (uint8, 0.25 m), without buildings, lines, cars, ships;
                                        from ndsm.tif (surface model − terrain, 0.5 m)
bake   public/earth/<area>/height.pmtiles, height.meta.json    encoding: lp/tiles.py
check  structural self-check of the archive and the rasters

Lübbecke = DGM1 (LiDAR 2023). Fanø = DHM (LiDAR Feb 2025) on land; its sea floor is composed in terrain_sea.py.
Heights are national orthometric heights (DHHN2016, DVR90).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import warnings
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import geopandas as gpd
import numpy as np
import pyogrio
import rasterio
from numba import njit
from rasterio import features
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.windows import Window
from scipy import ndimage as ndi
from shapely import covers, points
from shapely.geometry import Polygon, shape

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp.config import CACHE, area as get_area  # noqa: E402
from lp.geo import Frame  # noqa: E402
from lp.tiles import encode_height, height_grid, lonlat_tile, write_pmtiles  # noqa: E402
from terrain_sea import SeaFloor  # noqa: E402

warnings.filterwarnings('ignore', category=UserWarning)
CRS = 'EPSG:25832'
WORKERS = 4

#: grid of the 1 m rasters: E0, N0, E1, N1 (hero box and a margin)
BOX = {'luebbecke': (467300, 5790500, 483000, 5800300), 'fanoe': (455600, 6131200, 467600, 6151400)}
#: zoom-17 zones (W, S, E, N in degrees): the places where people walk
FOCUS = {
    'luebbecke': [(8.5985, 52.2925, 8.6400, 52.3140),   # old town and its surroundings
                  (8.6050, 52.2735, 8.6500, 52.2925),   # Reineberg – Wurzelbrink – Kniebrink
                  (8.6400, 52.3060, 8.6640, 52.3185),   # Gehlenbeck
                  (8.6060, 52.3290, 8.6300, 52.3385),   # canal port
                  (8.6720, 52.3165, 8.7220, 52.3345)],  # Großes Torfmoor
    'fanoe': [(8.3850, 55.4330, 8.4105, 55.4520),       # Nordby
              (8.3500, 55.4265, 8.3850, 55.4400),       # Fanø Bad and its beach
              (8.3680, 55.4170, 8.4020, 55.4330),       # Rindby, Rindby Strand
              (8.4520, 55.3440, 8.4820, 55.3580),       # Sønderho
              (8.4020, 55.3835, 8.4190, 55.3920),       # Pælebjerg
              (8.4550, 55.3345, 8.4814, 55.3440)],      # Hønen
}
SOURCES = {
    'luebbecke': [
        {'name': 'DGM1, DOM1 (LiDAR 2023-02)', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2023-02-09'},
        {'name': 'ALKIS (buildings, water)', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2026-10-12'},
        {'name': 'Landbedeckung NRW', 'licence': 'dl-de/by-2.0', 'date': '2023',
         'attribution': 'Enthält modifizierte Copernicus Sentinel-2 Daten [2023], verarbeitet durch Geobasis NRW'},
        {'name': 'OpenStreetMap (water outlines)', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'}],
    'fanoe': [
        {'name': 'Danmarks Højdemodel (DHM/Terræn, DHM/Overflade)', 'licence': 'CC BY 4.0', 'attribution': 'Klimadatastyrelsen', 'date': '2025-02-17'},
        {'name': 'GeoDanmark (buildings, lakes, quays) and spring orthophoto (creeks, bars)', 'licence': 'CC BY 4.0',
         'attribution': 'GeoDanmark / Klimadatastyrelsen', 'date': '2026'},
        {'name': 'EMODnet Digital Bathymetry 2024; satellite-derived intertidal DEM, Danish Wadden Sea 2020', 'licence': 'CC BY 4.0',
         'attribution': 'EMODnet Bathymetry Consortium', 'date': '2024'}],
}


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


# ---------------------------------------------------------------- rasters

class Grid:
    """The 1 m raster of an area. Row 0 is the northernmost row; cell centres lie on half metres."""

    def __init__(self, area_id: str, res=1.0):
        self.id, self.res = area_id, res
        self.e0, self.n0, self.e1, self.n1 = BOX[area_id]
        self.w, self.h = round((self.e1 - self.e0) / res), round((self.n1 - self.n0) / res)
        self.t = from_origin(self.e0, self.n1, res, res)

    def rows(self, r0, r1):
        """The same grid, rows r0 … r1 only."""
        g = object.__new__(Grid)
        g.__dict__.update(self.__dict__)
        g.n1, g.n0, g.h = self.n1 - r0 * self.res, self.n1 - r1 * self.res, r1 - r0
        g.t = from_origin(g.e0, g.n1, g.res, g.res)
        return g

    def strips(self, core=2560, pad=640):
        """Horizontal strips with overlap: (sub grid, rows to keep inside it, first row in the whole grid)."""
        for r in range(0, self.h, core):
            a, b = max(0, r - pad), min(self.h, r + core + pad)
            yield self.rows(a, b), slice(r - a, min(self.h, r + core) - a), r

    def path(self, name):
        return CACHE / self.id / name

    def read(self, src, resampling=Resampling.nearest) -> np.ndarray:
        """A source raster on this grid; no data → NaN."""
        with rasterio.open(self.path(src)) as d:
            with WarpedVRT(d, crs=CRS, transform=self.t, width=self.w, height=self.h, resampling=resampling, nodata=d.nodata, warp_mem_limit=256) as v:
                a = v.read(1, out_dtype='float32')
        if d.nodata is not None and np.isfinite(d.nodata):
            a[a == d.nodata] = np.nan
        return a

    def mask(self, geoms, all_touched=False) -> np.ndarray:
        geoms = [g for g in geoms if g is not None and not g.is_empty]
        if not geoms:
            return np.zeros((self.h, self.w), bool)
        return features.rasterize(((g, 1) for g in geoms), (self.h, self.w), transform=self.t, all_touched=all_touched, dtype='uint8').astype(bool)

    def writer(self, name, dtype, nodata=None, max_z_error=0.004):
        return Raster(self, name, dtype, nodata, max_z_error)


class Raster:
    """A GeoTIFF written strip by strip and renamed at the end: readers of the old file are not disturbed."""

    def __init__(self, g, name, dtype, nodata, max_z_error):
        self.path = g.path(name)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.part = self.path.with_name(self.path.stem + '.part.tif')
        opt = {'compress': 'LERC_ZSTD', 'max_z_error': max_z_error} if np.dtype(dtype).kind == 'f' else {'compress': 'ZSTD', 'predictor': 2}
        self.d = rasterio.open(self.part, 'w', driver='GTiff', width=g.w, height=g.h, count=1, dtype=dtype, crs=CRS, transform=g.t, nodata=nodata,
                               tiled=True, blockxsize=512, blockysize=512, BIGTIFF='IF_SAFER', num_threads=4, **opt)

    def put(self, a, row=0, col=0):
        self.d.write(a, 1, window=Window(col, row, a.shape[1], a.shape[0]))

    def __enter__(self):
        return self

    def __exit__(self, err, *_):
        self.d.close()
        if err:
            self.part.unlink(missing_ok=True)
        else:
            os.replace(self.part, self.path)
            log(self.path.parent.name, self.path.name, f'{self.path.stat().st_size / 1e6:.0f} MB')


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def value_noise(shape, scale, seed, octaves=3, row=0, rows=None):
    """Smooth random field, σ ≈ 1; scale = size of the largest features in cells. row, rows: first row and height of the whole
    raster if only a strip of it is wanted."""
    rng = np.random.default_rng(seed)
    out = np.zeros(shape, np.float32)
    amp = 1.0
    for _ in range(octaves):
        n = (int((rows or shape[0]) / scale) + 4, int(shape[1] / scale) + 4)
        g = rng.standard_normal(n).astype(np.float32)
        m = np.array([[1 / scale, 0, 1], [0, 1 / scale, 1 + row / scale]], np.float64)
        out += amp * cv2.warpAffine(g, m, (shape[1], shape[0]), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)
        scale = max(scale / 2.1, 1.01)
        amp *= 0.55
    return out / 0.78


# ---------------------------------------------------------------- Lübbecke

def fix_artifacts(h, trenches=True):
    """Data errors of the DGM: single spikes and pits (up to 5 cells wide) and the corrupt first rows of one km tile (−70 m)."""
    ring = np.ones((7, 7), np.uint8)
    ring[1:6, 1:6] = 0
    bad = (h > cv2.dilate(h, ring) + 0.5) | (h < cv2.erode(h, ring) - 0.5)
    # trenches and walls of 1–8 cells with vertical sides of more than 3 m
    k3 = np.ones((3, 3), np.uint8)
    steep = cv2.dilate(h, k3) - cv2.erode(h, k3) > 3.2
    for k in (np.ones((1, 9), np.uint8), np.ones((9, 1), np.uint8)) if trenches else ():
        bad |= steep & (cv2.morphologyEx(h, cv2.MORPH_CLOSE, k) - h > 3.0)
    bad = ndi.binary_dilation(bad, np.ones((3, 3)))
    return fill(h, bad), int(bad.sum())


def fill(h, bad):
    """Smooth interpolation across the marked cells (they are small)."""
    out = h.copy()
    lab, _ = ndi.label(bad, np.ones((3, 3)))
    for s in ndi.find_objects(lab):
        r = slice(max(0, s[0].start - 6), s[0].stop + 6), slice(max(0, s[1].start - 6), s[1].stop + 6)
        m = bad[r]
        dist, idx = ndi.distance_transform_edt(m, return_indices=True)
        v = h[r][tuple(idx)]
        for _ in range(40):
            v = np.where(m, cv2.blur(v, (5, 5)), h[r])
        out[r] = v
    return out


def denoise(h, rough, open_noise, rough_noise):
    """The LiDAR noise under trees is 4 cm (1 cm in the open) and looks like gravel in low sun: shrink small residuals,
    keep everything that is higher (kerbs, ditches, banks, hollow ways). rough: mask of woods and heath."""
    base = cv2.GaussianBlur(h, (0, 0), 1.6)
    r = h - base
    t = np.where(rough, rough_noise, open_noise).astype(np.float32)
    t = cv2.GaussianBlur(t, (0, 0), 4)
    local = cv2.dilate(cv2.GaussianBlur(np.abs(r), (0, 0), 1.0), np.ones((3, 3), np.uint8))
    k = local * local / (local * local + t * t)
    return base + r * k


def water_bodies(g: Grid, h, polys, canal=None, canal_level=50.30):
    """Open still water in a DEM whose water surfaces are flat: → level raster (NaN = land), depth raster, kind raster.

    The level of a polygon is the mode of its heights; its water is every connected cell at that level, so the shore is
    the one of the terrain and not of the (coarser) map. polys: (kind, polygon); 'moor': a shallow bog pool, 'level':
    only if the DEM is flat there (Danish lakes are, unless they are overgrown or dry), 'pond': always."""
    level = np.full(h.shape, np.nan, np.float32)
    kinds = np.zeros(h.shape, np.uint8)      # 1 pond / lake · 2 bog pool · 3 canal
    for kind, geom in polys:
        b = geom.bounds
        c0, r0 = max(0, int(b[0] - g.e0) - 5), max(0, int(g.n1 - b[3]) - 5)
        c1, r1 = min(g.w, int(b[2] - g.e0) + 6), min(g.h, int(g.n1 - b[1]) + 6)
        if c1 - c0 < 4 or r1 - r0 < 4:
            continue
        r = slice(r0, r1), slice(c0, c1)
        x = h[r]
        m = features.geometry_mask([geom], x.shape, from_origin(g.e0 + c0, g.n1 - r0, 1, 1), invert=True)
        if m.sum() < 10:
            continue
        v = x[m]
        q = np.round(v * 50).astype(int)
        hist = np.convolve(np.bincount(q - q.min()), [1, 1, 1], 'same')
        lv = (hist.argmax() + q.min()) / 50
        if kind == 'level' and abs(lv) < 0.02:
            continue       # part of the sea
        moor = kind == 'moor'
        if (np.abs(v - lv) < 0.06).mean() < (0.45 if moor else 0.25):
            if kind != 'pond':
                continue   # overgrown: no open water
            lv = float(np.percentile(v, 25))   # a bowl: low water or an interpolated surface
        water = ndi.binary_dilation(m, iterations=3) & (x <= lv + 0.07)
        lab, n = ndi.label(water)
        keep = np.unique(lab[m & water])
        if not n or not (keep > 0).any():
            continue
        water = np.isin(lab, keep[keep > 0])
        water = cv2.GaussianBlur(np.pad(water, 4).astype(np.float32), (0, 0), 1.3)[4:-4, 4:-4] > 0.52   # calm outlines
        if water.sum() < 12:
            continue
        new = water & ~(level[r] < lv)
        level[r][new] = lv
        kinds[r][new] = 2 if moor else 1
    depth = np.zeros(h.shape, np.float32)
    # connected water of one level is one body, however many parcels it has
    q = np.where(np.isfinite(level), np.round(level * 100), -1e6).astype(np.int32)
    lab, n = ndi.label(q > -1e6, np.ones((3, 3)))
    for i, s in enumerate(ndi.find_objects(lab), 1):
        s = tuple(slice(max(0, k.start - 1), k.stop + 1) for k in s)
        body = lab[s] == i
        size = np.sqrt(body.sum())
        if size < 3.5:
            level[s][body] = np.nan
            continue
        lv = np.median(level[s][body])
        same = body & (np.abs(level[s] - lv) < 0.08)
        level[s][same] = lv
        moor = (kinds[s][body] == 2).mean() > 0.5
        dmax = min(1.2, 0.45 + 0.006 * size) if moor else min(2.4, 0.6 + 0.026 * size)
        d = 0.12 + (dmax - 0.12) * (1 - np.exp(-(ndi.distance_transform_edt(np.pad(body, 1))[1:-1, 1:-1] - 1) / (1.2 + 0.045 * size)))
        depth[s][body] = d[body]
        kinds[s][body] = 2 if moor else 1
    if canal is not None:
        near = ndi.binary_dilation(canal, iterations=4)
        water = canal | (near & (h < canal_level + 0.10))
        water = ndi.binary_opening(ndi.binary_closing(water, iterations=2), iterations=2)
        dist = cv2.distanceTransform(np.pad(water, 1).astype(np.uint8), cv2.DIST_L2, 5)[1:-1, 1:-1]
        level[water] = canal_level
        kinds[water] = 3
        # standard trapezoid of the Mittellandkanal: 55 m wide, 4 m deep, banks 1 : 3
        depth[water] = np.clip(0.35 + dist[water] / 3, 0, 4.0)
    kinds[np.isnan(level)] = 0
    return level, depth, kinds


def streams(h, near, skip):
    """Beds of brooks and ditches: the LiDAR saw the water surface, so the lowest strip of each channel goes down 0.25 m."""
    lo = cv2.erode(cv2.GaussianBlur(h, (0, 0), 0.8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    k = near & ~skip & (h < lo + 0.10)
    w = cv2.GaussianBlur(k.astype(np.float32), (0, 0), 0.7)
    return 0.25 * np.clip(w * 1.4, 0, 1)


def flood(h, level, depth, row, rows):
    """Beds of the still waters: level − depth with a little unevenness."""
    bed = level - depth + (0.05 * value_noise(h.shape, 9, 1, row=row, rows=rows) * np.clip(depth / 1.5, 0, 1)).astype(np.float32)
    return np.where(np.isfinite(level), np.minimum(bed, level - 0.02), h).astype(np.float32)


def parts_of(geoms):
    return [p for g in geoms if g is not None for p in getattr(g, 'geoms', [g]) if not p.is_empty]


class LandLuebbecke:
    def __init__(self, g):
        src = g.path('')
        use = pyogrio.read_dataframe(src / 'alkis.gpkg', layer='Nutzung', columns=['nutzart', 'bez', 'name'])
        osm = pyogrio.read_dataframe(src / 'osm.gpkg', layer='areas', where="natural='water'", columns=['water', 'name'])
        kanal = (use.nutzart == 'Fließgewässer') & (use.bez == 'Kanal') | (use.nutzart == 'Hafenbecken')
        self.forest = use.geometry[use.nutzart.isin(['Wald', 'Gehölz', 'Moor'])]
        self.canal = list(use.geometry[kanal]) + list(osm.geometry[osm.water == 'canal'])
        self.brooks = [x.buffer(1.0) for x in use.geometry[(use.nutzart == 'Fließgewässer') & (use.bez != 'Kanal')]]
        moor = use.geometry[use.nutzart == 'Moor'].union_all().buffer(15)
        still = parts_of([*use.geometry[use.nutzart == 'Stehendes Gewässer'], *osm.geometry[osm.water != 'canal']])
        self.polys = [('moor' if p.centroid.within(moor) else 'pond', p) for p in still]

    def strip(self, g, row, rows):
        """→ heights, water level (NaN = land), depth, kinds of the grid's rows."""
        h = g.read('dgm1.vrt')
        h, _ = fix_artifacts(np.nan_to_num(h, nan=float(np.nanmedian(h))))
        level, depth, kinds = water_bodies(g, h, self.polys, g.mask(self.canal))
        h = flood(denoise(h, g.mask(self.forest), 0.018, 0.075), level, depth, row, rows)
        h -= streams(h, g.mask(self.brooks), np.isfinite(level))
        return h, level, depth, kinds


class LandFanoe:
    """Everything above the water line; the sea stays NaN (terrain_sea.py fills it)."""

    def __init__(self, g):
        src = g.path('geodanmark.gpkg')
        self.polys = [('level', p) for p in parts_of(pyogrio.read_dataframe(src, layer='Soe', columns=[]).geometry)]
        self.rough = [x for layer in ('Skov', 'KratBevoksning', 'Hede') for x in pyogrio.read_dataframe(src, layer=layer, columns=[]).geometry]
        ditch = [pyogrio.read_dataframe(src, layer='Vandloebsmidte', where="vandloebstype='Almindelig'", columns=[]),
                 pyogrio.read_dataframe(src, layer='Afvandingsgroeft', columns=[])]
        self.brooks = [x.buffer(1.6) for d in ditch for x in d.geometry]

    def strip(self, g, row, rows):
        h = g.read('dtm_04.vrt', Resampling.average)
        near = g.read('dtm_04.vrt')
        # quays and walls at the water stay sharp: no mixed cells between 0 and 3 m
        wall = cv2.dilate(np.nan_to_num(h), np.ones((3, 3), np.uint8)) - cv2.erode(np.nan_to_num(h), np.ones((3, 3), np.uint8)) > 1.5
        wall &= cv2.erode(np.nan_to_num(near), np.ones((3, 3), np.uint8)) == 0
        h[wall] = near[wall]
        gap = np.isnan(h)
        h[gap] = g.read('dtm_2m.tif', Resampling.bilinear)[gap]
        del near, wall, gap
        h = np.nan_to_num(h)   # outside every source: sea
        zero = h == 0
        level, depth, kinds = water_bodies(g, np.where(zero, 0.0, h).astype(np.float32), self.polys)
        # the sea: cells of exactly 0 in connected areas; specks of land in it and of water on land follow their surroundings
        sea = zero & np.isnan(level)
        lab, n = ndi.label(sea)
        size = np.bincount(lab.ravel())
        speck = sea & (size[lab] < 60)
        del lab
        sea &= ~speck
        smooth = cv2.blur(sea.astype(np.float32), (5, 5)) > 0.5
        sea = smooth & (zero | (h < 0.35)) & np.isnan(level)
        h = fill(h, (zero & ~sea & np.isnan(level)))
        h, _ = fix_artifacts(h, trenches=False)
        h = flood(denoise(h, g.mask(self.rough), 0.016, 0.05), level, depth, row, rows)
        h -= streams(h, g.mask(self.brooks), np.isfinite(level) | sea)
        h[sea] = np.nan
        return h, level, depth, kinds


LAND = {'luebbecke': (LandLuebbecke, 'dem_1m.tif'), 'fanoe': (LandFanoe, 'terrain/land_1m.tif')}


def land(area_id):
    """Heights above water, beds of the inland waters, their levels and outlines."""
    g = Grid(area_id)
    cls, name = LAND[area_id]
    work = cls(g)
    tmp = g.path('terrain/water_code.tif')
    with g.writer(name, 'float32', nodata=-9999 if area_id == 'fanoe' else None) as out, g.writer('water_level.tif', 'float32', nodata=float('nan')) as lev, \
            g.writer('terrain/water_code.tif', 'int32') as code, g.writer('terrain/water_depth.tif', 'float32') as dep:
        for sub, keep, row in g.strips():
            h, level, depth, kinds = work.strip(sub, row - keep.start, g.h)
            wet = np.isfinite(level)
            if area_id == 'luebbecke' and not np.isfinite(h).all():
                raise SystemExit('dem has gaps')
            out.put(np.nan_to_num(h[keep], nan=-9999), row)
            lev.put(level[keep], row)
            dep.put(np.where(wet, depth, 0)[keep].astype(np.float32), row)
            code.put(np.where(wet, np.round(np.nan_to_num(level) * 100) * 4 + kinds, -1)[keep].astype(np.int32), row)
            log(area_id, 'rows', row, 'land', f'{np.nanmin(h):.2f} … {np.nanmax(h):.2f} m', 'open water', int(wet[keep].sum()), 'm²')
    outlines(g)
    tmp.unlink()


def outlines(g):
    """The water bodies as polygons for the water step, slightly simplified: kind, level, depth, area."""
    with rasterio.open(g.path('terrain/water_code.tif')) as c, rasterio.open(g.path('terrain/water_depth.tif')) as dep:
        recs = [(shape(geom), int(v)) for geom, v in features.shapes(rasterio.band(c, 1), connectivity=8, transform=g.t) if v >= 0]
        df = gpd.GeoDataFrame({'level': [(v // 4) / 100 for _, v in recs], 'kind': [('', 'pond', 'bog pool', 'canal')[v % 4] for _, v in recs]},
                              geometry=[r[0] for r in recs], crs=CRS)
        df['area'] = df.area.round().astype(int)
        df = df[df.area >= 8].reset_index(drop=True)
        depth = []
        for geo in df.geometry:
            b = geo.bounds
            win = Window(int(b[0] - g.e0), int(g.n1 - b[3]), int(b[2] - b[0]) + 1, int(b[3] - b[1]) + 1)
            x = dep.read(1, window=win)
            m = features.geometry_mask([geo], x.shape, dep.window_transform(win), invert=True)
            depth.append(round(float(x[m].max()) if m.any() else 0.0, 2))
    df['depth'] = depth
    df['geometry'] = df.geometry.simplify(0.4)
    p = g.path('water_bodies.gpkg')
    p.unlink(missing_ok=True)
    df.to_file(p, layer='water_bodies', driver='GPKG')
    log(g.id, 'water bodies', len(df), df.kind.value_counts().to_dict(), 'levels', df.level.min(), '…', df.level.max())


def sea(area_id):
    """land_1m.tif + sea floor → dem_1m.tif."""
    g = Grid(area_id)
    floor = SeaFloor(g, log)
    with g.writer('dem_1m.tif', 'float32') as out, rasterio.open(g.path(LAND[area_id][1])) as src:
        for sub, keep, row in g.strips():
            top = row - keep.start
            land = src.read(1, window=Window(0, top, g.w, sub.h))
            land[land < -9000] = np.nan
            h = floor.fill(sub, land, lambda scale, seed: value_noise(land.shape, scale, seed, row=top, rows=g.h).astype(np.float32))
            if not np.isfinite(h).all():
                raise SystemExit('sea floor has gaps')
            out.put(h[keep], row)
            log(area_id, 'rows', row, 'sea floor', f'{h.min():.2f} m')


def veg(area_id):
    """Vegetation alone, highest value per square metre: ndsm.tif without buildings, power lines, ships and what is on the water."""
    g = Grid(area_id)
    if area_id == 'luebbecke':
        houses = list(pyogrio.read_dataframe(g.path('alkis.gpkg'), layer='GebauedeBauwerk', columns=[]).geometry)
        lines = list(pyogrio.read_dataframe(g.path('osm.gpkg'), layer='lines', columns=[], where="power IN ('line','minor_line')").geometry.buffer(9))
    else:
        houses = list(pyogrio.read_dataframe(g.path('geodanmark.gpkg'), layer='Bygning', columns=[]).geometry)
        lines = list(pyogrio.read_dataframe(g.path('osm.gpkg'), layer='lines', columns=[], where="power IN ('line','minor_line')").geometry.buffer(9))
    houses = [h.buffer(1.4) for h in houses if h is not None]
    with g.writer('veg_1m.tif', 'uint8') as out, rasterio.open(g.path('ndsm.tif')) as src, rasterio.open(g.path('water_level.tif')) as lev, \
            rasterio.open(g.path('dem_1m.tif')) as dem:
        for sub, keep, row in g.strips(pad=32):
            top = row - keep.start
            a = src.read(1, window=Window(0, top * 2, g.w * 2, sub.h * 2))
            a = a.reshape(sub.h, 2, g.w, 2).max((1, 3))
            a[np.isfinite(lev.read(1, window=Window(0, top, g.w, sub.h)))] = 0
            if area_id == 'fanoe':
                a[dem.read(1, window=Window(0, top, g.w, sub.h)) < 0.6] = 0
            a[sub.mask(houses)] = 0
            line = sub.mask(lines)
            a[line] = np.minimum(a[line], 6)
            # single metres that stick out are cars, poles, cranes: opening with 2 × 2 m
            a = np.minimum(a, cv2.morphologyEx(a, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8)) + 1.5)
            a[(a < 0.3) | (a > 46)] = 0
            out.put(np.clip(np.round(a * 4), 0, 255).astype(np.uint8)[keep], row)


# ---------------------------------------------------------------- tiles

_pyr = {}
#: two archives: no file above 50 MB
FILES = {'height.pmtiles': range(13, 17), 'height-17.pmtiles': range(17, 18)}


def pyramid(area_id):
    """dem and vegetation at 1, 2, 4 and 8 m (means); shared by the forked workers."""
    g = Grid(area_id)
    with rasterio.open(g.path('dem_1m.tif')) as d, rasterio.open(g.path('veg_1m.tif')) as v:
        for level in range(4):
            f = 1 << level
            size = (g.h // f, g.w // f)
            _pyr[level] = (d.read(1, out_shape=size, resampling=Resampling.average), v.read(1, out_shape=size, resampling=Resampling.average))


def sample(a, g, e, n, f):
    x = ((e - g.e0) / f - 0.5).astype(np.float32)
    y = ((g.n1 - n) / f - 0.5).astype(np.float32)
    return cv2.remap(a, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


#: Ground below models that bring their own terraces, walls and steps. The survey smears a wall over 1.5 m, and so would the tiles: a slope
#: in front of every wall. Below such a model the ground is cut away instead, down to what shows in front of the wall, and some metres behind
#: it too, because the mesh on the screen is coarser than the tiles.
#: area → [corner of the model (x, z in the area frame), its axis along the front, [polygon (m along the front, m out from it), greatest
#: height above the sea], …]
LEVELS = {'fanoe': [
    # house and forecourt at the quay of Nordby, src/sims/earth/world/landmarks/danibo.js
    ((108.05, -5407.25), (0.12358735, -0.9923337), [
        ([(-9.9, -1.5), (12.4, -1.5), (12.4, 9.2), (-9.9, 9.2)], 2.29),      # terrace, walk, steps and the street in front of them
        ([(-13, 4.6), (-9.9, 4.6), (-9.9, 9.2), (-13, 9.2)], 2.29),          # the end of the walk; beside the terrace lies a garden as high as it is
        ([(-13.3, -1.5), (-9.9, -1.5), (-9.9, 4.6), (-13.3, 4.6)], 4.36),    # that end of the terrace itself: just below its lawn
        ([(12.4, -0.5), (13.5, -0.5), (13.5, 1.8), (12.4, 1.8)], 2.95), ([(12.4, 1.8), (13.5, 1.8), (13.5, 7), (12.4, 7)], 2.62),   # beside the bed
    ]),
    # quay and ramp of the ferry in Nordby, src/sims/earth/world/landmarks/ferryquay.js; m east and south of the middle
    ((214, -5602), (1, 0), [
        ([(-10.2, -31), (-12.6, -28), (-13.4, -24), (-14.2, -20), (-15.4, -15.5), (-16.8, -11.5), (-18.4, -7), (-19.6, -2.5), (-20.8, 2), (-22, 6.5), (-23.2, 11), (-24.4, 15.5), (-25.6, 20),
          (-23.2, 20.8), (-15, 22.2), (-8, 14), (-4.8, -14.7), (-9.8, -29.8)], 2.55),   # below the path at the foot of the dike
        ([(-9.8, -29.8), (-11, -24), (-13, -18), (-16, -8), (-19, 4), (-21.4, 12), (-23, 19.8), (-16, 22.3), (-13.6, 23.4), (-12, 24.5), (8.9, -1.5), (-4.8, -14.7), (-0.7, -18.6), (13.3, -5.8),
          (25.3, -18.1), (25.1, -20.4)], 1.2),   # below the slab
        ([(-7.9, 34.3), (-13.6, 27.6), (-12.3, 24.4), (8.9, -1.5), (-4.8, -14.7), (-0.7, -18.6), (13.3, -5.8), (25.3, -18.1), (25.1, -20.4), (29, -20.5), (29, 5), (15, 25), (-4, 38), (-7.3, 36.1)], -3),   # water, also under the ramp
        # the beach below the wall in the north, from the stones to the water
        *(([(a, -30.0 + 0.2605 * (a + 10.6)), (b, -30.0 + 0.2605 * (b + 10.6)), (b, -32.4 + 0.2605 * (b + 10.6)), (a, -32.4 + 0.2605 * (a + 10.6))], top)
          for a, b, top in ((-10.6, -6, 2.3), (-6, -3, 1.7), (-3, 0, 1.05), (0, 5, 0.55), (5, 12, 0.3), (12, 27, 0))),
    ]),
]}


def cut(area_id, lon, lat, h):
    """Heights h with the ground below the models of LEVELS cut away."""
    x, _, y = Frame(get_area(area_id)).from_lonlat(lon, lat)
    for (x0, z0), (ax, az), parts in LEVELS.get(area_id, ()):
        near = np.hypot(x - x0, y - z0) < 60
        if not near.any():
            continue
        dx, dz = x[near] - x0, y[near] - z0
        at = points(dx * ax + dz * az, -dx * az + dz * ax)
        low = h[near]
        for ring, level in parts:
            low = np.where(covers(Polygon(ring), at), np.minimum(low, level), low)
        h[near] = low
    return h


def height_tile(job):
    area_id, z, x, y = job
    g = Grid(area_id)
    lon, lat = height_grid(x, y, z)
    e, n = Frame(get_area(area_id)).lonlat_to_utm(lon, lat)
    level = max(0, min(3, 16 - z))   # sample spacing 0.7 m at z17, 1.4 m at z16, 2.9 m at z15 …
    h, v = _pyr[level]
    f = 1 << level
    h = sample(h, g, e, n, f)
    if z >= 15:
        h = cut(area_id, lon, lat, h)
    return (z, x, y), encode_height(h, sample(v, g, e, n, f).astype(np.float32) / 4)


def bake(area_id):
    a = get_area(area_id)
    pyramid(area_id)
    jobs = [(area_id, z, x, y) for z in range(13, 17) for x0, x1, y0, y1 in [a.tile_range(z)] for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    x0, x1, y0, y1 = a.tile_range(17)
    focus = set()
    for w, s, e, n in FOCUS[area_id]:
        (tx0, ty0), (tx1, ty1) = lonlat_tile(w, n, 17), lonlat_tile(e, s, 17)
        focus |= {(x, y) for x in range(int(tx0), int(tx1) + 1) for y in range(int(ty0), int(ty1) + 1) if x0 <= x <= x1 and y0 <= y <= y1}
    focus = {(x ^ i, y ^ j) for x, y in focus for i in (0, 1) for j in (0, 1)}   # all four children of a parent
    jobs += [(area_id, 17, x, y) for x, y in sorted(focus)]
    with ProcessPoolExecutor(WORKERS) as pool:
        tiles = dict(pool.map(height_tile, jobs, chunksize=16))
    size = 0
    for name, zooms in FILES.items():
        size += write_pmtiles(a.out / name, {k: v for k, v in tiles.items() if k[0] in zooms}, a.bbox_lonlat(), {'name': f'{area_id} height', 'encoding': 'lp.tiles.encode_height'})
    (a.out / 'height.meta.json').write_text(json.dumps({'sources': SOURCES[area_id], 'files': list(FILES), 'minzoom': 13, 'maxzoom': 17, 'focus': FOCUS[area_id]}, indent=1, ensure_ascii=False) + '\n')
    by = {z: sum(len(b) for k, b in tiles.items() if k[0] == z) / 1e6 for z in range(13, 18)}
    log(area_id, *FILES, len(tiles), 'tiles', f'{size / 1e6:.1f} MB', {z: round(v, 1) for z, v in by.items()})


def check(area_id):
    """Neighbouring tiles share their edge samples; the archive agrees with the raster; nothing is missing."""
    from PIL import Image
    import io
    from pmtiles.reader import MmapSource, Reader
    a = get_area(area_id)
    with open(a.out / 'height.pmtiles', 'rb') as f:
        r = Reader(MmapSource(f))
        get = lambda z, x, y: np.asarray(Image.open(io.BytesIO(r.get(z, x, y))).convert('RGB')).astype(np.int32)
        dec = lambda t: (t[..., 0] * 256 + t[..., 1]) / 32 - 100
        lo, hi, bad, n = 1e9, -1e9, 0, 0
        for z in (13, 15, 16):
            x0, x1, y0, y1 = a.tile_range(z)
            for x in range(x0, x1, 3):
                for y in range(y0, y1, 3):
                    t, e, s = dec(get(z, x, y)), dec(get(z, x + 1, y)), dec(get(z, x, y + 1))
                    bad += int(np.abs(t[:, 257] - e[:, 1]).max() > 0) + int(np.abs(t[257] - s[1]).max() > 0)
                    lo, hi, n = min(lo, t.min()), max(hi, t.max()), n + 1
    log(area_id, 'check:', n, 'tiles,', bad, 'edges differ, heights', f'{lo:.1f} … {hi:.1f} m')
    if bad:
        raise SystemExit('tile edges differ')


PARTS = {'dem': land, 'sea': sea, 'veg': veg, 'bake': bake, 'check': check}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('area', choices=[*BOX, 'all'])
    ap.add_argument('parts', nargs='*', help=' '.join(PARTS))
    args = ap.parse_args()
    for a in BOX if args.area == 'all' else [args.area]:
        for name in args.parts or PARTS:
            if name != 'sea' or a == 'fanoe':
                PARTS[name](a)


if __name__ == '__main__':
    main()
