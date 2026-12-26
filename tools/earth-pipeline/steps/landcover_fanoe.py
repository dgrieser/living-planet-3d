"""Ground classes and inland water of the Fanø box (Fanø, Esbjerg waterfront, Skallingen) → class.pmtiles, water.bin.gz.

    python steps/landcover_fanoe.py fanoe [fetch|vectors|classify|dunes|quays|water|pack|check …]      (default: all parts in this order)

fetch     spring orthophoto 2026 in colour and near infrared at the pixels of zoom 17, declared field parcels 2026
vectors   every map layer in the pixel grid of zoom 17; road surfaces from centre lines and road edges
classify  one class / field / row-direction raster per zoom-15 block (2048 px) into the cache
dunes     corrects the classes around the dunes: pale spring marram taken for sand, dark tufts on the beach
quays     the harbour front of Nordby, which is as pale and as low as the beach, and the cars on the car parks
pack      512 px tiles z17, majority pyramid down to z13 → class.pmtiles
water     lakes, dune ponds, ditches and streams → water.bin.gz
check     structural self-check of both products

How a pixel gets its class: the map decides what kind of place it is (salt marsh, dune, field, garden, harbour …), photo,
near infrared and laser heights decide what lies there. Every kind of place has a few soft scores per class; the scores are
smoothed along the edges of the photo (guided filter), so the borders stay sharp and there is no speckle. Buildings, roads,
tracks and water are drawn on top from the survey. Photo: flown at low tide in spring, broadleaved plants bare.
"""
from __future__ import annotations

import argparse
import json
import os
import pickle
import sys
import time
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp.config import CLASSES, CLASS_ID, area as get_area, datafordeler_key  # noqa: E402
from lp.fetch import fetch, fetch_all  # noqa: E402

AREA = get_area('fanoe')
RAW = AREA.cache()
ORTHO = RAW / 'landcover_ortho'
WORK = AREA.cache('landcover')
MERC = 20037508.342789244
PX = 2 * MERC / 2**17 / 512                       # web-mercator metres per pixel of zoom 17
X17, _, Y17, _ = AREA.tile_range(17)
OX, OY = -MERC + X17 * 512 * PX, MERC - Y17 * 512 * PX   # north-west corner of the box
GSD = PX * float(np.cos(np.radians(AREA.lat0)))   # metres on the ground per pixel (0.339)
BX, BY = (AREA.x1 - AREA.x0 + 1) * 4, (AREA.y1 - AREA.y0 + 1) * 4   # blocks (zoom 15 tiles) in the box
B, M = 2048, 192                                  # block size and margin in pixels
C = CLASS_ID
WMS = 'https://wms.datafordeler.dk/GeoDanmarkOrto/orto_foraar/1.0.0/WMS'
MARKER = 'https://landbrugsgeodata.fvm.dk/Download/Marker/Marker_2026.zip'


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


def m2px(m):
    return m / GSD


# ------------------------------------------------------------------------------------------------------------- fetch

def part_fetch():
    """RGB and CIR (NIR, R, G) orthophoto, 2048 px per zoom-15 tile; the parcels, clipped to the box."""
    x0, x1, y0, y1 = AREA.tile_range(15)
    s, jobs, key = 2 * MERC / 2**15, [], None
    for layer, tag in (('geodanmark_2026_12_5cm', 'rgb'), ('geodanmark_2026_12_5cm_cir', 'cir')):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                dest = ORTHO / tag / f'{x}_{y}.jpg'
                if dest.exists():
                    continue
                key = key or datafordeler_key()
                bbox = (-MERC + x * s, MERC - (y + 1) * s, -MERC + (x + 1) * s, MERC - y * s)
                jobs.append(dict(url=WMS, dest=dest, timeout=240, params=dict(
                    service='WMS', request='GetMap', version='1.3.0', layers=layer, styles='', crs='EPSG:3857',
                    bbox=','.join(f'{v:.6f}' for v in bbox), width=2048, height=2048, format='image/jpeg', apikey=key)))
    log('orthophoto blocks to load', len(jobs))
    for i in range(0, len(jobs), 56):
        fetch_all(jobs[i:i + 56], workers=7)
    out = RAW / 'marker_2026.gpkg'
    if not out.exists():
        import pyogrio
        z = fetch(MARKER, RAW / 'marker' / 'Marker_2026.zip', timeout=1800)
        shp = next(n for n in zipfile.ZipFile(z).namelist() if n.lower().endswith('.shp'))
        g = pyogrio.read_dataframe(f'/vsizip/{z}/{shp}', bbox=(455300, 6130900, 467900, 6151700), columns=['Afgkode', 'Afgroede'])
        g.to_file(out, driver='GPKG')
        z.unlink()
        z.parent.rmdir()
    log('fetch done')


# ----------------------------------------------------------------------------------------------------------- vectors

#: GeoDanmark road category → default half width in metres where no road edge is mapped
HALF = {'Stor vej': 4.0, 'Fordelingsrute': 4.0, 'Mellem vej': 3.2, 'Lille vej': 2.4, 'Anden vej': 1.7, 'Adgangsvej': 1.5,
        'Hovedsti': 1.1, 'Mindre sti': 0.6, 'Cykelsti langs vej': 1.1, 'Cykelbane langs vej': 0.9}
#: OSM surface → class
SURFACE = {'asphalt': 'asphalt_road', 'paved': 'asphalt_road', 'concrete': 'concrete', 'concrete:plates': 'concrete',
           'paving_stones': 'paving', 'sett': 'cobble', 'cobblestone': 'cobble', 'grass_paver': 'paving', 'pebblestone': 'gravel_track',
           'gravel': 'gravel_track', 'fine_gravel': 'gravel_track', 'compacted': 'gravel_track', 'unpaved': 'gravel_track',
           'dirt': 'dirt_path', 'earth': 'dirt_path', 'ground': 'dirt_path', 'mud': 'dirt_path', 'dirt/sand': 'dune_bare',
           'sand': 'dune_bare', 'woodchips': 'dirt_path', 'wood': 'gravel_track', 'grass': 'rough_grass'}
OSM_HALF = {'path': 0.6, 'footway': 0.7, 'cycleway': 1.1, 'bridleway': 0.8, 'track': 1.3, 'service': 1.5, 'unclassified': 2.2,
            'residential': 2.2, 'tertiary': 3.0, 'pedestrian': 2.0, 'steps': 0.6, 'busway': 3.0}


def to_px(geoms):
    """EPSG:25832 geometries → pixel coordinates of the zoom-17 grid of the box (x right, y down)."""
    import shapely
    from pyproj import Transformer
    t = Transformer.from_crs(25832, 3857, always_xy=True)
    g = shapely.force_2d(np.asarray(geoms, dtype=object))
    xy = shapely.get_coordinates(g)
    x, y = t.transform(xy[:, 0], xy[:, 1])
    return shapely.set_coordinates(g, np.c_[(x - OX) / PX, (OY - y) / PX])


def ribbons(lines, half, edges, reach):
    """Road surfaces as quads: at every 2 m of a centre line the distance to the mapped road edge on both sides.

    lines: pixel geometries; half: default half width (px); edges: STRtree of road edges; reach: longest accepted half width (px).
    → quads (n, 4, 2), line index (n,)"""
    import shapely
    quads, owner = [], []
    step = m2px(2.0)
    for lo in range(0, len(lines), 1500):
        pts, nrm, idx = [], [], []
        for i in range(lo, min(lo + 1500, len(lines))):
            ln = lines[i]
            if ln is None or ln.length < 1:
                continue
            n = max(2, int(np.ceil(ln.length / step)) + 1)
            p = shapely.get_coordinates(shapely.line_interpolate_point(ln, np.linspace(0, ln.length, n)))
            d = np.gradient(p, axis=0)
            d /= np.linalg.norm(d, axis=1)[:, None] + 1e-9
            pts.append(p), nrm.append(np.c_[-d[:, 1], d[:, 0]]), idx.append(np.full(n, i))
        if not pts:
            continue
        lens = [len(p) for p in pts]
        P, N, I = np.vstack(pts), np.vstack(nrm), np.concatenate(idx)
        side = []
        for s in (1, -1):
            w = np.full(len(P), np.nan)
            if edges is not None:
                ray = shapely.linestrings(np.stack([P, P + s * N * reach[I][:, None]], 1))
                a, b = edges.query(ray, predicate='intersects')
                hit = shapely.intersection(ray[a], edges.geometries[b])
                dist = shapely.distance(shapely.points(P[a]), hit)
                order = np.argsort(-dist)
                w[a[order]] = dist[order]                       # the nearest edge is written last
            side.append(w)
        k = 0
        for n in lens:
            sl = slice(k, k + n)
            i = I[k]
            k += n
            ws = []
            for w in side:
                w = w[sl]
                ok = np.isfinite(w) & (w > m2px(0.3))
                if ok.mean() > 0.35:
                    med = np.median(w[ok])
                    w = np.where(ok & (np.abs(w - med) < 0.6 * med + m2px(0.5)), w, med)
                    if n >= 5:
                        w = np.median(np.lib.stride_tricks.sliding_window_view(np.pad(w, 2, 'edge'), 5), axis=1)
                else:
                    w = np.full(n, half[i])
                ws.append(w)
            l, r = P[sl] + N[sl] * ws[0][:, None], P[sl] - N[sl] * ws[1][:, None]
            quads.append(np.stack([l[:-1], l[1:], r[1:], r[:-1]], 1))
            owner.append(np.full(n - 1, i))
            # round caps so that consecutive lines join without a notch
            for e in (0, -1):
                c, rad = P[sl][e], min(ws[0][e], ws[1][e])
                a = np.linspace(0, 2 * np.pi, 9)[:8] + np.pi / 8
                ring = c + rad * np.c_[np.cos(a), np.sin(a)]
                quads.append(np.stack([ring[[0, 1, 2, 3]], ring[[3, 4, 7, 0]], ring[[4, 5, 6, 7]]]))
                owner.append(np.full(3, i))
    return np.concatenate(quads), np.concatenate(owner)


def part_vectors():
    import geopandas as gpd
    import pyogrio
    import shapely
    from shapely import STRtree
    gd = RAW / 'geodanmark.gpkg'
    V = {}

    def layer(name, *cols):
        d = pyogrio.read_dataframe(gd, layer=name, columns=list(cols), force_2d=True)
        V[name] = {'g': to_px(d.geometry.values), **{c: d[c].to_numpy(dtype=object) for c in cols}}
        return V[name]

    for name, *cols in (('Bygning', 'bygningstype'), ('Skov', 'anvendelse'), ('KratBevoksning',), ('Hede',), ('SandKlit',),
                        ('Vaadomraade',), ('Soe',), ('Bassin', 'bassintype'), ('LavBebyggelse',), ('HoejBebyggelse',), ('Bykerne',),
                        ('Erhverv',), ('TekniskAreal', 'arealtype'), ('Begravelsesomraade',), ('Havn', 'havnetype'), ('Parkering',),
                        ('Kyst',), ('Jernbane', 'synligjernbane'), ('Helle',), ('TekniskAnlaegFlade',),
                        ('Vandloebsmidte', 'vandloebstype', 'midtebredde', 'faldretning', 'synligvandloebsmidte'),
                        ('Vandloebskant',), ('Afvandingsgroeft',)):
        layer(name, *cols)
    nat = pyogrio.read_dataframe(RAW / 'nature_types.gpkg', force_2d=True)
    V['nature'] = {'g': to_px(nat.geometry.values), 'kode': nat.Natyp_kode.to_numpy(int)}
    mk = pyogrio.read_dataframe(RAW / 'marker_2026.gpkg', force_2d=True)
    V['marker'] = {'g': to_px(mk.geometry.values), 'code': mk.Afgkode.fillna(0).to_numpy(int)}

    osm = pyogrio.read_dataframe(RAW / 'osm.gpkg', layer='areas')
    tags = [json.loads(t) for t in osm.tags]
    keep = ('landuse', 'natural', 'leisure', 'golf', 'amenity', 'surface', 'water', 'wetland', 'sport', 'man_made', 'leaf_type', 'highway', 'tourism', 'area:highway')
    sel = [i for i, t in enumerate(tags) if any(k in t for k in keep) and 'building' not in t and t.get('place') is None]
    V['osm'] = {'g': to_px(osm.geometry.values[sel]), 'tags': np.array([{k: tags[i][k] for k in keep if k in tags[i]} for i in sel], dtype=object)}

    # --- roads and paths
    ol = pyogrio.read_dataframe(RAW / 'osm.gpkg', layer='lines', columns=['highway', 'surface', 'width', 'tunnel', 'bridge', 'layer', 'tags'])
    ol = ol[ol.highway.notna() & ~ol.highway.isin(['proposed', 'construction', 'platform', 'corridor'])]
    og = to_px(ol.geometry.values)
    osurf = ol.surface.fillna('').to_numpy(object)
    ohw = ol.highway.to_numpy(object)
    vm = pyogrio.read_dataframe(gd, layer='Vejmidte', columns=['vejmidtetype', 'vejkategori', 'overflade'], force_2d=True)
    vk = pyogrio.read_dataframe(gd, layer='Vejkant', columns=['type'], force_2d=True)
    vg = to_px(vm.geometry.values)
    edges = STRtree(np.concatenate([to_px(vk.geometry.values)]))
    half = m2px(np.array([HALF.get(k, 1.5) for k in vm.vejkategori]))
    reach = half * 1.7 + m2px(1.5)
    quads, own = ribbons(vg, half, edges, reach)
    # surface: majority of the OSM lines that run along the centre line
    otree = STRtree(og)
    cls = np.zeros(len(vg), np.uint8)
    paved = (vm.overflade == 'Befæstet').to_numpy()
    cat = vm.vejkategori.to_numpy(object)
    for i, g in enumerate(vg):
        pts = shapely.line_interpolate_point(g, np.linspace(0.1, 0.9, 5), normalized=True)
        a, b = otree.query(pts, predicate='dwithin', distance=m2px(3.5))
        votes = {}
        for j in b:
            if osurf[j]:
                votes[osurf[j]] = votes.get(osurf[j], 0) + 1
        s = max(votes, key=votes.get) if votes else ''
        k = SURFACE.get(s)
        path = cat[i] in ('Hovedsti', 'Mindre sti', 'Cykelsti langs vej', 'Cykelbane langs vej')
        if k is None:
            k = ('asphalt_road' if paved[i] else 'dirt_path') if path else ('asphalt_road' if paved[i] else 'gravel_track')
        if k == 'asphalt_road' and (cat[i] in ('Adgangsvej', 'Anden vej') or path):
            k = 'asphalt_yard'
        if k in ('rough_grass', 'dirt_path', 'dune_bare') and paved[i] and not path:
            k = 'gravel_track'
        cls[i] = C[k]
    rank = np.array([{'Stor vej': 9, 'Fordelingsrute': 9, 'Mellem vej': 8, 'Lille vej': 7, 'Anden vej': 5, 'Adgangsvej': 4, 'Hovedsti': 3}.get(k, 2) for k in cat])
    # OSM lines that GeoDanmark does not have (small paths in the dunes, on the beach, in gardens)
    vbuf = STRtree(vg)
    extra, ecls, ehalf = [], [], []
    for g, s, h in zip(og, osurf, ohw):
        if h not in OSM_HALF or s == 'grass':
            continue
        pts = shapely.line_interpolate_point(g, np.linspace(0.05, 0.95, 7), normalized=True)
        a, _ = vbuf.query(pts, predicate='dwithin', distance=m2px(4))
        if len(np.unique(a)) >= 4:
            continue
        k = SURFACE.get(s, 'gravel_track' if h in ('service', 'track', 'residential', 'unclassified') else 'dirt_path')
        extra.append(g), ecls.append(C['asphalt_yard'] if k == 'asphalt_road' else C[k]), ehalf.append(m2px(OSM_HALF[h]))
    ehalf = np.array(ehalf)
    eq, eo = ribbons(np.array(extra, dtype=object), ehalf, edges, ehalf * 1.7 + m2px(1))
    q = np.concatenate([eq, quads])
    qc = np.concatenate([np.array(ecls, np.uint8)[eo], cls[own]])
    qr = np.concatenate([np.ones(len(eo), int), rank[own]])
    qpath = np.concatenate([np.ones(len(eo), bool), np.isin(cat[own], ['Hovedsti', 'Mindre sti'])])
    order = np.argsort(qr, kind='stable')
    V['road'] = {'q': q[order].astype(np.float32), 'cls': qc[order], 'rank': qr[order].astype(np.uint8), 'path': qpath[order]}
    log('road quads', len(q), 'extra OSM lines', len(extra))

    # streams wider than 2.5 m: from bank to bank
    vl = V['Vandloebsmidte']
    k = [i for i in range(len(vl['g'])) if vl['vandloebstype'][i] == 'Almindelig' and vl['midtebredde'][i] in ('2.5-12', '12-')]
    sg, sh = vl['g'][k], m2px(np.array([1.6 if vl['midtebredde'][i] == '2.5-12' else 6.0 for i in k]))
    sq, _ = ribbons(sg, sh, STRtree(V['Vandloebskant']['g']), np.maximum(sh * 2.5, m2px(6)))
    V['streams'] = {'q': sq.astype(np.float32), 'box': np.c_[sq.min(1), sq.max(1)]}

    # car parks: closed outlines become areas
    pk = list(shapely.polygonize(list(V['Parkering']['g'])).geoms) if len(V['Parkering']['g']) else []
    V['parking'] = {'g': np.array(pk, dtype=object)}
    with open(WORK / 'vectors.pkl', 'wb') as f:
        pickle.dump(V, f, protocol=5)
    log('vectors', {k: len(next(iter(v.values()))) for k, v in V.items()})


# ---------------------------------------------------------------------------------------------------- block features

_vec = None


def vectors():
    global _vec
    if _vec is None:
        from shapely import STRtree
        with open(WORK / 'vectors.pkl', 'rb') as f:
            _vec = pickle.load(f)
        for v in _vec.values():
            if 'g' in v:
                v['tree'] = STRtree(v['g'])
        q = _vec['road']['q']
        _vec['road']['box'] = np.c_[q.min(1), q.max(1)]
    return _vec


class Block:
    """All sources of one window of the pixel grid: x, y = first column / row, w × h pixels."""

    def __init__(self, x, y, w, h):
        self.x, self.y, self.w, self.h = x, y, w, h
        self.V = vectors()

    # rasters
    def ortho(self, tag):
        out = np.full((self.h, self.w, 3), 255, np.uint8)
        for ty in range(max(0, self.y // B), min(BY - 1, (self.y + self.h - 1) // B) + 1):
            for tx in range(max(0, self.x // B), min(BX - 1, (self.x + self.w - 1) // B) + 1):
                p = ORTHO / tag / f'{AREA.x0 * 4 + tx}_{AREA.y0 * 4 + ty}.jpg'
                im = cv2.imread(str(p)) if p.exists() else None
                if im is None:
                    continue
                ax, ay = max(self.x, tx * B), max(self.y, ty * B)
                bx, by = min(self.x + self.w, tx * B + B), min(self.y + self.h, ty * B + B)
                out[ay - self.y:by - self.y, ax - self.x:bx - self.x] = im[ay - ty * B:by - ty * B, ax - tx * B:bx - tx * B, ::-1]
        return out

    def warp(self, path):
        import rasterio
        from rasterio.enums import Resampling
        from rasterio.transform import from_origin
        from rasterio.vrt import WarpedVRT
        with rasterio.open(path) as s, WarpedVRT(s, crs='EPSG:3857', transform=from_origin(OX + self.x * PX, OY - self.y * PX, PX, PX),
                                                 width=self.w, height=self.h, resampling=Resampling.bilinear) as v:
            return v.read(1)

    def heights(self):
        """terrain (land: DHM, sea floor: composite of the terrain step), height above ground"""
        fine, coarse = self.warp(RAW / 'dtm_04.vrt'), self.warp(RAW / 'dtm_2m.tif')
        dtm = np.where(fine > -100, fine, coarse)
        sf, sc = self.warp(RAW / 'dsm_04.vrt'), self.warp(RAW / 'dsm_2m.tif')
        dsm = np.where((sf > -100) & (fine > -100), sf, sc)
        nd = np.clip(dsm - dtm, 0, 60)
        dem = self.warp(RAW / 'dem_1m.tif')
        wet = np.abs(dtm) < 0.02                      # water mask of the DHM: sea and flats that were wet
        return np.where(wet | (dtm < -100), dem, dtm).astype(np.float32), nd.astype(np.float32), wet

    def burn_quads(self, where, name='road', value=None):
        """Mask (or class) of road / stream quads. where(class, rank) → selection"""
        from rasterio.features import rasterize
        from rasterio.transform import Affine
        r = self.V[name]
        bx = r['box']
        k = (bx[:, 0] < self.x + self.w) & (bx[:, 2] > self.x) & (bx[:, 1] < self.y + self.h) & (bx[:, 3] > self.y)
        q = r['q'][k]
        c = r['cls'][k] if 'cls' in r else np.ones(len(q), np.uint8)
        if where is not None:
            sel = where(c, r['rank'][k])
            q, c = q[sel], c[sel]
        if not len(q):
            return np.zeros((self.h, self.w), bool if value is None else np.uint8)
        ring = np.concatenate([q, q[:, :1]], 1).astype(float)
        a = rasterize([({'type': 'Polygon', 'coordinates': [p.tolist()]}, int(v) if value else 1) for p, v in zip(ring, c)],
                      out_shape=(self.h, self.w), fill=0, transform=Affine(1, 0, self.x, 0, 1, self.y), dtype='uint8')
        return a if value else a > 0

    # vectors
    def polys(self, name, where=None):
        from shapely import box
        v = self.V[name]
        i = v['tree'].query(box(self.x, self.y, self.x + self.w, self.y + self.h))
        if where is not None:
            i = np.array([k for k in i if where(k)], int)
        return i

    def burn(self, name, where=None, value=None, buffer=0.0, out=None):
        """Mask (or values) of a polygon layer; buffer in metres."""
        import shapely
        from rasterio.features import rasterize
        from rasterio.transform import Affine
        i = self.polys(name, where)
        typ = np.uint8 if value is None else np.int32
        if len(i) == 0:
            return np.zeros((self.h, self.w), bool if value is None else typ)
        g = self.V[name]['g'][i]
        if buffer:
            g = shapely.buffer(g, m2px(buffer), quad_segs=4)
        vals = np.ones(len(i), int) if value is None else [int(value(k)) for k in i]
        a = rasterize([(p, v) for p, v in zip(g, vals) if not p.is_empty], out_shape=(self.h, self.w), fill=0,
                      transform=Affine(1, 0, self.x, 0, 1, self.y), dtype='int32')
        return a.astype(bool) if value is None else a


# -------------------------------------------------------------------------------------------------------- classifier

#: mean high water, and the level below which the ground is practically always under water (m DVR90)
MHW, LOW = 0.75, -1.0
#: highest storm tides (m)
STORM = 4.2
#: average sun of the photo (from the shading of the dune slopes): brightness = 1.03 + 0.05·nx + 0.52·ny (x east, y south)
SUN = (0.05, 0.52, 1.03)

F = ('I', 'V', 'G', 'T', 'R', 'P')
#: hand-set prototypes: haze-free brightness, NDVI, greenness, texture, relief (m), position above the surroundings (m); (mean, sigma)
PROTO = {
    'dune_bare':   [dict(I=(212, 26), V=(-.09, .035), G=(.035, .05), Y=(.13, .08)), dict(I=(176, 14), V=(-.11, .03), G=(.02, .03), T=(9, 6), Y=(.17, .07))],
    'dune_marram': [dict(I=(162, 24), V=(-.04, .035), G=(.03, .04), T=(26, 8), Y=(.32, .07))],
    'dune_grey':   [dict(I=(138, 18), V=(0, .04), G=(.055, .035), T=(13, 4.5), Y=(.28, .07)),
                    dict(I=(118, 20), V=(.1, .06), G=(.12, .05), T=(8, 5), Y=(.42, .1)),
                    dict(I=(113, 13), V=(-.01, .04), G=(.04, .03), T=(13, 5), Y=(.4, .1))],
    'rough_grass': [dict(I=(148, 22), V=(-.03, .04), G=(.02, .035), T=(11, 4), Y=(.38, .08), R=(.1, .15))],
    'meadow':      [dict(I=(112, 24), V=(.17, .08), G=(.15, .06), T=(6, 5), Y=(.48, .12), R=(.08, .15))],
    'heath':       [dict(I=(76, 17), V=(.025, .045), G=(-.01, .035), T=(10, 6), Y=(.46, .13))],
    'bog':         [dict(I=(114, 13), V=(0, .04), G=(-.025, .03), T=(8, 4), Y=(.41, .08), P=(-.5, .6)),
                    dict(I=(66, 18), V=(-.12, .05), G=(-.02, .05), T=(8, 6), R=(.08, .15), P=(-.2, .3))],
    'reed':        [dict(I=(58, 15), V=(-.2, .06), G=(-.03, .05), T=(7, 6), R=(.05, .08), P=(-.2, .3))],
    'salt_marsh':  [dict(I=(110, 24), V=(0, .09), G=(.03, .06), T=(8, 6), R=(.08, .1)), dict(I=(78, 16), V=(-.09, .06), G=(-.02, .05), T=(9, 6), R=(.08, .1)),
                    dict(I=(140, 18), V=(.02, .07), G=(.04, .05), T=(8, 6), R=(.08, .1))],
    'mud_flat':    [dict(I=(82, 22), V=(-.24, .08), G=(.02, .06), T=(6, 5))],
    'beach_wet':   [dict(I=(165, 30), V=(-.2, .07), G=(.05, .05), T=(4, 4))],
    'beach_dry':   [dict(I=(205, 26), V=(-.13, .04), G=(.05, .05), T=(5, 5))],
    'lawn':        [dict(I=(92, 26), V=(.22, .1), G=(.2, .09), T=(8, 7)), dict(I=(45, 18), V=(.45, .15), G=(.3, .1))],
    'garden_bed':  [dict(I=(66, 16), V=(.0, .06), G=(.0, .05), T=(12, 7), Y=(.4, .15))],
    'paving':      [dict(I=(165, 32), V=(-.17, .05), G=(.01, .03), T=(14, 10), Y=(.06, .08)), dict(I=(115, 22), V=(-.17, .05), G=(.01, .03), T=(14, 10), Y=(.06, .1)),
                    dict(I=(185, 20), V=(-.17, .05), G=(.02, .03), T=(16, 10), Y=(.17, .08))],
}
KEYS = list(PROTO)
#: log-prior of the classes per kind of place; a class that is not named gets the last value
PRIOR = {
    'dune_west':  (dict(dune_bare=0, dune_marram=.8, dune_grey=0, rough_grass=-1, heath=-1.5, bog=-2, reed=-5, meadow=-1.5), -30),
    'dune':       (dict(dune_bare=0, dune_marram=-.5, dune_grey=.3, rough_grass=0, heath=.3, bog=-.3, reed=-5, meadow=-1.5), -30),
    'hollow':     (dict(dune_bare=-.5, dune_marram=-2.5, dune_grey=-1, rough_grass=0, heath=-.3, bog=1.2, reed=-1, meadow=-1.5), -30),
    'marsh':      (dict(salt_marsh=1.5, reed=.3, mud_flat=-1.5, rough_grass=-1.5, dune_bare=-1, dune_marram=-3, dune_grey=-2.5, heath=-6, bog=-6, meadow=-3), -30),
    'grass':      (dict(meadow=.5, rough_grass=.6, dune_grey=-1.5, dune_bare=-1.5, dune_marram=-4, heath=-2, bog=-2, reed=-5), -30),
    'tidal':      (dict(beach_dry=0, beach_wet=0, mud_flat=0, salt_marsh=-1.2, dune_marram=-1.5, reed=-4), -30),
    'village':    (dict(lawn=.8, rough_grass=-.2, paving=.6, garden_bed=-.8, dune_bare=-2.5), -30),
    'cottage':    (dict(lawn=-.6, paving=-.6, dune_bare=.2, dune_marram=.3, dune_grey=.3, rough_grass=0, heath=-.3, garden_bed=-2.5, bog=-2.5, meadow=-2), -30),
}
#: declared crop → class (others: the photo decides); grassland outside the salt marshes becomes field_grass / meadow
CROPS = {1: 'other_cereal', 3: 'other_cereal', 210: 'other_cereal', 213: 'other_cereal', 218: 'maize', 152: 'root_crop', 450: 'other_crop',
         324: 'other_crop', **{k: 'field_grass' for k in (247, 260, 263, 264, 268, 259)}, **{k: 'meadow' for k in (250, 251, 252, 254, 255, 257, 276, 310)}}


def blur(a, metres):
    return cv2.GaussianBlur(a, (0, 0), m2px(metres), borderType=cv2.BORDER_REPLICATE)


def box(a, r):
    return cv2.blur(a, (2 * r + 1, 2 * r + 1), borderType=cv2.BORDER_REPLICATE)


def guided(scores, guide, r, eps, weight=None):
    """Guided filter of a stack of score planes with one grey guide (He et al.), optionally with a confidence per pixel."""
    w = np.ones_like(guide) if weight is None else weight
    wm = box(w, r) + 1e-6
    mg = box(guide * w, r) / wm
    var = box(guide * guide * w, r) / wm - mg * mg + eps
    out = []
    for p in scores:
        mp = box(p * w, r) / wm
        a = (box(guide * p * w, r) / wm - mg * mp) / var
        b = mp - a * mg
        out.append(box(a, r) * guide + box(b, r))
    return np.stack(out)


def big(mask, m2):
    """Drops connected parts below an area in m²."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    keep = st[:, cv2.CC_STAT_AREA] >= m2 / GSD**2
    keep[0] = False
    return keep[lab]


def features(b, known=None):
    """Colour features free of haze and slope shading, plus height features. known: ground that is drawn from the survey later
    (roads, houses, water) – it does not take part in the texture of its surroundings."""
    rgb, cir = b.ortho('rgb'), b.ortho('cir')
    h, nd, wet = b.heights()
    f = {'h': h, 'nd': nd, 'wet': wet, 'gap': (rgb.min(2) >= 254) & (cir.min(2) >= 254)}
    r = rgb[..., 0].astype(np.float32)
    g = np.maximum(rgb[..., 1].astype(np.float32) - 30, 0) * 1.133
    bl = np.maximum(rgb[..., 2].astype(np.float32) - 65, 0) * 1.342
    n = cir[..., 0].astype(np.float32)
    hs = blur(h, .7)
    gx, gy = cv2.Sobel(hs, cv2.CV_32F, 1, 0, ksize=3) / 8 / GSD, cv2.Sobel(hs, cv2.CV_32F, 0, 1, ksize=3) / 8 / GSD
    nz = 1 / np.sqrt(1 + gx * gx + gy * gy)
    lit = np.clip((SUN[2] - SUN[0] * gx - SUN[1] * gy) * nz / SUN[2], .6, 1.3)
    f['slope'] = np.hypot(gx, gy)
    raw = (r + g + bl) / 3
    f['raw'] = raw
    s = lambda a: cv2.GaussianBlur(a, (0, 0), 1.3)
    rs, gs, bs, ns = s(r), s(g), s(bl), s(n)
    grey = (rs + gs + bs) / 3
    f['I'] = grey / lit
    f['V'] = (ns - rs) / (ns + rs + 12)
    f['G'] = (gs - (rs + bs) / 2) / (grey + 12)
    f['Y'] = (rs - bs) / (grey + 12)
    f['N'] = ns
    free = np.ones_like(raw) if known is None else (~known).astype(np.float32)
    hp = np.clip(raw - blur(raw * free, 2.0) / (blur(free, 2.0) + .02), -45, 45) * free
    f['T'] = np.sqrt(np.maximum(blur(hp * hp, 1.6) / (blur(free, 1.6) + .02), 0))
    d = h - blur(h, 9)
    f['R'] = np.sqrt(np.maximum(blur(d * d, 9), 0))
    f['P'] = blur(h, 1.0) - blur(h, 22)
    return f


def nature_scores(f, places):
    """Soft class scores: best prototype + prior of the kind of place. places: {name: weight plane 0…1}"""
    out = np.empty((len(KEYS),) + f['I'].shape, np.float32)
    for k, key in enumerate(KEYS):
        best = None
        for p in PROTO[key]:
            q = np.zeros_like(f['I'])
            for name, (mu, sg) in p.items():
                z = (f[name] - mu) / sg
                if key == 'dune_bare' and name == 'I':
                    z = np.minimum(z, 0)                       # brighter than the prototype is still sand
                q -= .5 * np.minimum(z * z, 12)
            q += .35 * (len(p) - 7)                            # features that are not used cost the average penalty
            best = q if best is None else np.maximum(best, q)
        prior = np.zeros_like(best)
        for place, w in places.items():
            tab, rest = PRIOR[place]
            prior += w * tab.get(key, rest)
        out[k] = best + prior
    out -= out.max(0)
    np.exp(np.maximum(out, -25), out)
    out /= out.sum(0)
    return out


def sieve(cls, m2, mask=None):
    from rasterio.features import sieve as gdal_sieve
    out = gdal_sieve(cls.astype(np.uint8), max(2, int(m2 / GSD**2)), connectivity=4)
    return np.where(mask, out, cls) if mask is not None else out


def classify_window(b, debug=None):
    V_ = b.V
    shape = (b.h, b.w)
    building = b.burn('Bygning')
    lake = b.burn('Soe') | b.burn('Bassin')
    road = b.burn_quads(lambda c, rank: (rank >= 4) | (c == C['asphalt_road']))
    ditch = ditches(b)
    known = cv2.dilate((building | lake | road | ditch).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
    f = features(b, known)
    h, nd, wet = f['h'], f['nd'], f['wet']
    osm = V_['osm']['tags']
    nat = {k: b.burn('nature', lambda i, c=c: V_['nature']['kode'][i] == c) for c, k in enumerate(('eng', 'hede', 'mose', 'overdrev', 'strandeng', 'soe'), 1)}
    tag = lambda key, *vals: b.burn('osm', lambda i: osm[i].get(key) in vals)
    skov, krat = b.burn('Skov'), b.burn('KratBevoksning')
    klit, hede, vaad = b.burn('SandKlit'), b.burn('Hede'), b.burn('Vaadomraade')
    town = b.burn('LavBebyggelse') | b.burn('HoejBebyggelse') | b.burn('Bykerne') | b.burn('Erhverv') | b.burn('TekniskAreal')
    near_house = b.burn('Bygning', buffer=14.0)
    main = mainland(b)
    marker = b.burn('marker', value=lambda i: i + 1)
    code = np.concatenate([[0], V_['marker']['code']])[marker]
    coast = tag('natural', 'beach', 'sand', 'shoal') | tag('wetland', 'tidalflat') | wet

    # ---- kinds of place
    dune_area = nat['overdrev'] | nat['hede'] | klit | hede
    wild = dune_area | nat['mose'] | nat['strandeng'] | nat['eng'] | vaad | skov | krat
    urban = (town | (main & ~wild)) & ~coast & (marker == 0)
    # open tidal land: beach and flats, up to where sand or water ends
    pale = (f['I'] > 150) & (f['V'] < -.075)
    seaside = coast | ((h < 2.6) & ~urban & ~lake & (pale | (h < .5)) & ~nat['mose'])
    seaside &= ~building
    seaside = (big(seaside, 4000) & (h < 3.4)) | wet
    # the beach polygon of OSM runs over the first dunes: above 2.2 m only what looks like sand stays beach
    seaside &= wet | (h < 2.2) | (blur((pale & (f['T'] < 16)).astype(np.float32), 2) > .6)
    marsh = (nat['strandeng'] | (vaad & (h < 2.7)) | tag('wetland', 'saltmarsh')) & ~seaside & ~(nat['mose'] | nat['overdrev'])
    marsh |= (h < 1.7) & ~urban & ~seaside & ~skov & (marker == 0) & ~lake
    # high parts of the mapped salt meadow are dunes and dry grass
    low = 1 / (1 + np.exp(np.clip((blur(h, 3) - 3.0) / .22, -30, 30)))
    west = young_dune(b)

    w = {}
    rest = np.ones(shape, np.float32)

    def take(name, mask, soft=1.5):
        nonlocal rest
        p = np.clip(blur(mask.astype(np.float32), soft) if soft else mask.astype(np.float32), 0, 1) * rest
        w[name] = w.get(name, 0) + p
        rest = rest - p

    take('tidal', seaside, 0)
    take('village', urban, 0)
    take('cottage', near_house & ~urban, 3)
    p = blur(marsh.astype(np.float32), 1.5) * low * rest
    w['marsh'] = p
    rest = rest - p
    take('grass', marsh & (f['R'] < .2), 3)
    take('hollow', nat['mose'] | (vaad & ~nat['overdrev']), 3)
    take('grass', nat['eng'] | ((marker > 0) & ~hede & ~nat['hede']) | (~wild & ~near_house & ~main), 2)
    p = rest * west
    w['dune_west'], w['dune'] = p, rest - p

    s = nature_scores(f, w)
    # woody plants up to 2.5 m; the laser saw them in February, reeds are as thin as grass to it
    ix = {k: i for i, k in enumerate(KEYS)}
    shrub = np.clip((blur(nd, .5) - .45) / .5, 0, 1)
    # shadows of houses and trees say little: let the neighbours decide
    conf = np.clip((f['raw'] - 28) / 40, .08, 1)
    conf = np.where(w['village'] + w['cottage'] > .3, conf, np.maximum(conf, .5)) * (1 - .8 * np.clip(nd / .6, 0, 1) * (w['village'] > .3))
    conf = np.where(known, .02, conf).astype(np.float32)
    guide = np.clip(f['raw'] / 255, 0, 1).astype(np.float32)
    g1 = guided(s, guide, 3, .003, conf)
    if (w['village'] > .3).any():
        g2 = guided(s, guide, 3, .002, conf)
        vil = (w['village'] > .3)[None]
        g1 = np.where(vil, g2, g1)
    lab = np.array([C[k] for k in KEYS], np.uint8)
    cls = lab[g1.argmax(0)]
    if debug is not None:
        debug.update(f=f, w=w, s=g1)

    # ---- tidal land: water level decides dry / wet, brightness sand / mud
    hh = blur(h, 1.2)
    t = seaside
    sandy = np.isin(cls, (C['beach_dry'], C['beach_wet'], C['mud_flat'], C['dune_bare']))
    tone = blur(f['I'], 2.5)
    mud = (tone < 118 + 14 * np.clip(hh, -1, .5)) & (hh < MHW + .25)
    ooze = (f['N'] < 60) & (tone < 135)                         # water in the picture: the bed is that of the flat around it
    sand_side = open_coast(b)
    mud = np.where(ooze | f['gap'], ~sand_side, mud)
    # storm tides reach some four metres: bare sand higher up is that of the dunes
    floor = np.where(mud, C['mud_flat'], np.where(hh < MHW, C['beach_wet'], np.where(hh < STORM, C['beach_dry'], C['dune_bare'])))
    floor = np.where(hh < LOW, C['sea'], floor)
    cls = np.where(t & (sandy | (hh < .1) | f['gap']), floor, cls)
    # no plants (only algae, mussels) below the pioneer zone
    # ---- salt marsh creeks: narrow, lower than their banks, without plants
    if (w['marsh'] > .3).any():
        depth = cv2.morphologyEx(blur(h, .4), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))) - h
        creek = (w['marsh'] > .3) & (depth > .16) & (f['V'] < .03) & (f['I'] < 125)
        creek = big(cv2.morphologyEx(creek.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8)) > 0, 12)
        cls = np.where(creek, C['mud_flat'], cls)

    # ---- fields
    crop = np.zeros(shape, np.uint8)
    for c0, name in CROPS.items():
        crop[code == c0] = C[name]
    sown = np.isin(crop, [C[k] for k in ('other_cereal', 'maize', 'root_crop', 'other_crop')])
    field = (crop > 0) & (sown | ((w['marsh'] < .5) & ~dune_area & ~nat['mose'] & ~seaside)) & ~building
    wet_spot = np.isin(cls, (C['bog'], C['reed'])) & ~sown
    cls = np.where(field & ~wet_spot, crop, cls)
    fid = np.where(field, 1 + (marker * 97) % 255, 0).astype(np.uint8)

    # ---- woods and scrub
    cls = woods(b, f, cls, nd, skov, krat, urban, w, tag, field, building)
    # ---- hard surfaces in villages, by tone and size
    cls = yards(b, f, cls, w, urban, main, building, tag)
    cls = np.where(w['village'] > .5, sieve(cls, 3), sieve(cls, 5))

    # ---- drawn on top: what the survey knows exactly
    cls, fid = overlays(b, f, cls, fid, tag, w, seaside, lake, ditch, building, main)
    direction = np.zeros(shape, np.uint8)
    if fid.any():
        direction = np.concatenate([[0], field_dirs()])[marker].astype(np.uint8) * (fid > 0)
    return cls.astype(np.uint8), np.where(is_field(cls), fid, 0).astype(np.uint8), np.where(is_field(cls), direction, 0).astype(np.uint8)


FIELD_CLASSES = [C[k] for k in ('winter_wheat', 'maize', 'rapeseed', 'root_crop', 'other_cereal', 'field_grass', 'bare_soil', 'other_crop', 'meadow')]


def is_field(cls):
    return np.isin(cls, FIELD_CLASSES)


def region(b, ring, soft=0.0, q=8):
    """A hand-drawn region (lon, lat) → mask, or 0…1 with a soft edge in metres."""
    from pyproj import Transformer
    x, y = Transformer.from_crs(4326, 3857, always_xy=True).transform(*np.array(ring, float).T)
    p = np.c_[(x - OX) / PX - b.x, (OY - y) / PX - b.y]
    # drawn at 1/q of the size and enlarged: these borders are not sharp anyway
    m = np.zeros((b.h // q + 1, b.w // q + 1), np.uint8)
    cv2.fillPoly(m, [np.int32(np.round(p / q * 16))], 1, cv2.LINE_8, 4)
    m = m.astype(np.float32)
    if soft:
        m = cv2.GaussianBlur(m, (0, 0), m2px(soft) / q)
    m = cv2.resize(m, (m.shape[1] * q, m.shape[0] * q), interpolation=cv2.INTER_LINEAR)[:b.h, :b.w]
    return m if soft else m > .5


def mainland(b):
    """Esbjerg and its harbour (everything north-east of the fairway)."""
    return region(b, [(8.378, 55.512), (8.405, 55.4905), (8.4155, 55.4795), (8.4125, 55.4745), (8.424, 55.466), (8.4395, 55.4585),
                      (8.4620, 55.4500), (8.4760, 55.4420), (8.56, 55.42), (8.60, 55.53), (8.35, 55.53)])


def young_dune(b):
    """The belt of white and yellow dunes along the west coast and the drift dunes north-west of Sønderho, 0…1."""
    a = region(b, [(8.3480, 55.4560), (8.3600, 55.4570), (8.3640, 55.4430), (8.3710, 55.4350), (8.3800, 55.4230), (8.3920, 55.4070), (8.4060, 55.3880),
                   (8.4200, 55.3650), (8.4330, 55.3500), (8.4520, 55.3430), (8.4800, 55.3405), (8.4800, 55.3330), (8.4300, 55.3380), (8.4050, 55.3700),
                   (8.3780, 55.4080), (8.3500, 55.4350), (8.3400, 55.4480)], 60)
    c = region(b, [(8.4180, 55.3820), (8.4230, 55.3820), (8.4330, 55.3700), (8.4470, 55.3560), (8.4620, 55.3480), (8.4740, 55.3450), (8.4700, 55.3410),
                   (8.4500, 55.3440), (8.4370, 55.3560), (8.4260, 55.3680)], 60)
    return np.maximum(a, c)


def open_coast(b):
    """Side of the North Sea and the fairway: sand floor; the rest is the Wadden Sea with mud."""
    return region(b, [(8.20, 55.53), (8.365, 55.53), (8.385, 55.487), (8.398, 55.470), (8.4035, 55.460), (8.4010, 55.4470), (8.38, 55.42), (8.41, 55.37),
                      (8.4400, 55.3420), (8.4700, 55.3400), (8.4720, 55.3300), (8.4720, 55.30), (8.20, 55.30)])


def woods(b, f, cls, nd, skov, krat, urban, w, tag, field, building):
    """Forest floor by the canopy above it, scrub, clearings."""
    tall = blur((nd > 2.4).astype(np.float32), 2.0)
    crown = blur((nd > 1.2).astype(np.float32), 2.0)
    wood = (tall > .45) | (skov & (crown > .4))
    wood = big(cv2.morphologyEx((wood & ~building).astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))) > 0, 250)
    vill = w['village'] > .3
    wood &= ~vill | (skov | tag('landuse', 'forest') | tag('natural', 'wood'))
    wood &= ~big(~blur_mask(crown > .25, 1.5), 60)
    ever = blur(np.clip((f['V'] - .1) / .12, 0, 1) * (nd > 1.2), 4) / (blur((nd > 1.2).astype(np.float32), 4) + .02)
    kind = np.where(ever > .55, C['forest_conifer'], np.where(ever > .3, C['forest_mixed'], C['forest_deciduous']))
    eaves = cv2.dilate(building.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
    bush = np.clip((nd - .35) / .4, 0, 1) * ~eaves
    # a single tree in a garden stands on the lawn; hedges and bushes have a bed
    bush = np.where(vill, bush * np.clip((3.2 - blur(nd, .7)) / .6, 0, 1), bush)
    shrub = big(blur(bush.astype(np.float32), .5) > .5, 4) & ~wood & ~building
    low = np.where(vill, C['garden_bed'], C['scrub'])
    hold = np.isin(cls, (C['reed'],)) & (nd < 2.2)
    out = np.where(shrub & ~hold & ~(vill & (cls == C['paving']) & (nd < .8)), low, cls)
    out = np.where(wood, kind, out)
    out = np.where((krat | tag('natural', 'scrub')) & ~wood & np.isin(cls, (C['heath'], C['rough_grass'], C['bog'], C['dune_grey'], C['garden_bed'])) & ~vill & (crown > .1), C['scrub'], out)
    return out.astype(np.uint8)


def blur_mask(m, metres):
    return blur(m.astype(np.float32), metres) > .5


def yards(b, f, cls, w, urban, main, building, tag):
    """The one 'paving' class of the classifier → asphalt, slabs, gravel, concrete."""
    hard = cls == C['paving']
    if not hard.any():
        return cls
    yellow, tone = blur(f['Y'], 1.2), blur(f['I'], 1.2)
    wide = cv2.morphologyEx((hard | building).astype(np.uint8), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))) > 0
    kind = np.where(yellow > .3, C['gravel_track'], np.where(wide & main, C['asphalt_yard'], C['paving']))
    kind = np.where((yellow <= .3) & wide & ~main & (tone < 185), C['asphalt_yard'], kind)
    kind = np.where(main & wide & (tone > 195) & (yellow < .2), C['concrete'], kind)
    cot = w['cottage'] > .5
    kind = np.where(cot & (yellow > .22), C['gravel_track'], kind)
    return np.where(hard, kind, cls).astype(np.uint8)


def overlays(b, f, cls, fid, tag, w, seaside, lake, ditch, building, main):
    osm = b.V['osm']['tags']
    hard = np.isin(cls, (C['paving'], C['asphalt_yard'], C['gravel_track'], C['concrete'], C['dune_bare']))
    green = np.isin(cls, (C['lawn'], C['rough_grass'], C['meadow'], C['garden_bed'], C['dune_grey'], C['field_grass']))
    # car parks
    park = b.burn('parking') | tag('amenity', 'parking')
    cls = np.where(park & hard & (blur(f['Y'], 2) < .3), C['asphalt_yard'], np.where(park & hard, C['gravel_track'], cls))
    # graveyards, pitches, golf
    grave = b.burn('Begravelsesomraade') | tag('landuse', 'cemetery') | tag('amenity', 'grave_yard')
    cls = np.where(grave & green, C['cemetery'], cls)
    pitch = b.burn('osm', lambda i: osm[i].get('leisure') == 'pitch' and osm[i].get('sport') in ('soccer', 'american_football', 'athletics', None) or osm[i].get('golf') in ('green', 'tee'))
    cls = np.where(pitch & ~building, C['sports_turf'], cls)
    court = b.burn('osm', lambda i: osm[i].get('leisure') == 'pitch' and osm[i].get('sport') in ('tennis', 'basketball', 'multi', 'padel', 'skateboard'))
    cls = np.where(court & ~building, C['paving'], cls)
    fid = np.where(pitch | grave, 0, fid)

    # roads and tracks. Small ways are drawn only where the photo agrees (no closed plant cover, brighter than their edges)
    small = np.isin(np.arange(256), [C[k] for k in ('dirt_path', 'dune_bare', 'gravel_track', 'paving', 'asphalt_yard', 'concrete', 'cobble')])
    beach = seaside & np.isin(cls, (C['beach_dry'], C['beach_wet'], C['mud_flat'], C['sea']))
    a = b.burn_quads(lambda c, rank: small[c] & (rank <= 5), value=True)
    if a.any():
        on = (a > 0).astype(np.float32)
        along = lambda v, m: blur(v.astype(np.float32) * on, m) / (blur(on, m) + 1e-3)
        tone = along(f['I'], 3)
        gain = along(cv2.GaussianBlur(f['raw'], (0, 0), 1.0) - blur(f['raw'], 3), 4)
        green = along((f['V'] > .06) & (f['nd'] < 1.2), 3)
        wide = cv2.erode((a > 0).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)), iterations=1)
        wide = cv2.dilate(wide, np.ones((9, 9), np.uint8)) > 0
        vill = w['village'] > .5
        there = (green < .6) & (wide | (gain > np.where(vill, -4, 2)) | hard)
        loose = np.isin(a, (C['dirt_path'], C['gravel_track'], C['dune_bare']))
        a = np.where(loose & ~vill & (tone > 172), C['dune_bare'], a)
        a = np.where((a == C['dune_bare']) & (tone < 135), C['dirt_path'], a)
        cls = np.where((a > 0) & there & ~beach & ~building, a, cls)
    a = b.burn_quads(lambda c, rank: ~(small[c] & (rank <= 5)), value=True)
    cls = np.where((a > 0) & ~beach, a, cls)
    # corners of junctions, lay-bys: hard ground that touches the carriageway
    near = cv2.dilate((a == C['asphalt_road']).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
    cls = np.where(near & np.isin(cls, (C['paving'], C['asphalt_yard'])) & (np.abs(f['I'] - blur(f['I'], 3)) < 14), C['asphalt_road'], cls)

    line = lambda name, half, where=None: b.burn(name, where, buffer=half)
    rail = line('Jernbane', 1.7, lambda i: b.V['Jernbane']['synligjernbane'][i] == 1)
    cls = np.where(rail, C['rail_ballast'], cls)
    quay = line('Havn', 5.0) & ~seaside & (f['h'] > 1.2)
    cls = np.where(quay & ~building, C['quay'], cls)
    pier = b.burn('osm', lambda i: osm[i].get('man_made') in ('pier', 'groyne', 'breakwater'))
    cls = np.where(pier, np.where(f['h'] > 1.5, C['quay'], C['rock']), cls)

    # water
    tidal = blur(f['h'], 1) < MHW
    cls = np.where(ditch & ~building & ~np.isin(cls, (C['asphalt_road'], C['sea'])), np.where(tidal, C['mud_flat'], C['stream']), cls)
    cls = np.where(lake & ~building, C['lake'], cls)
    cls = np.where(building & ~(f['wet'] & (f['nd'] < .5)), C['building'], cls)
    return cls.astype(np.uint8), fid


def stream_open(v, i):
    return v['vandloebstype'][i] == 'Almindelig' and v['synligvandloebsmidte'][i] == 1


def ditches(b):
    """Open ditches and streams: a ribbon of 1.1 or 1.5 m, bank to bank where the survey has both banks."""
    v = b.V['Vandloebsmidte']
    return (b.burn('Afvandingsgroeft', buffer=.55) | b.burn('Vandloebsmidte', lambda i: stream_open(v, i) and v['midtebredde'][i] != '12-', buffer=.75)
            | b.burn_quads(None, 'streams'))


_dirs = None


def field_dirs():
    """Row direction per parcel, 0…255 = 0…180° clockwise from north: long side of the parcel."""
    global _dirs
    if _dirs is None:
        import shapely
        out = []
        for g in vectors()['marker']['g']:
            c = shapely.get_coordinates(shapely.minimum_rotated_rectangle(g))
            e = np.diff(c, axis=0)
            e = e[np.argmax(np.hypot(*e.T))] if len(e) else (0, 1)
            out.append(np.degrees(np.arctan2(e[0], -e[1])) % 180)
        _dirs = np.clip(np.round(np.array(out) / 180 * 255), 0, 255).astype(np.uint8)
    return _dirs


def one_block(k):
    bx, by = k
    cv2.setNumThreads(2)
    b = Block(bx * B - M, by * B - M, B + 2 * M, B + 2 * M)
    h = b.heights()[0]
    if h.max() < LOW - 0.2 and not len(b.polys('Bygning')):                     # nothing but sea: what the rules below come to as well
        cls = np.full(h.shape, C['sea'], np.uint8)
        fid = dr = np.zeros_like(cls)
    else:
        cls, fid, dr = classify_window(b)
    s = slice(M, M + B)
    out = np.dstack([cls[s, s], fid[s, s], dr[s, s]])
    tmp = WORK / f'cls_{bx}_{by}.part.npz'
    np.savez_compressed(tmp, a=out)
    tmp.replace(WORK / f'cls_{bx}_{by}.npz')
    return k, np.bincount(out[..., 0].ravel(), minlength=256)


def part_classify():
    todo = [(x, y) for y in range(BY) for x in range(BX) if not (WORK / f'cls_{x}_{y}.npz').exists()]
    vectors()
    n = np.zeros(256, np.int64)
    for i in range(0, len(todo), 12):  # the worker keeps what it has read: a new one now and then keeps the memory below 4 GB
        with ProcessPoolExecutor(1) as ex:
            for _, c in ex.map(one_block, todo[i:i + 12]):
                n += c
        log('blocks', min(i + 12, len(todo)), 'of', len(todo))
    ha = GSD**2 / 1e4
    log('hectares', {CLASSES[i]['name']: round(float(n[i] * ha), 1) for i in np.argsort(-n) if n[i]})


# ---------------------------------------------------------------------------------------------------------------- dunes
def one_dune(k):
    """In spring the marram is as pale as straw, and the classifier takes much of it for sand. Bare sand is brighter still, and brighter
    than what lies around it. The dark dots on the beach in front of the dunes are the first tufts of new ones."""
    bx, by = k
    cv2.setNumThreads(2)
    f = WORK / f'cls_{bx}_{by}.npz'
    a = np.load(f)['a']
    cls = a[..., 0]
    sand, beach = cls == C['dune_bare'], np.isin(cls, (C['beach_dry'], C['beach_wet']))
    if not sand.any() and not beach.any():
        return 0, 0
    b = Block(bx * B - M, by * B - M, B + 2 * M, B + 2 * M)
    light = b.ortho('rgb').astype(np.float32).mean(2)
    at = np.s_[M:M + B, M:M + B]
    mean = lambda r: cv2.blur(light, (2 * r + 1, 2 * r + 1))
    near = mean(1)
    bare = ((near > 212) | ((near > 204) & (mean(5) > 206)) | (near > mean(24) + 15))[at]
    bare = cv2.morphologyEx(bare.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) > 0
    grass = sand & ~bare
    # (not the road that is driven along the beach, and not what the winter storms wash over)
    tuft = beach & ((near < cv2.GaussianBlur(light, (0, 0), 14) - 11)[at])
    if tuft.any():
        tuft &= b.heights()[0][at] > 1.75
        tuft = cv2.morphologyEx(tuft.astype(np.uint8), cv2.MORPH_OPEN, np.ones((2, 2), np.uint8)) > 0
    if grass.any() or tuft.any():
        a = a.copy()
        a[..., 0][grass | tuft] = C['dune_marram']
        tmp = WORK / f'cls_{bx}_{by}.part.npz'
        np.savez_compressed(tmp, a=a)
        tmp.replace(f)
    return int(grass.sum()), int(tuft.sum())


def part_dunes():
    todo = [(x, y) for y in range(BY) for x in range(BX)]
    vectors()
    n = np.zeros(2, np.int64)
    for i in range(0, len(todo), 60):
        with ProcessPoolExecutor(3) as ex:
            for r in ex.map(one_dune, todo[i:i + 60]):
                n += r
    log('hectares of marram found in the sand', round(n[0] * GSD**2 / 1e4, 1), 'and in tufts on the beach', round(n[1] * GSD**2 / 1e4, 2))


# ---------------------------------------------------------------------------------------------------------------- quays
#: harbour front of Nordby between the main road and the edge of the quay; its squares are drawn by the roads step. In the north it ends with the
#: slab beside the ferry, along the foot of the dike and the wall above the beach.
QUAY = [(8.40770, 55.45000), (8.40797, 55.45007), (8.40805, 55.45023), (8.40813, 55.45041), (8.40818, 55.45053), (8.408215, 55.45059), (8.40880, 55.45052), (8.40882, 55.45047),
        (8.40920, 55.44950), (8.40850, 55.44880), (8.40810, 55.44780), (8.40740, 55.44640), (8.40660, 55.44480), (8.40620, 55.44400), (8.40490, 55.44400), (8.40520, 55.44540),
        (8.40560, 55.44700), (8.40620, 55.44860), (8.40700, 55.45000)]
#: Around the ferry of Nordby, where the photo is misleading: [class, ring, the classes it replaces there (None: all but roads and houses), least height above the sea].
#: The stones between dike and beach are models too (src/sims/earth/world/landmarks/foreshore.js).
FORESHORE = [
    ('dune_grey', [(8.407371, 55.450148), (8.407718, 55.450152), (8.407963, 55.450094), (8.408145, 55.450462), (8.408216, 55.450660), (8.408398, 55.451019), (8.408461,
                55.451198), (8.408445, 55.451396), (8.408351, 55.451567), (8.408224, 55.451666), (8.408098, 55.451621), (8.408240, 55.451495), (8.408303, 55.451360),
                (8.408319, 55.451198), (8.408208, 55.450929), (8.408066, 55.450660), (8.407908, 55.450413), (8.407805, 55.450197), (8.407687, 55.450175), (8.407371,
                55.450210)],
     ('bog', 'heath', 'rough_grass', 'dune_bare', 'dune_marram', 'meadow', 'scrub', 'garden_bed', 'lawn'), 0),
    # its foot, up to the slab of the quay (ferryquay.js)
    ('dune_grey', [(8.408167, 55.450600), (8.408137, 55.450534), (8.408104, 55.450457), (8.408056, 55.450381), (8.408019, 55.450300), (8.407981, 55.450219), (8.407938, 55.450132),
                   (8.407982, 55.450132), (8.408025, 55.450219), (8.408063, 55.450300), (8.408101, 55.450381), (8.408148, 55.450457), (8.408181, 55.450534), (8.408211, 55.450600)],
     None, 0),
    # beside the steps over it (foreshore.js)
    ('dune_grey', [(8.407917, 55.450448), (8.408011, 55.450435), (8.408123, 55.450421), (8.408104, 55.450376), (8.407995, 55.450387), (8.407902, 55.450395)], None, 0),
    ('concrete', [(8.407925, 55.450429), (8.408109, 55.450404), (8.408101, 55.450385), (8.407917, 55.450410)], None, 0),
    # car park with the sheds at its south end
    ('gravel_track', [(8.407917, 55.450425), (8.407943, 55.450476), (8.408017, 55.450579), (8.408064, 55.450667), (8.408112, 55.450753), (8.408155, 55.450845),
                      (8.408204, 55.450936), (8.408254, 55.451026), (8.408303, 55.451118), (8.408333, 55.451210), (8.408333, 55.451303), (8.408311, 55.451403),
                      (8.408259, 55.451495), (8.408145, 55.451594), (8.407845, 55.451648), (8.407823, 55.451513), (8.407744, 55.451243), (8.407668, 55.451019),
                      (8.407595, 55.450794), (8.407507, 55.450561), (8.407380, 55.450246), (8.407465, 55.450170), (8.407718, 55.450143), (8.407805, 55.450175),
                      (8.407902, 55.450372)],
     None, 0),
    ('beach_dry', [(8.408319, 55.450588), (8.408825, 55.450498), (8.409141, 55.451198), (8.409236, 55.452007), (8.408793, 55.452097), (8.408509, 55.451782),
                   (8.408414, 55.451576), (8.408572, 55.451396), (8.408588, 55.451198), (8.408477, 55.450947), (8.408350, 55.450704)],
     ('beach_wet', 'dune_bare', 'mud_flat'), .3),
    ('rock', [(8.408224, 55.450597), (8.408259, 55.450705), (8.408306, 55.450795), (8.408362, 55.450903), (8.408417, 55.451002), (8.408464, 55.451109),
              (8.408488, 55.451199), (8.408497, 55.451288), (8.408488, 55.451378), (8.408457, 55.451467), (8.408402, 55.451539), (8.408346, 55.451592),
              (8.408385, 55.451605), (8.408477, 55.451560), (8.408559, 55.451485), (8.408602, 55.451386), (8.408613, 55.451288), (8.408603, 55.451192),
              (8.408577, 55.451096), (8.408528, 55.450984), (8.408469, 55.450884), (8.408405, 55.450779), (8.408348, 55.450693), (8.408299, 55.450589)],
     None, 0),
]

#: how much more red than blue the photo shows on gravel
SANDY = -.01


def one_quay(k):
    """What is sand by its colour and height on the quay is paved ground; on car parks cars are neither scrub nor flower beds."""
    bx, by = k
    cv2.setNumThreads(2)
    file = WORK / f'cls_{bx}_{by}.npz'
    a = np.load(file)['a']
    b = Block(bx * B - M, by * B - M, B + 2 * M, B + 2 * M)
    at = np.s_[M:M + B, M:M + B]
    osm = b.V['osm']['tags']
    quay = region(b, QUAY)[at] > .5
    park = (b.burn('parking') | b.burn('osm', lambda i: osm[i].get('amenity') == 'parking'))[at]
    if not quay.any() and not park.any():
        return 0
    cls = a[..., 0].copy()
    loose = np.isin(cls, [C[n] for n in ('beach_dry', 'beach_wet', 'dune_bare', 'dune_marram', 'dune_grey', 'scrub', 'rough_grass', 'garden_bed', 'mud_flat', 'rock')])
    if quay.any():
        h = blur(b.heights()[0], .7)[at]
        road = cls == C['asphalt_road']
        cls = np.where(quay & (h > .9) & loose, C['asphalt_yard'], cls)
        # half cars and shadows were taken for road
        cls = np.where(quay & road & (cv2.morphologyEx(road.astype(np.uint8), cv2.MORPH_OPEN, np.ones((15, 15), np.uint8)) == 0), C['asphalt_yard'], cls)
    if park.any():
        rgb = b.ortho('rgb').astype(np.float32)
        r, g, bl = (blur(rgb[..., i], 4)[at] for i in range(3))
        sandy = (r - bl) / (r + g + bl) * 3 > SANDY
        cls = np.where(park & sandy & (cls == C['asphalt_yard']), C['gravel_track'], cls)
        cars = park & (loose | ((cls == C['asphalt_road']) & (cv2.morphologyEx((cls == C['asphalt_road']).astype(np.uint8), cv2.MORPH_OPEN, np.ones((21, 21), np.uint8)) == 0)))
        cars &= b.heights()[1][at] < 2.6
        cls = np.where(cars, np.where(sandy, C['gravel_track'], C['asphalt_yard']), cls)
    for name, ring, old, least in FORESHORE:
        inside = region(b, ring, q=2)[at]
        if inside.any():
            swap = np.isin(cls, [C[n] for n in old]) if old else ~np.isin(cls, [C['asphalt_road'], C['building']])
            cls = np.where(inside & swap & (blur(b.heights()[0], .7)[at] >= least), C[name], cls)
    n = int((cls != a[..., 0]).sum())
    if n:
        a = a.copy()
        a[..., 0] = cls
        tmp = WORK / f'cls_{bx}_{by}.part.npz'
        np.savez_compressed(tmp, a=a)
        tmp.replace(file)
    return n


def part_quays():
    todo = [(x, y) for y in range(BY) for x in range(BX)]
    vectors()
    n = 0
    for i in range(0, len(todo), 60):
        with ProcessPoolExecutor(3) as ex:
            n += sum(ex.map(one_quay, todo[i:i + 60]))
    log('hectares of quay and car parks corrected', round(n * GSD**2 / 1e4, 1))


# ---------------------------------------------------------------------------------------------------------------- water
def part_water():
    """Lakes at the level of the beds the terrain step has dug (water_bodies.gpkg); streams and ditches in the channel of the LiDAR."""
    import geopandas as gpd
    import pyogrio
    import rasterio
    import shapely
    from scipy import ndimage as ndi
    from lp.water import DITCH, LAKE, NAMES, POND, STREAM, WaterMesh
    with rasterio.open(RAW / 'dem_1m.tif') as d:
        dem, t = d.read(1), d.transform
    dem = np.where(dem < -50, np.nan, dem)

    def at(x, y):
        c, r = (x - t.c) / t.a - 0.5, (y - t.f) / t.e - 0.5
        return ndi.map_coordinates(dem, [r, c], order=1, mode='nearest')
    mesh, geoms, stats = WaterMesh(AREA), [], {'lakeHa': 0.0, 'streamKm': 0.0}
    lakes = pyogrio.read_dataframe(RAW / 'water_bodies.gpkg')
    lakes = lakes[lakes.level > MHW - 0.6]                                  # lower ones belong to the tide
    for g, level in zip(lakes.geometry, lakes.level):
        for q in shapely.get_parts(shapely.make_valid(g)):
            if q.geom_type == 'Polygon' and q.area > 12:
                kind = LAKE if q.area > 9000 else POND
                mesh.still(q.buffer(0.6, quad_segs=2).simplify(0.1), kind, float(level))
                geoms.append((q, kind))
                stats['lakeHa'] += q.area / 1e4
    still = shapely.union_all([g for g, _ in geoms])
    shapely.prepare(still)
    v = pyogrio.read_dataframe(RAW / 'geodanmark.gpkg', layer='Vandloebsmidte', columns=['vandloebstype', 'midtebredde', 'faldretning', 'synligvandloebsmidte'], force_2d=True)
    v = v[(v.vandloebstype == 'Almindelig') & (v.synligvandloebsmidte == 1)]
    runs = [(shapely.reverse(g) if f == 'Modsat' else g, {'0-2.5': 0.75, '2.5-12': 1.7}.get(b, 4.0), STREAM) for g, b, f in zip(v.geometry, v.midtebredde, v.faldretning)]
    ditch = pyogrio.read_dataframe(RAW / 'geodanmark.gpkg', layer='Afvandingsgroeft', columns=[], force_2d=True)
    runs += [(g, 0.5, DITCH) for g in ditch.geometry]
    for line, half, kind in runs:
        for q in shapely.get_parts(line.difference(still) if line.intersects(still) else line):
            if q.geom_type != 'LineString' or q.length < 8:
                continue
            s = np.linspace(0, q.length, max(int(q.length / 2.5), 3) + 1)
            c = shapely.get_coordinates(shapely.line_interpolate_point(q, s))
            d = np.gradient(c, axis=0)
            d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
            n, off = np.c_[d[:, 1], -d[:, 0]], np.arange(-2.0, 2.1, 0.5)
            z = np.nan_to_num(at(c[:, :1] + n[:, :1] * off, c[:, 1:] + n[:, 1:] * off), nan=1e3)
            k = (z + 0.12 * np.abs(off)).argmin(1)                          # (dear enough not to slip into the low bog beside a ditch)
            c = c + n * ndi.gaussian_filter1d(off[k], 1.6, mode='nearest')[:, None]
            bed = ndi.median_filter(z.min(1), 5, mode='nearest')
            if np.median(bed) < MHW and kind == STREAM and half > 1 or np.median(bed) < 0.2 or bed.max() > 500:
                continue                                                    # the tide runs in it: the sea surface shows it
            lev = bed if kind == DITCH else np.minimum.accumulate(bed)
            lev = ndi.gaussian_filter1d(lev, 1.5, mode='nearest')
            fall = np.maximum(-np.gradient(ndi.gaussian_filter1d(lev, 8, mode='nearest'), s), 0)
            speed = np.clip(6.8 * np.sqrt(fall) * (0.6 if kind == DITCH else 1), 0.02, 1)
            geoms.append((mesh.ribbon(c, np.full(len(c), half), lev + 0.08, kind, speed), kind))
            stats['streamKm'] += q.length / 1000
    stats = {**mesh.write(), **{k: round(x, 1) for k, x in stats.items()}}
    gpd.GeoDataFrame({'kind': [NAMES[k] for _, k in geoms]}, geometry=[g for g, _ in geoms], crs=AREA.epsg).to_file(WORK / 'water.gpkg', layer='water', driver='GPKG')
    (WORK / 'water.json').write_text(json.dumps(stats))
    log('water', stats)


# ----------------------------------------------------------------------------------------------------------------- pack
SOURCES = [
    {'name': 'GeoDanmark (buildings, roads, lakes, streams, land cover)', 'licence': 'CC BY 4.0', 'attribution': 'Indeholder data fra Klimadatastyrelsen, GeoDanmark', 'date': '2026-12'},
    {'name': 'GeoDanmark spring orthophoto, colour and near infrared', 'licence': 'CC BY 4.0', 'attribution': 'Klimadatastyrelsen', 'date': '2026'},
    {'name': 'Danmarks Højdemodel', 'licence': 'CC BY 4.0', 'attribution': 'Klimadatastyrelsen', 'date': '2025-02'},
    {'name': 'Marker 2026 (field parcels)', 'licence': 'CC0', 'attribution': 'Styrelsen for Grøn Arealomlægning og Vandmiljø', 'date': '2026'},
    {'name': 'Habitat nature types', 'licence': 'CC BY 4.0', 'attribution': 'Danmarks Miljøportal', 'date': '2026'},
    {'name': 'OpenStreetMap', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'},
]


def one_pack(k):
    x = np.concatenate([np.concatenate([np.load(WORK / f'cls_{k[0] * 4 + i}_{k[1] * 4 + j}.npz')['a'] for i in range(4)], 1) for j in range(4)])
    from lp.classes import pyramid
    return pyramid(x, (X17 >> 4) + k[0], (Y17 >> 4) + k[1]), np.bincount(x[..., 0].ravel(), minlength=256)


def part_pack():
    from datetime import date
    from lp.tiles import write_pmtiles
    tiles, n = {}, np.zeros(256, np.int64)
    with ProcessPoolExecutor(2) as ex:
        for t, c in ex.map(one_pack, [(i, j) for j in range(BY // 4) for i in range(BX // 4)]):
            tiles.update(t)
            n += c
    tmp = AREA.out / 'class.pmtiles.part'
    size = write_pmtiles(tmp, tiles, AREA.bbox_lonlat(), {'name': 'Land cover Fanø', 'encoding': 'R class id, G field id, B row direction',
                                                         'attribution': '; '.join(dict.fromkeys(s['attribution'] for s in SOURCES))})
    tmp.rename(AREA.out / 'class.pmtiles')
    ha = n * GSD**2 / 1e4
    water = WORK / 'water.json'
    (AREA.out / 'landcover.meta.json').write_text(json.dumps({
        'product': 'landcover', 'created': date.today().isoformat(), 'sources': SOURCES,
        'stats': {'bytes': size, 'tiles': len(tiles), 'metresPerPixel': round(GSD, 4),
                  'hectares': {CLASSES[int(i)]['name']: round(float(ha[i]), 1) for i in np.argsort(-ha) if ha[i] > 0},
                  'water': json.loads(water.read_text()) if water.exists() else None}}, ensure_ascii=False, indent=1) + '\n')
    log(f'class.pmtiles: {len(tiles)} tiles, {size / 1e6:.1f} MB')


# ---------------------------------------------------------------------------------------------------------------- check
#: lat, lon, classes that may lie there
PLACES = (('Fanø Bad beach', 55.4210, 8.3540, ('beach_dry', 'beach_wet', 'mud_flat', 'sea')), ('North Sea', 55.40, 8.31, ('sea',)),
          ('Pælebjerg', 55.3878, 8.4104, ('dune_white', 'dune_grey', 'dune_bare', 'heath', 'dirt_path')))


def part_check():
    import io

    from PIL import Image
    from pmtiles.reader import MmapSource, Reader

    from lp.geo import lonlat_tile
    from lp.water import check_water
    bad = 0

    def say(ok, text):
        nonlocal bad
        bad += not ok
        print('ok  ' if ok else 'FAIL', text)
    with open(AREA.out / 'class.pmtiles', 'rb') as f:
        rd = Reader(MmapSource(f))
        head = rd.header()
        say((head['min_zoom'], head['max_zoom']) == (13, 17), f"zooms {head['min_zoom']}–{head['max_zoom']}")
        want = sum((BX * 4 >> s) * (BY * 4 >> s) for s in range(5))
        say(head['addressed_tiles_count'] == want, f"{head['addressed_tiles_count']} of {want} tiles")
        tile = lambda z, x, y: np.asarray(Image.open(io.BytesIO(rd.get(z, x, y))).convert('RGB'))
        rng, seen = np.random.default_rng(1), set()
        for _ in range(60):
            seen |= set(np.unique(tile(17, X17 + int(rng.integers(BX * 4)), Y17 + int(rng.integers(BY * 4)))[..., 0]).tolist())
        say(seen <= set(CLASSES) and 0 not in seen, f'only known classes ({len(seen)} in 60 tiles)')
        for name, lat, lon, ok in PLACES:
            x, y = lonlat_tile(lon, lat, 17)
            got = CLASSES[int(tile(17, int(x), int(y))[int(y % 1 * 512), int(x % 1 * 512), 0])]['name']
            say(got in ok, f'{name}: {got}')
    say((AREA.out / 'class.pmtiles').stat().st_size < 48e6, 'archive below 48 MB')
    for ok, text in check_water(AREA.out / 'water.bin.gz'):
        say(ok, text)
    if bad:
        raise SystemExit(f'{bad} problems')


PARTS = {'fetch': part_fetch, 'vectors': part_vectors, 'classify': part_classify, 'dunes': part_dunes, 'quays': part_quays, 'water': part_water, 'pack': part_pack, 'check': part_check}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('area', choices=['fanoe'])
    ap.add_argument('parts', nargs='*', default=[])
    a = ap.parse_args()
    parts = a.parts or list(PARTS)
    for p in parts:
        if len(parts) > 1:  # one process per part: the pools fork, and must not inherit the threads of the part before
            __import__('subprocess').run([sys.executable, '-W', 'ignore', __file__, a.area, p], check=True)
        else:
            PARTS[p]()


if __name__ == '__main__':
    main()
