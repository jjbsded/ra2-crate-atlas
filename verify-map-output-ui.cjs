/* Run against a disposable full installation. Checks real job and page lifetimes. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
 const base=process.env.SIM_BASE,output=process.env.SIM_OUTPUT;
 assert(base&&output,'Set SIM_BASE and SIM_OUTPUT to a disposable full installation.');
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const context=await browser.newContext({baseURL:base}),http=context.request;
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const dbFiles=()=>fs.existsSync(path.join(output,'incremental-probability'))?fs.readdirSync(path.join(output,'incremental-probability')).filter(n=>n.endsWith('.sqlite')):[];
 async function submit(route,options){
  const response=await http.post(route,options),start=await response.json();
  assert(response.ok(),JSON.stringify(start));
  if(start.url)return start;
  for(let i=0;i<480;i++){
   const job=await (await http.get('/api/maps/job/'+start.id)).json();
   assert(!job.error,job.error);
   if(job.done){assert(job.url);return {...job,id:start.id};}
   await wait(250);
  }
  throw Error('Timed out waiting for '+route);
 }
 async function open(url){
  const page=await context.newPage(),claim=page.waitForResponse(r=>r.url().endsWith('/api/maps/retain')&&r.request().postData()?.includes(url)&&r.ok());
  await page.goto('/maps.html?result='+encodeURIComponent(url));
  await page.waitForFunction(url=>window.CrateMapViewer?.state.prepared?.url===url&&!CrateMapViewer.state.busy,url,{timeout:90000});
  await claim;
  return page;
 }
 async function files(url){
  const response=await http.get(url);assert(response.ok());
  const {rendering}=await response.json();
  for(const file of ['search.bin','cells.csv','object-audit.json',rendering.image,rendering.objectImage].filter(Boolean)){
   const got=await http.get(new URL(file,new URL(url,base)).href);assert(got.ok(),file);
   assert.match(got.headers()['cache-control'],/no-store/);assert((await got.body()).length,file);
  }
 }
 try{
  assert.equal(dbFiles().length,0,'This test needs a clean edit cache');
  const first=(await submit('/api/maps/heck?version=yr')).url,a=await open(first);
  assert.equal((await submit('/api/maps/heck?version=yr')).url,first,'same report on second open');
  const fixture=fs.readFileSync(path.resolve('output/simulation-20261104/source.map'));
  const second=(await submit('/api/maps/analyze?version=yr&filename=source.map',{data:fixture})).url,b=await open(second);
  await files(first);await files(second);
  const report=await (await http.get(second)).json();
  const blank={schema:1,map:{sha256:report.metadata.sourceSha256,version:'yr'},objects:{},overlays:{},placements:[]};
  assert.equal((await submit('/api/maps/simulation',{data:{result:second,plan:blank}})).url,second);
  assert.equal(dbFiles().length,0);
  const release=a.waitForResponse(r=>r.url().endsWith('/api/maps/retain')&&r.request().postData()?.includes('"urls":[]')&&r.ok(),{timeout:5000}).catch(()=>null);
  await a.goto('about:blank');await release;await a.close();
  for(let i=0;i<150&&(await http.head(first)).ok();i++)await wait(500);
  assert.equal((await http.head(first)).status(),404);await files(second);
  const edited={...blank,objects:{'UNITS/0':'delete'}};
  const job=await submit('/api/maps/simulation',{data:{result:second,plan:edited}});
  await files(job.url);await files(second);
  assert(dbFiles().length>0,'an actual edit should checkpoint');
  assert((await http.get('/api/maps/preview/'+job.id+'/probability.json')).ok());
  const generated=fs.readdirSync(path.join(output,job.url.split('/')[2]));
  assert(!generated.some(name=>['probability.json.gz','IsoMapPack5.bin','OverlayPack.bin','loading-preview.jpg','render-audit.json'].includes(name)));
  const editedReport=await (await http.get(job.url)).json();assert.deepEqual(editedReport.metadata.simulationPlan.objects,edited.objects);
  await b.goto('about:blank');await b.close();
  console.log('PASS full installation: reuse, concurrent tabs, released results, compressed downloads, clean opens, edit-only snapshots and probability preview');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
