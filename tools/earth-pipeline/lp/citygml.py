"""Reader for the CityGML 1.0 LoD2 building models of the German states (AdV profile), as plain numpy data.

    read(path) → [building, …]
    building = { id, function, roof, height, name, created, parts: [part, …] }
    part     = { function, roof, polys: [(kind, [ring, …]), …] }     kind: 'W' wall · 'R' roof · 'G' ground · 'C' closure
    ring     = float64 array (n, 3): east, north, height; not closed; first ring outer, the rest holes
"""
from __future__ import annotations

import numpy as np
from lxml import etree

BLDG = '{http://www.opengis.net/citygml/building/1.0}'
GML = '{http://www.opengis.net/gml}'
CORE = '{http://www.opengis.net/citygml/1.0}'
KIND = {'WallSurface': 'W', 'RoofSurface': 'R', 'GroundSurface': 'G', 'ClosureSurface': 'C',
        'OuterCeilingSurface': 'O', 'OuterFloorSurface': 'F', 'FloorSurface': 'F', 'CeilingSurface': 'O'}


def _ring(el):
    pos = el.find(f'{GML}posList')
    xyz = np.array(pos.text.split(), float).reshape(-1, 3)
    if len(xyz) > 1 and (xyz[0] == xyz[-1]).all():
        xyz = xyz[:-1]
    if len(xyz):  # drop repeated points
        xyz = xyz[np.any(np.abs(xyz - np.roll(xyz, 1, 0)) > 1e-4, axis=1)]
    return xyz


def _part(el):
    polys = []
    for bound in el.findall(f'{BLDG}boundedBy'):
        for surf in bound:
            kind = KIND.get(etree.QName(surf).localname, 'W')
            for poly in surf.iter(f'{GML}Polygon'):
                rings = [_ring(r) for r in poly.iter(f'{GML}LinearRing')]
                if rings and len(rings[0]) >= 3:
                    polys.append((kind, [r for r in rings if len(r) >= 3]))
    text = lambda tag: (el.findtext(tag) or '').strip()
    return {'function': text(f'{BLDG}function'), 'roof': int(text(f'{BLDG}roofType') or 0), 'polys': polys,
            'height': float(text(f'{BLDG}measuredHeight') or 0), 'storeys': int(float(text(f'{BLDG}storeysAboveGround') or 0))}


def read(path):
    out = []
    # resolve_entities / no_network: the file is a download
    for _, el in etree.iterparse(str(path), tag=f'{BLDG}Building', resolve_entities=False, no_network=True, huge_tree=True):
        own = _part(el)
        parts = [_part(p) for p in el.findall(f'{BLDG}consistsOfBuildingPart/{BLDG}BuildingPart')]
        if own['polys']:
            parts.insert(0, own)
        out.append({'id': el.get(f'{GML}id'), 'function': own['function'], 'roof': own['roof'], 'height': own['height'],
                    'storeys': own['storeys'], 'name': (el.findtext(f'{GML}name') or '').strip(),
                    'created': (el.findtext(f'{CORE}creationDate') or '')[:10], 'parts': parts})
        el.clear()
        while el.getparent() is not None and el.getprevious() is not None:
            del el.getparent()[0]
    return out
