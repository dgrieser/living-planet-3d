"""Step "fetch": downloads the raw data that all other steps share into the cache ($EARTH_CACHE).

    python steps/fetch.py fanoe                 every part of one area
    python steps/fetch.py luebbecke dgm lod2    only some parts
    python steps/fetch.py all check             structural self-check of everything that is there

Finished files are kept, so a rerun only fetches what is missing; delete a file to refresh it. Everything is clipped to the
hero box (z13 tiles of shared/areas.json) plus 300 m; state- or country-wide archives are deleted after clipping.
All coordinates EPSG:25832 unless noted. Orthophotos belong to the ortho step.

Area      Part       Output in <cache>/<area>/                           Source, licence
--------- ---------- --------------------------------------------------- ----------------------------------------------------
fanoe     dhm2       dtm_2m.tif, dsm_2m.tif                              DHM WCS (Datafordeler, key), CC BY 4.0
fanoe     dhm04      dtm_04.vrt, dsm_04.vrt over dhm04/*.tif             the same, 0.4 m grid: island, beaches, Esbjerg shore
fanoe     geodk      geodanmark.gpkg (a layer per object type)           GeoDanmark V4 file download (key), CC BY 4.0
fanoe     bbr        bbr/BBR_V4_<table>_<municipality>.csv, codes.json   BBR V4 file download (key), CC BY 4.0
fanoe     origin     dhm_origin.gpkg                                     DHM/Oprindelse: flight dates per area, CC BY 4.0
fanoe     bathy      seabed_{emodnet,intertidal}_dvr90.tif (20 m)        EMODnet DTM + satellite-derived flats, CC BY 4.0;
                     from bathy_*.tif (EPSG:4326, LAT), geoid/*.tif      datum grids: PROJ CDN (KDS), CC BY 4.0
fanoe     nature     nature_types.gpkg                                   Danmarks Miljøportal WFS, protected nature types
luebbecke dgm        dgm1.vrt, dom1.vrt, ndom50.vrt over hm/*/*.tif      Geobasis NRW, dl-de/zero-2.0
luebbecke lod2       lod2/LoD2_32_<x>_<y>_1_NW.gml                       Geobasis NRW, dl-de/zero-2.0
luebbecke alkis      alkis.gpkg                                          Geobasis NRW, dl-de/zero-2.0
luebbecke fields     fields.gpkg (tschlag, landscape_elements, …)        LWK NRW (OGC API), dl-de/by-2.0
luebbecke forest     tree_species.tif, forest_loss.gpkg                  Wald und Holz NRW, dl-de/by-2.0
luebbecke landcover  landcover_1m.tif (class raster)                     Landbedeckung NRW (WMS), dl-de/by-2.0
both      osm        osm.osm.pbf, osm.gpkg (points, lines, areas)        OpenStreetMap via Overpass, ODbL

What is in the files (layers, attributes, codes, dates): <cache>/INDEX.md, written by hand after the run.
The Datafordeler key comes from lp.config.datafordeler_key() and is only ever passed as a request parameter.
"""
from __future__ import annotations

import html
import json
import re
import shutil
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lp import config  # noqa: E402
from lp.fetch import fetch, fetch_all, _session  # noqa: E402

MARGIN = 300
NRW = 'https://www.opengeodata.nrw.de/produkte/'
DAF = 'https://api.datafordeler.dk/FileDownloads/'
WCS = 'https://wcs.datafordeler.dk/DHMNedboer/dhm_wcs/1.0.0/WCS'
#: LERC with an error ≤ 5 mm: the sources come in steps of 1 cm, so nothing is lost
HEIGHT = dict(driver='GTiff', tiled=True, blockxsize=512, blockysize=512, compress='LERC_ZSTD', max_z_error=0.005)
T0 = time.time()


def log(*a):
    print(f'[{time.time() - T0:6.0f} s]', *a, flush=True)


def utm_box(a):
    """E0, N0, E1, N1 of the hero box + margin."""
    from pyproj import Transformer
    w, s, e, n = map(float, a.bbox_lonlat())
    b = Transformer.from_crs(4326, a.epsg, always_xy=True).transform_bounds(w, s, e, n, densify_pts=50)
    return b[0] - MARGIN, b[1] - MARGIN, b[2] + MARGIN, b[3] + MARGIN


def km_tiles(a):
    e0, n0, e1, n1 = utm_box(a)
    return [(x, y) for x in range(int(e0 // 1000), int(e1 // 1000) + 1) for y in range(int(n0 // 1000), int(n1 // 1000) + 1)]


def write_vrt(path: Path, files):
    """A VRT over north-up tiles of one grid (relative paths, so the cache can move)."""
    import rasterio
    info = []
    for f in sorted(files):
        with rasterio.open(f) as d:
            info.append((Path(f).relative_to(path.parent), d.bounds, d.width, d.height, d.block_shapes[0]))
            res, crs, dtype, nodata = d.res[0], d.crs, d.dtypes[0], d.nodata
    w, n = min(i[1].left for i in info), max(i[1].top for i in info)
    e, s = max(i[1].right for i in info), min(i[1].bottom for i in info)
    kind = {'float32': 'Float32', 'uint8': 'Byte', 'int16': 'Int16', 'uint16': 'UInt16'}[dtype]
    out = [f'<VRTDataset rasterXSize="{round((e - w) / res)}" rasterYSize="{round((n - s) / res)}">',
           f'<SRS>{crs.to_string()}</SRS><GeoTransform>{w}, {res}, 0, {n}, 0, {-res}</GeoTransform>',
           f'<VRTRasterBand dataType="{kind}" band="1">' + (f'<NoDataValue>{nodata}</NoDataValue>' if nodata is not None else '')]
    for name, b, cw, ch, (bh, bw) in info:
        out.append(
            f'<ComplexSource><SourceFilename relativeToVRT="1">{name}</SourceFilename><SourceBand>1</SourceBand>'
            f'<SourceProperties RasterXSize="{cw}" RasterYSize="{ch}" DataType="{kind}" BlockXSize="{bw}" BlockYSize="{bh}"/>'
            f'<SrcRect xOff="0" yOff="0" xSize="{cw}" ySize="{ch}"/><DstRect xOff="{round((b.left - w) / res)}" '
            f'yOff="{round((n - b.top) / res)}" xSize="{cw}" ySize="{ch}"/>'
            + (f'<NODATA>{nodata}</NODATA>' if nodata is not None else '') + '</ComplexSource>')
    path.write_text('\n'.join(out) + '\n</VRTRasterBand></VRTDataset>\n')


# ---------------------------------------------------------------------------------------------------- Denmark

def daf_list():
    """Names of the current files, from the Datafordeler list (≈ 6 MB per page; cached for all runs)."""
    path = config.CACHE / 'datafordeler_files.json'
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)

        def page(i):
            for t in range(5):
                try:
                    r = _session.get(DAF + 'GetAvailableFileDownloads', params={'pageNumber': i, 'apikey': config.datafordeler_key()}, timeout=180)
                    if r.status_code == 200:
                        d = r.json()
                        return d if isinstance(d, list) else next((v for v in d.values() if isinstance(v, list)), [])
                    if r.status_code in (400, 404):  # past the last page
                        return []
                except OSError:
                    pass
                time.sleep(2 * 2**t)
            raise RuntimeError(f'Datafordeler file list: page {i} failed')

        with ThreadPoolExecutor(4) as ex:
            rows = [f['fileName'] for p in ex.map(page, range(1, 16)) for f in p]
        rows = sorted(n for n in rows if n.startswith(('GEODKV_V4', 'BBR_V4', 'DHMOprindelse_V4')))
        if not rows:
            raise RuntimeError('the Datafordeler file list is empty')
        path.write_text(json.dumps(rows))
    return json.loads(path.read_text())


def daf_file(pattern: str, dest_dir: Path) -> Path:
    """Downloads and unpacks the newest file whose name matches; returns the unpacked file."""
    names = [n for n in daf_list() if re.fullmatch(pattern, n)]
    if not names:
        raise RuntimeError(f'no Datafordeler file matches {pattern}')
    name = max(names, key=lambda n: int(re.search(r'_(\d+)\.zip$', n)[1]))
    z = fetch(DAF + 'GetFile', dest_dir / name, {'Filename': name, 'apikey': config.datafordeler_key()})
    with zipfile.ZipFile(z) as f:
        inner = [i for i in f.namelist() if i.lower().endswith(('.gpkg', '.csv'))]
        out = dest_dir / Path(inner[0]).name
        with f.open(inner[0]) as src, open(out, 'wb') as dst:
            shutil.copyfileobj(src, dst, 1 << 20)
    z.unlink()
    return out


def dhm_request(cov, e, n, w, h, res, dest):
    return fetch(WCS, dest, dict(service='WCS', version='1.0.0', request='GetCoverage', coverage=cov, crs='EPSG:25832',
                                 bbox=f'{e},{n},{e + w},{n + h}', width=round(w / res), height=round(h / res), format='GTiff',
                                 interpolation='nearest neighbor' if res != 0.8 else 'bilinear',  # 0.8 m: exact mean of four cells
                                 apikey=config.datafordeler_key()), timeout=400)


DHM = {'dtm': 'dhm_terraen', 'dsm': 'dhm_overflade'}


def fanoe_dhm2(a):
    """2 m over the whole box (the server picks the nearest 0.4 m cell)."""
    import rasterio
    from rasterio.merge import merge
    km = km_tiles(a)
    x0, x1, y0, y1 = min(k[0] for k in km), max(k[0] for k in km) + 1, min(k[1] for k in km), max(k[1] for k in km) + 1
    tmp = a.cache('dhm2_parts')
    jobs = [(k, x, y, min(3, x1 - x), min(3, y1 - y)) for k in DHM for x in range(x0, x1, 3) for y in range(y0, y1, 3)]
    with ThreadPoolExecutor(8) as ex:
        list(ex.map(lambda j: dhm_request(DHM[j[0]], j[1] * 1000, j[2] * 1000, j[3] * 1000, j[4] * 1000, 2.0,
                                          tmp / f'{j[0]}_{j[1]}_{j[2]}.tif'), jobs))
    for k in DHM:
        out = a.cache() / f'{k}_2m.tif'
        if out.exists():
            continue
        data, tr = merge(sorted(tmp.glob(f'{k}_*.tif')))
        with rasterio.open(out.with_suffix('.part'), 'w', width=data.shape[2], height=data.shape[1], count=1, dtype='float32',
                           crs='EPSG:25832', transform=tr, nodata=-9999, **HEIGHT) as d:
            d.write(clean(data[0]), 1)
            d.build_overviews([2, 4, 8, 16], rasterio.enums.Resampling.average)
        out.with_suffix('.part').rename(out)
        log('fanoe', out.name, data.shape, f'{out.stat().st_size / 1e6:.0f} MB')
    shutil.rmtree(tmp)


def clean(z):
    """Unknown cells → −9999."""
    z = z.astype('float32', copy=True)
    z[~np.isfinite(z) | (z < -100) | (z > 500)] = -9999
    return z


def dhm04_tiles(a):
    """The km tiles worth 0.4 m: some land or a flat that was dry during the flight (the sea is exactly 0 in the DHM). Esbjerg
    counts up to 1–2 km inland (its shore runs along E + N ≈ 6612.6 km); Skallingen in the north-west stays at 2 m."""
    import rasterio
    out = []
    with rasterio.open(a.cache() / 'dtm_2m.tif') as d, rasterio.open(a.cache() / 'dsm_2m.tif') as s:
        for x, y in km_tiles(a):
            if x + y > 6613 or (x < 458 and y > 6147):
                continue
            win = d.window(x * 1000, y * 1000, x * 1000 + 1000, y * 1000 + 1000)
            z, t = d.read(1, window=win), s.read(1, window=win)
            ok = z > -9000
            if ok.any() and ((z[ok] > 0.3).mean() * ok.mean() > 0.002 or (np.abs(np.diff(z, axis=0)) > 0.004).mean() > 0.10 or (t[ok] - z[ok] > 2).any()):
                out.append((x, y))
    return out


#: km tiles that get the terrain itself at 0.4 m: Nordby, Rindby, Fanø Bad and its beach, Sønderho, Pælebjerg, south tip
DHM_FOCUS = {(x + i, y + j) for x, y in ((461, 6144), (460, 6142), (459, 6143), (466, 6133), (462, 6138), (466, 6132)) for i in (-1, 0, 1) for j in (-1, 0, 1)
             if abs(i) + abs(j) < 2}


def fanoe_dhm04(a):
    """The 0.4 m grid as 1 km LERC tiles with overviews: towns first, then the island, then the Esbjerg shore. The service sends raw
    floats (25 MB per tile and layer), so only what a later step can use is requested: no sea; the terrain at 0.4 m in the focus
    zones and 0.8 m (upsampled) elsewhere – the finest height tiles are 1.4 m there; the surface at 0.4 m where Fanø has
    buildings, 0.8 m elsewhere; no surface at all for bare tiles, their DSM is a copy of the terrain."""
    import cv2
    import pyogrio
    import rasterio
    while not ((a.cache() / 'dtm_2m.tif').exists() and (a.cache() / 'dsm_2m.tif').exists()):
        time.sleep(3)
    need, out, tmp = dhm04_tiles(a), a.cache('dhm04'), a.cache('dhm04_parts')

    def save(k, x, y, z):
        f = out / f'{k}_{x}_{y}.tif'
        with rasterio.open(f.with_suffix('.part'), 'w', width=2500, height=2500, count=1, dtype='float32', crs='EPSG:25832',
                           transform=rasterio.transform.from_origin(x * 1000, y * 1000 + 1000, 0.4, 0.4), nodata=-9999, **HEIGHT) as o:
            o.write(z, 1)
            o.build_overviews([2, 4, 8], rasterio.enums.Resampling.average)
        f.with_suffix('.part').rename(f)

    def job(t):
        k, x, y = t
        if (out / f'{k}_{x}_{y}.tif').exists():
            return
        coarse = {}
        for c in DHM:
            with rasterio.open(a.cache() / f'{c}_2m.tif') as d:
                coarse[c] = d.read(1, window=d.window(x * 1000, y * 1000, x * 1000 + 1000, y * 1000 + 1000))
        bare = (coarse['dsm'] - coarse['dtm'] > 0.4).mean() < 0.0005
        if k == 'dsm' and bare:
            return  # copied together with the terrain
        rows, cols = np.nonzero((coarse['dtm'] != 0) | (coarse['dsm'] != 0))
        fine = t[1:] in (DHM_FOCUS if k == 'dtm' else built)
        r0, r1 = max(0, rows.min() // 20 * 20 - 20), min(500, rows.max() // 20 * 20 + 40)  # 2 m cells, steps of 40 m
        c0, c1 = max(0, cols.min() // 20 * 20 - 20), min(500, cols.max() // 20 * 20 + 40)
        part = dhm_request(DHM[k], x * 1000 + c0 * 2, y * 1000 + 1000 - r1 * 2, (c1 - c0) * 2, (r1 - r0) * 2, 0.4 if fine else 0.8,
                           tmp / f'{k}_{x}_{y}_{r0}_{r1}_{c0}_{c1}_{fine:d}.tif')
        z = np.zeros((2500, 2500), 'float32')  # the DHM holds 0 for the sea
        with rasterio.open(part) as d:
            v = clean(d.read(1))
        z[r0 * 5:r1 * 5, c0 * 5:c1 * 5] = v if fine else cv2.resize(v, None, fx=2, fy=2, interpolation=cv2.INTER_LINEAR)
        save(k, x, y, z)
        if bare:
            save('dsm', x, y, z)
        part.unlink()

    def vrts():
        for k in DHM:
            write_vrt(a.cache() / f'{k}_04.vrt', [f for x, y in need if (f := out / f'{k}_{x}_{y}.tif').exists()])

    prio = [(461, 6144), (466, 6134), (459, 6143), (466, 6133), (460, 6141), (462, 6138)]
    island = [t for t in need if sum(t) <= 6610 and t[1] < 6148]
    while not (a.cache() / 'geodanmark.gpkg').exists():
        time.sleep(3)
    houses = pyogrio.read_dataframe(a.cache() / 'geodanmark.gpkg', layer='Bygning', columns=['kommune'], where="kommune = '0563'").geometry.centroid
    n = {}
    for t in zip((houses.x // 1000).astype(int), (houses.y // 1000).astype(int)):
        n[t] = n.get(t, 0) + 1
    built = DHM_FOCUS | {t for t, c in n.items() if c >= 5}
    log('fanoe 0.4 m:', len(need), 'of', len(km_tiles(a)), 'km tiles,', len(island), 'on the island')
    for name, tiles in (('island', island), ('all', need)):
        order = sorted(tiles, key=lambda t: min(abs(t[0] - p[0]) + abs(t[1] - p[1]) for p in prio))
        with ThreadPoolExecutor(8) as ex:
            list(ex.map(job, [(k, *t) for t in order for k in DHM]))
        vrts()
        log('fanoe 0.4 m', name, 'done')
    shutil.rmtree(tmp)


GEODK_SKIP = {'Fotoindex'}  # flight index of the aerial photos, 10–50 MB


def fanoe_geodk(a):
    """All GeoDanmark object types of Fanø, plus Esbjerg and Varde (Skallingen) inside the box, one layer per type."""
    import geopandas as gpd
    import pandas as pd
    import pyogrio
    from shapely.geometry import box
    out = a.cache() / 'geodanmark.gpkg'
    if out.exists():
        return
    b, tmp = utm_box(a), a.cache('geodk_parts')
    pat = re.compile(r'GEODKV_V4_([A-Za-z]+)_(0563|0561|0573)_TotalDownload_gpkg_Current_\d+\.zip')
    todo = sorted({m.groups() for m in map(pat.fullmatch, daf_list()) if m and m[1] not in GEODK_SKIP}, key=lambda t: (t[1] != '0563', t))

    def one(t):
        f = tmp / f'{t[0]}_{t[1]}.done'
        if f.exists():
            return
        d = tmp / f'{t[0]}_{t[1]}'
        d.mkdir(exist_ok=True)
        g = daf_file(rf'GEODKV_V4_{t[0]}_{t[1]}_TotalDownload_gpkg_Current_\d+\.zip', d)
        layer = pyogrio.list_layers(g)[0][0]
        df = pyogrio.read_dataframe(g, layer=layer, bbox=b)
        if len(df):
            df['kommune'] = t[1]
            df.to_pickle(f.with_suffix('.pkl'))
        f.touch()
        shutil.rmtree(d)

    with ThreadPoolExecutor(8) as ex:
        list(ex.map(one, todo))
    part = out.with_suffix('.part.gpkg')
    part.unlink(missing_ok=True)
    for kind in sorted({t[0] for t in todo}):
        fs = sorted(tmp.glob(f'{kind}_0*.pkl'))
        if not fs:
            continue
        df = pd.concat([pd.read_pickle(f) for f in fs])
        key = next((c for c in df.columns if c.lower().replace('_', '') == 'idlokalid'), None)
        if key:
            df = df.drop_duplicates(key)
        df = df[df.intersects(box(*b))]
        if len(df):
            gpd.GeoDataFrame(df, crs=25832).to_file(part, layer=kind, driver='GPKG', engine='pyogrio')
    part.rename(out)
    shutil.rmtree(tmp)
    log('fanoe geodanmark.gpkg', len(pyogrio.list_layers(out)), 'layers', f'{out.stat().st_size / 1e6:.0f} MB')


def fanoe_bbr(a):
    d = a.cache('bbr')
    for kind, k in (('Bygning', '0563'), ('Etage', '0563'), ('Bygning', '0561'), ('Enhed', '0563'), ('TekniskAnlæg', '0563')):
        out = d / f'BBR_V4_{kind.replace("æ", "ae")}_{k}.csv'
        if not out.exists():
            daf_file(rf'BBR_V4_{kind}_{k}_TotalDownload_csv_Current_\d+\.zip', a.cache('bbr', 'tmp', f'{kind}{k}')).rename(out)
    shutil.rmtree(d / 'tmp', ignore_errors=True)
    if not (d / 'codes.json').exists():
        codes = {}
        for col, name in (('byg021BygningensAnvendelse', 'BygAnvendelse'), ('byg032YdervæggensMateriale', 'YdervaeggenesMateriale'),
                          ('byg033Tagdækningsmateriale', 'Tagdaekningsmateriale'), ('byg055AfvigendeEtager', 'AfvigendeEtager'), ('byg070Fredning', 'Fredning'),
                          ('byg056Varmeinstallation', 'BygVarmeinstallation'), ('eta025Etagetype', 'EtageType'), ('status', 'Livscyklus'),
                          ('tek020Klassifikation', 'Klassifikation')):
            r = _session.get(f'https://teknik.bbr.dk/kodelister/0/1/0/{name}', timeout=60)
            r.raise_for_status()
            r.encoding = 'utf-8'
            cells = [html.unescape(t) for t in re.findall(r'>([^<]*?\d+ - [^<]+)<', r.text)]
            codes[col] = {m[1]: ' '.join(m[2].split()) for c in cells if (m := re.fullmatch(r'\s*(\d+) - (.+?)\s*', c, re.S))}
        (d / 'codes.json').write_text(json.dumps(codes, ensure_ascii=False, indent=1))
    log('fanoe BBR done')


def fanoe_origin(a):
    import pyogrio
    from shapely.geometry import box
    out = a.cache() / 'dhm_origin.gpkg'
    if out.exists():
        return
    part = out.with_suffix('.part.gpkg')
    part.unlink(missing_ok=True)
    for kind in ('Punktoprindelse', 'KorrektionEgne'):
        g = daf_file(rf'DHMOprindelse_V4_{kind}_TotalDownload_gpkg_Current_\d+\.zip', a.cache('origin_parts'))
        df = pyogrio.read_dataframe(g, bbox=utm_box(a))
        log('fanoe origin', kind, len(df))
        if len(df):
            df[df.intersects(box(*utm_box(a)))].to_file(part, layer=kind, driver='GPKG', engine='pyogrio')
    part.rename(out)
    shutil.rmtree(a.cache() / 'origin_parts')


def fanoe_bathy(a):
    fetch('https://ows.emodnet-bathymetry.eu/wcs', a.cache() / 'bathy_emodnet.tif', params=[
        ('service', 'WCS'), ('version', '2.0.1'), ('request', 'GetCoverage'), ('coverageId', 'emodnet__mean'), ('format', 'image/tiff'),
        ('subset', 'Lat(54.9,55.9)'), ('subset', 'Long(7.6,8.9)')])
    for g in ('dk_sdfi_dvr90_2023', 'dk_sdfi_dklat_2023', 'dk_sdfi_dkmsl_2023'):  # ellipsoidal height of DVR90, LAT, mean sea level
        fetch(f'https://cdn.proj.org/{g}.tif', a.cache('geoid') / f'{g}.tif')
    import rasterio
    from rasterio.warp import Resampling, reproject
    raw = a.cache() / 'bathy_intertidal.tif'
    if not raw.exists():
        name = '1528_IB_Danske_Vadden_2020_64'
        z = fetch(f'https://downloads.emodnet-bathymetry.eu/high_resolution/{name}.emo.zip', a.cache('bathy_parts') / 'i.zip')
        with zipfile.ZipFile(z) as f:
            (z.parent / 'i.nc').write_bytes(f.read(f'{name}.nc'))
        with rasterio.open(f'netcdf:{z.parent / "i.nc"}:elevation') as d:
            with rasterio.open(raw, 'w', driver='GTiff', width=d.width, height=d.height, count=1, dtype='float32', crs='EPSG:4326',
                               transform=d.transform, nodata=np.nan, compress='DEFLATE', predictor=3) as o:
                o.write(d.read(1).astype('float32'), 1)
        shutil.rmtree(z.parent)
    # both in the terrain's own system: 20 m UTM grid, DVR90. H = height above LAT + (LAT − DVR90 above the ellipsoid, ≈ −1.3 m)
    b = [round(v / 20) * 20 for v in utm_box(a)]
    w, h = (b[2] - b[0]) // 20, (b[3] - b[1]) // 20
    tr = rasterio.transform.from_origin(b[0], b[3], 20, 20)

    def grid(f, how):
        out = np.full((h, w), np.nan, 'float32')
        with rasterio.open(f) as d:
            reproject(d.read(1).astype('float32'), out, src_transform=d.transform, src_crs='EPSG:4326', src_nodata=np.nan, dst_transform=tr,
                      dst_crs=a.epsg, dst_nodata=np.nan, resampling=how)
        return out

    shift = grid(a.cache('geoid') / 'dk_sdfi_dklat_2023.tif', Resampling.bilinear) - grid(a.cache('geoid') / 'dk_sdfi_dvr90_2023.tif', Resampling.bilinear)
    for src, dst, how in (('bathy_emodnet', 'seabed_emodnet_dvr90', Resampling.cubic_spline), ('bathy_intertidal', 'seabed_intertidal_dvr90', Resampling.bilinear)):
        with rasterio.open(a.cache() / f'{dst}.tif', 'w', driver='GTiff', width=w, height=h, count=1, dtype='float32', crs=f'EPSG:{a.epsg}',
                           transform=tr, nodata=np.nan, compress='DEFLATE', predictor=3) as o:
            o.write(grid(a.cache() / f'{src}.tif', how) + shift, 1)
    log('fanoe bathymetry done; LAT − DVR90', f'{np.nanmin(shift):.2f}…{np.nanmax(shift):.2f} m')


def fanoe_nature(a):
    import geopandas as gpd
    out = a.cache() / 'nature_types.gpkg'
    if out.exists():
        return
    b = utm_box(a)
    f = fetch('https://arealeditering-dist-geo.miljoeportal.dk/geoserver/ows', a.cache('nature_parts') / 'n.json', params=dict(
        service='WFS', version='1.1.0', request='GetFeature', typeName='dai:bes_naturtyper', srsName='EPSG:25832',
        bbox=','.join(f'{v:.0f}' for v in b) + ',EPSG:25832', outputFormat='application/json'))
    df = gpd.read_file(f)[['Natyp_kode', 'Natyp_navn', 'Status', 'geometry']].set_crs(25832, allow_override=True)
    df.to_file(out, layer='bes_naturtyper', driver='GPKG', engine='pyogrio')
    shutil.rmtree(f.parent)
    log('fanoe nature types', len(df))


# ---------------------------------------------------------------------------------------------------- Germany

def nrw_index(folder):
    r = _session.get(f'{NRW}{folder}/index.json', timeout=120)
    r.raise_for_status()
    return [f['name'] for d in r.json()['datasets'] for f in d['files']]


def luebbecke_dgm(a):
    """DGM1, DOM1, nDOM50: newest year of every km tile, recompressed. The nDOM comes uncompressed (16 MB per tile, 2.8 GB for the
    box), so it is loaded around the focus zones only; the other tiles are filled with DOM1 − DGM1 (`…_from_dom1.tif`)."""
    import cv2
    import rasterio
    km = set(km_tiles(a))
    # old town, Reineberg, Wurzelbrink, Gehlenbeck, canal port, Großes Torfmoor, Babilonie
    focus = [(474, 5794), (474, 5793), (473, 5792), (476, 5795), (473, 5797), (479, 5796), (471, 5791)]
    for name, folder in (('dgm1', 'geobasis/hm/dgm1_tiff/dgm1_tiff'), ('dom1', 'geobasis/hm/dom1_tiff/dom1_tiff'),
                         ('ndom50', 'geobasis/hm/ndom50_tiff/ndom50_tiff')):
        vrt = a.cache() / f'{name}.vrt'
        if vrt.exists():
            continue
        best = {}
        for f in nrw_index(folder):
            m = re.fullmatch(rf'{name}_32_?(\d{{3}})_(\d{{4}})_1_nw_(\d{{4}})\.tif', f)
            if m and (int(m[1]), int(m[2])) in km:
                k = int(m[1]), int(m[2])
                best[k] = max(best.get(k, ('0', '')), (m[3], f))
        d = a.cache('hm', name)

        def one(k):
            out = d / best[k][1]
            if out.exists():
                return
            raw = fetch(f'{NRW}{folder}/{best[k][1]}', d / (best[k][1] + '.raw'))
            with rasterio.open(raw) as r:
                z = r.read(1)
                prof = dict(width=r.width, height=r.height, count=1, dtype=r.dtypes[0], crs='EPSG:25832', transform=r.transform, nodata=r.nodata)
            with rasterio.open(out.with_suffix('.part'), 'w', **prof, **{**HEIGHT, 'max_z_error': 0.02 if name == 'ndom50' else 0.005}) as o:
                o.write(z, 1)
                o.build_overviews([2, 4, 8], rasterio.enums.Resampling.average)
            out.with_suffix('.part').rename(out)
            raw.unlink()

        def far(k):
            return min(abs(k[0] - f[0]) + abs(k[1] - f[1]) for f in focus)

        order = sorted((k for k in best if name != 'ndom50' or far(k) <= 1), key=far)
        with ThreadPoolExecutor(8) as ex:
            list(ex.map(one, order))
        files = [f for k in best if (f := d / best[k][1]).exists()]
        if name == 'ndom50':
            for x, y in best:
                if (d / best[x, y][1]).exists():
                    continue
                f = d / f'ndom50_32{x}_{y}_from_dom1.tif'
                files.append(f)
                if f.exists():
                    continue
                z = []
                for v in ('dom1', 'dgm1'):  # bilinear needs a margin, or the tile edges show
                    with rasterio.open(a.cache() / f'{v}.vrt') as r:
                        z.append(r.read(1, window=r.window(x * 1000 - 2, y * 1000 - 2, x * 1000 + 1002, y * 1000 + 1002), boundless=True, fill_value=-9999))
                h = np.where((z[0] > -9000) & (z[1] > -9000), z[0] - z[1], 0).astype('float32')
                h = cv2.resize(h, None, fx=2, fy=2, interpolation=cv2.INTER_LINEAR)[4:-4, 4:-4]
                with rasterio.open(f, 'w', width=2000, height=2000, count=1, dtype='float32', crs='EPSG:25832', nodata=-9999,
                                   transform=rasterio.transform.from_origin(x * 1000, y * 1000 + 1000, .5, .5), **{**HEIGHT, 'max_z_error': 0.02}) as o:
                    o.write(h, 1)
                    o.build_overviews([2, 4, 8], rasterio.enums.Resampling.average)
        write_vrt(vrt, files)
        log('luebbecke', name, len(best), 'of', len(km), 'tiles, loaded', sum('from' not in f.name for f in files), 'years', sorted({v[0] for v in best.values()}))


def luebbecke_lod2(a):
    d, folder = a.cache('lod2'), 'geobasis/3dg/lod2_gml/lod2_gml'
    have = set(nrw_index(folder))
    names = [n for x, y in km_tiles(a) if (n := f'LoD2_32_{x}_{y}_1_NW.gml') in have]
    fetch_all([(f'{NRW}{folder}/{n}', d / n) for n in names], 8)
    log('luebbecke LoD2', len(names), 'tiles')


def fetch_big(url, dest: Path, parts=8):
    """One big file in byte ranges (the server gives every connection ≈ 150 kB/s)."""
    if dest.exists():
        return dest
    size = int(_session.head(url, timeout=60).headers['Content-Length'])
    tmp = dest.with_name(f'{dest.stem}.ranges')
    tmp.touch()

    def one(i):
        a, b = size * i // parts, size * (i + 1) // parts
        for t in range(30):
            try:
                with _session.get(url, headers={'Range': f'bytes={a}-{b - 1}'}, timeout=60, stream=True) as r:
                    if r.status_code != 206:
                        raise OSError(r.status_code)
                    with open(tmp, 'r+b') as f:
                        f.seek(a)
                        for c in r.iter_content(1 << 18):
                            f.write(c)
                            a += len(c)
                if a == b:
                    return
            except OSError:
                time.sleep(2 + t)
        raise RuntimeError(f'{url}: range {i} incomplete')

    with ThreadPoolExecutor(parts) as ex:
        list(ex.map(one, range(parts)))
    if tmp.stat().st_size != size:
        raise RuntimeError(f'{url}: wrong size')
    tmp.rename(dest)
    return dest


def zip_vectors(z: Path):
    """GDAL paths of the vector files in an archive."""
    with zipfile.ZipFile(z) as f:
        return [f'/vsizip/{z}/{n}' for n in f.namelist() if n.lower().endswith(('.shp', '.gpkg'))]


def clip_archive(a, folder, name, out: Path, layer_names=None):
    """Downloads a district-wide archive, keeps what touches the box, deletes the archive."""
    import pyogrio
    from shapely.geometry import box
    if out.exists():
        return
    b = utm_box(a)
    z = fetch_big(f'{NRW}{folder}/{quote(name)}', a.cache('big') / name)
    log('luebbecke', name, f'{z.stat().st_size / 1e6:.0f} MB')
    part = out.with_name(f'{out.stem}.part.gpkg')
    part.unlink(missing_ok=True)
    unpacked = a.cache('big', out.stem)
    for v in zip_vectors(z):
        if v.lower().endswith('.gpkg'):  # SQLite inside a zip is slow
            with zipfile.ZipFile(z) as f:
                inner = v.split('.zip/', 1)[1]
                with f.open(inner) as src, open(unpacked / Path(inner).name, 'wb') as dst:
                    shutil.copyfileobj(src, dst, 1 << 22)
            v = unpacked / Path(inner).name
        for layer, geom in pyogrio.list_layers(v):
            if geom is None:
                continue
            df = pyogrio.read_dataframe(v, layer=layer, bbox=b)
            df = df[df.intersects(box(*b))]
            log('luebbecke', out.name, layer, len(df))
            if len(df):
                df.to_crs(25832).to_file(part, layer=(layer_names or {}).get(layer, layer), driver='GPKG', engine='pyogrio')
    part.rename(out)
    shutil.rmtree(unpacked)
    z.unlink()


def luebbecke_alkis(a):
    folder = 'geobasis/lk/akt/gru_vereinfacht_gpkg'
    name = next(n for n in nrw_index(folder) if '05770000' in n)
    clip_archive(a, folder, name, a.cache() / 'alkis.gpkg')


def nrw_features(a, api, collection):
    """All features of an OGC API collection inside the box."""
    import geopandas as gpd
    import pandas as pd
    w, s, e, n = map(float, a.bbox_lonlat())
    pages, steps = [], 4
    for i in range(steps):  # strips, so that no page reaches the limit of 10 000
        r = _session.get(f'https://ogc-api.nrw.de/{api}/v1/collections/{collection}/items', timeout=300, params={
            'f': 'json', 'limit': 10000, 'crs': 'http://www.opengis.net/def/crs/EPSG/0/25832',
            'bbox': f'{w + (e - w) * i / steps - .005:.5f},{s - .003:.5f},{w + (e - w) * (i + 1) / steps + .005:.5f},{n + .003:.5f}'})
        r.raise_for_status()
        fs = r.json()['features']
        if len(fs) >= 10000:
            raise RuntimeError(f'{api}: more than one page')
        for f in fs:
            f['properties']['fid_source'] = str(f['id'])
        if fs:
            pages.append(gpd.GeoDataFrame.from_features(fs, crs=25832))
    df = pd.concat(pages).drop_duplicates('fid_source')
    return df.drop(columns=[c for c in df.columns if c.endswith('.href')])


def luebbecke_fields(a):
    """Crops per field and declared landscape elements of the current year, landscape element register (all LWK NRW)."""
    out = a.cache() / 'fields.gpkg'
    if out.exists():
        return
    part = out.with_name('fields.part.gpkg')
    part.unlink(missing_ok=True)
    for layer, api, coll in (('tschlag', 'inspire-lu-ts', 'existinglanduseobject'), ('landscape_declared', 'inspire-lu-ble', 'existinglanduseobject'),
                             ('landscape_elements', 'inspire-lc-le', 'landcoverunit')):
        df = nrw_features(a, api, coll)
        df.to_file(part, layer=layer, driver='GPKG', engine='pyogrio')
        log('luebbecke', layer, len(df))
    part.rename(out)


def luebbecke_forest(a):
    import rasterio
    folder = 'umwelt_klima/wald_forst/fernerkundung'
    out, b = a.cache() / 'tree_species.tif', utm_box(a)
    if not out.exists():
        z = fetch_big(f'{NRW}{folder}/baumartenklassifikation_nrw_EPSG25832_TIFF.zip', a.cache('big') / 'baumarten.zip')
        with zipfile.ZipFile(z) as f:
            names = f.namelist()
        log('luebbecke tree species archive:', names)
        with rasterio.open(f'/vsizip/{z}/' + next(n for n in names if n.lower().endswith('.tif'))) as d:
            win = d.window(*b).round_offsets().round_lengths()
            prof = dict(driver='GTiff', width=int(win.width), height=int(win.height), count=1, dtype=d.dtypes[0], crs=d.crs,
                        transform=d.window_transform(win), nodata=d.nodata, compress='DEFLATE')
            with rasterio.open(out, 'w', **prof) as o:
                o.write(d.read(1, window=win), 1)
                try:
                    o.write_colormap(1, d.colormap(1))
                except ValueError:
                    pass
        for n in names:  # legends and descriptions are small
            if not n.lower().endswith(('.tif', '/', '.ovr')):
                with zipfile.ZipFile(z) as f:
                    (a.cache('doc') / Path(n).name).write_bytes(f.read(n))
        z.unlink()
    clip_archive(a, folder, 'vitalitaetsabnahme_nadelwald_201706-202508_EPSG25832_Shape.zip', a.cache() / 'forest_loss.gpkg')


#: class id → name and map colour of the WMS (AdV land cover classes; bedrock, sea and ice do not occur in NRW)
LANDCOVER = {1: ('building', (255, 99, 133)), 2: ('sealed', (231, 231, 231)), 4: ('loose_material', (204, 210, 165)),
             5: ('grass', (202, 242, 77)), 6: ('reed', (0, 217, 181)), 7: ('crops_tall_herbs', (255, 255, 168)),
             8: ('trees_deciduous', (0, 220, 0)), 9: ('trees_conifer', (68, 150, 0)), 10: ('woody_mixed', (139, 199, 101)),
             11: ('shrubs', (150, 190, 0)), 13: ('water_flowing', (0, 190, 255)), 14: ('water_standing', (92, 214, 255))}


def luebbecke_landcover(a):
    """Land cover as a 1 m class raster read back from the map service (the GeoPackage is 734 MB for
    the whole district; the service draws nothing below ≈ 0.6 m per pixel).
    Pixels in an exact class colour count; outlines, symbol dots and blended edges take the nearest such pixel."""
    import io

    import rasterio
    from PIL import Image
    from scipy.ndimage import distance_transform_edt
    out = a.cache() / 'landcover_1m.tif'
    if out.exists():
        return
    ids = np.array(list(LANDCOVER))
    pal = np.array([LANDCOVER[i][1] for i in LANDCOVER], float)
    b = [int(v // 1000) * 1000 for v in utm_box(a)[:2]] + [int(v // 1000 + 1) * 1000 for v in utm_box(a)[2:]]
    w, h = b[2] - b[0], b[3] - b[1]
    size, pad = 2000, 64
    grid = np.zeros((h, w), 'uint8')

    def one(t):
        x, y = t
        e0, n1, s = b[0] + x - pad, b[3] - y + pad, size + 2 * pad
        for i in range(8):
            try:
                r = _session.get('https://www.wms.nrw.de/geobasis/wms_nw_landbedeckung', timeout=180, params=dict(
                    service='WMS', version='1.3.0', request='GetMap', layers='nw_landbedeckung', styles='', crs='EPSG:25832',
                    bbox=f'{e0},{n1 - s},{e0 + s},{n1}', width=s, height=s, format='image/png'))
                if r.status_code == 200 and r.headers['content-type'].startswith('image/png'):
                    break
            except OSError:
                pass
            time.sleep(2 * 2**min(i, 4))
        else:
            raise RuntimeError('land cover map service failed')
        im = np.asarray(Image.open(io.BytesIO(r.content)).convert('RGB'), float)
        d2 = np.stack([((im - p) ** 2).sum(-1) for p in pal])
        k, known = d2.argmin(0), d2.min(0) <= 27
        near = distance_transform_edt(~known, return_distances=False, return_indices=True)
        part = ids[k][tuple(near)][pad:-pad, pad:-pad]
        grid[y:y + size, x:x + size] = part[:h - y, :w - x]
        return known.mean()

    with ThreadPoolExecutor(4) as ex:
        known = list(ex.map(one, [(x, y) for y in range(0, h, size) for x in range(0, w, size)]))
    with rasterio.open(out, 'w', driver='GTiff', width=w, height=h, count=1, dtype='uint8', crs='EPSG:25832', nodata=0, tiled=True, compress='ZSTD',
                       transform=rasterio.transform.from_origin(b[0], b[3], 1, 1)) as d:
        d.write(grid, 1)
        d.update_tags(classes=json.dumps({i: v[0] for i, v in LANDCOVER.items()}))
    share = np.bincount(grid.ravel(), minlength=15) / grid.size
    log('luebbecke land cover, exact pixels', f'{np.mean(known):.2f}', {LANDCOVER[i][0]: round(float(share[i]), 4) for i in LANDCOVER})


# ---------------------------------------------------------------------------------------------------- OpenStreetMap

OVERPASS = ['https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
            'https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
OSM_KEYS = ('name building highway surface lanes width oneway bridge tunnel layer landuse natural water waterway leisure amenity shop tourism '
            'historic man_made barrier railway power aeroway sport species genus leaf_type leaf_cycle height building:levels building:material '
            'building:colour roof:shape roof:material roof:colour addr:street addr:housenumber smoothness tracktype cycleway sidewalk lit '
            'wetland crop place seamark:type').split()


def osm(a):
    import osmium
    d, w, s, e, n = a.cache(), *map(float, a.bbox_lonlat())
    pbf = d / 'osm.osm.pbf'
    b = f'({s - .004:.5f},{w - .006:.5f},{n + .004:.5f},{e + .006:.5f})'
    # every node and way in the box; multipolygons with all their ways; other relations (routes, …) as members only
    q = (f'[out:xml][timeout:300][maxsize:1073741824];(node{b};way{b};)->.a;relation{b}[type=multipolygon]->.m;relation{b}->.r;way(r.m)->.mw;'
         '(node.a;node(w.a);node(w.mw););out body qt;(way.a;way.mw;);out body qt;.r out body qt;')
    if not pbf.exists():
        xml = d / 'osm.xml'
        for attempt in range(12):
            url = OVERPASS[attempt % len(OVERPASS)]
            try:
                with _session.post(url, data={'data': q}, headers={'Accept': '*/*'}, timeout=400, stream=True) as r:
                    if r.status_code == 200:
                        with open(xml, 'wb') as f:
                            for c in r.iter_content(1 << 20):
                                f.write(c)
                        with open(xml, 'rb') as f:
                            f.seek(max(0, xml.stat().st_size - 400))
                            tail = f.read()
                        if tail.rstrip().endswith(b'</osm>') and b'<remark>' not in tail:
                            break
                        log(a.id, 'Overpass answer incomplete:', tail[-200:])
                    else:
                        log(a.id, 'Overpass', url.split('/')[2], r.status_code)
            except OSError as err:
                log(a.id, 'Overpass', url.split('/')[2], type(err).__name__)
            time.sleep(8)
        else:
            raise RuntimeError('no Overpass server answered')
        log(a.id, 'OSM from', url.split('/')[2], f'{xml.stat().st_size / 1e6:.0f} MB', re.search(rb'osm_base="([^"]+)', xml.read_bytes()[:2000]))
        part = d / 'osm.part.osm.pbf'
        part.unlink(missing_ok=True)
        with osmium.SimpleWriter(str(part)) as wr:
            merge = osmium.MergeInputReader()  # sorts by type and id, drops the doubles
            merge.add_file(str(xml))
            merge.apply(wr)
        part.rename(pbf)
        xml.unlink()
    osm_layers(a, pbf, d / 'osm.gpkg')


def osm_layers(a, pbf, out):
    """The same data as three ready-to-use layers in the area's UTM: columns = OSM_KEYS (':' → '_') + tags (JSON)."""
    import geopandas as gpd
    import osmium
    import pandas as pd
    import shapely
    if out.exists():
        return
    fab, rows = osmium.geom.WKBFactory(), {'points': [], 'lines': [], 'areas': []}
    for o in osmium.FileProcessor(str(pbf)).with_locations().with_areas():
        tags = dict(o.tags)
        if not tags:
            continue
        try:
            if o.is_node():
                rows['points'].append(('n', o.id, tags, fab.create_point(o)))
            elif o.is_way():
                if not (o.is_closed() and ({'building', 'landuse', 'natural', 'leisure', 'amenity', 'water', 'place'} & tags.keys() or tags.get('area') == 'yes')):
                    rows['lines'].append(('w', o.id, tags, fab.create_linestring(o)))
            elif o.is_area():
                rows['areas'].append(('w' if o.from_way() else 'r', o.orig_id(), tags, fab.create_multipolygon(o)))
        except (RuntimeError, osmium.InvalidLocationError):
            pass  # incomplete geometry at the edge
    part = out.with_name('osm.part.gpkg')
    part.unlink(missing_ok=True)
    for layer, rs in rows.items():
        t = pd.DataFrame({'osm_type': [r[0] for r in rs], 'osm_id': [r[1] for r in rs],
                          **{k.replace(':', '_'): [r[2].get(k) for r in rs] for k in OSM_KEYS},
                          'tags': [json.dumps(r[2], ensure_ascii=False) for r in rs]})
        g = gpd.GeoDataFrame(t, geometry=shapely.from_wkb([r[3] for r in rs]), crs=4326).to_crs(a.epsg)
        g.to_file(part, layer=layer, driver='GPKG', engine='pyogrio')
        log(a.id, 'OSM', layer, len(g))
    part.rename(out)


# ---------------------------------------------------------------------------------------------------- self-check

def check(a):
    """Everything opens, covers the box and holds sensible values."""
    import pyogrio
    import rasterio
    bad, b, root = [], utm_box(a), a.cache()  # 260 m: the chimney of the Esbjerg power station is 250 m high
    rasters = {'fanoe': {'dtm_2m.tif': (-30, 40), 'dsm_2m.tif': (-30, 260), 'dtm_04.vrt': (-30, 40), 'dsm_04.vrt': (-30, 260)},
               'luebbecke': {'dgm1.vrt': (35, 330), 'dom1.vrt': (35, 420), 'ndom50.vrt': (-20, 150)}}[a.id]
    for name, (lo, hi) in rasters.items():
        with rasterio.open(root / name) as d:
            z = d.read(1, out_shape=(d.height // 8, d.width // 8), masked=True).compressed()
            inside = d.bounds.left <= b[0] and d.bounds.bottom <= b[1] and d.bounds.right >= b[2] and d.bounds.top >= b[3]
            log(a.id, name, d.width, d.height, d.res[0], d.nodata, f'{z.min():.2f}…{z.max():.2f}, median {np.median(z):.2f}, valid {z.size * 64 / d.width / d.height:.2f}')
            if not np.isfinite(z).all() or z.min() < lo or z.max() > hi or not (inside or '04' in name):
                bad.append(name)
    for f in sorted(root.glob('*.gpkg')):
        for layer, geom in pyogrio.list_layers(f):
            i = pyogrio.read_info(f, layer=layer)
            log(a.id, f.name, layer, geom, i['features'])
            if not i['features'] or '25832' not in str(i['crs']):
                bad.append(f'{f.name}:{layer}')
    if a.id == 'luebbecke':
        import xml.etree.ElementTree as ET
        n = 0
        for f in sorted((root / 'lod2').glob('*.gml')):
            n += sum(1 for _, e in ET.iterparse(f) if e.tag.endswith('}Building'))
        log(a.id, 'LoD2 buildings', n)
        if n < 10000:
            bad.append('lod2')
    if bad:
        raise SystemExit(f'{a.id}: check failed for {bad}')
    log(a.id, 'check ok')


PARTS = {'fanoe': [('dhm2', fanoe_dhm2), ('geodk', fanoe_geodk), ('bbr', fanoe_bbr), ('osm', osm), ('dhm04', fanoe_dhm04), ('bathy', fanoe_bathy),
                   ('origin', fanoe_origin), ('nature', fanoe_nature)],
         'luebbecke': [('lod2', luebbecke_lod2), ('dgm', luebbecke_dgm), ('alkis', luebbecke_alkis), ('osm', osm), ('fields', luebbecke_fields),
                       ('forest', luebbecke_forest), ('landcover', luebbecke_landcover)]}


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in (*PARTS, 'all'):
        raise SystemExit(__doc__)
    want, failed = sys.argv[2:], []
    jobs = [(config.area(i), n, f) for i in (PARTS if sys.argv[1] == 'all' else [sys.argv[1]]) for n, f in PARTS[i] if not want or n in want]

    def run(j):
        try:
            j[2](j[0])
        except Exception as err:  # one failed source must not stop the others; the text never holds the key (lp.fetch)
            failed.append(f'{j[0].id}/{j[1]}')
            log('FAILED', j[0].id, j[1], type(err).__name__, re.sub(r'(?i)(apikey|token)=[^&\s\'"]+', r'\1=…', str(err))[:600])

    with ThreadPoolExecutor(8) as ex:
        list(ex.map(run, jobs))
    if failed:
        raise SystemExit(f'failed: {failed}')
    if not want or 'check' in want:
        for i in PARTS if sys.argv[1] == 'all' else [sys.argv[1]]:
            check(config.area(i))


if __name__ == '__main__':
    main()
