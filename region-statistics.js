/* Region selection and exact aggregation. No probability model is modified. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const A=root.CrateRegionAuto||(typeof require==='function'?require('./region-auto.js'):null);
 const EMPTY='empty';
 // OKLab distance balances hue and lightness; avoid near-white / muddy candidates.
 function lab(hex){
  const rgb=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  const [r,g,b]=rgb,l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
  return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s];
 }
 function hsl(h,s,l){
  const a=s*Math.min(l,1-l),f=n=>{const k=(n+h/30)%12;return l-a*Math.max(-1,Math.min(k-3,9-k,1));};
  return '#'+[f(0),f(8),f(4)].map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
 }
 const candidates=['#42c9b0'];
 for(const l of [.43,.58,.72])for(const s of [.7,.95])for(let h=0;h<360;h+=8){
  const hex=hsl(h,s,l),v=lab(hex);if(v[0]>=.51&&v[0]<=.88&&Math.hypot(v[1],v[2])>=.10)candidates.push(hex);
 }
 const candidateLabs=candidates.map(lab),distance=(a,b)=>a.reduce((n,v,i)=>n+(v-b[i])**2,0);
 function nextColor(regions){
  const used=regions.map(r=>typeof r==='string'?r:r.color).filter(c=>/^#[0-9a-f]{6}$/i.test(c)).map(lab);
  if(!used.length)return candidates[0];
  let best=0,score=-1;
  for(let i=0;i<candidates.length;i++){const d=Math.min(...used.map(v=>distance(v,candidateLabs[i])));if(d>score){best=i;score=d;}}
  return candidates[best];
 }
 const colors=[];for(let i=0;i<12;i++)colors.push(nextColor(colors));
 const revisions=new WeakMap(),revision=r=>revisions.get(r)||0,touch=r=>revisions.set(r,revision(r)+1);
 const key=c=>c.x*1024+c.y;
 function displayName(region){
  if(region.id===EMPTY)return _t('空');
  if(!region.customName&&region.generatedName)return region.generatedName.kind==='team'?_t`小队 ${region.generatedName.team}`:region.generatedName.kind==='player'?_t`玩家 ${region.generatedName.number}`:region.generatedName.kind==='water'?_t`水域 ${region.generatedName.number}`:_t`陆地 ${region.generatedName.number}`;
  const n=region.id.slice(1);
  // Legacy generated names had no marker. Keep the stored bytes untouched;
  // explicit renames are marked so even a custom default-looking name survives.
  return !region.customName&&['区域 '+n,`Region ${n}`].includes(region.name)?_t`区域 ${n}`:region.name;
 }
 const defaultTransparency=85;
 const defaults=()=>({version:1,defaultRegionCount:12,selectionBoundsVersion:1,autoOptionsVersion:2,transparency:defaultTransparency,overlap:false,showTotals:true,autoHandled:false,autoOptions:A.options(),appliedTeams:{},active:'r1',next:13,regions:colors.map((color,i)=>({id:`r${i+1}`,name:_t`区域 ${i+1}`,color,cells:new Set()}))});
 function toJSON(doc){return {...doc,regions:doc.regions.map(r=>({...r,cells:[...r.cells].sort((a,b)=>a-b)}))};}
 function encode(doc){return JSON.stringify(toJSON(doc));}
 function decode(raw,valid,info){return fromJSON(JSON.parse(raw),valid,info);}
 function appendRegion(doc){
  // Generate IDs accepted by older releases, including after a counter wraps.
  let n=doc.next<=9999999?doc.next:1;
  const taken=new Set(doc.regions.map(r=>r.id));
  while(taken.has('r'+n))n=n===9999999?1:n+1;
  const region={id:'r'+n,name:_t`区域 ${n}`,color:nextColor(doc.regions),cells:new Set()};
  doc.next=n===9999999?1:n+1;doc.regions.push(region);return region;
 }
 function fromJSON(data,valid,info){
  if(data?.version!==1||!Array.isArray(data.regions)||!data.regions.length||data.regions.length>8192)throw Error(_t('区域记录格式不正确'));
  const ids=new Set();let excluded=0;
  const oldDefaults=data.autoOptionsVersion!==2&&data.autoOptions?.maxStraight===50&&data.autoOptions?.maxPath===100;
  const autoOptions=A.options(oldDefaults?{...data.autoOptions,maxStraight:40,maxPath:70}:data.autoOptions);
  const regions=data.regions.map((r,i)=>{
   if(!r||typeof r.id!=='string'||!/^r[1-9]\d{0,15}$/.test(r.id)||!Number.isSafeInteger(Number(r.id.slice(1)))||ids.has(r.id)||!Array.isArray(r.cells))throw Error(_t('区域记录格式不正确'));
   ids.add(r.id);
   const generated=r.generatedName,gname=generated?.kind==='team'&&['A','B','C','D'].includes(generated.team)?{kind:'team',team:generated.team}:generated&&['player','land','water'].includes(generated.kind)&&Number.isInteger(generated.number)&&generated.number>0?{kind:generated.kind,number:generated.number}:null;
   const cells=new Set();
   for(const k of r.cells){if(Number.isInteger(k)&&valid.has(k))cells.add(k);else excluded++;}
   return {id:r.id,name:String(r.name||_t`区域 ${i+1}`).slice(0,48),...(r.customName===true?{customName:true}:{}),...(gname?{generatedName:gname}:{}),color:/^#[0-9a-f]{6}$/i.test(r.color)?r.color:colors[i%colors.length],cells};
  });
  const largest=Math.max(...regions.map(r=>Number(r.id.slice(1))));
  const next=Number.isInteger(data.next)&&data.next>0&&data.next<=9999999?data.next:1;
  const doc={version:1,defaultRegionCount:12,selectionBoundsVersion:1,autoOptionsVersion:2,transparency:Number.isFinite(data.transparency)?Math.max(0,Math.min(100,data.transparency)):defaultTransparency,overlap:data.overlap===true,showTotals:data.showTotals!==false,autoHandled:data.autoHandled===true,autoOptions,appliedTeams:A.teams(data.appliedTeams),active:data.active===EMPTY||ids.has(data.active)?data.active:regions[0].id,
   next:largest>=9999999?next:Math.max(largest+1,next),regions};
  // One-time migration: preserve customized names/colors/cells. Later manual
  // deletion is respected, even when fewer than twelve regions remain.
  if(data.defaultRegionCount!==12)while(doc.regions.length<12)appendRegion(doc);
  if(!doc.overlap)exclusive(doc);
  if(info){info.excluded=excluded;info.needsSave=!!excluded||data.defaultRegionCount!==12||data.selectionBoundsVersion!==1;}
  return doc;
 }
 function playerStyles(doc,starts){
  const out={};for(const p of starts){
   const team=doc.appliedTeams?.[p.number]||'neutral';
   const region=doc.regions.find(r=>team==='neutral'?r.generatedName?.kind==='player'&&r.generatedName.number===p.number:r.generatedName?.kind==='team'&&r.generatedName.team===team)||[...doc.regions].reverse().find(r=>r.cells.has(key(p)));
   out[p.number]={empty:team==='empty',team:['A','B','C','D'].includes(team)?team:null,color:region?.color||'#344b59'};
  }return out;
 }
 function playersForRegion(doc,region,starts){
  if(!region||region.id===EMPTY)return [];
  const generated=region.generatedName;
  if(generated?.kind==='player')return starts.filter(p=>p.number===generated.number).map(p=>p.number);
  if(generated?.kind==='team')return starts.filter(p=>doc.appliedTeams?.[p.number]===generated.team).map(p=>p.number);
  return starts.filter(p=>region.cells.has(key(p))&&doc.appliedTeams?.[p.number]!=='empty').map(p=>p.number);
 }
 function nearestPlayer(cell,numbers,starts){
  let best=null,distance=Infinity;
  for(const p of starts)if(numbers.includes(p.number)){const d=(cell.x-p.x)**2+(cell.y-p.y)**2;if(d<distance){distance=d;best=p.number;}}
  return best;
 }
 function playerAt(doc,cell,starts){
  if(!cell||cell.virtual)return null;const k=key(cell),active=doc.regions.find(r=>r.id===doc.active);
  const ordered=active?.cells.has(k)?[active,...doc.regions.filter(r=>r!==active).reverse()]:[...doc.regions].reverse();
  for(const region of ordered)if(region.cells.has(k)){const number=nearestPlayer(cell,playersForRegion(doc,region,starts),starts);if(number!==null)return number;}
  return starts.find(p=>p.x===cell.x&&p.y===cell.y)?.number??null;
 }
 function labelStrokes(){return {inner:'#050a0b',outer:'#fff'};}
 // When overlap is switched off, the active region wins; remaining ties use list order.
 function exclusive(doc){
  const seen=new Set();let removed=0;
  for(const r of [...doc.regions].sort((a,b)=>Number(b.id===doc.active)-Number(a.id===doc.active))){
   let changed=false;for(const k of r.cells)if(seen.has(k)){r.cells.delete(k);removed++;changed=true;}else seen.add(k);
   if(changed)touch(r);
  }
  return removed;
 }
 function apply(doc,keys,remove=false,onChange=null,owners=null){
  if(doc.active===EMPTY){
   const changed=new Set();for(const k of keys)for(const r of owners?.get(k)||(!owners?doc.regions:[]))if(r.cells.delete(k)){changed.add(r);onChange?.(r,k,false);}
   for(const r of changed)touch(r);return changed.size>0;
  }
  const r=doc.regions.find(r=>r.id===doc.active);if(!r)return false;const changed=new Set();
  for(const k of keys){
   if(remove){if(r.cells.delete(k)){changed.add(r);onChange?.(r,k,false);}}
   else{
    if(!r.cells.has(k)){r.cells.add(k);changed.add(r);onChange?.(r,k,true);}
    if(!doc.overlap)for(const other of owners?.get(k)||(!owners?doc.regions:[]))if(other!==r&&other.cells.delete(k)){changed.add(other);onChange?.(other,k,false);}
   }
  }
  for(const r of changed)touch(r);return changed.size>0;
 }
 const fillRoutes=new WeakMap();
 function* fillSteps(doc,seed,eligible,{cells,navigation,revision}={}){
  if(!seed||!eligible.has(key(seed)))return [];
  const routes=A;
  let cached=fillRoutes.get(eligible),at=cached&&cached.navigation===navigation&&cached.revision===revision?cached.at:null,work=0;
  if(!at){
   const bits=routes.flags(navigation,cells.length);at=new Map();
   for(let i=0;i<cells.length;i++){
    const c=cells[i],k=key(c);if(eligible.has(k)){const list=routes.surfaces(c,bits[i]);for(const n of list)n.id=k*2+Number(n.deck);if(list.length)at.set(k,list);}
    if((++work&1023)===0)yield;
   }
   fillRoutes.set(eligible,{navigation,revision,at});
  }
  // A click on a high bridge starts on its visible deck, never the water below.
  const startNodes=at.get(key(seed)),first=startNodes?.find(n=>n.deck)||startNodes?.[0];if(!first)return [];
  const start=key(seed),members=doc.regions.filter(r=>r.cells.has(start)),source=members.find(r=>r.id===doc.active)||members[members.length-1];
  const assigned=new Set();if(!source)for(const r of doc.regions)for(const k of r.cells){assigned.add(k);if((++work&1023)===0)yield;}
  const same=n=>source?source.cells.has(key(n.c)):!assigned.has(key(n.c))&&(first.water?n.water:!n.water&&(first.shore||!n.shore));
  const queue=[first],seen=new Set([first.id]),keys=new Set([start]);
  // Four shared edges, with the exact ramp/deck height test used by automatic
  // partition. Fixed blockers have no surface, so even a blocked seed is refused.
  for(let i=0;i<queue.length;i++){
   const a=queue[i];for(const side of routes.sides){const [dx,dy]=side[0];for(const b of at.get((a.c.x+dx)*1024+a.c.y+dy)||[]){
    if(!seen.has(b.id)&&same(b)&&routes.joins(a,b,side)){seen.add(b.id);queue.push(b);keys.add(key(b.c));}
   }}
   if((++work&1023)===0)yield;
  }
  return [...keys];
 }
 function fillKeys(...args){const steps=fillSteps(...args);let next;do{next=steps.next();}while(!next.done);return next.value;}
 const ratio=(n,d)=>d?Number(n*1000000000000n/d)/1e12:0;
 function summarize(land,sea,base){
  const all={count:land.count+sea.count,n:land.n+sea.n};
  if(land.probabilityN!==undefined)all.probabilityN=land.probabilityN+sea.probabilityN;
  for(const g of [land,sea,all]){g.total=ratio(g.n,base);g.average=g.count?ratio(g.n,base*BigInt(g.count)):null;}
  return {land,sea,all};
 }
 function* statisticsSteps(region,lookup,display){
  const land={count:0,n:0n},sea={count:0,n:0n};let steps=0;
  if(display.probabilityNumerator)land.probabilityN=sea.probabilityN=0n;
  for(const k of region.cells){
   const c=lookup.get(k);if(c){const g=c.land===2?sea:land;g.count++;g.n+=display.get(c).numerator;if(display.probabilityNumerator)g.probabilityN+=display.probabilityNumerator(c);}
   if(++steps%128===0)yield;
  }
  return summarize(land,sea,display.baselineNumerator);
 }
 function* patchStatisticsSteps(region,previousCells,changes,value,lookup,display){
  const land={count:value.land.count,n:value.land.n},sea={count:value.sea.count,n:value.sea.n};let steps=0;
  if(display.probabilityNumerator){land.probabilityN=value.land.probabilityN;sea.probabilityN=value.sea.probabilityN;}
  for(const k of changes.keys()){
   const before=previousCells.has(k),after=region.cells.has(k),c=lookup.get(k);
   if(c&&before!==after){const g=c.land===2?sea:land,sign=after?1:-1;g.count+=sign;g.n+=BigInt(sign)*display.get(c).numerator;if(display.probabilityNumerator)g.probabilityN+=BigInt(sign)*display.probabilityNumerator(c);}
   if(++steps%128===0)yield;
  }
  return summarize(land,sea,display.baselineNumerator);
 }
 function statistics(region,lookup,display){
  const work=statisticsSteps(region,lookup,display);let next;
  do{next=work.next();}while(!next.done);
  return next.value;
 }
 const emptyGroup={count:0,n:0n};
 function compareValues(a,b,field){
  const x=field==='average'?a.n*BigInt(b.count):field==='count'?BigInt(a.count):a.n;
  const y=field==='average'?b.n*BigInt(a.count):field==='count'?BigInt(b.count):b.n;
  return x<y?-1:x>y?1:0;
 }
 function sorted(regions,stats,metric='all.total',ascending=false){
  if(metric==='order')return ascending?[...regions]:[...regions].reverse();
  const [group,field]=metric.split('.');
  return [...regions].sort((a,b)=>{
   let cmp;
   if(metric==='name')cmp=displayName(a).localeCompare(displayName(b),_i18n?.language||'zh-CN',{numeric:true});
   else{
    const x=stats?.get(a.id)?.[group]||emptyGroup,y=stats?.get(b.id)?.[group]||emptyGroup;
    if(field==='average'&&(!x.count||!y.count))return x.count? -1:y.count?1:0; // Empty averages always last.
    cmp=compareValues(x,y,field);
   }
   return ascending?cmp:-cmp;
  });
 }
 function ranks(regions,stats,group,field){
  const defined=regions.filter(r=>r.cells.size&&(field!=='average'||stats.get(r.id)[group]?.count));
  const result=new Map();
  let last=null,rank=0;
  sorted(defined,stats,group+'.'+field).forEach((r,index)=>{
   const value=stats.get(r.id)[group]||emptyGroup;
   if(!last||compareValues(last,value,field)!==0)rank=index+1;
   result.set(r.id,rank);last=value;
  });
  return result;
 }
 const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
 // Zero-probability / occupied cells remain selectable; this is a boundary rule.
 function canSelect(c,rendering){
  if(!c||!c.usable||c.visibleBand)return false;
  if(Number.isFinite(c.cameraCoverage))return c.cameraCoverage>0;
  const r=rendering?.cameraRect;
  return !r||(c.px>=r[0]&&c.px<=r[0]+r[2]&&c.py>=r[1]&&c.py<=r[1]+r[3]);
 }
 function segmentDistance(p,a,b){
  const x=b.x-a.x,y=b.y-a.y,t=clamp(((p.x-a.x)*x+(p.y-a.y)*y)/(x*x+y*y||1),0,1);
  return Math.hypot(p.x-a.x-x*t,p.y-a.y-y*t);
 }
 function segmentBox(a,b,c,rx,ry){
  let lo=0,hi=1;
  for(const [axis,r]of [['x',rx],['y',ry]]){
   const d=b[axis]-a[axis],offset=a[axis]-c[axis];
   if(!d){if(Math.abs(offset)>r)return false;continue;}
   let t0=(-r-offset)/d,t1=(r-offset)/d;if(t0>t1)[t0,t1]=[t1,t0];
   lo=Math.max(lo,t0);hi=Math.min(hi,t1);if(lo>hi)return false;
  }
  return true;
 }
 // Rectangle/ellipse use projected cell centers (with height), game tools use X/Y.
 // Swept brush segments avoid holes when pointer events are far apart.
 function hit(c,tool,a,b,width=5,height=5){
  const game=tool.includes('game'),p=game?{x:c.x,y:c.y}:{x:c.px,y:c.py};
  let from=game?a.game:a,to=game?b.game:b;
  if(tool.startsWith('box')){
   const pad=game?.001:0;
   return p.x>=Math.min(from.x,to.x)-pad&&p.x<=Math.max(from.x,to.x)+pad&&p.y>=Math.min(from.y,to.y)-pad&&p.y<=Math.max(from.y,to.y)+pad;
  }
  if(tool==='brush-ellipse')return segmentDistance({x:p.x,y:p.y*2},{x:from.x,y:from.y*2},{x:to.x,y:to.y*2})<=width*30;
  if(game){const dx=width%2===0?.5:0,dy=height%2===0?.5:0;from={x:from.x+dx,y:from.y+dy};to={x:to.x+dx,y:to.y+dy};}
  return segmentBox(from,to,p,game?width/2-.001:width*30,game?height/2-.001:height*15);
 }
 function selected(cells,tool,a,b,width,height){return cells.filter(c=>hit(c,tool,a,b,width,height)).map(key);}
 function spatialIndex(cells,x,y,sx,sy){
  const buckets=new Map();let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  cells.forEach((c,i)=>{const u=Math.floor(x(c)/sx),v=Math.floor(y(c)/sy),key=u+','+v;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(i);minX=Math.min(minX,u);maxX=Math.max(maxX,u);minY=Math.min(minY,v);maxY=Math.max(maxY,v);});
  function query(left,top,right,bottom,records=cells){
   const found=[],l=Math.max(minX,Math.floor(left/sx)),r=Math.min(maxX,Math.floor(right/sx)),t=Math.max(minY,Math.floor(top/sy)),b=Math.min(maxY,Math.floor(bottom/sy));
   // Wide views touch most buckets. A linear pass already preserves drawing
   // order and avoids collecting and sorting almost the entire map each frame.
   if(records.length!==cells.length||(r-l+1)*(b-t+1)>=buckets.size/2)return records.filter(c=>{const cx=x(c),cy=y(c);return cx>=left&&cx<=right&&cy>=top&&cy<=bottom;});
   for(let u=l;u<=r;u++)for(let v=t;v<=b;v++)for(const i of buckets.get(u+','+v)||[]){const c=records[i],cx=x(c),cy=y(c);if(cx>=left&&cx<=right&&cy>=top&&cy<=bottom)found.push(i);}
   found.sort((a,b)=>a-b);return found.map(i=>records[i]);
  }
  // queryCurrent is for immutable record replacements in unchanged slots;
  // callers must rebuild the index when geometry or ordering changes.
  return {query,queryCurrent(records,...bounds){return query(...bounds,records);}};
 }
 function createSelectionIndex(cells,eligible=()=>true){
  const screen=spatialIndex(cells,c=>c.px,c=>c.py,240,120),game=spatialIndex(cells,c=>c.x,c=>c.y,8,8);
  function selectedCells(tool,a,b,width=5,height=5){
   const logical=tool.includes('game'),box=tool.startsWith('box'),from=logical?a.game:a,to=logical?b.game:b;
   const dx=logical&&!box&&width%2===0?.5:0,dy=logical&&!box&&height%2===0?.5:0;
   const rx=box?(logical?.001:0):logical?width/2:width*30,ry=box?(logical?.001:0):logical?height/2:tool==='brush-ellipse'?width*15:height*15;
   return (logical?game:screen).query(Math.min(from.x,to.x)+dx-rx,Math.min(from.y,to.y)+dy-ry,Math.max(from.x,to.x)+dx+rx,Math.max(from.y,to.y)+dy+ry).filter(c=>eligible(c)&&hit(c,tool,a,b,width,height));
  }
  return {screen,selectedCells,selected:(...args)=>selectedCells(...args).map(key)};
 }
 function bounds(region,lookup,surface){
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const k of region.cells){const c=lookup.get(k);if(!c)continue;
   for(const ring of surface(c,true))for(const [dx,dy]of ring){left=Math.min(left,c.px+dx);right=Math.max(right,c.px+dx);top=Math.min(top,c.py+dy);bottom=Math.max(bottom,c.py+dy);}
  }
  return Number.isFinite(left)?{x:left,y:top,w:Math.max(1,right-left),h:Math.max(1,bottom-top)}:null;
 }
 // Clockwise screen sides correspond to -Y, +X, +Y, -X game neighbors.
 function boundaryMask(members,k){let mask=0;for(const [i,step]of [-1,1024,1,-1024].entries())if(!members.has(k+step))mask|=1<<i;return mask;}
 function boundarySides(chains,corners=[0,0,0,0]){
  const diamond=[[0,-15-15*corners[0]],[30,-15*corners[1]],[0,15-15*corners[2]],[-30,-15*corners[3]]],sides=[[],[],[],[]];
  for(const chain of chains)for(let i=1;i<chain.length;i++){
   const a=chain[i-1],b=chain[i],x=(a[0]+b[0])/2,y=(a[1]+b[1])/2;let side=0,nearest=Infinity;
   for(let j=0;j<4;j++){const p=diamond[j],q=diamond[(j+1)%4],dx=q[0]-p[0],dy=q[1]-p[1],t=Math.max(0,Math.min(1,((x-p[0])*dx+(y-p[1])*dy)/(dx*dx+dy*dy||1))),distance=(x-p[0]-t*dx)**2+(y-p[1]-t*dy)**2;if(distance<nearest){nearest=distance;side=j;}}
   const list=sides[side],previous=list.at(-1);
   if(previous&&Math.hypot(previous[1][0]-a[0],previous[1][1]-a[1])<1e-7&&Math.abs((a[0]-previous[0][0])*(b[1]-a[1])-(a[1]-previous[0][1])*(b[0]-a[0]))<1e-7)previous[1]=b;
   else list.push([a,b]);
  }
  return sides;
 }
 const api={EMPTY,colors,nextColor,lab,key,displayName,playerStyles,playersForRegion,nearestPlayer,playerAt,labelStrokes,defaults,appendRegion,toJSON,fromJSON,encode,decode,exclusive,apply,fillKeys,fillSteps,revision,touch,statistics,statisticsSteps,patchStatisticsSteps,sorted,ranks,selected,createSelectionIndex,canSelect,hit,bounds,segmentBox,boundaryMask,boundarySides};
 root.CrateRegionStatistics=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
