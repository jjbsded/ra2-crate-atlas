/* Explain local-service failures separately from missing game resources. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const help=_t('请重新运行“启动工具.cmd”并保持服务窗口开启，然后重试。官方地图和原版资源已内置，无需设置游戏目录。');
 async function json(url,options={}){
  let response;
  try{response=await fetch(url,options);}
  catch(error){if(options.signal?.aborted)throw error;throw Error(_t('无法连接本地工具服务或连接已中断。')+help);}
  let data;
  try{data=await response.json();}
  catch(error){
   if(options.signal?.aborted)throw error;
   if(response.status===404)throw Error(_t('当前服务未提供此功能，可能仍在运行旧版本。请关闭旧服务窗口，再运行“启动工具.cmd”并刷新页面。'));
   throw Error(_t('本地服务返回的内容不完整或格式不正确。')+help);
  }
  _i18n?.diagnostics(data);
  if(!response.ok){const error=Error(data.error||_t`本地服务请求失败（${response.status}）。请重试。`);error.status=response.status;if(data.code)error.code=data.code;if(data.reason)error.reason=data.reason;throw error;}
  return data;
 }
 function pause(ms,signal){
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
   const finish=()=>{signal?.removeEventListener('abort',abort);resolve();};
   const timer=setTimeout(finish,ms);
   const abort=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);reject(signal.reason);};
   signal?.addEventListener('abort',abort,{once:true});
  });
 }
 function cancelMapJob(job){
  if(job.id)void json('/api/maps/job/cancel',{method:'POST',keepalive:true,
   headers:{'Content-Type':'application/json'},body:JSON.stringify({id:job.id})}).catch(()=>{});
 }
 function submitMapJob(url,options,signal){
  signal.throwIfAborted();
  // The server may already own a job before its POST response reaches us.
  // Keep the receipt so a late ticket can still be cancelled.
  return new Promise((resolve,reject)=>{
   const abort=()=>reject(signal.reason);
   signal.addEventListener('abort',abort,{once:true});
   json(url,options).then(job=>{
    if(signal.aborted)cancelMapJob(job);else resolve(job);
   },reject).finally(()=>signal.removeEventListener('abort',abort));
  });
 }
 async function waitForMapJob(job,{request=json,wait=pause,onProgress,signal,cancelOnAbort=false,pollInterval=700}={}){
  const cancel=()=>{if(cancelOnAbort)cancelMapJob(job);};
  if(signal?.aborted){cancel();signal.throwIfAborted();}
  signal?.addEventListener('abort',cancel,{once:true});
  try{
   signal?.throwIfAborted();
   if(job.url)return job.url;
   if(!job.id)throw Error(_t('分析任务缺少编号，请重新分析地图'));
   for(;;){
    signal?.throwIfAborted();
    const status=await request('/api/maps/job/'+job.id,{signal});
    signal?.throwIfAborted();
    if(status.superseded)throw new DOMException('Superseded','AbortError');
    if(status.error)throw Error(status.error);
    await onProgress?.(status);
    signal?.throwIfAborted();
    if(status.done){if(!status.url)throw Error(_t('分析已结束，但结果记录缺失，请重新分析地图'));return status.url;}
    await wait(status.probabilityReady?Math.max(200,pollInterval):pollInterval,signal);
   }
  }finally{signal?.removeEventListener('abort',cancel);}
 }
 function retainViewer(getUrls){
  const client=root.crypto.randomUUID();
  let sequence=0,last='',loading=null;
  const endpoint='/api/maps/retain';
  function send(urls,force=false){
   urls=[...new Set(urls.filter(url=>typeof url==='string'&&/^\/output\/map-[a-f0-9]{12}\/result\.json$/.test(url)))];
   const key=urls.join('|');
   if(!force&&last===key)return;
   last=key;
   const body=JSON.stringify({client,sequence:++sequence,urls});
   if(!urls.length&&root.navigator.sendBeacon?.(endpoint,body))return;
   root.fetch(endpoint,{method:'POST',body,keepalive:true}).catch(()=>{last='';});
  }
  const update=(force=false)=>send([...getUrls(),loading?.url],force);
  root.setInterval(()=>{if(last)update(true);},60000);
  root.addEventListener('pagehide',event=>{if(!event.persisted&&last)send([]);});
  root.addEventListener('pageshow',()=>update(true));
  const hold=url=>{
   const ticket={url};loading=ticket;update();
   return ()=>{if(loading===ticket)loading=null;update();};
  };
  hold.refresh=()=>update();
  return hold;
 }
 const api={json,submitMapJob,waitForMapJob,retainViewer};root.CrateLocalAPI=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
