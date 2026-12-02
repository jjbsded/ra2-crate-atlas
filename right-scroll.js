/* Native RA2/YR anchor-relative right scrolling, with optional camera inertia. */
(function(root){
 'use strict';
 const defaults=Object.freeze({rightScrollEnabled:true,rightScrollChordMs:120,rightScrollThresholdX:8,rightScrollThresholdY:8,rightScrollRate:3,rightScrollReferenceHz:60,rightScrollQuantize:true,rightScrollEdgeAssist:true,rightScrollEdgeMargin:10,rightScrollEdgeMinimum:5,rightScrollEdgeBoost:4,rightScrollInertia:true,rightScrollMaxSpeed:6000,rightScrollAcceleration:60000,rightScrollDeceleration:60000,rightScrollResponseMs:60,rightScrollSpeedEpsilon:1,rightScrollMinCoastSpeed:1,rightScrollMaxFrameStepMs:48,rightScrollCursorScale:1,rightScrollBoundaryEpsilon:.1});
 // Original blocked-direction mask: N=1, E=2, S=4, W=8.
 const frames=[385,386,388,387,390,385,389,385,392,393,385,385,391,385,385,385];
 function velocity(delta,anchor,area,settings=defaults){
  const opts={...defaults,...settings};
  function axis(value,position,size){
   if(opts.rightScrollEdgeAssist){
    if(!value){if(position<=0)value=-1;else if(position>=size-1)value=1;}
    if(position<opts.rightScrollEdgeMargin&&value<0||position>size-opts.rightScrollEdgeMargin&&value>0)value=Math.sign(value)*Math.max(Math.abs(value),opts.rightScrollEdgeMinimum)*opts.rightScrollEdgeBoost;
   }
   const step=Math.abs(value)/(opts.rightScrollRate+1),pixels=opts.rightScrollQuantize?Math.trunc(step):step;
   return pixels?-Math.sign(value)*pixels*opts.rightScrollReferenceHz:0;
  }
  return {x:axis(delta.x,anchor.x,area.w),y:axis(delta.y,anchor.y,area.h)};
 }
 function profile(settings){return {inertia:settings.rightScrollInertia,maxSpeed:settings.rightScrollMaxSpeed,acceleration:settings.rightScrollAcceleration,deceleration:settings.rightScrollDeceleration,responseMs:settings.rightScrollResponseMs,speedEpsilon:settings.rightScrollSpeedEpsilon,minCoastSpeed:settings.rightScrollMinCoastSpeed,maxFrameStepMs:settings.rightScrollMaxFrameStepMs};}
 function cursorFrame(view,limits,pixelScale=1,epsilon=defaults.rightScrollBoundaryEpsilon){
  if(!limits)return 385;const e=epsilon/pixelScale;
  const mask=(view.y>=limits.y[1]-e?1:0)|(view.x<=limits.x[0]+e?2:0)|(view.y<=limits.y[0]+e?4:0)|(view.x>=limits.x[1]-e?8:0);
  return frames[mask];
 }
 function create({canvas,getState,getArea,getSettings,getPixelScale,getPointer,hit,camera,onStart,onMove,onEnd,schedule}){
  const opts=()=>({...defaults,...getSettings()});let gesture=null,lastPointerId=null,pending=null;
  const replayed=new WeakSet();
  function snapshot(event){const result={};for(const key of ['pointerId','pointerType','isPrimary','button','buttons','clientX','clientY','screenX','screenY','width','height','pressure','tiltX','tiltY','twist','ctrlKey','shiftKey','altKey','metaKey'])result[key]=event[key];return result;}
  function replay(type,event){const value=new PointerEvent(type,{...event,bubbles:true,cancelable:true,composed:true});replayed.add(value);canvas.dispatchEvent(value);}
  function clearPending(release=false){const value=pending;if(!value)return null;pending=null;clearTimeout(value.timer);if(release&&canvas.hasPointerCapture(value.down.pointerId))canvas.releasePointerCapture(value.down.pointerId);return value;}
  function flushPending(){
   const value=clearPending();if(!value)return;
   const state=getState();if(state.data!==value.data||state.busy||state.editMode!==value.mode){if(canvas.hasPointerCapture(value.down.pointerId))canvas.releasePointerCapture(value.down.pointerId);return;}
   replay('pointerdown',value.down);for(const move of value.moves)replay('pointermove',move);
  }
  function armPending(){
   if(!pending)return;clearTimeout(pending.timer);
   const remaining=opts().rightScrollChordMs-(performance.now()-pending.at);if(remaining<=0){flushPending();return;}
   // Split waits beyond the platform timer range without capping the setting.
   pending.timer=setTimeout(armPending,Math.min(remaining,2147483647));
  }
  function pendingChord(event){
   if(!pending||(event.buttons&3)!==3)return false;
   const value=pending;if(performance.now()-pending.at<=opts().rightScrollChordMs)clearPending();else flushPending();
   return begin(event,true,value.down);
  }
  const cursor=document.createElement('img');cursor.id='rightScrollCursor';cursor.className='right-scroll-cursor';cursor.alt='';cursor.setAttribute('aria-hidden','true');cursor.hidden=true;document.body.append(cursor);
  for(let frame=385;frame<=393;frame++){const image=new Image();image.src=`simulation-assets/cursor-scroll-${frame}.png`;}
  function hideCursor(){if(!cursor.hidden){cursor.hidden=true;document.body.classList.remove('right-scroll-active');}}
  function render(){
   if(!gesture||getState().drag!==gesture||gesture.mode!=='right-scroll'||!gesture.activated){hideCursor();return;}
   const settings=opts(),frame=cursorFrame(getState(),camera.limits,getPixelScale(),settings.rightScrollBoundaryEpsilon),scale=settings.rightScrollCursorScale;
   if(cursor.dataset.frame!==String(frame)){cursor.src=`simulation-assets/cursor-scroll-${frame}.png`;cursor.dataset.frame=String(frame);}
   cursor.style.width=55*scale+'px';cursor.style.height=43*scale+'px';cursor.style.left=gesture.clientX-27*scale+'px';cursor.style.top=gesture.clientY-21*scale+'px';if(cursor.hidden){cursor.hidden=false;document.body.classList.add('right-scroll-active');}
  }
  function refresh(){
   if(pending){if(getState().busy||getState().data!==pending.data)clearPending(true);else armPending();}
   if(!gesture)return;const settings=opts();if(getState().busy||getState().drag!==gesture||gesture.mode==='right-scroll'&&!settings.rightScrollEnabled){finish(false);return;}
   if(gesture.mode==='right-scroll'){
    const delta={x:gesture.clientX-gesture.anchorX,y:gesture.clientY-gesture.anchorY};
    if(Math.abs(delta.x)>settings.rightScrollThresholdX||Math.abs(delta.y)>settings.rightScrollThresholdY)gesture.activated=true;
    if(gesture.activated){gesture.navigated=true;gesture.moved=true;camera.setRate(velocity(delta,gesture.anchor,gesture.area,settings));onMove();}
   }
   render();
  }
  function rebase(event,mode){
   const s=getState(),p=getPointer(event),area=getArea(),k=getPixelScale();
   if((event.buttons&3)===3)gesture.navigated=true;
   Object.assign(gesture,{mode,anchorX:event.clientX,anchorY:event.clientY,clientX:event.clientX,clientY:event.clientY,x:p.x,y:p.y,startX:s.x,startY:s.y,moved:false,activated:false,anchor:{x:(p.x-area.x)*k,y:(p.y-area.y)*k},area:{w:area.w*k,h:area.h*k}});
   if(mode==='right-scroll')camera.beginRate(()=>profile(opts()));else camera.beginDrag();canvas.style.cursor=mode==='right-pan'?'grabbing':'var(--map-default-cursor, crosshair)';hideCursor();
  }
  function begin(event,chord=false,origin=null){
   const s=getState();if(!s.data||s.busy||event.pointerType==='touch'||!hit(getPointer(event))&&!(chord&&origin&&hit(getPointer(origin))))return false;
   if(!chord&&s.drag)return false;
   onStart(event,event.pointerId??lastPointerId);camera.stop();canvas.focus({preventScroll:true});
   gesture={pointerId:event.pointerId??lastPointerId,navigated:chord,mode:chord||!opts().rightScrollEnabled?'right-pan':'right-scroll'};s.drag=gesture;rebase(event,gesture.mode);
   if(gesture.pointerId!==null&&gesture.pointerId!==undefined)canvas.setPointerCapture(gesture.pointerId);
   schedule();return true;
  }
  function finish(inertia=true,event=null){
   clearPending(true);
   if(!gesture)return;const d=gesture;gesture=null;if(getState().drag===d)getState().drag=null;hideCursor();
   if(!inertia)camera.stop();else if(d.mode==='right-scroll')camera.releaseRate();else if(d.moved)camera.releaseDrag();else camera.settle();
   if(canvas.hasPointerCapture(d.pointerId))canvas.releasePointerCapture(d.pointerId);canvas.style.cursor='var(--map-default-cursor, crosshair)';
   if(event){const s=opts(),click=!d.navigated&&Math.abs(event.clientX-d.anchorX)<=s.rightScrollThresholdX&&Math.abs(event.clientY-d.anchorY)<=s.rightScrollThresholdY;onEnd?.(event,click);}
   schedule();
  }
  function chord(event){
   if(!gesture)return false;if(!(event.buttons&2)){finish(true,event);return true;}
   const mode=event.buttons&1||!opts().rightScrollEnabled?'right-pan':'right-scroll';if((event.buttons&3)===3)gesture.navigated=true;if(mode!==gesture.mode)rebase(event,mode);return true;
  }
  canvas.addEventListener('pointerdown',event=>{
   if(replayed.has(event))return;
   if(event.pointerType==='touch')return;lastPointerId=event.pointerId;
   const state=getState();
   if(event.button===0&&event.pointerType==='mouse'&&event.isTrusted&&!(event.buttons&2)&&['place','region'].includes(state.editMode)&&state.data&&!state.busy&&hit(getPointer(event))&&opts().rightScrollChordMs>0){
    pending={down:snapshot(event),moves:[],data:state.data,mode:state.editMode,at:performance.now(),timer:null};canvas.setPointerCapture(event.pointerId);armPending();event.preventDefault();event.stopImmediatePropagation();return;
   }
   if(pendingChord(event)){event.preventDefault();event.stopImmediatePropagation();return;}
   if(event.button===2&&begin(event,!!(event.buttons&1))){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  // Mouse button chords change `buttons` via pointermove, without a second
  // pointerdown/up. Compatibility mouse events also cover a stationary chord.
  canvas.addEventListener('pointermove',event=>{
   if(replayed.has(event))return;
   if(pending&&event.pointerId===pending.down.pointerId){
    if(!pendingChord(event))pending?.moves.push(snapshot(event));event.preventDefault();event.stopImmediatePropagation();return;
   }
   if(!gesture&&(event.buttons&3)===3&&begin(event,true)){event.preventDefault();event.stopImmediatePropagation();return;}
   if(!gesture||event.pointerId!==gesture.pointerId)return;event.preventDefault();event.stopImmediatePropagation();
   if(!chord(event)||!gesture)return;
   gesture.clientX=event.clientX;gesture.clientY=event.clientY;
   if(gesture.mode==='right-pan'){
    const p=getPointer(event);if(Math.hypot(event.clientX-gesture.anchorX,event.clientY-gesture.anchorY)>0)gesture.moved=gesture.navigated=true;
    Object.assign(getState(),camera.drag({x:gesture.startX+p.x-gesture.x,y:gesture.startY+p.y-gesture.y,scale:getState().scale},{track:true}));onMove();render();
   }else refresh();
  },true);
  canvas.addEventListener('pointerup',event=>{if(pending&&event.pointerId===pending.down.pointerId)flushPending();if(gesture&&event.pointerId===gesture.pointerId){event.preventDefault();event.stopImmediatePropagation();finish(true,event);}},true);
  document.addEventListener('mousedown',event=>{
   if(gesture){chord(event);return;}
   if(pendingChord(event)){event.preventDefault();event.stopImmediatePropagation();return;}
   if(event.button===2&&(event.buttons&3)===3&&opts().rightScrollEnabled&&begin(event,true)){event.preventDefault();event.stopImmediatePropagation();}
  },true);
  document.addEventListener('mouseup',event=>{if(gesture)chord(event);},true);
  canvas.addEventListener('pointercancel',()=>finish(false),true);canvas.addEventListener('lostpointercapture',event=>{if(event.pointerId===gesture?.pointerId||event.pointerId===pending?.down.pointerId)finish(false);},true);
  canvas.addEventListener('wheel',()=>flushPending(),{capture:true,passive:true});
  // The viewer's wheel handler runs first. Keep a held chord relative to the
  // resulting camera, rather than restoring the pre-zoom drag origin.
  canvas.addEventListener('wheel',event=>{if(gesture)rebase(event,gesture.mode);},{passive:true});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')finish(false);else flushPending();},true);
  document.addEventListener('keyup',()=>flushPending(),true);
  root.addEventListener('blur',()=>finish(false));root.addEventListener('resize',()=>finish(false));document.addEventListener('visibilitychange',()=>{if(document.hidden)finish(false);});
  document.addEventListener('fullscreenchange',()=>{finish(false);(document.fullscreenElement||document.body).append(cursor);});
  return {render,refresh,flushPending,cancel:()=>finish(false),get active(){return !!gesture;},get mode(){return gesture?.mode||null;}};
 }
 const api={defaults,velocity,profile,cursorFrame,create};root.CrateRightScroll=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
