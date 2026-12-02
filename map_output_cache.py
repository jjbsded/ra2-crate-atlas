"""Lifetime of disposable HTTP analysis results. Named exports are outside this cache."""
import json
import logging
import os
from pathlib import Path
import re
import shutil
import stat
import threading
import time
from contextlib import ExitStack

from cache_diagnostics import evict
from map_storage import PUBLICATION_LOCK

JOB = re.compile(r'map-[0-9a-f]{12}')
RESULT = re.compile(r'/output/(map-[0-9a-f]{12})/result\.json')
IMAGE = re.compile(r'(?:ground|objects)-v\d+\.(?:webp|png)')
SCRATCH = ('IsoMapPack5.bin', 'OverlayPack.bin', 'OverlayDataPack.bin',
           'clearance-grid.bin', 'clearance-search.bin', 'render-audit.json')
PREFETCH = '.range-prefetch'
FILES = {'.in-use', '.last-used', PREFETCH, 'source.map', 'search-grid.bin', 'search.bin', 'mineral-variants.json',
         'images-optimized.json', 'loading-preview.jpg', 'search-precomputed.tmp', 'mineral-variants.tmp', *SCRATCH}
FILES.update(name + ext for name in ('result.json', 'probability.json', 'range.json', 'range-surfaces.json', 'range-inputs.json', 'range-base.json', 'cells.csv', 'rock-cells.csv',
             'potential-rock-cells.csv', 'resource-audit.json', 'object-audit.json') for ext in ('', '.gz'))
LOG = logging.getLogger(__name__)


def ordinary(path):
    return ordinary_info(path) is not None


def ordinary_info(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return None
    if stat.S_ISLNK(info.st_mode) or getattr(info, 'st_file_attributes', 0) & 0x400:
        return None
    return info


def generated_tree(folder, file_sizes=None):
    def failed(error):
        raise error
    for base, dirs, files in os.walk(folder, onerror=failed):
        relative = Path(base).relative_to(folder)
        for name in [*dirs, *files]:
            info = ordinary_info(Path(base)/name)
            if info is None:
                return False
            if file_sizes is not None and stat.S_ISREG(info.st_mode):
                file_sizes.append(info.st_size)
        if not relative.parts:
            if any(name != 'voxel-cache' for name in dirs):
                return False
            for name in files:
                plain = re.sub(r'\.[0-9a-f]{32}\.tmp$', '', name)
                if plain not in FILES and not IMAGE.fullmatch(plain):
                    return False
        elif (relative.parts[0] != 'voxel-cache' or len(relative.parts) > 2
              or any(not re.fullmatch(r'worker-[\w-]+', name) for name in dirs)
              or any(not re.fullmatch(r'(?:[0-9a-f]{64}\.(?:vxl|hva)|frame\.bin|voxels\.vpl)', name) for name in files)):
            return False
    return True


def pin(folder, exclusive=False):
    """Open handles prevent directory rename on Windows; flock coordinates POSIX readers."""
    handle = (folder/'.in-use').open('ab')
    if os.name != 'nt':
        import fcntl
        try:
            mode = fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH
            fcntl.flock(handle, mode | fcntl.LOCK_NB)
            if not os.path.samestat(os.fstat(handle.fileno()), (folder/'.in-use').stat()):
                raise FileNotFoundError(folder)
        except BaseException:
            handle.close()
            raise
    return handle


def completed(folder):
    for name in ('result.json.gz', 'result.json', 'range.json.gz'):
        try:
            stamp = (folder/name).stat().st_mtime_ns
            try:
                return max(stamp, (folder/'.last-used').stat().st_mtime_ns)
            except FileNotFoundError:
                return stamp
        except FileNotFoundError:
            pass
    return 0


def collect(output, *, partial_age=120, held=()):
    """Retain the newest published result plus any in use. Detach before deleting."""
    output = output.resolve(strict=True)
    entries = []
    for path in output.iterdir():
        if JOB.fullmatch(path.name) and ordinary(path) and path.is_dir():
            entries.append((completed(path), path))
    latest = max((item for item in entries if item[0] and not (item[1]/PREFETCH).exists()), default=(0, None))[1]
    removed = 0
    for stamp, path in entries:
        if path == latest or path.name in held:
            continue
        try:
            if not stamp and not (path/'.in-use').exists() and time.time()-path.stat().st_mtime < partial_age:
                continue
            trash = output/('.discard-'+path.name)
            if path.resolve().parent != output or not ordinary(path):
                continue
            # On Windows the rename itself tests every open lease atomically.
            with ExitStack() as stack:
                if os.name != 'nt':
                    stack.enter_context(pin(path, exclusive=True))
                if not generated_tree(path) or completed(path) != stamp:
                    continue
                path.rename(trash)
            removed += 1
        except (PermissionError, FileNotFoundError, FileExistsError):
            continue
    for path in output.glob('.discard-map-*'):
        if JOB.fullmatch(path.name.removeprefix('.discard-')) and ordinary(path) and path.resolve().parent == output:
            try:
                sizes = []
                if not generated_tree(path, sizes):
                    continue
                size = sum(sizes)
                shutil.rmtree(path)
                evict("disk.maps", size)
            except (PermissionError, FileNotFoundError):
                pass
    with PUBLICATION_LOCK:
        index = output/'official-render-cache'
        if index.is_dir() and ordinary(index):
            for file in index.glob('*.json'):
                if not re.fullmatch(r'[a-f0-9]{64}\.json', file.name) or not ordinary(file):
                    continue
                try:
                    entry = json.loads(file.read_bytes())
                    match = RESULT.fullmatch(entry['url'])
                    if match and not (output/match[1]).is_dir():
                        size = file.stat().st_size
                        file.unlink()
                        evict("disk.index", size)
                except (OSError, ValueError, TypeError, KeyError):
                    continue
    return removed


class MapOutputCache:
    def __init__(self, output):
        self.output = output.resolve()
        self.output.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.holds = {}
        self.sequences = {}
        self.wake = threading.Event()
        self.stop = threading.Event()
        self.worker = threading.Thread(target=self._run, daemon=True, name='map-cache-cleanup')
        self.worker.start()
        self.wake.set()

    def hold(self, key, names, seconds):
        with self.lock:
            deadline = time.monotonic()+seconds
            previous = self.holds.get(key, (0, {}))[1]
            handles = {}
            for name in names:
                if not JOB.fullmatch(name):
                    continue
                path = self.output/name
                try:
                    if name in previous:
                        handles[name] = previous[name]
                    elif ordinary(path) and path.resolve().parent == self.output:
                        handles[name] = pin(path)
                except FileNotFoundError:
                    pass
            for name in previous.keys()-handles.keys():
                previous[name].close()
            if handles:
                self.holds[key] = deadline, handles
            else:
                self.holds.pop(key, None)
            if previous.keys()-handles.keys():
                self.wake.set()

    def start_job(self, job, sources, *, speculative=False):
        name = 'map-'+job
        (self.output/name).mkdir()
        if speculative:
            (self.output/name/PREFETCH).touch()
        self.hold(job, [name, *sources], float('inf'))

    def end_job(self, job, url):
        # Allow the polling client to claim the new result even if another tab finishes first.
        match = RESULT.fullmatch(url) if url else None
        self.hold(job, [match[1]] if match else [], 60)
        if match and not (self.output/match[1]/PREFETCH).exists():
            self.used(url)
        self.wake.set()

    def used(self, url):
        match = RESULT.fullmatch(url)
        if match:
            folder = self.output/match[1]
            marker = folder/'.last-used'
            try:
                if ordinary(folder) and (not marker.exists() or ordinary(marker)) and not marker.is_symlink():
                    (folder/PREFETCH).unlink(missing_ok=True)
                    marker.touch()
            except OSError:
                pass

    def viewer(self, client, urls, sequence):
        if not isinstance(client, str) or not re.fullmatch(r'[a-f0-9-]{36}', client) or not isinstance(urls, list) or len(urls)>8 or type(sequence) is not int or sequence<1:
            raise ValueError('Invalid map viewer lease')
        names = [m[1] for url in urls if isinstance(url, str) and (m := RESULT.fullmatch(url))]
        with self.lock:
            if sequence <= self.sequences.get(client, (0,))[0]:
                return
            self.sequences[client] = (sequence, time.monotonic()+(86400 if names else 120))
            previous = next(iter(self.holds.get(client, (0, {}))[1]), None)
            self.hold(client, names, 86400)
            # The first URL is the displayed map. A switch can reuse prepared
            # artwork without an HTTP GET. Heartbeats just renew the lease.
            if names and names[0] != previous and names[0] in self.holds.get(client, (0, {}))[1]:
                self.used('/output/'+names[0]+'/result.json')
            for key, (deadline, handles) in list(self.holds.items()):
                if len(key) == 12 and deadline != float('inf') and handles.keys() & set(names):
                    self.hold(key, [], 0)

    def _run(self):
        while not self.stop.is_set():
            self.wake.wait(60)
            self.wake.clear()
            try:
                with self.lock:
                    now = time.monotonic()
                    self.sequences = {k:v for k,v in self.sequences.items() if v[1]>now}
                    for key, (deadline, _) in list(self.holds.items()):
                        if deadline <= time.monotonic():
                            self.hold(key, [], 0)
                    held = {name for _, handles in self.holds.values() for name in handles}
                collect(self.output, held=held)
            except OSError as error:
                LOG.warning('Could not finish map cache cleanup: %s', error)

    def close(self):
        self.stop.set()
        self.wake.set()
        self.worker.join()
        with self.lock:
            for key in list(self.holds):
                self.hold(key, [], 0)
