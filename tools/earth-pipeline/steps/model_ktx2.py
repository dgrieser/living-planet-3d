"""Bake the optional GPU-compressed Fanø sheets with Basis Universal 1.16.3."""
from pathlib import Path
from subprocess import run
from tempfile import TemporaryDirectory

from PIL import Image

MODELS = Path(__file__).resolve().parents[3] / 'public/earth/models'


def bake(name, size):
    with TemporaryDirectory() as work:
        source = Path(work) / f'{name}.png'
        with Image.open(MODELS / f'{name}.webp') as image:
            # Glass and railing masks are data. Preserve paint even at zero alpha.
            bands = [channel.resize(size, Image.Resampling.LANCZOS)
                     for channel in image.convert('RGBA').split()]
            Image.merge('RGBA', bands).save(source)
        target = MODELS / f'{name}.ktx2'
        run(['basisu', '-ktx2', '-uastc', '-uastc_level', '2', '-uastc_rdo_l', '0.5',
             '-mipmap', '-mip_clamp', '-max_threads', '4', '-file', str(source),
             '-output_file', str(target)], check=True)


if __name__ == '__main__':
    bake('ferry', (3072, 1536))
    bake('danibo', (1024, 512))
