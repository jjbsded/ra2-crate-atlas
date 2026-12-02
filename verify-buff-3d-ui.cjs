/* Full/Toy: automatic numerical warming, shared 3D values and no duplicate jobs. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const toy=process.env.SIM_EDITION==='toy',edition=toy?'toy':'full',base=process.env.SIM_BASE||'http://127.0.0.1:8767/';
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1800,height:1200}}),errors=[];p.on('pageerror',e=>errors.push(e.stack));
 await p.addInitScript(()=>{window.buff3dQA={jobs:[],paints:[],entries:[],context:null,gaps:[]};const Native=Worker;window.Worker=class extends Native{constructor(url,...args){super(url,...args);if(String(url).includes('buff-expectation-worker')){const send=this.postMessage.bind(this);this.postMessage=(m,...args)=>{if(m.radius)buff3dQA.jobs.push({id:m.id,mapKey:m.mapKey,radius:m.radius});if(m.paint)buff3dQA.paints.push(m.requestId);return send(m,...args);};}}};});
 await p.route('**/terrain3d.js*',async route=>{const response=await route.fetch(),body=await response.text(),needle='function probabilityControls(p){';assert(body.includes(needle));await route.fulfill({response,body:body.replace(needle,needle+'if(hasProbability&&probabilityMode!=="off")buff3dQA.entries=probabilityCells(cells,{...p,mode:probabilityMode});').replace('wantedLabels=new Map(projected.map','buff3dQA.layout={candidates:Array.from(fields.values()).flatMap(f=>f.labels),limit,width,heightPx,showOrdinary,selected,mode:probabilityMode,anchor:selected?point(selected):null};wantedLabels=new Map(projected.map').replace('function layoutProbabilityLabels(){','function layoutProbabilityLabels(){if(!holdRank&&motionTime!==null&&window.testRankCadence)(window.allowedTimes??=[]).push(lastRank);buff3dQA.settled=()=>!motionTime&&!settleLabels&&!fades.size&&!syncLabels;')+`\n{const make=CrateTerrain3D.create;CrateTerrain3D.create=o=>make({...o,getContext(){const c=o.getContext();buff3dQA.context=c;return c;}});}`});});
 await p.goto(base+(toy?'index.html':'maps.html'));if(toy)await p.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy,null,{timeout:120000});
 await p.locator('#loadHeck').click();await p.locator('#officialMapSearch').fill('白令海峡');await p.locator('#officialMapMode').selectOption('standard');await p.locator('#officialMapList .official-map-row').first().click();await p.locator('#officialMapAnalysisVersion').selectOption('yr');
 await p.evaluate(()=>{buff3dQA.jobs=[];buff3dQA.paints=[];buff3dQA.gaps=[];let last=performance.now();buff3dQA.heartbeat=setInterval(()=>{const now=performance.now();buff3dQA.gaps.push(now-last);last=now;},16);});const started=Date.now();await p.locator('#officialMapAnalyze').click();
 await p.waitForFunction(()=>window.CrateMapViewer?.state.data.metadata.filename==='xmp26s6.map'&&!CrateMapViewer.state.busy,null,{timeout:120000});
 assert.equal(await p.locator('#probabilityToggle').getAttribute('data-mode'),'crate');await p.waitForFunction(()=>buff3dQA.jobs.length>0,null,{timeout:30000});
 await p.waitForFunction(()=>!CrateMapViewer.buffExpectation.status.pending&&CrateMapViewer.buffExpectation.status.cells>0,null,{timeout:180000});
 const warm=await p.evaluate(()=>({jobs:buff3dQA.jobs.slice(),paints:buff3dQA.paints.length,status:CrateMapViewer.buffExpectation.status,gapMax:Math.max(...buff3dQA.gaps)}));warm.elapsed=Date.now()-started;assert.equal(warm.jobs.length,1);assert.equal(warm.paints,0,'Hidden background computation must not rasterize the map');
 await p.locator('#probabilityToggle').click();await p.waitForFunction(()=>CrateMapViewer.buffExpectation.status.rasterReady);assert.equal(await p.evaluate(()=>buff3dQA.jobs.length),1,'Opening the Buff layer reuses the warmed numerical field');
 await p.addScriptTag({url:base+'lib/three-r160.min.js'});await p.evaluate(()=>{const Native=THREE.WebGLRenderer;THREE.WebGLRenderer=class extends Native{constructor(o){super(o);buff3dQA.renderer=this;const render=this.render.bind(this);this.render=(scene,camera)=>{buff3dQA.scene=scene;buff3dQA.camera=camera;render(scene,camera);};}};});
 await p.locator('#terrain3dOpen').click();await p.waitForFunction(()=>!document.getElementById('terrain3dDialog').hidden&&!document.getElementById('terrain3dStage').classList.contains('is-loading'),null,{timeout:90000});assert.equal(await p.locator('#terrain3dError').textContent(),'');assert.equal(await p.locator('#probabilityToggle').getAttribute('data-mode'),'buff');
 async function verify(mode){await p.waitForFunction(mode=>buff3dQA.scene?.getObjectByName('probability')?.userData.mode===mode,mode);await p.waitForFunction(mode=>buff3dQA.settled?.()&&(mode==="off"||buff3dQA.layout?.mode===mode),mode,{timeout:60000});return p.evaluate(mode=>{const qa=buff3dQA,v=CrateMapViewer,layer=qa.scene.getObjectByName('probability'),entries=qa.entries,meshes=layer.children.filter(c=>c.isMesh),sprites=layer.children.find(c=>c.isGroup)?.children||[];if(mode==='off'){if(layer.visible)throw Error('Off layer is visible');return {mode};}const labels=new Set(entries.filter(e=>e.label).map(e=>e.cell.x+','+e.cell.y));if(!['units','price'].includes(mode)&&!entries.length||meshes.reduce((n,m)=>n+m.userData.cellCount,0)!==entries.filter(e=>e.alpha>0).length||sprites.length>(qa.layout?.limit??0)||sprites.some(s=>!labels.has(s.userData.cell.x+','+s.userData.cell.y)&&!(s.userData.cell.x===qa.layout.selected?.x&&s.userData.cell.y===qa.layout.selected?.y)))throw Error('3D geometry/labels do not match entries');
  if(sprites.some(s=>s.material.depthTest||s.material.depthWrite||meshes.some(m=>m.renderOrder>=s.renderOrder)))throw Error('Numerical label can be covered by the ground in '+mode);
  // Independently verify the complete set, including an off-centre selected anchor.
  const layout=qa.layout;
  if(layout){
   const key=c=>c.x+','+c.y,rows=[],anchor=layout.anchor?.clone().project(qa.camera)||{x:0,y:0};
   for(const label of layout.showOrdinary?layout.candidates:[]){
    const p=label.position.clone().project(qa.camera);
    if(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))>1)continue;
    const x=(p.x-anchor.x)*layout.width/2,y=(p.y-anchor.y)*layout.heightPx/2;
    rows.push({cell:label.entry.cell,d:x*x+y*y,value:label.entry.magnitude??Math.abs(label.entry.multiplier)});
   }
   const near=(a,b)=>a.d-b.d||a.cell.x-b.cell.x||a.cell.y-b.cell.y;
   rows.sort(near);const selected=rows.splice(0,Math.ceil(layout.limit/2));
   rows.sort((a,b)=>b.value-a.value||near(a,b));selected.push(...rows.slice(0,layout.limit-selected.length));
   const ids=new Set(selected.map(x=>key(x.cell)));
   if(mode!=='price'&&layout.selected&&!ids.has(key(layout.selected))&&layout.anchor){
    const p=layout.anchor.clone().project(qa.camera);
    if(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<=1&&(mode!=='units'||v.unitBuffs.values().some(u=>key(u.unit)===key(layout.selected)))){
     if(ids.size>=layout.limit)ids.delete(key(selected.at(-1).cell));ids.add(key(layout.selected));
    }
   }
   if(sprites.length!==ids.size||sprites.some(s=>!s.visible||!ids.has(key(s.userData.cell))))throw Error('3D distance/value split or viewport clipping mismatch');
  }
  for(const e of entries){if(mode==='price'){if(e.sale===undefined||!e.label)throw Error('Missing price pair');continue;}const value=mode==='buff'?v.buffExpectation.get(e.cell.x,e.cell.y):mode==='units'?v.unitBuffs.values().find(u=>u.unit.x===e.cell.x&&u.unit.y===e.cell.y)?.value:v.display.get(v.state.lookup.get(e.cell.x+','+e.cell.y)).multiplier;if(value!==e.multiplier)throw Error('3D value differs from shared data');}return {mode,entries:entries.length,meshes:meshes.length,labels:sprites.length,memory:qa.renderer.info.memory};},mode);}
 const views=[await verify('buff')];
 assert.equal(await p.locator('#terrain3dLabelTuning').count(),0);
 assert.equal(await p.evaluate(()=>buff3dQA.layout.limit),255);
 const selectedBefore=await p.locator('#terrain3dDetail').textContent();
 const canvas=p.locator('#terrain3dCanvas'),box=await canvas.boundingBox();
 await canvas.click({position:{x:box.width*.34,y:box.height*.62}});
 assert.notEqual(await p.locator('#terrain3dDetail').textContent(),selectedBefore);
 await verify('buff');await p.locator('#terrain3dLeft').click();await verify('buff');
 // A held, slowly moving camera can refresh the ranking, at most once per 200 ms.
 await p.evaluate(()=>{window.allowedTimes=[];window.testRankCadence=true;});
 const rect=await canvas.boundingBox(),cx=rect.x+rect.width*.44,cy=rect.y+rect.height*.54;
 await p.mouse.move(cx,cy);await p.mouse.down({button:'right'});
 for(let i=1;i<=32;i++){await p.mouse.move(cx+i*2,cy);await p.waitForTimeout(30);}
 await p.mouse.up({button:'right'});
 const times=await p.evaluate(()=>{window.testRankCadence=false;return [...new Set(window.allowedTimes)];});
 assert(times.length>=2,'Slow pan should update labels during the gesture');
 assert(times.slice(1).every((v,i)=>v-times[i]>=199),'Moving rankings must be at least 200 ms apart');
 await verify('buff');
 const selectedTip=p.locator('#terrain3dLabels .terrain3d-label.selected:visible');
 const tipPosition=()=>selectedTip.evaluate(n=>[n.offsetLeft,n.offsetTop]);
 const expectedTip=await tipPosition();
 for(const mode of ['units','price','off','crate','buff']){
  await p.locator('#probabilityToggle').click();views.push(await verify(mode));
  assert.deepEqual(await tipPosition(),expectedTip,'Selection tip moved in '+mode);
 }
 assert.equal(await p.evaluate(()=>buff3dQA.jobs.length),1);
 await p.evaluate(()=>{const input=document.getElementById('unitBuffRadius');input.value='4';input.dispatchEvent(new Event('input',{bubbles:true}));});await p.waitForFunction(()=>buff3dQA.jobs.length===2);assert(await p.locator('#terrain3dLeft').isEnabled());
 await p.waitForFunction(()=>!CrateMapViewer.buffExpectation.status.pending,null,{timeout:180000});await p.waitForTimeout(100);views.push(await verify('buff'));assert(await p.locator('#terrain3dProbabilityNote').isHidden());
 const out=path.resolve('output/buff-3d-qa');fs.mkdirSync(out,{recursive:true});await p.locator('#terrain3dDialog').screenshot({path:path.join(out,edition+'.png')});await p.locator('#terrain3dClose').click();
 await p.locator('#probabilityToggle').click({button:'right'});assert.equal(await p.locator('#probabilityToggle').getAttribute('data-mode'),'crate');await p.waitForTimeout(100);assert.equal(await p.evaluate(()=>buff3dQA.jobs.length),2,'Hiding a field keeps the completed data');
 await p.evaluate(()=>clearInterval(buff3dQA.heartbeat));assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,edition+'.json'),JSON.stringify({status:'PASS',warm,views,errors},null,2));console.log('PASS',edition,'automatic background field, lazy rasterization, 3D values/labels, shared modes, radius refresh and numerical job reuse',warm.elapsed+'ms cold load');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
