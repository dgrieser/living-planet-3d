"""The measured look of the ground: official orthophotos → a clean, sun-free albedo picture → ortho-<n>.pmtiles.

    python steps/ortho.py <area> [fetch|bake|pack …]      (default: all parts in this order)

Sources   Fanø: GeoDanmark spring orthophoto (12.5 cm, WMTS, key). Lübbecke: DOP10 2024 (10 cm true orthophoto; leaf-off
          8 March south of 52.3134° N, leaf-on 1 May north of it) and iDOP20 2025 (20 cm, 9/10 March, leaf-off everywhere).
fetch     source tiles into cache/<area>/ortho/ (one container per zoom-16 block)
bake      per block: pixel values → albedo, shadows and slope shading of the flight taken out, roofs replaced by the ground
          around them from zoom 17 on (the buildings are models)
pack      archives, coarse zooms, ortho.json
"""
from __future__ import annotations

import argparse
import io
import json
import math
import sys
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import pyogrio
import shapely
from PIL import Image
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import Affine

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp.config import area as get_area, datafordeler_key  # noqa: E402
from lp.fetch import fetch  # noqa: E402
from lp.geo import lonlat_tile, tile_lonlat  # noqa: E402

#: detail zones in degrees (W, S, E, N): 18 = focus (0.18 m), 19 = village / town cores (0.09 m)
ZONES = {
    'luebbecke': {
        18: [(8.5985, 52.2925, 8.6400, 52.3140),   # old town and its surroundings
             (8.6120, 52.2735, 8.6500, 52.2925),   # Reineberg – Wurzelbrink – Kniebrink
             (8.6400, 52.3060, 8.6640, 52.3185),   # Gehlenbeck
             (8.6060, 52.3290, 8.6300, 52.3385),   # canal port
             (8.6720, 52.3165, 8.7220, 52.3345)],  # Großes Torfmoor
        19: [(8.6120, 52.3000, 8.6230, 52.3065)],  # old town
    },
    'fanoe': {
        18: [(8.3850, 55.4330, 8.4105, 55.4520),   # Nordby
             (8.3500, 55.4265, 8.3850, 55.4400),   # Fanø Bad and its beach
             (8.3680, 55.4170, 8.4020, 55.4330),   # Rindby, Rindby Strand
             (8.4520, 55.3440, 8.4820, 55.3580),   # Sønderho
             (8.4020, 55.3835, 8.4190, 55.3920),   # Pælebjerg
             (8.4550, 55.3345, 8.4814, 55.3440)],  # Hønen
        19: [(8.3920, 55.4370, 8.4040, 55.4470),   # Nordby
             (8.4610, 55.3462, 8.4765, 55.3530),   # Sønderho
             (8.4620, 55.3537, 8.4650, 55.3552),   # Sønderho Mølle
             (8.3630, 55.4320, 8.3700, 55.4365)],  # Fanø Bad
    },
}
BLOCK = 16                    # work unit: one zoom-16 tile
MERC = 20037508.342789244     # half the web-mercator world in metres
DOP = 'https://www.wmts.nrw.de/geobasis/wmts_nw_dop/tiles/nw_dop/EPSG_3857_16'
IDOP = 'https://www.wms.nrw.de/geobasis/wms_nw_idop'
DKORTO = 'https://wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_webm/1.0.0/WMTS/orto_foraar_webm/default/DFD_GoogleMapsCompatible'


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


# --- which tiles ----------------------------------------------------------------------------------------------------

def zone_tiles(area_id: str, z: int) -> set[tuple[int, int]]:
    """Tiles of zoom z (18 or 19) that touch a detail zone."""
    out = set()
    for w, s, e, n in ZONES[area_id][z]:
        x0, y0 = lonlat_tile(w, n, z)
        x1, y1 = lonlat_tile(e, s, z)
        out |= {(x, y) for x in range(int(x0), math.ceil(x1)) for y in range(int(y0), math.ceil(y1))}
    ax0, ax1, ay0, ay1 = get_area(area_id).tile_range(z)
    return {(x, y) for x, y in out if ax0 <= x <= ax1 and ay0 <= y <= ay1}


def parents(tiles, dz: int):
    return {(x >> dz, y >> dz) for x, y in tiles}


def block_level(area_id: str) -> dict[tuple[int, int], int]:
    """Finest picture zoom needed in every zoom-16 block of the box (15 = open sea)."""
    a = get_area(area_id)
    x0, x1, y0, y1 = a.tile_range(BLOCK)
    lev = {(x, y): 17 for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)}
    if area_id == 'fanoe':
        cover = sea_cover(a)
        for k in lev:
            land, flat = cover[k]
            lev[k] = 17 if land > 0.002 else 16 if flat > 0.02 else 15
    for z in (18, 19):
        for k in parents(zone_tiles(area_id, z), z - BLOCK):
            if lev[k] > 16:
                lev[k] = z
    return lev


def sea_cover(a) -> dict:
    """Share of land and of tidal flat per zoom-16 block, from the 2 m terrain (sea = exactly 0) and the intertidal model."""
    path = a.cache('ortho') / 'cover.json'
    if path.exists():
        return {tuple(map(int, k.split('_'))): v for k, v in json.loads(path.read_text()).items()}
    x0, x1, y0, y1 = a.tile_range(BLOCK)
    land = warp(a.cache() / 'dtm_2m.tif', x0, y0, x1 + 1 - x0, y1 + 1 - y0, BLOCK, 64, 'nearest')
    flat = warp(a.cache() / 'seabed_intertidal_dvr90.tif', x0, y0, x1 + 1 - x0, y1 + 1 - y0, BLOCK, 64, 'nearest')
    land = np.where(land < -100, 0, land) != 0
    flat = np.isfinite(flat) & (flat > -0.8)
    out = {}
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            s = np.s_[(y - y0) * 64:(y - y0 + 1) * 64, (x - x0) * 64:(x - x0 + 1) * 64]
            out[x, y] = (round(float(land[s].mean()), 4), round(float(flat[s].mean()), 4))
    path.write_text(json.dumps({f'{x}_{y}': v for (x, y), v in out.items()}))
    return out


def warp(path, x, y, w, h, z, px, how='bilinear', band=1):
    """Reads a raster on the web-mercator pixel grid: tiles x … x+w, y … y+h of zoom z with px pixels per tile."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import Affine
    from rasterio.vrt import WarpedVRT
    s = 2 * MERC / 2**z
    r = s / px
    tf = Affine(r, 0, -MERC + x * s, 0, -r, MERC - y * s)
    with rasterio.open(path) as d:
        nod = d.nodata
        kw = dict(crs='EPSG:3857', transform=tf, width=round(w * px), height=round(h * px), resampling=getattr(Resampling, how))
        if nod is None and d.dtypes[0].startswith('float'):
            kw['nodata'] = np.nan
        with WarpedVRT(d, **kw) as v:
            out = v.read(band)
    if out.dtype.kind == 'f' and nod is not None and not np.isnan(nod):
        out[out == nod] = np.nan
    return out


# --- fetch ----------------------------------------------------------------------------------------------------------

def src_dir(a, name) -> Path:
    return a.cache('ortho', name)


def tile_job(area_id, z, x, y, dest):
    if area_id == 'fanoe':
        return dict(url=f'{DKORTO}/{z}/{y}/{x}.jpg', dest=dest, params={'apikey': datafordeler_key()}, ok404=True)
    return dict(url=f'{DOP}/{z - 5:02d}/{x}/{y}.jpeg', dest=dest, ok404=True)


def fetch_block(area_id, bx, by, z, pool):
    """All 256 px source tiles of zoom z in a zoom-16 block → one zip (stored)."""
    a = get_area(area_id)
    dest = src_dir(a, f'z{z}') / f'{bx}_{by}.zip'
    if dest.exists():
        return 0
    tmp = a.cache('ortho', 'tmp', f'{z}_{bx}_{by}')
    k = z - BLOCK
    tiles = [(x, y) for y in range(by << k, (by + 1) << k) for x in range(bx << k, (bx + 1) << k)]
    got = list(pool.map(lambda t: fetch(**tile_job(area_id, z, *t, tmp / f'{t[0]}_{t[1]}.jpg')), tiles))
    part = dest.with_suffix('.part')
    with zipfile.ZipFile(part, 'w', zipfile.ZIP_STORED) as f:
        for t, p in zip(tiles, got):
            if p:
                f.write(p, f'{t[0]}_{t[1]}.jpg')
    part.rename(dest)
    for t in tmp.iterdir():
        t.unlink()
    tmp.rmdir()
    return len(tiles)


def merc_bbox(x, y, z, w=1, h=1):
    s = 2 * MERC / 2**z
    return -MERC + x * s, MERC - (y + h) * s, -MERC + (x + w) * s, MERC - y * s


def fetch_idop(a, bx, by, px):
    dest = src_dir(a, f'idop{px}') / f'{bx}_{by}.jpg'
    if dest.exists():
        return 0
    bb = ','.join(f'{v:.4f}' for v in merc_bbox(bx, by, BLOCK))
    fetch(IDOP, dest, params=dict(SERVICE='WMS', REQUEST='GetMap', VERSION='1.3.0', LAYERS='nw_idop_rgb', STYLES='', CRS='EPSG:3857',
                                  BBOX=bb, WIDTH=px, HEIGHT=px, FORMAT='image/jpeg'))
    return 1


def step_fetch(area_id):
    a = get_area(area_id)
    lev = block_level(area_id)
    jobs = []  # source zoom = picture zoom + 1 (256 px tiles); always the zoom-17 level too, it covers the margins
    for (x, y), l in lev.items():
        jobs.append((l + 1, x, y))
        if l > 17:
            jobs.append((18, x, y))
    # the neighbours of a detail block feed its margin
    for z in (18, 19):
        ring = {(x + i, y + j) for (x, y), l in lev.items() if l >= z for i in (-1, 0, 1) for j in (-1, 0, 1)}
        jobs += [(z + 1, x, y) for x, y in ring if lev.get((x, y), 0) >= 16]
    jobs = sorted(set(jobs))
    log(area_id, 'source blocks', {z: sum(j[0] == z for j in jobs) for z in sorted({j[0] for j in jobs})})
    n, t0, done, lock = 0, time.time(), 0, threading.Lock()
    with ThreadPoolExecutor(16) as pool, ThreadPoolExecutor(4) as blocks:
        def run(j):
            nonlocal n, done
            k = fetch_block(area_id, j[1], j[2], j[0], pool)
            with lock:
                n, done = n + k, done + 1
                if done % 100 == 0:
                    log(area_id, f'{done}/{len(jobs)} blocks, {n} tiles, {n / (time.time() - t0):.0f}/s')
        list(blocks.map(run, jobs))
    if area_id == 'luebbecke':
        y_seam = lonlat_tile(8.6, SEAM_LAT, BLOCK)[1]
        want = [(x, y, 1024) for x, y in lev if y <= y_seam + 1.2]
        want += [(x, y, 2048) for (x, y), l in lev.items() if l >= 18]
        log('iDOP20 blocks', len(want))
        with ThreadPoolExecutor(6) as ex:
            list(ex.map(lambda j: fetch_idop(a, *j), want))
    log(area_id, 'fetch done')


SEAM_LAT = 52.3134


# --- source pictures ------------------------------------------------------------------------------------------------

#: flight sources: name → (folder prefix, sun fallback azimuth / elevation in degrees)
SOURCES = {'fanoe': ('dk',), 'luebbecke': ('dop', 'idop')}


@lru_cache(maxsize=48)
def _decode(path: str, z: int, bx: int, by: int):
    """One zoom-16 block of source tiles (or one WMS picture) → uint8 RGB, None if there is no file."""
    p = Path(path)
    if not p.exists():
        return None
    if p.suffix == '.jpg':
        return np.asarray(Image.open(p).convert('RGB'))
    k = z - BLOCK
    out = np.full((256 << k, 256 << k, 3), 255, np.uint8)
    with zipfile.ZipFile(p) as f:
        for name in f.namelist():
            tx, ty = map(int, name[:-4].split('_'))
            c, r = tx - (bx << k), ty - (by << k)
            out[r * 256:(r + 1) * 256, c * 256:(c + 1) * 256] = np.asarray(Image.open(io.BytesIO(f.read(name))).convert('RGB'))
    return out


def block_picture(a, src: str, bx: int, by: int, lvl: int):
    """The best source picture of one block at the pixel grid of zoom lvl (512 px tiles), or None."""
    size = 512 << (lvl - BLOCK)
    if src == 'idop':
        for px in ((2048, 1024) if lvl > 17 else (1024, 2048)):
            im = _decode(str(src_dir(a, f'idop{px}') / f'{bx}_{by}.jpg'), 0, bx, by)
            if im is not None:
                break
    else:
        im = None
        for z in (lvl + 1, *range(lvl, 15, -1), lvl + 2):
            im = _decode(str(src_dir(a, f'z{z}') / f'{bx}_{by}.zip'), z, bx, by) if z <= 20 else None
            if im is not None:
                break
    if im is None or im.shape[0] == size:
        return im
    return cv2.resize(im, (size, size), interpolation=cv2.INTER_AREA if im.shape[0] > size else cv2.INTER_CUBIC)


def picture(a, src, bx, by, lvl, m):
    """Block + margin of m pixels. Missing neighbours are mirrored. → uint8 RGB"""
    s = 512 << (lvl - BLOCK)
    mid = block_picture(a, src, bx, by, lvl)
    if mid is None:
        return None
    out = np.empty((s + 2 * m, s + 2 * m, 3), np.uint8)
    span = {-1: (np.s_[0:m], np.s_[s - m:s], np.s_[m - 1::-1]), 0: (np.s_[m:m + s],) + (np.s_[0:s],) * 2,
            1: (np.s_[m + s:], np.s_[0:m], np.s_[s - 1:s - m - 1:-1])}
    for j in (-1, 0, 1):
        for i in (-1, 0, 1):
            im = mid if not (i or j) else block_picture(a, src, bx + i, by + j, lvl)
            (dy, sy, fy), (dx, sx, fx) = span[j], span[i]
            out[dy, dx] = mid[fy][:, fx] if im is None else im[sy, sx]
    return out


# --- from pixel values to albedo ------------------------------------------------------------------------------------

#: tone curve (256 × 3) and colour matrix per source, fitted to Sentinel-2 surface reflectance of the same days on homogeneous
#: 10 m cells (median error 4 – 6 %)
TONE = dict(np.load(Path(__file__).resolve().parents[1] / 'lp/ortho_tone.npz'))    # read now: forked workers must not share the open file
#: direction to the sun during the flight: azimuth, elevation (fitted to the shadows of buildings)
SUN = {'dk': (174.0, 40.5), 'dop': (168.0, 31.0), 'idop': (198.0, 29.5)}
#: light in the shade relative to full sun, per channel (medians of roads in deep shade ÷ lit roads)
SHADE = {'dk': (0.22, 0.27, 0.34), 'dop': (0.24, 0.29, 0.37), 'idop': (0.24, 0.29, 0.37)}


def albedo(rgb, src):
    lut, m = TONE[f'{src}_L'], TONE[f'{src}_M']
    lin = np.stack([lut[:, c][rgb[..., c]] for c in range(3)], -1).astype(np.float32)
    out = np.maximum(lin @ m.astype(np.float32), 0.004)
    if src == 'dk':     # the film of the bright end leans to magenta: dry sand is yellowish
        t = smooth(out[..., 1:2], 0.09, 0.20)
        out *= 1 + t * np.array([0.02, 0.05, -0.10], np.float32)
    return out


# --- the ground the picture shows: heights, buildings, water, woods -------------------------------------------------

def merc_scale(by: int, lvl: int) -> float:
    """Metres on the ground per pixel at zoom lvl (512 px tiles)."""
    lat = float(tile_lonlat(0, by + 0.5, BLOCK)[1])
    return 2 * MERC / 2**lvl / 512 * math.cos(math.radians(lat))


class Ground:
    """Everything but the photo, on the pixel grid of one block with a margin (at zoom 17: 0.35 m)."""

    def __init__(self, a, bx, by, m):
        self.a, self.bx, self.by, self.m = a, bx, by, m
        self.n = n = 1024 + 2 * m
        f = m / 1024
        self.px = merc_scale(by, 17)
        s = 2 * MERC / 2**BLOCK
        self.tf = Affine(s / 1024, 0, -MERC + (bx - f) * s, 0, -s / 1024, MERC - (by - f) * s)
        self.dem = np.nan_to_num(warp(a.cache() / 'dem_1m.tif', bx - f, by - f, 1 + 2 * f, 1 + 2 * f, BLOCK, 1024)).astype(np.float32)
        self.nd = np.maximum(np.nan_to_num(warp(a.cache() / 'ndsm.tif', bx - f, by - f, 1 + 2 * f, 1 + 2 * f, BLOCK, 1024)), 0).astype(np.float32)
        x0, y1, x1, y0 = -MERC + (bx - f) * s, MERC - (by - f) * s, -MERC + (bx + 1 + f) * s, MERC - (by + 1 + f) * s
        t = Transformer.from_crs(3857, a.epsg, always_xy=True)
        ex, ny = t.transform([x0, x0, x1, x1], [y0, y1, y0, y1])
        self.bbox = (min(ex), min(ny), max(ex), max(ny))
        if a.id == 'luebbecke':
            use = self.read('Nutzung', columns=['nutzart', 'bez'])
            is_ = lambda *k: use[use.nutzart.isin(k)]
            self.building = self.burn(self.read('GebauedeBauwerk', columns=['rellage'], where="rellage IS NULL OR rellage NOT LIKE 'Unter%'"))
            self.water = self.burn(is_('Stehendes Gewässer', 'Hafenbecken')) | self.burn(use[(use.nutzart == 'Fließgewässer') & (use.bez == 'Kanal')])
            self.wood = self.burn(is_('Wald', 'Gehölz', 'Moor'))
            self.road = self.burn(use[(use.nutzart.isin(['Straßenverkehr', 'Weg', 'Platz'])) & ~use.bez.fillna('').str.startswith('Begleit')])
            lc = warp(a.cache() / 'landcover_1m.tif', bx - f, by - f, 1 + 2 * f, 1 + 2 * f, BLOCK, 1024, 'nearest')
            self.road |= lc == 2
        else:
            self.building = self.burn(self.read('Bygning', columns=[]))
            self.water = self.burn(self.read('Soe', columns=[]))
            self.wood = self.burn(self.read('Skov', columns=[])) | self.burn(self.read('KratBevoksning', columns=[]))
            roads = self.read('Vejmidte', columns=['vejmidtetype', 'vejkategori'])
            wide = {'Stor vej': 4.0, 'Mellem vej': 3.4, 'Lille vej': 2.7, 'Anden vej': 1.6, 'Adgangsvej': 2.2, 'Hovedsti': 1.2}
            roads['geometry'] = roads.geometry.buffer(roads.vejkategori.map(wide).fillna(0.8))
            self.road = self.burn(roads)
            # the sea is exactly 0 in the terrain model
            sea = warp(a.cache() / 'dtm_2m.tif', bx - f, by - f, 1 + 2 * f, 1 + 2 * f, BLOCK, 1024, 'nearest')
            self.sea = ~(np.nan_to_num(sea) != 0)
            self.water |= self.sea
        if a.id == 'luebbecke':
            self.sea = np.zeros_like(self.water)
        self.surface = self.dem + self.nd

    def read(self, layer, **kw):
        path = self.a.cache() / ('alkis.gpkg' if self.a.id == 'luebbecke' else 'geodanmark.gpkg')
        return pyogrio.read_dataframe(path, layer=layer, bbox=self.bbox, **kw)

    def burn(self, g, value=1):
        """Polygons (area CRS) → mask on the grid."""
        if not len(g):
            return np.zeros((self.n, self.n), bool)
        g = shapely.force_2d(g.geometry.values)
        t = Transformer.from_crs(self.a.epsg, 3857, always_xy=True)
        q = shapely.transform(np.asarray(g), lambda p: np.column_stack(t.transform(p[:, 0], p[:, 1])))
        q = [k for k in q if k is not None and not k.is_empty]
        return rasterize([(k, value) for k in q], (self.n, self.n), transform=self.tf, fill=0).astype(bool) if q else np.zeros((self.n, self.n), bool)


def shadow_depth(surface, px, az, el):
    """How many metres every point lies below the edge of the shadow (0 = the sun shines on it).

    The surface is turned until the sun stands above the first row; then one sweep carries the shadow line along.
    """
    n = surface.shape[0]
    size = int(n * 1.4143) + 4
    mat = cv2.getRotationMatrix2D(((n - 1) / 2, (n - 1) / 2), az, 1.0)      # sun azimuth → up
    mat[:, 2] += (size - n) / 2
    low = float(surface.min())
    rot = cv2.warpAffine(surface, mat, (size, size), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=low)
    rise = math.tan(math.radians(el)) * px
    line = np.full(size, low, np.float32)
    out = np.empty_like(rot)
    for j in range(size):
        line -= rise
        np.maximum(line, rot[j], out=line)
        out[j] = line - rot[j]
    return cv2.warpAffine(out, mat, (n, n), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)


def slope_light(z, px, az, el, sigma):
    """Sunlight on the slope relative to level ground (0 = turned away)."""
    s = cv2.GaussianBlur(z, (0, 0), sigma / px) if sigma else z
    gx = cv2.Sobel(s, cv2.CV_32F, 1, 0, ksize=3) / (8 * px)
    gy = cv2.Sobel(s, cv2.CV_32F, 0, 1, ksize=3) / (8 * px)
    a, e = math.radians(az), math.radians(el)
    lx, ly = math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e)          # image axes: y down = south
    return np.maximum((-gx * lx - gy * ly + math.sin(e)) / np.sqrt(1 + gx * gx + gy * gy), 0) / math.sin(e)

# --- light: taking the sun of the flight out ------------------------------------------------------------------------

def blur(x, s):
    return cv2.GaussianBlur(x, (0, 0), s, borderType=cv2.BORDER_REPLICATE) if s > 0.2 else x


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def grow(mask, px):
    """Dilation by px pixels, round."""
    r = max(1, int(round(px)))
    return cv2.dilate(mask.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))) > 0


def guided(guide, x, r, eps):
    """Guided filter: x with the edges of the guide."""
    box = lambda v: cv2.blur(v, (2 * r + 1, 2 * r + 1), borderType=cv2.BORDER_REPLICATE)
    mg, mx = box(guide), box(x)
    a = (box(guide * x) - mg * mx) / (box(guide * guide) - mg * mg + eps)
    return box(a) * guide + box(mx - a * mg)


def mean_of(x, w, s):
    """Weighted mean of x (h, w, c) around every pixel and the weight."""
    k = blur(w, s)
    return np.dstack([blur(x[..., c] * w, s) for c in range(x.shape[2])]) / np.maximum(k, 1e-4)[..., None], k


def relight(g: Ground, alb, src):
    """Gain (h, w, 3) at zoom 17 that turns the photo's albedo-with-shadows into the albedo in full sun."""
    px = g.px
    az, el = SUN[src]
    shade = np.asarray(SHADE[src], np.float32)
    log = np.log(alb)
    lum = (log[..., 0] + 2 * log[..., 1]) / 3
    house = g.building
    deep = shadow_depth(g.dem + np.where(grow(house, 1.0 / px), g.nd, 0), px, az, el)     # shadow of buildings: solid
    crowns = shadow_depth(g.surface, px, az, el)                                          # and of trees: bare, partly transparent
    p = np.maximum(smooth(deep, 0.05, 0.6), 0.75 * smooth(crowns, 0.1, 1.0)).astype(np.float32)
    p[g.water & ~house] = 0
    tree = (g.nd > 2.0) & ~house
    # what lit ground looks like around here
    sure = (~grow(crowns > 0.1, 1.2 / px) & ~tree & ~house).astype(np.float32)
    lit, k = mean_of(log, sure + 1e-5, 7 / px)
    wide, _ = mean_of(log, sure + 1e-5, 30 / px)
    t = smooth(k, 0.02, 0.2)[..., None]
    lit = lit * t + wide * (1 - t)
    # a pixel in a predicted shadow is in it if it is darker than that; the mask takes over the edges of the photo
    drop = (lit[..., 0] + 2 * lit[..., 1]) / 3 - lum
    dark = smooth(drop, 0.12, 0.75)
    near = blur(grow(p > 0.3, 1.2 / px).astype(np.float32), 0.6 / px)
    s = np.clip(guided(lum, np.maximum(p * (0.25 + 0.75 * dark), near * dark * 0.9), max(2, round(1.0 / px)), 0.02), 0, 1)
    s[tree] *= 0.6
    # brightness: physics first, then what is missing to the lit ground around (large patches only)
    gain = -np.log(1 - s[..., None] * (1 - shade))
    out = log + gain
    core = (s > 0.6).astype(np.float32) * ~house
    m, k = mean_of(out, core + 1e-5, 5 / px)
    miss = np.clip(lit - m, -0.7, 0.45) * smooth(k, 0.03, 0.25)[..., None]
    gain += miss * s[..., None] * 0.75
    # slopes: dunes and banks keep only part of their photographed shading
    slope = np.clip(slope_light(g.dem, px, az, el, 1.5), 0.35, 1.6)
    slope = np.where(house | g.water, 1, 1 + (slope - 1) * 0.75).astype(np.float32)
    gain -= np.log(shade + (1 - shade) * slope[..., None]) * (1 - s[..., None])
    return np.exp(gain).astype(np.float32)


def fill_holes(img, hole):
    """Replaces the pixels of the mask by their surroundings (pyramid push – pull)."""
    levels, w = [(img * ~hole[..., None], (~hole).astype(np.float32))], None
    while min(levels[-1][0].shape[:2]) > 4:
        c, w = levels[-1]
        levels.append((cv2.resize(c, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA), cv2.resize(w, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)))
    c, w = levels[-1]
    out = c / np.maximum(w, 1e-3)[..., None]
    for c, w in reversed(levels[:-1]):
        up = cv2.resize(out, (c.shape[1], c.shape[0]), interpolation=cv2.INTER_LINEAR)
        out = c + up * (1 - np.clip(w, 0, 1))[..., None]
    return out


# --- bake -----------------------------------------------------------------------------------------------------------

SRGB = (np.where(np.arange(4097) / 4096 <= 0.0031308, np.arange(4097) / 4096 * 12.92, 1.055 * (np.arange(4097) / 4096) ** (1 / 2.4) - 0.055) * 255)
MARGIN = 96                    # pixels of zoom 17
QUALITY = {'luebbecke': {16: 60, 17: 52, 18: 48, 19: 46}, 'fanoe': {15: 60, 16: 60, 17: 52, 18: 48, 19: 46}}


def encode(alb, seed, q):
    """Linear albedo → sRGB WebP; a little noise instead of bands."""
    v = SRGB[np.clip(alb * 4096, 0, 4096).astype(np.int32)] + np.random.default_rng(seed).uniform(-0.4, 0.4, alb.shape[:2])[..., None]
    out = io.BytesIO()
    Image.fromarray(np.clip(np.round(v), 0, 255).astype(np.uint8)).save(out, 'WEBP', quality=q, method=5, use_sharp_yuv=True)
    return out.getvalue()


def source_of(a, bx, by):
    if a.id == 'fanoe':
        return 'dk'
    lat = float(tile_lonlat(0, by + 1, BLOCK)[1])
    if lat < 52.3134 and (src_dir(a, 'z18') / f'{bx}_{by}.zip').exists():     # leaf-off and a true orthophoto
        return 'dop'
    return 'idop' if any((src_dir(a, f'idop{p}') / f'{bx}_{by}.jpg').exists() for p in (2048, 1024)) else 'dop'


def block(a, bx, by, lvl):
    """One zoom-16 block → {(z, x, y): linear albedo}: zoom 16 with roofs, finer zooms with the ground under them."""
    src = source_of(a, bx, by)
    lvl = max(lvl, 17)
    rgb = picture(a, src, bx, by, 17, MARGIN)
    if rgb is None:
        return {}
    g = Ground(a, bx, by, MARGIN)
    base = albedo(rgb, src)
    void = (rgb.min(-1) >= 254) | (rgb.max(-1) <= 1)
    gain = relight(g, base, src)
    m = MARGIN
    out = {}
    lit = base * gain
    if void.any():
        lit = fill_holes(lit, grow(void, 5)) if not void.all() else np.full_like(lit, 0.02)
    out[16, bx, by] = cv2.resize(lit[m:-m, m:-m], (512, 512), interpolation=cv2.INTER_AREA)
    hole = grow(g.building, 0.9 / g.px)
    f = 1 << (lvl - 17)
    fine = lit if f == 1 else albedo(picture(a, src, bx, by, lvl, m * f), src) * cv2.resize(gain, None, fx=f, fy=f, interpolation=cv2.INTER_LINEAR)
    if hole.any():
        fine = fill_holes(fine, hole if f == 1 else cv2.resize(hole.astype(np.uint8), None, fx=f, fy=f, interpolation=cv2.INTER_NEAREST) > 0)
    fine = fine[m * f:-m * f, m * f:-m * f]
    for z in range(lvl, 16, -1):
        k = z - 16
        for j in range(1 << k):
            for i in range(1 << k):
                out[z, (bx << k) + i, (by << k) + j] = fine[j * 512:(j + 1) * 512, i * 512:(i + 1) * 512]
        fine = cv2.resize(fine, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA) if z > 17 else fine
    return out


def bake_block(job):
    area_id, bx, by, lvl = job
    cv2.setNumThreads(1)
    a = get_area(area_id)
    dest = a.cache('ortho', 'out') / f'{bx}_{by}.zip'
    if dest.exists():
        return 0
    zones = {z: zone_tiles(area_id, z) for z in (18, 19)}
    zones = {z: {(x ^ i, y ^ j) for x, y in t for i in (0, 1) for j in (0, 1)} for z, t in zones.items()}
    with zipfile.ZipFile(dest.with_suffix('.part'), 'w') as f:
        for (z, x, y), alb in block(a, bx, by, min(lvl, 19)).items():
            if z == 16:
                f.writestr('mean.npy', cv2.resize(alb, (256, 256), interpolation=cv2.INTER_AREA).astype(np.float16).tobytes())
            if z <= max(lvl, 16) and (z < 18 or (x, y) in zones[z]):
                f.writestr(f'{z}_{x}_{y}', encode(alb, x * 31 + y, QUALITY[area_id][z]))
    dest.with_suffix('.part').rename(dest)
    return 1


def step_bake(area_id):
    from concurrent.futures import ProcessPoolExecutor
    lev = block_level(area_id)
    jobs = [(area_id, x, y, z) for (x, y), z in sorted(lev.items(), key=lambda k: -k[1])]
    t = time.time()
    with ProcessPoolExecutor(2) as pool:
        for i, _ in enumerate(pool.map(bake_block, jobs, chunksize=4)):
            if i % 100 == 99:
                log(area_id, i + 1, '/', len(jobs), f'{time.time() - t:.0f} s')


def step_pack(area_id):
    """Blocks → archives below 48 MB each, coarser zooms from the block means, ortho.json."""
    from lp.tiles import write_pmtiles
    a = get_area(area_id)
    tiles, means = {}, {}
    for p in sorted(a.cache('ortho', 'out').glob('*.zip')):
        with zipfile.ZipFile(p) as f:
            for n in f.namelist():
                if n == 'mean.npy':
                    means[tuple(map(int, p.stem.split('_')))] = np.frombuffer(f.read(n), np.float16).reshape(256, 256, 3).astype(np.float32)
                else:
                    tiles[tuple(map(int, n.split('_')))] = f.read(n)
    for z in (15, 14, 13):
        up = {}
        for (x, y), v in means.items():
            c = up.setdefault((x >> 1, y >> 1), np.full((512, 512, 3), 0.02, np.float32))
            c[(y & 1) * 256:][:256, (x & 1) * 256:][:, :256] = v
        means = {}
        for (x, y), v in up.items():
            tiles[z, x, y] = encode(v, x + y, 64)
            means[x, y] = cv2.resize(v, (256, 256), interpolation=cv2.INTER_AREA)
    # archives in groups of zooms, split by rows when too big
    files, limit = [], 46e6
    for old in a.out.glob('ortho-*.pmtiles'):
        old.unlink()
    for zooms in ((13, 14, 15, 16), (17,), (18,), (19,)):
        part = sorted((k for k in tiles if k[0] in zooms), key=lambda k: (k[2] >> (k[0] - 13), k[1] >> (k[0] - 13), k))
        while part:
            size, n = 0, 0
            while n < len(part) and size < limit:
                size += len(tiles[part[n]])
                n += 1
            name = f'ortho-{len(files) + 1}.pmtiles'
            write_pmtiles(a.out / name, {k: tiles[k] for k in part[:n]}, a.bbox_lonlat(), {'name': f'{area_id} photo'})
            box = {}
            for z, x, y in part[:n]:
                b = box.setdefault(z, [x, x, y, y])
                box[z] = [min(b[0], x), max(b[1], x), min(b[2], y), max(b[3], y)]
            files.append({'file': name, 'zooms': {str(z): b for z, b in sorted(box.items())}})
            part = part[n:]
    src = SOURCES[area_id]
    (a.out / 'ortho.json').write_text(json.dumps({'files': files, 'sources': src}, indent=1, ensure_ascii=False) + '\n')
    by = {}
    for k, v in tiles.items():
        by[k[0]] = by.get(k[0], 0) + len(v) / 1e6
    log(area_id, len(tiles), 'tiles', {z: round(v, 1) for z, v in sorted(by.items())}, 'MB in', len(files), 'files')


SOURCES = {
    'luebbecke': [{'name': 'DOP10 2024, iDOP20 2025', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2024-03 / 2025-03'}],
    'fanoe': [{'name': 'GeoDanmark spring orthophoto', 'licence': 'CC BY 4.0', 'attribution': 'GeoDanmark / Klimadatastyrelsen', 'date': '2026-04-21'}],
}


# --- command line ---------------------------------------------------------------------------------------------------

PARTS = {'fetch': step_fetch, 'bake': step_bake, 'pack': step_pack}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('area', choices=['luebbecke', 'fanoe', 'all'])
    ap.add_argument('parts', nargs='*', help=f'{", ".join(PARTS)} (default: all)')
    args = ap.parse_args()
    for area_id in ['luebbecke', 'fanoe'] if args.area == 'all' else [args.area]:
        for p in args.parts or PARTS:
            PARTS[p](area_id)


if __name__ == '__main__':
    main()
