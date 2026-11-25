"""Read-only local map catalog: loose maps, registrations and MIX/MMX members.

Only server-selected game roots are accepted by the HTTP adapter. Catalog IDs
bind names to verified bytes; neither endpoint accepts an arbitrary file path.
"""
from collections import OrderedDict
from pathlib import Path
import hashlib
import json
import os
import re
import threading

from realmap_format import ini
from realmap_mod import discover, lookup_scope, BASE_ARCHIVES, selection_for, primary_root
from ra2mod import Resources, Slice, mix_id, relative_name, parse_csf, local_path

LIMIT = 16*1024*1024
_catalogs = OrderedDict()
_lock = threading.RLock()
_build_lock = threading.Lock()
_MAP = re.compile(r'\.(?:map|yrm|mpr)\Z', re.I)
_MEDIA = re.compile(r'^(?:movies|mov|theme|audio)[a-z]*\d*\.mix$', re.I)
_ART = re.compile(r'^(?:iso|cache|conq|gener|side|cameo|load|ecache|neutral|ntrl|temperat|snow|urban|desert|lunar)|^(?:tem|sno|urb|ubn|des|lun)\.mix$',re.I)


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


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


def _metadata(raw, filename):
    if b'\0' in raw or not re.search(rb'\[Map\]',raw,re.I) or not re.search(rb'\[IsoMapPack5\]',raw,re.I):
        return None
    m=ini(raw);info=m.get('MAP',{});basic=m.get('BASIC',{})
    try:
        bounds=[int(v) for v in info['SIZE'].split(',')]
        if len(bounds)!=4 or not all(v>0 for v in bounds[2:]):return None
    except (ValueError,KeyError):
        return None
    starts=[k for k in m.get('WAYPOINTS',{}) if k.isdigit() and int(k)<8]
    multi=basic.get('MULTIPLAYERONLY','').lower()
    return dict(name=basic.get('NAME') or Path(filename).stem,size=bounds[2:],
        theater=info.get('THEATER','').upper(),players=len(starts),
        kind='multiplayer' if multi in ('yes','true','1') else 'campaign' if multi in ('no','false','0') else 'other')


def _build_layer(root,found,base_layer=False):
    restricted=base_layer and found.get('baseMode')!='directory'
    reader=Resources(root,[],allow_nonstandard_mix=True,archive_only=restricted,
        base_root=found.get('baseRoot'),base_mounts=found['config'].get('base_search_order',()),base_mode=found.get('baseMode') or 'parent')
    warnings=[];mounts=[];seen=set();hints=set();registries=[]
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
    labels={}
    for csf in ('ra2md.csf','ra2.csf'):
        try:
            value=reader.get(csf,required=False)
            if value:
                for key,entries in parse_csf(value[0])['labels'].items():
                    if entries and entries[0]['strings']:labels.setdefault(key,entries[0]['strings'][0]['text'])
        except (ValueError,OSError):pass
    registrations={}
    for origin,m in registries:
        for section,cfg in m.items():
            filename=cfg.get('SCENARIO')
            if filename:
                try:filename=relative_name(filename.replace('\\','/'));hints.add(filename)
                except ValueError:continue
                registrations.setdefault(filename.casefold(),dict(kind='campaign',description=cfg.get('DESCRIPTION'),registry=origin))
        for key in m.get('MULTIMAPS',{}).values():
            filename=key if _MAP.search(key) else key+'.map'
            try:filename=relative_name(filename);hints.add(filename)
            except ValueError:continue
            cfg=m.get(key.upper(),{})
            registrations.setdefault(filename.casefold(),dict(kind='multiplayer',description=cfg.get('DESCRIPTION'),modes=cfg.get('GAMEMODE',''),registry=origin))
    # A registered mission can use .ini rather than a map suffix.
    loose_set=set(loose)
    for filename in hints:
        if base_layer and ('/' in filename or not _MAP.search(filename)):continue
        try:
            p=local_path(root,filename)
            if p and p not in loose_set and p.stat().st_size<=LIMIT:
                loose.append(p);loose_set.add(p)
        except (OSError,ValueError):pass
    entries=[];locators={};effective={}
    def add(raw,filename,source,locator):
        meta=_metadata(raw,filename)
        if not meta:return
        key=filename.casefold();registration=registrations.get(key) or registrations.get(Path(key).name,{})
        description=registration.get('description')
        if description:meta['name']=labels.get(description.lower(),description if ':' not in description else meta['name'])
        if registration:meta.update({k:v for k,v in registration.items() if k!='description'})
        checksum=_sha(raw);identity=_sha((str(root)+'\0'+source+'\0'+checksum).encode())[:32]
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
            previous=candidates.get(mix_id(n))
            candidates[mix_id(n)]=n if previous is None or previous.casefold()==n.casefold() else ''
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
    entries.sort(key=lambda e:(bool(e.get('shadowedBy')),{'campaign':0,'multiplayer':1,'other':2}.get(e['kind'],2),e['name'].casefold(),e['source'].casefold()))
    token=_sha((str(root)+'\0'+'\0'.join(e['id'] for e in entries)).encode())
    public=dict(root=str(root),catalog=token,engineVersion=found['engineVersion'],maps=entries,warnings=warnings)
    return public,locators


def _build(selection):
    found=discover(selection)
    root=Path(found['config']['root'])
    primary,locators=_build_layer(root,found)
    if not found.get('baseRoot'):
        return dict(primary,selection=found['selection']),locators
    base_root=Path(found['baseRoot'])
    base_found=dict(engineVersion=found['engineVersion'],baseMode=found.get('baseMode'),config={'search_order':found['config']['base_search_order']})
    shared,base_locators=_build_layer(base_root,base_found,True)
    entries=list(primary['maps']);effective={}
    for entry in entries:effective.setdefault(entry['path'].casefold(),entry)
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
    entries.sort(key=lambda e:(bool(e.get('shadowedBy')),{'campaign':0,'multiplayer':1,'other':2}.get(e['kind'],2),e['name'].casefold(),e['source'].casefold()))
    token=_sha((found['fingerprint']+'\0'+'\0'.join(e['id'] for e in entries)).encode())
    return dict(primary,baseRoot=str(base_root),baseMode=found.get('baseMode'),selection=found['selection'],catalog=token,maps=entries,
                warnings=primary['warnings']+['共享本体：'+s for s in shared['warnings']]),locators


def catalog(root,*,refresh=False):
    selection=selection_for(root);root=Path(primary_root(selection))
    if not primary_root(selection) or not root.is_dir():raise ValueError('请先选择有效的游戏目录')
    key=json.dumps(selection,sort_keys=True)
    with _build_lock:
        with _lock:
            if not refresh and key in _catalogs:
                _catalogs.move_to_end(key);return _catalogs[key][0]
        with lookup_scope():value=_build(selection)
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
    return raw,entry['file'],dict(label=entry['name'],local=True,path=entry['source'],sha256=entry['sha256'])
