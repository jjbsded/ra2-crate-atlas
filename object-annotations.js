/* Game-style health pips and a shared price index for the map and rankings. */
(function(root){
 'use strict';
 // Stock pips.shp frames 0,1,2,4,16,17,18 and pipbrd.shp frames 0,1,
 // decoded with palette.pal, as in Save2Map's preview_health.py.
 const pipAtlas='iVBORw0KGgoAAAANSUhEUgAAAHAAAAAUCAYAAABVhbkHAAABiklEQVR42u2WPU7DQBBGn6lT+ghwAxfmEDRILoJE6StQcoAUuYAlyiARiQIkrhAkXCKlyBVSpv8o7IXEsbOxXUQ481ajlXe9/nuescEwDMMwDGNopGmqNE3V+QBTxJTO6zVBmvRYnyRSkujsxbUW6cS51lKklkhLJD0V0VKkEycooqtIIcY9XqDy2juvv0cpLdb7RHlFVsVV2xSNoki+jPsVV40JmsXNN7QnrhpJ0u6BLHoKXPasILQUGIahfBno9qljFEVisZVxrr2UMT4scBYjfaA9kS4jPQJT0Gor46oZ+Nb2gfwDgn3pf+NOWpZlQd18rUBgc5fDNbAoJ77K+VUEwCbPgyaBAOPHcuB7d/75tejvPuvP7+Q8lNuXSQLA+3xe9OV41nD9QxC4IzIMQ9brdeAT1yQSYHOVe8U1iQQY3/rFNYkEuBmouBZluHvJGUXRwZJ5jMhDJfMYkUMrmYZhGIZhlH+Vkgb5kQ+C4Dz+OCUpjmMBJ+8dfY811JeyjgsrQlZCrYSekB/YX42dGdomRwAAAABJRU5ErkJggg==';
 const categories=new Set(['STRUCTURES','UNITS','INFANTRY','AIRCRAFT']);
 const integer=(value,fallback=0)=>{
  const v=String(value??'').trim(),hex=/^\$([\da-f]+)$|^([\da-f]+)h$/i.exec(v);
  const n=hex?parseInt(hex[1]||hex[2],16):Number.parseInt(v,10);
  return Number.isFinite(n)?n:fallback;
 };
 const ratio=(value,fallback)=>{
  const v=String(value??'').trim(),n=Number(v.replace(/%$/,''));
  return v&&Number.isFinite(n)?n/(v.endsWith('%')?100:1):fallback;
 };
 const yes=value=>/^(yes|true|1)$/i.test(value);
 const labelsVisible=scale=>30*scale>=26;
 const saleAmount=price=>price.sale+(price.conditionalSale??0);
 function foundation(art){
  const shape=art.FOUNDATION||'1x1',size=/^(\d+)x(\d+)$/i.exec(shape);
  if(size)return {box:[0,0,Math.max(0,+size[1]-1),Math.max(0,+size[2]-1)]};
  if(shape.toUpperCase()!=='CUSTOM')return {box:[0,0,0,0]};
  const points=Object.entries(art).filter(([key])=>/^FOUNDATION\.\d+$/.test(key)).map(([,value])=>value.split(',').map(Number)).filter(p=>p.length===2&&p.every(Number.isInteger));
  if(!points.length)return {box:[0,0,Math.max(0,integer(art['FOUNDATION.X'],1)-1),Math.max(0,integer(art['FOUNDATION.Y'],1)-1)]};
  const box=points.reduce(([l,t,r,b],[x,y])=>[Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)],[Infinity,Infinity,-Infinity,-Infinity]);
  return {box,points};
 }
 function freePriceCell({o,type,x,y},reserved,lookup){
  let best=null;
  const [left,top,right,bottom]=type.box;
  function consider(dx,dy){
   const a=o.x+dx,b=o.y+dy,key=a+','+b;
   if(reserved.has(key)||lookup&&!lookup.has(key))return;
   const distance=(a-x)**2+(b-y)**2,screenY=a+b,screenX=a-b;
   if(!best||distance<best.distance||distance===best.distance&&(screenY<best.screenY||screenY===best.screenY&&screenX<best.screenX))
    best={x:a,y:b,key,distance,screenY,screenX};
  }
  if(type.points)for(const [dx,dy] of type.points)consider(dx,dy);
  else for(let dx=Math.max(left,-o.x);dx<=Math.min(right,511-o.x);dx++)
   for(let dy=Math.max(top,-o.y);dy<=Math.min(bottom,511-o.y);dy++)consider(dx,dy);
  return best;
 }
 function build(objects,source,lookup){
  const types=new Map(),health=[],prices=new Map(),general=source.rules.GENERAL||{},visual=source.rules.AUDIOVISUAL||{};
  const entries=[],mobileCells=new Set(),reserved=new Set();
  const refund=ratio(general.REFUNDPERCENT,.5),yellow=ratio(visual.CONDITIONYELLOW??general.CONDITIONYELLOW,.5),red=ratio(visual.CONDITIONRED??general.CONDITIONRED,.25);
  for(const o of objects){
   if(!categories.has(o.category)||o.isRubble||o.initialRubble)continue;
   const structure=o.category==='STRUCTURES',infantry=o.category==='INFANTRY',key=o.category+'/'+o.type;
   let type=types.get(key);
   if(!type){
    const cfg=source.rules[o.type]||{},image=(cfg.IMAGE||o.type).toUpperCase(),art=source.art[image]||{};
    // The engine's BuildingClass::Unlimbo takes the Overlay placement path
    // for Wall=yes even when the map stores the placement in [Structures].
    const overlayWall=structure&&yes(cfg.WALL);
    const hidden=overlayWall||yes(cfg.INVISIBLEINGAME)||yes(art.INVISIBLEINGAME)||image==='NONE'||image==='<NONE>';
    // A vehicle can still earn its refund through the Grinder with Unsellable=yes.
    const cost=integer(cfg.COST),buildup=art.BUILDUP?.trim();
    const hasBuildup=!!buildup&&!/^(none|<none>)$/i.test(buildup),explicitlyUnsellable=yes(cfg.UNSELLABLE);
    // BuildingClass::CanBeSold requires a buildup, except for Firestorm walls.
    const unsellable=o.category!=='UNITS'&&(explicitlyUnsellable||structure&&!hasBuildup&&!yes(cfg.FIRESTORMWALL));
    const canConditionallySell=structure&&explicitlyUnsellable&&hasBuildup;
    // YR 1.001 TechnoTypeClass::ComputeValue uses nonzero Soylent before
    // the player refund multiplier. Display base values without house modifiers.
    const refundValue=integer(cfg.SOYLENT)||Math.trunc(cost*refund);
    type={cost,sale:unsellable?0:refundValue,unavailableSale:unsellable?refundValue:0,unsellable,canConditionallySell,...(structure?foundation(art):{box:[0,0,0,0]}),height:integer(art.HEIGHT??cfg.HEIGHT,1),delta:integer(art.PIXELSELECTIONBRACKETDELTA??cfg.PIXELSELECTIONBRACKETDELTA),hidden,known:!!source.rules[o.type]};types.set(key,type);
   }
   if(type.hidden)continue;
   const hp=Math.max(0,Math.min(1,o.placed?1:integer(o.fields?.[2],256)/256));
   if(hp>0&&type.known)health.push({x:o.x,y:o.y,structure,infantry,placed:o.placed,onBridge:o.onBridge,subcell:o.placed?[3,4,2][o.subcell]:integer(o.fields?.[5]),hp,type});
   if(hp>0&&!structure){const position=o.x+','+o.y;mobileCells.add(position);reserved.add(position);}
   if(!hp||o.placed||!type.known)continue;
   const [l,t,r,b]=type.box,x=o.x+Math.round((l+r)/2),y=o.y+Math.round((t+b)/2),position=x+','+y;
   reserved.add(position);
   entries.push({o,type,structure,x,y,position});
  }
  for(const entry of entries){
   const {type,structure}=entry;
   let {x,y,position}=entry;
   if(structure&&mobileCells.has(position)){
    const free=freePriceCell(entry,reserved,lookup);
    if(free){({x,y}=free);position=free.key;reserved.add(position);}
   }
   let sum=prices.get(position);
   if(!sum){sum={x,y,cost:0,sale:0,count:0,unsellable:0,unavailableSale:0};prices.set(position,sum);}
   sum.cost+=type.cost;sum.sale+=type.sale;sum.count++;
   if(type.unsellable){sum.unsellable++;sum.unavailableSale+=type.unavailableSale;}
   if(type.canConditionallySell)sum.conditionalSale=(sum.conditionalSale??0)+type.unavailableSale;
  }
  return {health,prices,yellow,red};
 }
 function drawHealth(ctx,view,area,layout,atlas,{scene,damagedOnly=false}){
  if(!atlas?.naturalWidth||!layout||scene==='off')return;
  const zoom=view.scale;
  ctx.save();ctx.imageSmoothingEnabled=false;ctx.translate(view.x,view.y);ctx.scale(zoom,zoom);
  const left=(area.x-view.x)/zoom,right=(area.x+area.w-view.x)/zoom,top=(area.y-view.y)/zoom,bottom=(area.y+area.h-view.y)/zoom;
  for(const o of layout.health){
   if(damagedOnly&&o.hp===1)continue;
   if(scene==='units'&&!o.placed)continue;
   const c=view.lookup.get(o.x+','+o.y);if(!c)continue;
   let x=c.px,y=c.py-(o.onBridge&&c.bridge?.kind==='high'?60:0);
   const color=o.hp<=layout.red?2:o.hp<=layout.yellow?1:0;
   if(o.structure){
    const [,t,,b]=o.type.box,h=b-t+1,count=Math.max(1,Math.floor(h*15/2)),filled=Math.max(1,Math.floor(count*o.hp));
    const xx=x-30*h+4*count+3,yy=y+15*(h-1)-15*o.type.height+4-2*count;
    if(xx+8<left||xx-4*(count-1)-8>right||yy+2*(count-1)+8<top||yy-8>bottom)continue;
    for(let i=0;i<count;i++)ctx.drawImage(atlas,(i<filled?color+1:0)*16,0,16,16,Math.round(xx-4*i)-8,Math.round(yy+2*i)-8,16,16);
   }else{
    if(o.infantry){x+=o.subcell===2?15:o.subcell===3?-15:0;y+=o.subcell===4?7:0;}
    const count=o.infantry?8:17,yy=y+o.type.delta-(o.infantry?25:26);
    if(x+32<left||x-32>right||yy+4<top||yy-4>bottom)continue;
    ctx.drawImage(atlas,o.infantry?36:0,16,36,4,Math.round(x+(o.infantry?11:1))-18,Math.round(yy)-2,36,4);
    for(let i=0;i<Math.max(1,Math.floor(count*o.hp));i++)ctx.drawImage(atlas,(color+4)*16,0,16,16,Math.round(x+(o.infantry?-5:-15)+2*i)-8,Math.round(yy+1)-8,16,16);
   }
  }
  ctx.restore();
 }
 const createAtlas=()=>{const image=new Image();image.src='data:image/png;base64,'+pipAtlas;return image;};
 const api={labelsVisible,saleAmount,build,drawHealth,createAtlas};root.CrateObjectAnnotations=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
