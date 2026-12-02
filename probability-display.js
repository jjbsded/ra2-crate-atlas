/* Display exact final probabilities against the direct-only final reference. */
(function(root){
 'use strict';
 const cache=new WeakMap(),weighted=new WeakMap();
 const percentFormatter=new Intl.NumberFormat('zh-CN',{minimumSignificantDigits:2,maximumSignificantDigits:2,useGrouping:false});
 const percent=value=>value===0?'0%':percentFormatter.format(value*100)+'%';
 const round=value=>{const n=Math.abs(value)*10;return Math.sign(value)*Math.floor(n+.5+Number.EPSILON*Math.max(1,n)*2)/10||0;};
 const finite=root.CrateFiniteRetry||(typeof require==='function'?require('./finite-retry.js'):null);
 const ratio=(n,d)=>d?Number(finite?.divide?finite.divide(n*10000000000000000n,d):n*10000000000000000n/d)/1e16:0;
 // The WeakMap owns live cells. These optional cross-cell lookups can be
 // discarded without invalidating a published view. Large retry numerators
 // can be thousands of digits long, so allow fewer of them in that case.
 function memoLimit(digits){return Math.min(4096,Math.max(1,Math.floor(4194304/(128+digits/2))));}
 function memoSet(map,key,value,limit){if(map.size>=limit){globalThis.CrateCacheDebug?.evict('prob.display',null,map.size);map.clear();}map.set(key,value);}
 function fraction(n,d){
  if(!d)return {numerator:'0',denominator:'1'};
  let a=n,b=d;while(b){const r=a%b;a=b;b=r;}return{numerator:String(n/a),denominator:String(d/a)};
 }
 function lazyFraction(n,d){let value;return()=>value||=(fraction(n,d));}
 // Input/output are opacity (alpha), while the user control is transparency.
 function alpha(opacity,isBaseline,baselineFactor=.5){
  const a=Math.max(0,Math.min(1,opacity));if(!isBaseline)return a;
  const factor=Number.isFinite(baselineFactor)&&baselineFactor>=0?baselineFactor:.5;
  if(factor===0)return 0;if(factor===1)return a;
  return factor===.5?1-Math.sqrt(1-a):1-Math.pow(1-a,factor);
 }
 function* makeSteps(cells,numerator,denominator,baselineNumerator,reuse=null,maximum=0,limit=memoLimit(String(denominator).length)){
  const entries=reuse?._entries||new WeakMap(),shared=reuse?._shared||new Map();let maxMultiplier=maximum;
  globalThis.CrateCacheDebug?.track('prob.display',shared,limit);
  let count=0;
  for(const c of cells){let v=entries.get(c);if(!v){const n=numerator(c);v=shared.get(n);if(!v){v={numerator:n,multiplier:ratio(n,baselineNumerator),isBaseline:baselineNumerator>0n&&n===baselineNumerator};memoSet(shared,n,v,limit);}entries.set(c,v);}maxMultiplier=Math.max(maxMultiplier,v.multiplier);if(++count%128===0)yield;}
  const outside={numerator:0n,multiplier:0,isBaseline:false};
  const get=c=>c?.virtual?outside:entries.get(c);
  const meetsThreshold=(c,minimum)=>minimum<=0||round(get(c).multiplier)>=minimum;
  const cellAlpha=(c,options={})=>options.enabled===false||!get(c).numerator&&!options.includeZero||!meetsThreshold(c,options.minMultiplier||0)?0:options.opaque?1:alpha(options.opacity??.55,get(c).isBaseline,options.baselineFactor);
  const showLabel=(c,includeBaseline=false,includeZero=false)=>(includeZero||get(c).numerator>0n)&&(!get(c).isBaseline||includeBaseline);
  const metadata={mode:'relative-to-direct-only-final-probability',multiplierBasis:'relative',baselineProbability:reuse?.metadata.baselineProbability??ratio(baselineNumerator,denominator),baselineNumerator:reuse?.metadata.baselineNumerator||String(baselineNumerator),maxMultiplier,formula:'relativeMultiplier = finalProbability / baselineProbability; equivalently exactCellNumerator / baselineNumerator',rawMultiplier:'Existing multiplier fields retain N * finalProbability for compatibility.'};
  // Reducing a many-thousand-digit fraction is an export operation. Rendering
  // and edits only need its numeric baseline; keep the exact metadata lazy.
  const baselineFraction=reuse?._baselineFraction||lazyFraction(baselineNumerator,denominator);
  Object.defineProperty(metadata,'baseline',{enumerable:true,configurable:true,get:baselineFraction});
  return{format:value=>round(value).toFixed(1),_baselineFraction:baselineFraction,_entries:entries,_shared:shared,get,meetsThreshold,cellAlpha,showLabel,maxMultiplier,baselineNumerator,baselineProbability:metadata.baselineProbability,metadata,
   exactFraction:c=>fraction(get(c).numerator,baselineNumerator),
   exportCell:c=>({relativeMultiplier:get(c).multiplier,displayMultiplier:get(c).multiplier,isBaseline:get(c).isBaseline})};
 }
 function drain(work){let step;do{step=work.next();}while(!step.done);return step.value;}
 const make=(...args)=>drain(makeSteps(...args));
 function* mapSteps(data,previous=null,changed=null,maximumNumerator=null){
  if(data.metadata?.previewOnly)return {get:()=>({multiplier:null,isBaseline:false}),meetsThreshold:()=>false,
   cellAlpha:()=>0,showLabel:()=>false,maxMultiplier:0,baselineProbability:0,metadata:{mode:'uncomputed'},
   exportCell:()=>({relativeMultiplier:null,isBaseline:false})};
  if(cache.has(data))return cache.get(data);
  const e=data.probability.exact,old=previous?._exact;
  const compatible=old&&(old===e||old.denominator===e.denominator&&old.coefficients.length===e.coefficients.length&&old.coefficients.every((c,i)=>c.n===e.coefficients[i].n&&c.r===e.coefficients[i].r&&c.numerator===e.coefficients[i].numerator));
  const prepared=weighted.get(data.probability);
  const coeff=compatible?previous._coeff:prepared?.coeff||e.coefficients.map(c=>BigInt(c.numerator));
  // Shared coefficients and baseline reduction are unchanged for local edits
  // using fixed candidate coefficients. Reuse these and unchanged cells.
  const n=e.coefficients[0]?.n;
  const baseline=compatible?previous.baselineNumerator:e.coefficients.reduce((sum,c,i)=>sum+(c.n===n?coeff[i]:0n),0n);
  const denominator=compatible?previous._denominator:prepared?.denominator||BigInt(e.denominator);
  const limit=memoLimit(e.denominator.length||String(e.denominator).length);
  const numerators=compatible?previous._numerators:prepared?.numerators||new Map();
  globalThis.CrateCacheDebug?.track('prob.display',numerators,limit);
  const local=compatible&&maximumNumerator!=null&&changed;
  const max=local?ratio(BigInt(maximumNumerator),baseline):0;
  const v=yield* makeSteps(local||data.cells,c=>{
   const key=JSON.stringify(c.terms);
   if(numerators.has(key))return numerators.get(key);
   const n=c.terms.reduce((sum,[i,count])=>sum+coeff[i]*BigInt(count),0n);
   memoSet(numerators,key,n,limit);return n;
  },denominator,baseline,compatible?previous:null,max,limit);
  v._exact=e;v._numerators=numerators;v._coeff=coeff;v._denominator=denominator;
  cache.set(data,v);return v;
 }
 const map=(...args)=>drain(mapSteps(...args));
 async function mapAsync(data,options={}){return cooperative(mapSteps(data,options.previous,options.changed,options.maximumNumerator),options);}
 function* reweightSteps(cells,probability){
  const F=root.CrateFiniteRetry||(typeof require==='function'?require('./finite-retry.js'):null),coeff=probability.exact.coefficients.map(c=>BigInt(c.numerator)),denominator=BigInt(probability.exact.denominator),N=BigInt(probability.sampleCount),shared=new Map(),numerators=new Map();
  const limit=memoLimit(String(probability.exact.denominator).length),result=[];let count=0;
  globalThis.CrateCacheDebug?.track('prob.display',shared,limit);globalThis.CrateCacheDebug?.track('prob.display',numerators,limit);
  for(const c of cells){const key=JSON.stringify(c.terms);let value=shared.get(key);if(!value){const numerator=c.terms.reduce((sum,[i,count])=>sum+coeff[i]*BigInt(count),0n);memoSet(numerators,key,numerator,limit);value={probability:F.ratio(numerator,denominator),multiplier:F.ratio(numerator*N,denominator)};memoSet(shared,key,value,limit);}result.push(c.probability===value.probability&&c.multiplier===value.multiplier?c:{...c,...value});if(++count%128===0)yield;}
  weighted.set(probability,{coeff,denominator,numerators});return result;
 }
 function reweight(cells,probability){const work=reweightSteps(cells,probability);let step;do{step=work.next();}while(!step.done);return step.value;}
 async function cooperative(work,{valid=()=>true,yieldToUI=()=>root.scheduler?.yield?root.scheduler.yield():root.scheduler?.postTask?root.scheduler.postTask(()=>{}):new Promise(r=>root.setTimeout(r,0)),now=()=>root.performance.now()}={}){
  let step;
  try{while(valid()){const start=now();do{step=work.next();if(step.done)return valid()?step.value:null;}while(now()-start<3);await yieldToUI();}return null;}
  finally{work.return();}
 }
 const reweightAsync=(cells,probability,options)=>cooperative(reweightSteps(cells,probability),options);
 // Retain the exact probability numerator where the common denominator already
 // contains the draw count. Other representations use the equivalent Np fraction.
 const absoluteMaps=new WeakMap();
 function absolute(data,relative){
  if(!data||data.metadata?.previewOnly)return relative;
  if(absoluteMaps.has(relative))return absoluteMaps.get(relative);
  const N=BigInt(data.probability.sampleCount),d=relative._denominator,divisible=d%N===0n;
  const base=divisible?d/N:d,factor=divisible?1n:N,entries=new WeakMap();
  const open=finite.ratio(relative.baselineNumerator*N,d);
  function get(c){
   const old=relative.get(c);let v=entries.get(old);
   if(!v){const numerator=old.numerator*factor;v={numerator,multiplier:finite.ratio(numerator,base),isBaseline:old.isBaseline};entries.set(old,v);}
   return v;
  }
  const view={...relative,get,baselineNumerator:base,baselineProbability:1/Number(N),baseMultiplier:open,
   maxMultiplier:relative.maxMultiplier*open,
   metadata:{mode:'absolute-to-first-draw',multiplierBasis:'absolute',baseline:{numerator:'1',denominator:String(N)},baselineNumerator:String(base),baselineProbability:1/Number(N),baseMultiplier:open,maxMultiplier:relative.maxMultiplier*open,formula:'absoluteMultiplier = finalProbability * sampleCount'},
   meetsThreshold:(c,min)=>!(min>0)||round(get(c).multiplier)>=min,
   cellAlpha:(c,o={})=>o.minMultiplier>0&&round(get(c).multiplier)<o.minMultiplier?0:relative.cellAlpha(c,{...o,minMultiplier:0}),
   relativeFraction:c=>relative.exactFraction(c),exactFraction:c=>fraction(get(c).numerator,base),
   exportCell:c=>({...relative.exportCell(c),displayMultiplier:get(c).multiplier})};
  if(!divisible){view._denominator=d*N;view.probabilityNumerator=c=>relative.get(c).numerator;view.probabilityDenominator=d;}
  absoluteMaps.set(relative,view);return view;
 }
 function demo(result){
  if(cache.has(result))return cache.get(result);
  const e=result.exact,N=BigInt(result.sampleCount),L=BigInt(result.limit),base=N**L;
  const weight=S=>S?(base-(N-BigInt(S))**L)/BigInt(S):L*(N**(L-1n));
  const baseline=result.frameDistribution?result.frameDistribution.frameSummaries.reduce((sum,f)=>sum+weight(f.successCount),0n):BigInt(e.perHitNumerator);
  const v=make(Object.values(result.cells),c=>result.frameDistribution?BigInt(c.exactNumerator):BigInt(c.hits)*BigInt(e.perHitNumerator),BigInt(e.denominator),baseline);
  cache.set(result,v);return v;
 }
 const api={map,absolute,mapAsync,reweight,reweightAsync,demo,alpha,ratio,percent,round};if(typeof module!=='undefined')module.exports=api;root.CrateProbabilityDisplay=api;
})(typeof globalThis!=='undefined'?globalThis:this);
