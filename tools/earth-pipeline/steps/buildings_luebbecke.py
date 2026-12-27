"""Buildings of Lübbecke: NRW LoD2 geometry + ALKIS / OSM attributes + colours measured in the orthophoto and the 3D mesh.

    python steps/buildings_luebbecke.py [luebbecke] [parse] [photo] [mesh] [geometry] [pixels] [light] [samples] [facades] [roofs] [bake] [check]      (no part = all, in order)
"""
from __future__ import annotations

import pickle
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import rasterio
import shapely
from numba import njit
from scipy.optimize import least_squares
from shapely import STRtree, box

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import buildings as geom  # noqa: E402
from lp import citygml, i3s  # noqa: E402
from lp.chunks import check_chunks, write_chunks  # noqa: E402
from lp.config import area  # noqa: E402
from lp.fetch import fetch, fetch_all  # noqa: E402
from lp.geo import Frame, lonlat_tile, tile_lonlat  # noqa: E402

AREA = area('luebbecke')
FRAME = Frame(AREA)
RAW = AREA.cache()
TMP = AREA.cache('buildings')
WORKERS = 3
MESH = 'https://www.gis.nrw.de/geobasis/3D_mesh/SceneServer/layers/0'
WMTS = 'https://www.wmts.nrw.de/geobasis/wmts_nw_dop/tiles/nw_dop/EPSG_3857_16'
PHOTO_Z = 19  # 18 cm per pixel


def log(*a):
    print(*a, flush=True)


def save(name, obj):
    with open(TMP / name, 'wb') as f:
        pickle.dump(obj, f, 4)


def load(name):
    with open(TMP / name, 'rb') as f:
        return pickle.load(f)


# ------------------------------------------------------------------------------------------------------------- parse
def in_box(b):
    w, s, e, n = AREA.bbox_lonlat()
    p = np.concatenate([r[0][:, :2] for part in b['parts'] for _, r in part['polys']]).mean(0)
    lon, lat = FRAME.utm_to_lonlat(*p)
    return w <= lon <= e and s <= lat <= n


def parse():
    files = sorted((RAW / 'lod2').glob('*.gml'))
    with ProcessPoolExecutor(WORKERS) as ex:
        out = [b for part in ex.map(citygml.read, files) for b in part if b['parts']]
    out = [b for b in out if in_box(b)]
    save('lod2.pkl', out)
    log(f'parse: {len(out)} buildings, {sum(len(b["parts"]) for b in out)} parts')


def boxes(buildings, margin):
    out = []
    for b in buildings:
        p = np.concatenate([r[0][:, :2] for part in b['parts'] for _, r in part['polys']])
        out.append(box(*(p.min(0) - margin), *(p.max(0) + margin)))
    return out


# -------------------------------------------------------------------------------------------------- photo tiles, mesh
def photo_tiles(buildings):
    """Web-mercator tiles of the true orthophoto under the buildings."""
    tiles = set()
    for bb in boxes(buildings, 3):
        w, s, e, n = bb.bounds
        lon, lat = FRAME.utm_to_lonlat([w, e, w, e], [s, s, n, n])
        x, y = lonlat_tile(lon, lat, PHOTO_Z)
        tiles |= {(i, j) for i in range(int(x.min()), int(x.max()) + 1) for j in range(int(y.min()), int(y.max()) + 1)}
    return sorted(tiles)


def photo():
    tiles = photo_tiles(load('lod2.pkl'))
    log(f'photo: {len(tiles)} tiles')
    fetch_all([(f'{WMTS}/{PHOTO_Z - 5:02d}/{x}/{y}.jpeg', TMP / 'photo' / f'{x}_{y}.jpg', None, 6, 60, True) for x, y in tiles], 10)
    log('photo: done')


def mesh():
    """Finest leaves of the photogrammetric mesh around the buildings (the node list is kept: walking the tree takes minutes)."""
    if not (TMP / 'mesh_nodes.pkl').exists():
        tree = STRtree(boxes(load('lod2.pkl'), 1))
        b = np.array([g.bounds for g in tree.geometries])
        nodes = i3s.leaves(MESH, (*b[:, :2].min(0), *b[:, 2:].max(0)), log=log)
        save('mesh_nodes.pkl', [nodes[i] for i in np.unique(tree.query([box(*n['bounds']) for n in nodes])[0])])
    nodes = load('mesh_nodes.pkl')
    log(f'mesh: {len(nodes)} leaves with buildings')
    jobs = [(f'{MESH}/nodes/{n["res"]}/{kind}', TMP / 'mesh' / f'{n["res"]}.{ext}', None, 6, 60)
            for n in nodes for kind, ext in (('geometries/1', 'drc'), ('textures/0', 'jpg'))]
    fetch_all(jobs, 12)
    log('mesh: done')


# ---------------------------------------------------------------------------------------------------------- geometry
#: not a building of this product: pylons, wind turbines, bridges, cranes, solar fields, free-standing walls, monuments, masts
SKIP = {'51002_1251', '51002_1220', '53001_1800', '51002_1330', '51002_1230', '51009_1700', '51009_1750', '51002_1260'}
OPEN = {'51009_1610', '51009_1611'}      # canopy, carport: roof only
_G = {}


def dem_window(x0, y0, x1, y1):
    """Terrain heights around a box and their transform (column = (E − e0) − 0.5)."""
    with rasterio.open(RAW / 'dem_1m.tif') as d:
        r0, c0 = d.index(x0 - 3, y1 + 3)
        r1, c1 = d.index(x1 + 3, y0 - 3)
        a = d.read(1, window=((r0, r1 + 1), (c0, c1 + 1)))
        t = d.transform
        return a, t.c + c0 * t.a, t.f + r0 * t.e


def terrain_under(poly, dem):
    """Lowest, highest and mean terrain under a footprint (bilinear, every metre along the edge and inside)."""
    a, e0, n0 = dem
    c = shapely.get_coordinates(poly)
    k = np.maximum(np.ceil(np.linalg.norm(np.roll(c, -1, 0) - c, axis=1)), 1).astype(int)   # joins of rings only add harmless points
    pts = [c] + [c[k > j] + (np.roll(c, -1, 0) - c)[k > j] * (j / k[k > j, None]) for j in range(1, min(k.max(), 400))]
    x0, y0, x1, y1 = poly.bounds
    if x1 - x0 > 1.5 and y1 - y0 > 1.5:
        step = max(1.0, np.sqrt((x1 - x0) * (y1 - y0) / 4000))
        gx, gy = np.meshgrid(np.arange(x0 + step / 2, x1, step), np.arange(y0 + step / 2, y1, step))
        inside = shapely.contains_xy(poly, gx.ravel(), gy.ravel())
        pts.append(np.column_stack([gx.ravel()[inside], gy.ravel()[inside]]))
    p = np.concatenate(pts)
    c, r = p[:, 0] - e0 - 0.5, n0 - p[:, 1] - 0.5
    ci, ri = np.floor(c).astype(int), np.floor(r).astype(int)
    fc, fr = c - ci, r - ri
    z = ((a[ri, ci] * (1 - fc) + a[ri, ci + 1] * fc) * (1 - fr) + (a[ri + 1, ci] * (1 - fc) + a[ri + 1, ci + 1] * fc) * fr)
    return float(z.min()), float(z.max()), float(z.mean())


def _shells(batch):
    out = []
    ext = np.concatenate([g[0][:, :2] for b in batch for p in b['parts'] for _, g in p['polys']])
    dem = dem_window(*ext.min(0), *ext.max(0))
    for b in batch:
        pts = np.concatenate([g[0][:, :2] for p in b['parts'] for k, g in p['polys'] if k in 'GR'] or [ext[:1]])
        o = np.array([*((pts.min(0) + pts.max(0)) / 2), 0.0])
        parts = [{**p, 'polys': [(k, [r - o for r in g]) for k, g in p['polys']]} for p in b['parts']]
        rough = shapely.union_all([geom.areal(shapely.Polygon(g[0][:, :2])) for p in parts for k, g in p['polys'] if k in 'GR'])
        if rough.area < 1:
            continue
        lo, hi, mean = terrain_under(shapely.transform(rough, lambda c: c + o[:2]), dem)
        walls, roofs, fp = geom.shell(parts, lo - geom.SKIRT, b['function'] in OPEN)
        if fp.is_empty or not roofs:
            continue
        out.append({'id': b['id'], 'function': b['function'], 'name': b['name'], 'roof': b['parts'][0]['roof'], 'storeys': b['storeys'],
                    'o': o[:2], 'lo': lo, 'hi': hi, 'mean': mean, 'walls': walls, 'roofs': roofs, 'fp': fp})
    return out


def _cut(ids):
    """Party walls of some buildings against everything that touches them."""
    B, owner, tree = _G['b'], _G['owner'], _G['tree']
    out = []
    for i in ids:
        b, surf = B[i], []
        if b['function'] not in OPEN:
            for pl, g in b['walls']:
                x0, x1 = geom.span(g)
                a, z = pl.to3([[x0, 0], [x1, 0]])[:, :2] + b['o']
                near = []
                for j in tree.query(shapely.LineString([a, z]).buffer(1.0)):
                    k, w = owner[j]
                    if k == i:
                        continue
                    q, h = B[k]['walls'][w]
                    if pl.n @ q.n > -0.997:
                        continue
                    d = np.array([*(B[k]['o'] - b['o']), 0.0])
                    moved = geom.Plane(q.n, q.o + d)
                    shift = (q.o + d - moved.o) @ moved.u
                    near.append((moved, shapely.transform(h, lambda c: c + [shift, 0])))
                vis, party = geom.cut_neighbours(pl, g, near) if near else (geom.polygons(g), [])
                surf += [geom.surface(geom.WALL, pl, p) for p in vis] + [geom.surface(geom.PARTY, pl, p) for p in party]
        for pl, g in b['roofs']:
            kind = geom.FLAT if pl.n[2] > geom.FLAT_NZ else geom.PITCHED
            surf += [geom.surface(kind, pl, p) for p in geom.polygons(g)]
        out.append((i, surf))
    return out


def link(B):
    """Index of every wall in space, shared with the forked workers."""
    owner, segs = [], []
    for i, b in enumerate(B):
        if b['function'] in OPEN:
            continue
        for w, (pl, g) in enumerate(b['walls']):
            x0, x1 = geom.span(g)
            owner.append((i, w))
            segs.append(shapely.LineString(pl.to3([[x0, 0], [x1, 0]])[:, :2] + b['o']))
    _G.update(b=B, owner=owner, tree=STRtree(segs))


def geometry():
    raw = [b for b in load('lod2.pkl') if b['function'] not in SKIP]
    under = _underground()
    raw = [b for b in raw if b['id'] not in under]
    # neighbours in space stay together: small terrain windows
    raw.sort(key=lambda b: tuple((b['parts'][0]['polys'][0][1][0][0, :2] // 500).astype(int)))
    key = [tuple((b['parts'][0]['polys'][0][1][0][0, :2] // 500).astype(int)) for b in raw]
    batches, last = [], None
    for k, b in zip(key, raw):
        if k != last or len(batches[-1]) > 200:
            batches.append([])
        batches[-1].append(b)
        last = k
    with ProcessPoolExecutor(WORKERS) as ex:
        B = [b for part in ex.map(_shells, batches) for b in part]
    log(f'geometry: {len(B)} shells')
    link(B)
    with ProcessPoolExecutor(WORKERS) as ex:      # forked: the workers see _G
        for part in ex.map(_cut, [range(i, min(i + 150, len(B))) for i in range(0, len(B), 150)]):
            for i, surf in part:
                B[i]['surf'] = surf
    for b in B:
        del b['walls'], b['roofs']
    B = [b for b in B if any(s['kind'] in (1, 2) for s in b['surf'])]
    save('geometry.pkl', B)
    kinds = np.bincount([s['kind'] for b in B for s in b['surf']], minlength=4)
    log(f'geometry: {len(B)} buildings, walls / pitched / flat / party = {kinds.tolist()}')


def _underground():
    import geopandas as gpd
    g = gpd.read_file(RAW / 'alkis.gpkg', layer='GebauedeBauwerk', columns=['oid', 'rellage'], ignore_geometry=True)
    return {o[:16] for o in g.oid[g.rellage == 'Unter der Erdoberfläche']}


# ------------------------------------------------------------------------------------------------------ roof pixels
MAX_PIX = 400        # photo samples per roof surface


def _photo_tile(x, y):
    f = TMP / 'photo' / f'{x}_{y}.jpg'
    if not f.exists() or not f.stat().st_size:
        return np.zeros((256, 256, 3), np.uint8)
    return cv2.imread(str(f))[:, :, ::-1]


def _roof_pixels(job):
    """Orthophoto pixels inside every roof surface, away from its edges: [(building, surface, E, N, H, rgb)]."""
    cell, ids, B = job
    rng, tiles, out = np.random.default_rng(1), {}, []
    for i, b in zip(ids, B):
        o = b['o']
        # pixel (column, row at PHOTO_Z) = p0 + M · (E, N): linear within a building
        ref = np.array([[0, 0], [50, 0], [0, 50]]) + o
        t = np.column_stack(lonlat_tile(*FRAME.utm_to_lonlat(ref[:, 0], ref[:, 1]), PHOTO_Z)) * 256
        M = np.column_stack([(t[1] - t[0]) / 50, (t[2] - t[0]) / 50])
        inv = np.linalg.inv(M)
        for j, s in enumerate(b['surf']):
            if s['kind'] not in (geom.PITCHED, geom.FLAT):
                continue
            p = shapely.Polygon(s['rings'][0][:, :2], [r[:, :2] for r in s['rings'][1:]])
            for e in (0.5, 0.25, 0.0):
                q = p.buffer(-e)
                if q.area > max(1.0, 0.25 * p.area) or (e == 0 and not q.is_empty):
                    break
            else:
                continue
            c = shapely.get_coordinates(q) @ M.T + t[0]
            x0, y0 = np.floor(c.min(0)).astype(int)
            x1, y1 = np.ceil(c.max(0)).astype(int)
            k = max(1, int(np.sqrt((x1 - x0) * (y1 - y0) / (MAX_PIX * 12))))
            gx, gy = np.meshgrid(np.arange(x0, x1 + 1, k), np.arange(y0, y1 + 1, k))
            en = (np.column_stack([gx.ravel(), gy.ravel()]) + 0.5 - t[0]) @ inv.T
            inside = np.nonzero(shapely.contains_xy(q, en[:, 0], en[:, 1]))[0]
            if len(inside) > MAX_PIX:
                inside = rng.choice(inside, MAX_PIX, replace=False)
            if not len(inside):
                continue
            x, y, en = gx.ravel()[inside], gy.ravel()[inside], en[inside]
            rgb = np.zeros((len(x), 3), np.uint8)
            for tx, ty in {(a, b_) for a, b_ in zip(x >> 8, y >> 8)}:
                m = (x >> 8 == tx) & (y >> 8 == ty)
                if (tx, ty) not in tiles:
                    tiles[tx, ty] = _photo_tile(tx, ty)
                rgb[m] = tiles[tx, ty][y[m] & 255, x[m] & 255]
            z = s['rings'][0].mean(0)
            h = z[2] - ((en - z[:2]) @ s['n'][:2]) / s['n'][2]
            out.append((i, j, (en + o).astype(np.float64), h.astype(np.float32), rgb))
    return out


def pixels():
    B = load('geometry.pkl')
    cells = {}
    for i, b in enumerate(B):
        cells.setdefault(tuple((b['o'] // 500).astype(int)), []).append(i)
    jobs = [(c, ids, [B[i] for i in ids]) for c, ids in cells.items()]
    with ProcessPoolExecutor(WORKERS) as ex:
        out = [r for part in ex.map(_roof_pixels, jobs, chunksize=2) for r in part]
    n = np.array([len(r[3]) for r in out])
    np.savez(TMP / 'roof_index.npz', b=np.array([r[0] for r in out], np.int32), s=np.array([r[1] for r in out], np.int32),
             first=np.concatenate([[0], np.cumsum(n)]))
    for name, k in (('en', 2), ('h', 3), ('rgb', 4)):
        np.save(TMP / f'roof_{name}.npy', np.concatenate([r[k] for r in out]))
    log(f'pixels: {len(out)} roof surfaces, {n.sum()} samples')


# ------------------------------------------------------------------------------------------------------------- light
# Orthophoto and mesh come from the same two flights. The sun is found from the roofs themselves: the two faces of a gable have the
# same tiles, so their brightness ratio only depends on the light. One hour angle per flight strip (1 km of northing).
SEAM = 5_796_000                                       # south of it 8 March 2024 (leaf-off), north of it 1 May 2024
DECLINATION = {'south': -4.75, 'north': 15.2}
ASPHALT = np.array([0.128, 0.124, 0.118])              # linear albedo of worn asphalt, the absolute reference
LIN = np.where(np.arange(256) <= 10, np.arange(256) / 255 / 12.92, ((np.arange(256) / 255 + 0.055) / 1.055)**2.4).astype(np.float32)


def sun_vector(hour, dec):
    """Unit vector to the sun (E, N, up) from its hour angle and declination in degrees."""
    h, d, p = np.radians(hour), np.radians(dec), np.radians(AREA.lat0)
    return np.array([-np.cos(d) * np.sin(h), np.sin(d) * np.cos(p) - np.cos(d) * np.sin(p) * np.cos(h),
                     np.sin(d) * np.sin(p) + np.cos(d) * np.cos(p) * np.cos(h)])


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.round(255 * np.where(c <= 0.0031308, c * 12.92, 1.055 * c**(1 / 2.4) - 0.055)).astype(int)


class Light:
    """Sun, sky and exposure of the photos by northing."""

    def __init__(self, d):
        self.d = d

    def zone(self, n):
        return 'south' if n < SEAM else 'north'

    def sun(self, n):
        z = self.zone(n)
        rows, hours = self.d[z]['rows'], self.d[z]['hours']
        return sun_vector(np.interp(n, rows, hours), DECLINATION[z])

    def expected(self, normals, n, lit=1.0, open_sky=1.0):
        """Linear photo value of a white surface; lit = share of it in the sun, open_sky = visible part of the sky hemisphere."""
        d = self.d[self.zone(n)]
        normals = np.atleast_2d(normals)
        c = np.maximum(normals @ self.sun(n), 0) * lit
        return d['gain'] * (c[:, None] + d['sky'] * ((0.5 + 0.5 * normals[:, 2:3]) * np.reshape(open_sky, (-1, 1)) + (0.5 - 0.5 * normals[:, 2:3]) * 0.12))


@njit(cache=True)
def _shade(top, col, row, h, dx, dy, rise, steps):
    """Depth (m) of points below the shadow line of a surface raster; dx, dy, rise per step towards the sun."""
    out = np.zeros(len(col), np.float32)
    H, W = top.shape
    for i in range(len(col)):
        best = -9.0
        for k in range(3, steps):
            c, r = int(col[i] + dx * k), int(row[i] + dy * k)
            if c < 0 or r < 0 or c >= W or r >= H:
                break
            d = top[r, c] - h[i] - rise * k
            if d > best:
                best = d
        out[i] = best
    return out


class Surface:
    """Terrain + everything on it around a box, 0.5 m."""

    def __init__(self, x0, y0, x1, y1, margin=110):
        with rasterio.open(RAW / 'ndsm.tif') as d:
            t = d.transform
            r0, c0 = d.index(x0 - margin, y1 + margin)
            r1, c1 = d.index(x1 + margin, y0 - margin)
            r0, c0, r1, c1 = max(r0, 0) // 2 * 2, max(c0, 0) // 2 * 2, min(r1, d.height), min(c1, d.width)
            self.e0, self.n0 = t.c + c0 * t.a, t.f + r0 * t.e
            veg = d.read(1, window=((r0, r1), (c0, c1)))
        with rasterio.open(RAW / 'dem_1m.tif') as d:
            r, c = d.index(self.e0 + 0.5, self.n0 - 0.5)
            g = d.read(1, window=((r, r + (veg.shape[0] + 1) // 2), (c, c + (veg.shape[1] + 1) // 2)))
        self.above = veg
        self.top = veg + np.repeat(np.repeat(g, 2, 0), 2, 1)[:veg.shape[0], :veg.shape[1]]

    def cell(self, en):
        return (en[:, 0] - self.e0) * 2, (self.n0 - en[:, 1]) * 2

    def shade(self, en, h, sun):
        """> 0: metres below the edge of a shadow."""
        c, r = self.cell(en)
        hor = np.hypot(sun[0], sun[1])
        return _shade(self.top, c, r, np.asarray(h, np.float32), sun[0] / hor, -sun[1] / hor, sun[2] / hor * 0.5, 210)


def light():
    B, ix = load('geometry.pkl'), np.load(TMP / 'roof_index.npz')
    b, s, first, rgb = ix['b'], ix['s'], ix['first'], np.load(TMP / 'roof_rgb.npy', mmap_mode='r')
    N = np.array([B[i]['surf'][j]['n'] for i, j in zip(b, s)])
    A = np.array([B[i]['surf'][j]['area'] for i, j in zip(b, s)])
    y = np.array([B[i]['o'][1] for i in b])
    tilt = np.degrees(np.arccos(np.clip(N[:, 2], -1, 1)))
    ok = np.nonzero((A > 20) & (tilt > 18) & (tilt < 58))[0]
    med = {k: LIN[np.median(rgb[first[k]:first[k + 1]], axis=0).astype(int)] for k in ok}
    group, pairs = {}, []
    for k in ok:
        group.setdefault(b[k], []).append(k)
    for ks in group.values():
        for i, p in enumerate(ks):
            for q in ks[i + 1:]:
                if N[p, :2] @ N[q, :2] < -0.995 * np.hypot(*N[p, :2]) * np.hypot(*N[q, :2]) and abs(tilt[p] - tilt[q]) < 5:
                    pairs.append((p, q))
    pairs = np.array(pairs)
    P, Q = (np.array([med[k] for k in pairs[:, i]]) + 0.002 for i in (0, 1))
    ratio, yp, out = np.log(P / Q), y[pairs[:, 0]], {}
    for z, sel in (('south', yp < SEAM), ('north', yp >= SEAM)):
        row = (yp[sel] // 1000).astype(int)
        rows = [r for r in np.unique(row) if (row == r).sum() > 60]
        at = np.array([min(range(len(rows)), key=lambda i: abs(rows[i] - r)) for r in row])
        np_, nq = N[pairs[sel, 0]], N[pairs[sel, 1]]

        def residual(v):
            suns = np.array([sun_vector(h, DECLINATION[z]) for h in v[3:]])[at]
            e = [np.maximum((n * suns).sum(1), 0)[:, None] + v[:3] * (0.5 + 0.5 * n[:, 2:3]) for n in (np_, nq)]
            return (np.log(e[0] / e[1]) - ratio[sel]).ravel()
        fit = min((least_squares(residual, [0.2, 0.25, 0.4] + [h] * len(rows), loss='soft_l1', f_scale=0.15,
                                 bounds=([0.02] * 3 + [-75] * len(rows), [2] * 3 + [75] * len(rows))) for h in (-45, -10, 25)), key=lambda r: r.cost)
        out[z] = {'sky': fit.x[:3], 'rows': np.array(rows) * 1000.0 + 500, 'hours': fit.x[3:], 'gain': np.ones(3)}
        v = [sun_vector(h, DECLINATION[z]) for h in fit.x[3:]]
        log(f'light {z}: {sel.sum()} gables, sky/sun {fit.x[:3].round(3)}, azimuth/elevation',
            [(round(float(np.degrees(np.arctan2(a[0], a[1]))) % 360), round(float(np.degrees(np.arcsin(a[2]))))) for a in v])
    L = Light(out)
    # exposure and white balance: sunlit carriageways
    import geopandas as gpd
    roads = gpd.read_file(RAW / 'alkis.gpkg', layer='Nutzung', where="nutzart = 'Straßenverkehr'")
    roads = shapely.union_all(roads.geometry[~roads.bez.fillna('').str.contains('Begleit')].buffer(-2.2).values)
    rng = np.random.default_rng(2)
    tiles = [tuple(map(int, f.stem.split('_'))) for f in (TMP / 'photo').glob('*.jpg') if f.stat().st_size]
    shapely.prepare(roads)
    got = {'south': [], 'north': []}
    for tx, ty in rng.permutation(tiles)[:2500]:
        px = rng.integers(0, 256, (400, 2))
        lon, lat = tile_lonlat(tx + (px[:, 0] + 0.5) / 256, ty + (px[:, 1] + 0.5) / 256, PHOTO_Z)
        en = np.column_stack(FRAME.lonlat_to_utm(lon, lat))
        m = shapely.contains_xy(roads, en[:, 0], en[:, 1])
        if m.sum() < 15:
            continue
        px, en = px[m], en[m]
        S = Surface(*en.min(0), *en.max(0))
        c, r = (v.astype(int) for v in S.cell(en))
        free = (S.above[r, c] < 0.3) & (S.shade(en, S.top[r, c], L.sun(en[0, 1])) < -0.3)
        if free.sum() > 8:
            v = LIN[_photo_tile(tx, ty)[px[free, 1], px[free, 0]]]
            got[L.zone(en[0, 1])].append(np.median(v, 0))
    for z, v in got.items():
        v = np.array(v)
        yz = SEAM + (-1 if z == 'south' else 1) * 2500
        out[z]['gain'] = np.median(v, 0) / (L.expected([0, 0, 1], yz)[0] * ASPHALT)
        log(f'light {z}: {len(v)} road samples, value {np.median(v, 0).round(3)} = sRGB {srgb(np.median(v, 0))}, gain {out[z]["gain"].round(3)}')
    save('light.pkl', out)


# ---------------------------------------------------------------------------------------------------------- colours
def _facade_colours(nodes):
    """Wall colours in the photogrammetric mesh: [(building, surface, samples, linear rgb, cosine to the sun)]."""
    B, tree, owner, L = _G['b'], _G['tree'], _G['owner'], _G['light']
    got = {}
    for m in nodes:
        try:
            p, f, uv, im = i3s.decode((TMP / 'mesh' / f'{m["res"]}.drc').read_bytes(), (TMP / 'mesh' / f'{m["res"]}.jpg').read_bytes(), m['center'])
        except Exception:                                      # a broken leaf only means fewer samples
            continue
        t = p[f]
        n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
        a = np.linalg.norm(n, axis=1) / 2
        k = np.nonzero((a > 0.02) & (np.abs(n[:, 2]) < 0.5 * a))[0]
        if not len(k):
            continue
        c, n = t[k].mean(1), n[k, :2] / np.linalg.norm(n[k, :2], axis=1)[:, None]
        (i, j), _ = tree.query_nearest(shapely.points(c[:, :2]), max_distance=0.9, return_distance=True, all_matches=False)
        q = uv[f[k[i]]].mean(1)
        rgb = LIN[im[np.clip((q[:, 1] * im.shape[0]).astype(int), 0, im.shape[0] - 1), np.clip((q[:, 0] * im.shape[1]).astype(int), 0, im.shape[1] - 1)]]
        for x, w, col in zip(i, j, rgb):
            bi, si, nx, ny, lo, hi = owner[w]
            if n[x, 0] * nx + n[x, 1] * ny > 0.75 and lo + 0.7 < c[x, 2] < hi - 0.2:
                got.setdefault((bi, si), []).append(col)
    out = []
    for (bi, si), v in got.items():
        v = np.array(v)
        lum = v.mean(1)
        lo, hi = np.percentile(lum, (45, 92))                  # without windows and shade below, without reflections above
        c = np.median(v[(lum >= lo) & (lum <= hi)], 0)
        out.append((bi, si, len(v), c, max(float(B[bi]['surf'][si]['n'] @ L.sun(B[bi]['o'][1])), 0)))
    return out


def samples():
    """Collects the wall colours of the mesh, as they are."""
    B = load('geometry.pkl')
    owner, segs = [], []
    for i, b in enumerate(B):
        for j, s in enumerate(b['surf']):
            if s['kind'] == geom.WALL and s['area'] > 1.5:
                r = s['rings'][0] + [*b['o'], 0]
                t = r[:, :2] @ [-s['n'][1], s['n'][0]]
                owner.append((i, j, s['n'][0], s['n'][1], r[:, 2].min() + geom.SKIRT, r[:, 2].max()))
                segs.append(shapely.LineString([r[t.argmin(), :2], r[t.argmax(), :2]]))
    _G.update(b=B, owner=owner, tree=STRtree(segs), light=Light(load('light.pkl')))
    nodes, out = load('mesh_nodes.pkl'), []
    with ProcessPoolExecutor(WORKERS) as ex:
        for part in ex.map(_facade_colours, [nodes[i:i + 60] for i in range(0, len(nodes), 60)]):
            out += part
    save('wall_samples.pkl', out)
    log(f'samples: {len(out)} walls')


def facades():
    """Wall colour per building. The mesh is overexposed on sunny walls, so brightness goes by rank: the sunny walls of the town are
    as bright, taken together, as its shady ones; the brightest shady walls are white plaster (albedo 0.72)."""
    rows = [r for r in load('wall_samples.pkl') if r[2] >= 8 and np.isfinite(r[3]).all()]
    B, L = load('geometry.pkl'), Light({'south': 0, 'north': 0})
    zone = np.array([L.zone(B[r[0]]['o'][1]) == 'north' for r in rows])
    n, raw, sun = (np.array([r[k] for r in rows], float) for k in (2, 3, 4))
    albedo = np.zeros_like(raw)
    for z in (False, True):
        ref = None
        for lo, hi in ((-1, 0.01), (0.01, 0.3), (0.3, 0.6), (0.6, 1.1)):
            k = np.nonzero((zone == z) & (sun > lo) & (sun <= hi))[0]
            c = raw[k]
            lum = c.mean(1)
            white = c[lum > np.percentile(lum, 90)].mean(0)
            c = c / white
            lum = c.mean(1)
            ref = np.sort(lum) if ref is None else ref
            rank = np.argsort(np.argsort(lum)) / max(len(lum) - 1, 1)
            albedo[k] = np.clip(c / lum[:, None] * np.interp(rank, np.linspace(0, 1, len(ref)), ref)[:, None] * 0.70, 0.02, 0.8)
    out = {}
    for (bi, *_), a, w in zip(rows, albedo, np.sqrt(n) * np.where(sun < 0.01, 1, 0.45)):
        out.setdefault(bi, []).append((w, a))
    out = {bi: np.average([a for _, a in v], axis=0, weights=[w for w, _ in v]) for bi, v in out.items()}
    save('walls.pkl', out)
    v = np.array(list(out.values()))
    log(f'facades: {len(out)} of {len(B)} buildings with a measured wall colour, albedo percentiles', np.percentile(v.mean(1), (10, 25, 50, 75, 90)).round(2),
        'red / green', np.percentile(v[:, 0] / v[:, 1], (10, 25, 50, 75, 90)).round(2))


def _roof_colours(job):
    ids, first = job
    B, L = _G['b'], _G['light']
    en, h, rgb = (np.load(TMP / f'roof_{k}.npy', mmap_mode='r') for k in ('en', 'h', 'rgb'))
    box_ = np.array([B[_G['rb'][k]]['o'] for k in ids])
    S = Surface(*(box_.min(0) - 60), *(box_.max(0) + 60))
    out = []
    for k in ids:
        a, z = first[k], first[k + 1]
        i, j = _G['rb'][k], _G['rs'][k]
        e, sun, n = np.asarray(en[a:z]), L.sun(B[i]['o'][1]), B[i]['surf'][j]['n']
        d = S.shade(e, np.asarray(h[a:z]) + 0.25, sun)
        v = LIN[np.asarray(rgb[a:z])]
        lit = d < 0.1
        if lit.sum() >= max(5, 0.12 * len(v)) and n @ sun > 0.08:
            c = np.median(v[lit], 0) / L.expected(n, B[i]['o'][1])[0]
        else:
            c = np.median(v, 0) / L.expected(n, B[i]['o'][1], 0.0, 0.85)[0]
        out.append((i, j, len(v), np.clip(c, 0.015, 0.85)))
    return out


def roofs():
    """Colour of every roof surface from the orthophoto, shadows and slope taken out."""
    B, ix = load('geometry.pkl'), np.load(TMP / 'roof_index.npz')
    _G.update(b=B, rb=ix['b'], rs=ix['s'], light=Light(load('light.pkl')))
    cells = {}
    for k, i in enumerate(ix['b']):
        cells.setdefault(tuple((B[i]['o'] // 400).astype(int)), []).append(k)
    out = {}
    with ProcessPoolExecutor(WORKERS) as ex:
        for part in ex.map(_roof_colours, [(v, ix['first']) for v in cells.values()], chunksize=4):
            for i, j, n, c in part:
                out[i, j] = (n, c)
    save('roofs.pkl', out)
    v = np.array([c for _, c in out.values()])
    log(f'roofs: {len(out)} surfaces, albedo quartiles', np.percentile(v.mean(1), (10, 25, 50, 75, 90)).round(2))


# ------------------------------------------------------------------------------------------------------- attributes
OLD_TOWN = (8.6178, 52.3036, 330)                              # centre and radius (m)
MARKET = (8.61835, 52.30285, 350)                              # shopping streets around the market place: no steel halls here
STEEL_AREA = 600                                               # m²: smaller halls are only clad with steel on industrial land and farms
TIMBER = {'Burgmannshof', 'Heimathaus', 'Alte Brennerei', 'Moorhus', 'Gehrmker Hius'}
MILLS = {'Königsmühle', 'Windmühle Struckhof'}
#: ALKIS function (last four digits) → style of PRODUCTS.md
STYLE = {2460: 8, 2461: 8, 2462: 8, 2463: 8, 1610: 20, 1611: 20, 1310: 8, 2700: 7, 2740: 14, 2500: 8, 2512: 8, 2513: 13, 1201: 13, 1205: 13, 3041: 12, 3043: 12,
         3211: 10, 2600: 9, 2400: 9}


def attributes(B):
    """→ per building: style, floors, name, function code, seed"""
    import geopandas as gpd
    o = np.array([b['o'] for b in B])
    lon, lat = FRAME.utm_to_lonlat(o[:, 0], o[:, 1])
    x, _, z = FRAME.from_lonlat(lon, lat)
    ox, _, oz = FRAME.from_lonlat(OLD_TOWN[0], OLD_TOWN[1])
    old = np.hypot(x - ox, z - oz) < OLD_TOWN[2]
    mx, _, mz = FRAME.from_lonlat(MARKET[0], MARKET[1])
    town = np.hypot(x - mx, z - mz) < MARKET[2]
    osm = gpd.read_file(RAW / 'osm.gpkg', layer='areas', columns=['building', 'name', 'shop', 'amenity'])
    osm = osm[osm.building.notna()].reset_index(drop=True)
    tree = STRtree(osm.geometry.values)
    pts = shapely.points([b['fp'].representative_point().coords[0] + b['o'] for b in B])
    qi, ti = tree.query(pts, predicate='within')
    tag = dict(zip(qi.tolist(), ti.tolist()))
    farmland = gpd.read_file(RAW / 'alkis.gpkg', layer='Nutzung', where="nutzart = 'Landwirtschaft'")
    ftree = STRtree(farmland.geometry.values)
    country = np.bincount(ftree.query(pts, predicate='dwithin', distance=45)[0], minlength=len(B)) > 0
    works = gpd.read_file(RAW / 'alkis.gpkg', layer='Nutzung', where="nutzart = 'Industrie- und Gewerbefläche'")
    industry = np.bincount(STRtree(works.geometry.values).query(pts, predicate='within')[0], minlength=len(B)) > 0
    out = []
    for i, b in enumerate(B):
        code = int(b['function'].split('_')[1])
        t = osm.loc[tag[i]] if i in tag else None
        kind = t.building if t is not None else ''
        name = b['name'] or (t['name'] if t is not None and isinstance(t['name'], str) else None)
        area_ = b['fp'].area
        party = sum(s['area'] for s in b['surf'] if s['kind'] == geom.PARTY)
        tops = [s['rings'][0][:, 2].max() for s in b['surf']]
        eaves = [(s['rings'][0][:, 2].min(), s['area']) for s in b['surf'] if s['kind'] in (geom.PITCHED, geom.FLAT)]
        eave = float(np.average([e for e, _ in eaves], weights=[a for _, a in eaves])) - b['lo']
        ridge = max(tops) - b['lo']
        seed = int(abs(o[i, 0] * 131 + o[i, 1] * 17)) % 65536
        floors = int(np.clip(round((eave - 0.3) / 2.85), 1, 14))
        if code in STYLE:
            style = STYLE[code]
        elif name in TIMBER:
            style = 5
        elif name in MILLS:
            style = 18
        elif 3000 <= code < 4000:
            style = 12 if code in (3041, 3043) else 10
        elif kind in ('church', 'chapel'):
            style = 12
        elif code == 2000 or kind in ('industrial', 'warehouse', 'retail', 'supermarket', 'commercial'):
            shop = kind in ('retail', 'supermarket') or (t is not None and isinstance(t.shop, str))
            style = 11 if shop or (town[i] and area_ > 60) else 9 if area_ > 350 else 4 if old[i] else 9 if ridge < 6 else 10
        elif area_ < 28 and ridge < 4.2:
            style = 8
        elif code in (1000, 1100, 9998, 1001, 1002, 1003, 1008):
            if code == 9998 and town[i] and area_ > 40:
                style = 4                                      # unknown use in the shopping streets: extension or small shop
            elif code == 9998 and ridge < 6 and area_ < 120:
                style = 7 if country[i] else 8
            elif old[i] and code != 9998:
                style = 5 if area_ < 260 and ridge > 7 and seed % 100 < 24 else 4
            elif area_ > 230 and country[i] and floors <= 2 and ridge > 7.5:
                style = 6
            elif floors >= 3 and area_ > 160:
                style = 3
            else:
                style = 2 if party > 18 else 1
        else:
            style = 0
        if style == 9 and town[i]:
            style = 11 if area_ > 60 else 8
        steel = not town[i] and (area_ > STEEL_AREA or bool(industry[i]) or bool(country[i]) or kind in ('industrial', 'warehouse'))
        out.append({'style': style, 'floors': floors, 'name': name, 'function': code, 'seed': seed, 'eave': max(eave, 1.8), 'ridge': ridge, 'old': bool(old[i]),
                    'town': bool(town[i]), 'steel': steel})
    return out


#: usual colours where nothing was measured (linear albedo)
BRICK, YELLOW, WHITE = np.array([0.26, 0.115, 0.075]), np.array([0.42, 0.31, 0.19]), np.array([0.62, 0.59, 0.53])


def wall_material(c, style, seed, measured, steel):
    """Wall material and a cleaned-up colour."""
    if style == 14:
        return 8, np.array([0.5, 0.55, 0.55])
    if not measured:
        c = BRICK if seed % 10 < 6 or style in (6, 7) else WHITE
    lum = c.mean()
    rg, rb = c[0] / max(c[1], 1e-3), c[0] / max(c[2], 1e-3)
    if style == 5:
        return 3, WHITE * 1.02
    if style == 9 and steel and lum > 0.10 and rg < 1.3:
        return 6, c
    if rg > 1.28 and lum < 0.42:
        # the mesh is soft: joints, windows and haze wash the brick out
        t = np.clip((rg - 1.28) / 0.6, 0, 1)
        return 1, (c * 0.55 + BRICK * lum / BRICK.mean() * 0.45) * (1 - 0.15 * t)
    if rg > 1.12 and rb > 1.5 and lum < 0.40 and style not in (4, 10):
        return 2, c * 0.6 + YELLOW * lum / YELLOW.mean() * 0.4
    if style in (7, 8, 16) and lum < 0.16:
        return 4, c
    return 0, np.clip(c * (1.12 if lum > 0.3 else 1.0), 0.03, 0.78)


def bake():
    B, walls, roof = load('geometry.pkl'), load('walls.pkl'), load('roofs.pkl')
    A = attributes(B)
    rec = []
    for i, (b, a) in enumerate(zip(B, A)):
        # one roof, one colour: the surfaces of a building share it unless they clearly differ
        rs = [(j, *roof[i, j]) for j in range(len(b['surf'])) if (i, j) in roof]
        mean = np.average([c for _, _, c in rs], axis=0, weights=[n for _, n, _ in rs]) if rs else np.array([0.12, 0.08, 0.06])
        surf, flat_area, pitched_area, low = [], 0.0, 0.0, 0.0
        own = {j: c for j, _, c in rs}
        for j, s in enumerate(b['surf']):
            col = None
            if s['kind'] in (geom.PITCHED, geom.FLAT):
                c = own.get(j, mean)
                near = np.abs(np.log((c + 0.01) / (mean + 0.01))).max() < 0.55
                col = 0.35 * c + 0.65 * mean if near else c
                if s['kind'] == geom.FLAT:
                    flat_area += s['area']
                else:
                    pitched_area += s['area']
                    low += s['area'] * (s['n'][2] > np.cos(np.radians(14)))
            surf.append({'kind': s['kind'], 'color': col, 'rings': s['rings']})
        lum, st = mean.mean(), a['style']
        if st == 14:
            rm = 7
        elif pitched_area > flat_area:
            rm = 3 if low > 0.6 * pitched_area and not a['town'] and (st in (7, 9, 11) or b['fp'].area > 300) else 1 if st == 12 or (lum < 0.05 and a['seed'] % 5 == 0) else 0
        else:
            rm = 6 if mean[1] > 1.12 * mean[0] and mean[1] > 1.3 * mean[2] and lum < 0.2 else 5 if lum > 0.16 else 2
        measured = i in walls
        wm, wc = wall_material(walls.get(i, BRICK), st, a['seed'], measured, a['steel'])
        name = a['name']
        landmark = name in ('St.-Andreas-Kirche', 'Wartturm', *MILLS)       # drawn by its own model
        rec.append({'o': b['o'], 'lo': b['lo'], 'hi': b['hi'], 'eave': a['eave'], 'ridge': a['ridge'], 'style': st, 'function': a['function'], 'year': 0,
                    'floors': a['floors'], 'wallMat': wm, 'wallColor': wc, 'roofMat': rm, 'seed': a['seed'], 'name': name, 'surfaces': surf,
                    'flags': (1 if measured else 0) | 2 | (8 if st in (1, 2, 3, 4, 5, 6, 12) else 0) | (16 if landmark else 0)})
    tot = write_chunks(AREA, rec)
    import json
    from collections import Counter
    log('bake:', tot, 'styles', dict(sorted(Counter(r['style'] for r in rec).items())), 'walls', dict(sorted(Counter(r['wallMat'] for r in rec).items())),
        'roofs', dict(sorted(Counter(r['roofMat'] for r in rec).items())))
    (AREA.out / 'buildings.meta.json').write_text(json.dumps({'sources': [
        {'name': '3D-Gebäudemodell LoD2, ALKIS, DOP10 2024, 3D-Mesh', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2024 / 2026-10'},
        {'name': 'OpenStreetMap (names, shops)', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'}], **tot},
        indent=1, ensure_ascii=False) + '\n')


def check():
    log('check:', check_chunks(AREA))


STEPS = [parse, photo, mesh, geometry, pixels, light, samples, facades, roofs, bake, check]

if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != AREA.id]
    unknown = set(args) - {f.__name__ for f in STEPS}
    if unknown:
        raise SystemExit(f'unknown part {unknown}; {__doc__}')
    for f in STEPS:
        if not args or f.__name__ in args:
            f()
