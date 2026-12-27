"""Paths, hero areas and the shared id tables (the client reads the same JSON files)."""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SHARED = REPO / 'src/sims/earth/shared'
PUBLIC = REPO / 'public/earth'
#: raw downloads and intermediates; never inside the repository
CACHE = Path(os.environ.get('EARTH_CACHE', Path.home() / '.cache/living-planet-earth'))

AREAS = json.loads((SHARED / 'areas.json').read_text())
CLASSES = {int(k): v for k, v in json.loads((SHARED / 'classes.json').read_text())['classes'].items()}
CLASS_ID = {v['name']: k for k, v in CLASSES.items()}
_species = json.loads((SHARED / 'species.json').read_text())
SPECIES_ID = {s['name']: s['id'] for s in _species['species']}
TREE_FLAGS = _species['flags']


@dataclass(frozen=True)
class Area:
    id: str
    lat0: float
    lon0: float
    epsg: int
    chunk: int
    x0: int
    x1: int
    y0: int
    y1: int

    @property
    def out(self) -> Path:
        p = PUBLIC / self.id
        p.mkdir(parents=True, exist_ok=True)
        return p

    def cache(self, *parts: str) -> Path:
        p = CACHE.joinpath(self.id, *parts)
        p.mkdir(parents=True, exist_ok=True)
        return p

    def tile_range(self, z: int):
        """Inclusive x0, x1, y0, y1 of the hero box at zoom z (z ≥ 13: exact subdivision; below: covering tiles)."""
        if z >= 13:
            s = z - 13
            return self.x0 << s, ((self.x1 + 1) << s) - 1, self.y0 << s, ((self.y1 + 1) << s) - 1
        s = 13 - z
        return self.x0 >> s, self.x1 >> s, self.y0 >> s, self.y1 >> s

    def bbox_lonlat(self):
        """W, S, E, N in degrees."""
        from .geo import tile_lonlat
        w, n = tile_lonlat(self.x0, self.y0, 13)
        e, s = tile_lonlat(self.x1 + 1, self.y1 + 1, 13)
        return w, s, e, n


def area(area_id: str) -> Area:
    a = AREAS[area_id]
    t = a['tiles13']
    return Area(area_id, a['origin']['lat'], a['origin']['lon'], a['utmEpsg'], a['chunkSize'], t['x0'], t['x1'], t['y0'], t['y1'])


def datafordeler_key() -> str:
    """The Datafordeler API key (docs/earth-sim/13 § Keys we have). Never print, log or commit it."""
    key = os.environ.get('DATAFORDELER_APIKEY')
    if not key:
        env = Path.home() / '.config/living-planet/datafordeler.env'
        for line in env.read_text().splitlines():
            line = line.strip().removeprefix('export ')
            if line.startswith('DATAFORDELER_APIKEY='):
                key = line.split('=', 1)[1].strip().strip('"\'')
    if not key:
        raise SystemExit('DATAFORDELER_APIKEY is not set (see docs/earth-sim/13-data-requests.md)')
    return key
