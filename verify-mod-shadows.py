"""Paired MOD SHP masks, opt-outs, animation safety and stock art regression."""
import struct
import tempfile
import unittest
from pathlib import Path

import numpy as np
from realmap_objects import ObjectPainter
from realmap_resources import resources
from realmap_sprites import shadow_frame, sprite_spec, shp_frame


def shape(values):
    count = len(values)
    headers, data = bytearray(), bytearray()
    for value in values:
        headers += struct.pack('<4H4I', 2, 3, 2, 1, 0, 0, 0, 8+24*count+len(data))
        data += bytes([value, 0])
    return struct.pack('<4H', 0, 9, 11, count)+headers+data


class Assets:
    def __init__(self, art, files):
        self.art, self.files = art, files

    def get(self, mixes, name):
        if name.endswith('.pal'):
            return bytes(v for i in range(256) for v in (i % 64, 0, 63))
        if name not in self.files:
            raise ValueError('Missing '+name)
        return self.files[name]


class ModShadowTests(unittest.TestCase):
    def painter(self, art=None, cfg=None, files=None):
        res = Assets({'TEST': art or {}, 'FX': {}, 'SEQ': {'GUARD':'0,1,1'}},
                     files or {'test.shp':shape([20]*8+[204]*8)})
        theater = dict(effectiveRules={'TEST': cfg or {}}, tilemix=[], ext='tem', stem='temperat', name='TEMPERATE')
        return ObjectPainter(res, theater, Path(tempfile.gettempdir()))

    def obj(self, category='UNITS'):
        return dict(type='TEST', house='NEUTRAL', category=category, health=256,
                    facing=0, mission='Guard', upgrades=[])

    def test_optional_airborne_shadow_preserves_the_body(self):
        original = {'image': object(), 'shadowStatus': 'no paired shadow'}
        for files in ({'test.shp': b''}, {'infshdw.shp': b''}):
            self.assertIs(self.painter(files=files).airborne_infantry_part(original), original)
        painter = self.painter(files={'infshdw.shp': shape([31, 1])})
        result = painter.airborne_infantry_part(original)
        self.assertIs(result['image'], original['image'])
        self.assertEqual(result['shadowSource'], 'infshdw.shp')
        self.assertIsNotNone(result['shadow'].getbbox())

    def test_shadow_coverage_is_independent_of_palette_index(self):
        for index in (1, 16, 53, 149, 204, 255):
            mask, info = shadow_frame(shape([31, index]), 0, {}, {}, paired=True)
            self.assertEqual(mask.getbbox(), (2, 3, 3, 4))
            self.assertEqual(mask.getpixel((2, 3)), 128)
            self.assertEqual(mask.getpixel((3, 3)), 0)
            self.assertEqual(info['shadowFrame'], 1)
        # Ordinary unclassified animation/connection frames cannot pass just
        # because the SHP has an even number of frames.
        self.assertIsNone(shadow_frame(shape([31, 204]), 0, {}, {})[0])
        self.assertIsNotNone(shadow_frame(shape([31, 204]), 0, {}, {'SHADOW':'yes'})[0])

    def test_long_narrow_canvases_keep_frame_offsets_and_paired_masks(self):
        for width, height in ((238, 2202), (2202, 238)):
            raw = bytearray(shape([20, 204]))
            struct.pack_into('<HH', raw, 2, width, height)
            body = shp_frame(raw, 0, [(i, i, i) for i in range(256)])
            self.assertEqual(body.size, (width, height))
            self.assertEqual(body.getbbox(), (2, 3, 3, 4))
            mask, info = shadow_frame(raw, 0, {}, {}, paired=True)
            self.assertEqual(mask.size, body.size)
            self.assertEqual(mask.getbbox(), body.getbbox())
            self.assertEqual(info['shadowPixels'], 1)
        # Oversized area remains rejected before any pixel allocation.
        struct.pack_into('<HH', raw, 2, 4096, 4096)
        with self.assertRaisesRegex(ValueError, 'SHP frame invalid'):
            shp_frame(raw, 0, [(i, i, i) for i in range(256)])

    def test_compression_byte_is_independent_of_reserved_bytes(self):
        colors = [(i, i, i) for i in range(256)]
        for mode in (0, 1, 2, 3):
            headers, data = bytearray(), bytearray()
            for value in (20, 204):
                offset = 8+24*2+len(data)
                headers += struct.pack('<4HB3sIII', 2, 3, 2, 1, mode, b'\x17\xcc\xa5', 0, 0, offset)
                if mode == 3:
                    data += struct.pack('<H', 5)+bytes((value, 0, 1))
                elif mode == 2:
                    data += struct.pack('<H', 4)+bytes((value, 0))
                else:
                    data += bytes((value, 0))
            raw = struct.pack('<4H', 0, 9, 11, 2)+headers+data
            body = shp_frame(raw, 0, colors)
            self.assertEqual(body.getbbox(), (2, 3, 3, 4))
            self.assertEqual(body.getpixel((2, 3)), (20, 20, 20, 255))
            mask, info = shadow_frame(raw, 0, {}, {}, paired=True)
            self.assertEqual(mask.getpixel((2, 3)), 128)
            self.assertEqual(info['shadowPixels'], 1)

    def test_cropped_rows_preserve_palette_zero_and_allow_only_zero_padding(self):
        colors = [(i, 17, 32) for i in range(256)]
        for mode, row in ((2, bytes((22, 0, 0))), (3, bytes((22, 0, 8)))):
            def sprite(encoded):
                return (struct.pack('<4H4HB3xIII', 0, 4, 3, 1, 1, 1, 2, 1, mode, 0, 0, 32)
                        + struct.pack('<H', len(encoded)+2) + encoded)
            im = shp_frame(sprite(row), 0, colors)
            self.assertEqual(im.getpixel((0, 1)), (0, 0, 0, 0))
            self.assertEqual(im.getpixel((1, 1)), (22, 17, 32, 255))
            self.assertEqual(im.getpixel((2, 1)), (0, 17, 32, 0))
            with self.assertRaisesRegex(ValueError, 'SHP row invalid'):
                shp_frame(sprite(row+bytes((1,))), 0, colors)

    def test_original_padded_frame_headers_match_cleaned_headers(self):
        res = resources('yr'); colors = [(i, i, i) for i in range(256)]
        for name, mixes in [('gglite.shp', ['generic.mix']),
                            ('city06.shp', ['isoubn.mix', 'isogenmd.mix', 'isogen.mix'])]:
            raw = res.get(mixes, name); clean = bytearray(raw)
            count = struct.unpack_from('<4H', raw)[3]
            self.assertTrue(any(raw[8+24*i+9:8+24*i+12] != b'\0'*3 for i in range(count)))
            for frame in range(count):
                clean[8+24*frame+9:8+24*frame+12] = b'\0'*3
            for frame in (0, 1):
                original = shp_frame(raw, frame, colors)
                expected = shp_frame(clean, frame, colors)
                self.assertIsNotNone(original.getbbox())
                self.assertEqual(original.tobytes(), expected.tobytes())

    def test_empty_placeholder_frames_ignore_unused_compression(self):
        raw = bytearray(shape([20, 204]))
        for frame in (0, 1):
            struct.pack_into('<4HB3xIII', raw, 8+24*frame, 0, 0, 0, 0, 204, 0, 0, 0)
        for size in ((9, 11), (0, 0)):
            struct.pack_into('<HH', raw, 2, *size)
            self.assertIsNone(shp_frame(raw, 0, [(i, i, i) for i in range(256)]).getbbox())
            mask, info = shadow_frame(raw, 0, {}, {}, paired=True)
            self.assertIsNone(mask)
            self.assertEqual(info['shadowStatus'], 'empty')

    def test_explicit_invisible_actors_do_not_load_models_or_cast(self):
        painter = self.painter(cfg={'INVISIBLEINGAME': 'yes'})
        for category in ('STRUCTURES', 'INFANTRY', 'UNITS', 'AIRCRAFT'):
            self.assertEqual(painter.parts(self.obj(category)), [])
        obj = {**self.obj('STRUCTURES'), 'id': 'STRUCTURES/0', 'x': 10, 'y': 10}
        painter.theater['mapObjects'] = [obj]
        events, info = painter.prepare({(10, 10): {'level': 0}}, [0, 0])
        self.assertEqual(events, [])
        self.assertEqual(info['missing'], [])
        self.assertEqual(info['hidden'][0]['reason'], 'InvisibleInGame=yes')

    def test_explicit_opt_outs_win_over_category_and_shadow_yes(self):
        for cfg, art in [({}, {'SHADOW':'no'}), ({'NOSHADOW':'yes'}, {'SHADOW':'yes'}),
                         ({}, {'NOSHADOW':'yes', 'SHADOW':'yes'})]:
            for category in ('STRUCTURES', 'INFANTRY', 'UNITS', 'AIRCRAFT'):
                p = self.painter(art, cfg).parts(self.obj(category))[0]
                self.assertIsNone(p['shadow'])
                self.assertIsNotNone(p['image'].getbbox())

    def test_actor_frames_and_animation_defaults(self):
        for category in ('STRUCTURES', 'INFANTRY', 'UNITS', 'AIRCRAFT'):
            p = self.painter({'SEQUENCE':'SEQ'}).parts(self.obj(category))[0]
            self.assertIsNotNone(p['shadow'], category)
            self.assertEqual(p['shadowFrame'], p['frame']+8)
        painter = self.painter({'ACTIVEANIM':'FX'}, files={
            'test.shp':shape([20, 20, 204, 204]), 'fx.shp':shape([20, 1])})
        self.assertIsNone(painter.parts(self.obj('STRUCTURES'))[1]['shadow'])
        painter.art['FX']['SHADOW'] = 'yes'; painter.cache.clear()
        self.assertIsNotNone(painter.parts(self.obj('STRUCTURES'))[1]['shadow'])

    def test_missing_stock_animation_is_ignored_and_mod_warning_has_unique_filenames(self):
        for version in ('ra2', 'yr'):
            res = resources(version)
            theater = res.theater('TEMPERATE')
            theater['effectiveRules'] = res.rules
            painter = ObjectPainter(res, theater, Path(tempfile.gettempdir()))
            refinery = {**self.obj('STRUCTURES'), 'type': 'GAREFN'}
            parts = painter.parts(refinery)
            self.assertEqual([p['animationSlot'] for p in parts if 'animationSlot' in p],
                             ['ACTIVEANIM', 'ACTIVEANIMTWO', 'ACTIVEANIMTHREE'])
            self.assertFalse(any('refnl4.shp' in w for w in painter.warnings))
            painter.art = {**painter.art, 'GAREFNL4': {**painter.art['GAREFNL4'], 'IMAGE': 'QAREFNMISSING'}}
            painter.cache.clear()
            painter.warnings.clear()
            painter.parts(refinery)
            warning, = (w for w in painter.warnings if 'refnmissing.shp' in w)
            self.assertTrue(warning.startswith('缺少贴图 '))
            files = warning.split('缺少贴图 ', 1)[1].split('/')
            self.assertEqual(len(files), len(set(files)))

    def test_embedded_turret_uses_its_own_pair(self):
        art = {'FACINGS':'16', 'WALKFRAMES':'10', 'STANDINGFRAMES':'10', 'USETURRETSHADOW':'yes'}
        p = self.painter(art, {'TURRET':'yes'}, {'test.shp':shape([20]*192+[204]*192)})
        parts = p.parts(self.obj())
        self.assertEqual([x['frame'] for x in parts], [20, 164])
        self.assertEqual([x['shadowFrame'] for x in parts], [212, 356])
        self.assertTrue(all(x['shadow'] is not None for x in parts))
        art['USETURRETSHADOW'] = 'no'; p.cache.clear()
        self.assertIsNone(p.parts(self.obj())[1]['shadow'])

    def test_superweapon_states_are_alternatives_and_keep_other_layers(self):
        painter = self.painter({'IDLEANIM':'IDLE', 'ACTIVEANIM':'FX',
            'SUPERANIM':'CLOSED', 'SUPERANIMTWO':'OPENING',
            'SUPERANIMTHREE':'READY', 'SUPERANIMFOUR':'CLOSING',
            'SUPERANIMTHREEDAMAGED':'READY_D'})
        for aid in ('IDLE', 'CLOSED', 'OPENING', 'READY', 'CLOSING', 'READY_D'):
            painter.art[aid] = {'SHADOW':'no', 'START':'3'}
            painter.res.files[aid.lower()+'.shp'] = shape([20]*4+[204]*4)
        painter.res.files['fx.shp'] = shape([20, 204])
        normal = painter.parts(self.obj('STRUCTURES'))
        self.assertEqual([p.get('animationType') for p in normal], [None, 'IDLE', 'FX', 'READY'])
        self.assertEqual(normal[-1]['frame'], 3)
        self.assertIsNone(normal[-1]['shadow'])
        painter.art['READY_D'].update(START='1', LOOPSTART='2')
        damaged = painter.parts({**self.obj('STRUCTURES'), 'health':96})
        self.assertEqual(damaged[-1]['animationType'], 'READY_D')
        self.assertEqual(damaged[-1]['frame'], 2)
        for missing in ('', 'none', '<none>'):
            painter.art['TEST']['SUPERANIMTHREE'] = missing; painter.cache.clear()
            parts = painter.parts(self.obj('STRUCTURES'))
            self.assertEqual(parts[-1]['animationType'], 'CLOSED')
            self.assertEqual(len(parts), 4)

    def test_original_silo_preview_preserves_complete_missile(self):
        res = resources('yr'); theater = res.theater('SNOW'); theater['effectiveRules'] = res.rules
        painter = ObjectPainter(res, theater, Path(tempfile.gettempdir()))
        for health, frame in ((256, 0), (96, 1)):
            parts = painter.parts({**self.obj('STRUCTURES'), 'type':'NAMISL', 'health':health})
            anims = [p for p in parts if p.get('animationSlot')]
            self.assertEqual(len(anims), 1)
            self.assertEqual(anims[0]['animationSlot'], 'SUPERANIMTHREE')
            self.assertEqual(anims[0]['frame'], frame)
            self.assertIsNotNone(anims[0]['image'].getbbox())
            self.assertIsNotNone(anims[0]['shadow'])

    def test_invalid_or_empty_optional_masks_do_not_hide_body(self):
        for raw, status in [(shape([20, 0]), 'empty'), (shape([20]), 'no paired shadow'),
                            (shape([20, 204])[:-2], 'invalid shadow frame')]:
            part = self.painter(files={'test.shp':raw}).parts(self.obj('STRUCTURES'))[0]
            self.assertIsNotNone(part['image'].getbbox())
            self.assertIsNone(part['shadow'])
            self.assertEqual(part['shadowStatus'], status)
        self.assertIsNone(shadow_frame(shape([20, 204]), 1, {}, {}, paired=True)[0])

    def test_original_tree_crate_and_empty_ore_masks(self):
        res = resources('yr'); theater = res.theater('SNOW'); theater['effectiveRules'] = res.rules
        for kind, overlay, frame, count in [('TREE01',False,0,709), ('CRATE',True,0,199), ('TIB01',True,11,0)]:
            raw, _, _, _ = sprite_spec(kind, overlay, frame, res, theater)
            cfg, art = res.rules[kind], res.art[kind]
            legacy, _ = shadow_frame(raw, frame, cfg, art)
            mask, _ = shadow_frame(raw, frame, cfg, art, paired=True)
            self.assertEqual(0 if mask is None else np.count_nonzero(mask), count)
            self.assertEqual(None if mask is None else mask.tobytes(), None if legacy is None else legacy.tobytes())


if __name__ == '__main__':
    unittest.main()
