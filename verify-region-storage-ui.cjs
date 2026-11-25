/* Run against a full/Toy install. A fresh browser context owns all test records. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const context=await browser.newContext({acceptDownloads:true});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  // Exercise the download fallback in browsers without the save picker.
  await page.addInitScript(()=>{window.showSaveFilePicker=undefined;});
  await page.addInitScript(()=>localStorage.setItem('crate-atlas.language.v1','zh-CN'));
  await page.route('**/language-settings.js*',route=>route.fulfill({contentType:'application/javascript',body:'window.CrateLanguageSettings={saved:"zh-CN"};'}));
  const cachedResult=process.env.SIM_RESULT;
  await page.goto(process.env.SIM_BASE+'maps.html'+(cachedResult?'?result='+encodeURIComponent(cachedResult):''));
  if(process.env.SIM_EDITION!=='toy'&&!cachedResult){
   await page.locator('#loadHeck').click();
   await page.locator('#officialMapSearch').fill('xmp32s8.map');
   await page.locator('#officialMapList button').first().dblclick();
  }
  await page.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy&&document.querySelectorAll('#regionRows tr').length>2,null,{timeout:120000});
  if(process.env.SIM_EDITION!=='toy'){
   await page.waitForFunction(()=>/自动划分完成/.test(document.querySelector('#regionAutoStatus').textContent));
   assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('crate-atlas.regions.v1.')||k.startsWith('crate-simulation-v1:'))),[]);
   const order=await page.evaluate(()=>{
    const cache=CrateMapEditCache,keys=['a','b','c'].map(ch=>'crate-atlas.regions.v1.'+ch.repeat(64));
    const payload=JSON.stringify({region:'a'.repeat(800)});
    keys.slice(0,2).forEach((key,i)=>localStorage.setItem(key,'{"cacheSavedAt":'+(i+1)+','+payload.slice(1)));
    const old=localStorage.getItem(keys[0]);
    cache.read(localStorage,keys[0]);
    cache.save(localStorage,keys[2],payload,4200);
    const result=[localStorage.getItem(keys[0])===old,localStorage.getItem(keys[1])===null,!!localStorage.getItem(keys[2])];
    for(const key of keys)cache.remove(localStorage,key);
    return result;
   });
   assert.deepEqual(order,[true,true,true],'read-only access protects an older draft from eviction');
  }
  await page.locator('#regionToggle').click();
  await page.locator('#regionAdd').click();
  const saved=(text)=>page.waitForFunction(text=>document.querySelector('#regionSave').textContent.includes(text),text);
  await saved('已保存');
  if(process.env.SIM_EDITION!=='toy'){
   await page.locator('#editUndo').click();
   await page.waitForFunction(()=>!localStorage.getItem('crate-atlas.regions.v1.'+CrateMapViewer.state.data.metadata.sourceSha256));
   await page.locator('#editRedo').click();await saved('已保存');
   const {keys,url}=await page.evaluate(()=>{
    const state=CrateMapViewer.state,m=state.data.metadata,sha=m.sourceSha256;
    const keys=['crate-atlas.regions.v1.'+sha,'crate-simulation-v1:'+sha+':'+m.version,
     ['crate-atlas.formation-reserves.v1',sha,m.version,m.resourceFingerprint||''].join(':')];
    localStorage.setItem(keys[1],JSON.stringify({schema:1,map:{sha256:sha,version:m.version},objects:{},overlays:{},placements:[]}));
    localStorage.setItem(keys[2],JSON.stringify([{region:'r1',type:'MTNK',count:4}]));
    return {keys,url:state.prepared.url};
   });
   const snapshot=await page.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),keys);
   const second=await page.context().newPage();
   try{
    await second.goto(process.env.SIM_BASE+'maps.html?result='+encodeURIComponent(url));
    await second.waitForFunction(()=>window.CrateMapViewer?.simulation?.model&&!CrateMapViewer.state.busy);
    await second.locator('#regionToggle').click();
    await second.waitForFunction(keys=>keys.every(key=>Number(localStorage.getItem('crate-atlas.draft-access.v1:'+key))>0),keys);
    assert.deepEqual(await second.evaluate(keys=>keys.map(k=>localStorage.getItem(k)),keys),snapshot);
   }finally{await second.close();}
   await page.evaluate(keys=>keys.slice(1).forEach(key=>CrateMapEditCache.remove(localStorage,key)),keys);
  }
  const keys=await page.evaluate(()=>{
   const sha=CrateMapViewer.state.data.metadata.sourceSha256;
   const other='a'.repeat(64),region='crate-atlas.regions.v1.',plan='crate-simulation-v1:';
   const keys={current:region+sha,old:region+other,ownPlan:plan+sha+':ra2',otherRules:plan+sha+':directory',oldPlan:plan+other+':yr',pref:'other-app.preference'};
   for(const key of [keys.ownPlan,keys.otherRules,keys.oldPlan,keys.pref])localStorage.setItem(key,'retain');
   const initial=localStorage.getItem(keys.current).replace(/^\{"cacheSavedAt":\d+,/,'{');
   // Find the actual writable limit of this isolated origin in this browser.
   let low=0,high=65536;
   const fit=n=>{try{localStorage.setItem(keys.old,initial+' '.repeat(n));return true;}catch(e){if(e.name!=='QuotaExceededError')throw e;return false;}};
   while(fit(high)){low=high;high*=2;}
   while(high-low>1){const mid=Math.floor((low+high)/2);if(fit(mid))low=mid;else high=mid;}
   return keys;
  });
  await page.locator('#regionAdd').click();const full=process.env.SIM_EDITION!=='toy';
  await saved(full?'已保存':'存储限额');
  const download=page.waitForEvent('download');await page.locator('#regionBackup').click();
  const backup=JSON.parse(fs.readFileSync(await (await download).path(),'utf8'));
  const get=k=>page.evaluate(k=>localStorage.getItem(k),k);
  const cachedSelection=async()=>{const {cacheSavedAt,...selection}=JSON.parse(await get(keys.current));return selection;};
  if(full){
   assert.deepEqual(await cachedSelection(),backup.selection);
   assert.equal(await get(keys.old),null);
   await page.evaluate(k=>localStorage.setItem(k,'old region'),keys.old);
  }else assert.notDeepEqual(await cachedSelection(),backup.selection);
  await page.locator('.region-cleanup summary').click();
  async function choose(selector,accept,pattern){
   let question;page.once('dialog',async d=>{question=d.message();if(accept)await d.accept();else await d.dismiss();});
   await page.locator(selector).click();assert.match(question,pattern);
  }
  await choose('#regionCleanSaved',false,/1 份区域划分/);
  assert(await page.evaluate(k=>localStorage.getItem(k)!==null,keys.old));
  await choose('#regionCleanSaved',true,/1 份区域划分/);await saved('已保存');
  assert.equal(await get(keys.old),null);
  assert.deepEqual(await cachedSelection(),backup.selection);
  assert.equal(await get(keys.oldPlan),'retain');
  await choose('#regionCleanPlans',true,/1 份模拟方案/);
  assert.equal(await get(keys.oldPlan),null);
  for(const k of [keys.pref,keys.ownPlan,keys.otherRules])assert.equal(await get(k),'retain');
  await page.locator('#regionCleanPlans').click();
  assert.match(await page.locator('#regionActionStatus').innerText(),/没有其他地图/);
  await page.evaluate(()=>{
   const set=Storage.prototype.setItem;
   Storage.prototype.setItem=function(k,v){if(k.startsWith('crate-atlas.regions.v1.'))throw new DOMException('policy','SecurityError');return set.call(this,k,v);};
  });
  await page.locator('#regionAdd').click();await saved('禁止保存本站数据');
  assert.deepEqual(errors,[]);console.log('PASS',process.env.SIM_EDITION,'real quota; backup before cleanup; cancel; category and current-map protection; retry; storage permission denial');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
