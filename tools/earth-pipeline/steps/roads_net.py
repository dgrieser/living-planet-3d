"""The network behind roads/*.bin.gz: registers → centre lines ("strokes") with measured edges, heights and lane markings.

Everything is in the area frame seen as a map: X = x (east), Y = −z (north), metres.

Lübbecke   OpenStreetMap centre lines (class, surface, sidewalk, bridge …); the edges come from the cadastre (ALKIS "Nutzung"):
           'Straßenverkehr' without 'Begleitfläche' is the carriageway kerb to kerb, 'Weg' the pavements, paths and field tracks.
Fanø       GeoDanmark `Vejmidte` (centre lines) and `Vejkant` (surveyed edges), attributes from OpenStreetMap; paths that only
           OpenStreetMap knows are added.
A stroke is a chain of ways that continue each other, so a road keeps one parameter (v along it, u across it), one height
profile and one set of markings through all its junctions. Stations every 2 m carry everything that varies.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field

import numpy as np
import pyogrio
import rasterio
import shapely
from rasterio.windows import Window
from scipy.ndimage import gaussian_filter1d, map_coordinates, maximum_filter1d, median_filter
from shapely import STRtree

from lp.geo import Frame

STEP = 2.0            # station spacing in metres
ASPHALT, WORN, SLABS, CLINKER, COBBLES, GRAVEL, DIRT, KERB, CONCRETE, BALLAST, RAIL, SLEEPER, WOOD, GRASS = range(14)
NO_MARK, DASHED, SOLID, COUNTRY, ZEBRA, BAYS, CYCLE = range(7)

SURFACE = {
    'asphalt': WORN, 'chipseal': WORN, 'paved': WORN, 'paving_stones': CLINKER, 'bricks': CLINKER, 'sett': COBBLES, 'cobblestone': COBBLES,
    'unhewn_cobblestone': COBBLES, 'concrete': CONCRETE, 'concrete:plates': CONCRETE, 'concrete:lanes': CONCRETE, 'metal': CONCRETE,
    'gravel': GRAVEL, 'fine_gravel': GRAVEL, 'compacted': GRAVEL, 'pebblestone': GRAVEL, 'unpaved': GRAVEL, 'dirt': DIRT, 'ground': DIRT,
    'sand': DIRT, 'earth': DIRT, 'mud': DIRT, 'woodchips': DIRT, 'bark_mulch': DIRT, 'dirt/sand': DIRT, 'grass': GRASS, 'grass_paver': GRASS,
    'wood': WOOD, 'logs_vertical': WOOD, 'log_along': WOOD, 'shells': GRAVEL, 'tartan': WORN, 'rubber': WORN, 'clay': DIRT,
}
#: highway class → (family, rank, default width)
CLASS = {
    'motorway': ('road', 0, 10.5), 'trunk': ('road', 0, 9.0), 'primary': ('road', 0, 7.5), 'secondary': ('road', 1, 6.5), 'tertiary': ('road', 2, 6.0),
    'unclassified': ('road', 3, 4.6), 'residential': ('road', 4, 5.4), 'living_street': ('road', 5, 5.0), 'pedestrian': ('road', 5, 5.0),
    'busway': ('road', 5, 4.0), 'service': ('road', 6, 4.0), 'driveway': ('drive', 7, 3.0), 'track': ('track', 8, 3.0),
    'cycleway': ('path', 9, 2.2), 'footway': ('path', 10, 1.6), 'bridleway': ('path', 11, 1.4), 'path': ('path', 11, 1.2), 'steps': ('path', 12, 1.8),
}
for _k in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary'):
    CLASS[_k + '_link'] = (CLASS[_k][0], CLASS[_k][1], 4.5)


@dataclass
class Net:
    """All strokes of an area, stations concatenated: stroke k owns stations first[k] … first[k + 1] − 1."""
    area: str
    first: np.ndarray
    fam: np.ndarray          # per stroke: 'road' | 'drive' | 'track' | 'path' | 'rail'
    rank: np.ndarray         # per station, class rank (small = important)
    p: np.ndarray            # (N, 2)
    t: np.ndarray            # (N, 2) unit tangent
    s: np.ndarray            # (N,)
    way: np.ndarray          # (N,) index of the source way
    mat: np.ndarray
    lo: np.ndarray = None    # signed offsets of the left / right edge along the right-hand normal (lo < hi)
    hi: np.ndarray = None
    src: np.ndarray = None   # (N,) polygon the edges were measured on, −1 = default width
    mark: np.ndarray = None
    z: np.ndarray = None     # height at the axis (offset 0), metres orthometric
    c: np.ndarray = None     # crossfall dz / d(offset)
    hide: np.ndarray = None  # tunnels
    bridge: np.ndarray = None  # bridge number or −1
    town: np.ndarray = None  # built-up
    ways: list = field(default_factory=list)
    polys: np.ndarray = None      # register polygons (carriageways, paths …)
    pkind: np.ndarray = None      # 'road' | 'path' | 'track' | 'drive' | 'pavement' | 'none'
    extra: dict = field(default_factory=dict)

    @property
    def n(self):
        return np.column_stack([self.t[:, 1], -self.t[:, 0]])

    def ids(self):
        return np.repeat(np.arange(len(self.first) - 1), np.diff(self.first))


# --- coordinates and rasters ----------------------------------------------------------------------------------------

class Map:
    """Map coordinates (X east, Y north, metres in the area frame) ↔ UTM and heights."""

    def __init__(self, area):
        self.area, self.frame = area, Frame(area)
        x, z = np.meshgrid(np.linspace(-9000, 9000, 37), np.linspace(-13000, 13000, 53))
        lon, lat = self.frame.to_lonlat(x, z)
        e, n = self.frame.lonlat_to_utm(lon, lat)
        self.o = np.array(self.frame.lonlat_to_utm(area.lon0, area.lat0))
        # a cubic polynomial reproduces the projection to well under a millimetre and is much faster
        self._fwd = np.linalg.lstsq(self._basis(x.ravel(), -z.ravel()), np.column_stack([e.ravel(), n.ravel()]) - self.o, rcond=None)[0]
        self._inv = np.linalg.lstsq(self._basis(e.ravel() - self.o[0], n.ravel() - self.o[1]), np.column_stack([x.ravel(), -z.ravel()]), rcond=None)[0]

    @staticmethod
    def _basis(x, y):
        x, y = x / 1e4, y / 1e4
        return np.column_stack([np.ones_like(x), x, y, x * x, x * y, y * y, x**3, x * x * y, x * y * y, y**3])

    def utm(self, p):
        return self._basis(p[:, 0], p[:, 1]) @ self._fwd + self.o

    def from_utm(self, en):
        return self._basis(en[:, 0] - self.o[0], en[:, 1] - self.o[1]) @ self._inv

    def geom(self, g):
        return shapely.transform(shapely.force_2d(g), self.from_utm)


class Raster:
    """Bilinear samples of a raster in map coordinates; reads only the window it needs."""

    def __init__(self, path, mp: Map, box=None):
        self.mp = mp
        with rasterio.open(path) as d:
            self.res = d.transform.a
            col0, row0, col1, row1 = 0, 0, d.width, d.height
            if box is not None:   # X0, Y0, X1, Y1 in map coordinates
                c = mp.utm(np.array([[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]], float))
                col0 = int(np.clip((c[:, 0].min() - d.transform.c) / self.res - 3, 0, d.width - 1))
                col1 = int(np.clip((c[:, 0].max() - d.transform.c) / self.res + 3, col0 + 1, d.width))
                row0 = int(np.clip((d.transform.f - c[:, 1].max()) / self.res - 3, 0, d.height - 1))
                row1 = int(np.clip((d.transform.f - c[:, 1].min()) / self.res + 3, row0 + 1, d.height))
            self.a = d.read(1, window=Window(col0, row0, col1 - col0, row1 - row0)).astype(np.float32)
            if d.nodata is not None:
                self.a[self.a == d.nodata] = np.nan
            self.x0, self.y0 = d.transform.c + col0 * self.res, d.transform.f - row0 * self.res

    def __call__(self, p):
        en = self.mp.utm(np.asarray(p, float))
        rc = np.array([(self.y0 - en[:, 1]) / self.res - .5, (en[:, 0] - self.x0) / self.res - .5])
        return map_coordinates(self.a, rc, order=1, mode='nearest')


def read(path, layer, mp=None, columns=None, where=None):
    g = pyogrio.read_dataframe(path, layer=layer, columns=columns, where=where)
    if mp is not None:
        g['geometry'] = mp.geom(g.geometry.values)
    return g


# --- ways -----------------------------------------------------------------------------------------------------------

def num(v, lo=0.3, hi=30.0):
    try:
        v = float(str(v).replace(',', '.').split(';')[0].replace('m', ''))
        return v if lo <= v <= hi else None
    except ValueError:
        return None


def material(area_id, cls, surface, tags):
    fam, rank, _ = CLASS[cls]
    if surface in SURFACE:
        m = SURFACE[surface]
        if surface == 'asphalt' and rank <= 2:
            m = ASPHALT
        if surface == 'paving_stones' and cls in ('footway', 'path', 'steps'):
            m = SLABS
        return m
    if fam == 'road':
        return ASPHALT if rank <= 2 else CLINKER if cls == 'pedestrian' else WORN
    if cls == 'driveway':
        return CLINKER if area_id == 'luebbecke' else GRAVEL
    if cls == 'track':
        return {'grade1': WORN, 'grade2': GRAVEL, 'grade3': GRAVEL}.get(tags.get('tracktype'), GRASS)
    return {'cycleway': WORN, 'footway': GRAVEL, 'steps': CONCRETE}.get(cls, DIRT)


def osm_ways(area, mp):
    """OSM highways as dicts, in map coordinates."""
    g = read(area.cache() / 'osm.gpkg', 'lines', mp, columns=['osm_id', 'name', 'highway', 'surface', 'width', 'lanes', 'bridge', 'tunnel', 'layer', 'sidewalk',
                                                         'oneway', 'cycleway', 'tags'], where='highway IS NOT NULL')
    out = []
    for r, geo in zip(g.itertuples(index=False), g.geometry.values):
        if geo.geom_type != 'LineString':
            continue
        tags = json.loads(r.tags) if isinstance(r.tags, str) else {}
        cls = r.highway
        if cls == 'service' and (tags.get('service') == 'driveway' or tags.get('access') in ('private', 'no') and tags.get('service') is None):
            cls = 'driveway'
        if cls not in CLASS or tags.get('area') == 'yes' or tags.get('indoor') == 'yes' or tags.get('proposed') or tags.get('ice_road'):
            continue
        surface = r.surface if isinstance(r.surface, str) else None
        fam, rank, w = CLASS[cls]
        lanes = num(r.lanes, 1, 6)
        width = num(r.width)
        if width is None and lanes and rank <= 2 and '_link' not in cls:
            width = max(w, 3.2 * lanes)
        out.append({
            'xy': shapely.get_coordinates(geo), 'cls': cls, 'fam': fam, 'rank': rank, 'width': width, 'w0': w,
            'name': r.name if isinstance(r.name, str) else tags.get('ref', ''), 'surface': surface, 'mat': material(area.id, cls, surface, tags),
            'bridge': isinstance(r.bridge, str) and r.bridge not in ('no',), 'tunnel': isinstance(r.tunnel, str) and r.tunnel in ('yes', 'culvert'),
            'passage': r.tunnel == 'building_passage', 'layer': int(num(r.layer, -5, 5) or 0) if isinstance(r.layer, str) else 0,
            'sidewalk': r.sidewalk if isinstance(r.sidewalk, str) else tags.get('sidewalk:both') and ('both' if tags['sidewalk:both'] == 'yes' else 'no'),
            'footway': tags.get('footway'), 'tags': tags, 'lanes': lanes or 0, 'oneway': r.oneway == 'yes', 'id': r.osm_id,
        })
    return out


GD_CLASS = {'Stor vej': 'secondary', 'Mellem vej': 'tertiary', 'Lille vej': 'residential', 'Anden vej': 'track', 'Adgangsvej': 'driveway', 'Hovedsti': 'footway',
            'Mindre sti': 'path', 'Cykelsti langs vej': 'cycleway', 'Fordelingsrute': 'secondary', 'Gennemfartsrute': 'primary'}


def geodanmark_ways(area, mp, osm):
    """GeoDanmark centre lines with the attributes of the OSM way on top of them, then the OSM ways that GeoDanmark lacks."""
    g = read(area.cache() / 'geodanmark.gpkg', 'Vejmidte', mp, columns=['vejkategori', 'overflade', 'trafikart', 'niveau', 'rundkoersel', 'kommune'])
    olines = np.array([shapely.linestrings(w['xy']) for w in osm])
    tree = STRtree(olines)
    out = []
    for r, geo in zip(g.itertuples(index=False), g.geometry.values):
        island = r.kommune == '0563'
        if r.vejkategori == 'Cykelbane langs vej' or not island and (GD_CLASS[r.vejkategori] in ('path', 'driveway', 'footway', 'track')):
            continue
        cls = GD_CLASS[r.vejkategori]
        fam, rank, w = CLASS[cls]
        mids = shapely.line_interpolate_point(geo, [.25, .5, .75], normalized=True)
        cand, votes = tree.query(mids, 'dwithin', distance=4.0), {}
        for a, b in zip(*cand):
            d = shapely.distance(mids[a], olines[b])
            pen = 0 if osm[b]['fam'] == fam else 3
            votes.setdefault(b, []).append(4.5 - d - pen)
        best = max(votes, key=lambda b: sum(votes[b])) if votes else None
        o = osm[best] if best is not None and sum(votes[best]) > 1.5 else None
        paved = r.overflade == 'Befæstet'
        way = {'xy': shapely.get_coordinates(geo), 'cls': cls, 'fam': fam, 'rank': rank, 'width': None, 'w0': w, 'name': '', 'surface': None,
               'mat': None, 'bridge': False, 'tunnel': r.niveau is not None and str(r.niveau).startswith('-'), 'passage': False, 'layer': 0,
               'sidewalk': None, 'footway': None, 'tags': {}, 'lanes': 0, 'oneway': False, 'id': 0, 'island': island, 'gd': r.vejkategori}
        if o:
            way.update({k: o[k] for k in ('width', 'name', 'surface', 'bridge', 'tunnel', 'passage', 'layer', 'sidewalk', 'footway', 'tags', 'lanes', 'oneway', 'id')})
            if o['fam'] == fam and fam in ('road', 'path') or (fam, o['fam']) in (('track', 'road'), ('road', 'track'), ('road', 'drive')) and o['cls'] != 'service':
                way['cls'], way['rank'] = o['cls'], o['rank']
                if o['fam'] != fam:
                    way['fam'], way['w0'] = o['fam'], CLASS[o['cls']][2]
        m = material(area.id, way['cls'], way['surface'], way['tags'])
        if way['surface'] is None or paved != (m in (ASPHALT, WORN, SLABS, CLINKER, COBBLES, CONCRETE, WOOD)):
            # the register is newer and complete: paved or not is its decision, the kind is OpenStreetMap's
            soft = DIRT if way['fam'] == 'path' or way['surface'] in ('sand', 'dirt', 'ground') else GRASS if way['surface'] == 'grass' else GRAVEL
            m = (ASPHALT if way['rank'] <= 2 else WORN) if paved else soft
        way['mat'] = m
        out.append(way)
    # what only OpenStreetMap has: dune paths, driveways, beach access
    gl = np.array([shapely.linestrings(w['xy']) for w in out])
    isl = np.array([w['island'] for w in out])
    gt = STRtree(gl)
    for w, line in zip(osm, olines):
        if w['footway'] in ('sidewalk', 'crossing') or w['tags'].get('conveying'):
            continue
        n = max(2, int(line.length / 4))
        pts = shapely.line_interpolate_point(line, (np.arange(n) + .5) / n, normalized=True)
        near = gt.nearest(pts)
        if not isl[near].mean() > .5:
            if not w['bridge']:
                continue
        far = shapely.distance(pts, gl[near]) > (5.0 if w['fam'] == 'path' else 6.0)
        if far.sum() * 4 < 10 or far.mean() < .25:
            continue
        xy, w = w['xy'], dict(w, island=bool(isl[near].mean() > .5))
        # drop the ends that run along a registered line
        keep = np.flatnonzero(far)
        a, b = max(keep[0] - 1, 0) / n, min(keep[-1] + 2, n) / n
        if a > 0 or b < 1:
            w['xy'] = shapely.get_coordinates(shapely.ops.substring(line, a, b, normalized=True))
        out.append(w)
    return out


#: Ways that belong to a model: rings in map coordinates (m east, m north).
MODELLED = {'fanoe': (
    # ramp of the ferry in Nordby and the path beside its quay, src/sims/earth/world/landmarks/ferryquay.js
    [(206.5, 5568.1), (200.6, 5575), (204, 5600), (232, 5600), (226, 5575), (212, 5564)],
    [(187.2, 5581.2), (191, 5581.2), (196, 5600), (199.8, 5613.5), (205, 5633), (201.6, 5633), (199.5, 5622), (196.8, 5613), (194, 5604.5), (190, 5590)],
    # steps over the dike behind it, landmarks/foreshore.js
    [(184.9, 5615.5), (197.5, 5612.3), (196.6, 5608.2), (184, 5611)],
)}
#: Car parks of chippings rolled into tar, whatever the map says: their outlines.
CHIPPINGS = {'fanoe': (
    # north of the ferry in Nordby, with the sheds: along the bollards at the foot of the dike, back along the hedges at the street
    [(184.6, 5613.9), (186.2, 5619.6), (190.9, 5631), (193.9, 5640.8), (196.9, 5650.4), (199.6, 5660.6), (202.7, 5670.8), (205.9, 5680.8), (209, 5691), (210.9, 5701.3), (210.9, 5711.6),
     (209.5, 5722.8), (206.2, 5733), (199, 5742), (181, 5748), (178.6, 5735), (173.6, 5705), (168.8, 5680), (164.2, 5655), (158.6, 5629), (150.6, 5594), (156, 5586.5), (172, 5583.5),
     (177.5, 5587), (183.6, 5608)],
)}



def as_built(area, ways):
    """The ways, cut where a model draws them, and with the surface they have on certain car parks."""
    for ring in MODELLED.get(area.id, ()):
        gone, out = shapely.Polygon(ring), []
        for w in ways:
            line = shapely.linestrings(w['xy'])
            if shapely.intersects(line, gone):
                out += [dict(w, xy=shapely.get_coordinates(p)) for p in shapely.get_parts(shapely.difference(line, gone)) if p.length > 1.5]
            else:
                out.append(w)
        ways = out
    for ring in CHIPPINGS.get(area.id, ()):
        for w in ways:
            if shapely.contains(shapely.Polygon(ring), shapely.line_interpolate_point(shapely.linestrings(w['xy']), .5, normalized=True)):
                w['mat'] = GRAVEL
    return ways


def rail_ways(area, mp):
    if area.id == 'fanoe':
        g = read(area.cache() / 'geodanmark.gpkg', 'Jernbane', mp)
        return [{'xy': shapely.get_coordinates(q), 'cls': 'rail', 'fam': 'rail', 'rank': 20, 'width': 3.2, 'w0': 3.2, 'name': '', 'mat': BALLAST, 'bridge': False,
                 'tunnel': v != 1, 'passage': False, 'layer': 0, 'tags': {}, 'id': 0} for q, v in zip(g.geometry.values, g.synligjernbane)]
    g = read(area.cache() / 'osm.gpkg', 'lines', mp, where="railway IN ('rail', 'narrow_gauge') OR railway = 'disused'")
    out = []
    for r, q in zip(g.itertuples(index=False), g.geometry.values):
        tags = json.loads(r.tags) if isinstance(r.tags, str) else {}
        out.append({'xy': shapely.get_coordinates(q), 'cls': 'rail', 'fam': 'rail', 'rank': 20, 'width': 3.2, 'w0': 3.2, 'name': r.name if isinstance(r.name, str) else '',
                    'mat': BALLAST, 'bridge': r.bridge == 'yes', 'tunnel': r.tunnel == 'yes', 'passage': False, 'layer': 0, 'tags': tags, 'id': r.osm_id})
    return out


# --- strokes --------------------------------------------------------------------------------------------------------

def link(ways):
    """Chains ways that continue each other at their ends: same family, small bend, preferably the same name and class.
    Returns a list of [(way, reversed)]."""
    ends = {}
    for i, w in enumerate(ways):
        xy = w['xy']
        if np.hypot(*(xy[0] - xy[-1])) < .02:
            continue
        for e in (0, 1):
            a, b = (xy[0], xy[1]) if e == 0 else (xy[-1], xy[-2])
            # direction over the first few metres, not over a 10 cm stub
            pts = xy if e == 0 else xy[::-1]
            d = np.hypot(*(pts - pts[0]).T)
            far = np.argmax(d > 4) if (d > 4).any() else len(pts) - 1
            v = pts[far] - pts[0]
            ends.setdefault((round(a[0] * 20), round(a[1] * 20)), []).append((i, e, v / max(np.hypot(*v), 1e-6)))
    mate = {}
    for lst in ends.values():
        pairs = []
        for a in range(len(lst)):
            for b in range(a + 1, len(lst)):
                (i, ei, vi), (j, ej, vj) = lst[a], lst[b]
                wi, wj = ways[i], ways[j]
                if i == j or wi['fam'] != wj['fam'] and {wi['fam'], wj['fam']} != {'road', 'track'}:
                    continue
                bend = np.degrees(np.arccos(np.clip(-vi @ vj, -1, 1)))
                same = bool(wi['name']) and wi['name'] == wj['name']
                if bend > (70 if same or len(lst) == 2 else 40):
                    continue
                pairs.append((bend + (0 if same else 15) + 8 * abs(wi['rank'] - wj['rank']) + 5 * (wi['mat'] != wj['mat']), i, ei, j, ej))
        for _, i, ei, j, ej in sorted(pairs):
            if (i, ei) not in mate and (j, ej) not in mate:
                mate[i, ei], mate[j, ej] = (j, ej), (i, ei)
    done, chains = set(), []
    for start in range(len(ways)):
        if start in done:
            continue
        # walk to one end, then collect
        i, e, seen = start, 0, {start}
        while (i, e) in mate:
            j, ej = mate[i, e]
            if j in seen:
                break
            seen.add(j)
            i, e = j, 1 - ej
        chain, e = [], e
        while i not in done:
            done.add(i)
            chain.append((i, e == 1))      # we stand at end e and walk to the other one
            nxt = mate.get((i, 1 - e))
            if nxt is None:
                break
            i, e = nxt
        chains.append(chain)
    return chains


def smooth_curve(xy, step=.5):
    """Hermite curve through the mapped points; tangents are limited so that real corners stay corners."""
    d = np.hypot(*np.diff(xy, axis=0).T)
    keep = np.r_[True, d > .05]
    xy = xy[keep]
    if len(xy) < 2:
        return None
    if len(xy) == 2:
        n = max(2, int(np.hypot(*(xy[1] - xy[0])) / step))
        return xy[0] + (xy[1] - xy[0]) * np.linspace(0, 1, n)[:, None]
    e = np.diff(xy, axis=0)
    L = np.hypot(*e.T)
    u = e / L[:, None]
    closed = np.hypot(*(xy[0] - xy[-1])) < .05
    tan = np.zeros_like(xy)
    w = L[1:, None], L[:-1, None]
    tan[1:-1] = (u[:-1] * w[0] + u[1:] * w[1])          # the shorter side counts more: circular arcs come out right
    tan[0], tan[-1] = u[0], u[-1]
    if closed:
        tan[0] = tan[-1] = u[-1] * L[0] + u[0] * L[-1]
    tan /= np.maximum(np.hypot(*tan.T), 1e-9)[:, None]
    bend = np.zeros(len(xy))
    bend[1:-1] = np.degrees(np.arccos(np.clip((u[:-1] * u[1:]).sum(1), -1, 1)))
    cap = np.interp(bend, [0, 10, 25, 50, 90], [60, 45, 20, 8, 3])
    out = []
    for i in range(len(L)):
        n = max(1, int(round(L[i] / step)))
        t = np.arange(n)[:, None] / n
        m0, m1 = tan[i] * min(L[i], cap[i], 1.0 * L[i]), tan[i + 1] * min(L[i], cap[i + 1])
        # keep straight segments straight where the tangent magnitude is capped
        m0 = m0 + u[i] * max(0, L[i] - cap[i])
        m1 = m1 + u[i] * max(0, L[i] - cap[i + 1])
        h = 2 * t**3 - 3 * t**2 + 1, t**3 - 2 * t**2 + t, -2 * t**3 + 3 * t**2, t**3 - t**2
        out.append(h[0] * xy[i] + h[1] * m0 + h[2] * xy[i + 1] + h[3] * m1)
    out.append(xy[-1:])
    return np.concatenate(out)


def build(area, ways) -> Net:
    chains = link(ways)
    P, S, W, first, fam = [], [], [], [0], []
    for chain in chains:
        pts, idx = [], []
        for i, rev in chain:
            xy = ways[i]['xy'][::-1] if rev else ways[i]['xy']
            pts.append(xy if not pts else xy[1:])
            idx.append(len(xy) - (1 if len(pts) > 1 else 0))
        raw = np.concatenate(pts)
        curve = smooth_curve(raw)
        if curve is None:
            continue
        s = np.r_[0, np.cumsum(np.hypot(*np.diff(curve, axis=0).T))]
        if s[-1] < 1.0:
            continue
        n = max(2, int(round(s[-1] / STEP)) + 1)
        st = np.linspace(0, s[-1], n)
        p = np.column_stack([np.interp(st, s, curve[:, 0]), np.interp(st, s, curve[:, 1])])
        # way of a station: arc length along the raw line, scaled
        rs = np.r_[0, np.cumsum(np.hypot(*np.diff(raw, axis=0).T))]
        cuts = rs[np.cumsum(idx) - 1] * s[-1] / max(rs[-1], 1e-6)
        k = np.minimum(np.searchsorted(cuts, st - 1e-6), len(chain) - 1)
        P.append(p)
        S.append(st)
        W.append(np.array([i for i, _ in chain])[k])
        first.append(first[-1] + n)
        fam.append(ways[chain[0][0]]['fam'])
    p, s, way, first = np.concatenate(P), np.concatenate(S), np.concatenate(W), np.array(first)
    net = Net(area.id, first, np.array(fam), np.array([ways[i]['rank'] for i in way], np.int16), p, None, s, way, np.array([ways[i]['mat'] for i in way], np.uint8), ways=ways)
    prev, nxt = np.arange(len(p)) - 1, np.arange(len(p)) + 1
    prev[first[:-1]], nxt[first[1:] - 1] = first[:-1], first[1:] - 1
    t = p[nxt] - p[prev]
    closed = np.hypot(*(p[first[:-1]] - p[first[1:] - 1]).T) < .1
    for k in np.flatnonzero(closed & (np.diff(first) > 4)):
        a, b = first[k], first[k + 1] - 1
        t[a] = t[b] = p[a + 1] - p[b - 1]
    net.t = t / np.maximum(np.hypot(*t.T), 1e-9)[:, None]
    net.hide = np.array([w['tunnel'] for w in ways])[way]
    return net


# --- edges ----------------------------------------------------------------------------------------------------------

def split_large(polys, margin, most=300, least=60.0):
    """Cuts polygons with many corners (a whole town's streets) into overlapping cells → cells, index of their polygon, and the square
    each cell is responsible for (NaN = the polygon is whole): a station then meets a small polygon instead of a huge one."""
    cells, whose, core = [], [], []
    stack = []
    for k, q in enumerate(polys):
        x0, y0, x1, y1 = q.bounds
        if shapely.get_num_coordinates(q) <= most:
            cells.append(q), whose.append(k), core.append((np.nan,) * 4)
        else:
            stack.append((q, k, x0 - margin, y0 - margin, max(x1 - x0, y1 - y0) + 2 * margin))
    while stack:
        q, k, x, y, size = stack.pop()
        if q.is_empty:
            continue
        if size <= least or shapely.get_num_coordinates(q) <= most / 3:
            cells.append(q), whose.append(k), core.append((x, y, x + size, y + size))
            continue
        h = size / 2
        for a, b in ((x, y), (x + h, y), (x, y + h), (x + h, y + h)):
            stack.append((shapely.intersection(q, shapely.box(a - margin, b - margin, a + h + margin, b + h + margin)), k, a, b, h))
    return np.array(cells, object), np.array(whose), np.array(core, float).reshape(-1, 4)


def chords(net, idx, polys, reach=14.0, slack=1.6, allowed=None):
    """The stretch of each station's cross-section inside a polygon, nearest to the axis: lo, hi, polygon (−1 = none)."""
    p, n = net.p[idx], net.n[idx]
    lines = shapely.linestrings(np.stack([p - n * reach, p + n * reach], 1))
    lo, hi, src, best = (np.full(len(idx), v) for v in (np.nan, np.nan, -1, np.inf))
    src = src.astype(int)
    if len(polys) == 0:
        return lo, hi, src
    cells, whose, core = split_large(polys, reach + 1)
    i, j = STRtree(cells).query(lines, 'intersects')
    ok = np.isnan(core[j, 0]) | ((p[i] >= core[j, :2]) & (p[i] < core[j, 2:])).all(1)
    i, j = i[ok], j[ok]
    parts, owner = shapely.get_parts(shapely.intersection(lines[i], cells[j]), return_index=True)
    j = whose[j]
    ok = shapely.get_type_id(parts) == 1
    parts, owner = parts[ok], owner[ok]
    c = shapely.get_coordinates(parts)
    q = np.r_[0, np.cumsum(shapely.get_num_coordinates(parts))]
    k = i[owner]
    a = ((c[q[:-1]] - p[k]) * n[k]).sum(1)
    b = ((c[q[1:] - 1] - p[k]) * n[k]).sum(1)
    a, b = np.minimum(a, b), np.maximum(a, b)
    gap = np.maximum(np.maximum(a, -b), 0)
    score = gap - 1e-3 * (b - a)
    for m in np.flatnonzero((gap <= slack) & (b - a > .4)):
        if score[m] < best[k[m]]:
            best[k[m]], lo[k[m]], hi[k[m]], src[k[m]] = score[m], a[m], b[m], j[owner[m]]
    return lo, hi, src


def tidy_edges(net, lo, hi, wdef, wmax):
    """Removes junction mouths from the measured edges and smooths them along every stroke."""
    out_lo, out_hi = np.empty_like(lo), np.empty_like(hi)
    for a, b in zip(net.first[:-1], net.first[1:]):
        l, h = lo[a:b].copy(), hi[a:b].copy()
        w = h - l
        ok = np.isfinite(w) & (w <= wmax[a:b])
        if ok.any():
            idx = np.arange(b - a)
            full = np.interp(idx, idx[ok], w[ok])
            med = median_filter(full, size=min(2 * ((b - a) // 2) - 1, 41) if b - a > 4 else 1, mode='nearest')
            ok &= (w < 1.35 * med + .3) & (w > .5 * med)
        if ok.sum() < max(1, .08 * (b - a)):
            out_lo[a:b], out_hi[a:b] = -wdef[a:b] / 2, wdef[a:b] / 2
            continue
        l, h = np.interp(idx, idx[ok], l[ok]), np.interp(idx, idx[ok], h[ok])
        # far from any measurement: back to the mapped axis and the default width
        near = maximum_filter1d(ok.astype(np.uint8), 25, mode='nearest') > 0
        l, h = np.where(near, l, -wdef[a:b] / 2), np.where(near, h, wdef[a:b] / 2)
        if b - a > 3:
            l, h = median_filter(l, 5, mode='nearest'), median_filter(h, 5, mode='nearest')
            l, h = gaussian_filter1d(l, 1.6, mode='nearest'), gaussian_filter1d(h, 1.6, mode='nearest')
        out_lo[a:b], out_hi[a:b] = l, h
    return out_lo, out_hi


# --- heights --------------------------------------------------------------------------------------------------------

def odd_smooth(z, sigma):
    """Gaussian along the road that keeps the end values (odd extension)."""
    n = len(z)
    if n < 3:
        return z.copy()
    r = min(int(4 * sigma) + 1, n - 1)
    ext = np.concatenate([2 * z[0] - z[r:0:-1], z, 2 * z[-1] - z[-2:-r - 2:-1]])
    return gaussian_filter1d(ext, sigma, mode='nearest')[r:r + n]


def profiles(net, dem, surface):
    """Longitudinal profile and crossfall of every stroke. Bridges take their height from the surface model."""
    o = np.array([-.92, -.5, 0, .5, .92])
    mid, half = (net.lo + net.hi) / 2, (net.hi - net.lo) / 2
    off = mid[:, None] + half[:, None] * o
    pts = net.p[:, None] + net.n[:, None] * off[:, :, None]
    h = dem(pts.reshape(-1, 2)).reshape(-1, 5).astype(float)
    # the fallen edge of a ditch is not the road: inner samples count more
    wgt = np.array([.5, 1, 1.2, 1, .5])
    mean = (h * wgt).sum(1) / wgt.sum()
    dx = off - (off * wgt).sum(1, keepdims=True) / wgt.sum()
    slope = ((h - mean[:, None]) * dx * wgt).sum(1) / np.maximum((dx * dx * wgt).sum(1), 1e-6)
    axis0 = (off * wgt).sum(1) / wgt.sum()
    net.z, net.c = np.empty(len(net.p)), np.empty(len(net.p))
    fam = net.fam[net.ids()]
    dsm = surface(net.p)
    sig = np.select([fam == 'rail', (fam == 'road') & ~net.town & (net.rank <= 3), fam == 'road', fam == 'track'], [8, 5, 3, 2.5], 1.6)
    cmax = np.select([fam == 'rail', (fam == 'road') & ~net.town & (net.rank <= 3), fam == 'road'], [.0, .06, .035], .05)
    for a, b in zip(net.first[:-1], net.first[1:]):
        z, c, s = mean[a:b].copy(), slope[a:b].copy(), net.s[a:b]
        br = net.bridge[a:b]
        for k in np.unique(br[br >= 0]):
            i = np.flatnonzero(br == k)
            i0, i1 = max(i[0] - 3, 0), min(i[-1] + 3, b - a - 1)     # the ground model often falls off just before the abutment
            lin = np.interp(s[i0:i1 + 1], [s[i0], s[i1]], [z[i0], z[i1]])
            top = median_filter(dsm[a + i0:a + i1 + 1].astype(float), min(5, i1 - i0 + 1), mode='nearest')
            long = s[i1] - s[i0] > 16
            good = np.isfinite(top) & (top - lin > -.8) & (top - lin < 4.0)
            z[i0:i1 + 1] = np.where(good, top, lin) if long and good.mean() > .7 else lin
            c[i0:i1 + 1] = 0
        sg, cm = np.median(sig[a:b]), cmax[a:b]
        c = np.clip(odd_smooth(np.clip(c, -.25, .25), sg), -cm, cm)
        zs = odd_smooth(z, sg)
        # never let the ground come through: raise the profile where the terrain stands above the plane of the road
        over = np.where(br[:, None] >= 0, -1, h[a:b] - (zs[:, None] + c[:, None] * (off[a:b] - axis0[a:b, None]))).max(1)
        lift = np.clip(over - .012, 0, .18)
        if len(lift) > 2:
            lift = gaussian_filter1d(maximum_filter1d(lift, 3, mode='nearest'), 1.2, mode='nearest')
        net.z[a:b], net.c[a:b] = zs + lift - c * axis0[a:b], c
    return net


# --- register polygons ----------------------------------------------------------------------------------------------

def touching(polys, others, dist=.3):
    """Share of each polygon's outline that runs along one of the others."""
    out = np.zeros(len(polys))
    if len(others) == 0:
        return out
    near = shapely.buffer(split_large(others, 1.0)[0], dist, quad_segs=2)
    ring = shapely.boundary(polys)
    i, j = STRtree(near).query(ring, 'intersects')
    length = shapely.length(shapely.intersection(ring[i], near[j]))
    np.add.at(out, i, length)
    return out / np.maximum(shapely.length(polys), 1e-6)


def classify_ways(net, polys, street, landcover):
    """What the cadastre's 'Weg' polygons are, from the centre lines inside them and their neighbours."""
    fam = net.fam[net.ids()]
    use = {f: np.bincount(net.src[(fam == f) & (net.src >= 0)], minlength=len(polys)) * STEP for f in ('road', 'drive', 'track', 'path')}
    mean_w = 2 * shapely.area(polys) / shapely.length(polys)
    touch = np.zeros(len(polys))
    touch[~street] = touching(polys[~street], polys[street])
    kind = np.full(len(polys), 'none', object)
    total = sum(use.values())
    kind[street] = 'road'
    c = landcover(shapely.get_coordinates(shapely.point_on_surface(polys)))
    for k in np.flatnonzero(~street):
        if use['road'][k] > 6 and use['road'][k] > .25 * total[k]:
            kind[k] = 'road'
        elif touch[k] > .28 and use['track'][k] + use['drive'][k] < 6 and mean_w[k] < 6:
            kind[k] = 'pavement'
        elif use['track'][k] + use['drive'][k] > 4:
            kind[k] = 'track'
        elif use['path'][k] > 4:
            kind[k] = 'path'
        elif touch[k] > .18 and mean_w[k] < 6:
            kind[k] = 'pavement'
        elif round(float(c[k])) in (2, 4) and shapely.area(polys[k]) > 12:
            kind[k] = 'track'
    return kind


def cadastre(area, mp, net):
    """Lübbecke: measured edges from ALKIS."""
    g = read(area.cache() / 'alkis.gpkg', 'Nutzung', mp, columns=['nutzart', 'bez', 'name'], where="nutzart IN ('Straßenverkehr', 'Weg', 'Platz')")
    bez = g.bez.fillna('').to_numpy(str)
    art = g.nutzart.to_numpy(str)
    street = (art == 'Straßenverkehr') & ~np.char.startswith(bez, 'Begleit')
    way = (art == 'Weg') & (bez == '')
    geo = shapely.make_valid(g.geometry.values)
    s = shapely.get_parts(shapely.union_all(shapely.buffer(geo[street], .02, join_style='mitre')))
    w = shapely.get_parts(geo[way])
    w = w[shapely.get_type_id(w) == 3]
    polys = np.concatenate([s, w])
    is_street = np.arange(len(polys)) < len(s)
    net.lo, net.hi, net.src = (np.full(len(net.p), v) for v in (np.nan, np.nan, -1))
    fam = net.fam[net.ids()]
    for sel, order in ((np.isin(fam, ['road']), (is_street, ~is_street)), (np.isin(fam, ['drive', 'track', 'path']), (~is_street, is_street))):
        idx = np.flatnonzero(sel & ~net.hide)
        for mask in order:
            todo = idx[net.src[idx] < 0]
            which = np.flatnonzero(mask)
            lo, hi, src = chords(net, todo, polys[which])
            net.lo[todo], net.hi[todo], net.src[todo] = lo, hi, np.where(src >= 0, which[src], -1)
    lc = Raster(area.cache() / 'landcover_1m.tif', mp)
    lc.a = np.round(lc.a)
    net.pkind = classify_ways(net, polys, is_street, lambda p: _nearest(lc, p))
    net.polys = polys
    platz = np.char.startswith(bez, 'Park') & (art == 'Platz')
    net.extra['parking'] = geo[platz]
    net.extra['pedestrian_zone'] = geo[(art == 'Platz') & (bez == 'Marktplatz') | np.char.startswith(bez, 'Fußg')]
    return net


def _nearest(r: Raster, p):
    en = r.mp.utm(p)
    y = np.clip(((r.y0 - en[:, 1]) / r.res).astype(int), 0, r.a.shape[0] - 1)
    x = np.clip(((en[:, 0] - r.x0) / r.res).astype(int), 0, r.a.shape[1] - 1)
    return r.a[y, x]


WMAX = {'road': 14.0, 'drive': 7.5, 'track': 7.0, 'path': 6.0, 'rail': 5.0}


def surveyed(area, mp, net):
    """Fanø: polygons between the surveyed road edges. Cross-lines every few metres close the cells even where an edge has a gap."""
    c = area.cache() / 'geodanmark.gpkg'
    vk = read(c, 'Vejkant', mp, columns=['type', 'kommune'])
    pk = read(c, 'Parkering', mp, columns=['kommune'])
    hl = read(c, 'Helle', mp, columns=['kommune'])
    sel = (vk.kommune.values == '0563') | np.isin(vk.type.values, ['Kørevej', 'Internvej', 'Cykelsti langs vej', 'Anden vej'])
    edges = np.concatenate([vk.geometry.values[sel], pk.geometry.values, hl.geometry.values])
    tree = STRtree(edges)
    fam = net.fam[net.ids()]
    reg = np.array([w.get('gd') is not None for w in net.ways])[net.way] & ~net.hide
    N = len(net.p)
    net.lo, net.hi = np.full(N, np.nan), np.full(N, np.nan)
    idx = np.flatnonzero(reg)
    p, n = net.p[idx], net.n[idx]
    for sign in (-1, 1):
        rays = shapely.linestrings(np.stack([p + n * sign * .15, p + n * sign * 9.0], 1))
        i, j = tree.query(rays, 'intersects')
        d = shapely.distance(shapely.points(p[i]), shapely.intersection(rays[i], edges[j]))
        best = np.full(len(idx), np.inf)
        np.minimum.at(best, i, d)
        best[~np.isfinite(best)] = np.nan
        if sign < 0:
            net.lo[idx] = -best
        else:
            net.hi[idx] = best
    w = net.hi - net.lo
    wmax = np.array([WMAX[f] for f in net.fam])[net.ids()]
    ok = np.isfinite(w) & (w < wmax) & (w > .5)
    # every third good station closes a cell, so do the ends of the strokes
    k = np.flatnonzero(ok)
    k = k[(np.arange(len(k)) % 3 == 0) | np.r_[True, np.diff(k) > 1] | np.r_[np.diff(k) > 1, True]]
    caps = shapely.linestrings(np.stack([net.p[k] + net.n[k] * (net.lo[k] - .06)[:, None], net.p[k] + net.n[k] * (net.hi[k] + .06)[:, None]], 1))
    cells = []
    box = shapely.total_bounds(edges)
    # node and polygonise in tiles; cells are small, a margin of 60 m makes the tiles agree
    T = 2000.0
    ec, cc = shapely.box(*shapely.bounds(edges).T), shapely.box(*shapely.bounds(caps).T)
    te, tc = STRtree(ec), STRtree(cc)
    for x in np.arange(box[0], box[2], T):
        for y in np.arange(box[1], box[3], T):
            win = shapely.box(x - 60, y - 60, x + T + 60, y + T + 60)
            a, b = te.query(win), tc.query(win)
            if len(b) == 0:
                continue
            f = shapely.get_parts(shapely.polygonize([shapely.unary_union(np.concatenate([edges[a], caps[b]]), grid_size=.005)]))
            q = shapely.get_coordinates(shapely.centroid(f))
            f = f[(q[:, 0] >= x) & (q[:, 0] < x + T) & (q[:, 1] >= y) & (q[:, 1] < y + T)]
            cells.append(f)
    cells = np.concatenate(cells)
    area_ = shapely.area(cells)
    cells = cells[(area_ > .3) & (area_ < 900)]
    # a cell belongs to the family of the most important axis inside it
    pts = shapely.points(net.p[idx])
    i, j = STRtree(cells).query(pts, 'intersects')
    fams = ['road', 'track', 'drive', 'path']
    count = {f: np.bincount(j[fam[idx[i]] == f], minlength=len(cells)) for f in fams}
    total = sum(count.values()) * STEP
    good = (total >= 1) & (shapely.area(cells) < 13 * (total + 7)) & (shapely.length(cells) < 5 * total + 60)
    kind = np.select([count['road'] > 0, count['track'] > 0, count['drive'] > 0, count['path'] > 0], ['road', 'track', 'drive', 'path'], 'none')
    # what surveyed edges enclose but no axis enters: fillets and widenings next to accepted cells stay open here
    polys, pk_ = [], []
    for f in fams:
        u = shapely.get_parts(shapely.union_all(cells[good & (kind == f)]))
        polys.append(u)
        pk_ += [f] * len(u)
    net.polys, net.pkind = np.concatenate(polys), np.array(pk_, object)
    net.src = np.full(N, -1)
    i, j = STRtree(net.polys).query(pts, 'intersects')
    net.src[idx[i]] = j
    net.extra['edges'] = edges
    # cycle tracks that share the kerb with the carriageway are raised like a pavement
    path, road = np.flatnonzero(net.pkind == 'path'), np.flatnonzero(net.pkind == 'road')
    t = touching(net.polys[path], net.polys[road], .35)
    net.pkind[path[t > .3]] = 'pavement'
    net.extra['parking_lines'] = pk.geometry.values
    net.extra['islands'] = shapely.get_parts(shapely.polygonize(list(hl.geometry.values)))
    return net


def buildings(area, mp):
    if area.id == 'luebbecke':
        g = read(area.cache() / 'alkis.gpkg', 'GebauedeBauwerk', mp, columns=['gfkzshh', 'rellage'])
        keep = ~g.gfkzshh.str.startswith('51009').fillna(False).values & (g.rellage.values != 'Unter der Erdoberfläche')
        geo = g.geometry.values[keep]
    else:
        geo = read(area.cache() / 'geodanmark.gpkg', 'Bygning', mp, columns=['kommune']).geometry.values
        geo = shapely.buffer(geo, -.25, join_style='mitre')     # the survey shows the eaves, the wall stands behind them
    geo = shapely.get_parts(shapely.make_valid(geo))
    return geo[(shapely.get_type_id(geo) == 3) & (shapely.area(geo) > 2)]


# --- markings -------------------------------------------------------------------------------------------------------

def markings(area, mp, net):
    fam = net.fam[net.ids()]
    w = net.hi - net.lo
    tag = lambda k, d=None: np.array([x['tags'].get(k, d) for x in net.ways], object)[net.way]
    none = tag('lane_markings') == 'no'
    hard = np.isin(net.mat, [ASPHALT, WORN, CONCRETE])
    rank, town = net.rank, net.town
    de = area.id == 'luebbecke'
    major = rank <= 2
    link = np.array(['_link' in x['cls'] or x.get('oneway', False) for x in net.ways])[net.way]
    mark = np.zeros(len(net.p), np.uint8)
    mark[(fam == 'road') & hard & ~none & major & ~town & (w > 5.2)] = COUNTRY
    mark[(fam == 'road') & hard & ~none & (rank <= (1 if de else 2)) & town & (w > 5.8)] = DASHED
    mark[(fam == 'road') & hard & ~none & (rank == 2) & town & (w > 6.4)] = DASHED
    mark[(fam == 'road') & hard & ~none & (rank == 3) & ~town & (w > 5.6)] = DASHED
    mark[link & (mark > 0)] = NO_MARK
    mark[np.array([x['tags'].get('junction') in ('roundabout', 'circular') for x in net.ways])[net.way]] = NO_MARK
    # solid line before traffic lights
    sig = read(area.cache() / 'osm.gpkg', 'points', mp, columns=['highway', 'tags'], where="highway IN ('traffic_signals', 'crossing')")
    from scipy.spatial import cKDTree
    tree = cKDTree(net.p)
    lights = shapely.get_coordinates(sig.geometry.values[sig.highway.values == 'traffic_signals'])
    for k in np.unique(np.concatenate([np.array(q, int) for q in tree.query_ball_point(lights, 28)] or [np.zeros(0, int)])).astype(int):
        if mark[k] in (DASHED, COUNTRY) and rank[k] <= 2 and w[k] > 5.8:
            mark[k] = SOLID
    # side roads open the edge line
    ids = net.ids()
    ends = np.r_[net.first[:-1], net.first[1:] - 1]
    ends = ends[(fam[ends] == 'road') & (rank[ends] <= 6)]
    for e, near in zip(ends, tree.query_ball_point(net.p[ends], 12)):
        near = np.array([k for k in near if ids[k] != ids[e] and mark[k] == COUNTRY], int)
        if len(near):
            mark[near] = DASHED
    # crossings of two marked strokes: the less important one stops
    tags = [json.loads(t) for t in sig.tags.values]
    zebra = np.array([h == 'crossing' and (t.get('crossing_ref') == 'zebra' or t.get('crossing') == 'zebra' or t.get('crossing:markings') == 'zebra' or
                      (not de and t.get('crossing') == 'uncontrolled' and t.get('crossing:markings') is None))
                      for h, t in zip(sig.highway.values, tags)], bool)
    road = np.flatnonzero((fam == 'road') & (rank <= 6) & ~net.hide)
    zt = cKDTree(net.p[road])
    d, k = zt.query(shapely.get_coordinates(sig.geometry.values[zebra]))
    for d, k in zip(d, road[k % len(road)]):
        if d < 2.5:
            for m in (k - 1, k):
                if net.first[ids[k]] <= m < net.first[ids[k] + 1] - 1:
                    mark[m] = ZEBRA         # the interval m … m + 1
    net.mark = mark
    net.extra['zebra'] = int((mark == ZEBRA).sum())
    return net


def built_up(net, houses):
    from scipy.spatial import cKDTree
    t = cKDTree(shapely.get_coordinates(shapely.centroid(houses[shapely.area(houses) > 40])))
    n = np.array([len(x) for x in t.query_ball_point(net.p[::4], 55, workers=4)])
    n = np.repeat(n, 4)[:len(net.p)].astype(float)
    out = np.zeros(len(net.p), bool)
    for a, b in zip(net.first[:-1], net.first[1:]):
        out[a:b] = gaussian_filter1d(n[a:b], 15, mode='nearest') > 5
    return out


def load(area, log=print) -> tuple[Net, Map]:
    mp = Map(area)
    osm = osm_ways(area, mp)
    ways = as_built(area, osm if area.id == 'luebbecke' else geodanmark_ways(area, mp, osm))
    rail = rail_ways(area, mp)
    # nothing outside the hero box (a feature may stick out)
    from lp.geo import tile_lonlat
    x0, x1, y0, y1 = area.tile_range(13)
    cx, _, cz = mp.frame.from_lonlat(*tile_lonlat(np.array([x0, x1 + 1, x0, x1 + 1]), np.array([y0, y0, y1 + 1, y1 + 1]), 13))
    box = shapely.box(max(cx[0], cx[2]), max(-cz[2], -cz[3]), min(cx[1], cx[3]), min(-cz[0], -cz[1]))
    inside = []
    for w in ways + rail:
        g = shapely.intersection(shapely.linestrings(w['xy']), box)
        for q in shapely.get_parts(g):
            if q.geom_type == 'LineString' and q.length > 1:
                inside.append(dict(w, xy=shapely.get_coordinates(q)))
    net = build(area, inside)
    net.extra['box'] = np.array(box.bounds)
    log(f'{len(inside)} ways, {len(net.first) - 1} strokes, {len(net.p)} stations')
    houses = buildings(area, mp)
    net.extra['buildings'] = houses
    net.town = built_up(net, houses)
    net = cadastre(area, mp, net) if area.id == 'luebbecke' else surveyed(area, mp, net)
    ids = net.ids()
    wdef = np.array([w['width'] or w['w0'] for w in net.ways], float)[net.way]
    wmax = np.array([WMAX[f] for f in net.fam])[ids]
    net.lo, net.hi = tidy_edges(net, net.lo, net.hi, wdef, wmax)
    log('polygons', {k: int((net.pkind == k).sum()) for k in np.unique(net.pkind)}, 'stations measured', f'{(net.src >= 0).mean():.0%}')
    bridge = np.array([w['bridge'] for w in net.ways])[net.way]
    net.bridge = np.full(len(net.p), -1, np.int32)
    run = np.flatnonzero(bridge & ~np.r_[False, bridge[:-1] & (ids[1:] == ids[:-1])])
    for b, a in enumerate(run):
        e = a
        while e < len(bridge) and bridge[e] and ids[e] == ids[a]:
            e += 1
        net.bridge[a:e] = b
    markings(area, mp, net)
    dsm = Raster(area.cache() / ('dom1.vrt' if area.id == 'luebbecke' else 'dsm_2m.tif'), mp)
    profiles(net, Raster(area.cache() / 'dem_1m.tif', mp), dsm)
    return net, mp
