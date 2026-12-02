/* Map report and cell detail presentation. No viewport or analysis state. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const probability=root.CrateProbabilityDisplay||(typeof require==='function'?require('./probability-display.js'):null);
 const finite=root.CrateFiniteRetry||(typeof require==='function'?require('./finite-retry.js'):null);
 const opening=root.CrateOpeningProbability||(typeof require==='function'?require('./opening-probability.js'):null);
 const buffReference=root.CrateBuffReference||(typeof require==='function'?require('./buff-reference.js'):null);
 const riskPagination=root.CrateRiskPagination||(typeof require==='function'?require('./risk-pagination.js'):null);
 const listOrder=root.CrateCellListOrder||(typeof require==='function'?require('./cell-list-order.js'):null);
 const fixed=n=>Number(n).toFixed(1),pct=probability.percent;
 const removalNames={building:_t('建筑'),mineral:_t('矿物'),terrain:_t('树木／地形物'),unit:_t('单位')};
 const removalText=c=>(c.removable||[]).map(o=>`${removalNames[o.category]||o.category} ${o.type}`).join('、')||_t('其他格子的占用（影响附近搜索）');
 const landNames=[_t('平地'),_t('道路'),_t('水面'),_t('不可通行地面'),_t('围墙'),_t('矿石'),_t('海滩'),_t('粗糙地面'),_t('冰面'),_t('铁轨'),_t('隧道')];
 const previewLabel=meta=>_t('外观预览');
 const convertedObjectTypes=new WeakMap(),presetCells=new WeakMap();
 function cellPresets(plan,c){
  if(!plan)return [];
  let cells=presetCells.get(plan);
  if(!cells){
   cells=new Map();
   for(const o of plan.placements||[])if(root.CrateSimulationModel?.presetUnit(o)){
    const key=o.x+','+o.y;
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push(o);
   }
   presetCells.set(plan,cells);
  }
  return cells.get(c.x+','+c.y)||[];
 }
 const footerOrigins=new WeakMap(),outcomeLabels=new WeakMap(),footers=new WeakMap();
 const riskFields=['markers','potentialMarkers','zeroProbabilityRockCandidates'];
 // Keep an exact, bounded numeric snapshot. Updates need no joined strings or
 // temporary arrays and still detect a caller changing an array in place.
 const riskSnapshot=data=>riskFields.map(field=>{const list=data[field];if(!list)return null;const flat=new Int32Array(list.length*2);for(let i=0;i<list.length;i++){flat[i*2]=list[i][0];flat[i*2+1]=list[i][1];}return flat;});
 function sameRisks(data,snapshot){
  if(!snapshot)return false;
  for(let f=0;f<riskFields.length;f++){const list=data[riskFields[f]],flat=snapshot[f];if(!list){if(flat)return false;continue;}if(!flat||flat.length!==list.length*2)return false;for(let i=0;i<list.length;i++)if(list[i][0]!==flat[i*2]||list[i][1]!==flat[i*2+1])return false;}
  return true;
 }
 const scientific=value=>value.toExponential(2).replace('e+','e');
 function compactProbability(n,d){
  if(!n)return '0.00';
  let exponent=n.toString().length-d.toString().length;
  if(n*10n**BigInt(-exponent)<d)exponent--;
  const scaled=n*10n**BigInt(2-exponent);
  let digits=Number((2n*scaled+d)/(2n*d));
  if(digits===1000){digits=100;exponent++;}
  return exponent>=-3?(digits*10**(exponent-2)).toFixed(2-exponent):(digits/100).toFixed(2)+'e'+exponent;
 }
 function outcomeText(exact){
  const {failureNumerator,denominator}=exact,lang=_i18n?.language,cached=outcomeLabels.get(exact);
  if(cached?.n===failureNumerator&&cached.d===denominator&&cached.lang===lang)return cached.text;
  const d=BigInt(denominator),failure=BigInt(failureNumerator),success=d-failure;
  const percent=n=>(Number((2000n*n+d)/(2n*d))/10).toFixed(1)+'%';
  const text=success*1000n>=d&&failure*1000n>=d?
   _t`生成成功 ${percent(success)} · 生成失败 ${percent(failure)}`:
   _t`成功 ${compactProbability(success,d)} · 失败 ${compactProbability(failure,d)}`;
  outcomeLabels.set(exact,{n:failureNumerator,d:denominator,lang,text});
  return text;
 }

 function originSummary(data,display){
  const published=display.metadata.summary;
  if(published?.origins)return published;
  let summary=footerOrigins.get(data);
  if(!summary){
   const ghostCells=[];
   summary={origins:opening.regularOrigins(data,ghostCells),ghostCells};
   footerOrigins.set(data,summary);
  }
  return summary;
 }
 const ghostIndices=new WeakMap();
 function ghostKeys(data,display){
  const {ghostCells}=originSummary(data,display);
  if(!ghostIndices.has(ghostCells))ghostIndices.set(ghostCells,new Set(ghostCells.map(([x,y])=>y*512+x)));
  return ghostIndices.get(ghostCells);
 }
 function footer(data,regular,display,mode,radius){
  const buff=mode==='buff'||mode==='units',r=buff?buffReference.radius(radius):0;
  const cached=footers.get(display),lang=_i18n?.language;
  if(cached?.r===r&&cached.lang===lang)return cached.lines;
  const policy=display.metadata.probabilityPolicy,openingInfo=display.metadata.opening;
  const summary=originSummary(data,display),counts=summary.origins;
  const percent=n=>(100*n/counts.total).toFixed(1)+'%';
  const origins=_t`重抽 ${percent(counts.retry)} · 转移 ${percent(counts.transfer)} · 落箱 ${percent(counts.land)}`+
   (counts.ghost?_t` · 失败不重抽 ${percent(counts.ghost)}`:'');
  const outcomes=outcomeText(summary?.outcome||data.probability.exact);
  const ordinary=regular._denominator?finite.ratio(regular.baselineNumerator,regular._denominator):regular.baselineProbability;
  const open=openingInfo?.baselineProbability??ordinary,delta=open-ordinary;
  const reference=display.difference?(Math.abs(delta)<=Number.EPSILON*Math.max(open,ordinary)?0:delta):open;
  const value=scientific(buff?(r===1?0:reference*buffReference.baseline(r)):reference);
  const base=display.difference?(buff?_t`基础期望差 ${value}`:_t`基础概率差 ${value}`):
   (buff?_t`基础期望 ${value}`:_t`基础概率 ${value}`);
  const lines={origins:(policy?_t('开局坐标占比'):_t('坐标占比'))+' · '+origins,
   outcomes:(display.difference?_t('开局')+' · ':'')+outcomes,base};
  footers.set(display,{r,lang,lines});return lines;
 }

 function completionText(data){
  const meta=data.metadata;
  const name=meta.officialMap||meta.localMap?.campaignSlot?_i18n?.mapName(meta)||meta.displayName:meta.displayName||meta.name;
  const size=meta.size?.length>=4?`${meta.size[2]} × ${meta.size[3]}`:'';
  const climates={TEMPERATE:'温和',SNOW:'雪地',URBAN:'城市',NEWURBAN:'新城市',DESERT:'沙漠',LUNAR:'月球'};
  const archive=meta.officialMap?.sourceArchive;
  const path=meta.localMap?.path||(archive&&meta.filename?`${archive}::${meta.filename}`:meta.filename);
  return [_t('地图已加载'),name||meta.filename,size,meta.theater&&_t(climates[meta.theater]||meta.theater),path].filter(Boolean).join(' · ');
 }
 function completion(data){return completionText(data);}
 function retryDetails(data,lookup){
  const approx=data.metadata.approximation;
  if(!approx?.retryCellCount)return '';
  const positions=approx.retryCells;
  const cells=lookup&&Array.isArray(positions)&&positions.length===approx.retryCellCount?
   positions.map(([x,y])=>lookup.get(x+','+y)||{x,y}):data.cells.filter(c=>c.assumedRetry);
  return cells.map(c=>{
   const reasons=(c.retryAssumptions||[]).map(reason=>_i18n?.message(reason)??reason);
   return `(${c.x}, ${c.y}) · ${reasons.join('；')||_t('报告未记录原因')}`;
  }).join('\n');
 }
 function create({document=root.document,onListFocus,onListStep,onListBoundary,onSpecialTab}={}){
  const $=id=>document.getElementById(id);let lastReport=null,lastRisks=null,lastRiskStatus='',lastRetryDetails='',technicalOpen=false,technicalNode=null;
  const riskStatus=data=>[data.metadata.riskPredictionVersion,data.metadata.riskUnknownCellCount,data.metadata.approximation?.retryCellCount,data.clearance?.model,data.clearance?.unknownCellCount].join('|');
  let focusCell=()=>{};
  const emptyConnections=[];let connectionValue=null,riskSpecs=null,connectionLookup=null,rankings=null,rankKind='crate',riskKind='current',asideMode='details',viewing=false;
  let specialKind='connections',ghostData=null,ghostDisplay=null;
  function ghostReason(c){
   if(c?.terrain)return _t`地形物 ${c.terrain}`;
   if(c?.slope>4)return _t`坡型 ${c.slope}`;
   return _t('报告未记录原因');
  }
  const rankResults=new Map(),rankEmpty=[];
  const rankTabs=[['crate','落箱概率'],['buff','Buff期望'],['cost','造价'],['sale','卖价']];
  const rankAmount=(kind,key)=>{const result=rankResults.get(kind),value=result.values[key];return kind==='cost'||kind==='sale'?value.toLocaleString()+(result.conditionalKeys?.has(key)?'?':''):result.display?.format?result.display.format(value)+'×':listOrder.amount(value);};
  const geographical=new Map();let riskOrderRevision=0,connectionOrderRevision=0,originY=0;
  const lists=[{grid:$('markerList'),label:'放箱后禁行',kind:'blocked',group:'risks',onActivate:()=>setRiskKind('current')},{grid:$('potentialList'),label:'清空对象后潜在禁行',kind:'blocked',group:'risks',onActivate:()=>setRiskKind('potential'),title:removalText}];
  if($('seaLandList'))lists.push({grid:$('seaLandList'),label:'海陆直通格',kind:'connections'});
  if($('ghostList'))lists.push({grid:$('ghostList'),label:'失败不重抽',kind:'ghost',title:ghostReason,text:id=>{
   const x=id&511,y=id>>>9;
   return '('+x+', '+y+') · '+ghostReason(connectionLookup?.get(x+','+y));
  }});
  for(const spec of lists)spec.coordinate=item=>Array.isArray(item)?item:[item&511,item>>>9];
  for(const [kind,label]of rankTabs){const grid=$(kind+'RankList');if(grid)lists.push({grid,rankKind:kind,kind:'ranking',label,coordinate:key=>[key&511,key>>>9],text:(key,index)=>`${rankAmount(kind,key)} (${index+1})`});}
  const risks=riskPagination.create({document,aside:$('mapAside'),host:$('coordinateLists'),onStep:onListStep,onBoundary:onListBoundary,onFocus:(c,list)=>{onListFocus?.(list.kind);focusCell(c,list.kind);},lists});
  const reverse=positions=>positions?{get:key=>positions[key]?positions[key]-1:undefined}:null;
  function geographicSpec(name,spec,version){
   if(!spec.items.length){geographical.delete(name);return {...spec,items:emptyConnections,immutable:true};}
   let job=geographical.get(name);
   if(job?.version!==version){
    job={version,result:job?.result};geographical.set(name,job);
    const valid=()=>geographical.get(name)===job;
    const yieldToUI=async()=>{if(root.CrateMapPriority?.blocked)await root.CrateMapPriority.wait();await (root.scheduler?.postTask?root.scheduler.postTask(()=>{},{priority:'background'}):new Promise(resolve=>setTimeout(resolve,0)));};
    void listOrder.coordinates(spec.items,spec.lookup,{originY,valid,yieldToUI}).then(result=>{if(valid()&&result){job.result=result;refreshLists();}}).catch(error=>{if(valid()){job.error=error.message;refreshLists();}});
   }
   return {...spec,items:job.result?.keys||emptyConnections,positions:reverse(job.result?.positions),immutable:true,empty:job.error?_t('列表加载失败'):job.result?spec.empty:_t('正在计算…')};
  }
  function ghostSpec(){
   const empty={items:emptyConnections,immutable:true};
   if(!ghostData||!ghostDisplay)return empty;
   if((asideMode!=='connections'||specialKind!=='ghost')&&!geographical.has('ghost'))return empty;
   const preview=ghostData.metadata.previewOnly;
   const items=preview?emptyConnections:originSummary(ghostData,ghostDisplay).ghostCells;
   $('ghostCount').textContent=preview?_t('未计算'):_t`${items.length} 格`;
   if(geographical.get('ghost')?.version!==items)geographical.delete('ghost');
   return geographicSpec('ghost',{items,lookup:connectionLookup},items);
  }
  function listSpecs(){return [...riskSpecs.map((spec,i)=>geographicSpec('risk'+i,spec,riskOrderRevision)),...(lists.some(c=>c.kind==='connections')?[geographicSpec('connections',{items:connectionValue?.land||emptyConnections,lookup:connectionLookup},connectionOrderRevision)]:[]),...($('ghostList')?[ghostSpec()]:[]),...lists.filter(c=>c.kind==='ranking').map(c=>{
   const result=rankResults.get(c.rankKind),positions=result?.positions;
   return {items:result?.keys||rankEmpty,immutable:true,positions:reverse(positions),resolve:resolveRankCell,empty:result?'':_t(lastReport?.metadata.previewOnly?'未计算':rankings?.status.error?'排名加载失败':'正在计算…')};
  })];}
  let resolveRankCell=()=>null;
  function refreshLists(changed=false){if(riskSpecs)risks.set(listSpecs(),changed);}
  function connections(value=connectionValue){if(connectionValue!==value)connectionOrderRevision++;connectionValue=value;if($('seaLandLists'))$('seaLandCount').textContent=_t`${value?.land.length||0} 格`;refreshLists();}
  function shipyards(info){
   const node=$('shipyardStatus');if(!node)return;
   const blocked=info?.blocked||[];
   node.hidden=!blocked.length;
   node.title=blocked.map(v=>v.code).join('\n');
   const names={GAYARD:_t('盟军船厂'),NAYARD:_t('苏军船厂'),YAYARD:_t('尤里船厂')};
   node.textContent=!blocked.length?'':info.allDisabled?_t('船厂：地图已禁用全部船厂'):_t('船厂：地图已禁用 ')+blocked.map(v=>names[v.type]||v.type).join('、');
   risks.schedule();
  }
  function setRiskKind(kind){riskKind=kind;for(const [value,button,panel]of [['current','currentRiskTab','currentRiskPanel'],['potential','potentialRiskTab','potentialRiskPanel']]){if(!$(button))continue;$(button).setAttribute('aria-selected',String(value===kind));$(button).tabIndex=value===kind?0:-1;$(panel).hidden=value!==kind;}risks.schedule();}
  function setSpecialKind(kind){
   specialKind=kind;$('seaLandToggle').hidden=kind!=='connections';if($('ghostToggle'))$('ghostToggle').hidden=kind!=='ghost';
   for(const [value,tab,panel]of [['connections','connectionKindTab','connectionPanel'],['ghost','ghostKindTab','ghostPanel']]){
    const active=value===kind;$(tab).setAttribute('aria-selected',String(active));$(tab).tabIndex=active?0:-1;$(panel).hidden=!active;
   }
   refreshLists();risks.schedule();onSpecialTab?.();
  }
  subTabs([['connections','connectionKindTab'],['ghost','ghostKindTab']],setSpecialKind);
  function setRankKind(kind){rankKind=kind;for(const [value]of rankTabs){const button=$(value+'RankingTab');if(!button)continue;button.setAttribute('aria-selected',String(value===kind));button.tabIndex=value===kind?0:-1;$(value+'RankingPanel').hidden=value!==kind;}rankings?.setActive(asideMode==='ranking'&&viewing?kind:null,true);refreshLists();risks.schedule();}
  function subTabs(entries,select){for(const [kind,id]of entries){if(!$(id))continue;$(id).onclick=()=>select(kind);$(id).onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();const at=entries.findIndex(v=>v[1]===id),next=e.key==='Home'?0:e.key==='End'?entries.length-1:(at+(e.key==='ArrowRight'?1:-1)+entries.length)%entries.length;select(entries[next][0]);$(entries[next][1]).focus();};}}
  subTabs([['current','currentRiskTab'],['potential','potentialRiskTab']],setRiskKind);subTabs(rankTabs.filter(([kind])=>$(kind+'RankingTab')).map(([kind])=>[kind,kind+'RankingTab']),setRankKind);
  function rankingChanged(status){
   for(const [kind,result]of rankResults)if(result.data!==lastReport)rankResults.delete(kind);
   if(status.kind){if(status.result)rankResults.set(status.kind,status.result);else rankResults.delete(status.kind);}
   if($('cellRankStatus')){$('cellRankStatus').hidden=!status.pending&&!status.error;$('cellRankStatus').textContent=status.error||_t('正在计算…');}
   refreshLists();
  }
  const rememberTechnical=()=>{if(technicalNode)technicalOpen=!!technicalNode.open;};
 function appendRow(table,label,value){const tr=document.createElement('tr'),th=document.createElement('th'),td=document.createElement('td');th.textContent=label;td.textContent=value;tr.append(th,td);table.append(tr);}

 function cell(c,data,display,hover=false){
  rememberTechnical();const info=document.createDocumentFragment(),table=document.createElement('table');info.append(table);
  $('selectedCoord').textContent=`${c.x}, ${c.y}`;
  if(!hover)risks.select(`${c.x},${c.y}`);
  if(c.virtual){appendRow(table,_t('地面'),_t('无地形格'));appendRow(table,_t('区域'),_t('有效坐标'));appendRow(table,_t('落箱概率'),'0%');$('cellInfo').replaceChildren(info);return;}
  const preview=!!data.metadata.previewOnly;
  if(preview)appendRow(table,_t('模式'),_t('外观预览（未计算概率）'));
  else{
   appendRow(table,_t('倍率'),(display.format?display.format(display.get(c).multiplier):fixed(display.get(c).multiplier))+'×');
   appendRow(table,display.difference?_t('概率差'):_t('落箱概率'),pct(display.probability?display.probability(c):c.probability));
  }
  appendRow(table,_t('高度'),String(c.level));
  appendRow(table,_t('地面'),c.terrainError?_t('未知'):landNames[c.land]||_t('未知'));
  const hidden=data.rendering?.objects?.hidden;
  let converted=hidden&&convertedObjectTypes.get(hidden);
  if(hidden&&!converted){
   converted=new Set(hidden.filter(o=>o.reason==='converted-to-overlay').map(o=>o.type));
   convertedObjectTypes.set(hidden,converted);
  }
  const presets=cellPresets(data.metadata.simulationPlan,c);
  function objectNames(objects,separator,deck){
   const remaining=presets.filter(o=>deck===undefined||!!o.onBridge===deck);
   return objects.map(name=>{
    const i=remaining.findIndex(o=>o.type===name);
    if(i>=0)return root.CrateSimulationModel.presetLabel(remaining.splice(i,1)[0],_i18n?.language);
    return data.metadata.missingUnitTypes?.includes(name)?_t`${name}（单位不存在）`:converted?.has(name)?_t`${name}(转Overlay)`:name;
   }).join(separator)||_t('无');
  }
  appendRow(table,_t('对象'),objectNames(c.objects,', '));
  const [name,variant]=c.visualOverlay||[c.overlayName,c.overlayData];
  const overlayName=name||(Number.isInteger(c.overlay)&&c.overlay!==255?_t('未知类型 ')+c.overlay:null);
  appendRow(table,'Overlay',overlayName?(Number.isInteger(variant)?`${overlayName}:${variant}`:overlayName):_t('无'));
  if(!c.usable)appendRow(table,_t('区域'),c.visibleBand?_t('顶部禁区'):_t('地图边界外'));
  if(c.terrainError)appendRow(table,_t('地形告警'),c.terrainError);
  if(c.assumedRetry)appendRow(table,_t('未知对象'),(c.retryAssumptions||[]).join('；'));
  if(c.bridge){
   appendRow(table,_t('桥梁'),c.bridge.kind==='high'?_t`高桥 · 桥面高度 ${c.bridge.deckLevel}`:_t('低桥'));
   if(c.bridge.kind==='high'&&c.objectsGround){appendRow(table,_t('桥面对象'),objectNames(c.objectsDeck,'、',true));appendRow(table,_t('桥下对象'),objectNames(c.objectsGround,'、',false));}
  }
  const text=preview?'':c.riskKnown===false?_t('该格放箱后的地面暂无法判断。'):c.marked?_t('放箱后无法通行。'):c.potentialMarked?_t('清空对象后放箱将无法通行。'):c.bridge&&c.status==='retry'?_t('桥梁所在格无法放箱。'):'';
  if(text){const note=document.createElement('p');note.className='cause';note.textContent=text;info.append(note);}
  const technical=document.createElement('details'),summary=document.createElement('summary'),fields=document.createElement('table');summary.textContent=_t('技术详情');
  technical.id='cellTechnicalDetails';technical.open=technicalOpen;technicalNode=technical;technical.ontoggle=()=>{if(technicalNode===technical)technicalOpen=technical.open;};
  appendRow(fields,'TMP',`${c.file} / ${c.subTile}`);
  appendRow(fields,_t('坡型'),String(c.slope));if(!preview)appendRow(fields,_t('投影分组'),c.primary?_t('首选'):_t('次选'));
  technical.append(summary,fields);info.append(technical);$('cellInfo').replaceChildren(info);
 }
 function clear(hover=false){
  rememberTechnical();technicalNode=null;
  $('selectedCoord').textContent=hover?'—':_t('点击地图');
  $('cellInfo').textContent=hover?_t('将指针移到地图格上查看详情。'):_t('点击格子查看详情，再次点击取消。');
  if(!hover)risks.select(null);
 }
 function report({data,base,url},display,{busy=false,lookup,onFocus},retryText=retryDetails(data,lookup)){
  ghostData=data;ghostDisplay=display;
  if(data!==lastReport)shipyards(data.metadata.shipyards);
  if(connectionLookup!==lookup){geographical.clear();connectionOrderRevision++;}originY=data.rendering.origin[1];
  if(lastReport&&['sourceSha256','version','rulesSha256'].some(key=>lastReport.metadata[key]!==data.metadata[key])){connectionValue=null;if($('seaLandCount'))$('seaLandCount').textContent=_t`${0} 格`;}
  const objectInfo=data.rendering.objects,p=data.probability;
  $('objectAudit').href=base+'object-audit.json';
  $('objectAudit').hidden=!!data.precomputed;
  const directoryResult=['directory','shikong'].includes(data.metadata.version);
  $('resultResourceSummary').hidden=true;$('resultResourceSummary').textContent='';
  $('reanalyzeResources').disabled=busy;
  const preview=!!data.metadata.previewOnly,approximate=!!data.metadata.approximate;
  const riskAvailable=!preview&&(!approximate||!!data.metadata.riskPredictionVersion),clearanceAvailable=riskAvailable&&data.clearance?.model!=='unverified';
  $('probabilityNote').hidden=$('riskHint').hidden=true;$('baselineInfo').textContent='';
  $('mapImageExport').title=_t('导出完整地图 WebP');
  for(const key of ['heatmap','markers','values','baselineLayer','baselineValues','palette','filter','opacity','opacityRange','threshold','thresholdRange'])$(key).disabled=preview;
  // An empty or approximate result must not lock the user's layer preference.
  $('markers').disabled=false;
  for(const key of ['rockDownload','potentialDownload'])$(key).hidden=!riskAvailable;
  $('jsonDownload').textContent=preview?_t('下载外观预览 JSON'):_t('下载概率 JSON');
  $('markerCount').textContent=riskAvailable?_t`${data.markers.length} 格`:_t('未计算');
  $('potentialCount').textContent=clearanceAvailable&&data.potentialMarkers?_t`${data.potentialMarkers.length} 格`:_t('未计算');
  focusCell=onFocus;connectionLookup=lookup;
  riskSpecs=[
   {items:data.markers,lookup,empty:!riskAvailable?_t('此结果尚无禁行预测，请重新分析。'):data.metadata.riskUnknownCellCount?_t('可判断格子中未检出；部分格子暂无法判断。'):''},
   {items:data.potentialMarkers||[],lookup,empty:!clearanceAvailable?_t('此结果尚无禁行预测，请重新分析。'):data.clearance?.unknownCellCount?_t('可判断格子中未检出；部分格子暂无法判断。'):data.potentialMarkers?'':_t('这是旧分析结果，请重新分析地图以计算潜在格。')}
  ];
  for(const [kind,result]of rankResults)if(result.data!==data)rankResults.delete(kind);
  if(!sameRisks(data,lastRisks))riskOrderRevision++;
  refreshLists();
  $('potentialDownload').hidden=!clearanceAvailable||!data.potentialMarkers;

  $('crateLimitNote').hidden=data.metadata.crateLimits?.maximum!==0;
  $('crateLimitNote').textContent=_t('本地图的随机箱数量上限为 0。');
  $('jsonDownload').href=url;$('csvDownload').href=base+'cells.csv';$('rockDownload').href=base+'rock-cells.csv';
  $('potentialDownload').href=base+'potential-rock-cells.csv';
  const meta=data.metadata,approx=meta.approximation;
  // Already-saved reports may include resource discovery notes among map issues.
  const archiveNote=/^(资源包索引采用实际文件边界校验 |资源包无法读取，已跳过 |非常规命名的 MIX |MIX index checked against physical file bounds|Unreadable archive skipped: |Nonstandard MIX names are loaded at lowest priority)/;
  const artworkNotice=/^(地形物／覆盖物贴图未能绘制：|贴图加载失败|Terrain \/ overlay sprites could not be rendered:|Artwork could not load)/;
  const stockRedundancy=/^\[(?:官方版冗余配置|Redundant stock configuration)\]/;
  const notes=new Set(),assetNotes=new Set((objectInfo?.warnings||[]).filter(warning=>!stockRedundancy.test(warning)));
  for(const issue of meta.loadIssues||[]){
   if(archiveNote.test(issue.message))continue;
   const positions=(issue.cells||[]).slice(0,6).map(([x,y])=>`(${x}, ${y})`).join('、');
   const message=issue.message.replace(/，概率不保证准确$/, '');
   const text=`${message}${issue.count>1?' · '+issue.count+_t(' 处'):''}${positions?' · '+positions:''}${issue.cells?.length>6?' …':''}`;
   (issue.category==='artwork'||artworkNotice.test(issue.message)?assetNotes:notes).add(text);
  }
  const missingObjects=new Map();
  for(const object of objectInfo?.missing||[]){
   const text=`${object.type}：${object.reason}`;
   missingObjects.set(text,(missingObjects.get(text)||0)+1);
  }
  for(const [text,count] of missingObjects)assetNotes.add(count===1?text:`${text} · ${count}${_t(' 处')}`);
  const hybrid=data.rendering.hybrid;
  for(const [type,file] of Object.entries(hybrid?.replacements||{}))assetNotes.add(`${type} → ${file}`);
  for(const [key,count] of Object.entries(hybrid?.emptyBridgeFrames||{})){
   const [,type,frame]=key.split('/');
   assetNotes.add(_t`${type} 第 ${frame} 帧越界，${count} 格无桥面贴图`);
  }
  if(hybrid?.fallbackTiles>0)assetNotes.add(_t`${hybrid.fallbackTiles} 格地形使用简绘`);
  if(hybrid?.fallbackSprites>0)assetNotes.add(_t`${hybrid.fallbackSprites} 个地形物或覆盖物使用简绘`);
  if(hybrid?.fallbackObjects>0)assetNotes.add(_t`${hybrid.fallbackObjects} 个对象使用简绘`);
  const retrySummary=approx?.retryCellCount>0?_t`${approx.retryCellCount} 格按放箱失败处理`:'';
  if(retrySummary)notes.add(retrySummary);
  if(meta.riskUnknownCellCount>0)notes.add(_t`${meta.riskUnknownCellCount} 格禁行风险未知`);
  const ruleFallbacks=approx?.ruleFallbacks??(approx?.assumptions||[]).filter(s=>
   (/^\[[^\]]+\] .+ 无法解释，使用 |^Cannot interpret \[|^(未知 |Unknown )CliffBackImpassability/).test(s));
  for(const fallback of ruleFallbacks)notes.add(fallback);
  const notice=meta.analysisError||(preview?_t('本图未计算概率'):'');
  $('analysisNotice').hidden=!notice&&!notes.size&&!assetNotes.size;
  $('retryApprox').hidden=!preview;
  $('analysisNoticeText').textContent=notice;
  $('analysisNoticeText').hidden=!notice;
  $('retryMod').hidden=!meta.partialAnalysis||directoryResult;
  $('retryMod').title=_t('使用游戏目录重新分析');
  $('analysisIssues').replaceChildren();
  for(const text of notes){
   const p=document.createElement('p');p.textContent=text;$('analysisIssues').append(p);
   if(text===retrySummary&&retryText){
    const cells=document.createElement('div');
    cells.className='analysis-retry-cells';cells.tabIndex=0;
    cells.setAttribute('aria-label',retrySummary);cells.textContent=retryText;
    $('analysisIssues').append(cells);
   }
  }
  $('analysisIssueDetails').hidden=!notes.size;
  $('analysisIssueSummary').textContent=_t`加载告警（${notes.size} 类）`;
  $('objectWarnings').replaceChildren();
  for(const text of assetNotes){const p=document.createElement('p');p.textContent=text;$('objectWarnings').append(p);}
  $('objectDetails').hidden=!assetNotes.size;
  $('objectIssueSummary').textContent=_t`素材告警（${assetNotes.size} 类）`;
  lastReport=data;lastRisks=riskSnapshot(data);lastRiskStatus=riskStatus(data);lastRetryDetails=retryText;
  rankings?.refresh();if(rankings)rankingChanged(rankings.status);
 }
 function update(context,display,options){
  const data=context.data,retryText=retryDetails(data,options.lookup);
  if(!lastReport||data.metadata.sourceSha256!==lastReport.metadata.sourceSha256||data.metadata.previewOnly!==lastReport.metadata.previewOnly||data.metadata.approximate!==lastReport.metadata.approximate||data.probability?.period!==lastReport.probability?.period||riskStatus(data)!==lastRiskStatus||retryText!==lastRetryDetails||!sameRisks(data,lastRisks)){report(context,display,options,retryText);return;}
  lastReport=ghostData=data;ghostDisplay=display;connectionLookup=options.lookup;focusCell=options.onFocus;
  if(asideMode==='connections'&&specialKind==='ghost')refreshLists();else geographical.delete('ghost');
  rankings?.refresh();
 }
 setRiskKind(riskKind);setRankKind(rankKind);
 return {cell,clear,report,update,connections,shipyards,rankingChanged,refreshListLayout:risks.refreshLayout,bindRankings(value,resolve){rankings=value;resolveRankCell=resolve;},setAside(mode,isViewing){asideMode=mode;viewing=isViewing;rankings?.setActive(mode==='ranking'&&viewing?rankKind:null);rankingChanged(rankings?.status||{});risks.schedule();},step:(direction,focusRow)=>risks.step(direction,undefined,focusRow),get riskPages(){return risks.status.slice(0,2);},get connectionPages(){return risks.status[2];},get rankingPages(){return risks.status.slice(lists.findIndex(c=>c.kind==='ranking'));}};
 }
 const api={create,previewLabel,ghostKeys,footer,outcomeText,completion};root.CrateMapDetails=api;
 if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
