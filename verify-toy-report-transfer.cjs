'use strict';
const assert=require('node:assert/strict'),T=require('./toy-live/report-transfer.js');
for(const size of [0,1,256,257,24572])for(const includeSource of [false,true]){
 const cells=Array.from({length:size},(_,x)=>({x,y:x%512,terms:[[1,x]],visibleSurface:[[[0,1],[1,0]]]}));
 const value={report:{cells,metadata:{filename:'test.map'}},search:new Uint8Array([3,9,12]).buffer};
 if(includeSource)value.source={cells,rules:{MTNK:{}}};
 const expected=structuredClone({...value,id:7}),messages=[];
 T.send((packet,transfer)=>messages.push(structuredClone(packet,{transfer})),7,value);
 assert.equal(value.search.byteLength,0);const job={};let actual;
 for(const packet of messages){const result=T.receive(job,packet);if(result)actual=result;}
 assert.deepEqual(actual,expected);assert.equal(job.reportTransfer,undefined);
 assert(messages.every(m=>(m.reportCells?.length||m.sourceCells?.length||0)<=256));
}
const legacy={report:{cells:[]}},job={};assert.equal(T.receive(job,legacy),legacy);
{
 const base={probabilityRevision:'base',metadata:{sourceSha256:'map',version:'yr'},cells:Array.from({length:20000},(_,i)=>({x:i%200,y:Math.floor(i/200),terms:[[0,1]]}))};
 const saved=structuredClone(base),changed={...base.cells[777],terms:[[1,3]]},delta={baseRevision:'base',probabilityRevision:'next',sourceSha256:'map',version:'yr',cellCount:20000,cells:[changed]};
 const wire={report:{...base,probabilityRevision:'next',cells:[]},probabilityDelta:delta,search:new Uint8Array([4,8]).buffer},packets=[];
 T.send((data,transfer)=>packets.push(structuredClone(data,{transfer})),9,wire);assert.equal(packets.length,1,'A local edit must not transmit the other 19,999 cells');
 const value=T.receive({baseReport:base},packets[0]);assert.equal(value.report.cells[777],value.probabilityDelta.cells[0]);assert.equal(value.report.cells[778],base.cells[778]);assert.deepEqual(base,saved);
 assert.throws(()=>T.receive({}, {...packets[0],reportDelta:true}),/Invalid report delta base/);
 assert.throws(()=>T.receive({baseReport:base},{...packets[0],reportDelta:true,probabilityDelta:{...delta,cells:[changed,changed]}}),/Invalid report delta cell/);
 assert.throws(()=>T.receive({baseReport:base},{...packets[0],reportDelta:true,probabilityDelta:{...delta,baseRevision:'stale'}}),/Invalid report delta base/);
 const many={...delta,cells:base.cells.slice(0,2000).map(c=>({...c,terms:[]}))},chunked=[];
 T.send((data,transfer)=>chunked.push(structuredClone(data,{transfer})),10,{report:{...base,probabilityRevision:'many'},probabilityDelta:many,search:new ArrayBuffer(0)});
 assert(chunked.length>2);assert(chunked.every(v=>!v.deltaCells||v.deltaCells.length<=256));let complete;const receiving={baseReport:base};for(const message of chunked)complete=T.receive(receiving,message)||complete;
 assert.equal(complete.report.cells[1999].terms.length,0);assert.equal(complete.report.cells[2000],base.cells[2000]);assert(!receiving.deltaTransfer);
}
T.receive(job,{reportHeader:true,report:{cells:[]},cellCount:1,sourceCellCount:0});
assert.throws(()=>T.receive(job,{reportDone:true}),/Incomplete/);
T.receive(job,{reportHeader:true,report:{cells:[]},cellCount:1,sourceCellCount:0});
assert.throws(()=>T.receive(job,{reportCells:[{}],offset:1}),/Invalid/);
console.log('PASS chunked report transfer: empty/large reports, prepared source, order/count validation, exact DTO parity, transferred search and legacy compatibility');
(async()=>{
 const message={id:9,preview:true,source:{cells:Array.from({length:20000},(_,x)=>({x})),rules:{}},plan:{placements:[]}};
 const job={},packets=[];let result,clock=0,yields=0;
 await T.postSource(data=>{packets.push(data);const value=T.receiveSource(job,structuredClone(data));if(value)result=value;},message,{now:()=>++clock,yieldToUI:async()=>{yields++;}});
 assert.deepEqual(result,message);assert(yields>10);assert.equal(job.sourceTransfer,undefined);
 packets.length=0;yields=0;clock=0;
 await T.postSource(data=>packets.push(data),message,{valid:()=>yields<2,now:()=>++clock,yieldToUI:async()=>{yields++;}});
 assert.equal(yields,2);assert(!packets.some(p=>p.sourceDone));assert.equal(message.source.cells.length,20000);
 packets.length=0;await T.postSource(data=>packets.push(data),message,{valid:()=>false});assert.equal(packets.length,0);
 console.log('PASS cooperative source transfer: 20,000 unchanged cells, small message tasks, yields, cancellation and no incomplete publication');
})().catch(error=>{console.error(error);process.exitCode=1;});
