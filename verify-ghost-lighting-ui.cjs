/* A ghost keeps the same sprite as the pointer crosses land, water and heights. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage(),errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
   const url=new URL(r.url());if(!url.pathname.endsWith('/simulation-art'))return;
   requests.push(...(r.method()==='POST'?r.postDataJSON().items:[Object.fromEntries(url.searchParams)]));
  });
  await page.goto(process.env.SIM_BASE+'maps.html');
  await page.waitForFunction(()=>!!document.querySelector('#mapFile')?.onchange);
  if(process.env.SIM_EDITION==='toy')await page.waitForFunction(()=>window.CrateMapViewer?.simulation.model);
  else await page.locator('#version').selectOption('yr');
  const fixture=fs.readFileSync(process.env.SIM_FIXTURE,'utf8')+'\n[Lighting]\nAmbient=0.65\nLevel=0.04\n';
  await page.locator('#mapFile').setInputFiles({name:'ghost.map',mimeType:'application/octet-stream',buffer:Buffer.from(fixture)});
  await page.waitForFunction(()=>window.CrateMapViewer?.state.data?.metadata.filename==='ghost.map'&&CrateMapViewer.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:90000});
  await page.evaluate(()=>{
   const v=CrateMapViewer,c=v.state.cells.find(c=>c.usable),key=c.x+','+c.y;
   const ctx=document.createElement('canvas').getContext('2d'),first=new Map();
   window.probeGhosts=level=>{
    const lookup=new Map([[key,{...c,level,land:level%2?2:0,slope:0}]]);
    return ['E2','MTNK'].every(type=>{
     let seen;ctx.drawImage=image=>{seen=image;};
     v.simulation.drawFormationUnit(ctx,{type,x:c.x,y:c.y,named:true,category:type==='E2'?'INFANTRY':'UNITS'},{...v.state,lookup});
     if(!seen)return false;
     if(!first.has(type))first.set(type,seen);
     return first.get(type)===seen&&seen.width>1;
    });
   };
  });
  await page.waitForFunction(()=>probeGhosts(0),null,{timeout:60000});
  const initial=requests.length;
  assert(await page.evaluate(()=>[1,5,12,30,0].every(window.probeGhosts)));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(requests.length,initial,'Moving across elevations did not enqueue new native previews');
  assert(await page.evaluate(()=>[30,12,5,1].every(window.probeGhosts)));
  if(process.env.SIM_EDITION!=='toy')assert(requests.some(q=>q.neutral&&['E2','MTNK'].includes(q.kind||q.type)));
  assert.deepEqual(errors,[]);console.log('PASS same infantry and vehicle ghosts across land, water and five elevations');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
