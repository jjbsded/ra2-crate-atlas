"""Static map palette lighting, after VPL shading and owner remapping.

References: CNCMaps Map.LoadPalettes / Palette.QuantizeTsIntensity, revision
56712d7c9c5048afbfe9bddb01c0ec43f6fc008a. This is separate from normal lighting.
Stock ownable objects receive ambient/height intensity, not terrain RGB tint.
Local lamp contributions are accumulated per cell before palette conversion.
"""
import math
import re

MODEL = 'ra2-voxel-palette-light-v1'

# [Lighting] in both editions of 冰天雪地 (Heck Freezes Over), verified from
# the bundled catalog entry e09f4c92b4700d7adb61.
HECK_FREEZES_OVER = dict(AMBIENT=.8, GROUND=0, LEVEL=.028, RED=.87, GREEN=1, BLUE=1.1)


def active_lighting(lighting, use_map_lighting=True):
    return lighting if use_map_lighting else HECK_FREEZES_OVER


def configure(theater, metadata, use_map_lighting):
    theater['useMapLighting'] = use_map_lighting
    if not use_map_lighting:
        metadata['useMapLighting'] = False
        theater['mapLighting'] = active_lighting(theater.get('mapLighting', {}), False)


_DECIMAL_PREFIX = re.compile(r'[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?')


def number(raw, default):
    if isinstance(raw, (int, float)):
        return raw if math.isfinite(raw) else default
    if not isinstance(raw, str):
        return default
    # YR 1.001 reads lighting decimals with sscanf("%f"), then checks for '%'.
    # Stock INBLULMP.LightGreenTint=0,01 therefore contributes zero green.
    token = raw.partition(';')[0].lstrip()
    prefix = _DECIMAL_PREFIX.match(token)
    if prefix is None:
        return default
    result = float(prefix[0])
    if '%' in token:
        result *= .01
    return result if math.isfinite(result) else default


def value(section, key, default):
    return number(section.get(key), default)


def voxel_object(category, cfg, art):
    from realmap_format import yes
    return (category in ('UNITS', 'AIRCRAFT') and yes(art.get('VOXEL', 'no'))
            or category == 'STRUCTURES' and yes(cfg.get('TURRET', 'no'))
            and bool(cfg.get('TURRETANIM')) and yes(cfg.get('TURRETANIMISVOXEL', 'no')))


def intensity_at(rules, lighting, category, level):
    extra_key = {'UNITS': 'EXTRAUNITLIGHT', 'AIRCRAFT': 'EXTRAAIRCRAFTLIGHT',
                 'INFANTRY': 'EXTRAINFANTRYLIGHT'}.get(category)
    extra = value(rules.get('AUDIOVISUAL', {}), extra_key, 0) if extra_key else 0
    return (value(lighting, 'AMBIENT', 1) - value(lighting, 'GROUND', 0)
            + value(lighting, 'LEVEL', 0) * level + extra)


def quantize(intensity):
    # Game LightConvert intensity row: 0..62, neutral row 31. Clamp before
    # integer arithmetic; arbitrary RGB exposure would miss these steps.
    brightness = int(max(0, min(2, intensity)) * 1000)
    shade = min(254, (261 * brightness) >> 11)
    return min(62, 127 * shade * 62 // 32258)


NO_LAMP = (0, 0, 0, 0)


class LampField:
    """LightSourceClass contributions in thousandths, indexed by 16-cell blocks."""

    @staticmethod
    def sources(theater):
        return ((theater.get('sceneLighting') or {}).get('lamps', ())
                if theater.get('useMapLighting', True) else ())

    def __init__(self, records):
        self.records = records
        self.blocks = {}
        for x, y, _level, visibility, *values in records:
            radius = int(number(visibility, 0))
            if radius <= 0:
                continue
            reach = radius / 256
            # INI values may be missing or carry a trailing comment.
            channels = tuple(int(number(v, 0)*1000+.1) for v in values)
            if not channels[0]:
                continue
            light = x, y, radius, channels
            for by in range(max(0, math.floor((y-reach)/16)), min(31, math.floor((y+reach)/16))+1):
                for bx in range(max(0, math.floor((x-reach)/16)), min(31, math.floor((x+reach)/16))+1):
                    self.blocks.setdefault((bx, by), []).append(light)

    def at(self, x, y):
        if not self.blocks or x is None or y is None:
            return NO_LAMP
        sources = self.blocks.get((x//16, y//16))
        if not sources:
            return NO_LAMP
        total = [0, 0, 0, 0]
        for sx, sy, radius, values in sources:
            distance = int(math.hypot(x-sx, y-sy)*256)
            if distance >= radius:
                continue
            weight = (radius-distance)*1000//radius
            for i, value in enumerate(values):
                total[i] += math.trunc(value*weight/1000)
        return tuple(v/1000 for v in total)


def light_step(rules, lighting, category, level=0, local_intensity=0):
    return quantize(intensity_at(rules, lighting, category, level) + local_intensity)


def terrain_gains(lighting, level, local=NO_LAMP):
    channels = tuple(max(0, min(2, value(lighting, key, 1) + tint))
                     for key, tint in zip(('RED', 'GREEN', 'BLUE'), local[1:]))
    strongest = max(channels)
    if strongest < .001:
        return (0, 0, 0)
    ambient = max(0, min(2, intensity_at({}, lighting, None, level) + local[0]))
    factor = quantize(ambient * strongest) / (31 * strongest)
    return tuple(factor * channel for channel in channels)


def tint_palette(colors, gains, *, emissive=False):
    if gains == (1, 1, 1):
        return colors
    return [tuple(min(255, int(c * gain + 1e-9)) for c, gain in zip(rgb, gains))
            if i and (not emissive or not 240 <= i <= 254) else rgb for i, rgb in enumerate(colors)]


def light_palette(colors, step):
    if step == 31:
        return colors
    # The object's 240..254 special/emissive entries bypass LightConvert.
    # Index zero remains transparent; alpha and shadows are handled elsewhere.
    return [tuple(min(255, c * step // 31) for c in rgb)
            if 0 < i < 240 or i == 255 else rgb for i, rgb in enumerate(colors)]
