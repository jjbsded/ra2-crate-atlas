"""Discover MOD/base resource layers at runtime; persist their selected sources."""
from functools import lru_cache
from copy import copy
import json
from pathlib import Path
import re

from runtime_bootstrap import ROOT
from realmap_resources import BASE_ARCHIVES, Resources, THEATERS
from realmap_format import sha
from realmap_parser import UNIT_REGISTRIES
from map_storage import singleflight

from ra2mod import Context, Resources as DirectoryResources, lookup_scope

DIRECTORY_VERSIONS = ('directory', 'shikong')  # Compatibility with old reports only.
DISCOVERY_VERSION = 4


def profile_path():
    """Settings path; no archive indices or derived search orders are persisted."""
    return ROOT/'data/game-directory.json'


def normalize_selection(value):
    if isinstance(value, (str, Path)):
        value = {'root':str(value), 'baseSource':'auto'}
    if not isinstance(value, dict):
        raise ValueError('资源设置应为目录配置')
    root, mode, base = value.get('root', ''), value.get('baseSource', 'auto'), value.get('baseRoot', '')
    if not all(isinstance(v, str) for v in (root, mode, base)):
        raise ValueError('资源目录和来源应为文本')
    if mode not in ('auto', 'builtin', 'directory'):
        raise ValueError('未知本体来源')
    def path(v):return str(Path(v.strip()).expanduser().resolve()) if v.strip() else ''
    root, base = path(root), path(base) if mode=='directory' else ''
    if mode=='directory' and not base:
        raise ValueError('请选择本体目录')
    return dict(root=root, baseSource=mode, baseRoot=base)


def primary_root(selection):
    return selection['root'] or (selection['baseRoot'] if selection['baseSource']=='directory' else '')


def selected_configuration():
    path = profile_path()
    legacy = ROOT/'profiles/local.json'
    # Retain ONLY the old directory, never its fixed archive order or hashes.
    if not path.exists() and legacy.is_file():
        value = json.loads(legacy.read_text('utf-8-sig')).get('root', '')
        _save_root(value)
        legacy.unlink()
    if not path.is_file():
        return normalize_selection({'root':'', 'baseSource':'builtin'})
    return normalize_selection(json.loads(path.read_text('utf-8-sig')))


def selected_root():
    return primary_root(selected_configuration())


def selection_for(value):
    if value is None:return selected_configuration()
    if isinstance(value, (str, Path)):
        saved = selected_configuration()
        if str(Path(value).expanduser().resolve())==primary_root(saved):return saved
    return normalize_selection(value)


def _save_root(value):
    value = normalize_selection(value)
    path = profile_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), 'utf8')
    temp.replace(path)


def directory_manifest(root):
    selection = selection_for(root)
    value = primary_root(selection)
    if not value:raise ValueError('未选择 MOD 或游戏目录')
    root = Path(value)
    if not root.is_dir():
        raise ValueError('游戏目录不存在；请选择包含 rules/art 或 MIX 资源包的游戏根目录')
    rows = []
    for p in root.iterdir():
        if p.is_file() and p.suffix.lower() in ('.mix', '.ini', '.shp', '.vxl', '.hva', '.pal',
                                               '.tem', '.sno', '.urb', '.ubn', '.des', '.lun', '.dll'):
            stat = p.stat()
            rows.append((p.name, stat.st_size, stat.st_mtime_ns))
        if len(rows) > 10000:
            raise ValueError('游戏根目录文件过多，请选择具体游戏目录')
    own_base = any(name.lower() in ('ra2.mix','ra2md.mix') for name, _, _ in rows)
    payload = any(re.match(r'^(rules|art).*\.ini$', name, re.I) or
                  Path(name).suffix.lower() in ('.mix','.shp','.vxl','.hva','.pal','.tem','.sno','.urb','.ubn','.des','.lun')
                  for name, _, _ in rows)
    if not payload:raise ValueError('所选目录中没有规则或美术资源，请选择 MOD 或完整游戏目录')
    base_root, base_mode = None, None
    if selection['baseSource']=='directory':
        base_root = Path(selection['baseRoot']);base_mode = 'directory'
        if not base_root.is_dir():raise ValueError('本体目录不存在')
        if base_root==root:base_root=None
    elif selection['baseSource']=='auto' and not own_base and root.parent != root:
        parent_files = [p for p in root.parent.iterdir() if p.is_file() and p.name.lower() in BASE_ARCHIVES]
        if any(p.name.lower() in ('ra2.mix','ra2md.mix') for p in parent_files):
            base_root, base_mode = root.parent, 'parent'
    if selection['baseSource']=='builtin':
        from original_resources import resolve
        paths = resolve('yr')
        base_root, base_mode = Path(paths[0]).parent, 'builtin'
    if base_root is not None:
        rows.append(('@shared-base:'+str(base_root), 0, 0))
        rows.append(('@base-mode:'+base_mode, 0, 0))
        for p in base_root.iterdir():
            if not p.is_file():continue
            allowed = p.name.lower() in BASE_ARCHIVES if base_mode!='directory' else p.suffix.lower() in ('.mix','.ini','.shp','.vxl','.hva','.pal','.tem','.sno','.urb','.ubn','.des','.lun','.dll')
            if allowed:
                stat=p.stat();rows.append(('@base/'+p.name,stat.st_size,stat.st_mtime_ns))
    rows.append(('@selection:'+json.dumps(selection, sort_keys=True),0,0))
    from mod_resource_profile import profile_for_root
    profile, warnings = profile_for_root(root)
    if profile or warnings:
        rows.append(('@resource-profile:'+sha(json.dumps([profile,warnings],sort_keys=True).encode()), 0, 0))
    return str(root), tuple(sorted(rows, key=lambda row: row[0].lower()))


def archive_priority(name):
    name = name.lower()
    for rank, pattern in enumerate((r'expandmd(\d+)\.mix', r'expand(\d+)\.mix',
                                    r'ecachemd(\d+)\.mix', r'ecache(\d+)\.mix')):
        match = re.fullmatch(pattern, name)
        if match:
            return rank, -int(match[1]), name
    normal = ('langmd.mix', 'language.mix', 'ra2md.mix', 'ra2.mix',
              'localmd.mix', 'local.mix', 'cachemd.mix', 'cache.mix',
              'conqmd.mix', 'conquer.mix', 'genermd.mix', 'genericmd.mix', 'generic.mix',
              'isogenmd.mix', 'isogen.mix', 'cameomd.mix', 'cameo.mix')
    return (4, normal.index(name), name) if name in normal else (5, 0, name)


def discover(root):
    return _discover(*directory_manifest(root))


@singleflight
@lru_cache(maxsize=4)
def _discover(root, manifest):
    from mod_resource_profile import profile_for_root
    profile, profile_issues = profile_for_root(root)
    base_root = next((name[len('@shared-base:'):] for name, _, _ in manifest if name.startswith('@shared-base:')), None)
    base_mode = next((name[len('@base-mode:'):] for name, _, _ in manifest if name.startswith('@base-mode:')), 'parent')
    selection = json.loads(next(name[len('@selection:'):] for name,_,_ in manifest if name.startswith('@selection:')))
    reader = DirectoryResources(root, [], allow_nonstandard_mix=True, base_root=base_root, base_mode=base_mode)
    mounts, issues, unknown = [], list(profile_issues), []
    warnings, map_warnings = list(profile_issues), list(profile_issues)
    nested = ['localmd.mix', 'local.mix', 'cachemd.mix', 'cache.mix',
              'conqmd.mix', 'conquer.mix', 'genermd.mix', 'genericmd.mix', 'generic.mix',
              'isogenmd.mix', 'isogen.mix', 'cameomd.mix', 'cameo.mix']
    for stem, ext, tilemix in THEATERS.values():
        nested.extend([*tilemix, stem+'md.mix', stem+'.mix', ext+'.mix'])
    if profile:
        for name in profile['rules']:
            suffix = re.fullmatch(r'rules([a-z0-9_]+)\.ini', Path(name).name, re.I)
            if suffix:
                tag = suffix[1]
                nested[:0] = [base+tag+'.mix' for base in ('local','cache','conq','gener','isogen','cameo')]+[stem+tag+'.mix' for stem,_,_ in THEATERS.values()]
        nested[:0] = [mix for cfg in profile['theaters'].values() for mix in cfg.get('mixes', [])]
    nested = list(dict.fromkeys(nested))
    archives = [name for name, _, _ in manifest if not name.startswith('@') and name.lower().endswith('.mix')
                and not re.match(r'^(?:movies|mov|theme|audio|maps|multi)[a-z]*\d*\.mix$', name, re.I)]

    base_mounts = []
    def mount(name, depth=0, base=False):
        if len(mounts)+len(base_mounts) >= 512:
            raise ValueError('资源包数量超过自动发现上限 512')
        try:
            mix = (reader.base if base else reader).open_mount(name)
        except (OSError, ValueError) as error:
            issues.append(f'资源包无法读取，已跳过 {name}：{error}')
            warnings.append(f'已跳过无法读取的资源包 {name}')
            if not base and name in explicit:
                map_warnings.append(f'无法读取配置指定的资源包 {name}')
            return
        (base_mounts if base else mounts).append(name)
        for warning in mix.warnings:
            issues.append(f'资源包索引采用实际文件边界校验 {name}：声明 {warning["declaredBytes"]} 字节，实际 {warning["physicalBytes"]} 字节；{warning["rejectedEntries"]} 个越界索引项不可读取')
            if warning['rejectedEntries']:
                warnings.append(f'{name} 有 {warning["rejectedEntries"]} 个条目无法读取')
        if depth < 2:
            for child in nested:
                if mix.member(child):
                    mount(name+'::'+child, depth+1, base)

    explicit = profile['extraMixes'] if profile else []
    order = explicit+[name for name in sorted(archives, key=archive_priority) if name.casefold() not in {p.casefold() for p in explicit}]
    for name in order:
        mount(name)
        if archive_priority(name)[0] == 5 and name.lower() not in nested and name not in explicit:
            unknown.append(name)
    reader.mounts = [reader.open_mount(name) for name in mounts]
    # Pick the MOD's engine before the parent (which may contain both games).
    primary_reader = copy(reader); primary_reader.base = None
    engine = profile['engine'] if profile else next((version for version, name in (('yr','rulesmd.ini'),('ra2','rules.ini'),('yr','artmd.ini'),('ra2','art.ini')) if primary_reader.candidates(name)), None)
    base_archives = [name[len('@base/'):] for name, _, _ in manifest if name.startswith('@base/') and name.lower().endswith('.mix')]
    if base_mode=='builtin' and engine=='ra2':base_archives=[name for name in base_archives if name.lower()!='ra2md.mix']
    for name in sorted(base_archives, key=archive_priority):
        mount(name, base=True)
    if reader.base is not None:
        reader.base.mounts = [reader.base.open_mount(name) for name in base_mounts]
    if engine is None:
        engine = next((version for version, name in (('yr','rulesmd.ini'),('ra2','rules.ini')) if reader.candidates(name)), None)
    if not engine:
        raise ValueError('目录中未找到 rulesmd.ini / rules.ini（含 MIX 内部）；请选游戏根目录，而非地图文件夹')
    suffix = 'md' if engine == 'yr' else ''
    rules = profile['rules'] if profile else ['rules'+suffix+'.ini']
    art = profile['art'] if profile else ['art'+suffix+'.ini']
    sources = {name: (items[0][0].label if (items := reader.candidates(name)) else None)
               for name in [*rules, *art]}
    for name in rules:
        if not sources[name]:
            raise ValueError('所选资源配置中找不到 '+name)
    for name in art:
        if not sources[name]:
            issues.append(f'未找到 {name}；缺失定义的对象按未知物体处理')
            warnings.append(f'未找到 {name}')
    if unknown:
        issues.append('非常规命名的 MIX 作为末级候选读取，游戏是否加载及其优先级无法确认：'+', '.join(unknown))
    assumptions = ['自动发现顺序：散装文件优先；数字扩展包倒序；标准资源包；其他 MIX 作为末级候选。'
                   '同名文件只选首份，支持显式 #include；自定义启动器注入和扩展 DLL 的加载行为未验证。']
    if profile:
        assumptions.insert(0, '采用目录内的通用渲染资源配置：'+profile['path']+'；其中显式资源包顺序优先于自动发现，未执行配置内的程序或扩展选项。')
    if base_root:
        assumptions.insert(0, '资源顺序：MOD 的散装文件及资源包优先，'+('内置原版资源补齐。' if base_mode=='builtin' else '指定本体目录的散装文件及资源包补齐。' if base_mode=='directory' else '上一级标准本体包补齐，不读取上级的活动 MOD 覆盖或兄弟目录。'))
        settings = (profile or {}).get('theaters', {}).get('TEMPERATE', {})
        required = [settings.get('ini', 'temperat'+suffix+'.ini'), settings.get('palettes', {}).get('iso', 'isotem.pal'), settings.get('palettes', {}).get('unit', 'unittem.pal')]
        for name in required:
            if not reader.candidates(name):
                raise ValueError('MOD 与共享本体中均未找到基础资源 '+name)
    config = dict(schema_version=1, root=root, include_mode='ares', search_order=mounts,
                  order_basis=dict(status='automatic-approximation', assumptions=assumptions),
                  rules=rules, art=art, csf=['ra2'+suffix+'.csf'], ares_stringtables=True, allow_nonstandard_mix=True, resource_headers=True)
    if base_root:
        config.update(base_root=base_root, base_search_order=base_mounts, base_mode=base_mode)
    fingerprint = sha(json.dumps([DISCOVERY_VERSION, root, manifest, mounts, base_mounts], sort_keys=True).encode())
    return dict(config=config, engineVersion=engine, fingerprint=fingerprint,
                sources=sources, issues=issues, assumptions=assumptions, archiveCount=len(archives)+len(base_archives), resourceProfile=profile,
                warnings=warnings, mapWarnings=map_warnings,
                baseRoot=base_root, baseMode=base_mode if base_root else None, selection=selection, baseArchiveCount=len(base_archives))


def status(root=None, found=None):
    value = ''
    try:
        selection = selection_for(root)
        value = primary_root(selection)
        if not value:
            return dict(ready=False, configured=False, root='', selection=selection, reason='未设置游戏目录；原版与尤复可直接使用')
        found = found or discover(selection)
        engine = '尤里的复仇' if found['engineVersion']=='yr' else '红色警戒 2'
        return dict(ready=True, configured=True, root=found['config']['root'], engineVersion=found['engineVersion'],
                    baseRoot=found.get('baseRoot'), baseMode=found.get('baseMode'), selection=selection,
                    fingerprint=found['fingerprint'],
                    sources=found['sources'], warnings=found['warnings'], archiveCount=found['archiveCount'],
                    reason=f'目录资源已就绪 · {engine}')
    except (OSError, ValueError, TypeError, AttributeError) as error:
        return dict(ready=False, configured=bool(value), root=value, reason='目录资源无法读取：'+str(error))


def configure(root):
    value = normalize_selection(root)
    found = discover(value) if primary_root(value) else None
    _save_root(value)
    legacy = ROOT/'profiles/local.json'
    if legacy.is_file():
        legacy.unlink()
    return status(value, found)


def discovery_for_report(meta):
    root = meta.get('resourceSelection') or meta.get('resourceRoot') or selected_configuration()
    if not root:
        raise ValueError('该结果需要游戏目录资源，请设置目录并重新分析地图')
    found = discover(root)
    if meta.get('resourceFingerprint') and found['fingerprint'] != meta['resourceFingerprint']:
        raise ValueError('该结果对应的游戏资源已变化，请使用所选目录重新分析地图')
    return found


def root_for_report(meta):
    found = discovery_for_report(meta)
    return found['selection'] if meta.get('resourceSelection') else found['config']['root']


class ModResources(Resources):
    def __init__(self, root, source):
        # Also accept a saved source selection or legacy settings file.
        if not isinstance(root, dict):
            root = Path(root)
            if root.is_file() and root.suffix.lower() == '.json':
                root = json.loads(root.read_text('utf-8-sig'))
        self.discovery = discover(root)
        self.theater_settings = (self.discovery.get('resourceProfile') or {}).get('theaters', {})
        self.context = Context(self.discovery['config'], source, allow_terrain_map=True)
        self.rules = self.flatten('rules')
        if source is not None:
            # The map preview resolves placed IDs against this table. A MOD with
            # no registry has zero known overlays, including any on this map.
            self.rules.setdefault('OVERLAYTYPES', {})
        self.missing_units = self.missing_map_units()
        self.art = self.flatten('art')
        self.rules_bytes = json.dumps(self.rules, sort_keys=True).encode()
        self.mix_paths = tuple(self.context.config['search_order'])+tuple('@base/'+m for m in self.context.config.get('base_search_order', []))
        self.version = self.discovery['engineVersion']
        self.art_hash = sha(json.dumps(self.art, sort_keys=True).encode())

    def missing_map_units(self):
        doc = self.context.map_doc
        incomplete = {'unresolved-include-or-root', 'include-limit', 'include-not-enabled', 'ambiguous-include-list'}
        if not doc or any(i['domain'] == 'rules' and i['code'] in incomplete for i in self.context.issues):
            return frozenset()
        registered = {v.strip().upper() for registry in (*UNIT_REGISTRIES.values(), 'BUILDINGTYPES')
                      for v in self.rules.get(registry, {}).values()}
        referenced = {f[1].strip().upper() for section, registry in UNIT_REGISTRIES.items()
                      if registry in self.rules for row in doc.rows(section)
                      if len(f := row.value.split(',', 5)) >= 5}
        return frozenset(referenced - registered)

    def flatten(self, domain):
        result = {}
        map_layer = False
        for layer in self.context.layers[domain]:
            doc = self.context.documents[layer['source']]
            map_layer = map_layer or doc is self.context.map_doc
            for entry in doc.entries:
                name, key = entry.section.upper(), entry.key.upper()
                if name == '#INCLUDE' or name.endswith('PACK') or name in ('ISOMAPPACK5','PREVIEWPACK'):
                    continue
                section = result.setdefault(name, {})
                # Techno declarations in a scenario add names, even when their
                # numeric keys overlap the MOD's registry (e.g. 1=DNOAA).
                if map_layer and name in (*UNIT_REGISTRIES.values(), 'BUILDINGTYPES') and key in section and section[key].upper() != entry.value.upper():
                    key = '+'
                if key == '+':
                    key = str(max((int(k) for k in section if k.isdigit()), default=-1)+1)
                section[key] = entry.value
        return result

    def get(self, names, filename):
        found = self.context.resources.get(filename, required=False)
        if found:
            return found[0]
        raise ValueError('所选游戏目录中找不到 '+filename)


def preview(data, folder, filename, progress, minerals_enabled=True, resource_root=None):
    """Compatibility entry; new analysis callers use realmap.analyze."""
    from realmap import analyze_directory
    return analyze_directory(data, folder, filename, progress, minerals_enabled, resource_root)
