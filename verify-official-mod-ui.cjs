/* Official map bytes and directory analysis rules are independent choices. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const catalog=require('./official-maps/catalog.json'),toy=process.env.SIM_EDITION==='toy',base=process.env.TEST_URL||(toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 for(const language of ['zh-CN','en']){
  const p=await browser.newPage({viewport:{width:1500,height:1000}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(lang=>localStorage.setItem('crate-atlas.language.v1',lang),language);
  await p.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings='+JSON.stringify({saved:language})+';'} ));
  await p.route('**/api/resources',r=>r.fulfill({json:{ready:{ra2:true,yr:true},files:{},mod:{configured:true,ready:true,root:'selected-game'}}}));
  const sent=[];await p.route('**/api/maps/official?*',r=>{sent.push(new URL(r.request().url()));return r.fulfill({status:400,json:{error:'MOD route verified'}});});
  await p.goto(base+'maps.html');if(toy)await p.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy,null,{timeout:180000});
  await p.locator('#loadHeck').click();await p.waitForSelector('.official-map-row');
  const rules=p.locator('#officialMapAnalysisVersion'),entry=catalog.maps.find(e=>e.shared);
  await p.locator('#officialMapSearch').fill(entry.variants.ra2.file);await p.locator('.official-map-row').first().click();
  assert.equal(await rules.locator('option[value=directory]').count(),toy?0:1);
  if(!toy){
   for(const source of ['ra2','yr']){
    await rules.selectOption(source);await rules.selectOption('directory');assert.equal(await p.locator('#officialMapAnalyze').isEnabled(),true);
    await p.locator('#officialMapAnalyze').click();await p.waitForFunction(()=>document.getElementById('error').textContent.includes('MOD route verified'));
    assert.equal(sent.at(-1).searchParams.get('version'),'directory');assert.equal(sent.at(-1).searchParams.get('sourceVersion'),source);
    await p.locator('#loadHeck').click();
   }
   await p.locator('#officialMapVersion').selectOption('yr');await rules.selectOption('directory');await p.locator('.official-map-row').first().dblclick();await p.waitForFunction(()=>document.getElementById('error').textContent.includes('MOD route verified'));assert.equal(sent.length,3);assert.equal(sent.at(-1).searchParams.get('version'),'directory','Double-click keeps MOD even with a version filter');
   await p.locator('#loadHeck').click();await p.locator('#officialMapVersion').selectOption('all');await p.locator('#officialMapSearch').fill('不列兹然湖');const row=p.locator('.official-map-row').last();await row.click();await rules.selectOption('directory');await row.dblclick();
   await p.waitForFunction(()=>document.getElementById('error').textContent.includes('MOD route verified'));assert.equal(sent.length,4);assert.equal(sent.at(-1).searchParams.get('sourceVersion'),'ra2','Double-click retains an explicit MOD choice on a RA2-only menu entry');
   await p.locator('#loadHeck').click();await p.locator('#officialMapVersion').selectOption('ra2');assert.equal(await rules.inputValue(),'ra2','RA2 filtering still selects stock rules');
  }
  assert.deepEqual(errors,[]);await p.close();
 }
 console.log('PASS',toy?'Toy':'Full','official MOD availability, both source files, double-click, RA2 filter and both languages');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
