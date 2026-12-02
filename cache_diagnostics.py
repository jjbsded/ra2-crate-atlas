"""Read-only observations of live cache owners. Sampling never refreshes an LRU."""
from collections import OrderedDict
from functools import lru_cache as native_lru_cache
from pathlib import Path
import os
import re
import stat
import sys
import threading
import time
import weakref

_lock = threading.RLock()
_owners = {}
_losses = {}
_disk_lock = threading.Lock()
_disk_sample = None


def watch(name, owner, read):
    """read accepts the owner as its argument so it need not retain it."""
    key = (name, id(owner))
    def forget(ref):
        with _lock:
            if key in _owners and _owners[key][1] is ref:
                _owners.pop(key)
    with _lock:
        if key not in _owners or _owners[key][1]() is not owner:
            try:
                ref = weakref.ref(owner, forget)
            except TypeError:
                return
            _owners[key] = name, ref, read


def evict(name, size=None):
    with _lock:
        n, total = _losses.get(name, (0, 0))
        _losses[name] = n + 1, None if size is None or total is None else total + size


class EntryLRU(OrderedDict):
    def __init__(self, name, limit):
        super().__init__()
        self.name = name
        watch(name, self, lambda m: dict(entries=len(m), entryLimit=limit))

    def popitem(self, last=True):
        item = super().popitem(last)
        evict(self.name)
        return item


def native_rows():
    # Inspect only already-loaded application modules. Calling cache_info never
    # computes a value, marks it used or imports optional game dependencies.
    root = Path(__file__).resolve().parent
    cache_type = type(native_lru_cache()(lambda: None))
    for module in list(sys.modules.values()):
        file = getattr(module, '__file__', None)
        if module is sys.modules[__name__] or not isinstance(file, str) or Path(file).parent != root:
            continue
        for name, fn in list(vars(module).items()):
            native = fn if isinstance(fn, cache_type) else getattr(fn, '__wrapped__', None)
            if not isinstance(native, cache_type) or native.__module__ != module.__name__:
                continue
            info = native.cache_info()
            yield dict(name=module.__name__+'.'+name, entries=info.currsize, entryLimit=info.maxsize, opaque=True)
    parser = sys.modules.get('realmap_parser')
    if parser and hasattr(parser, '_layouts'):
        yield dict(name='service.layouts', entries=len(parser._layouts), entryLimit=2, opaque=True)


def _ordinary(info):
    return not (stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400)


def tree_bytes(path):
    size = 0
    try:
        for child in os.scandir(path):
            try:
                info = child.stat(follow_symlinks=False)
                if _ordinary(info):
                    size += tree_bytes(child.path) if stat.S_ISDIR(info.st_mode) else info.st_size
            except FileNotFoundError:
                pass
    except FileNotFoundError:
        pass
    return size


@native_lru_cache(maxsize=1)
def packaged_data(directory, modified):
    files = [f.stat(follow_symlinks=False) for f in directory.iterdir()
             if f.name == 'manifest.json' or f.suffix == '.xz']
    sizes = [info.st_size for info in files if _ordinary(info) and stat.S_ISREG(info.st_mode)]
    return dict(name='disk.precomputed',entries=len(sizes),bytes=sum(sizes),opaque=True)


def disk_rows(output):
    global _disk_sample
    # Only a diagnostic request scans. Multiple open windows share the sample.
    with _disk_lock:
        now = time.monotonic()
        if _disk_sample and _disk_sample[0] == output and now - _disk_sample[1] < 10:
            return _disk_sample[2]
        analyses = dict(name='disk.maps', entries=0, bytes=0)
        rows = [analyses]
        if output.is_dir():
            for child in output.iterdir():
                if not re.fullmatch(r'(?:\.discard-)?map-[0-9a-f]{12}', child.name):
                    continue
                try:
                    info = child.lstat()
                except FileNotFoundError:
                    continue
                if _ordinary(info) and stat.S_ISDIR(info.st_mode):
                    analyses['entries'] += 1
                    analyses['bytes'] += tree_bytes(child)
        for name, folder, suffix in [('disk.snapshots','incremental-probability','sqlite'), ('disk.index','official-render-cache','json')]:
            row = dict(name=name, entries=0, bytes=0)
            if name == 'disk.snapshots':
                row['limit'] = 128 << 20
            directory = output / folder
            if directory.is_dir() and _ordinary(directory.lstat()):
                for f in directory.iterdir():
                    if not re.fullmatch('[a-f0-9]{64}\\.' + suffix, f.name):
                        continue
                    try:
                        info = f.lstat()
                    except FileNotFoundError:
                        continue
                    if _ordinary(info) and stat.S_ISREG(info.st_mode):
                        row['entries'] += 1
                        row['bytes'] += info.st_size
            rows.append(row)
        packaged = output.parent / 'official-precomputed'
        try:
            info = packaged.lstat()
            if _ordinary(info) and stat.S_ISDIR(info.st_mode):
                rows.append(packaged_data(packaged, info.st_mtime_ns))
        except FileNotFoundError:
            pass
        _disk_sample = output, now, rows
        return rows


def snapshot(output):
    with _lock:
        owners, losses = list(_owners.values()), dict(_losses)
    rows = {}
    for name, ref, read in owners:
        owner = ref()
        if owner is None:
            continue
        group = rows.setdefault(name, {})
        for k, v in read(owner).items():
            if k == 'opaque':
                group[k] = True
            elif v is not None:
                group[k] = group.get(k, 0) + v
    for name in losses:
        if not name.startswith('disk.'):
            rows.setdefault(name, dict(entries=0, bytes=0))
    records = [dict(name=k, **v) for k,v in rows.items()] + list(native_rows()) + [dict(row) for row in disk_rows(Path(output))]
    for row in records:
        if not row.pop('opaque', False):
            row['evicted'], row['evictedBytes'] = losses.get(row['name'], (0, 0))
    return records
