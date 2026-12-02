"""Original TMP/SHP renderer; geometry is independent of crate probability.

Pixel contours come from the actual TMP transparent footprint, not a guessed
flat diamond. A terrain ownership buffer removes hidden surfaces before export.
Sprites remain beneath the viewer's information layers. See RENDERING.md.
"""
import math
import time

import numpy as np
from PIL import Image
from map_storage import write_report
from realmap_bridges import HIGH_NAMES, overlay_sprite

VERSION = 44  # Rebuild lamp colors from the game's numeric-prefix INI values.
# Compatibility exports; shared sprite code lives below both renderers.
from realmap_sprites import palette, sprite_spec, shadow_frame, scenery_origin, SHADOW_ALPHA


def simplify(points, tolerance=1.0, *, bounded=False):
    """RDP on two arcs of a closed pixel-boundary ring; keep corners/subpixels."""
    def arc(p):
        if len(p) < 3:
            return p
        a, b = p[0], p[-1]
        dx, dy = b[0]-a[0], b[1]-a[1]
        norm = math.hypot(dx, dy)
        distances = [abs(dx*(q[1]-a[1])-dy*(q[0]-a[0]))/norm if norm else math.dist(a, q) for q in p[1:-1]]
        n = max(range(len(distances)), key=distances.__getitem__)
        if distances[n] <= tolerance:
            return [a, b]
        i = n+1
        return arc(p[:i+1])[:-1]+arc(p[i:])
    if bounded and len(points) > 128:
        closed = points + [points[0]]
        return [p for i in range(0, len(points), 128) for p in arc(closed[i:i+129])[:-1]]
    split = max(range(len(points)), key=lambda i: math.dist(points[0], points[i]))
    if split == 0:
        return points
    return arc(points[:split+1])[:-1]+arc(points[split:]+[points[0]])[:-1]


def contours(mask, dx=0, dy=0, *, exterior=False):
    """Trace pixel edges. For a complete terrain owner image, only keep exteriors."""
    edges = {}
    # Clockwise exterior / counter-clockwise holes, suitable for evenodd fill.
    def collect(padded, y0):
        solid = padded[1:-1, 1:-1]
        for neighbor, start, end in [
            (padded[:-2, 1:-1], (0, 0), (1, 0)),
            (padded[1:-1, 2:], (1, 0), (1, 1)),
            (padded[2:, 1:-1], (1, 1), (0, 1)),
            (padded[1:-1, :-2], (0, 1), (0, 0)),
        ]:
            ys, xs = np.nonzero(solid & ~neighbor)
            for x, y in zip(xs.tolist(), ys.tolist()):
                a, b = (x+start[0], y+y0+start[1]), (x+end[0], y+y0+end[1])
                edges.setdefault(a, []).append(b)
    if exterior:
        # No second map-sized mask. The one-row halo preserves edges across strips.
        h, w = mask.shape
        for top in range(0, h, 128):
            bottom = min(h, top+128)
            slab = np.zeros((bottom-top+2, w+2), dtype=bool)
            lo, hi = max(0, top-1), min(h, bottom+1)
            slab[lo-top+1:hi-top+1, 1:-1] = mask[lo:hi] != 0
            collect(slab, top)
    else:
        collect(np.pad(mask, 1), 0)
    rings = []
    while edges:
        first = next(iter(edges)); point = first; ring = []
        while True:
            ring.append(point)
            choices = edges[point]
            nxt = choices.pop()
            if not choices:
                del edges[point]
            point = nxt
            if point == first:
                break
        if len(ring) >= 4:
            if exterior and sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(ring, ring[1:]+ring[:1])) <= 0:
                continue
            points = simplify(ring, bounded=exterior)
            if exterior and len(points) < 3:
                points = ring
            rings.append([[x+dx, y+dy] for x, y in points])
    return rings


def camera_rect(meta, origin):
    # Original YR 0x6D8640, subtract/add half viewport from center limits.
    l, t, w, h = meta['visibleRect']; width = meta['size'][2]
    x = 30*(2*l-width)+origin[0]
    y = 15*(width+2*t-5)+origin[1]
    return [x, y, 60*w, 30*h+135]


def camera_coverage(bounds, left, top, mask, mask_box):
    if mask_box is None:
        return 0, False
    x0, y0, x1, y1 = mask_box
    l, t, w, h = bounds
    l, t = l-left-.5, t-top-.5
    if x0 >= l and x1 < l+w and y0 >= t and y1 < t+h:
        return 1.0, True
    if x1 < l or x0 >= l+w or y1 < t or y0 >= t+h:
        return 0.0, False
    yy, xx = np.nonzero(mask)
    inside = (xx >= l) & (xx < l+w) & (yy >= t) & (yy < t+h)
    return round(float(inside.mean()), 5), bool(inside.any())


def _shadow_alpha(mask, x, y, level, owners, levels, bodies):
    """Receive shadows on ground at the caster's level, beneath solid sprites.

    Use final terrain ownership: later flat cells must not erase half a shadow,
    while foreground cliffs and raised ground must still hide it. Shadow pixels
    never change cell ownership, geometry, picking, probability or occupancy.
    """
    height, width = owners.shape
    left, top = max(0, x), max(0, y)
    right, bottom = min(width, x+mask.width), min(height, y+mask.height)
    if left >= right or top >= bottom:
        return None
    alpha = np.asarray(mask.crop((left-x, top-y, right-x, bottom-y))).copy()
    terrain = owners[top:bottom, left:right]
    solid = np.asarray(bodies.crop((left, top, right, bottom)))
    allowed = (terrain > 0) & (levels[terrain] == level) & (solid == 0)
    alpha[~allowed] = 0
    count = int(np.count_nonzero(alpha))
    if not count:
        return None
    return alpha, left, top, count


def _paste_shadow(canvas, alpha, left, top, factor):
    im = Image.fromarray(alpha)
    if factor != 1:
        im = im.resize((max(1, round(im.width*factor)), max(1, round(im.height*factor))))
    canvas.paste((0, 0, 0), (round(left*factor), round(top*factor),
                           round(left*factor)+im.width, round(top*factor)+im.height), im)


def apply_shadow(canvas, mask, x, y, level, owners, levels, bodies, factor=1):
    """Single-mask compatibility helper; scene passes must use apply_shadows."""
    clipped = _shadow_alpha(mask, x, y, level, owners, levels, bodies)
    if clipped is None:
        return 0
    alpha, left, top, count = clipped
    _paste_shadow(canvas, alpha, left, top, factor)
    return count


def apply_shadows(canvas, shadows, owners, levels, bodies, factor=1):
    """Union valid SHP/VXL masks before darkening each receiver pixel once.

    A building's body and active animations can repeat the same shadow. Alpha
    compositing each part multiplies the darkness (50%, 75%, 87.5%, ...).
    Keep their maximum coverage instead, after each caster's terrain/body test.
    Sparse tiles avoid allocating another full-map raster for a few shadows.
    """
    tile_size = 256
    height, width = owners.shape
    tiles = {}
    objects = pixels = 0
    for mask, x, y, level in shadows:
        clipped = _shadow_alpha(mask, x, y, level, owners, levels, bodies)
        if clipped is None:
            continue
        alpha, left, top, count = clipped
        objects += 1
        pixels += count
        bottom, right = top+alpha.shape[0], left+alpha.shape[1]
        for ty in range(top//tile_size, (bottom-1)//tile_size+1):
            for tx in range(left//tile_size, (right-1)//tile_size+1):
                ox, oy = tx*tile_size, ty*tile_size
                x0, y0, x1, y1 = max(left, ox), max(top, oy), min(right, ox+tile_size), min(bottom, oy+tile_size)
                part = alpha[y0-top:y1-top, x0-left:x1-left]
                if not np.any(part):
                    continue
                key = tx, ty
                if key not in tiles:
                    tiles[key] = np.zeros((min(tile_size, height-oy), min(tile_size, width-ox)), dtype=np.uint8)
                target = tiles[key][y0-oy:y1-oy, x0-ox:x1-ox]
                np.maximum(target, part, out=target)
    unique = 0
    for (tx, ty), alpha in tiles.items():
        unique += int(np.count_nonzero(alpha))
        _paste_shadow(canvas, alpha, tx*tile_size, ty*tile_size, factor)
    return dict(objects=objects, pixels=pixels, uniquePixels=unique, compositing='max-alpha union; one blend per receiver pixel')


def bridge_terrain_mask(im, x, y, level, stencil, *, pixel_heights=None, ground_level=None):
    """Low bridges/objects retain their editor stencil; high decks use TMP Z.

    Bridge SHPs span neighboring cells, including transparent Overlay owners.
    Later water/ground must not erase them. Keep this color mask separate from
    the terrain ownership buffer used for cell picking and probability overlays.
    """
    # Most terrain rectangles contain no object/deck stencil at all. Preserve
    # the exact original alpha without allocating several NumPy intermediates.
    height,width=stencil.shape
    left,top,right,bottom=max(0,x),max(0,y),min(width,x+im.width),min(height,y+im.height)
    if left>=right or top>=bottom or not np.any(stencil[top:bottom,left:right]):
        return im.getchannel('A')
    alpha = np.asarray(im.getchannel('A')).copy()
    h, w = alpha.shape
    height, width = stencil.shape
    left, top, right, bottom = max(0, x), max(0, y), min(width, x+w), min(height, y+h)
    if left < right and top < bottom:
        part = alpha[top-y:bottom-y, left-x:right-x]
        refs = stencil[top:bottom, left:right]
        high = (refs & 128) != 0
        depth = refs & 127
        # With no usable TMP Z, retain the former conservative editor rule.
        blocked = np.where(high, depth-1, depth) > min(level+1, 127)
        if pixel_heights is not None:
            heights = pixel_heights[top-y:bottom-y, left-x:right-x]
            actual = ground_level*15 + heights
            blocked[high] = (actual < depth.astype(np.int16)*15)[high]
        part[blocked] = 0
    return Image.fromarray(alpha)


def mark_sprite_stencil(im, x, y, threshold, stencil):
    height, width = stencil.shape
    left, top = max(0, x), max(0, y)
    right, bottom = min(width, x+im.width), min(height, y+im.height)
    if left < right and top < bottom:
        alpha = np.asarray(im.getchannel('A'))
        part = stencil[top:bottom, left:right]
        part[alpha[top-y:bottom-y, left-x:right-x] != 0] = min(threshold, 127)


def mark_bridge_stencil(im, x, y, level, stencil, *, high=False):
    if not high:
        mark_sprite_stencil(im, x, y, level+3, stencil)
        return
    # The high bit distinguishes the actual +4 deck from the low-bridge and
    # object stencil ranks, without allocating another full-map depth buffer.
    height, width = stencil.shape
    left, top = max(0, x), max(0, y)
    right, bottom = min(width, x+im.width), min(height, y+im.height)
    if left < right and top < bottom:
        alpha = np.asarray(im.getchannel('A'))
        part = stencil[top:bottom, left:right]
        part[alpha[top-y:bottom-y, left-x:right-x] != 0] = 128 | min(level+4, 127)


class PaintAssets:
    """Decoded native pixels shared between local replays of one scene."""

    def __init__(self, res, theater, tmps):
        from realmap_terrain_variants import TerrainVariants
        from realmap_palette_lighting import LampField, value
        self.res, self.tmps = res, tmps
        self.colors = palette(theater['palette'])
        self.lighting = theater.get('mapLighting', {})
        self.lamps = LampField(LampField.sources(theater))
        self.height_lighting = bool(value(self.lighting, 'LEVEL', 0))
        self.light_gains, self.lit_palettes = {}, {}
        self.variants = TerrainVariants(res, theater, tmps)
        self.tiles, self.sprites, self.audit, self.tile_heights = {}, {}, {}, {}
        self.surface_stats = {}
        self.tile_bytes = self.sprite_bytes = 0
        self.missing = set()
        self.observe_caches()

    def observe_caches(self):
        from cache_diagnostics import watch
        watch('service.terrain', self, lambda p: dict(entries=len(p.tiles), bytes=p.tile_bytes, entryLimit=1024 if p.lamps.blocks else None))
        watch('service.palettes', self, lambda p: dict(entries=len(p.lit_palettes), entryLimit=256))
        watch('service.sprites', self, lambda p: dict(entries=len(p.sprites), bytes=p.sprite_bytes))
        if hasattr(self.res, 'mix_cache'):
            watch('service.mix', self.res, lambda r: dict(entries=len(r.mix_cache)))

    def gains(self, level, cell):
        from realmap_palette_lighting import NO_LAMP, terrain_gains
        level = level if self.height_lighting else 0
        local = self.lamps.at(cell['x'], cell['y'])
        if local != NO_LAMP:
            return terrain_gains(self.lighting, level, local)
        if level not in self.light_gains:
            self.light_gains[level] = terrain_gains(self.lighting, level)
        return self.light_gains[level]

    def ground(self, c, high=False):
        from realmap_sprites import tile_parts
        from realmap_palette_lighting import tint_palette
        variants, tiles, tmps = self.variants, self.tiles, self.tmps
        colors, tile_heights = self.colors, self.tile_heights
        has_high_bridges = high
        visual_file = variants.file(c)
        gains = self.gains(c['level'], c)
        key = visual_file, c['subTile'], gains
        if key not in tiles:
            if self.lamps.blocks and len(tiles) >= 1024:
                oldest = next(iter(tiles))
                from cache_diagnostics import evict
                old_parts, old_mask, *_ = tiles[oldest]
                size = sum(im.width*im.height*4 for im, _, _ in old_parts) + old_mask.nbytes
                self.tile_bytes -= size
                evict('service.terrain', int(size))
                del tiles[oldest]
                self.surface_stats.pop(oldest, None)
                tile_heights.pop(oldest, None)
            if c.get('terrainError'):
                # Saved height survives, but this is explicitly unknown ground.
                im = Image.new('RGBA', (60, 30))
                from PIL import ImageDraw
                pen = ImageDraw.Draw(im)
                pen.polygon([(30, 0), (59, 15), (30, 29), (0, 15)], fill='#654757', outline='#d59ab6')
                pen.line([(17, 15), (30, 8), (43, 15), (30, 22), (17, 15)], fill='#e4b4c9')
                parts = [(im, 0, 0)]
            else:
                if gains not in self.lit_palettes:
                    if len(self.lit_palettes) >= 256:
                        from cache_diagnostics import evict
                        evict("service.palettes")
                        self.lit_palettes.pop(next(iter(self.lit_palettes)))
                    self.lit_palettes[gains] = tint_palette(colors, gains)
                parts = tile_parts(tmps[visual_file], c['subTile'], self.lit_palettes[gains])
            ground_parts = parts if c['slope'] else parts[:1]
            bx = min(dx for im, dx, dy in ground_parts)
            by = min(dy for im, dx, dy in ground_parts)
            bw = max(dx+im.width for im, dx, dy in ground_parts)-bx
            bh = max(dy+im.height for im, dx, dy in ground_parts)-by
            mask = Image.new('L', (bw, bh))
            for im, dx, dy in ground_parts:
                mask.paste(255, (dx-bx, dy-by), im.getchannel('A'))
            array = np.asarray(mask) != 0
            full = contours(array, bx-30, by-15) if c['slope'] else [[[0, -15], [30, 0], [0, 15], [-30, 0]]]
            self.tile_bytes += sum(im.width*im.height*4 for im, _, _ in parts) + array.nbytes
            tiles[key] = (parts, array, bx-30, by-15, full)
            yy,xx=np.nonzero(array)
            if len(xx):
                nearest=np.argmin((xx-xx.mean())**2+(yy-yy.mean())**2)
                self.surface_stats[key]=(len(xx),(int(xx[nearest])+bx-30+.5,int(yy[nearest])+by-15+.5),
                    (int(xx.min()),int(yy.min()),int(xx.max()),int(yy.max())))
            else:self.surface_stats[key]=(0,(0,0),None)
        parts = tiles[key][0]
        if has_high_bridges and key not in tile_heights:
            from terrain_depth import tile_pixel_heights
            tile_heights[key] = ([None]*len(parts) if c.get('terrainError') else
                                tile_pixel_heights(tmps[visual_file], c['subTile'], parts))
        return key, tiles[key]

    def sprite(self, sc, is_overlay, theater):
        from realmap_sprites import shp_frame
        from realmap_format import yes
        from realmap_palette_lighting import tint_palette
        sprites, audit, missing = self.sprites, self.audit, self.missing
        res = self.res
        kind, frame = overlay_sprite(sc) if is_overlay else (sc['terrain'], 0)
        if not kind:
            return None
        if is_overlay and yes(theater['effectiveRules'].get(kind, {}).get('ISRUBBLE', 'no')):
            return None  # Rubble belongs to the destroyed building.
        green = bool(is_overlay and sc.get('simulationOverlay') and yes(theater['effectiveRules'].get(kind,{}).get('TIBERIUM','no')))
        gains = self.gains(sc['level'] + (4 if is_overlay and kind in HIGH_NAMES else 0), sc)
        skey = kind, is_overlay, frame, green, gains
        if skey not in sprites:
            try:
                raw, pal, offset, spec = sprite_spec(kind, is_overlay, frame, res, theater)
                cfg = theater['effectiveRules'].get(kind, {})
                mask, shadow_spec = shadow_frame(raw, frame, cfg, res.art.get(cfg.get('IMAGE', kind).upper(), {}), paired=not is_overlay)
                # High decks sit above the ground receiver. Their artwork
                # must block ground shadows from neighboring bridge spans,
                # even when their Overlay rules use the default DrawFlat.
                solid = (not is_overlay or kind in HIGH_NAMES
                         or any(yes(cfg.get(k, 'no')) for k in ('WALL', 'CRATE', 'ISAROCK'))
                         or not yes(cfg.get('DRAWFLAT', 'yes')))
                im=shp_frame(raw, frame, tint_palette(pal, gains, emissive=True))
                if green:
                    from simulation_art import green_ore
                    im=green_ore(im)
                self.sprite_bytes += im.width*im.height*4 if im else 0
                if mask is not None:
                    self.sprite_bytes += mask.width*mask.height
                sprites[skey] = (im, offset, mask, solid)
                spec.update(shadow_spec)
                audit[f'{kind}/{frame}'] = spec
            except (ValueError, IndexError, KeyError) as error:
                sprites[skey] = None
                missing.add(kind)
        return sprites[skey]


def render(cells, res, theater, tmps, folder, meta, progress, *, save_images=True, image_sink=None, replay=None, canvas_factory=None):
    from realmap_format import ini, sha
    from realmap_palette_lighting import configure
    # Lighting is display data, kept outside the gameplay parser/cache identity.
    # Reopened reports and Toy capture may provide this context explicitly.
    if 'mapLighting' not in theater:
        theater = dict(theater)
        source = folder/'source.map'
        if source.is_file() and meta.get('sourceSha256'):
            raw = source.read_bytes()
            if sha(raw) != meta['sourceSha256']:
                raise ValueError('光照读取的地图原文件与报告哈希不一致')
            theater['mapLighting'] = ini(raw).get('LIGHTING', {})
    if meta.get('useMapLighting') is False:
        theater = dict(theater)
        configure(theater, meta, False)
    assets = replay['assets'] if replay else theater.pop('_previewAssets', None) or PaintAssets(res, theater, tmps)
    points = replay['points'] if replay else cells
    ordered = sorted((cells[p] for p in points), key=lambda c: (c['x']+c['y'], c['x']))
    if replay:
        minx, miny, width, height = replay['rect']
    else:
        minx = min(30*(c['x']-c['y'])-30 for c in ordered)-90
        miny = min(15*(c['x']+c['y']-c['level'])-15 for c in ordered)-180
        maxx = max(30*(c['x']-c['y'])+30 for c in ordered)+90
        maxy = max(15*(c['x']+c['y']-c['level'])+15 for c in ordered)+90
        width, height = maxx-minx, maxy-miny
    # Keep native TMP/SHP pixels even on large maps. Display zoom belongs to
    # the viewport; reducing each sprite here permanently loses detail and
    # creates differently resampled duplicates in the Toy sprite atlases.
    factor = 1
    # Empty raster margins belong to the coordinate layer below the artwork.
    # Preserve real sprite/cliff overhangs instead of clipping to cell diamonds.
    output_size = (round(width*factor), round(height*factor))
    canvas = canvas_factory(output_size) if canvas_factory else Image.new('RGBA', output_size)
    if replay:
        object_events = replay['events']
    else:
        from realmap_objects import ObjectPainter
        painter = ObjectPainter(res, theater, folder)
        progress('绘制建筑、步兵、车辆和飞机', 86)
        try:
            object_events, object_info = painter.prepare(cells, [-minx, -miny],
                progress=lambda done,total:progress(f'绘制单位与建筑 {done}/{total}',86))
        finally:
            painter.close()
    has_objects=bool(object_events)
    scene = canvas.copy() if has_objects else canvas
    object_bodies = Image.new('L', (width, height)) if has_objects else None
    # Same-level terrain must not erase sprite pixels extending beyond the
    # anchor cell. Higher foreground terrain still wins the depth comparison.
    # This is solely the object scene; picking/ground/probability stay untouched.
    object_stencil = np.zeros((height, width), dtype=np.uint8) if has_objects else None
    object_shadows = []
    event_index = 0
    def draw_objects(before=float('inf')):
        nonlocal event_index
        while event_index < len(object_events) and object_events[event_index][0] < before:
            depth, _, cx, cy, level, part = object_events[event_index]
            event_index += 1
            im = part['image']; x, y = round(cx+part['x']), round(cy+part['y'])
            alpha = None
            for pos in part.get('foreground', ()):
                sc = cells.get(pos)
                if not sc or sc['level'] < level:
                    continue
                for overlay in (False, True):
                    if overlay and bridge_overlay(sc):
                        continue
                    sprite = assets.sprite(sc, overlay, theater)
                    if not sprite or not sprite[3]:
                        continue
                    prop, offset = sprite[:2]
                    ox, oy = scenery_origin(prop, offset)
                    left = 30*(pos[0]-pos[1])-minx+ox-x
                    top = 15*(sum(pos)-sc['level'])-miny+oy-y
                    if left >= im.width or top >= im.height or left+prop.width <= 0 or top+prop.height <= 0:
                        continue
                    if alpha is None:
                        alpha = im.getchannel('A')
                    alpha.paste(0, (left, top, left+prop.width, top+prop.height), prop.getchannel('A'))
            if alpha is not None:
                im = im.copy()
                im.putalpha(alpha)
            drawn = im if factor == 1 else im.resize((max(1, round(im.width*factor)), max(1, round(im.height*factor))))
            scene.alpha_composite(drawn, (round(x*factor), round(y*factor)))
            object_bodies.paste(255, (x,y,x+im.width,y+im.height), im.getchannel('A'))
            mark_sprite_stencil(im, x, y, level+2, object_stencil)
            if part['shadow'] is not None:
                object_shadows.append((part['shadow'], round(cx+part.get('shadowX', part['x'])),
                    round(cy+part.get('shadowY', part['y'])), level))
    # One logical pixel per original game pixel even when the color raster scales.
    # 0 is void, -1 a visible cliff face, positive IDs are selectable ground.
    owner = Image.new('I', (width, height), 0)
    bodies = Image.new('L', (width, height))
    shadows = []
    levels = np.array([-32768]+[c['level'] for c in ordered], dtype=np.int16)
    tile_heights = assets.tile_heights
    has_high_bridges = replay['high'] if replay else any(c['overlayName'] in HIGH_NAMES for c in ordered)
    records = []
    bounds = camera_rect(meta, [-minx, -miny])
    def bridge_overlay(cell):
        name = cell['overlayName'] or ''
        return name in HIGH_NAMES or name.startswith(('LOBRDG', 'LOBRDB'))
    bridge_stencil = (np.zeros((height, width), dtype=np.uint8)
                      if (replay['bridges'] if replay else any(bridge_overlay(c) for c in ordered)) else None)
    last_progress=time.monotonic()
    for ident, c in enumerate(ordered, 1):
        if ident%256==0 and time.monotonic()-last_progress>=.2:
            progress(f'合成地形与覆盖物 {ident:,}/{len(ordered):,}',86+2*ident/len(ordered));last_progress=time.monotonic()
        draw_objects(c['x']+c['y'])
        key, (parts, mask, dx, dy, full) = assets.ground(c, has_high_bridges)
        cx, cy = 30*(c['x']-c['y'])-minx, 15*(c['x']+c['y']-c['level'])-miny
        records.append((ident, c, cx, cy, mask, dx, dy, full,assets.surface_stats[key]))
        for i, (im, px, py) in enumerate(parts):
            at = (cx-30+px, cy-15+py)
            owner.paste(ident if not i or c['slope'] else -1, (*at, at[0]+im.width, at[1]+im.height), im.getchannel('A'))
            alpha = im.getchannel('A')
            level = c['level']
            if i and py < 0 and py+im.height <= 15:
                level += int((py-15)/-30)
            if bridge_stencil is not None:
                # Editor DirectXTerrain also raises the comparison height of
                # short cliff extras whose artwork is entirely above the tile.
                alpha = bridge_terrain_mask(im, *at, level, bridge_stencil,
                    pixel_heights=tile_heights[key][i] if has_high_bridges else None,
                    ground_level=c['level'])
                im = im.copy()
                im.putalpha(alpha)
            bodies.paste(0, (*at, at[0]+im.width, at[1]+im.height), alpha)
            if has_objects:
                object_alpha = bridge_terrain_mask(im, *at, level, object_stencil)
                object_bodies.paste(0, (*at, at[0]+im.width, at[1]+im.height), object_alpha)
            drawn = im if factor == 1 else im.resize((max(1, round(im.width*factor)), max(1, round(im.height*factor))))
            canvas.alpha_composite(drawn, (round(at[0]*factor), round(at[1]*factor)))
            if has_objects:
                scene_alpha = object_alpha if factor == 1 else object_alpha.resize(drawn.size)
                scene_part = drawn.copy()
                scene_part.putalpha(scene_alpha)
                scene.alpha_composite(scene_part, (round(at[0]*factor), round(at[1]*factor)))
        # Match FA2SPHE's bridge ordering: draw the next diagonal cell's bridge
        # before foreground banks/abutments. Drawing at the owner's normal
        # depth makes the end of the SHP float over the adjoining bank.
        sprite_cells = []
        ahead = cells.get((c['x']+1, c['y']+1))
        if ahead and bridge_overlay(ahead):
            sprite_cells.append((ahead, True))
        if not bridge_overlay(c) or (c['x']-1, c['y']-1) not in cells:
            sprite_cells.append((c, True))
        # Both can coexist; an ore overlay must not replace the terrain object.
        sprite_cells.append((c, False))
        for sc, is_overlay in sprite_cells:
            sprite = assets.sprite(sc, is_overlay, theater)
            if sprite:
                im, offset, shadow, solid = sprite
                if not replay and is_overlay and sc.get('bridge') and sc['bridge']['kind'] == 'low':
                    sc['bridge']['emptySprite'] = im.getbbox() is None
                sx = 30*(sc['x']-sc['y'])-minx
                sy = 15*(sc['x']+sc['y']-sc['level'])-miny
                ox, oy = scenery_origin(im, offset)
                x, y = sx+ox, sy+oy
                if is_overlay and bridge_overlay(sc):
                    mark_bridge_stencil(im, x, y, sc['level'], bridge_stencil,
                                        high=sc['overlayName'] in HIGH_NAMES)
                drawn = im if factor == 1 else im.resize((max(1, round(im.width*factor)), max(1, round(im.height*factor))))
                canvas.alpha_composite(drawn, (round(x*factor), round(y*factor)))
                if has_objects:scene.alpha_composite(drawn, (round(x*factor), round(y*factor)))
                bodies.paste(255 if solid else 0, (x, y, x+im.width, y+im.height), im.getchannel('A'))
                if has_objects:object_bodies.paste(255 if solid else 0, (x, y, x+im.width, y+im.height), im.getchannel('A'))
                if shadow is not None:
                    shadows.append((shadow, x, y, sc['level']))
    draw_objects()
    progress('裁切坡面与前景悬崖的遮挡关系', 88)
    owners = np.asarray(owner)
    # Composite after the terrain is complete, masking all visible solid bodies.
    # Flat ore is part of the receiving ground; trees/rocks/walls are above it.
    shadow_stats = apply_shadows(canvas, shadows, owners, levels, bodies, factor)
    if has_objects:
        from itertools import chain
        scene_shadow_stats = apply_shadows(scene, chain(shadows, object_shadows), owners, levels, object_bodies, factor)
    if image_sink is not None:
        image_sink(canvas,scene,[-minx,-miny])
        return dict(width=width,height=height,origin=[-minx,-miny])
    range_shapes = {} if meta.get('viewRanges') and save_images else None
    if range_shapes is not None:
        from map_range import shape_key, encode_shape, clearance_rules
    hidden = partial = 0
    last_progress=time.monotonic()
    for ident, c, cx, cy, mask, dx, dy, full,stats in records:
        if ident%256==0 and time.monotonic()-last_progress>=.2:
            progress(f'生成可见表面与选格轮廓 {ident:,}/{len(records):,}',88+3*ident/len(records));last_progress=time.monotonic()
        h, w = mask.shape
        visible = owners[cy+dy:cy+dy+h, cx+dx:cx+dx+w] == ident
        count = int(np.count_nonzero(visible));total,cached_label,mask_box=stats
        if range_shapes is not None:
            shape = shape_key(c)
            if shape not in range_shapes:
                range_shapes[shape] = encode_shape(mask, dx, dy, mask_box)
        c['surface'] = full
        c['visibleSurface'] = full if count and count == total else contours(visible, dx, dy)
        c['surfaceVisibility'] = round(count/total, 5) if total else 0
        hidden += count == 0
        partial += 0 < count < total
        if count and count==total:
            c['labelOffset']=list(cached_label)
        elif count:
            yy, xx = np.nonzero(visible)
            # A centroid can lie in a hole or an occluded gap; use its closest
            # remaining surface pixel so text/hit targets stay on the terrain.
            nearest = np.argmin((xx-xx.mean())**2+(yy-yy.mean())**2)
            c['labelOffset'] = [int(xx[nearest])+dx+.5, int(yy[nearest])+dy+.5]
        else:
            c['labelOffset'] = [0, 0]
        # Classify the whole cell at the usable boundary, but split at the camera
        # rectangle in the viewer. No geometric test can change probability.
        coverage, camera_any = camera_coverage(bounds, cx+dx, cy+dy, mask, mask_box)
        c['cameraCoverage']=coverage
        c['visibleBand'] = (camera_any and not c['usable'] and
                            cy <= 15*(meta['size'][2]+2*meta['visibleRect'][1]+1)-miny)
    progress('无损编码地形与场景图像', 91)
    filename = scene_filename = None
    if save_images:
        from map_images import save_layers
        filename, scene_filename = save_layers(canvas, scene, folder, VERSION)
    if range_shapes is not None:
        write_report(folder/'range-inputs.json', dict(shapes=range_shapes, rules=clearance_rules(theater['effectiveRules'], cells.values())))
    write_report(folder/'object-audit.json', object_info, compressed=False)
    object_info.pop('records')
    shadow_info = dict(**shadow_stats, alpha=SHADOW_ALPHA,
                       source='original paired SHP frames', receiver='same-level ground, clipped by terrain and solid objects')
    if has_objects:
        shadow_info['scene'] = scene_shadow_stats
    write_report(folder/'render-audit.json', dict(version=VERSION, sprites=assets.audit, fullyHidden=hidden,
        partiallyHidden=partial, shadows=shadow_info, terrainVariants=assets.variants.metadata()), compressed=False)
    return dict(version=VERSION, width=width, height=height, origin=[-minx, -miny], image=filename, objectImage=scene_filename, objects=object_info, shadows=shadow_info,
                cameraRect=bounds, terrainOutline=contours(owners, exterior=True), rasterScale=factor, missingSprites=sorted(assets.missing),
                fullyHidden=hidden, partiallyHidden=partial,
                objectStyle='original sprites below information; unrendered objects have occupancy badges')


def refresh_sprite_issues(meta, rendering):
    """Render upgrades must not retain obsolete missing-art warnings."""
    prefix = '地形物／覆盖物贴图未能绘制：'
    if 'loadIssues' in meta:
        meta['loadIssues'] = [issue for issue in meta['loadIssues']
                              if not issue.get('message', '').startswith(prefix)]
        meta['loadIssues'].extend(dict(message=prefix+kind, category='artwork', count=1, cells=[])
                                 for kind in rendering.get('missingSprites', []))


def refresh_result(path):
    """Legacy entry; new callers import realmap_refresh.refresh_result."""
    from realmap_refresh import refresh_result as refresh
    return refresh(path)


if __name__ == '__main__':
    import sys
    for filename in sys.argv[1:]:
        print(filename, refresh_result(filename), flush=True)
