"""Mesh of the inland water (water.bin.gz): level surfaces for lakes and canals, draped ribbons for streams."""
from __future__ import annotations

import math

import numpy as np
import shapely

from .bundle import write_bundle
from .geo import Frame

LAKE, POND, CANAL, STREAM, DITCH, POOL, HARBOUR = range(7)
NAMES = ['lake', 'pond', 'canal', 'stream', 'ditch', 'bog_pool', 'harbour_basin']
#: deepest point in metres, distance from the bank where it is reached
DEPTH = {LAKE: (2.0, 5.0), POND: (1.2, 2.5), CANAL: (4.0, 5.0), POOL: (0.8, 2.0), HARBOUR: (3.0, 3.0)}
CELL = 256.0  # polygons are cut into cells, so that long triangles do not cut through the Earth's curve


class WaterMesh:
    def __init__(self, area):
        self.area, self.frame, self.count = area, Frame(area), 0
        self.col = {k: [] for k in ('px', 'pz', 'py', 'wKind', 'wFlow', 'wDepth', 'index')}

    def _add(self, e, n, h, kind, flow, depth, tri):
        x, y, z = self.frame.from_utm(e, n, h)
        for k, v in zip(self.col, (x, z, y, np.full(len(x), kind, np.uint8), flow.astype(np.int8), np.round(depth * 10).astype(np.uint8),
                                   np.asarray(tri, np.uint32) + self.count)):
            self.col[k].append(v)
        self.count += len(x)

    def still(self, poly, kind, level):
        """Level water inside a polygon (projected metres), deeper towards the middle."""
        from mapbox_earcut import triangulate_float64
        deepest, reach = DEPTH[kind]
        inner = poly.buffer(-reach).simplify(0.3)
        x0, y0, x1, y1 = poly.bounds
        for part in ([poly] if inner.is_empty else [poly.difference(inner), inner]):
            cells = [part]
            if max(x1 - x0, y1 - y0) > CELL:
                gx, gy = (np.arange(math.floor(a / CELL), math.ceil(b / CELL)) * CELL for a, b in ((x0, x1), (y0, y1)))
                cells = [part.intersection(shapely.box(a, b, a + CELL, b + CELL)) for a in gx for b in gy]
            for q in shapely.get_parts(cells):
                if q.geom_type != 'Polygon' or q.area < 0.01:
                    continue
                rings = [shapely.get_coordinates(r)[:-1] for r in (q.exterior, *q.interiors)]
                xy = np.concatenate(rings)
                tri = triangulate_float64(xy, np.cumsum([len(r) for r in rings]).astype(np.uint32)).reshape(-1, 3)
                # upward normals: counter-clockwise from above in (east, north) = in the x-east / z-south frame seen from +y
                a, b, c = xy[tri[:, 0]], xy[tri[:, 1]], xy[tri[:, 2]]
                size = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
                tri, size = tri[np.abs(size) > 1e-6], size[np.abs(size) > 1e-6]
                tri[size < 0] = tri[size < 0][:, ::-1]
                d = shapely.distance(shapely.points(xy), poly.boundary)
                dep = 0.2 + (deepest - 0.2) * np.clip(d / reach, 0, 1) if not inner.is_empty else np.full(len(xy), max(0.3, deepest * 0.4))
                self._add(xy[:, 0], xy[:, 1], level, kind, np.zeros((len(xy), 2)), dep, tri.ravel())

    def ribbon(self, c, hw, level, kind, speed):
        """Running water along a centre line (n × 2), half width, level and speed (m/s) per point → outline polygon."""
        t = np.gradient(c, axis=0)
        t /= np.maximum(np.hypot(*t.T), 1e-6)[:, None]
        nrm = np.c_[t[:, 1], -t[:, 0]]
        reach = hw + 0.35  # the banks of the terrain cut the ribbon, that gives the natural water's edge
        xy = np.stack([c - nrm * reach[:, None], c, c + nrm * reach[:, None]], 1).reshape(-1, 2)
        k = np.arange(len(c) - 1)[:, None] * 3
        # left, middle, right going downstream; counter-clockwise from above
        tri = np.concatenate([k + [0, 1, 3], k + [1, 4, 3], k + [1, 2, 4], k + [2, 5, 4]], 1)
        flow = np.round(np.repeat(np.c_[t[:, 0], -t[:, 1]] * speed[:, None], 3, 0) * 127)  # x east, z south
        self._add(xy[:, 0], xy[:, 1], np.repeat(level, 3), kind, flow, np.tile([0.05, 0.4 if kind == STREAM and hw.mean() > 2 else 0.2, 0.05], len(c)), tri.ravel())
        return shapely.Polygon(np.concatenate([c - nrm * hw[:, None], (c + nrm * hw[:, None])[::-1]]))

    def write(self) -> dict:
        s = {k: np.concatenate(v) for k, v in self.col.items()}
        s = {k: v.astype(np.float32) if k in ('px', 'py', 'pz') else v.ravel() for k, v in s.items()}
        meta = {'vertices': self.count, 'triangles': len(s['index']) // 3}
        return {'bytes': write_bundle(self.area.out / 'water.bin.gz', {'version': 1, **meta, 'kinds': NAMES}, s), **meta}


def check_water(path):
    """→ list of (ok, text)"""
    from .bundle import read_bundle
    m, d = read_bundle(path)
    n, t = m['vertices'], d['index'].reshape(-1, 3)
    a, b, c = (np.stack([d['px'][t[:, k]], d['pz'][t[:, k]]], 1).astype(float) for k in range(3))
    size = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    return [(all(len(d[k]) == n for k in ('px', 'py', 'pz', 'wKind', 'wDepth')) and len(d['wFlow']) == 2 * n, f'water: {n} vertices'),
            (all(np.isfinite(d[k]).all() for k in ('px', 'py', 'pz')), 'water: finite'),
            (len(t) == m['triangles'] and t.max() < n, f'water: {len(t)} triangles'),
            ((size < 1e-3).mean() > 0.998, f'water: triangles face up ({(size < 1e-3).mean():.2%})')]
