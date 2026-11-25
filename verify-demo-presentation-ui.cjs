/* Real raster/DOM regression: timing semantics, label clearance, responsive DPI and Toy footers. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),{createCanvas,loadImage,GlobalFonts}=require(path.resolve('output/CrateAtlas-Windows-x64-Simulation-20261104/runtime/node/node_modules/@napi-rs/canvas'));
const M=require('./model'),H=require('./probability'),T=require('./timing'),I=require('./i18n'),S=require('./scene');require('./asset-data');
const out=path.resolve('output/crate-demo-refresh-qa');fs.mkdirSync(out,{recursive:true});
for(const name of ['msyh.ttc','msyhbd.ttc'])GlobalFonts.registerFromPath(path.join(process.env.WINDIR||'C:/Windows','Fonts',name),'Microsoft YaHei');
const overlap=(a,b,gap=0)=>Math.min(a.x+a.w,b.x+b.w+gap)>Math.max(a.x,b.x-gap)&&Math.min(a.y+a.h,b.y+b.h+gap)>Math.max(a.y,b.y-gap);
(async()=>{
 const tank=globalThis.CrateAssetData;
 assert.equal(tank.rhino_body.nativeScale,true);assert.equal(tank.rhino_body.lighting,'ra2-native-vpl-v2');assert.equal(tank.rhino_body.paletteLightStep,37);
 assert.equal(tank.rhino_shadow.shadowModel,'ra2-section-footprint-v1');assert.deepEqual(tank.rhino_body.anchor,tank.rhino_turret.anchor);assert.deepEqual(tank.rhino_body.anchor,tank.rhino_shadow.anchor);
 assert.deepEqual(new Set(tank.rhino_body.parts.map(part=>part.file)),new Set(['htnk.vxl','htnktur.vxl','htnkbarl.vxl']));
 assert.equal(M.SCENES.length,4);assert(M.SCENES.every(scene=>!Object.hasOwn(scene,'start')));
 assert.deepEqual(M.randomOrigin(()=>0),[1,1]);assert.deepEqual(M.randomOrigin(()=>.999999),[13,13]);
 assert.throws(()=>M.buildTrace({scene:'constructor',start:[2,3]}));
 const failed=H.decorate(M.buildTrace({scene:'land',start:[9,7],frame:600}),{retryOrigin:[13,1]}),retry=failed.steps.find(step=>step.phase==='retry');
 assert.deepEqual(retry.origin,[13,1]);assert.deepEqual(retry.failedCell,[9,7]);assert.equal(failed.placed,null);assert.match(retry.text,/1000/);assert.match(retry.text,/999/);assert.match(retry.text,/仅自然刷新/);
 assert.deepEqual(failed.steps.slice(retry.i+1).map(step=>step.phase),['heatmap']);assert.equal(H.decorate(failed),failed);
 const invalid= M.buildTrace({scene:'land',start:[9,7]});assert.throws(()=>H.decorate(invalid,{retryOrigin:[0,0]}));assert.equal(invalid.probability,undefined);assert.equal(invalid.steps.at(-1).phase,'exhausted');H.decorate(invalid,{retryOrigin:[1,1]});assert.equal(invalid.steps.at(-1).phase,'heatmap');
 const assets=await Promise.all(Object.entries(globalThis.CrateAssetData).map(async([key,asset])=>[key,await loadImage(Buffer.from(asset.data.split(',')[1],'base64'))]));S.setAssets(Object.fromEntries(assets),globalThis.CrateAssetData);
 const assetNames=new Map(assets.map(([name,image])=>[image,name]));
 let renders=0,labels=0;const canvas=createCanvas(1600,900),real=canvas.getContext('2d');
 for(const language of ['zh-CN','en']){
  I.setLanguage(language);
  for(const preset of M.PRESETS){
   const trace=T.apply(H.decorate(M.buildTrace({preset:preset.id}))),durations=trace.steps.map(s=>s.duration);
   T.apply(trace);assert.deepEqual(trace.steps.map(s=>s.duration),durations);
   for(let x=1;x<=13;x++)for(let y=1;y<=13;y++)for(const phase of [undefined,'heatmap'])assert.deepEqual(S.unproject(...S.point([x,y],phase),phase),[x,y]);
   for(const step of trace.steps){
    assert.equal(T.baseSeconds(trace,step.phase,step),step.baseDuration);
    const text=[],layers=[],ctx=new Proxy(real,{get(t,k){const v=t[k];
     if(k==='fillText')return(...args)=>{text.push(args);layers.push({kind:'text',value:args[0],x:args[1],y:args[2]});return v.apply(t,args);};
     if(k==='drawImage')return(...args)=>{layers.push({kind:'image',name:assetNames.get(args[0])});return v.apply(t,args);};
     if(k==='fill')return(...args)=>{layers.push({kind:'fill',color:t.fillStyle});return v.apply(t,args);};
     if(k==='strokeRect')return(...args)=>{layers.push({kind:'boundary'});return v.apply(t,args);};
     return typeof v==='function'?v.bind(t):v;},set(t,k,v){t[k]=v;return true;}});
    const report=S.render(ctx,trace,step,.5,{heatmap:{enabled:true,showBlocked:false},animateScan:true});renders++;
    if(step.placed||step.phase==='put'&&!step.failed){
     const crate=layers.findLastIndex(layer=>layer.kind==='image'&&layer.name===(step.crateKind||'crate'));
     const overlay=layers.findLastIndex(layer=>layer.kind==='fill'&&['#152d4b99','#ffd16c44','#49dca655','#42d29e55'].includes(layer.color));
     assert(crate>overlay,'Generated crate must follow margin and selection overlays');
     assert(crate>layers.findLastIndex(layer=>layer.kind==='boundary'),'Generated crate must follow map boundary outlines');
     layers.forEach((layer,index)=>{if(layer.kind==='text'&&/^\d+(\/\d+)*$/.test(layer.value)&&layer.x<1232&&layer.y>40&&layer.y<740)assert(index>crate,'Candidate badges must follow the generated crate');});
    }
    assert(!text.some(([s,x])=>x<1232&&/^(起点|Origin) \(/.test(s)),'Origin labels are removed');
    assert(!text.some(([s])=>/取格：|Cell: (Actual|真实)/.test(s)),'Cell source information is removed');
    assert(text.some(([s])=>/^05\s/.test(s)),'All stages include step 05');
    if(step.phase==='choose'){
     assert(text.some(([s])=>s.includes(' % ')&&s.includes(' + 1')),'Formula is drawn beside the candidates');
     assert(text.some(([s])=>s===`${trace.frame} % ${step.candidates.length} + 1 = ${step.index+1}`),'Formula substitutes the frame and candidate count');
     assert(report.labels.some(label=>label.h>34),'Formula has two lines');
    }
    if(step.phase==='retry'){
     assert(report.labels.some(label=>/重抽起点|Retry origin/.test(label.text)));
     assert(report.labels.some(label=>/仅限自然生成|natural generation only/.test(label.text)));
    }
    for(const [s,x,y] of text)if(x>=1232&&!/^0[1-5]\s/.test(s))assert(y<810,language+' '+preset.id+' '+step.phase+' right-panel overflow: '+s+' '+y);
    for(const box of report.labels){labels++;for(const cell of [step.origin,step.selected].filter(Boolean)){const [x,y]=S.point(cell);assert(!overlap(box,{x:x-S.GEO.hw,y:y-S.GEO.hh,w:2*S.GEO.hw,h:2*S.GEO.hh},15),preset.id+' label over marker');}assert(box.x>=S.PLOT.x&&box.x+box.w<=S.PLOT.x+S.PLOT.w+.1);}
    if(['outside','ore','island'].includes(preset.id)&&['choose','put','heatmap'].includes(step.phase))fs.writeFileSync(path.join(out,language+'-'+preset.id+'-'+step.phase+'.png'),canvas.toBuffer('image/png'));
   }
  }
 }
 const browser=await chromium.launch({channel:'msedge',headless:true}),cases=[];
 try{for(const toy of [false,true])for(const en of [false,true])for(const config of [{width:1800,height:1100,dpr:1},{width:1200,height:900,dpr:1.5},{width:800,height:900,dpr:2},{width:390,height:850,dpr:3}]){
  const label=(toy?'toy':'full')+(en?'-en':'-zh')+'-'+config.width+'@'+config.dpr;if(process.env.DEMO_CASE&&process.env.DEMO_CASE!==label)continue;
  const errors=[],context=await browser.newContext({viewport:{width:config.width,height:config.height},deviceScaleFactor:config.dpr}),p=await context.newPage();
  p.on('pageerror',e=>errors.push(e.stack));await p.addInitScript(language=>localStorage.setItem('crate-atlas.language.v1',language),en?'en':'zh-CN');
  await p.route('**/language-settings.js*',route=>route.fulfill({contentType:'application/javascript',body:'globalThis.CrateLanguageSettings={saved:'+JSON.stringify(en?'en':'zh-CN')+'};'}));
  const base=toy?'http://127.0.0.1:8789/toy/crate-atlas/':'http://127.0.0.1:8792/';await p.goto(base+(toy?'demo.html':'index.html'));await p.waitForFunction(()=>window.crateDemo?.assetsReady);await p.evaluate(()=>document.fonts.ready);
  await p.evaluate(()=>{
   const render=CrateScene.render;
   CrateScene.render=function(...args){
    window.demoLastRender={phase:args[2].phase,heatmapEnabled:args[4].heatmap.enabled};
    return render.apply(this,args);
   };
  });
  const stagePointer=async(phase,target='scene',click=true)=>{
   await p.locator('#'+target).scrollIntoViewIfNeeded();
   const point=await p.locator('#'+target).evaluate((canvas,phase)=>{
    const stage=CrateScene.stageLayout(crateDemo.trace).find(item=>item.phase===phase),rect=canvas.getBoundingClientRect();
    const scale=Math.min(canvas.clientWidth/CrateScene.WIDTH,canvas.clientHeight/CrateScene.HEIGHT);
    return{x:rect.left+canvas.clientLeft+(canvas.clientWidth-CrateScene.WIDTH*scale)/2+(stage.x+stage.w/2)*scale,
     y:rect.top+canvas.clientTop+(canvas.clientHeight-CrateScene.HEIGHT*scale)/2+(stage.y+stage.h/2)*scale};
   },phase);
   await p.mouse.move(point.x,point.y);
   if(click)await p.mouse.click(point.x,point.y);
  };
  assert.deepEqual(await p.evaluate(()=>crateDemo.options().start),[0,0]);assert.equal(await p.evaluate(()=>crateDemo.trace.initial),null);assert.equal(await p.locator('#preset option').count(),4);assert.equal(await p.locator('#exportAll').isVisible(),false);
  const originHint=en?'Select origin coordinates first':'需要选择起点坐标';
  for(const id of ['play','prev','next','seek','snapshot','trace','densityDownload','timingDownload','exportCurrent']){
   const control=p.locator('#'+id);assert(await control.isDisabled(),label+' unselected '+id);
   assert.equal(await control.getAttribute('title'),originHint);
   assert.equal(await control.evaluate(e=>getComputedStyle(e).cursor),'not-allowed');
  }
  await stagePointer('origin');assert.equal(await p.locator('#scene').getAttribute('title'),originHint);assert.equal(await p.locator('#scene').evaluate(e=>getComputedStyle(e).cursor),'not-allowed');assert.equal(await p.evaluate(()=>crateDemo.trace.initial),null);
  await p.locator('#randomOrigin').click();assert((await p.evaluate(()=>crateDemo.trace.initial)).every(v=>v>=1&&v<=13));assert.equal(await p.locator('#snapshot').isDisabled(),false);
  assert.equal(await p.locator('#prev').getAttribute('title'),null);assert.notEqual(await p.locator('#prev').evaluate(e=>getComputedStyle(e).cursor),'not-allowed');
  for(const scene of ['coast','ocean','island','land']){await p.locator('#preset').selectOption(scene);assert.deepEqual(await p.evaluate(()=>crateDemo.options().start),[0,0]);assert.equal(await p.evaluate(()=>crateDemo.trace.world.id),scene);assert.equal(await p.evaluate(()=>crateDemo.trace.initial),null);assert(await p.locator('#snapshot').isDisabled());}
  await p.locator('#frame').fill('');await p.locator('#preset').selectOption('coast');assert.equal(await p.locator('#frame').inputValue(),'');assert.equal(await p.evaluate(()=>crateDemo.trace.world.id),'coast');assert.equal(await p.evaluate(()=>crateDemo.trace.initial),null);await p.locator('#frame').fill('600');await p.locator('#preset').selectOption('land');
  if(!toy&&!en&&config.width===1800){for(const options of [{scene:'land',start:[0,0]},{scene:'unknown',start:[2,3]},{scene:'land',start:[2,3],retryOrigin:[0,0]}]){const response=await context.request.post(base+'api/export',{data:{options}});assert.equal(response.status(),400);}}
  await p.locator('#x').fill('2');await p.locator('#y').fill('3');await p.locator('#apply').click();assert.deepEqual(await p.evaluate(()=>crateDemo.trace.initial),[2,3]);
  const metrics=()=>p.evaluate(()=>{const c=document.getElementById('scene'),r=c.getBoundingClientRect(),bar=document.querySelector('.demo-inputs').getBoundingClientRect();return{width:r.width,height:r.height,raster:[c.width,c.height],client:[c.clientWidth,c.clientHeight],dpr:devicePixelRatio,bar:{x:bar.x,y:bar.y,width:bar.width},x:r.x,y:r.y,scroll:document.documentElement.scrollWidth,viewport:innerWidth};});
  await p.waitForFunction(()=>{const c=document.getElementById('scene');return c.width===Math.round(c.clientWidth*devicePixelRatio);});const geometry=await metrics();
  assert(Math.abs(geometry.width-geometry.bar.width)<1,label+' width alignment');assert(Math.abs(geometry.x-geometry.bar.x)<1);assert(geometry.y>geometry.bar.y);assert(Math.abs(geometry.width/geometry.height-16/9)<.03);assert(geometry.scroll<=geometry.viewport+1,label+' horizontal overflow');geometry.raster.forEach((v,i)=>assert.equal(v,Math.round(geometry.client[i]*config.dpr)));
  await p.setViewportSize({width:config.width,height:config.height-180});await p.waitForTimeout(40);assert(Math.abs((await metrics()).width-geometry.width)<1,'Viewport height must not shrink the scene');await p.setViewportSize({width:config.width,height:config.height});
  if(config.width===1800){const cdp=await context.newCDPSession(p);await cdp.send('Emulation.setDeviceMetricsOverride',{width:900,height:650,deviceScaleFactor:2,mobile:false});await p.waitForFunction(()=>devicePixelRatio===2&&document.getElementById('scene').width===Math.round(document.getElementById('scene').clientWidth*2));const zoomed=await metrics();assert(Math.abs(zoomed.width-zoomed.bar.width)<1);assert(Math.abs(zoomed.width/zoomed.height-16/9)<.03);await cdp.send('Emulation.setDeviceMetricsOverride',{width:config.width,height:config.height,deviceScaleFactor:config.dpr,mobile:false});await p.waitForFunction(()=>devicePixelRatio===1&&document.getElementById('scene').width===document.getElementById('scene').clientWidth);}
  assert.equal(await p.locator('#heatmapEnabled').count(),0);assert.equal(await p.locator('#heatmapBlocked').isChecked(),false);assert.equal(await p.locator('#records,#densityInfo,#densityCell,.probability-note').count(),0);assert.equal(await p.locator('details:not(#timingControls)').count(),0);
  for(const [phase,seconds] of Object.entries({origin:1,search:1.8,choose:3,put:3,done:3,retry:4,exhausted:2,heatmap:5}))assert.equal(Number(await p.locator('#timing-'+phase+'-seconds').inputValue()),seconds);
  assert.equal(await p.locator('#applyTiming').count(),0);assert.equal(await p.locator('[data-default-phase]').count(),8);
  const baseDurations=await p.evaluate(()=>crateDemo.trace.steps.map(s=>s.duration));await p.locator('#timingControls').evaluate(e=>e.open=true);
  await p.locator('#timing-search-seconds').fill('9');assert(await p.evaluate(()=>crateDemo.trace.steps.filter(s=>s.phase==='search').every(s=>s.duration===9)));
  await p.locator('[data-default-phase=search]').click();assert.deepEqual(await p.evaluate(()=>crateDemo.trace.steps.map(s=>s.duration)),baseDurations,'Per-phase Default restores variable search rounds');
  await p.locator('#timing-choose-speed').fill('2');assert.equal(await p.evaluate(()=>crateDemo.trace.steps.find(step=>step.phase==='choose').duration),1.5);await p.locator('#resetTiming').click();
  await p.locator('#speed').fill('2');assert.equal(await p.evaluate(()=>crateDemo.trace.duration),baseDurations.reduce((a,b)=>a+b,0)/2);await p.locator('#speed').fill('1');
  await p.locator('#timing-origin-seconds').fill('701');assert.equal(await p.locator('#timing-origin-seconds').inputValue(),'701');assert.equal(await p.evaluate(()=>crateDemo.trace.steps[0].duration),1);await p.locator('#timing-origin-seconds').blur();assert.equal(await p.locator('#timing-origin-seconds').inputValue(),'1');
  // Playback refresh must not consume unfinished drafts or overwrite focused values.
  await p.locator('#timing-origin-seconds').fill('');await p.evaluate(()=>crateDemo.setTime(crateDemo.trace.steps.find(s=>s.phase==='search').start));assert.equal(await p.locator('#timing-origin-seconds').inputValue(),'');await p.locator('#resetTiming').click();
  await p.locator('#timingControls').evaluate(e=>e.open=false);
  for(const phase of ['origin','search','choose','put','heatmap']){
   await stagePointer(phase);
   const selected=await p.evaluate(()=>({time:crateDemo.time,render:demoLastRender,expected:crateDemo.trace.steps.find(step=>step.phase===demoLastRender.phase).start}));
   assert.equal(selected.render.phase,phase);assert.equal(selected.time,selected.expected);assert.equal(selected.render.heatmapEnabled,phase==='heatmap');
  }
  await p.locator('#densitySummary').click();await p.waitForTimeout(50);
  const overview=await metrics();assert.equal(overview.width,geometry.width);assert.equal(overview.height,geometry.height);
  assert.deepEqual(await p.evaluate(()=>CrateScene.point([7,7],'heatmap')),await p.evaluate(()=>CrateScene.point([7,7],'origin')));
  await stagePointer('search');assert.equal(await p.evaluate(()=>demoLastRender.heatmapEnabled),false);await stagePointer('heatmap');assert.equal(await p.evaluate(()=>demoLastRender.heatmapEnabled),true);
  await p.evaluate(()=>window.savedDemoProbability=crateDemo.trace.probability);await p.locator('#timingControls').evaluate(e=>e.open=true);
  for(let i=0;i<2;i++){
   await p.locator('#timing-heatmap-enabled').uncheck();assert.equal(await p.evaluate(()=>crateDemo.trace.steps.some(step=>step.phase==='heatmap')),false);assert.equal(await p.evaluate(()=>CrateScene.stageLayout(crateDemo.trace).length),4);assert.equal(await p.locator('#densitySummary').isVisible(),false);assert.equal(await p.evaluate(()=>crateDemo.trace.probability===savedDemoProbability),true);
   await stagePointer('put');assert.equal(await p.evaluate(()=>demoLastRender.phase),'put');
   await p.locator('#timing-heatmap-enabled').check();assert.equal(await p.evaluate(()=>crateDemo.trace.steps.filter(step=>step.phase==='heatmap').length),1);assert.equal(await p.evaluate(()=>CrateScene.stageLayout(crateDemo.trace).length),5);
  }
  await p.locator('#timingControls').evaluate(e=>e.open=false);await stagePointer('heatmap');
  // Pick a known cell in the enlarged probability view using CSS coordinates.
  await p.locator('#scene').scrollIntoViewIfNeeded();const chosen=await p.evaluate(()=>{const c=document.getElementById('scene'),r=c.getBoundingClientRect(),[x,y]=CrateScene.point([7,7],'heatmap'),scale=Math.min(c.clientWidth/1600,c.clientHeight/900);return{x:r.left+c.clientLeft+(c.clientWidth-1600*scale)/2+x*scale,y:r.top+c.clientTop+(c.clientHeight-900*scale)/2+y*scale};});
  await p.mouse.click(chosen.x,chosen.y);assert.deepEqual(await p.evaluate(()=>crateDemo.options().start),[7,7]);
  await p.locator('#fullscreen').click();await p.waitForTimeout(80);const preview=await p.locator('#previewScene').evaluate(c=>({width:c.width,expected:Math.round(c.clientWidth*devicePixelRatio),height:c.height,expectedHeight:Math.round(c.clientHeight*devicePixelRatio)}));assert.equal(preview.width,preview.expected);assert.equal(preview.height,preview.expectedHeight);
  for(const phase of ['heatmap','origin']){await stagePointer(phase,'previewScene');assert.equal(await p.evaluate(()=>demoLastRender.phase),phase);assert.equal(await p.evaluate(()=>demoLastRender.heatmapEnabled),phase==='heatmap');}
  await p.locator('#closePreview').click();
  await p.evaluate(()=>scrollTo(0,0));await p.screenshot({path:path.join(out,label+'.png')});
  if(!toy&&!en&&config.width===1800){
   await p.locator('#x').fill('9');await p.locator('#y').fill('7');await p.locator('#apply').click();const retryOrigin=await p.evaluate(()=>crateDemo.trace.retryOrigin);assert(retryOrigin);
   await p.locator('#timingControls').evaluate(e=>e.open=true);
   for(const phase of Object.keys(T.PHASES))await p.locator('#timing-'+phase+'-seconds').fill(['retry','heatmap'].includes(phase)?'.4':'.2');
   await p.locator('#timingControls').evaluate(e=>e.open=false);
   const responsePromise=p.waitForResponse(r=>r.url()===base+'api/export'&&r.request().method()==='POST');await p.locator('#exportCurrent').click();const response=await responsePromise;assert.equal(response.status(),202);const {id}=await response.json();
   await p.locator('#exportLink').waitFor({state:'visible',timeout:60000});const encoded=await context.request.get(base+'output/'+id+'/crate-demo.json');assert(encoded.ok());const video=await encoded.json(),exported=video.traces[0];
   assert.equal(exported.world.id,'land');assert.deepEqual(exported.initial,[9,7]);assert.deepEqual(exported.retryOrigin,retryOrigin);assert.equal(exported.placed,null);assert.equal(exported.steps.at(-1).phase,'heatmap');assert(exported.steps.some(step=>step.phase==='retry'));
   assert.equal(video.heatmap.enabled,false);const mp4=await context.request.get(base+'output/'+id+'/crate-demo.mp4');assert(mp4.ok());assert((await mp4.body()).length>1000);fs.writeFileSync(path.join(out,'video-result.json'),JSON.stringify({id,frames:video.frames,duration:video.duration,retryOrigin},null,2));
   await p.locator('#timingControls').evaluate(e=>e.open=true);await p.locator('#timing-heatmap-enabled').uncheck();await p.locator('#timingControls').evaluate(e=>e.open=false);
   const skippedPromise=p.waitForResponse(r=>r.url()===base+'api/export'&&r.request().method()==='POST');await p.locator('#exportCurrent').click();const skippedResponse=await skippedPromise;assert.equal(skippedResponse.status(),202);const skippedJob=await skippedResponse.json();
   await p.locator('#exportLink').waitFor({state:'visible',timeout:60000});const skippedVideo=await (await context.request.get(base+'output/'+skippedJob.id+'/crate-demo.json')).json();assert.equal(skippedVideo.timing.phases.heatmap.enabled,false);assert(!skippedVideo.traces[0].steps.some(step=>step.phase==='heatmap'));assert(skippedVideo.frames<video.frames);
   await p.locator('#preset').selectOption('ocean');assert(await p.locator('#exportCurrent').isDisabled());assert.equal(await p.locator('#exportLink').isVisible(),false);
   await p.locator('#x').fill('2');await p.locator('#y').fill('3');await p.locator('#apply').click();assert.equal(await p.evaluate(()=>crateDemo.trace.steps.some(step=>step.phase==='choose')),false);
   await stagePointer('choose');assert.equal(await p.evaluate(()=>crateDemo.time),0);assert.equal(await p.locator('#scene').getAttribute('title'),'本次未进入该阶段');assert.equal(await p.locator('#scene').evaluate(e=>getComputedStyle(e).cursor),'not-allowed');
  }
  const footer=await p.locator('main>footer').innerText();assert(footer.includes('jjbsded/ra2-crate-atlas'));assert.equal(await p.locator('#githubRepository').evaluate(e=>e.tagName),toy?'SPAN':'A');
  for(const page of ['cliff-demo.html','maps.html']){await p.goto(base+page);await p.locator('#githubRepository').waitFor();assert((await p.locator('#githubRepository').innerText()).includes('jjbsded/ra2-crate-atlas'));assert.equal(await p.locator('#githubRepository').evaluate(e=>e.tagName),toy?'SPAN':'A');}
  assert.deepEqual(errors,[]);cases.push({label,geometry,preview});console.log('PASS',label);await context.close();
 }}finally{await browser.close();}
 fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({status:'PASS',renders,labels,cases},null,2));console.log('PASS',renders,'rendered steps,',labels,'cleared labels,',cases.length,'DPI/browser cases');
})().catch(e=>{console.error(e);process.exitCode=1;});
