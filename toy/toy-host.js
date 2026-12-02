/* Optional Bilibili App bridge. Standalone releases have no network dependency. */
(()=>{
 'use strict';
 const html=document.documentElement,albumLimit=5242880;
 const t=s=>window.CrateI18n?.t(s)||s;
 let sdk=null,state=null,preview=null,album=false,mode=false,session=0,off=[];
 function handleState(next){
  if(!next?.safeArea||!next.viewport)return;
  state=next;
  for(const side of ['top','right','bottom','left']){
   const value=next.safeArea[side];
   if(Number.isFinite(value)&&value>=0)html.style.setProperty('--toy-safe-'+side,value+'px');
  }
  for(const axis of ['width','height']){
   const value=next.viewport[axis];
   if(Number.isFinite(value)&&value>0)html.style.setProperty('--toy-viewport-'+axis,value+'px');
  }
  html.dataset.toyContainer=next.deviceType;
  html.dataset.toyImmersive=String(next.immersive);
  if(preview&&next.immersive)preview.entered=true;
  else if(preview?.entered&&next.immersive===false){
   preview=null;
   window.dispatchEvent(new Event('crate:toy-exit-preview'));
  }
 }
 async function connect(){
  const api=window.toy;
  if(!api?.isSupport||sdk===api)return;
  sdk=api;const revision=++session;
  const supports=async name=>{
   try{return typeof api[name]==='function'&&await api.isSupport(name)&&session===revision;}catch{return false;}
  };
  async function subscribe(name,listener){
   if(!await supports(name))return false;
   try{
    const stop=api[name](value=>{if(session===revision)listener(value);});
    if(typeof stop==='function')off.push(stop);
    return true;
   }catch{return false;}
  }
  supports('saveImageToAlbum').then(ok=>{if(session===revision)album=ok;});
  subscribe('onPageClose',()=>window.dispatchEvent(new Event('crate:toy-closing')));
  const listening=await subscribe('onContainerChange',handleState);
  if(listening){
   const ok=await supports('setContainerMode');
   if(session===revision)mode=ok;
  }else if(await supports('getContainerState')){
   let last=0;
   const read=async()=>{
    const ticket=++last;
    try{const next=await api.getContainerState();if(session===revision&&ticket===last)handleState(next);}catch{}
   };
   window.addEventListener('resize',read);
   off.push(()=>window.removeEventListener('resize',read));read();
  }
 }
 function changeImmersion(immersive){
  try{Promise.resolve(sdk.setContainerMode({immersive})).catch(()=>{});}catch{}
 }
 function beginPreview(){
  if(!mode||typeof state?.immersive!=='boolean')return false;
  preview={restore:!state.immersive,entered:state.immersive};
  if(preview.restore)changeImmersion(true);
  return true;
 }
 function endPreview(){
  const restore=preview?.restore;preview=null;
  if(restore)changeImmersion(false);
 }
 function fitsAlbum(blob){
  return ('data:'+blob.type+';base64,').length+4*Math.ceil(blob.size/3)<=albumLimit;
 }
 async function albumCopy(blob,source){
  let width=source.width,height=source.height;
  const smaller=document.createElement('canvas');
  try{
   while(!fitsAlbum(blob)){
    const ratio=Math.min(.85,Math.sqrt(albumLimit*.70/blob.size));
    width=Math.max(1,Math.floor(width*ratio));height=Math.max(1,Math.floor(height*ratio));
    smaller.width=width;smaller.height=height;
    smaller.getContext('2d').drawImage(source,0,0,width,height);
    blob=await new Promise((resolve,reject)=>smaller.toBlob(value=>value?resolve(value):reject(Error(t('图片编码失败，请关闭其他大图后重试。'))),'image/webp',.92));
   }
   const base64Data=await new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);
   });
   await sdk.saveImageToAlbum({base64Data,hintMsg:t('将导出的地图图片保存到相册')});
   return {width,height};
  }finally{smaller.width=smaller.height=1;}
 }
 function exportImage(blob,canvas,download){
  if(!album)return null;
  const dialog=document.createElement('dialog'),message=document.createElement('p'),actions=document.createElement('div');
  dialog.className='toy-image-export';dialog.setAttribute('aria-label',t('导出完整地图 WebP'));
  message.textContent=t(fitsAlbum(blob)?'地图图片已生成。':'原图超过相册大小限制，可保存缩小版或下载原图。');
  function button(label,click){
   const el=document.createElement('button');el.type='button';el.textContent=t(label);el.onclick=click;actions.append(el);return el;
  }
  let saved=null;
  const save=button(fitsAlbum(blob)?'保存到相册':'保存缩小版到相册',async()=>{
   for(const el of actions.children)el.disabled=true;
   try{saved=await albumCopy(blob,canvas);dialog.close('album');}
   catch{message.textContent=t('未能保存到相册，可重试或下载原图。');}
   finally{for(const el of actions.children)el.disabled=false;}
  });
  save.className='primary';
  button('下载原图',()=>{download();dialog.close('download');});button('取消',()=>dialog.close());
  dialog.addEventListener('cancel',e=>{if(save.disabled)e.preventDefault();});
  dialog.append(message,actions);(document.fullscreenElement||document.body).append(dialog);
  const result=new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve({action:dialog.returnValue,saved});},{once:true}));
  dialog.showModal();return result;
 }
 window.CrateToyHost={beginPreview,endPreview,exportImage};
 window.addEventListener('pagehide',()=>{
  endPreview();session++;
  for(const stop of off.splice(0)){try{stop();}catch{}}
  sdk=state=null;album=mode=false;
 });
 window.addEventListener('pageshow',connect);
 const biliHost=host=>/(^|\.)(bilibili\.com|hdslb\.com)$/i.test(host);
 const embedded=window.parent!==window&&document.referrer&&biliHost(new URL(document.referrer).hostname);
 if(window.toy?.isSupport)connect();
 else if(location.protocol==='https:'&&(biliHost(location.hostname)||embedded||/BiliApp|BiliDroid|bili-universal/i.test(navigator.userAgent))){
  const script=document.createElement('script');script.async=true;
  script.src='https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js';script.onload=connect;document.head.append(script);
 }
})();
