'use strict';
const assert=require('node:assert/strict'),C=require('./sea-land-connections.js'),S=require('./selection-probability.js'),D=require('./probability-display.js'),R=require('./map-renderer.js'),{createCanvas}=require('@napi-rs/canvas');
global.CrateOccupancyOverlay=require('./occupancy-overlay.js');
const shape=[[[0,-15],[30,0],[0,15],[-30,0]]],rules={CLEAR:{FOOT:'100%'},WATER:{FLOAT:'100%'},ROCK:{FOOT:0},BEACH:{FOOT:'50%'}};
const cell=(x,y,rawLand=0,more={})=>({x,y,rawLand,land:rawLand,level:0,slope:0,terms:[[0,1]],status:'crate',usable:true,terrain:null,higher:[],surface:shape,visibleSurface:shape,px:200+30*(x-y),py:50+15*(x+y),...more});
const report=cells=>({cells,metadata:{size:[0,0,2,2],sourceSha256:'fixture',rulesSha256:'rules',cliffBackImpassability:2},rendering:{origin:[200,50],width:400,height:300,missingSprites:[]},probability:{sampleCount:9,exact:{denominator:'9',coefficients:[{n:1,r:0,numerator:'1'}]}}});
(async()=>{
 let data=report([cell(1,1),cell(2,1,2)]),r=await C.build(data,rules);assert.deepEqual(r.land,[[1,1]]);assert.deepEqual(r.water,[[2,1]]);
 Object.assign(data.cells[0],{occupied:true,wall:true,objects:['IMMUNE_BUILDING','TREE01','HTNK'],overlay:1,land:4});assert.deepEqual((await C.build(data,rules)).land,r.land,'objects and overlay land do not block physical contact');
 data=report([cell(1,1),cell(2,2,2)]);assert.equal((await C.build(data,rules)).land.length,0,'corner-only contact is not a direct shared edge');
 data=report([cell(1,1),cell(2,1,2,{level:1})]);assert.equal((await C.build(data,rules)).land.length,0,'mismatched heights are not directly connected');data.cells[0].slope=1;assert.equal((await C.build(data,rules)).land.length,1,'matching ramp edge reaches water at its height');
 data=report([cell(1,1,6),cell(2,1,2)]);assert.equal((await C.build(data,rules)).land.length,1,'walkable coast uses its terrain movement cost');data.cells[0].higher=[[5,5,4]];assert.equal((await C.build(data,rules)).land.length,0,'cliff-back impassability remains effective');
 data=report([cell(1,1),cell(2,1,2)]);const canvas=createCanvas(500,350),ctx=canvas.getContext('2d'),texts=[],fill=ctx.fillText.bind(ctx);ctx.fillText=(text,...args)=>{texts.push(text);return fill(text,...args);};
 const view={data,cells:data.cells,lookup:new Map(data.cells.map(c=>[c.x+','+c.y,c])),x:0,y:0,scale:1,selected:data.cells[0]},area={x:0,y:0,w:500,h:350},display=D.map(data),options={scene:'off',filter:'all',palette:'warm',opacity:35,heatmap:true,values:true,baselineLayer:false,baselineValues:false,zeroLayer:false,zeroValues:false,players:false};
 R.render(ctx,view,area,display,options);assert(texts.includes('1.0×'),'selected baseline label bypasses the global 1x label switch');assert.equal(texts.filter(t=>t==='1.0×').length,1,'other baseline labels stay hidden');assert(ctx.getImageData(195,75,1,1).data[3]>0,'selected 1x heat bypasses its global switch');
 const zero=cell(3,1,0,{terms:[],status:'retry'});data=report([cell(1,1),zero]);Object.assign(view,{data,cells:data.cells,lookup:new Map(data.cells.map(c=>[c.x+','+c.y,c])),selected:data.cells[0]});texts.length=0;R.render(ctx,view,area,D.map(data),{...options,zeroValues:true,zeroLayer:true});assert(texts.includes('0.0×'),'zero labels are opt-in');
 view.selected=zero;view.outgoing={key:zero.y*512+zero.x,retryHere:true,destinations:[]};texts.length=0;R.render(ctx,view,area,D.map(data),{...options,values:false});assert(texts.includes('0×(重抽)'),'selected retry is explained even with labels off when heat is on');
 const target=data.cells[0],destination={cell:target,key:target.y*512+target.x,transferProbability:1};
 view.outgoing={key:zero.y*512+zero.x,retryHere:false,destinations:[destination]};
 texts.length=0;R.render(ctx,view,area,D.map(data),{...options,zeroValues:true});
 assert.equal(texts.filter(t=>t==='0×(转移)').length,1);
 assert(!texts.includes('0.0×'),'the transfer origin replaces its ordinary zero label');
 assert(texts.includes('(100%)'),'the destination retains its transfer chance');
 view.outgoing.destinations=[{...destination,transferProbability:.13},{cell:zero,key:zero.y*512+zero.x,transferProbability:.87}];
 texts.length=0;R.render(ctx,view,area,D.map(data),options);
 assert(texts.includes('(13%)'));assert(texts.includes('0×(转移)'));assert(texts.includes('(87%)'));
 assert.equal(texts.filter(t=>t==='1.0×').length,1,'outgoing two-line label replaces the normal one');
 // At overview scale the selected label stays above the badge and every destination.
 view.scale=.12;
 for(const [c,outgoing,expected] of [[target,null,'1.0×'],[zero,view.outgoing,'0×(转移)'],[zero,{key:zero.y*512+zero.x,retryHere:true,destinations:[]},'0×(重抽)']]){
  view.selected=c;view.outgoing=outgoing;texts.length=0;
  R.render(ctx,view,area,D.map(data),{...options,threshold:999,values:false,heatmap:false});
  assert(texts.indexOf(expected)>texts.findIndex(t=>t.startsWith('选中 ')));
  assert.equal(texts.filter(t=>t===expected).length,1);
  assert(!texts.includes('(13%)'),'other destinations still follow zoom and visibility');
 }
 texts.length=0;R.render(ctx,view,area,D.map(data),{...options,probabilityMode:'off',values:false,heatmap:false});
 assert(!texts.some(t=>t.includes('×')));
 // Selection stacks are drawn once, after the badge, even at overview scale.
 for(const [mode,extra,lines] of [
  ['buff',{selectedBuffLabels:[{text:'2.25×',color:'#fc4',weight:700}]},['3,1','2.25×']],
  ['units',{selectedBuffLabels:[{text:'1×',color:'#4f6'},{text:'3×',color:'#4f6',lift:60}]},['3,1','1×','3×']],
  ['price',{objectAnnotations:{prices:new Map([['3,1',{cost:0,sale:0,count:2,unsellable:2,unavailableSale:20}]])}},['3,1','Sum:0','Sum:20']]
 ]){
  texts.length=0;
  const result=R.render(ctx,view,area,D.map(data),{...options,...extra,probabilityMode:mode,coords:true,values:false,heatmap:false});
  assert.deepEqual(texts.slice(-lines.length),lines);
  assert.deepEqual(result.selection.rows.map(r=>r.text),lines);
  if(mode==='price')assert.equal(result.selection.rows.at(-1).struck,true);
  const ordered=result.selection.rows.slice().sort((a,b)=>a.y-b.y);
  for(let i=1;i<ordered.length;i++)assert(ordered[i].y-ordered[i-1].y>=ordered[i].size);
 }
 assert.equal(S.active(view,{...options,transfers:false}),null,'outgoing explanations belong only to crate view');
 const lines=[],mock={save(){},restore(){},setLineDash(v){this.dash=v;},stroke(){lines.push([this.lineWidth,this.strokeStyle,this.dash]);}};S.stroke(mock,()=>{},S.defaults);assert.equal(lines.length,2);lines.length=0;S.stroke(mock,()=>{},{...S.defaults,outerEnabled:false,innerDashed:true});assert.deepEqual(lines,[[2,S.defaults.innerColor,[7,5]]]);
 // A large checkerboard supplies thousands of contacts. Building yields and
 // cancels; the viewport painter visits only intersecting spatial buckets.
 const cells=[];for(let y=1;y<=160;y++)for(let x=1;x<=160;x++)cells.push(cell(x,y,(x+y)%2?2:0));data=report(cells);data.metadata.size=[0,0,81,80];let yielded=0;
 r=await C.build(data,rules,{yieldControl:async()=>{yielded++;}});assert.equal(r.land.length,12800);assert.equal(r.water.length,12800);assert(yielded>0);
 const abort=new AbortController();abort.abort();await assert.rejects(C.build(data,rules,{signal:abort.signal}),{name:'AbortError'});
 const state={data,lookup:new Map(cells.map(c=>[c.x+','+c.y,c]))};let loads=0,ready;const controller=C.create({getState:()=>state,loadRules:async()=>{loads++;return rules;},onChange:value=>{if(value)ready=value;}});await controller.setEnabled(true);assert(ready);await controller.refresh();assert.equal(loads,1);state.data={...data,metadata:{...data.metadata}};await controller.refresh();assert.equal(loads,1,'simulation-only reports reuse contact geometry');
 let fills=0;const paint=ctx.fill.bind(ctx);ctx.fill=(...args)=>{fills++;return paint(...args);};controller.paint(ctx,{...state,x:0,y:0,scale:1},area);assert(fills<500,'viewport work does not scan 25,600 contact cells');controller.setEnabled(false);assert.equal(controller.status.indexed,0);
 await controller.setInspecting(true);assert(controller.result);assert.equal(controller.enabled,false,'Reading the coordinate tab does not enable its map layer');assert.equal(loads,1,'Inspecting reuses cached contact geometry');fills=0;controller.paint(ctx,{...state,x:0,y:0,scale:1},area);assert.equal(fills,0);
 const inspected=controller.result;await controller.setEnabled(true);assert.equal(controller.result,inspected);controller.setEnabled(false);assert.equal(controller.result,inspected,'The open tab retains its coordinates when the layer is switched off');controller.setInspecting(false);assert.equal(controller.result,null);
 console.log('PASS selected 1x overrides, opt-in zeros, retry/destination labels, double strokes, coast/ramp/object rules, cancellation and 25,600-contact culling');
})().catch(error=>{console.error(error);process.exitCode=1;});
