#!/usr/bin/env python3
"""Turn NASA's Deep Star Maps into the Milky Way background of src/lib/sky.js.

usage: build_milkyway.py milkyway_2020_8k.exr outdir
needs: numpy, scipy, Pillow, OpenEXR; about 2 GB of memory and a minute

Source: https://svs.gsfc.nasa.gov/4851 (NASA/Goddard Space Flight Center Scientific Visualization
Studio, Gaia DR2: ESA/Gaia/DPAC) - the summed light of 1.7 billion faint stars in linear light,
J2000 equatorial coordinates, RA 0 h in the middle, growing to the left. The stars of the Hipparcos and
Tycho catalogues are not part of it, so nothing is drawn twice next to the Bright Star Catalogue.

Output: 4k_milky_way.jpg and 2k_milky_way.jpg in the same projection, sRGB transfer curve.

Steps: average down to 4096 x 2048 on the sphere (blur widths follow cos(declination), rows continue
across the poles - no pinch, no seam); remove compact sources; separate star noise from real structure
scale by scale; a soft toe that makes the empty sky dark; dither; sharpen by the inverse of the cubic
B-spline with which the shader magnifies the picture.
"""
import sys

import numpy as np
import OpenEXR
from PIL import Image
from scipy import ndimage as ni

WIDTH = 4096
SCALES = (0.055, 0.11, 0.22, 0.44, 0.9)  # blur radii of the detail layers, degrees
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)
PEAK = 0.4  # source radiance that becomes 1 in the picture


def declination(height):
    return (0.5 - (np.arange(height) + 0.5) / height) * np.pi


def over_poles(a, n):
    """Continue the picture across both poles: the same rows, seen from the opposite meridian."""
    half = a.shape[1] // 2
    north = np.roll(a[:n][::-1], half, 1)
    south = np.roll(a[-n:][::-1], half, 1)
    return np.concatenate([north, a, south])


def blur(a, degrees):
    """Gaussian blur of an equirectangular picture with the same radius everywhere on the sky."""
    if a.ndim == 3:
        return np.stack([blur(a[..., c], degrees) for c in range(a.shape[-1])], -1)
    height, width = a.shape
    sigma = degrees / 180 * height
    frequency = np.fft.rfftfreq(width)
    along = sigma / np.maximum(np.cos(declination(height)), 1e-4)
    a = np.fft.irfft(np.fft.rfft(a, axis=1) * np.exp(-2 * (np.pi * along[:, None] * frequency) ** 2), width, axis=1)
    n = int(np.ceil(4 * sigma))
    return ni.gaussian_filter1d(over_poles(a.astype(np.float32), n), sigma, axis=0)[n:-n]


def galactic_latitude(height, width):
    dec = declination(height)[:, None]
    ra = (0.5 - (np.arange(width) + 0.5) / width) * 2 * np.pi
    ra0, dec0 = np.radians(192.85948), np.radians(27.12825)
    return np.degrees(np.arcsin(np.sin(dec) * np.sin(dec0) + np.cos(dec) * np.cos(dec0) * np.cos(ra - ra0)))


def load(path):
    with OpenEXR.File(path) as f:
        a = f.channels()['RGB'].pixels.astype(np.float32)
    k = a.shape[1] // WIDTH
    return a.reshape(a.shape[0] // k, k, WIDTH, k, 3).mean((1, 3))


def remove_compact(a):
    """Globular clusters, planetary nebulae and stray stars: replaced by their surroundings."""
    luma = a @ LUMA
    around = blur(luma, 0.5)
    keep = (blur(luma, 0.05) < 1.9 * around + 0.004).astype(np.float32)
    # grow the holes a little, bright sources leave a rim; the Magellanic Clouds stay
    hole = blur(1 - keep, 0.12) > 0.12
    dec = np.degrees(declination(a.shape[0]))[:, None]
    ra = ((0.5 - (np.arange(WIDTH) + 0.5) / WIDTH) * 360) % 360
    for ra0, dec0, radius in ((80.9, -69.0, 6.0), (14.5, -73.0, 1.9)):
        distance = np.hypot((ra - ra0) * np.cos(np.radians(dec)), dec - dec0)
        hole &= distance > radius
    keep = 1 - hole.astype(np.float32)
    print(f'{ni.label(hole)[1]} compact sources removed')
    result = a.copy()
    todo = hole
    for radius in (0.15, 0.4, 1.0):
        weight = blur(keep, radius)
        ok = todo & (weight > 0.2)
        for c in range(3):
            result[..., c][ok] = (blur(a[..., c] * keep, radius) / np.maximum(weight, 1e-3))[ok]
        todo = todo & ~ok
    return result


def separate(luma):
    """Keep what stands out of the shot noise of the individual stars, layer by layer.

    The noise of N stars grows with the square root of their light; how strong it is in each layer is
    read off the empty sky. In the bright star clouds most of the grain may stay: there it is what the
    eye expects of countless stars, while on dark sky it would only be dirt between the real stars.
    """
    empty = np.abs(galactic_latitude(*luma.shape)) > 55
    levels = [blur(luma, 0.032)] + [blur(luma, s) for s in SCALES]
    light = np.maximum(levels[-1], 1e-6)
    grain = np.clip((np.log(light) - np.log(0.012)) / np.log(5), 0, 1) * 0.6
    result = levels[-1].copy()
    for fine, coarse, s in zip(levels[:-1], levels[1:], SCALES):
        detail = fine - coarse
        power = blur(detail ** 2, 1.5 * s)
        noise = np.percentile((power / light)[empty], 25) * light
        share = np.clip(1 - 1.3 * noise / np.maximum(power, 1e-12), 0, 1)
        share *= np.clip(light / 0.006, 0, 1)  # heavy-tailed noise on the empty sky
        share = np.maximum(share, grain)
        print(f'detail below {s:.2f} deg: {share[light > 0.03].mean():.2f} kept in the band, {share[empty].mean():.2f} elsewhere')
        result += detail * share
    return np.maximum(result, 1e-5)


def grade(rgb):
    luma = rgb @ LUMA
    x = luma / PEAK
    # soft toe: the integrated starlight far from the Milky Way fades towards black, dust stays separated
    y = x * (x / (x + 0.03)) ** 0.85
    y = np.where(y > 0.7, 0.7 + 0.3 * np.tanh((y - 0.7) / 0.3), y)
    ratio = rgb / luma[..., None]
    # Gaia's blue band exaggerates colours a little, and the Magellanic Clouds turn out violet
    warm = np.clip((ratio[..., :1] - ratio[..., 2:]) * 4 + 0.5, 0, 1)
    ratio = 1 + (ratio - 1) * (0.45 + 0.45 * warm)
    ratio[..., 1] = np.maximum(ratio[..., 1], 0.5 * (ratio[..., 0] + ratio[..., 2]) * 0.985)
    ratio = ratio * np.array([1.05, 0.995, 0.93], np.float32)  # the sum of all stars is a little yellower than white
    ratio /= (ratio @ LUMA)[..., None]
    return ratio * y[..., None]


def encode(v):
    v = np.clip(v, 0, 1)
    return np.where(v <= 0.0031308, 12.92 * v, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - 0.055)


def spline_inverse(a):
    """Coefficients whose cubic B-spline passes through the pixels (periodic in RA, over the poles)."""
    n = 16
    padded = over_poles(a, n)
    padded = ni.spline_filter1d(padded, 3, axis=0, mode='mirror')[n:-n]
    return ni.spline_filter1d(padded, 3, axis=1, mode='grid-wrap')


def save(rgb, path, quality):
    rng = np.random.default_rng(4851)
    out = np.stack([spline_inverse(rgb[..., c].astype(np.float64)) for c in range(3)], -1)
    # never sharpen below or above what the neighbourhood holds
    low = np.stack([ni.minimum_filter(rgb[..., c], 3, mode='wrap') for c in range(3)], -1)
    high = np.stack([ni.maximum_filter(rgb[..., c], 3, mode='wrap') for c in range(3)], -1)
    codes = encode(np.clip(out, low * 0.9, high * 1.1)) * 255
    dither = rng.random(codes.shape[:2]) - rng.random(codes.shape[:2])
    image = Image.fromarray(np.clip(np.round(codes + 0.5 * dither[..., None]), 0, 255).astype(np.uint8))
    image.save(path, quality=quality, subsampling=0, optimize=True, progressive=True)
    print('wrote', path, image.size)


def verify(rgb):
    """The landmarks have to be where the star catalogue puts them, and the joins must not show."""
    luma = rgb @ LUMA
    height, width = luma.shape

    def at(ra, dec, radius=0.5):
        n = int(radius / 180 * height)
        y, x = int((0.5 - dec / 180) * height), int((0.5 - ra / 360) % 1 * width)
        return luma[y - n:y + n, x - n:x + n].mean()

    assert at(270.9, -30.0) > 10 * at(283.8, -26.3) > 0, 'star clouds beside Kaus Australis, not at Nunki'
    assert at(192.0, -61.8) < 0.5 * at(195.5, -64.0), 'the Coalsack is darker than the clouds behind it'
    assert at(80.9, -69.0) > 8 * at(80.9, -55.0), 'Large Magellanic Cloud'
    middle = rgb[height // 8:-height // 8]
    step = np.abs(np.diff(middle, axis=1)).mean()
    assert np.abs(middle[:, 0] - middle[:, -1]).mean() < 3 * step, 'seam at RA 12 h'
    assert np.ptp(rgb[0], axis=0).max() < 0.002 and np.ptp(rgb[-1], axis=0).max() < 0.002, 'pinched pole'


def main(source, out):
    a = remove_compact(load(source))
    luma = separate(a @ LUMA)
    colour = blur(a, 0.16)  # the colour of single faint stars is noise, the reddening by dust is not
    rgb = grade(colour / (colour @ LUMA)[..., None] * luma[..., None])
    verify(rgb)
    save(rgb, f'{out}/4k_milky_way.jpg', 90)
    small = blur(rgb, 0.05)
    h, w, _ = small.shape
    save(small.reshape(h // 2, 2, w // 2, 2, 3).mean((1, 3)), f'{out}/2k_milky_way.jpg', 90)


if __name__ == '__main__':
    main(*sys.argv[1:3])
