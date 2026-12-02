/* One reference for hypothetical cells, placed units, statistics and exports.
 * In an open field, occupying the center redistributes its original 1× mass
 * to the first ring. Every radius >= 2 contains that ring, so the reference
 * is the full square's area, rather than area - 1. Radius 1 yields zero for
 * an occupied center; use denominator 1 to avoid a meaningless 0/0. */
(function(root){
 'use strict';
 const validRadius=value=>Number.isFinite(value)&&value>=0&&Number.isSafeInteger((2*Math.ceil(value)-1)**2);
 const radius=value=>validRadius(Number(value))&&value!==''&&value!=null?Math.max(1,Math.ceil(Number(value))):3;
 const baseline=value=>(2*radius(value)-1)**2;
 // Match the precision used on Buff labels, including small nonzero values.
 const displayed=(value,oneDecimal=false)=>{
  const n=Math.abs(value);
  if(oneDecimal)return Math.floor(n*10+.5+Number.EPSILON*Math.max(1,n*10)*2)/10;
  return n>0&&n<.01?Number(n.toPrecision(2)):Math.round((n+Number.EPSILON)*100)/100;
 };
 const isBaseline=(value,base=1,rounded=false)=>rounded?displayed(value,true)===displayed(base,true):Math.abs(value-base)<1e-9*Math.max(1,base);
 function color(value,palette='warm',maximum=1,configuration){const colors=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null);return colors.color(value,palette,Math.max(1,maximum),configuration);}
 function textColor(value,palette='warm',maximum=1,enabled=true,configuration){const colors=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null);return colors.labelColor(value,palette,Math.max(1,maximum),enabled,configuration);}
 function paletteSettings(){const colors=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null);return colors.paletteSettings();}
 function labelSize(scale,base,configuration){const colors=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null);return colors.labelSize(scale,base,configuration);}
 function labelStrokeWidth(size,configuration){const colors=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null);return colors.labelStrokeWidth(size,configuration);}
 // Match the crate placed on the landing cell (water is LandType 2).
 const dropTerrain=(type,crossTerrain)=>crossTerrain||type==='YHVR'?'all':type==='HYD'?'water':'land';
 const acceptsDrop=(terrain,water)=>terrain==='all'||(terrain==='water')===water;
 function inCamera(c,rect){
  if(c.virtual)return false;
  if(Number.isFinite(c.cameraCoverage))return c.cameraCoverage>0;
  if(!rect)return c.usable!==false||!!c.visibleBand;
  return c.px+30>rect[0]&&c.px-30<rect[0]+rect[2]&&c.py+15>rect[1]&&c.py-15<rect[1]+rect[3];
 }
 // Use the simulated hover unit's terrain mask. A unit occupying otherwise open ground is not a terrain obstacle.
 function passableTerrain(c){
  if(!c||c.virtual||!c.usable||c.terrainError||c.overlayError||c.wall)return false;
  const deck=c.bridge?.kind==='high';
  if(!deck&&(c.land==null||c.land===3||c.land===4||c.terrain&&c.occupiedGround))return false;
  return !/^(?:[A-Z]?ROCK)\d+$/i.test(c.overlayName||'');
 }
 const api={passableTerrain,dropTerrain,acceptsDrop,inCamera,radius,validRadius,baseline,isBaseline,displayed,color,textColor,paletteSettings,labelSize,labelStrokeWidth};root.CrateBuffReference=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
