'use strict';
const assert = require('node:assert/strict');
const {parking} = require('./formation-rally.js');
const worker = require('./region-formation-worker.js');
const solver = require('./toy-live/solver.js'), finite = require('./finite-retry.js'), opening = require('./opening-probability.js');
const area=512**2, cell=(x,y)=>512*y+x, close=(a,b)=>assert(Math.abs(a-b)<1e-9,`${a} != ${b}`);
const statuses=new Uint8Array(area);
const all=[];
for(let y=1;y<=5;y++)for(let x=1;x<=5;x++){all.push(cell(x,y));statuses[cell(x,y)]=1;}
const surfaces=all.flatMap(id=>[id,0,0]);
function coverage(input,radius,ids,roles,reserve){
 const found=new Map();
 parking(input,radius,statuses)(ids,roles,reserve,(id,n)=>found.set(id,n));
 return found;
}
// Flood-fill without crossing the crate. Match each arrival to a distinct
// destination in the surrounding window, excluding the pickup coordinate.
function oracle(home,drop,radius,ids,roles,reserve){
 const allowed=new Set(home),near=id=>id!==drop&&Math.abs((id&511)-(drop&511))<radius&&Math.abs((id>>>9)-(drop>>>9))<radius;
 const guard=new Set(ids.filter((id,i)=>!roles[i]&&allowed.has(id)));
 const slots=home.filter(id=>!guard.has(id)&&near(id)),options=[];
 ids.forEach((id,i)=>{
  if(!roles[i]||!allowed.has(id))return;
  const queue=[id],seen=new Set(queue);
  for(let j=0;j<queue.length;j++){const at=queue[j];if(at===drop&&at!==id)continue;
   for(const dx of [-1,0,1])for(const dy of [-1,0,1]){
    const dest=at+dx+512*dy;
    if(dx&&dy&&(!allowed.has(at+dx)||!allowed.has(at+512*dy)))continue;
    if(allowed.has(dest)&&!seen.has(dest)){seen.add(dest);queue.push(dest);}
   }
  }
  options.push(slots.filter(s=>seen.has(s)));
 });
 for(let i=0;i<reserve;i++)options.push(slots);
 const assigned=new Map();
 function match(unit,tried){
  for(const tile of options[unit])if(!tried.has(tile)){tried.add(tile);
   if(!assigned.has(tile)||match(assigned.get(tile),tried)){assigned.set(tile,unit);return true;}
  }
  return false;
 }
 options.forEach((_,i)=>match(i,new Set()));
 return assigned.size+[...guard].filter(near).length;
}
// Exercise summed-area counts and lazy enumeration, including map edges,
// stacked bridge surfaces, and cells that can be crossed but not parked on.
{
 const home=[],surfaces=[],upper=[],transitOnly=[],expectedNodes=[];
 const status=new Uint8Array(area),radius=12,guard=cell(1,1);
 for(let y=0;y<30;y++)for(let x=0;x<30;x++){
  const id=cell(x,y);home.push(id);status[id]=1;surfaces.push(id,0,0);
  if(x===3)transitOnly.push(id);else expectedNodes.push(id);
  if(y===4){surfaces.push(id+area,4,0);upper.push(id);expectedNodes.push(id);}
 }
 const park=parking({homeCells:home,surfaces,deckCells:upper,transitOnly},radius,status);
 const near=(a,b)=>a!==b&&Math.abs((a&511)-(b&511))<radius&&Math.abs((a>>>9)-(b>>>9))<radius;
 const counts=new Map();park([],[],10000,(id,n)=>counts.set(id,n));
 for(const id of home)assert.equal(counts.get(id),expectedNodes.filter(node=>near(id,node)).length);
 assert.equal(park.maxSlots,Math.max(...counts.values()));
 for(let pass=0;pass<2;pass++)park([guard],[0],0,(id,n)=>assert.equal(n,Number(near(id,guard))));
}
const fragments=[cell(1,2),cell(3,2),cell(4,2),cell(3,3)];
let input={surfaces,deckCells:[],homeCells:fragments};
assert.equal(coverage(input,1,[cell(1,2)],[1],0).get(cell(3,2)),0,'outside shortcut');
assert.equal(coverage(input,2,[],[],20).get(cell(3,2)),2,'outside parking slots');
assert.equal(coverage(input,3,[],[],2).get(cell(3,2)),2,'one reserve across islands');
assert(!coverage(input,3,[],[],1).has(cell(2,2)),'outside landing');
assert.equal(coverage(input,2,[cell(2,2)],[1],0).get(cell(3,2)),0,'outside participants');
const bridge=[cell(2,3),cell(3,3),cell(4,3)],deck=bridge[1]+area;
input={surfaces:[bridge[0],4,0,deck,4,0,bridge[1],0,0,bridge[2],0,0],deckCells:[bridge[1]],homeCells:bridge};
assert.equal(coverage(input,1,[bridge[0]],[1],0).get(bridge[2]),0,'no deck to river shortcut');
assert.equal(coverage(input,1,[bridge[0],bridge[2]],[1,1],20).get(bridge[1]),0,'exclude both layers of the crate coordinate');
assert.equal(coverage(input,2,[],[],10).get(bridge[0]),2,'both layers of a neighbouring bridge coordinate remain available');
// No unit, participating or not, can turn a one-cell lane into an obstacle.
// Guards and nonparticipants still occupy parking slots on their own layer.
{
 const [a,b,c,d,e]=all.slice(0,5),lane={surfaces,homeCells:[a,b,c,d,e],deckCells:[],transitOnly:[c]};
 const laneParking=parking(lane,2,statuses);
 assert(!laneParking.fillsWindow(25,0),'a crate can split the passage');
 assert(laneParking.fillsWindow(0,25),'reserves may enter either side');
 assert.equal(coverage(lane,2,[a,b],[1,0],0).get(e),1,'a mover can pass through occupied terrain to the tile beside the crate');
 assert.equal(coverage(lane,1,[],[],3).get(c),0);
 assert.equal(coverage(lane,1,[a,b],[1,0],3).get(b),0);
 assert.equal(coverage(lane,2,[a,a],[1,1],0).get(c),1,'a landed crate blocks the far side');
 assert.equal(coverage(lane,2,[b,b],[1,0],0).get(e),1,'a mover stacked with a guard can leave');
 assert.equal(coverage(lane,2,[a,a,b],[0,1,0],0).get(b),2,'a stacked mover can stay, counting once');
 const blocked={...lane,surfaces:surfaces.filter((_,i)=>surfaces[i-i%3]!==c)};
 assert.equal(coverage(blocked,2,[a],[1],0).get(e),0,'permanent blocker');
 const cliff={...lane,surfaces:lane.homeCells.flatMap(id=>[id,id===c?4:0,0])};
 assert.equal(coverage(cliff,2,[a],[1],0).get(e),0,'impassable height');
 const square=[a,b,a+512,b+512],diagonal={surfaces,homeCells:square,deckCells:[]};
 const whole=parking(diagonal,2,statuses);
 assert(whole.fillsWindow(2,1));assert(!whole.fillsWindow(2,0));
 assert(!parking({surfaces,homeCells:fragments,deckCells:[]},2,statuses).fillsWindow(25,0));
 const diagonalRoute={...diagonal,homeCells:[...square,b+513]};
 assert.equal(coverage(diagonalRoute,2,[a,b,a+512],[1,0,0],0).get(b+513),2,'corner with two guards');
 assert.equal(coverage({...diagonalRoute,transitOnly:[b,a+512]},2,[a],[1],0).get(b+513),1,'occupied flank cells');
}
let seed=0x319ee;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
for(let trial=0;trial<60;trial++){
 const home=all.filter(()=>random()>.35),radius=1+trial%3,ids=home.filter(()=>random()<.4),roles=ids.map(()=>+(random()>.45)),reserve=trial%4;
 input={surfaces,deckCells:[],homeCells:home};
 const values=coverage(input,radius,ids,roles,reserve);
 for(const drop of home.filter(id=>!ids.includes(id)))assert.equal(values.get(drop),oracle(home,drop,radius,ids,roles,reserve),JSON.stringify({trial,drop,ids,roles}));
}
// Each three-tile strip has two destinations after excluding its crate.
{
 const left=all.filter(id=>(id>>>9)===1&&(id&511)<=3),right=left.map(id=>id+2048),area=[...left,...right];
 const masses=new Float64Array(statuses.length);for(const id of area)masses[id]=left.includes(id)?5:1;
 const p=parking({surfaces,homeCells:area,deckCells:[]},3,statuses);
 const start=p.seed(area,masses,masses,new Uint8Array(statuses.length),new Uint8Array(statuses.length),[0,4,0]);
 assert.equal(start.ids.filter(id=>left.includes(id)).length,2);assert.equal(start.ids.length,4);
 const id=left[1],result=coverage({surfaces,homeCells:area,deckCells:[]},3,[id,id,id],[0,0,1],50);
 assert.equal(result.get(left[0]),4,'saturated reserves with two stacked guards and a stranded mobile');
}
console.log('PASS hard area boundary, bridge layers and 60 irregular regions compared with independent per-unit routes and parking assignments.');
// Compare all probability policies against complete recomputation for each plan.
const grid=new Uint8Array(area),blocks=new Uint8Array(area),headers=new Int32Array(all.length*6),multipliers=new Float64Array(area);
const cells=all.map((id,i)=>{grid[id]=5;blocks[id]=1;headers[6*i]=id;return {x:id&511,y:id>>>9,land:0,candidate:true,track:true,float:false,primary:true,status:'crate'};});
const full=g=>solver.calculate(solver.search(g,5),cells,25,()=>{},3),data={metadata:{size:[0,0,3,3]},probability:full(grid).probability,packed:{grid,statuses},geometry:{headers}};
const home=[cell(1,1),cell(2,1),cell(3,1),cell(4,1),cell(1,3),cell(2,3),cell(3,3),cell(4,3)];
const rally={surfaces,homeCells:home,deckCells:[],quotas:[1,1,2]};
const base={limit:2,radius:2,candidates:home,blocks,multipliers,data,rally};
// Re-solve every possible prefix from scratch: finite-retry landings plus
// independent route matching for movers and reserves on the two islands.
{
 const posts=home.map((id,i)=>({id,node:id,unit:'u'+i,mobile:i%3===0,blocks:true}));
 const layered=[...posts.map(p=>({...p,mobile:false})),{id:home[0],node:home[0]+area,unit:'deck',mobile:false,blocks:true}];
 layered[0].blocks=false;
 function checkOrder(sites,reserve,upper=false){
  const layers=upper?[...surfaces,home[0]+area,4,0]:surfaces;
  const result=worker.createScorer({mode:'regular',radius:2,placementPosts:sites,blocks,data,
   rally:{surfaces:layers,homeCells:home,deckCells:upper?[home[0]]:[],quotas:[sites.filter(p=>!p.mobile).length,sites.filter(p=>p.mobile).length,reserve]}}).placementOrder();
  const chosen=[],remaining=sites.slice();
  function value(trial){
   const g=grid.slice();for(const p of trial)if(p.blocks)g[p.id]&=~3;
   const free=sites.length+reserve-trial.length,solved=full(g),coef=solved.probability.exact.coefficients,nums=coef.map(c=>BigInt(c.numerator));
   const denom=coef.reduce((s,c,i)=>s+(c.n===coef[0].n?nums[i]:0n),0n);
   return home.reduce((sum,id)=>{
    const near=p=>p!==id&&Math.abs((id&511)-(p&511))<2&&Math.abs((id>>>9)-(p>>>9))<2;
    const guards=trial.filter(p=>near(p.id));
    const count=upper?guards.length+Math.min(free,home.filter(near).length+Number(near(home[0]))-new Set(guards.map(p=>p.node)).size):
     oracle(home,id,2,trial.map(p=>p.id),trial.map(p=>p.mobile),free);
    const n=(solved.results.get(id)?.terms||[]).reduce((s,[i,k])=>s+nums[i]*BigInt(k),0n);
    return sum+count*finite.ratio(n,denom)/9;
   },0);
  }
  for(const unit of result){
   const chooseMobile=chosen.length>=sites.filter(p=>!p.mobile).length;
   const values=remaining.map(p=>Boolean(p.mobile)===chooseMobile?value([...chosen,p]):-Infinity),index=values.findIndex(v=>v>=Math.max(...values)-1e-10);
   assert.equal(unit,remaining[index].unit);chosen.push(...remaining.splice(index,1));
  }
  assert.equal(remaining.length,0);
  return result;
 }
 checkOrder(posts,0);checkOrder(posts,25);
 checkOrder(posts,2);checkOrder(posts.map(p=>({...p,mobile:true})),1);
 const guards=posts.map(p=>({...p,mobile:false}));
 for(const [sites,reserve,deck] of [[guards,0,false],[layered,2,true]]){
  const visual=sites.slice().sort((a,b)=>a.id-b.id||Number(b.blocks)-Number(a.blocks));
  const reference=checkOrder(visual,reserve,deck);
  // Pin the last participant, including the deck unit above a ground unit.
  // The shared scorer and an independent full-map replay must pick the same
  // guard prefix for every quota, even after the quota shrinks and grows.
  const fixed=sites.at(-1),rest=sites.slice(0,-1),ids=rest.map(p=>p.id);
  const scope={...rally,quotas:[1,sites.length-1,reserve],vacantFixed:true,fixedNodes:[fixed.node],
   originalNodes:rest.map(p=>p.node),deckCells:deck?[home[0]]:[],surfaces:deck?[...surfaces,home[0]+area,4,0]:surfaces};
  const ranked=worker.createScorer({...base,mode:'regular',rally:scope,fixed:[fixed.id]});
  for(const held of [1,sites.length-1,0,3,sites.length]){
   const keep=new Set(reference.slice(0,held));
   assert.deepEqual(ranked.rankedRoles(ids,held,reserve),sites.map(p=>Number(!keep.has(p.unit))));
  }
 }
 const four=[posts[0],posts[1],posts[3],posts[4]];
 checkOrder(four,0);checkOrder(four,20);
 // Change posts, order and reserve across calls on one scorer. In particular,
 // an undeployed post can disappear into reserve while keeping the total.
 const reuse=worker.createScorer({...base,mode:'regular'});
 for(const [sites,reserve] of [[guards,0],[guards.slice(1),1],[guards.slice(0,6),2],[guards.slice(1),0],[guards,0]]){
  const order=checkOrder(sites,reserve),shuffled=sites.slice().reverse(),ids=shuffled.map(p=>p.id);
  const held=3,selected=new Set(order.slice(0,held));
  assert.deepEqual(reuse.rankedRoles(ids,held,reserve),shuffled.map(p=>Number(!selected.has(p.unit))));
 }
 console.log('PASS shared placement sequence against independent landings and rally matching at every step, including saturation and bridge levels');
}
const scorers=['regular','opening','difference'].map(mode=>worker.createScorer({...base,mode}));
const maxima=[-Infinity,-Infinity,-Infinity],guardMax=maxima.slice();
const mobileScorer=worker.createScorer({...base,mode:'regular',rally:{...rally,quotas:[0,2,0]}});
const guardScorers=['regular','opening','difference'].map(mode=>worker.createScorer({...base,mode,rally:null,guardHome:home}));
// Full probability rebuild after one mobile leaves its original square.
// All participating vehicles remain in their home components for pickup.
function nextValues(g,region,r,ids,roles,reserve){
 const regular=full(g),coeff=regular.probability.exact.coefficients,nums=coeff.map(c=>BigInt(c.numerator));
 const denom=coeff.reduce((s,c,i)=>s+(c.n===1?nums[i]:0n),0n);
 const model=opening.drain(opening.prepare({maximum:5,grid:g,statuses,limit:3})),frame=opening.drain(opening.mean(model,1));
 const ref=opening.drain(opening.reference(model,1,frame)).probability;
 let rd=0,od=0;
 for(const id of region){
  const recipients=oracle(region,id,r,ids,roles,reserve)/(2*r-1)**2;
  const n=(regular.results.get(id)?.terms||[]).reduce((s,[i,k])=>s+nums[i]*BigInt(k),0n);
  rd+=recipients*finite.ratio(n,denom);od+=recipients*frame.values[id]/ref;
 }
 return [rd,od,od-rd];
}
for(const first of home)for(const second of home.filter(id=>id!==first)){
 const ids=[first,second],roles=[0,1],g=grid.slice();ids.forEach(id=>g[id]&=~3);
 const result=full(g),coef=result.probability.exact.coefficients,nums=coef.map(c=>BigInt(c.numerator)),denom=coef.reduce((sum,c,i)=>sum+(c.n===coef[0].n?nums[i]:0n),0n);
 const o=opening.drain(opening.prepare({maximum:5,grid:g,statuses,limit:3})),mean=opening.drain(opening.mean(o,1)),ref=opening.drain(opening.reference(o,1,mean)).probability;
 let regular=0,firstFrame=0;
 const retained=[[0,0],[0,0],[0,0]],staticScore=[0,0,0];
 for(const drop of home.filter(id=>!ids.includes(id))){
  const n=oracle(home,drop,2,ids,roles,2),terms=result.results.get(drop)?.terms||[];
  const rd=finite.ratio(terms.reduce((s,[i,k])=>s+nums[i]*BigInt(k),0n),denom)/9,od=mean.values[drop]/ref/9;
  regular+=n*rd;firstFrame+=n*od;
  ids.forEach((id,j)=>{
   if(Math.abs((id&511)-(drop&511))>=2||Math.abs((id>>>9)-(drop>>>9))>=2)return;
   [rd,od,od-rd].forEach((v,i)=>{retained[i][j]+=Math.abs(v);staticScore[i]+=v;});
  });
 }
 mobileScorer.standingCosts(ids).forEach((value,i)=>close(value,retained[0][i]));
 const expected=[regular,firstFrame,firstFrame-regular];
 const reopened=g.slice();reopened[second]=grid[second];
 const after=nextValues(reopened,home,2,ids,roles,2);
 scorers.forEach((s,i)=>{
  close(s.score(ids,roles),expected[i]);s.standingCosts(ids).forEach((v,j)=>close(v,retained[i][j]));
  const loss=expected[i]-after[i];close(s.vacancyCosts(ids,roles,2,true)[1],loss);close(s.score(ids,roles),expected[i]);
  // Choose the first guard independently while the other vehicle is a reserve.
  const guardValue=id=>{const g=grid.slice();g[id]&=~3;return nextValues(g,home,2,[id],[0],3)[i];};
  const lead=guardValue(first)-guardValue(second);
  if(lead>1e-10||Math.abs(lead)<=1e-10&&first<second)maxima[i]=Math.max(maxima[i],expected[i]);
  close(guardScorers[i].score(ids),staticScore[i]);guardMax[i]=Math.max(guardMax[i],staticScore[i]);
  guardScorers[i].standingCosts(ids).forEach((value,j)=>close(value,retained[i][j]));
 });
}
['regular','opening','difference'].forEach((mode,i)=>{
 const engine=worker.optimizer({...base,mode});while(!engine.step()){}const best=engine.result();
 close(best.value,maxima[i]);
 const guard=worker.optimizer({...base,mode,guardHome:home,rally:null});
 while(!guard.step()){}close(guard.result().value,guardMax[i]);assert.equal(guard.result().ids.length,2);
 assert.equal(best.roles.filter(x=>x===0).length,1);assert.equal(best.ids.length,2);
});
// The merged action starts with the current units but can leave their
// neighbourhood. Against an exhaustive reference, the optimum is unrestricted.
{
 const start=[home[0],home[1]],e=worker.optimizer({...base,mode:'regular',initial:start,rearrange:true});
 assert.deepEqual(e.result().ids,start);
 while(!e.step()){}close(e.result().value,maxima[0]);
}
const reserveOnly=worker.optimizer({...base,mode:'regular',limit:0,rally:{...rally,quotas:[0,0,4]}});
while(!reserveOnly.step()){}assert.deepEqual(reserveOnly.result().ids,[]);assert(reserveOnly.result().value>0);
console.log('PASS full-map recomputation of score and departure loss for 56 assignments in all three policies, lexicographic optima, pure guards and reserve-only scoring.');
// A poor four-guard starting formation must be able to move beyond one
// replacement. Restrict landings to the last row while all posts remain legal.
const bottom=all.slice(-5),onlyBottom=grid.slice();
for(const id of all)if(!bottom.includes(id))onlyBottom[id]&=~3;
const coldData={...data,packed:{grid:onlyBottom,statuses},probability:full(onlyBottom).probability};
const weights=new Float64Array(area);for(const id of bottom)weights[id]=5;
const starting=all.slice(0,4),wide={...base,data:coldData,mode:'regular',blocks:new Uint8Array(area),candidates:all,radius:2,limit:4,multipliers:weights,
 initial:starting,guardHome:all,rally:null,rearrange:true};
const shared=worker.optimizer(wide,random);assert.deepEqual(shared.result().ids,starting);
for(let i=0;i<90;i++)shared.step();
assert(shared.result().value>0&&shared.result().ids.filter(id=>!starting.includes(id)).length>=3,'unrestricted lane can replace more than one original');
const mobileOnly=worker.optimizer({...wide,rally:{...rally,homeCells:all,quotas:[0,4,0]}},random);
const mobileScore=mobileOnly.result().value;for(let i=0;i<70;i++)mobileOnly.step();
close(mobileOnly.result().value,mobileScore);assert.deepEqual(mobileOnly.result().ids,starting,'equivalent arrangements retain originals');
// Inspect the first published candidate, before independent search or enumeration.
{
 const [a,b,c,d]=bottom,old={ids:[a,b,c],roles:[0,0,1]};
 const fixture=(quotas,autoAllocate=false,extra={})=>({...wide,initial:[],initialGuards:[],history:[old],
  autoAllocate,tolerance:0,rally:{...rally,homeCells:all,quotas},limit:autoAllocate?quotas.reduce((a,b)=>a+b):quotas[0]+quotas[1],...extra});
 const coord=ids=>Array.from(ids).sort((a,b)=>a-b);
 for(const q of [[3,0,8],[1,2,2],[0,3,1],[2,1,0]]){
  const cfg=fixture(q),p=worker.optimizer(cfg).result(),s=worker.createScorer(cfg);
  assert.deepEqual(coord(p.ids),coord(old.ids));assert.equal(p.roles.filter(Boolean).length,q[1]);close(p.value,s.score(p.ids,p.roles,q[2]));
 }
 const more=fixture([3,1,0],false,{initial:[d]});
 const added=worker.optimizer(more).result();assert.deepEqual(coord(added.ids),coord([...old.ids,d]));
 const fewer=worker.optimizer(fixture([2,0,1])).result();assert.deepEqual(coord(fewer.ids),coord([a,b]));
 const onlyGuards=worker.optimizer({...more,rally:null,history:[old.ids]}).result();assert.deepEqual(coord(onlyGuards.ids),coord([...old.ids,d]));
 for(const reserve of [12,7,1,0]){
  const cfg=fixture([0,0,3+reserve],true),p=worker.optimizer(cfg).result(),s=worker.createScorer(cfg);
  assert.deepEqual(coord(p.ids),coord(old.ids));assert.equal(p.quotas[2],reserve);
  close(p.value,s.score(p.ids,p.roles,reserve));
 }
 const capped=worker.optimizer(fixture([0,0,2],true)).result();
 assert.deepEqual(coord(capped.ids),coord([a,b]));assert.equal(capped.quotas[2],0);
 const cfg=fixture([0,0,6],true,{history:[],initial:[a],initialGuards:[a]});
 const engine=worker.optimizer(cfg),before=engine.result();engine.checkLayout(old);
 const s=worker.createScorer(cfg),roles=s.rankedRoles(old.ids,2,3);
 assert(engine.result().peakValue>=s.score(old.ids,roles,3)-1e-10);assert(engine.result().tested>before.tested);
 const seeds=(total,previous,initial=[])=>Array.from(worker.warmLayouts(fixture([0,0,total],true,{history:[{...old,total:previous}],initial}),
  {ordered:[a,b,c,d],seedOrder:[d,c,b,a],merit:()=>0}).starts);
 const up=seeds(4,3,[d]);assert(up.some(p=>p.ids.length===4&&p.ids.includes(d)&&p.guards===2));
 assert(up.some(p=>p.ids.length===4&&p.guards===3));
 const down=seeds(5,6);assert.deepEqual(down.map(p=>p.ids.length),[3,2]);
 const reserves=worker.optimizer(fixture([0,0,7],true,{history:[{ids:[],roles:[],total:9},old]})).result();
 assert.deepEqual(reserves.quotas,[0,0,7]);
 const drafts=worker.warmLayouts(fixture([0,0,5],true),{ordered:[a,b,c,d],seedOrder:[d,c,b,a],merit:()=>0});
 assert.deepEqual([...drafts.edits({ids:[d],roles:[1]},old)].map(p=>coord(p.ids)),[[d],coord([a,b,c,d])]);
 console.log('PASS first feasible warm layouts for increased totals, fixed role changes, manually added units, reserve reductions and live checks');
}
const zero=worker.optimizer({...base,mode:'regular',rally:null,guardHome:home,radius:1});
while(!zero.step()){}close(zero.result().value,0);assert.equal(zero.result().ids.length,2);
// At saturation, posts near an edge are useful when blocking a landing
// transfers its probability to a window with more in-region parking slots.
{
 const units=all.slice(6,10),roles=units.map(()=>0),home={surfaces,homeCells:all,deckCells:[]};
 const empty=coverage(home,3,[],[],25),guarded=coverage(home,3,units,roles,25);
 for(const id of all)if(!units.includes(id))assert.equal(guarded.get(id),empty.get(id));
 assert.equal(empty.get(cell(1,1)),8);assert.equal(empty.get(cell(3,3)),24);
 for(const supply of [24,25,200])assert.equal(coverage(home,3,[],[],supply).get(cell(3,3)),24);
 const cfg={...base,mode:'regular',limit:4,radius:3,candidates:all,initial:all.slice(0,9),initialGuards:units,rearrange:true,rally:{...home,quotas:[4,0,25]}};
 const engine=worker.optimizer(cfg,random),exact=worker.createScorer(cfg);
 assert(engine.result().value+1e-10>=exact.score(units,roles),'warm start retains labelled garrison as an option');
 for(let i=0;i<350;i++){
  engine.step();const best=engine.result();
  assert.equal(best.ids.length,4,'marginal probes cannot be published');assert.equal(new Set(best.ids).size,4);
 }
 const best=engine.result();close(best.value,exact.score(best.ids,best.roles));
}
// Exhaustively rank every role assignment with a pinned vehicle at four
// different deployment counts. Tightening the tolerance must recover the peak.
{
 const fixed=[home[0]],candidates=home.slice(1,5),total=4;
 const cfg={...base,fixed,candidates,mode:'regular',autoAllocate:true,tolerance:.5,limit:3,
  rally:{...rally,fixedNodes:fixed,quotas:[2,1,1]}};
 const engine=worker.optimizer(cfg),scorer=worker.createScorer(cfg),plans=[];
 for(let mask=0;mask<16;mask++){
  const ids=candidates.filter((_,j)=>mask>>j&1),n=ids.length+1;if(n>total)continue;
  for(let mobile=0;mobile<=n;mobile++){
   const roles=scorer.rankedRoles(ids,n-mobile,total-n);
   plans.push({value:scorer.score(ids,roles,total-n),reserve:total-n,mobile});
  }
 }
 let peak=engine.result().peakValue;
 while(!engine.step()){
  const p=engine.result();assert(p.peakValue>=peak&&p.value>=p.peakValue*.995);peak=p.peakValue;
  assert.equal(p.quotas.reduce((s,v)=>s+v,0),total);assert.equal(p.roles.length,p.ids.length+1);
 }
 for(const pct of [0,0.5,5,50,100,0]){
  engine.setTolerance(pct);
  const p=engine.result(),top=Math.max(...plans.map(v=>v.value));close(p.peakValue,top);
  const floor=top*(1-pct/100),ref=plans.filter(v=>v.value>=floor-1e-10).sort((a,b)=>b.reserve-a.reserve||a.mobile-b.mobile||b.value-a.value)[0];
  assert.deepEqual(p.quotas,[total-ref.reserve-ref.mobile,ref.mobile,ref.reserve]);close(p.value,ref.value);
 }
 engine.setTolerance(100);assert.deepEqual(engine.result().quotas,[1,0,3]);
 for(const mask of [1,2,4,3,5,6,7]){
  const allowed=plans.filter(p=>[total-p.reserve-p.mobile,p.mobile,p.reserve].every((n,i)=>!(mask&(1<<i))||n===cfg.rally.quotas[i]));
  const target=Math.max(...allowed.map(p=>p.value));
  const locked=worker.optimizer({...cfg,quotaLocks:mask,history:[{ids:[],roles:[]}]});
  do{
   const p=locked.result(),counts=p.quotas;
   assert(counts.every((n,i)=>!(mask&(1<<i))||n===cfg.rally.quotas[i]),JSON.stringify({mask,counts}));
  }while(!locked.step());
  close(locked.result().peakValue,target);
  locked.checkLayout({ids:[],roles:[]});close(locked.result().peakValue,target);
 }
 console.log('PASS locked counts and optimal scores against enumeration for all seven role-lock combinations');
 console.log('PASS variable deployment and pinned units, reserve then guard priority, one non-compounding tolerance and live re-selection.');
}
// A pinned starting post can still be a mobile role after the crate spawns.
const fixed=all.slice(0,20),pinnedGrid=grid.slice();for(const id of fixed)pinnedGrid[id]&=~3;
const pinned={...base,mode:'regular',limit:0,fixed,candidates:[],data,
 rally:{...rally,homeCells:all,vacantFixed:true,fixedNodes:fixed,quotas:[10,10,25]}};
const first=worker.optimizer(pinned).result(),scorer=worker.createScorer(pinned);
const costs=scorer.vacancyCosts([],first.roles,25),reversed=first.roles.map(v=>1-v);
for(const [i,id] of fixed.entries()){
 const opened=pinnedGrid.slice();opened[id]=grid[id];close(costs[i],first.value-nextValues(opened,all,2,fixed,first.roles,25)[0]);
}
const referencePosts=fixed.map((id,i)=>({id,node:id,unit:i,blocks:true,mobile:false}));
const order=worker.createScorer({...pinned,placementPosts:referencePosts,rally:{...pinned.rally,fixedNodes:[]}}).placementOrder();
assert.deepEqual(order.map(i=>first.roles[i]),[...Array(10).fill(0),...Array(10).fill(1)]);
close(first.value,scorer.score([],first.roles));
console.log('PASS pinned positions use the shared placement order: the ten largest numbers rally.');

// A second blocker keeps the drop closed. Ground units under a high bridge
// do not block its deck, including when fixed and movable copies share a tile.
{
 const post=cell(1,1),cfg={...base,mode:'regular',fixed:[post],rally:{...rally,homeCells:all,vacantFixed:true,
  deckCells:[post],surfaces:[...surfaces,area+post,4,0],originalNodes:[post],fixedNodes:[area+post],quotas:[0,2,25]}};
 const mixed=worker.createScorer(cfg),costs=mixed.vacancyCosts([post],[1,1],25);
 close(costs[0],0);assert(Math.abs(costs[1])>1e-6);
 const stacked=worker.createScorer({...cfg,rally:{...cfg.rally,originalNodes:[area+post]}});
 assert.deepEqual(stacked.vacancyCosts([post],[1,1],25),[0,0]);
}
{
 // Exercise two independent worker lifetimes writing the same persisted condition.
 const fs=require('node:fs'),vm=require('node:vm');
 let saved;
 const ctx={localStorage:{getItem:()=>saved,setItem:(_,v)=>saved=v}};
 const load=()=>{const sandbox={...ctx};vm.runInNewContext(fs.readFileSync(require.resolve('./region-formation.js'),'utf8')
  .replace('root.CrateRegionFormation={create}','root.CrateRegionFormation={remember}'),sandbox);return sandbox.CrateRegionFormation.remember;};
 const base={area:'map/r1',context:'same',type:'MTNK',radius:3,historyKey:'auto',auto:true,rally:true,fixedIds:[],tolerance:1,limit:2};
 const write=(ids,allocation,value,peakValue,peakPlan)=>load()({...base,ids,allocation,roles:ids.map(()=>0),value,peakValue,peakPlan});
 saved=JSON.stringify([{...base,ids:[],roles:[],quotas:[0,0,2],roleRule:'placement-order-v1',value:150,peakValue:150}]);
 write([51],[1,0,1],99,100,{ids:[52,53],roles:[0,0]});
 write([],[0,0,2],90,90,null);
 assert.deepEqual(JSON.parse(saved)[0].ids,[51]);assert.equal(JSON.parse(saved)[0].peakValue,100);
 write([],[0,0,2],99.3,99.3,null);
 assert.deepEqual(JSON.parse(saved)[0].ids,[]);assert.deepEqual(JSON.parse(saved)[0].peakPlan.ids,[52,53]);
 write([60,61],[2,0,0],103,103,null);
 assert.deepEqual(JSON.parse(saved)[0].ids,[60,61]);assert.equal(JSON.parse(saved)[0].peakValue,103);
 for(const auto of [false,true]){
  const j={...base,auto,movable:[],roles:[0,1],allocation:[1,1,0],quotas:[1,1,0],value:100,peakValue:100};
  saved=JSON.stringify([{...j,value:150,ids:[88,89],departureLoss:0}]);
  load()({...j,ids:[70,71]});
  load()({...j,ids:[72,73],value:99});
  assert.deepEqual(JSON.parse(saved)[0].ids,[70,71]);
  load()({...j,ids:[74,75],value:101});assert.deepEqual(JSON.parse(saved)[0].ids,[74,75]);
 }
 console.log('PASS automatic allocation history preserves the peak and the preferred qualifying allocation across restarts');
}
{
 const vm=require('node:vm'),fs=require('node:fs'),base='crate-atlas.formation-history.v1',records={};
 const sandbox={localStorage:{getItem:key=>JSON.stringify(records[key]||[])}};
 vm.runInNewContext(fs.readFileSync(require.resolve('./region-formation.js'),'utf8')
  .replace('root.CrateRegionFormation={create}','root.CrateRegionFormation={previousPlans}'),sandbox);
 const j={area:'map/r1',context:'new',board:'board',type:'MTNK',radius:3,dropTerrain:'land',policy:'regular',auto:false,rally:true,quotas:[2,1,3],historyKey:base+'.rally'};
 const row={...j,context:'old',mode:'regular',value:100};
 records[base+'.maximum']=[{...row,ids:[6,7,8],roles:[0,0,1],quotas:[2,1,4],limit:7}];
 records[base+'.auto']=[{...row,ids:[4],roles:[0],quotas:[1,0,20],limit:21}];
 records[base]=[{...row,ids:[2],quotas:null,limit:1}];
 const seeds=JSON.parse(JSON.stringify(sandbox.CrateRegionFormation.previousPlans(j)));
 assert.deepEqual(seeds[0],{ids:[6,7,8],roles:[0,0,1],total:7});
 assert(seeds.some(p=>p.ids.includes(4))&&seeds.some(p=>p.ids.includes(2)));
 console.log('PASS nearest neighbouring Max, manual guards and automatic history are available across quota modes');
}

// At a coast, reward eligibility must never remove a parking space or a transit route.
{
 const flags=grid.slice(),coast=cells.map(c=>{
  const wet=c.x===3;
  flags[cell(c.x,c.y)]=wet?14:5;
  return {...c,land:wet?2:0,track:!wet,float:wet};
 });
 const solve=g=>solver.calculate(solver.search(g,5),coast,25,()=>{},3);
 const board={...data,packed:{grid:flags,statuses},multiplierBasis:'absolute',probability:solve(flags).probability};
 const scope={...rally,homeCells:all},posts=[cell(2,3),cell(4,4)],roles=[0,1],changed=flags.slice();
 for(const id of posts)changed[id]&=~3;
 const result=solve(changed),scores={};
 for(const terrain of ['land','water','all']){
  const engine=worker.createScorer({...base,data:board,rally:scope,candidates:all,mode:'regular',dropTerrain:terrain});
  const guard=worker.createScorer({...base,data:board,rally:null,guardHome:all,candidates:all,mode:'regular',dropTerrain:terrain});
  let expected=0,fixed=0;
  for(const id of all){
   if(terrain==='land'&&(flags[id]&8)||terrain==='water'&&!(flags[id]&8))continue;
   const multiplier=(result.results.get(id)?.probability||0)*25;
   expected+=multiplier*oracle(all,id,2,posts,roles,2)/9;
   fixed+=multiplier*oracle(all,id,2,posts,[0,0],0)/9;
  }
  scores[terrain]=engine.score(posts,roles,2);close(scores[terrain],expected);close(guard.score(posts),fixed);
 }
 assert(scores.land>0&&scores.water>0);close(scores.all,scores.land+scores.water);
 console.log('PASS coastal land and water rewards partition the complete formation score for mixed and guard-only layouts');
}

// Compare every displayed number with the full candidate replay. One unreachable
// retry-only cell forces the general scorer without changing a single landing.
{
 const side=9,ids=[],flags=new Uint8Array(area),states=new Uint8Array(area),blocked=new Uint8Array(area);
 const tiles=[];
 for(let y=1;y<=side;y++)for(let x=1;x<=side;x++){
  const id=cell(x,y),primary=(x+2*y)%4===0;
  ids.push(id);flags[id]=1+(primary?4:0);states[id]=(3*x+y)%11?1:2;blocked[id]=Number(x!==2);
  tiles.push({x,y,land:0,candidate:true,track:true,float:false,primary,status:states[id]===1?'crate':'ghost'});
 }
 const probability=solver.calculate(solver.search(flags,side),tiles,side**2,()=>{},3).probability;
 const sites=ids.filter((_,i)=>i%3!==2).map((id,i)=>({id,node:id,unit:i,blocks:i%7!==0,mobile:false}));
 const surfaces=ids.flatMap(id=>[id,0,0]),far=cell(500,500);
 function board(general,absolute){
  const grid=flags.slice(),keys=general?[...ids,far]:ids,headers=new Int32Array(keys.length*6);
  keys.forEach((id,i)=>{headers[6*i]=id;});if(general)grid[far]=1;
  return {multiplierBasis:absolute?'absolute':'relative',metadata:{size:[0,0,5,5]},geometry:{headers},probability,packed:{grid,statuses:states}};
 }
 function order(general,absolute,posts,reserve){
  return worker.createScorer({mode:'regular',radius:3,placementPosts:posts,blocks:blocked,data:board(general,absolute),
   rally:{homeCells:ids,surfaces,deckCells:[],quotas:[posts.filter(p=>!p.mobile).length,posts.filter(p=>p.mobile).length,reserve]}}).placementOrder();
 }
 for(const [reserve,absolute,mixed] of [[24,true,true],[24,false,false],[0,true,false]]){
  const posts=sites.map((p,i)=>({...p,mobile:mixed&&i%5===0}));
  assert.deepEqual(order(false,absolute,posts,reserve),order(true,absolute,posts,reserve),
   'large placement order, reserve='+reserve+', absolute='+absolute);
 }
 // Include an imported layout with many movers, and retain the manual quotas.
 const occupied=sites.slice(0,32).map(p=>p.id),cfg={mode:'regular',radius:3,fixed:[],initial:occupied,
  limit:32,data:board(false,true),candidates:ids,blocks:blocked,multipliers,rally:{homeCells:ids,surfaces,deckCells:[],quotas:[8,24,24]}};
 const scoring=worker.createScorer(cfg),held=occupied.map(()=>0),mobile=occupied.map(()=>1);
 close(scoring.score(occupied,held,24),scoring.score(occupied,mobile,24));
 const manual=worker.optimizer(cfg,random).result();assert.equal(manual.roles.filter(Boolean).length,24);
 const auto=worker.optimizer({...cfg,limit:56,autoAllocate:true,tolerance:10},random);
 for(let i=0;i<120;i++){
  if(i===25)auto.setTolerance(5);
  const plan=auto.result();
  if(plan.quotas[2]>=24)assert.equal(plan.quotas[1],0);
  close(plan.value,scoring.score(plan.ids,plan.roles,plan.quotas[2]));
  if(auto.step())break;
 }
 console.log('PASS large incremental numbering matches full replay, saturated reserves eliminate unnecessary auto movers, and manual quotas are preserved.');
}
{
 // Exercise the real worker scheduler with a virtual clock and fixed-cost
 // evaluations. Include steps longer than a background slice.
 const fs=require('node:fs'),vm=require('node:vm'),code=fs.readFileSync(require.resolve('./region-formation-worker.js'),'utf8');
 function work(shared,stepMs){
  let now=0,used=0,pending,expired=false;
  const ctx={self:{},CrateBuffExpectation:{},CrateOpeningProbability:{},performance:{now:()=>now},
   postMessage:m=>{if(m.error)throw Error(m.error);expired||=m.expired;},
   clearTimeout:()=>{pending=null;},setTimeout:(fn,delay)=>{pending={fn,delay};}};
  vm.runInNewContext(code,ctx);
  const result={ids:[],value:0,tested:1};
  ctx.optimizer=()=>({result:()=>result,cache:()=>null,step(){now+=stepMs;used+=stepMs;return false;}});
  ctx.self.onmessage({data:{action:'start',input:{},shared,finiteMs:30000}});
  while(pending){const {fn,delay}=pending;pending=null;now+=delay;fn();}
  assert(expired);return used;
 }
 for(const step of [1,17]){
  const manual=work(false,step),background=work(true,step),share=manual/(manual+background);
  assert(share>.89&&share<.92,share);console.log('PASS shared search budget, manual work '+(100*share).toFixed(1)+'%, '+step+' ms evaluations');
 }
}
