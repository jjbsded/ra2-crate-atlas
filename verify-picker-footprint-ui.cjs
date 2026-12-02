/* Use the stock xmp18s3.map, which contains rocks and both bridge orientations. */
'use strict';
const assert=require('node:assert/strict'),path=require('node:path'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const p=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(process.env.SIM_BASE+'maps.html');
  await p.waitForFunction(()=>!!document.querySelector('#mapFile')?.onchange);
  if(process.env.SIM_EDITION==='toy')await p.waitForFunction(()=>window.CrateMapViewer?.simulation.model);
  await p.locator('#version').selectOption('yr');
  const fixture=process.env.SIM_FIXTURE||'output/bridge-verification/yr-mp18s3/source.map';
  await p.locator('#mapFile').setInputFiles(fixture);
  await p.waitForFunction(name=>window.CrateMapViewer?.state.data?.metadata.filename===name&&CrateMapViewer.simulation.model&&!CrateMapViewer.state.busy,path.basename(fixture),{timeout:120000});
  await p.locator('#viewMode').click();
  const canvas=p.locator('#map');await canvas.scrollIntoViewIfNeeded();await canvas.focus();
  const fixtures=await p.evaluate(()=>{
   const v=CrateMapViewer,s=v.state,m=v.simulation.model,layout=m.current();
   const good=k=>{const c=s.lookup.get(k);return c?.cameraCoverage===1&&c.surfaceVisibility===1&&!c.slope&&!layout.occupants.get(k)?.length;};
   const result=[];
   for(const [kind,axis] of [['low','x'],['high','x'],['high','y']]){
    const span=m.bridges.find(b=>b.kind===kind&&(kind==='low'||b.axis===axis)&&b.cells.every(good));
    const o=m.overlayAt(span.x,span.y,layout);result.push({type:o.type,keys:span.cells,high:kind==='high'});
   }
   const building=layout.objects.find(o=>o.category==='STRUCTURES'&&o.footprint.length>1&&s.lookup.get(o.x+','+o.y)?.cameraCoverage===1);
   result.push({type:building.type,keys:building.footprint.map(([dx,dy])=>(building.x+dx)+','+(building.y+dy))});
   const rock=s.cells.find(c=>good(c.x+','+c.y)&&/^[ST]ROCK/.test(c.overlayName));
   result.push({type:rock.overlayName,keys:[rock.x+','+rock.y]});return result;
  });
  // Observe the final overlay paths on the actual map canvas after a pointer event.
  await p.evaluate(()=>{
   const ctx=document.getElementById('map').getContext('2d'),path=CrateOccupancyOverlay.path,stroke=ctx.stroke;
   let last=[],active=null;
   CrateOccupancyOverlay.path=function(c,rings,...rest){if(c===ctx)last=rings;return path.call(this,c,rings,...rest);};
   ctx.stroke=function(...args){
    if(active&&this.strokeStyle==='#72e1ff')active.tiles.push(...last);
    if(active&&this.strokeStyle.replace(/\s/g,'')==='rgba(114,225,255,0.8)')active.faces=active.lines.slice();
    return stroke.apply(this,args);
   };
   for(const name of ['beginPath','moveTo','lineTo']){
    const orig=ctx[name];ctx[name]=function(...args){if(active){if(name==='beginPath')active.lines=[];else active.lines.push([name,...args]);}return orig.apply(this,args);};
   }
   window.capturePick=()=>{active={tiles:[],faces:[],lines:[]};CrateMapViewer.draw();const value=active;active=null;return {tiles:value.tiles,faces:value.faces};};
  });
  await p.keyboard.down('t');
  for(const item of fixtures){
   const aim=await p.evaluate(({keys,high})=>{
    const v=CrateMapViewer,s=v.state,c=s.lookup.get(keys.at(-1)),lift=high?60:0;
    s.scale=1;s.x=v.area.x+v.area.w/2-c.px;s.y=v.area.y+v.area.h/2-c.py+lift;v.draw();
    const b=document.getElementById('map').getBoundingClientRect(),k=Math.min(b.width/v.viewport.width,b.height/v.viewport.height);
    return {x:b.x+(b.width-v.viewport.width*k)/2+(s.x+c.px)*k,y:b.y+(b.height-v.viewport.height*k)/2+(s.y+c.py-lift)*k};
   },item);
   await p.mouse.move(aim.x,aim.y);
   await p.waitForFunction(t=>document.querySelector('#simulationCursorMode .cursor-mode-label')?.textContent.includes(t),item.type,{timeout:6000});
   const actual=await p.evaluate(()=>capturePick());assert.equal(actual.tiles.length,item.keys.length,item.type);
   if(item.high){
    const expected=await p.evaluate(keys=>{
     const s=CrateMapViewer.state,members=new Set(keys),lines=[];
     for(const key of keys){
      const c=s.lookup.get(key),x=s.x+c.px,y=s.y+c.py;
      const add=(a,b)=>lines.push(['moveTo',a[0],a[1]-60],['lineTo',...a],['lineTo',...b],['lineTo',b[0],b[1]-60]);
      if(!members.has((c.x+1)+','+c.y))add([x+30,y],[x,y+15]);
      if(!members.has(c.x+','+(c.y+1)))add([x,y+15],[x-30,y]);
     }return lines;
    },item.keys);
    assert.deepEqual(actual.faces,expected,'Only the exposed front sides link the deck to the ground');
   }else assert.equal(actual.faces.length,0);
  }
  const rock=fixtures.at(-1);await p.mouse.down();await p.mouse.up();await p.keyboard.up('t');
  assert.equal(await p.locator('#simulationTool').inputValue(),'place');
  assert((await p.locator('#simulationObject option:checked').textContent()).includes(rock.type+':'));
  assert.equal((await p.evaluate(()=>capturePick())).tiles.length,0,'Leaving the eyedropper clears its overlay');
  assert.deepEqual(errors,[]);console.log('PASS native rock sampling, building footprints, complete low/high bridge spans and front-only connections in both orientations');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
