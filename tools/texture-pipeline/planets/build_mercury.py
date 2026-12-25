"""Mercury: MESSENGER's albedo mosaic, with the slight real differences of colour between young rays and old plains."""
from common import *

light = read_map('trek/merc_loi.png', mode='L')
composite = read_map('trek/merc_md3.png')          # 1000, 750 and 430 nm shown as red, green and blue
H, W = light.shape
lat = latitudes(H).astype(np.float32)[:, None]
middle = np.abs(lat[:, 0]) < 60

# reflectance relative to the median; small holes near the poles take the brightness of their surroundings
albedo = decode(light)
albedo /= np.median(albedo[middle])
seen = light > .03
weight = smooth(seen.astype(np.float32), 8)
around = smooth(np.where(seen, albedo, 0), 8) / np.maximum(weight, 1e-2)
albedo = np.where(seen, albedo, np.where(weight > .05, around, .85))
# the mosaic is stretched for study; this exponent gives back the contrast an eye would see
albedo = np.clip(albedo, .10, None) ** .60
# near the poles the Sun always stands low: the shadows are weakened, or the pole would look like a pinched star
polar = np.clip((np.abs(lat) - 84) / 4, 0, 1)
albedo = albedo * (1 - polar) + polar * (.25 * albedo + .75 * smooth(albedo, 1, 24))

linear = decode(composite)
hue = np.log((linear[..., 0] + .02) / (linear[..., 2] + .02))
hue = smooth(np.where(composite.max(-1) > .04, hue, 0), 2.5)
hue = np.clip(hue - np.median(hue[middle]), -1, 1) * np.clip((82 - np.abs(lat)) / 8, 0, 1)

grey = (np.array([.159, .139, .105]) / .139) ** .62             # Mercury is slightly brown: albedo rises towards the red
rgb = albedo[..., None] * grey * np.exp(hue[..., None] * np.array([.11, 0, -.16])) * .27
rgb = np.clip(rgb + .35 * (rgb - smooth(rgb, 1.1)), 0, 1)
save(encode(round_seam(rgb, 8)), 'mercury', {'4k': (4096, 74), '2k': (2048, 86)}, dither=False)
