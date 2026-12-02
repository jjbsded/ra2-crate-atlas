/* Cell ranks share paginated navigation without changing analysis or layers. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const toy=process.env.SIM_EDITION==='toy',english=process.env.SIM_LANGUAGE==='en',base=process.env.SIM_BASE||(toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/'),out=path.resolve('output/cell-lists-qa');
(async()=>{fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1900,height:1300}}),errors=[],requests=[];
 p.on('pageerror',e=>errors.push(e.stack));p.on('request',r=>{if(new URL(r.url()).pathname.includes('/api/'))requests.push(r.url());});
 await p.addInitScript(language=>localStorage.setItem('crate-atlas.language.v1',language),english?'en':'zh-CN');
 await p.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'globalThis.CrateLanguageSettings={saved:'+JSON.stringify(english?'en':'zh-CN')+'};'}));
 await p.addInitScript(lang=>localStorage.setItem('crate-atlas.language.v1',lang),english?'en':'zh-CN');
 await p.route('**/map-details.js*',async r=>{const response=await r.fetch();await r.fulfill({response,body:await response.text()+'\n{const create=CrateMapDetails.create;CrateMapDetails.create=(...args)=>window.listDetails=create(...args);}'});});
 const fixture=process.env.SIM_FIXTURE||(toy?path.resolve('output/selection-contacts-qa/source.yrm'):null);
 await p.goto(base+(fixture?'maps.html':'maps.html?result=/output/selection-contacts-map/result.json'));
 const ready=()=>p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});if(toy||!fixture)await ready();
 if(fixture){
  await p.waitForFunction(()=>!!document.querySelector('#mapFile')?.onchange);
  await p.locator('#version').selectOption('yr');await p.locator('#mapFile').setInputFiles(fixture);
  await p.waitForFunction(name=>window.CrateMapViewer?.state.data?.metadata.filename===name&&!CrateMapViewer.state.busy,path.basename(fixture),{timeout:120000});await ready();
 }
 await p.locator('#viewMode').click();await p.locator('#regionRankingTab').click();
 assert(await p.locator('#cellRanking').isVisible());assert(await p.locator('#regionRanking').isHidden());
 await p.waitForFunction(()=>document.querySelector('#crateRankList button'),null,{timeout:120000});
 const first=await p.locator('#crateRankList button').first().getAttribute('data-key');
 assert.equal(first,await p.evaluate(()=>{const v=CrateMapViewer,cells=v.state.data.cells.map(c=>({c,value:Number(v.display.get(c).multiplier.toFixed(v.display.get(c).multiplier>=10?1:2))})).filter(row=>row.c.probability*v.state.data.probability.sampleCount>=Number(document.querySelector("#crateRankMinimum").value)).sort((a,b)=>b.value-a.value||a.c.py-b.c.py||a.c.px-b.c.px);return cells[0].c.x+','+cells[0].c.y;}));
 assert.match(await p.locator('#crateRankList button').first().textContent(),/^[\d.]+× \(1\)$/);
 assert(await p.locator('#crateRankList button').evaluateAll(nodes=>nodes.every(n=>!n.textContent.includes('%'))));
 assert(await p.evaluate(()=>{const v=CrateMapViewer,keys=[...document.querySelectorAll('#crateRankList button')].map(n=>n.dataset.key),expected=v.state.data.cells.map(c=>({c,value:Number(v.display.get(c).multiplier.toFixed(v.display.get(c).multiplier>=10?1:2))})).filter(row=>row.c.probability*v.state.data.probability.sampleCount>=Number(document.querySelector("#crateRankMinimum").value)).sort((a,b)=>b.value-a.value||a.c.py-b.c.py||a.c.px-b.c.px).slice(0,keys.length).map(({c})=>c.x+','+c.y);return JSON.stringify(keys)===JSON.stringify(expected);}));
 await p.locator('#mapAside').screenshot({path:path.join(out,(toy?'toy':'full')+(english?'-en':'')+'-crate.png')});
 await p.evaluate(()=>{window.savedPagerButton=document.querySelector('#crateRankList + .risk-pager button');listDetails.setAside('ranking',true);});
 assert(await p.evaluate(()=>savedPagerButton===document.querySelector('#crateRankList + .risk-pager button')),'Unchanged sidebar refresh must retain page button targets');
 const overviewZoom=await p.evaluate(()=>{CrateMapViewer.frame();return CrateMapViewer.state.scale;});
 assert(overviewZoom<2.5);
 const markerLayer=await p.locator('#markers').isChecked();await p.locator('#crateRankList button').first().click();
 assert.equal(await p.evaluate(()=>CrateMapViewer.state.scale),overviewZoom,'Clicking a cell retains the overview zoom');
 assert.equal(await p.locator('#markers').isChecked(),markerLayer,'Ranking selection does not enable risk layers');
 const key=()=>p.evaluate(()=>{const c=CrateMapViewer.state.selected;return c&&c.x+','+c.y;});
 const press=async name=>{await p.keyboard.press(name);await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));};
 await press('n');assert.equal(await p.locator('#crateRankList button.selected').getAttribute('data-index'),'1');
 assert.equal(await p.evaluate(()=>CrateMapViewer.state.scale),overviewZoom,'Stepping to the next cell retains the same zoom');
 await press('Enter');assert.equal(await p.locator('#crateRankList button.selected').getAttribute('data-index'),'2');
 await press('Shift+Enter');assert.equal(await p.locator('#crateRankList button.selected').getAttribute('data-index'),'1');
 await p.locator('#map').focus();await press('m');assert.equal(await key(),first);
 await press('p');assert.equal(await p.locator('#crateRankList button.selected').getAttribute('data-index'),String(await p.evaluate(()=>listDetails.rankingPages[0].total-1)));
 assert(await p.locator('.cell-list-notice:not(.leaving)').count());await press('n');assert.equal(await key(),first);
 await press('n');assert.equal(await p.locator('.cell-list-notice:not(.leaving)').count(),0,'The next navigation starts fading the previous boundary notice');
 await p.locator('#buffRankingTab').click();await p.waitForFunction(()=>document.querySelector('#buffRankList button'),null,{timeout:180000});
 const buff=await p.locator('#buffRankList button').first().getAttribute('data-key'),value=await p.evaluate(key=>{const [x,y]=key.split(',').map(Number);return CrateCellListOrder.amount(CrateCellListOrder.rounded(CrateMapViewer.buffExpectation.get(x,y)));},buff);
 assert.equal(await p.locator('#buffRankList button').first().textContent(),value+' (1)');assert(await p.locator('#buffRankList button').evaluateAll(nodes=>nodes.every(n=>{const [x,y]=n.dataset.key.split(',').map(Number);return CrateMapViewer.buffExpectation.rankingSource().absoluteValues[y*512+x]>=Number(document.querySelector('#buffRankMinimum').value);})));await p.locator('#buffRankList button').first().click();assert.equal(await key(),buff);
 await p.locator('#mapAside').screenshot({path:path.join(out,(toy?'toy':'full')+(english?'-en':'')+'-buff.png')});
 // Small, deterministic category boundaries exercise both directions.
 await p.locator('#blockedCellsTab').click();await p.evaluate(()=>{const v=CrateMapViewer,s=v.state,data={...s.data,markers:s.cells.slice(0,3).map(c=>[c.x,c.y]),potentialMarkers:s.cells.slice(3,5).map(c=>[c.x,c.y])};listDetails.report({...s.prepared,data},v.display,{lookup:s.lookup,onFocus:v.focus});});
 await p.locator('#currentRiskTab').click();assert.equal(await p.locator('#potentialRiskPanel').isHidden(),true);
 await p.waitForFunction(()=>listDetails.riskPages[0].total===3&&listDetails.riskPages[1].total===2);
 assert.match(await p.locator('#markerList button').first().textContent(),/^1\. \(\d+, \d+\)$/);
 assert(await p.locator('#markerList button').last().evaluate(e=>{e.click();return CrateMapViewer.navigation.active;}),'Blocked cell clicks should glide');await press('n');assert.equal(await p.locator('#potentialRiskTab').getAttribute('aria-selected'),'true');assert.equal(await p.locator('#potentialList button.selected').getAttribute('data-index'),'0');
 assert.match(await p.locator('.cell-list-notice:not(.leaving)').textContent(),english?/No\. 1/:/第 1 号/);
 await p.locator('#map').focus();await press('m');assert.equal(await p.locator('#currentRiskTab').getAttribute('aria-selected'),'true');assert.equal(await p.locator('#markerList button.selected').getAttribute('data-index'),'2');
 assert(await p.locator('#markerList').locator('..').locator('.cell-list-travel [data-step="1"]').evaluate(e=>{CrateMapViewer.navigation.stop();e.click();return CrateMapViewer.navigation.active;}),'Next across lists should glide');assert.equal(await p.locator('#potentialRiskTab').getAttribute('aria-selected'),'true');
 await p.locator('#potentialList button').last().click();await press('Enter');assert.equal(await p.locator('#currentRiskTab').getAttribute('aria-selected'),'true');assert.equal(await p.locator('#markerList button.selected').getAttribute('data-index'),'0');
 await p.waitForTimeout(3250);assert.equal(await p.locator('.cell-list-notice').count(),0,'A boundary notice fades after three seconds');
 // Large lists render only a page and preserve both subtab page numbers.
 await p.evaluate(()=>{const v=CrateMapViewer,s=v.state,items=s.cells.map(c=>[c.x,c.y]),data={...s.data,markers:items,potentialMarkers:items.slice().reverse()};listDetails.report({...s.prepared,data},v.display,{lookup:s.lookup,onFocus:v.focus});});
 await p.waitForFunction(()=>listDetails.riskPages[0].total===CrateMapViewer.state.cells.length&&listDetails.riskPages[0].pages>2);assert(await p.locator('#markerList button').count()<100);
 assert(await p.evaluate(()=>{const actual=[...document.querySelectorAll('#markerList button')].map(n=>n.dataset.key),expected=CrateMapViewer.state.cells.slice().sort((a,b)=>a.py-b.py||a.px-b.px).slice(0,actual.length).map(c=>c.x+','+c.y);return JSON.stringify(actual)===JSON.stringify(expected);}),'Non-probability lists use projected vertical/horizontal order');
 await p.locator('#markerList + .risk-pager [data-direction="1"]').click();const currentPage=await p.evaluate(()=>listDetails.riskPages[0].page);
 await p.locator('#potentialRiskTab').click();await p.locator('#potentialList + .risk-pager [data-direction="1"]').click();const potentialPage=await p.evaluate(()=>listDetails.riskPages[1].page);
 await p.locator('#regionDetailsTab').click();await p.locator('#blockedCellsTab').click();await p.locator('#currentRiskTab').click();assert.equal(await p.evaluate(()=>listDetails.riskPages[0].page),currentPage);await p.locator('#potentialRiskTab').click();assert.equal(await p.evaluate(()=>listDetails.riskPages[1].page),potentialPage);
 await p.locator('#seaLandCellsTab').click();await p.waitForFunction(()=>CrateMapViewer.seaLand.result?.land.length&&!CrateMapViewer.seaLand.status.pending,null,{timeout:120000});await p.waitForFunction(()=>document.querySelector('#seaLandList button'));
 assert.match(await p.locator('#seaLandList button').first().textContent(),/^\d+\. \(\d+, \d+\)$/);
 assert(await p.locator('#seaLandList button').first().evaluate(e=>{e.click();return CrateMapViewer.navigation.active;}),'Connection cell clicks should glide');await press('m');assert.equal(await p.locator('#seaLandList button.selected').getAttribute('data-index'),String(await p.evaluate(()=>listDetails.connectionPages.total-1)));
 await press('n');assert.equal(await p.locator('#seaLandList button.selected').getAttribute('data-index'),'0');
 await p.locator('#ghostKindTab').click();
 assert(await p.locator('#ghostPanel').isVisible());assert(await p.locator('#connectionPanel').isHidden());
 const ghostCount=await p.evaluate(()=>CrateOpeningProbability.regularOrigins(CrateMapViewer.state.data).ghost);
 assert.equal(parseInt(await p.locator('#ghostCount').textContent()),ghostCount);
 if(ghostCount){
  const row=p.locator('#ghostList button').first();assert(await row.evaluate(e=>{e.click();return CrateMapViewer.navigation.active;}),'Failed-without-retry cell clicks should glide');assert(await row.getAttribute('title'));
  await p.waitForFunction(()=>CrateSelectionProbability.originNote(CrateMapViewer.state.outgoing)==='失败不重抽');assert(!(await p.locator('#ghostToggle').isChecked()));
  assert.equal(await row.getAttribute('data-key'),await p.evaluate(()=>[CrateMapViewer.state.selected.x,CrateMapViewer.state.selected.y].join(',')));
  if(ghostCount>1){await press('n');assert.equal(await p.locator('#ghostList button.selected').getAttribute('data-index'),'1');}
 }
 await p.locator('#connectionKindTab').click();assert(await p.locator('#seaLandList').isVisible());
 await p.locator('#mapAside').screenshot({path:path.join(out,(toy?'toy':'full')+(english?'-en':'')+'.png')});
 assert(await p.locator('#mapAside').evaluate(e=>e.scrollHeight<=e.clientHeight+2),'Paginated lists and controls do not add a vertical scrollbar');
 await p.setViewportSize({width:440,height:850});await p.locator('#mapAside').scrollIntoViewIfNeeded();await p.waitForTimeout(100);
 assert(await p.locator('#mapAside').evaluate(e=>e.scrollWidth<=e.clientWidth+1));assert.deepEqual(errors,[]);if(toy)assert.deepEqual(requests,[]);
 console.log('PASS',toy?'Toy':'Full',english?'English':'Chinese','crate/Buff rankings, numbered lists, both subtab boundaries, buttons/hotkeys, looping/fading notice, pagination and mobile');
 }finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
