"""photo-means.json: the mean colour every land-cover class has in the aerial photos of an area.

    python steps/photo_means.py luebbecke|fanoe

The ground of the client takes the seasonal colour of a class and the light and dark of the photo relative to this mean, so that a field looks
like itself in every month. Reads the finished archives (class.pmtiles, ortho-*.pmtiles) at zoom 16, one tile at a time.
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from pmtiles.reader import MmapSource, Reader

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import config

ZOOM = 16
SMALLEST = 400  # pixels: classes with fewer keep the client's own colour


def linear(v):
    v = v.astype(np.float32) / 255
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def main(area_id):
    out = config.area(area_id).out
    index = next(f for f in json.loads((out / 'ortho.json').read_text())['files'] if str(ZOOM) in f['zooms'])
    x0, x1, y0, y1 = index['zooms'][str(ZOOM)]
    total, count = np.zeros((256, 3)), np.zeros(256, np.int64)
    curve = linear(np.arange(256))
    with open(out / index['file'], 'rb') as a, open(out / 'class.pmtiles', 'rb') as b:
        photos, classes = Reader(MmapSource(a)), Reader(MmapSource(b))
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                p, c = photos.get(ZOOM, x, y), classes.get(ZOOM, x, y)
                if not p or not c:
                    continue
                photo = cv2.imdecode(np.frombuffer(p, np.uint8), cv2.IMREAD_COLOR)[..., ::-1]
                cls = cv2.imdecode(np.frombuffer(c, np.uint8), cv2.IMREAD_UNCHANGED)[..., 2]  # red
                if photo.shape[:2] != cls.shape:
                    cls = cv2.resize(cls, photo.shape[1::-1], interpolation=cv2.INTER_NEAREST)
                # only pixels well inside their class
                inner = (cv2.erode(cls, np.ones((3, 3), np.uint8)) == cls) & (cv2.dilate(cls, np.ones((3, 3), np.uint8)) == cls)
                k = cls[inner]
                rgb = curve[photo[inner]]
                count += np.bincount(k, minlength=256)
                for i in range(3):
                    total[:, i] += np.bincount(k, rgb[:, i], 256)
    names = {k: c['name'] for k, c in config.CLASSES.items()}
    means = {int(i): [round(float(v), 4) for v in total[i] / count[i]] for i in np.nonzero(count >= SMALLEST)[0] if i}
    (out / 'photo-means.json').write_text(json.dumps({'product': 'photo-means', 'zoom': ZOOM, 'classes': means}, separators=(',', ':')))
    for i, m in means.items():
        print(f'{i:3} {names.get(i, "?"):18} {count[i]:10} px  {m}')


if __name__ == '__main__':
    main(sys.argv[1])
