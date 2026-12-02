"""Read a CnCNet-style launcher's active, ordered campaign menu."""
import re
from collections import Counter

from realmap_format import ini
from ra2mod import local_path, relative_name


def _read(root, name):
    path = local_path(root, name)
    if not path.is_file():
        return {}
    if path.stat().st_size > 4*1024*1024:
        raise ValueError('配置超过 4 MB')
    raw = path.read_bytes()
    return ini(raw.decode('utf-16') if raw.startswith((b'\xff\xfe', b'\xfe\xff')) else raw)


def _settings(root):
    definitions = _read(root, 'Resources/ClientDefinitions.ini') or _read(root, 'Resources/INI/ClientDefinitions.ini')
    settings = definitions.get('SETTINGS', {})
    if settings.get('SETTINGSFILE') and definitions.get('THEMES'):
        user = _read(root, settings['SETTINGSFILE'])
        theme = user.get('MULTIPLAYER', {}).get('THEME', '').casefold()
        for row in definitions['THEMES'].values():
            label, _, folder = row.partition(',')
            if theme and theme == label.strip().casefold() and folder.strip():
                folder = relative_name(folder.strip().rstrip('\\/'))
                overrides = _read(root, f'Resources/{folder}/ClientDefinitions.ini')
                return {**settings, **overrides.get('SETTINGS', {})}
    return settings


def _localized(value, labels):
    value = (value or '').strip()
    if value.casefold().startswith('nostr:'):
        return value[6:].strip()
    return labels.get(value.casefold(), value).strip()


def multiplayer_registry(root):
    registry = relative_name(_settings(root).get('MPMAPSPATH') or 'INI/MPMaps.ini')
    return registry, _read(root, registry)


def cncnet_crates(table, registration=None):
    """Read map-specific forced options. Registered maps name their sections in MPMaps.ini."""
    enabled = None
    for group, key in [('FORCEDOPTIONS','CHKCRATES'), ('FORCEDSPAWNINIOPTIONS','CRATES')]:
        sections = [group] if registration is None else registration.get(group,'').upper().split(',')
        for section in sections:
            value = table.get(section.strip(),{}).get(key,'').strip().lower()
            # In ForcedOptions the client treats integers as dropdowns, not checkboxes.
            if value in ('true','yes') or (key=='CRATES' and value=='1'): enabled = True
            elif value in ('false','no') or (key=='CRATES' and value=='0'): enabled = False
    return enabled


def _chapter(title):
    # A decorated heading may include the faction and campaign name as well as the act.
    match = re.search(r'第\s*[零〇一二三四五六七八九十百两兩\d]+\s*[幕章部篇]|\b(?:Act|Chapter|Episode|Part)\s+(?:\d+|[IVXLCDM]+)\b', title, re.I)
    return match[0] if match else title.strip(' \t-—–=·')


def _scenario_title(description, number):
    text = re.sub(r'^(?:军事行动|軍事行動|Operation)\s*[:：]\s*', '', description, flags=re.I)
    numbered = re.fullmatch(r'.*?(\d+)\s+[-–—]\s+(.+)', text)
    if numbered and int(numbered[1]) == number:
        return numbered[2].strip()
    return text


def read(root, labels):
    settings = _settings(root)
    filename = settings.get('BATTLEFSFILENAME') or settings.get('BATTLEFILENAME')
    if not filename:
        return {}
    registry = relative_name(filename)
    if not registry.casefold().startswith('ini/'):
        registry = 'INI/'+registry
    table = _read(root, registry)
    if not table.get('BATTLES'):
        raise ValueError(f'{registry} 缺少可读的 [Battles]')
    game = _localized(settings.get('LONGGAMENAME') or settings.get('WINDOWTITLE') or settings.get('LOCALGAME') or root.name, labels)
    sides = table.get('SIDES', {})

    def side_name(fields):
        section = sides.get(fields.get('SIDE', ''), '')
        return _localized(fields.get('SIDENAME') or table.get(section.upper(), {}).get('SIDENAME') or section, labels)

    menu = {}
    counts = Counter()
    chapter = group_side = ''
    for order, (key, section) in enumerate(table['BATTLES'].items()):
        fields = table.get(section.upper(), {})
        description = _localized(fields.get('DESCRIPTION'), labels)
        scenario = fields.get('SCENARIO')
        if not scenario:
            if description:
                chapter, group_side = _chapter(description), side_name(fields)
                counts.clear()
            continue
        side = side_name(fields) or group_side
        counts[side] += 1
        try:
            name = relative_name(scenario).casefold()
        except ValueError:
            continue
        number = counts[side]
        slot = dict(mod=game, side=side, chapter=chapter, number=number, order=order)
        menu.setdefault(name, []).append(dict(key=key, registry=registry, slot=slot,
                                             title=_scenario_title(description, number), description=description))
    return menu
