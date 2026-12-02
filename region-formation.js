/* Region-editor controls and the lifetime of one read-only background search. */
(function(root){
 'use strict';
 const historyKey='crate-atlas.formation-history.v1';
 const workerUrl='region-formation-worker.js?v=36';
 function onWorkerFailure(worker,report){
  worker.onerror=report;
  worker.addEventListener('messageerror',()=>report(new DOMException('The worker response could not be read','DataCloneError')));
 }

 const roleRule='placement-order-v1';
 function currentRoleRule(row){
  return row.multiplierBasis==='absolute'&&row.excludesCrateCell===true&&(row.roleRule===roleRule||row.peakValue==null&&!(row.quotas?.[0]&&row.quotas?.[1]));
 }
 const orderScheme='shared-reserve-placement-v5';
 // The sign stores the role once ranked. Pending guards use 0, pending
 // mobile units use null so they keep their speed icon and mobility.
 const isGuardRank=rank=>rank!=null&&rank<=0;
 const pendingRank=rank=>isGuardRank(rank)?0:null;
 function addParkingSurfaces(model,type,state,c,id,surfaces,deckCells,transitOnly){
  const deck=c.bridge?.kind==='high';
  if(deck)deckCells.push(id);
  function add(belowBridge){
   const at=model.placement(type,c.x,c.y,{state,belowBridge});
   if(deck&&!belowBridge&&!at.onBridge)return;
   const key=id+(at.onBridge?262144:0);
   if(!at.allowed){
    if(!state.occupants.get(c.x+','+c.y)?.length||!model.placement(type,c.x,c.y,{state,belowBridge,ignoreMobileUnits:true}).allowed)return;
    transitOnly.push(key);
   }
   surfaces.push(key,at.onBridge?c.bridge.deckLevel:c.level,at.onBridge?0:c.slope);
  }
  add(false);if(deck)add(true);
 }
 function vacantGridFlags(c,rest,model,theater){
  let flags=(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);
  if(!rest||!c.usable||c.wall||c.terrainError)return flags;
  const deck=c.bridge?.kind==='high';
  const occupied=rest.some(o=>{
   if(o.missingUnit)return false;
   if(o.category==='TERRAIN'){
    const cfg=model.source.rules[o.type]||{},bits=cfg[theater==='SNOW'?'SNOWOCCUPATIONBITS':'TEMPERATEOCCUPATIONBITS']??7;
    return !deck&&!!(Number(bits)&7);
   }
   return !deck||!!o.onBridge;
  });
  if(!occupied)flags|=+c.track|(+c.float<<1);
  return flags;
 }
 const mixSignature=(hash,n)=>Math.imul(hash^n,16777619)>>>0;
 const mixDropTerrain=(hash,terrain)=>terrain==='land'?mixSignature(hash,1):terrain==='water'?mixSignature(hash,2):hash;
 function mixGroup(hash,items){
  hash=mixSignature(hash,items.length);for(const n of items)hash=mixSignature(hash,n);return hash;
 }
 function cellSignature(id,grid,status,blocks,allowed){return id*256+grid*16+status*4+blocks*2+Number(allowed);}
 const memories=new Map(),unsaved=new Set();
 globalThis.CrateCacheDebug?.watch('formation.history',memories,()=>({entries:[...memories.values()].reduce((n,rows)=>n+rows.length,0)}));
 function historyRecords(key){
  if(unsaved.has(key))return memories.get(key);
  try{
   const rows=JSON.parse(root.localStorage.getItem(key)||'[]');
   if(Array.isArray(rows))return rows.filter(r=>r&&Array.isArray(r.ids)&&Number.isFinite(r.value));
  }catch{}
  return memories.get(key)||[];
 }
 // Two searches can have different seeds and fixed positions on the same board.
 // Remove only participating objects; all other map edits form the comparison key.
 async function comparisonBoard(report,model,region,units,type){
  const plan=model.plan,omitted=new Set(units.map(o=>o.id));
  const objects=Object.keys(plan.objects).sort().map(id=>{
   const e=plan.objects[id];
   return typeof e==='string'?[id,e]:[id,e.x,e.y,!!e.onBridge,e.subcell??null,e.effect??null,!!e.ignoreObstacles];
  });
  const overlays=Object.keys(plan.overlays).sort().map(k=>[k,plan.overlays[k]]);
  const others=plan.placements.filter(o=>!omitted.has(o.id)).map(o=>JSON.stringify([
   o.type,o.category,o.x,o.y,o.subcell??0,!!o.onBridge,o.facing,!!o.ignoreObstacles])).sort();
  const m=report.metadata;
  const fields=[m.version,m.resourceFingerprint,m.rulesSha256,m.theaterSha256,m.mineralsEnabled!==false,
   m.treesEnabled!==false,report.probability.attemptLimit,[...region.cells].sort((a,b)=>a-b),objects,overlays,others];
  // Occupied exceptions belong to this board: retaining a stack, a forced
  // position or a different bridge level is possible only while it exists.
  if(units.length){
   const vacant=model.formationLayout(units),occupied=new Set(),exceptions=[];
   for(const o of units){
    const id=o.y*512+o.x,place=model.placement(type,o.x,o.y,{state:vacant});
    if(occupied.has(id)||!place.allowed||!!place.onBridge!==!!o.onBridge)exceptions.push(id+(o.onBridge?262144:0));
    occupied.add(id);
   }
   if(exceptions.length)fields.push(['retained-posts',exceptions.sort((a,b)=>a-b)]);
  }
  // Old scores could come from relocating a native vehicle even with no edit
  // in plan.objects. Keep old scores only where the eligible pool is identical.
  if(model.current().objects.some(o=>o.category==='UNITS'&&!root.CrateSimulationModel.isFormationUnit(o,type)&&
     region.cells.has(root.CrateRegionStatistics.key(o))&&model.sameFormationMobility(o.type,type)))fields.push('simulated-units-only');
  const key=JSON.stringify(fields);
  if(!root.crypto?.subtle)return key;
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
 }
 function writeHistory(key,rows,evicted=0){
  globalThis.CrateCacheDebug?.evict('formation.history',null,evicted);
  memories.set(key,rows);
  try{root.localStorage.setItem(key,JSON.stringify(rows));unsaved.delete(key);globalThis.CrateCacheDebug?.evict('storage.history',null,evicted);}catch{unsaved.add(key);}
 }
 const maximumStore=historyKey+'.maximum';
 const sum=values=>values.reduce((a,b)=>a+b,0);
 const equalQuotas=(a,b)=>a.length===b.length&&a.every((n,i)=>n===b[i]);
 // A search fixes the total for that run. Two locked roles determine the third.
 function variableSplit(mask){return mask===0||mask===1||mask===2||mask===4;}
 function panelSum(values){
  const n=sum(values);return Number.isSafeInteger(n)?n:values.reduce((a,b)=>a+BigInt(b),0n);
 }
 function matchesSplit(a,b,mask){return a.every((n,i)=>!(mask&(1<<i))||n===b[i]);}
 function layoutQuotas(plan,total){
  const deployed=plan.ids.length,mobile=plan.roles?.filter(Boolean).length||0;
  return [deployed-mobile,mobile,total-deployed];
 }
 function sameTarget(a,auto,quotas,locks=0){
  return a.auto===auto&&sum(a.quotas)===sum(quotas)&&(auto?(a.locks||0)===locks&&matchesSplit(a.quotas,quotas,locks):equalQuotas(a.quotas,quotas));
 }
 function searchTarget(auto,quotas,locks=0){
  const rally=auto||quotas[1]>0||quotas[2]>0;
  return {auto,quotas,locks:auto?locks:7,rally,limit:auto?sum(quotas):quotas[0]+quotas[1],
   historyKey:auto?historyKey+'.auto':rally?historyKey+'.rally':historyKey};
 }
 function balanceCounts(counts,total,locks,order){
  let difference=BigInt(total)-BigInt(panelSum(counts));
  for(const i of order){
   if(!difference)break;
   if(locks&(1<<i))continue;
   const value=BigInt(counts[i]),next=value+difference;
   const adjusted=next<0n?0n:next>BigInt(Number.MAX_SAFE_INTEGER)?BigInt(Number.MAX_SAFE_INTEGER):next;
   counts[i]=Number(adjusted);difference-=adjusted-value;
  }
 }
 // Ranked units occupy their actual roles first. Unlocked roles may also use
 // unclaimed capacity, after reserving space for the other locked quantities.
 function manualRoles(units,tags,counts,locks,total){
  const used=[0,0,0],manual=[],badges=new Map();
  for(const o of units){
   const tag=tags?.get(o.id);
   if(tag)used[isGuardRank(tag.rank)?0:1]++;
   else manual.push(o);
  }
  for(const o of manual){
   const role=[1,0,2].find(i=>{
    if((locks&(1<<i))&&used[i]>=counts[i])return false;
    if(!(locks&8))return true;
    const occupied=used.reduce((n,value,j)=>n+(j!==i&&(locks&(1<<j))?Math.max(value,counts[j]):value),0);
    return occupied<total;
   });
   badges.set(o.id,role??3);
   if(role!==undefined)used[role]++;
  }
  return {badges,counted:used};
 }
 function maximumRecord(j){
  const total=sum(j.quotas);
  if(!Number.isSafeInteger(total))return null;
  const matches=r=>r.board===j.board&&r.area===j.area&&r.type===j.type&&r.radius===j.radius&&(r.dropTerrain||'all')===j.dropTerrain&&currentRoleRule(r);
  let best=null;
  function consider(plan){
   if(!Number.isFinite(plan.value)||best&&plan.value<=best.value)return;
   const n=plan.ids.length;
   if(n>total||plan.roles&&plan.roles.length!==n)return;
   if(!matchesSplit(j.quotas,layoutQuotas(plan,total),j.auto?j.locks||0:7))return;
   best=plan;
  }
  for(const r of historyRecords(maximumStore))if(r.limit===total&&matches(r))consider(r);
  // The preferred automatic allocation and its peak can have different roles.
  // Check each actual layout before reusing its score for a fixed split.
  for(const key of [historyKey,historyKey+'.rally',historyKey+'.auto']){
   for(const r of historyRecords(key)){
    if(!matches(r)||r.mode!=='regular'||(r.quotas?sum(r.quotas):r.limit)!==total||!r.quotas&&r.ids.length!==total||r.context?.split('/').at(-4)==='fixed')continue;
    consider(r);
    if(r.peakPlan&&Number.isFinite(r.peakValue)){
     const peak={...r,...r.peakPlan,value:r.peakValue};
     const pinned=(peak.roles?.length||0)-peak.ids.length;
     if(pinned>0&&pinned<=r.ids.length)peak.ids=peak.ids.concat(r.ids.slice(-pinned));
     consider(peak);
    }
   }
  }
  return best;
 }
 function saveMaximum(j,data){
  const value=data.peakValue??data.value;
  if(!Number.isFinite(value)||j.maximum&&j.maximum.value>=value)return;
  const limit=sum(j.quotas);
  if(!Number.isSafeInteger(limit))return;
  const record={area:j.area,board:j.board,type:j.type,radius:j.radius,dropTerrain:j.dropTerrain,limit,
   ...(!j.auto?{quotas:j.quotas.slice()}:j.locks?{locks:j.locks}:{}),
   multiplierBasis:'absolute',excludesCrateCell:true,roleRule,value,ids:data.peakPlan?.ids??data.ids,roles:data.peakPlan?.roles??data.roles};
  const rows=historyRecords(maximumStore),same=r=>r.area===record.area&&r.board===record.board&&r.type===record.type&&r.radius===record.radius&&(r.dropTerrain||'all')===record.dropTerrain&&r.limit===limit&&currentRoleRule(r)&&(j.auto?!r.quotas&&(r.locks||0)===(j.locks||0)&&matchesSplit(layoutQuotas(r,limit),j.quotas,j.locks||0):r.quotas&&equalQuotas(r.quotas,j.quotas));
  const old=rows.find(same);
  if(old&&old.value>=value){j.maximum=old;return;}
  j.maximum=record;
  let slots=record.ids.length;
  const kept=[record];
  for(const row of rows){
   if(kept.length>=64)break;
   if(same(row)||slots+row.ids.length>65536)continue;
   kept.push(row);slots+=row.ids.length;
  }
  writeHistory(maximumStore,kept,rows.length+(old?0:1)-kept.length);
 }
 function previousPlans(j){
  const total=sum(j.quotas),candidates=[],seeds=[],seen=new Set();
  function add(ids,roles,previousTotal){
   const key=JSON.stringify(ids.map((id,i)=>id*2+Number(j.rally&&!!roles?.[i])).sort((a,b)=>a-b));
   if(seen.has(key))return;
   seen.add(key);seeds.push(j.rally?{ids,roles:roles??Array(ids.length).fill(0),total:previousTotal}:ids);
  }
  if(j.maximum)add(j.maximum.ids,j.maximum.roles,total);
  for(const key of [j.historyKey,maximumStore,...[historyKey,historyKey+'.rally',historyKey+'.auto'].filter(k=>k!==j.historyKey)]){
   for(const row of historyRecords(key)){
    if(row.area!==j.area)continue;
    const count=row.quotas?sum(row.quotas):row.limit;
    function candidate(ids,roles){
     const mobile=roles?.filter(Boolean).length||0;
     const distance=j.auto?Math.abs(total-count):Math.abs(j.quotas[0]-(ids.length-mobile))+Math.abs(j.quotas[1]-mobile)+Math.abs(j.quotas[2]-(count-ids.length));
     const priority=16*Number(row.context===j.context)+8*Number(row.type===j.type)+4*Number(row.board===j.board)+2*Number(row.radius===j.radius)+Number((row.dropTerrain||'all')===j.dropTerrain);
     candidates.push({ids,roles,total:count,distance,priority});
    }
    candidate(row.ids,row.roles);
    const peak=row.peakPlan;
    if(Array.isArray(peak?.ids)){
     const pinned=(peak.roles?.length||0)-peak.ids.length;
     candidate(pinned>0?peak.ids.concat(row.ids.slice(-pinned)):peak.ids,peak.roles);
    }
   }
  }
  candidates.sort((a,b)=>b.priority-a.priority||a.distance-b.distance);
  for(const plan of candidates)add(plan.ids,plan.roles,plan.total);
  return seeds;
 }
 function remember(j){
  if(!j.area||!j.rally&&!j.ids.length&&!j.fixed.length)return;
  const rows=historyRecords(j.historyKey),old=rows.find(r=>currentRoleRule(r)&&r.area===j.area&&r.context===j.context&&(!r.board||r.board===j.board));
  if(old&&!old.board){old.board=j.board;writeHistory(j.historyKey,rows);}
  const ids=j.ids.concat(j.fixedIds);
  if(old&&!j.auto){
   if(old.value>j.value+1e-10)return;
   if(Math.abs(old.value-j.value)<=1e-10){
    if(old.ids.length<=ids.length){
     const keep=layout=>{
      const remaining=new Map();
      for(const o of j.movable){const id=o.y*512+o.x;remaining.set(id,(remaining.get(id)||0)+1);}
      let kept=0;
      for(const id of layout){const n=remaining.get(id)||0;if(n){remaining.set(id,n-1);kept++;}}
      return kept;
     };
     if(!j.movable.length||keep(old.ids)>=keep(ids))return;
    }
   }
  }
  let record={dropTerrain:j.dropTerrain,multiplierBasis:'absolute',excludesCrateCell:true,...(j.rally?{roles:j.roles,quotas:j.allocation||j.quotas,roleRule,...(j.auto?{peakPlan:j.peakPlan,peakValue:j.peakValue}:{})}:{}),area:j.area,context:j.context,board:j.board,type:j.type,mode:j.policy,radius:j.radius,limit:j.limit,ids,value:j.value};
  if(old&&j.auto&&Array.isArray(old.quotas)&&old.quotas.length===3){
   const oldPeak=old.peakValue??old.value,newPeak=j.peakValue??j.value;
   const floor=Math.max(oldPeak,newPeak)*(1-j.tolerance/100);
   const oldQ=old.quotas,newQ=record.quotas;
   const preferOld=old.value>=floor&&(record.value<floor||oldQ[2]>newQ[2]||oldQ[2]===newQ[2]&&
    (oldQ[0]>newQ[0]||oldQ[0]===newQ[0]&&(old.value>=record.value-1e-10)));
   const high=oldPeak>newPeak?old:record;
   record={...(preferOld?old:record),peakPlan:high.peakPlan||{ids:high.ids,roles:high.roles},peakValue:Math.max(oldPeak,newPeak)};
   if(record.peakValue===record.value)record.peakPlan=null;
  }
  // Keep a few different search conditions per area. Bound both the number
  // of records and their combined size so map/plan autosaves retain space.
  const slots=row=>row.ids.length+(row.peakPlan?.ids?.length||0);
  let same=0,total=slots(record);
  const memory=[record];
  for(const row of rows){
   if(row.area===j.area&&(row===old||(row.dropTerrain||'all')===j.dropTerrain&&++same>=5))continue;
   if(memory.length>=64||total+slots(row)>65536)continue;
   memory.push(row);total+=slots(row);
  }
  writeHistory(j.historyKey,memory,rows.length+(old?0:1)-memory.length);
 }
 function create({editHistory,getState,getRegion,getRegions,getSimulation,getRegularDisplay,getPolicy,getRadius,showNotice,schedule}){
  const matchesPlacement=root.CrateSimulationModel.isFormationUnit;
  function formationMembers(model,region,type){
   return model.current().objects.filter(o=>matchesPlacement(o,type)&&region.cells.has(root.CrateRegionStatistics.key(o))).sort((a,b)=>Number(!!b.onBridge)-Number(!!a.onBridge));
  }
  const $=id=>document.getElementById(id),t=root.CrateI18n.t;
  const box=$('formationSettings'),type=$('formationType'),start=$('formationStart'),note=$('formationStatus');
  const rankSlider=$('formationRankSlider'),rankInput=$('formationRankLimit'),rankMaxima=new WeakMap();
  const currentNumbers=$('formationCurrentNumbers');
  let maxRank=0,rankLimit=0,rankDraft=null;
  const crossTerrain=$('formationCrossTerrainBuff');
  const dropTerrain=unitType=>root.CrateBuffReference.dropTerrain(unitType,crossTerrain.checked);
  const existingDialog=$('formationExistingDialog'),switchDialog=$('formationSwitchDialog');
  const counts=['formationGuard','formationMobile','formationReserve'].map($);
  function quotas(){return counts.map(el=>el.valueAsNumber);}
  const committed=quotas(),labelsByModel=new WeakMap(),clearLabels=$('formationClearLabels');
  const currentScore=$('formationCurrent');
  let inspection=null,roleRevision=0;
  const validCount=n=>Number.isSafeInteger(n)&&n>=0;
  let job=null,marginalMemory=null,reference=null;
  const maximumButton=$('formationMaximumMode'),finiteMs=30000;
  let maximumMode='finite';
  const lockCounts=$('formationLockCounts'),tolerance=$('formationTolerance');
  const lockButtons=['Guard','Mobile','Reserve','Total'].map(name=>$('formationLock'+name));
  let locks=0,targetTotal=panelSum(committed),lastOuter=0,resumeAfterBalance=null;
  const autoSplit=()=>variableSplit(locks&7),conflicted=()=>targetTotal!==panelSum(committed);
  function neighbours(i){return i===0?[1,2]:i===2?[1,0]:i===1?[2-lastOuter,lastOuter]:[2,1,0];}
  let percent=tolerance.valueAsNumber;
  const validPercent=n=>Number.isFinite(n)&&n>=0&&n<=100;
  const total=$('formationTotal'),drafts=new Set();
  let observed=null,reserveModel=null,reserves=new Map();
  const reserveKey=(regionId,type)=>regionId+'|'+type;
  function reserveStorageKey(model,sha=getState().editMapSha||model.source.sourceSha256){
   return ['crate-atlas.formation-reserves.v1',sha,model.source.version,getState().data?.metadata.resourceFingerprint||''].join(':');
  }
  function readReserveRows(rows){
   const values=new Map(),seen=new Set();
   if(!Array.isArray(rows))throw Error(t('布阵预备队数量无效。'));
   for(const row of rows){
    if(!row||typeof row.region!=='string'||!/^r[1-9]\d*$/.test(row.region)||typeof row.type!=='string'||!row.type||row.type.includes('|')||!validCount(row.count))throw Error(t('布阵预备队数量无效。'));
    const key=reserveKey(row.region,row.type);
    if(seen.has(key))throw Error(t('布阵预备队数量无效。'));
    seen.add(key);
    if(row.count)values.set(key,{region:row.region,type:row.type,count:row.count});
   }
   return values;
  }
  function reserveValues(model){
   if(model!==reserveModel){
    reserveModel=model;reserves=new Map();
    try{
     reserves=root.CrateMapEditCache.read(root.localStorage,reserveStorageKey(model),raw=>{
      const data=JSON.parse(raw);return readReserveRows(data.rows??data);
     },reserveStorageKey(model,model.source.sourceSha256))??reserves;
    }catch{}
   }
   return reserves;
  }
  function saveReserves(model){
   try{
    const key=reserveStorageKey(model);
    if(!reserves.size){root.CrateMapEditCache.remove(root.localStorage,key);return;}
    const rows=[...reserves.values()];
    if(root.CrateMapEditCache&&!root.CrateMapPlatform)root.CrateMapEditCache.save(root.localStorage,key,JSON.stringify({rows}));
    else root.localStorage.setItem(key,JSON.stringify(rows));
   }catch{note.textContent=t('预备队数量未能保存到浏览器，请导出方案。');}
  }
  function setReserve(model,region,unitType,count){
   if(!model||!region)return;
   const values=reserveValues(model),key=reserveKey(region.id,unitType);
   if((values.get(key)?.count||0)===count)return;
   if(count)values.set(key,{region:region.id,type:unitType,count});else values.delete(key);
   const tags=labelsByModel.get(model);
   if(tags){
    let next;
    for(const [id,tag] of tags)if(tag.region===region.id&&tag.type===unitType){
     next??=new Map(tags);next.set(id,{...tag,rank:pendingRank(tag.rank)});
    }
    if(next){labelsByModel.set(model,next);checkPlacementOrders=true;schedule();}
   }
   if(observed?.model===model&&observed.region?.id===region.id&&observed.unitType===unitType)observed.quantities[2]=count;
   saveReserves(model);
  }
  let manualSnapshot=null;
  function assignments(model,region,unitType){
   const tags=labelsByModel.get(model),revision=root.CrateRegionStatistics.revision(region),edit=getSimulation().formationRevision;
   const key=[unitType,locks,targetTotal,...committed].join('/');
   if(manualSnapshot?.model===model&&manualSnapshot.region===region&&manualSnapshot.revision===revision&&
      manualSnapshot.edit===edit&&manualSnapshot.tags===tags&&manualSnapshot.key===key)return manualSnapshot;
   const units=[];
   model.eachPlacement(o=>{
    if(matchesPlacement(o,unitType)&&region.cells.has(root.CrateRegionStatistics.key(o)))units.push(o);
   });
   manualSnapshot={model,region,revision,edit,tags,key,units,...manualRoles(units,tags,committed,locks,targetTotal)};
   return manualSnapshot;
  }
  function syncCounts({force=false,adopted=null}={}){
   const sim=getSimulation(),model=sim?.model,region=getRegion(),unitType=type.value;
   if(!model)return;
   if(lockCounts.checked){observed=null;return;}
   const sameScope=observed?.model===model&&region?.id===observed.region?.id&&unitType===observed.unitType;
   const edit=sim.formationRevision,revision=region&&root.CrateRegionStatistics.revision(region);
   if(!force&&sameScope&&region===observed.region&&edit===observed.edit&&revision===observed.revision)return;
   const quantities=region?assignments(model,region,unitType).counted.slice():[0,0,0];
   const stored=region?reserveValues(model).get(reserveKey(region.id,unitType))?.count||0:0;
   quantities[2]=Math.max(quantities[2],stored);
   const previous=observed;
   observed={model,region,unitType,edit,revision,quantities};
   if(adopted&&adopted.region===region&&adopted.type===unitType||conflicted())return;
   const changed=[];
   for(let i=0;i<3;i++){
    if(locks&(1<<i)||sameScope&&previous.quantities[i]===quantities[i])continue;
    committed[i]=quantities[i];changed.push(i);
   }
   if(locks&8){
    const i=changed.length===1?changed[0]:-1;
    balanceCounts(committed,targetTotal,locks,i<0?neighbours(i):[...neighbours(i),i]);
   }else targetTotal=panelSum(committed);
   if(region&&!(locks&4)&&committed[2]!==stored)setReserve(model,region,unitType,committed[2]);
   writeFields();

  }
  lockCounts.onchange=()=>{observed=null;syncCounts();controls();schedule();};
  function ask(dialog,signal,anchor){
   const viewport=root.visualViewport,gap=8;
   function position(rect){
    const left=(viewport?.offsetLeft||0)+gap,top=(viewport?.offsetTop||0)+gap;
    const width=Math.max(1,(viewport?.width||document.documentElement.clientWidth)-2*gap);
    const height=Math.max(1,(viewport?.height||document.documentElement.clientHeight)-2*gap);
    dialog.style.setProperty('--available-width',width+'px');dialog.style.setProperty('--available-height',height+'px');
    const box=dialog.getBoundingClientRect(),below=top+height-rect.bottom-gap,above=rect.top-gap-top;
    const useAbove=above>=box.height||(below<box.height&&above>=below);
    const y=useAbove?rect.top-gap-box.height:rect.bottom+gap;
    dialog.style.left=Math.max(left,Math.min(rect.left,left+width-box.width))+'px';
    dialog.style.top=Math.max(top,Math.min(y,top+height-box.height))+'px';
   }
   const reposition=()=>position(start.getClientRects().length?start.getBoundingClientRect():anchor);
   dialog.returnValue='cancel';dialog.showModal();
   position(anchor);
   root.addEventListener('resize',reposition);viewport?.addEventListener('resize',reposition);viewport?.addEventListener('scroll',reposition);
   return new Promise(resolve=>{
    const cancel=()=>{if(dialog.open)dialog.close('cancel');};
    signal.addEventListener('abort',cancel,{once:true});
    dialog.addEventListener('close',()=>{
     signal.removeEventListener('abort',cancel);root.removeEventListener('resize',reposition);
     viewport?.removeEventListener('resize',reposition);viewport?.removeEventListener('scroll',reposition);
     resolve(dialog.returnValue);
    },{once:true});
   });
  }
  async function existingPolicy(j,items){
   // Preparation can finish while the user is deciding whether to switch regions.
   if(j.switchPrompt){await j.switchPrompt;if(!valid(j))return 'cancel';}
   $('formationExistingQuestion').textContent=t`当前区域已有 ${items.length} 辆同类型模拟单位，如何参与搜索？`;
   const allowed=j.auto&&(j.locks&4)?j.limit-j.quotas[2]:j.limit;
   const excess=Math.max(0,items.length-allowed);
   $('formationExistingLimit').textContent=(excess?t`允许重排会先减少 ${excess} 辆。`:t('固定的单位计入上限。不包括时保留原位，仅统计新单位。'))+' '+t('允许重排会先沿用现有站位，再比较局部调整和整体重排。');
   existingDialog.querySelector('[value=fixed]').disabled=excess>0;
   return ask(existingDialog,j.controller.signal,j.anchor);
  }
  const number=new Intl.NumberFormat(root.CrateI18n.language,{maximumFractionDigits:2});
  const peakNumber=new Intl.NumberFormat(root.CrateI18n.language,{minimumFractionDigits:1,maximumFractionDigits:2});
  function peakComparison(value,maximum){
   if(!Number.isFinite(maximum))return '\n(—%, Max: —)';
   const percent=maximum?100*(value-maximum)/maximum:0;
   const magnitude=Math.abs(percent).toFixed(1);
   const delta=maximum===0&&value>0?'+∞':(percent>0&&magnitude!=='0.0'?'+':'-')+magnitude;
   return `\n(${delta}%, Max: ${peakNumber.format(maximum)}×)`;
  }
  function sameSettings(j){return type.value===j.type&&dropTerrain(type.value)===j.dropTerrain&&getRadius()===j.radius&&
   !conflicted()&&sameTarget(j,autoSplit(),committed,locks&7)&&(!j.auto||percent===j.tolerance);}
  function writeFields(){
   [...counts,total].forEach((field,i)=>{
    const value=String(i===3?targetTotal:committed[i]);
    if(!drafts.has(field)&&field.value!==value)field.value=value;
   });
  }
  function searchingCurrent(){
   return job&&job.region===getRegion()&&job.type===type.value&&!job.paused&&!job.done;
  }
  function controls(){
   $('formationOrderHint').hidden=!(committed[0]>0||committed[1]>0);
   const region=getRegion(),s=getState(),sim=getSimulation();
   const reasons=sim?.blockedReasons()||[];
   const searching=!!searchingCurrent();
   const draft=quotas();tolerance.disabled=!autoSplit();
   if(!drafts.has(total)&&!(locks&8)&&!conflicted()){
    const value=draft.every(validCount)?String(panelSum(draft)):'';
    if(total.value!==value)total.value=value;
   }
   const gap=BigInt(panelSum(committed))-BigInt(targetTotal),warning=$('formationCountConflict');
   warning.hidden=!gap;
   if(gap)warning.textContent=gap>0?t`分类合计比总数多 ${gap}，配平后继续搜索。`:t`分类合计比总数少 ${-gap}，配平后继续搜索。`;
   const invalidAuto=conflicted()||drafts.has(total)&&!validCount(total.valueAsNumber)||autoSplit()&&(!validPercent(tolerance.valueAsNumber)||!validCount(total.valueAsNumber));
   clearLabels.disabled=!job?.rankLabels?.size&&!liveLayers(sim?.model).length;
   if(start.dataset.searching!==String(searching))start.dataset.searching=String(searching);
   start.disabled=searching?job.pausing||!!job.handoff:
    !!job?.handoff||!!job?.applyPending||!!reasons.length||!!s.busy||!s.data?.probability?.exact||!region?.cells.size||!sim?.considered||invalidAuto||(!draft.every(validCount)||!Number.isSafeInteger(draft[0]+draft[1]));
   const hint=searching?(job.worker?t('暂停并应用最佳方案'):t('暂停搜索')):reasons.join('\n')||(!region?.cells.size?t('请先选择有格子的区域。'):job?.paused&&job.region===region&&sameSettings(job)?t('继续搜索'):'');
   if(start.title!==hint)start.title=hint;
  }
  function discard(message=''){
   if(job){job.worker?.terminate();job.controller.abort();clearInterval(job.watch);job=null;}
   note.textContent=message;controls();schedule();
  }
  function valid(j){
   const s=getState(),r=j.region,sim=getSimulation();
   // Publishing our own adopted plan replaces the displayed report. The edit
   // model and revision still identify the exact map and simulated layout.
   return job===j&&getRegions().includes(r)&&root.CrateRegionStatistics.revision(r)===j.regionRevision&&
    (j.model?sim?.model===j.model:s.data===j.data)&&s.data?.metadata.sourceSha256===j.data.metadata.sourceSha256&&
    sim?.considered&&sim.formationRevision===j.revision;
  }
  function sync(){
   if(job?.committing)return;
   syncCounts();
   syncPlacementOrder();
   if(job&&!valid(job))discard();
   if(job?.applyPending)applyBest(job);
   syncMaximum();
   syncRankLimit();
   syncCurrentScore();
   if(box.open)controls();
  }
  function stopInspection(){
   inspection?.controller.abort();inspection?.worker?.terminate();inspection=null;
   currentScore.hidden=true;currentScore.textContent='';
  }
  function syncCurrentScore(){
   const sim=getSimulation(),model=sim?.model,s=getState(),region=getRegion();
   if(!box.open||!region?.cells.size||!model||!sim.considered||!s.data?.probability?.exact){
    if(inspection)stopInspection();return;
   }
   const revision=root.CrateRegionStatistics.revision(region),edit=sim.formationRevision,unitType=type.value,radius=getRadius();
   const variableReserve=autoSplit()&&!(locks&4);
   const allowance=variableReserve?sum(committed):committed[2];
   if(inspection&&inspection.model===model&&inspection.region===region&&inspection.revision===revision&&inspection.edit===edit&&
    inspection.type===unitType&&inspection.dropTerrain===dropTerrain(unitType)&&inspection.radius===radius&&inspection.allowance===allowance&&inspection.variableReserve===variableReserve&&inspection.auto===autoSplit()&&inspection.roles===roleRevision)return;
   stopInspection();
   const task=inspection={model,region,revision,edit,type:unitType,dropTerrain:dropTerrain(unitType),radius,allowance,variableReserve,auto:autoSplit(),roles:roleRevision,controller:new AbortController()};
   inspectCurrent(task,sim).catch(error=>{
    task.worker?.terminate();task.worker=null;
    if(inspection===task){currentScore.textContent=t('格局期望计算失败：')+error.message;currentScore.hidden=false;}
   });
  }
  async function historicalBest(task,report,units,board,quantities){
   const {region,type:unitType,radius,controller:{signal}}=task;
   const area=report.metadata.sourceSha256+'/'+region.id;
   const stores=[historyKey,historyKey+'.rally',historyKey+'.auto'];
   const records=stores.flatMap(historyRecords).filter(r=>currentRoleRule(r)&&r.area===area&&r.mode==='regular'&&r.type===unitType&&r.radius===radius&&(r.dropTerrain||'all')===task.dropTerrain);
   const totalCount=sum(quantities);
   const matches=q=>task.auto?sum(q)===totalCount:q.every((n,i)=>n===quantities[i]);
   const legacy=records.filter(r=>!r.board&&typeof r.context==='string'&&matches(r.quotas||[r.limit,0,0]));
   const verified=legacy.length?await verifyLegacyBoards(task,report,units,legacy,records):null;
   signal.throwIfAborted();
   if(verified?.size){
    // Read again after yielding so an ongoing search in another region keeps its updates.
    const ids=new Set([...verified].map(r=>r.context));
    for(const key of stores){
     const rows=historyRecords(key);let changed=false;
     for(const r of rows)if(!r.board&&r.area===area&&ids.has(r.context)){r.board=board;changed=true;}
     if(changed)writeHistory(key,rows);
    }
   }
   let best=null;
   for(const row of records){
    const q=row.quotas||[row.limit,0,0];
    if(row.board!==board&&!verified?.has(row))continue;
    if(matches(q))best=Math.max(best??0,row.value,task.auto&&Number.isFinite(row.peakValue)?row.peakValue:0);
    if(!task.auto&&row.peakPlan?.roles){
     const n=row.peakPlan.roles.length,m=row.peakPlan.roles.filter(Boolean).length;
     if(matches([n-m,m,sum(q)-n]))best=Math.max(best??0,row.peakValue);
    }
   }
   return best;
  }
  async function inspectCurrent(task,sim){
   const {model,region,type:unitType,radius,controller}=task,signal=controller.signal;
   await sim.whenLayoutReady(signal);signal.throwIfAborted();
   const s=getState(),report=s.data,display=getRegularDisplay(),ranks=labelsByModel.get(model);
   const units=formationMembers(model,region,unitType);
   const roles=units.map(o=>!isGuardRank(ranks?.get(o.id)?.rank)),mobile=roles.filter(Boolean).length;
   const reserve=task.variableReserve?Math.max(0,task.allowance-units.length):task.allowance;
   const quantities=[units.length-mobile,mobile,reserve];
   let best=null;
   if(!task.auto){
    const board=await comparisonBoard(report,model,region,units,unitType);signal.throwIfAborted();
    best=await historicalBest(task,report,units,board,quantities);signal.throwIfAborted();
   }
   const showValue=value=>{
    if(inspection!==task||sim.formationRevision!==task.edit)return;
    Object.assign(task,{value,best});paintCurrent();
   };
   if(!units.length&&!reserve){showValue(0);return;}
   const vacant=model.formationLayout(units),home=[],values=[],surfaces=[],decks=[],transit=[];
   let slice=performance.now();
   for(const key of region.cells){
    const c=s.lookup.get((key>>>10)+','+(key&1023));if(!c)continue;
    const id=c.y*512+c.x;home.push(id);
    const v=c.status==='crate'&&root.CrateBuffReference.acceptsDrop(task.dropTerrain,c.land===2)?display.get(c):null;
    values.push(v?.rawMultiplier??v?.multiplier??0);
    if(mobile||reserve)addParkingSurfaces(model,unitType,vacant,c,id,surfaces,decks,transit);
    if(!(home.length%128)&&performance.now()-slice>5){await new Promise(resolve=>setTimeout(resolve,0));signal.throwIfAborted();slice=performance.now();}
   }
   const worker=task.worker=new Worker(new URL(workerUrl,document.baseURI));globalThis.CrateCacheDebug?.attach(worker);
   worker.onmessage=({data})=>{
    worker.terminate();task.worker=null;
    if(data.error){if(inspection===task){currentScore.textContent=t('格局期望计算失败：')+data.error;currentScore.hidden=false;}}
    else showValue(data.value);
   };
   onWorkerFailure(worker,e=>{worker.terminate();task.worker=null;if(inspection===task){currentScore.textContent=t('格局期望计算失败：')+e.message;currentScore.hidden=false;}});
   const homeCells=Uint32Array.from(home),weights=Float64Array.from(values),input={homeCells,surfaces:Int32Array.from(surfaces),
    deckCells:Uint32Array.from(decks),transitOnly:Uint32Array.from(transit)};
   worker.postMessage({action:'scoreBoard',input,weights,radius,reserve,roles,nodes:units.map(o=>(o.onBridge?262144:0)+o.y*512+o.x)},
    [weights.buffer,homeCells.buffer,input.surfaces.buffer,input.deckCells.buffer,input.transitOnly.buffer]);
  }
  function paintCurrent(){
   if(inspection?.value==null)return;
   const {value,best,auto}=inspection;
   const maximum=reference?.maximum?.value;
   const comparison=conflicted()?'\n(—%, Max: '+t('待配平')+')':peakComparison(value,maximum);
   currentScore.textContent=t`当前格局绝对期望 ${number.format(value)}×`+comparison+
    (!auto&&best!=null?' · '+t`同配置历史最优 ${number.format(best)}×`:'');
   currentScore.hidden=false;
  }
  // Older records folded the starting positions into their only signature.
  // Replay that signature for recoverable starts before displaying their score.
  async function verifyLegacyBoards(task,report,units,rows,records){
   const {model,region,type:unitType,radius,controller}=task,matched=new Set();
   const room=model.formationCapacity+units.filter(o=>o.placed).length;
   const native=units.filter(o=>!o.placed).map(o=>o.y*512+o.x);
   const compatible=rows.flatMap(r=>{
    const [policy,seats,attempts]=r.context.split('/').slice(-4);
    if(Number(attempts)!==report.probability.attemptLimit)return [];
    const n=policy==='fixed'?room-Number(seats)+native.length:0;
    if(n<0||n>r.ids.length||policy!=='fixed'&&Number(seats)!==room)return [];
    const fixed=n?r.ids.slice(-n):[];
    return [{row:r,policy,fixed,fixedCells:new Set(fixed),hash:2166136261}];
   });
   if(!compatible.length)return matched;
   const vacant=model.formationLayout(units),occupied=new Set(units.map(o=>o.y*512+o.x));
   const surfaces=[],deck=[],transit=[],home=[],needsRally=compatible.some(c=>c.row.quotas);
   let slice=performance.now();
   for(const c of report.cells){
    const id=c.y*512+c.x,status=c.status==='crate'?1:c.status==='ghost'?2:0;
    const flags=vacantGridFlags(c,occupied.has(id)?vacant.occupants.get(c.x+','+c.y)||[]:null,model,report.metadata.theater);
    let allowed=false,blocks=false;
    if(region.cells.has(root.CrateRegionStatistics.key(c))){
     home.push(id);if(needsRally)addParkingSurfaces(model,unitType,vacant,c,id,surfaces,deck,transit);
     const p=model.placement(unitType,c.x,c.y,{state:vacant});allowed=p.allowed;
     blocks=allowed&&p.onBridge===(c.bridge?.kind==='high');
    }
    const stamp=cellSignature(id,flags,status,blocks,allowed);
    for(const candidate of compatible){
     const fixed=candidate.fixedCells.has(id);
     // An old record has no level for a pinned bridge unit; do not infer one.
     if(fixed&&c.bridge?.kind==='high')candidate.ambiguous=true;
     candidate.hash=mixSignature(candidate.hash,fixed?cellSignature(id,flags&~3,status,0,false):stamp);
    }
    if(performance.now()-slice>6){await new Promise(resolve=>setTimeout(resolve,0));controller.signal.throwIfAborted();slice=performance.now();}
   }
   const starts=[units.map(o=>o.y*512+o.x),...records.map(r=>r.ids)];
   for(const {row,policy,hash,fixed,ambiguous} of compatible){
    if(ambiguous)continue;
    const parts=row.context.split('/'),initial=parts.slice(-11,-8).map(Number);
    const prefix=[report.metadata.resourceFingerprint,...initial,unitType,'regular',radius,row.limit,policy,parts.at(-3),report.probability.attemptLimit].join('/');
    const groups=row.quotas?[surfaces,deck,transit,home,initial]:[home];
    let before=hash;for(const g of groups)before=mixGroup(before,g);
    before=mixGroup(mixDropTerrain(before,row.dropTerrain),fixed);
    for(const start of policy==='rearrange'?starts:[[]]){
     const h=mixGroup(mixGroup(before,start),policy==='rearrange'?native:[]);
     if(prefix+'/'+h===row.context){matched.add(row);break;}
    }
   }
   return matched;
  }
  function show(j){
   const seconds=Math.floor(((j.paused||j.done?0:performance.now()-j.since)+j.elapsed)/1000);
   const status=j.applyPending?t('等待应用最佳方案'):j.done?t('已穷举，已应用最佳方案。'):j.paused?t('已暂停，已应用最佳方案。'):t('搜索中');
   note.textContent=root.CrateRegionStatistics.displayName(j.region)+' · '+t`${status} · 已评估 ${j.tested} 个方案 · ${seconds} 秒`;controls();
  }
  function searchSettings(){return {type:type.value,dropTerrain:dropTerrain(type.value),radius:getRadius(),quotas:committed.slice(),auto:autoSplit(),locks:locks&7,tolerance:percent,anchor:start.getBoundingClientRect()};}
  function sameBenchmark(a,b){
   return a&&b&&a.region===b.region&&a.model===b.model&&a.type===b.type&&a.radius===b.radius&&a.dropTerrain===b.dropTerrain&&
    sameTarget(a,b.auto,b.quotas,b.locks||0)&&a.board===b.board;
  }
  function shareMaximum(source){
   if(!source.maximum)return;
   if(sameBenchmark(job,source)&&(!job.maximum||job.maximum.value<source.maximum.value))job.maximum=source.maximum;
   if(sameBenchmark(source,reference)&&(!reference.maximum||reference.maximum.value<source.maximum.value))reference.maximum=source.maximum;
   paintCurrent();
  }
  function stopMaximum(r){
   if(!r)return;
   r.cancelStart?.();r.cancelStart=null;
   r.run?.unsubscribe?.();
   r.run?.controller.abort();r.run?.worker?.terminate();r.run=null;r.pending=null;
  }
  function syncMaximum(){
   const sim=getSimulation(),region=getRegion(),model=sim?.model,s=getState(),unitType=type.value,totalCount=sum(committed);
   if(conflicted()||!region?.cells.size||!model||!sim.considered||!s.data?.probability?.exact||!Number.isSafeInteger(totalCount)||!box.open&&!reference){
    if(reference){stopMaximum(reference);reference=null;paintCurrent();}
    return;
   }
   const radius=getRadius(),drop=dropTerrain(unitType),revision=root.CrateRegionStatistics.revision(region);
   if(!reference||reference.model!==model||reference.region!==region||reference.type!==unitType||reference.radius!==radius||
      reference.dropTerrain!==drop||!sameTarget(reference,autoSplit(),committed,locks&7)||reference.regionRevision!==revision){
    stopMaximum(reference);
    const quotas=autoSplit()&&!(locks&7)?[0,0,totalCount]:committed.slice();
    reference={model,region,regionRevision:revision,type:unitType,radius,dropTerrain:drop,area:s.data.metadata.sourceSha256+'/'+region.id,
     ...searchTarget(autoSplit(),quotas,locks&7),policy:'regular',tolerance:0};
    paintCurrent();
   }
   const r=reference,edit=sim.formationRevision;
   if(!totalCount){
    if(!r.maximum){r.maximum={value:0,ids:[],roles:[]};paintCurrent();}
    return;
   }
   if(r.edit!==edit){
    r.edit=edit;r.checking=true;
    const ticket=r.ticket=(r.ticket||0)+1;
    const units=formationMembers(model,region,unitType);
    const labels=labelsByModel.get(model);
    const layout={ids:units.map(o=>o.y*512+o.x),roles:units.map(o=>isGuardRank(labels?.get(o.id)?.rank)?0:1)};
    const layoutKey=layout.ids.map((id,i)=>2*id+layout.roles[i]).sort((a,b)=>a-b).join(',');
    comparisonBoard(s.data,model,region,units,unitType).then(board=>{
     if(reference!==r||ticket!==r.ticket)return;
     if(board!==r.board){
      stopMaximum(r);r.board=board;r.finished=false;r.exhausted=false;r.recheck=false;r.maximum=maximumRecord(r);paintCurrent();
      if(r.maximum)shareMaximum(r);
     }else if(r.layoutKey!==layoutKey){
      r.recheck=!r.exhausted;
      if(r.run&&!r.finished){
       const update={action:'checkLayout',plan:layout,ticket};
       if(r.run.worker)r.run.worker.postMessage(update);
       else r.run.nextPlan=update;
      }
     }
     r.layoutKey=layoutKey;r.layout=layout;
     r.checking=false;
     if(r.pending){const data=r.pending;r.pending=null;receiveMaximum(r,r.run,data);}
     syncMaximum();schedule();
    }).catch(error=>{if(reference===r&&r.ticket===ticket){stopMaximum(r);r.checking=false;r.finished=true;maximumButton.title=error.message;}});
   }
   const manual=job&&!job.paused&&!job.done;
   const duplicate=manual&&job.worker&&!job.fixed.length&&!job.excluded.size&&sameBenchmark(job,r);
   if(maximumMode==='off'||duplicate){if(r.cancelStart||r.run)stopMaximum(r);return;}
   if(r.checking||r.finished&&!r.recheck)return;
   if(r.run){
    if(r.run.worker&&r.run.shared!==!!manual){
     r.run.shared=!!manual;r.run.worker.postMessage({action:'share',shared:r.run.shared});
    }
    return;
   }
   if(!r.cancelStart)r.cancelStart=root.CrateIdleWork.schedule(()=>{
    r.cancelStart=null;
    if(reference!==r||r.checking)return;
    void runMaximum(r);
   });
  }
  async function runMaximum(r){
   const sim=getSimulation(),run=r.run={controller:new AbortController()},signal=run.controller.signal;
   run.onlyCheck=r.finished;r.recheck=false;
   const check=()=>signal.throwIfAborted();
   try{
    await sim.whenLayoutReady(signal);await root.CrateIdleWork.wait(signal);check();
    // Work from a snapshot. Movement within the free set leaves this search
    // valid. Changes to other objects invalidate it through comparisonBoard.
    const j={...r,background:true,signal,data:getState().data,fixed:[],movable:formationMembers(r.model,r.region,r.type)};
    const message=await prepareSearch(j,'rearrange',check);check();
    await root.CrateIdleWork.wait(signal);check();
    const worker=run.worker=new Worker(new URL(workerUrl,document.baseURI));globalThis.CrateCacheDebug?.attach(worker);
    run.shared=!!(job&&!job.paused&&!job.done);
    worker.onmessage=({data})=>{
     if(reference!==r||r.run!==run)return;
     if(data.checkedLayout!==undefined){if(r.ticket===data.checkedLayout)r.recheck=false;return;}
     syncMaximum();if(reference!==r||r.run!==run)return;
     if(r.checking){if(data.ids||data.done||data.error)r.pending=data;return;}
     receiveMaximum(r,run,data);
    };
    onWorkerFailure(worker,e=>receiveMaximum(r,run,{error:e.message}));
    Object.assign(message[0],{shared:run.shared,finiteMs:maximumMode==='finite'?finiteMs:0});
    if(run.onlyCheck)message[0].checkOnly=r.layout;
    worker.postMessage(...message);
    if(run.nextPlan)worker.postMessage(run.nextPlan);
    run.unsubscribe=root.CrateIdleWork.subscribe(blocked=>worker.postMessage({action:'idle',blocked}));
   }catch(error){if(!signal.aborted)receiveMaximum(r,run,{error:error.message});}
  }
  function receiveMaximum(r,run,data){
   if(reference!==r||!run||r.run!==run)return;
   if(data.ids){saveMaximum(r,data);shareMaximum(r);}
   if(data.done||data.expired||data.error){
    if(run.onlyCheck&&data.expired&&!r.finished){stopMaximum(r);schedule();return;}
    stopMaximum(r);r.finished=true;r.exhausted=!!data.done;if(r.exhausted||data.error)r.recheck=false;
    if(data.error)maximumButton.title=t('搜索失败：')+data.error;
    if(r.recheck)schedule();
   }
  }
  maximumButton.onclick=()=>{
   const modes=['finite','continuous','off'];
   maximumMode=modes[(modes.indexOf(maximumMode)+1)%3];
   maximumButton.textContent=t({finite:'自动计算最大值：有限计算',continuous:'自动计算最大值：持续计算',off:'自动计算最大值：关'}[maximumMode]);
   maximumButton.title=t('有限计算最多运行 30 秒，持续计算直到穷举或切换条件。');
   if(reference){
    if(!reference.exhausted)reference.finished=false;
    reference.run?.worker?.postMessage({action:'duration',finiteMs:maximumMode==='finite'?finiteMs:0});
   }
   syncMaximum();schedule();
  };
  async function begin(e,previousJob=null,region=getRegion(),settings=null){
   if(!settings){syncCounts();settings=searchSettings();}
   const s=getState(),sim=getSimulation();
   if(conflicted()||!region?.cells.size||!getRegions().includes(region)||(e&&start.disabled))return;
   if(e&&getPolicy()!=='regular'){
    const box=start.getBoundingClientRect(),point=e.detail?e:{clientX:box.x+box.width/2,clientY:box.y+box.height/2};
    showNotice(point,t('Buff 布阵搜索始终使用常规刷新概率。'),true);
   }
   if(e&&job&&(job.region!==region||job.type!==settings.type)&&!job.paused&&!job.done&&valid(job)){
    const running=job,name=root.CrateRegionStatistics.displayName;
    if(running.switchPrompt)return;
    const target=(r,unitType)=>running.region===region?name(r)+' · '+Array.from(type.options).find(o=>o.value===unitType).textContent:name(r);
    $('formationSwitchTitle').textContent=t`正在搜索「${target(running.region,running.type)}」。`;
    $('formationSwitchQuestion').textContent=t`应用其最佳方案并改为搜索「${target(region,settings.type)}」？`;
    running.switchPrompt=ask(switchDialog,running.controller.signal,settings.anchor);
    const choice=await running.switchPrompt;
    running.switchPrompt=null;
    if(choice!=='switch'||!valid(running)||getRegion()!==region||type.value!==settings.type||!getRegions().includes(region))return;
    if(running.worker||running.done||running.paused){
     running.handoff={region,settings};
     if(running.done||running.paused)continueAfterPause(running);else requestPause(running);
     return;
    }
   }
   if(e&&job?.region===region&&job.type===settings.type&&!job.done&&!job.paused&&valid(job)){parametersChanged();return;}
   if(e&&job?.paused&&job.region===region&&sameSettings(job)&&valid(job)){
    job.paused=false;job.since=performance.now();job.worker.postMessage({action:'resume'});show(job);schedule();return;
   }
   discard();
   const quantities=settings.quotas;
   const j=job={region,fixed:previousJob?.fixed,excluded:previousJob?.excluded,regionRevision:root.CrateRegionStatistics.revision(region),data:s.data,model:sim.model,revision:sim.formationRevision,policy:'regular',radius:settings.radius,type:settings.type,dropTerrain:settings.dropTerrain,...searchTarget(settings.auto,quantities,settings.locks),tolerance:settings.tolerance,
    anchor:settings.anchor,ids:[],value:null,tested:0,preparing:true,paused:false,done:false,since:performance.now(),elapsed:0,controller:new AbortController()};
   const check=()=>{if(!valid(j))throw Error(t('搜索条件已变化，请重新搜索。'));};
   controls();note.textContent=t('正在准备可放置格…');
   j.watch=setInterval(()=>{if(job===j)sync();},400);
   try{
    if(!sim.model)await sim.getSource();
    await sim.whenLayoutReady(j.controller.signal);check();
    j.data=s.data;
    const model=j.model=sim.model;
    if(quantities.every(n=>n===0)){
     const remove=formationMembers(model,region,j.type);
     j.committing=true;
     setReserve(model,region,j.type,0);
     if(remove.length)sim.applyFormation(j.type,[],remove);
     discard(t`已清除 ${remove.length} 辆指定模拟单位。`);return;
    }
    const choice=model.choice(j.type);
    if(!choice||choice.unplaceable)throw Error(t('当前规则未提供这种单位。'));
    const items=formationMembers(model,region,j.type);
    // On a parameter restart, previously deployed units belong to this search.
    // Keep original exclusions and pinned units unless the new limit needs a decision.
    const inherit=previousJob?.type===j.type&&previousJob.excluded;
    const pinned=new Set(previousJob?.fixed?.map(o=>o.id));
    let policy;
    const postLimit=j.auto&&(j.locks&4)?j.limit-j.quotas[2]:j.limit;
    if(inherit&&items.filter(o=>pinned.has(o.id)).length<=postLimit){
     j.excluded=previousJob.excluded;
     j.fixed=items.filter(o=>pinned.has(o.id));
     j.movable=items.filter(o=>!pinned.has(o.id)&&!j.excluded.has(o.id));
     policy=j.movable.length?'rearrange':j.fixed.length?'fixed':'exclude';
    }else{
     policy=items.length&&j.limit?await existingPolicy(j,items):'exclude';
     check();if(!['exclude','fixed','rearrange'].includes(policy)){discard();return;}
     j.fixed=policy==='fixed'?items:[];j.movable=policy==='rearrange'?items:[];
     j.excluded=new Set(policy==='exclude'?items.map(o=>o.id):[]);
    }
    j.participants=new Set([...j.movable,...j.fixed].map(o=>o.id));
    j.area=j.data.metadata.sourceSha256+'/'+region.id;
    j.board=await comparisonBoard(j.data,model,region,[...j.fixed,...j.movable],j.type);check();
    j.maximum=maximumRecord(j);
    const message=await prepareSearch(j,policy,check);check();
    const worker=j.worker=new Worker(new URL(workerUrl,document.baseURI));globalThis.CrateCacheDebug?.attach(worker);
    worker.onmessage=({data})=>{
     if(job!==j)return;if(!valid(j)){sync();return;}
     if(data.error){discard(t('搜索失败：')+data.error);return;}
     if(j.area&&data.marginalCache)marginalMemory={key:j.cacheKey,cache:data.marginalCache};
     j.tested=data.tested;
     if(data.ids&&(!j.auto||data.tolerance===j.tolerance)){
      j.allocation=data.allocation;j.peakPlan=data.peakPlan;j.peakValue=data.peakValue;
      const samePosts=j.rankLabels&&data.ids.length===j.ids.length&&data.ids.every((id,i)=>id===j.ids[i])&&
       (data.roles||[]).every((role,i)=>role===j.roles?.[i]);
      j.ids=data.ids;j.roles=data.roles;
      if(!samePosts)j.rankLabels=j.labelsCleared?null:formationLabels(j);
      j.unapplied=true;
      j.value=data.value;
      if(!j.fixed.length&&!j.excluded.size){
       saveMaximum(j,data);
       shareMaximum(j);
      }
      remember(j);schedule();
     }
     if((data.done||data.paused)&&!j.done&&!j.paused){
      j.elapsed+=performance.now()-j.since;j.pausing=false;j.done=data.done;j.paused=!data.done;
      if(j.done&&!j.auto){worker.terminate();j.worker=null;}
     }
     if((data.checkpoint||data.done||data.paused)&&j.unapplied)j.applyPending=true;
     if(j.applyPending)applyBest(j);
     if(job===j){show(j);continueAfterPause(j);}
    };
    onWorkerFailure(worker,e=>{if(job===j)discard(t('搜索失败：')+e.message);});
    worker.postMessage(...message);
    setReserve(model,region,j.type,quantities[2]);
    note.textContent=t('正在计算首个方案…');controls();
   }catch(e){if(job===j)discard(valid(j)?e.message:'');}
  }
  async function prepareSearch(j,policy,check){
   const {region,model,data:report}=j;
   const originalPositions=j.movable.map(o=>o.y*512+o.x);
   const ranks=labelsByModel.get(model),isGuard=o=>isGuardRank(ranks?.get(o.id)?.rank);
   const initialGuards=j.movable.filter(isGuard).map(o=>o.y*512+o.x);
   const fixedRoles=j.auto?j.fixed.map(o=>isGuard(o)?0:1):null;
   j.currentKey=originalPositions.slice().sort((a,b)=>a-b).join(',');
   const room=model.formationCapacity+j.movable.length;
   let budget=Math.min(Math.max(0,j.limit-j.fixed.length),room);
   if(!j.auto&&budget+j.fixed.length<j.limit)throw Error(t('模拟放置容量不足，请减少布阵数量。'));
   const vacant=j.movable.length?model.formationLayout(j.movable):model.current();
   const rallyLayout=j.rally&&j.fixed.length?model.formationLayout([...j.fixed,...j.movable]):vacant;
   const surfaces=[],deckCells=[],transitOnly=[],homeCells=[];
   const previous=new Map(),fixedCells=new Set(j.fixed.map(o=>o.y*512+o.x));
   for(const o of j.movable){const id=o.y*512+o.x;if(!previous.has(id))previous.set(id,[]);previous.get(id).push(o);}
   const cells=report.cells,display=getRegularDisplay(),grid=new Uint8Array(262144),statuses=new Uint8Array(262144),multipliers=new Float64Array(262144),blocks=new Uint8Array(262144),headers=new Int32Array(6*cells.length),positions=[];
   let signature=2166136261;
   let slice=performance.now();
   for(let i=0;i<cells.length;i++){
    const c=cells[i],id=c.y*512+c.x;
    const pinned=j.rally&&fixedCells.has(id);
    const clearState=pinned?rallyLayout:previous.has(id)?vacant:null;
    headers[i*6]=id;headers[i*6+1]=c.py;headers[i*6+2]=c.px;grid[id]=vacantGridFlags(c,clearState?clearState.occupants.get(c.x+','+c.y)||[]:null,model,report.metadata.theater);
    if(pinned)blocks[id]=1;
    statuses[id]=c.status==='crate'?1:c.status==='ghost'?2:0;
    const v=display.get(c);multipliers[id]=v.rawMultiplier??v.multiplier;
    const inRegion=region.cells.has(root.CrateRegionStatistics.key(c));
    if(inRegion)homeCells.push(id);
    if(j.rally&&inRegion)addParkingSurfaces(model,j.type,rallyLayout,c,id,surfaces,deckCells,transitOnly);
    if(inRegion&&!fixedCells.has(id)){
     const placement=model.placement(j.type,c.x,c.y,{state:vacant});
     if(placement.allowed||previous.has(id)){
      positions.push(id);const deck=c.bridge?.kind==='high';
      blocks[id]=(previous.has(id)?previous.get(id).some(o=>!deck||!!o.onBridge):placement.onBridge===deck)?1:0;
     }
    }
    signature=mixSignature(signature,cellSignature(id,grid[id],statuses[id],blocks[id],positions.at(-1)===id));
    if((i&127)===127&&performance.now()-slice>5){
     const delay=j.background&&job&&!job.done&&!job.paused?10*(performance.now()-slice):0;
     await new Promise(resolve=>setTimeout(resolve,delay));
     if(j.background)await root.CrateIdleWork.wait(j.signal);
     check();slice=performance.now();
    }
   }
   check();
   const available=positions.length+originalPositions.length-new Set(originalPositions).size;
   if(j.auto)budget=Math.min(budget,available);
   else if(available+j.fixed.length<j.limit)throw Error(t('区域内可布阵的格子不足，请减少布阵数量。'));
   j.preparing=false;
   j.fixedIds=j.fixed.map(o=>o.y*512+o.x);
   const originalCells=[]; // Empty native-unit list preserves the historical signature format.
   for(const group of j.rally?[surfaces,deckCells,transitOnly,homeCells,j.quotas]:[homeCells])signature=mixGroup(signature,group);
   signature=mixDropTerrain(signature,j.dropTerrain);
   const gridSignature=signature;
   for(const group of [j.fixedIds,originalCells])signature=mixGroup(signature,group);
   j.cacheKey=[j.historyKey,j.area,j.type,j.policy,j.radius,room,report.metadata.resourceFingerprint,report.probability.attemptLimit,signature].join('/');
   signature=gridSignature;
   for(const group of [j.fixedIds,originalPositions,originalCells])signature=mixGroup(signature,group);
   j.context=[report.metadata.resourceFingerprint,...(j.auto&&j.locks?['locks'+j.locks]:[]),...j.quotas,j.type,j.policy,j.radius,j.limit,policy,room,report.probability.attemptLimit,signature].join('/');
   const candidates=Uint32Array.from(positions);
   const home=Uint32Array.from(homeCells);
   const rallyInput=j.rally?{quotas:j.quotas,surfaces:Int32Array.from(surfaces),deckCells:Uint32Array.from(deckCells),transitOnly:Uint32Array.from(transitOnly),homeCells:home,
    vacantFixed:true,fixedNodes:j.fixed.map(o=>(o.onBridge?262144:0)+o.y*512+o.x),originalNodes:j.movable.map(o=>(o.onBridge?262144:0)+o.y*512+o.x)}:null;
   return [{action:'start',input:{autoAllocate:j.auto,quotaLocks:j.locks,tolerance:j.tolerance,rally:rallyInput,guardHome:j.rally?null:home,dropTerrain:j.dropTerrain,radius:j.radius,mode:j.policy,limit:budget,rearrange:policy==='rearrange',seedMaximum:!!j.maximum,marginalCache:j.area&&marginalMemory?.key===j.cacheKey?marginalMemory.cache:null,history:j.area?previousPlans(j):[],fixed:j.fixedIds,initial:originalPositions,initialGuards,fixedRoles,capacity:budget,originalCells,candidates,blocks,multipliers,
    data:{multiplierBasis:'absolute',metadata:{size:report.metadata.size},geometry:{headers},packed:{grid,statuses},probability:{attemptLimit:report.probability.attemptLimit,exact:{denominator:report.probability.exact.denominator,coefficients:report.probability.exact.coefficients}}}}},
    [headers.buffer,grid.buffer,statuses.buffer,multipliers.buffer,candidates.buffer,blocks.buffer,home.buffer,...(rallyInput?[rallyInput.surfaces.buffer,rallyInput.deckCells.buffer,rallyInput.transitOnly.buffer]:[])]];
  }
  function applyBest(j){
   const sim=getSimulation();
   if(!j.applyPending||sim.blockedReasons().length)return;
   const key=j.ids.slice().sort((a,b)=>a-b).join(',');
   j.committing=true;
   try{
    if(key!==j.currentKey){
     const previous=j.basePlan;
     j.basePlan??=j.model.plan;
     sim.applyFormation(j.type,j.ids,j.movable,previous);
     j.revision=sim.formationRevision;j.currentKey=key;
    }
    if(j.rankLabels&&j.appliedRanks!==j.rankLabels){
     const tags=new Map(labelsByModel.get(j.model));
     for(const id of j.participants)tags.delete(id);
     j.participants=bindLabels(j.model,tags,j.region.id,j.type,j.rankLabels,null,j.excluded,j.radius);
     labelsByModel.set(j.model,tags);roleRevision++;j.appliedRanks=j.rankLabels;checkPlacementOrders=true;
    }
    if(j.auto&&j.allocation){
     const shown=j.region===getRegion()&&j.type===type.value;
     if(!shown||sameSettings(j))setReserve(j.model,j.region,j.type,j.allocation[2]);
     if(shown&&sameSettings(j)&&!drafts.size){
      counts.forEach((el,i)=>{if(!(locks&(1<<i)))committed[i]=j.allocation[i];});writeFields();j.displayed=j.allocation;
     }
     j.applied=j.allocation;
    }
    syncCounts({force:true,adopted:j});
    if(j.rankLabels)sim.saveEdits();
    j.unapplied=j.applyPending=false;show(j);schedule();
   }catch(error){discard(error.message);}
   finally{j.committing=false;}
   if(job===j)continueAfterPause(j);
  }
  function continueAfterPause(j){
   if(j.unapplied||j.applyPending||!(j.paused||j.done))return;
   if(j.handoff){const next=j.handoff;j.handoff=null;discard();void begin(null,null,next.region,next.settings);}
  }
  function formationLabels(j){
   const labels=new Map(),posts=j.ids.concat(j.fixedIds);
   posts.forEach((id,i)=>{
    const rank=j.roles?.[i]?(posts.length===1?1:null):(posts.length===1?-1:0);
    if(!labels.has(id))labels.set(id,[]);labels.get(id).push(rank);
   });
   return labels;
  }
  let labelLayouts=new WeakMap();
  const labelStyle={groupX:0,groupY:3,maxWidth:1,maxHeight:1,monospace:true,
   rallyColor:'#00d4f0',rallySize:20,textX:0,textY:0,circle:true,circleColor:'#12202b',circleOpacity:.8,
   circleDiameter:28,circleOutline:true,outlineColor:'#c4c4c4',circleStroke:1,
   guardColor:'#dbbe00',guardSize:20,guardTextX:0,guardTextY:0,square:true,guardWidth:28,guardHeight:28,
   squareColor:'#12202b',squareRegionColor:false,squareOpacity:.8,squareOutline:true,squareOutlineColor:'#dbbe00',squareStroke:1};
  const badgeFields=[
   ['opacity','手放图标不透明度',.90,'%'],['offsetX','图标水平偏移',0,'px'],['offsetY','图标垂直偏移',3,'px'],
   ['fill','图标底色','#12202b'],['fillOpacity','底色不透明度',.8,'%'],
   ['guardWidth','固守方框宽度',28,'px'],['guardHeight','固守方框高度',28,'px'],['guardOutline','固守描边颜色','#fdff9e'],
   ['mobileDiameter','可集结圆框直径',31,'px'],['mobileOutline','可集结描边颜色','#d8f5a3'],['outlineWidth','方框与圆框线宽',3,'px'],
   ['symbolSize','箭头与叉号大小',24.96,'px'],['symbolWidth','箭头与叉号线宽',2.5,'px'],
   ['haloWidth','符号外描边宽度',2.25,'px'],['haloColor','符号外描边颜色','#000000'],
   ['reserveColor','不布阵箭头颜色','#98fe62'],['overflowColor','超额叉号颜色','#fe5858'],
  ];
  const lightFields=[
   ['lap','流光绕行一周时间',2000,'ms'],['trail','光尾占周长',.26,'%'],['head','亮部占周长',.07,'%'],
   ['lightWidth','流光线宽',3,'px'],['glowRadius','辉光半径',3,'px'],['lightOpacity','流光不透明度',.73,'%'],
   ['trailColor','光尾颜色','#27ff0a'],['headColor','亮部颜色','#1aff5e']
  ];
  const tuningFields=[...badgeFields,...lightFields];
  function updateSearchLight(settings){
   for(const [key,value] of Object.entries({
    lap:settings.lap+'ms',trail:settings.trail*100,head:settings.head*100,width:settings.lightWidth+'px',
    blur:settings.glowRadius+'px',opacity:settings.lightOpacity,tail:settings.trailColor,tip:settings.headColor
   }))start.style.setProperty('--search-light-'+key,value);
  }
  const {settings:badgeStyle,element:tuningPanel}=root.CrateMapDisplayControls.create({host:document.body,visible:false,
   custom:{id:'formationTuning',caption:'布阵显示 · 调试',sectionStarts:{opacity:'手放单位分配图标',lap:'搜索按钮流光'},
    defaults:Object.fromEntries(tuningFields.map(([key,,value])=>[key,value])),
    specs:tuningFields.map(([key,label,value,unit])=>[key,label,typeof value==='string'?'color':'number',unit,unit==='%'?100:1]),
    valid:(key,value)=>{
     if(['offsetX','offsetY'].includes(key))return true;
     if(['opacity','fillOpacity','trail','head','lightOpacity'].includes(key))return value>=0&&value<=1;
     if(['lap','guardWidth','guardHeight','mobileDiameter','symbolSize'].includes(key))return value>0;
     return value>=0;
    }},
   onChange:(settings,key)=>{
    if(!key||lightFields.some(([name])=>name===key))updateSearchLight(settings);
    if(!key||badgeFields.some(([name])=>name===key)){labelLayouts=new WeakMap();schedule();}
   }});
  tuningPanel.classList.add('region-title-size-tuning');
  updateSearchLight(badgeStyle);
  function badgePath(guard,x,w,h){
   const path=new Path2D();
   if(guard)path.rect(x-w/2,-h/2,w,h);
   else path.arc(x,0,w/2,0,Math.PI*2);
   return path;
  }
  function labelShape(ctx,ranks){
   let shape=labelLayouts.get(ranks);if(shape)return shape;
   const style=labelStyle,items=[],family=style.monospace?'monospace':'system-ui';
   let advance=0,top=Infinity,bottom=-Infinity,firstEdge,lastEdge;
   const bounds=new Map();
   ctx.save();
   for(const [i,rank] of ranks.entries()){
    const manual=typeof rank==='string',guard=manual?rank==='guard':isGuardRank(rank);
    const symbol=rank==='reserve'||rank==='overflow',background=guard?style.square:style.circle;
    const text=!manual&&rank?String(Math.abs(rank)):'';
    if(!background&&!text)continue;
    const size=guard?style.guardSize:style.rallySize,font='bold '+size+'px '+family;
    ctx.font=font;
    const tw=text?ctx.measureText(text).width+3:0,th=text?size+3:0;
    const dx=guard?style.guardTextX:style.textX,dy=guard?style.guardTextY:style.textY;
    // Keep three-digit numbers inside the badge at the same type size.
    const w=manual?(symbol?badgeStyle.symbolSize:guard?badgeStyle.guardWidth:badgeStyle.mobileDiameter):
     background?Math.max(guard?style.guardWidth:style.circleDiameter,tw+4):0;
    const h=manual&&guard?badgeStyle.guardHeight:guard?w*(style.guardHeight/style.guardWidth):w;
    const stroke=manual?(symbol?badgeStyle.symbolWidth+2*badgeStyle.haloWidth:badgeStyle.outlineWidth):
     background?(guard?(style.squareOutline?style.squareStroke:0):(style.circleOutline?style.circleStroke:0)):0;
    const halfW=(w+stroke)/2,halfH=(h+stroke)/2;
    const left=Math.min(-halfW,text?dx-tw/2:0),right=Math.max(halfW,text?dx+tw/2:0);
    const x=advance-left;
    const nominalHalf=background?halfW:tw/2;
    firstEdge??=x-nominalHalf;lastEdge=x+nominalHalf;
    let path=background&&!symbol?badgePath(guard,x,w,h):null;
    if(symbol){
     path=new Path2D();const r=w/2;
     if(rank==='reserve'){
      path.moveTo(x-r,0);path.lineTo(x+r,0);
      for(const side of [-1,1]){
       path.moveTo(x+side*r*.55,-r*.48);path.lineTo(x+side*r,0);path.lineTo(x+side*r*.55,r*.48);
      }
     }else{
      path.moveTo(x-r,-r);path.lineTo(x+r,r);path.moveTo(x+r,-r);path.lineTo(x-r,r);
     }
    }
    items.push({i,guard,manual,symbol,rank,path,stroke,text,font,tx:x+dx,ty:dy});
    const upper=Math.min(-halfH,text?dy-th/2:0),lower=Math.max(halfH,text?dy+th/2:0);
    top=Math.min(top,upper);bottom=Math.max(bottom,lower);
    const group=bounds.get(manual);
    if(group){group.right=x+right;group.top=Math.min(group.top,upper);group.bottom=Math.max(group.bottom,lower);}
    else bounds.set(manual,{left:advance,right:x+right,top:upper,bottom:lower});
    advance+=right-left+4;
   }
   ctx.restore();
   const width=items.length?advance-4:0;
   shape={items,bounds,width,height:items.length?bottom-top:0,anchorX:items.length?(firstEdge+lastEdge)/2:0,
    text:ranks.filter(rank=>typeof rank==='number'&&rank).map(Math.abs).join(' / ')};
   labelLayouts.set(ranks,shape);return shape;
  }
  function labelLayout(ctx,ranks,owners,scale){
   const shape=labelShape(ctx,ranks),style=labelStyle;
   if(!shape.items.length)return null;
   const k=Math.min(1,60*scale*style.maxWidth/shape.width,30*scale*style.maxHeight/shape.height);
   let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
   for(const [manual,bounds] of shape.bounds){
    const x=manual?badgeStyle.offsetX:style.groupX,y=manual?badgeStyle.offsetY:style.groupY;
    left=Math.min(left,x+(bounds.left-shape.anchorX)*k);right=Math.max(right,x+(bounds.right-shape.anchorX)*k);
    top=Math.min(top,y+bounds.top*k);bottom=Math.max(bottom,y+bounds.bottom*k);
   }
   const offsetX=(left+right)/2,offsetY=(top+bottom)/2;
   return {width:right-left,height:bottom-top,text:shape.text,offsetX,offsetY,
    paint(ctx,x,y,pass){
     if(!k)return;
     ctx.save();ctx.translate(x-offsetX+style.groupX,y-offsetY+style.groupY);ctx.scale(k,k);ctx.translate(-shape.anchorX,0);
     ctx.lineJoin='round';
     if(pass!=='numbers'){
      const alpha=ctx.globalAlpha;
      for(const {i,path,guard,stroke,manual,symbol,rank} of shape.items){
       if(!path)continue;
       const opacity=manual?badgeStyle.opacity:1;
       if(manual){ctx.save();ctx.translate((badgeStyle.offsetX-style.groupX)/k,(badgeStyle.offsetY-style.groupY)/k);}
       ctx.globalAlpha=alpha*opacity;
       if(symbol){
        ctx.lineCap='round';
        if(badgeStyle.haloWidth){ctx.strokeStyle=badgeStyle.haloColor;ctx.lineWidth=stroke;ctx.stroke(path);}
        if(badgeStyle.symbolWidth){ctx.strokeStyle=rank==='reserve'?badgeStyle.reserveColor:badgeStyle.overflowColor;ctx.lineWidth=badgeStyle.symbolWidth;ctx.stroke(path);}
       }else{
        const owner=Array.isArray(owners)?owners[i]:owners;
        ctx.fillStyle=manual?badgeStyle.fill:guard?(style.squareRegionColor&&owner?.color||style.squareColor):style.circleColor;
        ctx.globalAlpha*=manual?badgeStyle.fillOpacity:guard?style.squareOpacity:style.circleOpacity;ctx.fill(path);ctx.globalAlpha=alpha*opacity;
        if(stroke){
         ctx.lineWidth=stroke;ctx.strokeStyle=manual?(guard?badgeStyle.guardOutline:badgeStyle.mobileOutline):(guard?style.squareOutlineColor:style.outlineColor);
         ctx.stroke(path);
        }
       }
       if(manual)ctx.restore();
      }
      ctx.globalAlpha=alpha;
     }
     if(pass!=='backgrounds'){
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineWidth=3;ctx.strokeStyle='#12202b';
      for(const {text,font,guard,tx,ty} of shape.items){
       if(!text)continue;
       ctx.font=font;ctx.fillStyle=guard?style.guardColor:style.rallyColor;
       ctx.strokeText(text,tx,ty);ctx.fillText(text,tx,ty);
      }
     }
     ctx.restore();
    }
   };
  }
  // A position can acquire a new occupant or belong to another region. The
  // object ID owns the tag; cell lists are only a projection for paint/export.
  function bindLabels(model,tags,region,type,labels,unitIds,excluded,radius){
   const bound=new Set(),state=model.current();
   for(const [id,ranks] of labels){
    const occupants=(state.occupants.get((id&511)+','+(id>>>9))||[]).filter(o=>o.placed&&matchesPlacement(o,type)&&!excluded?.has(o.id));
    occupants.sort((a,b)=>Number(!!b.onBridge)-Number(!!a.onBridge));
    ranks.forEach((rank,i)=>{
     const ids=unitIds?.get(id),unit=ids?occupants.find(o=>o.id===ids[i]):occupants[i];
     if(unit){tags.set(unit.id,{region,type,rank,radius});bound.add(unit.id);}
    });
   }
   return bound;
  }
  const layerCaches=new WeakMap();
  function liveLayers(model,omit=null){
   const tags=labelsByModel.get(model);
   if(!tags?.size)return [];
   const objects=model.current().objects,edit=getSimulation()?.formationRevision;
   const cache=layerCaches.get(model);
   if(cache?.tags===tags&&cache.objects===objects&&cache.edit===edit&&cache.omit===omit)return cache.layers;
   const groups=new Map();
   for(const o of objects){
    const tag=tags.get(o.id);if(!tag||omit?.has(o.id)||!o.placed||!matchesPlacement(o,tag.type))continue;
    const {region,type,rank}=tag,key=reserveKey(region,type),id=o.y*512+o.x;
    let group=groups.get(key);if(!group){group={region,type,radius:tag.radius,labels:new Map(),units:new Map()};groups.set(key,group);}
    if(!group.labels.has(id)){group.labels.set(id,[]);group.units.set(id,[]);}
    group.labels.get(id).push(rank);group.units.get(id).push(o.id);
   }
   const layers=[...groups.values()];layerCaches.set(model,{tags,objects,edit,omit,layers});return layers;
  }
  function captureLabels(model){
   const values=reserveValues(model);
   return liveLayers(model).map(({region,type,radius,labels,units})=>({region,type,radius,placementOrder:orderScheme,
    reserve:values.get(reserveKey(region,type))?.count||0,cells:Array.from(labels,([id,ranks])=>[id,ranks,units.get(id)])}));
  }
  function prepareLabels(model,rows,reserveRows){
   const restoredReserves=reserveRows===undefined?null:readReserveRows(reserveRows);
   const layers=new Map(),lookup=getState().lookup;
   const invalid=()=>{throw Error(t('布阵标签格式无效。'));};
   if(!Array.isArray(rows))invalid();
   for(const row of rows){
    if(!row||typeof row.region!=='string'||!row.region||typeof row.type!=='string'||!row.type||!Array.isArray(row.cells))invalid();
    const key=row.region+'|'+row.type,labels=new Map(),units=new Map();
    const currentScheme=row.placementOrder===orderScheme;
    const preserve=currentScheme&&row.reserve===((restoredReserves||reserveValues(model)).get(key)?.count||0);
    if(layers.has(key))invalid();
    for(const entry of row.cells){
     if(!Array.isArray(entry)||![2,3].includes(entry.length))invalid();
     const [id,ranks,ids]=entry;
     if(!Number.isInteger(id)||id<0||id>=512*512||!lookup.has((id&511)+','+(id>>>9))||labels.has(id)||
        !Array.isArray(ranks)||!ranks.length||!ranks.every(rank=>Number.isSafeInteger(rank)||(currentScheme||['shared-reserve-placement','shared-reserve-placement-v2','shared-reserve-placement-v3','shared-reserve-placement-v4'].includes(row.placementOrder))&&rank===null))invalid();
     if(entry.length===3){if(!Array.isArray(ids)||ids.length!==ranks.length||!ids.every(v=>typeof v==='string'&&v))invalid();units.set(id,ids);}
     labels.set(id,preserve?ranks:ranks.map(pendingRank));
    }
    if(labels.size)layers.set(key,{region:row.region,type:row.type,radius:Number.isSafeInteger(row.radius)&&row.radius>0?row.radius:getRadius(),labels,units});
   }
   return ()=>{
    discard();const tags=new Map();
    for(const {region,type,radius,labels,units} of layers.values())bindLabels(model,tags,region,type,labels,units,null,radius);
    labelsByModel.set(model,tags);roleRevision++;checkPlacementOrders=true;
    if(restoredReserves){reserveModel=model;reserves=restoredReserves;saveReserves(model);}
    if(observed)observed.edit=Symbol(); // Recount, preserving unmodified targets on partial imports.
    getSimulation()?.saveEdits();schedule();
   };
  }
  // Rank only committed units, against their matching published terrain. Old
  // unnumbered backups use the same path. One background worker is sufficient
  // for all regions and can't block searching or panning a large formation.
  let checkPlacementOrders=false,orderTask=null;
  const awaitingRegions=new Set();
  function orderCurrent(task){
   const sim=getSimulation();
   return sim?.model===task.model&&sim.considered&&sim.formationRevision===task.edit&&
    labelsByModel.get(task.model)===task.tags&&getRegions().includes(task.region)&&root.CrateRegionStatistics.revision(task.region)===task.revision;
  }
  function stopOrder(){
   if(!orderTask)return;
   orderTask.controller.abort();orderTask.worker?.terminate();orderTask=null;
  }
  function syncPlacementOrder(){
   if(orderTask&&!orderCurrent(orderTask)){stopOrder();checkPlacementOrders=true;}
   const sim=getSimulation(),model=sim?.model;
   if(!checkPlacementOrders&&awaitingRegions.size)checkPlacementOrders=getRegions().some(r=>r.cells.size&&awaitingRegions.has(r.id));
   if(!checkPlacementOrders||orderTask||!sim?.considered||!model||getState().busy)return;
   checkPlacementOrders=false;awaitingRegions.clear();
   for(const group of liveLayers(model)){
    if(!Array.from(group.labels.values()).some(ranks=>ranks.some(rank=>!rank)))continue;
    const region=getRegions().find(r=>r.id===group.region);
    if(!region?.cells.size){awaitingRegions.add(group.region);continue;}
    const tags=labelsByModel.get(model),members=new Map();
    for(const [id,ranks] of group.labels)ranks.forEach((rank,i)=>members.set(group.units.get(id)[i],!isGuardRank(rank)));
    const task=orderTask={controller:new AbortController(),model,tags,region,revision:root.CrateRegionStatistics.revision(region),edit:sim.formationRevision};
    function update(order,done=true){
     if(orderTask!==task)return;
     if(orderCurrent(task)){
      const next=new Map(task.tags);
      // A partially ranked backup may have been interrupted before the
      // board changed. Only display the prefix verified in this replay.
      if(!task.started)for(const [unit,mobile] of members)next.set(unit,{...next.get(unit),rank:mobile?null:0});
      task.started=true;
      order.forEach((unit,i)=>next.set(unit,{...next.get(unit),rank:members.get(unit)?i+1:-1-i}));
      labelsByModel.set(model,next);task.tags=next;
      if(done)sim.saveEdits();
     }
     if(done){stopOrder();checkPlacementOrders=true;}
     schedule();
    }
    function failed(error){
     if(orderTask!==task)return;
     stopOrder();
     note.textContent=t('放置编号计算失败：')+error.message;schedule();
    }
    if(members.size===1){update([...members.keys()]);return;}
    sim.whenLayoutReady(task.controller.signal).then(async()=>{
     if(orderTask!==task||!orderCurrent(task)){schedule();return;}
     const reserve=reserveValues(model).get(reserveKey(region.id,group.type))?.count||0;
     const input=await placementOrderInput(model,members,region,group.type,group.radius||getRadius(),reserve,task.controller.signal);
     if(orderTask!==task||!orderCurrent(task)){schedule();return;}
     const worker=task.worker=new Worker(new URL(workerUrl,document.baseURI));globalThis.CrateCacheDebug?.attach(worker);
     worker.onmessage=({data})=>data.error?failed(new Error(data.error)):update(data.order||data.prefix,!!data.order);
     onWorkerFailure(worker,failed);
     const {headers}=input.data.geometry,{grid,statuses}=input.data.packed;
     const {homeCells,surfaces,deckCells,transitOnly}=input.rally;
     worker.postMessage({action:'rankPlacement',input},[headers.buffer,grid.buffer,statuses.buffer,homeCells.buffer,surfaces.buffer,deckCells.buffer,transitOnly.buffer,input.blocks.buffer]);
    }).catch(failed);
    return;
   }
  }
  async function placementOrderInput(model,members,region,type,radius,reserve,signal){
   const s=getState(),report=s.data;
   const units=model.current().objects.filter(o=>members.has(o.id)),vacant=model.formationLayout(units);
   const grid=new Uint8Array(262144),statuses=new Uint8Array(grid.length),blocks=new Uint8Array(grid.length);
   const headers=new Int32Array(report.cells.length*6),home=[],surfaces=[],deckCells=[],transitOnly=[];
   const posts=units.map(o=>{
    const c=s.lookup.get(o.x+','+o.y),id=o.y*512+o.x;
    const obstructs=c.bridge?.kind!=='high'||!!o.onBridge;
    if(obstructs)blocks[id]=1;
    return {id,unit:o.id,mobile:members.get(o.id),node:id+(o.onBridge?262144:0),blocks:obstructs,px:c.px,py:c.py};
   }).sort((a,b)=>a.py-b.py||a.px-b.px||a.id-b.id||Number(b.blocks)-Number(a.blocks)||a.unit.localeCompare(b.unit));
   let slice=performance.now();
   for(let i=0;i<report.cells.length;i++){
    const c=report.cells[i],id=c.y*512+c.x;headers[6*i]=id;
    grid[id]=vacantGridFlags(c,blocks[id]?vacant.occupants.get(c.x+','+c.y)||[]:null,model,report.metadata.theater);
    statuses[id]=c.status==='crate'?1:c.status==='ghost'?2:0;
    if(region.cells.has(root.CrateRegionStatistics.key(c))){
     home.push(id);addParkingSurfaces(model,type,vacant,c,id,surfaces,deckCells,transitOnly);
    }
    if((i&127)===127&&performance.now()-slice>6){await new Promise(resolve=>setTimeout(resolve,0));signal.throwIfAborted();slice=performance.now();}
   }
   const mobile=posts.filter(p=>p.mobile).length;
   return {mode:'regular',dropTerrain:dropTerrain(type),radius,placementPosts:posts,blocks,
    rally:{homeCells:Uint32Array.from(home),surfaces:Int32Array.from(surfaces),deckCells:Uint32Array.from(deckCells),transitOnly:Uint32Array.from(transitOnly),quotas:[posts.length-mobile,mobile,reserve]},
    data:{multiplierBasis:'absolute',metadata:{size:report.metadata.size},geometry:{headers},packed:{grid,statuses},
     probability:{attemptLimit:report.probability.attemptLimit,exact:{denominator:report.probability.exact.denominator,coefficients:report.probability.exact.coefficients}}}};
  }
  const previewJob=()=>job?.unapplied&&!job.done&&!job.paused&&valid(job)?job:null;
  function manualLayers(sim,omit){
   const region=getRegion(),unitType=type.value;
   if(!region?.cells.size)return [];
   const snapshot=assignments(sim.model,region,unitType);
   if(snapshot.layers&&snapshot.omit===omit)return snapshot.layers;
   const {units,badges}=snapshot;
   const levels=[new Map(),new Map()],names=['guard','mobile','reserve','overflow'];
   for(const o of units){
    if(!badges.has(o.id)||omit?.has(o.id))continue;
    const cells=levels[Number(!!o.onBridge)],id=o.y*512+o.x;
    if(!cells.has(id))cells.set(id,[]);
    cells.get(id).push(names[badges.get(o.id)]);
   }
   const layers=levels.map((labels,i)=>({labels,type:unitType,region:region.id,manual:true,deck:!!i})).filter(layer=>layer.labels.size);
   snapshot.layers=layers;snapshot.omit=omit;return layers;
  }
  function* labelLayers(withManual=false){
   const sim=getSimulation();if(!sim?.considered||!sim.model)return;
   const next=previewJob(),preview=next?.rankLabels?next:null;
   yield* liveLayers(sim.model,preview?.participants);
   if(preview)yield {labels:preview.rankLabels,type:preview.type,region:preview.region.id};
   if(withManual)yield* manualLayers(sim,preview?.participants);
  }
  function layerMaxRank(labels){
   if(rankMaxima.has(labels))return rankMaxima.get(labels);
   let highest=0,positions=0,hasPending=false;
   for(const ranks of labels.values()){
    positions+=ranks.length;
    for(const rank of ranks){
     if(rank)highest=Math.max(highest,Math.abs(rank));
     else hasPending=true;
    }
   }
   // Reranking publishes the order in batches. The same formation still has
   // the same numbered positions while the next batch is being calculated.
   if(hasPending)highest=Math.max(highest,positions);
   rankMaxima.set(labels,highest);return highest;
  }
  function syncRankLimit(){
   const sim=getSimulation();
   if(sim?.model&&!sim.considered)return;
   let next=0;
   for(const {labels} of labelLayers())next=Math.max(next,layerMaxRank(labels));
   if(next===maxRank)return;
   rankLimit=rankLimit===maxRank?next:Math.min(rankLimit,next);
   maxRank=next;rankSlider.max=rankInput.max=String(next);
   rankSlider.value=String(rankLimit);
   if(!rankDraft)rankInput.value=String(rankLimit);
   rankSlider.disabled=rankInput.disabled=next===0;
  }
  rankSlider.oninput=()=>{
   rankLimit=rankSlider.valueAsNumber;rankDraft=null;rankInput.value=String(rankLimit);schedule();
  };
  rankInput.oninput=()=>{
   const n=rankInput.valueAsNumber;
   rankDraft=validCount(n)&&n<=maxRank?'applied':'pending';
   if(rankDraft==='applied'){rankLimit=n;rankSlider.value=String(n);schedule();}
  };
  rankInput.onchange=rankInput.onblur=()=>{
   if(!rankDraft)return;
   const n=rankInput.valueAsNumber;
   if(rankDraft==='pending'&&Number.isSafeInteger(n))rankLimit=Math.max(0,Math.min(n,maxRank));
   rankDraft=null;
   rankInput.value=rankSlider.value=String(rankLimit);schedule();
  };
  rankInput.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();rankInput.blur();}};
  // Region edits and unit moves can change membership without changing a
  // unit's original tag owner. Both paint paths use its current cell.
  function visibleRanks(ranks,cell,layerType,region){
   if(!rankLimit||!ranks)return null;
   if(currentNumbers.checked&&(!region?.cells.has(root.CrateRegionStatistics.key(cell))||layerType!==type.value))return null;
   if(rankLimit===maxRank)return ranks;
   const visible=rank=>!!rank&&Math.abs(rank)<=rankLimit;
   if(ranks.length===1)return visible(ranks[0])?ranks:null;
   const kept=ranks.filter(visible);
   return kept.length===ranks.length?ranks:kept.length?kept:null;
  }
  function ownerFor(regions,source,c){
   const key=root.CrateRegionStatistics.key(c);
   return source?.cells.has(key)?source:regions.find(r=>r.cells.has(key));
  }
  function addStack(stack,ranks,owner){
   if(!stack)return {ranks,owners:owner};
   const owners=Array.isArray(stack.owners)?stack.owners:Array(stack.ranks.length).fill(stack.owners);
   return {ranks:stack.ranks.concat(ranks),owners:owners.concat(Array(ranks.length).fill(owner))};
  }
  function labelAt(ctx,c){
   if(!$('showFormationNumbers').checked)return null;
   const regions=getRegions(),region=currentNumbers.checked?getRegion():null;let stack;
   for(const layer of labelLayers(true)){
    const all=layer.labels.get(c.y*512+c.x);
    const ranks=layer.manual?all:visibleRanks(all,c,layer.type,region);
    if(ranks)stack=addStack(stack,ranks,ownerFor(regions,regions.find(r=>r.id===layer.region),c));
   }
   return stack?labelLayout(ctx,stack.ranks,stack.owners,getState().scale):null;
  }
  function draw(ctx,s,area,selection,includePreview=true){
   const sim=getSimulation();if(!sim?.model||!sim.considered)return;
   const j=includePreview&&previewJob();
   const showNumbers=$('showFormationNumbers').checked;
   if(!j&&!showNumbers)return;
   const floatsFor=type=>type==='HYD';
   ctx.save();ctx.beginPath();ctx.rect(area.x,area.y,area.w,area.h);ctx.clip();
   if(j)for(const id of j.ids){
    const c=s.lookup.get((id&511)+','+(id>>>9));if(!c)continue;
    const x=s.x+c.px*s.scale,y=s.y+c.py*s.scale,pad=100*s.scale;
    if(x>=area.x-pad&&x<=area.x+area.w+pad&&y>=area.y-pad&&y<=area.y+area.h+pad)
     sim.drawFormationUnit(ctx,{type:j.type,category:'UNITS',x:c.x,y:c.y,onBridge:c.bridge?.kind==='high'&&!floatsFor(j.type)},s);
   }
   if(!showNumbers){ctx.restore();return;}
   const layers=[...labelLayers(true)],regions=getRegions(),currentRegion=currentNumbers.checked?getRegion():null,stacks=layers.length>1?new Map():null,numbers=[];
   function backgrounds(c,deck,ranks,owners){
    const line=labelLayout(ctx,ranks,owners,s.scale);if(!line)return;
    const x=s.x+c.px*s.scale+line.offsetX;
    const y=s.y+(c.py-10-(deck?60:0))*s.scale+line.offsetY;
    if(x+line.width/2<area.x||x-line.width/2>area.x+area.w||y+line.height/2<area.y||y-line.height/2>area.y+area.h)return;
    line.paint(ctx,x,y,'backgrounds');
    if(line.text)numbers.push({line,x,y});
   }
   for(const {labels,type,region,manual,deck:manualDeck} of layers){
    const source=regions.find(r=>r.id===region);
    for(const [id,allRanks] of labels){
     const c=s.lookup.get((id&511)+','+(id>>>9));if(!c||s.selected?.x===c.x&&s.selected.y===c.y)continue;
     const ranks=manual?allRanks:visibleRanks(allRanks,c,type,currentRegion);if(!ranks)continue;
     const deck=manualDeck??(c.bridge?.kind==='high'&&!floatsFor(type)),owner=ownerFor(regions,source,c);
     if(!stacks){backgrounds(c,deck,ranks,owner);continue;}
     const key=id+(deck?262144:0);
     stacks.set(key,{c,deck,...addStack(stacks.get(key),ranks,owner)});
    }
   }
   if(stacks)for(const {c,deck,ranks,owners} of stacks.values())backgrounds(c,deck,ranks,owners);
   for(const row of selection?.rows||[])row.formationLabel?.paint(ctx,row.x,row.y,'backgrounds');
   for(const {line,x,y} of numbers)line.paint(ctx,x,y,'numbers');
   ctx.restore();
  }
  // Blurring a quantity can shorten the status below Search and scroll the
  // sidebar between pointerdown and click. Commit after the click is delivered.
  const editingSearchInput=()=>drafts.has(document.activeElement)||document.activeElement===tolerance;
  start.onpointerdown=e=>{if(e.button===0&&editingSearchInput())e.preventDefault();};
  start.onclick=e=>{
   const anchor=start.getBoundingClientRect();
   const pauseCurrent=searchingCurrent();
   if(editingSearchInput()){document.activeElement.blur();start.focus({preventScroll:true});}
   if(pauseCurrent){
    if(searchingCurrent()){
     if(job.worker)requestPause(job);else discard(t('搜索已暂停。'));
    }
    return;
   }
   syncCounts();void begin(e,null,getRegion(),{...searchSettings(),anchor});
  };
  function requestPause(j){
   if(!j?.worker||j.done||j.paused||j.pausing||!valid(j))return;
   j.pausing=true;j.worker.postMessage({action:'pause'});controls();
  }
  function parametersChanged(){
   if(conflicted()||autoSplit()&&!Number.isSafeInteger(sum(committed)))return;
   schedule();
   const j=job;
   if(j&&(j.region!==getRegion()||j.type!==type.value||j.handoff))return;
   if(!j||!valid(j)||j.paused||j.done){discard();return;}
   // A checkpoint of the old search can violate the newly locked counts.
   // Restart from the applied board and its saved history without adopting it.
   void begin(null,{type:j.type,fixed:j.fixed,excluded:j.excluded},j.region,searchSettings());
  }
  crossTerrain.onchange=()=>{if(job?.region===getRegion()&&job.dropTerrain===dropTerrain(type.value))return;parametersChanged();syncCurrentScore();};
  function finishCounts(saveReserve=true){
   writeFields();controls();
   if(conflicted()){
    if(job&&job.region===getRegion()&&job.type===type.value&&!job.done&&!job.paused){
     resumeAfterBalance={region:job.region,type:job.type,fixed:job.fixed,excluded:job.excluded};discard();
    }
    syncMaximum();paintCurrent();schedule();return;
   }
   if(saveReserve)setReserve(getSimulation()?.model,getRegion(),type.value,committed[2]);
   const resume=resumeAfterBalance;resumeAfterBalance=null;
   if(resume&&resume.region===getRegion()&&resume.type===type.value&&!job){
    void begin(null,resume,resume.region,searchSettings());schedule();
   }else parametersChanged();
  }
  lockButtons.forEach((button,i)=>{
   button.onclick=()=>{
    const wasConflict=conflicted(),oldMask=locks&7;
    locks^=1<<i;
    button.setAttribute('aria-pressed',String(!!(locks&(1<<i))));
    if(wasConflict){
     if(i===3&&!(locks&8))targetTotal=panelSum(committed);
     else balanceCounts(committed,targetTotal,locks,neighbours(-1));
    }
    syncCounts({force:true,adopted:{region:getRegion(),type:type.value}});
    if(wasConflict||oldMask!==(locks&7))finishCounts(wasConflict);
    else{writeFields();controls();schedule();}
   };
  });
  [...counts,total].forEach((field,i)=>{
   field.oninput=()=>{drafts.add(field);controls();};
   const commit=()=>{
    if(!drafts.delete(field))return;
    const n=field.valueAsNumber,old=i===3?targetTotal:committed[i];
    if(validCount(n)&&n!==old){
     const next=committed.slice(),mustBalance=!!(locks&8)||conflicted();
     if(i===3){balanceCounts(next,n,locks,neighbours(-1));}
     else{
      next[i]=n;
      if(mustBalance)balanceCounts(next,targetTotal,locks,neighbours(i));
     }
     if(next.every(validCount)){
      if(i===3)targetTotal=n;
      else if(!mustBalance)targetTotal=panelSum(next);
      if(i===0||i===2)lastOuter=i;
      committed.splice(0,3,...next);finishCounts();return;
     }
    }
    writeFields();controls();
   };
   field.onchange=field.onblur=commit;
   field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();field.blur();}};
  });
  tolerance.oninput=controls;
  tolerance.onchange=tolerance.onblur=()=>{
   const next=tolerance.valueAsNumber;
   if(!validPercent(next)){tolerance.value=percent;controls();return;}
   if(next!==percent){
    percent=next;
    if(job?.auto&&job.region===getRegion()&&job.type===type.value&&job.worker&&!job.handoff){
     job.unapplied=job.applyPending=false;job.tolerance=percent;job.worker.postMessage({action:'tolerance',value:percent});
    }else parametersChanged();
   }
   controls();
  };
  tolerance.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();tolerance.blur();}};
  currentNumbers.onchange=schedule;
  type.onchange=()=>{syncCounts();controls();schedule();};
  editHistory?.register('formationLabels',{ready:()=>!!getSimulation()?.model&&!getState().busy});
  clearLabels.onclick=()=>{
   const model=getSimulation()?.model,tags=labelsByModel.get(model);
   if(!model||!tags?.size&&!job?.rankLabels?.size)return;
   const jobId=job?(job.labelsHistoryId??=Symbol()):null,wasCleared=!!job?.labelsCleared;
   const previousRanks=job?.rankLabels,previousIds=job?.ids,previousRoles=job?.roles;
   function apply(clear){
    const current=getSimulation()?.model;if(!current)return false;
    if(clear||!tags)labelsByModel.delete(current);else labelsByModel.set(current,tags);
    if(jobId&&job?.labelsHistoryId===jobId){
     job.labelsCleared=clear||wasCleared;
     if(job.labelsCleared||!job.ids)job.rankLabels=null;
     else job.rankLabels=job.ids===previousIds&&job.roles===previousRoles?previousRanks:formationLabels(job);
    }
    roleRevision++;checkPlacementOrders=true;
    syncCounts({force:true});getSimulation().saveEdits();controls();schedule();return true;
   }
   apply(true);
   editHistory?.record('formationLabels',t('清除标签'),{change:{undo:()=>apply(false),redo:()=>apply(true)}});
  };
  box.addEventListener('toggle',()=>{controls();schedule();});
  window.addEventListener('pagehide',()=>{stopMaximum(reference);reference=null;stopInspection();stopOrder();discard();});
  return {sync,draw,labelAt,captureLabels,captureReserves:model=>[...reserveValues(model).values()],prepareLabels,parametersChanged,get running(){return !!job&&!job.done&&!job.paused;}};
 }
 root.CrateRegionFormation={create};
})(globalThis);
