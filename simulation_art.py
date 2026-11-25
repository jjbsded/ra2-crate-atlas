"""Small placement previews from the same native painter as the final map."""
import base64
import io
import re
from PIL import Image

def green_ore(image):
    import numpy as np
    pixels=np.array(image);v=pixels[:,:,:3].max(axis=2).astype(np.uint16)
    pixels[:,:,0]=v*35//255;pixels[:,:,1]=v;pixels[:,:,2]=v*70//255
    return Image.fromarray(pixels)


def preview(report, path, kind, level, color='', *, frame=0, rubble=False, slope=0, facing=64, object_id='', overlay_only=False, named=False):
    from map_results import resource_context
    from realmap_objects import ObjectPainter
    if not isinstance(kind, str) or not re.fullmatch(r'[a-zA-Z0-9_-]+',kind):
        raise ValueError('无效对象类型')
    if not 0 <= slope <= 20 or not 0 <= facing <= 255:
        raise ValueError('无效坡型或方向')
    if not 0 <= level <= 30:
        raise ValueError('无效地形高度')
    if not 0 <= frame <= 255:
        raise ValueError('无效贴图帧')
    if color and not re.fullmatch(r'[0-9a-f]{6}', color):
        raise ValueError('Invalid simulation region color')
    res, theater = resource_context(report, path)
    rules = dict(theater['effectiveRules'])
    if kind not in rules:
        raise ValueError('对象定义不存在')
    category = next((section for section, registry in [('UNITS','VEHICLETYPES'), ('INFANTRY','INFANTRYTYPES'), ('AIRCRAFT','AIRCRAFTTYPES'), ('STRUCTURES','BUILDINGTYPES')]
                     if kind in (v.upper() for v in rules.get(registry, {}).values())), None)
    record = None
    if object_id:
        from map_results import source_bytes, source_ini
        from realmap_parser import object_records
        section, _, key = object_id.partition('/')
        content = source_ini(source_bytes(report, path), report['metadata']['version'] in ('directory', 'shikong'))
        line = content.get(section, {}).get(key)
        records = object_records({section: {key: line}}) if line else []
        if not records or records[0]['type'] != kind:
            raise ValueError('无效对象类型')
        record = records[0]
        category = record['category']
        theater['mapHouses'] = {record['house']: content.get(record['house'], {})}
    if category is None or overlay_only:
        from realmap_format import yes
        from realmap_palette_lighting import terrain_gains, tint_palette
        from realmap_sprites import shp_frame, sprite_spec
        overlay = kind in (v.upper() for v in rules.get('OVERLAYTYPES', {}).values())
        terrain = kind in (v.upper() for v in rules.get('TERRAINTYPES', {}).values())
        if (overlay or terrain and not overlay_only) and not color and not rubble:
            raw, colors, offset, _ = sprite_spec(kind, overlay, frame, res, theater)
            gains = terrain_gains(theater['mapLighting'], level)
            image = shp_frame(raw, frame, tint_palette(colors, gains, emissive=True))
            if overlay and not overlay_only and yes(rules[kind].get('TIBERIUM', 'no')):
                image = green_ore(image)
            return encode(image, -(image.width//2), -(image.height//2)+offset)
        raise ValueError('未支持的放置对象')
    if color and category != 'STRUCTURES' and kind not in ('E2', 'MTNK', 'HYD', 'YHVR'):
        raise ValueError('Invalid simulation region color')
    rules['CRATE_ATLAS_SIMULATION'] = {'COLOR':'CRATE_ATLAS_SIMULATION_COLOR'}
    pattern = 'stripe-3-region-'+color if color else 'stripe-3-yellow-black-fixed'
    rules['COLORS'] = {**rules.get('COLORS', {}), 'CRATE_ATLAS_SIMULATION_COLOR':pattern}
    theater['effectiveRules'] = rules
    painter = ObjectPainter(res, theater, path.parent)
    painter.cells = {(0,0): {'level':level,'slope':slope}}
    try:
        obj = record or dict(type=kind, category=category, facing=facing,
                             health=0 if rubble and category=='STRUCTURES' else 256,
                             house='Neutral' if named else 'CRATE_ATLAS_SIMULATION', mission='Guard', upgrades=[])
        if rubble and category == 'STRUCTURES':
            obj = dict(obj, health=0)
        parts = painter.parts(dict(obj, x=0, y=0))
        parts = [p for p in parts if p['image'].getbbox()]
        if not parts:
            raise ValueError('该对象没有可显示的素材')
        x, y = min(p['x'] for p in parts), min(p['y'] for p in parts)
        w = max(p['x']+p['image'].width for p in parts)-x
        h = max(p['y']+p['image'].height for p in parts)-y
        image = Image.new('RGBA', (w,h))
        for part in parts:
            image.alpha_composite(part['image'], (part['x']-x,part['y']-y))
        return encode(image, x, y)
    finally:
        if painter.voxels:
            painter.voxels.close()


def encode(image, x, y):
    stream = io.BytesIO()
    image.save(stream, 'PNG')
    return dict(x=x, y=y, image='data:image/png;base64,'+base64.b64encode(stream.getvalue()).decode())
