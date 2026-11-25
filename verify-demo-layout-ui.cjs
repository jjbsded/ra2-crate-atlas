/* Page headers align; known 3D scene states retain every layout slot. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const out=path.resolve('output/demo-layout-qa');fs.mkdirSync(out,{recursive:true});
const slots=['.cliff-controls','#cliffSceneNote','.terrain3d-header','.terrain3d-controls','#terrain3dStage','#terrain3dLegend','#terrain3dDetail','#terrain3dRelations','.terrain3d-footer','main>footer'];
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true}),results=[];try{
 for(const toy of [false,true])for(const en of [false,true])for(const width of [1800,390]){
  const label=(toy?'toy':'full')+(en?'-en':'-zh')+'-'+width,errors=[],p=await browser.newPage({viewport:{width,height:1100}});
  if(process.env.DEMO_CASE&&process.env.DEMO_CASE!==label){await p.close();continue;}
  p.on('pageerror',e=>{errors.push(e.stack);console.error(label,e.message);});
  await p.addInitScript(language=>localStorage.setItem('crate-atlas.language.v1',language),en?'en':'zh-CN');
  await p.route('**/language-settings.js*',route=>route.fulfill({contentType:'application/javascript',body:'globalThis.CrateLanguageSettings={saved:'+JSON.stringify(en?'en':'zh-CN')+'};'}));
  const base=toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/';
  const geometry=()=>p.evaluate(()=>{
   const box=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
   return {title:box(document.querySelector('.app-header h1')),tabs:[...document.querySelectorAll('.page-tab')].map(box),language:box(document.getElementById('languageSelect'))};
  });
  await p.goto(base+'maps.html');await p.locator('#languageSelect').waitFor();await p.evaluate(()=>document.fonts.ready);await p.evaluate(()=>scrollTo(0,0));const reference=await geometry();
  if(width<600)reference.tabs.forEach(tab=>{assert(Math.abs(tab.y-reference.tabs[0].y)<.6);assert(Math.abs(tab.height-reference.tabs[0].height)<.6);});
  for(const page of ['demo','cliff']){
   await p.locator('.page-tab[data-page='+page+']').click();await p.waitForURL('**/'+(page==='demo'?(toy?'demo.html':'index.html'):'cliff-demo.html'));await p.locator('#languageSelect').waitFor();await p.evaluate(()=>document.fonts.ready);
   const name=page==='demo'?(en?'Crate Generation Demo':'箱子生成演示'):(en?'High-Ground Blocking Demo':'高地屏蔽演示');
   assert.equal(await p.locator('.app-header h1').innerText(),name);assert.equal(await p.title(),name+(toy?(en?' · Toy Lite (desktop recommended)':'·Toy简略版(建议使用电脑端)'):''));assert.equal(await p.locator('.app-header .tag,.app-header .eyebrow,.app-header p').count(),0);
   await p.evaluate(()=>scrollTo(0,0));const current=await geometry();
   for(const key of ['title','language'])for(const field of ['x','y','height'])assert(Math.abs(reference[key][field]-current[key][field])<.6,label+' '+page+' '+key+'.'+field+': '+JSON.stringify({reference,current}));
   reference.tabs.forEach((tab,i)=>{for(const field of ['x','y','width','height'])assert(Math.abs(tab[field]-current.tabs[i][field])<.6,label+' '+page+' tab '+i+' '+field);});
  }
  await p.waitForFunction(()=>document.getElementById('terrain3dLoading').hidden&&!document.getElementById('cliffScene').disabled);assert.equal(await p.locator('#cliffLoadError').innerText(),'');assert.equal(await p.locator('#terrain3dError').innerText(),'');
  assert(!/内置原版样例|无需先导入|不会修改地图文件/.test(await p.locator('main>footer').innerText()));
  const start=()=>p.evaluate(selectors=>{
   const read=()=>selectors.map(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {selector,y:r.y+scrollY,height:r.height};});
   window.demoLayoutQA={reference:read(),changes:[],frames:0,running:true};
   const frame=()=>{const qa=demoLayoutQA;if(!qa.running)return;qa.frames++;read().forEach((value,i)=>{const original=qa.reference[i];if(Math.abs(value.y-original.y)>.6||Math.abs(value.height-original.height)>.6)qa.changes.push({original,value});});requestAnimationFrame(frame);};requestAnimationFrame(frame);
  },slots);
  const ready=()=>p.waitForFunction(()=>document.getElementById('terrain3dLoading').hidden);
  await start();
  for(const id of ['cliffHigh','cliffRough','cliffOutside','cliffClear']){await p.locator('#'+id).click();await p.waitForTimeout(60);}
  await p.locator('#cliffRough').click();await p.locator('#terrain3dCrate').click();await p.locator('#terrain3dCrate').click();
  await p.locator('#terrain3dMarkers').uncheck();await p.waitForTimeout(60);await p.locator('#terrain3dMarkers').check();
  for(const scene of ['real','single','real','single']){await p.locator('#cliffScene').selectOption(scene);await ready();assert.equal(await p.locator('#terrain3dError').innerText(),'');}
  await p.waitForTimeout(100);const stability=await p.evaluate(()=>{demoLayoutQA.running=false;return demoLayoutQA;});assert(stability.frames>10);assert.deepEqual(stability.changes,[],label+' scene/selection reflow');
  assert.equal(await p.locator('#cliffExamples').evaluate(e=>e.inert),false);assert.equal(await p.locator('#terrain3dDecorations').evaluate(e=>e.closest('label').inert),true);
  await p.locator('header').screenshot({path:path.join(out,label+'-header.png')});await p.locator('.terrain3d-footer').screenshot({path:path.join(out,label+'-footer.png')});
  const overflow=await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,nodes:[...document.querySelectorAll('main *')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+1&&!e.closest('#terrain3dLabels');}).slice(0,15).map(e=>({id:e.id,class:e.className,tag:e.tagName,width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right}))}));
  if(overflow.scroll>overflow.width+1){await p.screenshot({path:path.join(out,label+'-overflow.png'),fullPage:true});overflow.boxes=await p.evaluate(()=>[document.documentElement,document.body,...document.querySelectorAll('main,.cliff-inline,.cliff-layout-probe')].map(e=>({tag:e.tagName,id:e.id,class:e.className,client:e.clientWidth,scroll:e.scrollWidth,rect:JSON.stringify(e.getBoundingClientRect()),style:getComputedStyle(e).overflowX})));}assert(overflow.scroll<=overflow.width+1,JSON.stringify(overflow));assert.deepEqual(errors,[]);results.push({label,frames:stability.frames,slots:slots.length,stable:true});await p.close();console.log('PASS',label,'aligned headers, single title, stable loading/scene/selection slots');
 }
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({status:'PASS',results},null,2));
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
