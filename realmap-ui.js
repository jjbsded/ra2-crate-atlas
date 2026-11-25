/* All displayed probabilities come from the integer backend result.
 * View state (filter, threshold, pan, zoom) never changes the probability model.
 */
(() => {
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const $=id=>document.getElementById(id), canvas=$('map'), ctx=canvas.getContext('2d');
 const platform=globalThis.CrateMapPlatform;
 const lightingControl=$('useMapLighting');
 $('mapLightingSetting').hidden=!!platform;
 const importVersion=CrateMapImportVersion.create($('version'));
 const desktopWidth=1600,desktopHeight=928;
 const compactViewport=platform&&matchMedia('(max-width:760px), (pointer: coarse) and (max-width:1100px), (orientation:landscape) and (max-height:600px) and (max-width:1200px)');
 const area={x:0,y:3,w:desktopWidth,h:878};let W=desktopWidth,H=desktopHeight,pixelRatio=1,compact=false;
 const occupancy=CrateOccupancyOverlay;
 const minimap=CrateMinimap;
 let selectionRevision=0,selectionKeyboard=null,badgePointerClient=null;
 let inspectionFrame=0,hoverDetails=null,hoverSuspended=false;
 let thresholdControl=null;
 const minimumMultiplier=()=>thresholdControl?.value??(Number($('threshold').value)||0);
 const state={crossTerrainBuff:false,data:null,image:null,cells:[],lookup:new Map(),selected:null,scale:1,x:0,y:0,drag:null,baseUrl:'',busy:false,visible:0,scheduled:false,editMode:null,objectOpacity:1,coordinateSpace:null,sceneMode:'all',touchNavigationOnly:!!platform?.static};
 const interactionHint=$('mapInteractionHint'),actionRow=interactionHint.parentElement,exportButtons=actionRow.querySelector('.canvas-export-tools');
 let hintLayoutFrame=null;
 function alignInteractionHint(){
  hintLayoutFrame=null;if(getComputedStyle(interactionHint).position!=='absolute')return;
  const row=actionRow.getBoundingClientRect(),buttons=exportButtons.getBoundingClientRect();if(!row.width)return;
  const gap=parseFloat(getComputedStyle(actionRow).columnGap)||0,available=Math.max(0,buttons.left-row.left-gap);
  const width=Math.min(interactionHint.scrollWidth,available),left=Math.max(0,Math.min((row.width-width)/2,available-width));
  for(const [name,value]of [['--hint-left',left+'px'],['--hint-max-width',available+'px']])if(interactionHint.style.getPropertyValue(name)!==value)interactionHint.style.setProperty(name,value);
 }
 function queueHintLayout(){if(hintLayoutFrame===null)hintLayoutFrame=requestAnimationFrame(alignInteractionHint);}
 const hintResizeObserver=new ResizeObserver(queueHintLayout);for(const node of [actionRow,interactionHint,exportButtons])hintResizeObserver.observe(node);
 new MutationObserver(queueHintLayout).observe(interactionHint,{childList:true,subtree:true,characterData:true});
 document.fonts?.ready.then(queueHintLayout);queueHintLayout();
 let mapSwitchRevision=0;
 const loadingPreview=document.createElement('figure'),loadingPreviewImage=document.createElement('img'),loadingPreviewCaption=document.createElement('figcaption');
 loadingPreview.id='mapLoadingPreview';loadingPreview.hidden=true;loadingPreviewImage.alt=_t('地形预览');loadingPreview.append(loadingPreviewImage,loadingPreviewCaption);document.body.append(loadingPreview);
 let loadingPreviewRevision=0,loadingPreviewUrl='';
 function clearLoadingPreview(){loadingPreviewRevision++;loadingPreviewUrl='';loadingPreview.hidden=true;loadingPreviewImage.removeAttribute('src');loadingPreviewImage.onload=null;}
 function showLoadingPreview(status,ticket){
  loadingPreviewCaption.textContent=_t('地形预览 · 完整场景加载中')+' · '+(_i18n?.message(status.message)||_t('正在加载地图…'));
  if(!status.previewUrl||status.previewUrl===loadingPreviewUrl)return;
  loadingPreviewUrl=status.previewUrl;loadingPreviewImage.onload=()=>{if(state.busy&&ticket===loadingPreviewRevision){loadingPreview.hidden=false;$('mapSwitchNotice').hidden=true;}};
  loadingPreviewImage.src=status.previewUrl;
 }
 function positionMapSwitch(){const notice=$('mapSwitchNotice');if(notice.hidden)return;const w=canvas.clientWidth,h=canvas.clientHeight,k=Math.min(w/W,h/H);notice.style.left=canvas.offsetLeft+(w-W*k)/2+(area.x+area.w/2)*k+'px';notice.style.top=canvas.offsetTop+(h-H*k)/2+(area.y+area.h/2)*k+'px';}
 function beginMapSwitch(){document.getElementById('mapBackupChoice')?.close();fadeListNotice();const ticket=++mapSwitchRevision,notice=$('mapSwitchNotice');notice.querySelector('strong').textContent=_t('地图切换中');notice.hidden=false;positionMapSwitch();return()=>{if(ticket===mapSwitchRevision)notice.hidden=true;};}
 state.lastPlayer=null;
 let rightScroll=null,mapCursor=null;
 const navigationTuning=CrateNavigationControls.create({host:document.body,enabled:false,onChange:()=>{rightScroll?.refresh();mapCursor?.refresh();schedule();}});
 mapCursor=CrateMapCursor.create({canvas,host:document.body,getPointer:canvasHoverClient,getStyle:()=>navigationTuning.settings.mousePointer,getState:()=>state});
 const screenScale=()=>pixelRatio/(devicePixelRatio||1);
 const camera=CrateMapNavigation.create({getView:()=>state,getArea:()=>area,getBounds:()=>state.coordinateSpace?.bounds,getFitBounds:()=>state.data?frameBounds():null,getMotionSettings:()=>navigationTuning.settings,getPixelScale:screenScale,onChange:()=>{navigationMotion();schedule();}});
 const readResult=CrateMapResults.createReader(platform?{readJSON:platform.readJSON,readBinary:platform.readBinary}:{
  async upgrade(url,{signal,lightingOnly=false,useMapLighting=true}){
   const endpoint=lightingOnly?'/api/maps/lighting':'/api/maps/recompute';
   const payload=lightingOnly?{result:url,useMapLighting}:{result:url};
   const job=await CrateLocalAPI.json(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal});
   return CrateLocalAPI.waitForMapJob(job,{signal,pollInterval:100,
    onProgress:()=>message(_t('正在加载地图…'))});
  }
 }),resultLoader=CrateMapResults.createLoader(readResult);
 let simulation=null,applyingProbability=false,cellRankings=null,listNotice=null;
 const annotationAPI=window.CrateObjectAnnotations;
 let healthMode='auto',healthAtlas=null,annotationCache=null,shownPrices=null;
 function objectAnnotations(){
  const data=state.data;if(!data||!annotationAPI)return null;
  const activeModel=simulation?.model,model=activeModel?.source.sourceSha256===data.metadata.sourceSha256&&activeModel?.source.version===data.metadata.version?activeModel:null;
  const source=model?.source||data.rendering.objectAnnotations;
  if(!source)return null;
  const objects=model?(simulation.considered?model.current().objects:model.originalObjects):source.objects;
  if(!objects)return null;
  if(annotationCache?.data!==data||annotationCache.objects!==objects||annotationCache.count!==objects.length)
   annotationCache={data,objects,count:objects.length,layout:annotationAPI.build(objects,source,state.lookup)};
  return annotationCache.layout;
 }
 const objectPrices=()=>objectAnnotations()?.prices;
 function fadeListNotice(){if(!listNotice)return;const item=listNotice;listNotice=null;clearTimeout(item.hold);item.classList.add('leaving');setTimeout(()=>item.remove(),220);}
 function showListBoundary({label,index}){fadeListNotice();const item=document.createElement('div');item.className='cell-list-notice';item.setAttribute('role','status');item.textContent=_t`${_t(label)} · 第 ${index} 号`;item.style.top=canvas.offsetTop+8+'px';$('canvasHost').append(item);listNotice=item;item.hold=setTimeout(()=>{if(listNotice===item)fadeListNotice();},3000);}
 const historyNotice=CrateEditHistory.createNotices();
 const editHistory=CrateEditHistory.create({onTravel:({redo,label})=>historyNotice(_t(redo?'重做':'撤销')+' · '+label),onError:error=>message(error.message,true)});
 editHistory.subscribe(status=>{
  for(const [id,redo]of [['editUndo',false],['editRedo',true]]){const button=$(id),label=redo?status.redoLabel:status.undoLabel;button.disabled=!(redo?status.canRedo:status.canUndo);button.title=(label?_t(redo?'重做':'撤销')+' · '+label:_t(redo?'没有可以重做的修改':'没有可以撤销的修改'))+' · '+(redo?'Ctrl+Y / Ctrl+Shift+Z':'Ctrl+Z');}
 });
 $('editUndo').onclick=()=>editHistory.undo();$('editRedo').onclick=()=>editHistory.redo();
 const titleTransparencyKey='crate-atlas.region-title-transparency.v1';
 try{const saved=Number(localStorage.getItem(titleTransparencyKey));if(Number.isFinite(saved)&&saved>=0&&saved<=100)$('regionTitleTransparency').value=saved;}catch{}
 function syncTitleTransparency(){$('regionTitleTransparencyValue').textContent=$('regionTitleTransparency').value+'%';}
 syncTitleTransparency();
 $('regionTitleTransparency').oninput=()=>{syncTitleTransparency();schedule();};
 $('regionTitleTransparency').onchange=()=>{try{localStorage.setItem(titleTransparencyKey,$('regionTitleTransparency').value);}catch{}};
 const dynamicTitleLabel=document.createElement('label'),dynamicTitleInput=document.createElement('input');
 dynamicTitleInput.type='checkbox';dynamicTitleInput.id='dynamicRegionTitles';dynamicTitleInput.checked=true;
 dynamicTitleLabel.append(dynamicTitleInput,' '+_t('动态区域标题'));$('regionBorders').parentElement.after(dynamicTitleLabel);
 const terrain3d=platform?.terrain3d===false?{open(){},close(){},select(){}}:CrateTerrain3D.create({loadPatch:platform?.terrain3dPatch,getContext:()=>state.selected?{cell:state.selected,data:state.data,result:state.baseUrl+'result.json',probability:state.data.metadata.previewOnly?null:{display,lookup:state.lookup,options:mapOptions(),buff:buffField,units:buffs,mode:probabilityMode}}:null,onSelect:(x,y)=>{const c=state.lookup.get(`${x},${y}`);if(c)select(c);}});
 $('terrain3dOpen').onclick=()=>terrain3d.open();
 const details=CrateMapDetails.create({onListStep:fadeListNotice,onListBoundary:showListBoundary,onListFocus:kind=>{if(kind==='ranking')return;const input=$(kind==='connections'?'seaLandToggle':'markers');if(!input.checked){input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));}}});
 const {previewLabel}=CrateMapDetails;
 let display,ordinaryDisplay;
 state.multiplierBasis='relative';
 const regularMapDisplay=data=>state.multiplierBasis==='absolute'?CrateProbabilityDisplay.absolute(data,ordinaryDisplay):ordinaryDisplay;
 const fractionButtonLabel=$('cellFraction').textContent;
 const miniState={position:null,minimized:false};
 const mapViewCache=CrateMapRenderer.createViewCache(undefined,schedule);let miniArtwork=null;
 let recoveryCanvas=null;
 function* warmViewport(){
  const data=state.data;if(!data)return;
  if(!recoveryCanvas){recoveryCanvas=document.createElement('canvas');recoveryCanvas.width=recoveryCanvas.height=64;}
  const target=recoveryCanvas.getContext('2d');target.setTransform(1,0,0,1,0,0);
  target.drawImage(canvas,0,0,64,64);yield;
  for(const owner of [mapViewCache,regions,buffField])if(owner.warmup){const iterator=owner.warmup(target);for(;;){if(state.data!==data){iterator.return?.();return;}const part=iterator.next();if(part.done)break;yield;}}
 }
 const interaction=window.CrateMapPriority;interaction.configure({warm:warmViewport,canWarm:()=>!!state.data&&!document.hidden&&!state.busy&&!state.drag&&!regions.dragging&&!simulation?.dragging});
 window.addEventListener('blur',e=>{if(e.target===window)interaction.leave();});
 window.addEventListener('focus',e=>{if(e.target===window&&!document.hidden)interaction.resume();});
 document.addEventListener('visibilitychange',()=>document.hidden?interaction.leave():interaction.resume());
 document.addEventListener('freeze',()=>interaction.leave());document.addEventListener('resume',()=>{if(!document.hidden)interaction.resume();});
 window.addEventListener('pageshow',()=>{if(!document.hidden)interaction.resume();});
 for(const type of ['pointerdown','wheel'])canvas.addEventListener(type,e=>{if(state.data&&minimap.contains(area,pointer(e))&&(type==='wheel'||e.button===2||e.button===0&&!state.editMode))interaction.input();},{capture:true,passive:true});
 canvas.addEventListener('pointermove',e=>{if(e.buttons)interaction.move();},{capture:true,passive:true});
 for(const type of ['pointerup','pointercancel'])canvas.addEventListener(type,()=>interaction.end(),{capture:true,passive:true});
 const navigationCanvas=document.createElement('canvas');navigationCanvas.id='mapNavigationCanvas';navigationCanvas.className='map-navigation-canvas';navigationCanvas.hidden=true;navigationCanvas.setAttribute('aria-hidden','true');$('canvasHost').append(navigationCanvas);
 const navigationContext=navigationCanvas.getContext('2d');
 let controlsKey='',navigationControlsKey='',legendControl=null;
 const layerButtons={regionColorOverlay:_t('区域图层:')};
 const layerOn=id=>id==='unitBuffOverlay'?$(id).checked:$(id).getAttribute('aria-pressed')==='true';
 let regionLayerMode='auto';
 const autoRegionLayer=()=>regionLayerMode==='auto';
 let ctrlRegionPreview=null;
 function autoRegionWanted(){return state.editMode==='region'||state.editMode==='place'&&$('simulationTool')?.value==='place'&&['MTNK','HYD','YHVR'].includes($('simulationObject')?.value);}
 function syncAutoRegionLayer(){if(!autoRegionLayer())return;const value=!!ctrlRegionPreview||autoRegionWanted();if(layerOn('regionColorOverlay')===value)return;setLayer('regionColorOverlay',value);regions.overlayChanged();schedule();}
 function setLayer(id,value){
  const button=$(id);button.setAttribute('aria-pressed',String(value));button.dataset.mode=regionLayerMode;button.title=autoRegionLayer()?_t('自动：区域统计模式，或放置灰熊坦克、海蝎、尤里气垫船时开启。'):_t('左键顺序切换，右键反向切换');CrateDisplayModes.label(button,layerButtons[id],autoRegionLayer()?_t('自动'):value?_t('开'):_t('关'),['关','开','自动'].map(_t));
 }
 for(const id of Object.keys(layerButtons)){
  const cycle=direction=>{simulation?.dismissPicker();ctrlRegionPreview=null;regionLayerMode=CrateDisplayModes.next(regionLayerMode,direction,['off','on','auto']);setLayer(id,autoRegionLayer()?autoRegionWanted():regionLayerMode==='on');regions.overlayChanged();schedule();};
  setLayer(id,false);$(id).onclick=()=>cycle(1);$(id).oncontextmenu=e=>{e.preventDefault();e.stopPropagation();cycle(-1);};
 }
 $('unitBuffOverlay').addEventListener('change',schedule);
 $('mapCrossTerrainBuff').onchange=e=>{
  state.crossTerrainBuff=e.target.checked;
  buffs.refresh(0,true);buffField.refresh();cellRankings?.refresh();terrain3d.refresh?.();schedule();
 };
 function applyUnitDisplay(){
  const mode=$('unitDisplay').value;$('objects').checked=mode!=='occupied';$('blocked').checked=mode.includes('occupied');state.objectOpacity=mode.startsWith('translucent')?.5:1;
  for(const id of ['objects','blocked'])$(id).dispatchEvent(new Event('change'));schedule();
 }
 $('unitDisplay').addEventListener('change',applyUnitDisplay);
 function ctrlPicker(held){
  if(held){if(ctrlRegionPreview||!state.data)return;ctrlRegionPreview={before:layerOn('regionColorOverlay'),picked:null};setLayer('regionColorOverlay',true);}
  else{if(!ctrlRegionPreview)return;const previous=ctrlRegionPreview;ctrlRegionPreview=null;if(autoRegionLayer())setLayer('regionColorOverlay',autoRegionWanted());else if(previous.picked!=='region')setLayer('regionColorOverlay',previous.before);}
  regions.overlayChanged();schedule();
 }
 const measurementToggle=$('showMeasurements');
 const measurements=CrateMapMeasurements.create({canvas,state,area,viewport:()=>({width:W,height:H,pixelRatio}),pointer,getPointer:canvasHoverClient,pick,hit:mapHit,t:_t,
  onCursorChange:()=>mapCursor?.refresh(),isVisible:()=>measurementToggle.checked,
  onCopy:value=>simulation.setClipboard(value),onHiddenShortcut:point=>{
   endBorrowedTool();simulation?.cancelInteraction();
   showEditNotice(point||canvasHoverClient()||{clientX:innerWidth/2,clientY:innerHeight/2},_t('请先启用「显示测量线段」'));
  },
  canStart:target=>keyboardEnabled(target,true)&&!simulation?.hasMoveTarget,
  enterView:()=>{
   endBorrowedTool();
   const before={mode:state.editMode,restoreAside:regions.captureAside()};
   simulation?.cancelInteraction();setEditMode(null,true);canvas.dataset.measuring='true';
   mapCursor?.refresh();return before;
  },
  leaveView:(before,restore)=>{
   delete canvas.dataset.measuring;
   setEditMode(restore?before.mode:state.editMode,true);
   if(restore)before.restoreAside();
   mapCursor?.refresh();
  },
  stopCamera:()=>camera.stop(),hint:phase=>{
   mapCursor?.refresh();interactionHint.textContent=_t(phase==='copy'?'复制测量线段 · 左键放下':phase==='translate'?'平移测量线段 · 左键放下 · 右键取消 · Delete 删除':phase==='held'?'测量线段 · 左键放下 · 右键取消 · Delete 删除':'测量线段 · 点击起点再点终点，或拖动绘制');interactionHint.title=interactionHint.textContent;
  }
 });
 measurementToggle.addEventListener('change',()=>{
  if(measurementToggle.checked)measurements.sync();else measurements.cancel();
  schedule();
 });
 $('showFormationNumbers').addEventListener('change',schedule);
 const regionPreview=document.createElement('canvas');regionPreview.id='regionBrushPreview';regionPreview.setAttribute('aria-hidden','true');Object.assign(regionPreview.style,{position:'absolute',pointerEvents:'none',zIndex:'1'});canvas.after(regionPreview);
 const regionPreviewContext=regionPreview.getContext('2d');let regionPreviewScheduled=false;
 function scheduleRegionPreview(){if(regionPreviewScheduled)return;regionPreviewScheduled=true;requestAnimationFrame(()=>{regionPreviewScheduled=false;drawRegionPreview();});}
 function drawRegionPreview(){
  regionPreview.hidden=!regions.active||!layerOn('regionColorOverlay')||!state.data;if(regionPreview.hidden)return;
  if(regionPreview.width!==canvas.width||regionPreview.height!==canvas.height){regionPreview.width=canvas.width;regionPreview.height=canvas.height;}
  Object.assign(regionPreview.style,{left:canvas.offsetLeft+'px',top:canvas.offsetTop+'px',width:canvas.clientWidth+'px',height:canvas.clientHeight+'px',objectFit:getComputedStyle(canvas).objectFit});
  const target=regionPreviewContext;target.setTransform(pixelRatio,0,0,pixelRatio,0,0);target.clearRect(0,0,W,H);target.save();target.beginPath();target.rect(area.x,area.y,area.w,area.h);target.clip();regions.preview(target,state);target.restore();
 }
 const regions=CrateRegionStatisticsUI.create({editHistory,getState:()=>state,getDisplay:()=>display,schedule,schedulePreview:scheduleRegionPreview,pick,area,loadNavigation:platform?.regionNavigation,prepareNavigation:signal=>simulation?.whenLayoutReady(signal),
  onMode:enabled=>{if(enabled&&state.selected)deselect();},onPickerChange:()=>simulation?.refreshCursor(),getPickerMode:()=>simulation?.pickerMode,
  onAside:mode=>{seaLand.setInspecting(mode==='connections');details.setAside(mode,!state.editMode);if(mode==='connections')void inspectShipyards();},
  showOverlay:()=>layerOn('regionColorOverlay'),isAutoOverlay:autoRegionLayer,enterRegionMode:()=>chooseEditMode('region'),
  revealMap:()=>$('canvasHost').scrollIntoView({block:'start',inline:'nearest'}),
  onRegionsChanged:()=>simulation?.refreshColors(),onTargetRegions:()=>simulation?.refreshTargets(),getBuffs:()=>buffs.statistics(),getUnitBuffEntries:()=>buffs.values(),getPlacementBuffs:()=>buffs.placementTotals,getPrices:objectPrices,onInteraction:rememberPlayer,
  onPending:value=>{state.regionPending=value;simulation?.syncActivity();},onError:error=>message(error.message,true)
 });
 $('regionBorders').addEventListener('change',()=>regions.bordersChanged());
 let defaultBuffRadius=3,currentBuffRadius=3,radiusOverridden=false;
 const formation=CrateRegionFormation.create({getState:()=>state,getRegion:()=>regions.formationRegion,getRegions:()=>regions.targetRegions,getSimulation:()=>simulation,
  getRegularDisplay:()=>CrateProbabilityDisplay.absolute(state.data,ordinaryDisplay),getPolicy:()=>probabilityPolicy.mode,getRadius:()=>CrateBuffReference.radius(currentBuffRadius),showNotice:showEditNotice,schedule});
 function rememberPlayer(cell,numbers){if(!cell||cell.virtual)return;const player=regions.playerAt(cell,numbers);if(player!==null&&player!==state.lastPlayer){state.lastPlayer=player;schedule();}}
 const buffs=CrateUnitBuff.create(()=>state,()=>display,()=>currentBuffRadius,regions.membership,{
  onChange:()=>{if(!applyingProbability)regions.updateBuffs();schedule();},
  onPending:value=>{state.unitBuffPending=value;$('unitBuffRadius').setAttribute('aria-busy',String(value));simulation?.syncActivity();},
  onError:error=>message(error.message,true)
 });
 let buffError='';
 const buffField=CrateBuffExpectationUI.create({getState:()=>state,getRadius:()=>currentBuffRadius,isEditing:()=>simulation?.dragging,schedule,
  onPending:(value,work)=>{state.buffExpectationPending=value;state.buffExpectationComputing=work?.calculating??value;simulation?.syncActivity();},
  onChange:()=>{terrain3d.refresh?.();cellRankings?.refresh();},
  onError:error=>{buffError=error.message;message(buffError,true);},
  onComplete:()=>{if(buffError&&$('error').textContent===buffError)message('',true);buffError='';}});
 cellRankings=CrateCellRankings.create({getState:()=>state,getDisplay:()=>display,getBuff:()=>buffField.rankingSource(),retryBuff:()=>buffField.retry(),getPrices:objectPrices,onChange:status=>details.rankingChanged(status)});
 details.bindRankings(cellRankings,coordinateAt);
 const displayTuning=CrateMapDisplayControls.create({host:document.body,onChange:settings=>{state.coordinateSpace?.configure(settings);miniArtwork=null;schedule();}});
 let probabilityMode='crate';
 const healthModes={auto:'自动',on:'开',off:'关'};
 function syncHealthToggle(){
  const button=$('healthToggle');if(!button)return;
  CrateDisplayModes.label(button,_t('生命值:'),_t(healthModes[healthMode]),Object.values(healthModes).map(_t));
  button.dataset.mode=healthMode;button.disabled=!state.data||state.busy;
 }
 CrateDisplayModes.bind($('healthToggle'),direction=>{healthMode=CrateDisplayModes.next(healthMode,direction,Object.keys(healthModes));syncHealthToggle();schedule();});
 let showZeroPrices=false;
 function syncZeroPriceToggle(){
  const button=$('zeroPriceToggle');if(!button)return;
  CrateDisplayModes.label(button,_t('显示全0价格:'),_t(showZeroPrices?'开':'关'),['关','开'].map(_t));
  button.setAttribute('aria-pressed',String(showZeroPrices));button.disabled=!state.data||state.busy;
 }
 CrateDisplayModes.bind($('zeroPriceToggle'),()=>{showZeroPrices=!showZeroPrices;syncZeroPriceToggle();schedule();});
 const policyNames={regular:'常规刷新',opening:'开局平均',difference:'开局差分'};
 const probabilityPolicy=CrateProbabilityPolicy.create({getState:()=>state,getOrdinary:()=>ordinaryDisplay,publish:publishPolicyDisplay,
  onPending:value=>{state.probabilityPolicyPending=value;$('probabilityPolicy').setAttribute('aria-busy',String(value));syncPolicyControls();},
  onError:error=>{message(error.message,true);syncPolicyControls();}});
 function syncPolicyControls(){const mode=probabilityPolicy.mode;CrateDisplayModes.label($('probabilityPolicy'),_t('刷新:'),_t(policyNames[mode]),Object.values(policyNames).map(_t),'D');$('probabilityPolicy').dataset.mode=mode;
  const button=$('multiplierBasis');button.dataset.mode=state.multiplierBasis;
  CrateDisplayModes.label(button,_t('倍率:'),_t(state.multiplierBasis==='absolute'?'绝对':'相对'),['相对','绝对'].map(_t));syncDisplayControls();}
 let displayControlsStamp='';
 function syncDisplayControls(){
  const valid=!!state.data&&!state.busy&&!state.data.metadata.previewOnly,difference=probabilityPolicy.mode==='difference',region=valid&&layerOn('regionColorOverlay');
  const stamp=[valid,difference,region].join('|');if(stamp===displayControlsStamp)return;displayControlsStamp=stamp;
  const disable=(ids,disabled)=>{for(const id of ids){const input=$(id);input.disabled=disabled;const label=input.closest('label')||input.closest('.slider-card')?.querySelector('label');label?.classList.toggle('disabled-property',disabled);}};
  // Display preferences can be prepared while their corresponding layer is hidden.
  disable(['opacityRange','opacity','thresholdRange','threshold','regionTransparency','regionTitleTransparency','palette','filter','colorText','unitOnlyColorText','zeroLayer','zeroValues','regionBorders','dynamicRegionTitles','regionShowTotals'],!valid);
  for(const id of ['baselineLayer','baselineValues','unitOnlyBaselineLayer','unitOnlyBaselineValues']){disable([id],!valid);$(id).title=difference?_t('开局差分忽略基础倍率筛选'):'';}
  regions.syncControls();
 }
 function publishPolicyDisplay(next){
  const old=display;display=next;state.probabilityPolicyPublished=next.metadata.probabilityPolicy||'regular';state.openingPolicyConfig=next.metadata.opening||null;state.incoming=state.outgoing=null;++selectionRevision;state.overlayDirty=null;
  if(window.CrateMapViewer){window.CrateMapViewer.display=next;window.CrateMapViewer.probabilityPolicy=probabilityPolicy;}
  $('cellFraction').textContent=next.metadata.probabilityPolicy?_t('导出当前数值'):fractionButtonLabel;
  if(old!==next&&state.data){regions.beforeLoad({preserveAuto:true});regions.load({preserve:true,allowAuto:false});buffs.refresh(0,true);details.update(state.prepared,display,{busy:state.busy,lookup:state.lookup,onFocus:focus});if(state.selected)details.cell(state.selected,state.data,display);cellRankings.refresh();}
  if(state.selected)void showSources(state.selected,true);
  buffField.refresh();terrain3d.refresh?.();syncPolicyControls();schedule();
 }
 CrateDisplayModes.bind($('probabilityPolicy'),direction=>{void probabilityPolicy.setMode(CrateDisplayModes.next(probabilityPolicy.mode,direction,Object.keys(policyNames)));});
 CrateDisplayModes.bind($('multiplierBasis'),()=>{state.multiplierBasis=state.multiplierBasis==='absolute'?'relative':'absolute';void probabilityPolicy.refresh();});
 function visibleMagnitude(value){
  return probabilityMode==='buff'||probabilityMode==='units'
   ?CrateBuffReference.displayed(value,!!display?.metadata.probabilityPolicy)
   :CrateProbabilityDisplay.round(Math.abs(value));
 }
 const displayBaseMultiplier=()=>visibleMagnitude(display?.baseMultiplier??1);
 const legendMaximum=()=>probabilityMode==='buff'?buffField.maximum:probabilityMode==='units'?buffs.maximum:display?.maxMultiplier||1;
 const layoutStyle=getComputedStyle(document.documentElement);
 const layoutFields=[['--map-aside-gap','地图与侧栏间距'],['--aside-button-x','按钮水平内边距'],['--aside-button-y','按钮垂直内边距']];
 CrateMapDisplayControls.create({host:document.body,visible:false,custom:{
  id:'asideLayoutTuning',caption:'右侧栏布局 · 调试',
  defaults:Object.fromEntries(layoutFields.map(([key])=>[key,parseFloat(layoutStyle.getPropertyValue(key))])),
  specs:layoutFields.map(([key,label])=>[key,label,'number','px'])
 },onChange:settings=>{
  for(const [key,value] of Object.entries(settings))document.documentElement.style.setProperty(key,value+'px');
  details.refreshListLayout();
 }});
 CrateAsideScrollbar.install($('mapAside'));
 const paletteTuning=CrateMapDisplayControls.createPalette({host:document.body,visible:false,getMaximum:legendMaximum,onChange:(settings,key)=>{CrateProbability.configurePalette(settings);if(/^(cool|warm)/.test(key||''))$('palette').value=key.startsWith('cool')?'cool':'warm';schedule();}});
 const selectionTuning=CrateMapDisplayControls.create({host:document.body,visible:false,onChange:()=>schedule(),custom:{id:'selectionTuning',caption:'选中坐标提示 · 调试',defaults:CrateSelectionProbability.badgeDefaults,specs:[
  ['badgeOpacity','基础不透明度','number','%',100],['badgeNearOpacity','靠近时不透明度','number','%',100],['badgeFadeEnabled','鼠标靠近渐隐','checkbox'],['badgeFadeRadius','鼠标影响距离','number','px'],['badgeGap','距选中格间距','number','px'],['badgeAvoidance','标签避让间距','number','px']
 ]}});
 const seaLand=CrateSeaLandConnections.create({getState:()=>state,loadRules:async()=>(await simulation.getSource()).rules,schedule,onChange:value=>{details.connections(value);schedule();},onError:error=>message(error.message,true)});
 const shipyardChecks=new WeakMap();
 async function inspectShipyards(){const data=state.data;if(!data)return;if(data.metadata.shipyards){details.shipyards(data.metadata.shipyards);return;}
  details.shipyards(null);let work=shipyardChecks.get(data);
  if(!work){work=simulation.getSource().then(source=>CrateShipyardRules.inspect(source.map,source.rules));shipyardChecks.set(data,work);}
  try{const info=await work;if(state.data===data){data.metadata.shipyards=info;details.shipyards(info);}}
  catch(error){shipyardChecks.delete(data);if(state.data===data)details.shipyards({error:error.message,blocked:[],unknown:[]});}
 }
 $('seaLandToggle').onchange=()=>{seaLand.setEnabled($('seaLandToggle').checked);syncSeaLand();schedule();};
 function syncSeaLand(){const input=$('seaLandToggle');input.disabled=!state.data;input.checked=seaLand.enabled;}
 for(const id of ['markers','seaLandToggle']){
  // Both controls share one visible tab frame without nesting interactive HTML.
  $(id).parentElement.addEventListener('click',e=>{if(!e.target.closest('button,input'))$(id).parentElement.querySelector('button').click();});
 }
 function setEditMode(next,preview=false,restoring=false){
  if(!preview&&measurements.engaged)measurements.cancel(false);
  const borrowed=!preview&&state.borrowedTool;
  if(borrowed&&!restoring&&next==='place'&&state.editMode==='place')return;
  if(borrowed){
   state.borrowedTool=null;
   $('simulationTool').value=borrowed.tool;
  }
  hideEditNotice();
  const hint=$('mapInteractionHint');hint.hidden=false;hint.textContent=_t(next==='place'?'左键绘制 · 右键单击返回查看 · 右键拖动快速移动 · 双键拖动平移 · 滚轮缩放 · Ctrl 滴管 · Z 测量':next==='region'?'左键划分 · 右键单击返回查看 · 右键拖动快速移动 · 双键拖动平移 · 滚轮缩放 · Shift 反转加入／移出 · Alt 抹除 · Ctrl+Alt 恢复 · Ctrl 滴管 · Z 测量':'点击选格 · Z 测量 · Shift 移动 · Alt 抹除 · Ctrl+Alt 恢复 · 右键单击取消选中 · 右键拖动快速移动 · 双键拖动平移 · 滚轮缩放');
  hint.title=next?hint.textContent:hint.textContent+' · '+_t('点端点可调整，点线段或信息框可整体平移');
  const previous=state.editMode;
  if(next===previous){
   if(next==='place'&&!simulation?.active)simulation?.open();
   else if(preview||restoring){simulation?.sync();schedule();}
   syncAutoRegionLayer();return;
  }
  state.editMode=next;
  selectionKeyboard?.cancel();if(next&&!preview&&state.selected)deselect();
  const tools=$('editTools');
  tools.dataset.activeTool=next||'view';
  $('viewMode').setAttribute('aria-pressed',String(!next));
  $('simulationPlaceTab').setAttribute('aria-pressed',String(next==='place'));
  if(next!=='place')simulation?.close();
  regions.setMode(next==='region',!!next,!preview&&!restoring);
  if(next==='place')simulation?.open();
  simulation?.sync();
  syncAutoRegionLayer();
  if(ctrlRegionPreview)setLayer('regionColorOverlay',true);
  if(borrowed&&next===borrowed.mode){
   borrowed.restoreAside();
   if(state.selected&&!state.incoming&&!state.outgoing)void showSources(state.selected);
  }
  schedule();
 }
 function chooseEditMode(next){simulation?.dismissPicker();setEditMode(next);}
 function syncProbabilityToggle(){
  const any=!$('heatmap').disabled&&CrateDisplayModes.showsProbability(probabilityMode)&&(probabilityMode==='units'?$('unitOnlyHeatmap').checked||$('unitOnlyValues').checked:$('heatmap').checked||$('values').checked);
  CrateDisplayModes.label($('probabilityToggle'),_t('视图:'),_t(CrateDisplayModes.names[probabilityMode]),Object.values(CrateDisplayModes.names).map(_t),_t('空格'));
  $('probabilityToggle').dataset.mode=probabilityMode;
  $('probabilityToggle').setAttribute('aria-pressed',String(!!state.data&&probabilityMode!=='off'));
  $('probabilityToggle').disabled=!state.data||state.busy;
  buffField.setEnabled(probabilityMode==='buff'&&(any||!!state.selected));
 }
 CrateDisplayModes.bind($('probabilityToggle'),direction=>{probabilityMode=CrateDisplayModes.next(probabilityMode,direction,state.data?.metadata.previewOnly?['price','off']:undefined);syncProbabilityToggle();schedule();});
 function syncSceneToggle(){const button=$('sceneToggle');CrateDisplayModes.label(button,_t('场景:'),_t({all:'开',units:'仅模拟',off:'关'}[state.sceneMode]),['开','仅模拟','关'].map(_t));button.dataset.mode=state.sceneMode;button.setAttribute('aria-pressed',String(state.sceneMode!=='off'));button.disabled=!state.data;}
 CrateDisplayModes.bind($('sceneToggle'),direction=>{simulation?.cancelInteraction();state.sceneMode=CrateDisplayModes.next(state.sceneMode,direction,['all','units','off']);syncSceneToggle();simulation?.sync();schedule();});
 syncSceneToggle();
 for(const id of ['unitOnlyHeatmap','unitOnlyValues','unitOnlyBaselineLayer','unitOnlyBaselineValues','unitOnlyColorText'])$(id).addEventListener('change',()=>{if(probabilityMode==='units')syncProbabilityToggle();schedule();});
 for(const id of ['regionShowTotals','simulationConsider','minimapToggle'])CrateDisplayModes.reverseToggle($(id));
 function syncModeAvailability(){
  lightingControl.disabled=state.busy||!state.data;
  syncHealthToggle();syncProbabilityToggle();
  syncZeroPriceToggle();
  syncSceneToggle();
  const disabled=state.busy||!state.data||!!state.data.metadata.previewOnly;
  regions.syncControls();
  $('regionToolbar').inert=disabled;
  $('multiplierBasis').disabled=$('probabilityPolicy').disabled=disabled;
  $('regionToggle').disabled=disabled;
  $('regionToggle').title=state.busy?_t('正在加载地图，请稍候。'):!state.data?_t('请先加载地图。'):state.data.metadata.previewOnly?_t('外观预览没有概率，无法统计'):_t('划分地区并比较概率');
 }
 function setBusy(value){
  if(value&&measurements.engaged)measurements.cancel();
  if(value&&state.borrowedTool)setEditMode(null);
  clearLoadingPreview();
  _i18n?.setBusy('analysis',value);
  document.body.classList.toggle('analysis-busy',value);
  state.busy=value;if(value){rightScroll?.cancel();camera.stop();}state.activityText='';$('loadHeck').disabled=$('mapFile').disabled=value;$('progress').hidden=!value;
  syncModeAvailability();
  globalThis.CrateResourceUI?.setAnalyzing(value);
  $('retryMod').disabled=value;
  $('resourcesOpen').disabled=$('version').disabled=value;if($('loadLocalMap'))$('loadLocalMap').disabled=value;
  $('reanalyzeResources').disabled=value||!state.data;
  $('retryApprox').disabled=value;
  if(value)$('progress').value=0;
  simulation?.sync();
 }
 const jobResult=job=>{const ticket=loadingPreviewRevision;return CrateLocalAPI.waitForMapJob(job,{pollInterval:250,onProgress:status=>{
  if(ticket!==loadingPreviewRevision)return;
  message(status.done?_t('正在准备完整结果…'):(_i18n?.message(status.message)||_t('正在分析地图…')));$('progress').value=status.progress;
  showLoadingPreview(status,ticket);
 }});};
 for(const id of ['heatmap','values'])$(id).addEventListener('change',syncProbabilityToggle);
 const fixed=n=>Number(n).toFixed(1);
 function message(text,error=false){
  $(error?'error':'status').textContent=text;
  if(!error&&state.busy){state.activityText=text;simulation?.syncActivity();}
 }
 function schedule(){if(!state.scheduled){state.scheduled=true;requestAnimationFrame(()=>{state.scheduled=false;draw();});}}
 let navigationTimer=null;
 function navigationMotion(delay=140){
  state.navigating=true;clearTimeout(navigationTimer);
  navigationTimer=setTimeout(()=>{navigationTimer=null;state.navigating=false;if(!state.drag&&!regions.dragging&&!simulation?.dragging&&!camera.active)camera.settle();schedule();},delay);
 }
 function stopNavigation(){clearTimeout(navigationTimer);navigationTimer=null;state.navigating=false;}
 function diamond(x,y,rx,ry){ctx.beginPath();ctx.moveTo(x,y-ry);ctx.lineTo(x+rx,y);ctx.lineTo(x,y+ry);ctx.lineTo(x-rx,y);ctx.closePath();}
 function text(value,x,y,color='#dce9f1',size=16,align='left',maxWidth){ctx.font=`${size}px "Microsoft YaHei",sans-serif`;ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(value,x,y,maxWidth??(align==='right'?x-26:align==='left'?W-x-26:W));}
 function numerator(c){return display.get(c).numerator;}
 function thresholdPass(c){return display.meetsThreshold(c,minimumMultiplier());}
 const multiplier=c=>display.get(c).multiplier;
 function frameBounds(){const r=minimap.terrainRendering(state);return {x:r.offsetX||0,y:r.offsetY||0,w:r.width,h:r.height};}
 function frame(){camera.stop();const b=frameBounds();state.scale=Math.min(area.w/b.w,area.h/b.h);state.x=area.x+area.w/2-(b.x+b.w/2)*state.scale;state.y=area.y+area.h/2-(b.y+b.h/2)*state.scale;camera.clamp();schedule();}
 function zoom(factor,px=area.x+area.w/2,py=area.y+area.h/2){
  camera.stop();const next=camera.zoom(state.scale*factor);navigationMotion(400);
  state.x=px-(px-state.x)*next/state.scale;state.y=py-(py-state.y)*next/state.scale;state.scale=next;
  const d=state.drag;
  // Continue panning from the zoomed camera, never from the pre-zoom origin.
  if(d&&(d.mode==='map'||d.mode==='pan'))Object.assign(d,{x:px,y:py,startX:state.x,startY:state.y,moved:true});
  Object.assign(state,camera.drag({x:state.x,y:state.y,scale:state.scale}));schedule();
  if(d&&(d.mode==='map'||d.mode==='pan'))camera.beginDrag();
 }
 function centerCell(c){camera.stop();state.x=area.x+area.w/2-c.px*state.scale;state.y=area.y+area.h/2-c.py*state.scale;camera.clamp();schedule();}
 function focus(c){if(!c)return;select(c);state.scale=Math.max(state.scale,2.5);centerCell(c);}
 function moveSelection(direction){
  if(!state.data)return;
  if(state.editMode){panKeyboard(direction);return;}
  const c=state.selected?neighbor(state.selected,direction):centerCandidate();if(!c)return;
  select(c);revealSelection(c,direction);
 }
 function coordinateAt(x,y){return state.coordinateSpace?.get(x,y)||state.lookup.get(x+','+y)||null;}
 function neighbor(c,d){return c?coordinateAt(c.x+d.dx,c.y+d.dy):null;}
 function centerCandidate(){
  const r=canvas.getBoundingClientRect(),k=Math.min(r.width/W,r.height/H),left=r.left+(r.width-W*k)/2,top=r.top+(r.height-H*k)/2;
  const l=Math.max(0,left+area.x*k),right=Math.min(innerWidth,left+(area.x+area.w)*k),t=Math.max(0,top+area.y*k),bottom=Math.min(innerHeight,top+(area.y+area.h)*k);
  const p=l<right&&t<bottom?{x:((l+right)/2-left)/k,y:((t+bottom)/2-top)/k}:{x:area.x+area.w/2,y:area.y+area.h/2};
  return pick(p)||state.coordinateSpace?.point((p.x-state.x)/state.scale,(p.y-state.y)/state.scale,true)||state.cells[0];
 }
 function panKeyboard(d){
  const length=Math.hypot(d.col-1,d.row-1)||1,step=navigationTuning.settings.panStep/screenScale();navigationMotion();
  camera.panBy({x:-(d.col-1)/length*step,y:-(d.row-1)/length*step});schedule();
 }
 function revealSelection(c,direction){
  const next=direction&&neighbor(c,direction),step=direction?{x:next?next.px-c.px:30*(direction.dx-direction.dy),y:next?next.py-c.py:15*(direction.dx+direction.dy)}:{x:0,y:0};
  const rings=CrateMapRenderer.surface(c),points=rings.flat(),extent=points.length?{left:Math.min(...points.map(p=>p[0])),right:Math.max(...points.map(p=>p[0])),top:Math.min(...points.map(p=>p[1])),bottom:Math.max(...points.map(p=>p[1]))}:{left:-30,right:30,top:-15,bottom:15};
  const base={...state,...camera.destination},goal=CrateMapNavigation.selectionTarget({view:base,area,cell:c,step,extent,mini:miniLayout(),pixelScale:screenScale(),settings:navigationTuning.settings}),destination=camera.moveTo(goal);
  const r=canvas.getBoundingClientRect(),k=Math.min(r.width/W,r.height/H),x=r.left+(r.width-W*k)/2+(destination.x+c.px*state.scale)*k,y=r.top+(r.height-H*k)/2+(destination.y+c.py*state.scale)*k;
  const pad=navigationTuning.settings.pagePadding,halfW=30*state.scale*k,halfH=15*state.scale*k;
  const overflow=(start,end,size)=>size-2*pad<end-start?(start+end-size)/2:start<pad?start-pad:end>size-pad?end-size+pad:0;
  const sx=overflow(x-halfW,x+halfW,innerWidth),sy=overflow(y-halfH,y+halfH,innerHeight);
  if(sx||sy)window.scrollBy({left:sx,top:sy,behavior:'instant'});schedule();
 }
 const surface=CrateMapRenderer.surface;
 function pointInRing(x,y,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const[a,b]=ring[i],[u,v]=ring[j];if((b>y)!==(v>y)&&x<(u-a)*(y-b)/(v-b)+a)inside=!inside;}return inside;}
 function pointOnSurface(c,x,y){let inside=false;for(const ring of surface(c))if(pointInRing(x-c.px,y-c.py,ring))inside=!inside;return inside;}
 function navigationRendering(){return minimap.terrainRendering(state);}
 function miniLayout(){if(!state.data||!$('minimap').checked)return null;const r=navigationRendering(),m=minimap.layout(r,area,{...miniState,compact,players:$('players').checked});if(m.w>area.w)return null;if(m.image){m.image.worldX=r.offsetX||0;m.image.worldY=r.offsetY||0;}return m;}
 function setMinimap(enabled){$('minimap').checked=enabled;for(const id of ['minimapToggle','webNavigator'])$(id)?.setAttribute('aria-pressed',String(enabled));if(enabled){miniState.position=null;miniState.minimized=false;}schedule();}
 function syncCanvasControls(m){
  const rect=canvas.getBoundingClientRect(),host=$('canvasHost'),hr=host.getBoundingClientRect();
  const scale=Math.min(rect.width/W,rect.height/H),x=rect.left-hr.left-host.clientLeft+(rect.width-W*scale)/2,y=rect.top-hr.top-host.clientTop+(rect.height-H*scale)/2;
  const key=JSON.stringify([x,y,scale,m?.x,m?.y,m?.w,m?.h,m?.minimized,state.baseUrl]),origin=state.selected,navKey=[origin?.x,origin?.y,state.editMode,state.busy,state.baseUrl].join('|');
  if(key===controlsKey&&navKey===navigationControlsKey)return;
  const moved=key!==controlsKey;controlsKey=key;navigationControlsKey=navKey;
  if(moved&&m)Object.assign(navigationCanvas.style,{left:x+m.x*scale+'px',top:y+m.y*scale+'px',width:m.w*scale+'px',height:m.h*scale+'px'});
  const spinner=$('mapBusy');if(spinner){
   Object.assign(spinner.style,{left:x+(area.x+area.w)*scale-12+'px',top:y+(area.y+area.h)*scale-12+'px'});
   spinner.style.setProperty('--map-busy-text-width',Math.max(0,area.w*scale-102)+'px');
  }
  const controls=[['minimapMinimize',m?.buttons.minimize],['minimapClose',m?.buttons.close],['navCenter',m?.buttons.center],...minimap.directions.map(d=>['nav'+d.id,m?.navigation?.find(n=>n.id===d.id)?.box])];
  for(const[id,box]of controls){
   const button=$(id);if(moved){button.hidden=!box;if(box)Object.assign(button.style,{left:x+box.x*scale+'px',top:y+box.y*scale+'px',width:box.w*scale+'px',height:box.h*scale+'px'});}
  }
  const action=miniState.minimized?_t('还原小地图'):_t('最小化小地图');$('minimapMinimize').setAttribute('aria-label',action);$('minimapMinimize').title=action;
  $('navCenter').disabled=state.busy||!state.data;
  for(const d of minimap.directions){const c=neighbor(origin,d),button=$('nav'+d.id);button.disabled=state.busy||!state.editMode&&!!origin&&!c;button.title=state.editMode?_t('移动视野'):!origin?_t('从中心选格'):c?`${d.name}：(${c.x}, ${c.y})`:_t('该方向已到坐标边缘');}
 }
 function miniPan(p,track=false){navigationMotion();regions.leave();Object.assign(state,camera.drag({...minimap.pan(miniLayout(),p,area,state.scale,navigationRendering()),scale:state.scale},{track}));schedule();}
 function drawMinimap(dirty){
  const m=miniLayout();syncCanvasControls(m);navigationCanvas.hidden=!m;if(!m)return;
  const width=Math.ceil(m.w*pixelRatio),height=Math.ceil(m.h*pixelRatio);
  if(navigationCanvas.width!==width)navigationCanvas.width=width;if(navigationCanvas.height!==height)navigationCanvas.height=height;
  const ctx=navigationContext;if(ctx.reset)ctx.reset();else navigationCanvas.width=width;
  ctx.setTransform(pixelRatio,0,0,pixelRatio,-m.x*pixelRatio,-m.y*pixelRatio);
  function text(value,x,y,color='#dce9f1',size=16,align='left',maxWidth){ctx.font=`${size}px "Microsoft YaHei",sans-serif`;ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(value,x,y,maxWidth??(align==='right'?x-26:align==='left'?W-x-26:W));}
  function canvasButton(box,label,active=false,disabled=false){
  ctx.fillStyle=disabled?'#11212b':active?'#2b4351':'#192c38';ctx.strokeStyle=disabled?'#293d4b':active?'#d8b66d':'#567184';ctx.lineWidth=1;
  ctx.beginPath();ctx.roundRect(box.x,box.y,box.w,box.h,5);ctx.fill();ctx.stroke();
  text(label,box.x+box.w/2,box.y+box.h/2+5,disabled?'#49606e':active?'#f5ce80':'#dce9f1',label===_t('小地图')?15:18,'center',box.w-12);
 }
  const r=navigationRendering(),im=m.image;ctx.save();ctx.beginPath();ctx.roundRect(m.x,m.y,m.w,m.h,9);ctx.fillStyle='rgba(10,24,34,.96)';ctx.fill();ctx.strokeStyle='#567180';ctx.lineWidth=1;ctx.stroke();
  if(!m.minimized)text(compact?_t('小地图'):_t('小地图 · 拖动移动'),m.x+10,m.y+(compact?29:23),'#dbe9f2',13,'left',m.w-(compact?96:20));
  canvasButton(m.buttons.minimize,m.minimized?'□':'−');canvasButton(m.buttons.close,'×');
  if(m.minimized){ctx.restore();return;}
  const mw=Math.ceil(im.w*pixelRatio),mh=Math.ceil(im.h*pixelRatio),style=[$('objects').checked,state.objectOpacity,r.offsetX,r.offsetY,r.width,r.height].join('|');
  const rebuild=!miniArtwork||miniArtwork.image.width!==mw||miniArtwork.image.height!==mh||miniArtwork.ground!==state.image||miniArtwork.objects!==state.objectImage||miniArtwork.style!==style;
  if(rebuild){const image=document.createElement('canvas');image.width=mw;image.height=mh;miniArtwork={image,ground:state.image,objects:state.objectImage,style};}
  const entry=miniArtwork,small=entry.image;
  if(rebuild||entry.revision!==state.artworkRevision){
   const target=small.getContext('2d'),scale=mw/r.width,local={...state,x:-(r.offsetX||0)*scale,y:-(r.offsetY||0)*scale,scale};
   const paint=box=>{target.save();target.beginPath();target.rect(box.x,box.y,box.w,box.h);target.clip();target.clearRect(box.x,box.y,box.w,box.h);target.fillStyle='#101c25';target.fillRect(box.x,box.y,box.w,box.h);CrateMapArtwork.scene(target,local,state.data.rendering,{objects:$('objects').checked,objectOpacity:state.objectOpacity},box);target.restore();};
   if(!rebuild&&entry.revision===state.artworkRevision-1&&dirty?.length){
    let l=mw,t=mh,right=0,bottom=0;
    for(const [x,y,w,h]of dirty){l=Math.min(l,Math.max(0,Math.floor((x-(r.offsetX||0))/r.width*mw)-1));t=Math.min(t,Math.max(0,Math.floor((y-(r.offsetY||0))/r.height*mh)-1));right=Math.max(right,Math.min(mw,Math.ceil((x+w-(r.offsetX||0))/r.width*mw)+1));bottom=Math.max(bottom,Math.min(mh,Math.ceil((y+h-(r.offsetY||0))/r.height*mh)+1));}
    const w=right-l,h=bottom-t;
    if(w>0&&h>0)paint({x:l,y:t,w,h});
   }else paint({x:0,y:0,w:mw,h:mh});
   entry.revision=state.artworkRevision;
  }
  ctx.drawImage(small,im.x,im.y,im.w,im.h);
  regions.minimap(ctx,im);
  for(const [coords,enabled,color]of [[state.data.markers,$('markers').checked,'#ff77c6'],[state.data.potentialMarkers||[],$('markers').checked,'#ed9dca']])if(enabled){ctx.fillStyle=color;for(const p of coords){const c=state.lookup.get(p.join(','));ctx.fillRect(im.x+(c.px-(r.offsetX||0))*im.scale-1.5,im.y+(c.py-(r.offsetY||0))*im.scale-1.5,3,3);}}
  const v=minimap.viewport(m,area,state,r);if(v){ctx.fillStyle='rgba(255,255,255,.12)';ctx.fillRect(v.x,v.y,v.w,v.h);ctx.strokeStyle='#0b1720';ctx.lineWidth=4;ctx.strokeRect(v.x,v.y,v.w,v.h);ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.strokeRect(v.x,v.y,v.w,v.h);}
  if(state.selected&&!state.selected.virtual){ctx.beginPath();ctx.arc(im.x+(state.selected.px-(r.offsetX||0))*im.scale,im.y+(state.selected.py-(r.offsetY||0))*im.scale,3,0,Math.PI*2);ctx.fillStyle='#ffe18f';ctx.fill();ctx.strokeStyle='#332916';ctx.lineWidth=1;ctx.stroke();}
  if($('players').checked)CratePlayerStarts.draw(ctx,state,{...im,x:im.x-(r.offsetX||0)*im.scale,y:im.y-(r.offsetY||0)*im.scale},{radius:8,clip:m.markerClip||im,fit:true,regionStyles:regions.playerStyles(),focusPlayers:state.lastPlayer===null?[]:[state.lastPlayer]});
  if(compact){ctx.restore();return;}
  ctx.beginPath();ctx.moveTo(m.x+12,m.y+195);ctx.lineTo(m.x+m.w-12,m.y+195);ctx.strokeStyle='#2c4453';ctx.lineWidth=1;ctx.stroke();
  text(state.editMode?_t('移动视野'):_t('移动选中格'),m.x+14,m.y+225,'#c9dbe7',13);
  text(state.selected?`(${state.selected.x}, ${state.selected.y})`:state.editMode?'↑↓←→':_t('从中心选格'),m.x+14,m.y+251,state.selected?'#ffe0a0':'#849eae',15);
  text(_t('方向键：可组合'),m.x+14,m.y+279,'#91a9b9',11);
  text(_t('◎：居中查看'),m.x+14,m.y+298,'#91a9b9',11);
  text(_t('长按连续移动'),m.x+14,m.y+316,'#708c9e',10);
  const origin=state.selected;
  for(const d of m.navigation)canvasButton(d.box,d.label,false,state.busy||!state.editMode&&!!origin&&!neighbor(origin,d));
  canvasButton(m.buttons.center,'◎',!!state.selected,state.busy);
  ctx.restore();
 }
 let buffSkipLabels=null;
 function mapOptions({snapshotRegions=false}={}){
  const options={scene:snapshotRegions?'all':state.sceneMode,filter:$('filter').value,palette:$('palette').value,paletteColors:CrateProbability.paletteSettings(),opacity:Number($('opacity').value)||0,threshold:minimumMultiplier(),navigation:!snapshotRegions&&!!state.navigating};
  options.baseMultiplier=displayBaseMultiplier();options.rawBaseMultiplier=display?.baseMultiplier??1;options.difference=!!display?.difference;options.roundedMultipliers=!!display?.metadata.probabilityPolicy;if(options.difference)options.paletteColors={...options.paletteColors,difference:true};
  options.transferColumns=CrateTransferColumns.defaults;
  if(options.scene==='units')options.sceneLayer=simulation?.drawScene;
  options.opaqueLayers=options.scene!=='all';
  for(const key of ['heatmap','blocked','objects','grid','markers','coords','values','colorText','baselineLayer','baselineValues','zeroLayer','zeroValues','players'])options[key]=$(key).checked;
  if(options.difference)options.baselineLayer=options.baselineValues=true;
  options.selectionOutline=CrateSelectionProbability.defaults;options.selectionBadge={...selectionTuning.settings};
  if(state.selected&&!snapshotRegions){options.selectionPointer=badgePointerClient?canvasPoint(badgePointerClient):null;options.screenScale=(options.selectionPointer||canvasPoint({clientX:0,clientY:0})).screenScale;}
  if(seaLand.enabled)options.seaLandLayer=snapshotRegions?seaLand.snapshot():seaLand.paint;
  options.potentialMarkers=options.markers;
  options.labelCacheBusy=!!(state.busy||state.simulationPending||state.simulationWaiting||simulation?.dragging||regions.dragging);
  // Keep the last complete probability frame while the next revision computes.
  // Simulation draws edit markers separately, preserving the cached base layer.
  if(state.data?.metadata.previewOnly)for(const key of ['heatmap','values','baselineValues','markers','potentialMarkers'])options[key]=false;
  if(state.data?.metadata.approximate&&!state.data.metadata.riskPredictionVersion)options.markers=options.potentialMarkers=false;
  if(regions.active||layerOn('regionColorOverlay')){
   options.regionLayer=snapshotRegions?regions.snapshotLayer():regions.render;
   options.regionLabels=snapshotRegions?options.regionLayer.labels:regions.labels;
  }
  options.playerRegionStyles=regions.playerStyles(true);
  options.objectOpacity=state.objectOpacity;options.coordinateSpace=snapshotRegions?state.coordinateSpace?.snapshot():state.coordinateSpace;
  options.probabilityMode=probabilityMode;options.transfers=probabilityMode==='crate';
  options.healthMode=healthMode;
  options.showZeroPrices=showZeroPrices;
  if(probabilityMode==='price'||healthMode==='on'||healthMode==='auto'&&(snapshotRegions||annotationAPI?.labelsVisible(state.scale))){
   options.objectAnnotations=objectAnnotations();
   if(healthMode!=='off'&&options.objectAnnotations?.health.length){
    if(!healthAtlas){healthAtlas=annotationAPI.createAtlas();healthAtlas.decode().then(schedule,()=>{});}
    options.healthAtlas=healthAtlas;
   }
  }
  options.unitOnly={heatmap:$('unitOnlyHeatmap').checked,values:$('unitOnlyValues').checked,baselineLayer:$('unitOnlyBaselineLayer').checked,baselineValues:$('unitOnlyBaselineValues').checked,colorText:$('unitOnlyColorText').checked};
  if(options.difference)options.unitOnly.baselineLayer=options.unitOnly.baselineValues=true;
  if(snapshotRegions&&(probabilityMode==='units'||probabilityMode==='crate'&&layerOn('unitBuffOverlay')))buffs.snapshot();
  options.legendMaximum=visibleMagnitude(legendMaximum());
  const selected=!snapshotRegions&&state.selected;
  if(selected){const label=formation.labelAt(ctx,selected);if(label){options.selectedFormationLabel=label;options.selectedFormationNumber=label.text;}}
  if(layerOn('unitBuffOverlay')&&probabilityMode==='crate'){const style={...options,heatmap:false,separateSelection:!!selected,baselineValues:options.roundedMultipliers?options.baselineValues:true,fixedColor:options.difference?null:'#39ff5f'};if(selected)options.selectedBuffLabels=buffs.selectedLabels(selected,style);options.unitBuffLayer=snapshotRegions?buffs.snapshot(style):(ctx,view,area)=>buffs.paint(ctx,view,area,undefined,style);}
  if(probabilityMode==='units'&&!state.data?.metadata.previewOnly){const style={...options,...options.unitOnly,separateSelection:!!selected},heatStyle={...style,values:false},labelStyle={...style,heatmap:false};if(selected)options.selectedBuffLabels=buffs.selectedLabels(selected,style);options.buffFieldLayer=snapshotRegions?buffs.snapshot(heatStyle):(ctx,view,area)=>buffs.paint(ctx,view,area,undefined,heatStyle);options.buffFieldLabels=snapshotRegions?buffs.snapshot(labelStyle):(ctx,view,area)=>buffs.paint(ctx,view,area,undefined,labelStyle);options.heatmap=options.values=false;}
  if(probabilityMode==='buff'&&!state.data?.metadata.previewOnly){const fieldOptions={...options},heatOptions={...fieldOptions,values:false},labelOptions={...fieldOptions,heatmap:false,labelsOnly:true};
   if(selected){
    const key=selected.x+','+selected.y;
    if(!buffSkipLabels?.has(key))buffSkipLabels=new Set([key]);
    labelOptions.skipLabels=buffSkipLabels;
    options.selectedBuffLabels=buffField.selectedLabels(selected,fieldOptions);
   }
   options.buffFieldLayer=snapshotRegions?buffField.snapshot(heatOptions):(ctx,view,area)=>buffField.paint(ctx,view,area,heatOptions);options.buffFieldLabels=snapshotRegions?buffField.snapshot(labelOptions):(ctx,view,area)=>buffField.paint(ctx,view,area,labelOptions);options.heatmap=options.values=false;}
  if(!CrateDisplayModes.showsProbability(probabilityMode))options.heatmap=options.values=false;
  return options;
 }
 function drawMapLayers(options){
  const result=mapViewCache.render(ctx,state,area,display,{...options,deferSelectedLabel:true});
  state.selectionBadge=result.selectionBadge||null;
  if(!compact){ctx.strokeStyle='#294151';ctx.lineWidth=1;ctx.strokeRect(area.x,area.y,area.w,area.h);}
  simulation?.draw(ctx);formation.draw(ctx,state,area,result.selection);
  CrateMapRenderer.paintSelection(ctx,state,area,options,result.selection,'numbers');
  return result;
 }
 function draw(){
  measurements.sync();
  formation.sync();
  rightScroll?.render();
  syncDisplayControls();
  const hover=mapHover();
  regions.refreshPointer(hover);
  simulation?.refreshPointer(hover);
  mapCursor?.refresh();
  paletteTuning.refresh();drawRegionPreview();
  ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0);
  ctx.clearRect(0,0,W,H);ctx.fillStyle='#101c25';ctx.fillRect(0,0,W,H);if(!state.data){legendControl?.hide();const info=$('mobileMapInfo');if(info?.textContent)info.textContent='';return;}
  thresholdControl?.refresh();
  terrain3d.refresh?.();
  const artworkDirty=state.artworkDirty;
  try{
  refreshInspection(hover);
  if(cellRankings.priceActive||regions.priceRankingActive?.()){
   const prices=objectPrices();if(prices!==shownPrices){shownPrices=prices;cellRankings.refresh();regions.refreshPriceRanking?.();}
  }
  const footer=state.data.metadata.previewOnly?null:CrateMapDetails.footer(state.data,ordinaryDisplay,display,probabilityMode,currentBuffRadius);
  if(compact){
   legendControl?.hide();
   state.visible=drawMapLayers(mapOptions()).colored;
   const info=$('mobileMapInfo');
   if(info){const c=state.selected;
    const value=(state.simulationPending?_t('概率待更新'):c?`(${c.x}, ${c.y}) · ${fixed(multiplier(c))}×`:'')+(state.incoming?_t` · ${state.incoming.sources.length} 个转入起点`:'');
    const lines=[value,footer?.origins,footer&&footer.base+' · '+footer.outcomes].filter(Boolean).join('\n');
    if(info.textContent!==lines)info.textContent=lines;}
   return;
  }
  const d=state.data;
  const options=mapOptions();
  const {colored}=drawMapLayers(options);
  const bottom=area.y+area.h,summaryY=(bottom+H)/2,hintY=bottom+37,right=W-26;
  if(d.metadata.previewOnly){legendControl?.hide();text(previewLabel(d.metadata),26,summaryY,'#f1cf88',20);$('thresholdInfo').textContent='';return;}
  const legendX=26,legendY=bottom+6,legendWidth=740,footerWidth=right-(legendX+legendWidth+24);
  ctx.save();ctx.textBaseline='middle';
  text(footer.origins,right,summaryY-10,'#cbdbe6',15,'right',footerWidth);
  text(footer.base+' · '+footer.outcomes,right,summaryY+10,'#cbdbe6',15,'right',footerWidth);
  ctx.restore();
  if(CrateDisplayModes.showsProbability(probabilityMode))legendControl?.render(ctx,{x:legendX,y:legendY,width:legendWidth,labelY:hintY,maximum:options.legendMaximum,baseMultiplier:options.baseMultiplier,palette:options.palette,paletteColors:options.paletteColors,difference:options.difference,format:v=>options.difference?CrateProbabilityPolicy.format(v,true):fixed(v)});else legendControl?.hide();
  const opacityText=_t('0% 不透明 · 100% 透明');if($('opacityInfo').textContent!==opacityText)$('opacityInfo').textContent=opacityText;
  state.visible=colored;
  const thresholdText=_t`当前显示 ${colored} 格`;if($('thresholdInfo').textContent!==thresholdText)$('thresholdInfo').textContent=thresholdText;
  }catch(error){
   state.renderFailures=[...(state.renderFailures||[]).slice(-2),{at:Date.now(),map:state.data?.metadata.filename,scale:state.scale,view:probabilityMode,message:error.message,stack:error.stack}];throw error;
  }finally{drawMinimap(artworkDirty);}
 }
 async function showSources(c,immediate=false){
  const revision=++selectionRevision,data=state.data;
  state.incoming=null;state.outgoing=null;
  if(simulation?.active||simulation?.pending&&!simulation?.liveReady||state.simulationPending||data.metadata.previewOnly)return;
  try{
   // Publish the selected cross before source lookup / preparation can consume
   // this frame. Superseded selections never start their deferred work.
   if(!immediate)await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
   if(revision!==selectionRevision||data!==state.data||state.selected!==c)return;
   const index=await(simulation?.liveReady?simulation.getSources(data):state.prepared.getSources());
   if(simulation?.active||simulation?.pending&&!simulation?.liveReady||state.simulationPending||revision!==selectionRevision||data!==state.data||state.selected!==c)return;
   const policy=state.probabilityPolicyPublished||'regular';
   state.incoming=index.get(c,policy);
   // A zero difference can belong to a perfectly valid landing cell.
   const landingDisplay=policy==='difference'?ordinaryDisplay:display;
   state.outgoing=landingDisplay.get(c)?.numerator===0n?index.outgoing(c,policy):null;
   schedule();
  }catch{
   if(revision!==selectionRevision||data!==state.data)return;
   state.incoming=null;state.outgoing=null;schedule();
  }
 }
 function deselect(){
  selectionKeyboard?.cancel();
  terrain3d.close();$('terrain3dOpen').disabled=true;$('terrain3dOpen').title=_t('先在地图上选择一个格子');
  ++selectionRevision;state.selected=null;state.incoming=null;state.outgoing=null;state.selectionBadge=null;
  hoverDetails=null;details.clear();
  if(probabilityMode==='buff')syncProbabilityToggle();
  schedule();
 }
 function select(c,point=null){
  if(c&&!c.virtual)c=state.lookup.get(c.x+','+c.y);
  if(state.editMode||!c)return;
  rememberPlayer(c);
  state.selected=c;
  state.selectedObjectPoint=point?{x:(point.x-state.x)/state.scale-c.px,y:(point.y-state.y)/state.scale-c.py}:null;
  regions.viewCellSelected();
  if(probabilityMode==='buff')syncProbabilityToggle();
  $('terrain3dOpen').disabled=platform?.terrain3d===false||!!c.virtual;$('terrain3dOpen').title=c.virtual?_t('此坐标没有地形'):_t`以 (${c.x}, ${c.y}) 为中心查看附近地形`;if(!c.virtual)terrain3d.select(c);else terrain3d.close();
  showSources(c);
  details.cell(c,state.data,display);schedule();
 }
 function canvasPoint(e){const r=canvas.getBoundingClientRect(),scale=Math.min(r.width/W,r.height/H);return{x:(e.clientX-r.left-(r.width-W*scale)/2)/scale,y:(e.clientY-r.top-(r.height-H*scale)/2)/scale,screenScale:scale};}
 function pointer(e){const {x,y}=canvasPoint(e);return {x,y};}
 function refreshBadgeOpacity(){if(!state.selected||!state.selectionBadge)return;const opacity=CrateSelectionProbability.badgeOpacity(state.selectionBadge,badgePointerClient?canvasPoint(badgePointerClient):null,selectionTuning.settings);if(Math.abs(opacity-state.selectionBadge.opacity)>.0001)schedule();}
 function canvasHoverClient(){
  const c=!hoverSuspended&&!document.hidden&&badgePointerClient;
  return c&&document.elementFromPoint(c.clientX,c.clientY)===canvas?c:null;
 }
 function mapHover(){
  const client=state.data&&canvasHoverClient(),p=client&&pointer(client),mini=p&&miniLayout();
  const overMini=mini&&minimap.contains(mini,p);
  if(!state.drag&&client){
   const cursor=overMini&&(mini.minimized||p.y<mini.y+34)?'grab':'var(--map-default-cursor, crosshair)';
   if(canvas.style.cursor!==cursor)canvas.style.cursor=cursor;
  }
  if(!p||overMini||!minimap.contains(area,p)||state.drag&&state.drag.mode!=='region')return {client:null,point:null,cell:null};
  let cell;
  return {client,point:p,get cell(){return cell===undefined?(cell=pick(p)):cell;}};
 }
 function refreshInspection(sample){
  if(!state.data)return;
  const placement=!$('placementRegionDetails').hidden,hover=state.editMode&&!$('cellAside').hidden;
  if(!hover&&hoverDetails){
   hoverDetails=null;
   if(state.selected)details.cell(state.selected,state.data,display);else details.clear();
  }
  if(!hover&&!placement)return;
  const c=sample.cell;
  if(placement)regions.renderPlacement(c,simulation?.lastPlacement,simulation?.clipboardContext);
  if(!hover||hoverDetails?.data===state.data&&hoverDetails.display===display&&hoverDetails.cell===c)return;
  hoverDetails={data:state.data,display,cell:c};
  if(c)details.cell(c,state.data,display,true);else details.clear(true);
 }
 function trackInspection(e){
  badgePointerClient=e.pointerType==='touch'?null:{clientX:e.clientX,clientY:e.clientY};
  refreshBadgeOpacity();
  if(e.target===canvas&&!inspectionFrame&&state.data&&(!$('placementRegionDetails').hidden||state.editMode&&!$('cellAside').hidden))
   inspectionFrame=requestAnimationFrame(()=>{inspectionFrame=0;refreshInspection(mapHover());});
 }
 for(const type of ['pointermove','pointerdown','pointerup','pointerover','wheel'])document.addEventListener(type,trackInspection,{capture:true,passive:true});
 for(const type of ['pointerenter','pointerleave'])canvas.addEventListener(type,schedule,{passive:true});
 function clearPointer(){badgePointerClient=null;schedule();}
 document.addEventListener('pointercancel',clearPointer,true);
 document.addEventListener('toggle',e=>{if(badgePointerClient&&e.target.matches?.('dialog'))schedule();},true);
 document.addEventListener('pointerout',e=>{if(!e.relatedTarget)clearPointer();},{capture:true,passive:true});
 document.addEventListener('scroll',e=>{if(badgePointerClient&&e.target.contains?.(canvas))schedule();},{capture:true,passive:true});
 let touchGesture=null,touchSuppressed=false;const touches=new Map();
 function touchPair(){const [a,b]=[...touches.values()].slice(0,2);return a&&b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}:null;}
 function startPinch(){const p=touchPair();if(!p)return;camera.stop();regions.cancel();regions.leave();state.drag=null;touchSuppressed=true;touchGesture={...p,scale:state.scale,mapX:(p.x-state.x)/state.scale,mapY:(p.y-state.y)/state.scale};}
 if(platform){
  const info=document.createElement('div');info.id='mobileMapInfo';info.setAttribute('role','status');info.setAttribute('aria-live','polite');$('canvasHost').append(info);
 }
 function pick(pos){const x=(pos.x-state.x)/state.scale,y=(pos.y-state.y)/state.scale;
  return CrateMapCoordinates.hitTest(state,x,y,pointOnSurface);}
 const editNotice=document.createElement('div');editNotice.id='mapEditNotice';editNotice.className='map-edit-notice';editNotice.hidden=true;editNotice.setAttribute('role','status');document.body.append(editNotice);
 const disabledHint=document.createElement('div');disabledHint.id='disabledControlHint';disabledHint.className='map-edit-notice';disabledHint.hidden=true;disabledHint.setAttribute('role','tooltip');document.body.append(disabledHint);
 let hintedControl=null,hintPoint=null,hintScrollFrame=null;
 function hideDisabledHint(){if(hintScrollFrame!==null){cancelAnimationFrame(hintScrollFrame);hintScrollFrame=null;}if(hintedControl){const ids=(hintedControl.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id&&id!==disabledHint.id);if(ids.length)hintedControl.setAttribute('aria-describedby',ids.join(' '));else hintedControl.removeAttribute('aria-describedby');}hintedControl=null;disabledHint.hidden=true;}
 function hoverDisabledHint(e){
  if(hintScrollFrame!==null){cancelAnimationFrame(hintScrollFrame);hintScrollFrame=null;}
  hintPoint={x:e.clientX,y:e.clientY};
  let control=e.target.closest?.('[data-disabled-reason]');
  if(!control){const label=e.target.closest?.('label');control=label?.control||label?.querySelector('[data-disabled-reason]');}
  if(!control?.dataset.disabledReason||!control.matches(':disabled,[aria-disabled="true"]')){hideDisabledHint();return;}
  if(hintedControl!==control){hideDisabledHint();hintedControl=control;const ids=(control.getAttribute('aria-describedby')||'').split(/\s+/).filter(Boolean);control.setAttribute('aria-describedby',[...new Set([...ids,disabledHint.id])].join(' '));}
  disabledHint.textContent=control.dataset.disabledReason;disabledHint.hidden=false;
  disabledHint.style.left=Math.max(8,Math.min(e.clientX+16,innerWidth-disabledHint.offsetWidth-8))+'px';disabledHint.style.top=Math.max(8,Math.min(e.clientY+18,innerHeight-disabledHint.offsetHeight-8))+'px';
 }
 document.addEventListener('pointerover',hoverDisabledHint,true);document.addEventListener('pointermove',hoverDisabledHint,true);
 for(const event of ['pointerdown','pointerleave','keydown','change'])document.addEventListener(event,hideDisabledHint,true);
 document.addEventListener('scroll',()=>{if(!hintedControl||hintScrollFrame!==null)return;const point=hintPoint;hideDisabledHint();hintScrollFrame=requestAnimationFrame(()=>{hintScrollFrame=null;const target=document.elementFromPoint(point.x,point.y);if(target)hoverDisabledHint({target,clientX:point.x,clientY:point.y});});},true);
 window.addEventListener('blur',hideDisabledHint);window.addEventListener('resize',hideDisabledHint);
 document.addEventListener('fullscreenchange',()=>{hideDisabledHint();(document.fullscreenElement||document.body).append(disabledHint);});
 let editNoticeDelay=null,editNoticeEnd=null,editNoticeBox=null;
 function fadeEditNotice(e){if(editNoticeBox)editNotice.style.setProperty('--notice-opacity',CrateSelectionProbability.badgeOpacity(editNoticeBox,{x:e.clientX,y:e.clientY},selectionTuning.settings));}
 document.addEventListener('pointermove',fadeEditNotice,{capture:true,passive:true});
 function hideEditNotice(){clearTimeout(editNoticeDelay);clearTimeout(editNoticeEnd);editNotice.hidden=true;editNoticeBox=null;editNotice.style.removeProperty('--notice-opacity');delete editNotice.dataset.fading;}
 function showEditNotice(e,text,proximity=false){
  hideEditNotice();editNotice.textContent=text;editNotice.hidden=false;
  const left=e.clientX+24,top=e.clientY+18;editNotice.style.left=Math.max(8,Math.min(left,innerWidth-editNotice.offsetWidth-8))+'px';editNotice.style.top=Math.max(8,Math.min(top,innerHeight-editNotice.offsetHeight-8))+'px';
  if(proximity){const b=editNotice.getBoundingClientRect();editNoticeBox={x:b.x,y:b.y,w:b.width,h:b.height};fadeEditNotice(e);}
  editNoticeDelay=setTimeout(()=>{editNotice.dataset.fading='true';editNoticeEnd=setTimeout(hideEditNotice,250);},3000);
 }
 document.addEventListener('fullscreenchange',()=>{(document.fullscreenElement||document.body).append(editNotice);});
 for(const id of ['regionColorOverlay','simulationConsider','sceneToggle'])$(id).addEventListener('click',hideEditNotice);
 const focusMap=e=>{if(state.data&&mapHit(pointer(e))&&(e.type==='wheel'||e.button===0||e.button===2)){canvas.focus({preventScroll:true});if(e.type==='pointerdown')camera.stop();}};
 canvas.addEventListener('pointerdown',focusMap,true);canvas.addEventListener('wheel',focusMap,{capture:true,passive:true});
 function blockedEditNotice(e){
  if(e.pointerType==='touch'&&state.touchNavigationOnly)return;
  if(e.button!==0||!state.data||state.busy||e.ctrlKey||regions.picking||!mapHit(pointer(e)))return;
  const reasons=state.editMode==='place'?simulation?.blockedReasons()||[]:state.editMode==='region'&&!layerOn('regionColorOverlay')?[_t('编辑需要打开“区域图层”')]:[];
  if(!reasons.length)return;
  showEditNotice(e,reasons.join('\n'));canvas.style.cursor='var(--map-default-cursor, crosshair)';if(e.pointerType==='touch')return;e.preventDefault();e.stopImmediatePropagation();
 }
 canvas.addEventListener('wheel',e=>{
  if(!state.data)return;e.preventDefault();if(!e.deltaY)return;
  const p=pointer(e),m=miniLayout();if(m&&minimap.contains(m,p))return;
  const controller=state.editMode==='place'?simulation:state.editMode==='region'?regions:null;
  if(e.ctrlKey&&!e.shiftKey&&!measurements.ownsModifiers&&!state.busy&&controller?.canAdjustSize){
   // Keep the original tool for the rest of this Ctrl hold, including moves
   // between wheel events. Leaving the picker restores its temporary layers.
   state.ctrlResizing=true;simulation.cancelPicker();controller.adjustSize(e.deltaY<0?1:-1);simulation.refreshCursor();return;
  }
  if(regions.dragging)return;zoom(Math.exp(-e.deltaY*.0015),p.x,p.y);
 },{passive:false});
 canvas.addEventListener('contextmenu',e=>{if(state.data)e.preventDefault();});
 // Contextmenu may target the element under an outside release after capture
 // is gone. Keep only this map-origin gesture alive through that dispatch.
 let rightMenuGesture=null,rightMenuTimer=null;
 function clearRightMenu(){clearTimeout(rightMenuTimer);rightMenuTimer=null;rightMenuGesture=null;}
 function trackRightMenu(e){const g=rightMenuGesture;if(g&&e.pointerId===g.pointerId&&Math.hypot(e.clientX-g.x,e.clientY-g.y)>4)g.moved=true;}
 document.addEventListener('pointerdown',clearRightMenu,true);
 canvas.addEventListener('pointerdown',e=>{if(state.data&&e.button===2&&minimap.contains(area,pointer(e)))rightMenuGesture={pointerId:e.pointerId,x:e.clientX,y:e.clientY,moved:false,released:false};},true);
 document.addEventListener('pointermove',trackRightMenu,{capture:true,passive:true});
 document.addEventListener('pointerup',e=>{
  const g=rightMenuGesture;if(!g||e.pointerId!==g.pointerId||(e.buttons&2))return;trackRightMenu(e);
  if(!g.moved){clearRightMenu();return;}g.released=true;rightMenuTimer=setTimeout(clearRightMenu,500);
 },true);
 document.addEventListener('contextmenu',e=>{const g=rightMenuGesture;if(!g?.moved)return;e.preventDefault();e.stopImmediatePropagation();if(g.released)clearRightMenu();},true);
 document.addEventListener('pointercancel',e=>{if(e.pointerId===rightMenuGesture?.pointerId)clearRightMenu();},true);
 document.addEventListener('keydown',e=>{if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')clearRightMenu();},true);
 window.addEventListener('blur',clearRightMenu);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearRightMenu();});
 rightScroll=CrateRightScroll.create({canvas,getState:()=>state,getArea:()=>area,getSettings:()=>navigationTuning.settings,getPixelScale:screenScale,getPointer:pointer,hit:mapHit,camera,onStart:(event,pointerId)=>{measurements.suspendPress();if(!rightMenuGesture)rightMenuGesture={pointerId,x:event.clientX,y:event.clientY,moved:(event.buttons&3)===3,released:false};regions.cancel();regions.leave();simulation?.startMapPan();hideEditNotice();},onEnd:(event,click)=>{
  const wasEditing=!!state.editMode,borrowed=state.borrowedTool;
  if(simulation?.endMapPan(event,click))return;
  if(click&&measurements.rightClick())return;
  if(borrowed&&click){if(!borrowed.held)endBorrowedTool();return;}
  if(click&&mapHit(pointer(event))){if(wasEditing)chooseEditMode(null);else if(state.selected)deselect();}
 },onMove:()=>{navigationMotion();regions.leave();schedule();},schedule});
 canvas.addEventListener('pointerdown',blockedEditNotice,true);
 canvas.addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch'&&state.data){
   e.preventDefault();touches.set(e.pointerId,pointer(e));canvas.setPointerCapture(e.pointerId);
   if(touches.size>=2){startPinch();return;}if(touchSuppressed)return;
  }
  if(!state.data||state.drag||(e.button!==0&&e.button!==2))return;const p=pointer(e),m=miniLayout();let mode='map';
  if(m&&minimap.contains(m,p))mode=m.minimized||p.y<m.y+34?'panel':minimap.contains(m.image,p)?'overview':'chrome';
  else if(!minimap.contains(area,p))return;
  if(mode==='map'){if(e.button===2||e.pointerType==='touch'&&state.touchNavigationOnly&&state.editMode)mode='pan';else if(regions.active){if(!e.altKey&&regions.down(p,e))mode='region';else mode='pan';}}
  camera.stop();state.drag={...p,pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY,startX:state.x,startY:state.y,startMini:m,moved:false,mode};
  if(e.button===2)e.preventDefault();if(mode==='overview')miniPan(p);if(['map','pan','overview'].includes(mode))camera.beginDrag();if(mode==='panel'||mode==='pan')canvas.style.cursor='grabbing';canvas.setPointerCapture(e.pointerId);
 });
 canvas.addEventListener('pointermove',e=>{
  if(e.pointerType==='touch'&&touches.has(e.pointerId)){
   touches.set(e.pointerId,pointer(e));
   if(touchGesture){const p=touchPair();if(p){const scale=camera.zoom(touchGesture.scale*p.distance/touchGesture.distance);navigationMotion(400);Object.assign(state,camera.drag({scale,x:p.x-touchGesture.mapX*scale,y:p.y-touchGesture.mapY*scale}));schedule();}return;}
   if(touchSuppressed)return;
  }
  const p=pointer(e),d=state.drag,m=miniLayout();if(d&&d.pointerId!==e.pointerId)return;
  if(!d){if(m&&minimap.contains(m,p))regions.leave();else regions.move(p,false,e);canvas.style.cursor=m&&minimap.contains(m,p)&&(m.minimized||p.y<m.y+34)?'grab':'var(--map-default-cursor, crosshair)';return;}
  if(d.mode==='region'){regions.move(p,!!m&&minimap.contains(m,p),e);return;}
  if(Math.hypot(e.clientX-d.clientX,e.clientY-d.clientY)>4)d.moved=true;if(d.mode==='overview'){miniPan(p,true);return;}
  if(d.moved&&d.mode==='panel'){miniState.position=minimap.position(area,{x:d.startMini.x+p.x-d.x,y:d.startMini.y+p.y-d.y},m.w,m.h);schedule();}
  else if(d.moved&&(d.mode==='map'||d.mode==='pan')){navigationMotion();regions.leave();Object.assign(state,camera.drag({x:d.startX+p.x-d.x,y:d.startY+p.y-d.y,scale:state.scale},{track:true}));schedule();}
 });
 canvas.addEventListener('pointerup',e=>{
  touches.delete(e.pointerId);
  if(e.pointerType==='touch'&&touchSuppressed){touchGesture=null;if(!touches.size)touchSuppressed=false;state.drag=null;camera.settle();if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);return;}
  const d=state.drag;if(d&&d.pointerId!==e.pointerId)return;if(d?.mode==='region'){const p=pointer(e),m=miniLayout();regions.move(p,!!m&&minimap.contains(m,p),e);regions.up();}else if(e.button===0&&d?.mode==='map'&&!d.moved&&Math.hypot(e.clientX-d.clientX,e.clientY-d.clientY)<=4){const c=pick(pointer(e));if(c){if(c===state.selected)deselect();else select(c,pointer(e));}}state.drag=null;if(d?.moved&&['map','pan','overview'].includes(d.mode))camera.releaseDrag();else camera.settle();canvas.style.cursor='var(--map-default-cursor, crosshair)';if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
 });
 canvas.addEventListener('pointercancel',()=>{touches.clear();touchGesture=null;touchSuppressed=false;regions.cancel();state.drag=null;camera.settle();canvas.style.cursor='var(--map-default-cursor, crosshair)';});
 // Pointerup has already committed the stroke and cleared drag. Its normal
 // capture release must not cancel a cooperative fill still being calculated.
  canvas.addEventListener('lostpointercapture',()=>{if(state.drag||regions.dragging){regions.cancel();camera.settle();}state.drag=null;});
 canvas.addEventListener('pointerleave',()=>regions.leave());
 window.addEventListener('blur',()=>{hoverSuspended=true;camera.stop();stopNavigation();state.drag=null;touches.clear();touchGesture=null;touchSuppressed=false;schedule();});
 window.addEventListener('focus',()=>{hoverSuspended=false;schedule();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)camera.stop();schedule();});
 canvas.addEventListener('dblclick',e=>{if(state.data)e.preventDefault();});
 $('minimapToggle').onclick=()=>setMinimap(!$('minimap').checked);
 $('minimapMinimize').onclick=()=>{miniState.minimized=!miniState.minimized;schedule();};
 $('minimapClose').onclick=()=>{setMinimap(false);$('minimapToggle').focus();};
 $('minimap').addEventListener('change',()=>setMinimap($('minimap').checked));
 for(const d of minimap.directions)$('nav'+d.id).onclick=()=>moveSelection(d);
 $('navCenter').onclick=()=>{const c=state.selected||centerCandidate();if(c){if(!state.editMode)select(c);centerCell(c);if(!state.editMode)revealSelection(c);}};
 const inputFocus=target=>target?.closest?.('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]),textarea,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="spinbutton"],[role="slider"]');
 const activatesImportControl=e=>(e.key==='Enter'||e.key===' ')&&e.target.closest?.('#dropzone button,#mapFile');
 const viewInputFocus=target=>{const field=target?.closest?.('input,textarea,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="spinbutton"]');return field&&!(field.tagName==='INPUT'&&['checkbox','radio','button','submit','reset','range','color','file','image'].includes(field.type));};
 const mapSlider='input[type="range"],#mapLegendControl';let sliderPointer=null;
 function finishSlider(){if(state.data&&!state.busy&&!document.querySelector('dialog[open]'))canvas.focus({preventScroll:true});}
 document.addEventListener('pointerdown',e=>{const control=e.target.closest?.(mapSlider);sliderPointer=e.button===0&&control&&!control.disabled&&control.getAttribute('aria-disabled')!=='true'?{id:e.pointerId,control}:null;},true);
 document.addEventListener('pointerup',e=>{if(e.pointerId===sliderPointer?.id){sliderPointer=null;finishSlider();}});
 document.addEventListener('pointercancel',()=>{sliderPointer=null;},true);
 document.addEventListener('click',e=>{if(e.detail>0&&e.target.closest?.(mapSlider))finishSlider();});
 document.addEventListener('keydown',e=>{
  if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||activatesImportControl(e)||viewInputFocus(e.target)||e.target.closest?.('select,[role="combobox"]')||document.querySelector('dialog[open]')||state.busy)return;
  const key=e.key.toLowerCase(),direction=key==='p'||e.key==='Enter'&&e.shiftKey?-1:key==='n'||e.key==='Enter'?1:0;
  if(direction&&details.step(direction)){e.preventDefault();e.stopImmediatePropagation();canvas.focus({preventScroll:true});}
 },true);
 function keyboardEnabled(target=document.activeElement,allowTab=false){
  const selectFocus=target?.closest?.('select,[role="combobox"],[role="listbox"],[role="scrollbar"]')||!allowTab&&target?.closest?.('[role="tab"]');
  return !!state.data&&!state.busy&&!state.drag&&!regions.dragging&&!simulation?.dragging&&!inputFocus(target)&&!selectFocus&&!document.querySelector('dialog[open]')&&!document.hidden;
 }
 selectionKeyboard=CrateSelectionKeyboard.create({enabled:keyboardEnabled,getTimings:()=>navigationTuning.settings,move:({horizontal,vertical})=>{
  const direction=minimap.directions.find(d=>d.col===horizontal+1&&d.row===vertical+1);if(direction)moveSelection(direction);
 }});
 document.addEventListener('keydown',e=>{
  if(!CrateSelectionKeyboard.arrows.has(e.key))return;
  if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing||!keyboardEnabled(e.target)){selectionKeyboard.cancel();return;}
  if(selectionKeyboard.down(e.key,e.repeat))e.preventDefault();
 },true);
 document.addEventListener('keyup',e=>{selectionKeyboard.up(e.key);});
 document.addEventListener('pointerdown',()=>selectionKeyboard.cancel(),true);
 document.addEventListener('focusin',e=>{if(!keyboardEnabled(e.target))selectionKeyboard.cancel();});
 window.addEventListener('blur',()=>selectionKeyboard.cancel());
 document.addEventListener('visibilitychange',()=>{if(document.hidden)selectionKeyboard.cancel();});
 function resizeViewport(){
  const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;
  const nextCompact=!!compactViewport?.matches,nextW=nextCompact?Math.max(1,Math.round(rect.width)):desktopWidth,nextH=nextCompact?Math.round(rect.height):desktopHeight;
  const ratio=Math.min(rect.width/nextW,rect.height/nextH)*(devicePixelRatio||1);
  const layoutChanged=nextW!==W||nextH!==H||compact!==nextCompact;
  const canvasChanged=layoutChanged||pixelRatio!==ratio;
  if(!canvasChanged){positionMapSwitch();schedule();return;}
  rightScroll?.cancel();
  const center=state.data?{x:(area.x+area.w/2-state.x)/state.scale,y:(area.y+area.h/2-state.y)/state.scale}:null;
  const fittedBounds=layoutChanged&&state.data?frameBounds():null,oldFit=fittedBounds?Math.min(area.w/fittedBounds.w,area.h/fittedBounds.h):0;
  const fitted=oldFit>0&&Math.abs(state.scale/oldFit-1)<.01;
  W=nextW;H=nextH;compact=nextCompact;pixelRatio=ratio;
  canvas.width=Math.round(W*ratio);canvas.height=Math.round(H*ratio);
  Object.assign(area,{x:0,y:compact?8:3,w:W,h:compact?H-16:878});if(layoutChanged)miniState.position=null;controlsKey='';
  if(center){
   // A fitted overview follows the new viewport. Deliberately zoomed views keep
   // their scale and center when rotating or opening/closing full-screen view.
   if(fitted)state.scale=Math.min(area.w/fittedBounds.w,area.h/fittedBounds.h);
   state.x=area.x+area.w/2-center.x*state.scale;state.y=area.y+area.h/2-center.y*state.scale;
   camera.clamp();
  }
  positionMapSwitch();schedule();
 }
 new ResizeObserver(resizeViewport).observe(canvas);
 const canvasHost=$('canvasHost');
 function syncAsideHeight(){
  // Full-screen is outside the page grid. Its height must not become the
  // normal sidebar height and keep the grid stretched after returning.
  if(canvasHost.classList.contains('preview')||document.fullscreenElement===canvasHost)return;
  const height=canvasHost.getBoundingClientRect().height;if(!height)return;
  const value=height+'px';if($('mapAside').style.getPropertyValue('--map-aside-height')!==value)$('mapAside').style.setProperty('--map-aside-height',value);
 }
 new ResizeObserver(()=>{syncAsideHeight();positionMapSwitch();}).observe(canvasHost);
 window.addEventListener('resize',resizeViewport);
 // Moving between monitors can change DPR without resizing the CSS viewport.
 // Re-arm after every change: the old resolution query only describes one DPR.
 let resolutionQuery,watchedDPR;
 function pixelRatioChanged(){if(watchedDPR!==(devicePixelRatio||1)){resizeViewport();watchPixelRatio();}}
 function watchPixelRatio(){
  resolutionQuery?.removeEventListener('change',pixelRatioChanged);
  watchedDPR=devicePixelRatio||1;resolutionQuery=matchMedia(`(resolution: ${watchedDPR}dppx)`);
  resolutionQuery.addEventListener('change',pixelRatioChanged);
 }
 watchPixelRatio();
 // Some embedded Chromium environments update DPR without media-query events.
 // This inexpensive visible-page check also covers that case without repainting.
 setInterval(()=>{if(!document.hidden)pixelRatioChanged();},1000);
 for(const id of ['heatmap','palette','filter','markers','blocked','objects','coords','values','colorText','baselineLayer','baselineValues','zeroLayer','zeroValues','grid','players'])$(id).addEventListener('change',schedule);
 function setBuffRadius(value,source,refresh=true){
  const changed=value!==currentBuffRadius;currentBuffRadius=value;
  for(const id of ['unitBuffRadius','formationRadius'])if($(id)!==source)$(id).value=value;
  if(changed&&refresh){buffs.refresh(90);buffField.refresh();formation.parametersChanged();schedule();}
 }
 function setRadiusDefault(raw,refresh=true){
  const value=Number(raw);defaultBuffRadius=raw!=null&&String(raw).trim()&&CrateBuffReference.validRadius(value)?value:3;
  if(!radiusOverridden)setBuffRadius(defaultBuffRadius,null,refresh);
 }
 function loadRadiusRules(source){setRadiusDefault(source.crateRadius??source.rules?.CRATERULES?.CRATERADIUS??state.data?.metadata.crateRadius);}
 for(const id of ['unitBuffRadius','formationRadius']){
  const input=$(id);
  function applyRadius(){
   if(!input.value.trim()||!CrateBuffReference.validRadius(input.valueAsNumber))return;
   if(input.valueAsNumber!==currentBuffRadius){radiusOverridden=true;setBuffRadius(input.valueAsNumber,input);}
  }
  input.oninput=()=>{if(id==='unitBuffRadius'&&!formation.running)applyRadius();};
  input.onchange=input.onblur=()=>{applyRadius();input.value=currentBuffRadius;};
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();input.blur();}};
  $(id+'Default').onclick=()=>{radiusOverridden=false;setBuffRadius(defaultBuffRadius);};
 }
 function sync(range,input,max){
  $(range).addEventListener('input',()=>{$(input).value=fixed(Number($(range).value));schedule();});
  $(input).addEventListener('input',()=>{const raw=$(input).value,v=Number(raw);if(!raw.trim()||!Number.isFinite(v)||v<0||v>max())return;$(range).value=v;schedule();});
  $(input).addEventListener('change',()=>{const v=Math.max(0,Math.min(max(),Number($(input).value)||0));$(input).value=fixed(v);$(range).value=v;schedule();});
 }
 sync('opacityRange','opacity',()=>100);
 thresholdControl=CrateThresholdScale.create({range:$('thresholdRange'),input:$('threshold'),onChange:schedule,onError:error=>message(error.message,true),getSource:()=>{
  if(!state.data||state.data.metadata.previewOnly)return null;const absolute=!!display?.difference,baseMultiplier=displayBaseMultiplier();
  if(probabilityMode==='buff'){const source=buffField.rankingSource();return source.data===state.data?{kind:'buff',identity:source.values,revision:source.revision,pending:source.pending,absolute,baseMultiplier,displayed:visibleMagnitude,values:()=>source.values}:null;}
  if(probabilityMode==='units'){const source=buffs.thresholdSource;return source.data===state.data?{kind:'units',identity:source.values,revision:source.revision,pending:source.pending,absolute,baseMultiplier,displayed:visibleMagnitude,values:function*(){for(const entry of source.values)yield entry.value;}}:null;}
  const current=display,data=state.data;return {kind:'crate',identity:current,absolute,baseMultiplier,displayed:visibleMagnitude,values:function*(){for(const cell of data.cells)yield current.get(cell).multiplier;}};
 }});
 legendControl=CrateMapLegend.create({canvas,host:$('canvasHost'),getViewport:()=>({width:W,height:H}),getValue:minimumMultiplier,setValue:value=>thresholdControl.set(value),getDisabled:()=>state.busy||!state.data||!!state.data.metadata.previewOnly||!CrateDisplayModes.showsProbability(probabilityMode)||compact,schedule,label:_t('最低显示倍率（图例）'),hint:_t('点击或拖动调整最低显示倍率，靠近零或基础倍率时吸附')});
 const previewHost=$('canvasHost'),fullscreenButton=$('fullscreen'),fullscreenIcon=fullscreenButton.querySelector('path');
 function syncFullscreenButton(){
  const active=previewHost.classList.contains('preview'),label=_t(active?'退出全屏':'全屏预览');
  fullscreenButton.title=label;fullscreenButton.setAttribute('aria-label',label);fullscreenButton.setAttribute('aria-pressed',String(active));
  fullscreenIcon.setAttribute('d',active?'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5':'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5');
 }
 async function openPreview(){
  previewHost.classList.add('preview');document.body.classList.add('preview-open');syncFullscreenButton();schedule();
  try{await previewHost.requestFullscreen();if(!previewHost.classList.contains('preview')&&document.fullscreenElement===previewHost)await document.exitFullscreen();}catch{}
  schedule();
 }
 function closePreview(){
  previewHost.classList.remove('preview');document.body.classList.remove('preview-open');syncFullscreenButton();
  if(document.fullscreenElement===previewHost)document.exitFullscreen().catch(()=>{});else syncAsideHeight();schedule();
 }
 fullscreenButton.onclick=()=>previewHost.classList.contains('preview')?closePreview():openPreview();syncFullscreenButton();
 const supportsOpenSelect=CSS.supports('selector(select:open)');
 function objectPickerOwnsKey(e){return !!e.target.closest?.('#simulationChoices:not([hidden]),#simulationChoice[aria-expanded="true"]');}
 function teamPickerOwnsKey(e){
  if(e.target.closest?.('#teamMenuDialog'))return true;
  const select=e.target.closest?.('#regionAutoTeams select');
  return select&&(e.key!=='Escape'||supportsOpenSelect&&select.matches(':open'));
 }
 document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement)closePreview();});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('terrain3dDialog').open&&!teamPickerOwnsKey(e))closePreview();});
 CrateMapExports.bind({syncControls:()=>simulation.sync(),viewCanvas:()=>{
  if(navigationCanvas.hidden&&measurements.overlay.hidden)return canvas;const image=document.createElement('canvas');image.width=canvas.width;image.height=canvas.height;const target=image.getContext('2d');target.drawImage(canvas,0,0);if(!measurements.overlay.hidden)target.drawImage(measurements.overlay,0,0);const m=miniLayout();if(m)target.drawImage(navigationCanvas,m.x*pixelRatio,m.y*pixelRatio,m.w*pixelRatio,m.h*pixelRatio);return image;
 },getContext:()=>({state,display}),canvas,draw:()=>{regions.flush();if(probabilityMode==='units'||probabilityMode==='crate'&&layerOn('unitBuffOverlay'))buffs.snapshot();stopNavigation();draw();},prepare:async()=>{if(probabilityMode==='buff'){buffField.refresh();await buffField.ready();}},mapOptions,message});
 let liveSlots=null;
 const holdResult=platform?null:CrateLocalAPI.retainViewer(()=>[state.prepared?.url,simulation?.baselineUrl,simulation?.editedUrl]);
 async function loadResult(url,fromJob=false,{preserveView=false,prepared=null,keepSimulation=false,relighting=false,commitIf=()=>true}={}){
  const finishHold=holdResult?.(url);
  const finishSwitch=keepSimulation?null:beginMapSwitch(),paintSwitch=!keepSimulation&&state.data&&!document.hidden?new Promise(resolve=>{const timer=setTimeout(resolve,100);requestAnimationFrame(()=>{clearTimeout(timer);setTimeout(resolve,0);});}):null;
  try{
  stopNavigation();
  if(!keepSimulation&&!relighting){setEditMode(null);simulation?.beforeLoad();}
  const request=resultLoader.request(url,prepared,{onMetadata:keepSimulation||relighting?null:(url,data)=>simulation?.prewarm(url,data)});
  try{prepared=await request.ready;if(paintSwitch)await paintSwitch;}catch(error){if(!request.current())return false;if(!keepSimulation&&!relighting)simulation?.loadFailed();throw error;}
  if(!request.current()||!commitIf())return false;
  const {data,base,im,objectImage}=prepared;
  if(!keepSimulation&&!relighting){measurements.reset();editHistory.reset();radiusOverridden=false;setRadiusDefault(data.metadata.crateRadius,false);}
  if(relighting)simulation?.beforeLoad();
  url=prepared.url;
  const previous=preserveView&&state.data?.metadata.sourceSha256===data.metadata.sourceSha256?{x:state.x,y:state.y,scale:state.scale,selected:state.selected?[state.selected.x,state.selected.y]:null,threshold:minimumMultiplier(),position:miniState.position,minimized:miniState.minimized,threeD:$('terrain3dDialog').open}:null;
  liveSlots=null;state.artworkDirty=state.overlayDirty=null;
  camera.stop();regions.beforeLoad({preserveAuto:keepSimulation&&state.data?.metadata.sourceSha256===data.metadata.sourceSha256});state.objectImage=objectImage;$('objects').disabled=!objectImage;
  terrain3d.close();selectionKeyboard?.cancel();++selectionRevision;state.incoming=null;state.outgoing=null;state.prepared=prepared;
  if((state.data?.metadata.sourceSha256||state.data?.metadata.filename)!==(data.metadata.sourceSha256||data.metadata.filename))state.lastPlayer=null;
  probabilityPolicy.cancel();state.probabilityPolicyPublished='regular';state.openingPolicyConfig=null;
  state.data=data;state.baseUrl=base;state.image=im;state.selected=null;state.drag=null;miniState.position=null;miniState.minimized=false;state.lookup.clear();ordinaryDisplay=CrateProbabilityDisplay.map(data,ordinaryDisplay);display=regularMapDisplay(data);
  if(data.metadata.previewOnly&&CrateDisplayModes.showsProbability(probabilityMode))probabilityMode='off';
  const meta=data.metadata,title=_i18n?.mapName(meta)||meta.displayName||meta.filename;
  lightingControl.checked=meta.useMapLighting!==false;
  const crateNotices=CrateGeneration.messages(meta.crateGeneration||meta.officialMap?.crateGeneration,_t);
  $('crateGenerationNotice').textContent=crateNotices.join('\n');$('crateGenerationNotice').hidden=!crateNotices.length;
  $('mapHeaderTitle').textContent=$('mapHeaderTitle').title=title;
  $('mapHeaderMetadata').textContent=`${meta.size[2]} × ${meta.size[3]} · ${meta.theater}`+(meta.previewOnly?' · '+previewLabel(meta):'');
  $('minimapToggle').setAttribute('aria-pressed',String($('minimap').checked));
  const[ox,oy]=data.rendering.origin;state.cells=[...data.cells].sort((a,b)=>(a.x+a.y)-(b.x+b.y)||a.x-b.x);
  for(const c of state.cells){c.px=30*(c.x-c.y)+ox;c.py=15*(c.x+c.y-c.level)+oy;state.lookup.set(`${c.x},${c.y}`,c);}
  state.coordinateSpace=CrateMapCoordinates.create(data,state.lookup);
  state.coordinateSpace?.configure(displayTuning.settings);
  regions.load({preserve:!!previous});
  $('workspace').hidden=false;thresholdControl.set(previous?.threshold??0.1,{syncInput:document.activeElement!==$('threshold'),notify:false});
  details.report(prepared,display,{busy:state.busy,lookup:state.lookup,onFocus:focus});
  syncProbabilityToggle();simulation?.sync();
  if(previous){
   Object.assign(state,{x:previous.x,y:previous.y,scale:previous.scale});miniState.position=previous.position;miniState.minimized=previous.minimized;
   camera.clamp();const c=previous.selected&&coordinateAt(...previous.selected);if(c)select(c);else deselect();schedule();
   if(previous.threeD&&c&&!c.virtual&&!state.editMode)terrain3d.open();
  }else{resizeViewport();frame();const c=state.lookup.get('99,105')||state.cells.find(c=>c.marked)||state.cells[Math.floor(state.cells.length/2)];select(c);}
  history.replaceState(null,'','maps.html?result='+encodeURIComponent(url));
  if(data.metadata.previewOnly||data.metadata.approximate||!state.busy||fromJob)message(CrateMapDetails.completion(data));
  window.CrateMapViewer={state,draw,focus,frame,loadResult,numerator,thresholdPass,display,probabilityPolicy,thresholdControl,legendControl,mapOptions,simulation,unitBuffs:buffs,buffExpectation:buffField,interaction,navigation:camera,navigationTuning,displayTuning,paletteTuning,selectionTuning,seaLand,get transferStatus(){return mapViewCache.transferStatus;},get regionRefresh(){return regions.refreshStatus;},get regionsActive(){return regions.active;},get area(){return area;},get viewport(){return {width:W,height:H,pixelRatio};}};
  if(!keepSimulation)platform?.mapCommitted?.(data.metadata);
  simulation?.load(prepared,keepSimulation,relighting);syncSeaLand();seaLand.refresh();
  if(probabilityPolicy.mode!=='regular')void probabilityPolicy.refresh();else syncPolicyControls();
  // Restoring a report through its URL does not run an analysis job or call
  // setBusy(false). Every committed result must release the initial inert gate.
  syncModeAvailability();
  buffField.refresh();
  }finally{finishSwitch?.();finishHold?.();}
 }
 function commitSimulationResult(url,next,valid=()=>true,artworkPlan){
  const data=state.data,r=data.rendering,n=next.rendering;
  if(!valid()||!data.metadata.liveComputed||data.probabilityRevision!==next.probabilityRevision||r.width!==n.width||r.height!==n.height||JSON.stringify(r.origin)!==JSON.stringify(n.origin)||JSON.stringify(r.cameraRect)!==JSON.stringify(n.cameraRect))return false;
  // The local raster pair is complete. Keep the live view, region geometry,
  // numerical field and camera; freeze just the checkpoint owned by history.
  data.rendering=n;
  const snapshot={...data,cells:data.cells.slice()},base=url.slice(0,url.lastIndexOf('/')+1);let sources=null;
  const prepared={url,data:snapshot,base,artworkPlan,im:state.image.snapshot?.()||state.image,objectImage:state.objectImage?.snapshot?.()||state.objectImage,
   getSources(){return sources||=(platform.readBinary(base+(next.precomputed?.search||'search.bin')).then(buffer=>CrateTransferOrigins.create(snapshot,buffer)).catch(error=>{sources=null;throw error;}));}};
  state.prepared=prepared;state.baseUrl=base;
  details.update(prepared,display,{busy:state.busy,lookup:state.lookup,onFocus:focus});
  syncSeaLand();seaLand.refresh();history.replaceState(null,'','maps.html?result='+encodeURIComponent(url));schedule();return true;
 }
 async function applyProbability(snapshot,valid=()=>true){
  const previous=state.data,previousDisplay=display,isPatch=snapshot.probabilityPatch===1;
  if(isPatch){
   if(snapshot.sourceSha256!==previous?.metadata.sourceSha256||snapshot.version!==previous.metadata.version||snapshot.cellCount!==state.cells.length||snapshot.baseRevision!==(previous.probabilityRevision||state.prepared.url))return false;
  }else if(snapshot.metadata?.sourceSha256!==previous?.metadata.sourceSha256||snapshot.metadata?.version!==previous.metadata.version||snapshot.cells?.length!==state.cells.length)return false;
  let data={...previous};
  if(isPatch){
   // Copy only containers on modified paths; baseline and undo reports remain immutable.
   const edit=(path,value,remove=false)=>{let at=data;for(let i=0;i<path.length;i++){const key=path[i];if(['__proto__','prototype','constructor'].includes(key))throw Error('Invalid probability patch');if(i===path.length-1){if(remove)delete at[key];else at[key]=value;}else{at[key]={...at[key]};at=at[key];}}};
   for(const[path,value]of snapshot.sets)edit(path,value);for(const path of snapshot.removed)edit(path,null,true);
   data.probabilityRevision=snapshot.probabilityRevision;
  }else data={...previous,...snapshot,metadata:{...previous.metadata,...snapshot.metadata},rendering:previous.rendering};
  const geometry=['px','py','surface','visibleSurface','surfaceVisibility','labelOffset','cameraCoverage','visibleBand'],changed=new Map();let slice=performance.now(),count=0;
  for(const value of snapshot.cells){
   const key=value.x+','+value.y,old=state.lookup.get(key);if(!old||changed.has(key))return false;
   const cell={...value};for(const field of geometry)if(field in old)cell[field]=old[field];changed.set(key,cell);
   if(snapshot.cells.length>512&&++count%128===0&&performance.now()-slice>=3){await(globalThis.scheduler?.yield?globalThis.scheduler.yield():new Promise(resolve=>setTimeout(resolve,0)));slice=performance.now();if(!valid()||state.data!==previous)return false;}
  }
  if(snapshot.reweighted){
   const source=previous.cells.map(c=>changed.get(`${c.x},${c.y}`)||c);
   const weighted=await CrateProbabilityDisplay.reweightAsync(source,data.probability,{valid:()=>valid()&&state.data===previous});
   if(!weighted)return false;
   for(const c of weighted)if(c!==state.lookup.get(`${c.x},${c.y}`))changed.set(`${c.x},${c.y}`,c);
  }
  if(!valid()||state.data!==previous)return false;
  const wide=changed.size>512;let preparedDisplay=null,viewCells=null;
  if(wide){
   data.cells=previous.cells.map(c=>changed.get(c.x+','+c.y)||c);viewCells=state.cells.map(c=>changed.get(c.x+','+c.y)||c);
   preparedDisplay=await CrateProbabilityDisplay.mapAsync(data,{previous:ordinaryDisplay,changed:snapshot.live?[...changed.values()]:null,maximumNumerator:snapshot.maximumNumerator,valid:()=>valid()&&state.data===previous});
   if(!preparedDisplay||!valid()||state.data!==previous)return false;
  }
  if(snapshot.live){
   if(!liveSlots){
    const indices=cells=>{
     const values=new Int32Array(512*512);
     for(let i=0;i<cells.length;i++){const c=cells[i];values[c.y*512+c.x]=i;}
     return values;
    };
    liveSlots={report:indices(previous.cells),view:indices(state.cells)};
   }
   // Background readers and cached checkpoints own the previous array. Share
   // unchanged cells and indices, never rewrite an older report's slots.
   if(!wide){data.cells=previous.cells.slice();state.cells=state.cells.slice();}
   if(wide)state.cells=viewCells;else for(const cell of changed.values()){
    const index=cell.y*512+cell.x;
    data.cells[liveSlots.report[index]]=cell;
    state.cells[liveSlots.view[index]]=cell;
   }
   const boxes=[];
   const pad=35/state.scale;
   if(!snapshot.reweighted&&!wide)for(const cell of changed.values()){
    const xs=surface(cell,true).flat().map(p=>p[0]),ys=surface(cell,true).flat().map(p=>p[1]);
    const l=cell.px+Math.min(-30,...xs)-pad,r=cell.px+Math.max(30,...xs)+pad;
    const t=cell.py+Math.min(-15,...ys)-pad,b=cell.py+Math.max(15,...ys)+pad;
    boxes.push([l,t,r-l,b-t]);
   }
   // The view renderer already merges dirty rectangles into physical-pixel
   // tiles. Quantizing here too needlessly expands the same small edit twice.
   state.overlayDirty=snapshot.reweighted||wide?null:(state.overlayDirty||[]).concat(boxes);
   state.liveProbability={revision:snapshot.revision,cells:changed.size,...snapshot.timing};
  }else{
   liveSlots=null;state.overlayDirty=null;
   if(wide)state.cells=viewCells;else{data.cells=previous.cells.map(c=>changed.get(`${c.x},${c.y}`)||c);state.cells=state.cells.map(c=>changed.get(`${c.x},${c.y}`)||c);}
  }
  const cellChanges=[...changed].map(([key,cell])=>[state.lookup.get(key),cell]);
  state.data=data;state.prepared={...state.prepared,data};
  for(const[key,cell]of changed)state.lookup.set(key,cell);
  if(state.selected)state.selected=coordinateAt(state.selected.x,state.selected.y);state.incoming=null;state.outgoing=null;++selectionRevision;
  ordinaryDisplay=preparedDisplay||CrateProbabilityDisplay.map(data,ordinaryDisplay,snapshot.live?[...changed.values()]:null,snapshot.maximumNumerator);display=regularMapDisplay(data);
  state.probabilityPolicyPublished='regular';state.openingPolicyConfig=null;
  if(snapshot.live){
   const change={cells:cellChanges,previousData:previous,previousDisplay,compatible:display._coeff===previousDisplay._coeff&&display.baselineNumerator===previousDisplay.baselineNumerator};
   applyingProbability=true;try{regions.updateCells(changed.values());buffs.updateCells(cellChanges,change);regions.probabilityChanged(change);}finally{applyingProbability=false;}
  }
  function updateDetails(){
   details.update(state.prepared,display,{busy:state.busy,lookup:state.lookup,onFocus:focus});
   if(state.selected)details.cell(state.selected,state.data,display);
  }
  if(snapshot.live)updateDetails();
  else{regions.beforeLoad({preserveAuto:true});regions.load({preserve:true,allowAuto:false});updateDetails();}
  if(window.CrateMapViewer)window.CrateMapViewer.display=display;
  // Warm the new numerical field only after exact crate data is installed.
  // Hidden views coalesce successive edits; the terrain raster is independent.
  buffField.update(previous,cellChanges,{geometryStable:true});if(probabilityPolicy.mode!=='regular')void probabilityPolicy.refresh();schedule();return true;
 }

 function mapHit(p){const mini=miniLayout();return minimap.contains(area,p)&&!(mini&&minimap.contains(mini,p));}
 simulation=CrateSimulationUI.create({pasteMeasurement:points=>measurements.add(points),measurementsVisible:()=>measurementToggle.checked,measurementOwnsModifiers:()=>measurements.ownsModifiers,
  formation,onArtworkChanged:regions.artworkChanged,editHistory,applyProbability,commitResult:commitSimulationResult,onBlocked:reasons=>{const target=document.activeElement,box=target?.getBoundingClientRect?.(),point=target===canvas?simulation?.pointerClient:null;showEditNotice(point||{clientX:box?box.x+box.width/2:innerWidth/2,clientY:box?box.y+box.height/2:innerHeight/2},reasons.join("\n"));},getArea:()=>area,getRegionMembership:regions.membership,getTargetRegions:()=>regions.targetRegions,getActiveRegion:()=>regions.formationRegion,onFiltered:(point,name)=>showEditNotice(point,_t`仅处理「${name}」内的对象`,true),onRadiusRules:loadRadiusRules,getRegionCursor:regions.cursorInfo,hasRegionBrush:()=>regions.canAdjustSize,activateMode:(mode='place',commit=false)=>{if(commit)state.borrowedTool=null;setEditMode(mode);},onMoveEnd:()=>{if(!state.borrowedTool?.held)endBorrowedTool();},onCtrlPicker:ctrlPicker,onToolChange:syncAutoRegionLayer,onSample:kind=>{if(ctrlRegionPreview)ctrlRegionPreview.picked=kind;if(kind==='region'){if(regionLayerMode==='off')regionLayerMode='on';setLayer('regionColorOverlay',true);regions.overlayChanged();schedule();}},onInteractionEnd:()=>camera.settle(),onInteraction:rememberPlayer,isRegionPicker:()=>regions.picking,finishRegionPicker:regions.finishPicking,sampleRegion:regions.sampleRegion,selectRegion:regions.selectSample,getState:()=>state,loadResult,setBusy,message,schedule,pick,pointer:canvasPoint,hit:mapHit});
 CrateMapExports.bindPlans({simulation,regions,formation,getState:()=>state,getEpoch:()=>mapSwitchRevision,message});
 syncModeAvailability();
 $('regionEyedropper').onclick=()=>simulation.togglePicker();
 $('regionToggle').onclick=()=>chooseEditMode('region');
 $('simulationPlaceTab').onclick=()=>chooseEditMode('place');
 $('viewMode').onclick=()=>chooseEditMode(null);
 for(const [id,mode] of [['simulationPanel','place'],['viewToolbar',null],['regionToolbar','region']]){
  const toolbar=$(id);
  const activate=e=>{if(e.target.closest?.('#regionColorOverlay,#regionShowTotals,#simulationConsider,#regionEyedropper'))return;if((!mode||state.data&&!state.busy&&!state.data.metadata.previewOnly)&&(e.button===undefined||e.button===0))setEditMode(mode);};
  for(const type of ['pointerdown','click','change','focusin'])toolbar.addEventListener(type,activate,true);
 }
 document.addEventListener('keydown',e=>{
  if(!(e.ctrlKey||e.metaKey)||e.altKey||!['z','y'].includes(e.key.toLowerCase())||e.target.closest?.('input,select,textarea,[contenteditable]')||document.querySelector('dialog[open]'))return;
  e.preventDefault();e.stopImmediatePropagation();void editHistory[e.key.toLowerCase()==='y'||e.shiftKey?'redo':'undo']();
 },true);
 for(const [id,button,key] of [['simulationPanel','simulationPlaceTab','1'],['viewToolbar','viewMode','2'],['regionToolbar','regionToggle','3']]){
  const mark=document.createElement('kbd');mark.className='mode-shortcut';mark.textContent=key;mark.setAttribute('aria-hidden','true');$(id).append(mark);$(button).setAttribute('aria-keyshortcuts',key);
 }
 function endBorrowedTool(){
  if(state.borrowedTool)setEditMode(state.borrowedTool.mode,false,true);
 }
 function borrowedModifier(e){
  if(objectPickerOwnsKey(e))return;
  if(e.key==='Control'&&e.type==='keyup')state.ctrlResizing=false;
  if(measurements.key(e)){e.preventDefault();e.stopImmediatePropagation();return;}
  if(measurements.engaged)return;
  if(e.type==='keydown'&&!e.isComposing&&keyboardEnabled(e.target,true)&&simulation.clipboardKey(e)){e.preventDefault();e.stopImmediatePropagation();return;}
  const previous=state.borrowedTool;
  if(!['Shift','Control','Alt'].includes(e.key)){
   if(e.type==='keydown'&&e.key!=='Escape'&&previous?.key==='Shift'&&!simulation.hasMoveTarget)endBorrowedTool();
   return;
  }
  if(previous)previous.held=previous.key==='Shift'?e.shiftKey:e.altKey;
  if(simulation.hasMoveTarget)return;
  const region=(previous?previous.mode:state.editMode)==='region';
  const key=e.shiftKey&&!region?'Shift':e.altKey?'Alt':null;
  const tool=key==='Shift'?'move':e.ctrlKey?'restore':'chrono';
  if(previous&&previous.key===key){
   if($('simulationTool').value!==tool){
    $('simulationTool').value=tool;simulation.sync();schedule();
   }
   return;
  }
  if(previous)endBorrowedTool();
  if(!key||e.repeat||e.metaKey||e.isComposing||!keyboardEnabled(e.target,true)||
     !simulation.considered||state.sceneMode!=='all'||$('simulationPlaceTab').disabled)return;
  state.borrowedTool={key,mode:state.editMode,tool:$('simulationTool').value,restoreAside:regions.captureAside(),held:true};
  $('simulationTool').value=tool;
  setEditMode('place',true);
 }
 for(const event of ['keydown','keyup'])window.addEventListener(event,borrowedModifier,true);
 window.addEventListener('blur',endBorrowedTool);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)endBorrowedTool();});
 window.addEventListener('blur',()=>{state.ctrlResizing=false;});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)state.ctrlResizing=false;});
 document.addEventListener('keydown',e=>{
  if(e.isComposing||teamPickerOwnsKey(e)||objectPickerOwnsKey(e))return;
  if(activatesImportControl(e))return;
  if(e.key==='Control'&&!e.repeat)state.ctrlResizing=false;
  const dialog=document.querySelector('dialog[open]'),viewButton=dialog?.id==='terrain3dDialog'?$('terrain3dProbability'):!dialog?$('probabilityToggle'):null;
  if((e.code==='Space'||e.key===' ')&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!viewInputFocus(e.target)&&viewButton&&!viewButton.disabled){
   e.preventDefault();e.stopImmediatePropagation();(dialog?$('terrain3dCanvas'):canvas).focus({preventScroll:true});if(!e.repeat){if(e.shiftKey)viewButton.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));else viewButton.click();}return;
  }
  if(dialog)return;
  if(e.key==='Escape'){
   if(simulation?.cancelBox()||simulation?.cancelMove()||state.borrowedTool?.held){e.preventDefault();e.stopImmediatePropagation();schedule();return;}
   e.preventDefault();e.stopImmediatePropagation();regions.cancel();regions.finishPicking();setEditMode(null);simulation.cancelInteraction();$('viewMode').focus({preventScroll:true});closePreview();return;
  }
  const cycleKey=e.key.toLowerCase();
  if(['d','t','y'].includes(cycleKey)&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!inputFocus(e.target)&&!e.target.closest?.('select')&&state.data&&!state.busy&&!state.data.metadata.previewOnly){
   const controller=state.editMode==='place'?simulation:state.editMode==='region'?regions:null;
   if(cycleKey==='d'&&!$('probabilityPolicy').disabled){
    e.preventDefault();e.stopImmediatePropagation();if(!e.repeat){if(e.shiftKey)$('probabilityPolicy').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));else $('probabilityPolicy').click();}return;
   }
   if(controller&&!e.repeat&&controller.shortcut(cycleKey,e.shiftKey?-1:1)){e.preventDefault();e.stopImmediatePropagation();canvas.focus({preventScroll:true});simulation.refreshCursor();return;}
   if(controller&&e.repeat){e.preventDefault();e.stopImmediatePropagation();return;}
  }
  const sizeKey=['-','_','+','='].includes(e.key);
  if(state.borrowedTool?.key==='Alt'&&e.altKey&&!e.shiftKey&&!e.metaKey&&!inputFocus(e.target)&&['q','w','e','r'].includes(cycleKey)){
   if(!e.repeat)simulation.shortcut(cycleKey);
   e.preventDefault();e.stopImmediatePropagation();canvas.focus({preventScroll:true});return;
  }
  if(e.ctrlKey||e.metaKey||(e.altKey||e.shiftKey)&&!sizeKey||inputFocus(e.target))return;
  const controller=state.editMode==='place'?simulation:state.editMode==='region'?regions:null;
  if(sizeKey&&state.data&&!state.busy){
   const delta=['-','_'].includes(e.key)?-1:1;
   e.preventDefault();e.stopImmediatePropagation();
   if(e.target===canvas||!controller?.adjustSize(delta)){canvas.focus({preventScroll:true});zoom(delta>0?1.5:1/1.5);}
   else simulation.refreshCursor();
   return;
  }
  const key=e.key.toLowerCase();
  if(controller&&state.data&&!state.busy){
   const handled=controller.shortcut(key);
   if(handled){e.preventDefault();e.stopImmediatePropagation();canvas.focus({preventScroll:true});simulation.refreshCursor();return;}
  }
  const modes={'1':'place','2':null,'3':'region'};
  if(e.repeat||!Object.hasOwn(modes,e.key)||!state.data||state.busy||state.data.metadata.previewOnly&&modes[e.key])return;
  e.preventDefault();e.stopImmediatePropagation();canvas.focus({preventScroll:true});chooseEditMode(modes[e.key]);
 },true);
 async function analyze(file,official=null,sourceResult=''){
  if(state.busy)return;const finishSwitch=beginMapSwitch();resultLoader.invalidate();setBusy(true);message('',true);message(_t('准备读取地图'));
  try{if(platform){
    if(file&&platform.upload){
     const version=importVersion.choice==='auto'?(importVersion.suggest(file.name)||'yr'):importVersion.choice;importVersion.show(version);
     await loadResult(await platform.upload(file,version,true,status=>{message(status.progress>=80?_t('正在绘制地图…'):_t('正在分析地图…'));$('progress').value=status.progress;}),true);return;
    }
    if(!official)throw Error(_t('此地图版本不在当前预计算列表中。'));
    importVersion.show(official.version);
    message(_t('正在加载地图…'));
    await loadResult(await platform.official(official.id,official.version,true),true);return;
   }
   const choice=official?.version||importVersion.choice,version=await CrateResourceUI.resolve(choice,importVersion.suggest(file?.name)||'yr');if(!version){message(_t('请检查资源提示后重新开始分析。'));return;}importVersion.show(version);const endpoint=official?.local?'/api/maps/local/analyze?'+new URLSearchParams({id:official.id,catalog:official.catalog}):official?'/api/maps/official?'+new URLSearchParams({version,id:official.id,...(official.sourceVersion?{sourceVersion:official.sourceVersion}:{})}):file?'/api/maps/analyze?version='+version+'&filename='+encodeURIComponent(file.name):'/api/maps/heck?version='+version;
   const options=new URLSearchParams({minerals:'1',lighting:lightingControl.checked?'1':'0'});
   if(sourceResult)options.set('sourceResult',sourceResult);
   const job=await CrateLocalAPI.json(endpoint+'&'+options,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file||null});
   await loadResult(await jobResult(job),true);
  }catch(e){message(e.message,true);message(_t('分析未完成；之前的结果保留。'));}
  finally{finishSwitch();setBusy(false);$('mapFile').value='';}
 }
 CrateOfficialMaps.create({onAnalyze:official=>analyze(null,official),...(platform?{loadCatalog:platform.catalog,precomputed:true}:{})});
 if(!platform&&globalThis.CrateLocalMaps)CrateLocalMaps.create({onAnalyze:entry=>analyze(null,entry)});
 if(!platform)lightingControl.onchange=async()=>{
  if(!state.data||state.busy){lightingControl.checked=state.data?.metadata.useMapLighting!==false;return;}
  const useMapLighting=lightingControl.checked;
  setBusy(true);message('',true);message(_t('正在更新地图光照…'));
  try{
   const job=await CrateLocalAPI.json('/api/maps/lighting',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({result:simulation?.baselineUrl||state.prepared.url,useMapLighting})});
   await loadResult(await jobResult(job),true,{preserveView:true,relighting:true});
  }catch(error){message(CrateMapDetails.completion(state.data));message(error.message,true);}
  finally{lightingControl.checked=state.data.metadata.useMapLighting!==false;setBusy(false);}
 };
 async function analyzeSaved(version){
  if(state.busy||!state.data)return;
  const finishSwitch=beginMapSwitch();setBusy(true);message('',true);
  try{
   const sourceResult=state.prepared.url;
   const response=await fetch(state.baseUrl+'source.map');if(!response.ok)throw Error(_t('原地图记录无法读取，请重新导入地图。'));
   const file=new File([await response.blob()],state.data.metadata.filename);
   importVersion.use(version==='shikong'?'directory':version);
   setBusy(false);await analyze(file,null,sourceResult);
  }catch(error){message(error.message,true);}finally{finishSwitch();setBusy(false);}
 }
 $('retryMod').onclick=()=>analyzeSaved('directory');
 let reanalyzing=false;
 $('reanalyzeResources').onclick=async()=>{
  if(state.busy||!state.data||reanalyzing)return;
  if(!platform)return analyzeSaved($('version').value);
  reanalyzing=true;$('reanalyzeResources').disabled=true;
  try{await simulation.recompute();}catch(error){message(error.message,true);}
  finally{reanalyzing=false;$('reanalyzeResources').disabled=state.busy||!state.data;}
 };
 function confirmKeepMap(){
  const dialog=$('retainMapDialog');
  return new Promise(resolve=>{
   dialog.returnValue='';
   dialog.addEventListener('close',()=>resolve(dialog.returnValue!=='close-map'),{once:true});
   dialog.showModal();
  });
 }
 function closeCurrentMap(){
  resultLoader.invalidate();
  regions.beforeLoad();
  simulation?.beforeLoad();
  const url=new URL(location.href);
  url.searchParams.delete('result');
  location.replace(url.href);
 }
 if(globalThis.CrateResourceUI)CrateResourceUI.onApplied=async(version,resources,directoryChanged)=>{
  importVersion.use(version);
  const meta=state.data?.metadata;
  if(!meta)return;
  if(directoryChanged&&!await confirmKeepMap()){closeCurrentMap();return;}
  if(!meta.previewOnly&&version===meta.version&&(
   ['ra2','yr'].includes(version)||version==='directory'&&resources?.ready&&resources.fingerprint&&resources.fingerprint===meta.resourceFingerprint
  ))return;
  return analyzeSaved(version);
 };
 $('retryApprox').onclick=()=>analyzeSaved(state.data.metadata.version);
 CrateMapExports.bindMapFile($('mapFile'),file=>analyze(file),()=>mapSwitchRevision,message);
 const drop=$('dropzone');drop.addEventListener('dragover',e=>{e.preventDefault();drop.classList.add('dragging');});drop.addEventListener('dragleave',()=>drop.classList.remove('dragging'));drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('dragging');const file=e.dataTransfer.files[0];if(file)analyze(file);});
 const existing=new URLSearchParams(location.search).get('result');
 if(platform){
  setBusy(true);message(_t('正在加载地图…'));
  platform.initial(location.search).then(url=>loadResult(url,true)).catch(error=>message(error.message,true)).finally(()=>setBusy(false));
 }else{
  if(existing&&/^\/output\/[a-zA-Z0-9_-]+\/result\.json$/.test(existing))loadResult(existing).catch(e=>message(e.message,true));
  fetch('/api/maps/health').then(r=>{if(!r.ok)throw Error();return r.json();}).then(v=>{if(v.feature!=='real-maps-v1')throw Error();}).catch(()=>message(_t('当前服务尚未加载真实地图接口。请关闭旧演示服务，再运行“启动演示.cmd”。已有结果仍可查看。'),true));
 }
})();
