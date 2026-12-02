/* Bridge damage units, not connected-component deletion. See docs/simulation-mode.md. */
(function(root){
 'use strict';
 const key=(x,y)=>`${x},${y}`,high=new Set([24,25,237,238]);
 function low(index){const base=index>=205&&index<=232?205:index>=74&&index<=101?74:null;if(base===null)return null;const n=index-base;return {base,axis:n<=8||n>=18&&n<=21||n===26?'x':'y'};}
 // A high span projects four deck cells from one packed overlay. Low spans own
 // three overlay records, with data frames 0, 1 and 2 across their width.
 function stamp(index){
  const info=low(index);
  if(!info&&!high.has(index))return null;
  const axis=info?.axis||([24,237].includes(index)?'x':'y'),offsets=info?[-1,0,1]:[-2,-1,0,1];
  const footprint=offsets.map(n=>axis==='x'?[0,n]:[n,0]);
  const frame=info?1:axis==='x'?0:9;
  const bridgeParts=info?footprint.map(([dx,dy],frame)=>({dx,dy,index,frame})):[{dx:0,dy:0,index,frame}];
  return {footprint,bridgeParts,frame};
 }
 function segments(source,lookup){
  const out=[],claimed=new Set(),lowCells=[];
  for(const [p,c] of lookup){
   if(high.has(c.overlay)){
    const axis=[24,237].includes(c.overlay)?'x':'y';
    const cells=stamp(c.overlay).footprint.map(([dx,dy])=>key(c.x+dx,c.y+dy)).filter(q=>lookup.has(q));
    out.push({id:p,kind:'high',x:c.x,y:c.y,axis,owners:[p],cells});
   }else if(low(c.overlay))lowCells.push(c);
  }
  function addLow(c,info,members){
   const owners=members.map(v=>key(v.x,v.y));
   for(const p of owners)claimed.add(p);
   out.push({id:key(c.x,c.y),kind:'low',x:c.x,y:c.y,...info,owners,cells:owners});
  }
  function sameStrip(c,info){const next=low(c?.overlay);return next?.base===info.base&&next.axis===info.axis;}
  function neighbor(c,axis,n){return lookup.get(key(c.x+(axis==='y'?n:0),c.y+(axis==='x'?n:0)));}
  for(const c of lowCells){
   if(c.overlayData!==1)continue;
   const info=low(c.overlay),left=neighbor(c,info.axis,-1),right=neighbor(c,info.axis,1);
   if(sameStrip(left,info)&&left.overlayData===0&&sameStrip(right,info)&&right.overlayData===2)addLow(c,info,[left,c,right]);
  }
  // Old edits and custom maps can omit or repeat frames. Partition the
  // remaining runs without claiming a neighbouring span or an unrelated cell.
  for(const c of lowCells){
   if(claimed.has(key(c.x,c.y)))continue;
   const info=low(c.overlay),available=v=>sameStrip(v,info)&&!claimed.has(key(v.x,v.y));
   let start=c,prev;
   while(available(prev=neighbor(start,info.axis,-1)))start=prev;
   while(available(start)){
    const members=[start];
    for(let step=1;step<3;step++){const next=neighbor(start,info.axis,step);if(!available(next))break;members.push(next);}
    addLow(members.length===3?members[1]:members.find(v=>v.overlayData===1)||members[0],info,members);
    start=neighbor(start,info.axis,members.length);
   }
  }
  return out;
 }
 function edit(segments,lookup,targets,write,restore=false,canDamage=()=>true,erase=false){const byId=new Map(segments.map(s=>[s.id,s])),at=new Map(),fallen=new Set();for(const s of segments)for(const p of s.cells)at.set(p,s);
  const chosen=new Set([...targets].map(p=>at.get(p)).filter(s=>s&&(restore||canDamage(s)&&(erase||s.kind==='high'||s.owners.length===3))));const get=s=>lookup.get(s.id),neighbor=(s,d)=>byId.get(key(s.x+(s.axis==='x'?d:0),s.y+(s.axis==='y'?d:0)));
  function set(p,index,frame){const c=lookup.get(p);if(!c)return;write(p,[index,frame]);c.overlay=index;c.overlayData=frame;}
  function setStrip(s,index){for(const p of s.cells){const c=lookup.get(p);set(p,index,c.overlayData);}if(index===s.base+26||index===s.base+27)for(const p of s.cells)fallen.add(p);}
  function highEdge(s,d){const n=neighbor(s,d);if(!n||n.kind!=='high'||n.axis!==s.axis||!canDamage(n)||!high.has(get(n)?.overlay))return;const c=get(n),vertical=s.axis==='y',edge=vertical?(d>0?17:16):(d>0?7:8),opposite=vertical?(d>0?16:17):(d>0?8:7);
   if(c.overlayData===opposite){set(n.id,255,0);for(const p of n.cells)fallen.add(p);highEdge(n,d);}else if(c.overlayData<=(vertical?15:6))set(n.id,c.overlay,edge);
  }
  function lowEdge(s){const c=get(s);if(!c||s.owners.length!==3||!canDamage(s)||low(c.overlay)?.base!==s.base)return;const n=c.overlay-s.base,rot=s.axis==='y',a=get(neighbor(s,rot?-1:1)||{}),b=get(neighbor(s,rot?1:-1)||{}),offset=rot?9:0;
   const av=a?a.overlay-s.base:-1,bv=b?b.overlay-s.base:-1;
   const mask=([4+offset,6+offset,8+offset,rot?23:19].includes(av)?1:[7+offset,rot?27:26].includes(av)?2:0)|([5+offset,6+offset,7+offset,rot?25:21].includes(bv)?4:[8+offset,rot?27:26].includes(bv)?8:0);
   if(!mask)return;let value;if(n<18){const table={1:5,2:8,4:4,5:6,6:8,8:7,9:7,10:rot?18:26};value=table[mask];if(value===undefined)return;value+=offset;}else if([18,20,22,24].includes(n))value=n+1;else return;
   setStrip(s,s.base+value);
  }
  if(restore){
   for(const s of chosen)for(const p of s.owners){const original=restore.get(p);set(p,original.overlay,original.overlayData);}
   // Reset only neighbouring edge artwork; retain other collapsed segments.
   const edges=new Set();for(const s of chosen)for(const d of [-1,0,1]){const n=d?neighbor(s,d):s;if(n)edges.add(n);}
   for(const s of edges){const c=get(s);if(s.kind==='high'?high.has(c?.overlay):low(c?.overlay)?.base===s.base&&![s.base+26,s.base+27].includes(c.overlay))for(const p of s.owners){const o=restore.get(p);set(p,o.overlay,o.overlayData);}}
   for(const s of edges){const c=get(s);if(s.kind==='high'){if(high.has(c?.overlay))for(const d of [-1,1]){const n=neighbor(s,d);if(n&&!high.has(get(n)?.overlay)){const edge=s.axis==='y'?(d<0?17:16):(d<0?7:8);set(s.id,c.overlay,edge);}}}
    else if(c&&![s.base+26,s.base+27].includes(c.overlay))lowEdge(s);
   }
  }else for(const s of chosen){const c=get(s);if(!c)continue;if(s.kind==='high'){if(!high.has(c.overlay))continue;const f=c.overlayData;set(s.id,255,0);for(const p of s.cells)fallen.add(p);if(![8,16].includes(f))highEdge(s,1);if(![7,17].includes(f))highEdge(s,-1);}
   else {const n=c.overlay-s.base;if(n<0||n>27)continue;const value=n<18?(s.axis==='x'?26:27):[18,20,22,24].includes(n)?n+1:n;setStrip(s,s.base+value);for(const d of [-1,1]){const next=neighbor(s,d);if(next?.kind==='low'&&next.base===s.base&&next.axis===s.axis)lowEdge(next);}}
  }
  if(erase)for(const s of chosen){
   for(const p of s.owners)set(p,255,0);
   for(const p of s.cells)fallen.add(p);
  }
  return {fallen,selected:[...chosen].flatMap(s=>s.cells)};
 }
 root.CrateSimulationBridges={segments,edit,stamp,isBridge:index=>high.has(index)||!!low(index)};if(typeof module!=='undefined')module.exports=root.CrateSimulationBridges;
})(globalThis);
