/* Keep the native scrollports and draw their vertical thumbs in the sidebar margin. */
(function(root){
 'use strict';
 function install(aside){
  const frame=aside.parentElement,t=root.CrateI18n?.t||(s=>s);
  const ports=[aside,...aside.querySelectorAll('#regionEditor,.region-ranking-scroll,.placement-region-details > section')];
  const bars=new Map();
  let pending=false;
  function schedule(){
   if(pending)return;
   pending=true;requestAnimationFrame(update);
  }
  // A tail belongs to the tab that folded. Keeping it inside that tab also
  // lets the existing per-tab scroll restoration restore a partly used tail.
  function trimTail(port,bar,top,viewport=port.clientHeight){
   const tail=bar.tail;
   if(!tail)return;
   if(!tail.node.isConnected){bar.tail=null;return;}
   if(!viewport||!tail.node.getClientRects().length)return;
   const limit=Math.min(tail.limit,Math.max(0,top));
   // The start of the tail is the real content end, including when all
   // the remaining content is shorter than a viewport.
   const end=tail.node.getBoundingClientRect().top-port.getBoundingClientRect().top-port.clientTop
    +port.scrollTop+parseFloat(getComputedStyle(port).paddingBottom);
   if(limit===0||end>=limit+viewport){
    tail.node.remove();bar.tail=null;
   }else{
    if(tail.limit!==limit){
     tail.node.style.setProperty('--fold-scroll-limit',limit+'px');tail.limit=limit;
    }
    // Keep an auto-height panel as tall as its previous viewport. The
    // out-of-flow end marker supplies the scroll range independently.
    const size=Math.max(0,Math.ceil(viewport-end));
    if(tail.size!==size){tail.node.style.height=size+'px';tail.size=size;}
   }
  }
  function preserveFold(details){
   const port=details.closest('.aside-scrollport'),bar=bars.get(port);
   if(!bar||!details.getClientRects().length)return;
   const top=bar.lastTop;
   if(!(top>0))return;
   const owner=port===aside?details.closest('#mapAside > *'):port;
   if(!owner)return;
   let tail=bar.tail;
   if(tail?.node.parentNode!==owner){
    tail?.node.remove();
    const node=document.createElement('div');
    node.className='aside-fold-tail';node.setAttribute('aria-hidden','true');
    owner.append(node);bar.tail=tail={node,size:0};
   }
   tail.limit=top;tail.node.style.setProperty('--fold-scroll-limit',top+'px');
   trimTail(port,bar,top,bar.lastHeight);
   port.scrollTop=top;
  }
  function scrollTo(port,bar,top){
   port.scrollTop=top;
   if(bar.tail&&port.scrollTop<bar.tail.limit)trimTail(port,bar,port.scrollTop);
  }
  function update(){
   pending=false;
   const frameTop=frame.getBoundingClientRect().top;
   const minLength=parseFloat(getComputedStyle(frame).getPropertyValue('--thumb-min-length'));
   for(const [port,bar] of bars){
    if(port.clientHeight){
     bar.lastTop=port.scrollTop;bar.lastHeight=port.clientHeight;
     if(bar.tail)trimTail(port,bar,bar.lastTop,bar.lastHeight);
    }
    const thumb=bar.thumb,range=port.scrollHeight-port.clientHeight;
    if(range<=0||!port.clientHeight||getComputedStyle(port).overflowY==='hidden'){
     thumb.hidden=true;bar.drag=null;continue;
    }
    const rect=port.getBoundingClientRect();
    let top=rect.top+port.clientTop-frameTop;
    const bottom=top+port.clientHeight;
    if(port===aside)top=Math.max(top,aside.querySelector('.region-aside-tabs').getBoundingClientRect().bottom-frameTop);
    const height=bottom-top;
    if(height<=1){thumb.hidden=true;bar.drag=null;continue;}
    // Leave some travel even when the configured minimum exceeds the available space.
    const length=Math.min(height-1,Math.max(minLength,height*port.clientHeight/port.scrollHeight));
    const travel=height-length,ratio=Math.max(0,Math.min(1,port.scrollTop/range));
    Object.assign(bar,{top,length,travel,range});
    thumb.hidden=false;thumb.style.height=length+'px';thumb.style.transform='translateY('+(top+travel*ratio)+'px)';
    thumb.setAttribute('aria-valuenow',String(Math.round(ratio*100)));
   }
  }
  const sizes=new ResizeObserver(schedule);
  // Direct children cover the contents of each scrollport (including a folded panel or a table).
  // Their size can change while the scrollport's own border box stays fixed.
  const children=new MutationObserver(records=>{
   for(const record of records){
    for(const el of record.removedNodes)if(el.nodeType===1&&!el.isConnected)sizes.unobserve(el);
    for(const el of record.addedNodes)if(el.nodeType===1)sizes.observe(el);
   }
   schedule();
  });
  for(const [index,port] of ports.entries()){
   const thumb=document.createElement('div');
   if(!port.id)port.id='asideScrollPort'+index;
   thumb.className='aside-scroll-thumb';thumb.tabIndex=0;thumb.hidden=true;
   thumb.setAttribute('role','scrollbar');thumb.setAttribute('aria-controls',port.id);
   thumb.setAttribute('aria-label',t('滚动面板内容'));thumb.setAttribute('aria-orientation','vertical');
   thumb.setAttribute('aria-valuemin','0');thumb.setAttribute('aria-valuemax','100');
   const bar={thumb,drag:null,lastTop:0,lastHeight:0,tail:null};bars.set(port,bar);
   thumb.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return;
    const rect=thumb.getBoundingClientRect();
    bar.drag={id:e.pointerId,anchor:(e.clientY-rect.top)/rect.height,y:e.clientY,scale:bar.range/bar.travel,retained:!!bar.tail};
    thumb.setPointerCapture(e.pointerId);e.preventDefault();
   };
   thumb.onpointermove=e=>{
    if(bar.drag?.id!==e.pointerId)return;
    const drag=bar.drag;
    if(drag.retained){
     // The thumb grows as blank space is consumed. Use pointer deltas so
     // that changing its length cannot feed back into a stationary drag.
     scrollTo(port,bar,port.scrollTop+(e.clientY-drag.y)*drag.scale);
     drag.y=e.clientY;
    }else{
     const offset=e.clientY-frame.getBoundingClientRect().top-bar.top-drag.anchor*bar.length;
     scrollTo(port,bar,offset/bar.travel*bar.range);
    }
   };
   for(const type of ['pointerup','pointercancel','lostpointercapture']){
    thumb.addEventListener(type,e=>{if(bar.drag?.id===e.pointerId)bar.drag=null;});
   }
   thumb.onkeydown=e=>{
    const steps={ArrowUp:-40,ArrowDown:40,PageUp:-port.clientHeight,PageDown:port.clientHeight,Home:-bar.range,End:bar.range};
    if(!Object.hasOwn(steps,e.key))return;
    e.preventDefault();e.stopPropagation();scrollTo(port,bar,port.scrollTop+steps[e.key]);
   };
   thumb.addEventListener('wheel',e=>{
    if(e.ctrlKey||!e.deltaY)return;
    const before=port.scrollTop,scale=e.deltaMode===1?16:e.deltaMode===2?port.clientHeight:1;
    scrollTo(port,bar,before+e.deltaY*scale);if(port.scrollTop!==before)e.preventDefault();
   },{passive:false});
   frame.append(thumb);port.classList.add('aside-scrollport');
   sizes.observe(port);for(const el of port.children)sizes.observe(el);
   children.observe(port,{childList:true});
  }
  aside.addEventListener('scroll',e=>{
   const port=e.target,bar=bars.get(port);
   if(bar&&port.clientHeight){
    bar.lastTop=port.scrollTop;
    if(bar.tail&&bar.lastTop<bar.tail.limit)trimTail(port,bar,bar.lastTop);
   }
   schedule();
  },{capture:true,passive:true});
  // Native mouse and keyboard activation both dispatch click before the
  // summary changes state. Keep that offset through the ensuing layout.
  aside.addEventListener('click',e=>{
   const summary=e.target.closest?.('summary'),port=summary?.closest('.aside-scrollport'),bar=bars.get(port);
   if(bar&&summary.parentElement.open){bar.lastTop=port.scrollTop;bar.lastHeight=port.clientHeight;}
  },true);
  new MutationObserver(records=>{
   const closed=new Set(records.filter(r=>r.oldValue!==null&&!r.target.open).map(r=>r.target));
   for(const details of closed)preserveFold(details);
   schedule();
  }).observe(aside,{attributes:true,attributeFilter:['open'],attributeOldValue:true,subtree:true});
  sizes.observe(frame);
  schedule();

  const specs=[
   ['width','滑块宽度','number','px'],['min-length','滑块最小长度','number','px'],
   ['inset','距面板右边缘','number','px'],['radius','滑块圆角半径','number','px'],
   ['color','滑块颜色','color'],['hover','滑块悬停颜色','color'],['active','滑块按下颜色','color']
  ];
  const style=getComputedStyle(frame),defaults={};
  for(const [key,,type] of specs){
   const raw=style.getPropertyValue('--thumb-'+key).trim();
   defaults[key]=type==='number'?parseFloat(raw):raw;
  }
  root.CrateMapDisplayControls.create({host:document.body,visible:false,custom:{
   id:'asideScrollbarTuning',caption:'侧栏滑块 · 调试',defaults,specs,
   valid:(key,v)=>key==='width'?v>0:v>=0
  },onChange:(settings,changed)=>{
   for(const [key,,type] of specs){
    if(!changed||changed===key)frame.style.setProperty('--thumb-'+key,settings[key]+(type==='number'?'px':''));
   }
   if(!changed||changed==='min-length')schedule();
  }});
 }
 root.CrateAsideScrollbar={install};
})(globalThis);
