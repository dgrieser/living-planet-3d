"""Jupiter: the Cassini mosaic PIA07782 supplies the clouds, Hubble's calibrated 2024 maps the colours."""
from common import *

FLAT = .93513


def opponent(e):
    """Brightness, red minus blue, green minus the mean of both."""
    return np.stack([e.mean(-1), e[..., 0] - e[..., 2], e[..., 1] - .5 * (e[..., 0] + e[..., 2])], -1)


def from_opponent(o):
    light, warm, green = o[..., 0], o[..., 1], o[..., 2]
    g = light + 2 * green / 3
    rest = 3 * light - g
    return np.stack([(rest + warm) / 2, g, (rest - warm) / 2], -1)


def spread(o, lat, limit=60):
    keep = np.abs(lat) < limit
    x = o[keep].reshape(-1, 3)
    w = np.repeat(np.cos(np.radians(lat[keep])), o.shape[1])
    ok = np.isfinite(x).all(1)
    x, w = x[ok], w[ok]
    mean = (x * w[:, None]).sum(0) / w.sum()
    y = x - mean
    return mean, (y * w[:, None]).T @ y / w.sum()


cassini = np.asarray(Image.open(f'{SRC}/planets/PIA07782.tif').convert('RGB')).astype(float)[:1800, :3600] / 255
H, W = cassini.shape[:2]
lat = latitudes(H)
# Hubble's rows are planetographic latitudes, Cassini's planetocentric ones
lat_h = np.degrees(np.arctan(np.tan(np.radians(latitudes(1800))) * FLAT ** 2))
a, b = opponent(cassini), opponent(encode(opal_rgb('jupiter-2024c') * .93))
mean_a, cov_a = spread(a[:, ::3], lat)
mean_b, cov_b = spread(b[:, ::3], lat_h)
dev_a, dev_b = np.sqrt(np.diag(cov_a)), np.sqrt(np.diag(cov_b))
# in the calibrated map green follows brightness and warmth; the same rule removes Cassini's blue cast
rule = np.linalg.solve(cov_b[:2, :2], cov_b[:2, 2])

o = np.zeros_like(a)
for k in (0, 1):
    o[..., k] = (a[..., k] - mean_a[k]) * dev_b[k] / dev_a[k]
    # broad trend from pole to pole from Hubble; belts and zones keep their places of the year 2000
    zonal = np.nanmedian(b[..., k], 1)
    ok = np.isfinite(zonal) & (np.abs(lat_h) < 66)
    zonal = np.interp(np.arange(1800), np.where(ok)[0], zonal[ok]) - mean_b[k]
    o[..., k] += (np.interp(-lat, -lat_h, smooth_rows(zonal, 110)) - smooth_rows(np.median(o[..., k], 1), 110))[:, None]
o[..., 2] = o[..., 0] * rule[0] + o[..., 1] * rule[1]
# a camera's contrast instead of the flat one of a calibrated reflectance map
o *= 1.9
o[..., 1] *= 1.2
o[..., 1] = np.where(o[..., 1] < 0, o[..., 1] * .55, o[..., 1])
o[..., 2] -= np.clip(o[..., 1], 0, 1) * .10
mean_b[2] -= .016
o += mean_b
o[..., 0] -= .12
o[..., 1] += .014                    # the zones are cream, not paper white
# clearer eddies and festoons: a little local contrast at three sizes, in brightness only
light = o[..., 0]
o[..., 0] = light + .55 * (light - smooth(light, 1.1)) + .30 * (light - smooth(light, 4)) + .22 * (light - smooth(light, 14))
e = from_opponent(o)

# the mosaic ends at 82° S in a flat colour: continue it with mirrored clouds that dissolve towards the pole
flat = np.where(cassini[:, ::7].std(1).mean(1) < .004)[0]
start = (flat[flat > 1500].min() if (flat > 1500).any() else H) - 6
rim = e[start - 40:start].mean((0, 1))
for i in range(H - start):
    row = np.roll(e[start - 1 - i], i * 3, 0)
    fade = min(1, i / (H - start) * 1.1)
    e[start + i] = rim + (gaussian_filter1d(row, 2 + i * 4, axis=0, mode='wrap') - rim) * (1 - fade)

save(for_flattened_globe(round_seam(e), FLAT, 'centric'), 'jupiter', {'4k': (3600, 92), '2k': (2048, 90)})
