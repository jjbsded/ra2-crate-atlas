/* Compare real wall edits and region brush redraws against a wall-free map.
 * Generate QA_DIR fixtures with map_test_fixtures.wall_opacity_maps(path). */
'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1500,height:1050}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const el=id=>page.locator('#'+id),wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:90000});
  const ready=()=>wait(()=>{const v=window.CrateMapViewer,s=v?.simulation;return s?.model&&!v.state.busy&&!s.waiting&&!s.computing&&(!s.pending||s.liveReady)&&!v.state.regionPending;});
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.querySelector('#mapFile')?.onchange);
  if(process.env.SIM_EDITION==='toy')await ready();
  async function load(file){
   await el('mapFile').setInputFiles(path.join(process.env.QA_DIR,file));
   await wait(file=>window.CrateMapViewer?.state.data?.metadata.filename===file&&!CrateMapViewer.state.busy,file);
   await el('simulationPlaceTab').click();await ready();
  }
  const oil=process.argv.includes('--oil');
  const center=oil?'55,70':'29,28',points=oil?['55,70','56,71','54,68']:['25,28','31,28','34,28'];
  async function focus(point=center){
   await el('map').scrollIntoViewIfNeeded();
   return page.evaluate(center=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get(center);
    s.scale=1;s.x=Math.round(v.area.x+v.area.w/2)-c.px;s.y=Math.round(v.area.y+v.area.h/2)-c.py;v.draw();
    const b=document.querySelector('#map').getBoundingClientRect(),k=Math.min(b.width/v.viewport.width,b.height/v.viewport.height);
    return [b.left+(b.width-v.viewport.width*k)/2+(s.x+c.px)*k,b.top+(b.height-v.viewport.height*k)/2+(s.y+c.py)*k];
   },point);
  }
  async function placeTank(){
   await el('simulationTool').selectOption('place',{force:true});
   await el('simulationObject').selectOption('MTNK',{force:true});
   await el('simulationPlaceShape').selectOption('brush',{force:true});
   await page.mouse.click(...await focus());await page.mouse.move(1,1);
   await wait(key=>CrateMapViewer.simulation.model.plan.placements.some(o=>o.type==='MTNK'&&o.x+','+o.y===key),center);
   await ready();
  }
  async function sample(mode,selection=points){
   await el('unitDisplay').selectOption(mode);
   return page.evaluate(points=>{const v=CrateMapViewer,s=v.state,opacity=s.objectOpacity;
    return points.map(key=>{const c=s.lookup.get(key),w=44,h=36,view={...s,x:22-c.px,y:26-c.py,scale:1};
     const raster=()=>{const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;return canvas.getContext('2d');};
     const ground=raster(),object=raster(),expected=raster(),actual=raster();
     for(const [target,src] of [[ground,s.image],[object,s.objectImage]])CrateMapArtwork.draw(target,src,c.px-22,c.py-26,w,h,0,0,w,h);
     expected.drawImage(ground.canvas,0,0);expected.globalAlpha=opacity;expected.drawImage(object.canvas,0,0);
     CrateMapArtwork.scene(actual,view,s.data.rendering,{objects:true,objectOpacity:opacity},{x:0,y:0,w,h});
     const px=ctx=>Array.from(ctx.getImageData(0,0,w,h).data);
     return {actual:px(actual),expected:px(expected)};
    });
   },selection);
  }
  function changed(a,b){let n=0;for(let i=0;i<a.length;i+=4)if([0,1,2,3].some(j=>Math.abs(a[i+j]-b[i+j])>2))n++;return n;}
  async function brush(){
   await el('regionToggle').click();await wait(()=>CrateMapViewer.regionsActive);
   if((await el('regionShowTotals').textContent()).includes('开'))await el('regionShowTotals').click();
   await el('regionAdd').click();await el('regionTool').selectOption('brush-game');
   await el('regionOperation').selectOption('add');await el('regionWidth').fill('9');await el('regionHeight').fill('9');
   const revision=()=>page.evaluate(()=>CrateMapViewer.state.artworkRevision||0);
   const recolored=old=>wait(old=>CrateMapViewer.state.artworkRevision>old&&!CrateMapViewer.state.regionRecolorPending,old);
   const initial=await revision();await page.mouse.click(...await focus());await recolored(initial);
   const count=()=>el('regionActiveText').innerText();
   await wait(()=>/\d+/.test(document.querySelector('#regionActiveText').textContent.split('·').at(-1))&&parseInt(document.querySelector('#regionActiveText').textContent.split('·').at(-1))>0);
   // Restoring the simulation must restore the colors of the current region too.
   const tinted=(await sample('show-occupied',[center]))[0].actual;
   await el('simulationConsider').click();
   await wait(()=>!CrateMapViewer.simulation.considered&&!CrateMapViewer.state.busy);
   await el('simulationConsider').click();await ready();
   await wait(()=>CrateMapViewer.simulation.considered);
   await page.waitForFunction(({point,expected})=>{
    const s=CrateMapViewer.state,c=s.lookup.get(point),canvas=document.createElement('canvas');
    canvas.width=44;canvas.height=36;
    const ctx=canvas.getContext('2d');
    CrateMapArtwork.scene(ctx,{...s,x:22-c.px,y:26-c.py,scale:1},s.data.rendering,{objects:true,objectOpacity:s.objectOpacity},{x:0,y:0,w:44,h:36});
    return !s.regionRecolorPending&&ctx.getImageData(0,0,44,36).data.every((v,i)=>Math.abs(v-expected[i])<=2);
   },{point:center,expected:tinted},{timeout:90000});
   const before=await count();
   await el('regionOperation').selectOption('remove');await el('regionWidth').fill('5');await el('regionHeight').fill('5');
   const added=await revision();await page.mouse.click(...await focus());await page.mouse.move(1,1);await recolored(added);
   await wait(old=>document.querySelector('#regionActiveText').textContent!==old,before);
   await wait(()=>!CrateMapViewer.regionRefresh.pending);
   return count();
  }
  async function screen(){
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   return page.evaluate(points=>{const v=CrateMapViewer,s=v.state,canvas=document.querySelector('#map'),ctx=canvas.getContext('2d'),ratio=canvas.width/v.viewport.width;
    return points.slice(0,2).map(id=>{const c=s.lookup.get(id);return Array.from(ctx.getImageData(Math.round((s.x+c.px-20)*ratio),Math.round((s.y+c.py-20)*ratio),Math.round(38*ratio),Math.round(28*ratio)).data);});
   },points);
  }
  await load('clear.map');await el('heatmap').uncheck();await el('values').uncheck();const modes=['show-occupied','translucent','translucent-occupied'],reference={};
  for(const mode of modes)reference[mode]=await sample(mode);
  async function brushScreens(){
   const screens={shrink:await screen()};
   for(const mode of ['translucent','translucent-occupied','show-occupied']){
    await el('unitDisplay').selectOption(mode);screens[mode]=await screen();
   }
   return screens;
  }
  await placeTank();const cleanRegion=await brush(),cleanScreens=await brushScreens();
  await load('walls.map');const present=await sample('translucent-occupied');
  for(let i=0;i<2;i++)assert(changed(present[i].actual,reference['translucent-occupied'][i].actual)>50,'Fixture wall must be visible');
  const readPlan=()=>JSON.stringify(CrateMapViewer.simulation.model.plan),initialPlan=await page.evaluate(readPlan);
  await el('simulationWalls').click();await wait(p=>JSON.stringify(CrateMapViewer.simulation.model.plan)!==p,initialPlan);await ready();
  const clearedPlan=await page.evaluate(readPlan);
  const results=[];
  for(const mode of modes){
   const edited=await sample(mode);
   results.push([mode,edited.map((e,i)=>[changed(e.actual,e.expected),changed(e.actual,reference[mode][i].actual)])]);
  }
  await el('editUndo').click();await wait(p=>JSON.stringify(CrateMapViewer.simulation.model.plan)===p,initialPlan);await ready();
  const restored=await sample('translucent-occupied');for(let i=0;i<2;i++)assert.equal(changed(restored[i].actual,present[i].actual),0);
  await el('editRedo').click();await wait(p=>JSON.stringify(CrateMapViewer.simulation.model.plan)===p,clearedPlan);await ready();
  await placeTank();assert.equal(await brush(),cleanRegion);
  const currentScreens=await brushScreens(),brushPixels=Object.fromEntries(Object.entries(currentScreens).map(([mode,z])=>[mode,z.map((p,i)=>changed(p,cleanScreens[mode][i]))]));
  console.log(process.env.SIM_EDITION,JSON.stringify({results,brushPixels,cleanRegion}));
  for(const [mode,cells] of results)for(const [composition,wall] of cells){
   assert.equal(composition,0,mode+' must blend the completed scene once');
   assert.equal(wall,0,mode+' must match the independent wall-free map');
  }
  for(const diffs of Object.values(brushPixels))assert.deepEqual(diffs,[0,0],'Shrinking a region after clearing walls must match the clean map');
  if(!oil){
   // Cut the middle converted building between another converted wall and a packed wall.
   // Both surviving ends must reconnect, including after a nearby recolor repaints them.
   const endpoints=['25,28','26,28','27,28'];
   await load('cut.map');await placeTank();await brush();
   const cut=await sample('show-occupied',endpoints);
   await load('walls.map');await el('simulationTool').selectOption('chrono',{force:true});
   await el('simulationPlaceShape').selectOption('brush',{force:true});
   await page.mouse.click(...await focus(endpoints[1]));await page.mouse.move(1,1);
   await wait(()=>!!CrateMapViewer.simulation.model.plan.objects['STRUCTURES/1']);await ready();
   assert.equal(await page.evaluate(()=>Object.keys(CrateMapViewer.simulation.model.plan.objects).length),1);
   await placeTank();await brush();
   const partial=await sample('show-occupied',endpoints);
   assert.deepEqual(partial.map((entry,i)=>changed(entry.actual,cut[i].actual)),[0,0,0],
    'Both surviving ends and the removed middle must match the independently authored map');
   console.log('Partial wall removal: both ends and the gap match the reference');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
