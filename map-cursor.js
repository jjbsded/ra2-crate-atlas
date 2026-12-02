/* Page-local map pointer preference; operation-specific cursors take priority. */
(function(root){
 'use strict';
 const defaultStyle='gameArrow',styles={system:'系统默认',crosshair:'十字标志',gameArrow:'游戏内的鼠标箭头',gameMove:'游戏内的绿色移动标志'};
 const swapIcon='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="55" height="43" viewBox="0 0 55 43"><path d="M13 14h18V9l10 8-10 8v-5H13zm28 15H23v5l-10-8 10-8v5h18z" fill="#74ff78" stroke="#122414" stroke-width="2" stroke-linejoin="round"/></svg>');
 // mouse.shp frames use the game hotspots. The exchange action has its own marker.
 // The two game grid axes project to (+30,+15) and (-30,+15) screen pixels.
 function axisResizeCursor(angle,fallback){
  const arrow='<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path transform="rotate('+angle+' 16 16)" d="M2 16l7-6v4h14v-4l7 6-7 6v-4H9v4z" fill="#f4f8fb" stroke="#14232c" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  return 'url("data:image/svg+xml,'+encodeURIComponent(arrow)+'") 16 16, '+fallback;
 }
 const axisAngle=Math.atan2(15,30)*180/Math.PI;
 const gridCursors={'grid-x-resize':axisResizeCursor(axisAngle,'nwse-resize'),'grid-y-resize':axisResizeCursor(-axisAngle,'nesw-resize')};
 const pointers={
  gameArrow:[0,1,0,0,()=>'simulation-assets/cursor-map-arrow.png'],
  gameSelect:[18,13,27,21,n=>'simulation-assets/cursor-map-select-'+n+'.png'],
  gameMove:[31,10,27,21,n=>'simulation-assets/cursor-map-move-'+n+'.png'],
  gameBlocked:[41,1,27,21,()=>'simulation-assets/cursor-map-blocked.png'],
  gameDeploy:[110,9,27,21,n=>'simulation-assets/cursor-map-deploy-'+n+'.png'],
  gameNoDeploy:[119,1,27,21,()=>'simulation-assets/cursor-map-no-deploy.png'],
  gameSwap:[-1,1,27,21,()=>swapIcon]
 };
 // MouseClass advances after four ticks of its milliseconds >> 4 clock.
 const frameMs=4*16;
 function create({canvas,host,getPointer,getStyle,getState}){
  const cursor=document.createElement('div');cursor.id='mapPointerCursor';cursor.className='right-scroll-cursor';cursor.setAttribute('aria-hidden','true');cursor.hidden=true;host.append(cursor);
  let timer=null,queued=null,lastStyle=null,started=0,focused=document.hasFocus(),activeImage=null;
  const images=new Map();
  for(const [first,count,,,file] of Object.values(pointers))for(let frame=first;frame<first+count;frame++){ const image=new Image();image.alt='';image.hidden=true;image.style.width='55px';image.style.height='43px';image.src=file(frame);cursor.append(image);images.set(frame,image);image.decode().then(refresh).catch(()=>{});}
  function setNative(value){if(canvas.style.getPropertyValue('--map-default-cursor')!==value)canvas.style.setProperty('--map-default-cursor',value);}
  function hide(){
   if(!cursor.hidden)cursor.hidden=true;clearTimeout(timer);timer=null;
   setNative(lastStyle?.endsWith('-resize')?(gridCursors[lastStyle]||lastStyle):lastStyle==='system'?'default':lastStyle==='crosshair'?'crosshair':'url("simulation-assets/cursor-map-arrow.png") 0 0, default');
  }
  function render(){
   queued=null;
   const state=getState(),measuring=!state.drag&&canvas.dataset.measuring;
   const overRuler=state.editMode===null&&!state.drag&&canvas.hasAttribute('data-measure-target');
   const style=measuring?(measuring==='copy'?'gameDeploy':measuring==='copy-blocked'?'gameNoDeploy':'crosshair'):
    overRuler?'gameSelect':canvas.dataset.moveCursor||(Object.hasOwn(styles,getStyle())?getStyle():defaultStyle);
   const now=performance.now();
   if(style!==lastStyle){lastStyle=style;started=now;}
   if(!focused||document.hidden||!state.data||!pointers[style]||document.body.classList.contains('right-scroll-active')){hide();return;}
   const point=getPointer(),elapsed=now-started;if(!point){hide();return;}
   const [first,count,hotX,hotY]=pointers[style],frame=first+Math.floor(elapsed/frameMs)%count;
   const image=images.get(frame);if(!image.complete||!image.naturalWidth){hide();return;}
   setNative('none');
   if(getComputedStyle(canvas).cursor!=='none'){hide();return;}
   if(activeImage!==image){if(activeImage)activeImage.hidden=true;image.hidden=false;activeImage=image;cursor.dataset.frame=String(frame);}
   cursor.style.width='55px';cursor.style.height='43px';cursor.style.left=point.clientX-hotX+'px';cursor.style.top=point.clientY-hotY+'px';if(cursor.hidden)cursor.hidden=false;
   clearTimeout(timer);timer=count>1?setTimeout(refresh,Math.ceil(frameMs-elapsed%frameMs)):null;
  }
  function refresh(){if(queued===null)queued=requestAnimationFrame(render);}
  for(const type of ['pointermove','pointerdown','pointerup','pointerenter'])canvas.addEventListener(type,refresh,{capture:true,passive:true});
  canvas.addEventListener('pointerleave',hide);
  root.addEventListener('blur',()=>{focused=false;hide();});root.addEventListener('focus',()=>{focused=true;refresh();});root.addEventListener('resize',refresh);
  document.addEventListener('visibilitychange',()=>document.hidden?hide():refresh());
  document.addEventListener('fullscreenchange',()=>{(document.fullscreenElement||host).append(cursor);refresh();});
  refresh();return {refresh,element:cursor};
 }
 const api={defaultStyle,styles,create};root.CrateMapCursor=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
