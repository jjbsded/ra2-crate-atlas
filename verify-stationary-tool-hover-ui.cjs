/* Exercise native shortcuts without another mouse event between tool changes. */
'use strict';
const assert=require('node:assert/strict'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1680,height:1050}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{localStorage.setItem('crate-atlas.language.v1','zh-CN');});
  const url=process.env.SIM_BASE||'http://127.0.0.1:8767/';
  await page.goto(url+'maps.html');
  if(process.env.SIM_FIXTURE){
   await page.waitForFunction(()=>!!document.getElementById('mapFile')?.onchange);
   if(process.env.SIM_EDITION==='toy')await page.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy);
   await page.locator('#mapFile').setInputFiles(process.env.SIM_FIXTURE);
   await page.waitForFunction(name=>window.CrateMapViewer?.state.data?.metadata.filename===name,require('node:path').basename(process.env.SIM_FIXTURE),{timeout:120000});
  }else if(process.env.SIM_EDITION!=='toy'){
   await page.locator('#loadHeck').click();await page.locator('#officialMapSearch').fill('xmp32s8.map');
   await page.locator('#officialMapList button').first().dblclick();
  }
  await page.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
  const map=page.locator('#map'),tip=page.locator('#simulationCursorMode');
  async function hoverMap(){
   await map.scrollIntoViewIfNeeded();await map.focus();
   const point=await page.evaluate(()=>{
    const v=CrateMapViewer,s=v.state,c=s.lookup.get('32,31')||s.cells.find(c=>c.usable&&c.surfaceVisibility===1&&v.simulation.model.placement('MTNK',c.x,c.y).allowed);
    s.scale=1.2;s.x=v.area.x+v.area.w/2-c.px*s.scale;s.y=v.area.y+v.area.h/2-c.py*s.scale;v.draw();
    const b=document.querySelector('#map').getBoundingClientRect(),k=Math.min(b.width/v.viewport.width,b.height/v.viewport.height);
    return [b.x+(b.width-v.viewport.width*k)/2+(v.area.x+v.area.w/2)*k,b.y+(b.height-v.viewport.height*k)/2+(v.area.y+v.area.h/2)*k];
   });
   await page.mouse.move(point[0]-2,point[1]);await page.mouse.move(...point);return point;
  }
  const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const visible=()=>tip.isVisible(),press=async key=>{await page.keyboard.press(key);await settle();};
  const failures=[];
  await page.locator('#simulationPlaceTab').click();await page.locator('#simulationPlaceShape').selectOption('line');
  await hoverMap();assert(await visible(),'Initial placement tooltip');
  for(const [key,operation] of [['t','move'],['t','selectBox'],['t','paste'],['t','normal'],['Shift+t','paste'],['Shift+t','selectBox'],['Shift+t','move'],['Shift+t','place']]){
   await press(key);assert.equal(await page.locator('#simulationTool').inputValue(),operation);
   const label=(await page.locator('#simulationTool option:checked').textContent()).replace(/\s*\[[^\]]+\]$/,'');
   if(!await visible()||!(await tip.textContent()).includes(label))failures.push('Placement '+key+' → '+operation);
  }
  await page.locator('#regionToggle').click();await page.locator('#regionTool').selectOption('fill');await hoverMap();await settle();
  const fillCursor=()=>map.evaluate(el=>getComputedStyle(el).cursor.includes('cursor-fill.svg'));
  assert(await fillCursor()&&await visible(),'Initial region fill cursor and tooltip');
  const original=await page.locator('#regionToolbarActive').evaluate(el=>el.value);
  for(const key of ['t','Shift+t']){
   await press(key);
   const active=await page.locator('#regionToolbarActive').evaluate(el=>el.value);
   assert.equal(active===original,key==='Shift+t');
   if(!await fillCursor()||!await visible()||!await tip.locator('[data-region="'+active+'"]').count())failures.push('Region '+key+' → '+active);
  }
  await page.locator('#regionTool').selectOption('brush-ellipse');await hoverMap();await settle();
  const preview=()=>page.locator('#regionBrushPreview').evaluate(el=>el.toDataURL());
  const before=await preview();await press('t');const after=await preview();
  const blank=await page.locator('#regionBrushPreview').evaluate(el=>{const c=document.createElement('canvas');c.width=el.width;c.height=el.height;return c.toDataURL();});
  if(after===blank||before===after)failures.push('Region brush preview and color');
  // Compare the untouched pointer with a real mouse move back to the same
  // screen pixel. This detects a preview that exists but follows the old tile.
  let point=await hoverMap();
  const mouseReference=async(read,label)=>{
   const stationary=await read();
   await page.mouse.move(point[0]+2,point[1]);await page.mouse.move(...point);await settle();
   assert.deepEqual(await read(),stationary,label);
  };
  const quiet=async()=>{await page.waitForFunction(()=>!CrateMapViewer.navigation.active&&!CrateMapViewer.state.navigating);await settle();};
  const regionCheck=async(label)=>{
   assert.equal(await visible(),true,label+' tooltip');
   assert.notEqual(await preview(),blank,label+' visible footprint');await mouseReference(preview,label);
  };
  const wheel=async delta=>{
   const scale=await page.evaluate(()=>CrateMapViewer.state.scale);
   await page.mouse.wheel(0,delta);
   await page.waitForFunction(scale=>CrateMapViewer.state.scale!==scale,scale);await quiet();
  };
  await wheel(-220);await regionCheck('region after wheel zoom');
  await press('r');assert(await fillCursor());await wheel(130);assert(await fillCursor(),'fill cursor after wheel zoom');
  await press('q');await press('ArrowRight');await quiet();await regionCheck('region after keyboard pan and inertia');
  await press('=');await quiet();await regionCheck('region after keyboard zoom');
  await page.keyboard.down('Control');const width=await page.locator('#regionWidth').inputValue();
  await page.mouse.wheel(0,-100);await page.waitForFunction(w=>document.querySelector('#regionWidth').value!==w,width);
  await page.keyboard.up('Control');await settle();await regionCheck('Ctrl+wheel brush resize');
  await page.mouse.down({button:'right'});await page.mouse.move(point[0]+20,point[1]);point=[point[0]+20,point[1]];
  await page.mouse.up({button:'right'});await quiet();await regionCheck('region after right pan release');
  await page.evaluate(()=>window.scrollBy(0,32));await settle();await regionCheck('page scroll');
  await page.setViewportSize({width:1600,height:1050});await settle();await regionCheck('viewport resize');
  await page.evaluate(()=>document.getElementById('regionColorOverlay').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));await settle();
  assert(!await visible(),'layer switched off');await page.evaluate(()=>document.getElementById('regionColorOverlay').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));
  await settle();await regionCheck('layer switched on again');

  const clickWithoutMoving=id=>page.locator('#'+id).evaluate(el=>el.click());
  await press('r');assert(await fillCursor());
  await clickWithoutMoving('regionEyedropper');await settle();
  assert(await map.evaluate(el=>el.classList.contains('simulation-eyedropper'))&&!await fillCursor(),'manual eyedropper supersedes fill');
  await clickWithoutMoving('regionEyedropper');await settle();assert(await fillCursor(),'manual eyedropper releases fill');await press('q');
  await clickWithoutMoving('loadHeck');await page.waitForFunction(()=>document.querySelector('#officialMapsDialog').open);
  await page.waitForFunction(()=>document.querySelector('#simulationCursorMode').hidden);
  await clickWithoutMoving('officialMapClose');await settle();await regionCheck('dismissed map picker');
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await settle();assert(!await visible(),'blur hides preview');
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await settle();await regionCheck('window focus restored');
  await clickWithoutMoving('fullscreen');await settle();await regionCheck('enter full screen');
  await clickWithoutMoving('fullscreen');await settle();await regionCheck('exit full screen');

  await map.focus();await press('d');await page.waitForFunction(()=>CrateMapViewer.state.probabilityPolicyPublished==='opening');await settle();
  await regionCheck('rebuilt probability and region data');
  const mini=page.locator('#mapNavigationCanvas');
  if(!await mini.isVisible())await clickWithoutMoving('minimapToggle');
  const box=await mini.boundingBox();point=[box.x+box.width/2,box.y+box.height/2];
  await page.mouse.move(...point);await settle();
  assert(!await visible(),'minimap must occlude tool preview');
  await clickWithoutMoving('minimapToggle');await settle();await regionCheck('terrain revealed by closing minimap');
  await clickWithoutMoving('minimapToggle');await settle();assert(!await visible(),'reopened minimap hides preview');
  point=await hoverMap();await map.focus();
  await press('1');
  for(let i=0;i<4;i++)await press('t');
  await press('q');
  assert.equal(await page.locator('#simulationTool').inputValue(),'normal');
  await page.evaluate(()=>{
   // Record the actual screen-space rings painted by the operation preview.
   const sim=CrateMapViewer.simulation,draw=sim.draw,path=CrateOccupancyOverlay.path;
   sim.draw=function(ctx){
    window.footprints=[];
    CrateOccupancyOverlay.path=(ctx,rings,radius)=>{window.footprints.push(rings);return path(ctx,rings,radius);};
    try{return draw(ctx);}finally{CrateOccupancyOverlay.path=path;}
   };
  });
  point=await hoverMap();await settle();
  const footprints=()=>page.evaluate(()=>window.footprints);
  await wheel(-160);await press('ArrowRight');await quiet();
  assert((await footprints()).length,'simulation footprint after pan');await mouseReference(footprints,'simulation pan target');
  await page.keyboard.down('Control');await settle();assert(await map.evaluate(el=>el.classList.contains('simulation-eyedropper')));
  await press('ArrowLeft');await quiet();
  const sample=()=>tip.evaluate(el=>[el.hidden,el.dataset.sample,el.textContent]);
  await mouseReference(sample,'eyedropper after pan');
  await page.mouse.down({button:'right'});await page.mouse.move(point[0]+16,point[1]);point=[point[0]+16,point[1]];
  await page.mouse.up({button:'right'});await quiet();
  assert(await map.evaluate(el=>el.classList.contains('simulation-eyedropper')),'held Ctrl restores eyedropper after right pan');
  await page.keyboard.up('Control');await settle();
  await page.mouse.move(0,0);await press('t');assert(!await visible(),'Off-map tooltip must stay hidden');
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  console.log('PASS stationary tool/region cycling, wheel and keyboard zoom, brush resizing, keyboard and right-button pan, inertia, scrolling, viewport resizing, fullscreen, modal and minimap occlusion, layer toggles, simulation footprint, eyedropper and off-map suppression');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
