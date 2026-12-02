/* A percentile-position control over the current multiplier distribution.
 * Samples are deduplicated after rounding; occurrence counts are irrelevant. */
(function(root){
 'use strict';
 const D=root.CrateProbabilityDisplay||(typeof require==='function'?require('./probability-display.js'):null);
 function mapping(maximum,median,count=0,base=1){
  const rawMaximum=maximum,rawMedian=median;maximum=Math.max(base,maximum);median=Math.min(maximum,Math.max(base,median??base));
  const mix=(a,b,t)=>Number((a+(b-a)*t).toPrecision(15));
  return {maximum,median,base,rawMaximum,rawMedian,count,
   at(position){const p=Math.max(0,Math.min(100,position));return p<=10?base*p/10:p===50?median:p===100?maximum:p<50?mix(base,median,(p-10)/40):mix(median,maximum,(p-50)/50);},
   position(value){if(value<=base)return base?Math.max(0,value)*10/base:0;if(value>=maximum)return 100;return value<=median&&median>base?10+40*(value-base)/(median-base):50+50*(value-median)/(maximum-median);}
  };
 }
 function* steps(values,{absolute=false,baseMultiplier=1,displayed=v=>v}={}){
  const unique=new Set();let maximum=0,work=0;
  for(let value of values){if(absolute)value=Math.abs(value);if(Number.isFinite(value)&&value>=0){maximum=Math.max(maximum,displayed(value));if(value>baseMultiplier)unique.add(Math.round(D.round(value)*10));}if((++work&511)===0)yield;}
  const sorted=[...unique].sort((a,b)=>a-b),n=sorted.length,i=n>>>1,median=n?(n%2?sorted[i]/10:(sorted[i-1]+sorted[i])/20):baseMultiplier;
  return mapping(maximum,median,n,baseMultiplier);
 }
 function build(values,options){let part;const work=steps(values,options);do{part=work.next();}while(!part.done);return part.value;}
 function create({range,input,getSource,onChange=()=>{},onError=error=>root.console?.error(error)}){
  let scale=build([]),minimum=Number(input.value)||0,desired=null,ticket=0,pending=false;
  const same=(a,b)=>a&&b&&a.identity===b.identity&&a.revision===b.revision&&a.kind===b.kind&&a.absolute===b.absolute&&a.baseMultiplier===b.baseMultiplier;
  const defer=()=>root.scheduler?.postTask?root.scheduler.postTask(()=>{},{priority:'background'}):new Promise(resolve=>root.setTimeout(resolve,0));
  function sync(position=scale.position(minimum)){range.value=String(position);range.setAttribute('aria-valuetext',minimum+'×');range.title=`0% → 0× · 10% → ${scale.base}× · 50% → ${scale.median}× · 100% → ${scale.maximum}×`;}
  function set(value,{syncInput=true,notify=true,position}={}){minimum=value;if(syncInput){input.value=String(value);input.setCustomValidity('');}sync(position);if(notify)onChange();}
  // Quantize after mapping the pointer position onto the multiplier scale.
  function setFromSlider(value,options){set(D.round(value),options);}
  range.min='0';range.max='100';range.step='0.1';
  range.addEventListener('input',()=>{const position=Number(range.value);setFromSlider(scale.at(position),{position});});
  root.CrateNumericInput.bind(input,{get:()=>minimum,set:value=>set(value,{syncInput:false}),valid:value=>value>=0});
  async function calculate(source,id){const work=steps(source.values(),{absolute:source.absolute,baseMultiplier:source.baseMultiplier,displayed:source.displayed});try{
   await defer();let part;
   do{if(id!==ticket){work.return();return;}const started=performance.now();do{part=work.next();}while(!part.done&&performance.now()-started<2);if(!part.done)await defer();}while(!part.done);
   if(id!==ticket)return;const current=getSource();if(!current||current.pending||!same(source,current)){desired=null;pending=false;refresh();return;}
   scale=part.value;pending=false;sync();
  }catch(error){if(id===ticket){pending=false;onError(error);}}}
  function refresh(){const source=getSource();if(!source){if(desired){++ticket;desired=null;pending=false;}return;}if(source.pending||same(source,desired))return;desired=source;pending=true;void calculate(source,++ticket);}
  sync();
  return {refresh,set,setFromSlider,get value(){return minimum;},get scale(){return scale;},get status(){return {pending,revision:ticket,kind:desired?.kind};}};
 }
 const api={build,steps,create};root.CrateThresholdScale=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
