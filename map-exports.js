/* Download serializers and controls; snapshots never mutate the viewer. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 function report(data,display){
  const cells=data.cells.map(c=>{const{exactN,px,py,...raw}=c;return{...raw,...display.exportCell(c)};});
  const active=display.metadata.probabilityPolicy?{...data.probability,model:display.metadata.model||'opening-single-request-v1',framePolicy:display.metadata.framePolicy,exact:{representation:'per-cell-scaled-decimal',denominator:String(display.probabilityDenominator||display._denominator)},display:display.metadata}:{...data.probability,display:display.metadata};
  return {text:JSON.stringify({...data,...(display.metadata.probabilityPolicy?{sourceProbability:data.probability}:{}),probability:data.metadata.previewOnly?null:active,cells}),type:'application/json',name:data.metadata.previewOnly?'map-visual-preview.json':data.metadata.approximate?'crate-map-probability-approximate.json':'crate-map-probability.json'};
 }
 function csv(data,display,mode='all'){
  const columns=['x','y','level','slope','rawLand','land','postLand','overlayName','terrain','occupied','usable','primary','probability','multiplier','relativeMultiplier','displayMultiplier','isBaseline','rockTransition','marked','potentialMarked','removable','clearance','higher','clearanceScenario','mineralsEnabled','treesEnabled','status','occupancyUnknown','terrainError','approximate','assumedRetry','retryAssumptions','riskKnown'];
  const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"';
  const lines=[columns.join(',')];for(const c of data.cells){if(mode==='current'&&!c.marked||mode==='potential'&&!c.potentialMarked)continue;const row={...c,displayMultiplier:display.get(c).multiplier,...display.exportCell(c),approximate:!!data.metadata.approximate,retryAssumptions:JSON.stringify(c.retryAssumptions||[]),higher:JSON.stringify(c.higher),removable:JSON.stringify(c.removable||[]),clearance:JSON.stringify(c.clearance||null),clearanceScenario:c.potentialMarked?data.clearance.description:'',mineralsEnabled:data.metadata.mineralsEnabled!==false,treesEnabled:data.metadata.treesEnabled!==false};lines.push(columns.map(k=>quote(row[k])).join(','));}
  return {text:'\ufeff'+lines.join('\r\n'),type:'text/csv;charset=utf-8',name:mode==='current'?'rock-cells.csv':mode==='potential'?'potential-rock-cells.csv':data.metadata.approximate?'cells-approximate.csv':'cells.csv'};
 }

 function fraction(data,c,display){
  let n=display.probabilityNumerator?display.probabilityNumerator(c):display.get(c).numerator,d=display.probabilityDenominator||display._denominator||BigInt(data.probability.exact.denominator);const gcd=(a,b)=>b?gcd(b,a%b):a,g=gcd(n<0n?-n:n,d);return {text:JSON.stringify({cell:[c.x,c.y],approximate:!!data.metadata.approximate||!!display.metadata.estimated,approximation:data.metadata.approximation,sourceSha256:data.metadata.sourceSha256,mineralsEnabled:data.metadata.mineralsEnabled!==false,treesEnabled:data.metadata.treesEnabled!==false,probability:{numerator:String(n/g),denominator:String(d/g)},relativeMultiplier:(display.relativeFraction||display.exactFraction)(c),displayMultiplier:display.exactFraction(c),multiplierBasis:display.metadata.multiplierBasis||'relative',baseline:display.metadata.baseline,singleDrawBaseline:{numerator:'1',denominator:String(data.probability.sampleCount)},display:display.metadata.mode,probabilityPolicy:display.metadata.probabilityPolicy,opening:display.metadata.opening,numericPrecision:display.metadata.numericPrecision,framePolicy:display.metadata.framePolicy||'uniform-cycle',model:data.probability.model,attemptLimit:data.probability.attemptLimit},null,2),type:'application/json',name:`cell-${c.x}-${c.y}-${display.metadata.probabilityPolicy?'opening-numeric':data.metadata.approximate?'approximate-model':'exact'}.json`};
 }
 function bind({getContext,canvas,draw,mapOptions,message,syncControls,prepare=null,document=root.document,viewCanvas=()=>canvas}){
  const $=id=>document.getElementById(id),imageExport=root.CrateMapImageExport,details=root.CrateMapDetails;
 function save(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

  const download=file=>save(new Blob([file.text],{type:file.type}),file.name);
  $('jsonDownload').onclick=e=>{e.preventDefault();const {state,display}=getContext();download(report(state.data,display));};
  for(const [id,mode] of [['csvDownload','all'],['rockDownload','current'],['potentialDownload','potential']]){
   $(id).onclick=e=>{e.preventDefault();const {state,display}=getContext();download(csv(state.data,display,mode));};
  }
 function encode(canvas,type,quality){
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error(_t('图片编码失败，请关闭其他大图后重试。'))),type,quality));
 }
 let lastImageError='';
 function imageFailed(error){lastImageError=_t('地图图片未导出：')+error.message;message(lastImageError,true);}
 function clearImageError(){if(lastImageError&&$('error').textContent===lastImageError)message('',true);lastImageError='';}
 $('screenshot').onclick=async()=>{
  const {state}=getContext(),data=state.data;
  if(!data||$('screenshot').disabled)return;
  try{draw();save(await encode(viewCanvas(),'image/png'),`${data.metadata.filename}-crate-probability.png`);if(state.data===data)clearImageError();}
  catch(error){if(state.data===data&&!state.busy)imageFailed(error);}
 };
 $('mapImageExport').onclick=async()=>{
  const {state}=getContext(),data=state.data,button=$('mapImageExport');
  if(!data||state.imageExporting||button.disabled)return;
  state.imageExporting=true;button.disabled=true;_i18n?.setBusy('map-image',true);
  const progressText=_t('正在生成完整地图 JPEG，沿用当前筛选与图层设置…');let out,previousStatus;
  try{
   if(prepare)await prepare();
   if(state.data!==data||state.busy||state.simulationWaiting)return;
   const source={data:{...data,cells:data.cells.slice()},image:state.image?.snapshot?.()||state.image,objectImage:state.objectImage?.snapshot?.()||state.objectImage,cells:state.cells.slice(),lookup:new Map(state.lookup)},snapshotDisplay=getContext().display,options=mapOptions({snapshotRegions:true});
   out=document.createElement('canvas');
   previousStatus=$('status').textContent;message(progressText);
   const plan=imageExport.layout(source.data.rendering,{maxScale:root.CrateWebConfig?.static&&root.matchMedia?.('(pointer: coarse)').matches?1:1.5,bounds:options.coordinateSpace?.bounds});
   // Paint the progress message before the independent full-size render.
   await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
   out.width=plan.width;out.height=plan.height;const target=out.getContext('2d',{alpha:false});
   if(!target)throw Error(_t('无法分配地图图片画布，请关闭其他大图后重试。'));
   const result=imageExport.renderAsync?await imageExport.renderAsync(target,source,snapshotDisplay,options,plan):imageExport.render(target,source,snapshotDisplay,options,plan);
   const blob=await encode(out,'image/jpeg',.95);
   const extension=blob.type==='image/jpeg'?'jpg':'png';
   save(blob,_t`${source.data.metadata.filename}-完整地图.${extension}`);
   if(state.data===data&&!state.busy){clearImageError();message(_t`已导出完整地图 · ${plan.width} × ${plan.height} · ${(blob.size/1024**2).toFixed(1)} MB · ${source.data.metadata.previewOnly?details.previewLabel(source.data.metadata)+_t('（未计算概率）'):result.labels.toLocaleString()+_t(' 格倍率；请在图片查看器中放大至 100% 阅读。')}`);}
  }catch(error){if(state.data===data&&!state.busy){
   if(previousStatus!==undefined&&$('status').textContent===progressText)message(previousStatus);
   imageFailed(error);
  }}
  finally{if(out)out.width=out.height=1;state.imageExporting=false;_i18n?.setBusy('map-image',false);syncControls();}
 };

  $('cellFraction').onclick=()=>{
   const {state,display}=getContext();
   if(!state.selected){message(_t('先点击格子或按坐标定位。'),true);return;}
   download(fraction(state.data,state.selected,display));
  };
 }
 // Browsers keep the last selected folder per origin and picker ID. The two
 // plan toolbars share one ID for both Open and Save; maps have their own ID.
 const planPicker={id:'crate-atlas-plans',types:[{accept:{'application/json':['.json']}}]};
 const mapPicker={id:'crate-atlas-maps',types:[{accept:{'application/octet-stream':['.map','.yrm','.mpr']}}]};
 function bindOpenFile(input,options,onFile,getEpoch,message,selection={revision:0}){
  input.onchange=()=>{++selection.revision;if(input.files[0])return onFile(input.files[0]);};
  let nativeInput=false;
  input.onclick=async event=>{
   if(nativeInput||typeof root.showOpenFilePicker!=='function')return;
   event.preventDefault();
   const epoch=getEpoch(),ticket=++selection.revision;
   const current=()=>epoch===getEpoch()&&ticket===selection.revision&&!input.disabled;
   try{
    let handles;
    try{handles=await root.showOpenFilePicker(options);}
    catch(error){
     if(!current()||error.name==='AbortError')return;
     if(error.name!=='SecurityError')throw error;
     // Embedded browsers can expose the API but disallow it in this frame.
     nativeInput=true;try{input.click();}finally{nativeInput=false;}return;
    }
    const file=await handles[0].getFile();
    if(current())await onFile(file);
   }catch(error){if(current())message(error.message,true);}
  };
 }
 function bindMapFile(input,onFile,getEpoch,message){bindOpenFile(input,mapPicker,onFile,getEpoch,message);}
 // Both editor toolbars exchange the same map-scoped backup.
 function bindPlans({simulation,regions,formation,getState,getEpoch,message}){
  const $=id=>document.getElementById(id);
  function chooseParts(){
   const dialog=document.createElement('dialog'),title=document.createElement('h3'),buttons=document.createElement('div');
   dialog.id='mapBackupChoice';title.id='mapBackupTitle';title.textContent=_t('选择导入内容');
   dialog.setAttribute('aria-labelledby',title.id);buttons.className='actions';dialog.append(title,buttons);
   for(const [value,key] of [['all','全部导入'],['simulation','仅模拟放置'],['selection','仅区域划分'],['','取消']]){
    const button=document.createElement('button');button.type='button';button.textContent=_t(key);
    button.onclick=()=>dialog.close(value);buttons.append(button);
   }
   (document.fullscreenElement||document.body).append(dialog);
   const choice=new Promise(resolve=>dialog.addEventListener('close',()=>{dialog.remove();resolve(dialog.returnValue);},{once:true}));
   dialog.showModal();return choice;
  }
  const current=epoch=>epoch===getEpoch()&&!getState().busy&&!!getState().data;
  async function download(){
   const epoch=getEpoch();
   if(!current(epoch))return;
   try{
    const meta=getState().data.metadata;
    const name=(meta.filename||'map').split(/[\\/]/).pop().replace(/\.[^.]+$/,'').replace(/[<>:"|?*\x00-\x1f]/g,'_')+'.crate-atlas.json';
    let destination;
    if(typeof root.showSaveFilePicker==='function'){
     try{destination=await root.showSaveFilePicker({...planPicker,suggestedName:name});}
     catch(error){
      if(error.name==='AbortError')return;
      if(error.name!=='SecurityError')throw error;
     }
     if(!current(epoch))return;
    }
    const model=await simulation.backupModel();
    if(!current(epoch))return;
    const backup={format:'crate-atlas-plan',version:1,mapSha256:meta.sourceSha256,selection:regions.capturePartition()};
    if(model){backup.simulation=model.plan;backup.formationLabels=formation.captureLabels(model);backup.formationReserves=formation.captureReserves(model);}
    const blob=new Blob([JSON.stringify(backup)],{type:'application/json'});
    if(destination){
     const stream=await destination.createWritable();
     try{await stream.write(blob);await stream.close();}catch(error){await stream.abort().catch(()=>{});throw error;}
    }else{
     const a=document.createElement('a'),url=URL.createObjectURL(blob);
     a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
   }catch(e){if(current(epoch))message(e.message,true);}
  }
  let revision=0,lastError=null;
  async function restore(input,file){
   const epoch=getEpoch(),ticket=++revision;
   const valid=()=>current(epoch)&&ticket===revision;
   $('mapBackupChoice')?.close();
   try{
    if(file.size>128*1024*1024)throw Error(_t('备份文件过大（上限 128 MB）'));
    const fileText=await file.text();if(!valid())return;
    const data=JSON.parse(fileText),combined=data?.format==='crate-atlas-plan';
    if(combined&&data.version!==1)throw Error(_t('不支持的备份版本'));
    const hasRegions=!!data&&Object.hasOwn(data,'selection');
    const hasPlan=combined?Object.hasOwn(data,'simulation'):data?.schema===1;
    if(!hasRegions&&!hasPlan)throw Error(_t('无法识别的备份格式'));
    if((combined||hasRegions)&&data.mapSha256!==getState().data.metadata.sourceSha256)throw Error(_t('备份属于另一张地图'));
    const choice=hasRegions&&hasPlan?await chooseParts():hasRegions?'selection':'simulation';
    if(!choice||!valid())return;
    const commitRegions=choice!=='simulation'?regions.preparePartition(data.selection):null;
    if(choice!=='selection'){
     if(!combined&&file.size>8*1024*1024)throw Error(_t('增量方案不能超过 8 MB'));
     const model=await simulation.backupModel();if(!valid())return;
     if(!model)throw Error(_t('当前结果没有可编辑布局，请重新分析地图。'));
     const commitLabels=formation.prepareLabels(model,combined&&Object.hasOwn(data,'formationLabels')?data.formationLabels:[],combined&&Object.hasOwn(data,'formationReserves')?data.formationReserves:[]);
     simulation.restorePlan(model,combined?data.simulation:data);
     commitLabels();
    }
    commitRegions?.();
    if(!commitRegions&&input.id==='regionRestore')$('regionActionStatus').textContent=_t('已导入模拟放置');
    if(lastError&&$('error').textContent===lastError)message('',true);
    lastError=null;
   }catch(e){
    if(valid()){
     const text=_t('恢复失败：')+e.message;
     lastError=text;message(text,true);
     if(input.id==='regionRestore')$('regionActionStatus').textContent=text;
    }
   }finally{if(input.files[0]===file)input.value='';}
  }
  for(const id of ['regionBackup','simulationExport'])$(id).onclick=download;
  const selection={revision:0};
  for(const id of ['regionRestore','simulationImportFile']){
   const input=$(id);bindOpenFile(input,planPicker,file=>restore(input,file),getEpoch,message,selection);
  }
 }
 const api={report,csv,fraction,bind,bindPlans,bindMapFile};root.CrateMapExports=api;
 if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
