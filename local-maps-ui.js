/* Full-only picker. Map names and source paths are data, never HTML. */
(function(root){
 'use strict';
 function warmOnIdle(dialog){
  let cancelIdle=null,attempted=null,inFlight=false;
  const key=()=>root.CrateResourceUI?.idleCatalogKey;
  function schedule(){
   cancelIdle?.();cancelIdle=null;
   if(document.hidden||dialog.open||inFlight||!key()||attempted===key())return;
   cancelIdle=root.CrateIdleWork.schedule(start);
  }
  async function start(){
   cancelIdle=null;
   const current=key();
   if(document.hidden||dialog.open||inFlight||!current||current===attempted)return;
   attempted=current;inFlight=true;
   try{await root.CrateLocalAPI.json('/api/maps/local?warm=1',{cache:'no-store'});}
   catch{/* Opening the picker retries and reports any error. */}
   finally{inFlight=false;schedule();}
  }
  root.addEventListener('crate:resource-busy',schedule);
  document.addEventListener('visibilitychange',schedule);
  dialog.addEventListener('close',schedule);
  schedule();
 }
 function create({onAnalyze}){
  const $=id=>document.getElementById(id),t=root.CrateI18n?.t||((s)=>s),button=$('loadLocalMap');if(!button)return;
  const dialog=document.createElement('dialog');dialog.className='local-maps-dialog';dialog.id='localMapsDialog';dialog.setAttribute('aria-labelledby','localMapsTitle');
  dialog.innerHTML=`<div class="official-maps-shell"><header class="official-maps-header"><div><h2 id="localMapsTitle">${t('从游戏目录选图')}</h2><p id="localMapsRoot" class="official-map-meta"></p></div><button id="localMapsClose" type="button">${t('关闭')}</button></header>
  <div class="official-maps-search"><div class="official-maps-query"><input id="localMapsSearch" type="search" placeholder="${t('搜索地图名称或文件名')}" aria-label="${t('搜索本地地图')}"><button id="localMapsRefresh">${t('刷新列表')}</button><button id="localMapsDirectory">${t('游戏目录')}</button></div>
  <div class="local-maps-filter-group"><div class="official-maps-filters"><select id="localMapsKind" aria-label="${t('地图类型')}"><option value="all">${t('全部地图类型')}</option><option value="campaign">${t('任务地图')}</option><option value="multiplayer">${t('多人地图')}</option><option value="other">${t('其他地图')}</option></select><label>${t('最大人数')} <select id="localMapsPlayers" title="${t('按地图可容纳的最大玩家数筛选')}"><option value="all">${t('全部人数')}</option></select></label><label>${t('气候类型')} <select id="localMapsTheater"><option value="all">${t('全部气候')}</option></select></label><label>${t('排序')} <select id="localMapsSort"></select></label><label><input id="localMapsIgnoreOfficial" type="checkbox" checked> ${t('忽略官方多人地图')}</label><label><input id="localMapsShadowed" type="checkbox"> ${t('显示被覆盖地图')}</label><span id="localMapsCount" role="status"></span></div><details id="localMapsWarnings" hidden><summary>${t('扫描告警')}</summary><p></p></details></div><p id="localMapsError" role="alert"></p></div>
  <div class="local-maps-body" id="localMapsBody"><div class="official-maps-results" id="localMapsResults"><div id="localMapsList" role="listbox" aria-label="${t('本地地图')}"></div><p id="localMapsEmpty" hidden>${t('未找到地图')}</p><p id="localMapsMore" hidden>${t('切换下一页以查看更多')}</p></div>
  <div class="map-picker-side" id="localMapsPreviewHost"></div><div id="localMapsLoading" aria-hidden="true"></div></div>
  <footer class="local-maps-footer"><p id="localMapsSelected">${t('选择一张地图')}</p><div><button id="localMapsPrevious" aria-label="${t('上一页')}">◀</button><span id="localMapsPage"></span><button id="localMapsNext" aria-label="${t('下一页')}">▶</button><label>${t('分析规则')} <select id="localMapsAnalysisVersion"></select></label><button id="localMapsAnalyze" class="primary" disabled>${t('打开地图')}</button></div></footer></div>`;
  document.body.append(dialog);root.CrateOfficialMaps.dismissOnBackdrop(dialog);
  $('localMapsSort').replaceChildren(...Array.from($('officialMapSort').options,o=>o.cloneNode(true)));
  warmOnIdle(dialog);
  const climates=root.CrateOfficialMaps.climates,climateOrder=Object.keys(climates);
  const english=new Intl.Collator('en',{numeric:true}),pinyin=new Intl.Collator('zh-CN-u-co-pinyin',{numeric:true});
  function compareClimate(a,b){
   const rank=v=>Object.hasOwn(climates,v)?climateOrder.indexOf(v):climateOrder.length;
   return rank(a)-rank(b)||english.compare(a,b);
  }
  const maxPlayers=e=>e.kind==='multiplayer'?(e.playerRange?.[1]||e.players||Infinity):Infinity;
  function updateFilterChoices(maps){
   function update(id,allLabel,values,label){
    const select=$(id),previous=select.value;
    select.replaceChildren(new Option(allLabel,'all'),...values.map(v=>new Option(label(v),v)));
    select.value=Array.from(select.options).some(o=>o.value===previous)?previous:'all';
   }
   const counts=[...new Set(maps.map(maxPlayers).filter(Number.isFinite))].sort((a,b)=>a-b);
   update('localMapsPlayers',t('全部人数'),counts,n=>n+t(' 人'));
   const theaters=[...new Set(maps.map(e=>e.theater).filter(Boolean))].sort(compareClimate);
   update('localMapsTheater',t('全部气候'),theaters,v=>climates[v]||v);
  }
  const englishName=e=>e.englishName||root.CrateEnglish?.[e.name]||[e.name,...(e.aliases||[])].find(n=>n&&/^[\x20-\x7e]+$/.test(n))||e.file;
  const sorts={
   pinyin:(a,b)=>pinyin.compare(a.name,b.name),
   english:(a,b)=>english.compare(englishName(a),englishName(b)),
   players:(a,b)=>maxPlayers(a)-maxPlayers(b),
   area:(a,b)=>a.size[0]*a.size[1]-b.size[0]*b.size[1],
   theater:(a,b)=>compareClimate(a.theater,b.theater)
  };
  const kindNames={campaign:t('任务地图'),multiplayer:t('多人地图'),other:t('其他地图')};
  let data=null,selected=null,page=0,visible=[],buttons=[],tabStop=null,revision=0,loading=false;
  const pageSize=100;
  const {pickerResources,assess,setMapTitle,confirmVersion,checkMod,setRuleOptions}=root.CrateOfficialMaps;
  let resources;
  const rules=$('localMapsAnalysisVersion');
  const requested=()=>rules.value==='auto'?'directory':rules.value;
  const compatibility=entry=>assess(resources,entry.theater,requested());
  const preview=root.CrateOfficialMaps.createPreview($('localMapsPreviewHost'),'localMaps');
  function updatePreview(entry){
   if(!entry){preview.set(null);return;}
   const query=new URLSearchParams({id:entry.id,catalog:data.catalog,rules:requested()});
   preview.set({key:query.toString(),name:root.CrateI18n.localMapLabel(entry),compatibility:compatibility(entry),kind:entry.kind,
    url:'/api/maps/local/preview?'+query});
  }
  const searchIndex=new WeakMap();
  function searchText(entry){
   if(!searchIndex.has(entry)){
    const prefix=root.CrateI18n.campaignPrefix(entry.campaignSlot);
    searchIndex.set(entry,[prefix,prefix.replace(/[\[\]]/g,''),entry.name,entry.path,entry.source,...(entry.aliases||[])].join(' ').normalize('NFKC').toLocaleLowerCase());
   }
   return searchIndex.get(entry);
  }
  function choose(index,focus=false){
   const row=buttons[index];if(loading||!row)return;
   const entry=visible[page*pageSize+index];
   if(tabStop!==row){
    if(tabStop){tabStop.setAttribute('aria-selected','false');tabStop.tabIndex=-1;}
    tabStop=row;row.tabIndex=0;
   }
   if(selected!==entry)row.setAttribute('aria-selected','true');
   selected=entry;setMapTitle($('localMapsSelected'),root.CrateI18n.localMapLabel(entry),compatibility(entry));$('localMapsSelected').append(' · '+entry.source);$('localMapsAnalyze').disabled=false;
   updatePreview(selected);
   if(focus)row.focus();
  }
  function render(){
   const query=$('localMapsSearch').value.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean),kind=$('localMapsKind').value;
   const theater=$('localMapsTheater').value,capacity=Number($('localMapsPlayers').value);
   const showShadowed=$('localMapsShadowed').checked,ignoreOfficial=$('localMapsIgnoreOfficial').checked;
   visible=(data?.maps||[]).filter(entry=>{
    if((kind!=='all'&&entry.kind!==kind)||(theater!=='all'&&entry.theater!==theater)||(!showShadowed&&entry.shadowedBy)||(ignoreOfficial&&entry.officialMultiplayer))return false;
    if(Number.isFinite(capacity)&&maxPlayers(entry)!==capacity)return false;
    if(!query.length)return true;
    const text=searchText(entry);
    return query.every(word=>text.includes(word));
   });
   const compare=sorts[$('localMapsSort').value];if(compare)visible.sort(compare);
   page=Math.min(page,Math.max(0,Math.ceil(visible.length/pageSize)-1));
   const current=visible.slice(page*pageSize,(page+1)*pageSize),list=$('localMapsList');
   if(!current.includes(selected))selected=null;
   updatePreview(selected);
   if(!selected)$('localMapsSelected').textContent=t('选择一张地图');
   buttons=[];tabStop=null;
   const fragment=document.createDocumentFragment();
   for(const [index,entry] of current.entries()){
    const row=document.createElement('button');row.type='button';row.className='official-map-row';row.dataset.id=entry.id;
    row.setAttribute('role','option');row.setAttribute('aria-selected',String(selected===entry));
    row.tabIndex=selected===entry||(!selected&&index===0)?0:-1;
    if(row.tabIndex===0)tabStop=row;
    const name=document.createElement('strong');setMapTitle(name,root.CrateI18n.localMapLabel(entry),compatibility(entry));
    const meta=document.createElement('span');meta.className='official-map-meta';
    meta.textContent=[entry.size.join(' × '),entry.theater,entry.source,entry.shadowedBy?t('已被覆盖'):null].filter(Boolean).join(' · ');
    const badge=document.createElement('span');badge.className='official-map-badge';badge.textContent=kindNames[entry.kind]||kindNames.other;
    row.append(name,meta,badge);row.onclick=()=>choose(index);row.ondblclick=event=>{choose(index);analyze(event,row);};
    fragment.append(row);buttons.push(row);
   }
   $('localMapsBody').setAttribute('aria-busy',String(loading));
   list.replaceChildren(fragment);
   $('localMapsEmpty').hidden=loading||visible.length>0;$('localMapsCount').textContent=loading?t('正在读取本地地图…'):`${visible.length} / ${data?.maps.length||0} ${t('张地图')}`;
   $('localMapsPrevious').disabled=loading||page===0;$('localMapsNext').disabled=loading||(page+1)*pageSize>=visible.length;$('localMapsPage').textContent=`${page+1} / ${Math.max(1,Math.ceil(visible.length/pageSize))}`;
   $('localMapsMore').hidden=$('localMapsNext').disabled;
   $('localMapsResults').scrollTop=0;
   $('localMapsAnalyze').disabled=loading||!selected;
  }
  async function open(refresh=false){const ticket=++revision;if(!dialog.open)dialog.showModal();loading=true;if(!refresh)data=null;selected=null;page=0;setRuleOptions(rules,'directory',null,true);
   $('localMapsRoot').textContent='';$('localMapsWarnings').hidden=true;$('localMapsWarnings').querySelector('p').textContent='';
   $('localMapsError').textContent='';$('localMapsRefresh').disabled=true;render();$('localMapsSearch').focus();
   const releaseIdle=root.CrateIdleWork.hold();
   try{const [next,state]=await Promise.all([root.CrateLocalAPI.json('/api/maps/local'+(refresh?'?refresh=1':''),{cache:'no-store'}),pickerResources()]);if(ticket!==revision)return;resources={...state,mod:{...state.mod,engineVersion:next.engineVersion}};data=next;updateFilterChoices(next.maps);page=0;$('localMapsRoot').textContent=next.root+(next.baseMode==='builtin'?' · '+t('本体：内置资源'):next.baseRoot?' · '+t('本体目录：')+next.baseRoot:'');$('localMapsWarnings').hidden=!next.warnings.length;$('localMapsWarnings').querySelector('p').textContent=next.warnings.join('\n');}
   catch(error){if(ticket===revision){data=null;$('localMapsRoot').textContent='';$('localMapsError').textContent=error.message;}}
   finally{releaseIdle();if(ticket===revision){loading=false;$('localMapsRefresh').disabled=false;render();}}
  }
  async function analyze(event,anchor=$('localMapsAnalyze')){
   if(loading||!dialog.open||!selected||$('localMapsAnalyze').disabled)return;
   const entry=selected,ticket=++revision,initial=requested();
   const current=()=>ticket===revision&&dialog.open&&selected===entry&&initial===requested();
   let check;
   try{check=await checkMod(resources,compatibility(entry),{id:entry.id,catalog:data.catalog});}
   catch(error){if(current())$('localMapsError').textContent=error.message;return;}
   if(!current())return;
   const version=await confirmVersion(check,anchor,event);
   if(!version||!current())return;
   await root.CrateOfficialMaps.openChoice(dialog,$('localMapsError'),check,{local:true,id:entry.id,catalog:data.catalog,version},onAnalyze);
  }
  button.onclick=()=>open();$('localMapsRefresh').onclick=()=>open(true);$('localMapsClose').onclick=()=>dialog.close();$('localMapsDirectory').onclick=()=>{dialog.close();$('resourcesOpen').click();};dialog.addEventListener('close',()=>{if(!dialog.open){++revision;loading=false;updatePreview(null);$('localMapsRefresh').disabled=false;}});
  rules.onchange=()=>{render();if(selected)choose(visible.indexOf(selected)-page*pageSize);};
  $('localMapsSearch').oninput=()=>{page=0;render();};for(const id of ['localMapsKind','localMapsPlayers','localMapsTheater','localMapsSort','localMapsIgnoreOfficial','localMapsShadowed'])$(id).onchange=()=>{page=0;render();};$('localMapsPrevious').onclick=()=>{page--;render();};$('localMapsNext').onclick=()=>{page++;render();};$('localMapsAnalyze').onclick=analyze;
  root.CrateOfficialMaps.bindMapListKeys($('localMapsSearch'),$('localMapsList'),index=>choose(index,true),(index,event)=>{
   choose(index);analyze(event,buttons[index]);
  });
 }
 root.CrateLocalMaps={create};
})(globalThis);
