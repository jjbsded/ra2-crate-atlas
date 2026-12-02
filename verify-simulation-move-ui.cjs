'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:{width:1500,height:1000}}),errors=[];
 const el=id=>page.locator('#'+id),wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:90000});
 const ready=()=>wait(()=>{const v=window.CrateMapViewer,s=v?.simulation;return s?.model&&!v.state.busy&&!s.waiting&&!s.computing&&(!s.pending||s.liveReady);});
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.querySelector('#mapFile')?.onchange);
  if(process.env.SIM_EDITION==='toy'){
   await ready();
   const official=await page.evaluate(async()=>{
    const catalog=await CrateMapPlatform.catalog(),entry=catalog.maps.find(e=>e.variants.yr?.file==='bldfeud.map');
    let url=await CrateMapPlatform.official(entry.id,'yr');
    const checks=[];
    for(const ore of [true,false]){
     if(!ore)url=await CrateMapPlatform.minerals(url,false);
     await CrateMapViewer.loadResult(url,true);
     const r=CrateMapViewer.state.data,scene=CrateToyOriginal.get(r),hidden=r.rendering.objects.hidden.filter(o=>o.type==='SNODUSLAMP');
     const original=await CrateMapPlatform.readArtwork(scene.url),layer=ore?3:1;
     const expand=a=>{let acc=0;return a.map(v=>acc+=v);};
     const [ids,xs,ys]=original.commands.map(expand),refKeys=new Set();
     for(const h of hidden)for(const [x,y,z,dx,dy,refs] of original.objects.filter(o=>o[0]===h.x&&o[1]===h.y))
      for(const [id,rx,ry] of refs)refKeys.add([id,30*(x-y)+r.rendering.origin[0]+dx+rx,15*(x+y-z)+r.rendering.origin[1]+dy+ry].join());
     checks.push(hidden.length>0&&scene.data.objects.length>0&&hidden.every(h=>!scene.data.objects.some(o=>o[0]===h.x&&o[1]===h.y))
      &&!scene.layers[layer].some(i=>refKeys.has([ids[i],xs[i],ys[i]].join())));
    }
    return checks;
   });
   assert.deepEqual(official,[true,true]);
  }else if(!process.env.SIM_USE_DIRECTORY)await el('version').selectOption('yr');
  const fixture=fs.readFileSync(process.env.SIM_FIXTURE||path.resolve('output/simulation-20261104/source.map'),'utf8')
   .replace(/(Russians,E2,256,33,33,0,Guard,64,None,0,-1,0),0/i,'$1,1')
   .replace(/\[INFANTRY\]/i,'[Infantry]\n'+[3,4,2].map((slot,i)=>(i+1)+'=Russians,E2,256,33,33,'+slot+',Guard,64,None,0,-1,0,1').join('\n'))
   .replace(/\[TERRAIN\]/i,'[Terrain]\n25024=TREE02')
   .replace('Americans,CAOILD,256,26,26','Americans,CAOILD,184,26,26')
   .replace(/\[STRUCTURES\]/i,'[Structures]\n7=Neutral,SNODUSLAMP,256,21,27,0,None\n8=Neutral,GALITE,256,25,23,0,None\n6=Neutral,CAOILD,256,43,30,0,None\n4=Americans,GAPOWR,0,23,28,64,None\n5=Neutral,INGALITE,256,32,35,0,None\n3=Americans,GAWALL,256,29,20,0,None');
  await el('mapFile').setInputFiles({name:'source.map',mimeType:'application/octet-stream',buffer:Buffer.from(fixture)});
  await wait(()=>window.CrateMapViewer?.state.data?.metadata.filename==='source.map'&&!CrateMapViewer.state.busy);
  await el('simulationPlaceTab').click();await ready();
  if(!process.env.SIM_USE_DIRECTORY){
   const lamp=await page.evaluate(()=>{
    const {state,simulation}=CrateMapViewer,r=state.data.rendering;
    function difference(x,y){
     const c=state.lookup.get(x+','+y);
     const sample=image=>{
      const tile=document.createElement('canvas');tile.width=24;tile.height=36;const ctx=tile.getContext('2d');
      CrateMapArtwork.draw(ctx,image,c.px-12,c.py-36,24,36,0,0,24,36);
      return ctx.getImageData(0,0,24,36).data;
     };
     const ground=sample(state.image),objects=sample(state.objectImage);return objects.some((v,i)=>v!==ground[i]);
    }
    return {hidden:r.objects.hidden.some(o=>o.type==='SNODUSLAMP')&&!difference(21,27),occupancy:state.lookup.get('21,27').objects.includes('SNODUSLAMP'),
     visible:difference(25,23),sameImage:simulation.model.source.rules.SNODUSLAMP.IMAGE==='GALITE'};
   });
   assert.deepEqual(lamp,{hidden:true,occupancy:true,visible:true,sameImage:true});
  }
  await el('map').scrollIntoViewIfNeeded();await el('map').focus();
  await page.keyboard.press('t');assert.equal(await el('simulationTool').inputValue(),'move');
  async function center(){
   await el('map').scrollIntoViewIfNeeded();
   await page.evaluate(()=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get('32,31');s.scale=.72;s.x=v.area.x+v.area.w/2-c.px*s.scale;s.y=v.area.y+v.area.h/2-c.py*s.scale;v.draw();});
  }
  async function point(x,y,dx=0,dy=0){
   const p=await page.evaluate(([x,y,dx,dy])=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get(x+','+y),r=document.querySelector('#map').getBoundingClientRect(),{width,height}=v.viewport,k=Math.min(r.width/width,r.height/height);return [r.left+(r.width-width*k)/2+(s.x+(c.px+dx)*s.scale)*k,r.top+(r.height-height*k)/2+(s.y+(c.py+dy)*s.scale)*k];},[x,y,dx,dy]);return p;
  }
  async function click(x,y){await page.mouse.click(...await point(x,y));}
  async function drag(x,y,dx,dy){await page.mouse.move(...await point(x,y));await page.mouse.down();await page.mouse.move(...await point(dx,dy),{steps:6});await page.mouse.up();}
  const plan=()=>page.evaluate(()=>CrateMapViewer.simulation.model.plan);
  async function moved(id,x,y){
   await wait(([id,x,y])=>{const s=CrateMapViewer.simulation.model.current().objects.find(o=>o.id===id);return s?.x===x&&s.y===y;},[id,x,y]);await ready();
   assert(await page.evaluate(([id,x,y])=>{const v=CrateMapViewer,o=v.simulation.model.current().objects.find(o=>o.id===id);return v.state.lookup.get(x+','+y).objects.includes(o.type);},[id,x,y]));
  }
  async function pixels(){
   return page.evaluate(async()=>{const s=CrateMapViewer.state;return Promise.all(['26,26','40,32'].map(async key=>{const c=s.lookup.get(key),tile=document.createElement('canvas');tile.width=110;tile.height=100;const ctx=tile.getContext('2d');CrateMapArtwork.draw(ctx,s.objectImage,c.px-50,c.py-68,110,100,0,0,110,100);return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',ctx.getImageData(0,0,110,100).data))).join('.');}));});
  }
  await center();const initial=await pixels();
  const atCursor=style=>wait(style=>document.querySelector('#map').dataset.moveCursor===style&&!document.querySelector('#mapPointerCursor').hidden,style);
  async function preview(){
   return page.evaluate(()=>{
    const ctx=document.createElement('canvas').getContext('2d'),strokes=[],ghosts=[];
    ctx.stroke=()=>strokes.push(ctx.strokeStyle);
    ctx.drawImage=image=>{if(ctx.globalAlpha>.49&&ctx.globalAlpha<.55)ghosts.push([image.width,image.height]);};
    CrateMapViewer.simulation.draw(ctx);return {strokes,ghosts};
   });
  }
  const initialPlan=await plan();
  const switchTool=async value=>{await el('simulationTool').selectOption(value);await el('map').focus();};
  const verifyDeleted=async ids=>{await wait(ids=>ids.every(id=>!CrateMapViewer.simulation.model.current().objects.some(o=>o.id===id)),ids);await ready();};
  const undo=async()=>{await el('editUndo').click();await ready();await center();};
  await switchTool('place');
  const replacement=el('simulationReplaceUnits');
  const choose=async type=>{await el('simulationChoice').click();await page.locator('#simulationChoices [data-type="'+type+'"]').click();};
  const named=async value=>{
   await el('simulationChoice').click();
   const input=el('simulationObjectName');
   await input.fill('UNKNOWN_TEST_ID');await input.press('Enter');assert(!(await input.evaluate(e=>e.validity.valid)));
   await input.fill(value);await input.press('Enter');
   assert.equal(await el('simulationTool').inputValue(),'place');
  };
  const openDraft=async text=>{
   await el('simulationChoice').click();await el('simulationObjectName').fill(text);
  };
  const picked=async type=>{
   assert(await el('simulationChoices').isHidden());assert((await el('simulationChoice').innerText()).includes(type),type);
   assert.equal(await el('simulationTool').inputValue(),'place');
  };
  // Some selected MOD directories omit the YR dinosaur registrations.
  const dinosaurs=await page.evaluate(()=>CrateMapViewer.simulation.model.registered.has('INFANTRY/DNOB')&&CrateMapViewer.simulation.model.registered.has('INFANTRY/DNOA'));
  const first=dinosaurs?'DNOA':'MTNK',second=dinosaurs?'DNOB':'HTNK',category=dinosaurs?'INFANTRY':'UNITS';
  await openDraft(dinosaurs?'dno':'tnk');
  const suggestion=page.locator('#simulationObjectNames [data-object-key="'+category+'/'+second+'"]');
  await suggestion.click();await picked(second);
  await openDraft(first.toLowerCase());await el('simulationObjectName').click({button:'right'});await picked(first);
  await openDraft('犀牛坦克');await el('simulationChoice').click();await picked('HTNK');
  await openDraft('OVERLAY/NAWALL');await page.mouse.click(...await point(36,31));await picked('NAWALL');
  assert.deepEqual(await plan(),initialPlan,'Dismissing the popup on the map must not paint');
  await openDraft('Not_a_real_ID');await el('simulationObjectName').press('Escape');await picked('NAWALL');
  await openDraft('hTnk');await el('simulationPlaceSize').focus();await picked('HTNK');
  assert(await el('simulationPlaceSize').evaluate(node=>document.activeElement===node));
  await openDraft('hyd');await page.locator('#simulationChoices [data-type="HYD"]').click();
  assert.equal(await el('simulationObject').inputValue(),'HYD','Explicit preset takes precedence over draft');
  await openDraft(category+'/'+second);await el('simulationObjectName').press('ArrowDown');await page.keyboard.press('Enter');await picked(second);
  await openDraft(first);await page.mouse.click(...await point(36,31),{button:'right'});await picked(first);
  assert.equal(await page.evaluate(()=>CrateMapViewer.state.editMode),'place');
  await openDraft('OVERLAY/NAWALL');await el('simulationObjectName').press('Escape');await picked('NAWALL');
  await openDraft('NAWALL');
  assert.equal(await page.locator('#simulationChoices [role=option][aria-selected=true]:visible').count(),1);
  assert.equal(await page.locator('#simulationObjectNames [data-object-key="OVERLAY/NAWALL"]').getAttribute('aria-selected'),'true');
  assert(await page.locator('#simulationObjectNames [data-object-key="STRUCTURES/NAWALL"]').isVisible());
  assert(await el('simulationExactChoice').isHidden());
  await el('simulationObjectName').press('Escape');
  console.log('PASS',process.env.SIM_EDITION,'single-click name suggestions, exact names on dismiss, right click, keyboard, outside click and preset precedence');
  await el('simulationPlaceShape').selectOption('brush');
  if(!process.env.SIM_USE_DIRECTORY){
   // CAHOSP is not on the fixture map and has no brush preset of its own.
   await openDraft('CAHOSP');
   const hospital=page.locator('#simulationObjectNames [data-object-key="STRUCTURES/CAHOSP"]');
   const ruin=page.locator('#simulationObjectNames [data-object-key="RUBBLE/CAHOSP"]');
   assert.equal(await hospital.evaluate(o=>o.nextElementSibling?.dataset.objectKey),'RUBBLE/CAHOSP');
   assert.equal(await ruin.innerText(),(await hospital.innerText())+'（废墟）');
   await ruin.click();await picked('CAHOSP');assert((await el('simulationChoice').innerText()).endsWith('（废墟）'));
   await wait(()=>!!document.querySelector('#simulationChoice img')?.naturalWidth);
   const destination=await page.evaluate(()=>{
    const m=CrateMapViewer.simulation.model,o=m.registered.get('RUBBLE/CAHOSP');
    const locals=m.source.cells.filter(c=>c.usable&&Math.abs(c.x-32)<10&&Math.abs(c.y-31)<10);
    const c=locals.find(c=>m.placementCheck(o.type,c.x,c.y,{object:o}).allowed);
    if(!c)throw Error('Missing flat site for hospital ruins');
    return [c.x,c.y];
   });
   await el('map').focus();await center();await click(...destination);
   await wait(()=>CrateMapViewer.simulation.model.plan.placements.some(o=>o.type==='CAHOSP'&&o.category==='RUBBLE'&&o.named));await ready();
   await wait(([x,y])=>{const v=CrateMapViewer,m=v.simulation.model,o=m.current().objects.find(o=>o.type==='CAHOSP');
    return o.x===x&&o.y===y&&o.footprint.every(([dx,dy])=>v.state.lookup.get([x+dx,y+dy].join(','))?.overlayName==='RUBBLE_OVERLAY');
   },destination);await undo();assert.deepEqual(await plan(),initialPlan);
   await openDraft('CAHOSP(废墟)');await el('simulationObjectName').press('Escape');assert((await el('simulationChoice').innerText()).endsWith('（废墟）'));
   await openDraft('CAHOSP');await el('simulationObjectName').press('Enter');assert(!(await el('simulationChoice').innerText()).includes('废墟'));
   await openDraft('GAPOWR');assert.equal(await page.locator('#simulationObjectNames [data-object-key="RUBBLE/GAPOWR"]').count(),0);
   await el('simulationObjectName').press('Escape');
   console.log('PASS',process.env.SIM_EDITION,'building and rubble search neighbors, suffix and plain ID, selectable native artwork, whole rubble foundation and undo');
  }
  for(const [name,expected,overlay] of [['犀牛坦克','HTNK',false],['OVERLAY/NAWALL','NAWALL',true]]){
   await named(name);assert((await el('simulationChoice').innerText()).includes(expected));
   await el('map').focus();await center();await click(36,31);
   await wait(([type,overlay])=>{const m=CrateMapViewer.simulation.model;
    return overlay?m.current().cells.get('36,31')?.overlayName===type:m.plan.placements.some(o=>o.named&&o.type===type&&o.x===36&&o.y===31);
   },[expected,overlay]);await ready();
   await wait(([type,overlay])=>{const c=CrateMapViewer.state.lookup.get('36,31');return overlay?c.overlayName===type:c.objects.includes(type);},[expected,overlay]);
   await undo();assert.deepEqual(await plan(),initialPlan);
  }
  await page.mouse.move(...await point(32,32));await page.keyboard.down('Control');await click(32,32);await page.keyboard.up('Control');
  assert.equal(await el('simulationObject').inputValue(),'@object');assert.equal(await el('simulationTool').inputValue(),'place');
  await click(36,31);await ready();assert((await plan()).placements.some(o=>o.template==='UNITS/0'));
  await undo();assert.deepEqual(await plan(),initialPlan);
  const sampleAt=async(x,y,type)=>{
   await el('map').focus();await page.mouse.move(...await point(x,y));await page.keyboard.down('Control');
   assert((await el('simulationCursorMode').innerText()).includes(type),'Exact eyedropper preview '+type);
   await click(x,y);await page.keyboard.up('Control');await picked(type);
  };
  async function exactChoice(type,{rubble=false,oreFrame=null,icon=true}={}){
   const value=await el('simulationChoice').textContent();
   assert.equal(value.includes('（废墟）'),rubble,value);
   if(oreFrame!==null){assert(value.includes(type+':'+oreFrame),value);assert(!/green|绿色|模拟矿石/i.test(value),value);}
   const selected=page.locator('#simulationChoices [aria-selected="true"]');
   assert.equal(await selected.count(),1);assert.equal(await selected.getAttribute('data-type'),'@object');
   assert.equal(await selected.textContent(),value);
   if(!icon)return;
   await wait(()=>!!document.querySelector('#simulationExactChoice img')?.naturalWidth);
   const src=await el('simulationChoice').locator('img').getAttribute('src');
   assert.equal(await selected.locator('img').getAttribute('src'),src);
   assert.equal(await el('simulationToolChoice').locator('img').getAttribute('src'),src);
   const preset=page.locator('#simulationChoices [data-type="'+type+'"] img');
   if(await preset.count())assert.notEqual(await preset.getAttribute('src'),src);
  }
  const rubblePreset=page.locator('#simulationChoices [data-type="CAOILD"]');
  if(!process.env.SIM_USE_DIRECTORY||await rubblePreset.count())assert((await rubblePreset.textContent()).endsWith('（废墟）'));
  await sampleAt(23,28,'GAPOWR');await exactChoice('GAPOWR',{rubble:true,icon:false});
  await switchTool('move');await click(43,30);await page.keyboard.press('Control+c');await picked('CAOILD');await exactChoice('CAOILD');
  await click(36,31);await ready();assert((await plan()).placements.some(o=>o.template==='STRUCTURES/6'));await undo();
  await sampleAt(27,26,'CAOILD');await exactChoice('CAOILD');await click(36,31);await ready();
  const clone=await page.evaluate(()=>CrateMapViewer.simulation.model.current().occupants.get('36,31')?.find(o=>o.template==='STRUCTURES/0'));
  assert.deepEqual(clone.fields.slice(0,3),['Americans','CAOILD','184']);await undo();
  // Pick a solid canopy pixel over a different, empty cell, using the real map artwork.
  const canopyOffset=await page.evaluate(async()=>{
   const sim=CrateMapViewer.simulation,m=sim.model,o=m.current().objects.find(o=>o.type==='TREE02');
   let value;
   if(window.CrateMapPlatform)value=await CrateLiveArtwork.previewSprite(m.source,o,0);
   else{
    const record=await CrateLocalAPI.json('/api/maps/simulation-art?'+new URLSearchParams({result:sim.baselineUrl,type:o.type,level:0}));
    const image=new Image();image.src=record.image;await image.decode();value={...record,image};
   }
   const cv=document.createElement('canvas');cv.width=value.image.width;cv.height=value.image.height;
   const ctx=cv.getContext('2d');ctx.drawImage(value.image,0,0);const d=ctx.getImageData(0,0,cv.width,cv.height).data;
   const opaque=(x,y)=>d[(x+y*cv.width)*4+3]>=220;
   const layout=m.current();
   for(let y=2;y<cv.height-2;y++)for(let x=2;x<cv.width-2;x++){
    const dx=value.x+x,dy=value.y+y,fx=dy/30+dx/60,fy=dy/30-dx/60,ax=Math.round(fx),ay=Math.round(fy);
    if(!ax&&!ay||Math.max(Math.abs(fx-ax),Math.abs(fy-ay))>.38)continue;
    if(![-2,0,2].every(i=>[-2,0,2].every(j=>opaque(x+i,y+j))))continue;
    if([[24,25],[36,31]].every(([cx,cy])=>{
     const k=[cx+ax,cy+ay].join(','),c=layout.cells.get(k);
     return c?.usable&&c.level===layout.cells.get([cx,cy].join(',')).level&&!c.slope&&!c.bridge&&c.overlay===255&&!layout.occupants.get(k)?.length;
    }))return [dx,dy];
   }
   throw Error('Fixture needs a tree canopy extending over an empty cell');
  });
  async function checkCanopy(x,y){
   await switchTool('move');await center();const p=await point(x,y,...canopyOffset);
   await page.mouse.move(...p);
   assert.equal(await el('map').getAttribute('data-move-cursor'),'gameArrow','Canopy outside the tree cell is empty in Move');
   await page.mouse.click(...p);assert(!await page.evaluate(()=>CrateMapViewer.simulation.hasMoveTarget));
   await page.keyboard.down('Control');
   assert(!(await el('simulationCursorMode').innerText()).includes('TREE02'),'Eyedropper sampled a canopy in an empty cell');
   await page.keyboard.up('Control');
   await page.mouse.move(...await point(x,y));await atCursor('gameSelect');
  }
  await checkCanopy(24,25);
  await drag(24,25,36,31);await wait(()=>CrateMapViewer.simulation.model.current().cells.get('36,31')?.terrain==='TREE02');await ready();
  await checkCanopy(36,31);await undo();
  await sampleAt(24,25,'TREE02');await exactChoice('TREE02');await click(36,31);await ready();
  assert((await plan()).placements.some(o=>o.type==='TREE02'&&o.category==='TERRAIN'&&o.named));
  assert.equal(await page.evaluate(()=>CrateMapViewer.state.lookup.get('36,31')?.terrain),'TREE02');
  await checkCanopy(36,31);await undo();
  console.log('PASS',process.env.SIM_EDITION,'tree canopy across an empty cell, native, relocated and copied, Move click and eyedropper');
  await sampleAt(40,30,'TIB01');await exactChoice('TIB01',{oreFrame:11});
  const orePixels=await el('simulationChoice').locator('img').evaluate(img=>{
   const cv=document.createElement('canvas');cv.width=img.naturalWidth;cv.height=img.naturalHeight;const ctx=cv.getContext('2d');ctx.drawImage(img,0,0);
   const d=ctx.getImageData(0,0,cv.width,cv.height).data;
   for(let i=0;i<d.length;i+=4)if(d[i+3]>128&&d[i]>d[i+1]&&d[i]>d[i+2])return true;
   return false;
  });
  assert(orePixels,'Natural ore thumbnail should contain gold pixels');
  assert.equal(await page.locator('#simulationChoices [data-type="TIB01"]').textContent(),'模拟矿石');
  await choose('TIB01');await el('map').focus();await click(36,31);await ready();
  const simOreCell=await page.evaluate(()=>CrateMapViewer.simulation.model.current().cells.get('36,31')?.simulationOverlay);
  assert(simOreCell,'Green ore brush records a simulated placement');
  await sampleAt(36,31,'TIB01');assert((await el('simulationChoice').innerText()).includes('模拟矿石'));
  await click(37,32);await ready();assert((await plan()).placements.some(o=>o.type==='TIB01'&&o.x===37&&o.y===32));
  await sampleAt(40,30,'TIB01');await exactChoice('TIB01',{oreFrame:11});await click(38,32);await ready();
  assert.equal((await plan()).overlays['38,32'][1],11);
  await undo();await undo();await undo();
  const oreIndex=await page.evaluate(()=>{
   const sim=CrateMapViewer.simulation,m=sim.model,plan=m.plan;
   const index=Object.values(m.source.rules.OVERLAYTYPES).findIndex(v=>v.toUpperCase()==='TIB02');
   if(index<0)throw Error('Missing fixture ore');plan.overlays['40,30']=[index,6];sim.restorePlan(m,plan);return index;
  });await ready();
  await sampleAt(40,30,'TIB02');await exactChoice('TIB02',{oreFrame:6});await click(36,31);await ready();
  assert.deepEqual((await plan()).overlays['36,31'],[oreIndex,6]);await undo();await undo();
  assert.deepEqual(await plan(),initialPlan);
  console.log('PASS',process.env.SIM_EDITION,'exact picker labels, native/green ore together, original and ruined buildings, Ctrl+C on intact oil, damage, tree species and ore frames');

  assert.equal(await replacement.inputValue(),'none');
  await choose('GAWALL');assert(await replacement.isDisabled());
  await choose('HYD');assert(await replacement.isEnabled());
  await replacement.selectOption('only');await el('simulationPlaceShape').selectOption('brush');
  await el('map').focus();await click(33,33);await ready();
  assert.equal(await page.evaluate(()=>CrateMapViewer.simulation.model.current().occupants.get('33,33').filter(o=>['UNITS','INFANTRY','AIRCRAFT'].includes(o.category)).map(o=>o.type).join(',')),'HYD');
  await undo();assert.deepEqual(await plan(),initialPlan);
  await choose('MTNK');await replacement.selectOption('none');
  await el('simulationPlaceSize').fill('2');await el('map').focus();await center();
  const [bx0,by0]=await page.evaluate(()=>{
   const m=CrateMapViewer.simulation.model;
   for(let x=27;x<=36;x++)for(let y=27;y<=35;y++){
    const open=Array.from({length:3},(_,i)=>[0,1].map(j=>m.placement('MTNK',x+i,y+j).allowed));
    const first=open.slice(0,2).flat();
    if(first.includes(true)&&first.includes(false)&&open[2].includes(true))return [x,y];
   }
   throw Error('Missing mixed brush footprint');
  });
  const brushOutline=async()=>(await preview()).strokes.filter(c=>c==='#58ed8c'||c==='#ff606b');
  const firstPoint=await point(bx0,by0),nextPoint=await point(bx0+1,by0);
  await page.mouse.move(...nextPoint);const nextOutline=await brushOutline();
  await page.mouse.move(...firstPoint);const firstOutline=await brushOutline();
  assert.equal(firstOutline.length,4);assert.equal(nextOutline.length,4);assert.equal(new Set(firstOutline).size,2);
  await page.mouse.down();await wait(()=>CrateMapViewer.simulation.dragging);assert.deepEqual(await brushOutline(),firstOutline);
  await page.mouse.move(...nextPoint);assert.deepEqual(await brushOutline(),nextOutline);
  const afterDrag=await plan();assert(afterDrag.placements.length>0);
  await page.mouse.move(...firstPoint);assert.deepEqual(await brushOutline(),firstOutline);assert.deepEqual(await plan(),afterDrag);
  await page.mouse.up();await ready();assert.deepEqual(await brushOutline(),Array(4).fill('#ff606b'));
  await undo();assert.deepEqual(await plan(),initialPlan);
  await el('simulationPlaceSize').fill('1');await switchTool('move');
  console.log('PASS',process.env.SIM_EDITION,'held brush keeps its four-cell footprint and placement colors on press, drag and revisit');
  await page.mouse.move(...await point(32,35));await atCursor('gameSelect');
  await drag(32,35,37,32);await moved('STRUCTURES/5',37,32);await undo();
  await drag(20,20,36,31);
  await wait(()=>CrateMapViewer.simulation.model.current().cells.get('36,31')?.terrain==='TIBTRE01');await ready();
  await switchTool('selectBox');await drag(36,31,37,32);await page.keyboard.press('r');await ready();
  assert.deepEqual(await plan(),initialPlan);assert.equal(await el('simulationTool').inputValue(),'selectBox');
  await undo();assert.equal((await plan()).objects['TERRAIN/20020'].x,36);await undo();
  await switchTool('move');
  await click(22,28);await page.keyboard.press('Delete');await verifyDeleted(['TERRAIN/28022']);await undo();
  await switchTool('selectBox');await drag(22,28,23,28);
  // A box selection stays active while text is selected or a sidebar control has focus.
  const modeBefore=await el('simulationTool').inputValue(),planBefore=await plan();
  await el('placementStatsTab').focus();
  const tabText=await page.evaluate(()=>{
   const node=document.querySelector('#placementStatsTab'),range=document.createRange(),selection=getSelection();
   range.selectNodeContents(node);selection.removeAllRanges();selection.addRange(range);
   window.nativeCopy=null;
   document.addEventListener('copy',e=>{window.nativeCopy=selection.toString();e.preventDefault();},{once:true});
   return node.textContent;
  });
  await page.keyboard.press('Control+c');assert.equal(await page.evaluate(()=>window.nativeCopy),tabText);
  for(const key of ['Control+x','Control+v','Delete','Control+z','c','3','z'])await page.keyboard.press(key);
  assert.equal(await el('simulationTool').inputValue(),modeBefore);
  assert.deepEqual(await plan(),planBefore);assert(await el('placementStatsTab').evaluate(e=>e===document.activeElement));
  await el('map').focus();
  await page.keyboard.press('Control+x');await verifyDeleted(['TERRAIN/28022','STRUCTURES/4']);
  assert.equal(await el('simulationTool').inputValue(),'paste');await click(37,32);
  await wait(()=>CrateMapViewer.simulation.model.plan.placements.length===2);await ready();
  await wait(()=>{const s=CrateMapViewer.state;return s.lookup.get('37,32')?.terrain==='TREE01'&&s.lookup.get('38,32')?.overlayName==='RUBBLE_OVERLAY';});
  await undo();await undo();assert.deepEqual(await plan(),initialPlan);
  await switchTool('selectBox');await page.mouse.click(...await point(22,28),{button:'right'});
  assert(!await page.evaluate(()=>CrateMapViewer.simulation.clipboardContext?.selection));
  await el('viewMode').click();await center();await click(22,28);await page.keyboard.press('Control+x');
  await verifyDeleted(['TERRAIN/28022']);await undo();
  await el('simulationPlaceTab').click();await switchTool('move');
  const startPlan=await plan(),startHistory=await el('editUndo').isDisabled();
  // Clone a map object without exchanging it, then paste a rectangular selection.
  await click(32,32);await page.keyboard.press('Control+c');
  await page.mouse.move(...await point(27,26));await atCursor('gameNoDeploy');
  await page.mouse.move(...await point(36,31));await atCursor('gameDeploy');
  assert(!(await preview()).strokes.includes('#00ff48'));
  await click(36,31);await ready();
  assert((await plan()).placements.some(o=>o.template==='UNITS/0'&&o.x===36));
  assert(!(await plan()).objects['UNITS/0']);
  assert.equal(await el('simulationTool').inputValue(),'place');
  await click(37,31);await ready();assert((await plan()).placements.some(o=>o.template==='UNITS/0'&&o.x===37));
  await page.mouse.click(...await point(37,31),{button:'right'});assert.equal(await el('simulationTool').inputValue(),'move');
  await undo();
  const key=page.keyboard,mouse=page.mouse;
  await mouse.move(...await point(32,32));await mouse.down();await mouse.move(...await point(37,31));
  await key.press('Control+c');assert.equal(await el('simulationTool').inputValue(),'place');
  await mouse.up();await ready();assert((await plan()).placements.some(o=>o.template==='UNITS/0'&&o.x===37));
  await undo();
  await switchTool('chrono');await mouse.click(...await point(37,31),{button:'right'});
  assert(!await page.evaluate(()=>CrateMapViewer.state.editMode),'Manual tool selection restores normal right-click behavior');
  await el('simulationPlaceTab').click();await center();

  await el('map').focus();await key.down('c');assert.equal(await el('simulationTool').inputValue(),'selectBox');
  await mouse.move(...await point(31,31));assert((await preview()).strokes.includes('#d2f7ff'),'Hovered cell outline');
  await mouse.down();await mouse.move(...await point(32,32));
  await wait(()=>CrateMapViewer.simulation.clipboardContext?.selection?.width===2&&CrateMapViewer.simulation.clipboardContext.selection.x===31);
  await key.down('c');await key.down('c');
  const bounds=()=>page.evaluate(()=>{const {x,y,width,height}=CrateMapViewer.simulation.clipboardContext.selection;return [x,y,width,height];});
  assert.deepEqual(await bounds(),[31,31,2,2]);
  await mouse.move(...await point(33,33));assert.deepEqual(await bounds(),[31,31,3,3]);
  await mouse.up();await key.up('c');
  // Ctrl borrows the eyedropper without revealing the auto region layer or losing the box.
  const boxRegionLayer=el('regionColorOverlay');
  assert.equal(await boxRegionLayer.getAttribute('data-mode'),'auto');
  await mouse.move(...await point(32,32));await key.down('Control');
  assert.equal(await page.evaluate(()=>CrateMapViewer.simulation.pickerMode),'pick');
  assert(await el('map').evaluate(e=>e.classList.contains('simulation-eyedropper')));
  assert.equal(await boxRegionLayer.getAttribute('aria-pressed'),'false');
  assert((await preview()).strokes.includes('#82dcff'));
  assert.deepEqual(await bounds(),[31,31,3,3]);
  await key.up('Control');assert.equal(await page.evaluate(()=>CrateMapViewer.simulation.pickerMode),'');
  // A pending two-click selection pauses under Ctrl. Copy still uses its displayed bounds.
  await click(37,33);await mouse.move(...await point(39,34));await key.down('Control');
  await mouse.move(...await point(32,32));assert.deepEqual(await bounds(),[37,33,3,2]);
  await key.press('c');await key.up('Control');assert.deepEqual(await bounds(),[37,33,3,2]);
  await drag(31,31,33,33);
  await mouse.move(...await point(32,32));await key.down('Control');await click(32,32);await key.up('Control');
  assert.equal(await el('simulationTool').inputValue(),'place');assert.equal(await el('simulationObject').inputValue(),'@object');
  assert.equal(await boxRegionLayer.getAttribute('aria-pressed'),'false');
  await switchTool('selectBox');assert.deepEqual(await bounds(),[31,31,3,3]);
  // Resize from near a side, then from a corner; preserve the opposite sides.
  {const [ex,ey]=await point(33,32,15,7.5),[tx,ty]=await point(34,32,15,7.5);
  await mouse.move(ex,ey+3);await wait(()=>document.querySelector('#map').dataset.moveCursor==='grid-x-resize');
  await mouse.down();await mouse.move(tx,ty+3,{steps:4});await mouse.up();
  assert.deepEqual(await bounds(),[31,31,4,3]);
  const [bx,by]=await point(34,33,0,15),[cx,cy]=await point(33,34,0,15);
  await mouse.move(bx+2,by);await wait(()=>document.querySelector('#map').dataset.moveCursor==='ns-resize');
  await mouse.down();await mouse.move(cx+2,cy,{steps:4});await mouse.up();
  assert.deepEqual(await bounds(),[31,31,3,4]);
  await mouse.move(cx+2,cy);await mouse.down();const originalCorner=await point(33,33,0,15);await mouse.move(originalCorner[0]+2,originalCorner[1]);await mouse.up();
  assert.deepEqual(await bounds(),[31,31,3,3]);}
  // Right-click cancels the gesture, clears a completed box, then leaves the tool.
  const right=async(x,y)=>mouse.click(...await point(x,y),{button:'right'});
  const mode=()=>page.evaluate(()=>CrateMapViewer.state.editMode);
  await click(37,33);await mouse.move(...await point(39,34));
  assert.deepEqual(await bounds(),[37,33,3,2]);await right(39,34);
  assert.deepEqual(await bounds(),[31,31,3,3]);assert.equal(await mode(),'place');
  await right(35,35);assert.equal(await page.evaluate(()=>CrateMapViewer.simulation.clipboardContext.selection),null);
  await right(35,35);assert.equal(await mode(),null);
  await key.press('c');await click(31,31);await mouse.move(...await point(33,33));
  assert.deepEqual(await bounds(),[31,31,3,3]);await click(33,33);
  await mouse.move(...await point(37,33));assert.deepEqual(await bounds(),[31,31,3,3]);
  // Click an edge, release, preview and confirm. Repeat to restore its original size.
  const edge=await point(33,32,15,7.5),nextEdge=await point(35,32,15,7.5);
  await mouse.click(...edge);await mouse.move(...nextEdge);assert.deepEqual(await bounds(),[31,31,5,3]);
  await mouse.click(...nextEdge);await mouse.move(...edge);assert.deepEqual(await bounds(),[31,31,5,3]);
  await mouse.click(...nextEdge);await mouse.click(...edge);assert.deepEqual(await bounds(),[31,31,3,3]);
  // Pressing the right button during a live left-drag restores the prior selection.
  await mouse.move(...await point(37,33));await mouse.down();await mouse.move(...await point(39,35));
  await wait(()=>CrateMapViewer.simulation.clipboardContext?.selection?.x===37);
  await mouse.down({button:'right'});await mouse.up({button:'right'});await mouse.up();assert.deepEqual(await bounds(),[31,31,3,3]);
  assert.equal(await mode(),'place');
  await mouse.move(...await point(34,31));assert(await el('simulationCursorMode').locator('.grid-box-symbol').isVisible());
  assert(await el('simulationToolChoice').locator('.grid-box-symbol').isVisible());
  assert(await page.evaluate(async()=>{await document.fonts.ready;return document.fonts.check('24px "Crate Grid"','▱')&&getComputedStyle(document.querySelector('#regionTool')).fontFamily.includes('Crate Grid');}));
  await el('placementStatsTab').click();
  await wait(()=>document.getElementById('clipboardStats').textContent.includes('3 × 3'));
  assert.equal(await el('clipboardStats').locator('table').count(),3);
  await el('map').focus();await page.keyboard.press('Control+c');await page.keyboard.press('Control+v');
  assert.equal(await el('simulationTool').inputValue(),'paste');
  await wait(()=>document.querySelectorAll('#clipboardStats table').length===1);
  await mouse.move(...await point(39,32));await atCursor('gameDeploy');
  const outlines=(await preview()).strokes;
  assert(outlines.includes('#82dcff')&&outlines.includes('#f7e6ab'),'Both source and destination rectangles are drawn');
  const tip=await el('simulationCursorMode').boundingBox(),pointer=await point(39,32);
  assert(tip.x>pointer[0]&&tip.y+tip.height<pointer[1]);
  assert(await el('simulationCursorMode').evaluate(e=>Number(getComputedStyle(e).opacity)===.75));
  const blockedGroup=await page.evaluate(()=>{
   const sim=CrateMapViewer.simulation,clip=sim.clipboardContext.selection;
   for(let x=20;x<48;x++)for(let y=20;y<42;y++)if(sim.model.baseline.has(x+','+y)&&!sim.model.pasteCheck(clip,x,y).allowed)return [x,y];
  });
  assert(blockedGroup);await mouse.move(...await point(...blockedGroup));await atCursor('gameNoDeploy');
  await click(39,32);await ready();
  assert((await plan()).placements.length>2);
  const beforePartial=await plan();
  const partial=await page.evaluate(()=>{
   const m=CrateMapViewer.simulation.model,clip=m.copySelection({x:31,y:31},{x:33,y:33});
   for(let x=26;x<40;x++)for(let y=25;y<38;y++){
    const result=m.pasteCheck(clip,x,y);
    if(result.skipped&&result.pieces.length&&result.pieces.every(p=>p.index===undefined)&&result.cells.some(c=>!c.allowed)&&result.cells.some(c=>c.allowed))return {x,y,count:result.pieces.length};
   }
  });
  assert(partial,'Fixture contains a partially obstructed group destination');
  await page.mouse.move(...await point(partial.x,partial.y));
  const colors=(await preview()).strokes;
  assert(colors.includes('#ff606b')&&colors.includes('#58ed8c'),'The same paste preview shows red and green at '+JSON.stringify(partial)+': '+colors.join(','));
  await click(partial.x,partial.y);await ready();
  assert.equal((await plan()).placements.length,beforePartial.placements.length+partial.count);
  await el('editUndo').click();await ready();assert.deepEqual(await plan(),beforePartial);
  await el('editUndo').click();await ready();await el('editUndo').click();await ready();
  assert.deepEqual(await plan(),startPlan);
  await el('simulationTool').evaluate(e=>{e.value='move';e.dispatchEvent(new Event('change',{bubbles:true}));});
  await el('map').focus();await center();
  await page.mouse.move(...await point(27,26));await atCursor('gameSelect');
  await page.mouse.down();await page.mouse.move(...await point(31,28),{steps:3});await page.mouse.move(...await point(27,26),{steps:3});await page.mouse.up();
  await atCursor('gameSelect');assert.deepEqual(await plan(),startPlan);assert.equal(await el('editUndo').isDisabled(),startHistory);
  await click(27,26);
  const mixed=await page.evaluate(()=>{
   const m=CrateMapViewer.simulation.model,o=m.current().objects.find(o=>o.id==='STRUCTURES/0');
   for(let x=22;x<46;x++)for(let y=20;y<42;y++){
    const result=m.moveCheck(o,x,y);
    if(result.cells.some(c=>c.allowed)&&result.cells.some(c=>!c.allowed)&&result.cells.every(c=>m.baseline.get(c.x+','+c.y)?.usable))return [x+1,y];
   }
  });
  assert(mixed);await page.mouse.move(...await point(...mixed));await atCursor('gameBlocked');
  let outline;
  for(let i=0;i<80;i++){outline=await preview();if(outline.ghosts.length)break;await page.waitForTimeout(100);}
  assert(outline.ghosts.length&&['#58ed8c','#ff606b','#ff3030'].every(c=>outline.strokes.includes(c)),JSON.stringify(outline));
  await page.mouse.click(...await point(...mixed),{button:'right'});
  assert.equal(await page.evaluate(()=>CrateMapViewer.state.editMode),null);
  await el('simulationPlaceTab').click();await ready();await center();
  await page.mouse.move(...await point(27,26));await atCursor('gameSelect');
  await click(27,26);assert.deepEqual((await plan()).objects,{});
  await click(41,32);await moved('STRUCTURES/0',40,32);
  const changed=await pixels();assert.notEqual(changed[0],initial[0]);assert.notEqual(changed[1],initial[1]);
  await el('editUndo').click();await moved('STRUCTURES/0',26,26);assert.deepEqual(await pixels(),initial);
  await el('editRedo').click();await moved('STRUCTURES/0',40,32);assert.deepEqual(await pixels(),changed);
  await center();await drag(32,32,36,31);await moved('UNITS/0',36,31);
  const beforeSwap=await plan();
  await click(36,31);await page.mouse.move(...await point(40,32));await atCursor('gameSwap');
  await wait(()=>document.querySelector('#mapPointerCursor').dataset.frame==='-1');
  await click(40,32);await moved('UNITS/0',40,32);await moved('STRUCTURES/0',36,31);
  await el('editUndo').click();await moved('STRUCTURES/0',40,32);assert.deepEqual(await plan(),beforeSwap);
  await center();await page.mouse.move(...await point(41,32));await page.mouse.down();
  await page.mouse.move(...await point(37,31),{steps:6});await atCursor('gameSwap');
  await page.mouse.up();await moved('STRUCTURES/0',36,31);await moved('UNITS/0',40,32);
  await el('editUndo').click();await moved('UNITS/0',36,31);assert.deepEqual(await plan(),beforeSwap);
  assert.equal(await page.evaluate(()=>CrateMapViewer.state.editMode),'place');
  const imported=await plan();
  imported.placements.push({id:'sim-move-test',category:'UNITS',type:'MTNK',x:30,y:30,onBridge:false,facing:192,subcell:0});
  await el('simulationImportFile').setInputFiles({name:'move.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
  await moved('sim-move-test',30,30);await center();await drag(30,30,33,30);await moved('sim-move-test',33,30);
  assert.equal((await plan()).placements.find(o=>o.id==='sim-move-test').facing,192);
  const buildingPlan=await plan();
  buildingPlan.placements.push({id:'sim-move-building',category:'STRUCTURES',type:'NACNST',x:40,y:35,onBridge:false,facing:64,subcell:0});
  await el('simulationImportFile').setInputFiles({name:'move-building.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(buildingPlan))});
  await moved('sim-move-building',40,35);await center();
  await drag(41,36,42,36);await moved('sim-move-building',41,35);
  const ignore=el('simulationMoveIgnore');assert(await ignore.isVisible());assert(!await ignore.isChecked());
  await ignore.check();await center();await drag(36,31,40,32);await moved('UNITS/0',40,32);
  assert.equal((await plan()).objects['UNITS/0'].ignoreObstacles,true);
  await drag(40,32,37,34);await moved('UNITS/0',37,34);await moved('STRUCTURES/0',40,32);
  await ignore.uncheck();await center();
  async function overlay(x,y,type,frame){
   await wait(([x,y,type,frame])=>{const c=CrateMapViewer.state.lookup.get(x+','+y);return (c?.overlayName||null)===type&&(frame==null||c.overlayData===frame);},[x,y,type,frame]);await ready();
  }
  await drag(31,20,33,20);await overlay(31,20,null);await overlay(32,20,'GAWALL',2);await overlay(33,20,'GAWALL',8);
  await click(29,20);await click(34,20);await moved('STRUCTURES/3',34,20);
  await click(40,30);await click(39,30);await overlay(39,30,'TIB01',11);
  const beforeInfantry=await plan();
  await page.mouse.click(...await point(33,33,0,-12));await click(36,30);assert.deepEqual(await plan(),beforeInfantry);
  for(const [id,dx,dy,tx,ty] of [[0,-4,0,36,30],[1,-13,0,36,31],[2,0,8,36,32],[3,13,0,36,33]]){
   await page.mouse.click(...await point(33,33,dx,dy));await click(tx,ty);await moved('INFANTRY/'+id,tx,ty);
  }
  const water=await page.evaluate(()=>CrateMapViewer.simulation.model.current().cells.get('43,30').rawLand===2);
  if(water){
   await center();await ignore.check();await center();await drag(40,32,43,30);await moved('STRUCTURES/0',43,30);
   const saved=await plan();assert(saved.objects['STRUCTURES/0'].ignoreObstacles);
   await el('editUndo').click();await moved('STRUCTURES/0',40,32);
   await el('simulationImportFile').setInputFiles({name:'force-move.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))});await moved('STRUCTURES/0',43,30);
  }
  await ignore.check();await center();await drag(33,20,35,25);await overlay(35,25,'GAWALL',0);await moved('STRUCTURES/1',35,25);
  await drag(35,25,36,25);await moved('STRUCTURES/1',36,25);await overlay(35,25,'GAWALL',0);
  const border=await page.evaluate(()=>{
   const m=CrateMapViewer.simulation.model,o=m.current().objects.find(o=>o.id==='UNITS/0');
   const tiles=[...m.baseline.values()].filter(c=>!c.usable&&CrateMapViewer.state.lookup.get(c.x+','+c.y)?.cameraCoverage===0&&m.moveCheck(o,c.x,c.y,null,true).allowed);
   tiles.sort((a,b)=>(a.x-o.x)**2+(a.y-o.y)**2-((b.x-o.x)**2+(b.y-o.y)**2));
   const c=tiles[0];if(!c)return null;
   return [c.x,c.y,m.moveCheck(o,c.x,c.y).allowed,m.moveCheck(o,-1,-1,null,true).allowed];
  });
  assert(border,'Fixture must contain a real tile outside LocalSize');assert.deepEqual(border.slice(2),[false,false]);
  const [bx,by]=border;await center();await click(37,34);await atCursor('gameMove');
  await page.evaluate(([x,y])=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get(x+','+y);s.x=v.area.x+v.area.w/2-c.px*s.scale;s.y=v.area.y+v.area.h/2-c.py*s.scale;v.draw();},[bx,by]);
  await click(bx,by);await moved('UNITS/0',bx,by);
  const borderPlan=await plan();assert.equal(borderPlan.objects['UNITS/0'].ignoreObstacles,true);
  await el('editUndo').click();await moved('UNITS/0',37,34);
  await el('simulationImportFile').setInputFiles({name:'border.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(borderPlan))});
  await moved('UNITS/0',bx,by);
  console.log('PASS',process.env.SIM_EDITION,'outside playable boundary move/undo/import',bx,by);
  console.log('PASS',process.env.SIM_EDITION,'single target under overlap, packed/converted walls and ore, infantry miss and four subcells, water building',water);
  assert.deepEqual(errors,[]);console.log('PASS',process.env.SIM_EDITION,'T cycle, click/click, footprint grab offset, drag native and simulated units, invalid drop, cancel, history, import and artwork at both ends');
 }catch(e){console.error(await page.evaluate(()=>({stage:document.querySelector('#simulationCursorMode')?.innerText,err:document.querySelector('#error')?.innerText,status:document.querySelector('#simulationStatus')?.innerText,tool:document.querySelector('#simulationTool')?.value,plan:window.CrateMapViewer?.simulation?.model?.plan})).catch(()=>null));throw e;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
