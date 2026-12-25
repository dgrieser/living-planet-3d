"""Builds the cloud and city-light maps of Earth in public/textures from public-domain NASA data.

    python3 -I tools/texture-pipeline/build_earth.py SOURCES public/textures [clouds] [lights]

SOURCES holds
    cloud_combined_8192.tif       Blue Marble clouds (NASA, visibleearth.nasa.gov/images/57747)
    BlackMarble_2016_3km_geo.tif  Black Marble 2016 (NASA Earth Observatory, earthobservatory.nasa.gov/features/NightLights)
    etopo60.tif                   ETOPO 2022, 60 arc-seconds, ice surface (NOAA NCEI, doi:10.25921/fd45-gt74)

Written maps (2k and 4k, equirectangular, longitude 0 in the middle)
    *_earth_cover.webp    grey: how white the clouds are, without the ice sheets the original took for cloud
    *_earth_lights.webp   grey: square root of the light of the cities, terrain and moonlight removed

The other maps of Earth and the Moon are plain reductions of their sources (see the licence section of the README).
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, grey_opening

sys.path.insert(0, str(Path(__file__).parent))
from equirect import box, resize, save_grey_webp, smooth_poles  # noqa: E402

source, target = Path(sys.argv[1]), Path(sys.argv[2])
only = set(sys.argv[3:])


def wanted(name):
    return not only or name in only


def clouds():
    v = np.asarray(Image.open(source / 'cloud_combined_8192.tif').convert('L')).astype(np.float32) / 255
    h, w = v.shape
    # the last rows of the map are a grey filler
    for edge in (range(14, -1, -1), range(h - 15, h)):
        for y in edge:
            v[y] = v[y + 1] if y < h // 2 else v[y - 1]
    # The ice sheets were taken for cloud. Keep the weather on them, take away the even white.
    height = box(np.asarray(Image.open(source / 'etopo60.tif')).astype(np.float32), 5)
    lat = (.5 - (np.arange(height.shape[0]) + .5) / height.shape[0]) * 180
    sheet = np.clip(height / 900, 0, 1) * (lat < -64)[:, None]
    lon = ((np.arange(height.shape[1]) + .5) / height.shape[1] * 2 - 1) * 180
    green = np.clip(height / 1500, 0, 1) * ((lat > 60) & (lat < 83.5))[:, None] * ((lon > -56) & (lon < -22))[None, :]
    sheet = resize(gaussian_filter(np.maximum(sheet, green), 3), w)
    even = gaussian_filter(resize(v, 1024), (5, 14), mode=('nearest', 'wrap'))
    even = resize(even, w)
    veil = np.clip((v - even) * 1.6 + .10, 0, 1)
    v = np.clip(v + (np.minimum(veil, v) - v) * np.clip(sheet, 0, 1), 0, 1)
    for width, quality in ((4096, 78), (2048, 80)):
        save_grey_webp(target / f'{width // 1024}k_earth_cover.webp', smooth_poles(resize(v, width), 4), quality)


def lights():
    photo = Image.open(source / 'BlackMarble_2016_3km_geo.tif')
    rgb = np.asarray(photo)
    v = rgb.max(2).astype(np.float32) / 255
    # moonlit ground: everything wider than a city. Snow and salt flats have texture, hence the margin
    # (no moonlit ground is brighter than .3: what is brighter over a wide area is a metropolis)
    floor = np.minimum(gaussian_filter(grey_opening(v, size=(19, 19), mode='wrap'), 6), .3)
    floor *= 1 - np.clip((v - .55) / .25, 0, 1)
    warm = np.clip((rgb[..., 0].astype(np.float32) - rgb[..., 2]) / 255 * 6 + v * 1.6 - .15, 0, 1)
    glow = np.clip((v - floor * 1.15 - .055) / .93, 0, 1) * warm
    light = glow ** 2.2
    lat = (.5 - (np.arange(v.shape[0]) + .5) / v.shape[0]) * 180
    light[lat < -57] = 0
    for width, quality in ((4096, 82), (2048, 82)):
        save_grey_webp(target / f'{width // 1024}k_earth_lights.webp', np.sqrt(np.clip(resize(light, width), 0, 1)), quality)


for step in (lights, clouds):
    if wanted(step.__name__):
        step()
