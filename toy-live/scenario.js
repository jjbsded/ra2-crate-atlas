/* Scenario-only records. Keep the report compact even for large campaigns. */
(function(root){
 'use strict';
 function* actions(map){
  for(const [id,row] of Object.entries(map.ACTIONS||{})){
   const trigger=map.TRIGGERS?.[id]?.split(','),[count,...items]=row.split(',').map(s=>s.trim());
   if(!trigger||trigger.length<4||(trigger.length>=7&&trigger.slice(4,7).every(v=>v.trim()==='0'))||!/^\d+$/.test(count)||items.length!==Number(count)*8)continue;
   for(let i=0;i<items.length;i+=8)yield {id,trigger,a:items.slice(i,i+8)};
  }
 }
 function ranges(map,size,initial,clip){
  const choices=[{rect:initial}],seen=new Set([initial.join(',')]);
  for(const {a,trigger} of actions(map)){
   const fields=a.slice(3,7);
   if(a[0]!=='40'||!fields.every(v=>/^[+-]?\d{1,6}$/.test(v)))continue;
   const rect=fields.map(Number),key=rect.join(',');
   if(!seen.has(key)&&Math.min(...clip(size,rect).slice(2))>0){choices.push({rect,name:trigger[2].trim()});seen.add(key);}
  }
  return choices;
 }
 function blastLocations(map){
  const blasts=[];
  for(const {a,trigger,id} of actions(map)){
   if(a[0]!=='42'||trigger[3].trim()!=='0')continue;
   const event=map.EVENTS?.[id]?.split(',').map(v=>v.trim()).join(',');
   if(!['1,13,0,0','1,13,0,1'].includes(event)||!/^[a-z]{1,4}$/i.test(a[7]))continue;
   let index=0;for(const c of a[7].toUpperCase())index=index*26+c.charCodeAt(0)-64;
   const pos=map.WAYPOINTS?.[index-1];
   if(/^\d+$/.test(pos||''))blasts.push([pos%1000,Math.floor(pos/1000),a[2]]);
  }
  return blasts;
 }
 function explosionWeapons(map,rules){
  const ordered=new Set(),add=name=>{if(name&&!['NONE','<NONE>'].includes(name.toUpperCase()))ordered.add(name.toUpperCase());};
  add(rules.GENERAL?.DROPPODWEAPON);
  for(const n of Object.values(rules.SUPERWEAPONTYPES||{}))add(rules[n.toUpperCase()]?.WEAPONTYPE);
  const keys=['DEATHWEAPON','PRIMARY','SECONDARY','ELITEPRIMARY','ELITESECONDARY'];
  for(let i=1;i<=18;i++)keys.push('WEAPON'+i,'ELITEWEAPON'+i);
  keys.push('OCCUPYWEAPON','ELITEOCCUPYWEAPON');
  for(const section of ['BUILDINGTYPES','AIRCRAFTTYPES','VEHICLETYPES','INFANTRYTYPES']){
   for(const n of new Set([...Object.values(rules[section]||{}),...Object.values(map[section]||{})])){
    const cfg=rules[n.toUpperCase()];if(cfg)for(const k of keys)add(cfg[k]);
   }
  }
  return {...Array.from(ordered),...rules.WEAPONTYPES,...map.WEAPONTYPES};
 }
 function lighting(map,rules,cellAt){
  const number=(root.CrateToySpriteState||(typeof require==='function'&&require('./sprite-state.js'))).lightNumber;
  const cfg=name=>({...rules[name?.toUpperCase()],...map[name?.toUpperCase()]}),lamps=[],sites=[],deaths=new Map();
  const blasts=blastLocations(map),positions=new Set(blasts.map(([x,y])=>x+','+y));
  for(const row of Object.values(map.STRUCTURES||{})){
   const f=row.split(',').map(s=>s.trim());if(f.length<5||!f.slice(2,5).every(v=>/^\d+$/.test(v))||+f[2]<=0)continue;
   const x=+f[3],y=+f[4],cell=cellAt(x,y),c=rules[f[1].toUpperCase()]||{};if(!cell)continue;
   const overrides=map[f[1].toUpperCase()],radius=Math.trunc(number(c.LIGHTVISIBILITY,5000));
   const values=['LIGHTINTENSITY','LIGHTREDTINT','LIGHTGREENTINT','LIGHTBLUETINT'].map((k,i)=>{
    const v=number(c[k],i?1000:0);return overrides&&!(k in overrides)?Math.trunc(Math.trunc(v*1000+.1)/1000):v;
   });
   const lamp=Math.trunc(values[0]*1000+.1)&&radius>0?[x,y,cell.level,radius,...values]:null;
   if(lamp)lamps.push(lamp);
   if(positions.has(x+','+y)&&/^(yes|true|1)$/i.test(c.EXPLODES)&&c.DEATHWEAPON){
    const key=x+','+y;if(!deaths.has(key))deaths.set(key,[]);deaths.get(key).push({c,health:+f[2],lamp});
   }
  }
  const destroyed=new Set();
  if(blasts.length){
   const order=explosionWeapons(map,rules),armor='NONE FLAK PLATE LIGHT MEDIUM HEAVY WOOD STEEL CONCRETE SPECIAL_1 SPECIAL_2'.split(' ');
   const radiation=(x,y,w)=>{const cell=cellAt(x,y);if(w.RADLEVEL&&cell)sites.push([x,y,cell.level,w.RADLEVEL,cfg(w.WARHEAD).CELLSPREAD||'0']);};
   for(const [x,y,weapon] of blasts){
    const w=cfg(order[weapon]||weapon),verses=cfg(w.WARHEAD).VERSES?.split(',')||[];radiation(x,y,w);
    for(const unit of deaths.get(x+','+y)||[]){
     const {c,health,lamp}=unit,verse=verses[armor.indexOf((c.ARMOR||'none').toUpperCase())]?.trim();
     if(!verse||unit.dead)continue;
     const factor=Number(verse.replace(/%$/,''))/(verse.endsWith('%')?100:1);
     if(Number(w.DAMAGE)*factor>=Math.max(1,Number(c.STRENGTH)*health/256)){
      unit.dead=true;if(lamp)destroyed.add(lamp);radiation(x,y,cfg(c.DEATHWEAPON));
     }
    }
   }
  }
  if(!lamps.length&&!sites.length)return null;
  const rad=cfg('RADIATION'),radiation={};
  for(const k of ['RADCOLOR','RADLIGHTFACTOR','RADTINTFACTOR','RADLEVELMAX'])if(k in rad)radiation[k]=rad[k];
  return {lamps:lamps.filter(l=>!destroyed.has(l)),sites,radiation};
 }
 const api={ranges,lighting};root.CrateLiveScenario=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
