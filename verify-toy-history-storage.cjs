'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require('playwright');
const base=new URL(process.env.CRATE_TOY_TEST_URL||'http://127.0.0.1:8782/');
const fixture=path.join(__dirname,'output/toy-live-qa/fixtures/flat-ore/source.map');
const ready=page=>page.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy,null,{timeout:60000});

(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true,ignoreDefaultArgs:['--disable-back-forward-cache']});
 async function check(name,run){
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try{await run(page);assert.deepEqual(errors,[]);console.log('PASS',name);}
  catch(error){console.error('FAIL',name,error.message,errors);process.exitCode=1;}
  finally{await page.close();}
 }
 try{
  await check('restricted session storage, default and expired local URL',async page=>{
   await page.addInitScript(()=>Object.defineProperty(window,'sessionStorage',{get(){throw new DOMException('Storage denied','SecurityError');}}));
   await page.goto(new URL('maps.html',base).href);await ready(page);
   const name=await page.evaluate(()=>CrateMapViewer.state.data.metadata.filename);
   const hint=page.getByText(/请重新选择上次的地图|Reselect your previous map/);
   assert.equal(await hint.count(),0);
   await page.goto(new URL('maps.html?result=live-results/expired/ore/result.json',base).href);
   await page.waitForFunction(()=>window.CrateMapViewer&&!CrateMapViewer.state.busy,null,{timeout:60000});
   assert.equal(await page.evaluate(()=>CrateMapViewer.state.data?.metadata.filename),name);
   assert.equal(await hint.count(),1);
   await page.locator('#mapFile').setInputFiles(fixture);
   await page.waitForFunction(()=>CrateMapViewer.state.data?.metadata.filename==='source.map'&&!CrateMapViewer.state.busy);
   assert.equal(await hint.count(),0);
  });
  await check('first disk save after memory-only analysis, partial update and eviction',async page=>{
   await page.goto(new URL('about.html',base).href);
   for(const file of ['finite-retry.js','static-codec.js','live/solver.js','live/incremental.js'])await page.addScriptTag({url:new URL(file,base).href});
   const fullHeaderReads=await page.evaluate(async()=>{
    const api=CrateIncrementalProbability,db=await api.open(),n=24,grid=new Uint8Array(512**2),statuses=grid.slice();
    let reads=0;const getAll=IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll=function(...args){if(this.name==='states')reads++;return getAll.apply(this,args);};
    try{
     const value=new api.Store(n,grid,statuses,new Uint32Array(n*n));
     const verify=async key=>{const restored=await api.restore(db,key);if(restored?.revision!==value.revision||!restored||!restored.export().every((x,i)=>x===value.export()[i]))throw Error('Disk cache differs from memory');};
     await api.save(db,'recovery',value,[]);await verify('recovery');
     const revision=value.revision,put=IDBObjectStore.prototype.put;
     try{
      IDBObjectStore.prototype.put=function(...args){
       const request=put.apply(this,args);
       if(this.name==='states')request.addEventListener('success',()=>this.transaction.abort(),{once:true});
       return request;
      };
      let aborted=false;try{await api.save(db,'recovery',value,[]);}catch{aborted=true;}
      if(!aborted||value.revision!==revision)throw Error('Aborted write published a new revision');
     }finally{IDBObjectStore.prototype.put=put;}
     await verify('recovery');
     grid[513]=5;statuses[513]=1;const {changedRows}=value.update(grid,statuses);
     await api.save(db,'recovery',value,changedRows);await verify('recovery');
     const normalReads=reads;
     for(let i=0;i<5;i++)await api.save(db,'other-'+i,value,null);
     if(await api.restore(db,'recovery'))throw Error('Expected eviction');
     await api.save(db,'recovery',value,[]);await verify('recovery');
     return normalReads;
    }finally{IDBObjectStore.prototype.getAll=getAll;db.close();}
   });
   assert.equal(fullHeaderReads,0);
  });
  await check('imported report and search survive a cached page transition',async page=>{
   await page.addInitScript(()=>addEventListener('pageshow',event=>{window.__restoredFromCache=event.persisted;}));
   await page.goto(new URL('maps.html',base).href);await ready(page);
   await page.locator('#mapFile').setInputFiles(fixture);
   await page.waitForFunction(()=>CrateMapViewer.state.data?.metadata.filename==='source.map'&&!CrateMapViewer.state.busy,null,{timeout:90000});
   const url=await page.evaluate(()=>CrateMapViewer.state.prepared.url);
   const read=()=>page.evaluate(async url=>{
    const [data,search]=await Promise.all([CrateMapPlatform.readJSON(url),CrateMapPlatform.readBinary(url.replace(/result\.json$/,'search.bin'))]);
    return {sha:data.metadata.sourceSha256,bytes:search.byteLength};
   },url);
   const before=await read();assert(before.sha&&before.bytes>0);
   await page.goto(new URL('about.html',base).href);await page.evaluate(()=>history.back());
   await page.waitForURL(url=>url.pathname.endsWith('/maps.html'),{waitUntil:'commit'});
   await page.waitForFunction(()=>typeof window.__restoredFromCache==='boolean');
   const native=await page.evaluate(()=>window.__restoredFromCache===true);
   if(!native){
    await ready(page);await page.locator('#mapFile').setInputFiles(fixture);
    await page.waitForFunction(()=>CrateMapViewer.state.data?.metadata.filename==='source.map'&&!CrateMapViewer.state.busy,null,{timeout:90000});
    await page.evaluate(()=>{for(const type of ['pagehide','pageshow'])dispatchEvent(new PageTransitionEvent(type,{persisted:true}));});
   }
   console.log('history restoration:',native?'native browser cache':'persisted transition events');assert.deepEqual(await read(),before);
   await page.evaluate(()=>dispatchEvent(new PageTransitionEvent('pagehide',{persisted:false})));
   await assert.rejects(read(),/Select the local map again|origin records unavailable/);
  });
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
