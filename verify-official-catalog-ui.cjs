/* Exercise the shared picker, compatibility worker and advisory notices. */
'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const catalog=require('./official-maps/catalog.json'),out='output/official-catalog-v2-qa';
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true}),results=[],signatures=new Map();
 try{for(const toy of (process.env.SIM_EDITION==='toy'?[true]:[false,true])){
  const page=await browser.newPage({viewport:{width:1850,height:1250}}),errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.stack));page.on('request',r=>{if(new URL(r.url()).pathname.includes('/api/'))requests.push(r.url());});
  await page.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','zh-CN'));
  await page.goto(toy?'http://127.0.0.1:8789/toy/crate-atlas/index.html':'http://127.0.0.1:8792/maps.html');
  if(toy)await page.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy,null,{timeout:120000});
  await page.locator('#loadHeck').click();await page.waitForSelector('.official-map-row');
  assert(!(await page.locator('#officialMapMode option[value=meatgrind]').count()));
  assert.equal(await page.locator('#officialMapVersion option[value=shared]').innerText(),'原版+尤复');
  assert.equal(await page.locator('#officialMapSort option').count(),6);
  for(const order of ['pinyin','english','players','area','theater','default']){
   await page.locator('#officialMapSort').selectOption(order);
   const actual=await page.locator('.official-map-row strong').allTextContents();
   const expected=await page.evaluate(async order=>{const d=window.CrateMapPlatform?await CrateMapPlatform.catalog():await(await fetch('/api/maps/catalog')).json();return CrateOfficialMaps.sortMaps(d.maps,order).map(e=>CrateI18n.officialLabel(e));},order);
   assert.deepEqual(actual,expected);
  }
  await page.locator('#officialMapSearch').fill('不列兹然湖');
  const lakeRows=page.locator('.official-map-row');
  assert.equal(await lakeRows.count(),2);
  assert.deepEqual(await lakeRows.locator('.official-map-badge').allTextContents(),['尤复','原版']);
  assert.match(await lakeRows.nth(0).innerText(),/xmp12s4\.map/);
  assert.match(await lakeRows.nth(1).locator('strong').innerText(),/\[原版\]/);
  await lakeRows.nth(1).click();assert.equal(await page.locator('#officialMapAnalysisVersion option').count(),toy?3:4,'RA2-menu-only maps retain both analysis engines, with directory rules in Full');
  await page.locator('#officialMapsDialog').screenshot({path:out+'/'+(toy?'toy':'full')+'-menu-labels.png'});
  for(const [version,count]of [['yr',1],['ra2',1],['shared',0],['all',2]]){await page.locator('#officialMapVersion').selectOption(version);assert.equal(await lakeRows.count(),count);}
  await page.locator('#officialMapSearch').fill('');
  await page.locator('#officialMapClose').click();
  for(const[name,version,compat]of [['白令海峡','ra2',false],['冰天雪地','yr',false],['黄金国','yr',true],['紧要关头','yr',false],['峡谷战争','yr',false]]){
   const entry=catalog.maps.find(e=>e.name===name&&e.mode==='standard'&&(!compat||e.variants.ra2));
   await page.locator('#loadHeck').click();await page.locator('#officialMapSearch').fill(name==='峡谷战争'?'岛屿战争':name);await page.locator('#officialMapMode').selectOption('standard');
   const row=page.locator('.official-map-row').filter({has:page.getByText(entry.label,{exact:true})});
   await row.click();await page.locator('#officialMapAnalysisVersion').selectOption(version);
   if(name==='峡谷战争')await row.dblclick();else if(name==='紧要关头'){await page.locator('#officialMapSearch').focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');}else await page.locator('#officialMapAnalyze').click();
   try{await page.waitForFunction(({id,version})=>{const s=window.CrateMapViewer?.state;return s?.data.metadata.officialMap?.id===id&&s.data.metadata.version===version&&!s.busy;},{id:entry.id,version},{timeout:180000});}
   catch(error){console.log('Failed map state',await page.evaluate(()=>({metadata:CrateMapViewer?.state.data?.metadata,error:document.getElementById('error').innerText})));throw error;}
   const value=await page.evaluate(async()=>{
    const d=CrateMapViewer.state.data,e=d.probability.exact,bytes=new TextEncoder().encode(JSON.stringify([d.cells.map(c=>[c.x,c.y,c.terms]),e.denominator,e.failureNumerator,e.ghostNumerator,e.exhaustedNumerator,e.coefficients.map(c=>[c.n,c.r,c.numerator])]));
    return {signature:[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join(''),filename:d.metadata.filename,version:d.metadata.version,menuVersions:d.metadata.officialMap.menuVersions,live:d.metadata.liveComputed||false,source:d.metadata.calculationSource?.kind};
   });
   const key=entry.id+version;if(toy)assert.equal(value.signature,signatures.get(key),'Toy engine compatibility must match Full exactly');else signatures.set(key,value.signature);
   assert.deepEqual(value.menuVersions,entry.menuVersions,'Map metadata retains menu membership independently from the selected analysis engine');
   if(toy&&compat)assert(value.live,'YR-only compatibility must use YR analysis, not relabel an RA2 report');
   assert(await page.locator('#crateGenerationNotice').isHidden());results.push({toy,name,...value});console.log('loaded',toy?'Toy':'Full',name,version,value.signature.slice(0,12));
  }
  // The map explicitly disables natural crates and contains action 108.
  const scenario=fs.readFileSync(out+'/disabled-trigger.map');
  const capped=Buffer.concat([scenario,Buffer.from('\n[CrateRules]\nCrateMaximum=0\n')]);
  await page.locator('#version').selectOption('yr');await page.locator('#mapFile').setInputFiles({name:'disabled-trigger.map',mimeType:'application/octet-stream',buffer:capped});
  await page.waitForFunction(()=>window.CrateMapViewer?.state.data.metadata.filename==='disabled-trigger.map'&&!CrateMapViewer.state.busy,null,{timeout:180000});
  assert.match(await page.locator('#crateGenerationNotice').innerText(),/禁用.*自然刷箱[\s\S]*检测到触发生成箱子/);
  assert(await page.evaluate(()=>CrateMapViewer.state.data.probability&&CrateMapViewer.state.data.cells.some(c=>c.multiplier>0)),'The advisory must not blank calculated probabilities');
  await page.locator('#canvasHost').screenshot({path:out+'/'+(toy?'toy':'full')+'-map.png'});
  assert.deepEqual(errors,[]);if(toy)assert.deepEqual(requests,[],'Toy must remain entirely local');
  await page.close();
  const english=await browser.newPage({viewport:{width:1700,height:1100}});
  await english.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','en'));
  await english.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"en"};'}));
  await english.goto(toy?'http://127.0.0.1:8789/toy/crate-atlas/index.html':'http://127.0.0.1:8792/maps.html');
  await english.locator('#loadHeck').click();await english.waitForSelector('.official-map-row');
  assert.deepEqual(await english.locator('#officialMapSort option').allTextContents(),['Default','Chinese pinyin','English name','Maximum players','Map area','Climate']);
  assert.equal(await english.locator('#officialMapVersion option[value=shared]').innerText(),'RA2 + YR');
  await english.locator('#officialMapSearch').fill('Bering');
  assert.match(await english.locator('.official-map-row strong').first().innerText(),/Battle.*Naval War/);
  await english.locator('#officialMapSearch').fill('不列兹然湖');
  assert.deepEqual(await english.locator('.official-map-row .official-map-badge').allTextContents(),['YR','RA2']);
  assert.match(await english.locator('.official-map-row strong').nth(1).innerText(),/\[RA2\]/);
  await english.locator('#officialMapsDialog').screenshot({path:out+'/'+(toy?'toy':'full')+'-picker-en.png'});await english.close();
  if(toy){
   const route=await (await fetch('http://127.0.0.1:8789/toy/crate-atlas/catalog.json')).json().then(d=>d.legacyReports[0]);
   if(route){const legacy=await browser.newPage();await legacy.goto('http://127.0.0.1:8789/toy/crate-atlas/maps.html?result='+encodeURIComponent(route.path));await legacy.waitForFunction(({id,version})=>{const m=window.CrateMapViewer?.state.data.metadata;return m?.officialMap?.id===id&&m.version===version;},route,{timeout:120000});await legacy.close();console.log('PASS old Toy result URL maps to current entry');}
  }
 }
 fs.writeFileSync(out+'/ui-results.json',JSON.stringify(results,null,2));console.log('PASS Full/Toy sorting, dedup labels, both engine variants, exact probability equality and non-blocking crate notices');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
