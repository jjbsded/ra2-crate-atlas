"""Static map objects, kept separate from occupancy and probability.

Frame conventions are checked against FA2SPHE HE_1.5.3 LoadObjects /
RendererTypes. No map scripts or gameplay simulation are executed here.
"""
import colorsys
import math
import re
import struct
from collections import Counter
from functools import cached_property, lru_cache

from PIL import Image, ImageDraw
from realmap_parser import object_records as records  # Legacy import compatibility.


class MissingSprite(ValueError):
    pass


def unit_insignia(res, rules, ranked_types):
    """Decode only insignias actually worn on the map, using its mounted artwork."""
    import base64
    from io import BytesIO
    from realmap_sprites import palette, shp_frame

    images, by_type, decoded, files = [], {}, {}, {}
    mixes = ('conqmd.mix', 'conquer.mix', 'cachemd.mix', 'cache.mix', 'localmd.mix', 'local.mix')

    def resource(name):
        if name not in files:
            try:
                files[name] = res.get(mixes, name)
            except ValueError:
                files[name] = None
        return files[name]

    def filename_for(value, extension):
        name = value.lower().removesuffix(extension)+extension
        return name if value and re.fullmatch(r'[^/\\:<>\x00]+', name) and '..' not in name else None

    for kind, rank in sorted(set(ranked_types)):
        if rank not in (1, 2):
            continue
        cfg = rules.get(kind, {})
        level = ('', 'VETERAN', 'ELITE')[rank]
        # Placed transports start empty. A gunner's first weapon overrides
        # zero-passenger artwork, which in turn overrides the base type.
        suffixes = []
        if cfg.get('GUNNER', '').lower() in ('yes', 'true', '1'):
            suffixes.append('.WEAPON1')
        if cfg.get('PASSENGERS', '').strip() not in ('', '0'):
            suffixes.append('.PASSENGERS0')
        suffixes.append('')
        groups = []
        for suffix in suffixes:
            shared = rules.get(cfg.get('INSIGNIATYPE'+suffix, '').strip().upper())
            groups.append((shared, '') if shared is not None else (cfg, suffix))

        def setting(key, ranked=True):
            for settings, suffix in groups:
                for ending in (('.'+level, '') if ranked else ('',)):
                    value = settings.get(key+suffix+ending, '').strip()
                    if value:
                        return value
            return ''

        custom = filename_for(setting('INSIGNIA'), '.shp')
        filename = custom if custom and resource(custom) else 'pips.shp'
        custom_palette = filename_for(setting('INSIGNIAPALETTE'), '.pal')
        palname = custom_palette if custom_palette and resource(custom_palette) else 'palette.pal'
        sequence = setting('INSIGNIAFRAMES', False).split(',')
        default = 0 if custom and resource(custom) else rank+(12 if res.version == 'ra2' else 13)
        frame = default
        for value in (setting('INSIGNIAFRAME'), sequence[rank] if rank < len(sequence) else ''):
            if re.fullmatch(r'\+?\d+', value.strip()):
                frame = int(value)
                break
        key = (filename, frame, palname)
        if key not in decoded:
            decoded[key] = None
            raw, colors = resource(filename), resource(palname)
            if not raw or not colors or len(colors) != 768:
                continue
            try:
                image = shp_frame(raw, frame, palette(colors))
                if image.getbbox():
                    png = BytesIO()
                    image.save(png, 'PNG')
                    decoded[key] = len(images)
                    images.append('data:image/png;base64,'+base64.b64encode(png.getvalue()).decode('ascii'))
            except (ValueError, IndexError, struct.error, OSError):
                pass  # One missing or invalid insignia must not invalidate the map.
        if decoded[key] is not None:
            by_type.setdefault(kind, {})[str(rank)] = decoded[key]
    return dict(images=images, byType=by_type)


def shape_names(image, art, letter, ext, building):
    from realmap_format import yes
    name = art.get('IMAGE', image).lower()
    names = []
    if building or yes(art.get('NEWTHEATER', 'no')):
        names.extend(name[:1]+char+name[2:]+'.shp' for char in (letter, 'g'))
    if yes(art.get('THEATER', 'no')):
        names.append(name+'.'+ext)
    names.append(name+'.shp')
    if building:
        names.extend(name[:1]+char+name[2:]+'.shp' for char in 'tanudl')
    return tuple(dict.fromkeys(names))


@lru_cache(maxsize=256)
def official_missing_building_part(version, building, slot, name, candidates):
    from realmap_format import yes
    from realmap_resources import THEATERS, official_artwork_index
    try:
        official, indexes = official_artwork_index(version)
        if official.get(building, {}).get(slot, '').upper() != name:
            return False
        art = official.get(name, {})
        names = shape_names(name, art, 't', 'tem', True)
        if candidates != names:
            return False
        if yes(art.get('THEATER', 'no')):
            image = art.get('IMAGE', name).lower()
            names += tuple(image+'.'+ext for _, ext, _ in THEATERS.values() if ext != 'tem')
        return not any(index.member(filename) for index in indexes for filename in names)
    except (OSError, ValueError, KeyError):
        return False  # Missing baseline evidence leaves an ordinary warning.


def deployed_voxel_type(category, cfg, image):
    """The supported Siege Chopper's alternate static model, not a type change.

    UnloadingClass also serves transports and SCHD's reverse transition. Only
    SCHP (including Image aliases) is eligible for this map-display shortcut.
    """
    from realmap_format import yes
    target = cfg.get('UNLOADINGCLASS', '').strip().upper()
    if category == 'UNITS' and image.upper() == 'SCHP' and yes(cfg.get('ISSIMPLEDEPLOYER', 'no')):
        return target if target not in ('', 'NONE', '<NONE>') else ''
    return ''


def deployment_mission(category, cfg, image, mission):
    eligible = category == 'INFANTRY' or deployed_voxel_type(category, cfg, image)
    return 'UNLOAD' if eligible and mission.strip().upper() == 'UNLOAD' else ''


def visual_foundation(art):
    """Art footprint for painter sorting only; never infer crate occupation.

    Ares custom foundations enumerate cells separately from their bounding box.
    Keep holes (and negative offsets) when sorting roofs and nearby aircraft.
    """
    from realmap_format import ini_integer
    name = art.get('FOUNDATION', '1x1')
    match = re.fullmatch(r'(\d+)x(\d+)', name, re.I)
    if match:
        w, h = (max(1, min(32, int(n))) for n in match.groups())
        return [(x, y) for x in range(w) for y in range(h)]
    if name.upper() == 'CUSTOM':
        w, h = (max(1, min(32, ini_integer(art.get('FOUNDATION.'+axis, '1')))) for axis in ('X', 'Y'))
        points = []
        for i in range(w*h):
            value = art.get('FOUNDATION.'+str(i))
            if value is None:
                break
            point = re.fullmatch(r'\s*(-?\d+)\s*,\s*(-?\d+)\s*', value)
            if point and all(abs(int(n)) <= 32 for n in point.groups()):
                points.append(tuple(map(int, point.groups())))
        return points or [(x, y) for x in range(w) for y in range(h)]
    return [(0, 0)]


def foundation_center(art):
    """Centre of the foundation cells, measured from the origin cell's rear corner."""
    cells = visual_foundation(art)
    return [.5 + sum(axis)/len(cells) for axis in zip(*cells)]


def shp_vehicle_facing(raw_facing, facings):
    # FA2SPHE LoadObjects rotates the SHP frame list left by Facings/8.
    # Infantry sequences and VXL orientation use different conventions.
    return (raw_facing*facings//256 + facings//8) % facings


def turret_offset(art, raw_facing, facings):
    """Project TurretOffset's forward/left/height leptons at the body facing."""
    values = [float(v.strip()) for v in art.get('TURRETOFFSET', '0,0,0').split(',')]
    forward, left, height = (values+[0, 0, 0])[:3]
    angle = (raw_facing*facings//256 / facings + .25)*math.tau
    scale = 30*math.sqrt(2)/256
    x, y = -forward*scale, left*scale
    x, y = x*math.cos(angle)-y*math.sin(angle), x*math.sin(angle)+y*math.cos(angle)
    # Stabilize exact pixel boundaries before integer truncation (e.g. 15-eps).
    return (int(round((x-y)/math.sqrt(2), 8)),
            int(round((x+y)/(2*math.sqrt(2))-height*scale*math.sqrt(3)/2, 8)))


@lru_cache(maxsize=1)
def missing_unit_marker():
    image = Image.new('RGBA', (16, 16), '#28ce55')
    ImageDraw.Draw(image).line((0, 0, 15, 15), fill='#ef2828', width=2)
    return dict(image=image, shadow=None, x=-8, y=-8, file='missing-unit', frame=0, palette=None)


class ObjectPainter:
    def __init__(self, res, theater, folder):
        from realmap_palette_lighting import LampField, value
        self.res, self.theater, self.folder = res, theater, folder
        self.lamps = LampField(LampField.sources(theater))
        self.height_lighting = bool(value(theater.get('mapLighting', {}), 'LEVEL', 0))
        self.rules = {**theater['effectiveRules']}
        for house, cfg in theater.get('mapHouses', {}).items():
            self.rules[house] = {**self.rules.get(house, {}), **cfg}
        self.art = res.art
        self.cache, self.files, self.palettes = {}, {}, {}
        self.cells = {}
        self.audit, self.missing, self.warnings = [], [], set()
        self.voxels = None
        self.voxel_error = None
        self.preset_painter = None
        ext, stem = theater['ext'], theater['stem']
        self.mixes = theater['tilemix']+['isogenmd.mix', 'isogen.mix', stem+'md.mix', stem+'.mix', ext+'.mix', 'conqmd.mix', 'conquer.mix',
                      'genermd.mix', 'generic.mix', 'cameomd.mix', 'cameo.mix', 'localmd.mix', 'local.mix', 'cachemd.mix', 'cache.mix']

    def get(self, name):
        name = name.lower()
        if name not in self.files:
            self.files[name] = self.res.get(self.mixes, name)
        return self.files[name]

    def art_for(self, kind):
        cfg = self.rules.get(kind.upper(), {})
        image = cfg.get('IMAGE', kind).upper()
        return cfg, image, self.art.get(image, {})

    @cached_property
    def infantry_flight_shadow(self):
        from realmap_sprites import shadow_frame
        try:
            raw = self.res.get(['cachemd.mix', 'cache.mix'], 'infshdw.shp')
            return shadow_frame(raw, 0, {}, {}, paired=True)
        except (ValueError, OSError, struct.error):
            return None

    def airborne_infantry_part(self, part):
        if part.get('shadowStatus') in ('NoShadow', 'Shadow=no'):
            return part
        if self.infantry_flight_shadow is None:
            return part
        mask, info = self.infantry_flight_shadow
        if mask is None:
            return part
        result = {**part, **info, 'shadow': mask, 'shadowSource': 'infshdw.shp'}
        result.update(shadowX=-(mask.width//2), shadowY=-(mask.height//2))
        return result

    def colors(self, art, house, default='unit', remap=True):
        from realmap_format import yes, ini_integer
        from realmap_sprites import palette
        name = art.get('PALETTE', default).lower().replace('~~~', self.theater['ext'])
        if yes(art.get('TERRAINPALETTE', 'no')):
            name, remap = 'iso', False
        if name in ('unit', 'iso'):
            name = self.theater.get('palettes', {}).get(name, name).lower()
        if not name.endswith('.pal'):
            name += self.theater['ext']+'.pal'
        color_name = self.rules.get(house, {}).get('COLOR', '')
        color = self.rules.get('COLORS', {}).get(color_name.upper())
        key = name, color if remap else None
        if key not in self.palettes:
            raw = self.res.get(['cachemd.mix', 'cache.mix'], name)
            colors = palette(raw)
            if remap and color:
                from realmap_voxel import simulation_pattern
                if simulation_pattern(color):
                    for i in range(16, 32):
                        colors[i] = (max(colors[i]), 0, 0)
                    self.palettes[key] = colors
                    return colors, name
                hsv = [ini_integer(v)/255 for v in color.split(',')[:3]]
                if len(hsv) == 3:
                    # Keep the palette's 16-step remap shading; house hue/saturation
                    # supplies the tint. This is a static, unlit preview palette.
                    for i in range(16, 32):
                        shade = max(colors[i])/255
                        colors[i] = tuple(round(v*255) for v in colorsys.hsv_to_rgb(hsv[0], hsv[1], min(1, hsv[2]*shade)))
            self.palettes[key] = colors
        return self.palettes[key], name

    def patterned(self, art, house, remap=True):
        from realmap_format import yes
        from realmap_voxel import simulation_pattern
        color_name = self.rules.get(house, {}).get('COLOR', '')
        color = self.rules.get('COLORS', {}).get(color_name.upper())
        return color if remap and not yes(art.get('TERRAINPALETTE', 'no')) and simulation_pattern(color) else None

    def voxel_brightness(self, obj):
        from realmap_palette_lighting import light_step
        cell = self.cells.get((obj.get('x'), obj.get('y')), {})
        return light_step(self.rules, self.theater.get('mapLighting', {}),
                          obj['category'], cell.get('level', 0), self.lamps.at(obj.get('x'), obj.get('y'))[0])

    def voxel_colors(self, art, obj):
        from realmap_palette_lighting import light_palette
        colors, name = self.colors(art, obj['house'])
        return light_palette(colors, self.voxel_brightness(obj)), name

    def shape(self, image, art, building=False):
        letter = self.theater.get('newTheaterChar') or dict(TEMPERATE='t', SNOW='a', URBAN='u', NEWURBAN='n', DESERT='d', LUNAR='l')[self.theater['name']]
        names = shape_names(image, art, letter, self.theater['ext'], building)
        for filename in names:
            try:
                return self.get(filename), filename
            except ValueError:
                pass
        if building:
            for filename in names:
                try:
                    raw = self.res.get(['isotemmd.mix','isotemp.mix','isosnomd.mix','isosnow.mix',
                        'isourbmd.mix','isourb.mix','isoubnmd.mix','isoubn.mix','isodesmd.mix','isodes.mix','isolunmd.mix','isolun.mix'], filename)
                    self.warnings.add('使用可用气候替代贴图：'+filename)
                    return raw, filename
                except ValueError:
                    pass
        raise MissingSprite('缺少贴图 '+ '/'.join(names))

    def building_part_warning(self, error, building, slot, name, art):
        version = getattr(self.res, 'version', None)
        if isinstance(error, MissingSprite) and version in ('ra2', 'yr'):
            candidates = shape_names(name, art, 't', 'tem', True)
            if official_missing_building_part(version, building, slot, name, candidates):
                return
        self.warnings.add(str(error))

    def shp(self, image, art, cfg, house, frame=0, building=False, dx=0, dy=0, remap=True, *, default_shadow=True, brightness=31, level=0, local=(0, 0, 0, 0), neutral_material=False):
        from realmap_sprites import shp_frame
        from realmap_format import yes
        from realmap_sprites import shadow_frame
        raw, filename = self.shape(image, art, building)
        count = struct.unpack_from('<4H', raw)[3]
        if not 0 <= frame < count:
            self.warnings.add(f'{filename} 帧 {frame} 越界，使用静态首帧')
            frame = 0
        # RA2/YR ignore the obsolete Remapable art flag. Stock tech buildings,
        # prism/gap towers and psychic tower bases explicitly set it to no but
        # still use house colors at indices 16..31. TerrainPalette remains
        # excluded by colors(); explicit caller opt-outs remain supported.
        colors, palname = self.colors(art, house, remap=remap)
        from realmap_palette_lighting import light_palette, terrain_gains, tint_palette
        if not neutral_material:
            if yes(art.get('TERRAINPALETTE', 'no')):
                colors = tint_palette(colors, terrain_gains(self.theater.get('mapLighting', {}), level, local))
            elif not yes(art.get('ANIMPALETTE', 'no')):
                colors = light_palette(colors, brightness)
        im = shp_frame(raw, frame, colors)
        pattern = self.patterned(art, house, remap)
        if pattern:
            import numpy as np
            from realmap_voxel import simulation_rgba
            indices = np.asarray(shp_frame(raw, frame, [(i, 0, 0) for i in range(256)]))[:, :, 0]
            rgba = simulation_rgba(np.array(im), indices, -(im.width//2)+dx, -(im.height//2)+dy, pattern)
            im = Image.fromarray(rgba)
        shadow, shadow_spec = shadow_frame(raw, frame, cfg, art, paired=True, default_shadow=default_shadow)
        opacity = max(0, min(255, round(255*(1-float(art.get('TRANSLUCENCY', '0'))/100))))
        if opacity < 255:
            im.putalpha(im.getchannel('A').point(lambda a: a*opacity//255))
        return dict(image=im, shadow=shadow, x=-(im.width//2)+dx, y=-(im.height//2)+dy,
                    file=filename, frame=frame, palette=palname, **shadow_spec)

    def placement_slope(self, obj):
        if obj['type'] != 'MTNK' or not obj.get('house', '').startswith('CRATE_ATLAS_SIMULATION'):
            return 0
        from realmap_bridges import elevated
        cell = self.cells.get((obj.get('x'), obj.get('y')), {})
        return 0 if obj.get('aboveGround') and elevated(cell) else cell.get('slope', 0)

    def close(self):
        if self.voxels is not None:
            self.voxels.close()
        if self.preset_painter is not None:
            self.preset_painter.close()
            self.preset_painter = None

    def preset_parts(self, obj):
        # Art, palette and unit rules come from the bundled game. The scene
        # still supplies elevation, lighting and the editor's region tint.
        if self.preset_painter is None:
            from realmap_resources import resources
            stock = resources('yr')
            theater = dict(stock.theater('TEMPERATE'), effectiveRules=stock.rules,
                           mapLighting=self.theater.get('mapLighting', {}))
            self.preset_painter = ObjectPainter(stock, theater, self.folder)
            self.preset_painter.rules['COLORS'] = dict(stock.rules.get('COLORS', {}))
        painter = self.preset_painter
        painter.cells = self.cells
        painter.lamps = self.lamps
        house = obj['house']
        color = self.rules.get(house, {}).get('COLOR', '')
        pattern = self.rules.get('COLORS', {}).get(color.upper(), 'stripe-3-yellow-black-fixed')
        painter.rules[house] = {'COLOR': house}
        painter.rules['COLORS'][house] = pattern
        return painter.parts(dict(obj, presetUnit=False))

    def parts(self, obj):
        from functools import partial
        from realmap_format import yes, ini_integer
        if obj.get('presetUnit'):
            return self.preset_parts(obj)
        if obj['type'] in self.theater.get('missingUnitTypes', getattr(self.res, 'missing_units', ())) and obj['category'] in ('INFANTRY', 'UNITS', 'AIRCRAFT'):
            return [missing_unit_marker()]
        cfg, image, art = self.art_for(obj['type'])
        if image in ('NONE', '<NONE>') or yes(cfg.get('INVISIBLEINGAME', 'no')):
            return []
        house, category = obj['house'], obj['category']
        key = obj['type'], house, category, obj['facing'], obj['health'], obj['mission'], tuple(obj['upgrades'])
        brightness = self.voxel_brightness(obj)
        level = self.cells.get((obj.get('x'), obj.get('y')), {}).get('level', 0) if self.height_lighting else 0
        local = self.lamps.at(obj.get('x'), obj.get('y')) if category == 'STRUCTURES' or yes(art.get('TERRAINPALETTE', 'no')) else (0, 0, 0, 0)
        key += (brightness, level, self.placement_slope(obj), local)
        if key in self.cache:
            return self.cache[key]
        shp = partial(self.shp, brightness=brightness, level=level, local=local)
        parts = []
        if category == 'STRUCTURES':
            if obj['health'] == 0:
                # CellClass's rubble-overlay draw uses the terrain conversion,
                # not the former owner's unit palette (YR 47F6A0 / 45F170).
                # A named Rubble SHP uses frame 0; otherwise the body uses 3.
                if not yes(cfg.get('LEAVERUBBLE', 'no')):
                    return []
                rubble = art.get('RUBBLE', image).upper()
                rubble_art = {**art, 'TERRAINPALETTE': 'yes', 'IMAGE': rubble}
                frame = 0 if art.get('RUBBLE') else 3
                raw, _ = self.shape(rubble, rubble_art, True)
                if struct.unpack_from('<4H', raw)[3] // 2 <= frame:
                    return []
                parts = [shp(rubble, rubble_art, cfg, '', frame, True, dy=-15, remap=False)]
                self.cache[key] = parts
                return parts
            damaged = obj['health'] < 128
            frame = ini_integer(art.get('LOOPSTART', '0')) + int(damaged)
            if art.get('BIBSHAPE'):
                bid = art['BIBSHAPE'].upper()
                bib = self.art.get(bid, {})
                try:
                    parts.append(shp(bid, bib, cfg, house, building=True, dy=-15))
                except ValueError as error:
                    self.building_part_warning(error, image, 'BIBSHAPE', bid, bib)
            parts.append(shp(image, art, cfg, house, frame, True, dy=-15))
            # SuperAnim / Two / Three / Four are mutually exclusive charge
            # states, not four layers. Show the ready static state when one
            # exists, otherwise the ordinary idle state; never stack opening
            # and closing transitions onto it. This is a preview, not a timer.
            super_slot = 'SUPERANIMTHREE' if art.get('SUPERANIMTHREE', '').upper() not in ('', 'NONE', '<NONE>') else 'SUPERANIM'
            for k in ('IDLEANIM', 'ACTIVEANIM', 'ACTIVEANIMTWO', 'ACTIVEANIMTHREE', 'ACTIVEANIMFOUR', super_slot):
                animation_key = k+'DAMAGED' if damaged and art.get(k+'DAMAGED') else k
                aid = art.get(animation_key, '').upper()
                if not aid or obj['health'] == 0:
                    continue
                a = self.art.get(aid, {})
                if aid in ('NONE', '<NONE>') or a.get('IMAGE', '').upper() in ('NONE', '<NONE>'):
                    continue
                try:
                    part = shp(aid, a, cfg, house, ini_integer(a.get('LOOPSTART', a.get('START', '0'))), True,
                        ini_integer(art.get(k+'X', '0'))+ini_integer(a.get('XDRAWOFFSET', '0')),
                        -15+ini_integer(art.get(k+'Y', '0'))+ini_integer(a.get('YDRAWOFFSET', '0')), default_shadow=False)
                    part.update(animationSlot=k, animationType=aid)
                    parts.append(part)
                except ValueError as error:
                    self.building_part_warning(error, image, animation_key, aid, a)
            if yes(cfg.get('TURRET', 'no')) and cfg.get('TURRETANIM'):
                turret = cfg['TURRETANIM'].upper()
                if yes(cfg.get('TURRETANIMISVOXEL', 'no')):
                    try:
                        parts += self.voxel_parts(obj, cfg, image, art, turret=turret)
                    except (ValueError, OSError) as error:
                        self.warnings.add(obj['type']+' 炮塔：'+str(error))
                else:
                    a = self.art.get(turret, {})
                    facings = max(1, ini_integer(a.get('FACINGS', '32')))
                    facing = (facings+7*facings//8-obj['facing']*facings//256) % facings
                    parts.append(shp(turret, a, cfg, house, ini_integer(a.get('LOOPSTART', '0'))+facing*max(1,ini_integer(cfg.get('TURRETANIM.IDLEFRAMES','1'))), True,
                        ini_integer(cfg.get('TURRETANIMX', '0')), -15+ini_integer(cfg.get('TURRETANIMY', '0'))))
            for upgrade in obj['upgrades']:
                if upgrade.upper() in ('NONE', '<NONE>', '0', ''):
                    continue
                _, uid, ua = self.art_for(upgrade.upper())
                try:
                    parts.append(shp(uid, ua, cfg, house, building=True, dy=-15, default_shadow=False))
                except ValueError as error:
                    self.warnings.add(str(error))
        elif category == 'INFANTRY':
            if yes(cfg.get('ALTERNATEARCTICART', 'no')) and self.theater['name'] == 'SNOW':
                image += 'A'
                art = self.art.get(image, art)
            seq = self.art.get(art.get('SEQUENCE', '').upper(), {})
            seqkey = 'DEPLOYED' if deployment_mission(category, cfg, image, obj['mission']) and 'DEPLOYED' in seq else 'GUARD'
            f = [ini_integer(v) for v in seq.get(seqkey, '0,1,1').split(',')]
            frame = f[0] + ((7-obj['facing']//32) % 8)*(f[2] if len(f)>2 else 1)
            part = shp(image, art, cfg, house, frame)
            if yes(cfg.get('JUMPJET', 'no')) and yes(cfg.get('BALLOONHOVER', 'no')):
                part = self.airborne_infantry_part(part)
            parts.append(part)
        elif yes(art.get('VOXEL', 'no')):
            if deployment_mission(category, cfg, image, obj['mission']):
                target = deployed_voxel_type(category, cfg, image)
                _, deployed_image, deployed_art = self.art_for(target)
                if yes(deployed_art.get('VOXEL', 'no')):
                    # The deployed body, turret and ShadowIndex belong to the
                    # alternate art; ownership, lighting and occupancy remain
                    # those of the original map object.
                    image, art = deployed_image, deployed_art
            parts = self.voxel_parts(obj, cfg, image, art)
        else:
            facings = max(1, ini_integer(art.get('FACINGS', '8')))
            facing = shp_vehicle_facing(obj['facing'], facings)
            standing = 'STANDINGFRAMES' in art
            frame = ini_integer(art.get('STARTSTANDFRAME' if standing else 'STARTWALKFRAME', '0'))
            frame += facing*max(1, ini_integer(art.get('STANDINGFRAMES' if standing else 'WALKFRAMES', '1')))
            parts.append(shp(image, art, cfg, house, frame))
            if yes(cfg.get('TURRET', 'no')):
                # SHP turrets have 32 directions: a separate <image>tur.shp,
                # or frames immediately after Facings*WalkFrames in the body.
                # StartWalkFrame is deliberately NOT part of the turret base.
                turret = art.get('IMAGE', image)+'tur'
                turret_art = {**art, 'IMAGE': turret}
                turret_frame = shp_vehicle_facing(obj['facing'], 32)
                try:
                    raw, _ = self.shape(turret, turret_art)
                except ValueError:
                    turret, turret_art = image, art
                    raw, _ = self.shape(image, art)
                    turret_frame += facings*max(1, ini_integer(art.get('WALKFRAMES', '1')))
                try:
                    if turret_frame >= struct.unpack_from('<4H', raw)[3]:
                        raise ValueError('SHP 炮塔帧越界：'+turret)
                    dx, dy = turret_offset(art, obj['facing'], facings)
                    part = shp(turret, turret_art, cfg, house, turret_frame, dx=dx, dy=dy)
                    if not yes(art.get('USETURRETSHADOW', 'no')):
                        part['shadow'] = None
                        part.update(shadowStatus='UseTurretShadow=no', shadowPixels=0)
                    parts.append(part)
                except (ValueError, struct.error) as error:
                    self.warnings.add(obj['type']+' 炮塔：'+str(error))
        self.cache[key] = parts
        return parts

    def voxel_parts(self, obj, cfg, image, art, turret=None):
        from realmap_voxel import VoxelRenderer
        from realmap_voxel_lighting import MODEL
        from realmap_voxel_shadow import MODEL as SHADOW_MODEL, shadow_sections
        from realmap_format import yes, ini_integer
        if self.voxel_error:
            raise ValueError(self.voxel_error)
        if self.voxels is None:
            try:
                self.voxels = VoxelRenderer(self.folder, self.get('voxels.vpl'))
            except (ValueError, OSError) as error:
                self.voxel_error = str(error)
                raise
        colors, palname = self.voxel_colors(art, obj)
        offset = [ini_integer(v) for v in art.get('TURRETOFFSET', '0,0,0').split(',')]
        offset = (offset+[0,0,0])[:3]
        names = [(image, [0,0,0], 0)]
        if turret:
            barrel = cfg.get('VOXELBARRELFILE', turret[:-3]+'barl' if turret.lower().endswith('tur') else obj['type']+'barl')
            fire_angle = ini_integer(cfg.get('FIREANGLE', '10'))
            names = [(turret, [0,0,0], 0 if 'tur' in turret.lower() else fire_angle), (barrel, [0,0,0], fire_angle)]
        if turret is None and yes(cfg.get('TURRET', 'no')):
            names += [(image+'tur', offset, 0), (image+'barl', offset, ini_integer(cfg.get('FIREANGLE', '10')))]
        parts = []
        for i, (name, offsets, angle) in enumerate(names):
            try:
                vxl, hva = self.get(name+'.vxl'), self.get(name+'.hva')
            except ValueError:
                if i == 0:
                    raise
                continue  # Several stock turrets have no separate barrel.
            facing = (obj['facing']//8-8) % 32
            if turret:
                facing = (obj['facing']//8-8) % 32
            from realmap_sprites import casts_shadow
            casts = casts_shadow(cfg, art)
            # Vehicle turrets/barrels are not separate casters by default.
            if turret or i > 0:
                casts = False  # UseTurretShadow applies to SHP turrets, not VXL.
            shadow_section = shadow_sections(art) if casts else None
            shadow_scale = .5 if yes(cfg.get('CONSIDEREDAIRCRAFT', 'no')) else 1.0
            dx = ini_integer(cfg.get('TURRETANIMX', '0')) if turret else 0
            dy = ini_integer(cfg.get('TURRETANIMY', '0'))-15 if turret else 0
            pattern = self.patterned(art, obj['house'])
            im, shadow, x, y, sx, sy = self.voxels.draw(vxl, hva, facing, offsets, angle, colors,
                shadow_section=shadow_section, shadow_scale=shadow_scale, slope=self.placement_slope(obj),
                remap_origin=(dx,dy) if pattern else None, remap_pattern=pattern)
            parts.append(dict(image=im, shadow=shadow,
                x=x+dx, y=y+dy, shadowX=sx+dx, shadowY=sy+dy, file=name.lower()+'.vxl', frame=facing, palette=palname,
                lighting=MODEL, paletteLightStep=self.voxel_brightness(obj),
                shadowModel=SHADOW_MODEL, shadowSection=shadow_section, shadowScale=shadow_scale,
                shadowPixels=sum(shadow.histogram()[1:]) if shadow is not None else 0))
        barrel_in_front = 32 <= obj['facing'] < 160 or yes(art.get('BARRELOVERTURRET', 'no'))
        if not barrel_in_front and len(parts) >= (2 if turret else 3):
            parts[-2], parts[-1] = parts[-1], parts[-2]
        return parts

    def prepare(self, cells, origin, *, event_groups=None, progress=None):
        from realmap_bridges import elevated
        from realmap_format import yes
        self.cells = cells
        events, counts = [], Counter()
        hidden = []
        roofs = {}
        empty_foundations = set(self.theater.get('emptyFoundationObjectIds', []))
        overlays = self.theater.get('overlayStructureIds', ())
        for obj in self.theater.get('mapObjects', []):
            if obj['category'] != 'STRUCTURES' or obj['health'] == 0 or obj['id'] in empty_foundations or obj['id'] in overlays:
                continue
            cfg, image, art = self.art_for(obj['type'])
            if image in ('NONE', '<NONE>') or yes(cfg.get('INVISIBLEINGAME', 'no')):
                continue
            footprint = visual_foundation(art)
            front = max(dx+dy for dx, dy in footprint)
            for dx, dy in footprint:
                p = obj['x']+dx, obj['y']+dy
                roofs[p] = max(roofs.get(p, 0), obj['x']+obj['y']+front+.8)
        for number,obj in enumerate(self.theater.get('mapObjects', []),1):
            if progress and (number==1 or number%8==0):progress(number,len(self.theater['mapObjects']))
            if obj['id'] in overlays:
                hidden.append(dict(id=obj['id'], type=obj['type'], reason='converted-to-overlay'))
                continue
            if obj['id'] in empty_foundations:
                hidden.append(dict(id=obj['id'], type=obj['type'], reason='registered-empty-foundation'))
                self.audit.append({**obj, 'parts': [], 'loadState': 'registered-empty-foundation'})
                continue
            c = cells.get((obj['x'], obj['y']))
            if c is None:
                continue
            try:
                parts = self.parts(obj)
                if not parts:
                    invisible = yes(self.rules.get(obj['type'], {}).get('INVISIBLEINGAME', 'no'))
                    hidden.append(dict(id=obj['id'],type=obj['type'],reason='InvisibleInGame=yes' if invisible else 'Image=None'))
                    continue
                cfg, aid, art = self.art_for(obj['type'])
                x = 30*(obj['x']-obj['y'])+origin[0]
                y = 15*(obj['x']+obj['y']-c['level'])+origin[1]
                # OnBridge is a request in the map record, not an absolute Z.
                # Imported maps commonly leave it set (including -1) on land.
                on_deck = bool(obj.get('aboveGround') and elevated(c))
                if on_deck:
                    y -= 60
                depth = obj['x']+obj['y']+.6
                if obj['category'] == 'INFANTRY':
                    dx, dy = {2:(15,0), 3:(-15,0), 4:(0,7)}.get(obj['subcell'], (0,0))
                    x += dx; y += dy; depth += dy/15
                foreground = ()
                if obj['category'] == 'STRUCTURES':
                    # Flat rubble stays below every mobile object within its
                    # foundation, including the unit at its rear anchor cell.
                    if obj['health'] == 0:
                        depth = obj['x']+obj['y']+.2
                    else:
                        footprint = visual_foundation(art)
                        front = max(dx+dy for dx, dy in footprint)
                        depth += front
                        # The front tip sorts the whole building late. A tree can
                        # already be in front of a nearer side of the foundation.
                        edge = {}
                        for dx, dy in footprint:
                            if dx-dy not in edge or dx+dy > sum(edge[dx-dy]):
                                edge[dx-dy] = dx, dy
                        foreground = tuple((obj['x']+dx+k, obj['y']+dy+k)
                            for dx, dy in edge.values() for k in range(1, (front-dx-dy)//2+1))
                elif obj['category'] in ('UNITS', 'INFANTRY', 'AIRCRAFT'):
                    # Parked or docking units stay above the building at their cell.
                    depth = max(depth, roofs.get((obj['x'], obj['y']), depth))
                group = [] if event_groups is not None else None
                for part in parts:
                    if foreground:
                        part = dict(part, foreground=foreground)
                    event = (depth, obj['x'], x, y, c['level']+(4 if on_deck else 0), part)
                    events.append(event)
                    if event_groups is not None:
                        group.append(event)
                if event_groups is not None:
                    event_groups[obj['id']] = group
                self.audit.append({**obj, 'renderAnchor': [x, y], 'renderDepth': depth,
                    'onBridgeDeck': on_deck,
                    'parts': [{k:v for k,v in part.items() if k not in ('image','shadow')} for part in parts]})
                counts[obj['category']] += 1
            except (ValueError, OSError, IndexError, struct.error) as error:
                self.missing.append(dict(id=obj['id'], type=obj['type'], reason=str(error)))
        return sorted(events, key=lambda e:e[:2]), dict(total=sum(counts.values()), categories=dict(counts),
            requested=len(self.theater.get('mapObjects', [])), missing=self.missing,
            hidden=hidden, warnings=sorted(self.warnings), records=self.audit)
