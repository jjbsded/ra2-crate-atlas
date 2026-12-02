/* Offline teaching scenes use the same 3D viewer as map inspection. */
(function(){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const $=id=>document.getElementById(id);
 let bundle=null,scene=null,selected={x:98,y:106};
 const sceneNotes=[_t('一个高格比周围高 4 级：点击“孤立高格”查看六个判定位置，再选择“Rough 例外”预览放箱前后的变化。'),_t('冰天雪地的原始雪地贴图与高度，中心为 (99, 105)；选中粉色格，预览放箱后 Rough → Rock 的变化。')];
 let reservationWidth=-1,reservationFrame=0;
 function placeholder(element,hidden){element.classList.toggle('cliff-placeholder',hidden);element.inert=hidden;element.setAttribute('aria-hidden',String(hidden));}
 function reserveLayout(force=false){
  if(!bundle)return;
  const width=document.querySelector('main').getBoundingClientRect().width;
  if(!force&&width===reservationWidth)return;reservationWidth=width;
  // Measure all known scene/selection states in one offscreen layout. The live
  // slots keep these heights while content is cleared during a 3D reload.
  const probe=document.createElement('div');probe.className='cliff-inline cliff-layout-probe';probe.inert=true;probe.setAttribute('aria-hidden','true');
  const groups=[],details=new Set(),relations=new Map();
  for(const sample of [bundle.single,bundle.real])for(const cell of sample.cells){
   for(const after of [false,true])details.add(_t`(${cell.x}, ${cell.y}) · 高度 ${cell.level} · ${CrateTerrain3D.description(cell,sample.metadata,after)}${cell.occupied?_t(' · 当前有对象占用'):''}`);
   const higher=cell.higher?.length,refs=higher?cell.higher:cell.affected||[],prefix=higher?_t('相关高格：'):refs.length?_t('受此高格影响：'):_t('相关高格：');
   const key=prefix+JSON.stringify(refs);if(!relations.has(key))relations.set(key,{prefix,refs});
  }
  function samples(id,values,render){
   const element=$(id),w=element.getBoundingClientRect().width,nodes=[];
   for(const value of values){const node=element.cloneNode(false);node.removeAttribute('hidden');node.style.cssText=`width:${w}px;height:auto;min-height:0;min-block-size:0;`;render(node,value);probe.append(node);nodes.push(node);}
   groups.push({element,nodes});
  }
  samples('cliffSceneNote',sceneNotes,(node,text)=>node.textContent=text);
  samples('terrain3dDetail',details,(node,text)=>node.textContent=text);
  samples('terrain3dRelations',relations.values(),(node,{prefix,refs})=>{const label=document.createElement('span');label.textContent=prefix;node.append(label);for(const [x,y,l]of refs){const button=document.createElement('button');button.textContent=`(${x}, ${y}) L${l}`;node.append(button);}});
  const buttons=[_t('预览放箱后'),_t('恢复放箱前')].map(text=>{const node=$('terrain3dCrate').cloneNode(false);node.style.cssText='width:max-content;min-width:0;';node.textContent=text;probe.append(node);return node;});
  try{
   document.body.append(probe);
   const heights=groups.map(group=>Math.ceil(Math.max(...group.nodes.map(node=>node.getBoundingClientRect().height))));
   const related=groups[2],rowHeight=Math.max(...related.nodes.flatMap(node=>[...node.querySelectorAll('button')].map(button=>button.getBoundingClientRect().height)),28),gap=parseFloat(getComputedStyle($('terrain3dRelations')).rowGap)||0;
   heights[2]=Math.min(heights[2],3*rowHeight+2*gap);
   const buttonWidth=Math.ceil(Math.max(...buttons.map(node=>node.getBoundingClientRect().width)));
   groups.forEach((group,i)=>group.element.style.minHeight=heights[i]+'px');$('terrain3dRelations').style.height=$('terrain3dRelations').style.maxHeight=heights[2]+'px';$('terrain3dCrate').style.minWidth=buttonWidth+'px';
  }finally{probe.remove();}
 }
 const layoutObserver=new ResizeObserver(()=>{if(reservationFrame)return;reservationFrame=requestAnimationFrame(()=>{reservationFrame=0;reserveLayout();});});layoutObserver.observe(document.querySelector('main'));
 document.fonts?.ready.then(()=>reserveLayout(true));
 const viewer=CrateTerrain3D.create({embedded:true,getContext:()=>({cell:selected||{x:scene.center[0],y:scene.center[1]},selected}),
  loadPatch:()=>scene,onSelect:(x,y)=>{selected=x===null?null:{x,y};$('terrain3dRelations').scrollTop=0;}});
 CrateMapDisplayControls.create({host:document.body,visible:false,onChange:settings=>{Object.assign(viewer.relationSettings,settings);viewer.refreshRelations();},custom:{id:'cliffRelationTuning',caption:'高差连线 · 调试',defaults:CrateTerrain3D.relationDefaults,
  valid:(key,value)=>!['width','outlineWidth','dashLength','dashGap','occludedFactor'].includes(key)||value>=0,
  specs:[['enabled','显示连线','checkbox'],['color','连线颜色','color'],['width','连线粗细','number','px'],['opacity','连线不透明度','number','%',100],['dashed','虚线连线','checkbox'],['dashLength','虚线段长','number','px'],['dashGap','虚线间隔','number','px'],['dashOffset','虚线偏移','number','px'],['outline','启用描边','checkbox'],['outlineColor','描边颜色','color'],['outlineWidth','描边粗细','number','px'],['outlineOpacity','描边不透明度','number','%',100],['occludedFactor','被遮挡时额外不透明度系数','number','%',100],['arcHeight','弧线抬高','number','3D'],['endpointHeight','端点抬高','number','3D']]}});
 function select(x,y){selected={x,y};$('terrain3dRelations').scrollTop=0;viewer.select(selected);}
 async function changeScene(keepSelection=false){
  if(!bundle)return;
  const single=$('cliffScene').value==='single';
  scene=single?{...bundle.single,textures:bundle.real.textures}:bundle.real;
  if(!keepSelection)selected=single?{x:98,y:106}:{x:99,y:105};
  $('terrain3dRelations').scrollTop=0;
  placeholder($('cliffExamples'),!single);
  placeholder($('terrain3dDecorations').closest('label'),single);
  placeholder($('terrain3dRelief').closest('label'),single);
  document.body.dataset.scene=single?'single':'real';
  $('cliffSceneNote').textContent=sceneNotes[single?0:1];
  reserveLayout();
  await viewer.open();
  viewer.select(selected);
 }
 $('cliffScene').onchange=()=>changeScene();
 $('cliffHigh').onclick=()=>select(98,106);
 $('cliffRough').onclick=()=>select(99,105);
 $('cliffClear').onclick=()=>select(98,107);
 $('cliffOutside').onclick=()=>select(102,102);
 async function load(){
  const selectionAtRequest=selected;
  $('cliffReload').disabled=true;$('cliffLoadError').textContent='';$('cliffScene').disabled=true;
  try{
   const source=document.body.dataset.demoSource||'examples/cliff-demo.json',response=await fetch(source,{cache:'no-cache'});if(!response.ok)throw Error(_t('内置演示数据缺失，请检查工具文件是否完整。'));
   const next=source.endsWith('.gz')?await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json():await response.json();
   if(next?.schema!==1||!next.real?.textures||![next.real,next.single].every(sample=>sample?.metadata&&Array.isArray(sample.cells)&&sample.cells.length))throw Error(_t('内置演示数据格式不正确。'));
   _i18n?.diagnostics(next.real);_i18n?.diagnostics(next.single);
   bundle=next;reservationWidth=-1;$('cliffScene').disabled=false;await changeScene(selected!==selectionAtRequest);
  }catch(error){$('cliffLoadError').textContent=error.message;}
  finally{$('cliffScene').disabled=!bundle;$('cliffReload').disabled=false;}
 }
 $('cliffReload').onclick=load;
 window.addEventListener('pagehide',event=>{layoutObserver.disconnect();cancelAnimationFrame(reservationFrame);reservationFrame=0;if(!event.persisted)viewer.dispose();});
 window.addEventListener('pageshow',event=>{if(event.persisted){layoutObserver.observe(document.querySelector('main'));reserveLayout();viewer.redraw();}});
 load();
})();
