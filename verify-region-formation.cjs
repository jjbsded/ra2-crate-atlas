'use strict';
const assert=require('node:assert/strict'),S=require('./toy-live/solver.js'),F=require('./finite-retry.js'),O=require('./opening-probability.js'),A=require('./region-formation-worker.js');
const ids=[2*512+3,3*512+3,4*512+4,4*512+5,5*512+6],close=(x,y)=>assert(Math.abs(x-y)<1e-9,JSON.stringify({x,y}));
for(const terrain of ['flat','mixed','sea']){
 const flat=terrain==='flat';
 const cells=[],grid=new Uint8Array(262144),statuses=grid.slice(),blocks=grid.slice(),multipliers=new Float64Array(grid.length);
 for(let y=1;y<=7;y++)for(let x=1;x<=7;x++){
  const id=y*512+x,water=terrain==='sea'||!flat&&x>4,c={x,y,land:water?2:0,candidate:flat||(x+y)%6!==0,track:!water,float:water,primary:flat||(x+y)%3!==0,status:flat?'crate':(x*2+y)%13===0?'retry':(x+y)%7===0?'ghost':'crate'};
  grid[id]=(c.candidate?(+c.track|(+c.float<<1)):0)|(+c.primary<<2)|(+water<<3);
  statuses[id]=c.status==='crate'?1:c.status==='ghost'?2:0;blocks[id]=1;cells.push(c);
 }
 // A boat beneath a high deck uses a separate occupancy layer.
 blocks[ids[3]]=0;
 const maximum=7,limit=3,full=g=>S.calculate(S.search(g,maximum),cells,49,()=>{},limit);
 const headers=new Int32Array(cells.length*6);cells.forEach((c,i)=>{headers[6*i]=c.y*512+c.x;});
 const base=full(grid),data={metadata:{size:[0,0,4,4]},probability:base.probability,packed:{grid,statuses},geometry:{headers}};
 if(flat){
  // Simulate a new worker after changing the unit count. Historical plans
  // and the in-memory marginal route can be different layouts of equal size.
  const candidates=cells.map(c=>c.y*512+c.x),setup={data,mode:'regular',radius:2,candidates,blocks,multipliers};
  const untilCache=(engine,n)=>{
   for(let i=0;i<30000;i++){
    engine.step();const cache=engine.cache();if(cache?.ids.length===n)return cache;
   }
   assert.fail('No completed marginal step for '+n);
  };
  const first=A.optimizer({...setup,limit:5},()=>.37),atFive=untilCache(first,5);
  const lower=candidates.slice(-5),upper=candidates.slice(-9);
  const continued=A.optimizer({...setup,limit:6,history:[lower,upper],marginalCache:structuredClone(atFive)},()=>.37);
  const atSix=untilCache(continued,6);
  assert.equal(atSix.step,atFive.step+1);assert.deepEqual(atSix.ids.slice(0,-1),atFive.ids);
  const result=continued.result(),independent=A.createScorer({...setup,limit:6});
  close(result.value,independent.score(result.ids));assert(result.ids.length<=6);
 }
 const expected=[];
 for(let mask=0;mask<1<<ids.length;mask++){
  const plan=ids.filter((id,i)=>mask&(1<<i));if(plan.length>4)continue;
  const g=grid.slice();for(const id of plan)if(blocks[id])g[id]&=~3;
  const result=full(g),coef=result.probability.exact.coefficients,nums=coef.map(c=>BigInt(c.numerator)),base=coef.reduce((sum,c,i)=>sum+(c.n===coef[0].n?nums[i]:0n),0n);
  const opening=O.drain(O.prepare({maximum,grid:g,statuses,limit})),first=O.drain(O.mean(opening,1)),ref=O.drain(O.reference(opening,1,first)).probability;
  let regular=0,start=0,absolute=0;
  for(const point of plan)for(const c of cells){
   if(Math.abs(c.x-(point&511))>=2||Math.abs(c.y-(point>>>9))>=2)continue;
   const id=c.y*512+c.x;if(id===point)continue;
   const landing=result.results.get(id);
   absolute+=49*(landing?.probability||0)/9;
   const terms=landing?.terms||[];
   regular+=F.ratio(terms.reduce((sum,[i,n])=>sum+nums[i]*BigInt(n),0n),base)/9;
   start+=ref?first.values[id]/ref/9:0;
  }
  expected.push({plan,regular,absolute,opening:start,difference:start-regular});
 }
 const absoluteScorer=A.createScorer({mode:'regular',radius:2,limit:3,data:{...data,multiplierBasis:'absolute'},candidates:ids,blocks,multipliers});
 for(const layout of expected)close(absoluteScorer.score(layout.plan),layout.absolute);
 for(const mode of ['regular','opening','difference']){
  const input={mode,radius:2,limit:3,data,candidates:ids,blocks,multipliers};
  const scorer=A.createScorer(input);for(const layout of expected)close(scorer.score(layout.plan),layout[mode]);
  const fixedId=ids[0],fixedGrid=grid.slice();fixedGrid[fixedId]&=~3;
  const fixedData={...data,packed:{grid:fixedGrid,statuses},probability:full(fixedGrid).probability};
  const fixedScorer=A.createScorer({...input,data:fixedData,fixed:[fixedId]});
  for(const layout of expected.filter(p=>p.plan.includes(fixedId)))close(fixedScorer.score(layout.plan.filter(id=>id!==fixedId)),layout[mode]);
  const stackId=ids[0],stack=A.createScorer({...input,initial:[stackId,stackId]});
  const single=scorer.score([stackId]);close(stack.score([stackId,stackId]),single*2);
  close(stack.score([stackId]),single);close(stack.score([]),0);
  const stacked=A.optimizer({...input,candidates:[stackId],initial:[stackId,stackId],limit:2});
  while(!stacked.step()){}close(stacked.result().value,Math.max(0,single*2));
  const trimmed=A.optimizer({...input,initial:ids,limit:2});assert.equal(trimmed.result().ids.length,2);
  close(trimmed.result().value,scorer.score(trimmed.result().ids));
  const engine=A.optimizer(input);while(!engine.step()){}const best=engine.result();
  close(best.value,Math.max(...expected.filter(p=>p.plan.length<=input.limit).map(p=>p[mode])));
  const baseline=ids.slice(0,3),local=A.optimizer({...input,limit:4,initial:baseline,local:true});
  const removed=p=>baseline.filter(id=>!p.includes(id)).length;
  while(!local.step())assert(removed(local.result().ids)<=1);
  const possible=expected.filter(p=>removed(p.plan)<=1).map(p=>p[mode]);
  close(local.result().value,Math.max(...possible));
  assert(best.ids.length<=3&&new Set(best.ids).size===best.ids.length);
  if(flat){
   const empty=A.optimizer({...input,radius:1,candidates:ids.filter(id=>blocks[id])});
   while(!empty.step()){}assert.deepEqual(empty.result().ids,[]);close(empty.result().value,0);
  }
 }
}
// Exercise transitions between dense formations, including a scan which
// extends past the old cap and then contracts when a removed square returns.
{
 const maximum=25,cells=[],grid=new Uint8Array(262144),statuses=grid.slice(),blocks=grid.slice(),points=[];
 for(let y=1;y<=maximum;y++)for(let x=1;x<=maximum;x++){
  const id=y*512+x,water=x>18,primary=(x*7+y*11)%13<2;
  const c={x,y,land:water?2:0,candidate:true,track:!water,float:water,primary,status:(x+5*y)%18===0?'ghost':'crate'};
  cells.push(c);grid[id]=(water?10:1)|(+primary<<2);statuses[id]=c.status==='crate'?1:2;blocks[id]=+(id%17!==0);
  if(x>2&&x<24&&y>2&&y<24)points.push(id);
 }
 const headers=new Int32Array(cells.length*6);cells.forEach((c,i)=>headers[i*6]=c.y*512+c.x);
 const solve=g=>S.calculate(S.search(g,maximum),cells,maximum**2,()=>{},3);
 const data={metadata:{size:[0,0,13,13]},probability:solve(grid).probability,packed:{grid,statuses},geometry:{headers}};
 const modes=['regular','opening','difference'],scorers=modes.map(mode=>A.createScorer({data,mode,radius:3,limit:200,blocks,candidates:points,multipliers:new Float64Array(grid.length)}));
 const cluster=points.slice(40,240),alternate=cluster.slice();alternate[66]=points[260];alternate[97]=points[320];
 const existing=cluster.slice(0,50),growth=A.optimizer({data,mode:'regular',radius:3,limit:100,local:true,
  initial:existing,capacity:100,candidates:points,blocks:new Uint8Array(grid.length),multipliers:new Float64Array(grid.length)});
 for(let i=0;i<4;i++)growth.step();
 assert.equal(growth.result().ids.length,100);
 assert(existing.every(id=>growth.result().ids.includes(id)),'first full formation keeps all 50 originals');
 for(const plan of [cluster,alternate,points.slice(-20),alternate,[],cluster.slice(0,100),cluster]){
  const g=grid.slice(),cover=new Uint16Array(grid.length);
  for(const id of plan){if(blocks[id])g[id]&=~3;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)if(dx||dy)cover[id+dy*512+dx]++;}
  const result=solve(g),coef=result.probability.exact.coefficients,nums=coef.map(c=>BigInt(c.numerator));
  const base=coef.reduce((sum,c,i)=>sum+(c.n===coef[0].n?nums[i]:0n),0n);
  const o=O.drain(O.prepare({maximum,grid:g,statuses,limit:3})),first=O.drain(O.mean(o,1)),ref=O.drain(O.reference(o,1,first)).probability;
  let regular=0n,opening=0;
  for(const c of cells){
   const id=c.y*512+c.x;if(!cover[id])continue;
   for(const [i,n] of result.results.get(id)?.terms||[])regular+=nums[i]*BigInt(n*cover[id]);
   opening+=cover[id]*first.values[id]/ref/25;
  }
  const total=F.ratio(regular,base*25n),expected=[total,opening,opening-total];
  scorers.forEach((scorer,i)=>close(scorer.score(plan),expected[i]));
 }
}
{
 const id=(x,y)=>512*y+x,pool=[],mass=new Float64Array(512**2),heat=mass.slice();
 for(let y=10;y<42;y++)for(let x=10;x<42;x++){
  const p=id(x,y);pool.push(p);mass[p]=y===10?30:y===11?18:1;heat[p]=mass[p];
 }
 const allowed=new Set(pool),peak=id(16,10);mass[peak]=80;
 const [solid,holes]=A.ridgeSeeds(pool,allowed,mass,heat,24,3);
 assert(solid.includes(peak)&&solid.every(p=>(p>>>9)<=11));
 assert(!holes.includes(peak)&&solid.filter(p=>!holes.includes(p)).length>=2);
 assert.equal(holes.length,24);
 const short=pool.filter(p=>(p&511)<18&&(p>>>9)<15);
 const [filled,perforated]=A.ridgeSeeds(short,new Set(short),mass,heat,28,3);
 assert.equal(filled.length,28);assert(filled.some(p=>(p>>>9)>11));
 assert.equal(perforated.length,28);assert(!perforated.includes(peak));
 // Two straight edge arms, connected dense elbow, shared interior coverage
 // and distinct openings on each arm. No dependence on the order of the grid.
 mass[id(10,10)]=500;heat[id(10,10)]=500;
 const widths=(radius,count)=>Array.from(A.boundaryBandSeeds(pool,allowed,mass,count,radius),plan=>{
  assert.equal(new Set(plan).size,count);assert(plan.every(p=>allowed.has(p)));
  return Math.max(...plan.map(p=>1+Math.min((p&511)-10,41-(p&511),(p>>>9)-10,41-(p>>>9))));
 });
 const wide=widths(5,41);
 assert.equal(wide[0],4);assert.deepEqual([...new Set(wide)].sort((a,b)=>a-b),[1,2,3,4,5,6]);
 assert.equal(widths(3,41)[0],2);
 // A thin band with more units than its perimeter spills only into layer 2.
 assert.equal(widths(2,130)[0],2);
 const corner=Array.from(A.cornerSeeds(pool,allowed,mass,heat,40,3))[0];
 assert.deepEqual(Array.from(A.cornerSeeds(pool.slice().reverse(),allowed,mass,heat,40,3))[0],corner);
 assert.equal(new Set(corner).size,40);assert(corner.includes(id(10,10))&&corner.includes(id(12,12)));
 assert(!corner.includes(id(13,10))&&!corner.includes(id(10,12)));
 for(const axis of [0,1]){
  const arm=Array.from({length:10},(_,i)=>id(10+(axis?0:i+1),10+(axis?i+1:0)));
  assert.equal(arm.filter(p=>!corner.includes(p)).length,1);
 }
 const source=[8,9,10,11,12],valid=new Set([9,10,11,13,14]);
 const repair=(k,capacity)=>[...A.repairedSeeds([source],valid,new Map(),k,[13,14,9,10,11],p=>p,new Map([[11,1]]),capacity)];
 assert.deepEqual(repair(2,Infinity),[[11,10]]);
 assert.deepEqual(repair(4,3),[[9,10,11,13],[9,10,11]]);
 assert.deepEqual(repair(4,1)[0],[9,11]);
 assert.deepEqual(A.nearOriginal([11,13,14,15],[9,9,10,11],1,5).sort((a,b)=>a-b),[9,9,11,13,14]);
}
console.log('PASS exact formation scores through 200 units, bounded local rearrangement in all policies, dense rows with internal holes, two-arm corner geometry and historical repair.');

// Four independent corner windows keep their interior landing cells free.
{
 const key=(x,y)=>y*512+x,pool=[],heat=new Float64Array(262144),mass=heat.slice();
 for(let x=10;x<=35;x++)for(let y=10;y<=35;y++){const id=key(x,y);pool.push(id);heat[id]=25;mass[id]=1;}
 const allowed=new Set(pool),plans=[...A.cornerCourts(pool,allowed,heat,145,3,mass)];
 assert.equal(plans.length,6);
 for(const plan of plans){assert.equal(plan.length,145);assert.equal(new Set(plan).size,145);assert(plan.every(id=>allowed.has(id)));}
 for(const plan of plans.slice(-2))for(const x of [12,33])for(const y of [12,33]){
  assert(!plan.includes(key(x,y)));
  for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=2;dy++)if(dx||dy)assert(plan.includes(key(x+dx,y+dy)));
 }
}
// All three chains get repeated turns, and retain their own accepted downhill
// step across batches. The incumbent passed to the scorer stays immutable.
{
 const seen=[],pool=A.annealingPool(2,ids=>{
  seen.push(ids.slice());return {drop:ids,add:[900,901,902]};
 },()=>.1);
 const starts=[[10,11],[20,21],[30,31]];
 starts.forEach(ids=>pool.offer({ids,value:100}));
 for(let i=0;i<6;i++){
  const walk=pool.walk();let step=walk.next(),proposal=0;
  while(!step.done){const ids=step.value;step=walk.next({ids,value:proposal++===0?99.99:-100});}
 }
 assert.deepEqual(seen.slice(0,3),starts);
 assert.deepEqual(seen.slice(3),starts.map(ids=>[ids[1],900]));
}
console.log('PASS deterministic corner openings and independent annealing states.');

// Each shortlisted edit still uses the real objective. A cached next count
// must start at the same completed step and never reuse a partial scan.
{
 const cells=Array.from({length:96},(_,i)=>(10+Math.floor(i/24))*512+10+i%24);
 const weights=new Map(cells.map((id,i)=>[id,(i*73)%97]));
 const exact=plan=>plan.reduce((v,id)=>v+weights.get(id),0);
 const canAdd=()=>()=>true;
 function grow(seed,k,cache){
  let saved=null,probes=0;
  const plans=[...A.growByMarginal({seed,k,r:1,cells,evaluate:ids=>{probes++;return exact(ids);},
   canAdd,cache,onCache:value=>{saved=value;}})].filter(Boolean);
  return {saved,probes,last:plans.at(-1)};
 }
 const seed=grow([],9,null),cached=grow(seed.last,10,seed.saved),fresh=grow(seed.last,10,null);
 assert.deepEqual(cached.last,fresh.last);assert(cached.probes<fresh.probes);
 assert.equal(cached.saved.step,10);assert.equal(seed.saved.step,9);
 const walk=grow([],33,null);assert.equal(walk.last.length,33);
 assert.deepEqual(walk.last,cells.slice().sort((a,b)=>weights.get(b)-weights.get(a)).slice(0,33));
 // Stacked originals count as two units; a trim removes just one copy.
 const liveOrder=plan=>({
  drop:[...new Set(plan)].sort((a,b)=>weights.get(a)-weights.get(b)),
  add:cells.filter(id=>!plan.includes(id)).sort((a,b)=>weights.get(b)-weights.get(a)),
  openings:[],interiors:[]
 });
 const bestThree=cells.slice().sort((a,b)=>weights.get(b)-weights.get(a)).slice(0,3);
 const upper=[...bestThree,cells[0],cells[0]],outputs=[...A.repairCount(upper,4,1,liveOrder,exact,canAdd)].filter(Boolean);
 assert(outputs.length&&outputs.every(p=>p.length===4));
 assert.equal(outputs[0].filter(id=>id===cells[0]).length,1);
 const singleLegal=cells[3],restricted=()=>id=>id===singleLegal;
 const lower=[...A.repairCount(bestThree,4,1,liveOrder,exact,restricted)].filter(Boolean);
 assert(lower.length&&lower.every(p=>p.includes(singleLegal)));
}
console.log('PASS cached additions, periodic gain refresh, bidirectional repair, stacked donors and placement capacity.');
