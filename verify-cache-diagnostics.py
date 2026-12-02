"""Exercise cache accounting independently of the viewer or the user's map directory."""
import gc
from pathlib import Path
from tempfile import TemporaryDirectory
import os

from cache_diagnostics import snapshot
from map_output_cache import collect
from simulation_visual import ByteLRU


def rows(root):
    return {row['name']: row for row in snapshot(root)}


with TemporaryDirectory() as folder:
    root = Path(folder)
    cache = ByteLRU(5, lambda key, value: len(value), 'test.pixels')
    cache['first'] = b'ab'
    cache['second'] = b'cde'
    cache.move_to_end('first')
    cache['first'] = b'12'
    assert rows(root)['test.pixels']['evicted'] == 0
    cache['third'] = b'345'
    r = rows(root)['test.pixels']
    assert (r['entries'], r['bytes'], r['limit'], r['evicted'], r['evictedBytes']) == (2, 5, 5, 1, 3)
    assert list(cache) == ['first', 'third']
    del cache
    gc.collect()
    assert rows(root)['test.pixels']['bytes'] == 0
    assert rows(root)['test.pixels']['evictedBytes'] == 3

with TemporaryDirectory() as folder:
    root = Path(folder)
    for name, timestamp in [('map-aaaaaaaaaaaa', 1), ('map-bbbbbbbbbbbb', 2)]:
        report = root/name/'result.json'
        report.parent.mkdir()
        report.write_bytes(b'{}')
        os.utime(report, (timestamp, timestamp))
    (root/'exports').mkdir()
    (root/'exports'/'save.json').write_bytes(b'user file')
    before = rows(root)['disk.maps']
    assert before['entries'] == 2 and before['bytes'] == 4
    assert not (root/'map-aaaaaaaaaaaa'/'.last-used').exists()
    assert collect(root) == 1
    after = rows(root)['disk.maps']
    assert after['evicted'] == before['evicted']+1 and after['evictedBytes'] == before['evictedBytes']+2
    assert (root/'exports'/'save.json').read_bytes() == b'user file'
print('PASS cache ownership, real evictions, weak lifetime and read-only disk accounting')
