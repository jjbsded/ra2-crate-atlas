"""Map analysis orchestration and CLI; legacy imports remain compatible.

Format, resource and static-cell implementations live in dedicated modules.
Only this layer starts native probability search and assembles saved reports.
"""
import csv
import json
from pathlib import Path
from functools import lru_cache
import os
import shutil
import struct
import subprocess
import time
from runtime_bootstrap import ROOT
from realmap_exact import calculate, calculate_search_file, read_search
from realmap_bridges import elevated
from map_storage import write_report

# Compatibility exports for existing scripts. New internal consumers import
# the owning module directly instead of depending on this orchestration layer.
from realmap_format import sha, ini, yes, ini_integer, number, decode_lcw, decode_pack, lzokay
from realmap_resources import Resources, THEATERS, readmix, resources, _resources
from realmap_parser import (LANDS, TRANSLATION, CLIFF, clipped_rect, usable,
                            project_match, land_after, map_rules, parse_map)
from realmap_sprites import tile_parts, shp_frame

WORK = ROOT.parent.parent
TOOLS = ROOT/'output/realmap-tools'
GCC = os.environ.get('CRATE_CC') or shutil.which('gcc')


def run(args, timeout=120):
    result = subprocess.run([str(a) for a in args], capture_output=True, timeout=timeout,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if result.returncode:
        raise ValueError((result.stderr or result.stdout).decode('utf-8', 'replace')[-1800:])


def ensure_tools():
    TOOLS.mkdir(parents=True, exist_ok=True)
    for source, target, command in [
        ('realmap-search.c', 'map-search.exe', lambda s, t: [GCC, '-O3', '-std=c11', s, '-o', t]),
    ]:
        src, dst = ROOT / source, TOOLS / target
        stamp = dst.with_suffix('.sha256')
        digest = sha(src.read_bytes())
        if not dst.exists() or not stamp.exists() or stamp.read_text() != digest:
            if not GCC:
                raise ValueError('地图搜索程序缺失或源码版本不符。请使用完整便携包，或设置 CRATE_CC 指向 GCC。')
            run(command(src, dst))
            stamp.write_text(digest)


def render_ground(cells, res, theater, tmps, folder, meta, progress):
    from realmap_render import render
    return render(cells, res, theater, tmps, folder, meta, progress)


def clearance_risks(cells, folder, meta, rules, progress=lambda *args: None, *, current_grid=None):
    """Search a separate, fully cleared layout; never change current probabilities.

    Clear supported buildings, ground units/infantry, Terrain and Tiberium.
    Keep other overlays, TMP, heights, slopes and rules. This is a conditional
    layout, not a simulation of destruction, debris or arbitrary game history.
    """
    grid = bytearray(262144)
    candidates, risks = {}, {}
    crate_rules = rules.get('CRATERULES', {})
    crate_names = [crate_rules.get('CRATEIMG', 'CRATE'), crate_rules.get('WATERCRATEIMG', 'WCRATE')]
    approximate = bool(meta.get('approximate'))
    unknown = 0

    @lru_cache(maxsize=2048)
    def cleared_surface(raw_land, slope, higher, high_bridge, overlay_name, usable):
        cfg = rules.get(overlay_name, {}) if overlay_name else None
        land = land_after(raw_land, slope, cfg, higher, meta['cliffBackImpassability'])
        cost = rules[LANDS[land].upper()]
        track, floating, foot = (number(cost.get(k, '0')) != 0 for k in ('TRACK', 'FLOAT', 'FOOT'))
        if high_bridge:
            track = floating = foot = True
        candidate = usable and not (cfg and yes(cfg.get('WALL', 'no')))
        crate_cfg = rules.get(crate_names[int(land == 2)].upper())
        if not crate_cfg or not yes(crate_cfg.get('CRATE', 'no')) or yes(crate_cfg.get('WALL', 'no')):
            raise ValueError('Unsupported cleared-cell crate rule')
        post = land_after(raw_land, slope, crate_cfg, higher, meta['cliffBackImpassability'])
        post_cost = rules[LANDS[post].upper()]
        transition = bool(not high_bridge and candidate and overlay_name is None and slope <= 4 and land != 3 and post == 3
                          and (track or foot) and number(post_cost.get('TRACK', '0')) == 0
                          and number(post_cost.get('FOOT', '0')) == 0)
        movement = (int(track) | (int(floating) << 1)) if candidate else 0
        return land, post, transition, movement | (8 if land == 2 else 0)

    for p, c in cells.items():
        if approximate and (not c.get('riskKnown') or c.get('assumedRetry')):
            # Preserve the current search assumptions for an unreadable cell;
            # never clear an unknown footprint and label its result certain.
            grid[p[1]*512+p[0]] = ((int(c['track']) | (int(c['float']) << 1)) if c['candidate'] else 0) | (4 if c['primary'] else 0) | (8 if c['land'] == 2 else 0)
            unknown += 1
            continue
        try:
            removed = c['removable']
            mineral = any(o['category'] == 'mineral' for o in removed)
            overlay_name = None if mineral else c['overlayName']
            land, post, transition, mask = cleared_surface(
                c['rawLand'], c['slope'], bool(c['higher']), elevated(c), overlay_name, c['usable'])
            key = p[1]*512+p[0]
            grid[key] = mask | (4 if c['primary'] else 0)
        except (ValueError, TypeError, KeyError, IndexError):
            if not approximate: raise
            grid[p[1]*512+p[0]] = ((int(c['track']) | (int(c['float']) << 1)) if c['candidate'] else 0) | (4 if c['primary'] else 0) | (8 if c['land'] == 2 else 0)
            unknown += 1
            continue
        if removed or transition:
            risks[p] = dict(land=land, postLand=post, rockTransition=transition, supported=False)
        if transition:
            candidates[key] = c
    if candidates:
        progress('检查完全移除建筑、矿物、树木和单位后的潜在禁行格', 84)
        maximum = sum(meta['size'][2:])-1
        (folder/'clearance-grid.bin').write_bytes(grid)
        from incremental_probability import cached
        def full_search():
            if grid == current_grid:
                shutil.copyfile(folder/'search.bin', folder/'clearance-search.bin')
            else:
                run([TOOLS/'map-search.exe', folder/'clearance-grid.bin', folder/'clearance-search.bin', maximum, min(maximum+1, 32)], 180)
            return read_search(folder/'clearance-search.bin', maximum**2)
        incremental = cached(grid, {}, maximum, folder, meta, full_search, progress, kind='clearance')
        if incremental is None:
            full_search()
        else:
            meta.setdefault('incrementalProbability', {})['clearance'] = incremental[1]
        for origin, selected in enumerate(read_search(folder/'clearance-search.bin', maximum**2)):
            for index, key in enumerate(selected):
                c = candidates.get(key)
                risk = risks.get((c['x'],c['y'])) if c is not None else None
                if risk is not None and not risk['supported']:
                    risk.update(supported=True, witness=dict(origin=[origin % maximum+1, origin//maximum+1],
                        candidateIndex=index, candidateCount=len(selected)))
    for p, c in cells.items():
        risk = risks.get(p)
        marked = bool(risk and risk['supported'] and not c['marked'])
        if c.get('clearance') != risk or c.get('potentialMarked') != marked:
            c = cells[p] = dict(c)
            c['potentialMarked'] = marked
            if risk is None: c.pop('clearance', None)
            else: c['clearance'] = risk
    markers = [[c['x'], c['y']] for c in cells.values() if c['potentialMarked']]
    result = dict(model='all-supported-objects-cleared', probabilityComputed=False,
        description='假设地图预置建筑、矿物、树木／地形物及地面单位／步兵全部完全移除，且不留下废墟或新覆盖物；保持地形、高度、其他 Overlay 和规则不变。斜纹格在此布局有随机落箱路径，随后变为禁行；不表示当前出箱概率，也不推演实际拆除过程。',
        removedCellCount=sum(bool(c['removable']) for c in cells.values()))
    if approximate: result.update(model='readable-objects-cleared', approximate=True, unknownCellCount=unknown)
    return markers, result


def finish_preview(cells, res, theater, tmps, meta, folder, filename, progress, start, reason=None):
    """Publish useful geometry without giving unknown gameplay states a number."""
    meta.update(filename=Path(filename.replace('\\', '/')).name[:160], previewOnly=True,
                partialAnalysis=bool(reason or meta.get('loadIssues')), resourceFiles=[str(p) for p in res.mix_paths])
    if reason:
        meta['analysisError'] = reason
        meta['warnings'].insert(0, '部分加载：'+reason+'。已保留可读取的地形和对象；缺失规则可能影响全图的附近搜索及放置判定，未计算概率或禁行风险。')
    for c in cells.values():
        c.update(probability=None, multiplier=None, oneAttemptProbability=None, terms=[], marked=False, potentialMarked=False)
    from incremental_probability import publish_terrain_preview
    publish_terrain_preview(cells, res, theater, tmps, meta)
    rendering = render_ground(cells, res, theater, tmps, folder, meta, progress)
    # Preview-only reports have no simulation source. Include just the object
    # records and fields needed by the viewer's health and price overlays.
    objects = [dict(category=o['category'], type=o['type'], x=o['x'], y=o['y'],
                    fields=[None, None, o['health'], None, None, o['subcell']], rank=o['rank'], onBridge=o['aboveGround'])
               for o in theater.get('mapObjects', [])]
    rules, art = theater['effectiveRules'], {}
    price_rules = {name: {k: v for k, v in rules.get(name, {}).items() if k in fields}
                   for name, fields in (('GENERAL', ('REFUNDPERCENT', 'CONDITIONYELLOW', 'CONDITIONRED')),
                                        ('AUDIOVISUAL', ('CONDITIONYELLOW', 'CONDITIONRED', 'DRAWINSIGNIA.ADJUSTPOS.INFANTRY',
                                                         'DRAWINSIGNIA.ADJUSTPOS.UNITS', 'DRAWINSIGNIA.USEPIXELSELECTIONBRACKETDELTA')))}
    for kind in {o['type'] for o in objects} & rules.keys():
        cfg = rules[kind]
        price_rules[kind] = {k: v for k, v in cfg.items() if k in
                             ('COST', 'SOYLENT', 'UNSELLABLE', 'FIRESTORMWALL', 'IMAGE', 'INVISIBLEINGAME', 'WALL', 'HEIGHT', 'PIXELSELECTIONBRACKETDELTA',
                              'LIGHTINTENSITY', 'LIGHTREDTINT', 'LIGHTGREENTINT', 'LIGHTBLUETINT')}
        image = cfg.get('IMAGE', kind).upper()
        art[image] = {k: v for k, v in res.art.get(image, {}).items()
                      if k in ('HEIGHT', 'PIXELSELECTIONBRACKETDELTA', 'INVISIBLEINGAME', 'BUILDUP') or k.startswith('FOUNDATION')}
    from realmap_objects import unit_insignia
    rendering['objectAnnotations'] = dict(objects=objects, rules=price_rules, art=art,
        insignia=unit_insignia(res, rules, ((o['type'], o['rank']) for o in objects if o['rank'])))
    for missing in rendering.get('missingSprites', []):
        meta['loadIssues'].append(dict(message='地形物／覆盖物贴图未能绘制：'+missing, category='artwork', count=1, cells=[]))
    meta['partialAnalysis'] = bool(reason or meta['loadIssues'])
    meta['elapsedSeconds'] = round(time.perf_counter()-start, 3)
    report = dict(schemaVersion=3, model='partial-map-preview' if reason else 'mod-visual-preview',
        metadata=meta, rendering=rendering, probability=None, markers=[], zeroProbabilityRockCandidates=[],
        potentialMarkers=[], clearance=None, cells=list(cells.values()))
    write_report(folder/'result.json', report, compressed=False)
    return report


def partial_preview(data, folder, version, filename, progress, mix_paths=None, minerals_enabled=True, reason=None, simulation=None, *, use_map_lighting=True):
    start = time.perf_counter()
    folder.mkdir(parents=True, exist_ok=True)
    progress('部分内容尚不支持，继续读取可用地形与对象', 10)
    cells, res, theater, tmps, meta = parse_map(data, folder, version, progress, mix_paths,
        visual_only=True, minerals_enabled=minerals_enabled, simulation=simulation)
    from realmap_palette_lighting import configure as configure_lighting
    configure_lighting(theater, meta, use_map_lighting)
    (folder/'source.map').write_bytes(data)
    from realmap_approx import prepare
    prepare(cells, res, theater, meta, reason)
    return finish_analysis(cells, res, theater, tmps, meta, folder, filename, progress, start)


def analyze_directory(data, folder, filename, progress, minerals_enabled=True, resource_root=None, simulation=None, analysis_context=None, *, use_map_lighting=True):
    from realmap_mod import ModResources, selected_root
    from realmap_approx import prepare
    root = resource_root or selected_root()
    if not root:
        raise ValueError('请在“游戏目录（可选）”中设置地图对应的游戏目录')
    start = time.perf_counter()
    folder.mkdir(parents=True, exist_ok=True)
    source = folder/'source.map'; source.write_bytes(data)
    progress('从所选游戏目录发现规则、art 和资源包', 5)
    res = analysis_context or ModResources(root, source)
    cells, res, theater, tmps, meta = parse_map(data, folder, res.version, progress,
        resource_context=res, visual_only=True, minerals_enabled=minerals_enabled, simulation=simulation)
    from realmap_palette_lighting import configure as configure_lighting
    configure_lighting(theater, meta, use_map_lighting)
    found = res.discovery
    meta.update(filename=Path(filename.replace('\\','/')).name[:160], resourceProfile='directory',
                previewOnly=True, version='directory', engineVersion=res.version, resourceFiles=list(res.mix_paths),
                resourceRoot=found['config']['root'], resourceSelection=found['selection'], resourceFingerprint=found['fingerprint'],
                resourceSources=found['sources'], artSha256=res.art_hash)
    if found.get('baseRoot'):
        meta['resourceBaseRoot'] = found['baseRoot']
    if found.get('resourceProfile'):
        meta['rendererProfile'] = {k:found['resourceProfile'][k] for k in ('path','sha256','engine','rules','art')}
    for message in found['mapWarnings']:
        meta['loadIssues'].append(dict(message=message, count=1, cells=[]))
    rule_issues = {'include-limit': '外部 INI 超出读取上限', 'include-cycle': '外部 INI 存在循环引用',
                   'ambiguous-include-list': '外部 INI 引用有歧义', 'unsupported-inheritance-or-list-syntax': '部分规则语法未识别'}
    for entry in res.context.issues:
        code = entry['code']
        if code == 'unresolved-include-or-root':
            message = '未读取外部 INI：'+entry.get('name', '未知')
        elif code in rule_issues:
            message = rule_issues[code]
        else:
            continue
        meta['warnings'].append(message)
        meta['loadIssues'].append(dict(message=message, count=1, cells=[]))
    prepare(cells, res, theater, meta)
    report = finish_analysis(cells, res, theater, tmps, meta, folder, filename, progress, start)
    write_report(folder/'resource-audit.json', dict(discovery=res.context.identity, profile=found.get('resourceProfile'),
        sources=res.context.sources, issues=res.context.issues, archiveIssues=found['issues']), compressed=False)
    return report


def analyze(data, folder, version='yr', filename='map.yrm', progress=lambda *args: None, mix_paths=None, minerals_enabled=True, resource_root=None, *, use_precomputed=True, simulation=None, analysis_context=None, use_map_lighting=True):
    if version in ('directory', 'shikong'):
        return analyze_directory(data, folder, filename, progress, minerals_enabled=minerals_enabled, resource_root=resource_root, simulation=simulation, analysis_context=analysis_context, use_map_lighting=use_map_lighting)
    start = time.perf_counter()
    folder.mkdir(parents=True, exist_ok=True)
    try:
        cells, res, theater, tmps, meta = parse_map(data, folder, version, progress, mix_paths, resource_context=analysis_context, minerals_enabled=minerals_enabled, simulation=simulation)
    except (ValueError, OSError, struct.error) as error:
        # The preview repeats validation of the map core and compressed terrain.
        # Corrupt/non-map input still fails; unsupported model data can load.
        return partial_preview(data, folder, version, filename, progress, mix_paths,
                               minerals_enabled=minerals_enabled, reason=str(error), simulation=simulation, use_map_lighting=use_map_lighting)
    from realmap_palette_lighting import configure as configure_lighting
    configure_lighting(theater, meta, use_map_lighting)
    meta['resourceFiles'] = [Path(p).name for p in res.mix_paths]
    (folder/'source.map').write_bytes(data)
    return finish_analysis(cells, res, theater, tmps, meta, folder, filename, progress, start, use_precomputed=use_precomputed and simulation is None)


def compute_analysis(cells, folder, meta, theater, progress, *, own_cells=False):
    """Compute gameplay results independently of rendering and cache loading."""
    ensure_tools()
    approximate = bool(meta.get('approximate'))
    grid = bytearray(262144)
    statuses = {}
    for p, c in cells.items():
        key = p[1]*512+p[0]
        grid[key] = ((int(c['track']) | (int(c['float']) << 1)) if c['candidate'] else 0) | (4 if c['primary'] else 0) | (8 if c['land'] == 2 else 0)
        statuses[key] = c['status']
    (folder / 'search-grid.bin').write_bytes(grid)
    maximum = sum(meta['size'][2:])-1
    from incremental_probability import cached
    def run_search():
        progress(f'穷举 {maximum**2:,} 个初始坐标的原生顺序搜索', 48)
        run([TOOLS / 'map-search.exe', folder / 'search-grid.bin', folder / 'search.bin', maximum, min(maximum+1, 32)], 180)
    def full_search():
        run_search()
        return read_search(folder/'search.bin', maximum**2)
    incremental = cached(grid, statuses, maximum, folder, meta, full_search, progress)
    if incremental is None:
        run_search()
        probability = calculate_search_file(folder/'search.bin', statuses, maximum**2, progress)
    else:
        probability, statistics = incremental
        meta.setdefault('incrementalProbability', {})['current'] = statistics
    result_cells = probability.pop('cells')
    markers = []
    shadowed = []
    prepared = theater.get('_layoutPrepared')
    inputs = dict(cells) if prepared is not None else None
    previous_inputs, previous_cells = prepared.get('computed', ({}, {})) if prepared else ({}, {})
    zero = dict(probability=0, multiplier=0, oneAttemptProbability=0, terms=[])
    reused = 0
    for p, raw in cells.items():
        value = result_cells.get(p[1]*512+p[0], zero)
        old = previous_cells.get(p)
        if previous_inputs.get(p) is raw and old is not None and all(old.get(k) == v for k,v in value.items()) and all(old.get(k) == raw.get(k) for k in ('riskKnown', 'postLand', 'rockTransition')):
            c = cells[p] = old; reused += 1
        else:
            c = raw if own_cells and prepared is None else dict(raw)
            c.update(value)
            cells[p] = c
            c['marked'] = bool(c['rockTransition'] and c['terms'])
            if approximate: c['potentialMarked'] = False
        if c['marked']:
            markers.append([p[0], p[1]])
        elif c['rockTransition'] and c['candidate'] and (c['track'] or c['float']):
            shadowed.append([p[0], p[1]])
    potential, clearance = clearance_risks(cells, folder, meta, theater['effectiveRules'], progress, current_grid=grid)
    if prepared is not None:
        prepared['computed'] = inputs, dict(cells)
    meta.setdefault('layoutUpdate', {}).update(reusedResultCells=reused)
    return dict(probability=probability, markers=markers, zeroProbabilityRockCandidates=shadowed,
                potentialMarkers=potential, clearance=clearance)


def finish_analysis(cells, res, theater, tmps, meta, folder, filename, progress, start, *, use_precomputed=True):
    from crate_generation import annotate
    source = theater.get('_layoutPrepared', {}).get('m')
    if source is not None:
        annotate(meta, source, theater['effectiveRules'])
        from shipyard_rules import inspect as inspect_shipyards
        meta['shipyards']=inspect_shipyards(source,theater['effectiveRules'])
    version = meta['version']
    approximate = bool(meta.get('approximate'))
    meta.setdefault('resourceFiles', [str(p) for p in res.mix_paths])
    meta['filename'] = Path(filename.replace('\\', '/')).name[:160]
    from incremental_probability import publish_terrain_preview
    publish_terrain_preview(cells, res, theater, tmps, meta)
    from official_precomputed import restore, model_fingerprint
    if version in ('ra2', 'yr') and not approximate:
        meta['calculationModelSha256'] = model_fingerprint()
    computed = restore(cells, res, meta, folder, progress) if use_precomputed and not approximate else None
    if computed is None:
        computed = compute_analysis(cells, folder, meta, theater, progress)
        meta.setdefault('calculationSource', dict(kind='live', reason='forced' if not use_precomputed else 'not-covered'))
    markers, potential, clearance = computed['markers'], computed['potentialMarkers'], computed['clearance']
    from region_navigation import build as build_navigation
    computed = dict(computed, regionNavigation=build_navigation(dict(cells=list(cells.values()), metadata=meta), theater['effectiveRules']))
    from incremental_probability import publish_probability
    publish_probability(cells, computed, meta)
    from incremental_probability import defer_render_requested
    theater.pop('_layoutPrepared', None); theater.pop('_layoutDirty', None)
    # A renderer owns its cell dictionaries. Cached layouts and published
    # probability snapshots must not acquire geometry/bridge rendering fields.
    cells = {p:dict(c) for p,c in cells.items()}
    for c in cells.values():
        if c.get('bridge'): c['bridge'] = dict(c['bridge'])
    deferred=defer_render_requested()
    finish = lambda: complete_analysis(cells, res, theater, tmps, meta, folder, progress, start, computed, write_result=not deferred)
    return PendingAnalysis(finish) if deferred else finish()


class PendingAnalysis:
    def __init__(self, finish):
        self.finish = finish


def write_cell_exports(cells, folder, meta, computed):
    approximate = bool(meta.get('approximate'))
    markers, potential, clearance = computed['markers'], computed['potentialMarkers'], computed['clearance']
    with (folder/'cells.csv').open('w', encoding='utf-8-sig', newline='') as output:
        names = ['x', 'y', 'level', 'slope', 'rawLand', 'land', 'postLand', 'overlayName', 'terrain', 'occupied',
                 'occupiedGround', 'occupiedDeck', 'status', 'ghostReason',
                 'usable', 'primary', 'probability', 'multiplier', 'rockTransition', 'marked', 'potentialMarked', 'removable', 'clearance',
                 'approximate', 'assumedRetry', 'retryAssumptions', 'riskKnown']
        writer = csv.DictWriter(output, fieldnames=names, extrasaction='ignore'); writer.writeheader()
        writer.writerows({**c, 'approximate': approximate, 'retryAssumptions': json.dumps(c.get('retryAssumptions', []), ensure_ascii=False), 'removable': json.dumps(c['removable'], ensure_ascii=False),
                          'clearance': json.dumps(c.get('clearance'), ensure_ascii=False)} for c in cells.values())
    with (folder/'rock-cells.csv').open('w', encoding='utf-8-sig', newline='') as output:
        writer = csv.writer(output); writer.writerow(['X', 'Y', 'Level', 'Before', 'After', 'Probability', 'Multiplier', 'HigherNeighbors'])
        for p in markers:
            c = cells[tuple(p)]
            writer.writerow([*p, c['level'], LANDS[c['land']], LANDS[c['postLand']], c['probability'], c['multiplier'], json.dumps(c['higher'])])
    with (folder/'potential-rock-cells.csv').open('w', encoding='utf-8-sig', newline='') as output:
        writer = csv.writer(output)
        writer.writerow(['X', 'Y', 'Level', 'AfterClearance', 'AfterCrate', 'CurrentProbability', 'RemovedObjects', 'Witness', 'HigherNeighbors', 'Scenario'])
        for p in potential:
            c = cells[tuple(p)]; risk = c['clearance']
            writer.writerow([*p, c['level'], LANDS[risk['land']], LANDS[risk['postLand']], c['probability'],
                             json.dumps(c['removable'], ensure_ascii=False), json.dumps(risk['witness']), json.dumps(c['higher']), clearance['description']])


def complete_analysis(cells, res, theater, tmps, meta, folder, progress, start, computed, *, write_result=True):
    version = meta['version']; approximate = bool(meta.get('approximate'))
    markers, potential, clearance = computed['markers'], computed['potentialMarkers'], computed['clearance']
    rendering = render_ground(cells, res, theater, tmps, folder, meta, progress)
    if approximate:
        for missing in rendering.get('missingSprites', []):
            meta['loadIssues'].append(dict(message='地形物／覆盖物贴图未能绘制：'+missing, category='artwork', count=1, cells=[]))
    meta['elapsedSeconds'] = round(time.perf_counter()-start, 3)
    report = dict(schemaVersion=3 if approximate else 2, model='approximate-unknown-failure' if approximate else ('original-YR-1.001' if version == 'yr' else 'original-RA2-1.006')+'-static-next-crate', metadata=meta, rendering=rendering,
                  **computed, cells=list(cells.values()))
    if 'regionNavigation' not in report:
        from region_navigation import build as build_navigation
        report['regionNavigation'] = build_navigation(report, theater['effectiveRules'])
    write_cell_exports(cells, folder, meta, computed)
    from map_results import remember_analysis_context
    meta['resourceContextSeeded'] = bool(remember_analysis_context(meta, folder/'result.json', res))
    # Standalone consumers read the same completed report that this function
    # returns. MapJobs attaches request metadata before its own publication.
    if write_result:
        write_report(folder/'result.json', report, compressed=False)
    return report


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('map', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--version', choices=['yr', 'ra2', 'directory'], default='yr')
    parser.add_argument('--ra2-mix', type=Path)
    parser.add_argument('--yr-mix', type=Path)
    args = parser.parse_args()
    mix_paths = None
    if args.ra2_mix or args.yr_mix:
        if not args.ra2_mix or args.version == 'yr' and not args.yr_mix:
            parser.error('RA2 需要 --ra2-mix；YR 同时需要 --ra2-mix 与 --yr-mix')
        mix_paths = (str(args.ra2_mix.resolve()),) + ((str(args.yr_mix.resolve()),) if args.version == 'yr' else ())
    report = analyze(args.map.read_bytes(), args.output, args.version, args.map.name, lambda text, pct: print(pct, text, flush=True), mix_paths)
    print(json.dumps(dict(metadata=report['metadata'], markers=report['markers'], probability={k:v for k,v in report['probability'].items() if k != 'exact'} if report['probability'] else None), ensure_ascii=False, indent=2))
