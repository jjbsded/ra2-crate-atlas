"""Relocatable catalogs, safe selection and generic archive discovery."""
from pathlib import Path
import base64,hashlib,os,struct,tempfile,unittest
from unittest.mock import patch
import lzokay
import local_game_maps as maps
from ra2mod import mix_id
from local_map_preview import properties, picker_preview

def map_bytes(name='Map',multi='yes'):
    return f'[Basic]\nName={name}\nMultiplayerOnly={multi}\n[Map]\nSize=0,0,40,50\nTheater=SNOW\n[IsoMapPack5]\n1=fixture\n[Waypoints]\n0=10010\n1=20020\n'.encode('utf8')

def csf(entries, language=0):
    raw = bytearray(b' FSC'+struct.pack('<5I',3,len(entries),len(entries),0,language))
    for key, value in entries.items():
        label, text = key.encode('ascii'), value.encode('utf-16le')
        raw.extend(b' LBL'+struct.pack('<2I',1,len(label))+label)
        raw.extend(b' RTS'+struct.pack('<I',len(text)//2)+bytes(v^255 for v in text))
    return bytes(raw)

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
    def test_preview_uses_effective_rules_and_only_multiplayer_starts(self):
        stock={'CRATERULES':{'CRATEMAXIMUM':'255','CRATEMINIMUM':'1','CRATERADIUS':'3'},
               'BUILDINGTYPES':{'1':'YARD','2':'LAMP'},'YARD':{'TECHLEVEL':'4'},'LAMP':{'TECHLEVEL':'-1'}}
        rules={**stock,'CRATERULES':{**stock['CRATERULES'],'CRATEMINIMUM':'8'}}
        scenario={'MAP':{'SIZE':'0,0,20,20'},'BASIC':{'PLAYER':'House'},
                  'WAYPOINTS':{'0':'20010','3':'10020','90':'18017'},
                  'HOUSE':{'TECHLEVEL':'2'},'CRATERULES':{'CRATERADIUS':'5'},
                  'MULTIPLAYERDIALOGSETTINGS':{'TECHLEVEL':'6','CRATES':'no'},'YARD':{'TECHLEVEL':'11'},'LAMP':{'TECHLEVEL':'-1'}}
        multi=properties(scenario,rules,'multiplayer',[2,4],stock)
        self.assertEqual((multi['maximum'],multi['minimum'],multi['radius']),('255','8','5'))
        self.assertEqual((multi['tech'],multi['disabled'],multi['players']),(6,['YARD'],[2,4]))
        self.assertEqual([s[0] for s in multi['starts']],[1,4])
        for kind in ('campaign','other'):
            info=properties(scenario,rules,kind,2,stock)
            self.assertEqual((info['tech'],info['disabled']),(2,['YARD']))
            self.assertEqual((info['maximum'],info['minimum'],info['radius']),('255','8','5'))
            self.assertTrue({'cratesOff','cncnetCrates'}.isdisjoint(info))
            self.assertTrue({'players','starts','perHuman'}.isdisjoint(info))
            self.assertEqual(properties({**scenario,'BASIC':{}},rules,kind,2,stock)['tech'],6)
        self.assertNotIn('perHuman',multi)

    def test_partial_preview_keeps_map_declarations_without_game_rules(self):
        raw=map_bytes()+b'[CrateRules]\nCrateMinimum=0\n[MultiplayerDialogSettings]\nTechLevel=4\nCrates=no\n'
        for kind in ('campaign','other'):
            info=picker_preview(raw,None,kind)
            self.assertTrue(info['rulesUnavailable'])
            self.assertEqual((info['minimum'],info['tech']),('0',4))
            self.assertTrue({'cratesOff','cncnetCrates'}.isdisjoint(info))
            self.assertTrue({'maximum','radius','disabled','starts','players'}.isdisjoint(info))
    def test_custom_map_forced_crates(self):
        for cfg,expected in [
            ('[ForcedOptions]\nchkCrates=true', True),
            ('[ForcedOptions]\nchkCrates=false', False),
            ('[ForcedOptions]\nchkCrates=1', None),
            ('[ForcedOptions]\nchkCrates=true\n[ForcedSpawnIniOptions]\nCrates=0', False),
            ('[ForcedSpawnIniOptions]\nCrates=1', True),
            ('[OtherOptions]\nchkCrates=false', None)
        ]:
            info=picker_preview(map_bytes()+cfg.encode(),None,'multiplayer')
            self.assertIs(info.get('cncnetCrates'),expected,cfg)

    def test_catalog_and_preview_agree_on_maximum_player_count(self):
        raw=map_bytes().replace(b'1=20020',b'1=20020\n2=30030\n3=0\n8=40040')
        self.write('starts.yrm',raw)
        self.write('capped.yrm',raw.replace(b'[Basic]',b'[Basic]\nMaxPlayer=1'))
        self.write('registered.map',raw)
        self.write('missionsmd.pkt',b'[MultiMaps]\n0=registered\n[registered]\nMaxPlayers=2')
        catalog=maps.catalog(self.root)
        rows={e['file']:e for e in catalog['maps']}
        for filename,maximum in [('starts.yrm',3),('capped.yrm',1),('registered.map',2)]:
            entry=rows[filename]
            self.assertEqual(entry['playerRange'][1],maximum)
            selected=maps.select(self.root,entry['id'],catalog['catalog'])[2]
            self.assertEqual(selected['players'],entry['playerRange'])

    def test_player_markers_follow_the_image_actually_used(self):
        def pack(raw):
            block=lzokay.compress(raw)
            return base64.b64encode(struct.pack('<HH',len(block),len(raw))+block)
        tiles=pack(struct.pack('<hhIBBB',8,19,0,0,2,0))
        rgb=pack(bytes(40*20*3))
        raw=(b'[Map]\nSize=0,0,20,20\nLocalSize=5,5,10,10\n[Waypoints]\n0=19008\n1=18018\n'
             b'[IsoMapPack5]\n1='+tiles+b'\n[Preview]\nSize=0,0,40,20\n[PreviewPack]\n1=')
        with patch('local_map_preview._stock_rules',return_value={}),patch(
                'local_map_preview._radar_colors',return_value={(0,0):((1,2,3),(4,5,6))}):
            full=picker_preview(raw+rgb,'yr','multiplayer',[2,2])
            cropped=picker_preview(raw+b'invalid','yr','multiplayer',[2,2])
        self.assertTrue(full.get('image') and cropped.get('image'))
        self.assertEqual(full['starts'],[[1,.225,.1125],[2,.5,.3875]])
        self.assertEqual(cropped['starts'],[[2,.5,.275]])

    def test_launcher_multiplayer_registry_matches_exact_loose_path(self):
        self.write('Resources/ClientDefinitions.ini',b'[Settings]\nMPMapsPath=Config/custom.ini')
        self.write('Config/custom.ini',b'[MultiMaps]\n0=Maps\\Battle\\island\n1=Maps\\Battle\\delta\n'
                   b'[Maps\\Battle\\island]\nDescription=Menu title\nGameModes=Battle,FFA\nMinPlayers=1\nMaxPlayers=8\n'
                   b'ForcedOptions=defaults, mapOverride\n[defaults]\nchkCrates=true\n[mapOverride]\nchkCrates=false')
        raw=map_bytes('Island title').replace(b'MultiplayerOnly=yes',b'GameMode=standard')
        self.write('Maps/Battle/island.map',raw)
        self.write('Maps/Battle/delta.map',map_bytes('Delta','no'))
        self.write('Maps/Other/island.map',raw)
        self.write('extra.mix',mix({'island.map':raw}))
        catalog=maps.catalog(self.root)
        rows={e['source']:e for e in catalog['maps']}
        island=rows['Maps/Battle/island.map']
        self.assertEqual((island['kind'],island['name'],island['playerRange'],island['modes']),
                         ('multiplayer','Island title',[1,8],'Battle,FFA'))
        self.assertEqual(rows['Maps/Battle/delta.map']['kind'],'multiplayer')
        self.assertIs(maps.select(self.root,island['id'],catalog['catalog'])[2]['cncnetCrates'],False)
        self.assertIsNone(rows['Maps/Battle/delta.map']['cncnetCrates'])
        self.assertNotIn('cncnetCrates',rows['Maps/Other/island.map'])
        self.assertEqual(rows['Maps/Other/island.map']['kind'],'other')
        self.assertEqual(rows['extra.mix::island.map']['kind'],'other')

    def test_disabled_names_follow_effective_uiname_and_stringtable(self):
        self.write('rulesmd.ini',b'[BuildingTypes]\n0=GAYARD\n1=NAYARD\n2=YAYARD\n[GAYARD]\nUIName=Name:Old\n[NAYARD]\nUIName=Name:New\n[YAYARD]\nUIName=Name:Missing')
        self.write('ra2md.csf',csf({'Name:Old':'Old dock','Name:New':'Base dock'}))
        self.write('stringtable01.csf',csf({'Name:New':'MOD dock'}))
        raw=map_bytes().replace(b'[Basic]',b'[GAYARD]\nTechLevel=-1\nUIName=Name:New\n[NAYARD]\nTechLevel=-1\n[YAYARD]\nTechLevel=-1\n[Basic]')
        info=picker_preview(raw,self.root,'multiplayer',2)
        self.assertEqual(info['disabled'],['GAYARD','NAYARD','YAYARD'])
        self.assertEqual(info['disabledNames'],{'GAYARD':'MOD dock','NAYARD':'MOD dock'})
    def test_official_filter_uses_all_source_bytes_and_preserves_campaigns(self):
        original, equivalent = map_bytes('Original'), map_bytes('Other mode')
        sha = lambda raw: hashlib.sha256(raw).hexdigest()
        representative = {'sha256':sha(original)}
        catalog = {'maps':[{'variants':{'yr':representative}, 'sources':[representative,{'sha256':sha(equivalent)}]}]}
        self.write('renamed.yrm', original)
        self.write('multi.mix', mix({'mode.map':equivalent}))
        self.write('mode.map', map_bytes('Modified'))
        self.write('campaign.map', equivalent)
        self.write('battlemd.ini', b'[Mission]\nScenario=campaign.map\nDescription=Campaign')
        with patch.object(maps,'official_catalog',return_value=catalog):
            rows = maps.catalog(self.root)['maps']
        self.assertEqual({r['source'] for r in rows if r.get('officialMultiplayer')}, {'renamed.yrm','multi.mix::mode.map'})
        self.assertEqual(next(r['kind'] for r in rows if r['source']=='campaign.map'), 'campaign')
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
    def test_overridden_official_campaign_keeps_its_slot_and_original_title(self):
        original=map_bytes('Noname','no')
        self.write('ra2md.mix',mix({'localmd.mix':mix({'missionmd.ini':b'[sov01umd.map]\nUIName=Name:First'})}))
        self.write('mapsmd03.mix',mix({'sov01umd.map':original}))
        self.write('langmd.mix',mix({'ra2md.csf':csf({'Name:First':'Stock mission'})}))
        self.write('expandmd99.mix',mix({'sov01umd.map':map_bytes('Remake','no'),
                                          'ra2md.csf':csf({'Name:First':'Mod mission'})}))
        slots=maps._official_campaign_slots()
        slot=next(v for (k,h),v in slots.items() if k=='sov01umd.map')
        self.assertEqual(slot,dict(version='yr',side='soviet',number=1,training=False))
        with patch.object(maps,'_official_campaign_slots',return_value={('sov01umd.map',hashlib.sha256(original).hexdigest()):slot}):
            catalog=maps.catalog(self.root)
        active,shadowed=catalog['maps']
        self.assertEqual(active['name'],'Mod mission')
        self.assertNotIn('campaignSlot',active)
        self.assertEqual(shadowed['name'],'Stock mission')
        self.assertEqual(shadowed['campaignSlot'],slot)
        self.assertEqual(maps.select(self.root,shadowed['id'],catalog['catalog'])[2]['campaignSlot'],slot)

    def test_campaign_titles_use_effective_mission_and_language_resources(self):
        mission = (b'[JURASSIC.MAP]\nUIName=Name:Shared\nLSLoadMessage=LoadMsg:Jurassic\n'
                   b'[LOADONLY.MAP]\nUIName=Name:Missing\nLSLoadMessage=LoadMsg:Jurassic\n'
                   b'[COOP.MAP]\nUIName=Name:Shared\n')
        self.write('ra2md.mix',mix({
            'localmd.mix':mix({'missionmd.ini':mission,
                               'battlemd.ini':b'[One]\nScenario=jurassic.map\nDescription=(jurassic.map)\n'},db=False),
            'mapsmd03.mix':mix({'jurassic.map':map_bytes('No name','no'),
                                'loadonly.map':map_bytes('Noname','no'),
                                'coop.map':map_bytes('Cooperative multiplayer','yes')},db=False)},db=False))
        self.write('mission.ini',b'[OLD.MAP]\nUIName=Name:Shared\n')
        self.write('old.map',map_bytes('No name','no'))
        self.write('anonymous.map',map_bytes('Noname','no'))
        self.write('map-uiname.yrm',map_bytes('No name','no').replace(b'[Basic]',b'[Basic]\nUIName=NOSTR:Coastal Patrol'))
        self.write('ra2.csf',csf({'Name:Shared':'Original RA2 mission'}))
        self.write('ra2md.csf',csf({'Name:Shared':'YR mission','LoadMsg:Jurassic':'Arrival at the island'}))
        self.write('stringtable00.csf',csf({'Name:Shared':'叢林之戰'},0xffffffff))
        self.write('stringtable01.csf',csf({'Name:Shared':'Wrong language'},7))
        def entries(refresh=False):
            return {e['file'].lower():e for e in maps.catalog(self.root,refresh=refresh)['maps']}
        by_file=entries()
        self.assertEqual(by_file['jurassic.map']['name'],'叢林之戰')
        if os.name=='nt':self.assertIn('丛林之战',by_file['jurassic.map']['aliases'])
        self.assertEqual(by_file['loadonly.map']['name'],'Arrival at the island')
        self.assertEqual(by_file['old.map']['name'],'Original RA2 mission')
        self.assertEqual(by_file['anonymous.map']['name'],'anonymous.map')
        self.assertEqual(by_file['map-uiname.yrm']['name'],'Coastal Patrol')
        self.assertEqual((by_file['coop.map']['kind'],by_file['coop.map']['name']),('multiplayer','Cooperative multiplayer'))
        self.write('missionmd.ini',b'[JURASSIC.MAP]\nUIName=NOSTR:Replacement\n')
        self.assertEqual(entries(refresh=True)['jurassic.map']['name'],'Replacement')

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

    def test_active_launcher_registry_orders_chapters_and_binds_reused_scenarios(self):
        self.write('Resources/ClientDefinitions.ini',b'[Settings]\nLongGameName=Example\nSettingsFile=user.ini\nBattleFSFileName=unused.ini\n[Themes]\n0=Night,dark')
        self.write('user.ini',b'[Multiplayer]\nTheme=Night')
        self.write('Resources/dark/ClientDefinitions.ini',b'[Settings]\nBattleFSFileName=StoryList.ini')
        table=('[Sides]\n1=Faction\n[Faction]\nSideName=Orange\n[Battles]\n0=Head\n1=B\n2=C\n3=Next\n4=B\n'
               '[Head]\nDescription=Orange - Chapter II\nSide=1\n[B]\nScenario=campaign/custom.ini\nDescription=First sortie\n'
               '[C]\nScenario=港口.map\nDescription=Port\n[Next]\nDescription=Chapter III\nSide=1')
        self.write('INI/StoryList.ini',table.encode('utf-16'))
        raw=map_bytes('Unnamed','no')
        self.write('expandmd90.mix',mix({'campaign/custom.ini':raw},db=False))
        self.write('港口.map',map_bytes('No name','no'))
        def read():return maps.catalog(self.root,refresh=True)
        catalog=read()
        rows=catalog['maps']
        self.assertEqual([(r['name'],r['campaignSlot']['chapter'],r['campaignSlot']['number']) for r in rows],
                         [('First sortie','Chapter II',1),('Port','Chapter II',2),('First sortie','Chapter III',1)])
        self.assertEqual(len(set(r['id'] for r in rows)),3)
        for row in (rows[0],rows[2]):
            data,_,meta=maps.select(self.root,row['id'],catalog['catalog'])
            self.assertEqual(data,raw)
            self.assertEqual(meta['campaignSlot']['side'],'Orange')
            self.assertEqual(meta['campaignSlot']['mod'],'Example')
            self.assertEqual(meta['campaignSlot'],row['campaignSlot'])
        self.write('INI/StoryList.ini',table.replace('First sortie','Renamed').encode('utf-16'))
        self.assertNotEqual(read()['catalog'],catalog['catalog'])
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
