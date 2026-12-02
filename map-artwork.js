/* One drawing contract for original images and procedural Toy materials. */
(function(root){
 'use strict';
 async function load(url,{legacyMatte=false,signal}={}){
  signal?.throwIfAborted();
  if(!legacyMatte||!root.Worker||!root.OffscreenCanvas){const image=new Image();image.src=url;await image.decode();signal?.throwIfAborted();return image;}
  return new Promise((resolve,reject)=>{
   const worker=new Worker(new URL('map-raster-background.js?v=1',document.baseURI));
   const finish=(error,image)=>{worker.terminate();signal?.removeEventListener('abort',abort);if(error)reject(error);else resolve(image);};
   const abort=()=>finish(signal.reason||new DOMException('Aborted','AbortError'));
   const failed=e=>finish(Error(e.message||'Unreadable map image'));
   signal?.addEventListener('abort',abort,{once:true});worker.onerror=failed;worker.addEventListener('messageerror',failed);
   worker.onmessage=({data})=>finish(data.error?Error(data.error):null,data.image);
   try{worker.postMessage({url:new URL(url,document.baseURI).href});}catch(error){finish(error);}
  });
 }
 function draw(ctx,source,...args){
  ctx.save();
  const sw=args.length===8?args[2]:(source.naturalWidth||source.width),dw=args.length===8?args[6]:(args[2]??sw);
  const t=ctx.getTransform();ctx.imageSmoothingEnabled=Math.hypot(t.a,t.b)*dw/sw<1;
  if(typeof source?.draw==='function')source.draw(ctx,...args);
  else ctx.drawImage(source,...args);
  ctx.restore();
 }
 // Assign disjoint device pixels to adjacent tiles, including at fractional zoom.
 function tileRect(ctx,x,y,width,height){
  const t=ctx.getTransform();
  if(t.b||t.c||t.a<=0||t.d<=0){ctx.rect(x,y,width,height);return;}
  const left=Math.round(t.a*x+t.e),top=Math.round(t.d*y+t.f),right=Math.round(t.a*(x+width)+t.e),bottom=Math.round(t.d*(y+height)+t.f);
  ctx.rect((left-t.e)/t.a,(top-t.f)/t.d,(right-left)/t.a,(bottom-top)/t.d);
 }
 function tile(ctx,image,x,y,width,height,padding=0){
  ctx.save();ctx.beginPath();tileRect(ctx,x,y,width,height);ctx.clip();
  ctx.drawImage(image,x-padding,y-padding);ctx.restore();
 }
 function crop(ctx,source,rendering,view,box){
  const sx=(source.naturalWidth||source.width)/rendering.width,sy=(source.naturalHeight||source.height)/rendering.height;
  draw(ctx,source,(box.x-view.x)/view.scale*sx,(box.y-view.y)/view.scale*sy,box.w/view.scale*sx,box.h/view.scale*sy,box.x,box.y,box.w,box.h);
 }
 // One low-resolution light field per active scenario. Values are sampled
 // in game cells; projection and visible ground polygons follow terrain height.
 const lightCache=new WeakMap();
 const radiationCache=new WeakMap();
 function radiationField(state){
  const input=state.data?.metadata?.sceneLighting;
  if(!input?.sites?.length||state.data?.metadata.useMapLighting===false)return null;
  const cached=radiationCache.get(input);if(cached?.data===state.data)return cached.fields;
  const clip=(v,lo,hi)=>Math.max(lo,Math.min(hi,v)),num=(v,def=0)=>v!=null&&Number.isFinite(Number(v))?Number(v):def;
  const rad=input.radiation||{},maxLevel=num(rad.RADLEVELMAX,500),color=(rad.RADCOLOR||'0,255,0').split(',').map(v=>clip(num(v),0,255)/255);
  const fields=new Map(),lookup=state.lookup||new Map(state.data.cells.map(c=>[c.x+','+c.y,c]));
  function add(x,y,radius,intensity,tint){
   if(!(radius>0)||(!intensity&&!tint.some(Boolean)))return;
   const limit=Math.min(511,Math.ceil(radius));
   for(let cy=Math.max(0,y-limit);cy<=Math.min(511,y+limit);cy++)for(let cx=Math.max(0,x-limit);cx<=Math.min(511,x+limit);cx++){
    const falloff=1-Math.hypot(cx-x,cy-y)/radius;if(falloff<=0)continue;
    const cell=lookup.get(cx+','+cy);if(!cell)continue;
    let sum=fields.get(cell);if(!sum){sum=[0,0,0];fields.set(cell,sum);}
    for(let k=0;k<3;k++)sum[k]+=falloff*(intensity+tint[k]);
   }
  }
  for(const [x,y,,level,spread] of input.sites){
   const power=clip(num(level),0,maxLevel);if(power<=0)continue;
   add(x,y,num(spread),Math.min(2000,power*num(rad.RADLIGHTFACTOR,.1))/1000,color.map(c=>Math.min(2,c*num(rad.RADTINTFACTOR,1))));
  }
  radiationCache.set(input,{data:state.data,fields});return fields;
 }
 function lightField(state,rendering,input){
  const cached=lightCache.get(input),[ox,oy]=rendering.origin;
  if(cached&&cached.ox===ox&&cached.oy===oy&&cached.data===state.data)return cached;
  const result={ox,oy,data:state.data,image:null},fields=radiationField(state);lightCache.set(input,result);
  if(!fields)return result;
  if(!fields.size)return result;
  const points=[...fields.keys()].sort((a,b)=>a.x+a.y-b.x-b.y||a.x-b.x);
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  const origin=c=>[ox+30*(c.x-c.y),oy+15*(c.x+c.y-c.level)];
  for(const c of points){const [x,y]=origin(c);left=Math.min(left,x-30);right=Math.max(right,x+30);top=Math.min(top,y-45);bottom=Math.max(bottom,y+30);}
  // Bound the canvas independently of zoom. Six by three pixels per flat
  // half-tile also leaves enough samples for sloped and partially hidden cells.
  const step=5,w=Math.ceil((right-left)/step),h=Math.ceil((bottom-top)/step);
  const img=typeof OffscreenCanvas!=='undefined'?new OffscreenCanvas(w,h):document.createElement('canvas');
  img.width=w;img.height=h;const target=img.getContext('2d');
  target.scale(1/step,1/step);target.translate(-left,-top);
  const flat=[[[0,-15],[30,0],[0,15],[-30,0]]];
  for(const c of points){
   const [x,y]=origin(c),rgb=fields.get(c).map(v=>v>=0?Math.round(127.5+127.5*v/(1+v)):Math.round(127.5*Math.max(0,1+v)));
   target.fillStyle='rgb('+rgb.join(',')+')';target.beginPath();
   for(const part of c.visibleSurface??c.surface??flat){part.forEach(([dx,dy],i)=>i?target.lineTo(x+dx,y+dy):target.moveTo(x+dx,y+dy));target.closePath();}
   target.fill();
  }
  return Object.assign(result,{image:img,left,top,w:w*step,h:h*step});
 }
 function lighting(ctx,state,rendering){
  const input=state.data?.metadata?.sceneLighting;if(!input?.sites?.length)return;
  const field=lightField(state,rendering,input);if(!field.image)return;
  ctx.save();ctx.globalCompositeOperation='hard-light';ctx.imageSmoothingEnabled=true;
  ctx.drawImage(field.image,state.x+field.left*state.scale,state.y+field.top*state.scale,field.w*state.scale,field.h*state.scale);ctx.restore();
 }
 function scene(ctx,state,rendering,options,box=null){
  if(options.scene&&options.scene!=='all')return;
  // Native images retain one sampling phase under the caller's clip. A
  // fractional source crop can round differently at high zoom. Procedural
  // sources still receive the crop so they only visit the relevant tiles.
  const paint=source=>box&&typeof source?.draw==='function'?crop(ctx,source,rendering,state,box):draw(ctx,source,state.x,state.y,rendering.width*state.scale,rendering.height*state.scale);
  const opacity=options.objectOpacity??1;
  if(!options.objects||!state.objectImage)paint(state.image);
  else if(opacity>=1)paint(state.objectImage);
  else{paint(state.image);ctx.save();ctx.globalAlpha*=opacity;paint(state.objectImage);ctx.restore();}
  lighting(ctx,state,rendering);
 }
 function navigationScene(state,options){
  const image=state.image?.navigationPreview,objectImage=options.objects&&state.objectImage?.navigationPreview;
  return image&&(!options.objects||!state.objectImage||objectImage)?{...state,image,objectImage}:null;
 }
 function fallback(data){
  const r=data.rendering;if(!(r?.width>0&&r.height>0))return null;
  const width=r.width,height=r.height,[ox,oy]=r.origin||[0,0],buckets=new Map(),size=256;
  const colors=['#737166','#78796d','#365368','#484b4d','#656269','#777661','#8a8468','#6e7165','#a6b1b5','#67635b','#47494c'];
  for(const c of data.cells){
   const x=c.px??ox+30*(c.x-c.y),y=c.py??oy+15*(c.x+c.y-c.level),parts=c.visibleSurface||c.surface||[[[0,-15],[30,0],[0,15],[-30,0]]],points=parts.flat();
   if(!points.length)continue;
   const item={x,y,parts,color:c.terrainError?'#34383c':colors[c.rawLand??c.land]||'#646969'};
   const xs=points.map(p=>x+p[0]),ys=points.map(p=>y+p[1]);
   for(let by=Math.floor(Math.min(...ys)/size);by<=Math.floor(Math.max(...ys)/size);by++)for(let bx=Math.floor(Math.min(...xs)/size);bx<=Math.floor(Math.max(...xs)/size);bx++){const key=bx+','+by;let list=buckets.get(key);if(!list)buckets.set(key,list=[]);list.push(item);}
  }
  const source={width,height,procedural:true,draw(ctx,...args){
   let sx=0,sy=0,sw=width,sh=height,dx=args[0]||0,dy=args[1]||0,dw=args[2]??width,dh=args[3]??height;
   if(args.length===8)[sx,sy,sw,sh,dx,dy,dw,dh]=args;
   if(!(sw>0&&sh>0&&dw>0&&dh>0))return;
   ctx.save();ctx.beginPath();ctx.rect(dx,dy,dw,dh);ctx.clip();ctx.translate(dx,dy);ctx.scale(dw/sw,dh/sh);ctx.translate(-sx,-sy);
   const items=new Set();for(let by=Math.floor(sy/size);by<=Math.floor((sy+sh)/size);by++)for(let bx=Math.floor(sx/size);bx<=Math.floor((sx+sw)/size);bx++)for(const item of buckets.get(bx+','+by)||[])items.add(item);
   for(const item of items){ctx.fillStyle=item.color;for(const part of item.parts){ctx.beginPath();part.forEach(([x,y],i)=>i?ctx.lineTo(item.x+x,item.y+y):ctx.moveTo(item.x+x,item.y+y));ctx.closePath();ctx.fill();}}
   ctx.restore();
  },snapshot:()=>source};return source;
 }
 const api={draw,tile,tileRect,crop,scene,navigationScene,lighting,radiationField,load,fallback};root.CrateMapArtwork=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
