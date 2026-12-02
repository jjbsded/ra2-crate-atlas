/* Original static map art, shared lossless atlas pages and bounded raster caches.
 * Draw commands were captured from the desktop painter, including bridge and
 * shadow masks. All callers (map, minimap, regions, exports) use this source. */
(function(root){
 'use strict';
 const maps=new Map(),pages=new Map(),scenes=new WeakMap();let cachedBytes=0;
 globalThis.CrateCacheDebug?.track('toy.scenes',maps,2);
 const mobile=()=>!!root.matchMedia?.('(pointer:coarse)').matches;
 globalThis.CrateCacheDebug?.watch('toy.atlas',pages,()=>({entries:pages.size,bytes:cachedBytes,limit:(mobile()?48:96)*1048576}));
 function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;return c;}
 function expand(values){let n=0;return values.map(v=>n+=v);}
 async function page(url,info){
  if(pages.has(url)){const item=pages.get(url);pages.delete(url);pages.set(url,item);return item.ready;}
  const item={bytes:info.width*info.height*4,ready:null};
  item.ready=(async()=>{const response=await fetch(url,{cache:'force-cache'});if(!response.ok)throw Error('Atlas HTTP '+response.status);const blob=await response.blob();
   if(root.createImageBitmap)return createImageBitmap(blob,{premultiplyAlpha:'premultiply'});
   const image=new Image(),address=URL.createObjectURL(blob);try{image.src=address;await image.decode();return image;}finally{URL.revokeObjectURL(address);}
  })().catch(error=>{if(pages.get(url)===item){pages.delete(url);cachedBytes-=item.bytes;}throw error;});
  pages.set(url,item);cachedBytes+=item.bytes;
  // Eviction drops cache ownership, not a bitmap still used by the current map.
  // Its last scene reference releases it through GC after map/layout changes.
  const limit=(mobile()?48:96)*1048576;
  for(const[key,value]of pages){if(cachedBytes<=limit)break;if(key===url)continue;globalThis.CrateCacheDebug?.evict('toy.atlas',value.bytes);pages.delete(key);cachedBytes-=value.bytes;}
  return item.ready;
 }
 async function bundle(url,readJSON){
  if(maps.has(url)){const p=maps.get(url);maps.delete(url);maps.set(url,p);return p;}
  const pending=(async()=>{
   const data=await (/\.bin\.gz(?:\?|$)/.test(url)?root.CrateMapPlatform.readArtwork(url):readJSON(url));if(data.version!==1)throw Error('Unsupported original artwork');
   const images=new Array(data.atlases.length);let next=0;
   await Promise.all(Array.from({length:Math.min(4,images.length)},async()=>{while(next<images.length){const i=next++;images[i]=await page(new URL(data.atlases[i].file,url).href,data.atlases[i]);}}));
   const columns=data.commands.map(expand),commands=columns[0].map((id,i)=>({id,x:columns[1][i],y:columns[2][i]}));
   return {data,images,commands,layers:data.layers.map(expand),url};
  })().catch(e=>{maps.delete(url);throw e;});
  maps.set(url,pending);while(maps.size>2){globalThis.CrateCacheDebug?.evict('toy.scenes');maps.delete(maps.keys().next().value);}return pending;
 }
 function makeSource(scene,layer){
  const {data,commands,images}=scene,[width,height]=data.size,sequence=scene.layers[layer],buckets=new Map(),chunkSize=512,cache=new Map();let overview=null;
  globalThis.CrateCacheDebug?.watch('toy.chunks',cache,()=>({...globalThis.CrateCacheDebug.images([...cache.values()]),entryLimit:mobile()?24:48}));
  for(let i=0;i<sequence.length;i++){const c=commands[sequence[i]],a=data.assets[c.id];
   for(let y=Math.floor(c.y/chunkSize);y<=Math.floor((c.y+a[4]-1)/chunkSize);y++)for(let x=Math.floor(c.x/chunkSize);x<=Math.floor((c.x+a[3]-1)/chunkSize);x++){
    const key=`${x},${y}`;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(i);
   }
  }
  function paint(ctx,indices){for(const i of indices){const c=commands[sequence[i]],a=data.assets[c.id];ctx.drawImage(images[a[0]],a[1],a[2],a[3],a[4],c.x,c.y,a[3],a[4]);}}
  function small(){if(!overview){const scale=Math.min(1,(mobile()?1280:2048)/Math.max(width,height));overview=canvas(Math.ceil(width*scale),Math.ceil(height*scale));const ctx=overview.getContext('2d');ctx.scale(scale,scale);paint(ctx,sequence.keys());}return overview;}
  function chunk(x,y,bleed){const key=`${bleed}:${x},${y}`;if(cache.has(key)){const c=cache.get(key);cache.delete(key);cache.set(key,c);return c;}
   const left=x*chunkSize-bleed,top=y*chunkSize-bleed,right=left+chunkSize+2*bleed,bottom=top+chunkSize+2*bleed,ids=new Set();
   for(let by=Math.floor(top/chunkSize);by<Math.ceil(bottom/chunkSize);by++)for(let bx=Math.floor(left/chunkSize);bx<Math.ceil(right/chunkSize);bx++)for(const i of buckets.get(`${bx},${by}`)||[]){const c=commands[sequence[i]],a=data.assets[c.id];if(c.x<right&&c.x+a[3]>left&&c.y<bottom&&c.y+a[4]>top)ids.add(i);}
   const image=canvas(chunkSize+2*bleed,chunkSize+2*bleed),ctx=image.getContext('2d');ctx.translate(-left,-top);paint(ctx,[...ids].sort((a,b)=>a-b));cache.set(key,image);
   while(cache.size>(mobile()?24:48)){const key=cache.keys().next().value,old=cache.get(key);globalThis.CrateCacheDebug?.evict('toy.chunks',old.width*old.height*4);cache.delete(key);old.width=old.height=1;}return image;
  }
  // Same world coordinates as the exact source, including crops used by edits.
  const navigationPreview={width,height,draw(ctx,...args){
   if(args.length===8){const [x,y,w,h,...dest]=args;ctx.drawImage(overview,x*overview.width/width,y*overview.height/height,w*overview.width/width,h*overview.height/height,...dest);}
   else ctx.drawImage(overview,args[0],args[1],args[2]??width,args[3]??height);
  }};
  return {width,height,original:true,get navigationPreview(){return overview?navigationPreview:null;},...(scene.export?{async renderExport(ctx,view,area){
   const left=Math.max(0,(area.x-view.x)/view.scale),top=Math.max(0,(area.y-view.y)/view.scale),right=Math.min(width,(area.x+area.w-view.x)/view.scale),bottom=Math.min(height,(area.y+area.h-view.y)/view.scale);
   // Small exports retain the native-chunk resampling / warmed overview path.
   // Large exports previously replayed the whole mixed scene synchronously.
   if(view.scale<=Math.min(1,(mobile()?1280:2048)/Math.max(width,height))||(Math.ceil(right/chunkSize)-Math.floor(left/chunkSize))*(Math.ceil(bottom/chunkSize)-Math.floor(top/chunkSize))<=64)return false;
   ctx.save();ctx.beginPath();ctx.rect(area.x,area.y,area.w,area.h);ctx.clip();ctx.beginPath();ctx.rect(view.x,view.y,width*view.scale,height*view.scale);ctx.clip();
   const transform={...view,scaleX:(view.width??width*view.scale)/width,scaleY:(view.height??height*view.scale)/height};
   try{return await scene.export(layer,ctx,transform,area);}finally{ctx.restore();}
  }}:{}),draw(ctx,...args){
   let sx=0,sy=0,sw=width,sh=height,dx,dy,dw,dh;
   if(args.length===8)[sx,sy,sw,sh,dx,dy,dw,dh]=args;else [dx,dy,dw=width,dh=height]=args;
   if(!(sw>0&&sh>0&&dw>0&&dh>0))return;
   const transform=ctx.getTransform(),ratio=Math.hypot(transform.a,transform.b)*dw/sw;
   if(ratio<=Math.min(1,(mobile()?1280:2048)/Math.max(width,height))){const image=small();ctx.drawImage(image,sx*image.width/width,sy*image.height/height,sw*image.width/width,sh*image.height/height,dx,dy,dw,dh);return;}
   ctx.save();ctx.beginPath();ctx.rect(dx,dy,dw,dh);ctx.clip();ctx.translate(dx-sx*dw/sw,dy-sy*dh/sh);ctx.scale(dw/sw,dh/sh);ctx.imageSmoothingEnabled=ratio<1;
   const inv=ctx.getTransform().inverse(),corners=[[0,0],[ctx.canvas.width,0],[0,ctx.canvas.height],[ctx.canvas.width,ctx.canvas.height]].map(([x,y])=>[inv.a*x+inv.c*y+inv.e,inv.b*x+inv.d*y+inv.f]);
   const left=Math.max(0,sx,Math.min(...corners.map(p=>p[0]))),top=Math.max(0,sy,Math.min(...corners.map(p=>p[1]))),right=Math.min(width,sx+sw,Math.max(...corners.map(p=>p[0]))),bottom=Math.min(height,sy+sh,Math.max(...corners.map(p=>p[1])));
   const count=(Math.ceil(right/chunkSize)-Math.floor(left/chunkSize))*(Math.ceil(bottom/chunkSize)-Math.floor(top/chunkSize));
   // A preview tile already bounds the output to 260 physical pixels. Rasterize
   // its mixed scene at that size rather than building several full 512px source
   // chunks first. Exact views keep their original source-pixel chunk cache.
   if(count>64||ctx.cratePreviewTile&&scene.paint){const ids=new Set();for(let y=Math.floor(top/chunkSize);y<Math.ceil(bottom/chunkSize);y++)for(let x=Math.floor(left/chunkSize);x<Math.ceil(right/chunkSize);x++)for(const i of buckets.get(`${x},${y}`)||[])ids.add(i);paint(ctx,[...ids].sort((a,b)=>a-b));}
   else{
    const t=ctx.getTransform(),bleed=Math.max(2,Math.ceil(1/Math.min(Math.hypot(t.a,t.b),Math.hypot(t.c,t.d))));
    for(let y=Math.floor(top/chunkSize);y<Math.ceil(bottom/chunkSize);y++)for(let x=Math.floor(left/chunkSize);x<Math.ceil(right/chunkSize);x++)root.CrateMapArtwork.tile(ctx,chunk(x,y,bleed),x*chunkSize,y*chunkSize,chunkSize,chunkSize,bleed);
   }
   ctx.restore();
  },prepareThumbnail(crop,size){
   if(!scene.thumbnail||size[0]/crop[2]<=Math.min(1,(mobile()?1280:2048)/Math.max(width,height)))return null;
   return scene.thumbnail(layer,crop,size);
  },setOverview:image=>{overview=image;},stats:()=>({chunks:cache.size,overviewPixels:overview?overview.width*overview.height:0,commands:sequence.length})};
 }
 // Legacy official scenes can contain art captured before InvisibleInGame was
 // respected. Match the exact atlas part and screen position in object layers.
 function hideOriginalObjects(scene,hidden,origin){
  const positions=new Set(hidden.map(o=>o.x+','+o.y)),parts=new Set();
  const objectFoundations={},objects=[];
  for(const [i,row] of scene.data.objects.entries()){
   const [x,y,level,dx,dy,refs]=row;
   if(!positions.has(x+','+y)){
    if(scene.data.objectFoundations?.[i])objectFoundations[objects.length]=scene.data.objectFoundations[i];
    objects.push(row);continue;
   }
   const cx=30*(x-y)+origin[0]+dx,cy=15*(x+y-level)+origin[1]+dy;
   for(const [id,rx,ry] of refs)parts.add([id,cx+rx,cy+ry].join(','));
  }
  if(objects.length===scene.data.objects.length)return;
  scene.data={...scene.data,objects,objectFoundations};
  const removed=new Set();
  scene.commands.forEach(({id,x,y},i)=>{if(parts.has([id,x,y].join(',')))removed.add(i);});
  scene.layers=scene.layers.map((sequence,i)=>i%2?sequence.filter(index=>!removed.has(index)):sequence);
 }
 const sceneRows=new WeakMap();
 function objectRows(scene){
  if(sceneRows.has(scene))return sceneRows.get(scene);
  const r=scene.report.rendering,origins=new Map(),rows=scene.data.objects.map((row,i)=>{
   const center=scene.data.objectFoundations?.[i];if(!center)return row;
   const copy=row.slice();copy[8]=center;return copy;
  });
  if(r.original&&r.visualObjects){
   const skipped=new Set([...(r.objects?.hidden||[]),...(r.objects?.missing||[])].map(o=>o.id));
   const byCell=new Map(),order=['STRUCTURES','INFANTRY','UNITS','AIRCRAFT'];
   rows.forEach((row,i)=>{const k=row[0]+','+row[1];if(!byCell.has(k))byCell.set(k,[]);byCell.get(k).push(i);});
   for(const [i,o] of (r.simplified?.objects||[]).entries()){
    const meta=r.visualObjects[i];if(!meta||skipped.has(meta.id))continue;
    const k=o[0]+','+o[1];if(!origins.has(k))origins.set(k,[]);
    origins.get(k).push({meta,o});
   }
   // Legacy official draw lists omit object IDs. At a shared origin, the
   // native painter emits each section in order. Skip incomplete groups.
   for(const [k,items] of origins){
    const indices=byCell.get(k);if(indices?.length!==items.length)continue;
    items.sort((a,b)=>order.indexOf(a.meta.category)-order.indexOf(b.meta.category));
    items.forEach(({meta,o},i)=>{
     const n=indices[i];if(rows[n][6]!=null)return;
     const row=rows[n].slice();row[6]=meta.id;
     if(meta.category==='STRUCTURES')row[8]??=meta.foundationCenter||[o[4]/2,o[5]/2];
     rows[n]=row;
    });
   }
  }
  sceneRows.set(scene,rows);return rows;
 }
 // Older official draw lists and live scenes both sort a whole building at
 // its front tip. Clip only pixels belonging to solid scenery already drawn
 // in front of the foundation at the same projected column.
 function protectForeground(scene){
  const {report,data}=scene,r=report.rendering,[ox,oy]=r.origin,at=(x,y)=>x+','+y;
  const buildings=new Map();
  for(const [i,row] of (r.simplified?.objects||[]).entries()){
   const w=row[4],h=row[5],meta=r.visualObjects?.[i];
   if(meta?.category==='STRUCTURES'&&w+h>3&&(meta.key?JSON.parse(meta.key)[3]:meta.health)!==0)buildings.set(meta.id,[w,h]);
  }
  if(!buildings.size)return;
  const cells=new Map(report.cells.map(c=>[at(c.x,c.y),c])),parts=new Map(),keys=new Set();
  const commandKey=(id,x,y)=>id+':'+x+':'+y;
  for(const [x,y,level,dx,dy,body,id] of objectRows(scene)){
   const size=buildings.get(id);if(!size)continue;
   const [w,h]=size,front=w+h-2,props=[];
   for(let col=1-h;col<w;col++){
    const ex=Math.min(w-1,h-1+col),ey=ex-col;
    for(let k=1;ex+ey+2*k<=front;k++){
     const c=cells.get(at(x+ex+k,y+ey+k));if(!c||c.level<level)continue;
     const name=c.visualOverlay?.[0]??c.overlayName;
     for(const [overlay,type,f,manual] of [[0,c.terrain,0,c.simulationTerrain],[1,name,c.visualOverlay?.[1]??c.overlayData,c.simulationOverlay]]){
      if(!type||overlay&&/^(TIB|GEM)\d|^BRIDGE|^LOBRD/.test(type))continue;
      const ref=data.sprites[(manual?'manual/':'')+overlay+'/'+type+'/'+f];if(!ref)continue;
      const px=ox+30*(c.x-c.y)+ref[1],py=oy+15*(c.x+c.y-c.level)+ref[2];
      const key=commandKey(ref[0],px,py);keys.add(key);props.push({id:ref[0],px,py,key});
     }
    }
   }
   if(!props.length)continue;
   for(const [id,rx,ry] of body){
    const px=ox+30*(x-y)+dx+rx,py=oy+15*(x+y-level)+dy+ry,key=commandKey(id,px,py);
    parts.set(key,props);keys.add(key);
   }
  }
  if(!parts.size)return;
  const relevant=new Map();
  scene.commands.forEach(({id,x,y},i)=>{const k=commandKey(id,x,y);if(keys.has(k)&&scene.commands[i].solid!==false)relevant.set(i,k);});
  const commands=scene.commands.slice(),assets=data.assets.slice(),images=scene.images.slice(),clipped=new Map();
  function clip(index,props){
   const c=commands[index],[page,sx,sy,w,h]=assets[c.id];
   const hits=props.filter(({id,px,py})=>px<c.x+w&&py<c.y+h&&px+assets[id][3]>c.x&&py+assets[id][4]>c.y);
   if(!hits.length)return index;
   const key=index+'|'+hits.map(p=>p.key).join('|');if(clipped.has(key))return clipped.get(key);
   const image=canvas(w,h),ctx=image.getContext('2d');ctx.drawImage(images[page],sx,sy,w,h,0,0,w,h);
   ctx.globalCompositeOperation='destination-out';
   for(const {id,px,py} of hits){const [p,x,y,a,b]=assets[id];ctx.drawImage(images[p],x,y,a,b,px-c.x,py-c.y,a,b);}
   const id=assets.length;assets.push([images.length,0,0,w,h]);images.push(image);
   const next=commands.length;commands.push({...c,id});clipped.set(key,next);return next;
  }
  scene.layers=scene.layers.map((sequence,layer)=>{
   if(layer%2===0)return sequence;
   const seen=new Set();return sequence.map(i=>{const k=relevant.get(i);if(k===undefined)return i;
    const props=parts.get(k);if(!props){seen.add(k);return i;}
    return clip(i,props.filter(p=>seen.has(p.key)));
   });
  });
  scene.commands=commands;scene.images=images;scene.data={...data,assets};
 }
 function terrainOutline(scene,live=false){
  const {report,data,images}=scene,r=report.rendering;
  if(r.terrainOutline)return;
  const {mask,alphaRows,polygonRows}=root.CrateTerrainOutline,ground=mask(r.width,r.height),stamps=new Map();
  const scratch=canvas(1,1),ctx=scratch.getContext('2d',{willReadFrequently:true});
  function rowsFor(id){
   let rows=stamps.get(id);
   if(!rows){
    const [page,sx,sy,w,h]=data.assets[id];
    scratch.width=w;scratch.height=h;ctx.drawImage(images[page],sx,sy,w,h,0,0,w,h);
    rows=alphaRows(ctx.getImageData(0,0,w,h).data,w,h);stamps.set(id,rows);
   }
   return rows;
  }
  function stamp(id,x,y){ground.add(rowsFor(id),x,y);}
  if(live){
   root.CrateToyGroundSurfaces.project(scene,ground,rowsFor);
   // Procedural fallback cliff faces can extend beyond the normal TMP parts.
   if(scene.hybrid.fallbackTiles)for(const cmd of scene.commands)if(cmd.terrain)stamp(cmd.id,cmd.x,cmd.y);
  }else{
   const [ox,oy]=r.origin;
   for(const c of report.cells){
    const refs=data.tiles[root.CrateTerrainVariants.file(c,data.terrainVariants)+'/'+c.subTile];
    const x=ox+30*(c.x-c.y),y=oy+15*(c.x+c.y-c.level);
    if(refs){for(const [id,dx,dy] of refs)stamp(id,x-30+dx,y-15+dy);}
    else ground.add(polygonRows(c.surface??[[[0,-15],[30,0],[0,15],[-30,0]]]),x,y);
   }
  }
  r.terrainOutline=ground.rings();
 }
 async function create(report,base,readJSON,{signal}={}){
  const config=report.rendering.original,url=new URL(base+config.index,document.baseURI).href,shared=await bundle(url,readJSON);signal?.throwIfAborted();
  const scene={...shared,report};terrainOutline(scene);
  if(report.rendering.hiddenOriginalCells)hideOriginalObjects(scene,report.rendering.hiddenOriginalCells,report.rendering.origin);
  protectForeground(scene);
  scenes.set(report,scene);
  const start=config.layout==='ore'?2:0,im=makeSource(scene,start),objectImage=makeSource(scene,start+1);
  scene.im=im;scene.objectImage=objectImage;
  return {im,objectImage};
 }
 function get(report,{optional=false}={}){const scene=scenes.get(report);if(!scene&&!optional)throw Error('Original map artwork is not ready');return scene;}
 function sprite(scene,ref){
  if(!ref)return null;const a=scene.data.assets[ref[0]],c=canvas(a[3],a[4]);c.getContext('2d').drawImage(scene.images[a[0]],a[1],a[2],a[3],a[4],0,0,a[3],a[4]);return c;
 }
 const objectCells=new WeakMap();
 function objectEntry(scene,object){
  const records=scene.data.objects;
  let cells=objectCells.get(records);
  if(!cells){
   cells=new Map();objectCells.set(records,cells);
   for(const entry of records){
    const key=entry[0]+','+entry[1];
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push(entry);
   }
  }
  const matches=cells.get(object.x+','+object.y);
  if(!matches)return;
  const slot=Number(object.fields?.[5]),[dx,dy]=({2:[15,0],3:[-15,0],4:[0,7]})[slot]||[0,0];
  return matches.find(o=>o[6]===object.id)||matches.find(o=>!o[6]&&object.category==='INFANTRY'&&o[3]===dx&&o[4]===dy)||matches.find(o=>!o[6]);
 }
 function hasObjectSprite(report,object){
  const scene=get(report,{optional:true});
  return !!scene&&!!objectEntry(scene,object)?.[5]?.length;
 }
 function moveSprite(report,object,type,frame){
  const scene=get(report,{optional:true});if(!scene)return null;
  let refs;
  if(object.category==='TERRAIN'){
   const ref=scene.data.sprites['0/'+type+'/0'];if(ref)refs=[ref];
  }else if(object.category==='OVERLAY'){
   const variants=scene.data.sprites;
   let ref=variants['1/'+type+'/'+frame];
   if(!ref){
    const from=report.cells.find(c=>c.x===object.x&&c.y===object.y);
    ref=variants['1/'+type+'/'+(from?.visualOverlay?.[1]??from?.overlayData??object.frame??0)];
   }
   if(ref)refs=[ref];
  }else{
   const entry=objectEntry(scene,object);
   if(entry)refs=entry[5];
  }
  if(!refs?.length)return null;
  const x=Math.min(...refs.map(r=>r[1])),y=Math.min(...refs.map(r=>r[2]));
  const w=Math.max(...refs.map(r=>r[1]+scene.data.assets[r[0]][3]))-x,h=Math.max(...refs.map(r=>r[2]+scene.data.assets[r[0]][4]))-y;
  const image=canvas(w,h),ctx=image.getContext('2d');
  for(const ref of refs){const a=scene.data.assets[ref[0]];ctx.drawImage(scene.images[a[0]],a[1],a[2],a[3],a[4],ref[1]-x,ref[2]-y,a[3],a[4]);}
  return {image,x,y};
 }
 root.CrateToyOriginal={create,get,sprite,canvas,objectRows,protectForeground,moveSprite,hasObjectSprite,terrainOutline,stats:()=>({cachedAtlasBytes:cachedBytes,cachedAtlases:pages.size,cachedMaps:maps.size})};
})(globalThis);
