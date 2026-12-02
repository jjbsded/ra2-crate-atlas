"""Regression checks for missing unit brightness and per-cell palette caches."""
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import runtime_bootstrap
import numpy as np
from realmap_palette_lighting import HECK_FREEZES_OVER, active_lighting, light_step, light_palette, terrain_gains, tint_palette, value

ROOT = Path(__file__).resolve().parent


class PaletteLightingChecks(unittest.TestCase):
    def test_fiends_gift_lamp_falloff_and_palette_selection(self):
        from realmap_palette_lighting import LampField
        lighting = dict(AMBIENT=.4, RED=.75, GREEN=.6, BLUE=1.3)
        record = [29, 37, 0, '3000', '0.01', '0.78', '0.4', '0.01']
        field = LampField([record])
        self.assertEqual(field.at(29, 37), (.01, .78, .4, .01))
        self.assertEqual(field.at(32, 41), (.005, .446, .229, .005))
        self.assertEqual(field.at(41, 37), (0, 0, 0, 0))
        self.assertEqual(LampField.sources({'useMapLighting':False,'sceneLighting':{'lamps':[record]}}), ())
        self.assertEqual(LampField([record, record]).at(29, 37), (.02, 1.56, .8, .02))
        local = field.at(29, 37)
        self.assertEqual(light_step({}, lighting, 'STRUCTURES', 0, local[0]), light_step({}, lighting, 'STRUCTURES'))
        self.assertGreater(terrain_gains(lighting, 0, local)[0], 2*terrain_gains(lighting, 0)[0])

    def test_known_intensity_rows_and_overrides(self):
        rules = {'AUDIOVISUAL': {'EXTRAUNITLIGHT': '.2', 'EXTRAAIRCRAFTLIGHT': '.4'}}
        self.assertEqual(light_step(rules, {}, 'UNITS'), 37)
        self.assertEqual(light_step(rules, {}, 'STRUCTURES'), 31)
        self.assertEqual(light_step(rules, {}, 'AIRCRAFT'), 43)
        self.assertEqual(light_step(rules, {'AMBIENT': '.6', 'GROUND': '.1', 'LEVEL': '.05'}, 'UNITS', 6), 31)
        self.assertEqual(light_step(rules, {'AMBIENT': '-3'}, 'UNITS'), 0)
        self.assertEqual(light_step(rules, {'AMBIENT': '4'}, 'UNITS'), 62)
        self.assertEqual(light_step(rules, {'AMBIENT': 'nan'}, 'UNITS'), 37)

    def test_special_colors_and_clipping(self):
        colors = [(100, 200, 250)] * 256
        bright = light_palette(colors, 37)
        self.assertEqual(bright[100], (119, 238, 255))
        self.assertEqual(bright[16], (119, 238, 255))
        self.assertEqual(bright[240:255], colors[240:255])
        self.assertEqual(bright[0], colors[0])
        self.assertEqual(light_palette(colors, 0)[100], (0, 0, 0))
        self.assertEqual(colors[100], (100, 200, 250))

    def test_reference_and_dark_snow_palettes(self):
        from official_maps import select
        from realmap_format import ini
        for version in ('ra2', 'yr'):
            raw, _, _ = select('e09f4c92b4700d7adb61', version)
            lighting = ini(raw)['LIGHTING']
            self.assertEqual({key: value(lighting, key, None) for key in HECK_FREEZES_OVER}, HECK_FREEZES_OVER)
        dark = dict(AMBIENT=.5, RED=.4, GREEN=.7, BLUE=.8, LEVEL=.01)
        colors = [(200, 200, 200)]*256
        snow = tint_palette(colors, terrain_gains(dark, 0))
        raised = tint_palette(colors, terrain_gains(dark, 8))
        reference_lighting = active_lighting(dark, False)
        self.assertEqual(reference_lighting, HECK_FREEZES_OVER)
        reference = tint_palette(colors, terrain_gains(reference_lighting, 0))
        reference_raised = tint_palette(colors, terrain_gains(reference_lighting, 8))
        self.assertLess(reference[32][0], reference[32][1])
        self.assertLess(reference[32][1], reference[32][2])
        self.assertTrue(all(a < b for a, b in zip(reference[32], reference_raised[32])))
        self.assertLess(snow[32][0], snow[32][2])
        self.assertTrue(all(a < b < c for a, b, c in zip(snow[32], raised[32], reference[32])))
        self.assertEqual(tint_palette(colors, terrain_gains(dark, 0), emissive=True)[240], colors[240])

    def test_real_models_brightness_preserves_alpha_shadow_and_cache(self):
        from realmap_resources import resources
        from realmap_objects import ObjectPainter
        res = resources('yr'); theater = res.theater('URBAN')
        theater.update(effectiveRules=res.rules, mapLighting={'AMBIENT':'1', 'LEVEL':'.032'})
        with tempfile.TemporaryDirectory(dir=ROOT/'output') as temp:
            painter = ObjectPainter(res, theater, Path(temp))
            painter.cells = {(20,20): {'level':0}, (21,20): {'level':8}}
            try:
                for kind in ('MTNK', 'HTNK', 'AMCV', 'V3', 'ORCA'):
                    obj = dict(type=kind, category='AIRCRAFT' if kind=='ORCA' else 'UNITS',
                               house='AMERICANS', facing=64, health=256, mission='Guard', upgrades=[], x=20, y=20)
                    with patch.object(painter, 'voxel_brightness', return_value=31):
                        old = painter.parts(obj)
                    new = painter.parts(obj)
                    high = painter.parts({**obj, 'x':21})
                    self.assertIs(new, painter.parts(obj))
                    self.assertIsNot(new, high)
                    changed = 0
                    for a,b,c in zip(old,new,high):
                        for field in ('x','y','shadowX','shadowY'):
                            self.assertEqual(a[field], b[field])
                        self.assertEqual(a['image'].getchannel('A').tobytes(), b['image'].getchannel('A').tobytes())
                        if a['shadow'] is not None: self.assertEqual(a['shadow'].tobytes(), b['shadow'].tobytes())
                        aa,bb = np.asarray(a['image']),np.asarray(b['image'])
                        self.assertTrue(np.all(bb[:,:,:3] >= aa[:,:,:3]))
                        changed += np.count_nonzero(np.any(aa[:,:,:3] != bb[:,:,:3], axis=2) & (aa[:,:,3]>0))
                        self.assertGreater(c['paletteLightStep'], b['paletteLightStep'])
                    self.assertGreater(changed, 20, kind)
            finally:
                if painter.voxels: painter.voxels.close()


if __name__ == '__main__': unittest.main()
