/* Incremental preparation versus independent full search, including cancellation. */
'use strict';
const assert=require('node:assert/strict'),B=require('./buff-expectation.js'),S=require('./toy-live/solver.js');
const finish=steps=>{let p;do{p=steps.next();}while(!p.done);return p.value;};
const gridFor=cells=>{const grid=new Uint8Array(262144);for(const c of cells)grid[c.y*512+c.x]=(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);return grid;};
function report(cells,limit){return {cells,metadata:{size:[0,0,8,8]},probability:S.calculate(S.search(gridFor(cells),15),cells,225,()=>{},limit).probability};}
function snapshot(model){return structuredClone(Object.fromEntries(['raw','counts','radii','offsets','reverse','grid','statuses','terms','terminal','baseWeights','values','hits','prefix','prefixHits'].map(k=>[k,model[k]])));}
const cells=[];for(let y=1;y<=15;y++)for(let x=1;x<=15;x++)if((x*11+y*7)%19)cells.push({x,y,land:x>=12?2:0,candidate:true,track:x<12,float:x>=12,primary:true,status:(x+y)%17===0?'ghost':(x*3+y)%19===0?'retry':'crate'});
let incrementalCount=0;
for(const limit of [3,1000]){
 let data=report(cells,limit),model=finish(B.prepare(data));
 for(let step=0;step<16;step++){
  const at=(step*37+23)%cells.length,nextCells=data.cells.map((c,i)=>i===at?{...c,candidate:step%4!==0,primary:step%3!==0,status:['crate','retry','ghost'][step%3],...(step%5===0?{land:c.land===2?0:2,track:!c.track,float:!c.float}:{})}:c),next=report(nextCells,limit),saved=snapshot(model);
  const interrupted=B.update(model,next);interrupted.next();interrupted.next();interrupted.return();assert.deepEqual(snapshot(model),saved,'Interrupted preparation must not modify the completed model');
  const updated=finish(B.update(model,next)),fresh=finish(B.prepare(next));if(updated.diagnostics.preparation==='incremental')incrementalCount++;
  for(const key of ['raw','counts','radii','offsets','reverse','grid','statuses','terminal','baseWeights','values','hits','prefix','prefixHits'])assert.deepEqual(updated[key],fresh[key],`${limit}/${step} ${key}`);
  assert.deepEqual(updated.terms,fresh.terms,`${limit}/${step} destination terms`);
  for(const [x,y]of [[1,1],[3,4],[6,7],[12,8],[15,15],[0,0],[17,16],[nextCells[at].x,nextCells[at].y]])for(const r of [1,2,3,5])assert(Math.abs(B.value(updated,x,y,r)-B.value(fresh,x,y,r))<1e-10,`${limit}/${step}/${x},${y}/r${r} expectation`);
  assert.deepEqual(snapshot(model),saved,'Completing a new model must retain the previous arrays and terms');model=updated;data=next;
 }
 const reset=report(cells,limit);assert.deepEqual(finish(B.update(model,reset)).values,finish(B.prepare(reset)).values,'Large/reset input retains the full-prepare fallback');
}
assert(incrementalCount>16,'The fixture must exercise the incremental path');
console.log('PASS Buff incremental model: 32 mixed edits, 3/1000 retries, exact ordered searches/terms/prefixes, independent field values, reset and interrupted transaction isolation');

// A UI option can change after the worker has accepted a map edit but before
// its updated model is ready. The UI then sends only the option.
async function verifyInterruptedSwitch(){
 const vm=require('node:vm'),fs=require('node:fs'),codec=require('./buff-source.js');
 let tick=0,acknowledge;const actual=new Map(),errors=[];
 const self={postMessage(msg){
  if(msg.sourceReady&&msg.sourceId===2)acknowledge();
  if(msg.error)errors.push(msg.error);
  if(msg.id===3&&msg.keys)msg.keys.forEach((id,i)=>actual.set(id,msg.numbers[i]));
 }};
 class Channel{constructor(){this.port1={};this.port2={postMessage:()=>setImmediate(()=>this.port1.onmessage())};}}
 const context=vm.createContext({self,performance:{now:()=>tick+=5},MessageChannel:Channel,navigator:{hardwareConcurrency:1},setTimeout});
 const load=file=>vm.runInContext(fs.readFileSync(file.split('?')[0],'utf8'),context,{filename:file});
 context.importScripts=(...files)=>files.forEach(load);load('buff-expectation-worker.js');
 const send=data=>self.onmessage({data:{mapKey:'coast',radius:3,multiplierBasis:'absolute',...data}});
 const first=report(cells,3),next=report(cells.map(c=>({...c,candidate:c.candidate&&c.x!==11})),3);
 await send({id:1,data:finish(codec.pack(first,1)).wire});
 const accepted=new Promise(resolve=>{acknowledge=resolve;});
 const oldRequest=send({id:2,data:finish(codec.pack(next,2)).wire});
 await accepted;await self.onmessage({data:{cancel:true}});
 await Promise.all([oldRequest,send({id:3,sameSurface:true})]);assert.deepEqual(errors,[]);
 const reference=finish(B.prepare({...next,multiplierBasis:'absolute'}));
 for(const c of next.cells){
  const expected=B.value(reference,c.x,c.y,3,c.land===2?'water':'land');
  assert(Math.abs(actual.get(c.y*512+c.x)-expected)<1e-9,'The latest source must finish preparation before reuse');
 }
 console.log('PASS changing coastal eligibility during a map update uses the acknowledged map');
}
verifyInterruptedSwitch().catch(err=>{console.error(err);process.exitCode=1;});
