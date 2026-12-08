/* Bounded camera transforms. Elastic input is separate from the return path. */
(function(root){
 'use strict';
 const motionDefaults=Object.freeze({smooth:true,panStep:64,chordDelay:115,firstRepeatDelay:150,repeatDelay:120,maxSpeed:1400,acceleration:3000,deceleration:4000,responseMs:300,positionEpsilon:.1,speedEpsilon:1,maxFrameStepMs:48,dragInertia:true,dragMaxSpeed:600,dragDeceleration:6000,dragVelocityScale:1,dragSampleMs:10,dragReleaseDelayMs:100,dragMinSpeed:1,prepan:true,edgeInsetX:.1,edgeInsetY:.1,edgePadding:16,lookaheadCells:1.5,prepanReserve:0,avoidMinimap:true,minimapPadding:100,pagePadding:50,boundaryResponse:20,boundaryPositionEpsilon:.08,boundaryScaleEpsilon:.0001});
 // Finite-duration centering keeps long jumps as responsive as nearby ones.
 function focusProgress(elapsed,duration,rankingEase){
  const t=Math.min(1,Math.max(0,elapsed/duration));
  if(rankingEase==null)return 1-(1-t)**3;
  // Integrate a velocity proportional to t * (1-t)^(power-1).
  // Both ends are at rest. More softness shifts braking earlier in the flight.
  const power=2+rankingEase;
  return 1-(1-t)**power*(1+power*t);
 }
 // Measure in CSS pixels so the approach looks the same at any map zoom.
 function rankingJumpFraction(distance,options){
  if(!options||distance<=options.rankingThreshold||distance<=options.rankingApproach)return 0;
  return 1-options.rankingApproach/distance;
 }
 // Only a pair of consecutive completed cell picks is eligible. Native
 // dblclick has an OS-dependent time limit and cannot honor a longer setting.
 function doubleClickTracker(){
  let previous=null,last=null;
  return {
   begin(){previous=last;last=null;},
   clear(){previous=last=null;},
   pick(c,event,interval,source){
    const current={x:c.x,y:c.y,px:event.clientX,py:event.clientY,at:event.timeStamp,type:event.pointerType,source};
    const elapsed=previous?current.at-previous.at:Infinity;
    const matched=!!previous&&interval>0&&elapsed>=0&&elapsed<=interval&&previous.source===source&&
     previous.type===current.type&&previous.x===c.x&&previous.y===c.y&&
     Math.hypot(current.px-previous.px,current.py-previous.py)<=(current.type==='touch'?12:5);
    last=matched?null:current;previous=null;
    return matched;
   }
  };
 }
 function advanceMotion(view,goal,velocity,dt,settings,pixelScale=1){
  const dx=goal.x-view.x,dy=goal.y-view.y,distance=Math.hypot(dx,dy),speed=Math.hypot(velocity.x,velocity.y),screenDistance=distance*pixelScale;
  if(screenDistance<=settings.positionEpsilon&&speed*pixelScale<=settings.speedEpsilon)return {x:goal.x,y:goal.y,vx:0,vy:0,done:true};
  const desiredSpeed=Math.min(settings.maxSpeed,screenDistance/(settings.responseMs/1000),Math.sqrt(2*settings.deceleration*screenDistance))/pixelScale;
  const desiredX=distance?dx/distance*desiredSpeed:0,desiredY=distance?dy/distance*desiredSpeed:0;
  const braking=desiredSpeed<speed||velocity.x*dx+velocity.y*dy<0,change=(braking?settings.deceleration:settings.acceleration)/pixelScale*dt;
  const dvx=desiredX-velocity.x,dvy=desiredY-velocity.y,dv=Math.hypot(dvx,dvy),fraction=dv?Math.min(1,change/dv):1;
  const vx=velocity.x+dvx*fraction,vy=velocity.y+dvy*fraction,x=view.x+(velocity.x+vx)*dt/2,y=view.y+(velocity.y+vy)*dt/2;
  const done=Math.hypot(goal.x-x,goal.y-y)*pixelScale<=settings.positionEpsilon&&Math.hypot(vx,vy)*pixelScale<=settings.speedEpsilon;
  return done?{x:goal.x,y:goal.y,vx:0,vy:0,done:true}:{x,y,vx,vy,done:false};
 }
 function advanceCoast(view,velocity,dt,settings,pixelScale=1){
  const speed=Math.hypot(velocity.x,velocity.y),brake=settings.dragDeceleration/pixelScale;
  if(!speed)return {x:view.x,y:view.y,vx:0,vy:0,done:true};
  const time=Math.min(dt,speed/brake),distance=speed*time-brake*time*time/2,next=Math.max(0,speed-brake*dt),factor=distance/speed;
  return {x:view.x+velocity.x*factor,y:view.y+velocity.y*factor,vx:velocity.x*next/speed,vy:velocity.y*next/speed,done:next*pixelScale<=settings.speedEpsilon};
 }
 function advanceRate(view,velocity,desired,dt,opts,pixelScale=1){
  let x=desired.x/pixelScale,y=desired.y/pixelScale;
  if(!opts.inertia)return {x:view.x+x*dt,y:view.y+y*dt,vx:x,vy:y};
  const speed=Math.hypot(x,y),limit=opts.maxSpeed/pixelScale;if(speed>limit){x*=limit/speed;y*=limit/speed;}
  const oldSpeed=Math.hypot(velocity.x,velocity.y),dx=x-velocity.x,dy=y-velocity.y,distance=Math.hypot(dx,dy),braking=speed<oldSpeed||x*velocity.x+y*velocity.y<0;
  const response=opts.responseMs?1-Math.exp(-dt*1000/opts.responseMs):1,change=(braking?opts.deceleration:opts.acceleration)/pixelScale*dt,factor=distance?Math.min(response,change/distance):1;
  const vx=velocity.x+dx*factor,vy=velocity.y+dy*factor;
  return {x:view.x+(velocity.x+vx)*dt/2,y:view.y+(velocity.y+vy)*dt/2,vx,vy};
 }
 function selectionTarget({view,area,cell,step={x:0,y:0},mini=null,pixelScale=1,settings=motionDefaults,extent={left:-30,right:30,top:-15,bottom:15}}){
  const p={x:view.x+cell.px*view.scale,y:view.y+cell.py*view.scale},base=settings.edgePadding/pixelScale;
  const left=area.x+base,right=area.x+area.w-base,top=area.y+base,bottom=area.y+area.h-base;
  const e={left:extent.left*view.scale,right:extent.right*view.scale,top:extent.top*view.scale,bottom:extent.bottom*view.scale};
  let dx=0,dy=0;
  const lead=settings.prepan?settings.lookaheadCells:0,reserve=settings.prepan?settings.prepanReserve/pixelScale:0;
  const x=p.x+step.x*view.scale*lead,y=p.y+step.y*view.scale*lead;
  if(settings.prepan&&step.x>0&&x+e.right>right-area.w*settings.edgeInsetX)dx=right-area.w*settings.edgeInsetX-reserve-x-e.right;
  else if(settings.prepan&&step.x<0&&x+e.left<left+area.w*settings.edgeInsetX)dx=left+area.w*settings.edgeInsetX+reserve-x-e.left;
  else if(p.x+e.left<left)dx=left-p.x-e.left;else if(p.x+e.right>right)dx=right-p.x-e.right;
  if(settings.prepan&&step.y>0&&y+e.bottom>bottom-area.h*settings.edgeInsetY)dy=bottom-area.h*settings.edgeInsetY-reserve-y-e.bottom;
  else if(settings.prepan&&step.y<0&&y+e.top<top+area.h*settings.edgeInsetY)dy=top+area.h*settings.edgeInsetY+reserve-y-e.top;
  else if(p.y+e.top<top)dy=top-p.y-e.top;else if(p.y+e.bottom>bottom)dy=bottom-p.y-e.bottom;
  if(mini&&settings.avoidMinimap){
   const pad=settings.minimapPadding/pixelScale,box={left:mini.x-pad,right:mini.x+mini.w+pad,top:mini.y-pad,bottom:mini.y+mini.h+pad};
   const q={x:p.x+dx,y:p.y+dy};
   if(q.x+e.right>box.left&&q.x+e.left<box.right&&q.y+e.bottom>box.top&&q.y+e.top<box.bottom){
    const candidates=[[box.left-q.x-e.right,0],[box.right-q.x-e.left,0],[0,box.top-q.y-e.bottom],[0,box.bottom-q.y-e.top]];
    const fits=candidates.filter(([a,b])=>q.x+a+e.left>=left&&q.x+a+e.right<=right&&q.y+b+e.top>=top&&q.y+b+e.bottom<=bottom);
    if(fits.length){const [a,b]=fits.sort((a,b)=>Math.hypot(...a)-Math.hypot(...b))[0];dx+=a;dy+=b;}
   }
  }
  return {x:view.x+dx,y:view.y+dy};
 }
 function limits(bounds,area,scale,fitBounds){
  const axis=(start,length,screen,size)=>{const margin=Math.min(length*scale*.1,size*.1),span=length*scale;
   if(span<=size){const center=screen+size/2-(start+length/2)*scale,extra=Math.max(0,margin-(size-span)/2);return [center-extra,center+extra];}
   return [screen+size-(start+length)*scale-margin,screen-start*scale+margin];
  };
  const ranges={x:axis(bounds.x,bounds.w,area.x,area.w),y:axis(bounds.y,bounds.h,area.y,area.h)};
  if(fitBounds&&scale<=Math.min(area.w/fitBounds.w,area.h/fitBounds.h)*(1+1e-9)){
   // Elevated terrain edges can extend beyond the coordinate rectangle. Do
   // not pull a fitted terrain overview away from its exact center.
   const x=area.x+area.w/2-(fitBounds.x+fitBounds.w/2)*scale,y=area.y+area.h/2-(fitBounds.y+fitBounds.h/2)*scale;
   for(const[key,value]of [['x',x],['y',y]]){ranges[key][0]=Math.min(ranges[key][0],value);ranges[key][1]=Math.max(ranges[key][1],value);}
  }
  return ranges;
 }
 function minimum(bounds,area,fitBounds){
  const limit=Math.max(area.w/bounds.w,area.h/bounds.h)/1.2;
  // A narrow viewport must still admit a complete terrain overview. The
  // larger valid-coordinate rectangle continues to bound later navigation.
  return fitBounds?Math.min(limit,area.w/fitBounds.w,area.h/fitBounds.h):limit;
 }
 function target(view,bounds,area,fitBounds){
  const scale=Math.max(minimum(bounds,area,fitBounds),Math.min(6,view.scale)),factor=scale/view.scale,cx=area.x+area.w/2,cy=area.y+area.h/2;
  const x=cx+(view.x-cx)*factor,y=cy+(view.y-cy)*factor,ranges=limits(bounds,area,scale,fitBounds),clamp=(v,[a,b])=>Math.max(a,Math.min(b,v));
  return {x:clamp(x,ranges.x),y:clamp(y,ranges.y),scale};
 }
 function elastic(value,[low,high],distance){
  const edge=Math.max(low,Math.min(high,value)),delta=value-edge;return edge+Math.sign(delta)*distance*(1-Math.exp(-Math.abs(delta)/distance));
 }
 function input(view,bounds,area,fitBounds){
  const ranges=limits(bounds,area,view.scale,fitBounds);return {...view,x:elastic(view.x,ranges.x,Math.max(24,area.w*.08)),y:elastic(view.y,ranges.y,Math.max(24,area.h*.08))};
 }
 function zoomScale(value,bounds,area,fitBounds){const low=minimum(bounds,area,fitBounds);return Math.exp(elastic(Math.log(Math.max(1e-6,value)),[Math.log(low),Math.log(Math.max(6,low))],.15));}
 function create({getView,getBounds,getFitBounds,getArea,onChange,getMotionSettings=()=>motionDefaults,getPixelScale=()=>1,request=fn=>requestAnimationFrame(fn),cancel=id=>cancelAnimationFrame(id),now=()=>performance.now()}){
  let frame=null,start=null,motion=null,coast=null,dragging=null,rate=null;
  const settings=()=>({...motionDefaults,...getMotionSettings()});
  function stop(){if(frame!==null)cancel(frame);frame=null;start=null;motion=null;coast=null;dragging=null;rate=null;}
  function boundedPosition(value){const b=getBounds();if(!b)return {...value};const ranges=limits(b,getArea(),getView().scale,getFitBounds?.());return {x:Math.max(ranges.x[0],Math.min(ranges.x[1],value.x)),y:Math.max(ranges.y[0],Math.min(ranges.y[1],value.y))};}
  function glideTo(value,duration,rankingOptions){
   stop();const view=getView(),goal=boundedPosition(value);
   if(!(duration>0)){Object.assign(view,goal);onChange();return;}
   const dx=goal.x-view.x,dy=goal.y-view.y;
   const jump=rankingJumpFraction(Math.hypot(dx,dy)*getPixelScale(),rankingOptions);
   if(jump){view.x+=dx*jump;view.y+=dy*jump;onChange();}
   motion={goal,from:{x:view.x,y:view.y},duration,rankingEase:rankingOptions?.rankingEase,at:now()};frame=request(tick);
  }
  function moveTo(value){
   if(motion?.duration)stop();
   const s=getView(),opts=settings(),goal=boundedPosition(value);start=null;coast=null;dragging=null;rate=null;
   if(!opts.smooth){stop();Object.assign(s,goal);onChange();return goal;}
   if(!motion&&s.x===goal.x&&s.y===goal.y)return goal;
   if(motion)motion.goal=goal;else motion={goal,vx:0,vy:0,at:now()};
   if(frame===null)frame=request(tick);return goal;
  }
  function tick(){frame=null;const s=getView(),opts=settings();
   if(rate){
    const profile=rate.profile(),at=now(),dt=Math.min(Math.max(0,at-rate.at),profile.maxFrameStepMs)/1000;rate.at=at;
    if(rate.released&&!profile.inertia){settle();return;}
    const next=advanceRate(s,{x:rate.vx,y:rate.vy},rate.target,dt,profile,getPixelScale()),position=boundedPosition(next);
    Object.assign(s,position);rate.vx=position.x===next.x?next.vx:0;rate.vy=position.y===next.y?next.vy:0;
    const idle=Math.hypot(rate.vx,rate.vy)*getPixelScale()<=profile.speedEpsilon;
    if(rate.released&&idle){settle();onChange();return;}
    onChange();if(rate&&(rate.target.x&&position.x===next.x||rate.target.y&&position.y===next.y||!idle))frame=request(tick);return;
   }
   if(coast){
    if(!opts.dragInertia){settle();return;}
    const at=now(),dt=Math.min(Math.max(0,at-coast.at),opts.maxFrameStepMs)/1000;coast.at=at;
    const next=advanceCoast(s,{x:coast.vx,y:coast.vy},dt,opts,getPixelScale()),position=boundedPosition(next);
    Object.assign(s,{x:position.x,y:position.y});coast.vx=position.x===next.x?next.vx:0;coast.vy=position.y===next.y?next.vy:0;
    const done=next.done||Math.hypot(coast.vx,coast.vy)*getPixelScale()<=opts.speedEpsilon;
    onChange();if(done)settle();else frame=request(tick);return;
   }
   if(motion?.duration){
    const {goal,from,duration,at}=motion,k=focusProgress(now()-at,duration,motion.rankingEase);
    s.x=from.x+(goal.x-from.x)*k;s.y=from.y+(goal.y-from.y)*k;
    if(k===1)motion=null;else frame=request(tick);
    onChange();return;
   }
   if(motion){
    const at=now(),dt=Math.min(Math.max(0,at-motion.at),opts.maxFrameStepMs)/1000;motion.at=at;motion.goal=boundedPosition(motion.goal);
    const next=opts.smooth?advanceMotion(s,motion.goal,{x:motion.vx,y:motion.vy},dt,opts,getPixelScale()):{...motion.goal,done:true};
    Object.assign(s,{x:next.x,y:next.y});if(next.done)motion=null;else Object.assign(motion,{vx:next.vx,vy:next.vy});
    onChange();if(motion)frame=request(tick);return;
   }
   if(!start)return;const b=getBounds(),a=getArea();if(!b){stop();return;}
   const dest=target(start.view,b,a,getFitBounds?.()),t=(now()-start.at)/1000,boundaryRate=opts.boundaryResponse,k=1-(1+boundaryRate*t)*Math.exp(-boundaryRate*t);
   s.x=start.view.x+(dest.x-start.view.x)*k;s.y=start.view.y+(dest.y-start.view.y)*k;s.scale=Math.exp(Math.log(start.view.scale)+(Math.log(dest.scale)-Math.log(start.view.scale))*k);
   if(Math.hypot(s.x-dest.x,s.y-dest.y)<=opts.boundaryPositionEpsilon&&Math.abs(Math.log(s.scale/dest.scale))<=opts.boundaryScaleEpsilon){Object.assign(s,dest);start=null;}
   onChange();if(start)frame=request(tick);
  }
  function settle(){stop();const view=getView(),bounds=getBounds(),opts=settings();if(!bounds)return;const destination=target(view,bounds,getArea(),getFitBounds?.());if(Math.hypot(view.x-destination.x,view.y-destination.y)<=opts.boundaryPositionEpsilon&&Math.abs(Math.log(view.scale/destination.scale))<=opts.boundaryScaleEpsilon)return;start={view:{x:view.x,y:view.y,scale:view.scale},at:now()};frame=request(tick);}
  function beginDrag(){stop();const s=getView(),at=now();dragging={x:s.x,y:s.y,at,moveAt:at,vx:0,vy:0,moved:false};}
  function track(view){
   if(!dragging)beginDrag();const at=now(),dt=at-dragging.at,dx=view.x-dragging.x,dy=view.y-dragging.y;
   if(dt<=0)return;
   const window=settings().dragSampleMs,blend=window?1-Math.exp(-dt/window):1;
   if(dx||dy){
    const alpha=dragging.moved?blend:1;
    dragging.vx+=(dx*1000/dt-dragging.vx)*alpha;dragging.vy+=(dy*1000/dt-dragging.vy)*alpha;
    dragging.moveAt=at;dragging.moved=true;
   }else{dragging.vx*=1-blend;dragging.vy*=1-blend;}
   Object.assign(dragging,{x:view.x,y:view.y,at});
  }
  function releaseDrag(){
   const sample=dragging,opts=settings(),view=getView(),at=now(),k=getPixelScale();dragging=null;
   const rawSpeed=Math.hypot(sample?.vx||0,sample?.vy||0),releaseSpeed=rawSpeed*k*opts.dragVelocityScale,speed=Math.min(opts.dragMaxSpeed,releaseSpeed);
   const b=getBounds(),dest=b&&target(view,b,getArea(),getFitBounds?.());
   if(!opts.dragInertia||!sample?.moved||at-sample.moveAt>opts.dragReleaseDelayMs||!speed||releaseSpeed<opts.dragMinSpeed||dest&&(Math.hypot(view.x-dest.x,view.y-dest.y)>opts.boundaryPositionEpsilon||Math.abs(Math.log(view.scale/dest.scale))>opts.boundaryScaleEpsilon)){settle();return;}
   const factor=speed/(rawSpeed*k),vx=sample.vx*factor,vy=sample.vy*factor;
   if(!Number.isFinite(vx)||!Number.isFinite(vy)){settle();return;}
   coast={vx,vy,at};start=motion=null;
   if(frame===null)frame=request(tick);
  }
  function beginRate(profile){stop();rate={profile,target:{x:0,y:0},vx:0,vy:0,at:now(),released:false};}
  function setRate(value){if(!rate)return;rate.target={...value};if(frame===null){rate.at=now();frame=request(tick);}}
  function releaseRate(){if(!rate)return;const profile=rate.profile();if(!profile.inertia||Math.hypot(rate.vx,rate.vy)*getPixelScale()<profile.minCoastSpeed){settle();return;}rate.released=true;rate.target={x:0,y:0};if(frame===null){rate.at=now();frame=request(tick);}}
  return {stop,settle,moveTo,glideTo,beginDrag,releaseDrag,beginRate,setRate,releaseRate,panBy(delta){const base=motion?.goal||getView();return moveTo({x:base.x+delta.x,y:base.y+delta.y});},get limits(){const b=getBounds();return b?limits(b,getArea(),getView().scale,getFitBounds?.()):null;},get destination(){return motion?{...motion.goal}:null;},get velocity(){return {x:rate?.vx||motion?.vx||coast?.vx||0,y:rate?.vy||motion?.vy||coast?.vy||0};},get active(){return !!start||!!motion||!!coast||!!rate;},get coasting(){return !!coast||!!rate?.released;},drag(view,{track:tracked=false}={}){if(!tracked)stop();const b=getBounds(),value=b?input(view,b,getArea(),getFitBounds?.()):view;if(tracked)track(value);return value;},zoom(value){const b=getBounds();return b?zoomScale(value,b,getArea(),getFitBounds?.()):Math.max(.06,Math.min(6,value));},clamp(fitBounds=getFitBounds?.()){stop();const b=getBounds();if(b)Object.assign(getView(),target(getView(),b,getArea(),fitBounds));}};
 }
 const api={focusProgress,rankingJumpFraction,doubleClickTracker,limits,minimum,target,input,zoomScale,create,motionDefaults,advanceMotion,advanceCoast,advanceRate,selectionTarget};root.CrateMapNavigation=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
