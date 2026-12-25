"""The four Galilean moons from the global mosaics of the USGS, in the colours an eye would see.

The mosaics are single-filter pictures (Europa, Callisto) or false colours (Io) with holes near the poles and
steps between the frames. Brightness comes from the mosaics, the mean colour from photometry: B - V is well known,
the ratio of red to green comes from the published spectra.
"""
import sys

from common import *

#        file, first longitude of the picture, mean colour (green = 1) and brightness of the map
MOONS = {
    'io': ('Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km.tif', -180, (1.22, 1, .51), .58),
    'europa': ('Europa_Voyager_GalileoSSI_global_mosaic_500m.tif', 0, (1.07, 1, .82), .60),
    'ganymede': ('Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m.tif', 0, (1.08, 1, .85), .42),
    'callisto': ('Callisto_Voyager_GalileoSSI_global_mosaic_1km.tif', 0, (1.12, 1, .81), .24),
}
W, H = 2048, 1024
lat = latitudes(H)[:, None]


def load(file, start, mode):
    x = np.asarray(Image.open(f'{SRC}/moons/{file}').convert(mode).resize((W, H), Image.BOX)).astype(float) / 255
    x[:, :2], x[:, -2:] = x[:, 2:3], x[:, -3:-2]          # some files end in a thin dark line
    return x if start else np.roll(x, W // 2, 1)         # the prime meridian (towards Jupiter) belongs in the middle


def fill(x, hole):
    """Holes take the brightness of their surroundings and the fine structure of the opposite hemisphere."""
    keep = 1. - (smooth(hole.astype(float), 2) > .02)
    out, done = np.zeros_like(x), np.zeros_like(x)
    for size in (4, 12, 36, 110):
        weight = smooth(keep, size)
        use = np.clip(weight / .3, 0, 1) * (1 - done)
        out += use * smooth(x * keep, size) / np.maximum(weight, 1e-3)
        done += use
    out += (1 - done) * (x * keep).sum() / keep.sum()
    detail = np.where(keep > 0, x - smooth(x * keep, 9) / np.maximum(smooth(keep, 9), 1e-3), 0)
    borrowed = np.roll(detail[::-1], W // 3, 1)
    soft = smooth(keep, 5) * keep + 0
    soft = np.clip((soft - .5) * 2, 0, 1)
    return x * soft + (out + borrowed) * (1 - soft)


def level(x, size, strength):
    """Weaken the steps between frames: part of the large-scale brightness is taken out."""
    broad = smooth(x, size)
    return x * (np.mean(broad) / broad) ** strength


def calm_poles(x):
    k = np.clip((np.abs(lat) - 82) / 5, 0, 1)
    k = k.reshape(k.shape + (1,) * (x.ndim - 2))
    return x * (1 - k) + smooth(x, 1, 30) * k


def finish(rgb, name, colour, brightness):
    rgb = calm_poles(rgb)
    rgb *= np.array(colour) * brightness / mean_colour(rgb)
    # bright spots approach white softly instead of being cut
    rgb = np.where(rgb > .7, .7 + .28 * np.tanh((rgb - .7) / .28), rgb)
    rgb = np.clip(rgb + .4 * (rgb - smooth(rgb, 1.2)), 0, 1)
    save(encode(round_seam(rgb, 16)), name, {'1k': (1024, 90)}, dither=False)


def io():
    file, start, colour, brightness = MOONS['io']
    x = decode(load(file, start, 'RGB')) + .004
    light = x @ np.array([.3, .5, .2])
    warm = np.log(x[..., 0] / x[..., 2])
    green = np.log(x[..., 1] / np.sqrt(x[..., 0] * x[..., 2]))
    # the source shows infrared as red and stretches every channel: less colour, hardly any green
    warm = np.clip(warm - np.median(warm), -1.6, 1.6) * .42
    green = np.clip(green - np.median(green), -.6, .4) * np.where(green < np.median(green), .55, .12)
    light = level(light, 90, .55) ** .80
    rgb = light[..., None] * np.exp(np.stack([.42 * warm - .3 * green, .5 * green, -.62 * warm - .2 * green], -1))
    # dark flows are brown and black, not olive
    shade = np.clip(-np.log(light / np.median(light)), 0, 1.5)[..., None]
    rgb *= np.exp(shade * np.array([.06, -.12, .08]))
    finish(rgb, 'io', colour, brightness)


def icy(name, hole, contrast, flatten, tint, relief=1.):
    """One brightness picture; dark material is browner than clean ice."""
    file, start, colour, brightness = MOONS[name]
    x = load(file, start, 'L')
    x = np.maximum(level(fill(x, hole(x)), 70, flatten), .02)
    # frames taken in low light are full of hard shadows, others show none: bring the fine contrast closer together
    broad = smooth(x, 5)
    fine = np.log(np.clip(x / broad, .3, 2.5))
    rough = np.sqrt(smooth(fine ** 2, 14)) + .01
    x = broad * np.exp(fine * relief * (np.median(rough) / rough) ** .6)
    light = decode(np.clip(x / np.median(x) * .5, 0, 1)) ** contrast
    dark = np.log(smooth(light, 1.5) / np.median(light))[..., None]
    rgb = light[..., None] * np.exp(np.tanh(dark) * np.array(tint))
    finish(rgb, name, colour, brightness)


def black(x):
    return x < .012


def europa_hole(x):
    # besides the black south a flat grey tone was painted over the unseen north
    flat = np.abs(x - smooth(x, 1.5)) < .0015
    return (x < .02) | (smooth(flat.astype(float), 3) > .9) & (lat > 62)


for moon in sys.argv[3:] or ('io', 'europa', 'ganymede', 'callisto'):
    if moon == 'io':
        io()
    elif moon == 'europa':
        icy('europa', europa_hole, 1.05, .5, (-.16, .07, .30), .9)
    elif moon == 'ganymede':
        icy('ganymede', black, .95, .45, (-.10, .04, .18), .9)
    elif moon == 'callisto':
        icy('callisto', black, .62, .8, (-.11, .03, .18))
