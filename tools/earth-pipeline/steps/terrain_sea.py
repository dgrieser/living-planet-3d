"""The sea floor of the Fanø box: what LiDAR cannot see → dem_1m.tif (land heights of terrain.py + sea floor).

LiDAR stops at the water line, soundings (EMODnet) are 100 m apart and striped, the satellite model of the tidal flats has 20 m
cells. The near-infrared orthophoto, flown at low tide, knows the rest: water is black, everything that fell dry is not. So

  flats      height of the satellite model, smooth, tied to the LiDAR land at its edge, plus fine relief from the brightness of the
             sand (higher ground drains first and is brighter): ridges, mussel beds, ripples of the banks
  creeks     every dark thread of the photo is cut into the flat, deeper with the distance to its banks
  channels   soundings, reached gradually from the low-water line
  open sea   the mean profile of the soundings across the coast (this removes the survey stripes) and the breaker bars

Low water of the photo ≈ −0.9 m DVR90 (mean low water at Esbjerg).
"""
from __future__ import annotations

import cv2
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.windows import Window
from scipy import ndimage as ndi

LOW_WATER = -0.9
COARSE = 8


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blur(a, sigma):
    return cv2.GaussianBlur(a, (0, 0), sigma)


def photo(g, step=1):
    """Near infrared 0 … 255 on the grid (NaN where the photo has no data)."""
    with rasterio.open(g.path('terrain/cir1m.tif')) as d:
        w = Window(int(g.e0 - d.bounds.left), int(d.bounds.top - g.n1), g.w, g.h)
        a = d.read(window=w, out_shape=(3, g.h // step, g.w // step), resampling=Resampling.average if step > 1 else Resampling.nearest)
    void = ((a <= 1).all(0) | (a >= 254).all(0)).astype(np.uint8)
    void = cv2.dilate(cv2.morphologyEx(void, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8)), np.ones((41 // step | 1,) * 2, np.uint8))
    n = a[0].astype(np.float32)
    n[void > 0] = np.nan
    return n


def wetness(n, deep):
    """1 = open water in the photo, 0 = dry or merely wet ground. Silt makes the water of the big channels as bright as wet mud:
    where the soundings are deep, only bright sand counts as dry."""
    silt = smoothstep(-2.5, -5, deep)
    n = np.nan_to_num(n, nan=0)
    ships = cv2.morphologyEx(n, cv2.MORPH_OPEN, np.ones((61, 61), np.uint8)) if n.shape[1] > 6000 else n   # buoys and ships in the channel
    n = blur(n * (1 - silt) + ships * silt, 0.9)
    return smoothstep(50 + 42 * silt, 40 + 30 * silt, n)


class SeaFloor:
    """Everything slow or wide, worked out once on 8 m cells."""

    def __init__(self, g, log):
        self.g = g
        c = COARSE
        with rasterio.open(g.path('terrain/land_1m.tif')) as d:
            land = d.read(1, out_shape=(g.h // c, g.w // c), resampling=Resampling.nearest)
        land = np.where(land < -9000, np.nan, land).astype(np.float32)
        inter, emod = self.model('seabed_intertidal_dvr90.tif', land.shape), self.model('seabed_emodnet_dvr90.tif', land.shape)
        # soundings: gaps closed, survey noise gone
        emod = self.spread(emod, (10, 60, 300))
        nir = photo(g, c)
        void = np.isnan(nir)
        wet = np.where(void, ~(inter > -0.85), wetness(nir, emod) > 0.5)
        sea = np.isnan(land)
        # flats: satellite model where the photo says dry; the low part of the LiDAR land ties the edge
        dry = sea & ~wet
        flat = np.where(dry & np.isfinite(inter), np.clip(inter, LOW_WATER + 0.05, 1.0), np.nan)
        low = ~sea & (land < 1.3)
        flat[low] = land[low]
        self.flat = self.spread(flat, (4, 12, 50, 200))
        self.wet = blur(wet.astype(np.float32), 1.5)
        firm = (dry | (~sea & np.isfinite(land))).astype(np.uint8)
        off = cv2.distanceTransform(1 - firm, cv2.DIST_L2, 5) * c
        # open sea west of the island: mean profile across the coast + the wide deviations from it
        yy, xx = np.mgrid[:land.shape[0], :land.shape[1]]
        first = np.where((~sea).any(1), (~sea & (xx > 60)).argmax(1), 0)
        west = np.zeros_like(sea)
        south = int((g.n1 - 6148200) / c)
        for r in range(south, land.shape[0]):
            west[r, :first[r]] = True
        west &= sea
        w = blur(west.astype(np.float32), 25)
        bins = np.minimum(off / 50, 200).astype(int)
        prof = np.array([np.median(emod[west & (bins == b)]) if (west & (bins == b)).sum() > 200 else np.nan for b in range(201)])
        ok = np.isfinite(prof)
        prof = np.interp(np.arange(201), np.arange(201)[ok], prof[ok])
        prof = np.minimum.accumulate(ndi.gaussian_filter1d(prof, 3))
        mean = np.interp(off / 50, np.arange(201), prof).astype(np.float32)
        rest = self.spread(np.where(west, emod - mean, np.nan), (60, 150, 400))
        smooth = mean + rest * smoothstep(300, 1500, off)
        self.deep = (emod * (1 - w) + smooth * w).astype(np.float32)
        self.west = w
        self.off = off.astype(np.float32)
        log('sea floor: soundings', f'{np.nanmin(self.deep):.1f} m,', 'open-sea profile at 200/600/1500 m', *(f'{np.interp(x / 50, np.arange(201), prof):.1f}' for x in (200, 600, 1500)))

    def model(self, name, shape):
        with rasterio.open(self.g.path(name)) as d:
            a = d.read(1)
            k = (int((d.bounds.left - self.g.e0) / COARSE), int((self.g.n1 - d.bounds.top) / COARSE))
            s = d.res[0] / COARSE
        m = np.array([[1 / s, 0, -k[0] / s - 0.5 + 0.5 / s], [0, 1 / s, -k[1] / s - 0.5 + 0.5 / s]], np.float32)
        ok = np.isfinite(a).astype(np.float32)
        size = (shape[1], shape[0])
        flags = cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP
        v = cv2.warpAffine(np.nan_to_num(a), m, size, flags=flags)
        k = cv2.warpAffine(ok, m, size, flags=flags)
        return np.where(k > 0.5, v / np.maximum(k, 1e-3), np.nan).astype(np.float32)

    @staticmethod
    def spread(a, sigmas):
        """Smooth `a` and extend it over its gaps: normalised blurs, the narrow ones win."""
        ok = np.isfinite(a).astype(np.float32)
        v = np.nan_to_num(a)
        out = np.full(a.shape, float(np.nanmean(a)), np.float32)
        for s in reversed(sigmas):
            f = 4 if s > 40 else 1   # wide blurs on a coarser grid
            size = (a.shape[1] // f, a.shape[0] // f)
            k = blur(cv2.resize(ok, size, interpolation=cv2.INTER_AREA), s / f)
            x = blur(cv2.resize(v, size, interpolation=cv2.INTER_AREA), s / f)
            k, x = (cv2.resize(q, (a.shape[1], a.shape[0]), interpolation=cv2.INTER_LINEAR) for q in (k, x))
            t = smoothstep(0.02, 0.3, k)
            out = out * (1 - t) + x / np.maximum(k, 1e-4) * t
        return out

    def part(self, a, g):
        """Rows of a coarse raster on the 1 m grid g."""
        c = COARSE
        r0 = (self.g.n1 - g.n1) / c
        m = np.array([[1 / c, 0, 0.5 / c - 0.5], [0, 1 / c, r0 + 0.5 / c - 0.5]], np.float32)
        return cv2.warpAffine(a, m, (g.w, g.h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)

    def fill(self, g, land, noise):
        """land (NaN = sea) of the strip g → heights without gaps. noise(scale, seed) → −1 … 1."""
        sea = np.isnan(land)
        n = photo(g)
        void = np.isnan(n)
        n = np.nan_to_num(n)
        flat, deep, off, west, wide = (self.part(a, g) for a in (self.flat, self.deep, self.off, self.west, self.wet))
        wet = wetness(n, deep)
        wet = np.where(void, smoothstep(0.35, 0.65, wide), wet)
        # flats: fine relief from the brightness
        s = blur(n, 1.5)
        relief = np.clip((s - blur(s, 22)) * 0.008, -0.14, 0.16) + np.clip((blur(s, 22) - blur(s, 90)) * 0.004, -0.15, 0.15)
        dry = np.clip(flat + relief * (1 - np.clip(void, 0, 1)) + 0.012 * noise(3, 5), LOW_WATER - 0.05, 1.4)
        # water: distance to the nearest ground that fell dry (quays do not count: basins are deep at the wall)
        bank = (sea & (wet < 0.5)) | (~sea & (np.nan_to_num(land) < 1.6))
        d = cv2.distanceTransform((~bank).astype(np.uint8), cv2.DIST_L2, 5)
        cut = np.minimum(flat, 0.2) - 0.16 - 0.085 * d
        cut = np.maximum(np.minimum(cut, LOW_WATER + 0.55), np.minimum(deep, -2.5))
        k = smoothstep(15, 140, d)
        bed = cut * (1 - k) + np.minimum(deep, LOW_WATER - 0.35) * k
        # breaker bars parallel to the beach
        wave = 110 * noise(900, 11) + 25 * noise(160, 12)
        bars = sum(h * np.exp(-((off + wave * f - x) / b) ** 2) for x, b, h, f in ((130, 32, 0.45, 0.4), (330, 55, 0.8, 0.8), (640, 90, 0.9, 1.0)))
        bed = np.minimum(bed + bars * west * smoothstep(40, 90, d), np.maximum(bed, LOW_WATER - 0.1))
        bed += 0.03 * noise(14, 7) * smoothstep(4, 30, d)
        floor = dry * (1 - wet) + np.minimum(bed, dry) * wet
        # soft foot at the LiDAR edge: no step where the beach meets the flat
        edge = cv2.distanceTransform(sea.astype(np.uint8), cv2.DIST_L2, 5)
        near = np.where(sea, 0, np.nan_to_num(land)).astype(np.float32)
        gentle = ~sea & (near < 1.0)
        w = blur(gentle.astype(np.float32), 6)
        level = blur(np.where(gentle, near, 0).astype(np.float32), 6) / np.maximum(w, 1e-3)
        t = (1 - smoothstep(1, 14, edge)) * smoothstep(0.02, 0.2, w) * (1 - wet * 0.8)
        floor = floor * (1 - t) + np.minimum(level, floor + 0.6) * t
        return np.where(sea, floor, land).astype(np.float32)
