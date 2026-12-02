'use strict';
importScripts('cache-debug.js','finite-retry.js?v=3','buff-reference.js?v=10','buff-source.js?v=5','buff-weight-kernel.js?v=5','buff-expectation.js?v=11','buff-kernel-pool.js?v=6','buff-field-cache.js?v=2','model.js?v=3','probability-index.js','probability.js?v=13','probability-display.js?v=20','opening-probability.js?v=4');
let revision=0,model=null,source=null,field=null,paintRevision=0,paintRequest=null,painting=false,kernelPool=null,numericKey=0,numericMapKey='',geometryIndex=null,geometryHeaders=null,geometryPoints=null,background=false;
const fieldCache=CrateBuffFieldCache.create();
let policyKey='',openingKey='',openingModel=null;
const equalBytes=(a,b)=>{if(!a||!b||a.length!==b.length)return false;if(a===b)return true;for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true;};
let interactionPaused=false;const interactionWaiters=new Set();
const waitForInteraction=async()=>{while(interactionPaused)await new Promise(resolve=>interactionWaiters.add(resolve));};
function releaseInteraction(){for(const resolve of interactionWaiters)resolve();interactionWaiters.clear();}
const tasks=[],channel=new MessageChannel();channel.port1.onmessage=()=>tasks.shift()?.();const turn=async()=>{await waitForInteraction();await new Promise(resolve=>{if(background)setTimeout(resolve,2);else{tasks.push(resolve);channel.port2.postMessage(0);}});await waitForInteraction();};
self.onmessage=async({data:request})=>{
 if(request.interactionPaused!==undefined){interactionPaused=!!request.interactionPaused;if(!interactionPaused)releaseInteraction();return;}
 if(request.foreground){background=false;return;}
 if(request.paint){paintRequest=request;paintRevision++;if(!painting)paintLatest();return;}
 const ticket=++revision;releaseInteraction();if(request.cancel&&kernelPool?.status.active){kernelPool.close();kernelPool=null;}else kernelPool?.cancel();if(request.cancel){paintRevision++;paintRequest=null;return;}const started=performance.now();
 background=!!request.background;
 try{
  await waitForInteraction();if(ticket!==revision)return;
  const next=request.update?CrateBuffSource.apply(source,request.update):request.data;
  if(request.update&&!next){self.postMessage({id:request.id,needSource:true});return;}
  if(next){source=next;self.postMessage({sourceReady:true,sourceId:source.id});}
  const multiplierBasis=request.multiplierBasis||'relative';
  if(source&&source.multiplierBasis!==multiplierBasis)source={...source,multiplierBasis};
  // sourceReady acknowledges transport. A superseded preparation may never have
  // published that source's numeric model, even if the next request sends no data.
  const prior=model?.data;
  const same=prior&&source&&numericMapKey===request.mapKey&&prior.multiplierBasis===multiplierBasis&&
   (source===prior||(prior.probability.attemptLimit||1000)===(source.probability.attemptLimit||1000)&&
    equalBytes(prior.metadata.size,source.metadata.size)&&equalBytes(model.grid,source.packed.grid)&&equalBytes(model.statuses,source.packed.statuses)&&
    prior.probability.exact.denominator===source.probability.exact.denominator&&
    prior.probability.exact.coefficients.length===source.probability.exact.coefficients.length&&
    prior.probability.exact.coefficients.every((c,i)=>{const d=source.probability.exact.coefficients[i];return c.n===d.n&&c.r===d.r&&c.numerator===d.numerator;}));
  if(source&&!same){const previous=numericMapKey===request.mapKey&&model?.data.multiplierBasis===multiplierBasis?model:null;numericKey++;fieldCache.clear();kernelPool?.close();kernelPool=null;const iterator=previous?CrateBuffExpectation.update(previous,source):CrateBuffExpectation.prepare(source);let part;do{const at=performance.now();do{part=iterator.next();}while(!part.done&&performance.now()-at<(background?2:4));if(!part.done){await turn();if(ticket!==revision){iterator.return();return;}}}while(!part.done);if(ticket!==revision)return;model=part.value;numericMapKey=request.mapKey;}
  else if(model)model.data=source;
  if(!model)throw Error('Buff expectation source is not ready');
  const policy=request.policy||'regular',nextPolicy=JSON.stringify([policy,multiplierBasis,request.opening,request.sameSurface]);
  if(nextPolicy!==policyKey){fieldCache.clear();field=null;paintRequest=null;paintRevision++;policyKey=nextPolicy;}
  if(policy!=='regular'){
   const key=source.id+'|'+JSON.stringify(request.opening);
   if(openingKey!==key){openingModel=CrateOpeningProbability.fromNative(model,request.opening);openingKey=key;}
  }
  model.diagnostics.probabilityPolicy=policy;
  if(geometryPoints!==source.geometry.points||geometryHeaders?.length!==source.geometry.headers.length){geometryHeaders=source.geometry.headers;geometryPoints=source.geometry.points;geometryIndex=new Int32Array(262144).fill(-1);for(let i=0;i<geometryHeaders.length;i+=6)geometryIndex[geometryHeaders[i]]=i;}
  // Absolute ranking values share the same search, including each hypothetical unit's retry normalization.
  const separateAbsolute=multiplierBasis!=='absolute'||policy!=='regular',scaleOut={scale:1};
  function sendBatch(message,keys,numbers,absolute){
   const absoluteNumbers=absolute?Float64Array.from(keys,id=>absolute[id]):null;
   self.postMessage({...message,keys,numbers,absoluteNumbers},absoluteNumbers?[keys.buffer,numbers.buffer,absoluteNumbers.buffer]:[keys.buffer,numbers.buffer]);
  }
  const cached=fieldCache.get(request.radius);
  if(cached){const previous=field?.mapKey===request.mapKey?field.bounds:null,b={...cached.bounds};if(previous){b.left=Math.min(b.left,previous.left);b.top=Math.min(b.top,previous.top);b.right=Math.max(b.right,previous.right);b.bottom=Math.max(b.bottom,previous.bottom);}
   field={...cached,id:request.id,mapKey:request.mapKey,geometry:source.geometry,index:geometryIndex,bounds:b};const total=(b.right-b.left+1)*(b.bottom-b.top+1),restoredAt=performance.now();let keys=[],numbers=[],completed=0;
   for(let y=b.top;y<=b.bottom;y++)for(let x=b.left;x<=b.right;x++){const id=y*512+x;keys.push(id);numbers.push(cached.values[id]);completed++;if(keys.length===4096||completed===total){const k=Uint32Array.from(keys),v=Float64Array.from(numbers);sendBatch({id:request.id,maximum:cached.maximum,bounds:b,progress:completed/total,done:completed===total,ms:performance.now()-started,diagnostics:{...model.diagnostics,prepareMs:restoredAt-started,computeMs:performance.now()-restoredAt,fieldCacheHit:true,fieldCache:fieldCache.status,kernelPool:kernelPool?.status}},k,v,cached.absolute);keys=[];numbers=[];await turn();if(ticket!==revision)return;}}
   return;
  }
  const prepareMs=performance.now()-started,computeAt=performance.now(),previous=field,keep=previous?.mapKey===request.mapKey,resultField=field={id:request.id,mapKey:request.mapKey,values:keep?previous.values.slice():new Float64Array(262144),absolute:separateAbsolute?(keep&&previous.absolute?previous.absolute.slice():new Float64Array(262144)):null,positive:new Set(keep?previous.positive:[]),geometry:source.geometry,index:geometryIndex};
  const r=request.radius,b=CrateBuffExpectation.bounds(model,r),ids=[],priority=request.priority||{},inside=(x,y)=>x>=priority.left&&x<=priority.right&&y>=priority.top&&y<=priority.bottom;
  if(keep&&previous.bounds){b.left=Math.min(b.left,previous.bounds.left);b.right=Math.max(b.right,previous.bounds.right);b.top=Math.min(b.top,previous.bounds.top);b.bottom=Math.max(b.bottom,previous.bounds.bottom);}resultField.bounds=b;
  for(let pass=0;pass<2;pass++)for(let y=b.top;y<=b.bottom;y++)for(let x=b.left;x<=b.right;x++)if(inside(x,y)===(pass===0))ids.push(y*512+x);
  let batch=[],values=[],at=performance.now(),sliceAt=at,maximum=0,completed=0;
  const memoryGiB=navigator.deviceMemory||4,parallel=policy==='regular'&&model.N>=10000&&model.diagnostics.retryCandidates>=2048&&(navigator.hardwareConcurrency||2)>=4&&memoryGiB>=4&&typeof Worker!=='undefined';
  if(!parallel){kernelPool?.close();kernelPool=null;}
  function accept(id,value,absolute=value*model.baseWeights.absoluteScale){if(resultField.absolute)resultField.absolute[id]=absolute;resultField.values[id]=value;if(value!==0){resultField.positive.add(id);maximum=Math.max(maximum,Math.abs(value));}else resultField.positive.delete(id);batch.push(id);values.push(value);completed++;}
  function publish(done=false){if(!batch.length&&!done)return;const keys=Uint32Array.from(batch),numbers=Float64Array.from(values);sendBatch({id:request.id,maximum,bounds:b,progress:completed/ids.length,done,ms:performance.now()-started,diagnostics:{...model.diagnostics,prepareMs,computeMs:performance.now()-computeAt,fieldCacheHit:false,fieldCache:fieldCache.status,kernelPool:kernelPool?.status}},keys,numbers,resultField.absolute);batch=[];values=[];at=performance.now();}
  const jobs=new Map();
  for(let i=0;i<ids.length;i++){
   const id=ids[i],terrain=request.sameSurface?(model.grid[id]&8?'water':'land'):'all';if(policy!=='regular'){
    const O=CrateOpeningProbability,config=request.opening,x=id&511,y=id>>>9,box={x,y,r,exclude:id,water:request.sameSurface?terrain==='water':null},base=openingModel;
    const hypothetical=base.base.grid[id]&3?O.change(base,id,base.base.grid[id]&~3):base;
    const iterator=O.mean(hypothetical,1,{box});let part;
    do{part=iterator.next();if(!part.done&&performance.now()-sliceAt>=4){await turn();if(ticket!==revision){iterator.return();return;}sliceAt=performance.now();}}while(!part.done);
    const baseline=multiplierBasis==='absolute'?1/model.N:config.baselineProbability??source.probability.baselineProbability??1/model.N;
    let value=baseline>0?part.value.values/baseline/CrateBuffReference.baseline(r):0;
    let absolute=part.value.values*model.N/CrateBuffReference.baseline(r);
    if(policy==='difference'){const ordinary=CrateBuffExpectation.value(model,x,y,r,terrain,scaleOut);value-=ordinary;absolute-=ordinary*scaleOut.scale;}
    accept(id,CrateProbabilityDisplay.round(value),absolute);model.diagnostics.openingEstimated=!!model.diagnostics.openingEstimated||part.value.estimated;
   }else if(!parallel){const value=CrateBuffExpectation.value(model,id&511,id>>>9,r,terrain,scaleOut);accept(id,value,value*scaleOut.scale);}else{
    const s=CrateBuffExpectation.scenario(model,id&511,id>>>9,r,terrain);
    if(typeof s==='number')accept(id,s);else if(!s.window)accept(id,CrateBuffExpectation.complete(model,s));else{const cached=CrateBuffExpectation.cachedKernel(model,s.sig,s.requested);
     if(cached){const value=CrateBuffExpectation.complete(model,s,cached);accept(id,value,value*cached.absoluteScale);}else{let job=jobs.get(s.sig);if(!job){job={sig:s.sig,delta:s.delta,requested:model.kernels.get(s.sig)?.requested||0,scenarios:[]};jobs.set(s.sig,job);}job.requested|=s.requested;job.scenarios.push([id,s]);}
    }
   }
   if(i%64===0){if(performance.now()-at>=60)publish();if(performance.now()-sliceAt>=4){await turn();if(ticket!==revision)return;sliceAt=performance.now();}}
  }
  if(jobs.size){const finish=result=>{const job=jobs.get(result.key);result.values.absoluteScale=result.absoluteScale??result.values.absoluteScale;CrateBuffExpectation.rememberKernel(model,job.sig,result.values,result.requested);for(const[id,s]of job.scenarios){const value=CrateBuffExpectation.complete(model,s,result.values);accept(id,value,value*result.values.absoluteScale);}job.done=true;};
   const threads=Math.min(background?2:4,Math.floor(memoryGiB/2),Math.max(1,(navigator.hardwareConcurrency||4)-2));
   if(kernelPool&&kernelPool.status.threads!==threads){kernelPool.close();kernelPool=null;}
   if(!kernelPool)kernelPool=CrateBuffKernelPool.create({threads,wait:waitForInteraction});
   try{await kernelPool.run([...jobs.values()],{terminal:[...model.terminal],multiplierBasis,N:model.N,limit:model.data.probability.attemptLimit||1000},numericKey,async results=>{if(ticket!==revision)return;for(const result of results)finish(result);if(performance.now()-at>=60)publish();});}
   catch(error){if(ticket!==revision)return;kernelPool.close();kernelPool=null;for(const job of jobs.values())if(!job.done){const values=CrateBuffExpectation.calculateKernel(model,job.delta,job.requested);finish({key:job.sig,values,requested:values.requested});if(performance.now()-at>=60)publish();await turn();if(ticket!==revision)return;}}
  }
  if(ticket===revision){fieldCache.put(request.radius,{values:resultField.values,absolute:resultField.absolute,positive:resultField.positive,bounds:{...b},maximum});publish(true);}
 }catch(error){if(ticket===revision)self.postMessage({id:request.id,error:error.message});}
};
async function paintLatest(){painting=true;let request;
 try{while(paintRequest){await waitForInteraction();request=paintRequest;if(!request)break;paintRequest=null;const ticket=paintRevision,current=field;if(!current||request.id!==current.id)continue;
  const {plan,options,maximum,origin}=request,opacityAt=CrateProbability.opacityCurve(maximum,options.paletteColors),canvas=new OffscreenCanvas(plan.width,plan.height),ctx=canvas.getContext('2d'),colors=new Map(),numbers=current.values.slice();let cpu=0,at=performance.now();
  const includeZero=options.zeroLayer&&!(options.threshold>0);
  const ids=[...current.positive],realCells=includeZero?current.geometry.headers.length/6:0,count=realCells+ids.length;
  ctx.scale(plan.ratio*plan.scale,plan.ratio*plan.scale);ctx.translate(-plan.worldX,-plan.worldY);
  const {headers,points}=current.geometry,left=plan.worldX-40,top=plan.worldY-40,right=plan.worldX+plan.width/plan.ratio/plan.scale+40,bottom=plan.worldY+plan.height/plan.ratio/plan.scale+40;
  for(let i=0;i<count;i++){
   const zeroPass=i<realCells,id=zeroPass?headers[i*6]:ids[i-realCells];
   const value=numbers[id],base=!options.difference&&CrateBuffReference.isBaseline(value,options.rawBaseMultiplier,options.roundedMultipliers),index=current.index[id],x=index<0?origin[0]+30*((id&511)-(id>>>9)):headers[index+1],y=index<0?origin[1]+15*((id&511)+(id>>>9)):headers[index+2],land=index<0?-1:headers[index+3];
   if((!options.ignoreImpassableBuff||index>=0&&current.geometry.passable[index/6])&&(!zeroPass||value===0&&current.geometry.inView[i])&&x>=left&&x<=right&&y>=top&&y<=bottom&&CrateBuffReference.displayed(value,options.roundedMultipliers)>=(options.threshold||0)&&CrateProbability.matchesSurface(land,options.filter)&&(options.baselineLayer!==false||!base)){
    const token=Math.round(value*10000);if(!colors.has(token))colors.set(token,CrateBuffReference.color(value,options.palette,maximum,options.paletteColors));ctx.fillStyle=colors.get(token);const alpha=Math.max(0,Math.min(1,1-options.opacity/100))*opacityAt(value);ctx.globalAlpha=options.opaqueLayers?1:CrateProbabilityDisplay.alpha(alpha,base,options.paletteColors?.baselineFactor);ctx.beginPath();
    if(index<0){ctx.moveTo(x,y-15);ctx.lineTo(x+30,y);ctx.lineTo(x,y+15);ctx.lineTo(x-30,y);ctx.closePath();}
    else for(let p=headers[index+4];p<headers[index+5];){const n=points[p++];for(let j=0;j<n;j++){const dx=points[p++],dy=points[p++];ctx[j?'lineTo':'moveTo'](x+dx,y+dy);}ctx.closePath();}
    ctx.fill('evenodd');
   }
   if(i%256===0&&performance.now()-at>4){cpu+=performance.now()-at;await turn();if(ticket!==paintRevision||current!==field)break;at=performance.now();}
  }
  cpu+=performance.now()-at;if(ticket!==paintRevision||current!==field)continue;
  const image=canvas.transferToImageBitmap();self.postMessage({paint:true,id:request.id,requestId:request.requestId,stamp:request.stamp,plan,image,ms:cpu},[image]);
 }}catch(error){self.postMessage({paint:true,id:request.id,requestId:request.requestId,error:error.message});}finally{painting=false;if(paintRequest)paintLatest();}
}
