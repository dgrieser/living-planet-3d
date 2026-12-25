"""Helpers for equirectangular maps, used by build_earth.py."""
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None


def resize(plane, width):
    """Lanczos in floating point, wrapping around the date line so that no seam appears there."""
    pad = 16
    h, w = plane.shape
    p = pad * w // width
    wide = np.concatenate([plane[:, -p:], plane, plane[:, :p]], 1).astype(np.float32)
    out = Image.fromarray(wide).resize((width + 2 * pad, width // 2), Image.LANCZOS)
    return np.asarray(out)[:, pad:-pad]


def box(plane, factor):
    h, w = plane.shape
    return plane.reshape(h // factor, factor, w // factor, factor).mean((1, 3), dtype=np.float32)


def smooth_poles(plane, rows):
    """At the poles a row of the map shrinks to a point: blend the last rows into their mean."""
    out = plane.copy()
    h = plane.shape[0]
    for i in range(rows):
        k = (1 - i / rows) ** 2
        for y in (i, h - 1 - i):
            out[y] = out[y] * (1 - k) + out[y].mean() * k
    return out


def eight_bit(v):
    return (np.clip(v, 0, 1) * 255 + .5).astype(np.uint8)


def save_grey_webp(path, plane, quality):
    with tempfile.TemporaryDirectory() as folder:
        png = Path(folder) / 'in.png'
        Image.fromarray(eight_bit(plane)).save(png, compress_level=1)
        subprocess.run(['cwebp', '-quiet', '-q', str(quality), '-m', '6', '-sns', '30', '-metadata', 'none',
                        str(png), '-o', str(path)], check=True)
    report(path)


def report(path):
    print(f'{Path(path).name}: {Path(path).stat().st_size / 1024:.0f} KB')
