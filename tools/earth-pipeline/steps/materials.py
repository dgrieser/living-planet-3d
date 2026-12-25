"""PBR texture library: ground, facade / roof and bark materials → public/earth/materials/ (see PRODUCTS.md).

    python steps/materials.py bake [set|material …]    bake (default: everything), merge into materials.json
    python steps/materials.py check                    structural self-check of the whole library
    python steps/materials.py preview OUT.png [name …] each material tiled 3×3 and lit by a low sun

The plant sets (leaves, plants, litter) come from steps/materials_foliage.py, which shares this file's helpers.

Sources are CC0 only: ambientCG and Poly Haven. Beech litter and meadow are scenes of the foliage step (scanned leaves,
blades) seen from above, the tiled roofs are laid tile by tile. Every material is brought to a common form:
  <set>/<name>_a.webp  RGB = albedo (sRGB), A = height (0 = lowest, 1 = highest; `relief` metres in materials.json)
  <set>/<name>_n.webp  RG = tangent normal x, y (OpenGL, y up), B = roughness, A = ambient occlusion
On the way: blotches wider than a hand are flattened (they are what makes tiling visible), light baked into the
photo is removed by regression against the normal map, and the mean albedo is set to a measured / textbook value.
"""
from __future__ import annotations

import contextlib
import datetime
import fcntl
import io
import json
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp.config import CACHE, PUBLIC, SHARED  # noqa: E402
from lp.fetch import fetch  # noqa: E402

OUT = PUBLIC / 'materials'
RAW = CACHE / 'materials' / 'raw'
SIZE = 1024
LICENCE = 'CC0-1.0'
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)

# ---------------------------------------------------------------------------------------------------- basics


def to_linear(srgb):
    c = np.asarray(srgb, np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def to_srgb(linear):
    c = np.clip(np.asarray(linear, np.float32), 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055).astype(np.float32)


def blur(img, sigma):
    """Gaussian blur of a periodic image (sigma in pixels), exact wrap-around through the FFT."""
    a = np.asarray(img, np.float32)
    if sigma <= 0:
        return a
    fy = np.fft.fftfreq(a.shape[0])[:, None]
    fx = np.fft.rfftfreq(a.shape[1])[None, :]
    g = np.exp(-2 * (np.pi * sigma) ** 2 * (fx**2 + fy**2))
    if a.ndim == 3:
        g = g[..., None]
    return np.fft.irfft2(np.fft.rfft2(a, axes=(0, 1)) * g, s=a.shape[:2], axes=(0, 1)).astype(np.float32)


def noise(seed, wavelength, size=SIZE, octaves=4, stretch=(1.0, 1.0)):
    """
    Periodic fractal noise, mean 0, standard deviation 1. wavelength: largest feature in fractions of the tile;
    stretch (x, y): size of the features along each axis relative to it, (0.03, 1) = streaks along y.
    """
    rng = np.random.default_rng(seed)
    out = np.zeros((size, size), np.float32)
    for o in range(octaves):
        s = wavelength * size / 2**o / 4
        n = rng.standard_normal((size, size)).astype(np.float32)
        fy = np.fft.fftfreq(size)[:, None] * stretch[1]
        fx = np.fft.rfftfreq(size)[None, :] * stretch[0]
        n = np.fft.irfft2(np.fft.rfft2(n) * np.exp(-2 * (np.pi * s) ** 2 * (fx**2 + fy**2)), s=(size, size))
        out += (n / n.std() * 0.55**o).astype(np.float32)
    return (out - out.mean()) / out.std()


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def gradients(h):
    """Central differences of a periodic height map per pixel: d/dx (right), d/dy (up)."""
    return (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2, (np.roll(h, 1, 0) - np.roll(h, -1, 0)) / 2


def normals_from_height(h_m, tile):
    gx, gy = gradients(h_m)
    k = h_m.shape[0] / tile
    n = np.dstack([-gx * k, -gy * k, np.ones_like(h_m)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def ao_from_height(h_m, tile, strength=1.0):
    """Cavity occlusion: how far a point lies below its surroundings, relative to the distance, at four scales."""
    px = tile / h_m.shape[0]
    ao = np.ones_like(h_m)
    for s in (2, 5, 12, 30):
        depth = blur(h_m, s) - h_m
        ao *= 1 - np.clip(depth / (s * px) * 0.55 * strength, 0, 0.6)
    return np.clip(ao, 0.05, 1)


# ---------------------------------------------------------------------------------------------------- sources


@contextlib.contextmanager
def _locked(name):
    """Several workers may want the same scan: only one downloads it."""
    path = RAW / 'locks' / name.replace(':', '_')
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, 'w') as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        yield


def _read(data: bytes, grey=False):
    im = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_UNCHANGED)
    if im is None:
        raise ValueError('not an image')
    im = im.astype(np.float32) / (65535 if im.dtype == np.uint16 else 255)
    if im.ndim == 3:
        im = im[..., :3][..., ::-1]
        if grey:
            im = im.mean(axis=2)
    return im


def download(asset: str, res='2K') -> dict[str, bytes]:
    """The maps of a CC0 material: colour, normal (OpenGL), rough, ao, height – as encoded bytes."""
    with _locked(asset):
        return _download(asset, res)


def _download(asset, res):
    if asset.startswith('ph:'):
        name = asset[3:]
        info = json.loads(fetch(f'https://api.polyhaven.com/files/{name}', RAW / 'ph' / f'{name}.json').read_text())
        wanted = {'colour': ('Diffuse', 'diff', 'col'), 'normal': ('nor_gl',), 'rough': ('Rough',), 'ao': ('AO',),
                  'height': ('Displacement',)}
        out = {}
        for key, options in wanted.items():
            found = next((k for o in options for k in info if k.lower().startswith(o.lower())), None)
            if found is None:
                continue
            files = info[found].get(res.lower()) or info[found]['1k']
            kind = 'png' if key == 'height' and 'png' in files else 'jpg'
            url = files[kind]['url']
            out[key] = fetch(url, RAW / 'ph' / name / Path(url).name).read_bytes()
        return out
    path = fetch(f'https://ambientcg.com/get?file={asset}_{res}-JPG.zip', RAW / 'acg' / f'{asset}_{res}.zip')
    wanted = {'colour': '_Color', 'normal': '_NormalGL', 'rough': '_Roughness', 'ao': '_AmbientOcclusion',
              'height': '_Displacement'}
    with zipfile.ZipFile(path) as z:
        out = {}
        for key, tag in wanted.items():
            n = next((n for n in z.namelist() if tag in Path(n).name), None)
            if n:
                out[key] = z.read(n)
    return out


def source(asset, tile, crop=None, rot90=0, size=SIZE):
    """
    Loads a material and resamples it to size². tile: metres of the whole source image's width.
    crop: (repeat x, repeat y) of the source inside our tile, for scans that are not square or too large.
    """
    raw = download(asset)
    rep = crop or (1, 1)

    def fit(im, linear=False):
        if linear:
            im = to_linear(im)
        w, h = size // rep[0], size // rep[1]
        out = cv2.resize(im, (w, h), interpolation=cv2.INTER_AREA if im.shape[1] >= w else cv2.INTER_CUBIC)
        out = np.tile(out, (rep[1], rep[0], 1) if out.ndim == 3 else (rep[1], rep[0]))
        return np.ascontiguousarray(np.rot90(out, rot90)) if rot90 else out

    m = {'tile': tile, 'assets': [asset]}
    m['colour'] = np.clip(fit(_read(raw['colour']), True), 0, 1)
    n = fit(_read(raw['normal']) * 2 - 1)
    for _ in range(rot90 % 4):  # the vectors turn with the image (counter-clockwise)
        n = np.dstack([-n[..., 1], n[..., 0], n[..., 2]])
    n[..., 2] = np.maximum(n[..., 2], 0.05)
    m['normal'] = n / np.linalg.norm(n, axis=2, keepdims=True)
    m['rough'] = fit(_read(raw['rough'], True)) if 'rough' in raw else np.full((size, size), 0.9, np.float32)
    h = fit(_read(raw['height'], True)) if 'height' in raw else None
    if h is None:
        raise ValueError(f'{asset}: no height map')
    m['height'] = h
    m['relief'], m['fit'] = relief(h, m['normal'], tile)
    if m['fit'][1] < -0.3:  # a few scans ship their DirectX map as the OpenGL one
        m['normal'][..., 1] *= -1
        m['relief'], m['fit'] = relief(h, m['normal'], tile)
    m['ao'] = fit(_read(raw['ao'], True)) if 'ao' in raw else ao_from_height(h * m['relief'], tile)
    return m


def relief(h, n, tile):
    """Metres between height 0 and 1 that fit the slopes of the normal map, and the correlation of both (sign check)."""
    gx, gy = gradients(blur(h, 1.0))
    sx, sy = -blur(n[..., 0] / n[..., 2], 1.0), -blur(n[..., 1] / n[..., 2], 1.0)
    k = h.shape[0] / tile
    a = np.concatenate([gx.ravel(), gy.ravel()]) * k
    b = np.concatenate([sx.ravel(), sy.ravel()])
    c = [float(np.corrcoef(g.ravel(), s.ravel())[0, 1]) if g.std() > 0 and s.std() > 0 else 0.0 for g, s in ((gx, sx), (gy, sy))]
    return float((a * b).sum() / max((a * a).sum(), 1e-12)), c


# ---------------------------------------------------------------------------------------------------- operators


def flatten(m, sigma=0.10, amount=0.85, chroma=0.6, height=0.0):
    """Removes blotches larger than `sigma` (fraction of the tile) that would show the tile grid from afar."""
    c = m['colour']
    s = sigma * c.shape[0]
    low = blur(c, s)
    mean = c.mean(axis=(0, 1))
    lum, mean_l = low @ LUMA, float(mean @ LUMA)
    c = c * (mean_l / np.maximum(lum, 1e-4))[..., None] ** amount
    if chroma:
        tint = (low / np.maximum(lum, 1e-4)[..., None]) / (mean / mean_l)
        c = c / np.maximum(tint, 0.05) ** chroma
    m['colour'] = np.clip(c, 0, 4)
    if height:
        h = m['height']
        m['height'] = h - (blur(h, s) - h.mean()) * height
    return m


def delight(m, amount=1.0):
    """Regresses log-luminance against the normal's x, y and removes that part: directional light of the photo."""
    lum = np.log(np.maximum(m['colour'] @ LUMA, 1e-3))
    nx, ny = m['normal'][..., 0], m['normal'][..., 1]
    a = np.column_stack([nx.ravel(), ny.ravel(), np.ones(nx.size)])
    k, *_ = np.linalg.lstsq(a[::7], lum.ravel()[::7], rcond=None)
    shade = np.clip(k[0] * nx + k[1] * ny, -0.7, 0.7) * amount
    m['colour'] = m['colour'] * np.exp(-shade)[..., None]
    m['light'] = [round(float(k[0]), 3), round(float(k[1]), 3)]
    return m


def saturate(m, k):
    lum = (m['colour'] @ LUMA)[..., None]
    m['colour'] = np.clip(lum + (m['colour'] - lum) * k, 0, 4)
    return m


def contrast(m, k):
    """Scales the luminance contrast around the mean (log space keeps the hue)."""
    lum = np.maximum(m['colour'] @ LUMA, 1e-4)
    mean = np.exp(np.log(lum).mean())
    m['colour'] = m['colour'] * ((lum / mean) ** (k - 1))[..., None]
    return m


def relight(m, strength):
    """Scales the slopes of the normal map."""
    n = m['normal'].copy()
    n[..., :2] *= strength
    m['normal'] = n / np.linalg.norm(n, axis=2, keepdims=True)
    m['relief'] *= strength
    return m


def add_height(m, h_m, weight_normal=1.0):
    """Adds a height field in metres to a material: height, normal and occlusion follow."""
    n0, tile = m['normal'], m['tile']
    n1 = normals_from_height(h_m * weight_normal, tile)
    n = np.dstack([n0[..., 0] / n0[..., 2] + n1[..., 0] / n1[..., 2], n0[..., 1] / n0[..., 2] + n1[..., 1] / n1[..., 2],
                   np.ones_like(h_m)])
    m['normal'] = n / np.linalg.norm(n, axis=2, keepdims=True)
    total = m['height'] * m['relief'] + h_m
    lo, hi = np.percentile(total, [0.2, 99.8])
    m['height'], m['relief'] = (total - lo) / max(hi - lo, 1e-6), float(hi - lo)
    m['ao'] = m['ao'] * ao_from_height(h_m, tile)
    return m


def mix(a, b, w):
    """b over a with the weight map w (0–1); the tile size is that of a."""
    w3 = w[..., None]
    out = {'tile': a['tile'], 'assets': list(dict.fromkeys(a['assets'] + b['assets'])), 'fit': a['fit']}
    for k in ('colour', 'normal'):
        out[k] = a[k] * (1 - w3) + b[k] * w3
    out['normal'] /= np.linalg.norm(out['normal'], axis=2, keepdims=True)
    for k in ('rough', 'ao'):
        out[k] = a[k] * (1 - w) + b[k] * w
    ha, hb = (a['height'] - a['height'].mean()) * a['relief'], (b['height'] - b['height'].mean()) * b['relief']
    h = ha * (1 - w) + hb * w
    out['relief'] = float(h.max() - h.min())
    out['height'] = (h - h.min()) / max(out['relief'], 1e-6)
    return out


def rescale(m, tile):
    """Declares another real-world size; the relief keeps the slopes."""
    m['relief'] *= tile / m['tile']
    m['tile'] = tile
    return m


def calibrate(m, albedo, keep=0.0):
    """Mean linear albedo → target. keep: share of the source's own hue that stays."""
    target = np.asarray(albedo, np.float32)
    for _ in range(4):  # clipping of highlights shifts the mean a little
        mean = np.clip(m['colour'], 0, 0.98).mean(axis=(0, 1))
        gain = target / np.maximum(mean, 1e-5)
        if keep:
            grey = float(target @ LUMA) / float(mean @ LUMA)
            gain = gain * (1 - keep) + grey * keep
        m['colour'] = np.clip(m['colour'] * gain, 0, 0.98)
    return m


# ---------------------------------------------------------------------------------------------------- recipes
# Every recipe returns the finished material; `ground` names match classes.json. Tile sizes in metres are the scan's
# own where published, else derived from a known part (brick course 7.7 cm, small sett 9 cm, slab 30 cm …).


def simple(asset, tile, albedo, *, flat=0.10, amount=0.85, chroma=0.6, sat=1.0, con=1.0, normal=1.0, keep=0.0, rough=None,
           light=1.0, crop=None, rot90=0, height=0.0):
    m = source(asset, tile, crop, rot90)
    if light:
        delight(m, light)
    flatten(m, flat, amount, chroma, height)
    if con != 1:
        contrast(m, con)
    if sat != 1:
        saturate(m, sat)
    if normal != 1:
        relight(m, normal)
    if rough:
        lo, hi = rough
        a, b = np.percentile(m['rough'], [2, 98])
        m['rough'] = lo + (hi - lo) * np.clip((m['rough'] - a) / max(b - a, 1e-3), 0, 1)
    return calibrate(m, albedo, keep)


def cracks(seed, tile, cells, width):
    """A periodic network of meandering cracks, 0 … 1 (1 = in the crack), part of the lines fading out; width in metres."""
    rng = np.random.default_rng(seed)
    p = rng.uniform(0, 1, (cells, 2))
    y, x = np.meshgrid((np.arange(SIZE) + 0.5) / SIZE, (np.arange(SIZE) + 0.5) / SIZE, indexing='ij')
    x = x + 0.020 * noise(seed + 1, 0.16) + 0.0020 * noise(seed + 2, 0.02)
    y = y + 0.020 * noise(seed + 3, 0.16) + 0.0020 * noise(seed + 4, 0.02)
    d1 = d2 = np.full((SIZE, SIZE), 9.0)
    v1 = v2 = np.zeros((SIZE, SIZE, 2))
    for cx, cy in p:
        for ox in (-1, 0, 1):
            for oy in (-1, 0, 1):
                v = np.dstack([cx + ox - x, cy + oy - y])
                d = (v**2).sum(axis=2)
                first, second = d < d1, (d >= d1) & (d < d2)
                v2 = np.where(first[..., None], v1, np.where(second[..., None], v, v2))
                d2 = np.where(first, d1, np.where(second, d, d2))
                v1, d1 = np.where(first[..., None], v, v1), np.where(first, d, d1)
    e = v2 - v1
    edge = ((v1 + v2) / 2 * e).sum(axis=2) / np.maximum(np.linalg.norm(e, axis=2), 1e-6) * tile  # metres to the border of the cell
    there = smoothstep(-0.5, 0.5, noise(seed + 5, 0.45, octaves=2))
    w = width * (0.45 + 0.75 * there) * np.exp(0.35 * noise(seed + 6, 0.05))
    px = tile / SIZE
    return (np.clip((w / 2 - edge) / px + 0.5, 0, 1) * np.minimum(w / px, 1) * there).astype(np.float32)


def asphalt_worn():
    """Yard asphalt: greyer than a road, stained along a network of cracks with dust and moss in them."""
    m = simple('Asphalt020L', 2.6, (0.15, 0.146, 0.139), rough=(0.78, 0.95))
    c = simple('Asphalt026A', 2.6, (0.15, 0.146, 0.139), flat=0.2, amount=0.5, rough=(0.8, 0.95))
    lum = blur(c['colour'] @ LUMA, 0.7)
    wide = np.clip(1 - blur(lum, 4) / blur(lum, 45), 0, 1)  # the dirty strip along a crack tells where one runs
    line = np.clip(1 - lum / blur(lum, 7), 0, 1)
    crack = np.maximum(smoothstep(0.10, 0.30, line) * smoothstep(0.03, 0.14, wide), cracks(171, 2.6, 9, 0.0050))
    m['colour'] = m['colour'] * (1 - 0.70 * crack - 0.22 * blur(crack, 5) - 0.40 * np.clip(wide, 0, 0.25))[..., None]
    m['assets'] += c['assets']
    add_height(m, -blur(crack, 0.8) * 0.004)
    return calibrate(m, (0.15, 0.146, 0.139))


def ploughed():
    """Harrowed / ploughed loam: clods in shallow furrows that run along v (up in the image), 8 per tile (0.30 m apart)."""
    m = source('ph:brown_mud_dry', 1.3)
    delight(m)
    flatten(m, 0.08, 0.95, 0.9, 0.7)
    big = source('ph:brown_mud_03', 1.3)
    delight(big)
    flatten(big, 0.08, 0.95, 0.9, 0.5)
    calibrate(big, m['colour'].mean(axis=(0, 1)))
    w = smoothstep(-0.5, 0.7, noise(11, 0.3))
    m = rescale(mix(m, big, w), 2.4)  # 2.4 m tile: loam clods grow to 5–15 cm
    x = (np.arange(SIZE) + 0.5) / SIZE
    wobble = noise(12, 0.35, octaves=3) * 0.0045 + noise(13, 0.08, octaves=2) * 0.0025
    phase = (x[None, :] + wobble) * 8 * 2 * np.pi
    ridge = (0.5 + 0.5 * np.cos(phase)) ** 1.3  # rounded ridges, narrow furrow
    crumble = noise(14, 0.05, octaves=3)
    m['colour'] = m['colour'] * (0.72 + 0.46 * ridge)[..., None]
    add_height(m, ridge * 0.065 + crumble * 0.004 * (0.4 + ridge))
    m['rough'] = np.clip(m['rough'], 0.85, 1)
    return calibrate(m, (0.112, 0.082, 0.055))


def needles():
    """Spruce / pine floor: needles and twigs with cushions of moss."""
    base = source('ph:forest_leaves_04', 1.5)
    delight(base)
    flatten(base, 0.07, 1.0, 0.8, 0.6)
    calibrate(base, (0.108, 0.070, 0.038), 0.2)
    moss = source('Moss001', 1.5, crop=(2, 2))
    delight(moss)
    flatten(moss, 0.05, 1.0, 0.7, 0.5)
    saturate(moss, 0.8)
    calibrate(moss, (0.056, 0.062, 0.022), 0.1)
    # small cushions, evenly strewn: large patches would repeat visibly
    w = smoothstep(0.55, 1.5, noise(21, 0.11, octaves=5) + (moss['height'] - 0.5) * 1.1)
    m = mix(base, moss, w * 0.85)
    add_height(m, blur(w, 5) * 0.008)
    flatten(m, 0.06, 0.7, 0.5)
    return calibrate(m, (0.088, 0.066, 0.036), 0.5)


def heath():
    """Grey dune / heath floor: moss, crowberry litter, reindeer lichen (pale) and a little bare sand."""
    moss = source('Moss001', 1.6, crop=(2, 2))
    delight(moss)
    flatten(moss, 0.05, 1.0, 0.7, 0.5)
    saturate(moss, 0.75)
    calibrate(moss, (0.066, 0.066, 0.030), 0.1)
    litter = source('ph:forrest_ground_01', 1.6)
    delight(litter)
    flatten(litter, 0.07, 1.0, 0.9, 0.5)
    saturate(litter, 0.6)  # the scan is pinkish
    calibrate(litter, (0.115, 0.088, 0.055), 0.1)
    m = mix(moss, litter, smoothstep(-0.7, 0.8, noise(31, 0.13, octaves=5)))
    # lichen: finely branched pale grey-green cushions
    cushion = noise(32, 0.085, octaves=4) + 0.35 * noise(33, 0.03, octaves=2)
    w = smoothstep(1.25, 2.2, cushion) * 0.85
    grain = np.clip(1 + 0.26 * noise(34, 0.012, octaves=2), 0.35, 1.8)
    lichen = np.array([0.190, 0.190, 0.140], np.float32)[None, None] * grain[..., None]
    m['colour'] = m['colour'] * (1 - w[..., None]) + lichen * w[..., None]
    add_height(m, blur(w, 3) * (0.007 + 0.003 * noise(34, 0.012, octaves=2)))
    flatten(m, 0.06, 0.7, 0.5)
    return calibrate(m, (0.104, 0.088, 0.053), 0.5)


def sand_dry():
    """Fine Wadden Sea sand (0.2 mm) with wind ripples; dark heavy minerals collect in the troughs."""
    m = source('Ground055L', 4.0)
    delight(m)
    flatten(m, 0.12, 1.0, 1.0, 0.8)
    h = m['height'] - blur(m['height'], 25)
    h = h / h.std()
    grain = 1 + 0.045 * noise(41, 0.006, octaves=2)
    tone = 1 + 0.06 * np.tanh(h) + 0.02 * noise(42, 0.3)
    base = np.array([0.46, 0.385, 0.275], np.float32) * (tone * grain)[..., None]
    base *= 1 + np.array([-0.02, 0.0, 0.03], np.float32) * np.tanh(-h)[..., None]
    m['colour'] = base * (0.7 + 0.3 * (m['colour'] @ LUMA) / (m['colour'] @ LUMA).mean())[..., None]
    m['rough'] = np.clip(0.93 + 0.03 * noise(43, 0.02), 0.85, 1)
    return calibrate(m, (0.45, 0.375, 0.265))


def sand_wet():
    """Beach near the water line: firm, darker, low ripples, a few shells."""
    m = simple('Ground059', 1.8, (0.225, 0.190, 0.140), flat=0.12, amount=1.0, chroma=1.0, sat=0.8, height=0.8)
    h = m['height'] - blur(m['height'], 25)
    wet = smoothstep(0.4, -0.8, h / h.std())  # water stays in the troughs
    m['rough'] = np.clip(0.55 - 0.30 * wet + 0.03 * noise(51, 0.02), 0.12, 0.75)
    m['colour'] = m['colour'] * (1 - 0.16 * wet)[..., None]
    return calibrate(m, (0.225, 0.190, 0.140))


def mud():
    """Tidal mud: grey-brown silt with worm casts, glistening."""
    m = source('Ground052', 1.6)
    delight(m)
    flatten(m, 0.10, 1.0, 1.0, 0.8)
    saturate(m, 0.7)
    casts = smoothstep(2.0, 2.9, noise(61, 0.035, octaves=2))
    add_height(m, casts * 0.006 + blur(noise(62, 0.16, octaves=3), 3) * 0.0016)
    h = m['height'] - blur(m['height'], 30)
    film = smoothstep(0.5, -0.9, h / h.std() + 0.5 * noise(63, 0.25))
    m['colour'] = m['colour'] * (1 - 0.22 * film + 0.10 * casts)[..., None]
    m['rough'] = np.clip(0.52 - 0.34 * film + 0.25 * casts, 0.1, 0.85)
    return calibrate(m, (0.125, 0.110, 0.084))


def snow():
    m = source('Snow010A', 2.5)
    flatten(m, 0.12, 1.0, 1.0, 0.7)
    saturate(m, 0.3)
    h = m['height'] - blur(m['height'], 40)
    grain = noise(71, 0.006, octaves=2)
    m['colour'] = m['colour'] * (1 + 0.02 * np.tanh(h / h.std()) + 0.012 * grain)[..., None]
    m['rough'] = np.clip(0.72 + 0.10 * grain, 0.45, 1)
    return calibrate(m, (0.845, 0.860, 0.885))


def brick_white():
    """Whitewashed brick (old houses on Fanø): the courses show as relief, lime wash with a trace of the brick."""
    m = source('ph:medieval_red_brick', 2.0)
    delight(m)
    lum = m['colour'] @ LUMA
    detail = lum / blur(lum, 30)
    relight(m, 0.6)
    n = m['normal'].copy()
    n[..., :2] = blur(n[..., :2], 1.6) * 1.1 + n[..., :2] * 0.15  # layers of lime round every edge off
    n[..., 2] = 1
    m['normal'] = n / np.linalg.norm(n, axis=2, keepdims=True)
    m['height'] = blur(m['height'], 1.5)
    m['ao'] = np.clip(1 - (1 - blur(m['ao'], 1.2)) * 0.55, 0, 1)
    stain = 1 + 0.035 * noise(81, 0.25) + 0.02 * noise(82, 0.02)
    tone = (0.88 + 0.12 * np.clip(detail, 0.3, 1.6)) * (0.82 + 0.18 * m['ao']) * stain
    worn = smoothstep(2.35, 3.0, noise(83, 0.05, octaves=4) + 0.4 * noise(84, 0.4))[..., None] * 0.55
    brick = m['colour'] / m['colour'].mean(axis=(0, 1)) * np.array([0.33, 0.20, 0.14], np.float32)
    white = np.array([0.68, 0.665, 0.625], np.float32) * tone[..., None]
    m['colour'] = white * (1 - worn) + brick * worn
    m['rough'] = np.clip(0.85 + 0.05 * noise(85, 0.02), 0.7, 1)
    return calibrate(m, (0.68, 0.665, 0.625))


def brick_old():
    m = simple('ph:red_brick', 1.4, (0.265, 0.128, 0.085), flat=0.25, amount=0.7, chroma=0.3, keep=0.5, rough=(0.75, 0.97))
    # the scan has cement in the joints, the old houses of Fanø lime
    lum = (m['colour'] @ LUMA)[..., None]
    grey = 1 - smoothstep(0.10, 0.45, (m['colour'].max(axis=2) - m['colour'].min(axis=2)) / np.maximum(m['colour'].max(axis=2), 1e-3))
    joint = (grey * smoothstep(0.62, 0.35, m['height']))[..., None]
    lime = np.array([0.42, 0.385, 0.33], np.float32) * (lum / np.median(lum)) ** 0.6
    m['colour'] = m['colour'] * (1 - 0.75 * joint) + lime * 0.75 * joint
    return m


def timber_beam():
    """Weathered, tarred oak; the grain runs along v. The renderer maps u across the beam."""
    m = simple('Wood062', 0.6, (0.052, 0.040, 0.031), flat=0.12, amount=1.0, chroma=1.0, con=1.25, rot90=1, rough=(0.62, 0.9))
    grain = noise(91, 0.40, octaves=3, stretch=(0.03, 1.0))
    crack = smoothstep(1.7, 2.5, noise(92, 0.55, octaves=3, stretch=(0.022, 1.0)))
    m['colour'] = m['colour'] * (1 + 0.10 * grain - 0.6 * crack)[..., None]
    add_height(m, grain * 0.0003 - blur(crack, 1) * 0.004)
    return calibrate(m, (0.052, 0.040, 0.031))


#: cross-sections of roof tiles in metres, left to right: the roll on the right covers the rim of the next tile
PANTILE = dict(cover=(0.205, 0.333), cols=13, rows=8, thick=0.020,  # S-shaped clay pantile (Hohlpfanne, vingetagsten)
               profile=((0, .017), (.018, .008), (.045, .002), (.075, 0), (.108, .005), (.138, .021), (.165, .037), (.186, .042), (.208, .035), (.226, .022), (.236, .013)))
DOUBLE_ROLL = dict(cover=(0.300, 0.3375), cols=9, rows=8, thick=0.021,  # concrete tile with two rolls (Frankfurter Pfanne)
                   profile=((0, .013), (.015, .004), (.035, 0), (.085, 0), (.102, .008), (.120, .023), (.136, .027), (.152, .023), (.170, .008), (.187, 0), (.236, 0), (.253, .008), (.271, .023), (.287, .027),
                            (.303, .023), (.320, .010), (.331, .004)))


#: Roofs are seen from the side of their eaves: what stands out moves up the slope by this share of its height. A flat picture
#: with straight edges looks like shingles; the wave along every overlap is what makes pantiles.
LEAN = 0.75


def roof_tiles(shape, albedo, *, seed, vary, dirt, lichen, rough):
    """
    A roof laid tile by tile: each one is a little askew and lies on the one below. Clay differs from tile to tile, dirt
    and moss gather in the pans below every overlap, lichens sit on the rolls.
    """
    from scipy.interpolate import PchipInterpolator
    rng = np.random.default_rng(seed)
    cw, ch = shape['cover']
    tile, big = cw * shape['cols'], SIZE * 2
    px = tile / big
    profile = PchipInterpolator(*np.array(shape['profile']).T)
    width, length = shape['profile'][-1][0], ch + 0.07
    z = np.full((big, big), -1.0, np.float32)
    tone, across, along = np.ones((big, big, 3), np.float32), np.zeros_like(z), np.zeros_like(z)
    for j in range(shape['rows']):
        for i in range(shape['cols']):
            x0, y0 = i * cw + rng.normal(0, 0.0012), j * ch + rng.normal(0, 0.0022)
            ix = np.arange(int((x0 - 0.01) / px), int((x0 + width + 0.01) / px))
            iy = np.arange(int((y0 - 0.01) / px), int((y0 + length + 0.01) / px))
            x, y = np.meshgrid((ix + 0.5) * px - x0, (iy + 0.5) * px - y0)
            a = rng.normal(0, 0.004)
            x, y = x + a * y, y - a * x
            y = y - LEAN * profile(np.clip(x, 0, width))
            inside = (x > 0) & (x < width) & (y > 0) & (y < length) & (width - x + y > 0.016)
            h = profile(np.clip(x, 0, width)) + shape['thick'] * (1 - y / ch) + rng.normal(0, 0.0011)
            lip = np.clip(1 - y / 0.010, 0, 1)  # rounded lower edge
            h = np.where(inside, h - 0.008 * (1 - np.sqrt(1 - lip**2)), -1).astype(np.float32)
            at = np.ix_(big - 1 - iy % big, ix % big)
            top = h > z[at]
            q = np.clip(rng.normal(0, 1, 2), -1.4, 1.4)  # an odd one out would show the repeat
            c = np.exp(q[0] * vary) * np.exp(q[1] * vary * 0.55 * np.array([0.35, -0.55, -1.0]))  # from orange to brown-red
            for target, value in ((z, h), (across, x), (along, y)):
                target[at] = np.where(top, value, target[at])
            tone[at] = np.where(top[..., None], c, tone[at])
    pan = smoothstep(0.016, 0.0, profile(np.clip(across, 0, width)))  # 1 = where the water runs
    below = np.exp(-np.maximum(ch - along, 0) / 0.05)  # right under the edge of the tile above
    streak = noise(seed + 1, 0.10, big, 4, (0.16, 1.0))
    grain = noise(seed + 2, 0.006, big, 3)
    cloud = noise(seed + 3, 0.09, big, 5)
    soil = np.clip((0.35 * pan + 0.65 * below * (0.5 + 0.5 * pan)) * (1 + 0.45 * cloud) + 0.10 * streak, 0, 1) * dirt
    spots = noise(seed + 4, 0.012, big, 4) + 0.55 * noise(seed + 5, 0.16, big, 4) - 0.7 * pan
    crust = smoothstep(2.1 - lichen, 2.9 - lichen, spots)
    c = np.asarray(albedo, np.float32) * tone * (1 + 0.045 * grain + 0.05 * streak + 0.05 * cloud)[..., None]
    dark = np.array([0.050, 0.047, 0.036], np.float32) * (1 + 0.25 * grain)[..., None]
    c = c * (1 - soil[..., None]) + dark * soil[..., None]
    # the gap under the edge of the tile above is black, and it follows the wave of that tile
    c = c * (1 - 0.82 * np.exp(-(np.maximum(ch - along, 0) / 0.017) ** 2))[..., None]
    # from afar the relief is finer than a pixel: some of the shade between the rolls lies in the colour
    rise = profile(np.clip(across, 0, width)) / max(v for _, v in shape['profile'])
    c = c * (0.58 + 0.42 * np.clip(rise, 0, 1))[..., None]
    pale = np.array([0.215, 0.212, 0.150], np.float32) * (1 + 0.18 * grain)[..., None]
    c = c * (1 - 0.7 * crust[..., None]) + pale * 0.7 * crust[..., None]
    z = z + 0.00012 * grain + 0.0010 * crust
    n = normals_from_height(z, tile)
    size = (SIZE, SIZE)
    n = cv2.resize(n, size, interpolation=cv2.INTER_AREA)
    z = cv2.resize(z, size, interpolation=cv2.INTER_AREA)
    m = {'tile': tile, 'assets': [], 'fit': [1.0, 1.0], 'colour': cv2.resize(np.maximum(c, 0), size, interpolation=cv2.INTER_AREA), 'normal': n / np.linalg.norm(n, axis=2, keepdims=True),
         'relief': float(np.ptp(z)), 'height': (z - z.min()) / np.ptp(z), 'ao': ao_from_height(z, tile, 1.15)}
    m['rough'] = np.clip(rough + cv2.resize(0.03 * grain + 0.20 * soil + 0.18 * crust, size, interpolation=cv2.INTER_AREA), 0.3, 1)
    flatten(m, 0.16, 0.6, 0.5)
    return calibrate(m, albedo, 0.2)


def bitumen():
    """Mineral-surfaced roofing felt: strips of 1 m along v with welded laps."""
    m = simple('Asphalt015', 2.0, (0.078, 0.076, 0.073), crop=(2, 2), flat=0.06, amount=1.0, normal=0.45, rough=(0.8, 0.95))
    u = (np.arange(SIZE) + 0.5) / SIZE * 2  # 1 m strips
    wobble = blur(noise(101, 0.3, octaves=3), 4) * 0.004
    d = ((u[None, :] + wobble) % 1.0)
    lap = smoothstep(0.0, 0.006, d) * smoothstep(0.12, 0.10, d)  # the upper sheet overlaps by 10 cm
    seam = np.exp(-(((d + 0.5) % 1 - 0.5) / 0.006) ** 2)
    patch = blur(noise(102, 0.35, octaves=4), 3)
    m['colour'] = m['colour'] * (1 + 0.07 * patch - 0.45 * seam + 0.03 * lap)[..., None]
    add_height(m, lap * 0.004 + blur(patch, 6) * 0.0012)
    return calibrate(m, (0.078, 0.076, 0.073))


def metal():
    """Trapezoidal sheet, painted: neutral, tinted by the building colour; screws stay visible."""
    m = source('ph:box_profile_metal_sheet', 2.0)
    delight(m)
    lum = m['colour'] @ LUMA
    m['colour'] = np.repeat((lum / lum.mean())[..., None], 3, axis=2) * 0.42
    contrast(m, 0.6)
    m['rough'] = np.clip(0.42 + 0.06 * noise(111, 0.15) + (m['rough'] - m['rough'].mean()) * 0.6, 0.25, 0.8)
    dirt = np.clip(1 + 0.05 * noise(112, 0.5, stretch=(0.05, 1.0)), 0.8, 1.15)  # run-off streaks
    m['colour'] = m['colour'] * dirt[..., None]
    return calibrate(m, (0.425, 0.43, 0.43))


def bark_beech():
    """Smooth silver-grey bark with pale crustose lichens and fine horizontal wrinkles."""
    m = source('ph:chinese_hackberry_bark', 1.4)
    delight(m)
    flatten(m, 0.10, 0.9, 1.0, 0.6)
    saturate(m, 0.2)
    contrast(m, 0.55)
    # short shallow creases, only here and there; mottled crusts; a thin green film of algae
    crease = np.clip(noise(121, 0.12, octaves=3, stretch=(1.0, 0.10)) - 1.0, 0, 2) * smoothstep(-0.2, 1.2, noise(123, 0.3, octaves=3))
    m['colour'] = m['colour'] * (1 - 0.10 * crease)[..., None]
    mottle = noise(124, 0.12, octaves=6, stretch=(1.0, 0.7))
    pale = smoothstep(0.5, 1.1, mottle + 0.4 * noise(125, 0.02, octaves=3))
    m['colour'] = m['colour'] * (1 + 0.05 * mottle + 0.13 * pale)[..., None]
    algae = smoothstep(-0.6, 2.2, noise(122, 0.35, octaves=6) - 0.5 * pale)[..., None]
    m['colour'] = m['colour'] * (1 + algae * (np.array([-0.12, -0.03, -0.20], np.float32)))
    add_height(m, crease * -0.0008 + 0.0002 * mottle)
    m['rough'] = np.clip(m['rough'], 0.7, 0.95)
    return calibrate(m, (0.215, 0.212, 0.186))


def bark_birch():
    """Silver birch: white cork with horizontal lenticels, black rhomboid cracks (built on a scanned bark)."""
    m = source('ph:sakura_bark', 1.2)
    delight(m)
    flatten(m, 0.06, 1.0, 1.0, 0.9)
    lum = m['colour'] @ LUMA
    detail = np.clip(lum / blur(lum, 12), 0.5, 1.6)
    peel = noise(131, 0.30, octaves=4, stretch=(1.0, 0.35))
    white = np.array([0.66, 0.635, 0.59], np.float32) * (0.80 + 0.20 * detail)[..., None] * (1 + 0.05 * peel)[..., None]
    warm = smoothstep(0.6, 2.0, noise(132, 0.25, octaves=4, stretch=(0.4, 1.0)))[..., None] * 0.35
    white = white * (1 - warm) + np.array([0.60, 0.47, 0.37], np.float32) * detail[..., None] * warm
    # lenticels: thin dark horizontal dashes
    rng = np.random.default_rng(133)
    dash = np.zeros((SIZE, SIZE), np.float32)
    for _ in range(420):
        x, y = rng.integers(0, SIZE, 2)
        w = int(rng.gamma(2.2, 12)) + 5
        t = float(rng.uniform(0.8, 2.6))
        for ox in (-SIZE, 0, SIZE):
            for oy in (-SIZE, 0, SIZE):
                cv2.ellipse(dash, (int(x + ox), int(y + oy)), (w, max(1, int(t))), float(rng.uniform(-3, 3)), 0, 360, float(rng.uniform(0.35, 0.9)), -1, cv2.LINE_AA)
    # black fissured patches: rhomboids and "eyebrows" under old branches, frayed along the cork layers
    fiss = np.zeros((SIZE, SIZE), np.float32)
    fray = noise(134, 0.10, octaves=5, stretch=(1.0, 0.5))
    fine = noise(135, 0.03, octaves=3, stretch=(1.0, 0.35))
    yy, xx = np.mgrid[0:SIZE, 0:SIZE].astype(np.float32)
    for i in range(9):
        cx, cy = rng.uniform(0, SIZE, 2)
        big = i < 4
        hw, hh = (rng.uniform(45, 80), rng.uniform(60, 130)) if big else (rng.uniform(16, 40), rng.uniform(14, 45))
        dx = np.abs((xx - cx + SIZE / 2) % SIZE - SIZE / 2)
        dy = (yy - cy + SIZE / 2) % SIZE - SIZE / 2
        dy = np.abs(dy - dx * rng.uniform(0.2, 0.7)) / hh  # the sides hang down: chevron
        d = (dx / hw) ** 1.2 + dy**1.1 + fray * 0.30 + fine * 0.10
        fiss = np.maximum(fiss, smoothstep(1.05, 0.55, d) * rng.uniform(0.75, 1.0))
    rough_bark = source('Bark001', 1.2, size=SIZE)
    flatten(rough_bark, 0.1, 1, 1)
    dark = rough_bark['colour'] / rough_bark['colour'].mean(axis=(0, 1)) * np.array([0.060, 0.052, 0.045], np.float32)
    white = white * (1 - 0.72 * dash)[..., None]
    f = fiss[..., None]
    m['colour'] = white * (1 - f) + dark * f
    relight(m, 0.5)
    m['normal'] = m['normal'] * (1 - f) + rough_bark['normal'] * f
    m['normal'] /= np.linalg.norm(m['normal'], axis=2, keepdims=True)
    m['ao'] = np.clip(m['ao'] * (1 - fiss * 0.9) + rough_bark['ao'] * fiss * 0.9, 0, 1)
    add_height(m, -dash * 0.0012 - blur(fiss, 2.5) * 0.006 + (rough_bark['height'] - 0.5) * 0.008 * fiss)
    m['rough'] = np.clip(0.62 + 0.3 * fiss + 0.15 * dash, 0.4, 1)
    m['assets'] += rough_bark['assets']
    return calibrate(m, (0.52, 0.495, 0.455))


def floor(make, albedo, rough, **kw):
    """A tileable scene of the foliage step (leaves, blades) as ground material."""
    import materials_foliage
    m = getattr(materials_foliage, make)()
    m['rough'] = np.clip(rough + 0.12 * (0.5 - m['height']), 0.5, 1)
    flatten(m, **kw)
    return calibrate(m, albedo, 0.5)


GROUND = {
    'asphalt': lambda: simple('Asphalt031', 1.6, (0.098, 0.098, 0.099), flat=0.06, amount=1.0, con=0.85, rough=(0.78, 0.95)),
    'asphalt_worn': asphalt_worn,
    'paving_slabs': lambda: simple('PavingStones038', 2.4, (0.29, 0.278, 0.258), flat=0.16, sat=0.7, chroma=0.9, rough=(0.7, 0.92)),
    'paving_blocks': lambda: simple('PavingStones109', 2.0, (0.225, 0.220, 0.208), flat=0.12, sat=0.8, rough=(0.72, 0.92)),
    'cobblestone': lambda: simple('PavingStones070', 1.15, (0.158, 0.148, 0.136), flat=0.12, amount=0.8, sat=0.85, rough=(0.55, 0.9)),
    'clinker': lambda: simple('PavingStones118', 1.8, (0.225, 0.122, 0.085), flat=0.12, keep=0.15, rough=(0.65, 0.9)),
    'concrete': lambda: simple('Concrete047A', 2.5, (0.335, 0.322, 0.295), flat=0.05, amount=1.0, chroma=1.0, sat=0.6, con=0.9, rough=(0.75, 0.95)),
    'gravel': lambda: simple('Gravel033', 2.0, (0.245, 0.222, 0.186), flat=0.08, amount=1.0, chroma=0.8, rough=(0.8, 0.97)),
    'gravel_fine': lambda: simple('Gravel036L', 2.0, (0.31, 0.28, 0.232), flat=0.07, amount=1.0, chroma=1.0, rough=(0.82, 0.97)),
    'dirt': lambda: simple('Ground103', 1.8, (0.178, 0.137, 0.094), flat=0.08, amount=1.0, chroma=0.9, sat=0.9, rough=(0.85, 1.0)),
    'ballast': lambda: simple('Rocks006', 2.2, (0.150, 0.132, 0.114), flat=0.07, amount=1.0, chroma=0.8, rough=(0.75, 0.95)),
    'lawn': lambda: simple('Grass005', 1.5, (0.056, 0.096, 0.024), flat=0.06, amount=1.0, chroma=0.6, keep=0.1, rough=(0.7, 0.95)) | {'relief': 0.02},
    'meadow': lambda: floor('meadow_floor', (0.074, 0.098, 0.031), 0.86, sigma=0.06, amount=1.0, chroma=0.8),
    # the same plants from the air, drawn where single ones are too far away or seen from above
    'tussock': lambda: floor('tussock_floor', (0.140, 0.125, 0.062), 0.9, sigma=0.12, amount=0.6, chroma=0.5),
    'marram': lambda: floor('marram_floor', (0.205, 0.185, 0.115), 0.9, sigma=0.12, amount=0.5, chroma=0.4),
    'heather': lambda: floor('heather_floor', (0.090, 0.076, 0.045), 0.92, sigma=0.12, amount=0.6, chroma=0.5),
    'soil': lambda: simple('ph:brown_mud_dry', 1.3, (0.150, 0.110, 0.073), flat=0.08, amount=1.0, chroma=0.9, height=0.6, rough=(0.88, 1.0)),
    'ploughed': ploughed,
    'leaf_litter': lambda: floor('beech_floor', (0.160, 0.103, 0.057), 0.82, sigma=0.08, amount=0.9, chroma=0.6),
    'needles': needles,
    'heath': heath,
    'sand_dry': sand_dry,
    'sand_wet': sand_wet,
    'mud': mud,
    'rock': lambda: simple('Rock030', 2.0, (0.215, 0.193, 0.158), flat=0.12, chroma=0.7, con=0.9, height=0.3, rough=(0.75, 0.95)),
    'snow': snow,
}

def photographed(names, columns=2, rows=2):
    """Windows or doors from photos as one layer."""
    import materials_photos
    return materials_photos.atlas(names, columns, rows, SIZE, 1.0)


def old_thatch(name, albedo):
    import materials_photos
    m = materials_photos.surface(name, SIZE, 0.03)
    flatten(m, 0.3, 0.75, 0.35)
    return calibrate(m, albedo)


FACADE = {
    'brick_red': lambda: simple('Bricks101', 1.5, (0.275, 0.122, 0.080), flat=0.14, keep=0.1, rough=(0.7, 0.95)),
    'brick_dark': lambda: simple('ph:red_brick_03', 1.0, (0.135, 0.078, 0.062), flat=0.14, keep=0.1, rough=(0.6, 0.9)),
    'brick_yellow': lambda: simple('Bricks053', 1.38, (0.45, 0.355, 0.215), flat=0.14, keep=0.7, rough=(0.7, 0.95)),
    'brick_white': brick_white,
    'plaster_smooth': lambda: simple('ph:plastered_wall', 2.0, (0.63, 0.61, 0.57), flat=0.08, amount=1.0, chroma=1.0, sat=0.6, normal=0.7, rough=(0.82, 0.95)),
    'plaster_rough': lambda: simple('ph:white_stucco_02', 1.8, (0.60, 0.58, 0.535), flat=0.06, amount=1.0, chroma=1.0, sat=0.3, rough=(0.85, 0.98)),
    'wood_planks': lambda: simple('ph:brown_planks_03', 1.0, (0.200, 0.160, 0.118), flat=0.20, amount=0.7, rough=(0.7, 0.95)),
    'timber_beam': timber_beam,
    'roof_tiles': lambda: roof_tiles(PANTILE, (0.360, 0.112, 0.045), seed=141, vary=0.15, dirt=0.5, lichen=0.06, rough=0.66),
    'roof_tiles_dark': lambda: roof_tiles(DOUBLE_ROLL, (0.064, 0.062, 0.062), seed=151, vary=0.07, dirt=0.35, lichen=0.0, rough=0.62),
    'slate': lambda: simple('ph:grey_roof_tiles_02', 1.5, (0.088, 0.092, 0.100), flat=0.14, sat=0.7, rough=(0.45, 0.8)),
    'bitumen': bitumen,
    'metal_corrugated': metal,
    'thatch': lambda: simple('ph:riet_01', 2.5, (0.165, 0.143, 0.112), flat=0.06, amount=1.0, chroma=1.0, rough=(0.88, 1.0)),
    'concrete_panel': lambda: simple('Concrete007', 5.0, (0.36, 0.348, 0.322), flat=0.10, chroma=1.0, sat=0.5, rough=(0.7, 0.92)),
    'stone_wall': lambda: simple('Bricks113A', 2.2, (0.245, 0.200, 0.145), flat=0.16, keep=0.15, rough=(0.8, 0.97)),
    # burnt in field kilns: every brick has its own red, the joints are pale lime
    'brick_old': brick_old,
    'thatch_moss': lambda: old_thatch('thatch_moss', (0.135, 0.108, 0.066)),
    'thatch_grey': lambda: old_thatch('thatch_grey', (0.150, 0.138, 0.112)),
    'windows_framed': lambda: photographed(['blue1', 'blue2', 'blue3', 'blue4']),
    'windows_small': lambda: photographed(['small1', 'small2', 'small3', 'small4']),
    'windows_three': lambda: photographed(['three1', 'three2', 'three3', 'three4']),
    'doors': lambda: photographed(['blue', 'brown', 'double', 'glazed', 'black', 'oak', 'blue_green', 'double_green'], 4, 2),
}
BARK = {
    'beech': bark_beech,
    'oak': lambda: simple('Bark001', 1.0, (0.128, 0.115, 0.092), flat=0.14, sat=0.9, rough=(0.85, 1.0)),
    'spruce': lambda: simple('Bark006', 1.0, (0.150, 0.122, 0.100), flat=0.10, chroma=0.5, sat=0.8, rough=(0.8, 0.98)),
    'pine': lambda: simple('ph:pine_bark', 1.6, (0.190, 0.118, 0.080), flat=0.12, keep=0.1, rough=(0.8, 0.98)),
    'birch': bark_birch,
}
SETS = {'ground': GROUND, 'facade': FACADE, 'bark': BARK}
#: a joint, rib or tile edge lies exactly on the border of the scan: a real step there is no seam
JOINTED = {'brick_white', 'roof_tiles', 'roof_tiles_dark', 'bitumen', 'concrete_panel', 'wood_planks', 'metal_corrugated'}
NOTES = {
    'ploughed': 'furrows run along v (image up), 0.30 m apart: rotate to the row direction of the field',
    'sand_dry': 'wind ripple crests run along u (image right): rotate them across the wind',
    'timber_beam': 'grain along v; tile = 0.6 m',
    'bitumen': 'strips along v, 1 m wide',
    'metal_corrugated': 'ribs along v; neutral, multiply with the building colour',
    'thatch': 'reed ends point down the slope (−v)',
    'roof_tiles': 'S-shaped clay pantiles, 13 × 8 per tile (20.5 × 33.3 cm); rows run along u, the slope goes down −v',
    'roof_tiles_dark': 'concrete tiles with two rolls, 9 × 8 per tile (30 × 33.8 cm); rows run along u, the slope goes down −v',
    'slate': 'rows run along u, the slope goes down −v',
    'brick_white': 'relief of the courses under lime wash',
    'mud': 'low roughness in the hollows: water film',
    'sand_wet': 'low roughness in the ripple troughs: water film',
}
#: size targets of the colour part in KB (albedo, normal); the quality follows, noisy scans hide its artefacts
BUDGET = (122, 155)

# ---------------------------------------------------------------------------------------------------- output


def finish(m):
    """→ (albedo RGBA u8, normal RGBA u8)."""
    h = m['height']
    lo, hi = np.percentile(h, [0.3, 99.7])
    m['relief'] = float(m['relief'] * (hi - lo))
    h = np.clip((h - lo) / max(hi - lo, 1e-6), 0, 1)
    m['height'] = h
    # a periodic surface has no slope on average; scans that were not quite level get one
    xy = m['normal'][..., :2] / m['normal'][..., 2:]
    n = np.dstack([xy - xy.mean(axis=(0, 1)), np.ones_like(h)])
    m['normal'] = n / np.linalg.norm(n, axis=2, keepdims=True)
    # never fully transparent: decoders that premultiply would lose the colour there
    a = np.dstack([to_srgb(m['colour']), 0.06 + 0.94 * h])
    n = np.dstack([m['normal'][..., 0] * 0.5 + 0.5, m['normal'][..., 1] * 0.5 + 0.5, m['rough'], 0.06 + 0.94 * np.clip(m['ao'], 0, 1)])
    return tuple((np.clip(x, 0, 1) * 255 + 0.5).astype(np.uint8) for x in (a, n))


def webp(pixels, quality, alpha_quality=100, method=6):
    b = io.BytesIO()
    Image.fromarray(pixels).save(b, 'WEBP', quality=quality, alpha_quality=alpha_quality, method=method, exact=True, use_sharp_yuv=True)
    return b.getvalue()


def quality_for(rgb, kb, lo=42, hi=90):
    """Highest WebP quality whose colour part stays below kb."""
    while hi - lo > 2:
        q = (lo + hi) // 2
        lo, hi = (q, hi) if len(webp(rgb, q, method=4)) <= kb * 1024 else (lo, q)
    return lo


def coarse_alpha(a, levels=20):
    """
    Height and occlusion at half resolution in `levels` steps: WebP stores alpha without loss, at full detail it
    would be larger than the colour.
    """
    half = cv2.resize(a, (a.shape[1] // 2, a.shape[0] // 2), interpolation=cv2.INTER_AREA).astype(np.float32)
    half = np.round(half / 255 * (levels - 1)) / (levels - 1) * 255
    return np.repeat(np.repeat(half.round().astype(np.uint8), 2, 0), 2, 1)


def save_packed(path: Path, rgba, kb):
    path.parent.mkdir(parents=True, exist_ok=True)
    q = quality_for(rgba[..., :3], kb)
    path.write_bytes(webp(np.dstack([rgba[..., :3], coarse_alpha(rgba[..., 3])]), q))
    return q


def load_rgba(path):
    return np.asarray(Image.open(path).convert('RGBA'))


def seam_ratio(img):
    """Step across the tile border relative to the strongest steps inside (joints, edges): ≤ 1 = seamless."""
    f = img.astype(np.float32)
    out = []
    for axis in (1, 0):
        inside = np.abs(np.diff(f, axis=axis)).mean(axis=(1 - axis, 2))
        edge = np.abs(f.take(0, axis) - f.take(-1, axis)).mean()
        out.append(float(edge / max(np.percentile(inside, 98), 1.0)))
    return tuple(out)


def source_entry(asset):
    if asset.startswith('ph:'):
        return {'asset': asset[3:], 'provider': 'Poly Haven', 'url': f'https://polyhaven.com/a/{asset[3:]}', 'licence': LICENCE}
    return {'asset': asset, 'provider': 'ambientCG', 'url': f'https://ambientcg.com/a/{asset}', 'licence': LICENCE}


#: made by this pipeline without a scan
PROCEDURAL = {'asset': 'procedural', 'provider': 'this pipeline', 'licence': LICENCE}


def bake_one(job):
    kind, name = job
    m = SETS[kind][name]()
    m['colour'] = np.clip(m['colour'], 0.004, 0.98)
    albedo, normal = m['packed'] if 'packed' in m else finish(m)
    pa, pn = OUT / kind / f'{name}_a.webp', OUT / kind / f'{name}_n.webp'
    qa, qn = save_packed(pa, albedo, BUDGET[0] * m.get('detail', 1)), save_packed(pn, normal, BUDGET[1])
    back = load_rgba(pn)[..., :2].astype(np.float32) / 127.5 - 1
    err = np.degrees(np.sqrt(((back - (normal[..., :2].astype(np.float32) / 127.5 - 1)) ** 2).sum(axis=2)).mean())
    mean = to_linear(load_rgba(pa)[..., :3] / 255).mean(axis=(0, 1))
    entry = {
        'a': f'{kind}/{pa.name}', 'n': f'{kind}/{pn.name}', 'tile': round(m['tile'], 3), 'relief': round(m['relief'], 4),
        'albedo': [round(float(v), 4) for v in mean], 'roughness': round(float(m['rough'].mean()), 3),
        'source': m.get('sources') or [source_entry(a) for a in m['assets']] or [PROCEDURAL],
    }
    if name in NOTES:
        entry['note'] = NOTES[name]
    info = {'fit': [round(v, 2) for v in m['fit']], 'light': m.get('light'),
            'seam': [round(v, 2) for v in (*seam_ratio(albedo[..., :3]), *seam_ratio(normal[..., :3]))],
            'normal_error_deg': round(float(err), 2), 'q': (qa, qn), 'kb': (pa.stat().st_size // 1024, pn.stat().st_size // 1024)}
    return kind, name, entry, info


PACKING = {
    'a': 'RGB = albedo (sRGB), A = height: h = (A − 0.06) / 0.94, × relief = metres',
    'n': 'RG = tangent normal x, y (OpenGL, +y = image up, n = rg·2 − 1), B = roughness, A = ambient occlusion (0.06 … 1)',
    'load': "createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) – alpha holds data",
    'tint': 'to give a surface the colour C (linear): texel / albedo · C; albedo = mean linear RGB of the layer',
}


#: which layer serves the material codes of the other products (PRODUCTS.md: roads.pMat, buildings.bWallMat / bRoofMat)
USE = {
    'road': ['ground/asphalt', 'ground/asphalt_worn', 'ground/paving_slabs', 'ground/clinker', 'ground/cobblestone', 'ground/gravel', 'ground/dirt', 'ground/concrete', 'ground/concrete',
             'ground/ballast', None, 'facade/wood_planks', 'facade/wood_planks', 'ground/meadow'],
    'wall': ['facade/plaster_rough', 'facade/brick_red', 'facade/brick_yellow', 'facade/plaster_smooth', 'facade/wood_planks', 'facade/concrete_panel', 'facade/metal_corrugated', 'facade/stone_wall',
             None, 'facade/brick_white'],
    'roof': ['facade/roof_tiles', 'facade/slate', 'facade/bitumen', 'facade/metal_corrugated', 'facade/thatch', 'ground/gravel_fine', 'ground/meadow', None],
}


def write_manifest(sets: dict):
    """Merges baked sets into materials.json (the foliage step adds its own sets)."""
    path = OUT / 'materials.json'
    doc = json.loads(path.read_text()) if path.exists() else {}
    doc = {'version': 1, 'created': datetime.date.today().isoformat(), 'licence': LICENCE, 'packing': PACKING, 'use': USE, 'sets': doc.get('sets', {})}
    for kind, value in sets.items():
        doc['sets'][kind] = value
    doc['sets'] = {k: doc['sets'][k] for k in ('ground', 'facade', 'bark', 'leaves', 'plants', 'litter') if k in doc['sets']}
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + '\n')


def bake(names):
    jobs = [(k, n) for k, s in SETS.items() for n in s if not names or k in names or n in names]
    path = OUT / 'materials.json'
    old = json.loads(path.read_text())['sets'] if path.exists() else {}
    sets = {k: {n: e for n, e in old.get(k, {}).get('materials', {}).items() if n in SETS[k]} for k in SETS}
    with ProcessPoolExecutor(2) as ex:
        for kind, name, entry, info in ex.map(bake_one, jobs):
            sets[kind][name] = entry
            print(f'{kind}/{name}: {info}', flush=True)
            v = sets[kind]
            order = [n for n in SETS[kind] if n in v]
            write_manifest({kind: {'size': SIZE, 'layers': order, 'materials': {n: v[n] for n in order}}})


# ---------------------------------------------------------------------------------------------------- preview, check


def lit(a, n, sun=(-0.55, 0.45, 0.45), view_scale=1.0):
    """Simple lit render of a texture pair under a low sun and a blue sky (linear in, sRGB u8 out)."""
    al = to_linear(a[..., :3] / 255)
    v = n.astype(np.float32) / 255
    nx, ny = v[..., 0] * 2 - 1, v[..., 1] * 2 - 1
    nz = np.sqrt(np.clip(1 - nx**2 - ny**2, 0.02, 1))
    s = np.array(sun, np.float32)
    s /= np.linalg.norm(s)
    d = np.clip(nx * s[0] + ny * s[1] + nz * s[2], 0, 1)
    hv = s + np.array([0, 0, 1], np.float32)
    hv /= np.linalg.norm(hv)
    spec = np.clip(nx * hv[0] + ny * hv[1] + nz * hv[2], 0, 1)
    rough = np.clip(v[..., 2], 0.05, 1)
    p = 2 / rough**4 - 1.9
    spec = 0.04 * (p + 2) / 8 * spec**p * d
    sky = np.array([0.30, 0.38, 0.52], np.float32) * v[..., 3:4]
    c = al * (d[..., None] * np.array([1.9, 1.75, 1.5], np.float32) + sky) + spec[..., None] * 1.6
    return (to_srgb(c * view_scale) * 255).astype(np.uint8)


def preview(path, names, cell=512, reps=2):
    doc = json.loads((OUT / 'materials.json').read_text())
    items = [(k, n, e) for k, s in doc['sets'].items() if 'materials' in s for n, e in s['materials'].items() if not names or n in names or k in names]
    cols = max(1, min(len(items), 1600 // cell))
    rows = (len(items) + cols - 1) // cols
    sheet = np.full((rows * (cell + 16), cols * cell, 3), 255, np.uint8)
    for i, (k, n, e) in enumerate(items):
        im = lit(load_rgba(OUT / e['a']), load_rgba(OUT / e['n']))
        im = np.tile(im, (reps, reps, 1))
        im = cv2.resize(im, (cell, cell), interpolation=cv2.INTER_AREA)
        y, x = i // cols * (cell + 16), i % cols * cell
        sheet[y + 16:y + 16 + cell, x:x + cell] = im
        cv2.putText(sheet, f'{k}/{n} {e["tile"]}m', (x + 3, y + 12), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (0, 0, 0), 1, cv2.LINE_AA)
    Image.fromarray(sheet).save(path)


def check():
    doc = json.loads((OUT / 'materials.json').read_text())
    classes = json.loads((SHARED / 'classes.json').read_text())
    errors = []
    for name in classes['materials']:
        if name != 'photo' and name not in doc['sets']['ground']['layers']:
            errors.append(f'ground material {name} is missing')
    listed = {'materials.json'}
    for codes in doc['use'].values():
        for path in filter(None, codes):
            kind, name = path.split('/')
            if name not in doc['sets'][kind]['materials']:
                errors.append(f'use: {path} is missing')
    for kind, s in doc['sets'].items():
        if sorted(s['layers']) != sorted(s['materials']):
            errors.append(f'{kind}: layers and materials differ')
        for name, e in s['materials'].items():
            for key in ('a', 'n'):
                listed.add(e[key])
                im = Image.open(OUT / e[key])
                if im.format != 'WEBP' or im.size != (s['size'], s['size']) or im.mode != 'RGBA':
                    errors.append(f'{e[key]}: {im.format} {im.size} {im.mode}')
            a, n = load_rgba(OUT / e['a']), load_rgba(OUT / e['n'])
            if 'cells' not in e:
                xy = n[..., :2].astype(np.float32) / 127.5 - 1
                lum = float(np.dot(e['albedo'], LUMA))
                if np.abs(xy.mean(axis=(0, 1))).max() > 0.06:
                    errors.append(f'{kind}/{name}: normals lean {xy.mean(axis=(0, 1))}')
                if (xy**2).sum(axis=2).mean() > 0.5:
                    errors.append(f'{kind}/{name}: normals too steep')
                if not 0.02 < lum < 0.9:
                    errors.append(f'{kind}/{name}: albedo {lum:.3f}')
                if max(*seam_ratio(a[..., :3]), *seam_ratio(n[..., :3])) > 1.9 and name not in JOINTED:
                    errors.append(f'{kind}/{name}: visible seam {seam_ratio(a[..., :3])} {seam_ratio(n[..., :3])}')
                if a[..., 3].std() < 5:
                    errors.append(f'{kind}/{name}: no height')
            else:
                for c in e['cells']:
                    x, y, w, h = (round(v * s['size']) for v in c['rect'])
                    if min(x, y) < 0 or w < 64 or h < 64 or x + w > s['size'] or y + h > s['size']:
                        errors.append(f'{kind}/{name}/{c["id"]}: rect {c["rect"]}')
                    part = a[y:y + h, x:x + w, 3]
                    if (part > 127).mean() < 0.02:
                        errors.append(f'{kind}/{name}/{c["id"]}: empty cell')
                    if max(part[0].max(), part[:, 0].max(), part[:, -1].max()) > 0:
                        errors.append(f'{kind}/{name}/{c["id"]}: touches the border of its cell')
    files = {str(p.relative_to(OUT)) for p in OUT.rglob('*') if p.is_file()}
    for extra in sorted(files - listed):
        errors.append(f'{extra}: not listed')
    total = sum((OUT / f).stat().st_size for f in files)
    if total > 28 * 2**20:
        errors.append(f'{total / 2**20:.1f} MB is over the budget of 28 MB')
    print(f'{len(files)} files, {total / 2**20:.2f} MB, ' + ', '.join(f'{k}: {len(s["layers"])}' for k, s in doc['sets'].items()))
    for e in errors:
        print('ERROR', e)
    return not errors


if __name__ == '__main__':
    args = sys.argv[1:]
    if args and args[0] == 'check':
        sys.exit(0 if check() else 1)
    if args and args[0] == 'preview':
        preview(args[1], args[2:])
    else:
        bake([a for a in args if a != 'bake'])
