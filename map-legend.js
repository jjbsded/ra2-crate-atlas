/* One colour axis for live maps and exported images; live interaction changes
 * only the display threshold, never the probability model or editing tools. */
(function(root){
 'use strict';
 const P=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null);
 let strip=null,tickCache=null;
 const clamp=value=>Math.max(0,Math.min(1,value));
 const position=(value,maximum,difference=false)=>difference ? .5+Math.sign(value)*Math.log1p(Math.abs(value))/Math.log1p(Math.max(1,maximum))/2:Math.log1p(Math.max(0,value))/Math.log1p(Math.max(1,maximum));
 const value=(p,maximum,difference=false)=>P.legendValue(clamp(p),Math.max(1,maximum),difference);
 function tickLayout(ctx,{x,width,labelY,maximum,difference,font,format,baseMultiplier}){
  const ticks=[{value:0,label:'0×',required:true}];
  if(baseMultiplier>0){
   const label=String(baseMultiplier)+'×';
   ticks.push({value:baseMultiplier,label:(difference?'+':'')+label,required:true});
   if(difference)ticks.push({value:-baseMultiplier,label:'−'+label,required:true});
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
  const {x,y,width,height=12,labelY=y+31,palette='warm',paletteColors,difference=false,threshold=0,font='13px "Microsoft YaHei",sans-serif'}=options,baseMultiplier=options.baseMultiplier??1,maximum=Math.max(1,baseMultiplier,options.maximum||0),format=options.format||(v=>v.toFixed(1));
  const key=JSON.stringify([width,height,maximum,palette,paletteColors,difference]);ctx.save();
  if(root.document){if(strip?.key!==key){const image=document.createElement('canvas');image.width=Math.ceil(width);image.height=height;const target=image.getContext('2d');for(let i=0;i<image.width;i++){target.fillStyle=P.color(value(i/image.width,maximum,difference),palette,maximum,paletteColors);target.fillRect(i,0,1,height);}strip={key,image};}ctx.drawImage(strip.image,x,y,width,height);}
  else for(let i=0;i<width;i++){ctx.fillStyle=P.color(value(i/width,maximum,difference),palette,maximum,paletteColors);ctx.fillRect(x+i,y,1,height);}
  const positive=clamp(position(threshold,maximum,difference)),negative=difference?clamp(position(-threshold,maximum,true)):0;
  if(threshold>0){ctx.fillStyle='#0b1219b3';ctx.fillRect(x+negative*width,y,(positive-negative)*width,height);}
  ctx.strokeStyle='#10212d';ctx.lineWidth=3;
  for(const p of new Set(difference?[negative,positive]:[positive])){const px=x+p*width;ctx.beginPath();ctx.moveTo(px,y-1);ctx.lineTo(px,y+height+2);ctx.stroke();ctx.strokeStyle='#f5ce80';ctx.lineWidth=1;ctx.stroke();ctx.strokeStyle='#10212d';ctx.lineWidth=3;}
  const ticks=tickLayout(ctx,{x,width,labelY,maximum,difference,font,format,baseMultiplier});ctx.font=font;ctx.textBaseline='alphabetic';ctx.textAlign='left';
  for(const tick of ticks){ctx.strokeStyle=tick.required?'#d8e8ef':'#7893a4';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(tick.x,y+height-2);ctx.lineTo(tick.x,y+height+5);if(Math.abs(tick.left+tick.width/2-tick.x)>tick.width/2){ctx.lineTo(tick.left+tick.width/2,labelY-13);}ctx.stroke();ctx.fillStyle=tick.required?'#d7e7ef':'#a9becd';ctx.fillText(tick.label,tick.left,labelY);}
  ctx.restore();return {x,y,width,height,labelY,maximum,difference,baseMultiplier,ticks};
 }
 function create({canvas,host,getViewport,getValue,setValue,getDisabled=()=>false,schedule,label,hint}){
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
  control.addEventListener('keydown',e=>{if(disabled()||e.ctrlKey||e.metaKey||e.altKey)return;const step={ArrowRight:.01,ArrowUp:.01,ArrowLeft:-.01,ArrowDown:-.01,PageUp:.1,PageDown:-.1}[e.key];if(step===undefined&&!['Home','End'].includes(e.key))return;e.preventDefault();e.stopPropagation();setValue(e.key==='Home'?0:e.key==='End'?layout.maximum:value(position(getValue(),layout.maximum)+step,layout.maximum));});
  const observer=new ResizeObserver(()=>{dirty=true;schedule();});observer.observe(canvas);observer.observe(host);root.addEventListener('blur',stop);
  function hide(){stop();if(!control.hidden)control.hidden=true;}
  function render(ctx,options){layout=paint(ctx,{...options,threshold:getValue()});const {width:W,height:H}=getViewport(),key=[W,H,layout.x,layout.y,layout.width,layout.labelY].join('|');
   if(dirty||key!==geometryKey){const r=canvas.getBoundingClientRect(),h=host.getBoundingClientRect(),k=Math.min(r.width/W,r.height/H);Object.assign(control.style,{left:r.left-h.left-host.clientLeft+(r.width-W*k)/2+layout.x*k+'px',top:r.top-h.top-host.clientTop+(r.height-H*k)/2+(layout.y-2)*k+'px',width:layout.width*k+'px',height:(layout.labelY+8-layout.y+2)*k+'px'});dirty=false;geometryKey=key;}
   const off=!!getDisabled(),current=getValue(),maximum=Math.max(layout.maximum,current);
   if(off!==lastDisabled){lastDisabled=off;control.tabIndex=off?-1:0;control.setAttribute('aria-disabled',String(off));}
   if(maximum!==lastMaximum){lastMaximum=maximum;control.setAttribute('aria-valuemax',String(maximum));}
   if(current!==lastValue){lastValue=current;control.setAttribute('aria-valuenow',String(current));control.setAttribute('aria-valuetext',current+'×');}
   if(control.hidden)control.hidden=false;
  }
  return {render,hide,get status(){return {visible:!control.hidden,...layout};}};
 }
 const api={paint,position,value,create};root.CrateMapLegend=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
