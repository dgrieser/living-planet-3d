"""Roof reconstruction (LoD2) from a footprint and a gridded surface model.

The roof is a set of *parts*. A part has a domain (a rectangle in one of the building's own directions, clipped to the
footprint) and a height function that is the minimum of one to six planes – flat, mono-pitch, gable, hip, half-hip,
pyramid. The roof is the maximum of its parts, so wings, cross gables and dormers join with proper valleys, ridges are
straight and centred, and nothing has to be stitched together afterwards.

    1. regularise()    footprint edges snapped to the building's directions, collinear walls joined
    2. reconstruct()   candidate rectangles from the wall lines and from the misfit of the first solution, a robust fit
                       of every roof shape in every rectangle, a greedy choice with several starts under a complexity
                       penalty, joins (T and mitre), a joint refit, harmonised ridge heights and pitches
    3. lp.solids       exact planar arrangement → watertight roof faces and walls

Costs are in square metres of wrongly explained roof: a pixel costs 0 … 1.3 × its area. Coordinates are local: x east,
y north, z up, metres.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
import shapely
from numba import njit
from shapely.geometry import Polygon

from .solids import halfplane, polygons

UP, DOWN = 0.40, 0.45          # misfit (m) at which a pixel counts as fully wrong
UNCOVERED = 1.6                # cost factor of footprint without a roof
SAMPLE = 900                   # pixels per building in the search for the parts
FIT_SAMPLE = 420               # … in the fit of one rectangle
FLAT, MONO, GABLE = 0, 1, 2


# ── robust fitting (numba) ───────────────────────────────────────────────────────────────────────────────────────────
@njit(cache=True, fastmath=True)
def _cost(r):
    if r >= 0:
        q = r / UP
        return q * q if q < 1 else 1.0
    q = -r / DOWN
    return 1.3 * (q * q if q < 1 else 1.0)


@njit(cache=True)
def _line(t, z, n):
    """Robust z = p + q·t: medians of 0.4 m bins, Theil-Sen, then re-weighted least squares."""
    t0, t1 = 1e9, -1e9
    for i in range(n):
        t0, t1 = min(t0, t[i]), max(t1, t[i])
    nb = max(1, min(40, int((t1 - t0) / 0.4) + 1))
    w = (t1 - t0) / nb + 1e-9
    bt, bz, m = np.empty(nb), np.empty(nb), 0
    buf = np.empty(n)
    for b in range(nb):
        k = 0
        for i in range(n):
            if int((t[i] - t0) / w) == b:
                buf[k] = z[i]
                k += 1
        if k:
            bt[m], bz[m] = t0 + (b + 0.5) * w, np.median(buf[:k])
            m += 1
    if m < 2:
        return np.median(z[:n]), 0.0
    sl, k = np.empty(m * (m - 1) // 2), 0
    for i in range(m):
        for j in range(i + 1, m):
            sl[k] = (bz[j] - bz[i]) / (bt[j] - bt[i])
            k += 1
    q = np.median(sl)
    p = np.median(bz[:m] - q * bt[:m])
    for it in range(6):
        c = 0.35 if it < 2 else (0.22 if it < 4 else 0.15)
        sw = st = sz = stt = stz = 0.0
        for i in range(n):
            r = z[i] - p - q * t[i]
            wi = 1 / (1 + (r / c) ** 2) ** 2
            sw += wi
            st += wi * t[i]
            sz += wi * z[i]
            stt += wi * t[i] * t[i]
            stz += wi * t[i] * z[i]
        det = sw * stt - st * st
        if det < 1e-9 * max(sw * sw, 1e-9):
            break
        q = (sw * stz - st * sz) / det
        p = (sz - q * st) / sw
    return p, q


@njit(cache=True)
def _mode(z, n):
    """Robust level: median, then re-weighted mean."""
    p = np.median(z[:n])
    for it in range(5):
        sw = sz = 0.0
        for i in range(n):
            wi = 1 / (1 + ((z[i] - p) / 0.2) ** 2) ** 2
            sw += wi
            sz += wi * z[i]
        p = sz / sw
    return p


@njit(cache=True)
def _score(u, v, z, n, planes, k):
    c = 0.0
    for i in range(n):
        f = 1e9
        for j in range(k):
            f = min(f, planes[j, 0] + planes[j, 1] * u[i] + planes[j, 2] * v[i])
        c += _cost(z[i] - f)
    return c


@njit(cache=True)
def _fit_ends(u, v, z, n, a, b, planes, zr, eave, slope, half, w, lam):
    """Adds hips / half-hips to a gable whose ridge runs along u. Returns the number of planes and the end insets."""
    k = 2
    length = b - a
    ins = np.zeros(2)
    for end in range(2):
        reach = min(length * 0.5, half * 1.7)
        idx, m = np.empty(n, np.int64), 0
        for i in range(n):
            e = u[i] - a if end == 0 else b - u[i]
            if e < reach + 0.4:
                idx[m] = i
                m += 1
        if m < 6:
            continue
        base = np.empty(m)
        e0 = 0.0
        for j in range(m):
            i = idx[j]
            base[j] = min(planes[0, 0] + planes[0, 2] * v[i], planes[1, 0] + planes[1, 2] * v[i])
            e0 += _cost(z[i] - base[j])
        best, bt, bs = e0, 0.0, 0.0
        for ti in range(2, 40):
            t = 0.25 * ti
            if t > reach + 1e-6:
                break
            for si in range(9):
                s = math.tan(math.radians(22 + 6 * si)) if si < 8 else slope
                if s < 0.75 * slope or (zr - s * t < eave - 0.3 and zr - s * t < zr - 0.5 and s * t > (zr - eave) + 0.35):
                    continue
                c = 0.0
                for j in range(m):
                    i = idx[j]
                    e = u[i] - a if end == 0 else b - u[i]
                    c += _cost(z[i] - min(base[j], zr - s * (t - e)))
                    if c >= best:
                        break
                if c < best:
                    best, bt, bs = c, t, s
        if (e0 - best) * w < lam or bt * bs < 0.25:
            continue
        # A footprint that reaches a little past the gable leaves a row of points between roof and ground, which a steep hip follows
        # nicely. A real one lies under most of its points.
        if bt < 2.6:
            zone, on_hip, on_gable = 0, 0, 0
            for j in range(m):
                i = idx[j]
                e = u[i] - a if end == 0 else b - u[i]
                p = zr - bs * (bt - e)
                if e >= bt or p > base[j] - 0.12:
                    continue
                zone += 1
                on_hip += abs(z[i] - p) < 0.3
                on_gable += abs(z[i] - base[j]) < 0.3
            if on_hip < 0.5 * zone or on_hip < 1.5 * on_gable:
                continue
        low = zr - bs * bt                         # height of the hip plane at the end wall
        if low < eave + 0.45:                      # a full hip: the eave runs round
            bs = (zr - eave) / bt
        h = zr - bs * bt
        if end == 0:
            planes[k, 0], planes[k, 1], planes[k, 2] = h - bs * a, bs, 0.0
        else:
            planes[k, 0], planes[k, 1], planes[k, 2] = h + bs * b, -bs, 0.0
        ins[end] = bt
        k += 1
    return k, ins


@njit(cache=True)
def _fit_rect(u, v, z, n, a, b, c, d, w, lam_end, lam_asym):
    """All roof shapes in the rectangle [a, b] × [c, d]. → kind, planes, count, cost (m²) per candidate."""
    P = np.zeros((6, 6, 3))
    K = np.zeros(6, np.int64)
    kind = np.zeros(6, np.int64)
    C = np.full(6, 1e9)
    # flat
    P[0, 0, 0] = _mode(z, n)
    K[0] = 1
    C[0] = _score(u, v, z, n, P[0], 1) * w
    # mono-pitch along u and v
    for ax in range(2):
        p, q = _line(u if ax == 0 else v, z, n)
        if abs(q) < 0.02 or abs(q) > 1.4:
            continue
        P[1 + ax, 0, 0] = p
        P[1 + ax, 0, 1 + ax] = q
        K[1 + ax], kind[1 + ax] = 1, 1
        C[1 + ax] = _score(u, v, z, n, P[1 + ax], 1) * w + lam_asym * 0.4
    # gables, ridge along u (ax 0) or v (ax 1)
    t = np.empty(n)
    zz = np.empty(n)
    for ax in range(2):
        uu, vv = (u, v) if ax == 0 else (v, u)
        a1, b1, c1, d1 = (a, b, c, d) if ax == 0 else (c, d, a, b)
        half = (d1 - c1) / 2
        if half < 0.9 or b1 - a1 < 0.9:
            continue
        mid = (c1 + d1) / 2
        Q = np.zeros((6, 3))
        for i in range(n):
            t[i] = abs(vv[i] - mid)
        zr, s = _line(t, z, n)
        s = -s
        best_c, v0, s1, s2, zt = 1e9, mid, s, s, zr
        if 0.06 < s < 2.3:
            Q[0, 0], Q[0, 2] = zr - s * mid, s
            Q[1, 0], Q[1, 2] = zr + s * mid, -s
            best_c = _score(uu, vv, z, n, Q, 2) * w
        # ridge off the centre or two different pitches
        r0, ok = mid, True
        p1 = q1 = p2 = q2 = 0.0
        for it in range(4):
            m = 0
            for i in range(n):
                if vv[i] < r0:
                    t[m], zz[m] = vv[i], z[i]
                    m += 1
            if m < 5:
                ok = False
                break
            p1, q1 = _line(t, zz, m)
            m = 0
            for i in range(n):
                if vv[i] >= r0:
                    t[m], zz[m] = vv[i], z[i]
                    m += 1
            if m < 5:
                ok = False
                break
            p2, q2 = _line(t, zz, m)
            if q1 - q2 < 0.08:
                ok = False
                break
            r0 = (p2 - p1) / (q1 - q2)
            if not (c1 + 0.12 * 2 * half < r0 < d1 - 0.12 * 2 * half):
                ok = False
                break
        if ok and q1 > 0.03 and q2 < -0.03 and q1 < 2.3 and q2 > -2.3:
            R = np.zeros((6, 3))
            R[0, 0], R[0, 2], R[1, 0], R[1, 2] = p1, q1, p2, q2
            ca = _score(uu, vv, z, n, R, 2) * w
            if ca + lam_asym < best_c:
                best_c = ca + lam_asym
                Q[:] = R
                v0, s1, s2, zt = r0, q1, -q2, p1 + q1 * r0
        if best_c > 1e8:
            continue
        eave = zt - max(s1 * (v0 - c1), s2 * (d1 - v0))
        k, ins = _fit_ends(uu, vv, z, n, a1, b1, Q, zt, eave, min(s1, s2), half, w, lam_end)
        extra = best_c - _score(uu, vv, z, n, Q, 2) * w
        i0 = 3 + ax
        C[i0] = _score(uu, vv, z, n, Q, k) * w + extra + lam_end * 0.5 * (k - 2)
        K[i0], kind[i0] = k, 2
        for j in range(k):
            P[i0, j, 0] = Q[j, 0]
            P[i0, j, 1] = Q[j, 1] if ax == 0 else Q[j, 2]
            P[i0, j, 2] = Q[j, 2] if ax == 0 else Q[j, 1]
    return kind, P, K, C


# ── parts ────────────────────────────────────────────────────────────────────────────────────────────────────────────
@dataclass
class Part:
    th: float                      # direction of the local u axis (radians from east)
    rect: tuple                    # a, b, c, d in the local frame
    kind: int                      # FLAT, MONO, GABLE
    axis: int                      # ridge along u (0) or v (1); mono: direction of the slope
    planes: np.ndarray             # k × 3: z = p0 + p1·x + p2·y (building coordinates)
    domain: Polygon | None = None
    dormer: bool = False
    tag: dict = field(default_factory=dict)

    def z(self, x, y):
        p = self.planes
        return np.min(p[:, 0, None] + p[:, 1, None] * np.ravel(x)[None] + p[:, 2, None] * np.ravel(y)[None], axis=0)

    def uv(self, x, y):
        c, s = math.cos(self.th), math.sin(self.th)
        return x * c + y * s, -x * s + y * c

    def ridge_line(self):
        """Point and direction of the ridge in x, y (gables only)."""
        a, b, c, d = self.rect
        p, q = self.planes[0] - self.planes[1], None
        n2 = p[1] ** 2 + p[2] ** 2
        pt = np.array([-p[0] * p[1] / n2, -p[0] * p[2] / n2])
        q = np.array([-p[2], p[1]]) / math.sqrt(n2)
        um, vm = (a + b) / 2, (c + d) / 2
        co, si = math.cos(self.th), math.sin(self.th)
        m = np.array([um * co - vm * si, um * si + vm * co])
        return pt + q * np.dot(m - pt, q), q

    @property
    def top(self):
        a, b, c, d = self.rect
        pts = [(a, c), (b, c), (b, d), (a, d), ((a + b) / 2, (c + d) / 2)]
        co, si = math.cos(self.th), math.sin(self.th)
        xy = np.array([(u * co - v * si, u * si + v * co) for u, v in pts])
        if self.kind == GABLE:
            p, _ = self.ridge_line()
            xy = np.vstack([xy, p])
        return float(self.z(xy[:, 0], xy[:, 1]).max())


def to_xy(planes, th):
    c, s = math.cos(th), math.sin(th)
    out = planes.copy()
    out[:, 1] = planes[:, 1] * c - planes[:, 2] * s
    out[:, 2] = planes[:, 1] * s + planes[:, 2] * c
    return out


def to_uv(planes, th):
    return to_xy(planes, -th)


def rect_poly(th, r):
    a, b, c, d = r
    co, si = math.cos(th), math.sin(th)
    return Polygon([(u * co - v * si, u * si + v * co) for u, v in ((a, c), (b, c), (b, d), (a, d))])


def cost_of(f, z):
    r = z - f
    return np.where(r >= 0, np.minimum((r / UP) ** 2, 1), 1.3 * np.minimum((r / DOWN) ** 2, 1))


# ── footprints ───────────────────────────────────────────────────────────────────────────────────────────────────────
def directions(poly, max_dirs=3):
    """Main wall directions (radians, 0 … π/2) weighted by wall length."""
    ang, ln = [], []
    for ring in (poly.exterior, *poly.interiors):
        p = np.asarray(ring.coords)[:, :2]
        d = np.diff(p, axis=0)
        ang.append(np.arctan2(d[:, 1], d[:, 0]) % (np.pi / 2))
        ln.append(np.hypot(d[:, 0], d[:, 1]))
    ang, ln = np.concatenate(ang), np.concatenate(ln)
    total, out = ln.sum(), []
    left = ln ** 1.5                                         # long walls define the direction better
    for _ in range(max_dirs):
        if left.sum() <= 0:
            break
        diff = lambda t: (ang - t + np.pi / 4) % (np.pi / 2) - np.pi / 4
        sc = [np.sum(left * np.exp(-(diff(t) / 0.035) ** 2)) for t in ang]
        t = ang[int(np.argmax(sc))]
        for _ in range(3):
            w = left * np.exp(-(diff(t) / 0.05) ** 2)
            t = t + np.sum(w * diff(t)) / w.sum()
        near = np.abs(diff(t)) < math.radians(9)
        if out and (ln[near & (left > 0)].sum() < max(4.5, 0.17 * total)):
            break
        out.append(t % (np.pi / 2))
        left = np.where(near, 0, left)
    return out


def _regular_ring(pts, tol):
    n = len(pts)
    e = []
    for i in range(n):
        p, q = pts[i], pts[(i + 1) % n]
        d = q - p
        ln = math.hypot(*d)
        if ln < 1e-6:
            continue
        s = abs(math.sin(math.atan2(d[1], d[0])))
        if s < 0.2:
            e.append(['U', (p[1] + q[1]) / 2, ln, p, q])
        elif s > 0.98:
            e.append(['V', (p[0] + q[0]) / 2, ln, p, q])
        else:
            e.append(['O', 0.0, ln, p, q])
    changed = True
    while changed and len(e) > 4:
        changed = False
        for i in range(len(e)):
            a, b = e[i], e[(i + 1) % len(e)]
            if a is not b and a[0] == b[0] != 'O' and abs(a[1] - b[1]) < tol:
                a[1] = (a[1] * a[2] + b[1] * b[2]) / (a[2] + b[2])
                a[2] += b[2]
                a[4] = b[4]
                e.pop((i + 1) % len(e))
                changed = True
                break
            c = e[(i + 2) % len(e)]
            if len(e) > 4 and b[2] < tol and a[0] == c[0] != 'O' and a is not c and abs(a[1] - c[1]) < tol:
                a[1] = (a[1] * a[2] + c[1] * c[2]) / (a[2] + c[2])
                a[2] += c[2]
                a[4] = c[4]
                for k in sorted([(i + 1) % len(e), (i + 2) % len(e)], reverse=True):
                    e.pop(k)
                changed = True
                break
    return e


def _close_ring(e):
    out = []
    n = len(e)
    line = lambda g: ((0, 1, g[1]) if g[0] == 'U' else (1, 0, g[1]) if g[0] == 'V' else
                      (-(g[4][1] - g[3][1]), g[4][0] - g[3][0], -(g[4][1] - g[3][1]) * g[3][0] + (g[4][0] - g[3][0]) * g[3][1]))
    for i in range(n):
        a, b = e[i], e[(i + 1) % n]
        la, lb = line(a), line(b)
        det = la[0] * lb[1] - la[1] * lb[0]
        if a[0] == b[0] != 'O' or abs(det) < 0.05 * math.hypot(la[0], la[1]) * math.hypot(lb[0], lb[1]):
            m = (a[4] + b[3]) / 2
            if a[0] == 'U' and b[0] == 'U':
                out += [(m[0], a[1]), (m[0], b[1])]
            elif a[0] == 'V' and b[0] == 'V':
                out += [(a[1], m[1]), (b[1], m[1])]
            else:
                out += [tuple(m)]
        else:
            out.append(((la[2] * lb[1] - la[1] * lb[2]) / det, (la[0] * lb[2] - la[2] * lb[0]) / det))
    return out


def regularise(poly, th, tol=0.28):
    """Snaps the walls to the direction th; keeps oblique walls. Falls back to the plain footprint."""
    base = shapely.simplify(poly, 0.08)
    if base.geom_type != 'Polygon' or base.is_empty:
        base = poly
    rot = lambda p, t: p @ np.array([[math.cos(t), math.sin(t)], [-math.sin(t), math.cos(t)]])
    rings = []
    for ring in (base.exterior, *base.interiors):
        rings.append(_regular_ring(rot(np.asarray(ring.coords)[:-1, :2], -th), tol))
    for ax in 'UV':                                          # walls on nearly the same line share it
        es = sorted((g for r in rings for g in r if g[0] == ax), key=lambda g: g[1])
        i = 0
        while i < len(es):
            j = i + 1
            while j < len(es) and es[j][1] - es[i][1] < 0.22:
                j += 1
            m = sum(g[1] * g[2] for g in es[i:j]) / sum(g[2] for g in es[i:j])
            for g in es[i:j]:
                g[1] = m
            i = j
    try:
        rr = [rot(np.array(_close_ring(r)), th) for r in rings if len(r) >= 3]
        q = Polygon(rr[0], rr[1:])
        q = shapely.simplify(q, 0.02)
        if (q.is_valid and q.geom_type == 'Polygon' and abs(q.area / poly.area - 1) < 0.07
                and q.symmetric_difference(poly).area < 0.13 * poly.length + 0.2 and q.hausdorff_distance(poly) < 0.75):
            return shapely.orient_polygons(q)
    except (ValueError, IndexError, ZeroDivisionError, shapely.GEOSException):
        pass
    return shapely.orient_polygons(base if base.is_valid else poly.buffer(0))


# ── the choice of parts ──────────────────────────────────────────────────────────────────────────────────────────────
class Scene:
    """Pixels of one building: x, y, z of the inner pixels (roof data) and w, the area one of them stands for."""

    def __init__(self, poly, x, y, z, max_px=2600):
        self.poly = poly
        if len(x) > max_px:
            step = len(x) / max_px
            i = np.unique((np.arange(max_px) * step).astype(int))
            x, y, z = x[i], y[i], z[i]
        self.x, self.y, self.z = x.astype(float), y.astype(float), z.astype(float)
        self.w = poly.area / max(len(self.x), 1)
        n = len(self.x)                                     # the search runs on a random sample, the refit on all pixels
        self.sub = np.sort(np.random.default_rng(7).choice(n, SAMPLE, False)) if n > SAMPLE else np.arange(n)
        a = poly.area
        self.lam = 1.5 + 0.004 * a                          # price of one more part
        self.lam_end, self.lam_asym = 0.45 + 0.0008 * a, 0.9 + 0.002 * a


def _wall_lines(poly, th, extra=()):
    """Positions of walls parallel to v (→ U) and to u (→ V) in the frame th, plus free ends of oblique joints."""
    c, s = math.cos(th), math.sin(th)
    L = ([], [])
    allp = []
    for ring in (poly.exterior, *poly.interiors):
        p = np.asarray(ring.coords)[:, :2]
        q = np.stack([p[:, 0] * c + p[:, 1] * s, -p[:, 0] * s + p[:, 1] * c], 1)
        allp.append(q)
        for i in range(len(q) - 1):
            d = q[i + 1] - q[i]
            ln = math.hypot(*d)
            if ln < 0.3:
                continue
            sn = abs(d[1]) / ln
            if sn < 0.14:
                L[1].append(((q[i][1] + q[i + 1][1]) / 2, ln))
                L[0].append((q[i][0], 0.1))
                L[0].append((q[i + 1][0], 0.1))
            elif sn > 0.99:
                L[0].append(((q[i][0] + q[i + 1][0]) / 2, ln))
                L[1].append((q[i][1], 0.1))
                L[1].append((q[i + 1][1], 0.1))
    q = np.vstack(allp)
    for ax in (0, 1):
        L[ax].append((q[:, ax].min(), 1.0))
        L[ax].append((q[:, ax].max(), 1.0))
    for ax, pos, wt in extra:
        L[ax].append((pos, wt))
    out = []
    for ax in (0, 1):
        ls = sorted(L[ax])
        groups, i = [], 0
        while i < len(ls):
            j = i + 1
            while j < len(ls) and ls[j][0] - ls[i][0] < 0.35:
                j += 1
            wt = sum(g[1] for g in ls[i:j])
            top = max(ls[i:j], key=lambda g: g[1])
            groups.append((top[0], wt))
            i = j
        groups = sorted(sorted(groups, key=lambda g: -g[1])[:11])
        out.append(np.array([g[0] for g in groups]))
    return out


def _candidates(sc, th, lines, limit=420):
    """Fits every roof shape in every rectangle spanned by the lines."""
    c, s = math.cos(th), math.sin(th)
    u, v = sc.x * c + sc.y * s, -sc.x * s + sc.y * c
    mix = np.random.default_rng(3).permutation(len(u))
    u, v, z = u[mix], v[mix], sc.z[mix]
    U, V = lines
    rects = [(a, b, e, d) for i, a in enumerate(U) for b in U[i + 1:] for j, e in enumerate(V) for d in V[j + 1:]
             if b - a > 1.3 and d - e > 1.3]
    if not rects:
        return []
    R = np.array(rects)
    cnt = _count(u, v, R)
    area = (R[:, 1] - R[:, 0]) * (R[:, 3] - R[:, 2])
    keep = (cnt >= 5) & (cnt * sc.w > 0.45 * area)
    R, cnt, area = R[keep], cnt[keep], area[keep]
    if len(R) > limit * 2:
        o = np.argsort(-cnt)[:limit * 2]
        R, area = R[o], area[o]
    prep = sc.poly
    polys = np.array([rect_poly(th, r) for r in R])
    if len(polys) == 0:
        return []
    cover = shapely.area(shapely.intersection(polys, prep)) / area
    o = np.where(cover > 0.8)[0]
    o = o[np.argsort(-area[o] * cover[o])][:limit]
    out = []
    for i in o:
        a, b, e, d = R[i]
        m = min(0.2, 0.06 * min(b - a, d - e))
        idx = np.where((u > a + m) & (u < b - m) & (v > e + m) & (v < d - m))[0]
        if len(idx) < 5:
            continue
        w = sc.w * len(idx) / min(len(idx), FIT_SAMPLE)
        idx = idx[:FIT_SAMPLE]
        kind, P, K, C = _fit_rect(u[idx], v[idx], z[idx], len(idx), a, b, e, d, w, sc.lam_end, sc.lam_asym)
        order = np.argsort(C)
        for rank, k in enumerate(order[:3]):
            if C[k] > 1e8 or (rank and C[k] > C[order[0]] + 0.5 * area[i]):
                break
            out.append(Part(th, tuple(R[i]), int(kind[k]), int((k - 1) if kind[k] == 1 else (k - 3) if kind[k] == 2 else 0),
                            to_xy(P[k, :K[k]].copy(), th)))
    return out


@njit(cache=True)
def _count(u, v, R):
    out = np.zeros(len(R), np.int64)
    for i in range(len(R)):
        for j in range(len(u)):
            if R[i, 0] < u[j] < R[i, 1] and R[i, 2] < v[j] < R[i, 3]:
                out[i] += 1
    return out


def _heights(sc, parts, sub=None):
    """parts × pixels, −1e6 outside the rectangle (or domain)."""
    x, y = (sc.x, sc.y) if sub is None else (sc.x[sub], sc.y[sub])
    M = np.full((len(parts), len(x)), -1e6)
    for i, p in enumerate(parts):
        if p.domain is not None:
            m = shapely.contains_xy(p.domain, x, y)
        else:
            u, v = p.uv(x, y)
            a, b, c, d = p.rect
            m = (u >= a - 1e-6) & (u <= b + 1e-6) & (v >= c - 1e-6) & (v <= d + 1e-6)
        if m.any():
            M[i, m] = p.z(x[m], y[m])
    return M


def _total(sc, F):
    return float(np.where(F < -1e5, UNCOVERED, cost_of(F, sc.z)).sum() * sc.w)


def _price(sc, p):
    if p.tag.get('low'):
        return 0.45 * sc.lam
    return sc.lam + (len(p.planes) - 2) * sc.lam_end * 0.5 * (p.kind == GABLE) + (0.3 if p.kind != FLAT else 0)


@njit(cache=True, fastmath=True)
def _with_each(M, F, z, w):
    """Cost of the roof max(F, M[i]) for every part i."""
    out = np.empty(len(M))
    for i in range(len(M)):
        c = 0.0
        for j in range(len(z)):
            f = max(M[i, j], F[j])
            c += UNCOVERED if f < -1e5 else _cost(z[j] - f)
        out[i] = c * w
    return out


def _greedy(M, z, w, price, S, max_parts):
    """Adds the part with the largest gain until nothing pays."""
    F = M[S].max(0) if S else np.full(M.shape[1], -1e6)
    cur = float(np.where(F < -1e5, UNCOVERED, cost_of(F, z)).sum() * w) + price[S].sum()
    while len(S) < max_parts:
        cost = _with_each(M, F, z, w) + price + price[S].sum()
        for i in np.argsort(cost)[:12]:
            if cost[i] >= cur - 1e-6:
                return S, cur
            vis = M[i] > F + 0.02
            if vis.sum() < 4 or (S and np.mean(np.abs(z[vis] - M[i][vis]) < 0.3) < 0.55):
                continue
            S, F, cur = S + [int(i)], np.maximum(M[i], F), cost[i]
            break
        else:
            return S, cur
    return S, cur


def _search(sc, parts, max_parts, starts=5):
    if not parts:
        return [], 1e9
    z, w = sc.z[sc.sub], sc.w * len(sc.z) / len(sc.sub)
    M = _heights(sc, parts, sc.sub)
    price = np.array([_price(sc, p) for p in parts])
    single = _with_each(M, np.full(len(z), -1e6), z, w) + price
    if len(parts) > 700:                                     # parts that explain nothing on their own never help
        size = (M > -1e5).sum(1)
        gain = (UNCOVERED * size * w - (single - UNCOVERED * (len(z) - size) * w)) / np.maximum(size, 1)
        keep = np.union1d(np.argsort(-gain)[:450], np.argsort(single)[:250])
        parts, M, price, single = [parts[i] for i in keep], M[keep], price[keep], single[keep]
    best, bc, seen = None, 1e18, {}
    for s in np.argsort(single)[:starts]:
        S, c = _greedy(M, z, w, price, [int(s)], max_parts)
        for _ in range(3):                                   # drop or exchange parts
            if (k := frozenset(S)) in seen:
                break
            seen[k] = c
            improved = False
            for i in list(S):
                T, ct = _greedy(M, z, w, price, [j for j in S if j != i], max_parts)
                if ct < c - 1e-6:
                    S, c, improved = T, ct, True
                    break
            if not improved:
                break
        if c < bc:
            best, bc = S, c
    return [parts[i] for i in best], bc


def _misfit_lines(sc, F, th, px):
    """Bounding boxes of connected misfit areas → extra lines in the frame th."""
    from scipy import ndimage
    r = sc.z - F
    ix, iy = np.round(sc.x / px).astype(int), np.round(sc.y / px).astype(int)
    ix -= ix.min()
    iy -= iy.min()
    out = []
    c, s = math.cos(th), math.sin(th)
    for sign in (1, -1):
        g = np.zeros((iy.max() + 1, ix.max() + 1), bool)
        bad = r * sign > 0.3
        g[iy[bad], ix[bad]] = True
        lab, n = ndimage.label(g)
        if not n:
            continue
        l = lab[iy, ix] * bad
        cnt = np.bincount(l, minlength=n + 1)
        for k in np.argsort(-cnt[1:])[:4] + 1:
            if cnt[k] * px * px < 1.4:
                continue
            m = l == k
            u, v = sc.x[m] * c + sc.y[m] * s, -sc.x[m] * s + sc.y[m] * c
            for ax, q in ((0, u), (1, v)):
                lo, hi = np.percentile(q, (4, 96))
                out += [(ax, lo - px / 2, 0.8), (ax, hi + px / 2, 0.8)]
    return out


# ── joins, refit, harmony ────────────────────────────────────────────────────────────────────────────────────────────
def _eval(sc, parts):
    M = _heights(sc, parts)
    return _total(sc, M.max(0)), M


def _minus(a, b):
    """a − b, on a grid of a millimetre where the exact answer fails (GEOS: "should never reach here")."""
    try:
        return a.difference(b)
    except shapely.errors.GEOSException:
        return shapely.difference(shapely.union_all(polygons(a)), shapely.union_all(polygons(b)), grid_size=0.001)


def _either(a, b):
    try:
        return a.union(b)
    except shapely.errors.GEOSException:
        return shapely.union_all([*polygons(a), *polygons(b)], grid_size=0.001)


def _join(sc, parts):
    """Runs gable wings into their neighbours: up to the neighbour's ridge (T) or to the bisector (mitre)."""
    for p in parts:
        p.domain = rect_poly(p.th, p.rect).intersection(sc.poly)
    cur, _ = _eval(sc, parts)
    for i, p in enumerate(parts):
        if p.kind != GABLE:
            continue
        for end in (0, 1):
            a, b, c, d = p.rect
            r = list(p.rect)
            k = end + 2 * p.axis
            half = ((d - c) if p.axis == 0 else (b - a)) / 2
            best = None
            for j, q in enumerate(parts):
                if j == i or q.dormer:
                    continue
                ring = rect_poly(p.th, tuple(r[m] + (0.5 if m % 2 else -0.5) if m == k else r[m] for m in range(4)))
                if _minus(ring.intersection(q.domain), p.domain).area < 0.5 * half * 0.5:
                    continue
                far = list(r)
                far[k] += (1 if end else -1) * max(q.rect[1] - q.rect[0], q.rect[3] - q.rect[2])
                long = rect_poly(p.th, tuple(far))
                planes = to_uv(p.planes, p.th)               # without the hip at this end
                keep = [m for m in range(len(planes)) if m < 2 or planes[m, 1 + p.axis] * (1 if end else -1) > 0]
                open_planes = p.planes[keep]
                pr, pd = p.ridge_line()
                mid = np.array(p.domain.representative_point().coords[0])
                if q.kind == GABLE:
                    qr, qd = q.ridge_line()
                    qn = np.array([-qd[1], qd[0]])
                    if np.dot(mid - qr, qn) < 0:
                        qn = -qn
                    cross = pd[0] * qd[1] - pd[1] * qd[0]
                    trials = [('T', long.intersection(halfplane(qr, qn)), None)]
                    if abs(cross) > 0.2 and abs(p.top - q.top) < 0.4:
                        t = ((qr[0] - pr[0]) * qd[1] - (qr[1] - pr[1]) * qd[0]) / cross
                        x = pr + pd * t                      # the ridges meet here
                        dp, dq = mid - x, np.array(q.domain.representative_point().coords[0]) - x
                        dp, dq = dp / (np.hypot(*dp) + 1e-9), dq / (np.hypot(*dq) + 1e-9)
                        if np.hypot(*(dp - dq)) > 0.3 and np.hypot(*(x - mid)) < 80:
                            hp = halfplane(x, dp - dq)
                            trials.append(('M', rect_poly(p.th, tuple(far)).intersection(hp), hp))
                else:
                    trials = [('F', _either(long.intersection(q.domain), p.domain), None)]
                for name, dom, hp in trials:
                    dom = _either(dom.intersection(sc.poly), p.domain if name != 'M' else Polygon())
                    if dom.is_empty:
                        continue
                    if dom.geom_type != 'Polygon':
                        gs = [g for g in getattr(dom, 'geoms', [dom]) if g.geom_type == 'Polygon']
                        if not gs:
                            continue
                        dom = max(gs, key=lambda g: g.intersection(p.domain).area)
                    old = p.domain, p.planes, q.domain
                    p.domain, p.planes = dom, open_planes
                    if name == 'M':
                        qa = list(q.rect)
                        for m in range(2):
                            kk = m + 2 * q.axis
                            qa[kk] += (1 if m else -1) * 2 * half
                        qd2 = rect_poly(q.th, tuple(qa)).intersection(sc.poly)
                        qd2 = _either(_minus(qd2, hp), _minus(q.domain, hp))
                        q.domain = max(qd2.geoms, key=lambda g: g.area) if qd2.geom_type != 'Polygon' and hasattr(qd2, 'geoms') and len(qd2.geoms) else qd2
                        if q.domain.is_empty:
                            p.domain, p.planes, q.domain = old
                            continue
                    c1, _ = _eval(sc, parts)
                    new = p.domain, p.planes, q.domain
                    p.domain, p.planes, q.domain = old
                    c1 -= 0.25 + (0.25 if name == 'M' else 0) * 0  # a closed joint is worth a little misfit
                    if c1 < cur and (best is None or c1 < best[0]):
                        best = (c1, new, q)
            if best:
                cur = best[0]
                p.domain, p.planes, best[2].domain = best[1]
    return parts


def _domain_rest(sc, parts):
    """Footprint without a part: continue the neighbour that fits best."""
    for p in parts:
        p.domain = max(polygons(p.domain), key=lambda g: g.area, default=Polygon())
    parts = [p for p in parts if p.domain.area > 0.01]
    cover = shapely.union_all([p.domain for p in parts], grid_size=0.001)
    rest = sc.poly.difference(cover.buffer(0.004))
    for g in polygons(rest):
        if g.area < 0.002:
            continue
        g = max(polygons(g.buffer(0.006, join_style='mitre').intersection(sc.poly)), key=lambda h: h.area)
        inside = shapely.contains_xy(g, sc.x, sc.y)
        best, bc = None, 1e9
        ring = g.buffer(0.05)
        for p in parts:
            touch = ring.intersection(p.domain).area
            if touch < 1e-4:
                continue
            c = -touch * 0.3
            if inside.sum() >= 3:
                c += cost_of(p.z(sc.x[inside], sc.y[inside]), sc.z[inside]).sum() * sc.w
            if c < bc:
                best, bc = p, c
        own = None
        if inside.sum() >= 8 and g.area > 2.0:
            lvl = float(np.median(sc.z[inside]))
            c = cost_of(np.full(inside.sum(), lvl), sc.z[inside]).sum() * sc.w + sc.lam * 0.8
            if c < bc:
                own = lvl
        if own is not None or best is None:
            lvl = own if own is not None else (float(np.median(sc.z[inside])) if inside.any() else parts[0].top - 0.5 if parts else float(np.median(sc.z)))
            th = parts[0].th if parts else directions(sc.poly)[0]
            q = Part(th, _bounds_in(g, th), FLAT, 0, np.array([[lvl, 0.0, 0.0]]), g)
            parts.append(q)
        else:
            u = best.domain.union(g, grid_size=0.001)
            if u.geom_type == 'Polygon':
                best.domain = u
            else:
                q = Part(best.th, best.rect, best.kind, best.axis, best.planes, g, best.dormer)
                parts.append(q)
    return parts


def _bounds_in(g, th):
    p = np.asarray(g.exterior.coords)
    c, s = math.cos(th), math.sin(th)
    u, v = p[:, 0] * c + p[:, 1] * s, -p[:, 0] * s + p[:, 1] * c
    return float(u.min()), float(u.max()), float(v.min()), float(v.max())


def _refit(sc, parts):
    """Least squares of every part on the pixels where it is the visible one."""
    for _ in range(2):
        M = _heights(sc, parts)
        top = M.argmax(0)
        F = M.max(0)
        for i, p in enumerate(parts):
            m = (top == i) & (np.abs(sc.z - F) < 0.5)
            if m.sum() < 8:
                continue
            q = to_uv(p.planes, p.th)
            u, v = p.uv(sc.x[m], sc.y[m])
            z = sc.z[m]
            r = z - F[m]
            w = 1 / (1 + (r / 0.18) ** 2) ** 2
            if p.kind == FLAT:
                q[0, 0] = np.sum(w * z) / w.sum()
            elif p.kind == MONO:
                t = (u, v)[p.axis]
                A = np.stack([np.ones_like(t), t], 1)
                sol = np.linalg.lstsq(A * np.sqrt(w)[:, None], z * np.sqrt(w), rcond=None)[0]
                if abs(sol[1] - q[0, 1 + p.axis]) < 0.12:
                    q[0, 0], q[0, 1 + p.axis] = sol
            else:
                k = 2 - p.axis                               # column of the cross direction
                t = (v, u)[p.axis]
                s1, s2 = q[0, k], -q[1, k]
                v0 = (q[1, 0] - q[0, 0]) / (s1 + s2)
                zr = q[0, 0] + s1 * v0
                hips = q[2:]
                on = np.argmin(q[:, 0, None] + q[:, 1, None] * u + q[:, 2, None] * v, axis=0) < 2
                if on.sum() < 8:
                    continue
                if abs(s1 - s2) < 1e-6:
                    A = np.stack([np.ones(on.sum()), -np.abs(t[on] - v0)], 1)
                    sol = np.linalg.lstsq(A * np.sqrt(w[on])[:, None], z[on] * np.sqrt(w[on]), rcond=None)[0]
                    if not (0.05 < sol[1] < 2.4 and abs(sol[0] - zr) < 0.5):
                        continue
                    z1, n1, n2 = sol[0], sol[1], sol[1]
                else:
                    z1, n1, n2 = zr, s1, s2
                q[0, 0], q[0, k] = z1 - n1 * v0, n1
                q[1, 0], q[1, k] = z1 + n2 * v0, -n2
                hips[:, 0] += z1 - zr
            p.planes = to_xy(q, p.th)
    return parts


def _harmonise(sc, parts):
    """Wings with almost the same ridge height or pitch get the same one; kept when the data do not mind."""
    before, _ = _eval(sc, parts)
    old = [p.planes.copy() for p in parts]
    g = [p for p in parts if p.kind == GABLE]
    for p in sorted(g, key=lambda p: -p.domain.area):
        for q in g:
            if q is p or q.tag.get('locked') or q.domain.area > p.domain.area:
                continue
            a, b = to_uv(p.planes, p.th), to_uv(q.planes, q.th)
            sp, sq = abs(a[0, 2 - p.axis]), abs(b[0, 2 - q.axis])
            if abs(p.top - q.top) < 0.22:
                q.planes[:, 0] += _ridge(p) - _ridge(q)
                q.tag['locked'] = True
            if abs(math.degrees(math.atan(sp) - math.atan(sq))) < 2.5 and abs(b[0, 2 - q.axis] + b[1, 2 - q.axis]) < 1e-6 \
                    and abs(a[0, 2 - p.axis] + a[1, 2 - p.axis]) < 1e-6:
                k = 2 - q.axis
                v0 = (b[1, 0] - b[0, 0]) / (2 * sq)
                zr = _ridge(q)
                b[0, 0], b[0, k], b[1, 0], b[1, k] = zr - sp * v0, sp, zr + sp * v0, -sp
                b[2:, 0] += zr - (to_uv(q.planes, q.th)[0, 0] + sq * v0)
                q.planes = to_xy(b, q.th)
    f = [p for p in parts if p.kind == FLAT]
    for p in sorted(f, key=lambda p: -p.domain.area):
        for q in f:
            if q is not p and q.domain.area <= p.domain.area and abs(q.planes[0, 0] - p.planes[0, 0]) < 0.12:
                q.planes[0, 0] = p.planes[0, 0]
    after, _ = _eval(sc, parts)
    if after > before + 0.03 * sc.poly.area + 0.3:
        for p, o in zip(parts, old):
            p.planes = o
    return parts


def _ridge(p):
    q = to_uv(p.planes, p.th)
    k = 2 - p.axis
    v0 = (q[1, 0] - q[0, 0]) / (q[0, k] - q[1, k])
    return q[0, 0] + q[0, k] * v0


def _dormers(sc, parts, px, max_new):
    """Cross gables and dormers: compact areas above a pitched roof, tied to the wall line or standing in the slope."""
    from scipy import ndimage
    for _ in range(max_new):
        M = _heights(sc, parts)
        F = M.max(0)
        top = M.argmax(0)
        cur = _total(sc, F)
        r = sc.z - F
        ix, iy = np.round(sc.x / px).astype(int), np.round(sc.y / px).astype(int)
        g = np.zeros((np.ptp(iy) + 1, np.ptp(ix) + 1), bool)
        bad = r > 0.28
        g[iy[bad] - iy.min(), ix[bad] - ix.min()] = True
        lab, n = ndimage.label(g)
        if not n:
            return parts
        l = lab[iy - iy.min(), ix - ix.min()] * bad
        cnt = np.bincount(l, minlength=n + 1)
        best, bc = None, cur
        for k in np.argsort(-cnt[1:])[:6] + 1:
            if cnt[k] * sc.w < 1.0:
                break
            m = l == k
            h = parts[int(np.bincount(top[m]).argmax())]
            if h.kind != GABLE or h.dormer:
                continue
            u, v = h.uv(sc.x, sc.y)
            if h.axis == 1:
                u, v = v, u
                a, b, c, d = h.rect[2], h.rect[3], h.rect[0], h.rect[1]
            else:
                a, b, c, d = h.rect
            u0, u1 = np.percentile(u[m], (3, 97))
            v0, v1 = np.percentile(v[m], (3, 97))
            u0, u1, v0, v1 = u0 - px / 2, u1 + px / 2, v0 - px / 2, v1 + px / 2
            vm = (c + d) / 2
            if u1 - u0 < 1.0 or v1 - v0 < 0.9 or u1 - u0 > 0.75 * (b - a) + 2:
                continue
            low = (v0 + v1) / 2 < vm                         # on the slope below or above the ridge line
            fronts = {0.0}
            if low and v0 - c < 1.0:
                fronts = {c}
            elif not low and d - v1 < 1.0:
                fronts = {d}
            else:
                fronts = {v0 if low else v1}
            for fr in fronts:
                lo, hi = (fr, vm) if low else (vm, fr)
                for grow in (-0.3, 0.0, 0.3, 0.6):
                    ua, ub = max(a, u0 - grow), min(b, u1 + grow)
                    if ub - ua < 1.2 or hi - lo < 0.9:
                        continue
                    s = (u >= ua) & (u <= ub) & (v >= lo) & (v <= hi)
                    f = s & (r > 0.1)
                    if f.sum() < 5:
                        continue
                    um = (ua + ub) / 2
                    zf, uf, vf = sc.z[f], u[f], v[f]
                    shapes = []
                    zr, q = _line(np.abs(uf - um), zf, len(zf))  # cross gable
                    if 0.2 < -q < 2.4:
                        q = -q
                        shapes.append((GABLE, np.array([[zr - q * um, q, 0], [zr + q * um, -q, 0]])))
                    shapes.append((FLAT, np.array([[_mode(zf, len(zf)), 0, 0]])))
                    p0, q0 = _line(vf, zf, len(zf))          # shed dormer: falls towards the eave
                    if 0.03 < abs(q0) < 0.9 and (q0 > 0) == low:
                        shapes.append((MONO, np.array([[p0, 0, q0]])))
                    for kd, pl in shapes:
                        zp = np.min(pl[:, 0, None] + pl[:, 1, None] * u[s] + pl[:, 2, None] * v[s], axis=0)
                        vis = zp > F[s] + 0.05
                        if vis.sum() < 5 or np.mean(np.abs(sc.z[s][vis] - zp[vis]) < 0.32) < 0.62:
                            continue
                        N = F.copy()
                        N[s] = np.maximum(F[s], zp)
                        cc = _total(sc, N) + sc.lam * 0.62 + (0.25 if kd != FLAT else 0.35)
                        if cc < bc - 1e-6:
                            rect = (ua, ub, lo, hi)
                            pl2 = pl
                            if h.axis == 1:
                                rect = (lo, hi, ua, ub)
                                pl2 = pl[:, [0, 2, 1]]
                            ax = (1 - h.axis) if kd == GABLE else (1 - h.axis if kd == MONO else 0)
                            best, bc = Part(h.th, rect, kd, ax, to_xy(pl2.astype(float), h.th), None, True), cc
        if best is None:
            return parts
        best.domain = rect_poly(best.th, best.rect).intersection(sc.poly)
        if best.domain.geom_type != 'Polygon' or best.domain.area < 1:
            return parts
        parts.append(best)
    return parts


def reconstruct(poly, x, y, z, px=0.4):
    """→ parts, statistics. poly: regularised footprint; x, y, z: roof pixels (already inside, edges trimmed)."""
    sc = Scene(poly, x, y, z)
    ths = directions(poly)
    area = poly.area
    max_parts = int(np.clip(3 + area / 60, 3, 16))
    lines = [_wall_lines(poly, t) for t in ths]
    cand = [p for t, l in zip(ths, lines) for p in _candidates(sc, t, l)]
    parts, cost = _search(sc, cand, max_parts)
    for _ in range(2 if area > 18 else 0):
        if parts and cost < 0.05 * area + sc.lam * 1.05:
            break
        F = _heights(sc, parts).max(0) if parts else np.full(len(sc.z), float(np.median(sc.z)))
        F = np.where(F < -1e5, np.median(sc.z), F)
        more = []
        for t in ths[:2]:
            ex = _misfit_lines(sc, F, t, px if len(x) == len(sc.x) else px * math.sqrt(len(x) / len(sc.x)))
            if ex:
                more += _candidates(sc, t, _wall_lines(poly, t, ex), 500)
        if not more:
            break
        new, c2 = _search(sc, (parts or []) + more, max_parts)
        if c2 >= cost - 0.2:
            break
        parts, cost = new, c2
    if not parts:
        parts = [Part(ths[0], _bounds_in(poly, ths[0]), FLAT, 0, np.array([[float(np.median(sc.z)) if len(sc.z) else 2.5, 0.0, 0.0]]))]
    parts = _join(sc, parts)
    parts = _refit(sc, parts)
    parts = _harmonise(sc, parts)
    if any(p.kind == GABLE for p in parts) and len(x) == len(sc.x):
        parts = _dormers(sc, parts, px, int(np.clip(1 + area / 45, 1, 8)))
    parts = _domain_rest(sc, parts)
    F = _heights(sc, parts).max(0)
    ok = F > -1e5
    r = (sc.z - F)[ok]
    st = {'n': int(len(r)), 'rmse': float(np.sqrt(np.mean(r ** 2))) if len(r) else np.nan,
          'mad': float(np.median(np.abs(r))) if len(r) else np.nan,
          'inlier': float(np.mean(np.abs(r) < 0.3)) if len(r) else 0.0,
          'rmse90': float(np.sqrt(np.mean(np.sort(r ** 2)[:max(1, int(0.9 * len(r)))]))) if len(r) else np.nan}
    return parts, st


# ── reed ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
def thatched(poly, x, y, z, px=0.4):
    """The roofs of old thatched houses: a few straight gabled bodies. The swellings of the reed over doors and windows are no
    parts of the roof but come back as a list. → parts, bumps, share of the roof that is explained; None if this is no such roof."""
    sc = Scene(poly, x, y, z)
    sc.lam *= 3.2
    ths = directions(poly)[:2]
    low = np.percentile(z, 45)
    cand = []
    for t in ths:
        for p in _candidates(sc, t, _wall_lines(poly, t)):
            a, b, c, d = p.rect
            wide = (d - c) if p.axis == 0 else (b - a)
            if p.kind == GABLE:
                if wide > 3.2 and 0.5 < math.hypot(*p.planes[0][1:]) < 1.8:
                    cand.append(p)
            elif (b - a) * (d - c) < 0.4 * poly.area and p.top < low:
                p.tag['low'] = True                              # a shed or a lean-to at the side
                cand.append(p)
    parts, _ = _search(sc, cand, 5)
    if not any(p.kind == GABLE for p in parts):
        return None
    parts = _one_ridge(sc, parts)
    parts = _harmonise(sc, _refit(sc, _join(sc, parts)))
    bumps = []
    if len(x) == len(sc.x):
        keep = list(parts)
        sc.lam /= 3.2
        for p in _dormers(sc, list(parts), px, 8):
            if any(p is q for q in keep):
                continue
            host = max((q for q in keep if q.kind == GABLE), key=lambda q: q.domain.intersection(p.domain).area)
            bumps.append(_bump(sc, p, host))
    parts = _domain_rest(sc, parts)
    if not any(p.kind == GABLE for p in parts) or sum(p.domain.area for p in parts if p.kind != GABLE) > 0.4 * poly.area:
        return None
    F = _heights(sc, parts).max(0)
    r = sc.z - F
    free = np.ones(len(r), bool)
    for b in bumps:
        free &= ~shapely.contains_xy(b.pop('domain').buffer(0.3), sc.x, sc.y)
    r = r[free & (F > -1e5)]
    return parts, bumps, float(np.mean(np.abs(r) < 0.35)) if len(r) else 0.0


def _one_ridge(sc, parts):
    """Bodies one behind the other under the same ridge become one."""
    parts = sorted(parts, key=lambda p: -(p.rect[1] - p.rect[0]) * (p.rect[3] - p.rect[2]))
    i = 0
    while i < len(parts):
        p = parts[i]
        for q in parts[i + 1:]:
            if abs(p.th - q.th) > 1e-6 or p.axis != q.axis or p.kind != GABLE or q.kind != GABLE:
                continue
            k, m = 2 * p.axis, 2 - 2 * p.axis                    # along and across the ridge
            mid = abs((p.rect[m] + p.rect[m + 1]) / 2 - (q.rect[m] + q.rect[m + 1]) / 2)
            wide = abs((p.rect[m + 1] - p.rect[m]) - (q.rect[m + 1] - q.rect[m]))
            gap = max(p.rect[k], q.rect[k]) - min(p.rect[k + 1], q.rect[k + 1])
            if mid > 0.7 or wide > 1.6 or gap > 1.5 or abs(_ridge(p) - _ridge(q)) > 0.75:
                continue
            r = list(p.rect)
            r[k], r[k + 1] = min(p.rect[k], q.rect[k]), max(p.rect[k + 1], q.rect[k + 1])
            planes, closed = [*to_uv(p.planes, p.th)[:2]], set()
            for g in (p, q):                                     # the hips at both ends stay, one in the middle of the new body goes
                for h in to_uv(g.planes, g.th)[2:]:
                    end = 0 if h[1 + g.axis] > 0 else 1
                    if end not in closed and abs(g.rect[k + end] - r[k + end]) < 0.3:
                        planes.append(h)
                        closed.add(end)
            p.rect, p.planes = tuple(r), to_xy(np.array(planes), p.th)
            parts = [g for g in parts if g is not q]
            break
        else:
            i += 1
    return parts


def _bump(sc, p, host):
    """Swelling p on the roof `host`: the middle of its front, its width, how far the front stands back from the eave, and the height
    of the reed above the slope: close to the eave (a gable over a door rises there) and at its highest."""
    a, b, c, d = host.rect
    pa, pb, pc, pd = p.rect
    u, v = p.uv(sc.x, sc.y)
    if host.axis == 0:
        mid, wide, low = (pa + pb) / 2, pb - pa, (pc + pd) / 2 < (c + d) / 2
        edge, front, along, deep = *((c, pc) if low else (d, pd)), u, v
    else:
        mid, wide, low = (pc + pd) / 2, pd - pc, (pa + pb) / 2 < (a + b) / 2
        edge, front, along, deep = *((a, pa) if low else (b, pb)), v, u
    back = (deep - edge) * (1 if low else -1)
    r = sc.z - host.z(sc.x, sc.y)
    core = np.abs(along - mid) < 0.5
    at = core & (back > 0.38) & (back < 1.05)
    all_ = core & (back > 0) & (back < 3.5)
    q = (mid, edge) if host.axis == 0 else (edge, mid)
    co, si = math.cos(p.th), math.sin(p.th)
    return {'x': q[0] * co - q[1] * si, 'y': q[0] * si + q[1] * co, 'wide': float(wide), 'back': float(abs(front - edge)),
            'low': float(np.median(r[at])) if at.any() else 0.0, 'high': float(np.percentile(r[all_], 90)) if all_.any() else 0.0, 'domain': p.domain}
