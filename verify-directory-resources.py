"""Synthetic, relocatable discovery tests; no particular Mod installation."""
import json
import os
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch
import realmap_mod as mod
from ra2mod import mix_id


def mix(items):
    index, body = [], b''
    for name, data in items.items():
        index.append(struct.pack('<III', mix_id(name), len(body), len(data)))
        body += data
    return struct.pack('<HI', len(items), len(body))+b''.join(index)+body


class DiscoveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=mod.ROOT/'output')
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def write(self, name, data):
        target = self.root/name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    def test_map_unit_registry_is_additive_and_orphan_art_is_not_a_registration(self):
        self.write('rulesmd.ini', b'[InfantryTypes]\n1=BASE\n2=NOART\n[BASE]\nSpeedType=Foot')
        self.write('artmd.ini', b'[ORPHAN]\nImage=ORPHAN')
        self.write('mission.map', b'[Map]\nTheater=TEMPERATE\n[IsoMapPack5]\n[InfantryTypes]\n1=LOCAL\n'
                   b'[Infantry]\n0=Neutral,BASE,256,1,1,2\n1=Neutral,LOCAL,256,2,2,2\n'
                   b'2=Neutral,NOART,256,3,3,2\n3=Neutral,ORPHAN,256,4,4,2')
        res = mod.ModResources(self.root, self.root/'mission.map')
        self.assertEqual(set(res.rules['INFANTRYTYPES'].values()), {'BASE', 'LOCAL', 'NOART'})
        self.assertEqual(res.missing_units, {'ORPHAN'})

    def test_missing_unit_is_inspectable_but_has_no_crate_or_route_occupancy(self):
        from map_test_fixtures import fixture
        from realmap_approx import prepare
        from realmap_parser import parse_map
        from realmap_resources import resources
        from region_navigation import build

        res = resources('yr')
        def analyze(records):
            cells, _, theater, _, meta = parse_map(fixture(extra=records), self.root, 'yr', visual_only=True)
            prepare(cells, res, theater, meta)
            cell = cells[20, 20]
            flags = build({'cells':[cell], 'metadata':meta}, theater['effectiveRules'])['flags']
            return cell, flags, meta

        empty, empty_route, _ = analyze('')
        record = '0=Neutral,QAGONE,256,20,20,2,Guard\n'
        missing, route, meta = analyze('[Infantry]\n'+record)
        self.assertIn('QAGONE', missing['objects'])
        self.assertIn('QAGONE', meta['missingUnitTypes'])
        warning = next(item for item in meta['loadIssues'] if 'QAGONE' in item['message'])
        self.assertIn('缺少规则段 [QAGONE]，缺少 art 段 [QAGONE]', warning['message'])
        self.assertEqual(warning['cells'], [[20, 20]])
        self.assertEqual(route, empty_route)
        for key in ('candidate', 'occupied', 'assumedRetry', 'primary', 'status', 'track', 'float'):
            self.assertEqual(missing.get(key), empty.get(key), key)
        shared, _, _ = analyze('[Infantry]\n'+record+'1=Neutral,E1,256,20,20,3,Guard\n')
        self.assertTrue(shared['occupied'])
        self.assertFalse(shared['candidate'])

        art_only, _, meta = analyze('[InfantryTypes]\n1=QAEXISTS\n[QAEXISTS]\nImage=QANOART\n'
                                    '[Infantry]\n0=Neutral,QAEXISTS,256,20,20,2,Guard\n')
        self.assertNotIn('QAEXISTS', meta['missingUnitTypes'])
        self.assertTrue(art_only['occupied'])
        warning = next(item for item in meta['loadIssues'] if 'QAEXISTS' in item['message'])
        self.assertEqual(warning['message'], 'QAEXISTS：缺少 art 段 [QANOART]')

    def test_priority_includes_and_live_changes(self):
        self.write('ra2md.mix', mix({'localmd.mix': mix({'rulesmd.ini': b'[BASE]\nValue=base'})}))
        self.write('expandmd01.mix', mix({'rulesmd.ini': b'[ONE]\nValue=one'}))
        self.write('expandmd99.mix', mix({'rulesmd.ini': b'[TWO]\nValue=two'}))
        first = mod.discover(self.root)
        self.assertTrue(first['sources']['rulesmd.ini'].endswith('expandmd99.mix::rulesmd.ini'))
        self.assertEqual(mod.ModResources(self.root, None).rules, {'TWO': {'VALUE': 'two'}})
        self.write('rulesmd.ini', b'[#include]\n0=Rules/units.ini\n[TOP]\nValue=loose')
        self.write('Rules/units.ini', b'[UNITS]\nImage=NEWIMAGE')
        self.write('artmd.ini', b'[NEWIMAGE]\nVoxel=no')
        resource = mod.ModResources(self.root, None)
        self.assertEqual(resource.rules['UNITS']['IMAGE'], 'NEWIMAGE')
        self.assertNotIn('TWO', resource.rules)
        self.assertNotEqual(first['fingerprint'], resource.discovery['fingerprint'])
        self.assertEqual(resource.art['NEWIMAGE']['VOXEL'], 'no')

    def test_arbitrary_package_missing_art_and_corrupt_archive(self):
        self.write('my-assets.mix', mix({'rules.ini': b'[GENERAL]\nCrateMinimum=3'}))
        self.write('expand99.mix', b'broken')
        found = mod.discover(self.root)
        self.assertEqual(found['engineVersion'], 'ra2')
        for name in ('art.ini', 'expand99.mix', 'my-assets.mix'):
            self.assertTrue(any(name in issue for issue in found['issues']))
        self.assertEqual(mod.ModResources(self.root, None).rules['GENERAL']['CRATEMINIMUM'], '3')

    def test_nested_original_resources(self):
        self.write('RA2.MIX', mix({'local.mix': mix({'rules.ini': b'[GENERAL]\nValue=original',
                                                  'art.ini': b'[IMAGE]\nVoxel=no'}),
                                   'cache.mix': mix({'isotem.pal': b'palette'})}))
        resource = mod.ModResources(self.root, None)
        self.assertEqual(resource.version, 'ra2')
        self.assertEqual(resource.get(['cache.mix'], 'isotem.pal'), b'palette')

    def test_settings_migration_and_failed_save(self):
        game = self.root/'game'; game.mkdir()
        (game/'rulesmd.ini').write_bytes(b'[GENERAL]\nValue=present')
        self.write('profiles/local.json', json.dumps({'root': str(game), 'search_order': ['obsolete.mix'],
                                                    'expected_sha256': {'unknown.dll': 'bad'}}).encode())
        with patch.object(mod, 'ROOT', self.root):
            self.assertTrue(mod.status()['ready'])
            self.assertFalse((self.root/'profiles/local.json').exists())
            saved = mod.profile_path().read_bytes()
            self.assertEqual(json.loads(saved), {'root': str(game), 'baseSource':'auto', 'baseRoot':''})
            with self.assertRaises(ValueError):
                mod.configure(str(self.root/'missing'))
            self.assertEqual(saved, mod.profile_path().read_bytes())
            mod.configure('')
            self.assertFalse(mod.status()['configured'])

    def test_report_keeps_root_and_rejects_changed_assets(self):
        self.write('rulesmd.ini', b'[GENERAL]\nValue=present')
        found = mod.discover(self.root)
        meta = dict(resourceRoot=str(self.root), resourceFingerprint=found['fingerprint'])
        with patch.object(mod, 'selected_root', return_value='another-directory'):
            self.assertEqual(mod.root_for_report(meta), str(self.root))
        self.write('unrelated.log', b'new log')
        self.assertEqual(mod.root_for_report(meta), str(self.root))
        self.write('artmd.ini', b'[IMAGE]\nVoxel=yes')
        with self.assertRaisesRegex(ValueError, '已变化'):
            mod.root_for_report(meta)

    def test_nonstandard_mix_keeps_physical_bounds(self):
        from ra2mod import Resources
        raw = mix({'rules.ini': b'[GENERAL]\nCrateMinimum=3', 'art.ini': b'[IMAGE]\nVoxel=no'})
        count, size = struct.unpack_from('<HI', raw)
        # Common nonstandard indices contain sentinel entries and an unreliable
        # body-size field. Valid entries still point into the physical payload.
        damaged = struct.pack('<IHI', 0, count+1, 1)+raw[6:6+12*count]+struct.pack('<III',mix_id('unreadable.dat'),0xffffffff,0xffffffff)+raw[6+12*count:]
        self.write('custom-assets.mix', damaged)
        with self.assertRaisesRegex(ValueError, 'entry exceeds body'):
            Resources(self.root, ['custom-assets.mix'])
        resource = mod.ModResources(self.root, None)
        self.assertEqual(resource.rules['GENERAL']['CRATEMINIMUM'], '3')
        self.assertTrue(any('实际文件边界' in issue for issue in resource.discovery['issues']))
        with self.assertRaisesRegex(ValueError, 'outside the file'):
            resource.get([], 'unreadable.dat')

    def test_renderer_profile_names_order_theaters_and_multiple_roots(self):
        self.write('base.mix', mix({'rulesmd.ini':b'[TYPE]\nValue=stock','artmd.ini':b'[OLD]\nVoxel=no'}))
        self.write('low-assets.mix', mix({'rulesx.ini':b'[TYPE]\nValue=low','artx.ini':b'[OLD]\nImage=OLD'}))
        self.write('high-assets.mix', mix({'rulesx.ini':b'[TYPE]\nValue=high','artx.ini':b'[OLD]\nImage=OLD\n[NEW] : Inline title\nImage=NEW\n[CHILD]:[OLD]\nImage=CHILD'}))
        self.write('extra.ini', b'[TYPE]\nExtra=yes')
        self.write('surface.ini', b'[TileSet0000]\nTilesInSet=1\nFileName=custom\nSetName=Land')
        for name in ('ground-a.pal','ground-b.pal','unit-a.pal'):
            self.write(name, bytes(768))
        config = b'<ModConfig><Engine>YurisRevenge</Engine><Directories><string>../</string></Directories><ExtraMixes><string>high-assets.mix</string><string>low-assets.mix</string></ExtraMixes><CustomRulesIniFiles><string>rulesx.ini</string><string>extra.ini</string></CustomRulesIniFiles><CustomArtIniFiles><string>artx.ini</string></CustomArtIniFiles><Theaters><TheaterSettings><Type>Temperate</Type><TheaterIni>surface.ini</TheaterIni><Extension>.tem</Extension><IsoPaletteName>ground-a.pal</IsoPaletteName><UnitPaletteName>unit-a.pal</UnitPaletteName><NewTheaterChar>90</NewTheaterChar></TheaterSettings></Theaters></ModConfig>'
        self.write('Renderer/example.xml', config)
        resource = mod.ModResources(self.root, None)
        self.assertEqual(resource.rules['TYPE'], {'VALUE':'high','EXTRA':'yes'})
        self.assertEqual(resource.art['OLD']['IMAGE'], 'OLD')
        self.assertEqual(resource.art['NEW']['IMAGE'], 'NEW')
        self.assertTrue(any(e['code']=='unsupported-inheritance-or-list-syntax' for e in resource.context.issues))
        theater = resource.theater('TEMPERATE')
        self.assertEqual(theater['configFile'], 'surface.ini')
        self.assertEqual(theater['newTheaterChar'], 'z')
        self.assertEqual(theater['palettes']['unit'], 'unit-a.pal')
        from realmap_objects import ObjectPainter
        theater['effectiveRules']=resource.rules
        theater['palettes']=dict(theater['palettes'],unit='Unit-A.PAL')
        painter=ObjectPainter(resource,theater,self.root/'preview')
        self.assertEqual(painter.colors({},'Neutral')[1], 'unit-a.pal')
        self.write('explicit.pal', bytes(768))
        self.assertEqual(painter.colors({'PALETTE':'explicit.pal'},'Neutral')[1], 'explicit.pal')
        from map_results import _dependency_names
        self.assertIn('extra.ini', _dependency_names(resource))
        profile = self.root/'Renderer/example.xml';stat=profile.stat();before=resource.discovery['fingerprint']
        profile.write_bytes(config.replace(b'ground-a.pal',b'ground-b.pal'));os.utime(profile,ns=(stat.st_atime_ns,stat.st_mtime_ns))
        self.assertNotEqual(before, mod.discover(self.root)['fingerprint'], 'Small XML profiles are hashed even with preserved size/mtime')

    def test_profile_selection_and_unsafe_paths(self):
        from mod_resource_profile import profile_for_root,parse_profile
        self.write('rulesmd.ini', b'[GENERAL]\nValue=stock')
        template='<ModConfig><Engine>YurisRevenge</Engine><Directories><string>../</string></Directories><CustomRulesIniFiles><string>{}</string></CustomRulesIniFiles><CustomArtIniFiles><string>artx.ini</string></CustomArtIniFiles></ModConfig>'
        self.write('Renderer/a.xml', template.format('rulesa.ini').encode())
        self.write('Renderer/b.xml', template.format('rulesb.ini').encode())
        profile,warnings=profile_for_root(self.root);self.assertIsNone(profile);self.assertTrue(warnings)
        self.write('Renderer/gui_settings.xml',b'<configuration><setting name="modconfig">True</setting><setting name="modconfigfile">b.xml</setting></configuration>')
        self.assertEqual(profile_for_root(self.root)[0]['rules'],['rulesb.ini'])
        absolute=(self.root/'Renderer/B.XML').as_posix()
        self.write('Renderer/gui_settings.xml',f'<configuration><setting name="modconfig"><value>True</value></setting><setting name="modconfigfile"><value>{absolute}</value></setting></configuration>'.encode())
        self.assertEqual(profile_for_root(self.root)[0]['rules'],['rulesb.ini'])
        with self.assertRaises(ValueError):
            parse_profile(template.format('../outside.ini').encode(),self.root/'Renderer/b.xml',self.root)
        with self.assertRaises(ValueError):
            parse_profile(b'<!DOCTYPE x><ModConfig/>',self.root/'Renderer/b.xml',self.root)

    def test_map_appends_and_repeated_rule_sections_keep_structural_checks(self):
        from realmap_format import ini
        raw=b'[SuperWeaponTypes]\n+=A\n+=B\n[TEST]\nValue=one\n[TEST]\nOther=yes\nValue=two\n'
        with self.assertRaises(ValueError):ini(raw,True)
        duplicates=[];parsed=ini(raw,True,append_lists=True,relaxed_sections={'TEST','SUPERWEAPONTYPES'},rule_duplicates=duplicates)
        self.assertEqual(list(parsed['SUPERWEAPONTYPES'].values()),['A','B'])
        self.assertEqual(parsed['TEST'],{'VALUE':'two','OTHER':'yes'});self.assertEqual(len(duplicates),2)
        for section in ('Map','Basic','Waypoints','Structures','IsoMapPack5'):
            with self.assertRaises(ValueError):ini(f'[{section}]\nValue=one\n[{section}]\nValue=two',True,relaxed_sections={section.upper()})

    def test_map_context_does_not_reapply_append_indices_over_base_list(self):
        import hashlib
        from map_results import resource_context
        self.write('rulesmd.ini',b'[VehicleTypes]\n0=BASE\n[BASE]\nImage=BASE\n')
        self.write('artmd.ini',b'[BASE]\nVoxel=yes')
        self.write('snowmd.ini',b'[General]\nName=Snow')
        self.write('isosno.pal',bytes(768))
        raw=b'[Basic]\nName=Append fixture\n[Map]\nSize=0,0,20,20\nLocalSize=1,1,18,18\nTheater=SNOW\n[VehicleTypes]\n+=FIRST\n+=SECOND\n[FIRST]\nImage=BASE\n[SECOND]\nImage=BASE\n'
        self.write('source.map',raw);resource=mod.ModResources(self.root,self.root/'source.map')
        theater=resource.theater('SNOW');meta=dict(version='directory',sourceSha256=hashlib.sha256(raw).hexdigest(),resourceRoot=str(self.root),
            resourceFingerprint=resource.discovery['fingerprint'],theater='SNOW',theaterSha256=theater['configSha256'],
            rulesSha256=hashlib.sha256(resource.rules_bytes).hexdigest(),artSha256=resource.art_hash)
        _,loaded=resource_context(dict(metadata=meta),self.root/'result.json')
        self.assertEqual(list(loaded['effectiveRules']['VEHICLETYPES'].values()),['BASE','FIRST','SECOND'])


if __name__ == '__main__':
    unittest.main()
