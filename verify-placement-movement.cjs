'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),M=require('./simulation-model.js');
const source=JSON.parse(fs.readFileSync('output/simulation-20261104/source.json'));
source.map={...source.map,STRUCTURES:{},UNITS:{},INFANTRY:{},AIRCRAFT:{},TERRAIN:{}};
for(const land of [0,2,6]){
 const s=structuredClone(source);for(const c of s.cells)Object.assign(c,{rawLand:land,tileLand:land,slope:0,level:0,usable:true,overlay:255,overlayData:0,terrain:null,bridge:null,terrainError:false,overlayError:false});
 const m=M.create(s);assert.deepEqual(m.choices.filter(c=>c.category==='UNITS').map(c=>c.type),['MTNK','HYD','YHVR']);assert(!m.choices.some(c=>c.type==='E2'));assert(!m.placement('E2',30,30).allowed);
 for(const[type,allowed]of [['MTNK',land===0],['HYD',land===2],['YHVR',true]]){assert.equal(m.placement(type,30,30).allowed,allowed,`${type} on land ${land}`);assert.equal(m.placement(type,30,30,{ignoreLand:true}).allowed,allowed,'The building switch never changes unit movement');}
 const building=m.choices.find(c=>c.category==='STRUCTURES'&&!c.water).type;assert.equal(m.placement(building,30,30).allowed,land===0);assert(m.placement(building,30,30,{ignoreLand:true}).allowed,'Ignoring building land/water allows clear, water and beach');
 const ship=m.choices.find(c=>c.category==='STRUCTURES'&&c.water).type;assert(m.placement(ship,30,30,{ignoreLand:true}).allowed);
 const type=land===0?'MTNK':land===2?'HYD':'YHVR';assert(m.place(type,30,30));const copy=M.create(s);assert(copy.import(m.plan));assert.deepEqual(copy.plan,m.plan);assert(m.undo());assert(m.redo());
 if(land===0){
  const infantry=m.registered.get('INFANTRY/E2');
  for(const [dx,dy,slot] of [[14,0,2],[-14,0,0],[0,7,1]]){
   assert(m.place('E2',31,30,{object:infantry,infantryAim:{x:dx,y:dy}}));
   assert.equal(m.plan.placements.at(-1).subcell,slot);
  }
  const center={object:infantry,infantryAim:{x:0,y:0},ignoreObstacles:true};
  assert(!m.place('E2',31,30,{...center,ignoreObstacles:false}));
  assert(m.place('E2',31,30,center));assert.equal(m.plan.placements.at(-1).subcell,3);
  const fill={object:infantry,infantryAim:{x:0,y:-9}};
  const left={object:infantry,infantryAim:{x:-15,y:0}};
  assert(m.place('E2',32,30,left));
  assert(!m.place('E2',32,30,left));
  assert.deepEqual(m.placementCheck('E2',32,30,fill).subcells,[1,2]);
  const before=m.plan;
  m.beginPlacement();
  m.appendPlacements('E2',[{x:32,y:30},{x:33,y:30},{x:33,y:30}],fill);
  assert(m.endPlacement());
  assert.deepEqual(m.plan.placements.slice(before.placements.length).map(p=>p.subcell),[1,2,0,1,2]);
  assert(m.undo());assert.deepEqual(m.plan,before);assert(m.redo());
  assert(!m.place('E2',32,30,{...fill,ignoreObstacles:true}));
  assert(m.place('E2',34,30,center));
  assert(m.place('E2',34,30,{...fill,ignoreObstacles:true}));
  assert.deepEqual(m.plan.placements.filter(p=>p.x===34).map(p=>p.subcell),[3,0,1,2]);
  assert.deepEqual(m.placementCheck('E2',35,30,{...fill,infantryAim:{x:0,y:-4}}).subcells,[0,1,2]);
  assert.deepEqual(m.placementCheck('E2',35,30,{...center,infantryAim:{x:0,y:-4}}).subcells,[3]);
  assert.deepEqual(M.create(s).prepare(m.plan).plan.placements,m.plan.placements);
 }
 if(land===2){
  assert(m.place('MTNK',31,30,{ignoreObstacles:true}));
  assert.equal(m.plan.placements.at(-1).ignoreObstacles,true);
  assert(M.create(s).import(m.plan));
 }
 if(land===0){const plan=M.empty(s);plan.placements.push({id:'sim-old-infantry',type:'E2',category:'INFANTRY',x:30,y:30,facing:64,subcell:0,onBridge:false});const legacy=M.create(s);assert(legacy.import(plan));assert.equal(legacy.plan.placements[0].type,'E2');assert(!legacy.place('E2',31,30),'Historical infantry stays visible without permitting new infantry');}
}
console.log('PASS original Track/Float/Hover movement, no new infantry, building-only override, coast construction and plan/history roundtrip');

// Same IDs may also be real map units. Only the three tool presets use stock YR rules.
const mod=structuredClone(source);
for(const c of mod.cells)Object.assign(c,{rawLand:0,tileLand:0,slope:0,usable:true,overlay:255,bridge:null,terrainError:false,overlayError:false});
for(const type of ['MTNK','HYD'])Object.assign(mod.rules[type],{IMAGE:'NONE',IMMUNE:'yes',ISAROCK:'yes',SPEEDTYPE:'Float',MOVEMENTZONE:'Water'});
delete mod.rules.YHVR;
mod.rules.CLEAR.TRACK='0%';
mod.map.UNITS={0:'Neutral,MTNK,256,30,30,64,Guard,None,0,-1,0,0'};
const mixed=M.create(mod),real=mixed.originalObjects.find(o=>o.id==='UNITS/0');
assert(!M.presetUnit(real));assert(!mixed.movable(real));
assert(!mixed.placement('MTNK',31,30,{moving:real}).allowed);
for(const type of ['MTNK','HYD','YHVR'])assert(M.presetLabel(mixed.choice(type),'zh-CN').startsWith('[模拟]'));
assert(mixed.place('MTNK',31,30));assert(mixed.place('YHVR',32,30));
assert(!mixed.placement('HYD',33,30).allowed);
const restored=M.create(mod);restored.import(mixed.plan);
const placed=restored.current().occupants.get('31,30')[0];
assert(M.presetUnit(placed));assert(!placed.immune);assert(restored.movable(placed));
console.log('PASS stock presets, same-ID map units and missing YR definition under overridden rules');
