"""Validated result reuse for stock imports and explicit MOD/base contexts."""
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import shutil
from time import perf_counter
from runtime_bootstrap import ROOT
from map_results import result_path
from map_storage import read_json, synchronized


@lru_cache(maxsize=1)
def renderer_fingerprint():
    # Complete result reuse must bind calculation, parsing and drawing code,
    # independently of the optional bundled precomputed-data manifest.
    files = sorted(p for p in ROOT.glob('*.py') if not p.name.startswith(('verify-', 'build-')))
    files += sorted((ROOT/'resource_context').glob('*.py'))
    files += [ROOT/'realmap-search.c', ROOT/'voxel-worker.cs', ROOT/'runtime/voxel/provenance.json', ROOT/'runtime/voxel/CncVxlRenderText.dll']
    return hashlib.sha256(b''.join(str(p.relative_to(ROOT)).encode()+(p.read_bytes() if p.suffix=='.dll' else p.read_bytes().replace(b'\r\n', b'\n')) for p in files)).hexdigest()


def key(raw, version, enabled, paths, *, context=None, use_map_lighting=True):
    from official_precomputed import digest, canonical
    import original_resources
    if version in ('directory', 'shikong'):
        if context is None:return None
        found=context.discovery
        resource=dict(selection=found['selection'],fingerprint=found['fingerprint'],rules=digest(context.rules_bytes),art=context.art_hash)
    elif version in ('ra2','yr'):
        if tuple(str(Path(p).resolve()) for p in paths or ()) != original_resources.resolve(version):
            return None
        resource=dict(bundled=version)
    else:return None
    value=dict(sourceSha256=digest(raw),version=version,mineralsEnabled=enabled,resource=resource,useMapLighting=use_map_lighting)
    return digest(canonical([2,value,renderer_fingerprint()]))


def dependencies(context, extra=()):
    if context is None:return None
    from map_results import _dependency_names, _dependency_stamp
    found=context.discovery;names=sorted(set(_dependency_names(context))|set(extra))
    base=found.get('baseRoot') if found.get('baseMode')=='directory' else None
    return dict(names=names,stamps=_dependency_stamp(found['config']['root'],names,base))


def index_path(identity):
    return ROOT/'output/official-render-cache'/(identity+'.json')


def checksum(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


@synchronized
def reuse(identity, folder, filename, progress, *, context=None, official=None, on_match=None):
    if not identity:
        return None
    started = perf_counter()
    try:
        entry = json.loads(index_path(identity).read_text('utf8'))
        if not isinstance(entry, dict) or entry.get('identity') != identity or not isinstance(entry.get('files'), dict):
            return None
        proof=entry.get('dependencies')
        if proof is not None:
            if context is None:return None
            current=dependencies(context,proof['names'])
            if json.loads(json.dumps(current))!=proof:return None
        source = result_path(entry['url']).parent
        files = []
        for name, expected in entry['files'].items():
            if name.startswith('voxel-cache/'):
                continue  # Older indexes included private native-worker scratch files.
            path = (source/name).resolve()
            if Path(name).is_absolute() or not path.is_relative_to(source.resolve()) or not (folder/name).resolve().is_relative_to(folder.resolve()) or not path.is_file() or checksum(path) != expected:
                return None
            files.append((name, path))
        if not {'source.map', 'search.bin'} <= set(entry['files']) or not {'result.json', 'result.json.gz'} & set(entry['files']):
            return None
        report = read_json(source/'result.json')
        if not isinstance(report, dict) or not isinstance(report.get('metadata'), dict) or report['metadata'].get('previewOnly') or not report.get('probability'):
            return None
        images = {report.get('rendering', {}).get(field) for field in ('image', 'objectImage')} - {None}
        if not images.issubset(entry['files']):
            return None
        progress('复用已校验的地图画面与计算结果', 85)
        if on_match is not None:
            meta = report['metadata']
            provenance = meta.get('localMap') or meta.get('officialMap')
            if (meta.get('filename') == Path(filename.replace('\\', '/')).name[:160]
                    and provenance == official and not meta.get('mineralPreviousResult')):
                from map_output_cache import pin
                with pin(source):
                    on_match(entry['url'], meta['cellCount'])
                return entry['url']
        folder.mkdir(parents=True, exist_ok=True)
        for name, path in files:
            if name in ('result.json', 'result.json.gz'):
                continue
            target = folder/name
            target.parent.mkdir(parents=True, exist_ok=True)
            # Keep new results independent: subsequent rendering or metadata
            # updates must never mutate an older report through a hard link.
            shutil.copy2(path, target)
        meta = report['metadata']
        meta.pop('mineralPreviousResult', None)
        for name in ('officialMap','localMap','displayName'):meta.pop(name,None)
        meta['filename'] = Path(filename.replace('\\', '/')).name[:160]
        meta['calculationSource'] = dict(kind='local-cache')
        meta['elapsedSeconds'] = round(perf_counter()-started, 3)
        if context is not None:
            context._result_cache_names=proof['names'] if proof is not None else ()
            context._result_cache_proof=proof
        return report
    except (OSError, ValueError, TypeError, KeyError):
        return None


@synchronized
def remember(identity, folder, url, *, context=None):
    if not identity:
        return
    try:
        report = read_json(folder/'result.json')
        if report['metadata'].get('previewOnly') or not report.get('probability'):
            return
        if report['metadata'].get('version') in ('directory','shikong') and context is None:return
        proof=dependencies(context,getattr(context,'_result_cache_names',()))
        if context is not None:
            from realmap_mod import discovery_for_report
            discovery_for_report(report['metadata'])
            observed=getattr(context,'_result_cache_proof',None)
            if observed is not None:
                if json.loads(json.dumps(proof))!=observed:return
            else:
                loaded={info['name'].casefold():info['sha256'] for _,info in context.context.resources.cache.values()}
                if any(len(row)!=2 or row[1] is not None and loaded.get(row[0].casefold())!=row[1] for row in proof['stamps']):return
        files = {}
        for parent, directories, names in os.walk(folder):
            directory = Path(parent)
            if directory == folder and 'voxel-cache' in directories:
                directories.remove('voxel-cache')
            for name in names:
                if name in ('.in-use', '.last-used', 'mineral-variants.json', 'loading-preview.jpg') or name.endswith('.tmp'):
                    continue
                path = directory/name
                if path.is_file():
                    files[path.relative_to(folder).as_posix()] = checksum(path)
        target = index_path(identity); target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_suffix('.tmp'); temp.write_text(json.dumps(dict(identity=identity, url=url, files=files,dependencies=proof)), 'utf8')
        os.replace(temp, target)
    except (OSError, ValueError, TypeError, KeyError):
        pass  # A cache failure must not discard a completed map.
