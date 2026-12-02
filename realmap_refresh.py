"""Explicit upgrades of saved map reports; orchestration above the renderers."""
import json
from copy import deepcopy
from pathlib import Path
from shutil import copyfile
from realmap_render import render, refresh_sprite_issues
from map_storage import read_json, write_report, storage_path


def refresh_overlay_art(cells, theater):
    artwork = theater.get('wallArt', {})
    for point, cell in cells.items():
        cell.pop('visualOverlay', None)
        if point in artwork:
            cell['visualOverlay'] = artwork[point]


def rebuild_overlay_art(cells, theater, art):
    """Reproject a saved report's cells from the current logical map objects."""
    from realmap_simulation import structure_overlay_art
    theater['wallArt'], theater['overlayStructureIds'] = structure_overlay_art(
        cells, theater['mapObjects'], theater['effectiveRules'], art)
    refresh_overlay_art(cells, theater)


def lighting_variant(source, data, folder, use_map_lighting, progress, *, context=None, mix_paths=None):
    """Build new artwork while reusing the exact analysis report and downloads."""
    from map_results import load_report
    from realmap_parser import parse_map
    from realmap_palette_lighting import configure

    report, _ = load_report(source)
    meta = deepcopy(report['metadata'])
    folder.mkdir(parents=True, exist_ok=True)
    (folder/'source.map').write_bytes(data)
    _, res, theater, tmps, _ = parse_map(
        data, folder, meta.get('engineVersion', meta['version']), mix_paths=mix_paths,
        resource_context=context, visual_only=bool(meta.get('approximate') or meta.get('previewOnly')),
        minerals_enabled=meta.get('mineralsEnabled', True), simulation=meta.get('simulationPlan'))
    meta.pop('useMapLighting', None)
    meta.pop('mineralPreviousResult', None)
    meta.pop('sceneLighting', None)
    if theater.get('sceneLighting'):
        meta['sceneLighting'] = theater['sceneLighting']
    configure(theater, meta, use_map_lighting)
    cells = {(cell['x'], cell['y']): dict(cell, bridge=deepcopy(cell.get('bridge'))) for cell in report['cells']}
    refresh_overlay_art(cells, theater)
    rendering = render(cells, res, theater, tmps, folder, meta, progress)
    refresh_sprite_issues(meta, rendering)
    if (source.parent/'range.json.gz').is_file():
        from map_range import prepare_download
        prepare_download(source.parent, 'csv')
    available = ('search.bin', 'search-grid.bin', 'IsoMapPack5.bin', 'OverlayPack.bin', 'OverlayDataPack.bin',
                 'cells.csv', 'rock-cells.csv', 'potential-rock-cells.csv', 'resource-audit.json')
    for name in available:
        original = storage_path(source.parent/name)
        if original.is_file():
            copyfile(original, folder/original.name)
    return dict(report, metadata=meta, rendering=rendering, cells=list(cells.values()))


def refresh_result(path):
    """Explicit render-only upgrade of a saved report; never recompute probability.

    For legacy results use matching original source bytes, including map overrides.
    Future results preserve source.map beside the report for repeatable rendering.
    """
    from runtime_bootstrap import ROOT
    from realmap_parser import parse_map
    from realmap_format import sha
    path = storage_path(path)
    result = read_json(path)
    meta = result['metadata']
    choices = [path.parent/'source.map', ROOT.parents[1]/'scripts/crate_generation_research/heck-analysis'/meta['filename']]
    source = next((p for p in choices if p.is_file() and sha(p.read_bytes()) == meta['sourceSha256']), None)
    if source is None:
        raise ValueError('旧报告缺少哈希匹配的地图原文件；请重新导入地图以升级绘图。')
    if meta.get('previewOnly'):
        if meta['version'] in ('directory', 'shikong'):
            from realmap_mod import root_for_report
            from realmap import analyze_directory
            return analyze_directory(source.read_bytes(), path.parent, meta['filename'], lambda *a:None,
                           minerals_enabled=meta.get('mineralsEnabled', True), resource_root=root_for_report(meta), simulation=meta.get('simulationPlan'),
                           use_map_lighting=meta.get('useMapLighting', True))['rendering']
        from realmap import partial_preview
        return partial_preview(source.read_bytes(), path.parent, meta['version'], meta['filename'], lambda *a:None,
            minerals_enabled=meta.get('mineralsEnabled', True), reason=meta.get('analysisError'), simulation=meta.get('simulationPlan'),
            use_map_lighting=meta.get('useMapLighting', True))['rendering']
    if meta.get('approximate'):
        from map_results import resource_context
        res, _ = resource_context(result, path)
        _, res, theater, tmps, _ = parse_map(source.read_bytes(), path.parent,
            res.version, resource_context=res if meta['version'] in ('directory', 'shikong') else None,
            visual_only=True, minerals_enabled=meta.get('mineralsEnabled', True), simulation=meta.get('simulationPlan'))
    else:
        _, res, theater, tmps, _ = parse_map(source.read_bytes(), path.parent, meta['version'], lambda *a: None,
            minerals_enabled=meta.get('mineralsEnabled', True), simulation=meta.get('simulationPlan'))
    cells = {(c['x'], c['y']): c for c in result['cells']}
    if theater.get('sceneLighting'):
        meta['sceneLighting'] = theater['sceneLighting']
    else:
        meta.pop('sceneLighting', None)
    refresh_overlay_art(cells, theater)
    result['rendering'] = render(cells, res, theater, tmps, path.parent, meta, lambda *a: None)
    refresh_sprite_issues(meta, result['rendering'])
    write_report(path, result, compressed=path.suffix == '.gz')
    return result['rendering']
