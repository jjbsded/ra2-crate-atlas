"""Compact original SHP shadow coverage for the Toy scenery it can display."""
import base64
import gzip
import json

import numpy as np

from realmap import resources
from realmap_sprites import shadow_frame, shp_frame, sprite_spec
from toy_live_materials import SPRITE


def build(live):
    scopes = {}
    for filename in ('materials.json.gz', 'campaign-materials.json.gz'):
        data = json.loads(gzip.decompress((live / filename).read_bytes()))
        for scope, values in data['scopes'].items():
            scopes.setdefault(scope, set()).update(values.get('sprites', {}))
    masks, ids, lookup = [], {}, {}
    def add_mask(mask, dx, dy):
        crop = mask.crop(mask.getbbox())
        bits = np.packbits(np.asarray(crop) != 0).tobytes()
        record = (dx, dy, crop.width, crop.height, base64.b64encode(bits).decode('ascii'))
        if record not in ids:
            ids[record] = len(masks)
            masks.append(record)
        return ids[record]

    for scope, states in sorted(scopes.items()):
        version, climate = scope.split('/')
        res = resources(version)
        theater = res.theater(climate)
        rules = theater['effectiveRules'] = dict(res.rules)
        records = lookup[scope] = {}
        previous = {}
        for state in sorted(states):
            overlay, image, frame, signature, special = json.loads(state)
            name = special or image
            key = (overlay, name, tuple(signature))
            if key not in previous:
                cfg = {**res.rules.get(name, {}), **dict(zip(SPRITE, signature))}
                rules[name] = cfg
                try:
                    raw, colors, _, _ = sprite_spec(name, overlay, frame, res, theater)
                except (ValueError, KeyError):
                    previous[key] = None
                else:
                    previous[key] = raw, colors, cfg, res.art.get(image, {})
            if not previous[key]:
                continue
            raw, colors, cfg, art = previous[key]
            mask, _ = shadow_frame(raw, frame, cfg, art, paired=not overlay)
            if mask is None:
                continue
            body = shp_frame(raw, frame, colors).getbbox()
            if body is None:
                continue
            box = mask.getbbox()
            records[f'{overlay}/{name}/{frame}'] = add_mask(mask, box[0]-body[0], box[1]-body[1])
    objects = object_shadows(live, add_mask)
    raw = json.dumps(dict(masks=masks, scopes=lookup, objects=objects), separators=(',', ':')).encode()
    (live / 'scenery-shadows.json.gz').write_bytes(gzip.compress(raw, 9, mtime=0))


def object_shadows(live, add_mask):
    """Index SHP shadows by reusable object material, in local sprite coordinates."""
    from realmap_format import ini
    from realmap_objects import ObjectPainter, MissingSprite
    from realmap_parser import map_rules, object_records
    from toy_live_materials import object_key

    lib = json.loads(gzip.decompress((live/'materials.json.gz').read_bytes()))
    catalog = json.loads((live.parent/'catalog.json').read_bytes())
    result, seen = {}, set()
    for entry in catalog['maps']:
        for version, variant in entry['variants'].items():
            source = live/'official'/(variant['inputSha256']+'.map.gz')
            m = ini(gzip.decompress(source.read_bytes()))
            climate = m['MAP']['THEATER'].upper()
            scope = version+'/'+climate
            res = resources(version)
            rules, _ = map_rules(m, res, [])
            objs = object_records(m)
            houses = {o['house']:m[o['house']] for o in objs if o['house'] in m}
            painter = ObjectPainter(res, {**res.theater(climate), 'effectiveRules':rules, 'mapHouses':houses}, live)
            materials = lib['scopes'].get(scope, {}).get('objects', {})
            for obj in objs:
                key = object_key(obj, painter.rules, res.art)
                ref = materials.get(key)
                if type(ref) is not int or (scope, ref) in seen:
                    continue
                if len(json.loads(key)) > 7:
                    continue  # Voxel shadows accompany their indexed object recipes.
                seen.add((scope, ref))
                try:
                    parts = painter.parts(obj)
                except (MissingSprite, ValueError):
                    continue
                records = []
                for part in parts:
                    mask = part.get('shadow')
                    if mask is None or (box := mask.getbbox()) is None:
                        continue
                    dx = part.get('shadowX',part['x'])+box[0]
                    dy = part.get('shadowY',part['y'])+box[1]
                    records.append([dx,dy,add_mask(mask,0,0)])
                if records:
                    result.setdefault(scope,{})[ref] = records
    return result
