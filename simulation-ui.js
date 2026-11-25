/* Simulation controls share the viewer's result lifecycle, 3D and exports. */
(function(root){
 'use strict';
 const I=root.CrateI18n,_t=I?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s),_msg=I?.message||(s=>s);
 const $=id=>document.getElementById(id),M=()=>root.CrateSimulationModel;
 function create({editHistory,formation,pasteMeasurement,measurementsVisible,measurementOwnsModifiers,getState,loadResult,applyProbability,commitResult,setBusy,message:notify,schedule,pick,pointer,hit,getArea,getRegionMembership,getTargetRegions,getActiveRegion,onFiltered,onRadiusRules,getRegionCursor,hasRegionBrush,activateMode,isRegionPicker,finishRegionPicker,sampleRegion,selectRegion,onCtrlPicker,onSample,onInteractionEnd,onInteraction,onBlocked,onToolChange,onMoveEnd,onArtworkChanged}){
  const message=(value,error)=>notify(_msg(value),error);
  const panel=document.createElement('section');panel.id='simulationPanel';panel.className='simulation-panel edit-toolbar';panel.setAttribute('role','group');panel.setAttribute('aria-labelledby','simulationPlaceTab');
  panel.innerHTML=`
   <div class="simulation-tools simulation-plan-actions">
    <p id="simulationHint" class="hint"></p>
    <button id="simulationImport">${_t('导入方案')}</button><input id="simulationImportFile" type="file" accept=".json" hidden><button id="simulationExport">${_t('导出方案')}</button>
   </div>
   <div class="simulation-tools simulation-quick-actions">
    <button id="simulationPlaceTab" type="button" aria-pressed="false">${_t('模拟放置')}</button>
    <label class="simulation-target-label"><span>${_t('操作区域')}</span> <select id="simulationTarget"></select></label>
    <div class="simulation-action-group"><button id="simulationMine">${_t('贫矿')}</button><button id="simulationReset">${_t('复原')}</button></div>
    <button id="simulationTrees">${_t('砍树')}</button><button id="simulationWalls">${_t('破墙')}</button><button id="simulationBridges">${_t('断桥')}</button><button id="simulationBuildings">${_t('拆建筑')}</button><button id="simulationChronoBuildings">${_t('消除建筑')}</button><button id="simulationUnits">${_t('删单位')}</button>
   </div>
   <div class="simulation-tools simulation-primary">
    <select id="simulationTool" aria-labelledby="simulationPlaceTab"><option value="place">${_t('放置')}</option><option value="move">${_t('移动')}</option><option value="selectBox">${_t('框选')} [C]</option><option value="paste">${_t('区域粘贴')} [Ctrl+V]</option><option value="normal">${_t('摧毁(留废墟)')}</option><option value="chrono">${_t('消除(无废墟)')}</option><option value="magnet">${_t('磁电抹除')}</option><option value="restore">${_t('恢复')}</option></select>
    <label id="simulationMoveIgnoreLabel" hidden><input id="simulationMoveIgnore" type="checkbox">${_t('无视障碍')}</label>
    <label id="simulationObjectLabel"><span class="shortcut-caption" title="${_t('Y / Shift+Y：切换放置对象')}"><span>${_t('对象 ')}</span><kbd class="shortcut-key" aria-hidden="true">Y</kbd></span><select id="simulationObject"></select></label>
    <select id="simulationReplaceUnits" aria-label="${_t('放置时替换单位')}"><option value="none">${_t('不替换单位')}</option><option value="auto">${_t('自动替换单位')}</option><option value="only">${_t('仅替换单位')}</option></select>
   </div>
   <div class="simulation-tools simulation-settings">
    <div class="simulation-drawing">
     <label id="simulationPlaceSizeLabel"><span>${_t('尺寸')}</span><input id="simulationPlaceSize" type="number" min="1" max="15" step="1" value="1" aria-label="${_t('模拟笔刷尺寸')}"></label>
     <label id="simulationShapeLabel" hidden><span hidden>${_t('覆盖形状 ')}</span><select id="simulationShape" aria-label="${_t('覆盖形状')}"><option value="square">${_t('方形')}</option><option value="circle">${_t('椭圆')}</option></select></label>
    </div>
   </div>`;
  $('editTools').prepend(panel);
  panel.querySelector('.simulation-drawing').append($('simulationCount'),$('simulationStatus'));
  panel.querySelector('.simulation-settings').append($('simulationConsider'));
  const drawingMethods=[['brush','◇ '+_t('画笔')+' [Q]'],['box','▭ '+_t('长方形框选')+' [W]'],['box-game','▱ '+_t('平行四边形框选')+' [E]'],['line','╱ '+_t('直线')+' [R]']];
  $('simulationPlaceSizeLabel').before(createPlacementControl('simulationPlaceShape',_t('绘制方式 '),drawingMethods));
  const methodSelect=$('simulationPlaceShape');
  methodSelect.value='line';
  const brushSize=()=>Math.max(1,Math.min(15,Math.round(Number($('simulationPlaceSize').value)||1)));
  $('simulationReplaceUnits').onchange=()=>{syncCursor();schedule();};
  $('simulationPlaceSize').oninput=()=>{schedule();syncCursor();};
  $('simulationPlaceSize').onchange=()=>{$('simulationPlaceSize').value=brushSize();schedule();syncCursor();};
  function createPlacementControl(id,label,options){
   const wrapper=document.createElement('label'),select=document.createElement('select'),caption=document.createElement('span');
   wrapper.id=id+'Label';
   select.id=id;
   for(const [value,text] of options)select.add(new Option(text,value));
   caption.textContent=label;wrapper.append(caption,select);
   return wrapper;
  }
  const banner=document.createElement('div');banner.id='simulationCache';banner.className='simulation-cache';banner.hidden=true;
  banner.setAttribute('role','group');banner.setAttribute('aria-labelledby','simulationCacheText');
  banner.innerHTML=`<span id="simulationCacheText" role="status"></span><button type="button" id="simulationRestoreCache">${_t('恢复编辑')}</button><button type="button" id="simulationDismissCache">${_t('暂不恢复')}</button>`;
  document.body.append(banner);
  const lifecycle=root.CrateSimulationSession.create();
  let active=false,hover=null,stroke=null,pendingCache=null,grab=null;
  let rendered=new Set(),art=new Map(),artNotice='',sceneUnits=null,artRevision=0,pendingForeground=null;
  let styleStamp='[]',styleFrame=0,styleRevision=0;
  function colorAt(type,x,y,index=getRegionMembership?.()){
   const choice=lifecycle.model?.choice(type);if(!['E2','MTNK','HYD','YHVR'].includes(type)&&choice?.category!=='STRUCTURES')return '';
   if(choice?.category==='STRUCTURES'){const [dx,dy]=choice.footprint.reduce((a,b)=>b[0]+b[1]<a[0]+a[1]||b[0]+b[1]===a[0]+a[1]&&b[0]<a[0]?b:a);x+=dx;y+=dy;}
   return index?.get(root.CrateRegionStatistics.key({x,y}))?.[0]?.color.slice(1).toLowerCase()||'';
  }
  function styledPlan(){
   const plan=lifecycle.model.plan,index=getRegionMembership?.();
   for(const o of plan.placements){
    const color=!o.template&&!o.named&&colorAt(o.type,o.x,o.y,index);
    if(color)o.regionColor=color;
   }
   return plan;
  }
  const styleKey=plan=>JSON.stringify((plan?.placements||[]).filter(o=>o.regionColor).map(o=>[o.id,o.regionColor]));
  const targetSelect=$('simulationTarget');
  const followTarget='@active',richOptions=CSS.supports('appearance','base-select');
  const targetMeasure=document.createElement('span');
  if(richOptions){
   targetMeasure.className='simulation-target-measure';targetMeasure.setAttribute('aria-hidden','true');
   targetSelect.before(targetMeasure);
   const button=document.createElement('button');button.type='button';
   button.append(document.createElement('selectedcontent'));targetSelect.append(button);
  }
  let targetOptionsStamp='';
  function refreshTargets(){
   const regions=getTargetRegions?.()||[],active=getActiveRegion?.(),name=r=>root.CrateRegionStatistics.displayName(r);
   const unassigned=_t('未划分区域');
   const options=[['*',_t('任意区域'),null],['-',unassigned,null],
    [followTarget,_t('跟随区域工具')+' · '+(active?name(active):unassigned),active?.color],
    ...regions.map(r=>[r.id,name(r),r.color])];
   const stamp=JSON.stringify(options);if(stamp===targetOptionsStamp)return;targetOptionsStamp=stamp;
   if(richOptions)targetMeasure.textContent=options.map(([,label])=>label).join('\n');
   const previous=targetSelect.value;
   while(targetSelect.options.length)targetSelect.remove(0);
   for(const [id,label,color] of options){
    const option=new Option(label,id);
    if(richOptions){
     const swatch=document.createElement('i');swatch.className='region-swatch';swatch.setAttribute('aria-hidden','true');
     if(color)swatch.style.backgroundColor=color;else swatch.classList.add(id==='*'?'target-any':'empty-region');
     const text=document.createElement('span');text.textContent=text.title=label;option.replaceChildren(swatch,text);
    }else if(color){
     option.textContent='■ '+label;option.style.color=color;
    }
    targetSelect.add(option);
   }
   targetSelect.value=options.some(([id])=>id===previous)?previous:'*';
  }
  refreshTargets();
  targetSelect.addEventListener('change',()=>{cancelMove();schedule();});
  function operationScope(){
   const selected=targetSelect.value;
   if(selected==='*')return null;
   const id=selected===followTarget?(getActiveRegion?.()?.id??'-'):selected;
   const region=id==='-'?null:getTargetRegions?.().find(r=>r.id===id),membership=id==='-'?getRegionMembership():null;
   return {name:region?root.CrateRegionStatistics.displayName(region):_t('未划分区域'),allows(position){
    const comma=position.indexOf(','),key=Number(position.slice(0,comma))*1024+Number(position.slice(comma+1));
    return membership?!membership.has(key):!!region?.cells.has(key);
   }};
  }
  function notifySkipped(scope,point){
   if(!scope?.skipped||scope.notified||!point)return;
   scope.notified=true;onFiltered?.(point,scope.name);
  }
  function quickAction(event,run){
   const scope=operationScope(),button=event.currentTarget,rect=button.getBoundingClientRect();
   const point=event.detail?event:{clientX:rect.left+rect.width/2,clientY:rect.bottom};
   return action(model=>{const result=run(model,scope);notifySkipped(scope,point);return result;},button.textContent);
  }
  function refreshColors(){
   if(!lifecycle.model||!lifecycle.consider)return;
   clearTimeout(styleFrame);
   const expected=lifecycle.epoch;
   styleFrame=setTimeout(()=>{
    styleFrame=0;
    if(expected!==lifecycle.epoch||!lifecycle.model||!lifecycle.consider||lifecycle.model.source.sourceSha256!==getState().data?.metadata.sourceSha256)return;
    if(lifecycle.waiting||stroke){refreshColors();return;}
    const plan=styledPlan(),stamp=styleKey(plan);
    if(stamp!==styleStamp){styleStamp=stamp;visuals.update(lifecycle.model,lifecycle.sourceUrl,'color-'+(++styleRevision),true,plan,true);}
   },100);
  }
  let dirtyRevision=-1,dirtyData=null,dirtyCells=new Set();
  const visuals=root.CrateSimulationVisual.create({getState,getArea,schedule,
   onPaint:(plan,changed)=>{styleStamp=styleKey(plan);rendered=new Set(plan.placements.map(p=>p.id));if(changed)onArtworkChanged?.();refreshColors();},
   onAppearancePending:value=>{getState().regionRecolorPending=value;syncActivity();},
   onProgress:progress=>{getState().liveArtworkProgress=progress;syncActivity();}
  });
  let modifiers={ctrl:false,alt:false,shift:false},pointerClient=null,lastPlacement=null,pickerPress=null;
  let clipboard=null,boxGesture=null,boxRange=null,boxCache=null,pasteCache=null;
  let placementObject=null,returnToMove=false,copyPress=null,grabOffset=null;
  const selectedChoice=()=>placementObject||lifecycle.model?.choice($('simulationObject').value);
  const singleClip=value=>!!value&&!value.line&&!value.width&&value.items?.length===1;
  const clipboardTool=()=>['selectBox','paste'].includes($('simulationTool').value);
  function setClipboard(value){clipboard=value;pasteCache=null;}
  function selectBounds(x1,y1,x2,y2){
   const x=Math.min(x1,x2),y=Math.min(y1,y2),width=Math.abs(x1-x2)+1,height=Math.abs(y1-y2)+1;
   if(boxRange?.x===x&&boxRange.y===y&&boxRange.width===width&&boxRange.height===height)return;
   boxRange={x,y,width,height};boxCache=null;
  }
  const outlines=new WeakMap();
  function outlineFor(range,x=range.x,y=range.y){
   const s=getState(),cache=outlines.get(range)||{},slot=x===range.x&&y===range.y?'source':'destination';
   let entry=cache[slot];
   if(entry?.lookup!==s.lookup||entry.x!==x||entry.y!==y){
    entry=cache[slot]={lookup:s.lookup,x,y,outline:root.CrateMapCoordinates.boxOutline(s,x,y,range.width,range.height)};
    outlines.set(range,cache);
   }
   return entry.outline;
  }
  const cornerHandles=[[-1,-1],[1,-1],[1,1],[-1,1]],edgeHandles=[[0,-1],[1,0],[0,1],[-1,0]];
  function resizeHandle(point){
   if(!boxRange)return null;
   const sides=outlineFor(boxRange).sides,p=worldPoint(point),scale=getState().scale*point.screenScale;
   let nearest=Infinity,handle=null;
   for(let i=0;i<4;i++){
    const corner=sides[i][0],distance=Math.hypot(p.x-corner.x,p.y-corner.y)*scale;
    if(distance<=8&&distance<nearest){nearest=distance;handle=cornerHandles[i];}
   }
   if(handle)return handle;
   for(let i=0;i<4;i++){
    const vertices=sides[i];
    for(let j=1;j<vertices.length;j++){
     const a=vertices[j-1],b=vertices[j],dx=b.x-a.x,dy=b.y-a.y;
     const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));
     const distance=Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy)*scale;
     if(distance<=6&&distance<nearest){nearest=distance;handle=edgeHandles[i];}
    }
   }
   return handle;
  }
  function resizeCursor([x,y]){
   if(x&&y)return x===y?'ns-resize':'ew-resize';
   return x?'grid-x-resize':'grid-y-resize';
  }
  function dragBox(point,cell){
   if(!cell)return;
   const {start,handle,at,range}=boxGesture;
   if(!handle){selectBounds(start.x,start.y,cell.x,cell.y);return;}
   const now=worldPoint(point),dx=(now.x-at.x)/60,dy=(now.y-at.y)/30+((cell.level||0)-(start?.level||0))/2;
   const shiftX=Math.round(dy+dx),shiftY=Math.round(dy-dx),[hx,hy]=handle;
   const right=range.x+range.width-1,bottom=range.y+range.height-1,max=getState().coordinateSpace?.max??511;
   const bound=n=>Math.max(1,Math.min(max,n));
   selectBounds(hx<0?bound(range.x+shiftX):range.x,hy<0?bound(range.y+shiftY):range.y,
    hx>0?bound(right+shiftX):right,hy>0?bound(bottom+shiftY):bottom);
  }
  function moveBoxPointer(event,point,cell){
   if(!boxGesture)return;
   if(boxGesture.id!==null){
    if(boxGesture.id!==event.pointerId)return;
    if(!boxGesture.finishOnRelease&&Math.hypot(event.clientX-boxGesture.clientX,event.clientY-boxGesture.clientY)<=4)return;
    boxGesture.finishOnRelease=true;
   }
   dragBox(point,cell);
  }
  function boxSelection(){
   if(!boxRange||!lifecycle.model)return null;
   const layout=lifecycle.model.current(),scopeId=targetSelect.value,regions=getRegionMembership?.(),region=getActiveRegion?.()?.id;
   if(boxCache?.layout!==layout||boxCache.scopeId!==scopeId||boxCache.regions!==regions||boxCache.region!==region){
    const {x,y,width,height}=boxRange;
    boxCache={layout,scopeId,regions,region,value:lifecycle.model.copySelection(boxRange,{x:x+width-1,y:y+height-1},operationScope())};
   }
   return boxCache.value;
  }
  function pasteTarget(cell){
   if(!clipboard||!cell||singleClip(clipboard))return null;
   if(clipboard.line){
    const points=clipboard.line.map(p=>getState().lookup.get((cell.x+p.x)+','+(cell.y+p.y)));
    return {allowed:measurementsVisible()&&points.every(Boolean),line:points,reason:measurementsVisible()?'':'请先启用「显示测量线段」'};
   }
   const layout=lifecycle.model.current(),scopeId=targetSelect.value,regions=getRegionMembership?.(),region=getActiveRegion?.()?.id,ignore=$('simulationMoveIgnore').checked;
   if(pasteCache?.layout!==layout||pasteCache.cell!==cell||pasteCache.clip!==clipboard||pasteCache.scopeId!==scopeId||pasteCache.region!==region||pasteCache.regions!==regions||pasteCache.ignore!==ignore){
    pasteCache={layout,cell,clip:clipboard,scopeId,regions,region,ignore,value:lifecycle.model.pasteCheck(clipboard,cell.x,cell.y,operationScope(),ignore)};
   }
   return pasteCache.value;
  }
  function pasteHint(target){
   if(target?.allowed&&target.skipped)return _t('可放置')+' '+target.pieces.length+' · '+_t('跳过')+' '+target.skipped;
   return _msg(target?.reason||_t('左键粘贴 · Esc 退出'));
  }
  function singleSelection(){
   const s=getState(),cell=s.selected,offset=s.selectedObjectPoint;
   let o=grab?.object;
   if(!o&&!s.editMode&&cell&&offset){
    o=moveHit({x:s.x+(cell.px+offset.x)*s.scale,y:s.y+(cell.py+offset.y)*s.scale},cell,operationScope(),true);
   }
   return objectClip(o);
  }
  function objectClip(o,state=lifecycle.model.current()){
   if(!o)return null;
   const frame=o.frame??state.cells.get(o.x+','+o.y)?.overlayData??0;
   return {x:o.x,y:o.y,items:[o.category==='OVERLAY'?{...o,frame}:o]};
  }
  function selectClipboardTool(tool){
   if(grab)cancelMove();
   activateMode('place');$('simulationTool').value=tool;
   $('simulationTool').dispatchEvent(new Event('change',{bubbles:true}));canvas.focus({preventScroll:true});
  }
  function clipboardKey(e){
   const key=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey;
   if(e.altKey||!['c','v','x','delete'].includes(key)||(key==='v'||key==='x')&&!ctrl||key==='delete'&&ctrl||!pickerReady()||!lifecycle.consider||!sceneEnabled())return false;
   if(e.shiftKey&&!grab)return false;
   // Key repeat must never dispatch another tool change and release pointer capture.
   if(e.repeat)return true;
   const box=active&&$('simulationTool').value==='selectBox';
   if(key==='delete'||key==='x'){
    const selected=box?boxSelection():singleSelection();
    if(!selected?.items.length)return false;
    const reasons=blockedReasons();if(reasons.length){onBlocked?.(reasons);return true;}
    if(box)finishBox(true);
    action(model=>{
     if(!model.deleteSelection(selected))return false;
     if(key==='x'){setClipboard(selected);if(box)selectClipboardTool('paste');else selectObject(selected.items[0],!!grab);}
     if(grab)cancelMove();
     if(!getState().editMode)getState().selectedObjectPoint=null;
     return true;
    },_t(key==='x'?'剪切选中对象':'删除选中对象'));
    dismissPicker();syncCursor();schedule();return true;
   }
   if(ctrl&&key==='c'){
    const selected=box?boxSelection():singleSelection();if(!selected)return false;
    if(box)finishBox(true);
    setClipboard(selected);
    if(!box)selectObject(selected.items[0],!!grab);
   }else{
    if(ctrl&&singleClip(clipboard)){selectObject(clipboard.items[0],!!grab);dismissPicker();return true;}
    const next=ctrl?'paste':'selectBox';
    if(active&&$('simulationTool').value===next&&!temporary())return true;
    selectClipboardTool(next);
   }
   dismissPicker();syncCursor();schedule();return true;
  }
  const moveOwnsModifiers=()=>!!grab||getState().borrowedTool?.key==='Shift';
  const rangeTemporary=()=>active&&!moveOwnsModifiers()&&modifiers.alt?(modifiers.ctrl?'restore':'chrono'):null;
  let manualPicker=false,pickerDismissed=false;
  const temporary=()=>moveOwnsModifiers()||measurementOwnsModifiers?.()?null:rangeTemporary()||(!pickerDismissed&&(manualPicker||modifiers.ctrl&&!(active&&clipboardTool())&&!modifiers.shift&&!modifiers.alt&&!getState().ctrlResizing)?'eyedropper':null),effectiveTool=()=>temporary()||$('simulationTool').value;
  // The eyedropper can preview the underlying tool's range without drawing.
  const rangeTool=()=>rangeTemporary()||$('simulationTool').value;
  const drawingMethod=tool=>['place','normal','chrono','magnet','restore'].includes(tool)?methodSelect.value:null;
  const isBox=method=>method==='box'||method==='box-game';
  const tooltip=document.createElement('div');tooltip.id='simulationCursorMode';tooltip.className='simulation-cursor-mode';tooltip.hidden=true;document.body.append(tooltip);
  const tooltipMain=document.createElement('div');tooltipMain.className='cursor-main';tooltip.append(tooltipMain);
  const tooltipLabel=document.createElement('span');tooltipLabel.className='cursor-mode-label';
  const selectionIcon=document.createElement('span');selectionIcon.className='cursor-selection-icon';selectionIcon.hidden=true;selectionIcon.setAttribute('aria-hidden','true');selectionIcon.innerHTML='<svg viewBox="0 0 32 24"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';tooltipMain.append(selectionIcon,tooltipLabel);
  const regionPreview=document.createElement('span');regionPreview.className='simulation-sample-region';regionPreview.hidden=true;
  const regionSwatch=document.createElement('i'),regionName=document.createElement('span');regionSwatch.className='region-swatch';regionPreview.append(regionSwatch,regionName);tooltipMain.append(regionPreview);
  let cursorIcon=null;
  const boxIcon=document.createElement('span');
  boxIcon.className='simulation-choice-icon grid-box-symbol';boxIcon.textContent='▱';boxIcon.setAttribute('aria-hidden','true');
  const toolIcons=new Map([['selectBox',boxIcon]]);
  for(const tool of ['normal','chrono','magnet','restore'])root.CrateSimulationAssets.toolIcon(tool).then(value=>{
   if(!value)return;const box=document.createElement('span');box.className='simulation-choice-icon simulation-operation-icon';
   const img=document.createElement('img');img.alt='';img.src=value.image.src;box.append(img);toolIcons.set(tool,box);updateToolChoice();syncCursor();
  }).catch(()=>{});
  document.addEventListener('fullscreenchange',()=>{(document.fullscreenElement||document.body).append(tooltip,banner);syncCursor();});
  const picker=document.createElement('div');picker.className='simulation-picker';picker.innerHTML='<button type="button" id="simulationChoice" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="simulationChoices"></button><div id="simulationChoices" role="listbox" hidden></div>';$('simulationObject').after(picker);$('simulationObject').className='simulation-native-choice';$('simulationObject').tabIndex=-1;$('simulationObject').setAttribute('aria-hidden','true');
  function choiceLabel(choice){
   if(choice===placementObject||choice.named||!choice.label)return objectName(choice);
   if(M().isRubble(choice))return _msg(choice.label)+_t('（废墟）');
   if(choice.ore)return _t('模拟矿石');
   const localized=lifecycle.model.source.simulationAssets?.labels?.[choice.type]?.[I?.language||'zh-CN'];
   if(choice.category!=='STRUCTURES')return localized||_msg(choice.label);
   const [prefix,...parts]=choice.label.split(' · '),name=choice.type==='NACNST'?_t('苏军基地'):localized||_msg(parts.join(' · '));
   return prefix.replace('[Water]','['+_t('水面')+']').replace('[Land]','['+_t('陆地')+']')+' · '+name;
  }
  function resetCopyReturn(){returnToMove=false;grabOffset=null;const press=copyPress;copyPress=null;if(press&&canvas.hasPointerCapture(press.id))canvas.releasePointerCapture(press.id);}
  function selectObject(o,fromMove=false){
   const press=grab?.press,offset=grab&&{x:grab.dx,y:grab.dy};
   cancelMove(false);activateMode('place',true);selectClipboardTool('place');
   returnToMove=fromMove;grabOffset=fromMove?offset:null;
   if(press&&!press.dropping){copyPress=press;canvas.setPointerCapture(press.id);}
   closeChoices();manualPicker=false;dismissPicker();setPlacementTarget(o);
  }
  function setPlacementTarget(o){
   placementObject=o;
   const select=$('simulationObject');
   let option=select.querySelector('[value="@object"]');
   if(!option){option=new Option('','@object');select.append(option);}
   option.textContent=objectName(o);select.value=option.value;
   updateChoice();sync();schedule();
  }
  function nativeName(o){
   const type=o.wallOverlay||o.type,source=lifecycle.model.source;
   const name=source.objectNames?.[type]||source.simulationAssets?.labels?.[type]?.[I?.language||'zh-CN']||source.rules[type]?.NAME;
   // The stock ore rules still use the Tiberian Sun internal names.
   if(o.ore&&/^Tiberium(?: \(Green\))?$/i.test(name))return _t('矿石');
   if(o.ore&&/^Gems$/i.test(name))return _t('宝石');
   return name;
  }
  function objectName(o){
   const type=o.wallOverlay||o.type,frame=o.category==='OVERLAY'?o.frame:null;
   const id=frame!=null?type+':'+frame:type;
   const name=o.placed&&!o.named&&!o.template&&o.ore?_t('模拟矿石'):nativeName(o);
   return id+(name&&name!==type?' · '+name:'')+(M().isRubble(o)?_t('（废墟）'):'');
  }
  function choose(type){$('simulationObject').querySelector('[value="@object"]')?.remove();placementObject=null;resetCopyReturn();manualPicker=false;if(lifecycle.model?.choice(type)?.unplaceable)type='MTNK';const choice=lifecycle.model?.choice(type);if(choice&&!Array.from($('simulationObject').options).some(o=>o.value===type)){const option=document.createElement('option');option.value=type;option.textContent=choiceLabel(choice)+' · '+type;$('simulationObject').append(option);}$('simulationObject').value=type;$('simulationTool').value='place';updateChoice();sprite(type,hover?.level||0);sync();schedule();}
  const exactIcons=new WeakMap();
  function choiceIcon(type,object=null){
   if(type==='@object')object=placementObject;
   if(object){
    const preset=object.placed&&!object.named&&!object.template&&!object.packed&&lifecycle.model.choice(object.type);
    if(!preset||preset.category!==object.category){
     const value=objectSprite(object);
     if(!value)return null;
     if(!exactIcons.has(value.image))exactIcons.set(value.image,makeChoiceIcon(value));
     return exactIcons.get(value.image);
    }
    type=object.type;
   }
   const menuType=lifecycle.model?.choice(type)?.legacy?lifecycle.model.choices.find(c=>c.tree)?.type:type;
   return $('simulationChoices').querySelector('[data-type="'+CSS.escape(menuType||'')+'"] .simulation-choice-icon');
  }
  function updateChoice(){
   const choice=selectedChoice(),button=$('simulationChoice'),list=$('simulationChoices');if(!choice)return;
   const value=$('simulationObject').value,label=choiceLabel(choice)+(choice.legacy?' · '+choice.type:'');
   const icon=choiceIcon(value),render=node=>{
    const text=document.createElement('span');text.textContent=label;node.replaceChildren(text);
    if(icon)node.append(icon.cloneNode(true));
   };
   render(button);
   let exact=$('simulationExactChoice');
   if(placementObject){
    if(!exact){exact=document.createElement('button');exact.id='simulationExactChoice';exact.type='button';exact.role='option';exact.tabIndex=-1;exact.dataset.type='@object';
     exact.onclick=()=>{closeChoices();$('simulationChoice').focus();};list.insertBefore(exact,list.querySelector('button[data-type]'));}
    render(exact);
   }else exact?.remove();
   for(const node of list.querySelectorAll('[data-type]'))node.setAttribute('aria-selected',String(node.dataset.type===value));
   updateToolChoice();
  }
  let namePicker=null,dismissedWithRight=false;
  function closeChoices(commitName=false){
   closeToolChoices();
   const list=$('simulationChoices');if(list.hidden)return;
   const target=commitName&&namePicker?.resolve();
   list.hidden=true;$('simulationChoice').setAttribute('aria-expanded','false');
   namePicker?.clear();
   if(target){resetCopyReturn();setPlacementTarget(target);}
  }
  $('simulationChoice').onclick=()=>{
   const list=$('simulationChoices');
   if(!list.hidden){closeChoices(true);return;}
   list.hidden=false;list.scrollTop=0;$('simulationChoice').setAttribute('aria-expanded','true');
   $('simulationObjectName')?.focus({preventScroll:true});
  };
  document.addEventListener('pointerdown',e=>{
   dismissedWithRight=false;
   if($('simulationChoices').hidden)return;
   if(e.button===2||!picker.contains(e.target)){
    dismissedWithRight=e.button===2;
    closeChoices(true);
    if(dismissedWithRight||e.target===canvas){consume(e);canvas.focus({preventScroll:true});}
   }
  },true);
  document.addEventListener('contextmenu',e=>{
   if(!dismissedWithRight&&$('simulationChoices').hidden)return;
   dismissedWithRight=false;consume(e);closeChoices(true);
  },true);
  document.addEventListener('focusin',e=>{
   if(!$('simulationChoices').hidden&&!picker.contains(e.target))closeChoices(true);
  },true);
  picker.addEventListener('keydown',e=>{
   if($('simulationChoice').disabled||e.isComposing)return;
   const list=$('simulationChoices');
   if(e.key==='Escape'){closeChoices(true);$('simulationChoice').focus();e.preventDefault();e.stopPropagation();}
   else if(['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
    const items=[...list.querySelectorAll('[role="option"]')];if(!items.length)return;
    e.preventDefault();e.stopPropagation();list.hidden=false;$('simulationChoice').setAttribute('aria-expanded','true');
    const i=items.indexOf(document.activeElement),n=e.key==='Home'?0:e.key==='End'?items.length-1:i<0?(e.key==='ArrowUp'?items.length-1:0):(i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;
    items[n].focus();
   }
  });
  // Keep the native value/change contract; the visible picker supports real icons.
  const toolPicker=document.createElement('div');toolPicker.className='simulation-picker simulation-tool-picker';
  toolPicker.innerHTML='<button type="button" id="simulationToolChoice" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="simulationToolOptions"><span></span><kbd class="shortcut-key" aria-hidden="true">T</kbd><span class="simulation-tool-arrow" aria-hidden="true">⌄</span></button><div id="simulationToolOptions" role="listbox" aria-labelledby="simulationPlaceTab" hidden></div>';
  $('simulationTool').after(toolPicker);$('simulationTool').className='simulation-native-choice';$('simulationTool').tabIndex=-1;$('simulationTool').setAttribute('aria-hidden','true');
  const toolOptions=new Map(),toolIconSources=new WeakMap();
  // Reserve only the widest operation label plus icon/arrow. Keeping this
  // intrinsic width stable avoids shifting the neighbouring controls.
  const toolWidth=document.createElement('span');toolWidth.className='simulation-tool-width';toolWidth.setAttribute('aria-hidden','true');toolPicker.prepend(toolWidth);
  for(const option of $('simulationTool').options){
   const sizeLabel=document.createElement('span');sizeLabel.textContent=option.textContent;toolWidth.append(sizeLabel);
   const item=document.createElement('button');item.type='button';item.role='option';item.tabIndex=-1;item.dataset.tool=option.value;
   const label=document.createElement('span');label.textContent=option.textContent;item.append(label);$('simulationToolOptions').append(item);toolOptions.set(option.value,item);
   item.onclick=()=>{finishStroke();$('simulationTool').value=option.value;closeChoices();$('simulationTool').dispatchEvent(new Event('change',{bubbles:true}));$('simulationToolChoice').focus({preventScroll:true});};
  }
  function closeToolChoices(){if(!$('simulationToolOptions'))return;$('simulationToolOptions').hidden=true;$('simulationToolChoice').setAttribute('aria-expanded','false');}
  function assignToolIcon(target,icon){
   if(toolIconSources.get(target)===icon)return;target.querySelector('.simulation-choice-icon')?.remove();
   if(icon){const copy=icon.cloneNode(true);copy.dataset.zoom='1';const arrow=target.querySelector('.simulation-tool-arrow');target.insertBefore(copy,arrow);}
   toolIconSources.set(target,icon);
  }
  function updateToolChoice(){
   const selected=$('simulationTool').value,button=$('simulationToolChoice');if(!button)return;
   for(const [tool,item]of toolOptions){const icon=tool==='place'?choiceIcon($('simulationObject').value):toolIcons.get(tool);assignToolIcon(item,icon);item.setAttribute('aria-selected',String(tool===selected));
    if(tool===selected){button.firstElementChild.textContent=item.firstElementChild.textContent;assignToolIcon(button,icon);}
   }
  }
  $('simulationToolChoice').onclick=()=>{const open=$('simulationToolOptions').hidden;closeChoices();$('simulationToolOptions').hidden=!open;$('simulationToolChoice').setAttribute('aria-expanded',String(open));if(open)toolOptions.get($('simulationTool').value)?.focus();};
  toolPicker.addEventListener('keydown',e=>{if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();const items=[...toolOptions.values()],index=items.indexOf(document.activeElement),fallback=items.indexOf(toolOptions.get($('simulationTool').value));$('simulationToolOptions').hidden=false;$('simulationToolChoice').setAttribute('aria-expanded','true');const next=e.key==='Home'?0:e.key==='End'?items.length-1:((index<0?fallback:index)+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;items[next]?.focus();});
  toolPicker.addEventListener('focusout',()=>setTimeout(()=>{if(!toolPicker.contains(document.activeElement))closeToolChoices();},0));
  document.addEventListener('pointerdown',e=>{if(!toolPicker.contains(e.target))closeToolChoices();},true);
  function centerBaseIcon(box,image){
   const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height,canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,w,h).data;let left=w,top=h,right=-1,bottom=-1;
   for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(pixels[(y*w+x)*4+3]){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
   if(right<left)return;const scale=Math.min(56/w,42/h)*2;
   box.style.setProperty('--simulation-icon-shift-x',((w-left-right-1)/2*scale/56*100)+'%');box.style.setProperty('--simulation-icon-shift-y',((h-top-bottom-1)/2*scale/42*100)+'%');
  }
  function makeChoiceIcon(value,type){const box=document.createElement('span');box.className='simulation-choice-icon';box.dataset.zoom=type==='NACNST'?'2':'1';if(type==='NACNST')centerBaseIcon(box,value.image);const icon=document.createElement('img');icon.alt='';icon.src=value.image.src||value.image.toDataURL();box.append(icon);return box;}
  function appendChoiceIcon(item,value,type){item.querySelector('.simulation-choice-icon')?.remove();item.append(makeChoiceIcon(value,type));updateChoice();syncCursor();}
  function addNamePicker(list){
   const row=document.createElement('div'),input=document.createElement('input'),button=document.createElement('button'),hints=document.createElement('div');
   row.className='simulation-name-picker';input.type='text';input.id='simulationObjectName';input.autocomplete='off';
   input.placeholder=_t('对象名称或 ID');input.setAttribute('aria-label',input.placeholder);
   hints.id='simulationObjectNames';hints.role='listbox';hints.hidden=true;hints.setAttribute('aria-label',input.placeholder);
   input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',hints.id);input.setAttribute('aria-expanded','false');
   button.type='button';button.textContent=_t('选用');
   const model=lifecycle.model,names=new Map(),groups=[];
   const normalize=text=>text.normalize('NFKC').trim().toUpperCase();
   const suffix=_t('（废墟）'),plainSuffix=suffix.replace(/[()（）]/g,'');
   function candidate(o,key,aliases,title){
    const terms=[key,...aliases].map(normalize);
    for(const term of terms)if(!names.has(term))names.set(term,o);
    return {o,key,title,search:terms.join(' ')};
   }
   for(const [key,o] of model.registered){
    if(o.category==='RUBBLE')continue;
    const labels=model.source.simulationAssets?.labels?.[o.type]||{},label=nativeName(o)||o.label;
    const aliases=[o.type,label,o.label,...Object.values(labels)].filter(Boolean);
    if(names.get(o.type)?.type!==o.type)names.set(o.type,o);
    const id=names.get(o.type)===o?o.type:key,title=label&&label!==id?id+' · '+label:id;
    const group=[candidate(o,key,aliases,title)];
    const rubble=o.category==='STRUCTURES'&&model.registered.get('RUBBLE/'+o.type);
    if(rubble)group.push(candidate(rubble,'RUBBLE/'+o.type,[title+suffix,...aliases.flatMap(alias=>[alias+suffix,alias+plainSuffix])],title+suffix));
    groups.push(group);
   }
   function resolve(){const id=normalize(input.value);return model.registered.get(id)||names.get(id);}
   function accept(obj){
    if(!obj){input.setCustomValidity(_t('未找到该对象'));input.reportValidity();return;}
    closeChoices();resetCopyReturn();setPlacementTarget(obj);canvas.focus({preventScroll:true});
   }
   function refresh(){
    input.setCustomValidity('');hints.replaceChildren();
    const query=normalize(input.value);
    if(query)for(const group of groups){
     if(!group.some(item=>item.search.includes(query)))continue;
     for(const {o,key,title} of group){
      const option=document.createElement('button');
      option.type='button';option.role='option';option.tabIndex=-1;option.dataset.objectKey=key;
      option.textContent=title;option.onclick=()=>accept(o);hints.append(option);
     }
     if(hints.childElementCount>=40)break;
    }
    hints.hidden=!hints.childElementCount;input.setAttribute('aria-expanded',String(!hints.hidden));
   }
   input.oninput=refresh;
   input.onkeydown=e=>{
    if(!e.isComposing&&['Escape','ArrowUp','ArrowDown'].includes(e.key))return;
    e.stopPropagation();
    if(!e.isComposing&&e.key==='Enter'){e.preventDefault();accept(resolve());}
   };
   button.onclick=()=>accept(resolve());row.append(input,button);list.append(row,hints);
   return {resolve,clear(){input.value='';refresh();}};
  }
  async function populateChoices(){const token=lifecycle.epoch;const list=$('simulationChoices');list.replaceChildren();namePicker=addNamePicker(list);for(const choice of lifecycle.model.choices){const item=document.createElement('button');item.type='button';item.role='option';item.dataset.type=choice.type;item.tabIndex=-1;const text=document.createElement('span');text.textContent=choiceLabel(choice);item.append(text);item.onclick=()=>{choose(choice.type);closeChoices();$('simulationChoice').focus();};list.append(item);(async()=>{let art=await root.CrateSimulationAssets.get(lifecycle.model.source,choice,{icon:true});if(!art){sprite(choice.type,0);return;}if(lifecycle.epoch!==token)return;appendChoiceIcon(item,art,choice.type);})().catch(()=>{});}updateChoice();}
  const sampledBaselines=new WeakMap();
  const picking=()=>!moveOwnsModifiers()&&!measurementOwnsModifiers?.()&&(temporary()==='eyedropper'||!!isRegionPicker?.());
  const sizedCtrlPicker=()=>temporary()==='eyedropper'&&(active?canAdjustSize():!!hasRegionBrush?.());
  const pickerRangeVisible=()=>sizedCtrlPicker()&&!getState().ctrlPickerPreviewHidden;
  function cancelPicker(){
   const pending=pickerPress;pickerPress=null;getState().ctrlPickerPreviewHidden=false;
   if(pending&&canvas.hasPointerCapture(pending.id))canvas.releasePointerCapture(pending.id);
   syncCursor();schedule();
  }
  function dismissPicker(){manualPicker=false;pickerDismissed=modifiers.ctrl;finishRegionPicker?.();cancelPicker();}
  function togglePicker(){if(!pickerReady())return;cancelMove();if(picking()){dismissPicker();return;}manualPicker=true;pickerDismissed=false;syncCursor();schedule();}
  function visibleLayout(){
   if(lifecycle.consider)return lifecycle.model.current();
   if(!sampledBaselines.has(lifecycle.model))sampledBaselines.set(lifecycle.model,lifecycle.model.current(M().empty(lifecycle.model.source)));
   return sampledBaselines.get(lifecycle.model);
  }
  function sampledObject(point,cell){
   if(!lifecycle.model||cell?.virtual||!root.CrateRegionStatistics.canSelect(cell,getState().data?.rendering))return null;
   const state=visibleLayout(),hit=moveHit(point,cell,null,true,state);
   if(hit&&(hit.category!=='OVERLAY'||hit.ore||hit.wall||hit.type==='RUBBLE_OVERLAY'))return hit;
   return state.occupants.get(cell.x+','+cell.y)?.find(o=>o.mine)||null;
  }
  function takeSample(point,cell){
   const object=sampledObject(point,cell);
   manualPicker=false;
   if(object){
    onSample?.('object');finishRegionPicker?.();
    const clip=objectClip(object,visibleLayout());setClipboard(clip);selectObject(clip.items[0]);
   }else if(selectRegion?.(cell)){onSample?.('region');activateMode?.('region');}
   syncCursor();schedule();
  }
  let layerPicking=false;
  function syncPickerLayer(){const value=!!(picking()&&pickerReady());if(value!==layerPicking){layerPicking=value;onCtrlPicker?.(value);}}
  let moveHoverObject=null;
  function syncCursor(){
   syncPickerLayer();
   $('regionEyedropper').setAttribute('aria-pressed',String(!!(picking()&&pickerReady())));
   const region=!picking()&&!active?getRegionCursor?.():null;
   const tool=picking()?'eyedropper':active?effectiveTool():region?'region':null;
   const method=drawingMethod(tool),box=isBox(method),line=method==='line';
   const shown=(tool==='eyedropper'||tool==='region'?pickerReady():previewEnabled())&&!!pointerClient&&(tool==='eyedropper'?hit(pointer(pointerClient)):!!hover)&&!!tool&&(tool!=='place'||method!=='brush');
   moveHoverObject=null;
   let moveCursor='';
   if(tool==='move'&&previewEnabled()&&pointerClient&&!getState().drag&&hit(pointer(pointerClient))){
    if(grab){const target=moveTarget(hover);moveCursor=target?.exchange?'gameSwap':target?.allowed?'gameMove':'gameBlocked';}
    else{moveHoverObject=hover&&selectableMove(pointer(pointerClient),hover);moveCursor=moveHoverObject?'gameSelect':'gameArrow';}
   }
   const boxPoint=(tool==='selectBox'||tool==='paste')&&pointerClient&&!getState().drag?pointer(pointerClient):null;
   if(boxGesture&&(tool!=='selectBox'||!previewEnabled()))finishBox();
   const overMap=boxPoint&&hit(boxPoint);
   const handle=tool==='selectBox'&&overMap&&previewEnabled()?(boxGesture?boxGesture.handle:resizeHandle(boxPoint)):null;
   if(handle)moveCursor=resizeCursor(handle);
   if(tool==='paste'&&overMap&&previewEnabled())moveCursor=pasteTarget(hover)?.allowed?'gameDeploy':'gameNoDeploy';
   if(tool==='place'&&placementObject&&hover&&pointerClient&&previewEnabled()&&!getState().drag){
    const anchor=objectAnchor(hover);
    moveCursor=lifecycle.model.placementCheck(placementObject.type,anchor.x,anchor.y,{object:placementObject,replacement:$('simulationReplaceUnits').value,ignoreObstacles:copyIgnores()}).allowed?'gameDeploy':'gameNoDeploy';
   }
   if(canvas.dataset.moveCursor!==moveCursor)canvas.dataset.moveCursor=moveCursor;
   tooltip.hidden=!shown;
   const pasteTip=tool==='paste'||tool==='place'&&!!placementObject;
   tooltip.classList.toggle('simulation-paste-tooltip',pasteTip);
   tooltip.classList.toggle('simulation-operation-tooltip',shown&&['normal','chrono','magnet','restore'].includes(tool));
   canvas.classList.toggle('simulation-eyedropper',shown&&tool==='eyedropper');
   if(!shown)return;
   const shape=tool==='region'?region.shape:tool!=='eyedropper'&&(box||line)?method:null;selectionIcon.hidden=!shape;selectionIcon.dataset.shape=shape||'';selectionIcon.querySelector('path').setAttribute('d',shape==='line'?'M4 20L28 4':shape==='box-game'?'':'M3 5H29V19H3Z');
   const names={place:_t('放置'),normal:_t('摧毁(留废墟)'),chrono:_t('消除(无废墟)'),magnet:_t('磁电抹除'),restore:_t('恢复')};
   const choice=tool==='place'?selectedChoice():null;
   const destination=tool==='move'&&grab?moveTarget(hover):null;
   tooltipLabel.textContent=tool==='selectBox'?_t('框选'):tool==='paste'?_t('区域粘贴'):tool==='move'?(grab?_t(destination?.exchange?'交换':'移动')+' · '+objectName(grab.object):_t('移动单位、建筑或 Overlay')):tool==='region'?region.label:tool==='eyedropper'?_t('滴管'):names[tool]+(choice?' · '+choiceLabel(choice):'')+(box?' · '+_t(method==='box-game'?'平行四边形框选':'长方形框选'):(line?' · '+_t('直线'):'')+` · ${brushSize()}×${brushSize()}`);
   const sampled=tool==='eyedropper'?sampledObject(pointer(pointerClient),hover):null;
   const type=tool==='eyedropper'?sampled?.type:choice?.type;
   if(sampled)tooltipLabel.textContent=_t('滴管')+' · '+objectName(sampled);
   const sample=tool==='eyedropper'&&!type?sampleRegion?.(hover):region?.region;
   regionPreview.hidden=!sample;
   tooltip.dataset.sample=type?'object':sample?'region':'';
   if(sample){regionPreview.dataset.region=sample.id;regionName.textContent=tool==='region'&&!sample.empty?'':sample.name;regionSwatch.style.backgroundColor=sample.color;regionSwatch.classList.toggle('empty-region',sample.empty);}
   else{regionName.textContent='';delete regionPreview.dataset.region;}
   const moveReason=destination?.reason;
   const boxHint=boxGesture?.id===null?(boxGesture.handle?'点击确定新位置 · Esc 取消':'点击确定对角 · Esc 取消'):handle?'点击或拖动调整选框':'点击两角或拖动框选 · Ctrl+C 复制 · Ctrl+X 剪切 · Delete 删除';
   const hint=tool==='selectBox'?_t(boxHint):tool==='paste'?(!clipboard||singleClip(clipboard)||!clipboard.line&&!clipboard.items.length?_t('尚未复制对象'):pasteHint(pasteTarget(hover))):tool==='move'?(grab?(moveReason?_msg(moveReason):_t('左键放下 · Esc 取消')):_t('左键拿起或拖动')):region?.hint||(!['region','eyedropper'].includes(tool)&&box?_t('拖动框选，松开应用；右键取消'):'');let instructions=tooltip.querySelector('.cursor-instructions');
   if(hint&&!instructions){instructions=document.createElement('small');instructions.className='cursor-instructions';tooltip.append(instructions);}
   if(instructions){instructions.hidden=!hint;instructions.textContent=hint;}
   const icon=type?choiceIcon(type,sampled||(choice&&placementObject)):toolIcons.get(tool);
   if(icon!==cursorIcon){
    tooltip.querySelector('.simulation-choice-icon')?.remove();
    if(icon)tooltipMain.append(icon.cloneNode(true));
    cursorIcon=icon;
   }
   const x=pointerClient.clientX+28,y=pasteTip?pointerClient.clientY-tooltip.offsetHeight-16:pointerClient.clientY+20;
   tooltip.style.left=Math.max(4,Math.min(x,innerWidth-tooltip.offsetWidth-10))+'px';
   tooltip.style.top=Math.max(4,Math.min(y,innerHeight-tooltip.offsetHeight-10))+'px';
  }
  function refreshPointer(sample){
   // Physical strokes own their edit path. A picked-up object only needs a preview.
   if(!stroke&&!pickerPress){
    pointerClient=sample.client;
    hover=active||getState().editMode==='region'||picking()?sample.cell:null;
   }
   if(boxGesture?.id===null&&hover&&sample.point&&effectiveTool()==='selectBox')dragBox(sample.point,hover);
   syncCursor();
  }
  function updateModifiers(e){const next=measurementOwnsModifiers?.()?{ctrl:false,alt:false,shift:false}:{ctrl:!!e.ctrlKey,alt:!!e.altKey,shift:!!e.shiftKey};if(!next.ctrl)pickerDismissed=false;if(JSON.stringify(next)!==JSON.stringify(modifiers)){if(stroke)finishStroke();modifiers=next;if((!next.ctrl||next.alt)&&(pickerPress||getState().ctrlPickerPreviewHidden))cancelPicker();syncSizeControls();syncCursor();schedule();}}
  const status=document.createElement('span');status.id='simulationProgress';status.setAttribute('role','status');$('simulationStatus').append(status);
  const setStatus=text=>{if(status.textContent!==text)status.textContent=text;status.title=text;};
  const spinner=document.createElement('div');spinner.id='mapBusy';spinner.className='map-busy';spinner.hidden=true;spinner.setAttribute('role','status');spinner.innerHTML='<span class="map-busy-ring" aria-hidden="true"></span><span class="map-busy-description"></span>';$('canvasHost').append(spinner);
  const busyDescription=spinner.lastElementChild;
  const publication=root.CrateSimulationPublication.create({
   session:lifecycle,getState,getArea,loadResult,applyProbability,commitResult,visuals,getPlan:styledPlan,isDrawing:()=>!!stroke,
   sync,syncActivity,schedule,message,setStatus,setBusy,beforeRecompute:finishStroke,
   onPrepared(model){placementObject=null;resetCopyReturn();onRadiusRules?.(model.source);$('simulationObject').replaceChildren(...model.choices.map(c=>{const o=document.createElement('option');o.value=c.type;o.textContent=choiceLabel(c);return o;}));populateChoices();sprite($('simulationObject').value,0);},
   onCommitted:plan=>{rendered=new Set(plan.placements.map(p=>p.id));},
   onForced(){artNotice='';for(const [key,value]of art)if(!value.value)art.delete(key);},
   onEdited:plan=>{styleStamp=styleKey(plan);},onLayoutSwitch:()=>{hover=null;},onRestored:refreshColors
  });
  const {ensure,queue,compute,changed,getSources}=publication;
  const cacheKey=()=>`crate-simulation-v1:${lifecycle.identity}`,pending=()=>lifecycle.pending;
  const liveReady=()=>lifecycle.liveReady;
  // A completed live image/probability pair is usable in every viewing mode.
  // Only an explicit data export needs the additional persisted full report.
  const deferReport=()=>liveReady();
  const waiting=()=>lifecycle.waiting;
  const probabilityPending=()=>lifecycle.probabilityPending;
  const supported=root.CrateSimulationSession.supported;
  function syncActivity(){
   const s=getState(),artProgress=s.liveArtworkProgress;
   let description='';
   if(s.busy)description=_msg(s.activityText)||_t('正在加载或分析地图…');
   else if(lifecycle.loading)description=_t('正在准备模拟编辑…');
   else if(root.CrateResourceUI?.loading)description=_t('正在检查地图资源…');
   else if(waiting()){
    if(artProgress?.revision===lifecycle.revision&&artProgress.done<artProgress.total){
     description=_t`正在更新地图… ${Math.round(artProgress.done/artProgress.total*100)}%`;
    }else if(lifecycle.running?.revision===lifecycle.revision&&lifecycle.running.message)description=lifecycle.running.message;
    else if(probabilityPending())description=_t('正在更新概率…');
    else if(lifecycle.live?.painted===lifecycle.revision)description=_t('正在完成更新…');
    else description=_t('正在更新地图画面…');
    if(lifecycle.operation?.revision===lifecycle.revision)description=lifecycle.operation.label+' · '+description;
   }
   if(!description&&s.regionPending)description=_t('正在更新区域统计…');
   if(!description&&s.regionRecolorPending)description=_t('正在更新单位阵营色…');
   if(!description&&s.buffExpectationPending)description=_t(s.buffExpectationComputing?'正在计算 Buff期望…':'正在绘制 Buff期望图层…');
   if(!description&&s.unitBuffPending)description=_t('正在更新 Buff期望…');
   if(busyDescription.textContent!==description)busyDescription.textContent=description;
   spinner.hidden=!description;spinner.title=description;
   $('canvasHost').setAttribute('aria-busy',String(!!description));
  }
  function sync(){const s=getState(),busy=s.busy||lifecycle.loading,available=supported(s.data?.metadata),reason=busy?_t('正在加载地图，请稍候。'):!s.data?_t('请先加载地图。'):!available?_t('当前结果没有可编辑布局，请重新分析地图。'):_t('模拟放置');
   for(const id of ['unitBuffRadius','formationRadius','unitBuffRadiusDefault','formationRadiusDefault'])$(id).disabled=busy||!s.data||!!s.data.metadata.previewOnly;
   $('simulationConsider').title=reason;$('simulationConsider').setAttribute('aria-busy',String(busy));$('simulationConsider').disabled=!available||busy;
   root.CrateDisplayModes.label($('simulationConsider'),_t('模拟放置结果:'),lifecycle.consider?_t('开'):_t('关'),['开','关'].map(_t));$('simulationConsider').setAttribute('aria-pressed',String(lifecycle.consider));$('simulationPlaceTab').setAttribute('aria-pressed',String(s.editMode==='place'));$('simulationCount').textContent=_t`${lifecycle.model?.count||0} 格修改`;
   const canEdit=!busy&&!!lifecycle.model&&lifecycle.consider&&sceneEnabled(),editReason=busy?_t('正在加载地图，请稍候。'):!lifecycle.model?_t('请先启用模拟放置。'):!lifecycle.consider?_t('当前显示默认地图；开启“模拟放置结果”后继续编辑。'):!sceneEnabled()?_t('编辑需要将“场景”设为“开”'):'';
   for(const control of panel.querySelectorAll('button:not(#simulationConsider),select,input[type=number],#simulationMoveIgnore')){control.disabled=!canEdit;control.title=editReason;}
   for(const id of ['simulationExport','simulationImport']){
    const control=$(id);control.disabled=busy||!s.data;
    if(!control.disabled)control.title=_t('模拟放置与区域划分');
   }
   $('regionEyedropper').disabled=busy||!lifecycle.model||!available;$('regionEyedropper').title=$('regionEyedropper').disabled?reason:_t('按住 Ctrl 临时取色；点击按钮切换取色模式');
   $('simulationPlaceTab').disabled=!available||busy;$('simulationPlaceTab').title=reason;$('simulationPlaceTab').setAttribute('aria-busy',String(busy));
   if(canEdit){$('simulationToolChoice').title=_t('T / Shift+T：切换格子操作');$('simulationChoice').title=[artNotice,_t('Y / Shift+Y：切换放置对象')].filter(Boolean).join('\n');}
   if(editHistory)editHistory.refresh();
   else{
    $('editUndo').disabled=busy||!!stroke||!lifecycle.model?.canUndo;$('editRedo').disabled=busy||!!stroke||!lifecycle.model?.canRedo;
    if(!busy){$('editUndo').title=lifecycle.model?.canUndo?_t('撤销上一笔修改'):_t('没有可以撤销的修改');$('editRedo').title=lifecycle.model?.canRedo?_t('重做上一笔撤销'):_t('没有可以重做的修改');}
   }
   updateToolChoice();if(!canEdit)closeChoices();if(grab&&(!canEdit||!active||$('simulationTool').value!=='move'||grab.revision!==lifecycle.revision))cancelMove();
   const place=$('simulationTool').value==='place',move=$('simulationTool').value==='move';
   $('simulationMoveIgnoreLabel').hidden=!move&&$('simulationTool').value!=='paste';
   $('simulationObjectLabel').hidden=!place;
   $('simulationReplaceUnits').hidden=!place;
   $('simulationChoice').disabled=$('simulationObject').disabled=!canEdit||!place;
   syncSizeControls();
   $('simulationRestoreCache').disabled=!canEdit;
   for(const control of [...panel.querySelectorAll('button,select,input[type=number],#simulationMoveIgnore'),$('simulationRestoreCache')])root.CrateDisplayModes.disabledHint(control,control.disabled&&!busy&&lifecycle.model&&!lifecycle.consider?_t('“模拟放置结果”已关闭，开启后可使用。'):'');
   $('simulationHint').textContent=!lifecycle.consider?_t('当前显示默认地图；开启“模拟放置结果”后继续编辑。'):!sceneEnabled()?_t('编辑需要将“场景”设为“开”'):$('simulationTool').value==='move'?_t('左键拿起或拖动 · 左键放下 · Esc 取消'):_t('Q 画笔 · W 长方形 · E 平行四边形 · R 直线 · Shift 移动 · Alt 抹除 · Ctrl+Alt 恢复');
   $('simulationHint').title=$('simulationHint').textContent;
   const text=pending()&&lifecycle.failed?(lifecycle.failureReason||_t('更新失败，请重新计算。')):'';
   setStatus(text);syncCursor();
   syncActivity();onToolChange?.();
   if(probabilityPending()&&lifecycle.model){if(dirtyRevision!==lifecycle.revision||dirtyData!==s.data){dirtyCells=lifecycle.model.changesSince(s.data?.metadata.simulationPlan,styledPlan());dirtyRevision=lifecycle.revision;dirtyData=s.data;}}else{dirtyCells=new Set();dirtyRevision=-1;dirtyData=null;}
   s.simulationDirtyCells=dirtyCells;
   document.body.classList.toggle('simulation-pending',probabilityPending());document.body.classList.toggle('simulation-rendering',waiting());s.simulationPending=probabilityPending();s.simulationWaiting=waiting();if(waiting())s.incoming=null;
   for(const link of document.querySelectorAll('.exports a')){if(waiting()){link.setAttribute('aria-disabled','true');link.tabIndex=-1;}else{link.removeAttribute('aria-disabled');link.removeAttribute('tabindex');}}
   // Terrain inspection reads the loaded patch independently of report export.
   for(const id of ['mapImageExport','screenshot','cellFraction']){
    const c=$(id);
    if(waiting()){
     if(!c.hasAttribute('data-simulation-title'))c.dataset.simulationTitle=c.title;
     c.disabled=true;c.title=_t('模拟布局与概率正在更新，完成后可使用。');
    }else{
     const restoreTitle=c.hasAttribute('data-simulation-title');
     if(id!=='cellFraction'||restoreTitle)c.disabled=!!(busy||!s.data
       ||(id==='cellFraction'&&(!s.selected||s.data.metadata.previewOnly))
       ||(id==='mapImageExport'&&s.imageExporting));
     if(restoreTitle){c.title=c.dataset.simulationTitle;delete c.dataset.simulationTitle;}
    }
   }
  }
  let queuedSave=null;
  function save(){
   const model=lifecycle.model;
   if(!model||queuedSave===model)return;
   queuedSave=model;
   // Write the plan and its role labels together after the edit has committed both.
   queueMicrotask(()=>{
    if(queuedSave!==model)return;
    queuedSave=null;if(lifecycle.model!==model)return;
    try{
     if(!model.count){root.CrateMapEditCache.remove(localStorage,cacheKey());return;}
     const plan=model.plan,labels=formation.captureLabels(model);
     if(labels.length)plan.formationLabels=labels;
     if(root.CrateMapPlatform)localStorage.setItem(cacheKey(),JSON.stringify(plan));
     else root.CrateMapEditCache.save(localStorage,cacheKey(),JSON.stringify(plan));
    }catch{message(_t('编辑已应用，但浏览器存储空间不足，未能缓存。请导出增量方案。'),true);}
   });
  }
  function sprite(type,level=0,frame=0,color='',slope=0,facing=64,sourceObject=null){const key=[type,level,frame,color,slope,facing,(sourceObject?.named?sourceObject.category:sourceObject?.id)||sourceObject?.category||'',M().isRubble(sourceObject)].join(':');if(art.has(key))return art.get(key).value;const expected=lifecycle.epoch,cache=art,choice=sourceObject||lifecycle.model?.choice(type);if(!choice)return;const entry={value:null};cache.set(key,entry);
   (async()=>{
    let value;
    if(!root.CrateMapPlatform){
     try{
      const options={result:lifecycle.sourceUrl,type,level,color,frame,slope,facing,rubble:M().isRubble(choice)?'1':'0'};
      if(sourceObject?.named)options.named='1';
      if(sourceObject?.category==='OVERLAY')options.overlay='1';else if(sourceObject?.id&&sourceObject.category!=='TERRAIN'&&!sourceObject.placed)options.object=sourceObject.id;
      const data=await CrateLocalAPI.json('/api/maps/simulation-art?'+new URLSearchParams(options));
      const image=new Image();image.src=data.image;await image.decode();value={...data,image};
     }catch(error){if(color)throw error;}
    }
    if(!value&&sourceObject&&root.CrateLiveArtwork?.previewSprite&&['OVERLAY','TERRAIN'].includes(choice.category)){
     value=await root.CrateLiveArtwork.previewSprite(lifecycle.model.source,choice,frame);
    }
    if(!value&&sourceObject&&root.CrateToyOriginal&&(!sourceObject.named||['OVERLAY','TERRAIN'].includes(choice.category))){
     const original=lifecycle.model.originalObjects.find(o=>o.id===sourceObject.id);
     for(const [report,o] of [[getState().data,sourceObject],[lifecycle.baseline?.data,original||sourceObject]]){
      if(!report)continue;
      if(sourceObject.isRubble&&!sourceObject.initialRubble&&report===lifecycle.baseline?.data&&!original?.initialRubble)continue;
      value=root.CrateToyOriginal.moveSprite(report,o,type,frame);
      if(value)break;
     }
    }
    if(!value&&!sourceObject&&!color&&!slope&&facing===64)value=await root.CrateSimulationAssets.get(lifecycle.model.source,choice,{frame});
    if(!value&&root.CrateLiveObjects?.preview)value=await root.CrateLiveObjects.preview(lifecycle.model.source,choice,level,color,slope,facing);
    if(!value)throw Error(_t('该对象没有可显示的素材'));
    if(lifecycle.epoch===expected){
     entry.value=value;artRevision++;
     const option=$('simulationChoices').querySelector('[data-type="'+type+'"]');
     if(!sourceObject&&!color&&option&&!option.querySelector('img'))appendChoiceIcon(option,value,type);
     if(sourceObject){if(placementObject?.type===type)updateChoice();if(picking())syncCursor();}
     schedule();
    }
   })().catch(e=>{if(lifecycle.epoch===expected){artNotice=_t('预览素材暂不可用：')+_msg(e.message);sync();}});
   // Preserve failures as well, so an unavailable sprite cannot trigger one
   // request every animation frame. A new map/explicit retry resets this cache.
   while(cache.size>128)cache.delete(cache.keys().next().value);return null;
  }
  const sceneEnabled=()=>!getState().sceneMode||getState().sceneMode==='all';
  function blockedReasons(){
   const s=getState(),reasons=[];
   if(s.busy||lifecycle.loading)reasons.push(_t('正在加载地图，请稍候。'));
   if(!s.data)reasons.push(_t('请先加载地图。'));
   else if(!supported(s.data.metadata))reasons.push(_t('当前结果没有可编辑布局，请重新分析地图。'));
   if(!lifecycle.consider)reasons.push(_t('编辑需要打开“模拟放置结果”'));
   if(!sceneEnabled())reasons.push(_t('编辑需要将“场景”设为“开”'));
   if(stroke)reasons.push(_t('请先结束当前绘制。'));
   return reasons;
  }
  async function action(fn,label=null,remember=true){
   const reasons=blockedReasons();if(reasons.length){onBlocked?.(reasons);return false;}
   const epoch=lifecycle.epoch;
   try{
    const model=lifecycle.model||await ensure();
    if(epoch!==lifecycle.epoch||model!==lifecycle.model||!fn(model))return false;
    if(remember)editHistory?.record('simulation',label||_t('导入方案'));
    changed(label);save();queue();return true;
   }catch(error){if(epoch===lifecycle.epoch){message(error.message,true);sync();schedule();}return false;}
  }
  async function load(prepared,keepSimulation=false,relighting=false){
   if(relighting&&lifecycle.model){
    art=new Map();artRevision++;sceneUnits=null;pendingForeground=null;rendered=new Set();hover=null;
    publication.replaceLightingBaseline(prepared);sync();schedule();return;
   }
   const m=prepared.data.metadata,next=m.sourceSha256+':'+m.version;if(next===lifecycle.identity&&keepSimulation){
    const plan=prepared.artworkPlan??m.simulationPlan;
    visuals.reset(plan);styleStamp=styleKey(plan);rendered=new Set((plan?.placements||[]).map(p=>p.id));
    history.replaceState(null,'','maps.html?result='+encodeURIComponent(lifecycle.sourceUrl));return;
   }
   if(next!==lifecycle.identity){placementObject=null;resetCopyReturn();targetSelect.value='*';setClipboard(null);boxRange=boxCache=boxGesture=null;}publication.resetMap(prepared);sceneUnits=null;pendingForeground=null;art=new Map();artNotice='';rendered=new Set();stroke=null;hover=null;modifiers={ctrl:false,alt:false,shift:false};pointerClient=null;closeChoices();active=false;pendingCache=null;lastPlacement=null;banner.hidden=true;styleStamp='[]';
   try{pendingCache=root.CrateMapEditCache.read(localStorage,cacheKey());if(pendingCache){$('simulationCacheText').textContent=_t('发现已保存的编辑，是否恢复？');banner.hidden=false;}}catch{message(_t('这张地图的编辑缓存无法读取，可重新导入增量方案。'),true);}sync();
   if(supported(m)){
    const expected=lifecycle.epoch;
    // Prepare choices and the edit model without changing the selected mode or
    // applying a saved plan. ensure() shares the same in-flight preparation.
    ensure().then(()=>{if(lifecycle.epoch===expected)schedule();}).catch(error=>{if(lifecycle.epoch===expected&&error.name!=='AbortError'){message(error.message,true);schedule();}});
   }
  }
  async function open(){
   if(getState().busy)return;
   try{
    if(!lifecycle.model)await ensure();
    if(getState().editMode!=='place')return;
    active=true;if(!getState().borrowedTool)getState().incoming=null;sync();schedule();
   }catch(e){message(e.message,true);}
  }
  $('simulationConsider').onclick=async()=>{if(getState().busy||lifecycle.loading)return;finishStroke();await publication.toggleConsider();};
  $('simulationMoveIgnore').onchange=()=>{if(grab)grab.target=null;syncCursor();schedule();};
  $('simulationTool').onchange=()=>{resetCopyReturn();closeChoices();finishBox();cancelMove();manualPicker=false;sync();schedule();};$('simulationObject').onchange=()=>{if($('simulationObject').value!=='@object'){placementObject=null;$('simulationObject').querySelector('[value="@object"]')?.remove();}resetCopyReturn();manualPicker=false;updateChoice();sprite($('simulationObject').value,hover?.level||0);sync();schedule();};
  for(const control of [$('simulationShape'),methodSelect])control.onchange=()=>{finishStroke();sync();schedule();};
  if(editHistory){
   editHistory.register('simulation',{limit:100,prepare:()=>finishStroke(),ready:()=>!!lifecycle.model&&!getState().busy&&!lifecycle.loading&&lifecycle.consider&&sceneEnabled(),
    clearRedo:()=>lifecycle.model?.clearRedo(),undo:()=>action(m=>m.undo(),_t('撤销'),false),redo:()=>action(m=>m.redo(),_t('重做'),false)});
  }
  if(!editHistory){$('editUndo').onclick=()=>action(m=>m.undo(),_t('撤销'),false);$('editRedo').onclick=()=>action(m=>m.redo(),_t('重做'),false);}
  for(const [id,name,mode] of [
   ['simulationMine','mine','normal'],['simulationTrees','trees','normal'],['simulationWalls','walls','normal'],['simulationBridges','bridges','normal'],
   ['simulationBuildings','buildings','normal'],['simulationChronoBuildings','buildings','chrono'],
   ['simulationUnits','units','delete']
  ])$(id).onclick=e=>quickAction(e,(m,scope)=>m.quick(name,mode,scope));
  $('simulationReset').onclick=e=>quickAction(e,(m,scope)=>m.reset(scope));
  $('simulationImport').onclick=()=>$('simulationImportFile').click();
  async function backupModel(){
   if(!supported(getState().data?.metadata))return null;
   return lifecycle.model||await ensure();
  }
  function restorePlan(model,plan){
   const reasons=blockedReasons();
   if(reasons.length)throw Error(reasons.join(' '));
   if(model!==lifecycle.model)throw Error(_t('地图已切换'));
   if(model.import(plan)){
    editHistory?.record('simulation',_t('导入方案'));changed();save();queue();
   }
  }
  $('simulationRestoreCache').onclick=async()=>{
   const plan=pendingCache;if(!plan)return;let restored=false;
   await action(m=>{
    const restoreLabels=formation.prepareLabels(m,plan.formationLabels??[]);
    const edited=m.import(plan);restoreLabels();restored=true;return edited;
   });
   if(restored&&pendingCache===plan){banner.hidden=true;pendingCache=null;activateMode?.();sync();}
  };
  $('simulationDismissCache').onclick=()=>{banner.hidden=true;pendingCache=null;};
  document.addEventListener('click',async e=>{
   const control=e.target.closest?.('.exports a');
   if(!control)return;
   if(waiting()){e.preventDefault();e.stopImmediatePropagation();return;}
   if(!deferReport()||lifecycle.failed)return;
   e.preventDefault();e.stopImmediatePropagation();
   const expected=lifecycle.epoch,target=lifecycle.revision;
   await compute(false,true);
   if(lifecycle.epoch===expected&&lifecycle.revision===target&&lifecycle.applied===target&&lifecycle.consider&&!lifecycle.failed)control.click();
  },true);
  document.addEventListener('keydown',e=>{if(editHistory||!active||!lifecycle.consider||getState().busy||e.target.closest?.('input,select,textarea,[contenteditable="true"]'))return;if((e.ctrlKey||e.metaKey)&&['z','y'].includes(e.key.toLowerCase())){e.preventDefault();finishStroke();const redo=e.key.toLowerCase()==='y'||e.shiftKey;action(m=>redo?m.redo():m.undo(),redo?_t('重做'):_t('撤销'),false);}});
  const canvas=$('map'),enabled=()=>active&&lifecycle.consider&&sceneEnabled()&&lifecycle.model&&!getState().busy&&!lifecycle.loading;
  const pickerReady=()=>lifecycle.model&&!getState().busy&&!lifecycle.loading&&!getState().data?.metadata.previewOnly;
  const previewEnabled=()=>enabled()&&pickerReady();
  $('simulationToolChoice').setAttribute('aria-keyshortcuts','T Shift+T');$('simulationChoice').setAttribute('aria-keyshortcuts','Y Shift+Y');
  function shortcut(key,direction=1){
   if(!enabled())return false;
   if(key==='t'||key==='y'){
    const select=$(key==='t'?'simulationTool':'simulationObject');
    if(select.disabled||key==='y'&&$('simulationTool').value!=='place')return false;
    const available=[...select.options].filter(o=>!o.disabled&&!o.hidden&&(key==='t'||!lifecycle.model.choice(o.value)?.unplaceable)).map(o=>o.value);if(!available.length)return false;
    finishStroke();closeChoices();select.value=root.CrateDisplayModes.next(select.value,direction,available);select.dispatchEvent(new Event('change',{bubbles:true}));return true;
   }
   if(!drawingMethod(rangeTool())||!['q','w','e','r'].includes(key))return false;dismissPicker();finishStroke();
   methodSelect.value={q:'brush',w:'box',e:'box-game',r:'line'}[key];sync();schedule();return true;
  }
  function adjustSize(delta){
   if(!canAdjustSize())return false;finishStroke();$('simulationPlaceSize').value=Math.max(1,Math.min(15,brushSize()+delta));syncCursor();schedule();return true;
  }
  function canAdjustSize(){const method=drawingMethod(rangeTool());return !!(enabled()&&method&&!isBox(method));}
  function syncSizeControls(){
   const tool=rangeTool(),method=drawingMethod(tool),busy=getState().busy||lifecycle.loading||!lifecycle.consider||!sceneEnabled();
   const replacement=$('simulationReplaceUnits'),unit=selectedChoice()?.category==='UNITS'&&(!placementObject||M().isFormationUnit(placementObject,placementObject.type));
   replacement.disabled=busy||!unit||tool!=='place';
   if(!busy)replacement.title=unit?_t('自动替换时，空格按正常规则放置。'):_t('仅放置模拟单位时可用。');
   methodSelect.disabled=busy||!lifecycle.model||!method;
   $('simulationPlaceSize').disabled=methodSelect.disabled||isBox(method);
   $('simulationShapeLabel').hidden=false;$('simulationShape').disabled=$('simulationPlaceSize').disabled||tool==='place';
  }
  function areaFor(cell){return lifecycle.model.brush(cell.x,cell.y,stroke?.size||brushSize(),stroke?.shape||$('simulationShape').value);}
  function copyIgnores(){return returnToMove&&$('simulationMoveIgnore').checked;}
  function objectAnchor(cell){return grabOffset&&cell?{...cell,x:cell.x+grabOffset.x,y:cell.y+grabOffset.y}:cell;}
  function placementSettings(start){
   const choice=selectedChoice(),type=choice?.type;
   if(!choice)return null;
   const method=methodSelect.value;
   if(!isBox(method))start=objectAnchor(start);
   return {
    type,start,object:placementObject,ignoreObstacles:copyIgnores(),size:brushSize(),method,deferred:method!=='brush',replacement:$('simulationReplaceUnits').value,
    width:Math.max(...choice.footprint.map(([x])=>x))+1,
    height:Math.max(...choice.footprint.map(([,y])=>y))+1
   };
  }
  function* gridLine(start,end){
   const dx=end.x-start.x,dy=end.y-start.y,steps=Math.max(Math.abs(dx),Math.abs(dy));
   yield start;
   for(let i=1;i<=steps;i++)yield {x:start.x+Math.round(dx*i/steps),y:start.y+Math.round(dy*i/steps)};
  }
  function placementGridPoint(settings,cell){
   return {
    x:Math.round((cell.x-settings.start.x)/settings.width),
    y:Math.round((cell.y-settings.start.y)/settings.height)
   };
  }
  function worldPoint(point){const s=getState();return {x:(point.x-s.x)/s.scale,y:(point.y-s.y)/s.scale};}
  function boxCells(start,end){
   const s=getState(),left=Math.min(start.x,end.x)-1e-6,top=Math.min(start.y,end.y)-1e-6,right=Math.max(start.x,end.x)+1e-6,bottom=Math.max(start.y,end.y)+1e-6;
   const candidates=s.spatialIndex?.query(left,top,right,bottom)||s.cells.filter(c=>c.px>=left&&c.px<=right&&c.py>=top&&c.py<=bottom);
   return candidates.filter(c=>lifecycle.model.baseline.has(`${c.x},${c.y}`));
  }
  const gameBoxIndices=new WeakMap();
  function selectionCells(settings){
   if(settings.method!=='box-game'){const cells=boxCells(settings.boxStart,settings.boxEnd),last=settings.boxCell;return cells.length?cells:last&&lifecycle.model.baseline.has(`${last.x},${last.y}`)?[last]:[];}
   let index=gameBoxIndices.get(lifecycle.model);if(!index){index=root.CrateRegionStatistics.createSelectionIndex(getState().cells);gameBoxIndices.set(lifecycle.model,index);}
   return index.selectedCells('box-game',{game:settings.start},{game:settings.boxLast||settings.start});
  }
  function* placementTargets(settings,first,last,seen=new Map()){
   if(isBox(settings.method)){
    if(!settings.boxStart){yield settings.start;return;}
    const choice=settings.object||lifecycle.model.choice(settings.type),s=getState(),r=s.data.rendering,project=(x,y)=>{const c=s.lookup.get(`${x},${y}`);return c?{x:c.px,y:c.py}:{x:30*(x-y)+r.origin[0],y:15*(x+y-(settings.start.level||0))+r.origin[1]};};
    for(const c of root.CrateSimulationPlacement.boxTargets(settings,selectionCells(settings),{footprint:choice.footprint,building:choice.category==='STRUCTURES'||!!choice.rubble,project})){const p=`${c.x},${c.y}`;if(!seen.has(p)){seen.set(p,null);yield c;}}
    return;
   }
   const offset=Math.floor((settings.size-1)/2);
   for(const center of gridLine(first,last)){
    for(let dx=0;dx<settings.size;dx++)for(let dy=0;dy<settings.size;dy++){
     const x=settings.start.x+(center.x+dx-offset)*settings.width;
     const y=settings.start.y+(center.y+dy-offset)*settings.height;
     const position=`${x},${y}`;
     if(seen.has(position))continue;
     seen.set(position,null);
     yield {x,y};
    }
   }
  }
  function appendPlacements(settings,first,last){
   const targets=placementTargets(settings,first,last,settings.visited);
   // A brush commits immediately. Preserve its footprint before its own unit occupies the cell.
   const rememberCheck=settings.deferred?null:(x,y,{cells,onBridge})=>settings.visited.set(`${x},${y}`,{cells,onBridge});
   const lastHit=lifecycle.model.appendPlacements(settings.type,targets,settings,rememberCheck);
   notifySkipped(settings.scope,pointerClient);
   if(lastHit){lastPlacement=lastHit;onInteraction?.(lastHit);}
   return !!lastHit;
  }
  function addStroke(cell,point){
   if(isBox(stroke.method)){
    stroke.boxEnd=worldPoint(point);stroke.last=cell||stroke.last;
    stroke.boxCell=cell;
    if(cell)stroke.boxLast=cell;else{const r=getState().data.rendering,u=(stroke.boxEnd.x-r.origin[0])/30,v=(stroke.boxEnd.y-r.origin[1])/15+(stroke.start.level||0);stroke.boxLast={x:Math.round((u+v)/2),y:Math.round((v-u)/2)};}
    if(stroke.tool!=='place')stroke.area=new Set(selectionCells(stroke).map(c=>`${c.x},${c.y}`));
    return;
   }
   if(stroke.tool==='place'){
    const end=placementGridPoint(stroke,objectAnchor(cell));
    if(!stroke.deferred&&appendPlacements(stroke,stroke.last||end,end))changed();
    stroke.last=end;
    return;
   }
   if(stroke.last?.x===cell.x&&stroke.last?.y===cell.y)return;
   const fresh=[];
   if(stroke.deferred)stroke.area.clear();
   for(const center of gridLine(stroke.deferred?stroke.start:stroke.last||cell,cell)){
    for(const position of areaFor(center)){
     if(stroke.area.has(position))continue;
     stroke.area.add(position);
     if(!stroke.deferred)fresh.push(position);
    }
   }
   stroke.last=cell;
   if(!stroke.deferred&&fresh.length&&lifecycle.model.paint(fresh,stroke.tool,stroke.scope)){onInteraction?.(cell);changed();}
   notifySkipped(stroke.scope,pointerClient);
  }
  function finishStroke(commitLine=false){
   if(!stroke)return;
   const done=stroke;
   if(done.deferred&&commitLine&&enabled()){
    if(done.tool==='place'){
     lifecycle.model.beginPlacement();
     if(appendPlacements(done,{x:0,y:0},done.last))changed();
    }else{
     lifecycle.model.beginPaint(done.tool);
     if(done.area.size&&lifecycle.model.paint(done.area,done.tool,done.scope)){onInteraction?.(done.last);changed();}
     notifySkipped(done.scope,pointerClient);
    }
   }
   stroke=null;
   if(canvas.hasPointerCapture(done.id))canvas.releasePointerCapture(done.id);
   const edited=done.tool==='place'?lifecycle.model.endPlacement():lifecycle.model.endPaint();
   if(edited){const label=done.tool==='place'?_t('放置')+' · '+choiceLabel(done.object||lifecycle.model.choice(done.type)):_t({normal:'摧毁(留废墟)',chrono:'消除(无废墟)',magnet:'磁电抹除',restore:'恢复'}[done.tool]);editHistory?.record('simulation',label);save();}
   queue();
   sync();
   schedule();
   onInteractionEnd?.();
  }
  function consume(e){e.preventDefault();e.stopImmediatePropagation();}
  function cancelMove(notify=true){
   if(!grab)return false;
   const press=grab.press;grab=null;
   if(press&&canvas.hasPointerCapture(press.id))canvas.releasePointerCapture(press.id);
   if(notify)onMoveEnd?.();
   schedule();return true;
  }
  function moveHit(point,cell,scope,includeFixed=false,state=lifecycle.model.current()){
   const model=lifecycle.model,s=getState();
   const at=c=>state.occupants.get(c.x+','+c.y)||[];
   // Use the same occupied cells for map records, simulated placements and copies.
   const candidates=new Set([...at(cell),...model.rubbleAt(cell.x,cell.y,state)]);
   const deck=pick({x:point.x,y:point.y+60*s.scale});
   if(deck&&deck!==cell&&state.cells.get(deck.x+','+deck.y)?.bridge?.kind==='high'){
    for(const o of at(deck))if(o.onBridge)candidates.add(o);
   }
   let selected=null,priority=-1,nearest=Infinity;
   for(const o of candidates){
    if(!(includeFixed?model.selectable(o):model.movable(o))||!model.inOperationRegion(o,scope))continue;
    const rank=o.category==='INFANTRY'?3:o.wallOverlay||o.category==='OVERLAY'||o.isRubble||o.initialRubble||o.category==='RUBBLE'?0:o.category==='STRUCTURES'?1:2;
    let distance=0;
    if(o.category==='INFANTRY'){
     const origin=s.lookup.get(o.x+','+o.y);if(!origin)continue;
     const onDeck=o.onBridge&&state.cells.get(o.x+','+o.y)?.bridge?.kind==='high';
     distance=M().infantryHitDistance(o,(point.x-s.x)/s.scale-origin.px,(point.y-s.y)/s.scale-origin.py,onDeck);
     if(!Number.isFinite(distance))continue;
    }
    if(rank>priority||rank===priority&&distance<nearest){selected=o;priority=rank;nearest=distance;}
   }
   const overlay=selected||model.overlayAt(cell.x,cell.y,state);
   return overlay&&(includeFixed||model.movable(overlay))&&model.inOperationRegion(overlay,scope)?overlay:null;
  }
  function selectableMove(point,cell){
   return moveHit(point,cell,operationScope());
  }
  function finishBox(commit=false){
   if(!boxGesture)return false;
   const {id,range}=boxGesture;boxGesture=null;
   if(!commit){boxRange=range;boxCache=null;}
   if(id!==null&&canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
   return true;
  }
  function startMapPan(){
   if(boxGesture?.id!=null)finishBox();
   closeChoices();
   if(grab)grab.press=null;
   else{finishStroke();cancelPicker();}
   hover=null;pointerClient=null;syncCursor();schedule();
  }
  function endMapPan(e,click){
   let handled=false;
   if(click&&active&&returnToMove&&$('simulationTool').value==='place'){selectClipboardTool('move');handled=true;}
   if(click&&active&&effectiveTool()==='selectBox'){
    handled=finishBox();
    if(!handled&&boxRange){boxRange=null;boxCache=null;handled=true;}
   }
   if(click)cancelMove();
   updateModifiers(e);
   pointerClient={clientX:e.clientX,clientY:e.clientY};
   const p=pointer(e);hover=hit(p)?pick(p):null;syncCursor();schedule();
   return handled;
  }
  function moveTarget(cell){
   if(!grab||!cell)return null;
   const x=cell.x+grab.dx,y=cell.y+grab.dy;
   const cached=grab.target;
   if(cached?.x===x&&cached.y===y&&(!cached.aimAtInfantry||cached.pointer===pointerClient))return cached;
   const model=lifecycle.model,ignore=$('simulationMoveIgnore').checked;
   const aimAtInfantry=!ignore&&grab.object.footprint.length===1&&model.current().occupants.get(x+','+y)?.some(o=>o.category==='INFANTRY');
   const preferredId=aimAtInfantry&&pointerClient?(moveHit(pointer(pointerClient),cell,grab.scope)?.id??null):undefined;
   if(cached?.x!==x||cached.y!==y||cached.preferredId!==preferredId){
    grab.target={...model.moveCheck(grab.object,x,y,grab.scope,ignore,preferredId),x,y,aimAtInfantry,preferredId};
   }
   grab.target.pointer=pointerClient;
   return grab.target;
  }
  function beginMove(point,cell,e){
   const dropping=!!grab;
   if(!grab){
    const scope=operationScope(),object=moveHit(point,cell,scope);
    if(!object){if(scope&&moveHit(point,cell,null)){scope.skipped=true;notifySkipped(scope,e);}return;}
    grab={object,scope,dx:object.x-cell.x,dy:object.y-cell.y,revision:lifecycle.revision};
   }
   grab.press={id:e.pointerId,x:cell.x,y:cell.y,dropping,leftOrigin:false};
   canvas.setPointerCapture(e.pointerId);syncCursor();schedule();
  }
  function endMove(e){
   consume(e);
   const press=grab.press,point=pointer(e),cell=hit(point)?pick(point):null;
   grab.press=null;if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
   if(!cell||e.button!==0||(e.buttons&2)){syncCursor();schedule();return;}
   hover=cell;
   if(!press.dropping&&press.leftOrigin&&cell.x===press.x&&cell.y===press.y){
    cancelMove();
   }else if(press.dropping||cell.x!==press.x||cell.y!==press.y){
    const {object,scope}=grab,target=moveTarget(cell);
    if(target.filtered){scope.skipped=true;notifySkipped(scope,e);}
    if(target.allowed||target.x===object.x&&target.y===object.y){
     cancelMove(false);
     action(model=>model.moveObject(object,target.x,target.y,scope,$('simulationMoveIgnore').checked,target.preferredId),_t(target.exchange?'交换':'移动')+' · '+object.type);
     onMoveEnd?.();
    }
   }
   syncCursor();schedule();
  }
  function drawMovePreview(ctx,s){
   if(!hover)return;
   const o=grab?.object||moveHoverObject;if(!o)return;
   drawFootprint(ctx,s,o.footprint.map(([dx,dy])=>({x:o.x+dx,y:o.y+dy})),'restore',o.onBridge);
   const target=moveTarget(hover);if(!target)return;
   drawFootprint(ctx,s,target.cells,'place',target.onBridge);
   for(const {object,x,y,check} of target.exchange||[]){
    drawFootprint(ctx,s,check.cells,'place',check.onBridge);
    drawSprite(ctx,{...object,x,y,onBridge:check.onBridge,subcell:check.subcell,mapSubcell:check.mapSubcell},.52,null,s,object);
   }
   const c=s.lookup.get(target.x+','+target.y),from=s.lookup.get(o.x+','+o.y);
   if(!c||!from)return;
   const item={...o,x:target.x,y:target.y,onBridge:target.onBridge,subcell:target.subcell,mapSubcell:target.mapSubcell};
   const [dx,dy]=spriteOffset(o),[tx,ty]=spriteOffset(item);
   const x=s.x+(c.px+tx)*s.scale,y=s.y+(c.py+ty)*s.scale;
   ctx.save();ctx.lineCap='round';ctx.setLineDash([]);
   ctx.beginPath();ctx.moveTo(s.x+(from.px+dx)*s.scale,s.y+(from.py+dy)*s.scale);ctx.lineTo(x,y);
   ctx.strokeStyle='#101910';ctx.lineWidth=3;ctx.stroke();ctx.strokeStyle=target.allowed?'#00ff48':'#ff3030';ctx.lineWidth=1.5;ctx.stroke();
   ctx.fillStyle=ctx.strokeStyle;ctx.fillRect(x-2,y-2,4,4);ctx.restore();
   drawSprite(ctx,item,.52,null,s,o);
  }
  canvas.addEventListener('pointerdown',e=>{
   if(e.pointerType==='touch'&&getState().touchNavigationOnly)return;
   if(e.button===2&&temporary()==='eyedropper'&&(pickerPress||getState().ctrlPickerPreviewHidden)){consume(e);cancelPicker();return;}
   if(stroke?.deferred&&e.button===2){consume(e);finishStroke();return;}
   if(e.button!==0||stroke||pickerPress)return;
   updateModifiers(e);
   if(!enabled()&&!(pickerReady()&&picking()))return;
   pointerClient={clientX:e.clientX,clientY:e.clientY};
   const p=pointer(e),inside=hit(p),cell=inside?pick(p):null;
   const tool=picking()?'eyedropper':effectiveTool();
   if(!inside)return;
   if(boxGesture?.id!=null)return;
   const handle=tool==='selectBox'&&!boxGesture?resizeHandle(p):null;
   if(!cell&&!handle&&tool!=='eyedropper')return;
   const settings=tool==='place'?placementSettings(cell):null;
   if(tool==='place'&&!settings)return;
   consume(e);
   hover=cell;
   if(tool==='selectBox'){
    if(boxGesture){
     boxGesture.id=e.pointerId;boxGesture.finishOnRelease=true;dragBox(p,cell);
    }else{
     boxGesture={id:e.pointerId,clientX:e.clientX,clientY:e.clientY,start:cell,at:worldPoint(p),range:boxRange,handle,finishOnRelease:false};
     if(!handle)selectBounds(cell.x,cell.y,cell.x,cell.y);
    }
    canvas.setPointerCapture(e.pointerId);syncCursor();schedule();return;
   }
   if(tool==='paste'){
    const target=pasteTarget(cell),scope=operationScope();
    if(target?.allowed){
     if(target.line)pasteMeasurement(target.line);
     else action(model=>model.pasteObjects(clipboard,cell.x,cell.y,scope,$('simulationMoveIgnore').checked),_t('粘贴'));
    }
    if(target?.filtered&&scope){scope.skipped=true;notifySkipped(scope,e);}
    syncCursor();schedule();return;
   }
   if(tool==='move'){beginMove(p,cell,e);return;}
   if(tool==='eyedropper'){
    if(sizedCtrlPicker()){
     pickerPress={id:e.pointerId,point:p,cell,clientX:e.clientX,clientY:e.clientY,moved:false};getState().ctrlPickerPreviewHidden=true;
     canvas.setPointerCapture(e.pointerId);syncCursor();schedule();
    }else takeSample(p,cell);
    return;
   }
   lifecycle.cancelTimer();
   stroke={id:e.pointerId,tool,last:null,scope:operationScope()};
   if(tool==='place'){
    Object.assign(stroke,settings,{visited:new Map(),boxStart:worldPoint(p),boxEnd:worldPoint(p)});
    if(!stroke.deferred)lifecycle.model.beginPlacement();
   }else{
    const method=drawingMethod(tool);
    Object.assign(stroke,{start:cell,size:brushSize(),
     shape:$('simulationShape').value,method,deferred:method!=='brush',boxStart:worldPoint(p),boxEnd:worldPoint(p),area:new Set()});
    if(!stroke.deferred)lifecycle.model.beginPaint(tool);
   }
   addStroke(cell,p);
   canvas.setPointerCapture(e.pointerId);
   sync();
   schedule();
  },true);
  canvas.addEventListener('pointermove',e=>{
   if(e.pointerType==='touch'&&getState().touchNavigationOnly)return;
   // A second mouse button changes buttons on pointermove; it does not emit
   // another pointerdown while the first button is still held.
   if((e.buttons&2)&&temporary()==='eyedropper'&&(pickerPress||getState().ctrlPickerPreviewHidden)){consume(e);cancelPicker();return;}
   if(pickerPress?.id===e.pointerId&&Math.hypot(e.clientX-pickerPress.clientX,e.clientY-pickerPress.clientY)>4)pickerPress.moved=true;
   if(stroke&&stroke.id!==e.pointerId)return;
   if(stroke?.deferred&&(e.buttons&2)){consume(e);finishStroke();return;}
   updateModifiers(e);
   pointerClient={clientX:e.clientX,clientY:e.clientY};
   const p=pointer(e),cell=hit(p)?pick(p):null;
   moveBoxPointer(e,p,cell);
   const press=grab?.press;
   if(press?.id===e.pointerId&&!press.dropping&&!press.leftOrigin){
    const leftOrigin=c=>!!c&&(c.x!==press.x||c.y!==press.y);
    press.leftOrigin=leftOrigin(cell)||!!e.getCoalescedEvents?.().some(sample=>{
     const point=pointer(sample);return hit(point)&&leftOrigin(pick(point));
    });
   }
   const moved=hover?.x!==cell?.x||hover?.y!==cell?.y;
   hover=cell;
   if(stroke){consume(e);if(cell||isBox(stroke.method))addStroke(cell,p);}
   syncCursor();
   if((previewEnabled()||pickerReady()&&picking())&&(moved||stroke?.deferred||boxGesture||active&&effectiveTool()==='move'))schedule();
  },true);
  canvas.addEventListener('pointerup',e=>{
   if(copyPress?.id===e.pointerId){
    const press=copyPress;copyPress=null;consume(e);
    if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
    const point=pointer(e),cell=hit(point)?pick(point):null;
    if(cell&&e.button===0&&(cell.x!==press.x||cell.y!==press.y)){
     const a=objectAnchor(cell),o=placementObject,scope=operationScope();
     action(m=>m.pasteObjects({items:[o],x:o.x,y:o.y},a.x,a.y,scope,copyIgnores()),_t('复制'));
    }
    syncCursor();schedule();return;
   }
   if(boxGesture?.id===e.pointerId){
    consume(e);const p=pointer(e);moveBoxPointer(e,p,hit(p)?pick(p):null);
    if(boxGesture.finishOnRelease)finishBox(true);
    else{
     // The first click leaves the opposite vertex or handle attached to the pointer.
     boxGesture.id=null;
     if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
    }
    syncCursor();schedule();return;
   }
   if(grab?.press?.id===e.pointerId){endMove(e);return;}
   if(pickerPress?.id===e.pointerId){
    consume(e);const pending=pickerPress;pickerPress=null;
    if(canvas.hasPointerCapture(pending.id))canvas.releasePointerCapture(pending.id);
    if(e.button===0&&!(e.buttons&2)&&!pending.moved&&temporary()==='eyedropper')takeSample(pending.point,pending.cell);
    else getState().ctrlPickerPreviewHidden=false;
    syncCursor();schedule();return;
   }
   if(!stroke||stroke.id!==e.pointerId)return;
   consume(e);
   const commitLine=stroke.deferred&&e.button===0&&!(e.buttons&2);
   if(commitLine){
    const p=pointer(e),cell=hit(p)?pick(p):null;
    if(cell||isBox(stroke.method))addStroke(cell,p);
   }
   finishStroke(commitLine);
  },true);
  canvas.addEventListener('contextmenu',e=>{if(stroke?.deferred){consume(e);finishStroke();}},true);
  canvas.addEventListener('dblclick',e=>{if(enabled()||pickerReady()&&picking()){e.preventDefault();e.stopImmediatePropagation();}},true);
  const cancel=()=>{copyPress=null;finishBox();cancelMove();finishStroke();hover=null;pointerClient=null;manualPicker=pickerDismissed=false;modifiers={ctrl:false,alt:false,shift:false};cancelPicker();syncCursor();schedule();};canvas.addEventListener('pointercancel',cancel,true);canvas.addEventListener('lostpointercapture',e=>{if(stroke||boxGesture?.id===e.pointerId||pickerPress||grab?.press)cancel();},true);canvas.addEventListener('pointerleave',()=>{if(!stroke&&!pickerPress){hover=null;pointerClient=null;syncCursor();schedule();}});window.addEventListener('blur',cancel);document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});window.addEventListener('pagehide',()=>finishStroke());
  function tankSlope(item,c){return item.type==='MTNK'&&!item.onBridge?c.slope||0:0;}
  function spriteOffset(item){
   const [dx,dy]=item.category==='INFANTRY'?(item.fields?({2:[15,0],3:[-15,0],4:[0,7]})[item.mapSubcell??Number(item.fields[5])]:M().infantryOffsets[item.subcell])||[0,0]:[0,0];
   return [dx,dy-(item.onBridge?60:0)];
  }
  function objectSprite(o,level=0){
   const type=o.wallOverlay||o.type;
   if(o.wallOverlay||o.category==='OVERLAY')return sprite(type,level,o.frame??(o.ore?11:0),'',0,64,{...o,type,category:'OVERLAY'});
   const src=definitionForArt(o)||o;
   return sprite(type,level,0,'',0,src.facing??64,M().isRubble(o)?{...src,isRubble:true}:src);
  }
  function placementSprite(item,c,frame){
   if(item.template||item.named||M().isRubble(item))return objectSprite(item,c.level);
   const color=colorAt(item.type,item.x,item.y),slope=tankSlope(item,c),facing=item.type==='MTNK'?item.facing??64:64;
   return sprite(item.type,c.level,frame,color,slope,facing)||(color?sprite(item.type,c.level,frame,'',slope,facing):null);
  }
  function moveOverlayFrame(object,x,y,type,layout){
   let frame=object.frame??(object.named?(object.ore?11:0):layout.cells.get(object.x+','+object.y)?.overlayData??0);
   if(!/^(yes|true|1)$/i.test(lifecycle.model.source.rules[type]?.WALL))return frame;
   frame&=~15;
   for(const [dx,dy,bit] of [[0,-1,1],[1,0,2],[0,1,4],[-1,0,8]]){
    const k=(x+dx)+','+(y+dy),neighbor=layout.cells.get(k);
    const moving=object===grab?.object,vacated=moving&&x+dx===object.x&&y+dy===object.y&&!object.wallOverlay;
    if(!vacated&&neighbor?.overlayName===type||layout.occupants.get(k)?.some(o=>(!moving||o.id!==object.id)&&o.wallOverlay===type))frame|=bit;
   }
   return frame;
  }
  function definitionForArt(item){return lifecycle.model.templateObject(item.template);}
  function drawSprite(ctx,item,opacity,layout=null,s=getState(),moving=null){
   const key=item.x+','+item.y,c=s.lookup.get(key);if(!c)return;
   const choice=lifecycle.model.choice(item.type);
   const frame=choice?.category==='OVERLAY'?(choice.ore?11:(layout||lifecycle.model.current()).cells.get(key)?.overlayData||0):0;
   let value;
   if(moving&&(moving.wallOverlay||moving.category==='OVERLAY')){
    const type=moving.wallOverlay||moving.type,variant=moveOverlayFrame(moving,item.x,item.y,type,layout||lifecycle.model.current());
    const preset=moving.placed&&!moving.named&&moving.category==='OVERLAY';
    value=sprite(type,c.level,variant,'',0,64,preset?null:{...moving,type,category:'OVERLAY'});
   }else if(item.category==='RUBBLE'||item.isRubble||item.initialRubble){
    const original=definitionForArt(item)||moving||item;
    value=sprite(item.type,c.level,0,'',0,64,{...original,isRubble:true});
   }else if(item.tree||item.category==='TERRAIN'){
    value=sprite(item.type,c.level,0,'',0,64,moving||item);
   }else if(item.named){
    value=sprite(item.type,c.level,0,'',0,item.facing??64,item);
   }else if(item.template){
    value=sprite(item.type,c.level,0,'',0,64,definitionForArt(item));
   }else if(moving&&(moving.named||!moving.placed)){
    value=sprite(item.type,c.level,0,'',0,64,moving);
   }else value=placementSprite(item,c,frame);
   if(!value)return;
   const [dx,dy]=spriteOffset(item),x=s.x+(c.px+value.x+dx)*s.scale,y=s.y+(c.py+value.y+dy)*s.scale;
   ctx.globalAlpha=opacity;ctx.drawImage(value.image,x,y,value.image.width*s.scale,value.image.height*s.scale);ctx.globalAlpha=1;
  }
  function drawScene(ctx,s,area){
   if(!lifecycle.model||!lifecycle.consider||lifecycle.failed||!$('objects').checked)return;
   if(sceneUnits?.model!==lifecycle.model||sceneUnits.revision!==lifecycle.revision){
    const items=[];lifecycle.model.eachPlacement(p=>{if(['MTNK','HYD','YHVR'].includes(p.type))items.push(p);});items.sort((a,b)=>a.x+a.y-b.x-b.y||a.x-b.x);sceneUnits={model:lifecycle.model,revision:lifecycle.revision,items};
   }
   ctx.save();ctx.beginPath();ctx.rect(area.x,area.y,area.w,area.h);ctx.clip();ctx.imageSmoothingEnabled=false;
   for(const item of sceneUnits.items){const c=s.lookup.get(item.x+','+item.y);if(!c)continue;const x=s.x+c.px*s.scale,y=s.y+c.py*s.scale,margin=160*s.scale;if(x+margin<area.x||x-margin>area.x+area.w||y+margin<area.y||y-margin>area.y+area.h)continue;drawSprite(ctx,item,s.objectOpacity??1,null,s);}
   ctx.restore();
  }
  function drawPendingPlacements(ctx,s,area){
   if(!$('objects').checked){pendingForeground=null;return;}
   const density=Math.hypot(ctx.getTransform().a,ctx.getTransform().b)||1;
   const stamp=[lifecycle.model,lifecycle.revision,rendered,artRevision,getRegionMembership?.(),s.x,s.y,s.scale,s.objectOpacity??1,area.x,area.y,area.w,area.h,density];
   if(!pendingForeground||stamp.some((v,i)=>v!==pendingForeground.stamp[i])){
    const previous=pendingForeground;
    let items=previous?.items;
    if(!previous||previous.stamp[0]!==stamp[0]||previous.stamp[1]!==stamp[1]||previous.stamp[2]!==stamp[2]){
     items=[];lifecycle.model.eachPlacement(p=>{if(!rendered.has(p.id))items.push(p);});
     items.sort((a,b)=>a.x+a.y-(a.category==='RUBBLE'?.4:0)-b.x-b.y+(b.category==='RUBBLE'?.4:0)||a.x-b.x);
    }
    if(!items.length){pendingForeground={stamp,items,image:null};return;}
    const image=previous?.image||document.createElement('canvas');
    image.width=Math.ceil(area.w*density);image.height=Math.ceil(area.h*density);
    const target=image.getContext('2d');target.setTransform(density,0,0,density,-area.x*density,-area.y*density);target.imageSmoothingEnabled=false;
    for(const item of items)drawSprite(target,item,s.objectOpacity??1,null,s);
    // This is only a viewport-sized transient preview, not another full-map
    // bitmap. Tile arrivals can reuse it until the displayed plan changes.
    pendingForeground={stamp,items,image};
   }
   if(pendingForeground.image)ctx.drawImage(pendingForeground.image,area.x,area.y,pendingForeground.image.width/density,pendingForeground.image.height/density);
  }
  const flatDeck=[[[0,-15],[30,0],[0,15],[-30,0]]];
  function operationRings(s,c,onBridge=false){
   const x=s.x+c.px*s.scale,y=s.y+(c.py-(onBridge?60:0))*s.scale;
   const rings=onBridge?flatDeck:root.CrateMapRenderer.surface(c);
   return rings.map(ring=>ring.map(([dx,dy])=>[x+dx*s.scale,y+dy*s.scale]));
  }
  function drawFootprint(ctx,s,cells,tool,onBridge=false){
   for(const p of cells){
    const c=s.lookup.get(`${p.x},${p.y}`);if(!c)continue;
    const rings=operationRings(s,c,p.onBridge??onBridge);if(!rings.length)continue;
    const color=tool==='place'?(p.allowed?'#58ed8c':'#ff606b'):tool==='restore'?'#62c5ff':tool==='magnet'?'#d989ff':'#ffb861';
    root.CrateOccupancyOverlay.path(ctx,rings,Math.min(5,4.5*s.scale));
    ctx.fillStyle=color+'30';ctx.fill('evenodd');ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();
   }
  }
  function drawPlacementPreview(ctx,s){
   const settings=stroke||placementSettings(hover);
   if(!settings)return;
   const end=stroke?.last||{x:0,y:0},start=settings.deferred?{x:0,y:0}:end;
   const choice=settings.object||lifecycle.model.choice(settings.type),layout=visibleLayout(),scope=stroke?.scope||operationScope();
   for(const {x,y} of placementTargets(settings,start,end)){
    if(!lifecycle.model.inOperationRegion(choice,scope,x,y))continue;
    const painted=stroke?.visited.get(`${x},${y}`);
    const check=painted||lifecycle.model.placementCheck(settings.type,x,y,{...settings,state:layout});
    if(!painted)drawSprite(ctx,{...choice,x,y,facing:choice.facing??settings.facing,onBridge:check.onBridge,subcell:check.subcell},.38,layout,s,settings.object);
    drawFootprint(ctx,s,check.cells,'place',check.onBridge);
   }
  }
  function drawSelectionBox(ctx,s){
   if(!stroke||!isBox(stroke.method))return;const a=stroke.boxStart,b=stroke.boxEnd;let points;
   if(stroke.method==='box-game'){
    const end=stroke.boxLast||stroke.start,x0=Math.min(stroke.start.x,end.x)-.5,x1=Math.max(stroke.start.x,end.x)+.5,y0=Math.min(stroke.start.y,end.y)-.5,y1=Math.max(stroke.start.y,end.y)+.5,r=s.data.rendering;
    points=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]].map(([x,y])=>[s.x+(30*(x-y)+r.origin[0])*s.scale,s.y+(15*(x+y-(stroke.start.level||0))+r.origin[1])*s.scale]);
   }else points=[[a.x,a.y],[b.x,a.y],[b.x,b.y],[a.x,b.y]].map(([x,y])=>[s.x+x*s.scale,s.y+y*s.scale]);
   const perimeter=points.reduce((sum,p,i)=>sum+Math.hypot(p[0]-points[(i+1)%4][0],p[1]-points[(i+1)%4][1]),0);
   ctx.save();ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();const dash=Math.max(5,perimeter/96);ctx.setLineDash([dash,dash*.7]);ctx.strokeStyle='#050a0b';ctx.lineWidth=4;ctx.stroke();ctx.strokeStyle=stroke.tool==='restore'?'#62c5ff':stroke.tool==='magnet'?'#d989ff':'#ffd074';ctx.lineWidth=2;ctx.stroke();ctx.restore();
  }
  function drawBoxOutline(ctx,s,outline,color,source=false,fill=false){
   ctx.save();ctx.translate(s.x,s.y);ctx.scale(s.scale,s.scale);
   if(fill){ctx.fillStyle='rgba(85,200,255,.14)';ctx.fill(outline.path);}
   ctx.lineJoin='round';ctx.lineWidth=2/s.scale;ctx.strokeStyle=color;
   if(source)ctx.setLineDash([6/s.scale,4/s.scale]);
   ctx.stroke(outline.path);ctx.restore();
  }
  function drawToolPreview(ctx,s,tool){
   const method=drawingMethod(tool);
   if(tool==='selectBox'){
    if(boxRange)drawBoxOutline(ctx,s,outlineFor(boxRange),'#82dcff',false,true);
    if(hover){
     const rings=operationRings(s,hover);
     if(rings.length){
      ctx.save();root.CrateOccupancyOverlay.path(ctx,rings,0);
      ctx.strokeStyle='#18313e';ctx.lineWidth=3;ctx.stroke();
      ctx.strokeStyle='#d2f7ff';ctx.lineWidth=1.5;ctx.stroke();ctx.restore();
     }
    }
   }else if(tool==='paste'){
    if(clipboard?.width)drawBoxOutline(ctx,s,outlineFor(clipboard),'#82dcff',true);
    const target=pasteTarget(hover);
    if(target?.line&&target.allowed){
     const [a,b]=target.line;ctx.beginPath();ctx.moveTo(s.x+a.px*s.scale,s.y+a.py*s.scale);ctx.lineTo(s.x+b.px*s.scale,s.y+b.py*s.scale);ctx.strokeStyle='#a9f9ff';ctx.stroke();
    }else if(target?.cells){
     for(const o of clipboard.items){const x=hover.x+o.x-clipboard.x,y=hover.y+o.y-clipboard.y;drawSprite(ctx,{...o,x,y},.52,null,s,o);}
     drawFootprint(ctx,s,target.cells,'place');
     if(clipboard.width)drawBoxOutline(ctx,s,outlineFor(clipboard,hover.x,hover.y),'#f7e6ab');
    }
   }else if(tool==='move')drawMovePreview(ctx,s);
   else if(tool==='place')drawPlacementPreview(ctx,s);
   else{
    const scope=stroke?.scope||operationScope();
    const cells=[...(stroke?.area||(isBox(method)?lifecycle.model.brush(hover.x,hover.y,1):areaFor(hover)))].filter(p=>!scope||scope.allows(p)).map(p=>{const [x,y]=p.split(',').map(Number);return {x,y};});
    drawFootprint(ctx,s,cells,tool);
   }
   drawSelectionBox(ctx,s);
  }
  function draw(ctx){
   if(pickerReady()&&picking()){
    const s=getState(),area=getArea();
    if(lifecycle.consider&&(!s.sceneMode||s.sceneMode==='all')){ctx.save();ctx.imageSmoothingEnabled=false;drawPendingPlacements(ctx,s,area);ctx.restore();}
    if(active&&hover&&pickerRangeVisible()){
     const s=getState(),area=getArea();ctx.save();ctx.beginPath();ctx.rect(area.x,area.y,area.w,area.h);ctx.clip();ctx.imageSmoothingEnabled=false;
     drawToolPreview(ctx,s,rangeTool());ctx.restore();
    }
    return;
   }
   if(!lifecycle.model||lifecycle.failed)return;const s=getState(),area=getArea();ctx.save();ctx.beginPath();ctx.rect(area.x,area.y,area.w,area.h);ctx.clip();ctx.imageSmoothingEnabled=false;
   // Foreground-only marks do not invalidate the expensive cached map/heatmap.
   // Off-screen changes (e.g. bulk tree removal) need no drawing work.
   if(lifecycle.consider&&probabilityPending()){
    ctx.strokeStyle='#ffd074';ctx.fillStyle='rgba(255,208,116,.12)';ctx.lineWidth=2;ctx.setLineDash([4,3]);
    for(const key of dirtyCells){
     const c=s.lookup.get(key);if(!c)continue;
     const x=s.x+c.px*s.scale,y=s.y+c.py*s.scale,pad=60*s.scale;
     if(x+pad<area.x||x-pad>area.x+area.w||y+pad<area.y||y-pad>area.y+area.h)continue;
     root.CrateOccupancyOverlay.path(ctx,operationRings(s,c),0);ctx.fill('evenodd');ctx.stroke();
    }
    ctx.setLineDash([]);
   }
   if(lifecycle.consider&&(!s.sceneMode||s.sceneMode==='all'))drawPendingPlacements(ctx,s,area);
   if(!previewEnabled()||!hover&&!stroke?.deferred&&!(boxRange&&effectiveTool()==='selectBox'||clipboard?.width&&effectiveTool()==='paste')){ctx.restore();return;}const tool=stroke?.tool||effectiveTool();
   drawToolPreview(ctx,s,tool);
   ctx.restore();
  }
  for(const name of ['keydown','keyup'])document.addEventListener(name,e=>{
   if(name==='keyup'&&['Control','Alt','Shift'].includes(e.key)){updateModifiers(e);return;}
   if(e.target.closest?.('input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable="true"]')||document.querySelector('dialog[open]'))return;
   if(['Control','Alt','Shift'].includes(e.key)){if(e.key==='Alt')e.preventDefault();updateModifiers(e);}
  });
  if(editHistory)editHistory.subscribe(sync);else sync();
  window.addEventListener('crate:resource-busy',sync);
  function applyFormation(type,ids,existing=[],basePlan){
   const reasons=blockedReasons();if(reasons.length)throw Error(reasons.join('\n'));
   const model=lifecycle.model;
   if(!model)throw Error(_t('无法采用此布阵，请重新搜索。'));
   if(!model.adoptFormation(type,ids,existing,basePlan))return;
   const label=_t('采用 Buff 布阵');editHistory?.record('simulation',label);changed(label);save();queue();schedule();
  }
  return {clipboardKey,setClipboard,get clipboardContext(){return active&&clipboardTool()?{mode:$('simulationTool').value,selection:$('simulationTool').value==='selectBox'?boxSelection():singleClip(clipboard)?null:clipboard}:null;},backupModel,restorePlan,saveEdits:save,cancelBox:()=>finishBox(),cancelMove,startMapPan,endMapPan,refreshTargets,applyFormation,drawFormationUnit:(ctx,item,s)=>drawSprite(ctx,item,.57,null,s),get formationRevision(){return lifecycle.revision;},shortcut,adjustSize,cancelPicker,togglePicker,dismissPicker,get canAdjustSize(){return canAdjustSize();},get pickerMode(){return picking()?(modifiers.ctrl&&pickerRangeVisible()?'range':'pick'):'';},refreshCursor:syncCursor,refreshPointer,load,sync,syncActivity,draw,drawScene,blockedReasons,open,refreshColors,getSources,prewarm:publication.prewarm,whenLayoutReady:publication.whenLayoutReady,cancelInteraction:()=>{closeChoices();cancel();},get liveReady(){return liveReady();},get pointerClient(){return pointerClient;},get lastPlacement(){return lastPlacement;},get waiting(){return waiting();},beforeLoad:()=>{finishBox();cancelMove();cancelPicker();finishStroke();publication.beforeLoad();},loadFailed:publication.loadFailed,close:()=>{resetCopyReturn();finishBox();cancelMove();active=false;closeChoices();finishStroke();sync();},get active(){return active;},get hasMoveTarget(){return !!grab;},get dragging(){return !!stroke;},getSource:async()=>{await ensure();return lifecycle.model.source;},get model(){return lifecycle.model;},get baselineUrl(){return lifecycle.sourceUrl;},get editedUrl(){return lifecycle.edited?.url;},get considered(){return lifecycle.consider;},get pending(){return pending();},get computing(){return !!lifecycle.running;},get previewReady(){return [...art.values()].some(v=>!!v.value);},recompute:publication.recompute};
 }
 root.CrateSimulationUI={create};
})(globalThis);
