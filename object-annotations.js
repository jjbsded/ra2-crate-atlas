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
 const lampTypes=new WeakMap();
 const bulb={x:-9,y:-19,width:18,height:24};
 function lampNumber(raw,fallback){
  const token=String(raw??'').split(';',1)[0],value=parseFloat(token);
  return Number.isFinite(value)?value*(token.includes('%')?.01:1):fallback;
 }
 function lampMarker(source,kind){
  const cfg=source.rules[kind];
  if(!cfg||cfg.LIGHTINTENSITY==null)return null;
  let types=lampTypes.get(source);
  if(!types){types=new Map();lampTypes.set(source,types);}
  if(types.has(kind))return types.get(kind);
  const image=(cfg.IMAGE||kind).trim().toUpperCase();
  const hidden=yes(cfg.INVISIBLEINGAME)||yes(source.art?.[image]?.INVISIBLEINGAME)||image==='NONE'||image==='<NONE>';
  let marker=null;
  if(hidden&&!yes(cfg.WALL)){
   const channels=['LIGHTREDTINT','LIGHTGREENTINT','LIGHTBLUETINT'].map(k=>lampNumber(cfg[k],1));
   // Signed tints remove a channel. Fit their relative strengths into display RGB.
   const low=Math.min(0,...channels),span=Math.max(...channels)-low;
   const rgb=channels.map(c=>span?Math.round(255*(c-low)/span):255);
   marker={color:'rgb('+rgb.join(',')+')'};
  }
  types.set(kind,marker);
  return marker;
 }
 function lampSprite(marker){
  if(marker.sprite)return marker.sprite;
  const image=document.createElement('canvas');image.width=bulb.width;image.height=bulb.height;
  const g=image.getContext('2d');
  g.lineWidth=1.6;g.strokeStyle='#17222c';g.lineJoin='round';
  g.beginPath();g.moveTo(5.5,16);g.bezierCurveTo(5.5,14,1.5,12,1.5,8.3);
  g.bezierCurveTo(1.5,-1.2,16.5,-1.2,16.5,8.3);g.bezierCurveTo(16.5,12,12.5,14,12.5,16);
  g.closePath();g.fillStyle=marker.color;g.fill();g.stroke();
  g.beginPath();g.moveTo(4.3,7.6);g.quadraticCurveTo(4.6,4.7,7.4,4.2);
  g.strokeStyle='rgba(255,255,255,.85)';g.lineCap='round';g.stroke();
  g.beginPath();g.moveTo(5.5,16);g.lineTo(12.5,16);g.lineTo(12,20);g.lineTo(10,22);g.lineTo(8,22);g.lineTo(6,20);
  g.closePath();g.fillStyle='#b4c2c8';g.fill();g.strokeStyle='#17222c';g.stroke();
  g.beginPath();g.moveTo(6.5,18.5);g.lineTo(11.5,18.5);g.lineWidth=1;g.stroke();
  return marker.sprite={image,x:bulb.x,y:bulb.y};
 }
 function drawLamps(ctx,view,area,layout){
  for(const lamp of layout?.lamps||[]){
   const cell=view.lookup.get(lamp.x+','+lamp.y);if(!cell||cell.visible===false)continue;
   const s=view.scale,x=view.x+(cell.px+bulb.x)*s,y=view.y+(cell.py+bulb.y)*s;
   if(x+bulb.width*s<area.x||x>area.x+area.w||y+bulb.height*s<area.y||y>area.y+area.h)continue;
   ctx.drawImage(lampSprite(lamp.marker).image,x,y,bulb.width*s,bulb.height*s);
  }
 }
 // Toy has no mounted game directory. These two sheets contain the original
 // pips.shp frames, including their transparent canvas, decoded with palette.pal.
 const stockRankSheets={"ra2":{"images":["data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAL4AAAAPCAYAAABa4nVNAAAFmElEQVR42u2ZP0gjeRTHvwMWFiks5mCLC+QgCwoKezALY7HFFVvsQoo9iGAghYGxCCgYOIsrtkhxhYIHu2BhIFcIETKgRcCUKRMwkIUIChkwkAUDGdjApbjuXTHz+82fzL9TEffMA2F+zGPGeb/Pe7/vewGeuSmKQqlUigBQkF9MkigmSRT2vIoMqsgI9Usmk5RMJkP9FIAUhD8vsbxBieUNeuz4EZWJrkCY2fcFvQl8IPwxSSIQCE0Ewl+RQURlovNg+JPJJBERVavVQPgVgCgL6oXAn1jeoLeHt5RMdx4Nfga8++972fu5Gf4R7c+IfvUccBnupqoqVFUN9dOOgasIr71pDDG+7SD2SNDjOgfcwPrWZQA/AXQFEpYgPPXtFDCr+jQcDlGr1QJjwir9pN0WwqQOAGRawbFllV7TNCFM6gBAKWSvWKXvX/7l65dOpwkABoMBNE2Drut32n+6AsEMl7Br/F+0Z1b7ZUB4/x1ypSgKmRIg2A5AOAg/2mgPxIMSYN1ul7rdbvjz0mkicwOD7LxHdN4jivCdXOp4yp1EgpBIcKnD1y7bWgBtLVhSh63dfqIokiiKXOqwtdtPBki2SR22dvvNixLNixKXOmztBz4BdLQIz3dGBt+2n26NH2Wvn5TUYbCXSiXBa+0AHgB2rDgAAArOLOfBWCybTjmyVwg78CYQjvXKyorgBt7UCI61oKqCG3gAaA4mjvX7l8JUFSqVSvy6VqshlUr56Ii+dX3SB9YTnm6fvpWt6wqwnfF+3Gg04teHh4fI5/Oefs2sdX0MIOuziW+K/LTCj7+U8LWh+FZ6R3LJMsXjcaiuGIbKhF0IXO5c5xz77StzCIQMgJPg04CoTNjPTXEy5ZcFbR6Hn4S+4PsBPpUASyYkO64n2BIgVpHw91obduC5/WYlwMkpsFLqwg68rSLyBFAUBc14HHbgbSKZJ8CmquJDz8gLBjyHx5YAmfQ+xl92n6W8q9rip1wDCnRA1/GDpj2Oxm9FfLiZSKF2fM+Kf3Z2Bl3XhaCKL4oixToSJp/bVpPHgGfxvDAL4imw/hHAfs4BvPuDFEVBoVDA0tKSA3hd1wEAxWIRALCpqtgFkEynnQlgrmvmOpPex+vNLHbevnAAvxo32r1CWcO9Glv2vc0Av/2c9b0BDe7a2hqq1Spvcv2sdgykzDIf1OB2KnX8nHkHABjfdjx9SosW9OzaCHgA3PWct16/zsFT41+aCeBlq9Eqc9TGWLhnfyrYNK2fxCGzuQMATDJtYNUGgAl8rGfcP5ozKv76R3gCcHJqSgHIBpCFAgDwBGDAs2N5pWWUil3WFLqAZ4e8+moPAPB60yCFJQADflg/M8CwVXxFUYjJnVQq5d/gJhKEm75RtdYTQL/vGfStBdCnb2WgnsN2Bvg89t4cURRpNBpBVVXk83nfJlMGqJk1JjtZo2h6+s2LEr0p1nDTGOJrQ8E/urMBl2WZNLOyj3QdpUXgd906ae3v59XcIfWcDSvtgTjwpj8D1n7vqWt8B+DsBHAnxKRtAB2DRKgYNyYv2xx4Nu3gsrZoNTnrv1rAW9MOA+iDgwPuF4/HOfCtVktwnZBc46dswHON98VIjYsjc6pyBLx498ET+Oc26WKxlGWZoOuewIdKmHMQg/9OGv8Jz/EFMxhssuH5AQzwmCRRrCf5jvcY4BUZdHLqP96zb8pgMODrqaOanUgA1QLGewzwhVd7NKyfPZym/y9zfESb40cxLaKW7VTqoT7xeNzQ9HqAvo4gYf4Pc/y5u1a8sHm2OwGiVqUwi9rFP3gTexHR7xIPCv5V1I0c16O8Mzgmtemp29Sc/q4af/bLLZ7a7xYYDofhjs1EpOdt/xHtvY1GI5JfxMdhPLy5dyyCtLnjXtQEweyX26dsNIvJzGY2s2dh/wKVZDCpSI12oAAAAABJRU5ErkJggg=="],"w":10,"h":15,"count":19,"first":13},"yr":{"images":["data:image/png;base64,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"],"w":16,"h":16,"count":21,"first":14}};
 function rankSprite(source,kind,rank){
  if(source.insignia){
   const index=source.insignia.byType[kind]?.[rank];
   return index==null?null:{index};
  }
  const stock=stockRankSheets[source.version];if(!stock)return null;
  const cfg=source.rules[kind]||{},level=rank===2?'ELITE':'VETERAN';
  const file=(cfg['INSIGNIA.'+level]||cfg.INSIGNIA||'').toLowerCase();
  if(file&&!/^pips(?:\.shp)?$/.test(file))return null;
  const explicit=integer(cfg['INSIGNIAFRAME.'+level]??cfg.INSIGNIAFRAME,-1);
  const list=integer(cfg.INSIGNIAFRAMES?.split(',')[rank],-1);
  const frame=explicit>=0?explicit:list>=0?list:file?0:stock.first+rank-1;
  return frame<stock.count?{index:0,frame,w:stock.w,h:stock.h}:null;
 }
 function positionOffset(value,x,y){
  const pair=String(value??'').split(',');
  return [integer(pair[0],x),integer(pair[1],y)];
 }
 const priceRowOffset=(fontSize,scale)=>Math.max(fontSize*.85,7.5*scale);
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
  const types=new Map(),health=[],prices=new Map(),buildingPrices=new Map(),general=source.rules.GENERAL||{},visual=source.rules.AUDIOVISUAL||{};
  const ranks=[],lamps=[],entries=[],mobileCells=new Set(),reserved=new Set();
  const rankOffsets={infantry:positionOffset(visual['DRAWINSIGNIA.ADJUSTPOS.INFANTRY'],5,2),other:positionOffset(visual['DRAWINSIGNIA.ADJUSTPOS.UNITS'],10,6)};
  const useBracketDelta=yes(visual['DRAWINSIGNIA.USEPIXELSELECTIONBRACKETDELTA']);
  const refund=ratio(general.REFUNDPERCENT,.5),yellow=ratio(visual.CONDITIONYELLOW??general.CONDITIONYELLOW,.5),red=ratio(visual.CONDITIONRED??general.CONDITIONRED,.25);
  for(const o of objects){
   if(!categories.has(o.category)||o.isRubble||o.initialRubble)continue;
   const preset=root.CrateSimulationModel?.presetUnit(o);
   const structure=o.category==='STRUCTURES',infantry=o.category==='INFANTRY',key=(preset?'preset/':'')+o.category+'/'+o.type;
   let type=types.get(key);
   if(!type){
    const cfg=preset?.rules||source.rules[o.type]||{},image=(cfg.IMAGE||o.type).toUpperCase(),art=preset?{}:source.art[image]||{};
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
    type={cost,sale:unsellable?0:refundValue,unavailableSale:unsellable?refundValue:0,unsellable,canConditionallySell,...(structure?foundation(art):{box:[0,0,0,0]}),height:integer(art.HEIGHT??cfg.HEIGHT,1),delta:integer(art.PIXELSELECTIONBRACKETDELTA??cfg.PIXELSELECTIONBRACKETDELTA),hidden,known:!!preset||!!source.rules[o.type]};types.set(key,type);
   }
   if(type.hidden){
    if(structure&&integer(o.fields?.[2],256)>0){
     const marker=lampMarker(source,o.type);if(marker)lamps.push({x:o.x,y:o.y,marker});
    }
    continue;
   }
   const hp=Math.max(0,Math.min(1,o.placed?1:integer(o.fields?.[2],256)/256));
   if(hp>0&&type.known)health.push({x:o.x,y:o.y,structure,infantry,placed:o.placed,onBridge:o.onBridge,subcell:o.placed?[3,4,2,0][o.subcell]:integer(o.fields?.[5]),hp,type});
   if(!structure&&hp>0&&type.known){
    const rank=Math.min(2,o.rank??integer(o.fields?.[infantry?9:8]));
    if(rank>0){
     const sprite=rankSprite(source,o.type,rank);
     if(sprite){
      const sub=integer(o.fields?.[5]),[dx,dy]=infantry?rankOffsets.infantry:rankOffsets.other;
      ranks.push({x:o.x,y:o.y,placed:o.placed,onBridge:o.onBridge,sprite,
       dx:dx+(infantry?(sub===2?15:sub===3?-15:0):0),dy:dy+(infantry&&sub===4?7:0)+(useBracketDelta?type.delta:0)});
     }
    }
   }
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
   if(structure){
    const remember=(dx,dy)=>{
     const key=(entry.o.x+dx)+','+(entry.o.y+dy);
     if(!buildingPrices.has(key))buildingPrices.set(key,new Set());
     buildingPrices.get(key).add(position);
    };
    if(type.points)for(const [dx,dy] of type.points)remember(dx,dy);
    else for(let dx=Math.max(type.box[0],-entry.o.x);dx<=Math.min(type.box[2],511-entry.o.x);dx++)
     for(let dy=Math.max(type.box[1],-entry.o.y);dy<=Math.min(type.box[3],511-entry.o.y);dy++)remember(dx,dy);
   }
   let sum=prices.get(position);
   if(!sum){sum={x,y,cost:0,sale:0,count:0,unsellable:0,unavailableSale:0};prices.set(position,sum);}
   sum.cost+=type.cost;sum.sale+=type.sale;sum.count++;
   if(type.unsellable){sum.unsellable++;sum.unavailableSale+=type.unavailableSale;}
   if(type.canConditionallySell)sum.conditionalSale=(sum.conditionalSale??0)+type.unavailableSale;
  }
  return {health,lamps,prices,buildingPrices,yellow,red,ranks,rankImages:source.insignia?.images??stockRankSheets[source.version]?.images};
 }
 const rankImageCache=new WeakMap();
 function loadRankImages(layout,redraw){
  if(!layout?.ranks.length||!layout.rankImages?.length)return null;
  let cached=rankImageCache.get(layout.rankImages);
  if(!cached){
   const images=layout.rankImages.map(url=>{const image=new Image();image.src=url;return image;});
   cached={images,ready:Promise.allSettled(images.map(im=>im.decode())).then(redraw)};
   rankImageCache.set(layout.rankImages,cached);
  }
  return cached;
 }
 function drawRanks(ctx,view,area,layout,images,scene){
  if(!images||!layout||scene==='off')return;
  const z=view.scale;
  ctx.save();ctx.imageSmoothingEnabled=false;
  for(const o of layout.ranks){
   if(scene==='units'&&!o.placed)continue;
   const c=view.lookup.get(o.x+','+o.y),s=o.sprite,im=images[s.index];
   if(!c||!im?.naturalWidth)continue;
   const w=s.w??im.naturalWidth,h=s.h??im.naturalHeight;
   const x=view.x+(c.px+o.dx-Math.floor(w/2))*z,y=view.y+(c.py+o.dy-(o.onBridge&&c.bridge?.kind==='high'?60:0)-Math.floor(h/2))*z;
   if(x+w*z<area.x||x>area.x+area.w||y+h*z<area.y||y>area.y+area.h)continue;
   ctx.drawImage(im,(s.frame??0)*w,0,w,h,x,y,w*z,h*z);
  }
  ctx.restore();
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
 const api={labelsVisible,priceRowOffset,saleAmount,build,drawHealth,createAtlas,loadRankImages,drawRanks,lampMarker,lampSprite,drawLamps};root.CrateObjectAnnotations=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
