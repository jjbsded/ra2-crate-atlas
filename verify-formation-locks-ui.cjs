'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1500,height:960}});
 const el=id=>page.locator('#'+id),names=['Guard','Mobile','Reserve','Total'],errors=[];
 const wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:90000});
 const edit=async(name,n)=>{const e=el('formation'+name);await e.fill(String(n));await e.press('Enter');};
 const lock=name=>el('formationLock'+name).click();
 const values=()=>Promise.all(names.map(async n=>Number(await el('formation'+n).inputValue())));
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.addInitScript(()=>{
   localStorage.setItem('crate-atlas.language.v1','zh-CN');window.formationRuns=[];
   const post=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(msg,...rest){
    if(msg.action==='start'&&msg.input?.candidates){
     const info={background:'finiteMs' in msg,mask:msg.input.quotaLocks,requested:msg.input.rally?.quotas};
     formationRuns.push(info);this.addEventListener('message',({data})=>{if(data.ids)info.result=data.allocation||info.requested;});
    }
    return post.call(this,msg,...rest);
   };
  });
  await page.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"zh-CN"};'}));
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.querySelector('#mapFile').onchange);
  if(process.env.SIM_EDITION!=='toy')await el('version').selectOption('yr');
  await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  await wait(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy);
  const {backup,spots}=await page.evaluate(()=>{
   const v=CrateMapViewer,m=v.simulation.model,R=CrateRegionStatistics,d=R.defaults();
   const cells=v.state.cells.filter(c=>R.canSelect(c,v.state.data.rendering)&&!c.bridge&&m.placement('MTNK',c.x,c.y).allowed).slice(0,250);
   if(cells.length<100)throw Error('Expected a nontrivial search region');
   cells.forEach(c=>d.regions[0].cells.add(R.key(c)));
   return {backup:{format:'crate-atlas-plan',version:1,mapSha256:v.state.data.metadata.sourceSha256,selection:R.toJSON(d),simulation:m.plan},spots:cells.slice(0,4).map(c=>[c.x,c.y])};
  });
  await el('regionRestore').setInputFiles({name:'locks.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await el('mapBackupChoice').getByRole('button',{name:'全部导入'}).click();
  await wait(()=>!document.querySelector('#regionRestore').value&&!CrateMapViewer.simulation.waiting);
  await el('regionEditorTab').click();await el('formationSettings').locator('summary').click();
  for(const name of names){assert(await el('formation'+name).isEditable());assert.equal(await el('formationLock'+name).getAttribute('aria-pressed'),'false');}
  await edit('Guard',2);await edit('Mobile',3);await edit('Reserve',5);await lock('Total');
  await edit('Guard',3);assert.deepEqual(await values(),[3,2,5,10]);
  await edit('Mobile',3);assert.deepEqual(await values(),[3,3,4,10]);
  await edit('Reserve',5);assert.deepEqual(await values(),[3,2,5,10]);
  await edit('Mobile',3);assert.deepEqual(await values(),[2,3,5,10]);
  await lock('Guard');
  await wait(()=>formationRuns.some(r=>r.background&&r.mask===1&&r.result?.[0]===2));
  const search=el('formationStart'),light=search.locator('svg');
  assert(await el('formationTuning').isHidden());assert.equal(await search.innerText(),'开始搜索');
  const idleWidth=(await search.boundingBox()).width;
  assert(await light.isHidden());await search.click();
  await wait(()=>formationRuns.some(r=>!r.background&&r.mask===1&&r.result?.[0]===2));
  assert.equal(await search.innerText(),'搜索中');assert.equal((await search.boundingBox()).width,idleWidth);
  assert(await light.isVisible());assert(await light.evaluate(svg=>svg.getAnimations({subtree:true}).length===2));
  const phase=ms=>light.evaluate((svg,ms)=>{for(const a of svg.getAnimations({subtree:true})){a.pause();a.currentTime=ms;}},ms);
  await phase(0);const firstLight=await search.screenshot();await phase(500);
  assert(!firstLight.equals(await search.screenshot()),'The light moves around the perimeter');
  await light.evaluate(svg=>svg.getAnimations({subtree:true}).forEach(a=>a.play()));
  assert.equal(await light.locator('rect').first().evaluate(e=>getComputedStyle(e).animationDuration),'2s');
  await el('formationTuning').evaluate(panel=>{panel.hidden=false;});
  await el('formationTuning').locator('summary').last().click();
  const lap=el('formationTuninglap');await lap.fill('875');await lap.press('Tab');
  assert.equal(await light.locator('rect').first().evaluate(e=>getComputedStyle(e).animationDuration),'0.875s');
  await lock('Mobile');await edit('Guard',6);await edit('Mobile',5);
  assert.deepEqual(await values(),[6,5,0,10]);assert.match(await el('formationCountConflict').innerText(),/多 1/);
  assert(await el('formationStart').isDisabled());
  await wait(()=>document.querySelector('#formationCurrent').textContent.includes('Max: 待配平'));
  await edit('Mobile',4);
  await wait(()=>formationRuns.some(r=>!r.background&&r.requested?.join(',')==='6,4,0'&&r.result));
  assert(await el('formationCountConflict').isHidden());
  await wait(()=>/Max: [\d,.]+×/.test(document.querySelector('#formationCurrent').textContent));
  await page.locator('#formationStart[data-searching="true"]').click();await wait(()=>document.querySelector('#formationStatus').textContent.includes('已暂停')&&!CrateMapViewer.simulation.waiting);
  assert.equal(await search.innerText(),'开始搜索');assert.equal((await search.boundingBox()).width,idleWidth);assert(await light.isHidden());
  console.log('PASS editable locks, adjacent balancing, most recent edit, constrained manual/background searches and resume after imbalance');

  await lock('Total');await edit('Guard',1);await edit('Mobile',1);await edit('Reserve',1);await lock('Reserve');await lock('Total');
  await page.evaluate(({plan,spots})=>{
   const sim=CrateMapViewer.simulation;
   plan.placements=spots.map(([x,y],i)=>({id:'sim-manual-'+i,type:'MTNK',category:'UNITS',x,y,onBridge:false,facing:64,subcell:0}));
   sim.restorePlan(sim.model,plan);
  },{plan:backup.simulation,spots});
  await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.state.busy);
  const badges=()=>page.evaluate(spots=>{
   const v=CrateMapViewer,s=v.state,saved=s.selected;
   const ctx=document.createElement('canvas').getContext('2d'),result=[];
   try{for(const [x,y] of spots){
    s.selected=s.lookup.get(x+','+y);const label=v.mapOptions().selectedFormationLabel;
    if(!label){result.push(null);continue;}
    let colour,alpha;ctx.stroke=()=>{colour=ctx.strokeStyle;alpha=ctx.globalAlpha;};
    label.paint(ctx,30,30,'backgrounds');result.push([colour,alpha,label.text]);
   }}finally{s.selected=saved;}return result;
  },spots);
  assert.deepEqual(await values(),[1,1,1,3]);
  const marks=await badges();
  assert.deepEqual(marks.map(p=>p?.[0]),['#d8f5a3','#fdff9e','#98fe62','#fe5858']);
  assert(marks.every(p=>Math.abs(p[1]-.9)<1e-6&&!p[2]));
  const opacity=el('formationTuningopacity');
  await opacity.fill('25');assert((await badges()).every(p=>p[1]===.25));
  await opacity.locator('xpath=../..').getByRole('button').click();assert.deepEqual(await badges(),marks);
  const sizeAt=()=>page.evaluate(([x,y])=>{
   const v=CrateMapViewer,s=v.state,previous=s.selected;
   try{s.selected=s.lookup.get(x+','+y);const label=v.mapOptions().selectedFormationLabel;return [label.width,label.offsetX];}
   finally{s.selected=previous;}
  },spots[0]);
  const before=await sizeAt();
  await el('formationTuningoffsetX').fill('-7');assert.equal((await sizeAt())[1],before[1]-7);
  await el('formationTuningmobileDiameter').fill('4');assert((await sizeAt())[0]<before[0]);
  await el('formationType').selectOption('HYD');assert.deepEqual(await badges(),spots.map(()=>null));
  await el('formationType').selectOption('MTNK');await el('regionActive').click();await page.locator('#regionOptions button[value="r2"]').click();
  assert.deepEqual(await badges(),spots.map(()=>null));
  // Cancelling the existing-units dialog must preserve the target region's saved reserve.
  await lock('Total');await edit('Reserve',7);await el('formationLockCounts').check();
  await el('regionActive').click();await page.locator('#regionOptions button[value="r1"]').click();
  await el('formationStart').click();await el('formationExistingDialog').locator('button[value="cancel"]').click();
  const reserveRows=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('crate-atlas.formation-reserves.v1:')).flatMap(k=>{
   const data=JSON.parse(localStorage.getItem(k));return data.rows??data;
  }));
  assert.equal(reserveRows.find(row=>row.region==='r1'&&row.type==='MTNK')?.count,1);
  assert.equal(reserveRows.find(row=>row.region==='r2'&&row.type==='MTNK')?.count,7);
  assert.deepEqual(errors,[]);
  console.log('PASS rendered circle, square, arrow and cross, exact locked totals, selected region and type');
 }catch(e){
  console.error(await page.evaluate(()=>({counts:['Guard','Mobile','Reserve','Total'].map(k=>document.getElementById('formation'+k)?.value),status:document.querySelector('#formationStatus')?.textContent,conflict:document.querySelector('#formationCountConflict')?.textContent,runs:window.formationRuns?.slice(-6)})));throw e;
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
