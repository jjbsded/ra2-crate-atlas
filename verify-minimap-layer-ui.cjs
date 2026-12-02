/* Navigator pixels survive glyph thresholds and failures in the map surface. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const toy=process.env.SIM_EDITION==='toy',base=process.env.SIM_BASE||'http://127.0.0.1:8767/',out=path.resolve('output/minimap-layer-qa');
(async()=>{fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1900,height:1300},deviceScaleFactor:1.5}),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base+(toy?'maps.html':'maps.html?result='+(process.env.SIM_RESULT||'/output/map-f554bd7efa5b/result.json')));
 await p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});await p.locator('#viewMode').click();await p.locator('#minimapToggle').evaluate(e=>{if(e.getAttribute('aria-pressed')!=='true')e.click();});
 const nav=p.locator('#mapNavigationCanvas');await p.locator('#map').scrollIntoViewIfNeeded();
 const signature=()=>nav.evaluate(c=>{const a=c.getContext('2d').getImageData(0,0,c.width,Math.min(28,c.height)).data;let ink=0;for(let i=3;i<a.length;i+=4)if(a[i])ink++;return {pixels:Array.from(a),ink};});
 const sameHeader=(a,b,label)=>{assert(Math.abs(a.ink-b.ink)<=Math.ceil(b.ink*.001),label+' (antialiased header edge coverage)');assert.equal(a.pixels.length,b.pixels.length);assert(a.pixels.reduce((sum,v,i)=>sum+Math.abs(v-b.pixels[i]),0)/a.pixels.length<1,label+' (GPU/CPU glyph readback rounding)');};
 for(const scale of [.84,.866,.868,.932,.936,1,1.5]){
  await p.evaluate(scale=>{const v=CrateMapViewer,s=v.state,r=s.data.rendering,a=v.area;s.scale=scale;s.x=a.x+a.w/2-r.width*scale/2;s.y=a.y+a.h/2-r.height*scale/2;v.draw();},scale);
  assert(await nav.isVisible());assert((await signature()).ink>1000);
 }
 await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(150);await p.evaluate(()=>CrateMapViewer.draw());const reference=await signature();
 assert(await p.evaluate(()=>{
  const v=CrateMapViewer,original=CrateProbability.labelSize,n=document.getElementById('mapNavigationCanvas'),c=n.getContext('2d');c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,n.width,n.height);CrateProbability.labelSize=()=>{throw Error('Navigator QA map failure');};
  try{v.draw();return false;}catch(error){return error.message==='Navigator QA map failure'&&v.state.renderFailures.at(-1).message===error.message;}
  finally{CrateProbability.labelSize=original;}
 }));sameHeader(await signature(),reference,'Map exceptions cannot erase the navigator');
 await p.evaluate(()=>{const v=CrateMapViewer,c=document.getElementById('map').getContext('2d');c.save();c.beginPath();c.rect(0,0,1,1);c.clip();c.globalAlpha=0;try{v.draw();}finally{c.restore();}});
 sameHeader(await signature(),reference,'Map alpha / clipping do not affect the independent navigator');
 await p.evaluate(()=>CrateMapViewer.draw());
 const aligned=await p.locator('#minimapClose').evaluate(e=>{const a=e.getBoundingClientRect(),b=document.getElementById('mapNavigationCanvas').getBoundingClientRect();return a.left>=b.left&&a.right<=b.right+1&&a.bottom<=b.top+1;});assert(aligned);
 const original=await nav.boundingBox();await p.locator('#minimapMinimize').click();await nav.waitFor({state:'hidden'});await p.locator('#minimapMinimize').click();assert(Math.abs((await nav.boundingBox()).height-original.height)<1);
 await p.locator('#minimapClose').click();await nav.waitFor({state:'hidden'});await p.locator('#minimapToggle').click();await nav.waitFor({state:'visible'});
 // The visual canvas never intercepts header drags or the existing buttons.
 const box=await nav.boundingBox(),handle=await p.locator('#minimapMove').boundingBox(),hx=handle.x+handle.width/2,hy=handle.y+handle.height/2;
 await p.mouse.move(hx,hy);await p.mouse.down();await p.mouse.move(hx-80,hy+40,{steps:8});await p.mouse.up();
 await p.waitForFunction(x=>document.getElementById('mapNavigationCanvas').getBoundingClientRect().x<x-30,box.x);
 const moved=await nav.boundingBox();assert(moved.y>box.y+20);assert.equal(await p.evaluate(()=>document.activeElement.id),'map');
 await p.keyboard.press('ArrowRight');await p.waitForFunction(()=>!!CrateMapViewer.state.selected&&!CrateMapViewer.navigation.active);
 assert.equal(await p.locator('#screenshot').count(),0);
 assert.deepEqual(errors,[]);await p.screenshot({path:path.join(out,(toy?'toy':'full')+'.png')});
 // The active box uses the main map even where the floating navigator covers it.
 const map=p.locator('#map');
 await map.focus();await p.keyboard.press('c');
 await p.waitForFunction(()=>document.getElementById('simulationTool').value==='selectBox');
 await map.evaluate(e=>e.scrollIntoView({block:'start'}));
 const points=await p.evaluate(()=>{
  const v=CrateMapViewer,s=v.state,r=document.getElementById('map').getBoundingClientRect();
  const panel=document.getElementById('mapNavigationCanvas').getBoundingClientRect(),vp=v.viewport;
  const scale=Math.min(r.width/vp.width,r.height/vp.height);
  const left=r.left+(r.width-vp.width*scale)/2,top=r.top+(r.height-vp.height*scale)/2;
  const c=s.cells.find(c=>c.usable&&!c.slope&&[[-3,3],[0,0],[1,-1]].every(([dx,dy])=>{
   const tile=s.lookup.get((c.x+dx)+','+(c.y+dy));return tile?.usable&&!tile.slope&&tile.level===c.level&&CrateMapRenderer.surface(tile).length&&tile.px===c.px+30*(dx-dy)&&tile.py===c.py;
  }));
  const x=panel.left+60*scale,y=panel.top+90*scale;
  s.scale=1;s.x=(x-left)/scale-c.px;s.y=(y-top)/scale-c.py;v.draw();
  return {x,y,start:x-180*scale,last:x+60*scale,cellX:c.x,cellY:c.y,camera:[s.x,s.y]};
 });
 const bounds=()=>p.evaluate(()=>{const b=CrateMapViewer.simulation.clipboardContext.selection;return b&&[b.x,b.y,b.width,b.height];});
 await p.mouse.move(points.start,points.y);await p.mouse.down();await p.mouse.move(points.x,points.y,{steps:6});
 await p.waitForFunction(()=>CrateMapViewer.simulation.clipboardContext?.selection?.width===4,null,{timeout:3000});
 assert.deepEqual(await bounds(),[points.cellX-3,points.cellY,4,4],'box updates over navigator');
 await p.mouse.move(points.last,points.y);await p.mouse.up();
 assert.deepEqual(await bounds(),[points.cellX-3,points.cellY-1,5,5],'release uses covered main-map cell');
 assert.deepEqual(await p.evaluate(()=>[CrateMapViewer.state.x,CrateMapViewer.state.y]),points.camera);
 await p.mouse.click(points.start,points.y,{button:'right'});
 assert.deepEqual(errors,[]);
 if(toy){await p.setViewportSize({width:440,height:850});await p.waitForTimeout(100);await p.evaluate(()=>CrateMapViewer.draw());assert(await nav.isVisible());const b=await nav.boundingBox();assert(b.x>=0&&b.x+b.width<=440);}
 console.log('PASS',toy?'Toy':'Full','glyph thresholds, failed / clipped map draw, navigator alignment, minimize/close, drag');
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
