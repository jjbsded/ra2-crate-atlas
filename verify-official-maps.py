"""Verify catalog coverage, lossless selection, and crate-relevant equivalence."""
from copy import deepcopy
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import official_maps as maps

spec = importlib.util.spec_from_file_location('map_catalog_builder', Path(__file__).with_name('build-map-catalog.py'))
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)
OUT = maps.ROOT/'output/catalog-verification'
OUT.mkdir(parents=True, exist_ok=True)


class OfficialMapChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = maps.catalog()
        cls.sources = {s['path']: s for e in cls.catalog['maps'] for s in e['sources'] if s.get('nativeMenu',True)}

    def test_directory_rules_keep_the_selected_original_file(self):
        from types import SimpleNamespace
        import server
        entry = next(e for e in self.catalog['maps'] if e['shared'])
        for source in ('ra2', 'yr', None, 'directory'):
            with self.subTest(source=source):
                suffix = '&sourceVersion='+source if source else ''
                handler = SimpleNamespace(path='/api/maps/official?version=directory&id='+entry['id']+suffix,
                    headers={'Host': '127.0.0.1'}, json=lambda value, code=200: (code, value))
                selection = {'root':'selected-game','baseSource':'builtin','baseRoot':''}
                with patch('realmap_mod.selected_configuration', return_value=selection), \
                        patch('realmap_mod.discover', return_value={'engineVersion': 'yr'}), \
                        patch.object(server.MAPS, 'submit', return_value={'id': 'test'}) as submit:
                    status, result = server.Handler.post_application(handler)
                if source == 'directory':
                    self.assertEqual(status, 400)
                    submit.assert_not_called()
                    continue
                self.assertEqual((status, result), (202, {'id': 'test'}))
                raw, filename, info = maps.select(entry['id'], source or 'yr')
                self.assertEqual(submit.call_args.args[:3], (raw, 'directory', filename))
                self.assertEqual(submit.call_args.args[4], info)
                self.assertEqual(submit.call_args.kwargs['resource_root'], selection)

    def test_coverage_and_original_bytes(self):
        self.assertEqual(self.catalog['counts']['versions'], {'ra2': 87, 'yr': 248})
        self.assertEqual(len(self.sources), 248)
        self.assertEqual(self.catalog['counts']['supportedFiles'], 248)
        self.assertTrue(all(not source['unsupportedReason'] for source in self.sources.values()))
        ids = [e['id'] for e in self.catalog['maps']]
        self.assertEqual(len(ids), len(set(ids)))
        with zipfile.ZipFile(maps.DATA/'maps.zip') as archive:
            self.assertEqual(set(archive.namelist()), set(self.sources))
            for path, source in self.sources.items():
                self.assertEqual(hashlib.sha256(archive.read(path)).hexdigest(), source['sha256'], path)
        for entry in self.catalog['maps']:
            if entry['shared']:
                self.assertEqual(set(entry['variants']), {'ra2', 'yr'})
                self.assertTrue(len({s['crateFingerprint'] for s in entry['variants'].values()})==1 or len({s['probabilityFingerprint'] for s in entry['variants'].values()})==1)
                self.assertTrue(all(s['crateFingerprint'] for s in entry['variants'].values()))

    def test_ice_variants_and_original_version_selection(self):
        ice = [e for e in self.catalog['maps'] if e['name'] == '冰天雪地']
        self.assertEqual({e['label'] for e in ice}, {
            '冰天雪地[作战]', '冰天雪地[原版][巨富]', '冰天雪地[尤里][巨富]',
            '冰天雪地[抢地盘]'})
        shared = next(e for e in ice if e['mode'] == 'standard')
        ra2, ra2_file, info = maps.select(shared['id'], 'ra2')
        yr, yr_file, _ = maps.select(shared['id'], 'yr')
        self.assertEqual((ra2_file, yr_file), ('mp32s8.map', 'xmp32s8.map'))
        self.assertNotEqual(ra2, yr, 'equivalent maps must retain both original files')
        self.assertEqual(info['label'], '冰天雪地[作战]')
        self.assertEqual(info['sourceSha256'], hashlib.sha256(ra2).hexdigest())

    def test_only_known_supported_selection(self):
        supported = next(e for e in self.catalog['maps'] if e['shared'])
        for bad_id in ('', '../examples/mp32s8.map', 'x'*20):
            with self.assertRaises(ValueError):
                maps.select(bad_id, 'ra2')
        with self.assertRaises(ValueError):
            maps.select(supported['id'], 'shikong')
        # All bundled maps are now supported. Keep the API's refusal path
        # covered with an explicit unsupported catalog fixture.
        catalog = deepcopy(self.catalog)
        entry = catalog['maps'][0]
        version = next(iter(entry['variants']))
        entry['variants'][version]['unsupportedReason'] = '测试：未知扩展地形'
        with patch.object(maps, 'catalog', return_value=catalog):
            with self.assertRaisesRegex(ValueError, '暂不支持'):
                maps.select(entry['id'], version)

    def test_relocation_and_corrupt_bundle(self):
        entry = next(e for e in self.catalog['maps'] if e['shared'])
        source = entry['variants']['ra2']
        with zipfile.ZipFile(maps.DATA/'maps.zip') as archive:
            raw = archive.read(source['path'])
        with tempfile.TemporaryDirectory(dir=OUT) as temporary:
            folder = Path(temporary).resolve()
            self.assertTrue(folder.is_relative_to(OUT.resolve()))
            (folder/'catalog.json').write_text(json.dumps(self.catalog), 'utf8')
            with zipfile.ZipFile(folder/'maps.zip', 'w') as archive:
                archive.writestr(source['path'], raw)
            with patch.object(maps, 'DATA', folder):
                self.assertEqual(maps.select(entry['id'], 'ra2')[0], raw)
                with zipfile.ZipFile(folder/'maps.zip', 'w') as archive:
                    archive.writestr(source['path'], raw+b'\n')
                with self.assertRaisesRegex(ValueError, '校验失败'):
                    maps.select(entry['id'], 'ra2')

    def test_only_meaningful_differences_or_unverified_inputs_remain(self):
        ra2 = deepcopy(next(s for s in self.sources.values() if s['crateFingerprint']))
        ra2.update(version='ra2', name='测试地图', modes=['standard', 'megawealth'], file='a.map')
        yr = deepcopy(ra2)
        yr.update(version='yr', file='b.map')
        entries = maps.group_maps([ra2, yr])
        self.assertEqual({e['label'] for e in entries}, {'测试地图[作战][巨富]'})
        yr['crateFingerprint'] = 'different'
        self.assertEqual(len(maps.group_maps([ra2,yr])),1,'same name and verified equal native probability may merge visual differences')
        different_name=deepcopy(yr);different_name['name']='不同的地图'
        self.assertEqual(len(maps.group_maps([ra2,different_name])),2,'probability alone must not merge unrelated map names')
        yr['probabilityFingerprint']='different'
        self.assertEqual(len(maps.group_maps([ra2, yr])), 2)
        ra2['crateFingerprint'] = yr['crateFingerprint'] = None
        ra2['probabilityFingerprint'] = yr['probabilityFingerprint'] = None
        self.assertTrue(all(not e['shared'] for e in maps.group_maps([ra2, yr])))
        duplicate = deepcopy(ra2)
        duplicate.update(file='c.map', crateFingerprint='same')
        ra2['crateFingerprint'] = 'same'
        self.assertEqual(len(maps.group_maps([ra2, duplicate])), 1)
        renamed=deepcopy(duplicate);renamed['name']='另一个名字'
        merged=maps.group_maps([ra2,renamed])
        self.assertEqual(len(merged),1)
        self.assertEqual(set(merged[0]['names']),{'测试地图','另一个名字'})
        renamed['players']=[2,8] if ra2['players']!=[2,8] else [2,6]
        distinct=maps.group_maps([ra2,renamed])
        self.assertEqual(len(distinct),2)
        self.assertEqual(len({e['id'] for e in distinct}),2)

    def test_fingerprint_tracks_physical_changes_not_ai_or_preview(self):
        from realmap import ini, parse_map
        source = next(s for s in self.sources.values() if s['file'] == 'mp32s8.map')
        with zipfile.ZipFile(maps.DATA/'maps.zip') as archive:
            raw = archive.read(source['path'])
        folder = OUT/'fingerprint'
        folder.mkdir(exist_ok=True)
        cells, _, theater, _, meta = parse_map(raw, folder, 'ra2')
        rules, map_ini = theater['effectiveRules'], ini(raw)
        fingerprint = lambda: builder.crate_fingerprint(cells, meta, rules, map_ini)
        baseline = fingerprint()
        self.assertEqual(baseline, source['crateFingerprint'])
        map_ini['AITRIGGERTYPESENABLE'] = {'ANY': 'yes'}
        map_ini['HEADER'] = {'VERSION': '4'}
        map_ini['PREVIEWPACK'] = {'1': 'not relevant'}
        self.assertEqual(fingerprint(), baseline)
        cell = next(c for c in cells.values() if c['candidate'] and c['status'] == 'crate')
        for field, value in [('occupied', True), ('level', cell['level']+1), ('slope', 1),
                             ('rawLand', 1), ('overlayData', cell['overlayData']+1), ('subTile', cell['subTile']+1)]:
            old = cell[field]
            if old == value:
                value += 1
            cell[field] = value
            self.assertNotEqual(fingerprint(), baseline, field)
            cell[field] = old
        map_ini['POWERUPS'] = {k:'0,'+v.split(',',1)[1] for k,v in rules['POWERUPS'].items()}
        rules['POWERUPS'] = dict(map_ini['POWERUPS'])
        self.assertEqual(fingerprint(), baseline, 'reward selection must not split placement-equivalent maps')
        map_ini.setdefault('MTNK', {}).update(TECHLEVEL='-1', STRENGTH='9999', CRATEGOODIE='no')
        self.assertEqual(fingerprint(), baseline, 'build and combat attributes are not map differences')
        old=map_ini['WAYPOINTS']['0'];map_ini['WAYPOINTS']['0']=str(int(old)+1)
        self.assertNotEqual(fingerprint(), baseline, 'player starting positions must differ')
        map_ini['WAYPOINTS']['0']=old
        map_ini['ACTIONS']={'QACRATE':'1,108,0,0,0,0,0,0,A'}
        map_ini['TRIGGERS']={'QACRATE':'Neutral,<none>,crate,0,1,1,1,0'}
        map_ini['EVENTS']={'QACRATE':'1,13,0,30'}
        triggered=fingerprint()
        map_ini['EVENTS']['QACRATE']='1,13,0,60'
        self.assertNotEqual(fingerprint(),triggered,'crate trigger timing must split menu items')
        del map_ini['ACTIONS'];del map_ini['TRIGGERS'];del map_ini['EVENTS']
        map_ini.setdefault('GENERAL', {})['WATERCRATECHANCE'] = '0.8'
        self.assertNotEqual(fingerprint(), baseline)

    def test_redundant_modes_and_original_map_compatibility(self):
        self.assertNotIn('meatgrind', [m['id'] for m in self.catalog['modes']])
        naval=[e for e in self.catalog['maps'] if e['mode']=='navalwar']
        self.assertEqual({e['name'] for e in naval}, {'阿拉斯加油矿','深水炸弹'})
        bering=next(e for e in self.catalog['maps'] if e['name']=='白令海峡' and e['mode']=='standard')
        self.assertIn('navalwar',bering['modes'])
        for e in self.catalog['maps']:
            if 'ra2' in e['variants']:
                self.assertIn('yr',e['variants'])
        # Earlier links resolve even when their duplicate menu entry was removed.
        ice=next(e for e in self.catalog['maps'] if e['name']=='冰天雪地' and e['mode']=='standard')
        self.assertEqual(maps.select('6c7efb347eee391987b1','yr')[2]['id'],ice['id'])

    def test_same_name_native_search_equivalence(self):
        from realmap_parser import parse_map
        from realmap_format import ini
        source=next(s for s in self.sources.values() if s['version']=='ra2' and s['file']=='mp11t2.map')
        with zipfile.ZipFile(maps.DATA/'maps.zip') as archive:raw=archive.read(source['path'])
        folder=OUT/'ordered-equivalence';folder.mkdir(exist_ok=True)
        cells,_,theater,_,meta=parse_map(raw,folder,'ra2');content=ini(raw);rules=theater['effectiveRules']
        fingerprint=lambda:builder.probability_fingerprint(cells,meta,rules,content,folder)
        baseline=fingerprint();self.assertEqual(baseline,source['probabilityFingerprint'])
        cell=next(c for c in cells.values() if c['candidate'] and c['status']=='crate')
        old_file=cell['file'];cell['file']='visual-only.tmp';self.assertEqual(fingerprint(),baseline);cell['file']=old_file
        cell['status']='retry';self.assertNotEqual(fingerprint(),baseline);cell['status']='crate'
        content.setdefault('GENERAL',{})['WATERCRATECHANCE']='0.8';self.assertNotEqual(fingerprint(),baseline)

    def test_same_name_merge_keeps_every_original_file_and_separate_starts(self):
        tight=[e for e in self.catalog['maps'] if e['name']=='紧要关头']
        self.assertEqual(len(tight),1);self.assertTrue(tight[0]['shared'])
        self.assertEqual({s['file'] for s in tight[0]['sources']},{'mp11t2.map','xmp11t2.map'})
        self.assertEqual(tight[0]['variants']['yr']['file'],'xmp11t2.map')
        golden=[e for e in self.catalog['maps'] if e['name']=='黄金国']
        self.assertEqual(len(golden),4)
        self.assertEqual(len([e for e in self.catalog['maps'] if e['name']=='马里布悬崖' and e['mode'] in ('standard','duel')]),2)

    def test_player_count_is_not_part_of_name(self):
        self.assertEqual(maps.display_name('冰天雪地（2-8）'), '冰天雪地')
        self.assertEqual(maps.display_name('拯救行动 (2)'), '拯救行动')
        self.assertEqual(maps.display_name('测试（特别版）'), '测试（特别版）')

    def test_native_menu_labels_preserve_engine_compatibility(self):
        lake=[e for e in self.catalog['maps'] if e['name']=='不列兹然湖']
        original=next(e for e in lake if 'ra2' in e['variants'])
        yuri=next(e for e in lake if 'ra2' not in e['variants'])
        self.assertEqual(original['menuVersions'],['ra2'])
        self.assertEqual(yuri['menuVersions'],['yr'])
        self.assertEqual(original['label'],'不列兹然湖[原版][作战]')
        self.assertIn('yr',original['variants'])
        self.assertEqual(maps.select(original['id'],'yr')[1],'mp12s4.map')
        self.assertEqual(maps.select(original['id'],'yr')[2]['menuVersions'],['ra2'])
        for entry in self.catalog['maps']:
            self.assertEqual(entry['menuVersions'],maps.menu_versions(entry))
            self.assertEqual(entry['label'],maps.menu_label(entry))


if __name__ == '__main__':
    unittest.main()
