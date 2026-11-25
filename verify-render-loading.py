"""Validated complete-result reuse, bounded encoding and pre-completion preview."""
import hashlib
import json
import os
from pathlib import Path
from types import SimpleNamespace
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
from PIL import Image
import map_images
import official_render_cache as cache
from map_storage import write_report


class ResultCacheChecks(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.folder=self.root/'output/map-original';self.folder.mkdir(parents=True)
        for module,name in ((cache,'ROOT'),(__import__('map_results'),'ROOT')):
            change=patch.object(module,name,self.root);change.start();self.addCleanup(change.stop)
        self.game=self.root/'game';self.game.mkdir();(self.game/'rules.ini').write_bytes(b'rules')
        reader=SimpleNamespace(requested_names={'rules.ini','optional.shp'},cache={'rules':(b'rules',dict(name='rules.ini',sha256=hashlib.sha256(b'rules').hexdigest()))})
        ctx=SimpleNamespace(resources=reader,config=dict(rules=['rules.ini'],art=[],csf=[]),documents={})
        self.context=SimpleNamespace(context=ctx,discovery=dict(config=dict(root=str(self.game)),selection=dict(root=str(self.game)),fingerprint='archives',baseMode='builtin'),rules_bytes=b'rules',art_hash='art')
        self.report=dict(metadata=dict(version='directory',cellCount=1,filename='old.map',approximate=True,localMap={'label':'old'},displayName='old',mineralPreviousResult='old'),
            probability=dict(sampleCount=1),cells=[dict(x=1,y=1)],rendering=dict(image='ground.webp'))
        for name,raw in (('source.map',b'map'),('search.bin',b'search'),('ground.webp',b'pixels')):(self.folder/name).write_bytes(raw)
        write_report(self.folder/'result.json',self.report)
        self.discovery=patch('realmap_mod.discovery_for_report',return_value={});self.discovery.start();self.addCleanup(self.discovery.stop)
        cache.remember('test',self.folder,'/output/map-original/result.json',context=self.context)
        self.assertTrue(cache.index_path('test').is_file())

    def reuse(self):return cache.reuse('test',self.root/'output/map-copy','new.map',lambda *_:None,context=self.context)

    def test_result_reuse_ignores_voxel_worker_scratch_in_old_and_new_indexes(self):
        scratch = self.folder/'voxel-cache/worker-test/mesh.vxl'
        scratch.parent.mkdir(parents=True)
        scratch.write_bytes(b'worker input')
        cache.remember('test',self.folder,'/output/map-original/result.json',context=self.context)
        index = cache.index_path('test')
        saved = json.loads(index.read_bytes())
        name = scratch.relative_to(self.folder).as_posix()
        self.assertNotIn(name, saved['files'])
        saved['files'][name] = cache.checksum(scratch)
        index.write_text(json.dumps(saved), 'utf8')
        scratch.unlink()
        self.assertIsNotNone(self.reuse())
        self.assertFalse((self.root/'output/map-copy/voxel-cache').exists())

    def test_approximate_complete_report_reused_without_origin_metadata(self):
        report=self.reuse();self.assertIsNotNone(report)
        self.assertTrue(report['metadata']['approximate']);self.assertEqual(report['metadata']['filename'],'new.map')
        self.assertEqual(report['metadata']['calculationSource']['kind'],'local-cache')
        for name in ('localMap','officialMap','displayName','mineralPreviousResult'):self.assertNotIn(name,report['metadata'])
        (self.root/'output/map-copy/source.map').write_bytes(b'changed')
        self.assertEqual((self.folder/'source.map').read_bytes(),b'map','copies must be independent')

    def test_preserved_stat_loose_change_and_new_optional_asset_invalidate(self):
        path=self.game/'rules.ini';stat=path.stat();path.write_bytes(b'RULES');os.utime(path,ns=(stat.st_atime_ns,stat.st_mtime_ns))
        self.assertIsNone(self.reuse())
        path.write_bytes(b'rules');os.utime(path,ns=(stat.st_atime_ns,stat.st_mtime_ns))
        self.assertIsNotNone(self.reuse())
        (self.game/'optional.shp').write_bytes(b'new higher priority sprite');self.assertIsNone(self.reuse())

    def test_corruption_and_preview_only_never_reused(self):
        (self.folder/'ground.webp').write_bytes(b'corrupt');self.assertIsNone(self.reuse())
        self.report['metadata']['previewOnly']=True;write_report(self.folder/'result.json',self.report)
        cache.remember('preview',self.folder,'/output/map-original/result.json',context=self.context)
        self.assertFalse(cache.index_path('preview').exists())

    def test_context_required_and_change_during_render_not_persisted(self):
        self.assertIsNone(cache.reuse('test',self.root/'output/map-copy','map',lambda *_:None))
        (self.game/'rules.ini').write_bytes(b'RULES')
        cache.remember('changed',self.folder,'/output/map-original/result.json',context=self.context)
        self.assertFalse(cache.index_path('changed').exists())

    def test_key_independent_of_optional_precomputed_manifest(self):
        paths=(str((self.root/'ra2.mix').resolve()),)
        with patch('original_resources.resolve',return_value=paths),patch.object(cache,'renderer_fingerprint',return_value='runtime'),patch('official_precomputed.manifest',side_effect=AssertionError('must not gate render cache')):
            value=cache.key(b'ordinary uploaded map','ra2',True,paths)
            self.assertIsNotNone(value);self.assertNotEqual(value,cache.key(b'ordinary uploaded map','ra2',False,paths))
            self.assertIsNone(cache.key(b'map','ra2',True,()))
            first=cache.key(b'map','directory',True,None,context=self.context)
            self.context.discovery['fingerprint']='changed archive';self.assertNotEqual(first,cache.key(b'map','directory',True,None,context=self.context))


class ImageChecks(unittest.TestCase):
    def test_serial_parallel_pixels_and_bytes_identical(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder=Path(temporary);a=Image.new('RGBA',(96,64),(24,170,30,255));b=a.copy();b.putpixel((12,8),(10,20,80,200))
            outcomes=[]
            for mode,memory in (('serial',0),('parallel',2**60)):
                path=folder/mode;path.mkdir()
                with patch.object(map_images,'available_memory',return_value=memory):names=map_images.save_layers(a,b,path,32)
                outcomes.append([(path/name).read_bytes() for name in names])
                for expected,name in zip((a,b),names):
                    with Image.open(path/name) as restored:self.assertEqual(restored.convert('RGBA').tobytes(),expected.tobytes())
            self.assertEqual(*outcomes)
            with patch.object(map_images,'save_image',return_value='one.webp') as saved:
                self.assertEqual(map_images.save_layers(a,a,folder,32),('one.webp','one.webp'));self.assertEqual(saved.call_count,1)

    def test_transparent_rgb_difference_not_dropped(self):
        with tempfile.TemporaryDirectory() as temporary:
            a=Image.new('RGBA',(8,8),(1,2,3,0));b=Image.new('RGBA',(8,8),(3,2,1,0))
            names=map_images.save_layers(a,b,Path(temporary),32);self.assertNotEqual(*names)


class PreviewChecks(unittest.TestCase):
    def test_job_publishes_preview_while_native_render_still_running(self):
        from map_jobs import MapJobs
        from realmap import PendingAnalysis
        from incremental_probability import publish_terrain_preview
        release=threading.Event();entered=threading.Event()
        def analyze(*args,**kwargs):
            publish_terrain_preview({},None,{},None,{})
            def finish():
                entered.set()
                if not release.wait(4):raise RuntimeError('timeout')
                return dict(metadata=dict(cellCount=1))
            return PendingAnalysis(finish)
        with tempfile.TemporaryDirectory() as temporary,patch('map_jobs.ROOT',Path(temporary)),patch('map_preview.terrain',return_value='loading-preview.jpg'):
            jobs=MapJobs(analyzer=analyze);job=jobs.submit(b'', 'yr','test',())
            try:
                self.assertTrue(entered.wait(3));status=jobs.status(job['id'])
                self.assertFalse(status['done']);self.assertTrue(status['previewUrl'].endswith('/loading-preview.jpg'))
            finally:release.set()
            deadline=time.monotonic()+4
            while time.monotonic()<deadline and not jobs.status(job['id']).get('done'):time.sleep(.01)
            self.assertTrue(jobs.status(job['id']).get('done'),jobs.status(job['id']))


if __name__=='__main__':unittest.main()
