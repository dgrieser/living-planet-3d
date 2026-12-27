"""Rectify Skråfoto nadir blocks with the elevation model, in the renderer's Mercator tile grid."""
from functools import lru_cache

import cv2
import numpy as np
import shapely
from pmtiles.reader import MmapSource, Reader

from lp.geo import tile_lonlat
from lp.skraafoto import FANO, FRAME, OUT, atomic, heights, outline, views, webp


def tiles():
    a, b, c, d = FANO.tile_range(17)
    for y in range(c, d+1):
        for x in range(a, b+1):
            w, n = tile_lonlat(x, y, 17)
            e, s = tile_lonlat(x+1, y+1, 17)
            if outline().intersects(shapely.box(w, s, e, n)):
                yield x, y


@lru_cache
def ortho(z):
    with (FANO.out / f'ortho-{z-15}.pmtiles').open('rb') as f:
        return Reader(MmapSource(f))


def native(z, x, y):
    buf = ortho(z).get(z, x, y)
    return cv2.imdecode(np.frombuffer(buf, 'u1'), cv2.IMREAD_COLOR) if buf else None


def refine(base, x, y):
    """Fill a 1024² quadrant with the finest native ortho available at each location."""
    medium = native(18, x, y)
    if medium is not None:
        base[:] = cv2.resize(medium, (1024, 1024), interpolation=cv2.INTER_CUBIC)
    for v in range(2):
        for u in range(2):
            fine = native(19, x*2+u, y*2+v)
            if fine is not None:
                base[v*512:(v+1)*512, u*512:(u+1)*512] = fine


def detail(base, photo, weight):
    # Keep the existing orthophoto colour and broad lighting. Transfer the de-trended
    # spring detail, suppressing hard cast shadows and clipped highlights.
    def low(a):
        return cv2.blur(cv2.blur(a, (15, 15)), (15, 15)).astype('f')
    photo_low = low(photo)
    base_low = low(base)
    ratio = (photo.astype('f') + 28) / (photo_low + 28)
    confidence = np.clip(1.5 - np.abs(ratio.mean(axis=2) - 1)*2, 0, 1)
    w = (weight * confidence * .86)[..., None]
    target = base_low + (ratio.clip(.62, 1.48)-1)*(base_low+24)
    return (base + (target-base)*w).clip(0, 255).astype('u1')


def bake_tile(key):
    x, y = key
    root = OUT / 'ground'
    dest = root / f'17_{x}_{y}.webp'
    done = OUT / 'complete' / f'{x}_{y}'
    if done.exists():
        return True
    base = native(17, x, y)
    if base is None:
        return False
    # Interpolate the projection, not the image, between samples every 34 cm.
    # Work in double precision until image/window origins have been subtracted.
    u = (np.arange(512) + .5)/512
    a, b = np.meshgrid(x+u, y+u)
    e, n = FRAME.lonlat_to_utm(*tile_lonlat(a, b, 17))
    centre = [e.mean(), n.mean(), 4.]
    cam = next(views(centre, ['nadir'], 1400), None)
    if not cam:
        return False
    ground = heights('dtm', e, n)
    raised = heights('dsm', e, n) - ground
    q = cam.project(np.stack([e, n, ground], axis=-1))
    image, lo = cam.read(q.reshape(-1, 2))
    grid = (q-lo-.5).astype('f')
    # No leaning buildings or doubled crowns on the ground, or April tide line at sea.
    mask = np.minimum(np.clip((ground-.15)*1.5, 0, 1), np.clip(1.4-raised, 0, 1))
    mask[np.any((q < 2) | (q > cam.size-2), axis=-1)] = 0
    mask = cv2.blur(cv2.erode(mask, np.ones((7, 7), 'u1')), (7, 7))
    if mask.max() < .05:
        return False
    # Resolve the original ~10 cm pixels at z19. Process one quadrant at
    # a time, with an apron for the filter so quadrant edges stay continuous.
    result = np.empty((1024, 1024, 3), 'u1')
    for j in range(2):
        for i in range(2):
            a, b = max(0, i*256-5), max(0, j*256-5)
            region = np.s_[b:(j+1)*256+5, a:(i+1)*256+5]
            def expand(arr, interpolation=cv2.INTER_LINEAR):
                return cv2.resize(arr[region], None, fx=4, fy=4, interpolation=interpolation)
            photo = cv2.remap(image, expand(grid), None, cv2.INTER_CUBIC)
            core = np.s_[j*20:j*20+1024, i*20:i*20+1024]
            reference = expand(base, cv2.INTER_CUBIC)
            refine(reference[core], 2*x+i, 2*y+j)
            tile = detail(reference, photo, expand(mask))[core]
            for v in range(2):
                for u in range(2):
                    name = f'19_{4*x+2*i+u}_{4*y+2*j+v}.webp'
                    webp(root / name, tile[512*v:512*v+512, 512*u:512*u+512], 89)
            small = cv2.resize(tile, (512, 512), interpolation=cv2.INTER_AREA)
            result[512*j:512*j+512, 512*i:512*i+512] = small
            webp(root / f'18_{2*x+i}_{2*y+j}.webp', small, 91)
    webp(dest, cv2.resize(result, (512, 512), interpolation=cv2.INTER_AREA), 90)
    atomic(done, b'')
    return True
