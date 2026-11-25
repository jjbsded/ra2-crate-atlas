"""Bake the standing Grizzly's inclined voxel parts into the Toy object atlas."""
import gzip
import hashlib
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image
from realmap_objects import ObjectPainter
from realmap_resources import resources
from realmap_voxel import ramp_pose


def pack_scopes(scopes):
    # Object recipes repeat long names across theaters. Store each key once.
    names = list(scopes)
    keys = dict.fromkeys(k for table in scopes.values() for k in table)
    return [names, {k: [scopes[n].get(k) for n in names] for k in keys}]


def install(directory):
    index = directory/'index.json.gz'
    library = json.loads(gzip.decompress(index.read_bytes()))
    if 'tankRamps' in library:
        return
    patches = {}
    assets, atlases = library['assets'], library['atlases']
    new_images, flat_pages = {}, {}
    scopes = library['components']['scopes']

    class IndexedTank(ObjectPainter):
        def voxel_colors(self, art, obj):
            return [(i, i, i) for i in range(256)], 'indices'

    def frames(parts):
        for part in parts:
            im = part['image']
            if box := im.getbbox():
                yield im.getchannel('R').crop(box), part['x']+box[0], part['y']+box[1], False
        for part in parts:
            im = part['shadow']
            if im is not None and (box := im.getbbox()):
                yield im.crop(box).point(lambda a: int(a != 0)), part['shadowX']+box[0], part['shadowY']+box[1], True

    def verify_flat(ref, frame):
        image, x, y, shadow = frame
        page, sx, sy, w, h = assets[ref[0]]
        if page not in flat_pages:
            with Image.open(directory/atlases[page]['file']) as im:
                flat_pages[page] = im.convert('L')
        assert (w, h) == image.size and ref[1:3] == [x, y] and bool(ref[5:]) == shadow
        assert flat_pages[page].crop((sx, sy, sx+w, sy+h)).tobytes() == image.tobytes()

    def add_frame(img):
        key = img.size, img.tobytes()
        if key not in new_images:
            new_images[key] = len(assets) + len(new_images)
        return new_images[key]

    for version in ('yr', 'ra2'):
        res = resources(version)
        theater = res.theater('TEMPERATE')
        theater['effectiveRules'] = res.rules
        table = scopes[version+'/TEMPERATE']
        with TemporaryDirectory() as temp:
            painter = IndexedTank(res, theater, Path(temp))
            try:
                for facing in range(0, 256, 8):
                    obj = dict(type='MTNK', category='UNITS', x=0, y=0, facing=facing, health=256,
                               mission='Guard', house='CRATE_ATLAS_SIMULATION', upgrades=[])
                    image = painter.art_for('MTNK')[1]
                    key = json.dumps(['UNITS', image, 0, 0, 2, facing//8, '', ''], separators=(',', ':'))
                    body = library['refs'][table['bodies'][key][0]]
                    turret = library['refs'][table['vehicles'][key][0]]
                    refs = [r for r in body+turret if len(r)==5] + [r for r in body+turret if len(r)>5]
                    painter.cells = {(0, 0): {'level': 0, 'slope': 0}}
                    for ref, frame in zip(refs, frames(painter.parts(obj)), strict=True):
                        verify_flat(ref, frame)
                    for slope in (*range(1, 9), *range(13, 17)):
                        painter.cells[0, 0]['slope'] = slope
                        lift = ramp_pose(slope)[2]
                        for ref, frame in zip(refs, frames(painter.parts(obj)), strict=True):
                            img, x, y, _ = frame
                            k = f'{ref[0]}/{facing//8}/{slope}'
                            replacement = [add_frame(img), x-ref[1], y+lift-ref[2]]
                            assert patches.setdefault(k, replacement) == replacement
            finally:
                if painter.voxels:
                    painter.voxels.close()

    edge = 512
    sheet = Image.new('L', (edge, edge))
    x = y = row = 0

    def save_page():
        cropped = sheet.crop((0, 0, edge, y+row))
        buf = io.BytesIO()
        cropped.save(buf, 'PNG', optimize=True)
        data = buf.getvalue()
        name = 'tank-ramps-'+hashlib.sha256(data).hexdigest()[:20]+'.png'
        (directory/name).write_bytes(data)
        atlases.append(dict(file=name, width=edge, height=cropped.height, bytes=len(data)))

    for (size, pixels), identifier in new_images.items():
        w, h = size
        if x+w > edge:
            x, y, row = 0, y+row, 0
        if y+h > edge:
            save_page()
            sheet = Image.new('L', (edge, edge))
            x = y = row = 0
        assert identifier == len(assets)
        sheet.paste(Image.frombytes('L', size, pixels), (x, y))
        assets.append([len(atlases), x, y, w, h])
        x, row = x+w, max(row, h)
    save_page()
    library['tankRamps'] = patches
    library['packedScopes'] = {k: pack_scopes(library.pop(k)) for k in ('scopes', 'invariant')}
    library['packedComponents'] = {k: pack_scopes({name: table.pop(k) for name, table in scopes.items()})
                                   for k in ('bodies', 'turrets', 'voxels', 'vehicles')}
    index.write_bytes(gzip.compress(json.dumps(library, separators=(',', ':')).encode(), 9, mtime=0))
