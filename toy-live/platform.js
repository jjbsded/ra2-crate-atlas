/* Experimental local-file adapter. Does not intercept fetch or contact an API. */
(function(root){
 'use strict';
 const base=root.CrateMapPlatform,original={...base},records=new Map(),results=new Map(),compatible=new Map();let worker=null,workerRecord=null,sourceSerial=0,serial=0,pending=null;
 globalThis.CrateCacheDebug?.track('toy.compatible',compatible,undefined);
 globalThis.CrateCacheDebug?.track('toy.layouts',results,undefined);
 globalThis.CrateCacheDebug?.track('toy.sources',records,undefined);
 const local=url=>/\/(?:live|official)-results\//.test(new URL(url,document.baseURI).pathname),canonical=url=>new URL(url,document.baseURI).href;
 let reselectLocalMap=false,activeMap=null,sourceEpoch=0;
 const loadingSources=new Map();
 const mapKey=(hash,version)=>hash+'/'+version;
 let rangeWorker=null,rangeParent=null,rangeJob=null,rangeUrls=new Set();
 function closeRangeWorker(){
  rangeJob?.reject(new DOMException('Cancelled','AbortError'));rangeJob=null;
  rangeWorker?.terminate();rangeWorker=null;rangeParent=null;
 }
 function rangeRequest(owner,message,signal){
  signal?.throwIfAborted();
  let abort;
  return new Promise((resolve,reject)=>{
   rangeJob?.reject(new DOMException('Superseded','AbortError'));
   const id=++serial;
   rangeJob={id,owner,resolve,reject};
   abort=()=>{
    if(rangeJob?.id!==id)return;
    rangeJob=null;reject(signal?.reason||new DOMException('Foreground analysis','AbortError'));
    if(owner===rangeWorker)closeRangeWorker();
    else if(owner===worker&&!pending){owner.terminate();worker=null;workerRecord=null;}
   };
   if(signal)rangeJob.cancelWarm=abort;
   signal?.addEventListener('abort',abort,{once:true});
   try{owner.postMessage({...message,id});}
   catch(error){rangeJob=null;reject(error);}
  }).finally(()=>signal?.removeEventListener('abort',abort));
 }
 function finishRange(owner,data){
  const task=rangeJob;
  if(!task||task.owner!==owner||task.id!==data.id)return false;
  rangeJob=null;
  if(data.error)task.reject(Error(data.error));else task.resolve(data);
  return true;
 }
 async function evaluateRange(record,report,index,hash,signal){
  const compact=!!signal;
  const rules=record.source.rules,crate=rules.CRATERULES||{};
  const costSections=['CRATERULES','CLEAR','ROAD','WATER','ROCK','WALL','TIBERIUM','BEACH','ROUGH','ICE','RAILROAD','TUNNEL','WEEDS',
   (crate.CRATEIMG||'CRATE').toUpperCase(),(crate.WATERCRATEIMG||'WCRATE').toUpperCase()];
  const rangeRules=Object.fromEntries(costSections.map(k=>[k,rules[k]]));
  const parent=report.metadata.sourceSha256;
  // The regular worker already has the unmodified local report. Baked official
  // visuals can replace its cell fields on the page and need the page baseline.
  if(!rangeWorker&&worker&&!pending&&!record.official&&report.probabilityRevision){
   const result=await rangeRequest(worker,{rangeRevision:report.probabilityRevision,parent,index,hash,rules:rangeRules,compact},signal);
   if(!result.rangeMiss)return result;
  }
  const first=rangeParent!==report;
  if(first){
   closeRangeWorker();rangeWorker=new Worker(new URL('live/worker.js?v='+root.CrateWebConfig.liveVersion,document.baseURI));globalThis.CrateCacheDebug?.attach(rangeWorker);
   const owner=rangeWorker;
   owner.onerror=owner.onmessageerror=()=>{
    if(rangeWorker!==owner)return;
    rangeJob?.reject(Error('Map range worker failed'));closeRangeWorker();
   };
   owner.onmessage=({data})=>finishRange(owner,data);
  }
  // Fall back to a numerical snapshot when the original report was evicted.
  const fields='x y level slope higher land rawLand postLand track float foot bridge occupied wall primary status removable overlayName rockTransition riskKnown assumedRetry usable candidate marked potentialMarked clearance terms probability multiplier oneAttemptProbability cameraCoverage visibleBand'.split(' ');
  const owner=rangeWorker,header={metadata:report.metadata,origin:report.rendering.origin,rules:rangeRules};
  const cellFields=c=>{const row={};for(const f of fields)if(c[f]!==undefined)row[f]=c[f];return row;};
  try{
   let rangeBase=null;
   if(first&&compact){
    // Yield between small structured clones when the retained analysis is unavailable.
    owner.postMessage({rangeSeed:header});
    for(let at=0;at<report.cells.length;at+=384){
     signal.throwIfAborted();
     if(rangeWorker!==owner)throw new DOMException('Map changed','AbortError');
     owner.postMessage({rangeCells:report.cells.slice(at,at+384).map(cellFields)});
     await new Promise(resolve=>setTimeout(resolve,0));
    }
   }else if(first)rangeBase={...header,cells:report.cells.map(cellFields)};
   signal?.throwIfAborted();
   if(rangeWorker!==owner)throw new DOMException('Map changed','AbortError');
   rangeParent=report;
   return await rangeRequest(owner,{rangeOnly:true,rangeBase,parent,index,hash,compact},signal);
  }
  finally{if(compact&&owner===rangeWorker&&!rangeJob)closeRangeWorker();}
 }
 function releaseOtherMaps(keep){
  for(const url of rangeUrls){const r=records.get(url);if(r)keep.add(mapKey(r.source.sourceSha256,r.version));}
  const retained=r=>r===pending?.record||keep.has(mapKey(r.source?.sourceSha256,r.version));
  for(const [url,r] of records)if(!retained(r)){records.delete(url);results.delete(url);}
  for(const [key,r] of compatible)if(!retained(r))compatible.delete(key);
 }
 function setReselect(value){
  if(value===reselectLocalMap)return;
  reselectLocalMap=value;root.dispatchEvent(new Event('crate-live-reselect'));
 }
 function changed(){root.dispatchEvent(new Event('crate-live-busy'));}
 let queueTail=Promise.resolve(),queueGeneration=0;
 function cancel(){queueGeneration++;if(!pending)return;const job=pending;pending=null;worker?.postMessage({cancel:job.id});changed();job.reject(new DOMException('已取消 / Cancelled','AbortError'));}
 function compute(record,minerals,onProgress,plan=null,force=false,options={}){
  const generation=queueGeneration;
  const result=queueTail.then(()=>{
   options.signal?.throwIfAborted();
   if(generation!==queueGeneration)throw new DOMException('Cancelled','AbortError');
   options.accepted?.();
   return runCompute(record,minerals,onProgress,plan,force,options);
  });
  queueTail=result.then(()=>{},()=>{});
  return result;
 }
 function runCompute(record,minerals,onProgress,plan,force,options){
  const stateKey=plan?JSON.stringify(plan):String(minerals);
  if(!force&&record.states.has(stateKey))return Promise.resolve(record.states.get(stateKey));
  rangeJob?.cancelWarm?.();
  if(!worker){
   const owner=new Worker(new URL('live/worker.js?v='+root.CrateWebConfig.liveVersion,document.baseURI));globalThis.CrateCacheDebug?.attach(owner);
   worker=owner;
   const fail=()=>{
    if(worker!==owner)return;
    if(rangeJob?.owner===owner){rangeJob.reject(Error('Map range worker failed'));rangeJob=null;}
    const job=pending;pending=null;worker=null;workerRecord=null;owner.terminate();changed();
    job?.reject(Error('浏览器计算线程异常 / Analysis worker failed'));
   };
   owner.onerror=fail;owner.addEventListener('messageerror',fail);
   owner.onmessage=({data})=>{
    if(worker!==owner||finishRange(owner,data))return;
    const job=pending;if(!job||data.id!==job.id)return;
    if(data.progress!==undefined){job.onProgress?.({...data,message:root.CrateI18n?.message(data.message)||data.message});return;}
    try{data=root.CrateLiveReportTransfer.receive(job,data);if(!data)return;}
    catch(error){pending=null;changed();job.reject(error);return;}
    pending=null;changed();if(data.error){root.dispatchEvent(new CustomEvent('crate-live-error',{detail:data.errorDetails||{message:data.error}}));job.reject(Error(data.error));return;}
    const path=job.record.official&&!job.plan
     ?`official-results/${job.record.official.id}-${job.record.version}/${job.minerals?'ore':'clear'}/result.json`
     :`live-results/${data.report.metadata.sourceSha256}-${job.record.version}/${job.plan?'simulation-'+job.id:job.minerals?'ore':'clear'}/result.json`;
    data.report.precomputed={search:'search.bin'};
    if(data.source){
     if(data.report.metadata.viewRanges&&job.record.bytes&&!job.record.rangeOriginal)job.record.rangeOriginal=job.record.bytes;
     job.record.source=data.source;delete job.record.bytes;
    }delete data.source;job.record.states.set(job.stateKey,path);records.set(canonical(path),job.record);results.set(canonical(path),data);
    const kept=[...results.keys()].filter(url=>records.get(url)===job.record&&new URL(url).pathname.includes('/simulation-'));
    while(kept.length>8){const old=kept.shift();if(results.delete(old))globalThis.CrateCacheDebug?.evict('toy.layouts');if(records.delete(old))globalThis.CrateCacheDebug?.evict('toy.sources');for(const[k,v]of job.record.states)if(canonical(v)===old)job.record.states.delete(k);}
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
 function bytesForRange(original,index){
  const tail=new TextDecoder().decode(original.subarray(-40)),marker=tail.match(/\r\n;CrateAtlas-View=\d{1,5}\r\n$/);
  const raw=marker?original.subarray(0,original.length-marker[0].length):original;
  if(!index)return raw;
  const suffix=new TextEncoder().encode('\r\n;CrateAtlas-View='+index+'\r\n'),bytes=new Uint8Array(raw.length+suffix.length);
  bytes.set(raw);bytes.set(suffix,raw.length);
  return bytes;
 }
 async function officialLayout(record,minerals,onProgress,options={}){
  const cached=record.states.get(String(minerals));
  if(cached&&results.get(canonical(cached))?.report.metadata.officialMap){options.signal?.throwIfAborted();options.accepted?.();return cached;}
  const path=await compute(record,minerals,onProgress,null,false,options);
  const report=results.get(canonical(path))?.report;
  if(!report)throw new DOMException('Cancelled','AbortError');
  if(!report.metadata.officialMap){
   const entry=record.official;
   report.metadata.officialMap={id:entry.id,label:entry.label,name:entry.name,mode:entry.mode,modeName:entry.modeName,modes:entry.modes,modeNames:entry.modeNames,menuVersions:entry.menuVersions,sourceVersion:record.sourceVersion||record.version,version:record.version,shared:entry.shared};
   report.metadata.displayName=entry.label;
  }
  return path;
 }
 Object.assign(base,{
  live:true,preload:false,
  official:async(id,version,minerals=true,sourceVersion=null,signal,accepted)=>{
   const catalog=await original.catalog(),entry=catalog.maps.find(e=>e.id===id||e.aliases?.includes(id)),variant=entry?.variants[version];
   signal?.throwIfAborted();
   if(catalog.liveOfficial){
    // A forced engine uses the original map bytes with its own rules and live artwork.
    const input=variant||entry?.variants[sourceVersion];
    if(!input)throw Error('Unknown official map or game version');
    const key=entry.id+':'+version;let record=compatible.get(key);
    if(!record){
     const response=await fetch(new URL('live/official/'+input.inputSha256+'.map.gz',document.baseURI),{signal,priority:'high'});
     if(!response.ok)throw Error('Official map HTTP '+response.status);
     let bytes=new Uint8Array(await response.arrayBuffer());
     if(bytes[0]===31&&bytes[1]===139)bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
     const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
     if(digest!==input.inputSha256)throw Error('Official map checksum mismatch');
     record={bytes,version,sourceVersion:variant?version:sourceVersion,filename:input.file,states:new Map(),official:entry};compatible.set(key,record);
    }
    return officialLayout(record,minerals,null,{signal,accepted});
   }
   if(!variant?.liveFrom){accepted?.();return original.official(id,version,minerals);}
   const key=entry.id+':'+version;let record=compatible.get(key);
   if(!record){
    const donor=await original.official(entry.id,variant.liveFrom,minerals),source=await simulationSource(donor);
    const [recipe,stock]=await Promise.all([original.readJSON(new URL('live/simulation/'+source.sourceSha256+'-'+version+'.json.gz',document.baseURI).href),original.readJSON(new URL('live/stock-'+version+'.json.gz',document.baseURI).href)]);
    const rules={...stock.rules};for(const[section,patch]of Object.entries(recipe.rules))rules[section]={...stock.rules[section],...patch};
    record={source:{...source,version,map:recipe.map,rules,art:stock.art},version,filename:variant.file,states:new Map()};compatible.set(key,record);
   }
   const path=await compute(record,minerals,null,null,false,{signal,accepted}),report=results.get(canonical(path)).report;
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
    if(rangeJob?.owner===worker){rangeJob.reject(new DOMException('Map changed','AbortError'));rangeJob=null;}
    worker?.terminate();worker=null;workerRecord=null;
   }
  },
  regionNavigation:async(state,signal)=>{
   const source=await simulationSource(state.prepared?.url||state.baseUrl+'result.json');signal?.throwIfAborted();
   return new Promise((resolve,reject)=>{const task=new Worker(new URL('live/worker.js?v='+root.CrateWebConfig.liveVersion,document.baseURI));globalThis.CrateCacheDebug?.attach(task);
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
  simulate:async(url,plan,onProgress,force=false,options={})=>{const generation=queueGeneration;await simulationSource(url);const record=records.get(canonical(url));if(!record||generation!==queueGeneration)throw new DOMException('Cancelled','AbortError');return compute(record,true,onProgress,plan,force,options);},
  terrain3dPatch:(context,options)=>context.data.metadata.liveComputed&&!context.data.rendering.original?root.CrateLiveArtwork.patch(context.data,context.cell,options):original.terrain3dPatch(context,options),
  async reanalyzeVersion(url,version,minerals,onProgress){
   const previous=records.get(canonical(url));
   if(!previous)throw Error('请重新选择地图 / Select the map again');
   let bytes=previous.rangeOriginal&&bytesForRange(previous.rangeOriginal,previous.source.viewRangeIndex??0);
   if(!bytes&&previous.file)bytes=new Uint8Array(await previous.file.arrayBuffer());
   if(!bytes&&previous.official){
    const response=await fetch(new URL('live/official/'+previous.source.sourceSha256+'.map.gz',document.baseURI));
    if(!response.ok)throw Error('Official map HTTP '+response.status);
    bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes[0]===31&&bytes[1]===139)bytes=new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
   }
   if(!bytes)throw Error('请重新选择地图 / Select the map again');
   const record={file:previous.file,bytes,version,filename:previous.filename,states:new Map(),official:previous.official,sourceVersion:previous.sourceVersion||previous.version,
    variant:previous.official?.variants[version]?.inputSha256===previous.source.sourceSha256?previous.official.variants[version]:{}};
   return record.official?officialLayout(record,minerals,onProgress):compute(record,minerals,onProgress);
  },
  upload:async(file,version,minerals,onProgress)=>{cancel();if(!/\.(map|yrm|mpr)$/i.test(file.name)||file.size>16*1024*1024)throw Error('请选择 16 MB 以内的 .map/.yrm/.mpr / Choose a text map under 16 MB');if(!['ra2','yr'].includes(version))version=/\.mpr$/i.test(file.name)?'ra2':'yr';const record={bytes:new Uint8Array(await file.arrayBuffer()),filename:file.name,file,version,states:new Map()};const result=await compute(record,minerals,onProgress);
   // The incoming report can still fail during artwork or data preparation.
   releaseOtherMaps(new Set([activeMap,mapKey(record.source.sourceSha256,version)]));return result;},
  readJSON:async(url,options)=>{options?.signal?.throwIfAborted();if(!local(url))return original.readJSON(url,options);const item=results.get(canonical(url));if(!item)throw Error('本地地图尚未载入，请重新选择文件 / Select the local map again');return item.report;},
  readBinary:async(url,options)=>{options?.signal?.throwIfAborted();if(!local(url))return original.readBinary(url,options);const item=results.get(canonical(url.replace(/search\.bin$/,'result.json')));if(!item)throw Error('Local origin records unavailable');return item.search;},
  retainRanges(urls){rangeUrls=new Set(urls.map(canonical));if(!urls.length)closeRangeWorker();},
  prepareRange:async(url,index,signal)=>{
   const record=records.get(canonical(url)),baseReport=results.get(canonical(url))?.report,meta=baseReport?.metadata;
   if(!record?.rangeOriginal||!meta?.viewRanges?.[index])throw Error('无效的地图范围 / Invalid map bounds');
   const bytes=bytesForRange(record.rangeOriginal,index);
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
   signal?.throwIfAborted();
   const stage=await evaluateRange(record,baseReport,index,hash,signal);
   return {stage,hash,bytes:stage.packed?stage.packet.size+stage.search.size:0};
  },
  viewRange:async(url,index,prepared)=>{
   const {hash,stage}=prepared||await base.prepareRange(url,index);
   const record=records.get(canonical(url)),baseReport=results.get(canonical(url))?.report;
   if(!record||!baseReport)throw new DOMException('Map changed','AbortError');
   let {packet,maximumNumerator,search}=stage;
   if(stage.packed){
    const unzip=blob=>new Response(blob.stream().pipeThrough(new DecompressionStream('gzip')));
    [[packet,maximumNumerator],search]=await Promise.all([unzip(packet).json(),unzip(search).arrayBuffer()]);
   }
   if(records.get(canonical(url))!==record)throw new DOMException('Map changed','AbortError');
   const report=root.CrateMapResults.applyRange(baseReport,packet),minerals=baseReport.metadata.mineralsEnabled!==false;
   const path='live-results/'+hash+'-'+record.version+'/'+(minerals?'ore':'clear')+'/result.json';
   report.probabilityRevision='toy:range:'+stage.id;
   const lookup=new Map(report.cells.map(c=>[c.y*512+c.x,c]));
   report.metadata.rangeFamilySha256=record.source.rangeFamilySha256||baseReport.metadata.rangeFamilySha256||baseReport.metadata.sourceSha256;
   const source={...record.source,rangeFamilySha256:report.metadata.rangeFamilySha256,sourceSha256:hash,viewRangeIndex:index,
    cells:record.source.cells.map(c=>{const usable=lookup.get(c.y*512+c.x)?.usable??false;return usable===c.usable?c:{...c,usable};})};
   const next={source,file:record.file,rangeOriginal:record.rangeOriginal,version:record.version,filename:record.filename,states:new Map([[String(minerals),path]])};
   results.set(canonical(path),{report,search,maximumNumerator});records.set(canonical(path),next);return path;
  },
  minerals:async(source,enabled,onProgress)=>{if(!local(source))return original.minerals(source,enabled,onProgress);const record=records.get(canonical(source));if(!record)throw Error('请重新选择地图 / Select the map again');return record.official?officialLayout(record,enabled,onProgress):compute(record,enabled,onProgress);},
  initial:async search=>{const requested=new URLSearchParams(search).get('result');
   if(!requested)return null;
   const data=await original.catalog();
   if(data.liveOfficial){
    const match=/^official-results\/([\w-]+)-(ra2|yr)\/(ore|clear)\/result\.json$/.exec(requested);
    if(match){
     const entry=data.maps.find(e=>e.id===match[1]||e.aliases?.includes(match[1]));
     return base.official(match[1],match[2],match[3]==='ore',entry&&Object.keys(entry.variants)[0]);
    }
    const old=original.officialRoute(requested);if(old)return base.official(old.entry.id,old.version,old.layout==='ore');
   }
   setReselect(local(requested));
   return reselectLocalMap?null:original.initial(search);},
  dispose:()=>{closeRangeWorker();rangeUrls.clear();cancel();worker?.terminate();worker=null;workerRecord=null;activeMap=null;++sourceEpoch;loadingSources.clear();records.clear();results.clear();compatible.clear();original.dispose();},cancel
 });
 root.CrateLivePlatform={cancel,get busy(){return !!pending;},get reselectLocalMap(){return reselectLocalMap;}};
})(globalThis);
