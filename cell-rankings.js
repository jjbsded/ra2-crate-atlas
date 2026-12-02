/* Latest-only cell rankings reuse published fields; never recalculate a map. */
(function(root){
 'use strict';
 const annotations=root.CrateObjectAnnotations||(typeof require==='function'?require('./object-annotations.js'):null);
 const priceKind=kind=>kind==='cost'||kind==='sale';
 function create({getState,getDisplay,getBuff,getPrices,getMinimum=()=>4,ignoreImpassable=()=>true,retryBuff,onChange=()=>{}}){
  const cache=new Map();let active=null,desired=null,queued=null,running=null,worker=null,sequence=0,preparing=0,error=null;
  globalThis.CrateCacheDebug?.track('rankings',cache,undefined);
  const same=(a,b)=>a&&b&&a.kind===b.kind&&a.data===b.data&&a.revision===b.revision&&a.minimum===b.minimum&&a.passableOnly===b.passableOnly;
  const source=()=>{
   const data=getState().data;if(!data||!active)return null;
   if(priceKind(active)){const prices=getPrices?.();return prices?{kind:active,data,revision:prices}:null;}
   if(data.metadata.previewOnly)return null;
   if(active==='crate'){const display=getDisplay();return {kind:active,data,display,minimum:getMinimum(active),difference:!!display.difference,revision:display};}
   const buff=getBuff();if(buff?.data!==data)return null;
   if(buff.error)return {kind:active,data,revision:buff.revision,error:buff.error};
   return !buff.pending?{kind:active,data,display:getDisplay(),revision:buff.revision,values:buff.values,absoluteValues:buff.absoluteValues,minimum:getMinimum(active),passableOnly:ignoreImpassable(),difference:!!getDisplay().difference}:null;
  };
  const defer=()=>root.scheduler?.postTask?root.scheduler.postTask(()=>{},{priority:'background'}):new Promise(resolve=>setTimeout(resolve,0));
  function emit(){onChange(status());}
  function status(){
   const job=source(),data=getState().data,cached=cache.get(active),problem=job?.error||error;
   const result=!problem&&same(job,cached)?cached:null;
   return {kind:active,result,pending:!!active&&!!data&&!data.metadata.previewOnly&&!problem&&!result,error:problem};
  }
  function workerFailed(owner,reason){
   if(worker!==owner)return;
   const job=running;running=null;worker=null;owner?.terminate();
   if(same(job,desired)){error=reason.message;emit();}
   dispatch();
  }
  function dispatch(){
   if(running||!queued)return;const job=queued;queued=null;
   if(!same(job,desired))return;
   running=job;
   try{if(!worker){const owner=worker=new Worker(new URL('cell-ranking-worker.js?v=4',document.baseURI));
    worker.onmessage=({data:result})=>{
     if(worker!==owner||running?.id!==result.id)return;
     const job=running;running=null;
     if(same(job,desired)){
      if(result.error)error=result.error;
      else cache.set(job.kind,{kind:job.kind,data:job.data,revision:job.revision,display:job.display,minimum:job.minimum,passableOnly:job.passableOnly,...result});
      emit();
     }
     dispatch();
    };
    worker.onerror=e=>{e.preventDefault?.();workerFailed(owner,e);};
    worker.addEventListener('messageerror',()=>workerFailed(owner,Error(root.CrateI18n?.t('排名加载失败')||'排名加载失败')));
   }
   worker.postMessage({id:job.id,keys:job.keys,values:job.numbers,screenY:job.screenY,originY:job.originY},[job.keys.buffer,job.numbers.buffer,job.screenY.buffer]);
   }catch(reason){workerFailed(worker,reason);}
  }
  async function prepare(job){
   const id=++sequence;preparing=id;
   await defer();if(!same(job,desired)||preparing!==id)return;
   const values=job.kind==='buff'?job.values.slice():new Float64Array(262144),screenY=new Float32Array(262144),keys=[];screenY.fill(NaN);let slice=performance.now();
   const samples=job.data.probability.sampleCount;
   for(let i=0;i<job.data.cells.length;i++){
    const c=job.data.cells[i],key=c.y*512+c.x;if(Number.isFinite(c.py))screenY[key]=c.py;
    if(job.kind==='crate'){
     const absolute=(job.display.probability?job.display.probability(c):c.probability)*samples;
     if(Math.abs(absolute)>=job.minimum){keys.push(key);values[key]=job.display.get(c).multiplier;}
    }else if((!job.passableOnly||root.CrateBuffReference.passableTerrain(c))&&Math.abs(job.absoluteValues[key])>=job.minimum)keys.push(key);
    if((i&255)===255&&performance.now()-slice>=2){await defer();if(!same(job,desired)||preparing!==id)return;slice=performance.now();}
   }
   if(job.kind==='buff'&&!job.passableOnly){
    for(let key=0;key<values.length;key++){
     if(!Number.isFinite(screenY[key])&&job.absoluteValues[key]!==0&&Math.abs(job.absoluteValues[key])>=job.minimum)keys.push(key);
     if((key&1023)===1023&&performance.now()-slice>=2){await defer();if(!same(job,desired)||preparing!==id)return;slice=performance.now();}
    }
   }
   if(!same(job,desired)||preparing!==id)return;
   preparing=0;queued={...job,id,keys:Uint32Array.from(keys),numbers:values,screenY,originY:job.data.rendering?.origin?.[1]||0};dispatch();
  }
  function refresh(){
   const data=getState().data;
   for(const [kind,result] of cache)if(result.data!==data)cache.delete(kind);
   const job=source(),previous=desired;
   if(!job||job.error){
    const unchanged=job?same(job,previous)&&job.error===previous?.error:!previous;
    desired=job;queued=null;preparing=0;
    const notify=!!error||!unchanged;error=null;
    if(notify)emit();return;
   }
   if(same(job,cache.get(active))){desired=job;queued=null;error=null;if(!same(job,previous))emit();return;}
   if(same(job,desired))return;
   desired=job;queued=null;error=null;
   if(priceKind(job.kind)){
    const lookup=getState().lookup,values={},positions={},rows=[],conditionalKeys=new Set(),sale=job.kind==='sale';
    for(const [position,price] of job.revision){
     const conditional=sale&&price.conditionalSale!==undefined;
     const amount=sale?annotations.saleAmount(price):price.cost;
     if(amount===0&&!conditional)continue;
     const c=lookup.get(position);if(!c)continue;
     const key=c.y*512+c.x;
     rows.push(c);values[key]=amount;if(conditional)conditionalKeys.add(key);
    }
    rows.sort((a,b)=>values[b.y*512+b.x]-values[a.y*512+a.x]||a.py-b.py||a.px-b.px);
    const keys=rows.map((c,i)=>{const key=c.y*512+c.x;positions[key]=i+1;return key;});
    cache.set(job.kind,{...job,values,positions,keys,conditionalKeys});emit();return;
   }
   emit();void prepare(job).catch(e=>{if(same(job,desired)){error=e.message;emit();}});
  }
  function setActive(kind,retry=false){
   const changed=active!==kind;
   if(changed||retry&&error){active=kind;desired=null;error=null;}
   if(kind==='buff'&&(changed||retry))retryBuff?.();
   if(changed)emit();refresh();
  }
  return {setActive,refresh,get priceActive(){return priceKind(active);},get status(){return status();}};
 }
 root.CrateCellRankings={create};if(typeof module!=='undefined')module.exports={create};
})(globalThis);
