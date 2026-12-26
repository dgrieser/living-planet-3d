"""
Bunkers of the Atlantic Wall on Fanø and around Esbjerg: `python3 steps/bunkers.py`.

Footprints from OpenStreetMap, heights from the laser scan. What hardly stands out of the sand is left out. The renderer
raises a block of concrete on every footprint (src/sims/earth/world/landmarks/bunkers.js); the building step skips them.
"""
import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
import shapely
from rasterio.features import geometry_mask
from rasterio.windows import from_bounds

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import config
from lp.geo import Frame

AREA = config.area('fanoe')
RAW = config.CACHE / 'fanoe'


#: m – the terrain keeps a bunker as a mound with sloping sides: the block is this much larger to stand clear of it
GROWN, RAISED = 0.9, 0.3


def footprints(buried=True):
    """Outlines of the bunkers in the map (EPSG:25832), the larger one where two overlap; buried: also those under the ground."""
    g = gpd.read_file(RAW / 'osm.gpkg', layer='areas')
    tags = g.drop(columns='geometry').fillna('').astype(str).agg(' '.join, axis=1)
    g = g[(g.building == 'bunker') | tags.str.contains('"military": "bunker"') | tags.str.contains('"bunker_type"')]
    if not buried:
        g = g[g.layer.astype(str) != '-1']
    polygons = sorted((max(shapely.get_parts(shapely.force_2d(shapely.make_valid(p))), key=lambda q: q.area) for p in g.geometry), key=lambda p: -p.area)
    out = []
    for p in polygons:
        if p.geom_type == 'Polygon' and p.area >= 9 and not any(p.intersects(q) and p.intersection(q).area > 0.3 * p.area for q in out):
            out.append(shapely.Polygon(p.exterior))
    return out


def main():
    frame, (w, s, e, n) = Frame(AREA), AREA.bbox_lonlat()
    out = []
    with rasterio.open(RAW / 'dsm_04.vrt') as dsm, rasterio.open(RAW / 'dtm_04.vrt') as dtm:
        for p in footprints(buried=False):
            c = p.centroid
            lon, lat = frame.utm_to_lonlat(c.x, c.y)
            if not (w < lon < e and s < lat < n):
                continue
            window = from_bounds(*p.buffer(4).bounds, dsm.transform).round_offsets().round_lengths()
            at = dsm.window_transform(window)
            top, ground = dsm.read(1, window=window), dtm.read(1, window=window)
            if not top.size or top.shape != ground.shape:
                continue
            inside = ~geometry_mask([p.buffer(-0.3)], top.shape, at)
            around = geometry_mask([p.buffer(1)], top.shape, at) & ~geometry_mask([p.buffer(4)], top.shape, at)
            if inside.sum() < 8 or around.sum() < 8:
                continue
            over = top[inside] - ground[inside]
            # bare concrete is even; trees and scrub on the roof are not
            smooth = np.percentile(over, 85) - np.percentile(over, 40) < 0.5 and np.median(over) < 7
            h = float(np.percentile((top if smooth else ground)[inside], 80)) + RAISED
            low = float(np.percentile(ground[around], 3))
            if h - low < 1.3 or h - np.median(ground[around]) < 0.6:
                continue
            q = shapely.get_coordinates(p.simplify(0.35).buffer(GROWN, join_style='mitre', mitre_limit=2).exterior)[:-1]
            if not shapely.is_ccw(shapely.LinearRing(q)):
                q = q[::-1]
            x, _, z = frame.from_utm(q[:, 0], q[:, 1], np.zeros(len(q)))
            cx, cy, cz = (float(v) for v in frame.from_utm(c.x, c.y, low))
            ring = [round(float(v), 2) for v in np.column_stack([x - cx, z - cz]).ravel()]
            out.append({'x': round(cx, 2), 'y': round(cy, 2), 'z': round(cz, 2), 'high': round(h - low, 2), 'ring': ring})
    (AREA.out / 'bunkers.json').write_text(json.dumps(out, separators=(',', ':')) + '\n')
    high = np.array([b['high'] for b in out])
    print(len(out), 'bunkers, standing out by', np.percentile(high, [10, 50, 90, 100]).round(1), 'm')


if __name__ == '__main__':
    main()
