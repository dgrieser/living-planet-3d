"""Reader for I3S 1.7 IntegratedMesh layers (textured photogrammetry meshes): node tree, Draco geometry, JPEG texture."""
from __future__ import annotations

import io
import struct
import time
from concurrent.futures import ThreadPoolExecutor

import DracoPy
import numpy as np
from PIL import Image

from .fetch import _session


def _get_json(url, tries=6):
    for i in range(tries):
        try:
            r = _session.get(url, params={'f': 'json'}, timeout=60)
            if r.status_code == 200:
                return r.json()
        except (OSError, ValueError):
            pass
        time.sleep(1 + i)
    raise RuntimeError(f'{url}: no answer')


def _rotation(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def bounds(node):
    """W, S, E, N of a node's bounding box in the layer's projected CRS."""
    o = node['obb']
    half = np.abs(_rotation(o['quaternion'])) @ np.array(o['halfSize'])
    c = o['center']
    return c[0] - half[0], c[1] - half[1], c[0] + half[0], c[1] + half[1]


def leaves(layer_url, box, per_page=64, workers=12, log=print):
    """All finest-level nodes that touch the box: [{ res, center, half, bounds }]."""
    pages, found, front, level = {}, [], [0], 0

    def load(p):
        pages[p] = {n['index']: n for n in _get_json(f'{layer_url}/nodepages/{p}')['nodes']}

    with ThreadPoolExecutor(workers) as ex:
        while front:
            list(ex.map(load, {i // per_page for i in front} - pages.keys()))
            nxt = []
            for i in front:
                n = pages[i // per_page].get(i)
                if n is None:
                    continue
                b = bounds(n)
                if b[2] < box[0] or b[0] > box[2] or b[3] < box[1] or b[1] > box[3]:
                    continue
                if n.get('children'):
                    nxt += n['children']
                elif 'mesh' in n:
                    found.append({'res': n['mesh']['geometry']['resource'], 'center': n['obb']['center'],
                                  'half': n['obb']['halfSize'], 'bounds': b})
            level, front = level + 1, nxt
        log(f'i3s: {len(found)} leaves in {level} levels, {len(pages)} node pages')
    return found


def _scale(raw, name):
    """Draco files of projected layers carry `i3s-scale_x/_y` as metadata (float64): positions are stored divided by it."""
    i = raw.find(name)
    return struct.unpack('<d', raw[i + len(name) + 1:i + len(name) + 9])[0] if i >= 0 else 1.0


def decode(drc: bytes, jpg: bytes, center):
    """→ vertices (float64, absolute), faces, uv (0 … 1, v down), texture (H, W, 3)."""
    m = DracoPy.decode(drc)
    p = np.asarray(m.points, float) * [_scale(drc, b'i3s-scale_x'), _scale(drc, b'i3s-scale_y'), 1.0] + np.asarray(center)
    im = Image.open(io.BytesIO(jpg)).convert('RGB')
    return p, np.asarray(m.faces, np.int32), np.asarray(m.tex_coord, np.float32), np.asarray(im)
