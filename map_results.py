"""Shared report access, source validation and resource provenance.

Consumers treat cached reports as read-only. This module has no dependency on
the HTTP server or either renderer; heavy resource imports are deferred.
"""
from functools import lru_cache
from collections import OrderedDict
from copy import copy
import hashlib
import json
import os
from pathlib import Path
import re
import threading
from map_storage import PUBLICATION_LOCK, decode_bytes, storage_path, singleflight, write_report

ROOT = Path(__file__).resolve().parent
_contexts = OrderedDict()
_context_lock = threading.Lock()
_reports = OrderedDict()  # One read-only report and cell index per canonical path, at most two paths.


def _dependency_names(res):
    """Include absent optional files: appearing later can change the context."""
    ctx = res.context
    names = set(getattr(ctx.resources, 'requested_names', ()))
    for value in (ctx.config.get('rules', 'rulesmd.ini'), ctx.config.get('art')):
        names.update(value if isinstance(value, list) else [value])
    names.update(ctx.config.get('csf', []))
    if ctx.config.get('ares_stringtables'):
        names.update(f'stringtable{i:02}.csf' for i in range(100))
    names.update(entry.value for doc in ctx.documents.values() for entry in doc.rows('#include'))
    names.update(info['name'] for _, info in ctx.resources.cache.values())
    return sorted(name for name in names if name)


def _dependency_stamp(root, names, base_root=None):
    from ra2mod import local_path, Slice
    entries, stamps = {}, []
    root = Path(root).resolve()
    for name in names:
        try:
            path = local_path(root, name, entries=entries)
            if not path.is_file() and base_root:
                path = local_path(Path(base_root).resolve(), name, entries=entries)
            # Hash loose definitions, even if their size/mtime were preserved.
            # Packed members are covered by discovery's archive fingerprint.
            source = Slice(path, 0, path.stat().st_size, str(path)) if path.is_file() else None
            stamps.append((name, hashlib.sha256(source.read()).hexdigest() if source else None))
        except (OSError, ValueError) as error:
            stamps.append((name, type(error).__name__, str(error)))
    return tuple(stamps)


def _directory_context(meta, path):
    from realmap_mod import ModResources, discovery_for_report
    found = discovery_for_report(meta)  # Revalidate archives even on cache hits.
    root = found['config']['root']
    # Generated render folders of the same map share one rules context. A
    # map-local include still makes its directory part of resource identity.
    content = source_ini(source_bytes({'metadata': meta}, path), True)
    local_scope = str(path.parent.resolve()) if '#INCLUDE' in content else None
    key = (str(Path(root).resolve()), found['fingerprint'],
           local_scope, meta['sourceSha256'], meta['theater'])
    with _context_lock:
        entry = _contexts.get(key)
        base = found.get('baseRoot') if found.get('baseMode')=='directory' else None
        reused = entry is not None and _dependency_stamp(root, entry[2], base) == entry[3]
        if not reused:
            res = ModResources(found['selection'], path.parent/'source.map')
            theater = res.theater(meta['theater'])
            names = _dependency_names(res)
            entry = (res, theater, names, _dependency_stamp(root, names, base))
            _contexts[key] = entry
        _contexts.move_to_end(key)
        while len(_contexts) > 2:
            _contexts.popitem(last=False)
        # Per-request readers can cache sprites without retaining an unbounded
        # image collection in the context cache or sharing mutable dictionaries.
        res = copy(entry[0]); res.context = copy(res.context)
        reader = copy(res.context.resources)
        for attr in ('cache', 'mix_cache', 'archive_info'):
            setattr(reader, attr, dict(getattr(reader, attr)))
        reader.requested_names = set(getattr(reader, 'requested_names', ()))
        res.context.resources = reader
        res.context_reused = reused
        return res, dict(entry[1])


def remember_analysis_context(meta, path, res):
    """Publish a completed analysis's already-read resources for its first viewer."""
    if meta.get('version') != 'directory' or meta.get('simulationPlan'):
        return
    from realmap_mod import discovery_for_report
    root = res.discovery['config']['root']
    content = source_ini(source_bytes({'metadata':meta}, path), True)
    # Map-local include provenance is still handled by the ordinary loader.
    if '#INCLUDE' in content:
        return False
    try:
        discovery_for_report(meta)
    except (OSError, ValueError):
        return False  # Inputs changed while rendering; never seed stale data.
    local_scope = None
    key = (str(Path(root).resolve()), res.discovery['fingerprint'], local_scope,
           meta['sourceSha256'], meta['theater'])
    names = _dependency_names(res)
    stamps = _dependency_stamp(root, names, res.discovery.get('baseRoot') if res.discovery.get('baseMode')=='directory' else None)
    loaded = {name.casefold():info for _,info in res.context.resources.cache.values() for name in [info['name']]}
    for row in stamps:
        if len(row) != 2:
            return False
        name, current = row
        if current is not None:
            observed = loaded.get(name.casefold())
            if observed is None or observed['sha256'] != current:
                return False  # Detect loose-file edits with preserved size/mtime.
    entry = res, res.theater(meta['theater']), names, stamps
    with _context_lock:
        _contexts[key] = entry
        _contexts.move_to_end(key)
        while len(_contexts) > 2:
            _contexts.popitem(last=False)
    return True


def result_path(value):
    if not isinstance(value, str) or not re.fullmatch(r'/output/[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+){0,2}/result\.json', value):
        raise ValueError('需要本工具生成的地图分析结果')
    path = storage_path((ROOT/value.lstrip('/')).resolve()).resolve()
    if not path.is_relative_to((ROOT/'output').resolve()) or not path.is_file():
        raise ValueError('地图分析结果不存在，请重新分析地图')
    return path


def _file_version(stat):
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns


def _index_report(report):
    return report, {(c['x'], c['y']): c for c in report.get('cells', [])}


def _remember(path, version, value):
    _reports[path] = version, value
    _reports.move_to_end(path)
    if len(_reports) > 2:
        _reports.popitem(last=False)
    return value


@singleflight
def read_report(path, stored, version):
    with PUBLICATION_LOCK:
        entry = _reports.get(path)
        if entry and entry[0] == version:
            return entry[1]
        if storage_path(path) != stored:
            return None
        # Release the Windows read handle before a publisher can replace the file.
        with stored.open('rb') as stream:
            if _file_version(os.fstat(stream.fileno())) != version:
                return None
            raw = stream.read()
            if _file_version(os.fstat(stream.fileno())) != version:
                return None
    value = _index_report(json.loads(decode_bytes(stored, raw)))
    with PUBLICATION_LOCK:
        if storage_path(path) == stored and _file_version(stored.stat()) == version:
            return _remember(path, version, value)
    return None


def load_report(path):
    path = Path(path).resolve()
    if path.suffix == '.gz':
        path = path.with_suffix('')
    while True:
        with PUBLICATION_LOCK:
            stored = storage_path(path)
            version = _file_version(stored.stat())
            entry = _reports.get(path)
            if entry and entry[0] == version:
                _reports.move_to_end(path)
                return entry[1]
        value = read_report(path, stored, version)
        if value is not None:
            return value


def publish_report(path, report, *, compressed=True):
    path = Path(path).resolve()
    value = _index_report(report)
    def published(stored):
        _remember(path, _file_version(stored.stat()), value)
    return write_report(path, report, compressed=compressed, on_published=published)


def source_bytes(report, path, *, required=True):
    try:
        data = (path.parent/'source.map').read_bytes()
    except OSError as error:
        if not required:
            return None
        raise ValueError('原地图记录缺失或无法读取，请重新导入地图') from error
    if hashlib.sha256(data).hexdigest() != report['metadata']['sourceSha256']:
        raise ValueError('原地图记录已变化，请重新导入地图')
    return data


@lru_cache(maxsize=2)
def source_ini(data, append_lists=False):
    from realmap_format import ini
    return ini(data, append_lists=append_lists)


def resource_context(report, path):
    from realmap_format import ini, sha
    from realmap_resources import resources
    path = Path(path)
    meta = report['metadata']
    directory = meta['version'] in ('directory', 'shikong')
    data = source_bytes(report, path, required=directory)
    if directory:
        res, theater = _directory_context(meta, path)
        if meta.get('artSha256') and res.art_hash != meta['artSha256']:
            raise ValueError('当前 art 定义与该分析结果不一致，请重新分析地图')
    else:
        res = resources(meta['version'])
        theater = res.theater(meta['theater'])
    if theater['configSha256'] != meta['theaterSha256'] or sha(res.rules_bytes) != meta['rulesSha256']:
        raise ValueError('当前资源与该分析结果不一致，请重新分析地图')
    rules = {key:dict(section) for key, section in res.rules.items()}
    if data is not None and not directory:
        for key, section in source_ini(data).items():
            if not key.endswith('PACK') and key != 'ISOMAPPACK5':
                rules.setdefault(key, {}).update(section)
    theater['effectiveRules'] = rules
    from realmap_palette_lighting import active_lighting
    lighting = source_ini(data).get('LIGHTING', {}) if data is not None else {}
    theater['mapLighting'] = active_lighting(lighting, meta.get('useMapLighting', True))
    return res, theater

def default_buff_radius(content, res):
    # Simulation inherits this display default per key, even when a short MOD
    # rules file replaces its base INI as a whole for normal map analysis.
    from realmap_format import ini
    for rules in (content, res.rules):
        value = rules.get('CRATERULES', {}).get('CRATERADIUS')
        if value is not None:
            return value
    context = getattr(res, 'context', None)
    if context is not None:
        reader = context.resources.base or context.resources
        filename = 'rulesmd.ini' if res.version == 'yr' else 'rules.ini'
        for source, _ in reader.candidates(filename):
            try:
                value = ini(source.read()).get('CRATERULES', {}).get('CRATERADIUS')
            except (ValueError, OSError):
                continue
            if value is not None:
                return value
    return 3


def simulation_source(report, path, *, context=None):
    from realmap_simulation import recipe, CELL_FIELDS
    from realmap_format import ini, yes
    from realmap_parser import map_rules, tolerant_rules, land_after
    meta = report['metadata']
    if meta.get('version') not in ('ra2', 'yr', 'directory', 'shikong') or meta.get('previewOnly'):
        raise ValueError('当前结果没有可编辑的地图布局，请重新分析地图')
    if meta.get('mineralsEnabled') is False or meta.get('simulationPlan'):
        raise ValueError('请从默认布局载入模拟编辑源地图')
    content = source_ini(source_bytes(report, path), meta.get('version') in ('directory','shikong'))
    res, theater = context if context is not None else resource_context(report, path)
    rules = tolerant_rules(content, res) if meta.get('approximate') else map_rules(content, res, [])[0]
    local_names = {}
    if getattr(res, 'context', None):
        for registry in ('VEHICLETYPES','INFANTRYTYPES','AIRCRAFTTYPES','BUILDINGTYPES','TERRAINTYPES','OVERLAYTYPES'):
            for kind in rules.get(registry, {}).values():
                kind = kind.strip().upper()
                label = rules.get(kind, {}).get('UINAME')
                if label:
                    resolved = res.context.display_name(label)
                    name = resolved.get('value') or resolved.get('candidate')
                    if name:
                        local_names[kind] = name
    return dict(schema=1, moveWallOverlay=True, sourceSha256=meta['sourceSha256'], version=meta['version'],
                map=recipe(content, rules), rules=rules, objectNames=local_names, crateRadius=default_buff_radius(content, res), art=res.art, approximate=bool(meta.get('approximate')),
                allowOre={file:yes(theater['config'][section].get('ALLOWTIBERIUM','no')) for section,file,_ in theater['definitions']},
                cells=[{**{k: c.get(k) for k in CELL_FIELDS},'tileLand':land_after(c['rawLand'],c['slope'],None,c.get('higher',[]),meta.get('cliffBackImpassability',2))} for c in report['cells']])
