/* Check independent inspector subjects, editing controls and right-button gestures in a packaged map viewer. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1600,height:1050}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:"globalThis.CrateLanguageSettings={saved:'en'}"}));
  await page.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','en'));
  const el=id=>page.locator('#'+id),click=id=>el(id).click(),wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:60000});
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.getElementById('mapFile')?.onchange);
  if(process.env.SIM_EDITION==='toy')await wait(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy);
  await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  await wait(name=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy&&CrateMapViewer.state.data.metadata.filename===name,path.basename(process.env.SIM_FIXTURE));
  await click('viewMode');
  if(await el('minimapToggle').getAttribute('aria-pressed')==='true')await click('minimapToggle');
  const point=async(x=32,y=31)=>{
   await el('map').scrollIntoViewIfNeeded();
   return page.evaluate(([x,y])=>{
    const v=CrateMapViewer,s=v.state,c=s.lookup.get(x+','+y),a=v.area;
    s.scale=1.2;s.x=a.x+a.w/2-c.px*s.scale;s.y=a.y+a.h/2-c.py*s.scale;v.draw();
    const r=document.getElementById('map').getBoundingClientRect(),k=Math.min(r.width/v.viewport.width,r.height/v.viewport.height);
    return [r.x+(r.width-v.viewport.width*k)/2+(a.x+a.w/2)*k,r.y+(r.height-v.viewport.height*k)/2+(a.y+a.h/2)*k];
   },[x,y]);
  };
  const mode=()=>page.evaluate(()=>CrateMapViewer.state.editMode);
  const right=async()=>page.mouse.click(...await point(),{button:'right'});
  const headings=()=>el('placementRegionDetails').locator('h2').allTextContents();
  await click('regionToggle');await click('regionAdd');
  await el('regionName').fill('Painted region');await el('regionName').blur();
  await page.mouse.click(...await point());await click('regionAdd');await el('regionName').fill('Brush target');await el('regionName').blur();
  await click('placementStatsTab');await click('lockAsideTab');
  await wait(()=>document.getElementById('regionLastDetails').textContent.includes('Brush target'));
  assert.deepEqual(await headings(),['Current brush region','Region under pointer']);
  await page.mouse.move(...await point());await wait(()=>document.getElementById('regionPointerDetails').textContent.includes('Painted region'));
  await right();assert.equal(await mode(),null);
  await wait(()=>document.getElementById('regionLastTitle').textContent==='Selected region');
  assert.deepEqual(await headings(),['Selected region','Region under pointer']);
  await page.mouse.click(...await point());await wait(()=>document.getElementById('regionLastDetails').textContent.includes('Painted region'));
  await page.mouse.move(1,1);
  await wait(()=>document.getElementById('regionPointerDetails').textContent==='Pointer is outside the map cells');
  assert((await el('regionLastDetails').textContent()).includes('Painted region'));
  await right();await wait(()=>!CrateMapViewer.state.selected&&document.getElementById('regionLastDetails').textContent==='No tile selected');
  await click('simulationPlaceTab');await wait(()=>CrateMapViewer.simulation.active);
  assert.deepEqual(await headings(),['Region under pointer','Last placement region']);
  const method=el('simulationPlaceShape');
  await method.selectOption('box-game');
  for(const tool of ['normal','chrono','magnet','restore','place']){
   await el('simulationTool').selectOption(tool,{force:true});
   assert.equal(await method.inputValue(),'box-game');assert(await method.isEnabled());
  }
  await el('simulationTool').selectOption('move',{force:true});
  assert(await el('simulationChoice').isHidden());
  assert(await el('simulationMoveIgnore').evaluate(e=>!!e.closest('.simulation-primary')));
  for(const id of ['simulationPlaceShape','simulationPlaceSize','simulationShape']){
   assert(await el(id).isVisible(),id+' should stay visible');assert(await el(id).isDisabled(),id+' should be disabled');
  }
  assert(await el('simulationMoveIgnore').isVisible()&&await el('simulationMoveIgnore').isEnabled());
  for(const width of [1440,1024,390]){
   await page.setViewportSize({width,height:1050});
   const heights=await page.evaluate(()=>{
    const tool=document.getElementById('simulationTool'),target=document.getElementById('simulationTarget'),samples=[];
    for(const operation of ['place','move','chrono']){
     tool.value=operation;tool.dispatchEvent(new Event('change',{bubbles:true}));
     for(const scope of ['*','-','@active']){
      target.value=scope;target.dispatchEvent(new Event('change',{bubbles:true}));
      samples.push(document.getElementById('editTools').getBoundingClientRect().height);
     }
    }
    return samples;
   });
   assert(Math.max(...heights)-Math.min(...heights)<1,'Toolbar changed height at '+width+'px');
  }
  await page.setViewportSize({width:1600,height:1050});await el('simulationTool').selectOption('move',{force:true});
  await el('simulationTarget').selectOption('*');
  for(const task of [null,'regionToggle']){
   if(task)await click(task);await click('regionDetailsTab');
   for(const [x,y] of [[32,31],[34,32]]){
    const p=await point(x,y);await page.mouse.move(p[0]-2,p[1]);await page.mouse.move(...p);
    await wait(coord=>document.getElementById('selectedCoord').textContent===coord,x+', '+y);
    assert.equal(await page.evaluate(()=>CrateMapViewer.state.selected),null);
   }
   await page.mouse.move(1,1);await wait(()=>document.getElementById('cellInfo').textContent==='Point to a map tile to inspect it.');
   const active=await mode(),[x,y]=await point();
   await page.mouse.move(x,y);await page.mouse.down({button:'right'});await page.mouse.move(x+35,y);await page.mouse.move(x,y);await page.mouse.up({button:'right'});assert.equal(await mode(),active);
   await page.mouse.down({button:'right'});await page.mouse.down();await page.mouse.move(x+5,y+3);await page.mouse.up();await page.mouse.up({button:'right'});assert.equal(await mode(),active);
  }
  await right();assert.equal(await mode(),null);
  await page.mouse.click(...await point());await page.mouse.move(1,1);
  assert.equal(await el('selectedCoord').textContent(),'32, 31');await right();assert.equal(await page.evaluate(()=>CrateMapViewer.state.selected),null);
  await click('simulationPlaceTab');await el('simulationTool').selectOption('place',{force:true});
  for(const [button,popup] of [['simulationToolChoice','simulationToolOptions'],['simulationChoice','simulationChoices']]){
   await click(button);
   const onTop=await el(popup).evaluate(menu=>{
    const r=menu.getBoundingClientRect(),canvas=document.getElementById('map').getBoundingClientRect();
    const y=Math.min(r.bottom-2,innerHeight-2,Math.max(canvas.top+5,r.top+10));
    return menu.contains(document.elementFromPoint(r.x+Math.min(30,r.width/2),y));
   });
   assert(onTop,'Open selector should stay above the map: '+popup);await page.keyboard.press('Escape');
  }
  // A mode shortcut must redraw the brush under a stationary pointer.
  await click('viewMode');await page.mouse.move(...await point());await el('map').focus();
  for(const previous of ['2','1']){
   await page.keyboard.press(previous);if(previous==='1')await wait(()=>CrateMapViewer.simulation.active);
   await page.keyboard.press('3');
   await wait(()=>{const c=document.getElementById('regionBrushPreview');return !c.hidden&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0);});
   assert(await el('simulationCursorMode').isVisible());
  }
  // Borrow Move for one pickup and restore View when the gesture ends.
  await click('simulationPlaceTab');await el('simulationTool').selectOption('normal',{force:true});await click('viewMode');
  await page.mouse.click(...await point(31,32));await el('map').focus();
  await page.keyboard.down('Shift');
  assert.equal(await mode(),'place');assert.equal(await el('simulationTool').inputValue(),'move');
  await page.keyboard.up('Shift');assert.equal(await mode(),null);assert.equal(await el('simulationTool').inputValue(),'normal');
  assert.equal(await page.evaluate(()=>CrateMapViewer.state.selected?.x),31);
  // Reverse shortcuts must still execute in View even when Shift was pressed first.
  await page.keyboard.down('Shift');await page.keyboard.press('d');await page.keyboard.up('Shift');
  assert.equal(await mode(),null);assert.equal(await el('simulationTool').inputValue(),'normal');
  await wait(()=>CrateMapViewer.state.probabilityPolicyPublished==='difference');
  await page.keyboard.press('d');await wait(()=>CrateMapViewer.state.probabilityPolicyPublished==='regular');
  const location=()=>page.evaluate(()=>{const o=CrateMapViewer.simulation.model.current().objects.find(o=>o.id==='UNITS/0');return [o.x,o.y];});
  const cursor=async value=>{
   try{await wait(value=>document.getElementById('map').dataset.moveCursor===value,value);}
   catch(error){console.error(await page.evaluate(()=>{const v=CrateMapViewer;return {cursor:document.getElementById('map').dataset.moveCursor,mode:v.state.editMode,busy:v.state.busy,tool:document.getElementById('simulationTool').value,drag:v.state.drag?.mode,tooltip:document.getElementById('simulationCursorMode').textContent};}));throw error;}
  };
  const [ux,uy]=await location();const origin=await point(ux,uy);await page.mouse.move(...origin);
  await page.keyboard.down('Shift');await cursor('gameSelect');await page.mouse.click(...origin);
  await cursor('gameMove');await page.keyboard.up('Shift');assert.equal(await mode(),'place');
  assert.equal(await page.evaluate(()=>CrateMapViewer.state.selected?.x),31);
  for(const key of ['Shift','Control','Alt']){
   await page.keyboard.down(key);await cursor('gameMove');assert.equal(await el('regionEyedropper').getAttribute('aria-pressed'),'false');
   await page.keyboard.up(key);await cursor('gameMove');
  }
  await page.mouse.click(...await point(36,31));
  await wait(()=>CrateMapViewer.simulation.model.current().objects.find(o=>o.id==='UNITS/0').x===36);
  await wait(()=>{const s=CrateMapViewer.simulation;return !CrateMapViewer.state.busy&&!s.waiting&&!s.computing&&(!s.pending||s.liveReady);});
  assert.equal(await mode(),null);assert.equal(await el('simulationTool').inputValue(),'normal');
  const cancelAt=await point(36,31);
  for(const way of ['Escape','right']){
   await page.mouse.move(...cancelAt);await page.keyboard.down('Shift');await cursor('gameSelect');await page.mouse.click(...cancelAt);
   await page.keyboard.up('Shift');await cursor('gameMove');
   if(way==='Escape')await page.keyboard.press('Escape');else await page.mouse.click(...cancelAt,{button:'right'});
   assert.equal(await mode(),null);assert.equal(await el('simulationTool').inputValue(),'normal');
   assert.deepEqual(await location(),[36,31]);
  }
  // Keep a pressed drag alive across modifiers too.
  await el('map').focus();await page.keyboard.down('Shift');
  const start=await point(36,31);await page.mouse.move(...start);await cursor('gameSelect');await page.mouse.down();await cursor('gameMove');
  await page.keyboard.down('Control');await page.keyboard.down('Alt');await page.keyboard.down('Shift');
  const dest=await point(38,31);await page.mouse.move(...dest);
  // point() frames its requested tile, so it can share the same screen position as start.
  await page.mouse.move(dest[0]+2,dest[1]);await cursor('gameMove');await page.mouse.up();
  for(const key of ['Shift','Alt','Control'])await page.keyboard.up(key);
  await wait(()=>CrateMapViewer.simulation.model.current().objects.find(o=>o.id==='UNITS/0').x===38);
  assert.equal(await mode(),null);assert.equal(await el('simulationTool').inputValue(),'normal');
  const settle=()=>wait(()=>{const s=CrateMapViewer.simulation;return !CrateMapViewer.state.busy&&!s.waiting&&!s.computing&&(!s.pending||s.liveReady);});
  for(const [button,base] of [['viewMode',null],['regionToggle','region'],['simulationPlaceTab','place']]){
   await settle();await click(button);await el('map').focus();
   let xy=await location(),p=await point(...xy);await page.mouse.move(...p);
   if(base==='region'){
    await el('regionTool').selectOption('brush-ellipse');await el('regionOperation').selectOption('add');
    await el('map').focus();await page.mouse.move(...p);
    await page.keyboard.down('Shift');assert.equal(await mode(),'region');
    await wait(()=>document.getElementById('simulationCursorMode').textContent.includes('Remove from'));
    await page.keyboard.up('Shift');
    await wait(()=>document.getElementById('simulationCursorMode').textContent.includes('Add to'));
    assert.equal(await el('regionOperation').inputValue(),'add');
   }else{
    await page.keyboard.down('Shift');await cursor('gameSelect');
    await page.mouse.click(...p);await cursor('gameMove');await page.keyboard.press('Escape');
    assert.equal(await mode(),'place');assert.equal(await el('simulationTool').inputValue(),'move');
    await page.mouse.click(...p);await cursor('gameMove');await page.mouse.click(...p,{button:'right'});
    assert.equal(await el('simulationTool').inputValue(),'move');await cursor('gameSelect');
    await page.mouse.click(...p);const to=xy[0]===38?37:38;await page.mouse.click(...await point(to,31));
    await wait(x=>CrateMapViewer.simulation.model.current().objects.find(o=>o.id==='UNITS/0')?.x===x,to);
    assert.equal(await mode(),'place');assert.equal(await el('simulationTool').inputValue(),'move');
    await page.keyboard.up('Shift');assert.equal(await mode(),base);assert.equal(await el('simulationTool').inputValue(),'normal');
   }
   await settle();p=await point(26,26);await page.mouse.move(...p);await el('map').focus();
   await page.keyboard.down('Alt');assert.equal(await el('simulationTool').inputValue(),'chrono');
   assert.equal(await method.inputValue(),'box-game');assert(await el('simulationPlaceSize').isDisabled());
   await page.keyboard.press('r');
   assert.equal(await el('simulationCursorMode').locator('.cursor-selection-icon').getAttribute('data-shape'),'line');
   await page.mouse.down();assert(await page.evaluate(()=>CrateMapViewer.simulation.model.current().objects.some(o=>o.id==='STRUCTURES/0')));
   await page.mouse.up();await page.keyboard.up('Alt');assert.equal(await mode(),base);assert.equal(await method.inputValue(),'line');
   await wait(()=>!CrateMapViewer.simulation.model.current().objects.some(o=>o.id==='STRUCTURES/0'));
   await settle();
   for(const keys of [['Alt','Control'],['Control','Alt']]){
    await page.keyboard.down(keys[0]);await page.keyboard.down(keys[1]);
    assert.equal(await el('simulationTool').inputValue(),'restore');assert.equal(await el('regionEyedropper').getAttribute('aria-pressed'),'false');
    await page.keyboard.press('e');assert.equal(await method.inputValue(),'box-game');
    assert(await el('simulationPlaceSize').isDisabled());
    await page.mouse.click(...await point(26,26));
    await page.keyboard.up(keys[1]);await page.keyboard.up(keys[0]);assert.equal(await mode(),base);
   }
   await wait(()=>CrateMapViewer.simulation.model.current().objects.some(o=>o.id==='STRUCTURES/0'));
  }
  await settle();await click('simulationPlaceTab');await el('simulationTool').selectOption('place',{force:true});
  await el('simulationObject').selectOption('MTNK',{force:true});await method.selectOption('box-game');
  const square=await page.evaluate(()=>{
   const v=CrateMapViewer,m=v.simulation.model;
   return v.state.cells.filter(c=>c.cameraCoverage===1&&c.surfaceVisibility===1).map(c=>[c.x,c.y]).find(([x,y])=>
    Array.from({length:9},(_,i)=>v.state.lookup.get((x+i%3)+','+(y+Math.floor(i/3)))).every(c=>
     c?.cameraCoverage===1&&c.surfaceVisibility===1&&!c.slope&&c.level===v.state.lookup.get(x+','+y).level&&m.placement('MTNK',c.x,c.y).allowed));
  });assert(square,'fixture needs a clear 3 by 3 square');
  const countSquare=()=>page.evaluate(([x,y])=>CrateMapViewer.simulation.model.plan.placements.filter(o=>o.type==='MTNK'&&o.x>=x&&o.x<x+3&&o.y>=y&&o.y<y+3).length,square);
  async function dragSquare(before){
   // Opposite game-grid corners of a flat square are vertically aligned on screen.
   await point(square[0]+1,square[1]+1);
   const ends=await page.evaluate(([x,y])=>{
    const v=CrateMapViewer,s=v.state,b=document.getElementById('map').getBoundingClientRect(),k=Math.min(b.width/v.viewport.width,b.height/v.viewport.height);
    return [0,2].map(d=>{const c=s.lookup.get((x+d)+','+(y+d));return [b.x+(b.width-v.viewport.width*k)/2+(s.x+c.px*s.scale)*k,b.y+(b.height-v.viewport.height*k)/2+(s.y+c.py*s.scale)*k];});
   },square);
   await page.mouse.move(...ends[0]);await page.mouse.down();await page.mouse.move(...ends[1],{steps:5});
   assert.equal(await countSquare(),before,'a box gesture must wait for release');await page.mouse.up();
  }
  await dragSquare(0);assert.equal(await countSquare(),9);await settle();
  await click('viewMode');await el('map').focus();await page.keyboard.down('Alt');await dragSquare(9);await page.keyboard.up('Alt');
  assert.equal(await countSquare(),0);assert.equal(await mode(),null);assert.equal(await method.inputValue(),'box-game');
  assert.deepEqual(errors,[]);console.log('PASS',process.env.SIM_EDITION,'shared drawing method and 3x3 place/Alt erase, Ctrl+Alt restore, independent inspector, stable toolbar and right-button gestures');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
