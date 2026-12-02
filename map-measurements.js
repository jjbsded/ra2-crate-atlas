/* Rulers use map-cell coordinates for distances and the terrain projection for drawing. */
(function(root){
 'use strict';
 function visibleMidpoint(a,b,box){
  let lo=0,hi=1;
  for(const [start,end,min,max] of [[a.x,b.x,box.x,box.right],[a.y,b.y,box.y,box.bottom]]){
   const delta=end-start;
   if(!delta){if(start<min||start>max)return null;continue;}
   const u=(min-start)/delta,v=(max-start)/delta;
   lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
   if(lo>hi)return null;
  }
  const t=(lo+hi)/2;
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
 }
 const defaults=Object.freeze({endpointRadius:5.8,pickedRadius:6,lineWidth:4,pickedWidth:4.5,minOpacity:.8,maxOpacity:1,nearDistance:240});
 function create({editHistory,canvas,state,area,viewport,pointer,getPointer,getSettings=()=>defaults,isVisible,onHiddenShortcut,onCopy,onCursorChange,pick,hit,canStart,enterView,leaveView,stopCamera,hint,t}){
  const overlay=document.createElement('canvas');
  overlay.id='mapMeasurements';overlay.className='map-navigation-canvas';overlay.style.zIndex='1';overlay.hidden=true;
  overlay.setAttribute('aria-hidden','true');canvas.after(overlay);
  const ctx=overlay.getContext('2d'),lines=[],targets=[];
  let lastClient=null,transform=null,settleTimer=null,serial=0,draft=null,press=null,borrow=null,chord=false,zDown=false,hiddenKey=false,releasePending=false,frame=null,box=null,unit=1,ratio=1;
  const tip=document.createElement('div');
  tip.className='simulation-cursor-mode';tip.hidden=true;document.body.append(tip);
  function updateTip(){
   const point=borrow&&!state.drag&&getPointer();
   if(tip.hidden!==!point)tip.hidden=!point;
   if(!point)return;
   const host=document.fullscreenElement||document.body;if(tip.parentElement!==host)host.append(tip);
   tip.textContent=t(draft?.copy?'复制测量线段 · 左键放下':draft?'测量线段 · 左键放下 · 右键取消':'测量线段 · 点击起点或拖动');
   tip.style.left=Math.max(4,Math.min(innerWidth-tip.offsetWidth-4,point.clientX+28))+'px';
   tip.classList.toggle('simulation-paste-tooltip',!!draft?.copy);
   const y=draft?.copy?point.clientY-tip.offsetHeight-16:point.clientY+20;
   tip.style.top=Math.max(4,Math.min(innerHeight-tip.offsetHeight-4,y))+'px';
  }
  function setSelectable(hovered){
   if(canvas.hasAttribute('data-measure-target')===hovered)return;
   canvas.toggleAttribute('data-measure-target',hovered);onCursorChange?.();
  }
  function repaint(){
   if(frame===null)frame=requestAnimationFrame(()=>{frame=null;paint();});
  }
  function sync(){
   updateTip();const hidden=!state.data||!isVisible()||!(lines.length||draft);
   if(overlay.hidden!==hidden)overlay.hidden=hidden;
   if(overlay.hidden){box=null;targets.length=0;setSelectable(false);return;}
   const {width,height,pixelRatio}=viewport(),r=canvas.getBoundingClientRect(),k=Math.min(r.width/width,r.height/height);
   if(!k){box=null;targets.length=0;setSelectable(false);return;}
   unit=1/k;ratio=pixelRatio;
   const left=r.left+(r.width-width*k)/2,top=r.top+(r.height-height*k)/2;
   box={x:Math.max(area.x,-left/k),y:Math.max(area.y,-top/k),
        right:Math.min(area.x+area.w,(innerWidth-left)/k),bottom:Math.min(area.y+area.h,(innerHeight-top)/k)};
   if(overlay.width!==canvas.width)overlay.width=canvas.width;
   if(overlay.height!==canvas.height)overlay.height=canvas.height;
   Object.assign(overlay.style,{left:canvas.offsetLeft+'px',top:canvas.offsetTop+'px',width:canvas.clientWidth+'px',height:canvas.clientHeight+'px',objectFit:getComputedStyle(canvas).objectFit});
   if(draft&&lastClient){
    const changed=!transform||transform.x!==state.x||transform.y!==state.y||transform.scale!==state.scale||transform.left!==left||transform.top!==top||transform.k!==k;
    if(!state.drag){
     if(changed&&(!press||press.dragged||press.placing)&&document.elementFromPoint(lastClient.clientX,lastClient.clientY)===canvas)update(lastClient);
     transform={x:state.x,y:state.y,scale:state.scale,left,top,k};
    }
   }
   paint();
  }
  function cellAt(x,y){return state.lookup.get(x+','+y)||state.coordinateSpace?.get(x,y);}
  function project(p){
   const c=cellAt(p.x,p.y)||p;
   return {x:state.x+c.px*state.scale,y:state.y+c.py*state.scale};
  }
  function linePath(a,b,color,width,dashed){
   ctx.strokeStyle=color;ctx.lineWidth=width*unit;ctx.setLineDash(dashed?[5*unit,4*unit]:[]);
   ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.setLineDash([]);
  }
  function segment(a,b,style,settings){
   const ghost=style==='ghost',active=style==='picked',color=ghost?'#a9f9ff':active?'#fff19e':'#ffd378';
   const width=active?settings.pickedWidth:settings.lineWidth;
   linePath(a,b,'#19252e',width+(active?2.5:2),false);linePath(a,b,color,width,ghost);
  }
  function dot(p,style,settings){
   ctx.beginPath();ctx.arc(p.x,p.y,(style==='picked'?settings.pickedRadius:settings.endpointRadius)*unit,0,2*Math.PI);
   ctx.fillStyle=style==='ghost'?'#a9f9ff':style==='picked'?'#fff19e':'#ffd378';ctx.fill();ctx.strokeStyle='#19252e';ctx.lineWidth=1.5*unit;ctx.stroke();
  }
  function footprint([a,b]){
   return root.CrateMapCoordinates.boxOutline(state,Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(a.x-b.x)+1,Math.abs(a.y-b.y)+1).path;
  }
  let footprintSpace=null,footprints=new WeakMap();
  function drawFootprint(line){
   if(footprintSpace!==state.lookup){footprintSpace=state.lookup;footprints=new WeakMap();}
   let path=footprints.get(line.points);
   if(!path){path=footprint(line.points);footprints.set(line.points,path);}
   ctx.save();ctx.translate(state.x,state.y);ctx.scale(state.scale,state.scale);
   ctx.fillStyle='rgba(121,231,242,.16)';ctx.fill(path);
   ctx.lineWidth=1.5*unit/state.scale;ctx.strokeStyle='#79d7df';ctx.stroke(path);ctx.restore();
  }
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
  function layoutLabel(line,mid,now,moving,cursor,settings){
   const {points}=line,active=line===draft;
   const dx=Math.abs(points[1].x-points[0].x),dy=Math.abs(points[1].y-points[0].y);
   const value='X '+(dx+1)+' · Y '+(dy+1)+' · '+t('中心距')+' '+Number(Math.hypot(dx,dy).toFixed(2));
   const w=Math.min(ctx.measureText(value).width+14*unit,box.right-box.x),h=22*unit;
   if(w<=0||box.bottom-box.y<h)return null;
   // Store the map point under the label. Its text and gap are screen-sized.
   const gap=7*unit,targetX=clamp(mid.x,box.x+w/2,box.right-w/2),targetY=clamp(mid.y,box.y+h+gap,box.bottom+gap);
   const anchor=()=>({mapX:(targetX-state.x)/state.scale,mapY:(targetY-state.y)/state.scale});
   const pos=line.label||(line.label=anchor());
   let x=state.x+pos.mapX*state.scale,y=state.y+pos.mapY*state.scale;
   const outside=x-w/2<box.x-.001||x+w/2>box.right+.001||y-h-gap<box.y-.001||y-gap>box.bottom+.001;
   const relocate=outside||Math.hypot(x-targetX,y-targetY)>14*unit;
   let fade=1;
   if(moving||active)delete pos.fade;
   if((!moving||active&&outside)&&relocate&&!pos.fade){
    if(active){Object.assign(pos,anchor());x=targetX;y=targetY;}
    else pos.fade={start:now};
   }
   if(pos.fade){
    const elapsed=now-pos.fade.start;
    if(elapsed>=120&&!pos.fade.moved){Object.assign(pos,anchor());x=targetX;y=targetY;pos.fade.moved=true;}
    if(elapsed>=240)delete pos.fade;
    else{fade=Math.abs(1-elapsed/120);repaint();}
   }
   const centerY=y-gap-h/2,distance=cursor?Math.hypot(x-cursor.x,centerY-cursor.y)/unit:Infinity;
   const near=distance===0?1:settings.nearDistance>0?Math.max(0,1-distance/settings.nearDistance):0;
   const opacity=active?settings.maxOpacity:fade*(settings.minOpacity+(settings.maxOpacity-settings.minOpacity)*near);
   return {line,value,w,h,x,y:centerY,opacity,distance,active};
  }
  function drawLabel({value,w,h,x,y,opacity,active}){
   ctx.globalAlpha=clamp(opacity,0,1);ctx.fillStyle='#17252e';ctx.fillRect(x-w/2,y-h/2,w,h);
   if(active){ctx.strokeStyle='#fff19e';ctx.lineWidth=1.5*unit;ctx.strokeRect(x-w/2,y-h/2,w,h);}
   ctx.fillStyle='#ffdf94';ctx.fillText(value,x,y,Math.max(1,w-8*unit));
  }
  function paint(){
   targets.length=0;
   if(!box||overlay.hidden)return;
   ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,overlay.width/ratio,overlay.height/ratio);
   if(box.right<=box.x||box.bottom<=box.y){setSelectable(false);return;}
   ctx.save();ctx.beginPath();ctx.rect(box.x,box.y,box.right-box.x,box.bottom-box.y);ctx.clip();ctx.lineCap='round';
   const labels=[],ends=[],now=performance.now(),moving=!!state.drag||!!state.navigating||!!press;
   const client=getPointer(),cursor=client&&pointer(client),settings=getSettings();
   ctx.font='600 '+(13*unit)+'px "Segoe UI","Microsoft YaHei",sans-serif';ctx.textBaseline='middle';ctx.textAlign='center';
   function draw(line,style){
    const [a,b]=line.points.map(project),mid=visibleMidpoint(a,b,box);
    if(!mid)return;
    segment(a,b,style,settings);
    if(style==='normal')targets.push({line,a,b});
    [a,b].forEach((center,index)=>ends.push({line,center,index,style,order:line.points[index].order}));
    if(style!=='picked'){
     const label=layoutLabel(line,mid,now,moving||line===draft&&now-draft.movedAt<100,cursor,settings);
     if(label)labels.push(label);
    }
   }
   if(draft)drawFootprint(draft);
   for(const line of lines)if(line!==draft?.original||draft?.copy)draw(line,'normal');
   if(draft){if(draft.original&&!draft.copy)draw(draft.original,'picked');draw(draft,'ghost');}
   ends.sort((a,b)=>Number(a.style!=='normal')-Number(b.style!=='normal')||a.order-b.order);
   for(const end of ends){dot(end.center,end.style,settings);if(end.style==='normal')targets.push(end);}
   labels.sort((a,b)=>Number(a.active)-Number(b.active)||(a.distance===b.distance?0:b.distance-a.distance));
   for(const label of labels){drawLabel(label);if(!label.active&&label.opacity>0)targets.push(label);}
   const hovered=cursor&&hit(cursor)&&targetAt(cursor);
   if(hovered&&!draft){
    ctx.globalAlpha=1;ctx.globalCompositeOperation='destination-over';
    drawFootprint(hovered.line);
   }
   ctx.restore();
   setSelectable(!!hovered&&state.editMode===null&&!borrow&&canStart(canvas));
  }
  function selectableTarget(point){
   if(state.editMode!==null||borrow||!targets.length||!hit(point))return null;
   const target=targetAt(point);
   return target&&canStart(canvas)?target:null;
  }
  function targetAt(point){
   // Prefer painted pixels over the extra grab tolerance around thin strokes.
   const {endpointRadius,lineWidth}=getSettings();
   let nearby=null;
   for(let i=targets.length-1;i>=0;i--){
    const target=targets[i];
    if(target.w!==undefined){
     if(Math.abs(point.x-target.x)<=target.w/2&&Math.abs(point.y-target.y)<=target.h/2)return target;
    }else if(target.center){
     const distance=Math.hypot(point.x-target.center.x,point.y-target.center.y)/unit;
     if(distance<=endpointRadius+.75)return target;
     if(distance<=endpointRadius+3.2)nearby??=target;
    }else{
     const {a,b}=target,dx=b.x-a.x,dy=b.y-a.y;
     const t=clamp(((point.x-a.x)*dx+(point.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1);
     const distance=Math.hypot(point.x-a.x-t*dx,point.y-a.y-t*dy)/unit;
     if(distance<=lineWidth/2+1)return target;
     if(distance<=lineWidth/2+3)nearby??=target;
    }
   }
   return nearby;
  }
  const endpoint=(cell,order)=>({x:cell.x,y:cell.y,px:cell.px,py:cell.py,order});
  function session(){
   if(!borrow)borrow=enterView();
   hint(draft?.copy?'copy':draft?.grab?'translate':draft?'held':'new');
  }
  function releasePress(){
   const id=press?.id;press=null;
   if(id!=null&&canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
  }
  function finish(restore=true){
   clearTimeout(settleTimer);releasePress();draft=null;lastClient=transform=null;
   if(!chord&&borrow){const before=borrow;borrow=null;leaveView(before,restore);}
   if(borrow){canvas.dataset.measuring='true';hint('new');}
   sync();
  }
  function cancel(restore=true){chord=zDown=hiddenKey=false;finish(restore);}
  editHistory?.register('measurements',{ready:()=>!!state.data&&!state.busy,prepare:()=>{if(borrow)cancel();}});
  function changeLines(index,before,after,label){
   function replace(from,to){
    if(to.length<=1){lines.splice(index,from.length,...to);return;}
    // Keep bulk pastes within the engine's argument limit.
    const tail=lines.slice(index+from.length);lines.length=index;
    for(const line of to)lines.push(line);
    for(const line of tail)lines.push(line);
   }
   replace(before,after);
   editHistory?.record('measurements',t(label),{change:{
    undo(){replace(after,before);sync();},
    redo(){replace(before,after);sync();}
   }});
  }
  function changeLine(before,after,label){
   changeLines(before?lines.indexOf(before):lines.length,before?[before]:[],after?[after]:[],label);
  }
  function pasteLines(groups){
   if(!isVisible())return;
   const added=groups.filter(points=>points.length===2).map(points=>({points:points.map(p=>endpoint(p,++serial))}));
   if(added.length){changeLines(lines.length,[],added,'粘贴测量线段');sync();}
  }
  function commit(){
   if(borrow)borrow.placed=true;
   const before=draft.copy?null:draft.original;
   if(before&&draft.points.every((p,i)=>p.x===before.points[i].x&&p.y===before.points[i].y)){finish();return;}
   if(draft.grab){
    for(const p of [...draft.points].sort((a,b)=>a.order-b.order))p.order=++serial;
   }else draft.points[draft.index].order=++serial;
   const label=draft.copy?'复制测量线段':!before?'新增测量线段':draft.grab?'平移测量线段':'调整测量端点';
   changeLine(before,{points:draft.points,label:draft.label},label);
   finish();
  }
  function consume(e){e.preventDefault();e.stopImmediatePropagation();}
  function key(e){
   const z=e.key.toLowerCase()==='z'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey;
   if(z&&e.type==='keydown'&&canStart(e.target)){
    if(!e.repeat){
     zDown=true;hiddenKey=!isVisible();
     if(isVisible()&&!draft){chord=true;session();sync();}else if(isVisible())return true;
     else onHiddenShortcut();
    }
    return true;
   }
   if(e.type==='keyup'&&e.key.toLowerCase()==='z'&&zDown){
    zDown=hiddenKey=false;
    if(draft)chord=false;
    else if(chord&&borrow?.placed){chord=false;finish();}
    return true;
   }
   if(!borrow)return false;
   if(['Control','Shift','Alt'].includes(e.key))return true;
   if(e.type!=='keydown'||!canStart(e.target))return false;
   if((e.ctrlKey||e.metaKey)&&!e.altKey&&['c','x'].includes(e.key.toLowerCase())&&draft?.original){
    const anchor=draft.original.points[draft.index??0];
    onCopy({items:[],line:draft.original.points.map(p=>({x:p.x-anchor.x,y:p.y-anchor.y}))});
    if(e.key.toLowerCase()==='x'){
     changeLine(draft.original,null,'剪切测量线段');finish();return true;
    }
    if(!draft.copy){
     if(!draft.grab){
      draft.grab={cell:anchor,x:anchor.px,y:anchor.py};
     }
     draft.copy=true;canvas.dataset.measuring='copy';if(lastClient)update(lastClient);session();sync();
    }
    return true;
   }
   if(e.key==='Escape'){cancel();return true;}
   if(e.key==='Delete'&&draft){
    if(draft.original&&!draft.copy)changeLine(draft.original,null,'删除测量线段');
    finish();return true;
   }
   return false;
  }
  function refreshHover(){if(borrow)updateTip();if(!overlay.hidden)repaint();}
  for(const event of ['pointerover','pointermove','pointerleave','pointerdown'])canvas.addEventListener(event,refreshHover,{capture:true,passive:true});
  canvas.addEventListener('pointerdown',e=>{
   if(e.button!==0||(e.buttons&2)||state.busy||!state.data||state.drag||press)return;
   const add=chord||hiddenKey;
   if(!isVisible()){
    if(add&&hit(pointer(e))&&canStart(canvas)){
     consume(e);
    }
    return;
   }
   if(!draft&&!add&&(state.editMode!==null||!lines.length))return;
   const point=pointer(e);if(!hit(point)||!canStart(canvas))return;
   const selected=!draft&&!add&&selectableTarget(point);
   if(!draft&&!add&&!selected)return;
   const cell=!draft&&!selected?pick(point):null;
   consume(e);
   if(!cell&&!selected&&!draft)return;
   if(add)chord=zDown;
   lastClient={clientX:e.clientX,clientY:e.clientY};canvas.focus({preventScroll:true});stopCamera();
   const placing=!!draft;
   if(!draft){
    if(selected){
     const line=selected.line;
     draft={original:line,index:selected.index,points:line.points.map(p=>({...p})),label:line.label?{...line.label}:null};
     if(selected.index===undefined)draft.grab={cell:pick(point),x:(point.x-state.x)/state.scale,y:(point.y-state.y)/state.scale};
    }
    else{draft={index:1,points:[endpoint(cell,++serial),endpoint(cell,0)]};}
    session();
   }
   if(placing&&!update(e))return;
   press={id:e.pointerId,x:e.clientX,y:e.clientY,placing,dragged:false};
   canvas.setPointerCapture(e.pointerId);sync();
  },true);
  function translate(point){
   const {grab,original}=draft,cell=grab.cell&&pick(point);
   const u=((point.x-state.x)/state.scale-grab.x)/30,v=((point.y-state.y)/state.scale-grab.y)/15;
   const dx=cell?cell.x-grab.cell.x:Math.round((v+u)/2),dy=cell?cell.y-grab.cell.y:Math.round((v-u)/2);
   const [a,b]=original.points;
   if(a.x+dx===draft.points[0].x&&a.y+dy===draft.points[0].y)return true;
   const first=cellAt(a.x+dx,a.y+dy),last=cellAt(b.x+dx,b.y+dy);
   if(!first||!last)return false;
   draft.points=[endpoint(first,a.order),endpoint(last,b.order)];
   if(original.label)draft.label={mapX:original.label.mapX+(first.px-a.px+last.px-b.px)/2,mapY:original.label.mapY+(first.py-a.py+last.py-b.py)/2};
   return true;
  }
  function update(e){
   const point=pointer(e),inside=hit(point);
   if(draft.grab){
    const before=draft.points,allowed=inside&&translate(point);
    if(draft.copy)canvas.dataset.measuring=allowed?'copy':'copy-blocked';
    if(!allowed)return false;if(before===draft.points)return true;
   }else{
    const cell=inside&&pick(point);if(!cell)return false;
    const old=draft.points[draft.index];if(old.x===cell.x&&old.y===cell.y)return true;
    draft.points[draft.index]=endpoint(cell,0);
   }
   footprints.delete(draft.points);draft.movedAt=performance.now();clearTimeout(settleTimer);settleTimer=setTimeout(repaint,105);repaint();
   return true;
  }
  canvas.addEventListener('pointermove',e=>{
   if(draft)lastClient={clientX:e.clientX,clientY:e.clientY};
   if(state.drag||(e.buttons&2)||press&&e.pointerId!==press.id)return;
   if(!draft){if(borrow&&hit(pointer(e)))consume(e);return;}
   if(press&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>4)press.dragged=true;
   if(!press||press.dragged||press.placing)update(e);
   consume(e);
  },true);
  canvas.addEventListener('pointerup',e=>{
   if(!draft||e.pointerId!==press?.id||e.button!==0)return;
   consume(e);
   const place=press.placing||press.dragged||Math.hypot(e.clientX-press.x,e.clientY-press.y)>4;
   if(place&&update(e))commit();else{releasePress();repaint();}
  },true);
  for(const event of ['pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{if(e.pointerId===press?.id)cancel();},true);
  function blur(){chord=zDown=hiddenKey=releasePending=false;if(borrow)cancel();else refreshHover();}
  window.addEventListener('blur',blur);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)blur();});
  document.addEventListener('scroll',()=>{if(!overlay.hidden)sync();},{capture:true,passive:true});
  return {pasteLines,add:points=>pasteLines([points]),overlay,sync,key,cancel,refreshHover,get engaged(){return !!borrow;},get ownsModifiers(){return !!borrow||releasePending;},rightClick(){if(!borrow)return false;cancel();return true;},
   suspendPress:releasePress,
   reset(){lines.length=0;footprintSpace=null;footprints=new WeakMap();serial=0;releasePending=false;cancel(false);overlay.width=overlay.height=1;}};
 }
 root.CrateMapMeasurements={create,defaults};
})(globalThis);
