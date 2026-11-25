'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
const $=id=>document.getElementById(id),M=CrateModel,S=CrateScene,H=CrateProbability,T=CrateTiming,D=CrateProbabilityDisplay;
const canvas=$('scene'),ctx=canvas.getContext('2d');
const preview=$('outputPreview'),previewCanvas=$('previewScene'),previewCtx=previewCanvas.getContext('2d');
let trace,time=0,playing=false,last=0,playbackFrame=0,lastRecord=-1,forceComplete=true,minMultiplier=0,transparency=45;
const secondsDirty=new Set(),rasterSizes=new WeakMap();let resizeFrame=0;
let assetsReady=false,snapshotBusy=false,videoBusy=false;
M.SCENES.forEach(scene=>{
 const option=document.createElement('option');
 option.value=scene.id;option.textContent=scene.name;$('preset').append(option);
});
let activeTiming=T.settings(),timingStartupError='';
try{activeTiming=T.fromQuery(location.search);}catch(e){timingStartupError=_t`链接播放参数无效：${e.message}已恢复默认节奏。`;}
for(const [phase,name] of Object.entries(T.PHASES)){
 const row=document.createElement('tr'),label=document.createElement('td');label.textContent=name;row.append(label);
 if(phase==='heatmap'){
  const enabled=document.createElement('input'),caption=document.createElement('label');
  enabled.type='checkbox';enabled.id='timing-heatmap-enabled';enabled.checked=true;
  caption.className='timing-enable';caption.append(enabled,' '+_t('启用'));label.append(caption);
  enabled.onchange=()=>{
   const next=T.settings(activeTiming);
   next.phases.heatmap={...next.phases.heatmap,enabled:enabled.checked};
   publishTiming(T.settings(next));
  };
 }
 for(const field of ['seconds','speed']){
  const td=document.createElement('td'),input=document.createElement('input');
  input.id=`timing-${phase}-${field}`;input.type='number';input.min='.1';input.max=field==='seconds'?'600':'10';input.step='any';
  input.setAttribute('aria-label',`${name}${field==='seconds'?_t('停留秒数'):_t('速度倍率')}`);
  input.oninput=()=>autoTiming(input,phase,field);
  input.onblur=()=>autoTiming(input,phase,field,true);
  td.append(input);row.append(td);
 }
 const td=document.createElement('td'),reset=document.createElement('button');reset.type='button';reset.textContent=_t('默认');reset.dataset.defaultPhase=phase;reset.setAttribute('aria-label',_t`${name}默认时长`);reset.onclick=()=>resetPhase(phase);td.append(reset);row.append(td);
 $('timingRows').append(row);
}
function syncTiming(defaultsOnly=false){
 if(!defaultsOnly&&document.activeElement!==$('speed'))$('speed').value=activeTiming.speed;
 for(const phase of Object.keys(T.PHASES)){
  const entry=activeTiming.phases[phase]||{},seconds=$(`timing-${phase}-seconds`),speed=$(`timing-${phase}-speed`);
  if(document.activeElement!==seconds&&!secondsDirty.has(phase)&&(!defaultsOnly||entry.seconds===undefined))seconds.value=entry.seconds??T.DEFAULT_SECONDS[phase];
  if(!defaultsOnly&&document.activeElement!==speed)speed.value=entry.speed??1;
 }
 $('timing-heatmap-enabled').checked=activeTiming.phases.heatmap?.enabled!==false;
}
function autoTiming(input,phase,field,commit=false){
 if(field==='seconds')secondsDirty.add(phase);
 const next=T.settings(activeTiming),empty=input.value.trim()==='';
 if(!commit&&(empty||input.validity.badInput))return;
 try{
  if(phase){
   const entry=next.phases[phase]||{};next.phases[phase]=entry;
   if(empty&&field==='seconds'&&!input.validity.badInput)delete entry.seconds;
   else entry[field]=input.valueAsNumber;
  }else next.speed=input.valueAsNumber;
  const valid=T.settings(next);
  if(commit&&field==='seconds')secondsDirty.delete(phase);
  publishTiming(valid);
  if(commit&&empty&&field==='seconds')input.value=valid.phases[phase]?.seconds??T.DEFAULT_SECONDS[phase];
 }catch(error){
  if(!commit)return;
  if(field==='seconds')secondsDirty.delete(phase);
  input.value=phase?activeTiming.phases[phase]?.[field]??(field==='seconds'?T.DEFAULT_SECONDS[phase]:1):activeTiming.speed;
  $('error').textContent=error.message;
 }
}
function readTiming(){
 const value={speed:$('speed').valueAsNumber,phases:{}};
 for(const phase of Object.keys(T.PHASES)){
  const seconds=$(`timing-${phase}-seconds`),speed=$(`timing-${phase}-speed`);
  if(seconds.validity.badInput)throw Error(_t`${T.PHASES[phase]}停留秒数无效。`);
  const entry={speed:speed.valueAsNumber};if(seconds.value!==''&&(secondsDirty.has(phase)||activeTiming.phases[phase]?.seconds!==undefined))entry.seconds=seconds.valueAsNumber;
  if(phase==='heatmap')entry.enabled=$('timing-heatmap-enabled').checked;
  if(entry.seconds!==undefined||entry.speed!==1||entry.enabled!==undefined)value.phases[phase]=entry;
 }
 return T.settings(value);
}
function publishTiming(next){
 const state=M.atTime(trace,time),atEnd=time>=trace.duration;
 activeTiming=next;T.apply(trace,activeTiming);
 time=atEnd||!trace.steps.includes(state.step)?trace.duration:state.step.start+state.progress*state.step.duration;
 $('seek').max=trace.duration;$('error').textContent='';$('timingStatus').textContent=_t`已应用 · 当前场景 ${trace.duration.toFixed(1)} 秒`;
 last=performance.now();updateAvailability();draw();
}
function applyTiming(){
 try{
  const next=readTiming();secondsDirty.clear();publishTiming(next);syncTiming();return true;
 }catch(e){$('error').textContent=e.message;return false;}
}
function resetPhase(phase){
 secondsDirty.delete(phase);const next=T.settings(activeTiming);if(next.phases[phase])delete next.phases[phase].seconds;
 publishTiming(next);syncTiming(true);
}
syncTiming();
function options(){return{scene:$('preset').value,start:[$('x').valueAsNumber,$('y').valueAsNumber],frame:$('frame').valueAsNumber};}
function hasOrigin(){return Array.isArray(trace?.initial);}
function updateAvailability(){
 const selected=hasOrigin();
 for(const id of ['play','prev','next','seek','densityDownload','timingDownload','trace'])$(id).disabled=!selected;
 $('snapshot').disabled=!selected||!assetsReady||snapshotBusy;
 $('exportCurrent').disabled=!selected||videoBusy;
 $('exportAll').disabled=!selected||videoBusy;
 $('densitySummary').hidden=activeTiming.phases.heatmap?.enabled===false;
 for(const id of ['play','prev','next','seek','densityDownload','timingDownload','trace','snapshot','exportCurrent','exportAll']){
  const control=$(id);
  if(!selected){
   control.dataset.originRequired='';control.title=_t('需要选择起点坐标');
  }else if(control.hasAttribute('data-origin-required')){
   delete control.dataset.originRequired;control.removeAttribute('title');
  }
 }
}
function heatmapOptions(){return H.settings({enabled:M.atTime(trace,time).step.phase==='heatmap',showBaselineValues:$('heatmapBaselineValues').checked,showBlocked:$('heatmapBlocked').checked,opacity:1-transparency/100,filter:$('heatmapFilter').value,palette:$('heatmapPalette').value,minMultiplier});}
function syncTransparency(preserveInput=false){
 $('heatmapTransparencyRange').value=transparency;if(!preserveInput)$('heatmapTransparency').value=transparency.toFixed(1);
}
function changeTransparency(input){
 if(input.value.trim()===''||!Number.isFinite(input.valueAsNumber))return;
 transparency=Math.round(Math.max(0,Math.min(100,input.valueAsNumber))*10)/10;
 syncTransparency(input.id==='heatmapTransparency');draw();
}
function syncThreshold(preserveInput=false){
 $('heatmapMinRange').max=Math.max(1,Math.ceil(D.demo(trace.probability).maxMultiplier),minMultiplier);
 $('heatmapMinRange').value=minMultiplier;if(!preserveInput)$('heatmapMin').value=minMultiplier.toFixed(1);
}
function changeThreshold(input){
 if(input.value.trim()===''||!Number.isFinite(input.valueAsNumber))return;
 minMultiplier=Math.round(Math.max(0,Math.min(H.MAX_MULTIPLIER,input.valueAsNumber))*10)/10;syncThreshold(input.id==='heatmapMin');draw();
}
function build(){
 try{
  const draft=options();
  const unselected=draft.start.every(value=>value===0);
  const frameValid=Number.isSafeInteger(draft.frame)&&draft.frame>=0&&draft.frame<=999999999;
  if(!frameValid&&!unselected)throw Error(_t('逻辑帧必须是 0～999999999 的整数。'));
  let next;
  if(unselected){
   const world=M.WORLDS[draft.scene];
   next={world,preset:{id:world.id,name:world.name,subtitle:''},initial:null,frame:frameValid?draft.frame:trace?.frame??600,placed:null,duration:1,
    steps:[{i:0,phase:'idle',start:0,end:1,duration:1,title:_t('请选择起点'),text:_t('点击地图或随机选取起点。'),candidates:[],visits:[]}]};
  }else next=M.buildTrace(draft);
  trace=T.apply(H.decorate(next),activeTiming);
  syncThreshold();time=0;playing=false;forceComplete=true;lastRecord=-1;
  $('seek').max=trace.duration;$('error').textContent='';$('snapshotStatus').textContent='';
  $('exportLink').style.display='none';syncTiming();updateAvailability();draw();
 }catch(e){$('error').textContent=e.message;}
}
function sizeRaster(target){
 const ratio=window.devicePixelRatio||1,w=target.clientWidth,h=target.clientHeight;
 if(!w||!h)return;
 const width=Math.max(1,Math.round(w*ratio)),height=Math.max(1,Math.round(h*ratio));
 if(target.width!==width||target.height!==height){target.width=width;target.height=height;}
 const scale=Math.min(width/S.WIDTH,height/S.HEIGHT);rasterSizes.set(target,{scale,x:(width-S.WIDTH*scale)/2,y:(height-S.HEIGHT*scale)/2});
}
function renderRaster(target,context,state){
 if(!rasterSizes.has(target))sizeRaster(target);
 const size=rasterSizes.get(target);if(!size)return;
 context.setTransform(1,0,0,1,0,0);context.clearRect(0,0,target.width,target.height);
 context.setTransform(size.scale,0,0,size.scale,size.x,size.y);
 S.render(context,trace,state.step,forceComplete?1:state.progress,{coords:$('coords').checked,animateScan:!forceComplete,heatmap:heatmapOptions(),heatmapValues:$('heatmapValues').checked});
}
function scheduleRaster(){if(!resizeFrame)resizeFrame=requestAnimationFrame(()=>{resizeFrame=0;sizeRaster(canvas);if(!preview.hidden)sizeRaster(previewCanvas);if(trace)draw();});}
const rasterObserver=new ResizeObserver(scheduleRaster);rasterObserver.observe(canvas);rasterObserver.observe(previewCanvas);window.addEventListener('resize',scheduleRaster);
function watchDpi(){const query=matchMedia(`(resolution: ${devicePixelRatio||1}dppx)`);query.addEventListener('change',()=>{scheduleRaster();watchDpi();},{once:true});}watchDpi();
function draw(){
 const state=M.atTime(trace,time),changed=lastRecord!==state.step.i;
 renderRaster(canvas,ctx,state);
 if(!preview.hidden)renderRaster(previewCanvas,previewCtx,state);
 $('seek').value=time;$('play').textContent=playing?_t('Ⅱ 暂停'):_t('▶ 播放');
 $('position').textContent=hasOrigin()?_t`步骤 ${state.step.i+1} / ${trace.steps.length} · ${time.toFixed(1)} / ${trace.duration.toFixed(1)} 秒`:_t('点击地图或随机选取起点。');
 if(changed){lastRecord=state.step.i;syncTiming(true);}
}
function toggle(){if(!hasOrigin())return;if(time>=trace.duration)time=0;playing=!playing;syncPlaybackClock();forceComplete=false;draw();}
function jump(delta){if(!hasOrigin())return;playing=false;forceComplete=true;const i=M.atTime(trace,time).step.i;time=trace.steps[Math.max(0,Math.min(trace.steps.length-1,i+delta))].start;draw();}
$('speed').oninput=()=>autoTiming($('speed'));
$('speed').onblur=()=>autoTiming($('speed'),undefined,undefined,true);
$('resetTiming').onclick=()=>{secondsDirty.clear();publishTiming(T.settings());syncTiming();};
$('timingDownload').onclick=()=>{if(applyTiming())download(JSON.stringify(exportConfig(false),null,2),'crate-export-config.json','application/json');};
$('preset').onchange=()=>{
 $('x').value=$('y').value=0;
 build();
};
$('randomOrigin').onclick=()=>{
 const [x,y]=M.randomOrigin();$('x').value=x;$('y').value=y;build();
};
$('apply').onclick=build;$('coords').onchange=draw;$('play').onclick=toggle;$('next').onclick=()=>jump(1);$('prev').onclick=()=>jump(-1);$('reset').onclick=()=>{time=0;playing=false;forceComplete=true;draw();};
['heatmapFilter','heatmapValues','heatmapBaselineValues','heatmapBlocked','heatmapPalette'].forEach(id=>$(id).onchange=draw);
['heatmapTransparencyRange','heatmapTransparency'].forEach(id=>{const input=$(id);input.oninput=()=>changeTransparency(input);input.onchange=input.onblur=()=>{changeTransparency(input);syncTransparency();};});
['heatmapMinRange','heatmapMin'].forEach(id=>{const input=$(id);input.oninput=()=>changeThreshold(input);input.onchange=input.onblur=()=>{changeThreshold(input);syncThreshold();};});
$('densitySummary').onclick=()=>{
 const step=trace.steps.find(candidate=>candidate.phase==='heatmap');
 if(step){time=step.start;playing=false;forceComplete=true;draw();}
};
$('densityDownload').onclick=()=>download(JSON.stringify({...trace.probability,display:D.demo(trace.probability).metadata,cells:Object.fromEntries(Object.entries(trace.probability.cells).map(([k,c])=>[k,{...c,...D.demo(trace.probability).exportCell(c)}]))},null,2),'crate-probability.json','application/json');
$('seek').oninput=()=>{time=Number($('seek').value);playing=false;forceComplete=false;draw();};
function scenePosition(target,event){
 const rect=target.getBoundingClientRect(),scale=Math.min(target.clientWidth/S.WIDTH,target.clientHeight/S.HEIGHT);
 const left=rect.left+target.clientLeft+(target.clientWidth-S.WIDTH*scale)/2;
 const top=rect.top+target.clientTop+(target.clientHeight-S.HEIGHT*scale)/2;
 return [(event.clientX-left)/scale,(event.clientY-top)/scale];
}
function clickScene(event){
 const target=event.currentTarget,[x,y]=scenePosition(target,event),phase=S.stageAt(x,y,trace);
 if(phase){
  const step=trace.steps.find(candidate=>candidate.phase===phase);
  if(step){time=step.start;playing=false;forceComplete=false;draw();}
  return;
 }
 if(target!==canvas)return;
 const cell=S.unproject(x,y);
 if(cell.some(value=>value<1||value>13)){
  $('error').textContent=_t('起点坐标应位于 X、Y 各 1～13 的采样范围内。');return;
 }
 $('x').value=cell[0];$('y').value=cell[1];build();
}
function hoverScene(event){
 const target=event.currentTarget,phase=S.stageAt(...scenePosition(target,event),trace);
 target.removeAttribute('title');target.style.removeProperty('cursor');
 if(!phase)return;
 const available=trace.steps.some(step=>step.phase===phase);
 target.style.cursor=available?'pointer':'not-allowed';
 if(!available)target.title=hasOrigin()?_t('本次未进入该阶段'):_t('需要选择起点坐标');
}
for(const target of [canvas,previewCanvas]){
 target.onclick=clickScene;target.onmousemove=hoverScene;
 target.onmouseleave=()=>{target.removeAttribute('title');target.style.removeProperty('cursor');};
}
function closePreview(){
 preview.hidden=true;document.body.classList.remove('preview-open');document.querySelector('main').inert=false;
 if(document.fullscreenElement===preview)document.exitFullscreen().catch(()=>{});
 $('fullscreen').focus();
}
$('fullscreen').onclick=async()=>{
 preview.hidden=false;document.body.classList.add('preview-open');document.querySelector('main').inert=true;
 sizeRaster(previewCanvas);draw();$('closePreview').focus();
 // The viewport preview also works when native fullscreen is unavailable.
 try{await preview.requestFullscreen();}catch{}
};
$('closePreview').onclick=closePreview;
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&!preview.hidden)closePreview();});
window.onkeydown=e=>{
 if(!preview.hidden){
  if(e.code==='Escape'){e.preventDefault();closePreview();return;}
  if(e.code==='Tab'){e.preventDefault();$('closePreview').focus();return;}
 }else if(['INPUT','SELECT','BUTTON','TEXTAREA'].includes(document.activeElement.tagName))return;
 if(e.code==='Space'){e.preventDefault();toggle();}if(e.code==='ArrowRight'){e.preventDefault();jump(1);}if(e.code==='ArrowLeft'){e.preventDefault();jump(-1);}
};
function download(data,name,type){const a=document.createElement('a'),u=URL.createObjectURL(new Blob([data],{type}));a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),2000);}
$('snapshot').onclick=()=>{
 if(!hasOrigin()||!assetsReady||snapshotBusy)return;
 const status=$('snapshotStatus'),step=M.atTime(trace,time).step;
 const name=`crate-${trace.preset.id}-${step.phase}-step${step.i+1}-${Math.round(time*1000)}ms.png`;
 snapshotBusy=true;updateAvailability();status.textContent=_t('正在生成 PNG…');
 try{
  // Copy the displayed frame immediately so playback cannot change the export.
  const still=document.createElement('canvas');still.width=canvas.width;still.height=canvas.height;
  still.getContext('2d').drawImage(canvas,0,0);
  still.toBlob(blob=>{
   snapshotBusy=false;updateAvailability();
   if(!blob){status.textContent=_t('截图未生成，请重试。');return;}
   download(blob,name,'image/png');status.textContent=_t`PNG 已生成并开始下载 · ${still.width} × ${still.height}`;
  },'image/png');
 }catch(e){snapshotBusy=false;updateAvailability();status.textContent=_t`截图未完成：${e.message}`;}
};
$('trace').onclick=()=>download(JSON.stringify(trace,null,2),'crate-trace.json','application/json');
function exportConfig(all){return {all,language:_i18n?.language||'zh-CN',options:{scene:trace.world.id,start:trace.initial,frame:trace.frame,retryOrigin:trace.retryOrigin},timing:activeTiming,heatmap:heatmapOptions(),coords:$('coords').checked,heatmapValues:$('heatmapValues').checked};}
async function exportVideo(all){
 if(!hasOrigin()||videoBusy)return;
 if(!applyTiming())return;
 if(location.protocol==='file:'){$('exportStatus').textContent=_t('请先运行“启动演示.cmd”，再在本地页面导出 MP4。');return;}
 videoBusy=true;updateAvailability();$('exportLink').style.display='none';$('exportStatus').textContent=_t('正在准备视频…');
 _i18n?.setBusy('video',true);
 try{const response=await fetch('/api/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(exportConfig(all))});const data=await response.json();_i18n?.diagnostics(data);if(!response.ok)throw Error(data.error||_t('导出失败'));
 const poll=async()=>{const r=await fetch(`/api/job/${data.id}`),j=await r.json();_i18n?.diagnostics(j);if(j.error)throw Error(j.error);$('exportStatus').textContent=j.done?_t('视频已生成。'):_t`正在生成 MP4 · ${j.progress||0}%`;
 if(j.done){_i18n?.setBusy('video',false);$('exportLink').href=j.url;$('exportLink').style.display=hasOrigin()?'inline':'none';videoBusy=false;updateAvailability();}else setTimeout(()=>poll().catch(fail),900);};await poll();
 }catch(e){fail(e);}
}
function fail(e){_i18n?.setBusy('video',false);$('exportStatus').textContent=_t`导出未完成：${e.message}`;videoBusy=false;updateAvailability();}
$('exportAll').onclick=()=>exportVideo(true);$('exportCurrent').onclick=()=>exportVideo(false);
function suspendPlayback(){cancelAnimationFrame(playbackFrame);playbackFrame=0;}
function syncPlaybackClock(){
 suspendPlayback();
 if(playing&&!document.hidden){last=performance.now();playbackFrame=requestAnimationFrame(loop);}
}
function loop(now){
 playbackFrame=0;if(!playing||document.hidden)return;
 time=Math.min(trace.duration,time+Math.max(0,now-last)/1000);last=Math.max(now,last);
 forceComplete=time>=trace.duration;if(forceComplete)playing=false;
 draw();if(playing)playbackFrame=requestAnimationFrame(loop);
}
document.addEventListener('visibilitychange',syncPlaybackClock);
window.addEventListener('pagehide',suspendPlayback);
window.addEventListener('pageshow',event=>{if(event.persisted)syncPlaybackClock();});
syncTransparency();build();if(timingStartupError)$('error').textContent=timingStartupError;
Promise.all(Object.entries(CrateAssetData).map(([name,asset])=>new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve([name,image]);image.onerror=()=>reject(Error(_t('素材加载失败：')+name));image.src=asset.data;}))).then(entries=>{S.setAssets(Object.fromEntries(entries),CrateAssetData);assetsReady=true;draw();updateAvailability();}).catch(e=>{$('error').textContent=e.message;});
if(location.protocol!=='file:'&&!globalThis.CrateWebConfig?.static)document.querySelector('a[data-doc-en]').href='/research'+(_i18n?.language==='en'?'?language=en':'');
// Local QA and deterministic export use the exact same renderer as the controls.
window.crateDemo={get trace(){return trace;},get time(){return time;},get assetsReady(){return assetsReady;},setTime(t){time=Math.max(0,Math.min(trace.duration,t));playing=false;forceComplete=false;draw();},build,options};
