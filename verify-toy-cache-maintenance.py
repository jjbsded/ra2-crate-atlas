"""Parallel refresh stays byte-identical; directory validation never makes ZIPs."""
from copy import deepcopy
import gzip
import hashlib
import importlib
import json
from pathlib import Path
import shutil
import struct
import tempfile
import unittest
from unittest.mock import patch

import toy_probability_refresh as refresh
from realmap_exact import calculate
from toy_codec import columns, compact_report, compact_search, probability_recipe, zipped

ROOT = Path(__file__).resolve().parent
QA = ROOT/'output/toy-cache-maintenance-qa'
QA.mkdir(exist_ok=True)


def fixture(out):
    (out/'shared').mkdir(parents=True)
    cells = [dict(x=x, y=y, status='crate' if x < 3 else 'blocked') for x in range(1, 4) for y in range(1, 4)]
    picks = [(c['y']*512+c['x'],) for c in cells]
    result = calculate(picks, {c['y']*512+c['x']: c['status'] for c in cells}, 9)
    values = result.pop('cells')
    for c in cells:
        c.update(values.get(c['y']*512+c['x'], dict(terms=[], probability=0, multiplier=0, oneAttemptProbability=0)))
    table = dict(count=len(cells), columns=columns(cells))
    packed = zipped(table)
    table_name = 'cells-'+hashlib.sha256(packed).hexdigest()[:24]+'.json.gz'
    (out/'shared'/table_name).write_bytes(packed)
    raw = b''.join(struct.pack('<II', 1, row[0]) for row in picks)
    (out/'shared/search.bin.gz').write_bytes(gzip.compress(compact_search(raw, 9), mtime=0))
    for layout in ('ore', 'clear'):
        folder = out/'data/fixture-yr'/layout
        folder.mkdir(parents=True)
        report = dict(metadata={'fixture': True}, probability=deepcopy(result), cells=deepcopy(cells),
                      precomputed={'search': '../../../shared/search.bin.gz'}, rendering={})
        compact = compact_report(report, probability_recipe(report, picks), table, '../../../shared/'+table_name)
        (folder/'result.json.gz').write_bytes(zipped(compact))
    return dict(edition='toy', transportCodec=3,
                maps=[dict(id='fixture', version='yr', minerals=v) for v in (True, False)],
                files={p.relative_to(out).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                       for p in out.rglob('*') if p.is_file()})


class Maintenance(unittest.TestCase):
    def test_budget_failure_preserves_archive_and_checksum(self):
        builder = importlib.import_module('build-toy')
        with tempfile.TemporaryDirectory(dir=QA) as temporary:
            base = Path(temporary)
            site, archive = base/'site', base/'toy.zip'
            manifest = fixture(site)
            builder.finalize(site, manifest, archive)
            checksum = archive.with_suffix('.zip.sha256')
            manifest_path = site/'build-manifest.json'
            previous = archive.read_bytes(), checksum.read_bytes(), manifest_path.read_bytes()
            manifest['zipBudgetBytes'] = 1
            with self.assertRaisesRegex(ValueError, 'ZIP exceeds budget'):
                builder.finalize(site, manifest, archive)
            self.assertEqual((archive.read_bytes(), checksum.read_bytes(), manifest_path.read_bytes()), previous)

    def test_failed_refresh_keeps_live_site_and_rolls_back_failed_install(self):
        from argparse import Namespace
        live = importlib.import_module('build-toy-live')
        builder = importlib.import_module('build-toy')
        with tempfile.TemporaryDirectory(dir=QA) as temporary:
            base = Path(temporary)
            site = base/'site'
            manifest = fixture(site)
            builder.finalize(site, manifest, make_archive=False)
            before = (site/'build-manifest.json').read_bytes()
            def fail(args):
                (args.output/'build-manifest.json').write_bytes(b'partial')
                raise FileNotFoundError('missing navigation cache')
            with patch.object(live, '_refresh_ui', side_effect=fail), self.assertRaises(FileNotFoundError):
                live.refresh_ui(Namespace(output=site, source=base/'source', archive=None))
            self.assertEqual((site/'build-manifest.json').read_bytes(), before)
            prepared = base/'prepared'
            prepared.write_bytes(b'new')
            with self.assertRaises(FileNotFoundError):
                builder.publish_files([(prepared, site/'build-manifest.json'), (base/'missing', site/'extra')])
            self.assertEqual((site/'build-manifest.json').read_bytes(), before)
            self.assertFalse((site/'extra').exists())
            prepared.write_bytes(b'concurrent winner')
            builder.publish_files([(prepared,site/'build-manifest.json')], expected_manifest=(site/'build-manifest.json',before))
            prepared.write_bytes(b'stale generation')
            with self.assertRaisesRegex(RuntimeError, 'changed during refresh'):
                builder.publish_files([(prepared,site/'build-manifest.json')], expected_manifest=(site/'build-manifest.json',before))
            self.assertEqual((site/'build-manifest.json').read_bytes(),b'concurrent winner')

    def test_catalog_only_changes_invalidate_browser_cache(self):
        builder=importlib.import_module('build-toy-live')
        with tempfile.TemporaryDirectory(dir=QA) as temporary:
            out=Path(temporary);path=out/'catalog.json';path.write_text('{"label":"old"}','utf8')
            old=builder.data_revision(out);path.write_text('{"label":"new"}','utf8')
            self.assertNotEqual(builder.data_revision(out),old)
            path.write_text('{"label":"old"}','utf8');self.assertEqual(builder.data_revision(out),old)

    def test_regrouping_preserves_known_result_urls(self):
        builder=importlib.import_module('build-toy-live')
        with tempfile.TemporaryDirectory(dir=QA) as temporary:
            out=Path(temporary)
            old=dict(schemaVersion=1,precomputed=True,default='a',maps=[dict(id=id,variants={'yr':dict(file='same.map',reports={'ore':f'data/{id}/result.json.gz'})}) for id in ('a','b')],counts={})
            entry=dict(id='new',name='Map',mode='standard',modes=['standard'],aliases=['a','b'],variants={'yr':dict(file='same.map',crateFingerprint='verified')},sources=[dict(version='yr',file='same.map')])
            official=dict(comparison='test',maps=[entry],modes=[dict(id='standard',name='Battle')])
            (out/'catalog.json').write_text(json.dumps(old),'utf8')
            with patch('official_maps.catalog',return_value=official):
                self.assertTrue(builder.refresh_catalog(out))
                data=json.loads((out/'catalog.json').read_text('utf8'))
                self.assertEqual(data['default'],'new')
                self.assertEqual(data['legacyReports'],[dict(version='yr',file='same.map',layout='ore',path='data/a/result.json.gz',id='new')])
                self.assertFalse(builder.refresh_catalog(out))

    def test_parallel_same_shared_source_is_byte_identical(self):
        with tempfile.TemporaryDirectory(dir=QA) as temp:
            base = Path(temp).resolve()
            assert base.is_relative_to(QA.resolve())
            serial, parallel = base/'serial', base/'parallel'
            manifest = fixture(serial)
            shutil.copytree(serial, parallel)
            self.assertEqual(refresh.refresh(serial, deepcopy(manifest)), 2)
            self.assertEqual(refresh.refresh(parallel, deepcopy(manifest), jobs=2), 2)
            files = lambda folder: {p.relative_to(folder): p.read_bytes() for p in folder.rglob('*') if p.is_file()}
            self.assertEqual(files(serial), files(parallel))
            self.assertFalse(list(parallel.rglob('*.tmp')))

    def test_corruption_fails_before_report_writes(self):
        with tempfile.TemporaryDirectory(dir=QA) as temp:
            out = Path(temp).resolve()
            assert out.is_relative_to(QA.resolve())
            manifest = fixture(out)
            reports = {p: p.read_bytes() for p in (out/'data').rglob('result.json.gz')}
            next((out/'shared').glob('cells-*')).write_bytes(b'broken')
            with self.assertRaises(AssertionError):
                refresh.refresh(out, manifest, jobs=2)
            self.assertTrue(all(p.read_bytes() == value for p, value in reports.items()))

    def test_finalize_directory_preserves_existing_archive(self):
        with tempfile.TemporaryDirectory(dir=QA) as temp:
            base = Path(temp).resolve()
            assert base.is_relative_to(QA.resolve())
            out, archive = base/'toy', base/'toy.zip'
            manifest = fixture(out)
            archive.write_bytes(b'preserve previous archive')
            with patch('zipfile.ZipFile', side_effect=AssertionError('Archive writer called')):
                importlib.import_module('build-toy').finalize(out, manifest, archive, make_archive=False)
            self.assertEqual(archive.read_bytes(), b'preserve previous archive')
            self.assertFalse(manifest['internalBuild'])
            self.assertEqual(json.loads((out/'build-manifest.json').read_text('utf8'))['files'], manifest['files'])


if __name__ == '__main__':
    unittest.main()
