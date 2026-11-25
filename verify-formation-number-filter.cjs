'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1480,height:900}});
  await page.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','zh-CN'));
  await page.route('**/language-settings.js*',route=>route.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"zh-CN"};'}));
  await page.goto(process.env.SIM_BASE+'maps.html');
  const el=id=>page.locator('#'+id);
  if(process.env.SIM_FIXTURE){
   await page.waitForFunction(()=>!!document.querySelector('#mapFile').onchange);
   await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
  }
  await page.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
  await el('regionEditorTab').click();
  await page.locator('#formationSettings summary').click();
  const layout=await page.evaluate(()=>{
   const box=id=>document.getElementById(id).getBoundingClientRect();
   const a=box('formationCurrentNumbers'),b=box('formationLockCounts'),radius=box('formationRadius'),reset=box('formationRadiusDefault');
   return {sameRow:Math.abs(a.y-b.y)<2,resetBeside:reset.x>=radius.right&&Math.abs(reset.y-radius.y)<2,resetSize:reset.width};
  });
  assert(layout.sameRow&&layout.resetBeside&&layout.resetSize<=28,JSON.stringify(layout));
  const initialRadius=await el('formationRadius').inputValue();
  await el('formationRadius').fill(String(Number(initialRadius)+1));
  await el('formationRadiusDefault').click();
  assert.equal(await el('formationRadius').inputValue(),initialRadius);
  assert.equal(await el('unitBuffRadius').inputValue(),initialRadius);
  assert.equal(await el('formationCurrentNumbers').isChecked(),false);
  const fixture=await page.evaluate(()=>{
   const v=CrateMapViewer,m=v.simulation.model,R=CrateRegionStatistics,doc=R.defaults();
   const cells=v.state.cells.filter(c=>R.canSelect(c,v.state.data.rendering)&&m.placement('MTNK',c.x,c.y).allowed&&m.placement('YHVR',c.x,c.y).allowed).slice(0,4);
   if(cells.length!==4)throw Error('Need four free land cells');
   const plan=m.plan;
   const units=cells.map((c,i)=>({id:'sim-check-'+i,type:i===2?'YHVR':'MTNK',category:'UNITS',x:c.x,y:c.y,facing:64,subcell:0,onBridge:false}));
   plan.placements.push(...units);
   cells.forEach((c,i)=>doc.regions[i===1?1:0].cells.add(R.key(c)));
   return {units,format:'crate-atlas-plan',version:1,mapSha256:v.state.data.metadata.sourceSha256,selection:R.toJSON(doc),simulation:plan};
  });
  const {units,...payload}=fixture;
  async function restore(high,partition=false){
   const entry=(i,rank)=>[units[i].y*512+units[i].x,[rank],[units[i].id]];
   const layer=(type,cells)=>({region:'r1',type,radius:3,placementOrder:'shared-reserve-placement-v5',reserve:0,cells});
   // The second tank is now inside r2 despite its original r1 tag.
   const data={...payload,formationLabels:[layer('MTNK',[entry(0,-1),entry(1,high)]),layer('YHVR',[entry(2,2)])]};
   if(!partition)delete data.selection;
   await el('regionRestore').setInputFiles({name:'rank-test.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
   if(partition)await el('mapBackupChoice').getByRole('button',{name:'全部导入'}).click();
   await page.waitForFunction(n=>document.getElementById('formationRankSlider').max===String(n),high,{timeout:15000});
  }
  async function verify(expected,cap,max){
   const got=await page.evaluate(units=>{
    const v=CrateMapViewer,s=v.state,original=s.selected;
    try{
     const selected=units.map(({x,y})=>{s.selected=s.lookup.get(x+','+y);return Number(v.mapOptions().selectedFormationNumber)||0;});
     s.selected=null;v.frame();
     const ctx=CanvasRenderingContext2D.prototype,fill=ctx.fillText,painted=[];
     ctx.fillText=function(value,...args){
      if(['#dbbe00','#00d4f0'].includes(this.fillStyle))painted.push(Number(value));
      return fill.call(this,value,...args);
     };
     try{v.draw();}finally{ctx.fillText=fill;}
     return {selected,painted:painted.sort((a,b)=>a-b)};
    }finally{s.selected=original;}
   },units);
   assert.deepEqual(got.selected,expected);
   assert.deepEqual(got.painted,expected.filter(Boolean).sort((a,b)=>a-b));
   assert.equal(await el('formationRankSlider').inputValue(),String(cap));
   assert.equal(await el('formationRankLimit').inputValue(),String(cap));
   assert.equal(await el('formationRankLimit').getAttribute('max'),String(max));
  }
  await restore(5,true);await verify([1,5,2,0],5,5);
  await el('formationCurrentNumbers').check();await verify([1,0,0,0],5,5);
  await el('formationType').selectOption('YHVR');await verify([0,0,2,0],5,5);
  await el('regionActive').click();await page.locator('#regionOptions button[value="r2"]').click();
  await verify([0,0,0,0],5,5);
  await el('formationType').selectOption('MTNK');await verify([0,5,0,0],5,5);
  await el('formationCurrentNumbers').uncheck();
  await restore(7);await verify([1,7,2,0],7,7);
  await el('formationRankLimit').fill('4');await el('formationRankLimit').press('Enter');
  await restore(6);await verify([1,0,2,0],4,6);
  await restore(3);await verify([1,3,2,0],3,3);
  await restore(5);await verify([1,5,2,0],5,5);
  await el('formationRankSlider').fill('0');await verify([0,0,0,0],0,5);
  console.log('PASS compact Chinese controls, radius reset, global rank cap, current region/type, selected and ordinary labels');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
