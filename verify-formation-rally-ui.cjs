'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({acceptDownloads:true,viewport:{width:1500,height:960}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const el=id=>page.locator('#'+id),wait=fn=>page.waitForFunction(fn,null,{timeout:90000});
 try{
  // Exercise the download fallback in browsers without the save picker.
  await page.addInitScript(()=>{window.showSaveFilePicker=undefined;});
  await page.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','zh-CN'));
  await page.addInitScript(()=>{
   const post=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(message,...args){
    if(message.action==='start'&&message.input?.rally&&!('finiteMs' in message)){
     const run=window.rallyRun={quotas:message.input.rally.quotas};
     this.addEventListener('message',({data})=>{
      if(data.ids)Object.assign(run,{quotas:data.allocation||run.quotas,value:data.value,peak:data.peakValue,tolerance:data.tolerance});
     });
    }
    return post.call(this,message,...args);
   };
  });
  await page.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"zh-CN"};'}));
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.querySelector('#mapFile').onchange);
  await el('version').selectOption('yr');
  await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  await page.waitForFunction(file=>window.CrateMapViewer?.state.data?.metadata.filename===file&&CrateMapViewer.simulation.model&&!CrateMapViewer.state.busy,path.basename(process.env.SIM_FIXTURE),{timeout:120000});
  await el('regionToggle').click();
  await el('regionEditorTab').click();
  assert.equal(await el('regionSort').inputValue(),'land.total');assert(!await el('regionAscending').isChecked());
  assert(await el('regionTotalsVisible').isChecked());assert(!await el('regionAveragesVisible').isChecked());assert(await el('regionCompact').isChecked());
  assert.deepEqual(await Promise.all(['regionOverviewWidth','regionOverviewHeight'].map(id=>el(id).inputValue())),['125','125']);
  assert.deepEqual(await page.locator('#regionTable thead [data-column-group]').evaluateAll(nodes=>nodes.map(n=>n.dataset.columnGroup)),['land','sea','all','tank','hover','scorpion']);
  async function exportPlan(){
   const pending=page.waitForEvent('download');await el('regionBackup').click();
   return JSON.parse(fs.readFileSync(await(await pending).path(),'utf8'));
  }
  const backup=await exportPlan();
  const cells=await page.evaluate(()=>{
   const v=CrateMapViewer,m=v.simulation.model,valid=v.state.cells.filter(c=>CrateRegionStatistics.canSelect(c,v.state.data.rendering)&&m.placement('MTNK',c.x,c.y).allowed&&c.status==='crate'&&v.display.get(c).multiplier>0);
   const allowed=new Set(valid.map(c=>c.y*512+c.x));
   for(const c of valid){
    const id=c.y*512+c.x,keys=[id,id+1,id+2,id+512,id+513,id+514];
    if(keys.every(k=>{const q=v.state.lookup.get((k&511)+','+(k>>>9));return allowed.has(k)&&q.level===c.level&&!q.slope&&!q.bridge;}))return keys.map(k=>CrateRegionStatistics.key({x:k&511,y:k>>>9}));
   }
   throw Error('No suitable formation fixture');
  });
  backup.selection.active=backup.selection.regions[0].id;
  backup.selection.regions.forEach((r,i)=>r.cells=i?[]:cells);
  await el('regionRestore').setInputFiles({name:'rally.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await el('mapBackupChoice').getByRole('button',{name:'仅区域划分'}).click();
  await wait(()=>!document.querySelector('#regionRestore').value&&document.querySelector('#regionActionStatus').textContent.includes('已恢复'));
  await page.locator('#formationSettings summary').click();
  assert.equal(await page.locator('#formationRally,#formationLimit').count(),0);
  for(const [id,n] of [['formationGuard','0'],['formationMobile','0'],['formationReserve','0']]){
   assert(await el(id).isVisible());assert.equal(await el(id).inputValue(),n);
  }
  assert.equal(await el('formationLockCounts').locator('..').innerText(),'跨区锁定数量');
  const setAuto=async enabled=>{
   for(const id of ['formationLockGuard','formationLockMobile']){
    const lock=el(id);if((await lock.getAttribute('aria-pressed')==='true')===enabled)await lock.click();
   }
  };
  const verifyQuantityState=async auto=>{
   for(const suffix of ['Guard','Mobile','Reserve','Total'])assert(await el('formation'+suffix).isEditable());
   assert.equal(await el('formationTolerance').isEditable(),auto);
   const centerGap=await el('formationTotal').evaluate(n=>{
    const middle=e=>{const b=e.getBoundingClientRect();return b.top+b.height/2;};
    return middle(n)-middle(n.labels[0]);
   });
   assert(Math.abs(centerGap)<1);
  };
  await verifyQuantityState(true);
  await setAuto(false);await verifyQuantityState(false);
  assert.equal(await el('formationTotal').inputValue(),'0');
  await el('formationGuard').fill('1');assert.equal(await el('formationTotal').inputValue(),'1');
  async function completed(existingChoice){
   await el('formationStart').click();
   if(existingChoice)await el('formationExistingDialog').locator('button[value="'+existingChoice+'"]').click();
   await wait(()=>/已穷举|失败/.test(document.querySelector('#formationStatus').textContent));
   assert((await el('formationStatus').textContent()).includes('已穷举'),await el('formationStatus').textContent());
   await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.state.busy);
  }
  const history='crate-atlas.formation-history.v1',read=key=>page.evaluate(k=>localStorage.getItem(k),key);
  const placements=()=>page.evaluate(()=>CrateMapViewer.simulation.model.plan.placements.length);
  await completed();const old=await read(history);assert(old);assert.equal(await placements(),1);
  await el('formationGuard').fill('0');await el('formationMobile').fill('0');await el('formationReserve').fill('0');
  assert(await el('formationStart').isEnabled());await el('formationStart').click();
  await wait(()=>document.querySelector('#formationStatus').textContent.includes('已清除 1 辆')&&!CrateMapViewer.simulation.waiting);assert.equal(await placements(),0);
  for(const invalid of ['-1','1.5','']){await el('formationReserve').fill(invalid);assert(await el('formationStart').isDisabled());}
  await el('formationReserve').fill('4');await completed();
  assert.equal(await placements(),0);const reserve=JSON.parse(await read(history+'.rally'))[0];
  assert.deepEqual(reserve.quotas,[0,0,4]);assert.deepEqual(reserve.ids,[]);assert(reserve.value>0);
  assert(await el('formationOrderHint').isHidden());
  await el('formationGuard').fill('1');await el('formationMobile').fill('3');await el('formationReserve').fill('2');await completed();
  assert.equal(await placements(),4);assert.equal(await el('formationOrderHint').innerText(),'按编号从小到大放置。小编号固守（方底），其余可集结（圆底）。');
  const records=JSON.parse(await read(history+'.rally')),current=records[0];
  assert(records.some(r=>r.context===reserve.context));assert.deepEqual(current.quotas,[1,3,2]);assert.deepEqual(current.roles.slice().sort(),[0,1,1,1]);assert(current.ids.every(id=>cells.includes(((id&511)*1024)+(id>>>9))));
  assert.equal(await read(history),old);
  assert.equal(current.roleRule,'placement-order-v1');assert.equal(await el('formationBest').count(),0);
  async function checkNumbers(record){
   await page.waitForFunction(ids=>{
    const v=CrateMapViewer,s=v.state,old=s.selected;
    try{return ids.every(id=>{s.selected=s.lookup.get((id&511)+','+(id>>>9));return Number(v.mapOptions().selectedFormationNumber)>0;});}
    finally{s.selected=old;}
   },record.ids);
   const view=await page.evaluate(record=>{
    const v=CrateMapViewer,s=v.state,orig=s.selected;
    try{
     const labels=record.ids.map((id,i)=>{
      s.selected=s.lookup.get((id&511)+','+(id>>>9));
      return Number(v.mapOptions().selectedFormationNumber)*(record.roles[i]?1:-1);
     });
     s.selected=null;v.frame();
     const ctx=CanvasRenderingContext2D.prototype,paint=ctx.fillText,painted=[];
     ctx.fillText=function(t,...args){if(['#dbbe00','#00d4f0'].includes(this.fillStyle))painted.push(Number(t)*(this.fillStyle==='#dbbe00'?-1:1));return paint.call(this,t,...args);};
     try{v.draw();}finally{ctx.fillText=paint;}
     return {labels,painted};
    }finally{s.selected=orig;}
   },record);
   const sorted=values=>values.slice().sort((a,b)=>a-b);
   assert.deepEqual(sorted(view.labels.map(Math.abs)),record.ids.map((_,i)=>i+1));
   assert.deepEqual(sorted(view.painted),sorted(view.labels));
   assert(view.labels.every(n=>n<0? -n<=record.quotas[0]:n>record.quotas[0]),'small numbers hold, large numbers rally');
   return view.labels;
  }
  const currentRanks=await checkNumbers(current);
  assert.equal(await el('formationLabelTuning').count(),0);
  const guardId=current.ids[current.roles.indexOf(0)],rallyId=current.ids[current.roles.indexOf(1)];
  async function sampleStyles(selected){
   return page.evaluate(id=>{
    const v=CrateMapViewer,s=v.state,old=s.selected,ctx=document.querySelector('#map').getContext('2d');
    const probe=document.createElement('canvas').getContext('2d'),marks=[],badges=[],outlines=[],order=[],saved={};
    s.selected=id==null?null:s.lookup.get((id&511)+','+(id>>>9));
    for(const key of ['fill','stroke','fillText']){
     saved[key]=ctx[key];ctx[key]=function(...args){
      const path=args[0],color=this.fillStyle;
      if(key==='fill'&&path instanceof Path2D&&color==='#12202b'){
       const xs=[],ys=[];
       for(let x=-10;x<100;x+=.5)if(probe.isPointInPath(path,x,0))xs.push(x);
       if(!xs.length)return saved[key].apply(this,args);
       const cx=(xs[0]+xs.at(-1))/2;
       for(let y=-50;y<=50;y+=.5)if(probe.isPointInPath(path,cx,y))ys.push(y);
       const width=xs.at(-1)-xs[0],height=ys.at(-1)-ys[0],cornerX=cx+width*.44;
       const guard=probe.isPointInPath(path,cornerX,-height*.4)&&probe.isPointInPath(path,cornerX,height*.4);
       const p=this.getTransform().transformPoint({x:cx,y:0});
       badges.push({guard,cx,color,width,height,alpha:this.globalAlpha,x:p.x,y:p.y});order.push('background');
      }
      if(key==='stroke'&&path instanceof Path2D&&['#dbbe00','#c4c4c4'].includes(this.strokeStyle))outlines.push([this.strokeStyle,this.lineWidth]);
      if(key==='fillText'&&['#00d4f0','#dbbe00'].includes(color)){
       marks.push({guard:color==='#dbbe00',text:String(args[0]),x:args[1],y:args[2],font:this.font});order.push('number');
      }
      return saved[key].apply(this,args);
     };
    }
    try{v.draw();const l=v.mapOptions().selectedFormationLabel;return {marks,badges,outlines,order,k:v.viewport.pixelRatio,scale:s.scale,size:l&&[l.width,l.height]};}
    finally{for(const key of Object.keys(saved))delete ctx[key];s.selected=old;}
   },selected);
  }
  for(const selected of [null,guardId,rallyId]){
   const {marks,badges,outlines,order}=await sampleStyles(selected);
   assert.deepEqual(order,[...Array(4).fill('background'),...Array(4).fill('number')]);
   assert.deepEqual(marks.map(m=>Number(m.text)*(m.guard?-1:1)).sort((a,b)=>a-b),currentRanks.slice().sort((a,b)=>a-b));
   assert.equal(badges.filter(b=>b.guard).length,1);
   assert.equal(outlines.filter(([c,w])=>c==='#dbbe00'&&w===1).length,1);
   assert.equal(outlines.filter(([c,w])=>c==='#c4c4c4'&&w===1).length,3);
   for(let i=0;i<marks.length;i++){
    const b=badges[i],m=marks[i];
    assert.equal(m.guard,b.guard);assert.equal(b.color,'#12202b');
    assert(Math.abs(b.alpha-.8)<1e-6);
    assert(Math.abs(b.width-28)<=1&&Math.abs(b.height-28)<=1);
    assert(Math.abs(m.x-b.cx)<=.5);assert.equal(m.y,0);
    assert.equal(m.font,'bold 20px monospace');
   }
  }
  for(const id of [guardId,rallyId]){
   const {size,scale}=await sampleStyles(id);assert(size[0]<=60*scale+1e-7&&size[1]<=30*scale+1e-7);
  }
  assert(await el('showFormationNumbers').isChecked());await el('showFormationNumbers').uncheck();
  for(const selected of [null,guardId,rallyId]){
   const {marks,badges,size}=await sampleStyles(selected);
   assert.equal(marks.length,0);assert.equal(badges.length,0);assert(!size);
  }
  assert.equal((await exportPlan()).formationLabels[0].cells.length,4);
  await el('showFormationNumbers').check();assert.deepEqual(await checkNumbers(current),currentRanks);
  const oldColor=await el('regionColor').inputValue();
  await el('regionColor').fill('#ff00bf');
  assert.equal((await sampleStyles(null)).badges.find(b=>b.guard).color,'#12202b');
  await el('regionColor').fill(oldColor);await checkNumbers(current);
  console.log('PASS square and circle silhouettes, shared number order, monospaced digits, tint, opacity, outlines and cell-relative sizing');
  const snapshot=await exportPlan();assert.equal(snapshot.formationLabels.length,1);
  const ranks=snapshot.formationLabels[0].cells.flatMap(([,values])=>values);
  assert.deepEqual(ranks.sort((a,b)=>a-b),currentRanks.slice().sort((a,b)=>a-b));
  const originalPlan=await page.evaluate(()=>CrateMapViewer.simulation.model.plan);
  const guardUnit=snapshot.formationLabels[0].cells.flatMap(([,rs,ids])=>ids.filter((_,i)=>rs[i]<0))[0];
  async function editPlan(plan){
   await wait(()=>!CrateMapViewer.simulation.blockedReasons().length);
   await page.evaluate(p=>{const sim=CrateMapViewer.simulation;sim.restorePlan(sim.model,p);CrateMapViewer.draw();},plan);
   await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.state.busy&&!document.querySelector('#formationCurrent').hidden);
   assert(!(await el('formationStatus').innerText()).includes('搜索条件已变化'));
  }
  const format=v=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(v);
  const comparison=(value,peak)=>{
   const percent=peak?Math.round(1000*((value-peak)/peak))/10:0;
   const max=new Intl.NumberFormat('zh-CN',{minimumFractionDigits:1,maximumFractionDigits:2}).format(peak);
   return '\n(-'+Math.abs(percent).toFixed(1)+'%, Max: '+max+'×)';
  };
  const expectedHistory='同配置历史最优 '+format(current.value)+'×';
  const moved=structuredClone(originalPlan),moving=moved.placements.find(o=>o.id===guardUnit);
  const free=cells.find(key=>!moved.placements.some(o=>o.x*1024+o.y===key));moving.x=free>>>10;moving.y=free&1023;
  await editPlan(moved);
  async function checkCurrent(historyMatches){
   const expected=await page.evaluate(({cells,guardUnit})=>{
    const v=CrateMapViewer,sim=v.simulation,units=sim.model.plan.placements.filter(o=>cells.includes(o.x*1024+o.y));
    const sampleCount=v.state.data.probability.sampleCount,r=Number(document.querySelector('#formationRadius').value),reserve=2;
    const guards=units.filter(o=>o.id===guardUnit),mobile=units.length-guards.length;
    let sum=0;
    for(const key of cells){
     const x=key>>>10,y=key&1023,c=v.state.lookup.get(x+','+y);if(c.status!=='crate')continue;
     const near=(px,py)=>(px!==x||py!==y)&&Math.abs(px-x)<r&&Math.abs(py-y)<r;
     const slots=cells.filter(k=>near(k>>>10,k&1023)).length,fixed=guards.filter(o=>near(o.x,o.y)).length;
     sum+=sampleCount*c.probability*(fixed+Math.min(slots-fixed,mobile+reserve));
    }
    return sum/((2*r-1)**2);
   },{cells,guardUnit});
   const value=await el('formationCurrent').innerText();
   if(await el('formationTolerance').isEnabled()){
    assert(value.startsWith('当前格局绝对期望 '+format(expected)+'×\n(')&&value.includes('Max:'),value);
   }else{
    assert.equal(value.split('\n')[0],'当前格局绝对期望 '+format(expected)+'×');
    assert.equal(value.includes('同配置历史最优'),historyMatches,value);
    if(historyMatches)assert(value.includes(expectedHistory),value);
   }
  }
  await checkCurrent(true);
  const fewer=structuredClone(moved);fewer.placements=fewer.placements.filter(o=>o.id!==guardUnit);
  await editPlan(fewer);await checkCurrent(false);
  await editPlan(originalPlan);await checkCurrent(true);
  // A newly placed, untagged unit at the same location is mobile. Its quota
  // differs in manual mode, while the total and surrounding board still match.
  const relabeled=structuredClone(originalPlan);relabeled.placements.find(o=>o.id===guardUnit).id='sim-'+require('node:crypto').randomUUID();
  await editPlan(relabeled);await checkCurrent(false);
  await setAuto(true);await wait(()=>document.querySelector('#formationCurrent').textContent.includes('Max:'));
  await checkCurrent(true);await setAuto(false);
  const unrelated=structuredClone(originalPlan),outside=await page.evaluate(keys=>{
   const v=CrateMapViewer;return v.state.cells.find(c=>!keys.includes(CrateRegionStatistics.key(c))&&v.simulation.model.placement('MTNK',c.x,c.y).allowed);
  },cells);
  unrelated.placements.push({...unrelated.placements[0],id:'sim-'+require('node:crypto').randomUUID(),x:outside.x,y:outside.y});
  await editPlan(unrelated);await checkCurrent(false);await editPlan(originalPlan);await checkCurrent(true);
  const legacyRecords=JSON.parse(await read(history+'.rally'));
  delete legacyRecords.find(r=>r.context===current.context).board;
  await page.evaluate(({key,rows})=>localStorage.setItem(key,JSON.stringify(rows)),{key:history+'.rally',rows:legacyRecords});
  await editPlan(moved);await checkCurrent(true);
  assert(JSON.parse(await read(history+'.rally')).find(r=>r.context===current.context).board,'Legacy search conditions verified');
  await editPlan(originalPlan);
  const resizedBoard=structuredClone(snapshot);resizedBoard.selection.regions[0].cells=cells.filter(k=>k!==free);
  async function inspectRegion(plan){
   await el('regionRestore').setInputFiles({name:'extent.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(plan))});
   await el('mapBackupChoice').getByRole('button',{name:'仅区域划分'}).click();
   await wait(()=>!document.querySelector('#regionRestore').value&&!document.querySelector('#formationCurrent').hidden);
  }
  await inspectRegion(resizedBoard);assert(!(await el('formationCurrent').innerText()).includes('同配置历史最优'));
  await inspectRegion(snapshot);await checkCurrent(true);
  console.log('PASS manual board score, restored counts and roles, auto totals, legacy records and region/other-unit history isolation');
  const labeledPlan=await exportPlan();await setAuto(true);
  await el('formationClearLabels').click();
  await wait(()=>document.querySelector('#formationGuard').value==='0'&&document.querySelector('#formationMobile').value==='4');
  await el('editUndo').click();assert.deepEqual((await exportPlan()).formationLabels,labeledPlan.formationLabels);
  await el('editRedo').click();assert.equal((await exportPlan()).formationLabels.length,0);
  for(const part of ['仅区域划分','仅模拟放置']){
   await el('regionRestore').setInputFiles({name:'labels.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(snapshot))});
   await el('mapBackupChoice').getByRole('button',{name:part}).click();
   await wait(()=>!document.querySelector('#regionRestore').value);
   if(part==='仅区域划分')assert.equal((await exportPlan()).formationLabels.length,0);
   else await checkNumbers(current);
  }
  await el('formationGuard').fill('0');await el('formationMobile').fill('4');await el('formationReserve').fill('0');await setAuto(false);await completed('fixed');
  const pinned=JSON.parse(await read(history+'.rally'))[0];assert.deepEqual(pinned.quotas,[0,4,0]);await checkNumbers(pinned);
  const mixed=await page.evaluate(()=>{
   const m=CrateMapViewer.simulation.model,src=structuredClone(m.source);
   src.rules.RALLYTEST={...src.rules.MTNK};
   src.map.UNITS['0']=src.map.UNITS['0'].replace(/,MTNK,/i,',RALLYTEST,');
   const isolated=CrateSimulationModel.create(src),old=isolated.current().objects.find(o=>o.type==='RALLYTEST');
   if(!old||!isolated.sameFormationMobility(old.type,'MTNK')||isolated.sameFormationMobility('HYD','MTNK'))return false;
   const dest=src.cells.find(c=>!c.bridge&&isolated.placement('MTNK',c.x,c.y).allowed);
   const at=dest.x+','+dest.y,state=isolated.current(),occupants=new Map(state.occupants);
   src.rules.PARKEDTEST={SPEED:'0'};
   for(const [category,type,pass] of [['UNITS','MTNK',true],['INFANTRY','E1',true],['AIRCRAFT','ORCA',true],['UNITS','PARKEDTEST',false],['STRUCTURES','GAPOWR',false]]){
    occupants.set(at,[{id:'occupant',category,type,onBridge:false}]);
    const options={state:{...state,occupants}};
    if(isolated.placement('MTNK',dest.x,dest.y,options).allowed||
       isolated.placement('MTNK',dest.x,dest.y,{...options,ignoreMobileUnits:true}).allowed!==pass)return false;
   }
   try{isolated.adoptFormation('MTNK',[dest.y*512+dest.x],[old],isolated.plan);return false;}catch{}
   const after=isolated.current().objects.find(o=>o.id===old.id);
   return after?.type===old.type&&after.x===old.x&&after.y===old.y&&after.fields[0]===old.fields[0]&&!isolated.plan.placements.length;
  });
  assert(mixed,'preserve native vehicle type and owner');
  while(await placements()){assert(await el('editUndo').isEnabled());await el('editUndo').click();await wait(()=>!CrateMapViewer.simulation.waiting);}
  const larger=await page.evaluate(()=>{
   const v=CrateMapViewer,m=v.simulation.model,eligible=v.state.cells.filter(c=>CrateRegionStatistics.canSelect(c,v.state.data.rendering)&&m.placement('MTNK',c.x,c.y).allowed);
   return eligible.slice(0,726).map(c=>CrateRegionStatistics.key(c));
  });
  backup.selection.regions[1].cells=larger.splice(-6);assert(larger.length>200);backup.selection.regions[0].cells=larger;
  await el('regionRestore').setInputFiles({name:'rally-large.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await el('mapBackupChoice').getByRole('button',{name:'仅区域划分'}).click();
  await wait(()=>!document.querySelector('#regionRestore').value&&document.querySelector('#regionActionStatus').textContent.includes('已恢复'));
  const retained=await page.evaluate(record=>{
   const v=CrateMapViewer,s=v.state;
   return record.ids.map(id=>{s.selected=s.lookup.get((id&511)+','+(id>>>9));return v.mapOptions().selectedFormationNumber;});
  },pinned);
  assert(retained.every(v=>!v),'Undoing all placements must remove their labels from the map');
  assert(await el('formationClearLabels').isDisabled());
  assert(!await page.evaluate(()=>CrateMapViewer.mapOptions().selectedFormationNumber));
  await page.evaluate(()=>{CrateMapViewer.state.selected=null;});
  await el('formationGuard').fill('100');await el('formationMobile').fill('100');await el('formationReserve').fill('25');
  await el('formationStart').click();
  await wait(()=>window.rallyRun?.quotas[2]===25&&Number.isFinite(rallyRun.value)||document.querySelector('#formationStatus').textContent.includes('失败'));
  async function pause(){
   await page.locator('#formationStart[data-searching="true"]').click();
   await wait(()=>document.querySelector('#formationStatus').textContent.includes('已暂停，已应用'));
   await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.state.busy);
   assert.equal(await placements(),200);
  }
  await wait(()=>CrateMapViewer.simulation.model.plan.placements.length===200&&document.querySelector('#formationStart').dataset.searching==='true');
  await el('formationReserve').fill('26');
  await page.waitForTimeout(2300);
  assert.equal(await page.evaluate(()=>rallyRun.quotas[2]),25,'A numeric draft does not interrupt the worker');
  await el('formationReserve').press('Enter');
  await wait(()=>rallyRun.quotas[2]===26&&Number.isFinite(rallyRun.value)&&!document.querySelector('#formationExistingDialog').open);
  await el('formationReserve').fill('25');await el('formationReserve').press('Tab');
  await wait(()=>rallyRun.quotas[2]===25&&Number.isFinite(rallyRun.value));
  await pause();const paused=JSON.parse(await read(history+'.rally'))[0],allowed=new Set(larger);
  assert.equal(paused.roles.filter(x=>x===0).length,100);assert(paused.ids.every(id=>allowed.has((id&511)*1024+(id>>>9))));
  await page.evaluate(()=>CrateMapViewer.probabilityPolicy.setMode('opening'));
  await page.evaluate(()=>{
   const el=document.querySelector('#mapEditNotice'),obs=new MutationObserver(()=>{
    if(!el.hidden&&el.dataset.fading!=='true')window.noticeShownAt??=performance.now();
    if(el.dataset.fading==='true'){window.noticeFadeMs=performance.now()-window.noticeShownAt;obs.disconnect();}
   });obs.observe(el,{attributes:true,attributeFilter:['hidden','data-fading']});
  });
  await el('formationStart').click();
  const notice=el('mapEditNotice');assert(await notice.isVisible());assert((await notice.innerText()).includes('常规刷新'));
  const b=await notice.boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);
  assert.equal(await notice.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
  assert.equal(await notice.evaluate(e=>Number(e.style.getPropertyValue('--notice-opacity'))),0);
  await page.mouse.move(2,2);assert((await notice.evaluate(e=>Number(e.style.getPropertyValue('--notice-opacity'))))>0);
  await wait(()=>document.querySelector('#formationStatus').textContent.includes('搜索中'));
  await page.evaluate(()=>CrateMapViewer.probabilityPolicy.setMode('difference'));
  await notice.waitFor({state:'hidden',timeout:8000});assert(await page.evaluate(()=>noticeFadeMs>=2900&&noticeFadeMs<8000));await pause();
  assert.equal(await page.evaluate(()=>CrateMapViewer.probabilityPolicy.mode),'difference');
  assert(JSON.parse(await read(history+'.rally'))[0].value>=paused.value);
  await el('formationStart').evaluate(button=>button.addEventListener('click',()=>{window.searchAnchor=button.getBoundingClientRect();},true));
  await el('formationGuard').fill('99');await el('formationMobile').fill('101');await el('formationStart').click();
  const policy=el('formationExistingDialog');assert(await policy.isVisible());assert.equal(await policy.locator('[value=local]').count(),0);
  const appearance=dialog=>dialog.evaluate(d=>{
   const r=d.getBoundingClientRect(),style=getComputedStyle(d),button=getComputedStyle(d.querySelector('button'));
   const a=window.searchAnchor,w=visualViewport.width,h=visualViewport.height;
   if(!d.matches(':modal')||r.left<7||r.top<7||r.right>w-7||r.bottom>h-7)throw Error('Modal extends outside viewport');
   if(Math.abs(r.left-Math.min(a.left,w-8-r.width))>1)throw Error('Modal is not aligned with Search');
   if(a.top>=r.height+16){
    if(Math.abs(a.top-r.bottom-8)>1)throw Error('Expected the modal above Search');
   }else if(h-a.bottom>=r.height+16&&Math.abs(r.top-a.bottom-8)>1)throw Error('Expected the modal below Search');
   return [style.backgroundColor,style.border,style.padding,style.maxWidth,button.margin,button.border,button.padding];
  });
  const existingAppearance=await appearance(policy);
  await policy.locator('[value=rearrange]').click();await wait(()=>rallyRun.quotas[0]===99&&Number.isFinite(rallyRun.value));
  await pause();
  const arranged=JSON.parse(await read(history+'.rally'))[0];assert.deepEqual(arranged.quotas,[99,101,25]);
  assert.equal(arranged.roles.filter(v=>!v).length,99);assert.equal(arranged.mode,'regular');
  await el('formationStart').click();await wait(()=>document.querySelector('#formationStatus').textContent.includes('搜索中'));
  async function selectRegion(id){await el('regionActive').click();await el('regionOptions').locator('button[value="'+id+'"]').click();await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));}
  const [a,bRegion]=backup.selection.regions;
  const countValues=()=>Promise.all(['formationGuard','formationMobile','formationReserve'].map(id=>el(id).inputValue()));
  assert(!await el('formationLockCounts').isChecked());
  await el('formationLockCounts').check();await selectRegion(bRegion.id);assert.deepEqual(await countValues(),['99','101','25']);
  await setAuto(true);await el('formationLockCounts').uncheck();assert.deepEqual(await countValues(),['0','0','0']);await setAuto(false);
  for(const [id,n] of [['formationGuard','1'],['formationMobile','2'],['formationReserve','1']]){await el(id).fill(n);await el(id).press('Enter');}
  await page.waitForTimeout(2250);assert.equal(await page.evaluate(()=>rallyRun.quotas[0]),99);
  assert.equal(await el('formationStart').innerText(),'开始搜索');assert(await el('formationStart').isEnabled());
  const handoff=async action=>{
   await el('formationStart').evaluate((button,edge)=>button.scrollIntoView({block:edge}),action==='escape'?'start':'end');
   await el('formationStart').click();
   const dialog=el('formationSwitchDialog');await dialog.waitFor({state:'visible'});
   assert.deepEqual(await appearance(dialog),existingAppearance);
   const [from,to]=await page.evaluate(regions=>regions.map(CrateRegionStatistics.displayName),[a,bRegion]);
   assert.equal(await el('formationSwitchTitle').innerText(),`正在搜索「${from}」。`);
   assert.equal(await el('formationSwitchQuestion').innerText(),`应用其最佳方案并改为搜索「${to}」？`);
   if(action==='escape')await page.keyboard.press('Escape');
   else await dialog.locator('[value="'+action+'"]').click();
   await dialog.waitFor({state:'hidden'});
  };
  for(const action of ['cancel','escape']){
   await handoff(action);assert.equal(await el('formationStart').innerText(),'开始搜索');assert.equal(await page.evaluate(()=>rallyRun.quotas[0]),99);
  }
  await handoff('switch');
  await wait(()=>document.querySelector('#formationStatus').textContent.includes('已穷举'));
  await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.state.busy);
  const adopted=await exportPlan(),aLabels=adopted.formationLabels.find(row=>row.region===a.id),bLabels=adopted.formationLabels.find(row=>row.region===bRegion.id);
  assert.equal(aLabels.cells.length,200);assert.equal(bLabels.cells.length,3);
  assert.equal(await placements(),203);
  const positions=new Set(adopted.simulation.placements.map(o=>o.y*512+o.x));
  for(const layer of [aLabels,bLabels])assert(layer.cells.every(([id])=>positions.has(id)));
  assert.equal(adopted.formationReserves.find(r=>r.region===a.id&&r.type==='MTNK').count,25);
  assert.equal(adopted.formationReserves.find(r=>r.region===bRegion.id&&r.type==='MTNK').count,1);
  await setAuto(true);await selectRegion(a.id);assert.deepEqual(await countValues(),['99','101','25']);
  await el('formationType').selectOption('HYD');assert.deepEqual(await countValues(),['0','0','0']);
  await el('formationReserve').fill('7');await el('formationReserve').press('Enter');
  const withShipReserve=await exportPlan();
  assert.equal(withShipReserve.formationReserves.find(r=>r.type==='HYD'&&r.region===a.id).count,7);
  await selectRegion(bRegion.id);assert.deepEqual(await countValues(),['0','0','0']);
  await selectRegion(a.id);assert.deepEqual(await countValues(),['0','0','7']);
  await el('formationType').selectOption('MTNK');await selectRegion(bRegion.id);assert.deepEqual(await countValues(),['1','2','1']);
  await el('formationClearLabels').click();await selectRegion(a.id);assert.deepEqual(await countValues(),['0','200','25']);
  await el('formationReserve').fill('3');await el('formationReserve').press('Enter');
  const restored={name:'reserve-counts.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(adopted))};
  await el('regionRestore').setInputFiles(restored);await el('mapBackupChoice').getByRole('button',{name:'仅模拟放置'}).click();
  await wait(()=>!document.querySelector('#regionRestore').value&&document.querySelector('#formationGuard').value==='99');
  assert.deepEqual(await countValues(),['99','101','25']);
  await selectRegion(bRegion.id);assert.deepEqual(await countValues(),['1','2','1']);
  assert(await el('formationTolerance').isEnabled());
  await setAuto(true);assert.equal(await el('formationTolerance').inputValue(),'5');
  assert(await el('formationTotal').isEditable());assert.equal(await el('formationTotal').inputValue(),'4');
  for(const id of ['formationGuard','formationMobile','formationReserve'])assert(await el(id).isEditable());
  // The historical maximum can come from a different split of the same total.
  // Use distinct scores to catch the wrong comparison even when the search
  // happens to rediscover a previously tested layout on this tiny board.
  const previousAuto=await read(history+'.auto');
  const matching=JSON.parse(await read(history+'.rally')).find(r=>r.area.endsWith('/'+bRegion.id)&&r.quotas.join(',')==='1,2,1');
  assert(matching);
  const comparisonPeak=Math.max(1000,matching.value*2);
  await page.evaluate(({key,row,peak})=>{
   const seed={...row,context:'test-peak',roleRule:'placement-order-v1',peakValue:peak,peakPlan:{ids:row.ids,roles:row.roles},quotas:[0,3,1]};
   const rows=[seed,{...seed,board:'different-board',peakValue:peak*3},{...seed,quotas:[0,3,2],peakValue:peak*4}];
   localStorage.setItem(key,JSON.stringify(rows));
  },{key:history+'.auto',row:matching,peak:comparisonPeak});
  await el('formationTolerance').fill('100');await el('formationTolerance').press('Enter');
  await completed('rearrange');
  assert.deepEqual(await countValues(),['0','0','4']);
  assert.equal(await placements(),200);
  const chosen=JSON.parse(await read(history+'.auto'))[0];
  await page.waitForFunction(expected=>document.querySelector('#formationCurrent').innerText.includes(expected),
   format(chosen.value)+'×'+comparison(chosen.value,comparisonPeak));
  await page.evaluate(({key,old})=>{
   const saved=JSON.parse(localStorage.getItem(key)).filter(r=>r.context!=='test-peak');
   localStorage.setItem(key,JSON.stringify(saved.concat(JSON.parse(old||'[]'))));
  },{key:history+'.auto',old:previousAuto});
  const autoBackup=await exportPlan();
  assert.equal(autoBackup.formationReserves.find(r=>r.region===bRegion.id&&r.type==='MTNK').count,4);
  await el('formationTolerance').fill('0');await el('formationTolerance').press('Enter');
  await wait(()=>!CrateMapViewer.simulation.waiting&&!CrateMapViewer.state.busy);
  assert.equal((await countValues()).reduce((s,v)=>s+Number(v),0),4);
  assert.equal(await el('formationExistingDialog').isVisible(),false);
  await selectRegion(a.id);
  await el('formationTotal').fill('');await el('formationTotal').press('Enter');
  assert.equal(await el('formationTotal').inputValue(),'225');
  await el('formationTotal').fill('12');await el('formationTotal').press('Enter');
  assert.deepEqual(await countValues(),['12','0','0']);
  const excludedPosts=await page.evaluate(()=>{
   const send=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(data,...args){
    if(data.action==='start'&&data.input?.rally&&!('finiteMs' in data)){
     window.excludedTransit=Array.from(data.input.rally.transitOnly);Worker.prototype.postMessage=send;
    }
    return send.call(this,data,...args);
   };
   return CrateMapViewer.simulation.model.plan.placements.map(o=>o.y*512+o.x+(o.onBridge?262144:0));
  });
  await el('formationStart').click();await el('formationExistingDialog').locator('button[value=exclude]').click();
  await wait(()=>document.querySelector('#formationStatus').textContent.includes('搜索中'));
  const transit=await page.evaluate(()=>window.excludedTransit);
  assert.equal(excludedPosts.length,200);
  assert(excludedPosts.every(id=>transit.includes(id)),'excluded vehicles provide transit lanes');
  await el('formationTolerance').fill('100');await el('formationTolerance').press('Enter');
  await wait(()=>document.querySelector('#formationReserve').value==='12'&&document.querySelector('#formationMobile').value==='0');
  assert.deepEqual(await countValues(),['0','0','12']);assert.equal(await el('formationStart').innerText(),'搜索中');
  await el('formationTotal').fill('16');await page.waitForTimeout(2150);
  assert.equal(await el('formationTotal').inputValue(),'16');assert.deepEqual(await countValues(),['0','0','12']);
  await el('formationTotal').press('Enter');
  await wait(()=>rallyRun.quotas[2]===16&&Number.isFinite(rallyRun.value)&&!document.querySelector('#formationExistingDialog').open);
  await el('formationTotal').fill('12');await el('formationTotal').press('Tab');
  await wait(()=>rallyRun.quotas[2]===12&&Number.isFinite(rallyRun.value));
  await pause();await el('formationTolerance').fill('0');await el('formationTolerance').press('Tab');
  await wait(()=>rallyRun.tolerance===0&&Math.abs(rallyRun.value-rallyRun.peak)<=1e-10&&document.querySelector('#formationStatus').textContent.includes('已暂停'));
  assert.equal((await countValues()).reduce((s,v)=>s+Number(v),0),12);
  await el('formationTotal').fill('15');await el('formationTotal').press('Enter');
  assert.equal((await countValues()).reduce((s,v)=>s+Number(v),0),15);
  await setAuto(false);assert(await el('formationTotal').isEditable());await setAuto(true);
  for(const id of ['formationGuard','formationMobile','formationReserve'])assert(await el(id).isEditable());
  console.log('PASS automatic allocation, editable total and tolerance, deployment removal and exported reserves');
  const loadPlan=async(data,part)=>{
   await el('regionRestore').setInputFiles({name:'sync.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
   await el('mapBackupChoice').getByRole('button',{name:part}).click();
   await wait(()=>!document.querySelector('#regionRestore').value&&!CrateMapViewer.simulation.waiting);
  };
  const expectCounts=async(...values)=>page.waitForFunction(v=>['formationGuard','formationMobile','formationReserve','formationTotal'].every((id,i)=>Number(document.getElementById(id).value)===v[i]),[...values,values.reduce((a,b)=>a+b,0)],{timeout:15000});
  await loadPlan(snapshot,'全部导入');await expectCounts(1,3,2);
  await page.evaluate(()=>CrateMapViewer.probabilityPolicy.setMode('regular'));
  const legacyTags=structuredClone(snapshot);
  delete legacyTags.formationLabels[0].placementOrder;legacyTags.formationLabels[0].guardOrder='placement';
  legacyTags.formationLabels[0].cells=legacyTags.formationLabels[0].cells.map(([id,ranks])=>[id,ranks.map(rank=>rank<0?-9:rank)]);
  await loadPlan(legacyTags,'全部导入');await expectCounts(1,3,2);
  await checkNumbers(current);const migrated=await exportPlan();assert(migrated.formationLabels[0].cells.every(([,ranks,ids])=>ids.length===ranks.length));
  assert.deepEqual(migrated.formationLabels[0].cells.flatMap(([,ranks])=>ranks).sort((a,b)=>a-b),currentRanks.slice().sort((a,b)=>a-b));
  await selectRegion(bRegion.id);await el('regionTool').selectOption('fill');await el('regionOperation').selectOption('add');
  if(await el('minimap').isChecked())await el('minimapToggle').click();
  await el('map').scrollIntoViewIfNeeded();
  const xy=await page.evaluate(id=>{
   const v=CrateMapViewer,c=v.state.lookup.get((id&511)+','+(id>>>9));v.focus(c);v.draw();
   const r=document.getElementById('map').getBoundingClientRect(),{width,height}=v.viewport,k=Math.min(r.width/width,r.height/height);
   return [r.left+(r.width-width*k)/2+(v.state.x+c.px*v.state.scale)*k,r.top+(r.height-height*k)/2+(v.state.y+c.py*v.state.scale)*k];
  },current.ids[0]);
  await page.mouse.click(...xy);
  await wait(()=>document.querySelector('#regionActionStatus').textContent.includes('并入'));
  const filled=await exportPlan();assert.deepEqual(filled.selection.regions.find(r=>r.id===bRegion.id).cells.slice().sort(),snapshot.selection.regions[0].cells.slice().sort());
  await expectCounts(1,3,0);await setAuto(false);
  await el('formationGuard').fill('2');await el('formationMobile').fill('0');await completed('rearrange');
  await wait(()=>{const v=CrateMapViewer,s=v.state,saved=s.selected;try{return v.simulation.model.current().objects.filter(o=>o.placed).every(o=>{s.selected=s.lookup.get(o.x+','+o.y);return Number(v.mapOptions().selectedFormationNumber)>0;});}finally{s.selected=saved;}});
  const reduced=await exportPlan(),posts=reduced.formationLabels.flatMap(layer=>layer.cells);
  assert.deepEqual(posts.flatMap(([,ranks])=>ranks).sort((a,b)=>a-b),[-2,-1]);
  assert.deepEqual(posts.flatMap(([,ranks,ids])=>ids).sort(),reduced.simulation.placements.map(o=>o.id).sort());
  assert(reduced.formationLabels.every(layer=>layer.region===bRegion.id));
  await page.evaluate(({posts,old})=>{
   const v=CrateMapViewer,s=v.state,before=s.selected;
   try{for(const id of old){
    s.selected=s.lookup.get((id&511)+','+(id>>>9));
    const label=v.mapOptions().selectedFormationLabel;
    if(posts.some(([p])=>p===id)?!Number(label?.text):!!label)throw Error('Wrong guard square after region reassignment');
   }}finally{s.selected=before;}
  },{posts,old:current.ids});
  await el('formationGuard').fill('0');await el('formationStart').click();
  await wait(()=>CrateMapViewer.simulation.model.current().objects.every(o=>!o.placed)&&!CrateMapViewer.simulation.waiting);
  assert.deepEqual((await exportPlan()).formationLabels,[]);
  console.log('PASS filled region reassignment, reduced and zero formations, placement order and legacy tag migration');await setAuto(true);
  await loadPlan(snapshot,'全部导入');await expectCounts(1,3,2);
  await el('formationReserve').fill(String(Number.MAX_SAFE_INTEGER));await el('formationReserve').press('Enter');
  assert.equal(await el('formationTotal').inputValue(),'9007199254740995');
  await el('formationReserve').fill('2');await el('formationReserve').press('Enter');
  await el('formationMobile').fill('10');await el('formationMobile').press('Enter');
  await loadPlan(snapshot,'仅模拟放置');await expectCounts(1,10,2);
  await el('formationReserve').fill('7');await el('formationReserve').press('Enter');
  await loadPlan(snapshot,'仅模拟放置');await expectCounts(1,10,2);
  const cropped=structuredClone(snapshot),guardCell=current.ids[current.roles.indexOf(0)];
  cropped.selection.regions[0].cells=[(guardCell&511)*1024+(guardCell>>>9)];
  await loadPlan(cropped,'仅区域划分');await expectCounts(1,0,2);
  await loadPlan(snapshot,'仅区域划分');await expectCounts(1,3,2);
  await el('simulationReset').click();await expectCounts(0,0,2);
  await el('editUndo').click();await expectCounts(1,3,2);
  await el('editRedo').click();await expectCounts(0,0,2);
  await el('regionToggle').click();await el('regionEditorTab').click();
  await el('formationLockCounts').check();await loadPlan(snapshot,'仅模拟放置');await expectCounts(0,0,2);
  await el('formationLockCounts').uncheck();await expectCounts(1,3,2);
  // Reopen the original file, then use the actual restore-edits banner.
  await page.evaluate(()=>{window.previousFormationModel=CrateMapViewer.simulation.model;});
  await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  await wait(()=>CrateMapViewer.simulation.model&&CrateMapViewer.simulation.model!==window.previousFormationModel&&!CrateMapViewer.state.busy);
  await loadPlan(snapshot,'仅区域划分');await expectCounts(0,0,2);
  await el('simulationRestoreCache').click();await expectCounts(1,3,2);
  await page.evaluate(()=>{
   const state=CrateMapViewer.state,key='crate-simulation-v1:'+(state.editMapSha||state.data.metadata.sourceSha256)+':'+state.data.metadata.version;
   const legacy=JSON.parse(localStorage[key]);delete legacy.formationLabels;localStorage[key]=JSON.stringify(legacy);
  });
  await page.goto(process.env.SIM_BASE+'maps.html');
  await wait(()=>!!document.querySelector('#mapFile').onchange);
  await el('version').selectOption('yr');
  await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  await page.waitForFunction(sha=>window.CrateMapViewer?.state.data?.metadata.sourceSha256===sha&&CrateMapViewer.simulation.model&&!CrateMapViewer.state.busy,snapshot.mapSha256,{timeout:120000});
  await loadPlan(snapshot,'仅区域划分');
  await el('regionEditorTab').click();
  await el('formationSettings').locator('summary').click();
  await el('simulationRestoreCache').click();await expectCounts(0,4,2);
  console.log('PASS same-region edits, undo/redo, resized partitions, lock, plan import, labeled and legacy saved edits');
  assert.deepEqual(errors,[]);
  console.log('PASS locked and unlocked region changes, unlabeled units, type-specific reserves, selective import and export');
  console.log('PASS region handoff, cancellation, both regions retain applied labels, selective plan round trip and table defaults');
  console.log('PASS '+process.env.SIM_EDITION+' 200 deployed units + 25 shared reserves, region size '+larger.length+', pause/apply and resume.');
  console.log('PASS '+process.env.SIM_EDITION+' ordinary and rally searches, shared reserve only, exact deployment counts, separate histories, native mixed-mobility identity.');
 }catch(e){console.error('UI status',await el('formationStatus').textContent({timeout:1000}).catch(()=>''),await page.evaluate(()=>({run:window.rallyRun,counts:['formationGuard','formationMobile','formationReserve','formationTotal'].map(id=>document.getElementById(id)?.value)})).catch(()=>null));throw e;}
 finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
