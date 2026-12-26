"""The painted sheet of the house at the quay of Nordby that lets out summer houses (lettering, frieze, rooms behind the large panes).

    python steps/danibo_paint.py [preview.jpg]

Drawn from scratch; the lettering is set in URW Bookman, a relative of the letters on the house. RGB = albedo (sRGB), alpha = 255 · glass,
on the lettering 255 · paint. The places are in `REGIONS`, the same table is in src/sims/earth/world/landmarks/danibo.js.

Output: public/earth/models/danibo.webp
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'public/earth/models/danibo.webp'
FONT = '/usr/share/fonts/opentype/urw-base35/URWBookman-DemiItalic.otf'
W, H = 2048, 1024
#: name: x, y in the sheet; metres wide and high; pixels per metre
REGIONS = {
    'frieze': (0, 0, 10.85, 1.0, 180),
    'gable': (0, 200, 4.9, 0.9, 250),
    'bay': (1250, 200, 1.8, 0.7, 250),
    'bay2': (1250, 390, 1.8, 0.6, 250),
    'upper': (0, 560, 1.7, 2.3, 190),
    'upper2': (340, 560, 1.7, 2.3, 190),
    'lower': (680, 560, 1.7, 1.95, 190),
    'lower2': (1020, 560, 1.7, 1.95, 190),
    'hall': (1360, 560, 1.7, 2.1, 190),
}
FINE = 4
#: backs of the folders on the shelves
BACKS = [(1, .98, .94), (1, .98, .94), (.62, .7, .86), (.5, .52, .56), (.86, .55, .42), (.62, .72, .6), (.9, .8, .6)]
INK = (27, 33, 84)
rng = np.random.default_rng(11)


def size(name, fine=FINE):
    _, _, w, h, k = REGIONS[name]
    return int(w * k + 1e-6) * fine, int(h * k + 1e-6) * fine, k * fine   # whole pixels, as the model counts them


def shrink(a, name):
    w, h, _ = size(name, 1)
    return cv2.resize(a, (w, h), interpolation=cv2.INTER_AREA)


def lettering(name, lines, figure=None):
    """lines: text, x of the middle, height of the baseline above the lower edge, height of the capitals, width (m)"""
    w, h, k = size(name)
    mask = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(mask)
    for text, x, base, cap, width in lines:
        font = ImageFont.truetype(FONT, round(cap * k / .68))
        box = d.textbbox((0, 0), text, font=font, anchor='ls')
        line = Image.new('L', (box[2] - box[0] + 40, box[3] - box[1] + 40), 0)
        ImageDraw.Draw(line).text((20 - box[0], 20 - box[1]), text, 255, font, anchor='ls')
        wide = round(width * k * line.width / (box[2] - box[0]))
        line = line.resize((wide, line.height), Image.LANCZOS)
        mask.paste(255, (round(x * k - wide / 2), round(h - base * k + box[1] - 20)), line)
    if figure:
        # a woman of the island in her wide skirts and headscarf
        x, y, tall = figure
        at = lambda px, py: (round((x + px * tall) * k), round(h - (y + py * tall) * k))
        d.polygon([at(*p) for p in [(-.26, 0), (.27, 0), (.24, .1), (.15, .33), (.1, .5), (.16, .62), (.12, .74), (.04, .78), (-.08, .77), (-.15, .66), (-.13, .52), (-.2, .3)]], 255)
        d.ellipse([*at(-.13, 1.0), *at(.13, .74)], 255)
        d.polygon([at(*p) for p in [(-.12, .9), (-.24, .72), (-.1, .76)]], 255)
        d.line([at(-.17, .35), at(.2, .31)], 0, max(1, round(.012 * k)))
    a = shrink(np.asarray(mask), name)
    return np.dstack([np.full_like(a, c) for c in INK] + [a])


def frieze():
    """A band of plaster with a Greek key between two mouldings, painted white; its relief is small enough to be drawn."""
    w, h, k = size('frieze', 2)
    relief = np.zeros((h, w), np.float32)
    y = lambda m: h - round(m * k)
    for y0, y1, r in ((0, .06, .03), (.06, .1, .015), (.94, 1.0, .035), (.89, .94, .018)):
        relief[y(y1):y(y0)] = r
    unit, bar, low = .47, .055, .24
    n = round(10.85 / unit)
    unit = 10.85 / n
    key = Image.new('L', (w, h), 0)
    d = ImageDraw.Draw(key)
    for i in range(n):
        x = i * unit
        path = [(0, 0), (0, .5), (.38, .5), (.38, .14), (.13, .14), (.13, .36), (.25, .36), (.25, .25)]
        path = [(x + .02 + px * unit / .47, low + py) for px, py in path]
        d.line([(round(px * k), y(py)) for px, py in path], 255, round(bar * k), joint='curve')
        d.line([(round((x + .02) * k), y(low)), (round((x + .47 * unit / .47) * k), y(low))], 255, round(bar * k))
    relief += np.asarray(key, np.float32) / 255 * .022
    relief = cv2.GaussianBlur(relief, (0, 0), 1.6)
    gy, gx = np.gradient(relief * k)
    light = 1 + np.clip(-gx * .25 + gy * .55, -.42, .16)
    hollow = np.clip((cv2.GaussianBlur(relief, (0, 0), .03 * k) - relief) * 16, 0, .3)
    tone = light * (1 - hollow)
    grime = cv2.resize(rng.random((9, 60), np.float32), (w, h), interpolation=cv2.INTER_CUBIC) * .06 + .95
    a = np.clip(np.array([228, 226, 219], np.float32) * (tone * grime)[..., None], 0, 255)
    return np.dstack([shrink(a.astype(np.uint8), 'frieze'), np.zeros((size('frieze', 1)[1], size('frieze', 1)[0]), np.uint8)])


def plant(d, x, y, r, k, h, green):
    """leaves on a stem in a pot; x, y = foot in metres"""
    p = lambda px, py: (px * k, h - py * k)
    d.polygon([p(x - .09, y + .16), p(x + .09, y + .16), p(x + .065, y), p(x - .065, y)], (150, 148, 140))
    for _ in range(int(120 * r)):
        a, q = rng.uniform(-.35, 3.5), r * rng.uniform(.25, 1)
        cx, cy = x + np.cos(a) * q * .75, y + .2 + abs(np.sin(a)) * q
        s, t = rng.uniform(.03, .07), rng.uniform(0, 3.14)
        g = rng.uniform(.5, 1.25)
        d.line([p(x, y + .16), p(cx, cy)], tuple(int(c * .5) for c in green), max(1, int(.006 * k)))
        d.polygon([p(cx + np.cos(t + o) * s * f, cy + np.sin(t + o) * s * f) for o, f in ((0, 1), (1.4, .4), (3.14, 1), (4.5, .4))], tuple(int(min(255, c * g)) for c in green))


def room(name, plants=(), blind=0.0, lamps=(), curtain=0.0, poster=False):
    """What one sees through a pane by day: a dim office, brighter towards the ceiling, something on the sill."""
    w, h, k = size(name, 2)
    hm = h / k
    base = np.linspace(1.35, .75, h)[:, None] * np.ones((h, w))
    base *= cv2.resize(rng.random((4, 5)).astype(np.float32), (w, h), interpolation=cv2.INTER_CUBIC) * .5 + .75
    im = Image.fromarray(np.clip(base[..., None] * np.array([54, 62, 65]), 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    p = lambda x, y: (x * k, h - y * k)
    # back wall with a door and shelves, desks in front of it
    d.rectangle([*p(.1, hm * .82), *p(.62, .2)], (52, 50, 46))
    for i in range(4):
        y = .35 + i * .3
        d.rectangle([*p(.95, y + .03), *p(1.55, y)], (70, 64, 56))
        x = .97
        while x < 1.5:
            s = rng.uniform(.02, .05)
            d.rectangle([*p(x, y + rng.uniform(.17, .24)), *p(x + s, y + .03)], tuple(int(v) for v in rng.integers(40, 118) * np.array(BACKS[rng.integers(len(BACKS))])))
            x += s + .004
    d.rectangle([*p(.0, .42), *p(1.2, .36)], (92, 80, 62))
    d.rectangle([*p(.34, .78), *p(.8, .46)], (18, 19, 22))
    if poster:
        d.rectangle([*p(.18, hm - .55), *p(.55, hm - 1.05)], (150, 160, 168))
        d.rectangle([*p(.21, hm - .8), *p(.52, hm - 1.02)], (172, 150, 104))
    im = im.filter(__import__('PIL.ImageFilter', fromlist=['x']).GaussianBlur(.018 * k))
    d = ImageDraw.Draw(im)
    for x, y, s in lamps:
        d.ellipse([*p(x - s, y + s * .4), *p(x + s, y - s * .4)], (232, 226, 205))
    a = np.asarray(im).astype(np.float32)
    x = (np.arange(w) + .5) / k
    if curtain:
        fold = .72 + .28 * np.sin(x * 55 + 1.5 * np.sin(x * 13))
        for side in (x, w / k - x):
            on = np.clip((curtain - side) * 60, 0, 1)[None, :, None]
            a = a * (1 - on * .93) + on * .93 * (np.array([176, 176, 170]) * fold[None, :, None])
    if blind:
        yy = (np.arange(h) + .5) / k
        slat = .74 + .26 * np.abs(np.sin(yy * np.pi / .05))
        on = np.clip((blind - yy) * 60, 0, 1)[:, None, None]
        a = a * (1 - on * .9) + on * .9 * (np.array([188, 187, 181]) * slat[:, None, None])
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    for x0, r in plants:
        plant(d, x0, .03, r, k, h, (58, 84, 36))
    a = shrink(np.asarray(im), name)
    return np.dstack([a, np.full(a.shape[:2], 255, np.uint8)])


def main():
    sheet = np.zeros((H, W, 4), np.uint8)
    sheet[..., :3] = 200
    parts = {
        'frieze': frieze(),
        'gable': lettering('gable', [('DANIBO', 2.45, .5, .36, 2.1), ('Fanø Sommerhusudlejning', 2.45, .1, .245, 4.66)]),
        'bay': lettering('bay', [('DANIBO', 1.1, .26, .24, 1.28)], figure=(.24, .05, .6)),
        'bay2': lettering('bay2', [('Fanø Sommerhus-', .9, .36, .165, 1.62), ('udlejning', .56, .1, .165, .92)]),
        'upper': room('upper', plants=[(.95, .42)], lamps=[(.6, 1.75, .07)], curtain=.0, blind=0),
        'upper2': room('upper2', plants=[(1.05, .5)], lamps=[(.9, 1.85, .09)], poster=True),
        'lower': room('lower', plants=[(1.2, .55), (.3, .3)], curtain=.13),
        'lower2': room('lower2', plants=[(.45, .4)], blind=.3, poster=True),
        'hall': room('hall', poster=True),
    }
    for name, a in parts.items():
        x, y = REGIONS[name][:2]
        assert x + a.shape[1] <= W and y + a.shape[0] <= H, name
        sheet[y:y + a.shape[0], x:x + a.shape[1]] = a
    OUT.parent.mkdir(exist_ok=True)
    Image.fromarray(sheet, 'RGBA').save(OUT, 'WEBP', quality=88, alpha_quality=95, method=6, exact=True)
    print(OUT, OUT.stat().st_size)
    if len(sys.argv) > 1:
        c, a = sheet[..., :3].astype(float), sheet[..., 3:] / 255.0
        letters = np.zeros((H, W, 1), bool)
        letters[200:555] = True
        Image.fromarray(np.where(letters, c * a + np.array([240, 217, 160]) * (1 - a), c).astype(np.uint8)).save(sys.argv[1], quality=88)


if __name__ == '__main__':
    main()
