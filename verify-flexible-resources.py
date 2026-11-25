"""Relocatable MOD/base combinations, snapshots, and map selection regressions."""
from pathlib import Path
import hashlib,json,os,struct,tempfile,unittest
from unittest.mock import patch
import realmap_mod as mod
import local_game_maps as maps
from ra2mod import mix_id

def mix(files):
    files=dict(files);files['local mix database.dat']=b'XCC by Olaf van der Spek'.ljust(52,b'\0')+b'\0'.join(n.encode() for n in files)+b'\0'
    body=b'';index=[]
    for name,raw in files.items():index.append(struct.pack('<III',mix_id(name),len(body),len(raw)));body+=raw
    return struct.pack('<HI',len(index),len(body))+b''.join(index)+body

def map_bytes(name):return ('[Basic]\nName='+name+'\n[Map]\nSize=0,0,8,8\nTheater=TEMPERATE\n[IsoMapPack5]\n1=fixture\n').encode()

class FlexibleTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir=mod.ROOT/'output');self.folder=Path(self.tmp.name);self.root=self.folder/'Mods'/'Example';self.root.mkdir(parents=True)
        self.base=self.folder/'Games'/'Original';self.base.mkdir(parents=True)
        local={'rules.ini':b'[General]\nCrateMinimum=2','art.ini':b'[BODY]\nVoxel=no','temperat.ini':b'[TileSet0000]\nTilesInSet=1\nFileName=clear\nSetName=Land'}
        (self.base/'ra2.mix').write_bytes(mix({'local.mix':mix(local),'cache.mix':mix({'isotem.pal':bytes(768),'unittem.pal':bytes(768)}),'conquer.mix':mix({'body.shp':b'base body'})}))
        (self.root/'rules.ini').write_text('[General]\nCrateMinimum=5')
        self.selection=dict(root=str(self.root),baseSource='directory',baseRoot=str(self.base))
    def tearDown(self):self.tmp.cleanup()
    def test_buff_radius_uses_map_mod_and_selected_base(self):
        from map_results import default_buff_radius
        (self.base/'rules.ini').write_text('[CrateRules]\nCrateRadius=6')
        res = mod.ModResources(self.selection, None)
        self.assertEqual(default_buff_radius({}, res), '6')
        (self.root/'rules.ini').write_text('[CrateRules]\nCrateRadius=4')
        res = mod.ModResources(self.selection, None)
        self.assertEqual(default_buff_radius({}, res), '4')
        self.assertEqual(default_buff_radius({'CRATERULES': {'CRATERADIUS': '2.5'}}, res), '2.5')
    def test_unrelated_base_and_mod_package_precedence(self):
        (self.base/'body.shp').write_bytes(b'base loose');(self.base/'rules.ini').write_text('[Wrong]\nValue=base loose')
        (self.root/'rules.ini').unlink();(self.root/'expand99.mix').write_bytes(mix({'rules.ini':b'[General]\nCrateMinimum=7','body.shp':b'mod archive'}))
        res=mod.ModResources(self.selection,None)
        self.assertEqual(res.rules,{'GENERAL':{'CRATEMINIMUM':'7'}});self.assertEqual(res.get([],'body.shp'),b'mod archive')
        self.assertIn('BODY',res.art);self.assertEqual(res.theater('TEMPERATE')['configFile'],'temperat.ini')
        (self.root/'body.shp').write_bytes(b'mod loose');self.assertEqual(mod.ModResources(self.selection,None).get([],'body.shp'),b'mod loose')
        with self.assertRaises(ValueError):res.get([],'../../Games/Original/ra2.mix')
    def test_bundled_base_honors_mod_engine_and_uses_no_parent(self):
        (self.base/'ra2md.mix').write_bytes(mix({'localmd.mix':mix({'rulesmd.ini':b'[YR]\nValue=yr'})}))
        (self.root.parent/'ra2.mix').write_bytes(b'wrong parent')
        selection=dict(root=str(self.root),baseSource='builtin')
        with patch('original_resources.resolve',return_value=(str(self.base/'ra2.mix'),str(self.base/'ra2md.mix'))):
            res=mod.ModResources(selection,None)
            self.assertEqual(res.version,'ra2');self.assertEqual(res.discovery['baseMode'],'builtin')
            self.assertNotIn('ra2md.mix',res.discovery['config']['base_search_order'])
            self.assertEqual(res.get([],'body.shp'),b'base body')
            self.assertNotIn('BODY',res.rules)
    def test_map_preview_accepts_packed_terrain_without_basic(self):
        map_file = self.root/'unnamed.map'
        data = b'[Map]\nSize=0,0,8,8\nTheater=TEMPERATE\n[IsoMapPack5]\n1=fixture\n'
        map_file.write_bytes(data)
        catalog = maps.catalog(self.selection)
        self.assertTrue(any(row['source']=='unnamed.map' for row in catalog['maps']))
        res = mod.ModResources(self.selection, map_file)
        self.assertEqual(res.rules['OVERLAYTYPES'], {})
        self.assertEqual(map_file.read_bytes(), data)
        with self.assertRaises(ValueError):
            mod.Context(res.discovery['config'], map_file)
        map_file.write_bytes(b'[Map]\nSize=0,0,8,8\n')
        with self.assertRaises(ValueError):
            mod.ModResources(self.selection, map_file)

    def test_complete_install_and_base_only_selection(self):
        (self.root/'ra2.mix').write_bytes((self.base/'ra2.mix').read_bytes())
        found=mod.discover(dict(root=str(self.root),baseSource='auto'))
        self.assertIsNone(found['baseRoot']);self.assertEqual(mod.ModResources(found['selection'],None).rules['GENERAL']['CRATEMINIMUM'],'5')
        selection=dict(root='',baseSource='directory',baseRoot=str(self.base))
        found=mod.discover(selection);self.assertEqual(found['config']['root'],str(self.base));self.assertIsNone(found['baseRoot'])
        self.assertTrue(mod.status(selection)['configured']);self.assertEqual(found['selection']['root'],'')
    def test_saved_selection_validation_and_report_snapshot(self):
        settings=self.folder/'settings.json'
        with patch.object(mod,'profile_path',return_value=settings):
            mod.configure(self.selection);self.assertEqual(mod.selected_configuration(),self.selection)
            before=settings.read_bytes()
            with self.assertRaises(ValueError):mod.configure(dict(self.selection,baseRoot=str(self.folder/'missing')))
            self.assertEqual(settings.read_bytes(),before)
            found=mod.discover(self.selection);meta=dict(resourceRoot=str(self.root),resourceSelection=self.selection,resourceFingerprint=found['fingerprint'])
            mod.configure(dict(root=str(self.base),baseSource='auto'))
            self.assertEqual(mod.discovery_for_report(meta)['selection'],self.selection)
            (self.base/'art.ini').write_text('[Changed]\nVoxel=no')
            with self.assertRaisesRegex(ValueError,'已变化'):mod.discovery_for_report(meta)
    def test_map_catalog_configuration_isolation_and_overrides(self):
        (self.root/'expand99.mix').write_bytes(mix({'same.map':map_bytes('MOD map')}));(self.base/'same.map').write_bytes(map_bytes('Base map'))
        (self.base/'custom.mix').write_bytes(mix({'campaign.map':map_bytes('Base campaign')}))
        other=self.base/'OtherMod';other.mkdir();(other/'secret.map').write_bytes(map_bytes('Sibling'))
        cat=maps.catalog(self.selection,refresh=True)
        self.assertFalse(any(e['name']=='Sibling' for e in cat['maps']))
        loser=next(e for e in cat['maps'] if e['name']=='Base map');self.assertTrue(loser['shadowedBy'].endswith('::same.map'))
        for row in cat['maps']:self.assertEqual(hashlib.sha256(maps.select(self.selection,row['id'],cat['catalog'])[0]).hexdigest(),row['sha256'])
        own=dict(root=str(self.root),baseSource='auto');maps.catalog(own,refresh=True)
        with self.assertRaises(ValueError):maps.select(own,loser['id'],cat['catalog'])
    def test_base_loose_include_changes_with_preserved_stat_invalidate_context(self):
        import map_results
        from realmap_format import sha
        (self.root/'rules.ini').write_text('[General]\nCrateMinimum=5\n[#include]\n0=parts/settings.ini\n')
        (self.base/'parts').mkdir();included=self.base/'parts/settings.ini';included.write_text('[General]\nCrateMaximum=9\n')
        raw=b'[Basic]\nName=Snapshot\n[Map]\nSize=0,0,8,8\nTheater=TEMPERATE\n';(self.folder/'source.map').write_bytes(raw)
        res=mod.ModResources(self.selection,self.folder/'source.map');theater=res.theater('TEMPERATE')
        meta=dict(version='directory',resourceRoot=str(self.root),resourceSelection=self.selection,resourceFingerprint=res.discovery['fingerprint'],sourceSha256=sha(raw),rulesSha256=sha(res.rules_bytes),artSha256=res.art_hash,theater='TEMPERATE',theaterSha256=theater['configSha256'])
        report=dict(metadata=meta);path=self.folder/'result.json';map_results._contexts.clear()
        self.assertEqual(map_results.resource_context(report,path)[1]['effectiveRules']['GENERAL']['CRATEMAXIMUM'],'9')
        stat=included.stat();included.write_text('[General]\nCrateMaximum=8\n');os.utime(included,ns=(stat.st_atime_ns,stat.st_mtime_ns))
        with self.assertRaisesRegex(ValueError,'不一致'):map_results.resource_context(report,path)
        map_results._contexts.clear()
    def test_invalid_modes_and_missing_mod_payload_rejected(self):
        for selection in (dict(self.selection,baseSource='unknown'),dict(self.selection,baseRoot=''),dict(self.selection,baseRoot=42)):
            with self.assertRaises(ValueError):mod.discover(selection)
        (self.root/'rules.ini').unlink()
        with self.assertRaises(ValueError):mod.discover(self.selection)

if __name__=='__main__':unittest.main()
