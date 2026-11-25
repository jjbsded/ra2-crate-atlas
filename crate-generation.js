/* Advisory only: reward selection and natural spawning do not mask the map. */
(function(root){
 'use strict';
 const integer=v=>{const s=String(v??'').trim();return s.startsWith('$')?parseInt(s.slice(1),16)||0:/h$/i.test(s)?parseInt(s.slice(0,-1),16)||0:parseInt(s.match(/^[+-]?\d+/)?.[0]||'0',10);};
 function inspect(map,rules){
  const reasons=[],declared=map.MULTIPLAYERDIALOGSETTINGS?.CRATES;
  if(declared!==undefined&&!/^(yes|true|1)$/i.test(declared))reasons.push('[MultiplayerDialogSettings] Crates='+declared);
  const limits=rules.CRATERULES||{};
  if(limits.CRATEMAXIMUM!==undefined&&integer(limits.CRATEMAXIMUM)<=0)reasons.push('[CrateRules] CrateMaximum='+limits.CRATEMAXIMUM);
  const triggerCrates=[],malformedActions=[];
  for(const[id,value]of Object.entries(map.ACTIONS||{})){
   const fields=value.split(',').map(s=>s.trim()),count=Math.max(0,integer(fields[0]));
   if(fields.length!==1+count*8)malformedActions.push(id);
   for(let index=0;index<Math.min(count,Math.floor((fields.length-1)/8));index++){
    const action=fields.slice(1+index*8,9+index*8);
    if(integer(action[0])===108)triggerCrates.push({id,index,triggers:Object.hasOwn(map.TRIGGERS||{},id)?[id]:[],parameters:action.slice(1)});
   }
  }
  const rewards=Object.values(rules.POWERUPS||{}),zeroRewardWeights=!!rewards.length&&rewards.every(v=>integer(v.split(',')[0])===0);
  return {disabled:!!reasons.length,reasons,triggerCrates,malformedActions,zeroRewardWeights};
 }
 function messages(info,t=s=>s){
  const out=[];
  if(info?.disabled){
   out.push(t('地图声明禁用或限制自然刷箱：')+info.reasons.join('；')+t('。仍计算落点概率。'));
   out.push(t(info.triggerCrates.length?'检测到触发生成箱子的动作；是否执行取决于触发条件。':'未检测到触发生成箱子的动作。'));
   if(info.malformedActions?.length)out.push(t('部分触发动作格式无法完整读取，可能遗漏生成箱子的动作。'));
  }
  if(info?.zeroRewardWeights)out.push(t('箱子奖励权重全部为 0；这不会禁用落箱，奖励抽取设置无效。'));
  return out;
 }
 const api={inspect,messages};root.CrateGeneration=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
