"""Read-only local map catalog: loose maps, registrations and MIX/MMX members.

Only server-selected game roots are accepted by the HTTP adapter. Catalog IDs
bind names to verified bytes; neither endpoint accepts an arbitrary file path.
"""
from cache_diagnostics import EntryLRU
from collections import ChainMap, OrderedDict
from functools import lru_cache
from pathlib import Path
import hashlib
import json
import os
import re
import threading

from official_maps import catalog as official_catalog, simplified
from realmap_format import ini
from shipyard_rules import integer
from realmap_mod import discover, lookup_scope, BASE_ARCHIVES, selection_for, primary_root
from ra2mod import Resources, Slice, mix_id, relative_name, parse_csf, local_path
import campaign_menu

LIMIT = 16*1024*1024
_catalogs = EntryLRU('service.catalogs', 4)
_lock = threading.RLock()
_build_lock = threading.Lock()
_MAP = re.compile(r'\.(?:map|yrm|mpr)\Z', re.I)
_MEDIA = re.compile(r'^(?:movies|mov|theme|audio)[a-z]*\d*\.mix$', re.I)
_ART = re.compile(r'^(?:iso|cache|conq|gener|side|cameo|load|ecache|neutral|ntrl|temperat|snow|urban|desert|lunar)|^(?:tem|sno|urb|ubn|des|lun)\.mix$',re.I)


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


@lru_cache(maxsize=1)
def _official_campaign_slots():
    # The verified stock-map manifest is shared with the campaign artwork builder.
    manifest = Path(__file__).parent/'assets'/'campaign-material-sources.json'
    records = json.loads(manifest.read_bytes())
    slots = {}
    for record in records:
        name = record['file'].casefold()
        match = re.fullmatch(r'(all|sov|trn)(\d+)[a-z]*\.map', name)
        if not match:  # Other material sources need not belong to a numbered campaign.
            continue
        faction, index = match.groups()
        slot = dict(version=record['version'], side='soviet' if faction=='sov' else 'allied',
                    number=int(index), training=faction=='trn')
        slots[(name,record['sha256'])] = slot
    return slots


def _entry_order(entry):
    slot = entry.get('campaignSlot', {})
    return (bool(entry.get('shadowedBy')), {'campaign':0,'multiplayer':1,'other':2}.get(entry['kind'],2),
            'order' not in slot, slot.get('order', 0),
            slot.get('version',''), slot.get('side',''), slot.get('training',False), slot.get('number',0),
            entry['name'].casefold(), entry['source'].casefold())


def _names(raw):
    """XCC's bounded name hints; each hint is checked against the MIX index."""
    if not raw.startswith(b'XCC by Olaf van der Spek') or len(raw)<52:
        return []
    result=[]
    for value in raw[52:].split(b'\0'):
        if not value or len(value)>1024:
            continue
        for encoding in ('utf8','cp936','cp1252'):
            try:
                name=relative_name(value.decode(encoding));break
            except (UnicodeError,ValueError):
                name=None
        if name and Path(name).suffix.lower() in ('.map','.yrm','.mpr','.ini','.pkt','.mix','.mmx'):
            result.append(name)
    return result


def _title(value, labels, filename):
    """Resolve a CSF key or a literal title. Discard editor and debug placeholders."""
    value = (value or '').strip()
    if value.casefold().startswith('nostr:'):
        text = value[6:]
    elif value.casefold() in labels:
        text = labels[value.casefold()]
    elif re.match(r'^[\w.-]+:\S', value, re.ASCII):
        return ''
    else:
        text = value
    text = ' '.join(text.split())
    if text.strip('() ').casefold() in {'', 'no name', 'noname', 'unnamed', '<none>',
                                         Path(filename).name.casefold()}:
        return ''
    return text


@lru_cache(maxsize=12)
def _csf_strings(path, offset, size, mtime):
    # Retain only usable text and language, not the full parsed CSF.
    table = parse_csf(Slice(path, offset, size, str(path)).read())
    return table['language'], {key: row['strings'][0]['text'] for key, rows in table['labels'].items()
                               for row in rows if row['strings']}


def game_strings(reader, version, extra_tables):
    def read(name):
        try:
            copies = reader.candidates(name)
            if copies and copies[0][0].size <= LIMIT:
                src = copies[0][0]
                return _csf_strings(src.path,src.offset,src.size,src.path.stat().st_mtime_ns)
        except (ValueError,OSError):
            pass
        return None, {}

    suffixes = ('md', '') if version == 'yr' else ('', 'md')
    tables = {suffix: read('ra2'+suffix+'.csf') for suffix in suffixes}
    base = {suffix: labels for suffix, (_, labels) in tables.items()}
    language = tables[suffixes[0]][0]
    overrides = {}
    if extra_tables:
        for i in range(100):
            lang, labels = read(f'stringtable{i:02}.csf')
            if language is None or lang in (language, 0xffffffff):
                overrides.update(labels)
    return ChainMap(overrides,*base.values()), base


def _catalog_titles(root, found, *, stock_only=False):
    cfg = found['config']
    if stock_only:
        # An overridden original may share its UIName key with an entirely different MOD mission.
        names = {'ra2.mix','ra2md.mix','local.mix','localmd.mix','language.mix','langmd.mix'}
        mounts = [m for m in cfg['search_order'] if all(part.lower() in names for part in m.split('::'))]
        reader = Resources(root, mounts, archive_only=True, allow_nonstandard_mix=True)
    else:
        reader = Resources(root, cfg['search_order'], allow_nonstandard_mix=True, base_root=found.get('baseRoot'),
                           base_mounts=cfg.get('base_search_order', ()), base_mode=found.get('baseMode') or 'parent')

    labels, base_labels = game_strings(reader,found['engineVersion'],not stock_only and cfg.get('ares_stringtables'))
    suffixes = list(base_labels)
    titles = {}
    for suffix in suffixes:
        # RA2 and YR can define different strings for the same key.
        local_labels = labels if suffix == suffixes[0] else ChainMap(base_labels[suffix], labels)
        try:
            files = reader.candidates('mission'+suffix+'.ini')
            sections = ini(files[0][0].read()) if files and files[0][0].size<=LIMIT else {}
        except (ValueError,OSError):
            sections = {}
        for section, fields in sections.items():
            if not (_MAP.search(section) or section.lower().endswith('.ini')):
                continue
            try:
                filename = relative_name(section).casefold()
            except ValueError:
                continue
            name = _title(fields.get('UINAME'), local_labels, filename)
            loading = _title(fields.get('LSLOADMESSAGE'), local_labels, filename)
            titles.setdefault(filename, name or loading)
    return titles, labels


def player_range(basic, starts):
    limit = integer(basic.get('MAXPLAYER'))
    maximum = starts
    if limit in range(1, 9):
        maximum = min(limit, starts) if starts else limit
    minimum = integer(basic.get('MINPLAYER'))
    return [minimum if minimum in range(1, maximum+1) else maximum, maximum]


def _metadata(raw, filename):
    if b'\0' in raw or not re.search(rb'\[Map\]',raw,re.I) or not re.search(rb'\[IsoMapPack5\]',raw,re.I):
        return None
    m=ini(raw);info=m.get('MAP',{});basic=m.get('BASIC',{})
    try:
        bounds=[int(v) for v in info['SIZE'].split(',')]
        if len(bounds)!=4 or not all(v>0 for v in bounds[2:]):return None
    except (ValueError,KeyError):
        return None
    waypoints=m.get('WAYPOINTS',{})
    starts=sum((integer(waypoints.get(str(slot))) or 0)>0 for slot in range(8))
    multi=basic.get('MULTIPLAYERONLY','').lower()
    return dict(name=basic.get('NAME',''),uiName=basic.get('UINAME'),size=bounds[2:],
        theater=info.get('THEATER','').upper(),players=starts,playerRange=player_range(basic,starts),
        kind='multiplayer' if multi in ('yes','true','1') else 'campaign' if multi in ('no','false','0') else 'other')


def _multiplayer_entries(table, origin, *, launcher=False):
    for key in table.get('MULTIMAPS',{}).values():
        try: filename=relative_name(key if _MAP.search(key) else key+'.map')
        except ValueError: continue
        cfg=table.get(key.upper(),{})
        entry=dict(kind='multiplayer',description=cfg.get('DESCRIPTION'),
                   modes=cfg.get('GAMEMODES') or cfg.get('GAMEMODE',''),registry=origin)
        if launcher: entry['cncnetCrates'] = campaign_menu.cncnet_crates(table, cfg)
        maximum=integer(cfg.get('MAXPLAYERS'))
        if maximum in range(1,9):
            minimum=integer(cfg.get('MINPLAYERS'))
            entry['playerRange']=[minimum if minimum in range(1,maximum+1) else maximum,maximum]
        yield filename,entry


def _build_layer(root,found,titles,labels,base_layer=False,overridden_paths=(),launcher_paths=()):
    restricted=base_layer and found.get('baseMode')!='directory'
    reader=Resources(root,[],allow_nonstandard_mix=True,archive_only=restricted,
        base_root=found.get('baseRoot'),base_mounts=found['config'].get('base_search_order',()),base_mode=found.get('baseMode') or 'parent')
    warnings=[];mounts=[];seen=set();hints=set(titles).union(launcher_paths);registries=[]
    def warning(message):
        if len(warnings)<80 and message not in warnings:warnings.append(message)
    def mount(name,depth=0):
        if name.casefold() in seen:return
        seen.add(name.casefold())
        if len(mounts)>=512:warning('地图资源包过多，部分资源未扫描');return
        try:
            mix=reader.open_mount(name)
        except (ValueError,OSError) as error:
            warning('资源包未扫描 '+name+'：'+str(error));return
        try:
            db=mix.member('local mix database.dat')
            names=_names(db.read(0,min(db.size,4*1024*1024))) if db else []
        except (ValueError,OSError) as error:
            names=[];warning('资源包名称索引未读取 '+name+'：'+str(error))
        mounts.append((name,mix,names))
        if Path(name.split('::')[-1]).suffix.lower()=='.mmx':
            # Original MMX packs may omit XCC's optional filename database.
            # Their same-stem PKT supplies the actual menu/map registration.
            stem=Path(name.split('::')[-1]).stem
            hints.update(stem+suffix for suffix in ('.map','.mpr','.yrm'))
        for candidate in names:
            if _MAP.search(candidate):hints.add(candidate)
        if depth<3:
            children=['localmd.mix','local.mix','maps01.mix','maps02.mix','mapsmd03.mix','scenmd.mix','scen.mix','multimd.mix','multi.mix']
            children += [n for n in names if Path(n).suffix.lower() in ('.mix','.mmx') and not _MEDIA.match(Path(n).name) and not _ART.match(Path(n).name)]
            for child in dict.fromkeys(children):
                try:
                    if mix.member(child):mount(name+'::'+child,depth+1)
                except (OSError,ValueError) as error:warning('嵌套资源包未读取 '+name+'::'+child+'：'+str(error))
    explicit=[m for m in found['config']['search_order'] if '::' not in m]
    # Legacy RA2 expansion maps use .mmx for MIX containers containing a text
    # map and its PKT registration. They are packages, not uploadable text maps.
    extra=sorted((p.name for p in root.iterdir() if p.is_file() and p.suffix.lower() in ('.mix','.mmx') and not _MEDIA.match(p.name)
            and (not restricted or p.name.lower() in BASE_ARCHIVES or p.suffix.lower()=='.mmx' or re.fullmatch(r'(maps|multi|scen)(md)?\d*\.mix',p.name,re.I))),key=str.casefold)
    for name in dict.fromkeys([*explicit,*extra]):mount(name)
    reader.mounts=[item[1] for item in mounts]
    # Registrations may live beside maps in client INIs, or in local/lang MIX.
    loose=[];settings=[]
    walked=set()
    for folder,dirs,files in os.walk(root,followlinks=False,onerror=lambda error:warning('目录未扫描：'+str(error))):
        resolved=Path(folder).resolve()
        if resolved in walked or not resolved.is_relative_to(root):dirs[:]=[];continue
        walked.add(resolved)
        dirs[:]=[d for d in dirs if d.lower() not in ('backups','backup','.git','rmcache','cache','node_modules','runtime','__pycache__') and not (Path(folder)/d).is_symlink() and (Path(folder)/d).resolve().is_relative_to(root)]
        if base_layer:dirs[:]=[]  # Never walk another MOD in the shared parent.
        for name in files:
            p=Path(folder)/name
            suffix=p.suffix.lower()
            if restricted and not _MAP.search(name):continue
            if suffix not in ('.map','.yrm','.mpr','.ini','.pkt'):continue
            if not p.resolve().is_relative_to(root):continue
            try:size=p.stat().st_size
            except OSError as error:warning('文件未扫描 '+p.name+'：'+str(error));continue
            if _MAP.search(p.name) or suffix=='.ini' and (p.stem.lower()=='spawnmap' or any(re.match(r'^(?:maps?|missions?|campaigns?)$',part,re.I) for part in p.relative_to(root).parts[:-1])):
                if size<=LIMIT:loose.append(p)
            elif suffix in ('.ini','.pkt') and (suffix=='.pkt' or re.search(r'battle|mission|mapcache',p.name,re.I)):
                if size<=4*1024*1024:settings.append(p)
    for p in settings:
        try:registries.append((p.relative_to(root).as_posix(),ini(p.read_bytes())))
        except (ValueError,OSError) as error:warning('地图登记未读取 '+p.name+'：'+str(error))
    registry_names=['missionsmd.pkt','missions.pkt','battlemd.ini','battle.ini']
    for name,mix,names in mounts:
        package_pkt=[Path(name.split('::')[-1]).stem+'.pkt'] if Path(name.split('::')[-1]).suffix.lower()=='.mmx' else []
        for candidate in dict.fromkeys(registry_names+package_pkt+[n for n in names if n.lower().endswith('.pkt') or re.search(r'(?:battle|mission)[^/]*\.ini$',n,re.I)]):
            try:
                member=mix.member(candidate)
                if member and member.size<=4*1024*1024:registries.append((name+'::'+candidate,ini(member.read(0,member.size))))
            except (ValueError,OSError) as error:warning('地图登记未读取 '+candidate+'：'+str(error))
    registrations={}
    for origin,m in registries:
        for section,cfg in m.items():
            filename=cfg.get('SCENARIO')
            if filename:
                try:filename=relative_name(filename.replace('\\','/'));hints.add(filename)
                except ValueError:continue
                registrations.setdefault(filename.casefold(),dict(kind='campaign',description=cfg.get('DESCRIPTION'),registry=origin))
        for filename,registration in _multiplayer_entries(m,origin):
            hints.add(filename)
            registrations.setdefault(filename.casefold(),registration)
    launcher_maps={}
    if not base_layer:
        try:
            origin,table=campaign_menu.multiplayer_registry(root)
            launcher_maps={path.casefold():entry for path,entry in _multiplayer_entries(table,origin,launcher=True)}
        except (ValueError,OSError) as error:
            warning('启动器多人地图表未读取：'+str(error))
    # A registered mission can use .ini rather than a map suffix.
    loose_set=set(loose)
    for filename in hints:
        if restricted and ('/' in filename or not _MAP.search(filename)):continue
        try:
            p=local_path(root,filename)
            if p and p not in loose_set and p.stat().st_size<=LIMIT:
                loose.append(p);loose_set.add(p)
        except (OSError,ValueError):pass
    entries=[];locators={};effective={}
    stock_titles = None
    def add(raw,filename,source,locator):
        nonlocal stock_titles
        meta=_metadata(raw,filename)
        if not meta:return
        key=filename.casefold();registration=registrations.get(key) or registrations.get(Path(key).name,{})
        launcher_map=launcher_maps.get(key) if locator['storage']=='file' else None
        if launcher_map:registration=launcher_map
        ui_name=meta.pop('uiName')
        description=registration.get('description')
        if registration:meta.update({k:v for k,v in registration.items() if k!='description'})
        mission=titles.get(key, titles.get(Path(key).name))
        if mission is not None and meta['kind']=='other':
            meta['kind']='campaign'
        checksum=_sha(raw)
        if meta['kind']=='campaign':
            slot=_official_campaign_slots().get((Path(key).name,checksum))
            if slot:
                meta['campaignSlot']=slot
                if key in effective or key in overridden_paths:
                    if stock_titles is None:
                        stock_titles,_=_catalog_titles(root,found,stock_only=True)
                    mission=stock_titles.get(Path(key).name) or mission
            alternatives=[_title(value,labels,filename) for value in (ui_name,description,meta['name'])]
            name=mission or next((s for s in alternatives if s),Path(filename).name)
            meta['name']=name
            aliases=list(dict.fromkeys(s for s in [simplified(name),*alternatives] if s and s!=name))
            if aliases:meta['aliases']=aliases
        else:
            if description and (not launcher_map or not _title(meta['name'],labels,filename)):
                meta['name']=labels.get(description.lower(),description if ':' not in description else meta['name'])
            meta['name']=meta['name'] or Path(filename).stem
        identity=_sha((str(root)+'\0'+source+'\0'+checksum).encode())[:32]
        entry=dict(id=identity,file=Path(filename).name,path=filename,source=source,storage=locator['storage'],sha256=checksum,**meta)
        if key in effective:
            winner=effective[key]
            if winner['sha256']==checksum:
                winner.setdefault('alsoIn',[]).append(source);return
            entry['shadowedBy']=winner['source']
        else:effective[key]=entry
        entries.append(entry);locators[identity]=locator
    for p in sorted(loose,key=lambda p:(len(p.relative_to(root).parts),p.name.casefold())):
        try:
            stat=p.stat();raw=p.read_bytes()
            if len(raw)>LIMIT:continue
            relative=p.relative_to(root).as_posix()
            add(raw,relative,relative,dict(storage='file',path=relative,stamp=(stat.st_size,stat.st_mtime_ns)))
        except (OSError,ValueError) as error:warning('地图未读取 '+p.name+'：'+str(error))
    for mount_name,mix,names in mounts:
        candidates={}
        for n in sorted(hints|set(n for n in names if _MAP.search(n)),key=lambda n:(n.casefold(),n)):
            try: member_id=mix_id(n)
            except UnicodeEncodeError: continue  # Loose launcher paths can contain non-ASCII names.
            previous=candidates.get(member_id)
            candidates[member_id]=n if previous is None or previous.casefold()==n.casefold() else ''
        # Unnamed members are inspected by a small text prefix, never read as
        # executables. This also makes nameless custom/campaign packs usable.
        for entry_id,locations in mix.entries.items():
            if entry_id in mix.rejected_entries:
                warning('越界 MIX 成员编号未采用 '+mount_name+f'::0x{entry_id:08x}');continue
            if len(locations)!=1:
                warning('重复 MIX 成员编号未采用 '+mount_name+f'::0x{entry_id:08x}');continue
            offset,size=locations[0]
            if not 0<size<=LIMIT:continue
            filename=candidates.get(entry_id)
            member=Slice(mix.source.path,mix.source.offset+mix.body+offset,size,mount_name+f'::0x{entry_id:08x}')
            try:
                if not filename:
                    prefix=member.read(0,min(size,4096))
                    if b'\0' in prefix or not re.search(rb'\[(?:Map|Basic|IsoMapPack5)\]',prefix,re.I):continue
                    filename=f'unnamed-{entry_id:08x}.map'
                raw=member.read(0,size)
                add(raw,filename,mount_name+'::'+filename,dict(storage='mix',mount=mount_name,entryID=entry_id,stamp=(mix.source.path.stat().st_size,mix.source.path.stat().st_mtime_ns)))
            except (OSError,ValueError) as error:warning('地图成员未读取 '+mount_name+'::'+filename+'：'+str(error))
    entries.sort(key=_entry_order)
    token=_sha((str(root)+'\0'+'\0'.join(e['id'] for e in entries)).encode())
    public=dict(root=str(root),catalog=token,engineVersion=found['engineVersion'],maps=entries,warnings=warnings)
    return public,locators


def _build(selection):
    found=discover(selection)
    root=Path(found['config']['root'])
    titles,labels=_catalog_titles(root,found)
    launcher_warning = ''
    try:
        menu = campaign_menu.read(root, labels)
    except (ValueError, OSError) as error:
        menu = {}
        launcher_warning = f'启动器战役表未读取：{error}'
    primary,locators=_build_layer(root,found,titles,labels,launcher_paths=menu)
    if launcher_warning: primary['warnings'].append(launcher_warning)
    primary['selection']=found['selection']
    if not found.get('baseRoot'):
        return _launcher_catalog(primary,locators,menu,labels)
    base_root=Path(found['baseRoot'])
    base_found=dict(engineVersion=found['engineVersion'],baseMode=found.get('baseMode'),config={'search_order':found['config']['base_search_order']})
    entries=list(primary['maps']);effective={}
    for entry in entries:effective.setdefault(entry['path'].casefold(),entry)
    shared,base_locators=_build_layer(base_root,base_found,titles,labels,True,effective,menu)
    for entry in shared['maps']:
        original=entry['source'];entry={**entry,'source':'@base/'+original}
        if entry.get('registry'):entry['registry']='@base/'+entry['registry']
        if entry.get('alsoIn'):entry['alsoIn']=['@base/'+s for s in entry['alsoIn']]
        if entry.get('shadowedBy'):entry['shadowedBy']='@base/'+entry['shadowedBy']
        winner=effective.get(entry['path'].casefold())
        if winner:
            if winner['sha256']==entry['sha256']:
                winner.setdefault('alsoIn',[]).append(entry['source']);continue
            entry['shadowedBy']=winner['source']
        else:effective[entry['path'].casefold()]=entry
        previous_id=entry['id']
        entry['id']=_sha((str(root)+'\0'+entry['source']+'\0'+entry['sha256']).encode())[:32]
        locators[entry['id']]={**base_locators[previous_id],'resourceRoot':str(base_root)}
        entries.append(entry)
    entries.sort(key=_entry_order)
    token=_sha((found['fingerprint']+'\0'+'\0'.join(e['id'] for e in entries)).encode())
    primary.update(baseRoot=str(base_root),baseMode=found.get('baseMode'),catalog=token,maps=entries,
                   warnings=primary['warnings']+['共享本体：'+s for s in shared['warnings']])
    return _launcher_catalog(primary,locators,menu,labels)


def _launcher_catalog(public,locators,menu,labels):
    if not menu:
        return public,locators
    rows=[]
    missing=set(menu)
    for entry in public['maps']:
        path=entry['path'].casefold()
        missions=menu.get(path)
        if not missions or entry.get('shadowedBy'):
            rows.append(entry)
            continue
        missing.discard(path)
        for mission in missions:
            name=_title(mission['title'],labels,path) or entry['name']
            aliases=dict.fromkeys([entry['name'],*entry.get('aliases',()),mission['description'],simplified(name)])
            identity=_sha(json.dumps([entry['id'],mission],sort_keys=True).encode())[:32]
            rows.append(dict(entry,id=identity,kind='campaign',registry=mission['registry'],name=name,
                             aliases=[a for a in aliases if a and a!=name],campaignSlot=mission['slot']))
            locators[identity]=locators[entry['id']]
        del locators[entry['id']]
    rows.sort(key=_entry_order)
    public.update(maps=rows,catalog=_sha((public['catalog']+'\0'+'\0'.join(e['id'] for e in rows)).encode()))
    if missing:
        public['warnings'].append('启动器登记的战役地图未找到：'+'、'.join(sorted(missing)))
    return public,locators


def catalog(root,*,refresh=False):
    selection=selection_for(root);root=Path(primary_root(selection))
    if not primary_root(selection) or not root.is_dir():raise ValueError('请先选择有效的游戏目录')
    key=json.dumps(selection,sort_keys=True)
    with _build_lock:
        with _lock:
            if not refresh and key in _catalogs:
                _catalogs.move_to_end(key);return _catalogs[key][0]
        with lookup_scope():value=_build(selection)
        public, _ = value
        try:
            # sources includes every original file folded into a menu entry.
            stock_hashes = {source['sha256'] for entry in official_catalog()['maps']
                            for source in (entry.get('sources') or entry['variants'].values())}
        except ValueError as error:
            public['warnings'].append('无法筛除官方多人地图：'+str(error))
        else:
            for entry in public['maps']:
                if entry['kind'] != 'campaign' and entry['sha256'] in stock_hashes:
                    entry['officialMultiplayer'] = True
        with _lock:
            _catalogs[key]=value;_catalogs.move_to_end(key)
            while len(_catalogs)>4:_catalogs.popitem(last=False)
        return value[0]


def select(root,identity,token):
    selection=selection_for(root);root=Path(primary_root(selection))
    with _lock:value=_catalogs.get(json.dumps(selection,sort_keys=True))
    if value is None or value[0]['catalog']!=token:raise ValueError('地图目录已过期或游戏目录已切换，请刷新列表')
    data,locators=value;entry=next((e for e in data['maps'] if e['id']==identity),None)
    if entry is None:raise ValueError('本地地图不存在，请刷新列表')
    location=locators[identity]
    resource_root=Path(location.get('resourceRoot',root)).resolve()
    if resource_root!=root:
        allowed=discover(selection).get('baseRoot')
        if not allowed or resource_root!=Path(allowed).resolve():raise ValueError('共享本体目录已变化，请刷新列表')
    if location['storage']=='file':
        path=(resource_root/location['path']).resolve()
        if not path.is_relative_to(resource_root) or resource_root!=root and data.get('baseMode')!='directory' and len(Path(location['path']).parts)!=1:raise ValueError('地图路径超出游戏目录')
        stat=path.stat()
        if (stat.st_size,stat.st_mtime_ns)!=location['stamp'] or stat.st_size>LIMIT:raise ValueError('地图文件已变化，请刷新列表')
        raw=path.read_bytes()
    else:
        with lookup_scope():mix=Resources(resource_root,[],allow_nonstandard_mix=True,archive_only=resource_root!=root and data.get('baseMode')!='directory').open_mount(location['mount'])
        stat=mix.source.path.stat()
        if (stat.st_size,stat.st_mtime_ns)!=location['stamp']:raise ValueError('地图资源包已变化，请刷新列表')
        matches=mix.entries.get(location['entryID'],[])
        if len(matches)!=1 or location['entryID'] in mix.rejected_entries:raise ValueError('地图成员不可读取')
        offset,size=matches[0]
        if size>LIMIT:raise ValueError('地图超过 16 MB')
        raw=mix.source.read(mix.body+offset,size)
    if _sha(raw)!=entry['sha256']:raise ValueError('地图内容已变化，请刷新列表')
    selection_info=dict(label=entry['name'],local=True,path=entry['source'],sha256=entry['sha256'],
                        kind=entry['kind'],players=entry.get('playerRange',entry['players']))
    if 'campaignSlot' in entry:selection_info['campaignSlot']=entry['campaignSlot']
    if 'cncnetCrates' in entry:selection_info['cncnetCrates']=entry['cncnetCrates']
    return raw,entry['file'],selection_info
