/* Split the large cell DTO into short message tasks; numerical work is complete
 * before transfer. Legacy workers/callers still exchange one result message. */
(function(root){'use strict';
 const indices=new WeakMap();
 function send(post,id,result){
  const cells=result.report.cells,sourceCells=result.source?.cells;
  if(result.probabilityDelta&&!sourceCells){
   const delta=result.probabilityDelta,head={...result,id,reportDelta:true,report:{...result.report,cells:[]}};
   if(delta.cells.length<=256){post(head,[result.search]);return;}
   post({...head,reportDelta:false,reportDeltaHeader:true,deltaCellCount:delta.cells.length,probabilityDelta:{...delta,cells:[]}},[result.search]);
   for(let offset=0;offset<delta.cells.length;offset+=256)post({id,deltaCells:delta.cells.slice(offset,offset+256),offset});
   post({id,reportDeltaDone:true});return;
  }
  const head={...result,id,reportHeader:true,cellCount:cells.length,sourceCellCount:sourceCells?.length||0,
   report:{...result.report,cells:[]}};
  if(sourceCells)head.source={...result.source,cells:[]};
  post(head,[result.search]);
  for(const [kind,rows]of [['reportCells',cells],['sourceCells',sourceCells]])if(rows)for(let offset=0;offset<rows.length;offset+=256)
   post({id,[kind]:rows.slice(offset,offset+256),offset});
  post({id,reportDone:true});
 }
 function receive(job,data){
  if(data.reportDeltaHeader){job.deltaTransfer=data;return null;}
  if(data.deltaCells){
   const head=job.deltaTransfer,rows=head?.probabilityDelta.cells;
   if(!rows||rows.length!==data.offset||rows.length+data.deltaCells.length>head.deltaCellCount)throw Error('Invalid report delta transfer');
   rows.push(...data.deltaCells);return null;
  }
  if(data.reportDeltaDone){
   const head=job.deltaTransfer;delete job.deltaTransfer;
   if(!head||head.probabilityDelta.cells.length!==head.deltaCellCount)throw Error('Incomplete report delta transfer');
   delete head.reportDeltaHeader;delete head.deltaCellCount;return receive(job,{...head,reportDelta:true});
  }
  if(data.reportDelta){
   const base=job.baseReport,delta=data.probabilityDelta;
   if(!base||base.probabilityRevision!==delta?.baseRevision||base.cells.length!==delta.cellCount||delta.sourceSha256!==base.metadata.sourceSha256||delta.version!==base.metadata.version)throw Error('Invalid report delta base');
   let index=indices.get(base);if(!index){index=new Map(base.cells.map((c,i)=>[c.x+','+c.y,i]));indices.set(base,index);}
   const cells=base.cells.slice(),seen=new Set();
   for(const c of delta.cells){const key=c.x+','+c.y,i=index.get(key);if(i===undefined||seen.has(key))throw Error('Invalid report delta cell');seen.add(key);cells[i]=c;}
   data.report={...data.report,cells};indices.set(data.report,index);delete data.reportDelta;return data;
  }
  if(data.reportHeader){job.reportTransfer=data;return null;}
  for(const [field,target,maximum]of [['reportCells','report','cellCount'],['sourceCells','source','sourceCellCount']])if(data[field]){
   const head=job.reportTransfer,rows=head?.[target]?.cells;
   if(!rows||data.offset!==rows.length||rows.length+data[field].length>head[maximum])throw Error('Invalid report cell transfer');
   for(const row of data[field])rows.push(row);return null;
  }
  if(data.reportDone){
   const result=job.reportTransfer;delete job.reportTransfer;
   if(!result||result.report.cells.length!==result.cellCount||(result.source?.cells?.length||0)!==result.sourceCellCount)throw Error('Incomplete report cell transfer');
   delete result.reportHeader;delete result.cellCount;delete result.sourceCellCount;return result;
  }
  return data;
 }
 async function postSource(post,message,{valid=()=>true,now=()=>performance.now(),yieldToUI=()=>root.scheduler?.yield?root.scheduler.yield():new Promise(r=>setTimeout(r,0)),transfer=[]}={}){
  if(!valid())return;
  const cells=message.source?.cells;
  if(!cells||cells.length<1024){if(valid())post(message,transfer);return;}
  post({id:message.id,sourceHeader:{...message,source:{...message.source,cells:[]}},sourceCount:cells.length},transfer);
  let at=now();
  for(let offset=0;offset<cells.length;offset+=256){
   if(!valid())return;post({id:message.id,sourceRows:cells.slice(offset,offset+256),offset});
   if(now()-at>=3){await yieldToUI();at=now();}
  }
  if(valid())post({id:message.id,sourceDone:true});
 }
 function receiveSource(job,data){
  if(data.sourceHeader){job.sourceTransfer=data;return null;}
  if(data.sourceRows){
   const head=job.sourceTransfer,rows=head?.sourceHeader.source.cells;
   if(!rows||head.id!==data.id||rows.length!==data.offset||rows.length+data.sourceRows.length>head.sourceCount)throw Error('Invalid source cell transfer');
   for(const row of data.sourceRows)rows.push(row);return null;
  }
  if(data.sourceDone){
   const head=job.sourceTransfer;delete job.sourceTransfer;
   if(!head||head.id!==data.id||head.sourceHeader.source.cells.length!==head.sourceCount)throw Error('Incomplete source cell transfer');
   return head.sourceHeader;
  }
  return data;
 }
 root.CrateLiveReportTransfer={send,receive,postSource,receiveSource};
 if(typeof module!=='undefined')module.exports=root.CrateLiveReportTransfer;
})(globalThis);
