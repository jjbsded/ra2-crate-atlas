'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({viewport:{width:1500,height:980}}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const el=id=>page.locator('#'+id),mouse=page.mouse,kb=page.keyboard;
 const wait=fn=>page.waitForFunction(fn,null,{timeout:90000});
 try{
  await page.route('**/map-measurements.js*',async route=>{
   const response=await route.fetch();
   await route.fulfill({response,body:await response.text()+
    '\n{const create=CrateMapMeasurements.create; window.rulerPicks=0; CrateMapMeasurements.create=o=>create({...o,pick:p=>{window.rulerPicks++;return o.pick(p);}});}'});
  });
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.querySelector('#mapFile')?.onchange);
  if(process.env.SIM_EDITION==='toy')await wait(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy);
  await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  await page.waitForFunction(name=>window.CrateMapViewer?.state.data?.metadata.filename===name&&CrateMapViewer.simulation.model&&!CrateMapViewer.state.busy,path.basename(process.env.SIM_FIXTURE),{timeout:120000});
  const panels=page.locator('.region-title-tuning:visible');
  assert.equal(await panels.count(),0);assert(await el('measurementTuning').isHidden());
  assert(await el('showMeasurements').isChecked());assert(await el('showFormationNumbers').isChecked());
  const margins=()=>page.evaluate(()=>[CrateMapViewer.area.x,CrateMapViewer.viewport.width-CrateMapViewer.area.x-CrateMapViewer.area.w]);
  assert.deepEqual(await margins(),[0,0]);
  await el('fullscreen').click();await wait(()=>document.querySelector('#canvasHost').classList.contains('preview'));
  assert.deepEqual(await margins(),[0,0]);assert.equal(await panels.count(),0);
  await el('fullscreen').click();await wait(()=>!document.querySelector('#canvasHost').classList.contains('preview'));
  assert.deepEqual(await margins(),[0,0]);
  if(await el('minimap').isChecked())await el('minimapToggle').click();
  await el('simulationPlaceTab').click();
  await el('map').scrollIntoViewIfNeeded();await el('map').focus();
  await page.evaluate(()=>{
   const v=CrateMapViewer,s=v.state,c=s.lookup.get('32,31');
   s.scale=1;s.x=v.area.x+v.area.w/2-c.px;s.y=v.area.y+v.area.h/2-c.py;v.draw();
   const ctx=document.querySelector('#mapMeasurements').getContext('2d'),write=ctx.fillText,stroke=ctx.stroke,outline=ctx.strokeRect,clear=ctx.clearRect,arc=ctx.arc;
   const emptyFrame=()=>({labels:[],strokes:[],widths:{},outlines:[],dots:[]});
   window.measurePaint=emptyFrame();
   ctx.clearRect=function(...args){window.measurePaint=emptyFrame();window.measuredFootprint=null;return clear.apply(this,args);};
   ctx.fillText=function(text,x,y,...rest){window.measurePaint.labels.push({text,x,y,alpha:this.globalAlpha});return write.call(this,text,x,y,...rest);};
   ctx.stroke=function(...args){window.measurePaint.strokes.push(this.strokeStyle);window.measurePaint.widths[this.strokeStyle]=this.lineWidth;if(this.strokeStyle==='#79d7df')window.measuredFootprint=args[0];return stroke.apply(this,args);};
   ctx.arc=function(x,y,...rest){measurePaint.dots.push([x,y,rest[0]]);return arc.call(this,x,y,...rest);};
   ctx.strokeRect=function(...args){measurePaint.outlines.push({index:measurePaint.labels.length,alpha:this.globalAlpha});return outline.apply(this,args);};
  });
  const point=(x,y)=>page.evaluate(([x,y])=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get(x+','+y),r=document.querySelector('#map').getBoundingClientRect(),{width,height}=v.viewport,k=Math.min(r.width/width,r.height/height);return [r.left+(r.width-k*width)/2+(s.x+c.px*s.scale)*k,r.top+(r.height-k*height)/2+(s.y+c.py*s.scale)*k];},[x,y]);
  const click=async(x,y)=>mouse.click(...await point(x,y)),move=async(x,y)=>mouse.move(...await point(x,y));
  const paints=()=>page.evaluate(()=>{CrateMapViewer.draw();return window.measurePaint;});
  const labels=async()=> (await paints()).labels.map(item=>item.text.replace(/ · (Center distance|中心距) /,' = ')).sort();
  const mode=()=>page.evaluate(()=>CrateMapViewer.state.editMode);
  const combo=()=>kb.down('z');
  const release=()=>kb.up('z');
  const noPicker=async()=>assert(await page.evaluate(()=>!CrateMapViewer.simulation.pickerMode&&!document.querySelector('#map').classList.contains('simulation-eyedropper')&&document.querySelector('#regionEyedropper').getAttribute('aria-pressed')==='false'));
  const A=[32,31],B=[35,35],C=[37,31],D=[28,31];
  await el('viewMode').click();await click(...D);assert.equal(await page.evaluate(()=>window.rulerPicks),0);
  await el('simulationPlaceTab').click();await el('map').focus();
  await combo();assert.equal(await mode(),null);await noPicker();await click(...A);await release();await move(...B);await noPicker();
  assert.equal(await mode(),null);await click(...B);assert.equal(await mode(),'place');assert.deepEqual(await labels(),['X 4 · Y 5 = 5']);
  await el('viewMode').click();
  const selectCursor=()=>wait(()=>{const c=document.querySelector('#mapPointerCursor'),f=Number(c.dataset.frame);return !c.hidden&&f>=18&&f<=30;});
  await move(...A);await selectCursor();
  await move(...D);await wait(()=>!document.querySelector('#map').hasAttribute('data-measure-target'));
  await mouse.move(0,0);
  await wait(()=>Math.abs(window.measurePaint.labels[0]?.alpha-.8)<.003);
  const styled=await paints(),unit=styled.widths['#ffd378']/4;
  assert(Math.abs(styled.dots[0][2]/unit-5.8)<.001);
  assert.equal(await page.evaluate(()=>CrateMapMeasurements.defaults.nearDistance),240);
  await click(...A);await move(...D);
  const picked=await paints();
  assert(Math.abs(picked.widths['#fff19e']/unit-4.5)<.001);
  assert(picked.dots.some(d=>Math.abs(d[2]/unit-6)<.001));
  assert.equal(picked.labels.at(-1).alpha,1);
  // Hide during an endpoint edit. The saved segment returns at its original coordinates.
  await el('showMeasurements').uncheck();assert(await el('mapMeasurements').isHidden());
  await el('map').scrollIntoViewIfNeeded();await el('map').focus();await click(...A);
  assert.deepEqual(await page.evaluate(()=>{const c=CrateMapViewer.state.selected;return c&&[c.x,c.y];}),A);
  for(const reverse of [false,true]){
   await el(reverse?'regionToggle':'simulationPlaceTab').click();await el('map').focus();
   const originalMode=await mode(),picks=await page.evaluate(()=>window.rulerPicks);
   await combo(reverse);await wait(()=>!document.querySelector('#mapEditNotice').hidden);
   assert.match(await el('mapEditNotice').innerText(),/显示测量线段|Show measurement lines/);
   await click(...B);await release();await noPicker();
   assert.equal(await mode(),originalMode);assert.equal(await page.evaluate(()=>window.rulerPicks),picks);
   assert(await el('mapMeasurements').isHidden());
  }
  await el('showMeasurements').check();await el('map').scrollIntoViewIfNeeded();
  assert.deepEqual(await labels(),['X 4 · Y 5 = 5']);
  await el('regionToggle').click();await el('map').focus();
  await combo(true);await move(...C);await mouse.down();await move(...B);await mouse.up();
  await release();await move(...A);await noPicker();
  await kb.down('t');await wait(()=>!!CrateMapViewer.simulation.pickerMode);await kb.up('t');await noPicker();
  assert.equal(await mode(),'region');assert.deepEqual(await labels(),['X 3 · Y 5 = 4.47','X 4 · Y 5 = 5']);
  await el('viewMode').click();await el('map').focus();
  await click(...B);await move(...D);
  const preview=await paints();assert(preview.strokes.includes('#fff19e')&&preview.strokes.includes('#a9f9ff'));
  assert(preview.strokes.includes('#79d7df'),'Adjusting an endpoint draws the prospective footprint');
  assert.deepEqual(await labels(),['X 10 · Y 1 = 9','X 4 · Y 5 = 5']);
  await mouse.click(...await point(...D),{button:'right'});
  assert.deepEqual(await labels(),['X 3 · Y 5 = 4.47','X 4 · Y 5 = 5']);
  await move(...B);await mouse.down();await move(...A);await mouse.up();
  assert.deepEqual(await labels(),['X 4 · Y 5 = 5','X 6 · Y 1 = 5']);
  // The endpoint just moved onto A takes precedence over the older one.
  await click(...A);await kb.press('Delete');assert.deepEqual(await labels(),['X 4 · Y 5 = 5']);
  // An older segment gets top pick priority after one of its endpoints is moved.
  await combo();await click(...C);
  assert(await page.evaluate(()=>{CrateMapViewer.draw();const c=CrateMapViewer.state.lookup.get('37,31'),ctx=document.createElement('canvas').getContext('2d');
   return [[0,-14.9],[0,14.9],[-29.9,0],[29.9,0]].every(([dx,dy])=>ctx.isPointInPath(measuredFootprint,c.px+dx,c.py+dy))&&
    !ctx.isPointInPath(measuredFootprint,c.px+30.1,c.py);}), 'Coincident endpoints enclose one complete tile');
  await click(...C);await release();
  assert.deepEqual(await labels(),['X 1 · Y 1 = 0','X 4 · Y 5 = 5']);
  await click(...B);await click(...C);await click(...C);await kb.press('Delete');
  assert.deepEqual(await labels(),['X 1 · Y 1 = 0']);
  await click(...C);await kb.press('Delete');assert(await el('mapMeasurements').isHidden());
  // Whole-line pickup preserves the grab offset and both endpoints. The active
  // footprint includes the outer half of both end cells, even on a one-row ruler.
  await combo();await click(...A);await move(38,31);
  assert(await page.evaluate(()=>{CrateMapViewer.draw();const s=CrateMapViewer.state,ctx=document.querySelector('#mapMeasurements').getContext('2d'),a=s.lookup.get('32,31');
   ctx.save();ctx.resetTransform();const inside=(dx,dy)=>ctx.isPointInPath(measuredFootprint,a.px+30*(dx-dy),a.py+15*(dx+dy));
   const ok=inside(-.49,0)&&!inside(-.51,0)&&inside(6.49,0)&&!inside(6.51,0)&&inside(3,.49)&&!inside(3,.51);ctx.restore();return ok;}));
  await click(38,31);await release();
  const assertEnds=async coords=>{
   assert(await page.evaluate(coords=>{CrateMapViewer.draw();const s=CrateMapViewer.state;
    return measurePaint.dots.length===coords.length&&coords.every(([x,y])=>{const c=s.lookup.get(x+','+y);return measurePaint.dots.some(([px,py])=>Math.hypot(px-s.x-c.px*s.scale,py-s.y-c.py*s.scale)<.01);});},coords),JSON.stringify(coords));
  };
  const hoveredRange=async expected=>{await paints();assert.equal(await page.evaluate(()=>!!window.measuredFootprint),expected);};
  await move(...D);await hoveredRange(false);
  await move(...A);await hoveredRange(true);
  await move(35,31);await selectCursor();await hoveredRange(true);await mouse.down();await move(37,32);await mouse.up();
  await assertEnds([[34,32],[40,32]]);assert.deepEqual(await labels(),['X 7 · Y 1 = 6']);
  const labelClient=label=>page.evaluate(({x,y})=>{const r=document.querySelector('#map').getBoundingClientRect(),{width,height}=CrateMapViewer.viewport,k=Math.min(r.width/width,r.height/height);return [r.left+(r.width-width*k)/2+x*k,r.top+(r.height-height*k)/2+y*k];},label);
  const handle=await labelClient((await paints()).labels[0]);await mouse.move(...handle);await selectCursor();await hoveredRange(true);await mouse.click(...handle);
  const from=await point(37,32),to=await point(39,34);
  const destination=handle.map((c,i)=>c+to[i]-from[i]);await mouse.move(...destination);
  assert.deepEqual(await labels(),['X 7 · Y 1 = 6']);
  assert((await paints()).strokes.includes('#79d7df'),'Translating the whole line draws its footprint');
  await mouse.click(...destination,{button:'right'});await assertEnds([[34,32],[40,32]]);
  await mouse.click(...handle);await mouse.click(...destination);await assertEnds([[36,34],[42,34]]);
  await el('editUndo').click();await assertEnds([[34,32],[40,32]]);
  await el('editRedo').click();await assertEnds([[36,34],[42,34]]);
  await click(36,34);await kb.press('Delete');assert(await el('mapMeasurements').isHidden());
  // Tap Z, release, then draw and translate a copy without disturbing the source.
  await kb.press('z');await click(...A);await click(38,31);
  await click(...A);await kb.press('Control+c');
  assert.equal(await el('map').getAttribute('data-measuring'),'copy');
  await click(32,34);await assertEnds([[32,31],[38,31],[32,34],[38,34]]);
  await click(32,31);await kb.press('Control+x');await assertEnds([[32,34],[38,34]]);
  await click(32,34);await kb.press('Delete');
  await kb.press('Control+z');await assertEnds([[32,34],[38,34]]);
  await kb.press('Control+z');await assertEnds([[32,31],[38,31],[32,34],[38,34]]);
  await kb.press('Control+z');await assertEnds([[32,31],[38,31]]);
  await kb.press('Control+y');await assertEnds([[32,31],[38,31],[32,34],[38,34]]);
  await kb.press('Control+Shift+z');await assertEnds([[32,34],[38,34]]);
  await kb.press('Control+y');assert(await el('mapMeasurements').isHidden());
  // Cross two line bodies at their midpoints, clear of either label and endpoint.
  await combo();await click(29,28);await click(37,36);
  await click(31,34);await click(35,30);await release();
  await click(33,32);await kb.press('Delete');await assertEnds([[29,28],[37,36]]);
  await click(29,28);await kb.press('Delete');
  await combo();await click(...A);await click(...C);await release();
  await page.waitForTimeout(360);
  const original=(await paints()).labels[0];
  const offset=async(amount,drag)=>page.evaluate(([amount,drag])=>{const s=CrateMapViewer.state;s.x+=amount;s.drag=drag?{mode:'pan'}:null;CrateMapViewer.draw();return measurePaint.labels[0];},[amount,drag]);
  const near=await offset(2,false);assert(Math.abs(near.x-original.x-2)<1e-6);assert.equal(near.y,original.y);
  const held=await offset(120,true);assert(Math.abs(held.x-original.x-122)<1e-6);
  await offset(0,false);
  await page.waitForTimeout(350);const settled=(await paints()).labels[0];assert(settled.x-original.x>100);
  // Only a sliver of the segment remains at the left of the map.
  await page.evaluate(()=>{const v=CrateMapViewer,s=v.state;s.x=v.area.x+8-s.lookup.get('37,31').px*s.scale;v.draw();});
  await page.waitForTimeout(350);const clipped=(await paints()).labels[0];assert(clipped&&clipped.x<200);
  await offset(-100,false);assert.equal((await paints()).labels.length,0);
  // A held endpoint follows a new cell under a stationary pointer after the camera moves.
  await page.evaluate(()=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get('32,31');s.x=v.area.x+v.area.w/2-c.px;s.y=v.area.y+v.area.h/2-c.py;v.draw();});
  await click(...C);await move(...B);
  const initial=await labels();
  await page.evaluate(()=>{const v=CrateMapViewer,s=v.state,one=s.lookup.get('35,35'),two=s.lookup.get('36,35');s.x+=one.px-two.px;s.y+=one.py-two.py;v.draw();});
  assert.notDeepEqual(await labels(),initial);
  await mouse.down({button:'right'});await mouse.move(...await point(...A),{steps:5});await mouse.up({button:'right'});
  assert(await el('map').evaluate(node=>node.hasAttribute('data-measuring')));
  await kb.press('Escape');assert(!(await el('map').evaluate(node=>node.hasAttribute('data-measuring'))));
  await combo();await click(...A);await click(36,31);await release();await page.waitForTimeout(350);
  await mouse.move(0,0);
  await wait(()=>measurePaint.labels.length===2&&measurePaint.labels.every(item=>Math.abs(item.alpha-.8)<.001));
  const pair=(await paints()).labels;
  assert.equal(pair.length,2);assert(pair.every(item=>Math.abs(item.alpha-.8)<.001),JSON.stringify(pair));
  async function hoverLabel(label,dx=0){
   const [x,y]=await page.evaluate(({x,y})=>{const r=document.querySelector('#map').getBoundingClientRect(),{width,height}=CrateMapViewer.viewport,k=Math.min(r.width/width,r.height/height);return [r.left+(r.width-width*k)/2+x*k,r.top+(r.height-height*k)/2+y*k];},label);
   await mouse.move(x+dx,y);await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   return page.evaluate(()=>measurePaint.labels);
  }
  for(const label of pair){
   const values=await hoverLabel(label);assert.equal(values.at(-1).text,label.text);
   assert(Math.abs(values.at(-1).alpha-1)<.005);assert(values[0].alpha<values[1].alpha);
  }
  const partial=(await hoverLabel(pair[0],120)).find(label=>label.text===pair[0].text);assert(Math.abs(partial.alpha-.9)<.005);
  await combo();await click(...A);await move(...C);
  const draftPaint=await paints();assert.equal(draftPaint.outlines.length,1);
  assert.equal(draftPaint.outlines[0].index,draftPaint.labels.length-1);assert.equal(draftPaint.labels.at(-1).alpha,1);
  await kb.press('Escape');await release();
  // In the shared part of two label boxes, grab the visually top one.
  const top=pair[0];await hoverLabel(top);await mouse.click(...await labelClient(top));await kb.press('Delete');
  assert.deepEqual((await paints()).labels.map(l=>l.text),[pair[1].text]);
  // A browser window can receive hover events without regaining keyboard focus.
  await move(...A);
  const session=await page.context().newCDPSession(page);await session.send('Emulation.setFocusEmulationEnabled',{enabled:false});
  const other=await page.context().newPage();await other.bringToFront();
  await page.evaluate(([clientX,clientY])=>{const canvas=document.querySelector('#map');for(const type of ['pointerover','pointermove'])canvas.dispatchEvent(new PointerEvent(type,{clientX,clientY,bubbles:true,pointerType:'mouse'}));},await point(...C));
  assert(await page.evaluate(()=>!document.hasFocus()&&!document.hidden&&getComputedStyle(document.querySelector('#map')).cursor!=='none'&&document.querySelector('#mapPointerCursor').hidden));
  await page.bringToFront();await other.close();await session.detach();await move(...A);
  await wait(()=>!document.querySelector('#mapPointerCursor').hidden&&getComputedStyle(document.querySelector('#map')).cursor==='none');
  // A new map owns its own set of rulers.
  const fileControl=el('mapFile');await fileControl.setInputFiles({name:'next.map',mimeType:'application/octet-stream',buffer:require('node:fs').readFileSync(process.env.SIM_FIXTURE)});
  await wait(()=>CrateMapViewer.state.data?.metadata.filename==='next.map'&&!CrateMapViewer.state.busy);
  assert(await el('mapMeasurements').isHidden());
  assert.deepEqual(errors,[]);console.log('PASS',process.env.SIM_EDITION,'measurement endpoint, body and label gestures, overlapping targets, inclusive footprints, pan, clipping, modifier arbitration and focus recovery');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
