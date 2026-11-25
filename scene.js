(function(root){
  'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
  const M=typeof module!=='undefined'?require('./model.js'):root.CrateModel;
  const H=typeof module!=='undefined'?require('./probability.js'):root.CrateProbability;
  const D=typeof module!=='undefined'?require('./probability-display.js'):root.CrateProbabilityDisplay;
  const O=typeof module!=='undefined'?require('./occupancy-overlay.js'):root.CrateOccupancyOverlay;
  const WIDTH=1600, HEIGHT=900;
  const GEO={ox:620,oy:96,hw:44,hh:22};
  const MAP={x:24,y:24,w:1192,h:794},PLOT={x:40,y:40,w:1160,h:700};
  const stageWidth=(WIDTH-48-4*16)/5;
  const STAGES=[['origin','01  初始坐标'],['search','02  附近搜索'],['choose','03  候选选择'],['put','04  最终放置'],['heatmap','05  概率总览']]
    .map(([phase,label],index)=>({phase,label,x:24+index*(stageWidth+16),y:838,w:stageWidth,h:46}));
  function stageLayout(trace){
    if(trace?.timing?.phases.heatmap?.enabled!==false)return STAGES;
    const width=(WIDTH-48-3*16)/4;
    return STAGES.slice(0,4).map((stage,index)=>({...stage,x:24+index*(width+16),w:width}));
  }
  function stageAt(x,y,trace){
    return stageLayout(trace).find(stage=>x>=stage.x&&x<=stage.x+stage.w&&y>=stage.y&&y<=stage.y+stage.h)?.phase??null;
  }
  // Keep the projection shared by every stage, including the probability overview.
  const SUMMARY_VIEW={scale:1,x:0,y:0};
  const C={bg:'#101921',panel:'#18242e',line:'#314350',text:'#eef5f8',muted:'#9db1c1',red:'#ff6672',blue:'#638cff',amber:'#ffd16c',green:'#51e0aa'};
  let artwork={};
  function setAssets(images,metadata){artwork={};for(const [name,image] of Object.entries(images))artwork[name]={image,...metadata[name]};}
  function point([x,y]) { return [GEO.ox+(x-y)*GEO.hw,GEO.oy+(x+y)*GEO.hh]; }
  function unproject(px,py) { const d=(px-GEO.ox)/GEO.hw,s=(py-GEO.oy)/GEO.hh;return [Math.round((s+d)/2),Math.round((s-d)/2)]; }
  function placeCallout(width,anchor,obstacles,bounds=PLOT,gap=18,height=34){
    const [x,y]=anchor,union=obstacles.reduce((a,b)=>({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),right:Math.max(a.right,b.x+b.w),bottom:Math.max(a.bottom,b.y+b.h)}),{x,y,right:x,bottom:y});
    const candidates=[[x-width/2,y+GEO.hh+gap],[x-width/2,y-GEO.hh-gap-height],[x+GEO.hw+gap,y-height/2],[x-GEO.hw-gap-width,y-height/2],
      [x-width/2,union.bottom+gap],[x-width/2,union.y-gap-height],[union.right+gap,y-height/2],[union.x-gap-width,y-height/2],
      [bounds.x+gap,bounds.y+gap],[bounds.x+bounds.w-width-gap,bounds.y+gap],[bounds.x+gap,bounds.y+bounds.h-height-gap],[bounds.x+bounds.w-width-gap,bounds.y+bounds.h-height-gap]];
    let best;
    for(const [cx,cy] of candidates){
      const box={x:Math.max(bounds.x,Math.min(bounds.x+bounds.w-width,cx)),y:Math.max(bounds.y,Math.min(bounds.y+bounds.h-height,cy)),w:width,h:height};
      const overlap=obstacles.reduce((sum,o)=>sum+Math.max(0,Math.min(box.x+width+gap,o.x+o.w)-Math.max(box.x-gap,o.x))*Math.max(0,Math.min(box.y+height+gap,o.y+o.h)-Math.max(box.y-gap,o.y)),0);
      const score=overlap*1e5+(box.x+width/2-x)**2+(box.y+height/2-y)**2;
      if(!best||score<best.score)best={...box,score};
    }return best;
  }
  function render(ctx,trace,step,progress=1,opts={}) {
    const world=trace.world||M.WORLDS.land;
    const summary=step.phase==='heatmap',heat=H.settings({...opts.heatmap,enabled:summary});
    const density=heat.enabled?(trace.probability||H.computeRandom(world)):null;
    const display=density?D.demo(density):null;
    const cellAlpha=c=>H.matches(c,heat.filter)?display.cellAlpha(c,heat):0;
    const {hw,hh,ox,oy}=GEO;
    const text=(s,x,y,size=20,color=C.text,bold=false,maxWidth)=>{ctx.fillStyle=color;ctx.font=`${bold?'bold ':''}${size}px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.fillText(s,x,y,maxWidth??WIDTH-x-30);};
    const line=(a,b,color,width=1,dash=[])=>{ctx.beginPath();ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();ctx.setLineDash([]);};
    const box=(x,y,w,h,fill,stroke=null,r=12)=>{ctx.beginPath();ctx.roundRect(x,y,w,h,r);ctx.fillStyle=fill;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1;ctx.stroke();}};
    const diamond=(cell,fill,stroke=null,width=1,inset=0)=>{const [x,y]=point(cell);ctx.beginPath();ctx.moveTo(x,y-hh+inset);ctx.lineTo(x+hw-inset,y);ctx.lineTo(x,y+hh-inset);ctx.lineTo(x-hw+inset,y);ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}};
    const wrap=(s,x,y,max=410,size=22,color=C.text,gap=36)=>{let row='';for(const token of s.match(/[A-Za-z][A-Za-z0-9_/%]*|[0-9]+(?:\.[0-9]+)*|./gu)||[]){ctx.font=`${size}px "Microsoft YaHei", sans-serif`;if(ctx.measureText(row+token).width>max&&!/[，。；：！？、）]/.test(token)){text(row,x,y,size,color);y+=gap;row=token;}else row+=token;}text(row,x,y,size,color);return y+gap;};
    const labels=[],reserved=[];
    const label=(content,x,y,color=C.text,size=17)=>{
      const lines=Array.isArray(content)?content:[content];ctx.font=`${size}px "Microsoft YaHei", sans-serif`;
      const w=Math.max(...lines.map(value=>ctx.measureText(value).width))+22,h=34+24*(lines.length-1);
      box(x-w/2,y-22,w,h,C.bg,null,6);
      lines.forEach((value,index)=>text(value,x-w/2+11,y+index*24,size,color));
      const bounds={x:x-w/2,y:y-22,w,h};reserved.push(bounds);return bounds;
    };
    const callout=(content,cell,color)=>{
      const lines=Array.isArray(content)?content:[content];
      const cells=[step.origin,step.previousOrigin,step.selected,step.failedCell,...(step.candidates||[]),...(step.visits||[]).map(v=>v.cell),
        ...(density?Object.values(density.cells).filter(c=>c.inside&&cellAlpha(c)>0).map(c=>c.cell):[])].filter(Boolean);
      const obstacles=cells.map(cell=>{const [x,y]=point(cell);return{x:x-hw,y:y-hh,w:hw*2,h:hh*2};}).concat(reserved);
      ctx.font='17px "Microsoft YaHei", sans-serif';
      const width=Math.max(...lines.map(value=>ctx.measureText(value).width))+22,height=34+24*(lines.length-1);
      const rect=placeCallout(width,point(cell),obstacles,PLOT,18,height);
      labels.push({text:lines.join('\n'),...label(lines,rect.x+rect.w/2,rect.y+22,color,17)});
    };
    const sprite=(name,cell,scale=1.2)=>{const asset=artwork[name];if(!asset)return;scale*=hw/36;const [x,y]=point(cell);ctx.drawImage(asset.image,x-asset.anchor[0]*scale,y-asset.anchor[1]*scale,asset.width*scale,asset.height*scale);};
    ctx.clearRect(0,0,WIDTH,HEIGHT);ctx.fillStyle=C.bg;ctx.fillRect(0,0,WIDTH,HEIGHT);
    ctx.save();
    box(MAP.x,MAP.y,MAP.w,MAP.h,'#121e28',C.line,15);
    // A clipped, faint sampling grid. Not every cell in this square is map terrain.
    ctx.save();ctx.beginPath();ctx.rect(PLOT.x,PLOT.y,PLOT.w,PLOT.h);ctx.clip();
    ctx.imageSmoothingEnabled=false;
    // Layer 1: original TMP ground. No annotation is drawn until all art is done.
    for(let s=2;s<=26;s++)for(let x=1;x<=13;x++){
      const y=s-x;if(y<1||y>13)continue;const cell=[x,y],valid=M.inside(cell),use=M.usable(cell);
      diamond(cell,valid?'#91a05a':'#182631');
      if(valid)sprite(M.landType(cell,world)==='Water'?'water'+((y%2)*2+x%2):'ground'+((x*3+y*5)%8),cell);
    }
    // Original map objects precede the analysis overlays.
    const objectList=Object.entries(world.objects).map(([k,kind])=>({cell:k.split(',').map(Number),kind}));
    objectList.sort((a,b)=>(a.cell[0]+a.cell[1])-(b.cell[0]+b.cell[1])||a.cell[0]-b.cell[0]);
    for(const {cell,kind} of objectList){
      const [x,y]=point(cell);
      if(kind==='ore'){sprite('ore',cell);continue;}
      if(kind==='unit'){
        const scale=artwork.rhino_body?.nativeScale?1.2:.70;
        sprite('rhino_shadow',cell,scale);
        sprite('rhino_body',cell,scale);sprite('rhino_turret',cell,scale);
      }else{
        const asset=kind==='building'?'pillbox':kind==='terrain'?'rock':kind;
        sprite(asset+'_shadow',cell);sprite(asset,cell);
      }
    }
    // Tint / probability fill precede the entire grid, numbers and search marks.
    for(let x=1;x<=13;x++)for(let y=1;y<=13;y++){
      const cell=[x,y];if(M.inside(cell)&&!M.usable(cell))diamond(cell,'#152d4b99');
    }
    if(density)for(const cell of Object.values(density.cells)){
      const a=cellAlpha(cell);if(!a)continue;
      ctx.globalAlpha=a;diamond(cell.cell,H.color(display.get(cell).multiplier,heat.palette,display.maxMultiplier));ctx.globalAlpha=1;
    }
    if(heat.showBlocked)for(const {cell} of objectList)if(M.inside(cell)&&O.demoCell(cell,world)){
      const[x,y]=point(cell);O.draw(ctx,[[[x,y-hh],[x+hw,y],[x,y+hh],[x-hw,y]]]);
    }
    for(let s=2;s<=26;s++)for(let x=1;x<=13;x++){
      const y=s-x;if(y<1||y>13)continue;const cell=[x,y],valid=M.inside(cell),use=M.usable(cell);
      diamond(cell,null,valid?'#d4edfa99':'#223540',1);
      if(valid&&opts.coords===true){const [px,py]=point(cell);ctx.font='11px "Microsoft YaHei", sans-serif';ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.strokeStyle='#142919';ctx.lineWidth=2.5;ctx.strokeText(`${x},${y}`,px-14,py+12);text(`${x},${y}`,px-14,py+12,11,'#e7f3ef');}
    }
    if(density&&opts.heatmapValues!==false)for(const cell of Object.values(density.cells)){
      if(!cell.inside||!cellAlpha(cell)||!display.showLabel(cell,heat.showBaselineValues))continue;
      const [px,py]=point(cell.cell),value=display.get(cell).multiplier.toFixed(1)+'×';
      ctx.font='bold 14px "Microsoft YaHei", sans-serif';ctx.textAlign='center';ctx.strokeStyle='#0a1424';ctx.lineWidth=3;
      ctx.strokeText(value,px,py-3);ctx.fillStyle='#ffffff';ctx.fillText(value,px,py-3);ctx.textAlign='left';
    }
    let visibleCandidates=step.candidates||[];
    if(step.phase==='search'){
      const n=opts.animateScan===false?step.visits.length:Math.max(1,Math.min(step.visits.length,Math.ceil(progress*step.visits.length)));
      step.visits.slice(0,n).forEach(v=>diamond(v.cell,v.ok?'#44ce9b66':'#ed75802c',v.ok?C.green:'#d67782',v.ok?2:1,2));
      visibleCandidates=step.visits.slice(0,n).filter(visit=>visit.ok).map(visit=>visit.cell);
      const [x,y]=step.origin,r=step.radius;
      const corners=[[x-r,y-r],[x+r,y-r],[x+r,y+r],[x-r,y+r]].map(point);
      if(r>0){for(let i=0;i<4;i++)line(corners[i],corners[(i+1)%4],C.amber,2,[7,5]);}
      if(n)diamond(step.visits[n-1].cell,null,C.amber,3,0);
    }else if(step.candidates)step.candidates.forEach(c=>diamond(c,'#42d29e55',C.green,2,2));
    if(step.origin){diamond(step.origin,'#ffd16c44',C.amber,3);const [x,y]=point(step.origin);ctx.beginPath();ctx.fillStyle=C.amber;ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();}
    if(step.selected&&step.origin&&M.key(step.selected)!==M.key(step.origin)){
      const a=point(step.origin),b=point(step.selected);line(a,b,C.amber,3,[5,5]);
    }
    if(step.selected){diamond(step.selected,step.failed?'#ed758044':'#49dca655',step.failed?C.red:C.green,4);}
    if(step.failedCell)diamond(step.failedCell,'#ed758044',C.red,4);
    if(step.phase==='retry'&&step.previousOrigin){
      const a=point(step.previousOrigin),b=point(step.origin);let end=b,angle=Math.atan2(b[1]-a[1],b[0]-a[0]);
      diamond(step.previousOrigin,'#ed758033',C.red,3);
      if(M.key(step.previousOrigin)===M.key(step.origin)){
        end=[b[0],b[1]-6];angle=Math.atan2(54,44);
        ctx.beginPath();ctx.moveTo(...end);ctx.bezierCurveTo(b[0]+44,b[1]-60,b[0]-44,b[1]-60,...end);ctx.strokeStyle=C.amber;ctx.lineWidth=2.5;ctx.stroke();
      }else line(a,b,C.amber,2.5);
      for(const offset of [-.5,.5])line(end,[end[0]-13*Math.cos(angle+offset),end[1]-13*Math.sin(angle+offset)],C.amber,2.5);
    }
    // Rectangular envelopes of the included diamond tiles.
    const border=(dmin,dmax,smin,smax,color)=>{ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.strokeRect(ox+dmin*hw,oy+smin*hh,(dmax-dmin)*hw,(smax-smin)*hh);};
    border(-8,8,8,21,C.red);border(-6,6,10,19,C.blue);
    // The generated crate is above overlays and below candidate badges.
    if(step.placed||(step.phase==='put'&&!step.failed)){
      const kind=step.crateKind||'crate';
      sprite(kind+'_shadow',step.selected);sprite(kind,step.selected);
    }
    const candidateNumbers=new Map();
    visibleCandidates.forEach((cell,index)=>{
      const key=M.key(cell);if(!candidateNumbers.has(key))candidateNumbers.set(key,{cell,numbers:[]});
      candidateNumbers.get(key).numbers.push(index+1);
    });
    for(const {cell,numbers} of candidateNumbers.values()){
      const [x,y]=point(cell),value=numbers.join('/'),selected=!!step.selected&&M.key(cell)===M.key(step.selected);
      const color=selected?(step.failed?C.red:C.amber):C.green;
      ctx.font='bold 14px "Microsoft YaHei", sans-serif';const width=ctx.measureText(value).width+10;
      box(x-width/2,y-10,width,21,C.bg,color,4);text(value,x-width/2+5,y+6,14,color,true);
    }
    ctx.restore();
    if(!step.origin||M.key(step.origin)!=='1,8')label(_t('1,8 · 左上'),...(()=>{const p=point([1,8]);return[p[0]-2,p[1]-31];})(),C.text,17);
    if(!step.origin||M.key(step.origin)!=='8,1')label(_t('8,1 · 右上'),...(()=>{const p=point([8,1]);return[p[0]+2,p[1]-31];})(),C.text,17);
    label(_t('地图边界 Size'),ox-8*hw+74,oy+21*hh+29,C.red,16);
    line([ox+6*hw,oy+10*hh],[920,oy+10*hh],C.blue,1.5,[4,4]);
    label(_t('模型可用边界 LocalSize'),1050,oy+10*hh+5,C.blue,16);
    if(step.selected){
      const caption=step.phase==='choose'?[_t('候选序号 = 帧号 % 候选数 + 1'),`${trace.frame} % ${step.candidates.length} + 1 = ${step.index+1}`]
        :`${step.failed?_t('被 Overlay 拒绝'):step.placed?(step.crateKind==='watercrate'?_t('新水箱'):_t('新陆地箱')):_t('选中')} (${step.selected})`;
      const color=step.failed?C.red:C.green;
      callout(caption,step.selected,color);
    }
    if(step.phase==='put'&&step.failed&&step.origin)callout(_t('本轮失败 → 重抽起点（仅限自然生成）'),step.origin,C.red);
    if(step.phase==='retry'&&step.previousOrigin){
      callout(_t('本轮失败 → 重抽起点（仅限自然生成）'),step.previousOrigin,C.red);
      callout(_t('重抽起点'),step.origin,C.amber);
    }
    // Coordinate compass stays separate from the map content.
    const compass=[1080,90];line(compass,[1130,115],C.text,2);line(compass,[1030,115],C.text,2);
    text('X +',1134,122,18);text('Y +',990,122,18);
    if(density){
      const ticks=H.legend(heat.palette,display.maxMultiplier);
      if(heat.palette==='multi')ticks.forEach((v,i)=>box(52+i*140,756,123,17,H.color(v),null,3));
      else{
        const gradient=ctx.createLinearGradient(52,0,1180,0);
        for(let i=0;i<=100;i++)gradient.addColorStop(i/100,H.color(Math.expm1(Math.log1p(display.maxMultiplier)*i/100),heat.palette,display.maxMultiplier));
        box(52,756,1128,17,gradient,null,3);
      }
      ticks.forEach((v,i)=>{
        const caption=H.format(v)+'×';ctx.font='14px "Microsoft YaHei", sans-serif';
        const tickX=52+i*1128/7,labelX=tickX-(i===7?ctx.measureText(caption).width:i?ctx.measureText(caption).width/2:0);
        text(caption,heat.palette==='multi'?52+i*140:labelX,798,14,C.muted);
      });
    }
    ctx.restore();
    // Explanation panel is part of the recorded video.
    box(1232,24,344,794,C.panel,C.line,15);
    let yy=wrap(trace.preset.name,1252,58,304,21,C.text,28);
    if(trace.preset.subtitle)yy=wrap(trace.preset.subtitle,1252,yy+4,304,16,C.muted,25);
    yy+=24;
    yy=wrap(step.title,1252,yy,304,24,C.amber,32)+8;
    if(step.initialLand&&step.speed)yy=wrap(_t`起点 ${step.initialLand} → ${step.speed} 搜索`,1252,yy,304,18,C.amber,28)+10;
    yy=wrap(step.text,1252,yy,304,19,C.text,28);
    line([1252,yy+8],[1556,yy+8],C.line);
    yy+=36;
    if(step.phase!=='idle')yy=wrap(_t`帧号(伪随机数)：${trace.frame}`,1252,yy,304,17,C.muted,25)+12;
    if(step.phase==='search'){
      const n=opts.animateScan===false?step.visits.length:Math.max(1,Math.min(step.visits.length,Math.ceil(progress*step.visits.length)));
      const v=step.visits[n-1];text(_t`检查顺序：${n} / ${step.visits.length}`,1252,yy,18,C.amber);yy+=31;
      if(v){text(`(${v.cell}) · ${v.ok?_t('通过'):_t('排除')} · ${v.land}`,1252,yy,20,v.ok?C.green:C.red,true);yy+=32;yy=wrap(v.reason,1252,yy,304,18,C.muted,27);}
      text(_t`已收集 ${step.visits.slice(0,n).filter(v=>v.ok).length} 条候选`,1252,yy+7,18,C.green);
    }else if(step.phase==='choose'){
      text(_t('候选记录（按扫描顺序）'),1252,yy,18,C.green);yy+=30;
      yy=wrap(step.candidates.map((c,i)=>`${i===step.index?_t('选中 '):''}${i+1}:(${c})`).join('  '),1252,yy,304,17,C.muted,26);
      if(step.radius===0)wrap(_t('r=0 的上下行会重复记录原格两次。'),1252,yy+8,304,17,C.muted,25);
    }else if(step.phase==='retry'){
      wrap(_t`第 2 轮起点 (${step.origin})`,1252,yy,304,20,C.amber,29);
    }else if(summary){
      wrap(_t`最高倍率 ${display?display.maxMultiplier.toFixed(1):D.demo(trace.probability).maxMultiplier.toFixed(1)}×`,1252,yy,304,20,C.green,29);
    }else if(step.phase!=='idle'){
      wrap(step.phase==='done'?_t('成功后退出本次调用'):_t('附近搜索 → 候选选择 → 最终放置'),1252,yy,304,19,C.green,28);
    }
    const phaseIndex={origin:0,search:1,choose:2,put:3,done:3,retry:3,exhausted:3,heatmap:4}[step.phase];
    stageLayout(trace).forEach((stage,index)=>{
      const active=index===phaseIndex,available=trace.steps.some(candidate=>candidate.phase===stage.phase);
      box(stage.x,stage.y,stage.w,stage.h,active?'#3b3b2a':C.panel,active?C.amber:null,8);
      text(_t(stage.label),stage.x+16,stage.y+30,19,active?C.amber:available?C.muted:'#62727f',true,stage.w-32);
    });
    return {labels};
  }
  const api={WIDTH,HEIGHT,GEO,MAP,PLOT,STAGES,SUMMARY_VIEW,stageLayout,stageAt,placeCallout,point,unproject,render,setAssets};if(typeof module!=='undefined')module.exports=api;root.CrateScene=api;
})(typeof globalThis!=='undefined'?globalThis:this);
