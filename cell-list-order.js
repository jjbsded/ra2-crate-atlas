/* Shared displayed precision and screen-space order for every cell list. */
(function(root){
 'use strict';
 const rounded=value=>Number(value.toFixed(Math.abs(value)>=10?1:2));
 const amount=value=>(Math.abs(value)>=10?value.toFixed(1):value.toFixed(2).replace(/\.?0+$/,''))+'×';
 const horizontal=key=>(key&511)-(key>>>9);
 function visual(a,b,screenY,originY=0){
  const ay=screenY?.[a],by=screenY?.[b],topA=Number.isFinite(ay)?ay:15*((a&511)+(a>>>9))+originY,topB=Number.isFinite(by)?by:15*((b&511)+(b>>>9))+originY;
  return topA-topB||horizontal(a)-horizontal(b)||a-b;
 }
 async function coordinates(items,lookup,{originY=0,valid=()=>true,yieldToUI=()=>new Promise(resolve=>setTimeout(resolve,0))}={}){
  let keys=new Uint32Array(items.length),scratch=new Uint32Array(items.length),screenY=new Float32Array(262144),positions=new Uint32Array(262144),slice=performance.now();screenY.fill(NaN);
  async function pause(){if(performance.now()-slice<2)return true;await yieldToUI();slice=performance.now();return valid();}
  for(let i=0;i<items.length;i++){
   const [x,y]=items[i],key=y*512+x;keys[i]=key;const c=lookup?.get(x+','+y);if(Number.isFinite(c?.py))screenY[key]=c.py;
   if((i&255)===255&&!await pause())return null;
  }
  // Cooperative merge sorting bounds work between yields even for unusually
  // large blocked-cell lists. It never changes the report's coordinate arrays.
  let work=0;
  for(let width=1;width<keys.length;width*=2){
   for(let start=0;start<keys.length;start+=width*2){
    let a=start,b=Math.min(start+width,keys.length),endA=b,endB=Math.min(start+width*2,keys.length),out=start;
    while(a<endA||b<endB){scratch[out++]=b>=endB||a<endA&&visual(keys[a],keys[b],screenY,originY)<=0?keys[a++]:keys[b++];if((++work&511)===0&&!await pause())return null;}
   }
   [keys,scratch]=[scratch,keys];
  }
  for(let i=0;i<keys.length;i++){positions[keys[i]]=i+1;if((i&511)===511&&!await pause())return null;}
  return valid()?{keys,positions}:null;
 }
 const api={rounded,amount,visual,coordinates};root.CrateCellListOrder=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
