'use strict';
const dependencyVersion=encodeURIComponent(new URL(self.location.href).searchParams.get('v')||'1');
importScripts(...['../shipyard-rules.js','../crate-generation.js','../finite-retry.js','../static-codec.js','../simulation-bridges.js','../simulation-model.js','../simulation-session.js','../simulation-publication.js','format.js','diagnostics.js','sprite-state.js','parser.js','solver.js','incremental.js','analyze.js','preview.js','analysis-source.js','report-transfer.js','analysis-queue.js'].map(url=>url+'?v='+dependencyVersion));
const analysisSources=CrateLiveAnalysisSource.create();
const previews=CrateLivePreview.create(CrateLiveParser.parse,CrateLiveAnalysis.presentation);
const resources=new Map(),reports=new Map();
async function stock(version){if(!['ra2','yr'].includes(version))throw Error('Invalid game version');if(!resources.has(version))resources.set(version,(async()=>{const response=await fetch('stock-'+version+'.json.gz',{cache:'force-cache'});if(!response.ok)throw Error('Stock metadata HTTP '+response.status);let bytes=await response.arrayBuffer();const head=new Uint8Array(bytes,0,Math.min(2,bytes.byteLength));if(head[0]===31&&head[1]===139)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();return JSON.parse(new TextDecoder().decode(bytes));})().catch(error=>{resources.delete(version);throw error;}));return resources.get(version);}
 const queue=CrateLiveAnalysisQueue.create(async(data,valid)=>{
 const{id,bytes,version,minerals,filename,plan,force}=data;let stage='读取原版元数据 / Loading stock metadata';
 try{
  if(data.navigationOnly){const m=data.metadata;self.postMessage({navigation:CrateLiveAnalysis.navigation(data.cells,data.rules,m.cliffBackImpassability,m.theater,m.approximate)});return;}
  const source=!data.preview?analysisSources.input(data):null,metadata=await stock(version);if(!valid())return;stage='解析地图 / Parsing map';
  if(data.preview){self.postMessage({id,preview:true,report:previews.get(data,metadata)});return;}
  const result=await CrateLiveAnalysis.analyze(new Uint8Array(bytes||0),metadata,{version,minerals,filename,source,plan,incremental:true,force,valid,progress:(message,progress)=>{stage=message;if(valid())self.postMessage({id,progress,message});}});if(!valid())return;
  const comparison=result.comparison;delete result.comparison;
  const revision='toy:'+data.analysisSourceKey+':'+id,base=reports.get(data.baseRevision);
  result.report.probabilityRevision=revision;
  if(base&&plan&&!force&&base.cells.every((c,i)=>c.x===result.report.cells[i]?.x&&c.y===result.report.cells[i]?.y)){
   result.probabilityDelta=await CrateSimulationPublication.probabilityPatch(base,result.report,{baseRevision:data.baseRevision,probabilityRevision:revision,maximumNumerator:result.maximumNumerator,candidateIndices:comparison?.base===base?comparison.indices:null,now:()=>0,valid});
  }
  if(!valid())return;reports.set(revision,result.report);while(reports.size>4)reports.delete(reports.keys().next().value);
  analysisSources.output(data,result);
  if(data.chunkedReport)CrateLiveReportTransfer.send((...args)=>self.postMessage(...args),id,result);else self.postMessage({id,...result},[result.search]);
 }catch(error){if(valid())self.postMessage({id,error:`${error.message} · ${filename} · ${version} · ${stage}`,errorDetails:{filename,version,minerals,stage,name:error.name,message:error.message,...error.context,stack:error.stack}});}
});

const sourceTransfers={};
self.onmessage=event=>{try{if(event.data.cancel!==undefined){queue.cancel(event.data.cancel);if(sourceTransfers.sourceTransfer?.id===event.data.cancel)delete sourceTransfers.sourceTransfer;return;}const data=CrateLiveReportTransfer.receiveSource(sourceTransfers,event.data);if(data)queue.submit(data);}catch(error){self.postMessage({id:event.data.id,error:error.message});}};
