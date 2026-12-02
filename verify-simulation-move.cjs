'use strict';
const assert=require('node:assert/strict'),M=require('./simulation-model.js'),source=require('./output/simulation-20261104/source.json');
const originals=JSON.stringify(source.map);
{
 const m=M.create(source);assert(m.place('MTNK',40,32));
 const object=m.current().occupants.get('40,32')[0],target=m.current().objects.find(o=>o.id==='UNITS/0');
 m.beginPlacement();assert(m.appendPlacements(object.type,[target],{object,replacement:'only'}));m.endPlacement();
 assert.equal(m.plan.objects[target.id],'delete');
 assert(M.isFormationUnit(m.current().occupants.get(target.x+','+target.y)[0],'MTNK'));
}
for(const key of ['UNITS/HTNK','INFANTRY/ENGINEER','AIRCRAFT/ORCA','STRUCTURES/CAOILD','TERRAIN/TREE02']){
 const model=M.create(source),target=model.registered.get(key);assert(target,key);
 model.beginPlacement();assert(model.appendPlacements(target.type,[{x:40,y:32}],{object:target}),key);model.endPlacement();
 const item=model.plan.placements[0],next=M.create(source);assert(next.import(model.plan),key);
 assert.equal(item.named,true);assert.equal(M.isFormationUnit(item,item.type),false);
 const map=M.materialize(source,next.plan).map;
 if(item.category==='TERRAIN')assert.equal(map.TERRAIN[32040],item.type);
 else assert.deepEqual(map[item.category][item.id].split(',').slice(0,5),['Neutral',item.type,'256','40','32']);
 assert(model.undo());assert.equal(model.count,0);
}

for(const id of ['STRUCTURES/0','STRUCTURES/1','INFANTRY/0','UNITS/0','UNITS/1','AIRCRAFT/0']){
 const model=M.create(source),before=model.plan,get=()=>model.current().objects.find(o=>o.id===id),o=get();
 assert(model.moveObject(o,40,32),id);const moved=model.plan,m=M.materialize(source,moved);
 const [s,i]=id.split('/'),f=m.map[s][i].split(','),old=source.map[s][i].split(',');
 assert.deepEqual(f.slice(3,5),['40','32']);
 old.forEach((value,n)=>{if(![3,4,...(s==='UNITS'?[11]:[])].includes(n))assert.equal(f[n],value,id+' field '+n);});
 assert(!get().placed);assert(model.changesSince(before).has(o.x+','+o.y));
 const scope={allows:p=>!get().footprint.some(([dx,dy])=>p===(40+dx)+','+(32+dy))};assert(!model.moveObject(get(),37,35,scope)&&scope.skipped);
 assert(model.undo());assert.deepEqual(model.plan,before);assert(model.redo());assert.deepEqual(model.plan,moved);
 assert(model.paint(['40,32'],'magnet'));assert.equal(get(),undefined);assert(model.undo());
 assert(model.paint(['40,32'],'restore'));assert.equal(model.count,0);assert.deepEqual(get(),o);
 assert(M.create(source).import(moved));
}
{
 const model=M.create(source),o=model.current().objects.find(o=>o.id==='STRUCTURES/0');
 assert(model.moveObject(o,o.x+1,o.y),'building can slide across its own foundation');
 assert(model.paint(['27,26'],'normal'));assert(M.materialize(source,model.plan).rubble.has(o.id));
 assert(model.paint(['28,26'],'chrono'));assert(!model.current().objects.some(q=>q.id===o.id));
 assert(model.place('NACNST',40,32));const original=model.plan.placements[0],unit=model.current().objects.find(q=>q.id===original.id);
 assert(model.moveObject(unit,41,32));assert.deepEqual(model.plan.placements[0],{...original,x:41});assert(M.create(source).import(model.plan));
 const bad=structuredClone(model.plan);bad.objects['UNITS/0']={x:34,y:34,onBridge:false};
 assert.throws(()=>model.import(bad),/移动目标无效/);
}
assert.equal(JSON.stringify(source.map),originals);
{
 const m=M.create(source),get=id=>m.current().objects.find(o=>o.id===id),pos=id=>[get(id).x,get(id).y];
 const yard='STRUCTURES/0',power='STRUCTURES/1';
 assert(m.moveObject(get(power),41,32));assert(m.place('MTNK',40,33));
 const tank=m.plan.placements.at(-1).id;
 // One column of the power plant is outside the arriving yard. Its entire
 // foundation must fit back at the source, including that overhanging column.
 assert(m.place('MTNK',28,27));
 const rejected=m.plan;assert(!m.moveCheck(get(yard),40,32).allowed);
 assert(!m.moveObject(get(yard),40,32));assert.deepEqual(m.plan,rejected);assert(m.undo());
 const scope={allows:p=>['26,26','40,32','41,32','40,33','27,26'].includes(p)};
 assert(!m.moveObject(get(yard),40,32,scope)&&scope.skipped);
 const before=m.plan,proposal=m.moveCheck(get(yard),40,32);
 assert(proposal.allowed);assert.deepEqual(new Set(proposal.exchange.map(m=>m.object.id)),new Set([power,tank]));
 assert(m.moveObject(get(yard),40,32));assert.deepEqual(pos(yard),[40,32]);assert.deepEqual(pos(power),[27,26]);assert.deepEqual(pos(tank),[26,27]);
 const after=m.plan;
 assert.deepEqual(M.create(source).normalized(after),after);M.materialize(source,after);
 assert(m.undo());assert.deepEqual(m.plan,before);assert(m.redo());assert.deepEqual(m.plan,after);
 // Moving a single tank onto an off-centre building tile maps that tile to
 // the tank's origin. An obstacle on the return footprint blocks both moves.
 assert(m.moveObject(get('UNITS/0'),41,33));assert.deepEqual(pos(yard),[31,31]);assert.deepEqual(pos('UNITS/0'),[41,33]);
 assert(m.undo());assert(m.moveObject(get('UNITS/0'),41,33,null,true));
 assert.deepEqual(pos(yard),[40,32]);assert(m.plan.objects['UNITS/0'].ignoreObstacles);
}
{
 const m=M.create(source),tank=m.current().objects.find(o=>o.id==='UNITS/0');
 assert(m.place('MTNK',36,31));const placed=m.plan.placements[0],id=placed.id;
 assert(m.moveCheck(tank,36,31).exchange);assert(m.moveObject(tank,36,31));
 assert.deepEqual(m.plan.placements[0],{...placed,x:32,y:32});
 assert(m.moveCheck(m.current().objects.find(o=>o.id===id),40,30).allowed); // A tank can share ore.
 assert(!m.moveCheck(m.current().objects.find(o=>o.id===id),40,30).exchange);
 const packed=m.overlayAt(31,20);
 assert(m.moveObject(packed,32,32));assert.equal(m.overlayAt(32,32).type,packed.type);
 assert.deepEqual([m.plan.placements[0].x,m.plan.placements[0].y],[31,20]);M.materialize(source,m.plan);
 assert(m.undo());assert(m.moveObject(m.current().objects.find(o=>o.id===id),31,20));M.materialize(source,m.plan);
}
{
 const data=structuredClone(source);data.cells.find(c=>c.x===43&&c.y===30).rawLand=2;
 const m=M.create(data),get=id=>m.current().objects.find(o=>o.id===id);
 assert(m.moveObject(get('AIRCRAFT/0'),43,30));const before=m.plan;
 assert(!m.moveObject(get('AIRCRAFT/0'),32,32));assert.deepEqual(m.plan,before,'returning tank requires land');
 const ore=m.overlayAt(40,30),wall=m.overlayAt(31,20);
 assert(m.moveObject(ore,31,20));assert.equal(m.overlayAt(40,30).type,wall.type);
 assert.equal(m.overlayAt(31,20).type,ore.type);M.materialize(data,m.plan);assert(m.undo());
 assert(m.place('MTNK',30,39));const bridge=m.overlayAt(30,40);
 assert(!m.moveObject(bridge,43,30),'a swap must preserve the deck of stationary units');
}
{
 const data=structuredClone(source),row=(x,slot)=>'Russians,E2,256,'+x+',33,'+slot+',Guard,64,None,0,-1,0,0';
 data.map.INFANTRY={0:row(36,3),1:row(38,3),2:row(38,4),3:row(38,2)};
 const m=M.create(data),get=id=>m.current().objects.find(o=>o.id==='INFANTRY/'+id);
 assert(m.moveCheck(get(0),38,33,null,false,'INFANTRY/2').exchange);
 assert(!m.moveCheck(get(0),38,33,null,false,null).allowed);
 assert(m.moveObject(get(0),38,33,null,false,'INFANTRY/2'));
 assert.equal(get(0).fields[5],'4');assert.equal(get(2).x,36);M.materialize(data,m.plan);
}
console.log('PASS unit exchanges, multi-object foundations, illegal return paths, scope, packed overlays, infantry targeting, forced overlap and atomic undo/import.');
{
 const data=structuredClone(source),row=(x,slot)=>'Russians,E2,256,'+x+',33,'+slot+',Guard,64,None,0,-1,0,0';
 data.map.INFANTRY={left:row(36,3),bottom:row(36,4),center:row(36,0),occupied:row(38,3)};
 const m=M.create(data),get=id=>m.current().objects.find(o=>o.id==='INFANTRY/'+id);
 const at=(x,y)=>m.copySelection({x,y},{x,y}),src=at(36,33);
 const paste=(x,ignore,alternate)=>m.pasteCheck(src,x,33,null,ignore,{tryOtherSlots:alternate});
 const slots=result=>Object.fromEntries(result.pieces.map(p=>[p.template.split('/')[1],p.subcell]));
 assert.deepEqual(slots(paste(38,false,false)),{bottom:1,center:3});
 const available=paste(38,false,true);
 assert.deepEqual(slots(available),{left:2,bottom:1,center:3},'Exact matches take priority over alternative slots');
 assert.equal(available.infantryPreview.get(get('left')).subcell,2);
 assert.deepEqual(slots(paste(38,true,false)),{left:0,bottom:1,center:3});
 assert(m.pasteObjects(src,38,33,null,false,null,true));
 const copied=m.plan.placements;assert(copied.every(p=>!p.ignoreObstacles));
 assert.equal(m.current().occupants.get('38,33').length,4);
 assert(M.create(data).import(m.plan));const material=M.materialize(data,m.plan).map.INFANTRY;
 assert.equal(material[copied.find(o=>o.template.endsWith('/center')).id].split(',')[5],'0');
 assert(m.undo());assert(!m.moveObject(get('left'),36,33,null,false,null,0));
 assert(m.moveObject(get('left'),36,33,null,false,null,2));assert.equal(get('left').fields[5],'2');
 assert(m.moveCheck(get('left'),36,33,null,false,null,1).exchange);
 assert(m.moveObject(get('left'),36,33,null,false,null,1));
 assert.equal(get('left').fields[5],'4');assert.equal(get('bottom').fields[5],'2');
 assert(M.create(data).import(m.plan));assert(m.undo());
 assert(m.moveObject(get('left'),38,33,null,false,null,1));assert.equal(get('left').fields[5],'4');
 assert(m.moveObject(get('left'),39,33,null,true,null,3));assert.equal(get('left').fields[5],'0');
 assert(m.moveObject(get('left'),40,33,null,false,null,-1));assert.notEqual(get('left').fields[5],'0');
 assert.equal(M.infantryAimSlot({x:0,y:0},true),3);
 assert.equal(M.infantryAimSlot({x:0,y:-12},false),-1);
 console.log('PASS exact move/drop/swap stations; original centre preserved on region paste, fallback reservation, ignore obstacles, four-slot roundtrip');
}
{
 const m=M.create(source),building=m.current().objects.find(o=>o.id==='STRUCTURES/0');
 const [dx,dy]=building.footprint.at(-1),edge=(building.x+dx)+','+(building.y+dy);
 const scope={allows:p=>p===edge||p===(40+dx)+','+(32+dy)};
 assert(m.inOperationRegion(building,scope));
 assert(m.quick('buildings','chrono',scope));assert(m.plan.objects[building.id]);assert(m.undo());
 assert(m.paint([building.x+','+building.y],'chrono',scope));assert(m.plan.objects[building.id]);assert(m.undo());
 assert(m.moveObject(building,40,32,scope));assert(m.undo());
 const yard=m.choice('NACNST'),[cx,cy]=yard.footprint.at(-1);
 const corner={allows:p=>p===(40+cx)+','+(32+cy)};
 assert(m.place('NACNST',40,32,{scope:corner}));assert(m.quick('buildings','chrono',corner));assert.equal(m.plan.placements.length,0);
 assert(m.undo());assert.equal(m.plan.placements.length,1);
 console.log('PASS partial foundations for picking, brush, shortcut, placement and relocation');
}
{
 const data=structuredClone(source);
 data.map.STRUCTURES.wall='Americans,GAWALL,256,29,20,0,None';
 for(const c of data.cells)if(c.x>=43&&c.x<=46&&c.y>=30&&c.y<=33)c.rawLand=2;
 const model=M.create(data),at=(x,y)=>model.current().cells.get(x+','+y),get=id=>model.current().objects.find(o=>o.id===id);
 const move=(o,x,y,force=false)=>model.moveObject(o,x,y,null,force);
 const roundTrip=()=>{const copy=M.create(data);copy.import(model.plan);assert.deepEqual(copy.plan,model.plan);return M.materialize(data,model.plan);};
 assert(move(model.overlayAt(31,20),33,20));
 assert.deepEqual([30,31,32,33].map(x=>[at(x,20).overlayName,at(x,20).overlayData]),[['GAWALL',0],[null,0],['GAWALL',2],['GAWALL',8]]);
 assert(!move(model.overlayAt(33,20),32,20,true),'each cell owns just one Overlay');
 assert(move(get('STRUCTURES/wall'),34,20));assert.equal(roundTrip().map.STRUCTURES.wall.split(',')[3],'34');
 assert(model.place('GAWALL',39,32));const wall=model.overlayAt(39,32);assert(wall.placed);assert(move(wall,38,32));
 assert(!model.overlayAt(39,32));assert.equal(model.overlayAt(38,32).id,wall.id);
 assert(!move(get('STRUCTURES/0'),43,30));assert(move(get('STRUCTURES/0'),43,30,true));
 assert(!move(get('UNITS/0'),43,30));assert(move(get('UNITS/0'),43,30,true));roundTrip();
 const tank=get('UNITS/0');assert(!model.moveObject(tank,-1,-1,null,true));
 const scope={allows:p=>p!=='42,30'};assert(!model.moveObject(tank,42,30,scope,true)&&scope.skipped);
 assert(model.place('MTNK',37,32));
 assert(move(model.overlayAt(38,32),37,32,true));roundTrip();assert(move(model.overlayAt(37,32),38,32));roundTrip();
 assert(move(model.overlayAt(40,30),37,32)); // Ore permits vehicles on the same cell.
 assert(move(model.overlayAt(33,20),35,25,true));roundTrip();
 assert.equal(at(35,25).overlayName,'GAWALL');assert(model.undo());assert(model.redo());roundTrip();
 const bridge=M.create(source);
 assert(bridge.place('MTNK',30,39));const supported=bridge.plan.placements[0];
 assert(supported.onBridge&&bridge.moveObject(bridge.overlayAt(30,40),39,32));
 assert.deepEqual(M.materialize(source,bridge.plan).map.UNITS[supported.id].split(',').slice(3,5),['30','39']);
 assert(bridge.quick('bridges'));assert.equal(bridge.current().cells.get('39,32').overlay,255);
}
{
 const limit=M.infantryHitDistance,center={fields:[,,,,,0]},left={fields:[,,,,,3]},right={fields:[,,,,,2]},bottom={placed:true,subcell:1};
 assert(Number.isFinite(limit(center,-6,0))&&Number.isFinite(limit(left,-6,0)));
 assert(limit(center,-6,0)<limit(left,-6,0)&&limit(left,-11,0)<limit(center,-11,0));
 assert.equal(limit(left,12,0),Infinity);assert.equal(limit(right,0,-10),Infinity);assert.equal(limit(center,0,-10),Infinity);
 assert(limit(bottom,0,8)<1);assert(limit({...right,onBridge:true},15,-60)===0);
}
console.log('PASS packed/simulated/converted overlays, connected frames, forced overlap/sea/bridge edits, one-slot protection, quarter-diamond infantry hit tests and plan round trips.');
console.log('PASS native and simulated relocation, overlapping foundation, bridge dismount, original fields, rubble, region filtering, atomic history and import validation.');

{
 const m=M.create(source),layout=m.current(),yard=layout.objects.find(o=>o.id==='STRUCTURES/0'),tank=layout.objects.find(o=>o.id==='UNITS/0');
 const clip={x:yard.x,y:yard.y,items:[yard,tank]};
 const x=37,y=30;
 assert(m.place('MTNK',x+1,y+1));
 const before=m.plan,preview=m.pasteCheck(clip,x,y);
 assert(preview.allowed);assert.equal(preview.skipped,1);assert.equal(preview.pieces.length,1);
 assert.equal(preview.cells.length,5);assert.deepEqual(preview.cells.filter(c=>!c.allowed).map(c=>[c.x,c.y]),[[x+1,y+1]]);
 assert(m.pasteObjects(clip,x,y));
 const plan=m.plan,clone=plan.placements.at(-1);
 assert.equal(clone.template,tank.id);assert.deepEqual([clone.x,clone.y],[43,36]);
 assert.deepEqual(m.normalized(plan),plan);
 const out=M.materialize(source,plan);
 assert.deepEqual(out.map.UNITS[clone.id].split(',').slice(0,3),tank.fields.slice(0,3));
 assert(m.undo());assert.deepEqual(m.plan,before);
 assert(!m.pasteObjects({x:yard.x,y:yard.y,items:[yard]},x,y));
 assert.deepEqual(m.plan,before);
 const infantry=layout.objects.find(o=>o.category==='INFANTRY'),stack={x:infantry.x,y:infantry.y,items:[infantry,infantry]};
 assert(m.pasteObjects(stack,40,34));
 assert.equal(m.current().occupants.get('40,34').length,2);
 const crowded=m.pasteCheck(stack,40,34);
 assert.equal(crowded.pieces.length,1);assert.equal(crowded.skipped,1);
 assert.equal(crowded.cells.length,1);assert.equal(crowded.cells[0].allowed,false);
 console.log('PASS partial paste preserves whole buildings, per-cell legality, source records and one-step undo');
}

{
 const s=structuredClone(source);
 s.map.STRUCTURES.ruin='Americans,GAPOWR,0,23,28,64,None';
 s.map.STRUCTURES.lamp='Neutral,NEGLAMP,256,32,35,0,None';
 s.map.INFANTRY['0']=s.map.INFANTRY['0'].replace(/,0$/,',1');
 s.map.INFANTRY.deck='Russians,E2,256,30,39,3,Guard,64,None,0,-1,0,-1';
 const rock=s.cells.find(c=>c.x===32&&c.y===36);
 rock.overlay=Object.values(s.rules.OVERLAYTYPES).indexOf('SROCK01');rock.overlayName='SROCK01';
 const m=M.create(s),get=id=>m.current().objects.find(o=>o.id===id),base=m.plan;
 assert.equal(get('INFANTRY/0').onBridge,false);
 assert.equal(get('INFANTRY/deck').onBridge,true);
 assert.equal(M.infantryHitDistance(get('INFANTRY/0'),0,0),0);
 assert.equal(M.infantryHitDistance(get('INFANTRY/deck'),-15,-60),0);
 const stone=m.overlayAt(32,36);
 assert(m.movable(stone));assert(m.moveObject(stone,37,32,null,true));
 assert.equal(m.overlayAt(37,32).type,stone.type);assert(!m.overlayAt(32,36));
 assert(M.create(s).import(m.plan));assert(m.undo());
 const only=(x,y,category)=>m.copySelection({x,y},{x,y},null,new Set([category])).items.map(o=>o.type);
 assert.deepEqual(only(32,36,'rocks'),['SROCK01']);assert.deepEqual(only(32,36,'buildings'),[]);
 assert.deepEqual(only(23,28,'rubble'),['GAPOWR']);assert.deepEqual(only(22,28,'trees'),['TREE01']);
 assert(!m.paint(['22,28'],'chrono',null,new Set(['units'])));
 assert(m.paint(['22,28'],'chrono',null,new Set(['trees'])));
 assert(!m.paint(['22,28'],'restore',null,new Set(['rocks'])));
 assert(m.paint(['22,28'],'restore',null,new Set(['trees'])));assert.deepEqual(m.plan,base);
 const lamp=get('STRUCTURES/lamp');assert(m.movable(lamp));
 assert(m.moveObject(lamp,37,32));assert(M.create(s).import(m.plan));
 assert(m.changesSince(base,m.plan,true).has('32,33'));assert(!m.changesSince(base).has('32,33'));
 assert(m.undo());assert.deepEqual(m.plan,base);
 const box=m.copySelection({x:22,y:28},{x:23,y:28});
 assert.deepEqual(box.items.map(o=>o.type).sort(),['GAPOWR','TREE01']);
 assert(m.deleteSelection(box));assert(!get('TERRAIN/28022')&&!get('STRUCTURES/ruin'));
 assert(m.undo());assert.deepEqual(m.plan,base);assert(m.redo());
 assert(m.pasteObjects(box,37,32));let projected=M.materialize(s,m.plan);
 assert.equal(projected.map.TERRAIN[32037],'TREE01');
 const ruin=m.plan.placements.find(o=>o.category==='RUBBLE');
 assert.equal(projected.map.STRUCTURES[ruin.id],'Americans,GAPOWR,0,38,32,64,None');
 assert(m.rubbleAt(38,32).some(o=>o.id===ruin.id));assert(!m.overlayAt(38,32));
 assert(m.undo());assert(m.undo());
 assert(m.paint(['26,26'],'normal'));
 const destroyed=m.copySelection({x:27,y:27},{x:27,y:27});
 assert.deepEqual(destroyed.items.map(o=>o.id),['STRUCTURES/0']);
 assert(m.deleteSelection(destroyed));assert(m.pasteObjects(destroyed,38,32));
 assert([...M.materialize(s,m.plan).rubble].some(id=>id.startsWith('STRUCTURES/sim-')));
 const tree=get('TERRAIN/28022');assert(m.moveObject(tree,36,29));assert.equal(M.materialize(s,m.plan).map.TERRAIN[29036],'TREE01');
 console.log('PASS native and demolished rubble, tree cut/paste, movable rocks and lamps, object filters, land and deck infantry');
}
