'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1500,height:960}});
 const el=id=>page.locator('#'+id),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const wait=(fn,arg,timeout=45000)=>page.waitForFunction(fn,arg,{timeout});
 try{
  await page.addInitScript(()=>{
   localStorage.setItem('crate-atlas.language.v1','zh-CN');
   const post=Worker.prototype.postMessage,terminate=Worker.prototype.terminate,workers=new WeakMap();
   window.searches=[];window.boardScores=[];
   Worker.prototype.postMessage=function(data,...args){
    if(data.action==='start'&&data.input?.candidates){
     const input=data.input,log={background:'finiteMs' in data,shared:data.shared,initial:Array.from(input.initial),seeds:input.history,
      locks:input.quotaLocks,quotas:input.rally?.quotas??[input.limit,0,0],total:input.rally?.quotas.reduce((a,b)=>a+b,0)??input.limit,auto:input.autoAllocate,range:input.radius};
     searches.push(log);workers.set(this,log);
     this.addEventListener('message',({data})=>{
      if(Number.isFinite(data.value))log.peak=data.peakValue??data.value;
      if(data.error)log.error=data.error;
      if(data.allocation)log.allocation=data.allocation;
      if(data.expired)log.expired=true;
      if(data.checkedLayout!==undefined)log.checked=data.checkedLayout;
     });
     if(data.checkOnly)log.checkOnly=data.checkOnly;
    }else if(data.action==='checkLayout'){workers.get(this).suggestion=data;
    }else if(data.action==='scoreBoard')boardScores.push({reserve:data.reserve,roles:data.roles});
    else if(data.action==='share')workers.get(this).shared=data.shared;
    return post.call(this,data,...args);
   };
   Worker.prototype.terminate=function(){const log=workers.get(this);if(log)log.stopped=true;return terminate.call(this);};
  });
  await page.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"zh-CN"};'}));
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.getElementById('mapFile').onchange);
  if(process.env.SIM_EDITION!=='toy')await el('version').selectOption('yr');
  await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  await wait(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy&&CrateMapViewer.state.data.metadata.filename==='source.map',null,120000);
  const {plan,simId,copyId,nativeId,free,initial}=await page.evaluate(async()=>{
   const v=CrateMapViewer,m=v.simulation.model,R=CrateRegionStatistics,doc=R.defaults(),p=m.plan;
   const original=m.originalObjects.find(o=>o.category==='UNITS'&&o.type==='MTNK');
   const valid=v.state.cells.filter(c=>R.canSelect(c,v.state.data.rendering)&&m.placement('MTNK',c.x,c.y).allowed&&!c.bridge&&!c.slope);
   const land=valid.slice(0,200);if(land.length<160||!original)throw Error('Expected land and a native Grizzly');
   for(const c of [...land,original])doc.regions[0].cells.add(R.key(c));
   for(const c of valid.slice(200,350))doc.regions[1].cells.add(R.key(c));
   const [sim,copy]=land.map((c,i)=>({id:'sim-maximum-'+i,x:c.x,y:c.y,type:'MTNK',category:'UNITS',onBridge:false,facing:64,subcell:0}));
   copy.template=original.id;p.placements.push(sim,copy);
   const report=v.state.data,meta=report.metadata,r=doc.regions[0];
   const oldBoard=JSON.stringify([meta.version,meta.resourceFingerprint,meta.rulesSha256,meta.theaterSha256,meta.mineralsEnabled!==false,
    meta.treesEnabled!==false,report.probability.attemptLimit,[...r.cells].sort((a,b)=>a-b),[],[],
    [JSON.stringify([copy.type,copy.category,copy.x,copy.y,0,false,64,false])]]);
   const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(oldBoard));
   const legacy={area:meta.sourceSha256+'/'+r.id,board:Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join(''),
    mode:'regular',type:'MTNK',radius:3,dropTerrain:'land',limit:30,quotas:[0,0,30],ids:[],roles:[],value:1e12,peakValue:1e12,
    roleRule:'placement-order-v1',multiplierBasis:'absolute',excludesCrateCell:true};
   localStorage.setItem('crate-atlas.formation-history.v1.auto',JSON.stringify([legacy]));
   return {simId:sim.id,copyId:copy.id,nativeId:original.id,free:[land[2].x,land[2].y],initial:sim.y*512+sim.x,
    plan:{format:'crate-atlas-plan',version:1,mapSha256:v.state.data.metadata.sourceSha256,selection:R.toJSON(doc),simulation:p}};
  });
  await el('regionRestore').setInputFiles({name:'participants.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(plan))});
  await el('mapBackupChoice').getByRole('button',{name:'全部导入'}).click();
  await wait(()=>!document.getElementById('regionRestore').value&&!CrateMapViewer.simulation.waiting);
  await el('regionEditorTab').click();await page.locator('#formationSettings summary').click();
  assert.equal(await el('formationMobile').inputValue(),'1');
  assert.equal(await el('formationMaximumMode').innerText(),'自动计算最大值：有限计算');
  const field=async(id,n)=>{await el(id).fill(String(n));await el(id).press('Enter');};
  const setAuto=async enabled=>{
   for(const id of ['formationLockGuard','formationLockMobile']){
    const lock=el(id);if((await lock.getAttribute('aria-pressed')==='true')===enabled)await lock.click();
   }
  };
  const waitScore=(reserve,roles)=>wait(expected=>{
   const s=boardScores.at(-1);return s&&s.reserve===expected.reserve&&JSON.stringify(s.roles)===JSON.stringify(expected.roles);
  },{reserve,roles});
  const hasComparison=()=>wait(()=>/\n\([-+][\d.]+%, Max: [\d,.]+×\)/.test(document.getElementById('formationCurrent').innerText));
  await waitScore(0,[true]);
  await field('formationTotal',0);
  await wait(()=>document.getElementById('formationCurrent').innerText.includes('(+∞%, Max: 0.0×)'));
  await field('formationTotal',5);await waitScore(4,[true]);
  await setAuto(false);
  await field('formationGuard',2);
  await wait(()=>searches.some(s=>s.background&&!s.auto&&s.quotas.join(',')==='2,0,5'&&s.peak>=0));
  await waitScore(5,[true]);await hasComparison();
  await field('formationMobile',2);await field('formationGuard',0);
  await wait(()=>searches.some(s=>s.background&&!s.auto&&s.quotas.join(',')==='0,2,5'&&s.peak>=0));
  await hasComparison();
  await el('formationMaximumMode').click();await el('formationMaximumMode').click();
  const expectStoredSplit=split=>wait(key=>{
   const records=JSON.parse(localStorage.getItem('crate-atlas.formation-history.v1.maximum')||'[]');
   const record=records.find(r=>r.quotas?.join(',')===key&&r.type==='MTNK'&&r.area.endsWith('/r1'));
   const formatted=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:1,maximumFractionDigits:2});
   return record&&document.getElementById('formationCurrent').innerText.includes('Max: '+formatted.format(record.value)+'×)');
  },split);
  await expectStoredSplit('0,2,5');
  await field('formationMobile',0);await field('formationGuard',2);await expectStoredSplit('2,0,5');
  await el('formationMaximumMode').click();
  await setAuto(true);await waitScore(6,[true]);
  console.log('PASS different counts retain a signed difference, exact role splits get separate searches, reserve changes with mode');
  await field('formationTotal',30);
  await wait(()=>searches.some(s=>s.background&&s.total===30&&s.peak>=0));
  const active=await page.evaluate(()=>searches.findIndex(s=>s.background&&s.total===30));
  assert.deepEqual(await page.evaluate(i=>searches[i].initial,active),[initial]);
  // Moving the one eligible tank must keep the working optimizer and its budget.
  await page.evaluate(({simId,free})=>{
   const sim=CrateMapViewer.simulation,m=sim.model,p=m.plan,u=p.placements.find(o=>o.id===simId);
   [u.x,u.y]=free;sim.restorePlan(m,p);
  },{simId,free});
  await wait(()=>!CrateMapViewer.simulation.waiting);
  await wait(({active,id})=>searches[active].suggestion?.plan.ids.includes(id)&&searches[active].checked===searches[active].suggestion.ticket,{active,id:free[1]*512+free[0]});
  assert(!await page.evaluate(i=>!!searches[i].stopped,active));
  await wait(i=>searches[i].expired&&searches[i].stopped,active,50000);
  assert.equal(await page.evaluate(()=>searches.filter(s=>s.background&&s.total===30).length),1);
  assert.equal(await page.evaluate(()=>CrateMapViewer.simulation.model.plan.placements.length),2);
  await page.evaluate(({simId,initial})=>{
   const sim=CrateMapViewer.simulation,m=sim.model,p=m.plan,u=p.placements.find(o=>o.id===simId);
   u.x=initial%512;u.y=initial>>>9;sim.restorePlan(m,p);
  },{simId,initial});
  await wait(id=>searches.some(s=>s.checkOnly?.ids.includes(id)&&s.expired&&s.stopped),initial);
  await setAuto(false);
  await wait(()=>/\n\(.*Max: [\d,]+\.\d+×\)/.test(document.getElementById('formationCurrent').textContent));
  assert(!(await el('formationCurrent').innerText()).includes('1,000,000,000,000'));
  console.log('PASS finite budget, fixed-count Max, native and copied vehicles excluded, same-area moves preserve progress');
  await el('formationMaximumMode').click();
  await wait(()=>searches.filter(s=>s.background&&s.total===30&&!s.stopped).length===1);
  await field('formationGuard',12);
  await wait(()=>searches.every(s=>!s.background||s.total!==30||s.stopped));
  await el('formationStart').click();
  assert.match(await el('formationExistingQuestion').innerText(),/已有 1 辆同类型模拟单位/);
  await el('formationExistingDialog').locator('[value=rearrange]').click();
  await wait(()=>searches.some(s=>!s.background&&!s.stopped)&&!searches.some(s=>s.background&&!s.stopped));
  await el('formationLockCounts').check();
  await el('regionActive').click();await page.locator('#regionOptions button[value="r2"]').click();
  await el('formationType').selectOption('YHVR');
  await wait(()=>searches.some(s=>s.background&&!s.stopped&&s.total>0&&s.shared&&s.initial.length===0));
  assert.equal(await page.evaluate(()=>searches.filter(s=>!s.background&&!s.stopped).length),1);
  await el('formationMaximumMode').click();
  await wait(()=>searches.filter(s=>s.background&&!s.stopped).length===0);
  assert.equal(await el('formationStart').innerText(),'开始搜索');
  await el('regionActive').click();await page.locator('#regionOptions button[value="r1"]').click();
  await el('formationType').selectOption('MTNK');
  await page.locator('#formationStart[data-searching="true"]').click();await wait(()=>document.getElementById('formationStatus').textContent.includes('已暂停')&&!CrateMapViewer.simulation.waiting);
  assert.deepEqual(await page.evaluate(({nativeId,copyId})=>{
   const m=CrateMapViewer.simulation.model;return [m.plan.objects[nativeId]??null,m.plan.placements.find(o=>o.id===copyId)?.template];
  },{nativeId,copyId}),[null,nativeId]);
  await setAuto(true);
  await field('formationTotal',30);
  await el('formationMaximumMode').click();
  await wait(()=>searches.some(s=>s.background&&s.total===30&&!s.stopped));
  const seed=await page.evaluate(()=>JSON.parse(localStorage.getItem('crate-atlas.formation-history.v1.maximum')).filter(r=>r.type==='MTNK'&&r.limit===30&&r.area.endsWith('/r1')).sort((a,b)=>b.value-a.value)[0].ids);
  await el('formationStart').click();await el('formationExistingDialog').locator('[value=rearrange]').click();
  await wait(()=>searches.some(s=>!s.background&&s.auto&&s.total===30)&&!searches.some(s=>s.background&&!s.stopped));
  assert(await page.evaluate(ids=>searches.findLast(s=>!s.background).seeds.some(p=>JSON.stringify(p.ids)===JSON.stringify(ids)),seed));
  await page.locator('#formationStart[data-searching="true"]').click();await wait(()=>document.getElementById('formationStatus').textContent.includes('已暂停')&&!CrateMapViewer.simulation.waiting);
  await field('formationTotal',0);await el('formationStart').click();
  await wait(()=>document.getElementById('formationCurrent').innerText.includes('\n(-0.0%, Max: 0.0×)'));
  assert.deepEqual(await page.evaluate(()=>CrateMapViewer.simulation.model.plan.placements.map(p=>p.id)),[copyId]);
  // Excluding the existing mobile unit affects only the search. Once the new
  // guard is applied, both units still contribute to the actual-board score.
  await page.evaluate(unit=>{
   const sim=CrateMapViewer.simulation,m=sim.model,p=m.plan;p.placements.push({...unit,id:'sim-'+crypto.randomUUID()});sim.restorePlan(m,p);
  },plan.simulation.placements.find(o=>o.id===simId));
  await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.state.busy);
  await setAuto(false);await field('formationGuard',1);
  await el('formationStart').click();await el('formationExistingDialog').locator('[value=exclude]').click();
  await wait(()=>boardScores.at(-1)?.roles.length===2&&boardScores.at(-1).roles.filter(Boolean).length===1&&boardScores.at(-1).reserve===0);
  await hasComparison();
  console.log('PASS actual board includes an excluded untagged unit and a newly deployed tagged guard');
  assert.deepEqual(errors,[]);
  console.log('PASS manual priority, cross-region/type concurrency, cancelled stale tasks, shared seeds and duplicate suppression');
 }catch(e){console.error(await page.evaluate(()=>({searches:window.searches?.map(({seeds,...s})=>s),board:window.boardScores?.at(-1),status:document.getElementById('formationStatus')?.textContent,maximum:document.getElementById('formationMaximumMode')?.title,current:document.getElementById('formationCurrent')?.textContent})));throw e;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
