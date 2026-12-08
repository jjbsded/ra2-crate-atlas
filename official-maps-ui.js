/* Searchable, offline official maps. Shared entries retain both original files. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const names=typeof module!=='undefined'?require('./official-map-names.js'):root.CrateOfficialMapNames;
 // Search both languages independently of the currently displayed label.
 const english=_i18n?.messages||root.CrateEnglish||{};
 const versions={ra2:_t('原版'),yr:_t('尤复')};
 const climateNames={TEMPERATE:'温和',SNOW:'雪地',URBAN:'城市',NEWURBAN:'新城市',DESERT:'沙漠',LUNAR:'月球'};
 const climates=Object.fromEntries(Object.entries(climateNames).map(([id,name])=>[id,_t(name)]));
 const normalize=value=>String(value||'').normalize('NFKC').trim().toLocaleLowerCase('zh-CN').normalize('NFD').replace(/u\u0308/g,'v').replace(/\p{M}/gu,'').replace(/[’‘]/g,"'");
 const compact=value=>value.replace(/[\s'".,，。:：_\-–—]/g,'');
 const searchIndex=new WeakMap();
 const menuVersions=entry=>entry.menuVersions||Object.keys(entry.variants).filter(v=>(entry.sources?.length?entry.sources.some(s=>s.version===v&&s.nativeMenu!==false):entry.variants[v].nativeMenu!==false));
 function index(entry){
  if(!searchIndex.has(entry)){
    const text=normalize([entry.name,entry.label,...(entry.names||[entry.name]).flatMap(name=>[name,english[name],...(names?.aliases.get(name)||[])]),...(entry.modeNames||[entry.modeName]).flatMap(m=>[m,english[m]]),climateNames[entry.theater],english[climateNames[entry.theater]],...(entry.sources||[]).map(s=>s.file),...menuVersions(entry).flatMap(v=>[entry.variants[v].file,v,versions[v],v==='yr'?'尤里 尤复 尤里的复仇 Yuri Revenge':'原版 红警2 Red Alert 2'])].join(' '));
   searchIndex.set(entry,{text,compact:compact(text)});
  }
  return searchIndex.get(entry);
 }
 const label=entry=>_i18n?.officialLabel(entry)||entry.label;
 const supported=(entry,version='all')=>Object.entries(entry.variants).some(([v,s])=>(!versions[version]||v===version)&&!s.unsupportedReason);
 function searchMaps(maps,{query='',version='all',mode='all',maxPlayers='all',theater='all',onlySupported=false}={}){
  const words=normalize(query).split(/\s+/).filter(Boolean);
  return maps.filter(e=>{
   const menus=menuVersions(e);
   if(version==='shared'&&menus.length!==2||versions[version]&&!menus.includes(version)||mode!=='all'&&!(e.modes||[e.mode]).includes(mode)||onlySupported&&!supported(e,version))return false;
   if(maxPlayers!=='all'&&e.players[1]!==Number(maxPlayers)||theater!=='all'&&e.theater!==theater)return false;
   const haystack=index(e);
   return words.every(word=>haystack.text.includes(word)||compact(word)&&haystack.compact.includes(compact(word)));
  });
 }
 function preferredVersion(entry,preferred){return entry.variants[preferred]?preferred:entry.variants.yr?'yr':'ra2';}
 const modePriority={standard:0,teamgame:1,navalwar:2,megawealth:3,duel:4,meatgrind:5,cooperative:6};
 function sortMaps(maps,sort='default',version='all'){
  const source=e=>e.variants[version]||e.variants.yr||e.variants.ra2,menu=e=>source(e)?.menuOrder??e.menuOrder??0;
  const priority=e=>Math.min(...(e.modes?.length?e.modes:[e.mode]).map(mode=>modePriority[mode]??7));
  const fallback=(a,b)=>priority(a)-priority(b)||Number(source(a)?.nativeMenu===false)-Number(source(b)?.nativeMenu===false)||menu(a)-menu(b)||a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id);
  const pinyin=e=>names?.pronunciations.get(e.name)||e.name;
  const comparators={pinyin:(a,b)=>pinyin(a).localeCompare(pinyin(b),'en'),english:(a,b)=>(a.englishName||english[a.name]||a.name).localeCompare(b.englishName||english[b.name]||b.name,'en'),players:(a,b)=>a.players[1]-b.players[1],area:(a,b)=>a.size[0]*a.size[1]-b.size[0]*b.size[1],theater:(a,b)=>Object.keys(climates).indexOf(a.theater)-Object.keys(climates).indexOf(b.theater)};
  // Keep independent engine editions of the same map/mode together, even
  // when their area or menu position differs. Sort each family by its YR row.
  const families=new Map();for(const entry of maps){const key=JSON.stringify([normalize(entry.name),priority(entry)]);if(!families.has(key))families.set(key,[]);families.get(key).push(entry);}
  const groups=[...families.values()].map(group=>group.sort((a,b)=>Number(menuVersions(b).includes('yr'))-Number(menuVersions(a).includes('yr'))||fallback(a,b)));
  const compare=comparators[sort];groups.sort((a,b)=>(compare?compare(a[0],b[0]):0)||fallback(a[0],b[0]));return groups.flat();
 }
 function pickerResources(){
  return root.CrateResourceUI?.pickerResources?.()||{ready:{ra2:true,yr:true},theatersByVersion:root.CrateWebConfig?.theatersByVersion};
 }
 const ruleLabels={...versions,directory:'MOD'};
 function setRuleOptions(select,automatic,manual,includeMod){
  select.replaceChildren(new Option(_t`自动:${ruleLabels[automatic]}`,'auto'));
  for(const [key,label] of Object.entries(ruleLabels))if(key!=='directory'||includeMod)select.add(new Option(label,key));
  select.value=manual||'auto';
 }
 function assess(resources,theater,requested,sourceCheck=()=>true){
  function problem(version){
   const directory=version==='directory',engine=directory?resources.mod?.engineVersion:version;
   if(!(directory?resources.mod?.ready:resources.ready?.[version]))return {reason:'resources',canKeep:false};
   const climates=resources.theatersByVersion?.[engine];
   if(theater&&climates&&!climates.includes(theater))return {reason:'theater',canKeep:false};
   const result=sourceCheck(version);
   if(result===true)return null;
   return result&&typeof result==='object'?result:{reason:result||'edition',canKeep:true};
  }
  const issue=problem(requested);if(!issue)return {version:requested};
  const alternative=['yr','ra2','directory'].find(v=>!problem(v));
  return {version:requested,theater,reason:issue.reason,canKeep:issue.canKeep,alternative,marker:alternative?_t('[需切换版本]'):_t('[不支持]')};
 }
 function setMapTitle(element,name,check){
  element.textContent=name;
  if(!check?.marker)return;
  const mark=document.createElement('span');mark.className='map-compatibility';mark.textContent=check.marker;
  element.append(' ',mark);
 }
 async function confirmVersion(check,anchor,event){
  if(!check.marker)return check.version;
  const labels={ra2:_t('内置原版'),yr:_t('内置尤复'),directory:'MOD'};
  const from=labels[check.version],to=labels[check.alternative];
  let reason;
  if(check.reason==='theater'){
   const climate=climates[check.theater]?climates[check.theater]+' ('+check.theater+')':check.theater;
   reason=_t`${from}不支持此地图的气候：${climate}。`;
  }else if(check.reason==='resources')reason=_t`${from}的分析资源尚未就绪。`;
  else if(check.reason==='edition')reason=_t`此地图没有针对${from}验证过的版本。`;
  else reason=check.reason;
  const question=to?reason+' '+_t`是否从${from}切换到${to}的规则和素材打开？`:reason;
  const result=await root.CrateMapDisplayControls.promptAt({
   host:anchor.closest('dialog')||document.fullscreenElement||document.body,anchor,event,question,
   acceptLabel:to?_t`切换到${to}`:null,cancelLabel:_t('取消'),
   keepLabel:_t`仍用${from}`,keepDisabledReason:check.canKeep===false?reason:null,
   preferAccept:true,id:'mapVersionQuestion',className:'map-version-prompt'
  });
  if(result==='keep')return check.canKeep===false?null:check.version;
  return result?check.alternative||null:null;
 }
 async function checkMod(resources,check,query,body,sourceCheck,signal){
  // A visible compatibility marker already has the reason and the proposed version.
  if(check.marker||check.version!=='directory'||!resources.mod?.ready)return check;
  const info=await root.CrateLocalAPI.json('/api/maps/compatibility?'+new URLSearchParams(query),{
   method:'POST',headers:{'Content-Type':'application/octet-stream'},body:body||null,signal});
  return assess(resources,info.theater,'directory',v=>{
   if(v!=='directory'&&sourceCheck){
    const fallback=sourceCheck(v);if(fallback.marker)return fallback;
   }
   const ids=info.missing[v];if(ids===null)return {reason:'resources',canKeep:false};
   if(info.unavailableTheater?.[v])return {reason:_t`${ruleLabels[v]}无法读取此地图必需的气候资源：${info.unavailableTheater[v]}`,canKeep:false};
   const reasons=[];
   if(ids?.length){
    const names=ids.length<=5?ids.join(', '):_t`${ids.slice(0,5).join(', ')} 等 ${ids.length} 项`;
    reasons.push(_t`${ruleLabels[v]}缺少此地图所用的对象定义：${names}。`);
   }
   if(info.missingTerrain?.[v])reasons.push(_t`${ruleLabels[v]}缺少此地图使用的地形资源。`);
   return reasons.join(' ')||true;
  });
 }
 function createOpenCommand(dialog,status,preview,restorePreview,onAnalyze){
  const shell=dialog.querySelector('.official-maps-shell');
  const overlay=document.createElement('div'),spinner=document.createElement('span'),cancel=document.createElement('button');
  overlay.className='picker-open-wait';overlay.hidden=true;
  spinner.setAttribute('role','status');spinner.setAttribute('aria-label',_t('正在加载地图…'));
  cancel.type='button';cancel.textContent='×';cancel.title=_t('取消打开地图');cancel.setAttribute('aria-label',cancel.title);
  overlay.append(spinner,cancel);dialog.append(overlay);
  let active=null,releaseIdle=null;
  function release(controller){
   if(active!==controller)return;
   active=null;overlay.hidden=true;shell.inert=false;releaseIdle?.();releaseIdle=null;
  }
  function stop(){
   if(!active)return;
   const controller=active;release(controller);controller.abort();
  }
  cancel.onclick=stop;
  dialog.addEventListener('cancel',event=>{if(active&&!overlay.hidden){event.preventDefault();stop();}});
  dialog.addEventListener('close',()=>{if(!dialog.open)stop();});
  return async function run(anchor,event,getCheck,choice){
   if(active||!dialog.open)return;
   const controller=new AbortController(),{signal}=controller;active=controller;releaseIdle=root.CrateIdleWork.hold();
   const show=()=>{shell.inert=true;overlay.hidden=false;cancel.focus({preventScroll:true});};
   const restore=()=>{if(dialog.open&&!active){restorePreview();anchor.focus({preventScroll:true});}};
   signal.addEventListener('abort',restore,{once:true});
   preview.set(null);status.textContent='';show();
   try{
    const check=await getCheck(signal);
    signal.throwIfAborted();
    let version=check.version;
    if(check.marker){
     overlay.hidden=true;
     version=await confirmVersion(check,anchor,event);
     signal.throwIfAborted();
     if(!version)return;
     show();
    }
    const keepPicker=check.marker&&version===check.version;
    const accepted=()=>{
     if(active!==controller)return;
     overlay.hidden=true;
     if(!keepPicker){release(controller);dialog.close();}
    };
    const error=await onAnalyze(choice(version),{signal,accepted});
    signal.throwIfAborted();
    if(active!==controller)return;
    if(error&&typeof error==='string')status.textContent=error;
    else {release(controller);dialog.close();}
   }catch(error){if(active===controller&&!signal.aborted&&dialog.open)status.textContent=error.message;}
   finally{
    signal.removeEventListener('abort',restore);
    if(active===controller){release(controller);restore();}
   }
  };
 }
 function dismissOnBackdrop(dialog){
  if('closedBy' in dialog){dialog.closedBy='any';return;}
  const outside=event=>{
   if(event.target!==dialog)return false;
   const bounds=dialog.getBoundingClientRect();
   return event.clientX<bounds.left||event.clientX>=bounds.right||event.clientY<bounds.top||event.clientY>=bounds.bottom;
  };
  let pressedOutside=false;
  dialog.addEventListener('pointerdown',event=>{pressedOutside=event.button===0&&outside(event);});
  dialog.addEventListener('click',event=>{if(pressedOutside&&outside(event))dialog.close();pressedOutside=false;});
 }
 let showStarts=true;
 function createPreview(host,prefix){
  const panel=document.createElement('section');
  panel.className='map-picker-preview';panel.hidden=true;
  panel.innerHTML=`<figure id="${prefix}Preview"><div class="picker-preview-frame"><div class="picker-preview-image" hidden><img alt=""><div class="picker-preview-markers" aria-hidden="true"></div></div><p role="status"></p></div><figcaption></figcaption></figure><dl></dl><label hidden><input type="checkbox"> ${_t('显示玩家位置')}</label>`;
  host.append(panel);
  const frame=panel.querySelector('.picker-preview-image'),img=frame.querySelector('img'),markers=frame.lastElementChild;
  const status=panel.querySelector('p'),caption=panel.querySelector('figcaption'),details=panel.querySelector('dl');
  const option=panel.querySelector('label'),toggle=option.firstElementChild;
  toggle.onchange=()=>{showStarts=toggle.checked;markers.hidden=!showStarts;};
  let current=null,timer,request;
  const labels=['地图类型','人数','科技等级限制','箱子总数上限','箱子总数下限','箱子 Buff 半径','CnCNet箱子开关','地图规则','禁用单位'];
  const fields={};
  for(const label of labels){
   const dt=document.createElement('dt'),dd=document.createElement('dd');
   dt.textContent=_t(label);details.append(dt,dd);fields[label]=dd;
  }
  details.firstElementChild.dataset.labelSample=labels.map(label=>_t(label)).join('\n');
  const players=fields['人数'],count=document.createTextNode('');
  players.className='picker-preview-players';players.append(count,option);
  function values(info,loaded){
   const multi=info.kind==='multiplayer',missing=loaded?'—':'';
   fields['地图类型'].textContent=_t(multi?'多人地图':info.kind==='campaign'?'任务地图':'其他地图');
   players.previousElementSibling.hidden=players.hidden=!multi;
   const [lo,hi]=info.players||[];
   count.data=hi?(lo===hi?hi:lo+'–'+hi):missing;
   fields['科技等级限制'].textContent=info.tech??missing;
   fields['箱子总数上限'].textContent=info.maximum??missing;
   fields['箱子总数下限'].textContent=info.minimum??missing;
   fields['箱子 Buff 半径'].textContent=info.radius??missing;
   const crates=fields['CnCNet箱子开关'],configured=typeof info.cncnetCrates==='boolean';
   crates.previousElementSibling.hidden=crates.hidden=!configured;
   crates.textContent=configured?_t(info.cncnetCrates?'开':'关'):'';
   fields['地图规则'].textContent=loaded?_t(info.rulesUnavailable?'未能读取':'已读取'):'';
   const names=info.disabled?.map(id=>{
     const text=info.disabledNames?.[id],name=typeof text==='string'?text:text?.[_i18n.language];
     return name&&name.toUpperCase()!==id?id+' ('+name+')':id;
   });
   fields['禁用单位'].textContent=names?(names.join(' · ')||_t('无')):missing;
   toggle.checked=showStarts;markers.hidden=!showStarts;
  }
  function set(choice){
   if((choice?.key??null)===current)return;
   current=choice?.key??null;clearTimeout(timer);request?.abort();request=null;
   img.onload=img.onerror=null;img.removeAttribute('src');frame.hidden=true;markers.replaceChildren();
   option.hidden=true;panel.hidden=!choice;if(!choice)return;
   option.hidden=!(choice.kind==='multiplayer'&&choice.players?.[1]>0);
   setMapTitle(caption,choice.name,choice.compatibility);values(choice,false);status.textContent=_t('正在读取缩略图…');
   const controller=new AbortController();request=controller;
   timer=setTimeout(async()=>{
    const failed=()=>{if(!controller.signal.aborted){status.textContent=_t('缩略图不可用');frame.hidden=true;option.hidden=true;}};
    try{
     let info=choice.data;
     if(!info){if(!choice.url)throw Error();const response=await fetch(choice.url,{signal:controller.signal,priority:'low'});if(!response.ok)throw Error();info=await response.json();}
     if(controller.signal.aborted)return;
     values(info,true);
     for(const [number,x,y] of info.starts||[]){
      const marker=document.createElement('span');marker.textContent=number;
      marker.style.left=(x*100)+'%';marker.style.top=(y*100)+'%';markers.append(marker);
     }
     if(!info.image){failed();return;}
     img.onload=()=>{if(controller.signal.aborted)return;frame.style.setProperty('--preview-aspect',img.naturalWidth/img.naturalHeight);frame.hidden=false;status.textContent='';option.hidden=info.kind!=='multiplayer'||!markers.childElementCount;};
     img.onerror=failed;img.src=info.image;
    }catch{
     if(!controller.signal.aborted){values({...choice,rulesUnavailable:true},true);failed();}
    }
   },100);
  }
  return {set};
 }
 // On touch phones the list, filters and preview share the available height.
 // Move the existing controls so selection, live counts and previews stay in sync.
 function touchLayout(dialog){
  if(!dialog.closest('.toy'))return null;
  const media=root.matchMedia('(pointer:coarse) and (max-width:760px), (pointer:coarse) and (orientation:landscape) and (max-width:1000px) and (max-height:600px)');
  const find=selector=>dialog.querySelector(selector);
  const filters=find('.official-maps-filters'),results=find('.official-maps-results'),preview=find('#officialMapPreviewHost');
  const count=find('#officialMapCount'),details=find('#officialMapDetails'),selection=details.parentElement;
  const nav=document.createElement('div'),pages=new Map();
  nav.className='official-mobile-pages';nav.setAttribute('role','group');
  nav.setAttribute('aria-labelledby','officialMapsTitle');
  for(const [id,label,panel] of [['list',_t('地图列表'),results],['filters',_t('筛选'),filters],['preview',_t('预览'),preview]]){
   panel.id||='officialMapPane-'+id;
   const button=document.createElement('button');button.type='button';button.textContent=label;
   button.dataset.pane=id;button.setAttribute('aria-controls',panel.id);button.onclick=()=>show(id);
   nav.append(button);pages.set(id,button);
  }
  function show(id){
   if(!media.matches)return;
   if(id==='preview'&&pages.get(id).disabled)id='list';
   dialog.dataset.mobilePane=id;
   for(const [name,button] of pages)button.setAttribute('aria-pressed',String(id===name));
   if(id==='filters')filters.append(count);else if(count.parentElement!==results)results.prepend(count);
  }
  const viewport=root.visualViewport;
  function fit(){
   if(viewport&&dialog.open&&media.matches){
    dialog.style.setProperty('--picker-height',viewport.height+'px');
    dialog.style.setProperty('--picker-top',viewport.offsetTop+'px');
   }
  }
  function layout(){
   if(media.matches){
    find('.official-maps-search').after(nav);preview.append(details);show('list');fit();
    viewport?.addEventListener('resize',fit);viewport?.addEventListener('scroll',fit);
   }else if(nav.isConnected){
    nav.remove();delete dialog.dataset.mobilePane;
    filters.append(count);selection.insertBefore(details,selection.querySelector('.official-maps-note'));
    viewport?.removeEventListener('resize',fit);viewport?.removeEventListener('scroll',fit);
    dialog.style.removeProperty('--picker-height');dialog.style.removeProperty('--picker-top');
   }
  }
  media.addEventListener('change',layout);layout();
  return {show,open(){show('list');fit();return media.matches;},select(selected){
   pages.get('preview').disabled=!selected;
   if(!selected&&dialog.dataset.mobilePane==='preview')show('list');
  }};
 }
 function bindMapListKeys(search,list,focusRow,openRow){
  search.addEventListener('keydown',event=>{
   if(event.isComposing||event.keyCode===229||!['Enter','ArrowDown'].includes(event.key))return;
   event.preventDefault();event.stopPropagation();
   if(list.firstElementChild)focusRow(0);
  });
  list.addEventListener('keydown',event=>{
   if(event.isComposing||event.keyCode===229)return;
   const rows=list.children,current=Array.prototype.indexOf.call(rows,event.target);
   if(current<0)return;
   let next=current;
   switch(event.key){
    case 'ArrowUp': next=current-1;break;
    case 'ArrowDown': next=Math.min(current+1,rows.length-1);break;
    case 'Home': next=0;break;
    case 'End': next=rows.length-1;break;
    case 'Enter':
     event.preventDefault();event.stopPropagation();
     if(!event.repeat)openRow(current,event);
     return;
    default:return;
   }
   event.preventDefault();event.stopPropagation();
   if(next<0)search.focus();else focusRow(next);
  });
 }
 function create({onAnalyze,loadCatalog=()=>CrateLocalAPI.json('/api/maps/catalog',{cache:'no-store'}),precomputed=false}){
  const $=id=>document.getElementById(id),dialog=$('officialMapsDialog'),list=$('officialMapList');
  dismissOnBackdrop(dialog);
  const preview=createPreview($('officialMapPreviewHost'),'officialMap');
  const mobile=touchLayout(dialog);
  const openMap=createOpenCommand(dialog,$('officialMapError'),preview,updateSelection,onAnalyze);
  let data=null,pending=null,selected=null,visible=[],buttons=[],tabStop=null,revision=0,sourceVersion=null;
  let resources=null,manualRules=null;
  function autoRules(entry){
   if(!precomputed&&resources?.mod?.configured)return 'directory';
   const filter=$('officialMapVersion').value,menus=menuVersions(entry);
   if(versions[filter]&&entry.variants[filter])return filter;
   return menus.length===1?menus[0]:preferredVersion(entry);
  }
  function compatibility(entry,requested=manualRules||autoRules(entry)){
   return assess(resources,entry.theater,requested,version=>{
    if(version==='directory')return true;
    const variant=entry.variants[version];
    if(variant?.unsupportedReason)return {reason:_i18n?.message(variant.unsupportedReason)||variant.unsupportedReason,canKeep:precomputed&&!!data?.liveOfficial};
    if(variant)return true;
    if(version==='ra2'&&entry.yrContent?.length){
     const labels={units:_t('单位'),buildings:_t('建筑'),terrain:_t('地形')};
     return _t`此地图使用了尤复新增的${entry.yrContent.map(k=>labels[k]).join(' / ')}。`;
    }
    return 'edition';
   });
  }
  function filter(){return {query:$('officialMapSearch').value,version:$('officialMapVersion').value,mode:$('officialMapMode').value,maxPlayers:$('officialMapPlayers').value,theater:$('officialMapTheater').value,onlySupported:$('officialMapSupported').checked};}
  function updateSelection(){
   mobile?.select(selected);
   $('officialMapAnalyze').disabled=!selected;
   $('officialMapAnalysisVersion').disabled=!selected;
   if(!selected){
    preview.set(null);
    $('officialMapSelected').textContent=_t('选择一张地图');$('officialMapDetails').textContent='';$('officialMapDetails').hidden=true;
    setRuleOptions($('officialMapAnalysisVersion'),!precomputed&&resources?.mod?.configured?'directory':'yr',manualRules,!precomputed);return;
   }
   const version=manualRules||autoRules(selected);
   const source=selected.variants[sourceVersion];
   const query=new URLSearchParams({id:selected.id,version:sourceVersion,rules:version});
   const check=compatibility(selected);
   if(dialog.open)preview.set({key:query.toString()+(check.marker||''),name:label(selected),compatibility:check,kind:'multiplayer',players:source.players||selected.players,
    data:precomputed?source.preview:null,url:precomputed?undefined:'/api/maps/official/preview?'+query});
   setMapTitle($('officialMapSelected'),label(selected),check);
   $('officialMapDetails').classList.toggle('unavailable',!!source.unsupportedReason);
   const notices=root.CrateGeneration?.messages(source.crateGeneration,_t)||[];
   const files=[...new Set((selected.sources?.length?selected.sources:Object.values(selected.variants)).map(s=>s.file))].join(' / ');
   $('officialMapDetails').textContent=[_t('原文件：')+files,source.unsupportedReason?(_i18n?.message(source.unsupportedReason)||source.unsupportedReason):'',...notices].filter(Boolean).join('\n');
   $('officialMapDetails').hidden=!$('officialMapDetails').textContent;
  }
  function choose(entry,focus=false){
   const same=selected===entry;
   const row=buttons[visible.indexOf(entry)];
   if(tabStop!==row){
    if(tabStop){tabStop.setAttribute('aria-selected','false');tabStop.tabIndex=-1;}
    tabStop=row;row.tabIndex=0;
   }
   if(!same)row.setAttribute('aria-selected','true');
   selected=entry;
   const automatic=autoRules(entry),preferred=manualRules||automatic;
   setRuleOptions($('officialMapAnalysisVersion'),automatic,manualRules,!precomputed);
   const menus=menuVersions(entry),filter=$('officialMapVersion').value;
   const engine=preferred==='directory'?(same&&sourceVersion)||((versions[filter]&&filter)||(menus.length===1?menus[0]:resources.mod?.engineVersion)):preferred;
   sourceVersion=preferredVersion(entry,engine);
   updateSelection();
   if(focus){row.focus();row.scrollIntoView({block:'nearest'});}
  }
  function render(){
   if(!data)return;
   visible=sortMaps(searchMaps(data.maps,filter()),$('officialMapSort').value,$('officialMapVersion').value);
   list.replaceChildren();buttons=[];tabStop=null;
   if(selected&&!visible.includes(selected))selected=null;
   const fragment=document.createDocumentFragment();
   for(const entry of visible){
    const button=document.createElement('button');button.type='button';button.className='official-map-row';button.setAttribute('role','option');
    button.setAttribute('aria-selected',String(entry===selected));
    button.tabIndex=entry===selected||(!selected&&!buttons.length)?0:-1;
    if(button.tabIndex===0)tabStop=button;
    const name=document.createElement('strong');setMapTitle(name,label(entry),compatibility(entry));
    const info=document.createElement('span');info.className='official-map-meta';
    const [minimum,maximum]=entry.players,files=[...new Set((entry.sources?.length?entry.sources:Object.values(entry.variants)).map(s=>s.file))].join(' / ');
    info.textContent=_t`${minimum===maximum?maximum:minimum+'–'+maximum} 人 · ${climates[entry.theater]||entry.theater} · ${entry.size.join(' × ')} · ${files}`;
    info.title=files;
    const badge=document.createElement('span'),available=supported(entry,$('officialMapVersion').value);
    const menus=menuVersions(entry);badge.className='official-map-badge'+(available?'':' unavailable');badge.textContent=available?(menus.length===2?_t('原版+尤复'):versions[menus[0]]):_t('暂不支持概率');
    button.append(name,info,badge);button.onclick=()=>choose(entry);button.ondblclick=event=>{choose(entry);analyze(event,button);};buttons.push(button);fragment.append(button);
   }
   list.append(fragment);$('officialMapEmpty').hidden=visible.length>0;
   $('officialMapCount').textContent=_t`${visible.length} / ${data.maps.length} 项 · 共 ${data.counts.files} 个官方地图文件`;
   if(selected)choose(selected);else updateSelection();
  }
  async function open(){
   const ticket=++revision;if(!dialog.open)dialog.showModal();
   const compact=mobile?.open();$(compact?'officialMapClose':'officialMapSearch').focus();$('officialMapError').textContent='';$('officialMapRetry').hidden=true;
   manualRules=null;sourceVersion=null;$('officialMapAnalyze').disabled=true;list.replaceChildren();
   $('officialMapCount').textContent=_t('正在读取内置地图目录…');
   const releaseIdle=root.CrateIdleWork.hold();
   try{
    if(!pending)pending=loadCatalog().catch(error=>{pending=null;throw error;});
    const [catalog,state]=await Promise.all([pending,pickerResources()]);
    if(ticket!==revision||!dialog.open)return;
    resources=state;if(data){render();return;}data=catalog;
    const mode=$('officialMapMode');mode.replaceChildren();const all=document.createElement('option');all.value='all';all.textContent=_t('全部模式');mode.append(all);
    for(const entry of data.modes){const option=document.createElement('option');option.value=entry.id;option.textContent=_t(entry.name);mode.append(option);}
    for(const [id,allLabel,entries]of [
     ['officialMapPlayers',_t('全部人数'),[...new Set(data.maps.map(e=>e.players[1]))].sort((a,b)=>a-b).map(n=>[n,n+_t(' 人')])],
     ['officialMapTheater',_t('全部气候'),Object.entries(climates).filter(([value])=>data.maps.some(e=>e.theater===value))]
    ]){
     const select=$(id);select.replaceChildren();const all=document.createElement('option');all.value='all';all.textContent=allLabel;select.append(all);
     for(const [value,label]of entries){const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);}
    }
    render();
   }catch(error){if(ticket!==revision||!dialog.open)return;$('officialMapCount').textContent=_t('目录未载入');$('officialMapError').textContent=error.message;$('officialMapRetry').hidden=false;}finally{releaseIdle();}
  }
  $('loadHeck').onclick=open;$('officialMapClose').onclick=()=>dialog.close();$('officialMapRetry').onclick=open;
  dialog.addEventListener('close',()=>{if(!dialog.open){++revision;preview.set(null);}});
  $('officialMapSearch').addEventListener('input',()=>{mobile?.show('list');render();});
  for(const id of ['officialMapVersion','officialMapMode','officialMapPlayers','officialMapTheater','officialMapSupported','officialMapSort'])$(id).addEventListener('change',()=>{
   if(id==='officialMapVersion')sourceVersion=null;
   render();
  });
  $('officialMapClear').onclick=()=>{$('officialMapSearch').value='';for(const id of ['officialMapVersion','officialMapMode','officialMapPlayers','officialMapTheater'])$(id).value='all';$('officialMapSort').value='default';$('officialMapSupported').checked=false;mobile?.show('list');render();if(!dialog.dataset.mobilePane)$('officialMapSearch').focus();};
  $('officialMapAnalysisVersion').onchange=()=>{manualRules=$('officialMapAnalysisVersion').value; if(manualRules==='auto'){manualRules=null;sourceVersion=null;}render();};
  async function analyze(event,anchor=$('officialMapAnalyze')){
   if(!dialog.open||!selected||$('officialMapAnalyze').disabled)return;
   const entry=selected,source=sourceVersion,requested=manualRules||autoRules(entry);
   await openMap(anchor,event,signal=>checkMod(resources,compatibility(entry,requested),{id:entry.id,sourceVersion:source},null,v=>compatibility(entry,v),signal),version=>{
    const choice={id:entry.id,version};if(version==='directory'||!entry.variants[version]||requested==='directory')choice.sourceVersion=source;
    return choice;
   });
   if(dialog.open&&$('officialMapError').textContent)mobile?.show('list');
  }
  $('officialMapAnalyze').onclick=analyze;
  bindMapListKeys($('officialMapSearch'),list,index=>{
   if(dialog.dataset.mobilePane&&dialog.dataset.mobilePane!=='list')mobile.show('list');
   choose(visible[index],true);
  },(index,event)=>{
   if(selected!==visible[index])choose(visible[index]);
   analyze(event,buttons[index]);
  });
  updateSelection();
 }
 const api={create,createPreview,bindMapListKeys,pickerResources,assess,checkMod,setRuleOptions,createOpenCommand,setMapTitle,confirmVersion,climates,dismissOnBackdrop,searchMaps,preferredVersion,sortMaps,menuVersions};if(typeof module!=='undefined')module.exports=api;else root.CrateOfficialMaps=api;
})(typeof globalThis!=='undefined'?globalThis:this);
