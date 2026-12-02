"""Ship official multiplayer source maps and picker previews for browser-local rendering."""
import base64
import gzip
import hashlib
import json

from official_maps import menu_label, select
from local_map_preview import picker_preview


def compressed(directory, prefix, suffix, raw):
    digest = hashlib.sha256(raw).hexdigest()
    path = directory / (prefix + digest + suffix)
    if not path.exists():
        path.write_bytes(gzip.compress(raw, 9, mtime=0))
    return path


def install(site):
    catalog_file = site / 'catalog.json'
    catalog = json.loads(catalog_file.read_bytes())
    folder = site / 'live/official'
    folder.mkdir(exist_ok=True)
    previews = site/'live/previews'
    previews.mkdir(exist_ok=True)
    used_inputs, used_previews = set(), set()
    for entry in catalog['maps']:
        entry['label'] = menu_label(entry)
        for version, variant in entry['variants'].items():
            raw, _, _ = select(entry['id'], version)
            info = picker_preview(raw,version,'multiplayer',variant.get('players',entry['players']),image_format='WEBP')
            encoded = info.pop('image',None)
            if encoded:
                image = base64.b64decode(encoded.split(',',1)[1])
                preview_file = previews/(hashlib.sha256(image).hexdigest()[:24]+'.webp')
                if not preview_file.exists(): preview_file.write_bytes(image)
                used_previews.add(preview_file)
                info['image'] = preview_file.relative_to(site).as_posix()
            variant['preview'] = info
            path = compressed(folder, '', '.map.gz', raw)
            used_inputs.add(path)
            variant['inputSha256'] = path.name.split('.')[0]
            variant.pop('scenes', None)
    for files, used in ((folder.glob('*.map.gz'), used_inputs), (previews.glob('*.webp'), used_previews)):
        for file in files:
            if file not in used:
                file.unlink()
    # Older builds stored cell visibility columns and atlas draw sequences per map.
    # Shared atlas pages and map-picker previews are still consumed by the live renderer.
    for pattern in ('map-visual-*.json.gz', 'map-art-*.bin.gz', 'map-art-*.json.gz'):
        for file in (site/'art').glob(pattern):
            file.unlink()
    catalog['liveOfficial'] = 1
    catalog['precomputed'] = False
    catalog_file.write_text(json.dumps(catalog, separators=(',', ':'), ensure_ascii=False), 'utf8')
    # These generated files belonged to the old report transport only.
    for pattern in ('data/*/*/result.json.gz', 'shared/cells-*.json.gz', 'shared/search-*.bin.gz', 'live/simulation/*.json.gz'):
        for file in site.glob(pattern):
            file.unlink()
