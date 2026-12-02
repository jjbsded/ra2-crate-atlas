(function(root){
 'use strict';
 const debug=root.CrateCacheDebug;
 const stateKey='crate-atlas.cache-window.v1';
 let position={};
 try{position=JSON.parse(sessionStorage.getItem(stateKey))||{};}catch{}
 function save(){try{sessionStorage.setItem(stateKey,JSON.stringify(position));}catch{}}
 const en=root.CrateI18n?.language==='en';
 const t=(zh,eng)=>en?eng:zh;
 const names={
  'thumbs':['对象缩略图','Object thumbnails'],'sim.images':['模拟素材','Simulation images'],'sim.ground':['编辑地表','Edited ground'],'sim.blocks':['编辑图块','Edit blocks'],'sim.art':['放置与移动虚影','Placement sprites'],'sim.plans':['近期编辑方案','Recent edit plans'],
  'ranges.prefetch':['范围预加载','Range prefetch'],'ranges.stages':['已打开的地图范围','Opened map ranges'],'raster.view':['大地图画布','Map canvases'],'raster.regions':['区域图层','Region layers'],'raster.labels':['地图标签图层','Map label layer'],'raster.tiles':['多级预览图块','Map preview tiles'],'raster.widths':['地图文字宽度','Map text widths'],'raster.badges':['选中标签宽度','Selection text widths'],
  'regions.crops':['区域统计截图','Region snapshots'],'regions.titles':['区域标题','Region title sprites'],'risk.pages':['地块列表分页','Cell list pagination'],'transfer':['转移来源','Transfer origins'],'sea.paths':['海陆直通','Land–sea connections'],
  'buff.labels':['Buff 数字图像','Buff label sprites'],'buff.values':['Buff 数字文本','Buff text values'],'buff.sources':['Buff 数据源','Buff sources'],'buff.fields':['Buff 期望场','Buff fields'],'buff.kernels':['Buff 概率核','Buff kernels'],'formation.trials':['固守分配试算','Guard allocation trials'],'formation.recent':['近期评估布局','Recent layout scores'],'formation.history':['布阵历史','Layout history'],
  'prob.denominators':['精确分母','Exact denominators'],'prob.opening':['开局概率','Opening probabilities'],'prob.index':['概率索引','Probability indices'],'prob.exact':['精确概率','Exact probabilities'],'prob.regular':['常规刷新','Regular spawns'],'prob.random':['随机抽样','Random samples'],'prob.rgb':['颜色换算','Color conversion'],'prob.alpha':['透明度曲线','Opacity curves'],'prob.display':['倍率换算','Multiplier conversions'],
  '3d.visible':['3D 可见模型（使用中）','3D visible models (in use)'],'3d.budget':['3D 共用缓存预算','3D shared cache budget'],'service.memory-budget':['地图与地形共用预算','Map and terrain cache budget'],'3d.textures':['3D 共用贴图','3D shared textures'],'service.terrain-prepared':['3D 地图资源索引','3D map resources'],'service.source-ini':['地图 INI 索引','Map INI indices'],'service.terrain-uv':['3D 贴图采样索引','3D texture sample indices'],'service.cliff-faces':['3D 岩壁面','3D cliff faces'],'3d.decoded':['3D 地形图块','3D terrain patches'],'3d.encoded':['3D 压缩纹理','3D compressed textures'],'3d.recent':['3D 近期视野','3D recent terrain'],'3d.labels':['3D 数字材质','3D label materials'],
  'toy.atlas':['共享素材图集','Shared art atlases'],'toy.chunks':['地图绘制图块','Map drawing tiles'],'toy.scenes':['地图场景','Map scenes'],'toy.ground':['单种地形纹理','Terrain-type textures'],'toy.pixels':['图集像素页','Atlas pixel pages'],'toy.objects':['转换后的对象','Converted objects'],'toy.thumbs':['对象预览图块','Object previews'],'toy.rules':['游戏规则','Game rules'],'toy.reports':['地图分析结果','Map reports'],'toy.snapshots':['增量概率快照','Incremental snapshots'],'toy.distributions':['落点概率分布','Spawn distributions'],
  'service.jobs':['最近分析任务','Recent analysis jobs'],'service.expired':['过期会话记录','Expired session records'],'service.leases':['已释放租约','Released leases'],'service.catalogs':['游戏目录选图','Game map catalogs'],'service.terrain':['地形素材','Terrain tile art'],'service.palettes':['光照色盘','Lighting palettes'],'service.sprites':['对象帧','Object sprites'],'service.contexts':['渲染上下文','Render contexts'],'service.reports':['地图报告','Map reports'],'service.layouts':['已解码地图','Decoded maps'],'service.probabilities':['概率任务结果','Probability results'],'service.incremental':['增量概率状态','Incremental states'],'service.kernels':['精确概率核','Exact probability kernels'],'service.flat':['原始地表图块','Source terrain tiles'],'service.encodings':['压缩地表','Encoded ground'],'service.painted':['编辑后的图块','Painted tiles'],'service.tile-art':['单种地形贴图与岩壁','Terrain-type and cliff textures'],'service.voxels':['体素渲染帧','Voxel frames'],'service.mix':['MIX 资源索引','MIX resource indices'],'service.sessions':['编辑会话','Editor sessions'],
  'disk.precomputed':['内置官方概率预计算（只读）','Bundled official probabilities (read-only)'],'disk.maps':['临时地图分析','Temporary map analyses'],'disk.snapshots':['增量概率快照','Incremental probability snapshots'],'disk.index':['官方绘制索引','Official render indices'],
  'regions.thumbs':['区域缩略图','Region thumbnails'],'rankings':['地块排名','Cell rankings'],'transfer.widths':['转移标签宽度','Transfer text widths'],'toy.catalog':['内置地图库索引','Built-in map catalog'],'toy.sources':['地图源记录','Map sources'],'toy.layouts':['已计算的布局','Computed layouts'],'toy.compatible':['兼容规则布局','Compatible map layouts'],'toy.analysis-source':['分析输入','Analysis input'],'toy.preview':['预览布局','Preview layout'],
  'storage.drafts':['地图编辑草稿','Local edit drafts'],'storage.history':['布阵历史记录','Saved layout history'],'storage.origin':['浏览器报告的站点用量','Browser-reported origin usage'],'storage.idb':['增量概率数据库','Incremental probability database']
 };
 function bytes(n){
  if(!Number.isFinite(n))return '—';
  let u=0;
  while(n>=1024&&u<4){n/=1024;u++;}
  return (u?n.toFixed(n<10?2:1):n)+' '+['B','KiB','MiB','GiB','TiB'][u];
 }
 const title=t('缓存统计','Cache statistics');
 function node(tag,txt){const el=document.createElement(tag);if(txt!==undefined)el.textContent=txt;return el;}
 function table(parent,label,rows){
  const el=node('table'),head=el.createTHead().insertRow(),body=el.createTBody();
  const caption=el.createCaption();caption.textContent=label;
  const sizes=rows.filter(r=>r.bytes!=null),losses=rows.filter(r=>r.evicted!=null);
  if(label!==t('浏览器存储','Browser storage')&&(sizes.length||losses.length)){
   const totals=[];
   if(sizes.length)totals.push(bytes(sizes.reduce((n,r)=>n+r.bytes,0)));
   if(losses.length)totals.push(t('淘汰 ','Evicted ')+losses.reduce((n,r)=>n+r.evicted,0));
   caption.append(node('small',t('已计量 ','Measured ')+totals.join(' · ')));
  }
  for(const caption of [t('缓存','Cache'),t('条目','Entries'),t('占用','Size'),t('上限','Limit'),t('累计淘汰','Evicted')])head.append(node('th',caption));
  for(const r of rows){
   const row=body.insertRow();
   const loss=Number.isFinite(r.evicted)?String(r.evicted)+(r.evicted>0&&r.evictedBytes!=null?' · '+bytes(r.evictedBytes):''):'—';
   const limit=[r.limit==null?'':bytes(r.limit),r.entryLimit==null?'':r.entryLimit+t(' 项',' entries')].filter(Boolean).join(' / ')||'—';
   for(const value of [names[r.name]?.[en?1:0]??r.name,r.entries??'—',bytes(r.bytes),limit,loss])row.insertCell().textContent=value;
  }
  parent.append(el);
 }
 function groupRows(rows){
  const result=new Map();
  for(const r of rows){
   let value=result.get(r.name);
   if(!value){result.set(r.name,{...r});continue;}
   for(const key of ['entries','bytes','limit','entryLimit','evicted','evictedBytes']){
    if(r[key]==null||value[key]==null)delete value[key];else value[key]+=r[key];
   }
  }
  return [...result.values()].sort((a,b)=>a.name.localeCompare(b.name));
 }
 function localRows(){
  const drafts={name:'storage.drafts',entries:0,bytes:0},history={name:'storage.history',entries:0,bytes:0};
  if(!root.CrateWebConfig?.static)drafts.limit=8*1024*1024;
  try{
   for(let i=0;i<localStorage.length;i++){
    const key=localStorage.key(i);
    const row=/^crate-atlas\.formation-history\./.test(key)?history:/^(crate-atlas\.(regions|formation-reserves|draft-access)\.v1|crate-simulation-v1:)/.test(key)?drafts:null;
    if(!row)continue;
    const value=localStorage.getItem(key);
    if(value===null)continue;
    if(row===history){
     try{row.entries+=JSON.parse(value).length||0;}catch{}
    }else if(!key.startsWith('crate-atlas.draft-access.'))row.entries++;
    row.bytes+=(key.length+value.length)*2;
   }
   return [drafts,history];
  }catch{return [];}
 }
 async function databaseCount(){
  const name='crate-incremental-probability-v1';
  if(!root.indexedDB?.databases)return null;
  if(!(await indexedDB.databases()).some(d=>d.name===name))return 0;
  return await new Promise((resolve,reject)=>{
   const q=indexedDB.open(name);
   q.onupgradeneeded=()=>q.transaction.abort();
   q.onerror=()=>reject(q.error);
   q.onsuccess=()=>{
    const db=q.result;
    try{const count=db.transaction('states').objectStore('states').count();
     count.onsuccess=()=>resolve(count.result);count.onerror=()=>reject(count.error);
    }catch(e){reject(e);}finally{db.close();}
   };
  });
 }
 const toggle=document.getElementById('cacheDebugToggle');
 if(!debug||!toggle)return;
 toggle.textContent=title;toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls','cacheDebugWindow');
 const panel=node('section'),header=node('header'),close=node('button','×'),scroll=node('div'),foot=node('footer');
 panel.id='cacheDebugWindow';panel.className='cache-window';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-label',title);
 if('showPopover' in panel)panel.popover='manual';
 close.type='button';close.setAttribute('aria-label',t('关闭','Close'));close.title=t('关闭','Close');
 header.append(node('strong',title),close);scroll.className='cache-scroll';
 panel.append(header,scroll,foot);document.body.append(panel);
 let generation=0,timer=null,server=[],persistent=[],lastIO=0,worker=[],busy=false,ioBusy=false,workerBusy=false,serviceError=false,lastText='';
 const isToy=!!root.CrateWebConfig?.static;
 function render(){
  const current=debug.snapshot();
  const losses=new Map(current.filter(r=>r.name.startsWith('storage.')).map(r=>[r.name,r]));
  const fragment=document.createDocumentFragment();
  const groups=[
   [t('当前页面 · 内存','Current page · memory'),groupRows(current.filter(r=>!r.name.startsWith('storage.')))],
   [t('运行中的计算线程','Active workers'),groupRows(worker)],
   [t('浏览器存储','Browser storage'),persistent.map(r=>r.name==='storage.origin'?r:{...r,evicted:losses.get(r.name)?.evicted||0,evictedBytes:losses.get(r.name)?.evictedBytes})],
   [t('本地服务 · 内存','Local service · memory'),server.filter(r=>!r.name.startsWith('disk.'))],
   [t('本地服务 · 磁盘','Local service · disk'),server.filter(r=>r.name.startsWith('disk.'))]
  ];
  const status=t('占用按缓存自身的字节或像素估算。淘汰按页面、运行中的线程或服务本次生命周期累计。— 表示未提供。共享资源可能出现在多行，站点用量由浏览器估算。','Sizes use cache weights or pixel estimates. Evictions are counted for this page, active worker or service lifetime. — means unavailable. Shared data can appear in multiple rows; origin usage is a browser estimate.');
  foot.textContent=(serviceError?t('服务统计暂不可用。','Service statistics unavailable. '):'')+(busy?t('部分线程正在计算。','Some workers are busy. '):'')+status;
  const text=JSON.stringify(groups);
  if(text===lastText)return;
  lastText=text;
  for(const [label,rows] of groups)if(rows.length)table(fragment,label,rows);
  const top=scroll.scrollTop;scroll.replaceChildren(fragment);scroll.scrollTop=top;
 }
 async function sampleStorage(){
  const rows=localRows();
  const [estimate,db]=await Promise.allSettled([navigator.storage?.estimate?.(),isToy?databaseCount():null]);
  if(estimate.value)rows.push({name:'storage.origin',bytes:estimate.value.usage,limit:estimate.value.quota});
  if(db.value!=null)rows.push({name:'storage.idb',entries:db.value,entryLimit:4});
  return rows;
 }
 let request=null;
 function refresh(){
  if(panel.hidden||document.hidden)return;
  const ticket=generation;
  render();
  if(!workerBusy){
   workerBusy=true;debug.workerRows().then(res=>{if(ticket===generation){worker=res.rows;busy=res.busy;render();}}).finally(()=>{if(ticket===generation)workerBusy=false;});
  }
  if(ioBusy||Date.now()-lastIO<10000)return;
  ioBusy=true;lastIO=Date.now();request=new AbortController();
  const remote=isToy?Promise.resolve([]):fetch('/api/cache-stats',{cache:'no-store',signal:request.signal}).then(async r=>{if(!r.ok)throw Error(r.status);return (await r.json()).rows;});
  Promise.allSettled([remote,sampleStorage()]).then(([a,b])=>{
   if(ticket!==generation)return;
   ioBusy=false;serviceError=a.status==='rejected';
   if(a.status==='fulfilled')server=a.value;
   if(b.status==='fulfilled')persistent=b.value;
   render();
  });
 }
 function hide(){
  generation++;clearInterval(timer);timer=null;request?.abort();workerBusy=ioBusy=false;
  panel.hidePopover?.();panel.hidden=true;
  position.open=false;save();
  toggle.setAttribute('aria-expanded','false');toggle.focus({preventScroll:true});
 }
 toggle.onclick=()=>{
  if(!panel.hidden){hide();return;}
  generation++;panel.hidden=false;panel.showPopover?.();toggle.setAttribute('aria-expanded','true');
  if(Number.isFinite(position.x)&&Number.isFinite(position.y))move(position.x,position.y);
  position.open=true;save();
  lastIO=0;refresh();timer=setInterval(refresh,1500);close.focus({preventScroll:true});
 };
 close.onclick=hide;
 panel.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();e.preventDefault();hide();}};
 function move(x,y){const b=panel.getBoundingClientRect();panel.style.right='auto';panel.style.left=Math.max(0,Math.min(x,innerWidth-b.width))+'px';panel.style.top=Math.max(0,Math.min(y,innerHeight-b.height))+'px';}
 let drag=null;
 header.onpointerdown=e=>{if(e.target===close||e.button!==0)return;const b=panel.getBoundingClientRect();drag=[e.clientX-b.left,e.clientY-b.top];header.setPointerCapture(e.pointerId);e.preventDefault();};
 header.onpointermove=e=>{if(drag)move(e.clientX-drag[0],e.clientY-drag[1]);};
 header.onlostpointercapture=()=>{
  if(drag){const b=panel.getBoundingClientRect();position.x=b.x;position.y=b.y;save();}
  drag=null;
 };
 root.addEventListener('resize',()=>{if(!panel.hidden){const b=panel.getBoundingClientRect();move(b.x,b.y);}});
 if(position.open)toggle.click();
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})(globalThis);
