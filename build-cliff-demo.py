"""Rebake stock teaching textures without changing saved geometry or gameplay."""
from copy import deepcopy
import json

from realmap_3d import composite, data_url, face_texture, top_texture, wall_texture, surface_height
from realmap_format import sha
from realmap_parser import parse_map
from realmap_sprites import palette, tile_parts
from realmap_terrain_variants import TerrainVariants, variant_index
from runtime_bootstrap import ROOT


ART_FIELDS = {'file', 'subTile', 'texture', 'wallTexture', 'wallFillTexture', 'walls'}


def invariant(scene):
    """Include all mesh vertices and all rules, probabilities and decorations."""
    return dict(cells=[{k:v for k,v in c.items() if k not in ART_FIELDS} for c in scene['cells']],
                reliefs={k:{f:v for f,v in mesh.items() if f!='texture'} for k,mesh in scene['reliefs'].items()},
                center=scene['center'],radius=scene['radius'],bounds=scene['bounds'])


def render_assets(bundle, folder):
    bundle = deepcopy(bundle)
    source = ROOT/bundle['source']; raw = source.read_bytes()
    assert sha(raw)==bundle['sourceSha256'], 'Teaching map source has changed'
    cells,res,theater,_,meta = parse_map(raw,folder,'yr')
    colors = palette(theater['palette']);variants = TerrainVariants(res,theater)
    textures = bundle['real']['textures'];parts_cache={};records={}
    def put(image):
        url=data_url(image);ident=sha(url.encode())[:16];textures[ident]=url;return ident
    def material(c):
        name=variants.file(c);key=name,c['subTile']
        if key not in records:
            raw=variants.raws[name];parts=tile_parts(raw,c['subTile'],colors);parts_cache[key]=parts
            records[key]=dict(texture=put(top_texture(parts if c['slope'] else parts[:1],c['corners'])),
                              wall=put(wall_texture(parts)) if len(parts)>1 and not c['slope'] else None)
        return name,records[key],parts_cache[key]

    real=bundle['real'];before=invariant(real)
    for c in real['cells']:
        original=cells[c['x'],c['y']]
        assert all(c[k]==original[k] for k in ('level','slope','rawLand')), (c['x'],c['y'])
        visual={**original,'corners':c['corners']};name,art,parts=material(visual)
        c.update(file=name,subTile=original['subTile'],texture=art['texture'],wallTexture=art['wall'],walls=[None]*4)
        c.pop('wallFillTexture',None)
        if c.get('relief'):
            # Keep the saved vertex/UV/index buffers. Geometry-compatible TMP
            # variants have exactly the same painted silhouette and dimensions.
            real['reliefs'][c['relief']]['texture']=put(composite(parts)[0])
    walls=[c for c in real['cells'] if records[c['file'],c['subTile']]['wall']]
    tall=[c for c in walls if parts_cache[c['file'],c['subTile']][-1][0].height>=40]
    assert tall, 'No stock cliff-face artwork available'
    lookup={(c['x'],c['y']):c for c in real['cells']}
    for c in real['cells']:
        for pool,field in ((walls,'wallTexture'),(tall,'wallFillTexture')):
            if field=='wallTexture' and c[field]:continue
            nearest=min(pool,key=lambda n:(n['x']-c['x'])**2+(n['y']-c['y'])**2)
            if max(abs(nearest['x']-c['x']),abs(nearest['y']-c['y']))<=3:
                c[field]=records[nearest['file'],nearest['subTile']]['wall']
        for edge,(dx,dy) in enumerate(((0,-1),(1,0),(0,1),(-1,0))):
            n=lookup.get((c['x']+dx,c['y']+dy))
            if not n:continue
            corners=((0,0),(1,0),(1,1),(0,1))
            if max(c['level']+surface_height(c['corners'],u,v)-n['level']-surface_height(n['corners'],u-dx,v-dy)
                   for u,v in (corners[edge],corners[(edge+1)%4]))<=0:continue
            for owner in (n,c):
                parts=parts_cache[owner['file'],owner['subTile']]
                if len(parts)>1 and not owner['slope']:
                    c['walls'][edge]=put(face_texture(c,n,edge,owner,parts));break
    assert invariant(real)==before, 'Real scene geometry or calculation changed'

    single=bundle['single'];before=invariant(single)
    rough=cells[99,105];full_faces=sorted({records[c['file'],c['subTile']]['wall'] for c in tall})
    for c in single['cells']:
        name='clear01.sno' if (c['x'],c['y'])!=(99,105) else rough['file']
        source=dict(c,file=name,subTile=0 if name=='clear01.sno' else rough['subTile'])
        _,art,_=material(source);c['texture']=art['texture']
        c['wallTexture']=full_faces[variant_index(c['x'],c['y'],len(full_faces))]
        if c['level']==6:
            # Use this high cell's actual snowy cliff cap, rather than the
            # ordinary snow variant used by the surrounding flat ground.
            c['texture']=lookup[c['x'],c['y']]['texture']
            c['walls']=[full_faces[variant_index(c['x']+dx,c['y']+dy,len(full_faces))]
                        for dx,dy in ((0,-1),(1,0),(0,1),(-1,0))]
    assert invariant(single)==before, 'Single peak geometry or calculation changed'

    used=set()
    for scene in (real,single):
        for c in scene['cells']:
            used.update(v for k,v in c.items() if k in ('texture','wallTexture','wallFillTexture') and v)
            used.update(v for v in c['walls'] if v)
            used.update(d['texture'] for d in c['decorations'])
        used.update(v['texture'] for v in scene['reliefs'].values())
        scene['metadata']['uniqueTiles']=len({c['texture'] for c in scene['cells']})
    real['textures']={k:textures[k] for k in sorted(used)}
    bundle['artwork']=dict(version=1,theater='SNOW',pipeline='realmap_3d',
        paletteSha256=sha(theater['palette']),variants='coordinate LATTICE8 / PATTERN4',
        files=[dict(file=name,sha256=sha(raw)) for name,raw in sorted(variants.raws.items())])
    return bundle


def main():
    folder=ROOT/'output/cliff-demo-build';folder.mkdir(exist_ok=True)
    target=ROOT/'examples/cliff-demo.json'
    bundle=render_assets(json.loads(target.read_text('utf8')),folder)
    target.write_text(json.dumps(bundle,ensure_ascii=False,separators=(',',':')),'utf8')
    print(f'{target.name}: {target.stat().st_size:,} bytes; geometry/rules/probabilities unchanged; {len(bundle["real"]["textures"])} stock textures')


if __name__=='__main__':main()
