"""Roof parts (lp.roofs) → closed, planar building solids: roof faces, walls, overhanging eaves with a real roof thickness.

The footprint of the Danish base map is the *roof edge*. The walls therefore stand behind it by the overhang; the roof is a
slab with an underside (soffit) and a visible edge (thatch!). Walls shared with a neighbour stay on the outline.

Local frame: x east, y north, z up, metres. Rings run counter-clockwise seen from outside.
"""
from __future__ import annotations

import math

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize

GRID = 0.01
WALL, PITCHED, FLATROOF, PARTY = 0, 1, 2, 3           # surface kinds, see PRODUCTS.md


def polygons(g):
    """The polygons of any geometry."""
    if g is None or g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [q for h in getattr(g, 'geoms', []) for q in polygons(h)]


def halfplane(pt, nrm, size=400):
    """Big rectangle on the side of the line through pt towards nrm."""
    n = np.asarray(nrm) / np.hypot(*nrm)
    t = np.array([-n[1], n[0]]) * size
    p = np.asarray(pt)
    return Polygon([p - t, p + t, p + t + n * size, p - t + n * size])


def clip_line(p, poly):
    """The line p0 + p1·x + p2·y = 0 inside poly."""
    n2 = p[1] ** 2 + p[2] ** 2
    if n2 < 1e-10:
        return None
    pt = np.array([-p[0] * p[1] / n2, -p[0] * p[2] / n2])
    d = np.array([-p[2], p[1]]) / math.sqrt(n2)
    c = np.array(poly.centroid.coords[0])
    pt = pt + d * np.dot(c - pt, d)
    if np.hypot(*(c - pt)) > poly.length:
        return None
    s = LineString([pt - d * poly.length, pt + d * poly.length]).intersection(poly)
    return None if s.is_empty else s


def facets(planes, domain):
    """[(plane index, region)] where that plane is the lowest of the part."""
    out = []
    c = np.array(domain.centroid.coords[0])
    for k in range(len(planes)):
        reg = domain
        for j in range(len(planes)):
            if j == k:
                continue
            q = planes[j] - planes[k]                        # keep where plane j ≥ plane k
            n2 = q[1] ** 2 + q[2] ** 2
            if n2 < 1e-10:
                if q[0] < 0 or (q[0] == 0 and j < k):
                    reg = Polygon()
                continue
            pt = np.array([-q[0] * q[1] / n2, -q[0] * q[2] / n2])
            d = np.array([-q[2], q[1]]) / math.sqrt(n2)
            reg = reg.intersection(halfplane(pt + d * np.dot(c - pt, d), q[1:]))
        if reg.area > 1e-4:
            out.append((k, reg))
    return out


def roof_z(parts, x, y):
    """Height of the roof; the nearest part where no domain covers the point."""
    x, y = np.atleast_1d(np.asarray(x, float)), np.atleast_1d(np.asarray(y, float))
    F = np.full(len(x), -1e9)
    for p in parts:
        m = shapely.contains_xy(p.domain.buffer(0.02), x, y)
        if m.any():
            F[m] = np.maximum(F[m], p.z(x[m], y[m]))
    for i in np.where(F < -1e8)[0]:
        p = min(parts, key=lambda q: q.domain.distance(shapely.Point(x[i], y[i])))
        F[i] = p.z(x[i], y[i])[0]
    return F


# ── the walls' outline ───────────────────────────────────────────────────────────────────────────────────────────────
def inset(parts, poly, party, eave, gable):
    """Outline of the walls: the roof outline minus the overhang at the free edges. party: the neighbours, or None."""
    width = 2 * poly.area / max(poly.length / 2, 1e-6)
    eave, gable = min(eave, 0.09 * width), min(gable, 0.09 * width)
    if max(eave, gable) < 0.04:
        return poly
    near = party.buffer(0.14) if party is not None and not party.is_empty else None
    cut = []
    for ring in (poly.exterior, *poly.interiors):
        c = np.asarray(ring.coords)[:-1, :2]
        n = len(c)
        info = []
        for i in range(n):
            a, b = c[i], c[(i + 1) % n]
            t = np.linspace(0.04, 0.96, 7)[:, None]
            z = roof_z(parts, *(a + (b - a) * t).T)
            info.append((a, b, gable if np.ptp(z) > 0.3 else eave))
        for i, (a, b, o) in enumerate(info):
            ln = math.hypot(*(b - a))
            if ln < 1e-6 or o < 0.04:
                continue
            d = (b - a) / ln
            nrm = np.array([-d[1], d[0]])                    # inwards: the exterior runs counter-clockwise, holes clockwise
            pa, pb = info[i - 1], info[(i + 1) % n]
            da, db = pa[1] - pa[0], pb[1] - pb[0]
            free = LineString([a, b])
            if near is not None:
                free = free.difference(near)
            for s in getattr(free, 'geoms', [free]):
                if s.is_empty or s.length < 0.05:
                    continue
                q = np.asarray(s.coords)[[0, -1]]
                p0, p1 = q[0].copy(), q[1].copy()
                if np.hypot(*(p0 - a)) < 1e-6 and da[0] * d[1] - da[1] * d[0] < 0:   # reflex corner: run on
                    p0 -= d * pa[2]
                if np.hypot(*(p1 - b)) < 1e-6 and d[0] * db[1] - d[1] * db[0] < 0:
                    p1 += d * pb[2]
                cut.append(Polygon([p0 - nrm * 0.05, p1 - nrm * 0.05, p1 + nrm * o, p0 + nrm * o]))
    if not cut:
        return poly
    w = polygons(poly.difference(shapely.union_all(cut), grid_size=GRID))
    if not w:
        return poly
    big = max(w, key=lambda g: g.area)
    big = big.buffer(-0.05, join_style='mitre').buffer(0.05, join_style='mitre')     # no splinters
    if big.geom_type != 'Polygon' or big.area < 0.62 * poly.area:
        return poly
    big = shapely.set_precision(shapely.simplify(big, 0.006), GRID)
    return shapely.orient_polygons(big) if big.geom_type == 'Polygon' and big.is_valid else poly


def _with_nodes(poly, pts):
    """poly with additional vertices at pts (which lie on its boundary)."""
    if not len(pts):
        return poly
    rings = []
    for ring in (poly.exterior, *poly.interiors):
        c = np.asarray(ring.coords)[:, :2]
        out = []
        for a, b in zip(c, c[1:]):
            out.append(tuple(a))
            ln = math.hypot(*(b - a))
            if ln < 1e-9:
                continue
            d = (b - a) / ln
            t = (pts - a) @ d
            off = np.abs((pts - a) @ np.array([-d[1], d[0]]))
            for s in np.unique(np.round(t[(off < 0.012) & (t > 0.02) & (t < ln - 0.02)], 3)):
                out.append(tuple(np.round(a + d * s, 2)))
        rings.append(out)
    q = Polygon(rings[0], [r for r in rings[1:] if len(r) > 2])
    return q if q.is_valid else poly


# ── roof faces ───────────────────────────────────────────────────────────────────────────────────────────────────────
def _arrange(parts, poly):
    """Planar arrangement of all part outlines, ridges, hips and valleys → [(part, plane), polygon] without slivers."""
    fac, geo = [], [poly.exterior, *poly.interiors]
    for i, p in enumerate(parts):
        d = shapely.union_all(polygons(p.domain.intersection(poly)))
        if d.is_empty or d.area < 1e-3:
            continue
        geo += [g.boundary for g in polygons(d)]
        fs = facets(p.planes, d)
        for a in range(len(fs)):
            for b in range(a + 1, len(fs)):
                s = clip_line(p.planes[fs[a][0]] - p.planes[fs[b][0]], d)
                if s is not None:
                    near = s.intersection(fs[a][1].buffer(0.004)).intersection(fs[b][1].buffer(0.004))
                    if near.length > 0.02:
                        geo.append(near)
        fac += [(i, k, r) for k, r in fs]
    for a in range(len(fac)):
        for b in range(a + 1, len(fac)):
            (i, k, ra), (j, l, rb) = fac[a], fac[b]
            if i == j or not ra.intersects(rb):
                continue
            both = ra.intersection(rb)
            s = clip_line(parts[i].planes[k] - parts[j].planes[l], both) if both.area > 1e-3 else None
            if s is not None:
                geo.append(s)
    net = shapely.unary_union([g for g in geo if g is not None and not g.is_empty], grid_size=GRID)
    faces = [f for f in polygonize(net) if poly.covers(f.representative_point())]
    doms = [(i, p, p.domain.buffer(0.012)) for i, p in enumerate(parts)]

    def label(f):
        q = f.representative_point()
        best, bz = None, -1e9
        for i, p, d in doms:
            if d.covers(q):
                pz = p.planes[:, 0] + p.planes[:, 1] * q.x + p.planes[:, 2] * q.y
                k = int(np.argmin(pz))
                if pz[k] > bz + 1e-4:
                    best, bz = (i, k), pz[k]
        if best is None:
            i, p, _ = min(doms, key=lambda t: t[1].domain.distance(q))
            pz = p.planes[:, 0] + p.planes[:, 1] * q.x + p.planes[:, 2] * q.y
            best = (i, int(np.argmin(pz)))
        return best

    key = lambda i, k: tuple(np.round(parts[i].planes[k], 5))
    groups, small = {}, []
    for f in faces:
        i, k = label(f)
        if f.area < 0.03 or f.area / f.length < 0.012:
            small.append((f, (i, k)))
        else:
            groups.setdefault(key(i, k), [(i, k), []])[1].append(f)
    if not groups:
        if not small:
            return []
        f, ik = max(small, key=lambda t: t[0].area)
        groups[key(*ik)] = [ik, []]
    for f, ik in small:                                      # slivers go to the neighbour with the longest border
        best, bl = None, 0.0
        for g in groups.values():
            ln = sum(f.boundary.intersection(h.boundary).length for h in g[1])
            if ln > bl:
                best, bl = g, ln
        (best or groups.setdefault(key(*ik), [ik, []]))[1].append(f)
    return [(ik, shapely.orient_polygons(g)) for ik, fs in groups.values() for g in polygons(shapely.union_all(fs)) if g.area > 1e-4]


def _node(c):
    return round(c[0] / GRID), round(c[1] / GRID)


def _rings(pieces, keep):
    """Face outlines as integer nodes, without the nodes that lie on a straight edge and that nobody needs."""
    adj = {}
    for _, g in pieces:
        for ring in (g.exterior, *g.interiors):
            c = [_node(q) for q in ring.coords]
            for a, b in zip(c, c[1:]):
                if a != b:
                    adj.setdefault(a, set()).add(b)
                    adj.setdefault(b, set()).add(a)
    drop = set()
    for n, nb in adj.items():
        if len(nb) == 2 and n not in keep:
            a, b = nb
            cr = abs((n[0] - a[0]) * (b[1] - a[1]) - (n[1] - a[1]) * (b[0] - a[0])) / (math.hypot(b[0] - a[0], b[1] - a[1]) + 1e-9)
            if cr < 1.3 and (n[0] - a[0]) * (b[0] - n[0]) + (n[1] - a[1]) * (b[1] - n[1]) > 0:
                drop.add(n)
    out = []
    for ik, g in pieces:
        rs = []
        for ring in (g.exterior, *g.interiors):
            c = [_node(q) for q in ring.coords][:-1]
            c2 = []
            for q in c:
                if q not in drop and (not c2 or c2[-1] != q):
                    c2.append(q)
            while len(c2) > 1 and c2[0] == c2[-1]:
                c2.pop()
            rs.append(c2 if len(c2) >= 3 else c)
        out.append((ik, rs))
    return out


def _plane(P):
    """Least-squares plane z = p0 + p1·x + p2·y through the points."""
    A = np.c_[np.ones(len(P)), P[:, :2]]
    return np.linalg.lstsq(A, P[:, 2], rcond=None)[0]


# ── the solid ────────────────────────────────────────────────────────────────────────────────────────────────────────
def build(parts, poly, floor, party=None, eave=0.0, gable=0.0, thick=0.0):
    """→ surfaces [{kind, role, part, rings: [n × 3]}], outline of the walls.

    floor: z of the lower wall edge; party: union of the touching neighbours (None: free-standing); eave / gable: overhang;
    thick: thickness of the roof across its slope. role: roof, soffit, edge, wall, party, step.
    """
    poly = shapely.set_precision(shapely.orient_polygons(poly), GRID)
    poly = shapely.orient_polygons(max(polygons(poly), key=lambda g: g.area))
    walls = inset(parts, poly, party, eave, gable) if thick else poly
    keep = set()
    if walls is not poly:
        c = np.vstack([np.asarray(r.coords)[:, :2] for r in (walls.exterior, *walls.interiors)])
        poly = _with_nodes(poly, c[shapely.distance(shapely.points(c), poly.boundary) < 0.012])
        keep = {_node(q) for r in (poly.exterior, *poly.interiors) for q in r.coords}
    faces = _rings(_arrange(parts, poly), keep)
    # heights: nearly equal heights at a node become one
    at = {}
    for f, (ik, rs) in enumerate(faces):
        p = parts[ik[0]].planes[ik[1]]
        for r in rs:
            for q in r:
                at.setdefault(q, {})[f] = p[0] + p[1] * q[0] * GRID + p[2] * q[1] * GRID
    for d in at.values():
        it = sorted(d.items(), key=lambda t: t[1])
        i = 0
        while i < len(it):
            j = i + 1
            while j < len(it) and it[j][1] - it[j - 1][1] < 0.09 and it[j][1] - it[i][1] < 0.16:
                j += 1
            m = sum(t[1] for t in it[i:j]) / (j - i)
            for f, _ in it[i:j]:
                d[f] = max(m, floor + 0.6)
            i = j
    out, plane, shape = [], [], []
    half, slopes = {}, []
    for f, (ik, rs) in enumerate(faces):
        R = [np.array([(q[0] * GRID, q[1] * GRID, at[q][f]) for q in r]) for r in rs]
        plane.append(_plane(np.vstack(R)))
        s = math.hypot(*plane[-1][1:])
        shape.append(Polygon(R[0][:, :2], [r[:, :2] for r in R[1:]]).buffer(0))
        slopes.append((shape[-1].area, s))
        out.append({'kind': FLATROOF if s < 0.06 else PITCHED, 'role': 'roof', 'part': ik[0], 'rings': R})
        for r in rs:
            for a, b in zip(r, r[1:] + r[:1]):
                half[(a, b)] = f
    if not out:
        return [], poly
    mean = sum(a * s for a, s in slopes) / max(sum(a for a, _ in slopes), 1e-9)
    t = thick * math.sqrt(1 + mean * mean)                   # vertical thickness
    over = walls is not poly
    wb = walls.boundary
    # steps between roofs of different height, and the visible edge of the roof
    seg = {}
    for (a, b), f in half.items():
        g = half.get((b, a))
        za, zb = at[a][f], at[b][f]
        if g is None:
            if over and wb.distance(shapely.Point((a[0] + b[0]) * GRID / 2, (a[1] + b[1]) * GRID / 2)) > 0.015:
                seg[(a, b)] = (za, zb, za - t, zb - t, 'edge', f)
            continue
        ga, gb = at[a][g], at[b][g]
        if (za - ga) + (zb - gb) > 0.02 or (za > ga + 0.02 and zb > gb - 0.02) or (zb > gb + 0.02 and za > ga - 0.02):
            if za < ga - 1e-9 or zb < gb - 1e-9:             # the two roofs cross on this edge
                u = (za - ga) / ((za - ga) - (zb - gb))
                out += _crossing(a, b, za, zb, ga, gb, u, faces[f][0][0])
                continue
            line = LineString([np.multiply(a, GRID), np.multiply(b, GRID)])
            if over and line.difference(walls.buffer(0.004)).length > 0.05:
                out += _split_step(line, walls, (za, zb), (ga, gb), t, faces[f][0][0])
            else:
                seg[(a, b)] = (za, zb, ga, gb, 'step', f)
    out += _chains(seg, faces)
    out += _walls(walls, poly, party, shape, plane, floor, t if over else 0.0)
    if over:
        for f, s in enumerate(shape):                        # the underside
            for g in polygons(s.difference(walls)):
                if g.area < 0.004:
                    continue
                g = shapely.orient_polygons(g)
                rs = [np.asarray(r.coords)[:-1, :2][::-1] for r in (g.exterior, *g.interiors)]
                p = plane[f]
                out.append({'kind': out[f]['kind'], 'role': 'soffit', 'part': faces[f][0][0],
                            'rings': [np.c_[r, p[0] + r @ p[1:] - t] for r in rs]})
    return out, walls


def _chains(seg, faces):
    """Joins vertical pieces in one plane to one surface."""
    start, end = {}, {}
    for e in seg:
        start.setdefault(e[0], []).append(e)
        end.setdefault(e[1], []).append(e)
    used = set()

    def straight(e, f):
        d, h = (e[1][0] - e[0][0], e[1][1] - e[0][1]), (f[1][0] - f[0][0], f[1][1] - f[0][1])
        return abs(d[0] * h[1] - d[1] * h[0]) <= 1.5 * max(math.hypot(*d), math.hypot(*h)) and d[0] * h[0] + d[1] * h[1] > 0

    def step(e, table, k):
        return next((f for f in table.get(e[k], []) if f not in used and seg[f][4] == seg[e][4]
                     and (straight(e, f) if k else straight(f, e))), None)
    out = []
    for e in list(seg):
        if e in used:
            continue
        seen = {e}
        while (p := step(e, end, 0)) is not None and p not in seen:
            e = p
            seen.add(p)
        chain = [e]
        used.add(e)
        while (n := step(chain[-1], start, 1)) is not None:
            a, b = chain[0][0], n[1]                         # the whole run must stay on one line
            ln = math.hypot(b[0] - a[0], b[1] - a[1])
            if ln < 1 or any(abs((q[1][0] - a[0]) * (b[1] - a[1]) - (q[1][1] - a[1]) * (b[0] - a[0])) / ln > 1.6 for q in chain):
                break
            chain.append(n)
            used.add(n)
        lo, hi = [], []
        for c in chain:
            za, zb, ga, gb = seg[c][:4]
            for q, zt, zl in ((c[0], za, ga), (c[1], zb, gb)):
                hi.append((q[0] * GRID, q[1] * GRID, zt))
                lo.append((q[0] * GRID, q[1] * GRID, zl))
        role, f = seg[chain[0]][4:]
        s = _vertical(lo, hi, WALL if role == 'step' else PITCHED, role, faces[f][0][0])
        if s:
            out.append(s)
    return out


def _vertical(lo, hi, kind, role, part):
    """Surface between a lower and an upper polyline above the same run of points."""
    tidy = lambda P: [q for i, q in enumerate(P) if i in (0, len(P) - 1) or not _between(P, i)]
    ring = tidy(_unique(lo)) + tidy(_unique(hi))[::-1]
    ring = _unique(ring)
    if len(ring) > 1 and max(abs(np.subtract(ring[0], ring[-1]))) < 1e-6:
        ring.pop()
    if len(ring) < 3:
        return None
    R = np.array(ring, float)
    n = np.cross(R - R[0], np.roll(R, -1, 0) - R[0]).sum(0) / 2
    return {'kind': kind, 'role': role, 'part': part, 'rings': [R]} if np.linalg.norm(n) > 0.002 else None


def _unique(P):
    return [q for i, q in enumerate(P) if i == 0 or max(abs(q[0] - P[i - 1][0]), abs(q[1] - P[i - 1][1]), abs(q[2] - P[i - 1][2])) > 1e-6]


def _between(P, i):
    """Is P[i] on the straight line of its neighbours (2 mm)?"""
    a, b, c = np.array(P[i - 1]), np.array(P[i]), np.array(P[i + 1])
    d = c - a
    ln = np.linalg.norm(d)
    return ln > 1e-9 and 0 < np.dot(b - a, d) < ln * ln and np.linalg.norm(np.cross(b - a, d)) / ln < 0.002


def _split_step(line, walls, high, low, t, part):
    """A step in the roof that runs out over the overhang: beyond the walls both roofs are slabs with their own edge."""
    (ax, ay), (bx, by) = line.coords[0], line.coords[-1]
    ln = line.length
    cuts = {0.0, ln}
    x = line.intersection(walls.boundary)
    for g in getattr(x, 'geoms', [x]):
        if not g.is_empty:
            cuts |= {line.project(shapely.Point(c)) for c in g.coords}
    cuts = sorted(cuts)
    out = []
    P = lambda s, z: (ax + (bx - ax) * s / ln, ay + (by - ay) * s / ln, z)
    lerp = lambda h, s: h[0] + (h[1] - h[0]) * s / ln
    for s0, s1 in zip(cuts, cuts[1:]):
        if s1 - s0 < 0.01:
            continue
        inside = walls.buffer(0.004).contains(line.interpolate((s0 + s1) / 2))
        h, g = [lerp(high, s) for s in (s0, s1)], [lerp(low, s) for s in (s0, s1)]
        lo = g if inside else [max(gi, hi - t) for gi, hi in zip(g, h)]
        out.append(_vertical([P(s0, lo[0]), P(s1, lo[1])], [P(s0, h[0]), P(s1, h[1])], WALL if inside else PITCHED,
                             'step' if inside else 'edge', part))
        if not inside:                                       # the lower slab, seen from under the higher one
            hi = [min(gi, hj - t) for gi, hj in zip(g, h)]
            lw = [gi - t for gi in g]
            if min(hi[0] - lw[0], hi[1] - lw[1]) > 0.01:
                out.append(_vertical([P(s1, lw[1]), P(s0, lw[0])], [P(s1, hi[1]), P(s0, hi[0])], PITCHED, 'edge', part))
    return [s for s in out if s]


def _walls(walls, poly, party, shape, plane, floor, t):
    """Outer walls under the roof; pieces shared with a neighbour are surfaces of their own (kind 3)."""
    near = party.buffer(0.14) if party is not None and not party.is_empty else None
    tree = shapely.STRtree(shape)
    pb = poly.boundary
    out = []
    for ring in (walls.exterior, *walls.interiors):
        c = np.asarray(ring.coords)[:, :2]
        for a, b in zip(c, c[1:]):
            ln = math.hypot(*(b - a))
            if ln < 0.01:
                continue
            line = LineString([a, b])
            d = (b - a) / ln
            cuts = [0.0, ln]
            for i in tree.query(line, predicate='dwithin', distance=0.02):
                for g in (line.intersection(shape[i].buffer(0.003)),):
                    for h in getattr(g, 'geoms', [g]):
                        if not h.is_empty:
                            cuts += [(np.array(q) - a) @ d for q in h.coords]
            split = [0.0, ln]
            if near is not None:
                g = line.intersection(near)
                for h in getattr(g, 'geoms', [g]):
                    if not h.is_empty:
                        split += [(np.array(q) - a) @ d for q in h.coords]
            split = _merge(split, 0.12, ln)
            cuts = _merge(cuts + split, 0.012, ln, split)
            for s0, s1 in zip(split, split[1:]):
                mid = shapely.Point(a + d * (s0 + s1) / 2)
                shared = near is not None and near.contains(mid)
                hi = []
                cs = [s for s in cuts if s0 - 1e-6 <= s <= s1 + 1e-6]
                for q0, q1 in zip(cs, cs[1:]):
                    m = shapely.Point(a + d * (q0 + q1) / 2)
                    f = min(range(len(shape)), key=lambda i: shape[i].distance(m)) if len(shape) > 1 else 0
                    drop = t if t and pb.distance(m) > 0.02 else 0.0
                    for s in (q0, q1):
                        q = a + d * s
                        hi.append((q[0], q[1], max(plane[f][0] + q @ plane[f][1:] - drop, floor + 0.3)))
                p, q = a + d * s0, a + d * s1
                # nodes of different faces at one place that belong together
                for i in range(1, len(hi) - 1, 2):
                    if abs(hi[i][2] - hi[i + 1][2]) < 0.12:
                        z = (hi[i][2] + hi[i + 1][2]) / 2
                        hi[i], hi[i + 1] = (*hi[i][:2], z), (*hi[i + 1][:2], z)
                s = _vertical([(*p, floor), (*q, floor)], hi, PARTY if shared else WALL, 'party' if shared else 'wall', 0)
                if s:
                    out.append(s)
    return out


def _merge(s, tol, ln, fixed=()):
    """Sorted positions on a wall without near duplicates; fixed ones win."""
    out = []
    for v in sorted(min(max(q, 0.0), ln) for q in s):
        if out and v - out[-1] < tol:
            if v in fixed or v == ln:
                out[-1] = v if len(out) > 1 or v == 0 else out[-1]
            continue
        out.append(v)
    if out[-1] != ln:
        out[-1 if ln - out[-1] < tol and len(out) > 1 else len(out):] = [ln]
    return out


def _crossing(a, b, za, zb, ga, gb, t, part):
    """The triangle where the roof on the left of an edge is the higher one, if the two change places on it."""
    m = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
    zm = za + (zb - za) * t
    P = lambda q, z: (q[0] * GRID, q[1] * GRID, z)
    r = [P(a, ga), P(m, zm), P(a, za)] if za > ga else [P(m, zm), P(b, gb), P(b, zb)]
    return [{'kind': WALL, 'role': 'step', 'part': part, 'rings': [np.array(r)]}]


def area_vector(rings):
    """Σ of the ring's area vector; holes run the other way round and subtract themselves."""
    return sum(np.cross(r - rings[0][0], np.roll(r, -1, 0) - rings[0][0]).sum(0) / 2 for r in rings)


def leak(surfaces, walls):
    """|Σ area vectors| of the closed solid relative to its size – 0 for a watertight one."""
    total, size = np.array([0.0, 0.0, -walls.area]), walls.area
    for s in surfaces:
        v = area_vector(s['rings'])
        total += v
        size += np.linalg.norm(v)
    return float(np.linalg.norm(total) / max(size, 1e-6))
