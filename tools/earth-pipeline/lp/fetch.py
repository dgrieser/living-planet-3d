"""Polite cached downloads. Keys go in through `params` and never reach a log line or a cache file name."""
from __future__ import annotations

import hashlib
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

_session = requests.Session()
_session.headers['User-Agent'] = 'living-planet-earth-pipeline/1.0'
_session.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=32))
SECRET = {'apikey', 'token'}


def fetch(url: str, dest: Path, params: dict | None = None, tries=5, timeout=180, ok404=False) -> Path | None:
    """Downloads once; returns the path (None for a tolerated 404)."""
    dest = Path(dest)
    if dest.exists():
        return dest if dest.stat().st_size else None
    dest.parent.mkdir(parents=True, exist_ok=True)
    tag = hashlib.md5(url.encode()).hexdigest()[:6]
    part = dest.with_name(f'{dest.name}.{tag}.part')
    status = None
    for i in range(tries):
        try:
            with _session.get(url, params=params, timeout=timeout, stream=True) as r:
                status = r.status_code
                if status == 404 and ok404:
                    dest.touch()
                    return None
                if status == 200:
                    with open(part, 'wb') as f:
                        for block in r.iter_content(1 << 20):
                            f.write(block)
                    part.rename(dest)
                    return dest
        except requests.RequestException as err:
            status = type(err).__name__
        time.sleep(1.5 * 2**i)
    raise RuntimeError(f'{url.split("?")[0]}: {status}')  # the query may hold a key


def fetch_all(jobs, workers=12):
    """jobs: iterable of kwargs/tuples for fetch(). Returns results in order."""
    with ThreadPoolExecutor(workers) as ex:
        return list(ex.map(lambda j: fetch(**j) if isinstance(j, dict) else fetch(*j), jobs))
