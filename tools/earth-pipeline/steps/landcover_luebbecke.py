#!/usr/bin/env python3
"""Land cover and inland water of the hero area Lübbecke → class.pmtiles, water.bin.gz, landcover.meta.json.

    python steps/landcover_luebbecke.py photo        aerial photos (RGB + near infrared, two flights) on the working grid
    python steps/landcover_luebbecke.py train        photo classifier: sealed · bare · grass · woody · water
    python steps/landcover_luebbecke.py classify     its probabilities for the whole box
    python steps/landcover_luebbecke.py water        water polygons and stream ribbons (+ bog pools from the photos)
    python steps/landcover_luebbecke.py roads        carriageway widths measured in the photos
    python steps/landcover_luebbecke.py fields       crop class, field id, row direction
    python steps/landcover_luebbecke.py compose      class raster (z17 grid)
    python steps/landcover_luebbecke.py tiles        class.pmtiles, meta
    python steps/landcover_luebbecke.py check        structural self-check
    python steps/landcover_luebbecke.py all

Everything is worked out on one raster: the web-mercator pixel grid of zoom 17 (512 px tiles, 40960 × 24576 px, 0.365 m on
the ground), in blocks of 4096 px. Web mercator is conformal, so shapes and directions are true; lengths are divided by
SCALE = cos(latitude).

Where the classes come from (later wins):
  1. land use of the cadastre (ALKIS) says what a place *is* – garden, farmyard, industry, forest, verge …
  2. two aerial photos (DOP: May 2024 north / early spring 2022 south of N 5796 km; iDOP: leaf-off, whole box) and the surface
     heights say what *covers* it – a gradient-boosted classifier trained on certain spots of the maps (road axes,
     eroded cores of the state's land cover) finds sealed ground, bare ground, grass, woody plants and water per pixel
  3. declared crops (LWK) per field; forest type from the evergreen crowns in the leaf-off photo; clearings from canopy height
     and the bark-beetle map
  4. pitches, squares, car parks, rails, roads and paths (OSM geometry, widths measured in the photos where possible)
  5. water polygons and streams, buildings (ALKIS footprints)
"""
from __future__ import annotations

import json
import math
import os
import pickle
import sys
import time
import warnings
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault('OMP_NUM_THREADS', '1')

import cv2  # noqa: E402
import geopandas as gpd  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import rasterio  # noqa: E402
import shapely  # noqa: E402
from numba import njit  # noqa: E402
from rasterio.enums import Resampling  # noqa: E402
from rasterio.features import rasterize  # noqa: E402
from rasterio.transform import from_origin  # noqa: E402
from rasterio.vrt import WarpedVRT  # noqa: E402
from scipy import ndimage as ndi  # noqa: E402

from lp import config  # noqa: E402
from lp.classes import pyramid  # noqa: E402
from lp.fetch import fetch  # noqa: E402
from lp.water import CANAL, DITCH, HARBOUR, LAKE, NAMES, POND, POOL, STREAM, WaterMesh, check_water  # noqa: E402

warnings.filterwarnings('ignore', category=UserWarning)
cv2.setNumThreads(1)

A = config.area('luebbecke')
RAW = A.cache()
WORK = A.cache('landcover')
C = config.CLASS_ID
WORKERS = 3

Z = 17
BLOCK = 4096
_x0, _x1, _y0, _y1 = A.tile_range(Z)
W, H = (_x1 - _x0 + 1) * 512, (_y1 - _y0 + 1) * 512
EARTH = 20037508.342789244
PX = 2 * EARTH / 2**Z / 512  # web-mercator metres per pixel
X0, Y0 = _x0 * 512 * PX - EARTH, EARTH - _y0 * 512 * PX
SCALE = math.cos(math.radians(A.lat0))  # ground metres per web-mercator metre
M = 1 / (PX * SCALE)  # pixels per ground metre
BLOCKS = [(i, j) for j in range(H // BLOCK) for i in range(W // BLOCK)]
#: photo flights: south of this northing the DOP is from another year and season
SEAM_N = 5796000.0


# ---------------------------------------------------------------------------------------------------------- working grid
@dataclass(frozen=True)
class Win:
    """A window of the working grid (may reach over its edge)."""

    c: int
    r: int
    w: int
    h: int

    @property
    def transform(self):
        return from_origin(X0 + self.c * PX, Y0 - self.r * PX, PX, PX)

    @property
    def box(self):
        return shapely.box(X0 + self.c * PX, Y0 - (self.r + self.h) * PX, X0 + (self.c + self.w) * PX, Y0 - self.r * PX)

    def pad(self, n):
        return Win(self.c - n, self.r - n, self.w + 2 * n, self.h + 2 * n)


def block(i, j):
    return Win(i * BLOCK, j * BLOCK, BLOCK, BLOCK)


def mosaic(win: Win, load, shape=(), dtype=np.uint8, step=BLOCK):
    """Assembles a window from blocks; load(i, j) → array (BLOCK, BLOCK, …). Outside the grid: edge pixels."""
    out = np.zeros((win.h, win.w, *shape), dtype)
    c0, c1, r0, r1 = max(win.c, 0), min(win.c + win.w, W), max(win.r, 0), min(win.r + win.h, H)
    if c1 <= c0 or r1 <= r0:
        return out
    for j in range(r0 // step, (r1 - 1) // step + 1):
        for i in range(c0 // step, (c1 - 1) // step + 1):
            y0, y1, x0, x1 = max(r0, j * step), min(r1, (j + 1) * step), max(c0, i * step), min(c1, (i + 1) * step)
            out[y0 - win.r:y1 - win.r, x0 - win.c:x1 - win.c] = load(i, j)[y0 - j * step:y1 - j * step, x0 - i * step:x1 - i * step]
    t, b, le, ri = r0 - win.r, win.r + win.h - r1, c0 - win.c, win.c + win.w - c1
    if t or b or le or ri:
        inner = out[t:win.h - b, le:win.w - ri]
        out = np.pad(inner, [(t, b), (le, ri)] + [(0, 0)] * len(shape), mode='edge')
    return out


def photo(win: Win, layer: str):
    """layer: dop_rgb, dop_nir, idop_rgb, idop_nir → uint8 (RGB order)."""
    grey = layer.endswith('nir')

    def load(i, j):
        im = cv2.imread(str(WORK / f'photo/{layer}_{i}_{j}.jpg'), cv2.IMREAD_GRAYSCALE if grey else cv2.IMREAD_COLOR)
        return im if grey else im[..., ::-1]
    return mosaic(win, load, () if grey else (3,))


def warp(win: Win, path, resampling=Resampling.bilinear, dtype=np.float32):
    with rasterio.open(RAW / path) as s, WarpedVRT(s, crs='EPSG:3857', transform=win.transform, width=win.w, height=win.h, resampling=resampling) as v:
        return v.read(1).astype(dtype)


def heights(win: Win):
    """Surface above ground: h1 from the LiDAR flight of February 2023 (whole box, leaf-off), h5 finer in and around the towns."""
    dom, dgm = warp(win, 'dom1.vrt'), warp(win, 'dgm1.vrt')
    h1 = np.where((dom > -500) & (dgm > -500), dom - dgm, 0)
    h5 = warp(win, 'ndom50.vrt')
    h5 = np.where(h5 > -500, h5, h1)
    return np.maximum(h1, 0).astype(np.float32), np.maximum(h5, 0).astype(np.float32)


def rast(shapes, win: Win, fill=0, dtype=np.uint8, touched=False):
    """shapes: [(geometry, value)] in EPSG:3857, painted in order."""
    shapes = [(g, v) for g, v in shapes if g is not None and not g.is_empty]
    if not shapes:
        return np.full((win.h, win.w), fill, dtype)
    return rasterize(shapes, (win.h, win.w), fill=fill, transform=win.transform, all_touched=touched, dtype=dtype)


class Layer:
    """Vector layer in EPSG:3857 with a spatial index and value columns."""

    def __init__(self, geoms, **cols):
        self.g = np.asarray(geoms, dtype=object)
        self.cols = {k: np.asarray(v) for k, v in cols.items()}
        self.tree = shapely.STRtree(self.g)

    def query(self, win: Win):
        return np.sort(self.tree.query(win.box, predicate='intersects'))

    def paint(self, win: Win, col, fill=0, dtype=np.uint8):
        return rast([(self.g[k], self.cols[col][k]) for k in self.query(win)], win, fill, dtype)

    def mask(self, win: Win, where=None):
        k = self.query(win)
        if where is not None:
            k = k[where[k]]
        return rast([(self.g[i], 1) for i in k], win).astype(bool)


def read(path, layer, **kw) -> gpd.GeoDataFrame:
    g = gpd.read_file(RAW / path, layer=layer, **kw).to_crs(3857)
    g['geometry'] = shapely.make_valid(shapely.force_2d(g.geometry.values))
    return g


def store(name, obj):
    """Our own intermediates only."""
    part = WORK / f'{name}.pkl.part'
    part.write_bytes(pickle.dumps(obj, 5))
    part.rename(WORK / f'{name}.pkl')
    load.cache_clear()


@lru_cache(maxsize=6)
def load(name):
    return pickle.loads((WORK / f'{name}.pkl').read_bytes())  # our own intermediate, written by store()


def parallel(fn, jobs, workers=WORKERS, label=''):
    t = time.time()
    with ProcessPoolExecutor(workers) as ex:
        for n, res in enumerate(ex.map(fn, jobs), 1):
            if n % 10 == 0 or n == len(jobs):
                print(f'{label} {n}/{len(jobs)}  {time.time() - t:.0f} s', flush=True)
            yield res


# ---------------------------------------------------------------------------------------------------------------- photos
def step_photo():
    (WORK / 'photo').mkdir(exist_ok=True)

    def job(a):
        layer, i, j = a
        service = layer.rsplit('_', 1)[0]
        w, n = X0 + i * BLOCK * PX, Y0 - j * BLOCK * PX
        fetch(f'https://www.wms.nrw.de/geobasis/wms_nw_{service}', WORK / f'photo/{layer}_{i}_{j}.jpg', {
            'SERVICE': 'WMS', 'REQUEST': 'GetMap', 'VERSION': '1.3.0', 'LAYERS': f'nw_{layer}', 'STYLES': '', 'CRS': 'EPSG:3857',
            'BBOX': f'{w},{n - BLOCK * PX},{w + BLOCK * PX},{n}', 'WIDTH': BLOCK, 'HEIGHT': BLOCK, 'FORMAT': 'image/jpeg'}, timeout=300)
    jobs = [(la, i, j) for la in ('idop_rgb', 'idop_nir', 'dop_rgb', 'dop_nir') for i, j in BLOCKS]
    with ThreadPoolExecutor(5) as ex:
        list(ex.map(job, jobs))
    print('photos:', len(jobs), 'blocks')


# ---------------------------------------------------------------------------------------------------- photo classification
PHOTO = ('sealed', 'bare', 'grass', 'woody', 'water')
SEALED, BARE, GRASS, WOODY, WATER = range(5)


class Source:
    """Photos (8 bit) and heights of a window; features() works on a few rows at a time to keep the memory small."""

    def __init__(self, win: Win):
        self.win = win
        self.photos = [(photo(win, f'{k}_rgb'), photo(win, f'{k}_nir')) for k in ('dop', 'idop')]
        self.h1, self.h5 = heights(win)

    def features(self, r0, r1, pad=24):
        """→ float32 (22 features, r1 − r0, w): both flights, their vegetation index at three scales, texture, heights."""
        a, b = max(r0 - pad, 0), min(r1 + pad, self.win.h)
        box = lambda x, n: cv2.blur(x, (n, n), borderType=cv2.BORDER_REPLICATE)  # noqa: E731
        out = []
        for rgb, nir in self.photos:
            r, g, bl = (rgb[a:b, :, k].astype(np.float32) for k in range(3))
            n = nir[a:b].astype(np.float32)
            lum = (r + g + bl) / 3
            ndvi = (n - r) / (n + r + 12)
            l3 = box(lum, 3)
            sd = np.sqrt(np.maximum(box(lum * lum, 7) - box(lum, 7) ** 2, 0))
            out += [l3, box(n, 3), box(ndvi, 3), box(ndvi, 9), box(ndvi, 41), box(r - bl, 5) / (l3 + 12), box(g - (r + bl) / 2, 5) / (l3 + 12), sd, box(lum, 25)]
        h1, h5 = self.h1[a:b], self.h5[a:b]
        out += [h1, h5, box(h5, 9)]
        # the two flights of the DOP: May (north) and early spring (south)
        y = Y0 - (self.win.r + np.arange(a, b) + 0.5) * PX
        out.append(np.repeat((y > _seam_y())[:, None], self.win.w, 1).astype(np.float32))
        return np.stack([f[r0 - a:r1 - a] for f in out])


STRIP = 512


_seam = None


def _seam_y():
    """The DOP seam as a web-mercator y (it runs along a grid line, 30 m of slope over the box do not matter)."""
    global _seam
    if _seam is None:
        from pyproj import Transformer
        _seam = Transformer.from_crs(25832, 3857, always_xy=True).transform(474500, SEAM_N)[1]
    return _seam


PAVED = {'asphalt', 'paved', 'concrete', 'paving_stones', 'sett', 'cobblestone', 'concrete:plates'}
LOOSE = {'gravel', 'compacted', 'fine_gravel', 'unpaved', 'dirt', 'ground', 'pebblestone', 'earth', 'sand'}


def certain_spots():
    """Vector part of the training labels."""
    li = read('osm.gpkg', 'lines')
    hw = li[li.highway.notna() & li.tunnel.isna() & li.bridge.isna()]
    big = hw.highway.isin(['primary', 'secondary', 'tertiary', 'residential', 'unclassified'])
    road = hw[big & ~hw.surface.isin(LOOSE)].buffer(1.6 / SCALE)
    track = hw[hw.highway.isin(['track', 'path']) & hw.surface.isin(LOOSE - {'dirt', 'ground', 'earth'})].buffer(0.6 / SCALE)
    ar = read('osm.gpkg', 'areas')
    clay = ar[(ar.leisure == 'pitch') & ar.tags.str.contains('clay|sand|tennis', na=False)].buffer(-2 / SCALE)
    n = read('alkis.gpkg', 'Nutzung')
    built = n[n.nutzart.isin(['Industrie- und Gewerbefläche', 'Platz', 'Wohnbaufläche', 'Fläche gemischter Nutzung', 'Fläche besonderer funktionaler Prägung'])]
    b = read('alkis.gpkg', 'GebauedeBauwerk')
    f = read('fields.gpkg', 'tschlag')
    return {'road': Layer(road.values), 'track': Layer(track.values), 'clay': Layer(clay.values), 'built': Layer(built.geometry.values),
            'building': Layer(b.geometry.values), 'field': Layer(f.geometry.values)}


def _sample(a):
    i, j = a
    rng = np.random.default_rng(i * 100 + j)
    win = block(i, j)
    t = load('train_layers')
    lc = warp(win, 'landcover_1m.tif', Resampling.nearest, np.uint8)
    src = Source(win)
    h1, h5 = src.h1, src.h5
    cv = lambda m, r: cv2.erode(m.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))).astype(bool)  # noqa: E731
    near = cv2.dilate(t['building'].mask(win).astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
    field = t['field'].mask(win)
    low = (h5 < 0.4) & (h1 < 0.4) & ~near
    lab = np.full(near.shape, 255, np.uint8)
    lab[cv(lc == 5, 7) & low & ~field] = GRASS
    lab[cv(lc == 2, 5) & low & t['built'].mask(win)] = SEALED
    lab[cv(lc == 4, 6) & low] = BARE
    lab[cv(np.isin(lc, (8, 9, 11)), 3) & (h5 > 1.2) & (h1 > 0.8) & ~near] = WOODY
    lab[t['track'].mask(win) & low] = BARE
    lab[t['clay'].mask(win) & low] = BARE
    lab[t['road'].mask(win) & low] = SEALED
    lab[cv(np.isin(lc, (13, 14)), 5) & (h1 < 0.4)] = WATER
    soil = cv(field, 30) & low
    keep = np.zeros(lab.size, bool)  # a random subset, the same number of every label in every block
    for k in range(5):
        idx = np.flatnonzero(lab == k)
        keep[rng.choice(idx, min(len(idx), 6000), replace=False)] = True
    idx = np.flatnonzero(soil)
    keep[rng.choice(idx, min(len(idx), 12000), replace=False)] = True
    keep = keep.reshape(lab.shape)
    xs, ys = [], []
    for r in range(0, win.h, STRIP):
        k = keep[r:r + STRIP]
        x = src.features(r, r + STRIP)[:, k].T
        y = lab[r:r + STRIP][k]
        # bare soil of fields: no green in the photo of either flight; other field pixels say nothing certain
        y[soil[r:r + STRIP][k] & (y == 255) & (x[:, 3] < 0.06) & (x[:, 12] < 0.06)] = BARE
        ok = y != 255
        xs.append(x[ok])
        ys.append(y[ok])
    y = np.concatenate(ys)
    return np.vstack(xs).astype(np.float32), y, np.full(len(y), i + j)


def step_samples():
    store('train_layers', certain_spots())
    parts = list(parallel(_sample, BLOCKS, label='samples'))
    store('samples', (np.vstack([p[0] for p in parts]), np.concatenate([p[1] for p in parts]), np.concatenate([p[2] for p in parts])))


def step_train():
    """A small model on purpose: it has to run on 10⁹ pixels."""
    import lightgbm as lgb
    if not (WORK / 'samples.pkl').exists():
        step_samples()
    x, y, g = load('samples')
    print('samples per class', dict(zip(PHOTO, np.bincount(y).tolist())), flush=True)
    test = g % 5 == 2
    params = dict(objective='multiclass', num_class=5, learning_rate=0.25, num_leaves=31, max_depth=7, min_data_in_leaf=200, feature_fraction=0.7,
                  bagging_fraction=0.5, bagging_freq=1, lambda_l2=5, max_bin=127, num_threads=4, verbosity=-1, seed=7)
    w = len(y) / (5 * np.bincount(y, minlength=5)[y])
    train = lgb.Dataset(x[~test], y[~test], weight=np.sqrt(w[~test]))
    model = lgb.train(params, train, 48)
    p = model.predict(x[test], num_threads=4).argmax(1)
    cm = np.zeros((5, 5), int)
    np.add.at(cm, (y[test], p), 1)
    print('accuracy on held-out blocks', round(float((p == y[test]).mean()), 4))
    print(pd.DataFrame((cm / cm.sum(1, keepdims=True)).round(3), PHOTO, PHOTO), flush=True)
    model.save_model(str(WORK / 'photo_model.txt'))
    store('train_stats', {'samples': np.bincount(y, minlength=5).tolist(), 'accuracy': float((p == y[test]).mean())})


def guided(p, guide, r, eps):
    """Edge-preserving smoothing of p along the grey image `guide` (He et al., guided filter)."""
    k = (2 * r + 1, 2 * r + 1)
    mean = lambda x: cv2.blur(x, k, borderType=cv2.BORDER_REPLICATE)  # noqa: E731
    mi, mp = mean(guide), mean(p)
    a = (mean(guide * p) - mi * mp) / (mean(guide * guide) - mi * mi + eps)
    return mean(a) * guide + mean(mp - a * mi)


@njit(cache=False, fastmath=True)
def _trees(x, root, feature, threshold, child, value, depth, out):
    """Sums the trees of a boosted model; x (rows, features), out (rows, classes); tree t belongs to class t mod classes.
    Leaves point at themselves, so all rows take the same number of steps and the compiler can use vector instructions."""
    rows, k, nf = 512, out.shape[1], x.shape[1]
    b, n, total = np.empty(nf * rows, np.float32), np.empty(rows, np.int32), np.empty((k, rows), np.float32)
    for r0 in range(0, len(x), rows):
        m = min(rows, len(x) - r0)
        for f in range(nf):
            for r in range(m):
                b[f * rows + r] = x[r0 + r, f]
        total[:] = 0
        for t in range(len(root)):
            n[:] = root[t]
            for _ in range(depth[t]):
                for r in range(rows):
                    q = n[r]
                    n[r] = child[2 * q + np.int32(b[feature[q] * rows + r] > threshold[q])]
            c = total[t % k]
            for r in range(rows):
                c[r] += value[n[r]]
        for c in range(k):
            for r in range(m):
                out[r0 + r, c] = total[c, r]


class Model:
    """The LightGBM model as flat arrays – several times faster than its own predict() on one thread."""

    def __init__(self, path):
        feature, threshold, child, value, root, depth, base = [], [], [], [], [], [], 0
        for part in Path(path).read_text().split('\nTree=')[1:]:
            t = dict(line.split('=', 1) for line in part.splitlines() if '=' in line)
            col = lambda key, dtype: np.array(t[key].split(), dtype)  # noqa: B023, E731
            f, leaf = col('split_feature', np.int32), col('leaf_value', np.float32)
            n, m = len(f), len(leaf)
            kids = np.stack([col('left_child', np.int32), col('right_child', np.int32)], 1)
            kids = np.where(kids >= 0, kids, n - kids - 1)  # −1 − leaf → node n + leaf
            level = np.zeros(n + m, int)
            for q in range(n):
                level[kids[q]] = level[q] + 1
            own = np.arange(n, n + m, dtype=np.int32)
            cut = col('threshold', np.float64)
            low = cut.astype(np.float32)
            low = np.where(low > cut, np.nextafter(low, np.float32(-np.inf)), low)  # x ≤ cut stays the same decision in 32 bit
            feature.append(np.r_[f, np.zeros(m, np.int32)])
            threshold.append(np.r_[low, np.full(m, np.inf, np.float32)].astype(np.float32))
            child.append(np.concatenate([kids, np.stack([own, own], 1)]).ravel() + base)
            value.append(np.r_[np.zeros(n, np.float32), leaf])
            root.append(base)
            depth.append(level.max())
            base += n + m
        cat = np.concatenate
        self.args = (np.array(root), cat(feature).astype(np.int32), cat(threshold), cat(child).astype(np.int32), cat(value).astype(np.float32), np.array(depth))

    def __call__(self, x):
        out = np.zeros((len(x), len(PHOTO)), np.float32)
        _trees(np.ascontiguousarray(x, np.float32), *self.args, out)
        out = np.exp(out - out.max(1, keepdims=True))
        return out / out.sum(1, keepdims=True)


_model = None


def _classify(a):
    global _model
    if _model is None:
        _model = Model(WORK / 'photo_model.txt')
    i, j = a
    out = WORK / f'prob/{i}_{j}.npz'
    if out.exists():
        return
    pad = 32
    win = block(i, j).pad(pad)
    src = Source(win)
    p, guide = np.empty((5, win.h, win.w), np.float32), np.empty((2, win.h, win.w), np.float32)
    skip, fine = load('field_cores').mask(win), load('settled').mask(win)  # the crop of a field is declared: only trees matter
    for r in range(0, win.h, STRIP):
        x = src.features(r, min(r + STRIP, win.h))
        guide[:, r:r + STRIP] = x[2], x[0] / 255
        k = skip[r:r + STRIP]
        tree = (x[18] > 1.4) & (x[19] > 0.8)
        y = np.where(np.arange(5)[:, None, None] == np.where(tree, WOODY, GRASS), 1, 0).astype(np.float32)
        coarse = ~(k | fine[r:r + STRIP])  # out in the country every second pixel will do, the filter below finds the edges
        coarse[::2, ::2] = False
        need = ~(k | coarse)
        if need.any():
            y[:, need] = _model(x[:, need].T).T
            y[:, coarse] = y[:, ::2, ::2].repeat(2, 1).repeat(2, 2)[:, coarse]
        p[:, r:r + STRIP] = y
    # smooth along the edges of the finer, true orthophoto: vegetation index and brightness
    g1, g2 = guide
    for k in range(5):
        p[k] = 0.5 * guided(p[k], g1, 3, 4e-4) + 0.5 * guided(p[k], g2, 3, 4e-4)
    p = np.clip(p[:, pad:-pad, pad:-pad], 0, 1)
    p /= p.sum(0, keepdims=True) + 1e-6
    q = np.round(p * 15).astype(np.uint8)
    part = out.with_suffix('.part.npz')
    # sealed | bare, grass | woody, water
    np.savez_compressed(part, a=q[0] | q[1] << 4, b=q[2] | q[3] << 4, c=q[4])
    part.rename(out)


def step_classify():
    (WORK / 'prob').mkdir(exist_ok=True)
    f, n = read('fields.gpkg', 'tschlag'), read('alkis.gpkg', 'Nutzung')
    moor = shapely.union_all(n.geometry[n.nutzart == 'Moor'].values).buffer(200 / SCALE)
    shapely.prepare(moor)
    g = f.geometry.values[~shapely.intersects(moor, f.geometry.values)]
    g = shapely.get_parts(shapely.buffer(g, -9 / SCALE))
    store('field_cores', Layer(g[shapely.area(g) * SCALE**2 > 200]))  # away from the bog and its pools
    built = n.nutzart.isin(['Wohnbaufläche', 'Fläche gemischter Nutzung', 'Fläche besonderer funktionaler Prägung', 'Industrie- und Gewerbefläche', 'Platz', 'Friedhof', 'Moor',
                            'Sport-, Freizeit- und Erholungsfläche', 'Straßenverkehr', 'Bahnverkehr', 'Schiffsverkehr']) & (n.bez != 'Begleitfläche Straßenverkehr')
    store('settled', Layer(shapely.buffer(n.geometry.values[built], 5 / SCALE, quad_segs=2)))
    for _ in parallel(_classify, BLOCKS, label='classify'):
        pass


def probs(win: Win):
    """→ float32 (5, h, w), the photo classifier's probabilities."""
    def one(i, j):
        z = np.load(WORK / f'prob/{i}_{j}.npz')
        return np.dstack([z['a'], z['b'], z['c']])
    q = mosaic(win, one, (3,))
    return np.stack([q[..., 0] & 15, q[..., 0] >> 4, q[..., 1] & 15, q[..., 1] >> 4, q[..., 2]]).astype(np.float32) / 15


# ---------------------------------------------------------------------------------------------------------------- fields
#: LWK crop code → class. The client's calendars: 20 wheat, 21 maize, 22 rapeseed, 23 sugar beet, 24 barley, 27 potato.
CROP_CLASS = {
    'winter_wheat': (112, 115, 116, 156, 157), 'other_cereal': (121, 131, 132, 143), 'maize': (171, 183, 411, 852), 'rapeseed': (311,),
    'root_crop': (413, 603), 'other_crop': (220, 230, 330, 602, 610, 611, 619, 622, 629, 650, 707, 720, 802, 827, 860),
    'field_grass': (422, 423, 424, 425, 433, 434), 'meadow': (459, 480, 492, 592, 822, 825, 826, 834, 994), 'scrub': (841,),
    'rough_grass': (88, 90, 93, 560, 573, 583, 590, 591, 910, 915, 918, 924, 983),
}
CROP = {code: C[name] for name, codes in CROP_CLASS.items() for code in codes}
#: farmland of the cadastre without a declared crop
FARM = {'Ackerland': 0, 'Grünland': C['meadow'], 'Streuobstwiese': C['meadow'], 'Obst- und Nussplantage': C['meadow'], 'Gartenbauland': C['other_crop'],
        'Spargel': C['other_crop'], 'Baumschule': C['rough_grass'], 'Weihnachtsbaumkultur': C['rough_grass']}


def _texture(a):
    """Gradient directions and mean vegetation index of every field in one block."""
    i, j = a
    win = block(i, j)
    f = load('fields_raw')
    k = f['core'].query(win)
    if not len(k):
        return {}
    lab = rast([(f['core'].g[n], int(n) + 1) for n in k], win, dtype=np.int32)
    ids, inv = np.unique(lab, return_inverse=True)
    inv = inv.ravel()
    hist = np.zeros((2, len(ids), 180))
    green = np.zeros((2, len(ids)))
    count = np.bincount(inv, minlength=len(ids))
    for n, name in enumerate(('dop', 'idop')):
        rgb, nir = photo(win, f'{name}_rgb').astype(np.float32), photo(win, f'{name}_nir').astype(np.float32)
        ndvi = (nir - rgb[..., 0]) / (nir + rgb[..., 0] + 12)
        green[n] = np.bincount(inv, ndvi.ravel(), len(ids)) / count
        g = cv2.GaussianBlur(rgb.mean(2) + 60 * ndvi, (0, 0), 1.6)
        gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
        mag = np.minimum(np.hypot(gx, gy), 30)
        # rows run across the gradient; their azimuth (clockwise from north, y down) = the gradient's angle
        az = np.floor(np.degrees(np.arctan2(gy, gx)) % 180).astype(np.int64) % 180
        hist[n] = np.bincount(inv * 180 + az.ravel(), mag.ravel(), len(ids) * 180).reshape(-1, 180)
    return {int(v) - 1: (hist[:, m], green[:, m], int(count[m])) for m, v in enumerate(ids) if v}


def step_fields():
    f = read('fields.gpkg', 'tschlag').explode(index_parts=False)
    f = f[f.geom_type == 'Polygon']
    code = f.use_code.astype(float).astype(int)
    unknown = sorted(set(code) - set(CROP))
    if unknown:
        print('crop codes without a class → other_crop:', unknown)
    cls = code.map(lambda c: CROP.get(c, C['other_crop']))
    n = read('alkis.gpkg', 'Nutzung')
    n = n[(n.nutzart == 'Landwirtschaft') & n.bez.isin(FARM)]
    # farmland nobody declared (paddocks, hobby farms): the rest of the cadastre's areas, without slivers
    tree = shapely.STRtree(f.geometry.values)
    rest, rest_cls = [], []
    r = 4 / SCALE
    for g, bez in zip(n.geometry, n.bez):
        near = tree.query(g, predicate='intersects')
        d = g.difference(shapely.union_all(f.geometry.values[near])) if len(near) else g
        d = d.buffer(-r, join_style='mitre').buffer(r, join_style='mitre').intersection(d)
        for q in getattr(d, 'geoms', [d]):
            if q.geom_type == 'Polygon' and q.area * SCALE**2 > 500:
                rest.append(q)
                rest_cls.append(FARM[bez])
    geoms = np.concatenate([f.geometry.values, np.array(rest, dtype=object)])
    cls = np.concatenate([cls.values, rest_cls]).astype(np.uint8)
    declared = np.arange(len(geoms)) < len(f)
    core = shapely.buffer(geoms, -4 / SCALE)
    core = np.where(shapely.area(core) * SCALE**2 > 300, core, geoms)
    store('fields_raw', {'core': Layer(core)})
    hist, green, count = np.zeros((len(geoms), 2, 180)), np.zeros((len(geoms), 2)), np.zeros(len(geoms))
    for part in parallel(_texture, BLOCKS, label='row directions'):
        for k, (h, g, c) in part.items():
            hist[k] += h
            green[k] += g * c
            count[k] += c
    green /= np.maximum(count, 1)[:, None]
    # undeclared arable land: green in early spring → winter cereal or grass, bare → maize
    for k in np.flatnonzero(cls == 0):
        cls[k] = C['maize'] if green[k, 1] < 0.12 else C['field_grass'] if green[k].min() > 0.3 else (C['winter_wheat'], C['other_cereal'])[k % 2]

    # row direction: the texture's main direction, preferably parallel to a long edge of the field
    smooth = lambda h, s: ndi.gaussian_filter1d(h, s, axis=-1, mode='wrap')  # noqa: E731
    mean = hist.sum(0)
    hist = hist / np.maximum(mean / smooth(mean, 7), 1e-9)  # JPEG blocks prefer 0° and 90°: take out such narrow common peaks
    edges = np.zeros((len(geoms), 180))
    for k, g in enumerate(geoms):
        xy = shapely.get_coordinates(shapely.simplify(g, 2 / SCALE).exterior)
        d = np.diff(xy, axis=0)
        np.add.at(edges[k], np.floor(np.degrees(np.arctan2(d[:, 0], d[:, 1])) % 180).astype(int) % 180, np.hypot(d[:, 0], d[:, 1]))
    edges = smooth(edges, 2.2)
    edges /= edges.max(1, keepdims=True)
    h = smooth(hist, 1.6)
    h = h / np.maximum(h.sum(2, keepdims=True), 1e-9) * 180  # 1 = no preferred direction
    sharp = h.max(2)
    both = h[:, 0] * np.maximum(sharp[:, :1] - 1.15, 0.02) + h[:, 1] * np.maximum(sharp[:, 1:] - 1.15, 0.02)
    score = both / both.max(1, keepdims=True) * (0.35 + edges)
    seen = sharp.max(1) > 1.35
    best = np.where(seen, score.argmax(1), edges.argmax(1))
    source = np.where(seen[:, None], both, edges)
    # centre of the peak
    off = np.arange(-4, 5)
    v = np.take_along_axis(source, (best[:, None] + off) % 180, 1)
    v = np.maximum(v - v.min(1, keepdims=True), 0) ** 2
    angle = (best + 0.5 + (v * off).sum(1) / np.maximum(v.sum(1), 1e-9)) % 180

    # field ids: a stable hash; neighbours differ, also modulo 16 (the client's variants)
    order = np.argsort(-shapely.area(geoms))
    gid = np.zeros(len(geoms), int)
    c = shapely.get_coordinates(shapely.centroid(geoms))
    start = ((c[:, 0] * 7.13 + c[:, 1] * 3.71) % 255).astype(int)
    pairs = shapely.STRtree(geoms).query(geoms, predicate='dwithin', distance=14 / SCALE)
    near = [[] for _ in geoms]
    for u, w in pairs.T:
        if u != w:
            near[u].append(w)
    clash = 0
    for k in order:
        used = {gid[m] % 16 for m in near[k] if gid[m]}
        for t in range(255):
            g = (start[k] + t * 37) % 255 + 1
            if g % 16 not in used:
                break
        else:
            clash += 1
        gid[k] = g
    store('fields', {'geom': Layer(geoms, cls=cls, gid=gid.astype(np.uint8), row=(np.round(angle / 180 * 255) % 256).astype(np.uint8)), 'angle': angle, 'seen': seen,
                     'declared': declared, 'sharp': sharp, 'green': green})
    ha = shapely.area(geoms) * SCALE**2 / 1e4
    print(f'fields: {declared.sum()} declared ({ha[declared].sum():.0f} ha), {(~declared).sum()} others ({ha[~declared].sum():.0f} ha); '
          f'row direction from the photo {seen.mean():.0%} ({ha[seen].sum() / ha.sum():.0%} of the area); id clashes {clash}')
    for k, a in pd.Series(ha).groupby(cls).sum().items():
        print(f'  {config.CLASSES[k]["name"]:14s} {a:7.0f} ha')


# ----------------------------------------------------------------------------------------------------------------- roads
#: highway → (default width, narrowest, widest carriageway in metres, paint order)
WIDTH = {
    'primary': (7.5, 6.5, 9.5, 9), 'primary_link': (5.5, 4.5, 6.5, 8), 'secondary': (6.5, 5.5, 8.5, 8), 'tertiary': (6.0, 4.8, 7.5, 7), 'tertiary_link': (5.0, 4, 6, 7),
    'unclassified': (4.6, 3.0, 7.0, 6), 'residential': (5.0, 3.2, 6.5, 6), 'living_street': (4.6, 3.2, 6.0, 5), 'pedestrian': (4.5, 2.5, 9.0, 5),
    'service': (3.4, 2.4, 6.0, 4), 'track': (3.0, 2.2, 4.5, 3), 'cycleway': (2.3, 1.6, 3.2, 2), 'path': (1.4, 0.9, 3.0, 2), 'footway': (1.8, 1.0, 3.0, 2), 'steps': (2.0, 1.2, 3.0, 2),
    'bridleway': (2.0, 1.4, 3, 2),
}
SURFACE = {
    'asphalt': 'asphalt_road', 'paved': 'asphalt_road', 'concrete': 'concrete', 'concrete:plates': 'concrete', 'concrete:lanes': 'concrete', 'paving_stones': 'paving',
    'bricks': 'paving', 'sett': 'cobble', 'cobblestone': 'cobble', 'unhewn_cobblestone': 'cobble', 'pebblestone': 'cobble', 'compacted': 'gravel_track',
    'fine_gravel': 'gravel_track', 'gravel': 'gravel_track', 'unpaved': 'gravel_track', 'dirt': 'dirt_path', 'ground': 'dirt_path', 'earth': 'dirt_path',
    'dirt/sand': 'dirt_path', 'sand': 'dirt_path', 'mud': 'dirt_path', 'woodchips': 'dirt_path', 'wood': 'dirt_path', 'grass': 'grass', 'metal': 'concrete',
}
GRADE = {'grade1': 'asphalt_road', 'grade2': 'gravel_track', 'grade3': 'gravel_ruts', 'grade4': 'dirt_ruts', 'grade5': 'dirt_ruts'}
REACH, STEP = 9.0, 0.25  # half length and spacing of the cross-sections (m)


def road_surface(hw, tags):
    """→ class name, or gravel_ruts / dirt_ruts: two wheel tracks with grass between them."""
    sf, grade = tags.get('surface'), tags.get('tracktype')
    kind = SURFACE.get(sf)
    if hw == 'track':
        if kind in (None, 'grass', 'dirt_path', 'gravel_track'):
            if grade in ('grade3', 'grade4', 'grade5') or kind in ('grass', 'dirt_path'):
                return 'gravel_ruts' if grade == 'grade3' and kind != 'grass' else 'dirt_ruts'
            return kind or GRADE.get(grade, 'gravel_track')
        return kind
    if kind == 'grass':
        return 'dirt_path'
    if kind == 'asphalt_road' and hw in ('footway', 'path', 'cycleway', 'service'):
        return 'asphalt_yard' if hw == 'service' else 'asphalt_road'
    return kind or {'path': 'dirt_path', 'footway': 'paving', 'steps': 'paving', 'pedestrian': 'paving', 'living_street': 'paving', 'service': 'asphalt_yard',
                    'bridleway': 'dirt_path'}.get(hw, 'asphalt_road')


def _sections(a):
    """Cross-sections of all sample points in one block: how sealed / bare is the ground, how wide the carriageway of the cadastre."""
    i, j = a
    pts = load('road_points')
    k = np.flatnonzero((np.floor(pts['x'] / BLOCK) == i) & (np.floor(pts['y'] / BLOCK) == j))
    if not len(k):
        return k, None, None, None
    win = block(i, j).pad(48)
    p = probs(win)
    h1, h5 = heights(win)
    hard = (p[SEALED] * 255).astype(np.uint8), ((p[SEALED] + p[BARE]).clip(0, 1) * 255).astype(np.uint8)
    # crowns hide the ground, buildings are no road
    hidden = ((h5 > 1.8) & (p[SEALED] < 0.6)) | (h5 > 4)
    parcel = load('alkis_road').mask(win)
    off = np.arange(-REACH, REACH + STEP / 2, STEP) * M
    cx = np.round(pts['x'][k, None] + pts['nx'][k, None] * off - win.c - 0.5).astype(int).clip(0, win.w - 1)
    cy = np.round(pts['y'][k, None] + pts['ny'][k, None] * off - win.r - 0.5).astype(int).clip(0, win.h - 1)
    sealed = np.where(hidden[cy, cx], 0, np.where(pts['loose'][k, None], hard[1][cy, cx], hard[0][cy, cx])).astype(np.uint8)
    return k, sealed, hidden[cy, cx], parcel[cy, cx]


def _extent(v, ok):
    """Length of the run of True that starts in the middle of every row, to the left and to the right (samples)."""
    mid = v.shape[1] // 2
    left = np.where(v[:, :mid + 1][:, ::-1].all(1), mid + 1, v[:, :mid + 1][:, ::-1].argmin(1))
    right = np.where(v[:, mid:].all(1), mid + 1, v[:, mid:].argmin(1))
    return np.where(ok, left, 0), np.where(ok, right, 0)


def step_roads():
    li = read('osm.gpkg', 'lines')
    li = li[li.highway.isin(WIDTH)].reset_index(drop=True)
    tags = [json.loads(t) for t in li.tags]
    surface = [road_surface(h, t) for h, t in zip(li.highway, tags)]
    loose = np.array([s in ('gravel_track', 'gravel_ruts', 'dirt_ruts', 'dirt_path') for s in surface])
    n = read('alkis.gpkg', 'Nutzung')
    store('alkis_road', Layer(n[(n.nutzart == 'Straßenverkehr') & ~n.bez.fillna('').str.startswith('Begleit')].geometry.values))
    near_house = shapely.STRtree(n[n.nutzart.isin(['Wohnbaufläche', 'Fläche gemischter Nutzung', 'Fläche besonderer funktionaler Prägung', 'Industrie- und Gewerbefläche', 'Platz'])].geometry.values)
    # sample points every 5 m, away from the ends (junctions)
    pt = dict(line=[], x=[], y=[], nx=[], ny=[], loose=[])
    for k, g in enumerate(li.geometry):
        length = g.length * SCALE
        margin = min(6, length / 4)
        s = np.arange(margin, max(length - margin, margin + 0.1), 5) / SCALE
        q = shapely.get_coordinates(shapely.line_interpolate_point(g, s))
        q1, q0 = (shapely.get_coordinates(shapely.line_interpolate_point(g, np.clip(s + e, 0, g.length))) for e in (2, -2))
        t = q1 - q0
        t /= np.maximum(np.hypot(*t.T), 1e-9)[:, None]
        pt['line'].append(np.full(len(s), k))
        pt['x'].append((q[:, 0] - X0) / PX)
        pt['y'].append((Y0 - q[:, 1]) / PX)
        pt['nx'].append(t[:, 1])  # to the right of the direction, in pixels (y down)
        pt['ny'].append(t[:, 0])
        pt['loose'].append(np.full(len(s), loose[k]))
    pt = {k: np.concatenate(v) for k, v in pt.items()}
    store('road_points', pt)
    N, S = len(pt['x']), int(2 * REACH / STEP) + 1
    sealed, hidden, parcel = np.zeros((N, S), np.uint8), np.ones((N, S), bool), np.zeros((N, S), bool)
    for k, a, b, c in parallel(_sections, BLOCKS, label='cross-sections'):
        if a is not None:
            sealed[k], hidden[k], parcel[k] = a, b, c
    mid = S // 2
    core = slice(mid - 3, mid + 4)
    # the OSM line may lie a metre beside the road: start from the most sealed sample near the middle
    hard = sealed > 128
    hard[:, core] |= (sealed[:, core].max(1) > 150)[:, None]
    ok = (~hidden[:, core]).mean(1) > 0.6
    ok &= sealed[:, core].max(1) > 150
    le, ri = _extent(hard, ok)
    pl, pr = _extent(parcel, parcel[:, mid])
    df = pd.DataFrame({'line': pt['line'], 'ok': ok, 'l': le * STEP, 'r': ri * STEP, 'pw': (pl + pr) * STEP, 'in': parcel[:, mid]})
    df.loc[~df.ok | (df.l > REACH - 0.5) | (df.r > REACH - 0.5), ['l', 'r']] = np.nan
    df.loc[~df['in'] | (pl >= mid) | (pr >= mid), 'pw'] = np.nan
    g = df.groupby('line')
    med = g[['l', 'r', 'pw']].median().reindex(range(len(li)))
    cnt = g[['l', 'pw']].count().reindex(range(len(li))).fillna(0)
    built = np.zeros(len(li), bool)  # inside a settlement: pavements beside the carriageway
    mids = shapely.line_interpolate_point(li.geometry.values, 0.5, normalized=True)
    built[np.unique(near_house.query(mids, predicate='dwithin', distance=14 / SCALE)[0])] = True
    width, how, shift = [], [], []
    for k, (hw, t) in enumerate(zip(li.highway, tags)):
        base, lo, hi, _ = WIDTH[hw]
        try:
            tagged = float(str(t.get('width', '')).replace(',', '.').split()[0])
        except (ValueError, IndexError):
            tagged = None
        photo_w = med.l[k] + med.r[k] if cnt.l[k] >= 4 else np.nan
        parcel_w = med.pw[k] if cnt.pw[k] >= 3 else np.nan
        big = hw in ('primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street')
        w, h, d = base, 'type', 0.0
        if tagged and 0.4 < tagged < 15:
            w, h = tagged, 'tag'
        elif t.get('lanes', '').isdigit() and int(t['lanes']) >= 3:
            w, h = int(t['lanes']) * 3.1, 'lanes'
        elif big and np.isfinite(parcel_w):  # surveyed kerb to kerb
            w, h = np.clip(parcel_w, lo - 0.6, hi + 3), 'cadastre'
        elif np.isfinite(photo_w) and photo_w > 0.6 * lo:
            w, h = np.clip(photo_w, lo, hi), 'photo'
            d = float(np.clip((med.r[k] - med.l[k]) / 2, -1.5, 1.5))
        if t.get('oneway') == 'yes' and hw in ('primary', 'secondary') and h == 'type':
            w = 5.5
        width.append(float(w))
        how.append(h)
        shift.append(d)
    order = np.array([WIDTH[h][3] for h in li.highway])
    out = gpd.GeoDataFrame({'osm_id': li.osm_id, 'highway': li.highway, 'surface_class': surface, 'width': np.round(width, 2), 'width_from': how, 'built_up': built,
                            'photo_shift': np.round(shift, 2), 'parcel_width': med.pw.round(2).values, 'bridge': li.bridge.notna(),
                            'tunnel': li.tunnel.notna(), 'sac': [t.get('sac_scale') for t in tags], 'visible': [t.get('trail_visibility') for t in tags],
                            'order': order}, geometry=li.geometry.values, crs=3857)
    store('roads', out)
    out.drop(columns=['sac', 'visible', 'order']).to_crs(25832).to_file(WORK / 'road_widths.gpkg', layer='roads', driver='GPKG')
    out['km'] = out.length * SCALE / 1000
    print(out.groupby(['highway', 'width_from']).agg(km=('km', 'sum'), width=('width', 'median'), w10=('width', lambda x: x.quantile(0.1)), w90=('width', lambda x: x.quantile(0.9))).round(1).to_string())
    print(out.groupby('surface_class').km.sum().round(1).to_dict())


# ----------------------------------------------------------------------------------------------------------------- water
WATER_CLASS = {LAKE: 'lake', POND: 'lake', CANAL: 'canal', STREAM: 'stream', DITCH: 'stream', POOL: 'lake', HARBOUR: 'canal'}


def prob1(win: Win, k):
    """One channel of the photo classifier, 0 … 1."""
    name, shift = (('a', 0), ('a', 4), ('b', 0), ('b', 4), ('c', 0))[k]
    return mosaic(win, lambda i, j: np.load(WORK / f'prob/{i}_{j}.npz')[name] >> shift & 15).astype(np.float32) / 15


def window_of(geom, pad=0):
    x0, y0, x1, y1 = geom.bounds
    c, r = math.floor((x0 - X0) / PX) - pad, math.floor((Y0 - y1) / PX) - pad
    return Win(c, r, math.ceil((x1 - X0) / PX) + pad - c, math.ceil((Y0 - y0) / PX) + pad - r)


def outlines(v, win: Win, level=0.5, smallest=12.0, hole=8.0, simplify=0.12):
    """Smooth sub-pixel outlines of v > level as polygons (EPSG:3857); areas in m²."""
    from skimage.measure import find_contours
    v = np.pad(v, 1)
    rings = []
    for c in find_contours(v, level):
        if len(c) >= 4 and np.array_equal(c[0], c[-1]):
            xy = np.c_[X0 + (win.c + c[:, 1] - 1 + 0.5) * PX, Y0 - (win.r + c[:, 0] - 1 + 0.5) * PX]
            q = shapely.make_valid(shapely.simplify(shapely.Polygon(xy), simplify / SCALE))
            if q.area * SCALE**2 >= min(smallest, hole):
                rings.append(q)
    # even-odd nesting
    rings.sort(key=lambda g: -g.area)
    out = []
    tree = shapely.STRtree(rings) if rings else None
    depth = [0] * len(rings)
    for k, g in enumerate(rings):
        inside = [m for m in tree.query(g.representative_point(), predicate='within') if m < k]
        depth[k] = len(inside)
    for k, g in enumerate(rings):
        if depth[k] % 2 == 0 and g.area * SCALE**2 >= smallest:
            holes = [rings[m] for m in tree.query(g, predicate='contains') if m > k and depth[m] == depth[k] + 1 and rings[m].area * SCALE**2 >= hole]
            g = g.difference(shapely.union_all(holes)) if holes else g
            out += [q for q in getattr(g, 'geoms', [g]) if q.geom_type == 'Polygon']
    return out


class Terrain:
    """The LiDAR ground (UTM), read once. Over water it is the water level on the day of the flight."""

    def __init__(self):
        with rasterio.open(RAW / 'dgm1.vrt') as s:
            self.z = s.read(1)
            self.t = s.transform
        self.z[self.z < -500] = np.nan

    def at(self, e, n):
        """Bilinear height at UTM positions."""
        c, r = (np.asarray(e) - self.t.c) / self.t.a - 0.5, (np.asarray(n) - self.t.f) / self.t.e - 0.5
        return ndi.map_coordinates(self.z, [r, c], order=1, mode='nearest')

    def inside(self, geom_utm):
        x0, y0, x1, y1 = geom_utm.bounds
        c0, r0 = max(int((x0 - self.t.c)) - 1, 0), max(int(self.t.f - y1) - 1, 0)
        z = self.z[r0:int(self.t.f - y0) + 2, c0:int(x1 - self.t.c) + 2]
        if not z.size:
            return np.empty(0)
        m = rasterize([(geom_utm, 1)], z.shape, transform=from_origin(self.t.c + c0, self.t.f - r0, 1, 1), dtype=np.uint8).astype(bool)
        v = z[m]
        return v[np.isfinite(v)]


def _utm():
    from pyproj import Transformer
    f = Transformer.from_crs(3857, A.epsg, always_xy=True)
    return lambda xy: np.column_stack(f.transform(xy[:, 0], xy[:, 1]))


def terrain_bodies():
    """The still waters the terrain step has dug a bed for (steps/terrain.py): the water has to fill them at the same level."""
    f = RAW / 'water_bodies.gpkg'
    if not f.exists():
        return gpd.GeoDataFrame({'level': [], 'kind': []}, geometry=[], crs=3857)
    g = gpd.read_file(f).to_crs(3857)
    g['geometry'] = shapely.make_valid(g.geometry.values)
    return g[g.kind != 'canal'].reset_index(drop=True)


def water_polygons(ground: Terrain):
    """→ [(polygon 3857, kind, level)]"""
    ar, n = read('osm.gpkg', 'areas'), read('alkis.gpkg', 'Nutzung')
    hero = Win(0, 0, W, H).pad(40).box
    r = 0.4 / SCALE
    osm = ar[(ar.natural == 'water') & ar.building.isna()]
    canal = shapely.union_all([*n[n.bez == 'Kanal'].geometry, *osm[osm.water == 'canal'].geometry, *n[n.nutzart == 'Hafenbecken'].geometry])
    canal = canal.buffer(r, join_style='mitre').buffer(-r, join_style='mitre').intersection(hero)
    basin = shapely.union_all(n[n.nutzart == 'Hafenbecken'].geometry.values)
    out = []
    for g in shapely.get_parts(canal.difference(basin)):
        if g.geom_type == 'Polygon' and g.area * SCALE**2 > 200:
            out.append((shapely.Polygon(g.exterior, [h for h in g.interiors if shapely.Polygon(h).area > 20]), CANAL))
    out += [(g, HARBOUR) for g in shapely.get_parts(basin.intersection(canal)) if g.geom_type == 'Polygon' and g.area > 50]

    # the bog: its pools change with the rewetting, the maps are far behind → take them from the photos
    bog = shapely.union_all([*n[n.nutzart == 'Moor'].geometry, *ar[ar.wetland == 'bog'].geometry]).buffer(160 / SCALE).intersection(hero)
    win = window_of(bog, 8)
    v = prob1(win, WATER)
    v = cv2.GaussianBlur(v, (0, 0), 1.3)
    v[~rast([(bog, 1)], win).astype(bool)] = 0
    bog_core = shapely.union_all([*n[n.nutzart == 'Moor'].geometry, *ar[ar.wetland == 'bog'].geometry]).buffer(25 / SCALE)
    shapely.prepare(bog_core)
    pools = [g for g in outlines(v, win, 0.45, 14) if not g.intersects(canal)]
    out += [(g, POOL if bog_core.intersects(g) else POND) for g in pools]
    shapely.prepare(bog)

    # ponds and lakes elsewhere: OSM, else the cadastre where the photos or the flat LiDAR surface confirm water
    osm = [q for g, w in zip(osm.geometry, osm.water) if w not in ('canal', 'river') for q in shapely.get_parts(g) if q.geom_type == 'Polygon']
    osm = [g for g in osm if g.intersects(hero) and not bog.contains(g.centroid) and not (g.intersects(canal) and g.intersection(canal).area > 0.3 * g.area)]
    tree = shapely.STRtree(osm)
    cad = [q for g in n[n.nutzart == 'Stehendes Gewässer'].geometry for q in shapely.get_parts(g) if q.geom_type == 'Polygon' and q.intersects(hero) and not bog.contains(q.centroid)]
    new = [g for g in cad if not len(tree.query(g, predicate='intersects'))]
    utm = _utm()
    kept, stats = [], {'osm': 0, 'cadastre': 0, 'dropped': 0}
    for source, geoms in (('osm', osm), ('cadastre', new)):
        for g in geoms:
            win = window_of(g, 2)
            m = rast([(g, 1)], win).astype(bool)
            if m.sum() < 60:
                continue
            wet = float((prob1(win, WATER)[m] > 0.35).mean())
            z = ground.inside(shapely.transform(g, utm))
            flat = float((np.abs(z - np.percentile(z, 30)) < 0.12).mean()) if len(z) else 0
            if wet > 0.3 or (flat > 0.72 and wet > 0.04) or (source == 'osm' and (wet > 0.08 or flat > 0.5)):
                kept.append((g, LAKE if g.area * SCALE**2 > 9000 else POND))
                stats[source] += 1
            else:
                stats['dropped'] += 1
    out += kept
    pool = ar[(ar.leisure == 'swimming_pool') & (ar.location != 'indoor' if 'location' in ar else True)]
    out += [(q, POND) for g in pool.geometry for q in shapely.get_parts(g) if q.geom_type == 'Polygon' and q.area * SCALE**2 > 60]
    print('ponds outside the bog:', stats, '| bog pools', len(pools))

    # outlines a camera can look at: no needles, no centimetre vertices
    calm = lambda g: [q for q in shapely.get_parts(shapely.make_valid(shapely.simplify(g.buffer(-0.5 / SCALE).buffer(0.5 / SCALE), 0.1 / SCALE)))  # noqa: E731
                      if q.geom_type == 'Polygon' and q.area * SCALE**2 >= 12]
    still = [(q, kind) for g, kind in out if kind not in (CANAL, HARBOUR) for q in calm(g)]
    done = [(q, kind, 50.3) for g, kind in out if kind in (CANAL, HARBOUR) for q in shapely.get_parts(shapely.simplify(g, 0.1 / SCALE)) if q.geom_type == 'Polygon']

    def own_level(q):
        u = shapely.transform(q, utm)
        z = ground.inside(u.buffer(-0.7))
        z = z if len(z) >= 4 else ground.inside(u.buffer(0.8))
        if not len(z):
            return None
        level = float(np.percentile(z, 35)) + 0.02
        ring = ground.inside(u.buffer(2.0).difference(u.buffer(0.4)))
        return min(level, float(np.percentile(ring, 12))) if len(ring) else level  # never above its own bank

    # where the terrain step has dug a bed, its level counts and its shore belongs to the water
    bodies = terrain_bodies()
    bodies = bodies[~shapely.intersects(bodies.geometry.values, canal)].reset_index(drop=True)
    beds = bodies.geometry.values
    tree, used, shared = shapely.STRtree(beds), np.zeros(len(beds), bool), 0
    for q, kind in still:
        k = tree.query(q, predicate='intersects')
        k = k[shapely.area(shapely.intersection(beds[k], q)) * SCALE**2 > 4]
        k = k[~used[k]]
        if not len(k):
            level = own_level(q)
            if level is not None:
                done.append((q, kind, level))
            continue
        used[k] = True
        shared += len(k)
        lv = bodies.level.values[k]
        main = lv[shapely.area(beds[k]).argmax()]
        same = np.abs(lv - main) < 0.08
        for m in k[~same]:
            done.append((beds[m], kind, float(bodies.level[m])))
        g = shapely.union_all([q, *beds[k[same]]])
        g = g.difference(shapely.union_all(beds[k[~same]]).buffer(0.3 / SCALE)) if (~same).any() else g
        done += [(x, kind, float(main)) for x in calm(g)]
    for m in np.flatnonzero(~used):
        if beds[m].geom_type == 'Polygon' and beds[m].area * SCALE**2 > 20:
            done.append((beds[m], POOL if bodies.kind[m] == 'bog pool' else POND, float(bodies.level[m])))
    print(f'terrain beds: {len(beds)}, {shared} shared with the maps and photos, {(~used).sum()} only there')
    return done


def streams(ground: Terrain, still):
    """OSM centre lines, pulled into the channel the LiDAR sees → ribbons: (centre, half width, level, kind, speed), UTM."""
    li = read('osm.gpkg', 'lines')
    li = li[li.waterway.isin(['stream', 'river', 'ditch', 'drain']) & li.tunnel.isna()]
    li = li[~li.tags.str.contains('"intermittent": "yes"', na=False)]
    hero = Win(0, 0, W, H).pad(20).box
    still = shapely.union_all(still)
    shapely.prepare(still)
    utm = _utm()
    out = []
    for g, ww, tagged in zip(li.geometry, li.waterway, li.width):
        g = g.intersection(hero)
        for q in shapely.get_parts(g.difference(still) if g.intersects(still) else g):
            if q.geom_type != 'LineString' or q.length * SCALE < 8:
                continue
            u = shapely.LineString(utm(shapely.get_coordinates(q)))
            m = max(int(u.length / 2.5), 3)
            s = np.linspace(0, u.length, m + 1)
            c = shapely.get_coordinates(shapely.line_interpolate_point(u, s))
            t = np.gradient(ndi.gaussian_filter1d(c, 1.5, axis=0, mode='nearest'), axis=0)
            t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]
            nrm = np.c_[t[:, 1], -t[:, 0]]  # to the right of the flow
            reach = 12.0 if ww == 'river' else 5.0
            off = np.arange(-reach, reach + 0.1, 0.5)
            z = ground.at(c[:, :1] + nrm[:, :1] * off, c[:, 1:] + nrm[:, 1:] * off)
            z = np.nan_to_num(z, nan=1e3)
            # deepest path along the line (dynamic programming): low ground, near the mapped line, few jumps
            pull = 4.0 if ww != 'river' else 6.0
            cost = z - z.min(1, keepdims=True) + 0.02 * np.abs(off) + np.where(np.abs(off) > pull, 9, 0)
            acc = cost.copy()
            back = np.zeros(cost.shape, np.int8)
            for i in range(1, len(acc)):
                prev = np.stack([np.r_[np.inf, acc[i - 1, :-1]] + 0.05, acc[i - 1], np.r_[acc[i - 1, 1:], np.inf] + 0.05])
                back[i] = prev.argmin(0) - 1
                acc[i] += prev.min(0)
            path = np.empty(len(acc), int)
            path[-1] = acc[-1].argmin()
            for i in range(len(acc) - 1, 0, -1):
                path[i - 1] = path[i] + back[i, path[i]]
            o = ndi.gaussian_filter1d(off[path], 1.6, mode='nearest')
            c = c + nrm * o[:, None]
            bed = np.take_along_axis(z, path[:, None], 1)[:, 0]
            # width of the channel floor
            low = z < bed[:, None] + (0.22 if ww == 'river' else 0.18)
            i = np.arange(len(z))
            w = np.zeros(len(z))
            for sign in (1, -1):
                k, run = path.copy(), np.ones(len(z), bool)
                for _ in range(len(off)):
                    k = k + sign
                    run &= (k >= 0) & (k < len(off))
                    run &= low[i, k.clip(0, len(off) - 1)]
                    w += run * 0.5
            lo, hi = {'river': (2.5, 14), 'stream': (0.7, 4.0), 'ditch': (0.5, 1.8), 'drain': (0.4, 1.2)}[ww]
            w = ndi.median_filter(w, 9, mode='nearest')
            try:
                width = float(tagged)
            except (TypeError, ValueError):
                width = math.nan
            w = np.full(len(w), width) if width > 0 else w
            w = ndi.gaussian_filter1d(np.clip(w * 0.85, lo, hi), 2, mode='nearest')
            # the water runs downhill (OSM lines point downstream); humps of the terrain model are bridges and culverts
            lev = ndi.median_filter(bed, 5, mode='nearest')
            lev = np.minimum.accumulate(lev)
            lev = ndi.gaussian_filter1d(lev, 1.5, mode='nearest')
            fall = np.maximum(-np.gradient(ndi.gaussian_filter1d(lev, 8, mode='nearest'), s), 0)
            speed = np.clip(6.8 * np.sqrt(fall) * (0.6 if ww in ('ditch', 'drain') else 1), 0.03, 1)
            lev = lev + (0.12 if ww == 'river' else 0.08)
            out.append((c, w / 2, lev, STREAM if ww in ('river', 'stream') else DITCH, speed, bed))
    return out


def step_water():
    ground, utm, mesh = Terrain(), _utm(), WaterMesh(A)
    polys = water_polygons(ground)
    runs = streams(ground, [g for g, *_ in polys])
    for g, kind, level in polys:
        u = shapely.make_valid(shapely.transform(g, utm))
        # reaches under its banks: the terrain cuts the shore line
        mesh.still(u if kind in (CANAL, HARBOUR) else u.buffer(0.6, quad_segs=2).simplify(0.1), kind, level)
    ribbons = []
    to_merc = __import__('pyproj').Transformer.from_crs(A.epsg, 3857, always_xy=True).transform
    for c, hw, lev, kind, speed, _ in runs:
        lev = np.maximum(lev, ground.at(c[:, 0], c[:, 1]) + 0.05) if kind == DITCH else lev
        q = shapely.transform(mesh.ribbon(c, hw, lev, kind, speed), lambda p: np.column_stack(to_merc(p[:, 0], p[:, 1])))
        ribbons.append((q if q.is_valid else q.buffer(0), kind))
    ribbons = [(g, k) for g, k in ribbons if not g.is_empty]
    geoms, kk = [g for g, *_ in polys] + [g for g, _ in ribbons], [k for _, k, _ in polys] + [k for _, k in ribbons]
    levels = [lv for *_, lv in polys] + [np.nan] * len(ribbons)
    store('water', Layer(geoms, kind=np.array(kk), cls=np.array([C[WATER_CLASS[k]] for k in kk], np.uint8), level=np.array(levels)))
    gpd.GeoDataFrame({'kind': kk, 'level': np.round(levels, 2)}, geometry=geoms, crs=3857).to_crs(A.epsg).to_file(WORK / 'water.gpkg', layer='water', driver='GPKG')
    ha = {}
    for g, k in zip(geoms, kk):
        ha[NAMES[k]] = ha.get(NAMES[k], 0) + g.area * SCALE**2 / 1e4
    km = sum(float(np.hypot(*np.diff(c, axis=0).T).sum()) for c, *_ in runs) / 1000
    stats = {**mesh.write(), 'hectares': {k: round(v, 1) for k, v in ha.items()}, 'streamKm': round(km, 1),
             'bodies': {NAMES[k]: int(sum(1 for _, q, _ in polys if q == k)) for k in range(7) if any(q == k for _, q, _ in polys)}}
    store('water_stats', stats)
    print(stats)


# ---------------------------------------------------------------------------------------------------- vectors for compose
#: what a parcel of the cadastre is for: (nutzart, bez or None) → place; the first match counts
RESIDENTIAL, INDUSTRY, FARMYARD, WORKS, VERGE, ROUGH, ROAD, WAY, PARKING, SQUARE, RAIL, CEMETERY, SPORT, PARK, RIDING, FARMLAND, ORCHARD, FOREST, COPSE, MOOR, \
    BROOK, STILL, HARBOUR_LAND, CANAL_PARCEL, PIT, NURSERY, PLAYGROUND = range(1, 28)
PLACES = (
    ('Straßenverkehr', 'Begleitfläche Straßenverkehr', VERGE), ('Straßenverkehr', 'Fußgängerzone', SQUARE), ('Straßenverkehr', None, ROAD),
    ('Weg', 'Begleitfläche Weg', ROUGH), ('Weg', None, WAY), ('Platz', 'Marktplatz', SQUARE), ('Platz', None, PARKING), ('Bahnverkehr', None, RAIL),
    ('Friedhof', None, CEMETERY), ('Fließgewässer', 'Kanal', CANAL_PARCEL), ('Hafenbecken', None, CANAL_PARCEL), ('Fließgewässer', None, BROOK), ('Stehendes Gewässer', None, STILL),
    ('Schiffsverkehr', None, HARBOUR_LAND), ('Wald', None, FOREST), ('Gehölz', None, COPSE), ('Moor', None, MOOR), ('Unland/Vegetationslose Fläche', None, ROUGH),
    ('Tagebau, Grube, Steinbruch', None, PIT), ('Landwirtschaft', 'Streuobstwiese', ORCHARD), ('Landwirtschaft', 'Obst- und Nussplantage', ORCHARD),
    ('Landwirtschaft', 'Baumschule', NURSERY), ('Landwirtschaft', 'Weihnachtsbaumkultur', NURSERY), ('Landwirtschaft', None, FARMLAND),
    ('Sport-, Freizeit- und Erholungsfläche', 'Garten', RESIDENTIAL), ('Sport-, Freizeit- und Erholungsfläche', 'Kleingarten', RESIDENTIAL),
    ('Sport-, Freizeit- und Erholungsfläche', 'Sportanlage', SPORT), ('Sport-, Freizeit- und Erholungsfläche', 'Schwimmen', SPORT),
    ('Sport-, Freizeit- und Erholungsfläche', 'Reitsport', RIDING), ('Sport-, Freizeit- und Erholungsfläche', 'Spielplatz, Bolzplatz', PLAYGROUND),
    ('Sport-, Freizeit- und Erholungsfläche', None, PARK),
    ('Fläche gemischter Nutzung', 'Gebäude- und Freifläche Land- und Forstwirtschaft', FARMYARD), ('Fläche gemischter Nutzung', 'Landwirtschaftliche Betriebsfläche', FARMYARD),
    ('Fläche gemischter Nutzung', None, RESIDENTIAL), ('Industrie- und Gewerbefläche', 'Deponie (oberirdisch)', WORKS), ('Industrie- und Gewerbefläche', 'Kläranlage, Klärwerk', WORKS),
    ('Industrie- und Gewerbefläche', 'Wasserwerk', WORKS), ('Industrie- und Gewerbefläche', 'Kraftwerk', WORKS), ('Industrie- und Gewerbefläche', 'Umspannstation', WORKS),
    ('Industrie- und Gewerbefläche', None, INDUSTRY), ('Fläche besonderer funktionaler Prägung', None, RESIDENTIAL), ('Wohnbaufläche', None, RESIDENTIAL),
)
SETTLED = (RESIDENTIAL, INDUSTRY, FARMYARD, PARKING, SQUARE, CEMETERY, SPORT, PARK, PLAYGROUND, HARBOUR_LAND)
RUTS = 100  # added to a track's class: two wheel tracks with grass between them


def place_of(nutzart, bez):
    for a, b, v in PLACES:
        if a == nutzart and (b is None or b == bez):
            return v
    print('no place for', nutzart, bez)
    return ROUGH


def _zonal(a):
    """Mean sealed / bare / grass probability of the visible ground of every way polygon in one block."""
    i, j = a
    win = block(i, j)
    ways = load('ways_raw')
    k = ways.query(win)
    if not len(k):
        return {}
    lab = rast([(ways.g[n], int(n) + 1) for n in k], win, dtype=np.int32)
    r, c = np.nonzero(lab)
    ids, inv = np.unique(lab[r, c], return_inverse=True)
    h5 = heights(win)[1][r, c]
    vis = (h5 < 1.2).astype(np.float32)
    p = np.stack([prob1(win, q)[r, c] for q in (SEALED, BARE, GRASS)])
    out = np.stack([np.bincount(inv, x * vis, len(ids)) for x in p] + [np.bincount(inv, vis, len(ids))], 1)
    return {int(v) - 1: out[m] for m, v in enumerate(ids)}


def step_vectors():
    """Everything the compose step paints, in EPSG:3857 with class values."""
    n = read('alkis.gpkg', 'Nutzung')
    n = n.explode(index_parts=False)
    n = n[n.geom_type == 'Polygon'].reset_index(drop=True)
    n['place'] = [place_of(a, b) for a, b in zip(n.nutzart, n.bez.fillna(''))]
    roads = load('roads')
    v = {'place': Layer(n.geometry.values, place=n.place.values.astype(np.uint8))}
    settled = n.geometry[n.place.isin(SETTLED)].values
    tree = shapely.STRtree(settled)

    # ways of the cadastre: pavements, footpaths, field tracks. One decision per polygon keeps them clean.
    way = n[n.place == WAY].reset_index(drop=True)
    g = way.geometry.values
    store('ways_raw', Layer(g))
    seen = np.zeros((len(g), 4))
    for part in parallel(_zonal, BLOCKS, label='ways'):
        for k, x in part.items():
            seen[k] += x
    p = seen[:, :3] / np.maximum(seen[:, 3:], 1)
    area, half = shapely.area(g) * SCALE**2, shapely.length(g) * SCALE / 2
    width = area / np.maximum(half, 0.1)
    town = np.zeros(len(g), bool)
    town[np.unique(tree.query(g, predicate='dwithin', distance=4 / SCALE)[0])] = True
    kerb = np.zeros(len(g), bool)
    kerb[np.unique(shapely.STRtree(n.geometry[n.place == ROAD].values).query(g, predicate='dwithin', distance=0.3 / SCALE)[0])] = True
    lines = roads[~roads.bridge & ~roads.tunnel & roads.highway.isin(['track', 'path', 'footway', 'cycleway', 'service', 'pedestrian', 'steps', 'bridleway', 'living_street', 'residential', 'unclassified'])]
    a, b = shapely.STRtree(g).query(lines.geometry.values, predicate='intersects')
    inside = shapely.length(shapely.intersection(lines.geometry.values[a], g[b])) * SCALE
    best = pd.DataFrame({'way': b, 'len': inside, 'cls': lines.surface_class.values[a], 'hw': lines.highway.values[a]}).sort_values('len').groupby('way').last()
    cls = np.zeros(len(g), np.uint8)  # 0: the photo decides pixel by pixel
    for k in range(len(g)):
        photo_says = int(p[k].argmax()) if seen[k, 3] > 40 else -1
        line = best.loc[k] if k in best.index and best.len[k] > 0.4 * half[k] else None
        green = p[k, 2] > 0.55
        if line is not None and width[k] < 5.5:
            s = line.cls
            if s.endswith('_ruts') or (green and s in ('gravel_track', 'dirt_path')):
                continue
            if line.hw in ('footway', 'steps', 'pedestrian') or town[k]:
                if photo_says == 1 and s == 'paving':
                    s = 'gravel_track'
            cls[k] = C[s]
        elif line is None and width[k] < 7 and not green:
            if town[k] or kerb[k]:
                cls[k] = C['gravel_track'] if photo_says == 1 and p[k, 1] > 0.6 else C['paving']
    v['way'] = Layer(g, cls=cls)
    v['town'] = Layer(settled)
    print('ways:', pd.Series([config.CLASSES[c]['name'] if c else 'photo' for c in cls]).value_counts().to_dict())

    # centre lines: nearest surface for the carriageways of the cadastre; ribbons where it has none
    road = n.geometry[n.place.isin([ROAD, SQUARE])].values
    rtree = shapely.STRtree(road)
    ground = roads[~roads.tunnel].copy()
    big = ground.highway.isin(['primary', 'primary_link', 'secondary', 'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street', 'pedestrian'])
    ruts = ground.surface_class.str.endswith('_ruts')
    ground['cls'] = [C[{'gravel_ruts': 'gravel_track', 'dirt_ruts': 'dirt_path'}.get(s, s)] for s in ground.surface_class]
    v['axis'] = Layer(ground.geometry[big | (ground.highway == 'service')].values, cls=ground.cls[big | (ground.highway == 'service')].values.astype(np.uint8))
    shapes, order, value = [], [], []
    for geom, hw, w, is_big, r, c, o, shift, vis, built in zip(ground.geometry, ground.highway, ground.width, big, ruts, ground.cls, ground.order, ground.photo_shift, ground.visible, ground.built_up):
        if is_big or hw == 'service':
            # inside the carriageway polygon the polygon is the truth; keep only long stretches outside of it
            near = road[rtree.query(geom, predicate='dwithin', distance=3 / SCALE)]
            if len(near):
                out = geom.difference(shapely.union_all(near).buffer(0.6 / SCALE))
                geom = shapely.MultiLineString([q for q in shapely.get_parts(out) if q.geom_type == 'LineString' and q.length * SCALE > (4 if hw != 'service' else 2.5)])
                if geom.is_empty:
                    continue
        elif hw == 'path' and vis in ('no', 'horrible', 'bad'):
            w *= 0.6
        if shift and abs(shift) > 0.2 and geom.geom_type == 'LineString':
            geom = shapely.offset_curve(geom, -shift / SCALE)  # to the right is positive in step_roads
        geom = shapely.simplify(geom, 0.05 / SCALE)
        shapes.append(shapely.buffer(geom, w / 2 / SCALE, cap_style='round' if not is_big else 'flat', quad_segs=4))
        value.append(c)
        order.append(o * 10)
        if r:
            shapes.append(shapely.buffer(geom, max(w / 2 - 0.75, 0.38) / SCALE, cap_style='flat', quad_segs=3))
            value.append(C['rough_grass'])
            order.append(o * 10 + 1)
    k = np.argsort(order, kind='stable')
    v['ribbon'] = Layer(np.array(shapes, dtype=object)[k], cls=np.array(value, np.uint8)[k])

    # rails
    li = read('osm.gpkg', 'lines')
    rail = li[li.railway.isin(['rail', 'narrow_gauge', 'disused']) & li.tunnel.isna()]
    v['rail'] = Layer(rail.buffer([(2.35 if r == 'rail' else 1.5) / SCALE for r in rail.railway], cap_style='flat').values)

    # areas of OpenStreetMap
    ar = read('osm.gpkg', 'areas')
    tags = [json.loads(t) for t in ar.tags]
    ar['sf'] = [t.get('surface') for t in tags]
    items = []
    for geom, t, sf, sport in zip(ar.geometry, tags, ar.sf, [str(t.get('sport', '')) for t in tags]):
        name = SURFACE.get(sf)
        if t.get('leisure') == 'pitch' or t.get('leisure') == 'track':
            if t.get('leisure') == 'track' and 'horse' not in sport:
                c = C[{'tartan': 'asphalt_yard'}.get(sf, name or 'dirt_path')]
            elif sf in ('grass', 'artificial_turf') or 'soccer' in sport and sf is None:
                c = C['sports_turf']
            elif 'beach' in sport or sf == 'sand' or 'equestrian' in sport:
                c = C['dune_bare']
            elif sf == 'clay' or ('tennis' in sport and 'table' not in sport and sf is None):
                c = C['dirt_path']
            elif 'boules' in sport or sf in ('compacted', 'fine_gravel'):
                c = C['gravel_track']
            elif sf is None and not any(x in sport for x in ('skate', 'basket', 'table_tennis', 'chess')):
                continue
            else:
                c = C['asphalt_yard']
            items.append((geom.buffer(1.2 / SCALE) if c == C['sports_turf'] else geom, c, 30, 0))
        elif t.get('amenity') == 'parking' and t.get('parking') in (None, 'surface', 'street_side', 'lane'):
            items.append((geom, C[name if name in ('paving', 'cobble', 'gravel_track') else 'asphalt_yard'], 10, 1))  # 1: only where the photo sees hard ground
        elif t.get('highway') in ('pedestrian', 'footway', 'living_street', 'path', 'service', 'platform') or t.get('place') == 'square' or t.get('amenity') == 'marketplace':
            items.append((geom, C[name or {'service': 'asphalt_yard', 'path': 'gravel_track'}.get(t.get('highway'), 'paving')], 20, 1))
        elif t.get('man_made') == 'bunker_silo':
            items.append((geom, C['concrete'], 25, 0))
        elif t.get('landuse') == 'flowerbed':
            items.append((geom, C['garden_bed'], 26, 0))
    items.sort(key=lambda x: x[2])
    ok = [x for x in items if x[0].geom_type in ('Polygon', 'MultiPolygon')]
    v['osm'] = Layer([x[0] for x in ok], cls=np.array([x[1] for x in ok], np.uint8), hard=np.array([x[3] for x in ok], np.uint8))
    v['clearcut'] = Layer(ar.geometry[ar.man_made == 'clearcut'].values)
    v['bog'] = Layer(ar.geometry[ar.wetland == 'bog'].values)
    v['reed'] = Layer(ar.geometry[ar.wetland.isin(['reedbed', 'marsh', 'swamp'])].values)
    loss = read('forest_loss.gpkg', 'vitalitaetsabnahme_nadelwald_201706_202508')
    v['loss'] = Layer(loss.geometry[loss.Schadstufe == 3].values)
    b = read('alkis.gpkg', 'GebauedeBauwerk')
    b = b[b.rellage.fillna('') != 'Unter der Erdoberfläche']
    code = b.gfkzshh.fillna('')
    canopy = code.isin(['51009_1610', '51009_1611'])
    v['building'] = Layer(b.geometry[~canopy].values)
    v['canopy'] = Layer(b.geometry[canopy].values)
    home = code.str.startswith('31001_1') & ~code.isin(['31001_1310'])
    v['home'] = Layer(b.geometry[home].values)
    store('vectors', v)
    print({k: len(x.g) for k, x in v.items()})


# --------------------------------------------------------------------------------------------------------------- compose
SUB = 2048  # the class raster is composed in blocks of 4 × 4 tiles
SUBS = [(i, j) for j in range(H // SUB) for i in range(W // SUB)]
FIELD_CLASSES = [C[k] for k in ('winter_wheat', 'maize', 'rapeseed', 'root_crop', 'other_cereal', 'field_grass', 'bare_soil', 'other_crop', 'meadow', 'rough_grass')]


def disc(metres):
    r = max(int(round(metres * M)), 1)
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def blur(x, metres):
    s, x = metres * M, x.astype(np.float32)
    f = 4 if s > 12 else 2 if s > 5 else 1  # wide windows on a coarser grid
    if f == 1:
        return cv2.GaussianBlur(x, (0, 0), s, borderType=cv2.BORDER_REPLICATE)
    y = cv2.resize(x, (x.shape[1] // f, x.shape[0] // f), interpolation=cv2.INTER_AREA)
    return cv2.resize(cv2.GaussianBlur(y, (0, 0), s / f, borderType=cv2.BORDER_REPLICATE), (x.shape[1], x.shape[0]), interpolation=cv2.INTER_LINEAR)


def opened(m, metres):
    return cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_OPEN, disc(metres)).astype(bool)


def closed(m, metres):
    return cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_CLOSE, disc(metres)).astype(bool)


def far_from(m):
    """Distance in metres to the nearest True."""
    return cv2.distanceTransform((~m).astype(np.uint8), cv2.DIST_L2, 5) / M


def big(m, m2):
    """Only the connected pieces of at least m2 square metres."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=4)
    keep = st[:, cv2.CC_STAT_AREA] >= m2 * M * M
    keep[0] = False
    return keep[lab]


def sieve(cls, m2):
    from rasterio.features import sieve as gdal_sieve
    return gdal_sieve(cls.astype(np.int32), max(2, int(m2 * M * M)), connectivity=4).astype(cls.dtype)  # GDAL does not take 64 bits


def calm(cls, sigma=1.15):
    """Majority with a small Gaussian window: smooth borders, no single pixels."""
    ids = np.unique(cls)
    best, out = np.full(cls.shape, -1, np.float32), cls.copy()
    for k in ids:
        w = cv2.GaussianBlur((cls == k).astype(np.float32), (0, 0), sigma)
        m = w > best
        best[m], out[m] = w[m], k
    return out


def lut(default, **by_place):
    """place → class"""
    t = np.full(64, C[default], np.uint8)
    for name, places in by_place.items():
        for q in places:
            t[q] = C[name]
    return t


GREEN = lut('rough_grass', lawn=(RESIDENTIAL, INDUSTRY, PARKING, SQUARE, SPORT, PARK, PLAYGROUND, FARMYARD), cemetery=(CEMETERY,), meadow=(WORKS, ORCHARD, RIDING), bog=(MOOR,))
HARD = lut('asphalt_yard', paving=(RESIDENTIAL, SQUARE, PARK, SPORT, PLAYGROUND, VERGE, WAY), asphalt_road=(ROAD,), rail_ballast=(RAIL,), gravel_track=(CEMETERY, PIT, ROUGH, BROOK, STILL),
           quay=(HARBOUR_LAND,), rough_grass=(FOREST, COPSE), bog=(MOOR,))
SOIL = lut('rough_grass', garden_bed=(RESIDENTIAL, CEMETERY, SQUARE, PARK), gravel_track=(INDUSTRY, FARMYARD, WORKS, PARKING, WAY, HARBOUR_LAND, ROAD), rail_ballast=(RAIL,), dune_bare=(RIDING, PLAYGROUND, SPORT, PIT),
           bare_soil=(FARMLAND, NURSERY), bog=(MOOR,), meadow=(ORCHARD,))
BUSH = lut('scrub', garden_bed=(RESIDENTIAL, INDUSTRY, FARMYARD, PARKING, SQUARE, CEMETERY, SPORT, PARK, PLAYGROUND))


def colours(win: Win):
    """Brightness and warmth (red against blue) of the north / south photo."""
    rgb = photo(win, 'dop_rgb').astype(np.float32)
    lum = cv2.blur(rgb.mean(2), (5, 5))
    return lum, cv2.blur(rgb[..., 0] - rgb[..., 2], (5, 5)) / (lum + 12)


def compose_window(win: Win):
    v, fields, water = load('vectors'), load('fields'), load('water')
    place = v['place'].paint(win, 'place')
    # rounding slivers between parcels
    if (place == 0).any() and (place > 0).any():
        place = place[tuple(ndi.distance_transform_edt(place == 0, return_distances=False, return_indices=True))]
    p = probs(win)
    h1, h5 = heights(win)
    building = v['building'].mask(win)
    at = lambda *k: np.isin(place, k)  # noqa: E731

    # ---- what covers the ground: sealed, bare, grass, bush. Crowns, buildings and water say nothing about it → fill from around
    open_water = p[WATER].copy()
    p[SEALED] += 0.5 * p[WATER]  # shadows look like water
    p[GRASS] += 0.3 * p[WATER]
    tree = (p[WOODY] > 0.45) & (h5 > 2.6)
    eaves = cv2.dilate(building.astype(np.uint8), disc(0.7)).astype(bool)
    bush = np.clip((p[WOODY] - 0.3) * 2.2, 0, 1) * np.clip((np.maximum(h5, h1) - 0.35) / 0.3, 0, 1) * ~(tree | eaves)
    trust = np.where(tree | building, 0.0, np.where(eaves, 0.25, 1.0)).astype(np.float32) * (1 - 0.9 * bush)
    q = np.stack([p[SEALED], p[BARE], p[GRASS] + 0.4 * np.maximum(p[WOODY] - bush, 0)])
    q /= q.sum(0) + 1e-6
    num, den = np.zeros_like(q), np.zeros_like(trust)
    for sigma, weight in ((0.45, 1.0), (2.2, 0.03), (9.0, 0.0008)):
        den += weight * blur(trust, sigma)
        for k in range(3):
            num[k] += weight * blur(q[k] * trust, sigma)
    q = num / (den + 1e-7)
    cover = q.argmax(0)  # 0 sealed, 1 bare, 2 grass
    # the soil under garden trees: hard ground only where it is certain
    cover[(q[0] < 0.55) & (cover == 0) & at(FOREST, COPSE, MOOR, FARMLAND, ROUGH, BROOK, ORCHARD)] = 2
    is_bush = (blur(bush, 0.35) > 0.5) & ~building

    # ---- place × cover → class
    cls = np.where(cover == 0, HARD[place], np.where(cover == 1, SOIL[place], GREEN[place])).astype(np.uint8)
    cls[is_bush] = BUSH[place][is_bush]
    home = far_from(v['home'].mask(win))
    town = v['town'].mask(win)
    lum, warm = colours(win)
    grass = np.isin(cls, (C['lawn'], C['meadow'], C['rough_grass']))
    # around a house the grass is mown; the paddocks behind are meadow
    paddock = opened(grass & at(RESIDENTIAL, FARMYARD) & (home > np.where(at(FARMYARD), 16, 30)), 5)
    paddock = cv2.dilate(paddock.astype(np.uint8), disc(3)).astype(bool) & grass & at(RESIDENTIAL, FARMYARD)
    cls[paddock] = C['meadow']
    near_town = far_from(town & (home < 45)) < 9
    cls[(cls == C['rough_grass']) & at(VERGE, ROAD, WAY, ROUGH) & near_town] = C['lawn']
    # large hard areas on private ground are asphalt or concrete, small ones are block paving
    hard = (cover == 0) & ~is_bush & ~building
    wide = opened(hard | building, 5.5) & hard
    wide = cv2.dilate(opened(wide, 2.5).astype(np.uint8), disc(2.5)).astype(bool) & hard
    cls[wide & at(RESIDENTIAL)] = C['asphalt_yard']
    pale = blur(lum, 1.5) > np.where(at(FARMYARD), 150, 172)
    cls[hard & pale & at(INDUSTRY, FARMYARD, WORKS, HARBOUR_LAND)] = C['concrete']
    # warm, bright gravel yards; dark crumbly soil is a bed
    loose = (cover == 1) & ~is_bush
    cls[loose & at(RESIDENTIAL) & (blur(lum, 1) > 140) & (blur(warm, 1) < 0.16)] = C['gravel_track']
    cls[big(loose & at(VERGE, ROUGH, BROOK), 80)] = C['dirt_path']
    in_town = at(*SETTLED, VERGE, ROAD, WAY)
    fine = sieve(calm(cls), 2.2)
    cls = np.where(in_town, fine, sieve(fine, 12))

    # ---- bog: heather on the old peat cuttings (dark, no green in spring), moor grass, wet meadows
    bog = at(MOOR) | (v['bog'].mask(win) & at(ROUGH, FARMLAND, STILL, BROOK, COPSE, FOREST))
    fmask = fields['geom'].mask(win)
    if bog.any():
        ndvi = lambda name: (lambda r, n: (n - r) / (n + r + 12))(photo(win, f'{name}_rgb')[..., 0].astype(np.float32), photo(win, f'{name}_nir').astype(np.float32))  # noqa: E731
        dark, green = blur(lum, 1.6), blur(ndvi('dop'), 1.6)
        kind = np.full(cls.shape, C['bog'], np.uint8)
        kind[(dark < 88) & (green < 0.2) & (h1 < 1.6)] = C['heath']
        kind[green > 0.30] = C['rough_grass']
        kind[(blur((h1 > 0.7).astype(np.float32), 2.2) > 0.42)] = C['scrub']
        kind = sieve(calm(kind, 2.2), 40)
        cls = np.where(bog & ~fmask, kind, cls)
    cls = np.where(v['reed'].mask(win) & (h1 < 2.5) & ~fmask, C['reed'], cls)

    # ---- fields. Hedges and copses inside keep their bushes
    gid = fields['geom'].paint(win, 'gid')
    row = fields['geom'].paint(win, 'row')
    crop = fields['geom'].paint(win, 'cls')
    inside = (crop > 0) & ~building & ~at(ROAD) & ~(at(WAY) & (cover != 2))
    woody_strip = big(closed((h1 > 1.4) & (p[WOODY] > 0.4), 1.2), 30)
    inside &= ~woody_strip
    cls = np.where(inside, crop, cls)
    cls = np.where((crop > 0) & woody_strip & ~building, C['scrub'], cls)

    # ---- woods: the floor follows the canopy; spruce felled after the drought is a clearing
    wood_parcel = at(FOREST, COPSE)
    canopy = blur((h1 > 3.0).astype(np.float32), 2.5)
    low_wood = blur((h1 > 1.2).astype(np.float32), 2.5)
    stand = (canopy > 0.42) & ~building
    stand = big(closed(stand, 2.0), 250)
    stand &= ~big(~stand | (blur((h1 > 3.0).astype(np.float32), 1.2) < 0.2), 120)
    species = warp(win, 'tree_species.tif', Resampling.nearest, np.uint8)
    lc = warp(win, 'landcover_1m.tif', Resampling.nearest, np.uint8)
    felled = v['loss'].mask(win) | v['clearcut'].mask(win) | (species == 1) | ((lc == 9) & (canopy < 0.25))
    r, n = photo(win, 'idop_rgb')[..., 0].astype(np.float32), photo(win, 'idop_nir').astype(np.float32)
    tall = (h1 > 3.0).astype(np.float32)
    ever = blur(np.clip(((n - r) / (n + r + 12) - 0.10) / 0.14, 0, 1) * tall, 4.5) / (blur(tall, 4.5) + 0.02)
    needles = np.isin(species, (7, 8, 9, 10))
    ever = np.where(needles, np.maximum(ever, np.where(species == 8, 0.45, 0.5)), ever)
    kind = np.where(ever > 0.55, C['forest_conifer'], np.where(ever > 0.28, C['forest_mixed'], C['forest_deciduous'])).astype(np.uint8)
    kind = sieve(calm(kind, 4.0), 250)
    # in the settlements only real groves have a forest floor, single garden trees stand on the lawn
    grove = big(opened(stand, 6.0), 900)
    grove = cv2.dilate(grove.astype(np.uint8), disc(4)).astype(bool) & stand
    private = at(*SETTLED, ROAD, VERGE, WAY, RAIL)
    floor = np.where(private, grove & at(RESIDENTIAL, PARK, FARMYARD, WORKS, VERGE, RAIL, WAY) & ~((cover == 0) & (q[0] > 0.7)), stand & ~inside)
    cls = np.where(floor, kind, cls)
    gap = wood_parcel & ~stand & ~building & ~inside
    clear = big(closed(gap & (felled | (low_wood < 0.55)), 3) & gap, 180)
    grassy = (blur(p[GRASS], 3) > 0.6) & ~cv2.dilate(felled.astype(np.uint8), disc(8)).astype(bool)
    cls = np.where(gap, np.where(clear, np.where(grassy, C['rough_grass'], C['clearing']), kind), cls)
    # felled stands outside of the forest parcels of the cadastre
    cls = np.where(felled & ~stand & ~private & ~inside & ~building & (crop == 0) & ~bog, C['clearing'], cls)
    soft = np.isin(cls, (C['clearing'], C['rough_grass'], C['forest_conifer'], C['forest_mixed'], C['forest_deciduous'], C['scrub'])) & (wood_parcel | floor) & ~inside
    cls = np.where(soft, sieve(calm(cls, 2.5), 40), cls)

    # ---- areas known to the maps
    osm = v['osm']
    k = osm.query(win)
    for want in (1, 0):
        kk = k[osm.cols['hard'][k] == want]
        a = rast([(osm.g[m], osm.cols['cls'][m]) for m in kk], win)
        cls = np.where((a > 0) & ((cover != 2) | tree | (want == 0)) & ~(is_bush & (want == 1)), a, cls)

    # ---- railways, roads, ways
    ballast = v['rail'].mask(win)
    cls = np.where(at(RAIL) & (cover != 2) & (far_from(ballast) < 3.5) & ~is_bush, C['rail_ballast'], cls)
    cls = np.where(ballast & ~at(FOREST, ROAD), C['rail_ballast'], cls)
    way = v['way'].paint(win, 'cls')
    verge_green = big(opened((q[2] > 0.72) & ~tree, 0.5), 4)
    cls = np.where((way > 0) & ~verge_green, way, cls)
    cls = np.where((way > 0) & verge_green, np.where(near_town, C['lawn'], C['rough_grass']), cls)
    photo_way = at(WAY) & (v['way'].mask(win) & (way == 0)) & ~near_town
    cls = np.where(photo_way & hard, C['asphalt_road'], cls)
    axis = v['axis']
    axes = rast([(shapely.buffer(axis.g[m], 0.45 * PX), axis.cols['cls'][m]) for m in axis.query(win)], win, touched=True)
    road = at(ROAD, SQUARE)
    ribbon = v['ribbon'].paint(win, 'cls')
    cls = np.where(ribbon > 0, ribbon, cls)
    if road.any():
        if axes.any():
            dist, lab = cv2.distanceTransformWithLabels((axes == 0).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
            t = np.zeros(int(lab.max()) + 1, np.uint8)
            t[lab[axes > 0]] = axes[axes > 0]
            surface, dist = t[lab], dist / M
            surface = np.where(dist > 14, C['asphalt_road'], surface)
        else:
            surface, dist = np.full(cls.shape, C['asphalt_road'], np.uint8), np.full(cls.shape, 99, np.float32)
        surface = np.where(at(SQUARE) & (surface == C['asphalt_road']), C['paving'], surface)
        # rural road parcels hold a strip of grass, town streets do not
        strip = big(opened((q[2] > 0.7) & ~tree & road & (dist > 2.0), 0.5), 6)
        cls = np.where(road & ~strip & ~((ribbon > 0) & (surface == C['asphalt_road']) & (ribbon != C['asphalt_road']) & (dist > 6)), surface, cls)
        cls = np.where(strip & at(ROAD), np.where(near_town, C['lawn'], C['rough_grass']), cls)

    # ---- water, roofs
    wet = water.paint(win, 'cls')
    stream_bridge = (wet == C['stream']) & road
    cls = np.where((wet > 0) & ~stream_bridge, wet, cls)
    bridges = load('roads')
    bridges = bridges[bridges.bridge]
    deck = rast([(shapely.buffer(g, w / 2 / SCALE, cap_style='flat'), C['asphalt_road'] if s.startswith('asphalt') else C['gravel_track'] if s.endswith('_ruts') else C[s])
                 for g, w, s in zip(bridges.geometry, bridges.width, bridges.surface_class) if g.intersects(win.box)], win)
    cls = np.where(deck > 0, deck, cls)
    cls = np.where(v['canopy'].mask(win) & ~road, C['paving'], cls)
    cls = np.where(building, C['building'], cls)
    known = np.isin(cls, FIELD_CLASSES) & inside
    del open_water
    return cls.astype(np.uint8), np.where(known, gid, 0).astype(np.uint8), np.where(known, row, 0).astype(np.uint8)


def _compose(a):
    i, j = a
    pad = 72
    out = compose_window(Win(i * SUB - pad, j * SUB - pad, SUB + 2 * pad, SUB + 2 * pad))
    x = np.dstack([o[pad:-pad, pad:-pad] for o in out])
    cv2.imwrite(str(WORK / f'class/{i}_{j}.png'), x[..., ::-1])
    return np.bincount(x[..., 0].ravel(), minlength=64)


def step_compose():
    (WORK / 'class').mkdir(exist_ok=True)
    total = sum(parallel(_compose, SUBS, label='compose'))
    store('class_stats', total)
    print_shares(total)


def print_shares(total):
    ha = total / M**2 / 1e4
    for k in np.argsort(-ha):
        if ha[k]:
            print(f'  {k:3d} {config.CLASSES[int(k)]["name"]:17s} {ha[k]:8.1f} ha')


def class_window(win: Win):
    """→ (h, w, 3) uint8: class, field id, row direction"""
    return mosaic(win, lambda i, j: cv2.imread(str(WORK / f'class/{i}_{j}.png'))[..., ::-1], (3,), step=SUB)


# ----------------------------------------------------------------------------------------------------------------- tiles
def _tiles(a):
    """All tiles of one tile of zoom 13 (8192 px at zoom 17)."""
    i, j = a
    return pyramid(class_window(Win(i * 8192, j * 8192, 8192, 8192)), (_x0 >> 4) + i, (_y0 >> 4) + j)


SOURCES = [
    {'name': 'ALKIS (land use, buildings, parcels)', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2026-10-12'},
    {'name': 'Digital orthophotos DOP (2022, 2024) and iDOP, RGB and near infrared', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2022–2025'},
    {'name': 'DGM1, DOM1, nDOM50', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2022–2024'},
    {'name': 'Declared fields (Teilschläge) 2026', 'licence': 'dl-de/by-2.0', 'attribution': 'Land NRW, Abrufdatum 24.12.2026', 'date': '2026'},
    {'name': 'Tree species and vitality loss of conifers', 'licence': 'dl-de/by-2.0', 'attribution': 'Land NRW (Wald und Holz NRW)', 'date': '2022–2025'},
    {'name': 'Landbedeckung NRW', 'licence': 'dl-de/by-2.0', 'date': '2023',
     'attribution': 'Enthält modifizierte Copernicus Sentinel-2 Daten [2023], verarbeitet durch Geobasis NRW'},
    {'name': 'OpenStreetMap (roads, paths, waters, pitches, squares)', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'},
]


def step_tiles():
    from lp.tiles import write_pmtiles
    tiles = {}
    jobs = [(i, j) for j in range(H // 8192) for i in range(W // 8192)]
    for part in parallel(_tiles, jobs, 3, label='tiles'):
        tiles.update(part)
    part = A.out / 'class.pmtiles.part'
    size = write_pmtiles(part, tiles, A.bbox_lonlat(), {'name': 'Land cover Lübbecke', 'encoding': 'R class id, G field id, B row direction',
                                                       'attribution': '; '.join(dict.fromkeys(s['attribution'] for s in SOURCES))})
    part.rename(A.out / 'class.pmtiles')
    ha = load('class_stats') / M**2 / 1e4
    fields, train = load('fields'), load('train_stats')
    area = shapely.area(fields['geom'].g)
    meta = {'product': 'landcover', 'created': date.today().isoformat(), 'sources': SOURCES,
            'stats': {'bytes': size, 'tiles': len(tiles), 'metresPerPixel': round(1 / M, 4), 'photoClassifierAccuracy': round(train['accuracy'], 4),
                      'hectares': {config.CLASSES[int(k)]['name']: round(float(ha[k]), 1) for k in np.argsort(-ha) if ha[k] > 0},
                      'fields': len(area), 'fieldsDeclared': int(fields['declared'].sum()),
                      'rowDirectionSeenInPhoto': round(float(area[fields['seen']].sum() / area.sum()), 3), 'water': load('water_stats')}}
    (A.out / 'landcover.meta.json').write_text(json.dumps(meta, ensure_ascii=False, indent=1) + '\n')
    print(f'class.pmtiles: {len(tiles)} tiles, {size / 1e6:.1f} MB')


# ----------------------------------------------------------------------------------------------------------------- check
def step_check():
    import io

    from PIL import Image
    from pmtiles.reader import MmapSource, Reader

    from lp.bundle import read_bundle
    from lp.geo import lonlat_tile
    errors = []
    say = lambda ok, text: (print('ok  ' if ok else 'FAIL', text), errors.append(text) if not ok else None)  # noqa: E731
    with open(A.out / 'class.pmtiles', 'rb') as f:
        rd = Reader(MmapSource(f))
        head = rd.header()
        say((head['min_zoom'], head['max_zoom']) == (13, 17), f"zooms {head['min_zoom']}–{head['max_zoom']}")
        want = sum(((_x1 - _x0 + 1) >> s) * ((_y1 - _y0 + 1) >> s) for s in range(5))
        say(head['addressed_tiles_count'] == want, f"{head['addressed_tiles_count']} of {want} tiles")

        def tile(z, x, y):
            return np.asarray(Image.open(io.BytesIO(rd.get(z, x, y))).convert('RGB'))
        rng = np.random.default_rng(1)
        seen, holes, crops, stray = set(), 0, 0, 0
        for _ in range(60):
            x, y = int(rng.integers(_x0, _x1 + 1)), int(rng.integers(_y0, _y1 + 1))
            t = tile(17, x, y)
            assert t.shape == (512, 512, 3)
            seen |= set(np.unique(t[..., 0]).tolist())
            holes += int((t[..., 0] == 0).sum())
            crop = np.isin(t[..., 0], [k for k in FIELD_CLASSES if k not in (C['meadow'], C['rough_grass'], C['bare_soil'])])
            crops += int(crop.sum())
            stray += int((t[..., 1][crop] == 0).sum())
        say(seen <= set(config.CLASSES), f'only known classes ({len(seen)} in 60 tiles)')
        say(holes == 0, 'no unknown pixels')
        say(stray < 0.002 * crops, f'crops without a field id: {100 * stray / crops:.3f} % (slivers along edges)')

        def at(lat, lon):
            x, y = lonlat_tile(lon, lat, 17)
            return config.CLASSES[int(tile(17, int(x), int(y))[int(y % 1 * 512), int(x % 1 * 512), 0])]['name']
        for name, lat, lon, ok in PLACES_TO_CHECK:
            got = at(lat, lon)
            say(got in ok, f'{name}: {got}')
    say((A.out / 'class.pmtiles').stat().st_size < 48e6, 'archive below 48 MB')
    for ok, text in check_water(A.out / 'water.bin.gz'):
        say(ok, text)
    _, d = read_bundle(A.out / 'water.bin.gz')
    lv = d['py'] + (d['px']**2 + d['pz']**2) / 2 / 6371000
    say(bool(np.abs(np.median(lv[d['wKind'] == 2]) - 50.3) < 0.1), 'canal level 50.3 m')
    if errors:
        raise SystemExit(f'{len(errors)} problems')
    print('self-check passed')


PLACES_TO_CHECK = (
    ('Marktplatz', 52.30285, 8.61835, ('cobble', 'paving')),
)


STEPS = {'photo': step_photo, 'samples': step_samples, 'train': step_train, 'classify': step_classify, 'fields': step_fields, 'roads': step_roads, 'water': step_water, 'vectors': step_vectors, 'compose': step_compose, 'tiles': step_tiles, 'check': step_check}

if __name__ == '__main__':
    names = list(STEPS) if sys.argv[1:] in ([], ['all']) else sys.argv[1:]
    for name in names:
        t0 = time.time()
        if len(names) > 1:  # one process per step: the pools fork, and must not inherit the threads of the step before
            __import__('subprocess').run([sys.executable, '-W', 'ignore', __file__, name], check=True)
            continue
        STEPS[name]()
        print(f'— {name}: {time.time() - t0:.0f} s', flush=True)
