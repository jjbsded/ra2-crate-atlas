'use strict';
importScripts('cache-debug.js','opening-probability.js?v=5');
const tasks=[],channel=new MessageChannel();channel.port1.onmessage=()=>tasks.shift()?.();
const turn=()=>new Promise(resolve=>{tasks.push(resolve);channel.port2.postMessage(0);});
async function drain(work){let part;do{const start=performance.now();do{part=work.next();}while(!part.done&&performance.now()-start<4);if(!part.done)await turn();}while(!part.done);return part.value;}
self.onmessage=async({data:{data,config}})=>{try{const O=CrateOpeningProbability,started=performance.now(),model=await drain(O.prepare(O.input(data,config))),result=await drain(O.mean(model,1)),reference=await drain(O.reference(model,1,result)),values=result.values;
 self.postMessage({values,info:{summary:O.openingSummary(model),model:'opening-single-request-v1',method:result.method,estimated:false,baselineProbability:reference.probability,referenceMethod:reference.method,referenceCells:reference.cells,ms:performance.now()-started}},[values.buffer]);
}catch(error){self.postMessage({error:error.message});}};
