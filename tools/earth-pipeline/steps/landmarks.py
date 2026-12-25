"""landmarks.json: places with a model of their own (src/sims/earth/world/landmarks/) or a label.

    python steps/landmarks.py luebbecke|fanoe

Positions: ALKIS / LoD2 (Lübbecke), GeoDanmark (Fanø), OpenStreetMap; heights from the terrain models. x, y, z in the area frame,
y = the ground at the foot, `rot` clockwise from north in radians (the models carry the survey's orientation, so it is 0 for buildings).
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
import rasterio

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import config
from lp.geo import Frame

#: id: (names en / de, lat, lon, radius of the footprint, model, info en / de, foot or None = lowest ground within the radius)
PLACES = {
    'luebbecke': [
        ('andreas', 'St Andrew’s Church', 'St.-Andreas-Kirche', 52.3016108, 8.6183406, 15, 'andreas',
         'Romanesque church of the 12th century, widened to a Gothic hall about 1350. Its spire is the landmark of Lübbecke.',
         'Romanische Kirche des 12. Jahrhunderts, um 1350 zur gotischen Halle erweitert. Ihr Turm ist das Wahrzeichen Lübbeckes.', 97.7),
        ('wartturm', 'Watchtower on the Wurzelbrink', 'Wartturm auf dem Wurzelbrink', None, None, 3, 'wartturm',
         'Lookout of rubble stone on the 319 m high Wurzelbrink, the summit above the town.',
         'Aussichtsturm aus Bruchstein auf dem 319 m hohen Wurzelbrink, dem Gipfel über der Stadt.', None),
        ('koenigsmuehle', 'Königsmühle, Eilhausen', 'Königsmühle Eilhausen', None, None, 4, 'koenigsmuehle',
         'Tower mill of the 18th century, the oldest of its kind in the mill district of Minden-Lübbecke.',
         'Turmwindmühle des 18. Jahrhunderts, die älteste ihrer Art im Mühlenkreis Minden-Lübbecke.', None),
        ('struckhof', 'Struckhof windmill', 'Windmühle Struckhof', None, None, 4, 'struckhof',
         'Dutch mill at Schnathorst on the Westphalian Mill Route.', 'Holländermühle bei Schnathorst an der Westfälischen Mühlenstraße.', None),
    ],
    'fanoe': [
        ('sonderho_mill', 'Sønderho Mill', 'Mühle von Sønderho', 55.354545, 8.463445, 5, 'sonderho_mill',
         'Dutch gallery mill of 1895 on the dune where a post mill had burnt down a year before.',
         'Galerieholländer von 1895 auf der Düne, auf der ein Jahr zuvor die Bockwindmühle abgebrannt war.', None),
        ('sonderho', 'Sønderho Church', 'Kirche von Sønderho', 55.349692, 8.466676, 9, 'sonderho',
         'Whitewashed church of 1782 without a tower. More model ships hang in it than in any other Danish church.',
         'Weiß gekalkte Kirche von 1782 ohne Turm. In keiner anderen Kirche Dänemarks hängen so viele Schiffsmodelle.', None),
        ('nordby', 'Nordby Church', 'Kirche von Nordby', 55.440439, 8.397431, 9, 'nordby',
         'Brick church of 1786 with a hipped roof and a copper turret, built as a meeting house for 700 people.',
         'Backsteinkirche von 1786 mit Walmdach und kupfernem Dachreiter, als Saalkirche für 700 Menschen gebaut.', None),
    ],
}
#: buildings whose position comes from the survey itself: id → name in the building data
SURVEYED = {'wartturm': 'Wartturm', 'koenigsmuehle': 'Königsmühle', 'struckhof': 'Windmühle Struckhof'}


def main(area_id):
    a = config.area(area_id)
    frame, cache = Frame(a), config.CACHE / area_id
    surveyed = {}
    if area_id == 'luebbecke':
        import pickle
        for b in pickle.load(open(cache / 'buildings' / 'geometry.pkl', 'rb')):
            if b['name'] in SURVEYED.values():
                c = b['fp'].centroid
                surveyed[b['name']] = (b['o'][0] + c.x, b['o'][1] + c.y)
    out = []
    with rasterio.open(cache / 'dem_1m.tif') as d:
        dem, t = d.read(1), ~d.transform
    for key, en, de, lat, lon, radius, model, info_en, info_de, foot in PLACES[area_id]:
        e, n = surveyed[SURVEYED[key]] if key in SURVEYED else frame.lonlat_to_utm(lon, lat)
        if foot is None:
            q = np.linspace(0, 2 * math.pi, 48, endpoint=False)
            px, py = t * (e + np.cos(q) * radius, n + np.sin(q) * radius)
            foot = float(np.percentile(dem[py.astype(int), px.astype(int)], 20))
        x, y, z = (float(v) for v in frame.from_utm(e, n, foot))
        out.append({'id': key, 'name': {'en': en, 'de': de}, 'x': round(x, 3), 'y': round(y, 3), 'z': round(z, 3), 'rot': 0, 'model': model, 'info': {'en': info_en, 'de': info_de}})
        print(key, out[-1]['x'], out[-1]['y'], out[-1]['z'], 'ground', round(foot, 2))
    path = config.PUBLIC / area_id / 'landmarks.json'
    path.write_text(json.dumps(out, ensure_ascii=False, indent=1) + '\n')


if __name__ == '__main__':
    main(sys.argv[1])
