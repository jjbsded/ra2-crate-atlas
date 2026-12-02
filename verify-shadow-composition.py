"""Shadow union, receiver clipping and full/live compositor parity."""
from collections import OrderedDict
from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import unittest

import runtime_bootstrap
import numpy as np
from PIL import Image
from realmap_render import apply_shadow, apply_shadows, render
from simulation_visual import Scene


class ShadowComposition(unittest.TestCase):
    def receiver(self, size):
        w, h = size
        return np.ones((h, w), dtype=np.int32), np.array([-999, 0]), Image.new('L', size)

    def test_dustbowl_cactus_in_front_of_building(self):
        from official_maps import select
        from realmap_parser import parse_map
        from realmap_sprites import sprite_spec, shp_frame, scenery_origin

        raw, _, _ = select('8ffa14868c9995b20334', 'yr')
        with TemporaryDirectory() as tmp:
            folder = Path(tmp)
            cells, res, theater, tmps, meta = parse_map(raw, folder, 'yr')
            region = {p: c for p, c in cells.items() if 64 <= p[0] <= 76 and 96 <= p[1] <= 107}
            cactus = cells[71, 101]
            self.assertEqual(cactus['terrain'], 'TREE28')
            src, pal, dy, _ = sprite_spec('TREE28', False, 0, res, theater)
            sprite = shp_frame(src, 0, pal)
            def compare(ground, scene, origin):
                dx, dy0 = scenery_origin(sprite, dy)
                x = origin[0] + 30*(71-101) + dx
                y = origin[1] + 15*(71+101-cactus['level']) + dy0
                box = x, y, x+sprite.width, y+sprite.height
                opaque = np.asarray(sprite)[:, :, 3] > 0
                self.assertGreater(opaque.sum(), 500)
                np.testing.assert_array_equal(np.asarray(ground.crop(box))[opaque],
                                              np.asarray(scene.crop(box))[opaque])
            render(region, res, theater, tmps, folder, meta, lambda *args: None, image_sink=compare)

    def test_repeated_and_partly_overlapping_masks_blend_once(self):
        size = (10, 4)
        owners, levels, bodies = self.receiver(size)
        low = Image.new('L', (6, 3), 64)
        normal = Image.new('L', (6, 3), 128)
        high = Image.new('L', (3, 2), 192)
        shadows = [(low, 0, 0, 0), (normal, 2, 1, 0), (normal, 2, 1, 0), (normal, 2, 1, 0), (high, 4, 2, 0)]
        union = np.zeros((4, 10), np.uint8)
        union[:3, :6] = 64
        union[1:4, 2:8] = 128
        union[2:4, 4:7] = 192
        expected = Image.new('RGBA', size, (200, 120, 80, 255))
        expected.paste((0, 0, 0), (0, 0, *size), Image.fromarray(union))
        for sequence in (shadows, list(reversed(shadows))):
            image = Image.new('RGBA', size, (200, 120, 80, 255))
            info = apply_shadows(image, iter(sequence), owners, levels, bodies)
            self.assertEqual(image.tobytes(), expected.tobytes())
            self.assertEqual(info['uniquePixels'], np.count_nonzero(union))
            self.assertGreater(info['pixels'], info['uniquePixels'])

    def test_each_caster_is_clipped_before_union(self):
        size = (6, 1)
        owners = np.array([[1, 1, 0, 2, 1, 2]])
        levels = np.array([-999, 0, 3])
        bodies = Image.new('L', size)
        bodies.putpixel((1, 0), 255)
        image = Image.new('RGB', size, (200, 120, 80))
        info = apply_shadows(image, [(Image.new('L', size, 128), 0, 0, 0),
                                     (Image.new('L', (4, 1), 128), 0, 0, 3)], owners, levels, bodies)
        self.assertEqual(list(image.get_flattened_data()), [(100, 60, 40), (200, 120, 80), (200, 120, 80),
                                                (100, 60, 40), (100, 60, 40), (200, 120, 80)])
        self.assertEqual(info['uniquePixels'], 3)

    def test_sparse_tiles_and_off_raster_bounds_match_independent_oracle(self):
        size = (517, 269)
        owners, levels, bodies = self.receiver(size)
        owners[30:36, 250:260] = 0
        bodies.paste(255, (255, 255, 259, 260))
        rng = np.random.default_rng(475)
        shadows = [(Image.fromarray(rng.choice(np.array([0, 64, 128], np.uint8), (41, 35))), x, y, 0)
                   for x, y in ((-12, -5), (247, 249), (250, 14), (510, 260), (600, 300), (-100, -100))]
        union = np.zeros((size[1], size[0]), np.uint8)
        for mask, x, y, _ in shadows:
            for py in range(mask.height):
                for px in range(mask.width):
                    dx, dy = px+x, py+y
                    if 0 <= dx < size[0] and 0 <= dy < size[1] and owners[dy, dx] and bodies.getpixel((dx, dy)) == 0:
                        union[dy, dx] = max(union[dy, dx], mask.getpixel((px, py)))
        expected = Image.new('RGB', size, 'white')
        expected.paste((0, 0, 0), (0, 0, *size), Image.fromarray(union))
        actual = Image.new('RGB', size, 'white')
        result = apply_shadows(actual, shadows, owners, levels, bodies)
        self.assertEqual(actual.tobytes(), expected.tobytes())
        self.assertEqual(result['uniquePixels'], np.count_nonzero(union))

    def test_single_mask_and_empty_pass_preserve_existing_pixels(self):
        owners, levels, bodies = self.receiver((9, 5))
        mask = Image.new('L', (6, 4), 128)
        old = Image.new('RGBA', (9, 5), (19, 170, 240, 255))
        new = old.copy()
        count = apply_shadow(old, mask, -2, 2, 0, owners, levels, bodies)
        result = apply_shadows(new, [(mask, -2, 2, 0)], owners, levels, bodies)
        self.assertEqual(new.tobytes(), old.tobytes())
        self.assertEqual(count, result['uniquePixels'])
        transparent = Image.new('RGBA', (9, 5), (55, 123, 174, 0))
        unchanged = transparent.tobytes()
        self.assertEqual(apply_shadows(transparent, [], owners, levels, bodies)['uniquePixels'], 0)
        self.assertEqual(unchanged, transparent.tobytes())

    def test_full_renderer_and_flat_live_replay_agree(self):
        ground = Image.new('RGBA', (60, 30), (200, 120, 80, 255))
        shape = np.ones((30, 60), bool)
        class Assets:
            tile_heights = {}
            surface_stats = {'test': (1800, (0, 0), (0, 0, 59, 29))}
            def ground(self, cell, high=False):
                return 'test', ([(ground, 0, 0)], shape, -30, -15, [])
            def sprite(self, *args):
                return None
        body = Image.new('RGBA', (2, 2), (255, 80, 12, 255))
        mask = Image.new('L', (20, 10), 128)
        part = dict(image=body, shadow=mask, x=-2, y=-3, shadowX=-10, shadowY=0)
        events = [(0.6, 0, 30, 15, 0, part)] * 3
        cells = {(0, 0): dict(x=0, y=0, level=0, slope=0, overlayName='', terrain='', usable=True)}
        before = copy.deepcopy(cells)
        received = []
        with TemporaryDirectory(dir=Path(__file__).resolve().parent/'output') as directory:
            render(cells, None, dict(mapLighting={}), {}, Path(directory),
                   dict(size=[0, 0, 1, 1], visibleRect=[0, 0, 1, 1]), lambda *args: None,
                   save_images=False, image_sink=lambda base, scene, origin: received.append((base, scene)),
                   replay=dict(assets=Assets(), points=cells, rect=(-30, -15, 60, 30), events=events, high=False, bridges=False))
        scene = Scene.__new__(Scene)
        scene.background = ground
        scene.original_sprite_tiles = set()
        scene.sprites = {}
        scene.flat_tiles = OrderedDict({(0, 0): (ground, np.ones((30, 60), np.uint8), 0)})
        scene.opaque_parts = {}
        fast_ground, fast_scene = scene.flat_replay((0, 0), (0, 0, 60, 30), events)
        self.assertEqual(received[0][0].tobytes(), fast_ground.tobytes())
        self.assertEqual(received[0][1].tobytes(), fast_scene.tobytes())
        self.assertEqual(fast_scene.getpixel((20, 15)), (100, 60, 40, 255))
        self.assertEqual(fast_scene.getpixel((28, 12)), (255, 80, 12, 255))
        self.assertEqual(cells, before)


if __name__ == '__main__':
    unittest.main()
