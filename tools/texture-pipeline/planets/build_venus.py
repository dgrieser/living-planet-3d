"""Venus: the cloud deck as the eye sees it, nearly white with a yellow tinge and a few per cent of contrast.

The structure comes from the map of Solar System Scope (CC BY 4.0), whose colours and contrast are those of
ultraviolet pictures. In visible light the same clouds differ by a few per cent, most of it in the blue.
"""
from common import *

picture = np.asarray(Image.open(f'{SRC}/venus/2k_venus_atmosphere.jpg').convert('RGB')).astype(np.float32) / 255
light = decode(picture).mean(-1)
pattern = np.log(np.clip(light / smooth(light, 200, 400), .3, 2))
rgb = np.array([.895, .847, .68]) * np.exp(pattern[..., None] * np.array([.18, .29, .78]))
save(encode(round_seam(rgb / rgb.max() * .92)), 'venus', {'2k': (2048, 95)})
