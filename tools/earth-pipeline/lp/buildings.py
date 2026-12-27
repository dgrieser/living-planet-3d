"""Geometry kernel for LoD2 buildings: merged planar surfaces, party walls, proven outward orientation, and the chunk writer.

All geometry is in projected metres (E, N, H) relative to the building origin until `Chunks.add` turns it into the area frame.

A *surface* is { kind, n (unit outward normal), rings [(k, 3) …], area }: planar, first ring outer and counter-clockwise seen
from outside, holes clockwise. Kinds as in PRODUCTS.md: 0 wall · 1 pitched roof · 2 flat roof · 3 party wall.
"""
from __future__ import annotations

import numpy as np
import shapely
from shapely.geometry import MultiPolygon, Polygon
from shapely.geometry import box as rect

WALL, PITCHED, FLAT, PARTY = 0, 1, 2, 3
SKIRT = 0.5          # walls reach this far below the lowest terrain
UNIT = 0.02          # vertex quantum of the product
FLAT_NZ = np.cos(np.radians(4.0))


def newell(p):
    """Area vector of a ring: direction by the right-hand rule, length = area."""
    d = p - p[0]
    x, y, z = d.T
    a, b, c = np.concatenate([d[1:], d[:1]]).T
    return np.array([y @ c - z @ b, z @ a - x @ c, x @ b - y @ a]) / 2


def polygons(g, min_area=0.02, min_width=0.04):
    """The solid parts of any shapely geometry, without slivers."""
    if g is None or g.is_empty:
        return []
    parts = [g] if isinstance(g, Polygon) else [p for q in getattr(g, 'geoms', []) for p in polygons(q, 0, 0)]
    return [p for p in parts if p.area > min_area and not (min_width and p.buffer(-min_width / 2, join_style='mitre').is_empty)]


def areal(g):
    """Any geometry → its valid polygonal part only."""
    if not g.is_valid:
        g = shapely.make_valid(g)
    if not isinstance(g, (Polygon, MultiPolygon)):
        g = shapely.union_all(polygons(g, 1e-4, 0) or [Polygon()])
    return g


def _basis(n):
    """Right-handed in-plane axes (u horizontal, v up) with u × v = n."""
    h = np.hypot(n[0], n[1])
    u = np.array([-n[1] / h, n[0] / h, 0.0]) if h > 1e-6 else np.array([1.0, 0.0, 0.0])
    return u, np.cross(n, u)


class Plane:
    pts = None                                  # original vertices of the merged surfaces

    def __init__(self, n, p):
        self.n = n / np.linalg.norm(n)
        self.u, self.v = _basis(self.n)
        self.o = self.n * (self.n @ p)          # foot of the origin: stable for merging

    def to2(self, p):
        d = p - self.o
        return np.column_stack([d @ self.u, d @ self.v])

    def to3(self, q):
        q = np.asarray(q)
        return self.o + q[:, :1] * self.u + q[:, 1:2] * self.v

    def dist(self, p):
        return (p - self.o) @ self.n


def _poly2(plane, rings):
    return areal(Polygon(plane.to2(rings[0]), [plane.to2(r) for r in rings[1:]]))


def _flat_pieces(rings, tol=0.03):
    """A polygon, or the triangles of one that is not planar."""
    n = sum(newell(r) for r in rings)
    a = np.linalg.norm(n)
    if a < 1e-3:
        return []
    n /= a
    if np.abs((rings[0] - rings[0].mean(0)) @ n).max() <= tol or len(rings) > 1:
        return [(n, rings)]
    pl = Plane(n, rings[0].mean(0))
    q = Polygon(pl.to2(rings[0]))
    if not q.is_valid:
        return [(n, rings)]
    out = []
    lookup = {tuple(np.round(c, 6)): p for c, p in zip(pl.to2(rings[0]), rings[0])}
    for t in shapely.constrained_delaunay_triangles(q).geoms:
        tri = np.array([lookup[tuple(np.round(c, 6))] for c in t.exterior.coords[:3]])
        m = newell(tri)
        if np.linalg.norm(m) > 1e-3:
            if m @ n < 0:
                tri, m = tri[::-1], -m
            out.append((m / np.linalg.norm(m), [tri]))
    return out


def merge(items, dist=0.025, angle=1.0):
    """items: [(n, rings)] → [(Plane, 2D geometry)]: coplanar neighbours become one surface. The plane remembers the original vertices
    (`pts`), so that `surface` can put them back exactly where the neighbouring surfaces have them."""
    groups, cos = [], np.cos(np.radians(angle))
    order = sorted(items, key=lambda it: -np.linalg.norm(newell(it[1][0])))
    for n, rings in order:
        pts = np.concatenate(rings)
        for pl, polys, seen in groups:
            if pl.n @ n > cos and np.abs(pl.dist(pts)).max() < dist:
                polys.append(_poly2(pl, rings))
                seen.append(pts)
                break
        else:
            pl = Plane(n, pts.mean(0))
            groups.append((pl, [_poly2(pl, rings)], [pts]))
    out = []
    for pl, polys, seen in groups:
        pl.pts = np.concatenate(seen)
        g = polys[0] if len(polys) == 1 else shapely.union_all([shapely.set_precision(p, 0.001) for p in polys])
        if len(polys) > 1:   # close hairline gaps between the parts
            g = g.buffer(0.006, join_style='mitre').buffer(-0.006, join_style='mitre')
        if not g.is_empty and g.area > 0.01 and np.isfinite(g.bounds).all():
            out.append((pl, g))
    return out


def shell(parts, bottom, open_sides=False):
    """Outer surfaces of a building from its LoD2 parts (E, N, H relative to the origin; `bottom` = height of the wall foot).

    → (walls [(Plane, geometry)], roofs [(Plane, geometry)], footprint). Walls are exactly vertical, normals point out.
    """
    walls, roofs, ground, inner = [], [], [], []
    for part in parts:
        g = [r[0] for k, r in part['polys'] if k == 'G']
        z0 = min((r[:, 2].min() for r in g), default=min(r[0][:, 2].min() for _, r in part['polys']))
        ground += [Polygon(r[0][:, :2], [h[:, :2] for h in r[1:]]) for k, r in part['polys'] if k == 'G' and len(r[0]) > 2]
        for kind, rings in part['polys']:
            if kind in 'WC':
                n = sum(newell(r) for r in rings)
                a = np.linalg.norm(n)
                if a < 1e-3:
                    continue
                if abs(n[2]) / a > 0.3:                        # a mislabelled slope or underside
                    if n[2] > 0 and kind == 'W':
                        roofs += _flat_pieces(rings)
                    continue
                n = np.array([n[0], n[1], 0.0])
                n /= np.linalg.norm(n)
                foot = [np.column_stack([r[:, :2], np.where(r[:, 2] < z0 + 0.05, bottom, r[:, 2])]) for r in rings]
                (walls if kind == 'W' else inner).append((n, foot))
            elif kind == 'R':
                roofs += [(n, r) for n, r in _flat_pieces(rings) if n[2] > 0.02 or n[2] < -0.02]
    fp = shapely.union_all([shapely.set_precision(areal(g), 0.001) for g in ground]) if ground else Polygon()
    if fp.is_empty:   # no ground surface: the roof seen from above
        fp = shapely.union_all([areal(Polygon(r[0][:, :2])) for _, r in roofs])
    fp = areal(fp).buffer(0.02, join_style='mitre').buffer(-0.02, join_style='mitre')
    # outward proof: roofs look up; a wall must have the building behind it, not in front of it
    up = [(n, r) if n[2] > 0 else (-n, [q[::-1] for q in r]) for n, r in roofs]
    out = []
    for n, rings in walls:
        top = rings[0][rings[0][:, 2] > bottom + 0.01]
        c = (rings[0][:, :2].min(0) + rings[0][:, :2].max(0)) / 2 if len(top) else rings[0][:, :2].mean(0)
        front = fp.contains(shapely.Point(c + n[:2] * 0.05))
        back = fp.contains(shapely.Point(c - n[:2] * 0.05))
        if front and not back:
            n, rings = -n, [r[::-1] for r in rings]
        out.append((n, rings))
    out = merge(out, dist=0.03, angle=0.8)
    if inner and not open_sides:
        out += _uncovered(merge(inner, dist=0.03, angle=0.8), out)
    return out, merge(up, dist=0.10, angle=3.5), fp


def _uncovered(inner, walls):
    """Closure surfaces lie between the parts of a building. Where no other part closes the gap, they are walls."""
    out = []
    for i, (pl, g) in enumerate(inner):
        for j, (q, h) in enumerate(inner + walls):
            if i != j and pl.n @ q.n < -0.9998 and abs(pl.dist(q.o + q.n * 0)) < 0.05:
                g = shapely.difference(g, _onto(h, q, pl).buffer(0.03, join_style='mitre'))
                if g.is_empty:
                    break
        g = shapely.union_all(polygons(g, 0.4, 0.15) or [Polygon()])
        if not g.is_empty:
            out.append((pl, g))
    return out


def _onto(g, source, target):
    """2D geometry of one vertical plane expressed in another one."""
    def move(c):
        d = source.to3(c) - target.o
        return np.column_stack([d @ target.u, d @ target.v])
    return areal(shapely.transform(g, move))


def span(geom):
    b = geom.bounds
    return b[0], b[2]


def cut_neighbours(plane, geom, others, hidden_gap=0.04, near=0.9):
    """Splits a wall against the walls facing it. others: [(Plane, geometry)] with (nearly) opposite normals, same origin.

    → (visible [Polygon], party [Polygon]): hidden parts are gone, strips above or close to a neighbour are party walls."""
    hidden, close = [], []
    for pl, g in others:
        flip = _onto(g, pl, plane)
        x0, y0, x1, y1 = flip.bounds
        ux0, ux1 = span(geom)
        if min(x1, ux1) - max(x0, ux0) < 0.15:
            continue
        mid = np.array([[max(x0, ux0) + min(x1, ux1), 0]]) / 2
        gap = pl.dist(plane.to3(mid))[0]        # signed: > 0 the neighbour's wall is in front of it with air between
        gap = float(gap)
        flip = shapely.union_all([flip, rect(x0, geom.bounds[1] - 1, x1, y0 + 0.3)]) if y0 < geom.bounds[1] + 3 else flip
        flip = flip.buffer(0.03, join_style='mitre')
        if -0.5 < gap < hidden_gap:
            hidden.append(flip)
        elif gap < near:
            close.append(flip)
    if not hidden and not close:
        return polygons(geom), []
    rest, party = geom, []
    if hidden:
        h = shapely.union_all(hidden).intersection(rest.buffer(0.02, join_style='mitre'))
        rest = shapely.difference(rest, shapely.union_all(hidden))
        for part in polygons(h):
            x0, x1 = span(part)
            strip = rest.intersection(rect(x0 - 0.02, -1e4, x1 + 0.02, 1e4))
            for q in polygons(strip):
                if q.area / max(span(q)[1] - span(q)[0], 0.1) < 2.2:   # too low for a window above the neighbour's roof
                    party.append(q)
        if party:
            rest = shapely.difference(rest, shapely.union_all(party).buffer(0.001))
    if close:
        c = shapely.union_all(close)
        near_part = rest.intersection(c)
        party += polygons(near_part)
        rest = shapely.difference(rest, c)
    return polygons(rest), party


def surface(kind, plane, poly):
    """Polygon on a plane → surface with oriented 3D rings."""
    poly = shapely.geometry.polygon.orient(shapely.simplify(poly, 0.008), 1.0)
    rings = [np.asarray(poly.exterior.coords)[:-1]] + [np.asarray(r.coords)[:-1] for r in poly.interiors if Polygon(r).area > 0.02]
    out = []
    for r in rings:
        p = plane.to3(r)
        if plane.pts is not None:
            d = np.linalg.norm(p[:, None] - plane.pts[None], axis=2)
            k = d.argmin(1)
            p = np.where(d[np.arange(len(p)), k][:, None] < 0.11, plane.pts[k], p)
        out.append(p)
    return {'kind': kind, 'n': plane.n, 'rings': out, 'area': poly.area}


def quantize(rings):
    """2 cm vertices without repeats; None when nothing is left."""
    out = []
    for i, r in enumerate(rings):
        q = np.round(r / UNIT).astype(int)
        q = q[np.any(q != np.roll(q, 1, 0), axis=1)]
        if len(q) >= 3 and np.linalg.norm(newell(q * UNIT)) > 0.01:
            out.append(q)
        elif i == 0:
            return None
    return out
