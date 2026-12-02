'use strict';
const assert=require('node:assert/strict'),{nextPosition}=require('./risk-pagination.js'),{rank}=require('./cell-ranking-worker.js');
const order=require('./cell-list-order.js');
for(const [counts,list,index,direction,expected]of [
 [[3],0,undefined,1,{list:0,index:0,boundary:false}],
 [[3],0,undefined,-1,{list:0,index:2,boundary:false}],
 [[3],0,2,1,{list:0,index:0,boundary:true}],
 [[3],0,0,-1,{list:0,index:2,boundary:true}],
 [[3,2],0,2,1,{list:1,index:0,boundary:true}],
 [[3,2],1,0,-1,{list:0,index:2,boundary:true}],
 [[3,2],1,1,1,{list:0,index:0,boundary:true}],
 [[3,2],0,0,-1,{list:1,index:1,boundary:true}],
 [[0,2],0,undefined,1,{list:1,index:0,boundary:true}],
 [[3,0],0,2,1,{list:0,index:0,boundary:true}],
 [[0,0],0,undefined,1,null]
])assert.deepEqual(nextPosition(counts,list,index,direction),expected);
const values=new Float64Array(262144),keys=Uint32Array.from({length:180000},(_,i)=>i+1);
for(const key of keys)values[key]=(key*73)%947;
const started=performance.now(),sorted=rank(keys,values);
for(let i=0;i<sorted.keys.length;i++){
 const key=sorted.keys[i];assert.equal(sorted.positions[key],i+1);
 assert.equal(sorted.keys.length,keys.length);
 if(i){const previous=sorted.keys[i-1];assert(values[previous]>=values[key]);if(values[previous]===values[key])assert(order.visual(previous,key)<=0);}
}
console.log('PASS cyclic list navigation, cross-category boundaries, empty lists, deterministic 180,000-cell worker ranking and reverse indexes',Math.round(performance.now()-started)+'ms');
// Slow worker completion cannot publish an obsolete map or queue every edit.
(async()=>{
 const messages=[];let worker,data={metadata:{},probability:{sampleCount:100},cells:[{x:1,y:1,probability:.1}]},buff={data:null,pending:true,revision:1,values:new Float64Array(262144)};
 global.document={baseURI:'http://localhost/'};global.scheduler={postTask:fn=>new Promise(resolve=>setImmediate(()=>resolve(fn())))};
 global.Worker=class extends EventTarget{constructor(){super();worker=this;}postMessage(message){messages.push(message);}terminate(){}};
 const display={get:c=>({multiplier:c.probability*100})};
 const {create}=require('./cell-rankings.js'),service=create({getState:()=>({data}),getDisplay:()=>display,getBuff:()=>buff,ignoreImpassable:()=>false}),wait=async check=>{for(let i=0;i<100;i++){if(check())return;await new Promise(resolve=>setImmediate(resolve));}throw Error('Ranking task did not settle');};
 const finish=message=>worker.onmessage({data:{id:message.id,...rank(message.keys,message.values,message.screenY,message.originY)}});
 service.setActive('crate');await wait(()=>messages.length===1);
 for(let i=0;i<30;i++){data={metadata:{},probability:{sampleCount:100},cells:[{x:10+i,y:2,probability:.2}]};service.refresh();}
 await new Promise(resolve=>setImmediate(resolve));finish(messages[0]);await wait(()=>messages.length===2);
 assert.equal(service.status.result,null,'Old map sorting must not publish');finish(messages[1]);
 assert.equal(service.status.result.data,data);assert.deepEqual([...service.status.result.keys],[2*512+39]);
 service.setActive(null);service.setActive('crate');await new Promise(resolve=>setImmediate(resolve));assert.equal(messages.length,2,'Toggling the same ranking reuses its cache');
 buff={...buff,data};service.setActive('buff');await new Promise(resolve=>setImmediate(resolve));assert.equal(messages.length,2,'A partial Buff field must not start repeated sorting');
 buff.pending=false;buff.values[999]=2;buff.absoluteValues=new Float64Array(262144);buff.absoluteValues[999]=4;buff.absoluteValues[998]=3.999;service.refresh();await wait(()=>messages.length===3);finish(messages[2]);assert.deepEqual([...service.status.result.keys],[999]);assert.equal(service.status.pending,false);
 buff={...buff,pending:true};service.refresh();assert.equal(service.status.result,null);assert(service.status.pending);
 buff={...buff,pending:false,error:'interrupted'};service.refresh();assert.equal(service.status.error,'interrupted');assert(!service.status.pending);
 buff={...buff,error:null,revision:2};service.refresh();await wait(()=>messages.length===4);
 const obsolete=worker;data={metadata:{},probability:{sampleCount:100},cells:[{x:10,y:1,probability:.7}]};service.setActive('crate');
 await new Promise(resolve=>setImmediate(()=>setImmediate(resolve)));
 obsolete.onerror({message:'old ranking failed'});await wait(()=>messages.length===5);
 assert.notEqual(worker,obsolete);assert.equal(service.status.error,null);
 obsolete.onmessage({data:{id:messages[3].id,error:'late response'}});finish(messages[4]);assert.equal(service.status.result.keys[0],522);
 data={...data};service.refresh();await wait(()=>messages.length===6);worker.dispatchEvent(new Event('messageerror'));assert(service.status.error);assert(!service.status.pending);
 service.setActive('crate',true);await wait(()=>messages.length===7);finish(messages[6]);assert.equal(service.status.result.keys[0],522);
 const low=10+512*10,right=11+512*9,high=3+512*3,numbers=new Float64Array(262144),height=new Float32Array(262144);height.fill(NaN);
 numbers[low]=15.11;numbers[right]=15.14;numbers[high]=15.12;height[high]=20;
 numbers[1]=0;numbers[2]=.9;numbers[3]=1;numbers[4]=1.004;numbers[5]=1.006;
 const rounded=rank(Uint32Array.from([right,low,high,1,2,3,4,5]),numbers,height);
 assert.deepEqual([...rounded.keys],[high,low,right,5,3,4,2,1]);assert.equal(rounded.values[low],15.1);assert.equal(order.amount(rounded.values[low]),'15.1×');assert.equal(order.amount(rounded.values[5]),'1.01×');
 const items=[[11,9],[10,10],[3,3]],snapshot=JSON.stringify(items),lookup=new Map(items.map(([x,y])=>[x+','+y,{py:x===3?20:300}]));
 const coordinates=await order.coordinates(items,lookup);assert.deepEqual([...coordinates.keys],[high,low,right]);assert.equal(JSON.stringify(items),snapshot,'Sorting must not mutate report coordinate arrays');
 const cancelled=await order.coordinates(items,lookup,{valid:()=>false});assert.equal(cancelled,null);
 console.log('PASS displayed-precision ties, independent absolute cutoff, projected-height/left-to-right order and cancellable geographic lists');
 console.log('PASS latest-only map/radius ownership, cancelled sorting preparation, pending Buff reuse and cached tab switching');
})().catch(error=>{console.error(error);process.exitCode=1;});
