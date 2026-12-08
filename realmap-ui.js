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
 const importVersion=CrateMapImportVersion.create($('version'),queueVersionQuestion);
 const desktopWidth=1600,desktopHeight=928;
 const compactViewport=platform&&matchMedia('(max-width:760px), (pointer: coarse) and (max-width:1100px), (orientation:landscape) and (max-height:600px) and (max-width:1200px)');
 const area={x:0,y:3,w:desktopWidth,h:878};let W=desktopWidth,H=desktopHeight,pixelRatio=1,compact=false;
 const occupancy=CrateOccupancyOverlay;
 const minimap=CrateMinimap;
 let selectionRevision=0,selectionKeyboard=null,badgePointerClient=null;
 let inspectionFrame=0,hoverDetails=null,hoverSuspended=false;
 let thresholdControl=null,usingDefaultMinimum=true;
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
 function beginMapSwitch(){dismissVersionQuestion();rangeFamily?.prefetch.pause();document.getElementById('mapBackupChoice')?.close();fadeListNotice();const ticket=++mapSwitchRevision,notice=$('mapSwitchNotice');notice.querySelector('strong').textContent=_t('地图切换中');notice.hidden=false;positionMapSwitch();return()=>{if(ticket===mapSwitchRevision)notice.hidden=true;};}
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
 try{const raw=localStorage.getItem(titleTransparencyKey),saved=Number(raw);if(raw?.trim()&&Number.isFinite(saved)&&saved>=0&&saved<=100)$('regionTitleTransparency').value=saved;}catch{}
 function syncTitleTransparency(){$('regionTitleTransparencyValue').textContent=$('regionTitleTransparency').value+'%';}
 syncTitleTransparency();
 $('regionTitleTransparency').oninput=()=>{syncTitleTransparency();schedule();};
 $('regionTitleTransparency').onchange=()=>{try{localStorage.setItem(titleTransparencyKey,$('regionTitleTransparency').value);}catch{}};
 const dynamicTitleLabel=document.createElement('label'),dynamicTitleInput=document.createElement('input');
 dynamicTitleInput.type='checkbox';dynamicTitleInput.id='dynamicRegionTitles';dynamicTitleInput.checked=true;
 dynamicTitleLabel.append(dynamicTitleInput,' '+_t('动态区域标题'));$('regionBorders').parentElement.after(dynamicTitleLabel);
 let terrainReportReady=true;
 let terrainViewport=null,terrainPose=null,terrainCenter=null,terrain2dSample=null;
 let terrainFloor=0,terrainCeiling=0;
 function terrainCellAt(x,y){
  const hit=CrateMapCoordinates.hitTest(state,x,y,pointOnSurface);
  if(hit&&!hit.virtual)return hit;
  let nearest=null,best=Infinity;
  for(const cell of state.cells){const distance=(cell.px-x)**2+(cell.py-y)**2;if(distance<best){nearest=cell;best=distance;}}
  return nearest;
 }
 function terrainPose2d(){
  if(!state.data||!state.cells.length)return null;
  const px=(area.x+area.w/2-state.x)/state.scale,py=(area.y+area.h/2-state.y)/state.scale;
  if(terrain2dSample?.data!==state.data||terrain2dSample.px!==px||terrain2dSample.py!==py){
   const [ox,oy]=state.data.rendering.origin,a=(px-ox)/30,b=(py-oy)/15;
   const point=CrateTerrain3D.terrainFocus(state.lookup,{x:(b+a)/2,y:(b-a)/2,level:0},.5,.5,terrainFloor,terrainCeiling);
   terrain2dSample={data:state.data,px,py,point};
  }
  return {...terrain2dSample.point,scale:state.scale*screenScale()};
 }
 function terrainZoomBounds(){
  const k=screenScale(),bounds=state.coordinateSpace?.bounds;
  const min=bounds?CrateMapNavigation.minimum(bounds,area,frameBounds()):.06;
  return [min*k,Math.max(min,6)*k];
 }
 function terrainContext(){
  const viewport=terrainPose||terrainPose2d();
  let cell=null;
  if(viewport){
   const x=Math.round(viewport.x),y=Math.round(viewport.y);
   cell=coordinateAt(x,y)||{x,y,level:0,virtual:true};
  }
  const result=state.prepared?.terrainResult||state.baseUrl+'result.json';
  return {data:state.data,artData:state.prepared?.terrainArt,result,cell,viewport,selected:state.selected,zoomBounds:terrainZoomBounds,lookup:state.lookup,artPending:!terrainReportReady,canWarm:terrainReportReady};
 }
 function syncFlatCamera(){
  if(!terrainPose)return;
  const {x,y,level,scale}=terrainPose,[ox,oy]=state.data.rendering.origin;
  state.scale=scale/screenScale();
  state.x=area.x+area.w/2-(ox+30*(x-y))*state.scale;
  state.y=area.y+area.h/2-(oy+15*(x+y-level))*state.scale;
 }
 function alignTerrainStage(){
  const host=$('canvasHost'),box=canvas.getBoundingClientRect(),frame=host.getBoundingClientRect(),k=Math.min(box.width/W,box.height/H);
  if(!k)return;
  const style=$('terrain3dDialog').style;
  style.left=(box.left-frame.left-host.clientLeft+(box.width-W*k)/2+area.x*k)+'px';
  style.top=(box.top-frame.top-host.clientTop+(box.height-H*k)/2+area.y*k)+'px';
  style.width=area.w*k+'px';style.height=area.h*k+'px';
 }
 function openTerrain(angles){
  if(!state.cells?.length||platform?.terrain3d===false)return;
  terrain3d.open(angles);
 }
 const flatOnlySelector='#map,#editTools .edit-toolbar,#mapInteractionHint,#sceneToggle,#regionEditor,#seaLandToggle,.edit-history-actions';
 const terrain3d=platform?.terrain3d===false?{open(){},close(){},select(){}}:CrateTerrain3D.create({
  loadPatch:platform?.terrain3dPatch,getTerrainContext:terrainContext,doubleClickDuration:()=>focusTuning.settings.doubleClick,doubleClickInterval:()=>focusTuning.settings.doubleInterval,
  groundPreview:()=>{
   if(!state.image)return null;
   const r=state.data.rendering,scale=Math.min(1,1280/Math.max(r.width,r.height));
   const image=document.createElement('canvas');
   image.width=Math.ceil(r.width*scale);image.height=Math.ceil(r.height*scale);
   const ctx=image.getContext('2d');
   // Keep the texture edges at the exact projected map bounds despite rounding.
   ctx.setTransform(image.width/r.width,0,0,image.height/r.height,0,0);
   CrateMapArtwork.scene(ctx,{...state,x:0,y:0,scale:1},r,{objects:false});
   return image;
  },
  paintBackdrop:(target,viewport)=>{
   if(!state.image||!viewport)return false;
   const w=target.clientWidth,h=target.clientHeight;
   if(!w||!h)return false;
   const dpr=Math.min(devicePixelRatio||1,2);
   target.width=Math.round(w*dpr);target.height=Math.round(h*dpr);
   const context=target.getContext('2d'),[ox,oy]=state.data.rendering.origin,{x,y,level,scale}=viewport;
   context.setTransform(target.width/w,0,0,target.height/h,0,0);
   const view={...state,x:w/2-(ox+30*(x-y))*scale,y:h/2-(oy+15*(x+y-level))*scale,scale};
   CrateMapArtwork.scene(context,view,state.data.rendering,{objects:$('objects').checked,objectOpacity:state.objectOpacity},{x:0,y:0,w,h});
   return true;
  },
  getContext:()=>{
   const context=terrainContext();return context.cell?{...context,probability:terrainDisplay(mapOptions())}:null;
  },
  onSelect:(x,y)=>{if(x===null){deselect();return;}const c=state.lookup.get(x+','+y);if(c)select(c);},
  onModeChange:active=>{
   if(active){camera.stop();stopNavigation();selectionKeyboard?.cancel();regions.leave();}
   $('canvasHost').classList.toggle('showing-3d',active);
   for(const node of document.querySelectorAll(flatOnlySelector))node.inert=active;
   $('terrain3dOpen').hidden=active;
   $('terrain3dClose').hidden=!active;
   miniHost.dataset.in3d=String(active);
   if(active)alignTerrainStage();
   if(!active){resizeViewport();syncFlatCamera();terrainViewport=null;terrainPose=null;terrainCenter=null;canvas.focus({preventScroll:true});}
   controlsKey='';schedule();
  },
  onViewport:(corners,pose)=>{
   terrainViewport=corners;terrainPose=pose;terrainCenter=coordinateAt(Math.round(pose.x),Math.round(pose.y));scheduleNavigator();
  }
 });
 $('terrain3dOpen').onclick=()=>openTerrain();
 const details=CrateMapDetails.create({onListStep:fadeListNotice,onListBoundary:showListBoundary,onSpecialTab:syncConnectionInspection,onListFocus:kind=>{if(kind!=='blocked'&&kind!=='connections'||terrain3d.active&&kind==='connections')return;const input=$(kind==='connections'?'seaLandToggle':'markers');if(!input.checked){input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}));}}});
 const {previewLabel}=CrateMapDetails;
 let display,ordinaryDisplay;
 state.multiplierBasis='relative';
 const regularMapDisplay=data=>state.multiplierBasis==='absolute'?CrateProbabilityDisplay.absolute(data,ordinaryDisplay):ordinaryDisplay;
 const miniState={position:null,minimized:false,width:null};
 const mapViewCache=CrateMapRenderer.createViewCache(undefined,schedule);let miniArtwork=null;
 let recoveryCanvas=null;
 function* warmViewport(){
  const data=state.data;if(!data)return;
  if(!recoveryCanvas){recoveryCanvas=document.createElement('canvas');recoveryCanvas.width=recoveryCanvas.height=64;}
  const target=recoveryCanvas.getContext('2d');target.setTransform(1,0,0,1,0,0);
  target.drawImage(canvas,0,0,64,64);yield;
  for(const owner of [mapViewCache,regions,buffField])if(owner.warmup){const iterator=owner.warmup(target);for(;;){if(state.data!==data){iterator.return?.();return;}const part=iterator.next();if(part.done)break;yield;}}
 }
 const foregroundPointers=new Set();
 canvas.addEventListener('pointerdown',e=>{
  if(!state.data||!minimap.contains(area,pointer(e)))return;
  foregroundPointers.add(e.pointerId);window.CrateIdleWork.setBusy('map-gesture',true);
 },{capture:true,passive:true});
 const endGesture=e=>{
  if(!foregroundPointers.delete(e.pointerId))return;
  window.CrateIdleWork.setBusy('map-gesture',foregroundPointers.size>0);
 };
 for(const event of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(event,endGesture,true);
 window.addEventListener('blur',()=>{foregroundPointers.clear();window.CrateIdleWork.setBusy('map-gesture',false);});
 const resourceBusy=()=>window.CrateIdleWork.setBusy('resources',!!window.CrateResourceUI?.loading);
 window.addEventListener('crate:resource-busy',resourceBusy);resourceBusy();
 window.addEventListener('crate-live-busy',()=>window.CrateIdleWork.setBusy('toy-analysis',!!window.CrateLivePlatform?.busy));
 const interaction=window.CrateMapPriority;interaction.configure({warm:warmViewport,canWarm:()=>!!state.data&&!document.hidden&&!state.busy&&!state.drag&&!regions.dragging&&!simulation?.dragging});
 window.addEventListener('blur',e=>{if(e.target===window)interaction.leave();});
 window.addEventListener('focus',e=>{if(e.target===window&&!document.hidden)interaction.resume();});
 document.addEventListener('visibilitychange',()=>document.hidden?interaction.leave():interaction.resume());
 document.addEventListener('freeze',()=>interaction.leave());document.addEventListener('resume',()=>{if(!document.hidden)interaction.resume();});
 window.addEventListener('pageshow',()=>{if(!document.hidden)interaction.resume();});
 for(const type of ['pointerdown','wheel'])canvas.addEventListener(type,e=>{if(state.data&&minimap.contains(area,pointer(e))&&(type==='wheel'||e.button===2||e.button===0&&!state.editMode))interaction.input();},{capture:true,passive:true});
 canvas.addEventListener('pointermove',e=>{if(e.buttons)interaction.move();},{capture:true,passive:true});
 for(const type of ['pointerup','pointercancel'])canvas.addEventListener(type,()=>interaction.end(),{capture:true,passive:true});
 const miniHost=document.querySelector('.map-minimap-window'),miniTab=miniHost.querySelector('.map-minimap-tab'),miniBody=miniHost.querySelector('.map-minimap-body');
 $('mapViews').append(miniHost);
 const navigationCanvas=$('mapNavigationCanvas');
 for(const corner of ['nw','ne','sw','se']){
  const handle=document.createElement('span');handle.className='minimap-corner';handle.dataset.corner=corner;
  miniBody.append(handle);
 }
 let navigatorFrame=0,miniDrag=null;
 function scheduleNavigator(){if(!navigatorFrame)navigatorFrame=requestAnimationFrame(()=>{navigatorFrame=0;drawMinimap();});}
 const navigationContext=navigationCanvas.getContext('2d');
 let controlsKey='',legendControl=null;
 const layerButtons={regionColorOverlay:_t('区域图层:')};
 const layerOn=id=>id==='unitBuffOverlay'?$(id).checked:$(id).getAttribute('aria-pressed')==='true';
 let regionLayerMode='auto';
 const autoRegionLayer=()=>regionLayerMode==='auto';
 let pickerRegionPreview=false,boxReturn=null,measurementLayer=null;
 function autoRegionWanted(){const held=measurementLayer??state.borrowedTool?.layer??boxReturn?.layer;if(held!=null)return held;return state.editMode==='region'||state.editMode==='place'&&$('simulationTool')?.value==='place'&&['MTNK','HYD','YHVR'].includes($('simulationObject')?.value);}
 function syncAutoRegionLayer(){if(!autoRegionLayer())return;const value=pickerRegionPreview||autoRegionWanted();if(layerOn('regionColorOverlay')===value)return;setLayer('regionColorOverlay',value);regions.overlayChanged();schedule();}
 function setLayer(id,value){
  const button=$(id);button.setAttribute('aria-pressed',String(value));button.dataset.mode=regionLayerMode;button.title=autoRegionLayer()?_t('自动：区域统计模式，或放置灰熊坦克、海蝎、尤里气垫船时开启。'):_t('左键顺序切换，右键反向切换');CrateDisplayModes.label(button,layerButtons[id],autoRegionLayer()?_t('自动'):value?_t('开'):_t('关'),['自动','开','关'].map(_t));
 }
 for(const id of Object.keys(layerButtons)){
  const cycle=direction=>{simulation?.dismissPicker();pickerRegionPreview=false;regionLayerMode=CrateDisplayModes.next(regionLayerMode,direction,['auto','on','off']);setLayer(id,autoRegionLayer()?autoRegionWanted():regionLayerMode==='on');regions.overlayChanged();schedule();};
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
 function pickerPreview(held){
  pickerRegionPreview=held&&!!state.data;
  syncAutoRegionLayer();
 }
 const measurementToggle=$('showMeasurements');
 const measurements=CrateMapMeasurements.create({editHistory,canvas,state,area,viewport:()=>({width:W,height:H,pixelRatio}),pointer,getPointer:canvasHoverClient,pick,hit:mapHit,t:_t,
  onCursorChange:()=>mapCursor?.refresh(),isVisible:()=>measurementToggle.checked,
  onCopy:value=>simulation.setClipboard(value),onHiddenShortcut:point=>{
   endBorrowedTool();simulation?.cancelInteraction();
   showEditNotice(point||canvasHoverClient()||{clientX:innerWidth/2,clientY:innerHeight/2},_t('请先启用「显示测量线段」'));
  },
  canStart:target=>keyboardEnabled(target)&&!simulation?.hasMoveTarget,
  enterView:()=>{
   measurementLayer=layerOn('regionColorOverlay');
   endBorrowedTool();
   const before={mode:state.editMode,restoreAside:regions.captureAside()};
   simulation?.cancelInteraction();setEditMode(null,true);canvas.dataset.measuring='true';
   mapCursor?.refresh();return before;
  },
  leaveView:(before,restore)=>{
   delete canvas.dataset.measuring;measurementLayer=null;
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
  const hidden=!regions.active||!layerOn('regionColorOverlay')||!state.data;if(regionPreview.hidden!==hidden)regionPreview.hidden=hidden;if(hidden)return;
  if(regionPreview.width!==canvas.width||regionPreview.height!==canvas.height){regionPreview.width=canvas.width;regionPreview.height=canvas.height;}
  Object.assign(regionPreview.style,{left:canvas.offsetLeft+'px',top:canvas.offsetTop+'px',width:canvas.clientWidth+'px',height:canvas.clientHeight+'px',objectFit:getComputedStyle(canvas).objectFit});
  const target=regionPreviewContext;target.setTransform(pixelRatio,0,0,pixelRatio,0,0);target.clearRect(0,0,W,H);target.save();target.beginPath();target.rect(area.x,area.y,area.w,area.h);target.clip();regions.preview(target,state);target.restore();
 }
 const focusTuning=CrateMapDisplayControls.create({host:document.body,visible:false,custom:{
  id:'cellFocusTuning',caption:'地块定位 · 调试',defaults:{doubleClick:300,doubleInterval:250,ranking:400,rankingThreshold:900,rankingApproach:900,rankingEase:5},
  specs:[['doubleClick','双击居中时间','number','ms'],['doubleInterval','双击最大间隔','number','ms'],
   ['ranking','排行切换时间','number','ms'],['rankingThreshold','排行传送触发距离','number','px'],['rankingApproach','排行传送后平移距离','number','px'],
   ['rankingEase','排行收尾柔和度','number','']]
 }});
 const smoothListFocus=$('smoothRankingFocus'),rankingPreference='crate-atlas.smooth-ranking-focus';
 try{smoothListFocus.checked=localStorage.getItem(rankingPreference)!=='off';}catch{}
 smoothListFocus.onchange=()=>{try{localStorage.setItem(rankingPreference,smoothListFocus.checked?'on':'off');}catch{}};
 const regionFadeTuning=CrateMapDisplayControls.create({host:document.body,visible:false,onChange:schedule,custom:{
  id:'regionFadeTuning',caption:'区域图层切换 · 调试',defaults:{fadeIn:130,fadeOut:130},
  specs:[['fadeIn','淡入时间','number','ms'],['fadeOut','淡出时间','number','ms']]
 }});
 const regions=CrateRegionStatisticsUI.create({editHistory,overlayFade:regionFadeTuning.settings,getState:()=>state,getDisplay:()=>display,schedule,schedulePreview:scheduleRegionPreview,pick,area,loadNavigation:platform?.regionNavigation,prepareNavigation:signal=>simulation?.whenLayoutReady(signal),
  onMode:enabled=>{if(enabled&&state.selected)deselect();},onPickerChange:()=>simulation?.refreshCursor(),getPickerMode:()=>simulation?.pickerMode,
  onAside:mode=>{details.setAside(mode,!state.editMode);syncConnectionInspection();},
  showOverlay:()=>layerOn('regionColorOverlay'),isAutoOverlay:autoRegionLayer,enterRegionMode:()=>chooseEditMode('region'),
  revealMap:()=>$('canvasHost').scrollIntoView({block:'start',inline:'nearest'}),
  onRegionsChanged:()=>simulation?.refreshColors(),onTargetRegions:()=>simulation?.refreshTargets(),getBuffs:()=>buffs.statistics(),getUnitBuffEntries:()=>buffs.values(),getPlacementBuffs:()=>buffs.placementTotals,getPrices:objectPrices,onInteraction:rememberPlayer,
  onPending:value=>{state.regionPending=value;window.CrateIdleWork.setBusy('region-totals',value);simulation?.syncActivity();},onError:error=>message(error.message,true)
 });
 $('regionBorders').addEventListener('change',()=>regions.bordersChanged());
 let defaultBuffRadius=3,currentBuffRadius=3,radiusOverridden=false;
 const formation=CrateRegionFormation.create({editHistory,getState:()=>state,getRegion:()=>regions.formationRegion,getRegions:()=>regions.targetRegions,getSimulation:()=>simulation,
  getRegularDisplay:()=>CrateProbabilityDisplay.absolute(state.data,ordinaryDisplay),getPolicy:()=>probabilityPolicy.mode,getRadius:()=>CrateBuffReference.radius(currentBuffRadius),showNotice:showEditNotice,schedule});
 function rememberPlayer(cell,numbers){if(!cell||cell.virtual)return;const player=regions.playerAt(cell,numbers);if(player!==null&&player!==state.lastPlayer){state.lastPlayer=player;schedule();}}
 const buffs=CrateUnitBuff.create(()=>state,()=>display,()=>currentBuffRadius,regions.membership,{
  onChange:()=>{if(!applyingProbability)regions.updateBuffs();schedule();},
  onPending:value=>{state.unitBuffPending=value;window.CrateIdleWork.setBusy('unit-buffs',value);$('unitBuffRadius').setAttribute('aria-busy',String(value));simulation?.syncActivity();},
  onError:error=>message(error.message,true)
 });
 let buffError='';
 const buffField=CrateBuffExpectationUI.create({getState:()=>state,getRadius:()=>currentBuffRadius,isEditing:()=>simulation?.dragging,schedule,
  onPending:(value,work)=>{state.buffExpectationPending=value;state.buffExpectationComputing=work?.calculating??value;simulation?.syncActivity();},
  onChange:()=>{terrain3d.refresh?.();cellRankings?.refresh();},
  onError:error=>{buffError=error.message;message(buffError,true);},
  onComplete:()=>{if(buffError&&$('error').textContent===buffError)message('',true);buffError='';}});
 const rankingMinimum={crate:4,buff:4};
 for(const kind of ['crate','buff'])CrateNumericInput.bind($(kind+'RankMinimum'),{get:()=>rankingMinimum[kind],valid:value=>value>=0,set:value=>{rankingMinimum[kind]=value;cellRankings.refresh();}});
 $('ignoreImpassableBuff').onchange=()=>{cellRankings.refresh();terrain3d.refresh?.();schedule();};
 cellRankings=CrateCellRankings.create({getMinimum:kind=>rankingMinimum[kind],ignoreImpassable:()=>$('ignoreImpassableBuff').checked,getState:()=>state,getDisplay:()=>display,getBuff:()=>buffField.rankingSource(),retryBuff:()=>buffField.retry(),getPrices:objectPrices,onChange:status=>details.rankingChanged(status)});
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
  onPending:value=>{state.probabilityPolicyPending=value;window.CrateIdleWork.setBusy('probability-policy',value);$('probabilityPolicy').setAttribute('aria-busy',String(value));syncPolicyControls();},
  onError:error=>{message(error.message,true);syncPolicyControls();}});
 function syncPolicyControls(){const mode=probabilityPolicy.mode;CrateDisplayModes.label($('probabilityPolicy'),_t('刷新:'),_t(policyNames[mode]),Object.values(policyNames).map(_t),'D');$('probabilityPolicy').dataset.mode=mode;
  const button=$('multiplierBasis');button.dataset.mode=state.multiplierBasis;
  CrateDisplayModes.label(button,_t('倍率:'),_t(state.multiplierBasis==='absolute'?'绝对':'相对'),['相对','绝对'].map(_t));syncDisplayControls();}
 const footerFilters=$('legendFilters');
 function settingFor(input){
  const id=input.dataset.setting;
  if(probabilityMode==='units'&&id==='baselineLayer')return $('unitOnlyBaselineLayer');
  if(probabilityMode==='units'&&id==='baselineValues')return $('unitOnlyBaselineValues');
  return $(id);
 }
 const syncFooterFilters=CrateMapLegend.bindFilters(footerFilters,$('filter'),settingFor);
 function syncLegendFilters(){$('legendThreshold').disabled=$('threshold').disabled;syncFooterFilters();}
 for(const id of ['filter','zeroLayer','zeroValues','baselineLayer','baselineValues','unitOnlyBaselineLayer','unitOnlyBaselineValues'])$(id).addEventListener('change',syncLegendFilters);
 let displayControlsStamp='';
 function syncDisplayControls(){
  const valid=!!state.data&&!state.busy&&!state.data.metadata.previewOnly,difference=probabilityPolicy.mode==='difference',region=valid&&layerOn('regionColorOverlay');
  const stamp=[valid,difference,region,probabilityMode].join('|');if(stamp===displayControlsStamp)return;displayControlsStamp=stamp;
  const disable=(ids,disabled)=>{for(const id of ids){const input=$(id);input.disabled=disabled;const label=input.closest('label')||input.closest('.slider-card')?.querySelector('label');label?.classList.toggle('disabled-property',disabled);}};
  // Display preferences can be prepared while their corresponding layer is hidden.
  disable(['crateRankMinimum','buffRankMinimum','ignoreImpassableBuff','opacityRange','opacity','thresholdRange','threshold','regionTransparency','regionTitleTransparency','palette','filter','colorText','unitOnlyColorText','zeroLayer','zeroValues','regionBorders','dynamicRegionTitles','regionShowTotals'],!valid);
  for(const id of ['baselineLayer','baselineValues','unitOnlyBaselineLayer','unitOnlyBaselineValues']){disable([id],!valid);$(id).title=difference?_t('开局差分忽略基础倍率筛选'):'';}
  syncLegendFilters();regions.syncControls();
 }
 function publishPolicyDisplay(next){
  const old=display;display=next;state.probabilityPolicyPublished=next.metadata.probabilityPolicy||'regular';state.openingPolicyConfig=next.metadata.opening||null;state.incoming=state.outgoing=null;++selectionRevision;state.overlayDirty=null;
  if(window.CrateMapViewer){window.CrateMapViewer.display=next;window.CrateMapViewer.probabilityPolicy=probabilityPolicy;}
  syncDefaultMinimum();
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
 function absoluteFourInView(){
  const factor=display?.metadata?.multiplierBasis==='absolute'?1:(display?.baselineProbability||0)*(state.data?.probability?.sampleCount||0);
  return factor>0?4/factor:4;
 }
 function syncDefaultMinimum(){if(usingDefaultMinimum&&thresholdControl&&thresholdControl.value!==CrateProbabilityDisplay.round(absoluteFourInView())){thresholdControl.set(CrateProbabilityDisplay.round(absoluteFourInView()),{syncInput:document.activeElement!==$('threshold'),notify:false});syncFooterThreshold();}}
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
 function syncConnectionInspection(){
  const inspecting=!$('seaLandLists').hidden&&!$('connectionPanel').hidden;
  seaLand.setInspecting(inspecting);if(inspecting)void inspectShipyards();
 }
 const shipyardChecks=new WeakMap();
 async function inspectShipyards(){const data=state.data;if(!data)return;if(data.metadata.shipyards){details.shipyards(data.metadata.shipyards);return;}
  details.shipyards(null);let work=shipyardChecks.get(data);
  if(!work){work=Promise.resolve().then(()=>simulation.getSource()).then(source=>CrateShipyardRules.inspect(source.map,source.rules));shipyardChecks.set(data,work);}
  try{const info=await work;if(state.data===data){data.metadata.shipyards=info;details.shipyards(info);}}
  catch(error){shipyardChecks.delete(data);if(state.data===data)details.shipyards({error:error.message,blocked:[],unknown:[]});}
 }
 $('seaLandToggle').onchange=()=>{seaLand.setEnabled($('seaLandToggle').checked);syncSeaLand();schedule();};
 $('ghostToggle').onchange=()=>{terrain3d.refresh?.();schedule();};
 function syncSeaLand(){$('ghostToggle').disabled=!state.data||state.data.metadata.previewOnly;const input=$('seaLandToggle');input.disabled=!state.data;input.checked=seaLand.enabled;}
 for(const id of ['markers','seaLandToggle']){
  $(id).parentElement.addEventListener('click',e=>{if(!e.target.closest('button,input'))$(id).parentElement.querySelector('button').click();});
 }
 function setEditMode(next,preview=false,restoring=false){
  if(!preview&&measurements.engaged)measurements.cancel(false);
  const borrowed=!preview&&state.borrowedTool;
  if(borrowed&&!restoring&&next==='place'&&state.editMode==='place')return;
  if(!preview&&!restoring&&next!==state.editMode)boxReturn=null;
  if(borrowed){
   state.borrowedTool=null;
   $('simulationTool').value=borrowed.tool;
  }
  hideEditNotice();
  const hint=$('mapInteractionHint');hint.hidden=false;hint.textContent=_t(next==='place'?'左键绘制 · 右键单击返回查看 · 右键拖动快速移动 · 双键拖动平移 · 滚轮缩放 · T 滴管 · Z 测量':next==='region'?'左键划分 · 右键单击返回查看 · 右键拖动快速移动 · 双键拖动平移 · 滚轮缩放 · Shift 反转加入／移出 · Alt 抹除 · Ctrl+Alt 恢复 · T 滴管 · Z 测量':'点击选格 · Z 测量 · Shift 移动 · Ctrl 摧毁 · Alt 抹除 · Ctrl+Alt 恢复 · 右键单击取消选中 · 右键拖动快速移动 · 双键拖动平移 · 滚轮缩放');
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
  if(borrowed&&next===borrowed.mode){
   borrowed.restoreAside();
   if(state.selected&&!state.incoming&&!state.outgoing)void showSources(state.selected);
  }
  schedule();
 }
 function chooseEditMode(next){boxReturn=null;simulation?.dismissPicker();setEditMode(next);}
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
 const mapAvailability=new EventTarget();
 let latestAnalysis=null,activeAnalysis=null;
 function setBusy(value){
  if(value&&measurements.engaged)measurements.cancel();
  if(value&&state.borrowedTool)setEditMode(null);
  clearLoadingPreview();
  _i18n?.setBusy('analysis',value);
  document.body.classList.toggle('analysis-busy',value);
  if(value)rangeFamily?.prefetch.pause();else rangeFamily?.prefetch.schedule();
  state.busy=value;window.CrateIdleWork.setBusy('analysis',value);if(value){rightScroll?.cancel();camera.stop();}state.activityText='';$('mapFile').disabled=value;$('progress').hidden=!value;
  syncModeAvailability();
  globalThis.CrateResourceUI?.setAnalyzing(value);
  $('retryMod').disabled=value;
  $('resourcesOpen').disabled=$('version').disabled=value;
  $('reanalyzeResources').disabled=value||!state.data;
  $('retryApprox').disabled=value;
  if(value)$('progress').value=0;
  simulation?.sync();
  if(!value)mapAvailability.dispatchEvent(new Event('ready'));
 }
 const jobResult=(job,signal,accepted)=>{const ticket=loadingPreviewRevision;if(job.url&&!signal?.aborted)accepted?.();return CrateLocalAPI.waitForMapJob(job,{signal,cancelOnAbort:!!signal,pollInterval:250,onProgress:status=>{
  if(!status.queued)accepted?.();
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
 function schedule(){if(!state.scheduled){state.scheduled=true;requestAnimationFrame(()=>{
  state.scheduled=false;
  try{draw();}finally{
   window.CrateIdleWork.setBusy('camera',camera.active||state.navigating);
   window.CrateIdleWork.wake();
  }
 });}}
 let navigationTimer=null;
 function navigationMotion(delay=140){
  window.CrateIdleWork.setBusy('camera',true);
  state.navigating=true;clearTimeout(navigationTimer);
  navigationTimer=setTimeout(()=>{navigationTimer=null;state.navigating=false;if(!state.drag&&!miniDrag&&!regions.dragging&&!simulation?.dragging&&!camera.active)camera.settle();schedule();},delay);
 }
 function stopNavigation(){clearTimeout(navigationTimer);navigationTimer=null;state.navigating=false;}
 function diamond(x,y,rx,ry){ctx.beginPath();ctx.moveTo(x,y-ry);ctx.lineTo(x+rx,y);ctx.lineTo(x,y+ry);ctx.lineTo(x-rx,y);ctx.closePath();}
 function text(value,x,y,color='#dce9f1',size=16,align='left',maxWidth){ctx.font=`${size}px "Microsoft YaHei",sans-serif`;ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(value,x,y,maxWidth??(align==='right'?x-26:align==='left'?W-x-26:W));}
 function numerator(c){return display.get(c).numerator;}
 function thresholdPass(c){return display.meetsThreshold(c,minimumMultiplier());}
 const multiplier=c=>display.get(c).multiplier;
 function visibleFrameBounds(){
  const rect=state.data?.rendering.cameraRect;
  if(!rect||rect.length!==4||!rect.every(Number.isFinite))return null;
  const [x,y,w,h]=rect;
  return w>0&&h>0?{x,y,w,h}:null;
 }
 function frameBounds(){
  const stage=state.data?.metadata.viewRanges&&visibleFrameBounds();
  if(stage)return stage;
  const r=minimap.terrainRendering(state);
  return {x:r.offsetX||0,y:r.offsetY||0,w:r.width,h:r.height};
 }
 function fitScale(b){return Math.min(area.w/b.w,area.h/b.h);}
 function frame(b=frameBounds()){
  state.scale=fitScale(b);
  state.x=area.x+area.w/2-(b.x+b.w/2)*state.scale;
  state.y=area.y+area.h/2-(b.y+b.h/2)*state.scale;
  camera.clamp(b);schedule();
 }
 function zoom(factor,px=area.x+area.w/2,py=area.y+area.h/2){
  camera.stop();const next=camera.zoom(state.scale*factor);navigationMotion(400);
  state.x=px-(px-state.x)*next/state.scale;state.y=py-(py-state.y)*next/state.scale;state.scale=next;
  const d=state.drag;
  // Continue panning from the zoomed camera, never from the pre-zoom origin.
  if(d&&(d.mode==='map'||d.mode==='pan'))Object.assign(d,{x:px,y:py,startX:state.x,startY:state.y,moved:true});
  Object.assign(state,camera.drag({x:state.x,y:state.y,scale:state.scale}));schedule();
  if(d&&(d.mode==='map'||d.mode==='pan'))camera.beginDrag();
 }
 function centerCell(c,duration=0,rankingOptions){camera.glideTo({x:area.x+area.w/2-c.px*state.scale,y:area.y+area.h/2-c.py*state.scale},duration,rankingOptions);}
 function focus(c,listKind){
  if(!c)return;select(c);
  const options=listKind&&smoothListFocus.checked?focusTuning.settings:null;
  const duration=listKind?(options?.ranking??0):undefined;
  if(terrain3d.active)terrain3d.centerOn(c,duration,options);else centerCell(c,duration,options);
 }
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
 function miniReference(){
  const parent=miniHost.parentElement,rect=parent.getBoundingClientRect();
  return {left:rect.left+parent.clientLeft,top:rect.top+parent.clientTop};
 }
 function miniLayout(){
  if(!state.data||!$('minimap').checked)return null;
  const r=navigationRendering(),options={compact,minimized:miniState.minimized,width:miniState.width};
  const rect=canvas.getBoundingClientRect(),scale=Math.min(rect.width/W,rect.height/H);if(!scale)return null;
  const left=rect.left+(rect.width-W*scale)/2,top=rect.top+(rect.height-H*scale)/2;
  options.screenScale=scale;
  const anchor=miniReference(),position=miniState.position;
  if(position){
   const size=minimap.layout(r,area,options);
   const clientX=Math.max(0,Math.min(document.documentElement.clientWidth-size.w*scale,anchor.left+position.right-size.w*scale));
   const clientY=anchor.top+position.y;
   options.floating={x:(clientX-left)/scale,y:(clientY-top)/scale};
  }
  const m=minimap.layout(r,area,options);
  m.css={x:left+m.x*scale-anchor.left,y:top+m.y*scale-anchor.top,scale};
  if(m.image){m.image.worldX=r.offsetX||0;m.image.worldY=r.offsetY||0;}return m;
 }
 // An in-progress box owns the main-map coordinates under the floating navigator.
 function minimapHits(p,m=miniLayout()){return !!m&&!simulation?.trackingBox&&minimap.hits(m,p);}
 function setMinimap(enabled){$('minimap').checked=enabled;for(const id of ['minimapToggle','webNavigator'])$(id)?.setAttribute('aria-pressed',String(enabled));if(enabled){miniState.position=null;miniState.minimized=false;}schedule();}
 function syncCanvasControls(m){
  const rect=canvas.getBoundingClientRect(),host=$('canvasHost'),hr=host.getBoundingClientRect();
  const scale=Math.min(rect.width/W,rect.height/H),x=rect.left-hr.left-host.clientLeft+(rect.width-W*scale)/2,y=rect.top-hr.top-host.clientTop+(rect.height-H*scale)/2;
  const key=JSON.stringify([x,y,scale,m?.w,m?.h,m?.minimized,m?.css.x,m?.css.y,m?.tab.w,m?.image?.w]);
  if(controlsKey===key)return;
  controlsKey=key;miniHost.hidden=!m;
  if(m){
   Object.assign(miniHost.style,{left:m.css.x+'px',top:m.css.y+'px',width:m.w*scale+'px',height:m.h*scale+'px'});
   Object.assign(miniTab.style,{width:m.tab.w*scale+'px',height:m.tab.h*scale+'px'});
   miniBody.hidden=m.minimized;
   if(m.image)Object.assign(miniBody.style,{width:m.image.w*scale+'px',height:m.image.h*scale+'px'});
   const action=_t(m.minimized?'还原小地图':'最小化小地图'),button=$('minimapMinimize');
   button.setAttribute('aria-label',action);button.title=action;button.textContent=m.minimized?'□':'−';
  }
  const spinner=$('mapBusy');if(spinner){
   Object.assign(spinner.style,{left:x+(area.x+area.w)*scale-12+'px',top:y+(area.y+area.h)*scale-12+'px'});
   spinner.style.setProperty('--map-busy-text-width',Math.max(0,area.w*scale-102)+'px');
  }
 }
 function miniPan(p,track=false){
  if(terrain3d.active){
   const im=miniLayout()?.image;if(!im)return;
   const c=terrainCellAt(im.worldX+(p.x-im.x)/im.scale,im.worldY+(p.y-im.y)/im.scale);
   if(c)terrain3d.centerOn(c);return;
  }
  navigationMotion();regions.leave();Object.assign(state,camera.drag({...minimap.pan(miniLayout(),p,area,state.scale,navigationRendering()),scale:state.scale},{track}));schedule();}
 function drawMinimap(dirty){
  const m=miniLayout();syncCanvasControls(m);if(!m?.image)return;
  const r=navigationRendering(),im=m.image,width=Math.ceil(im.w*pixelRatio),height=Math.ceil(im.h*pixelRatio);
  if(navigationCanvas.width!==width)navigationCanvas.width=width;if(navigationCanvas.height!==height)navigationCanvas.height=height;
  const ctx=navigationContext;if(ctx.reset)ctx.reset();else navigationCanvas.width=width;
  ctx.setTransform(width/im.w,0,0,height/im.h,-im.x*width/im.w,-im.y*height/im.h);
  ctx.save();
  // Stretch the existing overview while resizing. Repaint it at the final resolution on release.
  const reuse=miniDrag?.kind==='resize'&&miniArtwork;
  const mw=reuse?reuse.image.width:width,mh=reuse?reuse.image.height:height,style=[$('objects').checked,state.objectOpacity,r.offsetX,r.offsetY,r.width,r.height].join('|');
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
  const v=!terrain3d.active&&minimap.viewport(m,area,state,r);
  if(terrain3d.active&&terrainViewport){
   const [ox,oy]=state.data.rendering.origin;
   ctx.save();ctx.beginPath();ctx.rect(im.x,im.y,im.w,im.h);ctx.clip();ctx.beginPath();
   terrainViewport.forEach(({x,y,level},i)=>ctx[i?'lineTo':'moveTo'](im.x+(ox+30*(x-y)-im.worldX)*im.scale,im.y+(oy+15*(x+y-level)-im.worldY)*im.scale));
   ctx.closePath();ctx.fillStyle='rgba(255,255,255,.12)';ctx.fill();ctx.strokeStyle='#0b1720';ctx.lineWidth=4;ctx.stroke();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();ctx.restore();
  }
  if(v){ctx.fillStyle='rgba(255,255,255,.12)';ctx.fillRect(v.x,v.y,v.w,v.h);ctx.strokeStyle='#0b1720';ctx.lineWidth=4;ctx.strokeRect(v.x,v.y,v.w,v.h);ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.strokeRect(v.x,v.y,v.w,v.h);}
  const origin=terrain3d.active?terrainCenter:state.selected;
  if(origin&&!origin.virtual){ctx.beginPath();ctx.arc(im.x+(origin.px-(r.offsetX||0))*im.scale,im.y+(origin.py-(r.offsetY||0))*im.scale,3,0,Math.PI*2);ctx.fillStyle='#ffe18f';ctx.fill();ctx.strokeStyle='#332916';ctx.lineWidth=1;ctx.stroke();}
  if($('players').checked){
   const markerView={...im,x:im.x-(r.offsetX||0)*im.scale,y:im.y-(r.offsetY||0)*im.scale};
   const markers={radius:8,clip:m.markerClip||im,fit:true,focusPlayers:state.lastPlayer===null?[]:[state.lastPlayer]};
   const alpha=regions.overlayAlpha;
   ctx.save();
   if(alpha<1){ctx.globalAlpha=1-alpha;CratePlayerStarts.draw(ctx,state,markerView,markers);}
   if(alpha>0){ctx.globalAlpha=alpha;CratePlayerStarts.draw(ctx,state,markerView,{...markers,regionStyles:regions.playerStyles(true)});}
   ctx.restore();
  }
  ctx.restore();
 }
 let buffSkipLabels=null;
 function mapOptions({snapshotRegions=false}={}){
  const options={cameraRect:state.data?.rendering.cameraRect,scene:snapshotRegions?'all':state.sceneMode,filter:probabilityMode==='price'?'all':$('filter').value,palette:$('palette').value,paletteColors:CrateProbability.paletteSettings(),opacity:Number($('opacity').value)||0,threshold:minimumMultiplier(),navigation:!snapshotRegions&&!!state.navigating};
  options.ignoreImpassableBuff=$('ignoreImpassableBuff').checked;
  if($('ghostToggle').checked&&state.data&&!state.data.metadata.previewOnly)options.ghostKeys=CrateMapDetails.ghostKeys(state.data,display);
  options.absoluteFour=absoluteFourInView();options.relativeBasis=display?.metadata.multiplierBasis!=='absolute';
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
  if(snapshotRegions?layerOn('regionColorOverlay'):regions.overlayAlpha>0||regions.active){
   options.regionLayer=snapshotRegions?regions.snapshotLayer():regions.render;
   options.regionLabels=snapshotRegions?options.regionLayer.labels:regions.labels;
  }
  options.playerRegionStyles=regions.playerStyles(true);
  options.objectOpacity=state.objectOpacity;options.coordinateSpace=snapshotRegions?state.coordinateSpace?.snapshot():state.coordinateSpace;
  options.probabilityMode=probabilityMode;options.transfers=probabilityMode==='crate';
  options.healthMode=healthMode;
  options.showZeroPrices=showZeroPrices;
  options.unitRanks=$('unitRanks').checked&&options.objects&&options.scene!=='off';
  if(options.objects&&options.scene==='all'||options.unitRanks||probabilityMode==='price'||healthMode==='on'||healthMode==='auto'&&(snapshotRegions||terrain3d.active||annotationAPI?.labelsVisible(state.scale))){
   options.objectAnnotations=objectAnnotations();
   if(options.unitRanks)options.rankImages=annotationAPI.loadRankImages(options.objectAnnotations,schedule)?.images;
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
 function terrainDisplay(options){
  // The 2D Buff renderer delegates these flags to separate layers.
  options.heatmap=$('heatmap').checked;options.values=$('values').checked;options.pixelScale=screenScale();
  options.showFormationNumbers=$('showFormationNumbers').checked;options.formationNumbers=formation.draw;
  if(probabilityMode==='price'&&state.selected)options.selectedPriceCell=state.selected.x+','+state.selected.y;
  return {display,lookup:state.lookup,options,buff:buffField,units:buffs,mode:probabilityMode};
 }
 function drawMapFooter(options){
  const footer=state.data.metadata.previewOnly?null:CrateMapDetails.footer(state.data,ordinaryDisplay,display,probabilityMode,currentBuffRadius);
  const d=state.data;
  if(compact){
   legendControl?.hide(d.metadata.previewOnly?undefined:{compact:true});
   const info=$('mobileMapInfo');
   if(info){const c=state.selected;
    const value=(state.simulationPending?_t('概率待更新'):c?`(${c.x}, ${c.y}) · ${fixed(multiplier(c))}×`:'')+(state.incoming?_t` · ${state.incoming.sources.length} 个转入起点`:'');
    const lines=[value,footer?.origins,footer&&footer.base+' · '+footer.outcomes].filter(Boolean).join('\n');
    if(info.textContent!==lines)info.textContent=lines;}
   return;
  }
  const bottom=area.y+area.h,summaryY=(bottom+H)/2,hintY=bottom+37,right=W-26;
  if(d.metadata.previewOnly){legendControl?.hide();text(previewLabel(d.metadata),26,summaryY,'#f1cf88',20);$('thresholdInfo').textContent='';return;}
  const showScale=CrateDisplayModes.showsProbability(probabilityMode),legendX=26,legendY=bottom+6,legendWidth=560;
  const controlsX=showScale?legendX+legendWidth+14:legendX;
  if(showScale)legendControl?.render(ctx,{x:legendX,y:legendY,width:legendWidth,labelY:hintY,maximum:options.legendMaximum,absoluteFour:options.absoluteFour,relativeBasis:options.relativeBasis,baseMultiplier:options.baseMultiplier,palette:options.palette,paletteColors:options.paletteColors,difference:options.difference,format:v=>options.difference?CrateProbabilityPolicy.format(v,true):fixed(v)});else legendControl?.hide({x:controlsX,y:summaryY});
  const footerWidth=right-controlsX-footerFilters.offsetWidth-20;
  ctx.save();ctx.textBaseline='middle';
  text(footer.origins,right,summaryY-10,'#cbdbe6',15,'right',footerWidth);
  text(footer.base+' · '+footer.outcomes,right,summaryY+10,'#cbdbe6',15,'right',footerWidth);
  ctx.restore();
  const opacityText=_t('0% 不透明 · 100% 透明');if($('opacityInfo').textContent!==opacityText)$('opacityInfo').textContent=opacityText;
 }
 function draw(){
  measurements.sync();
  formation.sync();
  rightScroll?.render();
  syncDisplayControls();
  if(terrain3d.active){
   const options=mapOptions();refreshInspection({cell:null});terrain3d.refresh?.(terrainDisplay(options));
   ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0);
   ctx.fillStyle='#101c25';ctx.fillRect(0,0,W,H);
   syncDefaultMinimum();thresholdControl?.refresh();drawMapFooter(options);drawMinimap(state.artworkDirty);return;
  }
  const hover=mapHover();
  regions.refreshPointer(hover);
  simulation?.refreshPointer(hover);
  mapCursor?.refresh();
  regions.advanceOverlayFade();paletteTuning.refresh();drawRegionPreview();
  ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0);
  ctx.clearRect(0,0,W,H);ctx.fillStyle='#101c25';ctx.fillRect(0,0,W,H);if(!state.data){legendControl?.hide();const info=$('mobileMapInfo');if(info?.textContent)info.textContent='';return;}
  syncDefaultMinimum();thresholdControl?.refresh();
  if(!state.navigating&&!camera.active&&!state.drag)terrain3d.warmViewport?.();
  const artworkDirty=state.artworkDirty;
  try{
  refreshInspection(hover);
  if(cellRankings.priceActive||regions.priceRankingActive?.()){
   const prices=objectPrices();if(prices!==shownPrices){shownPrices=prices;cellRankings.refresh();regions.refreshPriceRanking?.();}
  }
  const options=mapOptions(),{colored}=drawMapLayers(options);
  drawMapFooter(options);
  state.visible=colored;
  const info=$('thresholdInfo'),thresholdText=_t`当前显示 ${colored} 格`;
  if(!info.firstChild)info.textContent=thresholdText;
  else if(info.firstChild.data!==thresholdText)info.firstChild.data=thresholdText;
  }catch(error){
   state.renderFailures=[...(state.renderFailures||[]).slice(-2),{at:Date.now(),map:state.data?.metadata.filename,scale:state.scale,view:probabilityMode,message:error.message,stack:error.stack}];throw error;
  }finally{
   drawMinimap(artworkDirty);
   if(simulation?.trackingBox&&!miniHost.hidden&&!miniBody.hidden)simulation.drawBoxPreview(navigationContext,state);
  }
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
  $('terrain3dOpen').disabled=platform?.terrain3d===false||!state.cells?.length;$('terrain3dOpen').title=_t('从视野中心进入 3D');
  ++selectionRevision;state.selected=null;state.incoming=null;state.outgoing=null;state.selectionBadge=null;
  hoverDetails=null;details.clear();terrain3d.select(null);
  if(probabilityMode==='buff')syncProbabilityToggle();
  schedule();
 }
 function select(c,point=null){
  if(c&&!c.virtual)c=state.lookup.get(c.x+','+c.y);
  if(!c||state.editMode&&!terrain3d.active)return;
  rememberPlayer(c);
  state.selected=c;
  state.selectedObjectPoint=point?{x:(point.x-state.x)/state.scale-c.px,y:(point.y-state.y)/state.scale-c.py}:null;
  regions.viewCellSelected();
  if(probabilityMode==='buff')syncProbabilityToggle();
  $('terrain3dOpen').disabled=platform?.terrain3d===false;$('terrain3dOpen').title=_t('从视野中心进入 3D');if(!c.virtual)terrain3d.select(c);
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
  if(state.drag&&state.drag.mode!=='region')return {client:null,point:null,cell:null};
  const client=state.data&&canvasHoverClient(),p=client&&pointer(client),mini=p&&miniLayout();
  const overMini=p&&minimapHits(p,mini);
  if(!state.drag&&client){
   const cursor=overMini?'default':'var(--map-default-cursor, crosshair)';
   if(canvas.style.cursor!==cursor)canvas.style.cursor=cursor;
  }
  if(!p||overMini||!minimap.contains(area,p)||state.drag&&state.drag.mode!=='region')return {client:null,point:null,cell:null};
  let cell;
  return {client,point:p,get cell(){return cell===undefined?(cell=pick(p)):cell;}};
 }
 function refreshInspection(sample){
  if(!state.data)return;
  const placement=!$('placementRegionDetails').hidden,hover=!terrain3d.active&&state.editMode&&!$('cellAside').hidden;
  if(!hover&&hoverDetails){
   hoverDetails=null;
   if(state.selected)details.cell(state.selected,state.data,display);else details.clear();
  }
  if(!hover&&!placement)return;
  const c=sample.cell;
  if(placement){
   if(terrain3d.active)regions.renderPlacement(null,null,null,null);
   else regions.renderPlacement(c,simulation?.lastPlacement,simulation?.clipboardContext);
  }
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
 function hideDisabledHint(){if(hintScrollFrame!==null){cancelAnimationFrame(hintScrollFrame);hintScrollFrame=null;}if(hintedControl){const ids=(hintedControl.getAttribute('aria-describedby')||'').split(/\s+/).filter(id=>id&&id!==disabledHint.id);if(ids.length)hintedControl.setAttribute('aria-describedby',ids.join(' '));else hintedControl.removeAttribute('aria-describedby');}hintedControl=null;if(!disabledHint.hidden)disabledHint.hidden=true;}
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
  const p=pointer(e),m=miniLayout();if(m&&minimap.hits(m,p))return;
  // Ctrl+wheel keeps resizing the brush that was active before Ctrl, or zooms
  // when that tool has no brush. Release the borrowed demolition tool first.
  if(e.ctrlKey&&!e.altKey&&!e.shiftKey&&state.borrowedTool?.key==='Control'){
   state.ctrlResizing=true;endBorrowedTool();
  }
  const controller=state.editMode==='place'?simulation:state.editMode==='region'?regions:null;
  if(e.ctrlKey&&!e.shiftKey&&!measurements.ownsModifiers&&!state.busy&&controller?.canAdjustSize){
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
  if(click&&boxReturn&&mapHit(pointer(event))){
   const before=boxReturn;boxReturn=null;$('simulationTool').value=before.tool;
   setEditMode(before.mode,true);before.restoreAside();return;
  }
  if(click&&mapHit(pointer(event))){if(wasEditing)chooseEditMode(null);else if(state.selected)deselect();}
 },onMove:()=>{navigationMotion();regions.leave();schedule();},schedule});
 // Only releases handled as normal cell picks can form a double-click.
 const mapClicks=CrateMapNavigation.doubleClickTracker();
 canvas.parentElement.addEventListener('pointerdown',e=>{if(e.target===canvas)mapClicks.begin();},true);
 canvas.addEventListener('blur',()=>mapClicks.clear());
 canvas.addEventListener('pointerdown',blockedEditNotice,true);
 canvas.addEventListener('pointerdown',e=>{
  if(e.pointerType==='touch'&&state.data){
   e.preventDefault();touches.set(e.pointerId,pointer(e));canvas.setPointerCapture(e.pointerId);
   if(touches.size>=2){startPinch();return;}if(touchSuppressed)return;
  }
  if(!state.data||state.drag||(e.button!==0&&e.button!==2))return;const p=pointer(e),m=miniLayout();let mode='map';
  if(minimapHits(p,m)||!minimap.contains(area,p))return;
  if(e.button===2||e.pointerType==='touch'&&state.touchNavigationOnly&&state.editMode)mode='pan';
  else if(regions.active)mode=!e.altKey&&regions.down(p,e)?'region':'pan';
  camera.stop();state.drag={...p,pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY,startX:state.x,startY:state.y,moved:false,mode};
  if(e.button===2)e.preventDefault();if(['map','pan'].includes(mode))camera.beginDrag();if(mode==='pan')canvas.style.cursor='grabbing';canvas.setPointerCapture(e.pointerId);
 });
 canvas.addEventListener('pointermove',e=>{
  if(e.pointerType==='touch'&&touches.has(e.pointerId)){
   touches.set(e.pointerId,pointer(e));
   if(touchGesture){const p=touchPair();if(p){const scale=camera.zoom(touchGesture.scale*p.distance/touchGesture.distance);navigationMotion(400);Object.assign(state,camera.drag({scale,x:p.x-touchGesture.mapX*scale,y:p.y-touchGesture.mapY*scale}));schedule();}return;}
   if(touchSuppressed)return;
  }
  const p=pointer(e),d=state.drag,m=miniLayout();if(d&&d.pointerId!==e.pointerId)return;
  if(!d){const overMini=minimapHits(p,m);if(overMini)regions.leave();else regions.move(p,false,e);canvas.style.cursor=overMini?'default':'var(--map-default-cursor, crosshair)';return;}
  if(d.mode==='region'){regions.move(p,!!m&&minimap.hits(m,p),e);return;}
  if(Math.hypot(e.clientX-d.clientX,e.clientY-d.clientY)>4)d.moved=true;
  if(d.moved&&(d.mode==='map'||d.mode==='pan')){navigationMotion();regions.leave();Object.assign(state,camera.drag({x:d.startX+p.x-d.x,y:d.startY+p.y-d.y,scale:state.scale},{track:true}));schedule();}
 });
 canvas.addEventListener('pointerup',e=>{
  let centerPick=null;
  touches.delete(e.pointerId);
  if(e.pointerType==='touch'&&touchSuppressed){touchGesture=null;if(!touches.size)touchSuppressed=false;state.drag=null;camera.settle();if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);return;}
  const d=state.drag;if(d&&d.pointerId!==e.pointerId)return;
  if(d?.mode==='region'){
   const p=pointer(e),m=miniLayout();regions.move(p,!!m&&minimap.hits(m,p),e);regions.up();
  }else if(e.button===0&&d?.mode==='map'&&!d.moved&&Math.hypot(e.clientX-d.clientX,e.clientY-d.clientY)<=4){
   const p=pointer(e),c=pick(p);
   if(c){
    if(!state.editMode&&mapClicks.pick(c,e,focusTuning.settings.doubleInterval,state.baseUrl))centerPick=c;
    if(c!==state.selected)select(c,p);else if(!centerPick)deselect();
   }
  }
  state.drag=null;
  if(centerPick)centerCell(centerPick,focusTuning.settings.doubleClick);
  else if(d?.moved&&['map','pan'].includes(d.mode))camera.releaseDrag();
  else camera.settle();
  canvas.style.cursor='var(--map-default-cursor, crosshair)';
  if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
 });
 canvas.addEventListener('pointercancel',()=>{touches.clear();touchGesture=null;touchSuppressed=false;regions.cancel();state.drag=null;camera.settle();canvas.style.cursor='var(--map-default-cursor, crosshair)';});
 // Pointerup has already committed the stroke and cleared drag. Its normal
 // capture release must not cancel a cooperative fill still being calculated.
  canvas.addEventListener('lostpointercapture',()=>{if(state.drag||regions.dragging){regions.cancel();camera.settle();}state.drag=null;});
 canvas.addEventListener('pointerleave',()=>regions.leave());
 window.addEventListener('blur',()=>{hoverSuspended=true;mapClicks.clear();camera.stop();stopNavigation();state.drag=null;touches.clear();touchGesture=null;touchSuppressed=false;schedule();});
 window.addEventListener('focus',()=>{hoverSuspended=false;schedule();});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)camera.stop();schedule();});
 function focusMainMap(){(terrain3d.active?$('terrain3dCanvas'):canvas).focus({preventScroll:true});}
 function positionMini(right,top){
  const ref=miniReference();miniState.position={right:right-ref.left,y:top-ref.top};scheduleNavigator();
 }
 miniHost.addEventListener('pointerdown',e=>{
  if(e.button!==0||miniDrag)return;
  const m=miniLayout(),corner=e.target.closest('[data-corner]')?.dataset.corner;
  const tab=e.target.closest('.map-minimap-tab');
  if(!m||tab&&e.target.closest('button')&&!e.target.closest('#minimapMove'))return;
  const kind=corner?'resize':tab?'move':'pan';
  const box=miniHost.getBoundingClientRect(),body=miniBody.getBoundingClientRect();
  miniDrag={id:e.pointerId,kind,corner,box,body,scale:m.css.scale,x:e.clientX,y:e.clientY};
  miniHost.setPointerCapture(e.pointerId);e.preventDefault();focusMainMap();
  miniHost.dataset.drag=kind;
  if(kind==='resize')miniHost.style.cursor=getComputedStyle(e.target).cursor;
  if(kind==='pan'){miniPan(pointer(e));if(!terrain3d.active)camera.beginDrag();}
 });
 miniHost.addEventListener('pointermove',e=>{
  const d=miniDrag;if(!d||d.id!==e.pointerId)return;
  const dx=e.clientX-d.x,dy=e.clientY-d.y;
  if(d.kind==='move'){
   const right=Math.max(d.box.width,Math.min(document.documentElement.clientWidth,d.box.right+dx));
   const top=Math.max(-scrollY,Math.min(document.documentElement.scrollHeight-scrollY-d.box.height,d.box.top+dy));
   positionMini(right,top);
  }else if(d.kind==='resize'){
   const west=d.corner.endsWith('w'),north=d.corner.startsWith('n'),ratio=d.body.height/d.body.width;
   const change=((west?-dx:dx)+(north?-dy:dy)*ratio)/(1+ratio*ratio);
   const m=miniLayout(),w=Math.min(m.maxWidth,Math.max(m.minWidth,(d.body.width+change)/d.scale));
   miniState.width=w;
   const right=west?d.body.right:d.body.left+w*d.scale;
   const top=north?d.body.bottom-(w*ratio+m.tab.h)*d.scale:d.box.top;
   positionMini(right,top);
  }else miniPan(pointer(e),true);
 });
 miniHost.addEventListener('lostpointercapture',e=>{
  if(!miniDrag||e.pointerId!==miniDrag.id)return;
  if(miniDrag.kind==='pan'&&!terrain3d.active)camera.releaseDrag();
  miniDrag=null;delete miniHost.dataset.drag;miniHost.style.cursor='';scheduleNavigator();
 });
 $('minimapToggle').onclick=()=>{setMinimap(!$('minimap').checked);focusMainMap();};
 $('minimapMinimize').onclick=()=>{miniState.minimized=!miniState.minimized;schedule();focusMainMap();};
 $('minimapMove').onclick=focusMainMap;
 $('minimapClose').onclick=()=>{setMinimap(false);focusMainMap();};
 $('minimap').addEventListener('change',()=>setMinimap($('minimap').checked));
 const inputFocus=target=>target?.closest?.('input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]),textarea,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="spinbutton"],[role="slider"]');
 const activatesImportControl=e=>(e.key==='Enter'||e.key===' ')&&e.target.closest?.('#dropzone button,#mapFile');
 const viewInputFocus=target=>{const field=target?.closest?.('input,textarea,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="spinbutton"]');return field&&!(field.tagName==='INPUT'&&['checkbox','radio','button','submit','reset','range','color','file','image'].includes(field.type));};
 const mapSlider='input[type="range"],#mapLegendControl';let sliderPointer=null;
 function finishSlider(){if(state.data&&!state.busy&&!document.querySelector('dialog[open]'))focusMainMap();}
 // A completed map command hands input back to the active canvas. An open
 // picker, an editable field or a keyboard user just tabbing through controls owns its focus.
 const commandAreas='#editTools,.map-header,#mapAside,#legendFilters,#mapDisplaySettings,#regionSummary,#terrain3dRelations';
 const commandControls='button,select,summary,input[type=checkbox],input[type=radio],input[type=color]';
 const commandMenus='.simulation-picker,.region-picker,#simulationFilter,#legendFilters details,.region-column-picker';
 const supportsOpenSelect=CSS.supports('selector(select:open)');
 const openDialogSelector=CSS.supports('selector(:popover-open)')?'dialog[open],:popover-open':'dialog[open]';
 const commandCompletions=new WeakMap();
 let sizeToolbarMode=null,activatedSelect=null;
 function menuOpen(menu){return menu&&(menu.open||menu.querySelector('[aria-expanded="true"]'));}
 function completeMapCommand(control,event){
  if(!state.data||!control.closest(commandAreas))return;
  const menu=control.closest(commandMenus),toolbar=control.closest('#simulationPanel,#regionToolbar');
  function finish(){
   const focused=document.activeElement;
   if(menuOpen(menu)||document.querySelector(openDialogSelector)||
      (supportsOpenSelect&&control.matches('select:open')))return;
   if(focused===control||focused===document.body||menu?.contains(focused)){
    sizeToolbarMode=toolbar?(toolbar.id==='simulationPanel'?'place':'region'):null;
    focusMainMap();
   }
  }
  // Finish in the same event after the local handlers, before the next key.
  // Native default actions and menus that stop propagation finish after dispatch.
  if(event&&!control.matches('summary,select'))commandCompletions.set(event,finish);
  setTimeout(finish);
 }
 document.addEventListener('pointerdown',e=>{sizeToolbarMode=null;activatedSelect=e.target.closest?.('select')||null;},true);
 function activateMapCommand(e){
  const control=e.target.closest?.('select')||e.target.closest?.(commandControls);
  if(!control||!e.isTrusted||control.matches(':disabled,input[type=color]')||control.matches('select')&&!supportsOpenSelect)return;
  completeMapCommand(control,e);
 }
 document.addEventListener('click',activateMapCommand,true);
 document.addEventListener('contextmenu',activateMapCommand,true);
 for(const type of ['click','contextmenu'])window.addEventListener(type,e=>commandCompletions.get(e)?.());
 document.addEventListener('change',e=>{
  const control=e.target;
  if(control===document.activeElement&&(control===activatedSelect||control.matches?.('input[type=color]')))completeMapCommand(control);
 },true);
 window.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  const control=e.target,menu=control.closest?.(commandMenus);
  if(e.key==='Escape'&&menuOpen(menu))completeMapCommand(control);
  const select=control.matches?.('select');
  if(select&&(['Enter',' ','F4'].includes(e.key)||e.altKey&&e.key==='ArrowDown'))activatedSelect=control;
  if(e.key==='Enter'&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&!menu&&
     (select&&supportsOpenSelect||control.matches?.('input[type=text],input:not([type]),input[type=number]')&&control.validity.valid))completeMapCommand(control);
  if(e.key==='Tab'){sizeToolbarMode=null;activatedSelect=null;}
 },true);
 document.addEventListener('close',e=>{
  if(!e.target.closest?.(commandAreas)&&e.target.id!=='teamMenuDialog')return;
  const trigger=document.activeElement;
  if(trigger?.matches(commandControls))completeMapCommand(trigger);
 },true);
 document.addEventListener('pointerdown',e=>{const control=e.target.closest?.(mapSlider);sliderPointer=e.button===0&&control&&!control.disabled&&control.getAttribute('aria-disabled')!=='true'?{id:e.pointerId,control}:null;},true);
 document.addEventListener('pointerup',e=>{if(e.pointerId===sliderPointer?.id){sliderPointer=null;finishSlider();}});
 document.addEventListener('pointercancel',()=>{sliderPointer=null;},true);
 document.addEventListener('click',e=>{if(e.detail>0&&e.target.closest?.(mapSlider))finishSlider();});
 function listKey(e){
  if(e.isComposing||e.ctrlKey||e.metaKey||e.altKey||document.querySelector('dialog[open]')||state.busy||inputFocus(e.target))return;
  const onMap=e.target===canvas||e.target===$('terrain3dCanvas'),key=e.key.toLowerCase();
  if(e.target===canvas&&(measurements.engaged||state.editMode&&(key==='n'||key==='m')))return;
  if(key==='enter'&&!onMap&&!e.target.closest('button[data-key]'))return;
  const direction=key==='enter'?(e.shiftKey?-1:1):e.shiftKey?0:key==='m'||key==='p'?-1:key==='n'?1:0;
  if(direction&&details.step(direction,!onMap)){e.preventDefault();e.stopImmediatePropagation();}
 }
 canvas.addEventListener('keydown',listKey,true);
 $('terrain3dCanvas').addEventListener('keydown',listKey,true);
 $('coordinateLists').addEventListener('keydown',listKey);
 function keyboardEnabled(target=document.activeElement){
  return !terrain3d.active&&target===canvas&&!!state.data&&!state.busy&&!state.drag&&!regions.dragging&&!simulation?.dragging&&!document.querySelector('dialog[open]')&&!document.hidden;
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
  if(!canvasChanged){if(terrain3d.active)alignTerrainStage();positionMapSwitch();schedule();return;}
  rightScroll?.cancel();
  const center=state.data?{x:(area.x+area.w/2-state.x)/state.scale,y:(area.y+area.h/2-state.y)/state.scale}:null;
  let fitted;
  if(layoutChanged&&center){
   const visible=visibleFrameBounds();
   const atOpeningView=visible&&Math.abs(state.scale/fitScale(visible)-1)<.01
    &&Math.hypot(center.x-visible.x-visible.w/2,center.y-visible.y-visible.h/2)*state.scale<1;
   const bounds=atOpeningView?visible:frameBounds();
   if(Math.abs(state.scale/fitScale(bounds)-1)<.01)fitted=bounds;
  }
  W=nextW;H=nextH;compact=nextCompact;pixelRatio=ratio;
  canvas.width=Math.round(W*ratio);canvas.height=Math.round(H*ratio);
  Object.assign(area,{x:0,y:compact?8:3,w:W,h:compact?H-16:878});controlsKey='';
  if(center){
   // A fitted overview follows the new viewport. Deliberately zoomed views keep
   // their scale and center when rotating or opening/closing full-screen view.
   if(fitted)state.scale=fitScale(fitted);
   state.x=area.x+area.w/2-center.x*state.scale;state.y=area.y+area.h/2-center.y*state.scale;
   camera.clamp(fitted);
  }
  if(terrain3d.active)alignTerrainStage();positionMapSwitch();schedule();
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
 for(const id of ['heatmap','palette','filter','markers','blocked','objects','coords','values','colorText','baselineLayer','baselineValues','zeroLayer','zeroValues','grid','players','unitRanks'])$(id).addEventListener('change',schedule);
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
 const footerThreshold=$('legendThreshold');
 CrateNumericInput.bind(footerThreshold,{get:minimumMultiplier,set:value=>thresholdControl.set(value),valid:value=>value>=0});
 const syncFooterThreshold=()=>{if(document.activeElement!==footerThreshold)footerThreshold.value=String(minimumMultiplier());};
 thresholdControl=CrateThresholdScale.create({range:$('thresholdRange'),input:$('threshold'),onChange:()=>{usingDefaultMinimum=false;syncFooterThreshold();terrain3d.refresh?.();schedule();},onError:error=>message(error.message,true),getSource:()=>{
  if(!state.data||state.data.metadata.previewOnly)return null;const absolute=!!display?.difference,baseMultiplier=displayBaseMultiplier();
  if(probabilityMode==='buff'){const source=buffField.rankingSource();return source.data===state.data?{kind:'buff',identity:source.values,revision:source.revision,pending:source.pending,absolute,baseMultiplier,displayed:visibleMagnitude,values:()=>source.values}:null;}
  if(probabilityMode==='units'){const source=buffs.thresholdSource;return source.data===state.data?{kind:'units',identity:source.values,revision:source.revision,pending:source.pending,absolute,baseMultiplier,displayed:visibleMagnitude,values:function*(){for(const entry of source.values)yield entry.value;}}:null;}
  const current=display,data=state.data;return {kind:'crate',identity:current,absolute,baseMultiplier,displayed:visibleMagnitude,values:function*(){for(const cell of data.cells)yield current.get(cell).multiplier;}};
 }});
 legendControl=CrateMapLegend.create({canvas,host:$('canvasHost'),filters:footerFilters,getViewport:()=>({width:W,height:H}),getValue:minimumMultiplier,setValue:thresholdControl.setFromSlider,getDisabled:()=>state.busy||!state.data||!!state.data.metadata.previewOnly||!CrateDisplayModes.showsProbability(probabilityMode)||compact,schedule,label:_t('最低显示倍率（图例）'),hint:_t('点击或拖动调整最低显示倍率，靠近零或基础倍率时吸附')});
 const previewHost=$('canvasHost'),fullscreenButton=$('fullscreen'),fullscreenIcon=fullscreenButton.querySelector('path');
 function syncFullscreenButton(){
  const active=previewHost.classList.contains('preview'),label=_t(active?'退出全屏':'全屏预览');
  wideButton.disabled=active;
  fullscreenButton.title=label;fullscreenButton.setAttribute('aria-label',label);fullscreenButton.setAttribute('aria-pressed',String(active));
  fullscreenIcon.setAttribute('d',active?'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5':'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5');
 }
 async function openPreview(){
  previewHost.append(miniHost);previewHost.classList.add('preview');document.body.classList.add('preview-open');syncFullscreenButton();schedule();
  if(window.CrateToyHost?.beginPreview())return;
  try{await previewHost.requestFullscreen();if(!previewHost.classList.contains('preview')&&document.fullscreenElement===previewHost)await document.exitFullscreen();}catch{}
  schedule();
 }
 function closePreview(){
  window.CrateToyHost?.endPreview();
  if(miniHost.parentElement===previewHost)$('mapViews').append(miniHost);previewHost.classList.remove('preview');document.body.classList.remove('preview-open');syncFullscreenButton();
  if(document.fullscreenElement===previewHost)document.exitFullscreen().catch(()=>{});else syncAsideHeight();schedule();
  queueWideResize();
 }
 const wideButton=$('wideView'),mapViews=$('mapViews'),mapSurface=$('map2dSurface');
 let anchorViewport=null,wideResizeFrame=0;
 function anchorWideMap(bottom){
  const surfaceTop=mapSurface.getBoundingClientRect().top+window.scrollY;
  mapSurface.style.setProperty('--wide-map-span',(bottom-surfaceTop)+'px');
  anchorViewport={width:innerWidth,height:innerHeight};
 }
 let wideScrollTail=null,retainedWideTop=0;
 const trimWideScrollTail=()=>{if(wideScrollTail)sizeWideScrollTail(Math.min(retainedWideTop,window.scrollY));};
 const wideContentSize=new ResizeObserver(trimWideScrollTail);
 function sizeWideScrollTail(top){
  const page=document.scrollingElement;
  if(!wideScrollTail){
   if(top<=page.scrollHeight-page.clientHeight)return;
   // The stacked mobile sidebar can disappear below the map as well as the
   // toolbar above it. Keep just enough room for the old document offset.
   wideScrollTail=document.createElement('div');
   wideScrollTail.setAttribute('aria-hidden','true');wideScrollTail.style.overflowAnchor='none';
   document.body.append(wideScrollTail);
   wideContentSize.observe(document.querySelector('main'));
  }
  const contentEnd=wideScrollTail.getBoundingClientRect().top+window.scrollY+parseFloat(getComputedStyle(document.body).paddingBottom);
  retainedWideTop=top;
  const gap=top+page.clientHeight-contentEnd;
  if(top>0&&gap>0)wideScrollTail.style.height=gap+'px';
  else{wideScrollTail.remove();wideScrollTail=null;wideContentSize.disconnect();}
 }
 window.addEventListener('scroll',trimWideScrollTail,{passive:true});
 function queueWideResize(){
  if(wideResizeFrame)return;
  wideResizeFrame=requestAnimationFrame(()=>{
   wideResizeFrame=0;
   if(anchorViewport&&!previewHost.classList.contains('preview')&&document.fullscreenElement!==previewHost&&
      (anchorViewport.width!==innerWidth||anchorViewport.height!==innerHeight)){
    const left=window.scrollX,top=window.scrollY;
    // Sample the normal layout at the new size, including wrapped toolbar rows.
    // Restore wide layout in the same frame, before painting or resizing canvases.
    mapViews.classList.remove('wide-view');
    const bottom=canvasHost.getBoundingClientRect().bottom+window.scrollY;
    mapViews.classList.add('wide-view');
    anchorWideMap(bottom);
    sizeWideScrollTail(top);
    window.scrollTo({left,top,behavior:'instant'});
   }else trimWideScrollTail();
  });
 }
 window.addEventListener('resize',queueWideResize);
 wideButton.onclick=()=>{
  const frame=canvasHost.getBoundingClientRect(),left=window.scrollX,top=window.scrollY;
  const wide=mapViews.classList.toggle('wide-view');
  if(wide&&frame.height){
   anchorWideMap(frame.bottom+top);
  }else{
   anchorViewport=null;mapSurface.style.removeProperty('--wide-map-span');
  }
  wideButton.setAttribute('aria-pressed',String(wide));
  resizeViewport();syncAsideHeight();
  // The browser may have anchored the viewport to the moved header during
  // layout. Restore the document offset before paint, once per toggle.
  sizeWideScrollTail(top);
  window.scrollTo({left,top,behavior:'instant'});
 };
 window.addEventListener('crate:toy-exit-preview',()=>{if(previewHost.classList.contains('preview'))closePreview();});
 fullscreenButton.onclick=()=>previewHost.classList.contains('preview')?closePreview():openPreview();syncFullscreenButton();
 function objectPickerOwnsKey(e){return !!e.target.closest?.('#simulationChoices:not([hidden]),#simulationChoice[aria-expanded="true"]');}
 function teamPickerOwnsKey(e){
  if(e.target.closest?.('#teamMenuDialog'))return true;
  const select=e.target.closest?.('#regionAutoTeams select');
  return select&&(e.key!=='Escape'||supportsOpenSelect&&select.matches(':open'));
 }
 document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&previewHost.classList.contains('preview'))closePreview();});
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&previewHost.classList.contains('preview')&&!document.querySelector('dialog[open],:popover-open')&&!menuOpen(e.target.closest?.(commandMenus))&&!teamPickerOwnsKey(e)){
   e.preventDefault();e.stopPropagation();closePreview();
   (terrain3d.active?$('terrain3dCanvas'):canvas).focus({preventScroll:true});
  }
 },true);
 CrateMapExports.bind({syncControls:()=>simulation.sync(),getContext:()=>({state,display}),prepare:async()=>{
  if(probabilityMode==='buff'){buffField.refresh();await buffField.ready();}
  if($('unitRanks').checked&&$('objects').checked){
   if(!simulation.model&&CrateSimulationSession.supported(state.data?.metadata))await simulation.getSource();
   await annotationAPI.loadRankImages(objectAnnotations(),schedule)?.ready;
  }
 },mapOptions,message});
 let liveSlots=null,rangeFamily=null;
 function rangeUrls(){
  if(!rangeFamily)return [];
  return [...rangeFamily.stages.values(),...rangeFamily.prefetch.values()].map(p=>p.url).filter(Boolean);
 }
 function clearRanges(){
  rangeFamily?.prefetch.close();rangeFamily=null;platform?.retainRanges?.([]);
  holdResult?.refresh();
 }
 // Reclaim speculative range work when an actual foreground operation starts.
 window.CrateIdleWork.subscribe(blocked=>{
  if(blocked)rangeFamily?.prefetch.pause();else rangeFamily?.prefetch.schedule();
 });
 function rangeVisibility(){
  if(document.hidden)rangeFamily?.prefetch.pause();else rangeFamily?.prefetch.schedule();
 }
 document.addEventListener('visibilitychange',rangeVisibility);
 window.addEventListener('pagehide',()=>rangeFamily?.prefetch.pause());
 window.addEventListener('pageshow',rangeVisibility);
 function rangeRequest(base,index,background=false){
  return CrateLocalAPI.json('/api/maps/range',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({result:base.url,index,background,wait:!background})});
 }
 async function precomputeRange(base,index,signal){
  if(platform)return platform.prepareRange(base.url,index,signal);
  // Obtain the job ID even if cancellation races the POST, so the server can stop it.
  const job=await rangeRequest(base,index,true);
  const cancel=()=>{if(job.id)void CrateLocalAPI.json('/api/maps/range/cancel',{method:'POST',keepalive:true,
   headers:{'Content-Type':'application/json'},body:JSON.stringify({id:job.id})}).catch(()=>{});};
  if(signal.aborted){cancel();signal.throwIfAborted();}
  signal.addEventListener('abort',cancel,{once:true});
  try{return {url:await CrateLocalAPI.waitForMapJob(job,{signal,pollInterval:300}),bytes:0};}
  finally{signal.removeEventListener('abort',cancel);}
 }
 function createRangeFamily(base){
  const meta=base.data.metadata,stages=new Map([[meta.viewRangeIndex??0,base]]);
  globalThis.CrateCacheDebug?.track('ranges.stages',stages,4);
  // A search allocates up to 25 words per origin plus working copies of cells.
  const origins=(meta.size[2]+meta.size[3]-1)**2;
  const workingEstimate=100*origins+768*base.data.cells.length;
  const prefetch=CrateMapResults.createRangePrefetch({
   indices:()=>{
    if(workingEstimate>64*1024*1024)return [];
    const current=state.data?.metadata.viewRangeIndex??0,length=meta.viewRanges.length;
    // Prefer the next mission stage, then wrap around to earlier stages.
    return Array.from({length:length-1},(_,n)=>(current+n+1)%length);
   },
   available:i=>stages.has(i),availableSlots:()=>Math.max(1,4-stages.size),
   changed:()=>holdResult?.refresh(),prepare:(i,signal)=>precomputeRange(base,i,signal),
   idle:()=>{
    const heap=performance.memory;
    return !document.hidden&&!state.busy&&!state.drag&&!state.simulationPending&&!state.simulationWaiting&&
     !simulation?.computing&&!simulation?.dragging&&!regions.dragging&&!formation.running&&
     !globalThis.CrateLivePlatform?.busy&&
     !(heap&&(heap.usedJSHeapSize>heap.jsHeapSizeLimit*.7||heap.jsHeapSizeLimit-heap.usedJSHeapSize<2*workingEstimate));
   }
  });
  return {base,stages,views:new Map(),prefetch};
 }

 const holdResult=platform?null:CrateLocalAPI.retainViewer(()=>[state.prepared?.url,simulation?.baselineUrl,simulation?.editedUrl,...rangeUrls()]);
 async function loadResult(url,fromJob=false,{preserveView=false,prepared=null,keepSimulation=false,relighting=false,commitIf=()=>true}={}){
  const releaseIdle=window.CrateIdleWork.hold(),finishHold=holdResult?.(url);
  const finishSwitch=keepSimulation?null:beginMapSwitch(),paintSwitch=!keepSimulation&&state.data&&!document.hidden?new Promise(resolve=>{const timer=setTimeout(resolve,100);requestAnimationFrame(()=>{clearTimeout(timer);setTimeout(resolve,0);});}):null;
  try{
  stopNavigation();
  if(!keepSimulation&&!relighting){setEditMode(null);simulation?.beforeLoad();}
  const request=resultLoader.request(url,prepared,{onMetadata:keepSimulation||relighting?null:(url,data)=>simulation?.prewarm(url,data)});
  try{prepared=await request.ready;if(paintSwitch)await paintSwitch;}catch(error){if(!request.current())return false;if(!keepSimulation&&!relighting)simulation?.loadFailed();throw error;}
  if(!request.current()||!commitIf())return false;
  if(!keepSimulation)clearRanges();
  const {data,base,im,objectImage}=prepared;
  if(!keepSimulation&&!relighting){boxReturn=null;measurements.reset();editHistory.reset();radiusOverridden=false;setRadiusDefault(data.metadata.crateRadius,false);}
  if(relighting)simulation?.beforeLoad();
  url=prepared.url;
  if(terrain3d.active)syncFlatCamera();
  const previous=preserveView&&state.data?.metadata.sourceSha256===data.metadata.sourceSha256?{x:state.x,y:state.y,scale:state.scale,selected:state.selected?[state.selected.x,state.selected.y]:null,threshold:minimumMultiplier(),position:miniState.position,minimized:miniState.minimized,threeD:terrain3d.active,angles:terrain3d.angles}:null;
  liveSlots=null;state.artworkDirty=state.overlayDirty=null;
  camera.stop();regions.beforeLoad({preserveAuto:keepSimulation&&state.data?.metadata.sourceSha256===data.metadata.sourceSha256});state.objectImage=objectImage;$('objects').disabled=!objectImage;
  terrain3d.close();selectionKeyboard?.cancel();++selectionRevision;state.incoming=null;state.outgoing=null;state.prepared=prepared;
  if((state.data?.metadata.sourceSha256||state.data?.metadata.filename)!==(data.metadata.sourceSha256||data.metadata.filename))state.lastPlayer=null;
  probabilityPolicy.cancel();state.probabilityPolicyPublished='regular';state.openingPolicyConfig=null;
  $('cacheDebugToggle').hidden=false;
  terrainReportReady=true;state.data=data;state.baseUrl=base;state.image=im;state.selected=null;terrain2dSample=null;state.drag=null;miniState.position=null;state.lookup.clear();ordinaryDisplay=CrateProbabilityDisplay.map(data,ordinaryDisplay);display=regularMapDisplay(data);
  if(data.metadata.previewOnly&&CrateDisplayModes.showsProbability(probabilityMode))probabilityMode='off';
  const meta=data.metadata,title=_i18n?.mapName(meta)||meta.displayName||meta.filename;
  const rangeSelect=$('mapRange'),ranges=meta.viewRanges||[];
  $('mapRangeRow').hidden=ranges.length<2;
  rangeSelect.replaceChildren(...ranges.map(({rect,name},i)=>{
   const [x,y,w,h]=rect,label=i?(name||_t('任务范围')):_t('初始范围');
   return new Option(label+' · ('+x+', '+y+') · '+w+' × '+h,String(i));
  }));
  rangeSelect.value=String(meta.viewRangeIndex??0);
  lightingControl.checked=meta.useMapLighting!==false;
  const crateNotices=CrateGeneration.messages(meta.crateGeneration||meta.officialMap?.crateGeneration,_t);
  $('crateGenerationNotice').textContent=crateNotices.join('\n');$('crateGenerationNotice').hidden=!crateNotices.length;
  $('mapHeaderTitle').textContent=$('mapHeaderTitle').title=title;
  $('mapHeaderMetadata').textContent=`${meta.size[2]} × ${meta.size[3]} · ${meta.theater}`+(meta.previewOnly?' · '+previewLabel(meta):'');
  $('minimapToggle').setAttribute('aria-pressed',String($('minimap').checked));
  const[ox,oy]=data.rendering.origin;state.cells=[...data.cells].sort((a,b)=>(a.x+a.y)-(b.x+b.y)||a.x-b.x);
  terrainFloor=Infinity;terrainCeiling=-Infinity;
  for(const c of state.cells){terrainFloor=Math.min(terrainFloor,c.level);terrainCeiling=Math.max(terrainCeiling,c.level+2);c.px=30*(c.x-c.y)+ox;c.py=15*(c.x+c.y-c.level)+oy;state.lookup.set(`${c.x},${c.y}`,c);}
  $('terrain3dOpen').disabled=platform?.terrain3d===false||!state.cells.length;
  state.coordinateSpace=CrateMapCoordinates.create(data,state.lookup);
  terrain3d.sourceChanged?.();
  state.coordinateSpace?.configure(displayTuning.settings);
  if(!keepSimulation&&!relighting||!state.editMapSha)state.editMapSha=meta.rangeFamilySha256||meta.sourceSha256;
  regions.load({preserve:!!previous});
  $('workspace').hidden=false;$('loadedDisplayOptions').hidden=false;usingDefaultMinimum=!previous||usingDefaultMinimum;thresholdControl.set(usingDefaultMinimum?CrateProbabilityDisplay.round(absoluteFourInView()):previous.threshold,{syncInput:document.activeElement!==$('threshold'),notify:false});syncFooterThreshold();
  details.report(prepared,display,{busy:state.busy,lookup:state.lookup,onFocus:focus});
  syncProbabilityToggle();simulation?.sync();
  if(previous){
   Object.assign(state,{x:previous.x,y:previous.y,scale:previous.scale});miniState.position=previous.position;miniState.minimized=previous.minimized;
   camera.clamp();const c=previous.selected&&coordinateAt(...previous.selected);if(c)select(c);else deselect();schedule();
   if(previous.threeD)openTerrain(previous.angles);
  }else{resizeViewport();frame(visibleFrameBounds()||frameBounds());const c=state.lookup.get('99,105')||state.cells.find(c=>c.marked)||state.cells[Math.floor(state.cells.length/2)];select(c);}
  history.replaceState(null,'','maps.html?result='+encodeURIComponent(url));
  if(data.metadata.previewOnly||data.metadata.approximate||!state.busy||fromJob)message(CrateMapDetails.completion(data));
  window.CrateMapViewer={state,draw,focus,frame,loadResult,numerator,thresholdPass,display,probabilityPolicy,thresholdControl,legendControl,mapOptions,simulation,unitBuffs:buffs,buffExpectation:buffField,interaction,navigation:camera,navigationTuning,displayTuning,paletteTuning,selectionTuning,seaLand,get transferStatus(){return mapViewCache.transferStatus;},get regionRefresh(){return regions.refreshStatus;},get regionsActive(){return regions.active;},get area(){return area;},get viewport(){return {width:W,height:H,pixelRatio};}};
  if(!keepSimulation)platform?.mapCommitted?.(data.metadata);
  simulation?.load(prepared,keepSimulation,relighting);syncSeaLand();seaLand.refresh();syncConnectionInspection();
  if(!keepSimulation&&ranges.length>1&&!meta.simulationPlan){
   rangeFamily=createRangeFamily(prepared);rangeFamily.prefetch.schedule();
  }
  if(probabilityPolicy.mode!=='regular')void probabilityPolicy.refresh();else syncPolicyControls();
  // Restoring a report through its URL does not run an analysis job or call
  // setBusy(false). Every committed result must release the initial inert gate.
  syncModeAvailability();
  buffField.refresh();
  }finally{finishSwitch?.();finishHold?.();releaseIdle();}
 }
 function commitSimulationResult(url,next,valid=()=>true,artworkPlan){
  const data=state.data,r=data.rendering,n=next.rendering;
  if(!valid()||!data.metadata.liveComputed||data.probabilityRevision!==next.probabilityRevision||r.width!==n.width||r.height!==n.height||JSON.stringify(r.origin)!==JSON.stringify(n.origin)||JSON.stringify(r.cameraRect)!==JSON.stringify(n.cameraRect))return false;
  // The local raster pair is complete. Keep the live view, region geometry,
  // numerical field and camera; freeze just the checkpoint owned by history.
  data.rendering=n;
  const snapshot={...data,cells:data.cells.slice()},base=url.slice(0,url.lastIndexOf('/')+1);let sources=null;
  const prepared={url,data:snapshot,base,artworkPlan,terrainArt:next,im:state.image.snapshot?.()||state.image,objectImage:state.objectImage?.snapshot?.()||state.objectImage,
   getSources(){return sources||=(platform.readBinary(base+(next.precomputed?.search||'search.bin')).then(buffer=>CrateTransferOrigins.create(snapshot,buffer)).catch(error=>{sources=null;throw error;}));}};
  terrainReportReady=true;state.prepared=prepared;state.baseUrl=base;terrain3d.sourceChanged?.();
  details.update(prepared,display,{busy:state.busy,lookup:state.lookup,onFocus:focus});
  syncSeaLand();seaLand.refresh();history.replaceState(null,'','maps.html?result='+encodeURIComponent(url));schedule();return true;
 }
 async function applyProbability(snapshot,valid=()=>true,{terrainArt=null,terrainResult=null}={}){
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
  }else data={...previous,...snapshot,metadata:{...previous.metadata,...snapshot.metadata,sceneLighting:snapshot.metadata.sceneLighting},rendering:previous.rendering};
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
  const oldLighting=previous.metadata.sceneLighting,newLighting=data.metadata.sceneLighting;
  if(oldLighting!==newLighting){
   if(JSON.stringify(oldLighting??null)===JSON.stringify(newLighting??null))data.metadata={...data.metadata,sceneLighting:oldLighting};
   else{miniArtwork=null;mapViewCache.clear();}
  }
  terrainReportReady=!!(terrainArt||terrainResult);
  state.data=data;state.prepared={...state.prepared,data,terrainArt,terrainResult};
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
  terrain3d.sourceChanged?.();
  buffField.update(previous,cellChanges,{geometryStable:true});if(probabilityPolicy.mode!=='regular')void probabilityPolicy.refresh();schedule();return true;
 }

 function mapHit(p){return minimap.contains(area,p)&&!minimapHits(p);}
 simulation=CrateSimulationUI.create({pasteMeasurements:measurements.pasteLines,measurementsVisible:()=>measurementToggle.checked,measurementOwnsModifiers:()=>measurements.ownsModifiers,
  formation,onArtworkChanged:regions.artworkChanged,editHistory,applyProbability,commitResult:commitSimulationResult,onBlocked:reasons=>{const target=document.activeElement,box=target?.getBoundingClientRect?.(),point=target===canvas?simulation?.pointerClient:null;showEditNotice(point||{clientX:box?box.x+box.width/2:innerWidth/2,clientY:box?box.y+box.height/2:innerHeight/2},reasons.join("\n"));},getArea:()=>area,getRegionMembership:regions.membership,getTargetRegions:()=>regions.targetRegions,getActiveRegion:()=>regions.formationRegion,onFiltered:(point,name)=>showEditNotice(point,_t`仅处理「${name}」内的对象`,true),onRadiusRules:loadRadiusRules,getRegionCursor:regions.cursorInfo,hasRegionBrush:()=>regions.canAdjustSize,enterBox:()=>{
   boxReturn={mode:state.editMode,tool:$('simulationTool').value,layer:layerOn('regionColorOverlay'),restoreAside:regions.captureAside()};
   $('simulationTool').value='selectBox';setEditMode('place',true);
  },commitTool:()=>{boxReturn=null;},activateMode:(mode='place',commit=false)=>{boxReturn=null;if(commit)state.borrowedTool=null;setEditMode(mode);},onMoveEnd:()=>{if(!state.borrowedTool?.held)endBorrowedTool();},onPickerPreview:pickerPreview,onToolChange:syncAutoRegionLayer,onInteractionEnd:()=>camera.settle(),onInteraction:rememberPlayer,isRegionPicker:()=>regions.picking,finishRegionPicker:regions.finishPicking,sampleRegion:regions.sampleRegion,selectRegion:regions.selectSample,getState:()=>state,loadResult,setBusy,message,schedule,pick,pointer:canvasPoint,hit:mapHit});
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
 canvas.addEventListener('keydown',e=>{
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
  if(terrain3d.active)return;
  if(e.type==='keydown'&&e.target!==canvas)return;
  if(e.key==='Control'&&e.type==='keyup')state.ctrlResizing=false;
  // The two-button pan gesture can still be holding the physical left press.
  // Deliver it to its original tool before resolving the Control shortcut.
  if(e.key==='Control'&&e.type==='keydown'&&state.editMode==='place'&&$('simulationPlaceShape').value==='line')rightScroll?.flushPending();
  if(e.key==='Control'&&simulation.drawingLine){
   state.ctrlResizing=e.type==='keydown';e.preventDefault();e.stopImmediatePropagation();return;
  }
  if(measurements.key(e)){e.preventDefault();e.stopImmediatePropagation();return;}
  if(measurements.engaged)return;
  if(e.key.toLowerCase()==='t'&&(e.type==='keyup'||!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.shiftKey&&keyboardEnabled(e.target)&&!simulation.hasMoveTarget)){
   simulation.holdPicker(e.type==='keydown');e.preventDefault();e.stopImmediatePropagation();return;
  }
  // Ctrl chords act on the selection in the tool that owned focus before Ctrl.
  if(e.type==='keydown'&&e.ctrlKey&&state.borrowedTool?.key==='Control'&&!['Control','Alt','Shift'].includes(e.key))endBorrowedTool();
  if(e.type==='keydown'&&!e.isComposing&&keyboardEnabled(e.target)&&simulation.clipboardKey(e)){e.preventDefault();e.stopImmediatePropagation();return;}
  const previous=state.borrowedTool;
  if(!['Shift','Control','Alt'].includes(e.key)){
   if(e.type==='keydown'&&e.key!=='Escape'&&previous?.key==='Shift'&&!simulation.hasMoveTarget)endBorrowedTool();
   return;
  }
  if(previous)previous.held=previous.key==='Shift'?e.shiftKey:previous.key==='Alt'?e.altKey:e.ctrlKey;
  if(simulation.hasMoveTarget)return;
  const region=(previous?previous.mode:state.editMode)==='region';
  const key=e.shiftKey&&!region?'Shift':e.altKey?'Alt':e.ctrlKey&&!state.ctrlResizing?'Control':null;
  const tool=key==='Shift'?'move':key==='Control'?'normal':e.ctrlKey?'restore':'chrono';
  if(previous&&previous.key===key){
   if($('simulationTool').value!==tool){
    $('simulationTool').value=tool;simulation.sync();schedule();
   }
   return;
  }
  if(previous)endBorrowedTool();
  if(!key||e.repeat||e.metaKey||e.isComposing||!keyboardEnabled(e.target)||
     !simulation.considered||state.sceneMode!=='all'||$('simulationPlaceTab').disabled)return;
  state.borrowedTool={key,layer:layerOn('regionColorOverlay'),mode:state.editMode,tool:$('simulationTool').value,restoreAside:regions.captureAside(),held:true};
  $('simulationTool').value=tool;
  setEditMode('place',true);
 }
 canvas.addEventListener('blur',()=>{simulation.holdPicker(false);if(!simulation.hasMoveTarget)endBorrowedTool();});
 for(const event of ['keydown','keyup'])window.addEventListener(event,borrowedModifier,true);
 window.addEventListener('blur',endBorrowedTool);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)endBorrowedTool();});
 window.addEventListener('blur',()=>{state.ctrlResizing=false;});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)state.ctrlResizing=false;});
 document.addEventListener('keydown',e=>{
  if(e.isComposing||teamPickerOwnsKey(e)||objectPickerOwnsKey(e))return;
  if(activatesImportControl(e))return;
  if(e.key==='Control'&&!e.repeat)state.ctrlResizing=false;
  const dialog=document.querySelector('dialog[open]'),onTerrain=!dialog&&terrain3d.active&&($('terrain3dDialog').contains(e.target)||e.target.closest('.map-3d-command,#probabilityToggle,#terrain3dClose')),viewButton=!dialog?$('probabilityToggle'):null;
  if(!dialog&&e.target!==canvas&&!onTerrain){
   // Brush size is a local shortcut of the editing toolbar that owns focus.
   const toolbar=e.target.closest?.('#simulationPanel,#regionToolbar');
   if(toolbar&&!inputFocus(e.target)&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&['-','_','+','='].includes(e.key)){
    const controller=toolbar.id==='simulationPanel'?simulation:regions;
    if(controller.adjustSize(['-','_'].includes(e.key)?-1:1)){e.preventDefault();simulation.refreshCursor();}
   }
   return;
  }
  if((e.code==='Space'||e.key===' ')&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!viewInputFocus(e.target)&&viewButton&&!viewButton.disabled){
   e.preventDefault();e.stopImmediatePropagation();(onTerrain?$('terrain3dCanvas'):canvas).focus({preventScroll:true});if(!e.repeat){if(e.shiftKey)viewButton.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));else viewButton.click();}return;
  }
  if(!dialog&&e.key.toLowerCase()==='d'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!inputFocus(e.target)&&!$('probabilityPolicy').disabled){
   e.preventDefault();e.stopImmediatePropagation();if(!e.repeat){if(e.shiftKey)$('probabilityPolicy').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));else $('probabilityPolicy').click();}return;
  }
  if(dialog||terrain3d.active)return;
  if(e.key==='Escape'){
   if(simulation?.cancelBox()||simulation?.cancelMove()||state.borrowedTool?.held){e.preventDefault();e.stopImmediatePropagation();schedule();return;}
   e.preventDefault();e.stopImmediatePropagation();regions.cancel();regions.finishPicking();setEditMode(null);simulation.cancelInteraction();canvas.focus({preventScroll:true});closePreview();return;
  }
  const cycleKey=e.key.toLowerCase();
  if(['n','m','y'].includes(cycleKey)&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!inputFocus(e.target)&&!e.target.closest?.('select')&&state.data&&!state.busy&&!state.data.metadata.previewOnly){
   const controller=state.editMode==='place'?simulation:state.editMode==='region'?regions:null;
   if(controller&&!e.repeat&&controller.shortcut(cycleKey,cycleKey==='m'||cycleKey==='y'&&e.shiftKey?-1:1)){e.preventDefault();e.stopImmediatePropagation();canvas.focus({preventScroll:true});simulation.refreshCursor();return;}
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
   if(sizeToolbarMode===state.editMode&&controller?.adjustSize(delta)){simulation.refreshCursor();return;}
   zoom(delta>0?1.5:1/1.5);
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
 async function waitForMapSlot(signal){
  while(state.busy){
   signal.throwIfAborted();
   await new Promise((resolve,reject)=>{
    const ready=()=>{signal.removeEventListener('abort',abort);resolve();};
    const abort=()=>{mapAvailability.removeEventListener('ready',ready);reject(signal.reason);};
    mapAvailability.addEventListener('ready',ready,{once:true});
    signal.addEventListener('abort',abort,{once:true});
   });
  }
  signal.throwIfAborted();
 }
 async function analyze(file,official=null,sourceResult='',fileVersion=null,command=null){
  const controller=new AbortController(),signal=controller.signal,abort=()=>controller.abort();
  command?.signal.addEventListener('abort',abort,{once:true});
  let finishSwitch,switched=false;
  try{
   command?.signal.throwIfAborted();
   latestAnalysis?.abort();latestAnalysis=controller;
   while(state.busy)await waitForMapSlot(signal);
   signal.throwIfAborted();
   activeAnalysis=controller;finishSwitch=beginMapSwitch();resultLoader.invalidate();setBusy(true);
   // Stop the old editor's preview and exact job before requesting the new map.
   simulation?.beforeLoad();message('',true);message(_t('准备读取地图'));
   const interrupt=()=>{resultLoader.invalidate();platform?.cancel?.();};
   signal.addEventListener('abort',interrupt,{once:true});
   const commit=async url=>{signal.throwIfAborted();await loadResult(url,true,{commitIf:()=>!signal.aborted});signal.throwIfAborted();switched=true;};
   if(platform){
    if(file&&platform.upload){
     const version=fileVersion||(importVersion.choice==='auto'?(importVersion.suggest(file.name)||'yr'):importVersion.choice);importVersion.show(version);
     await commit(await platform.upload(file,version,true,status=>{message(status.progress>=80?_t('正在绘制地图…'):_t('正在分析地图…'));$('progress').value=status.progress;}));return;
    }
    if(!official)throw Error(_t('此地图版本不在当前预计算列表中。'));
    importVersion.show(official.version);
    message(_t('正在加载地图…'));
    await commit(await platform.official(official.id,official.version,true,official.sourceVersion,signal,command?.accepted));return;
   }
   const choice=official?.version||fileVersion||importVersion.choice,version=official?.version||await CrateResourceUI.resolve(choice,importVersion.suggest(file?.name)||'yr');signal.throwIfAborted();if(!version){const error=_t('请检查资源提示后重新开始分析。');message(error);return error;}importVersion.show(version);const endpoint=official?.local?'/api/maps/local/analyze?'+new URLSearchParams({id:official.id,catalog:official.catalog,version}):official?'/api/maps/official?'+new URLSearchParams({version,id:official.id,...(official.sourceVersion?{sourceVersion:official.sourceVersion}:{})}):file?'/api/maps/analyze?version='+version+'&filename='+encodeURIComponent(file.name):'/api/maps/heck?version='+version;
   const options=new URLSearchParams({minerals:'1',lighting:lightingControl.checked?'1':'0'});
   if(sourceResult)options.set('sourceResult',sourceResult);
   const job=await CrateLocalAPI.submitMapJob(endpoint+'&'+options,{method:'POST',priority:'high',headers:{'Content-Type':'application/octet-stream'},body:file||null},signal);
   await commit(await jobResult(job,signal,command?.accepted));
  }catch(e){if(signal.aborted)return;if(e.name==='AbortError')return _t('任务已取消');message(e.message,true);message(_t('分析未完成；之前的结果保留。'));return e.message;}
  finally{
   command?.signal.removeEventListener('abort',abort);
   if(latestAnalysis===controller)latestAnalysis=null;
   if(activeAnalysis===controller){
    activeAnalysis=null;if(!switched)simulation?.loadFailed();
    finishSwitch?.();setBusy(false);$('mapFile').value='';
   }
  }
 }
 const openPickedMap=(choice,command)=>analyze(null,choice,'',null,command);
 CrateOfficialMaps.create({onAnalyze:openPickedMap,...(platform?{loadCatalog:platform.catalog,precomputed:true}:{})});
 if(!platform&&globalThis.CrateLocalMaps)CrateLocalMaps.create({onAnalyze:openPickedMap});
 function rangeView(){
  if(terrain3d.active)syncFlatCamera();
  return {cx:(area.x+area.w/2-state.x)/state.scale,cy:(area.y+area.h/2-state.y)/state.scale,scale:state.scale,selected:state.selected&&[state.selected.x,state.selected.y]};
 }
 function publishRange(prepared,view){
  const before=state.selected,{data,im,objectImage}=prepared;
  ++mapSwitchRevision;
  const oldSource=simulation?.model?.source;
  // Commit active gestures against their original cells before changing the projection.
  simulation?.beforeLoad();regions.beforeLoad();
  probabilityPolicy.cancel();selectionKeyboard?.cancel();terrain3d.close();++selectionRevision;
  liveSlots=null;state.artworkDirty=state.overlayDirty=null;
  terrainReportReady=true;state.prepared=prepared;state.data=data;state.baseUrl=prepared.base;state.image=im;state.objectImage=objectImage;
  state.incoming=state.outgoing=state.selectionBadge=state.selected=null;hoverDetails=null;
  state.probabilityPolicyPublished='regular';state.openingPolicyConfig=null;
  // Terrain rows keep their initial draw order. The coordinate-space object reads this same lookup.
  for(const c of data.cells)state.lookup.set(c.x+','+c.y,c);
  state.cells=state.cells.map(c=>state.lookup.get(c.x+','+c.y));
  ordinaryDisplay=CrateProbabilityDisplay.map(data);display=regularMapDisplay(data);window.CrateMapViewer.display=display;
  regions.load({preserve:true,range:true});details.report(prepared,display,{busy:state.busy,lookup:state.lookup,onFocus:focus});
  $('mapRange').value=String(data.metadata.viewRangeIndex);
  history.replaceState(null,'','maps.html?result='+encodeURIComponent(prepared.url));
  platform?.mapCommitted?.(data.metadata);
  simulation?.load(prepared,false,false,{range:true,source:platform?null:oldSource,baseUrl:rangeFamily.base.url});
  syncProbabilityToggle();syncSeaLand();seaLand.refresh();buffs.refresh(0,true);buffField.refresh();cellRankings.refresh();
  if(probabilityPolicy.mode!=='regular')void probabilityPolicy.refresh();else syncPolicyControls();
  if(view){
   state.scale=view.scale;state.x=area.x+area.w/2-view.cx*state.scale;state.y=area.y+area.h/2-view.cy*state.scale;camera.clamp();
  }else frame();
  const selected=before&&state.lookup.get(before.x+','+before.y);
  const remembered=view?.selected&&state.lookup.get(view.selected.join(','));
  if(selected?.usable)select(selected);else if(remembered?.usable)select(remembered);else deselect();
  terrain3d.sourceChanged?.();
  message(CrateMapDetails.completion(data));schedule();
 }
 $('mapRange').onchange=async()=>{
  const control=$('mapRange'),meta=state.data?.metadata,index=Number(control.value);
  if(!meta?.viewRanges?.[index]||state.busy||index===meta.viewRangeIndex){control.value=String(meta?.viewRangeIndex??0);return;}
  const current=simulation?.baselinePrepared||state.prepared;
  if(!rangeFamily)rangeFamily=createRangeFamily(current);
  const family=rangeFamily,base=family.base,ticket=mapSwitchRevision,view=rangeView();
  const forecast=family.prefetch.take(index);
  family.views.set(meta.viewRangeIndex??0,view);
  const oldBounds=frameBounds(),zoomed=view.scale>Math.min(area.w/oldBounds.w,area.h/oldBounds.h)*1.01;
  control.disabled=true;setBusy(true);message(_t('正在切换地图范围…'));
  let release;
  try{
   let prepared=family.stages.get(index);
   if(!prepared){
    const cached=await forecast;
    if(family!==rangeFamily||ticket!==mapSwitchRevision)return;
    const load=async entry=>{
     const url=platform?await platform.viewRange(base.url,index,entry):
      entry?.url||await CrateLocalAPI.waitForMapJob(await rangeRequest(base,index),{pollInterval:100});
     if(family!==rangeFamily||ticket!==mapSwitchRevision)return null;
     release?.();release=holdResult?.(url);
     return readResult(url,{rangeBase:base});
    };
    try{prepared=await load(cached);}
    catch(error){
     if(!cached||family!==rangeFamily||ticket!==mapSwitchRevision)throw error;
     prepared=await load(null);
    }
   }
   if(family!==rangeFamily||ticket!==mapSwitchRevision)return;
   family.stages.delete(index);family.stages.set(index,prepared);
   // Keep the shared reference plus the three most recently displayed projections.
   while(family.stages.size>4){const oldest=[...family.stages].find(([,p])=>p!==base);globalThis.CrateCacheDebug?.evict('ranges.stages');family.stages.delete(oldest[0]);}
   family.prefetch.trim();
   platform?.retainRanges?.(rangeUrls());
   const [x,y,w,h]=prepared.data.rendering.cameraRect;
   const keepCenter=zoomed&&view.cx>=x&&view.cx<x+w&&view.cy>=y&&view.cy<y+h;
   publishRange(prepared,family.views.get(index)||(keepCenter?view:null));
  }catch(error){control.value=String(state.data.metadata.viewRangeIndex??0);message(error.message,true);}
  finally{release?.();control.disabled=false;setBusy(false);if(state.editMode==='place')simulation?.open();}
 };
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
 const versionQuestion=$('versionReanalysis'),versionSelect=$('version');
 let questionTimer=0,questionTarget=null;
 function dismissVersionQuestion(){clearTimeout(questionTimer);questionTarget=null;versionQuestion.hidden=true;}
 function currentEdition(meta){return meta.resourceRoot||meta.version==='shikong'?'directory':meta.version;}
 function versionToAnalyze(choice,meta){
  if(choice!=='auto')return choice;
  if(globalThis.CrateResourceUI?.mod?.configured)return 'directory';
  return meta.officialMap?.sourceVersion||meta.officialMap?.version||importVersion.suggest(meta.filename)||'yr';
 }
 function placeVersionQuestion(){
  const r=versionSelect.getBoundingClientRect(),b=versionQuestion.getBoundingClientRect();
  versionQuestion.style.left=Math.max(6,Math.min(innerWidth-b.width-6,r.left+(r.width-b.width)/2))+'px';
  versionQuestion.style.top=Math.max(2,r.top-b.height-5)+'px';
 }
 function queueVersionQuestion(choice){
  clearTimeout(questionTimer);
  const meta=state.data?.metadata;
  if(!meta||state.busy){dismissVersionQuestion();return;}
  const version=versionToAnalyze(choice,meta),mod=globalThis.CrateResourceUI?.mod;
  if(version===currentEdition(meta)&&!(version==='directory'&&mod?.fingerprint&&meta.resourceFingerprint&&mod.fingerprint!==meta.resourceFingerprint)){dismissVersionQuestion();return;}
  const label=Array.from(versionSelect.options).find(option=>option.value===version)?.textContent||version;
  questionTarget={data:state.data,version};
  function show(){
   versionQuestion.querySelector('p').textContent=_t`是否使用${label}重新分析当前地图？`;
   versionQuestion.hidden=false;placeVersionQuestion();
  }
  if(versionQuestion.hidden)questionTimer=setTimeout(show,180);else show();
 }
 versionQuestion.querySelector('[data-dismiss]').onclick=dismissVersionQuestion;
 versionQuestion.querySelector('.prompt-accept').onclick=()=>{
  const target=questionTarget;dismissVersionQuestion();
  if(target&&target.data===state.data&&!state.busy)void analyzeSaved(target.version,true);
 };
 document.addEventListener('pointerdown',e=>{if(questionTarget&&!versionQuestion.contains(e.target)&&!versionSelect.contains(e.target))dismissVersionQuestion();},true);
 document.addEventListener('scroll',e=>{if(questionTarget&&!versionQuestion.contains(e.target))dismissVersionQuestion();},true);
 window.visualViewport?.addEventListener('scroll',dismissVersionQuestion);
 window.addEventListener('resize',()=>{if(!versionQuestion.hidden)placeVersionQuestion();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&questionTarget)dismissVersionQuestion();});
 async function analyzeSaved(version,preserveChoice=false){
  if(state.busy||!state.data)return;
  const finishSwitch=beginMapSwitch();let delegated=false;setBusy(true);message('',true);
  try{
   const sourceResult=state.prepared.url;
   if(platform?.reanalyzeVersion){
    const url=await platform.reanalyzeVersion(sourceResult,version,state.data.metadata.mineralsEnabled!==false,status=>message(status.stage));
    await loadResult(url,true);return;
   }
   const response=await fetch(state.baseUrl+'source.map');if(!response.ok)throw Error(_t('原地图记录无法读取，请重新导入地图。'));
   const file=new File([await response.blob()],state.data.metadata.filename);
   const selected=version==='shikong'?'directory':version;
   if(!preserveChoice)importVersion.use(selected);
   if(latestAnalysis)return;
   delegated=true;setBusy(false);await analyze(file,null,sourceResult,selected);
  }catch(error){message(error.message,true);}finally{finishSwitch();if(!delegated)setBusy(false);}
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
  clearRanges();resultLoader.invalidate();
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
  queueVersionQuestion(version);
 };
 $('retryApprox').onclick=()=>analyzeSaved(state.data.metadata.version);
 let fileRequest=0;
 async function openMapFile(file,event,anchor=$('mapFile').closest('label')){
  if(state.busy)return;
  const ticket=++fileRequest,epoch=mapSwitchRevision;
  try{
   const theater=file.size<=16*1024*1024?await CrateMapImportVersion.readTheater(file):'';
   const resources=theater?await CrateOfficialMaps.pickerResources():null;
   if(ticket!==fileRequest||epoch!==mapSwitchRevision||state.busy)return;
   let version=importVersion.choice;
   if(resources){
    if(version==='auto')version=resources.mod?.configured?'directory':importVersion.suggest(file.name)||'yr';
    const check=await CrateOfficialMaps.checkMod(resources,CrateOfficialMaps.assess(resources,theater,version),{filename:file.name},file);
    if(ticket!==fileRequest||epoch!==mapSwitchRevision||state.busy)return;
    version=await CrateOfficialMaps.confirmVersion(check,anchor,event);
    if(ticket!==fileRequest||epoch!==mapSwitchRevision||state.busy)return;
    if(!version){$('mapFile').value='';return;}
   }
   await analyze(file,null,'',resources?version:null);
  }catch(error){if(ticket===fileRequest&&epoch===mapSwitchRevision){message(error.message,true);$('mapFile').value='';}}
 }
 CrateMapExports.bindMapFile($('mapFile'),openMapFile,()=>mapSwitchRevision,message);
 const drop=$('dropzone');drop.addEventListener('dragover',e=>{e.preventDefault();drop.classList.add('dragging');});drop.addEventListener('dragleave',()=>drop.classList.remove('dragging'));drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('dragging');const file=e.dataTransfer.files[0];if(file)openMapFile(file,e,drop);});
 const existing=new URLSearchParams(location.search).get('result');
 if(platform){
  if(existing){
   setBusy(true);message(_t('正在加载地图…'));
   platform.initial(location.search).then(url=>url?loadResult(url,true):message('')).catch(error=>message(error.message,true)).finally(()=>setBusy(false));
  }else setBusy(false);
 }else{
  if(existing&&/^\/output\/[a-zA-Z0-9_-]+\/result\.json$/.test(existing))loadResult(existing).catch(e=>message(e.message,true));
  fetch('/api/maps/health').then(r=>{if(!r.ok)throw Error();return r.json();}).then(v=>{if(v.feature!=='real-maps-v1')throw Error();}).catch(()=>message(_t('当前服务尚未加载真实地图接口。请关闭旧演示服务，再运行“启动演示.cmd”。已有结果仍可查看。'),true));
 }
})();
