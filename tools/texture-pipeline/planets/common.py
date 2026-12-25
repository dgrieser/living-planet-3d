"""Shared helpers of the planet map builders: colour science, FITS reading, picture input and output.

Every builder is called with two directories: `python3 build_x.py SOURCES OUT`. `fetch.py` fills SOURCES.
Colours are handled as reflectance: 1 means a white sheet in sunlight, and sunlight counts as white.
"""
import os
import subprocess
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, gaussian_filter1d

Image.MAX_IMAGE_PIXELS = None
SRC, OUT = (sys.argv + ['.', '.'])[1:3]
WRAP = ('nearest', 'wrap')  # maps continue across the date line, not across the poles

NM = np.arange(380, 781, 1.0)


def _lobe(centre, left, right):
    return np.exp(-.5 * ((NM - centre) * np.where(NM < centre, left, right)) ** 2)


# CIE 1931 colour matching functions, analytic fit by Wyman, Sloan and Shirley (2013)
CMF = np.stack([
    1.056 * _lobe(599.8, .0264, .0323) + .362 * _lobe(442.0, .0624, .0374) - .065 * _lobe(501.1, .0490, .0382),
    .821 * _lobe(568.8, .0213, .0247) + .286 * _lobe(530.9, .0613, .0322),
    1.217 * _lobe(437.0, .0845, .0278) + .681 * _lobe(459.0, .0385, .0725),
])
XYZ_TO_RGB = np.array([
    [3.2404542, -1.5371385, -.4985314],
    [-.9692660, 1.8760108, .0415560],
    [.0556434, -.2040259, 1.0572252],
])
_x = NM * 1e-9
SUN = 1 / (_x ** 5 * (np.exp(1.438777e-2 / (_x * 5772)) - 1))
_SUN_RGB = XYZ_TO_RGB @ (CMF * SUN).sum(1)


def spectrum_to_rgb(reflectance):
    """Reflectance spectrum on NM (last axis) to linear sRGB; a white sheet gives (1, 1, 1)."""
    return np.tensordot(reflectance, ((XYZ_TO_RGB @ (CMF * SUN)) / _SUN_RGB[:, None]).T, axes=(-1, 0))


def encode(x):
    x = np.clip(x, 0, 1)
    return np.where(x < .0031308, 12.92 * x, 1.055 * x ** (1 / 2.4) - .055)


def decode(s):
    return np.where(s <= .04045, s / 12.92, ((s + .055) / 1.055) ** 2.4)


def full_disc_spectra():
    """Albedo spectra of the giants and Titan, 300–1000 nm (Karkoschka 1998, PDS Atmospheres Node)."""
    rows = []
    for line in open(f'{SRC}/spectra/1995low.tab'):
        try:
            rows.append([float(v) for v in line.split()[:8]])
        except ValueError:
            pass
    table = np.array(rows)
    names = dict(jupiter=3, saturn=4, uranus=5, neptune=6, titan=7)
    return {name: np.interp(NM, table[:, 1], table[:, col]) for name, col in names.items()}


def read_fits(path):
    data = open(path, 'rb').read()
    head, offset, done = {}, 0, False
    while not done:
        for i in range(36):
            card = data[offset + i * 80:offset + i * 80 + 80].decode('latin1')
            if card.startswith('END'):
                done = True
                break
            if '=' in card[:10]:
                head[card[:8].strip()] = card[10:].split('/')[0].strip()
        offset += 2880
    shape = [int(head[f'NAXIS{i + 1}']) for i in range(int(head['NAXIS']))]
    kind = {'-32': '>f4', '16': '>i2', '-64': '>f8'}[head['BITPIX']]
    return np.frombuffer(data, kind, int(np.prod(shape)), offset).reshape(shape[::-1]).astype(float)


# Hubble OPAL maps used here. Filter: centre (nm), width (nm), counts to I/F (read-me files of the data set)
OPAL = {
    'jupiter-2024c': dict(f395n=(395.5, 8.5, .00346), f467m=(468.3, 20, .00356), f502n=(501.0, 6.5, .00366),
                          f631n=(630.4, 6, .00364), f658n=(658.5, 3, .00437)),
    'saturn-2024a': dict(f395n=(395.5, 8.5, .00236), f467m=(468.3, 20, .00518), f502n=(501.0, 6.5, .00291),
                         f631n=(630.4, 6, .00371)),
    'uranus-2024a': dict(f467m=(468.3, 20, .00318), f547m=(544.8, 65, .00267), f657n=(656.7, 12, .00442)),
    'neptune-2023a': dict(f467m=(468.3, 20, .00494), f547m=(544.8, 65, .00257), f657n=(656.7, 12, .00413)),
}


def opal_file(target, band):
    return f'{SRC}/opal/hlsp_opal_hst_wfc3-uvis_{target}_{band}_v1_globalmap.fits'


def opal_rgb(target):
    """Hubble's narrow-band reflectance maps to true colour.

    Each pixel scales the planet's full-disc spectrum by its brightness in the filters, interpolated
    between them, and the resulting spectrum is seen with the eye's colour matching functions.
    """
    bands = OPAL[target]
    disc = full_disc_spectra()[target.split('-')[0]]
    centres = [centre for centre, _, _ in bands.values()]
    ratio, basis = [], []
    for i, (band, (centre, width, scale)) in enumerate(bands.items()):
        window = np.exp(-.5 * ((NM - centre) / (width / 2.355)) ** 2) * SUN
        ratio.append(read_fits(opal_file(target, band)) * scale / ((window * disc).sum() / window.sum()))
        basis.append(spectrum_to_rgb(np.interp(NM, centres, np.eye(len(bands))[i]) * disc))
    ratio = np.stack(ratio, -1)
    rgb = ratio @ np.array(basis)
    rgb[~(ratio > 0).all(-1)] = np.nan
    return rgb


def for_flattened_globe(x, flat, latitude):
    """Move the rows so that the map fits a unit sphere squashed to the polar radius `flat`.

    On such a mesh the texture row is the parametric latitude b. Planetographic maps (Hubble) have
    tan(lat) = tan(b) / flat, planetocentric ones (Cassini) tan(lat) = tan(b) * flat.
    """
    h = len(x)
    b = np.radians(latitudes(h))
    lat = np.degrees(np.arctan(np.tan(b) * (flat if latitude == 'centric' else 1 / flat)))
    row = np.clip((90 - lat) / 180 * h - .5, 0, h - 1)
    lo = np.floor(row).astype(int)
    f = (row - lo).reshape((-1,) + (1,) * (x.ndim - 1))
    return x[lo] * (1 - f) + x[np.minimum(lo + 1, h - 1)] * f


def read_map(path, width=4096, mode='RGB'):
    picture = Image.open(f'{SRC}/{path}').convert(mode).resize((width, width // 2), Image.LANCZOS)
    return np.asarray(picture).astype(np.float32) / 255


def latitudes(height):
    return 90 - (np.arange(height) + .5) / height * 180


def smooth(x, sy, sx=None):
    """Gaussian blur of a map in pixels, wrapped in longitude."""
    sigma = (sy, sy if sx is None else sx)
    return gaussian_filter(x, sigma + (0,) * (x.ndim - 2), mode=WRAP + ('nearest',) * (x.ndim - 2))


def smooth_rows(profile, sigma):
    return gaussian_filter1d(profile, sigma, axis=0, mode='nearest')


def mean_colour(linear):
    """Average over the sphere (rows weighted with the cosine of the latitude)."""
    w = np.cos(np.radians(latitudes(len(linear))))
    return (linear.mean(1) * w[:, None]).sum(0) / w.sum()


def round_seam(x, width=24):
    """Make the left and the right edge meet: spread half of the step at the seam over `width` columns."""
    step = (x[:, :1] - x[:, -1:]) * .5
    ramp = np.clip(1 - np.arange(x.shape[1]) / width, 0, 1)
    ramp = ramp * ramp * (3 - 2 * ramp)
    shape = (1, -1) + (1,) * (x.ndim - 2)
    return x - step * ramp.reshape(shape) + step * ramp[::-1].reshape(shape)


def save(srgb, name, sizes, dither=True):
    """Write WebP files: sizes = {file prefix: (width, quality or 'lossless')}."""
    x = np.clip(srgb, 0, 1) * 255
    if dither:  # keeps the smooth gradients of the giants free of steps
        x = x + np.random.default_rng(7).random(x.shape) - .5
    png = f'{OUT}/{name}.build.png'
    Image.fromarray((x + .5).clip(0, 255).astype(np.uint8)).save(png, compress_level=1)
    for prefix, (width, quality) in sizes.items():
        target = f'{OUT}/{prefix}_{name}.webp'
        coding = ['-lossless', '-z', '9'] if quality == 'lossless' else ['-q', str(quality), '-m', '6', '-sharp_yuv']
        subprocess.run(['cwebp', '-quiet', *coding, '-resize', str(width), str(width // 2), png, '-o', target], check=True)
        print(target, os.path.getsize(target) // 1000, 'kB')
    os.remove(png)
    print(name, 'mean linear colour', mean_colour(decode(np.clip(srgb, 0, 1))).round(3))
