"""Zoom pyramid of the land-cover raster (class id, field id, row direction)."""
from __future__ import annotations

import numpy as np

from .config import CLASS_ID as C


def halve(x, factor):
    """Lower zoom: the most frequent class of factor² pixels; roads, tracks and water count a little more, so that they stay connected.
    Field id and direction come from a pixel of the winning class."""
    h, w = x.shape[0] // factor, x.shape[1] // factor
    cells = x[:h * factor, :w * factor].reshape(h, factor, w, factor, 3).transpose(0, 2, 1, 3, 4).reshape(h, w, factor * factor, 3)
    c = cells[..., 0]
    weight = np.ones(256, np.float32)
    weight[[C['asphalt_road'], C['stream'], C['canal'], C['lake']]] = 1.7
    weight[[C['gravel_track'], C['dirt_path'], C['rail_ballast'], C['cobble']]] = 1.5
    best, out = np.zeros((h, w), np.float32), np.zeros((h, w), np.uint8)
    for k in np.unique(c):
        s = (c == k).sum(-1) * weight[k]
        m = s > best
        best[m], out[m] = s[m], k
    pick = (c == out[..., None]).argmax(-1)
    rest = np.take_along_axis(cells[..., 1:], pick[..., None, None], 2)[:, :, 0]
    return np.dstack([out, rest])


def pyramid(x, tx, ty):
    """Tiles 13 … 17 of one zoom-13 tile (8192 × 8192 × 3 at zoom 17) → {(z, x, y): bytes}"""
    from .tiles import encode_lossless
    out = {}
    for z in range(17, 12, -1):
        f = 1 << (17 - z)
        y = np.empty((8192 // f, 8192 // f, 3), np.uint8)
        for r in range(0, 8192, 1024):  # row by row, to keep the memory small
            y[r // f:(r + 1024) // f] = halve(x[r:r + 1024], f) if f > 1 else x[r:r + 1024]
        n = 1 << (z - 13)
        for j in range(n):
            for i in range(n):
                out[z, tx * n + i, ty * n + j] = encode_lossless(np.ascontiguousarray(y[j * 512:(j + 1) * 512, i * 512:(i + 1) * 512]))
    return out
