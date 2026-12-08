/* Exercise both real pickers, with explicit gates for otherwise fleeting network states. */
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const base=process.env.SIM_BASE||'http://127.0.0.1:8767/';
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const p=await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  const toy=process.env.SIM_EDITION==='toy';
  await p.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','zh-CN'));
  const official=p.locator('#officialMapsDialog'),local=p.locator('#localMapsDialog');
  async function chooseSnow(){
   await p.locator('#loadHeck').click();
   await p.locator('#officialMapSearch').fill('冰天雪地');
   return official.locator('.official-map-row').first();
  }
  async function expectWaiting(dialog){
   const overlay=dialog.locator('.picker-open-wait');
   await overlay.waitFor({state:'visible'});
   assert(await overlay.getByRole('button').isEnabled());
   const centered=await overlay.evaluate(e=>{
    const d=e.parentElement.getBoundingClientRect(),r=e.getBoundingClientRect(),s=e.firstElementChild.getBoundingClientRect(),x=e.lastElementChild.getBoundingClientRect();
    return Math.abs(d.x+d.width/2-r.x-r.width/2)<2&&Math.abs(d.y+d.height/2-r.y-r.height/2)<2&&Math.abs(r.x+r.width/2-s.x-s.width/2)<2&&Math.abs(r.y+r.height/2-s.y-s.height/2)<2&&x.top>=s.bottom;
   });
   assert(centered,'Waiting UI is centered in the whole dialog with the cancel button below');
  }
  const firstPost=gate(),previewGate=gate(),previewStarted=gate();
  let opens=0;
  const submit=toy?'**/live/official/*.map.gz':'**/api/maps/official?*';
  if(!toy){
   await p.route('**/api/maps/official/preview?*',async r=>{
    previewStarted.resolve();await previewGate.promise;await r.abort().catch(()=>{});
   });
  }
  await p.route(submit,async r=>{opens++;await firstPost.promise;await r.continue();});
  await p.goto(base+'maps.html',{waitUntil:'domcontentloaded'});
  const row=await chooseSnow();
  await row.click();
  if(!toy)await Promise.race([previewStarted.promise,p.waitForTimeout(5000).then(()=>{throw Error('Missing preview request');})]);
  await row.dblclick();
  await expectWaiting(official);firstPost.resolve();
  await official.waitFor({state:'hidden',timeout:180000});
  await p.waitForFunction(()=>window.CrateMapViewer?.state.data?.metadata?.officialMap&&!CrateMapViewer.state.busy,null,{timeout:180000});
  assert.match(await p.evaluate(()=>CrateMapViewer.state.data.metadata.displayName),/冰天雪地/);
  const framing=await p.evaluate(()=>{
   const {state,area}=CrateMapViewer,[x,y,w,h]=state.data.rendering.cameraRect;
   return {centerX:state.x+(x+w/2)*state.scale-area.x-area.w/2,
    centerY:state.y+(y+h/2)*state.scale-area.y-area.h/2,
    scaleError:state.scale-Math.min(area.w/w,area.h/h)};
  });
  assert(Math.abs(framing.centerX)<.01&&Math.abs(framing.centerY)<.01&&Math.abs(framing.scaleError)<1e-8,
   'Opening the map fits and centers its playable camera rectangle: '+JSON.stringify(framing));
  assert.equal(opens,1);
  previewGate.resolve();
  console.log('PASS cold double-click opened 冰天雪地 once, independent of preview');
  if(toy){
   const count=await p.evaluate(async()=>{
    const platform=CrateMapPlatform,catalog=await platform.catalog();
    const maps=catalog.maps.filter(m=>m.variants.yr?.inputSha256)
     .sort((a,b)=>a.size[0]*a.size[1]-b.size[0]*b.size[1]).slice(0,2);
    const urls=await Promise.all(maps.map(m=>platform.official(m.id,'yr')));
    return new Set(urls).size;
   });
   assert.equal(count,2);
   console.log('PASS Toy queued two independent official map analyses');
  }else{
   await p.unroute(submit);
   const cancel=[],queuedPoll=gate();
   await p.route('**/api/maps/job/cancel',r=>{const {id}=r.request().postDataJSON();cancel.push(id);if(id==='late')lateCancelled.resolve();return r.fulfill({json:{}});});
   const entry={id:'fixture',name:'测试地图',size:[50,50],theater:'TEMPERATE',kind:'multiplayer',players:[2,2],file:'fixture.map',path:'fixture.map',source:'fixture.map'};
   await p.route('**/api/maps/local',r=>r.fulfill({json:{catalog:'qa',engineVersion:'yr',maps:[entry],warnings:[],root:'QA'}}));
   let mode='late',directoryOpens=0;
   const received=gate(),sendReceipt=gate(),lateCancelled=gate();
   await p.route('**/api/maps/local/analyze?*',async r=>{
    directoryOpens++;
    if(mode==='late'){received.resolve();await sendReceipt.promise;return r.fulfill({json:{id:'late'}});}
    return mode==='error'?r.fulfill({status:400,json:{error:'fixture failure'}}):r.fulfill({json:{id:mode}});
   });
   await p.route('**/api/maps/job/queue',r=>{queuedPoll.resolve();return r.fulfill({json:{queued:true,done:false,progress:0}});});
   await p.route('**/api/maps/job/running',r=>r.fulfill({json:{queued:false,done:false,progress:10}}));
   await p.locator('#loadLocalMap').click();
   const localRow=local.locator('.official-map-row').first();await localRow.click();
   await local.locator('#localMapsAnalysisVersion').selectOption('yr');
   await localRow.dblclick();await expectWaiting(local);await received.promise;
   await local.locator('.picker-open-wait button').click();
   mode='queue';
   await localRow.dblclick();await expectWaiting(local);await queuedPoll.promise;
   sendReceipt.resolve();await lateCancelled.promise;
   await local.locator('.picker-open-wait button').click();
   await p.waitForFunction(()=>document.querySelector('#localMapsDialog').open&&!CrateMapViewer.state.busy);
   assert.equal(await local.locator('.picker-open-wait').isVisible(),false);
   mode='error';await localRow.dblclick();await p.waitForFunction(()=>document.querySelector('#localMapsError').textContent==='fixture failure');
   assert.equal(await local.locator('.picker-open-wait').isVisible(),false);
   assert.deepEqual(cancel,['late','queue']);assert.match(await p.evaluate(()=>CrateMapViewer.state.data.metadata.displayName),/冰天雪地/);
   mode='running';await localRow.dblclick();await local.waitFor({state:'hidden'});
   await p.route(submit,r=>r.fulfill({status:400,json:{error:'replacement accepted'}}));
   const next=await chooseSnow();await next.dblclick();
   await p.waitForFunction(()=>document.querySelector('#officialMapError').textContent==='replacement accepted');
   assert.deepEqual(cancel,['late','queue','running']);assert.equal(directoryOpens,4);
   assert.equal(await official.locator('.picker-open-wait').isVisible(),false);
   console.log('PASS directory queue cancellation, failure cleanup and superseding an active map from the other picker');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
