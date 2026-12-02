/* Exercise the released viewer with native tank and aircraft models on a real map. */
'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const toy=process.env.SIM_EDITION==='toy',base=process.env.SIM_BASE;
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/terrain3d.js*',async route=>{
   const response=await route.fetch(),body=await response.text();
   await route.fulfill({response,body:body.replace('renderer.render(scene,camera);',
    'renderer.render(scene,camera);window.artQA={scene,camera,renderer,T,zoom,probabilityMode,wantedLabels,style:hasProbability?multiplierStyle():null,selected,activeLabels,worldPixel:(camera.top-camera.bottom)/heightPx};').replace('mesh.userData.voxel=true;','mesh.userData.voxel=true;mesh.userData.frame={image:imageMap.get(d.texture),d};')});
  });
  await page.goto(base+(toy?'index.html':'maps.html?result='+encodeURIComponent(process.env.SIM_RESULT)));
  await page.waitForFunction(()=>window.CrateMapViewer?.state.cells.length&&!CrateMapViewer.state.busy,null,{timeout:120000});
  if(toy){
   const source=fs.readFileSync('output/CrateAtlas-Windows-x64-Simulation-20261104/output/simulation-base-20261104/source.map');
   await page.evaluate(async data=>{
    const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'vehicle-test.yrm');
    await CrateMapViewer.loadResult(await CrateMapPlatform.upload(file,'yr',true),true);
   },source.toString('base64'));
  }
  async function open(scale){
   await page.evaluate(scale=>{const v=CrateMapViewer;v.state.scale=scale;v.focus(v.state.lookup.get('32,32'));},scale);
   await page.locator('#terrain3dOpen').click();
   await page.waitForFunction(()=>window.artQA?.scene.getObjectByName('mapObjects')?.getObjectsByProperty('isMesh',true).filter(m=>m.userData.voxel&&m.material.opacity===1).length>=3,null,{timeout:120000});
  }
  // The default 4x cutoff can leave only the selected cell on this fixture.
  await page.evaluate(()=>{
   const threshold=document.querySelector('#threshold');threshold.value='0';threshold.dispatchEvent(new Event('input'));
   const base=document.querySelector('#baselineValues');if(base&&!base.checked)base.click();
   const view=document.querySelector('#probabilityToggle');
   for(let i=0;i<6&&CrateMapViewer.mapOptions().probabilityMode!=='crate';i++)view.click();
  });
  await open(1.8);
  await page.waitForFunction(()=>artQA.activeLabels.size>1&&artQA.style.visible);
  const result=await page.evaluate(()=>{
   const {T,scene,renderer,activeLabels,style,worldPixel}=artQA,models=scene.getObjectByName('mapObjects').getObjectsByProperty('isMesh',true).filter(m=>m.userData.voxel);
   const mesh=models[0],geo=mesh.geometry;geo.computeBoundingBox();
   const stage=new T.Scene(),copy=mesh.clone(),target=new T.WebGLRenderTarget(128,128),cam=new T.OrthographicCamera(-1,1,1,-1,.01,80);
   stage.add(copy);copy.position.set(0,0,0);stage.background=new T.Color(0);const before=renderer.getRenderTarget(),views=[];let overlap;
   try{
    renderer.setRenderTarget(target);
    for(const yaw of [0,Math.PI/2]){
     cam.position.set(8*Math.sin(yaw),4,8*Math.cos(yaw));cam.lookAt(0,.15,0);
     renderer.render(stage,cam);const px=new Uint8Array(128*128*4);renderer.readRenderTargetPixels(target,0,0,128,128,px);views.push(px);
    }
    // Compare the game-angle mesh silhouette to the native frame in the same
    // pixel coordinates. This detects swapped axes and a reversed map facing.
    const {image,d}=mesh.userData.frame,ppu=30*Math.SQRT2;
    cam.left=cam.bottom=-64/ppu;cam.right=cam.top=64/ppu;cam.updateProjectionMatrix();
    cam.position.set(Math.sqrt(3/8)*10,5,Math.sqrt(3/8)*10);cam.lookAt(0,0,0);
    renderer.render(stage,cam);const pixels=new Uint8Array(128*128*4);renderer.readRenderTargetPixels(target,0,0,128,128,pixels);
    const ref=document.createElement('canvas');ref.width=ref.height=128;const ctx=ref.getContext('2d');
    ctx.drawImage(image,64+d.offset[0]-d.width/2,64+d.offset[1]-d.height/2);
    const original=ctx.getImageData(0,0,128,128).data;let both=0,either=0;
    for(let y=0;y<128;y++)for(let x=0;x<128;x++){
     const i=4*((127-y)*128+x),a=pixels[i]+pixels[i+1]+pixels[i+2]>0,b=original[4*(y*128+x)+3]>0;
     both+=Number(a&&b);either+=Number(a||b);
    }
    overlap=both/either;
   }finally{renderer.setRenderTarget(before);target.dispose();}
   let changed=0,visible=0;for(let i=0;i<views[0].length;i+=4){
    if(views[0][i]||views[0][i+1]||views[0][i+2])visible++;
    if(views[0][i]!==views[1][i]||views[0][i+1]!==views[1][i+1]||views[0][i+2]!==views[1][i+2])changed++;
   }
   const sprite=[...activeLabels.values()][0];
   return {models:models.map(m=>m.name),extent:geo.boundingBox.getSize(new T.Vector3()).toArray(),visible,changed,geometries:new Set(models.map(m=>m.geometry.uuid)).size,
    overlap,font:style.size,drawnSize:sprite.scale.y/worldPixel*48/sprite.material.map.image.height};
  });
  assert(result.overlap>.75);assert(result.geometries<result.models.length);assert(result.extent.every(v=>v>.05));assert(result.visible>100&&result.changed>100);assert(Math.abs(result.drawnSize-result.font)<.1);
  const shadows=await page.evaluate(()=>{
   const group=artQA.scene.getObjectByName('mapObjects'),meshes=group.getObjectsByProperty('isMesh',true);
   return meshes.filter(m=>m.material.userData.objectShadow).map(m=>({vertices:m.geometry.attributes.position.count,texture:!!m.material.map}));
  });
  assert(shadows.length&&shadows.every(s=>s.vertices>=4&&s.texture),'Native shadow masks must reach the GPU independently of the body');
  // A building carries its native half-opacity shadow inside its sprite.
  const plantId=await page.evaluate(()=>CrateMapViewer.state.data.rendering?.visualObjects?.find(o=>o.type==='GAPOWR')?.id||'GAPOWR');
  await page.waitForFunction(id=>artQA.scene.getObjectByName(id)||artQA.scene.getObjectByName('GAPOWR'),plantId);
  const coverage=await page.evaluate(id=>{
   const plant=artQA.scene.getObjectByName(id)||artQA.scene.getObjectByName('GAPOWR');
   const image=plant.material.map.image,canvas=document.createElement('canvas');
   canvas.width=image.width;canvas.height=image.height;const ctx=canvas.getContext('2d');
   ctx.drawImage(image,0,0);const bytes=ctx.getImageData(0,0,image.width,image.height).data;
   let shadow=0,body=0;for(let i=0;i<bytes.length;i+=4){
    if(bytes[i]+bytes[i+1]+bytes[i+2]===0&&bytes[i+3]===128)shadow++;
    if(bytes[i+3]===255)body++;
   }
   return {body,shadow};
  },plantId);
  assert(coverage.body>100&&coverage.shadow>20,JSON.stringify(coverage));
  await page.locator('#terrain3dCanvas').hover();
  await page.mouse.wheel(0,1600);
  await page.waitForFunction(()=>!artQA.style.visible&&artQA.activeLabels.size<=1);
  const small=await page.evaluate(()=>({cells:[...artQA.activeLabels.keys()],selected:artQA.selected&&artQA.selected.x+','+artQA.selected.y}));
  assert.deepEqual(small.cells,[small.selected]);
  for(let i=0;i<6&&await page.evaluate(()=>artQA.probabilityMode!=='price');i++){
   await page.locator('#probabilityToggle').click();await page.waitForTimeout(80);
  }
  await page.waitForFunction(()=>artQA.probabilityMode==='price'&&[...artQA.wantedLabels].some(([id,l])=>l.entry.sale!==undefined&&artQA.activeLabels.get(id)?.material.opacity===1));
  const price=await page.evaluate(()=>{
   const {wantedLabels,activeLabels,style,worldPixel,zoom}=artQA;
   const [id]=[...wantedLabels].find(([id,l])=>l.entry.sale!==undefined&&activeLabels.get(id)?.material.opacity===1),sprite=activeLabels.get(id);
   const o=CrateMapViewer.mapOptions(),pixelScale=CrateMapViewer.viewport.pixelRatio/devicePixelRatio;
   return {font:sprite.scale.y/worldPixel*48/sprite.material.map.image.height,
    expected:CrateProbability.labelSize(zoom/pixelScale,o.labelSize||12,o.paletteColors)*pixelScale,
    weight:style.weight,expectedWeight:o.labelWeight||400,pivot:sprite.center.toArray()};
  });
  assert(Math.abs(price.font-price.expected)<.01);assert.equal(price.weight,price.expectedWeight);assert.deepEqual(price.pivot,[.5,.5]);
  if(toy){
   await page.locator('#terrain3dClose').click();
   const baked=await page.evaluate(async()=>{
    const entry=(await CrateMapPlatform.catalog()).maps.find(e=>e.englishName==='The Alamo');
    await CrateMapViewer.loadResult(await CrateMapPlatform.official(entry.id,'yr',true),true);
    const r=CrateMapViewer.state.data,p=await CrateToyOriginal3D.patch(r,{x:86,y:46},{radius:1});
    return p.cells.find(c=>c.x===86&&c.y===46).decorations.filter(d=>d.voxel).map(d=>d.name);
   });
   assert(baked.length,'Baked official car should have a voxel model');
  }
  assert.deepEqual(errors,[]);console.log(toy?'Toy':'Full',JSON.stringify(result));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
