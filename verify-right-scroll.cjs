'use strict';
const assert=require('node:assert/strict'),N=require('./map-navigation.js'),R=require('./right-scroll.js');
const direct={...R.defaults,rightScrollInertia:false,rightScrollEdgeAssist:false};
assert.deepEqual(R.velocity({x:40,y:-20},{x:200,y:200},{w:800,h:600},direct),{x:-600,y:300});
assert.deepEqual(R.velocity({x:3,y:-3},{x:200,y:200},{w:800,h:600},direct),{x:0,y:0});
assert.deepEqual(R.velocity({x:3,y:-3},{x:200,y:200},{w:800,h:600},{...direct,rightScrollQuantize:false}),{x:-45,y:45});
assert.deepEqual(R.velocity({x:-1,y:0},{x:3,y:200},{w:800,h:600},R.defaults),{x:300,y:0},'Original edge minimum 5, multiplier 4 and speed divisor 4');
const limits={x:[-200,200],y:[-100,100]};assert.equal(R.cursorFrame({x:0,y:0},limits),385);assert.equal(R.cursorFrame({x:0,y:100},limits),386);assert.equal(R.cursorFrame({x:-200,y:0},limits),388);assert.equal(R.cursorFrame({x:-200,y:100},limits),387);
function harness(scale=1){let time=0,id=0;const frames=new Map(),settings={...R.defaults},view={x:0,y:0,scale:1};const nav=N.create({getView:()=>view,getArea:()=>({x:0,y:0,w:1000,h:700}),getBounds:()=>({x:-5000,y:-5000,w:10000,h:10000}),getMotionSettings:()=>N.motionDefaults,getPixelScale:()=>scale,now:()=>time,request:fn=>{frames.set(++id,fn);return id;},cancel:id=>frames.delete(id),onChange(){}});return {view,nav,settings,tick(ms=16){time+=ms;const pending=[...frames.values()];frames.clear();for(const fn of pending)fn();},finish(){for(let i=0;nav.active&&i<3000;i++)this.tick();assert(!nav.active);},frames};}
for(const dt of [7,16,33]){const h=harness();h.nav.beginRate(()=>R.profile(h.settings));h.nav.setRate({x:-900,y:450});h.tick(dt);assert(h.view.x<0&&h.view.x>-900*dt/1000);for(let i=0;i<60;i++)h.tick(dt);const before=h.view.x,speed=h.nav.velocity.x;h.nav.releaseRate();assert(h.nav.coasting);h.tick(dt);assert(h.view.x<before);assert(h.nav.velocity.x>speed);h.finish();assert.equal(h.frames.size,0);}
{
 const h=harness();h.settings.rightScrollInertia=false;h.nav.beginRate(()=>R.profile(h.settings));h.nav.setRate({x:-900,y:300});for(let i=0;i<20;i++)h.tick(10);assert.equal(h.view.x,-180);assert.equal(h.view.y,60);h.nav.releaseRate();assert(!h.nav.active);assert.equal(h.frames.size,0);
 h.settings.rightScrollInertia=true;h.nav.beginRate(()=>R.profile(h.settings));h.nav.setRate({x:-900,y:0});for(let i=0;i<10;i++)h.tick();h.nav.setRate({x:900,y:0});const x=h.view.x;h.tick();assert(h.view.x<x,'Reversing input retains velocity until it brakes');h.nav.releaseRate();h.settings.rightScrollInertia=false;h.tick();assert(!h.nav.active,'Live inertia toggles apply to the released tail');
 h.nav.beginRate(()=>R.profile(h.settings));h.nav.setRate({x:1e7,y:0});h.tick(1000);assert(h.view.x<=h.nav.limits.x[1]);h.nav.releaseRate();h.finish();h.nav.moveTo({x:0,y:0});h.finish();
}
{
 const a=harness(),b=harness(2);for(const h of [a,b]){h.nav.beginRate(()=>R.profile(h.settings));h.nav.setRate({x:-900,y:200});for(let i=0;i<20;i++)h.tick();h.nav.releaseRate();h.finish();}assert(Math.abs(a.view.x-b.view.x*2)<1e-8);assert(Math.abs(a.view.y-b.view.y*2)<1e-8);
 const h=harness();h.settings.rightScrollInertia=false;h.nav.beginRate(()=>R.profile(h.settings));h.nav.setRate({x:-900,y:0});h.tick(1000);assert.equal(h.view.x,-900*.048,'Paused frames cannot jump across the map');h.nav.beginDrag();assert(!h.nav.active);assert.equal(h.frames.size,0,'Chord dragging cancels the rate loop');
}
console.log('PASS original right-scroll rate/quantization/edge assist, boundary cursors, independent inertia, release, reversal, DPI, frame budget and chord cancellation');
