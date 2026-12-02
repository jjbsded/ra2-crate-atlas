/* A private layout: trial placements never enter the editor or its history. */
'use strict';
if(typeof importScripts==='function')importScripts('cache-debug.js','finite-retry.js','buff-reference.js?v=8','buff-weight-kernel.js?v=4','buff-expectation.js?v=10','opening-probability.js?v=4');
const B=globalThis.CrateBuffExpectation||require('./buff-expectation.js');
const O=globalThis.CrateOpeningProbability||require('./opening-probability.js');
const SIDE=512,AREA=SIDE*SIDE;
function rallyParking(input,radius,statuses){
 if(typeof importScripts==='function'&&!globalThis.CrateFormationRally)importScripts('region-auto.js','formation-rally.js?v=12');
 const api=globalThis.CrateFormationRally||require('./formation-rally.js');
 return api.parking(input,radius,statuses);
}
const meaningfulGain=value=>Math.max(.01,Math.abs(value)*.002);
function bump(map,key,amount){const n=(map.get(key)||0)+amount;if(n)map.set(key,n);else map.delete(key);}
function windowCells(id,r,visit){
 const x=id%SIDE,y=id>>>9;
 for(let row=Math.max(0,y-r+1);row<Math.min(SIDE,y+r);row++)
  for(let col=Math.max(0,x-r+1);col<Math.min(SIDE,x+r);col++)visit(row*SIDE+col);
}
// The published regular probabilities already include every actual occupant.
// Only count recipients here; trial placement would block the drop cells twice.
function scoreBoard({input,weights,radius,nodes,roles,reserve}){
 const mass=new Float64Array(AREA),statuses=new Uint8Array(AREA);
 input.homeCells.forEach((id,i)=>{mass[id]=weights[i];if(weights[i]>0)statuses[id]=1;});
 const ids=nodes.map(key=>key%AREA);
 let value=0;
 if(reserve||roles.some(Boolean)){
  rallyParking(input,radius,statuses)(ids,roles,reserve,(id,count)=>{value+=mass[id]*count;},nodes);
 }else{
  for(const id of ids)windowCells(id,radius,k=>{if(k!==id)value+=mass[k];});
 }
 return value/((2*radius-1)**2);
}
function createScorer(input){
 const {data,radius:r,mode,candidates,blocks}=input;
 const m=O.drain(B.prepare(data)),unitArea=(2*r-1)**2;
 const opening=mode==='regular'?null:O.fromNative(m,{});
 const coverage=new Uint32Array(AREA),witnesses=[];
 const dirtyMass=[],massChanged=new Uint8Array(AREA);
 const referenceCells=opening?[...m.cells.keys()].filter(id=>(m.grid[id]&4)&&m.statuses[id]===1).sort((a,b)=>a-b):[];
 for(const id of referenceCells){
  if(id%SIDE===0||id%SIDE===511||id<512||id>=AREA-512)continue;
  let open=true;windowCells(id,2,k=>{if((m.grid[k]&13)!==5||m.statuses[k]!==1)open=false;});
  if(open)witnesses.push(id);
 }
 // A surviving open-ground reference has exactly one first-frame origin.
 // Its geometric retry factor cancels. Dense and water-only maps use the
 // same reconstructed reference as the normal opening-probability display.
 function openingScale(terminal){
  if(!terminal)return 0;
  for(const id of witnesses){
   if(opening.base.hits[id]!==1)continue;
   let open=true;windowCells(id,2,k=>{if((m.grid[k]&13)!==5)open=false;});
   if(open)return 1;
  }
  const center=O.referenceCell(m.maximum,referenceCells.filter(id=>opening.base.hits[id]));
  const x=center&511,y=center>>>9,patch=new Map();
  let patchedTerminal=terminal,centerHits=opening.base.hits[center];
  // The reference replaces a 3×3 patch. Only origins whose current scan
  // reaches it (or whose own movement surface changes) can acquire a new target.
  windowCells(center,2,id=>{patch.set(id,m.grid[id]);m.grid[id]=5;});
  try{
   const get=id=>m.grid[id];
   for(let oy=Math.max(1,y-32);oy<=Math.min(m.maximum,y+32);oy++){
    for(let ox=Math.max(1,x-32);ox<=Math.min(m.maximum,x+32);ox++){
     const origin=(oy-1)*m.maximum+ox-1,row=changedRows.get(origin);
     if(Math.max(Math.abs(ox-x),Math.abs(oy-y))-1>(row?.radius??m.radii[origin]))continue;
     const old=row?(row.picks[0]??-1):opening.base.targets[origin];
     const next=O.search(get,ox,oy,m.maximum).target;
     patchedTerminal+=Number(next>=0&&(patch.has(next)||!!m.statuses[next]))-Number(old>=0&&!!m.statuses[old]);
     centerHits+=Number(next===center)-Number(old===center);
    }
   }
  }finally{for(const [id,bits] of patch)m.grid[id]=bits;}
  const ref=centerHits*O.geometric(patchedTerminal,m.N,opening.base.limit);
  return ref?O.geometric(terminal,m.N,opening.base.limit)/ref:0;
 }
 // Keep the last scored layout. Swapping a unit only changes two coverage
 // windows and those origin searches whose previous scans could see the edit.
 let occupied=new Set(),openingCount=0,terminal=opening?.T||0;
 const stacked=input.initial&&new Set(input.initial).size<input.initial.length;
 let extraCoverage=new Map();
 const terms=new Map(),delta=new Map(),baseFlags=data.packed?.grid||m.grid.slice();
 const areaCells=input.rally?.homeCells||input.guardHome;
 const terrain=input.dropTerrain||'all';
 const homeCells=terrain==='all'?areaCells:(areaCells||Array.from(m.cells.keys())).filter(id=>CrateBuffReference.acceptsDrop(terrain,!!(m.grid[id]&8)));
 const home=homeCells?new Uint8Array(AREA):null;
 const hasMobile=input.autoAllocate||!!input.rally?.quotas[1];
 let roleMask=0;
 for(const id of homeCells||[]){
  home[id]=1;
  if(mode!=='opening')for(const pair of m.terms.get(id)?.keys()||[])roleMask|=1<<(pair>>>5);
 }
 const liveMass=mode==='opening'?null:home?new Float64Array(AREA):m.values.slice();
 if(liveMass&&home)for(const id of homeCells)liveMass[id]=m.values[id];
 const changedRows=new Map(),originalRows=new Array(m.N),blockedInOriginal=new Uint8Array(m.N);
 const bucketShift=3,bucketsAcross=SIDE>>bucketShift,buckets=new Array(bucketsAcross*bucketsAcross);
 function indexScan(origin,radius,add){
  const x=origin%m.maximum+1,y=Math.floor(origin/m.maximum)+1;
  const left=Math.max(0,(x-radius)>>bucketShift),right=Math.min(bucketsAcross-1,(x+radius)>>bucketShift);
  const top=Math.max(0,(y-radius)>>bucketShift),bottom=Math.min(bucketsAcross-1,(y+radius)>>bucketShift);
  for(let by=top;by<=bottom;by++)for(let bx=left;bx<=right;bx++){
   const i=by*bucketsAcross+bx;
   if(add)(buckets[i]||=new Set()).add(origin);else buckets[i].delete(origin);
  }
 }
 function original(origin){
  if(originalRows[origin])return originalRows[origin];
  const raw=m.raw.subarray(24*origin,24*origin+m.counts[origin]);
  return originalRows[origin]=raw.some(id=>!(m.grid[id]&4))&&raw.some(id=>m.grid[id]&4)?raw.filter(id=>m.grid[id]&4):raw;
 }
 function applyRow(picks,sign){
  if(opening&&picks.length){
   const id=picks[0];opening.base.hits[id]+=sign;
   if(m.statuses[id])terminal+=sign;
   if(m.statuses[id]===1)openingCount+=sign*coverage[id];
  }
  if(mode==='opening')return;
  // Every residue terminates on an all-terminal row, regardless of row
  // length. Represent that whole row by the single n=1 residue. Actual
  // landing sites retain their individual (length, index) contributions.
  let terminals=0;
  for(const id of picks)if(m.statuses[id])terminals++;
  if(terminals&&terminals===picks.length)bump(delta,32,sign);
  else if(terminals)for(let i=0;i<picks.length;i++)if(m.statuses[picks[i]])bump(delta,picks.length*32+i,sign);
  for(let i=0;i<picks.length;i++){
   const id=picks[i],pair=picks.length*32+i;
   if(m.statuses[id]!==1)continue;
   let cell=m.terms.get(id);if(!cell)m.terms.set(id,cell=new Map());
   bump(cell,pair,sign);
   if(!home||home[id])roleMask|=1<<picks.length;
   if(!massChanged[id]){massChanged[id]=1;dirtyMass.push(id);}
   if(coverage[id])bump(terms,pair,sign*coverage[id]);
  }
 }
 const rally=input.rally?rallyParking({...input.rally,dropCells:homeCells},r,m.statuses):null;
 function contribution(k,sign){
   coverage[k]+=sign;
   if(opening&&m.statuses[k]===1)openingCount+=sign*opening.base.hits[k];
   if(mode!=='opening')for(const [pair,n] of m.terms.get(k)||[])bump(terms,pair,sign*n);
 }
 function cover(id,sign){windowCells(id,r,k=>{if(k!==id&&(!home||home[k]))contribution(k,sign);});}
 if(!rally)for(const id of input.fixed||[])cover(id,1);
 function move(id,sign,affected){
  if(!rally)cover(id,sign);
  if(!blocks[id]||!(baseFlags[id]&3))return;
  m.grid[id]=sign>0?baseFlags[id]&~3:baseFlags[id];
  for(let i=m.offsets[id];i<m.offsets[id+1];i++){
   const origin=m.reverse[i];blockedInOriginal[origin]+=sign;affected.add(origin);
  }
  // A previous obstruction may have sent the search beyond its original
  // ring or past the original 24th candidate. Restoring a cell there also
  // matters, even if neither the original nor the current picks contain it.
  const x=id%SIDE,y=id>>>9;
  const bucket=buckets[(y>>bucketShift)*bucketsAcross+(x>>bucketShift)];
  if(bucket)for(const origin of bucket){
   const reach=changedRows.get(origin).radius;
   if(Math.abs(origin%m.maximum+1-x)<=reach&&Math.abs(Math.floor(origin/m.maximum)+1-y)<=reach)affected.add(origin);
  }
 }
 function updateOrigin(origin){
  const previous=changedRows.get(origin);
  if(!previous&&!blockedInOriginal[origin])return;
  const base=original(origin);
  let next=null;
  if(blockedInOriginal[origin]){
   // An untruncated scan that still finds a primary square ends on the
   // same ring. Its surviving primary picks are already in scan order.
   if(m.counts[origin]<24){
    const surviving=base.filter(id=>(m.grid[id]&3)&&(m.grid[id]&4));
    if(surviving.length)next={picks:surviving,radius:m.radii[origin]};
   }
   if(!next){
    const x=origin%m.maximum+1,y=Math.floor(origin/m.maximum)+1,nearest=m.raw[origin*24];
    // Only removals are allowed, so all rings before this original hit stay empty.
    const firstRadius=Math.max(Math.abs((nearest&511)-x),Math.abs((nearest>>>9)-y));
    next=B.search(m.grid,x,y,m.maximum,-1,firstRadius);
   }
  }
  const before=previous?.picks||base,after=next?.picks||base;
  if(before.length!==after.length||!before.every((id,i)=>id===after[i])){
   applyRow(before,-1);applyRow(after,1);
  }
  // An untruncated baseline already indexes its entire last ring. Only
  // extended scans (including a truncated last ring) need extra watchers.
  const watched=row=>row&&(row.radius>m.radii[origin]||m.counts[origin]===24)?row.radius:-1;
  const oldRadius=watched(previous),newRadius=watched(next);
  if(oldRadius!==newRadius){
   if(oldRadius>=0)indexScan(origin,oldRadius,false);
   if(newRadius>=0)indexScan(origin,newRadius,true);
  }
  if(next)changedRows.set(origin,next);else changedRows.delete(origin);
 }
 let roleLayout,roleValues,firstScale,spawnPosts=[],spawnCounts=new Map(),vacancyValues=new Map();
 function setLayout(ids){
  if(hasMobile&&roleLayout?.length===ids.length&&ids.every((id,i)=>id===roleLayout[i]))return;
  roleLayout=hasMobile?ids.slice():null;roleValues=null;firstScale=null;
  if(rally){
   spawnPosts=rally.spawnPosts(ids);spawnCounts=countsOf(spawnPosts);spawnCounts.delete(-1);vacancyValues.clear();
  }
  const next=new Set(rally?spawnCounts.keys():ids);
  setOccupied(next);
  if(stacked&&!rally){
   const more=new Map(),seen=new Set();
   for(const id of ids){if(seen.has(id))bump(more,id,1);else seen.add(id);}
   for(const id of new Set([...more.keys(),...extraCoverage.keys()])){
    const change=(more.get(id)||0)-(extraCoverage.get(id)||0);if(change)cover(id,change);
   }
   extraCoverage=more;
  }
 }
 function setOccupied(next){
  const affected=new Set();
  for(const id of occupied)if(!next.has(id))move(id,-1,affected);
  for(const id of next)if(!occupied.has(id))move(id,1,affected);
  occupied=next;
  for(const origin of affected)updateOrigin(origin);
 }
 function weightsFor(mask){
  const sig=delta.size?B.signature(delta):'[]';
  return B.cachedKernel(m,sig,mask)||B.rememberKernel(m,sig,B.calculateKernel(m,delta,mask|(m.kernels.get(sig)?.requested||0)));
 }
 function setRecipients(id,count){
  const diff=count-coverage[id];if(diff){if(vacancyValues.size)vacancyValues.clear();contribution(id,diff);}
 }
 function updateParking(ids,roles,reserve,nodes){
  rally(ids,roles,reserve,setRecipients,nodes);
 }
 function score(ids,roles,reserve=input.rally?.quotas[2]){
  setLayout(ids);
  if(rally)updateParking(ids,roles,reserve);
  if(!rally&&!ids.length&&!input.fixed?.length)return 0;
  return totalScore();
 }
 function totalScore(){
  const first=opening?openingCount*(firstScale??=openingScale(terminal))/unitArea:0;
  if(mode==='opening')return first;
  let regular=0,mask=0;for(const pair of terms.keys())mask|=1<<(pair>>>5);
  if(mask){
   const weights=weightsFor(mask);
   for(const [pair,count] of terms)regular+=count*weights[pair];
  }
  regular/=unitArea;
  return mode==='difference'?first-regular:regular;
 }
 // Isolate the cost of freeing one spawn tile before the next crate. The same
 // vehicles can still rally within their terrain components. No destination
 // tile is invented for the departed unit. Other vehicles remain in place.
 function vacancyCosts(ids,roles,reserve,onlyMobile=false){
  const before=score(ids,roles,reserve);
  function toggle(id,sign){
   const affected=new Set();move(id,sign,affected);
   for(const origin of affected)updateOrigin(origin);
   firstScale=null;
  }
  return spawnPosts.map((id,i)=>{
   if(onlyMobile&&!roles[i]||id<0||spawnCounts.get(id)!==1||!blocks[id]||!(baseFlags[id]&3))return 0;
   if(!vacancyValues.has(id)){
    toggle(id,-1);
    try{vacancyValues.set(id,before-totalScore());}finally{toggle(id,1);}
   }
   return vacancyValues.get(id);
  });
 }
 // Every unplaced post starts in reserve. Trial its actual role and bridge
 // level, keeping the same total headcount at each step of the replay.
 // Until the guard quota is reached every unplaced unit is still in reserve.
 // A trial therefore depends on the chosen prefix, the next surface/blocker
 // and the total headcount, even when the rest of the proposed layout changes.
 const guardTrials=new Map();
 globalThis.CrateCacheDebug?.track('formation.trials',guardTrials,512);
 let trialEntries=0;
 function guardTrialRow(prefix){
  let row=guardTrials.get(prefix);
  if(row)guardTrials.delete(prefix);
  else row=new Map();
  guardTrials.set(prefix,row);
  while(guardTrials.size>512||(trialEntries>=32768&&guardTrials.size>1)){
   const oldest=guardTrials.keys().next().value;
   globalThis.CrateCacheDebug?.evict('formation.trials');trialEntries-=guardTrials.get(oldest).size;guardTrials.delete(oldest);
  }
  return row;
 }
 // With saturated parking and no retry-only candidate, an origin's reward is
 // the mean over its ordered picks, and every nonempty row terminates. Keep
 // exact one-post marginal changes per origin while building the ranked prefix.
 function saturatedPrefix(posts,limit,guards,reserve,progress){
  const period=(globalThis.CrateFiniteRetry||require('./finite-retry.js')).PERIOD;
  if(mode!=='regular'||limit<8||posts.length<32||m.diagnostics.retryCandidates||
     2*m.N*rally.maxSlots*period>Number.MAX_SAFE_INTEGER)return [];
  let length=0;
  while(length<limit&&rally.fillsWindow(Math.max(0,length-guards+1),reserve+posts.length-length-1))length++;
  if(length<8)return [];
  const grid=baseFlags.slice(),reward=new Uint32Array(AREA);
  rally.optimistic(rally.maxSlots,(id,count)=>{reward[id]=count;});
  const blockers=new Set(posts.filter(p=>p.blocks&&blocks[p.id]&&(grid[p.id]&3)).map(p=>p.id));
  const gains=new Float64Array(AREA),termChanges=new Int32Array(AREA);
  const watchers=new Map(),rows=new Map(),scale=new Map();
  let mass=0,terminal=0;
  function weight(picks){
   let sum=0;for(const id of picks)sum+=reward[id];
   return sum?sum*(period/picks.length):0;
  }
  function scan(origin,blocked){
   const x=origin%m.maximum+1,y=Math.floor(origin/m.maximum)+1,first=m.raw[origin*24];
   return B.search(grid,x,y,m.maximum,blocked,Math.max(Math.abs((first&511)-x),Math.abs((first>>>9)-y)));
  }
  function add(origin,raw,picks){
   const base=weight(picks),hit=Number(picks.length>0);
   mass+=base;terminal+=hit;
   const candidates=new Set();for(const id of raw)if(blockers.has(id))candidates.add(id);
   if(!candidates.size)return;
   // Blocking a second post can affect a trial even when it had no effect
   // on the original row. Watch both scans, including secondary candidates.
   const dependencies=new Set(candidates),changes=[];
   for(const id of candidates){
    let remaining;
    if(raw.length<24){
     const primary=picks.filter(p=>p!==id&&(grid[p]&4));
     if(primary.length)remaining=primary;
    }
    if(!remaining){
     const next=scan(origin,id);remaining=next.picks;
     for(const p of next.raw)if(blockers.has(p))dependencies.add(p);
    }
    const gain=weight(remaining)-base,dT=Number(remaining.length>0)-hit;
    if(gain||dT){gains[id]+=gain;termChanges[id]+=dT;changes.push([id,gain,dT]);}
   }
   for(const p of dependencies){
    let set=watchers.get(p);if(!set)watchers.set(p,set=new Set());set.add(origin);
   }
   rows.set(origin,{base,hit,dependencies,changes});
  }
  for(let origin=0;origin<m.N;origin++)if(m.counts[origin]){
   const raw=m.raw.subarray(origin*24,origin*24+m.counts[origin]);
   const picks=raw.some(id=>grid[id]&4)?raw.filter(id=>grid[id]&4):raw;
   add(origin,raw,picks);
  }
  function commit(id){
   const changed=Array.from(watchers.get(id)||[]);
   blockers.delete(id);grid[id]&=~3;
   for(const origin of changed){
    const row=rows.get(origin);
    for(const p of row.dependencies)watchers.get(p).delete(origin);
    for(const [p,g,dT] of row.changes){gains[p]-=g;termChanges[p]-=dT;}
    mass-=row.base;terminal-=row.hit;rows.delete(origin);
    const next=scan(origin,-1);add(origin,next.raw,next.picks);
   }
  }
  const pending=posts.slice(),chosen=[],order=[];let last=0;
  while(chosen.length<length){
   const mobile=chosen.length>=guards;
   let index=-1,highest=-Infinity;
   for(let i=0;i<pending.length;i++){
    const p=pending[i];if(p.mobile!=null&&Boolean(p.mobile)!==mobile)continue;
    const count=terminal+(p.blocks?termChanges[p.id]:0);
    if(!scale.has(count))scale.set(count,(data.multiplierBasis==='absolute'?m.N*O.geometric(count,m.N,data.probability.attemptLimit||1000):1)/(period*unitArea));
    const value=(mass+(p.blocks?gains[p.id]:0))*scale.get(count);
    if(value>highest+1e-10){highest=value;index=i;}
   }
   const post=pending.splice(index,1)[0];chosen.push(post);order.push(post.unit);
   if(chosen.length<length&&post.blocks&&blockers.has(post.id))commit(post.id);
   if(progress&&(order.length===1||performance.now()-last>=250)){progress(order);last=performance.now();}
  }
  return chosen;
 }
 function rankPosts(posts,reserveCount,guardCount,limit,onProgress,cacheGuards=false){
  const pending=posts.slice(),order=[],closed=new Set();
  let replaying=false,prefix=String(posts.length+reserveCount);
  const ids=[],roles=[],nodes=[],surfaceKeys=pending.map(p=>p.node);
  const distinctSurfaces=new Set(surfaceKeys).size===pending.length&&surfaceKeys.every(rally.hasSurface);
  if(distinctSurfaces){
   const prefixPosts=saturatedPrefix(posts,limit,guardCount,reserveCount,onProgress);
   if(prefixPosts.length){
    const used=new Set(prefixPosts);
    pending.length=0;for(const p of posts)if(!used.has(p))pending.push(p);
    for(const post of prefixPosts){
     if(post.blocks)closed.add(post.id);
     if(cacheGuards)prefix+='.'+(post.node*2+Number(post.blocks));
     ids.push(post.id);roles.push(Number(order.length>=guardCount));nodes.push(post.node);order.push(post.unit);
    }
   }
  }
  let fullCoverage=false;
  let lastProgress=0;
  function change(post,sign,affected){
   if(post.blocks&&!closed.has(post.id))move(post.id,sign,affected);
  }
  while(pending.length>1&&order.length<limit){
   let winner=0,best=-Infinity,trial=null;
   const at=order.length,reserve=reserveCount+pending.length-1,mobile=at>=guardCount;
   // With enough reserves, every free slot can be filled for any drop. A
   // participant on a unique valid surface exchanges one slot for one unit.
   // Keep those recipient counts while still recomputing each trial's drops.
   const moving=mobile?at-guardCount+1:0;
   const fillsAll=distinctSurfaces&&rally.fillsWindow(moving,reserve);
   const row=cacheGuards?guardTrialRow(prefix):null;
   for(let i=0;i<pending.length;i++){
    if(pending[i].mobile!=null&&Boolean(pending[i].mobile)!==mobile)continue;
    const post=pending[i],key=post.node*2+Number(post.blocks);
    const known=row?.get(key);
    if(known!==undefined){
     if(known>best+1e-10){best=known;winner=i;}
     continue;
    }
    if(!replaying){
     setOccupied(closed);
     roleLayout=roleValues=firstScale=null;vacancyValues.clear();replaying=true;
    }
    const affected=new Set();
    if(trial)change(trial,-1,affected);
    trial=pending[i];change(trial,1,affected);
    for(const origin of affected)updateOrigin(origin);
    if(fillsAll){
     if(!fullCoverage)rally.optimistic(rally.maxSlots,setRecipients);
    }else{
     ids[at]=trial.id;roles[at]=Number(mobile);nodes[at]=trial.node;
     updateParking(ids,roles,reserve,nodes);
    }
    fullCoverage=fillsAll;
    firstScale=null;const value=totalScore();
    if(row&&trialEntries<32768){row.set(key,value);trialEntries++;}
    // Input is in visual reading order, also used for numerical ties.
    if(value>best+1e-10){best=value;winner=i;}
   }
   const chosen=pending.splice(winner,1)[0],affected=new Set();
   if(replaying&&trial!==chosen){
    if(trial)change(trial,-1,affected);
    change(chosen,1,affected);
    for(const origin of affected)updateOrigin(origin);
   }
   if(chosen.blocks)closed.add(chosen.id);
   if(cacheGuards)prefix+='.'+(chosen.node*2+Number(chosen.blocks));
   ids[at]=chosen.id;roles[at]=Number(mobile);nodes[at]=chosen.node;
   order.push(chosen.unit);
   if(onProgress&&(order.length===1||performance.now()-lastProgress>=250)){
    onProgress(order);lastProgress=performance.now();
   }
  }
  if(pending.length===1&&order.length<limit)order.push(pending[0].unit);
  return order;
 }
 if(input.placementPosts)return {placementOrder(onProgress){
  const posts=input.placementPosts;
  return rankPosts(posts,input.rally.quotas[2],posts.filter(p=>!p.mobile).length,posts.length,onProgress);
 }};
 // For a new layout, trial every remaining post as a guard until that quota
 // is filled. The remaining posts are mobile. Equal gains use visual order.
 const screen=new Map();
 if(rally)for(let i=0;i<data.geometry.headers.length;i+=6){
  const h=data.geometry.headers;screen.set(h[i],i);
 }
 const ranksByLayout=new WeakMap();
 // Unique legal posts can contribute at most one recipient per parking slot.
 // Screen losing layouts before replaying the placement sequence.
 function roleUpperBound(ids,reserve){
  if(mode==='difference')return Infinity;
  const nodes=rally.postNodes(ids);
  if(new Set(nodes).size!==nodes.length||!nodes.every(rally.hasSurface))return Infinity;
  setLayout(ids);rally.optimistic(nodes.length+reserve,setRecipients);return totalScore();
 }
 function rankedRoles(ids,guards,reserve){
  const n=ids.length+(input.fixed?.length||0);
  if(!guards||guards===n)return Array(n).fill(guards?0:1);
  let cached=ranksByLayout.get(ids);
  if(!cached||cached.reserve!==reserve){
   cached={reserve,order:[]};ranksByLayout.set(ids,cached);
  }
  if(cached.order.length<guards){
   const nodes=rally.postNodes(ids),spawn=rally.spawnPosts(ids),h=data.geometry.headers;
   const posts=nodes.map((node,i)=>({id:node%AREA,node,unit:i,blocks:spawn[i]>=0}));
   posts.sort((a,b)=>{
    const i=screen.get(a.id),j=screen.get(b.id);
    return h[i+1]-h[j+1]||h[i+2]-h[j+2]||a.id-b.id||Number(b.blocks)-Number(a.blocks)||a.unit-b.unit;
   });
   cached.order=rankPosts(posts,reserve,guards,guards,null,true);
  }
  const roles=Array(n).fill(1);
  for(let i=0;i<guards;i++)roles[cached.order[i]]=0;
  return roles;
 }
 // Order by unrounded nearby crate mass. This ranking only seeds the search.
 // A re-arrange request sees a report with the current tanks still parked.
 // Recover the vacant map's regular landing mass for the geometric seeds.
 const mapMass=mode==='regular'&&input.initial?.length?m.values:input.multipliers;
 const mass=home?new Float64Array(AREA):mapMass;
 if(home)for(const id of homeCells)mass[id]=mapMass[id];
 const ordered=Array.from(candidates);
 const stride=SIDE+1,prefix=new Float64Array(stride*stride),heat=new Float64Array(AREA);
 for(let y=0;y<SIDE;y++){
  let sum=0;
  for(let x=0;x<SIDE;x++){
   sum+=mass[y*SIDE+x];
   prefix[(y+1)*stride+x+1]=prefix[y*stride+x+1]+sum;
  }
 }
 for(const id of ordered){
  const x=id%SIDE,y=id>>>9,left=Math.max(0,x-r+1),right=Math.min(SIDE,x+r);
  const top=Math.max(0,y-r+1)*stride,bottom=Math.min(SIDE,y+r)*stride;
  heat[id]=prefix[bottom+right]-prefix[top+right]-prefix[bottom+left]+prefix[top+left];
 }
 // With similar neighbourhoods, try parking beside the richer drop first.
 ordered.sort((a,b)=>heat[b]-heat[a]||mass[a]-mass[b]||a-b);
 // In a dense formation, parking on a rich drop can take that drop away
 // from several neighbours. Use this only to seed, then score the joint layout.
 const occupiedCost=Math.min(unitArea-1,input.limit-1);
 const seedOrder=ordered.length>1&&occupiedCost>0?ordered.slice().sort((a,b)=>
  heat[b]-heat[a]-occupiedCost*((blocks[b]?mass[b]:0)-(blocks[a]?mass[a]:0))||a-b):ordered;
 // Cheap local proxy. A rich landing cell is valuable to nearby units if
 // it stays open. Sample neighbours directly for small radii, use bounded
 // quadrature for wide buff windows. Only score() publishes an expectation.
 function merit(id,used){
  const cx=id&511,cy=id>>>9,step=Math.max(1,Math.ceil((Math.min(r,512)*2-1)/7));
  let neighbours=0,lost=0;
  for(let y=Math.max(0,cy-r+1);y<Math.min(512,cy+r);y+=step){
   for(let x=Math.max(0,cx-r+1);x<Math.min(512,cx+r);x+=step){
    const p=y*512+x;if(p===id||!used.has(p))continue;
    neighbours++;if(blocks[p])lost+=mass[p];
   }
  }
  return heat[id]-.45*step*step*(lost+(blocks[id]?mass[id]*neighbours:0));
 }
 // Recompute priorities on the incumbent's actual landing distribution. Moving
 // a whole group can turn an initially ordinary empty square into the main drop.
 // A summed-area table prices an entire row of candidate centres in linear time.
 let minX=SIDE,minY=SIDE,maxX=-1,maxY=-1;
 for(const id of ordered){const x=id&511,y=id>>>9;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);}
 function refreshLandingMass(){
  if(liveMass){
   for(const id of dirtyMass){
    let value=0;if(!home||home[id])for(const [pair,n] of m.terms.get(id)||[])value+=m.baseWeights[pair]*n;
    liveMass[id]=value;massChanged[id]=0;
   }
   dirtyMass.length=0;
  }
  return liveMass||opening.base.hits;
 }
 function liveOrder(ids,includeInteriors=false){
  score(ids);
  refreshLandingMass();
  const used=new Set(ids),left=Math.max(0,minX-r+1),right=Math.min(SIDE-1,maxX+r-1);
  const top=Math.max(0,minY-r+1),bottom=Math.min(SIDE-1,maxY+r-1),width=right-left+2;
  const sums=new Float64Array(width*(bottom-top+2));
  for(let y=top;y<=bottom;y++){
   let total=0;for(let x=left;x<=right;x++){
    const id=y*SIDE+x,i=(y-top+1)*width+x-left+1;
    if(!home||home[id])total+=liveMass?liveMass[id]:m.statuses[id]===1?opening.base.hits[id]:0;
    sums[i]=sums[i-width]+total;
   }
  }
  const added=[],retained=[];
  // A repair that only removes a unit needs ranks for occupied cells alone.
  const sites=includeInteriors?used:ordered;
  for(const id of sites){
   const x=id&511,y=id>>>9,l=Math.max(left,x-r+1)-left,h=Math.min(right+1,x+r)-left;
   const u=(Math.max(top,y-r+1)-top)*width,d=(Math.min(bottom+1,y+r)-top)*width;
   const around=sums[d+h]-sums[d+l]-sums[u+h]+sums[u+l];
   const displaced=blocks[id]?(liveMass?liveMass[id]:m.statuses[id]===1?opening.base.hits[id]:0):0;
   const item={id,worth:around-displaced*(1+coverage[id]*.68),landing:displaced};
   if(used.has(id))retained.push(item);else added.push(item);
  }
  added.sort((a,b)=>b.worth-a.worth||a.id-b.id);
  retained.sort((a,b)=>a.worth-b.worth||a.id-b.id);
  const openings=added.filter(v=>v.landing>0&&coverage[v.id]>0).sort((a,b)=>b.landing-a.landing||a.id-b.id);
  const interiors=includeInteriors?retained.slice().sort((a,b)=>
   coverage[b.id]*(heat[b.id]+mass[b.id])-coverage[a.id]*(heat[a.id]+mass[a.id])||a.id-b.id
  ).slice(0,4).map(v=>v.id):[];
  return {add:added.map(v=>v.id),drop:retained.map(v=>v.id),openings,interiors};
 }
 // The crate has already landed when units leave. Price each original post
 // using the distribution with the entire starting formation still in place.
 function standingCosts(ids){
  setLayout(ids);
  if(roleValues)return roleValues;
  const all=ids.concat(input.fixed||[]),weights=mode!=='opening'&&roleMask?weightsFor(roleMask):null;
  const scale=opening?(firstScale??=openingScale(terminal)):0;
  function landing(id){
   if(home&&!home[id]||m.statuses[id]!==1)return 0;
   const first=opening?opening.base.hits[id]*scale:0;
   if(mode==='opening')return first;
   let regular=0;
   if(weights)for(const [pair,n] of m.terms.get(id)||[])regular+=n*weights[pair];
   return mode==='difference'?Math.abs(first-regular):regular;
  }
  let left=SIDE,top=SIDE,right=0,bottom=0;
  for(const id of all){
   const x=id%SIDE,y=id>>>9;
   left=Math.min(left,Math.max(0,x-r+1));right=Math.max(right,Math.min(SIDE,x+r));
   top=Math.min(top,Math.max(0,y-r+1));bottom=Math.max(bottom,Math.min(SIDE,y+r));
  }
  if(all.length*(2*r-1)**2<(right-left)*(bottom-top)){
   roleValues=all.map(id=>{let sum=0;windowCells(id,r,k=>{if(k!==id)sum+=landing(k);});return sum/unitArea;});
  }else{
   // Reuse the seed prefix buffer, which was only needed during setup.
   prefix.fill(0,top*stride+left,top*stride+right+1);
   for(let y=top;y<bottom;y++){
    let sum=0,prev=y*stride+left,i=prev+stride;prefix[i]=0;
    for(let x=left;x<right;x++){sum+=landing(y*SIDE+x);prefix[++i]=prefix[++prev]+sum;}
   }
   roleValues=all.map(id=>{
    const x=id%SIDE,y=id>>>9,l=Math.max(0,x-r+1),h=Math.min(SIDE,x+r),u=Math.max(0,y-r+1)*stride,d=Math.min(SIDE,y+r)*stride;
    return Math.max(0,prefix[d+h]-prefix[u+h]-prefix[d+l]+prefix[u+l]-landing(id))/unitArea;
   });
  }
  return roleValues;
 }
 function landingMass(ids){setLayout(ids);return refreshLandingMass();}
 return {score,standingCosts,vacancyCosts,rankedRoles,roleUpperBound,fillsWindow:rally?.fillsWindow,reserveFillsWindow:!!rally&&input.rally.quotas[2]>=rally.maxSlots,maxSlots:rally?.maxSlots,rallySeed:rally?(quotas=input.rally.quotas)=>rally.seed(ordered,heat,mass,baseFlags,blocks,quotas):null,ordered,seedOrder,heat,merit,liveOrder,landingMass,mass,baseFlags,statuses:m.statuses,denseSeedFirst:Math.min(input.limit,ordered.length)>=unitArea};
}
function smallSpace(n,k){
 let terms=1,total=1;
 for(let i=1;i<=k;i++){terms=terms*(n-i+1)/i;total+=terms;if(total>1024)return false;}
 return true;
}
function* combinations(ids,k,copies,at=0,prefix=[]){
 for(let i=at;i<ids.length;i++){
  const start=prefix.length,max=Math.min(k-start,copies.get(ids[i])||1);
  for(let n=0;n<max;n++){
   prefix.push(ids[i]);yield prefix.slice();
   if(prefix.length<k)yield* combinations(ids,k,copies,i+1,prefix);
  }
  prefix.length=start;
 }
}
// Coordinates here are map rows/columns, the two sloping axes on screen.
function cellAt(x,y){return x>=0&&x<SIDE&&y>=0&&y<SIDE?y*SIDE+x:-1;}
function cardinalNeighbours(id){
 const x=id&511,y=id>>>9;
 return [cellAt(x-1,y),cellAt(x+1,y),cellAt(x,y-1),cellAt(x,y+1)];
}
// Grow inward from the legal rim, then fill the band nearest a productive
// boundary site. Once it contains the nearest k sites, widening it further
// produces exactly the same seed. The radius only chooses the first width.
function* boundaryBandSeeds(pool,legal,mass,k,r){
 if(k<2||pool.length<=k)return;
 const depth=new Map(),queue=[];
 let peak;
 for(const id of pool)if(cardinalNeighbours(id).some(p=>!legal.has(p))){
  depth.set(id,1);queue.push(id);
  if(peak===undefined||mass[id]>mass[peak])peak=id;
 }
 if(peak===undefined)return;
 for(let i=0;i<queue.length;i++)for(const p of cardinalNeighbours(queue[i])){
  if(legal.has(p)&&!depth.has(p)){depth.set(p,depth.get(queue[i])+1);queue.push(p);}
 }
 const distance=id=>Math.max(Math.abs((id&511)-(peak&511)),Math.abs((id>>>9)-(peak>>>9)));
 const byDistance=pool.slice().sort((a,b)=>distance(a)-distance(b)||mass[b]-mass[a]||a-b);
 let widest=1,byLayer;
 for(let i=0;i<k;i++)widest=Math.max(widest,depth.get(byDistance[i]));
 const widths=new Set([Math.max(1,Math.min(widest,r-1)),1,Math.min(widest,r)]);
 for(let w=2;w<=widest;w++)widths.add(w);
 for(const w of widths){
  const ids=[];
  for(const id of byDistance)if(depth.get(id)<=w){ids.push(id);if(ids.length===k)break;}
  if(ids.length===k)yield ids;
  else{
   // More units than fit in the entire band: fill the next layer first.
   byLayer??=byDistance.slice().sort((a,b)=>depth.get(a)-depth.get(b));
   yield completePlan(ids,byLayer,k);
  }
 }
}
function completePlan(prefix,pool,k,holes=new Set()){
 const used=new Set(),out=[];
 for(const part of [prefix,pool])for(const id of part){
  if(out.length>=k)return out;
  if(!holes.has(id)&&!used.has(id)){out.push(id);used.add(id);}
 }
 return out;
}
function* ridgeSeeds(pool,locations,mass,heat,k,r){
 let peak=pool[0];
 for(const id of pool)if(mass[id]>mass[peak])peak=id;
 const x=peak&511,y=peak>>>9,variants=[];
 for(const rows of new Set([2,Math.min(k,SIDE,Math.max(1,r-1))])){
  for(const vertical of [false,true])for(const side of [-1,1]){
   const strip=[],columns=new Map(),bands=new Map(),target=k+Math.ceil(k/2);
   const at=(col,row)=>cellAt(x+(vertical?row*side:col),y+(vertical?col:row*side));
   // Short edges can run out before the unit budget. Continue into the
   // next parallel rows, still growing from the same hotspot.
   for(let band=0;band*rows<SIDE&&strip.length<target;band++){
    const before=strip.length,reach=[true,true];
    for(let distance=0;distance<SIDE&&strip.length<target;distance++){
     for(const direction of distance?[0,1]:[0]){
      if(!reach[direction])continue;
      const col=distance*(direction?1:-1);let any=false;
      for(let row=0;row<rows;row++){
       const id=at(col,band*rows+row);if(!locations.has(id))continue;
       strip.push(id);columns.set(id,col);bands.set(id,band);any=true;
      }
      if(!any)reach[direction]=false;
     }
     if(!reach[0]&&!reach[1])break;
    }
    if(strip.length===before)break;
   }
   const front=strip.slice(0,k);
   const strength=front.reduce((sum,id)=>sum+mass[id],0);
   const adjacent=[-1,0,1].some(col=>locations.has(at(col,1)));
   variants.push({rows,strip,columns,bands,strength,front,adjacent});
  }
 }
 variants.sort((a,b)=>Number(b.adjacent)-Number(a.adjacent)||b.strength-a.strength||b.front.length-a.front.length);
 // The first pair specifically tests two dense rows, including the hot cell.
 for(const v of new Set([variants.find(v=>v.rows===2),variants[0]])){
  yield completePlan(v.strip,pool,k);
  const period=Math.max(3,2*r-1),bins=new Map();
  for(const id of v.front){
   const col=v.columns.get(id),bin=Math.round(col/period),key=v.bands.get(id)*1024+bin,previous=bins.get(key);
   // Open an actual occupied site within each strip, including the first rows.
   if(Math.abs(col-bin*period)>Math.floor(period/4))continue;
   if(previous===undefined||mass[id]>mass[previous]||mass[id]===mass[previous]&&heat[id]>heat[previous])bins.set(key,id);
  }
  yield completePlan(v.strip,pool,k,new Set(bins.values()));
 }
}
function* cornerSeeds(pool,locations,mass,heat,k,r){
 if(k<5)return;
 const corners=[];
 for(const id of pool){
  const x=id&511,y=id>>>9;
  for(const dx of [-1,1]){
   if(locations.has(cellAt(x-dx,y))||!locations.has(cellAt(x+dx,y)))continue;
   for(const dy of [-1,1]){
    if(locations.has(cellAt(x,y-dy))||!locations.has(cellAt(x,y+dy)))continue;
    const arms=[[],[]];let strength=heat[id];
    for(const axis of [0,1])for(let d=1;d<Math.min(k,SIDE);d++){
     const ax=x+(axis?0:dx*d),ay=y+(axis?dy*d:0),p=cellAt(ax,ay);
     if(!locations.has(p)||locations.has(cellAt(ax-(axis?dx:0),ay-(axis?0:dy))))break;
     arms[axis].push(p);strength+=mass[p]/(1+d/Math.max(1,r));
    }
    const shorter=Math.min(...arms.map(a=>a.length));
    if(shorter>=2){
     const rank=strength*Math.min(1,shorter/Math.max(2,r));
     corners.push({x,y,dx,dy,id,arms,rank});
     corners.sort((a,b)=>b.rank-a.rank||a.id-b.id);if(corners.length>2)corners.pop();
    }
   }
  }
 }
 for(const c of corners){
  for(const rayShare of [.60,.36]){
   const holes=new Set();
   for(const [axis,arm] of c.arms.entries()){
    const distance=Math.min(arm.length-1,Math.max(1,r-axis));
    let hole=arm[distance-1];
    // The longer-arm template leaves the two openings staggered by one
    // cell. The compact alternative may slide them to a richer landing.
    if(rayShare<.5)for(let i=Math.max(0,distance-2);i<Math.min(arm.length-1,distance+1);i++)
     if(mass[arm[i]]>mass[hole])hole=arm[i];
    holes.add(hole);
   }
   const prefix=[c.id],target=Math.ceil(k*rayShare);
   for(let i=0;i<Math.max(...c.arms.map(a=>a.length))&&prefix.length<target;i++)
    for(const arm of c.arms)if(i<arm.length&&!holes.has(arm[i])&&prefix.length<target)prefix.push(arm[i]);
   // Fill the shared buff windows at the elbow before extending the arms.
   const used=new Set(prefix);
   for(let depth=2;depth<Math.min(SIDE,2*Math.ceil(Math.sqrt(k))+2*r)&&prefix.length<k;depth++){
    for(let u=1;u<depth&&prefix.length<k;u++){
     const id=cellAt(c.x+u*c.dx,c.y+(depth-u)*c.dy);
     if(locations.has(id)&&!used.has(id)){prefix.push(id);used.add(id);}
    }
   }
   yield completePlan(prefix,pool,k,holes);
  }
 }
}
// A full buff window with one landing left open, tucked against two edges.
function* cornerCourts(pool,locations,heat,k,r,mass){
 const width=2*r-1;
 if(r<2||r>8||k<width*width-1)return;
 const corners=[];
 for(const id of pool){
  const x=id&511,y=id>>>9;
  for(const dx of [-1,1])for(const dy of [-1,1]){
   if(locations.has(cellAt(x-dx,y))||locations.has(cellAt(x,y-dy)))continue;
   const at=(u,v)=>cellAt(x+dx*u,y+dy*v),core=[],hole=at(r-1,r-1);
   for(let v=0;v<width;v++)for(let u=0;u<width;u++){
    const p=at(u,v);if(locations.has(p))core.push(p);
   }
   if(core.length!==width*width)continue;
   corners.push({id,x,y,at,core,hole,rank:heat[hole]});
  }
 }
 corners.sort((a,b)=>b.rank-a.rank||a.id-b.id);
 const separated=[];
 for(const c of corners){
  if(separated.every(q=>Math.max(Math.abs(q.x-c.x),Math.abs(q.y-c.y))>=width*2))separated.push(c);
  if(separated.length===4)break;
 }
 for(const count of [1,2,4]){
  if(separated.length<count)continue;
  const group=separated.slice(0,count),holes=new Set(group.map(c=>c.hole));
  const core=group.flatMap(c=>c.core),protectedCore=new Set(core),arms=[];
  for(const c of group){
   for(const axis of [0,1])for(let d=width;d<SIDE;d++){
    const at=depth=>axis?c.at(depth,d):c.at(d,depth);
    if(!locations.has(at(0)))break;
    for(let depth=0;depth<r;depth++){
     const id=at(depth);if(!locations.has(id)||protectedCore.has(id))continue;
     if(group.some(q=>q!==c&&Math.max(Math.abs((id&511)-q.x),Math.abs((id>>>9)-q.y))<d))continue;
     // Short, parallel fingers share a continuous outer row.
     if(depth>0&&(d-width)%(r+1)===0){holes.add(id);continue;}
     arms.push({id,rank:(mass[at(0)]+heat[id]/(width*width))/(1+depth/r)});
    }
   }
  }
  arms.sort((a,b)=>b.rank-a.rank||a.id-b.id);
  yield completePlan(core.concat(arms.map(p=>p.id)),pool,k,holes);
  const windows=[];
  for(const c of group)for(const axis of [0,1])for(let offset=r;offset<SIDE;offset+=r){
   const center=axis?c.at(r-1,r-1+offset):c.at(r-1+offset,r-1);
   if(!locations.has(center))break;
   const cells=[];windowCells(center,r,p=>{if(locations.has(p))cells.push(p);});
   if(cells.length!==width*width)break;
   windows.push({center,cells,rank:heat[center]/(1+offset/width)});
  }
  windows.sort((a,b)=>b.rank-a.rank||a.center-b.center);
  const openings=new Set(group.map(c=>c.hole)),packed=new Set(core.filter(id=>!openings.has(id)));
  for(const w of windows){
   if(packed.size>=k)break;
   openings.add(w.center);packed.delete(w.center);
   for(const id of w.cells)if(!openings.has(id))packed.add(id);
  }
  yield completePlan(packed,pool,k,openings);

 }
}
// Estimate the direction and depth of a high-probability ridge from the
// undeployed map. Along each ridge, keep the first rows dense and stagger
// openings one buff radius inward. Two perpendicular ridges jointly fill
// their corner. Weak interior cells are filled in short parallel rows.
function* bandSeeds(pool,mass,heat,k,r){
 if(r<2||r>12||k<8)return;
 const top=Math.min(pool.length,Math.max(128,8*k));
 const sites=pool.slice(0,top),features=[];
 for(const id of sites){
  const x=id&511,y=id>>>9;
  let horizontal=0,vertical=0,dx=0,dy=0;
  for(let d=1-r*2;d<r*2;d++){
   const depth=Math.abs(d),decay=1/(1+depth*.32);
   const along=(x,y,ax,ay)=>{
    const center=mass[cellAt(x,y)]||0;
    return Math.max(0,center*.65+((mass[cellAt(x+ax,y+ay)]||0)+(mass[cellAt(x-ax,y-ay)]||0))*.175)*decay;
   };
   const h=along(x,y+d,1,0),v=along(x+d,y,0,1);
   if(h>horizontal){horizontal=h;dy=depth;}
   if(v>vertical){vertical=v;dx=depth;}
  }
  features.push({id,x,y,dx,dy,horizontal,vertical});
 }
 const peak=pool[0],period=2*r-1;
 for(const [phase,spacing,depth] of [[0,period-1,r-1],[1,period,r-1],[2,period-1,r-1],[0,period,r]]){
  const order=features.map(p=>{
   const h=p.horizontal>=p.vertical,d=h?p.dy:p.dx;
   const col=h?p.x-(peak&511):p.y-(peak>>>9);
   const vent=d===depth&&(col+phase)%spacing===0;
   const row=d>depth&&((d-depth)%r===0);
   const strength=Math.max(p.horizontal,p.vertical)+.40*Math.min(p.horizontal,p.vertical);
   return {id:p.id,rank:(strength+.16*heat[p.id]/period)*(vent?.06:row?1.4:1)};
  }).sort((a,b)=>b.rank-a.rank||a.id-b.id);
  yield order.slice(0,k).map(p=>p.id);
 }
}
// Surround selected landing sites with a full buff window. A site just
// inside a shoreline can collect border drops and reach a tank on every
// side. Overlapping adjacent windows share tanks; the openings stay empty.
function* pocketSeeds(pool,locations,mass,heat,k,r){
 if(r<2||r>8||k<8)return;
 const window=2*r-1,area=window**2;
 const sites=pool.slice(0,Math.min(pool.length,Math.max(96,k*5)));
 const hubs=[];
 for(const id of sites){
  const cells=[];windowCells(id,r,p=>{if(p!==id&&locations.has(p))cells.push(p);});
  if(!cells.length)continue;
  cells.sort((a,b)=>heat[b]-heat[a]||mass[b]-mass[a]||a-b);
  hubs.push({id,cells,worth:heat[id]*(cells.length/area)**1.5});
 }
 hubs.sort((a,b)=>b.worth-a.worth||a.id-b.id);
 for(const spacing of new Set([window-1,window,Math.max(r,window-2)])){
  const holes=new Set(),used=new Set(),plan=[];
  for(const hub of hubs){
   const x=hub.id&511,y=hub.id>>>9;
   let close=false;
   for(const id of holes)if(Math.max(Math.abs((id&511)-x),Math.abs((id>>>9)-y))<spacing){close=true;break;}
   if(close||used.has(hub.id))continue;
   holes.add(hub.id);
   for(const id of hub.cells){
    if(!used.has(id)&&!holes.has(id)){used.add(id);plan.push(id);}
    if(plan.length===k)break;
   }
   if(plan.length===k)break;
  }
  if(plan.length)yield completePlan(plan,pool,k,holes);
 }
}
// Screen constructed starts by redirecting mass from each newly blocked
// landing to its nearest open ring. The actual solver still scores winners.
function estimateSeed(ids,mass,heat,blocks,grid,statuses,r,fixed){
 const taken=new Set(ids),coverage=new Map();let sum=0;
 for(const id of ids)sum+=heat[id]-mass[id];
 for(const group of [ids,fixed||[]])for(const id of group)windowCells(id,r,p=>{if(p!==id)coverage.set(p,(coverage.get(p)||0)+1);});
 for(const id of ids){
  if(!blocks[id]||!mass[id]||!(grid[id]&3))continue;
  const x=id&511,y=id>>>9,kind=grid[id]&3;let weight=0,transferred=0;
  function landing(cx,cy){
   const p=cellAt(cx,cy);if(p<0||!(grid[p]&kind)||taken.has(p)&&blocks[p])return;
   const w=1+Math.sqrt(Math.max(0,mass[p]));weight+=w;
   if(statuses[p]===1)transferred+=w*(coverage.get(p)||0);
  }
  for(let d=1;!weight&&d<=Math.min(2*r,10);d++){
   for(let a=-d;a<=d;a++){landing(x+a,y-d);landing(x+a,y+d);}
   for(let a=1-d;a<d;a++){landing(x-d,y+a);landing(x+d,y+a);}
  }
  sum+=mass[id]*((weight?transferred/weight:0)-(coverage.get(id)||0));
 }
 return sum;
}
function* guidedMoves(incumbent,liveOrder,k,random,probeDonors){
 const {add,drop,openings}=liveOrder(incumbent),n=Math.min(add.length,drop.length);
 if(!n)return;
 const take=(list,width)=>list[Math.floor(random()*Math.min(list.length,width))];
 // Sample the true cost of opening a few occupied sites. An edge tank
 // with modest personal Buff can still redirect drops towards many others.
 if(probeDonors&&incumbent.length>=16){
  const sampled=new Set(drop.slice(0,3));
  for(let i=0;i<13;i++)sampled.add(take(drop,i%2?drop.length:Math.max(6,Math.ceil(k/3))));
  const donors=[];
  for(const id of sampled){
   const trial=incumbent.slice();trial.splice(trial.indexOf(id),1);
   const measured=yield trial;if(measured)donors.push({id,value:measured.value});
  }
  donors.sort((a,b)=>b.value-a.value);
  for(const {id} of donors.slice(0,3)){
   const targets=new Set(add.slice(0,3));
   for(let i=0;i<6;i++)targets.add(take(add,Math.max(6,Math.ceil(k/2))));
   for(const target of targets){const trial=incumbent.slice();trial[trial.indexOf(id)]=target;yield trial;}
  }
 }
 // Sliding a hole means parking on a rich *current* drop. An ordinary
 // marginal ranking penalizes that move, even if the adjacent square that
 // opens would collect the same drops and reach more units.
 const used=new Set(incumbent);
 for(let i=0;i<Math.min(4,openings.length);i++){
  const at=i?Math.floor(random()*Math.min(16,openings.length)):0;
  const id=openings[at].id,x=id&511,y=id>>>9,alternatives=[];
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
   const old=cellAt(x+dx,y+dy);if(used.has(old))alternatives.push(old);
  }
  for(let j=0;j<Math.min(6,alternatives.length);j++){
   const idx=j+Math.floor(random()*(alternatives.length-j));
   [alternatives[j],alternatives[idx]]=[alternatives[idx],alternatives[j]];
   const trial=incumbent.slice();trial[trial.indexOf(alternatives[j])]=id;yield trial;
  }
 }
 // Test inexpensive changes first, then move small groups together so an
 // initially mediocre landing site can benefit several neighbours at once.
 for(let i=0;i<32;i++){
  const count=Math.min(n,i<12?1:i<24?2:4);
  const removed=new Set(),inserted=new Set();
  for(let j=0;j<count;j++){
   removed.add(i<4?drop[(i>>1)%n]:take(drop,Math.max(4,Math.ceil(drop.length*.22))));
   inserted.add(i<4?add[i%2%n]:take(add,Math.max(5,Math.ceil(k*.25))));
  }
  const replace=Math.min(removed.size,inserted.size),free=k-incumbent.length;
  const cut=new Set(Array.from(removed).slice(0,Math.max(0,replace-free)));
  const trial=[];
  for(const id of incumbent)if(!cut.delete(id))trial.push(id);
  yield trial.concat(Array.from(inserted).slice(0,replace));
 }
}
function* patternedSeeds(pool,order,k,r,merit){
 const origin=pool[0],px=origin&511,py=origin>>>9;
 const period=Math.min(512,Math.max(2,2*r-1)),height=Math.min(Math.max(1,r-1),512);
 const ranked=[],seen=new Set();
 for(const rows of new Set([height,Math.max(1,height-1),height+1])){
  for(let axis=0;axis<4;axis++)for(let phase=0;phase<3;phase++){
   const plan=[];
   for(const id of order){
    const x=(id&511)-px,y=(id>>>9)-py;
    const row=axis===0?y:axis===1?x:axis===2?x+y:x-y;
    const col=axis===1?y:x;
    // Leave one landing site per period in each perforated row.
    if((row+phase)%(rows+1)===0&&(col+phase*Math.ceil(period/3))%period===0)continue;
    plan.push(id);if(plan.length===k)break;
   }
   if(!plan.length)continue;
   const key=plan.join(',');if(seen.has(key))continue;seen.add(key);
   const used=new Set(plan);let estimate=0;for(const id of plan)estimate+=merit(id,used);
   ranked.push({plan,estimate,axis});
  }
 }
 ranked.sort((a,b)=>b.estimate-a.estimate);
 const axes=new Set();
 for(const item of ranked)if(!axes.has(item.axis)){axes.add(item.axis);yield item.plan;}
 for(const item of ranked.slice(0,3))yield item.plan;
}
function* proposals(pool,seedOrder,denseSeedFirst,limit,best,random,merit,r,exhaustive,copies){
 const k=limit;
 if(!k){yield [];return;}
 // An immediately useful full group and its shorter prefixes, before refinement.
 yield (denseSeedFirst?seedOrder:pool).slice(0,k);
 if(k>1){yield (denseSeedFirst?pool:seedOrder).slice(0,k);yield pool.slice(0,1);}
 if(exhaustive){yield [];yield* combinations(pool,k,copies);return;}
 if(k>=5)yield* patternedSeeds(pool,seedOrder,k,r,merit);
 for(let length=2;length<k;length*=2)yield pool.slice(0,length);
 const locations=new Set(pool),pick=n=>Math.floor(random()*n);
 let round=0;
 while(true){
  const incumbent=best(),plan=incumbent.slice(),used=new Set(plan);
  const op=round++%10;
  if(op===9||!plan.length){
   // Randomized hot starts escape a locally good cluster. Occasionally sample
   // the entire region so a low initial heat estimate never excludes a cell.
   const width=Math.min(pool.length,Math.max(12,2*k)),length=Math.min(pool.length,op===9?1+pick(k):k);
   const sample=pool.slice(0,round%3===0?pool.length:Math.max(width,length));
   for(let i=0;i<length;i++){const j=i+pick(sample.length-i);[sample[i],sample[j]]=[sample[j],sample[i]];}
   yield sample.slice(0,length);continue;
  }
  if(op===7){plan.splice(pick(plan.length),1);yield plan;continue;}
  const replace=plan.length===k||op>=3;
  let anchor=plan[pick(plan.length)];
  if(replace){const [old]=plan.splice(pick(plan.length),1);if(!plan.includes(old))used.delete(old);anchor=old;}
  if(op===8&&plan.length){const [old]=plan.splice(pick(plan.length),1);if(!plan.includes(old))used.delete(old);}
  const target=Math.min(k,incumbent.length+(replace?0:1));
  for(let j=0;plan.length<target&&j<32;j++){
   const x=(anchor&511)+pick(7)-3,y=(anchor>>>9)+pick(7)-3;
   const nearby=op>=4&&j<5&&x>=0&&x<512&&y>=0&&y<512;
   const id=nearby?y*512+x:pool[pick(j%5===4?pool.length:Math.min(pool.length,Math.max(16,k*3)))];
   if(!locations.has(id)||used.has(id))continue;
   let winner=id;
   if(op<7){
    let highest=merit(id,used);
    for(let trial=0;trial<5;trial++){
     let candidate;
     if(trial<3){
      const nx=(anchor&511)+pick(9)-4,ny=(anchor>>>9)+pick(9)-4;
      if(nx<0||ny<0||nx>=SIDE||ny>=SIDE)continue;
      candidate=ny*SIDE+nx;
     }else candidate=pool[pick(Math.min(pool.length,Math.max(24,k*4)))];
     if(!locations.has(candidate)||used.has(candidate))continue;
     const value=merit(candidate,used);if(value>highest){winner=candidate;highest=value;}
    }
   }
   used.add(winner);plan.push(winner);
  }
  yield plan;
 }
}
function countsOf(ids){
 const counts=new Map();for(const id of ids)bump(counts,id,1);return counts;
}
function byMerit(ids,merit){
 const used=new Set(ids);
 return ids.map(id=>({id,value:merit(id,used)})).sort((a,b)=>b.value-a.value||a.id-b.id).map(v=>v.id);
}
// Project positions onto this search's legal cells, stack allowances and quotas.
// Only positions and roles cross searches. Scores always come from the new scorer.
function warmLayouts(input,scorer){
 const current=input.initial||[],copies=countsOf(current),legal=new Set(scorer.ordered);
 const fixedGuards=input.fixedRoles?input.fixedRoles.filter(v=>!v).length:(input.fixed?.length||0);
 const total=input.autoAllocate?input.rally.quotas.reduce((a,b)=>a+b,0):null;
 const capacity=input.autoAllocate?Math.min(input.limit,total-(input.fixed?.length||0)):input.limit;
 const history=(input.history||[]).map(h=>Array.isArray(h)?{ids:h}:h);
 const nearest=history[0],fillPosts=history.find(h=>h.ids.length)?.ids||[];
 const marks=countsOf(input.initialGuards||[]);
 const currentPlan={ids:current,roles:current.map(id=>{if(!marks.has(id))return 1;bump(marks,id,-1);return 0;})};
 function project(plan,preferred,limit=capacity,fill=!input.autoAllocate){
  if(!limit)return {ids:[],guards:fixedGuards};
  const used=new Map(),ids=[],guardCopies=new Map();
  for(let i=0;i<plan.ids.length;i++){
   const id=plan.ids[i];
   if(!legal.has(id)||(used.get(id)||0)>=(copies.get(id)||1))continue;
   ids.push(id);bump(used,id,1);if(!plan.roles?.[i])bump(guardCopies,id,1);
  }
  if(ids.length>limit){
   const held=[],moving=[];
   const ranked=byMerit(ids,scorer.merit);
   if(preferred)ranked.sort((a,b)=>Number(preferred.has(b))-Number(preferred.has(a)));
   for(const id of ranked){
    if(guardCopies.has(id)){held.push(id);bump(guardCopies,id,-1);}else moving.push(id);
   }
   const desired=input.autoAllocate?held.length:Math.max(0,(input.rally?.quotas[0]??limit)-fixedGuards);
   const keepMoving=preferred?Math.min(limit,moving.filter(id=>preferred.has(id)).length):0;
   const keepHeld=preferred?held.filter(id=>preferred.has(id)).length:0;
   const keep=Math.min(held.length,limit-keepMoving,Math.max(desired,keepHeld,limit-moving.length));
   return {ids:held.slice(0,keep).concat(moving.slice(0,limit-keep)),guards:keep+fixedGuards};
  }
  let guards=fixedGuards;
  for(const n of guardCopies.values())guards+=n;
  if(fill&&ids.length<limit){
   for(const source of [current,fillPosts,scorer.seedOrder]){
    for(const id of source){
     if(ids.length===limit)break;
     if(!legal.has(id)||(used.get(id)||0)>=(copies.get(id)||1))continue;
     ids.push(id);bump(used,id,1);
    }
    if(ids.length===limit)break;
   }
  }
  return {ids,guards};
 }
 function mergePosts(old,actual){
  // Union of occurrences, so an overlapping post (including a stack) is not
  // counted twice. When over capacity, first try retaining the added posts.
  const oldCopies=countsOf(old.ids),added=[],roles=[];
  actual.ids.forEach((id,i)=>{
   if(oldCopies.has(id))bump(oldCopies,id,-1);
   else{added.push(id);roles.push(actual.roles?.[i]||0);}
  });
  if(!added.length||!oldCopies.size)return null;
  return project({ids:added.concat(old.ids),roles:roles.concat(old.roles?.slice(0,old.ids.length)||old.ids.map(()=>0))},new Set(added));
 }
 function* suggestions(){
  const old=nearest&&project(nearest),historyFirst=input.seedMaximum||input.autoAllocate;
  if(old&&historyFirst)yield old;
  if(current.length)yield project(currentPlan);
  if(nearest){
   if(!historyFirst)yield old;
   const merged=mergePosts(nearest,currentPlan);
   if(merged)yield merged;
   // The unchanged posts used the difference as reserves. Also try keeping
   // the old reserve count, changing just the number of deployed posts.
   if(input.autoAllocate&&Number.isSafeInteger(nearest.total)&&nearest.total!==total){
    const oldReserve=Math.max(0,nearest.total-nearest.ids.length);
    const n=Math.min(capacity,Math.max(0,total-oldReserve-(input.fixed?.length||0)));
    if(n!==old.ids.length){
     const changed=project(nearest,null,n,true);yield changed;
     if(changed.ids.length>old.ids.length)yield {ids:changed.ids,guards:changed.guards+changed.ids.length-old.ids.length};
    }
   }
  }
  for(const h of history)if(h!==nearest)yield project(h);
 }
 function* unique(plans){
  const seen=new Set();
  for(const p of plans){
   if(!p)continue;
   const key=(input.autoAllocate?p.guards+';':'')+p.ids.slice().sort((a,b)=>a-b).join(',');
   if(!seen.has(key)){seen.add(key);yield p;}
  }
 }
 function edits(actual,previous){
  return unique([project(actual),mergePosts(previous,actual)]);
 }
 return {starts:unique(suggestions()),edits};
}
// Edits are counted against the original multiset, even after many rounds.
// Protect original units. Unused slots can be filled independently of the
// number of original units that may be moved or removed.
function nearOriginal(trial,baseline,edits,k){
 const remaining=countsOf(baseline),kept=[],added=[];
 for(const id of trial){
  if(remaining.has(id)){kept.push(id);bump(remaining,id,-1);}
  else added.push(id);
 }
 let needed=baseline.length-edits-kept.length;
 if(needed>0)for(const id of baseline){
  if(!remaining.has(id))continue;
  kept.push(id);bump(remaining,id,-1);if(--needed===0)break;
 }
 return kept.concat(added.slice(0,k-kept.length));
}
function* repairedSeeds(history,locations,copies,k,order,merit,originals,capacity){
 for(const snapshot of history){
  const kept=[],seen=new Map();
  for(const id of snapshot)if(locations.has(id)&&(seen.get(id)||0)<(copies.get(id)||1)){
   kept.push(id);bump(seen,id,1);
  }
  if(!kept.length)continue;
  const ranked=kept.length>k?byMerit(kept,merit):kept;
  const plan=[],used=new Map();let spent=0;
  function add(id){
   const count=used.get(id)||0;
   if(count>=(originals.get(id)||0)){
    if(spent>=capacity)return;
    spent++;
   }
   plan.push(id);bump(used,id,1);
  }
  for(const id of ranked){if(plan.length>=k)break;add(id);}
  const retained=plan.slice();
  if(plan.length<k){
   for(const id of order){if(plan.length>=k)break;if(!used.has(id))add(id);}
  }
  if(plan.length)yield plan;
  if(retained.length&&retained.length!==plan.length)yield retained;
 }
}
// A few independent walkers share the incremental scorer. Batches keep nearby
// proposals together; crossing between two unrelated layouts is more costly.
function annealingPool(k,liveOrder,random){
 const chains=[];let turn=0;
 function offer(plan){
  if(!plan?.ids.length)return;
  let similar=null,overlap=0;
  for(const chain of chains){
   const denom=Math.max(plan.ids.length,chain.best.ids.length);
   let common=0;for(const id of plan.ids)if(chain.sites.has(id))common++;
   if(common/denom>.8&&common/denom>overlap){similar=chain;overlap=common/denom;}
  }
  if(similar){
   if(plan.value>similar.best.value){similar.best=plan;similar.sites=new Set(plan.ids);}
   return;
  }
  let slot=chains.length;
  if(slot===3){
   slot=chains.reduce((weak,c,i)=>c.best.value<chains[weak].best.value?i:weak,0);
   if(plan.value<=chains[slot].best.value)return;
  }
  chains[slot]={best:plan,sites:new Set(plan.ids),current:plan,bursts:0};
 }
 function* walk(){
  if(!chains.length)return;
  const chain=chains[turn++%chains.length],phase=chain.bursts++%12;
  if(!phase)chain.current=chain.best;
  const order=liveOrder(chain.current.ids);
  const pick=(list,width)=>list[Math.floor(random()*Math.min(width,list.length))];
  const scale=Math.max(.001,Math.abs(chain.best.value)/chain.best.ids.length);
  for(let i=0;i<18;i++){
   const current=chain.current,trial=current.ids.slice(),used=new Set(trial);
   const grow=trial.length<k&&random()<.55;
   const shrink=!grow&&trial.length>1&&random()<.08;
   if(!grow){
    let old=pick(order.drop,Math.max(4,Math.ceil(k/3)));
    if(!used.has(old)||random()<.24)old=pick(trial,trial.length);
    trial.splice(trial.indexOf(old),1);if(!trial.includes(old))used.delete(old);
   }
   if(!shrink){
    let target;
    for(let n=0;n<8;n++){
     target=pick(order.add,Math.max(8,Math.ceil(k*(i%5===0?2:.4))));
     if(target!==undefined&&!used.has(target))break;
    }
    if(target===undefined||used.has(target))continue;
    trial.push(target);
   }
   const measured=yield trial;if(!measured)continue;
   const delta=measured.value-current.value,temp=scale*.65*Math.exp(-3*(phase+i/18)/12);
   if(delta>=0||random()<Math.exp(delta/temp))chain.current=measured;
   if(measured.value>chain.best.value){chain.best=measured;chain.sites=new Set(measured.ids);}
  }
 }
 return {offer,walk};
}
// Repair nearby unit counts on the current terrain. Probes may temporarily
// exceed the requested count while trimming; only completed legal plans enter
// the incumbent comparison. Null yields let the worker service pause/resume.
function* repairCount(seed,k,r,liveOrder,evaluate,canAdd){
 let ids=seed.slice(),value=evaluate(ids);
 function* edit(plan,grow){
  const {add,drop,openings,interiors}=liveOrder(plan,!grow);
  const ranked=grow?add:drop,choices=new Set(ranked.slice(0,8)),apart=[];
  for(const id of ranked.slice(0,64)){
   if(apart.every(p=>Math.max(Math.abs((p&511)-(id&511)),Math.abs((p>>>9)-(id>>>9)))>=r)){
    apart.push(id);choices.add(id);if(apart.length===4)break;
   }
  }
  if(grow)for(const {id} of openings.slice(0,3))choices.add(id);
  else for(const id of interiors)choices.add(id);
  const eligible=grow?canAdd(plan):()=>true;
  let best=null,probes=0;
  // At the placement cap only an unused original unit may still fit.
  if(grow&&![...choices].some(eligible))for(const id of ranked)if(eligible(id)){choices.add(id);break;}
  for(const id of choices){
   if(!eligible(id))continue;
   const trial=plan.slice();
   if(grow)trial.push(id);else trial.splice(trial.indexOf(id),1);
   const score=evaluate(trial);
   if(!best||score>best.value+1e-9||Math.abs(score-best.value)<=1e-9&&id<best.edit)best={ids:trial,value:score,edit:id};
   if(++probes%4===0)yield null;
  }
  return best;
 }
 for(let step=1;ids.length!==k;step++){
  const next=yield* edit(ids,ids.length<k);if(!next)return;
  ids=next.ids;value=next.value;
  if(ids.length===k)yield ids;
  if(ids.length&&(step%8===0||ids.length===k)){
   const cut=yield* edit(ids,false),swap=cut&&(yield* edit(cut.ids,true));
   if(swap&&swap.value>value+1e-8){ids=swap.ids;value=swap.value;if(ids.length===k)yield ids;}
  }
 }
}

function* growByMarginal({seed,k,r,cells,evaluate,canAdd,cache,onCache}){
 let ids=seed.slice(),value=evaluate(ids);
 const used=new Set(ids),index=new Map(cells.map((id,i)=>[id,i]));
 const gains=cache?cache.gains.slice():new Float64Array(cells.length);
 let last=cache?.last,step=cache?.step||0;
 while(ids.length<k){
  const eligible=canAdd(ids);
  let candidates=cells;
  if(step%32!==0){
   const ranked=cells.filter(id=>!used.has(id)&&eligible(id)).sort((a,b)=>gains[index.get(b)]-gains[index.get(a)]||a-b);
   const shortlist=new Set(ranked.slice(0,16)),x=last&511,y=last>>>9;
   const near=(dx,dy)=>Math.max(dx,dy)<=2*r||Math.max(dx,dy)<=4*r&&Math.min(dx,dy)<r;
   if((8*r+1)**2<cells.length){
    for(let yy=Math.max(0,y-4*r);yy<=Math.min(SIDE-1,y+4*r);yy++)
     for(let xx=Math.max(0,x-4*r);xx<=Math.min(SIDE-1,x+4*r);xx++){
      const id=yy*SIDE+xx;if(near(Math.abs(xx-x),Math.abs(yy-y))&&index.has(id))shortlist.add(id);
     }
   }else for(const id of ranked)if(near(Math.abs((id&511)-x),Math.abs((id>>>9)-y)))shortlist.add(id);
   candidates=shortlist;
  }
  let best=-Infinity,winner=null,probes=0;
  for(const id of candidates){
   if(used.has(id)||!eligible(id))continue;
   const next=evaluate(ids.concat(id));gains[index.get(id)]=next-value;
   if(next>best+1e-8||Math.abs(next-best)<=1e-8&&id<winner){winner=id;best=next;}
   if(++probes%8===0)yield null;
  }
  if(winner===null)return;
  ids=ids.concat(winner);used.add(winner);value=best;last=winner;step++;
  // Keep a complete generation separate from the next partially probed scan.
  onCache({ids,last,step,gains:gains.slice()});
  yield ids;
 }
}

// Search complete starting layouts. The guard quota takes the first placement numbers.
function rallyOptimizer(input,scorer,random,warmStart){
 const {ordered,heat,mass,seedOrder,score}=scorer,k=input.limit,fixed=input.fixed||[],[guards,mobile]=input.rally.quotas;
 const mixed=guards>0&&mobile>0;
 const origins=Array.from(input.initial||[]);
 const originals=origins.length>k?byMerit(origins,scorer.merit).slice(0,k):origins,copies=countsOf(origins),legal=new Set(ordered);
 const pool=ordered.flatMap(id=>Array(Math.max(1,copies.get(id)||0)).fill(id));
 if(pool.length<k||guards+mobile!==k+fixed.length)throw Error('Invalid rally formation capacity');
 const localEdits=Math.ceil(originals.length/10);
 function repair(seed){
  const ids=[],used=new Map();
  for(const list of [seed,pool]){
   for(const id of list){
    if(ids.length===k)break;
    const count=used.get(id)||0;
    if(legal.has(id)&&count<(copies.get(id)||1)){ids.push(id);used.set(id,count+1);}
   }
  }
  return input.local?nearOriginal(ids,originals,localEdits,k):ids;
 }
 const reserve=input.rally.quotas[2];
 const fillsWindow=mixed&&scorer.fillsWindow(mobile,reserve);
 function assign(ids){return scorer.rankedRoles(ids,guards,reserve);}
 const exhaustive=count(pool.length,k)<=1500;
 let profile;
 const seed=()=>profile??=scorer.rallySeed();
 const history=input.history||[],cold=!exhaustive&&!originals.length&&!history.length&&k>0;
 const initial=warmStart?.ids||repair(originals.length?originals:history[0]?.ids||seedOrder);
 let tested=0;
 function measure(plan){
  tested++;
  plan.roles=plan.probe?Array(plan.ids.length+fixed.length).fill(0):assign(plan.ids);
  plan.value=score(plan.ids,plan.roles);
  return plan;
 }
 let best=measure({ids:initial});
 function better(a,b){
  if(Math.abs(a.value-b.value)>1e-10)return a.value>b.value;
  return input.rearrange&&retained(a.ids,copies)>retained(b.ids,copies);
 }
 function consider(plan){
  if(mixed&&!plan.probe){
   const bound=scorer.roleUpperBound(plan.ids,reserve);
   if(bound<(plan.walkFloor??Infinity)&&!better({ids:plan.ids,value:bound},best)){
    plan.value=-Infinity;tested++;return plan;
   }
   if(fillsWindow&&Number.isFinite(bound)){
    plan.value=bound;tested++;
    // A walk needs only the exact score. Materialize the deployment labels
    // when a layout is actually read or published as a solution.
    let roles;
    Object.defineProperty(plan,'roles',{enumerable:true,get:()=>roles??=assign(plan.ids)});
    if(better(plan,best))best=plan;
    return plan;
   }
  }
  measure(plan);if(!plan.probe&&better(plan,best))best=plan;
  return plan;
 }
 const saturated=!mobile&&scorer.reserveFillsWindow&&k>0;
 const largeRallyPool=mobile+reserve>=scorer.maxSlots;
 let frontierReady=cold&&mobile>0&&!largeRallyPool;
 // When only the deployed allowance shrinks, preserve the labelled garrison
 // as a candidate before trying independent arrangements of the same size.
 const starts=[];
 if(saturated&&input.initialGuards?.length&&origins.length>k)starts.push(input.initialGuards.concat(originals));
 if(!warmStart&&!exhaustive&&(cold||saturated)){
  const profile=seed();starts.push(profile.ids);if(saturated&&profile.edge)starts.push(profile.edge);
 }
 for(const start of starts){
  const ids=repair(start);
  if(ids.every((id,i)=>id===best.ids[i]))continue;
  consider({ids});
 }
 const rand=n=>Math.floor(random()*n);
 function* picks(n,k){
  if(!k){yield [];return;}
  const at=Array.from({length:k},(_,i)=>i);
  for(;;){yield at.slice();let i=k-1;while(i>=0&&at[i]===i+n-k)i--;if(i<0)return;at[i]++;for(let j=i+1;j<k;j++)at[j]=at[j-1]+1;}
 }
 function count(n,k){let v=1;for(let i=1;i<=Math.min(k,n-k);i++){v*= (n-i+1)/i;if(v>1500)break;}return v;}
 function* plans(){
  if(!k)return;
  if(exhaustive){
   for(const indices of picks(pool.length,k)){
    const ids=indices.map(i=>pool[i]);
    if(input.local){const remaining=countsOf(ids);let lost=0;for(const id of originals)if(remaining.has(id))bump(remaining,id,-1);else lost++;if(lost>localEdits)continue;}
    yield {ids};
   }
   return;
  }
  if(!warmStart)for(const old of history)yield {ids:repair(old.ids)};
  const bands=boundaryBandSeeds(ordered,legal,mass,k,input.radius);
  if(largeRallyPool&&mobile){
   const firstBand=bands.next();
   if(!firstBand.done)yield {ids:repair(firstBand.value)};
   frontierReady=true;
  }
  if(k){
   const profile=seed(),ids=repair(profile.ids);
   if(warmStart||!cold&&!saturated)yield {ids};
   if(warmStart&&saturated&&profile.edge)yield {ids:repair(profile.edge)};
  }
  const parking=ordered.slice().sort((a,b)=>mass[a]-mass[b]||heat[b]-heat[a]||a-b);
  if(k>=8&&guards>mobile+input.rally.quotas[2]&&ordered.length){
   // Hold around productive open crate sites and park the small mobile
   // contingent separately, leaving those sites open at spawn time.
   const held=Math.min(k,guards);
   const pockets=pocketSeeds(ordered,legal,mass,heat,held,input.radius);
   for(const core of pockets){
    const ids=repair(core.concat(parking));yield {ids};
   }
  }
  for(const order of [parking,ordered,seedOrder,ordered.filter((_,i)=>i%Math.max(1,Math.floor(ordered.length/Math.max(1,k)))===0)]){
   const ids=repair(order);yield {ids};
  }
  // With fewer movers than nearby slots, spread-out starts can outperform
  // dense bands. Score those starts before spending time on rim exchanges.
  frontierReady=true;
  for(const band of bands)yield {ids:repair(band)};
  if(k>1&&ordered.length)for(const order of ridgeSeeds(ordered,legal,mass,heat,k,input.radius)){const ids=repair(order);yield {ids};}
  let walker=best;
  for(let step=0;;step++){
   if(saturated&&!input.local&&step%64===0){
    // Rank donors by the exact effect of vacating one square. Spend the
    // exchange budget on the weakest posts before walking at random.
    const base=best,donors=[];
    for(let i=0;i<k;i++){
     const ids=base.ids.slice();ids.splice(i,1);
     const probe={ids,probe:true};yield probe;
     donors.push({id:base.ids[i],value:probe.value});
    }
    donors.sort((a,b)=>b.value-a.value||a.id-b.id);
    const profile=seed(),sites=[...new Set([...(profile.edge||[]).slice(0,k*2),...(profile.priority||profile.ids).slice(0,k*2),...ordered])];
    for(const {id} of donors.slice(0,Math.max(1,Math.ceil(Math.sqrt(k))))){
     const i=best.ids.indexOf(id);if(i<0)continue;
     const origin=best,used=new Set(origin.ids);
     const vacant=sites.filter(id=>!used.has(id));
     const trials=vacant.slice(0,16);
     for(let n=0;n<8&&vacant.length>16;n++)trials.push(vacant[16+(Math.floor(n*(vacant.length-16)/8)+step/64)%(vacant.length-16)]);
     for(const target of trials){
      const ids=origin.ids.slice();ids[i]=target;yield {ids};
      if(best!==origin)break;
     }
    }
   }
   if(step%32===0)walker=best;
   const nextIds=walker.ids.slice(),i=rand(k),id=nextIds[i];
   const near=cellAt((id&511)+rand(5)-2,(id>>>9)+rand(5)-2);
   nextIds[i]=step%2&&legal.has(near)?near:(step%5===0?parking:ordered)[rand(ordered.length)];
   const walkFloor=walker.value+meaningfulGain(best.value)*Math.log(random());
   const plan={ids:repair(nextIds),walkFloor};yield plan;
   if(Number.isFinite(plan.value)&&plan.value>=walkFloor)walker=plan;
  }
 }
 // A random step near an isolated vehicle cannot reach a distant formation.
 // Propose whole exchanges from weak posts to the CURRENT formation's rim.
 // Landing mass ranks proposals only; consider() replays roles and scores them.
 function* frontierExchanges(base){
  const used=new Set([...base.ids,...fixed]),rim=new Set(),touches=new Map();
  for(const id of used){
   const adjacent=cardinalNeighbours(id);
   touches.set(id,adjacent.filter(p=>used.has(p)).length);
   for(const p of adjacent)if(legal.has(p)&&!used.has(p))rim.add(p);
  }
  if(!rim.size)return;
  const landing=scorer.landingMass(base.ids);
  const targets=Array.from(rim,id=>{
   const linked=cardinalNeighbours(id).filter(p=>used.has(p));
   const line=linked.some(p=>used.has(cellAt(2*(p&511)-(id&511),2*(p>>>9)-(id>>>9))));
   return {id,line,side:linked.length>=2,weight:landing[id]};
  }).sort((a,b)=>b.weight-a.weight||heat[b.id]-heat[a.id]||a.id-b.id);
  const extensions=targets.filter(p=>p.line),infill=targets.filter(p=>p.side);
  const destinations=new Set();
  for(let i=0;i<8;i++)for(const list of [targets,extensions,infill])if(list[i])destinations.add(list[i].id);
  const donors=base.ids.map((id,index)=>({id,index})).sort((a,b)=>
   touches.get(a.id)-touches.get(b.id)||heat[a.id]-heat[b.id]||a.id-b.id);
  for(const [i,donor] of donors.slice(0,6).entries()){
   for(const to of destinations){
    const ids=base.ids.slice();ids[donor.index]=to;yield {ids};
    // Two weak posts can extend a row and fill the parallel row together,
    // even when neither of the single exchanges improves the score.
    if(i===0&&donors.length>1){
     const next=cardinalNeighbours(to).filter(p=>rim.has(p)).sort((a,b)=>landing[b]-landing[a]||a-b)[0];
     if(next!==undefined){const pair=ids.slice();pair[donors[1].index]=next;yield {ids:pair};}
    }
   }
  }
 }
 const iter=plans();
 let searchedBase,exchanges,turn=0;
 return {exhaustive,step(){
   if(frontierReady&&mobile&&k&&!input.local&&turn++%3!==2){
    if(searchedBase!==best){searchedBase=best;exchanges=frontierExchanges(best);}
    const trial=exchanges?.next();
    if(trial&&!trial.done){consider(trial.value);return false;}
    exchanges=null;
   }
   const p=iter.next();if(p.done)return true;consider(p.value);return false;
  },
  assessLocal(ids){return consider({ids});},
  result:()=>({...best,tested}),cache:()=>null};
}
function guardOptimizer(input,scorer,random,warmStart){
 const {score,ordered,seedOrder,denseSeedFirst,heat,merit,liveOrder,mass,baseFlags,statuses}=scorer;
 const copies=new Map();
 for(const id of input.initial||[])bump(copies,id,1);
 const slots=ordered.length+Array.from(copies.values()).reduce((n,count)=>n+count-1,0);
 const k=Math.min(input.limit,slots);
 // Start with the current layout. For an over-limit group, keep the sites
 // with the best neighbourhood estimates, then evaluate the trimmed group.
 const originals=countsOf(input.originalCells||[]),locations=new Set(ordered);
 let initial=Array.from(input.initial||[]);
 if(initial.length>k||input.local)initial=byMerit(initial,merit).slice(0,k);
 const edits=input.local?Math.max(1,Math.ceil(initial.length/10)):0;
 let ids=initial,value=score(initial),tested=initial.length||input.fixed?.length?1:0;
 const initialValue=value;
 if(warmStart){
  ids=warmStart.ids;value=score(ids);tested++;
 }else if((input.guardHome||input.rearrange)&&ids.length<k){
  ids=initial.slice();const used=countsOf(ids);
  for(const id of seedOrder){
   while(ids.length<k&&(used.get(id)||0)<(copies.get(id)||1)){ids.push(id);bump(used,id,1);}
   if(ids.length===k)break;
  }
  value=score(ids);tested++;
 }
 let primaryIds=ids,primaryValue=value,countTurn=false;
 let initialPending=!!tested,assessEmpty=initial.length>0;
 // Keep the best published group while exploring another neighbourhood. A run
 // of near-ties is a reason to try a different hotspot instead of revisiting
 // almost interchangeable squares around the same peak.
 let marginalCache=null;
 function evaluate(plan){
  const value=score(plan);tested++;
  if(!Number.isFinite(value))throw Error('Invalid formation score');
  return value;
 }
 function canAdd(plan){
  const capacity=input.capacity;
  if(capacity==null||plan.length<capacity)return ()=>true;
  const counts=countsOf(plan);let spent=plan.length;
  for(const [id,count] of counts)spent-=Math.min(count,originals.get(id)||0);
  return spent<capacity?()=>true:id=>(counts.get(id)||0)<(originals.get(id)||0);
 }
 function countRoutes(fallback){
  const cells=Array.from(input.candidates),cache=input.marginalCache;
  let smaller=null,larger=null,matchingCache=null;
  function consider(raw,fromCache=false){
   if(!raw?.length)return;
   const kept=repairedSeeds([raw],locations,copies,raw.length,[],merit,originals,input.capacity??Infinity).next().value;
   if(!kept?.length)return;
   if(fromCache&&kept.length===raw.length&&kept.length<k)matchingCache=cache;
   if(kept.length<k&&(!smaller||kept.length>smaller.length)){
    smaller=kept;
   }else if(kept.length>k&&(!larger||kept.length<larger.length))larger=kept;
  }
  consider(input.initial);
  for(const snapshot of input.history||[])consider(snapshot);
  if(cache?.gains?.length===cells.length&&cache.step>0&&cache.last===cache.ids?.at(-1))consider(cache.ids,true);
  const repair=[smaller,larger].filter(Boolean).sort((a,b)=>Math.abs(a.length-k)-Math.abs(b.length-k))
   .map(plan=>repairCount(plan,k,input.radius,liveOrder,evaluate,canAdd));
  if(!smaller&&k>32&&fallback.length===k){
   // On a cold, large search, a geometry seed already supplies almost all
   // units. Probe its weakest sites before growing the last few back.
   const cut=new Set(liveOrder(fallback,true).drop.slice(0,Math.min(4,Math.ceil(k/64))));
   smaller=fallback.filter(id=>!cut.has(id));
  }
  if(matchingCache&&matchingCache.ids.length<smaller.length)matchingCache=null;
  const grow=growByMarginal({seed:matchingCache?.ids||smaller||[],k,r:input.radius,cells,evaluate,canAdd,cache:matchingCache,onCache:c=>{marginalCache=c;}});
  return {repair,grow,broadScan:cells.length>Math.max(4096,16*k),cachedNeighbor:matchingCache&&k-matchingCache.ids.length<=4&&matchingCache.step%32!==0};
 }
 let anchor=null,exploreLeft=0,withoutGain=0,landmark=0;
 const exhaustive=smallSpace(slots,k);
 function* search(){
  if(input.local&&initial.length&&initial.length<k){
   const completion=repairedSeeds([initial],locations,copies,k,seedOrder,merit,originals,input.capacity??Infinity).next().value;
   if(completion&&completion.length>initial.length){
    yield completion;
    // Occupying every extra site can reduce crate access. Also score
    // intermediate sizes while keeping all original units in place.
    for(let extra=Math.floor((completion.length-initial.length)/2);extra>0;extra=Math.floor(extra/2))
     yield completion.slice(0,initial.length+extra);
   }
  }
  const warm=repairedSeeds(input.history||[],locations,copies,k,seedOrder,merit,originals,input.capacity??Infinity);
  // Test the closest historical layout before exploring new seeds. Interleave
  // its repaired variants with the geometry seeds so neither delays the other.
  const ridge=k>=5?ridgeSeeds(ordered,locations,mass,heat,k,input.radius):[].values();
  const corner=cornerSeeds(ordered,locations,mass,heat,k,input.radius);
  const bands=exhaustive?[].values():boundaryBandSeeds(ordered,locations,mass,k,input.radius);
  const previous=warm.next();if(!previous.done)yield previous.value;
  const plain=(denseSeedFirst?seedOrder:ordered).slice(0,k);
  const starters=[plain];let challenger=null;
  if(!exhaustive&&k>=8&&k<=512&&input.radius>=2&&input.radius<=8&&input.mode!=='difference'){
   starters.push(...bandSeeds(ordered,mass,heat,k,input.radius),
    ...pocketSeeds(ordered,locations,mass,heat,k,input.radius),
    ...cornerCourts(ordered,locations,heat,k,input.radius,mass));
   const estimates=starters.map(plan=>({plan,value:estimateSeed(plan,mass,heat,input.blocks,baseFlags,statuses,input.radius,input.fixed)}));
   estimates.sort((a,b)=>b.value-a.value);
   for(const s of estimates){
    const measured=yield s.plan;
    if(initial.length&&measured&&(!challenger||measured.value>challenger.value))challenger=measured;
   }
  }else if(k)yield plain;
  for(const source of [bands,ridge,corner,ridge]){
   const next=source.next();if(!next.done)yield next.value;
  }
  if(edits&&initial.length){
   // Try the least promising retained sites first. Stepping into an empty
   // neighbour often opens a landing site without breaking the surrounding row.
   const occupied=new Set(initial),weak=initial.slice(-4).reverse();
   for(const old of weak){
    const base=initial.slice();base.splice(base.lastIndexOf(old),1);
    yield base;
    const alternatives=[];
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
     const id=cellAt((old&511)+dx,(old>>>9)+dy);
     if(locations.has(id)&&!occupied.has(id))alternatives.push(id);
    }
    alternatives.sort((a,b)=>heat[b]-heat[a]||a-b);
    for(const id of alternatives.slice(0,3))yield base.concat(id);
   }
  }
  yield* warm;yield* corner;yield* ridge;yield* bands;
  const other=proposals(ordered,seedOrder,denseSeedFirst,k,()=>exploreLeft?(anchor?.ids||(edits?initial:[])):primaryIds,random,merit,input.radius,exhaustive,copies);
  if(exhaustive||k<8||k>512||input.radius>8||input.mode==='difference'){yield* other;return;}
  for(let round=0;;round++){
   // A high-quality imported layout can already be a local optimum. Give
   // the best independent start time to improve before comparing it again.
   if(challenger&&challenger.value<primaryValue-1e-10&&round%3===1){
    const moves=guidedMoves(challenger.ids,liveOrder,k,random,round%2===1);
    let measured=null,step;
    while(!(step=moves.next(measured)).done){
     measured=yield step.value;
     if(measured&&measured.value>challenger.value)challenger=measured;
    }
   }else yield* guidedMoves(primaryIds,liveOrder,k,random,round%3===2);
   for(let i=0;i<24;i++)yield other.next().value;
  }
 }
 function* interleaved(){
  const base=search();
  if(exhaustive){yield* base;return;}
  // Independent random draws keep exploration from perturbing the primary
  // hill climber when the walkers change their scheduling frequency.
  let seed=(Math.imul(ordered[0]||0,2654435761)^ordered.length^Math.imul(k,1597334677))>>>0;
  const nextRandom=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  const ensemble=annealingPool(k,liveOrder,nextRandom);
  ensemble.offer({ids:initial,value:initialValue});
  let result=null,routes=null,countBest=null;
  let countSeed=seed^0x51633e2d;
  const countRandom=()=>{countSeed=(Math.imul(countSeed,1664525)+1013904223)>>>0;return countSeed/4294967296;};
  const repaired=annealingPool(k,liveOrder,countRandom);
  function offerCount(plan){
   if(!plan)return;
   repaired.offer(plan);
   if(!countBest||plan.value>countBest.value)countBest=plan;
  }
  function* advance(iterator,ticks){
   for(let i=0;i<ticks;i++){
    const proposal=iterator.next();if(proposal.done)return true;
    const plan=yield proposal.value;
    offerCount(plan);
   }
   return false;
  }
  for(let step=0;;step++){
   const next=base.next(result);if(next.done)return;
   result=yield next.value;
   if(result&&(step<40||result.ids===primaryIds||step%48===0))ensemble.offer(result);
   // Advance count-changing trajectories in batches so a slow scan never
   // holds up the initial plan, pause requests, or the other search methods.
   countTurn=true;
   if(step===(input.history?.length||input.initial?.length||input.marginalCache?0:40))routes=countRoutes(ids);
   if(routes&&step%64===0&&routes.repair.length){
    const active=[];
    for(const route of routes.repair)if(!(yield* advance(route,step===0?8:12)))active.push(route);
    routes.repair=active;
   }
   if(routes?.grow){
    // A wide first sweep can span thousands of sites before producing a
    // single candidate. Run shorter slices until the first cache is usable.
    const warming=routes.broadScan&&!routes.cachedNeighbor&&!marginalCache;
    if(step%(warming?192:96)===0&&(yield* advance(routes.grow,step===0&&routes.cachedNeighbor?32:warming?2:6)))routes.grow=null;
   }
   if(step%384===191&&countBest&&countBest.value>=primaryValue-meaningfulGain(primaryValue)*8){
    const walker=repaired.walk();let measured=null,tick;
    while(!(tick=walker.next(measured)).done){measured=yield tick.value;offerCount(measured);}
   }
   countTurn=false;
   // Spend the early budget primarily improving the best known plan.
   const interval=step<800?192:96;
   if(step%interval===95)yield* ensemble.walk();
  }
 }
 const iterator=interleaved(),primaryRecent=new Map(),countRecent=new Map();let feedback=null;
 globalThis.CrateCacheDebug?.track('formation.recent',countRecent,512);
 globalThis.CrateCacheDebug?.track('formation.recent',primaryRecent,512);
 let quick=!exhaustive&&k>0&&!initial.length&&!input.history?.length;
 function preferred(next,trial,old,previous){
  if(Math.abs(next-old)>1e-10)return next>old;
  if(input.rearrange&&trial.length===previous.length)return retained(trial,copies)>retained(previous,copies);
  return trial.length<previous.length;
 }
 return {exhaustive,assessLocal(plan){
  const next=evaluate(plan);
  if(preferred(next,plan,value,ids)){value=next;ids=plan;}
  if(preferred(next,plan,primaryValue,primaryIds)){primaryValue=next;primaryIds=plan;}
  return {ids:plan,value:next};
 },step(){
  if(initialPending){initialPending=false;return false;}
  if(quick){
   quick=false;
   const plan=(denseSeedFirst?seedOrder:ordered).slice(0,Math.min(k,input.capacity??k));
   const candidate=evaluate(plan);
   if(candidate>value+1e-10){value=candidate;ids=plan;}
   return false;
  }
  const task=assessEmpty?{value:[]}:iterator.next(feedback);feedback=null;assessEmpty=false;if(task.done)return true;
  if(task.value==null)return false;
  const trial=edits?nearOriginal(task.value,initial,edits,k):task.value,key=trial.slice().sort((a,b)=>a-b).join(',');
  const recent=countTurn?countRecent:primaryRecent;
  if(recent.has(key)){feedback={ids:trial,value:recent.get(key)};return false;}
  if(input.capacity!=null&&trial.length>input.capacity){
   let needed=trial.length;
   for(const [id,count] of countsOf(trial))needed-=Math.min(count,originals.get(id)||0);
   if(needed>input.capacity)return false;
  }
  if(recent.size>=512){globalThis.CrateCacheDebug?.evict('formation.recent');recent.delete(recent.keys().next().value);}
  const next=evaluate(trial);
  recent.set(key,next);feedback={ids:trial,value:next};
  if((!input.guardHome||trial.length===k)&&preferred(next,trial,value,ids)){value=next;ids=trial;}
  if(countTurn)return false;
  if((!input.guardHome||trial.length===k)&&preferred(next,trial,primaryValue,primaryIds)){primaryValue=next;primaryIds=trial;}
  if(!exhaustive){
   if(primaryValue-landmark>=meaningfulGain(landmark)){
    landmark=primaryValue;withoutGain=0;exploreLeft=0;anchor=null;
   }else if(exploreLeft){
    if(!anchor||next>anchor.value)anchor={ids:trial,value:next};
    if(--exploreLeft===0)anchor=null;
   }else if(++withoutGain>=32){
    withoutGain=0;exploreLeft=20;
   }
  }
  return false;
 },result:()=>({ids,value,tested}),departureCosts:()=>scorer.standingCosts(ids),cache:()=>marginalCache};
}
function retained(ids,originalCounts){
 const used=new Map();let kept=0;
 for(const id of ids){const n=used.get(id)||0;if(n<(originalCounts.get(id)||0)){used.set(id,n+1);kept++;}}
 return kept;
}
// The local and unrestricted lanes use a single incremental scorer and incumbent.
// Initial units beyond the requested count are trimmed before measuring edits.
// Keep the non-dominated allocations. A later increase in the peak (or a
// change in tolerance) can make an intermediate allocation the new winner.
function allocationSearch(input,random){
 const fixed=input.fixed||[],original=input.initial||[],requested=input.rally.quotas;
 const total=requested.reduce((n,v)=>n+v,0),copies=countsOf(original),legal=new Set(input.candidates);
 let places=legal.size;for(const [id,n] of copies)if(legal.has(id))places+=n-1;
 const locks=input.quotaLocks||0,lockedGuards=!!(locks&1),lockedMobile=!!(locks&2),lockedReserve=!!(locks&4);
 const exactPosts=lockedReserve?total-requested[2]:lockedGuards&&lockedMobile?requested[0]+requested[1]:null;
 const minPosts=Math.max(0,(exactPosts??((lockedGuards?requested[0]:0)+(lockedMobile?requested[1]:0)))-fixed.length);
 const cap=Math.min((exactPosts??total)-fixed.length,input.limit,places);
 if(cap<minPosts)throw Error('区域内可布阵的格子不足以满足锁定数量。');
 function guardCount(n,preferred){return lockedGuards?requested[0]:lockedMobile?n-requested[1]:Math.min(n,Math.max(0,preferred));}
 const deployed=fixed.length+Math.max(minPosts,Math.min(cap,total-requested[2]-fixed.length));
 const guards=guardCount(deployed,requested[0]),quotas=[guards,deployed-guards,total-deployed];
 const setup={...input,limit:deployed-fixed.length,rally:{...input.rally,quotas}};
 const scorer=createScorer(setup);
 if(!lockedGuards&&!lockedMobile&&quotas[2]>=scorer.maxSlots){quotas[0]=deployed;quotas[1]=0;}
 const warm=warmLayouts(input,scorer),first=warm.starts.next().value;
 let baseline;
 const {ordered}=scorer;
 let frontier=[],peak,best,tested=0,tolerance=input.tolerance,baseDone=false,prior,turn=0;
 // Fewer deployed vehicles ranks first, then fewer mobile vehicles. At the
 // same allocation, maximise score before considering the old positions.
 const take=(order,n)=>{
  const result=[],used=new Map();
  for(const id of order){
   if(result.length>=n)break;
   if(!legal.has(id)||(used.get(id)||0)>=(copies.get(id)||1))continue;
   result.push(id);used.set(id,(used.get(id)||0)+1);
  }
  return result;
 };
 const pool=ordered.flatMap(id=>Array(copies.get(id)||1).fill(id));
 const priority=(a,b)=>a.ids.length-b.ids.length||a.moving-b.moving;
 function choose(){
  const floor=peak.value*(1-tolerance/100);
  best=frontier.find(plan=>plan.value+1e-10>=floor);
 }
 function dominates(a,b){
  const order=priority(a,b);
  if(order>0)return false;
  return order<0?a.value>=b.value:a.value>=b.value-1e-10;
 }
 function offer(ids,roles,value){
  const moving=roles.reduce((a,b)=>a+b,0),n=ids.length+fixed.length;
  const plan={ids,roles,value,moving,quotas:[n-moving,moving,total-n]};
  if(!peak||value>peak.value)peak=plan;
  if(frontier.some(old=>dominates(old,plan)))return;
  frontier=frontier.filter(old=>!dominates(plan,old));
  frontier.push(plan);frontier.sort(priority);choose();
 }
 function evaluate(ids,guards,repair=false){
  if(ids.length<minPosts||ids.length>cap){
   if(!repair)return;
   ids=ids.length>cap?ids.slice(0,cap):take([...ids,...original,...scorer.seedOrder,...pool],minPosts);
  }
  tested++;
  const n=ids.length+fixed.length,reserve=total-n;
  guards=guardCount(n,guards);
  // Reserves alone cover all free spaces. Holding every deployed post can
  // also preserve extra recipients on shared or otherwise stranded posts.
  if(!lockedGuards&&!lockedMobile&&reserve>=scorer.maxSlots)guards=n;
  let moving=n-guards;
  if(moving){
   const needed=Math.max(0,scorer.maxSlots-reserve);
   if(moving>=needed&&scorer.fillsWindow(needed,reserve)){
    const bound=scorer.roleUpperBound(ids,reserve);
    if(Number.isFinite(bound)){
     // Unique reachable posts: this many movers attain the same upper
     // bound at every drop. Prefer the equivalent plan with more guards.
     if(!lockedGuards&&!lockedMobile){moving=needed;guards=n-moving;}
     if(!frontier.some(old=>dominates(old,{ids,moving,value:bound})))
      offer(ids,scorer.rankedRoles(ids,guards,reserve),bound);
     return;
    }
   }else if(guards){
    const bound=scorer.roleUpperBound(ids,reserve);
    if(frontier.some(old=>dominates(old,{ids,moving,value:bound})))return;
   }
  }
  const roles=scorer.rankedRoles(ids,guards,reserve);
  offer(ids,roles,scorer.score(ids,roles,reserve));
 }
 function baselineBest(){
  const p=baseline.result();if(prior?.ids===p.ids&&prior?.roles===p.roles)return;
  prior=p;
  const n=p.ids.length+fixed.length,mobile=p.roles.reduce((a,b)=>a+b,0);
  const reserve=total-n,needed=Math.max(0,scorer.maxSlots-reserve);
  if(mobile>needed&&scorer.fillsWindow(needed,reserve))evaluate(p.ids,n-mobile);
  else offer(p.ids,p.roles,p.value);
 }
 function startBaseline(){
  if(!baseline){baseline=rallyOptimizer(setup,scorer,random);baselineBest();}
 }
 if(first)evaluate(first.ids,first.guards,true);
 else{startBaseline();evaluate([],fixed.length,true);}
 const rand=n=>Math.floor(random()*n);
 function* examine(ids){
  const count=ids.length+fixed.length;
  yield [ids,count];
  if(count&&total-count<scorer.maxSlots)yield [ids,0];
 }
 // Enumerate tiny regions, including pinned posts and originally stacked units.
 const exact=cap===0||Math.pow(2,pool.length)*(cap+fixed.length+1)<=1500;
 function* enumerate(ids,i){
  if(i===pool.length||ids.length===cap){
   for(let guards=ids.length+fixed.length;guards>=0;guards--)yield [ids,guards];
   return;
  }
  yield* enumerate(ids,i+1);yield* enumerate(ids.concat(pool[i]),i+1);
 }
 // Find a short qualifying prefix along each saturated boundary layout. The
 // score along a boundary need not be monotone: bisection only proposes extra
 // headcounts, and the unrestricted search still runs between these trials.
 let boundaryOrders=[],boundaryPass=null,boundaryFloor=0,boundaryTurn=0;
 function* refineBoundaries(floor){
  const ranges=boundaryOrders.map(lane=>({lane,low:0,high:lane.cap,first:true}));
  while(ranges.some(r=>r.first||r.high-r.low>1)){
   for(const r of ranges){
    if(!r.first&&r.high-r.low<=1)continue;
    const n=r.first?r.high:Math.floor((r.low+r.high)/2);
    let value=r.lane.scores.get(n);
    if(value===undefined){
     const ids=r.lane.order.slice(0,n),held=n+fixed.length,roles=Array(held).fill(0);
     value=scorer.score(ids,roles,total-held);
     r.lane.scores.set(n,value);tested++;offer(ids,roles,value);
     yield;
    }
    if(value+1e-10>=floor)r.high=n;
    else r.low=n;
    r.first=false;
   }
  }
 }
 function* proposals(){
  if(first)yield [[],fixed.length];
  if(exact){yield* enumerate([],0);return;}
  if(first)yield* examine(first.ids);
  const rimCount=Math.min(cap,Math.max(0,total-scorer.maxSlots-fixed.length));
  const rim=rimCount?scorer.rallySeed([rimCount+fixed.length,0,total-rimCount-fixed.length]):null;
  const order=rim?.edge||rim?.priority||scorer.seedOrder;
  // Compare a reserve-only plan, partial deployment and the saturated rim.
  for(const n of new Set([rimCount,cap,Math.ceil(cap/2),Math.ceil(cap/4)]))if(n){
   yield* examine(take(order,n));if(rim?.priority)yield* examine(take(rim.priority,n));
  }
  if(!locks&&rimCount>=32){
   boundaryOrders=[...new Set([order,rim?.priority].filter(Boolean))].map(path=>{
    const ids=take(path,rimCount);return {order:ids,cap:ids.length,scores:new Map()};
   }).filter(lane=>lane.cap);
  }
  for(let round=0;;round++){
   const anchor=round%3===0?peak:best,{ids,roles}=anchor,n=ids.length;
   const held=roles.length-anchor.moving;
   for(const keep of new Set([held,0,Math.floor(roles.length/2),roles.length,held+1,held-1])){
    if(keep>=0&&keep<=roles.length)yield [ids,keep];
   }
   const occupied=new Set(ids),vacancies=order.filter(id=>!occupied.has(id));
   const donor=ids.map((_,i)=>i).sort((a,b)=>roles[b]-roles[a]||b-a);
   const drop=indices=>{
    const skip=new Set(indices);return [ids.filter((_,i)=>!skip.has(i)),roles.filter((v,i)=>!v&&!skip.has(i)).length];
   };
   // Try individual withdrawals at every post, and groups along the same
   // strip. Rescore the new landing distribution and the remaining parking slots.
   const offset=round*8;
   for(let i=0;i<Math.min(8,n);i++)yield drop([donor[(offset+i)%n]]);
   if(n>1){
    yield drop(donor.slice(0,Math.ceil(n/4)));
    const size=1+rand(Math.ceil(n/2)),from=rand(n-size+1);
    yield drop(Array.from({length:size},(_,i)=>from+i));
   }
   if(vacancies.length&&cap){
    for(let i=0;i<6;i++){
     const target=vacancies[i%2?rand(vacancies.length):(offset+i)%vacancies.length];
     if(n<cap){const next=ids.concat(target);yield [next,held+Number(i%2===0)];}
     if(n){const next=ids.slice();next[donor[rand(n)]]=target;yield [next,held];}
    }
   }
   // A poor local arrangement may require changing several positions together.
   const size=minPosts+rand(cap-minPosts+1),start=rand(Math.max(1,ordered.length));
   const trial=take(ordered.slice(start).concat(ordered.slice(0,start)),size);
   yield* examine(trial);
  }
 }
 const generator=proposals();
 let warmTurn=0,warming=!!first;
 return {cache:()=>null,
  result:()=>({...best,tolerance,peakValue:peak.value,peakPlan:best===peak?null:{ids:peak.ids,roles:peak.roles},tested:tested+(baseline?.result().tested||0)}),
  checkLayout(plan){for(const p of warm.edits(plan,peak))evaluate(p.ids,p.guards,true);},
  setTolerance(percent){tolerance=percent;choose();boundaryFloor=-1;},
  step(){
   if(warming&&(warmTurn++<3||warmTurn%4===0)){
    const next=warm.starts.next();
    if(!next.done){evaluate(next.value.ids,next.value.guards,true);return false;}
    warming=false;
   }
   if(boundaryOrders.length){
    const floor=peak.value*(1-tolerance/100);
    if(boundaryFloor<0||floor>boundaryFloor*1.01){
     boundaryFloor=floor;boundaryPass=refineBoundaries(floor);
    }
    if(boundaryPass&&boundaryTurn++%2===0){
     if(!boundaryPass.next().done)return false;
     boundaryPass=null;
    }
   }
   if(!exact&&!baseDone&&turn++%4===3){startBaseline();baseDone=baseline.step();baselineBest();return false;}
   const next=generator.next();if(next.done)return true;
   evaluate(...next.value);return false;
  }};
}

function optimizer(input,random=Math.random){
 if(input.autoAllocate)return allocationSearch(input,random);
 const scorer=createScorer(input),warm=!input.local&&(input.rally||input.guardHome)?warmLayouts(input,scorer):null;
 const first=warm?.starts.next().value;
 const broad=input.rally?rallyOptimizer(input,scorer,random,first):guardOptimizer(input,scorer,random,first);
 const search=rearrangement(input,scorer,random,broad);
 if(!warm)return search;
 let turn=0,warming=!!first;
 return {...search,checkLayout(plan){for(const p of warm.edits(plan,broad.result()))broad.assessLocal(p.ids);},step(){
  if(warming&&(turn++<3||turn%4===0)){
   const next=warm.starts.next();
   if(!next.done){broad.assessLocal(next.value.ids);return false;}
   warming=false;
  }
  return search.step();
 }};
}
function rearrangement(input,scorer,random,broad){
 if(!input.rearrange||!input.initial?.length||!input.limit||broad.exhaustive)return broad;
 const k=input.limit,originalCounts=countsOf(input.initial),start=broad.result();
 const anchor=input.initial.length>k?byMerit(input.initial,scorer.merit).slice(0,k):input.initial;
 const edits=Math.max(1,Math.ceil(anchor.length/10)),legal=new Set(scorer.ordered);
 let local=start,turn=0,localTurns=4,localGain=0,broadGain=0;
 function candidate(){
  const projected=turn%4===0?broad.result().ids:local.ids;
  const plan=nearOriginal(projected,anchor,edits,k),occupied=new Set(plan);
  const donor=Math.floor(random()*plan.length),id=plan[donor],range=Math.min(511,Math.max(1,input.radius));
  const near=cellAt((id&511)+Math.floor(random()*(range*2+1))-range,(id>>>9)+Math.floor(random()*(range*2+1))-range);
  const hot=scorer.seedOrder[Math.floor(random()*Math.min(scorer.seedOrder.length,Math.max(k*2,16)))];
  if(turn%4!==0||projected===local.ids){
   const site=legal.has(near)&&!occupied.has(near)?near:hot;
   if(site!==undefined&&!occupied.has(site))plan[donor]=site;
  }
  // Projection restores protected units before trimming additions. The quota
  // therefore applies only to replacements; a 50-to-100 request still adds 50.
  const trial=nearOriginal(plan,anchor,edits,k);
  return trial.length===k?trial:local.ids;
 }
 return {result:broad.result,cache:broad.cache,step(){
  if(turn&&turn%8===0){localTurns=localGain>broadGain+1e-10?6:broadGain>localGain+1e-10?2:4;localGain=broadGain=0;}
  const was=broad.result().value,slot=turn++%8;
  if(slot<localTurns){
   const measured=broad.assessLocal(candidate());
   if(measured.value>local.value+1e-10||Math.abs(measured.value-local.value)<=1e-10&&retained(measured.ids,originalCounts)>retained(local.ids,originalCounts))local=measured;
   localGain+=Math.max(0,broad.result().value-was);return false;
  }
  const done=broad.step();broadGain+=Math.max(0,broad.result().value-was);return done;
 }};
}
if(typeof module!=='undefined')module.exports={createScorer,optimizer,warmLayouts,ridgeSeeds,boundaryBandSeeds,cornerSeeds,cornerCourts,annealingPool,repairedSeeds,nearOriginal,repairCount,growByMarginal};
else{
 let engine,timer,paused=false,sent=null,sentCache=null,last=0,started=0,nextApply=0,shared=false,deadline=Infinity,idlePause=null,pendingLayout=null;
 function publish(done=false,force=false,checkpoint=false,expired=false){
  const current=engine.result(),improved=!sent||current.ids!==sent.ids||current.roles!==sent.roles||current.peakValue!==sent.peakValue;
  const update=force||improved||done;
  const cache=engine.cache();
  postMessage({tested:current.tested,done,paused,checkpoint,expired,tolerance:current.tolerance,...(cache&&cache!==sentCache?{marginalCache:cache}:{}),...(update?{ids:current.ids,value:current.value,roles:current.roles,allocation:current.quotas,peakValue:current.peakValue,peakPlan:current.peakPlan}:{})});
  sentCache=cache;
  if(update)sent=current;last=performance.now();
 }
 function run(charged=0){
  try{
   const from=performance.now(),until=from+(shared?6:25);
   if(pendingLayout){
    const {plan,ticket}=pendingLayout;pendingLayout=null;
    engine.checkLayout(plan);publish();postMessage({checkedLayout:ticket});
   }
   if(from>=deadline){publish(false,true,false,true);return;}
   do{if(engine.step()){publish(true);return;}}while(performance.now()<until);
   const now=performance.now();
   const earlyGain=sent&&now-started<3000&&now-last>=150&&engine.result().value-sent.value>=meaningfulGain(sent.value);
   const checkpoint=now>=nextApply;
   if(checkpoint)nextApply=now+2000;
   if(!sent||earlyGain||checkpoint)publish(false,false,checkpoint);
   // Foreground uses ~25 ms of each 30 ms. ~9% background duty gives
   // roughly a 90:10 share. Charge long individual steps and setup as well.
   timer=setTimeout(run,Math.min(Math.max(0,deadline-now),shared?10*(charged+performance.now()-from):5));
  }catch(e){postMessage({error:e.message});}
 }
 self.onmessage=({data})=>{
  try{
   if(data.action==='scoreBoard')postMessage({value:scoreBoard(data)});
   else if(data.action==='rankPlacement')postMessage({order:createScorer(data.input).placementOrder(prefix=>postMessage({prefix}))});
   else if(data.action==='start'){
    started=performance.now();shared=!!data.shared;deadline=data.finiteMs?started+data.finiteMs:Infinity;
    if(data.checkOnly){
     engine=optimizer(data.input);engine.checkLayout(data.checkOnly);publish(false,true,false,true);return;
    }
    engine=optimizer(data.input);nextApply=started+2000;if(engine.result().tested)publish(false,true);run(performance.now()-started);
   }
   else if(data.action==='checkLayout')pendingLayout=data;
   else if(data.action==='share'){shared=!!data.shared;}
   else if(data.action==='idle'){
    const now=performance.now();
    if(data.blocked&&idlePause===null){idlePause=now;clearTimeout(timer);}
    if(!data.blocked&&idlePause!==null){deadline+=now-idlePause;idlePause=null;run();}
   }
   else if(data.action==='duration'){deadline=data.finiteMs?(idlePause??performance.now())+data.finiteMs:Infinity;}
   else if(data.action==='tolerance'){engine.setTolerance(data.value);publish(false,true,true);}
   else if(data.action==='pause'){paused=true;clearTimeout(timer);publish(false,true);}
   else if(data.action==='resume'&&paused){paused=false;nextApply=performance.now()+2000;run();}
  }catch(e){postMessage({error:e.message});}
 };
}
