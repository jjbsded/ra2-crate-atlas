/* Temporary controls. Settings belong to this page, not the saved map. */
(function(root){
 'use strict';
 function parameterText(panel,t){
  const lines=[panel.getAttribute('aria-label')];
  for(const item of panel.querySelectorAll('.region-title-tuning-content .region-title-tuning-group > summary, .region-title-tuning-content label')){
   if(item.tagName==='SUMMARY'){
    lines.push('',item.textContent);
    continue;
   }
   const input=item.querySelector('input,select');
   if(!input)continue;
   const name=input.getAttribute('aria-label')||item.querySelector('span')?.textContent||item.textContent.trim();
   let value=input.value;
   if(input.type==='checkbox')value=t(input.checked?'开':'关');
   if(input.tagName==='SELECT')value=input.selectedOptions[0]?.textContent||value;
   const unit=input.type==='number'?item.querySelector('small')?.textContent:'';
   lines.push(name+' = '+value+(unit?' '+unit:''));
  }
  return lines.join('\n');
 }
 async function copyText(panel,text){
  if(root.navigator.clipboard?.writeText){
   try{await root.navigator.clipboard.writeText(text);return true;}catch{}
  }
  const field=document.createElement('textarea'),previous=document.activeElement;
  field.value=text;field.readOnly=true;field.style.cssText='position:fixed;inset:0 auto auto 0;opacity:0;pointer-events:none';
  panel.append(field);
  try{
   field.focus({preventScroll:true});field.select();
   return document.execCommand('copy');
  }finally{
   field.remove();previous?.focus?.({preventScroll:true});
  }
 }
 function addCopyButton(panel){
  const t=root.CrateI18n?.t||(s=>s),header=panel.querySelector('.region-title-tuning-header');
  const button=document.createElement('button');
  button.type='button';button.className='tuning-copy';button.textContent=t('复制参数');button.setAttribute('aria-live','polite');
  header.insertBefore(button,header.querySelector('button'));
  let feedbackTimer;
  button.onclick=async()=>{
   let copied=false;
   try{copied=await copyText(panel,parameterText(panel,t));}catch{}
   button.textContent=t(copied?'已复制':'复制失败');
   clearTimeout(feedbackTimer);
   feedbackTimer=setTimeout(()=>{button.textContent=t('复制参数');},1800);
  };
 }
 function promptAt({host,anchor,event,question,acceptLabel,cancelLabel,keepLabel,keepDisabledReason,preferAccept=false,id,className}){
  const dialog=document.createElement('dialog'),prompt=document.createElement('p'),actions=document.createElement('div');
  dialog.className='anchored-prompt '+className;prompt.id=id;prompt.textContent=question;
  dialog.setAttribute('aria-labelledby',id);
  function action(label,result){
   const button=document.createElement('button');button.type='button';button.textContent=label;
   button.onclick=()=>dialog.close(result);actions.append(button);return button;
  }
  if(cancelLabel)action(cancelLabel,'cancel');
  const accept=acceptLabel? action(acceptLabel,'accept'):null;
  if(accept)accept.className='prompt-accept';
  if(keepLabel){
   const keep=action(keepLabel,'keep');
   if(keepDisabledReason){
    keep.disabled=true;keep.setAttribute('aria-description',keepDisabledReason);
    // Native disabled buttons cannot reliably receive hover events.
    const hint=document.createElement('span');hint.className='disabled-action-hint';hint.title=keepDisabledReason;
    keep.replaceWith(hint);hint.append(keep);
   }
  }
  const choices=Array.from(actions.querySelectorAll('button:enabled'));
  const initial=preferAccept&&accept?accept:choices[0];
  initial.autofocus=true;
  actions.addEventListener('keydown',e=>{
   if((e.key!=='ArrowLeft'&&e.key!=='ArrowRight')||e.altKey||e.ctrlKey||e.metaKey)return;
   const index=choices.indexOf(e.target);
   if(index<0)return;
   e.preventDefault();e.stopPropagation();
   const step=e.key==='ArrowLeft'?-1:1;
   choices[(index+step+choices.length)%choices.length].focus({preventScroll:true});
  });
  dialog.append(prompt,actions);host.append(dialog);
  const rect=anchor.getBoundingClientRect(),pointer=event&&(event.detail>0||event.type==='drop')&&Number.isFinite(event.clientX);
  const dx=pointer?event.clientX-rect.left:null,dy=pointer?event.clientY-rect.top:null;
  const viewport=root.visualViewport,gap=6;
  function position(){
   const r=anchor.getBoundingClientRect(),left=(viewport?.offsetLeft||0)+gap,top=(viewport?.offsetTop||0)+gap;
   const width=Math.max(1,(viewport?.width||document.documentElement.clientWidth)-2*gap);
   const height=Math.max(1,(viewport?.height||document.documentElement.clientHeight)-2*gap);
   dialog.style.maxWidth='min(32rem, '+width+'px)';dialog.style.maxHeight=height+'px';
   const box=dialog.getBoundingClientRect(),x=r.left+(dx??r.width/2),y=r.top+(dy??0);
   const below=pointer?y:r.bottom,aboveRoom=y-gap-top,belowRoom=top+height-below-gap;
   const preferAbove=aboveRoom>=box.height||aboveRoom>=belowRoom;
   dialog.style.left=Math.max(left,Math.min(left+width-box.width,x-box.width/2))+'px';
   dialog.style.top=Math.max(top,Math.min(top+height-box.height,preferAbove?y-gap-box.height:below+gap))+'px';
  }
  const owner=host.closest('dialog'),dismiss=()=>{if(dialog.open)dialog.close('cancel');};
  dialog.onclick=e=>{
   if(e.target!==dialog)return;
   const r=dialog.getBoundingClientRect();
   if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dismiss();
  };
  const listeners=new AbortController(),options={signal:listeners.signal};
  root.addEventListener('resize',position,options);document.addEventListener('scroll',position,{...options,capture:true});
  viewport?.addEventListener('resize',position,options);viewport?.addEventListener('scroll',position,options);
  owner?.addEventListener('close',e=>{if(e.target===owner)dismiss();},options);
  const result=new Promise(resolve=>dialog.addEventListener('close',()=>{
   listeners.abort();dialog.remove();resolve(dialog.returnValue==='keep'?'keep':dialog.returnValue==='accept');
  },{once:true}));
  dialog.showModal();position();return result;
 }
 async function confirmPanelReset(panel,button,event,apply,t){
  if(await promptAt({host:panel,anchor:button,event,question:t('恢复此调试板的所有默认参数？'),
   acceptLabel:t('恢复默认'),cancelLabel:t('取消'),id:panel.id+'ResetPrompt',className:'tuning-reset-dialog'}))apply();
 }
 function addPanelActions(panel,initialValues=new Map()){
  addCopyButton(panel);
  const t=root.CrateI18n?.t||(s=>s),content=panel.querySelector('.region-title-tuning-content'),resets=[];
  for(const label of content.querySelectorAll('label')){
   const input=label.querySelector('input,select');if(!input)continue;
   const check=input.type==='checkbox',value=initialValues.has(input)?initialValues.get(input):check?input.checked:input.value;
   const row=document.createElement('div'),button=document.createElement('button');
   row.className='tuning-parameter';button.type='button';button.className='tuning-reset-one';button.textContent='↻';
   const name=input.getAttribute('aria-label')||label.querySelector('span')?.textContent||label.textContent.trim();
   button.title=name+' · '+t('恢复默认');button.setAttribute('aria-label',button.title);
   label.before(row);row.append(label,button);
   const restore=()=>{
    if(check)input.checked=value;else input.value=value;
    input.setCustomValidity('');
    input.dispatchEvent(new Event(check||input.tagName==='SELECT'?'change':'input',{bubbles:true}));
   };
   button.onclick=restore;resets.push(restore);
  }
  let reset=content.querySelector('.region-title-tuning-footer button');
  if(!reset){
   const footer=document.createElement('div');footer.className='region-title-tuning-footer';reset=document.createElement('button');
   reset.type='button';reset.textContent=t('恢复默认');footer.append(reset);content.append(footer);
  }
  const resetAll=reset.onclick||(()=>{for(const restore of resets)restore();});
  reset.setAttribute('aria-haspopup','dialog');reset.onclick=event=>confirmPanelReset(panel,reset,event,resetAll,t);
 }
 function create({host,onChange=()=>{},palette=false,transfers=false,custom=null,visible=false,getMaximum=()=>100}){
  const t=root.CrateI18n?.t||(s=>s),defaults={...(custom?.defaults|| (palette?root.CrateProbability.paletteDefaults:transfers?root.CrateTransferColumns.defaults:root.CrateMapCoordinates.defaults))},settings={...defaults},fields=new Map(),suffixes=new Map(),previews=new Map();
  const id=custom?.id||(palette?'paletteTuning':transfers?'transferColumnTuning':'mapDisplayTuning'),caption=custom?.caption||(palette?'配色调试 · 临时':transfers?'来源高度连线 · 调试':'显示调试 · 临时');
  const panel=document.createElement('section');panel.id=id;panel.hidden=!visible;panel.className='region-title-tuning'+(palette?' palette-tuning':transfers?' transfer-column-tuning':'');panel.setAttribute('aria-label',t(caption));
  const header=document.createElement('div');header.className='region-title-tuning-header';const title=document.createElement('span');title.textContent=t(caption);header.append(title);
  const toggle=document.createElement('button');toggle.type='button';toggle.textContent='−';toggle.setAttribute('aria-expanded','true');header.append(toggle);panel.append(header);
  const content=document.createElement('div');content.className='region-title-tuning-content';panel.append(content);
  let previewStamp='',rangeInfo=null;
  const updatePreviews=()=>{if(!palette)return;const maximum=Math.max(0,Number(getMaximum())||0),stamp=maximum+'|'+JSON.stringify(settings);if(previewStamp===stamp)return;previewStamp=stamp;
   const curve=root.CrateProbability.opacityCurve(maximum,settings),positions=[...new Set([...Array.from({length:21},(_,i)=>maximum*i/20),...curve.points.map(p=>p[0]).filter(x=>x<=maximum)])].sort((a,b)=>a-b);
   for(const[name,bar]of previews)bar.style.background='linear-gradient(to right,'+positions.map(x=>root.CrateProbability.color(x,name,maximum,settings)+Math.round(Math.max(0,Math.min(1,curve(x)))*255).toString(16).padStart(2,'0')+' '+(maximum?x/maximum*100:0)+'%').join(',')+')';
   if(rangeInfo)rangeInfo.textContent=t('当前最大倍率')+': '+Math.round(maximum*100)/100+'×';
  };
  const specs=palette?[['coolStart','冷色 · 1× 色','color'],['coolMax','冷色 · 最大值色','color'],['warmStart','暖色 · 1× 色','color'],['warmMax','暖色 · 最大值色','color'],['opacityZero','0× 不透明度','number','%',100],['opacityStart','1× 不透明度','number','%',100],['opacity50','最大值 50% 不透明度','number','%',100],['opacity75','最大值 75% 不透明度','number','%',100],['opacityMax','最大值 100% 不透明度','number','%',100],['baselineFactor','基础倍率额外不透明系数','number','%',100],['labelMinRatio','文字最小高度占比','number','%',100],['labelBase','概率文字基础色','color'],['labelMix','概率文字混合比例','number','%',100],['labelStrokeRatio','最小描边相对粗细','number','%',100]]:[['dark','无地形填充色','color'],['light','无地形边框色','color'],['borderStyle','边框线型','select'],['widthMode','粗细单位','select'],['lineWidth','边框粗细','number','px']];
  const transferSpecs=[['enabled','绘制高度连线','checkbox'],['lineColor','虚线颜色','color'],['lineOpacity','可见虚线不透明度','number','%',100],['widthMode','虚线尺寸单位','select'],['lineWidth','虚线粗细','number','px'],['dashLength','虚线段长','number','px'],['dashGap','虚线间隔','number','px'],['dashOffset','虚线偏移','number','px'],['fillFaces','绘制未遮挡柱面','checkbox'],['faceColor','柱面颜色','color'],['faceOpacity','柱面不透明度','number','%',100],['hideOccluded','隐藏柱面后方线条','checkbox'],['showHidden','显示地形后方虚线','checkbox'],['hiddenOpacity','遮挡虚线不透明度','number','%',100],['hiddenBase','遮挡底格虚线描边','checkbox']];
  let container=content;
  for(const [key,label,type,unit,factor=1]of custom?.specs||(transfers?transferSpecs:specs)){
   const group=custom?.sectionStarts?.[key];
   if(group){
    const section=document.createElement('details'),summary=document.createElement('summary');
    section.className='region-title-tuning-group';section.open=container===content;
    summary.textContent=t(group);section.append(summary);content.append(section);container=section;
   }
   const row=document.createElement('label');row.className='region-title-tuning-row';const name=document.createElement('span');name.textContent=t(label);const input=document.createElement(type==='select'?'select':'input');
   if(type==='select'){for(const[value,label]of key==='borderStyle'?[['solid','实线'],['dashed','虚线']]:[['map','随地图缩放'],['screen','屏幕固定']]){const option=document.createElement('option');option.value=value;option.textContent=t(label);input.append(option);}if(key==='widthMode')input.title=t('地图像素随缩放；屏幕像素保持固定。');}else input.type=type;
   input.id=(custom||transfers?id:palette?'paletteTuning':'mapTuning')+key;if(type==='checkbox')input.checked=settings[key];else input.value=type==='number'?settings[key]*factor:settings[key];input.setAttribute('aria-label',t(label));input.dataset.factor=factor;
   const help={rankingEase:'数值越大，排行切换越早减速，接近终点时越平缓。',baselineFactor:'控制基础倍率图层的填色。0% 隐藏，100% 使用正常不透明度。',opacity50:'百分比指当前最大倍率的比例',opacity75:'百分比指当前最大倍率的比例',opacityMax:'百分比指当前最大倍率的比例',labelBase:'关闭概率文字变色时使用此颜色',labelMix:'0% 基础色 · 100% 图层色',labelStrokeRatio:'描边宽度至少为字号的此比例'}[key];if(help)input.title=t(help);
   if(type==='number')input.step='any';const suffix=document.createElement('small');suffix.textContent=palette&&type==='color'?input.value.toUpperCase():unit||'';row.append(name,input,suffix);container.append(row);fields.set(key,input);suffixes.set(key,suffix);
   const changed=()=>{if(palette&&type==='color')suffix.textContent=input.value.toUpperCase();updatePreviews();onChange(settings,key);};
   if(type==='number')root.CrateNumericInput.bind(input,{get:()=>settings[key]*factor,set:value=>{settings[key]=value/factor;changed();},valid:value=>custom?.valid?custom.valid(key,value/factor):['labelMix','dashOffset'].includes(key)||value>=0});
   else{const update=()=>{settings[key]=type==='checkbox'?input.checked:input.value;changed();};if(type==='select'||type==='checkbox')input.onchange=update;else input.oninput=update;}
  }
  if(palette){rangeInfo=document.createElement('small');rangeInfo.className='palette-opacity-range';content.append(rangeInfo);}if(palette)for(const name of ['cool','warm']){const row=document.createElement('div');row.className='palette-tuning-preview';const label=document.createElement('small');label.textContent=t(name==='cool'?'冷色':'暖色');const bar=document.createElement('div');bar.setAttribute('aria-label',t('0× 到最大值'));row.append(label,bar);content.append(row);previews.set(name,bar);}updatePreviews();
  const footer=document.createElement('div');footer.className='region-title-tuning-footer';const note=document.createElement('small');note.textContent=t('本页有效');const reset=document.createElement('button');reset.type='button';reset.textContent=t('恢复默认');reset.onclick=()=>{Object.assign(settings,defaults);for(const[k,input]of fields){if(input.type==='checkbox')input.checked=settings[k];else input.value=input.type==='number'?settings[k]*Number(input.dataset.factor):settings[k];input.setCustomValidity?.('');if(palette&&input.type==='color')suffixes.get(k).textContent=input.value.toUpperCase();}updatePreviews();onChange(settings);};footer.append(note,reset);content.append(footer);
  toggle.onclick=()=>{content.hidden=!content.hidden;toggle.textContent=content.hidden?'+':'−';toggle.setAttribute('aria-expanded',String(!content.hidden));};let drag=null;
  if(!custom?.embedded){
   header.onpointerdown=e=>{if(e.button||e.target.closest('button'))return;const b=panel.getBoundingClientRect();drag={x:e.clientX,y:e.clientY,left:b.left,top:b.top};header.setPointerCapture(e.pointerId);e.preventDefault();};header.onpointermove=e=>{if(!drag)return;panel.style.left=Math.max(0,Math.min(innerWidth-panel.offsetWidth,drag.left+e.clientX-drag.x))+'px';panel.style.top=Math.max(0,Math.min(innerHeight-panel.offsetHeight,drag.top+e.clientY-drag.y))+'px';panel.style.bottom='auto';};for(const name of ['pointerup','pointercancel','lostpointercapture'])header.addEventListener(name,()=>drag=null);
   if(custom||palette||transfers)document.addEventListener('fullscreenchange',()=>{(document.fullscreenElement||host).append(panel);});
  }
  addPanelActions(panel);host.append(panel);return {settings,element:panel,refresh:updatePreviews};
 }
 root.CrateMapDisplayControls={create,promptAt,addCopyButton,addPanelActions,createPalette:options=>create({...options,palette:true}),createTransfers:options=>create({...options,transfers:true})};
})(globalThis);
