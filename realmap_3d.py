"""Bounded, read-only terrain patches for the local 3D inspector.

The result remains authoritative for gameplay. Meshes reconstruct the original
2D TMP artwork; they are not engine collision geometry or a new pathfinder.
"""
import base64
import io
import threading
from uuid import uuid4

import runtime_bootstrap
import numpy as np
from PIL import Image, ImageChops

from runtime_bootstrap import ROOT
from realmap_parser import CLIFF
from realmap_objects import foundation_center
from realmap_format import sha, yes
from realmap_sprites import tile_parts, shp_frame, palette, sprite_spec, shadow_frame, scenery_origin
from realmap_palette_lighting import LampField, terrain_gains, tint_palette
from map_results import result_path, load_report, resource_context, source_bytes, source_ini
from realmap_bridges import HIGH_NAMES, sprite_frame, overlay_sprite
from map_memory import memory_budget, MemoryCache
from realmap_terrain_variants import TerrainVariants

LOCK = threading.Lock()
VERSION = 16


def scenery_frame(raw, frame, colors, kind, overlay, res, theater):
    body = shp_frame(raw, frame, colors)
    cfg = theater['effectiveRules'].get(kind, {})
    art = res.art.get(cfg.get('IMAGE', kind).upper(), {})
    mask, _ = shadow_frame(raw, frame, cfg, art, paired=not overlay)
    if mask is None:
        return body
    sprite = Image.new('RGBA', body.size)
    sprite.putalpha(mask)
    sprite.alpha_composite(body)
    return sprite


def wall_strip(image, frame, load):
    # Wall OverlayData stores N/E/S/W in its low nibble and damage above it.
    # Keep the SHP drawing origin fixed even if each direction crops differently.
    links = frame & 15
    if links in (0, 15):
        return None
    images = {frame: image}
    quarters = []
    for _ in range(4):
        index = (frame & ~15) | links
        if index not in images:
            try:
                other = load(index)
                images[index] = other if other.getbbox() else image
            except (ValueError, IndexError):
                images[index] = image
        quarters.append(images[index])
        links = ((links << 1) | (links >> 3)) & 15
    boxes = [im.getbbox() for im in images.values() if im.getbbox()]
    if not boxes:
        return None
    box = (min(b[0] for b in boxes), min(b[1] for b in boxes),
           max(b[2] for b in boxes), max(b[3] for b in boxes))
    w, h = box[2]-box[0], box[3]-box[1]
    strip = Image.new('RGBA', (4*w, h))
    for i, im in enumerate(quarters):
        strip.paste(im.crop(box), (i*w, 0))
    return strip, box


def object_shadow(parts):
    masks = []
    for part in parts:
        mask = part.get('shadow')
        box = mask.getbbox() if mask is not None else None
        if box:
            x = part.get('shadowX', part['x']) + box[0]
            y = part.get('shadowY', part['y']) + box[1]
            masks.append((x, y, mask.crop(box)))
    if not masks:
        return None
    # The transparent border keeps clamped terrain UVs outside the cast shadow clear.
    left = min(x for x, _, _ in masks) - 1
    top = min(y for _, y, _ in masks) - 1
    right = max(x + m.width for x, _, m in masks) + 1
    bottom = max(y + m.height for _, y, m in masks) + 1
    alpha = Image.new('L', (right-left, bottom-top))
    for x, y, mask in masks:
        box = (x-left, y-top, x-left+mask.width, y-top+mask.height)
        alpha.paste(ImageChops.lighter(alpha.crop(box), mask), box)
    image = Image.new('RGBA', alpha.size)
    image.putalpha(alpha)
    return left, top, image


def tile_art_bytes(key, value):
    parts, textures, _, _ = value
    size = sum(im.width * im.height * 4 for im, _, _ in parts) + sum(map(len, textures.values()))
    return size + 1024


# Adjacent requests often need identical TMP art. Key the reusable work by its
# actual source bytes and palette, including MOD overrides, never by filename alone.
_TILE_ART = MemoryCache(memory_budget, "service.tile-art", 5)
_STATES = MemoryCache(memory_budget, "service.terrain-prepared", 4)
_FACES = MemoryCache(memory_budget, "service.cliff-faces", 1)
_PROJECTIONS = MemoryCache(memory_budget, "service.terrain-uv", 1)


def projected_tile(cache_key, raw, sub, colors, slope):
    hit = _TILE_ART.get(cache_key)
    if hit is not None:
        return hit
    textures = {}
    def encode(image):
        url = data_url(image)
        token = sha(url.encode())[:16]
        textures[token] = url
        return token
    parts = tile_parts(raw, sub, colors)
    top = encode(top_texture(parts if slope else parts[:1], corner_heights(slope)))
    wall = encode(wall_texture(parts)) if not slope and len(parts) > 1 else None
    value = parts, textures, top, wall
    _TILE_ART.put(cache_key, value, tile_art_bytes(cache_key, value))
    return value

# Top/right/bottom/left height deltas, as documented by FA2SPHE's RampTypes.
# These are visual vertex offsets only; Cell.Level still drives the cliff test.
RAMPS = [(0,0,0,0), (0,1,1,0), (0,0,1,1), (1,0,0,1), (1,1,0,0),
         (0,0,1,0), (0,0,0,1), (1,0,0,0), (0,1,0,0), (0,1,1,1),
         (1,0,1,1), (1,1,0,1), (1,1,1,0), (0,1,2,1), (1,0,1,2),
         (2,1,0,1), (1,2,1,0), (0,1,0,1), (1,0,1,0), (0,1,0,1), (1,0,1,0)]


def data_url(image):
    buf = io.BytesIO()
    image.save(buf, 'PNG', compress_level=1)
    return 'data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode('ascii')


def corner_heights(slope):
    return RAMPS[slope] if 0 <= slope < len(RAMPS) else RAMPS[0]


def surface_height(corners, u, v):
    # Bilinear visual reconstruction also handles twisted ramp vertices.
    a,b,c,d = corners
    return a*(1-u)*(1-v)+b*u*(1-v)+c*u*v+d*(1-u)*v


def composite(parts):
    left = min(x for im,x,y in parts); top = min(y for im,x,y in parts)
    right = max(x+im.width for im,x,y in parts); bottom = max(y+im.height for im,x,y in parts)
    image = Image.new('RGBA', (right-left, bottom-top))
    for im,x,y in parts:
        image.alpha_composite(im, (x-left,y-top))
    return image,left,top


def sample_indices(alpha, px, py):
    """Nearest original opaque texel, with stable row-major ties."""
    height,width = alpha.shape
    xx = np.clip(np.floor(px).astype(int),0,width-1)
    yy = np.clip(np.floor(py).astype(int),0,height-1)
    invalid = alpha[yy,xx] == 0
    ys,xs = np.nonzero(alpha)
    if len(xs) and invalid.any():
        qx, qy = px[invalid], py[invalid]
        distance = np.full(len(qx), np.inf)
        nearest_x = np.zeros(len(qx), dtype=int); nearest_y = nearest_x.copy()
        # Within one scanline the nearest opaque texel must be immediately
        # left/right of the sample. Search all samples together, then minimize
        # over scanlines, instead of comparing every sample to EVERY texel.
        # Left-first ties and strict '<' retain the original row-major argmin.
        for row in np.unique(ys):
            columns = xs[ys == row]
            index = np.searchsorted(columns, qx)
            left = columns[np.maximum(index-1, 0)]
            right = columns[np.minimum(index, len(columns)-1)]
            dx_left, dx_right = (left-qx)**2, (right-qx)**2
            choose_left = dx_left <= dx_right
            squared = np.where(choose_left, dx_left, dx_right)+(row-qy)**2
            closer = squared < distance
            distance[closer] = squared[closer]
            nearest_x[closer] = np.where(choose_left, left, right)[closer]
            nearest_y[closer] = row
        xx[invalid],yy[invalid] = nearest_x,nearest_y
    return (yy*width+xx).astype(np.uint32)


def sample_filled(image, px, py):
    arr = np.asarray(image)
    return Image.fromarray(arr.reshape(-1,4)[sample_indices(arr[:,:,3],px,py)])


def top_texture(parts, corners):
    im,x,y = composite(parts)
    rgba = np.asarray(im)
    # Different grass, shore and snow frames often paint identical silhouettes.
    # Their colour bytes differ, but every output pixel samples the same index.
    alpha = rgba[:,:,3]
    key = (im.size,x,y,tuple(corners),np.packbits(alpha!=0).tobytes())
    indices = _PROJECTIONS.get(key)
    if indices is None:
        v,u = np.mgrid[0:64,0:64]/64+1/128
        h = surface_height(corners,u,v)
        indices = sample_indices(alpha,30+30*(u-v)-x,15*(u+v)-15*h-y)
        _PROJECTIONS.put(key,indices,indices.nbytes+len(key[-1])+256)
    return Image.fromarray(rgba.reshape(-1,4)[indices])


def wall_texture(parts):
    """A rock sample for the sides absent from the isometric artwork.

    Projecting or stretching a transparent silhouette from its back turns
    narrow rock tips into vertical stripes. Pick a fully painted square and
    mirror its texels at equal horizontal and vertical spacing.
    """
    im, _, _ = composite(parts[1:])
    rgba = np.asarray(im)
    mask = rgba[:, :, 3] > 0
    summed = np.pad(mask.astype(np.int32), 1)[:-1, :-1].cumsum(0).cumsum(1)
    low, high = 0, min(32, im.width, im.height)
    def covered(n):
        return summed[n:,n:]-summed[:-n,n:]-summed[n:,:-n]+summed[:-n,:-n] == n*n
    while low < high:
        n = (low + high + 1) // 2
        if covered(n).any():
            low = n
        else:
            high = n - 1
    if not low:
        return Image.new('RGBA', (64, 96), (111, 103, 91, 255))
    y, x = np.nonzero(covered(low))
    i = ((x+low/2-im.width*.5)**2+(y+low/2-im.height*.6)**2).argmin()
    def mirrored(count):
        v = np.arange(count)*2//3 % (2*low)
        return np.minimum(v,2*low-1-v)
    return Image.fromarray(rgba[y[i]+mirrored(96)[:,None],x[i]+mirrored(64)])


def face_texture(c,n,edge,source,parts):
    """Unproject the face from its actual artwork, often owned by the LOW cell.

    Cliff multi-block TMPs split caps and vertical art into different cells.
    Sampling only the high cell would stretch its snowy cap over the whole wall.
    """
    corners=((0,0),(1,0),(1,1),(0,1));dx,dy=n['x']-c['x'],n['y']-c['y']
    a,b=corners[edge],corners[(edge+1)%4]
    t,s=np.mgrid[0:96,0:64];s=(s+.5)/64;t=(t+.5)/96
    u=a[0]+(b[0]-a[0])*s;v=a[1]+(b[1]-a[1])*s
    high=c['level']+surface_height(corner_heights(c['slope']),u,v)
    low=n['level']+surface_height(corner_heights(n['slope']),u-dx,v-dy)
    level=high*(1-t)+np.minimum(low,high)*t
    u+=c['x']-source['x'];v+=c['y']-source['y']
    im,left,top=composite(parts)
    x=np.floor(30+30*(u-v)-left).astype(int)
    y=np.floor(15*(u+v)-15*(level-source['level'])-top).astype(int)
    valid=(x>=0)&(x<im.width)&(y>=0)&(y<im.height)
    sampled=np.asarray(im)[y.clip(0,im.height-1),x.clip(0,im.width-1)]
    valid &= sampled[:,:,3]>0
    if valid.all():
        return Image.fromarray(sampled)
    return Image.fromarray(np.where(valid[:,:,None],sampled,np.asarray(wall_texture(parts))))


def relation_data(c, lookup, enabled):
    if not enabled:
        return [],[]
    x,y = c['x'],c['y']
    higher = [[d['x'],d['y'],d['level']] for dx,dy in CLIFF
              if (d:=lookup.get((x+dx,y+dy))) and d['level'] >= c['level']+4]
    affected = [[d['x'],d['y'],d['level']] for dx,dy in CLIFF
                if (d:=lookup.get((x-dx,y-dy))) and c['level'] >= d['level']+4]
    return higher,affected


def bridge_kind(name):
    if name in HIGH_NAMES:
        return 'high'
    if (name or '').startswith(('LOBRDG', 'LOBRDB')):
        return 'low'
    return None


def overlay_pixels(image, offset, source, target, level, corners):
    """Unproject a sprite into a target cell, retaining its original world anchor.

    Target may be a neighbor of source. Transparent frames never acquire pixels
    by edge extension, unlike opaque terrain texture reconstruction.
    """
    v,u = np.mgrid[0:64,0:64]/64+1/128
    dx,dy = target['x']-source['x'],target['y']-source['y']
    h = level-source['level']+surface_height(corners,u,v)
    px = np.floor(image.width//2+30*(dx-dy+u-v)).astype(int)
    py = np.floor(image.height//2-offset+15*(dx+dy+u+v-1-h)).astype(int)
    pixels = np.zeros((64,64,4), dtype=np.uint8)
    valid = (px>=0)&(px<image.width)&(py>=0)&(py<image.height)
    pixels[valid] = np.asarray(image)[py[valid],px[valid]]
    return pixels


def add_bridge_layers(records, lookup, res, theater, put_texture, missing, *, index=None, errors=None):
    """Split original cross-cell bridge art across world-fixed surface meshes.

    Search the full report, including owners outside the requested patch. Actual
    SHP bounds determine intersections, rather than assuming a one-cell sprite.
    High deck art is sampled at its +4 level, leaving ground/water underneath.
    """
    region = {(c['x'],c['y']):c for c in records}
    if index is None:
        xmin,ymin = min(p[0] for p in region),min(p[1] for p in region)
        xmax,ymax = max(p[0] for p in region),max(p[1] for p in region)
    else:
        # The lookup below clips to real cells, including extended MOD maps.
        xmin = ymin = -float('inf')
        xmax = ymax = float('inf')
    lamps = LampField(LampField.sources(theater))
    sprites,sprite_errors,layers = {},{},{}
    sources = (c for c in lookup.values() if bridge_kind(c.get('overlayName')))
    for source in sorted(sources, key=lambda c:(c['x']+c['y'],c['x'])):
        name = source.get('overlayName'); kind = bridge_kind(name)
        if not kind: continue
        deck = 4 if kind=='high' else 0
        level = source['level']+deck
        gains = terrain_gains(theater['mapLighting'], level, lamps.at(source['x'], source['y']))
        frame = sprite_frame(source); key = name,frame,gains
        if key not in sprites:
            try:
                raw,pal,offset,_ = sprite_spec(name,True,frame,res,theater)
                sprites[key] = scenery_frame(raw,frame,tint_palette(pal,gains,emissive=True),name,True,res,theater),offset
            except (ValueError,IndexError,KeyError,OSError) as error:
                sprites[key] = None
                sprite_errors[key] = str(error)
        if sprites[key] is None:
            if errors is not None:
                errors.append((source['x'], source['y'], f'{name}/{frame}：{sprite_errors[key]}'))
            if xmin-4<=source['x']<=xmax+4 and ymin-4<=source['y']<=ymax+4:
                missing.add(f'{name}/{frame}：{sprite_errors[key]}')
            continue
        image,offset = sprites[key]; bbox = image.getbbox()
        if not bbox: continue
        cross = (('x',source['x']) if name.endswith('2') else ('y',source['y'])) if kind=='high' else None
        # Inverse the original isometric projection at the bridge's own level.
        xs = [(p-image.width//2)/60 for p in (bbox[0],bbox[2])]
        ys = [(p+offset-image.height//2+15*deck)/30 for p in (bbox[1],bbox[3])]
        left = max(xmin, int(np.floor(source['x']+min(xs)+min(ys)+.5)))
        right = min(xmax, int(np.floor(source['x']+max(xs)+max(ys)+.5)))
        top = max(ymin, int(np.floor(source['y']-max(xs)+min(ys)+.5)))
        bottom = min(ymax, int(np.floor(source['y']-min(xs)+max(ys)+.5)))
        for cy in range(top,bottom+1):
            for cx in range(left,right+1):
                c = (region if index is None else lookup).get((cx,cy))
                if not c: continue
                if kind=='high':
                    # Engine deck flags cover movement cells, not the SHP's
                    # complete silhouette. Rail pixels extend beyond them.
                    # Keep the full original footprint at its owner's deck
                    # height, while higher terrain still hides that surface.
                    if c['level']>level: continue
                    corners = RAMPS[0]
                else:
                    if c['level']!=level: continue
                    corners = c['corners'] if index is None else corner_heights(c['slope'])
                pixels = overlay_pixels(image,offset,source,c,level,corners)
                visible = pixels[:,:,3]!=0
                if not visible.any(): continue
                layer = layers.setdefault((cx,cy,kind,level,cross),
                    dict(pixels=np.zeros((64,64,4),dtype=np.uint8),sources=[]))
                layer['pixels'][visible] = pixels[visible]
                layer['sources'].append(dict(x=source['x'],y=source['y'],name=name,frame=frame))
    for (cx,cy,kind,level,cross),layer in layers.items():
        decorations = region[cx,cy]['decorations'] if index is None else index.setdefault((cx,cy), [])
        decorations.append(dict(
            texture=put_texture(Image.fromarray(layer['pixels'])),flat=True,
            bridge=kind,level=level,sources=layer['sources'],
            **(dict(span=dict(axis=cross[0],origin=cross[1],minimum=-2,maximum=2)) if cross else {})))


class RawTiles(dict):
    size = 0

    def __setitem__(self, key, raw):
        old = self.get(key)
        self.size += len(raw) + (256 if old is None else -len(old))
        super().__setitem__(key, raw)


class TerrainRevision:
    def __init__(self, report, path):
        from terrain3d_resources import SourceWatch, source_folders
        self.watch = SourceWatch(source_folders(report['metadata']))
        self.map_watch = SourceWatch([path.parent])
        data = source_bytes(report, path, required=False)
        self.external_includes = data is not None and '#INCLUDE' in source_ini(data, True)
        self.has_source = data is not None
        self.token = uuid4().hex if self.watch.valid and self.map_watch.valid else None

    def unchanged(self, report, path):
        if not self.watch.unchanged():
            return False
        if self.map_watch.unchanged():
            return True
        # Lease heartbeats and generated map images share this output folder.
        # Validate the map bytes after a notification without rebuilding all art.
        if self.external_includes or not self.map_watch.valid or not self.map_watch.rearm():
            return False
        return (source_bytes(report,path,required=self.has_source) is not None) == self.has_source


class PreparedTerrain:
    def __init__(self, report, path, guard, *, live_context=None):
        self.guard = guard
        self.path = self.cache_key = path
        self.objects = None
        self.voxel_parts = {}
        self.voxel_lights = {}
        self.object_layers = {}
        self.object_textures = {}
        self.res, self.theater = live_context or resource_context(report, path)
        self.lamps = LampField(LampField.sources(self.theater))
        self.variants = TerrainVariants(self.res, self.theater, RawTiles())
        self.colors = palette(self.theater['palette'])
        self.palette_id = sha(self.theater['palette'])
        self.hashes, self.gains, self.palettes = {}, {}, {}
        self.sprites = {}
        self.bridge_index = None
        self.bridge_errors = []
        self.sprite_bytes = 0

    def weight(self):
        return self.variants.raws.size + self.sprite_bytes + len(self.res.rules_bytes) * 5 + (1 << 16)

    def prepare_objects(self, report, lookup):
        from realmap_parser import object_records
        from realmap_simulation import apply, preset_ids, structure_overlay_art
        data = source_bytes(report, self.path, required=False)
        meta = report['metadata']
        content = source_ini(data, meta['version'] in ('directory', 'shikong')) if data else {}
        plan = meta.get('simulationPlan')
        theater = self.theater
        rules = theater['effectiveRules']
        rubble = []
        if plan and data:
            # Replay object edits against a private INI. Published cells already
            # contain the edited overlays, so skip terrain writes.
            content = {k: dict(v) for k, v in content.items()}
            rules = {**rules, 'COLORS':dict(rules.get('COLORS', {}))}
            rubble = apply(plan, content, lookup, rules, self.res.art, dirty=set())
            theater['effectiveRules'] = rules
        objects = object_records(content, on_error=lambda *_: None, presets=preset_ids(plan) if plan else ())
        objects.extend(object_records({'STRUCTURES':dict(rubble)}))
        if not data:
            # Older portable results can retain the rendered object records
            # even when the original scenario was not shipped with them.
            from map_storage import read_json
            try:
                objects = read_json(self.path.parent/'object-audit.json')['records']
            except FileNotFoundError:
                pass
        theater['mapHouses'] = {o['house']:content[o['house']] for o in objects if o['house'] in content}
        theater['emptyFoundationObjectIds'] = [o['id'] for o in meta.get('emptyFoundationObjects', ())]
        _, theater['overlayStructureIds'] = structure_overlay_art(lookup, objects, rules, self.res.art)
        self.index_objects(objects)

    def index_objects(self, objects):
        self.objects = {}
        self.sprite_bytes += 640 * len(objects)
        for obj in objects:
            self.objects.setdefault((obj['x'], obj['y']), []).append(obj)

    def voxel_model(self, painter, obj):
        from realmap_objects import deployed_voxel_type, deployment_mission
        from realmap_voxel_model import light_image, model_parts, sections
        if obj['category'] not in ('UNITS', 'AIRCRAFT'):
            return None
        if obj.get('presetUnit'):
            painter = painter.preset_painter
            if not painter:
                return None
        cfg, image, art = painter.art_for(obj['type'])
        if deployment_mission(obj['category'], cfg, image, obj['mission']):
            _, alternate, alternate_art = painter.art_for(deployed_voxel_type(obj['category'], cfg, image))
            if yes(alternate_art.get('VOXEL', 'no')):
                image, art = alternate, alternate_art
        if not yes(art.get('VOXEL', 'no')):
            return None

        def put(url):
            token = sha(url.encode())[:16]
            if token not in self.object_textures:
                self.object_textures[token] = url
                self.sprite_bytes += len(url)
            return token

        def part(source, name):
            key = (bool(obj.get('presetUnit')), name)
            if key not in self.voxel_parts:
                try:
                    raw = source.get(name+'.vxl')
                    hva = source.get(name+'.hva')
                except ValueError:
                    self.voxel_parts[key] = []
                else:
                    self.voxel_parts[key] = sections(raw, hva, put)
            return self.voxel_parts[key]

        parts = model_parts(painter, cfg, image, art, part)
        if not parts:
            return None
        scope = bool(obj.get('presetUnit'))
        if scope not in self.voxel_lights:
            self.voxel_lights[scope] = put(light_image(painter.get('voxels.vpl')))
        colors, _ = painter.voxel_colors(art, obj)
        palette = base64.b64encode(np.asarray(colors, dtype='uint8').tobytes()).decode('ascii')
        return dict(parts=parts, light=self.voxel_lights[scope], palette=palette,
                    facing=obj['facing']//8*8, slope=painter.placement_slope(obj), pattern=painter.patterned(art, obj['house']))

    def add_objects(self, report, lookup, records, textures, missing):
        from realmap_objects import ObjectPainter
        if self.objects is None:
            self.prepare_objects(report, lookup)
        needed = [p for c in records if (p := (c['x'], c['y'])) in self.objects and p not in self.object_layers]
        if needed:
            batch = [obj for p in needed for obj in self.objects[p]]
            painter = ObjectPainter(self.res, dict(self.theater, mapObjects=batch), self.path.parent)
            groups = {}
            centers, models = {}, {}
            try:
                _, audit = painter.prepare(lookup, (0, 0), event_groups=groups)
                for obj in batch:
                    parts = groups.get(obj['id'], ())
                    if parts and all(e[-1]['file'].lower().endswith('.vxl') for e in parts):
                        try:
                            models[obj['id']] = self.voxel_model(painter, obj)
                        except (ValueError, OverflowError):
                            pass  # Retain the validated native frame for unsupported mod volumes.
            finally:
                painter.close()
            failures = {v['id']:v['reason'] for v in audit['missing']}
            for pos in needed:
                layers, errors = [], []
                x, y = pos
                for obj in self.objects[pos]:
                    events = groups.get(obj['id'])
                    if not events:
                        if obj['id'] in failures:
                            errors.append(f"{obj['type']}: {failures[obj['id']]}")
                        continue
                    # Composite building bibs, animations and turrets before
                    # billboarding so their drawing order survives rotation.
                    _, _, px, py, level, _ = events[0]
                    parts = [e[-1] for e in events]
                    l = min(p['x'] for p in parts); t = min(p['y'] for p in parts)
                    r = max(p['x']+p['image'].width for p in parts); b = max(p['y']+p['image'].height for p in parts)
                    shadow = object_shadow(parts)
                    voxel = all(p['file'].lower().endswith('.vxl') for p in parts)
                    if shadow and not voxel:
                        sx, sy, mask = shadow
                        l, t = min(l, sx), min(t, sy)
                        r, b = max(r, sx + mask.width), max(b, sy + mask.height)
                    image = Image.new('RGBA', (r-l,b-t))
                    if shadow and not voxel:
                        image.paste(mask, (sx-l, sy-t))
                    for p in parts:
                        image.alpha_composite(p['image'], (p['x']-l,p['y']-t))
                    box = image.getbbox()
                    if not box:
                        continue
                    image = image.crop(box)
                    url = data_url(image); token = sha(url.encode())[:16]
                    if token not in self.object_textures:
                        self.object_textures[token] = url
                        self.sprite_bytes += len(url)
                    dx, dy = px-30*(x-y), py-15*(x+y-level)
                    layer = dict(object=True, name=obj['type'], texture=token, width=image.width, height=image.height,
                        offset=[l+box[0]+image.width/2,t+box[1]+image.height/2],
                        anchor=dict(u=.5+dx/60+dy/30,v=.5-dx/60+dy/30,level=level))
                    if obj['category'] == 'STRUCTURES':
                        kind = obj['type']
                        if kind not in centers:
                            centers[kind] = foundation_center(painter.art_for(kind)[2])
                        layer['foundationCenter'] = centers[kind]
                    if shadow and voxel:
                        left, top, mask = shadow
                        url = data_url(mask)
                        token = sha(url.encode())[:16]
                        if token not in self.object_textures:
                            self.object_textures[token] = url
                            self.sprite_bytes += len(url)
                        layer['shadow'] = dict(texture=token, left=left, top=top, width=mask.width, height=mask.height)
                    if model := models.get(obj['id']):
                        layer['voxel'] = model
                        self.sprite_bytes += len(model['palette'])
                    layers.append(layer)
                self.object_layers[pos] = layers, errors
                self.sprite_bytes += 384 * len(layers)
        for c in records:
            layers, errors = self.object_layers.get((c['x'], c['y']), ((), ()))
            c['decorations'].extend(layers); missing.update(errors)
            for layer in layers:
                tokens = [layer['texture']]
                if shadow := layer.get('shadow'):
                    tokens.append(shadow['texture'])
                if model := layer.get('voxel'):
                    tokens.append(model['light'])
                    tokens.extend(s['texture'] for p in model['parts'] for s in p['sections'])
                for token in tokens:
                    textures[token] = self.object_textures[token]

    def bridges(self, lookup):
        if self.bridge_index is None:
            textures = {}
            def put(image):
                url = data_url(image)
                ident = sha(url.encode())[:16]
                textures[ident] = url
                return ident
            self.bridge_index = {}
            add_bridge_layers([], lookup, self.res, self.theater, put, set(),
                              index=self.bridge_index, errors=self.bridge_errors)
            self.bridge_textures = textures
            self.sprite_bytes += sum(map(len, textures.values())) + 640 * len(self.bridge_index)
        return self.bridge_index


def terrain_revision(report, lookup, path):
    guard = getattr(lookup, 'terrain_guard', None)
    if guard is None or not guard.unchanged(report, path):
        guard = TerrainRevision(report, path)
        if hasattr(lookup, 'revision'):
            lookup.terrain_guard = guard
    return guard


def prepared_terrain(report, lookup, path):
    guard = terrain_revision(report, lookup, path)
    state = _STATES.get(path) if hasattr(lookup, 'revision') else None
    if state is None or state.guard is not guard:
        state = PreparedTerrain(report, path, guard)
        if hasattr(lookup, 'revision'):
            _STATES.put(path, state, state.weight())
    return state


# Distances up to the farthest eligible corner (3, 3). Include (4, 0):
# a closer, ineligible wall still wins the original nearest-wall comparison.
_WALL_OFFSETS = sorted(((dx, dy) for dy in range(-4, 5) for dx in range(-4, 5)
                        if dx * dx + dy * dy <= 18),
                       key=lambda p: (p[0]**2 + p[1]**2, p[1], p[0]))


def nearby_wall(index, cell):
    for dx, dy in _WALL_OFFSETS:
        wall = index.get((cell['x'] + dx, cell['y'] + dy))
        if wall:
            return wall if max(abs(dx), abs(dy)) <= 3 else None


def build_patch(report, lookup, path, x, y, radius, state=None, cell_info=None):
    if (x,y) not in lookup:
        raise ValueError('选中的格子不在地图内')
    meta = report['metadata']; enabled = not meta.get('previewOnly') and (not meta.get('approximate') or bool(meta.get('riskPredictionVersion')))
    nearby = [c for cy in range(y-radius,y+radius+1) for cx in range(x-radius,x+radius+1)
              if (c := lookup.get((cx,cy))) is not None]
    state = state or prepared_terrain(report, lookup, path)
    res,theater = state.res,state.theater
    colors,lighting = state.colors,theater['mapLighting']
    variants,sprites = state.variants,state.sprites
    raws,gains_at,palettes,raw_hashes = variants.raws,state.gains,state.palettes,state.hashes
    palette_id = state.palette_id
    textures,tiles,tile_keys,missing,parts_cache = {},{},{},set(),{}
    records = []
    for c in nearby:
        if cell_info is not None:
            c = {**c, **cell_info[c['x'], c['y']]}
        name,sub = variants.file(c),c['subTile']
        level = c['level']
        if level not in gains_at:
            gains_at[level] = terrain_gains(lighting, level)
        local = state.lamps.at(c['x'], c['y'])
        gains = terrain_gains(lighting, level, local) if any(local) else gains_at[level]
        key = tile_keys[c['x'],c['y']] = (name,sub,gains,c['slope'])
        if key not in tiles:
            try:
                if c.get('terrainError'):
                    raise ValueError(c['terrainError'])
                if name not in raws: raws[name] = res.get(theater['tilemix'],name)
                if gains not in palettes:
                    palettes[gains] = tint_palette(colors, gains)
                if name not in raw_hashes:
                    raw_hashes[name] = sha(raws[name])
                art_key = raw_hashes[name], sub, c['slope'], palette_id, gains
                parts, images, top, wall = projected_tile(art_key, raws[name], sub, palettes[gains], c['slope'])
                parts_cache[key] = parts
                textures.update(images)
                tiles[key] = dict(top=top, wall=wall)
            except (ValueError,IndexError,KeyError,OSError) as error:
                missing.add(f'{name}/{sub}：{error}');tiles[key] = dict(top=None,wall=None)
        higher,affected = relation_data(c,lookup,True)
        records.append({k:c.get(k) for k in ('x','y','level','slope','rawLand','land','postLand','marked',
                        'potentialMarked','status','probability','overlay','occupied','usable','terrain','overlayName','primary','clearance','bridge','riskKnown')}
                       | dict(file=name,subTile=sub,texture=tiles[key]['top'],wallTexture=tiles[key]['wall'],
                              corners=corner_heights(c['slope']),higher=higher,affected=affected,
                              walls=[None]*4,canPlace=bool(enabled and c.get('riskKnown', True) and c.get('postLand') is not None and c.get('status')=='crate' and c.get('probability',0)
                                            and c['overlay']==255 and not c['occupied']),decorations=[]))
        out = records[-1]
        overlay_name, overlay_frame = overlay_sprite(c)
        for kind,is_overlay,frame in ((c.get('terrain'),False,0),(overlay_name,True,overlay_frame)):
            if not kind: continue
            # Bridge art is distributed across neighboring cells below, with
            # a separate elevated surface for high bridges.
            if is_overlay and (bridge_kind(kind) or yes(theater['effectiveRules'].get(kind, {}).get('ISRUBBLE', 'no'))):
                continue
            skey = (kind,is_overlay,frame,c['slope'],gains)
            if skey not in sprites:
                try:
                    raw,pal,offset,spec = sprite_spec(kind,is_overlay,frame,res,theater)
                    colors_for_sprite = tint_palette(pal,gains,emissive=True)
                    im = scenery_frame(raw,frame,colors_for_sprite,kind,is_overlay,res,theater)
                    cfg = theater['effectiveRules'].get(kind,{})
                    flat = is_overlay and yes(cfg.get('DRAWFLAT','yes')) and not any(yes(cfg.get(k,'no')) for k in ('WALL','CRATE','ISAROCK'))
                    if flat:
                        # Place mineral/flat overlays in the same original pixel
                        # coordinates before unprojecting onto the slope.
                        # Unlike opaque TMP surfaces, sprite transparency remains.
                        pixels = overlay_pixels(im,offset,c,c,c['level'],corner_heights(c['slope']))
                        image=Image.fromarray(pixels)
                        sprite=dict(flat=True)
                    else:
                        bbox=im.getbbox()
                        if not bbox: sprites[skey]=(None,None,None);continue
                        strip = None
                        if is_overlay and yes(cfg.get('WALL','no')):
                            strip = wall_strip(im, frame, lambda f: scenery_frame(raw,f,colors_for_sprite,kind,True,res,theater))
                        if strip:
                            image, bbox = strip
                        else:
                            image = im.crop(bbox)
                        w, h = bbox[2]-bbox[0], bbox[3]-bbox[1]
                        ox, oy = scenery_origin(im, offset)
                        sprite=dict(flat=False,width=w,height=h,
                                    offset=[ox+bbox[0]+w/2, oy+bbox[1]+h/2])
                        if strip:
                            sprite['wallStrip'] = True
                        art=res.art.get(cfg.get('IMAGE',kind).upper(),{})
                        if art.get('FOUNDATION','1x1').lower()!='1x1':
                            sprite['foundationCenter']=foundation_center(art)
                    url=data_url(image);sprite['texture']=sha(url.encode())[:16]
                    sprites[skey]=sprite,url,None
                    state.sprite_bytes += len(url)+512
                except (ValueError,IndexError,KeyError,OSError) as error:
                    sprites[skey]=None,None,f'{kind}：{error}'
            sprite,url,error=sprites[skey]
            if error: missing.add(error)
            if sprite:
                out['decorations'].append(dict(sprite,name=kind))
                textures[sprite['texture']]=url
    state.add_objects(report, lookup, records, textures, missing)
    bridges = state.bridges(lookup)
    for c in records:
        for d in bridges.get((c['x'],c['y']), ()):
            c['decorations'].append(d)
            textures[d['texture']] = state.bridge_textures[d['texture']]
    if state.bridge_errors:
        xmin,xmax = min(c['x'] for c in records),max(c['x'] for c in records)
        ymin,ymax = min(c['y'] for c in records),max(c['y'] for c in records)
        missing.update(msg for bx,by,msg in state.bridge_errors if xmin-4<=bx<=xmax+4 and ymin-4<=by<=ymax+4)
    # A reconstructed edge without its own artwork can borrow the nearest real
    # cliff sub-block locally, never a hardcoded snow texture across theaters.
    walls={(c['x'], c['y']): c for c in records if c['wallTexture']}
    # Occluded faces have no complete painted image. Fill them with a nearby
    # full-height rock image, not an edge-extended cap (which creates streaks).
    tall_walls={pos:c for pos,c in walls.items() if parts_cache[tile_keys[pos]][-1][0].height>=40}
    for c in records:
        if walls and not c['wallTexture'] and (nearest := nearby_wall(walls, c)):
            c['wallTexture'] = nearest['wallTexture']
        if tall_walls and (nearest := nearby_wall(tall_walls, c)):
            c['wallFillTexture'] = nearest['wallTexture']
    region={(c['x'],c['y']):c for c in records}
    corners=((0,0),(1,0),(1,1),(0,1))
    for c in records:
        for edge,(dx,dy) in ((1,(1,0)),(2,(0,1))):
            n=region.get((c['x']+dx,c['y']+dy))
            if not n or (not c['slope'] and not n['slope'] and c['level']<=n['level']):continue
            a,b=corners[edge],corners[(edge+1)%4]
            differences=[c['level']+surface_height(c['corners'],u,v)-n['level']-surface_height(n['corners'],u-dx,v-dy) for u,v in (a,b)]
            if max(differences)<=0:continue
            for source in (n,c):
                parts=parts_cache.get(tile_keys[source['x'],source['y']])
                if parts and len(parts)>1 and not source['slope']:
                    name,sub,gains,slope = tile_keys[source['x'],source['y']]
                    face_key = (raw_hashes[name],sub,gains,slope,palette_id,edge,c['slope'],n['slope'],
                                c['level']-n['level'],source is c)
                    face = _FACES.get(face_key)
                    if face is None:
                        url=data_url(face_texture(c,n,edge,source,parts))
                        face=_FACES.put(face_key,(sha(url.encode())[:16],url),len(url)+384)
                    c['walls'][edge],textures[face[0]]=face
                    break
    _STATES.resize(state.cache_key,state,state.weight())
    return dict(version=VERSION,center=[x,y],radius=radius,cells=records,textures=textures,reliefs={},
                bounds=[min(c['x'] for c in records),min(c['y'] for c in records),max(c['x'] for c in records),max(c['y'] for c in records)],
                metadata=dict(filename=meta.get('filename','地图'),theater=meta['theater'],version=meta['version'],
                              sourceSha256=meta['sourceSha256'],predictionEnabled=enabled,relationsEnabled=True,previewOnly=bool(meta.get('previewOnly')),
                              partialAnalysis=bool(meta.get('partialAnalysis')), approximate=bool(meta.get('approximate')),
                              mineralsEnabled=meta.get('mineralsEnabled',True),
                              treesEnabled=meta.get('treesEnabled',True),
                              cliffBackImpassability=meta.get('cliffBackImpassability'),uniqueTiles=len(tiles),missing=sorted(missing),
                              bridgeNote=('高桥按桥面高度显示原始贴图，桥下地形保留；禁行标记与放箱预览仍对应地面层。桥墩、栏杆未重建为立体模型。'
                                          if any(c.get('bridge') and c['bridge']['kind']=='high' for c in nearby)
                                          else '低桥按相邻桥段的原始贴图跨格拼接，栏杆未重建为立体模型。'
                                          if any(d.get('bridge') for c in records for d in c['decorations']) else '')))


def validate_request(x,y,radius):
    if type(x) is not int or type(y) is not int or not 1<=x<=511 or not 1<=y<=511:
        raise ValueError('3D 中心坐标必须是 1～511 的整数')
    if type(radius) is not int or radius not in (4,6,8,10,15):
        raise ValueError('3D 范围只支持 9×9、13×13、17×17、21×21 或 31×31 格')


def render_request(report, lookup, path, state, points, known, stream, revision, cell_info=None):
    if not points:
        return revision
    patches, textures = [], {}
    for x, y, radius in points:
        part = build_patch(report, lookup, path, x, y, radius, state, cell_info)
        if known is None:
            if stream:
                part['resourceRevision'] = revision
            return part
        textures.update(part.pop('textures'))
        patches.append(part)
    for key in known:
        textures.pop(key, None)
    from map_images import available_memory
    return dict(patches=patches, textures=textures, resourceRevision=revision, availableMemory=available_memory())


def terrain_request(value, points=(), known=None, stream=False):
    for point in points:
        if len(point) != 3:
            raise ValueError('3D 区块坐标无效')
        validate_request(*point)
    if isinstance(value, str) and value.startswith('live:'):
        from simulation_live import request
        _, token, version = value.split(':')
        return request(dict(session=token, revision=int(version), points=points, known=known, stream=stream), 'terrain')
    path = result_path(value)
    with LOCK:
        report, lookup = load_report(path)
        if not points:
            return terrain_revision(report, lookup, path).token
        state = prepared_terrain(report, lookup, path)
        return render_request(report, lookup, path, state, points, known, stream, state.guard.token)


def patch(value,x,y,radius=10,*,stream=False):
    return terrain_request(value, [(x,y,radius)], stream=stream)


def resource_revision(value):
    return terrain_request(value)


def batch(value, coordinates, known=()):
    if not 1 <= len(coordinates) <= 12:
        raise ValueError('3D 区块批次数量无效')
    return terrain_request(value, coordinates, known)


def discard_live_terrain(token):
    _STATES.discard(('live', token))


def live_terrain(session, revision, cells, theater, cell_info, payload):
    # The live parser has already applied placements, removals, overlays and lighting.
    # Use its immutable layout and resource context; never replay the plan onto it.
    with LOCK:
        guard = terrain_revision(session.report, session.display_cells, session.path)
        stamp = f'{session.token}-{revision}-{guard.token}' if guard.token else None
        if not payload['points']:
            return stamp
        key = ('live', session.token)
        state = _STATES.get(key)
        if state is None or state.guard is not guard or state.layout_revision != revision:
            state = PreparedTerrain(session.report, session.path, guard, live_context=(session.res, theater))
            state.cache_key, state.layout_revision = key, revision
            state.index_objects(theater['mapObjects'])
            _STATES.put(key, state, state.weight())
        return render_request(session.report, cells, session.path, state, payload['points'],
                              payload['known'], payload['stream'], stamp, cell_info)
