/* Local recovery drafts share a byte budget. Explicit exports and search history have separate owners. */
(function(root){
 'use strict';
 const draft=/^(?:crate-atlas\.regions\.v1\.([a-f\d]{64})|crate-simulation-v1:([a-f\d]{64}):[^:]+|crate-atlas\.formation-reserves\.v1:([a-f\d]{64}):[^:]+:[^:]*)$/i;
 const bytes=(key,value)=>2*(key.length+value.length);
 const accessKey=key=>'crate-atlas.draft-access.v1:'+key;
 // A separate, tiny record avoids changing the draft or signalling an edit in another tab.
 const pendingAccess=new Map();
 function read(storage,key,decode=JSON.parse,legacyKey=null,upgrade=null){
  let raw=storage.getItem(key),legacy=null;
  if(raw===null&&legacyKey&&legacyKey!==key){
   legacy=storage.getItem(legacyKey);
   if(legacy!==null)raw=upgrade?upgrade(legacy):legacy;
  }
  if(raw===null){pendingAccess.delete(key);return null;}
  const value=decode(raw);
  if(legacy!==null){
   try{
    storage.setItem(key,raw);
    if(storage.getItem(legacyKey)===legacy)remove(storage,legacyKey);
   }catch{} // Restore in memory even if the store is full.
  }
  if(!root.CrateMapPlatform&&draft.test(key)){
   const now=Date.now();
   try{storage.setItem(accessKey(key),String(now));pendingAccess.delete(key);}
   catch{pendingAccess.set(key,now);}
  }
  return value;
 }
 function remove(storage,key){
  storage.removeItem(key);
  if(!root.CrateMapPlatform){storage.removeItem(accessKey(key));pendingAccess.delete(key);}
 }
 function save(storage,key,json,budget=8*1024*1024){
  const match=draft.exec(key);
  if(!match)throw Error('Invalid map draft key');
  const stamp=Date.now(),value='{"cacheSavedAt":'+stamp+','+json.slice(1);
  const currentMap=match[1]||match[2]||match[3],others=[];
  const ownAccess=storage.getItem(accessKey(key));
  let retained=bytes(key,value)+(ownAccess===null?0:bytes(accessKey(key),ownAccess));
  for(let i=0;i<storage.length;i++){
   const other=storage.key(i),owner=draft.exec(other);
   if(!owner||other===key)continue;
   const previous=storage.getItem(other);
   if(previous===null)continue;
   retained+=bytes(other,previous);
   const access=storage.getItem(accessKey(other));
   if(access!==null)retained+=bytes(accessKey(other),access);
   if((owner[1]||owner[2]||owner[3])===currentMap)continue;
   // Legacy drafts have no timestamp. New writes keep it in the short prefix.
   const savedAt=Number(/^\{"cacheSavedAt":(\d+),/.exec(previous.slice(0,50))?.[1]||0);
   const pending=pendingAccess.get(other)||0,lastUsed=Math.max(savedAt,Number(access)||0,pending);
   others.push({key:other,previous,access,pending,lastUsed});
  }
  others.sort((a,b)=>a.lastUsed-b.lastUsed||b.previous.length-a.previous.length||a.key.localeCompare(b.key));
  let next=0;
  const removed=[];
  function evict(){
   while(next<others.length){
    const row=others[next++];
    if(storage.getItem(row.key)!==row.previous||storage.getItem(accessKey(row.key))!==row.access)continue;
    remove(storage,row.key);retained-=bytes(row.key,row.previous);
    if(row.access!==null)retained-=bytes(accessKey(row.key),row.access);
    removed.push(row);return true;
   }
   return false;
  }
  try{
   for(;;){
    try{storage.setItem(key,value);break;}
    catch(error){if(error.name!=='QuotaExceededError'||!evict())throw error;}
   }
  }catch(error){
   for(const row of removed){
    if(storage.getItem(row.key)===null){
     storage.setItem(row.key,row.previous);
     if(row.access!==null)storage.setItem(accessKey(row.key),row.access);
     if(row.pending)pendingAccess.set(row.key,row.pending);
    }
   }
   throw error;
  }
  while(retained>budget&&evict()){}
  for(const row of removed)globalThis.CrateCacheDebug?.evict('storage.drafts',bytes(row.key,row.previous)+(row.access===null?0:bytes(accessKey(row.key),row.access)));
 }
 const api={read,save,remove};root.CrateMapEditCache=api;
 if(typeof module!=='undefined')module.exports=api;
})(globalThis);
