/* Independent one-unit counterfactuals. Re-search only origins that actually
 * inspected the removed candidate, including non-primary inspected cells.
 * Finite retries use the same residue histograms, evaluated numerically only
 * at the final display boundary. No simulation plans or map results mutate. */
(function(root){
 'use strict';
 const F=root.CrateFiniteRetry||(typeof require==='function'?require('./finite-retry.js'):null),SIZE=512,AREA=SIZE*SIZE;
 const reference=root.CrateBuffReference||(typeof require==='function'?require('./buff-reference.js'):null);
 const fastWeights=root.CrateBuffWeightKernel||(typeof require==='function'?require('./buff-weight-kernel.js'):null);
 // A radius change reuses these kernels. Bound by bytes and retain hot entries,
 // rather than discarding reusable work after an arbitrary 256 signatures.
 const kernelBudget=Math.min(64,(Number(root.navigator?.deviceMemory)||8)*8)*1024*1024;
 const add=(m,k,n)=>{const value=(m.get(k)||0)+n;if(value)m.set(k,value);else m.delete(k);};
 function search(grid,x,y,maximum,blocked=-1,firstRadius=0){const raw=[],movement=grid[y*SIZE+x]&8?2:1;let primary=0,radius=0;
  const consider=(x,y)=>{if(x<0||y<0||x>=SIZE||y>=SIZE||raw.length===24)return;const id=y*SIZE+x;if(id!==blocked&&(grid[id]&movement)){raw.push(id);if(grid[id]&4)primary++;}};
  for(let r=firstRadius;r<Math.min(maximum+1,32);r++){radius=r;for(let d=-r;d<=r&&raw.length<24;d++){consider(x+d,y-r);consider(x+d,y+r);}for(let d=1-r;d<r&&raw.length<24;d++){consider(x-r,y+d);consider(x+r,y+d);}if(raw.length===24||primary)break;}
  return {raw,picks:primary?raw.filter(id=>grid[id]&4):raw,radius};
 }
 // F.signature's exact integer decomposition, with small local counts kept as
 // safe JS integers. Equivalent candidate lengths cancel before any kernel.
 function signature(delta){const combined=new Map(),rows=new Map();for(const[pair,n]of delta){const d=Math.floor(pair/32),r=pair%32;if(!rows.has(d))rows.set(d,Array(d).fill(0));rows.get(d)[r]=n;}
  for(const[n,row]of rows){const parts=new Map();for(let d=1;d<=n;d++){if(n%d)continue;const value=Array(d).fill(0);for(let r=0;r<d;r++){for(let i=r;i<n;i+=d)value[r]+=row[i];value[r]*=F.PERIOD/(n/d);}for(const[e,part]of parts)if(d%e===0)for(let r=0;r<d;r++)value[r]-=part[r%e];parts.set(d,value);if(!combined.has(d))combined.set(d,Array(d).fill(0));const out=combined.get(d);for(let r=0;r<d;r++)out[r]+=value[r];}}
  return JSON.stringify([...combined].sort((a,b)=>a[0]-b[0]).filter(([,v])=>v.some(Boolean)));
 }
 function weights(terminal,N,limit,accelerate=true,absolute=false){
  const accelerated=accelerate&&fastWeights?.calculate(terminal,N,limit,absolute);if(accelerated)return accelerated;
  const rows=new Map(Array.from({length:24},(_,i)=>[i+1,Array.from({length:i+1},(_,r)=>terminal.get((i+1)*32+r)||0)])),hist=F.integrate(rows,[...rows.keys()],()=>{}),geometric=new Map();
  const weight=t=>{if(!geometric.has(t))geometric.set(t,t?-Math.expm1(limit*Math.log1p(-t/N))/t:limit/N);return geometric.get(t);};
  let baseline=0;for(const[t,n]of hist.overall)baseline+=n*weight(t);const out=new Float64Array(800);
  for(const[pair,terms]of hist.conditional){let value=0;for(const[t,n]of terms)value+=n*weight(t);out[pair]=absolute?value*N/hist.period:baseline?value/baseline:0;}
  out.absoluteScale=absolute?1:N*baseline/hist.period;return out;
 }
 function* prepare(data){
  const maximum=data.metadata.size[2]+data.metadata.size[3]-1,N=maximum**2,grid=new Uint8Array(AREA),statuses=new Uint8Array(AREA),cells=new Map(),raw=new Uint32Array(N*24),counts=new Uint8Array(N),radii=new Uint8Array(N),reverseCounts=new Uint32Array(AREA),terminal=new Map(),terms=new Map();let work=0;
  if(data.packed){grid.set(data.packed.grid);statuses.set(data.packed.statuses);for(let i=0;i<data.geometry.headers.length;i+=6){const id=data.geometry.headers[i];cells.set(id,{x:id&511,y:id>>>9});}}
  else for(const c of data.cells){const id=c.y*SIZE+c.x;cells.set(id,c);grid[id]=(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);statuses[id]=c.status==='crate'?1:c.status==='ghost'?2:0;}
  const last=new Int32Array(AREA).fill(-1);
  for(let i=0;i<N;i++){const x=i%maximum+1,y=Math.floor(i/maximum)+1,result=search(grid,x,y,maximum);counts[i]=result.raw.length;radii[i]=result.radius;raw.set(result.raw,i*24);
   for(const id of result.raw)if(last[id]!==i){reverseCounts[id]++;last[id]=i;}
   const n=result.picks.length;for(let r=0;r<n;r++){const id=result.picks[r],pair=n*32+r;if(statuses[id])add(terminal,pair,1);if(statuses[id]===1){if(!terms.has(id))terms.set(id,new Map());add(terms.get(id),pair,1);}}
   if(++work%128===0)yield;
  }
  const offsets=new Uint32Array(AREA+1);for(let i=0;i<AREA;i++)offsets[i+1]=offsets[i]+reverseCounts[i];const reverse=new Uint32Array(offsets[AREA]),cursor=offsets.slice(0,AREA);last.fill(-1);
  for(let i=0;i<N;i++){for(let j=0;j<counts[i];j++){const id=raw[i*24+j];if(last[id]!==i){reverse[cursor[id]++]=i;last[id]=i;}}if(i%512===0)yield;}
  return yield* finishModel(data,{maximum,N,grid,statuses,cells,raw,counts,radii,offsets,reverse,terminal,terms},null,null,{preparation:'full',preparedOrigins:N,reusedOrigins:0});
 }
 function* finishModel(data,state,previous,dirty,preparation){
  const {maximum,N,grid,statuses,cells,terms,terminal}=state,baseWeights=new Float64Array(800),exact=data.probability.exact,coeff=exact.coefficients.map(c=>BigInt(c.numerator)),base=exact.coefficients.reduce((s,c,i)=>s+(c.n===1?coeff[i]:0n),0n);
  const absolute=data.multiplierBasis==='absolute';
  const scale=absolute?BigInt(N):1n,denominator=absolute?BigInt(exact.denominator):base;
  for(let i=0;i<coeff.length;i++){const c=exact.coefficients[i];baseWeights[c.n*32+c.r]=denominator?F.ratio(coeff[i]*scale,denominator):0;}
  baseWeights.absoluteScale=absolute?1:F.ratio(BigInt(N)*base,BigInt(exact.denominator));
  const sameWeights=previous&&baseWeights.every((v,i)=>v===previous.baseWeights[i]),values=sameWeights?previous.values.slice():new Float64Array(AREA),hits=sameWeights?previous.hits.slice():new Uint32Array(AREA),prefix=new Float64Array(513*513),prefixHits=new Uint32Array(513*513);
  for(const id of sameWeights?dirty:terms.keys()){let value=0,count=0;for(const[pair,n]of terms.get(id)||[]){value+=baseWeights[pair]*n;count+=n;}values[id]=value;hits[id]=count;}
  for(let y=0;y<SIZE;y++){let sum=0,count=0;for(let x=0;x<SIZE;x++){sum+=values[y*SIZE+x];count+=hits[y*SIZE+x];prefix[(y+1)*513+x+1]=prefix[y*513+x+1]+sum;prefixHits[(y+1)*513+x+1]=prefixHits[y*513+x+1]+count;}if(y%16===0)yield;}
  let retryCandidates=0;for(const id of cells.keys())if((grid[id]&3)&&!statuses[id])retryCandidates++;
  const sameTerminal=previous&&previous.data.multiplierBasis===data.multiplierBasis&&(previous.data.probability.attemptLimit||1000)===(data.probability.attemptLimit||1000)&&signature(terminal)===signature(previous.terminal),kernels=sameTerminal?new Map(previous.kernels):new Map(),kernelBytes=sameTerminal?previous.kernelBytes:0;
  const model={data,...state,baseWeights,values,hits,prefix,prefixHits,kernels,kernelBytes,...(sameTerminal&&previous.weightKernel!==undefined?{weightKernel:previous.weightKernel}:{}),diagnostics:{origins:N,retryCandidates,scenarios:0,searchedOrigins:0,kernels:0,reusedKernels:0,kernelCacheBytes:kernelBytes,kernelCacheBudget:kernelBudget,kernelEvictions:0,...preparation}};
  globalThis.CrateCacheDebug?.watch('buff.kernels',model,()=>({entries:kernels.size,bytes:model.kernelBytes,limit:kernelBudget}));
  return model;
 }
 function* update(previous,data){
  const maximum=data.metadata.size[2]+data.metadata.size[3]-1,N=maximum**2;
  if(!previous?.radii||previous.maximum!==maximum||(previous.data.probability.attemptLimit||1000)!==(data.probability.attemptLimit||1000))return yield* prepare(data);
  const grid=new Uint8Array(AREA),statuses=new Uint8Array(AREA),cells=previous.cells;
  if(data.packed){if(data.geometry.headers.length!==cells.size*6)return yield* prepare(data);grid.set(data.packed.grid);statuses.set(data.packed.statuses);for(let i=0;i<data.geometry.headers.length;i+=6)if(!cells.has(data.geometry.headers[i]))return yield* prepare(data);}
  else{if(data.cells.length!==cells.size)return yield* prepare(data);for(const c of data.cells){const id=c.y*SIZE+c.x;if(!cells.has(id))return yield* prepare(data);grid[id]=(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);statuses[id]=c.status==='crate'?1:c.status==='ghost'?2:0;}}
  const sums=new Uint32Array(513*513);for(let y=0;y<SIZE;y++){let n=0;for(let x=0;x<SIZE;x++){const id=y*SIZE+x;n+=+(grid[id]!==previous.grid[id]||statuses[id]!==previous.statuses[id]);sums[(y+1)*513+x+1]=sums[y*513+x+1]+n;}if(y%64===0)yield;}
  const affected=[];for(let i=0;i<N;i++){const x=i%maximum+1,y=Math.floor(i/maximum)+1,r=previous.radii[i],l=Math.max(0,x-r),t=Math.max(0,y-r),right=Math.min(SIZE,x+r+1),bottom=Math.min(SIZE,y+r+1);if(sums[bottom*513+right]-sums[t*513+right]-sums[bottom*513+l]+sums[t*513+l])affected.push(i);if(i%2048===0)yield;}
  if(affected.length>N/4)return yield* prepare(data);
  const raw=previous.raw.slice(),counts=previous.counts.slice(),radii=previous.radii.slice(),terminal=new Map(previous.terminal),terms=new Map(previous.terms),dirty=new Set();
  const contribute=(row,states,sign)=>{const n=row.length;for(let r=0;r<n;r++){const id=row[r],pair=n*32+r;if(states[id])add(terminal,pair,sign);if(states[id]===1)dirty.add(id);}};
  for(let j=0;j<affected.length;j++){const i=affected[j],old=previous.raw.subarray(i*24,i*24+previous.counts[i]),selected=old.some(id=>previous.grid[id]&4)?old.filter(id=>previous.grid[id]&4):old,result=search(grid,i%maximum+1,Math.floor(i/maximum)+1,maximum);contribute(selected,previous.statuses,-1);contribute(result.picks,statuses,1);raw.fill(0,i*24,i*24+24);raw.set(result.raw,i*24);counts[i]=result.raw.length;radii[i]=result.radius;if(j%128===0)yield;}
  // Rebuild compact reverse links in origin order. Unchanged raw search rows
  // are reused, and changed destination terms retain the full oracle's exact
  // insertion/summation order. All writable arrays belong to this transaction;
  // an interrupted generator cannot corrupt the last completed model.
  const reverseCounts=new Uint32Array(AREA),last=new Int32Array(AREA).fill(-1);
  for(let i=0;i<N;i++){for(let j=0;j<counts[i];j++){const id=raw[i*24+j];if(last[id]!==i){reverseCounts[id]++;last[id]=i;}}if(i%2048===0)yield;}
  const offsets=new Uint32Array(AREA+1);for(let i=0;i<AREA;i++)offsets[i+1]=offsets[i]+reverseCounts[i];const reverse=new Uint32Array(offsets[AREA]),cursor=offsets.slice(0,AREA);last.fill(-1);
  for(let i=0;i<N;i++){for(let j=0;j<counts[i];j++){const id=raw[i*24+j];if(last[id]!==i){reverse[cursor[id]++]=i;last[id]=i;}}if(i%2048===0)yield;}
  let work=0;for(const id of dirty){terms.delete(id);if(statuses[id]===1){const row=new Map();for(let p=offsets[id];p<offsets[id+1];p++){const i=reverse[p],all=raw.subarray(i*24,i*24+counts[i]),selected=all.some(k=>grid[k]&4)?all.filter(k=>grid[k]&4):all;for(let r=0;r<selected.length;r++)if(selected[r]===id)add(row,selected.length*32+r,1);}if(row.size)terms.set(id,row);}if(++work%128===0)yield;}
  return yield* finishModel(data,{maximum,N,grid,statuses,cells,raw,counts,radii,offsets,reverse,terminal,terms},previous,dirty,{preparation:'incremental',preparedOrigins:affected.length,reusedOrigins:N-affected.length});
 }
 function square(model,x,y,r,p=model.prefix){const left=Math.max(0,x-r+1),top=Math.max(0,y-r+1),right=Math.min(SIZE,x+r),bottom=Math.min(SIZE,y+r);return p[bottom*513+right]-p[top*513+right]-p[bottom*513+left]+p[top*513+left];}
 // Only the reward window is filtered. Retry and transfer still see every landing.
 function waterPrefixes(m){
  if(m.waterPrefixes)return m.waterPrefixes;
  const values=new Float64Array(m.prefix.length),hits=new Uint32Array(m.prefixHits.length);
  for(let y=0;y<SIZE;y++){
   let sum=0,count=0;
   for(let x=0;x<SIZE;x++){
    const id=y*SIZE+x,i=(y+1)*513+x+1;
    if(m.grid[id]&8){sum+=m.values[id];count+=m.hits[id];}
    values[i]=values[i-513]+sum;hits[i]=hits[i-513]+count;
   }
  }
  return m.waterPrefixes={values,hits};
 }
 function windowTerms(model,x,y,r,terrain){const result=new Map(),id=y*SIZE+x;for(let cy=Math.max(0,y-r+1);cy<Math.min(SIZE,y+r);cy++)for(let cx=Math.max(0,x-r+1);cx<Math.min(SIZE,x+r);cx++){const point=cy*SIZE+cx;if(point!==id&&reference.acceptsDrop(terrain,!!(model.grid[point]&8)))for(const[pair,n]of model.terms.get(point)||[])add(result,pair,n);}return result;}
 function scenario(model,x,y,r,terrain='all'){const {grid,statuses,maximum,raw,counts,reverse,offsets,baseWeights}=model,id=y*SIZE+x,delta=new Map(),windowDelta=new Map();let baseValue=square(model,x,y,r),hitCount=square(model,x,y,r,model.prefixHits);
  if(terrain!=='all'){
   const wet=waterPrefixes(model),value=square(model,x,y,r,wet.values),count=square(model,x,y,r,wet.hits);
   baseValue=terrain==='water'?value:baseValue-value;hitCount=terrain==='water'?count:hitCount-count;
  }
  if(reference.acceptsDrop(terrain,!!(grid[id]&8))){baseValue-=model.values[id];hitCount-=model.hits[id];}
  if(!(grid[id]&3)){if(!hitCount)return 0;if(baseValue<1e-8){baseValue=0;for(const[pair,n]of windowTerms(model,x,y,r,terrain))baseValue+=baseWeights[pair]*n;}return baseValue/reference.baseline(r);}
  const contribute=(row,sign)=>{const n=row.length;for(let rank=0;rank<n;rank++){const point=row[rank],pair=n*32+rank;if(statuses[point])add(delta,pair,sign);if(statuses[point]===1&&point!==id&&reference.acceptsDrop(terrain,!!(grid[point]&8))&&Math.abs((point&511)-x)<r&&Math.abs((point>>>9)-y)<r){add(windowDelta,pair,sign);hitCount+=sign;}}};
  for(let at=offsets[id];at<offsets[id+1];at++){const i=reverse[at],row=raw.subarray(i*24,i*24+counts[i]),hasPrimary=row.some(k=>grid[k]&4),old=hasPrimary?row.filter(k=>grid[k]&4):row,result=search(grid,i%maximum+1,Math.floor(i/maximum)+1,maximum,id).picks;
   contribute(old,-1);contribute(result,1);model.diagnostics.searchedOrigins++;
  }
  if(!hitCount)return 0;
  const sig=signature(delta),window=sig==='[]'?null:windowTerms(model,x,y,r,terrain);let requested=0;if(window){for(const pair of window.keys())requested|=1<<(pair>>>5);for(const pair of windowDelta.keys())requested|=1<<(pair>>>5);}
  return {x,y,r,terrain,baseValue,delta,windowDelta,sig,window,requested};
 }
 function cachedKernel(model,sig,requested){const cached=model.kernels.get(sig);if(!cached||(cached.requested&requested)!==requested)return null;model.kernels.delete(sig);model.kernels.set(sig,cached);model.diagnostics.reusedKernels++;return cached;}
 function calculateKernel(model,delta,requested){const limit=model.data.probability.attemptLimit||1000;if(model.weightKernel===undefined)model.weightKernel=fastWeights?.prepare(model.terminal,model.N,limit)||null;let weighted=model.weightKernel?.calculate(delta,requested,model.data.multiplierBasis==='absolute');
  if(!weighted){const terminal=new Map(model.terminal);for(const[pair,n]of delta)add(terminal,pair,n);weighted=weights(terminal,model.N,limit,false,model.data.multiplierBasis==='absolute');requested=0x1fffffe;}weighted.requested=requested;return weighted;
 }
 function rememberKernel(model,sig,weighted,requested=weighted.requested){const cached=model.kernels.get(sig);weighted.requested=requested;model.kernels.delete(sig);model.kernels.set(sig,weighted);model.diagnostics.kernels++;if(!cached)model.kernelBytes+=weighted.byteLength+sig.length*2+128;
  while(model.kernelBytes>kernelBudget&&model.kernels.size>1){const key=model.kernels.keys().next().value;globalThis.CrateCacheDebug?.evict('buff.kernels',model.kernels.get(key).byteLength+key.length*2+128);model.kernelBytes-=model.kernels.get(key).byteLength+key.length*2+128;model.kernels.delete(key);model.diagnostics.kernelEvictions++;}model.diagnostics.kernelCacheBytes=model.kernelBytes;return weighted;
 }
 function complete(model,s,weighted=model.baseWeights){let {baseValue}=s;const {x,y,r,terrain,window,windowDelta}=s;
  if(window){baseValue=0;for(const[pair,n]of window)baseValue+=weighted[pair]*n;}
  for(const[pair,n]of windowDelta)baseValue+=weighted[pair]*n;
  if(baseValue<1e-8){const terms=window?new Map(window):windowTerms(model,x,y,r,terrain);for(const[pair,n]of windowDelta)add(terms,pair,n);baseValue=0;for(const[pair,n]of terms)baseValue+=weighted[pair]*n;}
  model.diagnostics.scenarios++;
  return Math.max(0,baseValue)/reference.baseline(r);
 }
 function value(model,x,y,r,terrain='all',scaleOut=null){const s=scenario(model,x,y,r,terrain);let weighted=model.baseWeights;if(typeof s==='number'){if(scaleOut)scaleOut.scale=weighted.absoluteScale;return s;}if(s.window){weighted=cachedKernel(model,s.sig,s.requested);if(!weighted)weighted=rememberKernel(model,s.sig,calculateKernel(model,s.delta,s.requested|(model.kernels.get(s.sig)?.requested||0)));}if(scaleOut)scaleOut.scale=weighted.absoluteScale;return complete(model,s,weighted);}
 function bounds(model,r){let left=511,top=511,right=0,bottom=0;for(const c of model.cells.values()){left=Math.min(left,c.x);top=Math.min(top,c.y);right=Math.max(right,c.x);bottom=Math.max(bottom,c.y);}return {left:Math.max(0,left-r+1),top:Math.max(0,top-r+1),right:Math.min(511,right+r-1),bottom:Math.min(511,bottom+r-1)};}
 const api={search,signature,weights,prepare,update,value,bounds,scenario,complete,cachedKernel,calculateKernel,rememberKernel};root.CrateBuffExpectation=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
