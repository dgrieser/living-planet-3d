"""
Windows and doors cut out of openly licensed photos of Nordby and Sønderho (Wikimedia Commons), straightened and laid out as
atlas layers of the façade set: `python3 steps/materials_photos.py [sheet]`.

Every picture keeps its licence: CC BY-SA 4.0 photos make CC BY-SA 4.0 textures, their authors are named in materials.json.
The photos are expected in $EARTH_CACHE/materials/raw/commons, `fetch` gets them from Commons in the sizes offered there.
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import cv2
import numpy as np

CACHE = Path(os.environ.get('EARTH_CACHE', 'cache')) / 'materials' / 'raw' / 'commons'
AGENT = {'User-Agent': 'earth-pipeline/1.0'}

#: key → title on Commons, author, licence; widths above 3840 px are fetched as the 3840 px version
PHOTOS = {
    'badehotellet': ('Badehotellet Fanø, Ved Skibsværftet 2 (Nordby).jpg', 'Thomas Dahlstrøm Nielsen', 'CC-BY-SA-4.0'),
    'navigationsskole': ('Fanø Navigationsskole.jpg', 'Mojnsen', 'CC-BY-SA-4.0'),
    'hovedgaden41': ('Hovedgaden 41, Nordby.jpg', 'PHE77', 'CC-BY-SA-4.0'),
    'konsulen': ('Konsulen, Hovedgaden 25A, Nordby, Fanø.jpg', 'Thomas Dahlstrøm Nielsen', 'CC-BY-SA-4.0'),
    'blue_door': ('Fanø - Sønderho (1).jpg', 'Ragnar1904', 'CC-BY-SA-4.0'),
    'lorenzens': ('Fanø - Sønderho (10).jpg', 'Ragnar1904', 'CC-BY-SA-4.0'),
    'white_house': ('Fanø - Sønderho (13).jpg', 'Ragnar1904', 'CC-BY-SA-4.0'),
    'pink_house': ('Fanø - Sønderho (19).jpg', 'Ragnar1904', 'CC-BY-SA-4.0'),
    'gable5': ('Fanø - Sønderho (5).jpg', 'Ragnar1904', 'CC-BY-SA-4.0'),
    'barkvej5': ('Barkvej 5, Nordby.jpg', 'PHE77', 'CC-BY-SA-4.0'),
}

#: photo, corners of the outer edge of the frame (top left, top right, bottom right, bottom left; pixels at the width given)
WINDOWS = {
    # two sashes of three panes, white in a coloured frame
    'blue1': ('white_house', [(2730, 1561), (2999, 1561), (3001, 1878), (2732, 1878)]),
    'blue2': ('white_house', [(3161, 1561), (3439, 1561), (3447, 1884), (3167, 1881)]),
    'blue3': ('white_house', [(850, 1565), (1062, 1565), (1058, 1807), (843, 1807)]),
    'blue4': ('white_house', [(1597, 1562), (1835, 1562), (1833, 1818), (1593, 1818)]),
    # many small panes
    'small1': ('konsulen', [(2326, 2317), (2811, 2354), (2794, 2940), (2312, 2949)]),
    'small2': ('konsulen', [(3156, 2387), (3514, 2412), (3508, 2919), (3148, 2928)]),
    'small3': ('konsulen', [(3777, 2444), (4042, 2465), (4038, 2905), (3771, 2913)]),
    'small4': ('pink_house', [(586, 762), (988, 765), (1000, 1062), (590, 1062)]),
    # three casements with lights above
    'three1': ('navigationsskole', [(776, 1386), (968, 1387), (962, 1654), (760, 1654)]),
    'three2': ('navigationsskole', [(2292, 1377), (2488, 1377), (2510, 1656), (2307, 1656)]),
    'three3': ('navigationsskole', [(1896, 991), (2077, 990), (2093, 1223), (1898, 1224)]),
    'three4': ('navigationsskole', [(407, 1002), (598, 1002), (593, 1228), (396, 1228)]),
    # the plain white ones
    'plain1': ('pink_house', [(425, 1546), (876, 1546), (873, 2048), (417, 2048)]),
}
DOORS = {
    'blue': ('white_house', [(2183, 1538), (2413, 1538), (2413, 2030), (2168, 2030)]),
    'brown': ('pink_house', [(2035, 1515), (2483, 1515), (2488, 2317), (2030, 2328)]),
    'double': ('blue_door', [(375, 380), (2095, 385), (2050, 3100), (400, 3105)]),
    'glazed': ('konsulen', [(1350, 2355), (1635, 2320), (1605, 3455), (1315, 3375)]),
    'black': ('konsulen', [(4197, 2475), (4389, 2490), (4398, 3227), (4210, 3250)]),
    'oak': ('navigationsskole', [(1377, 1546), (1495, 1546), (1495, 1822), (1377, 1822)]),
}


#: the same doors in another paint (linear light)
REPAINTED = {'blue_green': ('blue', (0.020, 0.075, 0.036)), 'double_green': ('double', (0.022, 0.085, 0.042))}

#: the panes: columns and rows in percent of the frame
PANES = {
    'blue1': ([(8, 42), (57, 91.5)], [(7.2, 33.7), (36, 62.5), (65.5, 91.7)]),
    'blue2': ([(8.7, 42), (57.5, 90.8)], [(7.6, 34), (36.7, 63), (65.5, 92)]),
    'blue3': ([(8.7, 43.7), (58, 93.5)], [(8, 33.7), (36.5, 62), (65, 90)]),
    'blue4': ([(10, 43.7), (58, 92)], [(8, 34), (36.5, 62), (64.5, 89.5)]),
    'small1': ([(6, 22), (25, 43), (55, 72), (74.5, 92)], [(6, 26.5), (28, 47.5), (49, 70.5), (72, 92)]),
    'small2': ([(4.5, 21.5), (24, 42.5), (55, 71.5), (74, 91)], [(6, 25.7), (27.5, 48.3), (50, 71), (72.5, 92.5)]),
    'small3': ([(5.5, 23), (25.4, 42), (55, 71.2), (73.7, 93)], [(5.5, 25.4), (27.3, 48.3), (50.2, 71.2), (72.5, 93)]),
    'small4': ([(5, 22.5), (24.5, 43.3), (55.4, 74), (76.7, 96.5)], [(7.7, 33.5), (36.5, 63.3), (67, 93)]),
    'three1': ([(5.2, 29), (38, 62), (70.8, 94.8)], [(3, 32), (39, 67), (69.3, 97)]),
    'three2': ([(3.3, 27), (36, 60), (69, 93)], [(4.2, 31.8), (38.6, 66), (68, 94.7)]),
    'three3': ([(3.5, 28.7), (36.6, 62), (70.2, 95)], [(5, 32), (39.4, 66.5), (67.8, 94)]),
    'three4': ([(8, 32), (40, 63), (71, 95)], [(3.5, 31), (38.5, 67), (68.5, 95)]),
    'plain1': ([(9.4, 43), (56, 90)], [(8.7, 33.7), (37.5, 63), (66, 91.3)]),
}
#: glass of the doors: columns, rows; `dark` keeps only what is darker than the bars and ornaments in front of it
DOOR_PANES = {
    'blue': [((15, 92), (5, 26), 'dark')],
    'brown': [((17, 42), (13, 30)), ((52, 75), (13, 30))],
    'double': [((12, 38), (7, 25), 'dark'), ((58, 86), (7, 25), 'dark')],
    'glazed': [(x, y) for x in ((12, 27), (30, 44), (62, 76), (79, 92)) for y in ((7, 17.5), (19, 29.5), (31, 41), (42.5, 53))],
    'black': [((3, 37), (6, 24)), ((60, 97), (6, 24))],
    'oak': [((11, 87), (4, 47)), ((11, 87), (55.5, 97))],
}
#: what stands in front of an opening is replaced by the other half of the picture: columns and rows of the patch in percent
PATCHES = {'plain1': (0, 49, 84.5, 100), 'brown': (0, 27, 55, 100)}


def fetch():
    """The photos in the largest size that Commons offers for reuse, one after the other and without haste."""
    CACHE.mkdir(parents=True, exist_ok=True)
    for key, (title, *_) in PHOTOS.items():
        path = CACHE / f'{key}.jpg'
        if path.exists():
            continue
        query = {'format': 'json', 'action': 'query', 'titles': f'File:{title}', 'prop': 'imageinfo', 'iiprop': 'url|size', 'iiurlwidth': 3840}
        request = urllib.request.Request('https://commons.wikimedia.org/w/api.php?' + urllib.parse.urlencode(query), headers=AGENT)
        page = next(iter(json.load(urllib.request.urlopen(request, timeout=60))['query']['pages'].values()))
        info = page['imageinfo'][0]
        url = (info['thumburl'] if info['width'] > 3840 else info['url']).split('?')[0]
        data = urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=60).read()
        path.write_bytes(data)
        print(key, len(data) // 1024, 'KB', flush=True)
        time.sleep(10)


def read(key, width):
    """Photo as linear light, float32."""
    from materials import to_linear
    img = cv2.imread(str(CACHE / f'{key}.jpg'))[..., ::-1]
    if img.shape[1] != width:
        img = cv2.resize(img, (width, round(img.shape[0] * width / img.shape[1])), interpolation=cv2.INTER_AREA)
    return to_linear(img.astype(np.float32) / 255)


#: widths the corners were measured at
WIDTH = {'badehotellet': 6000, 'navigationsskole': 2884, 'hovedgaden41': 3840, 'konsulen': 6000, 'blue_door': 2526, 'lorenzens': 3805, 'white_house': 3840, 'pink_house': 3840, 'gable5': 3642, 'barkvej5': 3840}


def straighten(img, corners, w, h, margin=0.0):
    """The quadrilateral as a w × h picture; margin: share of the size shown around it."""
    m = np.array([[margin * w, margin * h], [w - margin * w, margin * h], [w - margin * w, h - margin * h], [margin * w, h - margin * h]], np.float32)
    # four samples per pixel: the photos are up to three times as fine as the atlas
    M = cv2.getPerspectiveTransform(np.array(corners, np.float32), m * 2)
    big = cv2.warpPerspective(img, M, (w * 2, h * 2), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    return np.clip(cv2.resize(big, (w, h), interpolation=cv2.INTER_AREA), 0, 1)


def soft_boxes(boxes, w, h, soft):
    """1 inside the boxes (percent), with an edge of `soft` pixels."""
    out = np.zeros((h, w), np.float32)
    x = np.arange(w) + 0.5
    y = np.arange(h) + 0.5
    ramp = lambda v, a, b: np.clip((v - a) / soft + 0.5, 0, 1) * np.clip((b - v) / soft + 0.5, 0, 1)
    for (x0, x1), (y0, y1) in boxes:
        out = np.maximum(out, np.outer(ramp(y, y0 * h / 100, y1 * h / 100), ramp(x, x0 * w / 100, x1 * w / 100)))
    return out


def patch(img, name):
    """Hides a chair or a bush behind the mirrored other half."""
    if name not in PATCHES:
        return img
    x0, x1, y0, y1 = PATCHES[name]
    h, w = img.shape[:2]
    # the patch runs off the picture, only its inner sides are blended
    k = soft_boxes([((x0 - 9, x1), (y0, y1 + 9))], w, h, w * 0.02)[..., None]
    return img * (1 - k) + img[:, ::-1] * k


def opening(photos, name, w, h):
    """One window or door → colour (linear), share of glass, height of the frame in front of the glass (m)."""
    if name in REPAINTED:
        name, paint = REPAINTED[name]
        c, glass, raised = opening(photos, name, w, h)
        blue = np.clip((c[..., 2] - 1.7 * c[..., 0] - 0.004) * 40, 0, 1) * (1 - glass)
        level = c[..., 2] / np.median(c[..., 2][blue > 0.9])
        return (c * (1 - blue[..., None]) + np.array(paint, np.float32) * (level * blue)[..., None]).astype(np.float32), glass, raised
    door = name in DOORS
    key, corners = DOORS[name] if door else WINDOWS[name]
    if key not in photos:
        photos[key] = read(key, WIDTH[key])
    c = patch(straighten(photos[key], corners, w, h), name)
    if name == 'blue4':  # leaves hang into the picture; its neighbour has the same frame
        top = soft_boxes([((-9, 109), (-9, 11))], w, h, h * 0.02)[..., None]
        c = c * (1 - top) + straighten(photos[key], WINDOWS['blue3'][1], w, h) * top
    luma = c @ np.array([0.3, 0.59, 0.11], np.float32)
    if door:
        boxes = DOOR_PANES[name]
        glass = soft_boxes([b[:2] for b in boxes], w, h, 2)
        for b in boxes:
            if len(b) > 2:
                inside = soft_boxes([b[:2]], w, h, 2) > 0.5
                bright = np.percentile(luma[~inside], 50)
                glass = np.where(inside, glass * np.clip(2.2 - 2.6 * luma / bright, 0, 1), glass)
        # painted wood reflects between 3 and 70 %; photos of doors in the sun are too bright for that
        solid = np.median(luma[glass < 0.1])
        aim = float(np.clip(solid, 0.035, 0.62)) if name != 'glazed' else 0.66
        c = c * (aim / solid)
    else:
        xs, ys = PANES[name]
        glass = soft_boxes([(x, y) for x in xs for y in ys], w, h, 2)
        # the sashes are white paint: that is the white balance and the exposure, and it takes out the shade that lay on them
        frame = (glass < 0.02) & (luma > np.percentile(luma[glass < 0.02], 35))
        white = np.array([np.median(c[..., i][frame]) for i in range(3)])
        c = c * (np.array([0.70, 0.69, 0.66]) / white)
        luma = c @ np.array([0.3, 0.59, 0.11], np.float32)
        weight = cv2.GaussianBlur(frame.astype(np.float32), (0, 0), w * 0.08)
        shade = cv2.GaussianBlur(np.where(frame, luma, 0).astype(np.float32), (0, 0), w * 0.08) / np.maximum(weight, 1e-3)
        level = np.clip(0.69 / np.maximum(shade, 0.05), 0.6, 2.2) ** 0.8
        c = c * (level * (1 - glass) + 1 * glass)[..., None]
    c = np.clip(c, 0.002, 0.82).astype(np.float32)
    # the wood rises from the glass within a centimetre and is slightly rounded; its own light and dark is the paint on it
    solid = (glass < 0.5).astype(np.uint8)
    d = cv2.distanceTransform(solid, cv2.DIST_L2, 5) / w * (1.0 if door else 1.05)
    raised = 0.014 * np.clip(d / 0.012, 0, 1) ** 0.6
    if door:
        fine = luma / np.maximum(cv2.GaussianBlur(luma, (0, 0), w * 0.04), 1e-3)
        raised = raised + 0.0025 * np.clip(cv2.GaussianBlur(fine, (0, 0), 1.2), 0.5, 1.5)
    return c, glass, raised.astype(np.float32)


def atlas(names, columns, rows, size, metres):
    """Pictures side by side as one packed layer (albedo RGBA with the glass in alpha, normal RGBA)."""
    from materials import normals_from_height, to_srgb
    w, h = size // columns, size // rows
    colour = np.zeros((size, size, 3), np.float32)
    glass = np.zeros((size, size), np.float32)
    normal = np.zeros((size, size, 3), np.float32)
    photos = {}
    for i, name in enumerate(names):
        c, g, z = opening(photos, name, w, h)
        at = np.s_[(i // columns) * h:(i // columns + 1) * h, (i % columns) * w:(i % columns + 1) * w]
        colour[at], glass[at] = c, g
        # the helper wraps around and takes square pixels
        normal[at] = normals_from_height(np.pad(z, 8, mode='edge'), metres * (w + 16) / w)[8:-8, 8:-8]
    rough = 0.5 + 0.12 * (0.5 - colour.mean(axis=2)) - 0.42 * glass
    a = np.dstack([to_srgb(colour), 0.06 + 0.94 * glass])
    n = np.dstack([normal[..., 0] * 0.5 + 0.5, normal[..., 1] * 0.5 + 0.5, rough, np.ones_like(glass)])
    packed = tuple((np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8) for x in (a, n))
    names = [REPAINTED.get(n, (n,))[0] for n in names]
    keys = sorted({(DOORS.get(n) or WINDOWS[n])[0] for n in names})
    return {
        'packed': packed, 'colour': colour, 'rough': rough, 'tile': 1.0, 'relief': 0.014, 'assets': [], 'fit': [0], 'detail': 2,
        'sources': [credit(k) for k in keys],
    }


#: the lower part of a reed roof: photo, corners, width and height of the piece (m). The ends of the stalks point down.
REED = ('barkvej5', [(1000, 905), (1905, 1010), (2035, 1362), (1005, 1318)], 3.15, 1.85)


def scattered(source, size, cell, seed):
    """
    A repeating texture with the look of a picture without order in it: overlapping pieces from random places are added in a space
    where the grey levels are normally distributed and scaled so that the contrast stays; then the levels of the picture come back
    (Heitz and Neyret 2018).
    """
    rng = np.random.default_rng(seed)
    order = np.sort(source.ravel())
    quantile = (np.argsort(np.argsort(source.ravel(), kind='stable')) + 0.5) / source.size
    levels = np.linspace(-4, 4, 4097)
    share = np.cumsum(np.exp(-levels**2 / 2))
    share /= share[-1]
    normal = np.interp(quantile, share, levels).reshape(source.shape).astype(np.float32)
    window = np.sin((np.arange(2 * cell) + 0.5) * np.pi / (2 * cell)) ** 2
    window = np.outer(window, window).astype(np.float32)
    out, power = np.zeros((2, size, size), np.float32)
    for y in range(0, size, cell):
        for x in range(0, size, cell):
            v, u = rng.integers(0, source.shape[0] - 2 * cell), rng.integers(0, source.shape[1] - 2 * cell)
            piece = normal[v:v + 2 * cell, u:u + 2 * cell]
            if rng.random() < 0.5:
                piece = piece[:, ::-1]
            at = np.ix_(np.arange(y, y + 2 * cell) % size, np.arange(x, x + 2 * cell) % size)
            out[at] += piece * window
            power[at] += window**2
    q = np.interp(out / np.sqrt(power), levels, share)
    return np.interp(q, np.linspace(0, 1, len(order)), order).astype(np.float32)


def reed(size, moss):
    """Weathered reed; moss: how much of it is covered by cushions of moss."""
    from materials import ao_from_height, blur, normals_from_height, noise, smoothstep
    key, corners, w, h = REED
    tile = 3.0
    k = size / tile
    luma = straighten(read(key, WIDTH[key]), corners, round(w * k), round(h * k)) @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    # shade and stripes wider than a few stalks are not part of the texture
    luma = luma / np.maximum(cv2.GaussianBlur(luma, (0, 0), 0.09 * k), 1e-3)
    luma = scattered(luma, size, size // 8, 3 if moss else 4)
    # bare stalks are silver, those that stay wet are brown
    wet = smoothstep(-0.6, 1.4, noise(71, 0.3, size, octaves=4) + 0.4 * noise(72, 0.03, size))[..., None]
    c = (np.array([0.200, 0.184, 0.158], np.float32) * (1 - wet) + np.array([0.128, 0.104, 0.078], np.float32) * wet) * luma[..., None]
    height = np.clip(blur(luma, 1.2), 0.3, 1.9)
    if moss:
        cushion = noise(73, 0.16, size, octaves=5) + 0.35 * noise(74, 0.02, size)
        grown = smoothstep(1.55 - moss, 2.5 - moss, cushion) * 0.85
        green = np.array([0.082, 0.080, 0.036], np.float32) * (1 + 0.15 * noise(75, 0.05, size))[..., None] * (0.45 + 0.55 * luma[..., None])
        c = c * (1 - grown[..., None]) + np.clip(green, 0.004, 1) * grown[..., None]
        height = height * (1 - 0.5 * grown) + grown * (0.8 + 0.12 * noise(76, 0.012, size))
    height = (height - height.min()) / np.ptp(height)
    relief = 0.012
    return {
        'tile': tile, 'colour': np.clip(c, 0, 1), 'height': height, 'relief': relief, 'normal': normals_from_height(height * relief, tile),
        'ao': ao_from_height(height * relief, tile), 'rough': np.full_like(height, 0.95) + 0.03 * noise(77, 0.05, size), 'assets': [], 'fit': [0],
        'detail': 2, 'sources': [credit(key)],
    }


#: level lines of the wall of a captain's house, seven courses apart (photo gable5)
WALL = [(2050, 2016), (2745, 1948), (2745, 2388), (2050, 2392)]
#: the straightened wall: pixels per course and per stretcher, size and where the lines above lie in it
COURSE, STRETCHER = 100, 350
WALL_SIZE = (2790, 1080)
WALL_AT = (900, 300)


def bricks():
    """Single bricks of the photographed wall with half of the joint around them → (stretchers, headers)."""
    x, y = WALL_AT
    w = 4.32 * STRETCHER
    M = cv2.getPerspectiveTransform(np.float32(WALL), np.float32([(x, y), (x + w, y), (x + w, y + 700), (x, y + 700)]))
    wall = cv2.warpPerspective(read('gable5', WIDTH['gable5']), M, WALL_SIZE, flags=cv2.INTER_CUBIC)
    lum = wall @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    grey = wall.min(axis=2) / np.maximum(wall.max(axis=2), 1e-3)
    found = ([], [])
    for row in range(3, 10):
        line = slice(row * COURSE + 28, (row + 1) * COURSE - 28)
        profile = np.convolve((np.clip(lum[line], 0, 0.6) * grey[line]).mean(axis=0), np.ones(9) / 9, 'same')
        near = np.array([profile[max(0, i - 55):i + 56].max() for i in range(len(profile))])
        joints = np.flatnonzero((profile == near) & (profile > np.median(profile) * 1.7))
        for a, b in zip(joints[:-1], joints[1:]):
            piece = wall[row * COURSE:(row + 1) * COURSE, a:b]
            kind = 0 if 290 < b - a < 385 else 1 if 140 < b - a < 205 else None
            inner = piece[25:-25, 20:-20].mean(axis=(0, 1)) if kind is not None else None
            # neither repaired with mortar nor painted over
            if kind is None or (row == 9 and a < 430) or inner[0] < 1.35 * inner[1] or inner.mean() > 0.3 or inner[2] > 0.62 * inner[0]:
                continue
            found[kind].append(piece)
    return found


def brickwork(size, courses=28, stretchers=8, seed=5):
    """A wall laid from the photographed bricks in the bond of the island: a course of stretchers, a course of headers."""
    rng = np.random.default_rng(seed)
    kinds = bricks()
    big = size * 2
    out = np.zeros((big, big, 3), np.float32)
    weight = np.zeros((big, big, 1), np.float32)
    soft = 5
    for row in range(courses):
        y0, y1 = (round(k * big / courses) for k in (row, row + 1))
        header = row % 2
        n = stretchers * (2 if header else 1)
        pieces = kinds[header]
        order = np.concatenate([rng.permutation(len(pieces)) for _ in range(n // len(pieces) + 1)])[:n]
        # every other course of stretchers moves by half a brick
        shift = 0.25 / stretchers if header else 0.5 / stretchers * (row // 2 % 2)
        wander = rng.normal(0, 0.025 / stretchers, n)
        edges = [round((k / n + shift + wander[k % n]) * big) for k in range(n)]
        edges.append(edges[0] + big)
        for k in range(n):
            a, b = edges[k], edges[k + 1]
            w, h = b - a + 2 * soft, y1 - y0 + 2 * soft
            piece = pieces[order[k]]
            if rng.random() < 0.5:
                piece = piece[:, ::-1]
            piece = cv2.resize(piece, (w, h), interpolation=cv2.INTER_AREA) * (1 + 0.10 * rng.standard_normal())
            ramp = lambda m: np.minimum(np.minimum(np.arange(m) + 0.5, m - np.arange(m) - 0.5) / (2 * soft), 1)
            mask = np.outer(ramp(h), ramp(w))[..., None].astype(np.float32)
            ys = np.arange(y0 - soft, y1 + soft) % big
            xs = np.arange(a - soft, b + soft) % big
            out[np.ix_(ys, xs)] += piece * mask
            weight[np.ix_(ys, xs)] += mask
    return cv2.resize(out / np.maximum(weight, 1e-4), (size, size), interpolation=cv2.INTER_AREA)


def brick_wall(size):
    """The laid wall as material of the pipeline; the bricks stand a little in front of the joints."""
    from materials import ao_from_height, blur, normals_from_height, noise, smoothstep
    c = np.clip(brickwork(size), 0, 1)
    tile = 1.92
    luma = c @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    red = (c[..., 0] - c[..., 2]) / np.maximum(c[..., 0], 1e-3)
    brick = blur(smoothstep(0.42, 0.62, red), 0.9)
    fine = luma / np.maximum(blur(luma, 5), 1e-3) - 1
    h = brick + np.clip(fine, -0.6, 0.6) * 0.35 * brick + 0.05 * noise(61, 0.02, size)
    h = (h - h.min()) / np.ptp(h)
    relief = 0.007
    return {
        'tile': tile, 'colour': c, 'height': h, 'relief': relief, 'normal': normals_from_height(h * relief, tile), 'ao': ao_from_height(h * relief, tile),
        'rough': np.clip(0.9 - 0.08 * brick + 0.03 * noise(62, 0.05, size), 0.6, 1), 'assets': [], 'fit': [0], 'detail': 2, 'sources': [credit('gable5')],
    }


def credit(key):
    title, author, licence = PHOTOS[key]
    return {'asset': title, 'provider': f'{author}, Wikimedia Commons', 'licence': licence,
            'url': 'https://commons.wikimedia.org/wiki/File:' + urllib.parse.quote(title.replace(' ', '_'))}


def sheet(path):
    """All cut-outs with some of the wall around them, to check the corners."""
    from materials import to_srgb
    photos = {}
    rows = []
    for group, (w, h) in ((WINDOWS, (300, 330)), (DOORS, (260, 520))):
        tiles = []
        for name, (key, corners) in group.items():
            if key not in photos:
                photos[key] = read(key, WIDTH[key])
            t = (to_srgb(straighten(photos[key], corners, w, h, 0.05)) * 255).astype(np.uint8).copy()
            cv2.rectangle(t, (round(w * 0.05), round(h * 0.05)), (round(w * 0.95), round(h * 0.95)), (255, 0, 255), 1)
            cv2.putText(t, name, (4, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 0), 1, cv2.LINE_AA)
            tiles.append(t)
        n = 1950 // w
        for i in range(0, len(tiles), n):
            row = np.hstack(tiles[i:i + n])
            rows.append(np.pad(row, ((0, 0), (0, max(0, 1950 - row.shape[1])), (0, 0))))
    cv2.imwrite(path, np.vstack(rows)[..., ::-1])


if __name__ == '__main__':
    command = sys.argv[1] if len(sys.argv) > 1 else 'sheet'
    if command == 'fetch':
        fetch()
    else:
        sheet(sys.argv[2] if len(sys.argv) > 2 else 'windows.jpg')
