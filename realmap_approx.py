"""Explicit user-selected heuristic: unknown landing cells fail and redraw.

Search ordering and finite retries use the existing integer solver. Precision
of that arithmetic does not establish accuracy of the assumed game state.
"""
from functools import cache

from realmap_parser import CLIFF, LANDS, land_after, project_match
from realmap_bridges import elevated
from realmap_format import number, yes
from realmap_resources import resources


POLICY = 'unknown-landing-failure-v2'


def prepare(cells, res, theater, meta, reason=None):
    rules = theater['effectiveRules']
    base_version = 'ra2' if meta.get('engineVersion', meta['version']) == 'ra2' else 'yr'
    prepared = theater.get('_layoutPrepared')
    dirty = theater.get('_layoutDirty', cells.keys())
    interactive = prepared is not None and prepared.get('liveEditor')
    stock = prepared.get('approxStock') if interactive else None
    if stock is None:
        stock = resources(base_version).rules
        if interactive:
            prepared['approxStock'] = stock
    fallbacks = set(prepared.get('approxFallbacks', ())) if prepared else set()
    def numeric(section, key, default):
        try:
            return number(rules.get(section, {}).get(key, str(default)))
        except (ValueError, TypeError):
            fallbacks.add(f'[{section}] {key} 无法解释，使用 {default}')
            return default
    cliff = numeric('GENERAL', 'CLIFFBACKIMPASSABILITY', 2)
    if cliff not in (0, 1, 2):
        fallbacks.add('未知 CliffBackImpassability，使用原版模式 2')
        cliff = 2
    meta['cliffBackImpassability'] = int(cliff)
    unknown_points = prepared.setdefault('approxUnknown', set()) if interactive else None
    risk_unknown = prepared.setdefault('riskUnknown', set()) if interactive else None
    # Scope these lookups to this effective ruleset, including map overrides.
    @cache
    def movement(land):
        return tuple(numeric(land, key, number(stock[land].get(key, '0'))) != 0
                     for key in ('TRACK', 'FOOT', 'FLOAT'))

    @cache
    def known_movement(land):
        try:
            for key in ('TRACK', 'FOOT', 'FLOAT'):
                number(rules.get(land, {}).get(key, '0'))
            return True
        except (ValueError, TypeError):
            return False

    @cache
    def post_blocked(land):
        try:
            costs = rules.get(land, {})
            return number(costs.get('TRACK', '0')) == 0 and number(costs.get('FOOT', '0')) == 0
        except (ValueError, TypeError):
            return None

    @cache
    def crate_definition(water):
        name = rules.get('CRATERULES', {}).get('WATERCRATEIMG' if water else 'CRATEIMG', 'WCRATE' if water else 'CRATE')
        cfg = rules.get(name.upper())
        if cfg and yes(cfg.get('CRATE', 'no')) and not yes(cfg.get('WALL', 'no')):
            return cfg
        return None

    for p in dirty:
        c = cells[p]
        causes = []
        if c.get('unknownObjects'):
            causes.append('不明物体：'+', '.join(sorted(set(c['unknownObjects']))))
        if c.get('terrainError') or c['rawLand'] is None:
            causes.append('未知地形：按普通平地参与搜索')
        cfg = rules.get(c['overlayName'], {}) if c['overlayName'] else None
        if c['overlay'] != 255 and not cfg:
            causes.append('未知覆盖物')
        raw = c['rawLand'] if c['rawLand'] is not None else 0
        c['higher'] = [[q[0], q[1], cells[q]['level']] for dx, dy in CLIFF
                       if (q := (p[0]+dx, p[1]+dy)) in cells and cells[q]['level'] >= c['level']+4]
        try:
            c['land'] = land_after(raw, c['slope'], cfg, c['higher'], int(cliff))
        except (ValueError, IndexError):
            c['land'] = raw
            causes.append('未知覆盖物地面规则：按原始地面参与搜索')
        if c['land'] == 10 or c['overlayName'] and 'TUNNEL' in c['overlayName']:
            causes.append('隧道规则未验证：按普通地面参与搜索')
            c['land'] = 0
        if cfg and yes(cfg.get('TIBERIUM', 'no')) and c['slope'] > 4:
            causes.append('复杂坡面预置矿石的加载规则未验证')
        if c['bridge'] and c['slope'] > 4:
            causes.append('复杂坡面桥梁的加载规则未验证')
        land = LANDS[c['land']].upper()
        c['track'], c['foot'], c['float'] = movement(land)
        if elevated(c):
            c['track'] = c['foot'] = c['float'] = True
        c['wall'] = bool(cfg and yes(cfg.get('WALL', 'no')))
        # Keep known blockers, including another object on this same cell.
        # Unknown objects do not become blockers that redirect to a neighbor:
        # they remain candidates and fail only when selected for placement.
        c['occupiedGround'] = c.get('knownOccupiedGround', c['occupiedGround'])
        c['occupiedDeck'] = c.get('knownOccupiedDeck', c['occupiedDeck'])
        c['occupied'] = c['occupiedDeck'] if elevated(c) else c['occupiedGround']
        c['primary'] = project_match(cells, c)
        c['candidate'] = c['usable'] and not c['occupied'] and not c['wall']
        c['assumedRetry'] = bool(causes)
        c['retryAssumptions'] = causes
        c['ghostReason'] = 'terrain' if c['terrain'] else 'slope' if c['slope'] > 4 else None
        c['status'] = 'retry' if causes or c['overlay'] != 255 else 'ghost' if c['ghostReason'] else 'crate'
        c.update(postLand=None, rockTransition=False, riskKnown=False)
        # Artwork and unrelated rule errors do not erase readable terrain
        # predictions. Unknown terrain/overlays remain explicitly unknown.
        if c['rawLand'] is not None and not c.get('terrainError') and not c.get('overlayUnknown') and (c['overlay'] == 255 or cfg):
            crate_cfg = crate_definition(c['land'] == 2)
            if crate_cfg and known_movement(land):
                try:
                    post = land_after(c['rawLand'], c['slope'], crate_cfg, c['higher'], int(cliff))
                    cost = LANDS[post].upper()
                    # A malformed cost can still use a probability fallback,
                    # but must not be advertised as a known terrain prediction.
                    blocked = post_blocked(cost)
                    if blocked is not None:
                        c.update(postLand=post, riskKnown=True,
                            rockTransition=bool(not elevated(c) and c['land'] != 3 and post == 3 and c['status'] == 'crate' and (c['track'] or c['foot']) and blocked))
                except (ValueError, IndexError, TypeError):
                    pass
        if risk_unknown is not None:
            if c['riskKnown']: risk_unknown.discard(p)
            else: risk_unknown.add(p)
        if unknown_points is not None:
            if causes:
                unknown_points.add(p)
            else:
                unknown_points.discard(p)
    unknown_cells = ([list(p) for p in sorted(unknown_points, key=lambda p:(p[1],p[0]))]
                     if unknown_points is not None else [[c['x'],c['y']] for c in cells.values() if c.get('assumedRetry')])
    if prepared is not None:
        prepared['previous'] = (meta.get('simulationPlan'), dict(cells))
        prepared['approxFallbacks'] = fallbacks
    rule_fallbacks = sorted(fallbacks)
    meta.update(previewOnly=False, partialAnalysis=True, approximate=True, probabilityQuality='approximate', riskPredictionVersion=1,
                riskUnknownCellCount=len(risk_unknown) if risk_unknown is not None else sum(not c.get('riskKnown') for c in cells.values()),
                approximation=dict(policy=POLICY, baseVersion=base_version, retryCells=unknown_cells,
                    retryCellCount=len(unknown_cells), ruleFallbacks=rule_fallbacks))
    if reason:
        meta['analysisError'] = reason
