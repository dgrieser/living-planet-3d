"""Download the sources of the planet, ring and moon maps (about 1.2 GB).

    python3 fetch.py SOURCES [mercury venus mars jupiter saturn uranus neptune rings moons]
    python3 fetch.py --check          only ask the servers whether every file is still there

Files that are already complete are kept, so an interrupted run can simply be started again.
"""
import io
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image

TREK = 'https://trek.nasa.gov/tiles/{}/EQ/{}/1.0.0//default/default028mm/4/{}/{}.{}'          # zoom 4 = 8192 x 4096
JOURNAL = 'https://assets.science.nasa.gov/content/dam/science/psd/photojournal/pia'
USGS = 'https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic'
UVIS = 'https://pds-rings.seti.org/holdings/volumes/COUVIS_8xxx/COUVIS_8001/data'
SPECTRA = ('spectra/1995low.tab', 'https://pds-atmospheres.nmsu.edu/pdsd/archive/data/'
           'eso-jsnu-spectrophotometer-4-v20/gbat_0001/data/1995low.tab')


def opal(planet, visit, cycle, *bands, folder='hlsps'):
    """Hubble's yearly maps; the archive keeps some of the later cycles in another folder."""
    for band in bands:
        name = f'hlsp_opal_hst_wfc3-uvis_{planet}-{visit}_{band}_v1_globalmap.fits'
        yield f'opal/{name}', f'https://archive.stsci.edu/{folder}/opal/cycle{cycle}/{planet}/{name}'


VISIBLE = ('f467m', 'f547m', 'f657n')
FILES = {
    'mercury': [('trek/merc_loi.png', ('Mercury', 'Mercury_MESSENGER_MDIS_Basemap_LOI_Mosaic_Global_166m', 'jpg')),
                ('trek/merc_md3.png', ('Mercury', 'Mercury_MESSENGER_MDIS_Basemap_MD3Color_Mosaic_Global_665m', 'jpg'))],
    'venus': [('venus/2k_venus_atmosphere.jpg', 'https://www.solarsystemscope.com/textures/download/2k_venus_atmosphere.jpg')],
    'mars': [('trek/mars4.png', ('Mars', 'Mars_Viking_MDIM21_ClrMosaic_global_232m', 'jpg')),
             ('trek/moc4.png', ('Mars', 'msss_atlas_simp_clon', 'png'))],
    'jupiter': [('planets/PIA07782.tif', f'{JOURNAL}/pia07/pia07782/PIA07782.tif'), SPECTRA,
                *opal('jupiter', '2024c', 31, 'f395n', 'f467m', 'f502n', 'f631n', 'f658n', folder='missions/hlsp')],
    'saturn': [SPECTRA, *opal('saturn', '2024a', 31, 'f395n', 'f467m', 'f502n', 'f631n')],
    'uranus': [SPECTRA, *opal('uranus', '2024a', 32, *VISIBLE, folder='missions/hlsp')],
    'neptune': [SPECTRA, *opal('neptune', '2023a', 30, *VISIBLE),
                *(file for visit, cycle in (('2021a', 28), ('2021b', 28), ('2022b', 29), ('2023b', 30))
                  for file in opal('neptune', visit, cycle, 'f547m', 'f657n'))],
    'rings': [('rings/PIA11142.tif', f'{JOURNAL}/pia11/pia11142/PIA11142.tif'),
              *((f'rings/{name}', f'{UVIS}/{name}') for name in (f'UVIS_HSP_2008_{part}_TAU10KM.TAB' for part in
                                                                 ('210_BETCEN_E', '231_BETCEN_I', '290_BETCEN_I')))],
    'moons': [SPECTRA, *((f'moons/{name}.tif', f'{USGS}/{name}.tif') for name in (
        'Io_GalileoSSI-Voyager_Global_Mosaic_ClrMerge_1km', 'Europa_Voyager_GalileoSSI_global_mosaic_500m',
        'Ganymede_Voyager_GalileoSSI_Global_ClrMosaic_1435m', 'Callisto_Voyager_GalileoSSI_global_mosaic_1km'))],
}


def request(url, **headers):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'texture-pipeline', **headers}), timeout=120)


def read(url, tries=5):
    for attempt in range(tries):
        try:
            return request(url).read()
        except OSError:
            if attempt == tries - 1:
                raise


def download(target, url):
    part = target + '.part'
    with request(url) as source, open(part, 'wb') as sink:
        while block := source.read(1 << 20):
            sink.write(block)
        size = source.headers.get('Content-Length')
    if size and os.path.getsize(part) != int(size):
        raise OSError(f'{url} is incomplete')
    os.rename(part, target)


def mosaic(target, body, layer, kind):
    picture = Image.new('RGB', (8192, 4096))
    places = [(row, column) for row in range(16) for column in range(32)]
    with ThreadPoolExecutor(16) as pool:
        tiles = pool.map(lambda place: read(TREK.format(body, layer, *place, kind)), places)
        for (row, column), tile in zip(places, tiles):
            picture.paste(Image.open(io.BytesIO(tile)).convert('RGB'), (column * 256, row * 256))
    picture.save(target)


def check(url):
    if isinstance(url, tuple):
        body, layer, kind = url
        url = TREK.format(body, layer, 5, 9, kind)
    try:
        with request(url, Range='bytes=0-99') as answer:
            return answer.status in (200, 206), url
    except OSError as error:
        return False, f'{url}: {error}'


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    folder, names = sys.argv[1], sys.argv[2:] or list(FILES)
    wanted = dict(file for name in names for file in FILES[name])
    if folder == '--check':
        with ThreadPoolExecutor(8) as pool:
            for good, text in pool.map(check, wanted.values()):
                print('ok     ' if good else 'MISSING', text)
        sys.exit()
    for path, url in wanted.items():
        target = f'{folder}/{path}'
        if os.path.exists(target):
            continue
        os.makedirs(os.path.dirname(target), exist_ok=True)
        print(path, flush=True)
        if isinstance(url, tuple):
            mosaic(target, *url)
        else:
            download(target, url)
