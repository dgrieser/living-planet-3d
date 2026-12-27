"""The painted sheet of the Fanø ferry (one picture for hull, houses, windows and decks).

    python steps/ferry_paint.py [preview.jpg]

Drawn from scratch after the electric ferry of the route: grey-beige hull over blue, white houses with green bands, blue decks. Everything
that a real ship shows and flat colour does not is drawn into it – welds, gaskets, rooms behind the glass, streaks below the scuppers,
tyre marks on the car deck. RGB = albedo (sRGB), alpha = 255 · glass (on the railing: 255 · solid). The places are in `REGIONS`, the
same table is in src/sims/earth/world/landmarks/ferry.js.

Output: public/earth/models/ferry.webp
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / 'public/earth/models/ferry.webp'
FONT = '/usr/share/fonts/truetype/noto/NotoSans-ExtraCondensedBold.ttf'
W, H = 4096, 2048
#: name: x, y in the sheet; metres wide and high; pixels per metre; metres at the lower left corner
REGIONS = {
    'side': (0, 0, 50, 13.5, 80, (-25, -1.3)),
    'front': (0, 1092, 13.4, 5.6, 80, (-6.7, 2.5)),
    'tower': (1086, 1092, 10.2, 5.1, 80, (-5.1, 7.3)),
    'deck': (1920, 1092, 50, 13.4, 40, (-25, -6.7)),
    'sun': (1920, 1640, 30, 13.4, 30, (-15, -6.7)),
    'inner': (2830, 1640, 33, 3.6, 38, (-16.5, 1.5)),
    'rail': (2830, 1790, 8, 1.1, 80, (0, 0)),
}
WHITE, BEIGE, BLUE, GREEN = (229, 232, 233), (184, 177, 166), (33, 50, 126), (84, 168, 48)
DECK, DARK, GASKET, ORANGE, INK = (58, 62, 112), (26, 28, 32), (18, 19, 21), (224, 84, 24), (30, 33, 40)
rng = np.random.default_rng(7)


def noise(h, w, cell, octaves=4):
    out, amp, total = np.zeros((h, w), np.float32), 1.0, 0.0
    for _ in range(octaves):
        cy, cx = cell if isinstance(cell, tuple) else (cell, cell)
        a = rng.random((max(2, int(h / max(cy, 1)) + 2), max(2, int(w / max(cx, 1)) + 2)), np.float32)
        out += amp * cv2.resize(a, (w, h), interpolation=cv2.INTER_CUBIC)
        total += amp
        amp *= .5
        cell = (max(cy / 2, 1), max(cx / 2, 1))
    return out / total


class Panel:
    """A flat piece of the ship: drawn in metres, four times finer than it is stored."""
    FINE = 4

    def __init__(self, name, colour):
        self.x, self.y, self.w, self.h, self.scale, self.origin = REGIONS[name]
        self.k = self.scale * self.FINE if self.scale < 60 else self.scale * 3
        size = round(self.w * self.k), round(self.h * self.k)
        self.image = Image.new('RGB', size, colour)
        self.glass = Image.new('L', size, 0)
        self.dirt = Image.new('L', size, 0)
        self.d, self.g, self.s = ImageDraw.Draw(self.image), ImageDraw.Draw(self.glass), ImageDraw.Draw(self.dirt)

    def at(self, x, y):
        return (x - self.origin[0]) * self.k, (self.h - (y - self.origin[1])) * self.k

    def poly(self, points, colour, layer=None):
        (layer or self.d).polygon([self.at(*p) for p in points], fill=colour)

    def box(self, x0, y0, x1, y1, colour, layer=None, radius=0):
        a, b = self.at(x0, y1), self.at(x1, y0)
        (layer or self.d).rounded_rectangle([*a, *b], radius * self.k, fill=colour)

    def line(self, points, colour, width, layer=None):
        (layer or self.d).line([self.at(*p) for p in points], fill=colour, width=max(1, round(width * self.k)), joint='curve')

    def text(self, x, y, words, height, colour, anchor='ls'):
        f = ImageFont.truetype(FONT, round(height * self.k / .714))
        self.d.text(self.at(x, y), words, font=f, fill=colour, anchor=anchor)

    def weld(self, points):
        self.line(points, 60, .012, self.s)

    def streak(self, x, y, length, width, strength):
        """A run of dirty water or rust down a wall."""
        steps = 14
        for i in range(steps):
            t0, t1 = i / steps, (i + 1) / steps
            w = width * (1 - .5 * t0)
            self.box(x - w / 2, y - length * t1, x + w / 2, y - length * t0, int(strength * (1 - t0) ** 1.4), self.s)

    def window(self, points, inside='saloon', bar=None):
        """Pane set in black rubber, with the room behind it. points: corners from the lower left, counter-clockwise."""
        p = np.array(points, float)
        c = p.mean(0)
        grow = lambda m: [tuple(q + np.sign(q - c) * m) for q in p]
        self.poly(grow(.07), (150, 154, 156))
        self.poly(grow(.045), GASKET)
        x0, y0 = p.min(0)
        x1, y1 = p.max(0)
        w, h = round((x1 - x0) * self.k), round((y1 - y0) * self.k)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        yy, xx = yy / h, xx / w
        base = np.stack([30 + 16 * yy, 35 + 15 * yy, 39 + 13 * yy], 2)
        base *= (.8 + .45 * noise(h, w, max(h, 8) / 2, 3))[..., None]
        room = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8))
        r = ImageDraw.Draw(room)
        if inside == 'saloon':
            # daylight through the windows of the far side, lamps under the ceiling, backs of the seats
            shift = rng.random() * .5
            for i in range(3):
                a = (i + shift) * .42 - .15
                r.rectangle([a * w, .3 * h, (a + .27) * w, .58 * h], fill=(112, 128, 138))
                r.rectangle([a * w, .51 * h, (a + .27) * w, .58 * h], fill=(84, 98, 98))
            for i in range(2):
                a = rng.random()
                r.line([(a * w, .1 * h), ((a + .22) * w, .13 * h)], fill=(232, 226, 205), width=max(1, h // 30))
            for i in range(3):
                a = (i + rng.random() * .3) * .36
                r.rounded_rectangle([a * w, .68 * h, (a + .25) * w, 1.2 * h], h * .07, fill=(24, 32, 62) if rng.random() < .8 else (64, 44, 34))
        elif inside == 'bridge':
            r.rectangle([0, .74 * h, w, h], fill=(30, 31, 33))
            for i in range(2):
                a = rng.random() * .8
                r.rectangle([a * w, .6 * h, (a + .15) * w, .8 * h], fill=(20, 22, 26))
            r.rectangle([.05 * w, .22 * h, .95 * w, .6 * h], fill=(92, 108, 120))
        elif inside == 'stairs':
            for i in range(9):
                r.line([(0, (1.1 - i * .13) * h), (w, (.8 - i * .13) * h)], fill=(96, 100, 102), width=max(1, h // 40))
        room = room.filter(__import__('PIL.ImageFilter', fromlist=['x']).GaussianBlur(h / 55))
        mask = Image.new('L', (w, h), 0)
        ImageDraw.Draw(mask).polygon([((q[0] - x0) / (x1 - x0) * w, (1 - (q[1] - y0) / (y1 - y0)) * h) for q in p], fill=255)
        a = tuple(round(v) for v in self.at(x0, y1))
        self.image.paste(room, a, mask)
        self.glass.paste(Image.new('L', (w, h), 255), a, mask)
        # shadow of the frame on the pane
        self.line([p[3], p[2]], (8, 9, 10), .03)
        if bar:
            y = y0 + (y1 - y0) * bar
            self.line([(x0, y), (x1, y)], (196, 200, 201), .035)
            self.line([(x0, y), (x1, y)], 0, .035, self.g)

    def finish(self, rows, wear=1.0, waterline=None, tyres=None):
        """Dirt and age, then the size at which it is stored."""
        size = round(self.w * self.scale), round(self.h * self.scale)
        small = lambda im: cv2.resize(np.asarray(im, np.float32), size, interpolation=cv2.INTER_AREA)
        c, glass, dirt = small(self.image), small(self.glass) / 255, small(self.dirt) / 255
        w, h = size
        s = self.scale
        paint = (1 - glass)[..., None]
        big, fine = noise(h, w, 2.2 * s), noise(h, w, .07 * s, 3)
        runs = noise(h, w, (1.6 * s, .05 * s), 3)
        tone = 1 + wear * ((big - .5) * .16 + (fine - .5) * .09 + (runs - .5) * .13)
        c *= 1 + (tone[..., None] - 1) * paint
        soil = np.array([96, 82, 64], np.float32)
        dirt = np.clip(dirt * (.55 + .9 * runs), 0, 1)[..., None] * paint
        c = c * (1 - dirt) + c * soil / 190 * dirt
        # flecks where the paint has gone
        chips = (noise(h, w, .045 * s, 2) > .89) & (noise(h, w, 1.5 * s, 2) > .66)
        chips = cv2.GaussianBlur(chips.astype(np.float32), (0, 0), .7)[..., None] * paint * .5 * wear
        c = c * (1 - chips) + np.array([112, 74, 50], np.float32) * chips
        if waterline is not None:
            y = self.origin[1] + self.h - (np.arange(h) + .5) / s
            t = np.clip(1.2 - np.abs(y[:, None] - waterline + .3 * (noise(h, w, (.5 * s, .12 * s)) - .5)) / .3, 0, 1) * (.3 + .75 * noise(h, w, .15 * s))
            t = np.clip(t, 0, .85)[..., None]
            c = c * (1 - t) + np.array([78, 76, 52], np.float32) * t
        rgba = np.dstack([np.clip(c, 0, 255), glass * 255]).round().astype(np.uint8)
        rows[self.y:self.y + h, self.x:self.x + w] = rgba
        # a margin, so that small mip levels do not pick up the neighbour
        for m in range(1, 5):
            if self.y + h - 1 + m < H:
                rows[self.y + h - 1 + m, self.x:self.x + w] = rgba[-1]
            if self.x + w - 1 + m < W:
                rows[self.y:self.y + h, self.x + w - 1 + m] = rgba[:, -1]


def side(sheet):
    p = Panel('side', WHITE)
    lean = lambda y: 16.2 - (y - 2.65) * .37        # half the length of the houses at a height
    p.box(-25, -1.3, 25, .55, BLUE)
    p.box(-25, -1.3, 25, -.45, (62, 34, 34))
    p.box(-25, .55, 25, 2.66, BEIGE)
    p.box(-17, 2.6, 17, 3.24, BEIGE)
    # plates: welds at the frames and stringers
    for z in np.arange(-24, 25, 3):
        p.weld([(z, -.4), (z, 3.2)])
        p.weld([(z + 1.5, 3.3), (z + 1.5, 7.5)])
    for y in (1.52, 5.4):
        p.weld([(-25, y), (25, y)])
    # rubbing strake
    p.box(-20, 2.58, 20, 2.64, (140, 134, 126))
    p.line([(-20, 2.575), (20, 2.575)], 130, .03, p.s)
    # bands
    for y0, y1 in ((4.72, 5.32), (6.78, 7.56)):
        p.box(-17, y0, 17, y1, GREEN)
        p.line([(-17, y0), (17, y0)], 90, .02, p.s)
    # windows: four and four, with the rescue chute between them
    for end in (-1, 1):
        for i in range(4):
            a = end * (3.6 + i * 2.72)
            b = a + end * 2.24
            for y0, y1 in ((3.42, 4.56), (5.46, 6.62)):
                x0, x1 = min(a, b), max(a, b)
                q = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
                if i == 3:                          # the last one follows the lean of the front
                    m0, m1 = lean(y0) - .62, lean(y1) - .62
                    q = [(x0, y0), (m0, y0), (m1, y1), (x0, y1)] if end > 0 else [(-m0, y0), (x1, y0), (x1, y1), (-m1, y1)]
                p.window(q, 'stairs' if i == 0 and y0 > 5 else 'saloon', bar=.17 if y0 < 5 else None)
                for x in (x0 - .05, x1 + .05):
                    p.streak(x, y0 - .06, rng.uniform(.3, 1.1), .05, rng.uniform(50, 130))
    # rescue chute and its door
    p.box(-1.9, 3.36, 1.9, 6.7, (214, 217, 218))
    p.box(-1.86, 3.4, 1.86, 6.66, WHITE)
    p.box(-1.05, 4.0, 1.05, 6.2, (205, 208, 209), radius=.3)
    p.box(-.98, 4.07, .98, 6.13, (236, 238, 238), radius=.28)
    for x in (-.5, .1, .6):
        p.line([(x, 4.05), (x, 6.15)], (180, 184, 186), .02)
    p.text(0, 5.35, 'MES', .2, (36, 90, 60), 'ms')
    p.box(-2.75, 3.5, -2.1, 5.55, (206, 210, 211), radius=.08)
    p.box(-2.7, 3.55, -2.15, 5.5, (224, 227, 228), radius=.07)
    p.box(-2.24, 4.45, -2.18, 4.62, (70, 72, 74))
    # name of the line with its waves
    x, y = -4.6, 1.02
    p.text(x, y, 'FANØLINJEN', 1.05, INK)
    for r, w in ((.52, .13), (.31, .11), (.13, .09)):
        q = [(x - .95 + np.cos(a) * r * 1.05, y + .52 + np.sin(a) * r) for a in np.linspace(2.2, 5.6, 24)]
        p.line(q, (30, 62, 150), w)
    # the green leaves with a cable between them
    for end in (-1, 1):
        a = end * 9.4
        s = -end
        p.poly([(a, .75), (a + s * 1.5, 2.15), (a + s * 1.55, 3.15), (a + s * .2, 2.35)], (92, 176, 74))
        p.poly([(a, .75), (a + s * 1.5, 2.15), (a + s * .75, 2.7), (a + s * .2, 2.35)], (124, 196, 104))
        for i in range(4):
            p.line([(a + s * (.45 + i * .23), 1.75 + i * .22), (a + s * (.95 + i * .16), 1.85 + i * .24)], (226, 238, 220), .05)
        wave = [(a + end * (1.0 + t * 2.1), 1.05 + .2 * np.sin(t * 6.3)) for t in np.linspace(0, 1, 30)]
        p.line(wave, INK, .05)
        for e in (wave[0], wave[-1]):
            p.box(e[0] - .17, e[1] - .11, e[0] + .17, e[1] + .11, (84, 168, 48), radius=.04)
    # draught marks, port holes, scuppers
    for end in (-1, 1):
        for i in range(6):
            p.text(end * 21.6, -.35 + i * .3, str(17 + i), .12, (232, 232, 228), 'ms')
        for i in range(2):
            c = p.at(end * (17.8 + i * .85), 1.55)
            r = .17 * p.k
            p.d.ellipse([c[0] - r, c[1] - r, c[0] + r, c[1] + r], fill=(120, 116, 110))
            r = .13 * p.k
            p.d.ellipse([c[0] - r, c[1] - r, c[0] + r, c[1] + r], fill=DARK)
        p.text(end * 22.6, 1.95, 'Grotte', .3, (236, 236, 232), 'ms')
        p.text(end * 22.6, 1.6, 'Esbjerg', .2, (236, 236, 232), 'ms')
    for z in np.arange(-22.5, 23, 3.75):
        p.box(z - .12, 1.36, z + .12, 1.44, DARK)
        p.streak(z, 1.36, rng.uniform(.7, 1.7), .13, rng.uniform(110, 215))
    for _ in range(26):
        p.streak(rng.uniform(-24, 24), rng.uniform(1.4, 2.6), rng.uniform(.3, 1.2), rng.uniform(.02, .06), rng.uniform(40, 130))
    for _ in range(18):
        p.streak(rng.uniform(-14, 14), rng.choice([4.72, 6.78]), rng.uniform(.3, 1), rng.uniform(.02, .05), rng.uniform(30, 90))
    # scrapes of the quay along the hull
    for _ in range(30):
        z, y, n = rng.uniform(-19, 18), rng.uniform(.6, 1.35), rng.uniform(.4, 3)
        p.line([(z, y), (z + n, y + rng.uniform(-.04, .04))], int(rng.uniform(60, 170)), rng.uniform(.01, .035), p.s)
    # tower with stairs and the wheelhouse
    p.box(-6, 9.45, 6, 9.95, GREEN)
    p.window([(-1.0, 8.1), (-.35, 8.1), (-.35, 9.05), (-1.0, 9.05)], 'stairs')
    p.box(1.0, 7.42, 1.72, 9.3, (206, 210, 211), radius=.08)
    p.box(1.05, 7.47, 1.67, 9.25, (222, 225, 226), radius=.07)
    p.box(1.12, 8.3, 1.18, 8.46, (70, 72, 74))
    p.box(-6, 11.75, 6, 12.2, BLUE)
    wheelhouse(p, 3.0, 4)
    p.finish(sheet, waterline=.05)


def wheelhouse(p, half, count):
    """Row of panes that lean outwards above the green band."""
    p.box(-half * 1.12, 9.95, half * 1.12, 10.35, WHITE)
    p.box(-half * 1.12, 10.35, half * 1.12, 11.75, (212, 215, 216))
    step = 2 * half / count
    for i in range(count):
        a, b = -half + i * step + .07, -half + (i + 1) * step - .07
        p.window([(a, 10.42), (b, 10.42), (b * 1.09, 11.68), (a * 1.09, 11.68)], 'bridge')


def front(sheet):
    p = Panel('front', WHITE)
    p.box(-6.7, 2.5, 6.7, 3.24, WHITE)
    p.box(-6.7, 6.78, 6.7, 8.1, GREEN)
    p.line([(-6.7, 6.78), (6.7, 6.78)], 90, .02, p.s)
    for i in range(7):
        x = (i - 3) * 1.84
        p.window([(x - .74, 5.42), (x + .74, 5.42), (x + .74, 6.62), (x - .74, 6.62)])
        for q in (x - .8, x + .8):
            p.streak(q, 5.36, rng.uniform(.2, .8), .04, rng.uniform(40, 120))
    for x in np.arange(-6, 7, 1.84):
        p.weld([(x, 2.5), (x, 5.3)])
    p.text(0, 5.03, 'Grotte', .26, INK, 'ms')
    # the edge of the gate is painted against knocks, doors to the stairs beside it
    p.line([(-4.62, 2.5), (-4.62, 4.98), (4.62, 4.98), (4.62, 2.5)], (150, 153, 154), .1)
    for s in (-1, 1):
        p.box(s * 5.62 - .4, 2.5, s * 5.62 + .4, 3.6, (96, 100, 106), radius=.06)
        p.window([(s * 5.62 - .22, 2.85), (s * 5.62 + .22, 2.85), (s * 5.62 + .22, 3.4), (s * 5.62 - .22, 3.4)])
        c = p.at(s * 5.62, 4.3)
        r = .16 * p.k
        p.d.ellipse([c[0] - r, c[1] - r, c[0] + r, c[1] + r], fill=(196, 30, 26))
        p.streak(s * 4.62, 4.4, 1.6, .1, 120)
    p.finish(sheet)


def tower(sheet):
    p = Panel('tower', WHITE)
    p.box(-5.1, 9.45, 5.1, 9.95, GREEN)
    p.box(-5.1, 7.3, 5.1, 7.62, GREEN)
    p.box(-5.1, 11.75, 5.1, 12.4, BLUE)
    wheelhouse(p, 3.4, 5)
    for x in np.arange(-4.5, 5, 1.5):
        p.weld([(x, 7.3), (x, 9.4)])
    for s in (-1, 1):
        p.box(s * 2.6 - .4, 7.32, s * 2.6 + .4, 9.25, (208, 212, 213), radius=.08)
        p.box(s * 2.6 - .35, 7.37, s * 2.6 + .35, 9.2, (222, 225, 226), radius=.07)
        p.window([(s * 2.6 - .17, 8.45), (s * 2.6 + .17, 8.45), (s * 2.6 + .17, 8.95), (s * 2.6 - .17, 8.95)])
        p.box(s * 4.1 - .5, 7.7, s * 4.1 + .5, 8.5, (150, 154, 156))
        for y in np.arange(7.76, 8.5, .1):
            p.line([(s * 4.1 - .46, y), (s * 4.1 + .46, y)], (70, 73, 76), .05)
    p.finish(sheet)


def deck(sheet):
    """Car deck from above: lanes, lashing pots, tyre marks."""
    p = Panel('deck', DECK)
    p.box(-25, -6.7, 25, -4.55, (66, 70, 118))
    p.box(-25, 4.55, 25, 6.7, (66, 70, 118))
    for z in np.arange(-24, 25, 2.4):
        p.line([(z, -6.7), (z, 6.7)], 70, .02, p.s)
    for y in (-1.45, 1.45):
        for z in np.arange(-22, 22, 2.0):
            p.box(z, y - .06, z + 1.5, y + .06, (208, 210, 206))
    for y in (-4.42, 4.42):
        p.line([(-22.5, y), (22.5, y)], (206, 208, 204), .12)
    for end in (-1, 1):
        # stop line, hatched area in front of the ramp
        p.line([(end * 21.2, -4.4), (end * 21.2, 4.4)], (214, 214, 208), .22)
        for i in range(12):
            y = -4.2 + i * .75
            p.line([(end * 21.6, y), (end * 22.6, y + .6)], (212, 176, 40), .13)
    for z in np.arange(-20, 21, 2.0):
        for y in (-3.9, -2.0, -.8, .8, 2.0, 3.9):
            c = p.at(z, y)
            r = .075 * p.k
            p.d.ellipse([c[0] - r, c[1] - r, c[0] + r, c[1] + r], fill=(24, 25, 30))
    # tyres have polished two tracks into every lane
    for lane in (-2.9, 0, 2.9):
        for track in (-.78, .78):
            for i in range(26):
                y = lane + track + rng.normal(0, .13)
                z0 = rng.uniform(-25, 14)
                p.line([(z0, y), (z0 + rng.uniform(5, 16), y + rng.normal(0, .1))], int(rng.uniform(40, 120)), rng.uniform(.1, .2), p.s)
    p.finish(sheet, wear=2.6)


def sun(sheet):
    p = Panel('sun', (62, 68, 122))
    for z in np.arange(-15, 16, 2.4):
        p.line([(z, -6.7), (z, 6.7)], 60, .02, p.s)
    for y in (-3.35, 0, 3.35):
        p.line([(-15, y), (15, y)], 50, .02, p.s)
    p.line([(-14.6, -6.3), (14.6, -6.3), (14.6, 6.3), (-14.6, 6.3), (-14.6, -6.3)], 140, .16, p.s)
    for _ in range(40):
        z, y = rng.uniform(-14, 14), rng.uniform(-6, 6)
        c = p.at(z, y)
        r = rng.uniform(.1, .5) * p.k
        p.s.ellipse([c[0] - r, c[1] - r * .7, c[0] + r, c[1] + r * .7], fill=int(rng.uniform(20, 60)))
    p.finish(sheet, wear=2.2)


def inner(sheet):
    """Walls beside the cars: bare frames, pipes, a green line of escape signs."""
    p = Panel('inner', (216, 219, 219))
    p.box(-16.5, 1.5, 16.5, 1.95, (70, 76, 126))
    for z in np.arange(-16.2, 16.5, .6):
        p.box(z, 1.95, z + .07, 5.1, (188, 192, 193))
        p.line([(z + .1, 1.95), (z + .1, 5.1)], 120, .05, p.s)
    for y, c in ((4.62, (168, 172, 174)), (4.42, (150, 60, 48)), (4.28, (160, 164, 166))):
        p.line([(-16.5, y), (16.5, y)], c, .07)
        p.line([(-16.5, y - .06), (16.5, y - .06)], 170, .04, p.s)
    for z in (-12, -4, 4, 12):
        p.box(z - .45, 1.6, z + .45, 3.6, (232, 234, 234), radius=.08)
        p.box(z - .4, 1.65, z + .4, 3.55, (196, 200, 201), radius=.07)
        p.box(z - .25, 3.75, z + .25, 3.95, (22, 130, 74))
        p.box(z + .9, 2.4, z + 1.2, 3.1, (190, 30, 26))
    for _ in range(40):
        p.streak(rng.uniform(-16, 16), rng.uniform(3, 5), rng.uniform(.4, 1.6), rng.uniform(.03, .08), rng.uniform(40, 130))
    p.finish(sheet, wear=1.6)


def rail(sheet):
    """Eight metres of railing with upright bars; one life buoy."""
    p = Panel('rail', (226, 229, 230))
    solid = p.g
    for y, t in ((1.05, .055), (.86, .03), (.1, .035)):
        p.line([(0, y), (8, y)], 255, t, solid)
    for i in range(6):
        p.line([(i * 1.6, 0), (i * 1.6, 1.07)], 255, .06, solid)
    for z in np.arange(.08, 8, .115):
        p.line([(z, .1), (z, .86)], 255, .016, solid)
    c = p.at(5.6, .5)
    for r, colour in ((.36, ORANGE), (.21, None)):
        q = [c[0] - r * p.k, c[1] - r * p.k, c[0] + r * p.k, c[1] + r * p.k]
        if colour:
            p.d.ellipse(q, fill=colour)
            solid.ellipse(q, fill=255)
            for a in range(45, 405, 90):
                p.d.pieslice(q, a - 11, a + 11, fill=(236, 236, 232))
        else:
            solid.ellipse(q, fill=0)
    x, y, s = p.x, p.y, p.scale
    size = round(p.w * s), round(p.h * s)
    a = cv2.resize(np.asarray(p.glass, np.float32), size, interpolation=cv2.INTER_AREA)
    c = cv2.resize(np.asarray(p.image, np.float32), size, interpolation=cv2.INTER_AREA)
    c *= .93 + .12 * noise(size[1], size[0], 10)[..., None]
    sheet[y:y + size[1], x:x + size[0]] = np.dstack([np.clip(c, 0, 255), a]).astype(np.uint8)


def main():
    sheet = np.zeros((H, W, 4), np.uint8)
    sheet[..., :3] = WHITE
    for draw in (side, front, tower, deck, sun, inner, rail):
        draw(sheet)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(sheet).save(OUT, quality=86, alpha_quality=90, method=6, exact=True)
    print(OUT.relative_to(ROOT), OUT.stat().st_size // 1024, 'KB')
    if len(sys.argv) > 1:
        Image.fromarray(sheet[..., :3]).save(sys.argv[1], quality=90)


if __name__ == '__main__':
    main()
