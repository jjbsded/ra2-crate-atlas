/* Experimental local-file adapter. Does not intercept fetch or contact an API. */
(function(root){
 'use strict';
 const base=root.CrateMapPlatform,original={...base},records=new Map(),results=new Map(),compatible=new Map();let worker=null,workerRecord=null,sourceSerial=0,serial=0,pending=null;
 const local=url=>/\/(?:live|official)-results\//.test(new URL(url,document.baseURI).pathname),canonical=url=>new URL(url,document.baseURI).href;
 let reselectLocalMap=false,activeMap=null,sourceEpoch=0;
 const loadingSources=new Map();
 const mapKey=(hash,version)=>hash+'/'+version;
 function releaseOtherMaps(keep){
  const retained=r=>r===pending?.record||keep.has(mapKey(r.source?.sourceSha256,r.version));
  for(const [url,r] of records)if(!retained(r)){records.delete(url);results.delete(url);}
  for(const [key,r] of compatible)if(!retained(r))compatible.delete(key);
 }
 function setReselect(value){
  if(value===reselectLocalMap)return;
  reselectLocalMap=value;root.dispatchEvent(new Event('crate-live-reselect'));
 }
 function changed(){root.dispatchEvent(new Event('crate-live-busy'));}
 function cancel(){if(!pending)return;const job=pending;pending=null;worker?.postMessage({cancel:job.id});changed();job.reject(new DOMException('已取消 / Cancelled','AbortError'));}
 function compute(record,minerals,onProgress,plan=null,force=false,options={}){
  const stateKey=plan?JSON.stringify(plan):String(minerals);
  if(!force&&record.states.has(stateKey))return Promise.resolve(record.states.get(stateKey));
  if(pending)return Promise.reject(Error('已有计算进行中 / An analysis is already running'));
  if(!worker){
   const owner=new Worker(new URL('live/worker.js?v='+root.CrateWebConfig.liveVersion,document.baseURI));
   worker=owner;
   const fail=()=>{
    if(worker!==owner)return;
    const job=pending;pending=null;worker=null;workerRecord=null;owner.terminate();changed();
    job?.reject(Error('浏览器计算线程异常 / Analysis worker failed'));
   };
   owner.onerror=fail;owner.addEventListener('messageerror',fail);
   owner.onmessage=({data})=>{
    if(worker!==owner)return;
    const job=pending;if(!job||data.id!==job.id)return;
    if(data.progress!==undefined){job.onProgress?.({...data,message:root.CrateI18n?.message(data.message)||data.message});return;}
    try{data=root.CrateLiveReportTransfer.receive(job,data);if(!data)return;}
    catch(error){pending=null;changed();job.reject(error);return;}
    pending=null;changed();if(data.error){root.dispatchEvent(new CustomEvent('crate-live-error',{detail:data.errorDetails||{message:data.error}}));job.reject(Error(data.error));return;}
    const path=job.record.official&&!job.plan
     ?`official-results/${job.record.official.id}-${job.record.version}/${job.minerals?'ore':'clear'}/result.json`
     :`live-results/${data.report.metadata.sourceSha256}-${job.record.version}/${job.plan?'simulation-'+job.id:job.minerals?'ore':'clear'}/result.json`;
    data.report.precomputed={search:'search.bin'};
    if(data.source){job.record.source=data.source;delete job.record.bytes;}delete data.source;job.record.states.set(job.stateKey,path);records.set(canonical(path),job.record);results.set(canonical(path),data);
    const kept=[...results.keys()].filter(url=>records.get(url)===job.record&&new URL(url).pathname.includes('/simulation-'));
    while(kept.length>8){const old=kept.shift();results.delete(old);records.delete(old);for(const[k,v]of job.record.states)if(canonical(v)===old)job.record.states.delete(k);}
    workerRecord=job.record;job.resolve(path);
   };
  }
  return new Promise((resolve,reject)=>{
   const id=++serial,baseReport=options.baseRevision?[...results.values()].find(v=>v.report.probabilityRevision===options.baseRevision)?.report:null;
   pending={id,record,minerals,resolve,reject,onProgress,plan,stateKey,baseReport};
   const copy=record.source?null:record.bytes?.slice(),sendSource=workerRecord!==record;
   record.analysisKey??=++sourceSerial;workerRecord=null;changed();
   root.CrateLiveReportTransfer.postSource((data,transfer)=>worker.postMessage(data,transfer),{id,bytes:copy?.buffer,version:record.version,minerals,filename:record.filename,source:sendSource?record.source:null,sourceContext:record.source&&{simulationAssets:record.source.simulationAssets,allowOre:record.source.allowOre},analysisSourceKey:record.analysisKey,omitSource:!!record.source&&!!plan,chunkedReport:true,plan,force,baseRevision:baseReport?.probabilityRevision},{valid:()=>pending?.id===id,transfer:copy?[copy.buffer]:[]})
    .catch(error=>{if(pending?.id===id){pending=null;changed();reject(error);}});
  });
 }
 async function loadSource(url,epoch){const report=await original.readJSON(url),m=report.metadata;
  const [recipe,stock]=await Promise.all([original.readJSON(new URL('live/simulation/'+m.sourceSha256+'-'+m.version+'.json.gz',document.baseURI).href),original.readJSON(new URL('live/stock-'+m.version+'.json.gz',document.baseURI).href)]);
  const rules={...stock.rules};for(const[section,patch]of Object.entries(recipe.rules))rules[section]={...stock.rules[section],...patch};
  const source={schema:1,sourceSha256:m.sourceSha256,version:m.version,map:{...recipe.map,WAYPOINTS:recipe.map.WAYPOINTS||m.waypoints||{}},rules,art:stock.art,cells:report.cells};if(epoch===sourceEpoch||activeMap===mapKey(m.sourceSha256,m.version))records.set(canonical(url),{source,version:m.version,filename:m.filename,states:new Map()});return source;
 }
 function simulationSource(url){
  const key=canonical(url),known=records.get(key);
  if(known?.source)return Promise.resolve(known.source);
  if(loadingSources.has(key))return loadingSources.get(key);
  const work=loadSource(url,sourceEpoch).finally(()=>{if(loadingSources.get(key)===work)loadingSources.delete(key);});
  loadingSources.set(key,work);return work;
 }
 async function officialLayout(record,minerals,onProgress){
  const layout=minerals?'ore':'clear',scene=record.variant.scenes?.[layout];
  const cached=record.states.get(String(minerals));
  if(cached&&results.get(canonical(cached))?.report.metadata.officialMap)return cached;
  const [path,visual]=await Promise.all([compute(record,minerals,onProgress),scene?original.readJSON(scene.file):null]);
  const report=results.get(canonical(path))?.report;
  if(!report)throw new DOMException('Cancelled','AbortError');
  if(!report.metadata.officialMap){
   if(visual){
    root.CrateStaticCodec.applyVisual(report.cells,visual);
    Object.assign(report.rendering,scene.rendering);
   }
   const entry=record.official;
   report.metadata.officialMap={id:entry.id,label:entry.label,name:entry.name,mode:entry.mode,modeName:entry.modeName,modes:entry.modes,modeNames:entry.modeNames,menuVersions:entry.menuVersions,version:record.version,shared:entry.shared};
   report.metadata.displayName=entry.label;
  }
  return path;
 }
 Object.assign(base,{
  live:true,preload:false,
  official:async(id,version,minerals=true)=>{
   const catalog=await original.catalog(),entry=catalog.maps.find(e=>e.id===id||e.aliases?.includes(id)),variant=entry?.variants[version];
   if(catalog.liveOfficial){
    if(!variant)throw Error('Unknown official map or game version');
    const key=entry.id+':'+version;let record=compatible.get(key);
    if(!record){
     const response=await fetch(new URL('live/official/'+variant.inputSha256+'.map.gz',document.baseURI));
     if(!response.ok)throw Error('Official map HTTP '+response.status);
     let bytes=new Uint8Array(await response.arrayBuffer());
     if(bytes[0]===31&&bytes[1]===139)bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
     const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
     if(digest!==variant.inputSha256)throw Error('Official map checksum mismatch');
     record={bytes,version,filename:variant.file,states:new Map(),official:entry,variant};compatible.set(key,record);
    }
    return officialLayout(record,minerals);
   }
   if(!variant?.liveFrom)return original.official(id,version,minerals);
   const key=entry.id+':'+version;let record=compatible.get(key);
   if(!record){
    const donor=await original.official(entry.id,variant.liveFrom,minerals),source=await simulationSource(donor);
    const [recipe,stock]=await Promise.all([original.readJSON(new URL('live/simulation/'+source.sourceSha256+'-'+version+'.json.gz',document.baseURI).href),original.readJSON(new URL('live/stock-'+version+'.json.gz',document.baseURI).href)]);
    const rules={...stock.rules};for(const[section,patch]of Object.entries(recipe.rules))rules[section]={...stock.rules[section],...patch};
    record={source:{...source,version,map:recipe.map,rules,art:stock.art},version,filename:variant.file,states:new Map()};compatible.set(key,record);
   }
   const path=await compute(record,minerals),report=results.get(canonical(path)).report;
   report.metadata.officialMap={id:entry.id,label:entry.label,name:entry.name,mode:entry.mode,modeName:entry.modeName,modes:entry.modes,modeNames:entry.modeNames,menuVersions:entry.menuVersions,version,shared:entry.shared};report.metadata.displayName=entry.label;
   return path;
  },
  simulationSource,
  mapCommitted(meta){
   if(meta.liveComputed&&!meta.officialMap)setReselect(false);
   const key=mapKey(meta.sourceSha256,meta.version);
   if(activeMap!==key){activeMap=key;sourceEpoch++;loadingSources.clear();}
   releaseOtherMaps(new Set([activeMap]));
   if(!pending&&workerRecord&&mapKey(workerRecord.source?.sourceSha256,workerRecord.version)!==key){
    worker?.terminate();worker=null;workerRecord=null;
   }
  },
  regionNavigation:async(state,signal)=>{
   const source=await simulationSource(state.prepared?.url||state.baseUrl+'result.json');signal?.throwIfAborted();
   return new Promise((resolve,reject)=>{const task=new Worker(new URL('live/worker.js?v='+root.CrateWebConfig.liveVersion,document.baseURI));
    const finish=(fn,value)=>{signal?.removeEventListener('abort',abort);task.onerror=task.onmessage=null;task.removeEventListener('messageerror',failed);task.terminate();fn(value);},abort=()=>finish(reject,signal.reason||new DOMException('Cancelled','AbortError'));
    const failed=e=>finish(reject,Error(e.message||'Navigation worker failed'));
    signal?.addEventListener('abort',abort,{once:true});task.onerror=failed;task.addEventListener('messageerror',failed);
    task.onmessage=({data})=>data.error?finish(reject,Error(data.error)):finish(resolve,data.navigation);
    try{task.postMessage({navigationOnly:true,cells:state.data.cells,rules:source.rules,metadata:state.data.metadata});}
    catch(error){finish(reject,error);}
   });
  },
  probabilityPatch:(url,baseRevision)=>{const patch=results.get(canonical(url))?.probabilityDelta;return patch?.baseRevision===baseRevision?patch:null;},
  probabilityMaximum:url=>results.get(canonical(url))?.maximumNumerator,
  simulate:async(url,plan,onProgress,force=false,options={})=>{await simulationSource(url);const record=records.get(canonical(url));if(!record)throw new DOMException('Cancelled','AbortError');return compute(record,true,onProgress,plan,force,options);},
  terrain3dPatch:(context,options)=>context.data.metadata.liveComputed&&!context.data.rendering.original?root.CrateLiveArtwork.patch(context.data,context.cell,options):original.terrain3dPatch(context,options),
  upload:async(file,version,minerals,onProgress)=>{cancel();if(!/\.(map|yrm|mpr)$/i.test(file.name)||file.size>16*1024*1024)throw Error('请选择 16 MB 以内的 .map/.yrm/.mpr / Choose a text map under 16 MB');if(!['ra2','yr'].includes(version))version=/\.mpr$/i.test(file.name)?'ra2':'yr';const record={bytes:new Uint8Array(await file.arrayBuffer()),filename:file.name,version,states:new Map()};const result=await compute(record,minerals,onProgress);
   // The incoming report can still fail during artwork or data preparation.
   releaseOtherMaps(new Set([activeMap,mapKey(record.source.sourceSha256,version)]));return result;},
  readJSON:async(url,options)=>{options?.signal?.throwIfAborted();if(!local(url))return original.readJSON(url,options);const item=results.get(canonical(url));if(!item)throw Error('本地地图尚未载入，请重新选择文件 / Select the local map again');return item.report;},
  readBinary:async(url,options)=>{options?.signal?.throwIfAborted();if(!local(url))return original.readBinary(url,options);const item=results.get(canonical(url.replace(/search\.bin$/,'result.json')));if(!item)throw Error('Local origin records unavailable');return item.search;},
  minerals:async(source,enabled,onProgress)=>{if(!local(source))return original.minerals(source,enabled,onProgress);const record=records.get(canonical(source));if(!record)throw Error('请重新选择地图 / Select the map again');return record.official?officialLayout(record,enabled,onProgress):compute(record,enabled,onProgress);},
  initial:async search=>{const requested=new URLSearchParams(search).get('result'),data=await original.catalog();
   if(requested&&data.liveOfficial){
    const match=/^official-results\/([\w-]+)-(ra2|yr)\/(ore|clear)\/result\.json$/.exec(requested);
    if(match)return base.official(match[1],match[2],match[3]==='ore');
    const old=original.officialRoute(requested);if(old)return base.official(old.entry.id,old.version,old.layout==='ore');
   }
   setReselect(!!requested&&local(requested));
   if(requested&&!reselectLocalMap)return original.initial(search);const entry=data.maps.find(e=>e.id===data.default)||data.maps[0];return base.official(entry.id,entry.variants.yr?'yr':'ra2');},
  dispose:()=>{cancel();worker?.terminate();worker=null;workerRecord=null;activeMap=null;++sourceEpoch;loadingSources.clear();records.clear();results.clear();compatible.clear();original.dispose();},cancel
 });
 root.CrateLivePlatform={cancel,get busy(){return !!pending;},get reselectLocalMap(){return reselectLocalMap;}};
})(globalThis);
