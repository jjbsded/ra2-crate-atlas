/* Independent, bounded artwork updates. Probability workers never gate pixels. */
(function(root){
 'use strict';
 function create({getState,getArea,schedule,onPaint,onProgress,onAppearancePending}){
  let generation=0,request=0,worker=null,workerSource=null,workerPlan=null,sourceKey=0,planKey=0,flight=null,timer=null,patches=new Map(),visualPlan=null,baseGround=null,baseObjects=null,last=null,rejectScene=null;
  const wrapped=new WeakMap(),snapshots=new WeakMap();
  const unfinished=new Map(),grounds=new Map(),groundBudget=96*1024*1024;let groundBytes=0;
  globalThis.CrateCacheDebug?.watch('sim.ground',grounds,()=>({entries:grounds.size,bytes:groundBytes,limit:groundBudget}));
  function clearGrounds(){grounds.clear();groundBytes=0;}
  function cacheGround(key,image){
   const previous=grounds.get(key);
   if(previous){groundBytes-=previous.bytes;grounds.delete(key);}
   const bytes=(image.naturalWidth||image.width)*(image.naturalHeight||image.height)*4+(image.currentSrc||image.src||'').length*2+128;
   if(bytes>groundBudget)return;
   grounds.set(key,{image,bytes});groundBytes+=bytes;
   while(groundBytes>groundBudget||grounds.size>512){
    const [oldest,entry]=grounds.entries().next().value;
    globalThis.CrateCacheDebug?.evict('sim.ground',entry.bytes);groundBytes-=entry.bytes;grounds.delete(oldest);
   }
  }
  const diagnostics={decoded:0,groundHits:0,published:0,lastDecodeMs:0,lastPublishMs:0};
  const decode=async src=>{
   const image=new Image();image.src=src;await image.decode();
   diagnostics.decoded++;return image;
  };
  // Resolve edits at native resolution before scaling or applying object opacity.
  // A small border supplies actual neighboring pixels to the zoom filter.
  const blockSize=512,border=2,blockCache=new Map(),maxBlocks=32;
  globalThis.CrateCacheDebug?.watch('sim.blocks',blockCache,()=>({...globalThis.CrateCacheDebug.images([...blockCache.values()].map(e=>e.image)),entryLimit:maxBlocks}));
  function editedBlocks(tiles,width,height,sx,sy,sw,sh){
   const blocks=new Map();
   const viewLeft=Math.max(0,Math.floor(sx/blockSize)*blockSize),viewTop=Math.max(0,Math.floor(sy/blockSize)*blockSize);
   const viewRight=Math.min(width,Math.ceil((sx+sw)/blockSize)*blockSize),viewBottom=Math.min(height,Math.ceil((sy+sh)/blockSize)*blockSize);
   for(const patch of tiles){
    const [x,y,w,h]=patch.box;
    const left=Math.max(viewLeft,x-border),right=Math.min(viewRight,x+w+border);
    const top=Math.max(viewTop,y-border),bottom=Math.min(viewBottom,y+h+border);
    if(right<=left||bottom<=top)continue;
    for(let by=Math.floor(top/blockSize)*blockSize;by<bottom;by+=blockSize){
     for(let bx=Math.floor(left/blockSize)*blockSize;bx<right;bx+=blockSize){
      const key=bx+','+by;
      if(!blocks.has(key))blocks.set(key,{x:bx,y:by,w:Math.min(blockSize,width-bx),h:Math.min(blockSize,height-by),patches:[]});
      blocks.get(key).patches.push(patch);
     }
    }
   }
   const columns=Math.max(0,Math.ceil((viewRight-viewLeft)/blockSize));
   const rows=Math.max(0,Math.ceil((viewBottom-viewTop)/blockSize));
   return {blocks,hasBase:blocks.size<columns*rows};
  }
  function rasterBlock(base,layer,block){
   const {x,y,w,h,patches}=block,key=layer+':'+x+','+y,old=blockCache.get(key);
   blockCache.delete(key);
   if(old&&old.base===base&&old.patches.length===patches.length&&patches.every((p,i)=>p===old.patches[i])){
    blockCache.set(key,old);return old.image;
   }
   let image=old?.image;
   if(!image&&blockCache.size>=maxBlocks){
    const oldest=blockCache.keys().next().value;image=blockCache.get(oldest).image;globalThis.CrateCacheDebug?.evict('sim.blocks',image.width*image.height*4);blockCache.delete(oldest);
   }
   image||=document.createElement('canvas');
   if(image.width!==w+2*border)image.width=w+2*border;
   if(image.height!==h+2*border)image.height=h+2*border;
   const ctx=image.getContext('2d');ctx.clearRect(0,0,image.width,image.height);ctx.imageSmoothingEnabled=false;
   const left=x-border,top=y-border;
   root.CrateMapArtwork.draw(ctx,base,left,top,image.width,image.height,0,0,image.width,image.height);
   for(const patch of patches){
    const [px,py,pw,ph]=patch.box;
    ctx.clearRect(px-left,py-top,pw,ph);
    ctx.drawImage(patch[layer],px-left,py-top,pw,ph);
   }
   blockCache.set(key,{base,patches,image});
   return image;
  }
  function wrap(base,layer,tiles=patches,frozen=false){
   const width=base.naturalWidth||base.width,height=base.naturalHeight||base.height;
   function paint(ctx,selected,sx,sy,sw,sh,dx,dy,dw,dh,background){
    if(!(sw>0&&sh>0&&dw>0&&dh>0))return;
    const art=root.CrateMapArtwork,{blocks,hasBase}=editedBlocks(selected,width,height,sx,sy,sw,sh);
    ctx.save();ctx.beginPath();ctx.rect(dx,dy,dw,dh);ctx.clip();
    ctx.translate(dx,dy);ctx.scale(dw/sw,dh/sh);ctx.translate(-sx,-sy);
    // Each output pixel receives either the untouched base or one finished
    // edited block, so the caller's opacity applies exactly once.
    if(hasBase){
     ctx.save();ctx.beginPath();ctx.rect(sx-1,sy-1,sw+2,sh+2);
     for(const {x,y,w,h} of blocks.values())art.tileRect(ctx,x,y,w,h);
     ctx.clip('evenodd');
     if(background)ctx.drawImage(background,sx,sy,sw,sh);
     else if(base.draw)art.draw(ctx,base,sx,sy,sw,sh,sx,sy,sw,sh);
     else art.draw(ctx,base,0,0);
     ctx.restore();
    }
    for(const block of blocks.values())art.tile(ctx,rasterBlock(base,layer,block),block.x,block.y,block.w,block.h,border);
    ctx.restore();
   }
   let preview=null;
   const result={width,height,
    get navigationPreview(){
     const source=base.navigationPreview;if(!source)return null;
     return preview??=wrap(source,layer,tiles,true);
    },
    prepareThumbnail(crop,size){
     const pending=base.prepareThumbnail?.(crop,size);if(!pending)return null;
     const selected=[...tiles.values()];
     return Promise.resolve(pending).then(background=>{
      const image=document.createElement('canvas');image.width=size[0];image.height=size[1];
      const ctx=image.getContext('2d');ctx.imageSmoothingEnabled=image.width/crop[2]<1;
      paint(ctx,selected,...crop,0,0,...size,background);return image;
     });
    },
    snapshot(){if(frozen)return this;let copy=snapshots.get(tiles);if(!copy){copy=new Map(tiles);snapshots.set(tiles,copy);}return wrap(base.snapshot?.()||base,layer,copy,true);},
    draw(ctx,...args){
     if(args.length===8)paint(ctx,tiles.values(),...args);
     else paint(ctx,tiles.values(),0,0,width,height,args[0],args[1],args[2]??width,args[3]??height);
    }
   };wrapped.set(result,{base,layer,tiles});return result;
  }
  function cancelPending(){generation++;clearTimeout(timer);timer=null;flight?.controller?.abort();rejectScene?.(new DOMException('Superseded artwork','AbortError'));rejectScene=null;worker?.terminate();worker=null;root.CrateLiveRaster?.reset();workerSource=workerPlan=null;flight=null;last=null;onAppearancePending?.(false);}
  function reset(plan=null){cancelPending();root.CrateLiveRaster?.dispose?.();blockCache.clear();patches=new Map();unfinished.clear();clearGrounds();visualPlan=plan;baseGround=baseObjects=null;}
  function publish(tiles,plan,complete=true){
   const s=getState();
   if(tiles.length){
    if(!baseGround){
     const ground=wrapped.get(s.image),objects=wrapped.get(s.objectImage);
     // Reuse a restored checkpoint without accumulating nested image wrappers.
     if(ground?.layer==='ground'&&objects?.layer==='objects'&&ground.tiles===objects.tiles){baseGround=ground.base;baseObjects=objects.base;patches=new Map(ground.tiles);}
     else{baseGround=s.image;baseObjects=s.objectImage||s.image;}
     s.image=wrap(baseGround,'ground');s.objectImage=wrap(baseObjects,'objects');
    }
    snapshots.delete(patches);
    for(const tile of tiles){
     const [x,y,w,h]=tile.box;
     for(const [key,p] of patches){const [a,b,pw,ph]=p.box;if(a>=x&&b>=y&&a+pw<=x+w&&b+ph<=y+h)patches.delete(key);}
     patches.set(tile.box.join(','),tile);
    }
    s.artworkRevision=(s.artworkRevision||0)+1;
    s.artworkDirty=(s.artworkDirty||[]).concat(tiles.map(tile=>tile.box));
   }
   delete s.simulationVisualError;
   if(complete){visualPlan=plan;onPaint(plan,tiles.length>0);}
   schedule();
  }
  async function installTiles(result,valid){
   const token=generation;if(!valid())return false;const started=performance.now();
   const tiles=await Promise.all(result.patches.map(async tile=>{
    const entry=tile.groundKey&&grounds.get(tile.groundKey),ground=entry?.image;
    if(entry){grounds.delete(tile.groundKey);grounds.set(tile.groundKey,entry);diagnostics.groundHits++;}
    if(!ground&&!tile.ground){const e=Error('Missing artwork ground checkpoint');e.code='ART_GROUND_MISSING';throw e;}
    const [decodedGround,objects]=await Promise.all([ground||decode(tile.ground),decode(tile.objects)]);
    if(!entry&&token===generation&&valid()&&tile.groundKey)cacheGround(tile.groundKey,decodedGround);
    return {box:tile.box,ground:decodedGround,objects};
   }));
   diagnostics.lastDecodeMs=performance.now()-started;
   if(token!==generation||!valid())return false;
   const at=performance.now();publish(tiles,result.plan,result.done===result.total);diagnostics.lastPublishMs=performance.now()-at;diagnostics.published++;
   return true;
  }
  function toyScene(source,plan,box){
   return new Promise((resolve,reject)=>{
    rejectScene=reject;
    if(!worker){
     const owner=new Worker(new URL('live/worker.js?v='+(root.CrateWebConfig?.liveVersion||1),document.baseURI));globalThis.CrateCacheDebug?.attach(owner);
     worker=owner;
     const failed=e=>{
      if(worker!==owner)return;
      owner.terminate();worker=workerSource=workerPlan=null;
      const fail=rejectScene;rejectScene=null;fail?.(Error(e.message||'Unreadable map preview'));
     };
     owner.onerror=failed;owner.addEventListener('messageerror',failed);
    }
    const id=++request,sendSource=workerSource!==source,sendPlan=workerPlan!==plan;
    if(sendSource){workerSource=source;sourceKey++;}if(sendPlan){workerPlan=plan;planKey++;}
    worker.onmessage=({data})=>{
     if(data.id!==id)return;
     if(data.error){rejectScene=null;reject(Error(data.error));}
     else if(data.preview){rejectScene=null;resolve(root.CrateLiveArtwork.create(data.report,{preview:true}));}
    };
    const payload={id,preview:true,version:source.version,minerals:true,filename:'simulation-preview.map',source:sendSource?source:null,plan:sendPlan?plan:null,previewSourceKey:sourceKey,previewPlanKey:planKey,box};
    if(root.CrateLiveReportTransfer){const target=worker;root.CrateLiveReportTransfer.postSource(value=>target.postMessage(value),payload,{valid:()=>worker===target&&request===id}).catch(reject);}
    else worker.postMessage(payload);
   });
  }
  function crop(art,box){
   const result={box};
   for(const [name,image] of [['ground',art.im],['objects',art.objectImage]]){
    const c=document.createElement('canvas');c.width=box[2];c.height=box[3];
    root.CrateMapArtwork.draw(c.getContext('2d'),image,...box,0,0,c.width,c.height);
    result[name]=c;
   }
   return result;
  }
  async function native(url,plan,box,signal){
   const reply=await root.CrateLocalAPI.json('/api/maps/simulation-patch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({result:url,plan,box}),signal});
   const [ground,objects]=await Promise.all([decode(reply.ground),decode(reply.objects)]);
   return {...reply,ground,objects};
  }
  function affectedBoxes(points){
   const s=getState(),r=s.data.rendering,a=getArea(),size=512,boxes=new Map(unfinished);
   for(const c of points){
    const l=Math.max(0,c.px-180),t=Math.max(0,c.py-240),right=Math.min(r.width,c.px+180),bottom=Math.min(r.height,c.py+160);
    for(let y=Math.floor(t/size)*size;y<bottom;y+=size)for(let x=Math.floor(l/size)*size;x<right;x+=size){
     const box=[x,y,Math.min(size,r.width-x),Math.min(size,r.height-y)];
     boxes.set(box.join(','),box);
    }
   }
   const x=(a.x+a.w/2-s.x)/s.scale,y=(a.y+a.h/2-s.y)/s.scale;
   const distance=b=>(b[0]+b[2]/2-x)**2+(b[1]+b[3]/2-y)**2;
   return [...boxes.values()].sort((a,b)=>distance(a)-distance(b));
  }
  function bounds(points,r){
   let x=r.width,y=r.height,right=0,bottom=0;
   for(const c of points){
    x=Math.min(x,c.px-180);y=Math.min(y,c.py-240);
    right=Math.max(right,c.px+180);bottom=Math.max(bottom,c.py+160);
   }
   x=Math.max(0,Math.floor(x));y=Math.max(0,Math.floor(y));
   right=Math.min(r.width,Math.ceil(right));bottom=Math.min(r.height,Math.ceil(bottom));
   return right>x&&bottom>y?[x,y,right-x,bottom-y]:null;
  }
  async function paint(){timer=null;if(flight||!last)return;const {model,url,revision,bulk,plan}=last;
   const s=getState(),points=[...model.changesSince(visualPlan,plan,true)].map(key=>s.lookup.get(key)).filter(Boolean);
   const box=bounds(points,s.data.rendering);
   // The viewport determines tile order. A completed plan covers offscreen edits too.
   const progressive=unfinished.size>0||(bulk&&points.length>24)||(box&&box[2]*box[3]>3000000);
   const boxes=progressive?affectedBoxes(points):[];
   if(!box&&!boxes.length){if(last.appearance)onAppearancePending?.(false);return;}
   const token=generation,job={revision,progressive,tiles:boxes.length||1,controller:new AbortController()};flight=job;const start=performance.now();try{
   if(progressive){
    const art=job.art=root.CrateMapPlatform?.simulate?await toyScene(model.source,plan):null;
    for(let i=0;i<boxes.length;i++){
     if(token!==generation||last?.revision!==revision)return;
     const tile=art?(await art.renderTile?.(boxes[i])||crop(art,boxes[i])):await native(url,plan,boxes[i],job.controller.signal);
     if(token!==generation||last?.revision!==revision)return;
     const complete=i+1===boxes.length;
     unfinished.set(tile.box.join(','),tile.box);
     publish([tile],plan,complete);
     onProgress?.({revision,done:i+1,total:boxes.length});
     if(!complete)await new Promise(requestAnimationFrame);
    }
    unfinished.clear();
    return;
   }
   let patch;
   if(root.CrateMapPlatform?.simulate){const art=job.art=await toyScene(model.source,plan,box);patch=await art.renderTile?.(box)||crop(art,box);}
   else patch=await native(url,plan,box,job.controller.signal);
   if(token!==generation||last?.revision!==revision)return;const s=getState();publish([patch],plan);s.simulationVisualTiming={elapsedMs:Math.round(performance.now()-start),serverMs:patch.elapsedMs,paintedCells:patch.paintedCells};
  }catch(error){if(token===generation&&last?.revision===revision&&error.name!=='AbortError'){getState().simulationVisualError=error.message;console.warn('Local simulation artwork:',error.message);}}finally{job.art?.release?.();if(flight===job)flight=null;if(token===generation){if(last?.revision!==revision)timer=setTimeout(paint,0);else if(last.appearance)onAppearancePending?.(false);}}}
  // Native renders cannot be preempted by aborting fetch. Keep one in flight
  // and replace the single waiting target; never queue more server renders.
  // Toy workers can be terminated, so their obsolete computation stops too.
  function update(model,url,revision,bulk=false,plan=model.plan,appearance=false){if(last&&last.revision!==revision&&(last.appearance&&!appearance||appearance&&root.CrateMapPlatform?.simulate))cancelPending();last={model,url,revision,bulk,plan,appearance};if(appearance)onAppearancePending?.(true);if(!flight){clearTimeout(timer);timer=setTimeout(paint,16);}}
  async function ready(plan,valid=()=>true){
   const token=generation;
   const consolidate=()=>patches.size>64||flight?.tiles>64||[...patches.values()].reduce((sum,p)=>sum+p.box[2]*p.box[3]*8,0)>96*1024*1024;
   while(token===generation&&valid()&&(flight||timer)){if(consolidate())return false;await new Promise(resolve=>setTimeout(resolve,16));}
   if(consolidate())return false;
   return token===generation&&valid()&&!unfinished.size&&!getState().simulationVisualError&&JSON.stringify(visualPlan)===JSON.stringify(plan);
  }
  return {reset,update,ready,get checkpointPlan(){return unfinished.size?null:visualPlan;},finishPreview:cancelPending,cancelAppearance(){if(last?.appearance)cancelPending();},installTiles,groundKeys:()=>[...grounds.keys()],clearGrounds,get diagnostics(){return {...diagnostics,groundEntries:grounds.size,groundBytes,groundBudget,patches:patches.size};},get pending(){return !!flight||!!timer;},get progressivePending(){return !!flight?.progressive;}};
 }
 root.CrateSimulationVisual={create};
})(globalThis);
