'use strict';
const assert=require('node:assert/strict'),S=require('./toy-live/analysis-source.js');
const cache=S.create(),a={cells:[1],map:{a:1}},b={cells:[2],map:{b:2}},data={analysisSourceKey:1,version:'yr'};
assert.equal(cache.input({...data,bytes:new Uint8Array(3).buffer}),null);
cache.output(data,{source:a});assert.equal(cache.input(data),a);
const prepared=cache.input({...data,sourceContext:{simulationAssets:{tree:'TREE16'},allowOre:{road:false}}});
assert.equal(prepared.simulationAssets.tree,'TREE16');assert.equal(prepared.allowOre.road,false);
assert.equal(cache.input(data),prepared);assert.equal(a.simulationAssets,undefined,'Asset refresh cannot mutate the received baseline');
const reply={source:b,report:{ready:true}};cache.output({...data,omitSource:true},reply);
assert.equal(reply.source,undefined);assert.equal(cache.input(data),b);assert.deepEqual(reply.report,{ready:true});
assert.throws(()=>cache.input({...data,version:'ra2'}),/cache miss/);
assert.throws(()=>cache.input({...data,analysisSourceKey:2}),/cache miss/);
assert.equal(cache.input({...data,analysisSourceKey:2,source:a}),a);
assert.throws(()=>cache.input(data),/cache miss/);
assert.equal(cache.input({source:b}),b,'Legacy messages remain independent');
cache.output({}, {source:b});assert.equal(cache.input({...data,analysisSourceKey:2}),a);
console.log('PASS Toy analysis source: raw imports, repeated revisions, omitted replies, source/version replacement and legacy requests');

async function interruptedTransfer(){
 const fs=require('node:fs'),vm=require('node:vm'),sent=[],report={metadata:{sourceSha256:'a',version:'yr',filename:'a.map'},cells:[]};
 const platform={async readJSON(url){if(url.includes('simulation/'))return {map:{},rules:{}};if(url.includes('stock-'))return {art:{},rules:{}};return report;}};
 const transfer={receive:(_,data)=>data,async postSource(post,data){sent.push(!!data.source);if(sent.length===1)throw Error('interrupted');post(data);}};
 class Worker extends EventTarget{postMessage(data){queueMicrotask(()=>this.onmessage({data:{id:data.id,report}}));}}
 const ctx=vm.createContext({CrateMapPlatform:platform,CrateLiveReportTransfer:transfer,CrateWebConfig:{},document:{baseURI:'http://localhost/'},URL,Worker,Event,dispatchEvent(){}});
 vm.runInContext(fs.readFileSync(require.resolve('./toy-live/platform.js'),'utf8'),ctx);
 const simulate=()=>platform.simulate('/maps/test',{},null,true);
 await assert.rejects(simulate(),/interrupted/);await simulate();await simulate();
 assert.deepEqual(sent,[true,true,false],'Only a confirmed source may be reused by the worker');
 console.log('PASS interrupted source transfer, retry with source, confirmed reuse');
}
async function mapLifetime(){
 const fs=require('node:fs'),vm=require('node:vm'),platform={},base='http://localhost/',events=[];
 class Worker extends EventTarget{
  postMessage(job){
   const hash=job.source?.sourceSha256||job.filename;
   const metadata={sourceSha256:hash,version:'yr',filename:hash};
   queueMicrotask(()=>this.onmessage({data:{id:job.id,source:{sourceSha256:hash},report:{metadata},search:new Uint8Array(1)}}));
  }
  terminate(){events.push('terminated');}
 }
 const ctx=vm.createContext({CrateMapPlatform:platform,CrateLiveReportTransfer:{receive:(_,d)=>d,postSource:async(post,data)=>post(data)},CrateWebConfig:{},document:{baseURI:base},URL,Worker,Event,DOMException,dispatchEvent(){}});
 vm.runInContext(fs.readFileSync(require.resolve('./toy-live/platform.js'),'utf8'),ctx);
 const upload=name=>platform.upload({name,size:1,arrayBuffer:async()=>new ArrayBuffer(1)},'yr',true);
 const a=await upload('a.yrm'),meta=(await platform.readJSON(a)).metadata;platform.mapCommitted(meta);
 const clear=await platform.minerals(a,false);
 for(let i=0;i<12;i++)await platform.simulate(a,{i},null,true);
 assert.equal((await platform.readJSON(a)).metadata.sourceSha256,'a.yrm');
 assert.equal(await platform.minerals(a,false),clear);
 const b=await upload('b.yrm');
 assert.equal((await platform.readJSON(a)).metadata.sourceSha256,'a.yrm','Old map remains usable while its successor is preparing');
 platform.mapCommitted((await platform.readJSON(b)).metadata);
 await assert.rejects(platform.readJSON(a));await assert.rejects(platform.readJSON(clear));
 assert.equal((await platform.readJSON(b)).metadata.sourceSha256,'b.yrm');
 platform.mapCommitted({sourceSha256:'stock',version:'yr'});await assert.rejects(platform.readJSON(b));assert(events.length);
}
async function concurrentSources(){
 const fs=require('node:fs'),vm=require('node:vm'),resolvers=[];
 let reads=0;
 const platform={readJSON:async url=>{
  if(url.includes('simulation/'))return {map:{},rules:{}};
  if(url.includes('stock-'))return {art:{},rules:{}};
  reads++;await new Promise(resolve=>resolvers.push(resolve));
  return {metadata:{sourceSha256:'mapA',version:'yr'},cells:[]};
 }};
 const ctx=vm.createContext({CrateMapPlatform:platform,document:{baseURI:'http://localhost/'},URL,DOMException});
 vm.runInContext(fs.readFileSync(require.resolve('./toy-live/platform.js'),'utf8'),ctx);
 const a=platform.simulationSource('/a.json'),b=platform.simulationSource('/a.json');
 assert.equal(reads,1);platform.mapCommitted({sourceSha256:'mapB',version:'yr'});resolvers.shift()();
 assert.equal(await a,await b);
 const fresh=platform.simulationSource('/a.json');assert.equal(reads,2,'Late completion did not repopulate the old-map cache');
 resolvers.shift()();await fresh;
}
async function workerRecovery(){
 const fs=require('node:fs'),vm=require('node:vm'),instances=[],platform={};
 class Worker extends EventTarget{
  constructor(){super();instances.push(this);}
  postMessage(job){this.job=job;}
  terminate(){this.terminated=true;}
 }
 const ctx=vm.createContext({CrateMapPlatform:platform,CrateLiveReportTransfer:{receive:(_,data)=>data,postSource:async(post,data)=>post(data)},CrateWebConfig:{},document:{baseURI:'http://localhost/'},URL,Worker,DOMException,Event,dispatchEvent(){}});
 vm.runInContext(fs.readFileSync(require.resolve('./toy-live/platform.js'),'utf8'),ctx);
 const upload=()=>platform.upload({name:'a.map',size:1,arrayBuffer:async()=>new ArrayBuffer(1)},'yr',true);
 const first=upload();await new Promise(setImmediate);
 const old=instances[0];old.dispatchEvent(new Event('messageerror'));
 await assert.rejects(first,/Analysis worker failed/);assert(old.terminated);
 const retry=upload();await new Promise(setImmediate);
 const current=instances[1];old.onerror({});
 assert(!current.terminated);
 current.onmessage({data:{id:current.job.id,source:{sourceSha256:'a'},report:{metadata:{sourceSha256:'a',version:'yr'}}}});
 const url=await retry,state={prepared:{url},data:{cells:[],metadata:{}}};
 const navigation=platform.regionNavigation(state);await new Promise(setImmediate);
 const nav=instances[2];nav.dispatchEvent(new Event('messageerror'));
 await assert.rejects(navigation,/Navigation worker failed/);assert(nav.terminated);
 Worker.prototype.postMessage=()=>{throw Error('clone failed');};
 await assert.rejects(platform.regionNavigation(state),/clone failed/);assert(instances[3].terminated);
}
Promise.all([interruptedTransfer(),mapLifetime(),concurrentSources(),workerRecovery()]).then(()=>console.log('PASS map commit, failed preparation retention, both mineral layouts and worker eviction')).catch(error=>{console.error(error);process.exitCode=1;});
