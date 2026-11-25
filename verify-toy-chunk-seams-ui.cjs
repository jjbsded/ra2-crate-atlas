/* Fractional zoom/DPI must match one continuous native image, including alpha. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{chromium}=require('playwright');
const base=process.env.SIM_BASE||'http://127.0.0.1:8789/toy/crate-atlas/',out=path.resolve('output/toy-seams-qa'),baseline=process.env.SEAM_BASELINE==='1';
(async()=>{fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1700,height:1200}}),errors=[];p.on('pageerror',e=>errors.push(e.stack));await p.goto(base+'about.html');
 for(const url of ['map-artwork.js','live/mixed-painter.js','live/raster.js','original-artwork.js'])await p.addScriptTag({url});
 const result=await p.evaluate(async()=>{
  const make=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;},image=make(1536,1536),ink=image.getContext('2d');
  ink.fillStyle='#e7f2f7';ink.fillRect(0,0,1536,1536);ink.fillStyle='#497892';for(let i=0;i<1536;i+=37)ink.fillRect(i,0,11,1536);
  ink.clearRect(480,570,80,50);ink.fillStyle='#f39c5080';ink.fillRect(1000,900,70,130);
  const reports=[];
  for(const mixed of [false,true]){
   const scene={data:{size:[16000,16000],assets:[[0,0,0,1536,1536]]},images:[image],commands:[{id:0,x:0,y:0,terrain:true,receiver:true,level:0}],layers:[[0],[0]]};
   if(mixed)scene.paint=CrateLivePainter.create(scene);
   const source=CrateToyOriginal.makeSource(scene,0),continuous=make(1536,1536),native=continuous.getContext('2d');
   if(mixed)scene.paint(native,[0],scene.layers[0]);else native.drawImage(image,0,0);
   for(const dpi of [1,1.5,2])for(const scale of [.47,.8,1,1.3])for(const alpha of [1,.5]){
    const a=make(1100*dpi,900*dpi),b=make(a.width,a.height),ac=a.getContext('2d'),bc=b.getContext('2d'),sx=150,sy=200,sw=1100,sh=850,dx=12.37,dy=10.63,dw=sw*scale,dh=sh*scale;
    for(const c of [ac,bc]){c.fillStyle='#101c25';c.fillRect(0,0,c.canvas.width,c.canvas.height);c.scale(dpi,dpi);c.globalAlpha=alpha;c.imageSmoothingEnabled=dpi*scale<1;}
    source.draw(ac,sx,sy,sw,sh,dx,dy,dw,dh);bc.save();bc.beginPath();bc.rect(dx,dy,dw,dh);bc.clip();bc.drawImage(continuous,dx-sx*scale,dy-sy*scale,1536*scale,1536*scale);bc.restore();
    const aa=ac.getImageData(0,0,a.width,a.height).data,bb=bc.getImageData(0,0,b.width,b.height).data;let maximum=0,differences=0;
    const left=Math.ceil(dx*dpi)+3,top=Math.ceil(dy*dpi)+3,right=Math.min(a.width,Math.floor((dx+dw)*dpi)-3),bottom=Math.min(a.height,Math.floor((dy+dh)*dpi)-3);
    for(let y=top;y<bottom;y++)for(let x=left;x<right;x++)for(let k=0;k<4;k++){const n=(y*a.width+x)*4+k,d=Math.abs(aa[n]-bb[n]);maximum=Math.max(maximum,d);if(d>2)differences++;}
    reports.push({mixed,dpi,scale,alpha,maximum,differences});a.width=b.width=1;
   }
   continuous.width=1;
  }
  CrateLiveRaster.dispose();return reports;
 });
 fs.writeFileSync(path.join(out,baseline?'synthetic-before.json':'synthetic-after.json'),JSON.stringify(result,null,2));
 if(!baseline)assert(result.every(r=>r.differences===0),JSON.stringify(result.filter(r=>r.differences)));
 assert.deepEqual(errors,[]);console.log(baseline?'BASELINE':'PASS',result.length,'fractional zoom/DPI/alpha views; peak error',Math.max(...result.map(r=>r.maximum)),'changed channels',result.reduce((n,r)=>n+r.differences,0));
 if(!baseline){
  await p.goto(base+'maps.html');await p.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy);
  await p.evaluate(async()=>{const catalog=await CrateMapPlatform.catalog(),map=catalog.maps.find(m=>m.englishName==='Bering Strait'&&m.variants.yr?.reports?.ore);await CrateMapViewer.loadResult(map.variants.yr.reports.ore);});
  const stock=await p.evaluate(()=>{
   const data=CrateMapViewer.state.data,scene=CrateToyOriginal.get(data),layer=data.rendering.original.layout==='ore'?3:1,source=CrateToyOriginal.makeSource(scene,layer),[w,h]=scene.data.size;
   const sx=Math.round(w/2/512)*512-410,sy=Math.round(h/2/512)*512-275,sw=1024,sh=768,padding=4,continuous=document.createElement('canvas');continuous.width=sw+2*padding;continuous.height=sh+2*padding;
   const native=continuous.getContext('2d');native.translate(padding-sx,padding-sy);
   for(const i of scene.layers[layer]){const c=scene.commands[i],a=scene.data.assets[c.id];if(c.x+a[3]<sx-padding||c.y+a[4]<sy-padding||c.x>sx+sw+padding||c.y>sy+sh+padding)continue;native.drawImage(scene.images[a[0]],a[1],a[2],a[3],a[4],c.x,c.y,a[3],a[4]);}
   const cases=[];let screenshot;
   for(const dpi of [1,1.5,2])for(const scale of [.71,1.13]){
    const a=document.createElement('canvas'),b=document.createElement('canvas');a.width=b.width=Math.ceil((sw*scale+30)*dpi);a.height=b.height=Math.ceil((sh*scale+30)*dpi);
    const ac=a.getContext('2d'),bc=b.getContext('2d');for(const ctx of[ac,bc]){ctx.fillStyle='#101c25';ctx.fillRect(0,0,a.width,a.height);ctx.scale(dpi,dpi);ctx.imageSmoothingEnabled=dpi*scale<1;}
    const dw=sw*scale,dh=sh*scale;source.draw(ac,sx,sy,sw,sh,12.37,10.63,dw,dh);bc.save();bc.beginPath();bc.rect(12.37,10.63,dw,dh);bc.clip();bc.translate(12.37-sx*dw/sw,10.63-sy*dh/sh);bc.scale(dw/sw,dh/sh);bc.drawImage(continuous,sx-padding,sy-padding);bc.restore();
    const aa=ac.getImageData(0,0,a.width,a.height).data,bb=bc.getImageData(0,0,b.width,b.height).data,ax=dw/sw*dpi,ay=dh/sh*dpi,tx=(12.37-sx*dw/sw)*dpi,ty=(10.63-sy*dh/sh)*dpi;let maximum=0,differences=0,samplerTies=0;
    for(let y=Math.ceil(10.63*dpi)+3;y<Math.floor((10.63+sh*scale)*dpi)-3;y++)for(let x=Math.ceil(12.37*dpi)+3;x<Math.floor((12.37+sw*scale)*dpi)-3;x++){
     // Nearest sampling exactly between two source pixels can select either
     // neighbor after GPU float rounding for different texture sizes/origins.
     // The flat-color/alpha suite above checks every boundary without this
     // exception; stock texture comparison excludes only exact sampler ties.
     const rx=(x+.5-tx)/ax,ry=(y+.5-ty)/ay;if(ax>=1&&(Math.abs(rx-Math.round(rx))<1e-7||Math.abs(ry-Math.round(ry))<1e-7)){samplerTies++;continue;}
     for(let k=0;k<4;k++){const n=(y*a.width+x)*4+k,d=Math.abs(aa[n]-bb[n]);maximum=Math.max(maximum,d);if(d>2)differences++;}
    }
    cases.push({dpi,scale,maximum,differences,samplerTies});if(dpi===1.5&&scale===1.13)screenshot=a.toDataURL();a.width=b.width=1;
   }
   continuous.width=1;return{filename:data.metadata.filename,cases,screenshot};
  });
  fs.writeFileSync(path.join(out,'bering-after.png'),Buffer.from(stock.screenshot.split(',')[1],'base64'));delete stock.screenshot;
  fs.writeFileSync(path.join(out,'bering-after.json'),JSON.stringify(stock,null,2));assert(stock.cases.every(c=>c.differences===0),JSON.stringify(stock));console.log('PASS Bering Strait',stock.filename,'six zoom/DPI views; peak error',Math.max(...stock.cases.map(c=>c.maximum)));assert.deepEqual(errors,[]);
 }
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
