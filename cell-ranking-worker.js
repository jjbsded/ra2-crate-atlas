/* Sorting and reverse indexes stay off the interaction thread. */
(function(root){
 'use strict';
 const order=typeof module!=='undefined'?require('./cell-list-order.js'):(importScripts('cell-list-order.js?v=1'),root.CrateCellListOrder);
 function rank(keys,values,screenY,originY=0,difference=false,baseMultiplier=1){
  const floor=order.rounded(baseMultiplier);
  keys=keys.filter(key=>{values[key]=order.rounded(values[key]);return difference?values[key]!==0:values[key]>floor;});
  keys.sort((a,b)=>values[b]-values[a]||order.visual(a,b,screenY,originY));
  const positions=new Uint32Array(262144);
  for(let i=0;i<keys.length;i++)positions[keys[i]]=i+1;
  return {keys,values,positions};
 }
 if(typeof module!=='undefined')module.exports={rank};
 else root.onmessage=({data:{id,keys,values,screenY,originY,difference,baseMultiplier}})=>{
  try{const result=rank(keys,values,screenY,originY,difference,baseMultiplier);root.postMessage({id,...result},[result.keys.buffer,result.values.buffer,result.positions.buffer]);}
  catch(error){root.postMessage({id,error:error.message});}
 };
})(globalThis);
