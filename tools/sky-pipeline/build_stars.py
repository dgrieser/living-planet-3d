#!/usr/bin/env python3
"""Build bright_stars.bin from the Yale Bright Star Catalogue, 5th revised edition.

usage: build_stars.py heasarc_bsc5p.tdat.gz bright_stars.bin

Source: https://heasarc.gsfc.nasa.gov/FTP/heasarc/dbase/tdat_files/heasarc_bsc5p.tdat.gz
        (Hoffleit & Warren 1991, HEASARC copy, positions J2000, epoch 2000)

Output, little-endian, no header, brightest star first, 6 bytes per star:
  uint16  ra     right ascension  = ra  / 65536 * 360 degrees  (0 ... 360, wraps)
  int16   dec    declination      = dec / 32767 * 90 degrees
  uint8   mag    V magnitude      = mag / 25 - 2                (-2 ... 8.2, step 0.04)
  int8    bv     B-V colour index = bv / 50                     (-2.54 ... 2.54)
Quantisation error: at most 10 arcseconds, 0.02 mag, 0.01 in B-V.
"""
import gzip
import re
import sys

import numpy as np

# Mean B-V of the main-sequence and giant spectral classes. Only used for the few
# catalogue rows without a measured colour.
CLASS_BV = {'O': -0.30, 'B': -0.15, 'A': 0.08, 'F': 0.40, 'G': 0.75, 'K': 1.20, 'M': 1.60}


def rows(path):
    columns, data = None, False
    with gzip.open(path, 'rt', encoding='latin-1') as f:
        for line in f:
            if line.startswith('line[1]'):
                columns = line.split('=', 1)[1].split()
            elif line.startswith('<DATA>'):
                data = True
            elif line.startswith('<END>'):
                break
            elif data:
                yield dict(zip(columns, line.rstrip('\n').split('|')))


def main(source, target):
    stars, skipped, guessed = [], 0, 0
    for r in rows(source):
        # 14 HR numbers are novae, clusters or galaxies without a usable magnitude.
        if not r['vmag'] or not r['ra'] or not r['spect_type'].strip():
            skipped += 1
            continue
        if r['bv_color']:
            bv = float(r['bv_color'])
        else:
            guessed += 1
            letter = re.search('[OBAFGKM]', r['spect_type'])
            bv = CLASS_BV[letter.group()] if letter else 0.6
        stars.append((float(r['vmag']), float(r['ra']), float(r['dec']), bv))
    stars.sort()
    mag, ra, dec, bv = np.array(stars).T
    out = np.empty(len(stars), dtype=[('ra', '<u2'), ('dec', '<i2'), ('mag', 'u1'), ('bv', 'i1')])
    out['ra'] = np.round(ra / 360 * 65536).astype(int) % 65536
    out['dec'] = np.round(dec / 90 * 32767)
    out['mag'] = np.clip(np.round((mag + 2) * 25), 0, 255)
    out['bv'] = np.clip(np.round(bv * 50), -127, 127)
    out.tofile(target)
    print(f'{len(out)} stars, {out.nbytes} bytes, V {mag[0]:.2f} ... {mag[-1]:.2f}, '
          f'{skipped} rows skipped, {guessed} colours from the spectral class')


if __name__ == '__main__':
    main(*sys.argv[1:3])
