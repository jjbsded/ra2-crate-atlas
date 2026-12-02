/* Decoded terrain patches belong to one map result. WebGL objects belong to
 * an open viewer and are always released when that viewer closes. */
(function(root){
 'use strict';
 const width=7,idAt=(x,y)=>Math.floor(x/width)+','+Math.floor(y/width);
 function requestFor(source){
  // A nominal chunk center can be outside the diamond. Use a real cell and
  // include one extra row of neighbors for cliff faces across chunk seams.
  const mid=c=>Math.floor(c/width)*width+(width-1)/2,mx=mid(source[0].x),my=mid(source[0].y);
  const distance=c=>(c.x-mx)**2+(c.y-my)**2;
  const cell=source.reduce((a,b)=>{
   const delta=distance(b)-distance(a);
   return delta<0||delta===0&&(b.x<a.x||b.x===a.x&&b.y<a.y)?b:a;
  });
  const span=source.reduce((n,c)=>Math.max(n,Math.abs(c.x-cell.x),Math.abs(c.y-cell.y)),0);
  return {cell,radius:[4,6,8].find(n=>n>=span+1)};
 }
 function around(cell,lookup,reach){
  const tx=Math.floor(cell.x/width),ty=Math.floor(cell.y/width),tiles=[];
  for(let x=tx-reach;x<=tx+reach;x++)for(let y=ty-reach;y<=ty+reach;y++){
   const source=[];
   for(let i=x*width;i<(x+1)*width;i++)for(let j=y*width;j<(y+1)*width;j++){
    const c=lookup.get(i+','+j);if(c)source.push(c);
   }
   if(source.length)tiles.push({id:x+','+y,source,distance:(x-tx)**2+(y-ty)**2});
  }
  return tiles.sort((a,b)=>a.distance-b.distance);
 }
 // A request includes neighboring cells to resolve cliff faces. For those
 // neighbors only elevation, corners and cliff backing are needed after loading.
 function artworkFor(tile,result){
  const owned=result.cells.filter(c=>idAt(c.x,c.y)===tile.id);
  if(owned.length!==tile.source.length)throw Error(root.CrateI18n?.t('地形读取失败')||'Invalid terrain patch');
  const textureIds=new Set(),neighbors=new Set(),cells=owned.slice();
  for(const c of owned){
   textureIds.add(c.texture);textureIds.add(c.wallTexture);textureIds.add(c.wallFillTexture);
   for(const id of Object.values(c.walls||{}))textureIds.add(id);
   for(const d of c.decorations||[]){
    textureIds.add(d.texture);
    if(d.shadow)textureIds.add(d.shadow.texture);
    if(d.voxel){
     textureIds.add(d.voxel.light);
     for(const part of d.voxel.parts)for(const section of part.sections)textureIds.add(section.texture);
    }
   }
   neighbors.add((c.x-1)+','+c.y);neighbors.add((c.x+1)+','+c.y);
   neighbors.add(c.x+','+(c.y-1));neighbors.add(c.x+','+(c.y+1));
  }
  for(const c of result.cells)if(idAt(c.x,c.y)!==tile.id&&neighbors.has(c.x+','+c.y)){
   const {x,y,level,corners,wallTexture,wallTextureRect}=c;
   cells.push({x,y,level,corners,wallTexture,wallTextureRect});textureIds.add(wallTexture);
  }
  const textures={};
  for(const id of textureIds)if(id&&Object.hasOwn(result.textures,id))textures[id]=result.textures[id];
  const patch={cells,originalArt:result.originalArt,metadata:{missing:result.metadata.missing||[]}};
  return {patch,owned,textures};
 }
 function create({context,loadPatch,loadBatch,decode,idle,budget,interruptible,onInvalid}){
  const saved=new Map(),pending=new Map(),encoded=new Map(),shared=new Map(),batchTiles=new Map();
  const recentTextureIds=new Map(); // A bounded HTTP hint, independent of texture retention.
  const mib=1024*1024;
  const deviceGiB=globalThis.navigator?.deviceMemory||4;
  const normalBudget=budget??Math.min(1536,deviceGiB*96)*mib;
  let systemBudget=Infinity,batchAbort=null;
  let revision;
  function recordRevision(data){
   if(dead)throw new DOMException('Cancelled','AbortError');
   if(revision&&Object.hasOwn(data,'resourceRevision')&&revision!==data.resourceRevision){
    onInvalid?.();
    throw new DOMException('Terrain resources changed','AbortError');
   }
   if(Object.hasOwn(data,'resourceRevision'))revision=data.resourceRevision;
  }
  const groups=new Map();
  const attach=(name,group)=>{if(group)groups.set(name,group);else groups.delete(name);};
  let bytes=0,encodedBytes=0,sharedBytes=0,dead=false,plan=null,scheduled=null,background=null;
  const debug=globalThis.CrateCacheDebug;
  function limit(){
   if(budget!=null)return budget;
   const heap=globalThis.performance?.memory;
   // Keep room for active scene buffers and heap allocations during map edits.
   const room=heap?.jsHeapSizeLimit-heap?.usedJSHeapSize;
   const heapBudget=Number.isFinite(room)?Math.max(16*mib,(room+bytes+sharedBytes+encodedBytes)/2):Infinity;
   return Math.min(normalBudget,systemBudget,heapBudget);
  }
  debug?.watch('3d.budget',saved,()=>dead?{}:{limit:limit()});
  debug?.watch('3d.encoded',encoded,()=>({entries:encoded.size,bytes:encodedBytes}));
  debug?.watch('3d.decoded',saved,()=>({entries:saved.size,bytes}));
  debug?.watch('3d.textures',shared,()=>({entries:shared.size,bytes:sharedBytes}));
  const touch=(map,id,value)=>{map.delete(id);map.set(id,value);};
  function releaseRefs(refs){
   for(const [id,entry] of refs)if(--entry.refs===0&&shared.get(id)===entry){
    shared.delete(id);sharedBytes-=entry.size;
   }
  }
  function dropEncoded(id,capacity){
   const e=encoded.get(id);if(!e)return;
   if(capacity)debug?.evict('3d.encoded',e.size);
   encodedBytes-=e.size;encoded.delete(id);
  }
  function dropDecoded(id,capacity){
   const e=saved.get(id);if(!e)return;
   saved.delete(id);bytes-=e.size;
   if(capacity){
    debug?.evict('3d.decoded',e.size);
    // Demote only under pressure. A warm patch has just one metadata owner.
    if(e.art.compressedSize){
     encoded.set(id,{art:e.art,size:e.art.compressedSize});encodedBytes+=e.art.compressedSize;
    }
   }
   releaseRefs(e.refs);
  }
  function trim(task){
   const ceiling=limit();
   const total=()=>{let sum=bytes+encodedBytes+sharedBytes;for(const g of groups.values())sum+=g.total();return sum;};
   while(total()>ceiling){
    const candidates=[];
    if(encoded.size)candidates.push([encodedBytes/.12,()=>dropEncoded(encoded.keys().next().value,true)]);
    for(const g of groups.values())if(g.size())candidates.push([g.size()/g.share,()=>g.drop()]);
    // Speculation may only replace stale prefetch or old, unprotected views.
    let victim;
    for(const [id,e] of saved){
     if(task&&!task.demand&&(id===task.id||!plan||task.plan!==plan.token||
         e.demand&&!plan.protect||plan.protect?.(id)||!e.demand&&e.plan===plan.token))continue;
     if(victim===undefined)victim=id;
     if(!e.demand){victim=id;break;}
    }
    if(victim!==undefined)candidates.push([(bytes+sharedBytes)/.63,()=>dropDecoded(victim,true)]);
    if(!candidates.length)return false; // Active visible meshes/in-flight work are pinned.
    candidates.sort((a,b)=>b[0]-a[0]);candidates[0][1]();
   }
   return true;
  }
  async function decodeArt(art,refs){
   const fresh={}, waiting=[], indexed=[], loading=new Map();
   let privateBytes=0;
   for(const [id,src] of Object.entries(art.textures)){
    // Native IDs are hashes of the PNG. Toy IDs can be local to one chunk.
    const native=typeof src==='string',key=native?id:src;
    if(native&&!/^[0-9a-f]{16}$/.test(id)){fresh[id]=src;continue;}
    let e=shared.get(key);
    if(!e){
     e={src,refs:0,size:128+(native?2*src.length:0),image:null,ready:null};
     shared.set(key,e);sharedBytes+=e.size;fresh[id]=src;loading.set(id,e);
    }
    e.refs++;refs.push([key,e]);art.textures[id]=e.src;
    if(native){
     touch(recentTextureIds,id,true);
     if(recentTextureIds.size>160)recentTextureIds.delete(recentTextureIds.keys().next().value);
    }
    if(e.ready)waiting.push(e.ready);
    indexed.push([id,e]);
   }
   const local=[];
   if(Object.keys(fresh).length){
    const promise=Promise.resolve(decode(fresh)).then(images=>{
     for(const [id,img] of images){
      const e=loading.get(id);
      if(e){
       const pixels=4*img.width*img.height;e.image=img;e.size+=pixels;sharedBytes+=pixels;e.ready=null;
      }else{local.push([id,img]);privateBytes+=4*img.width*img.height+(typeof fresh[id]==='string'?2*fresh[id].length:0);}
     }
    });
    for(const e of loading.values())e.ready=promise;
    waiting.push(promise);
   }
   if(waiting.length)await Promise.all(waiting);
   return {images:[...local,...indexed.map(([id,e])=>[id,e.image])],privateBytes};
  }
  function prefetch(tiles){
   if(!loadBatch||dead||!tiles.length)return;
   const wanted=new Set(tiles.map(t=>t.id));
   for(const id of batchTiles.keys())if(!wanted.has(id))batchTiles.delete(id);
   if(batchAbort||batchTiles.size>=8)return;
   const take=tiles.filter(t=>!saved.has(t.id)&&!encoded.has(t.id)&&!pending.has(t.id)&&!batchTiles.has(t.id)).slice(0,8);
   if(take.length<2)return;
   const abort=new AbortController();batchAbort=abort;
   const known={};
   for(const id of recentTextureIds.keys()){const e=shared.get(id);if(e)known[id]=e.src;}
   const ready=loadBatch(context,take.map(t=>requestFor(t.source)),abort.signal,Object.keys(known)).then(data=>{
    // The snapshot keeps advertised pixels valid if another read is evicted in flight.
    recordRevision(data);Object.assign(data.textures,known);
    if(data.availableMemory>0)systemBudget=Math.max(16*mib,(data.availableMemory-512*mib)/5);
    return data;
   }).finally(()=>{if(batchAbort===abort)batchAbort=null;});
   take.forEach((tile,i)=>{
    const result=ready.then(data=>({...data.patches[i],textures:data.textures}));
    batchTiles.set(tile.id,result);result.catch(()=>{if(batchTiles.get(tile.id)===result)batchTiles.delete(tile.id);});
   });
  }
  function read(tile,demand=true){
   if(dead)return Promise.reject(new DOMException('Cancelled','AbortError'));
   const hit=saved.get(tile.id);
   if(hit){if(demand){hit.demand=true;hit.plan=null;touch(saved,tile.id,hit);}return Promise.resolve(hit.value);}
   const existing=pending.get(tile.id);
   if(existing&&!existing.abort.signal.aborted){
    if(demand){existing.demand=true;existing.resume?.();}return existing.ready;
   }
   if(demand&&interruptible&&background&&!background.demand)background.abort.abort();
   const task={id:tile.id,abort:new AbortController(),demand,plan:plan?.token};pending.set(tile.id,task);
   const signal=task.abort.signal;
   task.ready=Promise.resolve().then(async()=>{
    signal.throwIfAborted();
    const compressed=encoded.get(tile.id);
    let art=compressed?.art,raw;
    if(!art){
     const {cell,radius}=requestFor(tile.source);
     const batched=batchTiles.get(tile.id);batchTiles.delete(tile.id);
     if(batched){try{raw=await batched;}catch{signal.throwIfAborted();}}
     raw??=await loadPatch({...context,cell},{radius,signal,attachMemory:attach,ownsCell:c=>idAt(c.x,c.y)===tile.id});signal.throwIfAborted();recordRevision(raw);
    }
    // A native request already sent can finish during an edit. Defer its
    // decode until idle, unless the viewer now needs this same patch.
    if(!task.demand&&idle?.blocked){
     await new Promise(resolve=>{
      const resume=()=>{cancel();signal.removeEventListener('abort',resume);task.resume=null;resolve();};
      const cancel=idle.schedule(resume);task.resume=resume;signal.addEventListener('abort',resume,{once:true});
     });
     signal.throwIfAborted();
    }
    if(!art){
     art=artworkFor(tile,raw);art.metadataBytes=2*JSON.stringify(art.patch).length+1024;
    }
    const refs=[];
    let decoded;
    try{decoded=await decodeArt(art,refs);signal.throwIfAborted();}
    catch(error){releaseRefs(refs);if(compressed)dropEncoded(tile.id,false);throw error;}
    const {patch,owned}=art,value={patch,owned,images:decoded.images};
    if(!compressed){
     const src=Object.values(art.textures);
     art.compressedSize=src.length&&src.every(v=>typeof v==='string')?
      art.metadataBytes+src.reduce((n,v)=>n+2*v.length,0):0;
    }else dropEncoded(tile.id,false);
    const size=art.metadataBytes+decoded.privateBytes;
    if(size>limit()){releaseRefs(refs);return value;}
    saved.set(tile.id,{value,art,refs,size,demand:task.demand,plan:task.plan});bytes+=size;
    if(!trim(task))dropDecoded(tile.id,false);
    return value;
   }).finally(()=>{if(pending.get(tile.id)===task)pending.delete(tile.id);});
   return task.ready;
  }
  function schedule(){
   if(!idle||dead||!plan||background||scheduled)return;
   scheduled=idle.schedule(()=>{
    scheduled=null;const current=plan;
    current.queue??=current.list();
    let tile;
    while((tile=current.queue.shift())&&saved.has(tile.id)){}
    if(!tile)return;
    const work=read(tile,false);background=pending.get(tile.id);
    work.then(()=>{
     if(!saved.has(tile.id))current.queue=[]; // No room for further speculation.
    },error=>{
     if(error.name==='AbortError')current.queue.unshift(tile);
     else current.queue=[];
    }).finally(()=>{background=null;schedule();});
   });
  }
  const unsubscribe=idle?.subscribe(blocked=>{
   if(blocked&&interruptible&&background&&!background.demand)background.abort.abort();
  });
  function warm(key,list,protect){
   if(dead||key===plan?.key)return;
   scheduled?.();scheduled=null;
   plan=list?{key,list,protect,token:Symbol(),queue:null}:null;schedule();
  }
  function dispose(){
   dead=true;scheduled?.();unsubscribe?.();plan=null;
   for(const task of pending.values())task.abort.abort();
   batchAbort?.abort();batchTiles.clear();pending.clear();
   for(const id of saved.keys())dropDecoded(id,false);
   encoded.clear();recentTextureIds.clear();encodedBytes=0;groups.clear();
  }
  return {get revision(){return revision;},read,warm,dispose,prefetch,trim,attachMemory:attach,has:id=>saved.has(id),buffered:id=>batchTiles.has(id)};
 }
 const api={width,idAt,requestFor,around,create};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CrateTerrain3DCache=api;
})(typeof globalThis!=='undefined'?globalThis:this);
