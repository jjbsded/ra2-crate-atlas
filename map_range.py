"""Project an existing, unedited scene into another mission's playable rectangle."""
import base64
import hashlib
import os
import shutil
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from map_storage import storage_path, read_json, write_report, singleflight, compress_downloads, atomic_bytes
from realmap_parser import LANDS, clipped_rect, usable
from realmap_render import camera_rect, camera_coverage


def shape_key(cell):
    return f"{cell['file']}/{cell['subTile']}/{int(bool(cell.get('terrainError')))}"


def encode_shape(mask, dx, dy, box):
    return [dx, dy, box, *mask.shape, base64.b64encode(np.packbits(mask).tobytes()).decode('ascii')]


def decode_shape(row):
    dx, dy, box, height, width, raw = row
    bits = np.unpackbits(np.frombuffer(base64.b64decode(raw), dtype=np.uint8), count=width*height)
    return bits.reshape(height, width), dx, dy, box


def clearance_rules(rules, cells):
    # Clearance needs only land costs, the two crate definitions and overlays present on this map.
    crates = rules.get('CRATERULES', {})
    sections = {name.upper() for name in LANDS}
    sections.update(c['overlayName'] for c in cells if c.get('overlayName'))
    sections.update((crates.get('CRATEIMG','CRATE').upper(), crates.get('WATERCRATEIMG','WCRATE').upper(), 'CRATERULES'))
    fields = ('TRACK','FOOT','FLOAT','LAND','CRATE','WALL','TIBERIUM','NOUSETILELANDTYPE','CRATEIMG','WATERCRATEIMG')
    return {s:{k:rules[s][k] for k in fields if k in rules[s]} for s in sections if s in rules}


def link_download(source, folder, name=None):
    if source.is_file():
        target = folder/(name or source.name)
        try:
            os.link(source, target)
        except OSError:
            shutil.copyfile(source, target)


def project(path, data, folder, progress):
    from map_results import load_report, resource_context
    from realmap import compute_analysis
    from realmap_render import PaintAssets
    from realmap_scenario import range_bytes, range_index

    base, _ = load_report(path)
    meta = deepcopy(base['metadata'])
    index = range_index(data, meta['viewRanges'])
    size = meta['size']
    local = meta['viewRanges'][index]['rect']
    rect = clipped_rect(size, local)
    meta['rangeFamilySha256'] = hashlib.sha256(range_bytes(data, 0)).hexdigest()
    meta.update(sourceSha256=hashlib.sha256(data).hexdigest(), localSize=local, visibleRect=rect, viewRangeIndex=index)
    meta.pop('mineralPreviousResult', None)
    folder.mkdir(parents=True, exist_ok=True)
    (folder/'source.map').write_bytes(data)
    progress('正在更新地图范围', 20)

    rendering = dict(base['rendering'])
    ox, oy = rendering['origin']
    bounds = rendering['cameraRect'] = camera_rect(meta, (ox, oy))
    top = 15*(size[2]+2*rect[1]+1)+oy
    inputs_path = path.parent/'range-inputs.json'
    saved = read_json(inputs_path) if storage_path(inputs_path).is_file() else None
    if saved is None:
        res, theater = resource_context(base, path)
        rules = clearance_rules(theater['effectiveRules'], base['cells'])
        shapes = {}
    else:
        rules = saved['rules']
        shapes = {key:decode_shape(row) for key,row in saved['shapes'].items()}
    assets = None
    cells = {}
    for previous in base['cells']:
        c = dict(previous)
        x, y = c['x'], c['y']
        c['usable'] = usable(c, size[2], rect)
        c['candidate'] = bool(c['usable'] and not c['occupied'] and not c['wall']) if not meta.get('previewOnly') else False
        cx, cy = ox+30*(x-y), oy+15*(x+y-c['level'])
        key = shape_key(c)
        if key not in shapes:
            # Compatibility with reports saved before the small surface-mask table existed.
            if assets is None:
                if saved is not None:
                    res, theater = resource_context(base, path)
                assets = PaintAssets(res, theater, {})
            tile, (_, mask, dx, dy, _) = assets.ground(c)
            shapes[key] = mask, dx, dy, assets.surface_stats[tile][2]
        mask, dx, dy, box = shapes[key]
        c['cameraCoverage'], intersects = camera_coverage(bounds, cx+dx, cy+dy, mask, box)
        c['visibleBand'] = bool(intersects and not c['usable'] and cy <= top)
        cells[x,y] = c
    computed = {}
    if base.get('probability'):
        computed = compute_analysis(cells, folder, meta, {'effectiveRules':rules}, progress, own_cells=True)

    for name in {rendering.get('image'), rendering.get('objectImage'), 'object-audit.json', 'resource-audit.json'} - {None}:
        link_download(storage_path(path.parent/name), folder)
    if saved is None:
        write_report(inputs_path, dict(shapes={k:encode_shape(*v) for k,v in shapes.items()}, rules=rules))
    link_download(storage_path(inputs_path), folder)
    reference = storage_path(path.parent/'result.json')
    if reference.is_file():
        link_download(reference, folder, 'range-base.json'+('.gz' if reference.suffix=='.gz' else ''))
    else:
        # A direct API caller may choose a projection as its next reference.
        write_report(folder/'range-base.json', base)
    # The viewer already owns the reference scene. Transmit only changed cell values.
    fields = ('usable','candidate','cameraCoverage','visibleBand','probability','multiplier','oneAttemptProbability','terms','marked','potentialMarked','clearance')
    changes = []
    for slot, (old, cell) in enumerate(zip(base['cells'], cells.values())):
        mask = 0
        values = []
        for bit, field in enumerate(fields):
            if old.get(field) != cell.get(field):
                mask |= 1 << bit
                values.append(cell.get(field))
        if mask:
            changes.append([slot, mask, *values])
    before = base['metadata']
    metadata_patch = {k:v for k,v in meta.items() if before.get(k) != v}
    packet = dict(parent=before['sourceSha256'], fields=fields, changes=changes, metadata=metadata_patch,
                  removedMetadata=sorted(before.keys()-meta.keys()),
                  cameraRect=bounds, computed=computed)
    write_report(folder/'range.json', packet, compression_level=1)
    return dict(base, metadata=meta, rendering=rendering, **computed, cells=list(cells.values()))


@singleflight
def prepare_download(folder, group):
    # Full reports and CSV exports are materialized only for an explicit download.
    from map_results import load_report, publish_report
    path = folder/'result.json'
    if group == 'report':
        if not storage_path(path).is_file():
            report, _ = load_report(path)
            publish_report(path, report)
    elif not all(storage_path(folder/name).is_file() for name in ('cells.csv','rock-cells.csv','potential-rock-cells.csv')):
        from realmap import write_cell_exports
        report, cells = load_report(path)
        if report.get('probability'):
            with TemporaryDirectory() as temp:
                staging = Path(temp)
                write_cell_exports(cells, staging, report['metadata'], report)
                compress_downloads(staging)
                for file in staging.glob('*.csv.gz'):
                    atomic_bytes(folder/file.name, file.read_bytes())
