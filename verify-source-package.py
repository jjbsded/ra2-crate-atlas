"""Check the files Git will publish, without staging or changing the index."""
import ast
import json
from pathlib import Path
import runpy
import subprocess

ROOT = Path(__file__).resolve().parent
files = {s.decode('utf8') for s in subprocess.check_output(
    ['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=ROOT).split(b'\0') if s}
# Review the working tree without requiring staging, including intentional
# removal of obsolete generated resources. Required build inputs are checked
# independently below, so deleting an active module still fails verification.
files.difference_update(s.decode('utf8') for s in subprocess.check_output(
    ['git', 'ls-files', '--deleted', '-z'], cwd=ROOT).split(b'\0') if s)
builder = runpy.run_path(str(ROOT/'build-portable.py'))
expected = set(builder['APPLICATION_MODULES']) | set(builder['EXTRA_FILES']) | set(builder['DATA_FILES'])
expected.update(p.relative_to(ROOT).as_posix() for p in builder['frontend_files']())
index_path = 'official-precomputed/manifest.json'
layouts = json.loads((ROOT/index_path).read_bytes())['layouts']
stock_files = {index_path} | {'official-precomputed/'+layout[kind]
                              for layout in layouts.values() for kind in ('report', 'search')}
expected.update(stock_files)
unused = {name for name in files if name.startswith('official-precomputed/')} - stock_files
assert not unused, 'Unreferenced official data in source package: '+str(sorted(unused))
assert not expected-files, 'Git ignores release inputs: '+str(sorted(expected-files))
for name in files:
    assert not name.startswith(('data/', 'profiles/')), 'Personal resources staged: '+name
    if name.startswith('assets/'):
        assert name in {'assets/urban-trees/sprites.zip', 'assets/urban-trees/provenance.json', 'assets/campaign-material-sources.json'}, 'Unreviewed resource staged: '+name
    if name.startswith('simulation-assets/'):
        assert name in expected, 'Unlisted simulation asset staged: '+name
    if name.startswith('output/'):
        assert name in expected, 'Analysis output staged: '+name
    path = ROOT/name
    assert path.is_file() and path.stat().st_size < 50*1024*1024, name
    if path.suffix != '.py':
        continue
    for node in ast.walk(ast.parse(path.read_text('utf8'))):
        imports = [entry.name.split('.')[0]+'.py' for entry in node.names] if isinstance(node, ast.Import) else \
                  [(node.module or '').split('.')[0]+'.py'] if isinstance(node, ast.ImportFrom) else \
                  [node.value] if isinstance(node, ast.Constant) and isinstance(node.value, str) and node.value.endswith('.py') else []
        for dependency in imports:
            if len(dependency) < 200 and (ROOT/dependency).is_file():
                assert dependency in files, f'{name} depends on ignored file {dependency}'
print(f'PASS {len(files)} source files: release inputs and test dependencies included; local outputs/settings excluded')
