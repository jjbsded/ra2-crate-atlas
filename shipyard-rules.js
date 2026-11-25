/* Explicit map code only. AIBuildThis=no does not ban player construction. */
(function(root){
 'use strict';
 const yes=v=>/^(yes|true|1)$/i.test(String(v));
 function integer(value){const text=String(value).trim();return /^[+-]?\d+$/.test(text)?Number(text):/^\$[0-9a-f]+$/i.test(text)?parseInt(text.slice(1),16):/^[0-9a-f]+h$/i.test(text)?parseInt(text.slice(0,-1),16):null;}
 function inspect(map,rules){
  const registered=Object.values(rules.BUILDINGTYPES||{}),types=[...new Set((registered.length?registered:['GAYARD','NAYARD','YAYARD']).map(v=>v.toUpperCase()))].filter(kind=>{const c=rules[kind];return c&&(['GAYARD','NAYARD','YAYARD'].includes(kind)||yes(c.NAVAL)&&String(c.FACTORY).toUpperCase()==='UNITTYPE'&&yes(c.WATERBOUND));});
  const blocked=[],unknown=[];
  for(const kind of types){const c=map[kind]||{};if(c.TECHLEVEL===undefined)continue;const raw=c.TECHLEVEL,value=integer(raw),item={type:kind,code:'['+kind+'] TechLevel='+raw};if(value===null)unknown.push(item);else if(value<0||value>10)blocked.push(item);}
  return {checked:true,types,blocked,unknown,allDisabled:!!types.length&&blocked.length===types.length};
 }
 const api={inspect};root.CrateShipyardRules=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
