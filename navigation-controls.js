/* Page-local debug controls. */
(function(root){
 'use strict';
 function create({host,onChange=()=>{},enabled=false}){
  const t=root.CrateI18n?.t||(s=>s),settings={...root.CrateMapNavigation.motionDefaults,...root.CrateRightScroll.defaults,mousePointer:root.CrateMapCursor.defaultStyle};
  if(!enabled)return {settings,element:null};
  const panel=document.createElement('section');panel.id='navigationTuning';panel.className='region-title-tuning navigation-tuning';panel.setAttribute('aria-label',t('调试'));
  const header=document.createElement('div');header.className='region-title-tuning-header';const title=document.createElement('span');title.textContent=t('调试');
  const toggle=document.createElement('button');toggle.type='button';toggle.textContent='−';toggle.setAttribute('aria-label',t('折叠面板'));toggle.setAttribute('aria-expanded','true');header.append(title,toggle);panel.append(header);
  const content=document.createElement('div');content.className='region-title-tuning-content';panel.append(content);
  const initialValues=new Map();
  for(const [property,label] of [['--team-empty-scale','玩家队伍 × 字号倍率'],['--team-neutral-scale','玩家队伍 - 字号倍率'],['--team-letter-scale','玩家队伍字母字号倍率']]){
   const row=document.createElement('label');row.className='region-title-tuning-row';
   const caption=document.createElement('span');caption.textContent=t(label);
   const input=document.createElement('input');input.type='number';input.step='any';
   const get=()=>Number(getComputedStyle(host).getPropertyValue(property));
   initialValues.set(input,String(get()));
   const key='crate-atlas.team-font.'+property.slice(7);
   try{const saved=Number(root.localStorage.getItem(key));if(Number.isFinite(saved)&&saved>0)host.style.setProperty(property,String(saved));}catch{}
   input.id=property.slice(2);input.value=String(get());
   root.CrateNumericInput.bind(input,{get,valid:v=>v>0,set:v=>{host.style.setProperty(property,String(v));try{root.localStorage.setItem(key,String(v));}catch{}}});
   row.append(caption,input);content.append(row);
  }
  toggle.onclick=()=>{content.hidden=!content.hidden;toggle.textContent=content.hidden?'+':'−';toggle.setAttribute('aria-expanded',String(!content.hidden));toggle.setAttribute('aria-label',t(content.hidden?'展开面板':'折叠面板'));};
  let drag=null;const position=(x,y)=>{panel.style.left=Math.max(0,Math.min(x,innerWidth-panel.offsetWidth))+'px';panel.style.top=Math.max(0,Math.min(y,innerHeight-panel.offsetHeight))+'px';panel.style.bottom='auto';};
  header.onpointerdown=e=>{if(e.button!==0||e.target.closest('button'))return;const box=panel.getBoundingClientRect();drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.left,top:box.top};header.setPointerCapture(e.pointerId);e.preventDefault();};
  header.onpointermove=e=>{if(drag?.id===e.pointerId)position(drag.left+e.clientX-drag.x,drag.top+e.clientY-drag.y);};
  for(const name of ['pointerup','pointercancel','lostpointercapture'])header.addEventListener(name,()=>{drag=null;});root.addEventListener('resize',()=>{const box=panel.getBoundingClientRect();position(box.left,box.top);});
  document.addEventListener('fullscreenchange',()=>{(document.fullscreenElement||host).append(panel);});
  root.CrateMapDisplayControls.addPanelActions(panel,initialValues);host.append(panel);return {settings,element:panel};
 }
 root.CrateNavigationControls={create};
})(globalThis);
