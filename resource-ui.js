/* MOD and base sources are explicit drafts; resources are discovered on demand. */
(() => {
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const $=id=>document.getElementById(id),dialog=$('resourceDialog'),folderDialog=$('resourceFolderDialog');
 const folderPath=$('resourceFolderPath'),folderList=$('resourceFolderList'),folderStatus=$('resourceFolderStatus');
 const folderUp=$('resourceFolderUp'),folderSelect=$('resourceFolderSelect');
 const baseRadios=['baseSourceBuiltin','baseSourceDirectory','baseSourceAuto'].map($);
 let state=null,busy=false,analyzing=false,requestRevision=0,dialogRevision=0,draftRevision=0;
 let refreshing=0,refreshTask=null;
 let picker=null;
 const activity=()=>window.dispatchEvent(new Event('crate:resource-busy'));
 function baseSource(){return baseRadios.find(input=>input.checked)?.value||'builtin';}
 function baseChoice(){const disabled=busy||analyzing||baseSource()!=='directory';$('baseRoot').disabled=disabled;$('baseBrowse').disabled=disabled;}
 function selectionOf(mod){return mod?.selection||{root:mod?.root||'',baseSource:mod?.root?'auto':'builtin',baseRoot:''};}
 function fillDraft(mod){const s=selectionOf(mod);$('modRoot').value=s.root;for(const input of baseRadios)input.checked=input.value===s.baseSource;$('baseRoot').value=s.baseRoot||'';baseChoice();}
 function draft(){return{root:$('modRoot').value,baseSource:baseSource(),baseRoot:baseSource()==='directory'?$('baseRoot').value:''};}
 function render(){
  const choice=$('version').value,version=choice==='auto'?(state?.mod?.configured?'directory':'yr'):choice,mod=version==='directory';
  const ready=mod?state?.mod?.ready:state?.ready?.[version];
  $('loadHeck').textContent=_t('选择官方地图');
  $('resourceSummary').textContent=mod?(ready?_t('游戏目录：')+state.mod.root:state?.mod?.reason||_t('请选择游戏目录')):
   ready?_t('内置资源已就绪'):state?.files?.[version]?.error||state?.files?.ra2?.error||_t('正在检查内置资源…');
  $('resourceSummary').classList.toggle('ready',!!ready);
  $('builtinStatus').textContent=state?.ready?.yr?_t('内置资源已就绪'):
   Object.values(state?.files||{}).map(f=>f.error).filter(Boolean).join('；')||_t('正在检查内置资源…');
  const m=state?.mod,base=m?.baseMode==='builtin'?_t('本体：内置资源'):m?.baseRoot?_t('本体目录：')+m.baseRoot:'';
  $('modStatus').textContent=[m?.reason,base,...Object.entries(m?.sources||{}).map(([name,source])=>name+'：'+(source||_t('未找到'))),...(m?.warnings||[])].filter(Boolean).join('\n');
 }
 function refresh(reuse=false){
  if(reuse&&refreshTask?.revision===requestRevision)return refreshTask.promise;
  const revision=++requestRevision;
  const task=refreshTask={revision,promise:null};
  task.promise=(async()=>{
  refreshing++;activity();
  try{
   const data=await CrateLocalAPI.json('/api/resources',{cache:'no-store'});
   if(revision!==requestRevision){
    // A save may finish before the first stock-resource check. Keep that check
    // without replacing the newer Mod directory returned by the save.
    if(!state?.ready&&data.ready){state={...data,...state};render();}
    return state;
   }
   state=data;render();return data;
  }catch(e){if(revision!==requestRevision)return state;throw e;}finally{refreshing--;if(refreshTask===task)refreshTask=null;activity();}
  })();return task.promise;
 }
 async function open(){
  const revision=++dialogRevision,draft=draftRevision;
  $('resourceError').textContent='';$('resourceActivity').textContent='';
  fillDraft(state?.mod);
  if(!dialog.open)dialog.showModal();
  try{await refresh();if(dialog.open&&revision===dialogRevision&&draft===draftRevision)fillDraft(state?.mod);}
  catch(e){if(dialog.open&&revision===dialogRevision)$('resourceError').textContent=e.message;}
 }
 function setBusy(value){busy=value;_i18n?.setBusy('resources',value);for(const id of ['modRoot','modBrowse','modClear','resourceClose'])$(id).disabled=value||analyzing;for(const input of baseRadios)input.disabled=value||analyzing;baseChoice();$('resourceCancel').disabled=value;activity();}
 async function listFolders(path,focusList=false){
  const session=picker;
  if(!session||!folderDialog.open)return;
  session.request?.abort();
  const request=new AbortController();
  session.request=request;
  session.path=null;
  folderPath.value=path;
  folderUp.disabled=folderSelect.disabled=true;
  folderList.replaceChildren();
  folderStatus.textContent=_t('正在读取文件夹…');
  try{
   const data=await CrateLocalAPI.json('/api/resources/folders',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path}),signal:request.signal
   });
   if(request.signal.aborted||picker!==session||!folderDialog.open)return;
   session.path=data.path;
   if(folderPath.value===path)folderPath.value=data.path;
   session.parent=data.parent;
   folderUp.disabled=data.parent===null;
   folderSelect.disabled=!data.path||folderPath.value!==data.path;
   const buttons=data.folders.map(folder=>{
    const button=document.createElement('button');
    button.type='button';
    button.textContent=folder.name;
    button.onclick=()=>listFolders(folder.path,true);
    return button;
   });
   folderList.replaceChildren(...buttons);
   folderList.scrollTop=0;
   folderStatus.textContent=buttons.length?'':_t('没有子文件夹。');
   if(focusList&&folderPath.value===data.path)folderList.focus();
  }catch(error){
   if(request.signal.aborted||picker!==session||!folderDialog.open)return;
   folderStatus.textContent=error.status===400?_t('无法读取此文件夹，请检查路径或选择其他位置。'):error.message;
  }
 }
 async function nativeFolderPicker(target){
  const title=document.title;
  const marker=`[Crate Atlas ${globalThis.crypto.randomUUID()}]`;
  const markedTitle=`${marker} ${title}`;
  const restoreTitle=()=>{if(document.title===markedTitle)document.title=title;};
  document.title=markedTitle;
  const timer=setTimeout(restoreTitle,1000);
  try{
   return await CrateLocalAPI.json('/api/resources/native-folder-picker',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({marker,target:target==='baseRoot'?'base':'mod',initial:$(target).value})
   });
  }finally{clearTimeout(timer);restoreTitle();}
 }
 async function browse(target,event){
  if(busy||analyzing||target==='baseRoot'&&baseSource()!=='directory')return;
  ++draftRevision;
  const session=picker={target,path:null,revision:dialogRevision};
  setBusy(true);
  $('resourceError').textContent='';
  $('resourceActivity').textContent='';
  if(event?.isTrusted&&window.top===window&&document.hasFocus()&&globalThis.crypto?.randomUUID){
   $('resourceActivity').textContent=_t('请在弹出的对话框中选择文件夹');
   let native;
   try{native=await nativeFolderPicker(target);}catch{ /* The in-page picker still lets the user proceed. */ }
   if(picker!==session||!dialog.open)return;
   if(native?.available){finishBrowse(session,native.path);return;}
   $('resourceActivity').textContent='';
  }
  $('resourceFolderTitle').textContent=_t(target==='baseRoot'?'选择本体目录':'选择游戏目录');
  folderDialog.showModal();
  return listFolders($(target).value.trim());
 }
 $('resourceFolderForm').onsubmit=event=>{event.preventDefault();return listFolders(folderPath.value.trim(),true);};
 $('resourceFolderDrives').onclick=()=>listFolders('',true);
 folderUp.onclick=()=>listFolders(picker.parent,true);
 folderPath.addEventListener('input',()=>{folderSelect.disabled=!picker?.path||folderPath.value!==picker.path;});
 folderSelect.onclick=()=>{
  if(!picker?.path||folderPath.value!==picker.path||!dialog.open||picker.revision!==dialogRevision)return;
  picker.selected=picker.path;
  folderDialog.close();
 };
 $('resourceFolderCancel').onclick=()=>folderDialog.close();
 function finishBrowse(session,path=null){
  if(!session||picker!==session)return;
  picker=null;
  session.request?.abort();
  setBusy(false);
  if(!dialog.open||session.revision!==dialogRevision)return;
  if(path){++draftRevision;$(session.target).value=path;}
  $('resourceActivity').textContent=_t(path?'目录已填入，点击“保存并关闭”应用。':'已取消选择，目录输入保持不变。');
  $(session.target==='baseRoot'?'baseBrowse':'modBrowse').focus();
 }
 folderDialog.addEventListener('close',()=>finishBrowse(picker,picker?.selected));
 async function save(selection,closeAfter=false){
  if(busy||analyzing)return;++requestRevision;setBusy(true);$('resourceError').textContent='';$('resourceActivity').textContent=_t('正在检查并保存目录…');
  const before=selectionOf(state?.mod);
  let saved=false;
  try{
   const data=await CrateLocalAPI.json('/api/resources/mod',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(selection)});
   saved=true;++requestRevision;state={...state,mod:data};$('version').value=data.configured||data.root?'directory':'yr';render();fillDraft(data);
   $('resourceActivity').textContent=data.configured||data.root?_t('目录已保存并启用。'):_t('已清除游戏目录，切换为内置尤复资源。');
   if(closeAfter)dialog.close();
  }catch(e){$('resourceError').textContent=e.message;$('resourceActivity').textContent=saved?_t('目录已保存，页面状态未能更新；请重新打开设置查看。'):_t('保存未完成，请检查目录后重试；输入已保留。');}
  finally{setBusy(false);}
  if(saved){
   const after=selectionOf(state.mod);
   const directoryChanged=before.root!==after.root||before.baseSource!==after.baseSource||before.baseRoot!==after.baseRoot;
   await window.CrateResourceUI.onApplied?.($('version').value,state.mod,directoryChanged);
  }
 }
 $('resourcesOpen').onclick=open;$('resourceClose').onclick=()=>save(draft(),true);
 $('resourceCancel').onclick=()=>dialog.close();
 $('modClear').onclick=()=>save({root:'',baseSource:'builtin',baseRoot:''});
 $('modBrowse').onclick=event=>browse('modRoot',event);$('baseBrowse').onclick=event=>browse('baseRoot',event);
 for(const id of ['modRoot','baseRoot'])$(id).addEventListener('input',()=>++draftRevision);
 for(const input of baseRadios)input.addEventListener('change',()=>{if(input.checked){++draftRevision;baseChoice();}});
 dialog.addEventListener('close',()=>{++dialogRevision;if(folderDialog.open)folderDialog.close();else finishBrowse(picker);});
 dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
 $('version').addEventListener('change',render);
 window.CrateResourceUI={onApplied:null,get mod(){return state?.mod;},pickerResources:()=>state?.ready?Promise.resolve(state):refresh(true),get loading(){return busy||refreshing>0;},
  get idleCatalogKey(){return !busy&&!analyzing&&!refreshing&&state?.mod?.ready?JSON.stringify(selectionOf(state.mod)):null;},
  setAnalyzing(value){analyzing=value;setBusy(busy);},async resolve(choice,preferredVersion='yr'){
  if(busy)throw Error(_t('目录正在保存，请稍候再分析。'));
  await refresh(true);const version=choice==='auto'?(state.mod?.configured?'directory':preferredVersion==='ra2'?'ra2':'yr'):choice==='shikong'?'directory':choice;
  if(version==='directory'?state.mod?.ready:state.ready?.[version])return version;
  await open();$('resourceError').textContent=version==='directory'?_t('请设置地图对应的游戏根目录，然后保存。'):_t('内置资源不完整，请重新完整解压工具包。');return null;
 },async ensure(version){return !!await this.resolve(version);}};
 refresh(true).catch(e=>{$('resourceSummary').textContent=e.message;});
})();
