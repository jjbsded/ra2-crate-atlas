/* Assemble a standard map report so every viewer feature uses one result. */
(function(root){
 'use strict';
 const P=root.CrateLiveParser||(typeof require==='function'?require('./parser.js'):null),S=root.CrateLiveSolver||(typeof require==='function'?require('./solver.js'):null),F=root.CrateLiveFormat||(typeof require==='function'?require('./format.js'):null);
 const ramps=[[0,0,0,0],[0,1,1,0],[0,0,1,1],[1,0,0,1],[1,1,0,0],[0,0,1,0],[0,0,0,1],[1,0,0,0],[0,1,0,0],[0,1,1,1],[1,0,1,1],[1,1,0,1],[1,1,1,0],[0,1,2,1],[1,0,1,2],[2,1,0,1],[1,2,1,0],[0,1,0,1],[1,0,1,0],[0,1,0,1],[1,0,1,0]];
 const surfaces=ramps.map(h=>Object.freeze([Object.freeze([[0,-15-15*h[0]],[30,-15*h[1]],[0,15-15*h[2]],[-30,-15*h[3]]].map(Object.freeze))])),zeroOffset=Object.freeze([0,0]);
 const completedLayouts=new WeakMap();
 function unitChanges(before,after){
  before||={objects:{},overlays:{},placements:[]};if(!after||JSON.stringify(before.objects)!==JSON.stringify(after.objects)||JSON.stringify(before.overlays)!==JSON.stringify(after.overlays))return null;
  const unit=o=>['UNITS','INFANTRY','AIRCRAFT'].includes(o.category);
  if(JSON.stringify(before.placements.filter(o=>!unit(o)))!==JSON.stringify(after.placements.filter(o=>!unit(o))))return null;
  const previous=new Map(before.placements.filter(unit).map(o=>[o.id,o])),changed=new Set(),add=o=>changed.add(P.key(o.x,o.y));
  for(const o of after.placements.filter(unit)){const old=previous.get(o.id);if(!old||JSON.stringify(old)!==JSON.stringify(o)){add(o);if(old)add(old);}previous.delete(o.id);}for(const o of previous.values())add(o);
  return changed;
 }
 function grid(cells){const data=new Uint8Array(262144);for(const c of cells)data[P.key(c.x,c.y)]=(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);return data;}
 function navigation(cells,rules,mode,theater,approximate=false,missingUnitTypes=[]){const missingUnits=new Set(missingUnitTypes),flags=new Uint8Array(cells.length),destroyable=cfg=>cfg&&Object.keys(cfg).length&&!F.yes(cfg.IMMUNE)&&F.number(cfg.STRENGTH??1)>0;
  for(let i=0;i<cells.length;i++){const c=cells[i];if(c.terrainError||!Number.isInteger(c.slope)||c.slope<0||c.slope>20)continue;const overlay=c.overlayRuleUnknown?null:rules[c.overlayName]||null,high=P.high(c),wall=c.wall||F.yes(overlay?.WALL)||F.yes(overlay?.LEGALTARGET)&&(/^FENCE\d+$/i.test(c.overlayName||'')||/^FENCE\d+$/i.test(overlay?.IMAGE||'')),cleared=(high&&['BRIDGE1','BRIDGE2','BRIDGEB1','BRIDGEB2'].includes(c.overlayName))||(wall&&destroyable(overlay)),land=P.landAfter(c.rawLand,c.slope,cleared?null:overlay,c.higher,mode),foot=F.number(rules[P.LANDS[land].toUpperCase()]?.FOOT??0)>0,categories=new Map(c.removable.map(o=>[o.type,o.category]));
   const blocked=layer=>{if(c.assumedRetry||c.occupancyUnknown||(c['occupied'+layer]&&!c['objects'+layer].length))return true;for(const kind of c['objects'+layer]){const cfg=rules[kind]||{};if(categories.get(kind)==='unit'||missingUnits.has(kind))continue;if(categories.get(kind)==='terrain'&&(P.tree(kind,cfg)&&destroyable(cfg)||!(F.integer(cfg[theater==='SNOW'?'SNOWOCCUPATIONBITS':'TEMPERATEOCCUPATIONBITS']??7)&7)))continue;if(categories.get(kind)==='building'&&destroyable(cfg))continue;return true;}return false;};
   let value=!blocked('Ground')&&(!wall||cleared)?(land===2?2:foot?1:0):0;if(land===6)value|=4;if(![2,6].includes(land)&&![2,6].includes(c.rawLand))value|=16;if(high&&F.number(rules.ROAD?.FOOT??0)>0&&!blocked('Deck'))value|=8;flags[i]=value;
  }let binary='';for(const v of flags)binary+=String.fromCharCode(v);return{version:4,count:flags.length,flags:btoa(binary),model:'foot-ignore-units-destructible-trees-buildings-layered',approximate};
 }
 async function clearance(parsed,maximum,progress,cacheOptions,input,currentSearch){
  const{cells,rules,metadata:meta,crateNames}=parsed,data=new Uint8Array(262144),candidates=new Map(),postBlocked=new Map();let unknown=0;
  const keep=c=>{data[P.key(c.x,c.y)]=(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);unknown++;};
  for(const c of cells){
   c.potentialMarked=false;delete c.clearance;
   if(c.riskKnown===false||c.assumedRetry){keep(c);continue;}
   try{
    const mineral=c.removable.some(o=>o.category==='mineral'),name=mineral?null:c.overlayName,id=P.key(c.x,c.y);let land=c.land,track=c.track,foot=c.foot,floating=c.float,post=c.postLand,candidate=c.usable&&!c.wall;
    // Removing units/buildings/trees changes occupation, not tile costs or the
    // crate's post-land rule. Reuse those already validated parser results;
    // minerals are the exception because clearing them removes an overlay.
    if(mineral){land=P.landAfter(c.rawLand,c.slope,null,c.higher,meta.cliffBackImpassability);const cost=rules[P.LANDS[land].toUpperCase()]||{},crate=rules[crateNames[+(land===2)]];track=P.high(c)||F.number(cost.TRACK??0)!==0;foot=P.high(c)||F.number(cost.FOOT??0)!==0;floating=P.high(c)||F.number(cost.FLOAT??0)!==0;candidate=c.usable;if(!crate||!F.yes(crate.CRATE)||F.yes(crate.WALL))throw Error('Unknown cleared-cell crate rule');post=P.landAfter(c.rawLand,c.slope,crate,c.higher,meta.cliffBackImpassability);}
    if(!postBlocked.has(post)){const cost=rules[P.LANDS[post].toUpperCase()]||{};postBlocked.set(post,F.number(cost.TRACK??0)===0&&F.number(cost.FOOT??0)===0);}const blocked=postBlocked.get(post);
    data[id]=(candidate?(+track|(+floating<<1)):0)|(+c.primary<<2)|(+ (land===2)<<3);
    const transition=!P.high(c)&&candidate&&!name&&c.slope<=4&&land!==3&&post===3&&(track||foot)&&blocked;
    if(c.removable.length||transition)c.clearance={land,postLand:post,rockTransition:transition,supported:false};if(transition)candidates.set(id,c);
   }catch(error){keep(c);}
  }
  if(candidates.size){const saved=cacheOptions?await root.CrateIncrementalProbability.cached(cacheOptions.key,data,[],maximum,()=>{},{...cacheOptions,kind:'clearance'}):null,binary=saved?.binary||(data.every((value,i)=>value===input[i])?currentSearch:S.search(data,maximum,()=>{}));if(saved)(meta.incrementalProbability||={}).clearance=saved.stats;let at=0,origin=0;while(at<binary.length){const n=binary[at++];for(let i=0;i<n;i++){const c=candidates.get(binary[at++]);if(c&&!c.clearance.supported){c.potentialMarked=!c.marked;c.clearance.supported=true;c.clearance.witness={origin:[origin%maximum+1,Math.floor(origin/maximum)+1],candidateIndex:i,candidateCount:n};}}origin++;}}
  return {model:meta.approximate?'readable-objects-cleared':'all-supported-objects-cleared',probabilityComputed:false,...(meta.approximate?{approximate:true,unknownCellCount:unknown}:{}),description:'假设预置建筑、单位、矿物与树木完全清空，不留废墟；当前概率仍按当前布局。 / Clear all preset objects without debris; current probabilities are unchanged.',removedCellCount:cells.filter(c=>c.removable.length).length};
 }
 async function solve(parsed,cacheOptions,progress,valid){
  const {cells,metadata}=parsed,maximum=metadata.size[2]+metadata.size[3]-1;
  const input=grid(cells);
  const saved=cacheOptions?await root.CrateIncrementalProbability.cached(cacheOptions.key,input,cells,maximum,progress,cacheOptions):null;
  const binary=saved?.binary||S.search(input,maximum,progress);
  const calculated=saved?.calculated||S.calculate(binary,cells,maximum**2,progress);
  if(!valid())throw new DOMException('Superseded analysis','AbortError');
  if(saved)metadata.incrementalProbability={current:saved.stats};
  const markers=[],shadowed=[];
  for(const c of cells){
   Object.assign(c,calculated.results.get(P.key(c.x,c.y))||{probability:0,multiplier:0,oneAttemptProbability:0,terms:[]});
   c.marked=!!(c.rockTransition&&c.terms.length);
   if(c.marked)markers.push([c.x,c.y]);
   else if(c.rockTransition&&c.candidate&&(c.track||c.float))shadowed.push([c.x,c.y]);
  }
  progress('整理来源与区域通行 / Preparing origins and region routes',84);
  const clear=await clearance(parsed,maximum,progress,cacheOptions,input,binary);
  return {saved,binary,calculated,computed:{probability:calculated.probability,markers,zeroProbabilityRockCandidates:shadowed,
   potentialMarkers:cells.filter(c=>c.potentialMarked).map(c=>[c.x,c.y]),clearance:clear}};
 }
 function rangeCamera(cells,m,ox,oy){
  const[l,t,w,h]=m.visibleRect,W=m.size[2],bounds=[30*(2*l-W)+ox,15*(W+2*t-5)+oy,60*w,30*h+135];for(const c of cells){const x=30*(c.x-c.y)+ox,y=15*(c.x+c.y-c.level)+oy;c.cameraCoverage=x+30>bounds[0]&&x-30<bounds[0]+bounds[2]&&y+15>bounds[1]&&y-30<bounds[1]+bounds[3]?1:0;c.visibleBand=!!c.cameraCoverage&&!c.usable&&y<=15*(W+2*m.visibleRect[1]+1)+oy;}
  return bounds;
 }
 async function projectRange(base,index,hash){
  const {size,viewRanges}=base.metadata,localSize=viewRanges[index].rect;
  const metadata={...base.metadata,viewRangeIndex:index,sourceSha256:hash,localSize,visibleRect:P.rect(size,localSize)};
  const cells=base.cells.map(previous=>{
   const c={...previous};c.usable=P.usable(c,size[2],metadata.visibleRect);c.candidate=c.usable&&!c.occupied&&!c.wall;return c;
  });
  const rules=base.rules,crate=rules.CRATERULES||{},crateNames=[crate.CRATEIMG||'CRATE',crate.WATERCRATEIMG||'WCRATE'].map(n=>n.toUpperCase());
  const {binary,computed,calculated}=await solve({metadata,cells,rules,crateNames},null,()=>{},()=>true);
  const cameraRect=rangeCamera(cells,metadata,...base.origin);
  const fields=['usable','candidate','cameraCoverage','visibleBand','probability','multiplier','oneAttemptProbability','terms','marked','potentialMarked','clearance'];
  const changes=[];
  cells.forEach((cell,i)=>{
   const old=base.cells[i],row=[i,0];
   fields.forEach((name,bit)=>{
    const a=old[name],b=cell[name];
    if(a===b||typeof b==='object'&&JSON.stringify(a)===JSON.stringify(b))return;
    row[1]|=1<<bit;row.push(b);
   });
   if(row[1])changes.push(row);
  });
  return {packet:{parent:base.metadata.sourceSha256,metadata:{viewRangeIndex:index,sourceSha256:hash,localSize,visibleRect:metadata.visibleRect},
   cameraRect,computed,fields,changes},
   search:binary.buffer,maximumNumerator:calculated.maximumNumerator};
 }
 function presentation(parsed){const{cells,metadata:m}=parsed;let minx=Infinity,miny=Infinity,maxx=-Infinity,maxy=-Infinity;for(const c of cells){const x=30*(c.x-c.y),y=15*(c.x+c.y-c.level);minx=Math.min(minx,x-120);maxx=Math.max(maxx,x+120);miny=Math.min(miny,y-195);maxy=Math.max(maxy,y+105);c.surface=surfaces[c.slope]||surfaces[0];c.visibleSurface=c.surface;c.surfaceVisibility=1;c.labelOffset=zeroOffset;}
  const ox=-minx,oy=-miny,bounds=rangeCamera(cells,m,ox,oy);
  const hidden=parsed.convertedOverlays.concat(parsed.hiddenObjects);
  return{version:1,width:maxx-minx,height:maxy-miny,origin:[ox,oy],rasterScale:1,cameraRect:bounds,visualObjects:parsed.visualObjects,spriteSignatures:parsed.spriteSignatures,spriteFoundations:parsed.spriteFoundations,spriteNoShadow:parsed.spriteNoShadow,simplified:{version:1,style:'cell-materials',objects:parsed.objects},missingSprites:[],objects:{total:parsed.objects.length,requested:parsed.objects.length+hidden.length,rendered:parsed.objects.length,warnings:[],missing:[],hidden,records:[]},fullyHidden:0,partiallyHidden:0,objectStyle:'procedural fallback geometry; analytical rules are independent'};
 }
 async function analyze(bytes,stock,{version='yr',minerals=true,filename='map.yrm',progress=()=>{},source=null,plan=null,incremental=false,force=false,valid=()=>true}={}){const started=performance.now(),sourceSha256=source?.sourceSha256||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join(''),parsed=P.parse(bytes,stock,version,minerals,filename,progress,{source,plan,sourceSha256,reuseSource:incremental}),{cells,metadata}=parsed;metadata.sourceSha256=sourceSha256;
  if(metadata.viewRanges?.length>1){
   let family=source?.rangeFamilySha256||sourceSha256;
   if(bytes&&metadata.viewRangeIndex>0&&!source?.rangeFamilySha256){
    const suffix=new TextDecoder().decode(bytes.subarray(-40)).match(/\r\n;CrateAtlas-View=\d{1,5}\r\n$/);
    if(suffix){
     const original=bytes.subarray(0,bytes.length-suffix[0].length);
     family=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',original)),v=>v.toString(16).padStart(2,'0')).join('');
    }
   }
   metadata.rangeFamilySha256=parsed.source.rangeFamilySha256=family;
  }
  if(!valid())throw new DOMException('Superseded analysis','AbortError');
  const cacheOptions=incremental?{key:JSON.stringify([sourceSha256,version,minerals,stock.rulesSha256,metadata.theater,stock.theaters?.[metadata.theater]?.sha256]),force}:null;
  const {saved,binary,calculated,computed}=await solve(parsed,cacheOptions,progress,valid);const rendering=presentation(parsed);metadata.elapsedSeconds=(performance.now()-started)/1000;
  const report={schemaVersion:metadata.approximate?3:2,model:metadata.approximate?'approximate-unknown-failure':(version==='yr'?'original-YR-1.001':'original-RA2-1.006')+'-static-next-crate',metadata,rendering,...computed,cells,regionNavigation:navigation(cells,parsed.rules,metadata.cliffBackImpassability,metadata.theater,metadata.approximate,metadata.missingUnitTypes)};
  // Unit footprints do not depend on the small client-side tree/ore artwork
  // context. Rules, art definitions and the immutable terrain owner do.
  const previous=completedLayouts.get(parsed.source.cells),layoutContext=JSON.stringify([version,minerals]);let comparison=null;
  if(incremental&&!force&&valid()&&previous?.stock===stock&&previous.source.map===parsed.source.map&&previous.source.rules===parsed.source.rules&&previous.source.art===parsed.source.art&&previous.context===layoutContext&&!metadata.approximate&&!previous.report.metadata.approximate&&saved?.changedDestinations&&previous.probabilityToken===saved.previousToken){
   const dirty=unitChanges(previous.plan,plan);if(dirty){for(const id of saved.changedDestinations)dirty.add(id);comparison={base:previous.report,indices:[]};for(let i=0;i<cells.length;i++)if(dirty.has(P.key(cells[i].x,cells[i].y)))comparison.indices.push(i);}
  }
  if(incremental&&valid())completedLayouts.set(parsed.source.cells,{source:parsed.source,stock,context:layoutContext,plan,report,probabilityToken:saved?.token});
  progress('现场计算完成 / Analysis complete',100);return{report,search:binary.buffer,source:parsed.source,maximumNumerator:calculated.maximumNumerator,comparison};
 }
 const api={analyze,grid,navigation,presentation,projectRange};root.CrateLiveAnalysis=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
