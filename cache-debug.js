/* Cache owners retain their own samplers. Observing a cache never extends its lifetime. */
(function(root){
 'use strict';
 if(root.CrateCacheDebug)return;
 const owners=new WeakMap(), readers=new Map(), losses=new Map(), workers=new Set();
 const collected=typeof FinalizationRegistry!=='undefined'?new FinalizationRegistry(({refs,ref})=>refs.delete(ref)):null;
 function watch(name,owner,read){
  if(typeof WeakRef==='undefined')return;
  let slots=owners.get(owner);
  if(!slots){slots=new Map();owners.set(owner,slots);}
  if(slots.has(name))return;
  slots.set(name,read);
  let refs=readers.get(name);
  if(!refs){refs=new Set();readers.set(name,refs);}
  const ref=new WeakRef(read);
  refs.add(ref);collected?.register(read,{refs,ref});
 }
 function evict(name,size,count=1){
  if(!(count>0))return;
  const loss=losses.get(name)||{evicted:0,evictedBytes:0};
  loss.evicted+=count;
  loss.evictedBytes=size==null||loss.evictedBytes==null?null:loss.evictedBytes+size;
  losses.set(name,loss);
 }
 function track(name,map,entryLimit){
  watch(name,map,()=>({entries:map.size,entryLimit}));
  return map;
 }
 function images(values){
  const unique=new Set(values.filter(Boolean));
  let bytes=0;
  for(const im of unique)bytes+=(im.naturalWidth||im.width||0)*(im.naturalHeight||im.height||0)*4;
  return {entries:unique.size,bytes};
 }
 function snapshot(){
  const rows=[];
  for(const name of new Set([...readers.keys(),...losses.keys()])){
   const row={name,entries:0,...(losses.get(name)||{evicted:0,evictedBytes:0})};
   const refs=readers.get(name)||[];
   let live=false;
   for(const ref of refs){
    const read=ref.deref();
    if(!read){refs.delete(ref);continue;}
    live=true;
    const values=read();
    for(const [key,value] of Object.entries(values))if(Number.isFinite(value))row[key]=(row[key]||0)+value;
   }
   if(!live){row.bytes=0;if(!row.evicted)continue;}
   rows.push(row);
  }
  return rows;
 }
 function attach(worker){
  if(typeof WeakRef==='undefined'||typeof worker?.addEventListener!=='function')return;
  for(const w of workers)if(!w.ref.deref())workers.delete(w);
  worker.addEventListener('message',event=>{
   const loss=event.data?.crateStorageEviction;
   if(!loss)return;
   event.stopImmediatePropagation();
   evict('storage.idb',null,loss);
  });
  const state={ref:new WeakRef(worker)};
  workers.add(state);
  // App workers may remain referenced by completed jobs after terminate().
  const terminate=worker.terminate;
  worker.terminate=function(){workers.delete(state);state.cancel?.();return terminate.call(this);};
 }
 async function workerRows(){
  const samples=await Promise.all(Array.from(workers,async state=>{
   const worker=state.ref.deref();
   if(!worker){workers.delete(state);return [];}
   const channel=new MessageChannel();
   return await new Promise(resolve=>{
    const finish=rows=>{clearTimeout(timer);channel.port1.close();state.cancel=null;resolve(rows);};
    const timer=setTimeout(()=>finish(null),1200);
    state.cancel=()=>finish([]);
    channel.port1.onmessage=e=>finish(e.data);
    try{worker.postMessage({crateCacheSnapshot:true},[channel.port2]);}catch{finish(null);}
   });
  }));
  return {rows:samples.filter(Array.isArray).flat(),busy:samples.includes(null)};
 }
 root.CrateCacheDebug={watch,track,evict,images,snapshot,attach,workerRows};
 if(typeof WorkerGlobalScope!=='undefined'&&root instanceof WorkerGlobalScope){
  root.addEventListener('message',event=>{
   if(event.data?.crateCacheSnapshot&&event.ports.length){
    event.stopImmediatePropagation();
    event.ports[0].postMessage(snapshot());event.ports[0].close();
   }
  });
 }
})(globalThis);
