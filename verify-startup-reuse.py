"""Identical concurrent work, fresh publication stamps and isolated directory settings."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from time import sleep,perf_counter
from unittest.mock import patch
import json, hashlib, os
import runtime_bootstrap
from map_storage import singleflight
import map_results as M
import realmap_mod as D

calls=[]
@singleflight
@lru_cache(maxsize=2)
def read(key):
    calls.append(key);sleep(.025)
    if key=='bad':raise ValueError('retryable')
    return object()
with ThreadPoolExecutor(max_workers=8) as pool:
    values=list(pool.map(read,['same']*8))
assert calls==['same'] and all(v is values[0] for v in values)
with ThreadPoolExecutor(max_workers=2) as pool:
    list(pool.map(read,['different-a','different-b']))
assert len(calls)==3
for i in range(2):
    try:read('bad')
    except ValueError:pass
assert calls.count('bad')==2
print('PASS identical reads coalesce, independent keys proceed, failures retry')

with TemporaryDirectory() as temporary:
    root=Path(temporary);path=root/'result.json';value={'metadata':{},'cells':[{'x':1,'y':2}]};path.write_text(json.dumps(value),'utf8')
    M.publish_report(path,value,compressed=False)
    with patch.object(M,'read_report',side_effect=AssertionError('Completed report was parsed again')):
        assert M.load_report(path)[0] is value
    original=path.stat()
    same_size={'metadata':{},'cells':[{'x':7,'y':8}]}
    replacement=root/'next.json'
    replacement.write_text(json.dumps(same_size,separators=(',',':')),'utf8')
    os.utime(replacement,ns=(original.st_atime_ns,original.st_mtime_ns))
    replacement.replace(path)
    assert M.load_report(path)[0]==same_size, 'A replacement with preserved size and mtime must invalidate the published report'
    changed={'metadata':{},'cells':[{'x':3,'y':4}]};path.write_text(json.dumps(changed)+' ','utf8')
    assert M.load_report(path)[0]==changed
    print('PASS completed report handoff skips JSON decode and invalidates on file replacement')
    from types import SimpleNamespace
    ini=b'[General]\nCost=250\n'
    resource=SimpleNamespace(rules_bytes=b'baseline',rules={'GENERAL':{'COST':'100'}},theater=lambda _: {'configSha256':'theater'})
    report={'metadata':dict(version='yr',theater='TEMPERATE',sourceSha256=hashlib.sha256(ini).hexdigest(),theaterSha256='theater',rulesSha256=hashlib.sha256(resource.rules_bytes).hexdigest())}
    with patch('realmap_resources.resources',return_value=resource):
        def cost():
            return M.resource_context(report,path)[1]['effectiveRules']['GENERAL']['COST']
        assert cost()=='100'
        (root/'source.map').write_bytes(ini)
        assert cost()=='250'
        (root/'source.map').unlink()
        assert cost()=='100'
    # A completed old decode cannot republish itself over a newer generation.
    raw_report=lambda generation: {'metadata':{'generation':generation},'cells':[]}
    M.write_report(path,raw_report('old'))
    entered,release=Event(),Event()
    index_report=M._index_report
    def delayed(report):
        if report['metadata'].get('generation')=='old':
            entered.set()
            assert release.wait(5)
        return index_report(report)
    with patch.object(M,'_index_report',side_effect=delayed),ThreadPoolExecutor(max_workers=1) as pool:
        reading=pool.submit(M.load_report,path)
        try:
            assert entered.wait(5)
            current=raw_report('new')
            M.publish_report(path,current)
        finally:
            release.set()
        assert reading.result()[0] is current
    with patch.object(M,'read_report',side_effect=AssertionError('Handoff cache miss')):
        assert M.load_report(path)[0] is current
    for i in range(3):
        another=root/f'result-{i}.json'
        M.publish_report(another,raw_report(i))
        assert M.load_report(another)[0]['metadata']['generation']==i
    assert list(M._reports)==[(root/'result-1.json').resolve(),(root/'result-2.json').resolve()]
    print('PASS concurrent replacement beats a delayed disk read, two shared report slots')
    print('PASS recovered optional map source applies its rule overrides and isolates subsequent requests')
    game='D:/SteamLibrary/steamapps/common/Command & Conquer Red Alert II';rows=[]
    with patch.object(D,'ROOT',root),D.lookup_scope():
        for name,selected in [('first-directory',game),('same-directory',game),('builtin',''),('back-to-directory',game)]:
            started=perf_counter();state=D.configure(selected);rows.append({'name':name,'ms':(perf_counter()-started)*1000,'ready':state['ready']})
        assert state['ready'] and state['root'] and (root/'data/game-directory.json').is_file()
    Path('output/startup-qa/directory-switch.json').write_text(json.dumps(rows,indent=2),'utf8');print('PASS isolated real-directory switch',json.dumps(rows))
