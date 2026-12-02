"""Bounded full-edition cache ownership, crash leftovers and edited-only checkpoints."""
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import incremental_probability as inc
from map_output_cache import collect, pin, MapOutputCache, PREFETCH


class DiskCacheTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.output = self.root/'output'
        self.output.mkdir()

    def job(self, index):
        folder = self.output/f'map-{index:012x}'
        folder.mkdir()
        (folder/'result.json').write_text('{}')
        now = time.time()+index
        os.utime(folder/'result.json', (now, now))
        return folder

    def test_only_generated_released_history_retires(self):
        active, old, custom, latest = [self.job(i) for i in range(1, 5)]
        (custom/'my-export.yrm').write_text('export')
        index = self.output/'official-render-cache'
        index.mkdir()
        dead = index/('a'*64+'.json')
        dead.write_text('{"url":"/output/'+old.name+'/result.json"}')
        (self.output/'map-my-report').mkdir()
        with pin(active):
            collect(self.output, partial_age=0)
            self.assertTrue(active.exists())
            self.assertFalse(old.exists())
            self.assertFalse(dead.exists())
        collect(self.output, partial_age=0)
        self.assertFalse(active.exists())
        self.assertTrue((custom/'my-export.yrm').is_file())
        self.assertTrue((latest/'result.json').is_file())
        self.assertTrue((self.output/'map-my-report').is_dir())

    def test_idle_range_becomes_recent_only_when_viewed(self):
        store = MapOutputCache(self.output)
        self.addCleanup(store.close)
        foreground = self.job(1)
        os.utime(foreground/'result.json', (1, 1))
        job = '000000000012'
        store.start_job(job, [foreground.name], speculative=True)
        path = self.output/('map-'+job)
        (path/'range.json.gz').write_bytes(b'abc')
        url = '/output/'+path.name+'/result.json'
        store.end_job(job, url)
        self.assertTrue((path/PREFETCH).exists())
        collect(self.output, held={path.name})
        self.assertTrue(foreground.exists())
        store.viewer('a'*36, [url], 1)
        self.assertFalse((path/PREFETCH).exists())
        self.assertTrue((path/'.last-used').is_file())

    def test_page_release_order_and_pending_job(self):
        store = MapOutputCache(self.output)
        self.addCleanup(store.close)
        job = '000000000011'
        store.start_job(job, [])
        path = self.output/('map-'+job)
        (path/'result.json').write_text('{}')
        url = '/output/'+path.name+'/result.json'
        store.end_job(job, url)
        client = '1'*36
        store.viewer(client, [url], 2)
        store.viewer(client, [], 1)
        self.job(80)
        collect(self.output, partial_age=0)
        self.assertTrue(path.exists())
        store.viewer(client, [], 3)
        for _ in range(100):
            if not path.exists():
                break
            time.sleep(.02)
        self.assertFalse(path.exists())

    def test_no_unedited_database_and_byte_eviction(self):
        from realmap_exact import read_search
        from realmap import ensure_tools, run, TOOLS
        ensure_tools()
        grid = bytearray(262144)
        work = self.root/'scratch'
        work.mkdir()
        def search():
            (work/'grid').write_bytes(grid)
            run([TOOLS/'map-search.exe', work/'grid', work/'test.bin', 3, 4])
            return read_search(work/'test.bin', 9)
        meta = {'sourceSha256':'1'*64, 'version':'yr'}
        cache = self.output/'incremental-probability'
        with patch.object(inc, 'ROOT', self.root), patch.object(inc,'model_stamp',return_value='test'), patch.object(inc,'_memory',inc.OrderedDict()), inc.session():
            def calculate():
                return inc.cached(grid, {}, 3, work, meta, search, lambda *args:None, kind='clearance')[1]
            self.assertFalse(calculate()['persisted'])
            meta['simulationPlan'] = {'objects':{},'overlays':{},'placements':[]}
            self.assertFalse(calculate()['persisted'])
            self.assertFalse(cache.exists())
            meta['simulationPlan']['objects']['test']='removed'
            grid[513]=5
            self.assertTrue(calculate()['persisted'])
            stored, = cache.glob('*.sqlite')
            raw = stored.read_bytes()
            os.utime(stored,(1,1))
            inc._memory.clear()
            self.assertEqual(calculate()['source'],'disk')
            marker=stored.with_suffix('.used')
            self.assertGreater(marker.stat().st_mtime,2)
            os.utime(marker,(1,1))
            self.assertEqual(calculate()['source'],'memory')
            self.assertGreater(marker.stat().st_mtime,2)
            self.assertEqual(stored.stat().st_mtime,1)
            competing=cache/('f'*64+'.sqlite')
            competing.write_bytes(raw)
            os.utime(competing,(2,2))
            inc.trim_snapshots(cache,len(raw))
            self.assertTrue(stored.exists())
            self.assertFalse(competing.exists())
            meta.pop('simulationPlan')
            grid[513]=0
            self.assertFalse(calculate()['persisted'])
            self.assertEqual(raw, stored.read_bytes())
        for name, size, stamp in [('b',40,3),('c',40,2),('d',40,1)]:
            file=cache/(name*64+'.sqlite')
            file.write_bytes(bytes(size))
            os.utime(file,(stamp,stamp))
        inc.trim_snapshots(cache, 80)
        self.assertEqual({p.stem[:1] for p in cache.iterdir()}, {'b','c'})
        self.assertFalse(marker.exists())

    def test_switching_back_to_a_prepared_result_refreshes_it(self):
        store = MapOutputCache(self.output)
        self.addCleanup(store.close)
        urls = []
        for job in ('000000000001','000000000002'):
            store.start_job(job, [])
            path = self.output/('map-'+job)
            (path/'result.json').write_text('{}')
            urls.append('/output/'+path.name+'/result.json')
        client = 'a'*36
        store.viewer(client, urls, 1)
        marker = self.output/'map-000000000001/.last-used'
        os.utime(marker,(1,1))
        store.viewer(client, urls, 2)
        self.assertEqual(marker.stat().st_mtime,1)
        store.viewer(client, list(reversed(urls)), 3)
        store.viewer(client, urls, 4)
        self.assertGreater(marker.stat().st_mtime,1)


if __name__ == '__main__':
    unittest.main()
