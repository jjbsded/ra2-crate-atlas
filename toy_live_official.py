"""Ship official multiplayer sources and their verified visual scene, without probability tables."""
import gzip
import hashlib
import json
from pathlib import Path

from official_maps import select


VISUAL_COLUMNS = ('surface', 'visibleSurface', 'surfaceVisibility', 'labelOffset', 'cameraCoverage', 'visibleBand')


def read_gzip(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def compressed(directory, prefix, suffix, raw):
    digest = hashlib.sha256(raw).hexdigest()
    path = directory / (prefix + digest + suffix)
    if not path.exists():
        path.write_bytes(gzip.compress(raw, 9, mtime=0))
    return path


def install(site, source):
    catalog_file = site / 'catalog.json'
    catalog = json.loads(catalog_file.read_bytes())
    folder = site / 'live/official'
    folder.mkdir(exist_ok=True)
    scenes = {}
    for entry in catalog['maps']:
        for version, variant in entry['variants'].items():
            raw, _, _ = select(entry['id'], version)
            path = compressed(folder, '', '.map.gz', raw)
            variant['inputSha256'] = path.name.split('.')[0]
            if variant.get('liveFrom'):
                # A compatible map can have different artwork under the other engine.
                continue
            if variant.get('scenes') and all(item.get('rendering') and (site / item['file']).is_file() for item in variant['scenes'].values()):
                continue
            former = variant.get('scenes', {})
            variant['scenes'] = {}
            for layout, route in variant['reports'].items():
                if route not in scenes:
                    previous = site/former[layout]['file'] if layout in former else None
                    if previous and previous.is_file():
                        payload = read_gzip(previous)
                        render = payload.pop('rendering')
                    else:
                        report_file = site / route
                        if not report_file.is_file():
                            report_file = source / route
                        report = read_gzip(report_file)
                        meta = report['metadata']
                        if (meta['sourceSha256'], meta['version']) != (variant['inputSha256'], version):
                            raise ValueError(f'Official art/source mismatch: {route}')
                        transport = report['_static']
                        table = read_gzip(report_file.parent / transport['base'])
                        columns = {**table['columns'], **transport['columns']}
                        render = report['rendering'].copy()
                        original = render['original'].copy()
                        art = (report_file.parent / original['index']).resolve()
                        dest = site / 'art' / art.name
                        if not dest.is_file():
                            raise ValueError(f'Missing official drawing instructions: {dest}')
                        original['index'] = '../../../art/' + art.name
                        render['original'] = original
                        payload = dict(count=table['count'], columns={k: columns[k] for k in VISUAL_COLUMNS if columns.get(k)})
                    data = json.dumps(payload, separators=(',', ':'), ensure_ascii=False).encode()
                    file = compressed(site / 'art', 'map-visual-', '.json.gz', data)
                    scenes[route] = dict(file=file.relative_to(site).as_posix(), rendering=render)
                variant['scenes'][layout] = scenes[route]
    used = {item['file'] for entry in catalog['maps'] for variant in entry['variants'].values() for item in variant.get('scenes', {}).values()}
    for file in (site/'art').glob('map-visual-*.json.gz'):
        if file.relative_to(site).as_posix() not in used:
            file.unlink()
    catalog['liveOfficial'] = 1
    catalog['precomputed'] = False
    catalog_file.write_text(json.dumps(catalog, separators=(',', ':'), ensure_ascii=False), 'utf8')
    # These generated files belonged to the old report transport only.
    for pattern in ('data/*/*/result.json.gz', 'shared/cells-*.json.gz', 'shared/search-*.bin.gz', 'live/simulation/*.json.gz'):
        for file in site.glob(pattern):
            file.unlink()
