/* Official map bytes and directory analysis rules are independent choices. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const catalog=require('./official-maps/catalog.json'),toy=process.env.SIM_EDITION==='toy',base=process.env.TEST_URL||process.env.SIM_BASE||(toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 for(const language of ['zh-CN','en']){
  const p=await browser.newPage({viewport:{width:1500,height:1000}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(lang=>localStorage.setItem('crate-atlas.language.v1',lang),language);
  await p.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings='+JSON.stringify({saved:language})+';'} ));
  await p.route('**/api/resources',r=>r.fulfill({json:{ready:{ra2:true,yr:true},files:{},mod:{configured:true,ready:true,root:'selected-game',engineVersion:'ra2'},theatersByVersion:{ra2:['TEMPERATE','SNOW','URBAN'],yr:['TEMPERATE','SNOW','URBAN','DESERT','NEWURBAN','LUNAR']}}}));
  let checks=0;
  await p.route('**/api/maps/compatibility?*',r=>{checks++;return r.fulfill({json:{theater:'TEMPERATE',missing:{directory:[],ra2:[],yr:[]}}});});
  const sent=[];await p.route('**/api/maps/official?*',r=>{sent.push(new URL(r.request().url()));return r.fulfill({status:400,json:{error:'MOD route verified '+sent.length}});});
  const waitForAnalysis=n=>p.waitForFunction(n=>document.getElementById('error').textContent.includes('MOD route verified '+n),n);
  async function openPicker(){
   if(await p.locator('#officialMapsDialog').isVisible())await p.locator('#officialMapClose').click();
   await p.locator('#loadHeck').click();
  }
  await p.goto(base+'maps.html');
  await openPicker();await p.waitForSelector('.official-map-row');
  const rules=p.locator('#officialMapAnalysisVersion'),entry=catalog.maps.find(e=>e.shared);
  const search=p.locator('#officialMapSearch'),first=p.locator('#officialMapList .official-map-row').first();
  await search.fill(entry.variants.ra2.file);await search.press('Enter');
  assert.ok(await first.evaluate(row=>row===document.activeElement&&row.getAttribute('aria-selected')==='true'));
  await p.keyboard.press('ArrowUp');assert.ok(await search.evaluate(input=>input===document.activeElement));
  await p.keyboard.press('ArrowDown');assert.ok(await first.evaluate(row=>row===document.activeElement));
  assert.equal(await rules.locator('option[value=directory]').count(),toy?0:1);
  assert.equal(await rules.inputValue(),'auto');
  if(!toy)assert.match(await rules.locator('option:checked').textContent(),/MOD/);
  if(!toy){
   for(const source of ['ra2','yr']){
    await rules.selectOption(source);await rules.selectOption('directory');assert.equal(await p.locator('#officialMapAnalyze').isEnabled(),true);
    await p.locator('#officialMapAnalyze').click();await waitForAnalysis(source==='ra2'?1:2);
    assert.equal(sent.at(-1).searchParams.get('version'),'directory');assert.equal(sent.at(-1).searchParams.get('sourceVersion'),source);
    await openPicker();
   }
   await p.locator('#officialMapVersion').selectOption('yr');await rules.selectOption('directory');await p.locator('.official-map-row').first().dblclick();await waitForAnalysis(3);assert.equal(sent.length,3);assert.equal(sent.at(-1).searchParams.get('version'),'directory','Double-click keeps MOD even with a version filter');
   await openPicker();await p.locator('#officialMapVersion').selectOption('all');await p.locator('#officialMapSearch').fill('不列兹然湖');const row=p.locator('.official-map-row').last();await row.click();await rules.selectOption('directory');await row.dblclick();
   await waitForAnalysis(4);assert.equal(sent.length,4);assert.equal(sent.at(-1).searchParams.get('sourceVersion'),'ra2','Double-click retains an explicit MOD choice on a RA2-only menu entry');
   await openPicker();await p.locator('#officialMapVersion').selectOption('ra2');assert.equal(await rules.inputValue(),'auto');assert.match(await rules.locator('option:checked').textContent(),/MOD/,'Filtering maps keeps the configured MOD in automatic mode');
  }
  await p.locator('#officialMapVersion').selectOption('all');
  await p.locator('#officialMapSearch').fill('');
  await p.locator('#officialMapTheater').selectOption('DESERT');
  await p.locator('.official-map-row').first().click();
  if(toy)await rules.selectOption('ra2');
  assert.ok(await p.locator('#officialMapSelected .map-compatibility').isVisible());
  const checkedBefore=checks;
  const nextFrame=await p.locator('#officialMapAnalyze').evaluate(button=>{
   const start=performance.now();button.click();
   return new Promise(resolve=>requestAnimationFrame(()=>resolve({open:!!document.querySelector('.map-version-prompt[open]'),ms:performance.now()-start})));
  });
  assert.ok(nextFrame.open,'Known version conflicts show the prompt by the next animation frame');
  assert.equal(checks,checkedBefore,'Known version conflicts never send another MOD check');
  const prompt=p.locator('.map-version-prompt'),hint=prompt.locator('.disabled-action-hint'),keep=hint.getByRole('button');
  const switchButton=prompt.locator('.prompt-accept'),cancelButton=prompt.getByRole('button').first();
  const focused=button=>button.evaluate(el=>el===document.activeElement);
  assert.ok(await focused(switchButton),'Switch receives initial keyboard focus');
  await p.keyboard.press('ArrowRight');assert.ok(await focused(cancelButton),'Right skips the disabled action and wraps');
  await p.keyboard.press('ArrowLeft');assert.ok(await focused(switchButton));
  assert.ok(await keep.isDisabled());assert.match(await hint.getAttribute('title'),/DESERT/);
  await hint.hover();assert.ok(await hint.evaluate(e=>e.matches(':hover')&&getComputedStyle(e).cursor==='not-allowed'));
  await hint.click();assert.ok(await prompt.isVisible());await prompt.getByRole('button').first().click();
  await p.locator('#officialMapAnalyze').click();assert.ok(await focused(switchButton));
  await p.keyboard.press('Enter');await prompt.waitFor({state:'detached'});
  if(toy)await p.waitForFunction(()=>window.CrateMapViewer?.state.data?.metadata.version==='yr');
  else{await waitForAnalysis(5);assert.equal(sent.at(-1).searchParams.get('version'),'yr');}
  console.log((toy?'Toy':'Full')+' '+language,Math.round(nextFrame.ms)+' ms to first frame with prompt');
  assert.deepEqual(errors,[]);await p.close();
 }
 console.log('PASS',toy?'Toy':'Full','official MOD availability, both source files, double-click, RA2 filter and both languages');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
