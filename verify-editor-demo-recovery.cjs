'use strict';
const assert=require('node:assert/strict'),{chromium}=require('playwright');
const base=new URL(process.env.CRATE_REVIEW_URL||'http://127.0.0.1:8782/'),full=process.env.CRATE_REVIEW_EDITION==='full';
const url=page=>new URL(page,base).href;
const maps=url('maps.html'+(full?'?result=/output/map-1ca824d7747c/result.json':''));
const ready=page=>page.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:90000});
async function fixtures(page){
 await page.goto(maps);await ready(page);
 return page.evaluate(()=>{
  const m=CrateMapViewer.simulation.model,model=CrateSimulationModel.create(m.source),plans=[];
  for(const c of model.source.cells){
   if(model.placement('MTNK',c.x,c.y).allowed){
    model.place('MTNK',c.x,c.y);plans.push(model.plan);if(plans.length===2)break;
   }
  }
  if(plans.length!==2)throw Error('Two placement positions required');
  return {plans,key:'crate-simulation-v1:'+m.source.sourceSha256+':'+m.source.version,hash:m.source.sourceSha256};
 });
}
async function historyBack(page,other,hold=0){
 await page.goto(url(other));if(hold)await page.waitForTimeout(hold);
 await page.evaluate(()=>history.back());
 await page.waitForFunction(()=>window.reviewRestored===true,null,{timeout:12000});
}
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,ignoreDefaultArgs:['--disable-back-forward-cache']});
 async function check(name,fn){
  const context=await browser.newContext(),errors=[];
  await context.addInitScript(()=>{
   window.reviewRestored=false;addEventListener('pageshow',e=>{window.reviewRestored=e.persisted;window.reviewShownAt=performance.now();});
   window.testImport=(id,name,data)=>{
    const dt=new DataTransfer();dt.items.add(new File([JSON.stringify(data)],name));const el=document.getElementById(id);el.files=dt.files;return el.onchange();
   };
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  try{await fn(page,context);assert.deepEqual(errors,[]);console.log('PASS',name);}
  catch(error){console.error('FAIL',name,error.stack,errors);process.exitCode=1;}
  finally{await context.close();}
 }
 try{
  await check('unanswered and deferred restore survive reload; explicit undo removes saved edits',async(page,context)=>{
   const {key,plans}=await fixtures(page);
   await page.evaluate(plan=>testImport('simulationImportFile','plan.json',plan),plans[0]);
   await page.reload();await ready(page);assert(await page.locator('#simulationCache').isVisible());
   await page.reload();await ready(page);assert(await page.locator('#simulationCache').isVisible(),'Reload erased pending cache');
   await page.locator('#simulationDismissCache').click();await page.reload();await ready(page);
   await page.locator('#simulationRestoreCache').click();await page.waitForFunction(()=>CrateMapViewer.simulation.model.count===1);
   await page.locator('#editUndo').click();await page.waitForFunction(key=>!localStorage.getItem(key),key);
   await page.locator('#editRedo').click();await page.waitForFunction(key=>JSON.parse(localStorage.getItem(key))?.placements?.length===1,key);
   const other=await context.newPage();await other.goto(maps);await ready(other);
   await page.evaluate(plan=>testImport('simulationImportFile','newer.json',plan),plans[1]);
   await other.goto(url('cliff-demo.html'));
   assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).placements.length,key),2,'Leaving a read-only tab must preserve the newer edit');
  });
  await check('damaged import preserves the active plan, cache and undo history',async page=>{
   const {key,plans}=await fixtures(page);
   await page.evaluate(plan=>testImport('simulationImportFile','valid.json',plan),plans[0]);
   const before=await page.evaluate(key=>localStorage.getItem(key),key);
   await page.evaluate(plan=>testImport('simulationImportFile','invalid.json',{...plan,placements:[],objects:true}),plans[0]);
   assert.equal(await page.evaluate(key=>localStorage.getItem(key),key),before);
   assert.equal(await page.evaluate(()=>CrateMapViewer.simulation.model.count),1);
   assert(await page.locator('#error').textContent());
   await page.locator('#editUndo').click();await page.waitForFunction(()=>CrateMapViewer.simulation.model.count===0);
  });
  await check('latest file selection wins for simulation and region backups',async page=>{
   const {plans,hash}=await fixtures(page);
   let placements;
   await page.evaluate(()=>{
    const read=File.prototype.text;
    File.prototype.text=async function(){if(this.name==='slow.json')await new Promise(resolve=>{window.releaseFile=resolve;});return read.call(this);};
   });
   for(const [id,a,b] of [
    ['simulationImportFile',...plans],
    ['regionRestore',...await page.evaluate(hash=>['first','last'].map(name=>{const r=CrateRegionStatistics.defaults();r.regions[0].name=name;r.regions[0].customName=true;return{mapSha256:hash,selection:JSON.parse(CrateRegionStatistics.encode(r))};}),hash)]
   ]){
    await page.evaluate(([id,data])=>{window.delayedImport=testImport(id,'slow.json',data);},[id,a]);
    await page.evaluate(([id,data])=>testImport(id,'new.json',data),[id,b]);
    await page.evaluate(()=>{releaseFile();return delayedImport;});
    if(id==='simulationImportFile')placements=await page.evaluate(()=>CrateMapViewer.simulation.model.count);
    else{
     await page.waitForFunction(hash=>['first','last'].includes(JSON.parse(localStorage.getItem('crate-atlas.regions.v1.'+hash))?.regions[0].name),hash);
     const region=await page.evaluate(hash=>JSON.parse(localStorage.getItem('crate-atlas.regions.v1.'+hash)).regions[0].name,hash);
     assert.deepEqual({placements,region},{placements:2,region:'last'});
    }
   }
  });
  await check('cached cliff preview preserves selection, preview and camera projection',async page=>{
   await page.goto(url('cliff-demo.html'));await page.waitForFunction(()=>document.querySelector('#terrain3dLoading').hidden&&!document.querySelector('#cliffScene').disabled);
   await page.locator('#cliffRough').click();await page.locator('#terrain3dCrate').click();await page.locator('#terrain3dRight').click();
   const snapshot=()=>page.evaluate(()=>({detail:document.querySelector('#terrain3dDetail').textContent,crate:document.querySelector('#terrain3dCrate').getAttribute('aria-pressed'),labels:[...document.querySelector('#terrain3dLabels').children].map(el=>[el.style.left,el.style.top])}));
   await page.waitForFunction(()=>document.querySelector('#terrain3dDetail').textContent.includes('99, 105'));
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const before=await snapshot();assert.equal(before.crate,'true');
   await historyBack(page,'maps.html');await page.waitForFunction(()=>document.querySelector('#terrain3dLoading').hidden);
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.deepEqual(await snapshot(),before);
  });
  await check('demo playback sleeps when paused and excludes time spent away',async page=>{
   await page.addInitScript(()=>{
    const raf=requestAnimationFrame;window.playbackTicks=0;
    window.requestAnimationFrame=fn=>raf.call(window,t=>{if(fn.name==='loop')window.playbackTicks++;fn(t);});
    addEventListener('pagehide',()=>{window.timeWhenHidden=window.crateDemo?.time;});
   });
   await page.goto(url(full?'index.html':'demo.html'));await page.waitForFunction(()=>window.crateDemo?.assetsReady);
   const idle=await page.evaluate(async()=>{const start=playbackTicks;for(let i=0;i<8;i++)await new Promise(r=>requestAnimationFrame(r));return playbackTicks-start;});
   await page.locator('#randomOrigin').click();await page.locator('#play').click();await page.waitForFunction(()=>crateDemo.time>.1);
   await historyBack(page,'maps.html',1300);
   await page.waitForFunction(()=>crateDemo.time>timeWhenHidden);
   const excess=await page.evaluate(()=>crateDemo.time-timeWhenHidden-(performance.now()-reviewShownAt)/1000);
   console.log('playback observations',{idleTicks:idle,hiddenSecondsAdvanced:excess});assert.equal(idle,0);assert(excess<.3);
  });
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
