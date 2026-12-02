/* The 2D/3D workspace shares a detachable navigator without replacing the editor DOM. */
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const loadMapFixture=require('./verify-load-map-fixture.cjs');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error('Browser:',e.message);});
  // Observe the same camera footprint the minimap consumes, independently of its pixels.
  await page.route('**/terrain3d.js*',async route=>{
   const res=await route.fetch();await route.fulfill({response:res,body:await res.text()+`
    {const makeCache=CrateTerrain3DCache.create;
     CrateTerrain3DCache.create=options=>{
      const store=makeCache(options),read=store.read;store.read=async tile=>{
       const detail=await read(tile);if(window.slowTerrain!==false)await new Promise(done=>setTimeout(done,240));return detail;
      };return store;
     };
     const create=CrateTerrain3D.create;CrateTerrain3D.create=options=>create({...options,onViewport(points,cell){
      window.testViewport=points;window.testPose=cell;
      (window.testCameraFrames??=[]).push(points.flatMap(p=>[p.x,p.y]));
      options.onViewport(points,cell);
    }});}`});
  });
  const toy=process.env.SIM_EDITION==='toy',base=process.env.SIM_BASE||'http://127.0.0.1:8767/';
  const fixture=process.env.SIM_FIXTURE||(toy?'output/simulation-base-20261104/source.map':null);
  await page.goto(base+(toy?'index.html':fixture?'maps.html':'maps.html?result='+encodeURIComponent(process.env.SIM_RESULT||'/output/simulation-base-20261104/result.json')));
  if(fixture)await loadMapFixture(page,fixture);
  else await page.waitForFunction(()=>window.CrateMapViewer?.state.cells.length&&!CrateMapViewer.state.busy,null,{timeout:120000});
  const el=id=>page.locator('#'+id),mini=el('mapNavigationCanvas'),stage=el('terrain3dStage'),open=el('terrain3dOpen');
  await el('viewMode').click();
  await el('map').scrollIntoViewIfNeeded();
  if(await page.evaluate(()=>!!CrateMapViewer.state.selected))await el('map').click({button:'right',position:{x:80,y:160}});
  assert.equal(await page.evaluate(()=>CrateMapViewer.state.selected),null);
  assert(await open.isEnabled());
  await open.scrollIntoViewIfNeeded();
  await page.evaluate(()=>{
   const v=CrateMapViewer,s=v.state;
   const a=v.area,c=s.cells.find(c=>c.slope&&c.usable)||s.cells[Math.floor(s.cells.length/2)];
   const other=s.cells.find(q=>Math.hypot(c.x-q.x,c.y-q.y)>15);
   v.focus(other);
   s.scale=2.1;
   const px=c.px+4,py=c.py-3;
   s.x=a.x+a.w/2-px*s.scale;s.y=a.y+a.h/2-py*s.scale;v.draw();
   window.test2d={node:document.querySelector('#map'),x:s.x,y:s.y,scale:s.scale,selected:[other.x,other.y]};
   window.testExpected={px,py,scale:s.scale*v.viewport.pixelRatio/devicePixelRatio};
  });
  const switchBounds=button=>button.evaluate(e=>{
   const box=e.getBoundingClientRect(),host=document.querySelector('#mapViews').getBoundingClientRect(),css=getComputedStyle(e);
   return [box.right-host.right,box.top-host.top,box.width,box.height,css.backgroundColor,css.color];
  });
  const miniOffset=()=>mini.evaluate(e=>{
   const m=e.getBoundingClientRect(),c=document.querySelector('#map').getBoundingClientRect();return [m.left-c.left,m.top-c.top];
  });
  if(await mini.isHidden())await el('minimapToggle').click();
  const defaultOffset=await miniOffset(),mode2d=await el('probabilityToggle').getAttribute('data-mode');
  const desktopBounds=await switchBounds(open);
  await open.click();
  assert.deepEqual(await switchBounds(el('terrain3dClose')),desktopBounds);
  assert.equal(await page.locator('.terrain3d-gesture').count(),0);
  await page.waitForFunction(()=>window.testViewport?.length===4,null,{timeout:60000});
  assert.equal(await el('terrain3dError').textContent(),'');
  const metrics=await page.evaluate(()=>{
   const v=CrateMapViewer,coords=document.querySelector('#terrain3dDetail').textContent.match(/\((\d+), (\d+)\)/),c=v.state.lookup.get(coords.slice(1).join(','));
   const [ox,oy]=v.state.data.rendering.origin,{x,y,level,scale}=testPose;
   const width=document.querySelector('#terrain3dCanvas').clientWidth,edge=Math.hypot(testViewport[0].x-testViewport[1].x,testViewport[0].y-testViewport[1].y);
   return {error:Math.hypot(ox+30*(x-y)-testExpected.px,oy+15*(x+y-level)-testExpected.py),
    scaleError:Math.abs(width/edge/(30*Math.SQRT2)-testExpected.scale),selected:[c.x,c.y].join()===test2d.selected.join(),
    inert:document.querySelector('#simulationPanel').inert,outer:!!document.querySelector('#regionSummary').closest('#mapViews'),modal:!!document.querySelector('dialog[open]')};
  });
  assert(metrics.error<.00001&&metrics.scaleError<.00001&&metrics.selected,JSON.stringify(metrics));assert(metrics.inert&&!metrics.outer&&!metrics.modal);
  assert(await el('simulationPanel').isVisible());assert(await el('mapAside').isVisible());
  assert.equal(await el('terrain3dLayoutTuning').count(),0);
  const terrainMode=()=>el('probabilityToggle').getAttribute('data-mode');
  assert.deepEqual(await miniOffset(),defaultOffset);
  assert.equal(await terrainMode(),mode2d);
  await page.waitForFunction(()=>{
   const b=document.querySelector('#terrain3dBackdrop'),s=document.querySelector('#terrain3dStage').dataset;
   return !b.hidden&&+s.readyChunks>0&&+s.visibleChunks>+s.readyChunks;
  },null,{timeout:60000});
  assert(await el('terrain3dBackdrop').evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)));
  await el('terrain3dLeft').click();await page.waitForFunction(()=>document.querySelector('#terrain3dBackdrop').hidden);
  await page.evaluate(()=>{window.slowTerrain=false;});
  const beforeMode=await terrainMode();
  await el('probabilityToggle').click();assert.notEqual(await terrainMode(),beforeMode);
  await el('terrain3dClose').press('Shift+Space');assert.equal(await terrainMode(),beforeMode);
  assert.deepEqual(await page.locator('.map-window-actions button:visible').evaluateAll(nodes=>nodes.map(n=>n.id)),['minimapToggle','wideView','fullscreen','terrain3dClose']);
  const normalWidth=(await stage.boundingBox()).width;
  await el('wideView').click();
  assert(await el('simulationPanel').isHidden()&&await el('mapAside').isHidden());
  const wideWidth=(await stage.boundingBox()).width;assert(wideWidth>normalWidth+150);
  await el('fullscreen').click();await page.waitForFunction(()=>document.fullscreenElement?.id==='canvasHost');
  assert(await stage.isVisible());assert(Math.abs((await el('canvasHost').boundingBox()).height-1000)<2);
  await el('terrain3dClose').click();assert(await open.isVisible());assert(await page.evaluate(()=>!!document.fullscreenElement));
  await open.click();await page.waitForFunction(()=>!document.querySelector('#terrain3dStage').classList.contains('is-loading'));
  await page.waitForFunction(()=>{
   const s=document.querySelector('#terrain3dStage').dataset,b=document.querySelector('#terrain3dBackdrop');
   return +s.visibleChunks>0&&s.readyChunks===s.visibleChunks&&b.hidden&&b.width===0;
  },null,{timeout:90000});
  const tall=await stage.boundingBox();assert(tall.height>800,JSON.stringify(tall));
  await el('terrain3dCanvas').press('Escape');await page.waitForFunction(()=>!document.fullscreenElement);
  assert(await stage.isVisible());assert.equal(await el('wideView').getAttribute('aria-pressed'),'true');
  await el('terrain3dClose').click();assert(await el('mapAside').isHidden());
  await el('wideView').click();assert(await el('mapAside').isVisible());
  await open.click();await page.waitForFunction(()=>!document.querySelector('#terrain3dStage').classList.contains('is-loading'));
  async function checkRows(){
   assert.equal(await page.locator('#terrain3dMarkers,#terrain3dDecorations,#terrain3dRelief,.terrain3d-toolbar').count(),0);
   for(const id of ['sceneToggle','editUndo','editRedo'])assert(await el(id).isHidden(),id);
   const heights=await page.locator('.map-header :is(#terrain3dReset,#terrain3dLeft,#terrain3dRight,#terrain3dCrate,#probabilityToggle)').evaluateAll(nodes=>nodes.map(node=>node.getBoundingClientRect().height));
   assert.equal(heights.length,5);assert(heights[0]>0&&heights.every(h=>h===heights[0]));
   assert(await el('terrain3dDetail').isHidden());
   const delta=await page.evaluate(()=>{
    const v=CrateMapViewer,a=v.area,port=v.viewport,c=document.querySelector('#map').getBoundingClientRect();
    const scale=Math.min(c.width/port.width,c.height/port.height),r=document.querySelector('#terrain3dStage').getBoundingClientRect();
    return Math.max(Math.abs(r.x-c.x-(c.width-port.width*scale)/2-a.x*scale),Math.abs(r.y-c.y-(c.height-port.height*scale)/2-a.y*scale),
     Math.abs(r.width-a.w*scale),Math.abs(r.height-a.h*scale));
   });assert(delta<1.1,'3D stage deviates from 2D map by '+delta+' CSS px');
   if((await page.viewportSize()).width>600)assert(await el('legendFilters').isVisible());
  }
  await checkRows();
  await page.evaluate(()=>{test2d.x=CrateMapViewer.state.x;test2d.y=CrateMapViewer.state.y;});
  const poses=()=>page.evaluate(()=>testCameraFrames),canvas=el('terrain3dCanvas');
  const original=(await poses()).at(-1);
  async function smooth(action){
   const n=(await poses()).length;
   await action();
   await page.waitForFunction(n=>testCameraFrames.length>=n+3,n);
   await page.waitForFunction(()=>!CrateIdleWork.blocked&&testCameraFrames.length>0,null,{timeout:45000});
   const all=await poses();
   assert.notDeepEqual(all[n],all.at(-1),'Expected intermediate and final camera footprints to differ');
   return all.at(-1);
  }
  const orbit=await smooth(()=>el('terrain3dLeft').click());
  assert.notDeepEqual(orbit,original);
  const pan=await smooth(()=>el('terrain3dLeft').press('ArrowRight'));
  const shift=pan.map((v,i)=>v-orbit[i]);assert(Math.abs(shift[0])+Math.abs(shift[1])>.1);
  assert(shift.every((v,i)=>Math.abs(v-shift[i%2])<1e-6),'Keyboard pan translates all four viewport corners equally');
  const rotated=await smooth(()=>canvas.press('Shift+ArrowRight'));
  assert(Math.abs((rotated[2]-rotated[0])-(pan[2]-pan[0]))>.01,'Shift+arrow rotates the viewport');
  await smooth(()=>canvas.dragTo(canvas,{sourcePosition:{x:500,y:180},targetPosition:{x:560,y:200}}));
  await smooth(async()=>{
   await canvas.hover({position:{x:560,y:200}});const pointer=await canvas.boundingBox();
   await page.mouse.down({button:'right'});await page.mouse.move(pointer.x+620,pointer.y+230,{steps:4});await page.mouse.up({button:'right'});
  });
  const previousSelection=await el('terrain3dDetail').textContent();
  const centerBefore=await page.evaluate(()=>testPose);
  const restored=await smooth(()=>canvas.click({button:'middle',position:{x:520,y:190}}));
  assert.equal(await el('terrain3dDetail').textContent(),previousSelection);
  const centerAfter=await page.evaluate(()=>testPose);
  assert(Math.hypot(centerBefore.x-centerAfter.x,centerBefore.y-centerAfter.y)<.001,'Middle click keeps the center ground point');
  assert(Math.abs(Math.abs(restored[2]-restored[0])-Math.abs(restored[3]-restored[1]))<1e-6,'Restored game yaw');
  if(await mini.isHidden())await el('minimapToggle').click();
  await mini.scrollIntoViewIfNeeded();const b=await mini.boundingBox();
  await smooth(()=>page.mouse.click(b.x+b.width*.64,b.y+b.height*.32));
  assert.deepEqual(await page.evaluate(()=>[CrateMapViewer.state.x===test2d.x,CrateMapViewer.state.y===test2d.y]),[true,true]);
  const lastDetail=await el('terrain3dDetail').textContent();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'terrain3dCanvas');
  await smooth(()=>page.keyboard.press('ArrowRight'));assert.equal(await el('terrain3dDetail').textContent(),lastDetail);
  await smooth(()=>canvas.dispatchEvent('wheel',{deltaY:180}));
  await smooth(()=>el('terrain3dRight').click());
  await el('minimapMinimize').click();await page.waitForFunction(()=>document.querySelector('#mapNavigationCanvas').getBoundingClientRect().height<75);
  await el('minimapMinimize').click();
  await mini.scrollIntoViewIfNeeded();
  const tab=page.locator('.map-minimap-tab'),body=page.locator('.map-minimap-body');
  assert.deepEqual(await tab.locator('button').evaluateAll(ns=>ns.map(n=>n.id)),['minimapMove','minimapMinimize','minimapClose']);
  async function dragFrom(x,y,dx,dy){
   await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:5});await page.mouse.up();
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   assert.equal(await page.evaluate(()=>document.activeElement.id),'terrain3dCanvas');
  }
  let from=await mini.boundingBox(),grab=await el('minimapMove').boundingBox();
  await dragFrom(grab.x+grab.width/2,grab.y+grab.height/2,-95,30);
  assert(Math.abs((await mini.boundingBox()).x-from.x+95)<1.5);
  const tb=await tab.boundingBox();from=await mini.boundingBox();await dragFrom(tb.x+3,tb.y+tb.height/2,-18,10);
  assert(Math.abs((await mini.boundingBox()).x-from.x+18)<1.5);
  for(const corner of ['nw','ne','sw','se']){
   const west=corner.endsWith('w'),north=corner.startsWith('n');
   const before=await body.boundingBox(),k=await page.locator('[data-corner='+corner+']').boundingBox();
   const sign=north?1:-1,dx=sign*(west?-24:24),dy=sign*(north?-24:24)*before.height/before.width;
   await dragFrom(k.x+k.width/2,k.y+k.height/2,dx,dy);
   const after=await body.boundingBox();
   assert(Math.abs(after.width-before.width-sign*24)<2,JSON.stringify({corner,before,after}));
   assert(Math.abs(after.height/after.width-before.height/before.width)<.002);
   assert(Math.abs(west?before.x+before.width-after.x-after.width:before.x-after.x)<2);
   assert(Math.abs(north?before.y+before.height-after.y-after.height:before.y-after.y)<2);
  }
  const xy={x:tall.width*.46,y:150};await canvas.scrollIntoViewIfNeeded();
  await canvas.click({button:'right',position:xy});assert.equal(await page.evaluate(()=>CrateMapViewer.state.selected),null);
  const cbox=await canvas.boundingBox();xy.x=cbox.width/2;xy.y=cbox.height/2;
  await canvas.click({position:xy});assert(await page.evaluate(()=>!!CrateMapViewer.state.selected));
  // Two separate picks toggle selection; a double-click centers the camera.
  await page.waitForTimeout(Number(await el('cellFocusTuningdoubleInterval').inputValue())+20);
  await canvas.click({position:xy});assert.equal(await page.evaluate(()=>CrateMapViewer.state.selected),null);
  await el('minimapToggle').click();await mini.waitFor({state:'hidden'});await el('minimapToggle').click();await mini.waitFor();
  const settings=page.locator('#mapDisplaySettings>summary'),wasOpen=await settings.evaluate(e=>e.parentNode.open);
  await settings.click();assert.notEqual(await settings.evaluate(e=>e.parentNode.open),wasOpen);await settings.click();
  await el('cacheDebugToggle').scrollIntoViewIfNeeded();
  assert(await el('cacheDebugToggle').evaluate(e=>{const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}));
  await el('terrain3dClose').click();assert(await open.isVisible());
  const flat=await page.evaluate(()=>{
   const v=CrateMapViewer,a=v.area,s=v.state,[ox,oy]=s.data.rendering.origin,{x,y,level,scale}=testPose;
   return {sameNode:document.querySelector('#map')===test2d.node&&!document.querySelector('#map2dSurface').inert,
    px:(a.x+a.w/2-s.x)/s.scale,py:(a.y+a.h/2-s.y)/s.scale,scale:s.scale*v.viewport.pixelRatio/devicePixelRatio,
    delta:Math.hypot((a.x+a.w/2-s.x)/s.scale-ox-30*(x-y),(a.y+a.h/2-s.y)/s.scale-oy-15*(x+y-level)),
    zoomDelta:Math.abs(s.scale*v.viewport.pixelRatio/devicePixelRatio-scale)};
  });assert(flat.sameNode&&flat.delta<1e-6&&flat.zoomDelta<1e-6,JSON.stringify(flat));
  await page.evaluate(()=>{window.testViewport=null;});
  await open.click();await page.waitForFunction(()=>testViewport?.length);
  const again=await page.evaluate(()=>{const [ox,oy]=CrateMapViewer.state.data.rendering.origin,{x,y,level,scale}=testPose;return {px:ox+30*(x-y),py:oy+15*(x+y-level),scale};});
  assert(Math.hypot(again.px-flat.px,again.py-flat.py)<1e-6&&Math.abs(again.scale-flat.scale)<1e-6);
  await el('regionRankingTab').click();
  const first=page.locator('#crateRankList button[data-key]').first();
  await first.click();const key=await first.getAttribute('data-key');
  const selected=()=>page.evaluate(()=>{const c=CrateMapViewer.state.selected;return c?.x+','+c?.y;});
  assert.equal(await selected(),key);
  assert((await el('terrain3dDetail').textContent()).includes('('+key.replace(',',', ')+')'));
  await el('terrain3dCanvas').focus();await page.keyboard.press('n');
  assert.notEqual(await selected(),key);
  await el('regionDetailsTab').click();assert(!(await el('cellAside').innerText()).includes('点击格子查看详情'));
  await el('terrain3dClose').click();
  // Re-enter from an active editor, then check that 2D-only keys cannot change its tool.
  await el('map').focus();await page.keyboard.press('c');
  await page.waitForFunction(()=>document.querySelector('#simulationTool').value==='selectBox');
  await open.click();await page.waitForFunction(()=>!document.querySelector('#terrain3dStage').classList.contains('is-loading'));
  await el('regionEditorTab').click();assert(await el('regionEditor').evaluate(e=>e.inert));
  await el('terrain3dCanvas').focus();
  await page.keyboard.press('Escape');
  assert(await open.isVisible());assert.equal(await el('simulationTool').inputValue(),'selectBox');
  await page.setViewportSize({width:440,height:850});
  const narrowBounds=await switchBounds(open);
  await open.click();await page.waitForFunction(()=>!document.querySelector('#terrain3dStage').classList.contains('is-loading'));
  const size=await el('terrain3dDialog').boundingBox();assert(size.width<=440);await checkRows();
  assert.deepEqual(await switchBounds(el('terrain3dClose')),narrowBounds);
  const bar=page.locator('.map-header-controls');await bar.evaluate(e=>e.scrollLeft=e.scrollWidth);
  assert.deepEqual(await switchBounds(el('terrain3dClose')),narrowBounds);
  assert(await el('terrain3dClose').isVisible());await el('terrain3dClose').click();
  assert.deepEqual(errors,[]);console.log('PASS',toy?'Toy':'Full','inline 3D, viewport center, layout, minimap camera/drag/corner resizing, keyboard focus and deselection',metrics);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
