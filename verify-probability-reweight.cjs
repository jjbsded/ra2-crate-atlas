'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),D=require('./probability-display.js');
(async()=>{
 // Filters use the value printed at one decimal. Keep the exact numerator intact.
 const base=10n**500n,coefficients=[base,1n];
 for(const [thousandths,display] of [[0,0],[49,0],[50,.1],[1049,1],[1050,1.1],[1051,1.1]]){
  const numerator=base*BigInt(thousandths)/1000n,cell={terms:[[1,String(numerator)]]};
  const view=D.map({cells:[cell],probability:{exact:{denominator:String(base*2n),coefficients:coefficients.map((v,i)=>({n:i+1,r:0,numerator:String(v)}))}}});
  assert.equal(view.get(cell).numerator,numerator);
  for(const minimum of [0,1e-7,.1,1,1.1])assert.equal(view.meetsThreshold(cell,minimum),display>=minimum);
  assert.equal(view.meetsThreshold({virtual:true},.1),false);
 }
 const prob={exact:{denominator:'100000',coefficients:[{n:1,r:0,numerator:'1'}]}};
 let previous;
 for(let block=0;block<5;block++){
  const cells=Array.from({length:2000},(_,i)=>({terms:[[0,1+block*2000+i]]}));
  const view=D.map({cells,probability:prob},previous);
  assert.equal(view.get(cells[0]).numerator,BigInt(1+block*2000));
  assert(view._shared.size<=4096&&view._numerators.size<=4096);
  previous=view;
 }
 const fixtures=JSON.parse(fs.readFileSync('output/finite-retry-qa/fixtures.json'));
 for(const t of fixtures){
  const cells=Object.values(t.result.cells).map(c=>({...c,probability:0,multiplier:0})),original=structuredClone(cells);
  assert.deepEqual(await D.reweightAsync(cells,t.result),D.reweight(cells,t.result));assert.deepEqual(cells,original);
 }
 const p=fixtures[0].result,cell=Object.values(p.cells)[0],many=Array.from({length:20000},(_,i)=>({...cell,x:i,probability:-1}));
 let yields=0,clock=0;
 const value=await D.reweightAsync(many,p,{now:()=>++clock,yieldToUI:async()=>{yields++;}});
 assert(yields>10);assert.deepEqual(value,D.reweight(many,p));
 yields=0;clock=0;
 const cancelled=await D.reweightAsync(many,p,{valid:()=>yields<2,now:()=>++clock,yieldToUI:async()=>{yields++;}});
 assert.equal(cancelled,null);assert.equal(yields,2);assert(many.every(c=>c.probability===-1));
 assert.equal(await D.reweightAsync(many,p,{valid:()=>false}),null);
 const report={cells:many,probability:p},sync=D.map(report),asyncReport={cells:many,probability:p};yields=0;clock=0;
 const asynchronous=await D.mapAsync(asyncReport,{now:()=>++clock,yieldToUI:async()=>{yields++;}});
 assert(yields>10);assert.equal(D.map(asyncReport),asynchronous,'A prepared report is reused at commit');
 for(const c of many)assert.deepEqual(asynchronous.get(c),sync.get(c));
 assert.equal(asynchronous.maxMultiplier,sync.maxMultiplier);assert.deepEqual(asynchronous.metadata,sync.metadata);
 const updated={...asyncReport,cells:asyncReport.cells.map((c,i)=>i<1000?{...c,terms:[]}:c)},changed=updated.cells.slice(0,1000),expected=D.map(updated);
 const partial={...updated},maximum=updated.cells.reduce((max,c)=>expected.get(c).numerator>max?expected.get(c).numerator:max,0n);
 const rescanned=await D.mapAsync({...updated},{previous:asynchronous,changed});
 assert.equal(rescanned.maxMultiplier,expected.maxMultiplier);
 const emptied={...updated,cells:updated.cells.map(c=>({...c,terms:[]}))};
 assert.equal((await D.mapAsync(emptied,{previous:asynchronous,changed:emptied.cells})).maxMultiplier,0);
 const reused=await D.mapAsync(partial,{previous:asynchronous,changed,maximumNumerator:String(maximum)});
 assert.equal(reused._coeff,asynchronous._coeff);assert.equal(reused.maxMultiplier,expected.maxMultiplier);for(const c of updated.cells)assert.deepEqual(reused.get(c),expected.get(c));
 yields=0;clock=0;
 assert.equal(await D.mapAsync({cells:many,probability:p},{valid:()=>yields<2,now:()=>++clock,yieldToUI:async()=>{yields++;}}),null);
 assert.equal(yields,2);
 console.log('PASS cooperative probability reweight: 40 exact fixtures, 20,000 cells, immutable inputs, scheduling yields and cancellation');
})().catch(e=>{console.error(e);process.exitCode=1;});
