"""Writes buildings/<cx>_<cz>.bin.gz (PRODUCTS.md) from plain records; both hero areas use it."""
from __future__ import annotations

import numpy as np

from .buildings import SKIRT, newell, quantize
from .bundle import read_bundle, write_bundle
from .geo import Frame, chunk_of

SOFFIT = 4      # underside and edge of an overhanging roof
COLUMNS = {'bStyle': 'uint8', 'bFunction': 'uint16', 'bYear': 'uint16', 'bFloors': 'uint8', 'bWallMat': 'uint8', 'bRoofMat': 'uint8',
           'bSeed': 'uint16', 'bFlags': 'uint8'}


def srgb8(c):
    """Linear albedo → sRGB bytes; never 0, 0, 0 (that means "use the building's colour")."""
    c = np.clip(np.asarray(c, float), 0.002, 1)
    return np.maximum(1, np.round(255 * np.where(c <= 0.0031308, c * 12.92, 1.055 * c**(1 / 2.4) - 0.055))).astype(np.uint8)


def write_chunks(area, records) -> dict:
    """records: {o: (E, N), lo, hi, eave, ridge, style, function, year, floors, wallMat, wallColor (linear), roofMat, seed, flags, name,
    chimneys (optional): [(e, n relative to o, H of the top)], bumps (optional): [(e, n at the eave, width, front behind the eave, height above the slope at the eave, at most)], surfaces: [{kind, color (linear) or None, rings: [(n, 3) E, N relative to o, H absolute]}]}"""
    frame = Frame(area)
    chunks = {}
    for r in records:
        x, y, z = frame.from_utm(r['o'][0], r['o'][1], r['lo'])
        cx, cz = (int(v) for v in chunk_of(x, z, area.chunk))
        chunks.setdefault((cx, cz), []).append((r, float(x), float(y), float(z)))
    out = area.out / 'buildings'
    out.mkdir(exist_ok=True)
    for old in out.glob('*.bin.gz'):
        old.unlink()
    total = {'buildings': 0, 'surfaces': 0, 'bytes': 0, 'chunks': len(chunks)}
    for (cx, cz), items in chunks.items():
        names, B, S, R, V = [], {k: [] for k in ('bx', 'bz', 'by', 'bGroundMax', 'bEave', 'bRidge', 'bName', 'bFirstSurf', 'bSurfCount', *COLUMNS)}, [], [], []
        wall_color, chimneys, bumps, nv, nr = [], [], [], 0, 0
        for r, x, y, z in items:
            first = len(S)
            for s in r['surfaces']:
                flat = np.concatenate(s['rings'])
                p = np.stack(frame.from_utm(flat[:, 0] + r['o'][0], flat[:, 1] + r['o'][1], flat[:, 2]), 1) - [x, y, z]
                q = quantize(np.split(p, np.cumsum([len(k) for k in s['rings']])[:-1]))
                if not q:
                    continue
                S.append((s['kind'], srgb8(s['color']) if s.get('color') is not None else (0, 0, 0), nr, min(len(q), 255)))
                for k in q[:255]:
                    R.append((nv, len(k)))
                    V.append(k)
                    nv += len(k)
                    nr += 1
            if len(S) == first:
                continue
            B['bx'].append(x - cx * area.chunk)
            B['bz'].append(z - cz * area.chunk)
            B['by'].append(y)
            B['bGroundMax'].append(y + r['hi'] - r['lo'])
            B['bEave'].append(r['eave'])
            B['bRidge'].append(r['ridge'])
            B['bFirstSurf'].append(first)
            B['bSurfCount'].append(len(S) - first)
            if r.get('name') and r['name'] not in names:
                names.append(r['name'])
            B['bName'].append(names.index(r['name']) if r.get('name') else -1)
            for k in COLUMNS:
                B[k].append(r[k[1].lower() + k[2:]])
            wall_color.append(srgb8(r['wallColor']))
            for e, n, top in r.get('chimneys', ()):                     # measured ones, relative to the building's origin
                a = np.array(frame.from_utm(r['o'][0] + e, r['o'][1] + n, top)) - [x, y, z]
                chimneys.append((len(B['bx']) - 1, *a))
            for e, n, *size in r.get('bumps', ()):                 # dormers in the reed
                a = np.array(frame.from_utm(r['o'][0] + e, r['o'][1] + n, r['lo'])) - [x, y, z]
                bumps.append((len(B['bx']) - 1, a[0], a[2], *size))
        types = {'bName': 'int16', 'bFirstSurf': 'uint32', 'bSurfCount': 'uint16', **COLUMNS}
        sec = {k: np.array(v, types.get(k, 'float32')) for k, v in B.items()}
        sec['bWallColor'] = np.array(wall_color, np.uint8).ravel()
        sec['sKind'] = np.array([s[0] for s in S], np.uint8)
        sec['sColor'] = np.array([s[1] for s in S], np.uint8).ravel()
        sec['sFirstRing'] = np.array([s[2] for s in S], np.uint32)
        sec['sRingCount'] = np.array([s[3] for s in S], np.uint8)
        sec['rFirstVert'] = np.array([r[0] for r in R], np.uint32)
        sec['rCount'] = np.array([r[1] for r in R], np.uint16)
        if chimneys:
            sec['cOwner'] = np.array([c[0] for c in chimneys], np.uint32)
            sec['cTop'] = np.array([c[1:] for c in chimneys], np.float32).ravel()
        if bumps:
            sec['dOwner'] = np.array([d[0] for d in bumps], np.uint32)
            sec['dAt'] = np.array([d[1:] for d in bumps], np.float32).ravel()
        v = np.concatenate(V)
        if np.abs(v).max() > 32767:
            raise SystemExit('building larger than 655 m')
        sec['v'] = v.astype(np.int16).ravel()
        total['bytes'] += write_bundle(out / f'{cx}_{cz}.bin.gz', {'version': 1, 'count': len(B['bx']), 'names': names}, sec)
        total['buildings'] += len(B['bx'])
        total['surfaces'] += len(S)
    return total


def check_chunks(area) -> dict:
    """Parses every file: ranges, planar outward rings, closed shells (area vectors cancel out)."""
    n = bad = open_ = 0
    for p in sorted((area.out / 'buildings').glob('*.bin.gz')):
        meta, s = read_bundle(p)
        v = s['v'].reshape(-1, 3) * 0.02
        if len(s['bx']) != meta['count'] or s['rFirstVert'][-1] + s['rCount'][-1] != len(v):
            raise SystemExit(f'{p.name}: broken tables')
        for i in range(meta['count']):
            tot, area_sum = np.zeros(3), 0.0
            for k in range(s['bFirstSurf'][i], s['bFirstSurf'][i] + s['bSurfCount'][i]):
                a = np.zeros(3)
                for r in range(s['sFirstRing'][k], s['sFirstRing'][k] + s['sRingCount'][k]):
                    a += newell(v[s['rFirstVert'][r]:s['rFirstVert'][r] + s['rCount'][r]])
                if s['sKind'][k] in (1, 2) and a[1] < 0:
                    bad += 1
                tot += a
                area_sum += np.linalg.norm(a)
            n += 1
            open_ += np.hypot(tot[0], tot[2]) > 0.05 * area_sum + 0.5
    return {'buildings': n, 'roofs looking down': int(bad), 'not closed sideways': int(open_), 'skirt': SKIRT}
