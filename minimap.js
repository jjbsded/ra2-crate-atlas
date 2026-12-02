/* Shared geometry for the canvas overview, viewport outline and drag-to-pan. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const terrainCache=new WeakMap();
 function terrainRendering(state){
  const r=state.data.rendering,cached=terrainCache.get(r);if(cached)return cached;
  const [ox,oy]=r.origin||[0,0];let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const c of state.cells||state.lookup.values())if(!c.virtual){
   const px=c.px??30*(c.x-c.y)+ox,py=c.py??15*(c.x+c.y-c.level)+oy;
   for(const ring of c.surface||[[[0,-15],[30,0],[0,15],[-30,0]]])for(const [dx,dy]of ring){left=Math.min(left,px+dx);right=Math.max(right,px+dx);top=Math.min(top,py+dy);bottom=Math.max(bottom,py+dy);}
  }
  const value=Number.isFinite(left)?{width:Math.max(1,right-left),height:Math.max(1,bottom-top),offsetX:left,offsetY:top}:{width:r.width,height:r.height,offsetX:0,offsetY:0};
  terrainCache.set(r,value);return value;
 }
 // Directions follow the isometric map on screen (before elevation), not the
 // raw X/Y axes. All eight offsets address adjacent logical cells.
 const directions=[
  {id:'NW',label:'↖',name:_t('向左上选格'),dx:-1,dy:0,col:0,row:0},
  {id:'N',label:'↑',name:_t('向上选格'),dx:-1,dy:-1,col:1,row:0},
  {id:'NE',label:'↗',name:_t('向右上选格'),dx:0,dy:-1,col:2,row:0},
  {id:'W',label:'←',name:_t('向左选格'),dx:-1,dy:1,col:0,row:1},
  {id:'E',label:'→',name:_t('向右选格'),dx:1,dy:-1,col:2,row:1},
  {id:'SW',label:'↙',name:_t('向左下选格'),dx:0,dy:1,col:0,row:2},
  {id:'S',label:'↓',name:_t('向下选格'),dx:1,dy:1,col:1,row:2},
  {id:'SE',label:'↘',name:_t('向右下选格'),dx:1,dy:0,col:2,row:2}
 ];
 function neighbor(lookup,cell,direction){return cell?lookup.get(`${cell.x+direction.dx},${cell.y+direction.dy}`)||null:null;}
 function position(area,p,w,h){return{x:Math.max(area.x,Math.min(area.x+area.w-w,p.x)),y:Math.max(area.y,Math.min(area.y+area.h-h,p.y))};}
 function layout(rendering,area,options={}){
  const compact=!!options.compact,minimized=!!options.minimized,k=options.screenScale||1;
  const margin=12,button=(compact?28:23)/k,gap=4/k,pad=4/k;
  const tabWidth=3*button+2*gap+2*pad,tabHeight=button+2*pad;
  const aspect=rendering.width/rendering.height;
  const maxWidth=Math.max(1,Math.min(area.w-2*margin,(area.h-2*margin-tabHeight)*aspect));
  const minWidth=Math.min(maxWidth,Math.max(tabWidth,40/k*aspect));
  const mapWidth=Math.min(maxWidth,Math.max(minWidth,options.width??(compact?255:297.5)));
  const w=minimized?tabWidth:Math.max(tabWidth,mapWidth),h=tabHeight+(minimized?0:mapWidth/aspect);
  const {x,y}=options.floating||position(area,options.position||{x:area.x+area.w-w-margin,y:area.y+margin},w,h);
  const tab={x:x+w-tabWidth,y,w:tabWidth,h:tabHeight};
  const image=minimized?null:{x:x+w-mapWidth,y:y+tabHeight,w:mapWidth,h:mapWidth/aspect,scale:mapWidth/rendering.width};
  return {x,y,w,h,minimized,tab,image,markerClip:image,minWidth,maxWidth};
 }
 function hits(panel,p){return !!panel&&(contains(panel.tab,p)||panel.image&&contains(panel.image,p));}
 function contains(box,p){return p.x>=box.x&&p.y>=box.y&&p.x<=box.x+box.w&&p.y<=box.y+box.h;}
 function viewport(mini,area,view,rendering){
  const ox=rendering.offsetX||0,oy=rendering.offsetY||0,x=Math.max(0,(area.x-view.x)/view.scale-ox),y=Math.max(0,(area.y-view.y)/view.scale-oy);
  const right=Math.min(rendering.width,(area.x+area.w-view.x)/view.scale-ox),bottom=Math.min(rendering.height,(area.y+area.h-view.y)/view.scale-oy);
  if(right<=x||bottom<=y)return null;
  return{x:mini.image.x+x*mini.image.scale,y:mini.image.y+y*mini.image.scale,w:(right-x)*mini.image.scale,h:(bottom-y)*mini.image.scale};
 }
 function pan(mini,p,area,scale,rendering){
  const x=Math.max(0,Math.min(rendering.width,(p.x-mini.image.x)/mini.image.scale));
  const y=Math.max(0,Math.min(rendering.height,(p.y-mini.image.y)/mini.image.scale));
  return{x:area.x+area.w/2-(x+(rendering.offsetX||0))*scale,y:area.y+area.h/2-(y+(rendering.offsetY||0))*scale};
 }
 const api={layout,position,contains,hits,viewport,pan,directions,neighbor,terrainRendering};root.CrateMinimap=api;if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
