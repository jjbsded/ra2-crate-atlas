"""Build a relocatable catalog from official MIX/PKT/CSF, preserving map bytes."""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import hashlib
import inspect as code_inspect
import json
from pathlib import Path
import sys
import zipfile

from runtime_bootstrap import ROOT
from realmap_resources import resources, readmix
from realmap_format import ini, number, yes, sha
from realmap_parser import parse_map, LANDS, land_after
from official_maps import MODES, display_name, group_maps, simplified
from crate_generation import inspect as inspect_crates

sys.path.insert(0, str(ROOT/'resource_context'))
from ra2mod import parse_csf


def crate_fingerprint(cells, meta, rules, map_ini):
    """Physical scene, player starts and spawning, independent of combat rules.

    Reward weights are read on pickup, not by random placement. Compare decoded
    tile names rather than compressed bytes or theater-specific tile indices.
    """
    costs = {i: [number(rules[name.upper()].get(k,'0')) != 0 for k in ('TRACK','FLOAT','FOOT')]
             for i,name in enumerate(LANDS) if name.upper() in rules}
    names = [rules['CRATERULES'].get('CRATEIMG','CRATE'),rules['CRATERULES'].get('WATERCRATEIMG','WCRATE')]
    fields = ('x','y','level','slope','file','subTile','terrain','rawLand','land','postLand','overlayName','overlayData',
              'occupied','usable','track','float','foot','wall','primary','status','rockTransition',
              'bridge','bridgeProjection','occupiedGround','occupiedDeck')
    rows = []
    for c in sorted(cells.values(), key=lambda c:(c['y'],c['x'])):
        remove_mineral = any(o['category']=='mineral' for o in c['removable'])
        overlay = None if remove_mineral else c['overlayName']
        cfg = rules.get(overlay,{}) if overlay else None
        cleared = land_after(c['rawLand'],c['slope'],cfg,c['higher'],meta['cliffBackImpassability'])
        post = land_after(c['rawLand'],c['slope'],rules[names[int(cleared==2)].upper()],
                          c['higher'],meta['cliffBackImpassability'])
        rows.append([*[c[k] for k in fields],overlay,cleared,costs[cleared],post,costs[post]])
    spawning = inspect_crates(map_ini, rules)
    spawning.pop('zeroRewardWeights')
    if spawning['triggerCrates']:
        # Event conditions, disabled/linked triggers and actions that enable
        # another trigger can all change when/where scripted crates appear.
        spawning['triggerGraph']={s:map_ini.get(s,{}) for s in ('TRIGGERS','EVENTS','ACTIONS','TAGS','CELLTAGS')}
    # The same map object in another mode may have different weapons/build cost.
    # Its visual identity, placement and collision still must agree.
    from realmap_parser import object_records
    objects = []
    for obj in object_records(map_ini):
        visual={k:v for k,v in obj.items() if k not in ('id','health','mission')}
        cfg=rules.get(obj['type'],{})
        visual['image']=cfg.get('IMAGE',obj['type']).upper()
        visual['turret']=yes(cfg.get('TURRET','no'))
        visual['turretImage']=cfg.get('TURRETANIM','').upper()
        objects.append(visual)
    objects.sort(key=lambda o:json.dumps(o,sort_keys=True))
    starts = {str(i):map_ini.get('WAYPOINTS',{}).get(str(i)) for i in range(8)}
    crate_fields = ('CRATEMINIMUM','CRATEMAXIMUM','CRATEREGEN','CRATEIMG','WATERCRATEIMG','WOODCRATEIMG')
    crate_rules = {k:rules['CRATERULES'].get(k) for k in crate_fields}
    # Preserve unrecognized crate-related extensions conservatively.
    unknown = {s:{k:v for k,v in values.items() if 'CRATE' in k and k!='CRATEGOODIE' and s not in ('CRATERULES','POWERUPS','BASIC','MULTIPLAYERDIALOGSETTINGS')}
               for s,values in map_ini.items()}
    unknown = {s:v for s,v in unknown.items() if v}
    payload = dict(size=meta['size'],visibleRect=meta['visibleRect'],theater=meta['theater'],
                   cliff=meta['cliffBackImpassability'],crateRules=crate_rules,
                   crateOverrides=unknown,spawning=spawning,starts=starts,objects=objects,
                   smudges=sorted(map_ini.get('SMUDGE',{}).values()),
                   lighting={k:float(map_ini['LIGHTING'][k]) if k in map_ini.get('LIGHTING',{}) else None for k in ('AMBIENT','RED','GREEN','BLUE','GROUND','LEVEL')},cells=rows)
    return sha(json.dumps(payload,sort_keys=True,separators=(',',':')).encode())


def analyze_source(task):
    source, raw = task
    scratch=ROOT/'output/official-map-build'/source['version']/source['file']
    scratch.mkdir(parents=True,exist_ok=True)
    from official_precomputed import model_fingerprint
    code=code_inspect.getsource(crate_fingerprint).encode()+code_inspect.getsource(probability_fingerprint).encode()+code_inspect.getsource(inspect_crates).encode()+model_fingerprint().encode()
    key=sha(raw+source['version'].encode()+code)
    cached=scratch/(key+'.json')
    if cached.exists():
        source.update(json.loads(cached.read_text('utf8')))
        return source,raw
    try:
        cells,_,theater,_,meta=parse_map(raw,scratch,source['version'])
        m=ini(raw);rules=theater['effectiveRules']
        result=dict(crateFingerprint=crate_fingerprint(cells,meta,rules,m),
                    probabilityFingerprint=probability_fingerprint(cells,meta,rules,m,scratch),
                    crateGeneration=inspect_crates(m,rules),unsupportedReason=None)
    except ValueError as error:
        result=dict(crateFingerprint=None,probabilityFingerprint=None,unsupportedReason=str(error))
    cached.write_text(json.dumps(result,ensure_ascii=False),'utf8')
    source.update(result)
    return source,raw


def probability_fingerprint(cells, meta, rules, map_ini, folder):
    """Equal ordered selections and terminal states prove equal exact results.

    This runs the normal native nearby search, with no rendering or numerical
    retry replay. Visual changes may differ while the search and placement
    decision at every origin/frame remain identical.
    """
    from realmap import TOOLS, ensure_tools, run
    from realmap_exact import read_search
    ensure_tools()
    grid=bytearray(262144);statuses=bytearray(262144)
    for (x,y),c in cells.items():
        key=y*512+x
        grid[key]=((int(c['track'])|(int(c['float'])<<1)) if c['candidate'] else 0)|(4 if c['primary'] else 0)|(8 if c['land']==2 else 0)
        statuses[key]={'crate':1,'ghost':2}.get(c['status'],0)
    maximum=sum(meta['size'][2:])-1
    source=folder/'catalog-search-grid.bin';search=folder/'catalog-search.bin'
    try:
        source.write_bytes(grid)
        run([TOOLS/'map-search.exe',source,search,maximum,min(maximum+1,32)],180)
        terminal=hashlib.sha256()
        for picked in read_search(search,maximum**2):terminal.update(bytes(statuses[key] for key in picked))
        order=hashlib.sha256(search.read_bytes()).hexdigest()
    finally:
        source.unlink(missing_ok=True);search.unlink(missing_ok=True)
    spawning=inspect_crates(map_ini,rules);spawning.pop('zeroRewardWeights')
    if spawning['triggerCrates']:
        spawning['triggerGraph']={s:map_ini.get(s,{}) for s in ('TRIGGERS','EVENTS','ACTIONS','TAGS','CELLTAGS')}
    payload=dict(size=meta['size'],visibleRect=meta['visibleRect'],theater=meta['theater'],
                 starts={str(i):map_ini.get('WAYPOINTS',{}).get(str(i)) for i in range(8)},
                 spawning=spawning,order=order,terminal=terminal.hexdigest(),
                 crateRules={k:rules['CRATERULES'].get(k) for k in ('CRATEMINIMUM','CRATEMAXIMUM','CRATEREGEN')})
    unknown={s:{k:v for k,v in values.items() if 'CRATE' in k and k!='CRATEGOODIE' and s not in ('CRATERULES','POWERUPS','BASIC','MULTIPLAYERDIALOGSETTINGS')} for s,values in map_ini.items()}
    unknown={s:v for s,v in unknown.items() if v}
    if unknown:payload['crateOverrides']=unknown
    return sha(json.dumps(payload,sort_keys=True,separators=(',',':')).encode())


def add_ra2_requirements(entries, archive):
    """Record verified YR-only content independently from menu membership."""
    from realmap_parser import UNIT_REGISTRIES, object_records
    from realmap_format import decode_pack
    from realmap_resources import THEATERS_BY_VERSION
    import struct

    ra2, yr = resources('ra2'), resources('yr')
    tables = {**UNIT_REGISTRIES, 'STRUCTURES': 'BUILDINGTYPES', 'TERRAIN': 'TERRAINTYPES'}
    unique = {table: {s.upper() for s in yr.rules[table].values()} -
                     {s.upper() for s in ra2.rules[table].values()} for table in tables.values()}
    definitions = {}
    for entry in entries:
        variant, theater = entry['variants'].get('yr'), entry['theater']
        if not variant or 'ra2' in entry['variants'] or theater not in THEATERS_BY_VERSION['ra2']:
            continue
        m = ini(archive.read(variant['path']))
        kinds = set()
        for obj in object_records(m):
            if obj['type'] in unique[tables[obj['category']]]:
                kinds.add('buildings' if obj['category'] == 'STRUCTURES' else 'units')
        if any(name.upper() in unique['TERRAINTYPES'] for name in m.get('TERRAIN', {}).values()):
            kinds.add('terrain')
        if theater not in definitions:
            definitions[theater] = [[item[1] for item in res.theater(theater)['definitions']] for res in (ra2, yr)]
        base_tiles, yr_tiles = definitions[theater]
        w, h = entry['size']
        packed = decode_pack(m, 'IsoMapPack5', None)
        if len(packed) % 11 == 4 and packed[-4:] == bytes(4):
            packed = packed[:-4]
        for x, y, tile, *_ in struct.iter_unpack('<hhIBBB', packed):
            if w < x+y <= w+2*h and abs(x-y) < w and 0 <= tile < len(yr_tiles):
                if tile >= len(base_tiles) or base_tiles[tile] != yr_tiles[tile]:
                    kinds.add('terrain')
                    break
        if kinds:
            entry['yrContent'] = sorted(kinds)


def build(game, output, jobs=3):
    output.mkdir(parents=True,exist_ok=True)
    scratch = ROOT/'output/official-map-build'
    scratch.mkdir(parents=True,exist_ok=True)
    sources, omitted, evidence, tasks = [], [], [], []
    previous=json.loads((ROOT/'official-maps/catalog.json').read_text('utf8'))
    known_names={(v,s['file']):s.get('name',e['name']) for e in previous['maps'] for v,s in e['variants'].items()}
    package = output/'maps.zip.tmp'
    with zipfile.ZipFile(package,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as archive:
        for version,suffix,mix_name,language in [('ra2','','MULTI.MIX','language.mix'),('yr','md','multimd.mix','langmd.mix')]:
            maps_raw=(game/mix_name).read_bytes();language_raw=(game/language).read_bytes()
            maps=readmix(mix_data=maps_raw);lang=readmix(mix_data=language_raw)
            res=resources(version)
            pkt=res.get(['local.mix'],'missions.pkt') if version=='ra2' else lang['missionsmd.pkt']
            registry=ini(pkt);csf=lang['ra2'+suffix+'.csf']
            labels={k:simplified(v[0]['strings'][0]['text']) for k,v in parse_csf(csf)['labels'].items()}
            evidence.append(dict(version=version,mapArchive=mix_name,mapArchiveSha256=sha(maps_raw),
                registry='missions'+suffix+'.pkt',registrySha256=sha(pkt),
                names='ra2'+suffix+'.csf',namesSha256=sha(csf),languageArchive=language,
                languageArchiveSha256=sha(language_raw)))
            registered = set()
            for menu_order,name in enumerate(registry['MULTIMAPS'].values()):
                filename=name.lower()+'.map';registered.add(filename)
                if filename not in maps:
                    omitted.append(dict(version=version,file=filename,reason='官方目录中有记录，但发行地图包不含此文件'))
                    continue
                definition=registry[name.upper()]
                modes=[m.strip().lower() for m in definition['GAMEMODE'].split(',') if m.strip().lower() in MODES]
                if not modes:
                    omitted.append(dict(version=version,file=filename,reason='未发布的游戏模式'))
                    continue
                raw=maps[filename];m=ini(raw);map_info=m['MAP']
                member=version+'/'+filename
                tasks.append((dict(version=version,file=filename,path=member,archive=mix_name,
                    sha256=sha(raw),name=known_names.get((version,filename),display_name(labels[definition['DESCRIPTION'].lower()])),
                    englishName=display_name(labels[definition['DESCRIPTION'].lower()]) if labels[definition['DESCRIPTION'].lower()].isascii() else None,
                    nameLabel=definition['DESCRIPTION'],modes=modes,menuOrder=menu_order,nativeMenu=True,
                    players=[int(definition['MINPLAYERS']),int(definition['MAXPLAYERS'])],
                    size=list(map(int,map_info['SIZE'].split(',')))[2:],theater=map_info['THEATER'].upper()),raw))
            for filename in maps.keys()-registered:
                omitted.append(dict(version=version,file=filename,reason='发行包附带，未列入官方地图选择菜单'))
        # YR loads MULTIMD.MIX and then MULTI.MIX (stock 0x530... startup).
        # Availability does not imply registration in missionsmd.pkt. Analyze
        # original map bytes under YR rules before claiming equivalence.
        for source,raw in list(tasks):
            if source['version']=='ra2':
                tasks.append(({**source,'version':'yr','nativeMenu':False},raw))
        with ProcessPoolExecutor(max_workers=jobs) as pool:
            for index,(source,raw) in enumerate(pool.map(analyze_source,tasks),1):
                sources.append(source)
                if source['path'] not in archive.namelist():archive.writestr(source['path'],raw)
                if index%25==0:print(f'{index}/{len(tasks)} sources compared',flush=True)
    entries=group_maps(sources)
    with zipfile.ZipFile(package) as archive:
        add_ra2_requirements(entries, archive)
    # Preserve old deep links without retaining duplicate visible options.
    for old in previous['maps']:
        keys={(v,s['file']) for v,s in old['variants'].items()}
        candidates=[e for e in entries if any((s['version'],s['file']) in keys for s in e['sources'])]
        if candidates:
            chosen=max(candidates,key=lambda e:(sum((s['version'],s['file']) in keys for s in e['sources']),e['shared']))
            aliases=chosen.setdefault('aliases',[])
            aliases.extend(key for key in [old['id'],*old.get('aliases',[])] if key!=chosen['id'] and key not in aliases)
    active={m for e in entries for m in e['modes']}
    result=dict(schemaVersion=1,comparison='scene-or-same-name-ordered-probability-v9-menu-v1',scope='official-multiplayer-menu-with-compatible-ra2',
        maps=entries,modes=[dict(id=k,name=v) for k,v in MODES.items() if k in active],sources=evidence,omitted=omitted,
        counts=dict(files=len({s['path'] for s in sources}),entries=len(entries),shared=sum(e['shared'] for e in entries),
                    supportedFiles=len({s['path'] for s in sources if not s['unsupportedReason']}),
                    variants=len(sources),
                    versions=dict(Counter(s['version'] for s in sources))))
    catalog = output/'catalog.json.tmp'
    catalog.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n','utf8')
    package.replace(output/'maps.zip')
    catalog.replace(output/'catalog.json')
    print(json.dumps(result['counts'],ensure_ascii=False),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--game',type=Path,required=True)
    parser.add_argument('--output',type=Path,default=ROOT/'official-maps')
    parser.add_argument('--jobs',type=int,default=3)
    args=parser.parse_args()
    build(args.game,args.output,args.jobs)
