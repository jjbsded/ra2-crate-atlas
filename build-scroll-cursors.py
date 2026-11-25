"""Extract original map pointers and right-scroll cursors without repainting."""
import hashlib
import json
from pathlib import Path

from realmap_resources import resources
from realmap_sprites import palette, shp_frame


def build():
    root = Path(__file__).resolve().parent
    res = resources('yr')
    mixes = ['localmd.mix', 'local.mix', 'cachemd.mix', 'cache.mix', 'conqmd.mix', 'conquer.mix', 'genermd.mix', 'generic.mix']
    raw = res.get(mixes, 'mouse.shp')
    colors_raw = res.get(mixes, 'mousepal.pal')
    colors = palette(colors_raw)
    output = root/'simulation-assets'
    files = {}
    for frame in [0, *range(18, 42), *range(110, 120), *range(385, 394)]:
        image = shp_frame(raw, frame, colors)
        if frame == 0:
            name = 'cursor-map-arrow.png'
        elif frame < 31:
            name = f'cursor-map-select-{frame}.png'
        elif frame <= 40:
            name = f'cursor-map-move-{frame}.png'
        elif frame == 41:
            name = 'cursor-map-blocked.png'
        elif 110 <= frame < 119:
            name = f'cursor-map-deploy-{frame}.png'
        elif frame == 119:
            name = 'cursor-map-no-deploy.png'
        else:
            name = f'cursor-scroll-{frame}.png'
        image.save(output/name)
        files[name] = dict(frame=frame, size=list(image.size), hotspot=[0, 0] if frame == 0 else [image.width//2, image.height//2],
                           sha256=hashlib.sha256((output/name).read_bytes()).hexdigest())
    provenance = dict(source='Original Yuri mouse.shp / mousepal.pal',
                      shpSha256=hashlib.sha256(raw).hexdigest(),
                      paletteSha256=hashlib.sha256(colors_raw).hexdigest(), files=files)
    (output/'scroll-cursors.json').write_text(json.dumps(provenance, indent=2)+'\n', 'utf8')
    print(json.dumps(dict(files=len(files), shpSha256=provenance['shpSha256'], paletteSha256=provenance['paletteSha256'])))


if __name__ == '__main__':
    build()
