/* Report preparation is independent of the viewer DOM. Only the latest
 * foreground load may commit; each layout owns its reusable source index. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 function applyRange(base,packet){
  if(packet.parent!==base.metadata.sourceSha256)throw Error('Map range source changed');
  const cells=base.cells.slice(),{fields}=packet;
  for(const [i,mask,...values] of packet.changes){
   const cell={...cells[i]};let cursor=0;
   for(let bit=0;bit<fields.length;bit++)if(mask&(1<<bit)){
    const value=values[cursor++];if(value==null)delete cell[fields[bit]];else cell[fields[bit]]=value;
   }
   cells[i]=cell;
  }
  const metadata={...base.metadata,...packet.metadata};
  for(const key of packet.removedMetadata||[])delete metadata[key];
  return {...base,...packet.computed,metadata,rendering:{...base.rendering,cameraRect:packet.cameraRect},cells};
 }
 // Speculation owns only compact handles. Displayed layouts keep their own LRU.
 function createRangePrefetch({indices,available,availableSlots,prepare,changed,idle,
   byteLimit=8*1024*1024,idleWork=root.CrateIdleWork}){
  const ready=new Map(),attempted=new Set();
  let bytes=0,fullAt=null,retry=null,retryMs=250,cancelIdle=null,active=null,closed=false;
  globalThis.CrateCacheDebug?.watch('ranges.prefetch',ready,()=>({entries:ready.size,bytes,limit:byteLimit}));
  const next=()=>indices().find(i=>!available(i)&&!ready.has(i)&&!attempted.has(i));
  function unschedule(){
   clearTimeout(retry);retry=null;
   cancelIdle?.();cancelIdle=null;
  }
  function pause(){
   unschedule();
   if(active&&!active.claimed){active.controller.abort();active=null;}
  }
  function trim(){
   while(ready.size>availableSlots()){
    const index=[...ready.keys()].pop();globalThis.CrateCacheDebug?.evict('ranges.prefetch',ready.get(index).bytes);bytes-=ready.get(index).bytes;ready.delete(index);fullAt=null;
   }
  }
  function schedule(){
   if(cancelIdle){idleWork.wake();return;}
   if(closed||retry!==null||root.document?.hidden||active||fullAt===bytes||ready.size>=availableSlots()||next()===undefined)return;
   cancelIdle=idleWork.schedule(run,idle);
  }
  function run(){
   cancelIdle=null;
   const i=next();
   if(closed||active||i===undefined||ready.size>=availableSlots())return;
   const task={index:i,controller:new AbortController(),claimed:false};
   active=task;
   task.promise=(async()=>{
    try{
     const value=await prepare(i,task.controller.signal);
     task.controller.signal.throwIfAborted();retryMs=250;
     if(!task.claimed){
      attempted.add(i);
      if(value&&bytes+value.bytes<=byteLimit){
       ready.set(i,value);bytes+=value.bytes;changed();
      }else if(value)fullAt=bytes;
     }
     return value;
    }catch(error){
     if(!task.controller.signal.aborted&&error?.name!=='AbortError'){
      // Another tab may own the native worker. Back off only after a busy
      // response, since this page cannot observe the other tab's completion.
      if(error?.status===409&&!task.claimed){
       retry=setTimeout(()=>{retry=null;schedule();},retryMs);retryMs=Math.min(4000,retryMs*2);
      }else attempted.add(i);
     }
     return null; // A manual request can always retry through the normal path.
    }finally{
     if(active===task)active=null;
     if(!closed&&!task.claimed&&!task.controller.signal.aborted)schedule();
    }
   })();
  }
  function take(i){
   unschedule();
   if(active?.index===i&&!active.controller.signal.aborted){active.claimed=true;return active.promise;}
   pause();
   const value=ready.get(i);
   if(value){ready.delete(i);bytes-=value.bytes;fullAt=null;}
   return value;
  }
  function close(){
   closed=true;unschedule();active?.controller.abort();ready.clear();bytes=0;
  }
  return {schedule,pause,take,trim,close,values:()=>ready.values()};
 }
 function createReader({fetch=(...args)=>root.fetch(...args),Image=root.Image,readJSON=null,readBinary=null,upgrade=null,
  createSources=(...args)=>root.CrateTransferOrigins.create(...args),fallbackArtwork=data=>root.CrateMapArtwork?.fallback?.(data)}={}){
  function prepared(url,data,im,objectImage){
   const base=url.slice(0,url.lastIndexOf('/')+1);
   let sourceIndex=null;
   function getSources(){
    if(!sourceIndex)sourceIndex=(readBinary?readBinary(base+(data.precomputed?.search||'search.bin')):fetch(base+'search.bin').then(async response=>{
     if(!response.ok)throw Error(_t('来源记录无法读取，请重新分析地图。'));
     return response.arrayBuffer();
    })).then(buffer=>createSources(data,buffer)).catch(error=>{sourceIndex=null;throw error;});
    return sourceIndex;
   }
   return {url,data,base,im,objectImage,getSources};
  }
  return async function read(url,{signal,upgraded=false,onMetadata=null,rangeBase=null}={}){
   if(rangeBase){
    let data;
    if(readJSON)data=await readJSON(url,{signal});
    else{
     const res=await fetch(url.replace(/result\.json$/,'range.json'),{signal});
     if(!res.ok)throw Error(_t('分析结果无法读取，请重新分析地图'));
     data=applyRange(rangeBase.data,await res.json());
    }
    if(root.CrateProbabilityDisplay?.mapAsync)await root.CrateProbabilityDisplay.mapAsync(data,{valid:()=>!signal?.aborted});
    signal?.throwIfAborted();return prepared(url,data,rangeBase.im,rangeBase.objectImage);
   }
   let data;
   if(readJSON)data=await readJSON(url,{signal});
   else{const response=await fetch(url,{cache:'no-store',signal});
    if(!response.ok)throw Error(_t('分析结果无法读取，请重新分析地图'));
    data=await response.json();}
   if(data.probability&&data.probability.model!=='finite-retry-v2'&&upgrade){
    if(upgraded)throw Error(_t('分析结果需要重新计算'));
    const current=await upgrade(url,{signal});signal?.throwIfAborted();return read(current,{signal,upgraded:true,onMetadata});
   }
   // v35 replaces the previous reference lighting on maps saved with map lighting off.
   const oldReferenceLighting=data.metadata?.useMapLighting===false&&data.rendering?.version<35;
   const oldLampArtwork=data.rendering?.version<40&&data.metadata?.useMapLighting!==false&&data.metadata?.sceneLighting?.lamps?.length;
   const artwork=data.rendering?.objects;
   const hasStructures=artwork?.categories?.STRUCTURES||artwork?.missing?.some(o=>o.id?.startsWith('STRUCTURES/'))||
    artwork?.hidden?.some(o=>o.id?.startsWith('STRUCTURES/'));
   const oldStructureArtwork=data.rendering?.version<37&&hasStructures;
   const oldSpriteWarnings=data.rendering?.version<38&&(
    artwork?.warnings?.some(s=>s.includes('缺少贴图 '))||artwork?.missing?.some(o=>o.reason?.includes('缺少贴图 ')));
   const oldTanks=upgrade&&data.rendering?.version<39&&data.metadata?.simulationPlan?.placements?.filter(o=>o.type==='MTNK'&&!o.onBridge);
   const tankCells=oldTanks?.length?new Set(oldTanks.map(o=>o.x+','+o.y)):null;
   const upgradeTanks=tankCells&&data.cells?.some(c=>c.slope&&tankCells.has(c.x+','+c.y));
   const oldPresets=data.rendering?.version<41&&data.metadata?.simulationPlan?.placements?.some(o=>root.CrateSimulationModel?.presetUnit(o));
   const oldTerrainOutline=data.rendering?.version<42&&!data.rendering.terrainOutline;
   const needsAnalysis=oldPresets||!data.metadata?.scenarioVersion||upgradeTanks||data.metadata?.previewOnly||data.metadata?.approximate&&!data.metadata.riskPredictionVersion;
   if(upgrade&&!upgraded&&(needsAnalysis||oldTerrainOutline||oldReferenceLighting||oldLampArtwork||oldStructureArtwork||oldSpriteWarnings)){
    try{
     const current=await upgrade(url,{signal,lightingOnly:!needsAnalysis,useMapLighting:data.metadata?.useMapLighting!==false});
     signal?.throwIfAborted();
     return await read(current,{signal,upgraded:true,onMetadata});
    }
    catch(error){if(signal?.aborted||error.name==='AbortError')throw error;data={...data,metadata:{...data.metadata,recoveryError:error.message,loadIssues:[...(data.metadata.loadIssues||[]),{message:_t('恢复分析失败，保留已读取的内容：')+error.message,count:1,cells:[]}]}};}
   }
   const base=url.slice(0,url.lastIndexOf('/')+1);
   _i18n?.diagnostics(data);
   if(!data.metadata||!Array.isArray(data.cells)||(!data.rendering?.image&&!data.rendering?.simplified&&!data.rendering?.original))throw Error(_t('地图分析结果不完整，请重新分析地图'));
   // Older Full reports used the stage-marked file hash for drafts. Only an
   // old noninitial stage needs its short source file to recover the map key.
   if(!readJSON&&data.metadata.viewRangeIndex>0&&!data.metadata.rangeFamilySha256&&root.crypto?.subtle){
    try{
     const res=await fetch(base+'source.map',{signal});
     if(res.ok){
      const bytes=new Uint8Array(await res.arrayBuffer());
      const suffix=new TextDecoder().decode(bytes.subarray(-40)).match(/\r\n;CrateAtlas-View=\d{1,5}\r\n$/);
      if(suffix){
       const digest=await root.crypto.subtle.digest('SHA-256',bytes.subarray(0,bytes.length-suffix[0].length));
       data.metadata.rangeFamilySha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      }
     }
    }catch(error){if(signal?.aborted)throw error;}
   }
   signal?.throwIfAborted();onMetadata?.(url,data);
   async function picture(name){
    if(!name)return null;
    const url=base+name+'?v='+(data.rendering.version||1);
    if(Image===root.Image&&root.CrateMapArtwork?.load)return root.CrateMapArtwork.load(url,{signal,legacyMatte:(data.rendering.version||1)<=22});
    const image=new Image();image.src=url;
    await image.decode();return image;
   }
   let im,objectImage;
   const artworkIssue=(error,layer)=>{if(signal?.aborted||error.name==='AbortError')throw error;data={...data,metadata:{...data.metadata,loadIssues:[...(data.metadata.loadIssues||[]),{message:_t('贴图加载失败：')+layer+' · '+error.message,category:'artwork',count:1,cells:[]}]}};};
   if(data.rendering.original){
    try{if(!root.CrateToyOriginal||!readJSON)throw Error('Original Toy artwork loader is unavailable');({im,objectImage}=await root.CrateToyOriginal.create(data,base,readJSON,{signal}));}catch(error){artworkIssue(error,'atlas');im=fallbackArtwork(data);if(!im)throw error;}
   }else if(data.rendering.simplified){
    try{if(data.rendering.simplified.version!==1||!root.CrateToyTerrain)throw Error('Unsupported Toy artwork format');({im,objectImage}=root.CrateToyTerrain.create(data));}catch(error){artworkIssue(error,'terrain');im=fallbackArtwork(data);if(!im)throw error;}
   }else{
    const layers=await Promise.allSettled([picture(data.rendering.image),data.rendering.objectImage===data.rendering.image?null:picture(data.rendering.objectImage)]);
    for(let i=0;i<layers.length;i++)if(layers[i].status==='rejected')artworkIssue(layers[i].reason,i?'objects':'ground');
    im=layers[0].status==='fulfilled'?layers[0].value:null;objectImage=data.rendering.objectImage===data.rendering.image?im:layers[1].status==='fulfilled'?layers[1].value:null;
    if(!im)im=fallbackArtwork(data);if(!im)throw layers[0].reason||Error(_t('地图贴图无法读取'));
   }
   signal?.throwIfAborted();
   if(root.CrateProbabilityDisplay?.mapAsync)await root.CrateProbabilityDisplay.mapAsync(data,{valid:()=>!signal?.aborted});
   signal?.throwIfAborted();
   return prepared(url,data,im,objectImage);
  };
 }
 function createLoader(read){
  let revision=0,controller=null;
  function invalidate(){++revision;controller?.abort();controller=null;}
  function request(url,prepared=null,options={}){
   invalidate();const ticket=revision;controller=new AbortController();
   return {ready:prepared?Promise.resolve(prepared):read(url,{...options,signal:controller.signal}),current:()=>ticket===revision};
  }
  return {request,invalidate};
 }
 const api={createReader,createLoader,applyRange,createRangePrefetch};root.CrateMapResults=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
