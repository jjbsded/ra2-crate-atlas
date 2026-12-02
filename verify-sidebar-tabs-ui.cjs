/* Coordinate tabs stay independent of map selection and overlay preferences. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const loadMapFixture=require('./verify-load-map-fixture.cjs');
const toy=process.env.SIM_EDITION==='toy',english=process.env.SIM_LANGUAGE==='en',base=process.env.SIM_BASE||(toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/'),out=path.resolve('output/sidebar-tabs-qa');
(async()=>{fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1900,height:1300}}),errors=[];p.on('pageerror',e=>errors.push(e.stack));
 await p.route('**/language-settings.js*',route=>route.fulfill({contentType:'application/javascript',body:'globalThis.CrateLanguageSettings={saved:'+JSON.stringify(english?'en':'zh-CN')+'};'}));
 await p.addInitScript(lang=>localStorage.setItem('crate-atlas.language.v1',lang),english?'en':'zh-CN');
 const fallback=process.env.TEAM_FALLBACK==='1';
 if(fallback)await p.addInitScript(()=>{
  const supports=CSS.supports.bind(CSS);
  CSS.supports=(...args)=>args[0]==='appearance'&&args[1]==='base-select'?false:supports(...args);
 });
 if(process.env.SIM_FIXTURE)await p.addInitScript(()=>{
  for(const key of ['empty-scale','neutral-scale','letter-scale'])localStorage.setItem('crate-atlas.team-font.'+key,'1.1');
 });
 await p.route('**/map-details.js*',async route=>{const response=await route.fetch();await route.fulfill({response,body:await response.text()+'\n{const create=CrateMapDetails.create;CrateMapDetails.create=(...args)=>window.sidebarDetails=create(...args);}'});});
 await p.goto(base+(toy||process.env.SIM_FIXTURE?'maps.html':'maps.html?result=/output/selection-contacts-map/result.json'));
 if(toy||process.env.SIM_FIXTURE)await loadMapFixture(p,process.env.SIM_FIXTURE||'output/selection-contacts-qa/source.yrm');
 else await p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
 assert.equal(await p.locator('#seaLandToggle').getAttribute('type'),'checkbox');
 assert.equal(await p.locator('.display-options-group #markers,.display-options-group #seaLandToggle').count(),0);
 assert.equal(await p.locator('.map-header #seaLandToggle').count(),0);
 const tabGrid=await p.locator('#regionAsideTabs').evaluate(t=>[...t.children].map(e=>{const b=e.getBoundingClientRect();return [b.x,b.y,b.width,b.height];}));
 assert.equal(tabGrid.length,7);for(let i=0;i<3;i++){const [x,y,w,h]=tabGrid[i],b=tabGrid[i+4];assert(b[1]>y&&Math.abs(b[0]-x)<1&&Math.abs(b[2]-w)<1&&Math.abs(b[3]-h)<1,'Both rows share column widths and button heights');}
 assert(tabGrid[6][0]+tabGrid[6][2]<=tabGrid[3][0],'Leave the space below the lock empty');
 for(const [source,tab]of [['markers','blockedCellsTab'],['seaLandToggle','seaLandCellsTab']]){
  assert(await p.locator('#'+source).evaluate((input,id)=>{const frame=input.closest('.region-aside-layer-tab'),button=document.getElementById(id),a=input.getBoundingClientRect(),b=frame.getBoundingClientRect(),title=button.getBoundingClientRect();return frame.contains(button)&&!button.contains(input)&&a.left>=b.left&&a.right<=b.right&&a.top>=b.top&&a.bottom<=b.bottom&&a.top>=title.bottom-.5&&Math.abs(a.left+a.width/2-(b.left+b.width/2))<1;},tab),'The only checkbox is visually centered below the tab title');
  const before=await p.locator('#'+source).isChecked(),selected=await p.locator('#regionAsideTabs [role=tab][aria-selected=true]').getAttribute('id');await p.locator('#'+source).setChecked(!before);assert.equal(await p.locator('#regionAsideTabs [role=tab][aria-selected=true]').getAttribute('id'),selected,'A checkbox click does not select its tab');await p.locator('#'+source).setChecked(before);
 }
 for(const mode of ['viewMode','simulationPlaceTab','regionToggle']){
  await p.locator('#'+mode).click();await p.locator('#blockedCellsTab').click();assert(await p.locator('#riskLists').isVisible());assert(await p.locator('#cellAside').isHidden());assert(await p.locator('#seaLandLists').isHidden());
  await p.locator(mode==='viewMode'?'#regionDetailsTab':mode==='simulationPlaceTab'?'#placementStatsTab':'#regionEditorTab').click();assert(await p.locator(mode==='viewMode'?'#cellAside':mode==='simulationPlaceTab'?'#placementRegionDetails':'#regionEditor').isVisible());
 }
 const choose=async id=>p.locator('#'+id).click(),assertSelected=async id=>assert.equal(await p.locator('#'+id).getAttribute('aria-selected'),'true',id);
 const pickCell=()=>p.evaluate(()=>{const v=CrateMapViewer;v.focus(v.state.cells[Math.floor(v.state.cells.length/2)]);});
 await choose('viewMode');await assertSelected('regionEditorTab');
 assert.equal(await p.evaluate(()=>CrateMapViewer.state.selected),null);
 await p.locator('#map').focus();await p.keyboard.down('Shift');await p.keyboard.up('Shift');
 await assertSelected('regionEditorTab');await pickCell();await assertSelected('regionDetailsTab');
 await choose('simulationPlaceTab');await assertSelected('regionDetailsTab');await choose('viewMode');await assertSelected('regionDetailsTab');
 await choose('placementStatsTab');await pickCell();await assertSelected('placementStatsTab');
 await choose('regionToggle');await choose('viewMode');await choose('placementStatsTab');await pickCell();await assertSelected('placementStatsTab');
 await choose('regionToggle');await choose('viewMode');await pickCell();await assertSelected('regionDetailsTab');
 for(const [tool,tab] of [['viewMode','regionDetailsTab'],['simulationPlaceTab','regionDetailsTab'],['regionToggle','regionEditorTab']]){
  await choose(tool);await assertSelected(tab);
  for(const id of ['regionDetailsTab','placementStatsTab','regionEditorTab'])assert(await p.locator('#'+id).isVisible());
 }
 await choose('placementStatsTab');await p.locator('#map').focus();await p.keyboard.press('z');
 await p.waitForFunction(()=>document.querySelector('#map').dataset.measuring==='true');
 await p.keyboard.press('Escape');await assertSelected('placementStatsTab');
 await p.keyboard.press('z');await choose('regionDetailsTab');await p.locator('#map').focus();await p.keyboard.press('Escape');
 await assertSelected('regionDetailsTab');await choose('regionEditorTab');
 const hasPlayers=await p.evaluate(()=>CratePlayerStarts.positions(CrateMapViewer.state).length>0);
 if(fallback)assert(hasPlayers,'The team-picker fixture needs player starts');
 if(process.env.SIM_FIXTURE&&hasPlayers){
  if(!await p.locator('#regionAutoSettings').evaluate(e=>e.open))await p.locator('#regionAutoSettings summary').click();
  const team=p.locator('#regionAutoTeams select').first();await team.waitFor({state:'visible'});
  if(fallback){
   await p.addStyleTag({content:'#regionEditor #regionAutoTeams select{appearance:auto!important}'});
   await team.click();const list=p.locator('#teamMenuDialog select');await list.waitFor({state:'visible'});
   await p.keyboard.press('End');await p.keyboard.press('Enter');assert.equal(await team.inputValue(),'D');
   await team.focus();await p.keyboard.press('Space');await list.waitFor({state:'visible'});
   await p.keyboard.press('Home');await p.keyboard.press('Escape');assert.equal(await team.inputValue(),'D');
   for(const side of ['down','up']){
    await team.evaluate((e,side)=>{Object.assign(e.style,{position:'fixed',right:'40px',top:side==='down'?'55vh':'calc(100vh - 65px)',zIndex:'1000'});},side);
    await team.focus();await p.keyboard.press('Enter');await list.waitFor({state:'visible'});
    const anchor=await team.boundingBox(),menu=await list.boundingBox();
    assert(side==='down'?menu.y>=anchor.y+anchor.height-1:menu.y+menu.height<=anchor.y+1,JSON.stringify({side,anchor,menu}));
    await list.locator('option[value=A]').click();assert.equal(await team.inputValue(),'A');
   }
   await team.click({button:'right'});assert.equal(await team.inputValue(),'neutral');
   assert.deepEqual(errors,[]);console.log('PASS '+(toy?'Toy':'Full')+' legacy team picker, viewport bounds, keyboard, mouse and right-click');return;
  }
  assert.equal(await p.locator('#navigationTuning').count(),0);
  for(const [value,scale] of [['empty',1.7],['neutral',2.3],...['A','B','C','D'].map(letter=>[letter,1.3])]){
   await team.selectOption(value);
   const metrics=await team.evaluate(e=>{
    const box=e.getBoundingClientRect(),style=getComputedStyle(e),icon=getComputedStyle(e,'::picker-icon');
    const start=box.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft);
    const iconWidth=parseFloat(icon.width),end=box.right-parseFloat(style.borderRightWidth)-parseFloat(style.paddingRight)-iconWidth;
    const range=document.createRange();range.selectNodeContents(e.querySelector('selectedcontent'));
    const glyph=range.getBoundingClientRect();
    return {iconWidth,offset:Math.abs((start+end-glyph.left-glyph.right)/2),font:parseFloat(style.fontSize),base:parseFloat(style.getPropertyValue('--team-text-size'))};
   });
   assert(metrics.iconWidth>0&&metrics.offset<1,'Closed value centers before arrow: '+value+' '+JSON.stringify(metrics));
   assert(Math.abs(metrics.font-metrics.base*scale)<.01,'Fixed font size: '+value);
  }
  await team.click();assert(await team.evaluate(e=>e.matches(':open')&&e.options[0].getBoundingClientRect().width>0));const offsets=await team.locator('option').evaluateAll(opts=>opts.map(o=>{const a=o.getBoundingClientRect(),r=document.createRange();r.selectNodeContents(o);const b=r.getBoundingClientRect();return Math.abs(a.x+a.width/2-b.x-b.width/2);}));
  assert(offsets.every(n=>n<1),'Open team values remain centered with a checkmark: '+offsets.join(','));
  await p.keyboard.press('Escape');
  for(const expected of ['neutral','empty','neutral']){
   await team.click({button:'right'});assert.equal(await team.inputValue(),expected);
   assert(await team.evaluate(e=>e.title===(e.selectedOptions[0].title||e.value)));
   assert(!await team.evaluate(e=>e.matches(':open')));
  }
  await p.locator('#editUndo').click();await p.waitForFunction(()=>document.querySelector('#regionTeam1').value==='empty');
  await p.locator('#editRedo').click();await p.waitForFunction(()=>document.querySelector('#regionTeam1').value==='neutral');
  // Place the real scrolled sidebar near either viewport edge. The bottom
  // of its clipping area can be directly below a fully visible team control.
  const aside=p.locator('#mapAside'),styleBefore=await aside.getAttribute('style');
  await aside.evaluate(e=>Object.assign(e.style,{position:'fixed',top:'120px',right:'16px',width:'320px',height:'330px',zIndex:'50'}));
  await team.evaluate(e=>{const scroller=e.closest('#regionEditor');scroller.scrollTop+=e.getBoundingClientRect().bottom-scroller.getBoundingClientRect().bottom+8;});
  for(const below of [true,false]){
   await team.evaluate((e,below)=>{const a=e.closest('#mapAside');a.style.top=(parseFloat(a.style.top)+(below?innerHeight*.58:innerHeight-70)-e.getBoundingClientRect().top)+'px';},below);
   const box=await team.boundingBox();await p.mouse.click(box.x+box.width/2,box.y+box.height/2);
   const menu=await team.evaluate(e=>({open:e.matches(':open'),top:e.options[0].getBoundingClientRect().top,bottom:e.options[e.length-1].getBoundingClientRect().bottom,
    sidebar:e.closest('#mapAside').getBoundingClientRect().bottom,viewport:innerHeight}));
   assert(menu.open&&menu.top>=0&&menu.bottom<=menu.viewport,JSON.stringify({box,menu}));
   if(below){assert(menu.top>=box.y+box.height-1&&menu.bottom>menu.sidebar,JSON.stringify({box,menu}));}
   else assert(menu.bottom<=box.y+1,JSON.stringify({box,menu}));
   await p.keyboard.press('Escape');
  }
  await aside.evaluate((e,s)=>s===null?e.removeAttribute('style'):e.setAttribute('style',s),styleBefore);
 }
 await choose('placementStatsTab');await choose('lockAsideTab');await choose('viewMode');await assertSelected('placementStatsTab');
 await choose('regionEditorTab');await choose('simulationPlaceTab');await assertSelected('regionEditorTab');
 await choose('lockAsideTab');await assertSelected('regionEditorTab');
 for(const id of ['regionRankingTab','blockedCellsTab','seaLandCellsTab']){await choose(id);await choose('regionToggle');await assertSelected(id);await choose('viewMode');await assertSelected(id);}
 await choose('regionDetailsTab');
 await p.locator('#viewMode').click();await p.locator('#minimapToggle').evaluate(e=>{if(e.getAttribute('aria-pressed')==='true')e.click();});await p.locator('#seaLandToggle').uncheck();await p.locator('#seaLandCellsTab').click();
 await p.waitForFunction(()=>CrateMapViewer.seaLand.result&&!CrateMapViewer.seaLand.status.pending);assert(!(await p.locator('#seaLandToggle').isChecked()),'Inspecting coordinates does not enable their overlay');assert.equal(await p.evaluate(()=>CrateMapViewer.seaLand.enabled),false);
 const contact=await p.evaluate(()=>CrateMapViewer.seaLand.result.land[0]);assert(contact,'Fixture has land–water contacts');assert(await p.locator('#seaLandList button').count());
 await p.locator('#blockedCellsTab').click();await p.locator('#markers').uncheck();
 await p.locator('#map').scrollIntoViewIfNeeded();const point=await p.evaluate(([x,y])=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get(x+','+y),a=v.area;s.scale=1.4;s.x=a.x+a.w/2-c.px*s.scale;s.y=a.y+a.h/2-c.py*s.scale;v.draw();const b=document.getElementById('map').getBoundingClientRect(),k=b.width/v.viewport.width;return[b.x+(a.x+a.w/2)*k,b.y+(a.y+a.h/2)*k];},contact);await p.mouse.click(...point);
 assert.equal(await p.locator('#blockedCellsTab').getAttribute('aria-selected'),'true');assert(!(await p.locator('#seaLandToggle').isChecked()));assert(!(await p.locator('#markers').isChecked()),'Selecting on the map leaves tabs and layers alone');
 await p.locator('#seaLandCellsTab').click();await p.waitForFunction(()=>CrateMapViewer.seaLand.result&&!CrateMapViewer.seaLand.status.pending);await p.locator('#seaLandList button').first().click();assert(await p.locator('#seaLandToggle').isChecked());assert.equal(await p.locator('#seaLandCellsTab').getAttribute('aria-selected'),'true');
 const selected=await p.locator('#seaLandList button.selected').getAttribute('data-key');assert.equal(await p.evaluate(()=>CrateMapViewer.state.selected.x+','+CrateMapViewer.state.selected.y),selected);
 await p.locator('#seaLandToggle').uncheck();assert(await p.locator('#seaLandList button').count(),'Turning the layer off retains the visible list');
 await p.locator('#blockedCellsTab').click();await p.evaluate(()=>{const v=CrateMapViewer,s=v.state,data={...s.data,markers:s.cells.slice(0,500).map(c=>[c.x,c.y]),potentialMarkers:s.cells.slice(500,1000).map(c=>[c.x,c.y])};sidebarDetails.report({...s.prepared,data},v.display,{lookup:s.lookup,onFocus:v.focus});});
 for(const list of ['markerList','potentialList']){await p.locator(list==='markerList'?'#currentRiskTab':'#potentialRiskTab').click();await p.locator('#markers').uncheck();await p.locator('#'+list+' button').first().click();assert(await p.locator('#markers').isChecked(),list+' enables the shared blocked-cell overlay');assert.equal(await p.locator('#blockedCellsTab').getAttribute('aria-selected'),'true');}
 await p.locator('#regionDetailsTab').click();assert(await p.locator('#cellAside').isVisible());assert(await p.locator('#riskLists').isHidden());assert(await p.locator('#seaLandLists').isHidden());
 // Roving tab keys stay within the sidebar and do not move the selected cell.
 const key=await p.evaluate(()=>CrateMapViewer.state.selected.x+','+CrateMapViewer.state.selected.y);await p.locator('#regionDetailsTab').focus();await p.keyboard.press('ArrowRight');assert.equal(await p.locator('#placementStatsTab').getAttribute('aria-selected'),'true');assert.equal(await p.evaluate(()=>CrateMapViewer.state.selected.x+','+CrateMapViewer.state.selected.y),key);
 // Create a region at a legal tank site, then place a real simulated unit.
 await choose('regionToggle');await choose('regionEditorTab');await choose('regionAdd');
 await p.locator('#regionTool').selectOption('brush-game');await p.locator('#regionOperation').selectOption('add');
 await p.locator('#regionWidth').fill('5');await p.locator('#regionHeight').fill('5');
 const xy=await p.evaluate(()=>{
  const v=CrateMapViewer,s=v.state,c=s.cells.find(c=>c.usable&&CrateRegionStatistics.canSelect(c,s.data.rendering)&&v.simulation.model.placement('MTNK',c.x,c.y).allowed);
  if(!c)throw Error('Fixture needs a tank site');return [c.x,c.y];
 });
 async function pointAtSite(){
  await p.locator('#map').scrollIntoViewIfNeeded();
  return p.evaluate(xy=>{const v=CrateMapViewer,s=v.state,c=s.lookup.get(xy.join(',')),a=v.area;
   s.scale=1.25;s.x=a.x+a.w/2-c.px*s.scale;s.y=a.y+a.h/2-c.py*s.scale;v.draw();
   const box=document.getElementById('map').getBoundingClientRect(),k=Math.min(box.width/v.viewport.width,box.height/v.viewport.height);
   return [box.x+(box.width-v.viewport.width*k)/2+(a.x+a.w/2)*k,box.y+(box.height-v.viewport.height*k)/2+(a.y+a.h/2)*k];},xy);
 }
 await p.mouse.click(...await pointAtSite());await choose('simulationPlaceTab');await assertSelected('regionEditorTab');await choose('placementStatsTab');
 await p.locator('#simulationTool').selectOption('place',{force:true});await p.locator('#simulationObject').selectOption('MTNK',{force:true});
 await p.mouse.click(...await pointAtSite());
 await p.waitForFunction(()=>[...document.querySelectorAll('#regionLastDetails tbody tr')].some(r=>r.cells[1].textContent==='1'),null,{timeout:60000});
 const card=p.locator('#regionLastDetails table').last();
 assert.deepEqual(await card.locator('thead th').allTextContents(),english?['Unit buff','Count','Total EV','Best ever']:['单位buff','数量','总期望','历史最佳']);
 assert.deepEqual(await card.locator('tbody th').allTextContents(),english?['Water','Land','Amphibious']:['水面','陆地','两栖']);
 const land=await card.locator('tbody tr').nth(1).locator('td').allTextContents();assert.equal(land[0],'1');assert.equal(land[1],land[2]);assert(land[1].endsWith('×'));
 await choose('lockAsideTab');await choose('viewMode');await assertSelected('placementStatsTab');await p.mouse.move(...await pointAtSite());
 await p.waitForFunction(()=>document.querySelector('#regionPointerDetails tbody tr:nth-child(2) td')?.textContent==='1');
 await choose('lockAsideTab');
 await p.locator('#mapAside').screenshot({path:path.join(out,(toy?'toy':'full')+(english?'-en':'-zh')+'.png')});
 await p.setViewportSize({width:440,height:850});await p.locator('#mapAside').scrollIntoViewIfNeeded();await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(100);
 assert(await p.locator('#mapAside').evaluate(e=>e.scrollWidth<=e.clientWidth+1));assert(await p.locator('#regionAsideTabs').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
 await p.locator('#mapAside').screenshot({path:path.join(out,(toy?'toy':'full')+(english?'-en':'-zh')+'-mobile.png')});assert.deepEqual(errors,[]);
 console.log('PASS',toy?'Toy':'Full',english?'English':'Chinese','sidebar mode following and locking, regional Buff table, team text centering and font settings, coordinate tabs, keyboard and mobile layout');
 }finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
