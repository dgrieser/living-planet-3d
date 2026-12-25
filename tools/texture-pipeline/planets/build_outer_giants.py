"""Saturn, Uranus and Neptune from Hubble's OPAL maps.

Hubble resolves zones, not eddies, and sees one hemisphere (Saturn's rings cover a strip). The builders take the
measured zonal colour profile, fill what is hidden from the neighbouring latitudes and add what is measurable along
the longitude. The mean colour is tied to the full-disc spectra.
"""
import sys
import warnings

from common import *
from scipy.ndimage import zoom

SPECTRA = full_disc_spectra()
warnings.filterwarnings('ignore', 'All-NaN slice|Mean of empty slice', RuntimeWarning)       # rows Hubble cannot see


def zonal(rgb, use):
    """Median colour of every row; rows that are not usable are interpolated."""
    z = np.nanmedian(np.where(rgb > 0, rgb, np.nan), 1)
    ok = np.isfinite(z).all(1) & use
    return np.stack([np.interp(np.arange(len(rgb)), np.where(ok)[0], z[ok, k]) for k in range(3)], 1)


def streaks(h, w, along, across, seed):
    """Noise drawn out by the zonal wind, unit variance."""
    n = smooth(np.random.default_rng(seed).standard_normal((h, w)), across, along)
    return n / n.std()


def rows_to(profile, height):
    y = np.linspace(0, len(profile) - 1, height)
    return np.stack([np.interp(y, np.arange(len(profile)), profile[:, k]) for k in range(profile.shape[1])], 1)


def finish(srgb, name, flat, peak, sizes, warmth=(1, 1, 1)):
    linear = decode(np.clip(srgb, 0, 1))
    target = spectrum_to_rgb(SPECTRA[name]) * np.array(warmth)
    linear *= target / target.max() * peak / mean_colour(linear)
    # Uranus is so plain that a lossless file is the smallest one, and it needs no noise against colour steps
    save(for_flattened_globe(encode(linear), flat, 'graphic'), name, sizes, dither=name != 'uranus')


def saturn():
    rgb = opal_rgb('saturn-2024a')
    H, W = rgb.shape[:2]
    lat = latitudes(H)
    use = (np.abs(lat) < 72) & ~((lat < 3) & (lat > -9))       # rings, their shadow and the poorly seen poles
    e = encode(zonal(rgb, use) / .90)
    light = e.mean(1)
    chroma = np.stack([e[:, 0] - e[:, 2], e[:, 1] - .5 * (e[:, 0] + e[:, 2])], 1)
    for side in (1, -1):
        k = np.clip((side * lat - 58) / 20, 0, 1)[:, None]
        k = k * k * (3 - 2 * k)
        last = chroma[(side * lat > 52) & (side * lat < 62)].mean(0)
        haze = np.array([.105, .012])                          # the polar haze is greyer than the golden belts
        chroma = np.where((side * lat > 58)[:, None], last * (1 - k) + haze * k, chroma)
        inside = np.where(side * lat < 64)[0]
        edge = light[inside[np.argmax(side * lat[inside])]]
        light = np.where(side * lat > 64, edge * (1 - .10 * np.clip((side * lat - 64) / 24, 0, 1)), light)
    chroma[:, 1] = .030 + .25 * (chroma[:, 1] - chroma[:, 1].mean())
    # contrast of the belts as in a photograph, broad trend untouched
    broad, broad_c = smooth_rows(light, 55), smooth_rows(chroma, 55)
    light, chroma = broad + (light - broad) * 1.6 - .035, broad_c + (chroma - broad_c) * 1.6

    # structure along the longitude: Hubble's deviation from the zonal mean, seams of its mosaic removed
    wave = np.nanmean(np.where(rgb > 0, rgb, np.nan)[..., :2], 2)
    wave = np.nan_to_num(wave / np.nanmedian(wave, 1, keepdims=True), nan=1.) - 1
    wave = np.clip(wave - smooth(wave, 3, 60), -.03, .03)
    wave[~use] = 0

    h, w = 1024, 2048
    rows = rows_to(np.column_stack([light, chroma]), h)
    colat = 90 - latitudes(h)
    lon = np.arange(w) / w * 2 * np.pi
    # the hexagonal jet at 78° N: near the pole the zones follow a hexagon instead of a circle
    corner = ((lon + np.pi / 6) % (np.pi / 3)) - np.pi / 6
    hexagon = 1 + .75 * (np.cos(np.pi / 6) / np.cos(corner) * 1.055 - 1)          # its corners are rounded
    near = np.exp(-((colat - 12.5) / 5) ** 2)[:, None]
    q = colat[:, None] * (1 + near * (1 / hexagon[None] - 1))
    light, warm, green = (np.interp(q, colat, rows[:, k]) for k in range(3))
    light += (-.055 * np.exp(-((q - 12.2) / .9) ** 2) + .02 * np.exp(-((q - 14.2) / .8) ** 2)
              - .06 * np.exp(-(q / 2.2) ** 2) - .018 * np.exp(-((q - 6) / 3.) ** 2))
    wind = streaks(h, w, 26, 1.1, 3) * .0032 + streaks(h, w, 9, .9, 4) * .002
    fade = np.clip(1.2 - np.abs(90 - colat)[:, None] / 90, .3, 1)
    light = light * (1 + zoom(wave, (h / H, w / W), order=1) * 1.3 + wind * fade)
    g = light + 2 * green / 3
    rest = 3 * light - g
    finish(np.stack([(rest + warm) / 2, g, (rest - warm) / 2], -1), 'saturn', .90204, .66, {'2k': (2048, 95)},
           warmth=(1.05, .965, .92))


def uranus():
    H = 361
    lat = 90 - np.arange(H) / 2
    z = smooth_rows(zonal(opal_rgb('uranus-2024a'), lat > 8), 3)
    calm = z[(lat > 8) & (lat < 16)].mean(0)
    out = z.copy()
    for i, a in enumerate(lat):
        if a < 8:  # the south was turned away in 2024: same haze, without the bright spring cap
            mirror = np.array([np.interp(-abs(a), -lat, z[:, k]) for k in range(3)]) if abs(a) > 8 else calm
            out[i] = calm + (mirror - calm) * (.35 if a < -8 else 1)
    e = encode(rows_to(smooth_rows(out, 4) / .80, 512))[:, None, :].repeat(1024, 1)
    finish(e * (1 + streaks(512, 1024, 30, 1.4, 5)[..., None] * .0012), 'uranus', .97707, .76, {'1k': (1024, 'lossless')})


def neptune():
    H = 361
    lat = 90 - np.arange(H) / 2
    z = smooth_rows(zonal(opal_rgb('neptune-2023a')[:, 300:], (lat < 26) & (lat > -84)), 1.5)
    north = np.stack([np.interp(-np.maximum(lat, 0) * .8 - 4, -lat, z[:, k]) for k in range(3)], 1)
    e = encode(smooth_rows(np.where((lat < 20)[:, None], z, north), 2.5) / .86)     # the north is hidden: mirrored south
    broad = smooth_rows(e, 35)
    e = broad + (e - broad) * 2
    # methane clouds and dark spots of four Hubble visits
    cloud, dark = np.zeros((H, 720)), np.zeros((H, 720))
    for visit, shift in (('2021a', 0), ('2021b', 40), ('2023b', -210), ('2022b', 300)):
        dev = []
        for band in ('f657n', 'f547m'):
            x = read_fits(opal_file('neptune-' + visit, band))[:, :720]
            x = np.where(x > 0, x, np.nan)
            dev.append(np.nan_to_num(x / np.nanmedian(x, 1, keepdims=True), nan=1.) - 1)
        c = np.roll(smooth(dev[0], .8), shift, 1)
        c[lat > 15] = 0
        cloud = np.maximum(cloud, np.clip(c - .045, 0, 1))
        d = np.roll(dev[0] * .5 + dev[1] * .5, shift, 1)
        d[lat > 22] = 0
        dark = np.minimum(dark, np.clip(smooth(d, 1) + .03, -1, 0))
    h, w = 1024, 2048
    grow = lambda x: zoom(x, (h / H, w / 720), order=3)[:h, :w]
    # Hubble blurs the clouds into patches; in Voyager's pictures they are bundles of thin streaks along the wind
    fibre = np.clip(.62 + .55 * streaks(h, w, 16, 1.3, 9) + .35 * streaks(h, w, 5, .8, 10), 0, 2.2)
    cloud = np.clip(np.clip(grow(cloud), 0, 1) ** .8 * 2.6 * fibre, 0, .8)[..., None]
    x = rows_to(e, h)[:, None, :].repeat(w, 1)
    x = x * (1 + streaks(h, w, 60, 2.5, 8)[..., None] * .004 + streaks(h, w, 20, 1.2, 11)[..., None] * .002)
    x *= 1 + np.clip(grow(dark), -1, 0)[..., None] * np.array([1.8, 1.1, .5])
    finish(x * (1 - cloud) + cloud * np.array([.97, .985, 1.0]), 'neptune', .98292, .70, {'2k': (2048, 95)})


for name in sys.argv[3:] or ('saturn', 'uranus', 'neptune'):
    dict(saturn=saturn, uranus=uranus, neptune=neptune)[name]()
