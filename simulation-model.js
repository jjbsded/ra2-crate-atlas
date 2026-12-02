/* Immutable source map + portable delta. No probability or artwork decisions here. */
(function(root){
 'use strict';
 const yes=v=>/^(yes|true|1)$/i.test(String(v)),num=(v,d=0)=>{const n=Number(String(v??'').replace(/%$/,''));return v!==undefined&&v!==null&&Number.isFinite(n)?n:d;};
 const key=(x,y)=>`${x},${y}`,clone=v=>structuredClone(v),own=(o,k)=>Object.hasOwn(o,k);
 const bridgesAPI=root.CrateSimulationBridges||(typeof require==='function'?require('./simulation-bridges.js'):null);
 const maxPlacements=20000;
 const sections=['STRUCTURES','UNITS','INFANTRY','AIRCRAFT'];
 const selectable=o=>!!o&&(sections.includes(o.category)||o.category==='OVERLAY'||o.category==='TERRAIN'||isRubble(o));
 const moved=edit=>!!edit&&typeof edit==='object'&&!Array.isArray(edit);
 const effect=edit=>moved(edit)?edit.effect:edit;
 const sameEdit=(a,b)=>a===b||moved(a)&&moved(b)&&['x','y','onBridge','subcell','effect','ignoreObstacles'].every(k=>a[k]===b[k]);
 function movedEntry(o,edit){
  if(!moved(edit))return o;
  if(o.category==='TERRAIN')return {...o,x:edit.x,y:edit.y,onBridge:false,...(edit.ignoreObstacles?{ignoreObstacles:true}:{})};
  const fields=o.fields.slice();fields[3]=String(edit.x);fields[4]=String(edit.y);
  if(o.category==='INFANTRY')fields[5]=String(edit.subcell);
  const bridge=o.category==='UNITS'?11:o.category==='INFANTRY'?12:-1;
  if(bridge>=0&&(fields.length>bridge||edit.onBridge))fields[bridge]=String(+edit.onBridge);
  return {...o,x:edit.x,y:edit.y,onBridge:edit.onBridge,fields,...(edit.ignoreObstacles?{ignoreObstacles:true}:{})};
 }
 function setEffect(next,id,mode){
  const edit=next.objects[id];next.objects[id]=moved(edit)?{...edit,effect:mode}:mode;
 }
 const isUnit=o=>['UNITS','INFANTRY','AIRCRAFT'].includes(o.category),isRubble=o=>!!(o&&(o.isRubble||o.initialRubble||o.category==='RUBBLE'));
 const infantrySlots=[3,4,2,0],infantryOffsets=[[-15,0],[0,7],[15,0],[0,0]];
 function quarterDistance(slot,dx,dy){
  const [cx,cy]=infantryOffsets[slot]||[0,0];
  const distance=Math.abs(dx-cx)/15+Math.abs(dy-(cy===7?7.5:cy))/7.5;
  return distance<=1+1e-8?distance:Infinity;
 }
 function infantryAimSlot(aim,forced){
  let hit=-1,best=Infinity;
  for(const slot of forced?[0,1,2,3]:[0,1,2]){
   const distance=quarterDistance(slot,aim.x,aim.y);
   if(distance<best){best=distance;hit=slot;}
  }
  return hit;
 }
 function infantrySlot(o){
  const slot=o.placed?o.subcell:infantrySlots.indexOf(num(o.fields?.[5]));
  return slot>=0?slot:3;
 }
 function infantryPlacementSlots(occupants,onBridge,aim,forced){
  const sameDeck=occupants.filter(o=>o.category==='INFANTRY'&&!o.missingUnit&&!!o.onBridge===onBridge);
  const used=infantrySlotsUsed(sameDeck,onBridge),free=[0,1,2].filter(slot=>!used.has(slot));
  if(!aim)return [free[0]??0];
  const hit=infantryAimSlot(aim,forced);
  if(hit!==-1)return forced||!used.has(hit)?[hit]:[];
  return forced?free:free.slice(0,Math.max(0,3-sameDeck.length));
 }
 function infantryHitDistance(o,dx,dy,onDeck=o.onBridge){
  return quarterDistance(infantrySlot(o),dx,dy+(onDeck?60:0));
 }
 function infantrySlotsUsed(occupants,onBridge){
  const used=new Set();
  for(const o of occupants){
   if(o.category!=='INFANTRY'||o.missingUnit||!!o.onBridge!==onBridge)continue;
   used.add(infantrySlot(o));
  }
  return used;
 }
 const landNames=['CLEAR','ROAD','WATER','ROCK','WALL','TIBERIUM','BEACH','ROUGH','ICE','RAILROAD','TUNNEL'];
 function foundation(art){const m=/^(\d+)x(\d+)$/i.exec(art?.FOUNDATION||'1x1');if(!m||+m[1]>10||+m[2]>10)return null;return Array.from({length:+m[1]},(_,x)=>Array.from({length:+m[2]},(_,y)=>[x,y])).flat();}
 const foundationKey=(footprint,water)=>JSON.stringify([footprint,water]);
 function tree(kind,cfg){return !['SPAWNSTIBERIUM','ISVEINHOLE','WATERBOUND'].some(k=>yes(cfg[k]))&&!/^(TIBTRE|VEINTREE)/i.test(kind)&&(/^TREE\d+$/i.test(cfg.IMAGE||kind)||/\b(tree|trees|palm|palms)\b|树|樹/i.test(cfg.NAME||''));}
 function wallType(kind,cfg){return yes(cfg.WALL)||yes(cfg.LEGALTARGET)&&(/^FENCE\d+$/i.test(kind||'')||/^FENCE\d+$/i.test(cfg.IMAGE||''));}
 function empty(source){return {schema:1,map:{sha256:source.sourceSha256,version:source.version},objects:{},overlays:{},placements:[]};}
 function overlayNames(source){return Object.entries(source.rules.OVERLAYTYPES||{}).sort((a,b)=>Number(a[0])-Number(b[0])).map(([,name])=>name.toUpperCase());}
 function objects(source,overlays=new Set(overlayNames(source))){const result=[];for(const category of sections)for(const[id,line]of Object.entries(source.map[category]||{})){
  const f=line.split(',').map(v=>v.trim()),type=f[1]?.toUpperCase(),cfg=source.rules[type]||{},art=source.art[(cfg.IMAGE||type)?.toUpperCase()]||{},x=Number(f[3]),y=Number(f[4]);
  if(!Number.isInteger(x)||!Number.isInteger(y))continue;
  const footprint=category==='STRUCTURES'?(foundation(art)||foundation({FOUNDATION:art['FOUNDATION.X']+'x'+art['FOUNDATION.Y']})):[[0,0]];
  const target=category==='STRUCTURES'&&yes(cfg.WALL)&&art.TOOVERLAY?.trim().toUpperCase();
  const wallOverlay=overlays.has(target)?target:null;
  result.push({wallOverlay,...(source.missingUnitTypes?.includes(type)?{missingUnit:true}:{}),id:category+'/'+id,category,type,x,y,fields:f,footprint:footprint||[[0,0]],unknownFoundation:!footprint,immune:yes(cfg.IMMUNE)||num(cfg.STRENGTH,1)<=0,rubble:yes(cfg.LEAVERUBBLE),initialRubble:category==='STRUCTURES'&&num(f[2],256)<=0,onBridge:(category==='INFANTRY'||category==='UNITS')&&num(f[category==='INFANTRY'?12:11])!==0});
 }for(const[position,typeValue]of Object.entries(source.map.TERRAIN||{})){const n=Number(position),type=typeValue.toUpperCase(),cfg=source.rules[type]||{};if(!Number.isInteger(n))continue;result.push({id:'TERRAIN/'+position,category:'TERRAIN',type,x:n%1000,y:Math.floor(n/1000),footprint:[[0,0]],immune:yes(cfg.IMMUNE)||num(cfg.STRENGTH,1)<=0,tree:tree(type,cfg),mine:yes(cfg.SPAWNSTIBERIUM)});}return result;}
 // Raw plan placements and materialized map objects share the same stable ID.
 const isFormationUnit=(o,type)=>o?.category==='UNITS'&&o.type===type&&!o.template&&!o.named&&o.id.startsWith('sim-');
 // Frozen YR brush profiles. Named placements and copied map records resolve through the active game.
 const dryLand=['CLEAR','ROAD','TIBERIUM','ROUGH','ICE','RAILROAD','TUNNEL'];
 const presetUnits={
  MTNK:{label:'灰熊坦克',en:'Grizzly Battle Tank',rules:{IMAGE:'GTNK',TURRET:'yes',SPEEDTYPE:'Track',COST:700,STRENGTH:300},land:dryLand},
  HYD:{label:'海蝎',en:'Sea Scorpion',rules:{IMAGE:'HYD',SPEEDTYPE:'Float',COST:600,STRENGTH:400},land:['WATER']},
  YHVR:{label:'装甲运兵船',en:'Amphibious Transport',rules:{IMAGE:'YHVR',TURRET:'no',SPEEDTYPE:'Hover',COST:900,STRENGTH:300},land:[...dryLand,'WATER','BEACH']}
 };
 function presetUnit(o){return o?.category==='UNITS'&&!o.named&&!o.template&&(o.presetUnit||typeof o.id==='string'&&o.id.startsWith('sim-'))?presetUnits[o.type]:undefined;}
 function presetLabel(o,language){const preset=presetUnit(o);return preset&&(language==='en'?'[Simulated] '+preset.en:'[模拟] '+preset.label);}
 function catalog(source,previousBuildings){const list=Object.entries(presetUnits).map(([type,{label}])=>({type,category:'UNITS',label,presetUnit:true,footprint:[[0,0]]}));const seen=new Map();
  for(const type of Object.values(source.rules.BUILDINGTYPES||{})){const name=type.toUpperCase(),cfg=source.rules[name]||{},art=source.art[(cfg.IMAGE||name).toUpperCase()]||{},fp=foundation(art),yard=name==='NACNST';
   // Construction yards deploy from MCVs: stock TechLevel=-1 / no BuildCat.
   // Include the requested Soviet yard, retaining terrain and footprint checks.
   if(name==='CAOILD'||!fp||!cfg.OWNER||yes(cfg.WALL)||cfg.POWERSUPBUILDING||!yard&&(num(cfg.TECHLEVEL,-1)<0||!cfg.BUILDCAT))continue;
   const water=yes(cfg.WATERBOUND),signature=foundationKey(fp,water);if(seen.has(signature)&&!yard)continue;
   const w=Math.max(...fp.map(p=>p[0]))+1,h=Math.max(...fp.map(p=>p[1]))+1,prefix=w===4&&h===4?`4x4[${water?'Water':'Land'}]`:`${w}×${h}`;
   const choice={type:name,category:'STRUCTURES',footprint:fp,label:`${prefix} · ${yard?'苏军基地':cfg.NAME||name}`,water};
   // A saved map can serialize an empty country list as "<none>" and an
   // unused building as Strength=0. Neither should represent its footprint.
   if(previousBuildings&&(!previousBuildings.has(signature)||yard))previousBuildings.set(signature,choice);
   const hasOwner=cfg.OWNER.split(',').some(owner=>owner.trim()&&!/^(?:none|<none>)$/i.test(owner.trim()));
   if(!hasOwner||num(cfg.STRENGTH,1)<=0)continue;
   if(seen.has(signature))list[seen.get(signature)]=choice;else{seen.set(signature,list.length);list.push(choice);}
  }const overlays=Object.values(source.rules.OVERLAYTYPES||{}).map(v=>v.toUpperCase());if(overlays.includes('GAWALL'))list.push({type:'GAWALL',category:'OVERLAY',label:'盟军围墙',footprint:[[0,0]],wall:true});const treeType=[source.simulationAssets?.tree,...source.simulationAssets?.legacyTrees||[],'TREE01'].find(n=>source.rules[n]);if(source.rules[treeType])list.push({type:treeType,category:'TERRAIN',label:'树木',footprint:[[0,0]],tree:true});const ore=overlays.find(n=>/^(TIB|GOLD)\d+$/.test(n)&&yes(source.rules[n]?.TIBERIUM));if(ore)list.push({type:ore,category:'OVERLAY',label:'矿石',footprint:[[0,0]],ore:true});
  const oil=source.rules.CAOILD,fp=oil&&foundation(source.art[(oil.IMAGE||'CAOILD').toUpperCase()]);if(fp&&yes(oil.LEAVERUBBLE)&&overlays.includes('RUBBLE_OVERLAY'))list.push({type:'CAOILD',category:'RUBBLE',label:'油井',footprint:fp,rubble:true});return list;
 }
 function create(source){
  const overlayTypes=overlayNames(source),previousBuildings=new Map();
  const baseline=new Map(source.cells.map(c=>[key(c.x,c.y),c])),original=objects(source,new Set(overlayTypes)),byId=new Map(original.map(o=>[o.id,o])),choices=catalog(source,previousBuildings),choiceMap=new Map(choices.map(o=>[o.type,o]));
  // Registry types are separate from the small set of simulated brush presets.
  const registered=new Map();
  for(const [category,registry] of [['UNITS','VEHICLETYPES'],['INFANTRY','INFANTRYTYPES'],['AIRCRAFT','AIRCRAFTTYPES'],
   ['OVERLAY','OVERLAYTYPES'],['STRUCTURES','BUILDINGTYPES'],['TERRAIN','TERRAINTYPES']]){
   for(const raw of Object.values(source.rules[registry]||{})){
    const type=raw.trim().toUpperCase(),cfg=source.rules[type];
    if(!cfg||category==='OVERLAY'&&overlayTypes.indexOf(type)>=255)continue;
    const art=source.art[(cfg.IMAGE||type).toUpperCase()]||{};
    const footprint=category==='STRUCTURES'?(foundation(art)||foundation({FOUNDATION:art['FOUNDATION.X']+'x'+art['FOUNDATION.Y']})||[[0,0]]):[[0,0]];
    const wallOverlay=category==='STRUCTURES'&&yes(cfg.WALL)&&overlayTypes.includes(art.TOOVERLAY?.toUpperCase())?art.TOOVERLAY.toUpperCase():null;
    const target={type,category,footprint,wallOverlay,named:true,placed:true,x:0,y:0,facing:64,
     label:cfg.NAME||type,water:yes(cfg.WATERBOUND),tree:category==='TERRAIN'&&tree(type,cfg),mine:category==='TERRAIN'&&yes(cfg.SPAWNSTIBERIUM),ore:category==='OVERLAY'&&yes(cfg.TIBERIUM)};
    if(category==='OVERLAY')Object.assign(target,bridgesAPI.stamp(overlayTypes.indexOf(type)));
    registered.set(category+'/'+type,target);
    if(category==='STRUCTURES'&&!wallOverlay&&yes(cfg.LEAVERUBBLE)){
     registered.set('RUBBLE/'+type,{...target,category:'RUBBLE',rubble:true});
    }
   }
  }
  const rubbleChoices=new Map(choices.filter(o=>o.category==='RUBBLE').map(o=>[o.type,o]));
  for(const o of original){
   if(o.tree&&!choiceMap.has(o.type))choiceMap.set(o.type,{type:o.type,category:'TERRAIN',footprint:o.footprint,tree:true,unplaceable:true});
   if(o.category==='STRUCTURES'&&(o.rubble||o.initialRubble))rubbleChoices.set(o.type,{type:o.type,category:'RUBBLE',footprint:o.footprint,rubble:true});
  }
  const movable=selectable;
  function canSample(o){
   return Boolean(o&&(o.category!=='OVERLAY'||o.bridgeParts||o.ore||o.wall||o.type==='RUBBLE_OVERLAY'||filterCategory(o)==='rocks'));
  }
  function filterCategory(o){
   const cfg=source.rules[o.type]||{};
   if(presetUnit(o))return 'simUnits';
   if(o.bridgeParts||o.category==='OVERLAY'&&bridgesAPI.isBridge(o.index??overlayTypes.indexOf(o.type)))return 'bridges';
   if(isRubble(o)||yes(cfg.ISRUBBLE))return 'rubble';
   if(o.wallOverlay||o.wall||wallType(o.type,cfg))return 'walls';
   if(o.ore||yes(cfg.TIBERIUM))return 'ore';
   if(o.mine||yes(cfg.SPAWNSTIBERIUM)||yes(cfg.ISVEINHOLE))return 'mines';
   if(yes(cfg.ISAROCK)||o.category==='TERRAIN'&&/^ROCK\d+$/i.test(o.type))return 'rocks';
   if(o.category==='STRUCTURES'&&num(cfg.LIGHTVISIBILITY,5000)>0&&num(cfg.LIGHTINTENSITY)!==0)return 'lights';
   if(o.tree)return 'trees';
   if(isUnit(o))return 'units';
   if(o.category==='STRUCTURES')return o.placed&&!o.named&&!o.template?'simBuildings':'buildings';
   return o.category==='OVERLAY'?'overlays':'terrain';
  }
  // Preserve the object IDs of plans exported with the former representatives.
  for(const building of previousBuildings.values())if(!choiceMap.has(building.type))choiceMap.set(building.type,{...building,unplaceable:true});
  if(source.rules.E2)choiceMap.set('E2',{type:'E2',category:'INFANTRY',label:'动员兵',footprint:[[0,0]],unplaceable:true});
  for(const type of source.simulationAssets?.legacyTrees||[])if(!choiceMap.has(type)&&source.rules[type]&&tree(type,source.rules[type]))choiceMap.set(type,{type,category:'TERRAIN',label:'树木',footprint:[[0,0]],tree:true,legacy:true});
  const cfgFor=c=>source.rules[overlayTypes[c?.overlay]]||{},points=o=>o.footprint.map(([x,y])=>key(o.x+x,o.y+y));
  const buildings=new Map(choices.filter(c=>c.category==='STRUCTURES').map(c=>[foundationKey(c.footprint,c.water),c.type]));
  const originalAt=new Map(),originalOrder=new Map();original.forEach((o,i)=>{originalOrder.set(o.id,i);for(const p of points(o)){if(!originalAt.has(p))originalAt.set(p,[]);originalAt.get(p).push(o);}});
  const objectLookups=new WeakMap(),countCache=new WeakMap();
  let spatialPlan=null,spatialCount=-1,spatialItems=new Set(),spatialCells=new Map(),spatialOrder=new Map();
  function nearbyObjects(state,targets){
   if(targets.size>=state.objects.length)return state.objects;
   if(spatialPlan!==plan||spatialCount!==plan.placements.length){
    const items=new Set(plan.placements);
    for(const o of spatialItems)if(!items.has(o))for(const p of points({...o,footprint:definition(o).footprint})){const list=spatialCells.get(p).filter(item=>item!==o);if(list.length)spatialCells.set(p,list);else spatialCells.delete(p);}
    for(const o of items)if(!spatialItems.has(o))for(const p of points({...o,footprint:definition(o).footprint})){if(!spatialCells.has(p))spatialCells.set(p,[]);spatialCells.get(p).push(o);}
    spatialItems=items;spatialOrder=new Map(plan.placements.map((o,i)=>[o.id,original.length+i]));spatialPlan=plan;spatialCount=plan.placements.length;
   }
   let lookup=objectLookups.get(state);if(!lookup){lookup=new Map(state.objects.map(o=>[o.id,o]));objectLookups.set(state,lookup);}
   const found=new Set();for(const p of targets)for(const o of [...(state.occupants.get(p)||[]),...(originalAt.get(p)||[]),...(spatialCells.get(p)||[])])if(lookup.has(o.id))found.add(o.id);
   for(const p of targets)for(const id of state.movedRubble?.get(p)||[])found.add(id);
   const order=id=>originalOrder.get(id)??spatialOrder.get(id);
   return [...found].sort((a,b)=>order(a)-order(b)).map(id=>lookup.get(id));
  }
  const ore=choices.find(c=>c.ore)?.type,wall=choices.find(c=>c.wall)?.type,shrub=choices.find(c=>c.tree)?.type,rubble=choices.find(c=>c.rubble)?.type;
  function coverRubble(cells,o){if(!overlayTypes.includes('RUBBLE_OVERLAY'))return;for(const p of points(o)){const c=cells.get(p);if(c){c.overlay=overlayTypes.indexOf('RUBBLE_OVERLAY');c.overlayData=0;c.overlayName='RUBBLE_OVERLAY';}}}
  const unitSamples=new Map(),mobilityProfiles=new Map();
  function mobileType(type){
   const cfg=source.rules[type]||{};
   return !yes(cfg.IMMOBILE)&&String(cfg.SPEEDTYPE||'').toUpperCase()!=='IMMOBILE'&&num(cfg.SPEED,1)>0;
  }
  function mobilityProfile(type){
   if(!mobilityProfiles.has(type)){
    const cfg=source.rules[type]||{},zone=String(cfg.MOVEMENTZONE||'').toUpperCase(),speed=String(cfg.SPEEDTYPE||(zone.startsWith('AMPHIBIOUS')?'Amphibious':zone==='WATER'?'Float':'Track')).toUpperCase();
    const aerial=zone==='FLY'||yes(cfg.JUMPJET)||['{92612C46-F71F-11D1-AC9F-006008055BB5}','{4A582746-9839-11D1-B709-00A024DDAFD1}','{B7B49766-E576-11D3-9BD9-00104B972FE8}'].includes(String(cfg.LOCOMOTOR||'').toUpperCase());
    mobilityProfiles.set(type,[aerial,speed==='FLOAT',...landNames.map(name=>num(source.rules[name]?.[speed])!==0)].join('/'));
   }
   return mobilityProfiles.get(type);
  }
  const sameFormationMobility=(a,b)=>a===b||!!source.rules[a]&&!!source.rules[b]&&mobileType(a)===mobileType(b)&&mobilityProfile(a)===mobilityProfile(b);
  function sampleObject(o){
   if(!o)return null;
   if(presetUnit(o))return {type:o.type,priority:5+Object.keys(presetUnits).indexOf(o.type)};
   if(o.isRubble||o.initialRubble||o.category==='RUBBLE')return rubble?{type:rubble,priority:0}:null;
   let type,priority;
   if(o.category==='UNITS'||o.category==='INFANTRY'||o.category==='AIRCRAFT'){
    const token=o.category+'/'+o.type;
    if(unitSamples.has(token))return unitSamples.get(token);
    const cfg=source.rules[o.type]||{},zone=String(cfg.MOVEMENTZONE||'').toUpperCase(),locomotor=String(cfg.LOCOMOTOR||'').toUpperCase();
    const flying=o.category==='AIRCRAFT'||zone==='FLY'||yes(cfg.JUMPJET)||['{92612C46-F71F-11D1-AC9F-006008055BB5}','{4A582746-9839-11D1-B709-00A024DDAFD1}','{B7B49766-E576-11D3-9BD9-00104B972FE8}'].includes(locomotor);
    const speed=String(cfg.SPEEDTYPE||(zone==='WATER'?'Float':zone.startsWith('AMPHIBIOUS')||locomotor==='{4A582742-9839-11D1-B709-00A024DDAFD1}'?'Amphibious':o.category==='INFANTRY'?'Foot':'Track')).toUpperCase();
    // Naval=yes also applies to hover transports. Use terrain passage costs,
    // including embedded rules, rather than the object table or targeting flag.
    const water=num(source.rules.WATER?.[speed],['FLOAT','FLOATBEACH','HOVER','AMPHIBIOUS'].includes(speed)?1:0)>0;
    const land=['CLEAR','ROAD','ROUGH','ICE'].some(name=>num(source.rules[name]?.[speed],['FLOAT','FLOATBEACH'].includes(speed)?0:1)>0);
    const movement=flying?2:water?(land?2:1):0;
    type=['MTNK','HYD','YHVR'][movement];priority=5+movement;
    const result=choiceMap.has(type)?{type,priority}:null;
    unitSamples.set(token,result);return result;
   }
   if(o.category==='STRUCTURES'&&!o.unknownFoundation){type=buildings.get(foundationKey(o.footprint,yes(source.rules[o.type]?.WATERBOUND)));priority=4;}
   else if(o.category==='OVERLAY'){const cfg=source.rules[o.type]||{};if(yes(cfg.WALL)){type=wall;priority=3;}else if(yes(cfg.TIBERIUM)){type=ore;priority=1;}}
   else if(o.tree){type=shrub;priority=2;}
   return type?{type,priority}:null;
  }
  function sample(x,y,{fallback='MTNK',state=current(),hitObject=null,includeUnits=true}={}){
   const position=key(x,y),cell=state.cells.get(position);
   const hitCell=hitObject&&(hitObject.x===x&&hitObject.y===y||hitObject.footprint?.some(([dx,dy])=>hitObject.x+dx===x&&hitObject.y+dy===y));
   let selected=hitCell&&(includeUnits||!isUnit(hitObject))?sampleObject(hitObject):null;
   for(const o of state.occupants.get(position)||[]){
    if(!includeUnits&&isUnit(o))continue;
    const candidate=sampleObject(o);
    if(candidate&&(!selected||candidate.priority>selected.priority))selected=candidate;
   }
   const overlay=cfgFor(cell);
   if(yes(overlay.WALL)&&wall&&(!selected||selected.priority<3))selected={type:wall,priority:3};
   if(yes(overlay.TIBERIUM)&&ore&&(!selected||selected.priority<1))selected={type:ore,priority:1};
   if(yes(overlay.ISRUBBLE)&&rubble&&!selected)selected={type:rubble,priority:0};
   return selected?.type??fallback;
  }
  let plan=empty(source),undo=[],redo=[],cachedPlan=null,cachedState=null,transaction=null,protectedUnderlay=null;
  function bridgeIndex(segments){const at=new Map();for(const b of segments)for(const p of b.cells){if(!at.has(p))at.set(p,[]);at.get(p).push(b);}return {segments,at};}
  const originalBridges=bridgeIndex(bridgesAPI.segments(source,baseline)),{segments:bridges,at:bridgeAt}=originalBridges;
  // OnBridge requests a deck. Imported maps may set it on ordinary ground,
  // and older source packages expose the deck only through packed overlays.
  for(const o of original)if(o.onBridge){
   const p=key(o.x,o.y);
   o.onBridge=baseline.get(p)?.bridge?.kind==='high'||!!bridgeAt.get(p)?.some(b=>b.kind==='high');
  }
  // Index the evaluated state, including baseline-only eyedropper views and
  // successive overlay edits within a single placement stroke.
  const bridgeLayouts=new WeakMap();
  function activeBridges(state){
   let layout=bridgeLayouts.get(state);
   if(!layout){layout=bridgeIndex(bridgesAPI.segments(source,state.cells));bridgeLayouts.set(state,layout);}
   return layout;
  }
  function bridgeSegmentsAt(x,y,restoring=false,state=current()){
   const p=key(x,y),spans=activeBridges(state).at.get(p)||[];
   return restoring&&bridgeAt.has(p)?[...new Set([...spans,...bridgeAt.get(p)])]:spans;
  }
  function definition(o){if(o.named)return registered.get(o.category+'/'+o.type);if(o.category==='RUBBLE')return rubbleChoices.get(o.type);return o.template?byId.get(o.template):choiceMap.get(o.type);}
  function placedEntry(o){
   if(o.category==='RUBBLE')return {...definition(o),...o,placed:true,isRubble:true};
   if(o.template){
    const src=definition(o);
    if(o.category==='TERRAIN')return {...src,...o,placed:true};
    const fields=movedEntry(src,{...o,subcell:infantrySlots[o.subcell]}).fields;
    return {...src,...o,fields,placed:true};
   }
   const choice=definition(o);return {...choice,...o,placed:true,isRubble:!!choice.rubble,immune:!choice.presetUnit&&!choice.rubble&&(yes(source.rules[o.type]?.IMMUNE)||num(source.rules[o.type]?.STRENGTH,1)<=0)};}
  function walls(cells,value){
   const wallPoints=new Set(Object.keys(value.overlays));for(const o of value.placements)if(o.category==='OVERLAY')wallPoints.add(key(o.x,o.y));for(const p of [...wallPoints]){const c=cells.get(p);if(c)for(const[dx,dy]of [[0,-1],[1,0],[0,1],[-1,0]])wallPoints.add(key(c.x+dx,c.y+dy));}for(const p of wallPoints){const c=cells.get(p);if(c&&yes(cfgFor(c).WALL)){let mask=0;for(const[dx,dy,bit]of [[0,-1,1],[1,0,2],[0,1,4],[-1,0,8]])if(cells.get(key(c.x+dx,c.y+dy))?.overlay===c.overlay)mask|=bit;c.overlayData=(c.overlayData&~15)|mask;}}
   // Packed walls can store a link to a building-record wall in their original frame.
   for(const [id,mode] of Object.entries(value.objects)){
    const o=byId.get(id);
    if(!o?.wallOverlay||mode==='rubble'||!yes(source.rules[o.wallOverlay]?.WALL)||cells.get(key(o.x,o.y))?.overlayName===o.wallOverlay)continue;
    for(const [dx,dy,bit] of [[0,-1,1],[1,0,2],[0,1,4],[-1,0,8]]){
     const neighbor=cells.get(key(o.x-dx,o.y-dy));
     if(neighbor?.overlayName===o.wallOverlay)neighbor.overlayData&=~bit;
    }
   }
  }
  function normalized(value,prepareState=false){
   if(!value||value.schema!==1||value.map?.sha256!==source.sourceSha256||value.map?.version!==source.version)throw Error('增量方案与当前地图或游戏版本不匹配');
   if(!value.objects||typeof value.objects!=='object'||Array.isArray(value.objects)||!value.overlays||typeof value.overlays!=='object'||Array.isArray(value.overlays)||!Array.isArray(value.placements)||value.placements.length>maxPlacements)throw Error('增量方案格式无效');
   const out=empty(source);
   for(const [id,edit] of Object.entries(value.objects)){
    const o=byId.get(id),mode=effect(edit);
    if(!o)throw Error('方案包含无效或不可摧毁的对象');
    if(moved(edit)){
     if((!sections.includes(o.category)&&o.category!=='TERRAIN')||!movable(o)||o.category==='TERRAIN'&&edit.onBridge||o.initialRubble||![edit.x,edit.y].every(Number.isInteger)||typeof edit.onBridge!=='boolean'||o.category==='INFANTRY'&&![0,1,2,3,4].includes(edit.subcell)||!points({...o,x:edit.x,y:edit.y}).every(p=>edit.ignoreObstacles===true?baseline.has(p):baseline.get(p)?.usable||baseline.get(p)?.rangeUsable))throw Error('移动目标无效');
     out.objects[id]={x:edit.x,y:edit.y,onBridge:edit.onBridge,...(o.category==='INFANTRY'?{subcell:edit.subcell}:{}),...(edit.ignoreObstacles===true?{ignoreObstacles:true}:{})};
     if(mode===undefined)continue;
    }
    if(!['remove','rubble','delete','magnet'].includes(mode)||mode==='delete'&&!isUnit(o)||o.immune&&!['delete','magnet'].includes(mode)||mode==='rubble'&&(!o.rubble||o.category!=='STRUCTURES'))throw Error('方案包含无效或不可摧毁的对象');
    setEffect(out,id,mode);
   }
   for(const[p,pair]of Object.entries(value.overlays)){if(!baseline.has(p)||!Array.isArray(pair)||!(pair.length===2||pair.length===3&&pair[2]===true&&pair[0]!==255)||!pair.slice(0,2).every(Number.isInteger)||pair[0]<0||pair[0]>255||pair[1]<0||pair[1]>255||pair[0]!==255&&!source.rules[overlayTypes[pair[0]]])throw Error('方案包含无效覆盖物');out.overlays[p]=pair.slice();}
   const ids=new Set();
   for(const o of value.placements){
    const c=definition(o),src=byId.get(o.template);
    if(o.named!==undefined&&(o.named!==true||o.template||o.category==='OVERLAY'))throw Error('方案包含无效放置对象');
    if(!c||c.category!==o.category)throw Error('方案包含无效放置对象');
    if(o.template!==undefined&&(!src||src.type!==o.type||(!sections.includes(src.category)&&src.category!=='TERRAIN')))throw Error('复制来源无效');
    if(o.category==='RUBBLE'&&!o.named&&(src?src.category!=='STRUCTURES'||!src.rubble&&!src.initialRubble:o.type!==rubble))throw Error('复制来源无效');
    if(typeof o.id!=='string'||!/^sim-[a-z0-9-]{1,64}$/.test(o.id)||ids.has(o.id)||
       ![o.x,o.y,o.facing,o.subcell].every(Number.isInteger)||o.facing<0||o.facing>255||o.subcell<0||o.subcell>(o.category==='INFANTRY'?3:2)||
       typeof o.onBridge!=='boolean'||!points({...o,footprint:c.footprint}).every(p=>baseline.has(p)))throw Error('方案包含无效放置对象');
    ids.add(o.id);
    out.placements.push({...(o.named?{named:true}:{}),...(src?{template:src.id}:{}),id:o.id,type:o.type,category:o.category,x:o.x,y:o.y,
     facing:o.facing,subcell:o.subcell,onBridge:o.onBridge,...(o.ignoreObstacles===true?{ignoreObstacles:true}:{})});
   }
   const state=current({...out,placements:[]}),entries=[];
   for(const [id,edit] of Object.entries(out.objects))if(moved(edit)&&!edit.effect){
    const o=movedEntry(byId.get(id),edit),check=placement(o.type,o.x,o.y,{existing:true,state,moving:o,otherRanges:true,validating:true,ignoreObstacles:o.ignoreObstacles});
    if(!matchesPlacement(check,o))throw Error('移动目标无效');
    if(o.category==='INFANTRY'&&!o.ignoreObstacles){
     const others=state.occupants.get(key(o.x,o.y)).filter(v=>v.id!==id&&!v.ignoreObstacles&&v.category==='INFANTRY'&&!!v.onBridge===o.onBridge);
     if(others.some(v=>num(v.fields?.[5])===edit.subcell))throw Error('方案中的步兵位置重复');
    }
   }
   for(const o of out.placements){const check=placement(o.type,o.x,o.y,{ignoreLand:true,existing:true,state,moving:o.named||o.template||o.category==='RUBBLE'?placedEntry(o):null,slot:o.category==='INFANTRY'?o.subcell:null,otherRanges:true,validating:true,ignoreObstacles:o.ignoreObstacles});if(!matchesPlacement(check,o))throw Error('方案中的放置位置被占用或地形不允许');const entry=placedEntry(o);if(prepareState)entries.push(entry);if(entry.isRubble){coverRubble(state.cells,entry);continue;}for(const p of points(entry)){const occupants=state.occupants.get(p)||[];if(o.category==='INFANTRY'&&!o.ignoreObstacles&&infantrySlotsUsed(occupants.filter(v=>!v.ignoreObstacles),o.onBridge).has(o.subcell))throw Error('方案中的步兵位置重复');if(o.category==='OVERLAY'){const c=state.cells.get(p);c.overlay=overlayTypes.indexOf(o.type);c.overlayName=o.type;c.overlayData=entry.ore?11:0;c.simulationOverlay=o.id;c.forcedOverlay=!!o.ignoreObstacles;}else{occupants.push(entry);state.occupants.set(p,occupants);}}}
   if(prepareState){
    // Validation already built the final cells and occupants. Added catalogue
    // objects cannot create high bridges; retain the validated bridge projection
    // and finish only terrain identities and wall connections, without another
    // whole-grid copy. This state is private to this materialization.
    state.objects.push(...entries);for(const o of entries)if(o.category==='TERRAIN'&&!o.isRubble){const c=state.cells.get(key(o.x,o.y));if(c){c.terrain=o.type;c.simulationTerrain=o.id;}}walls(state.cells,out);
    return {plan:out,state};
   }
   return out;
  }
  function current(value=plan){if(value===plan&&value===cachedPlan)return cachedState;const cells=new Map([...baseline].map(([k,c])=>[k,{...c}]));for(const[p,[overlay,overlayData,forced]]of Object.entries(value.overlays)){const c=cells.get(p);c.overlay=overlay;c.overlayData=overlayData;c.forcedOverlay=!!forced;c.overlayName=overlayTypes[overlay]||null;}
   const active=[],movedRubble=new Map();for(const sourceObject of original){const edit=value.objects[sourceObject.id],o=movedEntry(sourceObject,edit),mode=effect(edit);if(['remove','delete','magnet'].includes(mode))continue;if(mode==='rubble'){if(moved(edit))for(const p of points(o)){if(!movedRubble.has(p))movedRubble.set(p,[]);movedRubble.get(p).push(o.id);}const index=overlayTypes.indexOf('RUBBLE_OVERLAY');for(const p of points(o)){const c=cells.get(p);if(c){c.overlay=index;c.overlayData=0;c.overlayName='RUBBLE_OVERLAY';}}active.push({...o,isRubble:true});}else active.push(o.initialRubble?{...o,isRubble:true}:o);}
   for(const o of value.placements){const entry=placedEntry(o);active.push(entry);if(entry.isRubble)coverRubble(cells,entry);else if(o.category==='OVERLAY'){const c=cells.get(key(o.x,o.y));c.overlay=overlayTypes.indexOf(o.type);c.overlayName=o.type;c.overlayData=entry.ore?11:0;c.simulationOverlay=o.id;c.forcedOverlay=!!o.ignoreObstacles;}}
   for(const c of cells.values()){c.terrain=null;c.simulationTerrain=null;}for(const o of active)if(o.category==='TERRAIN'&&!o.isRubble){const c=cells.get(key(o.x,o.y));if(c){c.terrain=o.type;c.simulationTerrain=o.placed?o.id:null;}}
   walls(cells,value);
   const occupants=new Map();for(const o of active)if(!o.isRubble&&o.category!=='OVERLAY')for(const p of points(o)){if(!occupants.has(p))occupants.set(p,[]);occupants.get(p).push(o);}
   for(const c of cells.values()){c.bridge=/^LOBRD[GB]/.test(c.overlayName||'')?{kind:'low'}:null;c.bridgeProjection=false;}
   for(const c of cells.values())if([24,25,237,238].includes(c.overlay)){const [dx,dy]=[24,237].includes(c.overlay)?[0,-1]:[-1,0];for(const n of [-1,0,1,2,3]){const t=cells.get(key(c.x+n*dx,c.y+n*dy));if(t){t.bridgeProjection=n!==-1;if(n!==3)t.bridge={kind:'high',owner:[c.x,c.y],deckLevel:t.level+4};}}}
   const state={cells,objects:active,occupants,movedRubble};
   if(!Object.entries(value.overlays).some(([p,[index]])=>bridgesAPI.isBridge(index)||bridgesAPI.isBridge(baseline.get(p).overlay)))bridgeLayouts.set(state,originalBridges);
   if(value===plan){cachedPlan=value;cachedState=state;}return state;
  }
  function blocksOre(o){if(presetUnit(o))return false;return o.category==='STRUCTURES'&&!yes(source.rules[o.type]?.INVISIBLE)&&!yes(source.rules[o.type]?.INVISIBLEINGAME)||o.mine||yes(source.rules[o.type]?.SPAWNSTIBERIUM);}
  function oreAllowed(c,occupants,otherRanges=false){return c&&(c.usable||otherRanges&&c.rangeUsable)&&c.overlay===255&&!c.bridge&&c.slope===0&&yes(source.rules[landNames[c.tileLand??c.rawLand]]?.BUILDABLE)&&source.simulationAssets?.allowOre?.[c.file]!==false&&!occupants.some(blocksOre);}
  function placement(type,x,y,{ignoreLand=false,ignoreObstacles=false,ignoreMobileUnits=false,otherRanges=false,validating=false,existing=false,state=current(),moving=null,belowBridge=false,blockers=null,infantryAim=null,slot=null}={}){
   const preset=presetUnit(moving||choiceMap.get(type)),rules=preset?.rules||source.rules[type]||{},choice=moving?{...moving,water:yes(rules.WATERBOUND),rubble:isRubble(moving)}:choiceMap.get(type);
   if(!choice||choice.unplaceable&&!existing)return {allowed:false,cells:[],reason:'未支持的对象'};
   const zone=String(rules.MOVEMENTZONE||'').toUpperCase(),infantry=choice.category==='INFANTRY';
   const flying=!!moving&&(choice.category==='AIRCRAFT'||zone==='FLY'||yes(rules.JUMPJET));
   const speed=String(rules.SPEEDTYPE||(moving&&zone.startsWith('AMPHIBIOUS')?'Amphibious':moving&&zone==='WATER'?'Float':infantry?'Foot':'Track')).toUpperCase();
   const base=state.cells.get(key(x,y)),foundation=choice.category==='STRUCTURES'||choice.rubble||choice.wall||choice.tree;
   const deckAt=c=>!belowBridge&&(infantry||choice.category==='UNITS')&&!['FLOAT','FLOATBEACH'].includes(speed)&&c?.bridge?.kind==='high';
   function reasonAt(p){
    let c=state.cells.get(p);
    if(!c||!c.usable&&!ignoreObstacles&&!(otherRanges&&c.rangeUsable))return '地图可用范围之外';
    if(moving&&isRubble(moving)&&c.overlayName==='RUBBLE_OVERLAY'&&state===current()){
     const owners=rubbleAt(c.x,c.y,state);
     if(owners.length&&owners.every(o=>o.id===moving.id))c={...c,overlay:255,overlayName:null};
    }
    let occupants=state.occupants.get(p)||[];
    if(occupants.some(o=>o.missingUnit))occupants=occupants.filter(o=>!o.missingUnit);
    if(choice.category==='TERRAIN'){
     const terrain=occupants.filter(o=>o.category==='TERRAIN'&&o.id!==moving?.id);
     if(terrain.length){
      if(blockers)for(const o of terrain)blockers.add(o);
      return '已有对象占用';
     }
    }
    if(choice.bridgeParts){
     const owns=p=>moving?.packed&&moving.bridgeOwners.includes(p);
     const part=choice.bridgeParts.find(part=>key(x+part.dx,y+part.dy)===p);
     if(part&&c.slope>4)return '地形不能建造';
     const owner=c.bridge?.owner;
     if(c.bridge&&!owns(owner?key(...owner):p))return '目标格已有 Overlay';
     if(part&&c.overlay!==255&&!owns(p))return '目标格已有 Overlay';
     if(!ignoreObstacles&&occupants.some(o=>!o.missingUnit))return '已有对象占用';
     return '';
    }
    if((moving||validating||ignoreObstacles)&&(choice.category==='OVERLAY'||choice.wallOverlay)){
     const ownPacked=moving?.packed&&p===key(moving.x,moving.y);
     const packed=c.overlay!==255&&!ownPacked&&(!moving?.placed||c.simulationOverlay!==moving.id);
     const walls=occupants.filter(o=>o.wallOverlay&&o.id!==moving?.id);
     if(packed||walls.length){
      if(!blockers)return '目标格已有 Overlay';
      if(packed)blockers.add(overlayAt(c.x,c.y));
      // An overlay and an occupant may both obstruct the same foundation.
      for(const wall of walls)blockers.add(wall);
      for(const o of occupants)if(o.id!==moving?.id&&(choice.ore?blocksOre(o):!!o.onBridge===deckAt(c)))blockers.add(o);
      return '目标格已有 Overlay';
     }
    }
    if(ignoreObstacles)return '';
    if(ignoreMobileUnits)occupants=occupants.filter(o=>!isUnit(o)||!presetUnit(o)&&!mobileType(o.type));
    // An earlier legal placement may subsequently have a forced move on top.
    if(validating){
     occupants=occupants.filter(o=>!o.ignoreObstacles);
     if(c.forcedOverlay)c={...c,overlay:255,overlayName:null};
    }
    if(c.terrainError||c.rawLand==null)return '地形未知，无法验证放置条件';
    if(c.overlayError&&c.overlay!==255)return '覆盖物未知，无法验证放置条件';
    if(choice.ore){
     if(oreAllowed(c,occupants,otherRanges))return '';
     if(blockers)for(const o of occupants)if(blocksOre(o))blockers.add(o);
     return '矿石不能在此生成';
    }
    const deck=deckAt(c),blocking=occupants.filter(o=>o.id!==moving?.id&&!!o.onBridge===deck&&(!choice.rubble||!isUnit(o)));
    // A pasted infantry group can occupy the centre as well as the three regular slots.
    const exactSlot=infantry?(slot??(validating&&moving?infantrySlot(moving):null)):null;
    const obstructions=infantry?blocking.filter(o=>o.category!=='INFANTRY'||(exactSlot!==null?infantrySlot(o)===exactSlot:blocking.length>=3)):blocking;
    if(obstructions.length){
     if(blockers){
      for(const o of obstructions)blockers.add(o);
      if(c.overlay!==255&&(foundation||yes(cfgFor(c).WALL)||yes(cfgFor(c).ISVEINS)))blockers.add(overlayAt(c.x,c.y));
     }
     return '已有对象占用';
    }
    if(foundation&&(c.slope!==0||c.level!==base?.level||c.bridge)){
     if(blockers&&c.bridge&&bridgesAPI.isBridge(c.overlay))blockers.add(overlayAt(c.x,c.y));
     return '建筑要求平整地面且不能压在桥上';
    }
    const cfg=cfgFor(c);
    if(yes(cfg.WALL)||yes(cfg.ISVEINS)||foundation&&c.overlay!==255){
     if(blockers)blockers.add(overlayAt(c.x,c.y));
     return '覆盖物阻挡';
    }
    if(deck)return '';
    const overlayLand=landNames.indexOf((cfg.LAND||'Clear').toUpperCase());
    const useOverlay=!(belowBridge&&[24,25,237,238].includes(c.overlay))&&c.overlay!==255&&(yes(cfg.NOUSETILELANDTYPE??'yes')||[4,9].includes(overlayLand));
    const passable=name=>preset?preset.land.includes(name):num(source.rules[name]?.[speed])!==0;
    const land=landNames[useOverlay?overlayLand:c.rawLand],cost=source.rules[land]||{},water=land==='WATER';
    if(foundation){
     const allowLand=ignoreLand&&choice.category==='STRUCTURES';
     if(!allowLand&&water!==!!choice.water)return choice.water?'需要水面':'需要陆地';
     if(!water&&!yes(cost.BUILDABLE)&&!(allowLand&&land==='BEACH'))return '地形不能建造';
    }else if(choice.category!=='OVERLAY'&&!choice.missingUnit&&!flying&&!passable(land)){
     if(blockers&&useOverlay&&passable(landNames[c.rawLand]))blockers.add(overlayAt(c.x,c.y));
     return '单位不能通过该地形';
    }
    return '';
   }
   const results=choice.footprint.map(([dx,dy])=>{const reason=reasonAt(key(x+dx,y+dy));return {x:x+dx,y:y+dy,allowed:!reason,reason};});
   const onBridge=!!deckAt(base);
   let subcells;
   if(infantry){
    const occupants=(state.occupants.get(key(x,y))||[]).filter(o=>o.id!==moving?.id);
    subcells=slot===null?infantryPlacementSlots(occupants,onBridge,infantryAim,ignoreObstacles):[slot];
    if(!subcells.length&&results[0].allowed)Object.assign(results[0],{allowed:false,reason:'已有对象占用'});
   }
   return {allowed:results.every(c=>c.allowed),cells:results,reason:results.find(c=>c.reason)?.reason||'',onBridge,subcell:subcells?.[0]??0,subcells};
  }
  function matchesPlacement(check,o){
   if(!check.allowed||o.onBridge&&!['UNITS','INFANTRY'].includes(o.category))return false;
   return o.ignoreObstacles===true||!!check.onBridge===o.onBridge;
  }
  const rubbleLookups=new WeakMap();
  function rubbleAt(x,y,state=current()){
   let lookup=rubbleLookups.get(state);
   if(!lookup||lookup.count!==state.objects.length){
    const cells=new Map();
    for(const o of state.objects)if(isRubble(o))for(const p of points(o)){
     if(!cells.has(p))cells.set(p,[]);cells.get(p).push(o);
    }
    lookup={cells,count:state.objects.length};rubbleLookups.set(state,lookup);
   }
   return lookup.cells.get(key(x,y))||[];
  }
  function bridgeObjectAt(x,y,state){
   const segment=activeBridges(state).at.get(key(x,y))?.[0];
   if(!segment)return null;
   const c=state.cells.get(segment.id),index=c.overlay,shape=bridgesAPI.stamp(index);
   if(!shape||!source.rules[overlayTypes[index]])return null;
   // Copy the facing and damage art. A partial legacy low span is repaired
   // to three correctly framed cells when placed at its new location.
   if(segment.kind==='high')shape.bridgeParts[0].frame=c.overlayData;
   else if(segment.owners.length===3){
    for(const part of shape.bridgeParts){
     const member=state.cells.get(key(segment.x+part.dx,segment.y+part.dy));
     part.index=member.overlay;part.frame=member.overlayData;part.type=overlayTypes[member.overlay];
    }
   }
   return {...shape,category:'OVERLAY',type:overlayTypes[index],packed:true,index,frame:shape.bridgeParts.find(p=>!p.dx&&!p.dy).frame,
    x:segment.x,y:segment.y,bridgeOwners:segment.owners};
  }
  function overlayAt(x,y,state=current()){
   const c=state.cells.get(key(x,y));
   if(c?.bridge||bridgesAPI.isBridge(c?.overlay)){
    const span=bridgeObjectAt(x,y,state);if(span)return span;
   }
   return rawOverlayAt(x,y,state);
  }
  function rawOverlayAt(x,y,state){
   const p=key(x,y),c=state.cells.get(p);
   if(!c||c.overlay===255||c.overlayError||c.overlayName==='RUBBLE_OVERLAY'&&rubbleAt(x,y,state).length)return null;
   if(c.simulationOverlay){
    let lookup=objectLookups.get(state);if(!lookup){lookup=new Map(state.objects.map(o=>[o.id,o]));objectLookups.set(state,lookup);}
    return lookup.get(c.simulationOverlay);
   }
   const index=c.overlay,frame=c.overlayData;
   if(!source.rules[overlayTypes[index]])return null;
   return {category:'OVERLAY',type:overlayTypes[index],packed:true,index,frame,x,y,footprint:[[0,0]],wall:yes(cfgFor(c).WALL),ore:yes(cfgFor(c).TIBERIUM)};
  }
  function inOperationRegion(o,scope,x=o.x,y=o.y){
   if(!scope)return true;
   const allowed=([dx,dy])=>scope.allows(key(x+dx,y+dy));
   return o.bridgeParts?o.footprint.every(allowed):o.footprint.some(allowed);
  }
  function directMoveCheck(o,x,y,scope,ignoreObstacles,state,blockers=null,slot=null){
   const check=placement(o.type,x,y,{existing:true,moving:o,ignoreObstacles,state,blockers,slot});
   if(x===o.x&&y===o.y&&(slot===null||slot===infantrySlot(o))){check.allowed=true;check.reason='';check.onBridge=o.onBridge;for(const cell of check.cells){cell.allowed=true;cell.reason='';}}
   if(o.category==='INFANTRY'){
    if(slot===null){
     const others=(state.occupants.get(key(x,y))||[]).filter(v=>v.id!==o.id&&v.category==='INFANTRY'&&!!v.onBridge===!!check.onBridge);
     const previous=infantrySlot(o);
     if(!infantrySlotsUsed(others,!!check.onBridge).has(previous)&&(previous<3||ignoreObstacles||!others.length))check.subcell=previous;
    }
    check.mapSubcell=infantrySlots[check.subcell];
    if(!o.placed&&check.subcell===infantrySlot(o))check.mapSubcell=num(o.fields[5]);
   }
   if(scope&&(!inOperationRegion(o,scope)||!inOperationRegion(o,scope,x,y))){
    for(const cell of check.cells)if(!scope.allows(key(cell.x,cell.y))){cell.allowed=false;cell.reason='超出操作区域';}
    check.allowed=false;check.filtered=true;check.reason='超出操作区域';
   }
   return check;
  }
  function checkExchange(sourceObject,x,y,targets,scope,slot){
   const moves=[{object:sourceObject,x,y},...targets.map(object=>({object,x:object.x+sourceObject.x-x,y:object.y+sourceObject.y-y}))];
   const base=current(),ids=new Set(moves.map(m=>m.object.id).filter(Boolean)),affected=new Set();
   const overlays=moves.filter(m=>m.object.category==='OVERLAY');
   if(overlays.some(({object:o})=>o.bridgeParts||bridgesAPI.isBridge(o.index??overlayTypes.indexOf(o.type))))return null;
   for(const m of moves){
    for(const p of points(m.object))affected.add(p);
    for(const p of points({...m.object,x:m.x,y:m.y}))affected.add(p);
   }
   const state={cells:new Map(),occupants:new Map()};
   for(const p of affected){
    const c=base.cells.get(p);if(c)state.cells.set(p,{...c});
    state.occupants.set(p,(base.occupants.get(p)||[]).filter(o=>!ids.has(o.id)));
   }
   for(const {object:o} of overlays){
    const p=key(o.x,o.y),c=state.cells.get(p),under=baseline.get(p);
    const [index,frame,forced]=o.packed?[255,0]:plan.overlays[p]||[under.overlay,under.overlayData];
    Object.assign(c,{overlay:index,overlayName:overlayTypes[index]||null,overlayData:frame,simulationOverlay:null,forcedOverlay:!!forced});
   }
   for(const m of [...overlays,...moves.filter(m=>m.object.category!=='OVERLAY')]){
    const {object:o,x,y}=m;
    const exchangeSlot=o===sourceObject?slot:slot!==null&&sourceObject.category==='INFANTRY'&&o.category==='INFANTRY'?infantrySlot(sourceObject):null;
    m.check=directMoveCheck(o,x,y,scope,false,state,null,exchangeSlot);
    if(!m.check.allowed)return m.check.filtered?{filtered:true}:null;
    if(o.category==='OVERLAY'){
     const c=state.cells.get(key(x,y));
     Object.assign(c,{overlay:o.index??overlayTypes.indexOf(o.type),overlayName:o.type,overlayData:o.frame??0,simulationOverlay:o.id,forcedOverlay:false});
    }else{
     const entry={...o,x,y,onBridge:!!m.check.onBridge,subcell:m.check.subcell};
     if(!o.placed&&o.category==='INFANTRY'){entry.fields=o.fields.slice();entry.fields[5]=String(m.check.mapSubcell);}
     for(const p of points(entry)){
      if(!state.occupants.has(p))state.occupants.set(p,[]);
      state.occupants.get(p).push(entry);
     }
    }
   }
   if(overlays.length){
    // A stationary unit may depend on a moved overlay for land or a bridge deck.
    const readThrough=(local,all)=>({get:p=>local.get(p)??all.get(p)});
    const final={cells:readThrough(state.cells,base.cells),occupants:readThrough(state.occupants,base.occupants)};
    const neighbors=new Set();
    for(const [p,c] of state.cells){
     const old=base.cells.get(p);
     if(old.overlay===c.overlay&&old.bridge?.kind===c.bridge?.kind)continue;
     for(const o of base.occupants.get(p)||[])if(!ids.has(o.id)&&!o.ignoreObstacles)neighbors.add(o);
    }
    for(const o of neighbors){
     const legal=state=>matchesPlacement(placement(o.type,o.x,o.y,{existing:true,moving:o,ignoreLand:o.placed,state}),o);
     if(!legal(final)&&legal(base))return null;
    }
   }
   return {...moves[0].check,exchange:moves.slice(1)};
  }
  function moveCheck(o,x,y,scope=null,ignoreObstacles=false,preferredId,aimSlot=null){
   if(!movable(o))return {allowed:false,reason:'此对象不可移动',cells:[]};
   if(!o.placed&&isRubble(o)&&plan.placements.length>=maxPlacements)return {allowed:false,reason:'超过模拟单位数量上限',cells:[]};
   const state=current();
   let slot=aimSlot;
   if(slot===-1){
    // Outside a station, a move still relocates just the held infantryman.
    const deck=state.cells.get(key(x,y))?.bridge?.kind==='high';
    const used=infantrySlotsUsed((state.occupants.get(key(x,y))||[]).filter(v=>v.id!==o.id),deck);
    const previous=infantrySlot(o);
    slot=previous<3&&!used.has(previous)?previous:[0,1,2].find(v=>!used.has(v))??null;
   }
   const blockers=new Set(),direct=directMoveCheck(o,x,y,scope,ignoreObstacles,state,ignoreObstacles?null:blockers,slot);
   if(direct.allowed||ignoreObstacles||direct.filtered||!blockers.size||o.bridgeParts)return direct;
   const group=o.category==='STRUCTURES'&&o.footprint.length>1;
   if([...blockers].some(v=>v&&(!movable(v)||v.bridgeParts)))return direct;
   let targets=[...blockers].filter(movable);
   if(!group&&slot===null&&preferredId!==undefined)targets=targets.filter(t=>t.category!=='INFANTRY'||t.id===preferredId);
   for(const candidates of group?[targets]:targets.map(t=>[t])){
    const check=checkExchange(o,x,y,candidates,scope,slot);
    if(check?.allowed){
     const additions=[o,...candidates].filter(v=>!v.placed&&isRubble(v)).length;
     if(plan.placements.length+additions<=maxPlacements)return check;
    }
    if(check?.filtered){direct.filtered=true;direct.reason='超出操作区域';}
   }
   return direct;
  }
  function copySelection(first,last,scope=null,categories=null){
   const x=Math.min(first.x,last.x),y=Math.min(first.y,last.y),right=Math.max(first.x,last.x),bottom=Math.max(first.y,last.y);
   const keys=new Set(),items=[],seen=new Set(),layout=current();
   for(let cx=x;cx<=right;cx++)for(let cy=y;cy<=bottom;cy++){
    const k=key(cx,cy);
    if(!baseline.has(k)||scope&&!scope.allows(k))continue;
    keys.add(k);
    if(categories?.size===0)continue;
    for(const o of [...(layout.occupants.get(k)||[]),...rubbleAt(cx,cy,layout)])if(selectable(o)&&!seen.has(o.id)){seen.add(o.id);items.push(o.wallOverlay?{...o,frame:0}:o);}
    const overlay=overlayAt(cx,cy,layout);
    if(overlay?.bridgeParts){
     const id='span/'+key(overlay.x,overlay.y);
     if(!seen.has(id)&&inOperationRegion(overlay,scope)){seen.add(id);items.push(overlay);}
     // A projected high deck can have an independent overlay underneath.
     if(!overlay.bridgeOwners.includes(k)){const under=rawOverlayAt(cx,cy,layout);if(under)items.push(under);}
    }else if(overlay)items.push({...overlay,frame:layout.cells.get(k).overlayData});
   }
   return {x,y,width:right-x+1,height:bottom-y+1,keys,items:categories?items.filter(o=>categories.has(filterCategory(o))):items};
  }
  function clearPacked(next,o){for(const p of o.bridgeOwners||[key(o.x,o.y)])removeOverlay(next,p);}
  function removeSelected(next,items){
   const placed=new Set();
   for(const o of items){
    if(o.packed)clearPacked(next,o);
    else if(o.placed)placed.add(o.id);
    else if(byId.has(o.id))setEffect(next,o.id,isUnit(o)?'delete':'magnet');
    if(isRubble(o))for(const p of points(o)){
     const underlying=next.overlays[p]?.[0]??baseline.get(p)?.overlay;
     if(overlayTypes[underlying]==='RUBBLE_OVERLAY')removeOverlay(next,p);
    }
   }
   if(placed.size)next.placements=next.placements.filter(o=>!placed.has(o.id));
  }
  function deleteSelection(clip){
   if(!clip?.items?.length)return false;
   return change(next=>{
    removeSelected(next,clip.items);
    preserveSupportedEdits(next,clip.items);
   });
  }
  function pasteCheck(clip,x,y,scope=null,ignore=false,{anchors=[{x,y}],onCheck=null,onStamp=null,infantryAim=null,tryOtherSlots=true}={}){
   const base=current(),cells=new Map(),occupants=new Map(),pieces=[],marks=new Map();
   const state={cells:{get:k=>cells.get(k)||base.cells.get(k)},occupants:{get:k=>occupants.get(k)||base.occupants.get(k)}};
   const regionPaste=!!clip.width;
   let infantryPreview=null;
   let reason='',filtered=false,added=0,skipped=0;
   // Apply overlays before occupants so bridges and terrain costs agree with the final layout.
   const ordered=clip.items.filter(o=>o.packed||o.wallOverlay||o.category==='OVERLAY').concat(clip.items.filter(o=>!o.packed&&!o.wallOverlay&&o.category!=='OVERLAY'));
   for(const anchor of anchors){
    infantryPreview=regionPaste?new Map():null;
    const retry=[];
    // Reserve all exact matches before a displaced soldier can take one.
    for(const pass of [ordered,retry])for(const source of pass){
     const cx=anchor.x+source.x-clip.x,cy=anchor.y+source.y-clip.y,k=key(cx,cy);
     const overlay=source.packed||source.wallOverlay||source.category==='OVERLAY';
     const type=source.wallOverlay||source.type;
     const probe={...source,id:Symbol(),type,packed:false,placed:false,...(overlay?{category:'OVERLAY'}:{})};
     const exact=regionPaste&&source.category==='INFANTRY'?infantrySlot(source):null;
     const settings={existing:true,moving:probe,state,ignoreObstacles:ignore,infantryAim,slot:exact};
     let check=placement(type,cx,cy,settings);
     if(exact!==null&&!ignore&&tryOtherSlots&&!check.allowed){
      const used=infantrySlotsUsed(state.occupants.get(k)||[],check.onBridge);
      if(used.has(exact)){
       if(pass!==retry){retry.push(source);continue;}
       const alternate=[0,1,2].find(slot=>!used.has(slot));
       if(alternate!==undefined)check=placement(type,cx,cy,{...settings,slot:alternate});
      }
     }
     if(scope&&!inOperationRegion(source,scope,cx,cy)){
      filtered=true;check.allowed=false;check.reason='超出操作区域';
      for(const mark of check.cells)mark.allowed=false;
     }
     const presetOverlay=source.placed&&!source.named&&source.category==='OVERLAY';
     if((!overlay||presetOverlay)&&plan.placements.length+added>=maxPlacements){
      check.allowed=false;check.reason='超过模拟单位数量上限';for(const mark of check.cells)mark.allowed=false;
     }
     const index=overlay?overlayTypes.indexOf(type):-1;
     if(overlay&&(index<0||source.bridgeParts?.some(part=>!registered.has('OVERLAY/'+overlayTypes[part.index])))){
      check.allowed=false;check.reason='未支持的对象';for(const mark of check.cells)mark.allowed=false;
     }
     if(check.subcells&&infantryAim)check.subcells=check.subcells.slice(0,Math.max(0,maxPlacements-plan.placements.length-added));
     onCheck?.(cx,cy,check);
     for(const mark of check.cells){
      const pos=key(mark.x,mark.y)+(check.onBridge?'/deck':'');
      // A shared cell stays red if any of its occupants cannot be pasted.
      if(!marks.has(pos)||!mark.allowed)marks.set(pos,{...mark,onBridge:!!check.onBridge});
     }
     if(!check.allowed){skipped++;reason||=check.reason;continue;}
     if(overlay){
      const frame=source.frame??(source.ore?11:0);
      if(presetOverlay){
       added++;pieces.push({type,category:'OVERLAY',x:cx,y:cy,facing:64,onBridge:false,subcell:0,...(ignore?{ignoreObstacles:true}:{})});
      }
      for(const part of source.bridgeParts||[{dx:0,dy:0,index,frame}]){
       const px=cx+part.dx,py=cy+part.dy,p=key(px,py),c=state.cells.get(p);
       if(!presetOverlay)pieces.push({x:px,y:py,index:part.index,frame:part.frame});
       cells.set(p,{...c,overlay:part.index,overlayData:part.frame,overlayName:overlayTypes[part.index],bridge:/^LOBRD[GB]/.test(type)?{kind:'low'}:c.bridge});
      }
      if([24,25,237,238].includes(index)){
       const horizontal=index===25||index===238;
       for(let n=-1;n<=2;n++){const pos=key(cx-(horizontal?n:0),cy-(horizontal?0:n)),c=state.cells.get(pos);if(c)cells.set(pos,{...c,bridge:{kind:'high',owner:[cx,cy]}});}
      }
     }else{
      let slots=[check.subcell];
      if(source.category==='INFANTRY'&&!regionPaste){
       if(infantryAim)slots=check.subcells;
       else{
        const preferred=source.placed?source.subcell:infantrySlots.indexOf(num(source.fields?.[5]));
        const used=infantrySlotsUsed(state.occupants.get(k)||[],!!check.onBridge);
        if(preferred>=0&&(preferred<3||ignore)&&!used.has(preferred))slots=[preferred];
       }
      }
      added+=slots.length;
      const item={type,category:isRubble(source)?'RUBBLE':source.category,x:cx,y:cy,facing:source.facing??(num(source.fields?.[source.category==='INFANTRY'?7:5],64)&255),
       onBridge:!!check.onBridge};
      if(source.named||source.category==='TERRAIN'&&!source.placed&&registered.has('TERRAIN/'+type))item.named=true;
      else if(source.template||!source.placed&&(sections.includes(source.category)||source.category==='TERRAIN'))item.template=source.template||source.id;
      if(ignore)item.ignoreObstacles=true;
      const placed=slots.map(subcell=>({...item,subcell}));
      if(exact!==null)infantryPreview.set(source,placed[0]);
      pieces.push(...placed);
      for(const p of points({...source,x:cx,y:cy})){
       if(isRubble(source)){
        const index=overlayTypes.indexOf('RUBBLE_OVERLAY');
        if(index>=0)cells.set(p,{...state.cells.get(p),overlay:index,overlayName:'RUBBLE_OVERLAY',overlayData:0});
       }
       else occupants.set(p,[...(state.occupants.get(p)||[]),...placed.map(piece=>({...probe,...piece,placed:true}))]);
      }
     }
    }
    onStamp?.(anchor,infantryPreview);
   }
   return {allowed:pieces.length>0,reason,cells:[...marks.values()],filtered,pieces,skipped,infantryPreview};
  }
  function pasteObjects(clip,x,y,scope=null,ignore=false,infantryAim=null,tryOtherSlots=true){
   const check=pasteCheck(clip,x,y,scope,ignore,{infantryAim,tryOtherSlots});
   return applyPaste(check,ignore);
  }
  function applyPaste(check,ignore){
   if(!check.allowed)return false;
   return change(next=>{
    for(const p of check.pieces){
     if(p.index!==undefined)removeOverlay(next,key(p.x,p.y),ignore?[p.index,p.frame,true]:[p.index,p.frame]);
     else next.placements.push({...p,id:'sim-'+crypto.randomUUID()});
    }
   });
  }
  // A moved overlay can change the ground or remove a bridge deck beneath
  // another edit. Keep those pieces at their recorded positions on import.
  function preserveSupportedEdits(next,edited,destination=null){
   const points=new Set(),ids=new Set(edited.map(o=>o.id));
   for(const o of edited){
    if(o.category!=='OVERLAY')continue;
    const index=o.index??overlayTypes.indexOf(o.type);
    for(const cell of destination?[o,destination]:[o]){
     for(const [dx,dy] of o.footprint)points.add(key(cell.x+dx,cell.y+dy));
     if([24,25,237,238].includes(index)){
      const horizontal=index===25||index===238;
      for(let i=-1;i<=3;i++)points.add(key(cell.x-(horizontal?i:0),cell.y-(horizontal?0:i)));
     }
    }
   }
   const state=current(),affected=new Map();
   for(const p of points)for(const other of state.occupants.get(p)||[]){
    if(!ids.has(other.id)&&!other.ignoreObstacles&&(other.placed||moved(next.objects[other.id])))affected.set(other.id,other);
   }
   if(!affected.size)return;
   const after=current(next),keep=new Set();
   for(const other of affected.values()){
    const check=placement(other.type,other.x,other.y,{state:after,moving:other,existing:true,ignoreLand:other.placed,validating:true});
    if(check.allowed&&!!check.onBridge===!!other.onBridge)continue;
    if(other.placed)keep.add(other.id);
    else if(moved(next.objects[other.id]))next.objects[other.id]={...next.objects[other.id],ignoreObstacles:true};
   }
   if(keep.size)next.placements=next.placements.map(item=>keep.has(item.id)?{...item,ignoreObstacles:true}:item);
  }
  function moveObject(o,x,y,scope=null,ignoreObstacles=false,preferredId,aimSlot=null){
   if(!movable(o))return false;
   const sameCell=o.x===x&&o.y===y;
   if(sameCell&&(o.category!=='INFANTRY'||aimSlot===null))return false;
   if(o.packed){const active=overlayAt(o.x,o.y);if(!active?.packed||active.index!==o.index||active.frame!==o.frame)return false;}
   else if(!current().objects.includes(o))return false;
   const check=moveCheck(o,x,y,scope,ignoreObstacles,preferredId,aimSlot);if(check.filtered)scope.skipped=true;
   if(!check.allowed||sameCell&&check.subcell===infantrySlot(o))return false;
   const exact=o.category==='INFANTRY'?check.subcell:null;
   const forced=ignoreObstacles&&!directMoveCheck(o,x,y,scope,false,current(),null,exact).allowed;
   const moves=[{object:o,x,y,check},...(check.exchange||[])];
   return change(next=>{
    for(const {object} of moves)if(object.packed)clearPacked(next,object);
    for(const m of moves)writeMove(next,m.object,m.x,m.y,m.check,forced);
    if(!check.exchange)preserveSupportedEdits(next,[o],{x,y});
   });
  }
  function writeMove(next,o,x,y,check,forced){
   if(o.packed){
    for(const part of o.bridgeParts||[{dx:0,dy:0,index:o.index,frame:o.frame}])
     removeOverlay(next,key(x+part.dx,y+part.dy),forced?[part.index,part.frame,true]:[part.index,part.frame]);
    return;
   }
   const onBridge=!!check.onBridge;
   const slot=check.subcell;
    if(!o.placed&&isRubble(o)){
     removeSelected(next,[o]);
     next.placements.push({id:'sim-'+crypto.randomUUID(),type:o.type,category:'RUBBLE',x,y,onBridge:false,
      facing:num(o.fields?.[5])&255,subcell:0,template:o.id,...(forced?{ignoreObstacles:true}:{})});
    }else if(o.placed){
     const index=next.placements.findIndex(v=>v.id===o.id);
     const item={...next.placements[index],x,y,onBridge,...(o.category==='INFANTRY'?{subcell:slot}:{})};
     if(forced)item.ignoreObstacles=true;else delete item.ignoreObstacles;
     next.placements[index]=item;
    }else{
     const original=byId.get(o.id),back=x===original.x&&y===original.y;
     const subcell=check.mapSubcell;
     if(back&&!forced&&(o.category!=='INFANTRY'||subcell===num(original.fields[5]))&&(!isUnit(o)||onBridge===original.onBridge))delete next.objects[o.id];
     else next.objects[o.id]={x,y,onBridge,...(o.category==='INFANTRY'?{subcell}:{}),...(forced?{ignoreObstacles:true}:{})};
    }
  }
  function samePlan(a,b){
   const record=(x,y,equal=(a,b)=>a===b)=>{const keys=Object.keys(x);return keys.length===Object.keys(y).length&&keys.every(k=>own(y,k)&&equal(x[k],y[k]));};
   return a.schema===b.schema&&a.map.sha256===b.map.sha256&&a.map.version===b.map.version&&record(a.objects,b.objects,sameEdit)&&record(a.overlays,b.overlays,(x,y)=>x===y||x[0]===y[0]&&x[1]===y[1]&&x[2]===y[2])&&a.placements.length===b.placements.length&&a.placements.every((o,i)=>o===b.placements[i]||['id','type','category','x','y','facing','subcell','onBridge','ignoreObstacles','template','named'].every(k=>o[k]===b.placements[i][k]));
  }
  // Restore and demolition can change an entire foundation, a bridge strip
  // and objects occupying it together. Keep intersecting changes atomic.
  function restrictChanges(next,scope,restoreDependencies){
   const edits=[],at=new Map(),rejected=new Set(),queue=[];
   function edit(cells,revert,allowed=cells.every(scope.allows)){
    const i=edits.length;edits.push({cells,revert});
    for(const p of cells){let list=at.get(p);if(!list)at.set(p,list=[]);list.push(i);}
    if(!allowed){rejected.add(i);queue.push(i);}
   }
   function record(group,id,cells,allowed){
    edit(cells,()=>{if(own(plan[group],id))next[group][id]=plan[group][id];else delete next[group][id];},allowed);
   }
   for(const id of new Set([...Object.keys(plan.objects),...Object.keys(next.objects)])){
    if(sameEdit(plan.objects[id],next.objects[id]))continue;
    const obj=byId.get(id),before=movedEntry(obj,plan.objects[id]),after=movedEntry(obj,next.objects[id]);
    const cells=[...new Set([...points(before),...points(after)])];
    record('objects',id,cells,obj.category==='STRUCTURES'?inOperationRegion(before,scope)||inOperationRegion(after,scope):undefined);
   }
   for(const p of new Set([...Object.keys(plan.overlays),...Object.keys(next.overlays)])){
    const a=plan.overlays[p],b=next.overlays[p];
    if(a===b||a&&b&&a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2])continue;
    record('overlays',p,(activeBridges(current()).at.get(p)||bridgeAt.get(p))?.flatMap(segment=>segment.cells)||[p]);
   }
   const kept=new Set(next.placements.map(o=>o.id));
   for(const o of plan.placements)if(!kept.has(o.id)){
    const choice=definition(o);
    edit(points({...o,footprint:choice.footprint}),()=>kept.add(o.id),inOperationRegion(choice,scope,o.x,o.y));
   }
   if(!queue.length)return;
   scope.skipped=true;
   for(let i=0;restoreDependencies&&i<queue.length;i++)for(const p of edits[queue[i]].cells){
    for(const j of at.get(p)||[])if(!rejected.has(j)){rejected.add(j);queue.push(j);}
    at.delete(p);
   }
   for(const i of rejected)edits[i].revert();
   next.placements=plan.placements.filter(o=>kept.has(o.id));
  }
  function copyPlan(){return {...plan,map:{...plan.map},objects:{...plan.objects},overlays:{...plan.overlays},placements:plan.placements.slice()};}
  function change(fn,scope,restoreDependencies=false){
   // Editors replace map entries, overlay tuples and placement records rather
   // than mutating their contents. Copy the editable containers only; published
   // snapshots/history keep their original records and public reads still clone.
   const next=copyPlan();
   fn(next);if(scope)restrictChanges(next,scope,restoreDependencies);
   if(samePlan(plan,next))return false;if(!transaction){undo.push(plan);if(undo.length>100)undo.shift();redo=[];}plan=next;return true;
  }
  // One stroke owns one history entry. Terrain/bridge indexes are unchanged by
  // placement: update only the occupied footprint, never clone the map per tank.
  function beginPlacement(){
   if(transaction)throw Error('已有放置笔画');
   const state=current();transaction=plan;
   plan={...plan,objects:{...plan.objects},overlays:{...plan.overlays},placements:plan.placements.slice()};
   cachedPlan=plan;cachedState=state;
  }
  function useObjectStamp(type,options){
   // Copied simulated units retain the toolbar's normal unit-replacement behavior.
   return options.object&&!(isFormationUnit(options.object,type)&&['auto','only'].includes(options.replacement));
  }
  function placementCheck(type,x,y,options={}){
   if(useObjectStamp(type,options)){
    const o=options.object,check=pasteCheck({items:[o],x:o.x,y:o.y},x,y,options.scope,options.ignoreObstacles,{infantryAim:options.infantryAim});
    return {...check,onBridge:check.cells[0]?.onBridge,subcell:check.pieces[0]?.subcell,subcells:o.category==='INFANTRY'?check.pieces.map(p=>p.subcell):undefined};
   }
   const mode=options.replacement;
   if(!['auto','only'].includes(mode)||choiceMap.get(type)?.category!=='UNITS')return placement(type,x,y,options);
   const state=options.state||current(),units=(state.occupants.get(key(x,y))||[]).filter(isUnit);
   if(units.length)return {...placement(type,x,y,{...options,state,ignoreObstacles:true}),units};
   if(mode==='auto')return placement(type,x,y,options);
   const reason='此格没有可替换单位';
   return {allowed:false,cells:[{x,y,allowed:false,reason}],reason};
  }
  function addPlacedItem(item){
   const {type,x,y}=item;
   const entry=placedEntry(item);
   plan.placements.push(item);cachedState.objects.push(entry);
   if(entry.isRubble){coverRubble(cachedState.cells,entry);return;}
   if(entry.category==='OVERLAY'){
    const c=cachedState.cells.get(key(x,y));c.overlay=overlayTypes.indexOf(type);c.overlayName=type;c.overlayData=entry.ore?11:0;c.simulationOverlay=item.id;
    for(const [dx,dy] of [[0,0],[0,-1],[1,0],[0,1],[-1,0]]){
     const n=cachedState.cells.get(key(x+dx,y+dy));if(!n||!yes(cfgFor(n).WALL))continue;
     let mask=0;
     for(const [a,b,bit] of [[0,-1,1],[1,0,2],[0,1,4],[-1,0,8]])if(cachedState.cells.get(key(n.x+a,n.y+b))?.overlay===n.overlay)mask|=bit;
     n.overlayData=(n.overlayData&~15)|mask;
    }
    return;
   }
   if(entry.category==='TERRAIN'){const c=cachedState.cells.get(key(x,y));c.terrain=type;c.simulationTerrain=item.id;}
   for(const p of points(entry)){if(!cachedState.occupants.has(p))cachedState.occupants.set(p,[]);cachedState.occupants.get(p).push(entry);}
  }
  function appendPlacements(type,targets,options={},onCheck){
   if(!transaction)throw Error('尚未开始放置笔画');
   if(useObjectStamp(type,options)){
    const o=options.object,check=pasteCheck({items:[o],x:o.x,y:o.y},0,0,options.scope,options.ignoreObstacles,{anchors:targets,onCheck,infantryAim:options.infantryAim});
    if(check.filtered&&options.scope)options.scope.skipped=true;
    if(!check.allowed)return null;
    for(const piece of check.pieces){
     if(piece.index===undefined)addPlacedItem({...piece,id:'sim-'+crypto.randomUUID()});
     else removeOverlay(plan,key(piece.x,piece.y),options.ignoreObstacles?[piece.index,piece.frame,true]:[piece.index,piece.frame]);
    }
    if(check.pieces[0].index!==undefined){cachedPlan=null;cachedState=null;}
    else objectLookups.delete(cachedState);
    countCache.delete(plan);
    const {x,y}=check.pieces.at(-1);return {x,y};
   }
   const removed=new Set(),choice=choiceMap.get(type);
   let removedPlacements=0,last=null;
   for(const {x,y} of targets){
    const check=placementCheck(type,x,y,options);
    onCheck?.(x,y,check);
    if(!check.allowed)continue;
    if(!inOperationRegion(choice,options.scope,x,y)){options.scope.skipped=true;continue;}
    // Retain the identity and formation label of an already matching simulated unit.
    const keep=check.units?.find(o=>isFormationUnit(o,type));
    const victims=check.units?.filter(o=>o!==keep)||[];
    if(keep&&!victims.length)continue;
    const freed=victims.filter(o=>o.placed).length;
    if(!keep&&plan.placements.length-removedPlacements-freed>=maxPlacements)continue;
    for(const o of victims){removed.add(o.id);if(!o.placed)setEffect(plan,o.id,'delete');}
    if(victims.length){
     removedPlacements+=freed;
     const pos=key(x,y);cachedState.occupants.set(pos,cachedState.occupants.get(pos).filter(o=>!removed.has(o.id)));
    }
    if(!keep)addPlacedItem({id:'sim-'+crypto.randomUUID(),type,category:choice.category,x,y,facing:options.object?.facing??64,subcell:check.subcell,
     onBridge:!!check.onBridge,...(check.units||options.ignoreObstacles?{ignoreObstacles:true}:{})});
    last={x,y};
   }
   if(removed.size){
    cachedState.objects=cachedState.objects.filter(o=>!removed.has(o.id));
    if(removedPlacements)plan.placements=plan.placements.filter(o=>!removed.has(o.id));
    spatialPlan=null;
   }
   if(last){objectLookups.delete(cachedState);countCache.delete(plan);}
   return last;
  }
  function appendPlacement(type,x,y,options){return !!appendPlacements(type,[{x,y}],options);}
  function endPlacement(cancel=false){
   if(!transaction)return false;
   const before=transaction;transaction=null;
   if(cancel||samePlan(before,plan)){plan=before;cachedPlan=null;cachedState=null;return false;}
   undo.push(before);if(undo.length>100)undo.shift();redo=[];return true;
  }
  function beginPaint(mode=null){if(transaction)throw Error('已有放置笔画');protectedUnderlay=mode==='restore'?null:coveredUnits(current());transaction=plan;}
  function endPaint(){protectedUnderlay=null;if(!transaction)return false;const before=transaction;transaction=null;if(samePlan(before,plan))return false;undo.push(before);if(undo.length>100)undo.shift();redo=[];return true;}
  function brush(x,y,size=1,shape='square'){
   const points=[],radius=(size-1)/2,start=-Math.floor(radius);
   for(let i=0;i<size;i++)for(let j=0;j<size;j++){
    if(shape==='circle'&&(i-radius)**2+(j-radius)**2>(radius+.3)**2)continue;
    const p=key(x+start+i,y+start+j);
    if(baseline.has(p))points.push(p);
   }
   return points;
  }
  function removeOverlay(next,p,pair=[255,0]){const c=baseline.get(p);if(!c)return;if(c.overlay===pair[0]&&c.overlayData===pair[1]&&!pair[2])delete next.overlays[p];else next.overlays[p]=pair;}
  function editBridges(next,state,targets,restoring=false,canDamage,scope,erase=false){
   const {segments:bridges,at:bridgeAt}=restoring?originalBridges:activeBridges(state);
   if(![...targets].some(p=>bridgeAt.has(p)))return {fallen:new Set(),selected:[]};
   function run(segments,write){
    const copies=new Map(),cells={get(p){
     if(!copies.has(p)){const c=state.cells.get(p);copies.set(p,c?{...c}:undefined);}
     return copies.get(p);
    }};
    return bridgesAPI.edit(segments,cells,targets,write,restoring?baseline:false,canDamage,erase);
   }
   let segments=bridges;
   if(scope){
    segments=bridges.filter(b=>b.cells.every(scope.allows));
    if(segments.length!==bridges.length){
     const allowed=new Set(segments.map(b=>b.id));
     run(bridges,(p,pair)=>{const c=state.cells.get(p);
      if((c.overlay!==pair[0]||c.overlayData!==pair[1])&&bridgeAt.get(p)?.some(b=>!allowed.has(b.id)))scope.skipped=true;
     });
    }
   }
   return run(segments,(p,pair)=>removeOverlay(next,p,pair));
  }
  function coveredUnits(state){const rubble=new Set(),covered=new Set();for(const o of state.objects)if(isRubble(o))for(const p of points(o))rubble.add(p);for(const o of state.objects)if(isUnit(o))for(const p of points(o)){const cfg=cfgFor(state.cells.get(p));if(rubble.has(p)||yes(cfg.ISRUBBLE)||yes(cfg.TIBERIUM))covered.add(p);}return covered;}
  function protectionFor(state){if(protectedUnderlay)return protectedUnderlay;if(!transaction)return coveredUnits(state);return protectedUnderlay=coveredUnits(transaction===plan?state:current(transaction));}
  function destroy(next,area,mode,filter=null,scope=null,categories=null){
   if(categories?.size===0)return;
   const state=current(),targets=new Set(area),placed=new Set(),protectedCells=filter?new Set():protectionFor(state);
   for(const o of nearbyObjects(state,targets)){
    if(filter&&!filter(o)||categories&&!categories.has(filterCategory(o)))continue;
    if(o.immune&&!['delete','magnet'].includes(mode)||isRubble(o)&&mode==='normal')continue;
    const footprint=points(o);
    if(!footprint.some(p=>targets.has(p))||!isUnit(o)&&footprint.some(p=>protectedCells.has(p)))continue;
    if(o.placed)placed.add(o.id);
    else setEffect(next,o.id,mode==='magnet'?'magnet':mode==='delete'?'delete':mode==='normal'&&o.rubble&&!isRubble(o)?'rubble':'remove');
   }
   if(placed.size)next.placements=next.placements.filter(o=>!placed.has(o.id));
   if(filter)return;
   const lowerTargets=new Set([...targets].filter(p=>!protectedCells.has(p)));
   if(!categories||categories.has('bridges')){
    const canDamage=s=>!s.cells.some(p=>protectedCells.has(p))&&s.owners.every(p=>{
     const cfg=cfgFor(state.cells.get(p));return !yes(cfg.IMMUNE)&&num(cfg.STRENGTH,1)>0;
    });
    const {fallen}=editBridges(next,state,lowerTargets,false,canDamage,scope,mode==='chrono'||mode==='magnet');
    removeFallen(next,state,fallen);
   }
   for(const p of lowerTargets){if(activeBridges(state).at.has(p))continue;const c=state.cells.get(p);if(!c||c.simulationOverlay||c.overlay===255)continue;
    if(categories&&!categories.has(filterCategory({category:'OVERLAY',type:overlayTypes[c.overlay],index:c.overlay})))continue;
    const cfg=cfgFor(c);if((mode==='magnet'||!yes(cfg.IMMUNE))&&(yes(cfg.TIBERIUM)||yes(cfg.WALL)||['chrono','magnet'].includes(mode)&&yes(cfg.ISRUBBLE)||yes(cfg.LEGALTARGET)))removeOverlay(next,p);}

   wallConnections(next);
  }
  function wallConnections(next){} // Derived locally by current(); never rewrite unchanged source wall frames.
  function removeFallen(next,state,fallen){if(!fallen.size)return;const placed=new Set();for(const o of state.objects)if((o.onBridge||points(o).some(p=>state.cells.get(p)?.bridge?.kind==='low'||activeBridges(state).at.get(p)?.some(b=>b.kind==='low')))&&points(o).some(p=>fallen.has(p))&&!o.immune){if(o.placed)placed.add(o.id);else setEffect(next,o.id,'remove');}if(placed.size)next.placements=next.placements.filter(o=>!placed.has(o.id));}
  function restore(next,area,scope,categories){
   if(categories?.size===0)return;
   const targets=new Set(area),state=current(),active=activeBridges(state),visited=new Set();
   const allowBridges=!categories||categories.has('bridges');
   if(allowBridges)for(const p of targets)for(const span of active.at.get(p)||[]){
    if(visited.has(span))continue;
    visited.add(span);
    if(scope&&!span.cells.every(scope.allows)){scope.skipped=true;continue;}
    // Reverting any part of a newly placed or moved span reverts its owners
    // together. Independent overlays underneath a raised deck keep their edits.
    for(const q of span.owners){targets.add(q);delete next.overlays[q];}
   }
   if(allowBridges){
    const changed=editBridges(next,state,targets,true,undefined,scope);
    for(const p of changed.selected)targets.add(p);
   }
   // Restoring a footprint is atomic; include overlapping originals until stable.
   const relocated=new Map();for(const [id,edit] of Object.entries(next.objects))if(moved(edit)){const o=byId.get(id);for(const p of points(movedEntry(o,edit))){if(!relocated.has(p))relocated.set(p,[]);relocated.get(p).push(o);}}
   const queue=[...targets],seen=new Set();for(let i=0;i<queue.length;i++)for(const o of [...(originalAt.get(queue[i])||[]),...(relocated.get(queue[i])||[])]){if(seen.has(o))continue;seen.add(o);const edit=next.objects[o.id];
    if(categories&&!categories.has(effect(edit)==='rubble'?'rubble':filterCategory(o)))continue;
    delete next.objects[o.id];for(const p of [...points(o),...points(movedEntry(o,edit))])if(!targets.has(p)){targets.add(p);queue.push(p);}}
   next.placements=next.placements.filter(o=>{
    const entry=placedEntry(o);
    return categories&&!categories.has(filterCategory(entry))||!points(entry).some(p=>targets.has(p));
   });
   for(const p of targets){
    if(bridgeAt.has(p)||!next.overlays[p])continue;
    const indexes=[next.overlays[p][0],baseline.get(p)?.overlay].filter(i=>i!=null&&i!==255);
    if(!categories||indexes.every(index=>categories.has(filterCategory({type:overlayTypes[index],category:'OVERLAY',index}))))delete next.overlays[p];
   }
   // A filtered restore may retain a unit on a foundation that would reappear.
   // Validate before committing so that the remaining plan can still be imported.
   if(categories&&!samePlan(plan,next))normalized(next);
   wallConnections(next);
  }
  function quick(action,mode='normal',scope=null){return change(next=>{const all=[...baseline.keys()];if(action==='mine'){next.placements=next.placements.filter(o=>!definition(o).ore);const state=current(next);for(const[p,c]of state.cells)if(yes(cfgFor(c).TIBERIUM)){removeOverlay(next,p);c.overlay=255;c.overlayData=0;c.overlayName=null;}const ore=overlayTypes.findIndex(n=>/^(TIB|GOLD)\d+$/i.test(n));for(const o of state.objects)if(o.mine&&!o.isRubble)for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){if(!dx&&!dy)continue;const p=key(o.x+dx,o.y+dy),c=state.cells.get(p);if(ore>=0&&oreAllowed(c,state.occupants.get(p)||[]))removeOverlay(next,p,[ore,11]);}}
    else if(action==='walls'){
     const state=current(),destructible=cfg=>!yes(cfg.IMMUNE)&&num(cfg.STRENGTH,1)>0;
     next.placements=next.placements.filter(o=>{const cfg=source.rules[o.type]||{};return !['TERRAIN','OVERLAY'].includes(o.category)||!wallType(o.type,cfg)||!destructible(cfg);});
     for(const o of state.objects){
      if(o.placed||o.isRubble||o.immune)continue;
      if(o.wallOverlay?destructible(source.rules[o.wallOverlay]||{}):['TERRAIN','OVERLAY'].includes(o.category)&&wallType(o.type,source.rules[o.type]||{}))setEffect(next,o.id,'remove');
     }
     for(const [p,c]of state.cells){const cfg=cfgFor(c);if(wallType(overlayTypes[c.overlay],cfg)&&destructible(cfg))removeOverlay(next,p);}
    }
    else if(action==='bridges'){const state=current(),canDamage=s=>s.owners.every(p=>{const cfg=cfgFor(state.cells.get(p));return !yes(cfg.IMMUNE)&&num(cfg.STRENGTH,1)>0;}),targets=new Set(activeBridges(state).segments.filter(canDamage).flatMap(s=>s.cells));const {fallen}=editBridges(next,state,targets,false,canDamage,scope);removeFallen(next,state,fallen);}
    else if(action==='trees')destroy(next,all,mode,o=>o.tree);else if(action==='buildings')destroy(next,all,mode,o=>(o.category==='STRUCTURES'||mode==='chrono'&&o.category==='RUBBLE')&&!o.wallOverlay&&!o.initialRubble);else if(action==='units')destroy(next,all,'delete',o=>['UNITS','INFANTRY','AIRCRAFT'].includes(o.category));else throw Error('未知快捷操作');},scope);}
  function count(){const cached=countCache.get(plan);if(cached?.placements===plan.placements.length)return cached.value;const set=new Set(Object.keys(plan.overlays));for(const [id,edit] of Object.entries(plan.objects)){const o=byId.get(id);for(const p of points(o))set.add(p);if(moved(edit))for(const p of points(movedEntry(o,edit)))set.add(p);}for(const o of plan.placements)for(const p of points({...o,footprint:definition(o).footprint}))set.add(p);const value=set.size;countCache.set(plan,{placements:plan.placements.length,value});return value;}
  // Compare edits with the plan behind the displayed probability snapshot.
  // This is an edit footprint, not a bound on nearby-search dependencies.
  // Work scales with the delta, without rebuilding/copying the source map.
  function changesSince(value,after=plan,includeLighting=false){
   const before=value||empty(source),changed=new Set();
   function markBridge(c,index){
    if(![24,25,237,238].includes(index))return;
    const alongX=index===25||index===238;
    for(let n=-1;n<=3;n++){const p=key(c.x-(alongX?n:0),c.y-(alongX?0:n));if(baseline.has(p))changed.add(p);}
   }
   function addLight(o){
    const cfg=source.rules[o.type];
    if(o.category!=='STRUCTURES'||!parseFloat(cfg?.LIGHTINTENSITY))return;
    const distance=parseFloat(cfg.LIGHTVISIBILITY??5000)/256;
    if(!(distance>0))return;
    // Limit work to the map even when a mod specifies a very large light radius.
    if((2*distance+1)**2>baseline.size){
     for(const [p,c] of baseline)if(Math.hypot(c.x-o.x,c.y-o.y)<distance)changed.add(p);
    }else{
     const reach=Math.ceil(distance);
     for(let dx=-reach;dx<=reach;dx++)for(let dy=-reach;dy<=reach;dy++){
      const p=key(o.x+dx,o.y+dy);
      if(dx*dx+dy*dy<distance*distance&&baseline.has(p))changed.add(p);
     }
    }
   }
   const add=o=>{if(o){if(includeLighting)addLight(o);for(const p of points(o))if(baseline.has(p))changed.add(p);if(o.category==='OVERLAY'||o.wallOverlay)for(const[dx,dy]of [[0,-1],[1,0],[0,1],[-1,0]]){const p=key(o.x+dx,o.y+dy);if(baseline.has(p))changed.add(p);}}};
   for(const id of new Set([...Object.keys(before.objects),...Object.keys(after.objects)]))if(!sameEdit(before.objects[id],after.objects[id])){const o=byId.get(id);add(movedEntry(o,before.objects[id]));add(movedEntry(o,after.objects[id]));}
   for(const p of new Set([...Object.keys(before.overlays),...Object.keys(after.overlays)]))if(String(before.overlays[p])!==String(after.overlays[p])){changed.add(p);const c=baseline.get(p);markBridge(c,before.overlays[p]?.[0]??c.overlay);markBridge(c,after.overlays[p]?.[0]??c.overlay);for(const[dx,dy]of [[0,-1],[1,0],[0,1],[-1,0]]){const n=key(c.x+dx,c.y+dy);if(baseline.has(n))changed.add(n);}}
   const previous=new Map(before.placements.map(o=>[o.id,o]));
   for(const o of after.placements){const old=previous.get(o.id);if(!old||['type','x','y','facing','subcell','onBridge','regionColor','template','named','category','ignoreObstacles'].some(k=>old[k]!==o[k])){add({...o,footprint:definition(o).footprint});if(old)add({...old,footprint:definition(old).footprint});}previous.delete(o.id);}
   for(const o of previous.values())add({...o,footprint:definition(o).footprint});
   return changed;
  }
  // Only units named by the search are editable; other occupants sharing a
  // coordinate (including the other bridge level) keep their identities.
  function formationLayout(items,state=current()){
   const removed=new Set(items.map(o=>o.id)),occupants=new Map(state.occupants);
   for(const o of items){const p=key(o.x,o.y);occupants.set(p,(occupants.get(p)||[]).filter(other=>!removed.has(other.id)));}
   return {...state,occupants};
  }
  function adoptFormation(type,ids,existing=[],basePlan=plan){
   // A resumed search is scored against its original occupants. Rebuild its
   // winner from that same plan, including any map units kept at their start.
   const destinations=new Map(),next=clone(basePlan),removed=new Set(),movable=[];
   const priorAdditions=new Map();
   if(basePlan!==plan){
    const originalIds=new Set(basePlan.placements.map(o=>o.id));
    for(const o of plan.placements)if(isFormationUnit(o,type)&&!originalIds.has(o.id))priorAdditions.set(o.y*512+o.x,o);
   }
   for(const id of ids)destinations.set(id,(destinations.get(id)||0)+1);
   const baseState=current(basePlan),active=new Map(baseState.objects.map(o=>[o.id,o]));
   for(const item of existing){
    const o=active.get(item.id);
    if(!isFormationUnit(o,type)||o.type!==item.type||o.x!==item.x||o.y!==item.y)throw Error('放置条件已变化，请重新搜索。');
    const position=o.y*512+o.x,count=destinations.get(position);
    if(count){if(count===1)destinations.delete(position);else destinations.set(position,count-1);continue;}
    removed.add(o.id);movable.push(o);
   }
   next.placements=next.placements.filter(o=>!removed.has(o.id));
   const state=formationLayout(existing.filter(o=>removed.has(o.id)),baseState);
   for(const [id,count] of destinations){
    if(count!==1)throw Error('放置条件已变化，请重新搜索。');
    const x=id&511,y=id>>>9,check=placement(type,x,y,{state});
    if(!check.allowed)throw Error('放置条件已变化，请重新搜索。');
    const old=movable.pop()||priorAdditions.get(id);
    if(next.placements.length>=maxPlacements)throw Error('超过模拟单位数量上限');
    next.placements.push({id:old?.id||'sim-'+crypto.randomUUID(),type,category:'UNITS',x,y,facing:old?.facing??64,subcell:check.subcell,onBridge:!!check.onBridge});
   }
   return change(p=>Object.assign(p,next));
  }
  // A campaign range changes the eligible cells and report identity. Objects,
  // their stable IDs and the edit history belong to the whole scenario.
  function setRange(next){
   const map=empty(next).map;
   const rebind=value=>({...value,map});
   source=next;
   for(const cell of next.cells)baseline.set(key(cell.x,cell.y),cell);
   plan=rebind(plan);undo=undo.map(rebind);redo=redo.map(rebind);
   cachedPlan=cachedState=null;
  }
return {setRange,registered,templateObject:id=>byId.get(id),rubbleAt,deleteSelection,copySelection,pasteCheck,pasteObjects,movable,selectable,canSample,inOperationRegion,overlayAt,bridgeSegmentsAt,moveCheck,moveObject,sameFormationMobility,formationLayout,adoptFormation,get formationCapacity(){return maxPlacements-plan.placements.length;},get source(){return source;},originalObjects:original,choices,choice:type=>choiceMap.get(type),baseline,bridges,current,placement,placementCheck,brush,sample,sampleObject,normalized:value=>normalized(value),prepare:value=>normalized(value,true),changesSince,beginPaint,endPaint,beginPlacement,appendPlacement,endPlacement,appendPlacements,eachPlacement:fn=>plan.placements.forEach(fn),checkpoint:()=>clone({plan,undo,redo}),rollback:value=>{({plan,undo,redo}=clone(value));cachedPlan=null;cachedState=null;},get plan(){return clone(plan);},get count(){return count();},get canUndo(){return !!undo.length;},get canRedo(){return !!redo.length;},
   applyPaste,place:(type,x,y,options)=>{beginPlacement();appendPlacement(type,x,y,options);return endPlacement();},
   paint:(area,mode,scope,categories)=>change(p=>mode==='restore'?restore(p,area,scope,categories):destroy(p,area,mode,null,scope,categories),scope,mode==='restore'),quick,
   import:value=>{const next=normalized(value);return change(p=>{Object.assign(p,next);});},
   reset:scope=>change(p=>Object.assign(p,empty(source)),scope,true),
   clearRedo:()=>{redo=[];},
   undo:()=>{if(!undo.length)return false;redo.push(plan);plan=undo.pop();return true;},redo:()=>{if(!redo.length)return false;undo.push(plan);plan=redo.pop();return true;}
  };
 }
 function materialize(source,value,model=create(source)){const {plan,state}=model.prepare?model.prepare(value):((plan)=>({plan,state:model.current(plan)}))(model.normalized(value)),map=clone(source.map),rubble=new Set();
  const movedTerrain=new Map();
  for(const[id,edit]of Object.entries(plan.objects)){const slash=id.indexOf('/'),section=id.slice(0,slash),entry=id.slice(slash+1),mode=effect(edit);
   if(section==='TERRAIN'&&moved(edit)){
    if(!mode)movedTerrain.set(edit.y*1000+edit.x,map.TERRAIN[entry]);
    delete map.TERRAIN[entry];continue;
   }
   if(moved(edit)){const fields=map[section][entry].split(',');map[section][entry]=movedEntry({category:section,fields},edit).fields.join(',');if(!mode)continue;}if(mode==='rubble'){const f=map[section][entry].split(',');f[2]='0';map[section][entry]=f.join(',');rubble.add(id);}else delete map[section][entry];}
  for(const [position,type] of movedTerrain)map.TERRAIN[position]=type;
  const colors=new Map(value.placements.map(o=>[o.id,o.regionColor]));
  for(const o of plan.placements){if(o.category==='OVERLAY')continue;if(o.category==='TERRAIN'){(map.TERRAIN||={})[o.y*1000+o.x]=o.type;continue;}
   if(o.template){
    const src=model.templateObject(o.template),fields=movedEntry(src,{...o,subcell:infantrySlots[o.subcell]}).fields;
    if(o.category==='RUBBLE'){fields[2]='0';rubble.add('STRUCTURES/'+o.id);}
    (map[src.category]||={})[o.id]=fields.join(',');
    continue;
   }
   const color=colors.get(o.id);
   let house=o.named?'Neutral':'CRATE_ATLAS_SIMULATION';
   if((o.category==='STRUCTURES'||['E2','MTNK','HYD','YHVR'].includes(o.type))&&/^[0-9a-f]{6}$/.test(color)){
    house+='_'+color.toUpperCase();map[house]={COLOR:house};
    (map.COLORS||={})[house]='stripe-3-region-'+color;
   }
   const prefix=[house,o.type,'256',o.x,o.y];let f;
   if(o.category==='RUBBLE'){const f=[prefix[0],o.type,'0',o.x,o.y,0,'None',1,0,1,0,0,'None','None','None',0,0];(map.STRUCTURES||={})[o.id]=f.join(',');rubble.add('STRUCTURES/'+o.id);continue;}
   if(o.category==='STRUCTURES')f=[...prefix,o.facing,'None',1,0,1,0,0,'None','None','None',0,0];
   else if(o.category==='INFANTRY')f=[...prefix,infantrySlots[o.subcell],'Guard',o.facing,'None',0,-1,0,+o.onBridge];
   else f=[...prefix,o.facing,'Guard','None',0,-1,0,+o.onBridge,1,0];(map[o.category]||={})[o.id]=f.join(',');
  }map.CRATE_ATLAS_SIMULATION={COLOR:'CRATE_ATLAS_SIMULATION_COLOR'};map.COLORS={...map.COLORS,CRATE_ATLAS_SIMULATION_COLOR:'stripe-3-yellow-black-fixed'};
  return {map,cells:[...state.cells.values()],rubble,plan};
 }
 root.CrateSimulationModel={presetUnit,presetLabel,isRubble,isFormationUnit,create,empty,foundation,objects,catalog,infantryOffsets,infantryHitDistance,infantryAimSlot,infantrySlot,bridgeGroups:bridgesAPI.segments,materialize};if(typeof module!=='undefined')module.exports=root.CrateSimulationModel;
})(globalThis);
