/* Map sprite identity and the intact high-bridge frame lattice. */
(function(root){
 'use strict';
 const high=new Set(['BRIDGE1','BRIDGE2','BRIDGEB1','BRIDGEB2']);
 const variation=[0,1,2,3,3,2,1,0,2,3,0,1,1,0,3,2];
 function frame(cell){
  if(cell.visualOverlay)return cell.visualOverlay[1];
  const f=cell.overlayData;
  return high.has(cell.overlayName)&&(f===0||f===9)?f+variation[(cell.x&3)|((cell.y&3)<<2)]:f;
 }
 function key(overlay,name,f,signature){
  return JSON.stringify([+overlay,signature[0],f,signature,high.has(name)?name:'']);
 }
 const fields=['IMAGE','WALL','TIBERIUM','ISVEINS','CRATE','ISVEINHOLEMONSTER','LAND','SPAWNSTIBERIUM','YDRAWFUDGE'];
 const signature=(rules,name)=>fields.map(k=>String(rules[name]?.[k]??(k==='IMAGE'?name:'')).toUpperCase());
 // The game scans a decimal prefix. In particular, stock INBLULMP's "0,01" reads as 0.
 function lightNumber(value,fallback=0){
  if(typeof value==='number')return Number.isFinite(value)?value:fallback;
  const token=String(value??'').split(';',1)[0],n=parseFloat(token)*(token.includes('%')?.01:1);
  return Number.isFinite(n)?n:fallback;
 }
 const api={high,frame,key,signature,lightNumber};root.CrateToySpriteState=api;
 if(typeof module!=='undefined')module.exports=api;
})(globalThis);
