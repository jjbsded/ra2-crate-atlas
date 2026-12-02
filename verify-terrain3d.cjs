const assert=require('node:assert/strict');
{
 const {terrainFocus}=require('./terrain3d.js');
 const anchor={x:10.2,y:12.2,level:0},lookup=new Map();
 assert.deepEqual(terrainFocus(lookup,anchor,.5,.5,0,12),anchor,'Void keeps its projected center');
 lookup.set('10,12',{x:10,y:12,level:0});
 lookup.set('12,14',{x:12,y:14,level:4});
 assert.deepEqual(terrainFocus(lookup,anchor,.5,.5,0,12),{x:12.2,y:14.2,level:4},'Foreground plateau covers lower ground');
 lookup.clear();lookup.set('10,12',{x:10,y:12,level:2,corners:[0,1,1,0]});
 const slope=terrainFocus(lookup,{x:10,y:12,level:2},.2,0,0,9);
 assert(Math.abs(slope.level-2.625)<1e-7&&Math.abs(slope.x-10.125)<1e-7,'Oblique ray intersects the ramp');
 lookup.clear();lookup.set('12,14',{x:12,y:14,level:8});
 const cliff=terrainFocus(lookup,anchor,.5,.5,0,12);
 assert(Math.abs(cliff.x-12.5)<1e-7&&Math.abs(cliff.level-4.6)<1e-7,'Center ray meets the exposed cliff face');
}
{
 const {relationOccluded}=require('./terrain3d.js'),H=1/Math.sqrt(6),cell=(x,y,level=0,corners=[0,0,0,0])=>({x,y,level,corners});
 const lookup=new Map([['0,0',cell(0,0,4)]]),bounds=[-1,-2,1,2],center=[0,0];
 assert.equal(relationOccluded({x:0,y:.1,z:-1},{x:0,y:.3,z:1},lookup,center,0,bounds,4*H),true);
 assert.equal(relationOccluded({x:0,y:.1,z:1},{x:0,y:.3,z:1},lookup,center,0,bounds,4*H),false);
 assert.equal(relationOccluded({x:0,y:3,z:-1},{x:0,y:.3,z:1},lookup,center,0,bounds,4*H),false);
 const ramp=new Map([['0,0',cell(0,0,0,[0,1,1,0])]]);
 assert.equal(relationOccluded({x:-.75,y:.05,z:0},{x:1,y:.1,z:0},ramp,center,0,[-1,-1,1,1],H),true);
 console.log('PASS relation occlusion: behind/in front/above a high cell, bilinear ramp and zero ray axes');
}
const {height,decorationSurface,bridgeFold,viewHalfSize,relationships,riskCategory,description,probabilityCells}=require('./terrain3d.js');
{
 const P=require('./probability.js'),D=require('./probability-display.js'),B=require('./buff-reference.js'),cells=[{x:1,y:1,land:0,terms:[[0,1]]},{x:2,y:1,land:2,terms:[]},{x:3,y:1,land:3,terms:[]}],lookup=new Map(cells.map(c=>[`${c.x},${c.y}`,c])),display=D.map({cells,probability:{exact:{denominator:'100',coefficients:[{n:1,r:0,numerator:'1'}]}}});
 const buff={maximum:4,get:(x,y)=>y===1?[0,1,2.5,3][x]||0:0},options={filter:'all',opacity:35,palette:'cool',colorText:true,baselineLayer:false,baselineValues:false,paletteColors:P.paletteSettings()},context={display,lookup,buff,options,mode:'buff'},patch=cells.map(c=>({...c}));
 const before=JSON.stringify(patch),entries=probabilityCells(patch,context);assert.equal(entries.length,3,'Buff cells are not gated by crate probability or passability');
 assert.equal(entries[0].alpha,0);assert.equal(entries[0].label,null);assert.equal(entries[1].label,'2.5×');assert.equal(entries[2].multiplier,3);
 const opacity=P.opacityCurve(4,options.paletteColors);for(const e of entries.slice(1)){assert.equal(e.alpha,D.alpha(.65*opacity(e.multiplier),B.isBaseline(e.multiplier),options.paletteColors.baselineFactor));assert.equal(e.color,B.color(e.multiplier,'cool',4,options.paletteColors));assert.equal(e.textColor,B.textColor(e.multiplier,'cool',4,true,options.paletteColors));}
 const [base]=probabilityCells(patch,{...context,options:{...options,baselineLayer:true,baselineValues:true,colorText:false}});assert.equal(base.label,'1×');assert.equal(base.textColor,options.paletteColors.labelBase);assert.equal(base.alpha,D.alpha(.65*opacity(1),true,options.paletteColors.baselineFactor));
 const zero=probabilityCells(patch,{...context,buff:{...buff,get:()=>0},options:{...options,zeroValues:true}});assert.equal(zero.length,3);assert(zero.every(e=>e.alpha===0&&e.label==='0×'),'zero labels do not enable zero fill');
 const zeroFill=probabilityCells(patch,{...context,buff:{...buff,get:()=>0},options:{...options,zeroLayer:true}});assert(zeroFill.every(e=>e.alpha>0&&e.label===null),'zero fill does not enable zero labels');
 assert.deepEqual(probabilityCells(patch,{...context,options:{...options,filter:'water',threshold:2}}).map(e=>e.cell.x),[2]);assert.deepEqual(probabilityCells(patch,{...context,buff:null}),[]);assert.equal(JSON.stringify(patch),before);
 const shore={...cells[2],land:6},surfaces=[cells[0],cells[1],shore],byPosition=new Map(surfaces.map(c=>[c.x+','+c.y,c]));
 const surfaceDisplay=D.map({cells:surfaces,probability:{exact:{denominator:'100',coefficients:[{n:1,r:0,numerator:'1'}]}}});
 for(const mode of ['crate','buff']){
  for(const [filter,expected] of [['all',[0,2,6]],['water',[2]],['land',[0]]]){
   const painted=probabilityCells(surfaces,{...context,display:surfaceDisplay,mode,lookup:byPosition,options:{...options,filter,zeroLayer:true,zeroValues:true}});
   assert.deepEqual(painted.map(e=>e.cell.land),expected,mode+' / '+filter);
  }
 }
 console.log('PASS: 3D Buff values reuse the field, including occupied/blocked cells, filtering, 1x, palette, text and opacity settings.');
 const units={maximum:2,values:()=>[{unit:{x:2,y:1},value:1.5}]},only=probabilityCells(patch,{...context,units,mode:'units'});assert.equal(only.length,1);assert.equal(only[0].cell.x,2);assert.equal(only[0].multiplier,1.5);assert.equal(only[0].color,B.color(1.5,'cool',2,options.paletteColors));assert.equal(only[0].textColor,B.textColor(1.5,'cool',2,true,options.paletteColors));assert.deepEqual(probabilityCells(patch,{...context,mode:'off'}),[]);
}
{
 const D=require('./probability-display.js'),cells=[{x:1,y:1,land:0,terms:[[0,1]]},{x:2,y:1,land:0,terms:[[0,2]]}],display=D.map({cells,probability:{exact:{denominator:'100',coefficients:[{n:1,r:0,numerator:'1'}]}}}),lookup=new Map(cells.map(c=>[`${c.x},${c.y}`,c]));
 for(const factor of [0,.5,1]){
  const entries=probabilityCells(cells.map(c=>({...c})),{display,lookup,options:{filter:'all',opacity:35,paletteColors:{baselineFactor:factor}}});
  assert(Math.abs(entries[0].alpha-D.alpha(.65,true,factor))<1e-12);assert.equal(entries[1].alpha,.65);
 }
 console.log('PASS: 3D receives baseline factor; 0/50/100 affect only exact 1x.');
}
const low={x:99,y:105,level:2,corners:[0,0,0,0],land:7,postLand:3,marked:true,higher:[[98,106,6]],affected:[]};
const high={x:98,y:106,level:6,corners:[0,0,0,0],land:3,higher:[],affected:[[99,105,2]]};
const lookup=new Map([['99,105',low],['98,106',high]]),original=JSON.stringify([...lookup]);
const deck=decorationSurface(low,{bridge:'high',level:6});
assert.equal(height(deck,.5,.5),6);
assert.equal(height(low,.5,.5),2,'bridge geometry must not raise the underlying map cell');
assert.deepEqual(deck.corners,[0,0,0,0]);
assert.equal(decorationSurface(low,{bridge:'low',level:2}),low);
assert.equal(decorationSurface(low,{flat:true}),low);
for(const axis of ['x','y']){
 const c={x:23,y:23},d={bridge:'high',span:{axis,origin:20,minimum:-2,maximum:2}};
 const delta=bridgeFold(c,d,.5,.5);
 assert.equal(delta,-1.5);
 const u=.5,v=.5,h=4;
 assert.equal(u+delta-(v+delta),u-v,'side fold preserves projected X');
 assert.equal(u+delta+v+delta-(h+2*delta),u+v-h,'side fold preserves projected Y');
 assert.equal(bridgeFold({x:20,y:20},d,.5,.5),0,'road deck remains planar');
}
assert.equal(bridgeFold(low,{bridge:'high'},.5,.5),0,'older static teaching data stays readable');
assert.deepEqual(relationships(low,lookup),{higher:[high],affected:[]});
assert.deepEqual(relationships(high,lookup),{higher:[],affected:[low]});
assert.deepEqual(relationships(low,new Map()),{higher:[],affected:[]});
for(const [u,v,expected] of [[0,0,2],[1,0,3],[1,1,3],[0,1,2],[.5,.5,2.5]])assert.equal(height({...low,corners:[0,1,1,0]},u,v),expected);
assert.match(description(low,{predictionEnabled:true}),/放箱后无法通行/);
assert.match(description(low,{predictionEnabled:true},true),/放箱后无法通行/);
assert.equal(description(low,{previewOnly:true,predictionEnabled:false}),'外观预览');
assert.equal(description(low,{predictionEnabled:false}),'粗糙地面');
assert.equal(description(high,{predictionEnabled:true}),'不可通行地面');
const blocked={...low,marked:false,potentialMarked:true,probability:0,occupied:true};
const shadowed={...low,marked:false,probability:0,primary:false,clearance:{supported:false}};
assert.equal(riskCategory(low),'current');
assert.equal(riskCategory(blocked),'potential');
assert.equal(riskCategory(shadowed),'zero');
assert.equal(riskCategory({...low,probability:0}),'current','exact risk flags take precedence over rounded probability');
assert.equal(riskCategory({...shadowed,probability:1e-4}),'other','unclassified Rough must not be claimed to have zero probability');
assert.equal(riskCategory(high),null);
assert.match(description(blocked,{predictionEnabled:true}),/清空对象后放箱将无法通行/);
assert.match(description({...blocked,land:3},{predictionEnabled:true}),/清空对象后放箱将无法通行/,'clearance risks remain distinct when the current overlay makes the cell Rock');
assert.equal(description(shadowed,{predictionEnabled:true}),'粗糙地面');
assert.equal(JSON.stringify([...lookup]),original,'inspection must not mutate map cells');
for(const radius of [4,6,8,10,15])for(const [w,h]of [[320,380],[736,410],[1180,460]]){
 const half=viewHalfSize(radius,1,w,h);assert.ok(Number.isFinite(half)&&half>0);
 assert.ok(half*w/h>(2*radius+1)*Math.SQRT2/2,'initial view must fit the complete patch at narrow widths');
 assert.equal(viewHalfSize(radius,2,w,h),half/2);
}
if(process.argv[2]){
 const report=JSON.parse(require('node:fs').readFileSync(process.argv[2],'utf8')),cells=report.cells;
 for(const [category,expected] of [['current',report.markers],['potential',report.potentialMarkers]]){
  assert.deepEqual(cells.filter(c=>riskCategory(c)===category).map(c=>[c.x,c.y]),expected,`${category} must match main map markers exactly`);
 }
 const counts={current:0,potential:0,zero:0,other:0};for(const c of cells){const category=riskCategory(c);if(category)counts[category]++;}
 if(report.metadata.sourceSha256==='1098b6556114e5a6da206efc9090852cca4c96c2b683a399cd05aae75a416fa7'){
  assert.deepEqual(counts,{current:13,potential:1,zero:9,other:0},'ice map: preserve all three distinct risk classes');
  assert.equal(riskCategory(cells.find(c=>c.x===109&&c.y===69)),'zero');
 }
 console.log('Saved-map classification:',counts);
 const display=require('./probability-display.js').map(report),lookup=new Map(cells.map(c=>[`${c.x},${c.y}`,c]));
 const options={filter:'all',threshold:0,opacity:45,baselineValues:false,heatmap:false,values:false};
 // 3D receives different cell objects: map back to the exact main-map display
 // entries instead of reusing old N*P multipliers or rounded probabilities.
 const patch=cells.slice(0,2000).map(c=>({...c,multiplier:-1,probability:-1}));
 const before=JSON.stringify(patch),context={display,lookup,options};
 const entries=probabilityCells(patch,context);assert.ok(entries.length>0);
 for(const e of entries){
  const source=lookup.get(`${e.cell.x},${e.cell.y}`),value=display.get(source);
  assert.equal(e.multiplier,value.multiplier);
  assert.equal(e.alpha,display.cellAlpha(source,{opacity:.55}));
  assert.equal(e.label,display.showLabel(source,false)?value.multiplier.toFixed(1)+'×':null);
 }
 const water=probabilityCells(patch,{...context,options:{...options,filter:'water',threshold:2}});
 const baseSource=cells.find(c=>display.get(c).isBaseline);assert(baseSource);
 for(const factor of [0,.5,1]){const [entry]=probabilityCells([{...baseSource}],{...context,options:{...options,paletteColors:{baselineFactor:factor}}});assert.equal(entry.alpha,display.cellAlpha(baseSource,{opacity:.55,baselineFactor:factor}));}
 assert.ok(water.every(e=>e.cell.land===2&&display.meetsThreshold(lookup.get(`${e.cell.x},${e.cell.y}`),2)));
 const allLabels=probabilityCells(patch,{...context,options:{...options,baselineValues:true,opacity:100}});
 assert.ok(allLabels.every(e=>e.label&&e.alpha===0));
 assert.equal(JSON.stringify(patch),before,'3D probability display must not edit patch data');
 assert.deepEqual(probabilityCells([{x:900,y:900}],context),[]);
 console.log('3D probability: exact main-map multipliers, filters, baseline labels and independent toggle passed.');
}
console.log('3D terrain: height, relations, main-map risk alignment and immutable descriptions passed.');
// Border vertices match both neighboring slopes; the rock face exists only on
// the exposed side, even when the two edge heights cross between grid corners.
{
 const {cliffFace}=require('./terrain3d.js');
 const p=(x,y)=>({x,y,z:0});
 for(const faceted of [false,true]){
  assert.equal(cliffFace(p(0,0),p(1,0),p(0,0),p(1,0),0,-1,faceted),null);
  const g=cliffFace(p(0,0),p(1,2),p(0,2),p(1,0),0,-1,faceted,[.2,.25,.4,.5]);
  const points=Array.from({length:g.positions.length/3},(_,v)=>g.positions.slice(3*v,3*v+3));
  for(const [x,y,z] of points){
   assert(x>=.5&&x<=1&&y>=2*(1-x)-1e-8&&y<=2*x+1e-8);
   if(x===.5||x===1||Math.abs(y-2*x)<1e-8||Math.abs(y-2*(1-x))<1e-8)assert.equal(z,0);
  }
  assert(points.some(p=>p[2]>0)===faceted);
  for(let i=0;i<g.indices.length;i+=3){
   const [a,b,c]=g.indices.slice(i,i+3).map(j=>points[j]);
   assert((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])<0,'Non-degenerate, outward-facing triangles');
  }
 }
}
async function cacheChecks(){
 const {create,around,idAt}=require('./terrain3d-cache.js');
 const {createIdleWork}=require('./interaction-priority.js');
 const idle=createIdleWork({request:setImmediate,cancel:clearImmediate,inputPending:()=>false});
 const turn=()=>new Promise(done=>setImmediate(done));
 const cells=[0,7,14,21].map(x=>({x,y:0,level:0,texture:'floor'}));
 const lookup=new Map(cells.map(c=>[c.x+',0',c]));
 const tiles=around(cells[0],lookup,3);
 assert.deepEqual(tiles.map(t=>t.id),['0,0','1,0','2,0','3,0']);
 const calls=[],decoded=[];
 function loadPatch({cell},{signal}){
  let finish;const result=new Promise(resolve=>{finish=resolve;});
  calls.push({cell,signal,finish:()=>finish({cells:[cell],textures:{floor:{width:2,height:2},unused:{width:400,height:400}},metadata:{}})});
  return result;
 }
 const make=(budget=3500,interruptible=false)=>create({context:{},idle,budget,interruptible,loadPatch,decode:textures=>{
  decoded.push(Object.keys(textures));return Object.entries(textures);
 }});
 const cache=make();idle.setBusy('edit',true);
 cache.warm('first',()=>tiles.slice(0,1));await turn();assert.equal(calls.length,0);
 idle.setBusy('edit',false);await turn();assert.equal(calls.length,1);
 idle.setBusy('edit',true);calls[0].finish();await turn();assert.equal(decoded.length,0,'Delay speculative native decode during editing');
 const result=await cache.read(tiles[0]);assert.equal(result.owned[0],cells[0]);
 assert.deepEqual(decoded,[['floor']]);assert.equal(await cache.read(tiles[0]),result,'Promoted work is cached');
 const read=async tile=>{const p=cache.read(tile);await turn();calls.at(-1).finish();return p;};
 await read(tiles[1]);await cache.read(tiles[0]);await read(tiles[2]);
 assert(cache.has(tiles[0].id)&&!cache.has(tiles[1].id)&&cache.has(tiles[2].id),'Demand hits refresh recency');
 idle.setBusy('edit',false);cache.warm('other',()=>[tiles[3]]);await turn();calls.at(-1).finish();await turn();
 assert(!cache.has(tiles[3].id)&&cache.has(tiles[0].id)&&cache.has(tiles[2].id),'Prefetch cannot evict viewed art');
 cache.warm('changed view',()=>[tiles[3]],id=>id===tiles[2].id);await turn();
 calls.at(-1).finish();await turn();
 assert(cache.has(tiles[3].id)&&cache.has(tiles[2].id)&&!cache.has(tiles[0].id),'A new selection can reclaim space outside its view');
 const pending=cache.read(tiles[0]);await turn();const obsolete=calls.at(-1);cache.dispose();obsolete.finish();
 await assert.rejects(pending,{name:'AbortError'});assert(!cache.has(tiles[2].id));
 const local=make(3500,true);local.warm('toy',()=>[tiles[0]]);await turn();
 const first=calls.at(-1);idle.setBusy('camera',true);assert(first.signal.aborted);first.finish();await turn();
 assert(!local.has(idAt(0,0)));idle.setBusy('camera',false);await turn();assert.notEqual(calls.at(-1),first);
 calls.at(-1).finish();await turn();assert(local.has(idAt(0,0)));local.dispose();
 // Revisit native PNG patches even after their larger decoded images are evicted.
 let nativeReads=0;
 const pngHistory=create({context:{},budget:16000,loadPatch:async({cell})=>{
  nativeReads++;return {cells:[cell],textures:{floor:'data:image/png;base64,AA=='},metadata:{}};
 },decode:async()=>[['floor',{width:52,height:52}]]});
 await pngHistory.read(tiles[0]);await pngHistory.read(tiles[1]);
 assert(!pngHistory.has(tiles[0].id));
 await pngHistory.read(tiles[0]);assert.equal(nativeReads,2);
 pngHistory.dispose();await assert.rejects(pngHistory.read(tiles[0]),{name:'AbortError'});
 // Two chunks request the same native asset before its first decode completes.
 const png='0123456789abcdef',raw=c=>({cells:[{...c,texture:png}],metadata:{},textures:{[png]:'data:image/png;base64,test'}});
 let finishDecode,decodes=0,bulk=0;
 const shared=create({context:{},budget:500000,loadPatch:async({cell})=>raw(cell),
  decode:async sources=>{decodes++;await new Promise(done=>{finishDecode=done;});return Object.keys(sources).map(id=>[id,{width:16,height:16}]);},
  loadBatch:async(ctx,requests,signal,known)=>{
   bulk++;assert.deepEqual(known,[png]);return {textures:{},patches:requests.map(({cell})=>raw(cell))};
  }});
 const p0=shared.read(tiles[0]),p1=shared.read(tiles[1]);await turn();assert.equal(decodes,1);
 finishDecode();const [s0,s1]=await Promise.all([p0,p1]);assert.equal(s0.images[0][1],s1.images[0][1]);
 shared.prefetch(tiles.slice(2));await Promise.all(tiles.slice(2).map(t=>shared.read(t)));
 assert.equal(bulk,1);assert.equal(decodes,1);
 for(const t of tiles)assert(shared.has(t.id));
 shared.dispose();
 let version='first',invalidations=0;
 const revised=create({context:{},budget:500000,onInvalid(){invalidations++;revised.dispose();},
  loadPatch:async({cell})=>({...raw(cell),resourceRevision:version}),
  decode:async sources=>Object.keys(sources).map(id=>[id,{width:16,height:16}])});
 await revised.read(tiles[0]);assert.equal(revised.revision,'first');
 version='second';
 await assert.rejects(revised.read(tiles[1]),{name:'AbortError'});assert.equal(invalidations,1);
 assert(!revised.has(tiles[0].id));
 console.log('PASS 3D cache: single-flight promotion, bounded LRU, asset pruning, idle admission, cancellation and retry.');
}
cacheChecks().catch(error=>{console.error(error);process.exitCode=1;});
