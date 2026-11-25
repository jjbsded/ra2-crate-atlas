/* Searchable, offline official maps. Shared entries retain both original files. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const names=typeof module!=='undefined'?require('./official-map-names.js'):root.CrateOfficialMapNames;
 // Search both languages independently of the currently displayed label.
 const english=_i18n?.messages||root.CrateEnglish||{};
 const versions={ra2:_t('原版'),yr:_t('尤里')};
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
 function create({onAnalyze,loadCatalog=()=>CrateLocalAPI.json('/api/maps/catalog',{cache:'no-store'}),precomputed=false}){
  const $=id=>document.getElementById(id),dialog=$('officialMapsDialog'),list=$('officialMapList');
  dismissOnBackdrop(dialog);
  let data=null,pending=null,selected=null,visible=[],buttons=[],tabStop=null,revision=0,sourceVersion=null;
  function originalResources(){const select=$('version');if(select.value!=='ra2'){select.value='ra2';select.dispatchEvent(new Event('change',{bubbles:true}));}}
  function filter(){return {query:$('officialMapSearch').value,version:$('officialMapVersion').value,mode:$('officialMapMode').value,maxPlayers:$('officialMapPlayers').value,theater:$('officialMapTheater').value,onlySupported:$('officialMapSupported').checked};}
  function updateSelection(){
   $('officialMapAnalyze').disabled=!selected;
   $('officialMapAnalysisVersion').disabled=!selected||precomputed&&Object.keys(selected.variants).length<2;
   if(!selected){
    $('officialMapSelected').textContent=_t('选择一张地图');$('officialMapDetails').textContent='';$('officialMapDetails').hidden=true;
    $('officialMapAnalysisVersion').replaceChildren();return;
   }
   const version=$('officialMapAnalysisVersion').value;if(versions[version])sourceVersion=version;
   const source=selected.variants[sourceVersion];
   $('officialMapSelected').textContent=label(selected);
   $('officialMapAnalyze').disabled=!!source.unsupportedReason;
   $('officialMapDetails').classList.toggle('unavailable',!!source.unsupportedReason);
   const notices=root.CrateGeneration?.messages(source.crateGeneration,_t)||[];
   const files=[...new Set((selected.sources?.length?selected.sources:Object.values(selected.variants)).map(s=>s.file))].join(' / ');
   $('officialMapDetails').textContent=[_t('原文件：')+files,source.unsupportedReason?(_i18n?.message(source.unsupportedReason)||source.unsupportedReason):'',...notices].filter(Boolean).join('\n');
   $('officialMapDetails').hidden=!$('officialMapDetails').textContent;
  }
  function choose(entry,focus=false,filterChange=false){
   const same=selected===entry,previous=selected&&$('officialMapAnalysisVersion').value;
   const row=buttons[visible.indexOf(entry)];
   if(tabStop!==row){
    if(tabStop){tabStop.setAttribute('aria-selected','false');tabStop.tabIndex=-1;}
    tabStop=row;row.tabIndex=0;
   }
   if(!same)row.setAttribute('aria-selected','true');
   selected=entry;$('officialMapAnalysisVersion').replaceChildren();
   for(const [value,label]of Object.entries(versions))if(entry.variants[value]){const option=document.createElement('option');option.value=value;option.textContent=label;$('officialMapAnalysisVersion').append(option);}
   if(!precomputed){const option=document.createElement('option');option.value='directory';option.textContent='MOD';$('officialMapAnalysisVersion').append(option);}
   const versionFilter=$('officialMapVersion').value;
   const originalOnly=menuVersions(entry).length===1&&menuVersions(entry)[0]==='ra2';
   if(originalOnly&&!same)originalResources();
   const preferred=same&&!filterChange?previous:originalOnly&&!same?'ra2':versions[versionFilter]?versionFilter:previous||$('version').value;
   sourceVersion=preferredVersion(entry,versions[preferred]?preferred:sourceVersion);
   $('officialMapAnalysisVersion').value=!precomputed&&preferred==='directory'?'directory':sourceVersion;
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
    const name=document.createElement('strong');name.textContent=label(entry);
    const info=document.createElement('span');info.className='official-map-meta';
    const [minimum,maximum]=entry.players,files=[...new Set((entry.sources?.length?entry.sources:Object.values(entry.variants)).map(s=>s.file))].join(' / ');
    info.textContent=_t`${minimum===maximum?maximum:minimum+'–'+maximum} 人 · ${climates[entry.theater]||entry.theater} · ${entry.size.join(' × ')} · ${files}`;
    info.title=files;
    const badge=document.createElement('span'),available=supported(entry,$('officialMapVersion').value);
    const menus=menuVersions(entry);badge.className='official-map-badge'+(available?'':' unavailable');badge.textContent=available?(menus.length===2?_t('原版+尤里'):versions[menus[0]]):_t('暂不支持概率');
    button.append(name,info,badge);button.onclick=()=>choose(entry);button.ondblclick=()=>{choose(entry);analyze();};buttons.push(button);fragment.append(button);
   }
   list.append(fragment);$('officialMapEmpty').hidden=visible.length>0;
   $('officialMapCount').textContent=_t`${visible.length} / ${data.maps.length} 项 · 共 ${data.counts.files} 个官方地图文件`;
   updateSelection();
  }
  async function open(){
   const ticket=++revision;if(!dialog.open)dialog.showModal();
   $('officialMapSearch').focus();$('officialMapError').textContent='';$('officialMapRetry').hidden=true;
   if(data){render();return;}
   $('officialMapCount').textContent=_t('正在读取内置地图目录…');
   try{
    if(!pending)pending=loadCatalog().catch(error=>{pending=null;throw error;});
    const catalog=await pending;
    if(ticket!==revision||!dialog.open)return;
    data=catalog;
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
   }catch(error){if(ticket!==revision||!dialog.open)return;$('officialMapCount').textContent=_t('目录未载入');$('officialMapError').textContent=error.message;$('officialMapRetry').hidden=false;}
  }
  $('loadHeck').onclick=open;$('officialMapClose').onclick=()=>dialog.close();$('officialMapRetry').onclick=open;
  dialog.addEventListener('close',()=>{if(!dialog.open)++revision;});
  $('officialMapSearch').addEventListener('input',render);
  for(const id of ['officialMapVersion','officialMapMode','officialMapPlayers','officialMapTheater','officialMapSupported','officialMapSort'])$(id).addEventListener('change',()=>{
   if(id==='officialMapVersion'&&$('officialMapVersion').value==='ra2')originalResources();
   render();if(selected)choose(selected,false,id==='officialMapVersion');
  });
  $('officialMapClear').onclick=()=>{$('officialMapSearch').value='';for(const id of ['officialMapVersion','officialMapMode','officialMapPlayers','officialMapTheater'])$(id).value='all';$('officialMapSort').value='default';$('officialMapSupported').checked=false;render();$('officialMapSearch').focus();};
  $('officialMapAnalysisVersion').onchange=updateSelection;
  function analyze(){if(!dialog.open||!selected||$('officialMapAnalyze').disabled)return;const choice={id:selected.id,version:$('officialMapAnalysisVersion').value};if(choice.version==='directory')choice.sourceVersion=sourceVersion;dialog.close();onAnalyze(choice);}
  $('officialMapAnalyze').onclick=analyze;
  $('officialMapSearch').addEventListener('keydown',event=>{if(event.key==='ArrowDown'&&visible.length){event.preventDefault();choose(visible[0],true);}});
  list.addEventListener('keydown',event=>{
   const current=buttons.indexOf(document.activeElement);if(current<0)return;
   if(event.key==='Enter'){event.preventDefault();event.stopPropagation();if(selected!==visible[current])choose(visible[current]);analyze();return;}
   let next=current;if(event.key==='ArrowDown')next++;else if(event.key==='ArrowUp')next--;else if(event.key==='Home')next=0;else if(event.key==='End')next=visible.length-1;else return;
   event.preventDefault();choose(visible[Math.max(0,Math.min(visible.length-1,next))],true);
  });
  updateSelection();
 }
 const api={create,dismissOnBackdrop,searchMaps,preferredVersion,sortMaps,menuVersions};if(typeof module!=='undefined')module.exports=api;else root.CrateOfficialMaps=api;
})(typeof globalThis!=='undefined'?globalThis:this);
