"""Local Fanø 2025 survey. All projections use ETRS89 / UTM 32N and DVR90 metres."""
import json
import warnings
from functools import lru_cache

import cv2
import numpy as np
import rasterio
import shapely
from rasterio.windows import Window

from lp.config import CACHE, REPO, area
from lp.geo import Frame

ROOT = REPO / 'ref/skraafoto'
OUT = ROOT / 'baked'
FANO = area('fanoe')
FRAME = Frame(FANO)


@lru_cache
def outline():
    region = shapely.from_geojson((ROOT / 'meta/fanoe-outline.json').read_text())
    shapely.prepare(region)
    return region


def camera_matrix(o, rotation):
    """Homogeneous UTM coordinates relative to the camera → (column, row, depth) before division."""
    f = o['focal_length']
    px, py = o['pixel_spacing']
    ox, oy = o['principal_point_offset']
    w, h = o['sensor_array_dimensions']
    # KDS offsets are in mm, positive towards the right and up. East/west use a 6.68 mm shift.
    u, v, back = np.asarray(rotation).reshape(3, 3)
    return np.array([f/px*u - (w/2 + ox/px)*back, -f/py*v - (h/2 - oy/py)*back, -back])


@lru_cache
def cameras():
    paths, dirs, sizes, centres, matrices = [], [], [], [], []
    for path in sorted((ROOT / '2025').glob('*.json')):
        p = json.loads(path.read_text())['properties']
        o = p['pers:interior_orientation']
        paths.append(path.with_suffix('.tif'))
        dirs.append(p['direction'])
        sizes.append(o['sensor_array_dimensions'])
        centres.append(p['pers:perspective_center'])
        matrices.append(camera_matrix(o, p['pers:rotation_matrix']))
    if not paths:
        raise FileNotFoundError(f'No Skråfoto camera files in {ROOT}/2025')
    return paths, np.array(dirs), np.array(sizes), np.array(centres), np.array(matrices)


def views(centre, directions, margin):
    """Best-centred camera per direction covering this block, preferring full coverage."""
    paths, dirs, sizes, centres, matrices = cameras()
    p = np.einsum('ijk,ik->ij', matrices, centre - centres)
    q = p[:, :2] / p[:, 2:]
    edge = np.minimum(q, sizes - q).min(axis=1)
    cost = np.linalg.norm(q - sizes/2, axis=1) + 10*np.maximum(0, margin - edge)
    for direction in directions:
        hits = np.flatnonzero((dirs == direction) & (edge > 0) & (p[:, 2] > 0))
        if hits.size:
            i = hits[np.argmin(cost[hits])]
            yield Camera(paths[i], centres[i], matrices[i], sizes[i], direction)


class Camera:
    def __init__(self, path, centre, matrix, size, direction):
        self.path, self.centre, self.matrix = path, centre, matrix
        self.size, self.direction = size, direction

    def project(self, pts):
        p = (pts - self.centre) @ self.matrix.T
        return p[..., :2] / p[..., 2:]

    def read(self, xy):
        """Read only intersecting compressed blocks. Return BGR and the pixel origin."""
        lo = np.maximum(0, np.floor(xy.min(axis=0)).astype(int) - 3)
        hi = np.minimum(self.size, np.ceil(xy.max(axis=0)).astype(int) + 3)
        if np.any(hi <= lo) or max(hi - lo) > 5500:
            raise ValueError(f'Unexpected image window {self.path.name}: {lo} to {hi}')
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', rasterio.errors.NotGeoreferencedWarning)
            with rasterio.open(self.path) as src:
                rgb = src.read([3, 2, 1], window=Window(*lo, *(hi-lo)))
        return np.ascontiguousarray(rgb.transpose(1, 2, 0)), lo


@lru_cache
def raster(name):
    return rasterio.open(CACHE / 'fanoe' / f'{name}_04.vrt')


def heights(name, e, n):
    src = raster(name)
    x, y = (~src.transform) * (e, n)
    x0, y0 = int(x.min()) - 2, int(y.min()) - 2
    data = src.read(1, window=Window(x0, y0, int(x.max())+3-x0, int(y.max())+3-y0),
                    boundless=True, fill_value=-9999)
    data[data < -100] = 0
    return cv2.remap(data, (x-x0-.5).astype('f'), (y-y0-.5).astype('f'), cv2.INTER_LINEAR)


def atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_suffix(path.suffix + '.part')
    part.write_bytes(data)
    part.replace(path)


def webp(path, image, quality):
    ok, buf = cv2.imencode('.webp', image, [cv2.IMWRITE_WEBP_QUALITY, quality])
    if not ok:
        raise RuntimeError(f'Cannot encode {path}')
    atomic(path, buf)
