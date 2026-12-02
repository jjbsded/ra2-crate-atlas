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


class PreviewBatch:
    """Share source validation, palettes and the voxel worker for one group of ghosts."""

    def __init__(self, report, path):
        from map_results import resource_context
        self.report, self.path = report, path
        self.res, self.theater = resource_context(report, path)
        self.rules = self.theater['effectiveRules']
        self.categories = {}
        self.overlays = {v.upper() for v in self.rules.get('OVERLAYTYPES', {}).values()}
        self.terrain_types = {v.upper() for v in self.rules.get('TERRAINTYPES', {}).values()}
        for section, registry in [('UNITS','VEHICLETYPES'), ('INFANTRY','INFANTRYTYPES'),
                                  ('AIRCRAFT','AIRCRAFTTYPES'), ('STRUCTURES','BUILDINGTYPES')]:
            for kind in self.rules.get(registry, {}).values():
                self.categories.setdefault(kind.upper(), section)
        self.content = None
        self.painters = {}

    def close(self):
        for painter in self.painters.values():
            painter.close()

    def painter(self, color, neutral):
        from realmap_objects import ObjectPainter
        key = (color, neutral)
        if key not in self.painters:
            rules = dict(self.rules)
            rules['CRATE_ATLAS_SIMULATION'] = {'COLOR':'CRATE_ATLAS_SIMULATION_COLOR'}
            pattern = 'stripe-3-region-'+color if color else 'stripe-3-yellow-black-fixed'
            rules['COLORS'] = {**rules.get('COLORS', {}), 'CRATE_ATLAS_SIMULATION_COLOR':pattern}
            theater = dict(self.theater, effectiveRules=rules)
            if neutral:
                theater.update(mapLighting={}, sceneLighting={})
            self.painters[key] = ObjectPainter(self.res, theater, self.path.parent)
        return self.painters[key]

    def render(self, kind, level, color='', *, frame=0, rubble=False, slope=0, facing=64, object_id='', overlay_only=False, named=False, neutral=False):
        if not isinstance(kind, str) or not re.fullmatch(r'[a-zA-Z0-9_-]+',kind):
            raise ValueError('无效对象类型')
        if not isinstance(object_id, str) or not isinstance(neutral, bool) or any(type(n) is not int for n in (level, frame, slope, facing)):
            raise ValueError('无效预览参数')
        if not 0 <= slope <= 20 or not 0 <= facing <= 255:
            raise ValueError('无效坡型或方向')
        if not 0 <= level <= 30:
            raise ValueError('无效地形高度')
        if not 0 <= frame <= 255:
            raise ValueError('无效贴图帧')
        if color and not re.fullmatch(r'[0-9a-f]{6}', color):
            raise ValueError('Invalid simulation region color')
        res, theater, rules = self.res, self.theater, self.rules
        category = self.categories.get(kind)
        record = None
        if object_id:
            from map_results import source_bytes, source_ini
            from realmap_parser import object_records
            if self.content is None:
                self.content = source_ini(source_bytes(self.report, self.path), self.report['metadata']['version'] in ('directory', 'shikong'))
            section, _, key = object_id.partition('/')
            line = self.content.get(section, {}).get(key)
            records = object_records({section: {key: line}}) if line else []
            if not records or records[0]['type'] != kind:
                raise ValueError('无效对象类型')
            record = records[0]
            category = record['category']
        from realmap_simulation import PRESET_UNITS
        preset = not (object_id or named or overlay_only or rubble) and kind in PRESET_UNITS
        if preset:
            category = 'UNITS'
        if kind not in rules and record is None and not preset:
            raise ValueError('对象定义不存在')
        if category is None or overlay_only:
            from realmap_format import yes
            from realmap_palette_lighting import terrain_gains, tint_palette
            from realmap_sprites import shp_frame, sprite_spec
            overlay = kind in self.overlays
            terrain = kind in self.terrain_types
            if (overlay or terrain and not overlay_only) and not color and not rubble:
                raw, colors, offset, _ = sprite_spec(kind, overlay, frame, res, theater)
                if not neutral:
                    colors = tint_palette(colors, terrain_gains(theater['mapLighting'], level), emissive=True)
                image = shp_frame(raw, frame, colors)
                if overlay and not overlay_only and yes(rules[kind].get('TIBERIUM', 'no')):
                    image = green_ore(image)
                return encode(image, -(image.width//2), -(image.height//2)+offset)
            raise ValueError('未支持的放置对象')
        if color and category != 'STRUCTURES' and kind not in ('E2', 'MTNK', 'HYD', 'YHVR'):
            raise ValueError('Invalid simulation region color')
        painter = self.painter(color, neutral)
        if record:
            house = record['house']
            painter.rules[house] = {**rules.get(house, {}), **self.content.get(house, {})}
        painter.cells = {(0,0): {'level':level,'slope':slope}}
        obj = record or dict(type=kind, category=category, facing=facing,
                             health=0 if rubble and category=='STRUCTURES' else 256,
                             house='Neutral' if named else 'CRATE_ATLAS_SIMULATION', mission='Guard', upgrades=[])
        if rubble and category == 'STRUCTURES':
            obj = dict(obj, health=0)
        parts = painter.parts(dict(obj, x=0, y=0, presetUnit=preset))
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


def preview(report, path, kind, level, color='', **options):
    batch = PreviewBatch(report, path)
    try:
        return batch.render(kind, level, color, **options)
    finally:
        batch.close()


def preview_group(payload):
    from map_results import load_report, result_path
    items = payload['items']
    if not isinstance(items, list) or not 1 <= len(items) <= 12:
        raise ValueError('无效预览数量')
    path = result_path(payload['result'])
    report, _ = load_report(path)
    batch = PreviewBatch(report, path)
    try:
        results = []
        for item in items:
            try:
                results.append(batch.render(**item))
            except (ValueError, OSError, KeyError, TypeError, IndexError) as error:
                results.append({'error': str(error)})
        return {'items': results}
    finally:
        batch.close()


def encode(image, x, y):
    stream = io.BytesIO()
    image.save(stream, 'PNG')
    return dict(x=x, y=y, inkBounds=image.getchannel('A').getbbox(),
                image='data:image/png;base64,'+base64.b64encode(stream.getvalue()).decode())
