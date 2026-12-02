(function(root){
 'use strict';
 let loaded,active=0;const images=new Map(),waiting=[];
 let imageBytes=0;
 globalThis.CrateCacheDebug?.watch('sim.images',images,()=>({entries:images.size,bytes:imageBytes}));
 async function limited(fn){if(active>=3)await new Promise(resolve=>waiting.push(resolve));active++;try{return await fn();}finally{active--;waiting.shift()?.();}}
 const catalog=()=>loaded||(loaded=(root.CrateMapPlatform?root.CrateMapPlatform.readJSON('simulation-assets/catalog.json'):fetch('simulation-assets/catalog.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Simulation materials unavailable');return r.json();})).catch(e=>{loaded=null;throw e;}));
 async function prepare(source){const data=await catalog(),version=['ra2','yr'].includes(source.version)?source.version:'yr',scope=data.scopes[version+'/'+source.map.MAP.THEATER.toUpperCase()];source.simulationAssets={...scope,labels:data.labels?.[version]||{},allowOre:source.allowOre||scope?.allowOre||{}};return data;}
 async function image(record){if(!record)return null;if(!images.has(record.file))images.set(record.file,limited(async()=>{const im=new Image();im.src=new URL('simulation-assets/'+record.file,document.baseURI).href;await im.decode();imageBytes+=im.naturalWidth*im.naturalHeight*4;return im;}).catch(e=>{images.delete(record.file);throw e;}));return {...record,image:await images.get(record.file)};}
 async function get(source,choice,{icon=false,frame=0}={}){const data=await catalog(),version=!choice.presetUnit&&source.version==='ra2'?'ra2':'yr';if(icon){const icons=root.CrateI18n?.language==='en'?data.localizedIcons?.en?.[version]:null;const record=choice.category==='RUBBLE'?data.menuIcons?.rubble:choice.tree?data.menuIcons?.tree:choice.ore?data.menuIcons?.ore:icons?.[choice.type]||data.icons[version]?.[choice.type];if(record){
   const value=await image(record);
   if(choice.category!=='RUBBLE'&&!choice.tree&&!choice.ore)return {...value,cameo:true};
   return value;
  }}return image(source.simulationAssets?.sprites[choice.type]?.[String(frame)]);}
 async function toolIcon(tool){const data=await catalog(),record=(root.CrateI18n?.language==='en'?data.localizedToolIcons?.en?.[tool]:null)||data.toolIcons?.[tool];return image(record?{...record,file:record.file+'?v='+(record.sha256||record.source.sha256).slice(0,16)+'-'+record.source.frame}:null);}
 function hiddenReason(type,cfg={}){
  if(/^(yes|true|1)$/i.test(cfg.INVISIBLEINGAME))return 'InvisibleInGame=yes';
  return /^(none|<none>)$/i.test((cfg.IMAGE||type).trim())?'Image=None':'';
 }
 // One queue per editable model. Keep fitted icons rather than decoded scene
 // sprites, and visit the background catalogue only once even after eviction.
 function thumbnailQueue(objects,{load,display,canWarm}){
  const ready=new Map(),inFlight=new Set(),iterator=objects[Symbol.iterator]();
  const byteLimit=16*1024*1024,foregroundLimit=root.CrateMapPlatform?4:10,backgroundLimit=root.CrateMapPlatform?1:3;
  let demand=new Set(),bytes=0,foreground=0,background=0,cancelIdle=null,finished=false,disposed=false,queued=false;
  globalThis.CrateCacheDebug?.watch('thumbs',ready,()=>({entries:ready.size,bytes,limit:byteLimit}));
  function peek(object){
   const entry=ready.get(object);
   if(!entry)return;
   if(entry.retry&&entry.retry<=Date.now()){ready.delete(object);bytes-=entry.bytes;return;}
   ready.delete(object);ready.set(object,entry);
   return entry.src;
  }
  function store(object,src){
   const size=128+(src?.length||0)*2;
   ready.set(object,{src,bytes:size,retry:src?0:Date.now()+30000});bytes+=size;
   while(bytes>byteLimit&&ready.size>1){
    const oldest=ready.keys().next().value;globalThis.CrateCacheDebug?.evict('thumbs',ready.get(oldest).bytes);bytes-=ready.get(oldest).bytes;ready.delete(oldest);
   }
  }
  function start(object,warm){
   inFlight.add(object);if(warm)background++;else foreground++;
   Promise.resolve().then(()=>load(object,warm)).catch(()=>null).then(src=>{
    if(disposed)return;
    if(src===undefined){demand.delete(object);return;}
    store(object,src);
    if(src&&demand.has(object))display(object,src);
   }).finally(()=>{
    inFlight.delete(object);
    if(warm)background--;else foreground--;
    pump();scheduleWarm();
   });
  }
  function pump(){
   if(disposed||queued||!demand.size)return;
   queued=true;queueMicrotask(()=>{
    queued=false;if(disposed)return;
    // A scroll or a new search can use the second request lane while an
    // already dispatched batch finishes. Bound work from superseded views.
    let visibleInFlight=0;
    for(const object of demand){
     if(inFlight.has(object)){visibleInFlight++;continue;}
     if(peek(object)!==undefined)continue;
     if(visibleInFlight>=foregroundLimit||foreground>=2*foregroundLimit)continue;
     start(object,false);visibleInFlight++;
    }
   });
  }
  function warmBatch(){
   cancelIdle=null;
   if(disposed||finished)return;
   if(!foreground&&!background&&canWarm()){
    for(let i=0;i<backgroundLimit;){
     const item=iterator.next();if(item.done){finished=true;break;}
     if(inFlight.has(item.value)||ready.has(item.value))continue;
     start(item.value,true);i++;
    }
   }
   scheduleWarm();
  }
  function scheduleWarm(){
   if(disposed||finished||background||foreground)return;
   if(cancelIdle){root.CrateIdleWork.wake();return;}
   cancelIdle=root.CrateIdleWork.schedule(warmBatch,()=>!foreground&&!background&&canWarm());
  }
  scheduleWarm();
  return {peek,setDemand(objects){demand=new Set(objects);pump();},dispose(){
   disposed=true;cancelIdle?.();ready.clear();bytes=0;demand.clear();
  }};
 }
 root.CrateSimulationAssets={catalog,prepare,get,toolIcon,hiddenReason,thumbnailQueue};
 if(typeof module!=='undefined')module.exports=root.CrateSimulationAssets;
})(globalThis);
