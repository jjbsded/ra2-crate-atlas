/* First-frame sequential crate requests. One/two requests are deterministic;
 * larger static urns use exponential-race quadrature. Layout-changing larger
 * urns use paired conditional expectations, retaining an explicit estimate
 * flag rather than presenting sampled results as exact integer arithmetic.
 * No source map, search grid, or caller-owned cell record is mutated. */
(function(root){
 'use strict';
 const SIDE=512,AREA=SIDE*SIDE,cache=new Map();
 globalThis.CrateCacheDebug?.track('prob.opening',cache,513);
 const key=c=>c.y*SIDE+c.x;
 function geometric(t,n,limit=1000){return t>0?-Math.expm1(limit*Math.log1p(-t/n))/t:limit/n;}
 function search(get,x,y,maximum){const raw=[],move=get(y*SIDE+x)&8?2:1;let primary=0,radius=0;
  function consider(x,y){if(x<0||y<0||x>=SIDE||y>=SIDE||raw.length===24)return;const id=y*SIDE+x,bits=get(id);if(bits&move){raw.push(id);if(bits&4)primary++;}}
  for(let r=0;r<Math.min(maximum+1,32);r++){radius=r;for(let d=-r;d<=r&&raw.length<24;d++){consider(x+d,y-r);consider(x+d,y+r);}for(let d=1-r;d<r&&raw.length<24;d++){consider(x-r,y+d);consider(x+r,y+d);}if(raw.length===24||primary)break;}
  return {raw,radius,target:(primary?raw.find(id=>get(id)&4):raw[0])??-1};
 }
 const flag=(state,id)=>state.flags.get(id)??state.base.grid[id];
 const status=(state,id)=>id<0||state.excluded.has(id)?0:state.base.statuses[id];
 const hits=(state,id)=>(state.base.hits[id]||0)+(state.delta.get(id)||0);
 const target=(state,origin)=>state.changed.get(origin)?.target??state.base.targets[origin];
 function* prepare(input){
  const maximum=input.maximum,N=maximum**2,grid=input.grid,statuses=input.statuses,post=input.post||grid;
  const targets=new Int32Array(N).fill(-1),radii=new Uint8Array(N),counts=new Uint32Array(AREA),reverse=new Map(),rawRows=new Map();let T=0;
  for(let i=0;i<N;i++){const row=search(id=>grid[id],i%maximum+1,Math.floor(i/maximum)+1,maximum);targets[i]=row.target;radii[i]=row.radius;if(row.target>=0){counts[row.target]++;if(statuses[row.target])T++;}
   for(const id of new Set(row.raw)){if(!reverse.has(id))reverse.set(id,[]);reverse.get(id).push(i);}if(i%128===0)yield;
  }
  const ids=[];for(let id=0;id<AREA;id++)if(counts[id])ids.push(id);
  const base={maximum,N,grid,statuses,post,targets,radii,hits:counts,reverse,rawRows,ids,limit:input.limit||1000,
   risks:Array.from({length:AREA},(_,id)=>id).filter(id=>statuses[id]===1&&post[id]!==grid[id]),cache:new Map()};
  const groups=new Map();for(const id of ids)if(statuses[id]===1)groups.set(counts[id],(groups.get(counts[id])||0)+1);
  const result={base,groups,flags:new Map(),excluded:new Set(),delta:new Map(),changed:new Map(),T};base.root=result;base.riskCache=new Map();return result;
 }
 function change(state,id,bits,exclude=true){
  const oldBits=flag(state,id),out={...state,groups:new Map(state.groups),flags:new Map(state.flags),excluded:new Set(state.excluded),delta:new Map(state.delta),changed:new Map(state.changed)};
  const group=(h,n)=>{if(!h)return;const v=(out.groups.get(h)||0)+n;if(v)out.groups.set(h,v);else out.groups.delete(h);};
  if(exclude&&!out.excluded.has(id)){if(status(state,id))out.T-=hits(state,id);if(status(state,id)===1)group(hits(state,id),-1);out.excluded.add(id);}
  if(bits===oldBits)return out;out.flags.set(id,bits);
  const {base}=out,{maximum,N}=base,affected=new Set(base.reverse.get(id)||[]),px=id&511,py=id>>>9;
  // New passability can introduce a formerly unrecorded candidate. A removed
  // candidate is covered by the inspected reverse links, including secondary
  // projection entries. Re-evaluate changed rows against their new radius.
  const gain=!!((bits&3)&~oldBits);
  if(gain)for(let y=Math.max(1,py-31);y<=Math.min(maximum,py+31);y++)for(let x=Math.max(1,px-31);x<=Math.min(maximum,px+31);x++){const i=(y-1)*maximum+x-1;if(Math.max(Math.abs(x-px),Math.abs(y-py))<=base.radii[i])affected.add(i);}
  for(const[i,row]of state.changed){const x=i%maximum+1,y=Math.floor(i/maximum)+1;if(row.raw.includes(id)||gain&&Math.max(Math.abs(x-px),Math.abs(y-py))<=row.radius)affected.add(i);}
  if(px>=1&&px<=maximum&&py>=1&&py<=maximum)affected.add((py-1)*maximum+px-1);
  const add=(id,n)=>{if(id<0)return;const h=hits(out,id),s=status(out,id);if(s===1){group(h,-1);group(h+n,1);}const v=(out.delta.get(id)||0)+n;if(v)out.delta.set(id,v);else out.delta.delete(id);if(s)out.T+=n;};
  for(const i of affected){if(i<0||i>=N)continue;const before=target(state,i),row=search(id=>flag(out,id),i%maximum+1,Math.floor(i/maximum)+1,maximum);out.changed.set(i,row);if(before!==row.target){add(before,-1);add(row.target,1);}}
  return out;
 }
 function allIds(state){return state.delta.size?[...new Set([...state.base.ids,...state.delta.keys()])]:state.base.ids;}
 const included=(state,id,box)=>!box||Math.abs((id&511)-box.x)<box.r&&Math.abs((id>>>9)-box.y)<box.r&&id!==box.exclude&&(box.water==null||box.water===!!(state.base.grid[id]&8));
 function* boxCells(box){
  for(let y=Math.max(0,box.y-box.r+1);y<Math.min(SIDE,box.y+box.r);y++)
   for(let x=Math.max(0,box.x-box.r+1);x<Math.min(SIDE,box.x+box.r);x++)yield y*SIDE+x;
 }
 function windowHits(state,box){let total=0;if(box){for(let y=Math.max(0,box.y-box.r+1);y<Math.min(SIDE,box.y+box.r);y++)for(let x=Math.max(0,box.x-box.r+1);x<Math.min(SIDE,box.x+box.r);x++){const id=y*SIDE+x;if(included(state,id,box)&&status(state,id)===1)total+=hits(state,id);}}
  else for(const id of allIds(state))if(status(state,id)===1)total+=hits(state,id);return total;
 }
 function first(state,box=null,infinite=false){return windowHits(state,box)*(infinite?(state.T?1/state.T:0):geometric(state.T,state.base.N,state.base.limit));}
 function* pair(state,box=null,infinite=false,dynamic=true){
  const {N,limit}=state.base,T=state.T,g=infinite?(T?1/T:0):geometric(T,N,limit),ids=allIds(state),out=box?null:new Float64Array(AREA);let C=g,correction=0,iterations=0;
  // Ghosts / exhausted requests leave the state unchanged. Each successful
  // first box removes its selected cell only at final Put, not during search.
  for(const[h,m]of state.groups){const next=infinite?(T>h?1/(T-h):0):geometric(T-h,N,limit);C+=m*h*g*(next-g);}
  let scalar=0;
  const points=box?boxCells(box):ids;
  for(const id of points)if(status(state,id)===1&&included(state,id,box)){const h=hits(state,id),next=infinite?(T>h?1/(T-h):0):geometric(T-h,N,limit),v=h*g+h*C-h*h*g*next;if(out)out[id]=v;else scalar+=v;}
  for(const id of dynamic?state.base.risks:[])if(status(state,id)===1&&hits(state,id)&&flag(state,id)!==state.base.post[id]){
   const h=hits(state,id),p=h*g,oldT=T-h,oldG=infinite?(oldT?1/oldT:0):geometric(oldT,N,limit);
   let child=null;
   if(box){let template=state.base.riskCache.get(id);if(!template){const value=change(state.base.root,id,state.base.post[id]);template={delta:value.delta,changed:value.changed};state.base.riskCache.set(id,template);}
    let intersects=false;for(const[i,row]of state.changed)if(template.changed.has(i)||row.raw.includes(id)){intersects=true;break;}
    if(!intersects)for(const row of template.changed.values()){if(row.raw.some(k=>state.flags.has(k))){intersects=true;break;}}
    const before=windowHits(state,box)-(included(state,id,box)?h:0);let newT=oldT,newWindow=before;
    if(intersects){child=change(state,id,state.base.post[id]);newT=child.T;newWindow=windowHits(child,box);}
    else for(const[k,d]of template.delta)if(k!==id&&status(state,k)){newT+=d;if(status(state,k)===1&&included(state,k,box))newWindow+=d;}
    const newG=infinite?(newT?1/newT:0):geometric(newT,N,limit);scalar+=p*(newWindow*newG-before*oldG);
   }
   else{child=change(state,id,state.base.post[id]);const newG=infinite?(child.T?1/child.T:0):geometric(child.T,N,limit),coeff=p*(newG-oldG);correction+=coeff;
    for(const[k,d]of child.delta)if(status(child,k)===1)out[k]+=p*d*newG;
    for(const[k,d]of state.delta)if(status(child,k)===1)out[k]-=p*d*newG;
    // The base term must exclude the first box even if its old raw hit count
    // survives in the nearby-search table.
    out[id]-=coeff*h;
   }
   if(++iterations%8===0)yield;
  }
  if(out&&correction)for(const id of ids)if(status(state,id)===1)out[id]+=hits(state,id)*correction;
  return out||scalar;
 }
 function convolution(a,b,K){const out=new Float64Array(K);for(let i=0;i<a.length&&i<K;i++)if(a[i])for(let j=0;j<b.length&&i+j<K;j++)out[i+j]+=a[i]*b[j];return out;}
 function binomial(n,z,K){const out=new Float64Array(K);if(!n){out[0]=1;return out;}const lp=Math.log(-Math.expm1(-z)),lq=-z;let choose=0;for(let k=0;k<K&&k<=n;k++){if(k)choose+=Math.log(n-k+1)-Math.log(k);out[k]=Math.exp(choose+(k?k*lp:0)+(n===k?0:(n-k)*lq));}return out;}
 function race(state,K){
  const groups=state.groups;let ghosts=state.T;for(const[h,n]of groups)ghosts-=h*n;
  const rows=[...groups].sort((a,b)=>a[0]-b[0]),signature=JSON.stringify([K,ghosts,rows]);if(cache.has(signature))return cache.get(signature);
  const out=new Map();if(!rows.length)return out;const total=rows.reduce((s,[h,n])=>s+h*n,ghosts),count=rows.reduce((s,[,n])=>s+n,0);
  if(!ghosts&&K>=count){for(const[h]of rows)out.set(h,1);cache.set(signature,out);return out;}
  const size=rows.length,unit=Float64Array.of(1),integrand=u=>{const t=Math.exp(u),polys=rows.map(([h,n])=>binomial(n,h/total*t,K)),pre=[unit],post=Array(size+1);post[size]=unit;
   if(ghosts){const mu=ghosts/total*t,a=new Float64Array(K);a[0]=Math.exp(-mu);for(let k=1;k<K;k++)a[k]=a[k-1]*mu/k;post[size]=a;}
   for(let i=0;i<size;i++)pre.push(convolution(pre[i],polys[i],K));for(let i=size-1;i>=0;i--)post[i]=convolution(polys[i],post[i+1],K);
   const values=new Float64Array(size);
   for(let i=0;i<size;i++){const[h,n]=rows[i],others=convolution(pre[i],post[i+1],K),own=binomial(n-1,h/total*t,K);let cumulative=0,cdf=0;for(let k=K-1;k>=0;k--){cumulative+=others[K-1-k]||0;cdf+=own[k]*cumulative;}values[i]=h/total*t*Math.exp(-h/total*t)*cdf;}
   return values;
  };
  const add=(a,b)=>a.map((v,i)=>v+b[i]),simpson=(a,b,fa,fm,fb)=>fa.map((v,i)=>(b-a)/6*(v+4*fm[i]+fb[i]));
  function integrate(a,b,fa,fm,fb,whole,tol,depth){const m=(a+b)/2,l=integrand((a+m)/2),r=integrand((m+b)/2),left=simpson(a,m,fa,l,fm),right=simpson(m,b,fm,r,fb),both=add(left,right);let error=0;for(let i=0;i<size;i++)error=Math.max(error,Math.abs(both[i]-whole[i]));if(error<=15*tol||!depth)return both.map((v,i)=>v+(v-whole[i])/15);return add(integrate(a,m,fa,l,fm,left,tol/2,depth-1),integrate(m,b,fm,r,fb,right,tol/2,depth-1));}
  // Split the log-time domain so a narrow integrand cannot be missed by an
  // initially empty Simpson interval. Tail omission is below 2e-15/cell.
  const lower=-36,upper=Math.log(Math.max(64,K*8)*total/rows[0][0]);let sums=new Float64Array(size);
  for(let a=lower;a<upper;a+=1){const b=Math.min(upper,a+1),fa=integrand(a),fm=integrand((a+b)/2),fb=integrand(b);sums=add(sums,integrate(a,b,fa,fm,fb,simpson(a,b,fa,fm,fb),2e-14/(upper-lower),18));}
  rows.forEach(([h],i)=>out.set(h,Math.max(0,Math.min(1,sums[i]))));if(cache.size>512){globalThis.CrateCacheDebug?.evict('prob.opening');cache.delete(cache.keys().next().value);}cache.set(signature,out);return out;
 }
 const drain=steps=>{let p;do{p=steps.next();}while(!p.done);return p.value;};
 function fromNative(model,config){const {N,maximum,grid,statuses,radii,raw,counts,offsets,reverse}=model,targets=new Int32Array(N).fill(-1),hitCounts=new Uint32Array(AREA);let T=0;
  for(let i=0;i<N;i++){const row=raw.subarray(i*24,i*24+counts[i]),id=row.find(id=>grid[id]&4)??row[0]??-1;targets[i]=id;if(id>=0){hitCounts[id]++;if(statuses[id])T++;}}
  const ids=[],risks=[],post=grid.slice(),packed=model.data.packed;
  for(let id=0;id<AREA;id++){if(hitCounts[id])ids.push(id);const land=packed.postLand?.[id],costs=config.landCosts?.[land];if(costs?.every(v=>typeof v==='boolean')&&statuses[id]===1&&(grid[id]&3)){post[id]=(grid[id]&4)|(packed.bridges?.[id]?grid[id]&3:+costs[0]|(+costs[1]<<1))|(+ (land===2)<<3);if(post[id]!==grid[id])risks.push(id);}}
  const base={N,maximum,grid,statuses,post,targets,radii,hits:hitCounts,ids,risks,limit:model.data.probability.attemptLimit||1000,reverse:{get:id=>reverse.subarray(offsets[id],offsets[id+1])}},groups=new Map();for(const id of ids)if(statuses[id]===1)groups.set(hitCounts[id],(groups.get(hitCounts[id])||0)+1);
  const result={base,groups,T,flags:new Map(),excluded:new Set(),delta:new Map(),changed:new Map()};base.root=result;base.riskCache=new Map();return result;
 }
 function random(seed){let x=seed>>>0;return()=>{x+=0x6d2b79f5;let t=x;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
 function draw(state,rng,infinite){const {N,limit,maximum}=state.base;if(!state.T)return state;const success=infinite?1:-Math.expm1(limit*Math.log1p(-state.T/N));if(rng()>=success)return state;let id=-1;
  if(state.T/N>.05){do{const origin=Math.min(N-1,Math.floor(rng()*N));id=target(state,origin);}while(!status(state,id));}
  else{let pick=rng()*state.T;for(const k of allIds(state))if(status(state,k)){pick-=hits(state,k);if(pick<0){id=k;break;}}}
  return status(state,id)===1?change(state,id,infinite?flag(state,id):state.base.post[id]):state;
 }
 function conditionalAdd(acc,state,factor){const g=geometric(state.T,state.base.N,state.base.limit)*factor;acc.base+=g;for(const[id,d]of state.delta)if(state.base.statuses[id]===1)acc.local.set(id,(acc.local.get(id)||0)+d*g);for(const id of state.excluded)if(state.base.statuses[id]===1)acc.local.set(id,(acc.local.get(id)||0)-hits(state,id)*g);}
 function* mean(state,K,{box=null,samples=4096}={}){
  if(K<=0||!state.T)return {values:box?0:new Float64Array(AREA),method:'no-opening-crates',estimated:false};
  if(K===1){if(box)return {values:first(state,box),method:'fixed-frame-finite',estimated:false};const a=new Float64Array(AREA),g=geometric(state.T,state.base.N,state.base.limit);for(const id of allIds(state))if(status(state,id)===1)a[id]=hits(state,id)*g;return {values:a,method:'fixed-frame-finite',estimated:false};}
  if(K===2){const values=yield* pair(state,box);if(box)return {values:values/2,method:'sequential-two-finite',estimated:false};for(let id=0;id<AREA;id++)values[id]/=2;return {values,method:'sequential-two-finite',estimated:false};}
  const weights=race(state,K),ids=allIds(state);let values=box?0:new Float64Array(AREA),remaining=state.T,left=K-1;
  for(const[h,n]of [...state.groups].sort((a,b)=>b[0]-a[0])){const take=Math.min(left,n);remaining-=h*take;left-=take;if(!left)break;}
  const finiteBound=K*Math.pow(1-Math.max(0,remaining)/state.base.N,state.base.limit),risks=state.base.risks.some(id=>status(state,id)===1&&hits(state,id)>0),estimated=risks||finiteBound>1e-12;
  const points=box?boxCells(box):ids;
  for(const id of points)if(status(state,id)===1){const p=(weights.get(hits(state,id))||0)/K;if(box){if(included(state,id,box))values+=p;}else values[id]=p;}
  if(!estimated)return {values,method:'exponential-race-quadrature',estimated:false,finiteBound};
  // The safe race is an exact control variate. Correct its first two requests
  // deterministically; only later layout/finite-retry corrections are sampled.
  const actualPair=yield* pair(state,box),safePair=yield* pair(state,box,true,false);
  if(box)values+=(actualPair-safePair)/K;else for(let id=0;id<AREA;id++)values[id]+=(actualPair[id]-safePair[id])/K;
  const acc={base:0,local:new Map()},safe={base:0,local:new Map()};let scalar=0;
  for(let i=0;i<samples;i++){let a=state,s=state;const r1=random(i+0x6317),r2=random(i+0x6317);
   for(let j=0;j<K;j++){if(j>=2){if(box)scalar+=first(a,box)-first(s,box,true);else{conditionalAdd(acc,a,1/samples/K);const g=s.T?1/s.T:0;safe.base+=g/samples/K;for(const[id,d]of s.delta)if(s.base.statuses[id]===1)safe.local.set(id,(safe.local.get(id)||0)+d*g/samples/K);for(const id of s.excluded)if(s.base.statuses[id]===1)safe.local.set(id,(safe.local.get(id)||0)-hits(s,id)*g/samples/K);}}a=draw(a,r1,false);s=draw(s,r2,true);}
   if(i%16===0)yield;
  }
  if(box)values+=scalar/samples/K;else for(const id of new Set([...ids,...acc.local.keys(),...safe.local.keys()]))if(state.base.statuses[id]===1)values[id]+=state.base.hits[id]*(acc.base-safe.base)+(acc.local.get(id)||0)-(safe.local.get(id)||0);
  return {values,method:'paired-conditional-estimate',estimated:true,samples,finiteBound};
 }
 function referenceCell(maximum,candidates){
  const middle=candidates[Math.floor(candidates.length/2)]||(Math.min(510,Math.max(1,Math.floor(maximum/2)))*513);
  return Math.min(510,Math.max(1,middle>>>9))*512+Math.min(510,Math.max(1,middle&511));
 }
 function* reference(state,K,result){
  if(K<=0)return yield* reference(state,1,yield* mean(state,1));
  const {grid,statuses,post,hits,maximum,limit}=state.base;let total=0,count=0;
  for(const id of state.base.ids){
   if(hits[id]!==1||statuses[id]!==1)continue;const x=id&511,y=id>>>9;if(x<1||x>510||y<1||y>510)continue;let open=true;
   for(let dy=-1;dy<=1&&open;dy++)for(let dx=-1;dx<=1;dx++){const k=(y+dy)*512+x+dx;if((grid[k]&13)!==5||statuses[k]!==1||post[k]!==grid[k]){open=false;break;}}
   if(open){total+=result.values[id];count++;}
  }
  if(count)return {probability:K===1?geometric(state.T,state.base.N,limit):total/count,method:'direct-only-open-field',cells:count};
  // A map need not contain an actual open patch (e.g. all water / dense walls).
  // Construct the same reference privately, never changing the loaded layout.
  const center=referenceCell(maximum,state.base.ids.filter(id=>(grid[id]&4)&&statuses[id]===1)),x=center&511,y=center>>>9,g=grid.slice(),s=statuses.slice(),p=post.slice();
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const id=(y+dy)*512+x+dx;g[id]=p[id]=5;s[id]=1;}
  const model=yield* prepare({grid:g,statuses:s,post:p,maximum,limit}),value=yield* mean(model,Math.max(1,K));
  return {probability:value.values[y*512+x],method:'counterfactual-open-field',cells:1,estimated:value.estimated};
 }
 // A coordinate is counted once. Prefer a possible landing on the origin;
 // otherwise distinguish a nearby candidate from an actual retry or ghost.
 function regularOrigins(data,ghostCells){
  const {sampleCount:N,noCandidateOrigins}=data.probability,maximum=Math.sqrt(N);
  let retry=noCandidateOrigins,land=0,ghost=0,grid;
  function nearby(x,y){
   if(!grid){grid=new Uint8Array(AREA);for(const c of data.cells)grid[key(c)]=flags(c);}
   return search(id=>grid[id],x,y,maximum);
  }
  if(!Number.isInteger(retry)){
   retry=0;
   for(let y=1;y<=maximum;y++)for(let x=1;x<=maximum;x++)if(nearby(x,y).target<0)retry++;
  }
  // A primary passable origin stops the search at radius zero. Origins that
  // cannot select themselves either transferred or are in noCandidateOrigins.
  for(const c of data.cells){
   if(c.x<1||c.y<1||c.x>maximum||c.y>maximum||!c.candidate||!(c.land===2?c.float:c.track))continue;
   if(!c.primary){
    const id=key(c),row=nearby(c.x,c.y);
    if(row.target!==id)continue;
    if(c.status!=='crate'&&row.raw.some(target=>target!==id))continue;
   }
   if(c.status==='crate')land++;
   else if(c.status==='ghost'){ghost++;ghostCells?.push([c.x,c.y]);}
   else retry++;
  }
  return {total:N,retry,transfer:N-retry-land-ghost,land,ghost};
 }

 function openingSummary(model){
  const {targets,statuses,N,maximum,limit}=model.base;
  const origins={total:N,retry:0,transfer:0,land:0,ghost:0},ghostCells=[];
  let ghostHits=0;
  for(let i=0;i<N;i++){
   const dest=targets[i],s=dest<0?0:statuses[dest];
   if(s===2)ghostHits++;
   if(dest<0)origins.retry++;
   else if(dest!==(Math.floor(i/maximum)+1)*SIDE+i%maximum+1)origins.transfer++;
   else if(s===1)origins.land++;
   else if(s===2){origins.ghost++;ghostCells.push([dest&511,dest>>>9]);}
   else origins.retry++;
  }
  // Frame zero chooses one candidate per origin. Each retry draws a new
  // origin, up to the same finite limit. Keep values smaller than Number.MIN_VALUE.
  const terminal=BigInt(model.T),denominator=BigInt(N)**BigInt(limit);
  const exhausted=BigInt(N-model.T)**BigInt(limit);
  const failure=terminal?exhausted+BigInt(ghostHits)*(denominator-exhausted)/terminal:denominator;
  return {origins,ghostCells,outcome:{denominator:String(denominator),failureNumerator:String(failure)}};
 }

 const flags=c=>(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+ (c.land===2)<<3);
 function input(data,config){const grid=new Uint8Array(AREA),statuses=new Uint8Array(AREA),post=new Uint8Array(AREA);for(const c of data.cells){const id=key(c),bits=flags(c);grid[id]=post[id]=bits;statuses[id]=c.status==='crate'?1:c.status==='ghost'?2:0;const costs=config.landCosts?.[c.postLand];if(costs?.every(v=>typeof v==='boolean')&&c.candidate&&c.status==='crate')post[id]=(bits&4)|(c.bridge?bits&3:+costs[0]|(+costs[1]<<1))|(+ (c.postLand===2)<<3);}
  return {maximum:data.metadata.size[2]+data.metadata.size[3]-1,limit:data.probability.attemptLimit||1000,grid,statuses,post};
 }
 const api={regularOrigins,openingSummary,geometric,search,prepare,change,mean,reference,referenceCell,pair,first,race,input,fromNative,drain,hits,status,allIds};root.CrateOpeningProbability=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
