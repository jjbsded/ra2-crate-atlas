"""Verify the offline teaching scene without building a release archive."""
import base64
import gzip
import io
import json
from pathlib import Path
import zipfile
import zlib

from PIL import Image

ROOT = Path(__file__).resolve().parent
folder = ROOT/'output'/json.loads((ROOT/'output/latest-release.json').read_text('utf8'))['toy']
original = json.loads((ROOT/'examples/cliff-demo.json').read_text('utf8'))
packed = json.loads(gzip.decompress((folder/'examples/cliff-demo.json.gz').read_bytes()))
textures = original['real'].pop('textures')
converted = packed['real'].pop('textures')
assert original == packed, 'Teaching geometry/rules must remain unchanged'
assert textures.keys() == converted.keys()
for key, uri in textures.items():
    images = [Image.open(io.BytesIO(base64.b64decode(value.split(',', 1)[1]))).convert('RGBA')
              for value in (uri, converted[key])]
    assert images[0].size == images[1].size and images[0].tobytes() == images[1].tobytes(), key

# ZIP uses raw DEFLATE plus 30-byte local and 46-byte directory records.
# Count those bytes, UTF-8 paths, and the end record without writing an archive.
size = 22
paths = [p for p in folder.rglob('*') if p.is_file()]
for path in paths:
    compressor = zlib.compressobj(9, zlib.DEFLATED, -15)
    size += len(compressor.compress(path.read_bytes())+compressor.flush())
    size += 76+2*len(path.relative_to(folder).as_posix().encode('utf8'))
archive = folder.with_suffix('.zip')
actual = None
if archive.is_file():
    with zipfile.ZipFile(archive) as release:
        assert release.read('build-manifest.json') == (folder/'build-manifest.json').read_bytes()
    actual = archive.stat().st_size
assert (actual if actual is not None else size) <= 50_000_000, (actual, size)
result = dict(status='PASS', files=len(paths), estimatedZipBytes=size, releaseZipBytes=actual,
              archiveCreated=False, losslessTextures=len(textures))
out = ROOT/'output/compact-ui-qa'
out.mkdir(exist_ok=True)
(out/'toy-size-estimate.json').write_text(json.dumps(result, indent=2), 'utf8')
print('PASS offline scene,', len(textures), 'lossless textures; estimated ZIP bytes', size)
