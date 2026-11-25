/* Conditional post-drop parking for the region's participating vehicles. */
(function(root){
 'use strict';
 const A=262144,S=512;
 const geometry=root.CrateRegionAuto||(typeof require==='function'?require('./region-auto.js'):null);
 function parking(input,radius,statuses){
  const {surfaces,deckCells,homeCells}=input;
  const byKey=new Int32Array(A*2),deck=new Uint8Array(A),home=new Uint8Array(A);
  for(const id of homeCells)home[id]=1;
  for(const id of deckCells)deck[id]=1;
  const keys=[0];
  for(let i=0;i<surfaces.length;i+=3){
   const id=surfaces[i],v=keys.length;
   if(!home[id%A]||byKey[id])continue;
   byKey[id]=v;keys.push(id);
  }
  const n=keys.length-1;
  const transit=new Uint8Array(n+1);
  for(const key of input.transitOnly||[])transit[byKey[key]]=1;
  const drops=Array.from(input.dropCells||homeCells).filter(id=>statuses[id]===1);
  const layers=id=>byKey[id+A]?id+A:id;
  const width=2*radius-1;
  // Pickup triggers on approach. The crate's coordinate is never a Buff parking spot.
  const inRange=(a,b)=>a!==b&&Math.abs((a%S)-(b%S))<radius&&Math.abs((a>>>9)-(b>>>9))<radius;
  function visit(id,fn){
   if(width*width>n){
    for(let v=1;v<=n;v++)if(!transit[v]&&inRange(id,keys[v]%A))fn(v);
   }else{
    const x=id%S,y=id>>>9;
    for(let j=Math.max(0,y-radius+1);j<Math.min(S,y+radius);j++)for(let i=Math.max(0,x-radius+1);i<Math.min(S,x+radius);i++){
     const p=j*S+i;if(p===id)continue;
     const ground=byKey[p],upper=byKey[p+A];
     if(ground&&!transit[ground])fn(ground);if(upper&&!transit[upper])fn(upper);
    }
   }
  }
  // Most saturated layouts only need counts. For large windows a summed-area
  // table counts both parkable layers at once, including clipped edge windows.
  const slotsByDrop=new Uint32Array(drops.length);
  let maxSlots=0,totalSlots=0;
  {
   const stride=S+1;
   const prefix=drops.length*Math.min(n,width*width)>A?new Uint32Array(stride*stride):null;
   if(prefix){
    for(let y=0;y<S;y++){
     let row=0;
     for(let x=0;x<S;x++){
      const id=y*S+x,lower=byKey[id],upper=byKey[id+A],i=(y+1)*stride+x+1;
      if(lower&&!transit[lower])row++;
      if(upper&&!transit[upper])row++;
      prefix[i]=prefix[i-stride]+row;
     }
    }
   }
   for(let i=0;i<drops.length;i++){
    const id=drops[i];let slots=0;
    if(prefix){
     const x=id%S,y=id>>>9,left=Math.max(0,x-radius+1),right=Math.min(S,x+radius);
     const top=Math.max(0,y-radius+1)*stride,bottom=Math.min(S,y+radius)*stride;
     slots=prefix[bottom+right]-prefix[top+right]-prefix[bottom+left]+prefix[top+left];
     for(const v of [byKey[id],byKey[id+A]])if(v&&!transit[v])slots--;
    }else visit(id,()=>slots++);
    slotsByDrop[i]=slots;maxSlots=Math.max(maxSlots,slots);totalSlots+=slots;
   }
  }
  // Materialize each list only if routing or a seed actually asks for it.
  // A single bounded buffer avoids a typed array and backing store per drop.
  let offsets,storage,ready;
  function forEachSlot(i,fn){
   if(totalSlots>4000000){visit(drops[i],fn);return;}
   if(!storage){
    offsets=new Uint32Array(drops.length+1);storage=new Uint32Array(totalSlots);ready=new Uint8Array(drops.length);
    for(let j=0;j<drops.length;j++)offsets[j+1]=offsets[j]+slotsByDrop[j];
   }
   const start=offsets[i],end=offsets[i+1];
   if(!ready[i]){
    let at=start;visit(drops[i],v=>{storage[at++]=v;});ready[i]=1;
   }
   for(let j=start;j<end;j++)fn(storage[j]);
  }
  const originals=new Map();
  for(const key of input.originalNodes||[]){const id=key%A;if(!originals.has(id))originals.set(id,[]);originals.get(id).push(key);}
  function postNodes(ids){
   const copies=new Map();
   return ids.map((id,i)=>{
    const copy=copies.get(id)||0;copies.set(id,copy+1);
    return originals.get(id)?.[copy]??layers(id);
   }).concat(Array.from(input.fixedNodes||[]));
  }
  // Removing a landed crate from a one-tile passage can split a road. DFS
  // intervals describe all such splits without a separate flood-fill per drop.
  let comp,tin,end,cut;
  function terrainEdges(){
   const edges=Array.from({length:n+1},()=>[]),nodes=new Array(n+1),forward=geometry.sides.slice(0,2);
   for(let i=0;i<surfaces.length;i+=3){
    const v=byKey[surfaces[i]];
    if(v&&!nodes[v])nodes[v]={z:surfaces[i+1],corners:geometry.ramps[surfaces[i+2]]||geometry.ramps[0]};
   }
   for(let v=1;v<=n;v++){
    const id=keys[v]%A,x=id%S,y=id>>>9;
    for(const side of forward){
     const nx=x+side[0][0],ny=y+side[0][1];if(nx>=S||ny>=S)continue;
     const near=ny*S+nx;
     for(const b of [byKey[near],byKey[A+near]])if(b&&geometry.joins(nodes[v],nodes[b],side)){edges[v].push(b);edges[b].push(v);}
    }
   }
   // A diagonal crosses a level-compatible square. Both flanking routes must
   // exist in the terrain, including lanes temporarily occupied by vehicles.
   for(let a=1;a<=n;a++){
    const id=keys[a]%A,x=id%S,y=id>>>9;if(x===S-1)continue;
    for(const dy of [-1,1]){
     if(y+dy<0||y+dy>=S)continue;
     const vertical=id+dy*S,diagonal=vertical+1;
     for(const b of [byKey[diagonal],byKey[A+diagonal]])if(b){
      const via=at=>edges[a].some(mid=>keys[mid]%A===at&&edges[mid].includes(b));
      if(via(id+1)&&via(vertical)){edges[a].push(b);edges[b].push(a);}
     }
    }
   }
   return edges;
  }
  function routes(){
   if(comp)return;
   // A reserve-only or saturated score never needs an adjacency graph. For
   // other layouts it is scratch space used once to compute DFS intervals.
   const edges=terrainEdges();
   comp=new Int32Array(n+1);tin=new Int32Array(n+1);end=new Int32Array(n+1);cut=new Array(n+1);
   const low=new Int32Array(n+1),parent=new Int32Array(n+1),cursor=new Uint8Array(n+1);let clock=0;
   for(let start=1;start<=n;start++)if(!tin[start]){
    const stack=[start];tin[start]=low[start]=++clock;comp[start]=start;
    while(stack.length){
     const a=stack[stack.length-1];
     if(cursor[a]<edges[a].length){
      const b=edges[a][cursor[a]++];if(b===parent[a])continue;
      if(tin[b])low[a]=Math.min(low[a],tin[b]);
      else{comp[b]=start;parent[b]=a;tin[b]=low[b]=++clock;stack.push(b);}
     }else{
      end[a]=clock;stack.pop();const p=parent[a];
      if(p){low[p]=Math.min(low[p],low[a]);if(low[a]>=tin[p])(cut[p]||=[]).push(a);}
     }
    }
    if(cut[start]?.length===1)cut[start]=null;
   }
  }
  const seen=new Uint32Array(n+1),capacity=new Uint32Array(n+1);let stamp=0;
  let openRegion;
  function fillsWindow(mobile,reserve){
   if(reserve>=maxSlots)return true;
   if(mobile+reserve<maxSlots)return false;
   // A single connected parking area stays reachable from every post after
   // any one crate lands. Unique parked guards consume one slot apiece.
   if(openRegion===undefined){
    routes();
    openRegion=n>0&&comp.subarray(1).every(group=>group===comp[1])&&
     drops.every(id=>!cut[byKey[id+(deck[id]?A:0)]]);
   }
   return openRegion;
  }
  function count(ids,roleBits,reserve,emit,nodeKeys){
   if(!ids.length&&!input.fixedNodes?.length){
    for(let i=0;i<drops.length;i++)emit(drops[i],Math.min(slotsByDrop[i],reserve));
    return;
   }
   const posts=nodeKeys||postNodes(ids);
   if(posts.length+reserve>=maxSlots){
    const mobile=roleBits.reduce((sum,role)=>sum+Number(!!role),0);
    if(fillsWindow(mobile,reserve)&&new Set(posts).size===posts.length&&posts.every(count.hasSurface)){
     count.optimistic(maxSlots,emit);return;
    }
   }
   const guard=new Uint32Array(n+1),mobile=[],stranded=[],all=posts.map(key=>key%A);
   for(let i=0;i<all.length;i++){
    const id=all[i];
    if(!home[id])continue;
    const node=byKey[posts[i]];
    if(!node||transit[node]&&!roleBits[i])stranded.push(id);else if(roleBits[i])mobile.push(node);else guard[node]++;
   }
   // An originally stacked mover can keep its extra place for a nearby drop,
   // or travel for a distant one. It can contribute only once per drop.
   const shared=mobile.filter(v=>guard[v]||transit[v]);
   if(reserve>=maxSlots){
    // Enough reserves to fill every free surface at any one landing. A
    // second guard on a shared post and stranded units count in addition.
    const extra=stranded.slice();
    for(const v of shared)extra.push(keys[v]%A);
    for(const id of new Set(all)){
     for(const v of [byKey[id],byKey[id+A]])if(v)for(let j=1;j<guard[v];j++)extra.push(id);
    }
    for(let i=0;i<drops.length;i++){const id=drops[i];let count=slotsByDrop[i];for(const p of extra)if(inRange(id,p))count++;emit(id,count);}
    return;
   }
   routes();
   const total=new Uint32Array(n+1),prefix=new Uint32Array(n+1);
   for(const v of mobile){total[comp[v]]++;prefix[tin[v]]++;}
   for(let i=1;i<=n;i++)prefix[i]+=prefix[i-1];
   const subtree=v=>prefix[end[v]]-prefix[tin[v]-1];
   for(let i=0;i<drops.length;i++){
    const id=drops[i],center=byKey[id+(deck[id]?A:0)],isCut=center&&cut[center],main=comp[center];
    let stationary=0,slots=0,arrived=0;
    const groups=[];if(++stamp===0xffffffff){seen.fill(0);stamp=1;}
    const groupOf=v=>{
     let group=comp[v];
     if(isCut&&group===main)for(const child of isCut)if(tin[v]>=tin[child]&&tin[v]<=end[child]){group=child;break;}
     return group;
    };
    const add=v=>{
     if(guard[v]){stationary+=guard[v];return;}
     slots++;if(!mobile.length)return;
     const group=groupOf(v);
     if(seen[group]!==stamp){seen[group]=stamp;capacity[group]=0;groups.push(group);}capacity[group]++;
    };
    forEachSlot(i,add);
    for(const u of stranded)if(inRange(id,u))stationary++;
    let staying;
    for(const v of shared)if(inRange(id,keys[v]%A)){
     stationary++;
     const group=groupOf(v);staying??=new Map();staying.set(group,(staying.get(group)||0)+1);
    }
    for(const group of groups){
     let supply=total[group];
     if(isCut&&group===main){supply-=prefix[tin[center]]-prefix[tin[center]-1];for(const child of isCut)supply-=subtree(child);}
     else if(isCut&&comp[group]===main)supply=subtree(group);
     arrived+=Math.min(capacity[group],supply-(staying?.get(group)||0));
    }
    emit(id,stationary+Math.min(slots,arrived+reserve));
   }
  }
  count.optimistic=(total,emit)=>{for(let i=0;i<drops.length;i++)emit(drops[i],Math.min(total,slotsByDrop[i]));};
  count.fillsWindow=fillsWindow;
  count.maxSlots=maxSlots;
  count.postNodes=postNodes;
  count.spawnPosts=ids=>postNodes(ids).map((key,i)=>{
   const id=key%A;
   return (i<ids.length||input.vacantFixed)&&(!deck[id]||key>=A)?id:-1;
  });
  count.hasSurface=key=>!!byKey[key]&&!transit[byKey[key]];
  // Approximate cold start. Place guards near valuable catchments. For each
  // mobile vehicle, price the additional reachable parking slot in its island.
  // The scorer subsequently reopens the actual routes for every landing.
  count.seed=function(ordered,heat,mass,grid,blocks,quotas){
   const [guards,mobile,reserve]=quotas,limit=guards+mobile,remaining=Math.max(0,limit-(input.fixedNodes?.length||0));
   if(!remaining)return {ids:[],roles:[]};
   // Once reserves fill the window, blocking a drop changes its destination,
   // but adding a guard to that window cannot add one more recipient.
   if(!mobile&&reserve>=maxSlots){
    const capacity=new Uint32Array(A);
    for(let i=0;i<drops.length;i++)capacity[drops[i]]=slotsByDrop[i];
    const edgeSites=ordered.filter(id=>blocks[id]&&capacity[id]&&capacity[id]<maxSlots);
    const peak=edgeSites.reduce((best,id)=>best===undefined||mass[id]>mass[best]?id:best,undefined);
    if(peak!==undefined){
     // Neighbouring strips must be blocked together to send border drops
     // far enough inland. Rank each strip by the strongest nearby source.
     const reach=Math.min(radius-1,511),mid=Math.ceil(reach/2),offsets=[...new Set([-reach,-mid,0,mid,reach])],pressure=new Map();
     for(const id of edgeSites){
      const x=id%S,y=id>>>9;let weight=mass[id];
      for(const dy of offsets)for(const dx of offsets){
       const i=x+dx,j=y+dy;if(i<0||i>=S||j<0||j>=S)continue;
       const p=j*S+i;if(capacity[p]&&capacity[p]<=capacity[id])weight=Math.max(weight,mass[p]);
      }
      pressure.set(id,weight);
     }
     const distance=id=>Math.max(Math.abs((id%S)-(peak%S)),Math.abs((id>>>9)-(peak>>>9)));
     const edge=edgeSites.slice().sort((a,b)=>distance(a)-distance(b)||mass[b]-mass[a]||a-b);
     edgeSites.sort((a,b)=>pressure.get(b)-pressure.get(a)||mass[b]-mass[a]||a-b);
     const priority=[...new Set([...edgeSites,...ordered])],ids=priority.slice(0,remaining);
     return {ids,edge,priority,roles:ids.map(()=>0)};
    }
   }
   routes();
   const reward=new Float64Array(A),groups=new Map(),margins=new Map();
   const distinct=new Map();
   for(let i=0;i<drops.length;i++){
    const id=drops[i],slots=slotsByDrop[i],useful=Math.max(0,slots-reserve);
    reward[id]=Math.min(slots,mobile+reserve);
    if(!mobile||!useful||!mass[id])continue;
    distinct.clear();
    const add=v=>{const c=comp[v];distinct.set(c,(distinct.get(c)||0)+1);};
    forEachSlot(i,add);
    for(const [c,v] of distinct){
     let hist=margins.get(c);if(!hist)margins.set(c,hist=new Map());
     const cap=Math.min(v,useful,mobile);hist.set(cap,(hist.get(cap)||0)+mass[id]);
    }
   }
   // Occupying a poor parking spot can redirect its drop to a better
   // neighbour. Weight the difference by the original landing frequency.
   const shift=new Map();
   for(const id of ordered){
    let sum=0,hits=0,primary=false;
    if(blocks[id]&&mass[id]){
     const x=id%S,y=id>>>9,move=grid[id]&8?2:1;
     for(let j=Math.max(0,y-1);j<=Math.min(511,y+1);j++)for(let i=Math.max(0,x-1);i<=Math.min(511,x+1);i++){
      const p=j*S+i,b=grid[p];if(p===id||!(b&move)||primary&&!(b&4))continue;
      if(!primary&&(b&4)){primary=true;sum=0;hits=0;}
      sum+=reward[p];hits++;
     }
    }
    shift.set(id,blocks[id]?mass[id]*((hits?sum/hits:0)-reward[id]):0);
   }
   const stationary=Math.min(remaining,Math.round(remaining*guards/limit));
   const guardCost=id=>heat[id]+shift.get(id)-(blocks[id]?Math.min(guards,width*width-1)*mass[id]:0);
   const guardOrder=ordered.slice().sort((a,b)=>guardCost(b)-guardCost(a)||a-b);
   const ids=guardOrder.slice(0,stationary),used=new Set(ids),roles=ids.map(()=>0);
   for(const id of ordered)if(!used.has(id)){
    const c=comp[byKey[layers(id)]]||0;
    if(!groups.has(c))groups.set(c,[]);groups.get(c).push(id);
   }
   const seats=[];
   for(const [c,sites] of groups){
    const hist=margins.get(c);let gain=0;
    if(hist)for(const weight of hist.values())gain+=weight;
    sites.sort((a,b)=>shift.get(b)-shift.get(a)||heat[a]-heat[b]||a-b);
    for(let i=0;i<Math.min(remaining-stationary,sites.length);i++){
     seats.push({id:sites[i],gain,i});gain=Math.max(0,gain-(hist?.get(i+1)||0));
    }
   }
   seats.sort((a,b)=>b.gain-a.gain||shift.get(b.id)-shift.get(a.id)||heat[a.id]-heat[b.id]||a.i-b.i||a.id-b.id);
   for(const seat of seats.slice(0,remaining-stationary)){ids.push(seat.id);roles.push(1);}
   return {ids,roles};
  };
  return count;
 }
 const api={parking};root.CrateFormationRally=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
