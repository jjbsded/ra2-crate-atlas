/* Exact geometric finite retries for the demo static flat world. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const M=typeof module!=='undefined'?require('./model.js'):root.CrateModel;
 const I=typeof module!=='undefined'?require('./probability-index.js'):root.CrateProbabilityIndex;
 const FILTERS=['all','water','land'];
 const PALETTES=['multi','warm','cool'];
 const PALETTE_NAMES={multi:_t('多色'),warm:_t('暖色'),cool:_t('冷色')};
 const MAX_MULTIPLIER=(M.MAP.w+M.MAP.h-1)**2;
 const cache=new Map(),randomCache=new Map(),exactCache=new Map(),exactForCell=new WeakMap();
 globalThis.CrateCacheDebug?.track('prob.random',randomCache,8);
 globalThis.CrateCacheDebug?.track('prob.regular',cache,32);
 globalThis.CrateCacheDebug?.track('prob.exact',exactCache,32);
 const gcd=(a,b)=>b?gcd(b,a%b):a;
 function fraction(numerator,denominator){
  let a=numerator,b=denominator;while(b){const r=a%b;a=b;b=r;}
  return {numerator:String(numerator/a),denominator:String(denominator/a)};
 }
 function decimalFraction(value){
  const [mantissa,exponent='0']=String(value).toLowerCase().split('e'),parts=mantissa.split('.');
  let n=BigInt(parts.join('')),d=1n,scale=(parts[1]?.length||0)-Number(exponent);
  if(scale>=0)d=10n**BigInt(scale);else n*=10n**BigInt(-scale);
  return [n,d];
 }
 function exactWeights(N,S,limit){
  const key=`${N}/${S}/${limit}`;if(exactCache.has(key))return exactCache.get(key);
  const denominator=BigInt(N)**BigInt(limit),failureNumerator=BigInt(N-S)**BigInt(limit);
  // (N^L - F^L) / (N-F) is the integer geometric sum. Keep even tiny F^L/N^L.
  const perHitNumerator=S?(denominator-failureNumerator)/BigInt(S):0n;
  const value={denominator,perHitNumerator,failureNumerator,multiplierPerHit:perHitNumerator*BigInt(N),thresholds:new Map()};
  if(exactCache.size>=32){globalThis.CrateCacheDebug?.evict('prob.exact');exactCache.delete(exactCache.keys().next().value);}exactCache.set(key,value);return value;
 }
 function meetsThreshold(cell,minimum){
  if(minimum<=0)return true;
  const exact=exactForCell.get(cell);if(!exact)return cell.multiplier>=minimum;
  if(exact.multiplierNumerator!==undefined){
   if(!exact.thresholds.has(minimum)){
    const [n,d]=decimalFraction(minimum);
    if(exact.thresholds.size>=16)exact.thresholds.delete(exact.thresholds.keys().next().value);
    exact.thresholds.set(minimum,exact.multiplierNumerator*d>=n*exact.denominator);
   }
   return exact.thresholds.get(minimum);
  }
  if(!exact.multiplierPerHit)return false;
  if(!exact.thresholds.has(minimum)){
   const [n,d]=decimalFraction(minimum),a=n*exact.denominator,b=d*exact.multiplierPerHit;
   if(exact.thresholds.size>=16)exact.thresholds.delete(exact.thresholds.keys().next().value);
   exact.thresholds.set(minimum,(a+b-1n)/b);
  }
  return BigInt(cell.hits)>=exact.thresholds.get(minimum);
 }
 // JSON stores one shared denominator, not thousands of repeated digit strings.
 function exactFraction(result,key,kind='probability'){
  if(!['probability','multiplier','oneAttemptProbability'].includes(kind))throw Error(_t('无效概率字段'));
  const cell=result.cells[key];if(!cell)throw Error(_t('无效格子坐标'));
  if(result.frameDistribution){
   if(kind==='oneAttemptProbability')return fraction(BigInt(cell.originFrameHits),BigInt(result.sampleCount)*BigInt(result.frameDistribution.period));
   return fraction(BigInt(cell.exactNumerator)*(kind==='multiplier'?BigInt(result.sampleCount):1n),BigInt(result.exact.denominator));
  }
  const hits=BigInt(cell.hits);
  if(kind==='oneAttemptProbability')return fraction(hits,BigInt(result.sampleCount));
  return fraction(hits*BigInt(result.exact.perHitNumerator)*(kind==='multiplier'?BigInt(result.sampleCount):1n),BigInt(result.exact.denominator));
 }
 function compute(world,frame=600,limit=1000){
  if(!Number.isSafeInteger(frame)||frame<0||frame>999999999)throw Error(_t('无效逻辑帧'));
  if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error(_t('无效重试上限'));
  const signature=JSON.stringify([I.signature(world),frame,limit]);if(cache.has(signature))return cache.get(signature);
  const index=I.prepare(world),N=index.N,cells={};
  const {hits,origins,failures,successCount}=index.resolve(frame),exact=exactWeights(N,successCount,limit);
  index.cells.forEach((c,i)=>{const cell={...c,cell:[...c.cell],hits:hits[i]};cells[M.key(c.cell)]=cell;exactForCell.set(cell,exact);});
  const successPerAttempt=successCount/N,q=1-successPerAttempt;
  // Stable even when success is rare. A failed attempt leaves the map unchanged.
  const finalSuccess=successCount===0?0:successCount===N?1:-Math.expm1(limit*Math.log1p(-successPerAttempt));
  let maxMultiplier=0;
  for(const cell of Object.values(cells)){
   cell.oneAttemptProbability=cell.hits/N;
   cell.probability=successCount?cell.hits/successCount*finalSuccess:0;
   cell.multiplier=cell.probability*N;
   maxMultiplier=Math.max(maxMultiplier,cell.multiplier);
  }
  const result={model:'finite-retry-v2',worldId:world.id,frame,limit,sampleCount:N,baseline:1/N,successCount,failures,
   successPerAttempt,failedPerAttempt:q,finalSuccess,finalFailure:successCount?Math.pow(q,limit):1,maxMultiplier,
   method:'exhaustive-exact-rational',framePolicy:'fixed',
   exact:{representation:'shared-denominator',denominator:String(exact.denominator),perHitNumerator:String(exact.perHitNumerator),failureNumerator:String(exact.failureNumerator),
    probability:'cells[key].hits * perHitNumerator / denominator',multiplier:'cells[key].hits * perHitNumerator * sampleCount / denominator',finalFailure:'failureNumerator / denominator',
    note:'Decimal number fields are display approximations. These integer strings and hits define the exact finite-retry probabilities.'},
   scope:_t`全部 ${N} 个起点精确枚举；放箱前静态平地地图，固定逻辑帧；均匀独立起点模型；最多 ${limit} 轮；不是固定种子实机 RNG 分布`,cells,origins};
  if(cache.size>=32){globalThis.CrateCacheDebug?.evict('prob.regular');cache.delete(cache.keys().next().value);}cache.set(signature,result);return result;
 }
 function computeRandom(world,limit=1000){
  if(!Number.isSafeInteger(limit)||limit<1||limit>1000)throw Error(_t('无效重试上限'));
  const signature=JSON.stringify([I.signature(world),limit]);if(randomCache.has(signature))return randomCache.get(signature);
  const index=I.prepare(world),N=index.N;
  // Uniform over a complete joint residue cycle, not a finite arbitrary frame
  // interval and not independent candidate choices for each origin/attempt.
  const period=index.candidateCounts.reduce((p,n)=>p/gcd(p,n)*n,1);
  if(period>100000)throw Error(_t('该布局的联合帧周期过大；需要进一步优化精确平均，不能退化为随机抽样。'));
  const groups=new Map(),frameSummaries=[],originFrameHits=new Uint32Array(N);
  let totalSuccess=0,totalOverlay=0,totalNoCandidate=0;
  for(let frame=0;frame<period;frame++){
   const r=index.resolve(frame),S=r.successCount;
   if(!groups.has(S))groups.set(S,{frames:0,hits:new Uint32Array(N)});
   const group=groups.get(S);group.frames++;
   for(let i=0;i<N;i++){group.hits[i]+=r.hits[i];originFrameHits[i]+=r.hits[i];}
   totalSuccess+=S;totalOverlay+=r.failures.overlay;totalNoCandidate+=r.failures['no-candidate'];
   frameSummaries.push({residue:frame,successCount:S,failures:r.failures});
  }
  const denominator=BigInt(period)*BigInt(N)**BigInt(limit),numerators=Array(N).fill(0n),probabilities=new Float64Array(N);
  let failureNumerator=0n,finalFailure=0,finalSuccess=0;
  // Group frames by S: the finite-retry geometric sum depends on S, not on c.
  // Average AFTER the fixed-frame retry calculation. Averaging S first is wrong.
  for(const [S,group] of groups){
   const exact=exactWeights(N,S,limit),success=S===0?0:S===N?1:-Math.expm1(limit*Math.log1p(-S/N));
   failureNumerator+=BigInt(group.frames)*exact.failureNumerator;
   finalFailure+=group.frames/period*Math.pow((N-S)/N,limit);finalSuccess+=group.frames/period*success;
   for(let i=0;i<N;i++)if(group.hits[i]){
    numerators[i]+=BigInt(group.hits[i])*exact.perHitNumerator;
    probabilities[i]+=group.hits[i]/period/S*success;
   }
  }
  const cells={};let maxMultiplier=0;
  index.cells.forEach((source,i)=>{
   const cell={...source,cell:[...source.cell],hits:originFrameHits[i]/period,originFrameHits:originFrameHits[i],
    oneAttemptProbability:originFrameHits[i]/(period*N),probability:probabilities[i],multiplier:probabilities[i]*N,exactNumerator:String(numerators[i])};
   cells[M.key(cell.cell)]=cell;maxMultiplier=Math.max(maxMultiplier,cell.multiplier);
   exactForCell.set(cell,{denominator,multiplierNumerator:numerators[i]*BigInt(N),thresholds:new Map()});
  });
  const successCount=totalSuccess/period;
  const result={model:'finite-retry-v2',worldId:world.id,frame:null,framePolicy:'uniform-cycle',limit,sampleCount:N,baseline:1/N,
   successCount,successCountRange:[Math.min(...groups.keys()),Math.max(...groups.keys())],failures:{overlay:totalOverlay/period,'no-candidate':totalNoCandidate/period},
   successPerAttempt:totalSuccess/(period*N),failedPerAttempt:1-totalSuccess/(period*N),finalSuccess,finalFailure,maxMultiplier,
   method:'exhaustive-exact-rational-frame-average',
   frameDistribution:{type:'uniform-modulo-joint-period',period,candidateCounts:index.candidateCounts,weightPerResidue:{numerator:'1',denominator:String(period)},sharedWithinCall:true,frameSummaries},
   exact:{representation:'per-cell-numerators-shared-denominator',denominator:String(denominator),failureNumerator:String(failureNumerator),
    probability:'cells[key].exactNumerator / denominator',multiplier:'cells[key].exactNumerator * sampleCount / denominator',
    oneAttemptProbability:'cells[key].originFrameHits / (frameDistribution.period * sampleCount)',finalFailure:'failureNumerator / denominator',
    note:'Average fixed-frame finite-retry probabilities over all joint-period residues. Decimal fields, including hits and successCount, are display approximations / means.'},
   scope:_t`全部 ${N} 个起点 × ${period} 个等权帧余数精确平均；每次调用固定同一个帧至最多 ${limit} 轮结束；均匀独立起点、静态平地模型；不是实际游戏的时间或 PRNG 分布`,cells};
  if(randomCache.size>=8){globalThis.CrateCacheDebug?.evict('prob.random');randomCache.delete(randomCache.keys().next().value);}randomCache.set(signature,result);return result;
 }
 function decorate(trace,{retryOrigin}={}){
  if(trace.probability)return trace;
  const probability=computeRandom(trace.world);
  const failed=trace.steps.at(-1);
  if(failed?.phase==='exhausted'&&trace.initial){
   const next=retryOrigin??M.randomOrigin();
   if(!Array.isArray(next)||next.length!==2||next.some(v=>!Number.isInteger(v)||v<1||v>13))throw Error(_t('重抽起点必须是 1～13 的整数坐标。'));
   const limit=probability.limit;
   trace.retryOrigin=[...next];
   trace.duration+=6-failed.duration;
   Object.assign(failed,{
    phase:'retry',attempt:2,previousOrigin:trace.initial,origin:trace.retryOrigin,
    failedCell:trace.steps.findLast(step=>step.phase==='put')?.selected,
    title:_t('本轮失败，重新抽取起点'),
    text:_t`仅自然刷新会重抽。单次生成总计至多 ${limit} 轮，包含首次尝试和最多 ${limit-1} 次重抽。`,
    duration:6,end:trace.duration
   });
  }
  trace.probability=probability;
  const duration=10,start=trace.duration;
  trace.steps.push({i:trace.steps.length,phase:'heatmap',title:_t('概率总览'),
   text:_t('1× = 仅直接抽中、无邻格转入的基准格。枚举起点并对随机帧精确平均，按统一基准显示倍率。'),
   candidates:[],visits:[],start,end:start+duration,duration});
  trace.duration+=duration;return trace;
 }
 // LandType 2 is Water and 6 is Beach. Beach is the amphibious-only
 // surface. Synthetic off-map Buff cells have no land type.
 function matchesSurface(land,filter){
  if(filter==='water')return land===2;
  if(filter==='land')return Number.isInteger(land)&&land>=0&&land!==2&&land!==6;
  return true;
 }
 function matches(cell,filter){return filter==='all'||cell.inside&&(filter==='water'?cell.land==='Water':cell.land!=='Water');}
 function alpha(cell,options={}){
  const {enabled,opacity,filter,minMultiplier}=settings(options);
  if(!enabled||cell.multiplier<=0||!matches(cell,filter)||!meetsThreshold(cell,minMultiplier))return 0;
  return opacity;
 }
 const stops=[[0,[24,34,46]],[1,[44,119,167]],[2,[39,190,198]],[4,[116,211,151]],[8,[242,213,105]],[16,[247,145,79]],[32,[231,76,100]],[169,[217,119,237]]];
 const paletteDefaults=Object.freeze({warmStart:'#fff080',warmMax:'#ff2e1f',coolStart:'#ebf9ff',coolMax:'#1499ff',opacityZero:.6,opacityStart:.3,opacity50:.5,opacity75:.6,opacityMax:.9,baselineFactor:1,labelMinRatio:.3,labelBase:'#fef371',labelMix:.5,labelStrokeRatio:.35});
 let paletteConfig={...paletteDefaults};
 const rgbCache=new Map(),validHex=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
 globalThis.CrateCacheDebug?.track('prob.rgb',rgbCache,256);
 const paletteNumber=(configuration,key)=>{const value=configuration?.[key];return typeof value==='number'&&Number.isFinite(value)&&(key==='labelMix'||value>=0)?value:paletteDefaults[key];};
 function rgb(value){if(!rgbCache.has(value)){rgbCache.set(value,value.slice(1).match(/../g).map(v=>parseInt(v,16)));if(rgbCache.size>256){globalThis.CrateCacheDebug?.evict('prob.rgb');rgbCache.delete(rgbCache.keys().next().value);}}return rgbCache.get(value);}
 function configurePalette(value){let changed=false;for(const key of Object.keys(paletteDefaults)){
  const raw=value?.[key],next=typeof paletteDefaults[key]==='number'?typeof raw==='number'&&Number.isFinite(raw)&&(key==='labelMix'||raw>=0)?raw:undefined:validHex(raw)?raw.toLowerCase():undefined;
  if(next!==undefined&&paletteConfig[key]!==next){paletteConfig[key]=next;changed=true;}
 }return changed;}
 const paletteSettings=()=>({...paletteConfig});
 const rangePosition=(value,maximum)=>value<=1||maximum<=1?0:Math.max(0,Math.min(1,Math.log(value)/Math.log(maximum)));
 const opacityCurves=new Map();
 globalThis.CrateCacheDebug?.track('prob.alpha',opacityCurves,32);
 function opacityCurve(maximum,configuration=paletteConfig){
  maximum=Number.isFinite(maximum)?Math.max(0,maximum):0;
  const values=['opacityZero','opacityStart','opacity50','opacity75','opacityMax'].map(key=>paletteNumber(configuration,key));
  const key=maximum+'|'+values.join(',')+'|'+!!configuration?.difference;if(opacityCurves.has(key))return opacityCurves.get(key);
  const points=[[0,values[0]],[1,values[1]]];
  for(const [x,y]of [[maximum*.5,values[2]],[maximum*.75,values[3]],[maximum,values[4]]])if(!points.some(p=>Math.abs(p[0]-x)<=1e-10*Math.max(1,x)))points.push([x,y]);
  points.sort((a,b)=>a[0]-b[0]);for(const point of points)Object.freeze(point);Object.freeze(points);
  const slopes=points.slice(1).map((p,i)=>(p[1]-points[i][1])/(p[0]-points[i][0]));
  const curve=value=>{if(configuration?.difference)value=Math.abs(value);if(!(value>0))return points[0][1];for(let i=1;i<points.length;i++)if(value<=points[i][0])return Math.max(0,points[i-1][1]+(value-points[i-1][0])*slopes[i-1]);return points.at(-1)[1];};curve.points=points;
  if(opacityCurves.size>=32){globalThis.CrateCacheDebug?.evict('prob.alpha');opacityCurves.delete(opacityCurves.keys().next().value);}opacityCurves.set(key,curve);return curve;
 }
 const paletteOpacity=(value,maximum,configuration=paletteConfig)=>opacityCurve(maximum,configuration)(value);
 function labelSize(scale,base=12,configuration=paletteConfig){return Math.max(base,30*scale*paletteNumber(configuration,'labelMinRatio'));}
 function labelStrokeWidth(size,configuration=paletteConfig){return Math.max(3,size*paletteNumber(configuration,'labelStrokeRatio'));}
 function heatStyle(configuration=paletteConfig){const {labelMinRatio,labelBase,labelMix,labelStrokeRatio,...heat}=configuration;return heat;}
 function color(value,palette='multi',maximum=MAX_MULTIPLIER,configuration=paletteConfig){
  if(configuration?.difference){
   if(palette==='warm'||palette==='cool'){if(value<0)palette=palette==='warm'?'cool':'warm';value=Math.abs(value);}
   else{const t=maximum>0?Math.sign(value)*Math.min(1,Math.log1p(Math.abs(value))/Math.log1p(maximum)):0;value=Math.expm1(Math.log1p(stops.at(-1)[0])*(.5+.5*t));}
  }
  if(palette==='warm'||palette==='cool'){
   const pick=suffix=>{const key=palette+suffix;return rgb(validHex(configuration?.[key])?configuration[key]:paletteDefaults[key]);};
   const start=pick('Start'),end=pick('Max'),t=value<=1?Math.max(0,value):rangePosition(value,maximum);
   const a=value<=1?[54,211,125]:start,b=value<=1?start:end;
   return '#'+a.map((v,k)=>Math.round(v+(b[k]-v)*t).toString(16).padStart(2,'0')).join('');
  }
  const ramp=stops,position=value;
  let i=1;while(i<ramp.length-1&&position>ramp[i][0])i++;
  const [lo,a]=ramp[i-1],[hi,b]=ramp[i],fraction=(Math.log1p(position)-Math.log1p(lo))/(Math.log1p(hi)-Math.log1p(lo));
  const t=Math.max(0,Math.min(1,fraction));
  return '#'+a.map((v,k)=>Math.round(v+(b[k]-v)*t).toString(16).padStart(2,'0')).join('');
 }
 function labelColor(value,palette,maximum,enabled=true,configuration=paletteConfig){
  const base=validHex(configuration?.labelBase)?configuration.labelBase.toLowerCase():paletteDefaults.labelBase;
  if(!enabled)return base;
  const mix=paletteNumber(configuration,'labelMix');
  if(!mix)return base;const target=color(value,palette,maximum,configuration);if(mix===1)return target;
  const a=rgb(base),b=rgb(target);return '#'+a.map((v,k)=>Math.round(Math.max(0,Math.min(255,v+(b[k]-v)*mix))).toString(16).padStart(2,'0')).join('');
 }
 function legend(palette,maximum){return palette==='multi'?stops.map(s=>s[0]):Array.from({length:8},(_,i)=>Math.expm1(Math.log1p(Math.max(0,maximum))*i/7));}
 function legendValue(position,maximum,difference=false){return difference?Math.sign(position-.5)*Math.expm1(Math.log1p(maximum)*Math.abs(2*position-1)):Math.expm1(Math.log1p(maximum)*position);}
 const format=value=>value===0?'0':value>=10?value.toFixed(1):value.toFixed(2).replace(/\.?0+$/,'');
 function settings(value={}){return {enabled:value.enabled!==false,showBaselineValues:value.showBaselineValues===true,showBlocked:value.showBlocked!==false,opacity:typeof value.opacity==='number'&&Number.isFinite(value.opacity)?Math.max(0,Math.min(1,value.opacity)):.55,filter:FILTERS.includes(value.filter)?value.filter:'all',palette:PALETTES.includes(value.palette)?value.palette:'warm',minMultiplier:typeof value.minMultiplier==='number'&&Number.isFinite(value.minMultiplier)?Math.max(0,Math.min(MAX_MULTIPLIER,value.minMultiplier)):0};}
 function clearCache(){cache.clear();randomCache.clear();I.clearCache();}
 const api={compute,computeRandom,decorate,exactFraction,meetsThreshold,clearCache,matches,matchesSurface,alpha,color,labelColor,paletteDefaults,paletteSettings,configurePalette,paletteOpacity,opacityCurve,labelSize,labelStrokeWidth,heatStyle,legend,legendValue,format,settings,FILTERS,PALETTES,PALETTE_NAMES,MAX_MULTIPLIER};
 if(typeof module!=='undefined')module.exports=api;root.CrateProbability=api;
})(typeof globalThis!=='undefined'?globalThis:this);
