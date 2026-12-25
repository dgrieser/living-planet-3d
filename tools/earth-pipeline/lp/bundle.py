"""The LPB container: gzip of a JSON header plus named little-endian typed arrays. JS reader: core/bundle.js.

    'LPB1' · u32 header length · header JSON (space-padded to 4) · sections (each 4-byte aligned)
    header = { ...meta, sections: { name: { type, offset, length } } }   offset: bytes from the end of the header
"""
from __future__ import annotations

import gzip
import json
import struct
from pathlib import Path

import numpy as np

TYPES = {'uint8': 'u8', 'int8': 'i8', 'uint16': 'u16', 'int16': 'i16', 'uint32': 'u32', 'int32': 'i32', 'float32': 'f32'}


def write_bundle(path, meta: dict, sections: dict[str, np.ndarray]) -> int:
    body, table, off = [], {}, 0
    for name, arr in sections.items():
        arr = np.ascontiguousarray(arr)
        if arr.dtype.name not in TYPES:
            raise TypeError(f'{name}: dtype {arr.dtype} is not supported')
        raw = arr.astype(arr.dtype.newbyteorder('<')).tobytes()
        table[name] = {'type': TYPES[arr.dtype.name], 'offset': off, 'length': int(arr.size)}
        pad = -len(raw) % 4
        body.append(raw + b'\0' * pad)
        off += len(raw) + pad
    head = json.dumps({**meta, 'sections': table}, separators=(',', ':'), ensure_ascii=False).encode()
    head += b' ' * (-len(head) % 4)
    data = gzip.compress(b'LPB1' + struct.pack('<I', len(head)) + head + b''.join(body), 9, mtime=0)
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + '.part')      # the page may be reading: it sees the old file or the new one, never half of it
    part.write_bytes(data)
    part.replace(path)
    return len(data)


def read_bundle(path):
    """→ (meta, {name: array}) – for tests and later pipeline steps."""
    raw = gzip.decompress(Path(path).read_bytes())
    if raw[:4] != b'LPB1':
        raise ValueError('not an LPB bundle')
    n = struct.unpack('<I', raw[4:8])[0]
    head = json.loads(raw[8:8 + n])
    inv = {v: k for k, v in TYPES.items()}
    out = {}
    for name, s in head.pop('sections').items():
        out[name] = np.frombuffer(raw, np.dtype(inv[s['type']]).newbyteorder('<'), s['length'], 8 + n + s['offset'])
    return head, out
