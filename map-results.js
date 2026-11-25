/* Report preparation is independent of the viewer DOM. Only the latest
 * foreground load may commit; each layout owns its reusable source index. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 function createReader({fetch=(...args)=>root.fetch(...args),Image=root.Image,readJSON=null,readBinary=null,upgrade=null,
  createSources=(...args)=>root.CrateTransferOrigins.create(...args),fallbackArtwork=data=>root.CrateMapArtwork?.fallback?.(data)}={}){
  return async function read(url,{signal,upgraded=false,onMetadata=null}={}){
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
   const artwork=data.rendering?.objects;
   const hasStructures=artwork?.categories?.STRUCTURES||artwork?.missing?.some(o=>o.id?.startsWith('STRUCTURES/'))||
    artwork?.hidden?.some(o=>o.id?.startsWith('STRUCTURES/'));
   const oldStructureArtwork=data.rendering?.version<37&&hasStructures;
   const oldSpriteWarnings=data.rendering?.version<38&&(
    artwork?.warnings?.some(s=>s.includes('缺少贴图 '))||artwork?.missing?.some(o=>o.reason?.includes('缺少贴图 ')));
   const oldTanks=upgrade&&data.rendering?.version<39&&data.metadata?.simulationPlan?.placements?.filter(o=>o.type==='MTNK'&&!o.onBridge);
   const tankCells=oldTanks?.length?new Set(oldTanks.map(o=>o.x+','+o.y)):null;
   const upgradeTanks=tankCells&&data.cells?.some(c=>c.slope&&tankCells.has(c.x+','+c.y));
   const needsAnalysis=upgradeTanks||data.metadata?.previewOnly||data.metadata?.approximate&&!data.metadata.riskPredictionVersion;
   if(upgrade&&!upgraded&&(needsAnalysis||oldReferenceLighting||oldStructureArtwork||oldSpriteWarnings)){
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
   let sourceIndex=null;
   function getSources(){
    if(!sourceIndex)sourceIndex=(readBinary?readBinary(base+(data.precomputed?.search||'search.bin')):fetch(base+'search.bin').then(async response=>{
     if(!response.ok)throw Error(_t('来源记录无法读取，请重新分析地图。'));
     return response.arrayBuffer();
    })).then(buffer=>createSources(data,buffer)).catch(error=>{sourceIndex=null;throw error;});
    return sourceIndex;
   }
   return {url,data,base,im,objectImage,getSources};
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
 const api={createReader,createLoader};root.CrateMapResults=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
