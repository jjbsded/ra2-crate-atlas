/* Stock RA2/YR loading and layered occupation, ported from realmap_parser.py.
 * Display materials do not decide crate movement or probabilities. */
(function(root){
 'use strict';
 const D=root.CrateLiveDiagnostics||(typeof require==='function'?require('./diagnostics.js'):null);
 const F=root.CrateLiveFormat||(typeof require==='function'?require('./format.js'):null),{integer,yes,number}=F;
 const assets=root.CrateSimulationAssets||(typeof require==='function'&&require('../simulation-assets.js'));
 const LANDS=['Clear','Road','Water','Rock','Wall','Tiberium','Beach','Rough','Ice','Railroad','Tunnel'],CLIFF=[[0,-1],[-1,0],[2,2],[1,1],[-1,1],[1,-1]],HIGH={24:['BRIDGE1',0,-1],25:['BRIDGE2',-1,0],237:['BRIDGEB1',0,-1],238:['BRIDGEB2',-1,0]};
 const at=(lookup,x,y)=>Number.isInteger(x)&&Number.isInteger(y)&&x>0&&x<512&&y>0&&y<512?lookup.get(key(x,y)):undefined;
 const key=(x,y)=>y*512+x,high=c=>c?.bridge?.kind==='high',title=s=>s[0].toUpperCase()+s.slice(1).toLowerCase();
 const wallNeighbors=[[0,-1,1],[1,0,2],[0,1,4],[-1,0,8]];
 const materializers=new WeakMap(),definitions=new WeakMap(),geometry=new WeakMap(),terrainTemplates=new WeakMap(),movementTemplates=new WeakMap();
 function materializer(source,api){
  const context=JSON.stringify([source.version,source.sourceSha256,source.simulationAssets,source.allowOre]),old=materializers.get(source.cells);
  if(old&&old.map===source.map&&old.rules===source.rules&&old.art===source.art&&old.context===context)return old.model;
  const model=api.create(source);materializers.set(source.cells,{map:source.map,rules:source.rules,art:source.art,context,model});return model;
 }
 // Visual pivots also use foundations that this analyser cannot model for movement.
 function artCenter(art){
  const shape=String(art?.FOUNDATION||'1x1').toUpperCase();
  if(shape==='1X1')return;
  if(shape==='CUSTOM'){
   const points=Object.entries(art).filter(([k,v])=>/^FOUNDATION\.\d+$/.test(k)&&/^\s*-?\d+\s*,\s*-?\d+\s*$/.test(v)).map(([,v])=>v.split(',').map(Number));
   if(points.length)return [0,1].map(i=>.5+points.reduce((n,p)=>n+p[i],0)/points.length);
   return ['FOUNDATION.X','FOUNDATION.Y'].map(axis=>Math.max(1,integer(art[axis]))/2);
  }
  const rect=/^(\d+)X(\d+)$/.exec(shape);
  if(rect&&+rect[1]>0&&+rect[2]>0)return [+rect[1]/2,+rect[2]/2];
 }
 function tree(kind,cfg){if(['SPAWNSTIBERIUM','ISVEINHOLE','WATERBOUND'].some(k=>yes(cfg[k]))||/^(TIBTRE|VEINTREE)/i.test(kind))return false;return /^TREE\d+$/i.test(cfg.IMAGE||kind)||/\b(tree|trees|palm|palms)\b|树|樹/i.test(cfg.NAME||'');}
 function landAfter(land,slope,cfg,higher,mode){let branch=false;const original=land;if(cfg){const name=title(cfg.LAND||'Clear');land=LANDS.indexOf(name);if(land<0)throw Error('未知地面类型 / Unknown LandType: '+name);if(yes(cfg.TIBERIUM)&&land===0)land=5;branch=[4,9].includes(land)||yes(cfg.NOUSETILELANDTYPE??'yes');if(!branch)land=original;}return mode===2&&higher.length&&(branch||[0,2,6,8].includes(land))?3:land;}
 function usable(c,w,r){const[l,t,vw,vh]=r;let k=c.level;if(c.slope&&c.x+c.y<k+w+2*t+4)k++;return c.x+c.y>k+w+2*t&&c.x+c.y<=k+w+2*(t+vh)+2&&c.x-c.y<2*(l+vw)-w&&c.y-c.x<w-2*l;}
 function rect(size,local){const w=size[2],h=size[3];let[l,t,vw,vh]=local;const right=Math.min(l+vw,w),bottom=Math.min(t+vh,h);l=Math.max(0,l);t=Math.max(0,t);vw=Math.max(0,right-l);vh=Math.max(0,bottom-t);l=Math.max(2,l);t=Math.max(2,t);return[l,t,Math.min(vw,w-l-2),Math.min(vh,h-t-6)];}
 function above(section,fields){const i={UNITS:11,INFANTRY:12}[section];return i!==undefined&&integer(fields[i])!==0;}
 function bridges(cells,lookup,issue){for(const c of cells){c.bridge=/^LOBRD[GB]/.test(c.overlayName||'')?{kind:'low'}:null;c.bridgeProjection=false;if(c.bridge&&c.slope>4)issue('复杂坡面低桥未验证 / Unverified low bridge ramp',c,{section:'OverlayPack',index:c.overlay,slope:c.slope});}
  for(const c of cells){const spec=HIGH[c.overlay];if(!spec)continue;const[name,dx,dy]=spec;if(c.overlayName!==name||c.slope>4){issue('高桥索引或坡面无效 / Invalid high bridge',c,{section:'OverlayPack',index:c.overlay,type:c.overlayName,slope:c.slope});continue;}const members=[0,1,2,3,-1].map(step=>[step,lookup.get(key(c.x+step*dx,c.y+step*dy))]);if(members.some(([step,o])=>!o&&step!==3)){for(const[,o]of members)if(o)issue('高桥跨出地图 / High bridge crosses map boundary',o,{section:'OverlayPack',index:c.overlay,action:'桥段范围内选中后放置失败 / Placement fails on landing in affected bridge span'});continue;}for(const[step,o]of members){if(!o)continue;o.bridgeProjection=step!==-1;if(step!==3)o.bridge={kind:'high',owner:[c.x,c.y],deckLevel:o.level+4};}}
 }
 function loadRules(map,stock,warnings,issue){const rules=structuredClone(stock.rules),additions=[],lists=['OVERLAYTYPES','TERRAINTYPES','BUILDINGTYPES','VEHICLETYPES','INFANTRYTYPES','AIRCRAFTTYPES'];let approximate=false;
  if(Object.keys(map['#INCLUDE']||{}).length){approximate=true;issue('未读取外部 INI',null,{section:'#INCLUDE'});}
  if(Object.keys(map.TUBES||{}).length){approximate=true;issue('未计算隧道通行',null,{section:'TUBES'});}
  for(const k of Object.keys(map))if(rules[k]&&!lists.includes(k))Object.assign(rules[k],map[k]);
  const references=new Set(Object.entries(map).filter(([section])=>!section.endsWith('TYPES')&&!section.includes('PACK')).flatMap(([,values])=>Object.values(values).flatMap(v=>v.toUpperCase().match(/[A-Z0-9_.-]+/g)||[])));
  for(const section of lists){const known=new Set(Object.values(stock.rules[section]||{}).map(v=>v.toUpperCase()));for(const[k,v]of Object.entries(map[section]||{})){const kind=v.toUpperCase();if(!/^\d+$/.test(k)||!/^[A-Z0-9_.-]+$/.test(kind)){issue('无效类型声明 / Invalid type declaration',null,{section,entry:k,value:v,action:'跳过此声明 / Declaration skipped'});continue;}if(known.has(kind))continue;
    if(['OVERLAYTYPES','TERRAINTYPES'].includes(section)){issue('扩展类型表索引未验证 / Extended type indexing is unverified',null,{section,entry:k,type:kind,action:'保留原版索引；未知格按放置失败处理 / Keep stock indexes; unknown cells fail placement'});continue;}
    if(!Object.keys(map[kind]||{}).length&&!stock.rules[kind]&&!references.has(kind)){warnings.push(`[${section}] ${kind} 仅为空注册项，地图未引用；已忽略，不影响静态计算。 / Unused empty registration ignored.`);continue;}
    if(!Object.keys(map[kind]||{}).length||stock.rules[kind]){issue('新增类型缺少定义或冲突 / Invalid new type',null,{section,entry:k,type:kind,action:'跳过此声明；其对象按未知类型处理 / Skip declaration; unknown objects fail placement'});continue;}
    rules[kind]={...map[kind]};const image=(rules[kind].IMAGE||kind).toUpperCase();if(!stock.art[image]){if(section==='BUILDINGTYPES')approximate=true;else warnings.push('缺少单位素材 / Missing unit artwork: '+kind+' → '+image);}additions.push({type:kind,list:section,image});
  }}return {rules,additions,approximate};
 }
 function parse(bytes,stock,version,minerals=true,filename='map.yrm',progress=()=>{},simulation={}){
  if(!simulation.source&&(!bytes.length||bytes.length>16*1024*1024||bytes.includes(0)))throw Error('请选择 16 MB 以内文本地图 / Select a text map under 16 MB');
  const conflicts=[],map=simulation.source?structuredClone(simulation.source.map):F.ini(F.text(bytes),item=>conflicts.push(item)),m=map.MAP;if(!m||!m.SIZE||!m.LOCALSIZE||!m.THEATER)throw Error('缺少 Map/Size/LocalSize/Theater / Missing map header');
  const size=m.SIZE.split(',').map(Number),local=m.LOCALSIZE.split(',').map(Number);if(size.length!==4||local.length!==4||[...size,...local].some(n=>!Number.isInteger(n))||size[0]||size[1]||size.slice(2).some(n=>n<8||n>256)||size[2]+size[3]>511||local[2]<=0||local[3]<=0)throw D.context(Error('地图尺寸无效 / Invalid map dimensions'),{section:'Map',Size:m.SIZE,LocalSize:m.LOCALSIZE});
  const scenario=root.CrateLiveScenario||(typeof require==='function'&&require('./scenario.js'));
  const viewRanges=scenario.ranges(map,size,local,rect);
  const marker=simulation.source?.viewRangeIndex??Number(bytes&&new TextDecoder().decode(bytes.subarray(-40)).match(/\r\n;CrateAtlas-View=(\d{1,5})\r\n$/)?.[1]);
  const viewRangeIndex=Number.isInteger(marker)&&viewRanges[marker]?marker:0,activeLocal=viewRanges[viewRangeIndex].rect;
  const visible=rect(size,activeLocal);if(visible[2]<=0||visible[3]<=0)throw Error('地图没有可用区域 / Empty usable area');const theater=stock.theaters[m.THEATER.toUpperCase()];if(!theater)throw D.context(Error('所选版本不支持此气候 / Theater unavailable for selected game'),{section:'Map',Theater:m.THEATER,version});
  const warnings=[...(simulation.source?.approximate?simulation.source.warnings||[]:[])],diagnostics=D.collect(),issues=diagnostics.issues;let approximate=!!simulation.source?.approximate;const issue=(...args)=>{approximate=true;return diagnostics.issue(...args);};
  // Definition-only fields proven unread by this static model. Never exempt
  // the same names when they identify object records or packed-data entries.
  const recordsSections=new Set(['TERRAIN','STRUCTURES','UNITS','INFANTRY','AIRCRAFT','WAYPOINTS']),irrelevantDuplicates=[];
  for(const conflict of conflicts){const irrelevant=['SIGHT','REQUIREDHOUSES'].includes(conflict.key)&&!recordsSections.has(conflict.section)&&!/PACK\d*$|TYPES$/.test(conflict.section);conflict.affectsModel=!irrelevant;
   if(irrelevant)irrelevantDuplicates.push(conflict);
   (irrelevant?diagnostics.issue:issue)('重复且冲突的 INI 键 / Conflicting INI key',null,{...conflict,action:irrelevant?'保留最后一条；此字段不参与静态计算 / Last value retained; field unused by static model':'计算使用最后一条 / Calculated using the last value'});
  }
  const definitionKey=simulation.reuseSource&&simulation.source?.rules,cachedDefinitions=definitionKey&&definitions.get(definitionKey),definitionIssues=[],warningStart=warnings.length;
  let loaded;
  if(cachedDefinitions&&cachedDefinitions.map===simulation.source.map){
   loaded={rules:{...definitionKey},additions:cachedDefinitions.additions,approximate:cachedDefinitions.approximate};warnings.push(...cachedDefinitions.warnings);
   for(const args of cachedDefinitions.issues)issue(...args);
  }else loaded=loadRules(map,stock,warnings,(...args)=>{definitionIssues.push(args);return issue(...args);});
  const{rules,additions}=loaded;approximate||=loaded.approximate;
  const definitionWarnings=warnings.slice(warningStart);
  let mode=integer(rules.GENERAL?.CLIFFBACKIMPASSABILITY??0);if(![0,1,2].includes(mode)){issue('未知高差规则 / Unknown cliff rule',null,{section:'General',field:'CliffBackImpassability',value:rules.GENERAL?.CLIFFBACKIMPASSABILITY});mode=integer(stock.rules.GENERAL?.CLIFFBACKIMPASSABILITY??2);}const crateRules=rules.CRATERULES||{},crateNames=[crateRules.CRATEIMG||'CRATE',crateRules.WATERCRATEIMG||'WCRATE'].map(v=>v.toUpperCase());for(const name of crateNames)if(!rules[name]||!yes(rules[name].CRATE)||yes(rules[name].WALL))issue('特殊箱子类型尚未支持 / Unsupported crate type',null,{section:'CrateRules',type:name});
  const w=size[2],h=size[3],inside=(x,y)=>x+y>w&&x+y<=w+2*h&&x-y<w&&y-x<w,overlayTypes=Object.entries(rules.OVERLAYTYPES).sort((a,b)=>Number(a[0])-Number(b[0])).map(x=>x[1].toUpperCase()),cells=[],lookup=new Map();let removedMinerals=0,removedTrees=0,decodedRecords;
  const terrainKey=simulation.reuseSource&&simulation.source?.cells,terrainContext=JSON.stringify([version,minerals,size,visible]),cachedTerrain=terrainKey&&terrainTemplates.get(terrainKey),reuseTerrain=cachedTerrain&&cachedTerrain.map===simulation.source.map&&cachedTerrain.rules===simulation.source.rules&&cachedTerrain.theater===theater&&cachedTerrain.context===terrainContext;
  progress('解压地图 / Decoding map',10);
  if(reuseTerrain){
   progress('重建地形与覆盖物 / Rebuilding terrain and overlays',18);
   // Only immutable, validated tile fields are shared. Each analysis owns its
   // cells and occupation arrays; solving or publishing cannot mutate the next
   // layout's template or a report still being read by another task.
   for(const base of cachedTerrain.cells){const c={...base,objects:[],objectsGround:[],objectsDeck:[],removable:base.removable.slice(),higher:[]};cells.push(c);lookup.set(key(c.x,c.y),c);}
   removedMinerals=cachedTerrain.removedMinerals;decodedRecords=cachedTerrain.decodedRecords;
  }else{
  const terrainIssueStart=issues.length,packed=(name,required=true)=>{if(simulation.source){if(name==='IsoMapPack5'){const out=new Uint8Array(simulation.source.cells.length*11),view=new DataView(out.buffer);simulation.source.cells.forEach((c,i)=>{const at=i*11;view.setInt16(at,c.x,true);view.setInt16(at+2,c.y,true);view.setUint32(at+4,c.tileIndex,true);out[at+8]=c.subTile;out[at+9]=c.level;});return out;}const out=new Uint8Array(262144).fill(name==='OverlayPack'?255:0);for(const c of simulation.source.cells)out[key(c.x,c.y)]=c[name==='OverlayPack'?'overlay':'overlayData'];return out;}try{return F.pack(map,name,required);}catch(error){throw D.context(error,{section:name});}};let raw=packed('IsoMapPack5');
  let overlayUnknown=!!simulation.source?.cells.some(c=>c.overlayUnknown);const overlayLayer=(name,empty)=>{try{const v=packed(name,false);if(v&&v.length!==262144)throw Error('覆盖物图层长度无效 / Invalid overlay layer length: '+v.length+' (expected 262144)');return v||new Uint8Array(262144).fill(empty);}catch(error){if(name==='OverlayPack')overlayUnknown=true;issue(error.message,null,{section:name,action:'已省略此图层 / Unreadable layer omitted'});return new Uint8Array(262144).fill(empty);}};const overlays=overlayLayer('OverlayPack',255),overlayData=overlayLayer('OverlayDataPack',0);if(raw.length%11===4&&raw.slice(-4).every(v=>v===0))raw=raw.subarray(0,raw.length-4);if(raw.length%11)throw D.context(Error('Invalid IsoMapPack5 length: '+raw.length),{section:'IsoMapPack5'});
  const records=new Map(),view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
  for(let at=0;at<raw.length;at+=11){const x=view.getInt16(at,true),y=view.getInt16(at+2,true),id=key(x,y),tile=view.getUint32(at+4,true),sub=raw[at+8],level=raw[at+9];if(!inside(x,y)||x<=0||y<=0||x>=512||y>=512||records.has(id)||level>14)throw D.context(Error('无效或重复地形坐标 / Invalid terrain coordinate'),{section:'IsoMapPack5',record:at/11,x,y,tile,sub,level});records.set(id,[tile,sub,level]);}
  progress('重建地形与覆盖物 / Rebuilding terrain and overlays',18);
  for(let y=1;y<w+h;y++)for(let x=1;x<w+h;x++){if(!inside(x,y))continue;const[tile,sub,level]=records.get(key(x,y))||[65535,0,0],file=theater.definitions[tile>=65535?0:tile]||('unknown-tile-'+tile),part=theater.tiles[file]?.[sub];const[rawLand,slope]=part||[0,0];let overlay=overlays[key(x,y)],overlayName=overlay===255?null:overlayTypes[overlay],cfg=overlayName?rules[overlayName]||{}:null;
   if(!minerals&&cfg&&yes(cfg.TIBERIUM)){overlay=255;overlayName=null;cfg=null;removedMinerals++;}
   const c={x,y,level,slope,overlayUnknown,tileIndex:tile,subTile:sub,file,rawLand,overlay,overlayName,overlayData:overlay!==255?overlayData[key(x,y)]:0,objects:[],objectsGround:[],objectsDeck:[],removable:[],terrain:null,occupied:false,occupiedGround:false,occupiedDeck:false,higher:[],usable:false};if(!part)c.terrainError=issue('缺少原版地形 / Missing stock tile',c,{section:'IsoMapPack5',tile,subTile:sub,theater:m.THEATER,action:'保留高度，以未知平地占位；选中后放置失败 / Keep height, flat placeholder; placement fails on landing'});if(overlay!==255&&(!overlayName||!rules[overlayName]))c.overlayError=issue('未知覆盖物索引或定义 / Unknown overlay index or definition',c,{section:'OverlayPack',index:overlay,type:overlayName||'?',version});if(cfg&&yes(cfg.TIBERIUM)&&slope>4)issue('复杂坡面矿石未验证 / Unverified mineral ramp',c,{section:'OverlayPack',index:overlay,type:overlayName,slope});if(cfg&&yes(cfg.TIBERIUM))c.removable.push({category:'mineral',type:overlayName});if(rawLand===10||overlayName?.includes('TUNNEL')){c.assumedRetry=true;issue('隧道格按选中后放置失败处理 / Tunnel assumed placement fails on landing',c);}cells.push(c);lookup.set(key(x,y),c);
  }bridges(cells,lookup,issue);
  for(const c of cells)c.usable=usable(c,w,visible);
  decodedRecords=records.size;
  // Diagnostics must be replayed against fresh cells, so unsupported terrain
  // keeps the ordinary parser path. One weakly owned template per source is
  // sufficient for both numerical analysis and preview workers.
  if(terrainKey&&issues.length===terrainIssueStart&&!overlayUnknown)terrainTemplates.set(terrainKey,{map:simulation.source.map,rules:simulation.source.rules,theater,context:terrainContext,cells:cells.map(c=>({...c,removable:c.removable.slice()})),removedMinerals,decodedRecords});
  }
  const unitLists={UNITS:'VEHICLETYPES',INFANTRY:'INFANTRYTYPES',AIRCRAFT:'AIRCRAFTTYPES'},missingUnits=new Set();
  if(!Object.keys(map['#INCLUDE']||{}).length){
   const registered=new Set(Object.values({...unitLists,STRUCTURES:'BUILDINGTYPES'}).flatMap(table=>
    [stock.rules,map].flatMap(layer=>Object.values(layer[table]||{}).map(v=>v.trim().toUpperCase()))));
   for(const [section,table] of Object.entries(unitLists)){
    if(!stock.rules[table])continue;
    for(const record of Object.values(map[section]||{})){
     const fields=record.split(',',5),type=fields[1]?.trim().toUpperCase();
     if(fields.length===5&&type&&!registered.has(type))missingUnits.add(type);
    }
   }
  }
  const source=simulation.reuseSource&&simulation.source||{viewRangeIndex,missingUnitTypes:[...missingUnits],simulationAssets:simulation.source?.simulationAssets,allowOre:simulation.source?.allowOre,schema:1,sourceSha256:simulation.sourceSha256||simulation.source?.sourceSha256||'',version,map:structuredClone(map),rules:structuredClone(rules),art:stock.art,cells:structuredClone(cells)};
  if(viewRanges.length>1&&source!==simulation.source){
   const bounds=viewRanges.map(entry=>rect(size,entry.rect));
   for(const c of source.cells)c.rangeUsable=bounds.some(r=>usable(c,w,r));
  }
  let simulationRubble=new Set();
  if(!cachedDefinitions||cachedDefinitions.map!==source.map)definitions.set(source.rules,{map:source.map,additions,approximate:loaded.approximate,warnings:definitionWarnings,issues:definitionIssues});
  const simModel=root.CrateSimulationModel||(simulation.plan&&typeof require==='function'?require('../simulation-model.js'):null);
  const presets=new Map((simulation.plan?.placements||[]).filter(o=>simModel.presetUnit(o)).map(o=>[o.id,simModel.presetUnit(o)]));
  if(simulation.plan){if(simulation.source){const base=new Map(simulation.source.cells.map(c=>[key(c.x,c.y),c]));for(const c of source.cells)c.tileLand=base.get(key(c.x,c.y))?.tileLand;}const applied=simModel.materialize(source,simulation.plan,simulation.reuseSource?materializer(source,simModel):undefined);Object.assign(map,applied.map);rules.COLORS={...rules.COLORS,...applied.map.COLORS};simulationRubble=applied.rubble;for(const c of applied.cells){const target=lookup.get(key(c.x,c.y));Object.assign(target,{overlay:c.overlay,overlayData:c.overlayData,overlayName:c.overlayName,simulationOverlay:c.simulationOverlay,simulationTerrain:c.simulationTerrain,removable:yes(rules[c.overlayName]?.TIBERIUM)?[{category:'mineral',type:c.overlayName}]:[]});}bridges(cells,lookup,issue);}
  progress('读取地形物 / Reading scenery',21);
  for(const[position,v]of Object.entries(map.TERRAIN||{})){const n=Number(position),c=at(lookup,n%1000,Math.floor(n/1000)),kind=v.toUpperCase(),cfg=rules[kind]||{},art=stock.art[(cfg.IMAGE||kind).toUpperCase()]||{};if(!Number.isInteger(n)||!c){issue('无效地形物坐标 / Invalid scenery coordinate',null,{section:'Terrain',entry:position,type:kind,action:'跳过此对象 / Object skipped'});continue;}if(!minerals&&tree(kind,cfg)){removedTrees++;continue;}const unknownTerrain=!rules[kind]||(art.FOUNDATION||'1x1').toLowerCase()!=='1x1';if(unknownTerrain)issue('未知地形物或不支持的基础 / Unknown scenery or unsupported foundation',c,{section:'Terrain',type:kind,foundation:art.FOUNDATION||'1x1',action:'仅保留原点；选中后放置失败 / Origin only; placement fails on landing'});const bits=integer(cfg[m.THEATER.toUpperCase()==='SNOW'?'SNOWOCCUPATIONBITS':'TEMPERATEOCCUPATIONBITS']??'7');c.terrain=kind;c.occupiedGround||=!!(bits&7)&&!unknownTerrain;c.objects.push(kind);c.objectsGround.push(kind);c.removable.push({category:'terrain',type:kind});}
  progress('读取建筑与单位 / Reading buildings and units',24);
  const objects=[],visualObjects=[],empty=[],hiddenObjects=[],convertedOverlays=[],placedOverlays=new Map();
  const registered=new Set(Object.values(stock.rules.BUILDINGTYPES||{}).map(v=>v.toUpperCase())),registeredOverlays=new Set(overlayTypes);
  for(const section of ['STRUCTURES','UNITS','INFANTRY','AIRCRAFT'])for(const[id,record]of Object.entries(map[section]||{})){const f=record.split(',').map(s=>s.trim());if(f.length<5||!/^[-+]?\d+$/.test(f[3])||!/^[-+]?\d+$/.test(f[4])){issue('对象记录无效 / Invalid object record',null,{section,entry:id,value:record,action:'无法定位，跳过此对象 / Unlocatable object skipped'});continue;}const kind=f[1].toUpperCase()||'UNKNOWN',x=Number(f[3]),y=Number(f[4]),c=at(lookup,x,y),preset=section==='UNITS'&&presets.get(id),cfg=preset?.rules||rules[kind]||{},art=preset?{VOXEL:'yes'}:stock.art[(cfg.IMAGE||kind).toUpperCase()]||{};if(!c){issue('对象在地图之外 / Object outside map',null,{section,entry:id,type:kind,x,y,action:'跳过此对象 / Object skipped'});continue;}if(version==='yr'&&section==='STRUCTURES'&&registered.has(kind)&&!rules[kind]&&!map[kind]&&!stock.art[kind]){empty.push({id:section+'/'+id,type:kind,x,y,health:integer(f[2]),reason:'registered-empty-foundation'});continue;}
   let match=/^(\d+)x(\d+)$/i.exec(section==='STRUCTURES'?(art.FOUNDATION||'1x1'):'1x1');const badFoundation=!match||match.slice(1).some(n=>+n<1||+n>10);if(badFoundation){issue('未支持的建筑基础 / Unsupported foundation',c,{section,entry:id,type:kind,foundation:art.FOUNDATION,action:'仅保留原点一格；选中后放置失败 / Origin cell only; placement fails on landing'});match=['1x1','1','1'];}const unknown=badFoundation||!Object.keys(cfg).length||(section==='STRUCTURES'&&!Object.keys(art).length)||(section==='AIRCRAFT'&&version==='ra2')||yes(cfg.ISVEINHOLE);
   const absent=!preset&&!!unitLists[section]&&missingUnits.has(kind),image=(cfg.IMAGE||kind).toUpperCase(),gaps=[];
   if(!Object.keys(cfg).length)gaps.push(rules[kind]?'规则段 ['+kind+'] 为空':'缺少规则段 ['+kind+']');
   if(!Object.keys(art).length)gaps.push(stock.art[image]?'art 段 ['+image+'] 为空':'缺少 art 段 ['+image+']');
   if(absent)diagnostics.issue(kind+'：'+['单位未注册',...gaps].join('，')+'。放箱忽略此单位。',c,{action:''},false);
   else if(gaps.length&&!unknown)diagnostics.issue(kind+'：'+gaps.join('，'),c,{action:''},false);
   const unknownReason=unknown&&!absent?issue(gaps.length?kind+'：'+gaps.join('，'):'未知对象按选中后放置失败处理 / Unknown object',c,{section,type:kind}):null;
   const aw=+match[1],ah=+match[2];if(!simulationRubble.has(section+'/'+id))for(let dx=0;dx<aw;dx++)for(let dy=0;dy<ah;dy++){
    const q=at(lookup,x+dx,y+dy);if(!q){issue('建筑基础超出地图 / Foundation outside map',null,{section,entry:id,type:kind,x:x+dx,y:y+dy,action:'仅保留地图内的基础 / Keep in-map footprint'});continue;}
    const layer=high(q)&&above(section,f)?'Deck':'Ground';
    q['objects'+layer].push(kind);q.objects.push(kind);
    if(absent)continue;
    if(unknown){
     q.assumedRetry=true;
     const reasons=q.retryAssumptions??=[];
     if(!reasons.includes(unknownReason))reasons.push(unknownReason);
    }else q['occupied'+layer]=true;
    q.removable.push({category:section==='STRUCTURES'?'building':'unit',type:kind});
   }
   const overlay=section==='STRUCTURES'&&yes(cfg.WALL)&&art.TOOVERLAY?.trim().toUpperCase();
   if(registeredOverlays.has(overlay)){
    convertedOverlays.push({id:section+'/'+id,type:kind,reason:'converted-to-overlay'});
    if(c.overlay===255&&!placedOverlays.has(c))placedOverlays.set(c,overlay);
    continue;
   }
   const hidden=!absent&&assets.hiddenReason(kind,cfg);
   if(hidden){hiddenObjects.push({id:section+'/'+id,type:kind,x,y,reason:hidden});continue;}
   // Fallback art follows the stock visual identity/Image, not map gameplay flags.
   let symbol=section==='STRUCTURES'?'building':({INFANTRY:'soldier',UNITS:'vehicle',AIRCRAFT:'aircraft'})[section];if(section==='STRUCTURES'){if(['CABHUT','CABHUT2'].includes(kind))symbol='repair';else if(number(cfg.PRODUCECASHAMOUNT)>0)symbol='oil';else if(yes(cfg.HOSPITAL)||number(cfg.INFANTRYGAINSELFHEAL)>0)symbol='hospital';else if(yes(cfg.ARMORY))symbol='armory';else if(yes(cfg.SECRETLAB))symbol='lab';else if(yes(cfg.CAPTURABLE)&&kind.startsWith('CA'))symbol='tech';}else{const visual=stock.unitSymbols[section];symbol=visual.images[(cfg.IMAGE||kind).toUpperCase()]??visual.types[kind]??symbol;}objects.push([x,y,c.level+(high(c)&&above(section,f)?4:0),symbol,aw,ah,section==='INFANTRY'?integer(f[5]):0]);
   const fields=stock.visualFields||['IMAGE','ALTERNATEARCTICART','TURRET','TURRETANIM','TURRETANIMISVOXEL','TURRETANIMX','TURRETANIMY','TURRETANIMZADJUST','TURRETANIM.IDLEFRAMES','TURRETOFFSET','WALKRATE','DRAWFLAT'],visual=fields.map(k=>String(cfg[k]??(k==='IMAGE'?kind:'')).toUpperCase()),house=f[0].toUpperCase(),colorName=String(map[house]?.COLOR??rules[house]?.COLOR??'').toUpperCase(),color=rules.COLORS?.[colorName]||'';
   let facing=((integer(f[section==='INFANTRY'?7:5])%256)+256)%256;if(section==='STRUCTURES'&&!yes(cfg.TURRET))facing=0;else if(section==='INFANTRY')facing=Math.floor(facing/32);
   const unloading=String(cfg.UNLOADINGCLASS||'').trim().toUpperCase(),deployable=section==='INFANTRY'||section==='UNITS'&&String(cfg.IMAGE||kind).toUpperCase()==='SCHP'&&yes(cfg.ISSIMPLEDEPLOYER)&&!['','NONE','<NONE>'].includes(unloading);
   const health=section==='STRUCTURES'?(integer(f[2])===0?0:integer(f[2])<128?1:2):2,mission=deployable&&String(f[6]).trim().toUpperCase()==='UNLOAD'?'UNLOAD':'',upgrades=section==='STRUCTURES'?f.slice(12,15).map(v=>v.toUpperCase()).filter(v=>!['NONE','<NONE>','0',''].includes(v)):[];
   const signature=[section,visual,color,health,facing,mission,upgrades];
   if(['UNITS','AIRCRAFT'].includes(section)&&yes(art.VOXEL)||section==='STRUCTURES'&&yes(cfg.TURRET)&&cfg.TURRETANIM&&yes(cfg.TURRETANIMISVOXEL)){
    const light=map.LIGHTING||{},finite=(o,k,d)=>{const s=String(o[k]??d).split(';')[0].trim(),n=s?Number(s):NaN;return Number.isFinite(n)?n:d;},extraKey={UNITS:'EXTRAUNITLIGHT',AIRCRAFT:'EXTRAAIRCRAFTLIGHT'}[section];
    const intensity=finite(light,'AMBIENT',1)-finite(light,'GROUND',0)+finite(light,'LEVEL',0)*c.level+(preset ? 0.2 :extraKey?finite(rules.AUDIOVISUAL||{},extraKey,0):0),brightness=Math.trunc(Math.max(0,Math.min(2,intensity))*1000),shade=Math.min(254,(261*brightness)>>11);
    signature.push(Math.min(62,Math.trunc(127*shade*62/32258)));
   }
   const ramp=kind==='MTNK'&&house.startsWith('CRATE_ATLAS_SIMULATION')&&!(high(c)&&above(section,f))?c.slope:0;
   const foundationCenter=section==='STRUCTURES'&&badFoundation?artCenter(art):null;
   visualObjects.push({...(yes(art.TERRAINPALETTE)?{paletteLighting:'terrain'}:yes(art.ANIMPALETTE)?{paletteLighting:'animation'}:{}),...(foundationCenter?{foundationCenter}:{}),id:section+'/'+id,type:kind,category:section,...(preset?{presetUnit:true}:{}),...(absent?{missingUnit:true}:{}),key:JSON.stringify(signature),...(ramp?{ramp}:{})});
  }
  const changedWalls=new Set(placedOverlays.keys());
  for(const [c,name] of placedOverlays)if(yes(rules[name]?.WALL))for(const [dx,dy] of wallNeighbors){
   const n=at(lookup,c.x+dx,c.y+dy);if(n?.overlayName===name)changedWalls.add(n);
  }
  for(const c of changedWalls){
   const name=placedOverlays.get(c)??c.overlayName,frame=placedOverlays.has(c)?0:c.overlayData;
   let links=0;
   if(yes(rules[name]?.WALL))for(const [dx,dy,bit] of wallNeighbors){
    const n=at(lookup,c.x+dx,c.y+dy);if((placedOverlays.get(n)??n?.overlayName)===name)links|=bit;
   }
   c.visualOverlay=[name,frame|links];
  }
  progress('重建通行与高度投影 / Rebuilding movement and height projection',28);
  const staticGeometry=simulation.reuseSource?geometry.get(source.cells):null,costCache=new Map(),movementContext=JSON.stringify([mode,crateNames]),previousMovement=simulation.reuseSource&&movementTemplates.get(source.cells),movement=previousMovement&&previousMovement.rules===source.rules&&previousMovement.context===movementContext?previousMovement.cells:new Map();
  for(const name of LANDS)try{const costs=rules[name.toUpperCase()]||{};costCache.set(name,Object.fromEntries(['track','foot','float'].map(k=>[k,number(costs[k.toUpperCase()]??0)!==0])));}catch{}
  for(const c of cells){
   const id=key(c.x,c.y),onHigh=high(c),fixed=staticGeometry?.get(id);c.occupied=onHigh?c.occupiedDeck:c.occupiedGround;c.higher=fixed?.higher||CLIFF.map(([dx,dy])=>lookup.get(key(c.x+dx,c.y+dy))).filter(q=>q&&q.level>=c.level+4).map(q=>[q.x,q.y,q.level]);c.usable=fixed?fixed.usable:usable(c,w,visible);
   const previous=movement.get(id),reusable=!c.assumedRetry&&!c.terrainError&&!c.overlayUnknown&&!c.overlayError&&previous?.overlay===c.overlay&&previous.high===onHigh;let blocked=false;
   if(reusable){Object.assign(c,previous.values);blocked=previous.blocked;}
   else{
    const cfg=c.overlayName?rules[c.overlayName]||{}:null;try{c.land=landAfter(c.rawLand,c.slope,cfg,c.higher,mode);}catch(error){c.overlayRuleUnknown=true;c.land=c.rawLand;issue(error.message,c,{section:c.overlayName||'OverlayPack',field:'Land',value:cfg?.LAND,action:'按原始地形参与搜索，选中后放置失败 / Search on base terrain; placement fails on landing'});}if(c.assumedRetry&&c.land===10)c.land=0;const costs=rules[LANDS[c.land].toUpperCase()]||{},compiled=costCache.get(LANDS[c.land]);for(const move of ['track','foot','float'])try{c[move]=onHigh||(compiled?compiled[move]:number(costs[move.toUpperCase()]??0)!==0);}catch(error){c.costUnknown=true;c[move]=onHigh||number(stock.rules[LANDS[c.land].toUpperCase()]?.[move.toUpperCase()]??0)!==0;issue(error.message,null,{section:LANDS[c.land],field:move});}c.wall=!!(cfg&&yes(cfg.WALL));
    c.postLand=null;c.riskKnown=false;const crate=rules[crateNames[+(c.land===2)]];if(!c.terrainError&&!c.overlayUnknown&&!c.overlayRuleUnknown&&!c.overlayError&&!c.costUnknown&&crate&&yes(crate.CRATE)&&!yes(crate.WALL))try{c.postLand=landAfter(c.rawLand,c.slope,crate,c.higher,mode);const post=rules[LANDS[c.postLand].toUpperCase()]||{};blocked=number(post.TRACK??0)===0&&number(post.FOOT??0)===0;c.riskKnown=true;}catch(error){issue(error.message,null,{section:'CrateRules',field:'postLand'});}
    if(!c.assumedRetry&&c.riskKnown)movement.set(id,{overlay:c.overlay,high:onHigh,blocked,values:{land:c.land,track:c.track,foot:c.foot,float:c.float,wall:c.wall,postLand:c.postLand,riskKnown:true}});else movement.delete(id);
   }
   // Occupation/status are always rebuilt. Only immutable terrain rules and
   // their overlay/high-bridge variant are reused; editing a bridge invalidates
   // both its deck cells and the projection-dependent primary test.
   if(!c.bridgeProjection&&fixed?.basePrimary!==undefined)c.primary=fixed.basePrimary;
   else{c.primary=true;for(let d=6;d>=1;d--){const other=lookup.get(key(c.x+d,c.y+d));if((other?.level||0)-c.level+(c.bridgeProjection&&high(other)?4:0)>=2*d-1){c.primary=false;break;}}if(!c.bridgeProjection&&fixed)fixed.basePrimary=c.primary;}
   c.candidate=c.usable&&!c.occupied&&!c.wall;c.ghostReason=c.terrain?'terrain':c.slope>4?'slope':null;c.status=c.assumedRetry||c.overlay!==255?'retry':c.ghostReason?'ghost':'crate';c.rockTransition=!onHigh&&c.land!==3&&c.postLand===3&&c.status==='crate'&&(c.track||c.foot)&&blocked;
  }
  if(!staticGeometry)geometry.set(source.cells,new Map(cells.map(c=>[key(c.x,c.y),{higher:c.higher,usable:c.usable,basePrimary:c.bridgeProjection?undefined:c.primary}])));
  movementTemplates.set(source.cells,{rules:source.rules,context:movementContext,cells:movement});
  if(approximate)for(const c of cells){c.assumedRetry=!!c.assumedRetry;c.retryAssumptions=c.assumedRetry?(c.retryAssumptions?.length?c.retryAssumptions:['不明内容：选中该格时假定放置失败 / Unknown content: placement fails on landing']):[];}
  const uniqueWarnings=[...new Set(warnings)];warnings.splice(0,warnings.length,...uniqueWarnings);
  const metadata={size,missingUnitTypes:[...missingUnits],localSize:activeLocal,scenarioVersion:1,visibleRect:visible,theater:m.THEATER.toUpperCase(),version,cliffBackImpassability:mode,bridgeModelVersion:2,mapLoadingModelVersion:1,mineralsEnabled:minerals,treesEnabled:minerals,terrainRemovalVersion:1,removedMineralCount:removedMinerals,removedTreeCount:removedTrees,decodedRecords,cellCount:cells.length,warnings,loadIssues:issues,loadIssueCount:issues.reduce((n,i)=>n+i.count,0),filename,name:map.BASIC?.NAME||filename,sourceSha256:'',rulesSha256:stock.rulesSha256,theaterSha256:theater.sha256,mapTypeAdditions:additions,initialAircraftCount:Object.keys(map.AIRCRAFT||{}).length,emptyFoundationObjects:empty,irrelevantDuplicateKeys:[],crateRadius:crateRules.CRATERADIUS??3,crateLimits:{minimum:integer(crateRules.CRATEMINIMUM??1),maximum:integer(crateRules.CRATEMAXIMUM??255)},waypoints:map.WAYPOINTS||{},multiplayerOnly:yes(map.BASIC?.MULTIPLAYERONLY??'yes'),liveComputed:true,approximate,riskPredictionVersion:1,riskUnknownCellCount:cells.filter(c=>!c.riskKnown).length};if(approximate)metadata.approximation={retryCellCount:cells.filter(c=>c.assumedRetry).length,model:'unknown-landing-failure-v2'};
  if(viewRanges.length>1)Object.assign(metadata,{viewRanges,viewRangeIndex});
  if(map.LIGHTING)metadata.mapLighting=map.LIGHTING;
  const sceneLighting=scenario.lighting(map,rules,(x,y)=>at(lookup,x,y));
  if(sceneLighting)metadata.sceneLighting=sceneLighting;
  if(rules.AUDIOVISUAL)metadata.lampPalette={extra:Object.fromEntries(['EXTRAUNITLIGHT','EXTRAINFANTRYLIGHT','EXTRAAIRCRAFTLIGHT'].map(k=>[k,rules.AUDIOVISUAL[k]]))};
  metadata.iniKeyConflicts=conflicts;metadata.irrelevantDuplicateKeys=irrelevantDuplicates;
  metadata.crateGeneration=(root.CrateGeneration||(typeof require==='function'?require('../crate-generation.js'):null)).inspect(map,rules);
  metadata.shipyards=(root.CrateShipyardRules||(typeof require==='function'?require('../shipyard-rules.js'):null)).inspect(map,rules);
  const {signature}=root.CrateToySpriteState||(typeof require==='function'&&require('./sprite-state.js'));
  const spriteSignatures=Object.fromEntries([...new Set(cells.flatMap(c=>[c.terrain,c.visualOverlay?.[0]??c.overlayName]).filter(Boolean))].map(kind=>[kind,signature(rules,kind)]));
  source.approximate=approximate;source.warnings=warnings;if(!staticGeometry)for(const c of source.cells){const final=lookup.get(key(c.x,c.y));c.tileLand=landAfter(c.rawLand,c.slope,null,final.higher,mode);}
  if(simulation.plan)metadata.simulationPlan=simulation.plan;
  const spriteFoundations={};
  for(const [name,[image]] of Object.entries(spriteSignatures)){
   const center=artCenter(stock.art[image]);
   if(center)spriteFoundations[name]=center;
  }
  return {cells,lookup,rules,crateNames,metadata,objects,visualObjects,hiddenObjects,convertedOverlays,spriteSignatures,spriteFoundations,
   spriteNoShadow:Object.fromEntries(Object.keys(spriteSignatures).filter(k=>yes(rules[k]?.NOSHADOW)).map(k=>[k,true])),source};
 }
 const api={parse,key,high,tree,landAfter,LANDS,rect,usable};root.CrateLiveParser=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
