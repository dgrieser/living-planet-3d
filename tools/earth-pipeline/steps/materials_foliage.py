"""Plant cards of the texture library: twigs of every tree species, ground plants, crops, fallen leaves.

    python steps/materials_foliage.py [set|layer …]         bake (default: everything), merge into materials.json
    python steps/materials_foliage.py preview OUT.png SET/LAYER  one layer lit, over a neutral background

No card is a photograph: small 3D models (shoots, bent leaves, needles, blades) are built from single scanned leaves
(ambientCG LeafSet / Foliage, CC0) and rasterised orthographically at four times the final resolution. That yields
what a photo cannot give: albedo without shading, true normals, occlusion inside the cluster and light transmission.

  <set>/<layer>_a.webp  RGB = albedo (sRGB, bled under the transparent texels), A = coverage
  <set>/<layer>_n.webp  RG = normal x, y of the card (+x right, +y up, z towards the viewer), B = transmission
                        (1 = one thin leaf, 0 = wood or many layers), A = ambient occlusion
"""
from __future__ import annotations

import io
import json
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
from numba import njit
from PIL import Image
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).resolve().parent))
from materials import (LUMA, OUT, PROCEDURAL, RAW, coarse_alpha, fetch, lit, load_rgba, quality_for, source_entry,  # noqa: E402
                       to_linear, to_srgb, webp, write_manifest)

SIZE = 1024
SS = 4  # supersampling per axis
SPRITE = 384  # working size of a leaf scan

# ---------------------------------------------------------------------------------------------------- leaf scans

#: rot: quarter turns (counter-clockwise) that bring the stalk down and the tip up; pick: components to use
SETS = {
    'beech': ('LeafSet024', 0, (0, 1, 2, 3, 4, 5)),
    'oak': ('LeafSet016', 0, None),
    'hornbeam': ('LeafSet014', 0, None),
    'maple': ('LeafSet010', 0, None),
    'lilac': ('LeafSet004', 0, None),
    'heart': ('LeafSet023', 1, None),
    'hazel': ('LeafSet009', 0, None),
    'ashleaf': ('LeafSet001', 0, None),
    'willow': ('LeafSet013', 0, None),
    'laurel': ('LeafSet022', 0, (1, 2, 4, 5)),
    'dandelion': ('Leaf002', 0, (1,)),
    'parsley': ('Leaf003', 0, (0,)),
    'geranium': ('LeafSet025', 0, None),
    'spatula': ('LeafSet020', 0, None),
    'daisy': ('FlowerSet001', 0, None),
    'blade': ('Foliage001', 0, (1, 3, 5, 7)),
    'panicle': ('Foliage002', 0, None),
    'brome': ('Foliage003', 0, None),
    'beech_dry': ('LeafSet011', 0, None),
    'oak_dry': ('LeafSet012', 3, None),
    'yellow': ('LeafSet007', 1, None),
    'golden': ('LeafSet008', 1, None),
    'maple_autumn': ('LeafSet027', 0, None),
    'maple_yellow': ('LeafSet021', 0, None),
}


def scans(name):
    """→ list of sprites (S, S, 7): linear RGB, alpha, normal x, y, transmission; base at the bottom centre; plus w/h."""
    asset, rot, pick = SETS[name]
    path = fetch(f'https://ambientcg.com/get?file={asset}_1K-PNG.zip', RAW / 'leaf' / f'{asset}_1K.zip')
    maps = {}
    with zipfile.ZipFile(path) as z:
        for key, tag in (('c', '_Color'), ('a', '_Opacity'), ('n', '_NormalGL'), ('s', '_Scattering')):
            n = next((n for n in z.namelist() if tag in Path(n).name), None)
            if n:
                im = cv2.imdecode(np.frombuffer(z.read(n), np.uint8), cv2.IMREAD_UNCHANGED)
                im = im.astype(np.float32) / (65535 if im.dtype == np.uint16 else 255)
                maps[key] = im[..., :3][..., ::-1] if im.ndim == 3 else im
    a = maps['a'] if maps['a'].ndim == 2 else maps['a'].mean(axis=2)
    label, count = ndimage.label(a > 0.4, np.ones((3, 3)))
    area = ndimage.sum(np.ones_like(a), label, range(1, count + 1))
    keep = [i + 1 for i in range(count) if area[i] > max(200, 0.12 * area.max())]
    boxes = ndimage.find_objects(label)
    keep.sort(key=lambda i: (round(boxes[i - 1][0].start / a.shape[0] * 4), boxes[i - 1][1].start))
    out = []
    for k, i in enumerate(keep):
        if pick is not None and k not in pick:
            continue
        ys, xs = boxes[i - 1]
        ys, xs = slice(max(0, ys.start - 2), ys.stop + 2), slice(max(0, xs.start - 2), xs.stop + 2)
        mask = cv2.dilate((label[ys, xs] == i).astype(np.uint8), np.ones((3, 3)))
        al = a[ys, xs] * mask
        rgb = to_linear(maps['c'][ys, xs])
        nrm = maps['n'][ys, xs] * 2 - 1
        lum = rgb @ LUMA
        solid = al > 0.8
        t = lum / max(np.percentile(lum[solid], 90), 1e-4)  # without a scattering map: veins and spots let less through
        if 's' in maps:
            s = maps['s'][ys, xs]
            t = s.mean(axis=2) if s.ndim == 3 else s
            t = t / max(np.percentile(t[solid], 90), 1e-4)
        layers = np.dstack([rgb, al, nrm[..., 0], nrm[..., 1], np.clip(t, 0, 1.1)])
        layers = np.ascontiguousarray(np.rot90(layers, rot))
        for _ in range(rot):
            layers[..., 4], layers[..., 5] = -layers[..., 5].copy(), layers[..., 4].copy()
        h, w = layers.shape[:2]
        rows = (layers[::-1, :, 3] > 0.5).sum(axis=1)
        stem = float(np.argmax(rows > 0.22 * rows.max()) / h)  # the scan's own stalk ends here
        # bleed colours outwards so that bilinear lookups at the outline stay clean
        layers = bleed(layers, layers[..., 3])
        out.append((resize(layers, (SPRITE, SPRITE), cv2.INTER_AREA if h > SPRITE else cv2.INTER_LINEAR), w / h, stem))
    return out, asset


def resize(img, size, how):
    """cv2.resize for any number of channels; size = (width, height)."""
    if img.ndim == 2 or img.shape[2] <= 4:
        out = cv2.resize(img, size, interpolation=how)
        return out.reshape(size[1], size[0], *img.shape[2:])
    return np.concatenate([resize(img[..., i:i + 4], size, how) for i in range(0, img.shape[2], 4)], axis=2)


def bleed(img, weight):
    """Fills texels without coverage from their surroundings (push-pull pyramid); the alpha channel 3 is kept."""
    w = np.clip(weight, 0, 1).astype(np.float32)
    alpha = img[..., 3].copy()
    levels = [(img * w[..., None], w)]
    while min(levels[-1][1].shape) > 1:
        c, v = levels[-1]
        size = (max(1, v.shape[1] // 2), max(1, v.shape[0] // 2))
        levels.append((resize(c, size, cv2.INTER_AREA), resize(v, size, cv2.INTER_AREA)))
    c, v = levels[-1]
    fill = c / np.maximum(v, 1e-6)[..., None]
    for c, v in reversed(levels[:-1]):
        up = resize(fill, (v.shape[1], v.shape[0]), cv2.INTER_LINEAR)
        k = np.clip(v * 4, 0, 1)[..., None]
        fill = c / np.maximum(v, 1e-6)[..., None] * k + up * (1 - k)
    fill = fill.astype(np.float32)
    fill[..., 3] = alpha
    return fill


# ---------------------------------------------------------------------------------------------------- rasteriser


@njit(cache=True, fastmath=True)
def _raster(pos, uv, nrm, col, tid, flat, two, atlas, w, h, depth, buf, layers):
    """
    Orthographic, x right, y up, z towards the viewer, all in pixels of the supersampled image.
    buf: rgb, normal xyz, transmission of the nearest surface; layers: number of leaves stacked over a pixel.
    """
    size = atlas.shape[1]
    for t in range(pos.shape[0]):
        x0, y0, z0 = pos[t, 0]
        x1, y1, z1 = pos[t, 1]
        x2, y2, z2 = pos[t, 2]
        area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
        if abs(area) < 1e-9:
            continue
        ia = 1.0 / area
        xa, xb = max(0, int(np.floor(min(x0, x1, x2)))), min(w - 1, int(np.ceil(max(x0, x1, x2))))
        ya, yb = max(0, int(np.floor(min(y0, y1, y2)))), min(h - 1, int(np.ceil(max(y0, y1, y2))))
        # tangent frame of the texture on this triangle
        du1, dv1 = uv[t, 1, 0] - uv[t, 0, 0], uv[t, 1, 1] - uv[t, 0, 1]
        du2, dv2 = uv[t, 2, 0] - uv[t, 0, 0], uv[t, 2, 1] - uv[t, 0, 1]
        det = du1 * dv2 - du2 * dv1
        tx = ty = tz = bx = by = bz = 0.0
        if abs(det) > 1e-12:
            r = 1.0 / det
            tx, ty, tz = ((x1 - x0) * dv2 - (x2 - x0) * dv1) * r, ((y1 - y0) * dv2 - (y2 - y0) * dv1) * r, ((z1 - z0) * dv2 - (z2 - z0) * dv1) * r
            bx, by, bz = ((x2 - x0) * du1 - (x1 - x0) * du2) * r, ((y2 - y0) * du1 - (y1 - y0) * du2) * r, ((z2 - z0) * du1 - (z1 - z0) * du2) * r
            lt = max(np.sqrt(tx * tx + ty * ty + tz * tz), 1e-9)
            lb = max(np.sqrt(bx * bx + by * by + bz * bz), 1e-9)
            tx, ty, tz, bx, by, bz = tx / lt, ty / lt, tz / lt, bx / lb, by / lb, bz / lb
        for y in range(ya, yb + 1):
            py = y + 0.5
            for x in range(xa, xb + 1):
                px = x + 0.5
                b1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) * ia
                b2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) * ia
                b0 = 1.0 - b1 - b2
                if b0 < -1e-6 or b1 < -1e-6 or b2 < -1e-6:
                    continue
                u = b0 * uv[t, 0, 0] + b1 * uv[t, 1, 0] + b2 * uv[t, 2, 0]
                v = b0 * uv[t, 0, 1] + b1 * uv[t, 1, 1] + b2 * uv[t, 2, 1]
                k = tid[t]
                if k >= 0:
                    fx = min(max(u * size - 0.5, 0.0), size - 1.001)
                    fy = min(max((1.0 - v) * size - 0.5, 0.0), size - 1.001)
                    ix, iy = int(fx), int(fy)
                    fx -= ix
                    fy -= iy
                    c00, c10, c01, c11 = (1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy
                    a = c00 * atlas[k, iy, ix, 3] + c10 * atlas[k, iy, ix + 1, 3] + c01 * atlas[k, iy + 1, ix, 3] + c11 * atlas[k, iy + 1, ix + 1, 3]
                    if a < 0.5:
                        continue
                row = h - 1 - y
                layers[row, x] += flat[t]
                z = b0 * z0 + b1 * z1 + b2 * z2
                if z <= depth[row, x]:
                    continue
                depth[row, x] = z
                n0 = b0 * nrm[t, 0, 0] + b1 * nrm[t, 1, 0] + b2 * nrm[t, 2, 0]
                n1 = b0 * nrm[t, 0, 1] + b1 * nrm[t, 1, 1] + b2 * nrm[t, 2, 1]
                n2 = b0 * nrm[t, 0, 2] + b1 * nrm[t, 1, 2] + b2 * nrm[t, 2, 2]
                cr, cg, cb, tr = 1.0, 1.0, 1.0, 1.0
                if k >= 0:
                    s = np.zeros(7)
                    for q in (0, 1, 2, 4, 5, 6):
                        s[q] = c00 * atlas[k, iy, ix, q] + c10 * atlas[k, iy, ix + 1, q] + c01 * atlas[k, iy + 1, ix, q] + c11 * atlas[k, iy + 1, ix + 1, q]
                    cr, cg, cb, tr = s[0], s[1], s[2], s[6]
                    sz = np.sqrt(max(0.05, 1 - s[4] ** 2 - s[5] ** 2))
                    n0, n1, n2 = n0 * sz + tx * s[4] + bx * s[5], n1 * sz + ty * s[4] + by * s[5], n2 * sz + tz * s[4] + bz * s[5]
                r_ = b0 * col[t, 0, 0] + b1 * col[t, 1, 0] + b2 * col[t, 2, 0]
                g_ = b0 * col[t, 0, 1] + b1 * col[t, 1, 1] + b2 * col[t, 2, 1]
                b_ = b0 * col[t, 0, 2] + b1 * col[t, 1, 2] + b2 * col[t, 2, 2]
                cr, cg, cb = cr * r_, cg * g_, cb * b_
                if n2 < 0:  # the underside: paler, duller
                    n0, n1, n2 = -n0, -n1, -n2
                    if two[t] > 0:
                        m = (cr + cg + cb) / 3
                        cr, cg, cb = (cr * 0.72 + m * 0.28) * 1.25, (cg * 0.72 + m * 0.28) * 1.25, (cb * 0.72 + m * 0.28) * 1.35
                ln = max(np.sqrt(n0 * n0 + n1 * n1 + n2 * n2), 1e-9)
                buf[row, x, 0], buf[row, x, 1], buf[row, x, 2] = cr, cg, cb
                buf[row, x, 3], buf[row, x, 4], buf[row, x, 5] = n0 / ln, n1 / ln, n2 / ln
                buf[row, x, 6] = tr * flat[t]


@njit(cache=True, fastmath=True)
def _occlusion(depth, empty, radius):
    """Share of the hemisphere above each pixel that nearer parts of the cluster cover (depth in pixels)."""
    h, w = depth.shape
    out = np.ones((h, w), np.float32)
    rings = 4
    for y in range(h):
        for x in range(w):
            z = depth[y, x]
            if z == empty:
                continue
            s = 0.0
            for d in range(12):
                a = 2 * np.pi * d / 12
                cx, cy = np.cos(a), np.sin(a)
                best = 0.0
                for r in range(1, rings + 1):
                    q = radius * (r / rings) ** 1.5
                    xx, yy = int(x + cx * q), int(y + cy * q)
                    if 0 <= xx < w and 0 <= yy < h and depth[yy, xx] != empty:
                        dz = depth[yy, xx] - z
                        if dz > 0.5:
                            e = dz / np.sqrt(dz * dz + q * q) * (1 - (r - 1) / rings * 0.6)
                            if e > best:
                                best = e
                s += best
            out[y, x] = 1 - s / 12
    return out


# ---------------------------------------------------------------------------------------------------- models


def within(c, limit):
    """Bends a curve back so that |x| stays below the limit (without piling up at the border)."""
    x = c[:, 0]
    over = np.abs(x) / limit
    c[:, 0] = np.where(over > 0.7, np.sign(x) * limit * (0.7 + 0.3 * np.tanh((over - 0.7) / 0.3)), x)
    return c


def unit(v):
    v = np.asarray(v, float)
    return v / max(np.linalg.norm(v), 1e-9)


def rotate(v, axis, angle):
    axis = unit(axis)
    return v * np.cos(angle) + np.cross(axis, v) * np.sin(angle) + axis * np.dot(axis, v) * (1 - np.cos(angle))


Z = np.array([0.0, 0.0, 1.0])
Y = np.array([0.0, 1.0, 0.0])


class Scene:
    """Triangles in metres: x right, y up, z towards the viewer; the origin is the bottom centre of the card."""

    def __init__(self, seed, bounds=None):
        """bounds: (width, height) of the card; shoots stop at its border and leaves that cross it are left out."""
        self.rng = np.random.default_rng(seed)
        self.bounds = bounds
        self.sprites, self.index, self.assets = [], {}, []
        self.parts = []

    def use(self, name, albedo=None, sat=1.0):
        """Loads the scans of a leaf set, sets their mean colour → list of (texture id, width / height, share of the stalk)."""
        key = (name, tuple(albedo) if albedo is not None else None, sat)
        if key not in self.index:
            sprites, asset = scans(name)
            if asset not in self.assets:
                self.assets.append(asset)
            a = np.concatenate([s[s[..., 3] > 0.7][:, :3] for s, *_ in sprites])
            mean = a.mean(axis=0)
            ids = []
            for s, ratio, stem in sprites:
                s = s.copy()
                if sat != 1:
                    lum = (s[..., :3] @ LUMA)[..., None]
                    s[..., :3] = np.maximum(lum + (s[..., :3] - lum) * sat, 0)
                if albedo is not None:
                    own = s[s[..., 3] > 0.7][:, :3].mean(axis=0)
                    s[..., :3] *= np.asarray(albedo) / (0.7 * own + 0.3 * mean)
                ids.append((len(self.sprites), ratio, stem))
                self.sprites.append(s.astype(np.float32))
            self.index[key] = ids
        return self.index[key]

    def quads(self, p, n, uv, colour, tex=-1, trans=1.0, two=1.0):
        """A grid of points (a, b, 3) with normals, texture coordinates (a, b, 2) and colours."""
        a, b = p.shape[:2]
        i = np.arange(a * b).reshape(a, b)
        t = np.concatenate([np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, 1:]], -1).reshape(-1, 3), np.stack([i[:-1, :-1], i[1:, 1:], i[1:, :-1]], -1).reshape(-1, 3)])
        c = np.broadcast_to(np.asarray(colour, float), (a, b, 3)).reshape(-1, 3)
        m = len(t)
        self.parts.append((p.reshape(-1, 3)[t], uv.reshape(-1, 2)[t], n.reshape(-1, 3)[t], c[t], np.full(m, tex), np.full(m, trans), np.full(m, two)))

    def leaf(self, sprite, base, direction, normal, length, *, width=1.0, curl=0.3, fold=0.25, wave=0.0, colour=(1, 1, 1), trans=1.0, twist=0.0):
        """A scanned leaf, bent along its midrib (curl), folded across it, optionally wavy."""
        tex, ratio, _ = sprite
        d = unit(direction)
        n = unit(np.asarray(normal, float) - np.dot(normal, d) * d)
        if not np.isfinite(n).all() or np.linalg.norm(n) < 0.5:
            n = unit(np.cross(d, [1, 0.3, 0.2]))
        nv, nu = 9, 5
        s = np.linspace(0, 1, nv)
        a = curl * s
        dirs = np.cos(a)[:, None] * d - np.sin(a)[:, None] * n
        norms = np.cos(a)[:, None] * n + np.sin(a)[:, None] * d
        centre = np.asarray(base, float) + np.vstack([[0, 0, 0], np.cumsum((dirs[1:] + dirs[:-1]) / 2, axis=0)]) * length / (nv - 1)
        side = np.cross(d, n)
        t = np.linspace(-0.5, 0.5, nu)
        half = length * ratio * width
        phase = self.rng.uniform(0, 6.28)
        sides = np.stack([rotate(side, x, twist * q) if twist else side for q, x in zip(s, dirs)])
        lift = np.abs(t)[None, :] * np.sin(fold) + wave * t[None, :] * np.sin(s * 9 + phase)[:, None]
        p = centre[:, None] + sides[:, None] * (t[None, :, None] * half * np.cos(fold)) + norms[:, None] * (lift * half)[..., None]
        m = norms[:, None] - sides[:, None] * (np.sign(t)[None, :, None] * np.tan(fold))
        m /= np.linalg.norm(m, axis=2, keepdims=True)
        uv = np.stack(np.broadcast_arrays(t[None, :] + 0.5, s[:, None]), -1).astype(float)
        self.quads(p, m, uv, colour, tex, trans)

    def tube(self, points, r0, r1, colour, trans=0.0, tip=None):
        """A twig or stalk: the visible half of a tapering cylinder."""
        p = np.asarray(points, float)
        d = np.gradient(p, axis=0)
        d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
        side = np.cross(d, Z)
        side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-6)
        front = np.cross(side, d)
        r = np.linspace(r0, r1, len(p))[:, None, None]
        a = np.linspace(-np.pi / 2, np.pi / 2, 5)[None, :, None]
        n = side[:, None] * np.sin(a) + front[:, None] * np.cos(a)
        c = np.asarray(colour, float)
        if tip is not None:
            c = c + (np.asarray(tip, float) - c) * np.linspace(0, 1, len(p))[:, None]
            c = np.repeat(c[:, None], 5, 1)
        c = c * self.rng.uniform(0.85, 1.15, (len(p), 1, 1)) if tip is not None else np.broadcast_to(c, (len(p), 5, 3)) * self.rng.uniform(0.85, 1.15, (len(p), 1, 1))
        self.quads(p[:, None] + n * r, n, np.zeros((len(p), 5, 2)), c, -1, trans, 0.0)

    def blade(self, points, width, colour, tip=None, *, normal=None, fold=0.5, sprite=None, trans=0.9, taper=1.0, twist=0.0, base_width=0.55, veins=0):
        """A grass blade: a folded ribbon along a curve that ends in a point; `veins` pairs of fine ribs and a pale midrib."""
        p = np.asarray(points, float)
        k = len(p)
        d = np.gradient(p, axis=0)
        d /= np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9)
        n0 = np.asarray(normal if normal is not None else Z + self.rng.normal(0, 0.5, 3), float)
        s = np.linspace(0, 1, k)
        side = np.cross(d, n0)
        side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-6)
        if twist:
            side = np.stack([rotate(q, x, twist * v) for q, x, v in zip(side, d, s)])
        n = np.cross(side, d)
        w = width * np.minimum(base_width + (1 - base_width) * s * 4, 1) * np.clip((1 - s) * 2.2, 0, 1) ** taper / 2
        t = np.linspace(-1, 1, 4 * veins + 1) if veins else np.array([-1.0, 0.0, 1.0])
        x = p[:, None] + side[:, None] * (t[None, :, None] * w[:, None, None] * np.cos(fold)) + n[:, None] * (np.abs(t)[None, :, None] * w[:, None, None] * np.sin(fold))
        m = n[:, None] - side[:, None] * ((np.sign(t) * np.minimum(np.abs(t) * 3, 1) if veins else t)[None, :, None] * np.tan(fold))
        m /= np.linalg.norm(m, axis=2, keepdims=True)
        c = np.asarray(colour, float)
        c1 = np.asarray(tip if tip is not None else colour, float)
        ribs = np.where(np.abs(t) < 0.01, 1.7, 1 + 0.07 * np.where(np.arange(len(t)) % 2, 1, -1)) if veins else np.array([1.0, 0.82, 1.0])
        c = (c + (c1 - c) * (s[:, None] ** 1.5))[:, None] * ribs[None, :, None]
        uv = np.stack(np.broadcast_arrays((t[None, :] * 0.4 + 0.5), s[:, None] * 0.9 + 0.04), -1).astype(float)
        self.quads(x, m, uv, c, sprite[0] if sprite else -1, trans)

    def needles(self, base, direction, length, width, colour, tip, trans=0.35, bend=0.12, radial=False):
        """
        Many needles at once: two segments each, pointed. base, direction: (k, 3). radial: shade them like the
        surface of the head they form (clover, dandelion clock), not like single needles.
        """
        base, d = np.asarray(base, float), np.asarray(direction, float)
        d = d / np.linalg.norm(d, axis=1, keepdims=True)
        k = len(base)
        length = np.broadcast_to(length, k)[:, None]
        side = np.cross(d, Z + self.rng.normal(0, 0.35, (k, 3)))
        side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-6)
        n = np.cross(side, d)
        sag = self.rng.normal(0, bend, (k, 3))
        mid = base + (d + sag * 0.3) * length * 0.55
        end = base + (d + sag) * length
        w = np.broadcast_to(width, k)[:, None] / 2
        c = np.broadcast_to(np.asarray(colour, float), (k, 3))
        e = np.broadcast_to(np.asarray(tip, float), (k, 3))
        nl, nr = (d - side * 0.3, d + side * 0.3) if radial else (n - side * 0.8, n + side * 0.8)
        q = [base - side * w * 0.7, base + side * w * 0.7, mid - side * w, mid + side * w, end - side * w * 0.12, end + side * w * 0.12]
        ns, cs = [nl, nr] * 3, [c, c, (c + e) / 2, (c + e) / 2, e, e]
        tri = [(0, 1, 3), (0, 3, 2), (2, 3, 5), (2, 5, 4)]
        p = np.concatenate([np.stack([q[i] for i in t], 1) for t in tri])
        nn = np.concatenate([np.stack([ns[i] for i in t], 1) for t in tri])
        cc = np.concatenate([np.stack([cs[i] for i in t], 1) for t in tri])
        m = len(p)
        self.parts.append((p, np.zeros((m, 3, 2)), nn, cc, np.full(m, -1), np.full(m, trans), np.zeros(m)))

    def blob(self, centre, radius, colour, trans=0.4, squash=(1, 1, 1), axis=None):
        """A small ellipsoid (berry, floret, knob), front half."""
        u, v = np.meshgrid(np.linspace(-np.pi / 2, np.pi / 2, 7), np.linspace(-np.pi / 2, np.pi / 2, 7))
        n = np.stack([np.sin(u) * np.cos(v), np.sin(v), np.cos(u) * np.cos(v)], -1)
        off = n * np.asarray(squash) * radius
        if axis is not None:
            y = unit(axis)
            x = unit(np.cross(y, Z))
            z = np.cross(x, y)
            r = np.stack([x, y, z])
            off, n = off @ r, n @ r
        self.quads(np.asarray(centre, float) + off, n, np.zeros((7, 7, 2)), colour, -1, trans, 0.0)

    def prune(self, first):
        """Drops the parts from index `first` on when one of them crosses the border of the card."""
        w, h = self.bounds
        for p in self.parts[first:]:
            x, y = p[0][..., 0], p[0][..., 1]
            if np.abs(x).max() > w * 0.494 or y.min() < h * 0.006 or y.max() > h * 0.994:
                del self.parts[first:]
                return

    def curve(self, base, direction, length, n=14, droop=0.0, jitter=0.06, flat=0.4, free=False):
        """
        A growing shoot: a polyline that bends down by `droop` (radians-ish over its length) and wanders. It ends at
        the border of the card unless it is `free`.
        """
        p, d = [np.asarray(base, float)], unit(direction)
        for _ in range(n - 1):
            d = unit(d + np.array([0, -droop, 0]) / (n - 1) + self.rng.normal(0, jitter, 3) * [1, 1, flat])
            q = p[-1] + d * length / (n - 1)
            if self.bounds and not free and len(p) > 2 and (abs(q[0]) > self.bounds[0] * 0.485 or not 0.012 * self.bounds[1] < q[1] < self.bounds[1] * 0.985):
                break
            p.append(q)
        return np.array(p)

    # ------------------------------------------------------------------------------------------ output

    def render(self, width_m, height_m, width_px, height_px, occlusion_m=0.05, ss=SS):
        """
        → (H, W, 8): albedo, coverage, normal x, y, transmission, occlusion – float, linear. `self.depth` keeps the
        distance towards the viewer in metres (H, W).
        """
        w, h = width_px * ss, height_px * ss
        k = w / width_m
        pos, uv, nrm, col, tid, flat, two = (np.concatenate([p[i] for p in self.parts]) for i in range(7))
        pos = pos * k + np.array([w / 2, 0, 0])
        atlas = np.stack(self.sprites) if self.sprites else np.zeros((1, 2, 2, 7), np.float32)
        depth = np.full((h, w), -1e9, np.float32)
        buf = np.zeros((h, w, 7), np.float32)
        layers = np.zeros((h, w), np.float32)
        _raster(pos, uv, nrm, col, tid.astype(np.int64), flat.astype(float), two.astype(float), atlas, w, h, depth, buf, layers)
        hit = (depth > -1e8).astype(np.float32)
        small = depth[::2, ::2].copy()
        ao = _occlusion(small, np.float32(-1e9), occlusion_m * k / 2)
        ao = cv2.resize(ao, (w, h), interpolation=cv2.INTER_LINEAR)
        # light from behind has to pass every other leaf of the stack
        trans = np.clip(buf[..., 6], 0, 1) * 0.5 ** np.maximum(layers - 1, 0)
        data = np.dstack([buf[..., :6], trans, ao]) * hit[..., None]
        size = (width_px, height_px)
        self.depth = resize(np.where(hit > 0, depth, 0) / k, size, cv2.INTER_AREA)
        cover = resize(hit, size, cv2.INTER_AREA)
        data = resize(data, size, cv2.INTER_AREA)
        data /= np.maximum(cover, 1e-6)[..., None]
        n = data[..., 3:6]
        n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-6)
        return np.dstack([data[..., :3], cover, n[..., 0], n[..., 1], data[..., 6], data[..., 7]]).astype(np.float32)


# ---------------------------------------------------------------------------------------------------- trees: broadleaf

BROWN = np.array([0.085, 0.062, 0.043])


def vary(rng, base, value=0.12, hue=0.05):
    """A slightly different leaf: brightness and warmth."""
    v, h = 1 + rng.normal(0, value), rng.normal(0, hue)
    return np.clip(np.asarray(base, float) * v * np.array([1 + h * 1.6, 1 + h * 0.3, 1 - h]), 0.01, 4)


def broadleaf(seed, leaves, albedo, *, size=0.8, leaf=(0.07, 0.09), spacing=0.034, angle=50, shoots=9, shoot=0.36, droop=0.35, petiole=0.012,
              opposite=False, cluster=False, width=1.0, bark=BROWN, young=None, sub=0, tilt=0.45, curl=0.35, sat=1.0, stem=0.0035, leaf_angle=52,
              bare=False, keep=1.0, main_droop=0.1, wave=0.05, compound=None, twigs=0.075, finest=0.0011):
    """
    A twig with side shoots that carry leaves. alternate / opposite / tip-clustered phyllotaxis; `compound` =
    (pairs, leaflet length) builds pinnate leaves; bare = winter state, buds only.
    """
    s = Scene(seed, (size, size))
    rng = s.rng
    tex = [] if bare else sum((s.use(n, albedo, sat) for n in leaves), [])
    young = bark * [1.15, 1.1, 0.9] if young is None else np.asarray(young)
    axes = []
    main = s.curve([0, 0, 0], [rng.normal(0, 0.10), 1, 0], size * 0.86, 22, main_droop, 0.045)
    axes.append((main, stem, stem * 0.35, 0.30))

    def branch(axis, count, length, a, first, order):
        k = len(axis)
        for i in range(count):
            f = first + (0.94 - first) * (i + rng.uniform(-0.25, 0.25)) / max(count - 1, 1)
            j = int(np.clip(f * (k - 1), 1, k - 2))
            d = unit(axis[j + 1] - axis[j - 1])
            sides = (1, -1) if opposite else ((1,) if i % 2 else (-1,))
            for side in sides:
                v = rotate(d, Z, side * np.radians(a + rng.normal(0, 7)))
                v = unit(v + [0, 0, rng.normal(0, 0.28)])
                n = length * (1.0 - 0.72 * f) * rng.uniform(0.75, 1.2)
                c = s.curve(axis[j], v, n, max(6, int(n / 0.02)), droop, 0.06)
                axes.append((c, max(finest * 1.2, stem * (0.62 if order == 1 else 0.42)), max(finest, stem * 0.28), 0.12))
                if order <= sub and len(c) > 5:
                    branch(c, max(2, int(n / twigs)), n * 0.55, a * 0.9, 0.22, order + 1)

    branch(main, shoots, shoot, angle, 0.12, 1)
    for axis, r0, r1, _ in axes:
        s.tube(axis, r0, r1, bark, tip=young)

    def put(base, d, n, scale=1.0):
        if rng.random() > keep:
            return
        first = len(s.parts)
        long = rng.uniform(*leaf) * scale
        d = unit(d)
        stalk = base + d * petiole
        if compound:
            pairs, leaflet = compound
            rachis = s.curve(base, d, long, 12, 0.5, 0.03, free=True)
            s.tube(rachis, 0.0011, 0.0006, albedo * np.array([1.3, 1.1, 1.0]), trans=0.2)
            for i in range(pairs + 1):
                j = int(np.interp(i, [0, pairs], [3, 11]))
                e = unit(rachis[min(j + 1, 11)] - rachis[j - 1])
                for side in ((1, -1) if i < pairs else (0,)):
                    v = rotate(e, n, side * np.radians(rng.normal(58, 6)))
                    s.leaf(tex[rng.integers(len(tex))], rachis[j], v, n + rng.normal(0, 0.18, 3), leaflet * rng.uniform(0.85, 1.12) * (1 if side else 1.1),
                           width=width, curl=rng.normal(0.3, 0.15), fold=0.22, colour=vary(rng, (1, 1, 1), 0.07, 0.03))
            s.prune(first)
            return
        t = tex[rng.integers(len(tex))]
        foot = stalk + d * long * t[2]
        if np.linalg.norm(foot - base) > 0.004:  # the scanned stalks are thinner than a texel
            s.tube([base, (base + foot) / 2, foot], 0.0009, 0.0007, albedo * np.array([1.5, 1.05, 0.9]), trans=0.2)
        s.leaf(t, stalk, d, n, long, width=width * rng.uniform(0.9, 1.1), curl=rng.normal(curl, 0.22), fold=rng.uniform(0.05, 0.4),
               wave=wave, colour=vary(rng, (1, 1, 1)), twist=rng.normal(0, 0.25))
        s.prune(first)

    for axis, _, _, first in axes:
        seg = np.linalg.norm(np.diff(axis, axis=0), axis=1)
        total = seg.sum()
        step = spacing * rng.uniform(0.9, 1.1)
        at = np.arange(max(first * total, step * 0.6), total, step)
        if cluster:  # oak: most leaves crowd at the end of the shoot
            at = total * (1 - (1 - np.linspace(0.05, 1, max(4, len(at)))) ** 1.9)
        cum = np.concatenate([[0], np.cumsum(seg)])
        for i, q in enumerate(at):
            j = min(int(np.searchsorted(cum, q)), len(axis) - 2)
            p = np.array([np.interp(q, cum, axis[:, c]) for c in range(3)])
            d = unit(axis[min(j + 1, len(axis) - 1)] - axis[max(j - 1, 0)])
            if bare:
                side = 1 if i % 2 else -1
                for sd in ((1, -1) if opposite else (side,)):
                    v = rotate(d, Z, sd * np.radians(rng.normal(30, 8)))
                    s.blob(p + v * 0.003, rng.uniform(0.0016, 0.0024), young * rng.uniform(0.7, 1.2), 0.0, (0.55, 1.8, 0.55), v)
                continue
            for sd in ((1, -1) if opposite else ((1 if i % 2 else -1),)):
                v = rotate(d, Z, sd * np.radians(rng.normal(leaf_angle, 9)))
                v = unit(v + [0, -0.12, rng.normal(0, 0.25)])
                put(p, v, unit(Z + rng.normal(0, tilt, 3)), 0.72 + 0.28 * min(1, 3 * (1 - q / total) + 0.4))
        if not bare:
            put(axis[-1], unit(axis[-1] - axis[-3]), unit(Z + rng.normal(0, tilt, 3)), 0.75)
        else:
            s.blob(axis[-1], 0.0026, young, 0.0, (0.55, 2.0, 0.55), unit(axis[-1] - axis[-3]))
    return s


# ---------------------------------------------------------------------------------------------------- trees: conifers


def conifer_spray(seed, *, size=0.6, needle=(0.011, 0.017), width=0.0016, green=(0.026, 0.050, 0.022), fresh=(0.050, 0.085, 0.030), shoots=15, angle=52, shoot=0.30,
                  per_metre=1500, droop=0.25, bark=(0.10, 0.062, 0.038), flat=0.55, sub=2, lean=55):
    """A flat spruce / fir spray: side shoots in one plane, needles all around every shoot."""
    s = Scene(seed, (size, size))
    rng = s.rng
    axes = [(s.curve([0, 0, 0], [rng.normal(0, 0.06), 1, 0], size * 0.90, 26, 0.08, 0.03), 0.0032, 0.10)]

    def branch(axis, count, length, first, order):
        k = len(axis)
        for i in range(count):
            for side in (1, -1):
                f = first + (0.95 - first) * (i + rng.uniform(-0.35, 0.35)) / max(count - 1, 1)
                j = int(np.clip(f * (k - 1), 1, k - 2))
                d = unit(axis[j + 1] - axis[j - 1])
                v = unit(rotate(d, Z, side * np.radians(angle + rng.normal(0, 5))) + [0, 0, rng.normal(-0.05, 0.12)])
                n = length * (1 - 0.80 * f) * rng.uniform(0.75, 1.15)
                if n < 0.02:
                    continue
                c = s.curve(axis[j], v, n, max(5, int(n / 0.018)), droop, 0.04)
                axes.append((c, 0.0018 if order == 1 else 0.0012, 0.0))
                if order < sub and n > 0.09 and len(c) > 4:
                    branch(c, max(1, int(n / 0.055)), n * 0.5, 0.30, order + 1)

    branch(axes[0][0], shoots, shoot, 0.10, 1)
    green, fresh = np.array(green), np.array(fresh)
    for axis, r, first in axes:
        s.tube(axis, r, r * 0.5, np.array(bark))
        seg = np.linalg.norm(np.diff(axis, axis=0), axis=1).sum()
        k = int(seg * per_metre)
        f = np.sort(rng.uniform(first, 1, k))
        x = f * (len(axis) - 1)
        p = np.stack([np.interp(x, np.arange(len(axis)), axis[:, c]) for c in range(3)], 1)
        j = np.clip(x.astype(int), 0, len(axis) - 2)
        d = axis[j + 1] - axis[j]
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        side = np.cross(d, Z)
        side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-6)
        up = np.cross(side, d)
        a = rng.uniform(0, 2 * np.pi, k)
        out = side * np.cos(a)[:, None] + up * (np.sin(a) * flat)[:, None]
        t = np.radians(lean + rng.normal(0, 9, k)) * (1 - 0.55 * f**6)  # the needles of the tip point forward
        v = d * np.cos(t)[:, None] + out * np.sin(t)[:, None]
        age = np.clip((f - 0.45) / 0.55, 0, 1)[:, None] * rng.uniform(0.3, 1.0)
        c = (green + (fresh - green) * age) * rng.uniform(0.75, 1.25, (k, 1))
        s.needles(p + v * r, v, rng.uniform(*needle, k) * (1 - 0.35 * f**5), width, c, c * 1.12)
        s.blob(axis[-1], 0.0022, np.array(bark) * 1.6, 0.0)
    return s


def pine_spray(seed, *, size=0.55, needle=(0.045, 0.065), width=0.0017, green=(0.040, 0.066, 0.032), tips=9, bark=(0.14, 0.085, 0.05)):
    """Scots pine: bare inner twigs, brushes of long paired needles at the shoots."""
    s = Scene(seed, (size, size))
    rng = s.rng
    main = s.curve([0, 0, 0], [rng.normal(0, 0.10), 1, 0], size * 0.84, 18, 0.0, 0.04)
    axes = [(main, 0.0045, 0.35)]
    for i in range(tips):
        f = 0.14 + 0.80 * i / (tips - 1)
        j = int(f * 17)
        side = 1 if i % 2 else -1
        d = unit(main[min(j + 1, 17)] - main[j - 1])
        v = unit(rotate(d, Z, side * np.radians(rng.normal(48, 8))) + [0, 0, rng.normal(0, 0.35)])
        axes.append((s.curve(main[j], v, size * rng.uniform(0.34, 0.54) * (1.15 - 0.75 * f), 12, -0.6, 0.05), 0.0026, 0.25))
    green = np.array(green)
    for axis, r, first in axes:
        s.tube(axis, r, r * 0.6, np.array(bark))
        seg = np.linalg.norm(np.diff(axis, axis=0), axis=1).sum()
        k = int(seg * (1 - first) * 1500)
        f = np.sort(first + (1 - first) * rng.beta(1.6, 1.0, k))
        x = f * (len(axis) - 1)
        p = np.stack([np.interp(x, np.arange(len(axis)), axis[:, c]) for c in range(3)], 1)
        j = np.clip(x.astype(int), 0, len(axis) - 2)
        d = axis[j + 1] - axis[j]
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        side = np.cross(d, Z)
        side /= np.maximum(np.linalg.norm(side, axis=1, keepdims=True), 1e-6)
        up = np.cross(side, d)
        a = rng.uniform(0, 2 * np.pi, k)
        t = np.radians(np.clip(rng.normal(52, 10, k), 18, 80)) * (1 - 0.45 * f**4)
        v = d * np.cos(t)[:, None] + (side * np.cos(a)[:, None] + up * np.sin(a)[:, None]) * np.sin(t)[:, None]
        c = green * rng.uniform(0.7, 1.3, (k, 1)) * (0.85 + 0.3 * f[:, None])
        n = rng.uniform(*needle, k)
        for w in (0.06, -0.06):  # needles come in pairs
            s.needles(p, v + side * w + rng.normal(0, 0.03, (k, 3)), n, width, c, c * 1.15, bend=0.10)
        s.blob(axis[-1], 0.004, np.array([0.30, 0.20, 0.12]), 0.0, (0.6, 1.6, 0.6), unit(axis[-1] - axis[-2]))
    return s


def larch_spray(seed, *, size=0.6, bare=False):
    """Larch: thin hanging twigs with rosettes of soft needles on short spurs (bare in winter: only the spurs, a cone)."""
    s = Scene(seed, (size, size))
    rng = s.rng
    bark = np.array([0.17, 0.12, 0.075])
    main = s.curve([0, 0, 0], [rng.normal(0, 0.06), 1, 0], size * 0.90, 20, 0.1, 0.03)
    axes = [(main, 0.0032)]
    for i in range(21):
        f = 0.10 + 0.86 * i / 20
        j = int(np.clip(f * 19, 1, 18))
        side = 1 if i % 2 else -1
        j = min(j, len(main) - 2)
        v = unit(rotate(unit(main[j + 1] - main[j - 1]), Z, side * np.radians(rng.normal(58, 8))) + [0, 0, rng.normal(0, 0.3)])
        axes.append((s.curve(main[j], v, size * rng.uniform(0.36, 0.52) * (1.1 - 0.75 * f), 12, 0.9, 0.05), 0.0017))
    green = np.array([0.080, 0.122, 0.040])
    for axis, r in axes:
        s.tube(axis, r, r * 0.5, bark)
        seg = np.linalg.norm(np.diff(axis, axis=0), axis=1).sum()
        for q in np.arange(0.02, seg, 0.013):
            x = q / seg * (len(axis) - 1)
            j = min(int(x), len(axis) - 2)
            d = unit(axis[j + 1] - axis[j])
            p = axis[j] + (axis[j + 1] - axis[j]) * (x - j)
            out = unit(np.cross(d, rng.normal(0, 1, 3)))
            s.blob(p + out * 0.0025, 0.0021, bark * 0.8, 0.0)
            if bare:
                continue
            k = 26
            a, t = rng.uniform(0, 6.283, k), np.radians(rng.uniform(25, 88, k))
            e1 = unit(np.cross(out, d))
            v = out * np.cos(t)[:, None] + (d * np.cos(a)[:, None] + e1 * np.sin(a)[:, None]) * np.sin(t)[:, None]
            c = green * rng.uniform(0.75, 1.25) * rng.uniform(0.85, 1.15, (k, 1))
            s.needles(np.repeat((p + out * 0.004)[None], k, 0), v, rng.uniform(0.016, 0.027, k), 0.0014, c, c * 1.15, trans=0.7)
        if rng.random() < (0.5 if bare else 0.15):
            p = axis[len(axis) // 2] + [0, 0.012, 0.004]
            for i in range(26):
                a = i * 2.4
                s.blob(p + [np.cos(a) * 0.006 * (1 - i / 34), -0.008 + i * 0.0009, abs(np.sin(a)) * 0.006], 0.0038, np.array([0.16, 0.105, 0.065]) * rng.uniform(0.7, 1.2), 0.0, (1, 0.7, 1))
    return s


# ---------------------------------------------------------------------------------------------------- ground plants


def tuft(seed, *, width, height, count, blade=0.004, colours=((0.05, 0.095, 0.022),), tips=None, spread=0.55, lean=0.35, droop=0.7, base=0.35, dead=0.0,
         dead_colour=(0.30, 0.235, 0.125), short=0.45, fold=0.5, scan=None, scan_albedo=None, stiff=1.0, scene=None):
    """Blades that rise from a strip at the bottom of the card and bend over."""
    s = scene or Scene(seed)
    rng = s.rng
    sprite = s.use(scan, (1, 1, 1)) if scan else None
    for i in range(count):
        x = rng.normal(0, 1) * width * 0.5 * base
        x = np.clip(x, -width * 0.42, width * 0.42)
        h = height * rng.uniform(short, 1.0) * (1 - 0.35 * abs(x) / (width / 2))
        out = x / (width / 2) * spread + rng.normal(0, lean)
        c = s.curve([x, -0.01 * height, rng.normal(0, width * 0.10)], [out, 1, rng.normal(0, 0.3)], h * rng.uniform(0.98, 1.08), 12, droop * rng.uniform(0.2, 1.4) * abs(out) * 2.2, 0.03 / stiff)
        within(c, width * 0.485)
        k = colours[rng.integers(len(colours))]
        t = tips[rng.integers(len(tips))] if tips else np.array(k) * 1.15
        if rng.random() < dead:
            k, t = np.array(dead_colour) * rng.uniform(0.7, 1.2), np.array(dead_colour) * rng.uniform(0.9, 1.3)
        v = rng.uniform(0.78, 1.22)
        s.blade(c, blade * rng.uniform(0.7, 1.3), np.array(k) * v, np.array(t) * v, fold=fold, twist=rng.normal(0, 0.9), sprite=sprite[rng.integers(len(sprite))] if sprite else None)
    return s


def grain_head(s, axis, length, colour, *, spikelets=9, grain=0.0035, awn=0.0, awn_colour=None):
    """An ear: spikelets in two rows along the end of the stalk, with awns for barley and grasses."""
    rng = s.rng
    seg = np.linalg.norm(np.diff(axis, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    for i in range(spikelets):
        q = cum[-1] - length * (1 - i / spikelets)
        p = np.array([np.interp(q, cum, axis[:, c]) for c in range(3)])
        j = min(int(np.searchsorted(cum, q)), len(axis) - 1)
        d = unit(axis[j] - axis[j - 1])
        for side in (1, -1):
            o = rotate(d, Z, side * 0.5)
            t = np.sin(np.pi * (i + 1.2) / (spikelets + 1.6)) ** 0.5
            s.blob(p + o * grain * 0.9 + [0, 0, rng.uniform(0, grain)], grain * t * rng.uniform(0.9, 1.1), np.array(colour) * rng.uniform(0.8, 1.2), 0.4, (0.62, 1.7, 0.62), o)
            if awn:
                s.needles((p + o * grain)[None], unit(d + o * 0.35 + rng.normal(0, 0.05, 3))[None], awn * rng.uniform(0.8, 1.1), 0.0011, awn_colour or colour, awn_colour or colour, 0.6, 0.05)


def meadow(seed, seeds=False, width=0.7, height=0.55, dry=False):
    green = ((0.052, 0.092, 0.022), (0.068, 0.108, 0.030), (0.044, 0.080, 0.022), (0.085, 0.115, 0.040))
    straw = ((0.30, 0.235, 0.125), (0.25, 0.20, 0.11), (0.20, 0.155, 0.085), (0.35, 0.285, 0.165))
    s = tuft(seed, width=width, height=height * (0.72 if seeds else 1), count=150 if not dry else 130, blade=0.0052, colours=straw if dry else green, dead=0.12 if not dry else 0,
             droop=0.9 if not dry else 1.5, lean=0.32 if not dry else 0.5, base=0.62)
    if seeds:
        rng = s.rng
        panicle = s.use('panicle', (0.24, 0.185, 0.115))
        brome = s.use('brome', (0.16, 0.165, 0.080))
        for i in range(9):
            x = (-0.40 + 0.80 * (i + rng.uniform(0.1, 0.9)) / 9) * width
            tex = panicle[rng.integers(len(panicle))] if i % 3 else brome[rng.integers(len(brome))]
            s.leaf(tex, [x, 0, rng.uniform(-0.05, 0.08)], [rng.normal(0, 0.14), 1, 0], Z + rng.normal(0, 0.2, 3), height * rng.uniform(0.80, 0.98), curl=rng.normal(0, 0.25), fold=0.0, width=0.65)
    return s


def marram(seed, flower=False, dry=0.35, width=0.95, height=0.95):
    """Ammophila: stiff rolled blades, blue-green above, with a skirt of straw."""
    s = tuft(seed, width=width, height=height * 0.62, count=110, blade=0.0042, colours=((0.33, 0.265, 0.155), (0.27, 0.215, 0.125), (0.40, 0.33, 0.20)), lean=0.55, droop=1.3, base=0.30, short=0.4)
    green = ((0.105, 0.135, 0.070), (0.125, 0.150, 0.080), (0.085, 0.115, 0.058), (0.16, 0.17, 0.085))
    tuft(seed, width=width, height=height * (0.88 if flower else 1.0), count=210, blade=0.0044, colours=green, tips=((0.24, 0.215, 0.115), (0.15, 0.17, 0.085)), dead=dry, dead_colour=(0.36, 0.295, 0.175),
         lean=0.30, droop=0.95, base=0.27, short=0.5, stiff=1.6, fold=0.9, scene=s)
    if flower:
        for _ in range(8):
            x = s.rng.normal(0, 0.07) * width
            c = s.curve([x, 0, 0.02], [x * 2.0 + s.rng.normal(0, 0.12), 1, 0], height * s.rng.uniform(0.82, 0.98), 14, 0.1, 0.015)
            s.tube(c, 0.0022, 0.0016, (0.33, 0.29, 0.17), 0.1)
            grain_head(s, c, 0.13, (0.42, 0.34, 0.20), spikelets=26, grain=0.0052)
    return s


def reed(seed, dry=False, width=0.6, height=2.4):
    """Phragmites: canes with long side leaves that mostly point downwind and a purple-brown plume."""
    s = Scene(seed)
    rng = s.rng
    cane = np.array([0.36, 0.29, 0.165]) if dry else np.array([0.115, 0.135, 0.050])
    leaves = np.array([0.33, 0.265, 0.155]) if dry else np.array([0.066, 0.100, 0.034])
    plume = np.array([0.23, 0.175, 0.125]) if dry else np.array([0.135, 0.085, 0.070])
    wind = 1 if seed % 2 else -1
    for i in range(11):
        x = (-0.40 + 0.80 * (i + rng.uniform(0.1, 0.9)) / 11) * width
        h = height * rng.uniform(0.55, 0.93)
        c = within(s.curve([x, -0.01, rng.normal(0, 0.06)], [rng.normal(0, 0.035), 1, 0], h, 26, 0.02, 0.012), width * 0.47)
        s.tube(c, 0.0050, 0.0028, cane * rng.uniform(0.8, 1.2), 0.0)
        for j in np.sort(rng.uniform(2, 24.5, 6 if dry else 12)):
            q = int(j)
            at = c[q] + (c[min(q + 1, 25)] - c[q]) * (j - q)
            side = wind if rng.random() < 0.72 else -wind
            v = [side * rng.uniform(0.25, 0.7), 1.0, rng.normal(0, 0.45)]
            b = within(s.curve(at, v, rng.uniform(0.24, 0.48) * (0.7 if dry else 1), 14, rng.uniform(0.8, 2.6) + (0.8 if dry else 0), 0.03), width * 0.49)
            s.blade(b, 0.021, leaves * rng.uniform(0.75, 1.2), leaves * rng.uniform(0.95, 1.35), fold=0.3, twist=rng.normal(0, 1.1), base_width=0.7, veins=4)
        if dry or rng.random() < 0.7:
            top = c[-1]
            sway = wind * rng.uniform(0.2, 0.5)
            for k in range(70):
                f = k / 70
                a = within(s.curve(top - [0, 0.18 * f, 0], [sway + rng.normal(0, 0.5), 1.0, rng.normal(0, 0.4)], 0.12 * (0.35 + 0.85 * f), 6, 1.6, 0.08), width * 0.49)
                s.blade(a, 0.0070, plume * rng.uniform(0.7, 1.35), plume * rng.uniform(1.0, 1.5), fold=0.2, trans=0.6)
    return s


def heather(seed, flower=True, width=0.5, height=0.42, berry=False):
    """Calluna: a bush of thin upright shoots with scale leaves, in August covered with purple bells."""
    s = Scene(seed)
    rng = s.rng
    wood = np.array([0.095, 0.065, 0.045])
    green = np.array([0.055, 0.070, 0.028]) if not berry else np.array([0.050, 0.082, 0.026])
    bells = np.array([0.315, 0.150, 0.290])
    faded = np.array([0.21, 0.135, 0.095])
    for i in range(50):
        x = np.clip(rng.normal(0, 0.10), -0.19, 0.19) * width / 0.5
        c = s.curve([x, -0.01, rng.normal(0, 0.05)], [x * 3.2 + rng.normal(0, 0.25), 1, rng.normal(0, 0.35)], height * rng.uniform(0.40, 0.98) * (0.72 if berry else 1), 14, -0.15 if not berry else 0.5, 0.05)
        within(c, width * 0.46)
        s.tube(c, 0.0018, 0.0008, wood)
        tips = [(c, 0.10)]
        for j in range(1, 13):
            for side in (1, -1):
                if rng.random() < 0.75:
                    d = unit(c[j] - c[j - 1])
                    v = rotate(d, Z, side * np.radians(rng.normal(32, 8))) + [0, 0, rng.normal(0, 0.3)]
                    q = s.curve(c[j], v, height * rng.uniform(0.10, 0.22), 8, -0.6, 0.05)
                    within(q, width * 0.485)
                    s.tube(q, 0.0009, 0.0006, wood)
                    tips.append((q, 0.05))
        for axis, first in tips:
            n = int(np.linalg.norm(np.diff(axis, axis=0), axis=1).sum() * (1 - first) / 0.0021)
            f = np.linspace(first, 1, max(n, 2))
            p = np.stack([np.interp(f * (len(axis) - 1), np.arange(len(axis)), axis[:, k]) for k in range(3)], 1)
            d = unit(axis[-1] - axis[0])
            o = rng.normal(0, 1, (len(p), 3))
            o -= (o @ d)[:, None] * d
            o /= np.linalg.norm(o, axis=1, keepdims=True)
            if berry:
                c0 = green * rng.uniform(0.75, 1.3, (len(p), 1))
                s.needles(p, d * 0.5 + o, rng.uniform(0.005, 0.008, len(p)), 0.0022, c0, c0 * 1.2, 0.4)
                if rng.random() < 0.10:
                    s.blob(p[len(p) // 2] + [0, 0, 0.004], 0.0042, (0.012, 0.010, 0.016), 0.0)
                continue
            c0 = green * rng.uniform(0.75, 1.25, (len(p), 1))
            s.needles(p, d * 1.2 + o, rng.uniform(0.0035, 0.0055, len(p)), 0.0019, c0, c0 * 1.1, 0.4)
            for k in range(len(p)):
                if f[k] > 0.35 and p[k][1] > height * rng.uniform(0.08, 0.60) and rng.random() < 0.62:
                    tone = bells if flower else faded
                    s.blob(p[k] + o[k] * 0.0028, rng.uniform(0.0019, 0.0027), tone * rng.uniform(0.7, 1.35) * [1, rng.uniform(0.8, 1.2), 1], 0.7, (0.85, 1.25, 0.85), o[k] + d * 0.3)
    return s


def cotton_grass(seed, width=0.5, height=0.42):
    """Eriophorum of the bogs: a tussock with white tufts (May / June)."""
    s = tuft(seed, width=width, height=height * 0.72, count=120, blade=0.0026, colours=((0.065, 0.085, 0.030), (0.10, 0.105, 0.045), (0.17, 0.135, 0.07)), dead=0.25, lean=0.28, droop=0.8, base=0.42)
    rng = s.rng
    for _ in range(9):
        x = rng.normal(0, 0.09)
        c = within(s.curve([x, 0, 0.02], [x * 1.5 + rng.normal(0, 0.12), 1, 0], height * rng.uniform(0.70, 0.90), 12, 0.25, 0.02), width * 0.42)
        s.tube(c, 0.0011, 0.0008, (0.12, 0.125, 0.055), 0.1)
        s.blob(c[-1] + [0.001, 0.003, 0], 0.0085, (0.66, 0.65, 0.60), 0.6, (0.9, 1.15, 0.9))
        for _ in range(230):
            v = unit(rng.normal(0, 1, 3) * [1, 1, 0.8] + [0.15, 0.25, 0])
            s.needles((c[-1] + v * 0.006)[None], v[None], rng.uniform(0.007, 0.014), 0.0016, (0.70, 0.69, 0.64), (0.80, 0.79, 0.75), 0.9, 0.35, True)
    return s


def frond(s, base, direction, length, colour, *, pairs=17, normal=Z, width=0.55, droop=0.6, tip=None, first=0.22, leaflets=True):
    """A bipinnate fern frond: pinnae of even leaflets that shorten towards the tip."""
    rng = s.rng
    n = 40
    c = s.curve(base, direction, length, n, droop, 0.008)
    colour = np.asarray(colour, float)
    s.tube(c, length * 0.0042, length * 0.0012, colour * [1.6, 1.15, 1.0], 0.0)
    for i in range(pairs):
        f = first + (0.985 - first) * (i / (pairs - 1)) ** 0.92
        j = int(np.clip(f * (n - 1), 1, n - 2))
        d = unit(c[j + 1] - c[j - 1])
        m = unit(np.asarray(normal, float) + rng.normal(0, 0.10, 3))
        reach = length * width * 0.5 * (1 - ((f - first) / (1 - first)) ** 1.25) * (0.80 + 0.2 * min(1, (i + 1) / 3)) + length * 0.012
        for side in (1, -1):
            v = rotate(d, m, side * np.radians(rng.normal(72, 3) - 22 * f))
            q = s.curve(c[j], v, reach, 14, droop * 0.35, 0.012)
            q[:, 0] = np.clip(q[:, 0], -0.495, 0.495)
            tone = colour * rng.uniform(0.85, 1.15)
            s.tube(q, length * 0.0013, length * 0.0005, tone * 1.2, 0.2)
            k = max(3, int(reach / (length * 0.0135)))
            for a in range(k):
                g = (a + 0.4) / k
                x = np.array([np.interp(g * 13, np.arange(14), q[:, z]) for z in range(3)])
                e = unit(q[min(int(g * 13) + 1, 13)] - q[int(g * 13)])
                size = min(length * 0.052 * (1 - 0.82 * g) * (0.62 + 0.38 * (1 - f)), reach * 0.42) + length * 0.003
                for sd in (1, -1):
                    u = rotate(e, m, sd * np.radians(rng.normal(66, 5)))
                    b = s.curve(x, u, size, 5, 0.1, 0.01)
                    s.blade(b, min(length * 0.0115, size * 0.6), tone * rng.uniform(0.88, 1.12), tone * 1.12, normal=m, fold=0.12, base_width=0.95, taper=0.6)
    return c


def bracken(seed, dead=False, width=1.0, height=1.0):
    s = Scene(seed)
    colour = (0.165, 0.100, 0.055) if dead else (0.062, 0.108, 0.026)
    frond(s, [0, 0, 0], [s.rng.normal(0, 0.06), 1, 0], height * 0.97, colour, pairs=15, width=0.92, droop=0.55 if not dead else 1.3, first=0.30)
    return s


def male_fern(seed, width=1.0, height=0.8):
    """Dryopteris: a shuttlecock of fronds seen from the side."""
    s = Scene(seed)
    rng = s.rng
    for i, x in enumerate((-0.62, 0.60, -0.36, 0.34, -0.12, 0.13)):
        tone = np.array([0.050, 0.092, 0.024]) * rng.uniform(0.85, 1.2)
        frond(s, [x * 0.05, 0, -0.04 + 0.015 * i], [x, 0.95, 0.1], height * rng.uniform(0.80, 0.95) * (1 - 0.12 * abs(x)), tone, pairs=20, width=0.30, droop=0.9 * abs(x) + 0.2, normal=Z + [x * -0.4, 0.35, 0], first=0.10)
    return s


def bramble(seed, width=1.0, height=0.8):
    """Rubus: arching prickly canes with leaves of three to five leaflets."""
    s = Scene(seed, (width, 1.0))
    rng = s.rng
    albedo = np.array([0.044, 0.080, 0.024])
    tex = s.use('hazel', albedo, 0.9)
    for x, h in ((-0.40, 0.95), (0.42, 0.9), (0.05, 0.78), (-0.14, 0.66), (0.24, 0.62), (-0.55, 0.62), (0.60, 0.58)):
        c = s.curve([x * 0.35, 0, rng.normal(0, 0.03)], [x * 0.9, 1, rng.normal(0, 0.2)], h, 24, 2.3 if abs(x) > 0.2 else 1.0, 0.03, free=True)
        within(c, 0.44)
        c[:, 1] = np.maximum(c[:, 1], 0.0)
        s.tube(c, 0.0042, 0.002, (0.13, 0.062, 0.050))
        for j in range(2, 24):
            d = unit(c[min(j + 1, 23)] - c[j - 1])
            for side in (1, -1):
                if rng.random() < 0.18:
                    continue
                v = unit(rotate(d, Z, side * np.radians(rng.normal(58, 12))) + [0, 0.15, rng.normal(0.2, 0.4)])
                first = len(s.parts)
                stalk = s.curve(c[j], v, rng.uniform(0.04, 0.07), 5, 0.2, 0.03, free=True)
                s.tube(stalk, 0.0013, 0.001, (0.11, 0.075, 0.045))
                m = unit(Z + [0, 0.35, 0] + rng.normal(0, 0.4, 3))
                for a in ((0, 55, -55) if rng.random() < 0.6 else (0, 45, -45, 95, -95)):
                    e = rotate(unit(stalk[-1] - stalk[-2]), m, np.radians(a + rng.normal(0, 6)))
                    s.leaf(tex[rng.integers(len(tex))], stalk[-1], e, m + rng.normal(0, 0.15, 3), rng.uniform(0.055, 0.080) * (1.1 if a == 0 else 0.85), width=0.8, curl=0.3, fold=0.3, colour=vary(rng, (1, 1, 1), 0.14))
                s.prune(first)
    return s


# ---------------------------------------------------------------------------------------------------- flowers


def stalk(s, x=0.0, h=0.2, r=0.0011, colour=(0.075, 0.105, 0.035), lean=0.12, z=0.01):
    c = s.curve([x, -0.003, z], [s.rng.normal(0, lean), 1, 0], h, 12, 0.1, 0.02)
    s.tube(c, r, r * 0.8, colour, 0.15)
    return c


def petals(s, centre, axis, count, length, width, colour, *, open_=75, tip=None, trans=0.8, rows=1, z=0.0):
    """Ray florets / petals around an axis; open_: angle between the axis and the petals."""
    axis = unit(axis)
    e1 = unit(np.cross(axis, [0.31, 0.2, 0.93]))
    e2 = np.cross(axis, e1)
    for k in range(rows):
        for i in range(count):
            a = 2 * np.pi * (i + 0.5 * k + s.rng.uniform(-0.15, 0.15)) / count
            o = e1 * np.cos(a) + e2 * np.sin(a)
            t = np.radians(open_ - 22 * k + s.rng.normal(0, 4))
            d = axis * np.cos(t) + o * np.sin(t)
            b = np.array([centre + d * length * f * (1 - 0.18 * k) + axis * 0.02 * length * np.sin(np.pi * f) for f in np.linspace(0.05, 1, 6)])
            c = np.asarray(colour, float) * s.rng.uniform(0.88, 1.1)
            s.blade(b, width, c, np.asarray(tip if tip is not None else colour) * 1.0, normal=axis + o * 0.001, fold=0.15, base_width=0.5, taper=0.45, trans=trans)


def ground_leaves(s, name, albedo, count, length, spread=0.9, width=1.0):
    tex = s.use(name, albedo)
    for i in range(count):
        side = -1 + 2 * (i + 0.5) / count
        s.leaf(tex[i % len(tex)], [side * 0.01, 0.002, s.rng.normal(0, 0.01)], [side * spread * 2, s.rng.uniform(0.45, 1.0), s.rng.uniform(0.1, 0.7)], [0, 0.6, 1], length * s.rng.uniform(0.75, 1.05), width=width,
               curl=s.rng.uniform(0.2, 0.7), fold=0.2, colour=vary(s.rng, (1, 1, 1), 0.1))


def flower(kind, seed):
    """One small herb seen from the side; cards of 0.30 m unless FLOWER_SIZE says otherwise."""
    s = Scene(seed)
    rng = s.rng
    leaf = np.array([0.058, 0.105, 0.024])
    if kind == 'dandelion':
        ground_leaves(s, 'dandelion', leaf, 9, 0.16)
        for x, h in ((-0.05, 0.17), (0.03, 0.22), (0.07, 0.13)):
            c = stalk(s, x * 0.3, h, 0.0016, (0.14, 0.13, 0.065), 0.25)
            petals(s, c[-1], unit(c[-1] - c[-2] + [0, 0, 0.9]), 26, 0.021, 0.0052, (0.72, 0.44, 0.012), rows=3, open_=80)
    elif kind == 'dandelion_clock':
        ground_leaves(s, 'dandelion', leaf, 7, 0.15)
        for x, h in ((-0.05, 0.20), (0.05, 0.24)):
            c = stalk(s, x * 0.3, h, 0.0015, (0.16, 0.14, 0.075), 0.25)
            s.blob(c[-1], 0.005, (0.24, 0.19, 0.12), 0.0)
            v = rng.normal(0, 1, (420, 3))
            v /= np.linalg.norm(v, axis=1, keepdims=True)
            s.needles(np.repeat(c[-1][None], 420, 0) + v * 0.005, v, 0.017, 0.0009, (0.45, 0.43, 0.39), (0.74, 0.73, 0.70), 0.95, 0.05, True)
            for d in v[::4]:
                w = rng.normal(0, 1, (7, 3))
                s.needles(np.repeat((c[-1] + d * 0.019)[None], 7, 0), w * 0.8 + d, 0.0055, 0.0009, (0.74, 0.73, 0.70), (0.80, 0.79, 0.77), 0.95, radial=True)
    elif kind == 'daisy':
        ground_leaves(s, 'spatula', leaf, 9, 0.055)
        tex = s.use('daisy')
        for i, (x, h) in enumerate(((-0.05, 0.085), (-0.015, 0.125), (0.03, 0.10), (0.06, 0.07))):
            c = stalk(s, x * 0.6, h, 0.0011, (0.085, 0.105, 0.04), 0.3)
            n = unit([x * 2, 0.75, 1.0])
            up = unit(np.cross(n, [1, 0.1, 0]))
            s.leaf(tex[i % len(tex)], c[-1] - up * 0.013, up, n, 0.026, curl=0.0, fold=0.0, trans=0.8)
    elif kind in ('clover_white', 'clover_red'):
        red = kind == 'clover_red'
        tex = s.use('hazel', leaf * 0.95)
        for i in range(17):
            x = rng.uniform(-0.12, 0.12)
            c = stalk(s, x * 0.5, rng.uniform(0.04, 0.12) * (1.35 if red else 1), 0.0009, (0.085, 0.115, 0.04), 0.7, rng.normal(0, 0.02))
            m = unit([0, 0.7, 1] + rng.normal(0, 0.25, 3))
            for a in (0, 120, 240):
                s.leaf(tex[rng.integers(len(tex))], c[-1], rotate(unit(np.cross(m, [1, 0, 0])), m, np.radians(a + 180)), m, rng.uniform(0.016, 0.022), width=1.1, curl=0.2, fold=0.3, colour=vary(rng, (1, 1, 1), 0.1))
        for x, h in ((-0.06, 0.13), (0.02, 0.17), (0.07, 0.12)):
            c = stalk(s, x * 0.5, h * (1.35 if red else 1), 0.0012, lean=0.3)
            tone = np.array([0.50, 0.17, 0.32]) if red else np.array([0.66, 0.62, 0.52])
            s.blob(c[-1], 0.0085 if red else 0.0068, tone * 0.8, 0.4)
            v = rng.normal(0, 1, (110, 3)) * [1, 1, 1] + [0, 0.35, 0.3]
            v /= np.linalg.norm(v, axis=1, keepdims=True)
            r = 0.0125 if red else 0.0100
            t = tone * rng.uniform(0.75, 1.15, (110, 1))
            s.needles(np.repeat(c[-1][None], 110, 0) + v * r * 0.35, v, r * 0.95, 0.0032, t * 0.75, t, 0.7, 0.15, True)
    elif kind == 'buttercup':
        ground_leaves(s, 'geranium', leaf, 6, 0.06, 0.6)
        for x, h in ((-0.07, 0.20), (-0.02, 0.27), (0.03, 0.23), (0.08, 0.17)):
            c = stalk(s, x * 0.4, h, 0.0010, lean=0.25)
            petals(s, c[-1], unit([x * 2, 0.75, 0.8]), 5, 0.012, 0.0125, (0.74, 0.50, 0.010), open_=58)
            s.blob(c[-1] + [0, 0.002, 0.003], 0.0032, (0.55, 0.44, 0.03), 0.3)
    elif kind == 'sea_lavender':
        ground_leaves(s, 'laurel', (0.075, 0.105, 0.048), 7, 0.10, 0.7, 0.9)
        for x in (-0.05, 0.0, 0.05):
            c = stalk(s, x * 0.4, rng.uniform(0.20, 0.26), 0.0012, (0.11, 0.12, 0.055), 0.25)
            for j in range(5, 12):
                for side in (1, -1):
                    v = rotate(unit(c[min(j, 11)] - c[j - 1]), Z, side * np.radians(rng.normal(48, 8)))
                    q = s.curve(c[j - 1], v + [0, 0, rng.normal(0, 0.3)], rng.uniform(0.03, 0.07) * (1.25 - j / 14), 8, 0.4, 0.05)
                    s.tube(q, 0.0007, 0.0005, (0.11, 0.12, 0.055))
                    for k in range(2, 8):
                        for _ in range(2):
                            s.blob(q[k] + rng.normal(0, 0.0016, 3) + [0, 0.0025, 0.002], rng.uniform(0.0020, 0.0030), np.array([0.33, 0.24, 0.50]) * rng.uniform(0.75, 1.25), 0.8, (0.8, 1.2, 0.8))
    elif kind == 'thrift':
        s = tuft(seed, width=0.24, height=0.07, count=130, blade=0.0018, colours=((0.060, 0.090, 0.034), (0.075, 0.10, 0.04)), scene=s, base=0.5)
        for x in (-0.07, -0.03, 0.015, 0.05, 0.075):
            c = stalk(s, x, rng.uniform(0.10, 0.17), 0.0010, (0.11, 0.115, 0.055), 0.12)
            s.blob(c[-1], 0.0062, (0.42, 0.20, 0.31), 0.4)
            v = rng.normal(0, 1, (80, 3)) + [0, 0.7, 0.4]
            v /= np.linalg.norm(v, axis=1, keepdims=True)
            t = np.array([0.58, 0.27, 0.42]) * rng.uniform(0.8, 1.2, (80, 1))
            s.needles(np.repeat(c[-1][None], 80, 0), v, 0.010, 0.0040, t * 0.8, t, 0.8, 0.1, True)
    elif kind == 'sea_aster':
        ground_leaves(s, 'willow', (0.068, 0.105, 0.040), 8, 0.11, 0.7, 0.9)
        for x in (-0.05, 0.0, 0.06):
            c = stalk(s, x * 0.4, rng.uniform(0.18, 0.25), 0.0016, (0.12, 0.10, 0.055), 0.2)
            for k in range(5):
                q = s.curve(c[6 + k], [rng.normal(0, 0.7), 1, rng.normal(0, 0.3)], rng.uniform(0.02, 0.05), 5, 0.0, 0.04)
                s.tube(q, 0.0008, 0.0007, (0.10, 0.11, 0.05))
                n = unit([rng.normal(0, 0.5), 0.6, 1])
                petals(s, q[-1], n, 17, 0.0105, 0.0026, (0.42, 0.33, 0.58), open_=82)
                s.blob(q[-1] + n * 0.0015, 0.0036, (0.62, 0.42, 0.03), 0.2)
    elif kind == 'cow_parsley':
        ground_leaves(s, 'parsley', leaf, 5, 0.26, 0.8)
        for x, h in ((-0.10, 0.62), (0.05, 0.74), (0.14, 0.52)):
            c = stalk(s, x * 0.3, h, 0.0022, (0.085, 0.115, 0.045), 0.16)
            for a in range(11):
                v = unit([np.cos(a * 2.4) * 0.62, 1.0, np.sin(a * 2.4) * 0.62])
                q = s.curve(c[-1], v, 0.055, 6, 0.0, 0.02)
                s.tube(q, 0.0008, 0.0006, (0.095, 0.125, 0.05))
                for _ in range(26):
                    o = rng.normal(0, 1, 3) * [0.0095, 0.0030, 0.0095]
                    s.blob(q[-1] + o, rng.uniform(0.0018, 0.0030), np.array([0.72, 0.72, 0.66]) * rng.uniform(0.85, 1.08), 0.8, (1.2, 0.6, 1.2))
    elif kind == 'poppy':
        ground_leaves(s, 'dandelion', leaf, 6, 0.16, 0.7)
        for x, h in ((-0.07, 0.36), (0.02, 0.46), (0.09, 0.30)):
            c = stalk(s, x * 0.5, h, 0.0013, lean=0.2)
            petals(s, c[-1], unit([x * 2, 0.55, 1.0]), 4, 0.030, 0.046, (0.62, 0.028, 0.012), open_=62, trans=0.9)
            s.blob(c[-1] + [0, 0.003, 0.010], 0.0055, (0.035, 0.032, 0.03), 0.0)
    elif kind == 'cornflower':
        for x, h in ((-0.09, 0.40), (0.0, 0.48), (0.08, 0.36), (0.03, 0.30)):
            c = stalk(s, x * 0.5, h, 0.0012, (0.10, 0.125, 0.075), 0.15)
            for j in range(2, 10, 2):
                b = s.curve(c[j], [rng.choice([-1, 1]) * 0.6, 1, rng.normal(0, 0.4)], 0.09, 8, 0.5, 0.03)
                s.blade(b, 0.005, (0.095, 0.12, 0.07), (0.11, 0.135, 0.08))
            n = unit([x, 0.7, 1.0])
            petals(s, c[-1], n, 11, 0.021, 0.0085, (0.075, 0.115, 0.62), open_=66, rows=2)
            s.blob(c[-1] + n * 0.003, 0.0052, (0.16, 0.05, 0.36), 0.3)
    elif kind == 'wood_anemone':
        tex = s.use('geranium', leaf)
        for x, h in ((-0.07, 0.10), (-0.02, 0.14), (0.04, 0.12), (0.08, 0.09)):
            c = stalk(s, x * 0.8, h, 0.0009, (0.12, 0.10, 0.055), 0.2)
            m = unit([0, 0.8, 1])
            for a in (0, 120, 240):
                s.leaf(tex[rng.integers(len(tex))], c[7], rotate(unit(np.cross(m, [1, 0, 0])), m, np.radians(a + 180)), m, 0.036, width=0.8, curl=0.4, fold=0.2, colour=vary(rng, (1, 1, 1), 0.1))
            petals(s, c[-1], unit([x * 2, 0.7, 1.0]), 6, 0.0165, 0.0115, (0.74, 0.735, 0.72), open_=70)
            s.blob(c[-1] + [0, 0.002, 0.004], 0.0034, (0.60, 0.50, 0.08), 0.3)
    elif kind == 'glasswort':
        for i in range(9):
            x = rng.uniform(-0.09, 0.09)
            c = stalk(s, x, rng.uniform(0.12, 0.23), 0.0022, (0.10, 0.125, 0.035), 0.12, rng.normal(0, 0.02))
            for j in range(2, 11):
                for side in (1, -1):
                    f = 1 - j / 14
                    q = s.curve(c[j], rotate(Y, Z, side * 0.55) + [0, 0, rng.normal(0, 0.3)], 0.055 * f, 7, -0.6, 0.02)
                    mix = np.clip(rng.normal(0.35, 0.3), 0, 1)
                    s.tube(q, 0.0021, 0.0017, np.array([0.11, 0.135, 0.035]) * (1 - mix) + np.array([0.27, 0.055, 0.045]) * mix, 0.5)
    elif kind == 'sea_purslane':
        tex = s.use('spatula', (0.155, 0.175, 0.115), 0.5)
        for i in range(16):
            x = rng.uniform(-0.10, 0.10)
            c = s.curve([x * 0.6, 0, rng.normal(0, 0.02)], [x * 5, 1, rng.normal(0, 0.3)], rng.uniform(0.14, 0.24), 12, 0.3, 0.05)
            s.tube(c, 0.0016, 0.001, (0.17, 0.13, 0.085))
            for j in range(2, 12):
                for side in (1, -1):
                    v = rotate(unit(c[j] - c[j - 1]), Z, side * np.radians(rng.normal(55, 10)))
                    s.leaf(tex[rng.integers(len(tex))], c[j], v, Z + rng.normal(0, 0.5, 3), rng.uniform(0.020, 0.032), curl=0.1, fold=0.2, width=0.9, colour=vary(rng, (1, 1, 1), 0.1))
    elif kind == 'nettle':
        tex = s.use('hornbeam', (0.046, 0.082, 0.024))
        for x, h in ((-0.12, 0.62), (0.0, 0.74), (0.12, 0.56), (0.05, 0.45), (-0.05, 0.5)):
            c = stalk(s, x * 0.6, h, 0.0024, (0.10, 0.105, 0.045), 0.1, rng.normal(0, 0.03))
            for j in range(2, 12):
                f = 1 - 0.55 * j / 12
                for side in (1, -1):
                    v = unit([side * (1 if j % 2 else 0.45), 0.25 - 0.25 * f, (0.2 if j % 2 else 0.8)])
                    s.leaf(tex[rng.integers(len(tex))], c[j], v, [0, 0.9, 0.7], 0.095 * f, width=0.95, curl=0.6, fold=0.25, colour=vary(rng, (1, 1, 1), 0.1))
    return s


FLOWERS = ('dandelion', 'dandelion_clock', 'daisy', 'clover_white', 'clover_red', 'buttercup', 'wood_anemone', 'cow_parsley', 'sea_lavender', 'thrift', 'sea_aster', 'glasswort', 'sea_purslane', 'poppy',
           'cornflower', 'nettle')
FLOWER_SIZE = {'daisy': 0.18, 'cow_parsley': 0.85, 'poppy': 0.52, 'cornflower': 0.54, 'wood_anemone': 0.20, 'nettle': 0.80, 'clover_white': 0.24, 'clover_red': 0.30, 'thrift': 0.24}

# ---------------------------------------------------------------------------------------------------- crops


def cereal(seed, state, width=0.5, height=0.95, barley=False):
    """Winter wheat: `young` (tillering, 12 cm), `green` (June, ears out), `ripe` (July / August)."""
    s = Scene(seed)
    rng = s.rng
    if state == 'young':
        return tuft(seed, width=width, height=height, count=95, blade=0.0062, colours=((0.050, 0.098, 0.022), (0.060, 0.112, 0.028)), droop=1.1, lean=0.45, base=0.85, spread=0.25)
    ripe = state == 'ripe'
    straw = np.array([0.42, 0.315, 0.155]) if ripe else np.array([0.085, 0.125, 0.042])
    leaves = np.array([0.34, 0.255, 0.13]) if ripe else np.array([0.058, 0.102, 0.030])
    ear = np.array([0.43, 0.31, 0.145]) if ripe else np.array([0.125, 0.165, 0.060])
    for i in range(34):
        x = (-0.42 + 0.84 * (i + rng.uniform(0, 1)) / 34) * width
        h = height * rng.uniform(0.80, 0.96)
        c = s.curve([x, -0.01, rng.normal(0, 0.06)], [rng.normal(0, 0.05), 1, 0], h, 22, 0.05, 0.012)
        if ripe:  # the ears nod
            for j in range(18, 22):
                c[j] += np.array([(j - 17) ** 1.6 * 0.0022 * (1 if i % 2 else -1), -(j - 17) ** 1.7 * 0.0012, 0])
        within(c, width * 0.46)
        s.tube(c, 0.0019, 0.0014, straw * rng.uniform(0.85, 1.15), 0.1)
        grain_head(s, c, 0.080, ear * rng.uniform(0.85, 1.15), spikelets=10, grain=0.0062, awn=0.085 if barley else 0.012)
        for j in np.clip(np.array([4, 8, 12, 16]) + rng.integers(-3, 3, 4), 1, 17):
            b = s.curve(c[j], [rng.choice([-1, 1]) * rng.uniform(0.4, 0.8), 1, rng.normal(0, 0.4)], rng.uniform(0.14, 0.22), 11, 2.4 if ripe else 1.5, 0.03)
            within(b, width * 0.49)
            s.blade(b, 0.010 if not ripe else 0.006, leaves * rng.uniform(0.8, 1.2), leaves * 1.15, fold=0.3, twist=rng.normal(0, 1.2))
    return s


def maize(seed, width=0.75, height=2.4, tassel=True):
    s = Scene(seed)
    rng = s.rng
    c = s.curve([0, -0.01, 0], [rng.normal(0, 0.02), 1, 0], height * 0.90, 30, 0.0, 0.006)
    s.tube(c, 0.0135, 0.0065, (0.085, 0.125, 0.040), 0.0)
    green = np.array([0.052, 0.098, 0.024])
    for i, j in enumerate(range(3, 27, 2)):
        side = 1 if i % 2 else -1
        long = 0.72 * np.sin(np.pi * (0.22 + 0.62 * i / 11))
        b = s.curve(c[j], [side * rng.uniform(0.3, 0.6), 1.0, rng.normal(0, 0.6)], long, 18, rng.uniform(1.8, 3.0), 0.015)
        within(b, width * 0.485)
        s.blade(b, 0.082, green * rng.uniform(0.85, 1.2), green * 1.25, normal=[side * -0.3, 0.6, 1], fold=0.32, twist=rng.normal(0, 0.8), base_width=0.45, taper=0.8, veins=6)
    for j, side in ((13, 1), (15, -1)):  # cobs in their husks
        p = c[j] + [side * 0.022, 0.05, 0.012]
        d = unit([side * 0.28, 1, 0.15])
        s.blob(p + d * 0.05, 0.025, (0.115, 0.150, 0.052), 0.0, (1, 4.2, 1), d)
        v = d + rng.normal(0, 0.35, (60, 3))
        s.needles(np.repeat((p + d * 0.145)[None], 60, 0), v, 0.055, 0.0016, (0.20, 0.10, 0.05), (0.14, 0.06, 0.035), 0.4, 0.5)
    if tassel:
        for i in range(11):
            q = s.curve(c[-1] - [0, 0.012 * i, 0], [rng.normal(0, 0.45), 1, rng.normal(0, 0.4)], 0.20, 12, 0.5, 0.03)
            s.tube(q, 0.0016, 0.001, (0.25, 0.20, 0.095))
            for k in range(2, 12):
                for sd in (1, -1):
                    s.blob(q[k] + [sd * 0.0035, 0, 0], 0.0032, np.array([0.30, 0.235, 0.105]) * rng.uniform(0.8, 1.2), 0.3, (0.7, 1.6, 0.7))
    return s


def rapeseed(seed, width=0.6, height=1.2):
    s = Scene(seed)
    rng = s.rng
    tex = s.use('spatula', (0.070, 0.115, 0.050), 0.7)
    for i in range(6):
        x = rng.uniform(-0.28, 0.28) * width
        c = s.curve([x, -0.01, rng.normal(0, 0.05)], [rng.normal(0, 0.08), 1, 0], height * rng.uniform(0.80, 0.94), 22, 0.05, 0.015)
        s.tube(c, 0.0046, 0.0020, (0.105, 0.145, 0.065))
        heads = [c]
        for j in range(8, 20, 2):
            for side in (1, -1):
                q = s.curve(c[j], [side * 0.55, 1, rng.normal(0, 0.4)], height * 0.24 * (1.35 - j / 22), 10, -0.3, 0.03)
                within(q, width * 0.46)
                s.tube(q, 0.0021, 0.0014, (0.105, 0.145, 0.065))
                heads.append(q)
        for j in range(1, 17):
            v = [rng.choice([-1, 1]) * 0.9, 0.5, rng.normal(0.2, 0.5)]
            s.leaf(tex[rng.integers(len(tex))], c[j], v, [0, 0.5, 1], rng.uniform(0.09, 0.19) * (1.15 - j / 24), width=1.1, curl=0.9, fold=0.2, colour=vary(rng, (1, 1, 1), 0.1))
        for q in heads:
            for k in range(26):
                f = rng.uniform(0, 1)
                o = rng.normal(0, 1, 3) * [0.013, 0.004, 0.013] * (1.1 - 0.6 * f)
                p = q[-1] + [0, -0.055 + 0.065 * f, 0] + o
                p[0] = np.clip(p[0], -width * 0.48, width * 0.48)
                petals(s, p, unit(o * 60 + [0, 0.6, 0.7]), 4, 0.0088, 0.0078, (0.72, 0.56, 0.015), open_=72)
    return s


def beet(seed, width=0.55, height=0.45):
    """Sugar beet: a rosette of long, wavy leaves on pale stalks."""
    s = Scene(seed, (width, width))
    rng = s.rng
    tex = s.use('laurel', (0.050, 0.100, 0.024))
    for i in range(19):
        x = -1 + 2 * (i % 10) / 9 + rng.normal(0, 0.08)
        q = s.curve([x * 0.025, 0, rng.normal(0, 0.02) + 0.02 * (i // 10)], [x * 0.62, 1, rng.normal(0.15, 0.35)], height * rng.uniform(0.30, 0.44), 9, 0.4 * abs(x), 0.02, free=True)
        first = len(s.parts)
        s.tube(q, 0.0048, 0.0032, (0.19, 0.235, 0.105), 0.2)
        d = unit(q[-1] - q[-2])
        s.leaf(tex[rng.integers(len(tex))], q[-1] - d * 0.02, d, [0, 0.45, 1] + rng.normal(0, 0.3, 3), height * rng.uniform(0.40, 0.50), width=1.35, curl=rng.uniform(0.4, 1.1), fold=0.25, wave=0.35, colour=vary(rng, (1, 1, 1), 0.12))
        x0 = np.abs(s.parts[-1][0][..., 0]).max()
        if x0 > width * 0.494:
            del s.parts[first:]
    return s


# ---------------------------------------------------------------------------------------------------- floors seen from above
# Tileable ground materials for steps/materials.py. Everything is laid on the plane z = 0, z towards the sky; what
# crosses the border of the tile is laid once more on the other side.


class Floor(Scene):
    """A square tile of ground; `wrap` repeats the parts laid since a mark at the borders of the tile."""

    margin = 0.06  # of the tile, rendered around it so that the occlusion is continuous

    def __init__(self, seed, tile, ground):
        super().__init__(seed)
        self.tile = tile
        e = tile * 0.7
        x, y = np.meshgrid([-e, e], [tile / 2 - e, tile / 2 + e])
        p = np.dstack([x, y, np.zeros((2, 2))])
        self.quads(p, np.broadcast_to(Z, (2, 2, 3)), np.zeros((2, 2, 2)), ground, -1, 0.0, 0.0)

    def flat_scans(self):
        """Keeps the veins of the leaf scans but not their overall doming: the leaves are bent by the geometry."""
        for k, s in enumerate(self.sprites):
            xy, w = s[..., 4:6] * s[..., 3:4], s[..., 3]
            low = cv2.GaussianBlur(xy, (0, 0), 22) / np.maximum(cv2.GaussianBlur(w, (0, 0), 22), 1e-3)[..., None]
            self.sprites[k] = np.dstack([s[..., :4], np.clip((s[..., 4:6] - low) * 0.8, -0.6, 0.6), s[..., 6]]).astype(np.float32)

    def spot(self, z=0.0):
        """A random place on the tile."""
        return np.array([self.rng.uniform(-0.5, 0.5) * self.tile, self.rng.uniform(0, 1) * self.tile, z])

    def way(self):
        a = self.rng.uniform(0, 2 * np.pi)
        return np.array([np.cos(a), np.sin(a), 0.0])

    def wrap(self, first):
        t, m = self.tile, self.tile * self.margin
        for i in range(first, len(self.parts)):
            part = self.parts[i]
            x, y = part[0][..., 0], part[0][..., 1]
            lo, hi, bottom, top = x.min(), x.max(), y.min(), y.max()
            for dx in (-t, 0, t):
                for dy in (-t, 0, t):
                    if (dx or dy) and hi + dx > -t / 2 - m and lo + dx < t / 2 + m and top + dy > -m and bottom + dy < t + m:
                        self.parts.append((part[0] + np.array([dx, dy, 0.0]), *part[1:]))

    def material(self, occlusion_m, rough):
        """→ the maps of steps/materials.py."""
        self.wrap(1)
        t, pad = self.tile, round(SIZE * self.margin)
        for i, part in enumerate(self.parts):  # the rendered window starts at the margin
            self.parts[i] = (part[0] + np.array([0.0, t * pad / SIZE, 0.0]), *part[1:])
        n = SIZE + 2 * pad
        wide = t * n / SIZE
        data = self.render(wide, wide, n, n, occlusion_m, ss=3)[pad:-pad, pad:-pad]
        h = self.depth[pad:-pad, pad:-pad]
        lo, hi = np.percentile(h, [0.2, 99.8])
        xy = data[..., 4:6]
        return {'tile': t, 'assets': list(self.assets), 'colour': data[..., :3].copy(),
                'normal': np.dstack([xy, np.sqrt(np.clip(1 - (xy**2).sum(axis=2), 0.04, 1))]), 'rough': np.full((SIZE, SIZE), rough, np.float32),
                'height': (h - lo) / (hi - lo), 'relief': float(hi - lo), 'ao': data[..., 7].copy(), 'fit': [1.0, 1.0]}


def beech_floor(seed=601, tile=1.5):
    """Forest floor under beeches: last autumn's copper leaves over older, darker ones, a few oak leaves, thin twigs."""
    s = Floor(seed, tile, (0.035, 0.025, 0.017))
    rng = s.rng
    beech, oak = s.use('beech_dry', (0.205, 0.120, 0.062)), s.use('oak_dry', (0.200, 0.132, 0.076))
    s.flat_scans()
    old, fresh = np.array([0.42, 0.40, 0.42]), np.array([1.12, 1.0, 0.86])
    layers = 7
    count = int(tile * tile * 560)
    for k in range(layers):
        age = k / (layers - 1)
        for _ in range(count):
            leaf = beech if rng.random() > 0.045 else oak
            length = rng.uniform(0.050, 0.082) if leaf is beech else rng.uniform(0.07, 0.10)
            tone = old + (fresh - old) * np.clip(age * 1.05 + rng.normal(0, 0.16), 0, 1.15)
            tone = tone * np.exp(rng.normal(0, 0.20)) * (1 + rng.normal(0, 0.05, 3))
            # most lie flat and only one in six is rolled up: strongly bent ones look like husks
            bent = 1.0 if rng.random() < 0.16 else 0.28
            s.leaf(leaf[rng.integers(len(leaf))], s.spot(0.0015 + 0.0034 * k + rng.uniform(0, 0.004)), s.way() + [0, 0, rng.normal(0.02, 0.09)], Z * rng.choice([1, 1, -1]) + rng.normal(0, 0.11, 3), length,
                   width=1.22, curl=rng.normal(0.0, 0.75) * bent, fold=rng.normal(0, 0.40) * bent, wave=0.10 + 0.15 * bent, colour=tone, twist=rng.normal(0, 0.5) * bent)
        for _ in range(int(tile * tile * 7)):
            d = s.way()
            s.tube(s.curve(s.spot(0.004 + 0.0034 * k), d + [0, 0, 0.05], rng.uniform(0.05, 0.26), 8, 0, 0.10, 0.1, free=True), rng.uniform(0.0011, 0.0022), 0.0008, BROWN * rng.uniform(0.8, 2.0))
    return s.material(0.022, 0.82)


def meadow_floor(seed=611, tile=1.6):
    """Permanent grassland from above: arching blades in all directions over old straw, clover and dandelion between."""
    s = Floor(seed, tile, (0.034, 0.034, 0.015))
    rng = s.rng
    green = np.array([[0.062, 0.100, 0.024], [0.078, 0.118, 0.032], [0.050, 0.086, 0.024], [0.090, 0.120, 0.040]])
    straw = np.array([[0.26, 0.205, 0.110], [0.19, 0.150, 0.080]])
    clover = s.use('spatula', (0.050, 0.095, 0.028))
    rosette = s.use('dandelion', (0.058, 0.105, 0.026))
    count = int(tile * tile * 11000)
    for k in range(count):
        f = k / count  # from the matted bottom of the sward to the top
        dead = rng.random() < (0.60 if f < 0.4 else 0.07)
        c = (straw if dead else green)[rng.integers(2 if dead else 4)] * np.exp(rng.normal(0, 0.16)) * (0.50 + 0.50 * f)
        length = rng.uniform(0.05, 0.15)
        d = s.way()
        n = 8
        turn = np.cumsum(np.full(n, rng.normal(0, 0.16)) + rng.normal(0, 0.05, n))[:, None]  # sideways bow
        way = d * np.cos(turn) + np.cross(Z, d) * np.sin(turn)
        a = np.linspace(rng.uniform(0.1, 0.9) * (0.3 + 0.7 * f), -0.45, n)[:, None]  # rises, then bends over
        p = s.spot(0.002) + np.cumsum(np.cos(a) * way + np.sin(a) * Z, axis=0) * length / n
        p[:, 2] = np.maximum(p[:, 2], 0.001 + 0.014 * f)
        s.blade(p, rng.uniform(0.0034, 0.0066), c, c * [1.28, 1.18, 1.1], normal=Z + rng.normal(0, 0.30, 3), fold=0.35, taper=0.7, twist=rng.normal(0, 0.8))
    for _ in range(int(tile * tile * 34)):
        o, h = s.spot(), rng.uniform(0.012, 0.04)
        a0 = rng.uniform(0, 2 * np.pi)
        for q in range(3):
            a = a0 + q * 2.094
            s.leaf(clover[rng.integers(len(clover))], o + [0, 0, h], [np.cos(a), np.sin(a), 0.1], Z + rng.normal(0, 0.15, 3), rng.uniform(0.013, 0.019), width=1.3, fold=0.2, colour=(1, 1, 1))
    for _ in range(int(tile * tile * 2.2)):
        o, a0, m = s.spot(0.008), rng.uniform(0, 6.28), rng.integers(6, 10)
        for q in range(m):
            a = a0 + q * 2 * np.pi / m + rng.normal(0, 0.15)
            s.leaf(rosette[0], o, [np.cos(a), np.sin(a), 0.35], Z, rng.uniform(0.07, 0.12), curl=0.7, fold=0.2, colour=np.full(3, rng.uniform(0.8, 1.15)))
    return s.material(0.030, 0.85)


def _spread(s, spacing, tries=30):
    """Places for tussocks: random, but none closer than about `spacing` to another, also across the borders of the tile."""
    t, places = s.tile, []
    for _ in range(int((t / spacing) ** 2 * tries)):
        o = s.spot()
        if all((((abs(o[:2] - q[:2]) + t / 2) % t - t / 2) ** 2).sum() > (spacing * s.rng.uniform(0.75, 1.25)) ** 2 for q in places):
            places.append(o)
    return places


def _tussock(s, centre, radius, height, count, colours, tips, *, blade=0.005, dead=0.3, dead_colours=((0.30, 0.235, 0.13),), comb=(0, 0)):
    """One tussock from above: blades rise from its middle, bend outwards over each other and hang at the rim."""
    rng = s.rng
    comb = np.array([*comb, 0.0])
    tone = np.exp(rng.normal(0, 0.16)) * (1 + rng.normal(0, 0.05, 3))
    for k in range(count):
        f = k / count  # from the skirt to the top
        d = unit(s.way() + comb)
        old = rng.random() < dead * (1.7 - 1.2 * f)
        c = np.array((dead_colours if old else colours)[rng.integers(len(dead_colours if old else colours))]) * tone * np.exp(rng.normal(0, 0.15)) * (0.55 + 0.45 * f)
        tip = c * 1.12 if old else np.array(tips[rng.integers(len(tips))]) * tone * rng.uniform(0.85, 1.15)
        n = 8
        length = np.hypot(radius, height) * rng.uniform(0.75, 1.2)
        a = np.linspace(rng.uniform(0.7, 1.45) * (0.45 + 0.55 * f), rng.uniform(-1.0, -0.2), n)[:, None]
        turn = np.cumsum(rng.normal(0, 0.10) + rng.normal(0, 0.05, n))[:, None]
        way = d * np.cos(turn) + np.cross(Z, d) * np.sin(turn)
        start = centre + unit(rng.normal(0, 1, 3)) * [1, 1, 0] * radius * 0.30 * rng.random() ** 0.5
        p = start + np.cumsum(np.cos(a) * way + np.sin(a) * Z, axis=0) * length / n
        p[:, 2] = np.maximum(p[:, 2], 0.004 + 0.02 * f)
        s.blade(p, blade * rng.uniform(0.75, 1.3), c, tip, normal=Z + rng.normal(0, 0.35, 3), fold=0.45, taper=0.8, twist=rng.normal(0, 0.9))


def _thatch(s, per_m2, colours, length=(0.10, 0.26), blade=0.005):
    """Fallen blades between the tussocks."""
    rng = s.rng
    for _ in range(int(s.tile ** 2 * per_m2)):
        d, n = s.way(), 6
        turn = np.cumsum(rng.normal(0, 0.12) + rng.normal(0, 0.06, n))[:, None]
        way = d * np.cos(turn) + np.cross(Z, d) * np.sin(turn)
        p = s.spot(0.002) + np.cumsum(way + Z * rng.uniform(-0.05, 0.12), axis=0) * rng.uniform(*length) / n
        c = np.array(colours[rng.integers(len(colours))]) * np.exp(rng.normal(0, 0.22))
        s.blade(p, blade * rng.uniform(0.7, 1.2), c, c * 1.15, normal=Z + rng.normal(0, 0.3, 3), fold=0.3, taper=0.7)


def tussock_floor(seed=621, tile=4.0):
    """Unmown grassland from the air: tussocks as wide as a chair, green in the middle, straw at the rim, combed by the west wind."""
    s = Floor(seed, tile, (0.040, 0.033, 0.018))
    rng = s.rng
    green = ((0.075, 0.105, 0.032), (0.095, 0.120, 0.042), (0.062, 0.090, 0.030), (0.125, 0.130, 0.055))
    straw = ((0.27, 0.215, 0.118), (0.21, 0.165, 0.090), (0.33, 0.27, 0.155))
    _thatch(s, 1500, ((0.16, 0.128, 0.07), (0.11, 0.092, 0.048), (0.07, 0.08, 0.03)))
    for o in sorted(_spread(s, 0.27), key=lambda q: q[2]):
        r = rng.uniform(0.13, 0.30)
        _tussock(s, o, r, r * rng.uniform(0.7, 1.3), int(1500 * r), green, ((0.15, 0.155, 0.062), (0.24, 0.20, 0.10), (0.11, 0.13, 0.045)), dead=rng.choice([0.12, 0.35, 0.7]), dead_colours=straw, comb=(0.55, 0.15))
    return s.material(0.10, 0.9)


def marram_floor(seed=631, tile=5.0):
    """Marram from the air: stars of stiff blades with their straw, the sand between them; its height is zero in the open sand."""
    s = Floor(seed, tile, (0.40, 0.345, 0.255))
    rng = s.rng
    green = ((0.150, 0.170, 0.095), (0.170, 0.185, 0.105), (0.120, 0.145, 0.075), (0.21, 0.205, 0.115))
    straw = ((0.37, 0.305, 0.185), (0.30, 0.24, 0.14), (0.43, 0.36, 0.23))
    _thatch(s, 170, straw, (0.12, 0.35), 0.0045)
    for o in _spread(s, 0.40):
        r = rng.uniform(0.18, 0.42)
        _tussock(s, o, r, r * rng.uniform(0.9, 1.5), int(900 * r), green, ((0.27, 0.245, 0.14), (0.19, 0.20, 0.11)), blade=0.0062, dead=rng.choice([0.2, 0.4, 0.6]), dead_colours=straw, comb=(0.7, 0.2))
    return s.material(0.14, 0.9)


def heather_floor(seed=641, tile=4.0):
    """Heath from the air: cushions of heather and crowberry, twig by twig, over dark litter and pale lichen."""
    s = Floor(seed, tile, (0.050, 0.038, 0.027))
    rng = s.rng
    _thatch(s, 260, ((0.20, 0.165, 0.10), (0.13, 0.10, 0.065)), (0.06, 0.20), 0.004)
    tones = (((0.075, 0.066, 0.040), (0.125, 0.098, 0.070)), ((0.062, 0.070, 0.034), (0.105, 0.105, 0.052)), ((0.045, 0.062, 0.028), (0.085, 0.110, 0.045)))
    for o in _spread(s, 0.34):
        r = rng.uniform(0.17, 0.36)
        inner, outer = tones[rng.choice(3, p=(0.5, 0.32, 0.18))]
        tone = np.exp(rng.normal(0, 0.18)) * (1 + rng.normal(0, 0.06, 3))
        k = int(5200 * r * r) + 40
        a, q = rng.uniform(0, 2 * np.pi, k), rng.random(k) ** 0.5
        lobes = 1 + 0.18 * np.sin(a * rng.integers(3, 6) + rng.uniform(0, 6)) + rng.normal(0, 0.05, k)
        dome = np.sqrt(np.clip(1 - q * q, 0, 1))
        base = np.stack([np.cos(a) * q * r * lobes, np.sin(a) * q * r * lobes, 0.02 + dome * r * rng.uniform(0.7, 1.0)], 1) + o
        out = np.stack([np.cos(a) * q, np.sin(a) * q, dome + 0.35], 1)
        shade = (0.32 + 0.80 * dome ** 1.3)[:, None] * np.exp(rng.normal(0, 0.18, (k, 1))) * tone
        # a shoot is a short brush of tiny leaves
        for _ in range(5):
            s.needles(base, out + rng.normal(0, 0.42, (k, 3)), rng.uniform(0.022, 0.045, k), 0.0075, np.array(inner) * shade, np.array(outer) * shade, 0.3, 0.2)
    return s.material(0.08, 0.92)


# ---------------------------------------------------------------------------------------------------- layers

A = np.array
#: species → scans, summer albedo and shape; four variants (seeds) fill a layer
TREES = {
    'beech': dict(leaves=['beech'], albedo=A([0.050, 0.100, 0.026]), leaf=(0.062, 0.084), spacing=0.028, shoots=13, shoot=0.47, angle=50, twigs=0.06, bark=A([0.115, 0.098, 0.080]), droop=0.30, sub=1, tilt=0.38),
    'oak': dict(leaves=['oak'], albedo=A([0.056, 0.098, 0.026]), leaf=(0.080, 0.115), spacing=0.030, shoots=11, shoot=0.45, angle=54, cluster=True, petiole=0.004, bark=A([0.115, 0.095, 0.072]), droop=0.05, sub=1,
                tilt=0.55, curl=0.4, wave=0.12),
    'birch': dict(leaves=['hornbeam'], albedo=A([0.074, 0.122, 0.032]), leaf=(0.036, 0.050), width=1.28, spacing=0.021, shoots=19, shoot=0.52, angle=40, twigs=0.05, petiole=0.013, bark=A([0.080, 0.048, 0.036]), droop=1.5,
                  sub=1, stem=0.0026, main_droop=0.4, tilt=0.6),
    'maple': dict(leaves=['maple'], albedo=A([0.054, 0.104, 0.024]), leaf=(0.115, 0.160), spacing=0.068, shoots=6, shoot=0.42, angle=48, opposite=True, petiole=0.030, bark=A([0.105, 0.085, 0.060]), droop=0.1,
                  tilt=0.42, curl=0.5, sub=0, leaf_angle=60),
    'lime': dict(leaves=['lilac', 'heart'], albedo=A([0.064, 0.116, 0.028]), leaf=(0.075, 0.105), width=1.12, spacing=0.034, shoots=12, shoot=0.46, angle=52, petiole=0.022, bark=A([0.10, 0.072, 0.052]), droop=0.5,
                 sub=1, tilt=0.42),
    'alder': dict(leaves=['hazel'], albedo=A([0.046, 0.088, 0.024]), leaf=(0.060, 0.085), spacing=0.030, shoots=13, shoot=0.45, angle=50, twigs=0.06, petiole=0.012, bark=A([0.085, 0.072, 0.058]), droop=0.2, sub=1, tilt=0.45),
    'ash': dict(leaves=['ashleaf'], albedo=A([0.052, 0.094, 0.027]), leaf=(0.21, 0.27), compound=(5, 0.074), width=0.85, spacing=0.075, shoots=5, shoot=0.36, angle=46, opposite=True, bark=A([0.125, 0.115, 0.088]),
                droop=0.0, tilt=0.35, stem=0.0048, leaf_angle=55, petiole=0.0),
    'willow': dict(leaves=['willow'], albedo=A([0.092, 0.126, 0.058]), leaf=(0.065, 0.095), width=0.85, spacing=0.015, shoots=20, shoot=0.56, angle=36, twigs=0.07, petiole=0.005, bark=A([0.135, 0.110, 0.045]), droop=1.0,
                   stem=0.0026, main_droop=0.3, sub=1, tilt=0.6, leaf_angle=38),
    'hawthorn': dict(leaves=['oak'], albedo=A([0.046, 0.082, 0.023]), size=0.6, leaf=(0.030, 0.046), width=1.15, spacing=0.015, shoots=18, shoot=0.33, angle=56, twigs=0.05, petiole=0.006, bark=A([0.090, 0.078, 0.062]),
                     droop=0.0, sub=1, tilt=0.65, stem=0.0030),
    'hornbeam': dict(leaves=['hornbeam'], albedo=A([0.056, 0.100, 0.026]), size=0.6, leaf=(0.046, 0.070), spacing=0.020, shoots=15, shoot=0.34, angle=52, twigs=0.055, petiole=0.006, bark=A([0.095, 0.080, 0.062]), droop=0.15,
                     sub=1, tilt=0.55),
    'laurel': dict(leaves=['laurel'], albedo=A([0.032, 0.068, 0.018]), size=0.6, leaf=(0.075, 0.110), spacing=0.019, shoots=12, shoot=0.33, angle=48, petiole=0.008, bark=A([0.070, 0.085, 0.035]), droop=0.0,
                   sub=0, tilt=0.6, curl=0.25),
}
#: winter twigs: finer branching than under the leaves, nothing thinner than a texel and a half
WINTER = dict(sub=2, finest=0.0013, cluster=False)
BARE = {
    'beech': (dict(TREES['beech'], **WINTER) | dict(shoots=18, shoot=0.50, twigs=0.040, stem=0.0040), 401),
    'oak': (dict(TREES['oak'], **WINTER) | dict(shoots=15, shoot=0.46, twigs=0.042, stem=0.0050, angle=58, droop=-0.2), 402),
    'birch': (dict(TREES['birch'], **WINTER) | dict(shoots=24, shoot=0.58, twigs=0.045, stem=0.0034, finest=0.0012), 403),
    'maple': (dict(TREES['maple'], **WINTER) | dict(shoots=8, shoot=0.44, twigs=0.075, spacing=0.05, stem=0.0050, droop=-0.5), 404),
}


def tree_cells(name):
    """Four 512 px cells per layer."""
    grid = [(x, y, 512, 512) for y in (0, 512) for x in (0, 512)]
    cells = []
    if name == 'bare':
        for (kind, (style, seed)), rect in zip(BARE.items(), grid):
            cells.append((f'bare_{kind}', rect, 0.8, lambda st=style, sd=seed: broadleaf(sd, bare=True, **st), 0.03))
        return cells
    if name == 'beech_dry':
        style = dict(TREES['beech'], leaves=['beech_dry'], albedo=A([0.225, 0.142, 0.082]), curl=0.9, wave=0.4, tilt=0.8, keep=0.85)
        return [(f'beech_dry_{i}', r, 0.8, lambda k=i: broadleaf(120 + k, **style), 0.05) for i, r in enumerate(grid)]
    for i, rect in enumerate(grid):
        if name == 'spruce':
            make, size = (lambda k=i: conifer_spray(200 + k, shoots=16 + k % 2 * 2, shoot=0.35, droop=0.2 + 0.12 * k)), 0.6
        elif name == 'pine':
            make, size = (lambda k=i: pine_spray(220 + k, tips=12 + k)), 0.55
        elif name == 'larch':
            make, size = (lambda k=i: larch_spray(240 + k, bare=k == 3)), 0.6
        else:
            style = TREES[name]
            size = style.get('size', 0.8)
            make = lambda k=i, st=style: broadleaf(100 + 10 * list(TREES).index(name) + k, **st)  # noqa: E731
        cells.append((f'{name}_{i}' if not (name == 'larch' and i == 3) else 'larch_bare', rect, size, make, 0.05))
    return cells


def plant_cells(name):
    q = [(0, 0, 512, 512), (512, 0, 512, 512), (0, 512, 512, 512), (512, 512, 512, 512)]
    if name == 'grass':
        lawn = ((0.050, 0.092, 0.020), (0.060, 0.106, 0.026), (0.042, 0.078, 0.019))
        return [('lawn_0', (0, 0, 512, 256), 0.32, lambda: tuft(301, width=0.32, height=0.115, count=230, blade=0.0036, colours=lawn, base=0.85, spread=0.2, lean=0.4, dead=0.06, droop=0.9), 0.02),
                ('lawn_1', (0, 256, 512, 256), 0.32, lambda: tuft(302, width=0.32, height=0.14, count=190, blade=0.0040, colours=lawn, base=0.85, spread=0.2, lean=0.5, dead=0.08, droop=1.1), 0.02),
                ('meadow', q[1], 0.7, lambda: meadow(303, height=0.62), 0.04),
                ('meadow_seeds', q[2], 0.9, lambda: meadow(304, True, 0.9, 0.86), 0.04),
                ('withered', q[3], 0.8, lambda: meadow(305, False, 0.8, 0.62, True), 0.04)]
    if name == 'marram':
        return [('marram_0', q[0], 1.0, lambda: marram(311), 0.05), ('marram_1', q[1], 1.0, lambda: marram(312, dry=0.25), 0.05), ('marram_flower', q[2], 1.0, lambda: marram(313, True), 0.05),
                ('marram_winter', q[3], 1.0, lambda: marram(314, dry=0.75), 0.05)]
    if name == 'reed':
        return [(n, (256 * i, 0, 256, 1024), 0.6, lambda k=i, d=dry: reed(321 + k, d), 0.06) for i, (n, dry) in enumerate((('reed_0', False), ('reed_1', False), ('reed_winter_0', True), ('reed_winter_1', True)))]
    if name == 'heath':
        return [('heather_flower', q[0], 0.5, lambda: heather(331), 0.03), ('heather', q[1], 0.5, lambda: heather(332, False), 0.03), ('crowberry', q[2], 0.5, lambda: heather(333, berry=True), 0.03),
                ('cotton_grass', q[3], 0.5, lambda: cotton_grass(334), 0.03)]
    if name == 'fern':
        return [('bracken', q[0], 1.0, lambda: bracken(341), 0.05), ('bracken_dead', q[1], 1.0, lambda: bracken(342, True), 0.05), ('male_fern', q[2], 1.0, lambda: male_fern(343), 0.05), ('bramble', q[3], 1.0, lambda: bramble(344), 0.05)]
    if name == 'flowers':
        return [(k, (256 * (i % 4), 256 * (i // 4), 256, 256), FLOWER_SIZE.get(k, 0.30), lambda k=k, i=i: flower(k, 360 + i), 0.02) for i, k in enumerate(FLOWERS)]
    if name == 'crops':
        return [('maize_0', (0, 0, 256, 1024), 0.65, lambda: maize(381, 0.65, 2.55), 0.08), ('maize_1', (256, 0, 256, 1024), 0.65, lambda: maize(382, 0.65, 2.45), 0.08),
                ('wheat_green', (512, 0, 256, 512), 0.5, lambda: cereal(383, 'green'), 0.04), ('wheat_ripe', (768, 0, 256, 512), 0.5, lambda: cereal(384, 'ripe'), 0.04),
                ('barley_green', (512, 512, 256, 512), 0.5, lambda: cereal(385, 'green', barley=True), 0.04), ('rapeseed', (768, 512, 256, 512), 0.65, lambda: rapeseed(386, 0.65, 1.25), 0.05)]
    if name == 'field':
        return [('wheat_young_0', (0, 0, 512, 256), 0.4, lambda: cereal(391, 'young', 0.4, 0.165), 0.03), ('wheat_young_1', (0, 256, 512, 256), 0.4, lambda: cereal(392, 'young', 0.4, 0.14), 0.03),
                ('beet_0', q[1], 0.55, lambda: beet(393), 0.05), ('beet_1', q[2], 0.55, lambda: beet(394), 0.05), ('stubble', q[3], 0.5, lambda: stubble(395), 0.03)]
    raise KeyError(name)


def stubble(seed, width=0.5, height=0.16):
    """What remains of cereals after the harvest: cut straws, bits of chaff."""
    s = Scene(seed)
    rng = s.rng
    straw = np.array([0.44, 0.34, 0.18])
    for _ in range(95):
        x = rng.uniform(-0.45, 0.45) * width
        c = s.curve([x, -0.01, rng.normal(0, 0.05)], [rng.normal(0, 0.16), 1, rng.normal(0, 0.2)], height * rng.uniform(0.5, 0.98), 5, 0.0, 0.01)
        s.tube(c, 0.0021, 0.0019, straw * rng.uniform(0.65, 1.2), 0.1)
    tuft(seed, width=width, height=0.09, count=45, blade=0.004, colours=((0.36, 0.28, 0.15), (0.055, 0.10, 0.025)), base=0.9, lean=0.9, droop=1.5, scene=s)
    return s


LITTER = (('beech_dry', 5), ('oak_dry', 5), ('maple_autumn', 3), ('yellow', 1), ('golden', 2))


def litter_layer():
    """Single fallen leaves, 4 × 4 cells: beech, oak, maple, birch-like yellow ones; slightly curled."""
    cells, out, assets = [], np.zeros((SIZE, SIZE, 8), np.float32), []
    i = 0
    size = {'beech_dry': 0.075, 'oak_dry': 0.10, 'maple_autumn': 0.13, 'yellow': 0.055, 'golden': 0.065}
    tone = {'beech_dry': (0.205, 0.128, 0.073), 'oak_dry': (0.225, 0.150, 0.088), 'maple_autumn': None, 'yellow': (0.50, 0.33, 0.030), 'golden': (0.36, 0.20, 0.045)}
    for name, count in LITTER:
        for k in range(count):
            s = Scene(500 + i)
            tex = s.use(name, tone[name])
            t = tex[k % len(tex)]
            m = size[name]
            long = m * 0.92 * min(1, 1 / t[1])
            s.leaf(t, [0, m * 0.04, 0], [0, 1, 0], Z, long, curl=s.rng.normal(0.0, 0.25), fold=s.rng.uniform(-0.1, 0.35), wave=0.35)
            for p in s.parts:  # flat cards lie on the ground: centre them
                p[0][..., 1] += (m - long) / 2 - m * 0.04
            x, y = 256 * (i % 4), 256 * (i // 4)
            out[y:y + 256, x:x + 256] = s.render(m, m, 256, 256, 0.01)
            cells.append(cell_entry(f'{name}_{k}', (x, y, 256, 256), m, m, out[y:y + 256, x:x + 256], pivot=(0.5, 0.5)))
            assets += [a for a in s.assets if a not in assets]
            i += 1
    return out, cells, assets


LAYERS = {
    'leaves': [*TREES, 'spruce', 'pine', 'larch', 'beech_dry', 'bare'],
    'plants': ['grass', 'marram', 'reed', 'heath', 'fern', 'flowers', 'crops', 'field'],
    'litter': ['fallen'],
}
#: tree inventory (species.json) → layer of `leaves`, material of `bark`
SPECIES = {
    'beech': ('beech', 'beech'), 'oak': ('oak', 'oak'), 'spruce': ('spruce', 'spruce'), 'scots_pine': ('pine', 'pine'), 'larch': ('larch', 'pine'), 'birch': ('birch', 'birch'), 'ash': ('ash', 'oak'),
    'maple': ('maple', 'spruce'), 'alder': ('alder', 'spruce'), 'lime': ('lime', 'oak'), 'poplar': ('lime', 'oak'), 'willow': ('willow', 'oak'), 'hawthorn': ('hawthorn', 'spruce'), 'mountain_pine': ('pine', 'spruce'),
    'sitka_spruce': ('spruce', 'spruce'), 'lodgepole_pine': ('pine', 'pine'), 'fruit_tree': ('alder', 'spruce'), 'broadleaf': ('lime', 'oak'), 'douglas_fir': ('spruce', 'oak'), 'dead_snag': ('bare', 'spruce'),
    'hedge': ('hornbeam', 'beech'), 'dune_shrub': ('willow', 'spruce'), 'evergreen_shrub': ('laurel', 'beech'),
}
BARE_CELL = {'oak': 'bare_oak', 'birch': 'bare_birch', 'willow': 'bare_birch', 'maple': 'bare_maple', 'ash': 'bare_maple', 'lime': 'bare_maple', 'alder': 'bare_oak', 'hawthorn': 'bare_oak', 'larch': 'larch_bare'}
#: mean linear albedo through the year: spring flush, autumn peak, dead leaf before it falls (ambientCG autumn scans, eye)
SEASONS = {
    'beech': ((0.105, 0.190, 0.038), (0.360, 0.185, 0.045), (0.205, 0.112, 0.058)), 'oak': ((0.120, 0.150, 0.045), (0.270, 0.165, 0.055), (0.190, 0.120, 0.068)),
    'birch': ((0.110, 0.180, 0.040), (0.500, 0.340, 0.040), (0.260, 0.165, 0.070)), 'maple': ((0.120, 0.160, 0.045), (0.560, 0.330, 0.035), (0.250, 0.150, 0.070)),
    'lime': ((0.105, 0.180, 0.040), (0.480, 0.340, 0.050), (0.230, 0.155, 0.075)), 'alder': ((0.070, 0.120, 0.030), (0.090, 0.095, 0.030), (0.085, 0.070, 0.040)),
    'ash': ((0.080, 0.130, 0.036), (0.230, 0.230, 0.050), (0.150, 0.125, 0.060)), 'willow': ((0.120, 0.170, 0.065), (0.360, 0.300, 0.075), (0.220, 0.165, 0.085)),
    'hawthorn': ((0.085, 0.150, 0.034), (0.250, 0.120, 0.040), (0.170, 0.090, 0.050)), 'hornbeam': ((0.095, 0.170, 0.038), (0.420, 0.300, 0.050), (0.215, 0.140, 0.075)),
    'larch': ((0.100, 0.165, 0.050), (0.440, 0.270, 0.050), (0.280, 0.165, 0.060)),
}


def cell_entry(name, rect, w, h, data, pivot=(0.5, 0.0)):
    cover = data[..., 3]
    m = cover > 0.5
    c = data[..., :3][m].mean(axis=0) if m.any() else np.zeros(3)
    return {'id': name, 'rect': [round(v / SIZE, 6) for v in rect], 'size': [round(w, 3), round(h, 3)], 'pivot': list(pivot), 'coverage': round(float(m.mean()), 3),
            'albedo': [round(float(v), 4) for v in c]}


def build(kind, name):
    if kind == 'litter':
        return litter_layer()
    out, cells, assets = np.zeros((SIZE, SIZE, 8), np.float32), [], []
    for cid, (x, y, w, h), width, make, radius in (tree_cells if kind == 'leaves' else plant_cells)(name):
        s = make()
        data = s.render(width, width * h / w, w, h, radius)
        # nothing may touch the border of a cell, the neighbour would bleed in
        edge = np.ones((h, w), np.float32)
        edge[:3], edge[:, :3], edge[:, -3:] = 0, 0, 0
        data[..., 3] *= edge
        out[y:y + h, x:x + w] = data
        cells.append(cell_entry(cid, (x, y, w, h), width, width * h / w, data))
        assets += [a for a in s.assets if a not in assets]
    return out, cells, assets


BUDGET = (150, 130)


def bake_one(job):
    kind, name = job
    data, cells, assets = build(kind, name)
    # bleed every cell on its own, so that colours do not cross into a neighbour
    for c in cells:
        x, y, w, h = (round(v * SIZE) for v in c['rect'])
        part = data[y:y + h, x:x + w]
        data[y:y + h, x:x + w] = bleed(part, np.where(part[..., 3] > 0.02, part[..., 3], 0))
    cover = np.clip(data[..., 3], 0, 1)
    a = np.dstack([to_srgb(data[..., :3]), cover])
    n = np.dstack([data[..., 4] * 0.5 + 0.5, data[..., 5] * 0.5 + 0.5, data[..., 6], 0.06 + 0.94 * data[..., 7]])
    a, n = ((np.clip(v, 0, 1) * 255 + 0.5).astype(np.uint8) for v in (a, n))
    pa, pn = OUT / kind / f'{name}_a.webp', OUT / kind / f'{name}_n.webp'
    pa.parent.mkdir(parents=True, exist_ok=True)
    qa, qn = quality_for(a[..., :3], BUDGET[0]), quality_for(n[..., :3], BUDGET[1])
    # coverage keeps its full resolution, 32 steps are enough for alpha test and alpha to coverage
    alpha = (np.round(a[..., 3] / 255 * 31) / 31 * 255).round().astype(np.uint8)
    pa.write_bytes(webp(np.dstack([a[..., :3], alpha]), qa))
    pn.write_bytes(webp(np.dstack([n[..., :3], coarse_alpha(n[..., 3], 20)]), qn))
    m = data[..., 3] > 0.5
    entry = {'a': f'{kind}/{pa.name}', 'n': f'{kind}/{pn.name}', 'albedo': [round(float(v), 4) for v in data[..., :3][m].mean(axis=0)], 'roughness': 0.55 if kind == 'leaves' else 0.65,
             'cells': cells, 'source': [source_entry(x) for x in assets] or [PROCEDURAL]}
    if name in SEASONS:
        entry['seasons'] = dict(zip(('spring', 'autumn', 'dead'), (list(v) for v in SEASONS[name])))
    print(f'{kind}/{name}: q {qa}/{qn}, {pa.stat().st_size // 1024} + {pn.stat().st_size // 1024} KB, cover ' + ' '.join(f'{c["coverage"]:.2f}' for c in cells), flush=True)
    return kind, name, entry


PACKING = {
    'a': 'RGB = albedo (sRGB, bled under transparent texels), A = coverage (alpha test at 0.5; keep the coverage in the mips)',
    'n': 'RG = card normal x, y (+x right, +y up, z to the viewer = sqrt(1 − x² − y²); flip for the back side), B = transmission (light from behind), A = ambient occlusion (0.06 … 1); roughness is per layer',
    'cells': 'rect = x, y, width, height as fractions from the TOP LEFT of the image; size = metres; pivot = attachment point from the left and from the bottom of the cell (0 … 1)',
}


def bake(names):
    jobs = [(k, n) for k, v in LAYERS.items() for n in v if not names or k in names or n in names]
    path = OUT / 'materials.json'
    old = json.loads(path.read_text())['sets'] if path.exists() else {}
    sets = {k: {n: e for n, e in old.get(k, {}).get('materials', {}).items() if n in LAYERS[k]} for k in LAYERS}
    with ProcessPoolExecutor(6) as ex:
        for kind, name, entry in ex.map(bake_one, jobs):
            sets[kind][name] = entry
    out = {}
    for k, v in sets.items():
        if not v:
            continue
        order = [n for n in LAYERS[k] if n in v]
        out[k] = {'size': SIZE, 'packing': PACKING, 'layers': order, 'materials': {n: v[n] for n in order}}
    if 'leaves' in out:
        out['leaves']['species'] = {n: {'leaves': a, 'bark': b, 'bare': BARE_CELL.get(a, 'bare_beech')} for n, (a, b) in SPECIES.items()}
    write_manifest(out)


def preview(path, name, background=(0.32, 0.36, 0.42)):
    doc = json.loads((OUT / 'materials.json').read_text())
    kind, name = name.split('/')
    e = doc['sets'][kind]['materials'][name]
    a, n = load_rgba(OUT / e['a']), load_rgba(OUT / e['n'])
    m = n.copy()
    m[..., 2] = 140
    im = to_linear(lit(a, m, (-0.5, 0.6, 0.6)) / 255)
    cover = a[..., 3:4].astype(np.float32) / 255
    out = im * cover + np.array(background, np.float32) * (1 - cover)
    Image.fromarray((to_srgb(out) * 255).astype(np.uint8)).save(path)


if __name__ == '__main__':
    args = sys.argv[1:]
    if args and args[0] == 'preview':
        preview(args[1], args[2])
    else:
        bake([a for a in args if a != 'bake'])
