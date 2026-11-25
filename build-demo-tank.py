"""Bake the teaching Rhino through the map renderer's native voxel pipeline."""
from pathlib import Path
import base64
import hashlib
import json
import tempfile

from PIL import Image
from realmap_objects import ObjectPainter
from realmap_render import VERSION
from realmap_resources import resources

ROOT = Path(__file__).resolve().parent


def render_assets(output):
    output.mkdir(parents=True, exist_ok=True)
    res = resources('ra2')
    theater = res.theater('TEMPERATE')
    theater['effectiveRules'] = {**res.rules, 'CRATE_DEMO': {'COLOR': 'DarkRed'}}
    obj = dict(type='HTNK', category='UNITS', x=0, y=0, facing=96,
               health=256, house='CRATE_DEMO', mission='Guard', upgrades=[])
    scratch = ROOT/'output'
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='crate-demo-tank-', dir=scratch) as folder:
        painter = ObjectPainter(res, theater, Path(folder))
        painter.cells = {(0, 0): {'level': 0}}
        try:
            parts = painter.parts(obj)
            assert parts and not painter.missing and not painter.warnings
            assert all(part['image'].getbbox() for part in parts)
            assert {part['file'] for part in parts} >= {'htnk.vxl', 'htnktur.vxl', 'htnkbarl.vxl'}
            anchor = (64, 73)
            layers = {name: Image.new('RGBA', (128, 128)) for name in ('body', 'turret', 'shadow')}
            for part in parts:
                name = 'body' if part['file'] == 'htnk.vxl' else 'turret'
                x, y = anchor[0]+part['x'], anchor[1]+part['y']
                assert x >= 0 and y >= 0 and x+part['image'].width <= 128 and y+part['image'].height <= 128
                layers[name].alpha_composite(part['image'], (x, y))
                if part['shadow'] is not None:
                    shadow = Image.new('RGBA', part['shadow'].size)
                    shadow.putalpha(part['shadow'])
                    sx, sy = anchor[0]+part['shadowX'], anchor[1]+part['shadowY']
                    assert sx >= 0 and sy >= 0 and sx+shadow.width <= 128 and sy+shadow.height <= 128
                    layers['shadow'].alpha_composite(shadow, (sx, sy))
            sources = [{key: value for key, value in part.items() if key not in ('image', 'shadow')}
                       | {'sha256': hashlib.sha256(painter.get(part['file'])).hexdigest(),
                          'hvaSha256': hashlib.sha256(painter.get(part['file'][:-4]+'.hva')).hexdigest()}
                       for part in parts]
            records = {}
            for name, image in layers.items():
                assert image.getbbox(), name
                filename = 'rhino_'+name+'.png'
                image.save(output/filename, optimize=True)
                records['rhino_'+name] = dict(file='assets/'+filename, width=128, height=128,
                    anchor=list(anchor), source='htnk.vxl + htnktur.vxl + htnkbarl.vxl',
                    facing=12, gameFacing=obj['facing'], nativeScale=True, palette='unittem.pal',
                    remapColor='DarkRed', rendererVersion=VERSION, lighting=parts[0]['lighting'],
                    paletteLightStep=parts[0]['paletteLightStep'], shadowModel=parts[0]['shadowModel'],
                    parts=sources)
            return records
        finally:
            if painter.voxels:
                painter.voxels.close()


def main():
    path = ROOT/'asset-data.js'
    data = json.loads(path.read_text('utf8').split('globalThis.CrateAssetData =', 1)[1].strip().removesuffix(';'))
    output = ROOT/'assets'
    records = render_assets(output)
    for name, record in records.items():
        data[name] = {**record, 'data': 'data:image/png;base64,'+base64.b64encode((ROOT/record['file']).read_bytes()).decode()}
    path.write_text('/* Generated from local game data; tank uses ObjectPainter native voxel rendering. */\n'
                    'globalThis.CrateAssetData ='+json.dumps(data, ensure_ascii=False)+';\n', 'utf8')
    manifest_path = output/'manifest.json'
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text('utf8'))
        manifest['assets'].update(records)
        manifest['rhino'] = 'Native map renderer, 128px shared canvas, facing 12/32, DarkRed owner palette and ground shadow.'
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2)+'\n', 'utf8')
    print('Updated Rhino body, turret and ground shadow with renderer', VERSION)


if __name__ == '__main__':
    main()
