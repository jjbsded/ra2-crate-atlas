"""Early terrain thumbnail; final native pixels and picking remain separate."""
import io
import math
from pathlib import Path
from PIL import Image, ImageDraw
from map_storage import atomic_bytes


def terrain(cells, res, theater, tmps, metadata, folder):
    from realmap_render import PaintAssets
    ordered = sorted(cells.values(), key=lambda c: (c['x']+c['y'], c['x']))
    if not ordered:
        return None
    left = min(30*(c['x']-c['y'])-30 for c in ordered)-90
    top = min(15*(c['x']+c['y']-c['level'])-15 for c in ordered)-180
    right = max(30*(c['x']-c['y'])+30 for c in ordered)+90
    bottom = max(15*(c['x']+c['y']-c['level'])+15 for c in ordered)+90
    scale = min(1, 1280/max(right-left, bottom-top))
    image = Image.new('RGBA', (math.ceil((right-left)*scale), math.ceil((bottom-top)*scale)))
    # Reuse decoded TMPs/variants and their surface statistics in the final
    # renderer, rather than loading the same assets twice.
    assets = PaintAssets(res, theater, tmps)
    theater['_previewAssets'] = assets
    thumbnails = {}; colors = {}; pen = ImageDraw.Draw(image)
    for c in ordered:
        key, (parts, *_) = assets.ground(c)
        cx, cy = 30*(c['x']-c['y'])-left, 15*(c['x']+c['y']-c['level'])-top
        if key not in colors:
            base=parts[0][0];colors[key]=base.getpixel((base.width//2,base.height//2))
        # Independently minified transparent diamonds otherwise leave dark
        # seams. A same-terrain underlay fills only this temporary thumbnail.
        pen.polygon([((cx+x)*scale,(cy+y)*scale) for x,y in ((0,-15),(30,0),(0,15),(-30,0))],fill=colors[key])
        for index, (part, dx, dy) in enumerate(parts):
            stamp = key, index
            if stamp not in thumbnails:
                thumbnails[stamp] = part.resize((max(1,round(part.width*scale)), max(1,round(part.height*scale))), Image.Resampling.BILINEAR)
            image.alpha_composite(thumbnails[stamp], (round((cx-30+dx)*scale), round((cy-15+dy)*scale)))
    background = Image.new('RGB', image.size, '#101c25'); background.paste(image, mask=image.getchannel('A'))
    output = io.BytesIO(); background.save(output, format='JPEG', quality=85)
    path = Path(folder)/'loading-preview.jpg'; atomic_bytes(path, output.getvalue())
    return path.name
