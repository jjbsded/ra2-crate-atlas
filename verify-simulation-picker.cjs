/* Exercise Move and eyedropper hit testing with the real occupancy model. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const M=require('./simulation-model.js'),source=require('./output/simulation-20261104/source.json');
const js=fs.readFileSync('simulation-ui.js','utf8');
const start=js.indexOf('  function moveHit('),end=js.indexOf('  function selectableMove(',start);
assert(start>=0&&end>start);
const view={x:31,y:47,scale:1,lookup:new Map()};
for(const c of source.cells)view.lookup.set(c.x+','+c.y,{...c,px:30*(c.x-c.y),py:15*(c.x+c.y)});
function cell(x,y){return view.lookup.get([x,y].join(','));}
function project(c,dx=0,dy=0){return {x:view.x+(c.px+dx)*view.scale,y:view.y+(c.py+dy)*view.scale};}
function pick(p){
 const u=(p.x-view.x)/view.scale/60,v=(p.y-view.y)/view.scale/30;
 return cell(Math.round(v+u),Math.round(v-u));
}
let model;
const lifecycle={get model(){return model;}};
const hit=vm.runInNewContext(js.slice(start,end)+'\nmoveHit',{getState:()=>view,pick,lifecycle,M:()=>M});
const buildings=source.map.STRUCTURES;
const nativeIds=['STRUCTURES/0','UNITS/0','TERRAIN/28022','STRUCTURES/99','AIRCRAFT/0','INFANTRY/0'];
for(const id of nativeIds){
 model=M.create({...source,map:{...source.map,STRUCTURES:{...buildings,99:'Neutral,GAPOWR,0,27,31,0,None'},AIRCRAFT:{0:'Americans,ORCA,256,34,28,64,None'}}});
 const m=model,original=m.current().objects.find(o=>o.id===id);assert(original,id);
 const initial=m.current(),neighbor=cell(35,30),anchor=cell(36,31);
 const under=initial.occupants.get('35,30')||[];assert.equal(under.length,0);
 function check(o){
  const origin=cell(o.x,o.y),offset=o.category==='INFANTRY'?(M.infantryOffsets[o.placed?o.subcell:[3,4,2].indexOf(+o.fields[5])]||[0,0]):[0,0];
  for(const includeFixed of [false,true]){
   for(const [dx,dy] of o.footprint){
    const c=cell(o.x+dx,o.y+dy);
    assert.equal(hit(project(c,...offset),c,null,includeFixed)?.id,o.id,o.type+' occupied cell');
   }
   if(origin===anchor)assert.equal(hit(project(neighbor),neighbor,null,includeFixed),null,o.type+' outside footprint');
  }
 }
 check(original);
 const clip={x:original.x,y:original.y,items:[original]};
 assert(m.pasteObjects(clip,36,31,null,true));check(m.current().objects.find(o=>o.placed));
 assert.equal(hit(project(anchor),anchor,null,true,initial),null,'Hidden edit must not affect the visible baseline');
 assert(m.undo());const current=m.current().objects.find(o=>o.id===id);assert(m.moveObject(current,36,31,null,true),id);check(m.current().objects.find(o=>o.x===36&&o.y===31));
 const edited=m.plan;model=M.create(m.source);assert(model.import(edited));view.x-=12;view.y+=17;view.scale=1.7;
 check(model.current().objects.find(o=>o.x===36&&o.y===31));
}
// Packed and brush overlays use the overlay index; overlapping units still win.
model=M.create(source);
const ore=model.choices.find(o=>o.ore);assert(ore);
assert(model.place(ore.type,36,31));let c=cell(36,31);
assert.equal(hit(project(c),c,null,true)?.type,ore.type);
let adjacent=cell(35,30);assert.equal(hit(project(adjacent),adjacent,null,true),null);
c=cell(40,30);assert(hit(project(c),c,null,true)?.packed);
const tank=model.current().objects.find(o=>o.id==='UNITS/0');
assert(model.moveObject(tank,36,31,null,true));c=cell(36,31);
assert.equal(hit(project(c),c,null,true)?.id,tank.id,'Unit on ore wins the pick');
const tree=model.current().objects.find(o=>o.tree);
assert(model.pasteObjects({x:tree.x,y:tree.y,items:[tree]},37,32));
assert.equal(hit(project(c),c,null,true)?.id,tank.id,'Neighboring tree cannot intercept the tank cell');
// Deck hits project into the actual bridge cell, and infantry retain their subcells.
const layout=model.current(),bridge=cell(36,32),below=cell(34,30),k='36,32';
layout.cells.set(k,{...layout.cells.get(k),bridge:{kind:'high'}});
for(const category of ['UNITS','INFANTRY']){
 const unit={id:category,type:category==='INFANTRY'?'E2':'MTNK',category,x:36,y:32,onBridge:true,placed:true,subcell:0,footprint:[[0,0]]};
 layout.occupants.set(k,[unit]);const dx=category==='INFANTRY'?-15:0;
 assert.equal(hit(project(bridge,dx,-60),below,null,true,layout),unit);
 if(category==='INFANTRY')assert.equal(hit(project(bridge,13,-60),below,null,true,layout),null);
}
console.log('PASS occupied-cell picking across original, cloned, moved and imported trees, buildings, rubble, vehicles, aircraft and infantry; overlays, bridge decks, subcells, zoom and visible layout');
