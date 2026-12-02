/* Immutable numeric/geometry transport. Live edits send changed slots only. */
(function(root){
 'use strict';
 const SIZE=512,AREA=SIZE*SIZE,id=c=>c.y*SIZE+c.x;
 const reference=root.CrateBuffReference||(typeof require==='function'?require('./buff-reference.js'):null);
 const flags=c=>(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);
 const status=c=>c.status==='crate'?1:c.status==='ghost'?2:0;
 const probability=data=>{const e=data.probability.exact,D=root.CrateProbabilityDisplay||(typeof require==='function'?require('./probability-display.js'):null),n=e.coefficients[0]?.n,base=e.coefficients.reduce((sum,c)=>sum+(c.n===n?BigInt(c.numerator):0n),0n);return {attemptLimit:data.probability.attemptLimit,baselineProbability:D.ratio(base,BigInt(e.denominator)),exact:{coefficients:e.coefficients,denominator:e.denominator}};};
 function* pack(data,sourceId){
  const cameraRect=data.rendering?.cameraRect,inView=new Uint8Array(data.cells.length),passable=new Uint8Array(data.cells.length);
  const headers=new Int32Array(data.cells.length*6),points=[],index=new Int32Array(AREA).fill(-1),grid=new Uint8Array(AREA),statuses=new Uint8Array(AREA),postLand=new Int8Array(AREA).fill(-1),bridges=new Uint8Array(AREA);
  for(let i=0;i<data.cells.length;i++){
   const c=data.cells[i],key=id(c),start=points.length;passable[i]=+reference.passableTerrain(c);inView[i]=+reference.inCamera(c,cameraRect);grid[key]=flags(c);statuses[key]=status(c);postLand[key]=c.postLand??-1;bridges[key]=!!c.bridge;index[key]=i*6;
   for(const ring of c.visibleSurface||c.surface||[]){points.push(ring.length);for(const p of ring)points.push(...p);}
   headers.set([key,c.px,c.py,c.land??-1,start,points.length],i*6);if((i&255)===255)yield;
  }
  return {wire:{id:sourceId,metadata:{size:data.metadata.size},probability:probability(data),packed:{grid,statuses,postLand,bridges},geometry:{headers,points:Float32Array.from(points),inView,passable}},index,count:data.cells.length,cameraRect};
 }
 function* patch(base,data,sourceId,changed){
  if(base.count!==data.cells.length||String(base.cameraRect)!==String(data.rendering?.cameraRect))return null;
  const old=base.wire,delta=[],passage=[],lands=[],openingDelta=[];let passable=old.geometry.passable,grid=old.packed.grid,statuses=old.packed.statuses,headers=old.geometry.headers,postLand=old.packed.postLand,bridges=old.packed.bridges,work=0;
  for(const c of changed){
   const key=id(c),slot=base.index[key];if(slot<0||old.geometry.inView[slot/6]!==+reference.inCamera(c,base.cameraRect))return null;
   const slotIndex=slot/6,open=+reference.passableTerrain(c);
   if(passable[slotIndex]!==open){if(passable===old.geometry.passable)passable=passable.slice();passable[slotIndex]=open;passage.push(slotIndex,open);}
   const g=flags(c),s=status(c);if(grid[key]!==g||statuses[key]!==s){if(grid===old.packed.grid){grid=grid.slice();statuses=statuses.slice();}grid[key]=g;statuses[key]=s;delta.push(key,g,s);}
   if(postLand[key]!== (c.postLand??-1)||bridges[key]!== +!!c.bridge){if(postLand===old.packed.postLand){postLand=postLand.slice();bridges=bridges.slice();}postLand[key]=c.postLand??-1;bridges[key]=!!c.bridge;openingDelta.push(key,c.postLand??-1,+!!c.bridge);}
   if(headers[slot+3]!== (c.land??-1)){if(headers===old.geometry.headers)headers=headers.slice();headers[slot+3]=c.land??-1;lands.push(slot+3,c.land??-1);}
   if((++work&255)===0)yield;
  }
  const p=probability(data),wire={id:sourceId,metadata:old.metadata,probability:p,packed:{grid,statuses,postLand,bridges},geometry:{...old.geometry,headers,passable}};
  const sameProbability=p.attemptLimit===old.probability.attemptLimit&&p.exact.coefficients===old.probability.exact.coefficients;
  return {wire,index:base.index,count:base.count,cameraRect:base.cameraRect,update:{baseId:old.id,id:sourceId,delta:Uint32Array.from(delta),openingDelta:Int32Array.from(openingDelta),passage:Uint32Array.from(passage),lands:Int32Array.from(lands),probability:sameProbability?null:p}};
 }
 function apply(base,update){
  if(!base||base.id!==update.baseId)return null;
  const packed=update.delta.length||update.openingDelta?.length?{...base.packed,grid:base.packed.grid.slice(),statuses:base.packed.statuses.slice()}:base.packed;
  for(let i=0;i<update.delta.length;i+=3){const key=update.delta[i];packed.grid[key]=update.delta[i+1];packed.statuses[key]=update.delta[i+2];}
  if(update.openingDelta?.length){packed.postLand=packed.postLand.slice();packed.bridges=packed.bridges.slice();for(let i=0;i<update.openingDelta.length;i+=3){const id=update.openingDelta[i];packed.postLand[id]=update.openingDelta[i+1];packed.bridges[id]=update.openingDelta[i+2];}}
  const headers=update.lands.length?base.geometry.headers.slice():base.geometry.headers;
  for(let i=0;i<update.lands.length;i+=2)headers[update.lands[i]]=update.lands[i+1];
  const passable=update.passage?.length?base.geometry.passable.slice():base.geometry.passable;
  for(let i=0;i<(update.passage?.length||0);i+=2)passable[update.passage[i]]=update.passage[i+1];
  return {...base,id:update.id,probability:update.probability||base.probability,packed,geometry:{...base.geometry,headers,passable}};
 }
 const api={pack,patch,apply};root.CrateBuffSource=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
