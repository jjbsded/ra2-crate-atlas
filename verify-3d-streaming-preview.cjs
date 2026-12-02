/* Sample the composited terrain at projected cell positions on actual WebGL frames. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');

function installProbe(){
 const results=window.previewResults={};
 let ground,lastPoints,edgePoints;
 window.inspectPreview=({ctx,camera,renderer,backdrop,point,texture,moving,fades,rotate,zoom,target,cutBottom})=>{
  window.probeCamera={moving,fades,rotate,zoom,focus:target.toArray()};
  const phase=window.previewPhase;
  if(!phase||!texture)return;
  const image=texture.image,r=ctx.data.rendering;
  if(ground!==image){
   ground=image;
   const pixels=image.getContext('2d').getImageData(0,0,image.width,image.height).data;
   lastPoints=[];edgePoints=[];
   for(const c of ctx.data.cells){
    for(const [dx,dy] of [[-1,0],[1,0],[0,-1],[0,1]]){
     if(ctx.lookup.has((c.x+dx)+','+(c.y+dy)))continue;
     const pos=point(c,(1+dx)/2,(1+dy)/2);pos.y=(pos.y+cutBottom)/2;
     edgePoints.push({pos,id:[c.x,c.y,dx,dy].join(',')});
    }
    if(![[-1,-1],[1,1],[-1,1],[1,-1]].every(([dx,dy])=>ctx.lookup.has((c.x+dx)+','+(c.y+dy))))continue;
    for(const [u,v] of [[.5,.5],[.24,.72]]){
     const pos=point(c,u,v),x=c.x+u-.5,y=c.y+v-.5;
     const ix=Math.floor((r.origin[0]+30*(x-y))*image.width/r.width);
     const iy=Math.floor((r.origin[1]+15*(x+y-c.level))*image.height/r.height);
     const i=4*(iy*image.width+ix);
     if(pixels[i+3]!==255)continue;
     lastPoints.push({pos,color:[pixels[i],pixels[i+1],pixels[i+2]]});
    }
   }
  }
  const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const rgba=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
  const bg=backdrop&&!backdrop.hidden&&backdrop.width===w&&backdrop.height===h?
   backdrop.getContext('2d').getImageData(0,0,w,h).data:null;
  let count=0,holes=0,dim=0,dark=0,recognizable=0;
  for(const {pos,color} of lastPoints){
   const p=pos.clone().project(camera);
   if(Math.abs(p.x)>.97||Math.abs(p.y)>.97||Math.abs(p.z)>1)continue;
   const x=Math.floor((1+p.x)*w/2),y=Math.floor((1+p.y)*h/2),i=(y*w+x)*4,j=((h-1-y)*w+x)*4;
   const a=rgba[i+3],base=bg?bg[j+3]/255:0,opacity=a+(255-a)*base;
   count++;if(opacity<8)holes++;if(opacity<245)dim++;
   const rgb=color.map((v,k)=>rgba[i+k]+(bg?bg[j+k]*(1-a/255)*base:0));
   if(Math.max(...rgb)<16&&Math.max(...color)>56)dark++;
   if(Math.max(...rgb.map((v,k)=>Math.abs(v-color[k])))<36)recognizable++;
  }
  if(phase==='edgeFine'||phase==='edgeCold'){
   const coverage=window[phase]={};
   for(const {pos,id} of edgePoints){
    const p=pos.clone().project(camera);if(Math.abs(p.x)>.9||Math.abs(p.y)>.9||Math.abs(p.z)>1)continue;
    const index=(Math.floor((1+p.y)*h/2)*w+Math.floor((1+p.x)*w/2))*4;
    coverage[id]=rgba[index+3];
   }
  }
  if(!count)return;
  const s=results[phase]??={frames:0,samples:0,holes:0,dim:0,dark:0,similar:0,worstPercent:0};
  s.frames++;s.samples+=count;s.holes+=holes;s.dim+=dim;s.dark+=dark;s.similar+=recognizable;
  s.worstPercent=Math.max(s.worstPercent,Math.round(1000*dim/count)/10);
 };
}

(async()=>{
 const toy=process.env.SIM_EDITION==='toy',base=process.env.SIM_BASE;
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  for(const folder of ['simulation-base-20261104','mod-compatibility-20261114','local-game-maps-20261114']){
   const page=await browser.newPage({viewport:{width:1200,height:800}}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.on('console',m=>{if(/Shader Error|WebGLProgram:.*Error/.test(m.text()))errors.push(m.text());});
   await page.addInitScript(installProbe);
   await page.route('**/terrain3d.js*',async route=>{
    const response=await route.fetch(),code=await response.text();
    const read='const {patch,owned,images:decoded}=await reading;',render='renderer.render(scene,camera);';
    assert(code.includes(render)&&code.includes(read));
    await route.fulfill({response,body:code.replace(read,read+'if(window.previewGate)await window.previewGate;').replace(render,render+
     'window.inspectPreview({ctx:context,camera,renderer,backdrop,point,texture:textures.groundPreview,cutBottom,moving:motionTime!==null,fades:fades.size,rotate,zoom,target});')});
   });
   await page.goto(base+(toy?'index.html?result=official-results/e09f4c92b4700d7adb61-yr/ore/result.json':'maps.html?result='+encodeURIComponent(process.env.SIM_RESULT)));
   await page.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
   if(toy||folder!=='simulation-base-20261104'){
    const src='output/CrateAtlas-Windows-x64-Simulation-20261104/output/'+folder+'/source.map';
    await page.evaluate(async ([encoded,toy,name])=>{
     const file=new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],name);
     const result=toy?await CrateMapPlatform.upload(file,'yr',true):
      await CrateLocalAPI.waitForMapJob(await CrateLocalAPI.json('/api/maps/analyze?'+new URLSearchParams({version:'yr',filename:name,minerals:1,lighting:1}),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file}));
     await CrateMapViewer.loadResult(result,true);
    },[fs.readFileSync(src).toString('base64'),toy,folder+'.yrm']);
   }
   await page.evaluate(()=>{
    const v=CrateMapViewer,cs=v.state.cells,ys=cs.map(c=>c.y),y0=Math.min(...ys),span=Math.max(...ys)-y0;
    window.probeSites=[.26,.73,.48,.94].map(f=>{
     const row=cs.filter(c=>c.y===Math.round(y0+span*f)).sort((a,b)=>a.x-b.x);return row[Math.floor(row.length/2)];
    });
    const edgeRow=cs.filter(c=>c.y===probeSites[3].y);probeSites[3]=edgeRow.reduce((a,b)=>a.x>b.x?a:b);
    v.state.scale=4;v.focus(probeSites[0]);v.draw();
    window.previewPhase='opening';window.previewGate=new Promise(r=>window.releasePreview=r);
   });
   await page.locator('#terrain3dOpen').click();
   const wait=fn=>page.waitForFunction(fn,null,{timeout:120000});
   await wait(()=>previewResults.opening?.frames>0);
   if(!process.env.PREVIEW_BASELINE){
    const inputs=page.locator('#cellFocusTuning input');
    assert(await page.locator('#cellFocusTuning').isHidden(),'focus tuning should stay closed in 3D');
    assert.deepEqual(await inputs.evaluateAll(nodes=>nodes.map(n=>Number(n.value))),[300,250,400,900,900,5]);
   }
   const jump=(phase,index)=>page.evaluate(([phase,index])=>{window.previewPhase=phase;CrateMapViewer.focus(probeSites[index],'ranking');},[phase,index]);
   const settle=()=>wait(()=>!probeCamera.moving);
   const detailed=()=>wait(()=>{const s=document.querySelector('#terrain3dStage').dataset;return s.readyChunks>0&&s.readyChunks===s.visibleChunks&&!probeCamera.moving&&!probeCamera.fades;});
   await jump('coldJump',1);await wait(()=>previewResults.coldJump?.frames>=2);await settle();
   await page.evaluate(()=>{window.previewPhase='coldRotate';probeCamera.rotate(.81);});
   await wait(()=>previewResults.coldRotate?.frames>=2);await settle();
   await page.evaluate(()=>{window.previewPhase='drag';});
   const canvas=page.locator('#terrain3dCanvas');
   await canvas.scrollIntoViewIfNeeded();
   const start=await canvas.evaluate(c=>{
    const b=c.getBoundingClientRect(),right=Math.min(b.right,innerWidth),bottom=Math.min(b.bottom,innerHeight);
    for(let y=Math.max(b.top,0)+12;y<bottom-55;y+=24)for(let x=Math.max(b.left,0)+12;x<right-120;x+=24){
     if(document.elementFromPoint(x,y)===c&&document.elementFromPoint(x+100,y+36)===c)return {x,y};
    }
    throw Error('No exposed canvas drag path');
   });
   const before=await page.evaluate(()=>({zoom:probeCamera.zoom,focus:probeCamera.focus}));
   await page.mouse.move(start.x,start.y);await page.mouse.down({button:'right'});
   await page.mouse.move(start.x+100,start.y+36,{steps:5});await page.mouse.up({button:'right'});
   await page.waitForFunction(pos=>probeCamera.focus.some((v,i)=>Math.abs(v-pos[i])>.1),before.focus);await settle();
   await page.evaluate(()=>{window.previewPhase='zoomOut';});
   await canvas.dispatchEvent('wheel',{deltaY:870});await page.waitForFunction(z=>probeCamera.zoom<z*.6,before.zoom);await settle();
   await jump('wideJump',0);await wait(()=>previewResults.wideJump?.frames>=2);await settle();
   await page.evaluate(()=>{window.previewPhase='zoomIn';});await canvas.dispatchEvent('wheel',{deltaY:-870});
   await page.waitForFunction(z=>Math.abs(probeCamera.zoom-z)<.01,before.zoom);await settle();
   await jump('coldReturn',1);await wait(()=>previewResults.coldReturn?.frames>=2);await settle();
   await page.evaluate(()=>{window.previewPhase='firstDetail';window.releasePreview();});
   await detailed();
   await jump('newDetail',0);await wait(()=>previewResults.newDetail?.frames>=1);await detailed();
   await jump('revisit',1);await wait(()=>previewResults.revisit?.frames>=1);await detailed();
   for(const i of [0,2,1,0,1]){
    await jump('rapidReverse',i);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   }
   await detailed();
   await page.evaluate(()=>{window.previewGate=new Promise(r=>window.releasePreview=r);});
   await jump('edgeCold',3);await wait(()=>previewResults.edgeCold?.frames>=2);await settle();
   await page.evaluate(()=>{window.previewPhase='edgeFine';window.releasePreview();});await wait(()=>window.edgeFine);await detailed();
   const edge=await page.evaluate(()=>Object.entries(window.edgeFine).filter(([,a])=>a===255).map(([id])=>window.edgeCold[id]));
   console.log(process.env.SIM_EDITION,folder,'edge side samples',edge.length,'holes',edge.filter(v=>v<8).length);
   const res=await page.evaluate(()=>window.previewResults);
   console.log(process.env.SIM_EDITION,folder,JSON.stringify(res));await page.close();
   assert.deepEqual(errors,[]);
   if(!process.env.PREVIEW_BASELINE){
    for(const [phase,s] of Object.entries(res)){
     assert(s.samples>0&&s.holes===0&&s.worstPercent<1,phase+' '+JSON.stringify(s));
    }
    assert(edge.length&&edge.every(a=>a>=245),'cold terrain should cover the visible map cut faces');
    assert(res.coldJump.similar/res.coldJump.samples>.5,'cold terrain should resemble the 2D image');
   }
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
