"""Standing VXL volumes and first-frame HVA transforms for the 3D viewer."""
import base64
import io
import math
import struct

import numpy as np
from PIL import Image

from realmap_format import ini_integer, yes
from realmap_voxel_lighting import lighting_pages, vpl_tables


def png(array):
    stream = io.BytesIO()
    Image.fromarray(array).save(stream, 'PNG', compress_level=6)
    return 'data:image/png;base64,' + base64.b64encode(stream.getvalue()).decode('ascii')


def light_image(raw):
    pages = [lighting_pages(mode, face) for mode in range(1, 5) for face in range(32)]
    return png(np.vstack([pages, vpl_tables(raw)[:32]]))


def sections(vxl, hva, put):
    if len(vxl) < 802 or not vxl.startswith(b'Voxel Animation') or len(hva) < 24:
        raise ValueError('Missing voxel model header')
    count, tails, size = struct.unpack_from('<3I', vxl, 20)
    body = 802 + count * 28
    end = body + size
    frames, matrices = struct.unpack_from('<2I', hva, 16)
    if not 0 < count == tails <= matrices <= 512 or not frames or end + count*92 > len(vxl) or 24 + matrices*(16+frames*48) > len(hva):
        raise ValueError('Invalid voxel model sections')
    result = []
    work = 0
    for i in range(count):
        tail = end + i*92
        start, stop, spans, multiplier = struct.unpack_from('<3If', vxl, tail)
        nx, ny, nz, mode = struct.unpack_from('<4B', vxl, tail+88)
        volume = nx*ny*nz
        work += volume
        if not volume or mode not in range(1, 5) or max(start, stop)+nx*ny*4 > size or spans > size or work > 4_000_000:
            raise ValueError('Invalid or oversized voxel volume')
        bounds = np.array(struct.unpack_from('<6f', vxl, tail+64)).reshape(2,3)
        matrix = np.array(struct.unpack_from('<12f', hva, 24+matrices*16+i*48)).reshape(3,4)
        step = (bounds[1]-bounds[0]) / [nx, ny, nz]
        matrix[:,3] = matrix[:,:3] @ bounds[0] + matrix[:,3]*step*multiplier
        matrix[:,:3] *= step
        if not np.isfinite(matrix).all() or np.any(step < 0):
            raise ValueError('Invalid voxel transform')
        # Lossless PNG acts as a shared volume in the existing chunk/texture cache.
        # Blue stays zero; red and green store palette and normal indices.
        width = min(512, nx*ny)
        pixels = np.zeros((math.ceil(volume/width)*width, 3), dtype=np.uint8)
        for col in range(nx*ny):
            first = struct.unpack_from('<i', vxl, body+start+col*4)[0]
            last = struct.unpack_from('<i', vxl, body+stop+col*4)[0]
            if first == last == -1:
                continue
            if not 0 <= first <= last < size-spans:
                raise ValueError('Invalid voxel column')
            p, limit, z = body+spans+first, body+spans+last+1, 0
            while p < limit:
                if p+3 > limit:
                    raise ValueError('Truncated voxel column')
                skip, n = vxl[p:p+2]
                z += skip
                if p+3+n*2 > limit or z+n > nz:
                    raise ValueError('Invalid voxel run')
                idx = col*nz+z
                pixels[idx:idx+n,:2] = np.frombuffer(vxl, 'u1', n*2, p+2).reshape(n,2)
                z += n
                p += 3+n*2
        if pixels[:,0].any():
            result.append(dict(size=[nx,ny,nz], mode=mode, matrix=matrix.ravel().tolist(),
                               texture=put(png(pixels.reshape(-1,width,3)))))
    return result


def model_parts(painter, cfg, image, art, get_part):
    offsets = [ini_integer(s) for s in art.get('TURRETOFFSET', '0').split(',')]
    offsets = (offsets+[0,0,0])[:3]
    body = get_part(painter, image)
    if not body:
        return []
    parts = [dict(sections=body)]
    if yes(cfg.get('TURRET', 'no')):
        for suffix, angle in [('TUR',0), ('BARL',ini_integer(cfg.get('FIREANGLE', '10')))]:
            component = get_part(painter, image+suffix)
            if component:
                parts.append(dict(sections=component, offset=offsets, angle=angle))
    return parts
