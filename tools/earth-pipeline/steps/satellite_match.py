"""satellite.webp: what the satellite's colours mean inside an area → the land around it gets the colours and the seasons of the aerial photo.

    python steps/satellite_match.py luebbecke|fanoe

Around the baked box the client shows the live Sentinel-2 mosaic, darker and greener than the aerial photos and without seasons: the box
stood out as a square. Inside the box both pictures and the land cover are known, so every satellite colour can be looked up: which kinds of
land look like that, and what colour does the aerial photo show there. The result is a small cube over the satellite's sRGB colour.

  satellite.webp   256 × 33 pixels, lossless.
                   rows 0 … 31: the cube. x = red + 16 · blue, y = green, 0 … 15 = sRGB 0 … 176.
                   upper half: colour of the aerial photo (sRGB) · lower half: share of open grass and crops, woods, heath and marsh (the rest is
                   built up, sand and water)
                   row 32: what is left between the two pictures along the border of the box, 128 = nothing (photo ÷ cube, linear). 64 places
                   each on the north and south side (from the west), the west and east side (from the north). A town and a heath can have the
                   same colour for the satellite; on the border it is known which of them it is.

Nothing of the mosaic itself is stored. Reads the finished archives at zoom 14 and the mosaic's tiles of the box (cache).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np
from pmtiles.reader import MmapSource, Reader
from scipy import ndimage as ndi

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import config  # noqa: E402
from lp.fetch import fetch_all  # noqa: E402
from lp.tiles import encode_lossless  # noqa: E402

MOSAIC = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg'
ZOOM = 14
CUBE = 16
TOP = 176          # sRGB value of the last cell: land is rarely brighter
PLACES = 64        # along each side of the box
STRIP = 128        # samples from the border inwards that are compared there: 0.7 to 0.8 km


def linear(v):
    v = np.asarray(v, np.float32) / 255
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def srgb(v):
    v = np.clip(v, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055) * 255


#: class ids of the three kinds of land that change with the seasons; the rest is built up, sand or water
KINDS = [(10, 11, 12, 13, 15, 20, 21, 22, 23, 24, 25, 26, 27), (30, 31, 32, 34), (33, 40, 41, 42, 47, 48, 49)]
WATER = (0, 45, 46, 50, 51, 52, 53)


def read(path, z, x, y, flags=cv2.IMREAD_COLOR):
    with open(path, 'rb') as f:
        data = Reader(MmapSource(f)).get(z, x, y)
    return None if not data else cv2.imdecode(np.frombuffer(data, np.uint8), flags)


def border_gain(rim, box, cube, mean):
    """Aerial photo ÷ what the cube makes of the satellite's picture along the four sides of the box, [side, place, rgb]."""
    x0, x1, y0, y1 = box
    sums = np.zeros((4, PLACES, 7))
    for (x, y), (s, a, ok) in rim.items():
        q = np.clip(s.astype(np.float32) / TOP * (CUBE - 1), 0, CUBE - 1)
        look = np.dstack([ndi.map_coordinates(cube[..., k], [q[..., 1], q[..., 2], q[..., 0]], order=1) for k in range(3)])
        v = np.dstack([a, look, np.ones(ok.shape)]) * ok[..., None]
        row, col = np.mgrid[0:256, 0:256]
        across = (((x - x0) * 256 + col) * PLACES // ((x1 - x0 + 1) * 256), ((y - y0) * 256 + row) * PLACES // ((y1 - y0 + 1) * 256))
        for side, (here, near, place) in enumerate([(y == y0, row < STRIP, across[0]), (y == y1, row >= 256 - STRIP, across[0]),
                                                    (x == x0, col < STRIP, across[1]), (x == x1, col >= 256 - STRIP, across[1])]):
            if here:
                for k in range(7):
                    sums[side, :, k] += np.bincount(place[near], v[near][:, k], PLACES)
    sums = ndi.gaussian_filter1d(sums, 1.2, axis=1, mode='nearest')
    # where there is little land the pictures count as equal
    prior = 1500 * mean
    return np.clip((sums[..., :3] + prior) / (sums[..., 3:6] + prior), 0.5, 1.9)


def main(area_id):
    area = config.area(area_id)
    x0, x1, y0, y1 = area.tile_range(ZOOM)
    index = json.loads((area.out / 'ortho.json').read_text())['files']
    ortho = area.out / next(f['file'] for f in index if str(ZOOM) in f['zooms'])
    keys = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    # the mosaic has 256 px tiles: zoom 14 is one sample per 5.5 m, its real resolution is 10 m
    files = fetch_all([dict(url=MOSAIC.format(z=ZOOM, x=x, y=y), dest=config.CACHE / area_id / f'mosaic/{ZOOM}-{x}-{y}.jpg') for x, y in keys], 6)
    sat, air, kind = [], [], []
    rim = {}
    for (x, y), f in zip(keys, files):
        s = cv2.imread(str(f))
        p = read(ortho, ZOOM, x, y)
        c = read(area.out / 'class.pmtiles', ZOOM, x, y, cv2.IMREAD_UNCHANGED)
        if s is None or p is None or c is None:
            continue
        cls = c[..., 2]
        g = np.dstack([cv2.resize(np.isin(cls, ids).astype(np.float32), (256, 256), interpolation=cv2.INTER_AREA) for ids in KINDS])
        land = cv2.resize((~np.isin(cls, WATER)).astype(np.float32), (256, 256), interpolation=cv2.INTER_AREA)
        a = cv2.resize(linear(p[..., ::-1]).astype(np.float32), (256, 256), interpolation=cv2.INTER_AREA)
        # both as sharp as the satellite sees
        a = cv2.GaussianBlur(a, (0, 0), 0.8)
        ok = land > 0.95
        if x in (x0, x1) or y in (y0, y1):
            rim[x, y] = s[..., ::-1], a, ok
        sat.append(s[..., ::-1][ok])
        air.append(a[ok])
        kind.append(g[ok])
    sat, air, kind = np.concatenate(sat), np.concatenate(air), np.concatenate(kind)
    print(area_id, f'{len(sat) / 1e6:.1f} M samples; mosaic mean', np.round(srgb(linear(sat).mean(0))), 'aerial photo', np.round(srgb(air.mean(0))))
    # sums per cell of the cube, then smoothed: cells without samples take over from their neighbours
    q = np.clip(sat / TOP * (CUBE - 1), 0, CUBE - 1)
    i = np.round(q).astype(int)
    flat = (i[:, 1] * CUBE + i[:, 2]) * CUBE + i[:, 0]     # green, blue, red
    values = np.concatenate([air, kind], 1)
    n = np.bincount(flat, minlength=CUBE ** 3).reshape(CUBE, CUBE, CUBE).astype(np.float64)
    sums = np.stack([np.bincount(flat, values[:, k], CUBE ** 3).reshape(CUBE, CUBE, CUBE) for k in range(6)], -1)
    # where nothing is known: the satellite's own colour, shifted like all others
    axis = linear(np.arange(CUBE) / (CUBE - 1) * TOP)
    own = np.stack(np.meshgrid(axis, axis, axis, indexing='ij'), -1)[..., [2, 0, 1]]     # [green, blue, red] → red, green, blue
    gain = air.mean(0) / linear(sat).mean(0)
    out = np.concatenate([own * gain, np.zeros((CUBE, CUBE, CUBE, 3))], -1)
    for sigma in (4, 2, 1, 0.55):
        w = ndi.gaussian_filter(n, sigma, mode='constant')
        v = np.stack([ndi.gaussian_filter(sums[..., k], sigma, mode='constant') for k in range(6)], -1) / np.maximum(w, 1e-9)[..., None]
        t = np.clip(w / (3 * sigma), 0, 1)[..., None]
        out = out * (1 - t) + v * t
    # means of many places are paler than the places: give the contrast back
    look = lambda a: a[i[:, 1], i[:, 2], i[:, 0]]
    mean = air.mean(0)
    stretch = np.sqrt(np.clip((air - mean).std(0) / (look(out[..., :3]) - mean).std(0), 1, 4))
    out[..., :3] = np.maximum(mean + (out[..., :3] - mean) * stretch, out[..., :3] * 0.35)
    colour, share = srgb(out[..., :3]), out[..., 3:] * 255
    border = border_gain(rim, (x0, x1, y0, y1), out[..., :3], mean)
    print('left along the border', *(f'{side} {border[k].min():.2f} … {border[k].max():.2f}' for k, side in enumerate('NSWE')))
    image = np.concatenate([np.concatenate([colour, share], 0).reshape(CUBE * 2, CUBE * CUBE, 3), border.reshape(1, -1, 3) * 128], 0)
    (area.out / 'satellite.webp').write_bytes(encode_lossless(np.clip(np.round(image), 0, 255).astype(np.uint8)))
    # how well it does
    before, after = np.abs(linear(sat) - air).mean(), np.abs(look(out[..., :3]) - air).mean()
    print(f'mean difference to the aerial photo {before:.4f} → {after:.4f}; contrast ×', np.round(stretch, 2), 'shares', np.round(kind.mean(0), 2), 'recognised', np.round([np.corrcoef(look(out[..., 3 + k][..., None])[:, 0], kind[:, k])[0, 1] for k in range(3)], 2))


if __name__ == '__main__':
    main(sys.argv[1])
