"""Mission bounds and the scenario records needed by the two-dimensional light renderer."""
import re
from realmap_format import yes

# Stored only on the analysis copy. Removing this suffix recovers the original
# file byte for byte, including its encoding and line endings.
_RANGE_SUFFIX = re.compile(rb'\r\n;CrateAtlas-View=(\d{1,5})\r\n\Z')


def range_bytes(data, index):
    original = _RANGE_SUFFIX.sub(b'', data)
    return original if not index else original + f'\r\n;CrateAtlas-View={index}\r\n'.encode('ascii')


def actions(m):
    for key, row in m.get('ACTIONS', {}).items():
        trigger = m.get('TRIGGERS', {}).get(key, '').split(',')
        if len(trigger) < 4 or (len(trigger) >= 7 and all(v.strip() == '0' for v in trigger[4:7])):
            continue
        count, *items = (s.strip() for s in row.split(','))
        if not count.isdecimal() or int(count) != len(items) // 8 or len(items) % 8:
            continue
        for i in range(0, len(items), 8):
            yield key, trigger, items[i:i+8]


def view_ranges(m, size, initial, clip, data):
    choices = [dict(rect=initial)]
    seen = {tuple(initial)}
    for _, trigger, action in actions(m):
        if action[0] != '40' or not all(re.fullmatch(r'[+-]?\d{1,6}', v) for v in action[3:7]):
            continue
        rect = list(map(int, action[3:7]))
        if tuple(rect) not in seen and min(clip(size, rect)[2:]) > 0:
            choices.append(dict(rect=rect, name=trigger[2].strip()))
            seen.add(tuple(rect))
    return choices, range_index(data, choices)


def range_index(data, choices):
    marker = _RANGE_SUFFIX.search(data)
    index = int(marker[1]) if marker else 0
    return index if index < len(choices) else 0


def opening_blasts(m):
    result = []
    for key, trigger, a in actions(m):
        if a[0] != '42' or trigger[3].strip() != '0':
            continue
        event = [v.strip() for v in m.get('EVENTS', {}).get(key, '').split(',')]
        if len(event) != 4 or event[:3] != ['1', '13', '0'] or event[3] not in ('0', '1'):
            continue
        wp = a[7].upper()
        if not re.fullmatch('[A-Z]{1,4}', wp):
            continue
        index = 0
        for c in wp:
            index = 26 * index + ord(c) - 64
        pos = m.get('WAYPOINTS', {}).get(str(index-1), '')
        if pos.isdecimal():
            result.append((int(pos) % 1000, int(pos) // 1000, a[2]))
    return result


def lighting_input(m, rules, cells):
    from realmap_palette_lighting import number
    # Keep only light-relevant records, never the complete rules or trigger graph.
    def cfg(name):
        name = name.upper()
        return {**rules.get(name, {}), **m.get(name, {})}

    lamps, deaths, blasts = [], {}, opening_blasts(m)
    destroyed = set()
    positions = {(x, y) for x, y, _ in blasts}
    for row in m.get('STRUCTURES', {}).values():
        f = [s.strip() for s in row.split(',')]
        if len(f) < 5 or not all(v.isdecimal() for v in f[2:5]) or int(f[2]) <= 0:
            continue
        x, y = int(f[3]), int(f[4])
        cell = cells.get((x, y))
        if cell is None:
            continue
        conf = rules.get(f[1].upper(), {})
        z = cell['level']
        lamp = None
        keys = ('LIGHTINTENSITY', 'LIGHTREDTINT', 'LIGHTGREENTINT', 'LIGHTBLUETINT')
        overrides = m.get(f[1].upper())
        values = [number(conf.get(k), default) for k, default in zip(keys, (0, 1000, 1000, 1000))]
        # A second INI read uses the previous thousandths divided by 1000
        # with integer truncation as the fallback for each omitted component.
        if overrides is not None:
            values = [v if k in overrides else int(int(v*1000+.1)/1000) for k,v in zip(keys, values)]
        radius = int(number(conf.get('LIGHTVISIBILITY'), 5000))
        if int(values[0]*1000+.1) and radius > 0:
            lamp = len(lamps)
            lamps.append([x, y, z, radius, *values])
        if (x, y) in positions and yes(conf.get('EXPLODES')) and conf.get('DEATHWEAPON'):
            deaths.setdefault((x, y), []).append((conf, int(f[2]), lamp))
    sites = []
    if blasts:
        order = explosion_weapons(m, rules)
        armor = 'NONE FLAK PLATE LIGHT MEDIUM HEAVY WOOD STEEL CONCRETE SPECIAL_1 SPECIAL_2'.split()

        def radiation(x, y, w):
            wh = cfg(w.get('WARHEAD', ''))
            if w.get('RADLEVEL') and (x, y) in cells:
                sites.append([x, y, cells[x, y]['level'], w['RADLEVEL'], wh.get('CELLSPREAD', '0')])

        for x, y, weapon in blasts:
            w = cfg(order.get(weapon, weapon))
            radiation(x, y, w)
            verses = cfg(w.get('WARHEAD', '')).get('VERSES', '').split(',')
            survivors = []
            for conf, health, lamp in deaths.get((x, y), []):
                try:
                    verse = verses[armor.index(conf.get('ARMOR', 'none').upper())].strip()
                    factor = float(verse.rstrip('%')) / (100 if verse.endswith('%') else 1)
                    killed = float(w.get('DAMAGE', 0))*factor >= max(1, float(conf['STRENGTH'])*health/256)
                except (ValueError, KeyError, IndexError):
                    survivors.append((conf, health, lamp))
                    continue
                if not killed:
                    survivors.append((conf, health, lamp))
                else:
                    destroyed.add(lamp)
                    radiation(x, y, cfg(conf['DEATHWEAPON']))
            deaths[x, y] = survivors
    rad = cfg('RADIATION')
    return dict(lamps=[l for i,l in enumerate(lamps) if i not in destroyed], sites=sites, radiation={k:rad[k] for k in (
        'RADCOLOR','RADLIGHTFACTOR','RADTINTFACTOR','RADLEVELMAX') if k in rad}) if lamps or sites else None


def explosion_weapons(m, rules):
    # Built-in weapon indices are allocated on first reference. In particular
    # a map's DeathWeapon on a building shifts subsequent aircraft indices.
    ordered = {}
    def add(name):
        if name and name.upper() not in ('NONE', '<NONE>'):
            ordered.setdefault(name.upper(), len(ordered))
    add(rules.get('GENERAL', {}).get('DROPPODWEAPON'))
    for name in rules.get('SUPERWEAPONTYPES', {}).values():
        add(rules.get(name.upper(), {}).get('WEAPONTYPE'))
    numbered = [key for n in range(1, 19) for key in (f'WEAPON{n}', f'ELITEWEAPON{n}')]
    for section in ('BUILDINGTYPES', 'AIRCRAFTTYPES', 'VEHICLETYPES', 'INFANTRYTYPES'):
        for name in dict.fromkeys([*rules.get(section, {}).values(), *m.get(section, {}).values()]):
            c = rules.get(name.upper(), {})
            for key in ('DEATHWEAPON','PRIMARY','SECONDARY','ELITEPRIMARY','ELITESECONDARY',*numbered,'OCCUPYWEAPON','ELITEOCCUPYWEAPON'):
                add(c.get(key))
    return {**{str(i):n for n,i in ordered.items()}, **rules.get('WEAPONTYPES', {}), **m.get('WEAPONTYPES', {})}
