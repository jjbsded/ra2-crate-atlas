/* Bulk bridge damage, startup rubble and magnetic erase; shared Full/Toy delta. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),M=require('./simulation-model.js');
const template=JSON.parse(fs.readFileSync('output/simulation-20261104/source.json','utf8')),cases=[];
function fixture(){
 const s=structuredClone(template),base=s.cells.find(c=>c.usable&&c.rawLand===0&&c.overlay===255);
 s.cells=[];for(let x=10;x<=50;x++)for(let y=10;y<=50;y++)s.cells.push({...base,x,y,overlay:255,overlayData:0,overlayName:null,bridge:null,terrain:null});
 s.map={MAP:structuredClone(template.map.MAP),STRUCTURES:{},UNITS:{},INFANTRY:{},AIRCRAFT:{},TERRAIN:{}};return s;
}
function record(name,s,m){const data=M.materialize(s,m.plan);cases.push({name,source:s,plan:m.plan,map:data.map,cells:data.cells.map(c=>[`${c.x},${c.y}`,c.overlay,c.overlayData])});}
function history(m,before,after){assert(m.undo());assert.deepEqual(m.plan,before);assert(m.redo());assert.deepEqual(m.plan,after);assert(M.create(m.source).import(after));assert.deepEqual(M.create(m.source).normalized(after),after);}
for(const axis of ['x','y'])for(const material of [24,237,74,205]){
 const s=fixture(),at=(i,w)=>axis==='x'?[20+i,20+w]:[20+w,20+i],cell=(i,w)=>{const [x,y]=at(i,w);return s.cells.find(c=>c.x===x&&c.y===y);},low=material>=74&&material!==237;
 for(let i=0;i<7;i++)for(let w=low?-1:-2;w<=1;w++){
  const c=cell(i,w);if(low){const n=i===0?(axis==='x'?18:22):i===6?(axis==='x'?20:24):i===4?(axis==='x'?26:27):(axis==='x'?0:9);c.overlay=material+n;c.overlayData=w+1;}
  else if(w===0){c.overlay=material+(axis==='y'?1:0);c.overlayData=0;}
 }
 const [x,y]=at(2,0);s.map.UNITS.rider=['Americans','MTNK',256,x,y,0,'Guard','None',0,-1,0,1,1,0].join(',');
 s.cells.find(c=>c.x===12&&c.y===12).tileIndex=9876; // Fixed TMP terrain remains unchanged.
 const m=M.create(s),before=m.plan;assert(m.quick('bridges'));const after=m.plan,state=m.current();
 for(let i=0;i<7;i++)for(let w=low?-1:0;w<=(low?1:0);w++){
  const [cx,cy]=at(i,w),c=state.cells.get(`${cx},${cy}`);assert.equal(c.overlay,low?material+(i===0?(axis==='x'?19:23):i===6?(axis==='x'?21:25):axis==='x'?26:27):255,`${axis}/${material}/${i}`);
 }
 assert.equal(after.objects['UNITS/rider'],'remove');assert.equal(state.cells.get('12,12').tileIndex,9876);
 history(m,before,after);assert.equal(m.quick('bridges'),false,'Already broken bridges add no history');record(`bridges-${axis}-${material}`,s,m);
}
for(const low of [false,true])for(const protection of ['IMMUNE','STRENGTH']){
 const s=fixture(),types=Object.entries(s.rules.OVERLAYTYPES).sort((a,b)=>Number(a[0])-Number(b[0])).map(([,v])=>v.toUpperCase()),protectedIndex=low?79:237;
 s.rules[types[protectedIndex]]={...s.rules[types[protectedIndex]],[protection]:protection==='IMMUNE'?'yes':'0'};
 for(let i=0;i<5;i++)for(let w=low?-1:0;w<=(low?1:0);w++){const c=s.cells.find(c=>c.x===20+i&&c.y===20+w);c.overlay=i===2?protectedIndex:low?74:24;c.overlayData=low?w+1:0;}
 const m=M.create(s);assert(m.quick('bridges'));for(let w=low?-1:0;w<=(low?1:0);w++){assert.equal(m.current().cells.get(`22,${20+w}`).overlay,protectedIndex);assert(!m.plan.overlays[`22,${20+w}`],'Protected bridge owner/projected strip unchanged');}
 assert.equal(m.current().cells.get('20,20').overlay,low?100:255);record(`bridges-protected-${low}-${protection}`,s,m);
}
{
 const s=fixture();s.rules.QA_BUILDING={...s.rules.GAPOWR,IMAGE:'QA_BUILDING',LEAVERUBBLE:'yes',IMMUNE:'no',STRENGTH:'100'};s.art.QA_BUILDING={FOUNDATION:'1x1'};s.rules.QA_IMMUNE={...s.rules.QA_BUILDING,IMMUNE:'yes'};
 for(const[id,type,hp,x]of [['old-rubble','QA_BUILDING',0,20],['living','QA_BUILDING',256,22],['immune','QA_IMMUNE',256,24]])s.map.STRUCTURES[id]=['Americans',type,hp,x,20,0,'None',1,0,1,0,0,'None','None','None',0,0].join(',');
 const rubbleTypes=Object.entries(s.rules.OVERLAYTYPES).sort((a,b)=>Number(a[0])-Number(b[0])).map(([,v])=>v.toUpperCase()),originalRubble=s.cells.find(c=>c.x===30&&c.y===30);originalRubble.overlay=rubbleTypes.indexOf('RUBBLE_OVERLAY');originalRubble.overlayData=3;
 const m=M.create(s);assert(m.quick('buildings'));assert.equal(m.plan.objects['STRUCTURES/living'],'rubble');assert(!m.plan.objects['STRUCTURES/old-rubble']);assert(!m.plan.objects['STRUCTURES/immune']);record('normal-buildings',s,m);
 const before=m.plan;assert(m.quick('buildings','chrono'));assert.equal(m.plan.objects['STRUCTURES/living'],'remove');assert(!m.plan.objects['STRUCTURES/old-rubble']);assert(!m.plan.objects['STRUCTURES/immune']);assert.equal(m.current().cells.get('30,30').overlay,originalRubble.overlay);assert(!m.plan.overlays['30,30']);history(m,before,m.plan);record('chrono-generated-rubble',s,m);
 const chrono=M.create(s);assert(chrono.quick('buildings','chrono'));assert(!chrono.plan.objects['STRUCTURES/old-rubble']);record('chrono-original-buildings',s,chrono);
}
{
 const s=fixture();s.rules.QA_BUILDING={...s.rules.GAPOWR,IMAGE:'QA_BUILDING',LEAVERUBBLE:'yes',IMMUNE:'no',STRENGTH:'100'};s.art.QA_BUILDING={FOUNDATION:'2x2'};s.rules.QA_IMMUNE={...s.rules.QA_BUILDING,IMMUNE:'yes'};
 s.rules.QA_MINE={SPAWNSTIBERIUM:'yes',IMMUNE:'yes',STRENGTH:'0'};s.rules.QA_LIGHT={INVISIBLEINGAME:'yes',IMMUNE:'yes',STRENGTH:'0',LIGHTINTENSITY:'0.01'};
 s.map.STRUCTURES.normal='Americans,QA_BUILDING,256,20,20,0,None,1,0,1,0,0,None,None,None,0,0';s.map.STRUCTURES.immune='Americans,QA_IMMUNE,256,24,20,0,None,1,0,1,0,0,None,None,None,0,0';
 s.rules.MTNK.IMMUNE='yes';s.rules.E1.IMMUNE='yes';s.rules.ORCA.IMMUNE='yes';
 s.map.UNITS.tank='Americans,MTNK,256,20,24,0,Guard,None,0,-1,0,0,1,0';s.map.INFANTRY.soldier='Americans,E1,256,21,24,3,Guard,0,None,0,-1,0,0';s.map.AIRCRAFT.air='Americans,ORCA,256,22,24,0,Guard,None,0,-1,0,0,1,0';
 s.map.TERRAIN['28020']='QA_MINE';s.map.TERRAIN['28021']='QA_LIGHT';s.map.TERRAIN['28022']='TREE01';
 const types=Object.entries(s.rules.OVERLAYTYPES).sort((a,b)=>Number(a[0])-Number(b[0])).map(([,v])=>v.toUpperCase());
 for(const[x,y,name]of [[30,30,'GAWALL'],[31,30,types.find(n=>/^(TIB|GOLD)\d+$/.test(n))]]){const c=s.cells.find(c=>c.x===x&&c.y===y);c.overlay=types.indexOf(name);assert(c.overlay>=0,name);}
 const bridge=s.cells.find(c=>c.x===33&&c.y===33);bridge.overlay=24;bridge.overlayData=0;
 const all=s.cells.map(c=>`${c.x},${c.y}`),m=M.create(s);assert(m.place('MTNK',40,40));assert(m.place('GAPOWR',35,40));const before=m.plan;
 assert(m.paint(all,'magnet'));const after=m.plan;assert.equal(m.current().objects.length,0);assert.equal(after.placements.length,0);assert(Object.keys(after.overlays).length>0);for(const o of M.objects(s))assert.equal(after.objects[o.id],'magnet',o.id);
 assert.equal(m.current().cells.get('33,33').overlay,255);assert.equal(m.current().cells.get('30,30').overlay,255);assert.equal(m.current().cells.get('31,30').overlay,255);history(m,before,after);record('magnetic-all',s,m);
 assert(m.paint(['24,20'],'restore'));assert(!m.plan.objects['STRUCTURES/immune']);assert(m.current().objects.some(o=>o.id==='STRUCTURES/immune'));record('magnetic-restored',s,m);
 const normal=M.create(s);normal.paint(all,'chrono');for(const id of ['STRUCTURES/immune','UNITS/tank','INFANTRY/soldier','AIRCRAFT/air','TERRAIN/28020','TERRAIN/28021'])assert(!normal.plan.objects[id],id+' stays immune to chrono');
 assert.throws(()=>M.create(s).import({...after,objects:{...after.objects,'UNITS/missing':'magnet'}}));assert.throws(()=>M.create(s).import({...after,objects:{...after.objects,'UNITS/tank':'other'}}));
}
{
 const s=fixture();
 s.map.TERRAIN={'20020':'TIBTRE01','20021':'TRFF01','20022':'MOD_SIGN'};
 // A map record may exist even when its terrain type is absent from the registry.
 const m=M.create(s),before=m.plan,mineId='TERRAIN/20020',get=id=>m.current().objects.find(o=>o.id===id);
 const box=m.copySelection({x:20,y:20},{x:22,y:20});
 assert.deepEqual(box.items.map(o=>o.type),['TIBTRE01','TRFF01','MOD_SIGN']);
 assert(m.moveObject(get(mineId),21,20));assert.equal(m.current().cells.get('20,20').terrain,'TRFF01');
 history(m,before,m.plan);record('terrain-swap',s,m);
 assert(m.paint(['21,20'],'restore'));assert.deepEqual(m.plan,before);
 assert(m.deleteSelection(box));assert.equal(m.copySelection(box,{x:22,y:20}).items.length,0);
 assert(m.pasteObjects(box,25,24));const pasted=m.plan;assert(M.create(s).import(pasted));
 for(const [i,type] of ['TIBTRE01','TRFF01','MOD_SIGN'].entries())assert.equal(m.current().cells.get((25+i)+',24').terrain,type);
 const copiedMine=m.current().occupants.get('25,24')[0];assert(copiedMine.mine);record('terrain-cut-paste',s,m);
 assert(m.moveObject(copiedMine,35,30));assert.equal(get(copiedMine.id).type,'TIBTRE01');assert(M.create(s).import(m.plan));assert(m.undo());
 const copy=m.copySelection({x:25,y:24},{x:27,y:24});assert(m.deleteSelection(copy));
 assert(m.paint(box.keys,'restore'));assert.deepEqual(m.plan,before);
 assert(m.moveObject(get(mineId),36,30));const move=m.plan;
 assert(m.paint(['36,30'],'restore'));assert.deepEqual(m.plan,before);assert(m.undo());assert.deepEqual(m.plan,move);
 assert(!m.paint(['36,30'],'restore',{allows:k=>k==='36,30'}),'operation region protects the other end of the move');
 const broken=structuredClone(pasted);broken.placements.find(p=>p.type==='MOD_SIGN').template=mineId;
 assert.throws(()=>m.import(broken));
}
// Real maps mix low-bridge art IDs within one three-frame section.
for(const axis of ['x','y'])for(const base of [74,205]){
 const s=fixture(),points=(x,y)=>[-1,0,1].map(i=>[x+(axis==='y'?i:0),y+(axis==='x'?i:0)]),
  ids=[2,0,3].map(n=>base+n+(axis==='y'?9:0)),source=points(20,20),dest=points(30,30);
 source.forEach(([x,y],i)=>{const c=s.cells.find(c=>c.x===x&&c.y===y);Object.assign(c,{overlay:ids[i],overlayData:i});});
 const m=M.create(s),data=(xy)=>xy.map(([x,y])=>{const c=m.current().cells.get(x+','+y);return [c.overlay,c.overlayData];});
 const frames=ids.map((n,i)=>[n,i]),empty=source.map(()=>[255,0]);
 const span=m.overlayAt(...source[0]),box=m.copySelection({x:20,y:20},{x:20,y:20});
 assert.deepEqual(span.bridgeParts.map(p=>[p.index,p.frame]),frames);assert.equal(box.items.length,1);
 assert.equal(m.copySelection({x:source[0][0],y:source[0][1]},{x:source[2][0],y:source[2][1]}).items.length,1);
 assert(m.place(span.type,30,30,{object:m.registered.get('OVERLAY/'+span.type)}));
 assert.deepEqual(data(dest),frames.map(([,f])=>[ids[1],f]));
 assert(m.paint([dest[2].join(',')],'restore'));assert.deepEqual(data(dest),empty);
 assert(m.pasteObjects(box,30,30));assert.deepEqual(data(dest),frames);
 assert(!m.moveCheck(span,30,30).allowed);assert(!m.moveCheck(span,30,30,null,true).allowed);
 assert(m.deleteSelection({items:[m.overlayAt(...dest[2])]}));assert.deepEqual(data(dest),empty);
 const end=source[2];assert(m.paint([end.join(',')],'normal'));
 assert.deepEqual(data(source),frames.map(([,f])=>[base+(axis==='y'?27:26),f]));
 assert(m.paint([source[0].join(',')],'chrono'));assert.deepEqual(data(source),empty);
 assert(m.paint([end.join(',')],'restore'));assert.deepEqual(data(source),frames);
 assert(m.moveObject(m.overlayAt(...end),30,30));assert.deepEqual(data(dest),frames);assert.deepEqual(data(source),empty);
 const moved=m.plan;assert(m.undo());assert.deepEqual(data(source),frames);assert(m.redo());assert(M.create(s).import(moved));
 record('mixed-low-span-'+axis+'-'+base,s,m);
}
{
 const s=fixture(),m=M.create(s),high=m.registered.get('OVERLAY/BRIDGE1');
 const wall=m.registered.get('OVERLAY/GAWALL');assert(m.place(wall.type,20,18,{object:wall}));
 assert(m.place(high.type,20,20,{object:high}));
 const span=m.overlayAt(20,18),cut=m.copySelection({x:20,y:18},{x:20,y:18});
 assert.equal(span.type,'BRIDGE1');assert.equal(span.footprint.length,4);assert.equal(span.bridgeParts.length,1);
 assert.deepEqual(cut.items.map(o=>o.type),['BRIDGE1','GAWALL']);
 assert(!m.moveCheck(span,20,18).allowed);
 assert(!m.moveCheck(m.overlayAt(20,20),20,18).exchange);
 assert(m.place(wall.type,30,30,{object:wall}));
 assert(!m.moveCheck(m.overlayAt(30,30),20,20).allowed);
 assert(!m.moveCheck(span,30,30).allowed);
 assert(!m.place(high.type,11,10,{object:high,ignoreObstacles:true}));
 assert(m.paint(['20,18'],'normal'));assert.equal(m.overlayAt(20,18).type,'GAWALL');
 assert.equal(m.current().cells.get('20,20').overlay,255);
 assert(m.undo());assert(m.paint(['20,19'],'restore'));assert.equal(m.overlayAt(20,18).type,'GAWALL');
 assert(!m.overlayAt(20,19));assert(!m.overlayAt(20,20));
 record('high-span-underlay',s,m);
}
if(process.argv[2]){fs.mkdirSync(path.dirname(process.argv[2]),{recursive:true});fs.writeFileSync(process.argv[2],JSON.stringify(cases));}
console.log('PASS both bridge orientations/materials, fixed approaches, startup rubble, immune magnetic targets, restore, atomic history and delta roundtrip');
