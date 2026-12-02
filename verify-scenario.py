"""Exercise bounds, opening-only explosions, and matching Full/Toy light records."""
from pathlib import Path
import json
import subprocess
from tempfile import TemporaryDirectory

from official_maps import select
from realmap_format import ini
from realmap_parser import clipped_rect
from realmap_resources import resources
from realmap_scenario import lighting_input, range_bytes, view_ranges

ROOT = Path(__file__).resolve().parent


def compare_lights(m, rules):
    points = {tuple(map(int, row.split(',')[3:5])): {'level': 2} for row in m['STRUCTURES'].values()}
    merged = {k: {**v, **m.get(k, {})} for k, v in rules.items()}
    full = lighting_input(m, merged, points)
    js = """const [map,rules,points]=JSON.parse(require('fs').readFileSync(0,'utf8'));
const result=require('./toy-live/scenario.js').lighting(map,rules,(x,y)=>points[x+','+y]);
process.stdout.write(JSON.stringify(result));"""
    packet = [m, merged, {f'{x},{y}': cell for (x,y),cell in points.items()}]
    toy = json.loads(subprocess.check_output(['node','-e',js],input=json.dumps(packet).encode(),cwd=ROOT))
    assert full == toy
    return full


def check_stored_range():
    from map_storage import write_report, read_json
    from map_results import load_report
    base = {'metadata':{'sourceSha256':'initial','old':1}, 'rendering':{'cameraRect':[0,0,1,1]},
            'cells':[{'x':1,'y':2,'usable':True,'clearance':{'land':0}}]}
    patch = {'parent':'initial','fields':['usable','clearance'],'changes':[[0,3,False,None]],
             'computed':{'markers':[]},'metadata':{'sourceSha256':'stage'}, 'removedMetadata':['old'],
             'cameraRect':[2,2,1,1]}
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        write_report(folder/'range-base.json', base)
        write_report(folder/'range.json', patch)
        report, lookup = load_report(folder/'result.json')
        assert read_json(folder/'result.json') == report
        assert report['metadata'] == {'sourceSha256':'stage'}
        assert report['rendering']['cameraRect'] == patch['cameraRect']
        assert lookup[1,2] == {'x':1,'y':2,'usable':False}
        assert base['cells'][0]['usable']


def main():
    check_stored_range()
    raw = select('c6416e148436801614dd', 'yr')[0]
    m = ini(raw)
    rules = resources('yr').rules
    # Egypt's unpatched stock blue lamp uses '0,01' for green tint.
    # The game's ReadDouble scans "%f" and stops successfully at the comma.
    blue = {'STRUCTURES': {'0': 'Neutral,INBLULMP,256,10,10'}}
    assert compare_lights(blue, rules)['lamps'][0][6] == 0
    blue['INBLULMP'] = dict(LIGHTINTENSITY='.01', LIGHTGREENTINT='5% ; 10%')
    assert compare_lights(blue, rules)['lamps'][0][6] == .05
    lights = compare_lights(m, rules)
    assert len(lights['lamps']) == 4 and len(lights['sites']) == 8
    assert {(int(s[3]), int(s[4])) for s in lights['sites']} == {(500, 10)}
    trigger = next(k for k,v in m['ACTIONS'].items() if v.split(',')[1] == '42')
    for disabled, elapsed in ((True, 1), (False, 30)):
        fields = m['TRIGGERS'][trigger].split(',')
        fields[3] = str(int(disabled))
        m['TRIGGERS'][trigger] = ','.join(fields)
        m['EVENTS'][trigger] = f'1,13,0,{elapsed}'
        inactive = compare_lights(m, rules)
        # INGRNLMP's map section omits LightIntensity. Its inherited .01
        # truncates to zero on the engine's second INI read.
        assert len(inactive['lamps']) == 4 and not inactive['sites']
    m['INGRNLMP']['LIGHTINTENSITY'] = '.01'
    assert len(compare_lights(m, rules)['lamps']) == 12

    data = b'[Map]\nSize=0,0,58,140\nLocalSize=4,29,52,60'
    size, initial = [0,0,58,140], [4,29,52,60]
    action = '40,0,0,4,104,54,33,A'
    mission = {'TRIGGERS': {'T':'Neutral,<none>,Resize,1,1,1,1,0'},
               'ACTIONS': {'T':f'3,{action},{action},40,0,0,4,200,20,4,A'}}
    variant = range_bytes(data, 1)
    choices, index = view_ranges(mission, size, initial, clipped_rect, variant)
    assert index == 1 and [c['rect'] for c in choices] == [initial,[4,104,54,33]]
    assert range_bytes(variant, 0) == data and range_bytes(variant, 1) == variant
    print('Passed scenario bounds, source round-trip, opening radiation and lamp parity.')


if __name__ == '__main__':
    main()
