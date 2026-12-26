"""Step "roads": carriageways, pavements, kerbs, squares, parking, paths, rails → public/earth/<area>/roads/<cx>_<cz>.bin.gz, roads.meta.json,
for Fanø also ferry-route.json.

    python steps/roads.py <area> [bake]                          everything, then the self-check
    python steps/roads.py <area> check                           structural self-check of the written files
    python steps/roads.py <area> preview <dir> name=lon,lat[,size m] …   plan view of the written meshes

`roads_net` delivers the network: strokes with measured edges, heights and markings. Here it becomes one gap-free surface:

  1. settle     where two strokes meet, the lesser one bends its height profile to the plane of the more important one
  2. thin out   stations stay where the edge or the height needs them (4.5 cm / 1.8 cm on roads, 7 cm / 2.8 cm on paths)
  3. areas      per 512 m tile: junction corners, turning heads and bays (register polygon or fillet, minus the ribbons), pavements,
                squares and car parks, in cells of 4–8 m; heights run from the edge of the road into the terrain model
  4. ribbons    quads between the stations, minus everything more important on the same level
  5. rims       every free edge gets a kerb face, a sloping shoulder or a skirt; bridges get a body, a parapet and railings

Plan coordinates are those of `roads_net` (X east, Y north); heights are orthometric until `write`.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import date
from pathlib import Path

import numpy as np
import pyogrio
import shapely
import shapely.ops
from shapely import STRtree

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import roads_net as rn  # noqa: E402
from lp import config  # noqa: E402
from lp.bundle import read_bundle, write_bundle  # noqa: E402
from lp.geo import chunk_of  # noqa: E402

RISE = 0.03           # every surface lies this far above the terrain model
KERB = 0.10
KERB_W = 0.13
TILE = 512.0
PAINTED = 14          # material: painted metal (bridge railings)
YIELD, STOP = 7, 8    # markings across the mouth of a side road; v runs from the line's front edge, u from the left kerb seen towards the junction
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.1f} s]', *a, flush=True)


def smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def cross(a, b):
    return a[..., 0] * b[..., 1] - a[..., 1] * b[..., 0]


# --- 1. heights where strokes meet ----------------------------------------------------------------------------------

def priorities(net):
    """→ rank of each stroke for heights and for the plan (0 = most important)."""
    width = np.array([np.median((net.hi - net.lo)[a:b]) for a, b in zip(net.first[:-1], net.first[1:])])
    rank = np.array([np.median(net.rank[a:b]) for a, b in zip(net.first[:-1], net.first[1:])])
    length = np.diff(net.first)
    order = np.lexsort((-length, -np.round(width, 1), rank))
    plan = np.empty(len(order), int)
    plan[order] = np.arange(len(order))
    height = np.where(net.fam == 'rail', plan - len(plan), plan)      # a road follows the rails, but the rails lie in the road
    return height, plan


def ribbon_plane(net, j, p):
    """Height of the ribbon between the stations j and j + 1, continued beyond its edges, at the points p."""
    a, b = net.p[j], net.p[j + 1]
    d = b - a
    t = np.clip(((p - a) * d).sum(1) / np.maximum((d * d).sum(1), 1e-6), -.5, 1.5)
    n = net.n
    za = net.z[j] + net.c[j] * ((p - a) * n[j]).sum(1)
    zb = net.z[j + 1] + net.c[j + 1] * ((p - b) * n[j + 1]).sum(1)
    return za + (zb - za) * t


def raw_quads(net):
    """Quads between neighbouring stations and the index of their first station (tunnels excluded)."""
    n = net.n
    left, right = net.p + n * net.lo[:, None], net.p + n * net.hi[:, None]
    ok = np.ones(len(net.p), bool)
    ok[net.first[1:] - 1] = False
    j = np.flatnonzero(ok & ~net.hide & ~np.r_[net.hide[1:], True])
    q = shapely.polygons(np.stack([left[j], right[j], right[j + 1], left[j + 1]], 1))
    return q, j


def settle(net, prio):
    ids = net.ids()
    q, j = raw_quads(net)
    pts = shapely.points(net.p)
    a, b = STRtree(q).query(pts, 'intersects')
    b = j[b]
    ok = (prio[ids[b]] < prio[ids[a]]) & ~net.hide[a]
    a, b = a[ok], b[ok]
    o = np.lexsort((prio[ids[b]], a))
    a, b = a[o], b[o]
    a, k = np.unique(a, return_index=True)
    b = b[k]                                   # the most important ribbon below each station
    owner = ids[a]
    start, stop = np.searchsorted(owner, np.arange(len(net.first) - 1)), np.searchsorted(owner, np.arange(len(net.first) - 1), 'right')
    n = net.n
    net.extra['joined'] = np.zeros(len(net.p), bool)
    net.extra['mouth'] = []
    for s in np.argsort(prio):
        i0, i1 = start[s], stop[s]
        if i0 == i1:
            continue
        st, on = a[i0:i1], b[i0:i1]
        z = ribbon_plane(net, on, net.p[st])
        rail = net.fam[ids[on]] == 'rail'
        z = np.where(rail, z + .15, z)
        dz = z - net.z[st]
        same = np.abs(dz) < np.where((net.bridge[st] >= 0) != (net.bridge[on] >= 0), .6, 1.2)
        st, on, dz, z = st[same], on[same], dz[same], z[same]
        if len(st) == 0:
            continue
        net.extra['joined'][st] = True
        c = (ribbon_plane(net, on, net.p[st] + n[st]) - ribbon_plane(net, on, net.p[st] - n[st])) / 2
        dc = np.clip(c, -.09, .09) - net.c[st]
        i, e = np.arange(net.first[s], net.first[s + 1]), len(st)
        r = np.searchsorted(st, i)
        reach = 8 if net.fam[s] == 'path' else 18 if net.fam[s] == 'road' else 12
        lt, rt = np.clip(r - 1, 0, e - 1), np.clip(r, 0, e - 1)
        exact = st[rt] == i
        wl = np.where(r > 0, 1 - smooth(np.abs(net.s[i] - net.s[st[lt]]) / reach), 0)
        wr = np.where(r < e, 1 - smooth(np.abs(net.s[i] - net.s[st[rt]]) / reach), 0)
        wl, wr = np.where(exact, 0, wl), np.where(exact, 1, wr)
        tot = np.maximum(1, wl + wr)
        net.z[i] += (wl * dz[lt] + wr * dz[rt]) / tot
        net.c[i] += (wl * dc[lt] + wr * dc[rt]) / tot
        # mouths: the stroke leaves a marked major road here
        if net.fam[s] == 'road':
            inside = np.zeros(len(i), bool)
            inside[st - i[0]] = True
            major = np.zeros(len(i), int) - 1
            major[st - i[0]] = on
            for k in np.flatnonzero(inside[1:] != inside[:-1]):
                m = major[k] if inside[k] else major[k + 1]
                if net.rank[m] <= 2 and net.rank[i[k]] > net.rank[m] - 1 and net.mark[m] in (rn.DASHED, rn.COUNTRY, rn.SOLID):
                    net.extra['mouth'].append((s, i[0] + k, inside[k], m))
    return net


# --- 2. thinner strips ----------------------------------------------------------------------------------------------

class Strips:
    """The ribbons after thinning: knots with left / right edge points, their heights and what lies between a knot and the next one."""

    def __init__(self, net, prio):
        self.net, self.prio = net, prio
        n = net.n
        self.L, self.R = net.p + n * net.lo[:, None], net.p + n * net.hi[:, None]
        self.zL, self.zR = net.z + net.c * net.lo + RISE, net.z + net.c * net.hi + RISE
        f = np.column_stack([self.L, self.R, 2.5 * self.zL, 2.5 * self.zR])
        self.at = []            # per stroke: knot positions in fractional station numbers
        change = np.zeros(len(net.p), bool)
        for a in (net.mat, net.mark, net.hide, net.bridge):
            change[1:] |= a[1:] != a[:-1]
        for a, b, family in zip(net.first[:-1], net.first[1:], net.fam):
            self.at.append(self._thin(f[a:b], net.s[a:b], change[a:b], .045 if family in ('road', 'rail') else .07).astype(float) + a)

    @staticmethod
    def _thin(f, s, change, tol, longest=32.0):
        n = len(f)
        keep = change.copy()
        keep[0] = keep[-1] = True
        k = np.flatnonzero(keep)
        stack = list(zip(k[:-1], k[1:]))
        while stack:
            a, b = stack.pop()
            if b - a < 2:
                continue
            t = ((s[a + 1:b] - s[a]) / max(s[b] - s[a], 1e-6))[:, None]
            e = np.abs(f[a + 1:b] - (f[a] + (f[b] - f[a]) * t)).max(1)
            m = int(e.argmax())
            if e[m] > tol or s[b] - s[a] > longest:
                m = a + 1 + m if e[m] > tol else (a + b) // 2
                keep[m] = True
                stack += [(a, m), (m, b)]
        return np.flatnonzero(keep)

    def insert(self, stroke, at):
        """Additional knots on the existing chords."""
        a, b = self.net.first[stroke], self.net.first[stroke + 1] - 1
        at = np.asarray(at, float)
        self.at[stroke] = np.unique(np.round(np.r_[self.at[stroke], at[(at > a) & (at < b)]], 3))

    def freeze(self):
        """Edge points and heights of all knots; inserted knots lie exactly on the chords of the first set."""
        base = [np.array(k) for k in self.at] if not hasattr(self, 'base') else self.base
        self.base = base
        L, R, zl, zr, s, first = [], [], [], [], [], [0]
        for k, b in zip(self.at, base):
            i = b.astype(int)
            for out, src in ((L, self.L), (R, self.R)):
                out.append(np.column_stack([np.interp(k, b, src[i, 0]), np.interp(k, b, src[i, 1])]))
            for out, src in ((zl, self.zL), (zr, self.zR), (s, self.net.s)):
                out.append(np.interp(k, b, src[i]))
            first.append(first[-1] + len(k))
        self.kL, self.kR, self.kzL, self.kzR, self.ks = (np.concatenate(x) for x in (L, R, zl, zr, s))
        self.first = np.array(first)
        self.ids = np.repeat(np.arange(len(self.at)), np.diff(first))
        self.station = np.concatenate(self.at)
        i = np.floor(self.station + 1e-4).astype(int)
        ok = np.ones(len(i), bool)
        ok[self.first[1:] - 1] = False
        nxt = np.minimum(i + 1, len(self.net.p) - 1)
        hidden = self.net.hide[i] & self.net.hide[nxt]
        self.q = np.flatnonzero(ok & ~hidden)                    # quad k spans the knots q[k], q[k] + 1
        self.kmat, self.kmark = self.net.mat[i], self.net.mark[i]
        self.kbridge = np.where(self.net.bridge[i] >= 0, np.where(self.net.bridge[nxt] == self.net.bridge[i], self.net.bridge[i], -1), -1)
        q = self.q
        ring = np.stack([self.kL[q], self.kR[q], self.kR[q + 1], self.kL[q + 1]], 1)
        self.poly = shapely.polygons(ring)
        bad = ~shapely.is_valid(self.poly)                       # folded quads in tight bends
        self.poly[bad] = shapely.convex_hull(self.poly[bad])
        self.qs = self.ids[q]
        self.qfam = self.net.fam[self.qs]
        self.qbridge = self.kbridge[q] >= 0
        return self

    def params(self, k, p):
        """Points p in quad k → t along it (0 … 1, unclamped a little), u from the left edge, v, width, height."""
        a = self.q[k]
        A, B, C, D = self.kL[a], self.kR[a], self.kR[a + 1], self.kL[a + 1]
        ma, mb = (A + B) / 2, (C + D) / 2
        d = mb - ma
        L2 = np.maximum((d * d).sum(-1), 1e-6)
        # cross-sections are not perpendicular in bends: intersect with the left and the right edge direction
        t = ((p - ma) * d).sum(-1) / L2
        for _ in range(2):
            l, r = A + (D - A) * t[..., None], B + (C - B) * t[..., None]
            w = np.maximum(np.hypot(*(r - l).T).T, 1e-6)
            n = (r - l) / w[..., None]
            err = cross(n, p - l)                    # distance of p beyond the cross-section
            t = np.clip(t + err / np.sqrt(L2), -.6, 1.6)
        l, r = A + (D - A) * t[..., None], B + (C - B) * t[..., None]
        w = np.maximum(np.hypot(*(r - l).T).T, 1e-6)
        u = ((p - l) * (r - l)).sum(-1) / w
        zl, zr = self.kzL[a] + (self.kzL[a + 1] - self.kzL[a]) * t, self.kzR[a] + (self.kzR[a + 1] - self.kzR[a]) * t
        f = np.clip(u / w, -1.2, 2.2)
        return t, u, self.ks[a] + (self.ks[a + 1] - self.ks[a]) * t, w, zl + (zr - zl) * f


# --- 3. areas -------------------------------------------------------------------------------------------------------

def polygons(g):
    g = shapely.get_parts(g)
    g = shapely.get_parts(g[~shapely.is_empty(g)])
    return g[shapely.get_type_id(g) == 3]


def areal(g):
    """Only the polygons of a result: where outlines touch, GEOS also returns points and lines and then refuses to go on with them."""
    if g.geom_type in ('Polygon', 'MultiPolygon'):
        return g
    q = polygons(g)
    return shapely.multipolygons(q) if len(q) else shapely.Polygon()


def minus(a, b, grid_size=None):
    return areal(shapely.difference(a, b, grid_size=grid_size))


def common(a, b, grid_size=None):
    return areal(shapely.intersection(a, b, grid_size=grid_size))


def plus(a, b, grid_size=None):
    return areal(shapely.union(a, b, grid_size=grid_size))


def merged(g, grid_size=None):
    return areal(shapely.union_all(g, grid_size=grid_size))


def opened(g, r):
    """Without the slivers thinner than 2 r."""
    return common(shapely.buffer(shapely.buffer(g, -r, join_style='mitre'), r * 1.5, join_style='mitre'), g)


#: The square in front of the ferry in Nordby, which no register knows: slabs with a ring of cobbles, a strip of red cobbles along the lane
HARBOUR = (
    (rn.SLABS, [(142.5, 5548), (150, 5548.5), (164, 5534.8), (160, 5528), (146, 5507), (138, 5494), (136.5, 5496), (141, 5512), (141.5, 5535)]),
    (rn.COBBLES, [(150 + 4.2 * np.cos(a), 5527.5 + 4.2 * np.sin(a)) for a in np.linspace(0, 2 * np.pi, 24, endpoint=False)]),
    (rn.COBBLES, [(164, 5534.8), (167.5, 5533), (186, 5553.5), (184, 5556), (178, 5552), (170, 5546)]),
)


def square_areas(area, mp, net):
    """Squares and car parks: polygon, material, 'square' | 'parking'."""
    g = rn.read(area.cache() / 'osm.gpkg', 'areas', mp, columns=['highway', 'place', 'amenity', 'surface', 'tags'],
                where="highway IN ('pedestrian', 'footway', 'service', 'living_street') OR place = 'square' OR amenity = 'parking'")
    out = []
    for r in g.itertuples(index=False):
        tags = json.loads(r.tags) if isinstance(r.tags, str) else {}
        park = r.amenity == 'parking'
        if park and tags.get('parking', 'surface') not in ('surface', 'street_side', 'lane') or not park and r.place != 'square' and not isinstance(r.highway, str):
            continue
        if tags.get('indoor') == 'yes' or tags.get('layer', '0').startswith('-') or tags.get('location') == 'underground':
            continue
        s = r.surface if isinstance(r.surface, str) else None
        mat = rn.SURFACE.get(s, rn.WORN if park and area.id == 'fanoe' else rn.CLINKER)
        if park and s is None and area.id == 'fanoe':
            mat = rn.WORN
        out += [(p, mat, 'parking' if park else 'square') for p in polygons(shapely.make_valid(r.geometry)) if p.area > 25]
    if area.id == 'luebbecke':
        have = STRtree([o[0] for o in out])
        for key, kind in (('pedestrian_zone', 'square'), ('parking', 'parking')):
            for p in polygons(shapely.make_valid(net.extra[key])):
                i = have.query(p, 'intersects')
                rest = shapely.difference(p, shapely.union_all([out[k][0] for k in i])) if len(i) else p
                out += [(x, rn.CLINKER, kind) for x in polygons(opened(rest, .5)) if x.area > 25]
    else:
        # the surveyed car parks: closed cells between their outlines and the road edges
        lines = net.extra['parking_lines']
        cells = polygons(shapely.polygonize([shapely.unary_union(np.concatenate([lines, net.extra['edges'][STRtree(net.extra['edges']).query(shapely.union_all(lines), 'dwithin', distance=1)]]), grid_size=.01)]))
        near = np.unique(STRtree(cells).query(lines, 'dwithin', distance=.05)[1])
        have = shapely.union_all([o[0] for o in out if o[2] == 'parking']) if out else shapely.Polygon()
        for p in cells[near]:
            if 60 < p.area < 6000 and shapely.intersection(p, have).area < .3 * p.area and p.area / p.length > 1.2:
                out.append((p, rn.WORN, 'parking'))
    if area.id == 'fanoe':
        out += [(shapely.Polygon(p), mat, 'square') for mat, p in HARBOUR]
        lots = shapely.polygons([shapely.linearrings(ring) for ring in rn.CHIPPINGS[area.id]])
        out = [o for o in out if not shapely.contains(lots, shapely.point_on_surface(o[0])).any()] + [(p, rn.GRAVEL, 'square') for p in lots]
    # nothing on top of itself: smaller areas win over the larger ones around them
    out.sort(key=lambda o: o[0].area)
    tree, res = STRtree([o[0] for o in out]), []
    for i, (p, mat, kind) in enumerate(out):
        inner = [out[k][0] for k in tree.query(p, 'intersects') if k < i]
        for x in polygons(shapely.difference(p, shapely.union_all(inner)) if inner else p):
            if x.area > 6:
                res.append((x, mat, kind))
    return res


def sidewalks(area, strips):
    """Pavements that only OpenStreetMap knows (Fanø): bands beside the carriageway."""
    net = strips.net
    if area.id != 'fanoe':
        return np.zeros(0, object)
    out = []
    axes = {}
    for k in np.flatnonzero((strips.qfam == 'road') & ~strips.qbridge):
        a = strips.q[k]
        i = int(strips.station[a] + 1e-4)
        w = net.ways[net.way[i]]
        side = w.get('sidewalk')
        if side not in ('both', 'left', 'right') and not (w.get('island') and net.town[i] and net.rank[i] <= 2):
            continue
        way = net.way[i]
        if way not in axes:
            axes[way] = w['xy'][-1] - w['xy'][0]
        forward = net.t[i] @ axes[way] >= 0
        sides = {'left': (0,), 'right': (1,)}.get(side, (0, 1))
        for sgn in sides:
            left = (sgn == 0) == forward
            e0, e1 = (strips.kL[a], strips.kL[a + 1]) if left else (strips.kR[a], strips.kR[a + 1])
            o0, o1 = (strips.kR[a], strips.kR[a + 1]) if left else (strips.kL[a], strips.kL[a + 1])
            u0, u1 = (e0 - o0) / max(np.hypot(*(e0 - o0)), .1), (e1 - o1) / max(np.hypot(*(e1 - o1)), .1)
            out.append(shapely.Polygon([e0, e1, e1 + u1 * 1.5, e0 + u0 * 1.5]).buffer(.02, join_style='mitre'))
    return np.array(out, object)


class Heights:
    """Heights of the areas between and beside the ribbons."""

    def __init__(self, strips, dem):
        self.s, self.dem = strips, dem
        self.k = np.flatnonzero((strips.qfam == 'road') & ~strips.qbridge)
        self.tree = STRtree(strips.poly[self.k])

    def ground(self, p):
        o = np.array([[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2], [.8, .8], [-.8, .8], [.8, -.8], [-.8, -.8]])
        h = self.dem((p[:, None] + o).reshape(-1, 2)).reshape(-1, 9)
        return h.mean(1) + RISE, h[:, 0]

    def road(self, p, reach=8.0):
        """→ height of the road planes around p (NaN = none), distance to the nearest one."""
        pts = shapely.points(p)
        i, j = self.tree.query(pts, 'dwithin', distance=reach)
        k = self.k[j]
        d = shapely.distance(pts[i], self.s.poly[k])
        z = self.s.params(k, p[i])[4]
        w = (1 - np.minimum(d / reach, 1)**2)**2 / (d * d + 1e-6)**1.5
        den = np.bincount(i, w, len(p))
        near = np.full(len(p), np.inf)
        np.minimum.at(near, i, d)
        with np.errstate(invalid='ignore', divide='ignore'):
            return np.bincount(i, w * z, len(p)) / den, near


def grid_cells(polys, size):
    """Cuts polygons into cells of a grid → cells, index of their polygon."""
    if len(polys) == 0:
        return np.zeros(0, object), np.zeros(0, int)
    b = shapely.bounds(polys)
    cells, owner = [], []
    for k, (x0, y0, x1, y1) in enumerate(np.floor(b / size).astype(int)):
        x, y = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        x, y = x.ravel() * size, y.ravel() * size
        if len(x) == 1:
            cells.append(np.array([polys[k]], object))
        else:
            shapely.prepare(polys[k])
            box = shapely.box(x, y, x + size, y + size)
            box = box[shapely.intersects(polys[k], box)]
            whole = shapely.contains_properly(polys[k], box)
            box[~whole] = shapely.intersection(box[~whole], polys[k])
            cells.append(box)
        owner.append(np.full(len(cells[-1]), k))
    cells, owner = np.concatenate(cells), np.concatenate(owner)
    parts, i = shapely.get_parts(cells, return_index=True)
    parts, j = shapely.get_parts(parts, return_index=True)
    ok = (shapely.get_type_id(parts) == 3) & (shapely.area(parts) > 2e-4)
    return parts[ok], owner[i[j[ok]]]


def build_areas(area, mp, strips, heights, dropped):
    """→ list of (cells, material per cell, kind) in plan, without heights."""
    net = strips.net
    road = np.flatnonzero((strips.qfam == 'road') & ~strips.qbridge)
    road_tree = STRtree(strips.poly[road])
    reg = net.polys[net.pkind == 'road']
    pav = net.polys[net.pkind == 'pavement']
    pav = np.concatenate([pav, sidewalks(area, strips)])
    if area.id == 'luebbecke':
        pav = np.concatenate([pav, sealed_verges(area, mp, net)])
    squares = square_areas(area, mp, net)
    log(len(reg), 'road polygons,', len(pav), 'pavements,', len(squares), 'squares and car parks')
    trees = [STRtree(x) for x in (reg, pav, [s[0] for s in squares], net.extra['buildings'])]
    x0, y0, x1, y1 = net.extra['box']
    r = 3.0 if area.id == 'luebbecke' else 4.5
    out = {'fill': [], 'kerb': [], 'pavement': [], 'square': [], 'parking': []}
    for ty in np.arange(np.floor(y0 / TILE), np.ceil(y1 / TILE)):
        for tx in np.arange(np.floor(x0 / TILE), np.ceil(x1 / TILE)):
            core = shapely.box(tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE)
            wide = shapely.buffer(core, 24, join_style='mitre')
            i = road_tree.query(wide, 'intersects')
            sq = [k for k in trees[2].query(wide, 'intersects')]
            if len(i) == 0 and not sq:
                continue
            C = merged(strips.poly[road[i]], grid_size=.001)
            P = common(merged(pav[trees[1].query(wide, 'intersects')], grid_size=.001), wide)
            G = common(merged(reg[trees[0].query(wide, 'intersects')], grid_size=.001), wide)
            H = merged(net.extra['buildings'][trees[3].query(wide, 'intersects')], grid_size=.001)
            P = minus(P, G)
            left = opened(minus(G, C), .12)
            corner = shapely.buffer(shapely.buffer(plus(C, left), r, quad_segs=6), -r, quad_segs=6)
            corner = opened(minus(corner, merged([C, left, P, H])), .05)
            corner = merged([q for q in polygons(corner) if .15 < q.area < 90])
            fill = merged([left, corner], grid_size=.001)
            C1 = plus(C, fill, grid_size=.001)
            both = plus(C1, P)
            shut = shapely.buffer(shapely.buffer(both, .35, join_style='mitre'), -.35, join_style='mitre')
            P1 = common(minus(plus(shut, P), C1), shapely.buffer(P, .6))
            P1 = minus(opened(minus(P1, H), .15), C1, grid_size=.001)
            K = common(P1, shapely.buffer(C1, KERB_W, quad_segs=2), grid_size=.001)
            P2 = minus(P1, K, grid_size=.001)
            for name, g, size in (('fill', fill, 4.0), ('kerb', K, 8.0), ('pavement', P2, 8.0)):
                c, _ = grid_cells(polygons(common(g, core, grid_size=.001)), size)
                out[name].append((c, np.zeros(len(c), np.uint8)))
            taken = plus(C1, P1)
            for k in sq:
                g, mat, kind = squares[k]
                g = minus(opened(minus(g, plus(taken, H)), .2), taken, grid_size=.001)
                c, _ = grid_cells(polygons(common(g, core, grid_size=.001)), 8.0 if kind == 'parking' else 5.0)
                out[kind].append((c, np.full(len(c), mat, np.uint8)))
    return {k: (np.concatenate([c for c, _ in v]), np.concatenate([m for _, m in v])) if v else (np.zeros(0, object), np.zeros(0, np.uint8)) for k, v in out.items()}


def sealed_verges(area, mp, net):
    """Verges of the cadastre in the towns that are paved according to the land cover: pavements too."""
    g = rn.read(area.cache() / 'alkis.gpkg', 'Nutzung', mp, columns=['nutzart', 'bez'], where="nutzart = 'Straßenverkehr' AND bez LIKE 'Begleit%'")
    geo = polygons(shapely.make_valid(g.geometry.values))
    geo = geo[2 * shapely.area(geo) / shapely.length(geo) < 5]
    lc = rn.Raster(area.cache() / 'landcover_1m.tif', mp)
    lc.a = np.round(lc.a)
    keep = np.zeros(len(geo), bool)
    for i, q in enumerate(geo):
        x0, y0, x1, y1 = q.bounds
        x, y = np.meshgrid(np.arange(x0, x1, 1.0) + .5, np.arange(y0, y1, 1.0) + .5)
        p = np.column_stack([x.ravel(), y.ravel()])
        p = p[shapely.contains_xy(q, p[:, 0], p[:, 1])]
        if len(p):
            keep[i] = np.isin(rn._nearest(lc, p), (1, 2)).mean() > .6
    return geo[keep]


# --- 4. triangles ---------------------------------------------------------------------------------------------------

class Soup:
    """Triangles: plan position, height, texture coordinates … per corner; material, marking and level per triangle."""

    def __init__(self):
        self.parts = []

    def add(self, xy, z, u, v, w, mat, mark, edge=None, normal=None, kind='top'):
        n = len(xy)
        if n == 0:
            return
        full = lambda a, t: np.broadcast_to(np.asarray(a, t).reshape(-1, 1) if np.ndim(a) == 1 else np.asarray(a, t), (n, 3))
        e = np.zeros((n, 3, 4), np.uint8) if edge is None else np.round(np.clip(edge, 0, 1) * 255).astype(np.uint8)
        # NaN = the smooth normal of the top surface at that point
        nn = np.full((n, 3, 3), np.nan, np.float32) if normal is None else np.broadcast_to(normal if np.ndim(normal) == 3 else np.reshape(normal, (-1, 1, 3)), (n, 3, 3))
        self.parts.append((np.asarray(xy, float), np.asarray(z, np.float32), full(u, np.float32), full(v, np.float32), full(w, np.float32), np.broadcast_to(np.asarray(mat, np.uint8), n).copy(),
                           np.broadcast_to(np.asarray(mark, np.uint8), n).copy(), e, nn.astype(np.float32), np.full(n, kind == 'top')))

    def done(self):
        self.xy, self.z, self.u, self.v, self.w, self.mat, self.mark, self.edge, self.normal, self.top = (np.concatenate([p[i] for p in self.parts]) for i in range(10))
        self.parts = [(self.xy, self.z, self.u, self.v, self.w, self.mat, self.mark, self.edge, self.normal, self.top)]
        return self


def triangulate(polys):
    """→ (n, 3, 2) corners counter-clockwise in plan, index of the polygon."""
    if len(polys) == 0:
        return np.zeros((0, 3, 2)), np.zeros(0, int)
    n = shapely.get_num_coordinates(polys)
    simple = (n == 4) | (n == 5) & (shapely.get_num_interior_rings(polys) == 0) & (np.abs(shapely.area(shapely.convex_hull(polys)) - shapely.area(polys)) < 1e-5)
    xy, own = [], []
    for m in (4, 5):
        k = np.flatnonzero(simple & (n == m))
        c = shapely.get_coordinates(polys[k]).reshape(-1, m, 2)
        for t in ((0, 1, 2), (0, 2, 3))[:m - 3]:
            xy.append(c[:, t])
            own.append(k)
    k = np.flatnonzero(~simple)
    t, i = shapely.get_parts(shapely.constrained_delaunay_triangles(polys[k]), return_index=True)
    xy.append(shapely.get_coordinates(t).reshape(-1, 4, 2)[:, :3])
    own.append(k[i])
    xy, own = np.concatenate(xy), np.concatenate(own)
    a = cross(xy[:, 1] - xy[:, 0], xy[:, 2] - xy[:, 0])
    xy[a < 0] = xy[a < 0][:, ::-1]
    # the triangles of a polygon next to each other
    o = np.argsort(own, kind='stable')
    o = o[np.abs(a[o]) > 2e-4]
    return xy[o], own[o]


def subtract(polys, others, pairs):
    """polys minus the union of their partners; pairs = (index into polys, index into others)."""
    a, b = pairs
    o = np.argsort(a, kind='stable')
    a, b = a[o], b[o]
    k, start = np.unique(a, return_index=True)
    stop = np.r_[start[1:], len(a)]
    out = polys.copy()
    for i, s, e in zip(k, start, stop):
        out[i] = shapely.difference(polys[i], others[b[s]] if e - s == 1 else shapely.union_all(others[b[s:e]]))
    return out, k


def ribbons(strips, cells, cell_z, soup, openness):
    """Quads of all strokes minus what is more important. Rails are handled separately."""
    s, prio = strips, strips.prio
    q = s.poly
    a, b = STRtree(q).query(q, 'intersects')
    ok = (s.qs[a] != s.qs[b]) & (prio[s.qs[b]] < prio[s.qs[a]])
    a, b = a[ok], b[ok]
    x = shapely.intersection(q[a], q[b])
    ok = shapely.area(x) > 1e-5
    a, b, x = a[ok], b[ok], x[ok]
    c = shapely.get_coordinates(shapely.centroid(x))
    dz = s.params(a, c)[4] - s.params(b, c)[4]
    ok = np.abs(dz) < np.where(s.qbridge[a] != s.qbridge[b], .7, 1.2)
    a, b = a[ok], b[ok]
    # soft ways end at pavements, squares and junction corners
    soft = np.flatnonzero((s.qfam != 'road') & ~s.qbridge)
    i, j = STRtree(cells).query(q[soft], 'intersects')
    others = np.concatenate([q, cells])
    out, cut = subtract(q, others, (np.r_[a, soft[i]], np.r_[b, j + len(q)]))
    changed = np.zeros(len(q), bool)
    changed[cut] = True
    parts, own = shapely.get_parts(out, return_index=True)
    ok = (shapely.get_type_id(parts) == 3) & (shapely.area(parts) > .004)
    parts, own = parts[ok], own[ok]
    # scraps on the far side of a crossing: pieces of a stroke that hang together but are tiny
    keep = np.ones(len(parts), bool)
    stroke = s.qs[own]
    for k in np.unique(stroke[changed[own]]):
        m = np.flatnonzero(stroke == k)
        if len(m) > 400:
            continue
        whole = shapely.get_parts(shapely.union_all(shapely.buffer(parts[m], .01)))
        small = whole[shapely.area(whole) < np.maximum(1.2, .25 * np.median(net_width(s, k)))]
        if len(small) and len(whole) > 1:
            h = STRtree(small).query(parts[m], 'intersects')[0]
            keep[m[h]] = False
    parts, own = parts[keep], own[keep]
    rail = s.qfam[own] == 'rail'
    xy, i = triangulate(parts[~rail])
    k = own[~rail][i]
    _, u, v, w, z = s.params(np.repeat(k, 3), xy.reshape(-1, 2))
    u = np.clip(u, 0, w)
    z = z.reshape(-1, 3)
    # exactly the height of the surface they were cut from
    i0, j0 = STRtree(q).query(shapely.points(xy.reshape(-1, 2)[np.repeat(changed[k], 3)]), 'dwithin', distance=.004)
    if len(i0):
        at = np.flatnonzero(np.repeat(changed[k], 3))[i0]
        me = np.repeat(s.qs[k], 3)[at]
        better = (prio[s.qs[j0]] < prio[me]) & (s.qfam[j0] != 'rail')
        at, j0 = at[better], j0[better]
        flat = z.ravel()
        zz = s.params(j0, xy.reshape(-1, 2)[at])[4]
        near = np.abs(zz - flat[at]) < .35
        o = np.lexsort((-prio[s.qs[j0[near]]], at[near]))
        flat[at[near][o]] = zz[near][o]
        z = flat.reshape(-1, 3)
    kq = s.q[k]
    e = openness(np.repeat(k, 3), s.params(np.repeat(k, 3), xy.reshape(-1, 2))[0]).reshape(-1, 3, 4)
    mark = s.kmark[kq].copy()
    w = w.reshape(-1, 3)
    u, v = u.reshape(-1, 3), v.reshape(-1, 3)
    line = np.isin(mark, (YIELD, STOP))
    if line.any():
        flip = s.kflip[kq] & line
        u = np.where(flip[:, None], w - u, u)
        lo, hi = s.ks[kq][:, None], s.ks[kq + 1][:, None]
        v = np.where(line[:, None], np.where(s.kflip[kq][:, None], v - lo, hi - v), v)
    soup.add(xy, z, u, v, w, s.kmat[kq], mark, e)
    return parts[rail], own[rail]


def net_width(s, k):
    a, b = s.first[k], s.first[k + 1]
    return np.hypot(*(s.kR[a:b] - s.kL[a:b]).T)


class Openness:
    """What lies beyond the left and the right edge of the ribbons: open ground, a raised kerb, or another surface.
    Sampled along the chords; knots are inserted where it changes, values sit on the knots."""

    def __init__(self, strips, areas):
        s = self.s = strips
        k = np.flatnonzero(s.qfam != 'rail')
        n = np.maximum(1, np.ceil((s.ks[s.q[k] + 1] - s.ks[s.q[k]]) / 1.5)).astype(int)
        own = np.repeat(k, n)
        t = (np.arange(n.sum()) - np.repeat(np.r_[0, np.cumsum(n)[:-1]], n) + .5) / np.repeat(n, n)
        a = s.q[own]
        l, r = s.kL[a] + (s.kL[a + 1] - s.kL[a]) * t[:, None], s.kR[a] + (s.kR[a + 1] - s.kR[a]) * t[:, None]
        d = (r - l) / np.maximum(np.hypot(*(r - l).T), .05)[:, None]
        z = s.kzL[a], s.kzR[a]
        raised = STRtree(np.concatenate([areas['kerb'][0], areas['pavement'][0]]))
        flat = STRtree(np.concatenate([areas[x][0] for x in ('fill', 'square', 'parking')]))
        ribbon = STRtree(s.poly)
        state = []
        for side, (p, zz) in enumerate(((l - d * .08, z[0]), (r + d * .08, z[1]))):
            pts = shapely.points(p)
            st = np.zeros(len(p), int)                   # 0 open, 1 kerb, 2 another surface
            i, j = ribbon.query(pts, 'intersects')
            ok = (s.qs[j] != s.qs[own[i]]) & (s.qfam[j] != 'rail')
            i, j = i[ok], j[ok]
            ok = np.abs(s.params(j, p[i])[4] - zz[i]) < 1.2
            st[i[ok]] = 2
            st[flat.query(pts, 'intersects')[0]] = 2
            hit = raised.query(pts, 'intersects')[0]
            st[hit[st[hit] == 0]] = 1
            st[s.qbridge[own] & (st == 0)] = 1
            state.append(st)
        self.own, self.t, self.state = own, t, np.stack(state, 1)
        # knots at the changes
        same = (own[1:] == own[:-1]) & (self.state[1:] != self.state[:-1]).any(1)
        extra = {}
        for m in np.flatnonzero(same):
            a = s.q[own[m]]
            f0, f1 = s.station[a], s.station[a + 1]
            for x in (t[m], t[m + 1]):
                extra.setdefault(s.qs[own[m]], []).append(f0 + (f1 - f0) * x)
        self.samples = (s.station[s.q[own]] + (s.station[s.q[own] + 1] - s.station[s.q[own]]) * t, s.qs[own])
        for stroke, at in extra.items():
            s.insert(stroke, at)
        s.freeze()
        # value of a knot: the nearest sample of its stroke
        self.value = np.zeros((len(s.station), 4), np.float32)
        pos = self.samples[0]
        i = np.clip(np.searchsorted(pos, s.station), 1, len(pos) - 1)
        i = np.where(np.abs(pos[i - 1] - s.station) <= np.abs(pos[i] - s.station), i - 1, i)
        ok = self.samples[1][i] == s.ids
        for side in (0, 1):
            self.value[ok, side] = self.state[i[ok], side] == 0
            self.value[ok, 2 + side] = self.state[i[ok], side] == 1

    def __call__(self, k, t):
        a = self.s.q[k]
        t = np.clip(t, 0, 1)[:, None]
        return self.value[a] * (1 - t) + self.value[a + 1] * t


def add_areas(area, strips, areas, heights, dropped, soup):
    """Heights, texture coordinates and triangles of the cells."""
    s = strips
    k_road = np.flatnonzero((s.qfam == 'road') & ~s.qbridge)
    tree = STRtree(s.poly[k_road])
    drop_tree = STRtree(shapely.points(dropped[:, :2])) if len(dropped) else None
    # the strips of the roads, to which the areas are welded
    ribbon_xy, ribbon_z = (np.concatenate([part[q] for part in soup.parts]) for q in (0, 1))
    ribbons = STRtree(shapely.polygons(ribbon_xy))
    # in blocks: a town has several hundred thousand cells
    size = 60000
    blocks = [(kind, slice(a, a + size)) for kind in ('fill', 'kerb', 'pavement', 'square', 'parking') for a in range(0, len(areas[kind][0]), size)]
    for kind, block in blocks:
        cells, mat = (x[block] for x in areas[kind])
        xy, i = triangulate(cells)
        p = xy.reshape(-1, 2)
        up, inv = np.unique(np.round(p, 4), axis=0, return_inverse=True)
        zr, d = heights.road(up)
        zg, zc = heights.ground(up)
        zr = np.where(np.isfinite(zr), zr, zg)
        if kind in ('kerb', 'pavement'):
            h = np.full(len(up), KERB)
            if drop_tree is not None:
                a, b = drop_tree.query(shapely.points(up), 'dwithin', distance=5)
                x = smooth((shapely.distance(shapely.points(up[a]), shapely.points(dropped[b, :2])) - dropped[b, 2]) / 1.3)
                np.minimum.at(h, a, .02 + (KERB - .02) * x)
            f = smooth(d / 1.8)
            z = (zr + h) * (1 - f) + (zg + .01) * f
            z = np.where(d > .3, np.maximum(z, zc + .02), z)
        else:
            # (one rule for all of them: where two meet there must be no step)
            f = smooth((d - 1.0) / 9.0)
            z = zr * (1 - f) + zg * f
            z = np.maximum(z, np.where(d > .3, zc + .015, -99))
            # corners on the edge of a road take its height: no step between a street and the yard beside it
            a, b = ribbons.query(shapely.points(up), 'dwithin', distance=.004)
            T, q = ribbon_xy[b], up[a]
            det = cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
            b1 = cross(q - T[:, 0], T[:, 2] - T[:, 0]) / det
            b2 = cross(T[:, 1] - T[:, 0], q - T[:, 0]) / det
            edge = ribbon_z[b, 0] * (1 - b1 - b2) + ribbon_z[b, 1] * b1 + ribbon_z[b, 2] * b2
            ok = np.isfinite(edge) & (np.abs(edge - z[a]) < .15)
            n = np.bincount(a[ok], minlength=len(up))
            z = np.where(n > 0, np.bincount(a[ok], edge[ok], len(up)) / np.maximum(n, 1), z)
        # texture coordinates along the nearest road, or along the long side of the area
        c = shapely.get_coordinates(shapely.centroid(cells))
        near = np.full(len(cells), -1)
        (a, b), dist = tree.query_nearest(shapely.points(c), max_distance={'fill': 30, 'kerb': 12, 'pavement': 12, 'square': 4, 'parking': 9}[kind], return_distance=True, all_matches=False)
        near[a] = k_road[b]
        if kind == 'square':
            near[:] = -1
        u, v = p[:, 0].copy(), -p[:, 1]
        own = near[np.repeat(i, 3)]
        has = own >= 0
        if has.any():
            # the best quad of that stroke for every corner (the neighbours of the cell's nearest quad)
            best, bd = own[has].copy(), np.full(has.sum(), np.inf)
            pp, ref = p[has], own[has]
            for o in range(-3, 4):
                cand = np.clip(ref + o, 0, len(s.poly) - 1)
                ok = s.qs[cand] == s.qs[ref]
                t = s.params(cand, pp)[0]
                e = np.where(ok, np.abs(t - .5), np.inf)
                better = e < bd - 1e-6
                best[better], bd[better] = cand[better], e[better]
            _, uu, vv, w, _ = s.params(best, pp)
            left = uu < w / 2
            if kind in ('kerb', 'pavement', 'parking'):
                uu = np.where(left, -uu, uu - w)          # distance from the kerb
            u[has], v[has] = uu, vv
        rot = np.flatnonzero(~has)
        if kind in ('square', 'parking') and len(rot):
            # the long side of the whole area gives the direction
            group = shapely.get_parts(shapely.union_all(shapely.buffer(cells[near < 0], .02)))
            r = shapely.get_coordinates(shapely.minimum_rotated_rectangle(group)).reshape(-1, 5, 2)
            e = r[:, 1:3] - r[:, :2]
            e = e[np.arange(len(r)), np.argmax(np.hypot(e[..., 0], e[..., 1]), 1)]
            a, b = STRtree(group).query(shapely.points(c), 'intersects')
            ang = np.zeros(len(cells))
            ang[a] = np.arctan2(e[b, 1], e[b, 0])
            t = ang[np.repeat(i, 3)][rot]
            x, y = p[rot, 0], p[rot, 1]
            u[rot], v[rot] = -np.sin(t) * x + np.cos(t) * y, np.cos(t) * x + np.sin(t) * y
        if kind in ('fill', 'kerb', 'pavement'):
            base = np.where(near >= 0, s.kmat[s.q[np.maximum(near, 0)]], rn.WORN)
            if kind == 'fill':
                mat = np.where(np.isin(base, (rn.ZEBRA,)), rn.WORN, base)
            elif kind == 'kerb':
                mat = np.full(len(cells), rn.KERB)
            else:
                mat = np.where(np.isin(base, (rn.CLINKER, rn.COBBLES)), rn.CLINKER, rn.SLABS)
        mark = np.where(near >= 0, rn.BAYS, 0)[i] if kind == 'parking' else 0
        w = np.where(own.reshape(-1, 3) >= 0, 5.0, 0) if kind == 'parking' else 0.0
        soup.add(xy, z[inv].reshape(-1, 3), u.reshape(-1, 3), v.reshape(-1, 3), w, mat[i], mark)


# --- 5. rims, bridges, rails ----------------------------------------------------------------------------------------

def rims(soup, strips):
    """Kerb faces, shoulders and skirts along all free edges of the top surfaces."""
    n = len(soup.xy)
    key = np.round(soup.xy * 500).astype(np.int64)
    key = key[..., 0] * (1 << 32) + key[..., 1]
    tri = np.arange(n)
    ea, eb = key[:, [0, 1, 2]].ravel(), key[:, [1, 2, 0]].ravel()
    t = np.repeat(tri, 3)
    c = np.tile([0, 1, 2], n)
    lo, hi = np.minimum(ea, eb), np.maximum(ea, eb)
    o = np.lexsort((hi, lo))
    same = (lo[o][1:] == lo[o][:-1]) & (hi[o][1:] == hi[o][:-1])
    single = ~(np.r_[False, same] | np.r_[same, False])
    e = np.sort(o[single])                                              # along the strokes again
    t, c = t[e], c[e]
    c1 = (c + 1) % 3
    A, B = soup.xy[t, c], soup.xy[t, c1]
    zA, zB = soup.z[t, c], soup.z[t, c1]
    d = B - A
    L = np.hypot(*d.T)
    ok = L > .02
    t, c, c1, A, B, zA, zB, d, L = (x[ok] for x in (t, c, c1, A, B, zA, zB, d, L))
    out = np.column_stack([d[:, 1], -d[:, 0]]) / L[:, None]            # the triangle is counter-clockwise: outside is on the right
    mid = (A + B) / 2 + out * .03
    tops = shapely.polygons(soup.xy)
    i, j = STRtree(tops).query(shapely.points(mid), 'intersects')
    T = soup.xy[j]
    det = cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    b1 = cross(mid[i] - T[:, 0], T[:, 2] - T[:, 0]) / det
    b2 = cross(T[:, 1] - T[:, 0], mid[i] - T[:, 0]) / det
    zz = soup.z[j, 0] * (1 - b1 - b2) + soup.z[j, 1] * b1 + soup.z[j, 2] * b2
    zm = (zA + zB) / 2
    ok = np.abs(zz - zm[i]) < .6
    other = np.full(len(t), np.nan)
    o = np.argsort(zz[ok])
    other[i[ok][o]] = zz[ok][o]                                         # the highest one counts
    free = np.isnan(other)
    step = ~free & (zm - other > .012)
    bridge = soup.bridge[t]
    mat = soup.mat[t]
    # faces between two surfaces
    k = np.flatnonzero(step & ~bridge)
    depth = (zm - other)[k] + .03
    wall(soup, A[k], B[k], zA[k], zB[k], depth, np.where(np.isin(mat[k], (rn.SLABS, rn.CLINKER)), rn.KERB, mat[k]))
    # open ground: hard edges go straight down, loose ones slope away
    k = np.flatnonzero(free & ~bridge)
    loose = ~np.isin(mat[k], (rn.SLABS, rn.KERB, rn.CLINKER, rn.CONCRETE, rn.WOOD))
    h = k[~loose]
    wall(soup, A[h], B[h], zA[h], zB[h], np.full(len(h), .35), np.where(mat[h] == rn.SLABS, rn.KERB, mat[h]))
    k = k[loose]
    pts, inv = np.unique(np.round(np.concatenate([A[k], B[k]]) * 500).astype(np.int64), axis=0, return_inverse=True)
    acc = np.zeros((len(pts), 2))
    np.add.at(acc, inv, np.concatenate([out[k], out[k]]))
    acc /= np.maximum(np.hypot(*acc.T), .2)[:, None]
    nA, nB = acc[inv[:len(k)]], acc[inv[len(k):]]
    A2, B2 = A[k] + nA * .22, B[k] + nB * .22
    q = np.stack([A[k], A2, B2, B[k]], 1)
    zq = np.stack([zA[k], zA[k] - .35, zB[k] - .35, zB[k]], 1)
    ua, ub, va, vb, wa, wb = (x[t[k], j[k]] for x in (soup.u, soup.v, soup.w) for j in (c, c1))
    ea, eb = soup.edge[t[k], c[k]] / 255, soup.edge[t[k], c1[k]] / 255
    # rolled off: the upper corners share the vertices of the surface
    nrm = np.full((len(k), 4, 3), np.nan)
    for corner, a in ((1, nA), (2, nB)):
        nrm[:, corner] = np.column_stack([a * .8, np.full(len(k), .6)])
    for f in ((0, 1, 2), (0, 2, 3)):
        U, V, W, E = (np.stack([a, a, b, b], 1) for a, b in ((ua, ub), (va, vb), (wa, wb), (ea, eb)))
        f = list(f)
        soup.add(q[:, f], zq[:, f], U[:, f], V[:, f], W[:, f], mat[k], soup.mark[t[k]], E[:, f], nrm[:, f], 'side')
    log(f'{len(e)} rim edges: {step.sum()} faces, {free.sum()} open')


def wall(soup, A, B, zA, zB, depth, mat):
    """Vertical faces below the edges A → B, seen from their right-hand side."""
    if len(A) == 0:
        return
    d = B - A
    L = np.hypot(*d.T)
    n = np.column_stack([d[:, 1] / L, -d[:, 0] / L, np.zeros(len(A))])
    q = np.stack([A, A, B, B], 1)
    z = np.stack([zA, zA - depth, zB - depth, zB], 1)
    along = (A * d).sum(1) / L
    U = np.stack([0 * depth, depth, depth, 0 * depth], 1)
    V = np.stack([along, along, along + L, along + L], 1)
    for f in ([0, 1, 2], [0, 2, 3]):
        soup.add(q[:, f], z[:, f], U[:, f], V[:, f], 0.0, mat, 0, None, n, 'side')


def sweep(soup, path, z, side, section, mat, closed_ends=False):
    """Extrudes a cross-section [(offset, height) …] along a line; `side` = unit vectors of the offset direction."""
    P = [path + side * o for o, _ in section]
    Z = [z + h for _, h in section]
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(path, axis=0).T))]
    run = 0
    for a in range(len(section) - 1):
        w = np.hypot(section[a + 1][0] - section[a][0], section[a + 1][1] - section[a][1])
        q = np.stack([P[a][:-1], P[a + 1][:-1], P[a + 1][1:], P[a][1:]], 1)
        zq = np.stack([Z[a][:-1], Z[a + 1][:-1], Z[a + 1][1:], Z[a][1:]], 1)
        e1 = np.column_stack([q[:, 1] - q[:, 0], zq[:, 1] - zq[:, 0]])
        e2 = np.column_stack([q[:, 3] - q[:, 0], zq[:, 3] - zq[:, 0]])
        n = np.cross(e1, e2)
        n /= np.maximum(np.linalg.norm(n, axis=1), 1e-9)[:, None]
        U = np.stack([run + 0 * s[1:], run + w + 0 * s[1:], run + w + 0 * s[1:], run + 0 * s[1:]], 1)
        V = np.stack([s[:-1], s[:-1], s[1:], s[1:]], 1)
        for f in ([0, 1, 2], [0, 2, 3]):
            soup.add(q[:, f], zq[:, f], U[:, f], V[:, f], 0.0, mat, 0, None, n, 'side')
        run += w


def resample(path, z, step):
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(path, axis=0).T))]
    n = max(1, int(round(s[-1] / step)))
    t = np.linspace(0, s[-1], n + 1)
    return np.column_stack([np.interp(t, s, path[:, 0]), np.interp(t, s, path[:, 1])]), np.interp(t, s, z)


def bridges(strips, soup):
    """Body, kerb beam and railing of every bridge."""
    s, count = strips, 0
    for b in np.unique(s.kbridge[s.kbridge >= 0]):
        q = np.flatnonzero((s.kbridge == b) & np.isin(np.arange(len(s.kbridge)), s.q))
        for run in np.split(q, np.flatnonzero(np.diff(q) > 1) + 1):
            k = np.r_[run, run[-1] + 1]
            if s.ks[k[-1]] - s.ks[k[0]] < 3 or s.net.fam[s.ids[k[0]]] == 'rail':
                continue
            count += 1
            fam = s.net.fam[s.ids[k[0]]]
            wood = s.kmat[k[0]] == rn.WOOD
            body = .22 if fam == 'path' else .9
            beam, lift = (.12, .04) if fam == 'path' else (.35, .16)
            m = rn.WOOD if wood else rn.CONCRETE
            for E, O, z in ((s.kL[k], s.kR[k], s.kzL[k]), (s.kR[k], s.kL[k], s.kzR[k])):
                side = (E - O) / np.maximum(np.hypot(*(E - O).T), .1)[:, None]
                # the sweep's faces look to the left of its direction when offsets grow to the right: walk so that faces look outside
                sec = [(0, -.02), (0, lift), (beam, lift), (beam, -body), (-.6, -body)]
                left = cross(E[-1] - E[0], side[0]) > 0
                p, zz, sd = (E[::-1], z[::-1], side[::-1]) if left else (E, z, side)
                sweep(soup, p, zz, sd, sec, m)
                # railing
                rp, rz = resample(p + sd * beam * .5, zz + lift, 2.0)
                d = np.gradient(rp, axis=0)
                d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
                nn = np.column_stack([d[:, 1], -d[:, 0]])
                top = 1.05
                r = .03
                for h in (top, top * .62, top * .28):
                    sweep(soup, rp, rz + h, nn, [(-r, -r), (-r, r), (r, r), (r, -r), (-r, -r)], m if wood else PAINTED)
                for f, g in ((d, nn), (nn, -d), (-d, -nn), (-nn, d)):
                    a, bb = rp + f * r - g * r, rp + f * r + g * r
                    wall(soup, a, bb, rz + top, rz + top, np.full(len(rp), top), m if wood else PAINTED)
            # underside
            q4 = np.stack([s.kL[run], s.kL[run + 1], s.kR[run + 1], s.kR[run]], 1)
            z4 = np.stack([s.kzL[run], s.kzL[run + 1], s.kzR[run + 1], s.kzR[run]], 1) - body
            for f in ([0, 1, 2], [0, 2, 3]):
                soup.add(q4[:, f], z4[:, f], q4[:, f, 0], q4[:, f, 1], 0.0, m, 0, None, np.array([0, 0, -1.0]), 'side')
    return count


def rails(area, strips, parts, own, soup):
    """Ballast bed, sleepers and two rails."""
    s, net = strips, strips.net
    xy, i = triangulate(parts)
    k = own[i]
    _, u, v, w, z = s.params(np.repeat(k, 3), xy.reshape(-1, 2))
    soup.add(xy, z.reshape(-1, 3), u.reshape(-1, 3), v.reshape(-1, 3), w.reshape(-1, 3), rn.BALLAST, 0)
    blocked = STRtree(s.poly[(s.qfam == 'road') & ~s.qbridge])
    sleepers = 0
    for r in np.flatnonzero(net.fam == 'rail'):
        a, b = s.first[r], s.first[r + 1]
        st = s.station[a:b]
        vis = ~net.hide[np.floor(st + 1e-4).astype(int)]
        for run in np.split(np.arange(b - a), np.flatnonzero(np.diff(vis.astype(int))) + 1):
            if not vis[run[0]] or len(run) < 2:
                continue
            axis = (s.kL[a:b][run] + s.kR[a:b][run]) / 2
            zz = (s.kzL[a:b][run] + s.kzR[a:b][run]) / 2
            d = np.gradient(axis, axis=0)
            d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
            nn = np.column_stack([d[:, 1], -d[:, 0]])
            for o in (-.7525, .7525):
                sweep(soup, axis + nn * o, zz, nn, [(-.06, .02), (-.036, .05), (-.036, .155), (.036, .155), (.036, .05), (.06, .02)], rn.RAIL)
            p, ps = resample(axis, zz, .6)
            if area.id == 'fanoe' and len(p) > 4:
                continue                                    # Esbjerg is only seen from the other shore
            free = np.ones(len(p), bool)
            free[blocked.query(shapely.points(p), 'intersects')[0]] = False
            p, ps = p[free], ps[free]
            if len(p) < 2:
                continue
            d = np.column_stack([np.interp(np.arange(len(p)), np.linspace(0, len(p) - 1, len(d)), d[:, c]) for c in (0, 1)])
            j = np.clip(np.searchsorted(np.arange(len(p)), np.arange(len(p))), 1, len(p) - 1)
            t = p[j] - p[j - 1]
            t = t / np.maximum(np.hypot(*t.T), 1e-6)[:, None]
            n = np.column_stack([t[:, 1], -t[:, 0]])
            c = [p - t * .13 - n * 1.3, p - t * .13 + n * 1.3, p + t * .13 + n * 1.3, p + t * .13 - n * 1.3]
            top = ps + .035
            for f in ([0, 1, 2], [0, 2, 3]):
                q = np.stack([c[x] for x in f], 1)
                U = np.broadcast_to(np.array([0, 2.6, 2.6, 0])[f], (len(p), 3))
                V = np.broadcast_to(np.array([0, 0, .26, .26])[f], (len(p), 3))
                soup.add(q, np.repeat(top[:, None], 3, 1), U, V, 0.0, rn.SLEEPER, 0, None, np.array([0, 0, 1.0]), 'side')
            for x, y in ((1, 2), (3, 0)):                   # the long sides
                wall(soup, c[x], c[y], top, top, np.full(len(p), .07), rn.SLEEPER)
            sleepers += len(p)
    return sleepers


def stairs(strips):
    """Mapped steps: which strokes are stairs."""
    net = strips.net
    st = np.array([w['cls'] == 'steps' for w in net.ways])[net.way]
    return np.array([st[a:b].mean() > .5 for a, b in zip(net.first[:-1], net.first[1:])])


def add_stairs(strips, which, soup):
    s, n = strips, 0
    for k in np.flatnonzero(which):
        a, b = s.first[k], s.first[k + 1]
        L, R = s.kL[a:b], s.kR[a:b]
        zz = (s.kzL[a:b] + s.kzR[a:b]) / 2
        t = s.ks[a:b]
        rise = abs(zz[-1] - zz[0])
        if t[-1] < 1.5:
            continue
        steps = max(1, int(round(rise / .16)))
        steps = min(steps, max(1, int(t[-1] / .28)))
        at = np.linspace(0, t[-1], steps + 1)
        f = lambda A, x: np.column_stack([np.interp(x, t, A[:, 0]), np.interp(x, t, A[:, 1])])
        if zz[-1] < zz[0]:
            L, R, zz, t = R[::-1], L[::-1], zz[::-1], t[-1] - t[::-1]
        h = np.linspace(zz[0], zz[-1], steps + 1)[1:]
        l0, r0, l1, r1 = f(L, at[:-1]), f(R, at[:-1]), f(L, at[1:]), f(R, at[1:])
        for c, zc in (((l0, r0, r1), h), ((l0, r1, l1), h)):
            q = np.stack(c, 1)
            soup.add(q, np.repeat(zc[:, None], 3, 1), q[..., 0], q[..., 1], 0.0, rn.CONCRETE, 0, None, np.array([0, 0, 1.0]), 'side')
        wall(soup, l0, r0, h, h, np.full(steps, .3), rn.CONCRETE)
        wall(soup, r0, r1, h, h, np.full(steps, .6), rn.CONCRETE)
        wall(soup, l1, l0, h, h, np.full(steps, .6), rn.CONCRETE)
        n += steps
    return n


# --- output ---------------------------------------------------------------------------------------------------------

SCALE = (128, 128, 128, 64, 64, 64)                # steps per metre of px, py, pz, pu, pv, pw


def planes(d, n):
    """Integers split into n planes of bytes (low ones first), which compress better than the numbers."""
    return np.concatenate([(d >> (8 * k) & 255).astype(np.uint8) for k in range(n)])


def save_chunk(path, rows, idx, tops):
    """rows: px, py, pz, pu, pv, pw (integers), normal × 3, material, marking, edge × 4. Every vertex is stored as the difference to the corner
    that stands before its first use in the index: mostly a neighbour, for a shoulder the edge that it falls from."""
    code = idx.ravel()
    fresh = np.r_[0, np.maximum.accumulate(code)[:-1] + 1]                     # vertices are numbered in the order of their first use
    back = fresh - code
    before = code[np.maximum(np.flatnonzero(back == 0) - 1, 0)]
    d = rows - rows[before]
    d[0] = rows[0]
    return write_bundle(path, {'version': 3, 'vertices': len(rows), 'triangles': len(idx), 'tops': tops, 'scale': SCALE}, {
        'place': np.concatenate([planes(d[:, i], 3) for i in range(6)]), 'look': np.concatenate([planes(d[:, i], 1) for i in range(6, 15)]),
        'index': planes(back, 3)})


def load_chunk(path):
    """→ head, {px … pw, pn (n × 3), pMat, pMark, pEdge (n × 4), index (triangles × 3)}"""
    head, s = read_bundle(path)
    n, m = head['vertices'], head['triangles'] * 3
    back = s['index'].reshape(3, m).astype(np.int64)
    back = back[0] + (back[1] << 8) + (back[2] << 16)
    index = np.cumsum(back == 0) - (back == 0) - back
    place = s['place'].reshape(6, 3, n).astype(np.int64)
    d = np.column_stack([*(place[:, 0] + (place[:, 1] << 8) + (place[:, 2] << 16)), *s['look'].reshape(9, n).astype(np.int64)]).tolist()
    before = index[np.maximum(np.flatnonzero(back == 0) - 1, 0)].tolist()
    for i in range(1, n):
        d[i] = [a + b for a, b in zip(d[i], d[before[i]])]
    d = np.array(d, np.int64)
    wrap = lambda a, bits: (a + (1 << bits - 1)) % (1 << bits) - (1 << bits - 1)
    out = {k: wrap(d[:, i], 24) / head['scale'][i] for i, k in enumerate(('px', 'py', 'pz', 'pu', 'pv', 'pw'))}
    look = (d[:, 6:] & 255).astype(np.uint8)
    out |= {'pn': wrap(d[:, 6:9], 8), 'pMat': look[:, 3], 'pMark': look[:, 4], 'pEdge': look[:, 5:]}
    out['index'] = index.reshape(-1, 3)
    return head, out


def write(area, mp, soup, stats, extra_meta):
    s = soup
    n = len(s.xy)

    def points(t):
        lon, lat = mp.frame.to_lonlat(s.xy[t, :, 0].ravel(), -s.xy[t, :, 1].ravel())
        return np.column_stack(mp.frame.from_lonlat(lon, lat, s.z[t].ravel().astype(float))).reshape(-1, 3, 3)

    # smooth normals over the tops, flat ones on the sides
    smooth_at = np.isnan(s.normal[:, :, 2])
    t = np.flatnonzero(smooth_at.any(1))
    P = points(t)
    fn = np.where(s.top[t, None], np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), 0).astype(np.float32)
    key = np.round(P * 100).astype(np.int64).reshape(-1, 3)
    del P
    key = (key[:, 0] + 2**20) * 2**42 + (key[:, 2] + 2**20) * 2**21 + key[:, 1] // 3
    _, inv = np.unique(key, return_inverse=True)
    acc = np.column_stack([np.bincount(inv, np.repeat(fn[:, i], 3)) for i in range(3)])
    N = np.stack([s.normal[..., 0], s.normal[..., 2], -s.normal[..., 1]], -1)
    N[smooth_at] = acc[inv][smooth_at[t].ravel()]
    del key, inv, acc, fn
    N /= np.maximum(np.linalg.norm(N, axis=2), 1e-9)[..., None]
    N[N[..., 1] ** 2 + N[..., 0] ** 2 + N[..., 2] ** 2 < .5] = (0, 1, 0)
    N = np.clip(np.round(N * 127), -127, 127).astype(np.int8)
    lon, lat = mp.frame.to_lonlat(s.xy[..., 0].mean(1), -s.xy[..., 1].mean(1))
    x, _, z = mp.frame.from_lonlat(lon, lat, s.z.mean(1).astype(float))
    cx, cz = chunk_of(x, z, area.chunk)
    out = area.out / 'roads'
    out.mkdir(exist_ok=True)
    for old in out.glob('*'):
        old.unlink()
    order = np.lexsort((s.mat, ~s.top, cz, cx))
    code = cx[order] * 4096 + cz[order]
    cuts = np.r_[0, np.flatnonzero(np.diff(code)) + 1, n]
    names, total = [], {'bytes': 0, 'vertices': 0, 'triangles': 0, 'largestTriangles': 0}
    for a, b in zip(cuts[:-1], cuts[1:]):
        t = order[a:b]
        X, Z = int(cx[t[0]]), int(cz[t[0]])
        p = points(t).reshape(-1, 3) - [X * area.chunk, 0, Z * area.chunk]
        u, v, w = s.u[t].ravel(), s.v[t].ravel(), s.w[t].ravel()
        world = np.repeat(s.w[t].max(1) == 0, 3) & np.repeat(s.top[t] | smooth_at[t].any(1), 3)
        # keep the texture coordinates small: shift by whole metres of the largest pattern
        v = v - np.repeat(np.floor(v.reshape(-1, 3).min(1) / 1024) * 1024, 3)
        u = np.where(world, u - np.repeat(np.floor(u.reshape(-1, 3).min(1) / 1024) * 1024, 3), u)
        q = lambda a, f: np.round(np.asarray(a, float) * f).astype(np.int64)
        nn = N[t].reshape(-1, 3)
        edge = s.edge[t].reshape(-1, 4).astype(np.int64)
        mat, mark = np.repeat(s.mat[t], 3), np.repeat(s.mark[t], 3)
        rows = np.column_stack([q(p, SCALE[0]), q(np.column_stack([u, v, w]), SCALE[3]), nn, mat, mark, edge])
        rows, idx = np.unique(rows, axis=0, return_inverse=True)
        idx = idx.reshape(-1, 3)
        ok = (idx[:, 0] != idx[:, 1]) & (idx[:, 1] != idx[:, 2]) & (idx[:, 0] != idx[:, 2])
        idx, tops = idx[ok], int(s.top[t][ok].sum())
        # vertices in the order of their first use: small differences compress and draw better
        used, first, idx = np.unique(idx, return_index=True, return_inverse=True)
        o = np.argsort(first)
        rank = np.empty(len(o), int)
        rank[o] = np.arange(len(o))
        rows, idx = rows[used[o]], rank[idx.reshape(-1, 3)]
        size = save_chunk(out / f'{X}_{Z}.bin.gz', rows, idx, tops)
        names.append(f'{X}_{Z}')
        total['bytes'] += size
        total['vertices'] += len(rows)
        total['triangles'] += len(idx)
        total['largestTriangles'] = max(total['largestTriangles'], len(idx))
    (out / 'index.json').write_text(json.dumps({'chunks': names, 'count': total['triangles']}))
    stats.update(total, chunks=len(names))
    meta = {'product': 'roads', 'created': date.today().isoformat(), 'sources': SOURCES[area.id], 'stats': stats, **extra_meta}
    (area.out / 'roads.meta.json').write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    log(f'{len(names)} chunks,', total)


SOURCES = {
    'fanoe': [
        {'name': 'GeoDanmark', 'licence': 'CC BY 4.0', 'attribution': 'GeoDanmark / Klimadatastyrelsen', 'date': '2026-12-20'},
        {'name': 'Danmarks Højdemodel (DHM)', 'licence': 'CC BY 4.0', 'attribution': 'Klimadatastyrelsen', 'date': '2025-02-17'},
        {'name': 'OpenStreetMap', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'}],
    'luebbecke': [
        {'name': 'ALKIS vereinfacht, DGM1, DOM1', 'licence': 'dl-de/zero-2.0', 'attribution': '© Geobasis NRW', 'date': '2026-10-12'},
        {'name': 'Landbedeckung NRW', 'licence': 'dl-de/by-2.0', 'attribution': 'Enthält modifizierte Copernicus Sentinel-2 Daten [2023], verarbeitet durch Geobasis NRW; '
         'dl-de/by-2-0 (www.govdata.de/dl-de/by-2-0); https://www.wms.nrw.de/geobasis/wms_nw_landbedeckung', 'date': '2023'},
        {'name': 'OpenStreetMap', 'licence': 'ODbL 1.0', 'attribution': '© OpenStreetMap contributors', 'date': '2026-12-24'}]}


def ferry(area, mp):
    """Centre line of the ferry Nordby – Esbjerg and its two berths."""
    g = rn.read(area.cache() / 'osm.gpkg', 'lines', mp, columns=['name', 'tags'])
    t = [json.loads(x) if isinstance(x, str) else {} for x in g.tags]
    pick = [q for q, x, name in zip(g.geometry.values, t, g.name) if x.get('route') == 'ferry' and 'sbjerg' in f"{name} {x.get('name', '')} {x.get('to', '')} {x.get('from', '')}"]
    pick = pick or [q for q, x in zip(g.geometry.values, t) if x.get('route') == 'ferry']
    line = shapely.ops.linemerge([shapely.force_2d(q) for q in pick]) if len(pick) > 1 else shapely.force_2d(pick[0])
    if line.geom_type != 'LineString':
        line = max(line.geoms, key=lambda q: q.length)
    xy = shapely.get_coordinates(line)
    if xy[0][0] > xy[-1][0]:                         # Nordby is in the west
        xy = xy[::-1]
    curve = rn.smooth_curve(xy, 2.0)
    s = np.r_[0, np.cumsum(np.hypot(*np.diff(curve, axis=0).T))]
    n = int(s[-1] // 20) + 1
    at = np.linspace(0, s[-1], n + 1)
    p = np.column_stack([np.interp(at, s, curve[:, 0]), -np.interp(at, s, curve[:, 1])])
    # heading: compass direction of the bow when the ship lies at the berth and leaves it
    head = lambda d: round(float(np.degrees(np.arctan2(d[0], -d[1])) % 360), 1)
    route = {'product': 'ferry-route', 'name': 'Nordby – Esbjerg', 'length': round(float(s[-1]), 1), 'points': [[round(float(a), 1), round(float(b), 1)] for a, b in p],
             'berths': [{'name': 'Nordby', 'x': round(float(p[0][0]), 1), 'z': round(float(p[0][1]), 1), 'heading': head(p[2] - p[0])},
                        {'name': 'Esbjerg', 'x': round(float(p[-1][0]), 1), 'z': round(float(p[-1][1]), 1), 'heading': head(p[-3] - p[-1])}],
             'sources': SOURCES['fanoe'][-1:]}
    (area.out / 'ferry-route.json').write_text(json.dumps(route, ensure_ascii=False))
    log(f'ferry route: {len(p)} points, {s[-1]:.0f} m, berths', route['berths'])


def mouths(net, strips):
    """Give-way lines where a side road meets a marked major road: knots in front of the junction, `kflip` = the junction lies at the start."""
    out, seen = [], set()
    for stroke, k, inside, major in net.extra['mouth']:
        if (stroke, k) in seen or net.fam[stroke] != 'road' or net.mat[k] in (rn.GRAVEL, rn.DIRT, rn.GRASS) or net.hi[k] - net.lo[k] < 3.4:
            continue
        seen.add((stroke, k))
        # where exactly does the axis cross the edge of the major road?
        a, b = net.p[k], net.p[k + 1]
        off = [(x - net.p[major]) @ net.n[major] for x in (a, b)]
        edge = net.hi[major] if max(off) > net.hi[major] else net.lo[major]
        f = np.clip((edge - off[0]) / (off[1] - off[0]) if abs(off[1] - off[0]) > .05 else .5, 0, 1)
        d = 1 if inside else -1                      # direction away from the junction in stations
        p0 = k + f + d * .3 / rn.STEP
        p1 = p0 + d * .55 / rn.STEP
        lo, hi = net.first[stroke] + .1, net.first[stroke + 1] - 1.1
        if min(p0, p1) < lo or max(p0, p1) > hi:
            continue
        strips.insert(stroke, [p0, p1])
        out.append((stroke, min(p0, p1), max(p0, p1), d > 0))
    return out


def bake(area_id):
    area = config.area(area_id)
    net, mp = rn.load(area, log)
    height, plan = priorities(net)
    settle(net, height)
    log(net.extra['joined'].sum(), 'stations on a more important ribbon,', len(net.extra['mouth']), 'mouths')
    strips = Strips(net, plan)
    lines = mouths(net, strips)
    strips.base = [np.array(k) for k in (np.unique(np.r_[np.floor(k), np.ceil(k)]) for k in strips.at)]
    strips.freeze()
    log(len(strips.station), 'knots of', len(net.p), 'stations;', len(lines), 'give-way lines')
    dem = rn.Raster(area.cache() / 'dem_1m.tif', mp)
    heights = Heights(strips, dem)
    # where soft ways and crossings enter the carriageway the kerb is lowered: x, y, half width
    ids = net.ids()
    joined = net.extra['joined']
    j = np.flatnonzero((joined[1:] != joined[:-1]) & (ids[1:] == ids[:-1]) & (net.fam[ids[1:]] != 'rail'))
    j = j[net.fam[ids[j]] != 'road']
    dropped = np.column_stack([(net.p[j] + net.p[j + 1]) / 2, (net.hi - net.lo)[j] / 2 + .2])
    z = np.flatnonzero(net.mark == rn.ZEBRA)
    for off in (net.lo, net.hi):
        dropped = np.concatenate([dropped, np.column_stack([net.p[z] + net.n[z] * off[z, None], np.full(len(z), 1.6)])])
    areas = build_areas(area, mp, strips, heights, dropped)
    log({k: len(v[0]) for k, v in areas.items()}, 'cells')
    openness = Openness(strips, areas)
    strips.kflip = np.zeros(len(strips.station), bool)
    for stroke, a, b, flip in lines:
        k = np.arange(strips.first[stroke], strips.first[stroke + 1])
        k = k[(strips.station[k] > a - .02) & (strips.station[k] < b - .02)]
        strips.kmark[k], strips.kflip[k] = YIELD, flip
    soup = Soup()
    cells = np.concatenate([v[0] for v in areas.values()])
    is_stairs = stairs(strips)
    rail, rail_own = ribbons(strips, cells, None, soup, openness)
    # stairs are built step by step, their ribbon goes
    st = np.flatnonzero(is_stairs)
    log('ribbons done')
    soup.done()
    if len(st):
        c = soup.xy.mean(1)
        hit = STRtree(strips.poly[np.isin(strips.qs, st)]).query(shapely.points(c), 'intersects')[0]
        gone = np.zeros(len(c), bool)
        gone[hit] = True
        gone &= soup.mat == rn.CONCRETE
        soup.parts = [tuple(p[~gone[:len(p)]] for p in (soup.xy, soup.z, soup.u, soup.v, soup.w, soup.mat, soup.mark, soup.edge, soup.normal, soup.top))]
    add_areas(area, strips, areas, heights, dropped, soup)
    sleepers = rails(area, strips, rail, rail_own, soup)
    soup.done()
    tops = Soup()
    k = np.flatnonzero(soup.top)
    tops.parts = [tuple(p[k] for p in (soup.xy, soup.z, soup.u, soup.v, soup.w, soup.mat, soup.mark, soup.edge, soup.normal, soup.top))]
    sides = tuple(p[~soup.top] for p in (soup.xy, soup.z, soup.u, soup.v, soup.w, soup.mat, soup.mark, soup.edge, soup.normal, soup.top))
    tops.done()
    del soup
    c = shapely.points(tops.xy.mean(1))
    on = np.zeros(len(c), bool)
    if strips.qbridge.any():
        kb = np.flatnonzero(strips.qbridge)
        i, m = STRtree(strips.poly[kb]).query(c, 'intersects')
        zb = strips.params(kb[m], tops.xy.mean(1)[i])[4]
        on[i[np.abs(zb - tops.z.mean(1)[i]) < .5]] = True
    tops.bridge = on
    # open rims of the areas: 1 at the free edge, 0 inside
    rims(tops, strips)
    tops.parts.append(sides)
    n_bridges = bridges(strips, tops)
    n_steps = add_stairs(strips, is_stairs, tops)
    tops.done()
    mark_area_rims(tops)
    log(n_bridges, 'bridges,', sleepers, 'sleepers,', n_steps, 'steps')
    length = {f: round(float(np.sum(np.diff(net.s)[(ids[1:] == ids[:-1]) & (net.fam[ids[1:]] == f)])) / 1000, 1) for f in ('road', 'drive', 'track', 'path', 'rail')}
    write(area, mp, tops, {'kilometres': length, 'bridges': n_bridges, 'giveWayLines': len(lines), 'zebraCrossings': int(net.extra['zebra'])}, {})
    if area_id == 'fanoe':
        ferry(area, mp)


def mark_area_rims(soup):
    """Corners of area triangles (width 0) that lie on a sloping shoulder are open: pEdge.x = 1."""
    side = ~soup.top & np.isnan(soup.normal[:, :, 2]).any(1)
    key = lambda p: (np.round(p[..., 0] * 200).astype(np.int64) << 32) + np.round(p[..., 1] * 200).astype(np.int64)
    rim = np.unique(key(soup.xy[side].reshape(-1, 2)))
    area = np.flatnonzero(soup.top & (soup.w.max(1) == 0))
    k = key(soup.xy[area])
    i = np.clip(np.searchsorted(rim, k), 0, len(rim) - 1)
    soup.edge = soup.edge.copy()
    soup.edge[area, :, 0] = (rim[i] == k) * 255


# --- check and preview ----------------------------------------------------------------------------------------------

def load_all(area):
    for p in sorted((area.out / 'roads').glob('*.bin.gz')):
        cx, cz = (int(v) for v in p.name.split('.')[0].split('_'))
        yield cx, cz, *load_chunk(p)


def check(area_id):
    area = config.area(area_id)
    mp = rn.Map(area)
    index = json.loads((area.out / 'roads/index.json').read_text())
    dem = rn.Raster(area.cache() / 'dem_1m.tif', mp)
    names, count, down, low, tested, worst = [], 0, 0, 0, 0, 0.0
    for cx, cz, head, s in load_all(area):
        n = head['vertices']
        names.append(f'{cx}_{cz}')
        count += head['triangles']
        assert all(len(s[k]) == n for k in ('px', 'py', 'pz', 'pu', 'pv', 'pw', 'pMat', 'pMark')) and s['pn'].shape == (n, 3) and s['pEdge'].shape == (n, 4)
        assert len(s['index']) == head['triangles'] and s['index'].max() == n - 1 and s['index'].min() == 0
        assert all(np.isfinite(s[k]).all() for k in ('px', 'py', 'pz', 'pu', 'pv', 'pw')) and s['pMat'].max() <= PAINTED and s['pMark'].max() <= STOP
        x, z = s['px'] + cx * area.chunk, s['pz'] + cz * area.chunk
        assert (s['px'] > -40).all() and (s['px'] < area.chunk + 40).all()
        t = s['index']
        p = np.column_stack([x, s['py'], z])
        nrm = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
        area2 = np.linalg.norm(nrm, axis=1)
        vn = s['pn'] / 127
        assert np.abs(np.linalg.norm(vn, axis=1) - 1).max() < .03
        down += int(((nrm * vn[t].mean(1)).sum(1) < -.2 * area2).sum())
        # the surface stands above the terrain
        top = np.flatnonzero((vn[t][:, :, 1].min(1) > .85) & (area2 > .3))
        c = p[t[top]].mean(1)
        lon, lat = mp.frame.to_lonlat(c[:, 0], c[:, 2])
        g = dem(np.column_stack([c[:, 0], -c[:, 2]]))
        y = mp.frame.from_lonlat(lon, lat, g)[1]
        d = c[:, 1] - y
        low += int((d < -.06).sum())
        tested += len(d)
        worst = min(worst, float(d.min(initial=0)))
    assert sorted(names) == sorted(index['chunks']) and count == index['count']
    text = (area.out / 'roads.meta.json').read_text()
    assert 'apikey' not in text.lower() and '/home/' not in text
    log(f'check {area_id}: {len(names)} chunks, {count} triangles, {down} wound against their normal, {low} of {tested} centres more than 6 cm under the terrain (worst {worst:.2f} m)')
    assert down < 1e-3 * count and low < .03 * tested


COLORS = np.array([[96, 96, 100], [120, 120, 122], [190, 190, 190], [170, 110, 90], [120, 100, 90], [200, 180, 140], [150, 120, 80], [255, 255, 255], [210, 210, 215],
                   [110, 90, 80], [40, 40, 255], [60, 40, 30], [160, 110, 60], [110, 160, 90], [0, 200, 200]], np.uint8)


def preview(area_id, folder, spots):
    import cv2
    area = config.area(area_id)
    mp = rn.Map(area)
    for spot in spots:
        name, rest = spot.split('=')
        lon, lat, *size = (float(v) for v in rest.split(','))
        size = size[0] if size else 120.0
        x0, _, z0 = (float(v) for v in mp.frame.from_lonlat(lon, lat))
        px = 1400
        img = np.full((px, px, 3), (70, 95, 70), np.uint8)
        for cx, cz, _, s in load_all(area):
            if abs((cx + .5) * area.chunk - x0) > area.chunk / 2 + size or abs((cz + .5) * area.chunk - z0) > area.chunk / 2 + size:
                continue
            t = s['index']
            p = np.column_stack([(s['px'] + cx * area.chunk - x0) / size + .5, (s['pz'] + cz * area.chunk - z0) / size + .5]) * px
            q = p[t]
            vis = ((q.max(1) > 0) & (q.min(1) < px)).all(1)
            order = np.flatnonzero(vis)
            order = order[np.argsort(s['py'][t[order]].mean(1))]
            for k in order:
                v0 = t[k, 0]
                c = COLORS[s['pMat'][v0]].astype(float)
                if s['pMark'][v0]:
                    c = c * .6 + np.array([[0, 0, 0], [0, 255, 255], [0, 160, 255], [0, 255, 0], [255, 255, 255], [255, 80, 80], [255, 0, 255], [0, 0, 255], [0, 0, 160]][s['pMark'][v0]]) * .4
                c = c * (.55 + .45 * max(0.0, s['pn'][v0, 1] / 127))
                e = s['pEdge'][t[k]].max(0)
                poly = np.round(q[k] * 16).astype(np.int32)
                cv2.fillConvexPoly(img, poly, c.tolist(), cv2.LINE_AA, 4)
                cv2.polylines(img, [poly], True, (c * (.75 if e[:2].max() < 200 else .5)).tolist(), 1, cv2.LINE_AA, 4)
        Path(folder).mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(Path(folder) / f'{name}.jpg'), img, [1, 85])


def main():
    args = sys.argv[1:]
    if not args or args[0] not in config.AREAS:
        raise SystemExit(__doc__)
    what = args[1] if len(args) > 1 else 'bake'
    if what == 'preview':
        return preview(args[0], args[2], args[3:])
    if what == 'bake':
        bake(args[0])
    check(args[0])


if __name__ == '__main__':
    main()
