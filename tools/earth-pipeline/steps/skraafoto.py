"""Bake the local Skråfoto overlay. Run with python -m steps.skraafoto."""
import argparse
import json
import multiprocessing
import resource
import time
from collections import Counter

import cv2
import rasterio

from lp.skraafoto import OUT, atomic, cameras
from lp.survey_ground import bake_tile, tiles
from lp.survey_objects import bake_chunk, chunk_keys


def init_worker():
    cv2.setNumThreads(1)
    # Bound GDAL's block cache independently of the size of the machine.
    rasterio.env.set_gdal_config('GDAL_CACHEMAX', 40 * 1024**2)
    cameras()


def run_task(job):
    fn, key = job
    result = fn(key)
    return key, result, resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024


def run(fn, keys, workers):
    start = time.monotonic()
    peak = 0
    with multiprocessing.get_context('spawn').Pool(workers, initializer=init_worker) as pool:
        for i, (key, result, rss) in enumerate(pool.imap_unordered(run_task, [(fn, k) for k in keys]), 1):
            peak = max(peak, rss)
            if i % 25 == 0 or i == len(keys):
                print(f'{fn.__name__} {i}/{len(keys)} in {time.monotonic()-start:.1f}s, '
                      f'peak worker {peak} MiB', flush=True)
            yield key, result


def publish(chunks):
    totals = Counter()
    buildings, trees, pages = {}, [], []
    for key, result in sorted(chunks.items()):
        stats = result['stats']
        totals.update(stats)
        if stats['trees']:
            trees.append(key)
        if stats['painted'] or stats['fitted']:
            buildings[key] = len(pages)
            pages.extend([f'{key}_{i}', *bounds] for i, bounds in enumerate(result['pages']))
    index = dict(credit='Klimadatastyrelsen, Skråfoto 2025', buildings=buildings, trees=trees,
                 pages=pages, stats=totals)
    atomic(OUT / 'objects.json', json.dumps(index).encode())
    print(len(pages), 'atlas pages,', dict(totals))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workers', type=int, default=3, choices=range(1, 9))
    parser.add_argument('--only', choices=['ground', 'objects'])
    args = parser.parse_args()
    if args.only != 'objects':
        keys = [f'{x}_{y}' for (x, y), ok in run(bake_tile, list(tiles()), args.workers) if ok]
        atomic(OUT / 'ground.json', json.dumps(sorted(keys)).encode())
    if args.only != 'ground':
        publish(dict(run(bake_chunk, chunk_keys(), args.workers)))


if __name__ == '__main__':
    main()
