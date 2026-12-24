"""Web-mercator raster tiles: sampling grids, encodings and the PMTiles archives.

height  – 259 × 259 lossless WebP RGB per tile: a 257 × 257 grid registered on the tile corners (sample i at i/256 of
          the tile, so neighbours share their edge samples exactly) plus one sample of border on every side.
          H = (R·256 + G)/32 − 100 metres (3 cm steps, −100 … 1948 m); B = vegetation height above ground in 0.25 m.
classes – 512 × 512 lossless WebP RGB, pixel-centred: R = class id, G = field id (hash, crops) or 0,
          B = row direction of the field, 0 … 255 → 0 … 180° clockwise from north.
ortho   – 512 × 512 WebP (lossy) RGB, pixel-centred, sRGB.
"""
from __future__ import annotations

import io
from pathlib import Path

import numpy as np
from PIL import Image
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import Writer

from .geo import lonlat_tile, tile_lonlat  # noqa: F401  (re-exported for the steps)

HEIGHT_N = 256
H_OFFSET = 100.0
H_SCALE = 32.0


def height_grid(x, y, z):
    """lon, lat (259 × 259) of a height tile's samples, border included."""
    t = np.arange(-1, HEIGHT_N + 2) / HEIGHT_N
    gx, gy = np.meshgrid(x + t, y + t)
    return tile_lonlat(gx, gy, z)


def pixel_grid(x, y, z, size=512):
    """lon, lat (size × size) of pixel centres."""
    t = (np.arange(size) + 0.5) / size
    gx, gy = np.meshgrid(x + t, y + t)
    return tile_lonlat(gx, gy, z)


def encode_height(h: np.ndarray, veg: np.ndarray | None = None) -> bytes:
    if h.shape != (HEIGHT_N + 3, HEIGHT_N + 3):
        raise ValueError(f'height tile must be 259 × 259, got {h.shape}')
    if not np.isfinite(h).all():
        raise ValueError('height tile contains gaps')
    v = np.clip(np.round((h + H_OFFSET) * H_SCALE), 0, 65535).astype(np.uint16)
    b = np.zeros_like(h) if veg is None else np.clip(np.round(np.nan_to_num(veg) * 4), 0, 255)
    return encode_lossless(np.dstack([v >> 8, v & 255, b]).astype(np.uint8))


def encode_lossless(rgb: np.ndarray) -> bytes:
    out = io.BytesIO()
    Image.fromarray(rgb, 'RGB' if rgb.ndim == 3 else 'L').save(out, 'WEBP', lossless=True, quality=90, method=5, exact=True)
    return out.getvalue()


def encode_photo(rgb: np.ndarray, quality=62) -> bytes:
    out = io.BytesIO()
    Image.fromarray(rgb, 'RGB').save(out, 'WEBP', quality=quality, method=5)
    return out.getvalue()


def write_pmtiles(path, tiles: dict[tuple[int, int, int], bytes], bounds, meta: dict) -> int:
    """tiles: {(z, x, y): bytes}; bounds: W, S, E, N. Missing tiles simply are not in the archive – the client
    falls back to the parent. Keep every file under 50 MB (split by zoom range if needed)."""
    keys = sorted(tiles, key=lambda k: zxy_to_tileid(*k))
    zs = [k[0] for k in keys]
    w, s, e, n = bounds
    with open(path, 'wb') as f:
        writer = Writer(f)
        for k in keys:
            writer.write_tile(zxy_to_tileid(*k), tiles[k])
        writer.finalize({
            'tile_type': TileType.WEBP, 'tile_compression': Compression.NONE,
            'min_zoom': min(zs), 'max_zoom': max(zs),
            'min_lon_e7': int(w * 1e7), 'min_lat_e7': int(s * 1e7), 'max_lon_e7': int(e * 1e7), 'max_lat_e7': int(n * 1e7),
            'center_zoom': min(zs), 'center_lon_e7': int((w + e) * 5e6), 'center_lat_e7': int((s + n) * 5e6),
        }, meta)
    return Path(path).stat().st_size
