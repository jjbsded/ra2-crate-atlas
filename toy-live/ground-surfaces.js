/* Reconstruct selectable TMP surfaces from the same alpha spans as the map silhouette. */
(function(root){
 'use strict';
 const outline=()=>root.CrateTerrainOutline;
 function combine(parts,rowsFor){
  const spans=[];
  for(const [id,dx,dy] of parts){
   const rows=rowsFor(id);
   for(let i=0;i<rows.length;i+=3)spans.push([rows[i]+dy-15,rows[i+1]+dx-30,rows[i+2]+dx-30]);
  }
  spans.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const merged=[];
  for(const [y,l,r] of spans){
   const n=merged.length;
   if(n&&merged[n-3]===y&&merged[n-1]>=l)merged[n-1]=Math.max(r,merged[n-1]);
   else merged.push(y,l,r);
  }
  return merged;
 }
 function bounds(rows){
  let left=Infinity,right=-Infinity;
  for(let i=0;i<rows.length;i+=3){left=Math.min(left,rows[i+1]);right=Math.max(right,rows[i+2]);}
  return [left,rows[0],right,rows[rows.length-3]+1];
 }
 function contours(rows,box){
  if(!rows.length)return [];
  const [l,t,r,b]=box,mask=outline().mask(r-l,b-t);
  mask.add(rows,-l,-t);
  return mask.rings().map(ring=>ring.map(([x,y])=>[x+l,y+t]));
 }
 function statistics(rows){
  let n=0,sumX=0,sumY=0;
  for(let i=0;i<rows.length;i+=3){
   const width=rows[i+2]-rows[i+1];n+=width;sumX+=width*(rows[i+2]-1+rows[i+1])/2;sumY+=width*rows[i];
  }
  if(!n)return {n,label:[0,0]};
  const mx=sumX/n,my=sumY/n;
  let best=Infinity,label=[0,0];
  for(let i=0;i<rows.length;i+=3){
   const x=Math.max(rows[i+1],Math.min(rows[i+2]-1,Math.ceil(mx-.5))),y=rows[i],d=(x-mx)**2+(y-my)**2;
   if(d<best){best=d;label=[x+.5,y+.5];}
  }
  return {n,label};
 }
 function cameraCoverage(shape,x,y,camera){
  if(!shape.n)return 0;
  const [l,t,r,b]=shape.box,[cx,cy,w,h]=camera,x0=cx-x,y0=cy-y,x1=x0+w,y1=y0+h;
  if(l>=x0&&r<=x1&&t>=y0&&b<=y1)return 1;
  if(r<=x0||l>=x1||b<=y0||t>=y1)return 0;
  const rows=shape.rows;let inside=0;
  for(let i=0;i<rows.length;i+=3)if(rows[i]>=y0&&rows[i]<y1)inside+=Math.max(0,Math.min(rows[i+2],x1)-Math.max(rows[i+1],x0));
  return Math.round(inside/shape.n*1e5)/1e5;
 }
 function project(scene,ground,rowsFor){
  const {report,data}=scene,r=report.rendering,m=report.metadata,[ox,oy]=r.origin,byTile=new Map();
  const topBand=15*(m.size[2]+2*m.visibleRect[1]+1)+oy;
  const cells=[...report.cells].sort((a,b)=>b.x+b.y-a.x-a.y||b.x-a.x);
  let hidden=0,partial=0;
  for(const c of cells){
   const key=root.CrateTerrainVariants.file(c,data.terrainVariants)+'/'+c.subTile;
   const x=ox+30*(c.x-c.y),y=oy+15*(c.x+c.y-c.level),parts=data.tiles[key];
   let shape=byTile.get(key);
   if(!shape){
    const rows=parts?combine(c.slope?parts:parts.slice(0,1),rowsFor):outline().polygonRows(c.surface);
    const box=rows.length?bounds(rows):[0,0,0,0];
    shape={rows,box,full:c.slope?contours(rows,box):c.surface,...statistics(rows)};byTile.set(key,shape);
   }
   if(!c.slope&&parts)for(let i=1;i<parts.length;i++){
    const [id,dx,dy]=parts[i];ground.add(rowsFor(id),x+dx-30,y+dy-15);
   }
   const rows=ground.exposed(shape.rows,x,y);
   const visible=rows===shape.rows?shape:statistics(rows);
   c.surface=shape.full;c.visibleSurface=rows===shape.rows?shape.full:contours(rows,shape.box);
   c.surfaceVisibility=shape.n?Math.round(1e5*visible.n/shape.n)/1e5:0;
   c.labelOffset=visible.label;c.cameraCoverage=cameraCoverage(shape,x,y,r.cameraRect);
   c.visibleBand=c.cameraCoverage>0&&!c.usable&&y<=topBand;
   if(!visible.n)hidden++;else if(visible.n<shape.n)partial++;
   ground.add(shape.rows,x,y);
  }
  r.fullyHidden=hidden;r.partiallyHidden=partial;
 }
 root.CrateToyGroundSurfaces={project};
})(globalThis);
