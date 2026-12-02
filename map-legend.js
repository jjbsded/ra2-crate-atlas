/* One colour axis for live maps and exported images; live interaction changes
 * only the display threshold, never the probability model or editing tools. */
(function(root){
 'use strict';
 const P=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null);
 let strip=null,tickCache=null;
 const clamp=value=>Math.max(0,Math.min(1,value));
 const position=(value,maximum,difference=false)=>difference ? .5+Math.sign(value)*Math.log1p(Math.abs(value))/Math.log1p(Math.max(1,maximum))/2:Math.log1p(Math.max(0,value))/Math.log1p(Math.max(1,maximum));
 const value=(p,maximum,difference=false)=>P.legendValue(clamp(p),Math.max(1,maximum),difference);
 function tickLayout(ctx,{x,width,labelY,maximum,difference,font,format,baseMultiplier,absoluteFour,relativeBasis}){
  const ticks=[{value:0,label:'0×',required:true}];
  if(baseMultiplier>0){
   const label=String(baseMultiplier)+'×';
   ticks.push({value:baseMultiplier,label:(difference?'+':'')+label,required:true});
   if(difference)ticks.push({value:-baseMultiplier,label:'−'+label,required:true});
  }
  if(absoluteFour>0)for(const sign of difference?[1,-1]:[1]){
   const v=sign*absoluteFour,label=(sign<0?'−':difference?'+':'')+(relativeBasis?(root.CrateI18n?.t('绝对 4×')||'绝对 4×'):'4×');
   const same=ticks.find(t=>Math.abs(t.value-v)<1e-10);if(same)same.label=label;else ticks.push({value:v,label,required:true});
  }
  for(const p of [0,1,.25,.5,.75]){const v=value(p,maximum,difference);if(!ticks.some(t=>Math.abs(t.value-v)<1e-10))ticks.push({value:v,label:format(v)+'×',required:false});}
  const key=JSON.stringify([x,width,labelY,maximum,difference,font,ticks]);if(tickCache?.key===key)return tickCache.ticks;
  const result=[],gap=5;ctx.font=font;
  for(const tick of ticks){const px=x+clamp(position(tick.value,maximum,difference))*width,w=ctx.measureText(tick.label).width,desired=Math.max(x,Math.min(x+width-w,px-w/2));
   const possible=tick.required?[desired,...result.flatMap(t=>[t.left-w-gap,t.left+t.width+gap])]:[desired];
   const free=possible.map(p=>Math.max(x,Math.min(x+width-w,p))).filter(p=>result.every(t=>p+w+gap<=t.left||p>=t.left+t.width+gap));
   if(!free.length)continue;const left=free.sort((a,b)=>Math.abs(a-desired)-Math.abs(b-desired))[0];result.push({...tick,position:clamp(position(tick.value,maximum,difference)),x:px,left,width:w,labelY});
  }
  tickCache={key,ticks:result};return result;
 }
 function paint(ctx,options){
  const {x,y,width,height=12,labelY=y+31,palette='warm',paletteColors,difference=false,threshold=0,font='13px "Microsoft YaHei",sans-serif'}=options,baseMultiplier=options.baseMultiplier??1,absoluteFour=options.absoluteFour,relativeBasis=options.relativeBasis,colorMaximum=Math.max(1,options.maximum||0),maximum=Math.max(colorMaximum,baseMultiplier,absoluteFour||0),format=options.format||(v=>v.toFixed(1));
  const key=JSON.stringify([width,height,maximum,colorMaximum,palette,paletteColors,difference]);ctx.save();
  if(root.document){if(strip?.key!==key){const image=document.createElement('canvas');image.width=Math.ceil(width);image.height=height;const target=image.getContext('2d');for(let i=0;i<image.width;i++){target.fillStyle=P.color(value(i/image.width,maximum,difference),palette,colorMaximum,paletteColors);target.fillRect(i,0,1,height);}strip={key,image};}ctx.drawImage(strip.image,x,y,width,height);}
  else for(let i=0;i<width;i++){ctx.fillStyle=P.color(value(i/width,maximum,difference),palette,colorMaximum,paletteColors);ctx.fillRect(x+i,y,1,height);}
  const positive=clamp(position(threshold,maximum,difference)),negative=difference?clamp(position(-threshold,maximum,true)):0;
  if(threshold>0){ctx.fillStyle='#0b1219b3';ctx.fillRect(x+negative*width,y,(positive-negative)*width,height);}
  ctx.strokeStyle='#10212d';ctx.lineWidth=3;
  for(const p of new Set(difference?[negative,positive]:[positive])){const px=x+p*width;ctx.beginPath();ctx.moveTo(px,y-1);ctx.lineTo(px,y+height+2);ctx.stroke();ctx.strokeStyle='#f5ce80';ctx.lineWidth=1;ctx.stroke();ctx.strokeStyle='#10212d';ctx.lineWidth=3;}
  const ticks=tickLayout(ctx,{x,width,labelY,maximum,difference,font,format,baseMultiplier,absoluteFour,relativeBasis});ctx.font=font;ctx.textBaseline='alphabetic';ctx.textAlign='left';
  for(const tick of ticks){ctx.strokeStyle=tick.required?'#d8e8ef':'#7893a4';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(tick.x,y+height-2);ctx.lineTo(tick.x,y+height+5);if(Math.abs(tick.left+tick.width/2-tick.x)>tick.width/2){ctx.lineTo(tick.left+tick.width/2,labelY-13);}ctx.stroke();ctx.fillStyle=tick.required?'#d7e7ef':'#a9becd';ctx.fillText(tick.label,tick.left,labelY);}
  ctx.restore();return {x,y,width,height,labelY,maximum,difference,baseMultiplier,ticks};
 }
 function bindFilters(filters,terrainSetting,settingFor){
  const terrainMenu=filters.querySelector('#legendTerrainMenu'),terrain=terrainMenu.querySelector('summary'),options=terrainMenu.querySelector('[role=listbox]');
  const special=filters.querySelector('#legendSpecial'),all=filters.querySelector('#legendSpecialAll'),inputs=[...special.querySelectorAll('[data-setting]')];
  const menus=[terrainMenu,special],choices=[];
  for(const option of terrainSetting.options){
   const button=document.createElement('button');button.type='button';button.role='option';button.textContent=option.textContent;button.dataset.value=option.value;
   button.onclick=()=>{
    if(terrainSetting.disabled)return;
    terrainSetting.value=option.value;terrainSetting.dispatchEvent(new Event('change',{bubbles:true}));
    terrainMenu.open=false;terrain.focus({preventScroll:true});
   };
   options.append(button);choices.push(button);
  }
  function setEnabled(menu,enabled){
   const summary=menu.querySelector('summary');summary.setAttribute('aria-disabled',String(!enabled));summary.tabIndex=enabled?0:-1;
   if(!enabled)menu.open=false;
  }
  function sync(){
   terrain.firstElementChild.textContent=terrainSetting.selectedOptions[0].textContent;
   terrain.setAttribute('aria-label',options.getAttribute('aria-label')+' · '+terrain.firstElementChild.textContent);
   for(const button of choices)button.setAttribute('aria-selected',String(button.dataset.value===terrainSetting.value));
   setEnabled(terrainMenu,!terrainSetting.disabled);
   for(const input of inputs){const source=settingFor(input);input.checked=source.checked;input.disabled=source.disabled;input.title=source.title;}
   const available=inputs.filter(input=>!input.disabled),count=available.filter(input=>input.checked).length;
   all.disabled=!available.length;all.checked=count>0&&count===available.length;all.indeterminate=count>0&&count<available.length;
   setEnabled(special,!all.disabled||!special.querySelector('[type=number]').disabled);
  }
  function change(input,checked){const source=settingFor(input);if(!source.disabled&&source.checked!==checked)source.click();}
  for(const input of inputs)input.onchange=()=>{change(input,input.checked);sync();};
  all.onchange=()=>{const checked=all.checked;for(const input of inputs)change(input,checked);sync();};
  function positionMenu(menu){
   const anchor=menu.parentNode,r=anchor.getBoundingClientRect(),bounds=filters.parentNode.getBoundingClientRect(),scale=r.width/anchor.offsetWidth;
   if(!scale)return;
   const popup=menu.querySelector('.legend-filter-menu'),left=Math.max(bounds.left,0)+2,right=Math.min(bounds.right,innerWidth)-2;
   popup.style.setProperty('--menu-width',Math.max(0,(right-left)/scale)+'px');
   popup.style.setProperty('--menu-height',Math.max(0,(r.top-Math.max(0,bounds.top))/scale-6)+'px');
   const x=Math.max(left,Math.min(r.left,right-popup.getBoundingClientRect().width));
   popup.style.setProperty('--menu-left',(x-r.left)/scale+'px');
  }
  for(const menu of menus){
   const summary=menu.querySelector('summary');
   summary.addEventListener('click',e=>{if(summary.getAttribute('aria-disabled')==='true')e.preventDefault();});
   menu.addEventListener('toggle',()=>{if(menu.open)positionMenu(menu);});
   menu.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&menu.open){e.preventDefault();e.stopPropagation();menu.open=false;summary.focus({preventScroll:true});}
   });
   menu.addEventListener('focusout',e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget))menu.open=false;});
  }
  terrainMenu.addEventListener('keydown',e=>{
   if(terrainSetting.disabled||!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
   e.preventDefault();e.stopPropagation();
   const current=choices.indexOf(document.activeElement),selected=terrainSetting.selectedIndex;
   const next=e.key==='Home'?0:e.key==='End'?choices.length-1:current<0?selected:(current+(e.key==='ArrowDown'?1:-1)+choices.length)%choices.length;
   terrainMenu.open=true;choices[next].focus({preventScroll:true});
  });
  document.addEventListener('pointerdown',e=>{for(const menu of menus)if(menu.open&&!menu.contains(e.target))menu.open=false;},true);
  const reposition=()=>{for(const menu of menus)if(menu.open)positionMenu(menu);};
  root.addEventListener('resize',reposition);root.addEventListener('scroll',reposition,{passive:true});
  return sync;
 }
 function create({canvas,host,filters,getViewport,getValue,setValue,getDisabled=()=>false,schedule,label,hint}){
  const control=document.createElement('div');control.id='mapLegendControl';control.className='map-legend-control';control.hidden=true;control.tabIndex=0;control.role='slider';control.setAttribute('aria-label',label);control.setAttribute('aria-orientation','horizontal');control.title=hint;host.append(control);
  control.setAttribute('aria-valuemin','0');
  let layout=null,drag=null,dirty=true,geometryKey='',lastDisabled,lastMaximum,lastValue;
  const stop=()=>{const id=drag;drag=null;if(id!==null&&control.hasPointerCapture(id))control.releasePointerCapture(id);};
  function disabled(){return !layout||getDisabled()||control.hidden;}
  function input(e){const r=control.getBoundingClientRect(),p=clamp((e.clientX-r.left)/r.width),targets=layout.ticks.filter(t=>t.required).map(t=>t.value);let chosen=value(p,layout.maximum,layout.difference),distance=Infinity;
   for(const v of targets){const d=Math.abs(p-position(v,layout.maximum,layout.difference))*r.width;if(d<=6&&d<distance){distance=d;chosen=v;}}setValue(Math.abs(chosen));}
  control.addEventListener('pointerdown',e=>{if(e.button!==0||disabled())return;e.preventDefault();e.stopPropagation();control.focus({preventScroll:true});drag=e.pointerId;control.setPointerCapture(drag);input(e);});
  control.addEventListener('pointermove',e=>{if(e.pointerId===drag&&!disabled()){e.preventDefault();input(e);}});
  for(const type of ['pointerup','pointercancel','lostpointercapture'])control.addEventListener(type,e=>{if(e.pointerId===drag)stop();});
  control.addEventListener('keydown',e=>{
   if(disabled()||e.ctrlKey||e.metaKey||e.altKey)return;
   const step={ArrowRight:.01,ArrowUp:.01,ArrowLeft:-.01,ArrowDown:-.01,PageUp:.1,PageDown:-.1}[e.key];
   if(step===undefined&&!['Home','End'].includes(e.key))return;
   e.preventDefault();e.stopPropagation();
   if(e.key==='Home'||e.key==='End'){setValue(e.key==='Home'?0:layout.maximum);return;}
   const current=getValue(),next=value(position(current,layout.maximum)+step,layout.maximum);
   // A short log-axis step must still advance one displayed tenth.
   const target=step>0?Math.max(next,current+.1):Math.min(next,current-.1);
   setValue(Math.max(0,Math.min(layout.maximum,target)));
  });
  const observer=new ResizeObserver(()=>{dirty=true;schedule();});observer.observe(canvas);observer.observe(host);root.addEventListener('blur',stop);
  let placementKey='';
  function positionFilters(x,y,compact=false){
   if(!filters)return;
   const key=[x,y,compact,geometryKey].join('|');
   if(!filters.hidden&&key===placementKey&&!dirty)return;
   placementKey=key;filters.hidden=false;filters.classList.toggle('compact',compact);
   if(compact)return;
   const {width:W,height:H}=getViewport(),r=canvas.getBoundingClientRect(),h=host.getBoundingClientRect(),k=Math.min(r.width/W,r.height/H);
   filters.style.left=r.left-h.left-host.clientLeft+(r.width-W*k)/2+x*k+'px';
   filters.style.top=r.top-h.top-host.clientTop+(r.height-H*k)/2+y*k+'px';
   filters.style.setProperty('--legend-scale',k);
  }
  function hide(placement){
   stop();if(!control.hidden)control.hidden=true;
   if(placement){positionFilters(placement.x,placement.y,placement.compact);dirty=false;geometryKey='';}
   else if(filters){filters.hidden=true;for(const menu of filters.querySelectorAll('details[open]'))menu.open=false;}
  }
  function render(ctx,options){layout=paint(ctx,{...options,threshold:getValue()});const {width:W,height:H}=getViewport(),key=[W,H,layout.x,layout.y,layout.width,layout.labelY].join('|');
   if(dirty||key!==geometryKey){const r=canvas.getBoundingClientRect(),h=host.getBoundingClientRect(),k=Math.min(r.width/W,r.height/H);Object.assign(control.style,{left:r.left-h.left-host.clientLeft+(r.width-W*k)/2+layout.x*k+'px',top:r.top-h.top-host.clientTop+(r.height-H*k)/2+(layout.y-2)*k+'px',width:layout.width*k+'px',height:(layout.labelY+8-layout.y+2)*k+'px'});geometryKey=key;}
   positionFilters(layout.x+layout.width+14,(layout.y+layout.labelY)/2+2);dirty=false;
   const off=!!getDisabled(),current=getValue(),maximum=Math.max(layout.maximum,current);
   if(off!==lastDisabled){lastDisabled=off;control.tabIndex=off?-1:0;control.setAttribute('aria-disabled',String(off));}
   if(maximum!==lastMaximum){lastMaximum=maximum;control.setAttribute('aria-valuemax',String(maximum));}
   if(current!==lastValue){lastValue=current;control.setAttribute('aria-valuenow',String(current));control.setAttribute('aria-valuetext',current+'×');}
   if(control.hidden)control.hidden=false;
  }
  return {render,hide,get status(){return {visible:!control.hidden,...layout};}};
 }
 const api={paint,position,value,create,bindFilters};root.CrateMapLegend=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
