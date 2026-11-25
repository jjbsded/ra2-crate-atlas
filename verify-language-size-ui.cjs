/* Shared language switching and invariant region-size field positions. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=path.resolve('output/language-size-qa');fs.mkdirSync(out,{recursive:true});
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true}),results=[];try{
 for(const toy of [false,true])for(const width of [1800,390]){
  const label=(toy?'toy':'full')+'-'+width,p=await browser.newPage({viewport:{width,height:1100}}),errors=[],posts=[];let saved='zh-CN',reject=false;
  p.on('pageerror',e=>{errors.push(e.stack);console.error(label,e.message);});
  await p.addInitScript(()=>{if(localStorage.getItem('crate-atlas.language.v1')===null)localStorage.setItem('crate-atlas.language.v1','zh-CN');});
  await p.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'globalThis.CrateLanguageSettings={saved:'+JSON.stringify(saved)+'};'}));
  await p.route('**/api/preferences/language',r=>{posts.push(r.request().postDataJSON().language);if(!reject)saved=posts.at(-1);return r.fulfill({status:reject?500:200,contentType:'application/json',body:'{}'});});
  const base=toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/';
  await p.goto(base+(toy?'maps.html':'maps.html?result=/output/selection-contacts-map/result.json'));
  const ready=()=>p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
  async function fixture(){await ready();if(toy){await p.locator('#version').selectOption('yr');await p.locator('#mapFile').setInputFiles(path.resolve('output/selection-contacts-qa/source.yrm'));await p.waitForFunction(()=>CrateMapViewer.state.data.metadata.filename==='source.yrm'&&!CrateMapViewer.state.busy);await ready();}}
  async function fields(language){
   await fixture();assert.equal(await p.evaluate(()=>CrateI18n.language),language);assert.equal(await p.locator('#languageToggle').getAttribute('type'),'button');assert((await p.locator('#languageToggle').innerText()).includes('中文 / English'));
   assert.equal(await p.locator('#scope').count(),0);assert.equal(await p.locator('details>summary').filter({hasText:/^(技术说明|Technical notes)$/}).count(),0);
   await p.locator('#regionToggle').click();let reference;
   for(const tool of ['brush-ellipse','brush-screen','brush-game','box-screen','box-game','fill']){
    await p.locator('#regionTool').selectOption(tool);const text=await p.locator('#regionWidthText').innerText();assert.equal(text,tool==='brush-ellipse'?(language==='en'?'Diameter':'直径'):(language==='en'?'Width':'宽度'));
    const current=await p.locator('#regionWidth,#regionHeight').evaluateAll(nodes=>nodes.map(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}));
    if(!reference)reference=current;current.forEach((box,i)=>{for(const field of ['x','y','width','height'])assert(Math.abs(box[field]-reference[i][field])<.6,label+' '+language+' '+tool+' '+field+JSON.stringify({reference,current}));});
   }
   await p.locator('#regionTool').selectOption('brush-game');await p.locator('#regionToolbar').screenshot({path:path.join(out,label+'-'+language+'-width.png')});await p.locator('#regionTool').selectOption('brush-ellipse');await p.locator('#regionToolbar').screenshot({path:path.join(out,label+'-'+language+'-diameter.png')});
   await p.locator('#viewMode').click();await p.evaluate(()=>{const v=CrateMapViewer;v.focus(v.state.cells.find(c=>c.usable));});assert.equal(await p.locator('#cellInfo details').count(),1,'Selected-cell technical details remain');
  }
  async function switchWith(control,next){await Promise.all([p.waitForEvent('domcontentloaded'),control()]);await p.waitForFunction(expected=>window.CrateI18n?.language===expected,next);await ready();assert.equal(await p.locator('#languageSelect').inputValue(),next);}
  await fields('zh-CN');
  await p.evaluate(()=>CrateI18n.setBusy('qa',true));assert(await p.locator('#languageToggle').isDisabled());assert(await p.locator('#languageSelect').isDisabled());await p.locator('#languageToggle').dispatchEvent('click');assert.equal(await p.evaluate(()=>CrateI18n.language),'zh-CN');assert.equal(posts.length,0);await p.evaluate(()=>CrateI18n.setBusy('qa',false));
  await switchWith(()=>p.locator('#languageToggle').click(),'en');await fields('en');await p.locator('header').screenshot({path:path.join(out,label+'-header.png')});
  await switchWith(()=>p.locator('#languageToggle').click(),'zh-CN');
  if(toy)await p.evaluate(()=>{const original=Storage.prototype.setItem;window.restoreLanguageStorage=()=>Storage.prototype.setItem=original;Storage.prototype.setItem=function(key,...args){if(key==='crate-atlas.language.v1')throw Error('QA storage failure');return original.call(this,key,...args);};});else reject=true;
  await p.locator('#languageToggle').click();await p.waitForFunction(()=>document.querySelector('.language-error').textContent.length>0);assert.equal(await p.evaluate(()=>CrateI18n.language),'zh-CN');assert(await p.locator('#languageToggle').isEnabled());assert(await p.locator('#languageSelect').isEnabled());assert.equal(await p.locator('#languageSelect').inputValue(),'zh-CN');
  if(toy)await p.evaluate(()=>restoreLanguageStorage());else reject=false;
  await switchWith(()=>p.locator('#languageSelect').selectOption('en'),'en');await switchWith(()=>p.locator('#languageSelect').selectOption('zh-CN'),'zh-CN');
  assert.equal(posts.length,toy?0:5);assert.deepEqual(errors,[]);results.push({label,alignedModes:6,languages:2,buttonAndSelect:true,failureAndBusy:true});await p.close();console.log('PASS',label,'all tool sizes aligned, language button/select/busy/failure, bottom explanation removed');
 }
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({status:'PASS',results},null,2));
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
