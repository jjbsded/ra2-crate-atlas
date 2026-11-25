"""Conservative release pruning; never scan user output or original MIX data.

Only generated sprites with verifiable pixel hashes, superseded Toy recipes,
and explicitly identified development-only runtime files may be removed.
"""
from pathlib import Path
import gzip
import hashlib
import json
import re
import shutil
from urllib.parse import unquote, urlsplit


SOURCE_ONLY = frozenset({'mineral-layouts.js', 'build-demo-tank.py'})
_SPRITE = re.compile(r'[0-9a-f]{24}\.png\Z')
_RECIPE = re.compile(r'[0-9a-f]{64}-(ra2|yr)\.json\.gz\Z')
_DOC_LINK = re.compile(r'\[([^\]\n]+)\]\(([^()\s]+)\)')


def complete_documentation(source, package, *, toy=False):
    """Include linked project guides. Historical local outputs stay in the workspace."""
    source, package = Path(source).resolve(), Path(package).resolve()
    pending = [file.relative_to(package) for folder in (package, package/'docs')
               for file in folder.glob('*.md') if (source/file.relative_to(package)).is_file()]
    visited = set()
    while pending:
        name = pending.pop()
        if name in visited:
            continue
        visited.add(name)
        document = source/name

        def resolve_link(match):
            label, link = match.groups()
            url = urlsplit(link)
            if url.scheme or url.netloc or not url.path:
                return match[0]
            target = (document.parent/unquote(url.path)).resolve()
            if not target.is_relative_to(source):
                raise ValueError(f'Document link outside project: {name} → {link}')
            relative = target.relative_to(source)
            if toy and relative == Path('index.html'):
                demo = url.path[:-len('index.html')]+'demo.html'
                if not (package/'demo.html').is_file():
                    raise ValueError('Toy video demo page is missing')
                return f'[{label}]({url._replace(path=demo).geturl()})'
            if target.suffix == '.md' and relative.parent in (Path('.'), Path('docs')) and target.is_file():
                pending.append(relative)
            elif not (package/relative).is_file():
                if relative.parts[0] == 'output' or (target.suffix == '.cmd' and target.is_file()):
                    return f'{label} (`{url.path}`)'
                raise ValueError(f'Missing document link: {name} → {link}')
            return match[0]

        content = document.read_text('utf8')
        linked = _DOC_LINK.sub(resolve_link, content)
        destination = package/name
        destination.parent.mkdir(parents=True, exist_ok=True)
        if linked == content:
            shutil.copyfile(document, destination)
        else:
            destination.write_text(linked, encoding='utf8')
    return visited


def _inside(root, path):
    path = path.resolve()
    if not path.is_relative_to(root):
        raise ValueError('Resource path escapes package: '+str(path))
    return path


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from _strings(item)


def simulation_asset_names(root):
    directory = root/'simulation-assets'
    catalog = json.loads((directory/'catalog.json').read_text('utf8'))
    cursors = json.loads((directory/'scroll-cursors.json').read_text('utf8'))
    images = {v for v in _strings(catalog) if v.endswith('.png')} | set(cursors['files'])
    if any(not re.fullmatch(r'[\w-]+\.png', name) for name in images):
        raise ValueError('Invalid simulation asset filename')
    return sorted(images | {'catalog.json', 'scroll-cursors.json', 'tool-remap.json', 'grid-box.woff', 'cursor-fill.svg'})


def sprite_candidates(root):
    directory = root/'simulation-assets'
    if not directory.exists():
        return {}
    catalog = json.loads((directory/'catalog.json').read_text('utf8'))
    references = {name for name in _strings(catalog) if _SPRITE.fullmatch(name)}
    for name in references:
        path = _inside(root, directory/name)
        if not path.is_file():
            raise ValueError('Missing catalog sprite: '+name)
    # Some tool icons are referenced directly by the frontend, outside the
    # catalog. Preserve direct references too, even if not in today's HTML.
    sources = [p for p in root.iterdir() if p.suffix in ('.js', '.css', '.html', '.py')]
    for folder in ('live', 'toy', 'toy-live'):
        sources.extend(p for p in (root/folder).glob('*.js'))
    for path in sources:
        references.update(re.findall(r'[0-9a-f]{24}\.png', path.read_text('utf8')))
    from PIL import Image
    result = {}
    for path in directory.glob('*.png'):
        if not _SPRITE.fullmatch(path.name) or path.name in references:
            continue
        with Image.open(path) as im:
            generated = hashlib.sha256(im.tobytes()+str(im.size).encode()).hexdigest()[:24]
        if generated == path.stem:
            result[path] = 'unreferenced generated simulation sprite'
    return result


def recipe_candidates(root):
    directory = root/'live/simulation'
    if not directory.exists():
        return {}
    catalog = json.loads((root/'catalog.json').read_text('utf8'))
    if catalog.get('liveOfficial'):
        return {p:'official source now comes from the map file' for p in directory.glob('*.json.gz') if _RECIPE.fullmatch(p.name)}
    reports = {name for entry in catalog['maps'] for variant in entry['variants'].values()
               for name in variant['reports'].values()}
    reports.update(route['path'] for route in catalog.get('legacyReports', []))
    metadata = {}
    for name in reports:
        path = _inside(root, root/name)
        metadata[name] = json.loads(gzip.decompress(path.read_bytes()))['metadata']
    required = {f"{m['sourceSha256']}-{m['version']}.json.gz" for m in metadata.values()}
    for entry in catalog['maps']:
        for version, variant in entry['variants'].items():
            if donor := variant.get('liveFrom'):
                source = entry['variants'][donor]['reports']['ore']
                required.add(f"{metadata[source]['sourceSha256']}-{version}.json.gz")
    for name in required:
        if not (directory/name).is_file():
            raise ValueError('Missing current/legacy simulation recipe: '+name)
    return {p: 'unreferenced official simulation recipe' for p in directory.iterdir()
            if p.is_file() and _RECIPE.fullmatch(p.name) and p.name not in required}


def runtime_candidates(root):
    result = {}
    dlls = root/'runtime/python/DLLs'
    for path in dlls.glob('*'):
        name = path.name.lower()
        if path.is_file() and ((name.startswith('_test') and name.endswith('.pyd')) or
                              name in ('_ctypes_test.pyd', '_tkinter.pyd', 'tcl86t.dll', 'tk86t.dll')):
            result[path] = 'CPython test module or unused Tk backend'
    packages = root/'runtime/python/Lib/site-packages'
    for path in (packages/'PIL').glob('*.pyd'):
        if path.name.startswith(('_avif.', '_imagingtk.')):
            result[path] = 'unused AVIF/Tk image backend (PNG/JPEG/WebP retained)'
    numpy = packages/'numpy'
    for path in numpy.rglob('*'):
        if not path.is_file():
            continue
        parts = path.relative_to(numpy).parts
        if ('tests' in parts or parts[0] == 'f2py' or parts[:2] in (('_core', 'include'), ('_core', 'lib')) or
                (parts[0] == '_core' and re.fullmatch(r'.*_tests\..*\.pyd', path.name))):
            result[path] = 'NumPy tests or extension-compilation resources'
    return result


def candidates(root, edition):
    root = Path(root).resolve()
    if edition not in ('source', 'toy', 'full'):
        raise ValueError('Unknown edition: '+edition)
    result = sprite_candidates(root)
    if edition != 'source':
        result.update({root/name: 'development-only source; no runtime references'
                       for name in SOURCE_ONLY if (root/name).is_file()})
    if edition == 'toy':
        result.update(recipe_candidates(root))
    if edition == 'full':
        result.update(runtime_candidates(root))
    return {_inside(root, path): reason for path, reason in result.items()}


def prune(root, edition, *, backup=None, skip_locked=False):
    root = Path(root).resolve()
    # Compute/validate the complete plan before removing a single file.
    plan = candidates(root, edition)
    rows = [dict(path=p.relative_to(root).as_posix(), size=p.stat().st_size,
                 sha256=hashlib.sha256(p.read_bytes()).hexdigest(), reason=reason)
            for p, reason in sorted(plan.items())]
    if backup is not None:
        backup = Path(backup).resolve()
        if backup.is_relative_to(root) or root.is_relative_to(backup):
            raise ValueError('Backup must be outside the pruned tree')
        for row in rows:
            target = _inside(backup, backup/row['path'])
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                if hashlib.sha256(target.read_bytes()).hexdigest() != row['sha256']:
                    raise ValueError('Backup already contains different bytes: '+str(target))
            else:
                shutil.copy2(root/row['path'], target)
    removed = []
    for row in rows:
        try:
            (root/row['path']).unlink()
        except PermissionError:
            if not skip_locked:
                raise
        else:
            removed.append(row)
    return removed
