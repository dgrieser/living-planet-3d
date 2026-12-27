"""Buildings of Fanø and the Esbjerg side of the hero box: LoD2 solids reconstructed from footprints and LiDAR.

    python steps/buildings_fanoe.py [fanoe] [collect] [fit] [colour] [bake] [check]      (no part = all, in order)
    python steps/buildings_fanoe.py fanoe view LAT LON HALF_M OUT.png                    (plan: surface model, model, photo, misfit)

collect  GeoDanmark footprints (roof outlines) + building register BBR + OSM names and bunkers; touching footprints whose
         roofs run on without a step form one cluster and are reconstructed together
fit      lp.roofs on the pixels of the 0.4 m surface model (2 m far inside Esbjerg), lp.solids → closed solids
reed     fit, for the thatched houses and the missing ones only (then colour, bake)
colour   roof colours from the orthophoto tiles of steps/ortho.py, cleared of shade by the known roof slopes
bake     styles, materials, wall colours; public/earth/fanoe/buildings/*.bin.gz
"""
from __future__ import annotations

import math
import pickle
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import shapely
from shapely.affinity import translate
from shapely.geometry import LineString, Polygon, box
from shapely.ops import linemerge, polygonize

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import roofs, solids  # noqa: E402
from lp.config import area as get_area  # noqa: E402
from lp.geo import Frame, chunk_of  # noqa: E402

AREA = get_area('fanoe')
FRAME = Frame(AREA)
RAW = AREA.cache()
TMP = AREA.cache('buildings')
WORKERS = 4
FANOE, ESBJERG = '0563', '0561'
MIN_AREA = {FANOE: 3.5, ESBJERG: 18.0}
#: the old villages (W, S, E, N)
VILLAGES = {'Nordby': (8.3935, 55.4375, 8.4080, 55.4500), 'Sønderho': (8.4580, 55.3450, 8.4790, 55.3550), 'Rindby': (8.3850, 55.4165, 8.4060, 55.4300)}
#: names that OSM holds only as points, or not on the building
NAMES = {}


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


def save(name, obj):
    with open(TMP / name, 'wb') as f:
        pickle.dump(obj, f, 4)


def load(name):
    with open(TMP / name, 'rb') as f:
        return pickle.load(f)


# ── collect ──────────────────────────────────────────────────────────────────────────────────────────────────────────
def register():
    """BBR buildings that stand, by lower-case id."""
    import pandas as pd
    cols = {'id_lokalId': 'bbr', 'status': 'status', 'byg021BygningensAnvendelse': 'use', 'byg026Opførelsesår': 'year',
            'byg032YdervæggensMateriale': 'wall', 'byg033Tagdækningsmateriale': 'roof', 'byg054AntalEtager': 'floors',
            'byg056Varmeinstallation': 'heat', 'byg070Fredning': 'listed', 'byg404Koordinat': 'pt'}
    r = pd.concat([pd.read_csv(RAW / f'bbr/BBR_V4_Bygning_{m}.csv', dtype=str, usecols=list(cols)) for m in (FANOE, ESBJERG)])
    r = r.rename(columns=cols)
    r['bbr'] = r.bbr.str.lower()
    r = r[r.status == '6'].drop_duplicates('bbr').set_index('bbr').drop(columns='status')
    for c in ('use', 'year', 'wall', 'roof', 'floors', 'heat', 'listed'):
        r[c] = pd.to_numeric(r[c], errors='coerce').fillna(-1).astype(int)
    r.loc[r.year <= 1000, 'year'] = 0
    return r


def in_box(g):
    w, s, e, n = AREA.bbox_lonlat()
    c = g.geometry.centroid
    lon, lat = FRAME.utm_to_lonlat(c.x.values, c.y.values)
    return g[(lon >= w) & (lon <= e) & (lat >= s) & (lat <= n)].copy()


def clean(p):
    p = shapely.force_2d(p)
    p = p if p.is_valid else shapely.make_valid(p)
    p = max(solids.polygons(p), key=lambda g: g.area)
    return Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area > 1.5])


def sample(d, x, y):
    return np.array([v[0] for v in d.sample(zip(x, y))], float)


def collect():
    import geopandas as gpd
    import pandas as pd
    import rasterio
    b = gpd.read_file(RAW / 'geodanmark.gpkg', layer='Bygning', columns=['bygningstype', 'overlapbygning', 'bbruuid', 'kommune'])
    b = in_box(b[b.kommune.isin([FANOE, ESBJERG])]).reset_index(drop=True)
    b['edge'] = [float(np.median(shapely.get_coordinates(p, include_z=True)[:, 2])) for p in b.geometry]
    b['geometry'] = [clean(p) for p in b.geometry]
    b['source'], b['name'], b['osm'] = 'geodanmark', None, None
    r = register()
    b['bbr'] = b.bbruuid.str.lower()
    b.loc[~b.bbr.isin(r.index), 'bbr'] = None
    # register entries without a footprint of their own: by their point
    left = r[~r.index.isin(b.bbr) & r.pt.notna()]
    pts = gpd.GeoDataFrame({'bbr': left.index}, geometry=gpd.GeoSeries.from_wkt(left.pt.values), crs=b.crs)
    j = gpd.sjoin(pts, b[b.bbr.isna()][['geometry']], predicate='within').drop_duplicates('index_right')
    b.loc[j.index_right, 'bbr'] = j.bbr.values
    log(f'collect: {len(b)} footprints, {b.bbr.notna().sum()} with a register entry ({len(j)} by position)')
    # OSM: names, bunkers and buildings that the base map does not have
    o = gpd.read_file(RAW / 'osm.gpkg', layer='areas')
    o = in_box(o[o.building.notna() & ~o.building.isin(['proposed', 'construction', 'ruins'])]).reset_index(drop=True)
    o['geometry'] = [clean(p) for p in o.geometry]
    tree = shapely.STRtree(b.geometry.values)
    qi, ti = tree.query(o.geometry.values, predicate='intersects')
    ov = shapely.area(shapely.intersection(o.geometry.values[qi], b.geometry.values[ti]))
    share = np.bincount(qi, ov, len(o)) / o.geometry.area.values
    order = np.argsort(ov)
    main = dict(zip(ti[order], qi[order]))                   # footprint → OSM building with the largest overlap
    for i, k in main.items():
        if o.building[k] != 'yes' and ov[(qi == k) & (ti == i)][0] > 0.4 * b.geometry[i].area:
            b.at[i, 'osm'] = o.building[k]
    for k in np.where(o.name.notna())[0]:
        m = qi == k
        if m.any():
            b.at[ti[m][np.argmax(ov[m])], 'name'] = o.name[k]
    with rasterio.open(RAW / 'dsm_04.vrt') as s, rasterio.open(RAW / 'dtm_04.vrt') as t:
        p = o.geometry.representative_point()
        h = sample(s, p.x, p.y) - sample(t, p.x, p.y)
    bunker = (o.building == 'bunker').values
    new = o[(share < 0.15) & (h > np.where(bunker, 0.9, 1.8)) & (o.geometry.area > np.where(bunker, 6, 10))]
    add = gpd.GeoDataFrame({'geometry': new.geometry, 'osm': new.building, 'name': new.name, 'source': 'osm', 'edge': np.nan,
                            'bygningstype': 'Bygning', 'overlapbygning': 0,
                            'kommune': np.where(new.geometry.centroid.x < 463600, FANOE, ESBJERG)}, crs=b.crs)
    log(f'collect: {len(add)} buildings only in OSM ({int(bunker[new.index].sum())} bunkers), {b.name.notna().sum()} names')
    b = pd.concat([b, add], ignore_index=True)
    b = b[(b.geometry.area >= b.kommune.map(MIN_AREA)) & (b.overlapbygning != 1)].reset_index(drop=True)
    b = b.join(r.drop(columns='pt'), on='bbr')
    for c in ('use', 'year', 'wall', 'roof', 'floors', 'heat', 'listed'):
        b[c] = b[c].fillna(-1 if c != 'year' else 0).astype(int)
    c = b.geometry.centroid
    lon, lat = FRAME.utm_to_lonlat(c.x.values, c.y.values)
    b['village'] = ''
    for v, (w, s, e, n) in VILLAGES.items():
        b.loc[(lon >= w) & (lon <= e) & (lat >= s) & (lat <= n), 'village'] = v
    b['bakke'] = [v is not None and v == 'windmill' for v in b.osm]
    b = b.drop(columns=['bbruuid', 'overlapbygning', 'bakke'])
    b['cluster'], pairs = clusters(b)
    save('collect.pkl', (b, pairs))
    log(f'collect: {len(b)} buildings in {b.cluster.nunique()} clusters, largest {b.cluster.value_counts().iloc[0]}')


def clusters(b):
    """Touching footprints whose roofs continue without a step → cluster numbers, touching pairs."""
    import rasterio
    P = b.geometry.values
    tree = shapely.STRtree(P)
    i, j = tree.query(P, predicate='dwithin', distance=0.12)
    m = i < j
    i, j = i[m], j[m]
    edge = shapely.intersection(shapely.boundary(P[i]), shapely.buffer(P[j], 0.15))
    ln = shapely.length(edge)
    m = ln > 0.6
    i, j, edge, ln = i[m], j[m], edge[m], ln[m]
    pairs = list(zip(i.tolist(), j.tolist()))
    smooth = np.full(len(i), 9.0)
    with rasterio.open(RAW / 'dsm_04.vrt') as s:
        for k in np.where(ln > 1.6)[0]:
            g = edge[k]
            q = shapely.get_coordinates(shapely.line_interpolate_point(g, np.arange(0.5, max(ln[k] - 0.4, 0.6), 0.5)))
            u = shapely.get_coordinates(shapely.line_interpolate_point(g, np.minimum(np.arange(0.5, max(ln[k] - 0.4, 0.6), 0.5) + 0.05, ln[k])))
            d = u - q
            d /= np.maximum(np.hypot(*d.T), 1e-9)[:, None]
            n = np.stack([-d[:, 1], d[:, 0]], 1) * 0.65
            a, c = q + n, q - n
            z0, z1 = sample(s, *a.T), sample(s, *c.T)
            # a step shows as a jump; a slope across the border shows on both sides alike
            z2, z3 = sample(s, *(q + 2 * n).T), sample(s, *(q - 2 * n).T)
            jump = np.abs((z0 - z1) - 0.5 * ((z2 - z0) + (z1 - z3)))
            smooth[k] = max(np.median(jump), 0.6 * np.percentile(jump, 80)) if z0.min() > -100 else 9.0
    root = np.arange(len(P))
    size, area = np.ones(len(P), int), shapely.area(P).copy()

    def find(a):
        while root[a] != a:
            root[a] = root[root[a]]
            a = root[a]
        return a
    for k in np.argsort(-ln):
        if smooth[k] > 0.28:
            continue
        a, c = find(i[k]), find(j[k])
        if a != c and size[a] + size[c] <= 10 and area[a] + area[c] <= 2600:
            root[c] = a
            size[a] += size[c]
            area[a] += area[c]
    return np.array([find(a) for a in range(len(P))]), pairs


# ── fit ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
def looks(r):
    """Overhang at the eaves and gables and the roof thickness (m), from the register."""
    old = 0 < r.year < 1940
    if r.kommune == ESBJERG or r.osm in ('bunker', 'windmill', 'storage_tank'):
        return 0.0, 0.0, 0.0
    if r.roof == 7:
        return 0.42, 0.10 if old or r.village else 0.22, 0.30
    if r.use in (414, 415):
        return 0.18, 0.0, 0.12
    if r.use in (510, 540, 585):
        return 0.40, 0.32, 0.16
    if 110 <= r.use < 200 or 500 <= r.use < 530 or r.use in (331, 332, 412):
        return (0.24, 0.06, 0.12) if old else (0.42, 0.26, 0.17)
    if r.geometry.area < 60:
        return 0.14, 0.12, 0.10
    if r.geometry.area < 400:
        return 0.24, 0.12, 0.14
    return 0.0, 0.0, 0.0


class Rasters:
    """The surface and terrain models: 0.4 m tiles, elsewhere 2 m."""

    def __init__(self):
        import rasterio
        self.fine = rasterio.open(RAW / 'dsm_04.vrt'), rasterio.open(RAW / 'dtm_04.vrt')
        self.coarse = rasterio.open(RAW / 'dsm_2m.tif'), rasterio.open(RAW / 'dtm_2m.tif')

    def read(self, d, bounds):
        t, px = d.transform, d.transform.a
        x0, y0, x1, y1 = bounds
        c0, c1 = int((x0 - t.c) / px) - 2, int((x1 - t.c) / px) + 3
        r0, r1 = int((t.f - y1) / px) - 2, int((t.f - y0) / px) + 3
        z = d.read(1, window=((r0, r1), (c0, c1)), boundless=True, fill_value=-9999).astype(float)
        X, Y = np.meshgrid(t.c + (np.arange(c0, c1) + 0.5) * px, t.f - (np.arange(r0, r1) + 0.5) * px)
        return X, Y, z

    def get(self, bounds):
        """→ px, X, Y, surface, terrain"""
        for px, (s, t) in ((0.4, self.fine), (2.0, self.coarse)):
            X, Y, z = self.read(s, bounds)
            if (z > -100).all():
                return px, X, Y, z, self.read(t, bounds)[2]
        z = np.where(z > -100, z, 0)
        return px, X, Y, z, z


def partition(R, members):
    """Splits the regularised cluster outline R along the borders of its members."""
    if len(members) == 1:
        return [R]
    lines = [R.boundary]
    for i, a in enumerate(members):
        for c in members[i + 1:]:
            e = a.boundary.intersection(c.buffer(0.15))
            if e.is_empty or e.length < 0.3:
                continue
            e = linemerge(e) if e.geom_type == 'MultiLineString' else e
            for g in getattr(e, 'geoms', [e]):
                if g.geom_type != 'LineString' or g.length < 0.35:
                    continue
                p = np.asarray(shapely.simplify(g, 0.22).coords)
                for k in (0, -1):
                    q = p[1] if k == 0 else p[-2]
                    d = p[k] - q
                    p[k] = p[k] + d / max(np.hypot(*d), 1e-9) * 0.6
                lines.append(LineString(p))
    out = [[] for _ in members]
    for f in polygonize(shapely.unary_union(lines, grid_size=0.01)):
        if not R.covers(f.representative_point()):
            continue
        k = int(np.argmax([f.intersection(m).area for m in members]))
        out[k].append(f)
    res = []
    for fs, m in zip(out, members):
        g = solids.polygons(shapely.union_all(fs)) if fs else []
        if not g:
            return None
        g = max(g, key=lambda q: q.area)
        if abs(g.area - m.area) > 0.12 * m.area + 1.0:
            return None
        res.append(shapely.orient_polygons(shapely.simplify(g, 0.02)))
    return res


def synthetic(R, eave, pitch):
    """A plausible roof where the surface model shows none: a gable along the longer side, or flat."""
    th = roofs.directions(R)[0]
    a, b, c, d = roofs._bounds_in(R, th)
    if pitch < 3 or min(b - a, d - c) < 2:
        return [roofs.Part(th, (a, b, c, d), roofs.FLAT, 0, np.array([[eave + 0.1, 0.0, 0.0]]), R)]
    ax = 0 if b - a >= d - c else 1
    lo, hi = (c, d) if ax == 0 else (a, b)
    s, mid = math.tan(math.radians(pitch)), (lo + hi) / 2
    zr = eave + s * (hi - lo) / 2
    P = np.zeros((2, 3))
    P[:, 0], P[:, 2 - ax] = (zr - s * mid, zr + s * mid), (s, -s)
    return [roofs.Part(th, (a, b, c, d), roofs.GABLE, ax, roofs.to_xy(P, th), R)]


def chimneys(parts, R, X, Y, z, px):
    """Small, compact, high spots on pitched roofs: [x, y, top]."""
    from scipy import ndimage
    if px > 0.5:
        return []
    ins = shapely.contains_xy(R.buffer(-0.3), X, Y)
    if ins.sum() < 40:
        return []
    F = np.full(z.shape, np.nan)
    F[ins] = solids.roof_z(parts, X[ins], Y[ins])
    r = np.where(ins, z - F, 0.0)
    lab, n = ndimage.label(r > 0.33, np.ones((3, 3)))
    out = []
    for k in range(1, n + 1):
        m = lab == k
        c = int(m.sum())
        if c > 12 or r[m].max() < 0.45:
            continue
        ring = ndimage.binary_dilation(m, np.ones((3, 3)), 2) & ~ndimage.binary_dilation(m, np.ones((3, 3))) & ins
        if ring.sum() < 6 or np.mean(np.abs(r[ring]) < 0.25) < 0.75:
            continue
        w = r[m]
        x, y = float((X[m] * w).sum() / w.sum()), float((Y[m] * w).sum() / w.sum())
        d = min((abs(np.dot(np.array([x, y]) - q[0], [-q[1][1], q[1][0]])) for q in
                 (p.ridge_line() for p in parts if p.kind == roofs.GABLE and not p.dormer)), default=9.0)
        if d < 1.6 or r[m].max() > 0.9:
            out.append((x, y, float(z[m].max()), d))
    return sorted(out, key=lambda c: c[3])[:4]


def calm(R, x, y, z, px, parts, st):
    """The simple bodies of a thatched house where they explain the laser points, else the roof as it was found."""
    try:
        found = roofs.thatched(R, x, y, z, px)
        if not found or found[2] < 0.78 or shapely.union_all([q.domain for q in found[0]], grid_size=0.01).area < 0.97 * R.area:
            return parts, [], st
    except shapely.errors.GEOSException:                      # a hair's breadth between two bodies
        return parts, [], st
    return found[0], found[1], {**st, 'inlier': found[2]}


def fit_cluster(job):
    """All buildings of one cluster → list of dicts (local solids, statistics)."""
    rows, near = job
    rs = RASTERS
    U = shapely.union_all([r.geometry.buffer(0.08, join_style='mitre') for r in rows]).buffer(-0.08, join_style='mitre')
    U = max(solids.polygons(U), key=lambda g: g.area)
    U = Polygon(U.exterior, [r for r in U.interiors if Polygon(r).area > 1.5])
    o = U.centroid
    o = np.round([o.x, o.y], 2)
    loc = lambda g: translate(g, -o[0], -o[1])
    P = loc(U)
    ths = roofs.directions(P)
    R = roofs.regularise(P, ths[0])
    split = partition(R, [loc(r.geometry) for r in rows])
    if split is None:                                        # the cluster cannot be divided cleanly: one by one
        return [q for i, r in enumerate(rows) for q in fit_cluster(([r], [n for n in near + rows if n is not r]))]
    px, X, Y, z, g = rs.get((U.bounds[0] - 1, U.bounds[1] - 1, U.bounds[2] + 1, U.bounds[3] + 1))
    X, Y = X - o[0], Y - o[1]
    for b in ((0.38, 0.2, 0.0) if px < 1 else (0.8, 0.0)):
        m = shapely.contains_xy(R.buffer(-b), X, Y)
        if m.sum() >= 8:
            break
    ground = g[shapely.contains_xy(R.buffer(0.4 if px < 1 else 1.5), X, Y)]
    if not len(ground):
        ground = g.ravel()
    lead = max(rows, key=lambda r: r.geometry.area)
    edge = np.nanmedian([r.edge for r in rows]) if any(np.isfinite(r.edge) for r in rows) else np.nan
    h = np.median(z[m] - g[m]) if m.any() else 0.0
    st = {'n': 0, 'rmse': np.nan, 'mad': np.nan, 'inlier': 0.0, 'rmse90': np.nan}
    how, parts, stack, bumps = 'lidar', None, [], []
    base = float(np.median(ground))
    if m.sum() >= 3 and h > 0.75:
        parts, st = roofs.reconstruct(R, X[m], Y[m], z[m], px)
        if lead.roof == 7:
            parts, bumps, st = calm(R, X[m], Y[m], z[m], px, parts, st)
        top = max(p.top for p in parts) - base
        # small sheds under trees: the laser saw the tree, not the roof
        if R.area < 45 and np.isfinite(edge) and (st['inlier'] < 0.6 or top > 6) and 1.2 < edge - base < 6 and lead.osm != 'bunker':
            parts, how = None, 'edge'
        elif not np.isfinite(edge) and st['inlier'] < 0.35 and lead.osm != 'bunker':
            return []
        else:
            stack = chimneys(parts, R, X, Y, z, px)
    if parts is None:
        e = edge - base if np.isfinite(edge) else 0.0
        if how == 'lidar':                                   # nothing stood here in February 2025
            if not (1.4 < e < 25) or (lead.use < 0 and R.area < 60):
                return []
            how = 'edge'
        house = 110 <= lead.use < 200 or 500 <= lead.use < 530
        pitch = 0 if R.area < 45 or lead.roof == 1 or R.area > 700 else 42 if lead.roof == 7 else 24 if house else 15
        parts = synthetic(R, base + min(e, 3.2 if house and R.area < 300 else e), pitch)
    others = [loc(n.geometry) for n in near]
    out = []
    for i, (r, p) in enumerate(zip(rows, split)):
        gi = g[shapely.contains_xy(p.buffer(0.4 if px < 1 else 1.5), X, Y)]
        gi = gi if len(gi) else ground
        lo, hi = float(np.percentile(gi, 1)), float(np.percentile(gi, 99))
        party = [q for k, q in enumerate(split) if k != i] + others
        party = shapely.union_all([q for q in party if q.distance(p) < 0.2])
        surf, walls = solids.build(parts, p, lo - 0.5, None if party.is_empty else party, *looks(r))
        if not surf:
            continue
        c = walls.centroid
        mine = p.buffer(0.05)
        out.append({'row': r.Index, 'origin': (o[0] + c.x, o[1] + c.y), 'shift': (c.x, c.y), 'ground': (lo, hi), 'how': how,
                    'surfaces': surf, 'walls': walls, 'outline': p, 'leak': solids.leak(surf, walls), 'stats': st, 'px': px,
                    'chimneys': [q for q in stack if mine.contains(shapely.Point(q[:2]))],
                    'bumps': [q for q in bumps if p.buffer(0.6).contains(shapely.Point(q['x'], q['y']))],
                    'parts': [(q.kind, q.dormer, q.top, float(q.domain.intersection(p).area),
                               math.degrees(math.atan(math.hypot(*q.planes[0][1:]))),
                               math.degrees(math.atan2(*q.ridge_line()[1][::-1])) if q.kind == roofs.GABLE and len(q.planes) > 1 else None,
                               len(q.planes)) for q in parts if q.domain.intersects(p)]})
    return out


RASTERS = None


def _init():
    global RASTERS
    RASTERS = Rasters()
    import warnings
    warnings.filterwarnings('ignore')


def _batch(jobs):
    out, bad = [], []
    for j in jobs:
        try:
            out += fit_cluster(j)
        except Exception as e:                               # one odd footprint must not stop the run; check() counts them
            import traceback
            bad.append((j[0][0].Index, repr(e), traceback.format_exc(limit=-2)))
    return out, bad


def cluster_jobs(b, pairs, select=None):
    near = {}
    for i, j in pairs:
        near.setdefault(i, set()).add(j)
        near.setdefault(j, set()).add(i)
    rows = {i: SimpleNamespace(Index=i, **r) for i, r in zip(b.index, b.to_dict('records'))}      # can be pickled
    jobs = []
    for _, idx in b.groupby('cluster').groups.items():
        idx = list(idx)
        if select is not None and not select & set(idx):
            continue
        n = set().union(*(near.get(i, set()) for i in idx)) - set(idx)
        jobs.append(([rows[i] for i in idx], [rows[i] for i in n]))
    return jobs


def reed():
    """Fits the thatched houses again, and those that failed before; the others stay as they are."""
    b, pairs = load('collect.pkl')
    old = load('fit.pkl')
    jobs = cluster_jobs(b, pairs, set(b.index[b.roof == 7]) | (set(b.index) - {f['row'] for f in old}))
    mine = {r.Index for j in jobs for r in j[0]}
    keep = [f for f in old if f['row'] not in mine]
    new, bad = [], []
    with ProcessPoolExecutor(WORKERS, initializer=_init) as ex:
        for o, e in ex.map(_batch, [jobs[i:i + 20] for i in range(0, len(jobs), 20)]):
            new += o
            bad += e
    save('fit.pkl', keep + new)
    for q in bad[:8]:
        log('  error', *q)
    log(f'reed: {len(new)} of {len(mine)} buildings fitted again, {sum(len(f["bumps"]) for f in new)} swellings, '
        f'leaks {sum(q["leak"] > 0.01 for q in new)}, {len(bad)} errors')


def fit():
    b, pairs = load('collect.pkl')
    jobs = cluster_jobs(b, pairs)
    key = lambda j: (int(j[0][0].geometry.centroid.y // 1000), int(j[0][0].geometry.centroid.x // 1000))
    jobs.sort(key=key)
    batches = [jobs[i:i + 40] for i in range(0, len(jobs), 40)]
    out, bad, t0 = [], [], time.time()
    with ProcessPoolExecutor(WORKERS, initializer=_init) as ex:
        for k, (o, e) in enumerate(ex.map(_batch, batches)):
            out += o
            bad += e
            if k % 50 == 49:
                log(f'fit: {(k + 1) * 40}/{len(jobs)} clusters, {len(out)} buildings, {len(bad)} errors, {time.time() - t0:.0f} s')
    save('fit.pkl', out)
    for q in bad[:8]:
        log('  error', *q)
    r = np.array([q['stats']['rmse'] for q in out if q['how'] == 'lidar'])
    log(f'fit: {len(out)} of {len(b)} buildings, {len(bad)} errors; RMSE median {np.nanmedian(r):.2f} m; '
        f'leaks {sum(q["leak"] > 0.01 for q in out)}; {sum(q["how"] == "edge" for q in out)} without LiDAR roof')


# ── colour ───────────────────────────────────────────────────────────────────────────────────────────────────────────
PHOTO_Z = 18                                                    # 17 cm per pixel


def _photo_block(job):
    """Mean albedo of every roof surface in one zoom-16 block of the orthophoto."""
    from steps import ortho
    from lp.geo import lonlat_tile
    (bx, by), items = job
    pic = ortho.block_picture(AREA, 'dk', bx, by, PHOTO_Z)
    if pic is None:
        return []
    sun = np.radians(ortho.SUN['dk'])
    sun = np.array([np.sin(sun[0]) * np.cos(sun[1]), np.cos(sun[0]) * np.cos(sun[1]), np.sin(sun[1])])
    sky, out = np.array(ortho.SHADE['dk']), []
    for i, surfaces in items:
        for j, rings, n in surfaces:
            p = Polygon(rings[0][:, :2], [r[:, :2] for r in rings[1:]])
            q = p.buffer(-0.35)
            q = p if q.area < 0.3 * p.area else q
            x0, y0, x1, y1 = q.bounds
            k = max(0.25, math.sqrt((x1 - x0) * (y1 - y0) / 1500))
            gx, gy = (g.ravel() for g in np.meshgrid(np.arange(x0 + k / 2, x1, k), np.arange(y0 + k / 2, y1, k)))
            m = shapely.contains_xy(q, gx, gy)
            if m.sum() < 5:
                continue
            tx, ty = lonlat_tile(*FRAME.utm_to_lonlat(gx[m], gy[m]), 16)
            c, r = ((tx - bx) * pic.shape[1]).astype(int), ((ty - by) * pic.shape[0]).astype(int)
            ok = (c >= 0) & (r >= 0) & (c < pic.shape[1]) & (r < pic.shape[0])
            if ok.sum() < 5:
                continue
            v = ortho.albedo(pic[r[ok], c[ok]][None], 'dk')[0]
            direct = max(float(n @ sun), 0) / sun[2]
            light = direct + sky / (1 - sky) * (0.5 + 0.5 * n[2])
            lum = v.mean(1)
            lo, hi = np.percentile(lum, (45, 90))                # without the shade of chimneys and trees
            out.append((i, j, int(ok.sum()), np.clip(np.median(v[(lum >= lo) & (lum <= hi)], 0) / (light * (1 - sky)), 0.012, 0.85)))
    return out


def colour():
    from lp.geo import lonlat_tile
    blocks = {}
    for i, b in enumerate(load('fit.pkl')):
        base = np.array([*b['origin'], 0]) - [*b['shift'], 0]
        surf = [(j, [r + base for r in s['rings']], solids.area_vector(s['rings'])) for j, s in enumerate(b['surfaces']) if s['role'] == 'roof']
        surf = [(j, r, n / np.linalg.norm(n)) for j, r, n in surf if np.linalg.norm(n) > 0.6]
        tx, ty = lonlat_tile(*FRAME.utm_to_lonlat(*b['origin']), 16)
        blocks.setdefault((int(tx), int(ty)), []).append((i, surf))
    out = {}
    with ProcessPoolExecutor(3) as ex:
        for part in ex.map(_photo_block, sorted(blocks.items())):
            out.update({(i, j): (n, c) for i, j, n, c in part})
    save('colour.pkl', out)
    v = np.array([c for _, c in out.values()])
    log(f'colour: {len(out)} roof surfaces, albedo percentiles', np.percentile(v.mean(1), (10, 25, 50, 75, 90)).round(2))


# ── bake ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
RED, DARK_RED, YELLOW, WHITE = (0.27, 0.105, 0.07), (0.17, 0.062, 0.045), (0.43, 0.32, 0.19), (0.72, 0.70, 0.65)
GREY, BLACK, BROWN, WEATHERED = (0.30, 0.30, 0.29), (0.022, 0.02, 0.018), (0.085, 0.052, 0.032), (0.23, 0.21, 0.185)
FALU, GREEN, BLUE = (0.19, 0.035, 0.022), (0.05, 0.085, 0.055), (0.10, 0.17, 0.25)
ROOFMAT = {1: 2, 2: 2, 3: 1, 10: 1, 4: 0, 5: 0, 6: 3, 7: 4, 11: 7, 12: 7, 20: 6}


def style_of(r, area):
    u, osm = r.use, r.osm or ''
    old = r.village in ('Nordby', 'Sønderho') and (0 < r.year < 1905 or r.roof == 7)
    if osm == 'windmill':
        return 18
    if u in (414, 415) or osm in ('church', 'chapel'):
        return 12
    if osm in ('storage_tank', 'silo'):
        return 13
    if osm == 'greenhouse' or u == 940:
        return 14
    if osm in ('roof', 'carport') or u == 920:
        return 20
    # the captains' houses are holiday homes, shops, inns and offices today; only sheds and barns are something else
    if old and r.wall in (1, 2, 4) and area >= 40 and (u in (510, 540, 585, 590) or r.roof == 7 and 0 < r.year < 1905 and not 210 <= u < 220 and not 900 <= u < 960):
        return 15
    if 110 <= u < 135 or u in (185, 190):
        return 15 if old else 6 if u == 110 else 2 if u in (130, 131, 132) else 1
    if 140 <= u < 170 or osm in ('apartments', 'dormitory'):
        return 3
    if u in (510, 540, 585, 590) or osm in ('allotment_house', 'bungalow') and r.kommune == FANOE:
        return 8 if area < 18 else 16
    if u in (331, 332, 521, 522, 523) or osm == 'hotel':
        return 17
    if u in (322, 324) or osm in ('retail', 'supermarket'):
        return 11
    if 210 <= u < 220 or (u == 930 and area > 60):
        return 7
    if u in (910, 930, 950) or osm in ('garage', 'garages', 'shed', 'hut') or area < 24:
        return 8
    if u in (311, 312, 313, 314):
        return 19
    if 220 <= u < 330 or osm in ('industrial', 'warehouse'):
        return 9
    if 320 <= u < 500 or osm in ('school', 'office', 'hospital', 'university', 'kindergarten', 'civic', 'public'):
        return 10
    if osm in ('detached', 'house', 'bungalow', 'terrace', 'semidetached_house', 'residential'):
        return 15 if old else 2 if osm == 'terrace' else 1
    return 9 if area > 400 else 7 if area > 120 else 8 if area < 60 else 1


def wall_of(r, style, rnd):
    """Wall material and linear colour from the register, the age and the customs of the place."""
    def pick(*choices):
        w = np.array([c[0] for c in choices], float)
        c = np.array(choices[rnd.choice(len(w), p=w / w.sum())][1])
        return c * np.exp(rnd.normal(0, 0.10)) * np.exp(rnd.normal(0, 0.02, 3))
    code, new = r.wall, r.year >= 1960
    if style == 14:
        return 8, np.array([0.5, 0.55, 0.55])
    if style == 12:
        return (9, pick((1, WHITE))) if rnd.random() < 0.6 else (1, pick((1, RED)))
    if style == 18:
        return 4, np.array([0.10, 0.075, 0.05])
    if style == 13 or code == 8:
        return 6, pick((3, GREY), (2, WHITE), (1, BLUE))
    if code == 5 or (style == 16 and code not in (1, 2)) or (code < 0 and style in (7, 8, 20)):
        if style == 16:
            return 4, pick((40, BLACK), (16, BROWN), (18, WEATHERED), (8, WHITE), (7, FALU), (6, GREEN), (5, BLUE))
        return 4, pick((28, BLACK), (22, BROWN), (18, WEATHERED), (14, FALU), (8, WHITE), (10, GREEN))
    if code == 4:
        return 3, np.array(WHITE)
    if code in (6,):
        return 5, pick((1, GREY), (1, WHITE))
    if code == 12:
        return 8, np.array([0.4, 0.45, 0.45])
    if code in (2, 3, 10, 11, 90) and style not in (15,):
        return 0, pick((6, WHITE), (2, GREY), (1, YELLOW))
    if style in (9, 11, 19) and code < 0:
        return (6, pick((3, GREY), (2, WHITE), (1, BLUE))) if rnd.random() < 0.6 else (1, pick((1, RED), (1, YELLOW)))
    if style == 15:                                             # skipper houses: dark red brick, some limewashed
        t = rnd.random()
        return (1, pick((3, RED), (3, DARK_RED))) if t < 0.80 else (9, pick((1, WHITE))) if t < 0.93 else (2, pick((1, YELLOW)))
    t = rnd.random()
    if t < (0.42 if new else 0.62):
        return 1, pick((3, RED), (1, DARK_RED))
    if t < (0.72 if new else 0.74):
        return 2, pick((1, YELLOW))
    return 9, pick((1, WHITE))


def bake():
    from collections import Counter
    from lp.chunks import SOFFIT, write_chunks
    b, _ = load('collect.pkl')
    rows, fitted, col = dict(zip(b.index, b.itertuples())), load('fit.pkl'), load('colour.pkl')
    rec = []
    # bunkers have a model of their own (steps/bunkers.py)
    from bunkers import footprints
    concrete = shapely.union_all(footprints())
    shapely.prepare(concrete)
    for i, f in enumerate(fitted):
        r = rows[f['row']]
        outline = r.geometry
        if concrete.intersects(outline) and concrete.intersection(outline).area > 0.5 * outline.area:
            continue
        rnd = np.random.default_rng(int(abs(f['origin'][0] * 131 + f['origin'][1] * 17)))
        shift, (lo, hi) = np.array([*f['shift'], 0]), f['ground']
        roof = [(j, *col[i, j]) for j in range(len(f['surfaces'])) if (i, j) in col]
        mean = np.average([c for _, _, c in roof], axis=0, weights=[n for _, n, _ in roof]) if roof else np.array([0.11, 0.075, 0.06])
        own = {j: c for j, _, c in roof}
        tops, eaves, surf, pitched, flat = [], [], [], 0.0, 0.0
        thatch = r.roof == 7
        style = style_of(r, f['outline'].area)
        wm, wc = wall_of(r, style, rnd)
        trim = np.array(WHITE) * 0.95 if style in (1, 2, 12, 15, 17) else np.clip(wc * 1.1, 0.02, 0.6)
        for j, s in enumerate(f['surfaces']):
            z = s['rings'][0][:, 2]
            color, kind = None, s['kind']
            if s['role'] == 'roof':
                c, size = own.get(j, mean), float(np.linalg.norm(solids.area_vector(s['rings'])))
                near = np.abs(np.log((c + 0.01) / (mean + 0.01))).max() < 0.5
                color = 0.3 * c + 0.7 * mean if near else c
                tops.append(z.max())
                eaves.append((z.min(), size))
                pitched, flat = pitched + size * (kind == 1), flat + size * (kind == 2)
            elif s['role'] in ('soffit', 'edge'):
                kind, color = SOFFIT, mean * 0.9 if thatch else trim
            surf.append({'kind': kind, 'color': color, 'rings': [q - shift for q in s['rings']]})
        if not tops:
            continue
        eave = float(np.average([e for e, _ in eaves], weights=[a for _, a in eaves])) - lo
        rm = ROOFMAT.get(r.roof)
        red = mean[0] > 1.35 * mean[1]
        if rm is None:
            rm = 3 if style in (7, 9) and pitched > flat else 2 if flat >= pitched else 0 if red or style in (1, 2, 15) else 1
        if rm == 2 and flat > pitched and mean.mean() > 0.17:
            rm = 5
        rec.append({'o': f['origin'], 'lo': lo, 'hi': hi, 'eave': max(eave, 1.6), 'ridge': max(tops) - lo, 'style': style,
                    'function': max(int(r.use), 0), 'year': max(int(r.year), 0),
                    'floors': int(np.clip(r.floors if r.floors > 0 else round((eave - 0.3) / 2.8), 1, 25)),
                    'wallMat': wm, 'wallColor': wc, 'roofMat': rm, 'seed': int(rnd.integers(65536)), 'name': r.name if isinstance(r.name, str) else None,
                    'flags': (2 if roof else 0) | (4 if r.wall > 0 else 0) | (8 if r.heat > 0 or 110 <= r.use < 200 else 0) | (16 if r.name in LANDMARKS else 0),
                    'chimneys': [(q[0] - shift[0], q[1] - shift[1], q[2]) for q in f['chimneys']],
                    'bumps': [(q['x'] - shift[0], q['y'] - shift[1], q['wide'], q['back'], q['low'], q['high']) for q in f.get('bumps', ())], 'surfaces': surf})
    tot = write_chunks(AREA, rec)
    log('bake:', tot, 'styles', dict(sorted(Counter(r['style'] for r in rec).items())), 'walls', dict(sorted(Counter(r['wallMat'] for r in rec).items())),
        'roofs', dict(sorted(Counter(r['roofMat'] for r in rec).items())), sum(len(r['chimneys']) for r in rec), 'chimneys')
    import json
    (AREA.out / 'buildings.meta.json').write_text(json.dumps({'sources': [
        {'name': 'GeoDanmark (footprints), Danmarks Højdemodel (roofs), spring orthophoto (colours)', 'licence': 'CC BY 4.0', 'attribution': 'Klimadatastyrelsen', 'date': '2025 – 2026'},
        {'name': 'Bygnings- og Boligregistret (use, year, materials)', 'licence': 'CC BY 4.0', 'attribution': 'Vurderingsstyrelsen / Klimadatastyrelsen', 'date': '2026-12'},
        {'name': 'OpenStreetMap (names, bunkers)', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'}], **tot},
        indent=1, ensure_ascii=False) + '\n')


#: drawn by their own models
LANDMARKS = ('Sønderho Mølle', 'Sønderho Kirke', 'Nordby Kirke')


def check():
    from lp.chunks import check_chunks
    log('check:', check_chunks(AREA))


STEPS = [collect, fit, colour, bake, check]

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != AREA.id]
    if 'reed' in args:                                       # not one of the usual steps: part of fit
        args.remove('reed')
        reed()
        if not args:
            raise SystemExit
    unknown = set(args) - {f.__name__ for f in STEPS}
    if unknown:
        raise SystemExit(f'unknown part {unknown}; {__doc__}')
    for f in STEPS:
        if not args or f.__name__ in args:
            f()
