'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const timers=new Map(),requests=[],painted=[],pending=[];let sequence=0;
const state={data:{rendering:{width:1000,height:800}},image:{width:1000,height:800},objectImage:{width:1000,height:800},lookup:new Map([['5,5',{x:5,y:5,px:400,py:350}]])};
const context={requestAnimationFrame:queueMicrotask,performance,console,AbortController,DOMException,Image:class{constructor(){this.width=this.height=512;}async decode(){}},setTimeout(fn){const id=++sequence;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);},CrateLocalAPI:{json(url,options){return new Promise(resolve=>requests.push({url,options,resolve}));}},CrateMapArtwork:{draw(){}}};vm.createContext(context);vm.runInContext(fs.readFileSync('simulation-visual.js','utf8'),context);
const api=context.CrateSimulationVisual.create({getState:()=>state,getArea:()=>({x:0,y:0,w:800,h:600}),schedule(){},onPaint:p=>painted.push(p),onAppearancePending:v=>pending.push(v)}),model={source:{},changesSince:()=>new Set(['5,5'])};
const tick=()=>{const batch=[...timers.values()];timers.clear();for(const fn of batch)fn();};const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};const reply={box:[220,110,360,400],ground:'ground',objects:'objects'};
(async()=>{api.update(model,'result','color-1',true,{placements:[{id:'one',regionColor:'ff0000'}]},true);tick();assert.equal(requests.length,1);api.update(model,'result','obsolete',true,{placements:[{id:'one',regionColor:'888888'}]},true);api.update(model,'result','color-2',true,{placements:[{id:'one',regionColor:'00ff00'}]},true);tick();assert.equal(requests.length,1,'Native artwork keeps one running request and one replaceable latest target');requests[0].resolve(reply);await flush();assert.equal(painted.length,0,'Superseded art never publishes');tick();assert.equal(requests.length,2);assert.equal(JSON.parse(requests[1].options.body).plan.placements[0].regionColor,'00ff00','Obsolete queued colors are never rendered');requests[1].resolve(reply);await flush();assert.equal(painted.length,1);assert.equal(painted[0].placements[0].regionColor,'00ff00');assert.equal(state.artworkRevision,1);assert.equal(pending.at(-1),false);assert(requests.every(r=>r.url==='/api/maps/simulation-patch'));
 api.update(model,'result','color-3',true,{placements:[{id:'one',regionColor:'0000ff'}]},true);tick();api.cancelAppearance();assert(requests[2].options.signal.aborted);requests[2].resolve(reply);await flush();assert.equal(painted.length,1,'A layout edit cancels older appearance jobs');assert(!api.pending);assert.equal(pending.at(-1),false);
// Two changed cells outside the viewport still belong to the published plan.
 state.x=state.y=0;state.scale=1;state.data.rendering={width:9000,height:3000};
 const positions=[{px:1800,py:700},{px:8000,py:2000}];
 state.lookup=new Map(positions.map((p,i)=>[String(i),p]));
 const distant={changesSince:()=>state.lookup.keys()},target={placements:[{id:'distant'}]};
 const start=requests.length,previous=painted.length,boxes=[];
 api.update(distant,'result','offscreen',false,target);tick();
 for(let i=start;i<requests.length;i++){
  assert.equal(painted.length,previous,'Partial coverage must not publish a complete plan');
  const box=JSON.parse(requests[i].options.body).box;boxes.push(box);
  assert(box[2]*box[3]<=512**2);requests[i].resolve({...reply,box});await flush();
 }
 assert(positions.every(({px,py})=>boxes.some(([x,y,w,h])=>px>=x&&px<x+w&&py>=y&&py<y+h)),'Both offscreen edits must be painted');
 assert.equal(painted.at(-1),target);assert(await api.ready(target));
 api.update(distant,'result','partial',true,{placements:[{id:'interrupted'}]},true);tick();
 const first=requests.at(-1);
 first.resolve({...reply,box:JSON.parse(first.options.body).box});await flush();
 api.cancelAppearance();assert.equal(api.checkpointPlan,null);
 assert.equal(await api.ready(target),false,'A partially overwritten checkpoint cannot be reused after cancellation');
 console.log('PASS cancellation between tiles, distant offscreen edits, complete coverage and color-only endpoints, one native request, replaced queued colors, latest publication and layout-edit cancellation');
})().catch(e=>{console.error(e);process.exitCode=1;});
