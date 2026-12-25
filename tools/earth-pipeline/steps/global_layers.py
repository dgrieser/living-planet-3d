"""public/earth/global/ – what the planet looks like away from the hero areas (PRODUCTS.md § global).

    python steps/global_layers.py [fetch|height|water|day|night|clouds|stars|moon|milkyway|check|all] [--preview DIR]

Every raster except the Milky Way is plate carrée: column 0 starts at 180° W, row 0 at 90° N, east to the right.

day-<month>.webp   land: NASA Blue Marble Next Generation 2004 (month's composite), graded: shadows lifted, the missing
                   blue of the vegetation restored. Sea: the measured water-leaving reflectance of the same month
                   (ESA Ocean Colour CCI, 2022) turned into colour – Blue Marble paints it flat. Sea ice: NOAA/NSIDC
                   concentration, mean of 2021–2025, with procedural leads and floes below its 25 km grid.
water.webp         R = water of any kind, area fraction; sea ice does not count as water in it (see ice.webp)
ice.webp           sea-ice concentration, 2 × 2 atlas: Jan Apr / Jul Oct
night.webp         NASA Black Marble 2016, city lights only
clouds.webp        NASA Blue Marble clouds as opacity, the ice sheets it mistakes for clouds removed
stars.bin.gz       Yale Bright Star Catalogue 5, ≤ 6.5 mag
moon.webp          LRO WAC colour map
milkyway.webp      NASA SVS Deep Star Maps 2020, Milky Way layer, equatorial J2000
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import sys
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import cv2
import numpy as np
import rasterio
import requests
from numba import njit, prange
from PIL import Image
from pyproj import Transformer
from scipy import ndimage

sys.path[:0] = [str(Path(__file__).resolve().parents[1]), str(Path(__file__).resolve().parent)]
import global_height as gh  # noqa: E402
from lp.bundle import read_bundle, write_bundle  # noqa: E402
from lp.config import CACHE, PUBLIC  # noqa: E402
from lp.fetch import fetch, fetch_all  # noqa: E402

Image.MAX_IMAGE_PIXELS = None
RAW = CACHE / 'global/raw'
OUT = PUBLIC / 'global'
W, H = 4096, 2048
MONTHS = {1: ('jan', 'january', 'Jan'), 4: ('apr', 'april', 'Apr'), 7: ('jul', 'july', 'Jul'), 10: ('oct', 'october', 'Oct')}

NASA = 'https://assets.science.nasa.gov/content/dam/science/'
BMNG = NASA + 'esd/eo/images/bmng/bmng-base/{name}/world.2004{m:02d}.3x21600x10800.jpg'
BLACK_MARBLE = NASA + 'esd/eo/images/imagerecords/144000/144897/BlackMarble_2016_3km_gray_geo.tif'
MOON = NASA + 'cds/svs/a000000/a004700/a004720/lroc_color_16bit_srgb_4k.tif'
MILKY_WAY = 'https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k.exr'
# eoimages.gsfc.nasa.gov does not answer from everywhere; the Internet Archive holds the identical file (SHA-1 checked)
CLOUDS = 'https://web.archive.org/web/20220505084227id_/https://eoimages.gsfc.nasa.gov/images/imagerecords/57000/57747/cloud_combined_8192.tif'
CLOUDS_SHA1 = 'K7EFQ6TC6OUBAZZZMVA23FRS4UPSO5VE'
STARS = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=V/50/catalog&-out.max=unlimited&-out=HR,Name,RAJ2000,DEJ2000,Vmag,B-V,SpType,pmRA,pmDE'
SEA_ICE = 'https://noaadata.apps.nsidc.org/NOAA/G02135/{h}/monthly/geotiff/{m:02d}_{mon}/{H}_{y}{m:02d}_concentration_v4.0.tif'
OCEAN_COLOUR = ('https://dap.ceda.ac.uk/neodc/esacci/ocean_colour/data/v6.0-release/geographic/netcdf/rrs/monthly/v6.0/{y}/'
                'ESACCI-OC-L3S-RRS-MERGED-1M_MONTHLY_4km_GEO_PML_RRS-{y}{m:02d}-fv6.0.nc')
OCEAN_YEAR = 2022
BANDS = ('443', '490', '560', '665')
ICE_YEARS = range(2021, 2026)
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)


# ---------------------------------------------------------------- helpers

def to_linear(v):
    v = np.asarray(v, np.float32)
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4).astype(np.float32)


def to_srgb(v):
    v = np.clip(v, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055).astype(np.float32)


def u8(v):
    return np.clip(np.round(v * 255), 0, 255).astype(np.uint8)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def area(a, w=W, h=H):
    return cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA)


def save(name, img, quality):
    OUT.mkdir(parents=True, exist_ok=True)
    Image.fromarray(img).save(OUT / name, 'WEBP', quality=quality, method=6)
    print(f'  {name} {(OUT / name).stat().st_size / 1e6:.2f} MB', flush=True)


def fill_gaps(img, valid):
    """Fills invalid pixels from ever coarser averages of the valid ones (periodic in longitude)."""
    img = np.where(valid[..., None], np.nan_to_num(img), 0).astype(np.float32)
    levels, wt = [], valid.astype(np.float32)
    while min(wt.shape) > 4:
        levels.append((img, wt))
        h, w = wt.shape
        img = cv2.resize(img * wt[..., None], (w // 2, h // 2), interpolation=cv2.INTER_AREA)
        wt = cv2.resize(wt, (w // 2, h // 2), interpolation=cv2.INTER_AREA)
        img = img / np.maximum(wt, 1e-6)[..., None]
        wt = np.minimum(wt * 4, 1)  # a quarter of the area is enough to trust a coarse cell
    out = img
    for fine, wf in reversed(levels):
        pad = np.concatenate([out[:, -1:], out, out[:, :1]], 1)
        mx, my = ((np.arange(n) + 0.5) * m / n - 0.5 for n, m in ((fine.shape[1], out.shape[1]), (fine.shape[0], out.shape[0])))
        up = cv2.remap(pad, *np.meshgrid((mx + 1).astype(np.float32), my.astype(np.float32)), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        out = fine * wf[..., None] + up * (1 - wf[..., None])
    return out


@njit(parallel=True, cache=True, fastmath=True)
def sphere_noise(w, h, freq, octaves, seed):
    """Fractal value noise on the unit sphere (seamless, no pinching at the poles), about −1 … 1."""
    out = np.zeros((h, w), np.float32)

    def cell(i, j, k):
        n = (i * 73856093) ^ (j * 19349663) ^ (k * 83492791) ^ (seed * 2654435761)
        n = (n ^ (n >> 13)) * 1274126177 & 0xffffffff
        return ((n ^ (n >> 16)) & 0xffff) / 32767.5 - 1

    for r in prange(h):
        lat = (0.5 - (r + 0.5) / h) * np.pi
        for c in range(w):
            lon = (c + 0.5) / w * 2 * np.pi
            x, y, z = np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)
            f, a, s, tot = freq, 1.0, 0.0, 0.0
            for o in range(octaves):
                px, py, pz = x * f + 100.3 + 17.1 * o, y * f + 100.7, z * f + 100.1
                i, j, k = int(px), int(py), int(pz)
                u, v, t = px - i, py - j, pz - k
                u, v, t = u * u * (3 - 2 * u), v * v * (3 - 2 * v), t * t * (3 - 2 * t)
                e = 0.0
                for di in range(2):
                    for dj in range(2):
                        for dk in range(2):
                            e += (u if di else 1 - u) * (v if dj else 1 - v) * (t if dk else 1 - t) * cell(i + di, j + dj, k + dk)
                s += a * e
                tot += a
                f *= 2.03
                a *= 0.55
            out[r, c] = s / tot
    return out


# ---------------------------------------------------------------- downloads

class RangeFile(io.RawIOBase):
    """Read-only file over HTTP range requests, enough for h5py to walk the metadata of a remote netCDF-4 file."""

    def __init__(self, url, block=1 << 18):
        self.url, self.block, self.pos, self.cache = url, block, 0, {}
        self.s = requests.Session()
        self.s.headers['User-Agent'] = 'living-planet-earth-pipeline/1.0'
        self.s.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=16))
        r = self.s.get(url, headers={'Range': 'bytes=0-0'}, timeout=60)
        r.raise_for_status()
        self.size = int(r.headers['Content-Range'].split('/')[1])

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, o, whence=0):
        self.pos = o + (0, self.pos, self.size)[whence]
        return self.pos

    def grab(self, a, b, tries=8):
        """Bytes a … b − 1; the range the server says it sent is checked."""
        for i in range(tries):
            try:
                r = self.s.get(self.url, headers={'Range': f'bytes={a}-{b - 1}'}, timeout=(15, 90))
                if r.status_code == 206 and len(r.content) == b - a and r.headers.get('Content-Range', '').startswith(f'bytes {a}-'):
                    return r.content
            except requests.RequestException:
                pass
            time.sleep(1.5 * (i + 1))
        raise RuntimeError(f'{self.url}: range {a}-{b} failed')

    def readinto(self, buf):
        n, done = min(len(buf), self.size - self.pos), 0
        while done < n:
            k = self.pos // self.block
            if k not in self.cache:
                self.cache[k] = self.grab(k * self.block, min((k + 1) * self.block, self.size))
            o = self.pos - k * self.block
            m = min(n - done, self.block - o)
            buf[done:done + m] = self.cache[k][o:o + m]
            done += m
            self.pos += m
        return done


def ocean_colour(m, year=OCEAN_YEAR):
    """Monthly remote-sensing reflectance (sr⁻¹) at BANDS, 2160 × 4320 (1/12°), NaN = no data. Reads only the four
    variables (≈ 200 MB) out of the 1.5 GB file."""
    path = RAW / f'rrs/{year}{m:02d}.npz'
    if not path.exists():
        import h5py
        path.parent.mkdir(parents=True, exist_ok=True)
        src = RangeFile(OCEAN_COLOUR.format(y=year, m=m))
        f, out = h5py.File(src, 'r'), {}
        for b in BANDS:
            d = f[f'Rrs_{b}']
            chunks = sorted((d.id.get_chunk_info(i) for i in range(d.id.get_num_chunks())), key=lambda c: c.byte_offset)
            runs = []  # neighbouring chunks in one request
            for c in chunks:
                if runs and c.byte_offset == runs[-1][1] and c.byte_offset + c.size - runs[-1][0] < 2 << 20:
                    runs[-1][1] += c.size
                    runs[-1][2].append(c)
                else:
                    runs.append([c.byte_offset, c.byte_offset + c.size, [c]])
            v = np.full(d.shape[1:], np.nan, np.float32)

            def load(run, d=d, v=v):
                raw = src.grab(run[0], run[1])
                for c in run[2]:
                    x = zlib.decompress(raw[c.byte_offset - run[0]:c.byte_offset - run[0] + c.size])
                    if d.shuffle:
                        x = np.frombuffer(x, np.uint8).reshape(d.dtype.itemsize, -1).T.tobytes()
                    x = np.frombuffer(x, d.dtype).reshape(d.chunks)[0]
                    _, r, q = c.chunk_offset
                    v[r:r + x.shape[0], q:q + x.shape[1]] = x[:v.shape[0] - r, :v.shape[1] - q]

            with ThreadPoolExecutor(5) as ex:
                list(ex.map(load, runs))
            v[(v > 1) | (v < -0.05)] = np.nan
            q = v.reshape(2160, 2, 4320, 2)
            ok = np.isfinite(q).sum((1, 3))
            out[b] = np.where(ok > 0, np.nansum(q, (1, 3)) / np.maximum(ok, 1), np.nan).astype(np.float16)
            print(f'  ocean colour {year}-{m:02d} {b} nm', flush=True)
        np.savez_compressed(path, **out)
    z = np.load(path)
    return np.dstack([z[b].astype(np.float32) for b in BANDS])


def raw_files():
    jobs = [(BMNG.format(name=n[1], m=m), RAW / f'bmng-2004{m:02d}.jpg') for m, n in MONTHS.items()]
    jobs += [(SEA_ICE.format(h=h, H=h[0].upper(), y=y, m=m, mon=n[2]), RAW / f'ice/{h}-{y}{m:02d}.tif')
             for h in ('north', 'south') for y in ICE_YEARS for m, n in MONTHS.items()]
    jobs += [(BLACK_MARBLE, RAW / 'blackmarble-gray.tif'), (MOON, RAW / 'moon-4k.tif'), (MILKY_WAY, RAW / 'milkyway-4k.exr'), (STARS, RAW / 'bsc5.tsv')]
    fetch_all(jobs, 6)
    p = fetch(CLOUDS, RAW / 'clouds-8192.tif', timeout=600)
    if base64.b32encode(hashlib.sha1(p.read_bytes()).digest()).decode() != CLOUDS_SHA1:
        p.unlink()
        raise RuntimeError('clouds-8192.tif: checksum mismatch, run again')


# ---------------------------------------------------------------- water and ice

def water_fractions():
    """(water of any kind, ocean) as area fractions, 2048 × 4096."""
    return area(gh.water_mosaic().astype(np.float32)), area(gh.ocean_mosaic())


def water():
    w, _ = water_fractions()
    save('water.webp', u8(w), 88)


def sea_ice(m):
    """Mean concentration 0 … 1 of the month, 2048 × 4096, extended a little onto the land so coasts have no gap."""
    lon, lat = np.meshgrid((np.arange(W) + 0.5) / W * 360 - 180, 90 - (np.arange(H) + 0.5) / H * 180)
    out = np.zeros((H, W), np.float32)
    for hemi, rows in (('north', slice(0, 700)), ('south', slice(H - 640, H))):
        acc = n = None
        for y in ICE_YEARS:
            with rasterio.open(RAW / f'ice/{hemi}-{y}{m:02d}.tif') as d:
                a, tf, crs = d.read(1).astype(np.float32), d.transform, d.crs
            a[a == 2510] = 1000  # the satellites' pole hole
            ok = a <= 1000
            acc = np.where(ok, a / 1000, 0) + (0 if acc is None else acc)
            n = ok + (0 if n is None else n)
        c, ok = acc / np.maximum(n, 1), (n > 0).astype(np.float32)
        # radiometers see "ice" in coastal cells that are partly land (Danish straits, Ob in July): such a cell gets at
        # most the concentration of the nearest cells away from land
        off = cv2.erode(ok, np.ones((3, 3))) > 0
        i, j = ndimage.distance_transform_edt(~off, return_distances=False, return_indices=True)
        near = cv2.dilate(np.where(off, c, 0).astype(np.float32), np.ones((3, 3)))[i, j]
        c = np.where(off, c, np.minimum(c, near))
        for _ in range(4):  # grow over the coastal mask
            k = np.ones((3, 3), np.float32)
            s, wt = cv2.filter2D(c * ok, -1, k), cv2.filter2D(ok, -1, k)
            c, ok = np.where(ok > 0, c, s / np.maximum(wt, 1e-6)), np.maximum(ok, (wt > 0).astype(np.float32))
        x, y = Transformer.from_crs(4326, crs, always_xy=True).transform(lon[rows], lat[rows])
        px, py = (x - tf.c) / tf.a - 0.5, (y - tf.f) / tf.e - 0.5
        out[rows] = np.clip(cv2.remap(c.astype(np.float32), px.astype(np.float32), py.astype(np.float32), cv2.INTER_CUBIC, borderValue=0), 0, 1)
    return out


def ice():
    _, ocean = water_fractions()
    tiles = [area(sea_ice(m) * (cv2.dilate(ocean, np.ones((5, 5))) > 0), W // 2, H // 2) for m in MONTHS]
    save('ice.webp', u8(np.vstack([np.hstack(tiles[:2]), np.hstack(tiles[2:])])), 85)


# ---------------------------------------------------------------- colour maps

def spectrum_matrix():
    """4 bands of reflectance → linear sRGB under an equal-energy sun: the spectrum is interpolated between the bands
    and integrated against the CIE 1931 observer (Wyman et al. 2013 fits). White (1, 1, 1, 1) maps to (1, 1, 1)."""
    nm = np.arange(400, 701, 5.0)
    g = lambda mu, a, b: np.exp(-0.5 * ((nm - mu) * np.where(nm < mu, a, b)) ** 2)
    x = 0.362 * g(442.0, 0.0624, 0.0374) + 1.056 * g(599.8, 0.0264, 0.0323) - 0.065 * g(501.1, 0.0490, 0.0382)
    y = 0.821 * g(568.8, 0.0213, 0.0247) + 0.286 * g(530.9, 0.0613, 0.0322)
    z = 1.217 * g(437.0, 0.0845, 0.0278) + 0.681 * g(459.0, 0.0385, 0.0725)
    basis = np.stack([np.interp(nm, [float(b) for b in BANDS], np.eye(4)[i]) for i in range(4)])
    m = np.array([[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]]) @ np.stack([x, y, z]) @ basis.T
    return (m / m.sum(1, keepdims=True)).astype(np.float32)


def sea_colour(m, conc, exposure=1.9):
    """Linear sRGB of the open water, 2048 × 4096. Where the month has no trustworthy data (polar night, low sun, ice,
    persistent cloud) the other seasons fill in, softly, then the surroundings."""
    lat = 90 - (np.arange(2160) + 0.5) / 12
    acc, wt = np.zeros((2160, 4320, 4), np.float32), np.zeros((2160, 4320), np.float32)
    for k in MONTHS:
        r = ocean_colour(k)
        ok = np.isfinite(r).all(-1)
        r = fill_gaps(r, ok)  # before the median: gaps counted as 0 would darken every shore and cloud edge
        ok = ok & (area(conc if k == m else sea_ice(k), 4320, 2160) < 0.05)
        # retrievals under a low sun are noise: noon elevation of at least 20° in the middle of the month
        decl = {1: -21.2, 4: 9.6, 7: 21.5, 10: -8.6}[k]
        ok &= (90 - np.abs(lat - decl) > 20)[:, None]
        for i in range(4):
            r[..., i] = cv2.medianBlur(r[..., i], 5)
        # full trust 9 cells inside the data; along coasts, where every month is at its edge, the own month still leads
        trust = (cv2.GaussianBlur(cv2.erode(ok.astype(np.float32), np.ones((19, 19))), (0, 0), 4) ** 2 + 1e-4) * ok
        trust *= 1.0 if k == m else 0.004
        acc += np.clip(r, 0, 0.09) * trust[..., None]
        wt += trust
    r = fill_gaps(acc / np.maximum(wt, 1e-9)[..., None], wt > 1e-8)
    soft = cv2.GaussianBlur(r, (0, 0), 2.5)  # mapping noise of the open ocean; shelves and river plumes stay sharp
    rough = np.abs(r - soft).max(-1) / np.maximum(soft.max(-1), 1e-4)
    r = soft + (r - soft) * smoothstep(0.10, 0.35, cv2.GaussianBlur(rough, (0, 0), 2))[..., None]
    c = np.maximum(np.pi * r @ spectrum_matrix().T, 0) * exposure
    lum = (c @ LUMA)[..., None]
    c = np.maximum(lum + (c - lum) * (0.85 + 0.2 * smoothstep(0.02, 0.10, lum)), 0)
    c[..., 0] *= 1 - 0.3 * smoothstep(1.0, 2.0, c[..., 2] / np.maximum(c[..., 0], 1e-5))  # no violet in the clear gyres
    # the four bands know nothing of the sky mirrored in the surface: without it turbid shelf water turns brown, where
    # pictures from space show a grey green blue. Bright plumes (Amazon, Yangtze, Mississippi) keep their silt colour
    silt = smoothstep(0.75, 1.05, c[..., 0] / np.maximum(c[..., 1], 1e-5))
    dull = 0.85 * (1 - smoothstep(0.05, 0.16, lum[..., 0])) * (1 - 0.9 * silt)
    c[..., 0] += dull * (np.minimum(c[..., 0], 0.60 * c[..., 1]) - c[..., 0])
    c[..., 2] += dull * (np.maximum(c[..., 2], 1.15 * c[..., 1]) - c[..., 2])
    c = c / (1 + 1.3 * lum)  # reefs and silt stay below the land's brightness
    c = c + np.array([0.0016, 0.0030, 0.0046], np.float32)  # never pure black: skylight scattered back by the surface
    return cv2.GaussianBlur(cv2.resize(c, (W, H), interpolation=cv2.INTER_CUBIC), (0, 0), 0.7)


def grade_land(c):
    """Linear Blue Marble → natural linear colour. The source is contrast-stretched: its shadows are too deep and
    vegetation has almost no blue."""
    lum = c @ LUMA
    lift = (np.maximum(lum, 1e-5) / 0.35) ** -0.16  # dark forests ×1.6, deserts unchanged
    c = c * np.clip(lift, 0.97, 1.75)[..., None]
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    veg = smoothstep(0.0, 0.35, (g - b) / np.maximum(g + b, 1e-5)) * smoothstep(0.75, 1.05, g / np.maximum(r, 1e-5))
    b = b + veg * 0.34 * np.maximum(g - b, 0)
    r = r - veg * 0.06 * r
    c = np.dstack([r, g, b])
    lum = (c @ LUMA)[..., None]
    # bare fields and heath of the winter months are rusty in the source, deserts are right
    rust = smoothstep(1.05, 1.7, c[..., :1] / np.maximum(c[..., 1:2], 1e-5)) * (1 - smoothstep(0.08, 0.2, lum))
    sat = 1.0 - 0.16 * smoothstep(0.15, 0.5, lum) - 0.35 * rust
    c = np.maximum(lum + (c - lum) * sat, 0)
    # snow and ice are burnt out to 1 in places; the albedo of fresh snow is about 0.86
    top = c.max(-1, keepdims=True)
    return c * np.where(top > 0.7, 0.7 + (top - 0.7) * 0.55, top) / np.maximum(top, 1e-5)


def land_and_lakes(m):
    """Blue Marble averaged separately over its land and its water pixels: (land, lakes) linear, 2048 × 4096, so
    neither coastline nor lake shores mix. Pixels right at a shore are only used where nothing else exists."""
    img = np.asarray(Image.open(RAW / f'bmng-2004{m:02d}.jpg').convert('RGB'))
    lut = to_linear(np.arange(256) / 255)
    wet = cv2.resize(gh.water_mosaic().astype(np.uint8) * 255, (img.shape[1], img.shape[0]), interpolation=cv2.INTER_AREA)
    k = np.ones((3, 3), np.uint8)
    inland = cv2.dilate(wet, k)  # low only where the whole neighbourhood is land
    acc = [np.zeros((H, W, 4), np.float32) for _ in range(3)]
    step = img.shape[0] // 16  # 675 source rows = 128 rows of the map
    for i in range(16):
        s = np.s_[i * step:(i + 1) * step]
        c = lut[img[s]]
        for a, wt in zip(acc, ((inland[s] < 40), (wet[s] < 128), (wet[s] >= 200))):
            wt = wt.astype(np.float32)
            a[i * 128:(i + 1) * 128] = area(np.dstack([c * wt[..., None], wt]), W, 128)
    res = []
    for a in (acc[0] + 0.02 * acc[1], acc[2]):
        w = a[..., 3]
        res.append(fill_gaps(a[..., :3] / np.maximum(w, 1e-6)[..., None], w > 1e-4))
    return res


def ice_noise():
    """(floes and bands, leads) – the texture of the pack ice below the 25 km grid, finest detail about 1.5 pixels."""
    n2 = sphere_noise(W, H, 60.0, 4, 11)
    return sphere_noise(W, H, 28.0, 5, 3), 1 - smoothstep(0.0, 0.06, np.abs(n2))  # leads: lines where the noise crosses 0


def day_map(m, wet, ocean, noise):
    """The finished picture of month m, sRGB uint8."""
    lat = 90 - (np.arange(H) + 0.5) / H * 180
    n1, leads = noise
    conc = sea_ice(m)
    land, lakes = land_and_lakes(m)
    land = grade_land(land)
    # the southern rim of the source has dark scan lines: the plateau is evenly white
    s = smoothstep(-80, -84, lat)[:, None, None].astype(np.float32)
    plateau = cv2.GaussianBlur(cv2.morphologyEx(land, cv2.MORPH_CLOSE, np.ones((15, 15), np.uint8)), (0, 0), 6)
    land = land * (1 - s) + np.maximum(plateau, 0.80) * s
    lakes = np.maximum(grade_land(lakes), np.array([0.0045, 0.0105, 0.0150], np.float32))
    sea = sea_colour(m, conc)
    # ice cover: the concentration decides how much of the noise field freezes over
    summer = {1: -1, 4: 0, 7: 1, 10: 0}[m] * np.sign(lat)[:, None]
    cover = np.where(conc > 0.02, smoothstep(-0.2, 0.2, n1 * 0.42 + (conc - 0.5) * 1.15), 0)
    cover = cover * (1 - 0.35 * leads * (1 - 0.7 * smoothstep(0.85, 1.0, conc))) * smoothstep(0.02, 0.15, conc)
    ice_lin = np.dstack([0.70 + 0.10 * n1, 0.745 + 0.09 * n1, 0.775 + 0.08 * n1]).astype(np.float32)
    ice_lin = ice_lin * (1 - np.clip(summer, 0, 1)[..., None] * np.array([0.26, 0.20, 0.15], np.float32))  # melt ponds
    cover = cover.astype(np.float32)[..., None]
    sea = sea * (1 - cover) + ice_lin * cover
    o, lk = ocean[..., None], np.clip(wet - ocean, 0, 1)[..., None]
    img = to_srgb(land * (1 - np.clip(o + lk, 0, 1)) + sea * o + lakes * lk)
    img = img + 0.25 * (img - cv2.GaussianBlur(img, (0, 0), 1.0))  # a touch of acutance after the 5 : 1 reduction
    return u8(img)


def day():
    wet, ocean = water_fractions()
    noise = ice_noise()
    for m, (short, *_) in MONTHS.items():
        save(f'day-{short}.webp', day_map(m, wet, ocean, noise), 92)


def night():
    img = np.asarray(Image.open(RAW / 'blackmarble-gray.tif'))
    v = to_linear((img[..., 0] if img.ndim == 3 else img) / 255)
    v = np.maximum(v - 0.0024, 0)  # noise floor, moonlit snow and airglow (≤ 8/255)
    v = area(v) * 2.4  # averaging over 5 × 5 source pixels dims towns that fill only a part of a pixel
    save('night.webp', u8(to_srgb(v / (1 + 0.45 * v))), 92)


def clouds():
    v = np.asarray(Image.open(RAW / 'clouds-8192.tif').convert('L')).astype(np.float32) / 255
    v = area(v)
    lat = 90 - (np.arange(H) + 0.5) / H * 180
    # the ice sheets shine through as an even veil: keep only the texture above the local average there
    wet, _ = water_fractions()
    sheet = cv2.GaussianBlur((1 - wet).astype(np.float32), (0, 0), 5)
    pad = 256
    broad = cv2.GaussianBlur(np.concatenate([v[:, -pad:], v, v[:, :pad]], 1), (0, 0), 24)[:, pad:-pad]
    south = smoothstep(-64, -72, lat)[:, None] * (0.35 + 0.65 * sheet)
    july = np.asarray(Image.open(RAW / 'bmng-200407.jpg').convert('L').resize((W, H), Image.BOX))
    greenland = cv2.GaussianBlur(cv2.morphologyEx(((july > 215) & (wet < 0.5)).astype(np.float32), cv2.MORPH_OPEN, np.ones((9, 9))), (0, 0), 5)
    veil = np.clip(south + greenland * (lat > 55)[:, None], 0, 1)
    v = v * (1 - veil) + np.clip(0.05 + 1.4 * (v - broad), 0, 1) * veil
    # near the poles one source pixel spreads over many columns: calm the streaks
    for sgn in (1, -1):
        k = smoothstep(78, 89, sgn * lat)[:, None]
        rows = np.concatenate([v[:, -512:], v, v[:, :512]], 1)
        v = v * (1 - k) + cv2.blur(rows, (401, 5))[:, 512:-512] * 0.7 * k
    v = np.clip((v - 0.025) / 0.93, 0, 1)  # haze floor of the composite, and white cores
    save('clouds.webp', u8(v), 84)


# ---------------------------------------------------------------- sky

def stars():
    rows = []
    for line in (RAW / 'bsc5.tsv').read_text(encoding='utf8', errors='replace').splitlines():
        p = line.split('\t')
        if len(p) < 9 or not p[0].strip().isdigit() or not p[4].strip() or not p[2].strip():
            continue  # header, or one of the 14 entries that are not stars
        ra, de = p[2].split(), p[3].split()
        a = (int(ra[0]) + int(ra[1]) / 60 + float(ra[2]) / 3600) * 15
        d = int(de[0].lstrip('+-')) + int(de[1]) / 60 + float(de[2]) / 3600
        rows.append((int(p[0]), a, -d if de[0].startswith('-') else d, float(p[4]), float(p[5]) if p[5].strip() else np.nan))
    a = np.array(rows)
    a = a[a[:, 3] <= 6.5]
    a = a[np.argsort(a[:, 3], kind='stable')]
    ra, de = np.radians(a[:, 1]), np.radians(a[:, 2])
    v = np.stack([np.cos(de) * np.cos(ra), np.cos(de) * np.sin(ra), np.sin(de)], 1)
    bv = np.where(np.isnan(a[:, 4]), 0.6, a[:, 4])
    size = write_bundle(OUT / 'stars.bin.gz', {
        'version': 1, 'count': len(a), 'frame': 'equatorial J2000 (epoch 2000): x → RA 0h Dec 0, y → RA 6h Dec 0, z → north celestial pole',
        'order': 'brightest first', 'source': 'Yale Bright Star Catalogue, 5th ed. (CDS V/50)'},
        {'dir': v.astype(np.float32).ravel(), 'mag': a[:, 3].astype(np.float32), 'bv': bv.astype(np.float32), 'hr': a[:, 0].astype(np.uint16)})
    print(f'  stars.bin.gz {size / 1e3:.0f} kB, {len(a)} stars, brightest HR {int(a[0, 0])} {a[0, 3]} mag')


def moon():
    with rasterio.open(RAW / 'moon-4k.tif') as d:
        a = d.read().transpose(1, 2, 0)[..., :3].astype(np.float32) / 65535
    save('moon.webp', u8(to_srgb(area(to_linear(a), 1024, 512))), 90)


MILKY_WAY_SCALE = 2.4


def sphere_blur(a, sigma):
    """Gaussian blur of an equirectangular picture with the same angular width everywhere; sigma in equator pixels."""
    h, w = a.shape[:2]
    cos = np.maximum(np.cos(np.radians(90 - (np.arange(h) + 0.5) / h * 180)), 1e-3)
    f = np.fft.rfftfreq(w)
    gain = np.exp(-2 * (np.pi * np.minimum(sigma / cos, w)[:, None] * f) ** 2).astype(np.float32)
    a = np.fft.irfft(np.fft.rfft(a, axis=1) * gain[..., None], w, axis=1).astype(np.float32)
    return cv2.GaussianBlur(a, (1, 0), sigmaX=1e-3, sigmaY=sigma, borderType=cv2.BORDER_REFLECT).reshape(a.shape)


def milkyway():
    import OpenEXR
    a = OpenEXR.File(str(RAW / 'milkyway-4k.exr')).channels()['RGB'].pixels.astype(np.float32)
    # clip single faint stars (the catalogue draws the bright ones), then reduce
    calm = np.dstack([cv2.medianBlur(a[..., i], 5) for i in range(3)])
    a = np.minimum(a, calm * 1.6 + 0.01)
    a = np.maximum(area(a, 2048, 1024) - 0.004, 0) * MILKY_WAY_SCALE
    # the source is a sum of single stars: away from the band only their grain is left. Keep structure that stands out
    # of the grain (dust lanes, star clouds), smooth the rest – equally on the sphere, also near the celestial poles
    fine, mid, broad = (sphere_blur(a, k) for k in (0.6, 1.3, 4.0))
    lum = lambda v: v @ LUMA
    noise = 0.10 * np.sqrt(np.maximum(lum(broad), 0) * 0.05) + 0.002
    keep = smoothstep(0.5, 1.5, sphere_blur(np.abs(lum(mid) - lum(broad))[..., None], 3.0)[..., 0] / noise)[..., None]
    bright = smoothstep(0.03, 0.12, lum(broad))[..., None]
    calm = mid * keep + broad * (1 - keep)
    a = np.maximum(fine * bright + calm * (1 - bright), 0)
    a = a / (1 + 0.35 * a.max(-1, keepdims=True))  # keep colour in the galactic centre
    save('milkyway.webp', u8(to_srgb(a)), 92)


# ---------------------------------------------------------------- meta and self-check

META = {
    'day': (['day-jan.webp', 'day-apr.webp', 'day-jul.webp', 'day-oct.webp'], [
        ('NASA Blue Marble Next Generation 2004', 'public domain', 'NASA Earth Observatory (Reto Stöckli)', '2004'),
        ('ESA Ocean Colour CCI v6.0, monthly Rrs', 'free and open', 'Ocean Colour Climate Change Initiative dataset, Version 6.0, European Space Agency', '2022'),
        ('NOAA/NSIDC Sea Ice Index v4 (G02135)', 'public domain', 'Fetterer et al., National Snow and Ice Data Center, doi:10.7265/a98x-0f50', '2021–2025')]),
    'water': (['water.webp'], [('MODIS water mask via NASA GIBS', 'public domain', 'NASA EOSDIS GIBS', '2000–2015')]),
    'ice': (['ice.webp'], [('NOAA/NSIDC Sea Ice Index v4 (G02135)', 'public domain', 'Fetterer et al., National Snow and Ice Data Center, doi:10.7265/a98x-0f50', '2021–2025')]),
    'night': (['night.webp'], [('NASA Black Marble 2016 (grey)', 'public domain', 'NASA Earth Observatory (Joshua Stevens), Suomi NPP VIIRS data from Miguel Román, NASA GSFC', '2016')]),
    'clouds': (['clouds.webp'], [('NASA Blue Marble: Clouds', 'public domain', 'NASA Goddard Space Flight Center (Reto Stöckli)', '2002')]),
    'stars': (['stars.bin.gz'], [('Yale Bright Star Catalogue, 5th rev. ed.', 'public', 'Hoffleit & Warren (1991), CDS V/50', '1991')]),
    'moon': (['moon.webp'], [('CGI Moon Kit, LROC WAC colour', 'public domain', "NASA's Scientific Visualization Studio, LRO", '2019')]),
    'milkyway': (['milkyway.webp'], [('Deep Star Maps 2020, Milky Way layer', 'public domain', "NASA/Goddard Space Flight Center Scientific Visualization Studio; Gaia DR2: ESA/Gaia/DPAC", '2020')]),
}
NOTES = {
    'day': {'projection': 'plate carrée, 180° W … 180° E, 90° N at the top', 'colour': 'sRGB surface colour without atmosphere or relief shading'},
    'water': {'value': 'area fraction of water (sea, lakes, rivers), linear'},
    'ice': {'value': 'sea-ice concentration, linear', 'atlas': [['jan', 'apr'], ['jul', 'oct']]},
    'night': {'value': 'sRGB-encoded relative radiance of city lights'},
    'clouds': {'value': 'opacity, linear'},
    'stars': {'format': 'LPB', 'sections': 'dir f32×3, mag f32, bv f32, hr u16'},
    'moon': {'projection': 'plate carrée, selenographic 0° E in the middle, east to the right', 'colour': 'sRGB, relative'},
    'milkyway': {'projection': 'equatorial J2000, seen from inside: u = 0.5 − RA/360° (mod 1), v = (90° − Dec)/180°', 'scale': MILKY_WAY_SCALE},
}


def write_meta():
    for key, (files, src) in META.items():
        if not all((OUT / f).exists() for f in files):
            continue
        (OUT / f'{key}.meta.json').write_text(json.dumps({
            'product': [f'global/{f}' for f in files], 'created': date.today().isoformat(),
            'sources': [dict(zip(('name', 'licence', 'attribution', 'date'), s)) for s in src],
            'stats': {**NOTES[key], 'bytes': {f: (OUT / f).stat().st_size for f in files}}}, indent=1, ensure_ascii=False) + '\n')


def write_manifest():
    """global.json: what the client needs to know before it opens a file. `region.tiles` lists x0, x1, y0, y1 (inclusive)
    per zoom; the bbox is that of the z6 block, whose z9 tiles exist only in the middle (missing tile → parent)."""
    layers = {k: [f for f in files if (OUT / f).exists()] for k, (files, _) in META.items()}
    out = {'version': 1, 'created': date.today().isoformat(), 'projection': 'plate carrée, 180° W … 180° E, north up',
           'layers': layers, 'dayOfYear': {'jan': 15, 'apr': 105, 'jul': 196, 'oct': 288}, 'milkywayScale': MILKY_WAY_SCALE}
    if (OUT / 'height.pmtiles').exists():
        x0, x1, y0, y1 = gh.Z6
        w, n = gh.tile_lonlat(x0, y0, 6)
        e, s = gh.tile_lonlat(x1 + 1, y1 + 1, 6)
        tiles = {str(z): [x0 << z - 6, ((x1 + 1) << z - 6) - 1, y0 << z - 6, ((y1 + 1) << z - 6) - 1] for z in range(6, gh.Z_REGION)}
        out['height'] = {
            'file': 'height.pmtiles', 'encoding': 'terrarium', 'seaFlag': 'B & 1', 'maxZoom': gh.Z_WORLD,
            'rows': {str(z): list(r) for z, r in gh.ROWS.items()},
            'region': {'maxZoom': gh.Z_REGION, 'bbox': [round(float(v), 4) for v in (w, s, e, n)], 'tiles': {**tiles, str(gh.Z_REGION): list(gh.Z9)}}}
    (OUT / 'global.json').write_text(json.dumps(out, indent=1, ensure_ascii=False) + '\n')


def check():
    """Structural self-check of every product; raises on the first problem."""
    from pmtiles.reader import MmapSource, Reader, all_tiles
    px = lambda lon, lat, w=W, h=H: (int((90 - lat) / 180 * h), int((lon + 180) / 360 * w))
    load = lambda f, mode='RGB': np.asarray(Image.open(OUT / f).convert(mode))
    total = 0
    for f in sorted(OUT.iterdir()):
        total += f.stat().st_size
    # day maps: size, no black or blown land, deserts red > blue, sea blue > red
    for m, (short, *_) in MONTHS.items():
        a = load(f'day-{short}.webp').astype(int)
        assert a.shape == (H, W, 3), a.shape
        for lon, lat, test in ((15, 24, lambda c: c[0] > c[1] > c[2]), (-150, -20, lambda c: c[2] > c[1] > c[0]), (-42, 74, lambda c: c.min() > 200), (0, -80, lambda c: c.min() > 200)):
            c = a[px(lon, lat)]
            assert test(c), (short, lon, lat, c)
        assert a.max(-1).min() >= 3, 'pure black in the day map'
    wat = load('water.webp', 'L')
    assert wat.shape == (H, W) and 0.68 < (wat / 255 * np.cos(np.radians(90 - (np.arange(H) + 0.5) / H * 180))[:, None]).sum() / (W * H * 2 / np.pi) < 0.74
    for lon, lat, sea in ((3, 56, 1), (8.62, 52.3, 0), (-40, 30, 1), (100, 60, 0), (-87, 44, 1), (0, -85, 0)):
        assert (wat[px(lon, lat)] > 127) == bool(sea), ('water', lon, lat)
    assert load('ice.webp', 'L')[px(0, 88, W // 2, H // 2)] > 200
    nl = load('night.webp', 'L')
    assert nl.shape == (H, W) and nl[px(2.35, 48.86)] > 120 and nl[px(-30, 30)] < 6 and nl[px(20, 23)] < 12
    cl = load('clouds.webp', 'L')
    assert cl.shape == (H, W) and 0.12 < cl.mean() / 255 < 0.45, cl.mean()
    assert load('moon.webp').shape == (512, 1024, 3)
    mw = load('milkyway.webp').astype(int).sum(-1)
    at = lambda ra, de: mw[int((90 - de) / 180 * 1024) - 8:int((90 - de) / 180 * 1024) + 9, int(((0.5 - ra / 360) % 1) * 2048) - 8:int(((0.5 - ra / 360) % 1) * 2048) + 9].mean()
    assert mw.shape == (1024, 2048) and at(270, -29) > 2.5 * at(192.9, 27.1) and at(80.9, -69.8) > 1.5 * at(40, -45), 'Milky Way orientation'
    meta, s = read_bundle(OUT / 'stars.bin.gz')
    v = s['dir'].reshape(-1, 3)
    assert meta['count'] == len(v) == len(s['mag']) == len(s['bv']) and 8000 < len(v) < 9000
    assert np.allclose(np.linalg.norm(v, axis=1), 1, atol=1e-5) and np.isfinite(s['bv']).all() and s['mag'].max() <= 6.5 and s['hr'][0] == 2491
    pol = v[np.flatnonzero(s['hr'] == 424)[0]]  # Polaris
    assert pol[2] > 0.9999
    # manifest: every file it names exists, the tile lists are those of the archive
    man = json.loads((OUT / 'global.json').read_text())
    assert all((OUT / f).exists() for files in man['layers'].values() for f in files) and sum(map(len, man['layers'].values())) == 11
    # height archive: every tile parses, neighbours share their edge, known heights
    with open(OUT / 'height.pmtiles', 'rb') as f:
        rd = Reader(MmapSource(f))
        head = rd.header()
        raw = {k: np.asarray(Image.open(io.BytesIO(d)).convert('RGB')) for k, d in all_tiles(MmapSource(f))}
        tiles = {k: v[..., 0] * 256.0 + v[..., 1] + v[..., 2] // 2 / 128 - 32768 for k, v in raw.items()}
    n = gh.N
    region = man['height']['region']
    for z in range(6, gh.Z_REGION + 1):
        x0, x1, y0, y1 = region['tiles'][str(z)]
        assert {k[1:] for k in tiles if k[0] == z} == {(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)}, z
    lo = hi = 0
    for (z, x, y), h in tiles.items():
        assert h.shape == (n + 3, n + 3) and np.isfinite(h).all(), (z, x, y)
        lo, hi = min(lo, h.min()), max(hi, h.max())
        e = tiles.get((z, (x + 1) % (1 << z), y))
        if e is not None:
            assert np.array_equal(h[:, n:], e[:, :3]), ('edge', z, x, y)
        b = tiles.get((z, x, y + 1))
        if b is not None:
            assert np.array_equal(h[n:], b[:3]), ('edge', z, x, y)
    assert -11000 < lo < -10000 and 6000 < hi < 8900, (lo, hi)

    def height(lon, lat, z):
        x, y = gh.lonlat_tile(lon, lat, z)
        h = tiles[(z, int(x), int(y))]
        return float(h[1 + round((float(y) % 1) * n), 1 + round((float(x) % 1) * n)])

    def flag(lon, lat, z):
        x, y = gh.lonlat_tile(lon, lat, z)
        return bool(raw[(z, int(x), int(y))][1 + round((float(y) % 1) * n), 1 + round((float(x) % 1) * n), 2] & 1)

    # the sea flag: open sea and tidal flats yes; polder below sea level, Dead Sea, Lake Constance, ice shelf and hero towns no
    for lon, lat, z, sea in ((7.5, 55.4, 9, 1), (8.55, 55.3, 9, 1), (5.5, 52.5, 9, 0), (8.6183, 52.3028, 9, 0), (8.3974, 55.4405, 9, 0),
                             (35.5, 31.4, 5, 0), (-150, 0, 5, 1), (15, 24, 5, 0), (-60, -78, 3, 0), (-30, 40, 0, 1)):
        assert flag(lon, lat, z) == bool(sea), ('sea flag', lon, lat, z)

    known = {'Lübbecke': (height(8.6183, 52.3028, 9), 60, 130), 'North Sea off Fanø': (height(7.5, 55.4, 9), -40, -10),
             'Norwegian Trench': (height(9.5, 58.3, 8), -720, -500), 'Challenger Deep': (height(142.2, 11.35, 5), -11000, -9000),
             'Tibet': (height(88, 33, 5), 4300, 5800)}
    for k, (h, a, b) in known.items():
        assert a < h < b, (k, h)
    print(f'check ok: {len(tiles)} height tiles z{head["min_zoom"]}–{head["max_zoom"]}, {lo:.0f} … {hi:.0f} m, {meta["count"]} stars, '
          + ', '.join(f'{k} {h:.0f} m' for k, (h, *_) in known.items()) + f'; {total / 1e6:.1f} MB in total')


# ---------------------------------------------------------------- previews (not part of the products)

def globe(maps, lon0, lat0, size=800, sun=(-0.45, 0.35, 0.82)):
    """Orthographic view of the products together: colour, relief from the height tiles' source grid, clouds, night."""
    t = (np.arange(size) + 0.5) / size * 2.1 - 1.05
    x, y = np.meshgrid(t, -t)
    r2 = x * x + y * y
    z = np.sqrt(np.maximum(1 - r2, 0))
    la, lo = np.radians(lat0), np.radians(lon0)
    up = np.array([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)])
    ea = np.array([-np.sin(lo), np.cos(lo), 0])
    no = np.cross(up, ea)
    p = x[..., None] * ea + y[..., None] * no + z[..., None] * up
    lat, lon = np.degrees(np.arcsin(np.clip(p[..., 2], -1, 1))), np.degrees(np.arctan2(p[..., 1], p[..., 0]))

    def tex(a):
        a = np.concatenate([a[:, -2:], a, a[:, :2]], 1).astype(np.float32)
        h, w = a.shape[0], a.shape[1] - 4
        return cv2.remap(a, ((lon + 180) / 360 * w + 1.5).astype(np.float32), ((90 - lat) / 180 * h - 0.5).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

    s = np.array(sun) / np.linalg.norm(sun)
    lam = x * s[0] + y * s[1] + z * s[2]
    lit = smoothstep(-0.08, 0.25, lam)[..., None] * np.maximum(lam, 0.02)[..., None] * 1.25
    c = to_linear(tex(maps['day']) / 255)
    cl = tex(maps['clouds'])[..., None] / 255
    n = to_linear(tex(maps['night']) / 255)[..., None] * np.array([1.0, 0.78, 0.45]) * 0.9
    rgb = (c * (1 - cl) + 0.9 * cl) * lit + n * (1 - smoothstep(-0.1, 0.08, lam))[..., None] * (1 - 0.8 * cl)
    rgb = rgb + np.array([0.10, 0.20, 0.42]) * ((1 - z) ** 3 * np.maximum(lam + 0.15, 0) * 0.9)[..., None]
    return u8(to_srgb(rgb) * (r2 < 1)[..., None])


def relief(z, x0, x1, y0, y1, width, exaggeration):
    """Shaded relief of height tiles as the archive delivers them; the sea by its flag, not by its height."""
    from pmtiles.reader import MmapSource, Reader
    n = gh.N
    out = np.zeros(((y1 - y0 + 1) * n, (x1 - x0 + 1) * n, 4), np.float32)
    with open(OUT / 'height.pmtiles', 'rb') as f:
        rd = Reader(MmapSource(f))
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                v = np.asarray(Image.open(io.BytesIO(rd.get(z, x, y))).convert('RGB')).astype(np.float32)
                h = v[..., 0] * 256 + v[..., 1] + v[..., 2] / 256 - 32768
                out[(y - y0) * n:(y - y0 + 1) * n, (x - x0) * n:(x - x0 + 1) * n] = np.dstack([h[1:-1, 2:] - h[1:-1, :-2], h[2:, 1:-1] - h[:-2, 1:-1], h[1:-1, 1:-1], v[1:-1, 1:-1, 2] % 2])[:n, :n]
    cell = 40075017 / (1 << z) / n * np.cos(np.arctan(np.sinh(np.pi * (1 - 2 * (y0 + (np.arange(out.shape[0]) + 0.5) / n) / (1 << z)))))[:, None]
    gx, gy = (out[..., i] / 2 / cell * exaggeration for i in (0, 1))
    light = np.clip((0.5 * gx + 0.5 * gy + 0.75) / np.sqrt(1 + gx * gx + gy * gy), 0, 1.4)
    ramp = lambda stops: np.dstack([np.interp(out[..., 2], [s[0] for s in stops], [s[1][i] for s in stops]) for i in range(3)])
    land = ramp([(-30, (150, 120, 150)), (0, (74, 116, 74)), (300, (124, 142, 84)), (1500, (160, 130, 90)), (4000, (226, 222, 216))])
    sea = ramp([(-8000, (8, 18, 46)), (-4000, (20, 48, 96)), (-200, (52, 104, 154)), (-20, (84, 146, 188)), (-1, (150, 196, 214)), (3, (196, 214, 210))])
    rgb = np.where(out[..., 3:] > 0, sea, land) * (0.3 + 0.95 * light)[..., None]
    k = width / rgb.shape[1]
    return np.clip(cv2.resize(rgb.astype(np.float32), None, fx=k, fy=k, interpolation=cv2.INTER_AREA), 0, 255).astype(np.uint8)


def preview(folder):
    folder.mkdir(parents=True, exist_ok=True)
    load = lambda f, mode='RGB': np.asarray(Image.open(OUT / f).convert(mode))
    Image.fromarray(relief(3, 0, 7, 0, 7, 1400, 25)).save(folder / 'relief-world.png')
    Image.fromarray(relief(6, *gh.Z6, 1400, 12)).save(folder / 'relief-region.png')
    x, y = (int(v) for v in gh.lonlat_tile(8.4, 55.3, 9))
    Image.fromarray(relief(9, x - 1, x + 1, y - 1, y + 1, 1400, 6)).save(folder / 'relief-fanoe.png')
    cl, nl = load('clouds.webp', 'L'), load('night.webp', 'L')
    days = {s: load(f'day-{s}.webp') for s, *_ in MONTHS.values()}
    sheet = lambda ims, cols: np.vstack([np.hstack(ims[i:i + cols]) for i in range(0, len(ims), cols)])
    Image.fromarray(sheet([area(d, 800, 400) for d in days.values()], 2)).save(folder / 'day.png')
    Image.fromarray(sheet([globe({'day': days[m], 'clouds': cl * k, 'night': nl}, *v, size=800) for m, k, v in
                           (('jul', 0, (10, 45)), ('jan', 0, (15, 62)), ('oct', 1, (-30, 15)), ('apr', 1, (120, 5)))], 2)).save(folder / 'globes.png')
    grey = lambda f: np.dstack([area(load(f, 'L'), 800, 400)] * 3)
    Image.fromarray(sheet([grey('water.webp'), grey('night.webp'), grey('clouds.webp'), grey('ice.webp'), area(load('moon.webp'), 800, 400), area(load('milkyway.webp'), 800, 400)], 2)).save(folder / 'layers.png')


STEPS = {'fetch': raw_files, 'height': gh.build, 'water': water, 'ice': ice, 'day': day, 'night': night, 'clouds': clouds, 'stars': stars, 'moon': moon, 'milkyway': milkyway}

if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('what', nargs='*', default=['all'], choices=[*STEPS, 'check', 'all'])
    ap.add_argument('--preview', type=Path, metavar='DIR', help='also write preview images there')
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    for name, step in STEPS.items():
        if name in args.what or 'all' in args.what:
            print(name, flush=True)
            step()
    write_meta()
    write_manifest()
    if args.preview:
        preview(args.preview)
    if 'check' in args.what or 'all' in args.what:
        check()
