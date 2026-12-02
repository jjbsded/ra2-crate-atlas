"""Supplement the Toy static preview from verified campaign inputs, outside the release tree."""
from pathlib import Path
import gzip
import hashlib
import io
import json
import re
import struct
import subprocess
import tempfile

from PIL import Image
from realmap_format import ini, yes
from realmap_objects import MissingSprite, ObjectPainter
from realmap_parser import map_rules, object_records, tolerant_rules
from realmap_resources import readmix, resources
from realmap_sprites import palette, shp_frame, sprite_spec, tile_parts
from realmap_terrain_variants import TerrainVariants
from runtime_bootstrap import ROOT
from toy_build_inputs import artwork_fingerprint
from toy_live_materials import object_key


def dumps(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()


def read(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def read_sources(directory, work):
    records = json.loads((ROOT/'assets/campaign-material-sources.json').read_bytes())
    archives = {}
    for record in records:
        archive, name = record['archive'], record['file']
        loose = directory/archive/name
        if loose.is_file():
            raw = loose.read_bytes()
        else:
            if archive not in archives:
                archives[archive] = readmix(mix_filepath=str(directory/(archive+'.mix')))
            raw = archives[archive][name]
        if hashlib.sha256(raw).hexdigest() != record['sha256']:
            raise ValueError(f'Campaign source checksum mismatch: {archive}/{name}')
        (work/name).write_bytes(raw)
    return [(r['version'], r['file']) for r in records]


class Frames:
    def __init__(self, base):
        self.base = base
        self.images = []
        self.ids = {}
        self.assets = []
        self.atlases = []
        self.refs = []
        self.files = {}

    def part(self, image, x, y, shadow=False):
        if image.mode != 'RGBA':
            alpha = image.convert('L')
            image = Image.new('RGBA', alpha.size)
            image.putalpha(alpha)
        box = image.getbbox()
        if box is None:
            return None
        image = image.crop(box)
        key = hashlib.sha256(struct.pack('<II', *image.size)+image.tobytes()).digest()
        if key not in self.ids:
            self.ids[key] = len(self.images) + self.base['assets']
            self.images.append(image)
        ref = [self.ids[key], int(x+box[0]), int(y+box[1])]
        return ref+[1] if shadow else ref

    def reference(self, value):
        if value is None:
            return None
        self.refs.append(value)
        return self.base['refs']+len(self.refs)-1

    def atlas_images(self, indexed):
        if not indexed:
            return [([i],image) for i,image in enumerate(self.images)]
        # Climate variants often share a silhouette. WebP can compress their
        # correlated index planes together and still recover every index exactly.
        groups = {}
        for i,image in enumerate(self.images):
            silhouette = image.size, image.getchannel('A').tobytes()
            groups.setdefault(silhouette,[]).append(i)
        images = []
        for group in groups.values():
            for offset in range(0,len(group),3):
                ids = group[offset:offset+3]
                channels = [self.images[i].getchannel('R') for i in ids]
                channels.extend([channels[-1]]*(3-len(ids)))
                images.append((ids,Image.merge('RGB',channels)))
        return images

    def pack(self, directory, *, indexed=False):
        edge = 512
        mode = 'RGB' if indexed else 'RGBA'
        sheet = Image.new(mode, (edge, edge))
        x = y = row = 0
        self.assets = [None]*len(self.images)

        def finish(height):
            page = sheet.crop((0, 0, edge, height))
            out = io.BytesIO()
            page.save(out, format='WEBP', lossless=True, method=5, exact=True)
            data = out.getvalue()
            digest = hashlib.sha256(data).hexdigest()
            name = ('rubble-' if indexed else 'campaign-')+digest[:24]+'.webp'
            (directory/name).write_bytes(data)
            self.files[name] = digest
            self.atlases.append(dict(file=name, width=page.width, height=page.height, bytes=len(data)))

        for ids, image in sorted(self.atlas_images(indexed), key=lambda v: (-v[1].height,-v[1].width,v[0][0])):
            w,h = image.size
            if max(w,h)>edge:
                raise ValueError(f'Campaign sprite exceeds atlas size: {image.size}')
            if x+w>edge:
                x = 0
                y += row
                row = 0
            if y+h>edge:
                finish(y+row)
                sheet = Image.new(mode, (edge,edge))
                x = y = row = 0
            for channel,index in enumerate(ids):
                entry = [self.base['atlases']+len(self.atlases),x,y,w,h]
                self.assets[index] = entry+[channel] if channel else entry
            sheet.paste(image,(x,y))
            x += w
            row = max(row,h)
        if row:
            finish(y+row)


def known(scope, base, table, key):
    return any(key in s[table] and (s[table][key] is None or type(s[table][key]) is int) for s in (scope,base))


def add_sprites(frames, scope, base, records, res, theater, seen_bridges):
    for name, overlay, frame, key in records:
        low = overlay and name.startswith(('LOBRDG','LOBRDB'))
        fields = json.loads(key)
        signature = tuple(fields[3])
        if low and signature in seen_bridges:
            continue
        if not low and known(scope,base,'sprites',key):
            continue
        raw, colors, offset, _ = sprite_spec(name,overlay,frame,res,theater)
        count = struct.unpack_from('<4H',raw)[3]
        if low:
            seen_bridges.add(signature)
            scope['lowBridgeFrames'][fields[1]] = count
        for index in range(count) if low else (frame,):
            fields[2] = index
            state = dumps(fields).decode()
            if known(scope,base,'sprites',state):
                continue
            image = shp_frame(raw,index,colors)
            ref = frames.part(image,-(image.width//2),-(image.height//2)+offset)
            scope['sprites'][state] = frames.reference(ref)


def stock_key(key):
    fields = json.loads(key)[:7]
    fields[2] = ''
    if fields[0] != 'INFANTRY':
        fields[4] = fields[4]//8*8
    return dumps(fields).decode()


def object_art(frames, painter, obj):
    parts = painter.parts(obj)
    refs = []
    for part in parts:
        image = frames.part(part['image'],part['x'],part['y'])
        if image:
            refs.append(image)
        if part.get('shadow') is not None:
            shadow = frames.part(part['shadow'],part.get('shadowX',part['x']),part.get('shadowY',part['y']),True)
            if shadow:
                refs.append(shadow)
    return refs


def stock_exceptions(frames, scope, res, theater, work):
    """Record native bounds per image and verified substitutes per theater."""
    native = {**theater, 'effectiveRules':res.rules, 'mapHouses':{}}
    for name in res.rules.get('OVERLAYTYPES', {}).values():
        if not name.startswith(('LOBRDG','LOBRDB')):
            continue
        try:
            raw, _, _, _ = sprite_spec(name, True, 0, res, native)
        except ValueError:
            continue
        image = res.rules.get(name, {}).get('IMAGE',name).upper()
        scope['lowBridgeFrames'][image] = struct.unpack_from('<4H',raw)[3]
    painter = ObjectPainter(res, native, work)
    replacement = None
    for name in res.rules.get('BUILDINGTYPES', {}).values():
        _, image, art = painter.art_for(name)
        if not re.fullmatch(r'CASIN01[NESW]',image) or image in scope['signs']:
            continue
        try:
            painter.shape(image,art,True)
            continue
        except ValueError:
            pass
        if replacement is None:
            try:
                raw, colors, dy, source = sprite_spec('SIGN06',False,0,res,native)
            except ValueError:
                break
            sign = shp_frame(raw,0,colors)
            ref = frames.part(sign,-(sign.width//2),-(sign.height//2)+dy)
            if not ref:
                break
            replacement = dict(ref=frames.reference([ref]),file=source['file'])
        scope['signs'][image] = replacement


def add_objects(frames, scope, base, templates, scanned, content, res, theater, work):
    placed = {obj['id']:obj for obj in object_records(content)}
    theater['mapHouses'] = {o['house']:content.get(o['house'],{}) for o in placed.values()}
    painter = ObjectPainter(res,theater,work)
    try:
        for obj_id,key in scanned:
            if known(scope,base,'objects',key) or stock_key(key) in templates:
                continue
            obj = placed[obj_id]
            try:
                refs = object_art(frames,painter,obj)
            except ValueError:
                _,image,_ = painter.art_for(obj['type'])
                if obj['category']!='STRUCTURES' or image not in scope['signs']:
                    raise
                continue
            scope['objects'][key] = frames.reference(refs)
    finally:
        if painter.voxels:
            painter.voxels.close()


def install_rubble_templates(directory, stock, work):
    """Named civilian ruins also need recipes in theaters without a campaign example."""
    if stock.get('rubbleTemplates') == 1:
        return
    frames = Frames({k:len(stock[k]) for k in ('atlases','assets','refs')})
    names, rows = stock['packedScopes']['scopes']
    palette_ids = {dumps(p):i for i,p in enumerate(stock['palettes'])}
    ref_ids = {dumps(r):i for i,r in enumerate(stock['refs'])}
    indices = [(i,i,i) for i in range(256)]

    def palette_id(colors):
        palette = [colors, False, False]
        key = dumps(palette)
        if key not in palette_ids:
            palette_ids[key] = len(stock['palettes'])
            stock['palettes'].append(palette)
        return palette_ids[key]

    class IndexedRubble(ObjectPainter):
        def colors(self, art, house, default='unit', remap=True):
            colors, _ = super().colors(art, house, default, remap=False)
            return indices, palette_id(colors)

    for column, scope in enumerate(names):
        version, climate = scope.split('/')
        res = resources(version)
        theater = {**res.theater(climate), 'effectiveRules':res.rules}
        painter = IndexedRubble(res, theater, work)
        try:
            for kind in dict.fromkeys(res.rules['BUILDINGTYPES'].values()):
                cfg = res.rules.get(kind, {})
                if not yes(cfg.get('LEAVERUBBLE','no')):
                    continue
                obj = dict(type=kind,category='STRUCTURES',health=0,x=0,y=0,house='',mission='Guard',facing=0,upgrades=[])
                key = object_key(obj,res.rules,res.art,template=True)
                if key in rows and rows[key][column] is not None:
                    continue
                try:
                    parts = painter.parts(obj)
                except MissingSprite:
                    continue
                refs = []
                for part in parts:
                    ref = frames.part(part['image'],part['x'],part['y'])
                    if ref:
                        opacity = part['image'].getchannel('A').getextrema()[1]
                        refs.append([*ref,part['palette'],opacity])
                    shadow = part.get('shadow')
                    if shadow is not None and shadow.getbbox():
                        mask = shadow.point(lambda a: int(a != 0))
                        image = Image.merge('RGBA',(mask,mask,mask,shadow))
                        ref = frames.part(image,part.get('shadowX',part['x']),part.get('shadowY',part['y']))
                        refs.append([*ref,palette_id([(0,0,0)]*256),128,1])
                if refs:
                    token = dumps(refs)
                    if token not in ref_ids:
                        ref_ids[token] = len(stock['refs'])
                        stock['refs'].append(refs)
                    rows.setdefault(key,[None]*len(names))[column] = ref_ids[token]
        finally:
            painter.close()
    frames.pack(directory,indexed=True)
    stock['atlases'].extend(frames.atlases)
    stock['assets'].extend(frames.assets)
    stock['rubbleTemplates'] = 1
    (directory/'index.json.gz').write_bytes(gzip.compress(dumps(stock),9,mtime=0))


def build(live, campaigns):
    target = live/'campaign-materials.json.gz'
    lib = read(live/'materials.json.gz')
    stock = read(live/'objects/index.json.gz')
    with tempfile.TemporaryDirectory() as temp:
        install_rubble_templates(live/'objects',stock,Path(temp))
    fingerprint = hashlib.sha256(artwork_fingerprint(('toy_campaign_materials.py','toy-scan-campaign.cjs','toy-live/sprite-state.js','toy-live/parser.js')).encode())
    for file in (ROOT/'assets/campaign-material-sources.json',live/'objects/index.json.gz',live/'stock-ra2.json.gz',live/'stock-yr.json.gz'):
        fingerprint.update(file.read_bytes())
    fingerprint.update(dumps(lib))
    stamp = fingerprint.hexdigest()
    art_dir = live.parent/'art'
    if target.exists():
        old = read(target)
        if old.get('stamp')==stamp and all((art_dir/n).is_file() and hashlib.sha256((art_dir/n).read_bytes()).hexdigest()==sha for n,sha in old['files'].items()):
            return
    frames = Frames({k:len(lib[k]) for k in ('atlases','assets','refs')})
    templates = {}
    for names, table in stock['packedScopes'].values():
        for key, values in table.items():
            for name, ref in zip(names,values):
                if ref is not None:
                    templates.setdefault(name,set()).add(key)
    scopes = {}
    climates = {}
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp)
        cases = read_sources(campaigns,work)
        (work/'inputs.json').write_bytes(dumps(cases))
        subprocess.run(['node',str(ROOT/'toy-scan-campaign.cjs'),str(work),str(live.resolve())],check=True)
        for version, name in cases:
            content = ini((work/name).read_bytes())
            scanned = json.loads((work/(name+'.json')).read_bytes())
            res = resources(version)
            climate = content['MAP']['THEATER'].upper()
            ns = version+'/'+climate
            if ns not in climates:
                t = res.theater(climate)
                climates[ns] = (t,TerrainVariants(res,t),palette(t['palette']),set(),set())
                scopes[ns] = dict(tiles={},sprites={},objects={},terrainVariants={},lowBridgeFrames={},signs={})
                stock_exceptions(frames,scopes[ns],res,t,work)
            t,variants,colors,seen,seen_bridges = climates[ns]
            theater = dict(t)
            try:
                theater['effectiveRules'],_ = map_rules(content,res,[])
            except ValueError:
                theater['effectiveRules'] = tolerant_rules(content,res)
            scope = scopes[ns]
            base = lib['scopes'][ns]
            for filename,sub in scanned['tiles']:
                if (filename,sub) in seen:
                    continue
                seen.add((filename,sub))
                definition = variants.choices(filename)
                if len(definition[2])>1 and filename not in base.get('terrainVariants',{}):
                    scope['terrainVariants'][filename] = definition
                for n in definition[2]:
                    k = n+'/'+str(sub)
                    if not known(scope,base,'tiles',k):
                        refs = [ref for im,x,y in tile_parts(variants.raws[n],sub,colors) if (ref:=frames.part(im,x,y))]
                        scope['tiles'][k] = frames.reference(refs)
            add_sprites(frames,scope,base,scanned['sprites'],res,theater,seen_bridges)
            add_objects(frames,scope,base,templates.get(ns,set()),scanned['objects'],content,res,theater,work)
    frames.pack(art_dir)
    data = dict(version=1,stamp=stamp,base=frames.base,atlases=frames.atlases,assets=frames.assets,refs=frames.refs,scopes=scopes,files=frames.files)
    target.write_bytes(gzip.compress(dumps(data),9,mtime=0))
    for path in art_dir.glob('campaign-*.webp'):
        if path.name not in frames.files:
            path.unlink()
    print(f'Campaign art: {len(cases)} maps, {len(frames.assets)} frames, {len(frames.atlases)} pages',flush=True)
