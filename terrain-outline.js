/* The terrain silhouette is the union of projected ground, ramps and cliff
 * faces. Decorations and the camera rectangle have their own drawing layers. */
(function(root){
 'use strict';
 const flat=[[[0,-15],[30,0],[0,15],[-30,0]]];
 const cache=new WeakMap();
 // Scan-convert polygons at pixel centres. Include every span of a concave
 // shape, and use even/odd parity for holes in a tile.
 function polygonRows(rings){
  const rows=[];
  if(!rings.length)return rows;
  let top=Infinity,bottom=-Infinity;
  for(const ring of rings)for(const [,y] of ring){top=Math.min(top,y);bottom=Math.max(bottom,y);}
  for(let y=Math.ceil(top-.5);y<bottom-.5;y++){
   const hits=[],line=y+.5;
   for(const ring of rings)for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [ax,ay]=ring[j],[bx,by]=ring[i];
    if((ay>line)!==(by>line))hits.push(ax+(line-ay)*(bx-ax)/(by-ay));
   }
   hits.sort((a,b)=>a-b);
   for(let i=1;i<hits.length;i+=2)rows.push(y,Math.ceil(hits[i-1]-.5),Math.ceil(hits[i]-.5));
  }
  return rows;
 }
 function alphaRows(rgba,width,height){
  const rows=[];
  for(let y=0;y<height;y++){
   let x=0;while(x<width){
    while(x<width&&!rgba[(y*width+x)*4+3])x++;
    const start=x;while(x<width&&rgba[(y*width+x)*4+3])x++;
    if(x>start)rows.push(y,start,x);
   }
  }
  return rows;
 }
 // Bounded arcs keep long, serrated coastlines cheap to simplify. One native
 // pixel of tolerance removes the individual raster steps on isometric edges.
 function simplify(ring){
  const out=[];
  function arc(a,b){
   const [x,y]=ring[a],[endX,endY]=ring[b],dx=endX-x,dy=endY-y;
   let furthest=0,split=a;
   for(let i=a+1;i<b;i++){
    const distance=Math.abs(dx*(ring[i][1]-y)-dy*(ring[i][0]-x));
    if(distance>furthest){furthest=distance;split=i;}
   }
   if(furthest>Math.hypot(dx,dy)){arc(a,split);arc(split,b);}else out.push(ring[a]);
  }
  ring.push(ring[0]);
  for(let i=0;i<ring.length-1;i+=128)arc(i,Math.min(i+128,ring.length-1));
  ring.pop();return out.length>=3?out:ring;
 }
 function mask(width,height){
  const stride=Math.ceil(width/32),bits=new Uint32Array(stride*height);
  function add(rows,ox,oy){
   for(let i=0;i<rows.length;i+=3){
    const y=oy+rows[i],l=Math.max(0,ox+rows[i+1]),r=Math.min(width,ox+rows[i+2]);
    if(y<0||y>=height||l>=r)continue;
    const a=y*stride+(l>>>5),b=y*stride+((r-1)>>>5),first=-1<<(l&31),last=0xffffffff>>>(31-((r-1)&31));
    if(a===b){bits[a]|=first&last;continue;}
    bits[a]|=first;bits[b]|=last;for(let j=a+1;j<b;j++)bits[j]=0xffffffff;
   }
  }
  // Return the input spans unchanged when nothing in front covers this surface.
  function exposed(rows,ox,oy){
   let result=null;
   for(let i=0;i<rows.length;i+=3){
    const y=oy+rows[i],left=ox+rows[i+1],right=ox+rows[i+2];
    let start=left;
    for(let x=left;x<right;){
     const stop=Math.min(right,(Math.floor(x/32)+1)*32);
     const word=y>=0&&y<height&&x>=0&&x<width?bits[y*stride+(x>>>5)]:0;
     const covered=word&(-1<<(x&31))&(0xffffffff>>>(31-((stop-1)&31)));
     if(covered){
      result??=rows.slice(0,i);
      for(let px=x;px<stop;px++)if(covered&(1<<(px&31))){
       if(start<px)result.push(rows[i],start-ox,px-ox);
       start=px+1;
      }
     }
     x=stop;
    }
    if(result&&start<right)result.push(rows[i],start-ox,rows[i+2]);
   }
   return result??rows;
  }
  function rings(){
   const seen=new Set(),out=[],dx=[1,0,-1,0],dy=[0,1,0,-1],rx=[0,-1,-1,0],ry=[0,0,-1,-1];
   const filled=(x,y)=>x>=0&&x<width&&y>=0&&y<height&&(bits[y*stride+(x>>>5)]&(1<<(x&31)))!==0;
   function trace(startX,startY){
    let x=startX,y=startY,dir=0,area=0;const points=[];
    do{
     if(dir===0)seen.add(y*width+x);
     const nx=x+dx[dir],ny=y+dy[dir];area+=x*ny-y*nx;
     const left=(dir+3)%4;
     const next=!filled(nx+rx[dir],ny+ry[dir])?(dir+1)%4:filled(nx+rx[left],ny+ry[left])?left:dir;
     if(next!==dir)points.push([nx,ny]);
     x=nx;y=ny;dir=next;
    }while(x!==startX||y!==startY||dir!==0);
    if(area>0)out.push(simplify(points));
   }
   for(let y=0;y<height;y++){
    let carry=0;for(let j=0;j<stride;j++){
     const i=y*stride+j,top=bits[i]&~(y?bits[i-stride]:0);
     // One seed per horizontal run. A traced exterior also marks all its
     // other top edges; opposite-winding enclosed holes are discarded.
     let starts=top&~((top<<1)|carry);carry=top>>>31;
     while(starts){const x=j*32+31-Math.clz32(starts&-starts);if(!seen.has(y*width+x))trace(x,y);starts&=starts-1;}
    }
   }
   return out;
  }
  return {add,rings,exposed};
 }
 function fromCells(r,cells){
  const m=mask(r.width,r.height),stamps=new WeakMap(),base=polygonRows(flat);
  for(const c of cells){
   const shape=c.surface??flat;
   let rows=base;
   if(c.slope||shape.length!==1||shape[0].length!==4||!shape[0].every(([x,y],i)=>x===flat[0][i][0]&&y===flat[0][i][1])){
    rows=stamps.get(shape);if(!rows){rows=polygonRows(shape);stamps.set(shape,rows);}
   }
   m.add(rows,r.origin[0]+30*(c.x-c.y),r.origin[1]+15*(c.x+c.y-c.level));
  }
  return m.rings();
 }
 function exterior(rings){
  // A disconnected patch inside an enclosed void is also invisible from the
  // outside. Keep genuine detached islands whose surroundings reach the map exterior.
  if(rings.length<2)return rings;
  const bounds=rings.filter(r=>r.length>=3).map(ring=>{
   let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
   for(const [x,y] of ring){l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);}
   return {ring,l,t,r,b,size:(r-l)*(b-t)};
  }).sort((a,b)=>b.size-a.size);
  const outer=[];
  for(const box of bounds){
   const [x,y]=box.ring[0];
   const nested=outer.some(p=>{
    if(p.l>box.l||p.r<box.r||p.t>box.t||p.b<box.b)return false;
    let inside=false;for(let i=0,j=p.ring.length-1;i<p.ring.length;j=i++){
     const [ax,ay]=p.ring[j],[bx,by]=p.ring[i];
     if((ay>y)!==(by>y)&&x<ax+(y-ay)*(bx-ax)/(by-ay))inside=!inside;
    }
    return inside;
   });
   if(!nested)outer.push(box);
  }
  return outer.map(p=>p.ring);
 }
 function append(path,rings){
  for(const ring of rings){if(!ring.length)continue;path.moveTo(...ring[0]);for(let i=1;i<ring.length;i++)path.lineTo(...ring[i]);path.closePath();}
 }
 function draw(ctx,state){
  const r=state.data.rendering,key=r.terrainOutline??r;
  let item=cache.get(key);
  if(!item){
   const rings=exterior(r.terrainOutline??fromCells(r,state.cells??state.data.cells)),path=root.Path2D?new root.Path2D():null;
   if(path)append(path,rings);item={rings,path};cache.set(key,item);
  }
  ctx.save();ctx.translate(state.x,state.y);ctx.scale(state.scale,state.scale);
  ctx.lineJoin='round';ctx.lineWidth=2/state.scale;ctx.strokeStyle='#f16b66';
  if(item.path)ctx.stroke(item.path);else{ctx.beginPath();append(ctx,item.rings);ctx.stroke();}
  ctx.restore();
 }
 const api={mask,alphaRows,polygonRows,draw};root.CrateTerrainOutline=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
