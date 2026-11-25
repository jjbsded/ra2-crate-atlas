"""MOD overlays share only their direct parent's original packages."""
from pathlib import Path
import os,struct,tempfile,unittest
import realmap_mod as mod
from ra2mod import mix_id,Resources

def mix(files):
    body=bytearray();index=bytearray()
    for name,raw in files.items():
        index+=struct.pack('<III',mix_id(name),len(body),len(raw));body+=raw
    return struct.pack('<HI',len(files),len(body))+index+body

class SharedGameTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir=mod.ROOT/'output');self.base=Path(self.tmp.name).resolve();self.root=self.base/'Selected';self.root.mkdir()
        self.base_files={'local.mix':mix({'rules.ini':b'[BASE]\nValue=base','art.ini':b'[BODY]\nVoxel=no','temperat.ini':b'[TileSet0000]\nTilesInSet=1\nFileName=clear\nSetName=Land'}),
            'cache.mix':mix({'isotem.pal':bytes(768),'unittem.pal':bytes(768)}),'conquer.mix':mix({'body.shp':b'base sprite'})}
        self.write_base();self.write('rules.ini',b'[MOD]\nValue=selected')
    def tearDown(self):self.tmp.cleanup()
    def write_base(self): (self.base/'ra2.mix').write_bytes(mix(self.base_files))
    def write(self,name,raw):
        path=self.root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw)
    def test_mod_packages_win_base_loose_and_other_mods_are_excluded(self):
        (self.root/'rules.ini').unlink();self.write('expand99.mix',mix({'rules.ini':b'[MOD]\nValue=archive','body.shp':b'mod sprite'}))
        (self.base/'rules.ini').write_bytes(b'[WRONG]\nValue=loose active mod')
        (self.base/'expand99.mix').write_bytes(mix({'rules.ini':b'[WRONG]\nValue=active package','body.shp':b'wrong sprite'}))
        sibling=self.base/'Other';sibling.mkdir();(sibling/'other.shp').write_bytes(b'sibling')
        resource=mod.ModResources(self.root,None)
        self.assertEqual(resource.rules,{'MOD':{'VALUE':'archive'}})
        self.assertEqual(resource.get([],'body.shp'),b'mod sprite')
        self.assertIn('BODY',resource.art);self.assertEqual(resource.theater('TEMPERATE')['configFile'],'temperat.ini')
        self.assertEqual(resource.discovery['baseRoot'],str(self.base))
        with self.assertRaises(ValueError):resource.get([],'Other/other.shp')
        self.write('body.shp',b'loose mod');self.assertEqual(mod.ModResources(self.root,None).get([],'body.shp'),b'loose mod')
    def test_primary_engine_wins_parent_with_both_games(self):
        (self.base/'ra2md.mix').write_bytes(mix({'localmd.mix':mix({'rulesmd.ini':b'[YR]\nValue=YR','artmd.ini':b'[YR]\nImage=Y'})}))
        self.assertEqual(mod.discover(self.root)['engineVersion'],'ra2')
        self.write('rulesmd.ini',b'[YR]\nValue=mod')
        self.base_files['local.mix']=mix({'artmd.ini':b'[YR]\nImage=Y','temperatmd.ini':b'[General]\nName=YR','rules.ini':b'[BASE]\nValue=base'})
        self.write_base();self.assertEqual(mod.discover(self.root)['engineVersion'],'yr')
    def test_fingerprint_tracks_base_but_not_siblings_or_active_overrides(self):
        first=mod.discover(self.root)['fingerprint']
        other=self.base/'Other';other.mkdir();(other/'rules.ini').write_bytes(b'changed sibling')
        (self.base/'expand99.mix').write_bytes(b'active mod');(self.base/'rules.ini').write_bytes(b'active loose')
        self.assertEqual(mod.discover(self.root)['fingerprint'],first)
        self.base_files['extra.txt']=b'base changed';self.write_base()
        self.assertNotEqual(mod.discover(self.root)['fingerprint'],first)
    def test_asset_only_mod_can_use_base_rules_but_empty_folder_cannot(self):
        (self.root/'rules.ini').unlink();self.write('body.shp',b'custom graphics')
        self.assertIn('BASE',mod.ModResources(self.root,None).rules)
        (self.root/'body.shp').unlink()
        with self.assertRaises(ValueError):mod.discover(self.root)
    def test_complete_install_does_not_inherit_parent(self):
        (self.root/'ra2.mix').write_bytes(mix(self.base_files))
        self.assertIsNone(mod.discover(self.root)['baseRoot'])
    def test_shared_context_rejects_paths_into_siblings_or_other_roots(self):
        with self.assertRaises(ValueError):Resources(self.root,[],base_root=self.base/'Elsewhere')
        with self.assertRaises(ValueError):Resources(self.root,[],base_root=self.base,base_mounts=['Other/pack.mix'])
        resource=mod.ModResources(self.root,None)
        with self.assertRaises(ValueError):resource.get([],'../rules.ini')
    def test_missing_shared_core_resource_is_not_reported_ready(self):
        self.base_files['cache.mix']=mix({'isotem.pal':bytes(768)});self.write_base()
        result=mod.status(self.root)
        self.assertFalse(result['ready']);self.assertIn('unittem.pal',result['reason'])

    def test_map_catalog_isolates_siblings_and_prioritizes_mod_archives(self):
        import hashlib
        import local_game_maps as maps
        def raw(name):return f'[Basic]\nName={name}\nMultiplayerOnly=yes\n[Map]\nSize=0,0,20,20\nTheater=TEMPERATE\n[IsoMapPack5]\n1=fixture\n'.encode()
        self.write('expand99.mix',mix({'Override.map':raw('MOD map'),'missions.pkt':b'[MultiMaps]\n0=Override'}))
        self.write('Maps/Local.map',raw('Local map'))
        (self.base/'Override.map').write_bytes(raw('Base map'))
        (self.base/'Plain.map').write_bytes(raw('Shared plain'))
        (self.base/'Maps01.mix').write_bytes(mix({'campaign.map':raw('Shared campaign')}))
        other=self.base/'Other';other.mkdir();(other/'Secret.map').write_bytes(raw('Wrong sibling'))
        cat=maps.catalog(self.root,refresh=True);rows=cat['maps']
        self.assertEqual(len(rows),5)
        self.assertFalse(any(r['name']=='Wrong sibling' for r in rows))
        winner=next(r for r in rows if r['name']=='MOD map')
        loser=next(r for r in rows if r['name']=='Base map')
        self.assertEqual(loser['shadowedBy'],winner['source'])
        self.assertTrue(loser['source'].startswith('@base/'))
        for row in rows:
            self.assertEqual(hashlib.sha256(maps.select(self.root,row['id'],cat['catalog'])[0]).hexdigest(),row['sha256'])

if __name__=='__main__':unittest.main()
