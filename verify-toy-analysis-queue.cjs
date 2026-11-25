'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),Q=require('./toy-live/analysis-queue.js');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};};
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
(async()=>{
 const runs=[],published=[],gate=deferred();let warm=0,parallel=0,maximum=0;
 const q=Q.create(async(data,valid)=>{runs.push([data.id,warm]);maximum=Math.max(maximum,++parallel);if(data.id===1)await gate.promise;warm++;if(valid())published.push(data.id);parallel--;});
 q.submit({id:1});q.submit({id:2});q.submit({id:3});assert.equal(q.waiting,3);gate.resolve();await flush();
 assert.deepEqual(runs,[[1,0],[3,1]]);assert.deepEqual(published,[3]);assert.equal(maximum,1);assert.equal(q.active,null);assert.equal(q.waiting,null);
 const stop=deferred(),c=Q.create(async(data,valid)=>{await stop.promise;if(valid())published.push(data.id);});c.submit({id:4});c.submit({id:5});c.cancel(5);c.cancel(4);stop.resolve();await flush();assert.equal(c.active,null);assert.equal(c.waiting,null);assert.deepEqual(published,[3]);
 const workers=[];class Worker extends EventTarget{constructor(){super();workers.push(this);this.sent=[];}postMessage(v){this.sent.push(v);}terminate(){this.terminated=true;}}
 const ctx={Worker,URL,DOMException,performance,setTimeout,clearTimeout,document:{baseURI:'http://localhost/'},Event:class{},CustomEvent:class{},dispatchEvent(){},CrateWebConfig:{liveVersion:1},CrateLiveReportTransfer:require('./toy-live/report-transfer.js'),CrateMapPlatform:{dispose(){}}};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync('toy-live/platform.js','utf8'),ctx);
 const first=ctx.CrateMapPlatform.upload({name:'test.map',size:1,arrayBuffer:async()=>new Uint8Array([1]).buffer},'yr',true);await flush();const worker=workers[0],id=worker.sent[0].id;
 worker.onmessage({data:{id,report:{metadata:{sourceSha256:'a',version:'yr'},probabilityRevision:'base',cells:[]},source:{cells:[],rules:{},map:{},version:'yr'},search:new ArrayBuffer(0)}});const url=await first;
 const stale=ctx.CrateMapPlatform.simulate(url,{placements:[1]}).catch(e=>e);await flush();const old=worker.sent.at(-1).id;ctx.CrateLivePlatform.cancel();assert.equal((await stale).name,'AbortError');assert(!worker.terminated);
 const latest=ctx.CrateMapPlatform.simulate(url,{placements:[2]});await flush();const current=worker.sent.at(-1).id;assert.equal(workers.length,1,'Cancellation keeps the warm worker');assert(worker.sent.some(v=>v.cancel===old));
 worker.onmessage({data:{id:old,error:'obsolete'}});assert(ctx.CrateLivePlatform.busy,'Old responses cannot clear the current task');
 worker.onmessage({data:{id:current,report:{metadata:{sourceSha256:'a',version:'yr'},probabilityRevision:'latest',cells:[]},search:new ArrayBuffer(0)}});await latest;assert(!ctx.CrateLivePlatform.busy);ctx.CrateMapPlatform.dispose();assert(worker.terminated);
 console.log('PASS Toy coalesced analysis: single active/latest target, warm-cache retention, cancelled queued jobs, stale responses and final disposal');
})().catch(error=>{console.error(error);process.exitCode=1;});
