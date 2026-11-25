/* Real keys drive the same camera in Full/Toy; no navigation changes map data. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const out='output/navigation-motion-qa';fs.mkdirSync(out,{recursive:true});
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true}),results=[];try{
 for(const toy of [false,true])for(const en of [false,true]){
  const label=(toy?'toy':'full')+(en?'-en':'-zh'),context=await browser.newContext({viewport:{width:1800,height:1100},deviceScaleFactor:en?1.5:1}),p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/navigation-controls.js*',async route=>{const response=await route.fetch(),body=await response.text();await route.fulfill({response,body:body.replace('enabled=false','enabled=true')});});
  await p.addInitScript(lang=>localStorage.setItem('crate-atlas.language.v1',lang),en?'en':'zh-CN');await p.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:'+JSON.stringify(en?'en':'zh-CN')+'};'}));
  await p.goto(toy?'http://127.0.0.1:8789/toy/crate-atlas/index.html':'http://127.0.0.1:8792/maps.html?result=/output/selection-contacts-map/result.json');await p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
  assert(await p.locator('#navigationTuning').isVisible());if(en)assert.doesNotMatch(await p.locator('#navigationTuning').innerText(),/[\u3400-\u9fff]/);await p.locator('#navigationTuning').screenshot({path:out+'/'+label+'-panel.png'});
  assert(await p.locator('#navigationTuning input[type=number]').count()>=20);assert.equal(await p.locator('#navigationTuning input[min],#navigationTuning input[max]').count(),0);
  await p.locator('#viewMode').click();await p.locator('#minimapToggle').evaluate(e=>{if(e.getAttribute('aria-pressed')==='true')e.click();});
  const before=await p.evaluate(()=>{const v=CrateMapViewer,n=Math.floor(v.state.coordinateSpace.max/2),c=v.state.coordinateSpace.get(n,n);v.focus(c);v.navigation.stop();v.state.scale=2;v.state.x=v.area.x+v.area.w-350-c.px*2;v.state.y=v.area.y+v.area.h/2-c.py*2;v.navigation.clamp();v.draw();return{x:v.state.x,y:v.state.y,c:{x:c.x,y:c.y}};});
  await p.locator('#map').scrollIntoViewIfNeeded();await p.locator('#map').focus();
  await p.evaluate(()=>{window.motionSamples=[];window.recordMotion=true;function record(){motionSamples.push(CrateMapViewer.state.x);if(recordMotion)requestAnimationFrame(record);}requestAnimationFrame(record);});
  await p.keyboard.press('ArrowRight');const moving=await p.evaluate(()=>{const v=CrateMapViewer,c=v.state.selected;return{selected:{x:c.x,y:c.y},active:v.navigation.active,x:v.state.x,destination:v.navigation.destination,cellRight:v.state.x+c.px*v.state.scale+30*v.state.scale,edge:v.area.x+v.area.w};});
  assert.deepEqual(moving.selected,{x:before.c.x+1,y:before.c.y-1});assert(moving.active,'Camera must anticipate the edge');assert(moving.cellRight<moving.edge,'The cell is still completely inside the viewport when following begins');assert(moving.destination.x<before.x);assert(moving.x>moving.destination.x,'The camera does not jump to its final position');
  await p.waitForFunction(()=>!CrateMapViewer.navigation.active,null,{timeout:10000});
  const follow=await p.evaluate(()=>{recordMotion=false;return{x:CrateMapViewer.state.x,samples:motionSamples};});assert.equal(follow.x,moving.destination.x);assert(new Set(follow.samples.map(x=>x.toFixed(3))).size>3,'Follow motion uses intermediate frames');
  await p.locator('#simulationPlaceTab').click();
  const panBefore=await p.evaluate(()=>{const v=CrateMapViewer,c=v.state.coordinateSpace.get(Math.floor(v.state.coordinateSpace.max/2),Math.floor(v.state.coordinateSpace.max/2));v.navigation.stop();v.state.x=v.area.x+v.area.w/2-c.px*v.state.scale;v.state.y=v.area.y+v.area.h/2-c.py*v.state.scale;v.navigation.clamp();v.draw();window.navigationProbability=v.state.data.probability;return v.state.x;});
  await p.locator('#map').focus();await p.keyboard.down('ArrowRight');await p.waitForTimeout(500);await p.keyboard.up('ArrowRight');const released=await p.evaluate(()=>({x:CrateMapViewer.state.x,active:CrateMapViewer.navigation.active,destination:CrateMapViewer.navigation.destination}));assert(released.active);
  await p.waitForFunction(()=>!CrateMapViewer.navigation.active,null,{timeout:10000});const panAfter=await p.evaluate(()=>{const v=CrateMapViewer;return{x:v.state.x,selected:v.state.selected,k:v.viewport.pixelRatio/devicePixelRatio,step:v.navigationTuning.settings.panStep,unchanged:navigationProbability===v.state.data.probability,placements:v.simulation.model.plan.placements.length};});assert(panAfter.x<released.x,'The camera decelerates after release');assert(panAfter.x<panBefore);assert.equal(panAfter.selected,null);assert(panAfter.unchanged);assert.equal(panAfter.placements,0);assert(Math.abs((panBefore-panAfter.x)*panAfter.k/panAfter.step-Math.round((panBefore-panAfter.x)*panAfter.k/panAfter.step))<1e-6,'Pan steps use screen pixels');
  // Native pointer events exercise both coordinate systems and the same coast.
  await p.locator('#viewMode').click();await p.locator('#map').scrollIntoViewIfNeeded();
  async function dragPoint(mini=false){return p.evaluate(mini=>{
   const v=CrateMapViewer,s=v.state,a=v.area,r=document.getElementById('map').getBoundingClientRect(),k=Math.min(r.width/v.viewport.width,r.height/v.viewport.height),bounds=CrateMinimap.terrainRendering(s);
   v.navigation.stop();s.scale=2;s.x=a.x+a.w/2-(bounds.offsetX+bounds.width/2)*2;s.y=a.y+a.h/2-(bounds.offsetY+bounds.height/2)*2;v.navigation.clamp();v.draw();
   const m=mini?CrateMinimap.layout(bounds,a,{compact:false,players:document.getElementById('players').checked}):null;
   const x=m?m.image.x+m.image.w/2:a.x+a.w/2,y=m?m.image.y+m.image.h/2:a.y+a.h/2;
   return{x:r.left+(r.width-v.viewport.width*k)/2+x*k,y:r.top+(r.height-v.viewport.height*k)/2+y*k,k};
  },mini);}
  async function flick(point,mini=false,pause=0){
   const button=mini?'left':'right',distance=mini?18:96;await p.mouse.move(point.x,point.y);await p.mouse.down({button});
   for(let i=1;i<=6;i++){await p.waitForTimeout(16);await p.mouse.move(point.x+distance*i/6,point.y);}
   const at=await p.evaluate(()=>CrateMapViewer.state.x);if(pause)await p.waitForTimeout(pause);await p.mouse.up({button});
   const released=await p.evaluate(()=>({x:CrateMapViewer.state.x,coasting:CrateMapViewer.navigation.coasting}));
   await p.waitForFunction(()=>!CrateMapViewer.navigation.active,null,{timeout:10000});const end=await p.evaluate(()=>CrateMapViewer.state.x);return {at,released,end};
  }
  const direct=await flick(await dragPoint());assert(direct.released.coasting,'Map release keeps recent drag momentum');assert(direct.end>direct.at+5);
  const paused=await flick(await dragPoint(),false,160);assert(!paused.released.coasting);assert.equal(paused.end,paused.at,'A paused drag does not launch later');
  await p.locator('#navigation-dragInertia').uncheck();const disabled=await flick(await dragPoint());assert(!disabled.released.coasting);assert.equal(disabled.end,disabled.at);await p.locator('#navigation-dragInertia').check();
  await p.locator('#minimapToggle').click();const miniature=await flick(await dragPoint(true),true);assert(miniature.released.coasting,'Minimap motion uses the same inertial camera');assert(miniature.end<miniature.at-5);
  const click=await dragPoint(true);await p.mouse.click(click.x,click.y);assert(!(await p.evaluate(()=>CrateMapViewer.navigation.coasting)),'Click-to-center does not fling');
  await p.locator('#minimapToggle').click();const rebase=await dragPoint();await p.mouse.move(rebase.x,rebase.y);await p.mouse.down({button:'right'});await p.mouse.move(rebase.x+50,rebase.y);await p.mouse.wheel(0,-120);
  const zoomed=await p.evaluate(()=>CrateMapViewer.state.x);await p.mouse.move(rebase.x+55,rebase.y);const afterWheel=await p.evaluate(()=>CrateMapViewer.state.x);
  assert(Math.abs(afterWheel-zoomed-5/rebase.k)<1,'A wheel zoom rebases the held drag instead of flashing back');await p.mouse.up({button:'right'});await p.evaluate(()=>CrateMapViewer.navigation.stop());
  const stillExact=await p.evaluate(()=>navigationProbability===CrateMapViewer.state.data.probability&&CrateMapViewer.simulation.model.plan.placements.length===0);assert(stillExact,'All pointer navigation leaves probability and edits unchanged');
  const speed=p.locator('#navigation-maxSpeed');await speed.fill('1000000000');assert.equal(await p.evaluate(()=>CrateMapViewer.navigationTuning.settings.maxSpeed),1e9);await speed.fill('');assert.equal(await speed.inputValue(),'');assert.equal(await p.evaluate(()=>CrateMapViewer.navigationTuning.settings.maxSpeed),1e9);
  const gain=p.locator('#navigation-dragVelocityScale');await gain.fill('1000000000');assert.equal(await p.evaluate(()=>CrateMapViewer.navigationTuning.settings.dragVelocityScale),1e9);await gain.fill('');assert.equal(await gain.inputValue(),'');assert.equal(await p.evaluate(()=>CrateMapViewer.navigationTuning.settings.dragVelocityScale),1e9);
  const zone=p.locator('#navigation-edgeInsetX');await zone.fill('250');assert.equal(await p.evaluate(()=>CrateMapViewer.navigationTuning.settings.edgeInsetX),2.5);assert.equal(await zone.inputValue(),'250');const x=await p.evaluate(()=>CrateMapViewer.state.x);await p.keyboard.press('ArrowLeft');assert.equal(await p.evaluate(()=>CrateMapViewer.state.x),x,'Editing a tuning input consumes navigation keys');
  await p.locator('#navigationMotionReset').click();assert.equal(await p.evaluate(()=>CrateMapViewer.navigationTuning.settings.maxSpeed),1400);await p.locator('#navigationTuning > .region-title-tuning-header button').click();assert(await p.locator('#navigationTuning .region-title-tuning-content').isHidden());
  await p.locator('#fullscreen').click();await p.waitForFunction(()=>document.fullscreenElement===document.getElementById('canvasHost')&&document.getElementById('navigationTuning').parentElement===document.getElementById('canvasHost'));assert.equal(await p.locator('#canvasHost > #navigationTuning').count(),1);await p.locator('#fullscreen').click();await p.waitForFunction(()=>!document.fullscreenElement&&!document.getElementById('canvasHost').classList.contains('preview')&&document.getElementById('navigationTuning').parentElement===document.body);assert.equal(await p.locator('body > #navigationTuning').count(),1);
  assert.deepEqual(errors,[]);results.push({label,followFrames:follow.samples.length,panPixels:(panBefore-panAfter.x)*panAfter.k,direct,miniature,paused,disabled});await p.locator('#editTools').screenshot({path:out+'/'+label+'.png'});console.log('PASS',label,'keyboard/drag inertia, anticipatory following, minimap, pauses, disabled inertia, drafts, exact-data invariance and fullscreen tuning');await context.close();
 }
 fs.writeFileSync(out+'/results.json',JSON.stringify({status:'PASS',results},null,2));
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
