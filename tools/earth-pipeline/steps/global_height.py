"""global/height.pmtiles – land and sea floor of the whole Earth (z0–z5) and of the North Sea region (z6–z9).

    python steps/global_height.py [world|region|pack|all]        (steps/global_layers.py runs it too)

World (z0–z5): GEBCO_2026, 15″, area-averaged to the 2^5·256 corner-registered mercator grid, lower zooms by a
[1 2 1] filter. z5 is only stored between ±66.5° and z4 between ±79.2°: beyond, a sample of the parent is already
finer (≤ 3.9 km) than a z5 sample at the equator (4.9 km), so the client falls back to the parent there.

Region (z6–z8: the z6 block 32…34 / 19…21 = 0…16.9° E, 48.9…58.8° N; z9: 0…14.1° E, 49.8…58.4° N): Mapterhorn on land, EMODnet DTM 2024 at sea
(lowered from LAT to mean sea level, see LAT_PORTS), GEBCO_2026 where neither has data.

Tile encoding: Terrarium, H = R·256 + G + B/256 − 32768 metres, 259 × 259 lossless WebP, the grid of lp.tiles
(corner-registered, one border sample). Heights are rounded to steps that follow the local relief (see quantise), so
the lowest bit of B is free: **B & 1 = covered by the sea** (4 mm, ignorable as height). Polders and marshes below
sea level do not have it, nor do lakes – a client must not flood them.
"""
from __future__ import annotations

import io
import json
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from pathlib import Path

import cv2
import numpy as np
import rasterio
from PIL import Image
from rasterio.windows import Window
from scipy import ndimage
from scipy.interpolate import RBFInterpolator

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp.config import CACHE, PUBLIC  # noqa: E402
from lp.fetch import fetch_all  # noqa: E402
from lp.geo import lonlat_tile, tile_lonlat  # noqa: E402
from lp.tiles import HEIGHT_N as N  # noqa: E402
from lp.tiles import write_pmtiles  # noqa: E402

Image.MAX_IMAGE_PIXELS = None
RAW = CACHE / 'global/raw'
WORK = CACHE / 'global/height'
OUT = PUBLIC / 'global'

GEBCO = 'https://data.source.coop/ausantarctic/gebco/GEBCO_2026.tif'
EMODNET = 'https://downloads.emodnet-bathymetry.eu/v12/{}_2024.tif.zip'
WATER = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/MODIS_Water_Mask/default/250m/5/{r}/{c}.png'
BMNG_JAN = 'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/january/world.200401.3x21600x10800.jpg'
MAPTERHORN = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'

Z_WORLD = 5
#: stored tile rows; beyond them (±66.5° at z5, ±79.2° at z4) the parent is already finer than z5 at the equator
ROWS = {5: (8, 23), 4: (2, 13)}
Z6 = (32, 34, 19, 21)  # x0, x1, y0, y1 (inclusive) of the regional block
Z_REGION = 9
Z9 = (256, 275, 153, 173)  # the finest zoom only where the two hero areas are approached: 0…14° E, 50…58° N

#: lowest astronomical tide below mean sea level (m), from national tide tables and charts, rounded: lon, lat, m.
#: Interpolated to lower the LAT-referenced EMODnet grid; ± 0.2 m near the ports, less certain far offshore.
LAT_PORTS = np.array([
    (1.32, 51.11, 3.75), (1.38, 51.40, 2.7), (0.75, 51.45, 3.05), (0.3, 50.75, 3.9), (1.6, 50.75, 4.6), (1.29, 51.95, 2.15),
    (1.75, 52.47, 1.55), (1.30, 52.93, 2.9), (0.35, 53.2, 3.9), (-0.19, 53.63, 4.15), (-0.61, 54.49, 3.3), (-1.44, 55.0, 2.95),
    (-2.08, 57.14, 2.55), (-1.14, 60.15, 1.2), (2.92, 51.23, 2.45), (3.60, 51.44, 2.5), (4.12, 51.98, 1.05), (4.55, 52.46, 1.0),
    (4.75, 52.96, 1.0), (5.20, 53.45, 1.35), (5.41, 53.18, 1.35), (6.75, 53.56, 1.55), (7.19, 53.34, 2.0), (7.16, 53.70, 1.6),
    (7.93, 53.80, 1.9), (8.15, 53.51, 2.3), (8.72, 53.87, 2.0), (7.89, 54.18, 1.6), (8.86, 54.12, 2.1), (9.02, 54.47, 2.2),
    (8.30, 54.76, 1.35), (8.44, 55.02, 1.2), (8.43, 55.46, 1.15), (8.05, 55.55, 1.0), (8.11, 56.0, 0.6), (8.20, 56.7, 0.35),
    (8.60, 57.1, 0.3), (9.96, 57.6, 0.3), (10.6, 57.7, 0.25), (3.2, 53.2, 0.95), (3.0, 52.4, 1.0), (4.7, 54.85, 0.75), (2.0, 55.0, 1.3),
    (3.2, 56.5, 0.65), (1.0, 58.0, 0.9), (5.7, 59.0, 0.45), (7.5, 58.0, 0.25), (11.5, 57.0, 0.25), (10.2, 54.5, 0.1), (12.5, 55.0, 0.1),
    (14.0, 55.0, 0.0), (17.0, 55.0, 0.0), (17.0, 58.0, 0.0), (11.0, 59.0, 0.25),
])


# ---------------------------------------------------------------- grids

def merc_lat(y):
    """Fraction of the mercator square from the north edge → latitude (degrees), also beyond the edge."""
    return np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * np.asarray(y, float)))))


def smooth_half(a):
    """[1 2 1]/4 in both directions, then every second sample: one zoom coarser on the same registration.
    `a` starts one *coarse* sample (= 2 fine samples) plus one filter sample before the tile corner."""
    k = np.array([1, 2, 1], np.float32) / 4
    f = cv2.sepFilter2D(a, cv2.CV_32F, k, k, borderType=cv2.BORDER_REPLICATE)
    return f


def quantise(h, z):
    """Rounds heights to power-of-two steps that follow the local relief (range over 5 × 5 samples): far below what
    a hillshade of these samples can show, for less than half of the bytes. Fine near sea level."""
    a, box = np.abs(h), np.ones((5, 5), np.uint8)
    relief = cv2.GaussianBlur(cv2.dilate(h, box) - cv2.erode(h, box), (0, 0), 2)
    world = z <= Z_WORLD
    k = np.where(h < -200, 1 / 4, 1 / 6) if world else 1 / 3
    step = np.exp2(np.clip(np.round(np.log2(np.maximum(relief * k, 1e-3))), -2, 7 if world else 4))
    if world:
        step = np.select([a < 16, a < 64], [1, np.clip(step, 1, 2)], np.maximum(step, 1))
    else:
        step = np.select([a < 4, a < 16], [0.25, np.clip(step, 0.25, 0.5)], np.maximum(step, 1))
    return (np.round(h / step) * step).astype(np.float32)


def encode_terrarium(h, sea):
    v = np.round((h.astype(np.float64) + 32768) * 256).astype(np.int64) | sea
    if v.min() < 0 or v.max() >= 1 << 24:
        raise ValueError('height out of range')
    out = io.BytesIO()
    rgb = np.dstack([v >> 16, (v >> 8) & 255, v & 255]).astype(np.uint8)
    Image.fromarray(rgb).save(out, 'WEBP', lossless=True, quality=100, method=6, exact=True)
    return out.getvalue()


def decode_terrarium(data):
    a = np.asarray(Image.open(io.BytesIO(data)).convert('RGB')).astype(np.float32)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


# ---------------------------------------------------------------- water masks

def water_mosaic():
    """MODIS water mask (sea, lakes, rivers) in plate carrée, bool 10240 × 20480. The mask counts parts of the
    Antarctic ice shelves as water; Blue Marble, which paints open sea dark, corrects it there."""
    path = RAW / 'water-20480.npy'
    if not path.exists():
        rows, cols = 20, 40
        jobs = [dict(url=WATER.format(r=r, c=c), dest=RAW / f'water/5-{r}-{c}.png', ok404=True) for r in range(rows) for c in range(cols)]
        out = np.zeros((rows * 512, cols * 512), bool)
        for k, f in enumerate(fetch_all(jobs, 8)):
            r, c = divmod(k, cols)
            if f:
                out[r * 512:r * 512 + 512, c * 512:c * 512 + 512] = np.asarray(Image.open(f).convert('RGBA'))[..., 3] > 127
        img = Image.open(fetch_all([(BMNG_JAN, RAW / 'bmng-200401.jpg')])[0])
        top = 8533  # row of 60° S
        south = img.crop((0, round(top / out.shape[0] * img.height), *img.size)).convert('L').resize((out.shape[1], out.shape[0] - top), Image.BILINEAR)
        out[top:] &= cv2.blur(np.asarray(south), (5, 5)) < 90
        np.save(path, out)
    return np.load(path)


def ocean_mosaic():
    """Fraction of each 2.1′ cell that is ocean – water connected to the open sea –, float32 5120 × 10240."""
    path = RAW / 'ocean-10240.npy'
    if not path.exists():
        w = water_mosaic()
        frac = w.reshape(5120, 2, 10240, 2).mean((1, 3), dtype=np.float32)
        lab, _ = ndimage.label(frac >= 0.5, np.ones((3, 3)))
        seed = lab[2560, 1000]  # equatorial Pacific
        west, east = lab[:, 0], lab[:, -1]
        same = {seed} | set(np.unique(east[(west == seed) & (east > 0)])) | set(np.unique(west[(east == seed) & (west > 0)]))
        ocean = np.isin(lab, list(same))
        ocean = ndimage.binary_dilation(ocean, np.ones((3, 3)))  # the partly covered cells of the shore
        np.save(path, np.where(ocean, frac, 0).astype(np.float32))
    return np.load(path)


# ---------------------------------------------------------------- world

def gebco(level=None):
    env = rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_MULTIRANGE='YES', GDAL_HTTP_MAX_RETRY=6,
                       GDAL_HTTP_RETRY_DELAY=2, GDAL_HTTP_USERAGENT='living-planet-earth-pipeline/1.0')
    env.__enter__()
    return rasterio.open('/vsicurl/' + GEBCO, **({} if level is None else {'overview_level': level}))


def gebco_minute():
    """The 1′ overview (area averages) of the whole Earth, cached."""
    path = WORK / 'gebco-1min.npy'
    if not path.exists():
        WORK.mkdir(parents=True, exist_ok=True)
        with gebco(1) as d:
            out = np.empty(d.shape, np.int16)
            for r in range(0, d.height, 1536):
                h = min(1536, d.height - r)
                out[r:r + h] = d.read(1, window=Window(0, r, d.width, h))
                print(f'  GEBCO 1′ row {r + h}/{d.height}', flush=True)
        np.save(path, out)
    return np.load(path)


def world_grid(src):
    """A global plate carrée raster → area averages at the z5 samples, corner-registered, float32:
    (2^5·256 + 1 rows, 2^5·256 columns, periodic)."""
    src = src.astype(np.float32)
    rows, cols = src.shape
    pad = 8
    src = np.concatenate([src[:, -pad:], src, src[:, :pad]], 1)
    n = N << Z_WORLD
    ss = 4  # sub-samples per sample distance and axis: area average over one sample cell
    o = (np.arange(ss) + 0.5) / ss - 0.5
    acc = np.zeros((n + 1, n), np.float32)
    for oy in o:
        lat = merc_lat((np.arange(n + 1) + oy) / n)
        my = np.clip((90 - lat) / 180 * rows - 0.5, 0, rows - 1).astype(np.float32)
        for ox in o:
            mx = ((np.arange(n) + ox) / n * cols - 0.5 + pad).astype(np.float32)
            acc += cv2.remap(src, np.broadcast_to(mx, acc.shape).copy(), np.broadcast_to(my[:, None], acc.shape).copy(), cv2.INTER_LINEAR)
    return acc / ss**2


def cut(grid, x, y, z, periodic):
    """259² tile out of a zoom-wide grid. periodic: world grid (no margin); else `grid` carries a margin of 1."""
    if periodic:
        n = N << z
        c = np.arange(x * N - 1, (x + 1) * N + 2) % n
        r = np.clip(np.arange(y * N - 1, (y + 1) * N + 2), 0, n)
        return grid[np.ix_(r, c)]
    return grid[y * N:(y + 1) * N + 3, x * N:(x + 1) * N + 3]


def _encode(job):
    key, h, sea = job
    return key, encode_terrarium(h, sea)


def world_tiles():
    path = WORK / 'world-z5.npy'
    if not path.exists():
        np.save(path, world_grid(gebco_minute()))
    g, sea = np.load(path), world_grid(ocean_mosaic())
    tiles = {}
    with ProcessPoolExecutor(6) as ex:
        for z in range(Z_WORLD, -1, -1):
            q, m = quantise(g, z), (sea >= 0.5) & (g < 8)
            n = 1 << z
            ys = range(ROWS[z][0], ROWS[z][1] + 1) if z in ROWS else range(n)
            before = sum(map(len, tiles.values()))
            tiles.update(ex.map(_encode, (((z, x, y), cut(q, x, y, z, True), cut(m, x, y, z, True)) for y in ys for x in range(n)), chunksize=4))
            print(f'  z{z}: {n * len(ys)} tiles, {(sum(map(len, tiles.values())) - before) / 1e6:.2f} MB', flush=True)
            # next zoom: periodic in x, clamped at the mercator edge in y
            g, sea = (smooth_half(np.concatenate([a[:, -2:], a, a[:, :2]], 1))[::2, 2:-2:2] for a in (g, sea))
    return tiles


# ---------------------------------------------------------------- region

def region_window(margin):
    """z9 sample indices (global) of the block with a margin: x0, x1, y0, y1 (inclusive)."""
    s = Z_REGION - 6
    return ((Z6[0] << s) * N - margin, ((Z6[1] + 1) << s) * N + margin, (Z6[2] << s) * N - margin, ((Z6[3] + 1) << s) * N + margin)


def mapterhorn_mosaic():
    """Mapterhorn z9 (512 px tiles, one tile of margin around the block) → heights, exactly 0 or missing = sea."""
    s = Z_REGION - 6
    tx = range((Z6[0] << s) - 1, ((Z6[1] + 1) << s) + 1)
    ty = range((Z6[2] << s) - 1, ((Z6[3] + 1) << s) + 1)
    jobs = [dict(url=MAPTERHORN.format(z=Z_REGION, x=x, y=y), dest=RAW / f'mapterhorn/{Z_REGION}-{x}-{y}.webp', ok404=True) for y in ty for x in tx]
    files = fetch_all(jobs, 8)
    out = np.zeros((len(ty) * 512, len(tx) * 512), np.float32)
    for k, f in enumerate(files):
        if f is None:
            continue
        r, c = divmod(k, len(tx))
        a = decode_terrarium(Path(f).read_bytes())
        if a.shape != (512, 512):
            raise ValueError(f'{f.name}: {a.shape}')
        out[r * 512:r * 512 + 512, c * 512:c * 512 + 512] = a
    return out, tx[0], ty[0]


def emodnet_sample(lon, lat):
    """Bilinear EMODnet heights (above LAT; NaN on land / outside) at lon[cols], lat[rows]."""
    out = np.full((lat.size, lon.size), np.nan, np.float32)
    files = fetch_all([dict(url=EMODNET.format(t), dest=RAW / f'emodnet/{t}.tif.zip', timeout=600) for t in ('D4', 'D5', 'D6', 'E4', 'E5')], 3)
    for f in files:
        with zipfile.ZipFile(f) as z:
            name = next(n for n in z.namelist() if n.lower().endswith('.tif') and '/' not in n and '..' not in n)
        with rasterio.open(f'/vsizip/{f}/{name}') as d:
            res = d.res[0]
            c = (lon - d.bounds.left) / res - 0.5
            r = (d.bounds.top - lat) / res - 0.5
            ci, ri = np.where((c > 0) & (c < d.width - 1))[0], np.where((r > 0) & (r < d.height - 1))[0]
            if not ci.size or not ri.size:
                continue
            c0, r0 = int(c[ci[0]]), int(r[ri[0]])
            w = Window(c0, r0, min(int(c[ci[-1]]) + 2, d.width) - c0, min(int(r[ri[-1]]) + 2, d.height) - r0)
            a = d.read(1, window=w).astype(np.float32)
            if d.nodata is not None and np.isfinite(d.nodata):
                a[a == np.float32(d.nodata)] = np.nan
            a[np.abs(a) > 9000] = np.nan
            v = remap_nan(a, c[ci] - c0, r[ri] - r0)
            blk = out[np.ix_(ri, ci)]
            out[np.ix_(ri, ci)] = np.where(np.isnan(blk), v, blk)
    return out


def remap_nan(a, c, r):
    """Bilinear with normalised weights over the finite cells (≥ half of the weight, else NaN)."""
    mx, my = np.meshgrid(c.astype(np.float32), r.astype(np.float32))
    ok = np.isfinite(a).astype(np.float32)
    v = cv2.remap(np.nan_to_num(a), mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    w = cv2.remap(ok, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return np.where(w >= 0.5, v / np.maximum(w, 1e-6), np.nan)


def gebco_sample(lon, lat):
    with gebco() as d:
        res = 360 / d.width
        c, r = (lon + 180) / res - 0.5, (90 - lat) / res - 0.5
        c0, r0 = int(c.min()) - 1, int(r.min()) - 1
        a = d.read(1, window=Window(c0, r0, int(c.max()) + 3 - c0, int(r.max()) + 3 - r0)).astype(np.float32)
    mx, my = np.meshgrid((c - c0).astype(np.float32), (r - r0).astype(np.float32))
    return cv2.remap(a, mx, my, cv2.INTER_LINEAR)


def region_grid():
    """The merged region at z9 sample distance with a margin of 16 samples, float32: heights, sea fraction."""
    path = WORK / 'region-z9.npy'
    if path.exists():
        return np.load(path)
    land, tx0, ty0 = mapterhorn_mosaic()
    h, w = land.shape
    n = 512 << Z_REGION
    lon = (tx0 * 512 + np.arange(w) + 0.5) / n * 360 - 180
    lat = merc_lat((ty0 * 512 + np.arange(h) + 0.5) / n)
    print('  EMODnet …', flush=True)
    sea = emodnet_sample(lon, lat)
    # LAT → mean sea level: interpolated on a coarse grid, it varies over tens of kilometres
    glon, glat = np.linspace(lon[0], lon[-1], 90), np.linspace(lat[0], lat[-1], 90)
    scale = np.array([0.58, 1.0])  # degrees of longitude are shorter here
    gx, gy = np.meshgrid(glon, glat)
    off = RBFInterpolator(LAT_PORTS[:, :2] * scale, LAT_PORTS[:, 2], kernel='linear', neighbors=12)(np.c_[gx.ravel(), gy.ravel()] * scale).reshape(90, 90)
    my = np.interp(-lat, -glat, np.arange(90)).astype(np.float32)
    mx = np.interp(lon, glon, np.arange(90)).astype(np.float32)
    sea -= np.maximum(cv2.remap(off.astype(np.float32), *np.meshgrid(mx, my), cv2.INTER_LINEAR), 0)
    print('  GEBCO …', flush=True)
    base = gebco_sample(lon, lat)
    # Mapterhorn writes exactly 0 for the sea, but some national models carry a flat water surface or old soundings
    # there: EMODnet wins below + 1 m unless both agree within 1.5 m (tidal flats scanned at low water: LiDAR is better)
    known = np.isfinite(sea)
    use_sea = known & ((land == 0) | ((land < 1) & (np.abs(np.nan_to_num(sea) - land) > 1.5)))
    merged = np.where(use_sea, sea, np.where((land == 0) & ~known, np.minimum(base, 0), land))
    # corner-registered z9 samples: average of the surrounding 4 × 4 pixels, weights 1 3 3 1
    k = np.array([1, 3, 3, 1], np.float32) / 8
    f = cv2.sepFilter2D(merged, cv2.CV_32F, k, k, anchor=(2, 2), borderType=cv2.BORDER_REPLICATE)
    x0, x1, y0, y1 = region_window(16)
    at_sea = (use_sea | ((land == 0) & ~known & (base < 1))).astype(np.float32)
    f = np.stack([f, cv2.sepFilter2D(at_sea, cv2.CV_32F, k, k, anchor=(2, 2), borderType=cv2.BORDER_REPLICATE)])
    g = f[:, y0 * 2 - ty0 * 512:y1 * 2 - ty0 * 512 + 1:2, x0 * 2 - tx0 * 512:x1 * 2 - tx0 * 512 + 1:2]
    assert g.shape[1:] == (y1 - y0 + 1, x1 - x0 + 1), g.shape
    np.save(path, g)
    return g


def region_tiles():
    (g, sea), margin, tiles = region_grid(), 16, {}
    with ProcessPoolExecutor(6) as ex:
        for z in range(Z_REGION, 5, -1):
            core = np.s_[margin - 1:g.shape[0] - margin + 1, margin - 1:g.shape[1] - margin + 1]
            q, m = quantise(g, z)[core], (sea >= 0.5)[core]
            s = z - 6
            nx, ny = (Z6[1] - Z6[0] + 1) << s, (Z6[3] - Z6[2] + 1) << s
            assert q.shape == (ny * N + 3, nx * N + 3), (z, q.shape)
            before = sum(map(len, tiles.values()))
            keys = [(x, y) for y in range((Z6[2] << s), (Z6[2] << s) + ny) for x in range((Z6[0] << s), (Z6[0] << s) + nx)
                    if z < Z_REGION or (Z9[0] <= x <= Z9[1] and Z9[2] <= y <= Z9[3])]
            jobs = (((z, x, y), *(cut(a, x - (Z6[0] << s), y - (Z6[2] << s), z, False) for a in (q, m))) for x, y in keys)
            tiles.update(ex.map(_encode, jobs, chunksize=4))
            print(f'  z{z}: {len(keys)} tiles, {(sum(map(len, tiles.values())) - before) / 1e6:.2f} MB', flush=True)
            g, sea = smooth_half(g)[::2, ::2], smooth_half(sea)[::2, ::2]
            margin //= 2
    return tiles


# ---------------------------------------------------------------- archive

SOURCES = [
    {'name': 'GEBCO_2026 Grid (15″)', 'licence': 'public domain',
     'attribution': 'GEBCO Compilation Group (2026) GEBCO 2026 Grid (doi:10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa). Not for navigation', 'date': '2026-04'},
    {'name': 'EMODnet Digital Bathymetry (DTM 2024)', 'licence': 'CC BY 4.0',
     'attribution': 'EMODnet Bathymetry Consortium (2024), doi:10.12770/cf51df64-56f9-4a99-b1aa-36b8d7b743a1; LAT shifted to mean sea level here', 'date': '2024'},
    {'name': 'MODIS water mask (NASA GIBS), sea flag', 'licence': 'public domain', 'attribution': 'NASA EOSDIS GIBS', 'date': '2000–2015'},
    {'name': 'Mapterhorn (z9)', 'licence': 'per source, open', 'attribution': 'Mapterhorn, mapterhorn.com/attribution', 'date': '2026'},
]


def build():
    WORK.mkdir(parents=True, exist_ok=True)
    print('world', flush=True)
    world = world_tiles()
    print('region', flush=True)
    region = region_tiles()
    tiles = {**world, **region}
    OUT.mkdir(parents=True, exist_ok=True)
    regions = []
    for z, z1, (x0, x1, y0, y1) in ((6, Z_REGION - 1, Z6), (Z_REGION, Z_REGION, Z9)):
        w, n = tile_lonlat(x0, y0, z)
        e, so = tile_lonlat(x1 + 1, y1 + 1, z)
        regions.append({'minZoom': z, 'maxZoom': z1, 'tilesAtMinZoom': {'x0': x0, 'x1': x1, 'y0': y0, 'y1': y1},
                        'bounds': [round(float(v), 4) for v in (w, so, e, n)]})
    meta = {
        'name': 'global height', 'encoding': 'terrarium', 'gridSize': N + 3, 'border': 1, 'registration': 'corner',
        'seaFlag': 'B & 1',
        'regions': regions,
        'rows': {str(z): list(r) for z, r in ROWS.items()},
        'attribution': ' · '.join(x['attribution'] for x in SOURCES),
    }
    size = write_pmtiles(OUT / 'height.pmtiles', tiles, (-180, -85.0511287, 180, 85.0511287), meta)
    counts = {f'z{z}': sum(k[0] == z for k in tiles) for z in range(Z_REGION + 1)}
    stats = {'bytes': size, 'tiles': counts, 'regions': regions}
    (OUT / 'height.meta.json').write_text(json.dumps(
        {'product': 'global/height.pmtiles', 'created': date.today().isoformat(), 'sources': SOURCES, 'stats': stats}, indent=1, ensure_ascii=False) + '\n')
    print(f'height.pmtiles {size / 1e6:.1f} MB {counts}')


if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if what == 'world':
        print(sum(map(len, world_tiles().values())) / 1e6, 'MB')
    elif what == 'region':
        print(sum(map(len, region_tiles().values())) / 1e6, 'MB')
    else:
        build()
