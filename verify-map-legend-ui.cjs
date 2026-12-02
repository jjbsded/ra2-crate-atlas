'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const toy=!!process.env.POLICY_TOY,base=process.env.POLICY_BASE||'http://127.0.0.1:8781',result=process.env.POLICY_RESULT||'/output/opening-policy-map/result.json';
const tenth=v=>Math.round((v+Number.EPSILON)*10)/10;
const near=(a,b,tol=1e-4)=>assert(Math.abs(a-b)<tol,`${a} != ${b}`);
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1900,height:1300},deviceScaleFactor:1.5}),errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await p.goto(base+(toy?'/index.html':'/maps.html')+'?result='+encodeURIComponent(result));await p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
 const slider=p.locator('#mapLegendControl');await slider.scrollIntoViewIfNeeded();assert(await slider.isVisible());assert.equal(await slider.getAttribute('role'),'slider');
 const terrain=p.locator('#legendTerrain'),menu=p.locator('#legendSpecial');
 await terrain.click();
 const popup=p.locator('#legendTerrainOptions');assert((await popup.boundingBox()).y+(await popup.boundingBox()).height<=(await terrain.boundingBox()).y);
 await popup.locator('[data-value="land"]').click();assert.equal(await p.locator('#filter').inputValue(),'land');
 await p.locator('#filter').selectOption('all',{force:true});assert.equal(await popup.locator('[aria-selected=true]').getAttribute('data-value'),'all');
 const all=p.locator('#legendSpecialAll'),ids=['zeroLayer','zeroValues','baselineLayer','baselineValues'];
 for(const checked of [true,false]){
  await all.click();assert(!await menu.evaluate(e=>e.open));for(const id of ids)assert.equal(await p.locator('#'+id).isChecked(),checked);
 }
 await p.locator('#zeroLayer').evaluate(e=>e.click());assert(await all.evaluate(e=>e.indeterminate));
 await menu.locator('summary').click();
 for(const id of ['zeroLayer','zeroValues','baselineLayer','baselineValues']){
  const item=menu.locator('[data-setting="'+id+'"]'),top=p.locator('#'+id),old=await top.isChecked();
  await item.click();assert.equal(await top.isChecked(),!old);
  await top.evaluate(e=>e.click());assert.equal(await item.isChecked(),old);
 }
 await p.locator('#legendThreshold').fill('0');assert.equal(Number(await p.locator('#threshold').inputValue()),0);
 await menu.locator('summary').click();
 const read=()=>p.evaluate(()=>CrateMapViewer.mapOptions().threshold),layout=()=>p.evaluate(()=>CrateMapViewer.legendControl.status);
 let s=await layout();assert(s.ticks.some(t=>t.value===0&&t.label==='0×'));assert(s.ticks.some(t=>t.value===1&&t.label==='1×'));
 async function click(position,offset=0){await slider.scrollIntoViewIfNeeded();const r=await slider.boundingBox();await p.mouse.click(r.x+r.width*position+offset,r.y+r.height/3);}
 const snapshot=await p.evaluate(()=>({selected:CrateMapViewer.state.selected&&[CrateMapViewer.state.selected.x,CrateMapViewer.state.selected.y],plan:CrateMapViewer.state.data.metadata.simulationPlan}));
 await click(.4);near(await read(),tenth(Math.expm1(Math.log1p(s.maximum)*.4)));near(Number(await p.locator('#threshold').inputValue()),await read());
 const one=Math.log(2)/Math.log1p(s.maximum);await click(one,3);assert.equal(await read(),1);near(Number(await p.locator('#thresholdRange').inputValue()),10);
 await click(one,10);assert.notEqual(await read(),1);await click(0,3);assert.equal(await read(),0);
 let r=await slider.boundingBox();await p.mouse.move(r.x+4,r.y+5);await p.mouse.down();await p.mouse.move(r.x+r.width*.7,r.y+5,{steps:8});await p.mouse.move(r.x+r.width*.8,r.y+100,{steps:4});await p.mouse.up();near(await read(),tenth(Math.expm1(Math.log1p(s.maximum)*.8)));
 assert.deepEqual(await p.evaluate(()=>({selected:CrateMapViewer.state.selected&&[CrateMapViewer.state.selected.x,CrateMapViewer.state.selected.y],plan:CrateMapViewer.state.data.metadata.simulationPlan})),snapshot,'Legend gestures cannot select cells or edit the map');
 await slider.focus();await p.keyboard.press('Home');assert.equal(await read(),0);await p.keyboard.press('ArrowRight');assert((await read())>0);await p.keyboard.press('End');near(await read(),tenth(s.maximum));
 await p.locator('#probabilityPolicy').click();await p.locator('#probabilityPolicy').click();await p.waitForFunction(()=>!CrateMapViewer.state.probabilityPolicyPending&&CrateMapViewer.legendControl.status.difference);s=await layout();
 for(const v of [0,1,-1])assert(s.ticks.some(t=>t.value===v));const mandatory=s.ticks.filter(t=>t.required).sort((a,b)=>a.left-b.left);for(let i=1;i<mandatory.length;i++)assert(mandatory[i].left>=mandatory[i-1].left+mandatory[i-1].width);
 await click(.25);near(await read(),tenth(Math.expm1(Math.log1p(s.maximum)*.5)));await click(.5,3);assert.equal(await read(),0);await click(.5+Math.log(2)/Math.log1p(s.maximum)/2,3);assert.equal(await read(),1);
 await p.setViewportSize({width:1400,height:1000});await p.waitForTimeout(100);await slider.scrollIntoViewIfNeeded();s=await layout();await click(.7);near(await read(),tenth(Math.expm1(Math.log1p(s.maximum)*.4)));
 await p.locator('#fullscreen').click();await p.waitForTimeout(100);s=await layout();await click(.7);near(await read(),tenth(Math.expm1(Math.log1p(s.maximum)*.4)));await p.locator('#fullscreen').click();await p.setViewportSize({width:1900,height:1300});await p.waitForTimeout(100);
 for(let i=0;i<4&&await p.locator('#probabilityToggle').getAttribute('data-mode')!=='off';i++)await p.locator('#probabilityToggle').click();await p.waitForFunction(()=>!CrateMapViewer.legendControl.status.visible);assert(await slider.isHidden());await p.locator('#probabilityToggle').click();await p.waitForFunction(()=>CrateMapViewer.legendControl.status.visible);
 const layer=p.locator('#regionColorOverlay'),isOn=async()=>await layer.getAttribute('aria-pressed')==='true';assert.equal(await layer.getAttribute('data-mode'),'auto');assert.equal(await isOn(),false);
 await p.locator('#simulationPlaceTab').click();for(const type of ['MTNK','HYD','YHVR']){await p.locator('#simulationObject').selectOption(type);assert.equal(await isOn(),true,type);}
 for(const type of ['GAPOWR','NACNST']){await p.locator('#simulationObject').selectOption(type);assert.equal(await isOn(),false,type);}
 await p.locator('#simulationObject').selectOption('MTNK');for(const tool of ['normal','chrono','magnet','restore']){await p.locator('#simulationTool').selectOption(tool);assert.equal(await isOn(),false,tool);}await p.locator('#simulationTool').selectOption('place');assert.equal(await isOn(),true);
 await layer.click();assert.equal(await layer.getAttribute('data-mode'),'off');await p.locator('#simulationObject').selectOption('HYD');assert.equal(await isOn(),false);await layer.click();await p.locator('#simulationObject').selectOption('NACNST');assert.equal(await isOn(),true,'Manual On wins');await layer.click();assert.equal(await isOn(),false,'Returning to Auto evaluates the current object');
 await p.locator('#regionToggle').click();assert.equal(await isOn(),true);await p.locator('#viewMode').click();assert.equal(await isOn(),false);await p.locator('#simulationPlaceTab').click();await p.locator('#map').focus();await p.keyboard.down('Control');assert.equal(await isOn(),true);await p.keyboard.up('Control');assert.equal(await isOn(),false,'Temporary picker restores the current automatic rule');await p.locator('#viewMode').click();
 fs.mkdirSync('output/map-legend-qa',{recursive:true});const download=p.waitForEvent('download',{timeout:120000});await p.locator('#mapImageExport').click();await(await download).saveAs(`output/map-legend-qa/${toy?'toy':'full'}-export.webp`);assert.deepEqual(errors,[]);await p.locator('#canvasHost').screenshot({path:`output/map-legend-qa/${toy?'toy':'full'}.png`});
 console.log('PASS',toy?'Toy':'Full','legend click/drag/keyboard, 0/1 snapping/ticks, signed filtering, DPI/resize/fullscreen, no edits, three-unit region automation and manual overrides');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
