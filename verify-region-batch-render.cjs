/* Independent pixels and membership checks for large region edits. */
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{createCanvas,Path2D}=require('@napi-rs/canvas'),R=require('./region-statistics.js');
class Shape{constructor(){this.rings=[];this.ring=null;}moveTo(x,y){this.ring=[[x,y]];}lineTo(x,y){this.ring.push([x,y]);}closePath(){this.rings.push(this.ring);this.ring=null;}addPath(other){this.rings.push(...other.rings);}}
const ui=fs.readFileSync('region-statistics-ui.js','utf8'),ctx={Path2D:Shape,R,boundaryPath(){},path(p,c,v){for(const ring of c.surface){ring.forEach(([x,y],i)=>p[i?'lineTo':'moveTo'](v.x+(c.px+x)*v.scale,v.y+(c.py+y)*v.scale));p.closePath();}}};
vm.createContext(ctx);for(const [start,end]of [['  function boxPreviewShape(','  function clipCamera('],['  function cellPaths(','  function minimap(']])vm.runInContext(ui.slice(ui.indexOf(start),ui.indexOf(end,ui.indexOf(start))),ctx);
const cells=Array.from({length:25050},(_,i)=>({x:i%160,y:Math.floor(i/160),px:(i%160)*60,py:Math.floor(i/160)*30,surface:[[[0,-15],[30,0],[0,15],[-30,0]]]}));
const d={preview:cells},a=createCanvas(1000,600),b=createCanvas(1000,600),ca=a.getContext('2d'),cb=b.getContext('2d');
function pixels(){const tiled=ctx.boxPreviewShape(d),direct=ctx.cellPaths(d.preview,{x:0,y:0,scale:1}).fill;
 // Preserve exact unsimplified contours here; the browser regression also
 // compares Chromium pixels (native Skia may merge/reorder SVG contours).
 const contours=p=>p.rings.map(r=>r.map(p=>p.join(',')).join(';')).sort(),x=contours(tiled),y=contours(direct);assert(x.length===y.length&&x.every((v,i)=>v===y[i]),'Every selected terrain contour is retained exactly once');
}
pixels();const old=d.previewTiles;d.preview=cells.filter(c=>c.x<159);pixels();let reused=0;for(const[id,tile]of d.previewTiles)if(tile.fill===old.get(id)?.fill)reused++;assert(reused>old.size*.9,'Interior terrain blocks survive a moving box edge');
d.preview=[{...cells[800],surface:[[[0,-15],[30,0],[0,5],[-30,0]]]}];pixels();d.preview=[];pixels();
const make=()=>({active:'r1',overlap:false,regions:Array.from({length:12},(_,i)=>({id:'r'+(i+1),cells:new Set(cells.slice(i*1500,(i+1)*1500).map(R.key))}))});
let normal=make(),indexed=make();for(const [active,overlap,remove,keys]of [['r1',false,false,cells.map(R.key)],['r2',false,false,cells.slice(200,12000).map(R.key)],['r3',true,false,cells.slice(9000,16000).map(R.key)],[R.EMPTY,true,true,cells.slice(100,16000).map(R.key)],['r1',false,true,cells.map(R.key)]]){
 for(const doc of [normal,indexed]){doc.active=active;doc.overlap=overlap;}
 const owners=new Map();for(const reg of indexed.regions)for(const k of reg.cells){if(!owners.has(k))owners.set(k,[]);owners.get(k).push(reg);}
 const events=[[],[]];assert.equal(R.apply(normal,keys,remove,(r,k,on)=>events[0].push([r.id,k,on])),R.apply(indexed,keys,remove,(r,k,on)=>events[1].push([r.id,k,on]),owners));assert.deepEqual(events[0],events[1]);assert.deepEqual(indexed.regions.map(r=>[...r.cells]),normal.regions.map(r=>[...r.cells]));
}
const frames=new Map();let frame=0,paintCalls=0,redraws=0,color='#ff0000';const env={performance,requestAnimationFrame:fn=>{frames.set(++frame,fn);return frame;},cancelAnimationFrame:id=>frames.delete(id)};vm.createContext(env);for(const file of ['raster-refinement.js','region-overlay-cache.js'])vm.runInContext(fs.readFileSync(file,'utf8'),env);
const cache=env.CrateRegionOverlayCache.create(()=>createCanvas(1,1),()=>redraws++),view={x:0,y:0,scale:1},area={x:0,y:0,w:800,h:600},bounds={...area},image=createCanvas(800,600),target=image.getContext('2d');
const paint=(c,v,p)=>{paintCalls++;c.fillStyle=color;c.fillRect(p.x,p.y,p.w,p.h);};
cache.render(target,view,area,bounds,'same',paint);color='#0000ff';cache.invalidate([bounds]);paintCalls=0;cache.render(target,view,area,bounds,'same',paint);assert.equal(paintCalls,0,'A large invalidation must not synchronously redraw membership');
for(let i=0;i<2&&frames.size;i++){const [id,fn]=frames.entries().next().value;frames.delete(id);fn();}
color='#00ff00';cache.invalidate([bounds]);cache.render(target,view,area,bounds,'same',paint);let steps=0;while(frames.size){assert(++steps<500);const[id,fn]=frames.entries().next().value;frames.delete(id);fn();}
target.clearRect(0,0,800,600);cache.render(target,view,area,bounds,'same',paint);for(const p of [[10,10],[400,200],[790,590]])assert.deepEqual([...target.getImageData(...p,1,1).data],[0,255,0,255]);assert(redraws);cache.clear();assert.equal(frames.size,0);
for(const ratio of [1,1.5,2]){
 const resident=env.CrateRegionOverlayCache.create(()=>createCanvas(1,1),()=>{}),a=createCanvas(800*ratio,600*ratio),b=createCanvas(800*ratio,600*ratio),ca=a.getContext('2d'),cb=b.getContext('2d');let edit=false;
 const shape=(c,v)=>{c.save();c.translate(v.x,v.y);c.scale(v.scale,v.scale);c.fillStyle='rgba(20,170,110,.31)';c.fillRect(0,0,800,600);c.fillStyle='rgba(180,90,210,.48)';for(let i=0;i<9;i++)c.fillRect(40+i*73,40+i*31,110,190);if(edit){c.fillStyle='rgba(255,180,30,.65)';c.fillRect(105,115,480,310);}c.restore();};
 ca.setTransform(ratio,0,0,ratio,0,0);cb.setTransform(ratio,0,0,ratio,0,0);resident.render(ca,view,area,bounds,'pixels',shape);
 for(const next of [true,false]){edit=next;resident.invalidate([{x:100,y:110,w:490,h:320}]);resident.render(ca,view,area,bounds,'pixels',shape);let count=0;while(frames.size){assert(++count<500);const[id,fn]=frames.entries().next().value;frames.delete(id);fn();}
  ca.clearRect(0,0,800,600);cb.clearRect(0,0,800,600);resident.render(ca,view,area,bounds,'pixels',shape);shape(cb,view);const actual=ca.getImageData(0,0,a.width,a.height).data,expected=cb.getImageData(0,0,b.width,b.height).data;let delta=0;for(let i=0;i<actual.length;i++)delta+=Math.abs(actual[i]-expected[i]);assert(delta/actual.length<.5,'Asynchronous transparent add/remove must preserve direct pixels at DPR '+ratio);
 }resident.clear();assert.equal(frames.size,0);
}
console.log('PASS 25,050-cell preview contours/interior-block reuse, indexed membership/undo inputs, asynchronous large patches and latest-only cancellation');
