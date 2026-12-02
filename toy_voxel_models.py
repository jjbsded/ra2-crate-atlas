"""Pack shared stock VXL sections once, independent of facing, owner and map."""
import base64
import gzip
import hashlib
import io
import json

import numpy as np
from PIL import Image
from realmap_voxel_lighting import lighting_pages

from realmap_format import yes
from realmap_objects import ObjectPainter
from realmap_resources import THEATERS_BY_VERSION, resources
from realmap_voxel_model import light_image, sections
from toy_live_materials import VISUAL


def normal_clusters(mode, count):
    lights = np.stack([lighting_pages(mode, f) for f in range(32)], axis=1).astype(float)
    prototypes = [16]
    while len(prototypes)<count:
        distances = ((lights[:,None,:]-lights[prototypes])**2).sum(axis=2)
        prototypes.append(int(distances.min(axis=1).argmax()))
    for _ in range(12):
        distances = ((lights[:,None,:]-lights[prototypes])**2).sum(axis=2)
        labels = distances.argmin(axis=1)
        for j in range(count):
            group = np.flatnonzero(labels==j)
            if len(group):
                prototypes[j] = int(group[((lights[group]-lights[group].mean(axis=0))**2).sum(axis=1).argmin()])
    return prototypes, ((lights[:,None,:]-lights[prototypes])**2).sum(axis=2).argmin(axis=1)


def pack_volumes(lib):
    # Only exterior voxels have visible color. Preserve all occupancy for cavities.
    tables = {}
    for scope in lib['versions'].values():
        for parts in scope['parts'].values():
            for s in parts:
                key = s['texture']
                url = lib['textures'][key]
                if not isinstance(url,str):
                    continue
                nx,ny,nz = s['size']
                arr = np.array(Image.open(io.BytesIO(base64.b64decode(url.partition(',')[2]))))
                rg = arr.reshape(-1,3)[:nx*ny*nz].reshape(ny,nx,nz,3)
                mask = rg[:,:,:,0] != 0
                pad = np.pad(mask,1)
                interior = mask.copy()
                for axis in range(3):
                    for offset in (0,2):
                        region = [slice(1,-1)]*3
                        region[axis] = slice(offset,offset+mask.shape[axis])
                        interior &= pad[tuple(region)]
                visible = mask & ~interior
                # Preserve more lighting directions on finer models. Every visible
                # voxel retains its position and unshaded palette index.
                count = visible.sum()
                bits = 4 if count <= 2200 else 3 if count <= 10000 else 2
                table = f"{s['mode']}/{bits}"
                if table not in tables:
                    centers, labels = normal_clusters(s['mode'], 1<<bits)
                    tables[table] = labels
                    lib.setdefault('normals', {})[table] = centers
                normals = tables[table][rg[:,:,:,1][visible]]
                def encode(a):
                    return base64.b64encode(a.tobytes()).decode('ascii')

                planes = [encode(np.packbits((normals >> b) & 1, bitorder='little')) for b in range(bits)]
                lib['textures'][key] = [encode(np.packbits(mask, bitorder='little')),
                                        encode(rg[:,:,:,0][visible]), table, *planes]


def build(directory):
    library = dict(textures={}, versions={}, palettes={}, visualFields=VISUAL)

    def put(url):
        key = hashlib.sha256(url.encode()).hexdigest()[:16]
        library['textures'][key] = url
        return key

    for version in THEATERS_BY_VERSION:
        res = resources(version)
        scope = dict(models={}, palettes={}, parts={})
        library['versions'][version] = scope
        for climate in THEATERS_BY_VERSION[version]:
            painter = ObjectPainter(res, dict(res.theater(climate), effectiveRules=res.rules), directory)
            palette_names = scope['palettes'][climate] = {}
            if 'light' not in scope:
                scope['light'] = put(light_image(painter.get('voxels.vpl')))
            for kind in (*res.rules['VEHICLETYPES'].values(), *res.rules['AIRCRAFTTYPES'].values()):
                cfg, image, art = painter.art_for(kind)
                if not yes(art.get('VOXEL', 'no')):
                    continue
                if image not in scope['models']:
                    for name in (image, image+'TUR', image+'BARL'):
                        try:
                            raw, hva = painter.get(name+'.vxl'), painter.get(name+'.hva')
                        except ValueError:
                            continue
                        scope['parts'][name] = sections(raw, hva, put)
                    if image in scope['parts']:
                        scope['models'][image] = True
                if image in scope['models']:
                    colors, name = painter.colors(art, '')
                    token = base64.b64encode(np.asarray(colors, dtype='uint8').tobytes()).decode()
                    key = hashlib.sha256(token.encode()).hexdigest()[:16]
                    library['palettes'][key] = token
                    palette_names[image] = [key, not yes(art.get('TERRAINPALETTE', 'no'))]
            painter.close()
    pack_volumes(library)
    payload = json.dumps(library, separators=(',', ':')).encode()
    (directory/'voxel-models.json.gz').write_bytes(gzip.compress(payload, compresslevel=9, mtime=0))
