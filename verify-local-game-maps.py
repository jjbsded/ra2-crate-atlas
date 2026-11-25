"""Relocatable catalogs, safe selection and generic archive discovery."""
from pathlib import Path
import hashlib,os,struct,tempfile,unittest
from unittest.mock import patch
import local_game_maps as maps
from ra2mod import mix_id

def map_bytes(name='Map',multi='yes'):
    return f'[Basic]\nName={name}\nMultiplayerOnly={multi}\n[Map]\nSize=0,0,40,50\nTheater=SNOW\n[IsoMapPack5]\n1=fixture\n[Waypoints]\n0=10010\n1=20020\n'.encode('utf8')

def mix(files,db=True):
    files=dict(files)
    if db:files['local mix database.dat']=b'XCC by Olaf van der Spek'.ljust(52,b'\0')+b'\0'.join(name.encode() for name in files)+b'\0'
    body=b'';index=[]
    for name,value in files.items():index.append(struct.pack('<III',mix_id(name),len(body),len(value)));body+=value
    return struct.pack('<HI',len(index),len(body))+b''.join(index)+body

class CatalogTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir=Path(__file__).parent/'output');self.root=Path(self.tmp.name)
        (self.root/'rulesmd.ini').write_text('[General]\nCrateMinimum=2')
        (self.root/'artmd.ini').write_text('[IMAGE]\nVoxel=no')
    def tearDown(self):self.tmp.cleanup()
    def write(self,name,data):
        p=self.root/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data);return p
    def test_loose_override_nested_nameless_and_registrations(self):
        self.write('ra2md.mix',mix({'mapsmd03.mix':mix({'sov01umd.map':map_bytes('Old', 'no')}), 'localmd.mix':mix({'battlemd.ini':b'[Battles]\n0=Mission\n[Mission]\nScenario=sov01umd.map\nDescription=Fixed mission'})}))
        self.write('expandmd99.mix',mix({'island.map':map_bytes('Island'),'missionsmd.pkt':b'[MultiMaps]\n0=island\n[island]\nDescription=Island menu\nGameMode=navalwar'}))
        self.write('unknown.mix',mix({'secret.map':map_bytes('Nameless')},False))
        fixed=self.write('SOV01UMD.MAP',map_bytes('Fixed','no'))
        self.write('CustomFolder/Loose.yrm',map_bytes('<b>Literal name</b>'))
        self.write('backups/old.map',map_bytes('Backup'))
        catalog=maps.catalog(self.root);entries=catalog['maps'];self.assertEqual(len(entries),5)
        active=next(e for e in entries if e['source']=='SOV01UMD.MAP');self.assertEqual(active['name'],'Fixed mission');self.assertEqual(active['kind'],'campaign')
        old=next(e for e in entries if e['source'].endswith('::sov01umd.map'));self.assertEqual(old['shadowedBy'],'SOV01UMD.MAP')
        self.assertEqual(maps.select(self.root,active['id'],catalog['catalog'])[0],fixed.read_bytes())
        island=next(e for e in entries if e['file']=='island.map');self.assertEqual(island['name'],'Island menu');self.assertEqual(island['modes'],'navalwar')
        self.assertTrue(any(e['name']=='Nameless' and e['file'].startswith('unnamed-') for e in entries))
        self.assertTrue(any(e['name']=='<b>Literal name</b>' for e in entries))
        for e in entries:self.assertEqual(hashlib.sha256(maps.select(self.root,e['id'],catalog['catalog'])[0]).hexdigest(),e['sha256'])
    def test_invalid_ids_content_changes_and_refresh(self):
        file=self.write('mission.map',map_bytes('Before'))
        catalog=maps.catalog(self.root);entry=catalog['maps'][0]
        for identity,token in [('../mission.map',catalog['catalog']),(entry['id'],'expired')]:
            with self.assertRaises(ValueError):maps.select(self.root,identity,token)
        stamp=file.stat();file.write_bytes(file.read_bytes().replace(b'Before',b'After!'));os.utime(file,ns=(stamp.st_atime_ns,stamp.st_mtime_ns))
        with self.assertRaisesRegex(ValueError,'内容已变化'):maps.select(self.root,entry['id'],catalog['catalog'])
        updated=maps.catalog(self.root,refresh=True);self.assertNotEqual(updated['catalog'],catalog['catalog'])
        with self.assertRaises(ValueError):maps.select(self.root,entry['id'],catalog['catalog'])
    def test_registered_ini_map_and_cache_invalidation(self):
        self.write('INI/Battle.ini',b'[Battles]\n0=A\n[A]\nScenario=actual.ini\nDescription=Scenario')
        self.write('actual.ini',map_bytes('INI map','no'))
        result=maps.catalog(self.root);self.assertEqual(result['maps'][0]['file'],'actual.ini')
        self.write('Maps/new.map',map_bytes('New'))
        self.assertEqual(len(maps.catalog(self.root)['maps']),1)
        self.assertEqual(len(maps.catalog(self.root,refresh=True)['maps']),2)
        other=self.root/'other';other.mkdir()
        with self.assertRaises(ValueError):maps.select(other,result['maps'][0]['id'],result['catalog'])
    def test_toy_has_no_local_picker(self):
        import importlib
        html=importlib.import_module('build-toy').page(Path(__file__).parent/'maps.html')
        self.assertNotIn('id="loadLocalMap"',html);self.assertNotIn('src="local-maps-ui.js',html)
    def test_bad_name_index_does_not_hide_readable_maps(self):
        raw=bytearray(mix({'island.map':map_bytes('Still readable')}))
        # The second entry is the local name DB, not the map payload.
        struct.pack_into('<I',raw,6+12+4,0xffffffff)
        self.write('custom.mix',raw)
        result=maps.catalog(self.root)
        self.assertEqual(len(result['maps']),1);self.assertEqual(result['maps'][0]['name'],'Still readable')
        self.assertTrue(result['warnings']);self.assertEqual(maps.select(self.root,result['maps'][0]['id'],result['catalog'])[0],map_bytes('Still readable'))

    def test_legacy_mmx_packages_use_map_registration_and_safe_selection(self):
        raw=map_bytes('Internal map name')
        package=self.write('Bonus.MMX',mix({'bonus.map':raw,'bonus.pkt':b'[MultiMaps]\n0=bonus\n[bonus]\nDescription=MMX menu name\nGameMode=battle'},db=False))
        original=package.read_bytes()
        result=maps.catalog(self.root);self.assertEqual(len(result['maps']),1)
        entry=result['maps'][0]
        self.assertEqual(entry['source'],'Bonus.MMX::bonus.map')
        self.assertEqual(entry['name'],'MMX menu name')
        self.assertEqual(entry['kind'],'multiplayer')
        self.assertEqual(entry['registry'].casefold(),'Bonus.MMX::bonus.pkt'.casefold())
        self.assertEqual(maps.select(self.root,entry['id'],result['catalog'])[0],raw)
        self.assertEqual(maps.catalog(self.root,refresh=True)['maps'][0]['id'],entry['id'])
        self.assertEqual(package.read_bytes(),original)
        package.write_bytes(mix({'bonus.map':map_bytes('Changed map')}))
        with self.assertRaisesRegex(ValueError,'地图资源包已变化'):
            maps.select(self.root,entry['id'],result['catalog'])

if __name__=='__main__':unittest.main()
