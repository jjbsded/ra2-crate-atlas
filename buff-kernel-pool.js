/* A bounded kernel-only worker pool. No map clone, polling, or persistent queue.
 * The coordinator groups identical requests before dispatch; replacement jobs
 * reject old waiters immediately and never publish an obsolete layout/radius. */
(function(root){
 'use strict';
 const cancelled=()=>Object.assign(Error('Buff kernel work superseded'),{cancelled:true});
 function create({threads,wait=null,makeWorker=()=>new Worker(new URL('buff-kernel-worker.js?v=4',self.location.href))}){
  let generation=0,sequence=0;const slots=[];const stats={threads,completedBatches:0,transferredBytes:0,maxQueued:0};
  function slot(){const worker=makeWorker(),entry={worker,pending:null,source:null};
   worker.onmessage=({data:m})=>{const pending=entry.pending;if(!pending||pending.id!==m.id)return;entry.pending=null;if(m.error){entry.source=null;pending.reject(Error(m.error));}else{stats.completedBatches++;stats.transferredBytes+=m.results.reduce((n,r)=>n+r.values.byteLength,0);pending.resolve(m.results);}};
   function failed(reason){
    const index=slots.indexOf(entry);if(index<0)return;
    slots.splice(index,1);worker.terminate();entry.pending?.reject(reason);entry.pending=null;
   }
   worker.onerror=error=>{error.preventDefault?.();failed(Error(error.message));};
   worker.addEventListener('messageerror',()=>failed(Error('Buff kernel response could not be decoded')));
   slots.push(entry);return entry;
  }
  function cancel(){generation++;for(const entry of slots){entry.worker.postMessage({cancel:true});entry.pending?.reject(cancelled());entry.pending=null;}}
  function close(){cancel();for(const entry of slots)entry.worker.terminate();slots.length=0;}
  async function run(jobs,source,sourceId,onBatch){cancel();const ticket=generation;let cursor=0;stats.maxQueued=Math.max(stats.maxQueued,jobs.length);
   while(slots.length<Math.min(threads,Math.ceil(jobs.length/16)))slot();
   try{await Promise.all(slots.map(async entry=>{while(cursor<jobs.length){if(wait)await wait();if(ticket!==generation)throw cancelled();if(cursor>=jobs.length)return;const batch=jobs.slice(cursor,cursor+=16),id=++sequence,config=entry.source===sourceId?null:source;
    const results=await new Promise((resolve,reject)=>{entry.pending={id,resolve,reject};try{entry.worker.postMessage({id,source:config,jobs:batch.map(j=>({key:j.sig,delta:[...j.delta],requested:j.requested}))});entry.source=sourceId;}catch(error){entry.pending=null;reject(error);}});
    if(wait)await wait();if(ticket!==generation)throw cancelled();await onBatch(results);
   }}));}catch(error){if(generation===ticket)cancel();throw error;}
  }
  return {run,cancel,close,get status(){return {...stats,active:slots.filter(s=>s.pending).length,workers:slots.length};}};
 }
 const api={create};root.CrateBuffKernelPool=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
