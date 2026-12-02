"""Publish the sole Toy product, with official results and local map analysis."""
import argparse
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import struct
import os
import subprocess
import re
import tempfile
import runtime_bootstrap
from realmap_resources import resources, THEATERS, THEATERS_BY_VERSION
from realmap_parser import TRANSLATION
import toy_live_materials
import toy_live_objects
import toy_live_walls
from toy_original import capture_stamp
from realmap_voxel_lighting import MODEL
from toy_artwork import unit_visual_symbols

ROOT = Path(__file__).resolve().parent


def stock(output):
    summary = {}
    for version in ('ra2', 'yr'):
        res = resources(version)
        data = dict(version=version, visualFields=toy_live_materials.VISUAL, unitSymbols=unit_visual_symbols(res.rules, res.art), rules=res.rules, art=res.art,
                    rulesSha256=hashlib.sha256(res.rules_bytes).hexdigest(), theaters={})
        for name in THEATERS:
            if version == 'ra2' and name not in ('SNOW', 'TEMPERATE', 'URBAN'):
                continue
            theater = res.theater(name)
            files = {}
            definitions = []
            for _, filename, _ in theater['definitions']:
                if filename not in files:
                    try:
                        raw = res.get(theater['tilemix'], filename)
                        nx, ny, width, height = struct.unpack_from('<4I', raw)
                        assert (width, height) == (60, 30) and nx*ny <= 10000
                        parts = []
                        for sub in range(nx*ny):
                            offset, = struct.unpack_from('<I', raw, 16+4*sub)
                            parts.append([TRANSLATION[raw[offset+41]], raw[offset+42]] if offset and offset+952 <= len(raw) else None)
                        files[filename] = parts
                    except (ValueError, AssertionError, IndexError, struct.error):
                        files[filename] = None
                definitions.append(filename)
            data['theaters'][name] = dict(definitions=definitions, tiles=files, sha256=theater['configSha256'])
        payload=gzip.compress(json.dumps(data,separators=(',', ':'),ensure_ascii=False).encode(),9,mtime=0)
        (output/f'stock-{version}.json.gz').write_bytes(payload)
        summary[version] = len(payload)
    return summary


def refresh_catalog(out, baseline=None):
    """Refresh menu entries while retaining old deep links."""
    from official_maps import catalog
    path=out/'catalog.json'
    if not path.exists():return False
    previous=json.loads(path.read_text('utf8'));official=catalog()
    if previous.get('comparison')==official.get('comparison') and 'legacyReports' in previous:return False
    lookup={(v,s['file']):s for e in previous['maps'] for v,s in e['variants'].items()}
    modes=previous.get('scope',{}).get('modes',['standard','teamgame'])
    entries=[]
    for entry in official['maps']:
        if entry['mode'] not in modes:continue
        variants={}
        for version,source in entry['variants'].items():
            old=lookup.get((version,source['file']))
            if old is None:
                old=next((lookup[version,s['file']] for s in entry.get('sources',[])
                          if s['version']==version and (version,s['file']) in lookup),None)
            if old is not None:
                variants[version]={k:v for k,v in source.items() if k not in ('path','archive','sha256','crateFingerprint')}
                variants[version].update(file=old['file'],reports=old['reports'])
                if old.get('liveFrom'):
                    variants[version]['liveFrom']=old['liveFrom']
        for version,source in entry['variants'].items():
            if version in variants:continue
            donor=next((v for v in variants if entry['variants'][v]['crateFingerprint']==source['crateFingerprint']),None)
            variants[version]={k:v for k,v in source.items() if k not in ('path','archive','sha256','crateFingerprint')}
            if donor is not None:
                variants[version].update(reports=variants[donor]['reports'],liveFrom=donor)
            else:
                variants[version]['reports']={layout:f"data/{entry['id']}-{version}/{layout}/result.json.gz" for layout in ('ore','clear')}
        entries.append({**entry,'variants':variants})
    initial=next((e['id'] for e in entries if previous.get('default')==e['id'] or previous.get('default') in e.get('aliases',[])),entries[0]['id'])
    data={**previous,'maps':entries,'default':initial,'comparison':official['comparison'],
          'modes':[m for m in official['modes'] if any(m['id'] in e['modes'] for e in entries)]}
    data['counts']={**previous['counts'],'entries':len(entries),'variants':sum(len(e['variants']) for e in entries)}
    # Existing result URLs contain baked directory IDs, not the catalog IDs.
    # Whitelist only known former routes; do not accept arbitrary local paths.
    old_maps=list(previous['maps'])
    if baseline is not None and (baseline/'catalog.json').exists():
        old_maps+=json.loads((baseline/'catalog.json').read_text('utf8'))['maps']
    old_routes=list(previous.get('legacyReports',[]))
    for entry in old_maps:
        for version,variant in entry['variants'].items():
            if variant.get('liveFrom'):continue
            old_routes.extend(dict(version=version,file=variant['file'],layout=layout,path=path)
                              for layout,path in variant['reports'].items())
    owners={(s['version'],s['file']):e for e in entries for s in e.get('sources',[])}
    active={path for e in entries for s in e['variants'].values() if not s.get('liveFrom') for path in s['reports'].values()}
    legacy={}
    for route in old_routes:
        owner=owners.get((route['version'],route['file']))
        if owner is not None and route['path'] not in active:
            legacy[route['path']]={**route,'id':owner['id']}
    data['legacyReports']=list(legacy.values())
    path.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':')),'utf8')
    return True


def palette_emissive_colors():
    from realmap_sprites import palette
    result = {}
    for version, climates in THEATERS_BY_VERSION.items():
        res = resources(version)
        for climate in sorted(climates):
            theater = res.theater(climate)
            tables = {}
            for key, default in [('overlay', theater['stem']+'.pal'), ('iso','iso'+theater['ext']+'.pal'), ('unit','unit'+theater['ext']+'.pal')]:
                colors = palette(res.get(['cachemd.mix', 'cache.mix'], theater['palettes'].get(key, default)))
                # An RGB atlas can identify only unambiguous emissive entries.
                emissive = set(colors[240:255]) - set(colors[1:240]) - {colors[255]}
                tables[key] = sorted((r<<16)|(g<<8)|b for r,g,b in emissive)
            result[version+'/'+climate] = tables
    return result


def data_revision(out):
    # Directory regrouping/renaming changes selection and report metadata even
    # when every baked probability and atlas byte can be reused unchanged.
    revision=hashlib.sha256((out/'catalog.json').read_bytes())
    for path in sorted((out/'live').rglob('*'))+sorted((out/'data').rglob('result.json.gz'))+sorted((out/'simulation-assets').glob('*')):
        if path.is_file():revision.update(path.relative_to(out).as_posix().encode()+b'\0'+path.read_bytes())
    return revision.hexdigest()[:12]


def frontend(source, out, campaign_source=None):
    builder=importlib.import_module('build-toy')
    for name in ('shipyard-rules.js','map-measurements.js'):
        shutil.copy2(ROOT/name,out/name)
    refresh_catalog(out, source)
    from toy_live_official import install as install_official
    from toy_campaign_materials import build as install_campaign
    install_official(out)
    directory = out/'live'
    from toy_live_tank_ramps import install
    install(directory/'objects')
    from toy_voxel_models import build as install_voxels
    install_voxels(directory/'objects')
    install_campaign(directory, campaign_source or ROOT.parent.parent/'Extracted-RA2-MIX-Maps/Maps')
    from toy_scenery_shadows import build as install_scenery_shadows
    install_scenery_shadows(directory)
    for name in ('original-terrain3d.js', 'terrain-artwork.js', 'terrain3d-patch.js', 'toy.css', 'toy-host.js'):
        shutil.copy2(ROOT/'toy'/name, out/name)
    for path in (ROOT/'toy-live').iterdir():
        if path.is_file():shutil.copy2(path,directory/path.name)
    (out/'about.html').write_text((directory/'guide.html').read_text('utf8').replace('href="../','href="').replace('src="../','src="'),'utf8')
    # Adapt the shared full-edition UI for browser-local Toy analysis.
    html=builder.page(ROOT/'maps.html')
    html=html.replace('树木与可摧毁建筑按清除后通过；岩石、矿石钻井、单位及其他阻挡物保留。',
                      '忽略载具、步兵和飞行器的占用；树木与可摧毁建筑按清除后通过，岩石、矿石钻井及其他阻挡物保留。')
    html=html.replace('<script src="realmap-ui.js', '<script src="live/ground-surfaces.js"></script><script src="live/mixed-painter.js"></script><script src="live/raster.js"></script><script src="live/components.js"></script><script src="live/objects.js"></script><script src="live/artwork.js"></script><script src="live/report-transfer.js"></script><script src="live/platform.js"></script><script src="realmap-ui.js',1)
    html=html.replace('</body>','<script src="live/page.js"></script></body>')
    (out/'maps.html').write_text(html,'utf8')
    ui=(ROOT/'realmap-ui.js').read_text('utf8')
    ui=ui.replace("platform?_t('预计算地图已加载')", "platform?(data.metadata.liveComputed?_t('本地计算完成 / Local analysis complete'):_t('预计算地图已加载'))")
    (out/'realmap-ui.js').write_text(ui,'utf8')
    reader=(ROOT/'map-results.js').read_text('utf8').replace('if(data.rendering.original){', 'if(data.metadata.liveComputed&&!data.rendering.original){({im,objectImage}=await root.CrateLiveArtwork.create(data,{signal}));}else if(data.rendering.original){',1)
    (out/'map-results.js').write_text(reader,'utf8')
    shutil.copy2(ROOT/'map-details.js',out/'map-details.js')
    shutil.copy2(ROOT/'i18n-en.js',out/'i18n-en.js')
    shutil.copy2(ROOT/'toy/toy-page.js',out/'toy-page.js')
    shutil.copy2(ROOT/'toy/toy-platform.js',out/'toy-platform.js')
    original=(ROOT/'toy/original-artwork.js').read_text('utf8').replace('root.CrateToyOriginal={create,get,sprite,canvas,', 'root.CrateToyOriginal={create,get,sprite,canvas,page,makeSource,register:(report,scene)=>scenes.set(report,scene),')
    original=original.replace('function paint(ctx,indices){for', 'function paint(ctx,indices){if(scene.paint){scene.paint(ctx,indices,sequence);return;}for')
    (out/'original-artwork.js').write_text(original,'utf8')
    (out/'static-codec.js').write_text((ROOT/'toy/static-codec.js').read_text('utf8')+'\n'+(directory/'search-codec.js').read_text('utf8'),'utf8')
    # Version every changed import, including worker dependencies. The site can
    # be replaced at the same Toy URL without mixing old code and new encoding.
    def version(path):return hashlib.sha256(path.read_bytes()).hexdigest()[:12]
    worker=(ROOT/'toy/data-worker.js').read_text('utf8').replace("'static-codec.js'", "'static-codec.js?v="+version(out/'static-codec.js')+"'")
    (out/'data-worker.js').write_text(worker,'utf8')
    worker=(directory/'worker.js').read_text('utf8')
    stock_versions=json.dumps({v:version(directory/f'stock-{v}.json.gz') for v in ('ra2','yr')})
    worker=worker.replace("'stock-'+version+'.json.gz'","'stock-'+version+'.json.gz?v='+"+stock_versions+"[version]")
    worker=re.sub(r"'([^']+\.js)'",lambda m:"'"+m[1]+'?v='+version(directory/m[1])+"'",worker)
    (directory/'worker.js').write_text(worker,'utf8')
    raster=re.sub(r"'([^']+\.js)'",lambda m:"'"+m[1]+'?v='+version(directory/m[1])+"'",(directory/'raster-worker.js').read_text('utf8'))
    (directory/'raster-worker.js').write_text(raster,'utf8')
    # Incremental refreshes can leave sprites/recipes from former catalogs.
    # Prune before computing the data revision so browsers see the final tree.
    # Formation badges are canvas shapes. Drop their retired bitmaps from the staged site.
    for name in ('formation-armor.webp', 'formation-speed.webp', 'formation-shield.png'):
        (out/'simulation-assets'/name).unlink(missing_ok=True)
    from package_resources import prune
    prune(out, 'toy')
    # The shared material lookup compresses substantially better with a longer
    # Deflate search. Keep standard gzip so every existing browser can read it.
    sevenzip=shutil.which('7z') or Path(os.environ.get('ProgramFiles',''))/'7-Zip/7z.exe'
    if Path(sevenzip).is_file():
        for materials in (directory/'materials.json.gz', directory/'objects/voxel-models.json.gz'):
            previous=materials.read_bytes()
            raw=gzip.decompress(previous)
            packed=subprocess.run([sevenzip,'a','-an','-tgzip','-mx=9','-mfb=258','-mpass=6','-si','-so'],
                              input=raw,stdout=subprocess.PIPE,check=True).stdout
            if len(packed)<len(previous):
                if gzip.decompress(packed)!=raw:raise ValueError('Shared material index failed gzip verification')
                materials.write_bytes(packed)
    boot=(source/'toy-boot.js').read_text('utf8')
    revision=data_revision(out)
    boot+='\nObject.assign(CrateWebConfig,'+json.dumps(dict(theatersByVersion=THEATERS_BY_VERSION,workerVersion=version(out/'data-worker.js'),catalogVersion=revision,liveVersion=revision,paletteEmissive=palette_emissive_colors()))+');\n'
    (out/'toy-boot.js').write_text(boot,'utf8')
    def asset_version(match):
        path=out/match[2]
        return match[1]+'="'+match[2]+'?v='+version(path)+'"' if path.is_file() else match[0]
    html=html.replace('<script src="live/artwork.js">','<script src="live/sprite-state.js"></script><script src="live/artwork.js">')
    html=re.sub(r'(src|href)="([^"?]+\.(?:js|css))(?:\?[^\"]*)?"',asset_version,html)
    (out/'maps.html').write_text(html,'utf8')
    (out/'index.html').write_text(html,'utf8')
    demo=builder.page(ROOT/'index.html',True).replace('</body>','<script src="live/demo-page.js"></script></body>')
    (out/'demo.html').write_text(re.sub(r'(src|href)="([^"?]+\.(?:js|css))(?:\?[^\"]*)?"',asset_version,demo),'utf8')
    builder.cliff_frontend(out, asset_version)

def refresh_ui(args):
    """Build against a private site copy before updating the published site and ZIP."""
    out = args.output.resolve()
    archive = args.archive.resolve() if args.archive else Path(str(out)+'.zip')
    source = args.source.resolve()
    if source.is_relative_to(out) or out.is_relative_to(source):
        raise ValueError('Use a separate non-nested output directory')
    if archive.is_relative_to(out) or archive.is_relative_to(source):
        raise ValueError('ZIP output must be outside the site and source directories')
    archive.parent.mkdir(parents=True, exist_ok=True)
    old_manifest = (out/'build-manifest.json').read_bytes()
    old_files = json.loads(old_manifest)['files']
    with tempfile.TemporaryDirectory(dir=out.parent) as work, tempfile.TemporaryDirectory(dir=archive.parent) as packed:
        stage = Path(work)/'site'
        shutil.copytree(out, stage)
        staged_archive = Path(packed)/archive.name
        staged_args = argparse.Namespace(**vars(args))
        staged_args.output, staged_args.archive = stage, staged_archive
        _refresh_ui(staged_args)
        new_files = json.loads((stage/'build-manifest.json').read_bytes())['files']
        changes = [(stage/name, out/name) for name, digest in new_files.items()
                   if old_files.get(name) != digest]
        changes.extend([(stage/'build-manifest.json', out/'build-manifest.json'),
                        (staged_archive, archive),
                        (staged_archive.with_suffix('.zip.sha256'), archive.with_suffix('.zip.sha256'))])
        changes.extend((None, out/name) for name in old_files.keys()-new_files.keys())
        importlib.import_module('build-toy').publish_files(changes, expected_manifest=(out/'build-manifest.json', old_manifest))
    print(f'Published {out} and {archive}', flush=True)


def _refresh_ui(args):
    """Refresh runtime UI/remapping over verified, unchanged baked data.

    Generation fingerprints remain those of the data's actual build. This is
    not a substitute for rebuilding rules, geometry or original stock pixels.
    """
    from datetime import datetime, timezone
    source=args.source.resolve();out=args.output.resolve()
    manifest=json.loads((out/'build-manifest.json').read_text('utf8'))
    if manifest.get('edition')!='toy' or not manifest.get('localAnalysis'):
        raise ValueError('Refresh requires a completed Toy build')
    base_manifest=json.loads((source/'build-manifest.json').read_text('utf8'))
    for field in ('modelSourceSha256','artworkSourceSha256'):
        if manifest.get(field)!=base_manifest.get(field):
            raise ValueError('UI source must belong to the same verified baked data')
    for folder,index in ((source,base_manifest),(out,manifest)):
        for name,digest in index['files'].items():
            p=(folder/name).resolve()
            if not p.is_relative_to(folder) or hashlib.sha256(p.read_bytes()).hexdigest()!=digest:
                raise ValueError('Toy build file failed verification: '+name)
    builder=importlib.import_module('build-toy')
    for name in builder.FRONTEND:shutil.copy2(ROOT/name,out/name)
    for name in ('simulation-mode.md','incremental-probability.md','probability-model.md','random-crate-generation.md','random-crate-generation.en.md','buff-expectation-performance.md','right-scroll.md'):
        shutil.copy2(ROOT/'docs'/name,out/'docs'/name)
    if getattr(args, 'refresh_runtime', False):
        # Update browser-local analysis and the separate missing-sprite
        # supplement. Existing official reports/atlases keep their build IDs.
        supplement = toy_live_walls.build(out/'live')
        manifest['materialSupplementSourceSha256'] = supplement['sourceSha256']
        manifest['runtimeUpdatedAt'] = datetime.now(timezone.utc).isoformat()
        shutil.copy2(ROOT/'assets/urban-trees/provenance.json',out/'live/urban-trees-provenance.json')
    shutil.copytree(ROOT/'simulation-assets',out/'simulation-assets',dirs_exist_ok=True)
    for name in ('Start Toy.cmd','serve-toy.ps1'):shutil.copy2(ROOT/'toy'/name,out/name)
    frontend(source,out,getattr(args,'campaign_source',None))
    manifest['liveParserSha256'] = hashlib.sha256((out/'live/parser.js').read_bytes()).hexdigest()
    manifest['uiUpdatedAt']=datetime.now(timezone.utc).isoformat()
    manifest['simulationRemap']='stripe-3-yellow-black-fixed'
    builder.finalize(out,manifest,args.archive)


def build(args):
    source=args.source.resolve();out=args.output.resolve()
    source_manifest=json.loads((source/'build-manifest.json').read_text('utf8'))
    if source_manifest.get('artworkStyle')!='original' or source_manifest.get('liveAnalysisExperiment'):
        raise ValueError('Use the internal original-art build stage as the source')
    if source_manifest.get('voxelLightingModel')!=MODEL or source_manifest.get('artworkSourceSha256')!=capture_stamp():
        raise ValueError('Rebuild the internal artwork stage with the current painter before publishing Toy')
    for name,checksum in source_manifest['files'].items():
        path=(source/name).resolve()
        assert path.is_relative_to(source) and hashlib.sha256(path.read_bytes()).hexdigest()==checksum,'Source package changed: '+name
    if out==source or out.is_relative_to(source) or source.is_relative_to(out):
        raise ValueError('Use a separate non-nested output directory')
    if not out.exists():shutil.copytree(source,out)
    elif not (out/'build-manifest.json').is_file():raise ValueError('Output is not a Toy build')
    else:
        previous=json.loads((out/'build-manifest.json').read_text('utf8'))
        if any(previous.get(key)!=source_manifest.get(key) for key in ('modelSourceSha256','artworkSourceSha256')):
            raise ValueError('Output contains an older base/atlas set; choose a new output directory')
    # Refresh shared UI even when reusing the final output directory. Analysis
    # The shared artwork below has its own cache/rebuild rules.
    for path in source.iterdir():
        if path.is_file() and path.suffix in ('.html', '.js', '.css'):
            shutil.copy2(path,out/path.name)
    directory=out/'live';directory.mkdir(exist_ok=True)
    sizes=stock(directory)
    def cached_step(module, target, callback):
        stamp=out.with_name(out.name+'-'+target+'.stamp')
        digest=hashlib.sha256(Path(module.__file__).read_bytes()+(source/'build-manifest.json').read_bytes()).hexdigest()
        if not stamp.is_file() or stamp.read_text('utf8')!=digest or not (directory/'materials.json.gz').is_file():
            callback();stamp.write_text(digest,'utf8')
    cached_step(toy_live_materials,'materials',lambda:toy_live_materials.build(source,directory,args.cache.resolve()))
    toy_live_walls.build(directory)
    shutil.copy2(ROOT/'assets/urban-trees/provenance.json',directory/'urban-trees-provenance.json')
    objects=directory/'objects';objects.mkdir(exist_ok=True)
    object_stamp=out.with_name(out.name+'-objects.stamp')
    object_digest=hashlib.sha256(Path(toy_live_objects.__file__).read_bytes()+toy_live_objects.frame_stamp().encode()+(directory/'materials.json.gz').read_bytes()).hexdigest()
    if not (objects/'index.json.gz').is_file() or not object_stamp.is_file() or object_stamp.read_text('utf8')!=object_digest:
        toy_live_objects.build(objects,args.object_cache.resolve());object_stamp.write_text(object_digest,'utf8')
    shutil.copytree(ROOT/'simulation-assets',out/'simulation-assets',dirs_exist_ok=True)
    frontend(source, out,getattr(args,'campaign_source',None))
    manifest=json.loads((source/'build-manifest.json').read_text('utf8'))
    manifest['edition']='toy'
    manifest['localAnalysis']=True
    # Retained as a data-format compatibility flag, not a product edition.
    manifest['liveAnalysisExperiment']=1
    manifest['liveObjectSourceSha256']=toy_live_objects.frame_stamp()
    # Full self-contained fork, including stock rule/terrain metadata. No MIX,
    # native interpreter or analysis service is included in the upload ZIP.
    manifest['zipBudgetBytes']=50000000
    builder=importlib.import_module('build-toy')
    for name in ('Start Toy.cmd', 'serve-toy.ps1'):
        shutil.copy2(ROOT/'toy'/name, out/name)
    builder.finalize(out,manifest,args.archive)
    print('Stock metadata compressed bytes:',sizes)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=ROOT/'output/toy-build/artwork')
    parser.add_argument('--output',type=Path,default=ROOT/'output/toy')
    parser.add_argument('--archive',type=Path,help='Optional ZIP path outside the site directory')
    parser.add_argument('--cache',type=Path,default=ROOT/'output/toy-cache')
    parser.add_argument('--object-cache',type=Path,default=ROOT/'output/toy-live-object-cache')
    parser.add_argument('--campaign-source',type=Path,help='Original MAPS01/MAPS02/mapsmd03 MIX directory, or extracted archive folders')
    parser.add_argument('--refresh-ui',action='store_true',help='Refresh the browser UI and verify the original official artwork')
    parser.add_argument('--refresh-probabilities',action='store_true',help='Compatibility alias for refreshing browser-local analysis')
    parser.add_argument('--refresh-runtime',action='store_true',help='Refresh browser-local analysis and missing-sprite supplement; retain original baked data fingerprints')
    args=parser.parse_args()
    (refresh_ui if args.refresh_ui or args.refresh_runtime or args.refresh_probabilities else build)(args)
