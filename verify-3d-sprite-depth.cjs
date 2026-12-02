/* Exercise the actual uploaded drill sprite and shader at several camera angles. */
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.text().includes('Shader Error'))errors.push(m.text());});
  await page.route('**/terrain3d.js*',async route=>{
   const response=await route.fetch(),body=await response.text();
   await route.fulfill({response,body:body.replace('renderer.render(scene,camera);','renderer.render(scene,camera);window.rendered3D={scene,camera,renderer,T};')
    .replace("sprite.name=d.name||'';","sprite.name=d.name||'';sprite.userData.fixture={x:c.x,y:c.y,mapCenter:center,draw:d};")});
  });
  const toy=process.env.SIM_EDITION==='toy';
  await page.goto(process.env.SIM_BASE+(toy?'index.html':'maps.html?result='+encodeURIComponent(process.env.SIM_RESULT)));
  await page.waitForFunction(()=>window.CrateMapViewer?.state.cells.length&&!CrateMapViewer.state.busy,null,{timeout:120000});
  if(toy)await page.evaluate(async()=>{
   const catalog=await CrateMapPlatform.catalog(),entry=catalog.maps.find(e=>e.englishName==='The Alamo');
   await CrateMapViewer.loadResult(await CrateMapPlatform.official(entry.id,'yr',true),true);
  });
  const drill=await page.evaluate(()=>{
   const v=CrateMapViewer,c=v.state.cells.find(c=>/^TIBTRE/.test(c.terrain));if(!c)return null;
   v.state.scale=1.4;v.focus(c);return c.terrain;
  });
  assert(drill,'Test map must include an ore drill');
  await page.locator('#terrain3dOpen').click();
  await page.waitForFunction(name=>window.rendered3D?.scene.getObjectByName(name)?.material.opacity===1,drill,{timeout:90000});
  const counts=await page.evaluate(name=>{
   const {scene,T,renderer}=rendered3D,s=scene.getObjectByName(name).clone();
   const model=new T.Scene();model.background=new T.Color(0);model.add(s);s.position.set(0,.02,0);
   const target=new T.WebGLRenderTarget(256,256),pixels=new Uint8Array(256*256*4);
   const ground=new T.Mesh(new T.PlaneGeometry(30,30),new T.MeshBasicMaterial({color:0}));
   ground.rotation.x=-Math.PI/2;model.add(ground);
   const cam=new T.OrthographicCamera(-3,3,3,-3,.1,80),before=renderer.getRenderTarget(),counts=[];
   function count(){
    renderer.render(model,cam);renderer.readRenderTargetPixels(target,0,0,256,256,pixels);
    let visible=0;for(let i=0;i<pixels.length;i+=4)if(Math.max(pixels[i],pixels[i+1],pixels[i+2])>8)visible++;
    return visible;
   }
   try{
    renderer.setRenderTarget(target);
    for(const [pitch,yaw] of [[20,20],[30,45],[60,140]]){
     const a=pitch*Math.PI/180,b=yaw*Math.PI/180;
     cam.position.set(Math.cos(a)*Math.sin(b)*20,Math.sin(a)*20,Math.cos(a)*Math.cos(b)*20);cam.lookAt(0,0,0);
     ground.position.set(0,0,0);ground.material.color.set(0);ground.material.transparent=false;ground.material.depthWrite=true;
     ground.visible=false;const isolated=count();ground.visible=true;
     ground.position.y=0;const same=count();ground.position.y=-.1;const below=count();
     ground.position.y=.4;const raised=count();
     // The batch centre is near the camera, but the coloured surface under the drill is behind it.
     ground.position.set(4*Math.sin(b),-.1,4*Math.cos(b));ground.material.color.set(0xc72572);count();
     const reference=pixels.slice();
     function changedPixels(){
      count();let changed=0;
      for(let i=0;i<pixels.length;i+=4)if(reference[i]!==pixels[i]||reference[i+1]!==pixels[i+1]||reference[i+2]!==pixels[i+2])changed++;
      return changed;
     }
     ground.material.transparent=true;ground.material.depthWrite=false;
     const tinted=changedPixels(),priority=s.renderOrder;
     s.renderOrder=ground.renderOrder;const centroidOnly=changedPixels();s.renderOrder=priority;
     counts.push({pitch,yaw,isolated,same,below,raised,tinted,centroidOnly});
    }
   }finally{renderer.setRenderTarget(before);target.dispose();ground.geometry.dispose();ground.material.dispose();}
   return counts;
  },drill);
  for(const r of counts){
   assert(r.isolated>100);assert.equal(r.same,r.isolated,JSON.stringify(r));
   assert.equal(r.tinted,0,'Ground tint covered a foreground drill: '+JSON.stringify(r));
   assert(r.centroidOnly>100,'Fixture must expose the old transparent sort');
   assert.equal(r.below,r.isolated,JSON.stringify(r));assert(r.raised<r.isolated,JSON.stringify(r));
  }
  const building=await page.evaluate(toy=>{
   const v=CrateMapViewer,r=v.state.data.rendering;
   let b={x:26,y:26,w:2,h:2,name:'CAOILD'};
   if(toy){
    const i=r.simplified.objects.findIndex((o,i)=>r.visualObjects[i].category==='STRUCTURES'&&o[4]!==o[5]&&o[4]*o[5]>1);
    const [x,y,,,w,h]=r.simplified.objects[i];b={x,y,w,h,name:r.visualObjects[i].type};
   }
   v.focus(v.state.lookup.get(b.x+','+b.y));return b;
  },toy);
  await page.waitForFunction(b=>rendered3D.scene.getObjectByName('mapObjects').children.some(g=>
   g.children.some(s=>s.userData.fixture?.x===b.x&&s.userData.fixture.y===b.y&&s.material.opacity===1)),building,{timeout:90000});
  const error=await page.evaluate(b=>{
   const {T,scene}=rendered3D,group=scene.getObjectByName('mapObjects');
   const sprite=group.children.flatMap(g=>g.children).find(s=>s.userData.fixture.x===b.x&&s.userData.fixture.y===b.y);
   const {mapCenter,draw}=sprite.userData.fixture;
   const base=new T.Vector3(b.x-mapCenter[0]+(b.w-1)/2,sprite.position.y,b.y-mapCenter[1]+(b.h-1)/2);
   // Where the 2D native frame places the pixel at the middle of the footprint.
   const u=b.w/2-draw.anchor.u,v=b.h/2-draw.anchor.v;
   const texX=.5+(30*(u-v)-draw.offset[0])/draw.width,texY=.5+(draw.offset[1]-15*(u+v))/draw.height;
   let worst=0;
   for(const yaw of [45,135,225,315]){
    const cam=new T.OrthographicCamera(-5,5,5,-5,.1,100),a=yaw*Math.PI/180;
    cam.position.copy(base).add(new T.Vector3(15*Math.sin(a),9,15*Math.cos(a)));cam.lookAt(base);cam.updateMatrixWorld();
    const p=sprite.position.clone().project(cam),q=base.clone().project(cam);
    worst=Math.max(worst,Math.hypot((p.x-q.x)*5+(texX-sprite.center.x)*sprite.scale.x,(p.y-q.y)*5+(texY-sprite.center.y)*sprite.scale.y));
   }
   return worst;
  },building);
  assert(error<1e-6,building.name+' base drifted by '+error+' cells');
  console.log('PASS footprint anchor',building,'max projected drift (cells)',error);
  if(toy)await page.evaluate(()=>{
   const v=CrateMapViewer,scene=CrateToyOriginal.get(v.state.data),[x,y]=scene.data.objects.find(o=>o[5]?.length);
   v.focus(v.state.lookup.get(x+','+y));
  });
  await page.waitForFunction(()=>window.rendered3D.scene.getObjectByName('mapObjects').children.some(g=>g.children.length),null,{timeout:90000});
  await page.evaluate(()=>{const e=document.querySelector('#unitDisplay');e.value='occupied';e.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.waitForFunction(()=>!rendered3D.scene.getObjectByName('mapObjects').visible);
  await page.evaluate(()=>{const e=document.querySelector('#unitDisplay');e.value=[...e.options].find(o=>o.value.startsWith('translucent')).value;e.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.waitForFunction(()=>{const g=rendered3D.scene.getObjectByName('mapObjects');return g.visible&&g.children.some(c=>c.children.some(s=>s.material.opacity===.5));});
  if(toy){
   await page.evaluate(()=>{
    const v=CrateMapViewer,p=CratePlayerStarts.positions(v.state)[0];
    const el=document.querySelector('#players');el.checked=true;el.dispatchEvent(new Event('change',{bubbles:true}));
    const layer=document.querySelector('#terrain3dAnnotations').getContext('2d');
    const clear=layer.clearRect.bind(layer);
    layer.clearRect=(...args)=>{window.player3D=[];window.playerFrames=(window.playerFrames||0)+1;clear(...args);};
    const draw=CratePlayerStarts.draw;CratePlayerStarts.draw=function(ctx,...args){
     const markers=draw(ctx,...args);if(ctx.canvas.id==='terrain3dAnnotations'){
      window.player3D=markers.map(m=>m.p.number);
     }return markers;
    };v.focus(v.state.lookup.get(p.x+','+p.y));
   });
   await page.waitForFunction(()=>window.player3D?.length);
   await page.evaluate(()=>{
    window.beforeHide=window.playerFrames;const e=document.querySelector('#players');e.checked=false;e.dispatchEvent(new Event('change',{bubbles:true}));
   });
   await page.waitForFunction(()=>window.playerFrames>window.beforeHide&&window.player3D?.length===0);
   assert.deepEqual(await page.evaluate(()=>player3D),[]);
   await page.locator('#terrain3dClose').click();
   // Import the same scenario as a local file to exercise Toy's live compositor.
   const liveCenter=await page.evaluate(async b=>{
    const platform=CrateMapPlatform,entry=(await platform.catalog()).maps.find(e=>e.englishName==='The Alamo');
    const response=await fetch('live/official/'+entry.variants.yr.inputSha256+'.map.gz');
    const bytes=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const path=await platform.upload(new File([bytes],'anchor-check.yrm'),'yr',true);
    await CrateMapViewer.loadResult(path,true);
    const report=CrateMapViewer.state.data,r=report.rendering;
    const i=r.simplified.objects.findIndex(o=>o[0]===b.x&&o[1]===b.y);
    const patch=await CrateLiveArtwork.patch(report,{x:b.x,y:b.y},{radius:1});
    return patch.cells.find(c=>c.x===b.x&&c.y===b.y).decorations.find(d=>d.name===r.visualObjects[i].id)?.foundationCenter;
   },building);
   assert.deepEqual(liveCenter,[building.w/2,building.h/2],'Local Toy map uses the same foundation as the official map');
  }
  assert.deepEqual(errors,[]);console.log(toy?'Toy':'Full',drill,counts);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
