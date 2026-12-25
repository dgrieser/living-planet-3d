"""Mars: brightness from the Mars Orbiter Camera atlas, relief and frost from the Viking mosaic, colours from spectra.

Both source mosaics carry false or stretched colours. The measured picture is simple: bright dust, dark basaltic
sand and everything between them, so the albedo map drives a ramp between the measured colours of the two.
"""
from common import *

viking, atlas = read_map('trek/mars4.png'), read_map('trek/moc4.png', mode='L')
H, W = atlas.shape
lat = latitudes(H).astype(np.float32)
LAT = np.repeat(lat[:, None], W, 1)

# holes in the atlas take the brightness of their surroundings
hole = (atlas < .06) & (LAT > 50) | (atlas < .02)
solid = (~hole).astype(np.float32)
near, far = smooth(solid, 6), smooth(solid, 40)
fill = np.where(near > .15, smooth(np.where(hole, 0, atlas), 6) / np.maximum(near, 1e-3),
                smooth(np.where(hole, 0, atlas), 40) / np.maximum(far, 1e-3))
atlas = np.where(smooth(hole.astype(np.float32), 2.5) > .02, fill, atlas)
# a darker strip around 60° S is a processing step in the source: level each row with its neighbours
row = np.median(atlas, 1)
strip = np.where((lat < -56) & (lat > -68))[0]
rim = np.r_[strip[0] - 60:strip[0], strip[-1] + 1:strip[-1] + 60]
level = row.copy()
level[strip] = np.interp(strip, rim, smooth_rows(row, 6)[rim])
atlas *= (level / np.maximum(row, .01))[:, None]

# 0 = dark sand, 1 = bright dust; clouds and frost in Hellas (above 1) are compressed, not cut
dust = (atlas - .245) / .235
dust = np.where(dust > .92, .92 + .30 * np.tanh((dust - .92) / .75), dust).clip(-.15)
dust += .55 * (dust - smooth(dust, 26)) * (np.abs(LAT) < 74)          # the atlas is soft at regional scale
stops = [-.2, .12, .42, .72, .95, 1.25]
ramp = np.array([[.112, .073, .052], [.160, .099, .066], [.345, .168, .089],
                 [.530, .243, .109], [.640, .308, .142], [.700, .395, .215]])
rgb = np.stack([np.interp(dust, stops, ramp[:, k]) for k in range(3)], -1)

# ratio of red and blue in the Viking colour mosaic: small shifts between rusty and yellowish dust
linear = decode(viking)
hue = smooth(np.log((linear[..., 0] + .02) / (linear[..., 2] + .02)), 3)
hue = np.clip(hue - np.median(hue), -.6, .6) * (np.abs(LAT) < 70)
rgb *= np.exp(hue[..., None] * np.array([.05, -.05, -.16]))

# craters, canyons and volcanoes: the shading of the Viking pictures without their large-scale brightness
grey = np.sqrt(np.maximum(linear.mean(-1), 1e-4))
relief = np.log(np.clip(grey / np.maximum(smooth(grey, 9), 1e-3), .55, 1.6))
rgb *= np.exp(.34 * np.tanh(1.6 * relief))[..., None]

# polar caps: bright and almost neutral in the Viking mosaic
low, high = viking.min(-1), viking.max(-1)
white = np.clip((low / np.maximum(high, .01) - .72) / .12, 0, 1) * np.clip((low - .50) / .2, 0, 1)
cap = smooth(white * np.where(LAT > 0, np.clip((LAT - 68) / 6, 0, 1), np.clip((-LAT - 70) / 5, 0, 1)), 1.2)[..., None]
ice = np.array([.90, .80, .70]) * np.clip(.42 + .62 * smooth(linear.mean(-1), 1), 0, 1.02)[..., None]
rgb = rgb * (1 - cap) + ice * cap

rgb = np.clip(rgb + .35 * (rgb - smooth(rgb, 1.2)), 0, 1)
save(encode(round_seam(rgb, 8)), 'mars', {'4k': (4096, 86), '2k': (2048, 88)}, dither=False)
