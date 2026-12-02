'use strict';
const assert=require('node:assert/strict'),O=require('./opening-probability'),S=require('./toy-live/solver'),D=require('./probability-display'),P=require('./probability'),Policy=require('./probability-policy'),Rank=require('./cell-ranking-worker');
global.CrateProbabilityDisplay=D;
const near=(a,b,tol=2e-11)=>assert(Math.abs(a-b)<tol,`${a} != ${b}`),sum=a=>a.reduce((s,v)=>s+v,0);
const finish=O.drain;
function fixture({ghost=false,changing=false,limit=1000}={}){const grid=new Uint8Array(262144),statuses=new Uint8Array(262144),cells=[];for(const[x,y]of [[1,1],[1,2],[2,1],[3,3],[2,3]]){const id=y*512+x;grid[id]=5;statuses[id]=ghost&&x===3?2:1;cells.push({x,y,candidate:true,track:true,float:false,primary:true,land:0,status:statuses[id]===1?'crate':'ghost',postLand:changing&&x===1&&y===1?3:0});}const post=grid.slice();if(changing)post[513]=4;return {grid,statuses,post,cells,maximum:3,limit};}
// Independent finite sums plus complete re-search after each branch are an
// oracle for the incremental first/two-box calculation, including ghost exits.
function brute(input,K){const out=new Float64Array(262144),N=input.maximum**2;
 function recurse(grid,statuses,weight,depth){if(depth===K)return;const counts=new Map();for(let y=1;y<=input.maximum;y++)for(let x=1;x<=input.maximum;x++){const id=O.search(k=>grid[k],x,y,input.maximum).target;if(id>=0&&statuses[id])counts.set(id,(counts.get(id)||0)+1);}const T=sum([...counts.values()]);let g=0;for(let j=0;j<input.limit;j++)g+=Math.pow(1-T/N,j)/N;let terminal=0;
  for(const[id,n]of counts){const p=weight*n*g;terminal+=n*g;if(statuses[id]===1){out[id]+=p/K;const nextGrid=grid.slice(),nextStatus=statuses.slice();nextGrid[id]=input.post[id];nextStatus[id]=0;recurse(nextGrid,nextStatus,p,depth+1);}else recurse(grid,statuses,p,depth+1);}
  if(terminal<1)recurse(grid,statuses,weight*(1-terminal),depth+1);
 }
 recurse(input.grid,input.statuses,1,0);return out;
}
// Compare coordinate counts to the actual packed candidate lists. A transfer
// can subsequently fail, so this census is distinct from generation success.
for(const layout of ['empty','secondary','mixed']){
 const maximum=5,N=maximum**2,cells=[];
 for(let y=1;y<=maximum;y++)for(let x=1;x<=maximum;x++){
  const k=(y-1)*maximum+x,water=k%5===2;
  cells.push({x,y,land:water?2:0,candidate:layout!=='empty'&&k%7!==0,track:!water,float:water,
   primary:layout==='mixed'&&k%4===0,status:['retry','ghost','crate'][k%3]});
 }
 const data={metadata:{size:[0,0,3,3]},probability:{sampleCount:N,attemptLimit:3},cells};
 const packed=O.input(data,{}),rows=S.search(packed.grid,maximum),reference=opening=>{
  const counts={total:N,retry:0,transfer:0,land:0,ghost:0},ghostCells=[];let offset=0,success=0,ghost=0;
  for(let i=0;i<N;i++){
   const n=rows[offset++],targets=rows.subarray(offset,offset+(opening?Math.min(1,n):n));offset+=n;
   const id=(1+Math.floor(i/maximum))*512+1+i%maximum;
   if(targets.includes(id)&&packed.statuses[id]===1)counts.land++;
   else if(targets.some(t=>t!==id))counts.transfer++;
   else if(targets.includes(id)&&packed.statuses[id]===2){counts.ghost++;ghostCells.push([id&511,id>>>9]);}
   else counts.retry++;
   if(packed.statuses[targets[0]]===1)success++;
   if(packed.statuses[targets[0]]===2)ghost++;
  }
  return {counts,success,ghost,ghostCells};
 };
 const reg=reference(false),op=reference(true),ghostCells=[];assert.deepEqual(O.regularOrigins(data,ghostCells),reg.counts);
 assert.deepEqual(ghostCells.sort(),reg.ghostCells.sort());
 const model=finish(O.prepare(packed)),summary=O.openingSummary(model);
 data.probability.noCandidateOrigins=model.base.targets.filter(id=>id<0).length;
 assert.deepEqual(O.regularOrigins(data),reg.counts);assert.deepEqual(summary.origins,op.counts);assert.deepEqual(summary.ghostCells.sort(),op.ghostCells.sort());
 const retry=N-op.success-op.ghost,L=3,d=N**L;
 assert.equal(BigInt(summary.outcome.denominator),BigInt(d));
 assert.equal(BigInt(summary.outcome.failureNumerator),BigInt(d-op.success*(N*N+N*retry+retry*retry)));
}
for(const ghost of [false,true])for(const changing of [false,true])for(const limit of [2,1000]){
 const input=fixture({ghost,changing,limit}),original=input.grid.slice(),model=finish(O.prepare(input));
 for(const n of [1,2]){const result=finish(O.mean(model,n)),oracle=brute(input,n);for(let i=0;i<oracle.length;i++)near(result.values[i],oracle[i]);
  for(const[x,y,r]of [[2,2,2],[1,1,3],[0,0,3]]){const box={x,y,r,exclude:y*512+x},window=finish(O.mean(model,n,{box})).values;let exact=0;for(let id=0;id<oracle.length;id++)if(id!==box.exclude&&Math.abs((id&511)-x)<r&&Math.abs((id>>>9)-y)<r)exact+=oracle[id];near(window,exact);}
 }
 assert.deepEqual(input.grid,original,'Branch integration cannot mutate the original map');
}
for(const ghost of [false,true]){const input=fixture({ghost}),model=finish(O.prepare(input)),result=finish(O.mean(model,3)),oracle=brute(input,3);assert.equal(result.estimated,false);for(let i=0;i<oracle.length;i++)near(result.values[i],oracle[i]);}
for(const ghost of [false,true])for(const limit of [2,1000]){const input=fixture({ghost,changing:true,limit}),model=finish(O.prepare(input));for(const[x,y]of [[1,1],[1,2],[2,1],[2,2],[3,3],[3,2]]){const id=y*512+x,hypo=O.change(model,id,input.grid[id]&~3),grid=input.grid.slice(),statuses=input.statuses.slice();grid[id]&=~3;statuses[id]=0;const oracle=brute({...input,grid,statuses},2),box={x,y,r:2,exclude:id};let wanted=0;for(let k=0;k<oracle.length;k++)if(k!==id&&Math.abs((k&511)-x)<2&&Math.abs((k>>>9)-y)<2)wanted+=oracle[k];near(finish(O.mean(hypo,2,{box})).values,wanted);}}
const changing=fixture({changing:true}),changingModel=finish(O.prepare(changing)),estimate=finish(O.mean(changingModel,3,{samples:16384})),oracle=brute(changing,3);assert(estimate.estimated);for(let i=0;i<oracle.length;i++)near(estimate.values[i],oracle[i],.002);

const fixtureInput=fixture(),solved=S.calculate(S.search(fixtureInput.grid,3),fixtureInput.cells,9),data={metadata:{size:[0,0,2,2]},probability:solved.probability,cells:fixtureInput.cells.map(c=>({...c,...solved.results.get(c.y*512+c.x)}))},regular=D.map(data),model=finish(O.prepare(fixtureInput)),opening=finish(O.mean(model,2)),ref=finish(O.reference(model,2,opening)),info={baselineProbability:ref.probability},shown=Policy.display(data,regular,opening.values,'opening',info),difference=Policy.display(data,regular,opening.values,'difference',info);
for(const c of data.cells){assert.equal(difference.get(c).multiplier,D.round(opening.values[c.y*512+c.x]/ref.probability-regular.get(c).multiplier));assert(!difference.get(c).isBaseline);assert.equal(difference.meetsThreshold(c,.01),Math.abs(difference.get(c).multiplier)>=.01);}
const absRegular=D.absolute(data,regular),absOpening=Policy.display(data,regular,opening.values,'opening',info,true),absDiff=Policy.display(data,regular,opening.values,'difference',info,true);
for(const c of data.cells){
 const p=opening.values[c.y*512+c.x],N=data.probability.sampleCount;
 near(absRegular.get(c).multiplier,c.probability*N);
 near(absOpening.get(c).multiplier,D.round(p*N));
 near(absDiff.get(c).multiplier,D.round((p-c.probability)*N));
 near(absOpening.baseMultiplier,ref.probability*N);
 const threshold=D.round(absRegular.get(c).multiplier);
 assert(absRegular.meetsThreshold(c,threshold));assert(!absRegular.meetsThreshold(c,threshold+.01));
}
const negative=data.cells.find(c=>difference.get(c).multiplier<0);assert(negative);assert(difference.showLabel(negative,false,false));assert(difference.cellAlpha(negative,{opacity:.5})>0);assert.equal(difference.exportCell(negative).probability,opening.values[negative.y*512+negative.x]-negative.probability);
const cfg={...P.paletteSettings(),difference:true},plain=P.paletteSettings();for(const v of [.2,1,3,10]){assert.equal(P.color(-v,'warm',10,cfg),P.color(v,'cool',10,plain));assert.equal(P.color(-v,'cool',10,cfg),P.color(v,'warm',10,plain));near(P.opacityCurve(10,cfg)(-v),P.opacityCurve(10,cfg)(v));}
assert.equal(P.color(0,'multi',10,cfg),P.color(Math.expm1(Math.log1p(169)/2),'multi',169,plain));
const numbers=new Float64Array(262144);numbers[1]=-.7;numbers[2]=.4;numbers[3]=1;numbers[4]=0;const ranked=Rank.rank(Uint32Array.of(1,2,3,4),numbers,new Float32Array(262144),0,true);assert.deepEqual([...ranked.keys],[3,2,1]);
const source={map:{},rules:{CRATERULES:{CRATEMINIMUM:'2',CRATEMAXIMUM:'255'},CLEAR:{TRACK:'100%',FLOAT:'0'}}};for(const humans of [1,3,8]){const c=Policy.config(data,source,humans);assert.equal(c.requests,1);assert(!('humans' in c));assert(!('preplaced' in c));}assert.equal(Policy.config(data,{map:{MULTIPLAYERDIALOGSETTINGS:{CRATES:'no'}},rules:{CRATERULES:{CRATEMINIMUM:'99',CRATEMAXIMUM:'0'}}},8).requests,1);
const openGrid=new Uint8Array(262144),openStatus=openGrid.slice();for(let y=1;y<=5;y++)for(let x=1;x<=5;x++){openGrid[y*512+x]=5;openStatus[y*512+x]=1;}
const openModel=finish(O.prepare({grid:openGrid,statuses:openStatus,post:openGrid,maximum:5,limit:1000}));for(const k of [1,2,3]){const result=finish(O.mean(openModel,k)),ref=finish(O.reference(openModel,k,result));near(ref.probability,1/25);assert.equal(ref.method,'direct-only-open-field');assert.equal(ref.cells,9);}
assert.equal(ref.method,'counterfactual-open-field');assert.deepEqual(fixtureInput.grid,fixture().grid);
for(const [raw,wanted]of [[.049,0],[.05,.1],[-.049,0],[-.05,-.1],[1.049,1],[1.05,1.1],[-1.05,-1.1]])assert.equal(D.round(raw),wanted);
assert.equal(Policy.format(-.049,true),'0.0');assert.equal(Policy.format(-.05,true),'−0.1');assert.equal(Policy.format(.05,true),'+0.1');
const base=.02,small=new Float64Array(262144);data.cells.forEach((c,i)=>small[c.y*512+c.x]=base*[.949,.95,1.049,1.05,0][i]);const rounded=Policy.display(data,regular,small,'opening',{baselineProbability:base});assert.equal(rounded.baselineProbability,base);
for(const i of [1,2]){const c=data.cells[i];assert.equal(rounded.get(c).multiplier,1);assert(rounded.get(c).isBaseline);assert(!rounded.showLabel(c,false,false));assert(rounded.showLabel(c,true,false));assert.equal(rounded.cellAlpha(c,{opacity:.5,baselineFactor:0}),0);}
const deltas=[.049,-.049,.05,-.05,1.049];data.cells.forEach((c,i)=>small[c.y*512+c.x]=base*(regular.get(c).multiplier+deltas[i]));const zero=Policy.display(data,regular,small,'difference',{baselineProbability:base});
for(const i of [0,1]){const c=data.cells[i];assert.equal(zero.get(c).multiplier,0);assert(zero.get(c).isZero);assert(!zero.showLabel(c,false,false));assert(zero.showLabel(c,false,true));assert.equal(zero.cellAlpha(c,{opacity:.5}),0);assert(zero.cellAlpha(c,{opacity:.5,includeZero:true})>0);assert.notEqual(zero.get(c).numerator,0n);}
const R=require('./region-statistics'),region={cells:new Set(data.cells.map(R.key))},stats=R.statistics(region,new Map(data.cells.map(c=>[R.key(c),c])),zero);near(stats.all.total,sum(deltas));near(D.ratio(stats.all.probabilityN,zero.probabilityDenominator),sum(data.cells.map(c=>small[c.y*512+c.x]-c.probability)));
console.log('PASS opening: finite retries, ghosts, sequential exclusivity, terrain changes, scalar Buff windows, quadrature, paired estimate, signed displays/palettes/filters/rankings, immutable inputs and fixed single-request policy');

{
 const input=fixture({limit:3,changing:true}),water=2*512+1;
 input.grid[water]=input.post[water]=14;
 const model=finish(O.prepare(input)),box={x:2,y:2,r:3,exclude:2*512+2};
 for(const k of [1,2]){
  const distribution=brute(input,k),all=finish(O.mean(model,k,{box})).values;
  const wet=finish(O.mean(model,k,{box:{...box,water:true}})).values;
  const dry=finish(O.mean(model,k,{box:{...box,water:false}})).values;
  assert(wet>0&&dry>0);near(wet,distribution[water]);near(dry+wet,all);
 }
 console.log('PASS filtering first-frame rewards preserves the complete landing distribution');
}
