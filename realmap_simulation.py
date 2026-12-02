"""Apply a bounded in-memory simulation delta before rebuilding map attributes.

Original source.map remains byte-identical. Simulation objects and rubble are
never serialized into a game map; the exported artifact is only the delta.
"""
from copy import deepcopy
import hashlib
import json
import re

SECTIONS = ('STRUCTURES', 'UNITS', 'INFANTRY', 'AIRCRAFT')
HOUSE = 'CRATE_ATLAS_SIMULATION'
PRESET_UNITS = frozenset(('MTNK', 'HYD', 'YHVR'))


def preset_unit(item):
    return (item.get('category') == 'UNITS' and item.get('type') in PRESET_UNITS
            and not item.get('named') and not item.get('template'))


def preset_ids(plan):
    return {item['id'] for item in (plan or {}).get('placements', ()) if preset_unit(item)}


CELL_FIELDS = ('x', 'y', 'level', 'slope', 'tileIndex', 'subTile', 'file', 'rawLand',
               'overlay', 'overlayName', 'overlayData', 'usable', 'bridge', 'bridgeProjection', 'terrainError', 'overlayError', 'overlayUnknown')
WALL_NEIGHBORS = ((0, -1, 1), (1, 0, 2), (0, 1, 4), (-1, 0, 8))


def structure_wall_overlay(kind, cfg, art, overlay_names):
    from realmap_format import yes
    if yes(cfg.get('WALL', 'no')):
        name = art.get(cfg.get('IMAGE', kind).upper(), {}).get('TOOVERLAY', '').strip().upper()
        if name in overlay_names:
            return name
    return None


def structure_overlay_art(cells, objects, rules, art):
    """Project Wall=yes buildings into the artwork's overlay pass."""
    from realmap_format import yes
    names = {v.upper() for v in rules.get('OVERLAYTYPES', {}).values()}
    wall_names = {name for name in names if yes(rules.get(name, {}).get('WALL', 'no'))}
    placed, converted = {}, set()
    for obj in objects:
        if obj['category'] != 'STRUCTURES':
            continue
        cfg = rules.get(obj['type'], {})
        name = structure_wall_overlay(obj['type'], cfg, art, names)
        point = obj['x'], obj['y']
        if not name or point not in cells:
            continue
        converted.add(obj['id'])
        # A packed overlay already occupies this cell.
        if cells[point]['overlay'] == 255:
            placed.setdefault(point, name)

    affected = set(placed)
    for (x, y), name in placed.items():
        if name in wall_names:
            affected.update((x+dx, y+dy) for dx, dy, _ in WALL_NEIGHBORS
                            if cells.get((x+dx, y+dy), {}).get('overlayName') == name)
    artwork = {}
    for x, y in affected:
        c = cells[x, y]
        name = placed.get((x, y), c['overlayName'])
        frame = 0 if (x, y) in placed else c['overlayData']
        if name in wall_names:
            links = sum(bit for dx, dy, bit in WALL_NEIGHBORS
                        if placed.get((x+dx, y+dy), cells.get((x+dx, y+dy), {}).get('overlayName')) == name)
            # Keep links already stored by the game/editor, including gate ends.
            frame |= links
        artwork[x, y] = (name, frame)
    return artwork, converted


def recipe(content, rules):
    keys = {'MAP', 'BASIC', 'LIGHTING', 'TERRAIN', *SECTIONS}
    keys.update(k for k in content if k in rules)
    for section in SECTIONS:
        keys.update(v.split(',')[0].strip().upper() for v in content.get(section, {}).values())
    return {k: dict(v) for k, v in content.items() if k in keys}


def source_footprint(section, art):
    if section not in ('STRUCTURES', 'RUBBLE'):
        return [(0, 0)]
    size = re.fullmatch(r'(\d+)x(\d+)', art.get('FOUNDATION', '1x1'), re.I)
    if not size:
        size = re.fullmatch(r'(\d+)x(\d+)', art.get('FOUNDATION.X','1')+'x'+art.get('FOUNDATION.Y','1'))
    if size and all(1 <= int(n) <= 10 for n in size.groups()):
        return [(dx, dy) for dx in range(int(size[1])) for dy in range(int(size[2]))]
    return [(0, 0)]


def validate(plan, data, version):
    if not isinstance(plan, dict) or plan.get('schema') != 1:
        raise ValueError('模拟增量格式无效')
    if plan.get('map') != dict(sha256=hashlib.sha256(data).hexdigest(), version=version):
        raise ValueError('模拟方案与原地图或游戏版本不匹配')
    if not isinstance(plan.get('objects'), dict) or not isinstance(plan.get('overlays'), dict) or not isinstance(plan.get('placements'), list):
        raise ValueError('模拟增量字段无效')
    if len(plan['placements']) > 20000 or len(plan['objects']) > 100000 or len(plan['overlays']) > 262144:
        raise ValueError('模拟方案超过对象数量限制')
    return deepcopy(plan)


def apply(plan, content, cells, rules, art, *, dirty=None):
    """Only alter decoded cells and local INI dictionaries, never caller bytes."""
    from realmap_format import yes, ini_integer
    overlays = [v.upper() for k, v in sorted(rules['OVERLAYTYPES'].items(), key=lambda pair: int(pair[0]))]
    rubble, removed_walls = [], []
    moved_terrain = {}
    # A copy may outlive the original or share a transaction with its removal.
    templates = {(section, key): line for section in (*SECTIONS, 'TERRAIN') for key, line in content.get(section, {}).items()} if any(isinstance(p, dict) and 'template' in p for p in plan['placements']) else {}
    for identifier, edit in plan['objects'].items():
        moving = isinstance(edit, dict)
        mode = edit.get('effect') if moving else edit
        if not isinstance(identifier, str) or '/' not in identifier or not (moving and mode is None or mode in ('remove', 'rubble', 'delete', 'magnet')):
            raise ValueError('模拟对象变更无效')
        section, entry = identifier.split('/', 1)
        if section not in (*SECTIONS, 'TERRAIN') or entry not in content.get(section, {}):
            raise ValueError('模拟对象不存在于原地图')
        line = content[section][entry]
        fields = line.split(',')
        kind = (line if section == 'TERRAIN' else fields[1]).strip().upper()
        cfg = rules.get(kind, {})
        if moving:
            x, y = edit.get('x'), edit.get('y')
            if (section != 'TERRAIN' and len(fields) < 5 or type(x) is not int or type(y) is not int
                    or (x, y) not in cells or type(edit.get('onBridge')) is not bool
                    or edit['onBridge'] and section not in ('UNITS', 'INFANTRY')
                    or section == 'STRUCTURES' and ini_integer(fields[2]) <= 0):
                raise ValueError('移动目标无效')
            tiles = source_footprint(section, art.get(cfg.get('IMAGE', kind).upper(), {}))
            # The parser computes LocalSize usability after applying the plan.
            # Its decoded cell index already defines the physical map footprint.
            if any((x+dx,y+dy) not in cells for dx,dy in tiles):
                raise ValueError('移动目标无效')
            wall = structure_wall_overlay(kind, cfg, art, overlays) if section == 'STRUCTURES' else None
            if wall:
                removed_walls.append((int(fields[3]), int(fields[4]), wall))
            if section == 'TERRAIN':
                if mode is None:
                    key = str(y*1000+x)
                    if key in moved_terrain:
                        raise ValueError('移动目标已被地形物占用')
                    moved_terrain[key] = line
                    del content[section][entry]
                    continue
            else:
                fields[3:5] = [str(x), str(y)]
            if section == 'INFANTRY':
                slot = edit.get('subcell')
                if type(slot) is not int or slot not in range(5):
                    raise ValueError('移动目标无效')
                if len(fields) == 5:
                    fields.append(str(slot))
                else:
                    fields[5] = str(slot)
            if section in ('UNITS', 'INFANTRY'):
                index = 12 if section == 'INFANTRY' else 11
                if len(fields) > index or edit['onBridge']:
                    fields.extend([''] * max(0, index+1-len(fields)))
                    fields[index] = str(int(edit['onBridge']))
            content[section][entry] = ','.join(fields)
            if mode is None:
                continue
        if mode == 'delete' and section not in ('UNITS', 'INFANTRY', 'AIRCRAFT'):
            raise ValueError('仅单位允许直接删除')
        if mode not in ('delete', 'magnet') and (yes(cfg.get('IMMUNE', 'no')) or ini_integer(cfg.get('STRENGTH', '1')) <= 0):
            raise ValueError('不可摧毁无敌对象：'+kind)
        if mode == 'rubble':
            if section != 'STRUCTURES' or not yes(cfg.get('LEAVERUBBLE', 'no')):
                raise ValueError('该对象不会留下建筑废墟')
            fields[2] = '0'
            rubble.append((entry, ','.join(fields)))
        elif section == 'STRUCTURES':
            name = structure_wall_overlay(kind, cfg, art, overlays)
            if name and len(fields) >= 5:
                try:
                    removed_walls.append((int(fields[3]), int(fields[4]), name))
                except ValueError:
                    pass  # An unlocatable record has no wall connections.
        del content[section][entry]
    # Remove every source before filling destinations so terrain swaps are atomic.
    terrain = content.get('TERRAIN', {})
    if moved_terrain.keys() & terrain.keys():
        raise ValueError('移动目标已被地形物占用')
    terrain.update(moved_terrain)
    for point, pair in plan['overlays'].items():
        if (not isinstance(point, str) or not re.fullmatch(r'\d{1,3},\d{1,3}', point) or not isinstance(pair, list)
                or not (len(pair) == 2 or len(pair) == 3 and pair[2] is True and pair[0] != 255)
                or any(type(n) is not int or not 0 <= n <= 255 for n in pair[:2])):
            raise ValueError('模拟覆盖物变更无效')
        p = tuple(map(int, point.split(',')))
        if p not in cells or pair[0] != 255 and pair[0] >= len(overlays):
            raise ValueError('模拟覆盖物超出地图或类型范围')
        if dirty is not None and p not in dirty:
            continue
        c = cells[p]
        c.update(overlay=pair[0], overlayData=pair[1], overlayName=overlays[pair[0]] if pair[0] != 255 else None)
    for entry, line in rubble:
        fields = line.split(','); kind = fields[1].strip().upper(); cfg = rules[kind]
        base = int(fields[3]), int(fields[4])
        for dx, dy in foundation(art.get(cfg.get('IMAGE', kind).upper(), {})):
            c = cells.get((base[0]+dx, base[1]+dy))
            if c and (dirty is None or (base[0]+dx, base[1]+dy) in dirty):
                c.update(overlay=overlays.index('RUBBLE_OVERLAY'), overlayName='RUBBLE_OVERLAY', overlayData=0)
    seen = set()
    colors = rules.setdefault('COLORS', {})
    registries = {'STRUCTURES':'BUILDINGTYPES','UNITS':'VEHICLETYPES','INFANTRY':'INFANTRYTYPES','AIRCRAFT':'AIRCRAFTTYPES','TERRAIN':'TERRAINTYPES'}
    named_types = {}
    for item in plan['placements']:
        if not isinstance(item, dict):
            raise ValueError('放置对象格式无效')
        identifier, section, kind = item.get('id'), item.get('category'), item.get('type')
        native_record = section in (*SECTIONS, 'TERRAIN') and isinstance(item.get('template'), str)
        if not isinstance(identifier, str) or not re.fullmatch(r'sim-[a-z0-9-]{1,64}', identifier) or identifier in seen or section not in ('STRUCTURES', 'UNITS', 'INFANTRY', 'AIRCRAFT', 'TERRAIN', 'OVERLAY', 'RUBBLE') or not isinstance(kind, str) or (kind not in rules and not native_record and not preset_unit(item)):
            raise ValueError('放置对象类型或编号无效')
        named = item.get('named') is True
        if 'named' in item:
            registered_section = 'STRUCTURES' if section == 'RUBBLE' else section
            if not named or registered_section not in registries or 'template' in item:
                raise ValueError('无效的放置对象类型')
            if registered_section not in named_types:
                named_types[registered_section] = {v.strip().upper() for v in rules.get(registries[registered_section], {}).values()}
            if kind not in named_types[registered_section]:
                raise ValueError('无效的放置对象类型')
        if not named and 'template' not in item and (section == 'AIRCRAFT' or section == 'UNITS' and kind not in PRESET_UNITS or section == 'INFANTRY' and kind != 'E2'):
            raise ValueError('不支持的模拟单位')
        for name in ('x', 'y', 'facing', 'subcell'):
            if type(item.get(name)) is not int:
                raise ValueError('放置坐标或方向无效')
        x, y, facing, subcell = (item[k] for k in ('x', 'y', 'facing', 'subcell'))
        if (x, y) not in cells or not 0 <= facing <= 255 or not 0 <= subcell <= (3 if section == 'INFANTRY' else 2) or type(item.get('onBridge')) is not bool:
            raise ValueError('放置坐标、方向或层级无效')
        if named and section == 'STRUCTURES':
            footprint = source_footprint(section, art.get(rules[kind].get('IMAGE', kind).upper(), {}))
            if any((x+dx, y+dy) not in cells for dx, dy in footprint):
                raise ValueError('建筑基础超出地图')
        seen.add(identifier)
        if 'template' in item:
            template = item['template']
            line = templates.get(tuple(template.split('/', 1))) if isinstance(template, str) else None
            original_section = 'STRUCTURES' if section == 'RUBBLE' else section
            if section == 'TERRAIN' and line and template.startswith('TERRAIN/') and line.strip().upper() == kind and not item['onBridge']:
                content.setdefault('TERRAIN', {})[str(y*1000+x)] = kind
                continue
            if not line or not template.startswith(original_section + '/') or original_section not in SECTIONS:
                raise ValueError('复制来源无效')
            fields = line.split(',')
            if len(fields) < 5 or fields[1].strip().upper() != kind or identifier in content.get(section, {}):
                raise ValueError('复制来源无效')
            footprint = source_footprint(section, art.get(rules.get(kind, {}).get('IMAGE', kind).upper(), {}))
            if any((x+dx,y+dy) not in cells for dx,dy in footprint):
                raise ValueError('复制目标超出地图')
            fields[3:5] = [str(x), str(y)]
            if section == 'INFANTRY':
                fields[5:6] = [str((3,4,2,0)[subcell])]
            if section in ('UNITS','INFANTRY'):
                i = 12 if section == 'INFANTRY' else 11
                if len(fields) > i or item['onBridge']:
                    fields.extend([''] * max(0, i+1-len(fields)))
                    fields[i] = str(int(item['onBridge']))
            if section != 'RUBBLE':
                content.setdefault(section, {})[identifier] = ','.join(fields)
                continue
            if ini_integer(fields[2]) > 0 and not yes(rules[kind].get('LEAVERUBBLE', 'no')):
                raise ValueError('该对象不会留下建筑废墟')
            fields[2] = '0'
        if section == 'RUBBLE':
            cfg = rules[kind]
            building_art = art.get(cfg.get('IMAGE', kind).upper(), {})
            if named and yes(cfg.get('WALL', 'no')) and building_art.get('TOOVERLAY', '').strip().upper() in overlays:
                raise ValueError('不支持的模拟废墟')
            if item['onBridge'] or ('template' not in item and (not yes(cfg.get('LEAVERUBBLE', 'no')) or not named and kind != 'CAOILD')):
                raise ValueError('不支持的模拟废墟')
            footprint = source_footprint(section, building_art)
            if any((x+dx, y+dy) not in cells for dx, dy in footprint):
                raise ValueError('废墟基础超出地图')
            for dx, dy in footprint:
                if 'RUBBLE_OVERLAY' in overlays and (dirty is None or (x+dx, y+dy) in dirty):
                    cells[x+dx, y+dy].update(overlay=overlays.index('RUBBLE_OVERLAY'), overlayName='RUBBLE_OVERLAY', overlayData=0)
            line = ','.join(fields) if 'template' in item else ','.join(map(str, ['Neutral' if named else HOUSE, kind, 0, x, y, 0, 'None', 1, 0, 1, 0, 0, 'None', 'None', 'None', 0, 0]))
            rubble.append((identifier, line))
            continue
        house = 'Neutral' if named else HOUSE
        color = item.get('regionColor')
        if color is not None:
            if (section != 'STRUCTURES' and kind not in ('MTNK', 'E2', 'HYD', 'YHVR') or not isinstance(color, str)
                    or not re.fullmatch(r'[0-9a-f]{6}', color)):
                raise ValueError('Invalid simulation region color')
            house += '_' + color.upper()
            content[house] = {'COLOR': house}
            colors[house] = 'stripe-3-region-' + color
        if section=='OVERLAY':
            if kind not in overlays or kind!='GAWALL' and not (re.fullmatch(r'(TIB|GOLD)\d+',kind) and yes(rules[kind].get('TIBERIUM','no'))):
                raise ValueError('不支持的模拟覆盖物')
            if dirty is None or (x,y) in dirty:
                cells[x,y].update(overlay=overlays.index(kind),overlayName=kind,overlayData=11 if yes(rules[kind].get('TIBERIUM','no')) else 0,simulationOverlay=identifier)
            continue
        if section=='TERRAIN':
            from realmap_parser import is_tree
            if not named and not is_tree(kind,rules[kind]):raise ValueError('只允许放置树木地形物')
            content.setdefault('TERRAIN',{})[str(y*1000+x)]=kind
            continue
        if section == 'STRUCTURES':
            cfg = rules[kind]
            if not named and ((kind != 'NACNST' and (ini_integer(cfg.get('TECHLEVEL', '-1')) < 0 or not cfg.get('BUILDCAT'))
                    or not cfg.get('OWNER') or yes(cfg.get('WALL', 'no')) or cfg.get('POWERSUPBUILDING'))):
                raise ValueError('只允许放置军事建筑')
            fields = [house, kind, '256', str(x), str(y), str(facing), 'None', '1', '0', '1', '0', '0', 'None', 'None', 'None', '0', '0']
        elif section == 'INFANTRY':
            fields = [house, kind, '256', str(x), str(y), str((3,4,2,0)[subcell]), 'Guard', str(facing), 'None', '0', '-1', '0', str(int(item['onBridge']))]
        else:
            fields = [house, kind, '256', str(x), str(y), str(facing), 'Guard', 'None', '0', '-1', '0', str(int(item['onBridge'])), '1', '0']
        content.setdefault(section, {})[identifier] = ','.join(fields)
    content[HOUSE] = {'COLOR': 'CRATE_ATLAS_SIMULATION_COLOR'}
    colors['CRATE_ATLAS_SIMULATION_COLOR'] = 'stripe-3-yellow-black-fixed'
    # Wall artwork uses the same four-neighbour topology as the editor model.
    wall_points={tuple(map(int,p.split(','))) for p in plan['overlays']}
    wall_points.update((o['x'],o['y']) for o in plan['placements'] if o['category']=='OVERLAY')
    wall_points.update((x+dx,y+dy) for x,y in list(wall_points) for dx,dy,_ in WALL_NEIGHBORS)
    for p in wall_points & cells.keys() if dirty is None else wall_points & dirty:
        c=cells[p]
        if not yes(rules.get(c.get('overlayName'),{}).get('WALL','no')):continue
        mask=sum(bit for dx,dy,bit in WALL_NEIGHBORS if cells.get((p[0]+dx,p[1]+dy),{}).get('overlay')==c['overlay'])
        c['overlayData']=(c['overlayData']&~15)|mask
    # Packed frames may already encode links to walls supplied by Structures.
    # Clear only the facing bit on surviving neighbors, preserving gate ends and damage.
    for x, y, name in removed_walls:
        if not yes(rules.get(name, {}).get('WALL', 'no')) or cells.get((x, y), {}).get('overlayName') == name:
            continue
        for dx, dy, bit in WALL_NEIGHBORS:
            p = x-dx, y-dy
            if (dirty is None or p in dirty) and (neighbor := cells.get(p)) and neighbor.get('overlayName') == name:
                neighbor['overlayData'] &= ~bit
    # Mineral-removal provenance must reflect the resulting overlay, not the original.
    for p in cells if dirty is None else dirty:
        c = cells[p]
        c['removable'] = [o for o in c['removable'] if o['category'] != 'mineral']
        if yes(rules.get(c['overlayName'], {}).get('TIBERIUM', 'no')):
            c['removable'].append(dict(category='mineral', type=c['overlayName']))
    return rubble



def foundation(art):
    value = re.fullmatch(r'(\d+)x(\d+)', art.get('FOUNDATION', '1x1'), re.I)
    if not value or any(not 1 <= int(v) <= 10 for v in value.groups()):
        raise ValueError('模拟建筑需要受支持的规则占地')
    return [(x, y) for x in range(int(value[1])) for y in range(int(value[2]))]


def changed_points(prepared, plan, previous):
    """Occupancy footprints plus bridge flags and reverse height-projection rays.

    No fixed 3x3 assumption: this only bounds layout rebuilding. Search retains
    its own stop-square dependency index, including distant rejected origins.
    """
    from realmap_format import yes
    cells, rules, art = prepared['cells'], prepared['rules'], prepared['art']
    empty = dict(objects={}, overlays={}, placements=[])
    plan, previous = plan or empty, previous or empty
    points, bridge_points = set(), set()
    def footprint(section, kind, x, y):
        cfg = rules.get(kind, {})
        a = art.get(cfg.get('IMAGE', kind).upper(), {})
        shape = source_footprint(section, a)
        points.update((x+dx,y+dy) for dx,dy in shape)
        if section == 'STRUCTURES' and yes(cfg.get('WALL', 'no')) and a.get('TOOVERLAY'):
            points.update((x+dx, y+dy) for dx, dy, _ in WALL_NEIGHBORS)
    try:
        old, new = previous['objects'], plan['objects']
        for name in old.keys() | new.keys():
            if old.get(name) == new.get(name): continue
            section, entry = name.split('/',1); line = prepared['m'][section][entry]
            if section == 'TERRAIN':
                for edit in (old.get(name), new.get(name)):
                    x, y = (edit['x'], edit['y']) if isinstance(edit, dict) else (int(entry)%1000, int(entry)//1000)
                    footprint(section, line.upper(), x, y)
            else:
                fields = line.split(',')
                for edit in (old.get(name), new.get(name)):
                    x, y = (edit['x'], edit['y']) if isinstance(edit, dict) else (int(fields[3]), int(fields[4]))
                    footprint(section, fields[1].upper(), x, y)
        old, new = ({p['id']:p for p in value['placements']} for value in (previous,plan))
        for name in old.keys() | new.keys():
            if old.get(name) == new.get(name): continue
            for item in (old.get(name),new.get(name)):
                if item:
                    footprint(item['category'],item['type'],item['x'],item['y'])
                    if item['category']=='OVERLAY':points.update((item['x']+dx,item['y']+dy) for dx,dy in ((0,-1),(1,0),(0,1),(-1,0)))
        from realmap_bridges import HIGH
        old, new = previous['overlays'], plan['overlays']
        for name in old.keys() | new.keys():
            if old.get(name) == new.get(name): continue
            p = tuple(map(int,name.split(','))); points.add(p)
            points.update((p[0]+dx,p[1]+dy) for dx,dy in ((0,-1),(1,0),(0,1),(-1,0)))
            for value in (old.get(name),new.get(name)):
                index = value[0] if value else cells[p]['overlay']
                if index in HIGH:
                    dx,dy = HIGH[index][1]
                    bridge_points.update((p[0]+step*dx,p[1]+step*dy) for step in (-1,0,1,2,3))
                else: bridge_points.add(p)
        points.update(bridge_points)
        for x,y in bridge_points:
            points.update((x-d,y-d) for d in range(1,7))
        return points & cells.keys()
    except (KeyError,TypeError,ValueError,IndexError):
        # Full validation in apply() still rejects invalid plans. Never make
        # malformed imports bypass validation by returning an empty dirty set.
        return set(cells)
