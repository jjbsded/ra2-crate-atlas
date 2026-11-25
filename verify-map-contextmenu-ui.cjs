/* A map-origin right drag must not open an outside element's context menu. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const toy=process.env.SIM_EDITION==='toy',base=toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/';
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1900,height:1300}}),errors=[];p.on('pageerror',e=>errors.push(e.stack));
 await p.addInitScript(()=>{localStorage.setItem('crate-atlas.language.v1','zh-CN');window.menuEvents=[];document.addEventListener('contextmenu',e=>{setTimeout(()=>menuEvents.push({target:e.target.id,prevented:e.defaultPrevented,trusted:e.isTrusted}),0);},true);});
 await p.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"zh-CN"};'}));
 await p.goto(base+'maps.html');if(toy)await p.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy,null,{timeout:180000});await p.locator('#loadHeck').click();await p.locator('#officialMapSearch').fill('猪');await p.locator('.official-map-row').first().dblclick();await p.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy&&!CrateMapViewer.state.regionPending,null,{timeout:180000});
 await p.evaluate(()=>{const el=document.createElement('button');el.id='outsideContextTarget';el.textContent='Outside';el.style.cssText='position:fixed;left:1px;top:2px;width:90px;height:30px;z-index:9999';document.body.append(el);});
 const start=async()=>{await p.locator('#map').scrollIntoViewIfNeeded();const b=await p.locator('#map').boundingBox(),point={x:b.x+b.width*.45,y:b.y+b.height*.45};await p.mouse.move(point.x,point.y);await p.mouse.down({button:'right'});return point;};
 const context=id=>p.evaluate(id=>{const e=new MouseEvent('contextmenu',{button:2,bubbles:true,cancelable:true});document.getElementById(id).dispatchEvent(e);return e.defaultPrevented;},id);
 for(const mode of ['viewMode','simulationPlaceTab','regionToggle']){
  await p.locator('#'+mode).click();const scene=p.locator('#sceneToggle'),before=await scene.getAttribute('data-mode');await start();const box=await scene.boundingBox();await p.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:8});assert(await p.evaluate(()=>CrateMapViewer.state.drag?.moved),'The captured map drag continues outside');await p.mouse.up({button:'right'});await p.waitForTimeout(10);
  const seen=await p.evaluate(()=>menuEvents.filter(e=>e.target==='sceneToggle'));if(!seen.length)assert(await context('sceneToggle'),'A release-target contextmenu is canceled even after pointer capture ends');else assert(seen.every(e=>e.prevented));assert.equal(await scene.getAttribute('data-mode'),before,'Dropping a drag on a multi-state button must not cycle it');assert.equal(await p.evaluate(()=>CrateMapViewer.state.drag),null);
  // A fresh right click is a different gesture, even within the release guard.
  await p.mouse.move(25,15);await p.mouse.down({button:'right'});await p.mouse.up({button:'right'});await p.waitForTimeout(10);assert.equal(await context('outsideContextTarget'),false,'An ordinary outside right click remains available');
  await p.keyboard.press('Escape');await p.evaluate(()=>menuEvents=[]);
 }
 await p.locator('#viewMode').click();await start();await p.mouse.up({button:'right'});assert.equal(await context('outsideContextTarget'),false,'A stationary map right click does not suppress outside menus');
 // Deterministically cover platforms that dispatch contextmenu after pointerup.
 // The capture-only test listener avoids asking Chrome to capture a fake ID.
 await p.evaluate(()=>document.getElementById('map').addEventListener('pointerdown',e=>{if(!e.isTrusted)e.stopImmediatePropagation();},true));
 const arm=async()=>{await p.locator('#map').scrollIntoViewIfNeeded();await p.evaluate(()=>{const c=document.getElementById('map'),r=c.getBoundingClientRect(),event=(type,x,y,buttons)=>new PointerEvent(type,{pointerId:999,pointerType:'mouse',button:2,buttons,clientX:x,clientY:y,bubbles:true,cancelable:true});c.dispatchEvent(event('pointerdown',r.x+r.width*.45,r.y+r.height*.45,2));document.body.dispatchEvent(event('pointermove',25,15,2));document.body.dispatchEvent(event('pointerup',25,15,0));});};
 await arm();assert(await context('outsideContextTarget'));assert.equal(await context('outsideContextTarget'),false,'The pending release suppression is consumed once');
 await arm();await p.waitForTimeout(550);assert.equal(await context('outsideContextTarget'),false,'A delayed guard expires');
 await arm();await p.keyboard.press('Shift+F10');assert.equal(await context('outsideContextTarget'),false,'Keyboard context menus clear the release guard');
 for(const cancel of ['blur','pointercancel']){await arm();await p.evaluate(kind=>{if(kind==='blur')window.dispatchEvent(new Event('blur'));else document.body.dispatchEvent(new PointerEvent('pointercancel',{pointerId:999,bubbles:true}));},cancel);assert.equal(await context('outsideContextTarget'),false,'Canceled drags cannot leave a stale guard');}
 assert.deepEqual(errors,[]);console.log('PASS',toy?'Toy':'Full','outside right-drag release, reverse-cycle buttons, ordinary/keyboard menus, expiry and cancellation');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
