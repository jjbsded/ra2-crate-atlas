"""Offline official multiplayer catalog. Map bytes are selected by catalog ID."""
from functools import lru_cache
import ctypes
import os
import hashlib
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parent
DATA = ROOT/'official-maps'
VERSIONS = {'ra2': '原版', 'yr': '尤复'}
MODES = {'standard': '作战', 'teamgame': '小队联盟', 'navalwar': '海战', 'megawealth': '巨富',
         'duel': '抢地盘', 'meatgrind': '生死斗', 'cooperative': '合作'}
MODE_ORDER = {mode:index for index,mode in enumerate(MODES)}


def simplified(text):
    if not text or os.name != 'nt':
        return text
    function = ctypes.windll.kernel32.LCMapStringEx
    function.argtypes = [ctypes.c_wchar_p,ctypes.c_uint,ctypes.c_wchar_p,ctypes.c_int,
                        ctypes.c_wchar_p,ctypes.c_int,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_longlong]
    function.restype = ctypes.c_int
    out = ctypes.create_unicode_buffer(len(text)*2+2)
    if not function('zh-CN',0x02000000,text,-1,out,len(out),None,None,0):
        raise OSError('无法将官方中文地图名转换为简体')
    return out.value


def menu_versions(entry):
    """Official menu membership is separate from compatible analysis engines."""
    sources = entry.get('sources') or [dict(s, version=v) for v, s in entry['variants'].items()]
    return [v for v in VERSIONS if any(s['version']==v and s.get('nativeMenu', True) for s in sources)]


def menu_label(entry):
    versions = menu_versions(entry)
    suffix = '' if len(versions)==2 else '['+VERSIONS[versions[0]]+']'
    return entry['name']+suffix+''.join('['+name+']' for name in entry['modeNames'])


def display_name(name):
    # Player counts belong in the separate metadata line, not in search names.
    return re.sub(r'\s*[（(]\s*\d+\s*(?:[-－–~～]\s*\d+)?\s*[）)]\s*$', '', name).strip()


def group_maps(sources):
    groups = {}
    for source in sources:
        # A mode label is not a physical difference. Unknown inputs remain separate.
        fingerprint = source.get('crateFingerprint') or source['version']+':'+source['file']
        groups.setdefault((fingerprint, tuple(source['players'])), []).append(source)
    # Keep the established visual-scene equivalence, then join same-name
    # groups only after every original search origin/frame is proved equal.
    parents={key:key for key in groups}
    def find(key):
        while parents[key]!=key:
            parents[key]=parents[parents[key]];key=parents[key]
        return key
    matched={}
    for key,members in groups.items():
        for source in members:
            probability=source.get('probabilityFingerprint')
            if not probability or source.get('unsupportedReason'):continue
            candidate=(source['name'],probability,tuple(source['players']))
            if candidate in matched:parents[find(key)]=find(matched[candidate])
            else:matched[candidate]=key
    joined={}
    for key,members in groups.items():joined.setdefault(find(key),[]).extend(members)
    groups={}
    for members in joined.values():
        scenes={s.get('crateFingerprint') or s['version']+':'+s['file'] for s in members}
        fingerprint=next(iter(scenes)) if len(scenes)==1 else 'probability:'+next(s['probabilityFingerprint'] for s in members if s.get('probabilityFingerprint'))+':names:'+'|'.join(sorted({s['name'] for s in members}))
        groups[fingerprint,tuple(members[0]['players'])]=members
    entries = []
    for (fingerprint, players), members in groups.items():
        modes = sorted({m for s in members for m in s['modes'] if m in MODES}, key=lambda m:(MODE_ORDER[m], list(MODES).index(m)))
        if not modes:
            continue
        mode = modes[0]
        # Prefer the native registration for each engine, then its menu order.
        members = sorted(members, key=lambda s:(not s.get('nativeMenu', True), s.get('menuOrder', 0), s['file']))
        variants = {}
        for source in members:
            variants.setdefault(source['version'], source)
        representative = variants.get('yr') or variants['ra2']
        name=representative['name'].casefold()
        identity = '|'.join([name, fingerprint])
        if sum(key[0]==fingerprint for key in groups)>1:
            identity+='|players:'+','.join(map(str,players))
        entries.append(dict(id=hashlib.sha256(identity.encode()).hexdigest()[:20],
            name=representative['name'], englishName=representative.get('englishName'), mode=mode, modeName=MODES[mode], modes=modes,
            names=sorted({s['name'] for s in members}),
            variants=variants, shared=len(variants)==2, players=representative['players'],
            size=representative['size'], theater=representative['theater'],
            menuOrder=representative.get('menuOrder', 0),
            menuNative=representative.get('nativeMenu', True),
            probabilityEquivalent=len({s.get('crateFingerprint') for s in members})>1,
            sources=[dict(s) for s in members]))
    # Hide a redundant mode only if no map needs it as a distinct menu entry.
    redundant = {m for m in ('meatgrind', 'navalwar') if not any(e['mode'] == m for e in entries)}
    for entry in entries:
        entry['modes'] = [m for m in entry['modes'] if m not in redundant]
        entry['modeNames'] = [MODES[m] for m in entry['modes']]
        entry['menuVersions'] = menu_versions(entry)
        entry['label'] = menu_label(entry)
    return sorted(entries, key=lambda e:(MODE_ORDER[e['mode']], e['menuOrder'], e['name'],e['id']))


@lru_cache(maxsize=2)
def _catalog(path, size, modified):
    data = json.loads(Path(path).read_text('utf8'))
    if data.get('schemaVersion') != 1:
        raise ValueError('官方地图目录版本不受支持，请更新工具')
    return data


def catalog():
    path = DATA/'catalog.json'
    try:
        stat = path.stat()
        return _catalog(str(path), stat.st_size, stat.st_mtime_ns)
    except OSError as error:
        raise ValueError('官方地图包缺失，请完整解压工具包') from error


def select(map_id, version):
    if version not in VERSIONS:
        raise ValueError('官方地图只支持原版或尤里的复仇')
    entry = next((e for e in catalog()['maps'] if e['id'] == map_id or map_id in e.get('aliases', [])), None)
    if entry is None or version not in entry['variants']:
        raise ValueError('地图或版本不在官方地图目录中，请重新选择')
    source = entry['variants'][version]
    if source.get('unsupportedReason'):
        raise ValueError('此官方地图暂不支持精确概率：'+source['unsupportedReason'])
    try:
        with zipfile.ZipFile(DATA/'maps.zip') as archive:
            member = archive.getinfo(source['path'])
            if not 0 < member.file_size <= 16*1024*1024:
                raise ValueError('官方地图尺寸无效')
            raw = archive.read(member)
    except (OSError, KeyError, zipfile.BadZipFile) as error:
        raise ValueError('官方地图包缺失或损坏，请完整解压工具包') from error
    if hashlib.sha256(raw).hexdigest() != source['sha256']:
        raise ValueError('官方地图校验失败，请重新完整解压工具包')
    return raw, source['file'], dict(id=entry['id'], label=entry['label'], name=entry['name'],
        mode=entry['mode'], modeName=entry['modeName'], modes=entry.get('modes', [entry['mode']]),
        modeNames=entry.get('modeNames', [entry['modeName']]), version=version, shared=entry['shared'],
        menuVersions=menu_versions(entry),
        sourceArchive=source['archive'], sourceSha256=source['sha256'],
        crateGeneration=source.get('crateGeneration'))
