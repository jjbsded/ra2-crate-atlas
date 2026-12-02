/* Original atlas pixels projected onto the existing bounded 3D height model.
 * Geometry remains illustrative; probabilities and passability are unchanged. */
(function(root){
 'use strict';
 const O=()=>root.CrateToyOriginal,A=()=>root.CrateToyTerrain;
 const key=c=>`${c.x},${c.y}`,edges=[[0,-1],[1,0],[0,1],[-1,0]],corners=[[0,0],[1,0],[1,1],[0,1]],high=new Set(['BRIDGE1','BRIDGE2','BRIDGEB1','BRIDGEB2']),variation=[0,1,2,3,3,2,1,0,2,3,0,1,1,0,3,2];
 const h=(c,u,v)=>{const[a,b,d,e]=c;return a*(1-u)*(1-v)+b*u*(1-v)+d*u*v+e*(1-u)*v;};
 const frame=c=>c.overlayData+(high.has(c.overlayName)&&[0,9].includes(c.overlayData)?variation[(c.x&3)|((c.y&3)<<2)]:0);
 let voxelLibrary;
 const decodedVolumes=new Map(),byteArray=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
 function volumeImage(lib,section){
  const key=section.texture,hit=decodedVolumes.get(key)?.deref();if(hit)return hit;
  const [bits,colors,table,...planes]=lib.textures[key],mask=byteArray(bits),indices=byteArray(colors);
  const normals=planes.map(byteArray),centers=lib.normals[table],[nx,ny,nz]=section.size,stride=nx*nz;
  const n=nx*ny*nz,w=Math.min(512,nx*ny),image=O().canvas(w,Math.ceil(n/w)),ctx=image.getContext('2d'),out=ctx.createImageData(image.width,image.height);
  const occupied=i=>(mask[i>>3]>>(i&7))&1;
  let surface=0;
  for(let i=0;i<n;i++){
   const p=i*4;out.data[p+3]=255;if(!occupied(i))continue;
   const z=i%nz,x=Math.floor(i/nz)%nx;
   if(z&&z<nz-1&&x&&x<nx-1&&i>=stride&&i<n-stride&&occupied(i-1)&&occupied(i+1)&&occupied(i-nz)&&occupied(i+nz)&&occupied(i-stride)&&occupied(i+stride)){
    out.data[p]=1;continue;
   }
   out.data[p]=indices[surface];
   let code=0;for(let b=0;b<normals.length;b++)code|=(normals[b][surface>>3]>>(surface&7)&1)<<b;
   out.data[p+1]=centers[code];surface++;
  }
  ctx.putImageData(out,0,0);decodedVolumes.set(key,new WeakRef(image));return image;
 }
 function toyModel(lib,meta,report){
  if(!meta?.key||meta.missingUnit||!['UNITS','AIRCRAFT'].includes(meta.category))return;
  const [,visual,owner,,facing,mission,,step]=JSON.parse(meta.key);
  const scope=lib.versions[meta.presetUnit?'yr':report.metadata.version];if(!scope)return;
  const cfg=Object.fromEntries(lib.visualFields.map((field,i)=>[field,visual[i]]));
  const enabled=value=>['1','YES','TRUE'].includes(String(value).toUpperCase());
  let image=cfg.IMAGE;
  if(image==='SCHP'&&String(mission).toUpperCase()==='UNLOAD'&&enabled(cfg.ISSIMPLEDEPLOYER)&&scope.models[cfg.UNLOADINGCLASS])image=cfg.UNLOADINGCLASS;
  const info=scope.palettes[meta.presetUnit?'TEMPERATE':report.metadata.theater]?.[image];
  if(!info||!scope.parts[image]?.length)return;
  const source=byteArray(lib.palettes[info[0]]),original=Array.from({length:256},(_,i)=>source.subarray(3*i,3*i+3));
  const colors=root.CrateLiveObjects.colors([original,info[1],true],owner,step??31);
  const pattern=info[1]&&owner?.startsWith('stripe-')?owner:null;
  const parts=[{sections:scope.parts[image]}];
  if(enabled(cfg.TURRET)){
   const offset=String(cfg.TURRETOFFSET||'0').split(',').map(Number);while(offset.length<3)offset.push(0);
   for(const [suffix,angle] of [['TUR',0],['BARL',Number(cfg.FIREANGLE||10)]])if(scope.parts[image+suffix]?.length)parts.push({sections:scope.parts[image+suffix],angle,offset});
  }
  return {parts,palette:btoa(String.fromCharCode(...colors.flatMap(c=>Array.from(c)))),pattern,light:scope.light,facing:Math.floor(facing/8)*8,slope:meta.ramp||0};
 }
 // Preserve the native coverage and offset before combining a sprite or projecting a voxel shadow.
 function shadowMask(parts){
  if(!parts.length)return;
  const left=Math.min(...parts.map(p=>p.x))-1,top=Math.min(...parts.map(p=>p.y))-1;
  const width=Math.max(...parts.map(p=>p.x+p.image.width))-left+1,height=Math.max(...parts.map(p=>p.y+p.image.height))-top+1;
  const image=O().canvas(width,height),ctx=image.getContext('2d'),out=ctx.createImageData(width,height);
  for(const p of parts){
   const w=p.image.width,h=p.image.height,rgba=p.image.getContext('2d').getImageData(0,0,w,h).data;
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const pos=4*((p.y-top+y)*width+p.x-left+x)+3;
    out.data[pos]=Math.max(out.data[pos],rgba[4*(y*w+x)+3]);
   }
  }
  ctx.putImageData(out,0,0);return {image,left,top,width,height};
 }
 const sceneIndexes=new WeakMap(),rockPixels=new WeakMap(),topLayouts=new WeakMap();
 async function patch(report,selected,{radius=10,signal,attachMemory,ownsCell}={}){
  const scene=O()?.get(report,{optional:true});
  if(!scene)return root.CrateToyTerrain3D.patch(report,selected,{radius,signal});
  const {lookup,affected}=root.CrateToyTerrain3D.index(report),textures={},sources=new Map(),tiles=new Map();
  const enabled=!report.metadata.previewOnly&&(!report.metadata.approximate||!!report.metadata.riskPredictionVersion);
  radius=Math.max(1,Math.min(15,Math.floor(Number(radius)||10)));
  let index=sceneIndexes.get(scene);
  if(!index){
   const bridges=report.cells.filter(c=>high.has(c.overlayName)||/^LOBRD[GB]/.test(c.overlayName||'')).sort((a,b)=>a.x+a.y-b.x-b.y||a.x-b.x);
   const objects=new Map();
   for(const row of O().objectRows(scene)){
    const k=row[0]+','+row[1];if(!objects.has(k))objects.set(k,[]);
    objects.get(k).push(row);
   }
   index={bridges,objects,metadata:new Map((report.rendering?.visualObjects||[]).map(o=>[o.id,o])),models:new Map(),sampleLamp:scene.sampleLamp||root.CrateLiveArtwork?.lampSampler(report.metadata),ground:new Map(),groundBytes:0};sceneIndexes.set(scene,index);
   globalThis.CrateCacheDebug?.watch('toy.ground',index,()=>({entries:index.ground.size,bytes:index.groundBytes}));
  }
  const dropGround=()=>{
   const [id,old]=index.ground.entries().next().value;
   globalThis.CrateCacheDebug?.evict('toy.ground',old.bytes);index.groundBytes-=old.bytes;index.ground.delete(id);
  };
  attachMemory?.('toy-ground',{share:.12,total:()=>index.groundBytes,size:()=>index.groundBytes,drop:dropGround});
  function source(refs,gains=null){
   const id=JSON.stringify([refs,gains]);if(sources.has(id))return sources.get(id);
   if(!refs.length){const image=O().canvas(1,1),value={image,left:0,top:0,w:1,h:1,pixels:new Uint8ClampedArray(4),rows:[]};sources.set(id,value);return value;}
   const left=Math.min(...refs.map(p=>p[1])),top=Math.min(...refs.map(p=>p[2])),right=Math.max(...refs.map(p=>p[1]+scene.data.assets[p[0]][3])),bottom=Math.max(...refs.map(p=>p[2]+scene.data.assets[p[0]][4]));
   const image=O().canvas(right-left,bottom-top),ctx=image.getContext('2d',{willReadFrequently:true});
   for(const ref of refs){const a=scene.data.assets[ref[0]];ctx.drawImage(scene.images[a[0]],a[1],a[2],a[3],a[4],ref[1]-left,ref[2]-top,a[3],a[4]);}
   const value=litSprite(image,ctx,left,top,gains);sources.set(id,value);return value;
  }
  function litSprite(image,ctx,left,top,gains){
   let rgba;
   if(gains&&gains.some(v=>v!==1)){
    const pixels=ctx.getImageData(0,0,image.width,image.height);rgba=pixels.data;
    for(let i=0;i<rgba.length;i+=4)for(let j=0;j<3;j++)rgba[i+j]*=gains[j];
    ctx.putImageData(pixels,0,0);
   }
   return {image,left,top,w:image.width,h:image.height,rows:null,
    get pixels(){return rgba??=ctx.getImageData(0,0,image.width,image.height).data;}};
  }
  const shadowData=root.CrateLiveArtwork?(await root.CrateLiveArtwork.catalog()).shadows:null;
  signal?.throwIfAborted();
  const shadowScope=shadowData?.scopes[report.metadata.version+'/'+report.metadata.theater];
  const combined=new Map();
  function underBody(key,s,shadow,left,top){
   if(combined.has(key))return combined.get(key);
   const x=Math.min(left,s.left),y=Math.min(top,s.top);
   const w=Math.max(left+shadow.width,s.left+s.w)-x,h=Math.max(top+shadow.height,s.top+s.h)-y;
   const image=O().canvas(w,h),ctx=image.getContext('2d',{willReadFrequently:true});
   ctx.drawImage(shadow,left-x,top-y);ctx.drawImage(s.image,s.left-x,s.top-y);
   const result={image,left:x,top:y,w,h,get pixels(){return this.buffer??=ctx.getImageData(0,0,w,h).data;}};
   combined.set(key,result);return result;
  }
  function scenery(id,s,name,overlay,f){
   if(report.rendering.spriteNoShadow?.[name])return s;
   const sig=report.rendering.spriteSignatures?.[name]?.[0]||name;
   const idx=shadowScope?.[overlay+'/'+sig+'/'+f];if(idx==null)return s;
   if(combined.has(id))return combined.get(id);
   const [dx,dy,w,h]=shadowData.masks[idx],mask=O().canvas(w,h),ctx=mask.getContext('2d');
   ctx.putImageData(root.CrateLiveArtwork.shadowPixels(ctx,shadowData.masks[idx]),0,0);return underBody(id,s,mask,s.left+dx,s.top+dy);
  }
  const strips=new Map(),wallSource={version:report.metadata.version,map:{MAP:{THEATER:report.metadata.theater}}};
  async function directionalWall(id,c,name,f,base,gains){
   if(strips.has(id))return strips.get(id);
   const variants=new Map([[f,base]]),frames=[];
   let links=f&15;
   for(let i=0;i<4;i++){
    const index=(f&~15)|links;
    if(!variants.has(index)){
     const manual=!!c.simulationOverlay;
     const spriteId=(manual?'manual/':'')+'1/'+name+'/'+index;
     const ref=scene.data.sprites[spriteId];
     let result=ref&&source([ref],gains);
     if(!result){
      let art;
      if(manual&&root.CrateSimulationAssets){
       if(!wallSource.simulationAssets)await root.CrateSimulationAssets.prepare(wallSource);
       art=await root.CrateSimulationAssets.get(wallSource,{type:name},{frame:index});
      }
      if(!art&&root.CrateLiveArtwork){
       const sig=report.rendering.spriteSignatures?.[name];
       if(!sig&&!wallSource.rules){
        const stock=await root.CrateMapPlatform.readJSON('live/stock-'+wallSource.version+'.json.gz');
        wallSource.rules=stock.rules;
       }
       art=await root.CrateLiveArtwork.previewSprite(wallSource,{category:'OVERLAY',type:name},index,sig);
      }
      if(art){
       const copy=O().canvas(art.image.width,art.image.height),ctx=copy.getContext('2d',{willReadFrequently:true});
       ctx.drawImage(art.image,0,0);result=litSprite(copy,ctx,art.x,art.y,gains);
      }
     }
     signal?.throwIfAborted();
     variants.set(index,result?scenery('sprite:'+spriteId+':'+gains,result,name,1,index):base);
    }
    frames.push(variants.get(index));links=((links<<1)|(links>>3))&15;
   }
   const left=Math.min(...frames.map(s=>s.left)),top=Math.min(...frames.map(s=>s.top));
   const w=Math.max(...frames.map(s=>s.left+s.w))-left,h=Math.max(...frames.map(s=>s.top+s.h))-top;
   const strip=O().canvas(4*w,h),ctx=strip.getContext('2d');
   frames.forEach((s,i)=>ctx.drawImage(s.image,i*w+s.left-left,s.top-top));
   textures[id]=strip;
   const result={wallStrip:true,texture:id,width:w,height:h,offset:[left+w/2,top+h/2]};
   strips.set(id,result);return result;
  }
  function nearest(s,x,y){
   if(!s.rows){s.rows=[];for(let yy=0;yy<s.h;yy++){const row=[];for(let xx=0;xx<s.w;xx++)if(s.pixels[(yy*s.w+xx)*4+3])row.push(xx);if(row.length)s.rows.push([yy,row]);}}
   let best=Infinity,index=-1;
   for(const[yy,row]of s.rows){const dy=(yy-y)**2;if(dy>best)continue;let lo=0,hi=row.length;while(lo<hi){const mid=(lo+hi)>>1;if(row[mid]<x)lo=mid+1;else hi=mid;}for(const at of [lo-1,lo])if(at>=0&&at<row.length){const d=(row[at]-x)**2+dy;if(d<best){best=d;index=(yy*s.w+row[at])*4;}}}return index;
  }
  function sampleTop(id,s,shape){
   // Different TMP artwork often has the identical opaque diamond/slope.
   // Share only its pixel addresses, checking the whole alpha footprint.
   const src=s.pixels,w=s.w,height=s.h;
   let plan=topLayouts.get(shape);
   if(plan&&(plan.w!==w||plan.height!==height||plan.left!==s.left||plan.top!==s.top))plan=null;
   if(plan)for(let i=0;i<w*height;i++)if(plan.mask[i]!==Number(src[4*i+3]!==0)){plan=null;break;}
   if(!plan){
    const mask=new Uint8Array(w*height),indices=new Int32Array(64*64);
    for(let i=0;i<mask.length;i++)mask[i]=Number(src[4*i+3]!==0);
    for(let y=0;y<64;y++)for(let x=0;x<64;x++){
     const u=(x+.5)/64,v=(y+.5)/64,xx=Math.floor(30+30*(u-v)-s.left),yy=Math.floor(15*(u+v)-15*h(shape,u,v)-s.top);
     const at=xx>=0&&xx<w&&yy>=0&&yy<height?yy*w+xx:-1;
     indices[y*64+x]=at>=0&&mask[at]?at:Math.floor(nearest(s,xx,yy)/4);
    }
    plan={w,height,left:s.left,top:s.top,mask,indices};topLayouts.set(shape,plan);
   }
   const image=O().canvas(64,64),ctx=image.getContext('2d'),out=ctx.createImageData(64,64);
   const words=new Uint32Array(src.buffer,src.byteOffset,src.byteLength/4),dest=new Uint32Array(out.data.buffer);
   for(let i=0;i<dest.length;i++)dest[i]=words[plan.indices[i]]||0;
   ctx.putImageData(out,0,0);textures[id]=image;
  }
  function sample(id,s,w,height,project,backing=null,keepPixels=false){
   if(textures[id])return id;
   const image=O().canvas(w,height),ctx=image.getContext('2d'),out=ctx.createImageData(w,height);
   const src=s.pixels,words=new Uint32Array(src.buffer,src.byteOffset,src.byteLength/4),dest=new Uint32Array(out.data.buffer);
   if(backing)out.data.set(rockPixels.get(backing));
   for(let y=0;y<height;y++)for(let x=0;x<w;x++){
    const [px,py]=project((x+.5)/w,(y+.5)/height),xx=Math.floor(px-s.left),yy=Math.floor(py-s.top);
    const at=xx>=0&&xx<s.w&&yy>=0&&yy<s.h?(yy*s.w+xx)*4:-1;
    if(at>=0&&src[at+3])dest[y*w+x]=words[at/4];
   }
   if(keepPixels)rockPixels.set(image,out.data);
   ctx.putImageData(out,0,0);textures[id]=image;return id;
  }
  // Cache the finished projection, including slopes, lighting and the local
  // height difference for cliff faces. Adjacent chunk halos use the same art.
  function projected(id,make){
   if(textures[id])return id;
   let saved=index.ground.get(id);
   if(saved){index.ground.delete(id);textures[id]=saved.image;}
   else{
    make();
    const image=textures[id];saved={image,bytes:4*image.width*image.height};index.groundBytes+=saved.bytes;
   }
   index.ground.set(id,saved);
   if(!attachMemory)while(index.groundBytes>4*1024*1024)dropGround();
   return id;
  }
  function rockStrip(id,s){
   const squares=new Uint8Array(s.w+1);let size=0,left=0,top=0,distance=Infinity;
   for(let y=0;y<s.h;y++){
    let diagonal=0;
    for(let x=0;x<s.w;x++){
     const above=squares[x+1];
     const n=s.pixels[(y*s.w+x)*4+3]?Math.min(32,Math.min(above,squares[x],diagonal)+1):0;
     squares[x+1]=n;diagonal=above;
     if(n&&n>=size){
      const d=(x+1-n/2-s.w*.5)**2+(y+1-n/2-s.h*.6)**2;
      if(n>size||d<distance){size=n;left=x+1-n;top=y+1-n;distance=d;}
     }
    }
   }
   if(!size)return null;
   const mirror=p=>{const k=Math.floor(p*2/3)%(2*size);return Math.min(k,2*size-1-k);};
   return sample(id,s,64,96,(u,v)=>[s.left+left+mirror(Math.floor(u*64)),s.top+top+mirror(Math.floor(v*96))],null,true);
  }
  const tileKey=c=>root.CrateTerrainVariants.file(c,scene.data.terrainVariants)+'/'+c.subTile;
  const refs=c=>scene.data.tiles[tileKey(c)]||[];
  const lamp=c=>index.sampleLamp?.(c,null,true)||null;
  const surfaceKey=(c,gains)=>tileKey(c)+':'+c.slope+(gains?':'+gains.join(','):'');
  let slice=performance.now();
  async function yieldWork(){
   if(globalThis.scheduler?.yield)await globalThis.scheduler.yield();else await new Promise(resolve=>setTimeout(resolve,0));
   signal?.throwIfAborted();slice=performance.now();
  }
  const cells=[];
  for(let y=selected.y-radius;y<=selected.y+radius;y++)for(let x=selected.x-radius;x<=selected.x+radius;x++){
   const c=lookup.get(`${x},${y}`);if(!c)continue;
   const shape=A().ramps[c.slope]||A().ramps[0],parts=refs(c),gains=lamp(c),id=surfaceKey(c,gains);
   const owned=!ownsCell||ownsCell(c);
   if(!tiles.has(id)&&(owned||parts.length>1&&!c.slope)){
    // Adjacent patches share TMPs (including their one-cell halos).
    // Keep only the reusable ground projections for this artwork scene.
    const cacheKey=id,topId='top:'+cacheKey,wallId='wall:'+cacheKey;
    let saved=index.ground.get(cacheKey);
    if(saved){
     index.ground.delete(cacheKey);textures[topId]=saved.top;if(saved.wall)textures[wallId]=saved.wall;
    }else{
     const base=source(c.slope?parts:parts.slice(0,1),gains);
     // TMP offsets start at the left edge of the 60px diamond.
     sampleTop(topId,base,shape);
     if(parts.length>1&&!c.slope){const side=source(parts.slice(1),gains);rockStrip(wallId,side);}
     saved={top:textures[topId],wall:textures[wallId],bytes:4*64*(64+(textures[wallId]?2*96:0))};index.groundBytes+=saved.bytes;
    }
    index.ground.set(cacheKey,saved);
    if(!attachMemory)while(index.groundBytes>4*1024*1024)dropGround();
    tiles.set(id,{top:topId,wall:saved.wall?wallId:null});
   }
   const tile=tiles.get(id),d={...c,corners:[...shape],texture:tile?.top,wallTexture:tile?.wall,walls:{},decorations:[],higher:(c.higher||[]).map(p=>[...p]),affected:(affected.get(key(c))||[]),canPlace:!!(enabled&&c.riskKnown!==false&&Number.isInteger(c.postLand)&&c.status==='crate'&&c.probability>0&&c.overlay===255&&!c.occupied)};
   if(owned)for(const[name,overlay,f]of [[c.terrain,0,0],[c.visualOverlay?.[0]??c.overlayName,1,c.visualOverlay?.[1]??frame(c)]]){
    if(!name||high.has(name)||/^LOBRD[GB]/.test(name))continue;
    const spriteId=((overlay?c.simulationOverlay:c.simulationTerrain)?'manual/':'')+overlay+'/'+name+'/'+f;
    const ref=scene.data.sprites[spriteId];if(!ref)continue;
    const id='sprite:'+spriteId+(gains?':'+gains.join(','):'');
    if(overlay&&/^(TIB|GEM)\d+/.test(name)){
     const flat='flat:'+id+':'+c.slope;
     d.decorations.push({flat:true,texture:projected(flat,()=>sample(flat,scenery(id,source([ref],gains),name,overlay,f),64,64,
      (u,v)=>[30*(u-v),15*(u+v-1-h(shape,u,v))]))});
     continue;
    }
    const s=scenery(id,source([ref],gains),name,overlay,f);
    if(overlay&&(f&15)!==0&&(f&15)!==15&&(c.wall||/^(yes|true|1)$/i.test(report.rendering.spriteSignatures?.[name]?.[1])||c.visualOverlay&&!report.rendering.spriteSignatures?.[name])){
     const wall=await directionalWall('wall-strip:'+id,c,name,f,s,gains);
     d.decorations.push({name,foundationCenter:report.rendering?.spriteFoundations?.[name]||scene.data.spriteFoundations?.[name],...wall});
    }else{textures[id]||=s.image;d.decorations.push({name,foundationCenter:report.rendering?.spriteFoundations?.[name]||scene.data.spriteFoundations?.[name],texture:id,width:s.w,height:s.h,offset:[s.left+s.w/2,s.top+s.h/2]});}
   }
   cells.push(d);
   if(performance.now()-slice>=4)await yieldWork();
  }
  const local=new Map(cells.map(c=>[key(c),c])),walls=cells.filter(c=>c.wallTexture),drawn=ownsCell?cells.filter(ownsCell):cells;
  for(const c of cells){
   if(performance.now()-slice>=4)await yieldWork();
   if(!c.wallTexture&&walls.length){const nearby=walls.reduce((a,b)=>(b.x-c.x)**2+(b.y-c.y)**2<(a.x-c.x)**2+(a.y-c.y)**2?b:a);if(Math.max(Math.abs(nearby.x-c.x),Math.abs(nearby.y-c.y))<=3)c.wallTexture=nearby.wallTexture;}
   if(ownsCell&&!ownsCell(c))continue;
   for(const edge of [1,2]){
    const[dx,dy]=edges[edge],n=local.get(`${c.x+dx},${c.y+dy}`);if(!n)continue;const a=corners[edge],b=corners[(edge+1)%4];
    if(Math.max(...[a,b].map(([u,v])=>c.level+h(c.corners,u,v)-n.level-h(n.corners,u-dx,v-dy)))<=0)continue;
    const owner=[n,c].find(v=>refs(v).length>1&&!v.slope);if(!owner)continue;
    const light=lamp(owner),ownerKey=surfaceKey(owner,light);
    const faceId=['face',ownerKey,edge,owner===c?0:1,c.slope,n.slope,c.level-n.level].join(':');
    c.walls[edge]=projected(faceId,()=>sample(faceId,source(refs(owner),light),64,96,(u,v)=>{
     const pu=a[0]+(b[0]-a[0])*u,pv=a[1]+(b[1]-a[1])*u,upper=c.level+h(c.corners,pu,pv);
     const lower=Math.min(upper,n.level+h(n.corners,pu-dx,pv-dy)),level=upper*(1-v)+lower*v;
     return [30+30*(pu+c.x-owner.x-pv-c.y+owner.y),15*(pu+c.x-owner.x+pv+c.y-owner.y)-15*(level-owner.level)];
    },textures[tiles.get(ownerKey).wall]));
   }
  }
  // Original bridge art can extend beyond its owner and movement flags. Sample
  // the entire SHP into all intersected world cells, as the desktop adapter does.
  const bridgeLayers=new Map();
  for(const c of index.bridges){
   if(Math.abs(c.x-selected.x)>radius+7||Math.abs(c.y-selected.y)>radius+7)continue;
   const name=c.overlayName,f=frame(c),ref=scene.data.sprites[`1/${name}/${f}`];if(!ref)continue;
   const isHigh=high.has(name),level=c.level+(isHigh?4:0),gains=lamp({...c,level}),s=scenery('bridge-source:'+name+':'+f+':'+(gains||''),source([ref],gains),name,1,f),span=isHigh?{axis:name.endsWith('2')?'x':'y',origin:name.endsWith('2')?c.x:c.y,minimum:-2,maximum:2}:null;
   for(const target of drawn){
    if(performance.now()-slice>=4)await yieldWork();
    if(Math.abs(target.x-c.x)>7||Math.abs(target.y-c.y)>7||(isHigh?target.level>level:target.level!==level))continue;
    const id=`bridge:${key(target)}:${isHigh}:${level}:${span?.axis}:${span?.origin}`,shape=isHigh?[0,0,0,0]:target.corners;
    // Reject cells outside the projected sprite before allocating or sampling
    // 4096 pixels. Bilinear ramp projections reach their extrema at corners.
    const projected=corners.map(([u,v])=>[30*(target.x-c.x-target.y+c.y+u-v)-s.left,15*(target.x-c.x+target.y-c.y+u+v-1-(level-c.level)-h(shape,u,v))-s.top]);
    if(Math.max(...projected.map(p=>p[0]))<0||Math.min(...projected.map(p=>p[0]))>=s.w||Math.max(...projected.map(p=>p[1]))<0||Math.min(...projected.map(p=>p[1]))>=s.h)continue;
    const layer=O().canvas(64,64),ctx=layer.getContext('2d'),out=ctx.createImageData(64,64);let visible=false;
    for(let y=0;y<64;y++)for(let x=0;x<64;x++){const u=(x+.5)/64,v=(y+.5)/64,dx=target.x-c.x,dy=target.y-c.y,px=Math.floor(30*(dx-dy+u-v)-s.left),py=Math.floor(15*(dx+dy+u+v-1-(level-c.level)-h(shape,u,v))-s.top);if(px>=0&&px<s.w&&py>=0&&py<s.h){const at=(py*s.w+px)*4;if(s.pixels[at+3]){out.data.set(s.pixels.subarray(at,at+4),(y*64+x)*4);visible=true;}}}
    if(!visible)continue;ctx.putImageData(out,0,0);
    if(!bridgeLayers.has(id)){bridgeLayers.set(id,{target,level,span,isHigh});textures[id]=layer;}else textures[id].getContext('2d').drawImage(layer,0,0);
   }
  }
  for(const[id,{target,level,span,isHigh}]of bridgeLayers){const rails=edges.flatMap(([dx,dy],edge)=>{const n=lookup.get(`${target.x+dx},${target.y+dy}`);return target.bridge&&!n?.bridge&&(!n||n.level<level)?[edge]:[];});target.decorations.push({flat:true,texture:id,bridge:isHigh?'high':'low',level,span,rails});}
  let lib;
  if(root.CrateLiveObjects&&drawn.some(c=>index.objects.get(key(c))?.some(row=>['UNITS','AIRCRAFT'].includes(index.metadata.get(row[6])?.category)))){
   voxelLibrary??=root.CrateMapPlatform.readJSON('live/objects/voxel-models.json.gz').catch(()=>null);
   lib=await voxelLibrary;signal?.throwIfAborted();
  }
  // Baked official draw lists store finished 2D shadows, without a caster ID.
  // Recover their original per-object mask from the same stock object library.
  const missingMasks=new Set();
  for(const c of drawn)for(const row of index.objects.get(key(c))||[]){
   const meta=index.metadata.get(row[6]);
   if(meta&&row[9]===undefined&&['STRUCTURES','UNITS','INFANTRY','AIRCRAFT'].includes(meta.category))missingMasks.add(meta);
  }
  let stock,library;
  if(missingMasks.size&&root.CrateLiveObjects&&root.CrateLiveArtwork){
   library=await root.CrateLiveArtwork.catalog();
   stock=await root.CrateLiveObjects.prepare({...report,rendering:{visualObjects:[...missingMasks]}},()=>true,{signal,baseLibrary:library});
  }
  const masks=new Map();
  async function getShadow(meta,refs){
   let parts;
   if(refs){
    parts=refs.map(r=>{const s=source([[r[0],0,0]]);return {id:r[0],image:s.image,x:r[1],y:r[2]};});
   }else{
    if(!meta||!stock)return;
    const rows=stock.get(meta);
    const scope=library.scopes[report.metadata.version+'/'+report.metadata.theater];
    const originals=rows?.originalRefs||library.refs[scope?.objects?.[meta.key]];
    parts=Array.isArray(rows)?rows.filter(p=>p.shadow):[];
    if(!parts.length&&originals){
     parts=await Promise.all(originals.filter(r=>r[3]).map(async([id,x,y])=>{
      const [page,sx,sy,w,h]=library.assets[id],atlas=library.atlases[page];
      const bitmap=await O().page(new URL('art/'+atlas.file,document.baseURI).href,atlas);
      const image=O().canvas(w,h);image.getContext('2d').drawImage(bitmap,sx,sy,w,h,0,0,w,h);
      return {id:'atlas:'+id,x,y,image};
     }));
    }
   }
   if(!parts.length)return;
   const texture='shadow:'+JSON.stringify(parts.map(p=>[p.id,p.x,p.y]));
   if(!masks.has(texture)){
    const {image,...rect}=shadowMask(parts);textures[texture]=image;masks.set(texture,{texture,...rect});
   }
   return masks.get(texture);
  }
  for(const c of drawn)for(const[,,level,dx,dy,parts,name,gains,foundationCenter,refs]of index.objects.get(key(c))||[]){
   if(!parts.length)continue;
   let id='object:'+JSON.stringify([parts,gains]),s=source(parts,gains);
   let voxel;
   if(lib&&name){
    if(!index.models.has(name))index.models.set(name,toyModel(lib,index.metadata.get(name),report));
    voxel=index.models.get(name);
    if(voxel){
     textures[voxel.light]=lib.textures[voxel.light];
     for(const p of voxel.parts)for(const section of p.sections)textures[section.texture]||=volumeImage(lib,section);
    }
   }
   const meta=index.metadata.get(name);
   let shadow=await getShadow(meta,refs);
   if(shadow&&!voxel&&!(meta?.key&&JSON.parse(meta.key).length>7)){
    id+=':'+shadow.texture;
    s=underBody(id,s,textures[shadow.texture],shadow.left,shadow.top);
    shadow=undefined;
   }
   textures[id]||=s.image;
   c.decorations.push({object:true,name,voxel,shadow,texture:id,width:s.w,height:s.h,offset:[s.left+s.w/2,s.top+s.h/2],
    foundationCenter,anchor:{u:.5+dx/60+dy/30,v:.5-dx/60+dy/30,level}});
  }
  signal?.throwIfAborted();
  // Pack projected flat surfaces for GPU batching; trees/buildings retain their
  // own billboard images. UV rectangles keep independent tile boundaries.
  const flat=new Set();for(const c of cells){flat.add(c.texture);if(c.wallTexture)flat.add(c.wallTexture);for(const id of Object.values(c.walls))flat.add(id);for(const d of c.decorations)if(d.flat)flat.add(d.texture);}
  const rects=new Map(),pages=[];let entries=[],x=0,y=0,row=0;
  for(const id of flat){
   const im=textures[id];if(!im)continue;
   if(x+im.width+2>1024){x=0;y+=row;row=0;}
   if(y+im.height+2>1024){pages.push(entries);entries=[];x=y=row=0;}
   entries.push({id,im,x:x+1,y:y+1});x+=im.width+2;row=Math.max(row,im.height+2);
  }
  if(entries.length)pages.push(entries);
  pages.forEach((items,i)=>{
   const width=Math.max(...items.map(e=>e.x+e.im.width+1)),height=Math.max(...items.map(e=>e.y+e.im.height+1));
   const atlas='flat-atlas:'+i,page=textures[atlas]=O().canvas(width,height),ctx=page.getContext('2d');
   for(const {id,im,x,y} of items){ctx.drawImage(im,x,y);rects.set(id,{id:atlas,rect:[x/width,y/height,im.width/width,im.height/height]});}
  });
  for(const c of cells){for(const name of ['texture','wallTexture'])if(rects.has(c[name])){const v=rects.get(c[name]);c[name+'Rect']=v.rect;c[name]=v.id;}c.wallsRect={};for(const edge of Object.keys(c.walls)){const v=rects.get(c.walls[edge]);c.walls[edge]=v.id;c.wallsRect[edge]=v.rect;}for(const d of c.decorations)if(d.flat){const v=rects.get(d.texture);d.texture=v.id;d.textureRect=v.rect;}}
  for(const id of flat)delete textures[id];
  return {version:1,originalArt:true,batchStatic:true,center:[selected.x,selected.y],radius,cells,textures,metadata:{...report.metadata,predictionEnabled:enabled,relationsEnabled:true,missing:[],uniqueTiles:tiles.size,sourceDescription:root.CrateI18n.t('原版贴图 3D：复用当前地图的共享素材、原始高度和坡形；体素单位使用立体模型，其余对象使用贴图。概率与主图一致。')}};
 }
 root.CrateToyOriginal3D={patch};
})(globalThis);
