"""Lossless on-disk storage behind stable report/download URLs."""
from functools import wraps
from concurrent.futures import Future
import gzip
import json
import os
from pathlib import Path
import threading
import uuid
import zlib

PUBLICATION_LOCK = threading.RLock()
COMPRESSED_DOWNLOADS = {'result.json', 'range.json', 'probability.json', 'object-audit.json', 'resource-audit.json', 'cells.csv', 'rock-cells.csv', 'potential-rock-cells.csv'}


def singleflight(function):
    """Concurrent identical reads share work; failures remain retryable."""
    lock, pending = threading.Lock(), {}
    @wraps(function)
    def call(*args, **kwargs):
        key = args, tuple(sorted(kwargs.items()))
        with lock:
            future = pending.get(key)
            owner = future is None
            if owner:
                future = pending[key] = Future()
        if not owner:
            return future.result()
        try:
            value = function(*args, **kwargs)
            future.set_result(value)
            return value
        except BaseException as error:
            future.set_exception(error)
            raise
        finally:
            with lock:
                del pending[key]
    for name in ('cache_clear', 'cache_info', 'cache_parameters'):
        if hasattr(function, name):
            setattr(call, name, getattr(function, name))
    return call


def synchronized(function):
    @wraps(function)
    def call(*args, **kwargs):
        with PUBLICATION_LOCK:
            return function(*args, **kwargs)
    return call


def storage_path(path):
    path = Path(path)
    compressed = path.with_name(path.name+'.gz')
    return compressed if path.suffix != '.gz' and compressed.is_file() else path


def read_bytes(path):
    stored = storage_path(path)
    try:
        data = stored.read_bytes()
    except FileNotFoundError:
        # A writer may have just switched the canonical URL to its other encoding.
        with PUBLICATION_LOCK:
            stored = storage_path(path)
            data = stored.read_bytes()
    return decode_bytes(stored, data)


def decode_bytes(stored, data):
    if stored.suffix != '.gz':
        return data
    try:
        return gzip.decompress(data)
    except (OSError, EOFError, zlib.error) as error:
        raise ValueError('Compressed map data is damaged') from error


def stored_report(path):
    stored = storage_path(path)
    if stored.name == 'result.json' and not stored.is_file():
        packet = stored.parent/'range.json.gz'
        if packet.is_file():
            return packet
    return stored


def expand_range(folder, packet):
    base = read_json(folder/'range-base.json')
    if base['metadata']['sourceSha256'] != packet['parent']:
        raise ValueError('Map range source changed')
    for slot, mask, *values in packet['changes']:
        values = iter(values)
        cell = base['cells'][slot]
        for bit, name in enumerate(packet['fields']):
            if mask & (1 << bit):
                value = next(values)
                if value is None:
                    cell.pop(name, None)
                else:
                    cell[name] = value
    base.update(packet['computed'])
    base['metadata'].update(packet['metadata'])
    for key in packet.get('removedMetadata', ()):
        base['metadata'].pop(key, None)
    base['rendering']['cameraRect'] = packet['cameraRect']
    return base


def read_json(path):
    path = Path(path)
    stored = stored_report(path)
    value = json.loads(read_bytes(stored))
    return expand_range(path.parent, value) if path.name == 'result.json' and stored.name == 'range.json.gz' else value


def atomic_bytes(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name+'.'+uuid.uuid4().hex+'.tmp')
    try:
        temporary.write_bytes(data)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def write_report(path, report, *, compressed=True, on_published=None, compression_level=6):
    path = Path(path)
    plain = path.with_suffix('') if path.suffix == '.gz' else path
    target = plain.with_name(plain.name+'.gz') if compressed else plain
    data = json.dumps(report, ensure_ascii=False, separators=(',', ':')).encode('utf8')
    data = gzip.compress(data, compression_level, mtime=0) if compressed else data
    with PUBLICATION_LOCK:
        atomic_bytes(target, data)
        alternate = plain if compressed else plain.with_name(plain.name+'.gz')
        alternate.unlink(missing_ok=True)
        if on_published is not None:
            on_published(target)
    return target


def compress_downloads(folder):
    for name in COMPRESSED_DOWNLOADS-{'result.json'}:
        path = Path(folder)/name
        with PUBLICATION_LOCK:
            if not path.is_file():
                continue
            with path.open('rb') as stream:
                original = os.fstat(stream.fileno())
                raw = stream.read()
        data = gzip.compress(raw, 6, mtime=0)
        with PUBLICATION_LOCK:
            try:
                current = path.stat()
            except FileNotFoundError:
                continue
            if not os.path.samestat(original, current) or (original.st_size, original.st_mtime_ns) != (current.st_size, current.st_mtime_ns):
                continue
            atomic_bytes(path.with_name(name+'.gz'), data)
            path.unlink()


def accepts_gzip(header):
    encodings = {}
    for entry in header.lower().split(','):
        name, *params = (part.strip() for part in entry.split(';'))
        quality = 1.0
        for param in params:
            if param.strip().startswith('q='):
                try:
                    quality = float(param.strip()[2:])
                except ValueError:
                    quality = 0
        encodings[name] = quality
    return encodings.get('gzip', encodings.get('*', 0)) > 0
