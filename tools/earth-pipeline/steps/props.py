"""Step "props": the small things of a hero area → public/earth/<area>/props.bin.gz.

    python steps/props.py <area> [bake]               everything, then the self-check
    python steps/props.py <area> boats                only the boats seen in the orthophoto (cached; Fanø)
    python steps/props.py <area> check                structural self-check of the written files
    python steps/props.py <area> preview <dir> name=lon,lat[,size m] …     props over the photo

Two kinds of things are placed, `sources` in the meta file counts them:

  mapped   GeoDanmark (every street lamp, manhole, gully, fence, quay of Fanø and Esbjerg, ± 0.1 m) and OpenStreetMap
           (benches, bins, lamps, signs, crossings, bus stops, power towers, sea marks, flagpoles, play equipment …).
           Heights come from the LiDAR surface where the thing shows up in it (towers, hedges, masts, flagpoles).
  rule     where nothing is mapped: lamps along built-up streets, signs at junctions, garden fences on parcel borders,
           manholes, graves … deterministic: the random numbers depend only on the place (`draw`).

Everything is worked out in UTM and moved to the area frame at the end. Nothing may stand in a building or on a carriageway
(`Placer.settle` pushes it out or drops it), and y is the terrain of `dem_1m.tif`. Only what floats (boats, buoys) lies on the water.
"""
from __future__ import annotations

import json
import math
import sys
import time
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

import cv2
import geopandas as gpd
import numpy as np
import pyogrio
import rasterio
import shapely
import shapely.ops
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.windows import Window
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import config  # noqa: E402
from lp.bundle import read_bundle, write_bundle  # noqa: E402
from roads import load_chunk  # noqa: E402
from lp.geo import Frame, lonlat_tile  # noqa: E402

POINT_KINDS = ['street_lamp', 'bench', 'bin', 'traffic_sign', 'traffic_light', 'bus_shelter', 'bollard', 'post_box', 'info_board', 'flagpole',
               'mast', 'power_tower', 'power_pole', 'wind_turbine', 'statue', 'fountain', 'playground', 'picnic_table', 'manhole', 'boulder',
               'beach_marker', 'buoy', 'boat', 'table_set', 'christmas_tree', 'bicycle_stand', 'gravestone', 'gate', 'hunting_stand', 'street_cabinet']
LINE_KINDS = ['fence_wood', 'fence_wire', 'fence_metal', 'wall_brick', 'wall_stone', 'hedge', 'power_line', 'guard_rail', 'dike_edge', 'groyne']
#: names of the variants, index = variant (PRODUCTS.md § props has the prose)
VARIANTS = {
    'street_lamp': ['post_top', 'arm', 'lantern', 'wall', 'floodlight'],
    'bench': ['backrest', 'no_backrest'],
    'bin': ['litter_bin', 'recycling_container'],
    'traffic_sign': ['give_way', 'stop', 'priority_road', 'town', 'zone_30', 'speed_limit', 'crossing', 'bus_stop', 'street_name', 'guidepost',
                     'level_crossing', 'no_cars', 'canal_notice'],
    'traffic_light': ['vehicle', 'pedestrian', 'level_crossing'],
    'bus_shelter': ['glass', 'hut'],
    'bollard': ['street', 'mooring', 'block'],
    'info_board': ['board', 'map', 'tactile_model'],
    'flagpole': ['pennant', 'national_flag', 'bare', 'advertising', 'signal', 'emblem', 'coast'],
    'mast': ['lattice', 'tube', 'chimney', 'crane', 'light_beacon', 'observation_tower'],
    'power_tower': ['110kV_one_level', '110kV_donau', '380kV', '60kV', 'portal'],
    'statue': ['sculpture', 'war_memorial', 'stone', 'pillory', 'cross', 'cannon', 'anchor', 'milestone'],
    'fountain': ['basin', 'beer_fountain'],
    'playground': ['swing', 'slide', 'climbing_frame', 'sandpit', 'spring_rider', 'seesaw', 'tower', 'zipwire', 'nest_swing', 'ship'],
    'manhole': ['cover', 'gully'],
    'beach_marker': ['wooden_post', 'rescue_number', 'no_cars', 'bathing_flag'],
    'buoy': ['port', 'starboard', 'cardinal_n', 'cardinal_e', 'cardinal_s', 'cardinal_w', 'special', 'safe_water', 'swim_area',
             'beacon_port', 'beacon_starboard', 'beacon_other'],
    'boat': ['motor_boat', 'sailing_yacht', 'cutter', 'dinghy', 'barge', 'yacht_ashore'],
    'table_set': ['parasol', 'plain'],
    'gravestone': ['upright', 'wide', 'cross', 'low'],
    'gate': ['field_gate', 'lift_gate', 'level_crossing', 'cycle_barrier'],
    'street_cabinet': ['cabinet', 'charging_post'],
    'fence_wood': ['pickets', 'boards', 'rails', 'dune'],
    'fence_wire': ['mesh', 'pasture'],
    'fence_metal': ['bars', 'high_security'],
    'hedge': ['evergreen', 'deciduous'],
    'power_line': ['110kV_one_level', '110kV_donau', '380kV', '60kV', 'minor'],
    'guard_rail': ['steel'],
    'dike_edge': ['toe'],
    'groyne': ['stone', 'timber'],
}
#: cross-arms of `power_line` / `power_tower` variants: [height above the lowest cross-arm, conductor offsets across the line] in metres
POWER_ARMS = {'110kV_one_level': [[0, [-7.5, -5, -2.5, 2.5, 5, 7.5]]], '110kV_donau': [[0, [-7, -3.8, 3.8, 7]], [4.5, [-4.5, 4.5]]],
              '380kV': [[0, [-13.5, -8, 8, 13.5]], [9.5, [-9.5, 9.5]]], '60kV': [[0, [-4.5, 4.5]], [2.8, [-3.6, 3.6]], [5.6, [-2.8, 2.8]]],
              'minor': [[0, [-1, 0, 1]]]}
#: what `scale` means; kinds not listed: 1 = usual size
SCALE = {'street_lamp': 'height of the lamp head, m', 'flagpole': 'height, m', 'mast': 'height, m', 'power_tower': 'height, m', 'power_pole': 'height, m',
         'wind_turbine': 'hub height, m; variant = rotor diameter, m', 'boat': 'length, m', 'buoy': 'height above the water (beacons: above their foot), m',
         'christmas_tree': 'height, m', 'bicycle_stand': 'length of the rack, m', 'gate': 'width, m', 'gravestone': 'height, m', 'statue': 'height, m',
         'boulder': 'diameter, m', 'playground': '1 = usual size', 'fountain': 'diameter of the basin, m', 'beach_marker': 'height, m'}
#: clearance (to buildings, to carriageways) in metres; None = do not test
CLEAR = defaultdict(lambda: (0.35, 0.3), {
    'manhole': (0.3, None), 'gate': (None, None), 'boat': (None, None), 'buoy': (None, None), 'wind_turbine': (None, None), 'power_tower': (None, None),
    'mast': (None, None), 'bollard': (0.2, None), 'traffic_light': (0.2, 0.25), 'bus_shelter': (0.8, 0.9), 'fountain': (0.5, None),
    'table_set': (0.6, 0.3), 'christmas_tree': (3.0, 1.5), 'gravestone': (0.4, 0.4), 'statue': (0.2, 0.2), 'playground': (0.8, 0.8), 'beach_marker': (0.5, None)})
WIDTH = {'motorway': 11, 'trunk': 9, 'primary': 7.5, 'secondary': 6.5, 'tertiary': 6.0, 'unclassified': 5.0, 'residential': 5.5, 'living_street': 5.0,
         'service': 3.6, 'track': 3.0, 'busway': 4, 'pedestrian': 5.0, 'primary_link': 5, 'secondary_link': 5, 'tertiary_link': 5, 'trunk_link': 5,
         'footway': 1.8, 'path': 1.4, 'cycleway': 2.4, 'steps': 1.8, 'bridleway': 2.0}
CARRIAGE = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'busway',
            'primary_link', 'secondary_link', 'tertiary_link', 'trunk_link'}
MAJOR = {'trunk', 'primary', 'secondary', 'tertiary', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link'}
STREET = MAJOR | {'residential', 'living_street', 'unclassified', 'pedestrian'}
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.1f} s]', *a, flush=True)


def draw(*place, n=1):
    """Uniform random numbers in [0, 1) that depend only on the place (UTM, 0.1 m) and a salt: a rerun gives the same things."""
    h = 1469598103934665603
    for v in place:
        v = int(round(v * 10)) if isinstance(v, (float, np.floating)) else (sum(ord(c) * 31**i for i, c in enumerate(v[:12])) if isinstance(v, str) else int(v))
        h = ((h ^ (v & 0xFFFFFFFFFFFF)) * 1099511628211) & 0xFFFFFFFFFFFFFFFF
    r = np.random.default_rng(h).random(n)
    return float(r[0]) if n == 1 else r


def heading(dx, dy):
    """Clockwise from (grid) north of the direction (dx east, dy north)."""
    return np.arctan2(dx, dy)


def unit(v):
    n = np.hypot(v[..., 0], v[..., 1])
    return v / np.where(n > 0, n, 1)[..., None]


def tangent(line, s, d=1.5):
    a, b = shapely.line_interpolate_point(line, max(s - d, 0)), shapely.line_interpolate_point(line, min(s + d, line.length))
    v = np.array([b.x - a.x, b.y - a.y])
    n = math.hypot(*v)
    return v / n if n > 1e-6 else np.array([0.0, 1.0])


BESIDE = ('street_lamp', 'traffic_light', 'traffic_sign', 'street_cabinet', 'bench', 'bin', 'post_box', 'info_board', 'flagpole', 'bus_shelter')


def road_chunks(area):
    """→ (cx, cz), sections, triangles that face up, of every baked chunk of roads."""
    for path in sorted((area.out / 'roads').glob('*.bin.gz')):
        _, s = load_chunk(path)
        t = s['index']
        yield tuple(int(v) for v in path.name.split('.')[0].split('_')), s, t[s['pn'][t][:, :, 1].min(1) > 100]


class Lanes:
    """The baked carriageways, without parking bays."""

    def __init__(self, area):
        self.size, self.parts = area.chunk, {}
        for (a, b), s, t in road_chunks(area):
            t = t[np.isin(s['pMat'][t[:, 0]], (0, 1)) & (s['pMark'][t[:, 0]] != 5)]
            self.parts[a, b] = (np.column_stack([s['px'], s['pz']])[t] + [a * area.chunk, b * area.chunk]).astype(np.float32)

    def around(self, x, z):
        """Per chunk: the indices of the points in it, the carriageway up to 8 m beyond it, its tree."""
        cx, cz = np.floor(x / self.size).astype(int), np.floor(z / self.size).astype(int)
        for a, b in sorted(set(zip(cx.tolist(), cz.tolist()))):
            low = np.array([a, b]) * self.size - 8
            near = [p[((p.max(1) > low) & (p.min(1) < low + self.size + 16)).all(1)]
                    for k in (-1, 0, 1) for m in (-1, 0, 1) if (p := self.parts.get((a + k, b + m))) is not None]
            if near:
                lane = shapely.polygons(np.concatenate(near).astype(float))
                yield np.flatnonzero((cx == a) & (cz == b)), lane, shapely.STRtree(lane)

    def under(self, x, z):
        """Which of the points stand on a carriageway."""
        on = np.zeros(len(x), bool)
        for i, _, tree in self.around(x, z):
            on[i[np.unique(tree.query(shapely.points(x[i], z[i]), 'intersects')[0])]] = True
        return on


def off_lanes(area, x, z):
    """Moves what stands on a carriageway, mostly of a junction, to its edge → x, z, moved, lost (farther than 6 m from any edge)."""
    stored = lambda v: np.round(v * 64) / 64                             # noqa: E731  the file's precision decides at the edges
    x, z, lanes = stored(x), stored(z), Lanes(area)
    moved = lanes.under(x, z)
    todo = np.flatnonzero(moved)
    for i, lane, tree in lanes.around(x[todo], z[todo]):
        for j in todo[i]:
            c = shapely.Point(x[j], z[j])
            street = shapely.union_all(shapely.buffer(lane[tree.query(c.buffer(6.5), 'intersects')], .01))
            edge = shapely.intersection(shapely.boundary(street), c.buffer(6))
            if not edge.is_empty:
                e = shapely.ops.nearest_points(edge, c)[0]
                way = np.array([e.x - c.x, e.y - c.y]) / max(math.hypot(e.x - c.x, e.y - c.y), 1e-6)
                x[j], z[j] = np.array([e.x, e.y]) + way * .4
    x, z = stored(x), stored(z)
    return x, z, moved, lanes.under(x, z)


def on_roads(area, kind, x, y, z):
    """Heights on the baked roads: their surface is smoother than the terrain, pavements are raised."""
    y = y.copy()
    skip = np.isin(kind, [POINT_KINDS.index(i) for i in ('buoy', 'boat', 'wind_turbine', 'power_tower', 'power_pole', 'beach_marker')])
    cx, cz = np.floor(x / area.chunk).astype(int), np.floor(z / area.chunk).astype(int)
    for (a, b), s, t in road_chunks(area):
        i = np.flatnonzero((cx == a) & (cz == b) & ~skip)
        if len(i) == 0:
            continue
        p = np.column_stack([s['px'], s['pz']])[t]
        q = np.column_stack([x[i] - a * area.chunk, z[i] - b * area.chunk])
        m, k = shapely.STRtree(shapely.polygons(p)).query(shapely.points(q), 'intersects')
        e1, e2, d = p[k, 1] - p[k, 0], p[k, 2] - p[k, 0], q[m] - p[k, 0]
        det = e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]
        ok = np.abs(det) > 1e-9
        m, k, e1, e2, d, det = m[ok], k[ok], e1[ok], e2[ok], d[ok], det[ok]
        u, v = (d[:, 0] * e2[:, 1] - d[:, 1] * e2[:, 0]) / det, (e1[:, 0] * d[:, 1] - e1[:, 1] * d[:, 0]) / det
        h = s['py'][t[k, 0]] * (1 - u - v) + s['py'][t[k, 1]] * u + s['py'][t[k, 2]] * v
        near = np.abs(h - y[i[m]]) < .7                     # not the road under or over a bridge
        for g, w in zip(i[m[near]], h[near]):
            y[g] = w
    return y


# ---------------------------------------------------------------------------------------------------------------------------- data

class Tiles:
    """One band of a raster of the whole area, read in tiles on demand."""
    SIZE, KEEP = 512, 96

    def __init__(self, path):
        self.file = rasterio.open(path)
        self.shape, self.t = self.file.shape, self.file.transform
        self.cache = {}

    def tile(self, k):
        if k not in self.cache:
            if len(self.cache) >= self.KEEP:
                self.cache.pop(next(iter(self.cache)))
            i, j = divmod(k, 10000)
            v = self.file.read(1, window=Window(j * self.SIZE, i * self.SIZE, self.SIZE + 1, self.SIZE + 1).intersection(Window(0, 0, *self.shape[::-1])))
            self.cache[k] = np.pad(v, [(0, 1 + self.SIZE - n) for n in v.shape], 'edge')
        return self.cache[k]

    def around(self, i, j):
        """Values at the rows i and columns j, right of them, below, below right."""
        i, j = np.asarray(i), np.asarray(j)
        out = np.empty((4, *i.shape), self.file.dtypes[0])
        key = i // self.SIZE * 10000 + j // self.SIZE
        for k in np.unique(key):
            m, v = key == k, self.tile(int(k))
            r, c = i[m] % self.SIZE, j[m] % self.SIZE
            out[:, m] = v[r, c], v[r, c + 1], v[r + 1, c], v[r + 1, c + 1]
        return out


class Data:
    """Everything known about the area, in UTM."""

    def __init__(self, area_id):
        self.a = a = config.area(area_id)
        self.id = area_id
        self.dk = area_id == 'fanoe'
        self.F = Frame(a)
        self.poles = [self.F.lonlat_to_utm(*self.F.to_lonlat(p[0], p[1])) for p in POLES] if self.dk else []
        self.c = config.CACHE / area_id
        w, s, e, n = a.bbox_lonlat()
        x, y = self.F.lonlat_to_utm(np.array([w, w, e, e]), np.array([s, n, s, n]))
        self.box = (x.min(), y.min(), x.max(), y.max())
        self.dem = Tiles(self.c / 'dem_1m.tif')
        self.osm = {k: self._osm(k) for k in ('points', 'lines', 'areas')}
        self._roads()
        self._buildings()
        self._settlement()
        self.surface = Surface(self.c / ('dsm_04.vrt' if self.dk else 'dom1.vrt'), self.c / ('dtm_04.vrt' if self.dk else 'dgm1.vrt'))

    def _osm(self, layer):
        g = pyogrio.read_dataframe(self.c / 'osm.gpkg', layer=layer, bbox=self.box)
        g['t'] = [json.loads(t) for t in g.tags]
        return g

    def inside(self, e, n, margin=0.0):
        lon, lat = self.F.utm_to_lonlat(np.asarray(e, float), np.asarray(n, float))
        w, s, ea, no = self.a.bbox_lonlat()
        m = margin / 70000
        return (lon > w - m) & (lon < ea + m) & (lat > s - m) & (lat < no + m)

    def ground(self, e, n):
        """Terrain height, bilinear."""
        t = self.dem.t
        x, y = (np.asarray(e, float) - t.c) / t.a - 0.5, (np.asarray(n, float) - t.f) / t.e - 0.5
        h, w = self.dem.shape
        x, y = np.clip(x, 0, w - 1.001), np.clip(y, 0, h - 1.001)
        i, j = y.astype(int), x.astype(int)
        fy, fx = y - i, x - j
        a, b, c, d = self.dem.around(i, j)
        return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy

    # roads
    def _roads(self):
        g = self.osm['lines']
        g = g[g.highway.isin(WIDTH)].reset_index(drop=True)
        half = np.empty(len(g))
        edges = None
        if self.dk:
            k = self.gd('Vejkant')
            k = k[k.type.isin(['Kørevej', 'Internvej', 'Indkørselsvej', 'Anden vej'])]
            edges = shapely.STRtree(shapely.force_2d(k.geometry.values))
        for i, (q, hw, w, t) in enumerate(zip(g.geometry.values, g.highway, g.width, g.t)):
            try:
                v = float(str(w).replace(',', '.').split(' ')[0])
                if not 0.3 < v < 30:
                    raise ValueError
            except ValueError:
                v = WIDTH[hw]
                lanes = t.get('lanes', '')
                if hw in MAJOR and lanes.isdigit() and int(lanes) > 2:
                    v = 3.25 * int(lanes)
                if hw == 'service' and t.get('service') == 'parking_aisle':
                    v = 5.0
                if hw == 'track' and t.get('tracktype') in ('grade1', 'grade2'):
                    v = 3.2
                if edges is not None and hw in CARRIAGE and q.length > 4:
                    p = shapely.line_interpolate_point(q, np.linspace(0.1, 0.9, max(3, int(q.length / 12))) * q.length)
                    d = edges.query_nearest(p, return_distance=True, all_matches=False)[1]
                    d = d[(d > 0.9) & (d < 7)]
                    if len(d):
                        v = 2 * float(np.median(d))
            half[i] = v / 2
        self.roads = g.assign(half=half, car=g.highway.isin(CARRIAGE) & (g.tunnel != 'yes'))
        self.road_geom = self.roads.geometry.values
        car = np.flatnonzero(self.roads.car.values)
        self.car_idx, self.car_tree = car, shapely.STRtree(self.road_geom[car])
        self.road_tree = shapely.STRtree(self.road_geom)
        if self.dk:   # squares drawn as areas are no carriageways
            pass
        # junctions: vertices shared by roads
        ends = defaultdict(list)
        for i in np.flatnonzero(self.roads.highway.isin(CARRIAGE | {'pedestrian'}).values):
            xy = shapely.get_coordinates(self.road_geom[i])
            for j, (x, y) in enumerate(np.round(xy, 2)):
                ends[(x, y)].append((i, j, len(xy)))
        self.nodes = ends
        self.junctions = {}
        for p, on in ends.items():
            arms = sum((j > 0) + (j < n - 1) for _, j, n in on)
            real = [i for i, _, _ in on if self.roads.highway.values[i] != 'service' or self.roads.t.values[i].get('service') not in ('driveway', 'parking_aisle')]
            if arms >= 3 and len(set(real)) >= 1 and arms >= 3:
                self.junctions[p] = on

    def road_gap(self, e, n):
        """Distance to the nearest carriageway edge (negative = on it), capped at 12 m, and the index of that road (−1)."""
        p = shapely.points(np.asarray(e, float), np.asarray(n, float))
        i, j = self.car_tree.query(p, predicate='dwithin', distance=17)
        d = shapely.distance(p[i], self.car_tree.geometries[j]) - self.roads.half.values[self.car_idx[j]]
        best, who = np.full(len(p), 12.0), np.full(len(p), -1)
        o = np.argsort(-d)
        best[i[o]], who[i[o]] = np.minimum(d[o], 12), self.car_idx[j[o]]
        return best, who

    def nearest_road(self, p, dist, classes=CARRIAGE, named=False):
        k = self.road_tree.query(p, predicate='dwithin', distance=dist)
        hw = self.roads.highway.values
        k = [i for i in k if hw[i] in classes and (not named or isinstance(self.roads.name.values[i], str))]
        if not k:
            return None
        d = shapely.distance(self.road_geom[k], p)
        return k[int(np.argmin(d))]

    # buildings and settlements
    def _buildings(self):
        if self.dk:
            g = self.gd('Bygning')
        else:
            g = pyogrio.read_dataframe(self.c / 'alkis.gpkg', layer='GebauedeBauwerk', bbox=self.box)
            g = g[g.rellage != 'Unter der Erdoberfläche']
        self.buildings = g.reset_index(drop=True)
        self.bgeom = shapely.make_valid(shapely.force_2d(self.buildings.geometry.values))
        self.btree = shapely.STRtree(self.bgeom)

    def wall_gap(self, e, n, cap=6.0):
        """Distance to the nearest building (0 inside), capped, and its index (−1)."""
        p = shapely.points(np.asarray(e, float), np.asarray(n, float))
        i, j = self.btree.query(p, predicate='dwithin', distance=cap)
        d = shapely.distance(p[i], self.bgeom[j])
        best, who = np.full(len(p), cap), np.full(len(p), -1)
        o = np.argsort(-d)
        best[i[o]], who[i[o]] = d[o], j[o]
        return best, who

    def _settlement(self):
        """5 m raster of built-up land (closed, without single farms): 1 = built-up."""
        x0, y0, x1, y1 = self.box
        t = from_origin(x0, y1, 5, 5)
        shape = (int((y1 - y0) / 5) + 1, int((x1 - x0) / 5) + 1)
        if self.dk:
            polys = np.concatenate([self.gd(k).geometry.values for k in ('LavBebyggelse', 'HoejBebyggelse', 'Bykerne', 'Erhverv')])
        else:
            u = self.landuse = pyogrio.read_dataframe(self.c / 'alkis.gpkg', layer='Nutzung', bbox=self.box)
            polys = u[u.nutzart.isin(['Wohnbaufläche', 'Fläche gemischter Nutzung', 'Industrie- und Gewerbefläche', 'Fläche besonderer funktionaler Prägung'])].geometry.values
        m = rasterize([(p, 1) for p in shapely.force_2d(polys) if p and not p.is_empty], shape, transform=t, dtype=np.uint8, all_touched=True)
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
        m = cv2.morphologyEx(cv2.dilate(m, np.ones((5, 5), np.uint8)), cv2.MORPH_CLOSE, k)
        lab, _ = ndi.label(m)
        size = np.bincount(lab.ravel())
        size[0] = 0
        self.town = (size[lab] * 25 > 45000).astype(np.uint8)
        self.town_t = t

    def built_up(self, e, n):
        j = ((np.asarray(e) - self.town_t.c) / 5).astype(int).clip(0, self.town.shape[1] - 1)
        i = ((self.town_t.f - np.asarray(n)) / 5).astype(int).clip(0, self.town.shape[0] - 1)
        return self.town[i, j] > 0

    def island(self, e, n):
        """Fanø itself (the rest of the Danish box is Esbjerg)."""
        e, n = np.asarray(e), np.asarray(n)
        return ((e < 463250) & (n < 6146450)) | (n < 6141500) if self.dk else np.ones(np.shape(e), bool)

    def gd(self, layer):
        g = pyogrio.read_dataframe(self.c / 'geodanmark.gpkg', layer=layer, bbox=self.box)
        return g[g.geometry.notna()]


class Surface:
    """Height above ground from the LiDAR surface; reads 500 m blocks on demand."""

    def __init__(self, dsm, dtm):
        self.s, self.t = rasterio.open(dsm), rasterio.open(dtm)
        self.res = self.s.res[0]
        self.n = int(500 / self.res)
        self.cache = {}

    def block(self, i, j):
        k = (i, j)
        if k not in self.cache:
            if len(self.cache) > 60:
                self.cache.pop(next(iter(self.cache)))
            w = Window(j * self.n, i * self.n, self.n, self.n)
            a = self.s.read(1, window=w, boundless=True, fill_value=-9999)
            b = self.t.read(1, window=w, boundless=True, fill_value=-9999)
            v = a - b
            v[(a < -500) | (b < -500)] = 0
            self.cache[k] = v
        return self.cache[k]

    def above(self, e, n):
        e, n = np.atleast_1d(np.asarray(e, float)), np.atleast_1d(np.asarray(n, float))
        t = self.s.transform
        c, r = np.floor((e - t.c) / t.a).astype(int), np.floor((n - t.f) / t.e).astype(int)
        out = np.zeros(e.shape, np.float32)
        key = (r // self.n) * 100000 + c // self.n
        for k in np.unique(key):
            m = key == k
            b = self.block(int(k // 100000), int(k % 100000))
            out[m] = b[r[m] % self.n, c[m] % self.n]
        return out

    def disc(self, e, n, radius):
        """Highest value within a radius."""
        k = int(math.ceil(radius / self.res))
        o = np.arange(-k, k + 1) * self.res
        ox, oy = np.meshgrid(o, o)
        m = np.hypot(ox, oy) <= radius
        e, n = np.atleast_1d(np.asarray(e, float)), np.atleast_1d(np.asarray(n, float))
        return self.above((e[:, None] + ox[m]).ravel(), (n[:, None] + oy[m]).ravel()).reshape(len(e), -1).max(1)


# --------------------------------------------------------------------------------------------------------------------------- output

class Placer:
    def __init__(self, d: Data):
        self.d = d
        self.p = []          # kind, e, n, rot, scale, variant, label, y (nan = on the ground), mapped
        self.lines = []      # kind, coords (n × 2), heights (nan = ground), height, variant, mapped
        self.labels = {}

    def label(self, text):
        return self.labels.setdefault(text, len(self.labels)) if text else -1

    def add(self, kind, e, n, rot=0.0, scale=1.0, variant=0, label=None, y=math.nan, mapped=False):
        v = VARIANTS[kind].index(variant) if isinstance(variant, str) else int(variant)
        self.p.append((POINT_KINDS.index(kind), float(e), float(n), float(rot), float(scale), v, self.label(label), float(y), bool(mapped)))

    def line(self, kind, xy, height, variant=0, y=None, mapped=False):
        xy = np.asarray(xy, float)[:, :2]
        if len(xy) < 2 or np.hypot(*np.diff(xy, axis=0).T).sum() < 0.8:
            return
        v = VARIANTS[kind].index(variant) if isinstance(variant, str) else int(variant)
        self.lines.append((LINE_KINDS.index(kind), xy, None if y is None else np.asarray(y, float), float(height), v, bool(mapped)))

    def settle(self):
        """Clears buildings and carriageways, drops doubles → columns."""
        d = self.d
        k, e, n, rot, sc, va, la, y, mp = (np.array(v) for v in zip(*self.p))
        keep = np.ones(len(k), bool)
        e0, n0 = e.copy(), n.copy()
        need = np.array([[c if c is not None else -99 for c in CLEAR[name]] for name in POINT_KINDS])[k]
        for _ in range(4):
            gap, who = d.road_gap(e, n)
            bad = np.flatnonzero(gap < need[:, 1])
            for i in bad:
                q, p = d.road_geom[who[i]], shapely.Point(e[i], n[i])
                c = shapely.line_interpolate_point(q, shapely.line_locate_point(q, p))
                v = np.array([p.x - c.x, p.y - c.y])
                l = math.hypot(*v)
                v = v / l if l > 0.05 else np.array([-tangent(q, shapely.line_locate_point(q, p))[1], tangent(q, shapely.line_locate_point(q, p))[0]])
                r = d.roads.half.values[who[i]] + need[i, 1] + 0.05
                e[i], n[i] = c.x + v[0] * r, c.y + v[1] * r
            wall, w = d.wall_gap(e, n)
            for i in np.flatnonzero(wall < need[:, 0]):
                q, p = d.bgeom[w[i]], shapely.Point(e[i], n[i])
                b = shapely.boundary(q)
                c = shapely.line_interpolate_point(b, shapely.line_locate_point(b, p)) if b.geom_type == 'LineString' else shapely.ops.nearest_points(b, p)[0]
                v = np.array([p.x - c.x, p.y - c.y]) * (-1 if q.contains(p) else 1)
                l = math.hypot(*v)
                if l > 1e-3:
                    e[i], n[i] = c.x + v[0] / l * (need[i, 0] + 0.03), c.y + v[1] / l * (need[i, 0] + 0.03)
            if not len(bad):
                break
        gap, _ = d.road_gap(e, n)
        wall, _ = d.wall_gap(e, n)
        moved = np.hypot(e - e0, n - n0)
        wall_lamp = (k == POINT_KINDS.index('street_lamp')) & (va == VARIANTS['street_lamp'].index('wall'))
        keep &= wall_lamp | ((gap >= need[:, 1] - 0.12) & (wall >= need[:, 0] - 0.12) & (moved < np.where(mp, 6, 4)))
        e[wall_lamp], n[wall_lamp] = e0[wall_lamp], n0[wall_lamp]
        lost = Counter(POINT_KINDS[i] for i in k[~keep])
        # doubles: the earlier one stays
        order = np.flatnonzero(keep)
        flat = {POINT_KINDS.index('manhole')}
        solid = np.array([i for i in order if k[i] not in flat])
        for a, b in sorted(cKDTree(np.c_[e, n][solid]).query_pairs(0.45)):
            i, j = solid[a], solid[b]
            if keep[i] and keep[j]:
                keep[j if (mp[i], -i) >= (mp[j], -j) else i] = False
        log('dropped (no free place):', dict(lost))
        return [v[keep] for v in (k, e, n, rot, sc, va, la, y, mp)], keep

    def write(self, meta):
        d, F = self.d, self.d.F
        (k, e, n, rot, sc, va, la, y, mp), _ = self.settle()
        g = d.ground(e, n)
        ok = d.inside(e, n) | np.isin(k, [POINT_KINDS.index(i) for i in ('wind_turbine', 'buoy', 'power_tower')])
        y = np.where(np.isfinite(y), y, g)
        k, e, n, rot, sc, va, la, y, mp = (v[ok] for v in (k, e, n, rot, sc, va, la, y, mp))
        x, yy, z = F.from_utm(e, n, y)
        x2, _, z2 = F.from_utm(e, n + 100.0, y)
        rot = np.mod(rot + np.arctan2(x2 - x, -(z2 - z)), 2 * np.pi)       # grid north → true north
        beside = np.flatnonzero(np.isin(k, [POINT_KINDS.index(i) for i in BESIDE]) & ~((k == POINT_KINDS.index('street_lamp')) & (va == VARIANTS['street_lamp'].index('wall'))))
        x[beside], z[beside], moved, lost = off_lanes(d.a, x[beside], z[beside])
        m = beside[moved]
        em, nm = F.lonlat_to_utm(*F.to_lonlat(x[m], z[m]))
        yy[m] = F.from_utm(em, nm, d.ground(em, nm))[1]
        ok = np.ones(len(x), bool)
        ok[m] = d.wall_gap(em, nm)[0] >= np.array([CLEAR[POINT_KINDS[i]][0] or 0 for i in k[m]]) - 0.12
        ok[beside[lost]] = False
        log(f'{len(m)} things moved off the carriageways, {int((~ok).sum())} of them dropped')
        k, x, yy, z, rot, sc, va, la, mp = (v[ok] for v in (k, x, yy, z, rot, sc, va, la, mp))
        yy = on_roads(d.a, k, x, yy, z)
        o = np.lexsort((x, np.floor(x / 256), np.floor(z / 256), k))        # by kind, then 256 m cells
        q = lambda v, s=64: (np.round(v * s) / s).astype(np.float32)        # noqa: E731  short mantissas compress well
        sec = {'kind': k[o].astype(np.uint8), 'x': q(x[o]), 'y': q(yy[o], 128), 'z': q(z[o]), 'rot': q(rot[o], 128), 'scale': q(sc[o], 32),
               'variant': va[o].astype(np.uint8), 'label': la[o].astype(np.int16)}
        points = {}
        for i, name in enumerate(POINT_KINDS):
            m = np.flatnonzero(sec['kind'] == i)
            if len(m):
                points[name] = [int(m[0]), len(m)]
        # lines
        rows, first = [], 0
        cx, cy, cz = [], [], []
        lk = []
        for kind, xy, h, height, v, m in self.lines:
            hh = d.ground(xy[:, 0], xy[:, 1]) if h is None else h
            a, b, c = F.from_utm(xy[:, 0], xy[:, 1], hh)
            lk.append((kind, float(np.floor(c.mean() / 256)), float(np.floor(a.mean() / 256)), a, b, c, height, v, m))
        lk.sort(key=lambda r: r[:3])
        for kind, _, _, a, b, c, height, v, m in lk:
            rows.append((kind, first, len(a), height, v))
            cx.append(a), cy.append(b), cz.append(c)
            first += len(a)
        r = np.array(rows, float) if rows else np.zeros((0, 5))
        sec |= {'lKind': r[:, 0].astype(np.uint8), 'lFirst': r[:, 1].astype(np.uint32), 'lCount': r[:, 2].astype(np.uint16), 'lHeight': q(r[:, 3], 32),
                'lVariant': r[:, 4].astype(np.uint8), 'lx': q(np.concatenate(cx)), 'ly': q(np.concatenate(cy), 128), 'lz': q(np.concatenate(cz))}
        lines = {}
        for i, name in enumerate(LINE_KINDS):
            m = np.flatnonzero(sec['lKind'] == i)
            if len(m):
                lines[name] = [int(m[0]), len(m)]
        km = Counter()
        for kind, xy, *_ in self.lines:
            km[LINE_KINDS[kind]] += float(np.hypot(*np.diff(xy, axis=0).T).sum()) / 1000
        head = {'version': 1, 'count': int(len(o)), 'lines': len(rows), 'pointKinds': POINT_KINDS, 'lineKinds': LINE_KINDS, 'variants': VARIANTS,
                'scale': SCALE, 'powerArms': POWER_ARMS, 'points': points, 'lineRanges': lines, 'labels': list(self.labels)}
        size = write_bundle(d.a.out / 'props.bin.gz', head, sec)
        mapped = Counter(POINT_KINDS[i] for i in k[mp])
        stats = {'bytes': size, 'points': {n_: {'count': c, 'mapped': int(mapped[n_])} for n_, (_, c) in points.items()},
                 'lines': {n_: {'count': c, 'km': round(km[n_], 1), 'mapped': sum(1 for l in self.lines if LINE_KINDS[l[0]] == n_ and l[5])} for n_, (_, c) in lines.items()},
                 'lineVertices': int(first), 'labels': len(self.labels)}
        part = d.a.out / 'props.meta.json.part'
        part.write_text(json.dumps({'product': 'props', 'created': date.today().isoformat(), **meta, 'stats': stats}, indent=1, ensure_ascii=False) + '\n')
        part.replace(d.a.out / 'props.meta.json')
        log(f'props.bin.gz {size / 1e6:.2f} MB', json.dumps(stats['points']), json.dumps(stats['lines']))


# --------------------------------------------------------------------------------------------------------------------------- streets

def streets(d: Data, classes=STREET):
    """Whole streets: ways of one name and class joined → [(line, half width, class, name, tags)]."""
    r = d.roads
    out = []
    groups = defaultdict(list)
    for i in range(len(r)):
        if r.highway.values[i] in classes and r.bridge.values[i] != 'yes' and not isinstance(r.tunnel.values[i], str):
            nm = r.name.values[i] if isinstance(r.name.values[i], str) else f'#{r.osm_id.values[i]}'
            groups[(nm, r.highway.values[i])].append(i)
    for (nm, hw), idx in groups.items():
        m = shapely.line_merge(shapely.multilinestrings([d.road_geom[i] for i in idx])) if len(idx) > 1 else d.road_geom[idx[0]]
        half = float(np.median(r.half.values[idx]))
        tags = {}
        for i in idx:
            tags |= r.t.values[i]
        for q in shapely.get_parts(m):
            out.append((q, half, hw, '' if nm[0] == '#' else nm, tags))
    return out


def old_town(d, e, n):
    """Historic cores with lantern-type lamps: the old town of Lübbecke; Nordby and Sønderho."""
    cores = [(462200, 6144550, 620), (466230, 6133900, 480)] if d.dk else [(473900, 5794800, 330)]
    return any(math.hypot(e - x, n - y) < r for x, y, r in cores)


def lamps(d, P):
    osm = d.osm['points']
    mapped = []
    mount = {'bent_mast': 'arm', 'angled_mast': 'arm', 'straight_mast': 'post_top', 'wall': 'wall'}
    lit = osm[osm.highway == 'street_lamp']

    def look(e, n):
        """direction to the nearest road or path, its class, distance"""
        p = shapely.Point(e, n)
        i = d.nearest_road(p, 14)
        if i is None:
            i = d.nearest_road(p, 14, WIDTH.keys())
        if i is None:
            return draw(e, n) * 2 * math.pi, None, 99
        q = d.road_geom[i]
        c = shapely.line_interpolate_point(q, shapely.line_locate_point(q, p))
        return heading(c.x - e, c.y - n), d.roads.highway.values[i], c.distance(p)

    if d.dk:
        m = d.gd('Mast')
        xy = shapely.get_coordinates(m.geometry.values)
        hl = [(q.x, q.y, t) for q, t in zip(osm.geometry, osm.t) if t.get('man_made') == 'mast' and t.get('tower:type') == 'lighting']
        high = cKDTree([h[:2] for h in hl]) if hl else None
        for x, y, t in hl:
            h = float(str(t.get('height', '25')).split(' ')[0])
            P.add('street_lamp', x, y, look(x, y)[0], h, 'floodlight', mapped=True)
        if high is not None:
            xy = xy[high.query(xy)[0] > 4]
        # LiDAR shows about one pole in eight as a spike: a single high cell above low ground
        top, ring = d.surface.disc(xy[:, 0], xy[:, 1], 0.7), np.max([d.surface.above(xy[:, 0] + 1.8 * math.cos(a), xy[:, 1] + 1.8 * math.sin(a)) for a in np.arange(0, 6.28, 0.785)], 0)
        for (x, y), h, r in zip(xy, top, ring):
            rot, hw, dist = look(x, y)
            major = hw in MAJOR
            usual = 7.5 if major and not d.island(x, y) else 6.0 if major else 4.2
            if r < 0.8 and 2.8 < h < 12:
                usual = max(float(h), 3.4)
            old = old_town(d, x, y)
            v = 'lantern' if old and usual < 5.5 else 'arm' if usual >= 5.5 else 'post_top'
            P.add('street_lamp', x, y, rot, usual, v, mapped=True)
            mapped.append((x, y))
        have = cKDTree(mapped)
    else:
        have = None
    for q, t in zip(lit.geometry, lit.t):
        if have is not None and have.query((q.x, q.y))[0] < 3 or not d.inside(q.x, q.y):
            continue
        rot, hw, _ = look(q.x, q.y)
        v = mount.get(t.get('lamp_mount'), 'arm' if hw in MAJOR else 'post_top')
        if v == 'post_top' and old_town(d, q.x, q.y):
            v = 'lantern'
        P.add('street_lamp', q.x, q.y, rot, 8 if v == 'arm' and hw in MAJOR else 6 if v == 'arm' else 4.3, v, mapped=True)
        mapped.append((q.x, q.y))
    if d.dk:
        return       # GeoDanmark has every pole
    # rule: alternating sides, 30–35 m apart, along built-up streets and lit paths
    tree = cKDTree(mapped)
    rule = []
    for q, half, hw, nm, t in streets(d, STREET | {'footway', 'path', 'cycleway'}):
        path = hw in ('footway', 'path', 'cycleway')
        if t.get('lit') == 'no' or (path and t.get('lit') != 'yes') or q.length < 18:
            continue
        x0, y0 = q.coords[0][:2]
        step = {True: 28.0, False: 36.0 if hw in MAJOR else 32.0}[path] + 4 * draw(x0, y0, 'step') - 2
        n = max(1, round(q.length / step))
        side = 1 if draw(x0, y0, 'side') < 0.5 else -1
        for i in range(n):
            s = (i + 0.5) * q.length / n
            for shift in (0, 4, -4, 8, -8):
                c, u = shapely.line_interpolate_point(q, min(max(s + shift, 1), q.length - 1)), tangent(q, min(max(s + shift, 1), q.length - 1))
                w = np.array([u[1], -u[0]]) * side * (1 if i % 2 else -1)
                off = half + (0.5 if path else 0.7)
                e, m = c.x + w[0] * off, c.y + w[1] * off
                gap, wall = d.road_gap([e], [m])[0][0], d.wall_gap([e], [m], 40)[0][0]
                if gap < (0.0 if path else 0.35):
                    continue
                if not d.built_up(e, m) or (wall > 38 and not path):
                    break
                if tree.query((e, m))[0] < (24 if not path else 18) or (rule and min((e - a)**2 + (m - b)**2 for a, b in rule[-60:]) < 14**2):
                    break
                rot = heading(-w[0], -w[1])
                if hw in ('living_street', 'pedestrian', 'residential') and wall < 0.8 and old_town(d, e, m):
                    k = d.wall_gap([e], [m])[1][0]
                    b = shapely.boundary(d.bgeom[k])
                    f = shapely.ops.nearest_points(b, shapely.Point(e, m))[0]
                    P.add('street_lamp', f.x - w[0] * 0.05, f.y - w[1] * 0.05, rot, 4.0, 'wall')
                elif wall < 0.4:
                    continue
                else:
                    old = old_town(d, e, m)
                    P.add('street_lamp', e, m, rot, 8.0 if hw in MAJOR and not old else 4.2, 'lantern' if old else 'arm' if hw in MAJOR else 'post_top')
                rule.append((e, m))
                break
    # lamps of different streets may meet at a corner
    t = cKDTree(rule)
    close = {j for a, j in t.query_pairs(11)}
    base = len(P.p) - len(rule)
    P.p = P.p[:base] + [p for i, p in enumerate(P.p[base:]) if i not in close]


def beside(d, i, p, off, towards=None, right=True):
    """A place beside road i at the point p: right-hand side for traffic in direction `towards` (unit vector) → e, n, travel direction."""
    q = d.road_geom[i]
    s = shapely.line_locate_point(q, p)
    c, u = shapely.line_interpolate_point(q, s), tangent(q, s, 3)
    if towards is not None and u @ towards < 0:
        u = -u
    w = np.array([u[1], -u[0]]) * (1 if right else -1)
    r = d.roads.half.values[i] + off
    return c.x + w[0] * r, c.y + w[1] * r, u


def signs(d, P):
    pts = d.osm['points']
    jx = np.array(list(d.junctions)) if d.junctions else np.zeros((0, 2))
    jtree = cKDTree(jx)
    r = d.roads
    taken = []           # junctions with a mapped rule of way

    def to_junction(p, i, reach=45):
        """unit vector from p along road i to the closest junction"""
        dist, k = jtree.query((p.x, p.y), k=min(8, len(jx)), distance_upper_bound=reach)
        for dd, j in zip(np.atleast_1d(dist), np.atleast_1d(k)):
            if np.isfinite(dd) and dd > 1.0 and d.road_geom[i].distance(shapely.Point(jx[j])) < 0.5:
                return unit(jx[j] - np.array([p.x, p.y])), jx[j]
        return None, None

    for q, t in zip(pts.geometry, pts.t):
        hw = t.get('highway')
        i = d.nearest_road(q, 6)
        if hw in ('give_way', 'stop') and i is not None:
            v, j = to_junction(q, i)
            u = tangent(d.road_geom[i], shapely.line_locate_point(d.road_geom[i], q), 3)
            if v is None:
                v = -u if t.get('direction') == 'backward' else u
            e, n, u = beside(d, i, q, 0.8, v)
            P.add('traffic_sign', e, n, heading(-u[0], -u[1]), 1, hw, mapped=True)
            if j is not None:
                taken.append(j)
        elif (hw == 'traffic_signals' or (hw == 'crossing' and t.get('crossing') == 'traffic_signals')) and i is not None:
            walk = hw == 'crossing' or t.get('crossing') == 'traffic_signals'
            key = (round(q.x, 2), round(q.y, 2))
            if key in d.junctions and not walk:          # mapped on the junction itself: one per arm
                for k, a, m in d.junctions[key]:
                    xy = shapely.get_coordinates(d.road_geom[k])
                    for b in ((a - 1) if a > 0 else None, (a + 1) if a < m - 1 else None):
                        if b is None or r.highway.values[k] == 'service':
                            continue
                        out = unit(xy[b] - xy[a])
                        w = np.array([-out[1], out[0]])       # right side when driving in
                        rr = r.half.values[k] + 0.7
                        P.add('traffic_light', q.x + out[0] * 8 + w[0] * rr, q.y + out[1] * 8 + w[1] * rr, heading(*out), 1, 'vehicle', mapped=True)
                taken.append(np.array(key))
                continue
            v, j = to_junction(q, i)
            u = tangent(d.road_geom[i], shapely.line_locate_point(d.road_geom[i], q), 3)
            dirs = [v] if v is not None and not walk else [u, -u]
            if hw == 'traffic_signals' or walk:
                for v in dirs:
                    e, n, w = beside(d, i, shapely.Point(q.x - v[0] * 2.4 * walk, q.y - v[1] * 2.4 * walk), 0.6, v)
                    P.add('traffic_light', e, n, heading(-w[0], -w[1]), 1, 'vehicle', mapped=True)
            if walk:
                for s in (True, False):
                    e, n, w = beside(d, i, q, 0.9, u, s)
                    c = np.array([q.x - e, q.y - n])
                    P.add('traffic_light', e + u[0] * 1.6, n + u[1] * 1.6, heading(*c), 1, 'pedestrian', mapped=True)
            if j is not None:
                taken.append(j)
        elif hw == 'crossing' and i is not None and (t.get('crossing') == 'zebra' or t.get('crossing_ref') == 'zebra' or t.get('crossing:markings') in ('zebra', 'yes') and d.dk) \
                and r.highway.values[i] in STREET:
            u = tangent(d.road_geom[i], shapely.line_locate_point(d.road_geom[i], q), 3)
            for v in (u, -u):
                e, n, w = beside(d, i, shapely.Point(q.x - v[0] * 2.6, q.y - v[1] * 2.6), 0.7, v)
                P.add('traffic_sign', e, n, heading(-w[0], -w[1]), 1, 'crossing', mapped=True)
        elif 'city_limit' in t.get('traffic_sign', '') or (t.get('traffic_sign', '').startswith('DE:310')):
            i = d.nearest_road(q, 14)
            if i is None:
                continue
            u = tangent(d.road_geom[i], shapely.line_locate_point(d.road_geom[i], q), 3)
            share = [d.built_up(q.x + s * u[0] * np.arange(40, 260, 20), q.y + s * u[1] * np.arange(40, 260, 20)).mean() for s in (1, -1)]
            v = u if share[0] >= share[1] else -u
            e, n, w = beside(d, i, q, 1.4, v)
            P.add('traffic_sign', e, n, heading(-w[0], -w[1]), 1, 'town', t.get('name'), mapped=True)
        elif t.get('railway') == 'level_crossing' and i is not None:
            u = tangent(d.road_geom[i], shapely.line_locate_point(d.road_geom[i], q), 4)
            bar = t.get('crossing:barrier')
            if r.highway.values[i] in ('path', 'footway'):
                continue
            for v in (u, -u):
                e, n, w = beside(d, i, shapely.Point(q.x - v[0] * 4.6, q.y - v[1] * 4.6), 0.9, v)
                face = heading(-w[0], -w[1])
                P.add('traffic_sign', e, n, face, 1, 'level_crossing', mapped=True)
                if bar in ('half', 'full', 'double_half'):
                    P.add('traffic_light', e + w[1] * 0.55, n - w[0] * 0.55, face, 1, 'level_crossing', mapped=True)
                    P.add('gate', e - w[1] * 0.5, n + w[0] * 0.5, face, r.half.values[i] * (1 if bar == 'half' else 2) + 0.6, 'level_crossing', mapped=True)
        elif t.get('tourism') == 'information' and t.get('information') == 'guidepost':
            P.add('traffic_sign', q.x, q.y, draw(q.x, q.y) * 6.28, 1, 'guidepost', t.get('name'), mapped=True)
    # rule: right of way at junctions of a main road, 30 km/h zones, street names, changes of the speed limit
    tk = cKDTree(np.array(taken)) if taken else None
    pri = {'trunk': 5, 'primary': 5, 'secondary': 4, 'tertiary': 3, 'unclassified': 2, 'residential': 2, 'living_street': 1, 'pedestrian': 0, 'service': 0, 'track': 0}
    named_done = []
    for (x, y), on in d.junctions.items():
        arms = []
        for i, a, m in on:
            xy = shapely.get_coordinates(d.road_geom[i])
            for b in ((a - 1) if a > 0 else None, (a + 1) if a < m - 1 else None):
                if b is not None:
                    q = d.road_geom[i]
                    s0 = shapely.line_locate_point(q, shapely.Point(x, y))
                    s = s0 + (12 if b > a else -12)
                    f = shapely.line_interpolate_point(q, min(max(s, 0), q.length))
                    arms.append((i, unit(np.array([f.x - x, f.y - y])), r.highway.values[i], abs(min(max(s, 0), q.length) - s0)))
        cls = [pri.get(a[2].replace('_link', ''), 0) for a in arms]
        top = max(cls)
        half_top = max(r.half.values[a[0]] for a, c in zip(arms, cls) if c == top)
        settled = tk is not None and tk.query((x, y))[0] < 22
        inside = bool(d.built_up(x, y))
        for (i, out, hw, reach), c in zip(arms, cls):
            zone = r.t.values[i].get('maxspeed') == '30' or 'zone30' in (r.t.values[i].get('source:maxspeed', '') + r.t.values[i].get('maxspeed:type', '') + r.t.values[i].get('zone:maxspeed', '').replace(':', ''))
            right_in = np.array([-out[1], out[0]])      # right-hand side when driving to the junction
            h = r.half.values[i]
            if top >= 3 and 1 <= c <= 2 and not settled and reach > 7 and r.oneway.values[i] != 'yes':
                s = half_top + 3.5
                e, n = x + out[0] * s + right_in[0] * (h + 0.7), y + out[1] * s + right_in[1] * (h + 0.7)
                P.add('traffic_sign', e, n, heading(*out), 1, 'give_way')
            if top >= 3 and c <= 2 and hw == 'residential' and zone and reach > 10 and not d.dk:
                s = half_top + 6.5
                e, n = x + out[0] * s - right_in[0] * (h + 0.7), y + out[1] * s - right_in[1] * (h + 0.7)
                P.add('traffic_sign', e, n, heading(-out[0], -out[1]), 1, 'zone_30')
            if top >= 4 and c == top and not inside and reach > 11 and min(cls) >= 1 and draw(x, y, i) < 0.35:
                e, n = x + out[0] * 24 + right_in[0] * (h + 1.4), y + out[1] * 24 + right_in[1] * (h + 1.4)
                P.add('traffic_sign', e, n, heading(*out), 1, 'priority_road')
        # street name post in the widest corner between two named streets
        nm = [(math.atan2(a[1][0], a[1][1]), a, r.name.values[a[0]]) for a in arms if isinstance(r.name.values[a[0]], str) and a[2] in STREET]
        if inside and len({n for *_, n in nm}) >= 2:
            nm.sort(key=lambda v: v[0])
            best = None
            for k in range(len(nm)):
                a, b = nm[k], nm[(k + 1) % len(nm)]
                g = (b[0] - a[0]) % (2 * math.pi)
                if a[2] != b[2] and 0.6 < g < 2.6 and (best is None or abs(g - 1.57) < best[0]):
                    best = (abs(g - 1.57), a, b, g)
            if best and not any((x - u)**2 + (y - v)**2 < 20**2 and key == {best[1][2], best[2][2]} for u, v, key in named_done[-40:]):
                _, a, b, g = best
                mid = a[0] + g / 2
                w = np.array([math.sin(mid), math.cos(mid)])
                h = max(r.half.values[a[1][0]], r.half.values[b[1][0]]) + 1.0
                s = h / max(math.sin(g / 2), 0.35)
                P.add('traffic_sign', x + w[0] * s, y + w[1] * s, a[0], 1, 'street_name', f'{a[2]}\n{b[2]}')
                named_done.append((x, y, {a[2], b[2]}))
    # speed limits outside the built-up parts, where two ways of one road meet
    for (x, y), on in d.nodes.items():
        if len(on) != 2 or not d.inside(x, y):
            continue
        (i, a, m), (j, b, k) = on
        if a not in (0, m - 1) or b not in (0, k - 1) or r.highway.values[i] not in STREET or r.highway.values[j] not in STREET:
            continue
        v = [r.t.values[w].get('maxspeed', '') for w in (i, j)]
        if v[0] == v[1] or not all(s.isdigit() for s in v):
            continue
        for w, old, end, s in ((i, j, a, v[0]), (j, i, b, v[1])):
            q = d.road_geom[w]
            f = shapely.line_interpolate_point(q, min(8, q.length) if end == 0 else max(q.length - 8, 0))
            u = unit(np.array([f.x - x, f.y - y]))             # driving into way w
            other = r.t.values[old]
            town = d.dk and int(s) == 50 and int(v[0] if s == v[1] else v[1]) >= 60 and 'urban' in r.t.values[w].get('maxspeed:type', '') + r.t.values[w].get('source:maxspeed', '')
            e, n = x + u[0] * 3 + u[1] * (r.half.values[w] + 1.2), y + u[1] * 3 - u[0] * (r.half.values[w] + 1.2)
            if town:
                P.add('traffic_sign', e, n, heading(-u[0], -u[1]), 1, 'town', place_name(d, x, y))
            elif not (int(s) == 30 and 'zone' in str(r.t.values[w])) and int(s) != 50 and other:
                P.add('traffic_sign', e, n, heading(-u[0], -u[1]), 1, 'speed_limit', s)


def place_name(d, x, y):
    g = d.osm['points']
    g = g[g.place.isin(['town', 'village', 'hamlet', 'suburb']) & g.name.notna()]
    return g.name.values[int(np.argmin(shapely.distance(g.geometry.values, shapely.Point(x, y))))] if len(g) else None


def bus_stops(d, P):
    pts, areas = d.osm['points'], d.osm['areas']
    r = d.roads
    huts = [(q.x, q.y, t) for q, t in zip(pts.geometry, pts.t) if t.get('amenity') == 'shelter' and t.get('shelter_type') == 'public_transport']
    huts += [(q.centroid.x, q.centroid.y, t) for q, t in zip(areas.geometry, areas.t) if t.get('amenity') == 'shelter' and t.get('shelter_type') == 'public_transport']
    placed = []

    def shelter(e, n, t, mapped, i=None):
        p = shapely.Point(e, n)
        i = d.nearest_road(p, 20) if i is None else i
        if i is None or any((e - a)**2 + (n - b)**2 < 36 for a, b in placed):
            return
        q = d.road_geom[i]
        c = shapely.line_interpolate_point(q, shapely.line_locate_point(q, p))
        hut = t.get('material') in ('wood', 'brick') or (not d.built_up(e, n) and draw(e, n) < 0.5)
        P.add('bus_shelter', e, n, heading(c.x - e, c.y - n), 1, 'hut' if hut else 'glass', t.get('name'), mapped=mapped)
        placed.append((e, n))

    for e, n, t in huts:
        shelter(e, n, t, True)
    hut_tree = cKDTree([h[:2] for h in huts]) if huts else None
    seen = []
    for q, t in zip(pts.geometry, pts.t):
        if t.get('highway') != 'bus_stop' or not d.inside(q.x, q.y) or any((q.x - a)**2 + (q.y - b)**2 < 9 for a, b in seen):
            continue
        i = d.nearest_road(q, 16, CARRIAGE - {'track'})
        if i is None:
            continue
        seen.append((q.x, q.y))
        g = d.road_geom[i]
        s = shapely.line_locate_point(g, q)
        c, u = shapely.line_interpolate_point(g, s), tangent(g, s, 3)
        v = np.array([q.x - c.x, q.y - c.y])
        dist = math.hypot(*v)
        right = np.array([u[1], -u[0]])
        w = v / dist if dist > 0.6 else right
        if w @ right < 0:
            u = -u                                                # u: direction of travel on this side of the road
        off = max(dist, r.half.values[i] + 0.8)
        e, n = c.x + w[0] * off, c.y + w[1] * off
        P.add('traffic_sign', e, n, heading(-u[0], -u[1]), 1, 'bus_stop', t.get('name'), mapped=True)
        roof = t.get('shelter') == 'yes'
        if roof and (hut_tree is None or hut_tree.query((e, n))[0] > 18):
            off = max(off, r.half.values[i] + 2.3) + 0.4
            for along in (4.0, -4.0, 7.0, -7.0):
                a, b = c.x + w[0] * off - u[0] * along, c.y + w[1] * off - u[1] * along
                if d.wall_gap([a], [b])[0][0] > 1.2 and d.road_gap([a], [b])[0][0] > 1.0:
                    shelter(a, b, t, True, i)
                    break
        if t.get('bin') == 'yes' or roof:
            P.add('bin', e - u[0] * 1.2 + w[0] * 0.3, n - u[1] * 1.2 + w[1] * 0.3, heading(-w[0], -w[1]), 1, 0, mapped=t.get('bin') == 'yes')
        if t.get('bench') == 'yes' and not roof:
            P.add('bench', e - u[0] * 3 + w[0] * 0.8, n - u[1] * 3 + w[1] * 0.8, heading(-w[0], -w[1]), 1, 0, mapped=True)


def manholes(d, P):
    if d.dk:
        for layer, v in (('Broenddaeksel', 'cover'), ('Nedloebsrist', 'gully')):
            xy = shapely.get_coordinates(d.gd(layer).geometry.values)
            near = d.island(xy[:, 0], xy[:, 1]) | (np.hypot(xy[:, 0] - 464420, xy[:, 1] - 6146380) < 900) | (np.hypot(xy[:, 0] - 462850, xy[:, 1] - 6149100) < 500)
            for x, y in xy[near]:
                P.add('manhole', x, y, draw(x, y) * 6.28, 1, v, mapped=True)
        return
    for q, t in zip(d.osm['points'].geometry, d.osm['points'].t):
        if t.get('man_made') == 'manhole':
            P.add('manhole', q.x, q.y, 0, 1, 'cover', mapped=True)
    for q, half, hw, nm, t in streets(d, STREET - {'pedestrian'}):
        if q.length < 25 or t.get('surface') in ('gravel', 'compacted', 'fine_gravel', 'unpaved', 'ground'):
            continue
        for v, step, off in (('cover', 46.0, half * 0.42), ('gully', 34.0, half - 0.28)):
            n = int(q.length / step)
            side = 1 if draw(*q.coords[0][:2], v) < 0.5 else -1
            for i in range(n):
                s = (i + 0.35 + 0.3 * draw(q.length, i, v)) * step
                c = shapely.line_interpolate_point(q, s)
                if not d.built_up(c.x, c.y):
                    continue
                u = tangent(q, s)
                w = np.array([u[1], -u[0]]) * side * (1 if v == 'cover' or i % 2 else -1)
                P.add('manhole', c.x + w[0] * off, c.y + w[1] * off, heading(*u), 1, v)


# ----------------------------------------------------------------------------------------------------------- things mapped as points

def face_path(d, e, n, reach=12):
    """Direction to the nearest road or path (somebody on a bench looks at it), else a random one."""
    p = shapely.Point(e, n)
    i = d.nearest_road(p, reach, WIDTH.keys())
    if i is None:
        return draw(e, n) * 2 * math.pi
    q = d.road_geom[i]
    c = shapely.line_interpolate_point(q, shapely.line_locate_point(q, p))
    if c.distance(p) < 0.4:
        u = tangent(q, shapely.line_locate_point(q, p))
        return heading(u[1], -u[0])
    return heading(c.x - e, c.y - n)


def compass(t, *keys):
    names = {k: i * math.pi / 8 for i, k in enumerate('N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split())}
    for k in keys:
        v = str(t.get(k, '')).split(';')[0].strip()
        if v in names:
            return names[v]
        try:
            return math.radians(float(v))
        except ValueError:
            continue
    return None


def number(t, key, default):
    try:
        return float(str(t.get(key, '')).replace(',', '.').split(' ')[0].split(';')[0].rstrip('m'))
    except ValueError:
        return default


def street_furniture(d, P):
    pts = d.osm['points']
    every = [(q.x, q.y, t) for q, t in zip(pts.geometry, pts.t)]
    for layer in ('areas', 'lines'):       # benches, racks, memorials drawn as outlines
        g = d.osm[layer]
        for q, t in zip(g.geometry, g.t):
            if t.get('amenity') in ('bench', 'bicycle_parking', 'fountain') or (t.get('historic') == 'memorial' and layer == 'areas') or (t.get('tourism') == 'artwork' and layer == 'areas'):
                if q.length < 80 and 'building' not in t:
                    c = q.centroid
                    every.append((c.x, c.y, {**t, '_len': q.length / (2 if layer == 'areas' else 1)}))
    for e, n, t in every:
        if not d.inside(e, n):
            continue
        am, mm = t.get('amenity'), t.get('man_made')
        rot = compass(t, 'direction')
        if am == 'bench':
            P.add('bench', e, n, face_path(d, e, n) if rot is None else rot, 1, 'no_backrest' if t.get('backrest') == 'no' else 'backrest', mapped=True)
            if t.get('bin') == 'yes':
                P.add('bin', e + 1.6, n, 0, mapped=True)
        elif am in ('waste_basket', 'waste_disposal'):
            P.add('bin', e, n, face_path(d, e, n), 1, 'litter_bin' if am == 'waste_basket' else 'recycling_container', mapped=True)
        elif am == 'recycling' and t.get('recycling_type') != 'centre':
            rot = face_path(d, e, n)
            for k in (-1, 0, 1):
                P.add('bin', e + k * 1.9 * math.cos(rot), n - k * 1.9 * math.sin(rot), rot, 1, 'recycling_container', mapped=True)
        elif am == 'post_box' and not d.dk:                  # Denmark has taken its post boxes down
            P.add('post_box', e, n, face_path(d, e, n), mapped=True)
        elif am == 'bicycle_parking' and t.get('bicycle_parking') not in ('building', 'shed', 'lockers'):
            size = min(max(number(t, 'capacity', 8) * 0.5, 1.5), 18) if '_len' not in t else min(max(t['_len'] * 0.7, 2), 25)
            P.add('bicycle_stand', e, n, face_path(d, e, n), size, 0, mapped=True)
        elif am == 'fountain' and t.get('disused') != 'yes':
            beer = t.get('name') == 'Bierbrunnen'
            if not beer:                                     # the beer fountain: see places()
                P.add('fountain', e, n, 0, 3.0, 'basin', t.get('name'), mapped=True)
        elif t.get('leisure') == 'picnic_table' or t.get('tourism') == 'picnic_table':
            P.add('picnic_table', e, n, face_path(d, e, n), mapped=True)
        elif t.get('tourism') == 'picnic_site':
            for k in range(2):
                P.add('picnic_table', e + (k * 2 - 1) * 2.4, n + 1.1 * (k * 2 - 1), draw(e, n, k) * 6.28, mapped=k == 0)
        elif t.get('tourism') == 'information' and t.get('information') in ('board', 'map', 'tactile_model', 'terminal'):
            v = {'board': 'board', 'map': 'map', 'tactile_model': 'tactile_model', 'terminal': 'board'}[t['information']]
            P.add('info_board', e, n, face_path(d, e, n) if rot is None else rot, 1, v, t.get('name') or t.get('board:title'), mapped=True)
        elif t.get('barrier') in ('bollard', 'block', 'chain', 'log'):
            P.add('bollard', e, n, face_path(d, e, n), 1, 'block' if t['barrier'] in ('block', 'log') else 'street', mapped=True)
        elif t.get('barrier') in ('gate', 'lift_gate', 'swing_gate', 'sliding_gate', 'cycle_barrier', 'motorcycle_barrier'):
            i = d.nearest_road(shapely.Point(e, n), 3, WIDTH.keys())
            if i is None:
                continue
            u = tangent(d.road_geom[i], shapely.line_locate_point(d.road_geom[i], shapely.Point(e, n)))
            v = {'lift_gate': 'lift_gate', 'cycle_barrier': 'cycle_barrier', 'motorcycle_barrier': 'cycle_barrier'}.get(t['barrier'], 'field_gate')
            P.add('gate', e, n, heading(*u), min(max(2 * d.roads.half.values[i] + 0.4, 1.2), 7), v, mapped=True)
        elif mm == 'flagpole':
            if d.dk and any(math.hypot(x - e, y - n) < 4 for x, y in d.poles):
                continue                                     # listed in POLES
            kind = t.get('flag:type', '')
            v = 'advertising' if kind.startswith(('advert', 'commer')) else 'national_flag' if kind in ('national', 'municipal', 'religious') else 'signal' if 'Badeflag' in t.get('name', '') \
                else ('pennant' if draw(e, n) < 0.8 else 'national_flag') if d.dk else 'bare'
            P.add('flagpole', e, n, draw(e, n, 'r') * 6.28, number(t, 'height', 7 if v == 'advertising' else 8 + 2 * draw(e, n, 'h')), v, mapped=True)
        elif t.get('tourism') == 'artwork' and t.get('artwork_type') not in ('mural', 'graffiti', 'star', 'land_art', 'installation'):
            if d.dk and math.hypot(e - 462790, n - 6149232) < 60:
                continue                                     # Mennesket ved Havet has its own model
            P.add('statue', e, n, face_path(d, e, n, 25), min(number(t, 'height', 2.2), 9), 'sculpture', t.get('name'), mapped=True)
        elif t.get('historic') in ('memorial', 'monument', 'pillory', 'wayside_cross', 'boundary_stone', 'hiking_stone', 'cannon', 'anchor', 'stone', 'tomb'):
            kind = t.get('memorial', '')
            if kind in ('plaque', 'stolperstein', 'blue_plaque', 'bench') or t.get('memorial:type') == 'stolperstein':
                continue
            v, h = {'pillory': ('pillory', 2.6), 'wayside_cross': ('cross', 2.4), 'boundary_stone': ('stone', 0.8), 'hiking_stone': ('stone', 1.1), 'cannon': ('cannon', 1.2),
                    'anchor': ('anchor', 2.2), 'tomb': ('stone', 1.0), 'stone': ('stone', 1.4)}.get(t['historic'], ('stone', 1.6))
            if 'war' in kind or 'ehrenmal' in t.get('name', '').lower() or kind == 'obelisk':
                v, h = 'war_memorial', 3.4
            P.add('statue', e, n, face_path(d, e, n, 25), number(t, 'height', h), v, t.get('name'), mapped=True)
        elif t.get('natural') == 'stone' or t.get('historic') == 'yes' and 'stein' in t.get('name', ''):
            P.add('boulder', e, n, draw(e, n) * 6.28, 1.4, mapped=True)
        elif mm in ('street_cabinet', 'MDF') and 'building' not in t:
            P.add('street_cabinet', e, n, face_path(d, e, n), 1, 'cabinet', mapped=True)
        elif am == 'charging_station' or mm == 'charge_point':
            P.add('street_cabinet', e, n, face_path(d, e, n), 1, 'charging_post', mapped=True)
        elif am == 'hunting_stand':
            P.add('hunting_stand', e, n, draw(e, n) * 6.28, mapped=True)
        elif t.get('power') == 'pole' and not d.dk:
            P.add('power_pole', e, n, 0, 9, mapped=True)
        elif mm in ('mast', 'tower', 'crane', 'antenna') and t.get('tower:type') != 'lighting' and 'building' not in t:
            measured = float(d.surface.disc([e], [n], 5)[0])
            h = number(t, 'height', 0) or (measured if measured > 6 else 30)
            v = 'crane' if mm == 'crane' else 'observation_tower' if t.get('tower:type') == 'observation' else 'lattice' if t.get('tower:construction') == 'lattice' or h > 45 else 'tube'
            if v == 'observation_tower' and not d.dk and math.hypot(e - 473747, n - 5792580) < 30:
                continue                                     # Wartturm: a building with its own landmark
            P.add('mast', e, n, draw(e, n) * 6.28, min(h, 120), v, mapped=True)
        elif t.get('highway') == 'emergency_access_point' and d.dk and d.ground(e, n) < 9:
            P.add('beach_marker', e, n, face_path(d, e, n, 40), 2.6, 'rescue_number', t.get('ref'), mapped=True)
    if d.dk:
        near = cKDTree([(p[1], p[2]) for p in P.p if POINT_KINDS[p[0]] == 'statue'] or [(0, 0)])
        for q in d.gd('StatueSten').geometry:
            if near.query((q.x, q.y))[0] > 8 and math.hypot(q.x - 462790, q.y - 6149232) > 60 and d.inside(q.x, q.y):
                P.add('statue', q.x, q.y, face_path(d, q.x, q.y, 25), 1.6, 'stone', mapped=True)
        poles = cKDTree([(p[1], p[2]) for p in P.p if POINT_KINDS[p[0]] == 'mast'] or [(0, 0)])
        for layer, v in (('Telemast', 'lattice'), ('Skorsten', 'chimney')):
            for q in d.gd(layer).geometry:
                h = q.z - float(d.ground(q.x, q.y))
                if 8 < h < 200 and poles.query((q.x, q.y))[0] > 12 and d.inside(q.x, q.y):    # the 253 m stack is being taken down
                    P.add('mast', q.x, q.y, 0, h, v if h > 30 or v == 'chimney' else 'tube', mapped=True)


def cabinets(d, P):
    """Rule: one grey distribution cabinet about every 260 m of street, at the back of the pavement."""
    for q, half, hw, nm, t in streets(d, {'residential', 'tertiary', 'secondary', 'living_street'}):
        for i in range(int(q.length / 260 + draw(*q.coords[0][:2], 'cab'))):
            s = (i + 0.2 + 0.6 * draw(q.length, i, 'cab')) * min(260, q.length)
            if s > q.length:
                continue
            c, u = shapely.line_interpolate_point(q, s), tangent(q, s)
            w = np.array([u[1], -u[0]]) * (1 if draw(c.x, c.y) < 0.5 else -1)
            e, n = c.x + w[0] * (half + 1.7), c.y + w[1] * (half + 1.7)
            if d.built_up(e, n) and d.island(e, n):
                P.add('street_cabinet', e, n, heading(-w[0], -w[1]), 1, 'cabinet')


def hunting_stands(d, P):
    """Rule: raised hides at the edges between forest and field, ≥ 650 m apart (Lübbecke)."""
    if d.dk:
        return
    u = d.landuse
    wood = u[u.nutzart.isin(['Wald', 'Gehölz']) & (u.area > 25000)].geometry.values
    field = shapely.STRtree(u[(u.nutzart == 'Landwirtschaft') & (u.area > 8000)].geometry.values)
    have = [(p[1], p[2]) for p in P.p if POINT_KINDS[p[0]] == 'hunting_stand']
    for g in wood:
        b = shapely.boundary(g)
        for s in np.arange(60, b.length, 170):
            c = shapely.line_interpolate_point(b, s)
            if not len(field.query(c, predicate='dwithin', distance=1)) or any((c.x - a)**2 + (c.y - y)**2 < 650**2 for a, y in have) or not d.inside(c.x, c.y):
                continue
            k = field.query(c, predicate='dwithin', distance=1)[0]
            m = field.geometries[k].representative_point()
            v = unit(np.array([m.x - c.x, m.y - c.y]))
            e, n = c.x + v[0] * 1.5, c.y + v[1] * 1.5
            if d.road_gap([e], [n])[0][0] > 6 and d.wall_gap([e], [n], 100)[0][0] > 99:
                P.add('hunting_stand', e, n, heading(*v))
                have.append((e, n))


def playgrounds(d, P):
    names = {'swing': 'swing', 'slide': 'slide', 'climbingframe': 'climbing_frame', 'climbing_frame': 'climbing_frame', 'sandpit': 'sandpit', 'springy': 'spring_rider', 'ride_on': 'spring_rider',
             'seesaw': 'seesaw', 'structure': 'tower', 'zipwire': 'zipwire', 'basketswing': 'nest_swing', 'hammock': 'nest_swing', 'playhouse': 'tower', 'balancebeam': 'climbing_frame',
             'aerialrotator': 'climbing_frame', 'basketrotator': 'nest_swing', 'horizontal_bar': 'climbing_frame', 'yes': 'tower'}
    pts, areas = d.osm['points'], d.osm['areas']
    single = []
    for q, t in zip(pts.geometry, pts.t):
        if 'playground' in t:
            v = 'ship' if t.get('playground:theme') == 'ship' else names.get(t['playground'], 'climbing_frame')
            P.add('playground', q.x, q.y, draw(q.x, q.y) * 6.28, 1, v, mapped=True)
            single.append((q.x, q.y))
    tree = cKDTree(single or [(0, 0)])
    grounds = [q for q, t in zip(areas.geometry, areas.t) if t.get('leisure') == 'playground']
    for q, t in zip(pts.geometry, pts.t):
        if t.get('leisure') == 'playground' and not any(g.contains(q) for g in grounds):
            grounds.append(q.buffer(11))
    for g in grounds:
        c = g.centroid
        if tree.query((c.x, c.y))[0] < 40 and len(tree.query_ball_point((c.x, c.y), 45)) >= 3 or not d.inside(c.x, c.y):
            continue
        inner = shapely.buffer(g, -2.5)
        if inner.is_empty:
            inner = g
        want = ['tower', 'swing', 'sandpit', 'spring_rider', 'nest_swing', 'climbing_frame', 'seesaw', 'slide'][:3 + min(5, int(g.area / 260))]
        x0, y0, x1, y1 = inner.bounds
        got = []
        for k, v in enumerate(want):
            for a, b in draw(c.x, c.y, k, n=60).reshape(30, 2):
                p = shapely.Point(x0 + a * (x1 - x0), y0 + b * (y1 - y0))
                if inner.contains(p) and all(p.distance(o) > (6.5 if g.area > 250 else 4) for o in got) and d.wall_gap([p.x], [p.y])[0][0] > 2.5 and d.surface.disc([p.x], [p.y], 1.5)[0] < 6:
                    P.add('playground', p.x, p.y, draw(p.x, p.y) * 6.28, 1, v)
                    got.append(p)
                    break
        for k in range(2 if g.area > 200 else 1):                     # benches at the rim look inside
            b = shapely.boundary(shapely.convex_hull(inner))
            p = shapely.line_interpolate_point(b, draw(c.x, c.y, 'bench', k), normalized=True)
            P.add('bench', p.x, p.y, heading(c.x - p.x, c.y - p.y))


# ----------------------------------------------------------------------------------------------------------------- energy, sea, boats

def power(d, P):
    """Overhead lines. A line's vertices are its towers; ly = height of the lowest cross-arm (absolute), measured from the LiDAR surface."""
    g = d.osm['lines']
    pts = d.osm['points']
    towers = {(round(q.x, 1), round(q.y, 1)): t for q, t in zip(pts.geometry, pts.t) if t.get('power') in ('tower', 'pole', 'portal')}
    done = {}
    x0, y0, x1, y1 = d.dem.t.c + 5, d.dem.t.f - d.dem.shape[0] + 5, d.dem.t.c + d.dem.shape[1] - 5, d.dem.t.f - 5
    for q, t in zip(g.geometry, g.t):
        if t.get('power') not in ('line', 'minor_line') or t.get('line') in ('bay', 'busbar'):
            continue
        volt = max(int(v) for v in t.get('voltage', '20000').split(';') if v.isdigit())
        cables = int(t.get('cables', '3')) if t.get('cables', '3').isdigit() else 3
        v = 'minor' if t['power'] == 'minor_line' or volt < 40000 else '380kV' if volt >= 220000 else '60kV' if volt < 100000 else '110kV_donau' if cables >= 6 else '110kV_one_level'
        usual = {'minor': 10, '60kV': 24, '110kV_one_level': 24, '110kV_donau': 32, '380kV': 52}[v]
        top_arm = {'minor': 0.4, '60kV': 7.5, '110kV_one_level': 3.0, '110kV_donau': 9.5, '380kV': 17}[v]      # tip above the lowest arm
        for part in shapely.get_parts(q):
            xy = shapely.get_coordinates(part)
            m = (xy[:, 0] > x0) & (xy[:, 0] < x1) & (xy[:, 1] > y0) & (xy[:, 1] < y1)
            run = np.flatnonzero(m)
            for idx in np.split(run, np.flatnonzero(np.diff(run) > 1) + 1):
                if len(idx) < 1:
                    continue
                pq = xy[idx]
                grd = d.ground(pq[:, 0], pq[:, 1])
                top = d.surface.disc(pq[:, 0], pq[:, 1], 4.0)
                h = np.where((top > 0.55 * usual) & (top < 1.9 * usual), top, np.nan)
                h = np.where(np.isfinite(h), h, np.nanmedian(h) if np.isfinite(h).any() else usual)
                y = grd + np.maximum(h - top_arm, 5)
                dirs = np.gradient(pq, axis=0) if len(pq) > 1 else np.array([[0.0, 1.0]])
                for k, (x, yy) in enumerate(pq):
                    key = (round(x, 1), round(yy, 1))
                    tt = towers.get(key, {})
                    if key in done:
                        y[k] = done[key]
                        continue
                    if tt.get('power') == 'portal':
                        y[k] = grd[k] + 9
                        P.add('power_tower', x, yy, heading(*dirs[k]), 11, 'portal', mapped=True)
                    elif v == 'minor':
                        P.add('power_pole', x, yy, heading(*dirs[k]), float(h[k]), 0, mapped=True)
                    elif tt or 0 < k < len(pq) - 1:
                        P.add('power_tower', x, yy, heading(*dirs[k]), float(h[k]), v, tt.get('ref'), mapped=True)
                    done[key] = float(y[k])
                if len(pq) > 1:
                    P.line('power_line', pq, float(np.mean(y - grd)), v, y, mapped=True)


def wide(d):
    """OpenStreetMap things that are seen from afar and lie outside the box (cached Overpass answer) → [(lon, lat, tags, geometry points)]."""
    from lp.fetch import fetch
    f = d.c / 'props/overpass_wide.json'
    q = ('[out:json][timeout:90];(nwr["generator:source"="wind"](55.25,7.70,55.72,8.85);nwr["seamark:type"~"^(buoy|beacon|light)_"](55.28,7.95,55.62,8.60);way["route"="ferry"](55.40,8.35,55.50,8.50);'
         'nwr["man_made"="lighthouse"](55.25,8.0,55.62,8.60););out geom tags;') if d.dk else '[out:json][timeout:90];(nwr["generator:source"="wind"](52.12,8.30,52.50,9.00););out center tags;'
    if not f.exists():
        fetch('https://overpass-api.de/api/interpreter', f, params={'data': q})
    out = []
    for e in json.loads(f.read_text())['elements']:
        g = [(p['lon'], p['lat']) for p in e.get('geometry', []) if p] or ([(e['lon'], e['lat'])] if 'lon' in e else [(e['center']['lon'], e['center']['lat'])] if 'center' in e else [])
        if g:
            lo, la = np.mean(g, 0) if len(g) < 3 or g[0] != g[-1] else np.mean(g[:-1], 0)
            out.append((float(lo), float(la), e.get('tags', {}), g))
    return out


class FarGround:
    """Heights outside the box from the global archive (Terrarium, zoom 9); 0 at sea."""

    def __init__(self):
        from pmtiles.reader import MmapSource, Reader
        self.f = open(config.PUBLIC / 'global/height.pmtiles', 'rb')
        self.r, self.t = Reader(MmapSource(self.f)), {}

    def __call__(self, lon, lat):
        from io import BytesIO
        from PIL import Image
        x, y = lonlat_tile(lon, lat, 9)
        k = (int(x), int(y))
        if k not in self.t:
            raw = self.r.get(9, *k)
            self.t[k] = None if raw is None else np.asarray(Image.open(BytesIO(raw)).convert('RGB')).astype(np.int32)
        a = self.t[k]
        if a is None:
            return 0.0
        i, j = int(round((y % 1) * 256)) + 1, int(round((x % 1) * 256)) + 1
        r, g, b = a[i, j]
        return 0.0 if b & 1 else float(r * 256 + g + b / 256 - 32768)


def wind(d, P):
    models = {'E-40': (50, 40), 'E-66': (67, 66), 'E-82': (100, 82), 'E-92': (104, 92), 'E-115': (135, 115), 'E-138': (131, 138), 'E-160': (160, 160), 'V47': (45, 47), 'V52': (50, 52), 'V80': (70, 80),
              'V90': (105, 90), 'V112': (119, 112), 'V117': (91, 117), 'V126': (137, 126), 'V136': (132, 136), 'V150': (125, 150), 'V162': (119, 162), 'SWT-3.6-120': (90, 120), 'N149': (125, 149), 'N117': (120, 117)}
    far = FarGround()
    seen = []
    for lon, lat, t, _ in wide(d):
        if t.get('generator:source') != 'wind' or any(k.startswith(('demolished', 'removed', 'proposed', 'construction', 'abandoned', 'razed')) for k in t):
            continue
        if t.get('generator:type') == 'vertical_axis' or t.get('location') == 'roof':
            continue
        e, n = d.F.lonlat_to_utm(lon, lat)
        if any((e - a)**2 + (n - b)**2 < 50**2 for a, b in seen):
            continue
        out = str(t.get('generator:output:electricity', '')).replace(',', '.').split()
        try:
            mw = float(out[0]) / {'kW': 1000, 'MW': 1, 'W': 1e6}.get(out[1] if len(out) > 1 else 'MW', 1)
        except (ValueError, IndexError):
            mw = 0
        hub, rotor = number(t, 'height:hub', 0), number(t, 'rotor:diameter', 0)
        m = next((v for k, v in models.items() if k.replace('-', '') in str(t.get('model', '')).replace('-', '').replace(' ', '')), None)
        # usual sizes per rated power where neither the size nor the model is known
        guess = m or ((25, 20) if 0 < mw < 0.2 else (42, 30) if 0 < mw < 0.4 else (50, 44) if 0 < mw < 1 else (68, 62) if mw < 1.9 and mw else (100, 82) if mw < 2.6 and mw
                      else (125, 117) if 0 < mw < 4 else (130, 150) if mw else (65, 60))
        rotor = rotor or guess[1]
        hub = hub or (number(t, 'height', 0) - rotor / 2 if number(t, 'height', 0) > rotor else guess[0])
        inside = bool(d.inside(e, n))
        if inside:
            y = math.nan
            h = float(d.surface.disc([e], [n], 6)[0])
            if h > 15 and 'height:hub' not in t:
                hub = min(max(h - 1.5, 0.6 * hub), 1.6 * hub)           # LiDAR: nacelle
            if h < 6 and not d.dk and d.surface.disc([e], [n], 25)[0] < 9 and mw == 0:
                continue                                                # nothing stands there
        else:
            y = far(lon, lat)
        P.add('wind_turbine', e, n, math.radians(250), hub, int(round(min(max(rotor, 8), 255))), t.get('name'), y=y, mapped=True)
        seen.append((e, n))


def sea_marks(d, P):
    if not d.dk:
        return
    kind = {'port': 'port', 'starboard': 'starboard', 'north': 'cardinal_n', 'east': 'cardinal_e', 'south': 'cardinal_s', 'west': 'cardinal_w'}
    for lon, lat, t, _ in wide(d):
        s = t.get('seamark:type', '')
        e, n = d.F.lonlat_to_utm(lon, lat)
        cat = t.get(f'seamark:{s}:category', '')
        shape = t.get(f'seamark:{s}:shape', '')
        light = t.get('seamark:light:colour')
        lab = light and '|'.join([light, t.get('seamark:light:character', 'Fl'), t.get('seamark:light:period', '')])
        if s.startswith('buoy'):
            v = kind.get(cat) or ('safe_water' if 'safe' in s else 'swim_area' if shape == 'spherical' else 'special')
            h = 1.0 if v == 'swim_area' else 2.6 if shape == 'spar' else 5.5 if light or shape == 'pillar' else 3.6
            P.add('buoy', e, n, draw(e, n) * 6.28, h, v, lab, y=0.0, mapped=True)
        elif s.startswith('beacon'):
            small = shape in ('perch', 'withy', 'pole', 'stake', 'post') or not light
            v = {'port': 'beacon_port', 'starboard': 'beacon_starboard'}.get(cat, 'beacon_other')
            if not d.inside(e, n):
                continue
            foot = float(d.ground(e, n))
            P.add('buoy', e, n, draw(e, n) * 6.28, max(0, -foot) + (2.8 if small else 6.0), v, lab, mapped=True)
        elif s in ('light_minor', 'light_major') and d.inside(e, n) and 'building' not in t:
            foot = float(d.ground(e, n))
            h = max(number(t, 'seamark:light:height', number(t, 'seamark:light:1:height', 7)) - max(foot, 0), 3)
            P.add('mast', e, n, 0, h + max(0, -foot), 'light_beacon', lab or t.get('seamark:light:1:colour'), mapped=True)


def boats_from_photo(d):
    """Boats in the marinas of Nordby and Esbjerg Strand / Esbjerg harbour, measured in the spring orthophoto (12.5 cm) → [(e, n, rot, length, width)].

    Hulls are much brighter than the water around the jetties; every bright (or strongly coloured) blob that touches a jetty's berths is
    one boat: its rotated bounding box gives heading and length."""
    f = d.c / 'props/boats.json'
    if f.exists():
        return json.loads(f.read_text())
    out = []
    piers = [shapely.force_2d(g) for g in d.gd('Havn').query("havnetype == 'Anløbsbro'").geometry] + [shapely.force_2d(g) for g in d.gd('BadeBaadebro').geometry]
    piers += [q for q, t in zip(d.osm['lines'].geometry, d.osm['lines'].t) if t.get('man_made') == 'pier']
    for name, (e, n, size) in {'nordby': (462530, 6144300, 260), 'strand': (462760, 6148600, 460), 'havn': (463630, 6147640, 260)}.items():
        img, e0, n0, s = photo(d, e, n, size, size * 8)
        hsv = cv2.cvtColor(cv2.GaussianBlur(img, (0, 0), 1.0), cv2.COLOR_BGR2HSV).astype(np.int32)
        jy, jx = np.mgrid[0:img.shape[0], 0:img.shape[1]]
        ge, gn = e0 + (jx + 0.5) / s, n0 - (jy + 0.5) / s
        wet = (d.ground(ge[::8, ::8], gn[::8, ::8]) < 0.35).astype(np.uint8)
        wet = cv2.erode(cv2.resize(wet, img.shape[1::-1], interpolation=cv2.INTER_NEAREST), np.ones((17, 17), np.uint8))
        base = np.median(hsv[wet > 0], 0)
        hull = ((hsv[..., 2] > base[2] + 42) & (wet > 0)).astype(np.uint8)
        near = [p for p in piers if p.distance(shapely.Point(e, n)) < size]
        k = lambda xy: np.round(np.c_[(xy[:, 0] - e0) * s, (n0 - xy[:, 1]) * s]).astype(np.int32).reshape(-1, 1, 2)  # noqa: E731
        for p in near:
            for q in shapely.get_parts(p):
                xy = shapely.get_coordinates(q)
                w = 2.0 if len(xy) > 1 and q.length > 25 else 0.9
                cv2.polylines(hull, [k(xy)], False, 0, int(w * s))
        hull = cv2.morphologyEx(hull, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        hull = cv2.morphologyEx(hull, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
        # neighbours moored side by side merge: split along the distance transform
        dist = cv2.distanceTransform(hull, cv2.DIST_L2, 5)
        core, m = ndi.label(dist > 0.85 * s)
        lab = ndi.watershed_ift((255 - np.clip(dist * 6, 0, 255)).astype(np.uint8), core.astype(np.int32)) * hull if m else core
        allp = shapely.union_all(near)
        for i, sl in enumerate(ndi.find_objects(lab), 1):
            if sl is None:
                continue
            yy, xx = np.nonzero(lab[sl] == i)
            if len(yy) < 5 * s * s:
                continue
            (cx, cy), (w, h), ang = cv2.minAreaRect(np.c_[xx + sl[1].start, yy + sl[0].start].astype(np.float32))
            l, b = max(w, h) / s, min(w, h) / s
            if not (4.0 < l < 17 and 1.3 < b < 5.2 and l / b > 1.6) or len(yy) < 0.5 * w * h:
                continue
            a = math.radians(ang + (90 if h > w else 0))
            be, bn = e0 + cx / s, n0 - cy / s
            if allp.distance(shapely.Point(be, bn)) > l * 0.5 + 6:
                continue
            u = np.array([math.cos(a), -math.sin(a)])
            j = shapely.ops.nearest_points(allp, shapely.Point(be, bn))[0]
            if u @ np.array([be - j.x, bn - j.y]) < 0:
                u = -u                                            # most boats lie with the bow to the jetty; draw() turns them
            u = u if draw(be, bn, 'bow') < 0.25 else -u
            out.append([round(be, 2), round(bn, 2), round(float(heading(*u)), 3), round(l, 1), round(b, 1), name])
        log(f'boats {name}: {sum(o[5] == name for o in out)}')
    f.write_text(json.dumps(out))
    return out


def harbours(d, P):
    import shapely.ops  # noqa: F401
    if d.dk:
        for e, n, rot, l, b, where in boats_from_photo(d):
            r = draw(e, n, 'type')
            v = 'dinghy' if l < 5 else 'cutter' if l > 13 else 'sailing_yacht' if r < (0.5 if l > 7 else 0.15) else 'motor_boat'
            P.add('boat', e, n, rot, max(l, 4.2), v, y=0.0, mapped=True)
        # mooring bollards 0.7 m behind the edge of the quays
        for q, t in zip(d.gd('Havn').geometry, d.gd('Havn').havnetype):
            if t != 'Kyst':
                continue
            for part in shapely.get_parts(shapely.line_merge(shapely.force_2d(q))):
                for s in np.arange(6, part.length, 14):
                    c, u = shapely.line_interpolate_point(part, s), tangent(part, s)
                    w = np.array([-u[1], u[0]])
                    h = d.ground(c.x + np.array([2.5, -2.5]) * w[0], c.y + np.array([2.5, -2.5]) * w[1])
                    k = int(np.argmax(h))
                    if h[k] < 1.2 or h[k] - h[1 - k] < 1.6 or d.surface.disc([c.x], [c.y], 1.5)[0] > 6:
                        continue                                   # rubble slopes have no bollards
                    if math.hypot(c.x - d.poles[1][0], c.y - d.poles[1][1]) < 48:
                        continue                                   # the quay north of the ferry in Nordby is a model and has its own
                    w = w * (1 if k == 0 else -1)
                    P.add('bollard', c.x + w[0] * 0.8, c.y + w[1] * 0.8, heading(-w[0], -w[1]), 1, 'mooring', mapped=False)
        return
    # Mittellandkanal: water level = the terrain model's water surface; barges at mapped berths, bollards, kilometre boards
    with rasterio.open(d.c / 'dgm1.vrt') as g:
        level = lambda e, n: float(next(g.sample([(e, n)]))[0])  # noqa: E731
        for q, t in zip(d.osm['lines'].geometry, d.osm['lines'].t):
            if t.get('seamark:type') != 'berth':
                continue
            for part in shapely.get_parts(q):
                x0, y0 = part.coords[0][:2]
                for s in np.arange(60, max(part.length - 50, 61), 160):
                    c, u = shapely.line_interpolate_point(part, s), tangent(part, s, 10)
                    if draw(c.x, c.y, 'barge') > 0.45 or not d.inside(c.x, c.y):
                        continue
                    w = np.array([-u[1], u[0]])
                    z = [min(level(c.x + k * w[0] * o, c.y + k * w[1] * o) for o in (6, 9)) for k in (1, -1)]
                    k = 1 if z[0] <= z[1] else -1
                    P.add('boat', c.x + k * w[0] * 6.5, c.y + k * w[1] * 6.5, heading(*(u if draw(x0, y0) < 0.5 else -u)), 80, 'barge', y=min(z))
                for s in np.arange(8, part.length, 26):
                    c, u = shapely.line_interpolate_point(part, s), tangent(part, s)
                    w = np.array([-u[1], u[0]])
                    h = [level(c.x + k * w[0] * 2.5, c.y + k * w[1] * 2.5) for k in (1, -1)]
                    k = 1 if h[0] > h[1] else -1
                    P.add('bollard', c.x + k * w[0] * 1.2, c.y + k * w[1] * 1.2, heading(*u), 1, 'mooring')
        for q, t in zip(d.osm['points'].geometry, d.osm['points'].t):
            if t.get('seamark:type') in ('distance_mark', 'notice') and d.inside(q.x, q.y):
                P.add('traffic_sign', q.x, q.y, 0, 1, 'canal_notice', t.get('seamark:distance_mark:distance') or t.get('seamark:name') or t.get('name'), mapped=True)


# ------------------------------------------------------------------------------------------------------------------ fences and hedges

def runs(mask):
    """[(first, last)] of the runs of True."""
    m = np.r_[False, mask, False]
    i = np.flatnonzero(m[1:] != m[:-1])
    return [(a, b - 1) for a, b in zip(i[::2], i[1::2])]


def smooth(mask, fill, minimum):
    """Closes gaps of up to `fill` samples, removes runs shorter than `minimum`."""
    m = mask.copy()
    for a, b in runs(~m):
        if a > 0 and b < len(m) - 1 and b - a + 1 <= fill:
            m[a:b + 1] = True
    for a, b in runs(m):
        if b - a + 1 < minimum:
            m[a:b + 1] = False
    return m


def profile(d, q, step=1.0, half=1.2):
    """Along a line: positions, tangents, height of what stands on it (LiDAR), its width, free of buildings and carriageways?"""
    n = max(2, int(round(q.length / step)) + 1)
    s = np.linspace(0, q.length, n)
    p = shapely.get_coordinates(shapely.line_interpolate_point(q, s))
    u = unit(np.gradient(p, axis=0))
    off = np.arange(-half, half + 0.01, max(d.surface.res, 0.4))
    v = d.surface.above((p[:, 0:1] - u[:, 1:2] * off).ravel(), (p[:, 1:2] + u[:, 0:1] * off).ravel()).reshape(n, -1)
    wide_ = (v > 0.4).sum(1) * (off[1] - off[0])
    mid = v[:, np.abs(off) <= 0.85].max(1)
    return p, s, mid, wide_


def cut(d, p, extra_road=0.25):
    return (d.wall_gap(p[:, 0], p[:, 1], 1.0)[0] > 0.12) & (d.road_gap(p[:, 0], p[:, 1])[0] > extra_road)


def emit(P, kind, p, a, b, height, variant, mapped):
    xy = shapely.get_coordinates(shapely.simplify(shapely.linestrings(p[a:b + 1]), 0.12))
    # a vertex at least every 12 m so that the line follows the ground
    out = [xy[0]]
    for u, v in zip(xy[:-1], xy[1:]):
        k = max(1, int(math.ceil(math.hypot(*(v - u)) / 12)))
        out += [u + (v - u) * i / k for i in range(1, k + 1)]
    P.line(kind, out, height, variant, mapped=mapped)


def fences_fanoe(d, P):
    g = d.gd('Hegn')
    ol = d.osm['lines']
    ol = ol[ol.barrier.isin(['hedge', 'fence', 'wall', 'retaining_wall'])]
    ot, oq = shapely.STRtree(ol.geometry.values), ol.geometry.values
    used = np.zeros(len(ol), bool)
    items = [(shapely.force_2d(q), t) for q, t in zip(g.geometry.values, g.hegnstype)]
    for q, ht in items:
        if q.length < 1.5 or not d.inside(q.centroid.x, q.centroid.y):
            continue
        p, s, mid, wide_ = profile(d, q)
        free = cut(d, p, 0.1)
        c = q.interpolate(0.5, normalized=True)
        k = ot.query(c, predicate='dwithin', distance=1.6)
        tag, tags = (ol.barrier.values[k[0]], ol.t.values[k[0]]) if len(k) else (None, {})
        if len(k):
            used[k] = True
        town = bool(d.built_up(c.x, c.y))
        near = d.wall_gap([c.x], [c.y], 40)[0][0]
        rnd = draw(c.x, c.y, 'fence')
        h50, w50, share = (np.median(mid[mid > 0.4]) if (mid > 0.4).any() else 0), np.median(wide_), (mid > 0.45).mean()
        if tag == 'hedge' or ht == 'Levende' or (tag is None and ht != 'Tråd' and share > 0.6 and w50 >= 1.0 and h50 > 0.6):
            for a, b in runs(smooth(free, 1, 2)):
                h = mid[a:b + 1]
                h = float(np.clip(np.median(h[h > 0.4]) if (h > 0.4).any() else 1.2, 0.7, 3.2))
                emit(P, 'hedge', p, a, b, h, 'evergreen' if rnd < 0.45 else 'deciduous', True)
            continue
        if tag in ('wall', 'retaining_wall'):
            kind, var, h = ('wall_brick' if tags.get('material') != 'stone' and rnd < 0.7 else 'wall_stone'), 0, min(max(h50, 0.8), 2.2)
        elif ht == 'Tråd' or tags.get('fence_type') in ('wire', 'chain_link') or (tag is None and not town and near > 14):
            sandy = near > 60 and d.island(c.x, c.y) and c.x < 461200 and draw(c.x // 80, c.y // 80) < 0.3
            kind, var, h = ('fence_wood', 'dune', 1.0) if sandy else ('fence_wire', 'pasture', 1.15) if near > 14 else ('fence_wire', 'mesh', 1.2)
        elif share > 0.45 and h50 > 1.25:
            kind, var, h = 'fence_wood', 'boards', float(np.clip(h50, 1.4, 2.0))
        elif not d.island(c.x, c.y) and rnd < 0.3:
            kind, var, h = 'fence_metal', 'bars', 1.6
        elif rnd < 0.62:
            kind, var, h = 'fence_wood', 'pickets' if rnd < 0.42 else 'rails', 0.95
        elif rnd < 0.88:
            kind, var, h = 'fence_wire', 'mesh', 1.1
        else:
            kind, var, h = 'wall_brick', 0, 0.9
        for a, b in runs(smooth(free, 1, 2)):
            emit(P, kind, p, a, b, h, var, True)
    for i in np.flatnonzero(~used):                                    # what only OpenStreetMap has
        q = shapely.force_2d(oq[i])
        q = shapely.boundary(q) if 'Polygon' in q.geom_type else q
        if not d.inside(q.centroid.x, q.centroid.y) or q.length < 2:
            continue
        osm_barrier(d, P, q, ol.barrier.values[i], ol.t.values[i])
    for q in d.gd('Trafikhegn').geometry:
        p, *_ = profile(d, shapely.force_2d(q))
        emit(P, 'guard_rail', p, 0, len(p) - 1, 0.75, 0, True)
    for q in d.gd('Hoefde').geometry:
        P.line('groyne', shapely.get_coordinates(q), 1.0, 'stone', mapped=True)
    for q, t in zip(d.osm['lines'].geometry, d.osm['lines'].t):
        if t.get('man_made') in ('breakwater', 'groyne'):
            for part in shapely.get_parts(q):
                P.line('groyne', shapely.get_coordinates(part), 1.2, 'timber' if t.get('material') == 'wood' else 'stone', mapped=True)
    for q in d.gd('Dige').geometry:
        for part in shapely.get_parts(shapely.force_2d(q)):
            if part.length > 30:
                P.line('dike_edge', shapely.get_coordinates(shapely.simplify(part, 0.5)), 0.4, 'toe', mapped=True)


def osm_barrier(d, P, q, barrier, t):
    for part in shapely.get_parts(q):
        if part.geom_type != 'LineString' or part.length < 1.5:
            continue
        p, s, mid, wide_ = profile(d, part)
        free = cut(d, p, 0.0)
        seen = mid[(mid > 0.4) & free]
        h = number(t, 'height', 0) or (float(np.clip(np.median(seen), 0.6, 3.0)) if len(seen) > 0.4 * len(mid) else 0)
        ft, mat = t.get('fence_type', ''), t.get('material', '')
        if barrier == 'hedge':
            kind, var, h = 'hedge', 'deciduous' if draw(*p[0]) < 0.6 else 'evergreen', h or 1.3
        elif barrier in ('wall', 'retaining_wall', 'city_wall'):
            kind, var, h = 'wall_brick' if mat == 'brick' or (d.dk and mat != 'stone') else 'wall_stone', 0, min(h or 1.3, 4)
        elif ft in ('wood', 'split_rail', 'pole') or mat == 'wood':
            kind, var, h = 'fence_wood', 'rails' if ft != 'wood' else 'boards', h or 1.2
        elif ft in ('wire', 'chain_link', 'electric', 'barbed_wire'):
            kind, var, h = 'fence_wire', 'mesh' if ft == 'chain_link' else 'pasture', h or 1.2
        else:
            kind, var, h = 'fence_metal', 'high_security' if (h or 0) >= 2.2 or 'power' in t else 'bars', h or 1.4
        for a, b in runs(smooth(free, 1, 2)):
            emit(P, kind, p, a, b, h, var, True)


def fences_luebbecke(d, P):
    """Parcel borders of houses. Hedges and board fences where the LiDAR surface shows something on the border; where it shows nothing, a
    low fence or wall by chance (or no border at all). Openings where the ground is sealed (drives, paths) on the street side."""
    bars = d.osm['lines']
    done = []
    for layer in ('lines', 'areas'):
        g = d.osm[layer]
        for q, t in zip(g.geometry, g.t):
            b = t.get('barrier')
            if b in ('hedge', 'fence', 'wall', 'retaining_wall', 'city_wall') and 'building' not in t and d.inside(q.centroid.x, q.centroid.y):
                q = shapely.boundary(q) if 'Polygon' in q.geom_type else q
                if layer == 'areas' and any(q.equals(o) for o in done):
                    continue
                osm_barrier(d, P, q, b, t)
                done.append(q)
            elif b == 'guard_rail' and layer == 'lines':
                p, *_ = profile(d, q)
                emit(P, 'guard_rail', p, 0, len(p) - 1, 0.75, 0, True)
    del bars
    have = shapely.STRtree(done)
    f = pyogrio.read_dataframe(d.c / 'alkis.gpkg', layer='Flurstueck', bbox=d.box, columns=['tntxt', 'flaeche', 'lagebeztxt'])
    txt = f.tntxt.fillna('')
    kind = np.zeros(len(f), np.uint8)                     # 1 home · 2 street, path, square · 3 field, wood, water · 0 rest
    lead = txt.str.split(';').str[0]
    kind[lead.isin(['Straßenverkehr', 'Weg', 'Platz'])] = 2
    kind[lead.isin(['Landwirtschaft', 'Wald', 'Gehölz', 'Moor', 'Fließgewässer', 'Stehendes Gewässer', 'Unland/Vegetationslose Fläche'])] = 3
    geom = shapely.make_valid(f.geometry.values)
    has = np.zeros(len(f), bool)                          # a dwelling stands on it
    b = d.buildings
    home = np.flatnonzero(b.gfkzshh.isin(['31001_1000', '31001_1100', '31001_1010', '31001_1020', '31001_1120', '31001_1130', '31001_1310']).values)
    i, j = shapely.STRtree(geom).query(shapely.point_on_surface(d.bgeom[home]), predicate='within')
    has[j] = True
    kind[(lead.isin(['Wohnbaufläche', 'Fläche gemischter Nutzung']) | txt.str.contains('Wohnbaufläche')) & has & (f.flaeche < 6000) & (kind != 2)] = 1
    # the borders as separate segments with the parcels on both sides
    ring = [(k, r) for k in np.flatnonzero(kind == 1) for r in shapely.get_rings(shapely.get_parts(geom[k]))]
    seg, own = [], []
    for k, r in ring:
        xy = np.round(shapely.get_coordinates(r), 2)
        for u, v in zip(xy[:-1], xy[1:]):
            if (u != v).any():
                seg.append((*min(tuple(u), tuple(v)), *max(tuple(u), tuple(v))))
                own.append(k)
    seg, own = np.array(seg), np.array(own)
    uniq, first = np.unique(seg, axis=0, return_index=True)
    a, c = uniq[:, :2], uniq[:, 2:]
    mid, u = (a + c) / 2, unit(c - a)
    w = np.c_[-u[:, 1], u[:, 0]] * 0.4
    tree = shapely.STRtree(geom)

    def parcel(xy):
        out = np.full(len(xy), -1)
        i, j = tree.query(shapely.points(xy), predicate='intersects')
        out[i] = j
        return out

    left, right = parcel(mid + w), parcel(mid - w)
    groups = defaultdict(list)
    for m in range(len(uniq)):
        groups[tuple(sorted((int(left[m]), int(right[m]))))].append(m)
    cover = Tiles(d.c / 'landcover_1m.tif')
    ct = cover.t
    seal = lambda p: cover.around(((p[:, 1] - ct.f) / ct.e).astype(int).clip(0, cover.shape[0] - 1), ((p[:, 0] - ct.c) / ct.a).astype(int).clip(0, cover.shape[1] - 1))[0] == 2  # noqa: E731
    n = 0
    for (l, r), ms in groups.items():
        kl, kr = (kind[l] if l >= 0 else 0), (kind[r] if r >= 0 else 0)
        me = r if kr == 1 else l
        other = kl if me == r else kr
        lines = shapely.get_parts(shapely.line_merge(shapely.multilinestrings([shapely.linestrings([a[m], c[m]]) for m in ms])))
        ins = geom[me].representative_point()
        for q in lines:
            if q.length < 2.5 or not d.inside(q.centroid.x, q.centroid.y):
                continue
            if len(have.query(q, predicate='dwithin', distance=1.0)):
                continue
            street = other == 2
            p, s, tall, wide_ = profile(d, q, 1.0, 1.5)
            free = cut(d, p, 0.35)
            if street:                                                   # stand on the owner's side, open at drives and doors
                g = np.gradient(p, axis=0)
                o = unit(np.c_[-g[:, 1], g[:, 0]])
                side = np.sign(((np.array([ins.x, ins.y]) - p) * o).sum(1))[:, None]
                p = p + o * side * 0.3
                front = p + o * side * 1.6
                free &= ~(seal(front) & seal(p - o * side * 0.2) & (tall < 0.5))
                free &= d.wall_gap(p[:, 0], p[:, 1], 4)[0] > 1.2           # houses right on the pavement have no front garden
            green = smooth((tall > 0.55) & (tall < 3.4) & free, 2, 4)
            x, y = q.centroid.x, q.centroid.y
            rnd = draw(x, y, me)
            for i0, i1 in runs(green):
                h = float(np.clip(np.median(tall[i0:i1 + 1]), 0.7, 2.8))
                thin = np.median(wide_[i0:i1 + 1]) < 1.3 and h > 1.4 and not street
                if thin and rnd < 0.5:
                    emit(P, 'fence_wood', p, i0, i1, min(h, 1.9), 'boards', False)
                else:
                    emit(P, 'hedge', p, i0, i1, h, 'evergreen' if rnd < 0.5 else 'deciduous', False)
                n += 1
            bare = smooth(free & ~green, 0, 3)
            if street:
                pick = [(0.42, None), (0.58, ('wall_stone', 0, 0.55)), (0.68, ('wall_brick', 0, 0.7)), (0.84, ('fence_metal', 'bars', 1.0)), (1.01, ('fence_wood', 'pickets', 0.95))]
            elif other == 3:
                pick = [(0.3, None), (0.75, ('fence_wire', 'mesh', 1.25)), (1.01, ('fence_wood', 'rails', 1.1))]
            else:
                pick = [(0.42, None), (0.70, ('fence_wire', 'mesh', 1.15)), (0.86, ('fence_metal', 'bars', 1.25)), (1.01, ('fence_wood', 'pickets', 1.0))]
            what = next(v for lim, v in pick if rnd < lim)
            if what:
                for i0, i1 in runs(bare):
                    emit(P, what[0], p, i0, i1, what[2], what[1], False)
                    n += 1
    log(f'garden borders: {len(groups)} pairs of parcels, {n} pieces')
    # pastures near the farms: wire on posts
    fl = pyogrio.read_dataframe(d.c / 'fields.gpkg', layer='tschlag', bbox=d.box)
    farm = shapely.STRtree(d.bgeom[b.gfkzshh.isin(['31001_2700', '31001_2720', '31001_2721', '31001_2723', '31001_2724']).values])
    for q, code in zip(shapely.force_2d(fl.geometry.values), fl.use_code):
        if str(code).split('.')[0] not in ('459', '451', '452', '453', '454') or not 1500 < q.area < 60000:
            continue
        c = q.representative_point()
        if not len(farm.query(c, predicate='dwithin', distance=350)) or draw(c.x, c.y, 'pasture') > 0.55 or not d.inside(c.x, c.y):
            continue
        for part in shapely.get_parts(shapely.buffer(q, -1.0)):
            for r in shapely.get_parts(shapely.boundary(part)):
                p, s, tall, _ = profile(d, shapely.simplify(r, 0.4), 2.0)
                for i0, i1 in runs(smooth(cut(d, p, 0.8) & (tall < 2.5), 1, 5)):
                    emit(P, 'fence_wire' if draw(c.x, c.y, 'wood') < 0.8 else 'fence_wood', p, i0, i1, 1.2, 'pasture' if draw(c.x, c.y, 'wood') < 0.8 else 'rails', False)


# ------------------------------------------------------------------------------------------------------------- gardens, graves, places

#: x, z in the area frame, height of the foot above the sea, height of the pole, flag: poles beside a wall or a tree, which no rule below finds
#: flagpoles in Nordby seen in photos: x, z, height of the ground, length, flag
POLES = [
    (111.22, -5418.14, 4.43, 7.9, 'national_flag'),                                                # in the bed of the house at the quay
    (224.22, -5616.31, 2.8, 9.6, 'emblem'), (227.92, -5619.95, 2.8, 10.2, 'coast'),               # on the quay north of the ferry
]


def flagpoles(d, P):
    """Fanø's garden flagpoles: mapped ones, then thin lonely spikes in the 0.4 m LiDAR surface, then a rule for every third garden."""
    if not d.dk:
        return
    for (e, n), (_, _, y, tall, flag) in zip(d.poles, POLES):
        P.add('flagpole', e, n, 0, tall, flag, y=y, mapped=True)
    have = [(p[1], p[2]) for p in P.p if POINT_KINDS[p[0]] == 'flagpole']
    lamp = cKDTree([(p[1], p[2]) for p in P.p if POINT_KINDS[p[0]] in ('street_lamp', 'mast', 'power_tower', 'buoy')])
    trees = d.gd('Trae').geometry.values
    trees = np.concatenate([trees, d.gd('Traegruppe').geometry.values])
    tt = cKDTree(np.c_[shapely.get_x(trees), shapely.get_y(trees)])
    b = d.buildings
    c = shapely.centroid(d.bgeom)
    ar = shapely.area(d.bgeom)
    homes = np.flatnonzero((ar > 55) & (ar < 420) & d.island(shapely.get_x(c), shapely.get_y(c)) & (b.bbruuid.notna().values))
    hx = np.c_[shapely.get_x(c[homes]), shapely.get_y(c[homes])]
    spikes = []
    for i in range(int(6131300 // 200), int(6146500 // 200)):          # 200 m blocks with houses
        for j in range(int(459000 // 200), int(467500 // 200)):
            x0, y0 = j * 200, i * 200
            if not ((hx[:, 0] > x0 - 20) & (hx[:, 0] < x0 + 220) & (hx[:, 1] > y0 - 20) & (hx[:, 1] < y0 + 220)).any():
                continue
            gx, gy = np.meshgrid(np.arange(x0 - 3, x0 + 203, 0.4) + 0.2, np.arange(y0 - 3, y0 + 203, 0.4) + 0.2)
            v = d.surface.above(gx.ravel(), gy.ravel()).reshape(gx.shape)
            high = v > 0.9
            count = ndi.uniform_filter(high.astype(np.float32), 11) * 121      # cells above 0.9 m within ± 2.2 m
            pk = (v > 3.6) & (v < 13) & (v == ndi.maximum_filter(v, 5)) & (count < 3.5)
            for a, k in zip(*np.nonzero(pk)):
                spikes.append((gx[a, k], gy[a, k], float(v[a, k])))
    m = 0
    house = cKDTree(hx)
    for x, y, h in spikes:
        if d.wall_gap([x], [y])[0][0] < 2.0 or d.road_gap([x], [y])[0][0] < 1.2 or lamp.query((x, y))[0] < 3 or tt.query((x, y))[0] < 2.5 or house.query((x, y))[0] > 45 \
                or any((x - a)**2 + (y - e)**2 < 144 for a, e in have):
            continue
        P.add('flagpole', x, y, 0, max(6.5, min(h + 0.8, 12)), 'pennant' if draw(x, y) < 0.8 else 'national_flag', mapped=True)
        have.append((x, y))
        m += 1
    r = 0
    for k, (x, y) in zip(homes, hx):
        if draw(x, y, 'flag') > 0.30 or any((x - a)**2 + (y - e)**2 < 24**2 for a, e in have):
            continue
        for t in range(14):
            a, q = draw(x, y, 'spot', t, n=2)
            ang = math.radians(100 + 200 * a)                             # the sunny side of the house
            rad = math.sqrt(ar[k]) * 0.6 + 4 + 7 * q
            e, n = x + rad * math.sin(ang), y + rad * math.cos(ang)
            if d.wall_gap([e], [n])[0][0] > 3 and d.road_gap([e], [n])[0][0] > 2.5 and d.surface.disc([e], [n], 2)[0] < 0.8 and float(d.ground(e, n)) > 0.8:
                P.add('flagpole', e, n, 0, 7.5 + 2.5 * draw(x, y, 'h'), 'pennant' if draw(x, y, 'v') < 0.82 else 'national_flag')
                have.append((e, n))
                r += 1
                break
    log(f'flagpoles: {len(spikes)} spikes, {m} measured, {r} by rule')


def cemeteries(d, P):
    """Graves. Fanø: single stones show in the 0.4 m surface; elsewhere (and to fill up) rows along the paths."""
    if d.dk:
        g = d.gd('Begravelsesomraade').geometry.values
    else:
        g = d.landuse[(d.landuse.nutzart == 'Friedhof')].geometry.values
    osm = [q for q, t in zip(d.osm['areas'].geometry, d.osm['areas'].t) if t.get('landuse') == 'cemetery' or t.get('amenity') == 'grave_yard']
    polys = shapely.get_parts(shapely.union_all([shapely.force_2d(q) for q in g] or osm))
    paths = [q for q, h in zip(d.road_geom, d.roads.highway) if h in ('footway', 'path', 'service', 'track', 'cycleway', 'pedestrian', 'steps')]
    pt = shapely.STRtree(paths)
    for q in polys:
        if q.area < 350 or not d.inside(q.centroid.x, q.centroid.y):
            continue
        inner = shapely.buffer(q, -1.6)
        if inner.is_empty:
            continue
        c = q.centroid
        near = pt.query(q, predicate='intersects')
        if len(near):                                             # rows follow the longest path inside
            k = max(near, key=lambda i: shapely.intersection(paths[i], q).length)
            xy = shapely.get_coordinates(paths[k])
            ang = math.atan2(*(xy[-1] - xy[0]))
        else:
            r = shapely.get_coordinates(shapely.minimum_rotated_rectangle(q))
            e = r[1:3] - r[0:2]
            ang = math.atan2(*e[int(np.argmax(np.hypot(*e.T)))])
        u, w = np.array([math.sin(ang), math.cos(ang)]), np.array([math.cos(ang), -math.sin(ang)])
        ext = math.sqrt(q.area) * 1.6 + 60
        old = q.area < 6000 and any(b_ for b_ in d.btree.query(q, predicate='dwithin', distance=25) if d.bgeom[b_].area > 180)
        # fields of graves: 34 m blocks, some left as lawn
        gap, pitch = 2.7, 1.75
        sv, su = np.arange(-ext, ext, gap), np.arange(-ext, ext, pitch)
        gu, gv = np.meshgrid(su, sv)
        jit = np.array([draw(c.x, c.y, 'j', n=gu.size), draw(c.x, c.y, 'k', n=gu.size), draw(c.x, c.y, 'v', n=gu.size), draw(c.x, c.y, 'h', n=gu.size)]).reshape(4, *gu.shape)
        e = c.x + gu * u[0] + gv * w[0] + (jit[0] - 0.5) * 0.35
        n = c.y + gu * u[1] + gv * w[1] + (jit[1] - 0.5) * 0.25
        ok = shapely.contains_xy(inner, e, n)
        e, n, jj, bu, bv = e[ok], n[ok], jit[:, ok], gu[ok], gv[ok]
        if not len(e):
            continue
        block = np.array([draw(c.x, c.y, int(a), int(b_)) for a, b_ in zip(bu // 34, bv // 24)])
        keep = block < (0.45 if q.area > 20000 else 0.7)
        keep &= ((bu % 34) > 2.2) & (jj[2] < 0.86)
        p = shapely.points(e, n)
        i, _ = pt.query(p, predicate='dwithin', distance=1.7)
        keep[i] = False
        keep &= d.surface.above(e, n) < (1.8 if d.dk else 1.5)             # not under bushes and trees
        keep &= d.wall_gap(e, n)[0] > 1.8
        for x, y, j in zip(e[keep], n[keep], jj.T[keep]):
            v = ('cross' if j[2] < 0.06 else 'upright' if j[2] < 0.5 else 'low') if old or d.dk else ('wide' if j[2] < 0.3 else 'upright' if j[2] < 0.7 else 'cross' if j[2] < 0.73 else 'low')
            h = {'cross': 1.1, 'upright': 0.95, 'wide': 0.9, 'low': 0.35}[v] * (0.8 + 0.4 * j[3])
            P.add('gravestone', x, y, heading(*w), h, v)


def places(d, P):
    """Squares, cafés, the harbour front and the beach."""
    for q, t in zip(d.osm['areas'].geometry, d.osm['areas'].t):
        if t.get('leisure') != 'outdoor_seating' or not d.inside(q.centroid.x, q.centroid.y):
            continue
        r = shapely.get_coordinates(shapely.minimum_rotated_rectangle(q))
        u = unit((r[1] - r[0])[None])[0]
        w = np.array([-u[1], u[0]])
        c = q.centroid
        for a in np.arange(-24, 24.1, 2.9):
            for b in np.arange(-24, 24.1, 2.7):
                e, n = c.x + a * u[0] + b * w[0], c.y + a * u[1] + b * w[1]
                if shapely.buffer(q, -0.9).contains(shapely.Point(e, n)) and draw(e, n) < 0.85:
                    P.add('table_set', e, n, heading(*u) + 0.6 * draw(e, n, 'r'), 1, 'parasol' if draw(c.x, c.y) < 0.7 and (round(a / 2.9) + round(b / 2.7)) % 2 == 0 else 'plain')
    if d.dk:
        # tables in front of cafés that say they have outdoor seating
        for q, t in zip(d.osm['points'].geometry, d.osm['points'].t):
            if t.get('outdoor_seating') == 'yes' and t.get('amenity') in ('cafe', 'restaurant', 'pub', 'bar', 'ice_cream') and d.island(q.x, q.y):
                i = d.nearest_road(q, 30, WIDTH.keys())
                k = d.wall_gap([q.x], [q.y])[1][0]
                if i is None or k < 0:
                    continue
                b = shapely.boundary(d.bgeom[k])
                g = d.road_geom[i]
                c = shapely.line_interpolate_point(g, shapely.line_locate_point(g, q))
                f = shapely.ops.nearest_points(b, c)[0]
                v = unit(np.array([[c.x - f.x, c.y - f.y]]))[0]
                for m in (-3, 0, 3):
                    P.add('table_set', f.x + v[0] * 1.7 - v[1] * m, f.y + v[1] * 1.7 + v[0] * m, heading(*v), 1, 'parasol' if m == 0 else 'plain')
        nordby(d, P)
        beach(d, P)
        return
    # Lübbecke, Marktplatz: the beer fountain (OSM, checked in the photo), the Christmas tree on the free part of the square
    P.add('fountain', 473975.0, 5794790.0, 0, 7.0, 'beer_fountain', 'Bierbrunnen', mapped=True)
    P.add('christmas_tree', 473957.0, 5794776.0, 0, 13.0)
    for e, n in ((476052, 5795462), (479020, 5794700)):
        P.add('christmas_tree', e, n, 0, 9.0)
    for a in range(6):
        ang = a * math.pi / 3 + 0.4
        P.add('bench', 473975 + 7.2 * math.sin(ang), 5794790 + 7.2 * math.cos(ang), ang, 1, 'no_backrest')


def nordby(d, P):
    P.add('christmas_tree', 462402.0, 6144668.0, 0, 11.0)
    P.add('christmas_tree', 466222.0, 6133905.0, 0, 8.0)


def beach(d, P):
    """Fanø Bad and Rindby Strand: timber posts mark the part of the beach closed to cars, signs stand at the ramps."""


# ----------------------------------------------------------------------------------------------------------------------------- photo

def photo(d, e, n, size, px):
    """Square orthophoto centred on a UTM point, north up → (BGR, west, north, pixels per metre). Tiles are cached outside the repository."""
    from lp.fetch import fetch, fetch_all
    e0, n0, s = e - size / 2, n + size / 2, px / size
    folder = d.c / 'props/photo'
    folder.mkdir(parents=True, exist_ok=True)
    if not d.dk:
        f = folder / f'{e0:.0f}_{n0:.0f}_{size:.0f}_{px}.jpg'
        fetch('https://www.wms.nrw.de/geobasis/wms_nw_dop', f, params=dict(SERVICE='WMS', VERSION='1.3.0', REQUEST='GetMap', LAYERS='nw_dop_rgb', STYLES='', CRS='EPSG:25832',
                                                                           BBOX=f'{e0},{n0 - size},{e0 + size},{n0}', WIDTH=px, HEIGHT=px, FORMAT='image/jpeg'))
        return cv2.imread(str(f)), e0, n0, s
    gx, gy = np.meshgrid(e0 + (np.arange(px) + 0.5) / s, n0 - (np.arange(px) + 0.5) / s)
    lon, lat = d.F.utm_to_lonlat(gx, gy)
    z = int(np.clip(np.ceil(np.log2(156543 * math.cos(math.radians(float(lat[0, 0]))) * s)), 10, 20))
    tx, ty = lonlat_tile(lon, lat, z)
    x0, x1, y0, y1 = int(tx.min()), int(tx.max()), int(ty.min()), int(ty.max())
    grid = [(y, x) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    fetch_all([dict(url='https://wmts.datafordeler.dk/GeoDanmarkOrto/orto_foraar_webm/1.0.0/WMTS', dest=folder / f'{z}_{x}_{y}.jpg',
                    params=dict(SERVICE='WMTS', VERSION='1.0.0', REQUEST='GetTile', LAYER='orto_foraar_webm', STYLE='default', TILEMATRIXSET='DFD_GoogleMapsCompatible', TILEMATRIX=z,
                                TILEROW=y, TILECOL=x, FORMAT='image/jpeg', apikey=config.datafordeler_key())) for y, x in grid], 8)
    m = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256, 3), np.uint8)
    for y, x in grid:
        t = cv2.imread(str(folder / f'{z}_{x}_{y}.jpg'))
        if t is not None:
            m[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = cv2.resize(t, (256, 256))
    return cv2.remap(m, ((tx - x0) * 256 - 0.5).astype(np.float32), ((ty - y0) * 256 - 0.5).astype(np.float32), cv2.INTER_LINEAR), e0, n0, s


COLORS = {'street_lamp': (0, 230, 255), 'bench': (40, 90, 200), 'bin': (60, 160, 60), 'traffic_sign': (0, 0, 255), 'traffic_light': (0, 140, 255), 'bus_shelter': (255, 120, 0), 'bollard': (200, 200, 200),
          'flagpole': (255, 0, 255), 'mast': (255, 0, 120), 'playground': (0, 200, 120), 'manhole': (90, 90, 90), 'boat': (255, 255, 0), 'table_set': (180, 105, 255), 'christmas_tree': (0, 120, 0),
          'gravestone': (255, 200, 200), 'gate': (0, 80, 160), 'buoy': (120, 0, 255), 'statue': (255, 255, 255), 'fountain': (255, 60, 60), 'street_cabinet': (150, 150, 255), 'beach_marker': (0, 100, 255),
          'fence_wood': (30, 100, 190), 'fence_wire': (230, 230, 120), 'fence_metal': (255, 120, 60), 'wall_brick': (40, 40, 220), 'wall_stone': (200, 160, 255), 'hedge': (40, 220, 40),
          'power_line': (255, 255, 255), 'guard_rail': (255, 0, 0), 'dike_edge': (0, 255, 180), 'groyne': (180, 0, 90)}


def preview(area, folder, spots):
    """The written product (not the working data) over the photo."""
    a, F = config.area(area), Frame(config.area(area))
    d = Data.__new__(Data)
    d.id, d.dk, d.F, d.c = area, area == 'fanoe', F, config.CACHE / area
    head, s = read_bundle(a.out / 'props.bin.gz')

    def utm(x, z):
        lon, lat = F.to_lonlat(x, z)
        return F.lonlat_to_utm(lon, lat)

    pe, pn = utm(s['x'], s['z'])
    le, ln = utm(s['lx'], s['lz'])
    Path(folder).mkdir(parents=True, exist_ok=True)
    for spot in spots:
        name, v = spot.split('=')
        v = [float(i) for i in v.split(',')]
        size = v[2] if len(v) > 2 else 200
        e, n = F.lonlat_to_utm(v[0], v[1])
        img, e0, n0, k = photo(d, e, n, size, 1400)
        img = (img * 0.8).astype(np.uint8)
        px = lambda x, y: np.round(np.c_[(np.asarray(x) - e0) * k, (n0 - np.asarray(y)) * k] * 8).astype(np.int32)  # noqa: E731
        m = np.flatnonzero(np.add.reduceat(((le > e0) & (le < e0 + size) & (ln < n0) & (ln > n0 - size)).astype(int), s['lFirst']) > 0)
        for i in m:
            f, c = int(s['lFirst'][i]), int(s['lCount'][i])
            cv2.polylines(img, [px(le[f:f + c], ln[f:f + c]).reshape(-1, 1, 2)], False, COLORS[head['lineKinds'][s['lKind'][i]]], 2, cv2.LINE_AA, 3)
        inside = np.flatnonzero((pe > e0) & (pe < e0 + size) & (pn < n0) & (pn > n0 - size))
        count = Counter()
        for i in inside:
            kind = head['pointKinds'][s['kind'][i]]
            count[kind] += 1
            col = COLORS.get(kind, (255, 255, 255))
            p = px(pe[i], pn[i])[0]
            r = max(3.0, (s['scale'][i] * k / 2 if kind == 'boat' else 0.35 * k))
            rot = s['rot'][i]
            if kind == 'boat':
                q = px(pe[i] + np.array([-1, 1]) * s['scale'][i] / 2 * math.sin(rot), pn[i] + np.array([-1, 1]) * s['scale'][i] / 2 * math.cos(rot))
                cv2.arrowedLine(img, q[0], q[1], col, 2, cv2.LINE_AA, 3, 0.25)
                continue
            cv2.circle(img, p, int(r * 8), col, -1 if kind != 'manhole' else 1, cv2.LINE_AA, 3)
            if kind not in ('manhole', 'gravestone', 'bollard', 'bin'):
                q = px(pe[i] + 2.2 * math.sin(rot), pn[i] + 2.2 * math.cos(rot))[0]
                cv2.line(img, p, q, col, 2, cv2.LINE_AA, 3)
        y = 18
        for kind, c in count.most_common():
            cv2.putText(img, f'{kind} {c}', (8, y), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3, cv2.LINE_AA)
            cv2.putText(img, f'{kind} {c}', (8, y), cv2.FONT_HERSHEY_SIMPLEX, 0.5, COLORS.get(kind, (255, 255, 255)), 1, cv2.LINE_AA)
            y += 18
        cv2.imwrite(str(Path(folder) / f'{name}.jpg'), img, [cv2.IMWRITE_JPEG_QUALITY, 88])
        log('preview', name, dict(count))


# ------------------------------------------------------------------------------------------------------------------------- self-check

def check(area):
    a, F = config.area(area), Frame(config.area(area))
    d = Data(area)
    head, s = read_bundle(a.out / 'props.bin.gz')
    n = head['count']
    for k in ('kind', 'x', 'y', 'z', 'rot', 'scale', 'variant', 'label'):
        assert len(s[k]) == n, k
        assert np.isfinite(s[k].astype(float)).all(), k
    assert s['kind'].max() < len(head['pointKinds']) and s['lKind'].max() < len(head['lineKinds'])
    assert (s['label'] < len(head['labels'])).all() and (s['rot'] >= 0).all() and (s['rot'] < 6.3).all() and (s['scale'] > 0).all()
    for name, (first, count) in head['points'].items():
        i = head['pointKinds'].index(name)
        assert (s['kind'][first:first + count] == i).all() and (s['kind'] == i).sum() == count, name
        if name in VARIANTS:
            assert s['variant'][first:first + count].max() < len(VARIANTS[name]), name
    assert (s['lFirst'] + s['lCount'] <= len(s['lx'])).all() and s['lCount'].min() >= 2 and s['lCount'].sum() == len(s['lx'])
    for k in ('lx', 'ly', 'lz', 'lHeight'):
        assert np.isfinite(s[k]).all(), k
    lon, lat = F.to_lonlat(s['x'], s['z'])
    e, m = F.lonlat_to_utm(lon, lat)
    kinds = np.array(head['pointKinds'])[s['kind']]
    inside = d.inside(e, m)
    float_ = np.isin(kinds, ['boat', 'buoy'])
    _, y, _ = F.from_utm(e, m, d.ground(e, m))
    off = np.abs(s['y'] - y)[inside & ~float_]
    # on a baked road or pavement things stand on its surface, not on the terrain
    assert off.max() < 0.75 and np.quantile(off, 0.9) < 0.2, f'not on the ground: {off.max():.2f} m'
    need = np.array([[c if c is not None else -99 for c in CLEAR[i]] for i in head['pointKinds']])[s['kind']]
    wall = (kinds == 'street_lamp') & (s['variant'] == 3)
    # what stands beside a road must stand clear of the baked surface, everything else also of the mapped width
    beside = np.isin(kinds, BESIDE)
    assert ((d.road_gap(e, m)[0] >= need[:, 1] - 0.2) | beside).all(), 'on a carriageway'
    assert not Lanes(a).under(s['x'][beside & ~wall].astype(float), s['z'][beside & ~wall].astype(float)).any(), 'on a baked carriageway'
    assert ((d.wall_gap(e, m)[0] >= need[:, 0] - 0.2) | wall).all(), 'in a building'
    text = json.dumps(head) + (a.out / 'props.meta.json').read_text()
    assert 'apikey' not in text.lower() and '/home/' not in text
    log(f'check {area}: ok – {n} points, {head["lines"]} lines')


SOURCES = {
    'fanoe': [
        {'name': 'GeoDanmark', 'licence': 'CC BY 4.0', 'attribution': 'GeoDanmark / Klimadatastyrelsen', 'date': '2026-12-20'},
        {'name': 'Danmarks Højdemodel (DHM)', 'licence': 'CC BY 4.0', 'attribution': 'Klimadatastyrelsen', 'date': '2025-02-17'},
        {'name': 'GeoDanmark Ortofoto', 'licence': 'CC BY 4.0', 'attribution': 'GeoDanmark / Klimadatastyrelsen', 'date': '2026'},
        {'name': 'OpenStreetMap', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'}],
    'luebbecke': [
        {'name': 'ALKIS vereinfacht, DGM1, DOM1', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2026-10-12'},
        {'name': 'Landbedeckung NRW', 'licence': 'dl-de/by-2.0', 'attribution': 'Enthält modifizierte Copernicus Sentinel-2 Daten [2023], verarbeitet durch Geobasis NRW; dl-de/by-2-0 (www.govdata.de/dl-de/by-2-0); '
                                                                                 'https://www.wms.nrw.de/geobasis/wms_nw_landbedeckung', 'date': '2023'},
        {'name': 'Teilschläge (LWK NRW)', 'licence': 'dl-de/by-2.0', 'attribution': 'Land NRW, Abrufdatum 24.12.2026', 'date': '2026'},
        {'name': 'OpenStreetMap', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'}]}


def bake(area):
    d = Data(area)
    log('data read:', len(d.roads), 'roads,', len(d.bgeom), 'buildings,', len(d.junctions), 'junctions')
    P = Placer(d)
    for f in (lamps, signs, bus_stops, street_furniture, cabinets, manholes, playgrounds, power, wind, sea_marks, harbours, hunting_stands, flagpoles, cemeteries, places,
              fences_fanoe if d.dk else fences_luebbecke):
        n, m = len(P.p), len(P.lines)
        f(d, P)
        log(f'{f.__name__}: {len(P.p) - n} points, {len(P.lines) - m} lines')
    P.write({'sources': SOURCES[area]})
    return d


def main():
    import shapely.ops  # noqa: F401
    args = sys.argv[1:]
    if not args or args[0] not in config.AREAS:
        raise SystemExit(__doc__)
    area, what = args[0], args[1] if len(args) > 1 else 'all'
    if what == 'preview':
        return preview(area, args[2], args[3:])
    if what == 'boats':
        d = Data(area)
        (d.c / 'props/boats.json').unlink(missing_ok=True)
        return boats_from_photo(d)
    if what in ('all', 'bake'):
        bake(area)
    check(area)


if __name__ == '__main__':
    main()
