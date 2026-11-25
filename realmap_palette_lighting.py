"""Static map palette lighting, after VPL shading and owner remapping.

References: CNCMaps Map.LoadPalettes / Palette.QuantizeTsIntensity, revision
56712d7c9c5048afbfe9bddb01c0ec43f6fc008a. This is separate from normal lighting.
Stock ownable objects receive ambient/height intensity, not terrain RGB tint.
Local lamps, weather transitions and engine extensions are not simulated.
"""
import math

MODEL = 'ra2-voxel-palette-light-v1'

# [Lighting] in both editions of 冰天雪地 (Heck Freezes Over), verified from
# the bundled catalog entry e09f4c92b4700d7adb61.
HECK_FREEZES_OVER = dict(AMBIENT=.8, GROUND=0, LEVEL=.028, RED=.87, GREEN=1, BLUE=1.1)


def active_lighting(lighting, use_map_lighting=True):
    return lighting if use_map_lighting else HECK_FREEZES_OVER


def configure(theater, metadata, use_map_lighting):
    if not use_map_lighting:
        metadata['useMapLighting'] = False
        theater['mapLighting'] = active_lighting(theater.get('mapLighting', {}), False)


def value(section, key, default):
    try:
        result = float(str(section.get(key, default)).split(';', 1)[0])
        return result if math.isfinite(result) else default
    except (TypeError, ValueError):
        return default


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


def light_step(rules, lighting, category, level=0):
    return quantize(intensity_at(rules, lighting, category, level))


def terrain_gains(lighting, level):
    channels = tuple(max(0, min(2, value(lighting, key, 1))) for key in ('RED', 'GREEN', 'BLUE'))
    strongest = max(channels)
    if strongest < .001:
        return (0, 0, 0)
    ambient = max(0, min(2, intensity_at({}, lighting, None, level)))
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
