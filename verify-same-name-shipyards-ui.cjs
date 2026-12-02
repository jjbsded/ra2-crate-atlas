'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const catalog=require('./official-maps/catalog.json'),english=process.env.SIM_LANGUAGE==='en';
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 for(const toy of [false,true]){
  const page=await browser.newPage({viewport:{width:1850,height:1250}}),errors=[],requests=[];
  await page.addInitScript(language=>localStorage.setItem('crate-atlas.language.v1',language),english?'en':'zh-CN');
  page.on('pageerror',e=>errors.push(e.stack));page.on('request',r=>{if(new URL(r.url()).pathname.includes('/api/'))requests.push(r.url());});
  await page.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'globalThis.CrateLanguageSettings={saved:'+JSON.stringify(english?'en':'zh-CN')+'};'}));
  await page.goto(toy?'http://127.0.0.1:8789/toy/crate-atlas/maps.html':'http://127.0.0.1:8792/maps.html?result=/output/selection-contacts-map/result.json');
  await page.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy,null,{timeout:120000});
  await page.locator('#loadHeck').click();await page.waitForSelector('.official-map-row');await page.locator('#officialMapSearch').fill('紧要关头');
  const entry=catalog.maps.find(e=>e.name==='紧要关头'&&e.mode==='standard');assert(entry.probabilityEquivalent);
  const row=page.locator('.official-map-row').filter({hasText:'xmp11t2.map'});await row.click();
  for(const filename of ['mp11t2.map','xmp11t2.map']){assert((await row.textContent()).includes(filename));assert((await page.locator('#officialMapDetails').textContent()).includes(filename));}
  assert(!(await row.locator('strong').textContent()).includes('.map'),'Original filenames must not become map-name suffixes');
  assert.equal(await page.locator('#officialMapAnalysisVersion option').count(),2);
  await page.locator('#officialMapAnalysisVersion').selectOption('yr');await page.locator('#officialMapAnalyze').click();
  await page.waitForFunction(()=>CrateMapViewer.state.data.metadata.filename==='xmp11t2.map'&&!CrateMapViewer.state.busy,null,{timeout:180000});
  await page.locator('#seaLandCellsTab').click();await page.waitForFunction(text=>document.getElementById('shipyardStatus').textContent.includes(text),english?'all disabled':'禁用全部',{timeout:120000});
  assert(await page.locator('#shipyardStatus').evaluate(e=>e.parentElement.firstElementChild===e),'Shipyard declaration is the first line of the coast tab');
  assert((await page.locator('#shipyardStatus').getAttribute('title')).includes('TechLevel'));
  let signature=null;
  for(const [file,match]of [['shipyard-none.yrm',null],['shipyard-partial.yrm',english?/disabled by map: Allied shipyard/:/地图已禁用 盟军船厂/],['shipyard-all.yrm',english?/all disabled/:/禁用全部船厂/]]){
   await page.locator('#version').selectOption('yr');await page.locator('#mapFile').setInputFiles(path.resolve('output/official-same-name-qa/'+file));
   await page.waitForFunction(file=>CrateMapViewer.state.data.metadata.filename===file&&!CrateMapViewer.state.busy,file,{timeout:180000});await page.locator('#seaLandCellsTab').click();
   await page.waitForFunction(()=>!!CrateMapViewer.state.data.metadata.shipyards,null,{timeout:120000});
   const notice=page.locator('#shipyardStatus');
   if(match){assert(await notice.isVisible());assert.match(await notice.textContent(),match);}
   else{assert(await notice.isHidden());assert.equal(await notice.textContent(),'');}
   const actual=await page.evaluate(async()=>{const d=CrateMapViewer.state.data,bytes=new TextEncoder().encode(JSON.stringify([d.cells.map(c=>[c.x,c.y,c.terms]),d.probability.exact]));return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].join(',');});
   if(signature)assert.equal(actual,signature,'Shipyard declaration is advisory and must not change crate calculation');else signature=actual;
  }
  // Older baked reports obtain the same declaration from their source recipe.
  await page.evaluate(()=>{delete CrateMapViewer.state.data.metadata.shipyards;document.getElementById('regionDetailsTab').click();document.getElementById('seaLandCellsTab').click();});
  await page.waitForFunction(text=>document.getElementById('shipyardStatus').textContent.includes(text),english?'all disabled':'禁用全部',{timeout:120000});
  assert((await page.locator('#shipyardStatus').getAttribute('title')).includes('TechLevel=12'));
  await page.locator('#mapAside').screenshot({path:'output/official-same-name-qa/'+(toy?'toy':'full')+(english?'-en':'')+'-shipyards.png'});
  assert.deepEqual(errors,[]);if(toy)assert.deepEqual(requests,[]);
  console.log('PASS',toy?'Toy':'Full',english?'English':'Chinese','same-name files listed separately, native-version selection, all/partial/no shipyard bans, first-row placement, old-report fallback and unchanged exact probabilities');await page.close();
 }
 }finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
