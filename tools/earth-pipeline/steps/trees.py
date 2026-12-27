"""Step "trees": every tree, hedge and bigger shrub of a hero area → public/earth/<area>/trees/<cx>_<cz>.bin.gz.

    python steps/trees.py <area>                    all stages: images, detect, write, check
    python steps/trees.py <area> images             leaf-off orthophotos (colour infrared + colour, 0.5 m) into the cache
    python steps/trees.py <area> detect [tile …]    crowns and hedges per kilometre tile, e.g. 474_5794
    python steps/trees.py <area> write [tile …]     species, stand completion, collision with roads/water/buildings, chunks;
                                                    with tiles only the chunks that touch them, the others stay as they are
    python steps/trees.py <area> check              structural self-check of the written files

How it works
  1. Canopy height = surface − terrain (Lübbecke DOM1 − DGM1, both LiDAR of 2023-02-09; Fanø DSM − DTM 0.4 m, 2025-02-16,
     and the 0.5 m model of the terrain step where the 0.4 m tiles were not fetched: the north-east of Esbjerg).
     Both flights are leaf-off: a pit-free filter closes the holes in bare crowns.
  2. Buildings, power lines, vehicles on carriageways and yards, water are masked out with the cadastre and OpenStreetMap.
  3. Hedges: mapped lines (GeoDanmark Hegn, OSM) plus long thin low strips of the canopy height → one element every ≈ 1.4 m.
  4. Trees: height-dependent smoothing, local maxima with a variable window (wider for broadleaves than for conifers),
     mapped single trees as fixed seeds, marker-controlled watershed for the crown → position, height, crown radius.
  5. Species: forest inventory raster (Lübbecke) or crown shape and stand (Fanø), the leaf-off infrared photo to tell
     evergreens from bare crowns, land use for street, garden, orchard and wet-ground mixes; the rest is a seeded draw.
  6. Added without a measurement (flag "measured" not set): regrowth in clearings, stems in canopy gaps, short mapped hedges.
"""
from __future__ import annotations

import gc
import json
import math
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import date
from pathlib import Path

os.environ.setdefault('OMP_NUM_THREADS', '1')
import cv2
import geopandas as gpd
import numba as nb
import numpy as np
import pandas as pd
import pyogrio
import rasterio
import shapely
from PIL import Image
from rasterio.enums import Resampling
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.windows import from_bounds
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
from skimage.morphology import skeletonize
from skimage.segmentation import watershed

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import config  # noqa: E402
from lp.bundle import read_bundle, write_bundle  # noqa: E402
from lp.config import SPECIES_ID as SP, TREE_FLAGS as FL  # noqa: E402
from lp.fetch import fetch_all  # noqa: E402
from lp.geo import Frame, chunk_of  # noqa: E402

cv2.setNumThreads(1)
T0 = time.time()
WORKERS = 2
BUF = 30  # m around a tile, so crowns at the edge are complete
IMG_RES = 0.5
#: working resolution of the canopy height model
RES = {'luebbecke': 0.5, 'fanoe': 0.4}


def log(*a):
    print(f'[{time.time() - T0:6.0f} s]', *a, flush=True)


# ------------------------------------------------------------------------------------------------------------- inputs

def tiles_of(a):
    if a.id == 'luebbecke':
        return [(x, y) for x in range(467, 483) for y in range(5790, 5801)]
    fine = {tuple(int(v) for v in p.stem.split('_')[1:]) for p in (config.CACHE / a.id / 'dhm04').glob('dsm_*.tif') if 'part' not in p.name}
    with rasterio.open(config.CACHE / a.id / 'ndsm.tif') as d:
        x0, y0, x1, y1 = (round(v / 1000) for v in d.bounds)
        tall = d.read(1, out_shape=(d.height // 8, d.width // 8)) > 2          # every fourth metre
        cell, left, top = 8 * d.res[0], d.bounds.left, d.bounds.top
    row, col = np.nonzero(tall)
    grown = np.unique(np.stack([(left + (col + 0.5) * cell) // 1000, (top - (row + 0.5) * cell) // 1000], 1), axis=0, return_counts=True)
    return sorted(fine | {(int(x), int(y)) for (x, y), n in zip(*grown) if n * cell * cell > 2000})


def images(a):
    """Leaf-off photos: iDOP20 of 2025-03-09/10 (NRW), GeoDanmark spring photo 2025, 1 km tiles of 2000 px."""
    if a.id == 'luebbecke':
        url, extra = 'https://www.wms.nrw.de/geobasis/wms_nw_idop', {}
        layers = {'cir': 'nw_idop_cir', 'rgb': 'nw_idop_rgb'}
    else:
        url, extra = 'https://wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS', {'apikey': config.datafordeler_key()}
        layers = {'cir': 'geodanmark_2025_12_5cm_cir', 'rgb': 'geodanmark_2025_12_5cm'}
    d = a.cache('trees', 'img')
    jobs = [dict(url=url, dest=d / f'{k}_{x}_{y}.jpg', params={
        'SERVICE': 'WMS', 'VERSION': '1.3.0', 'REQUEST': 'GetMap', 'LAYERS': name, 'STYLES': '', 'CRS': 'EPSG:25832',
        'BBOX': f'{x}000,{y}000,{x + 1}000,{y + 1}000', 'WIDTH': 2000, 'HEIGHT': 2000, 'FORMAT': 'image/jpeg', **extra})
        for x, y in tiles_of(a) for k, name in layers.items()]
    done = fetch_all(jobs, 6)
    log(f'images: {len(done)} tiles, {sum(p.stat().st_size for p in done if p) / 1e6:.0f} MB')


def read(path, box, res, resampling=Resampling.nearest):
    """Raster window E0, N0, E1, N1 on a grid of `res` metres; outside the data: NaN (heights) or 0 (classes)."""
    e0, n0, e1, n1 = box
    shape = (round((n1 - n0) / res), round((e1 - e0) / res))
    with rasterio.open(path) as d:
        fill = d.nodata if d.nodata is not None else 0
        arr = d.read(1, window=from_bounds(e0, n0, e1, n1, d.transform), out_shape=shape, boundless=True, fill_value=fill, resampling=resampling)
        if d.nodata is not None and arr.dtype.kind == 'f':
            arr = np.where(arr == d.nodata, np.nan, arr)
    return arr


def photo(a, layer, box, res):
    """Mosaic of the photo tiles for a window, uint8 H × W × 3."""
    e0, n0, e1, n1 = box
    w, h = round((e1 - e0) / IMG_RES), round((n1 - n0) / IMG_RES)
    out = np.zeros((h, w, 3), np.uint8)
    for kx in range(math.floor(e0 / 1000), math.ceil(e1 / 1000)):
        for ky in range(math.floor(n0 / 1000), math.ceil(n1 / 1000)):
            p = config.CACHE / a.id / 'trees/img' / f'{layer}_{kx}_{ky}.jpg'
            if not p.exists() or not p.stat().st_size:
                continue
            img = np.asarray(Image.open(p).convert('RGB'))
            ox, oy = round((kx * 1000 - e0) / IMG_RES), round((n1 - (ky + 1) * 1000) / IMG_RES)
            sx, sy = max(0, -ox), max(0, -oy)
            ex, ey = min(2000, w - ox), min(2000, h - oy)
            out[oy + sy:oy + ey, ox + sx:ox + ex] = img[sy:ey, sx:ex]
    if res != IMG_RES:
        out = cv2.resize(out, (round((e1 - e0) / res), round((n1 - n0) / res)), interpolation=cv2.INTER_AREA if res > IMG_RES else cv2.INTER_LINEAR)
    return out


ROAD_HALF = {  # half width of the carriageway in metres where OpenStreetMap has no width
    'motorway': 6, 'trunk': 4.5, 'primary': 3.9, 'primary_link': 3, 'secondary': 3.5, 'secondary_link': 2.8, 'tertiary': 3.2, 'tertiary_link': 2.8,
    'unclassified': 2.7, 'residential': 2.8, 'living_street': 2.6, 'service': 1.8, 'pedestrian': 2.4, 'track': 1.4, 'cycleway': 1.2,
    'footway': 0.9, 'path': 0.8, 'steps': 1.0, 'bridleway': 1.0}
MAJOR = {k for k, v in ROAD_HALF.items() if v >= 2.4} | {'service'}


class Vectors:
    """All mapped obstacles and hints of an area, with spatial indexes (loaded once, shared by the forked workers)."""

    def __init__(self, a):
        c = config.CACHE / a.id
        osm_l = pyogrio.read_dataframe(c / 'osm.gpkg', layer='lines', columns=['highway', 'width', 'tunnel', 'bridge', 'barrier', 'natural', 'power', 'waterway', 'railway', 'man_made', 'height'])
        osm_a = pyogrio.read_dataframe(c / 'osm.gpkg', layer='areas', columns=['building', 'natural', 'water', 'amenity', 'landuse', 'leisure', 'leaf_type', 'barrier', 'man_made', 'power', 'tags'])
        osm_p = pyogrio.read_dataframe(c / 'osm.gpkg', layer='points', columns=['natural', 'power', 'man_made', 'genus', 'species', 'leaf_type', 'highway', 'tags'])
        for d in (osm_l, osm_a, osm_p):
            d.set_geometry(shapely.force_2d(d.geometry.values), inplace=True)
        r = osm_l[osm_l.highway.isin(list(ROAD_HALF)) & ~osm_l.tunnel.isin(['yes', 'building_passage', 'culvert'])]
        width = pd.to_numeric(r.width.astype(str).str.extract(r'([\d.]+)')[0], errors='coerce')
        half = np.where((width > 0.8) & (width < 20), width / 2, r.highway.map(ROAD_HALF))
        major = r.highway.isin(list(MAJOR)).values
        rail = osm_l[osm_l.railway.isin(['rail', 'narrow_gauge', 'light_rail'])]
        roads = np.concatenate([shapely.buffer(r.geometry.values, half), shapely.buffer(rail.geometry.values, 2.0)])
        major = np.concatenate([major, np.ones(len(rail), bool)])
        buildings = [osm_a[osm_a.building.notna()].geometry.values]
        p = osm_p[osm_p.power.isin(['tower', 'pole', 'portal', 'generator']) | osm_p.man_made.isin(['mast', 'chimney', 'tower', 'crane', 'silo', 'water_tower', 'communications_tower', 'storage_tank'])]
        wind = p.tags.fillna('').str.contains(r'"generator:source":\s*"wind"')
        self.turbines = shapely.get_coordinates(p[wind].geometry.values)
        line = osm_l[osm_l.power == 'line'].geometry.values
        minor = osm_l[osm_l.power == 'minor_line'].geometry.values
        towers = p[p.power.isin(['tower', 'portal']) | p.man_made.notna()].geometry.values
        hedges = [osm_l[osm_l.barrier == 'hedge'].geometry.values, shapely.boundary(osm_a[osm_a.barrier == 'hedge'].geometry.values)]
        yard = [osm_a[osm_a.amenity.eq('parking')].geometry.values]
        trees = osm_p[osm_p.natural == 'tree']
        self.osm_trees = np.column_stack([shapely.get_x(trees.geometry.values), shapely.get_y(trees.geometry.values)])
        self.osm_tree_names = (trees.genus.fillna('') + ' ' + trees.species.fillna('')).str.strip().values
        water, unknown_fence = [], []
        if a.id == 'luebbecke':
            b = pyogrio.read_dataframe(c / 'alkis.gpkg', layer='GebauedeBauwerk', columns=['gfkzshh', 'rellage'])
            buildings.append(b[b.rellage.fillna('') != 'Unter der Erdoberfläche'].geometry.values)
            use = pyogrio.read_dataframe(c / 'alkis.gpkg', layer='Nutzung', columns=['nutzart', 'bez'])
            use['bez'] = use.bez.fillna('')
            water.append(use[use.bez.isin(['Kanal', 'Teich', 'Speicherbecken', 'See']) | use.nutzart.isin(['Hafenbecken', 'Stehendes Gewässer'])].geometry.values)
            yard.append(use[use.bez.isin(['Parkplatz', 'Lagerfläche', 'Hafenanlage (Landfläche)', 'Marktplatz', 'Fußgängerzone', 'Abfallbehandlungsanlage'])].geometry.values)
            self.use = use
            stream = osm_l[osm_l.waterway.isin(['stream', 'river', 'ditch', 'drain']) & ~osm_l.tunnel.notna()]
            water.append(shapely.buffer(stream.geometry.values, stream.waterway.map({'stream': 0.9, 'river': 3.5, 'ditch': 0.6, 'drain': 0.6}).values))
            f = pyogrio.read_dataframe(c / 'fields.gpkg', layer='tschlag', columns=['use_code'])
            f['use_code'] = pd.to_numeric(f.use_code, errors='coerce').fillna(0).astype(int)
            f = f[~f.use_code.isin([480, 822, 825, 826, 827, 841, 983])]
            self.fields = shapely.buffer(f.geometry.values, -4)
            self.seeds = self.osm_trees
            parcels = pyogrio.read_dataframe(c / 'alkis.gpkg', layer='Flurstueck', columns=[])
            unknown_fence = shapely.boundary(shapely.force_2d(parcels.geometry.values))  # garden hedges follow the parcel lines
        else:
            g = lambda layer, cols=(): pyogrio.read_dataframe(c / 'geodanmark.gpkg', layer=layer, columns=list(cols))
            flat = lambda d: shapely.force_2d(d.geometry.values)
            buildings.append(flat(g('Bygning')))
            water.append(flat(g('Soe')))
            water.append(flat(g('Bassin')))
            s = g('Vandloebsmidte', ['vandloebstype', 'midtebredde'])
            s = s[s.vandloebstype != 'Rørlagt']
            water.append(shapely.buffer(flat(s), s.midtebredde.map({'0-2.5': 0.7, '2.5-12': 2.5, '12-': 6}).fillna(0.7).values))
            t = flat(g('Trae'))
            self.seeds = np.column_stack([shapely.get_x(t), shapely.get_y(t)])
            h = g('Hegn', ['hegnstype'])
            living = (h.hegnstype == 'Levende').values
            hedges.append(flat(h)[living])
            unknown_fence = np.concatenate([flat(h)[(h.hegnstype == 'Ikke tildelt').values], flat(g('Brugsgraense'))])
            self.use = None
            self.fields = np.array([], object)
            yard.append(np.concatenate([shapely.buffer(flat(g(k)), 0) for k in ('Erhverv', 'TekniskAreal')]))
        wood = [osm_a[osm_a.natural.isin(['wood', 'scrub']) | osm_a.landuse.eq('forest')].geometry.values]
        if a.id == 'fanoe':
            wood += [flat(g('Skov')), flat(g('KratBevoksning'))]
        self.groups = {
            'wood': np.concatenate(wood), 'building': np.concatenate(buildings), 'road': roads, 'road_major': roads[major], 'water': np.concatenate(water),
            'wire': np.concatenate([shapely.buffer(line, 16), shapely.buffer(minor, 4)]) if len(line) + len(minor) else np.array([], object),
            'tower': shapely.buffer(towers, 9), 'yard': np.concatenate(yard), 'field': self.fields,
            'hedge': shapely.get_parts(np.concatenate(hedges)), 'fence': shapely.get_parts(unknown_fence) if len(unknown_fence) else np.array([], object)}
        self.tree = {}
        for k, v in self.groups.items():
            v = np.asarray(v, object)
            v = v[~(shapely.is_missing(v) | shapely.is_empty(v))]
            self.groups[k] = v
            self.tree[k] = shapely.STRtree(v)

    def near(self, group, box):
        return self.groups[group][self.tree[group].query(shapely.box(*box))]

    def mask(self, group, box, res, grow=0.0):
        g = self.near(group, box)
        shape = (round((box[3] - box[1]) / res), round((box[2] - box[0]) / res))
        if not len(g):
            return np.zeros(shape, bool)
        if grow:
            g = shapely.buffer(g, grow)
            g = g[~shapely.is_empty(g)]
        return rasterize(g, shape, transform=from_origin(box[0], box[3], res, res), fill=0, default_value=1, dtype='uint8', all_touched=False).astype(bool)


# --------------------------------------------------------------------------------------------------------- canopy → crowns

def disk(m, res):
    n = max(1, int(round(m / res)))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * n + 1, 2 * n + 1))


def pit_free(h, res):
    """Closes the pits that leaf-off crowns leave in a surface model; the outline of crowns and gaps stays."""
    c = cv2.morphologyEx(h, cv2.MORPH_CLOSE, disk(max(res, 0.9), res))
    wide = cv2.morphologyEx(h, cv2.MORPH_CLOSE, disk(1.6, res))
    out = h.copy()
    p = (c - h) > np.maximum(0.8, 0.12 * c)
    out[p] = c[p]
    p = ((wide - out) > 0.35 * wide) & (wide > 8)
    out[p] = 0.92 * wide[p]
    return out


def smooth(h, res, conifer):
    """Gaussian whose width grows with the height, so one crown keeps one top."""
    a, b, c = (cv2.GaussianBlur(h, (0, 0), s / res) for s in (0.45, 0.8, 1.25))
    t = np.interp(c, [2, 5, 10, 20, 28], [0, 0.5, 1, 1.7, 2]).astype(np.float32)
    t = np.where(conifer, np.minimum(t, 1), t)
    return np.where(t < 1, a * (1 - t) + b * t, b * (2 - t) + c * (t - 1)).astype(np.float32)


def crown_window(s, conifer):
    """Distance below which two maxima belong to the same crown, in metres."""
    broad = np.interp(s, [1, 3, 6, 12, 20, 28, 38], [0.9, 1.5, 2.2, 3.2, 4.4, 5.6, 6.6])
    cone = np.interp(s, [1, 3, 6, 12, 20, 28, 38], [0.9, 1.3, 1.7, 2.3, 2.9, 3.5, 4.0])
    return np.where(conifer, cone, broad).astype(np.float32)


@nb.njit(cache=True)
def pick_tops(s, win, hmin, res, sy, sx):
    """Seeds (mapped trees) first, then local maxima from the highest down. A lower maximum inside the window of a kept one
    survives only behind a clear valley. → rows, columns."""
    ny, nx = s.shape
    ys, xs, hs = [], [], []
    for i in range(len(sy)):
        ys.append(sy[i]); xs.append(sx[i]); hs.append(1000.0 + s[sy[i], sx[i]])
    for y in range(1, ny - 1):
        for x in range(1, nx - 1):
            v = s[y, x]
            if v < hmin:
                continue
            ok = True
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dy == 0 and dx == 0:
                        continue
                    w = s[y + dy, x + dx]
                    if w > v or (w == v and (dy < 0 or (dy == 0 and dx < 0))):
                        ok = False
                        break
                if not ok:
                    break
            if ok:
                ys.append(y); xs.append(x); hs.append(v)
    ys, xs, hs = np.array(ys), np.array(xs), np.array(hs)
    lab = np.zeros((ny, nx), np.int32)
    keep = np.zeros(len(ys), np.bool_)
    n = 0
    for i in np.argsort(-hs):
        y, x = ys[i], xs[i]
        seed = hs[i] >= 1000
        v = s[y, x]
        good = lab[y, x] == 0
        if good and not seed:
            rad = int(np.ceil(1.6 * win[y, x] / res))
            for yy in range(max(0, y - rad), min(ny, y + rad + 1)):
                for xx in range(max(0, x - rad), min(nx, x + rad + 1)):
                    if lab[yy, xx] == 0:
                        continue
                    d = np.sqrt((yy - y) ** 2 + (xx - x) ** 2) * res
                    w = 0.5 * (win[y, x] + win[yy, xx])
                    if d >= w:
                        continue
                    m, k = v, int(d / res) + 1
                    for t in range(1, k):
                        q = s[int(round(y + (yy - y) * t / k)), int(round(x + (xx - x) * t / k))]
                        if q < m:
                            m = q
                    if v - m > max(1.0, 0.22 * v) and d > 0.4 * w:
                        continue
                    good = False
                    break
                if not good:
                    break
        if good:
            keep[i] = True
            n += 1
            lab[y, x] = n
    o = np.nonzero(keep)[0]
    return ys[o], xs[o], hs[o] >= 1000


def crowns(raw, conifer, res, seeds, hmin, wide_conifers=False):
    """→ tops (rows, cols, is_seed), label image, pit-free and smoothed heights."""
    pit = pit_free(raw, res)
    s = smooth(pit, res, conifer)
    y, x, seed = pick_tops(s, crown_window(s, conifer), hmin, res, seeds[0], seeds[1])
    mark = np.zeros(raw.shape, np.int32)
    mark[y, x] = np.arange(1, len(y) + 1)
    lab = watershed(-s, mark, mask=s > 0.6 * hmin)
    top = np.concatenate([[0], s[y, x]])
    iy, ix = np.concatenate([[0], y]), np.concatenate([[0], x])
    yy, xx = np.indices(raw.shape, dtype=np.int32)
    d = np.hypot(yy - iy[lab], xx - ix[lab]) * res
    cone = 1.3 + 0.27 * s[y, x] if wide_conifers else 1.0 + 0.15 * s[y, x]     # pines on the dunes · spruce, larch, Douglas fir
    lim = np.concatenate([[0], np.where(conifer[y, x], cone, 1.6 + 0.30 * s[y, x])])
    lab[(s < 0.42 * top[lab]) | (d > lim[lab])] = 0
    return y, x, seed, lab, pit, s


@nb.njit(cache=True)
def _cover(dist, limit, res, least):
    ny, nx = dist.shape
    order = np.argsort(-dist.ravel())
    taken = np.zeros((ny, nx), np.bool_)
    ys, xs, rs = [], [], []
    for k in order:
        y, x = k // nx, k % nx
        if dist[y, x] < least:
            break
        if taken[y, x]:
            continue
        r = min(1.5 * dist[y, x] + 0.35, limit[y, x])
        ys.append(y); xs.append(x); rs.append(r)
        g = int(1.35 * r / res) + 1
        for yy in range(max(0, y - g), min(ny, y + g + 1)):
            for xx in range(max(0, x - g), min(nx, x + g + 1)):
                if ((yy - y) ** 2 + (xx - x) ** 2) * res * res < (1.35 * r) ** 2:
                    taken[yy, xx] = True
    return np.array(ys, np.int64), np.array(xs, np.int64), np.array(rs, np.float64)


def cover_rest(rest, height, conifer, res, least):
    """Fills canopy that belongs to no crown with the widest circles that fit → rows, cols, radii."""
    dist = cv2.distanceTransform(rest.astype(np.uint8), cv2.DIST_L2, 5) * res
    limit = np.where(conifer, 1.0 + 0.2 * height, 0.8 + 0.22 * height).astype(np.float32)
    return _cover(dist, limit, res, least)


def dune_scrub(h, dark, res):
    """Low porous thickets (creeping willow, Rosa rugosa, sea buckthorn): many weak returns above dark ground → rows, cols, heights."""
    n = 2 * round(1.2 / res) + 1
    share = cv2.blur(((h > 0.22) & (h < 1.6)).astype(np.float32), (n, n))
    top = cv2.GaussianBlur(cv2.dilate(h, disk(0.8, res)), (0, 0), 1.0 / res)
    y, x = np.nonzero((share > 0.3) & dark & (top > 0.35) & (top < 1.7))
    k = thin_out(np.column_stack([x, y])[np.argsort((x * 7919 + y * 104729) % 9973, kind='stable')] * res, 1.75)
    o = np.argsort((x * 7919 + y * 104729) % 9973, kind='stable')[k]
    return y[o], x[o], np.clip(top[y[o], x[o]] + 0.25, 0.6, 1.8)


def straight_strips(low, block, res):
    """Long narrow straight pieces of low vegetation → line segments in pixels (x0, y0, x1, y1)."""
    wide = cv2.morphologyEx(low.astype(np.uint8), cv2.MORPH_OPEN, disk(1.75, res))
    thin = low & (cv2.dilate(wide, disk(res, res)) == 0) & ~block
    sk = skeletonize(cv2.morphologyEx(thin.astype(np.uint8), cv2.MORPH_CLOSE, disk(res, res)) > 0)
    cv2.setRNGSeed(1)
    seg = cv2.HoughLinesP(sk.astype(np.uint8), 1, np.pi / 120, int(3.6 / res), minLineLength=6 / res, maxLineGap=1.6 / res)
    return np.zeros((0, 4), int) if seg is None else seg.reshape(-1, 4)


class Hedges:
    """Follows candidate lines over the canopy height and keeps the runs that carry a low, narrow, green body."""

    def __init__(self, box, res, h, green, blocked):
        self.box, self.res, self.h, self.green, self.blocked = box, res, h, green, blocked
        self.found, self.runs = [], 0

    def sample(self, img, e, n):
        y = np.clip(((self.box[3] - n) / self.res).astype(int), 0, self.h.shape[0] - 1)
        x = np.clip(((e - self.box[0]) / self.res).astype(int), 0, self.h.shape[1] - 1)
        return img[y, x]

    def follow(self, line, kind, min_run, min_green, trusted=False):
        """line: k × 2 in UTM. Every straight piece may lie up to 1.2 m beside the mapped line."""
        step, reach = 0.5, 1.2
        p0, p1 = line[:-1], line[1:]
        ok = np.hypot(*(p1 - p0).T) > 0.3
        for a, b in zip(p0[ok], p1[ok]):
            length = float(np.hypot(*(b - a)))
            if length < min_run * 0.6:
                continue
            u = (b - a) / length
            nrm = np.array([-u[1], u[0]])
            t = np.arange(0.25, length, step)
            off = np.arange(-reach - 1.2, reach + 1.21, self.res)
            q = a + t[:, None, None] * u + off[None, :, None] * nrm
            v = self.sample(self.h, q[..., 0], q[..., 1])
            if (v > 0.7).mean() < 0.02 and not trusted:
                continue
            lowish = (v > 0.75) & (v < 4.2)
            inner = np.abs(off) <= reach + 0.01
            score = lowish[:, inner].mean(0) - 0.06 * np.abs(off[inner])
            j = np.nonzero(inner)[0][int(np.argmax(score))]
            at = slice(max(0, j - 1), j + 2)
            body = lowish[:, at].any(1)
            side = max(1, round(1.8 / self.res))
            packed = (v[:, max(0, j - side)] > 0.75) & (v[:, min(len(off) - 1, j + side)] > 0.75)  # inside shrubbery, not a hedge
            c = a + t[:, None] * u + off[j] * nrm
            free = ~self.sample(self.blocked, c[:, 0], c[:, 1])
            if trusted:
                body = free & (v[:, at].max(1) < 5)
            else:
                body &= free & ~packed
            body = ndi.binary_closing(np.pad(body, 4), np.ones(5))[4:-4] & free
            lab, n = ndi.label(body)
            for k in range(1, n + 1):
                i = np.nonzero(lab == k)[0]
                run = len(i) * step
                if run < min(min_run, 0.8 * length):
                    continue
                g = float(np.mean(self.sample(self.green, c[i, 0], c[i, 1])))
                if g < min_green:
                    continue
                top = np.where(lowish[i][:, at], v[i][:, at], 0).max(1)
                if not trusted and (top > 0).mean() < 0.6:
                    continue
                known = top[top > 0]
                if not len(known) or np.median(known) < 0.75:
                    if not trusted:
                        continue
                    known = np.array([0.0])          # mapped, too low or too thin for the survey: the height is drawn later
                level = np.where(top > 0, top, np.median(known))
                level = 0.5 * ndi.median_filter(level, 9, mode='nearest') + 0.5 * np.percentile(known, 70)
                width = float(np.mean(lowish[i].sum(1))) * self.res
                m = max(1, int(round(run / 1.4)))
                w = np.linspace(i[0], i[-1], m + 1)[:-1] + 0.5 * (i[-1] - i[0]) / m if m > 1 else np.array([i.mean()])
                w = np.clip(np.round(w).astype(int), i[0], i[-1])
                self.runs += 1
                o = np.zeros((len(w), 6))
                o[:, :2] = c[w]
                o[:, 2] = level[w - i[0]]
                o[:, 3] = np.clip(0.5 * width, 0.5, 1.0)
                o[:, 4] = kind
                o[:, 5] = self.runs
                self.found.append(o)


def thin_out(points, dist):
    """Greedy: keeps points that are at least `dist` apart (in the given order). → indices"""
    if not len(points):
        return np.zeros(0, int)
    return _greedy(np.asarray(points, np.float64), float(dist))


@nb.njit(cache=True)
def _greedy(p, dist):
    x0, y0 = p[:, 0].min(), p[:, 1].min()
    nx = int((p[:, 0].max() - x0) / dist) + 3
    ny = int((p[:, 1].max() - y0) / dist) + 3
    grid = np.full((ny, nx), -1, np.int64)
    out = []
    d2 = dist * dist
    for i in range(len(p)):
        cx, cy = int((p[i, 0] - x0) / dist) + 1, int((p[i, 1] - y0) / dist) + 1
        ok = True
        for yy in range(max(0, cy - 1), min(ny, cy + 2)):
            for xx in range(max(0, cx - 1), min(nx, cx + 2)):
                j = grid[yy, xx]
                if j >= 0 and (p[j, 0] - p[i, 0]) ** 2 + (p[j, 1] - p[i, 1]) ** 2 < d2:
                    ok = False
        if ok:
            grid[cy, cx] = i
            out.append(i)
    return np.array(out, np.int64)


#: one row per object: position (UTM), height, crown radius, kind (0 tree · 1 mapped hedge · 2 hedge on a parcel or fence line · 3 hedge found
#: as a straight strip), group (trees: 1 = mapped single tree, 2 = canopy between
#: the crowns, 3 = low thicket; hedges: number of the run), roughness, sharpness of the top, mean colour of the
#: lit crown, greenness (roads 0, bare crowns 0.17, evergreens 0.4), share in shadow, distance to a building, sealed and woody share
COLUMNS = ['e', 'n', 'h', 'r', 'kind', 'group', 'rough', 'cone', 'red', 'green', 'blue', 'ndvi', 'dark', 'bdist', 'sealed', 'woody']
C = {k: i for i, k in enumerate(COLUMNS)}
#: the infrared photo of Fanø has a colour cast: this puts roads at 0 in both areas
NDVI_SHIFT = {'luebbecke': 0.0, 'fanoe': 0.27}
EVERGREEN = 0.29
_V: Vectors | None = None


def ground_and_surface(a, box, res, v):
    if a.id == 'luebbecke':
        t = read(config.CACHE / a.id / 'dgm1.vrt', box, 1.0)
        s = read(config.CACHE / a.id / 'dom1.vrt', box, 1.0)
        h1 = np.clip(np.nan_to_num(s - t), 0, 60).astype(np.float32)
        h1[v.mask('building', box, 1.0, 0.8)] = 0      # roof overhangs, before the filters can spread them
        # fill the pits on the original grid, then refine: positions become better than the 1 m cells
        size = (h1.shape[1] * 2, h1.shape[0] * 2)
        fine = cv2.resize(pit_free(h1, 1.0), size, interpolation=cv2.INTER_CUBIC)
        return np.clip(fine, 0, 60), cv2.resize(h1, size, interpolation=cv2.INTER_NEAREST)
    t = read(config.CACHE / a.id / 'dtm_04.vrt', box, res)
    s = read(config.CACHE / a.id / 'dsm_04.vrt', box, res)
    known = (t > -90) & (s > -90)
    h = np.where(known, np.nan_to_num(s - t), 0)
    if not known.all():
        h = np.where(known, h, np.nan_to_num(read(config.CACHE / a.id / 'ndsm.tif', box, res, Resampling.bilinear)))
    h = np.clip(h, 0, 45).astype(np.float32)
    return h, h


def detect_tile(job):
    area_id, kx, ky = job
    a, v, res = config.area(area_id), _V, RES[area_id]
    box = (kx * 1000 - BUF, ky * 1000 - BUF, kx * 1000 + 1000 + BUF, ky * 1000 + 1000 + BUF)
    h, raw = ground_and_surface(a, box, res, v)
    out = a.cache('trees', 'found') / f'{kx}_{ky}.npy'
    if h.max() < 0.7:
        np.save(out, np.zeros((0, len(COLUMNS)), np.float32))
        return kx, ky, 0
    ny, nx = h.shape
    cir = photo(a, 'cir', box, res).astype(np.float32)
    rgb = photo(a, 'rgb', box, res).astype(np.float32)
    lum = rgb.mean(2)
    ndvi = (cir[..., 0] - cir[..., 1]) / (cir[..., 0] + cir[..., 1] + 1) + NDVI_SHIFT[a.id]
    del cir
    soft = cv2.GaussianBlur(ndvi, (0, 0), 1.5 / res)
    if a.id == 'luebbecke':
        ts = read(config.CACHE / a.id / 'tree_species.tif', box, res)
        cover = read(config.CACHE / a.id / 'landcover_1m.tif', box, res)
        conifer = np.isin(ts, (7, 8, 9, 10)) | ((soft > EVERGREEN) & (cv2.GaussianBlur(lum, (0, 0), 1.5 / res) < 105))
        woody = np.isin(cover, (8, 9, 10, 11)) | (ts > 1)
        sealed = np.isin(cover, (1, 2, 4))
    else:
        conifer = soft > EVERGREEN
        woody = v.mask('wood', box, res)
        sealed = v.mask('road', box, res) | v.mask('yard', box, res)

    footprint = v.mask('building', box, res)
    bdist = cv2.distanceTransform((~footprint).astype(np.uint8), cv2.DIST_L2, 5) * res
    building = bdist < (1.0 if a.id == 'luebbecke' else 0.7)
    road = v.mask('road_major', box, res, 0.6)
    yard = v.mask('yard', box, res)
    wire = v.mask('wire', box, res)
    h = h.copy()
    h[building | v.mask('tower', box, res) | (v.mask('water', box, res) & (h < 3))] = 0
    h[road & (h < 3.6)] = 0                          # vehicles
    h[(yard | sealed) & (h < 3.2) & (soft < 0.1)] = 0          # containers, parked cars, street furniture
    h[(bdist < 2.2) & (h < 4.5) & (soft < 0.12)] = 0           # canopies, bay windows, stairs
    h[v.mask('field', box, res) & (h < 1.6)] = 0
    if wire.any():                                   # wires are thin: only bodies wider than 3 m survive below them
        k = cv2.morphologyEx(h, cv2.MORPH_OPEN, disk(1.6, res))
        h[wire & (h > k + 2.5)] = 0
        h[wire & (h > 17)] = 0
    hmin = 1.0 if a.id == 'luebbecke' else 0.75

    # --- hedges -----------------------------------------------------------------------------------------------------
    low = h
    if a.id == 'luebbecke':                          # the finer photo-matched surface sees hedges between the cells of the laser grid
        n50 = np.nan_to_num(read(config.CACHE / a.id / 'ndom50.vrt', box, res)).astype(np.float32)
        low = np.where((h < 0.8) & (n50 > 1.1) & (n50 < 3.6) & ~building & ~road & (soft > 0.1), n50, h)
    blocked = (bdist < 0.9) | road | wire & (h > 5) | v.mask('water', box, res)
    find = Hedges(box, res, low, soft, blocked)
    inside = shapely.box(box[0] + 2, box[1] + 2, box[2] - 2, box[3] - 2)
    for group, kind, run, green, trusted in (('hedge', 1, 2.0, -1.0, True), ('fence', 2, 5.0, 0.11, False)):
        g = v.near(group, box)
        if len(g):
            g = shapely.get_parts(shapely.line_merge(shapely.get_parts(shapely.intersection(shapely.union_all(g), inside))))
            for line in g[shapely.get_type_id(g) == 1]:
                find.follow(shapely.get_coordinates(shapely.simplify(line, 0.25)), kind, run, green, trusted)
    near_tall = cv2.dilate((h > 6).astype(np.uint8), disk(2.5, res)) > 0
    done = np.zeros(h.shape, np.uint8)
    for o in find.found:
        cv2.polylines(done, [np.column_stack([(o[:, 0] - box[0]) / res, (box[3] - o[:, 1]) / res]).astype(np.int32)], False, 1)
    strips = (low > hmin * 0.85) & (low < 4.2) & ~wire & (cv2.dilate(done, disk(1.6, res)) == 0)
    for x0, y0, x1, y1 in straight_strips(strips, near_tall | road | building, res):
        line = np.array([[box[0] + (x0 + 0.5) * res, box[3] - (y0 + 0.5) * res], [box[0] + (x1 + 0.5) * res, box[3] - (y1 + 0.5) * res]])
        find.follow(line, 3, 6.0, 0.12)
    rows = []
    if find.found:
        o = np.concatenate(find.found)
        o = o[np.argsort(o[:, 4], kind='stable')]
        o = o[thin_out(o[:, :2], 1.2)]
        y, x = ((box[3] - o[:, 1]) / res).astype(int), ((o[:, 0] - box[0]) / res).astype(int)
        gone, height = np.zeros(h.shape, np.uint8), np.zeros(h.shape, np.float32)
        gone[y, x], height[y, x] = 1, o[:, 2]
        gone = cv2.dilate(gone, disk(1.5, res)) > 0
        h[gone & (h < 1.3 * cv2.dilate(height, disk(1.5, res)) + 0.4)] = 0
        z = np.zeros((len(o), len(COLUMNS)))
        z[:, :6] = o
        colour = cv2.GaussianBlur(rgb, (0, 0), 0.7 / res)[y, x]
        z[:, C['red']:C['blue'] + 1] = colour
        z[:, C['ndvi']], z[:, C['bdist']] = soft[y, x], bdist[y, x]
        rows.append(z)

    # --- trees ------------------------------------------------------------------------------------------------------
    seeds = v.seeds[(v.seeds[:, 0] > box[0] + 3) & (v.seeds[:, 0] < box[2] - 3) & (v.seeds[:, 1] > box[1] + 3) & (v.seeds[:, 1] < box[3] - 3)]
    seeds = seeds[thin_out(seeds, 1.5)]
    sy, sx = ((box[3] - seeds[:, 1]) / res).astype(int), ((seeds[:, 0] - box[0]) / res).astype(int)
    ok = cv2.GaussianBlur(h, (0, 0), 0.8 / res)[sy, sx] > 2
    y, x, seed, lab, pit, s = crowns(h, conifer, res, (sy[ok], sx[ok]), hmin, a.id == 'fanoe')
    n = len(y)
    if n:
        flat = lab.ravel()
        count = np.bincount(flat, minlength=n + 1).astype(np.float64)
        count[0] = 1
        mean = lambda img: np.bincount(flat, img.ravel().astype(np.float64), minlength=n + 1) / np.maximum(count, 1)
        gy, gx = np.indices(h.shape, dtype=np.float32)
        cy, cx = mean(gy)[1:], mean(gx)[1:]
        size = count[1:] * res * res
        # broadleaves stand below the middle of their crown, conifers below the tip, mapped trees where they were mapped
        t = np.where(seed, 0.0, np.where(conifer[y, x], 0.35, 0.65))
        py, px = y + (cy - y) * t, x + (cx - x) * t
        r = np.sqrt(size / np.pi)
        lit = np.where(lum > 45, 1.0, 0.0)
        bright = np.maximum(mean(lit)[1:], 1e-3)
        on_lit = lambda img: np.where(bright > 0.1, mean(img * lit)[1:] / bright, mean(img)[1:])
        z = np.column_stack([
            box[0] + (px + 0.5) * res, box[3] - (py + 0.5) * res, ndi.maximum(pit, lab, np.arange(1, n + 1)), r, np.zeros(n), seed,
            mean(np.abs(raw - cv2.GaussianBlur(raw, (0, 0), 1.0 / res)))[1:], (s[y, x] - mean(s)[1:]) / np.maximum(r, 0.5),
            on_lit(rgb[..., 0]), on_lit(rgb[..., 1]), on_lit(rgb[..., 2]), on_lit(ndvi), 1 - bright, bdist[y, x], mean(sealed)[1:], mean(woody)[1:]])
        rows.append(z[(size > 0.5) & vegetation(z, size)])

        # --- canopy between the crowns, thickets ----------------------------------------------------------------------
        local = {k: cv2.blur(img.astype(np.float32), (round(2 / res),) * 2) for k, img in (('sealed', sealed), ('woody', woody), ('dark', lum < 45), ('rough', np.abs(raw - cv2.GaussianBlur(raw, (0, 0), 1.0 / res))))}
        colour = cv2.GaussianBlur(rgb, (0, 0), 0.8 / res)

        def add(y, x, height, r, group):
            z = np.column_stack([
                box[0] + (x + 0.5) * res, box[3] - (y + 0.5) * res, height, r, np.zeros(len(y)), np.full(len(y), group), local['rough'][y, x], np.zeros(len(y)),
                colour[y, x], soft[y, x], local['dark'][y, x], bdist[y, x], local['sealed'][y, x], local['woody'][y, x]])
            rows.append(z[vegetation(z, np.pi * r * r)])

        rest = (s > max(1.0, hmin)) & (lab == 0) & ~building & ~road & (cv2.blur((h > 0.8 * hmin).astype(np.float32), (round(2 / res),) * 2) > 0.45)
        cy, cx, r = cover_rest(rest, s, conifer, res, 0.95)
        add(cy, cx, s[cy, cx], r, 2)
        if a.id == 'fanoe':
            free = cv2.dilate(((lab > 0) | rest).astype(np.uint8), disk(1.0, res)) == 0
            dark = (cv2.GaussianBlur(lum, (0, 0), 1.0 / res) < 108) & free & (bdist > 3) & ~sealed & ~v.mask('water', box, res, 1.0) & ~v.mask('road', box, res, 0.5)
            cy, cx, height = dune_scrub(raw, dark, res)
            add(cy, cx, height, np.clip(0.75 * height + 0.3, 0.7, 1.4), 3)
    d = np.concatenate(rows) if rows else np.zeros((0, len(COLUMNS)))
    d = d[(d[:, 0] >= kx * 1000) & (d[:, 0] < kx * 1000 + 1000) & (d[:, 1] >= ky * 1000) & (d[:, 1] < ky * 1000 + 1000)]
    np.save(out, d)                                  # float64: UTM coordinates need it
    gc.collect()
    return kx, ky, len(d)


def vegetation(z, size):
    """False for what stands above the ground but is no plant: parts of buildings, vehicles, lamps, tents, machines."""
    h, green, sealed, woody, bd, dark = (z[:, C[k]] for k in ('h', 'ndvi', 'sealed', 'woody', 'bdist', 'dark'))
    bad = (h < 6) & (green < 0.06) & (woody < 0.5) & (dark < 0.6)
    bad |= (h < 3.4) & (sealed > 0.6) & (green < 0.13)
    bad |= (bd < 2.0) & (green < 0.16) & (h < 9) & (woody < 0.5)          # walls, dormers, gutters
    bad |= (bd < 1.6) & (size < 3) & (h > 1.6)
    bad |= (h > 4) & (size < 0.28 * h) & (woody < 0.3)                    # lamps, masts, flagpoles: tall with hardly any crown
    bad |= (h > 6) & (green < -0.015) & (sealed > 0.5)
    bad |= (dark > 0.6) & (h < 3) & (woody < 0.3) & (green < 0.12)
    bad |= (dark > 0.4) & (h < 7.5) & (woody < 0.3) & (sealed > 0.4) & (green < 0.2)      # in the shade of narrow lanes the colour says little
    bad |= (z[:, C['rough']] < 0.05 * h) & (green < 0.07) & (woody < 0.5)  # smooth: roofs, lorries, containers
    bad |= (z[:, C['red']:C['blue'] + 1].mean(1) > 170) & (green < 0.1) & (h < 6)      # white cars, tents, roofs
    return ~bad | (z[:, C['group']] == 1)


def detect(a, only=()):
    global _V
    _V = Vectors(a)
    log(f'detect: {len(_V.groups["building"])} buildings, {len(_V.groups["hedge"])} hedge lines, {len(_V.seeds)} mapped trees')
    jobs = [(a.id, x, y) for x, y in tiles_of(a) if not only or f'{x}_{y}' in only]
    warm = np.zeros((32, 32), np.float32)         # compile once, before the workers start
    pick_tops(warm, warm, 1.0, 0.5, np.zeros(0, int), np.zeros(0, int))
    _greedy(np.zeros((2, 2)), 1.0)
    _cover(warm, warm, 1.0, 1.0)
    total = 0
    with ProcessPoolExecutor(WORKERS) as ex:
        for i, (x, y, n) in enumerate(ex.map(detect_tile, jobs)):
            total += n
            if i % 20 == 0 or i + 1 == len(jobs):
                log(f'detect {i + 1}/{len(jobs)}  {x}_{y}: {n}, total {total}')


# ------------------------------------------------------------------------------------------------------------- species

def mix(**share):
    """Shares per species name → (ids, cumulative shares)"""
    p = np.cumsum(list(share.values()))
    return np.array([SP[k] for k in share]), p / p[-1]


#: forest inventory of NRW (tree_species.tif) → what stands there
STANDS = {
    1: mix(birch=4, spruce=2, larch=1, broadleaf=2, hawthorn=1), 2: mix(oak=8, beech=1, broadleaf=1), 3: mix(beech=88, oak=4, maple=4, ash=2, larch=2),
    4: mix(maple=4, ash=3, beech=2, lime=1), 5: mix(birch=4, alder=3, willow=1, broadleaf=2), 6: mix(poplar=9, willow=1), 7: mix(scots_pine=9, birch=1),
    8: mix(larch=9, beech=1), 9: mix(spruce=95, scots_pine=3, larch=2), 10: mix(douglas_fir=9, spruce=1)}
EVERGREENS = {'luebbecke': mix(spruce=5, scots_pine=2, douglas_fir=2), 'fanoe': mix(sitka_spruce=5, lodgepole_pine=2, scots_pine=2)}
GARDEN_TALL = mix(birch=3, maple=3, lime=1, oak=2, fruit_tree=2, beech=1, broadleaf=3)
GARDEN_LOW = mix(fruit_tree=5, hawthorn=2, broadleaf=2, birch=1)
STREET = mix(lime=4, maple=3, oak=2, broadleaf=1)
FIELD = mix(oak=4, ash=2, maple=1, broadleaf=2, birch=1)
BANK = mix(alder=5, willow=4, ash=1)
WOOD = {'luebbecke': mix(oak=3, beech=2, ash=2, maple=1, birch=1, broadleaf=2), 'fanoe': mix(birch=4, oak=2, alder=2, willow=1, broadleaf=2)}
COAST = mix(willow=3, maple=2, broadleaf=3, hawthorn=2, poplar=1)
GENUS = {'tilia': 'lime', 'acer': 'maple', 'quercus': 'oak', 'fagus': 'beech', 'betula': 'birch', 'fraxinus': 'ash', 'alnus': 'alder', 'populus': 'poplar', 'salix': 'willow',
         'malus': 'fruit_tree', 'pyrus': 'fruit_tree', 'prunus': 'fruit_tree', 'picea': 'spruce', 'pinus': 'scots_pine', 'larix': 'larch', 'crataegus': 'hawthorn',
         'taxus': 'evergreen_shrub', 'aesculus': 'broadleaf', 'platanus': 'broadleaf', 'juglans': 'broadleaf', 'carpinus': 'broadleaf'}


def chance(e, n, salt, patch=0.55, size=70.0):
    """Random numbers 0 … 1 in patches: neighbours tend to get the same value, so that species stand in groups."""
    def hashed(i, j, k):
        h = (i.astype(np.int64) * 374761393 + j.astype(np.int64) * 668265263 + k * 2147483647) & 0xffffffff
        h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
        return ((h ^ (h >> 16)) & 0xffff) / 65536
    x, y = e / size, n / size
    i, j = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    # the nearest of the jittered centres of the 3 × 3 cells around: patches with irregular borders
    best, value = np.full(len(e), 1e9), np.zeros(len(e))
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            d = np.hypot(i + a + hashed(i + a, j + b, salt) - x, j + b + hashed(i + a, j + b, salt + 1) - y)
            m = d < best
            best[m], value[m] = d[m], hashed(i + a, j + b, salt + 2)[m]
    own = hashed(np.round(e * 10), np.round(n * 10), salt + 3)
    return np.where(hashed(np.round(e * 10), np.round(n * 10), salt + 4) < patch, value, own)


def draw(table, r):
    return table[0][np.searchsorted(table[1], r, side='right').clip(0, len(table[0]) - 1)]


def species(a, z, v):
    """→ species id, flags"""
    e, n, h, kind, group, ndvi, bdist, woody = (z[:, C[k]] for k in ('e', 'n', 'h', 'kind', 'group', 'ndvi', 'bdist', 'woody'))
    r, green = chance(e, n, 11), ndvi > EVERGREEN
    pts = shapely.points(e, n)
    bank = np.zeros(len(z), bool)
    bank[v.tree['water'].query(pts, predicate='dwithin', distance=9.0)[0]] = True
    out = draw(FIELD, r)
    town = bdist < 32
    out = np.where(town, np.where(h > 5, draw(GARDEN_TALL, r), draw(GARDEN_LOW, r)), out)
    dead = np.zeros(len(z), bool)
    if a.id == 'luebbecke':
        with rasterio.open(config.CACHE / a.id / 'tree_species.tif') as d:
            ts = np.array([x[0] for x in d.sample(np.column_stack([e, n]))])
        out = np.where((ts == 0) & (woody > 0.5) & ~town, draw(WOOD[a.id], r), out)
        for k, table in STANDS.items():
            out = np.where(ts == k, draw(table, r), out)
        # needles where the inventory has broadleaves and the other way round
        out = np.where(green & np.isin(ts, (0, 2, 3, 4, 5, 6)), draw(EVERGREENS[a.id], r), out)
        bare = (ndvi < 0.19) & np.isin(ts, (7, 9, 10)) & (h > 9)
        loss = pyogrio.read_dataframe(config.CACHE / a.id / 'forest_loss.gpkg', columns=['Schadstufe'])
        loss = shapely.STRtree(loss.geometry.values[pd.to_numeric(loss.Schadstufe, errors='coerce').isin([1, 2, 3]).values])
        hit = np.zeros(len(z), bool)
        hit[loss.query(pts, predicate='within')[0]] = True
        dead = bare & hit
        out = np.where(bare & ~hit, draw(STANDS[5], r), out)
        out = np.where(dead, SP['dead_snag'], out)
    else:
        out = np.where(woody > 0.5, draw(WOOD['fanoe'], r), np.where(town, draw(COAST, r), out))
        out = np.where(green, np.where(h < 6.5, np.where(r < 0.85, SP['mountain_pine'], SP['lodgepole_pine']), draw(EVERGREENS['fanoe'], r)), out)
        out = np.where(group == 3, np.where(green & (h > 1.4), SP['mountain_pine'], SP['dune_shrub']), out)
    out = np.where(bank & ~green & (h > 3), np.where(h > 24, SP['poplar'], draw(BANK, r)), out)
    low = (h < 2.6) & ~np.isin(out, (SP['mountain_pine'], SP['dune_shrub']))
    out = np.where(low, np.where(green, SP['evergreen_shrub'], np.where(a.id == 'fanoe', SP['dune_shrub'], SP['hawthorn'])), out)
    # mapped single trees
    seed = np.nonzero((kind == 0) & (group == 1))[0]
    out[seed] = np.where(green[seed], out[seed], draw(STREET, chance(e[seed], n[seed], 23, 0.85, 120)))
    if len(v.osm_trees):
        d, i = cKDTree(v.osm_trees).query(z[seed][:, :2], distance_upper_bound=3.0)
        for s, k in zip(seed[np.isfinite(d)], i[np.isfinite(d)]):
            name = v.osm_tree_names[k].split(' ')[0].lower()
            if name in GENUS:
                out[s] = SP[GENUS[name]]
    # hedges: one kind of plant per run
    hedge = kind > 0
    if hedge.any():
        run = np.round(group[hedge]).astype(np.int64) * 16 + np.floor(e[hedge] / 1000).astype(np.int64) % 16 + 100000000 * (np.floor(n[hedge] / 1000).astype(np.int64) % 100)
        _, inv = np.unique(run, return_inverse=True)
        tone = np.bincount(inv, ndvi[hedge]) / np.bincount(inv)
        out[hedge] = np.where(tone[inv] > 0.25, SP['evergreen_shrub'], SP['hedge'])
    flags = np.full(len(z), FL['measured']) | np.where(hedge, FL['hedgerow'], 0) | np.where(town, FL['urban'], 0) | np.where(dead, FL['dead'], 0)
    leafy = np.isin(out, (SP['beech'], SP['oak'])) & (h < 9) & (r < 0.5) | (out == SP['hedge']) & (chance(e, n, 31, 1.0, 40) < 0.4)
    return out.astype(np.uint8), (flags | np.where(leafy, FL['marcescent'], 0)).astype(np.uint8)


# --------------------------------------------------------------------------------------------------------------- write

def place(z, v):
    """No trunk inside a house, on a carriageway or in the water: small moves for trees beside a road, otherwise away with it."""
    pts = shapely.points(z[:, 0], z[:, 1])
    keep = np.ones(len(z), bool)
    for group, grow in (('building', 0.25), ('water', 0.0)):
        i = v.tree[group].query(pts, predicate='dwithin', distance=grow)[0] if grow else v.tree[group].query(pts, predicate='within')[0]
        keep[i] = False
    i, k = v.tree['road'].query(pts, predicate='within')
    i, first = np.unique(i, return_index=True)
    k = k[first]
    if len(i):
        edge = shapely.boundary(v.groups['road'][k])
        near = shapely.get_coordinates(shapely.line_interpolate_point(edge, shapely.line_locate_point(edge, pts[i])))
        d = near - z[i, :2]
        way = np.hypot(*d.T)
        ok = way < 1.6
        z[i[ok], :2] = near[ok] + d[ok] / np.maximum(way[ok], 0.05)[:, None] * 0.5
        keep[i[~ok]] = False
    return z[keep]


#: open ground without woody plants: dark spots there are wet mud, algae and sedge
OPEN = ('salt_marsh', 'mud_flat', 'beach_wet', 'beach_dry', 'sea', 'lake', 'stream', 'reed', 'bog')


def off_the_marsh(a, z):
    """Drops scrub that the photo's dark spots suggest where the land cover (steps/landcover_fanoe.py) knows open wet ground, and masts of boats."""
    import io

    from PIL import Image
    from pmtiles.reader import MmapSource, Reader
    from scipy.ndimage import uniform_filter

    from lp.geo import lonlat_tile
    path = a.out / 'class.pmtiles'
    if not path.exists():
        log('no land cover yet: scrub on the salt marsh stays')
        return z
    classes = json.loads((config.SHARED / 'classes.json').read_text())['classes']
    wet = np.array([int(k) for k, c in classes.items() if c['name'] in OPEN])
    tide = np.array([int(k) for k, c in classes.items() if c['name'] in ('sea', 'mud_flat', 'beach_wet')])
    scrub = (z[:, C['group']] == 3) & (z[:, C['kind']] == 0)
    lon, lat = Frame(a).utm_to_lonlat(z[:, 0], z[:, 1])
    tx, ty = lonlat_tile(lon, lat, 17)
    keep = np.ones(len(z), bool)
    with open(path, 'rb') as f:
        archive = Reader(MmapSource(f))
        key = np.floor(ty).astype(np.int64) * 2**20 + np.floor(tx).astype(np.int64)
        for k in np.unique(key):
            m = key == k
            data = archive.get(17, int(k % 2**20), int(k // 2**20))
            if data is None:
                continue
            cls = np.asarray(Image.open(io.BytesIO(data)).convert('RGBA'))[..., 0]
            # on the spot, or open wet ground all around it: what stands there is sea purslane or a shadow
            around = uniform_filter(np.isin(cls, wet).astype(np.float32), 61)  # 20 m
            row, col = (ty[m] % 1 * 512).astype(int), (tx[m] % 1 * 512).astype(int)
            here = cls[row, col]
            # a tall thing with the tide all around it is a mast in the harbour, not a tree; the land cover may take the boat for scrub
            basin = uniform_filter(np.isin(cls, tide).astype(np.float32), 61)[row, col] >= 0.6
            keep[m] = ~(np.isin(here, tide) | basin) & ~(scrub[m] & (np.isin(here, wet) | (around[row, col] >= 0.4)))
    log(f'dropped on open wet ground: {(~keep & scrub).sum()} of {scrub.sum()} scrub, {(~keep & ~scrub).sum()} taller things in the tide')
    return z[keep]


#: Planted by hand where the survey takes something else for a tree or the ground has changed below them (terrain.py, `LEVELS`).
#: area → [corner (x, z in the area frame), axis along the front, box to clear (m along the front, m out from it: u0, v0, u1, v1),
#: [m along, m out, height of the foot above the sea, height, radius of the crown, species, tint], …]
BY_HAND = {'fanoe': [
    # the forecourt of the house at the quay of Nordby (landmarks/danibo.js): limes on the walk, shrubs in the bed and in three tubs
    ((108.05, -5407.25), (0.12358735, -0.9923337), (-12.6, 0, 13, 7), [
        *((u, 6.15, 3.5, h, 0.85, 'lime', t) for u, h, t in ((-12.2, 3.6, 120), (-8.1, 3.9, 128), (-4.1, 3.7, 112), (-0.2, 4.0, 133), (3.9, 3.8, 121))),
        *((u, v, 4.35, h, r, 'evergreen_shrub', t) for u, v, h, r, t in (
            (9.0, 1.3, 1.3, 0.75, 118), (9.9, 2.5, 1.5, 0.8, 131), (10.4, 1.1, 1.1, 0.8, 124), (11.1, 3.7, 1.3, 0.75, 112), (11.5, 2.3, 1.2, 0.7, 127))),
        *((u, v, 3.95, 1.0, 0.42, 'evergreen_shrub', t) for u, v, t in ((-4.6, 4.6, 140), (1.6, 4.6, 126), (7.3, 2.3, 146))),
    ]),
    # the quay north of the ferry (landmarks/ferryquay.js): what the survey took for trees are lamps, flagpoles and the sheds' masts
    ((0, 0), (1, 0), (178, -5634, 241, -5576), []),
    # Esbjerg ferry berth and approach: the inventory picked up objects in the water, including the vessel itself.
    ((2195.66, -6764.97), (0.833147, -0.553052), (-76, -11, 27, 22), []),
    # car park behind it: low hedges between the rows of cars and the street
    ((0, 0), (1, 0), (157, -5735, 181, -5625), [
        (x0 + (x1 - x0) * k / 9, z0 + (z1 - z0) * k / 9, 3.0, 1.05 + 0.12 * (k % 3), 0.62, 'hedge', 118 + 5 * (k % 4))
        for x0, z0, x1, z1 in ((179.2, -5733.5, 177.6, -5722.5), (176.1, -5716.5, 174.3, -5705.5), (173, -5700, 171.2, -5689), (169.7, -5683, 168, -5672.5),
                               (166.5, -5666.5, 164.8, -5655), (163.3, -5649.8, 161.8, -5638.5), (160.1, -5633, 159, -5626.5))
        for k in range(10)]),
]}


def off_the_rotor(z, v):
    """Drops the tall thin trees around a wind turbine: they are echoes of its blades."""
    if not len(v.turbines):
        return z
    d = np.sqrt(((z[:, None, :2] - v.turbines[None]) ** 2).sum(2)).min(1)
    blades = (d < 40) & (z[:, C['h']] > 9)
    log(f'dropped at wind turbines: {blades.sum()}')
    return z[~blades]


def by_hand(a, x, z):
    """→ which of the plants at (x, z) stay; columns x, y, z, height, radius, species, tint of the ones that are added"""
    keep, new = np.ones(len(x), bool), []
    for (x0, z0), (ax, az), (u0, v0, u1, v1), plants in BY_HAND.get(a.id, ()):
        u, v = (x - x0) * ax + (z - z0) * az, -(x - x0) * az + (z - z0) * ax
        keep &= ~((u > u0) & (u < u1) & (v > v0) & (v < v1))
        for u, v, foot, h, r, kind, tint in plants:
            px, pz = x0 + u * ax - v * az, z0 + u * az + v * ax
            new.append((px, foot - (px * px + pz * pz) / (2 * 6371000), pz, h, r, SP[kind], tint))   # the area frame is flat, the sea is not
    return keep, np.array(new, float).reshape(-1, 7).T


def write(a, only=()):
    v = Vectors(a)
    frame = Frame(a)
    z = [np.load(p) for p in sorted((a.cache('trees') / 'found').glob('*.npy'))]
    z = np.concatenate([x for x in z if len(x)])
    lon, lat = frame.utm_to_lonlat(z[:, 0], z[:, 1])
    w, s, e, n = a.bbox_lonlat()
    z = place(z[(lon > w) & (lon < e) & (lat > s) & (lat < n)], v)
    if a.id == 'fanoe':
        z = off_the_rotor(off_the_marsh(a, z), v)
    log(f'write: {len(z)} plants')
    kind, h, r = z[:, C['kind']], z[:, C['h']], z[:, C['r']]
    rng = np.random.default_rng(5)
    h = np.where((kind > 0) & (h < 0.7), 1.5 + 0.3 * chance(z[:, 0], z[:, 1], 41, 1.0, 25), h) + rng.normal(0, 0.05, len(z))
    ids, flags = species(a, z, v)
    # crowns that the survey cut too small or too large for their height
    r = np.where(kind > 0, r, np.clip(r, np.maximum(0.5, 0.055 * h), np.maximum(1.0, 0.42 * h + 0.6)))
    # colour in the photo against the same kind of plant
    lum = z[:, C['red']:C['blue'] + 1].mean(1) + 8
    tint = np.zeros(len(z))
    for k in np.unique(ids):
        m = ids == k
        tint[m] = np.log2(lum[m] / np.median(lum[m]))
    tint = np.clip(128 + 70 * tint * (1 - 0.7 * z[:, C['dark']]) + rng.normal(0, 9, len(z)), 40, 216)
    with rasterio.open(config.CACHE / a.id / 'dem_1m.tif') as d:
        dem, t = d.read(1), d.transform
    ground = ndi.map_coordinates(np.where(dem < -50, 0, dem), [(z[:, 1] - t.f) / t.e - 0.5, (z[:, 0] - t.c) / t.a - 0.5], order=1, mode='nearest')
    del dem
    x, y, zz = frame.from_utm(z[:, 0], z[:, 1], ground)
    keep, new = by_hand(a, x, zz)
    x, y, zz, h, r, ids, tint = (np.concatenate([old[keep], add]) for old, add in zip((x, y, zz, h, r, ids, tint), new))
    ids, flags = ids.astype(np.uint8), np.concatenate([flags[keep], np.full(new.shape[1], FL['urban'], flags.dtype)])
    cx, cz = (np.asarray(q).astype(int) for q in chunk_of(x, zz, a.chunk))
    out = a.out / 'trees'
    out.mkdir(exist_ok=True)
    # chunks that touch one of the tiles, also those that have no plants any more
    wanted = set(zip(cx.tolist(), cz.tolist()))
    if only:
        step = np.linspace(0, 1000, 21)
        corner = np.array([[int(v) * 1000 for v in t.split('_')] for t in only])
        e, n = (corner[:, k, None, None] + np.meshgrid(step, step)[k] for k in (0, 1))
        px, _, pz = frame.from_utm(e.ravel(), n.ravel(), np.zeros(e.size))
        wanted = set(zip(*(np.asarray(q).astype(int).tolist() for q in chunk_of(px, pz, a.chunk))))
    for old in out.glob('*.bin.gz'):
        if not only or tuple(int(v) for v in old.name.split('.')[0].split('_')) in wanted:
            old.unlink()
    order = np.lexsort((cx, cz))
    keys = cz[order] * 4096 + cx[order]
    for i in np.split(order, np.nonzero(np.diff(keys))[0] + 1):
        if (int(cx[i[0]]), int(cz[i[0]])) not in wanted:
            continue
        lx, lz = x[i] - cx[i] * a.chunk, zz[i] - cz[i] * a.chunk
        cell = (lz // (a.chunk / 8)).clip(0, 7).astype(int) * 8 + (lx // (a.chunk / 8)).clip(0, 7).astype(int)
        # large plants first: a client that draws only a part of a cell keeps the ones that count
        k = np.lexsort((-h[i], cell))
        i, cell = i[k], cell[k]
        write_bundle(out / f'{cx[i[0]]}_{cz[i[0]]}.bin.gz', {'version': 1, 'count': len(i), 'cells': 8}, {
            'cellStart': np.searchsorted(cell, np.arange(65)).astype(np.uint32),
            'tx': np.round(lx[k] * 64).clip(0, 65535).astype(np.uint16), 'tz': np.round(lz[k] * 64).clip(0, 65535).astype(np.uint16),
            'ty': np.round(y[i] * 32).astype(np.int16), 'tHeight': np.round(h[i] * 5).clip(1, 255).astype(np.uint8),
            'tRadius': np.round(r[i] * 10).clip(1, 255).astype(np.uint8), 'tSpecies': ids[i], 'tFlags': flags[i], 'tTint': tint[i].astype(np.uint8)})
    files = sorted(out.glob('*.bin.gz'))
    size, ids = sum(p.stat().st_size for p in files), np.concatenate([read_bundle(p)[1]['tSpecies'] for p in files])
    index(a, len(ids))
    names = {x['id']: x['name'] for x in json.loads((config.SHARED / 'species.json').read_text())['species']}
    count = {names[k]: int(c) for k, c in zip(*np.unique(ids, return_counts=True))}
    sources = [{'name': 'DGM1 / DOM1, tree species, vitality loss, iDOP', 'licence': 'dl-de/zero-2.0, dl-de/by-2.0', 'attribution': '© Geobasis NRW; Land NRW (Wald und Holz NRW)', 'date': '2022–2025'}] \
        if a.id == 'luebbecke' else [{'name': 'Danmarks Højdemodel, GeoDanmark, spring orthophoto', 'licence': 'CC BY 4.0', 'attribution': 'Klimadatastyrelsen', 'date': '2025'}]
    sources.append({'name': 'OpenStreetMap (single trees, hedges)', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'})
    (a.out / 'trees.meta.json').write_text(json.dumps({'product': 'trees', 'created': date.today().isoformat(), 'sources': sources,
                                                      'stats': {'plants': len(ids), 'bytes': size, 'species': count}}, ensure_ascii=False, indent=1) + '\n')
    log(f'write: {size / 1e6:.1f} MB', count)


def index(a, count):
    """The list of the chunks that exist; the client asks for no others."""
    out = a.out / 'trees'
    (out / 'index.json').write_text(json.dumps({'chunks': sorted(p.name[:-7] for p in out.glob('*.bin.gz')), 'count': int(count)}))


def check(a):
    n = bad = 0
    listed = json.loads((a.out / 'trees/index.json').read_text())
    for p in sorted((a.out / 'trees').glob('*.bin.gz')):
        meta, s = read_bundle(p)
        c = meta['count']
        ok = all(len(s[k]) == c for k in ('tx', 'tz', 'ty', 'tHeight', 'tRadius', 'tSpecies', 'tFlags', 'tTint')) and len(s['cellStart']) == 65 and s['cellStart'][-1] == c
        cell = np.repeat(np.arange(64), np.diff(s['cellStart'].astype(int)))
        ok &= bool(((s["tx"] // 8192 != cell % 8) | (s["tz"] // 8192 != cell // 8)).sum() <= max(3, 0.001 * c)) and s['tSpecies'].max() <= 22
        bad += not ok
        n += c
    log(f'check: {n} plants, {bad} broken files')
    if bad or not n or listed['count'] != n or listed['chunks'] != sorted(p.name[:-7] for p in (a.out / 'trees').glob('*.bin.gz')):
        raise SystemExit(1)


STAGES = {'images': images, 'detect': detect, 'write': write, 'check': check}

if __name__ == '__main__':
    if len(sys.argv) < 2 or sys.argv[1] not in ('luebbecke', 'fanoe'):
        raise SystemExit(__doc__)
    A = config.area(sys.argv[1])
    if len(sys.argv) > 3 and sys.argv[2] in ('detect', 'write') and '_' in sys.argv[3]:
        STAGES[sys.argv[2]](A, sys.argv[3:])
    else:
        for stage in sys.argv[2:] or list(STAGES):
            STAGES[stage](A)
