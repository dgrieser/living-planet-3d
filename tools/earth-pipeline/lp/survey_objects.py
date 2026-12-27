"""Fit the surveyed Fanø meshes and tree inventory to the 2025 stereo imagery."""
import json
from itertools import product

import cv2
import numpy as np
import shapely

from lp.bundle import read_bundle, write_bundle
from lp.skraafoto import FRAME, FANO, OUT, atomic, heights, outline, views, webp

BLOCK = 256
SIZE = 1024
PAD = 5
DIRECTIONS = ['nadir', 'north', 'east', 'south', 'west']


def utm(x, z):
    lon, lat = FRAME.to_lonlat(x, z)
    return np.array([*FRAME.lonlat_to_utm(lon, lat), -FRAME.from_lonlat(lon, lat)[1]])


class View:
    """A cropped photograph and its projection from block-local (east, up, south) metres."""
    def __init__(self, cam, origin, basis, corners):
        self.camera = cam
        self.eye = np.linalg.solve(basis, cam.centre - origin)
        self.image, lo = cam.read(cam.project(origin + corners @ basis.T))
        m = cam.matrix @ basis
        m[:2] -= (lo+.5)[:, None] * m[2:]
        self.matrix = np.column_stack((m, -m @ self.eye)).astype('f')
        self.gray = cv2.cvtColor(self.image, cv2.COLOR_BGR2GRAY)

    def sample(self, points, color=False):
        xy = cv2.perspectiveTransform(points.astype('f', copy=False), self.matrix)
        return cv2.remap(self.image if color else self.gray, xy, None, cv2.INTER_LINEAR)


class Block:
    def __init__(self, x, z, directions):
        # Linearise the tangent-plane to UTM transform about the block centre.
        # Include the variation in DVR90 height across the block.
        origin = utm(x, z)
        basis = np.column_stack(((utm(x+1, z)-utm(x-1, z))/2, [0, 0, 1],
                                 (utm(x, z+1)-utm(x, z-1))/2))
        r = BLOCK/2 + 38
        corners = np.array(list(product([-r, r], [-16, 48], [-r, r])))
        self.views = [View(c, origin, basis, corners) for c in views(origin, directions, 2300)]
        self.origin, self.basis = origin, basis

    def surface(self, points):
        e, n, h = np.moveaxis(points @ self.basis.T + self.origin, -1, 0)
        return heights('dsm', e, n) - h


def stereo(photos, patches, offsets, min_score):
    """Plane sweep over small 3D sample patches, with a second oblique as witness.
    Return zero for textureless, ambiguous, or contradictory matches.
    """
    if len(photos) < 3 or photos[0].camera.direction != 'nadir':
        return np.zeros(len(patches))
    scores = []
    for dy in offsets:
        q = patches + np.array([0, dy, 0], 'f')
        corr = []
        for i, cam in enumerate(photos):
            tone = cam.sample(q).astype('f')
            valid = tone.min(axis=1) > 0
            tone -= tone.mean(axis=1, keepdims=True)
            tone *= valid[:, None] / np.sqrt((tone*tone).sum(axis=1, keepdims=True) + 25*tone.shape[1])
            if i == 0:
                reference = tone
            else:
                corr.append((reference*tone).sum(axis=1))
        best = np.sort(corr, axis=0)
        # A single excellent correlation can exceed the roof threshold alone.
        scores.append(np.where(best[-2] > .18, .45*best[-1] + .55*best[-2], 0))
    scores = np.array(scores)
    k = scores.argmax(axis=0)
    peak = scores.max(axis=0)
    spread = peak - np.median(scores, axis=0)
    # A repeated pattern can give two equally good but disjoint heights.
    other = np.where(np.abs(np.arange(len(offsets))[:, None]-k) > 1, scores, 0).max(axis=0)
    return np.where((peak > min_score) & (spread > .09) & (peak-other > .025), offsets[k], 0)


def trees(block, t, ids, centres):
    """Measure crown widths in eight directions, combining photo edges and LiDAR support."""
    if not block.views or block.views[0].camera.direction != 'nadir':
        return 0
    cam = block.views[0]
    h = t['tHeight'][ids]*.2
    r = t['tRadius'][ids]*.1
    apex = centres.copy()
    apex[:, 1] += h
    axis = np.arange(-3, 4)
    patch = np.array([[i, -.45*np.hypot(i, j), j] for i in axis for j in axis], 'f')
    points = apex[:, None] + patch * np.clip(r*.14, .10, .28)[:, None, None]
    delta = stereo(block.views, points.astype('f'), np.arange(-1., 1.01, .2), .46)
    delta = np.where(h >= 3, delta, 0)
    t['tHeight'][ids] = np.rint((h+delta)*5).clip(1, 255)
    angle = np.arange(8)*np.pi/4
    rays = np.column_stack([np.cos(angle), np.zeros(8), np.sin(angle)])
    spread = np.linspace(.15, 1.45, 10)
    samples = centres[:, None, :] + r[:, None, None]*(rays[:, None]*spread[:, None]).reshape(-1, 3)
    level = block.surface(samples)
    samples[..., 1] += np.clip(level, 0, h[:, None])
    color = cam.sample(samples, True).reshape(-1, 8, 10, 3).astype('f')
    tone = color[:, :, :3].mean(axis=(1, 2))
    valid = (tone.min(axis=1) > 10) & (tone.max(axis=1) < 225)
    # A branch ending against a background of similar colour is supported by
    # the laser returns. Adjacent crowns can only extend a radius by 20%.
    diff = np.abs(color - tone[:, None, None]).mean(axis=3)
    match = (diff < 45) & (level.reshape(-1, 8, 10) > .36*h[:, None, None])
    extent = (match*spread).max(axis=2)
    fitted = np.median(extent, axis=1)
    scale = np.where(valid & (fitted > .3), np.clip(1 + .55*(fitted-1), .78, 1.20), 1)
    t['tRadius'][ids] = np.rint(r*scale*10).clip(1, 255)
    gain = np.clip((tone.mean(axis=1)-83)*.22, -15, 15)
    t['tTint'][ids] = (t['tTint'][ids] + np.where(valid, gain, 0)).round().clip(0, 255)
    return int(np.count_nonzero(np.abs(delta) > .1))


def ring(data, k):
    r = data['sFirstRing'][k]
    v = data['rFirstVert'][r]
    return data['v'].reshape(-1, 3)[v:v+data['rCount'][r]]


def axes(p, wall):
    normal = np.cross(p[:-1]-p[0], p[1:]-p[0]).sum(axis=0)
    if wall:
        normal[1] = 0
    area = np.linalg.norm(normal)/2
    if area < .6:
        return None
    normal /= 2*area
    right = np.array([normal[2], 0, -normal[0]])
    length = np.linalg.norm(right)
    right = right/length if length > .02 else np.array([1., 0, 0])
    return np.array([right, -np.cross(normal, right), normal])


def fit_roofs(block, data, ids, centres):
    """Vote on the vertical registration of a shell. Move shared edges together
    and leave the foot of every wall where it meets the terrain.
    """
    patch, owners = [], []
    grid = np.stack(np.meshgrid(np.linspace(-.5, .5, 9), np.linspace(-.5, .5, 9)), -1).reshape(-1, 2)
    for i, centre in zip(ids, centres):
        k0 = data['bFirstSurf'][i]
        for k in range(k0, k0+data['bSurfCount'][i]):
            if data['sKind'][k] not in (1, 2):
                continue
            p = ring(data, k)*.02
            frame = axes(p, False)
            if frame is None or frame[2, 1] < .45:
                continue
            uv = p @ frame[:2].T
            size = np.ptp(uv, axis=0)
            if size.min() < 1.4:
                continue
            contour = uv.astype('f')
            for pos in [uv.mean(axis=0), *(.58*uv + .42*uv.mean(axis=0))]:
                if cv2.pointPolygonTest(contour, tuple(pos), True) < .55:
                    continue
                points = (pos + grid*np.minimum(size*.53, 2.4)) @ frame[:2]
                patch.append(centre + points + (p[0] @ frame[2])*frame[2])
                owners.append(i)
    if not patch:
        return 0
    delta = stereo(block.views, np.array(patch, 'f'), np.arange(-5, 6)*.1, .40)
    votes = {}
    for i, d in zip(owners, delta):
        votes.setdefault(i, []).append(d)
    moved = 0
    for i, values in votes.items():
        dy = round(np.median(values)*50)
        if not dy or sum(abs(v-dy/50) < .11 for v in values) < 3:
            continue
        start = data['bFirstSurf'][i]
        last = start + data['bSurfCount'][i] - 1
        a = data['sFirstRing'][start]
        b = data['sFirstRing'][last] + data['sRingCount'][last] - 1
        y = data['v'].reshape(-1, 3)[data['rFirstVert'][a]:data['rFirstVert'][b]+data['rCount'][b], 1]
        if data['bEave'][i] < 1.5:
            continue
        y += np.rint(np.clip(y/65, 0, 1)*dy).astype(y.dtype)
        data['bRidge'][i] += dy*.02
        data['bEave'][i] += dy*.02
        if 'cOwner' in data:
            data['cTop'].reshape(-1, 3)[data['cOwner'] == i, 1] += dy*.02
        # Dormer heights (dAt) are relative to the moving slope, unlike cTop.
        moved += 1
    return moved


class Atlas:
    """Pack in spatial order. Keep only the unfinished page in memory."""
    def __init__(self, key):
        self.key = key
        self.pages = []
        self.rows = []
        self.bounds = []
        self.image = np.zeros((SIZE, SIZE, 4), 'u1')

    def finish(self):
        if not self.bounds:
            return
        webp(OUT / 'atlas' / f'{self.key}_{len(self.pages)}.webp', self.image, 92)
        bounds = np.array(self.bounds)
        self.pages.append([*np.floor(bounds.min(axis=0)).astype(int).tolist(),
                           *np.ceil(bounds.max(axis=0)).astype(int).tolist()])
        self.rows.clear()
        self.bounds.clear()
        self.image.fill(0)

    def insert(self, image, pts):
        image = cv2.copyMakeBorder(image, PAD, PAD, PAD, PAD, cv2.BORDER_REPLICATE)
        h, w = image.shape[:2]
        row = min((r for r in self.rows if r[0]+w <= SIZE and h <= r[2] <= 1.45*h),
                  key=lambda r: r[2], default=None)
        if row is None:
            y = sum(r[2] for r in self.rows)
            if y+h > SIZE:
                self.finish()
                y = 0
            row = [0, y, min(SIZE-y, h+2)]
            self.rows.append(row)
        x, y, _ = row
        row[0] += w
        self.image[y:y+h, x:x+w] = image
        self.bounds.extend(pts[:, [0, 2]] + self.offset)
        return np.array([x+PAD, y+PAD]), len(self.pages)+1


def visibility(block, p, cams):
    # Height of the line of sight above the canopy and roofs. Skip the first
    # metre to avoid testing a wall against its own eaves.
    if not hasattr(block, 'dsm'):
        u = np.arange(-224, 224.1, .4)
        x, z = np.meshgrid(u, u)
        block.dsm = block.surface(np.stack([x, np.zeros_like(z), z], axis=-1)).astype('f')
    directions = np.array([c.eye for c in cams]) - p.mean(axis=0)
    directions /= np.maximum(1, np.linalg.norm(directions[:, [0, 2]], axis=1, keepdims=True))
    t = np.array([1.25, 1.9, 2.8, 4, 5.5, 7.5, 10, 13, 17, 22, 28])
    q = p[None, :, None, :] + directions[:, None, None, :]*t[:, None]
    uv = ((q[..., [0, 2]] + 224)*2.5).astype('f')
    obstacles = cv2.remap(block.dsm, uv.reshape(len(cams), -1, 2), None, cv2.INTER_LINEAR)
    gap = (q[..., 1]-obstacles.reshape(q.shape[:-1])).min(axis=2)
    return np.clip(gap*1.6+.7, 0, 1)


def window_grid(gray, alpha, top, step):
    """Fit the spacing and centre line of a repeated row of dark openings.
    Use a band above the sill to avoid shrubs and the shadow under the eave.
    """
    from scipy.signal import find_peaks

    dy = top - (np.arange(len(gray))+.5)*step[1]
    band = (dy > 1.05) & (dy < 1.95)
    if band.sum() < 5 or gray.shape[1] < 48 or alpha[band].mean() < .7:
        return None
    line = cv2.GaussianBlur(gray[band].mean(axis=0).reshape(1, -1), (7, 1), 1.4)[0]
    peaks, props = find_peaks(-line, distance=13, prominence=16, width=(3.5, 18))
    if len(peaks) < 2 or np.any(alpha[band][:, peaks].mean(axis=0) < .7):
        return None
    centres = (peaks+.5)*step[0]
    pitch = (centres[-1]-centres[0])/(len(peaks)-1)
    if not 1.5 <= pitch <= 3.8 or np.max(np.abs(np.diff(centres)-pitch)) > .35:
        return None
    # Reject isolated groups in the middle of a longer wall and irregular shadows.
    width = gray.shape[1]*step[0]
    if len(peaks) == 2 and (abs(centres.mean()-width/2) > .25 or np.ptp(props['widths']) > 2.8):
        return None
    if max(centres[0], width-centres[-1]) > 1.2*pitch or np.ptp(props['widths'])*step[0] > .82:
        return None
    return len(peaks), pitch, centres[0]-.5*pitch


def paint(block, atlas, data, k, centre, owner):
    wall = data['sKind'][k] == 0
    p = ring(data, k)*.02
    frame = axes(p, wall)
    if frame is None:
        return False
    uv = p @ frame[:2].T
    span = np.ptp(uv, axis=0)
    if span.min() < .35:
        return False
    rays = np.array([v.eye for v in block.views]) - (centre + p.mean(axis=0))
    score = rays @ frame[2] / np.linalg.norm(rays, axis=1)
    order = np.flatnonzero(score > (.32 if wall else .45))
    if not order.size:
        return False
    # Test visibility across the surface. Keep one view per face to avoid
    # ghost windows, and fade to the regular material where it is occluded.
    lo = uv.min(axis=0)
    start = centre + lo @ frame[:2] + (p[0] @ frame[2])*frame[2]
    cols, rows = np.clip(np.ceil(span/.6), 3, 32).astype(int)
    a, b = np.meshgrid((np.arange(cols)+.5)/cols, (np.arange(rows)+.5)/rows)
    samples = start + (np.stack([a, b], -1).reshape(-1, 2)*span) @ frame[:2]
    mask = visibility(block, samples, [block.views[i] for i in order])
    fraction = mask.mean(axis=1)
    best = np.argmax(score[order]*(.18+.82*fraction))
    if fraction[best] < .12:
        return False
    cam = block.views[order[best]]
    # Rectangle → face plane → homogeneous camera coordinates
    size = np.clip(np.ceil(span/.10), 4, SIZE-2*PAD).astype(int)
    step = span/size
    plane = np.column_stack((frame[:2].T*step, start + step*.5 @ frame[:2]))
    hom = cam.matrix[:, :3] @ plane
    hom[:, 2] += cam.matrix[:, 3]
    patch = cv2.warpPerspective(cam.image, hom, tuple(size), flags=cv2.INTER_CUBIC | cv2.WARP_INVERSE_MAP)
    alpha = cv2.resize(mask[best].reshape(rows, cols).astype('f'), tuple(size))
    alpha[patch.max(axis=2) == 0] = 0
    if alpha.mean() < .1:
        return False
    # Recover a diffuse albedo without painting the April exposure into the
    # simulator's illumination. Limit gain on shaded or very bright facades.
    color = data['bWallColor'] if wall else data['sColor']
    index = owner if wall else k
    ref = color[index*3:index*3+3]
    avg = np.mean(cv2.mean(patch, mask=(alpha > .45).astype('u1'))[:3])
    target = np.clip(ref.mean(), 105, 185) if wall else np.clip(ref.mean(), 65, 165)
    gain = np.clip((target+15)/(avg+15), .78, 1.65)
    # Recover contrast softened by the optics and oblique projection before the
    # page is compressed. Do this in the bake, with no sharpening in motion.
    blur = cv2.GaussianBlur(patch, (7, 7), 1.25)
    albedo = cv2.addWeighted(patch, 1.72*gain, blur, -.60*gain, -10)
    if wall and span[0] > 4.8 and span[1] > 2:
        grid = window_grid(cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY), alpha, -lo[1], step)
        if grid:
            data['sBays'][k] = grid
    image = cv2.merge((*cv2.split(albedo), np.rint(alpha*255).astype('u1')))
    at, page = atlas.insert(image, p+centre)
    data['sBounds'][k] = np.r_[at, at+size]
    data['sSurvey'][k] = np.r_[np.column_stack((frame[:2]/step[:, None], at-lo/step)).ravel()/SIZE, page]
    return True


def chunk_keys():
    return sorted({p.name.split('.')[0] for kind in ['trees', 'buildings']
                   for p in (FANO.out / kind).glob('*.bin.gz')})


def chunk_data(kind, key, x, z):
    path = FANO.out / kind / f'{key}.bin.gz'
    if not path.exists():
        return {}, {}, np.empty((0, 3)), np.empty(0)
    meta, s = read_bundle(path)
    if kind == 'trees':
        points = np.column_stack((s['tx']/64, s['ty']/32, s['tz']/64))
    else:
        points = np.column_stack((s['bx'], s['by'], s['bz'])).astype(float)
    inside = shapely.intersects_xy(outline(), *FRAME.to_lonlat(x+points[:, 0], z+points[:, 2]))
    cell = np.floor(points[:, [0, 2]]/BLOCK).astype(int).clip(0, 3)
    return meta, {k: v.copy() for k, v in s.items()}, points, np.where(inside, cell @ [1, 4], -1)


def bake_chunk(key):
    checkpoint = OUT / 'chunks' / f'{key}.json'
    if checkpoint.exists():
        return json.loads(checkpoint.read_text())
    x, z = (int(k)*FANO.chunk for k in key.split('_'))
    bm, b, bp, bc = chunk_data('buildings', key, x, z)
    tm, t, tp, tc = chunk_data('trees', key, x, z)
    atlas = Atlas(key)
    if b:
        b['sSurvey'] = np.zeros((len(b['sKind']), 9), 'f')
        b['sBounds'] = np.zeros((len(b['sKind']), 4), 'u2')
        b['sBays'] = np.zeros((len(b['sKind']), 3), 'f')
    stats = dict(trees=0, crowns=0, buildings=0, fitted=0, painted=0, walls=0, roofs=0)
    for cell in range(16):
        bi, ti = np.flatnonzero(bc == cell), np.flatnonzero(tc == cell)
        if not len(bi) + len(ti):
            continue
        origin = np.array([cell%4+.5, 0, cell//4+.5])*BLOCK
        atlas.offset = origin[[0, 2]] + [x, z]
        directions = DIRECTIONS
        block = Block(*atlas.offset, directions)
        if not block.views:
            continue
        if block.views[0].camera.direction == 'nadir':
            for start in range(0, len(ti), 1024):
                group = ti[start:start+1024]
                stats['crowns'] += trees(block, t, group, tp[group]-origin)
                stats['trees'] += len(group)
        stats['buildings'] += len(bi)
        stats['fitted'] += fit_roofs(block, b, bi, bp[bi]-origin)
        # Adjacent houses should share an atlas page, especially when looking
        # down a street. Walk successive 64 m strips in alternating order.
        strip = np.floor(bp[bi, 2]/64)
        order = np.lexsort((bp[bi, 0]*(1-2*(strip%2)), strip))
        for i in bi[order]:
            painted = False
            for k in range(b['bFirstSurf'][i], b['bFirstSurf'][i]+b['bSurfCount'][i]):
                if b['sKind'][k] <= 2 and paint(block, atlas, b, k, bp[i]-origin, i):
                    stats['walls' if b['sKind'][k] == 0 else 'roofs'] += 1
                    painted = True
            stats['painted'] += int(painted)
        del block
    atlas.finish()
    if stats['trees']:
        write_bundle(OUT / 'trees' / f'{key}.bin.gz', tm, t)
    if stats['painted'] or stats['fitted']:
        stats['rows'] = int(np.count_nonzero(b['sBays'][:, 0]))
        write_bundle(OUT / 'buildings' / f'{key}.bin.gz', bm, b)
    result = dict(stats=stats, pages=atlas.pages)
    atomic(checkpoint, json.dumps(result).encode())
    return result
