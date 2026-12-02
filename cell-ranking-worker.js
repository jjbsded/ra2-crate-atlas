/* Sorting and reverse indexes stay off the interaction thread. */
(function(root){
 'use strict';
 const order=typeof module!=='undefined'?require('./cell-list-order.js'):(importScripts('cell-list-order.js?v=1'),root.CrateCellListOrder);
 function rank(keys,values,screenY,originY=0){
  for(const key of keys)values[key]=order.rounded(values[key]);
  keys.sort((a,b)=>values[b]-values[a]||order.visual(a,b,screenY,originY));
  const positions=new Uint32Array(262144);
  for(let i=0;i<keys.length;i++)positions[keys[i]]=i+1;
  return {keys,values,positions};
 }
 if(typeof module!=='undefined')module.exports={rank};
 else root.onmessage=({data:{id,keys,values,screenY,originY}})=>{
  try{const result=rank(keys,values,screenY,originY);root.postMessage({id,...result},[result.keys.buffer,result.values.buffer,result.positions.buffer]);}
  catch(error){root.postMessage({id,error:error.message});}
 };
})(globalThis);
