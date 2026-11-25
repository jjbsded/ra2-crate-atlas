/* One active calculation and one replaceable target; keep its warm caches. */
(function(root){'use strict';
 function create(run){
  let active=null,waiting=null;
  async function pump(){
   if(active||!waiting)return;
   const ticket={data:waiting,cancelled:false};waiting=null;active=ticket;
   try{await run(ticket.data,()=>active===ticket&&!ticket.cancelled);}
   finally{if(active===ticket)active=null;if(waiting)pump();}
  }
  function submit(data){if(active)active.cancelled=true;waiting=data;void pump();}
  function cancel(id){if(active?.data.id===id)active.cancelled=true;if(waiting?.id===id)waiting=null;}
  return {submit,cancel,get active(){return active?.data.id??null;},get waiting(){return waiting?.id??null;}};
 }
 const api={create};root.CrateLiveAnalysisQueue=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
