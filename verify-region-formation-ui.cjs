'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({acceptDownloads:true,viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',e.message);});
 const wait=fn=>page.waitForFunction(fn,null,{timeout:90000});
 const el=id=>page.locator('#'+id);
 async function result(){
  await wait(()=>document.querySelector('#formationBest')?.textContent||document.querySelector('#formationStatus')?.textContent.includes('失败'));
  assert(!/失败/.test(await el('formationStatus').innerText()),await el('formationStatus').innerText());
  return el('formationBest').innerText();
 }
 try{
  // Exercise the download fallback in browsers without the save picker.
  await page.addInitScript(()=>{window.showSaveFilePicker=undefined;});
  await page.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','zh-CN'));
  await page.addInitScript(()=>{
   const send=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(message,...args){
    if(message.action==='start'&&message.input?.candidates&&!('finiteMs' in message)){
     window.formationStarts=(window.formationStarts||0)+1;
     const {history,initial,rearrange,mode,limit}=message.input;
     window.firstFormationIds=null;
     window.lastFormationInput={history,initial,rearrange,mode,limit,cachedUnits:message.input.marginalCache?.ids.length||0};
     const generation=window.formationStarts;
     window.completedMarginalUnits=0;
     this.addEventListener('message',({data})=>{
      if(generation===window.formationStarts&&data.ids&&!window.firstFormationIds)window.firstFormationIds=data.ids;
      if(generation===window.formationStarts&&data.marginalCache)window.completedMarginalUnits=data.marginalCache.ids.length;
     });
    }
    return send.call(this,message,...args);
   };
  });
  await page.route('**/language-settings.js*',route=>route.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"zh-CN"};'}));
  await page.goto(process.env.SIM_BASE+'maps.html');
  if(process.env.SIM_EDITION!=='toy'){
   await el('loadHeck').click();await el('officialMapSearch').fill('xmp32s8.map');await page.locator('#officialMapList button').first().dblclick();
  }
  await wait(()=>globalThis.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy&&document.querySelectorAll('#regionRows tr').length>2);
  await el('regionToggle').click();await el('regionEditorTab').click();
  const loading=page.waitForEvent('download');await el('regionBackup').click();
  let backup=JSON.parse(fs.readFileSync(await (await loading).path(),'utf8'));
  const cells=await page.evaluate(async()=>{
   const v=CrateMapViewer,d=v.state.data,sim=v.simulation;
   await sim.getSource();return d.cells.filter(c=>CrateRegionStatistics.canSelect(c,d.rendering)&&sim.model.placement('MTNK',c.x,c.y).allowed)
    .sort((a,b)=>v.display.get(b).multiplier-v.display.get(a).multiplier).map(c=>CrateRegionStatistics.key(c));
  });
  assert(cells.length>=200);
  async function restore(keys){
   const doc=structuredClone(backup);doc.selection.active=doc.selection.regions[0].id;
   for(const [i,r] of doc.selection.regions.entries())r.cells=i?[]:keys;
   await el('regionRestore').setInputFiles({name:'formation.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
   await el('mapBackupChoice').getByRole('button',{name:'仅区域划分'}).click();
   await wait(()=>document.querySelector('#regionRestore').value===''&&document.querySelector('#regionActionStatus').textContent.includes('已恢复'));
  }
  async function guardScore(keys){
   return page.evaluate(keys=>{
    const v=CrateMapViewer,display=CrateProbabilityDisplay.absolute(v.state.data,CrateProbabilityDisplay.map(v.state.data)),region=new Set(keys),r=CrateBuffReference.radius(document.querySelector('#formationRadius').value);
    let total=0;
    for(const unit of v.simulation.model.plan.placements){
     for(let y=unit.y-r+1;y<unit.y+r;y++)for(let x=unit.x-r+1;x<unit.x+r;x++){
      if(x===unit.x&&y===unit.y||!region.has(x*1024+y))continue;
      const cell=v.state.lookup.get(x+','+y);if(cell?.status!=='crate'||unit.type==='MTNK'&&cell.land===2||unit.type==='HYD'&&cell.land!==2)continue;
      total+=display.get(cell).multiplier;
     }
    }
    return total/CrateBuffReference.baseline(r);
   },keys);
  }
  async function checkBuffRow(groups,policy='regular'){
   await page.waitForFunction(({groups,policy})=>{
    const row=document.querySelector('#regionActiveBuffs');
    if(!groups.length)return row.hidden;
    const v=CrateMapViewer;
    if(row.hidden||v.unitBuffs.status.pending||v.state.probabilityPolicyPublished!==policy)return false;
    const entries=v.unitBuffs.values(),types={Land:['tank','infantry'],Sea:['scorpion'],Hover:['hover']};
    return Object.entries(types).every(([column,names])=>{
     const node=document.querySelector('#region'+column+'Buff'),wanted=groups.includes(column);
     if(node.hidden===wanted)return false;
     if(!wanted)return true;
     const units=entries.filter(e=>names.includes(e.group));if(!units.length)return false;
     const n=units.reduce((s,e)=>s+e.n,0n),value=CrateProbabilityDisplay.ratio(n,units[0].denominator);
     const formatted=policy==='regular'?(value>0&&value<.01?value.toPrecision(2):new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(value)):v.display.format(value);
     return node.querySelector('dd').textContent===formatted+'×';
    });
   },{groups,policy},{timeout:90000});
  }
  await restore(cells);await checkBuffRow([]);
  await page.locator('#regionAutoSettings summary span').click();
  const teams=await el('regionAutoTeams').evaluate(group=>{
   const select=group.querySelector('select'),text=new Range();text.selectNodeContents(select.parentElement.firstChild);
   const label=text.getBoundingClientRect(),box=select.getBoundingClientRect();
   return {options:[...select.options].map(o=>[o.value,o.textContent]),sameLine:label.right<=box.left+1&&label.bottom>=box.top&&label.top<=box.bottom,
    first:group.closest('fieldset').firstElementChild.contains(group),overflow:group.scrollWidth>group.clientWidth+1};
  });
  assert.deepEqual(teams.options.slice(0,2),[['neutral','-'],['empty','×']]);assert(teams.first&&teams.sameLine&&!teams.overflow,JSON.stringify(teams));
  await page.locator('#regionAutoSettings summary span').click();
  await page.locator('#formationSettings summary').click();await el('formationAutoAllocate').uncheck();await el('formationGuard').fill('200');
  assert.equal(await el('formationLayers').count(),0);
  assert.equal(await el('formationApply').count(),0);assert.equal(await el('formationStart').innerText(),'搜索');
  // Browsers can reject a transferred result even after successfully starting
  // the worker. The same Search control must be usable immediately afterwards.
  await page.evaluate(()=>{
   const send=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(message,...rest){
    if(message.action!=='start'||'finiteMs' in message)return send.call(this,message,...rest);
    Worker.prototype.postMessage=send;
    queueMicrotask(()=>this.dispatchEvent(new MessageEvent('messageerror')));
   };
  });
  await el('formationStart').click();
  await wait(()=>document.querySelector('#formationStatus').textContent.includes('搜索失败'));
  assert(await el('formationStart').isEnabled(),'Worker transfer failure releases the Search control');
  const time=Date.now();await el('formationStart').click();const first=await result();
  console.log('Large region',cells.length,'hotspot seed',first,'first result ms',Date.now()-time);
  // A long first evaluation may already have reached an automatic application checkpoint.
  const squares=await page.evaluate(()=>{
   const ctx=document.querySelector('#map').getContext('2d'),stroke=ctx.stroke;let count=0;
   ctx.stroke=function(path){if(path instanceof Path2D&&this.strokeStyle==='#dbbe00')count++;return stroke.apply(this,arguments);};
   try{CrateMapViewer.draw();return count;}finally{delete ctx.stroke;}
  });
  assert(squares>0,'Guard stands display square backgrounds');assert(await el('formationOrderHint').isVisible());
  async function pauseSearch(){
   await el('formationPause').click();await wait(()=>document.querySelector('#formationStatus').textContent.includes('已暂停，已应用'));
   await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.unitBuffs.status.pending);
  }
  await pauseSearch();const starts=await page.evaluate(()=>formationStarts);
  await el('formationStart').click();await wait(()=>document.querySelector('#formationStatus').textContent.includes('搜索中'));
  assert.equal(await page.evaluate(()=>formationStarts),starts,'search resumes the same worker');
  await wait(()=>Number(document.querySelector('#formationStatus').textContent.match(/(\d+) 秒/)?.[1])>=3);
  await pauseSearch();
  const largePreview=await el('formationBest').innerText();
  const largeValue=Number(largePreview.match(/([\d,.]+)×/)[1].replaceAll(',','')),largeCount=Number(largePreview.match(/已用\s*(\d+)/)[1]);
  assert.equal(largeCount,200,largePreview);
  await page.waitForFunction(n=>!CrateMapViewer.simulation.waiting&&CrateMapViewer.unitBuffs.values().length===n&&!CrateMapViewer.unitBuffs.status.pending,largeCount,{timeout:120000});
  await checkBuffRow(['Land']);
  const largeActual=await guardScore(cells);
  assert(Math.abs(largeValue-largeActual)<.00501,JSON.stringify({largeValue,largeActual}));
  console.log('PASS',process.env.SIM_EDITION,'200 applied',largeActual,'preview',largeValue);
  async function undoPlacement(){
   const revision=await page.evaluate(()=>CrateMapViewer.simulation.formationRevision);
   await el('editUndo').click();
   await page.waitForFunction(n=>CrateMapViewer.simulation.formationRevision>n&&!CrateMapViewer.simulation.waiting&&!CrateMapViewer.unitBuffs.status.pending,revision,{timeout:120000});
  }
  while(await page.evaluate(()=>CrateMapViewer.simulation.model.plan.placements.length))await undoPlacement();
  await wait(()=>!CrateMapViewer.unitBuffs.values().length);
  await checkBuffRow([]);
  await el('formationGuard').fill('50');await el('formationStart').click();
  await wait(()=>document.querySelector('#formationBest').textContent.includes('50 / 50'));await pauseSearch();
  const positions=()=>page.evaluate(()=>CrateMapViewer.simulation.model.plan.placements.map(o=>o.y*512+o.x));
  const original=await positions();assert.equal(original.length,50);
  await el('formationGuard').fill('100');await el('formationStart').click();await el('formationExistingDialog').locator('button[value="rearrange"]').click();
  await wait(()=>document.querySelector('#formationBest').textContent.includes('100 / 100'));await pauseSearch();
  const grown=await positions();assert.equal(grown.length,100);
  const firstGrown=await page.evaluate(()=>firstFormationIds);assert.equal(firstGrown.length,100);assert(original.every(id=>firstGrown.includes(id)));
  while((await positions()).length===100)await undoPlacement();assert.deepEqual(await positions(),original);
  while((await positions()).length)await undoPlacement();
  console.log('PASS',process.env.SIM_EDITION,'local 50 -> 100; retained',original.filter(id=>grown.includes(id)).length,'of 50');
  await el('formationGuard').fill('20');await el('formationStart').click();await result();
  await restore(cells.slice(0,5));
  await wait(()=>document.querySelector('#formationPause').disabled&&!document.querySelector('#formationBest').textContent);
  await el('formationGuard').fill('2');await el('formationStart').click();await result();
  assert((await page.evaluate(()=>lastFormationInput.history)).some(p=>p.length===200),'missing historical seed after region resize and limit change');
  await wait(()=>document.querySelector('#formationStatus').textContent.includes('已穷举'));
  const summary=await el('formationBest').innerText(),value=Number(summary.match(/([\d,.]+)×/)[1].replaceAll(',','')),count=Number(summary.match(/已用\s*(\d+)/)[1]);
  assert.equal(count,2,summary);
  await page.waitForFunction(n=>CrateMapViewer.unitBuffs.values().length===n&&!CrateMapViewer.simulation.waiting&&!CrateMapViewer.unitBuffs.status.pending,count,{timeout:120000});
  const actual=await guardScore(cells.slice(0,5));
  assert(Math.abs(actual-value)<.00501,JSON.stringify({actual,value}));
  // The first applied layout is the baseline for a new local search. Here
  // there are just five legal cells, so the local neighbourhood is exhaustive.
  await el('formationStart').click();
  assert.equal(await el('formationExistingDialog').locator('button[value="local"]').count(),0);
  await el('formationExistingDialog').locator('button[value="rearrange"]').click();await result();
  await wait(()=>document.querySelector('#formationStatus').textContent.includes('已穷举'));
  const local=await page.evaluate(()=>({input:lastFormationInput,label:document.querySelector('#formationBest').textContent,
   saved:JSON.parse(localStorage.getItem('crate-atlas.formation-history.v1'))}));
  assert(local.input.rearrange&&local.input.initial.length===count);
  assert(local.saved.some(s=>s.ids.length===100)&&local.saved.some(s=>s.ids.length===count));
  assert(Math.abs(Number(local.label.match(/([\d,.]+)×/)[1].replaceAll(',',''))-actual)<.00501,JSON.stringify({actual,local:local.label}));
  if(count>1){
   await el('formationGuard').fill('1');await el('formationStart').click();
   assert((await el('formationExistingLimit').innerText()).includes('先减少 '+(count-1)+' 辆'));
   await el('formationExistingDialog').locator('button[value="cancel"]').click();
  }
  console.log('PASS',process.env.SIM_EDITION,'history reused after resize, local mode matches applied score',local.label);
  await el('editUndo').click();await wait(()=>!CrateMapViewer.simulation.model.plan.placements.length&&!CrateMapViewer.unitBuffs.values().length);
  console.log('PASS',process.env.SIM_EDITION,'pause/resume, stale search invalidation, exhaustive preview, grouped apply and undo; actual',actual,'preview',summary);
  await restore(cells.slice(0,32));
  await wait(()=>!CrateMapViewer.state.simulationPending&&!CrateMapViewer.simulation.waiting&&!CrateMapViewer.unitBuffs.status.pending);
  await el('formationGuard').fill('5');await el('formationStart').click();await result();
  await wait(()=>window.completedMarginalUnits===5);
  await el('formationGuard').fill('6');await el('formationGuard').press('Enter');
  await wait(()=>window.lastFormationInput.limit===6);
  await result();
  await wait(()=>window.completedMarginalUnits===6);
  await restore(cells.slice(0,31));await el('formationStart').click();
  await wait(()=>document.querySelector('#formationExistingDialog').open||document.querySelector('#formationBest').textContent);
  if(await el('formationExistingDialog').isVisible())await el('formationExistingDialog').locator('button[value="rearrange"]').click();await result();
  assert.equal(await page.evaluate(()=>lastFormationInput.cachedUnits),0);
  console.log('PASS',process.env.SIM_EDITION,'new worker reuses completed 5-unit gains at 6 units and invalidates the cache on region change');
  const old=backup.mapSha256;
  await el('loadHeck').click();await el('officialMapSearch').fill('xmp12s4.map');await page.locator('#officialMapList button').first().dblclick();
  await page.waitForFunction(sha=>CrateMapViewer.state.data?.metadata.sourceSha256!==sha&&!CrateMapViewer.state.busy&&document.querySelectorAll('#regionRows tr').length>2,old,{timeout:90000});
  if(!await page.evaluate(()=>CrateMapViewer.regionsActive))await el('regionToggle').click();
  const download=page.waitForEvent('download');await el('regionBackup').click();
  backup=JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));
  if(!await el('formationSettings').evaluate(e=>e.open))await page.locator('#formationSettings summary').click();
  for(const [type,policy] of [['HYD','opening'],['YHVR','difference']]){
   await page.evaluate(async policy=>{await CrateMapViewer.probabilityPolicy.setMode(policy);},policy);
   const keys=await page.evaluate(async type=>{
    const v=CrateMapViewer,d=v.state.data;await v.simulation.getSource();
    return d.cells.filter(c=>CrateRegionStatistics.canSelect(c,d.rendering)&&v.simulation.model.placement(type,c.x,c.y).allowed)
     .sort((a,b)=>v.display.get(b).multiplier-v.display.get(a).multiplier).slice(0,8).map(c=>CrateRegionStatistics.key(c));
   },type);
   assert.equal(keys.length,8,'valid '+type+' cells');
   await restore(keys);await el('formationType').selectOption(type);await el('formationGuard').fill('2');
   await el('formationStart').click();
   assert((await el('mapEditNotice').innerText()).includes('常规刷新'));
   await result();await wait(()=>document.querySelector('#formationStatus').textContent.includes('已穷举'));
   assert.equal(await page.evaluate(()=>lastFormationInput.mode),'regular');
   if(type==='HYD')assert.equal((await page.evaluate(()=>lastFormationInput.history)).length,0,'history from another map leaked into this region');
   const best=await el('formationBest').innerText(),n=Number(best.match(/已用\s*(\d+)/)[1]),v=Number(best.match(/([\d,.]+)×/)[1].replaceAll(',',''));
   assert.equal(n,2,best);
   await page.waitForFunction(({n,policy})=>CrateMapViewer.state.probabilityPolicyPublished===policy&&CrateMapViewer.unitBuffs.values().length===n&&!CrateMapViewer.unitBuffs.status.pending&&!CrateMapViewer.simulation.waiting,{n,policy},{timeout:90000});
   const real=await guardScore(keys);
   assert(Math.abs(real-v)<.00501,JSON.stringify({type,policy,real,v}));
   await checkBuffRow([type==='HYD'?'Sea':'Hover'],policy);
   await el('editUndo').click();await wait(()=>!CrateMapViewer.simulation.model.plan.placements.length&&!CrateMapViewer.unitBuffs.values().length&&!CrateMapViewer.simulation.waiting);
   console.log('PASS',process.env.SIM_EDITION,type,policy,best,'applied',real);
  }
  // Co-located movement classes, including a land infantry unit.
  const mixed=await page.evaluate(()=>{
   const v=CrateMapViewer,s=v.state,used=new Set(),items=[];
   for(const type of ['MTNK','E2','HYD','YHVR']){
    const c=s.cells.find(c=>!used.has(CrateRegionStatistics.key(c))&&CrateRegionStatistics.canSelect(c,s.data.rendering)&&v.simulation.model.placement(type,c.x,c.y,{existing:true}).allowed);
    used.add(CrateRegionStatistics.key(c));items.push([type,c.y*512+c.x,CrateRegionStatistics.key(c)]);
   }
   return items;
  });
  await restore(mixed.map(item=>item[2]));
  // Infantry is supported in imported plans; its placement brush is retired.
  const mixedPlan=await page.evaluate(items=>{
   const model=CrateMapViewer.simulation.model,plan=model.plan;
   for(const [type,id] of items){
    const x=id&511,y=id>>>9,check=model.placement(type,x,y,{existing:true});
    plan.placements.push({id:'sim-'+type.toLowerCase(),type,category:model.choice(type).category,x,y,facing:64,subcell:check.subcell,onBridge:!!check.onBridge});
   }
   return plan;
  },mixed);
  await el('simulationImportFile').setInputFiles({name:'mixed.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(mixedPlan))});
  await wait(()=>CrateMapViewer.unitBuffs.values().length===4&&!CrateMapViewer.simulation.waiting);
  await checkBuffRow(['Land','Sea','Hover'],'difference');
  async function selectRegion(id){
   if(!await page.evaluate(()=>CrateMapViewer.regionsActive))await el('regionToggle').click();
   if(!await el('regionActive').isVisible())await el('regionEditorTab').click();
   await el('regionActive').click();await page.locator('#regionOptions button[value="'+id+'"]').click();
  }
  await selectRegion(backup.selection.regions[1].id);await checkBuffRow([]);
  await selectRegion(backup.selection.regions[0].id);await checkBuffRow(['Land','Sea','Hover'],'difference');
  console.log('PASS',process.env.SIM_EDITION,'mixed land/infantry, naval and amphibious totals and active-region switching');
  const stored=await page.evaluate(()=>localStorage.getItem('crate-atlas.formation-history.v1'));
  await page.reload({waitUntil:'domcontentloaded'});
  assert.equal(await page.evaluate(()=>localStorage.getItem('crate-atlas.formation-history.v1')),stored);
  assert.deepEqual(errors,[]);
 }catch(error){
  console.error(await page.evaluate(()=>({
   region:document.querySelector('#regionActiveText')?.textContent,policy:globalThis.CrateMapViewer?.state.probabilityPolicyPublished,
   plan:CrateMapViewer.simulation.model?.plan.placements.length,units:CrateMapViewer.unitBuffs.values().map(e=>e.group),
   stats:document.querySelector('#regionActiveBuffs')?.innerText,message:document.querySelector('#simulationStatus')?.textContent,
   search:document.querySelector('#formationStatus')?.textContent,best:document.querySelector('#formationBest')?.textContent
  })).catch(()=>null));
  throw error;
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
