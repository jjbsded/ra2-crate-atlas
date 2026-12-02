"""Small picker images, decoded only for the selected map."""
from collections import defaultdict
from functools import lru_cache
import base64
import io
import json
from pathlib import Path
import struct

from campaign_menu import cncnet_crates
from PIL import Image
from realmap_format import decode_pack, ini
from realmap_mod import discover, lookup_scope
from realmap_resources import THEATERS, tile_definitions
from ra2mod import Context, Document, Resources
from shipyard_rules import integer


def _bounds(value):
    x, y, w, h = map(int, value.split(','))
    if w <= 0 or h <= 0:
        raise ValueError('地图预览尺寸无效')
    return x, y, w, h


def _radar_colors(selection, climate, used):
    stem, ext, mixes = THEATERS[climate]
    if selection in ('ra2','yr'):
        from original_resources import resolve
        archives = [Path(p) for p in reversed(resolve(selection))]
        suffix = 'md' if selection=='yr' else ''
        candidates = ['local'+suffix+'.mix',*mixes,stem+'md.mix',stem+'.mix',ext+'.mix']
        reader = Resources(archives[0].parent,[a.name+'::'+m for a in archives for m in candidates
                           if _stock_has_mount(a,m)],archive_only=True)
        profile = {}
    else:
        found = discover(selection)
        cfg = found['config']
        reader = Resources(Path(cfg['root']), cfg['search_order'], base_root=found.get('baseRoot'),
                           base_mounts=cfg.get('base_search_order', ()), base_mode=found.get('baseMode') or 'parent',
                           allow_nonstandard_mix=True)
        profile = (found.get('resourceProfile') or {}).get('theaters', {}).get(climate, {})
        suffix = 'md' if found['engineVersion'] == 'yr' else ''
    files = reader.candidates(profile.get('ini', stem+suffix+'.ini'))
    if not files or files[0][0].size > 4_000_000:
        raise ValueError('缺少可读的地形配置')
    defs = tile_definitions(ini(files[0][0].read()), profile.get('ext', ext))
    colors = {}
    for tile, subtiles in used.items():
        files = reader.candidates(defs[tile][1]) if tile < len(defs) else []
        if not files: continue
        src = files[0][0]
        if src.size < 16: continue
        nx, ny, w, h = struct.unpack('<4I', src.read(0,16))
        if (w,h) != (60,30): continue
        for sub in subtiles:
            if sub >= nx*ny or 20+4*sub > src.size: continue
            offset, = struct.unpack('<I', src.read(16+4*sub,4))
            if offset and offset+49 <= src.size:
                rgb = src.read(offset+43,6)
                colors[tile,sub] = (tuple(rgb[:3]),tuple(rgb[3:]))
    if not colors:
        raise ValueError('没有可用的地形雷达颜色')
    return colors


def _preview_bounds(section, full_map=False):
    _, _, width, height = _bounds(section['SIZE'])
    if full_map:
        return 0, 0, width, height
    try: left, top, w, h = _bounds(section.get('LOCALSIZE', section['SIZE']))
    except ValueError: return 0, 0, width, height
    left, top, right, bottom = max(0,left), max(0,top), min(width,left+w), min(height,top+h)
    if right <= left or bottom <= top:
        return 0, 0, width, height
    return left, top, right, bottom


def _terrain(doc, selection):
    section = doc['MAP']
    _, _, width, height = _bounds(section['SIZE'])
    if max(width,height) > 512:
        raise ValueError('地图超出地形坐标范围')
    left, top, right, bottom = _preview_bounds(section)
    raw = decode_pack(doc,'IsoMapPack5',None)
    if len(raw)%11 == 4 and raw.endswith(bytes(4)): raw = raw[:-4]
    if len(raw)%11: raise ValueError('地形记录长度无效')
    used = defaultdict(set)
    used[0].add(0)
    rows = []
    for x,y,tile,sub,level,_ in struct.iter_unpack('<hhIBBB',raw):
        u, v = x-y+width-1, x+y-width-1
        if not (0 <= u < width*2-1 and 0 <= v < height*2 and level <= 14): continue
        px, py = (u-2*left)*2, v-2*top-level
        if not (-3 <= px < (right-left)*4 and 0 <= py < (bottom-top)*2): continue
        tile = 0 if tile >= 65535 else tile
        used[tile].add(sub)
        rows.append((v,px,py,tile,sub))
    with lookup_scope():
        colors = _radar_colors(selection,section.get('THEATER','TEMPERATE').upper(),used)
    base = colors.get((0,0),((81,91,80),(81,91,80)))
    image = Image.new('RGB',((right-left)*4,(bottom-top)*2),base[0])
    pixels = image.load()
    for _,px,py,tile,sub in sorted(rows):
        pair = colors.get((tile,sub),base)
        for dx in range(max(0,-px),min(4,image.width-px)):
            pixels[px+dx,py] = pair[dx//2]
    return image


def _image(doc, selection):
    image = None
    full_map = False
    if doc.get('PREVIEWPACK'):
        try:
            _,_,w,h = _bounds(doc['PREVIEW']['SIZE'])
            if w*h*3 <= 4_000_000 and min(w,h)>1:
                rgb = decode_pack(doc,'PreviewPack',None)
                if len(rgb)==w*h*3:
                    image = Image.frombytes('RGB',(w,h),rgb)
                    # Native full-map radar writes two pixels per map column
                    # (some encoders omit the final half-cell) and one per row.
                    _,_,mw,mh = _bounds(doc['MAP']['SIZE'])
                    full_map = w in (2*mw, 2*mw-1) and h == mh
        except (KeyError, ValueError):
            pass  # A corrupt embedded preview can still have a usable terrain map.
    if image is None:
        image = _terrain(doc,selection)
    image.thumbnail((640,640),Image.Resampling.LANCZOS)
    return image, full_map


def thumbnail(raw, selection):
    output = io.BytesIO()
    image, _ = _image(ini(raw),selection)
    image.save(output,'PNG')
    return output.getvalue()


REGISTRIES = ('BUILDINGTYPES','VEHICLETYPES','INFANTRYTYPES','AIRCRAFTTYPES')


def _stock_has_mount(archive,name):
    return Resources(archive.parent,[],archive_only=True).open_mount(archive.name).member(name) is not None


@lru_cache(maxsize=2)
def _stock_rules(version):
    from original_resources import resolve
    archives = [Path(p) for p in resolve(version)]
    suffix = 'md' if version == 'yr' else ''
    reader = Resources(archives[-1].parent,[archives[-1].name+'::local'+suffix+'.mix'],archive_only=True)
    return ini(reader.candidates('rules'+suffix+'.ini')[0][0].read())


def _directory_rules(selection, doc, raw):
    found = discover(selection)
    cfg = dict(found['config'], art=None, csf=[], ares_stringtables=False)
    ctx = Context(cfg)
    rules = {}
    def merge(target, domain):
        for row in domain.entries:
            section, key = row.section.upper(), row.key.upper()
            if section in REGISTRIES:
                target.setdefault(section,{})[row.value.upper()] = row.value
            elif section in ('CRATERULES','MULTIPLAYERDIALOGSETTINGS') or key in ('TECHLEVEL','BUILDLIMIT','OWNER','NAVAL','FACTORY','WATERBOUND','UINAME'):
                target.setdefault(section,{})[key] = row.value
    for layer in ctx.layers['rules']:
        merge(rules,ctx.documents[layer['source']])
    if '#INCLUDE' in doc and cfg.get('include_mode') == 'ares':
        offset = len(ctx.layers['rules'])
        ctx.expand('rules',Document(raw),{'source':'<selected map>'},['<selected map>'])
        for layer in ctx.layers['rules'][offset:]:
            merge(doc,ctx.documents[layer['source']])
    if not rules.get('CRATERULES',{}).get('CRATERADIUS') and 'CRATERADIUS' not in doc.get('CRATERULES',{}):
        from map_results import default_buff_radius
        from types import SimpleNamespace
        rules.setdefault('CRATERULES',{})['CRATERADIUS'] = default_buff_radius(doc,SimpleNamespace(
            rules=rules,context=ctx,version=found['engineVersion']))
    return rules,found,ctx.resources


def _player_starts(doc, full_map=False):
    _,_,width,_ = _bounds(doc['MAP']['SIZE'])
    left,top,right,bottom = _preview_bounds(doc['MAP'], full_map)
    starts = {}
    for slot in range(8):
        encoded = integer(doc.get('WAYPOINTS',{}).get(str(slot)))
        if encoded is not None and encoded > 0:
            y,x = divmod(encoded,1000)
            starts[slot+1] = (x,y)
    heights = dict.fromkeys(starts.values(),0)
    if starts:
        try:
            tiles = decode_pack(doc,'IsoMapPack5',None)
            for x,y,_,_,level,_ in struct.iter_unpack('<hhIBBB', memoryview(tiles)[:len(tiles)//11*11]):
                if (x,y) in heights: heights[x,y] = level
        except ValueError:
            pass
    points = []
    for slot,(x,y) in starts.items():
        u = (x-y+width-2*left)/(2*(right-left))
        v = (x+y-width-.5-2*top-heights[x,y])/(2*(bottom-top))
        if 0<=u<=1 and 0<=v<=1: points.append([slot,round(u,6),round(v,6)])
    return points


def _banned(cfg):
    level = integer(cfg.get('TECHLEVEL'))
    return (level is not None and not 0 <= level <= 10 or integer(cfg.get('BUILDLIMIT')) == 0
            or 'OWNER' in cfg and cfg['OWNER'].strip().lower() in ('','<none>','none'))


@lru_cache(maxsize=2)
def _stock_names(version):
    catalog = Path(__file__).with_name('simulation-assets')/'catalog.json'
    labels = json.loads(catalog.read_bytes())['labels'][version]
    rules = _stock_rules(version)
    names = {}
    for kind, localized in labels.items():
        key = rules.get(kind,{}).get('UINAME','').strip().casefold()
        if key and not localized.get('missingLabel'):
            names[key] = {lang: localized[lang] for lang in ('zh-CN','en') if localized.get(lang)}
    return names


def _disabled_names(units, doc, rules, stock_names, game_labels):
    from official_maps import simplified
    result = {}
    for unit in units:
        label = doc.get(unit,{}).get('UINAME',rules.get(unit,{}).get('UINAME','')).strip()
        key = label.casefold()
        stock = stock_names.get(key,{})
        text = game_labels.get(key,'').strip() if game_labels is not None and key else ''
        if game_labels is not None and key.startswith('nostr:'):
            text = label[6:].strip()
        if text:
            text = simplified(text)
            if text.casefold()==unit.casefold(): continue
            result[unit] = stock if text in stock.values() else text
        elif stock:
            result[unit] = stock
    return result


def properties(doc, rules, kind, players=None, stock=None, *, full_map=False):
    rules_available = rules is not None
    rules = rules or {}
    def values(section):
        return {**rules.get(section,{}),**doc.get(section,{})}
    registered = {name.upper() for section in REGISTRIES for layer in (rules,doc)
                  for name in layer.get(section,{}).values()}
    disabled = []
    for name in sorted(registered):
        cfg = values(name)
        if not _banned(cfg): continue
        original = (stock or rules).get(name,{})
        yard = name in ('GAYARD','NAYARD','YAYARD') or (cfg.get('FACTORY','').upper()=='UNITTYPE'
               and cfg.get('WATERBOUND','').lower() in ('yes','true','1') and cfg.get('NAVAL','').lower() in ('yes','true','1'))
        if yard or (original and not _banned(original)) or (not original and _banned(doc.get(name,{}))):
            disabled.append(name)
    basic = doc.get('BASIC',{})
    room = values('MULTIPLAYERDIALOGSETTINGS')
    tech = integer(room.get('TECHLEVEL'))
    if kind != 'multiplayer':
        house_tech = integer(doc.get(basic.get('PLAYER','').upper(),{}).get('TECHLEVEL'))
        if house_tech is not None: tech = house_tech
    crates = values('CRATERULES')
    data = dict(kind=kind)
    forced_crates = cncnet_crates(doc)
    if forced_crates is not None: data['cncnetCrates'] = forced_crates
    if rules_available or disabled: data['disabled'] = disabled
    if not rules_available: data['rulesUnavailable'] = True
    for field, key, default in [('maximum','CRATEMAXIMUM','255'),('minimum','CRATEMINIMUM','1'),('radius','CRATERADIUS','3')]:
        value = crates.get(key, default if rules_available else None)
        if value is not None: data[field] = value
    if tech is not None and 0 <= tech < 10: data['tech']=tech
    if kind == 'multiplayer':
        points = _player_starts(doc, full_map)
        if not isinstance(players,(list,tuple)):
            from local_game_maps import player_range
            players = player_range(basic, players or len(points))
        data.update(players=players,starts=points)
    return data


def picker_preview(raw, selection, kind, players=None, *, image_format='PNG', image_selection=None):
    doc = ini(raw,append_lists=True)
    try:
        image, full_map = _image(doc,image_selection or selection)
    except (ValueError,KeyError,OSError):
        image, full_map = None, False
    with lookup_scope():
        found = None
        try:
            if selection in ('ra2','yr'):
                version = selection
                stock = rules = _stock_rules(version)
            else:
                if not selection: raise ValueError('没有已选择的规则')
                rules,found,reader = _directory_rules(selection,doc,raw)
                version = found['engineVersion']
                try: stock = _stock_rules(version)
                except (ValueError,OSError): stock = rules
        except (ValueError,KeyError,OSError):
            rules = stock = None
        info = properties(doc,rules,kind,players,stock,full_map=full_map)
        if rules is not None and info.get('disabled'):
            try:
                from local_game_maps import game_strings
                labels = game_strings(reader,version,found['config'].get('ares_stringtables'))[0] if found else None
                try: stock_names = _stock_names(version)
                except (OSError,KeyError,ValueError): stock_names = {}
                info['disabledNames'] = _disabled_names(info['disabled'],doc,rules,stock_names,labels)
            except (ValueError,KeyError,OSError):
                pass  # The unit IDs and other properties remain usable without a string table.
    if image is not None:
        buf = io.BytesIO()
        image.save(buf,image_format)
        info['image'] = 'data:image/'+image_format.lower()+';base64,'+base64.b64encode(buf.getvalue()).decode('ascii')
    return info


def mod_compatibility(raw, selection):
    """Check placed objects with the same merged MOD rules used for analysis."""
    from tempfile import TemporaryDirectory
    from realmap_mod import ModResources
    from realmap_resources import resources, THEATERS_BY_VERSION
    from realmap_parser import object_records, missing_stock_units

    doc = ini(raw, append_lists=True)
    theater = doc.get('MAP', {}).get('THEATER', '').upper()
    kinds = {o['type'] for o in object_records(doc, on_error=True)}
    terrain_types = {name.strip().upper() for name in doc.get('TERRAIN', {}).values()}
    gaps = {'directory': [], 'yr': [], 'ra2': []}
    missing_terrain = {}
    unavailable_theater = {}
    def missing(res, unregistered):
        result = set(unregistered)
        result.update(name for name in terrain_types if not (res.rules.get(name) or doc.get(name)))
        for kind in kinds:
            cfg = {**res.rules.get(kind, {}), **doc.get(kind, {})}
            if not cfg or not res.art.get(cfg.get('IMAGE', kind).upper()):
                result.add(kind)
        return sorted(result)

    # Only indices inside the logical map address terrain, excluding editor
    # padding and the 65535 flat-tile sentinel, as in parse_map.
    raw_tiles = decode_pack(doc, 'IsoMapPack5', None, required=False) or b''
    _, _, w, h = _bounds(doc.get('MAP', {}).get('SIZE', ''))
    tiles = struct.iter_unpack('<hhIBBB', memoryview(raw_tiles)[:len(raw_tiles)//11*11])
    last_tile = max((t for x,y,t,*_ in tiles if w < x+y <= w+2*h and abs(x-y)<w and t<65535), default=-1)
    def check_tiles(key, res):
        if theater not in THEATERS_BY_VERSION[res.version]:
            return
        try:
            definitions = res.theater(theater)['definitions']
        except (OSError, ValueError, KeyError) as error:
            # The parser must open the theater before it can use any tile placeholders.
            unavailable_theater[key] = str(error)
            return
        missing_terrain[key] = last_tile >= len(definitions)

    with TemporaryDirectory() as folder, lookup_scope():
        source = Path(folder) / 'source.map'
        source.write_bytes(raw)
        mod = ModResources(selection, source)
        gaps['directory'] = missing(mod, mod.missing_units)
        check_tiles('directory', mod)
        if gaps['directory'] or missing_terrain.get('directory') or unavailable_theater or theater not in THEATERS_BY_VERSION[mod.version]:
            for version in ('yr', 'ra2'):
                if theater not in THEATERS_BY_VERSION[version]:
                    continue
                try:
                    stock = resources(version)
                except (ValueError, OSError):
                    gaps[version] = None
                    continue
                gaps[version] = missing(stock, missing_stock_units(doc, stock.rules))
                check_tiles(version, stock)
    return {'theater': theater, 'missing': gaps, 'missingTerrain': missing_terrain, 'unavailableTheater': unavailable_theater}
