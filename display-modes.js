/* Shared display states and reversible button cycles. */
(function(root){
 'use strict';
 const order=['crate','buff','units','price','off'],names={crate:'箱子',buff:'Buff期望',units:'模拟单位Buff',price:'单位价格',off:'关'};
 const showsProbability=mode=>mode!=='off'&&mode!=='price';
 function next(value,direction=1,available=order){const index=available.indexOf(value);return available[((index<0?0:index)+(direction<0?-1:1)+available.length)%available.length];}
 function bind(button,change){if(!button)return;button.onclick=()=>{if(!button.disabled)change(1);};button.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();if(!button.disabled)change(-1);};}
 function reverseToggle(button){if(!button)return;button.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();if(!button.disabled)button.click();});}
 const labels=new WeakMap();
 const disabledTitles=new WeakMap();
 function disabledHint(control,reason=''){
  if(!control)return;const previous=control.dataset.disabledReason;
  if(reason){if(!previous)disabledTitles.set(control,control.title);control.dataset.disabledReason=reason;control.title=reason;}
  else if(previous){if(control.title===previous)control.title=disabledTitles.get(control)||'';delete control.dataset.disabledReason;disabledTitles.delete(control);}
 }
 // Let the browser reserve the actual widest localized state, including fonts.
 // CSS-generated reserve text stays out of the button's accessible/current name.
 function label(button,caption,value,available=[value],shortcut=''){
  if(!button)return;const signature=JSON.stringify([caption,...available,shortcut]);let parts=labels.get(button);
  if(!parts||parts.signature!==signature){
   const doc=button.ownerDocument,title=doc.createElement('span'),status=doc.createElement('span'),current=doc.createElement('span');
   title.className='state-button-caption';title.textContent=caption;status.className='state-button-status';current.className='state-button-value';status.append(current);
   for(const text of available){const reserve=doc.createElement('span');reserve.className='state-button-reserve';reserve.dataset.label=text;reserve.setAttribute('aria-hidden','true');status.append(reserve);}
   button.classList.add('state-cycle');button.classList.toggle('has-shortcut',!!shortcut);button.replaceChildren(title,status);
   if(shortcut){const key=doc.createElement('kbd');key.className='shortcut-key';key.textContent=shortcut;key.setAttribute('aria-hidden','true');button.append(key);}
   parts={signature,current};labels.set(button,parts);
  }
  if(parts.current.textContent!==value)parts.current.textContent=value;
 }
 const api={order,names,showsProbability,next,bind,reverseToggle,label,disabledHint};root.CrateDisplayModes=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
