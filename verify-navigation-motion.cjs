'use strict';
const assert=require('node:assert/strict'),N=require('./map-navigation.js'),K=require('./selection-keyboard.js');
assert.deepEqual(N.motionDefaults,{smooth:true,panStep:64,chordDelay:115,firstRepeatDelay:150,repeatDelay:120,maxSpeed:1400,acceleration:3000,deceleration:4000,responseMs:300,positionEpsilon:.1,speedEpsilon:1,maxFrameStepMs:48,dragInertia:true,dragMaxSpeed:600,dragDeceleration:6000,dragVelocityScale:1,dragSampleMs:10,dragReleaseDelayMs:100,dragMinSpeed:1,prepan:true,edgeInsetX:.1,edgeInsetY:.1,edgePadding:16,lookaheadCells:1.5,prepanReserve:0,avoidMinimap:true,minimapPadding:100,pagePadding:50,boundaryResponse:20,boundaryPositionEpsilon:.08,boundaryScaleEpsilon:.0001});
function harness(pixelScale=1){
 let time=0,id=0;const frames=new Map(),settings={...N.motionDefaults},view={x:0,y:0,scale:1};
 const nav=N.create({getView:()=>view,getArea:()=>({x:0,y:0,w:1000,h:700}),getBounds:()=>({x:-5000,y:-5000,w:10000,h:10000}),getMotionSettings:()=>settings,getPixelScale:()=>pixelScale,now:()=>time,request:fn=>{frames.set(++id,fn);return id;},cancel:id=>frames.delete(id),onChange(){}});
 function tick(ms=16){time+=ms;const callbacks=[...frames.values()];frames.clear();for(const fn of callbacks)fn();}
 function finish(ms=16){let count=0;while(nav.active&&count++<2000)tick(ms);assert(!nav.active,'Movement must finish');assert.equal(frames.size,0);}
 return {nav,view,settings,tick,finish,frames};
}
{
 const opts={rankingThreshold:480,rankingApproach:160},h=harness(2);
 h.nav.glideTo({x:300,y:400},150,opts);
 assert.deepEqual(h.view,{x:252,y:336,scale:1}); // 160 CSS pixels remain on the original ray.
 h.tick(75);assert(h.view.x>252&&h.view.x<300);h.finish();assert.equal(h.view.y,400);
 h.nav.glideTo({x:310,y:440},150,opts);assert.equal(h.view.x,300);h.finish();
 const arrival=t=>N.focusProgress(t,250,4);
 assert.equal(arrival(0),0);assert.equal(arrival(250),1);
 for(let t=1;t<=250;t++)assert(arrival(t)>=arrival(t-1)&&arrival(t)<=1);
 assert(600*(1-arrival(187.5))<1); // Less than one CSS pixel in the final quarter.
 assert(N.focusProgress(187.5,250,0)<arrival(187.5));
 assert.equal(N.focusProgress(125,250),.875); // Independent double-click curve.
 assert.equal(N.rankingJumpFraction(600,{rankingThreshold:600,rankingApproach:600}),0);
 assert.equal(N.rankingJumpFraction(1200,{rankingThreshold:600,rankingApproach:600}),.5);
 const picks=N.doubleClickTracker(),cell={x:8,y:5};
 const pick=(time,x=50,delay=1000)=>{picks.begin();return picks.pick(cell,{timeStamp:time,clientX:x,clientY:60,pointerType:'mouse'},delay,'map');};
 assert.equal(pick(0),false);assert.equal(pick(900),true);assert.equal(pick(920),false);
 assert.equal(pick(1100,50,100),false);assert.equal(pick(1120,80),false);
 picks.begin(); // An intervening gesture that never committed a pick.
 assert.equal(pick(1140,80),false);assert.equal(pick(1160,80),true);
}
function dragTo(h,x,y,ms=40){h.tick(ms);Object.assign(h.view,h.nav.drag({x,y,scale:h.view.scale},{track:true}));}
for(const ms of [7,16,33]){
 const h=harness();h.nav.beginDrag();dragTo(h,80,-40);dragTo(h,160,-80);assert(!h.nav.active,'Dragging follows the pointer directly');
 h.nav.releaseDrag();assert(h.nav.coasting);assert.deepEqual(h.view,{x:160,y:-80,scale:1},'Release does not jump');
 const velocity=h.nav.velocity,speed=Math.hypot(velocity.x,velocity.y);assert(Math.abs(speed-h.settings.dragMaxSpeed)<1e-8);
 let previous=speed;while(h.nav.active){h.tick(ms);const next=Math.hypot(h.nav.velocity.x,h.nav.velocity.y);assert(next<=previous+1e-8);previous=next;}
 assert(Math.abs(h.view.x-160-velocity.x*speed/(2*h.settings.dragDeceleration))<.001);assert(Math.abs(h.view.y+80-velocity.y*speed/(2*h.settings.dragDeceleration))<.001);assert.equal(h.frames.size,0);
}
{
 const h=harness();h.nav.beginDrag();dragTo(h,100,0);h.tick(101);h.nav.releaseDrag();assert(!h.nav.active,'Pausing before release prevents a delayed fling');
 h.nav.beginDrag();h.nav.releaseDrag();assert(!h.nav.coasting,'A click does not coast');
 h.settings.dragMinSpeed=40;h.nav.beginDrag();dragTo(h,101,0,100);h.nav.releaseDrag();assert(!h.nav.coasting,'A configured minimum speed filters slow precision drags');h.settings.dragMinSpeed=N.motionDefaults.dragMinSpeed;
 h.settings.dragInertia=false;h.nav.beginDrag();dragTo(h,200,0);h.nav.releaseDrag();assert(!h.nav.coasting);
 h.settings.dragInertia=true;h.settings.dragVelocityScale=0;h.nav.beginDrag();dragTo(h,300,0);h.nav.releaseDrag();assert(!h.nav.coasting);
 h.settings.dragVelocityScale=1;h.nav.beginDrag();dragTo(h,400,0);h.nav.releaseDrag();assert(h.nav.coasting);h.nav.beginDrag();assert(!h.nav.active);assert.equal(h.frames.size,0,'A new drag cancels old inertia');
 dragTo(h,500,0);h.nav.releaseDrag();h.nav.panBy({x:-64,y:0});assert(!h.nav.coasting);h.finish();assert.equal(h.view.x,436,'Keyboard movement replaces a fling');
 h.nav.beginDrag();dragTo(h,600,0);h.nav.releaseDrag();h.settings.dragInertia=false;h.tick();assert(!h.nav.active,'Disabling inertia takes effect on the next frame');
}
{
 const a=harness(),b=harness(2);for(const [h,k]of [[a,1],[b,2]]){h.nav.beginDrag();dragTo(h,80/k,20/k);dragTo(h,160/k,40/k);h.nav.releaseDrag();h.finish();}
 assert(Math.abs(a.view.x-b.view.x*2)<1e-9);assert(Math.abs(a.view.y-b.view.y*2)<1e-9,'Release velocity and deceleration use screen pixels at every DPI');
 const h=harness();h.view.x=4980;h.nav.beginDrag();dragTo(h,5090,0,20);h.nav.releaseDrag();assert(h.nav.coasting);while(h.nav.active){h.tick();assert(h.view.x<=5100);}assert.equal(h.view.x,5100,'Coasting stops at the existing map boundary');
 h.nav.beginDrag();dragTo(h,5500,0);h.nav.releaseDrag();assert(!h.nav.coasting,'Overscrolled release uses the boundary spring instead');h.finish();assert.equal(h.view.x,5100);
 h.nav.beginDrag();dragTo(h,4800,0);h.nav.releaseDrag();const x=h.view.x;h.tick(1000);assert(Math.abs(h.view.x-x)<=h.settings.dragMaxSpeed*.048,'A suspended frame has a bounded integration step');h.nav.stop();
}
for(const ms of [7,16,33]){
 const h=harness();h.nav.moveTo({x:320,y:-160});assert.deepEqual(h.view,{x:0,y:0,scale:1});h.tick(ms);assert(h.view.x>0&&h.view.x<320);let previous=h.nav.velocity;
 for(let i=0;i<20;i++){h.tick(ms);const velocity=h.nav.velocity;assert(Math.hypot(velocity.x,velocity.y)<=h.settings.maxSpeed+1e-8);assert(Math.hypot(velocity.x-previous.x,velocity.y-previous.y)<=Math.max(h.settings.acceleration,h.settings.deceleration)*ms/1000+1e-8);previous=velocity;}
 h.finish(ms);assert.deepEqual(h.view,{x:320,y:-160,scale:1});
}
{
 const h=harness();h.nav.panBy({x:64,y:0});h.tick();h.nav.panBy({x:64,y:0});assert.equal(h.nav.destination.x,128,'Repeated input extends the pending target, not a partly animated position');
 for(let i=0;i<4;i++)h.tick();const x=h.view.x,vx=h.nav.velocity.x;h.nav.moveTo({x:-128,y:0});assert.equal(h.view.x,x);assert.equal(h.nav.velocity.x,vx,'Retargeting keeps inertia');assert.equal(h.frames.size,1,'Only the latest destination is scheduled');h.finish();assert.equal(h.view.x,-128);
 h.nav.panBy({x:64,y:0});h.tick();h.nav.drag({...h.view,x:10});assert(!h.nav.active);assert.equal(h.frames.size,0,'Mouse input cancels deferred camera movement');
 h.nav.moveTo({x:80,y:0});h.settings.smooth=false;h.tick();assert.equal(h.view.x,80);assert(!h.nav.active);
 h.nav.moveTo({x:100,y:0});assert.equal(h.view.x,100);assert.equal(h.frames.size,0);
}
{
 const a=harness(),b=harness(2);a.nav.panBy({x:64,y:0});b.nav.panBy({x:32,y:0});a.tick();b.tick();assert(Math.abs(a.view.x-b.view.x*2)<1e-9,'Screen acceleration is independent of canvas scale');a.finish();b.finish();assert.equal(a.view.x,b.view.x*2);
 const h=harness();h.nav.moveTo({x:1000,y:0});h.tick(1000);assert(Math.abs(h.view.x-.5*h.settings.acceleration*(h.settings.maxFrameStepMs/1000)**2)<1e-9,'A delayed frame cannot cause a large jump');h.finish();
 h.nav.moveTo({x:1e12,y:-1e12});h.finish();const ranges=N.limits({x:-5000,y:-5000,w:10000,h:10000},{x:0,y:0,w:1000,h:700},1);assert.equal(h.view.x,ranges.x[1]);assert.equal(h.view.y,ranges.y[0]);
}
{
 const common={view:{x:0,y:0,scale:1},area:{x:0,y:0,w:1000,h:700},cell:{px:780,py:350},step:{x:60,y:0}};
 const target=N.selectionTarget(common);assert(target.x<0,'Camera anticipates movement while the complete cell is still visible');assert.equal(target.y,0);
 assert.deepEqual(N.selectionTarget({...common,settings:{...N.motionDefaults,prepan:false}}),{x:0,y:0});
 assert.equal(N.selectionTarget({...common,settings:{...N.motionDefaults,edgeInsetX:.8}}).x,-716,'Legal edge-zone values are not capped at half the viewport');
 const hidden=N.selectionTarget({...common,cell:{px:1000,py:350},step:{x:0,y:0},settings:{...N.motionDefaults,prepan:false}});assert(hidden.x<0,'Visibility correction remains enabled without anticipation');
 const underMini={...common,cell:{px:850,py:180},step:{x:0,y:0},mini:{x:800,y:100,w:180,h:120},settings:{...N.motionDefaults,prepan:false,minimapPadding:20}};
 assert.deepEqual(N.selectionTarget(underMini),{x:0,y:75});assert.deepEqual(N.selectionTarget({...underMini,settings:{...underMini.settings,avoidMinimap:false}}),{x:0,y:0});
}
{
 let time=0,id=0;const pending=new Map(),moves=[],timings={chordDelay:10,firstRepeatDelay:30,repeatDelay:20};const keys=K.create({move:()=>moves.push(time),getTimings:()=>timings,setTimer:(fn,delay)=>{pending.set(++id,{fn,at:time+delay});return id;},clearTimer:id=>pending.delete(id)});
 function advance(end){for(;;){const next=[...pending].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;pending.delete(next[0]);time=next[1].at;next[1].fn();}time=end;}
 keys.down('ArrowRight');advance(60);assert.deepEqual(moves,[10,40,60]);timings.repeatDelay=40;advance(120);assert.deepEqual(moves,[10,40,60,80,120]);keys.up('ArrowRight');assert.equal(pending.size,0);
}
console.log('PASS navigation acceleration, braking, frame budgets, retargeting, cancellation, screen scale, bounds, anticipatory following, minimap avoidance and configurable key timing');
