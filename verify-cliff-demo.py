"""Teaching fixtures preserve the six asymmetric positions and stock-only assets."""
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import unittest
import importlib.util

ROOT = Path(__file__).resolve().parent


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__(); self.ids = []; self.links = []; self.scripts = []
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if 'id' in attrs:
            self.ids.append(attrs['id'])
        if tag == 'a':
            self.links.append(attrs)
        if tag in ('script', 'link'):
            name = attrs.get('src') or attrs.get('href')
            if name:
                assert (ROOT/name.split('?')[0]).is_file(), name
                if tag == 'script':
                    self.scripts.append(name.split('?')[0])


class DemoChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bundle = json.loads((ROOT/'examples/cliff-demo.json').read_text('utf8'))

    def test_six_asymmetric_cells_and_rough_transition(self):
        from realmap_3d import relation_data
        from realmap_parser import land_after
        from realmap_resources import resources
        scene = self.bundle['single']; cells = scene['cells']
        lookup = {(c['x'], c['y']): c for c in cells}
        self.assertEqual(len(cells), 81)
        self.assertEqual([p for p, c in lookup.items() if c['level'] == 6], [(98, 106)])
        expected = {(98, 107), (99, 106), (96, 104), (97, 105), (99, 105), (97, 107)}
        self.assertEqual({p for p, c in lookup.items() if c['higher']}, expected)
        self.assertEqual({(x, y) for x, y, _ in lookup[98, 106]['affected']}, expected)
        for c in cells:
            higher, affected = relation_data(c, lookup, True)
            self.assertEqual(c['higher'], higher); self.assertEqual(c['affected'], affected)
            self.assertEqual(c['land'], land_after(c['rawLand'], 0, None, higher, 2))
            self.assertEqual(c['postLand'], land_after(c['rawLand'], 0, resources('yr').rules['CRATE'], higher, 2))
            self.assertIsNone(c['probability'], 'A geometric example must not invent random-crate probabilities.')
        rough = lookup[99, 105]
        self.assertEqual((rough['land'], rough['postLand'], rough['canPlace'], rough['marked']), (7, 3, True, True))
        self.assertTrue(all(lookup[p]['land'] == 3 and not lookup[p]['canPlace'] for p in expected-{(99, 105)}))
        outside = lookup[102, 102]
        self.assertEqual((outside['land'], outside['postLand'], outside['marked']), (0, 0, False))

    def test_fixture_provenance_and_texture_closure(self):
        bundle = self.bundle
        self.assertEqual(bundle['sourceSha256'], hashlib.sha256((ROOT/bundle['source']).read_bytes()).hexdigest())
        self.assertEqual(bundle['real']['metadata']['version'], 'yr')
        self.assertFalse(bundle['real']['metadata']['missing'])
        textures = bundle['real']['textures']
        self.assertTrue(all(value.startswith('data:image/png;base64,') for value in textures.values()))
        for scene in (bundle['real'], bundle['single']):
            for cell in scene['cells']:
                for name in (cell.get('texture'), cell.get('wallTexture'), *cell['walls']):
                    if name:
                        self.assertIn(name, textures)
                for decoration in cell['decorations']:
                    self.assertIn(decoration['texture'], textures)

    def test_persistent_entries_and_offline_page_dependencies(self):
        for name in ('maps.html', 'index.html'):
            page = Page((ROOT/name).read_text('utf8'))
            links = [link for link in page.links if link.get('href') == 'cliff-demo.html']
            self.assertEqual(len(links), 1)
            self.assertEqual(links[0].get('data-page'), 'cliff')
            self.assertIn('page-tab',links[0].get('class',''))
        page = Page((ROOT/'cliff-demo.html').read_text('utf8'))
        self.assertEqual(len(page.ids), len(set(page.ids)))
        self.assertLess(page.scripts.index('terrain3d.js'), page.scripts.index('cliff-demo.js'))

    def test_stock_variants_and_saved_geometry(self):
        import base64,io
        from PIL import Image
        from realmap_resources import resources
        from realmap_terrain_variants import TerrainVariants,geometry
        from realmap_sprites import palette,tile_parts
        from realmap_3d import top_texture
        spec=importlib.util.spec_from_file_location('cliff_assets',ROOT/'build-cliff-demo.py')
        builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)
        res=resources('yr');theater=res.theater('SNOW');variants=TerrainVariants(res,theater)
        actual=self.bundle['artwork']
        self.assertEqual(actual['paletteSha256'],hashlib.sha256(theater['palette']).hexdigest())
        for record in actual['files']:
            raw=res.get(theater['tilemix'],record['file'])
            self.assertEqual(record['sha256'],hashlib.sha256(raw).hexdigest())
        single=self.bundle['single'];textures=self.bundle['real']['textures']
        ordinary=[c for c in single['cells'] if c['level']!=6 and (c['x'],c['y'])!=(99,105)]
        self.assertEqual(len({c['texture'] for c in ordinary}),8)
        peak=next(c for c in single['cells'] if c['level']==6)
        original=next(c for c in self.bundle['real']['cells'] if (c['x'],c['y'])==(peak['x'],peak['y']))
        self.assertTrue(original['file'].startswith('cliff'))
        self.assertEqual(peak['texture'],original['texture'])
        for c in ordinary:
            visual=dict(c,file='clear01.sno',subTile=0)
            selected=variants.file(visual)
            self.assertEqual(geometry(variants.raws[selected]),geometry(variants.raws['clear01.sno']))
            expected=top_texture(tile_parts(variants.raws[selected],0,palette(theater['palette'])),[0]*4)
            image=Image.open(io.BytesIO(base64.b64decode(textures[c['texture']].split(',',1)[1])))
            self.assertEqual(image.tobytes(),expected.tobytes())
        baseline=ROOT/'output/cliff-art-qa/before.json'
        if baseline.exists():
            old=json.loads(baseline.read_text('utf8'))
            for name in ('real','single'):
                self.assertEqual(builder.invariant(old[name]),builder.invariant(self.bundle[name]),name)


if __name__ == '__main__':
    unittest.main()
