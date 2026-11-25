"""Release pruning must preserve active and legacy asset routes, or fail closed."""
from pathlib import Path
import gzip
import hashlib
import json
import tempfile
import unittest
from PIL import Image
from package_resources import candidates, complete_documentation, prune


class ResourcePruning(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parent/'output/package-prune-tests'
        parent.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=parent)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)/'package'
        self.root.mkdir()
        (self.root/'simulation-assets').mkdir()
        self.catalog({})

    def put(self, name, value=b'keep'):
        path = self.root/name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value)
        return path

    def catalog(self, value):
        self.put('simulation-assets/catalog.json', json.dumps(value).encode())

    def sprite(self, color):
        im = Image.new('RGBA', (2, 3), color)
        name = hashlib.sha256(im.tobytes()+str(im.size).encode()).hexdigest()[:24]+'.png'
        im.save(self.root/'simulation-assets'/name)
        return name

    def test_linked_guides_and_edition_specific_entries(self):
        source = Path(self.temp.name)/'source'
        (source/'docs').mkdir(parents=True)
        guide = '[chapter](docs/chapter.md) [run](start.cmd) [old](output/example.zip)'
        (source/'guide.md').write_text(guide, 'utf8')
        (source/'docs/chapter.md').write_text('[video](../index.html#play) [back](../guide.md)', 'utf8')
        (source/'start.cmd').touch()
        self.put('guide.md')
        self.put('index.html')
        self.put('demo.html')
        for toy in (False, True):
            self.assertEqual(complete_documentation(source, self.root, toy=toy),
                             {Path('guide.md'), Path('docs/chapter.md')})
            page = 'demo.html' if toy else 'index.html'
            self.assertIn(f'(../{page}#play)', (self.root/'docs/chapter.md').read_text('utf8'))
            self.assertIn('old (`output/example.zip`)', (self.root/'guide.md').read_text('utf8'))
        self.assertEqual((source/'guide.md').read_text('utf8'), guide)
        (source/'guide.md').write_text('[lost](docs/missing.md)', 'utf8')
        with self.assertRaisesRegex(ValueError, 'Missing document link'):
            complete_documentation(source, self.root)

    def test_only_owned_unreferenced_pixels_are_removed(self):
        old = self.sprite('red'); current = self.sprite('blue')
        self.catalog({'file': current})
        unknown = self.root/'simulation-assets'/('f'*24+'.png')
        Image.new('RGBA', (2, 3), 'yellow').save(unknown)
        direct = self.sprite('green')
        self.put('ui.css', ('background:url(simulation-assets/'+direct+')').encode())
        tool = self.put('simulation-assets/tool-magnet.png')
        rows = prune(self.root, 'source', backup=Path(self.temp.name)/'backup')
        self.assertEqual([r['path'] for r in rows], ['simulation-assets/'+old])
        self.assertTrue(all(p.exists() for p in (unknown, tool, self.root/'simulation-assets'/current,
                                                self.root/'simulation-assets'/direct)))
        self.assertTrue((Path(self.temp.name)/'backup/simulation-assets'/old).exists())
        self.assertEqual(prune(self.root, 'source'), [])

    def test_missing_reference_aborts_before_deletion(self):
        old = self.sprite('red')
        self.catalog({'file': 'a'*24+'.png'})
        with self.assertRaisesRegex(ValueError, 'Missing catalog sprite'):
            prune(self.root, 'source')
        self.assertTrue((self.root/'simulation-assets'/old).exists())

    def test_recipes_preserve_legacy_reports_and_new_engine_donors(self):
        names = ['a'*64, 'b'*64, 'c'*64]
        for digest in names:
            for version in ('ra2', 'yr'):
                self.put(f'live/simulation/{digest}-{version}.json.gz')
        for name, digest, version in (('active', names[0], 'ra2'), ('legacy', names[1], 'yr')):
            value = dict(metadata=dict(sourceSha256=digest, version=version))
            self.put(name+'.json.gz', gzip.compress(json.dumps(value).encode()))
        self.put('catalog.json', json.dumps(dict(maps=[dict(variants={
            'ra2': dict(reports={'ore': 'active.json.gz'}),
            'yr': dict(liveFrom='ra2', reports={'ore': 'active.json.gz'})})],
            legacyReports=[dict(path='legacy.json.gz')])).encode())
        paths = {p.relative_to(self.root).as_posix() for p in candidates(self.root, 'toy')}
        self.assertEqual(paths, {f'live/simulation/{names[1]}-ra2.json.gz',
                                 *{f'live/simulation/{names[2]}-{v}.json.gz' for v in ('ra2', 'yr')}})
        (self.root/f'live/simulation/{names[0]}-yr.json.gz').unlink()
        with self.assertRaisesRegex(ValueError, 'Missing current/legacy'):
            prune(self.root, 'toy')
        self.assertTrue((self.root/f'live/simulation/{names[2]}-yr.json.gz').exists())

    def test_runtime_scope_keeps_core_libraries_and_user_results(self):
        remove = ['runtime/python/DLLs/_testbuffer.pyd', 'runtime/python/DLLs/_tkinter.pyd',
                  'runtime/python/Lib/site-packages/PIL/_avif.cp312-win_amd64.pyd',
                  'runtime/python/Lib/site-packages/numpy/_core/tests/data.npy',
                  'runtime/python/Lib/site-packages/numpy/_core/_umath_tests.cp312-win_amd64.pyd']
        keep = ['runtime/python/DLLs/_ctypes.pyd', 'runtime/python/DLLs/libcrypto-3-x64.dll',
                'runtime/python/Lib/site-packages/PIL/_imaging.cp312-win_amd64.pyd',
                'runtime/python/Lib/site-packages/numpy/_core/_multiarray_umath.cp312-win_amd64.pyd',
                'runtime/python/Lib/site-packages/numpy.libs/libscipy_openblas.dll',
                'runtime/python/Lib/site-packages/numpy-2.dist-info/LICENSE.txt',
                'output/user-map/tests/data.json', 'data/preferences.json', 'assets/original/ra2.mix']
        for name in remove+keep:
            self.put(name)
        self.assertEqual({p.relative_to(self.root).as_posix() for p in candidates(self.root, 'full')}, set(remove))
        prune(self.root, 'full')
        self.assertTrue(all((self.root/p).exists() for p in keep))


if __name__ == '__main__':
    unittest.main()
