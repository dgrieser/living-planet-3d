"""The country and the tidal flats around the Fanø box → around.pmtiles (zoom 10–12, encoding lp.tiles.encode_height).

    python steps/terrain_around.py [fanoe]

The open height tiles have the sea as a plain at height 0: no flats, no creeks, no tide. Here the ground of the whole Danish Wadden Sea
between Skallingen and Rømø is put together at about 22 m:

  land      Mapterhorn z12 (Danmarks Højdemodel)
  flats     satellite-derived intertidal model 2020 (from about −0.95 m DVR90 upwards)
  channels  what the satellite never saw dry: EMODnet soundings, reached gradually from the edge of the flats
  the box   the area's own dem_1m.tif, so that both agree where they meet

The third byte of a sample is no vegetation here but the share of sea floor (0 … 255): the client paints sand and mud there.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np
import rasterio
from pyproj import Transformer
from scipy import ndimage as ndi

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from global_height import MAPTERHORN, decode_terrarium, merc_lat  # noqa: E402
from lp.config import CACHE, area as get_area  # noqa: E402
from lp.fetch import fetch_all  # noqa: E402
from lp.tiles import HEIGHT_N as N, encode_height, write_pmtiles  # noqa: E402

Z = 12
#: zoom-10 tiles: 7.73 … 8.79° E, 54.98 … 55.78° N
X10, Y10 = (534, 536), (319, 322)
LOW = -0.95       # lowest ground the satellite model knows (m DVR90)
CELL = 21.7       # sample distance (m)
PAD = 8
EDGE = 30         # the baked sea floor is good up to this far inside the box (m); the photos end there
#: land won from the sea after 2020: corners (lon, lat), height as measured where it reaches into the box (m)
NEW_LAND = [
    # the east harbour of Esbjerg, outline from the Sentinel-2 mosaic of 2025
    ([(8.48093, 55.44829), (8.48393, 55.44937), (8.48908, 55.45141), (8.49449, 55.45482), (8.49964, 55.45384), (8.50119, 55.45238),
      (8.48248, 55.44396), (8.48093, 55.44386)], 4.9),
]


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blur(a, sigma):
    return cv2.GaussianBlur(a, (0, 0), sigma)


def carry_on(a):
    """Fills gaps with the nearest value."""
    i = ndi.distance_transform_edt(~np.isfinite(a), return_distances=False, return_indices=True)
    return a[tuple(i)]


def grid():
    """Corner-registered samples of the block with a margin: lon, lat, and the fractional tile coordinates."""
    x0, y0 = X10[0] << 2, Y10[0] << 2
    w, h = ((X10[1] - X10[0] + 1) << 2) * N, ((Y10[1] - Y10[0] + 1) << 2) * N
    tx = x0 + np.arange(-PAD, w + PAD + 1) / N
    ty = y0 + np.arange(-PAD, h + PAD + 1) / N
    return tx / 2 ** Z * 360 - 180, merc_lat(ty / 2 ** Z), tx, ty


def sample(path, lon, lat, valid=None, resampling=cv2.INTER_LINEAR):
    """A geographic raster at lon[cols], lat[rows]; NaN where most of a sample has no data."""
    with rasterio.open(path) as d:
        a = d.read(1).astype(np.float32)
        c = (lon - d.bounds.left) / d.res[0] - 0.5
        r = (d.bounds.top - lat) / d.res[1] - 0.5
    ok = np.isfinite(a) & (a > -9000)
    if valid is not None:
        ok &= valid(a)
    mx, my = np.meshgrid(c.astype(np.float32), r.astype(np.float32))
    k = cv2.remap(ok.astype(np.float32), mx, my, cv2.INTER_LINEAR, borderValue=0)
    v = cv2.remap(np.where(ok, a, 0).astype(np.float32), mx, my, cv2.INTER_LINEAR, borderValue=0)
    return np.where(k > 0.5, v / np.maximum(k, 1e-3), np.nan).astype(np.float32)


def country(tx, ty):
    """Mapterhorn at the samples: heights, exactly 0 at sea."""
    x0, x1, y0, y1 = int(tx[0]), int(tx[-1]), int(ty[0]), int(ty[-1])
    keys = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    files = fetch_all([dict(url=MAPTERHORN.format(z=Z, x=x, y=y), dest=CACHE / f'fanoe/around/mapterhorn/{Z}-{x}-{y}.webp', ok404=True) for x, y in keys], 8)
    a = np.zeros(((y1 - y0 + 1) * 512, (x1 - x0 + 1) * 512), np.float32)
    for (x, y), f in zip(keys, files):
        if f is not None:
            a[(y - y0) * 512:(y - y0 + 1) * 512, (x - x0) * 512:(x - x0 + 1) * 512] = decode_terrarium(Path(f).read_bytes())
    a = cv2.blur(a, (2, 2), anchor=(0, 0))   # 512 pixels → 256 samples per tile
    mx, my = np.meshgrid(((tx - x0) * 512 - 1).astype(np.float32), ((ty - y0) * 512 - 1).astype(np.float32))
    return cv2.remap(a, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def inside_box(area, lon, lat):
    """How far inside the box a place lies (m), negative outside."""
    w, s, e, n = area.bbox_lonlat()
    k = 111320 * np.cos(np.radians(lat))
    return np.minimum(np.minimum(lon - w, e - lon) * k, np.minimum(lat - s, n - lat) * 111320)


def own_ground(area, lon, lat):
    """dem_1m.tif averaged to the samples, and how far inside the box a sample lies (m)."""
    with rasterio.open(CACHE / area.id / 'dem_1m.tif') as d:
        f = 8
        a = d.read(1, out_shape=(d.height // f, d.width // f), resampling=rasterio.enums.Resampling.average)
        b = d.bounds
    e, n = np.meshgrid(b.left + (np.arange(a.shape[1]) + 0.5) * f, b.top - (np.arange(a.shape[0]) + 0.5) * f)
    # the raster lies askew to the box: only what is inside the box counts
    ok = (inside_box(area, *Transformer.from_crs(area.epsg, 4326, always_xy=True).transform(e, n)) > EDGE - f).astype(np.float32)
    a = blur(np.where(ok > 0, a, 0).astype(np.float32), 1.2) / np.maximum(blur(ok, 1.2), 1e-3)
    glon, glat = np.meshgrid(lon, lat)
    e, n = Transformer.from_crs(4326, area.epsg, always_xy=True).transform(glon, glat)
    v = cv2.remap(a, ((e - b.left) / f - 0.5).astype(np.float32), ((b.top - n) / f - 0.5).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
    return v, inside_box(area, glon, glat).astype(np.float32)


def high_banks(flats, dry, sea):
    """The satellite model also has gaps where a bank is too high for the tide of its pictures: gaps with a high rim go up, not down.
    Fills them in `flats` and marks them in `dry`."""
    count, label = cv2.connectedComponents((sea & ~dry).astype(np.uint8), connectivity=4)
    rim = dry & (cv2.dilate(label.astype(np.float32), np.ones((3, 3), np.uint8)) > 0)
    owner = cv2.dilate(label.astype(np.float32), np.ones((3, 3), np.uint8)).astype(np.int32)[rim]
    n = np.bincount(owner, minlength=count)
    level = np.bincount(owner, flats[rim], minlength=count) / np.maximum(n, 1)
    high = (n > 0) & (level > np.where(np.bincount(label.ravel(), minlength=count) > 40, -0.3, -0.75))
    high[0] = False
    gap = high[label]
    d = cv2.distanceTransform(gap.astype(np.uint8), cv2.DIST_L2, 5)
    dry |= gap
    return np.where(gap, blur(carry_on(np.where(gap, np.nan, np.where(dry, flats, np.nan))), 2) + 0.7 * (1 - np.exp(-d / 12)), flats)


def compose(area):
    lon, lat, tx, ty = grid()
    raw = CACHE / area.id
    shift = sample(raw / 'geoid/dk_sdfi_dklat_2023.tif', lon, lat) - sample(raw / 'geoid/dk_sdfi_dvr90_2023.tif', lon, lat)
    # lowest astronomical tide is not known on land: carry the coast's value on
    shift = blur(carry_on(shift), 40)
    land = country(tx, ty)
    flats = sample(raw / 'bathy_intertidal.tif', lon, lat) + shift
    deep = sample(raw / 'bathy_emodnet.tif', lon, lat) + shift
    # the sea: connected areas of exactly 0, not the odd flat field in a polder
    _, label, stats, _ = cv2.connectedComponentsWithStats((np.abs(land) < 0.02).astype(np.uint8), connectivity=4)
    sea = (stats[label, cv2.CC_STAT_AREA] > 3000) & (label > 0)
    # what the satellite saw dry; single cells are noise
    dry = sea & np.isfinite(flats) & (flats > LOW - 0.1)
    dry &= cv2.morphologyEx(dry.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
    flats = high_banks(flats, dry, sea)
    # beds: from the edge of the flats down to the soundings
    firm = dry | ~sea
    d = cv2.distanceTransform((~firm).astype(np.uint8), cv2.DIST_L2, 5) * CELL
    deep = carry_on(np.where(sea, deep, np.nan))
    wide = blur(deep, 10)   # without the survey's stripes on the open coast
    calm = smoothstep(900, 2500, d)
    deep = deep * (1 - calm) + wide * calm
    k = smoothstep(20, 260, d)
    bed = (LOW - 0.12 - 0.012 * np.minimum(d, 120)) * (1 - k) + np.minimum(deep, LOW - 0.35) * k
    h = np.where(dry, flats, np.where(sea, bed, land)).astype(np.float32)
    soft = blur(h, 0.7)
    h = np.where(sea | (land < 3), soft, h)    # coast lines without stairs
    own, inside = own_ground(area, lon, lat)
    # what differs on the border at sea fades out over 2 km
    core = inside > EDGE
    rest = blur(carry_on(np.where(core, own - h, np.nan)), 3) * (1 - smoothstep(0, 2000, EDGE - inside))
    h = np.where(core, own, np.where(sea, h + np.clip(rest, -3, 3), h)).astype(np.float32)
    share = np.where(sea, 1.0, 0.0).astype(np.float32)
    for corners, level in NEW_LAND:
        at = np.array([(np.interp(x, lon, np.arange(len(lon))), np.interp(-y, -lat, np.arange(len(lat)))) for x, y in corners])
        grown = cv2.fillPoly(np.zeros(h.shape, np.uint8), [np.round(at * 16).astype(np.int32)], 255, cv2.LINE_AA, 4).astype(np.float32) / 255
        grown[core] = 0
        h, share = h + (np.maximum(h, level) - h) * grown, share * (1 - grown)
    share = np.clip(blur(share, 0.8), 0, 1)
    np.save(CACHE / area.id / 'around/heights.npy', h)
    print('sea', f'{sea.mean():.2f}', 'fell dry', f'{dry.mean():.2f}', 'heights', f'{h.min():.1f} … {h.max():.1f} m', 'LAT − DVR90', f'{shift.min():.2f} … {shift.max():.2f}')
    return h, share


def half(a):
    """Every second sample of a [1 2 1] mean."""
    k = np.array([0.25, 0.5, 0.25], np.float32)
    return cv2.sepFilter2D(a, -1, k, k)[::2, ::2]


def main(area_id='fanoe'):
    area = get_area(area_id)
    h, share = compose(area)
    tiles, pad = {}, PAD
    for z in range(Z, 9, -1):
        s = z - 10
        for y in range(Y10[0] << s, (Y10[1] + 1) << s):
            for x in range(X10[0] << s, (X10[1] + 1) << s):
                r, c = pad + (y - (Y10[0] << s)) * N, pad + (x - (X10[0] << s)) * N
                cut = np.s_[r - 1:r + N + 2, c - 1:c + N + 2]
                tiles[z, x, y] = encode_height(h[cut], share[cut] * 63.75)
        h, share, pad = half(h), half(share), pad // 2
    n = 2 ** 10
    bounds = (X10[0] / n * 360 - 180, float(merc_lat((Y10[1] + 1) / n)), (X10[1] + 1) / n * 360 - 180, float(merc_lat(Y10[0] / n)))
    size = write_pmtiles(area.out / 'around.pmtiles', tiles, bounds, {'name': f'{area_id} surroundings', 'encoding': 'lp.tiles.encode_height', 'third': 'share of sea floor'})
    meta = json.loads((area.out / 'height.meta.json').read_text())
    meta['around'] = {'file': 'around.pmtiles', 'zoom': [10, Z], 'x10': X10, 'y10': Y10}
    if not any('Mapterhorn' in s['name'] for s in meta['sources']):
        meta['sources'].append({'name': 'Mapterhorn z12 (land around the box)', 'licence': 'per source, open', 'attribution': 'Mapterhorn, mapterhorn.com/attribution', 'date': '2026'})
    (area.out / 'height.meta.json').write_text(json.dumps(meta, indent=1, ensure_ascii=False) + '\n')
    print(len(tiles), 'tiles', f'{size / 1e6:.1f} MB')


if __name__ == '__main__':
    main(*sys.argv[1:2])
