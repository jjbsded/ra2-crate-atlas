'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const toy=!!process.env.POLICY_TOY,base=process.env.POLICY_BASE||'http://127.0.0.1:8781',result=process.env.POLICY_RESULT||'/output/opening-policy-map/result.json';
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1900,height:1300},deviceScaleFactor:1.5}),errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await p.goto(base+(toy?'/index.html':'/maps.html')+'?result='+encodeURIComponent(result));await p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});await p.locator('#viewMode').click();
 const camera=()=>p.evaluate(()=>{const s=CrateMapViewer.state;return [s.x,s.y,s.selected&&[s.selected.x,s.selected.y]];}),focus=()=>p.waitForFunction(()=>document.activeElement===document.getElementById('map'));
 for(const id of ['opacityRange','regionTransparency','regionTitleTransparency','thresholdRange','mapLegendControl']){
  await p.evaluate(()=>{const v=CrateMapViewer;v.navigation.stop();v.state.selected=null;v.state.scale=2;const r=v.navigation.limits;v.state.x=(r.x[0]+r.x[1])/2;v.state.y=(r.y[0]+r.y[1])/2;v.draw();});
  const slider=p.locator('#'+id);await slider.scrollIntoViewIfNeeded();const r=await slider.boundingBox();await p.mouse.move(r.x+r.width*.65,r.y+r.height*.35);await p.mouse.down();await p.mouse.move(r.x+r.width*.8,r.y+r.height*.35,{steps:4});await p.mouse.up();await focus();
  const value=await slider.evaluate(e=>e.value??e.getAttribute('aria-valuenow')),before=await camera();await p.keyboard.press('ArrowRight');await p.waitForFunction(before=>{const s=CrateMapViewer.state;return s.x!==before[0]||s.y!==before[1]||JSON.stringify(s.selected&&[s.selected.x,s.selected.y])!==JSON.stringify(before[2]);},before);assert.equal(await slider.evaluate(e=>e.value??e.getAttribute('aria-valuenow')),value,id+' arrow keys must navigate rather than change the slider');
  const mode=await p.locator('#probabilityPolicy').getAttribute('data-mode');await p.keyboard.press('d');assert.notEqual(await p.locator('#probabilityPolicy').getAttribute('data-mode'),mode,id+' global shortcut after the slider');await p.waitForFunction(()=>!CrateMapViewer.state.probabilityPolicyPending);await p.keyboard.press('1');assert.equal(await p.evaluate(()=>CrateMapViewer.state.editMode),'place');await p.keyboard.press('2');
 }
 await p.locator('#opacityRange').click({position:{x:80,y:6}});await focus();
 for(const id of ['opacityRange','mapLegendControl']){const slider=p.locator('#'+id);await slider.scrollIntoViewIfNeeded();const r=await slider.boundingBox();await p.mouse.move(r.x+r.width*.7,r.y+r.height*.35);await p.mouse.down();await p.mouse.move(r.x+r.width*.8,r.y+90);await p.mouse.up();await focus();}
 // Numeric drafts remain regular editing fields; merely focusing a slider by
 // keyboard also retains its accessible keyboard-adjustment behavior.
 const number=p.locator('#opacity');await number.focus();const before=await camera(),mode=await p.locator('#probabilityPolicy').getAttribute('data-mode');await p.keyboard.press('ArrowLeft');await p.keyboard.press('d');assert.equal(await p.evaluate(()=>document.activeElement.id),'opacity');assert.deepEqual(await camera(),before);assert.equal(await p.locator('#probabilityPolicy').getAttribute('data-mode'),mode);
 await p.locator('#opacityRange').focus();const old=await p.locator('#opacityRange').inputValue();await p.keyboard.press('ArrowLeft');assert.equal(await p.evaluate(()=>document.activeElement.id),'opacityRange');assert.notEqual(await p.locator('#opacityRange').inputValue(),old);
 assert.deepEqual(errors,[]);console.log('PASS',toy?'Toy':'Full','range/legend pointer completion returns map focus, arrows and D/1/2 shortcuts, track clicks, preserved number fields and keyboard slider access');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
