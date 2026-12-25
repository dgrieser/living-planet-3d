"""Saturn's rings: colour and opacity along the radius, both measured by the Cassini spacecraft.

Opacity: an ultraviolet photometer watched the star Beta Centauri disappear behind the rings (optical depth every
10 km, three passes). Colour: the natural-colour radial scan PIA11142, taken 10 degrees above the sunlit side with
the Sun at 4 degrees. The picture has no radius scale, so it is matched to the optical depth feature by feature.

Result: one row of 2048 pixels from 74,000 to 140,600 km. RGB = reflectance of the ring material (sRGB),
alpha = opacity seen from straight above (linear, 1 - exp(-tau)).
"""
from common import *
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import minimum_filter1d

INNER, OUTER, WIDTH = 74000., 140600., 2048
radius = np.arange(73000, 141500, 5.)
MU, MU0 = np.sin(np.radians(10)), np.sin(np.radians(4))          # height of the camera and of the Sun


def optical_depth():
    passes = []
    for name in ('2008_210_BETCEN_E', '2008_231_BETCEN_I', '2008_290_BETCEN_I'):
        rows = []
        for line in open(f'{SRC}/rings/UVIS_HSP_{name}_TAU10KM.TAB'):
            try:
                cells = line.split(',')
                rows.append((float(cells[0]), float(cells[4])))
            except (ValueError, IndexError):
                pass
        r, tau = np.array(rows).T
        passes.append(np.interp(radius, r, np.clip(tau, 0, 9.5), right=np.nan))
    return np.nanmedian(passes, 0)


tau = optical_depth()
brightness = 1 - np.exp(-np.clip(tau, 0, None) * (1 / MU + 1 / MU0))      # single scattering, sunlit side
scan = decode(np.asarray(Image.open(f'{SRC}/rings/PIA11142.tif').convert('RGB')).astype(float)[705:765] / 255)
scan = np.median(scan, 0)

# known edges and gaps: true radius, radius on a straight scale through the picture (km), then its pixel column
marks = np.array([(74658, 74658), (75770, 75855), (77820, 78040), (84850, 85445), (86485, 87170), (87420, 88195),
                  (90505, 91335), (117505, 118236), (119935, 120504), (133576, 133753), (136505, 136525),
                  (136770, 136770), (140210, 140210)], float)
anchors, columns = [74658, 136770, 140210], [1144, 11064, 11634]
at_radius, at_column = marks[:, 0], np.interp(marks[:, 1], anchors, columns)
detail = lambda v: v - gaussian_filter1d(v, 60)
want = detail(np.log(brightness * np.clip(1 - np.exp(-tau * .8), .02, 1) ** .5 + .02))
for window, reach in ((700, 160), (500, 80), (400, 40)):
    # slide pieces of the picture along the profile and keep the shift with the best correlation
    column = PchipInterpolator(at_radius, at_column)
    have = detail(np.log(np.interp(column(radius), np.arange(len(scan)), scan.mean(1)) + .004))
    centres = np.arange(75200, 136600, 350.)
    shifts, scores = [], []
    for centre in centres:
        i = np.where(np.abs(radius - centre) <= window)[0]
        b = want[i] - want[i].mean()
        best = (-9, 0)
        for s in range(-reach // 5, reach // 5 + 1):
            if i[0] + s < 0 or i[-1] + s >= len(radius):
                continue
            a = have[i + s] - have[i + s].mean()
            best = max(best, ((a * b).sum() / np.sqrt((a * a).sum() * (b * b).sum() + 1e-12) - .0015 * abs(s), s))
        scores.append(best[0])
        shifts.append(best[1] * 5.)
    scores, shifts = np.array(scores), np.array(shifts)
    trust = np.where(scores > .55, scores ** 4, 1e-3)
    shifts = gaussian_filter1d(shifts * trust, 1.2) / gaussian_filter1d(trust, 1.2)
    nodes = np.r_[anchors[0], centres, anchors[1:]]
    places = column(np.r_[anchors[0], centres + shifts, anchors[1:]])
    rising = np.r_[True, np.diff(places) > 5]
    at_radius, at_column = nodes[rising], places[rising]
print('matched', int((scores > .55).sum()), 'of', len(centres), 'pieces, median correlation', np.median(scores[scores > .55]).round(2))

# empty space: noise of the measurement outside the rings and in the gap before the F ring
tau = np.where(tau < .006, 0, tau)
tau[(radius < 74490) | ((radius > 136780) & (radius < 139700)) | (radius > 140750)] = 0
brightness = 1 - np.exp(-tau * (1 / MU + 1 / MU0))
column = np.interp(radius, at_radius, at_column)
picture = np.stack([np.interp(column, np.arange(len(scan)), scan[:, k]) for k in range(3)], 1)
colour = picture / np.maximum(brightness, .05)[:, None]
# where the rings are too thin to have a colour of their own, the neighbours lend theirs
solid = ((minimum_filter1d(brightness, 15) > .35) & (picture.mean(1) > .004) & (radius > 78100) & (radius < 136760))
colour = np.stack([np.interp(radius, radius[solid], colour[solid, k]) for k in range(3)], 1)
colour = smooth_rows(colour, 2)

# average the fine structure into the pixels, colours weighted with the opacity
fine = np.arange(INNER, OUTER, 2.) + 1
opacity = np.interp(fine, radius, 1 - np.exp(-tau))
pixel = np.clip(((fine - INNER) / (OUTER - INNER) * WIDTH).astype(int), 0, WIDTH - 1)
total = lambda v: np.bincount(pixel, v, WIDTH)
weight = opacity + 1e-4
rgb = np.stack([total(np.interp(fine, radius, colour[:, k]) * weight) / total(weight) for k in range(3)], 1)
alpha = total(opacity) / np.bincount(pixel, minlength=WIDTH)
centre = (np.arange(WIDTH) + .5) / WIDTH * (OUTER - INNER) + INNER
bright = (centre > 104000) & (centre < 117000)
rgb *= .82 / np.percentile(rgb[bright].max(1), 95)

for name, a, b in (('C ring', 78, 87), ('inner B', 92.5, 99), ('central B', 104, 110), ('outer B', 110.5, 117),
                   ('Cassini Division', 118, 119.8), ('inner A', 122.5, 125), ('middle A', 126, 133), ('outer A', 134, 136.4)):
    q = (centre > a * 1000) & (centre < b * 1000)
    print(f'{name:17s} linear', ((rgb[q] * alpha[q, None]).sum(0) / alpha[q].sum()).round(3), 'opacity', alpha[q].mean().round(3))
rgba = np.concatenate([encode(rgb), alpha[:, None]], 1)
target = f'{OUT}/2k_saturn_rings.png'
Image.fromarray((np.clip(rgba, 0, 1) * 255 + .5).astype(np.uint8)[None], 'RGBA').save(target, optimize=True)
print(target, os.path.getsize(target), 'bytes')
