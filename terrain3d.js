/* Local 3D inspection of a bounded patch. Probability results are never edited. */
(function(root){
 'use strict';
 const _i18n=globalThis.CrateI18n||(typeof require==='function'?require('./i18n.js'):null);
 const _t=_i18n?.t||((s,...v)=>Array.isArray(s)?s.reduce((a,p,i)=>a+(i?v[i-1]:'')+p,''):s);
 const modes=root.CrateDisplayModes||(typeof require==='function'?require('./display-modes.js'):null);
 const H=1/Math.sqrt(6),key=c=>`${c.x},${c.y}`;
 const relationDefaults={enabled:true,color:'#bc85ff',width:2,opacity:.8,dashed:true,dashLength:12,dashGap:15,dashOffset:0,outline:true,outlineColor:'#10212b',outlineWidth:.4,outlineOpacity:.6,occludedFactor:.3,arcHeight:.85,endpointHeight:0};
 // Walk only the cells crossed by the ray towards the orthographic camera.
 // Bilinear slopes become quadratics on each interval, so endpoints plus the
 // quadratic maximum detect obstruction without raycasting detailed TMP meshes.
 function relationOccluded(p,d,lookup,center,baseLevel,bounds,ceiling){
  const gx=p.x+center[0]+.5,gy=p.z+center[1]+.5,epsilon=.012;
  let enter=0,exit=d.y>0?(ceiling-p.y+epsilon)/d.y:Infinity;
  for(const [origin,delta,min,max]of [[gx,d.x,bounds[0],bounds[2]+1],[gy,d.z,bounds[1],bounds[3]+1]]){
   if(Math.abs(delta)<1e-12){if(origin<min||origin>max)return false;continue;}
   const a=(min-origin)/delta,b=(max-origin)/delta;enter=Math.max(enter,Math.min(a,b));exit=Math.min(exit,Math.max(a,b));
  }
  if(!(exit>enter))return false;
  let t=enter,x=Math.floor(gx+d.x*(t+1e-8)),y=Math.floor(gy+d.z*(t+1e-8));
  const sx=Math.sign(d.x),sy=Math.sign(d.z),stepX=sx?Math.abs(1/d.x):Infinity,stepY=sy?Math.abs(1/d.z):Infinity;
  let nextX=sx?(x+(sx>0?1:0)-gx)/d.x:Infinity,nextY=sy?(y+(sy>0?1:0)-gy)/d.z:Infinity;
  while(t<exit){
   const end=Math.min(nextX,nextY,exit),c=lookup.get(`${x},${y}`);
   if(c&&end>t){
    const difference=at=>(height(c,gx+d.x*at-x,gy+d.z*at-y)-baseLevel)*H-p.y-d.y*at;
    const a=difference(t),z=difference(end),mid=difference((t+end)/2),q=2*(a+z-2*mid),b=z-a-q;
    let maximum=Math.max(a,z);if(q<0){const s=-b/(2*q);if(s>0&&s<1)maximum=Math.max(maximum,a+b*s+q*s*s);}
    if(maximum>epsilon)return true;
   }
   if(nextX<=end+1e-9){x+=sx;nextX+=stepX;}if(nextY<=end+1e-9){y+=sy;nextY+=stepY;}t=end;
  }
  return false;
 }
 // Grid coordinates are cell centers. Follow the screen-center ray from the
 // highest terrain down, testing only crossed cells (including cliff faces).
 function terrainFocus(lookup,anchor,dx,dy,floor,ceiling){
  const at=level=>({x:anchor.x+(level-anchor.level)*dx,y:anchor.y+(level-anchor.level)*dy,level});
  for(let high=ceiling+1;high>floor-1;){
   const p=at(high),x=Math.floor(p.x+.5-Math.sign(dx)*1e-9),y=Math.floor(p.y+.5-Math.sign(dy)*1e-9);
   const edgeX=dx?high+(x-.5*Math.sign(dx)-p.x)/dx:-Infinity;
   const edgeY=dy?high+(y-.5*Math.sign(dy)-p.y)/dy:-Infinity;
   const low=Math.max(floor-1,Math.min(high-1e-9,Math.max(edgeX,edgeY)));
   const c=lookup.get(x+','+y);
   if(c){
    if(!c.slope&&!c.corners?.some(Boolean)){
     if(c.level>=low)return at(Math.min(high,c.level));
    }else{
     const gap=l=>{const q=at(l);return l-height(c,q.x-x+.5,q.y-y+.5);};
     const first=gap(high),last=gap(low);
     if(first<=0)return p;
     const mid=gap((high+low)/2),a=2*(first+last-2*mid);
     if(Math.abs(a)<1e-10){
      if(last<=0)return at(high+(low-high)*first/(first-last));
      high=low;continue;
     }
     let end=low;
     if(last>0){
      // A twisted ramp can intersect the ray twice inside one cell.
      const b=last-first-a,t=-b/(2*a);
      if(!(a>0&&t>0&&t<1&&first+t*(b+a*t)<=0)){high=low;continue;}
      end=high+(low-high)*t;
     }
     let start=high;
     for(let i=0;i<32;i++){const mid=(start+end)/2;if(gap(mid)>0)start=mid;else end=mid;}
     return at(end);
    }
   }
   high=low;
  }
  return anchor;
 }
 const gamePixelsPerUnit=30*Math.SQRT2;
 function viewHalfSize(radius,zoom,width,heightPx){const size=radius*1.15+2,horizontal=(2*radius+1)*Math.SQRT2/2+1;return Math.max(size*.68,horizontal/(Math.max(1,width)/Math.max(1,heightPx)))/zoom;}
 function height(c,u,v){const[a,b,d,e]=c.corners||root.CrateRegionAuto?.ramps[c.slope]||[0,0,0,0];return c.level+a*(1-u)*(1-v)+b*u*(1-v)+d*u*v+e*(1-u)*v;}
 function decorationSurface(c,d){return d.bridge==='high'?{...c,level:d.level,slope:0,corners:[0,0,0,0]}:c;}
 function bridgeFold(c,d,u,v){
  if(d.bridge!=='high'||!d.span)return 0;
  const s=d.span,p=(s.axis==='x'?c.x+u:c.y+v)-s.origin;
  return Math.max(s.minimum,Math.min(s.maximum,p))-p;
 }
 // Native wall masks encode four cardinal connections. Keep the previous
 // quarter in the five degrees on either side of a sector boundary.
 function wallOrientation(T,initialYaw){
  const quarterAngle=Math.PI/2,toQuarter=yaw=>(yaw-Math.PI/4)/quarterAngle;
  let quarter=Math.round(toQuarter(initialYaw)),started=null;
  const direction=new T.Vector4(),from=new T.Vector4();
  function select(){direction.set(0,0,0,0).setComponent((quarter%4+4)%4,1);}
  select();
  const weights=direction.clone();
  return {weights,advance(yaw,time){
   if(started!==null){
    const progress=Math.min(1,(time-started)/150);
    weights.lerpVectors(from,direction,progress);
    if(progress===1)started=null;
   }
   const angle=toQuarter(yaw);
   if(Math.abs(angle-quarter)>.5+5/90){
    quarter=Math.round(angle);from.copy(weights);select();started=time;
   }
   return started!==null;
  }};
 }
 // Keep the billboard's original screen projection. Only the portion below
 // its anchor folds forward onto the supporting plane for the depth test.
 // A vertex row at the anchor keeps the upper part upright at any pitch.
 function groundedSpriteMaterial(T,texture,wall=null){
  const m=new T.SpriteMaterial({map:texture,transparent:true,alphaTest:.12,depthWrite:false});
  m.customProgramCacheKey=()=>wall?'grounded-wall-strip':'grounded-sprite';
  m.onBeforeCompile=shader=>{
   if(wall){
    shader.uniforms.wallWeights={value:wall.weights};
    shader.fragmentShader='uniform vec4 wallWeights;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
     vec4 wallColor = vec4(0.0);
     for(int i=0; i<4; ++i){
      if(wallWeights[i]>0.0){
       vec4 tile=texture2D(map,vec2((float(i)+vMapUv.x)*0.25,vMapUv.y));
       wallColor+=vec4(tile.rgb*tile.a,tile.a)*wallWeights[i];
      }
     }
     diffuseColor*=vec4(wallColor.rgb/max(wallColor.a,0.00001),wallColor.a);`);
   }
   shader.vertexShader=shader.vertexShader.replace('mvPosition.xy += rotatedPosition;',[
    'mvPosition.xy += rotatedPosition;',
    'mvPosition.z += max(0.0, -rotatedPosition.y) * viewMatrix[1][1] / max(0.001, viewMatrix[1][2]);'
   ].join('\n')).replace('#include <logdepthbuf_vertex>',
    '#include <logdepthbuf_vertex>\n gl_Position.z -= 0.00001 * gl_Position.w;');
  };
  return m;
 }
 // A drawing origin can be the rear cell of a building or an infantry subcell.
 // Move the pivot in both grid space and texture space, preserving the game view.
 function billboardPlacement(d){
  const drawU=d.anchor?.u??.5,drawV=d.anchor?.v??.5;
  const [u,v]=d.foundationCenter||[drawU,drawV],du=u-drawU,dv=v-drawV;
  const x=d.offset[0]-30*(du-dv),y=d.offset[1]-15*(du+dv);
  return {u,v,cx:.5-x/d.width,cy:.5+y/d.height};
 }
 function groundedSpriteGeometry(T,pivot){
  const positions=[],uv=[],indices=[];
  for(const y of [0,pivot,1])for(const x of [0,1]){positions.push(x-.5,y-.5,0);uv.push(x,y);}
  for(const i of [0,2])indices.push(i,i+1,i+2,i+2,i+1,i+3);
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);return g;
 }
 // Build the exterior faces from the native span volume. Geometry stays fixed in
 // world space when the camera rotates; adjacent voxels share no internal faces.
 const voxelPixels=new WeakMap();
 function voxelImage(image){
  let pixels=voxelPixels.get(image);if(pixels)return pixels;
  const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
  pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;voxelPixels.set(image,pixels);return pixels;
 }
 function voxelGeometry(T,model,images){
  const positions=[],colors=[],indices=[],light=voxelImage(images.get(model.light)),palette=atob(model.palette);
  const face=Math.floor((model.facing||0)/8)&31,nativeFace=(face+24)%32;
  const heading=Math.PI/4-face*Math.PI/16,cos=Math.cos(heading),sin=Math.sin(heading);
  const rgb=Array.from({length:256},(_,i)=>new T.Color().setRGB(...[0,1,2].map(k=>palette.charCodeAt(3*i+k)/255),T.SRGBColorSpace));
  if(model.pattern){
   const hex=model.pattern.match(/region-([0-9a-f]{6})$/i)?.[1];
   const base=hex?.match(/../g).map(ch=>parseInt(ch,16));
   for(const [i,v] of (base?[base.map(v=>Math.round(.72*v+.28*255)),base.map(v=>Math.round(.55*v))]:[[255,212,0],[0,0,0]]).entries())
    rgb[256+i]=new T.Color().setRGB(...v.map(x=>x/255),T.SRGBColorSpace);
  }
  const slope=model.slope||0,tilt=slope>=1&&slope<=4 ? .387597 : slope>=5&&slope<=12 ? .281035 : slope>=13&&slope<=16 ? .523599 : 0;
  const dir=tilt?((slope<=4?[4,6,0,2][slope-1]:[5,7,1,3][(slope-5)%4])+1)*Math.PI/4:0;
  const ax=Math.cos(dir),ay=-Math.sin(dir),ct=Math.cos(tilt),st=Math.sin(tilt);
  for(const part of model.parts){
   const offset=(part.offset||[0,0,0]).map(v=>v*gamePixelsPerUnit/256);
   const barrel=(part.angle||0)*Math.PI/128,cb=Math.cos(barrel),sb=Math.sin(barrel);
   for(const section of part.sections){
    const pixels=voxelImage(images.get(section.texture)),dims=section.size,[nx,ny,nz]=dims,stride=[nz,nx*nz,1];
    const m=section.matrix;
    function project(x,y,z){
     const px=m[0]*x+m[1]*y+m[2]*z+m[3]+offset[0],py=m[4]*x+m[5]*y+m[6]*z+m[7]+offset[1],pz=m[8]*x+m[9]*y+m[10]*z+m[11]+offset[2];
     // In VXL space the muzzle extends along +X and elevation raises it toward +Z.
     const f=cb*px-sb*pz;let up=sb*px+cb*pz,right=cos*f-sin*py,back=sin*f+cos*py;
     if(tilt){const along=right*ax+back*ay,shift=along*(ct-1)+up*st;right+=shift*ax;back+=shift*ay;up=up*ct-along*st;}
     return new T.Vector3((right-back)/60,up/gamePixelsPerUnit,(-right-back)/60);
    }
    const origin=project(0,0,0),basis=[project(1,0,0),project(0,1,0),project(0,0,1)].map(p=>p.sub(origin));
    const mirror=new T.Vector3().crossVectors(basis[0],basis[1]).dot(basis[2])<0;
    const row=256*((section.mode-1)*32+nativeFace),xyz=[0,0,0];
    // Greedily join coplanar, equally colored faces before uploading them.
    for(let axis=0;axis<3;axis++){
     const a=(axis+1)%3,b=(axis+2)%3,w=dims[a],h=dims[b],mask=new Uint16Array(w*h);
     for(const sign of [-1,1])for(let k=0;k<dims[axis];k++){
      xyz[axis]=k;
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
       const at=k*stride[axis]+i*stride[a]+j*stride[b],index=pixels[4*at];
       if(!index||k+sign>=0&&k+sign<dims[axis]&&pixels[4*(at+sign*stride[axis])])continue;
       const normal=pixels[4*at+1],page=light[4*(row+normal)];
       let color=light[4*((128+page)*256+index)];
       if(model.pattern&&color>=16&&color<32)color=256+(Math.floor((i+j+k)/3)&1);
       mask[j*w+i]=color+1;
      }
      for(let j=0;j<h;j++)for(let i=0;i<w;i++){
       const token=mask[j*w+i];if(!token)continue;
       let ww=1,hh=1;
       while(i+ww<w&&mask[j*w+i+ww]===token)ww++;
       nextRow:while(j+hh<h){for(let d=0;d<ww;d++)if(mask[(j+hh)*w+i+d]!==token)break nextRow;hh++;}
       for(let d=0;d<hh;d++)mask.fill(0,(j+d)*w+i,(j+d)*w+i+ww);
       const start=positions.length/3,color=rgb[token-1];
       if(start>1000000)return null;
       for(const [u,v] of [[0,0],[ww,0],[ww,hh],[0,hh]]){
        xyz[axis]=k+(sign>0?1:0);xyz[a]=i+u;xyz[b]=j+v;
        for(const coord of ['x','y','z'])positions.push(origin[coord]+basis[0][coord]*xyz[0]+basis[1][coord]*xyz[1]+basis[2][coord]*xyz[2]);
        colors.push(color.r,color.g,color.b);
       }
       if((sign>0)!==mirror)indices.push(start,start+1,start+2,start,start+2,start+3);
       else indices.push(start,start+2,start+1,start,start+3,start+2);
      }
     }
    }
   }
  }
  if(!indices.length)return null;
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.setIndex(indices);g.computeBoundingSphere();return g;
 }
 // Both cells interpolate linearly along a shared edge. Clip where slopes
 // cross so exactly one side owns each exposed interval. The perimeter stays
 // on the grid; only the interior of a rock face is recessed.
 function cliffFace(pa,pb,na,nb,dx,dz,faceted,rect){
  const ha=pa.y-na.y,hb=pb.y-nb.y;
  if(Math.max(ha,hb)<=0)return null;
  const left=ha<0?ha/(ha-hb):0,right=hb<0?ha/(ha-hb):1;
  const columns=faceted?[0,.38,.72,1]:[0,1],rows=faceted?[0,.28,.72,1]:[0,1];
  const positions=[],uv=[],indices=[];
  for(const v of rows)for(const u of columns){
   const t=left+(right-left)*u,top=pa.y+(pb.y-pa.y)*t;
   const gap=Math.max(0,ha+(hb-ha)*t);
   const recess=faceted&&u>0&&u<1&&v>0&&v<1?Math.min(.12,gap*.12)*(u===.38&&v===.28?1:.45):0;
   positions.push(pa.x+(pb.x-pa.x)*t-dx*recess,top-gap*v,pa.z+(pb.z-pa.z)*t-dz*recess);
   uv.push(rect?rect[0]+t*rect[2]:t,rect?1-rect[1]-v*rect[3]:1-v);
  }
  for(let row=0;row<rows.length-1;row++)for(let col=0;col<columns.length-1;col++){
   const a=row*columns.length+col,b=a+1,d=a+columns.length;
   if(col<columns.length-2||hb>0)indices.push(a,b,b+columns.length);
   if(col>0||ha>0)indices.push(a,b+columns.length,d);
  }
  return {positions,uv,indices};
 }
 function relationships(c,lookup){return {higher:(c?.higher||[]).map(([x,y])=>lookup.get(`${x},${y}`)).filter(Boolean),affected:(c?.affected||[]).map(([x,y])=>lookup.get(`${x},${y}`)).filter(Boolean)};}
 function probabilityCells(cells,{display,lookup,options,buff,units,mode='crate',forceLabel=false}){
  if(mode==='price'){
   const prices=options.objectAnnotations?.prices,selected=options.selectedPriceCell;
   if(!prices)return [];
   const selectedBuildings=options.objectAnnotations.buildingPrices?.get(selected);
   return cells.flatMap(cell=>{
    const id=key(cell),value=prices.get(id);
    if(!value)return [];
    const conditional=value.conditionalSale!==undefined,struck=!conditional&&value.unsellable===value.count;
    if(!options.showZeroPrices&&id!==selected&&!selectedBuildings?.has(id)&&!conditional&&!value.cost&&!value.sale)return [];
    const prefix=value.count>1?'Sum:':'',sale=struck?value.unavailableSale:root.CrateObjectAnnotations.saleAmount(value);
    return [{cell,alpha:0,magnitude:Math.max(Math.abs(value.cost),Math.abs(sale)),selectedPrice:id===selected,label:prefix+value.cost,sale:prefix+sale+(conditional?'?':''),struck,textColor:options.paletteColors.labelBase}];
   });
  }
  const placed=mode==='units',expectation=mode==='buff'||placed,reference=root.CrateBuffReference||(typeof require==='function'?require('./buff-reference.js'):null),colors=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null),alpha=root.CrateProbabilityDisplay||(typeof require==='function'?require('./probability-display.js'):null);
  if(mode==='off'||mode==='buff'&&!buff||placed&&!units)return [];
  if(placed&&options.unitOnly)options={...options,...options.unitOnly};
  const unitValues=placed?new Map(units.values().map(e=>[key(e.unit),e.value])):null,maximum=placed?units.maximum:expectation?buff.maximum:display.maxMultiplier,opacityAt=expectation?colors.opacityCurve(maximum,options.paletteColors):null,format=expectation?(root.CrateUnitBuff||(typeof require==='function'?require('./unit-buff.js'):null)).amount:null;
  return cells.flatMap(c=>{
   const source=lookup.get(key(c));
   if(!source||mode==='buff'&&options.ignoreImpassableBuff&&!reference.passableTerrain(source)||!forceLabel&&!colors.matchesSurface(source.land,options.filter))return [];
   const value=expectation?{multiplier:placed?unitValues.get(key(c))||0:buff.get(c.x,c.y)}:display.get(source);
   if(!forceLabel&&(expectation?reference.displayed(value.multiplier,options.roundedMultipliers)<(options.threshold||0):!display.meetsThreshold(source,options.threshold||0)))return [];
   if(placed&&!unitValues.has(key(c))||!forceLabel&&value.multiplier===0&&(!options.zeroLayer&&!options.zeroValues||expectation&&!reference.inCamera(source,options.cameraRect)))return [];
   const baseline=!options.difference&&(expectation?reference.isBaseline(value.multiplier,options.rawBaseMultiplier,options.roundedMultipliers):value.isBaseline);
   return [{cell:c,multiplier:value.multiplier,alpha:!value.multiplier&&!options.zeroLayer||options.heatmap===false||options.baselineLayer===false&&baseline?0:expectation?alpha.alpha((1-options.opacity/100)*opacityAt(value.multiplier),baseline,options.paletteColors?.baselineFactor):display.cellAlpha(source,{opacity:1-options.opacity/100,baselineFactor:options.paletteColors?.baselineFactor,includeZero:options.zeroLayer}),
    color:colors.color(value.multiplier,options.palette,maximum,options.paletteColors),textColor:colors.labelColor(value.multiplier,options.palette,maximum,options.colorText!==false,options.paletteColors),
    label:forceLabel||options.values!==false&&(value.multiplier!==0||options.zeroValues)&&(expectation?options.baselineValues||!baseline:display.showLabel(source,options.baselineValues,options.zeroValues))?(expectation?format(value.multiplier,options.difference,options.roundedMultipliers):(display.format?display.format(value.multiplier):value.multiplier.toFixed(1))+'×'):null}];
  });
 }
 const land=[_t('平地'),_t('道路'),_t('水面'),_t('不可通行地面'),_t('围墙'),_t('矿石'),_t('海滩'),_t('粗糙地面'),_t('冰面'),_t('铁轨'),_t('隧道')];
 // Risk flags come from the same exact analysis as the main map. Do not infer
 // an anomaly from Rough/high differences or from a rounded probability alone.
 const riskStyles={
  current:{color:0xff77c6,alpha:.34,pattern:'solid',label:_t('放箱后禁行')},
  potential:{color:0xed9dca,alpha:.22,pattern:'hatch',label:_t('清空后潜在禁行')},
  zero:{color:0xf0ad69,alpha:.13,pattern:'dots',label:_t('粗糙地面 · 概率 0')},
  other:{color:0xb6bdc7,alpha:.13,pattern:'dots',label:_t('粗糙地面')}
 };
 function riskCategory(c){
  if(c.riskKnown===false)return null;
  if(c.marked)return 'current';
  if(c.potentialMarked)return 'potential';
  if(c.land===7&&c.higher?.length)return c.probability===0?'zero':'other';
  return null;
 }
 function description(c,meta,after=false){
  if(c.virtual)return _t('无地形格');
  if(meta.demonstration==='single'){
   if(after)return `${land[c.land]} → ${land[c.postLand]} · ${c.postLand===3?_t('放箱后地面禁行'):_t('放箱后地面类型允许通行')}`;
   if(c.land===7&&c.higher.length)return _t('Rough 例外 · 放箱前地面类型允许通行');
   return `${land[c.land]} · ${c.land===3?_t('当前地面已禁行'):_t('地面类型允许通行')}${c.higher.length?_t(' · 命中高差判定'):''}`;
  }
  if(meta.previewOnly)return _t('外观预览');
  if(c.riskKnown===false)return _t('该格放箱后的地面暂无法判断。');
  if(!meta.predictionEnabled)return land[c.land]||_t('未知');
  if(after)return c.postLand===3?_t('放箱后无法通行。'):_t('放箱后可通行');
  const category=riskCategory(c);
  if(category==='current')return _t('放箱后无法通行。');
  if(category==='potential')return _t('清空对象后放箱将无法通行。');
  return land[c.land]||_t('未知');

 }
 let library;
 function loadLibrary(){
  if(root.THREE?.WebGLRenderer)return Promise.resolve(root.THREE);
  if(!library)library=new Promise((resolve,reject)=>{
   const script=document.createElement('script');script.src='lib/three-r160.min.js';
   function fail(message){script.remove();library=null;reject(Error(message));}
   script.onload=()=>root.THREE?.WebGLRenderer?resolve(root.THREE):fail(_t('3D 绘图库未能初始化'));
   script.onerror=()=>fail(_t('3D 绘图库缺失，请检查工具文件是否完整'));
   document.head.append(script);
  });
  return library;
 }
 async function decodeTextures(sources){
  return Promise.all(Object.entries(sources).map(async ([id,source])=>{
   if(typeof source!=='string')return [id,source];
   const image=new Image();
   await new Promise((resolve,reject)=>{
    image.onload=resolve;image.onerror=()=>reject(Error(_t('部分地形贴图无法解码')));image.src=source;
   });
   return [id,image];
  }));
 }
 async function fetchPatch(context,{radius,signal}){
  const query=new URLSearchParams({result:context.result,stream:1,x:context.cell.x,y:context.cell.y,radius});
  return fetchTerrain(query,signal);
 }
 async function fetchBatch(context,requests,signal,known){
  const chunks=requests.map(({cell,radius})=>[cell.x,cell.y,radius].join(',')).join(';');
  const query=new URLSearchParams({result:context.result,chunks});
  if(known.length)query.set('known',known.join(','));
  const data=await fetchTerrain(query,signal);
  for(const patch of data.patches)_i18n?.diagnostics(patch);
  return data;
 }
 async function fetchTerrain(query,signal){
  const response=await fetch('/api/maps/terrain3d?'+query,{signal}),text=await response.text();let data;
  try{data=JSON.parse(text);}catch{throw Error(_t('3D 接口尚未启动，请重新启动工具后重试'));}
  _i18n?.diagnostics(data);
  if(!response.ok)throw Error(data.error||_t('地形读取失败'));return data;
 }
 // Ground analysis fills and strokes use Three's default renderOrder (0).
 // Keep world geometry depth-tested while ordering transparent artwork by layer.
 const drawOrder={preview:-4,terrain:-3,radiation:-2,decal:-1,sprite:1,label:2};
 const fadeDuration=150,labelInterval=200,slowCameraPixelsPerMs=.35;
 const defaultLabelLimit=255,initialRadius=10,chunkKey=c=>root.CrateTerrain3DCache.idAt(c.x,c.y);
 function previewCell(c,enabled){
  return {...c,corners:root.CrateRegionAuto?.ramps[c.slope]||c.corners||[0,0,0,0],
   higher:c.higher||[],affected:c.affected||[],canPlace:!!(enabled&&c.riskKnown!==false&&c.postLand!=null&&
    c.status==='crate'&&c.probability>0&&c.overlay===255&&!c.occupied)};
 }
 function create({getContext,getTerrainContext=getContext,paintBackdrop,groundPreview,onSelect,doubleClickDuration=()=>300,doubleClickInterval=()=>250,onModeChange=()=>{},onViewport=()=>{},loadPatch=fetchPatch,embedded=false}){
  const $=id=>document.getElementById(id),dialog=$('terrain3dDialog'),stage=$('terrain3dStage'),canvas=$('terrain3dCanvas');
  let revision=0,controller=null,view=null,busy=false,probabilityMode='off';
  const backdrop=$('terrain3dBackdrop');
  function clearBackdrop(){
   if(!backdrop||backdrop.hidden)return;
   backdrop.hidden=true;backdrop.width=backdrop.height=0;
  }
  function showBackdrop(viewport){
   if(!backdrop||!paintBackdrop)return;
   backdrop.hidden=false;
   if(!paintBackdrop(backdrop,viewport))clearBackdrop();
  }
  const isOpen=()=>embedded?dialog.open:!dialog.hidden;
  const relationSettings={...relationDefaults};
  const demoImages=new WeakMap();
  function textureImages(sources){
   if(!embedded)return decodeTextures(sources);
   // Both teaching scenes share one immutable texture table.
   if(!demoImages.has(sources)){
    demoImages.set(sources,decodeTextures(sources).catch(error=>{demoImages.delete(sources);throw error;}));
   }
   return demoImages.get(sources);
  }
  let cached=null,owner=null,reloadAngles=null;
  function syncCache(context){
   if(embedded)return false;
   const data=context?.artData||context?.data,result=context?.result,rendering=data?.rendering;
   if(owner?.data===data&&owner?.result===result&&owner?.rendering===rendering&&owner?.canWarm===context?.canWarm)return false;
   cached?.dispose();cached=null;owner=null;
   if(data){
    owner={data,result,rendering,canWarm:context.canWarm};
    cached=root.CrateTerrain3DCache.create({context:{data,result},loadPatch,decode:decodeTextures,
     loadBatch:loadPatch===fetchPatch?fetchBatch:null,
     onInvalid(){owner=null;sourceChanged();},
     idle:context.canWarm===false?null:root.CrateIdleWork,interruptible:loadPatch!==fetchPatch});
   }
   return true;
  }
  function warmViewport(){
   if(embedded)return;
   const context=getTerrainContext();syncCache(context);
   if(!cached)return;
   if(isOpen()||!context?.cell||context.cell.virtual||!context.lookup){cached.warm(null);return;}
   const {cell,lookup}=context;
   const id=chunkKey(cell);
   let nearby;
   // On a jump to a cold viewport, make room even if an older viewport
   // filled the budget. Closing onto a warm viewport preserves the last view.
   const protect=cached.has(id)?undefined:key=>nearby.has(key);
   cached.warm('viewport:'+id,()=>{
    const tiles=root.CrateTerrain3DCache.around(cell,lookup,2);
    nearby=new Set(tiles.map(tile=>tile.id));return tiles;
   },protect);
  }
  function sourceChanged(){
   if(embedded)return;
   const context=getTerrainContext();
   if(!syncCache(context))return;
   if(isOpen()&&context?.cell)void show();else warmViewport();
  }
  const controls=['terrain3dReset','terrain3dLeft','terrain3dRight','terrain3dCrate'];
  function loading(value){busy=value;stage.classList.toggle('is-loading',value);$('terrain3dLoading').hidden=!value;for(const id of controls)$(id).disabled=value;}
  const openButton=$('terrain3dOpen');
  if(!embedded&&openButton){
   const warm=()=>loadLibrary().catch(()=>{});
   openButton.addEventListener('pointerenter',warm,{once:true});
   openButton.addEventListener('focus',warm,{once:true});
   root.CrateIdleWork?.schedule(warm,()=>!openButton.disabled);
  }
  async function show(angles){
   const context=getContext();if(!context?.cell)return;
   reloadAngles=angles||view?.angles||(isOpen()?reloadAngles:null);
   context.angles=reloadAngles;
   syncCache(context);cached?.warm(null);
   clearBackdrop();
   probabilityMode=context.probability?.mode||'off';
   if(!isOpen()){if(embedded)dialog.setAttribute('open','');else{dialog.hidden=false;onModeChange(true);if(!context.angles)showBackdrop(context.viewport);canvas.focus({preventScroll:true});}}
   delete stage.dataset.readyChunks;delete stage.dataset.visibleChunks;
   const ticket=++revision;controller?.abort();controller=new AbortController();view?.dispose();view=null;
   loading(true);$('terrain3dError').textContent='';$('terrain3dLabels').replaceChildren();$('terrain3dRelations').replaceChildren();$('terrain3dSource').textContent='';$('terrain3dWarnings').hidden=true;$('terrain3dLegend').hidden=true;canvas.setAttribute('aria-label',_t('正在读取视野中心附近地形'));$('terrain3dCrate').textContent=_t('预览放箱后');$('terrain3dCrate').setAttribute('aria-pressed','false');
   $('terrain3dProbabilityNote').hidden=true;if(embedded)$('terrain3dTitle').textContent=_t`3D 地形 · (${context.cell.x}, ${context.cell.y})`;
   $('terrain3dDetail').textContent=context.data?.rendering?.simplified?_t('正在生成附近的简化 3D 地形…'):_t('正在读取视野中心附近的原始地块…');
   try{
    if(!embedded&&context.data?.cells?.length){
     // Paint the view before synchronous WebGL initialization, even when
     // the library is already warm and its promise resolves in a microtask.
     const store=cached;
     const validation=!context.artPending&&store.revision!==undefined&&loadPatch===fetchPatch?
      fetchTerrain(new URLSearchParams({result:context.result,check:1}),controller.signal):null;
     if(!context.artPending&&loadPatch===fetchPatch&&!validation&&context.lookup&&!context.cell.virtual){
      const tile=root.CrateTerrain3DCache.around(context.cell,context.lookup,0)[0];
      if(tile)store.read(tile).catch(()=>{});
     }
     const [T,verified]=await Promise.all([loadLibrary(),validation,new Promise(done=>requestAnimationFrame(()=>setTimeout(done,0)))]);
     if(ticket!==revision||!isOpen())return;
     if(verified&&(!verified.resourceRevision||store.revision!==verified.resourceRevision)){owner=null;syncCache(context);}
     const meta=context.data.metadata,enabled=!meta.previewOnly&&(!meta.approximate||!!meta.riskPredictionVersion);
     const first=previewCell(context.cell,enabled);
     const data={center:[first.x,first.y],radius:initialRadius,cells:[first],
      metadata:{...meta,predictionEnabled:enabled,relationsEnabled:true,missing:[]}};
     view=makeView(T,data,context,[],true);
    }else{
     const [T,data]=await Promise.all([loadLibrary(),loadPatch(context,{radius:embedded?4:initialRadius,signal:controller.signal})]);
     if(ticket!==revision||!isOpen())return;
     const images=await textureImages(data.textures);
     if(ticket!==revision||!isOpen())return;
     view=makeView(T,data,context,images);
    }
    loading(false);view.update();
   }catch(error){
    if(ticket!==revision||error.name==='AbortError')return;
    view?.dispose();view=null;clearBackdrop();loading(false);
    $('terrain3dError').textContent=/WebGL/i.test(error.message)?_t('3D 查看需要支持 WebGL 的浏览器。'):error.message;
    $('terrain3dDetail').textContent=embedded?_t('地形未能载入，可点击“重新加载演示”重试。'):_t('地形未能载入。关闭后可重新打开重试。');
    for(const id of controls)$(id).disabled=true;
   }
  }
  function close(){clearBackdrop();const layer=$('terrain3dAnnotations');if(layer)layer.width=layer.height=0;++revision;controller?.abort();view?.dispose();view=null;busy=false;$('terrain3dLabels').replaceChildren();}
  function leave(){
   if(!isOpen())return;
   if(embedded){dialog.close();return;}
   dialog.hidden=true;close();onModeChange(false);warmViewport();
  }
  $('terrain3dClose').onclick=leave;
  if(embedded)dialog.addEventListener('close',()=>{if(!isOpen())close();});
  else dialog.closest('#canvasHost').addEventListener('keydown',e=>{
   if(isOpen()&&!dialog.closest('.preview')&&e.key==='Escape'&&!e.defaultPrevented&&!e.target.closest('dialog')&&!dialog.querySelector(':popover-open')){
    e.preventDefault();e.stopPropagation();leave();
   }
  });
  $('terrain3dReset').onclick=()=>view?.reset();$('terrain3dLeft').onclick=()=>view?.rotate(-Math.PI/6);$('terrain3dRight').onclick=()=>view?.rotate(Math.PI/6);
  $('terrain3dCrate').onclick=()=>view?.toggleCrate();
  modes.reverseToggle($('terrain3dCrate'));
  for(const id of ['terrain3dMarkers','terrain3dDecorations','terrain3dRelief'])$(id)?.addEventListener('change',()=>view?.update());
  const layerEnabled=id=>$(id)?.checked??true;
  function makeView(T,data,context,images,streaming=false){
   const initial=context.cell,hasProbability=!!context.probability;
   const cells=data.cells,chunks=new Map();
   const lookup=new Map(),riskCounts={current:0,potential:0,zero:0,other:0},bounds=[Infinity,Infinity,-Infinity,-Infinity];
   let baseLevel=Infinity,topLevel=-Infinity;
   for(const c of cells){
    lookup.set(key(c),c);const category=riskCategory(c);if(category)riskCounts[category]++;
    bounds[0]=Math.min(bounds[0],c.x);bounds[1]=Math.min(bounds[1],c.y);
    bounds[2]=Math.max(bounds[2],c.x);bounds[3]=Math.max(bounds[3],c.y);
    baseLevel=Math.min(baseLevel,c.level);topLevel=Math.max(topLevel,c.level+Math.max(...(c.corners||[0])));
   }
   const initialSelection='selected' in context?context.selected:initial;
   let selected=initialSelection?(lookup.get(key(initialSelection))||previewCell(initialSelection,data.metadata.predictionEnabled)):null;
   const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,stencil:true});renderer.outputColorSpace=T.SRGBColorSpace;
   const scene=new T.Scene(),terrain=new T.Group(),coarse=new T.Group(),relief=new T.Group(),marks=new T.Group(),decor=new T.Group(),links=new T.Group(),probabilityLayer=new T.Group(),probabilityLabels=new T.Group();const objects=new T.Group(),terrainLayers=[terrain,coarse,relief,decor,objects];objects.name='mapObjects';scene.add(...terrainLayers,marks,links,probabilityLayer);probabilityLayer.add(probabilityLabels);probabilityLayer.visible=false;probabilityLayer.name='probability';
   // SVG strokes retain CSS-pixel widths on Windows WebGL implementations
   // that only support one-pixel GL lines. Existing links ignore depth too.
   const svgNS='http://www.w3.org/2000/svg',relationOverlay=document.createElementNS(svgNS,'svg');
   relationOverlay.classList.add('terrain3d-relations');relationOverlay.setAttribute('aria-hidden','true');stage.insertBefore(relationOverlay,$('terrain3dLabels'));
   let relationPaths=[];
   scene.add(new T.AmbientLight(0xffffff,.85));const sun=new T.DirectionalLight(0xffffff,.65);sun.position.set(-5,15,10);scene.add(sun);
   const textures={},materials=new Set(),geometries=new Set();let terrainCeiling=(topLevel-baseLevel)*H;
   let stopStreaming=()=>{};
   let after=false,disposed=false,frame=0,width=1,heightPx=1,pixelRatio=0,yaw=context.angles?.yaw??Math.PI/4,pitch=context.angles?.pitch??Math.PI/6,zoom=context.viewport?.scale||1;
   const camera=new T.OrthographicCamera(-8,8,8,-8,.1,150),center=data.center;
   const start=context.viewport||{x:initial.x,y:initial.y,level:height(initial,.5,.5)};
   const target=new T.Vector3(start.x-center[0],(start.level-baseLevel)*H,start.y-center[1]),ray=new T.Raycaster();
   const goal={focus:target.clone(),yaw,pitch,zoom},wall=wallOrientation(T,yaw);
   const radiation=root.CrateMapArtwork?.radiationField(context);
   let focusFlight=null,settleLabels=0,motionTime=null,displayOptions=context.probability?.options||{},displayStamp=null;
    let objectAlpha=displayOptions.objects===false?0:displayOptions.objectOpacity??1;
   const fades=new Map();
   const point=(c,u=.5,v=.5,offset=0)=>new T.Vector3(c.x-center[0]+u-.5,(height(c,u,v)-baseLevel)*H+offset,c.y-center[1]+v-.5);
   const material=options=>{const m=new T.MeshBasicMaterial(options);materials.add(m);return m;};
   const geometry=g=>{geometries.add(g);return g;};
   const selectionLines=new Map();
   function cleanupGroup(group){for(const child of [...group.children]){group.remove(child);child.traverse(o=>{if(o.geometry){o.geometry.dispose();geometries.delete(o.geometry);}if(o.material&&!o.material.userData.selectionLine){o.material.dispose();materials.delete(o.material);}});}}
   function dispose(){if(disposed)return;disposed=true;clearTimeout(settleLabels);fades.clear();stopStreaming();if(streaming)root.CrateIdleWork?.setBusy(gestureBusy,false);for(const chunk of chunks.values()){chunk.art?.release();if(chunk.preview!==chunk.art)chunk.preview?.release();}chunks.clear();cancelAnimationFrame(frame);observer?.disconnect();events.abort();canvas.classList.remove('dragging');relationOverlay.remove();for(const g of geometries)g.dispose();for(const m of materials)m.dispose();for(const t of Object.values(textures))t.dispose();renderer.dispose();}
   const gestureBusy=Symbol('3d-camera');
   const events=new AbortController();let observer=null,cutBottom=-.7;
   try{
   function fadeTo(id,from,to,apply,done){
    const active=fades.get(id);
    if(active?.to===to)return;
    fades.delete(id);
    if(from===to){apply(to);done?.();return;}
    fades.set(id,{from,to,apply,done,start:performance.now()});
    apply(from);requestDraw();
   }
   function advanceFades(now){
    if(!fades.size)return;
    for(const [id,f] of fades){
     const t=Math.max(0,Math.min(1,(now-f.start)/fadeDuration));
     f.apply(f.from+(f.to-f.from)*t);
     if(t>=1){fades.delete(id);f.done?.();}
    }
    requestDraw();
   }
    const corners=[[0,0],[1,0],[1,1],[0,1]];
    const textureUV=(u,v,r)=>r?[r[0]+u*r[2],1-r[1]-(1-v)*r[3]]:[u,v];
    function surfaceGeometry(c,offset=0,inset=0,warp=null,rect=c.textureRect){
     const positions=[],uv=[],indices=[],n=c.slope?6:1;
     for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const u=inset+(1-2*inset)*i/n,v=inset+(1-2*inset)*j/n,p=point(c,u,v,offset);if(warp)warp(p,u,v);positions.push(...p.toArray());uv.push(...textureUV(u,1-v,rect));}
     for(let j=0;j<n;j++)for(let i=0;i<n;i++){const a=j*(n+1)+i,b=a+1,d=a+n+1,e=d+1;indices.push(a,d,b,b,d,e);}
     const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);g.computeVertexNormals();return g;
    }
    const surface=(c,mat,...args)=>new T.Mesh(geometry(surfaceGeometry(c,...args)),mat);
    // Append indexed surfaces directly. Two triangles reproduce planar slopes
    // exactly; twisted ramps retain the subdivided bilinear surface.
    function appendSurface(batch,c,offset,inset,rect,color,alpha){
     const h=c.corners,n=h&&h[0]+h[2]!==h[1]+h[3]?6:1,start=batch.positions.length/3;
     for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
      const u=inset+(1-2*inset)*i/n,v=inset+(1-2*inset)*j/n;
      batch.positions.push(c.x-center[0]+u-.5,(height(c,u,v)-baseLevel)*H+offset,c.y-center[1]+v-.5);
      if(batch.uv)batch.uv.push(...textureUV(u,1-v,rect));
      if(color)batch.colors.push(color.r,color.g,color.b,alpha);
     }
     for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const a=start+j*(n+1)+i,b=a+1,d=a+n+1;
      batch.indices.push(a,d,b,b,d,d+1);if(batch.faceCells)batch.faceCells.push(c,c);
     }
    }
    function surfaceBatch(batch){
     const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(batch.positions,3));g.setIndex(batch.indices);
     if(batch.uv)g.setAttribute('uv',new T.Float32BufferAttribute(batch.uv,2));
     if(batch.colors)g.setAttribute('color',new T.Float32BufferAttribute(batch.colors,4));
     g.computeBoundingSphere();return g;
    }
    // The back of a TMP has no authored image. Give connected backs one rock
    // material in world coordinates instead of repeating mirrored sprite tips.
    // Sample a tint once from the map's own rock art (including mod lighting).
    let backRock=null,rockTinted=false;
    function backRockMaterial(source,rect){
     if(!backRock){
      const climate=context.data?.metadata?.theater||data.metadata.theater;
      const tones={SNOW:0x909397,DESERT:0xab8860,LUNAR:0x878393,URBAN:0x98846b,NEWURBAN:0x938377};
      const bitmap=document.createElement('canvas');bitmap.width=bitmap.height=128;
      const ctx=bitmap.getContext('2d'),pixels=ctx.createImageData(128,128);
      function noise(x,y,nx,ny){
       const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
       const hash=(a,b)=>{let n=Math.imul(a%nx+1,374761393)^Math.imul(b%ny+1,668265263);return (Math.imul(n^(n>>>13),1274126177)>>>0)/4294967296;};
       const a=hash(i,j)*(1-u)+hash(i+1,j)*u,b=hash(i,j+1)*(1-u)+hash(i+1,j+1)*u;
       return a*(1-v)+b*v;
      }
      for(let y=0;y<128;y++)for(let x=0;x<128;x++){
       const broad=noise(x*8/128,y*12/128,8,12),grain=noise(x*32/128,y*24/128,32,24);
       const shade=Math.round(196+42*broad+15*grain);
       const i=4*(y*128+x);pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=shade;pixels.data[i+3]=255;
      }
      ctx.putImageData(pixels,0,0);
      const tex=new T.CanvasTexture(bitmap);tex.colorSpace=T.SRGBColorSpace;tex.wrapS=tex.wrapT=T.RepeatWrapping;textures.cliffBack=tex;
      backRock=new T.MeshLambertMaterial({color:tones[climate]||0xa28262,map:tex,side:T.FrontSide,flatShading:true});materials.add(backRock);
     }
     if(!rockTinted&&source){
      const sample=document.createElement('canvas');sample.width=sample.height=8;
      const ctx=sample.getContext('2d'),[x,y,w,h]=rect||[0,0,1,1];
      ctx.drawImage(source,x*source.width,y*source.height,w*source.width,h*source.height,0,0,8,8);
      const rgba=ctx.getImageData(0,0,8,8).data;let r=0,g=0,b=0,n=0;
      for(let i=0;i<rgba.length;i+=4)if(rgba[i+3]>192){r+=rgba[i];g+=rgba[i+1];b+=rgba[i+2];n++;}
      if(n){backRock.color.lerp(new T.Color().setRGB(r/(255*n),g/(255*n),b/(255*n),T.SRGBColorSpace),.5);rockTinted=true;}
     }
     return backRock;
    }
    // Individual atlases and geometry remain local to their patch.
    // Each immutable decoded image needs only one WebGL texture per sampler.
    // Chunk-local IDs (especially Toy atlases) are not global image identities.
    const texturePool=new WeakMap();let poolBytes=0,poolCount=0;
    globalThis.CrateCacheDebug?.watch('3d.textures',texturePool,()=>({entries:poolCount,bytes:poolBytes}));
    function acquireTexture(image,native,anisotropy){
     let variants=texturePool.get(image);
     if(!variants){variants=new Map();texturePool.set(image,variants);}
     let t=variants.get(native);
     if(!t){
      t=new T.Texture(image);t.needsUpdate=true;t.colorSpace=T.SRGBColorSpace;t.magFilter=T.NearestFilter;t.anisotropy=anisotropy;
      if(native){t.minFilter=T.NearestFilter;t.generateMipmaps=false;}
      t.userData.poolBytes=image.width*image.height*(t.generateMipmaps?10:8);t.userData.refs=0;t.userData.native=native;
      poolBytes+=t.userData.poolBytes;poolCount++;variants.set(native,t);
     }
     t.userData.refs++;return t;
    }
    function releaseTexture(t){
     if(t.userData.refs!==undefined){
      if(--t.userData.refs)return;
      texturePool.get(t.image).delete(t.userData.native);poolBytes-=t.userData.poolBytes;poolCount--;
     }
     t.dispose();
    }
    // Keep the few actual terrain shader variants linked for this viewer.
    // Compile against the same lights without traversing the whole live scene.
    const shaderVariants=new Set(),compileLights=new T.Scene(),probeMap=new T.Texture();
    compileLights.add(sun.clone(),new T.AmbientLight(0xffffff,.85));probeMap.colorSpace=T.SRGBColorSpace;
    const gl=renderer.getContext(),parallel=streaming&&gl.getExtension('KHR_parallel_shader_compile');
    function prepareShaders(groups){
     if(!parallel)return;
     const probes=new T.Group();
     for(const group of groups)for(const mesh of group.children){
      const m=mesh.material;
      for(const transparent of m.transparent?[true]:[true,false]){
       const id=[m.type,!!m.map,m.side,m.alphaTest>0,m.vertexColors,mesh.geometry?.attributes.color?.itemSize,
        m.flatShading,m.blending,m.forceSinglePass,transparent,m.customProgramCacheKey()].join('/');
       if(shaderVariants.has(id))continue;
       const probe=m.clone();probe.map=m.map?probeMap:null;probe.transparent=transparent;
       probe.onBeforeCompile=m.onBeforeCompile;probe.customProgramCacheKey=m.customProgramCacheKey;
       materials.add(probe);shaderVariants.add(id);
       const obj=mesh.isSprite?new T.Sprite(probe):new T.Mesh(mesh.geometry,probe);probes.add(obj);
      }
     }
     if(!probes.children.length)return;
     const first=renderer.info.programs.length;
     renderer.compile(probes,camera,compileLights);
     const pending=renderer.info.programs.slice(first);
     if(!pending.length)return;
     return new Promise(done=>{
      function poll(){
       if(disposed||gl.isContextLost()||pending.every(p=>gl.getProgramParameter(p.program,parallel.COMPLETION_STATUS_KHR)))done();
       else setTimeout(poll,8);
      }
      poll();
     });
    }
    const voxelMeshes=new Map();
    let voxelBytes=0;
    function addArtwork(data,images,cells){
     const terrain=new T.Group(),coarse=new T.Group(),relief=new T.Group(),decor=new T.Group(),pickables=[];
     const unitArt=new T.Group(),spriteRows=new Map(),unitMaterials=new Set();
     const modelRefs=new Map();
     let patchAlpha=0,underlay=null,voxelMaterial;
     const groups=[terrain,coarse,relief,decor,unitArt],textures={},materials=new Set(),geometries=new Set();
     const material=options=>{const m=new T.MeshBasicMaterial(options);materials.add(m);return m;};
     const geometry=g=>{geometries.add(g);return g;};
     const surface=(c,mat,...args)=>new T.Mesh(geometry(surfaceGeometry(c,...args)),mat);
     const neighbors=new Map(data.cells.map(c=>[key(c),c]));
     function release(){
      for(const [id,item] of modelRefs)if(--item.refs===0){item.geometry?.dispose();voxelBytes-=item.bytes;voxelMeshes.delete(id);}
      modelRefs.clear();fades.delete(terrain);underlay?.hide();underlay=null;for(const group of groups)group.removeFromParent();for(const g of geometries)g.dispose();for(const m of materials)m.dispose();for(const t of Object.values(textures))releaseTexture(t);}
     try{
      const anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
      for(const [id,image] of images){
       textures[id]=acquireTexture(image,!!data.originalArt,anisotropy);
      }
      // The native provider returns one 64px top texture per TMP. Packing the
      // visible tops lets neighboring grass/shore variants share a draw call.
      const groundRects=new Map();
      const groundIds=[...new Set(cells.map(c=>c.texture).filter(id=>id&&/^[0-9a-f]{16}$/.test(id)))];
      if(streaming&&groundIds.length>1&&groundIds.every(id=>textures[id]?.image.width===64&&textures[id].image.height===64)){
       const pitch=66,cols=Math.ceil(Math.sqrt(groundIds.length)),atlas=document.createElement('canvas');
       atlas.width=pitch*cols;atlas.height=pitch*Math.ceil(groundIds.length/cols);
       const ctx=atlas.getContext('2d');
       groundIds.forEach((id,i)=>{
        const x=i%cols*pitch+1,y=Math.floor(i/cols)*pitch+1,img=textures[id].image;
        ctx.drawImage(img,x,y);ctx.drawImage(img,0,0,64,1,x,y-1,64,1);ctx.drawImage(img,0,63,64,1,x,y+64,64,1);
        ctx.drawImage(img,0,0,1,64,x-1,y,1,64);ctx.drawImage(img,63,0,1,64,x+64,y,1,64);
        groundRects.set(id,[x/atlas.width,y/atlas.height,64/atlas.width,64/atlas.height]);
       });
       const tex=new T.CanvasTexture(atlas);tex.colorSpace=T.SRGBColorSpace;tex.magFilter=T.NearestFilter;tex.minFilter=T.LinearFilter;tex.generateMipmaps=false;textures.groundAtlas=tex;
      }
      const steps=[[0,-1],[1,0],[0,1],[-1,0]];
      const tops=new Map(),cliffBatches=new Map(),topMats=new Map(),wallMats=new Map(),decorMats=new Map();
      function groundSurface(group,key,mat,c,offset,rect){
       let batch=tops.get(key);
       if(!batch){batch={group,mat,positions:[],indices:[],uv:[],faceCells:[]};tops.set(key,batch);}
       appendSurface(batch,c,offset,0,rect);
      }
      const decorMaterial=d=>{
       const id=(d.bridge?'deck:':'decal:')+d.texture;
       if(!decorMats.has(id))decorMats.set(id,material({map:textures[d.texture],transparent:true,alphaTest:.05,depthWrite:!!d.bridge,side:T.DoubleSide,forceSinglePass:true}));
       return decorMats.get(id);
      };
      const imageMap=new Map(images);
      function addVoxel(c,d){
       const model=d.voxel,id=JSON.stringify(model);
       let item=modelRefs.get(id);
       if(!item){
        item=voxelMeshes.get(id);
        if(!item){
         const g=voxelGeometry(T,model,imageMap);
         const bytes=g?2*(g.index.array.byteLength+Object.values(g.attributes).reduce((n,a)=>n+a.array.byteLength,0)):0;
         item={geometry:g,refs:0,bytes};voxelBytes+=bytes;voxelMeshes.set(id,item);
        }
        item.refs++;modelRefs.set(id,item);
       }
       if(!item.geometry)return false;
       voxelMaterial||=material({vertexColors:true,transparent:true,depthWrite:true});
       unitMaterials.add(voxelMaterial);
       const mesh=new T.Mesh(item.geometry,voxelMaterial);mesh.name=d.name||'';mesh.userData.voxel=true;
       mesh.position.copy(point(c));mesh.position.x+=(d.anchor?.u??.5)-.5;mesh.position.z+=(d.anchor?.v??.5)-.5;
       if(d.anchor){
        // Use the lift of the native VXL frame, including its integer rounding on ramps.
        const s=model.slope||0,lift=s>=13&&s<=16?15:s>=1&&s<=4||s>=9&&s<=12||s>=17&&s<=20?7:0;
        mesh.position.y=(d.anchor.level-baseLevel+lift/15)*H;
       }
       unitArt.add(mesh);return true;
      }
      const shadowBatches=new Map();
      function addVoxelShadow(c,d){
       const mask=d.shadow,anchor=d.anchor,level=anchor.level;
       if(!textures[mask.texture])return;
       const left=mask.left+30*(anchor.u-anchor.v),top=mask.top+15*(anchor.u+anchor.v-1);
       const right=left+mask.width,bottom=top+mask.height;
       const batchKey=mask.texture;
       let batch=shadowBatches.get(batchKey);
       if(!batch){
        batch={positions:[],indices:[],uv:[],mask};
        shadowBatches.set(batchKey,batch);
       }
       const minX=Math.floor(left/60+top/30-.5),maxX=Math.ceil(right/60+bottom/30+1.5);
       const minY=Math.floor(-right/60+top/30-.5),maxY=Math.ceil(-left/60+bottom/30+1.5);
       const grid=context.lookup||neighbors;
       for(let dx=minX;dx<=maxX;dx++){
        for(let dy=minY;dy<=maxY;dy++){
         const receiver=grid.get(key({x:c.x+dx,y:c.y+dy}));if(!receiver)continue;
         const deck=receiver.bridge?.kind==='high'&&receiver.bridge.deckLevel===level;
         if(!deck&&receiver.level!==level)continue;
         const surface=deck?{...receiver,level,slope:0,corners:[0,0,0,0]}:receiver;
         const h=surface.corners||root.CrateRegionAuto?.ramps[surface.slope];
         const cornersY=corners.map(([u,v],i)=>15*(dx+dy+u+v-1-(h?.[i]||0)));
         if(30*(dx-dy+1)<=left||30*(dx-dy-1)>=right||Math.max(...cornersY)<=top||Math.min(...cornersY)>=bottom)continue;
         const first=batch.positions.length/3;
         appendSurface(batch,{...surface,corners:h},deck ? .018 : 0,0);
         for(let i=first;i<batch.positions.length/3;i++){
          const gx=batch.positions[i*3]+center[0]-c.x,gy=batch.positions[i*3+2]+center[1]-c.y;
          const rise=(batch.positions[i*3+1]-(deck ? .018 : 0))/H+baseLevel-level;
          batch.uv[2*i]=(30*(gx-gy)-left)/mask.width;
          batch.uv[2*i+1]=1-(15*(gx+gy-rise)-top)/mask.height;
         }
        }
       }
      }
      let railMaterial;
      function addRails(c,d){
       if(!d.rails?.length)return;
       railMaterial||=material({color:0xcad4ca});
       const surface=decorationSurface(c,d);
       const bar=(a,b,width,height)=>{const g=geometry(new T.BoxGeometry(Math.abs(b.x-a.x)+width,height,Math.abs(b.z-a.z)+width)),mesh=new T.Mesh(g,railMaterial);mesh.position.copy(a).add(b).multiplyScalar(.5);decor.add(mesh);};
       for(const edge of d.rails){const a=point(surface,...corners[edge],.2),b=point(surface,...corners[(edge+1)%4],.2);bar(a,b,.035,.045);
        for(const t of [.1,.9]){const p=a.clone().lerp(b,t);p.y-=.09;bar(p,p,.035,.18);}
       }
      }
      const radiationBatch={positions:[],indices:[],colors:[]};
      for(const c of cells){
       const field=radiation?.get(context.lookup.get(key(c)));
       if(field){
        // The 2D hard-light field uses channels above 50% grey. In sRGB
        // this is screen blending with source intensity field/(1+field).
        const rgb=field.map(v=>Math.max(0,v)/(1+Math.max(0,v)));
        appendSurface(radiationBatch,c,.007,0,null,new T.Color().setRGB(...rgb,T.SRGBColorSpace),1);
       }
       const atlasRect=groundRects.get(c.texture),topId=atlasRect?'groundAtlas':c.texture;
       if(!topMats.has(topId))topMats.set(topId,material({map:textures[topId]||null,color:topId?0xffffff:0x7c8990,alphaTest:data.originalArt?.05:0,side:T.DoubleSide,forceSinglePass:true}));
       groundSurface(terrain,topId,topMats.get(topId),c,0,atlasRect||c.textureRect);
       for(let edge=0;edge<4;edge++){
        const [dx,dy]=steps[edge],n=neighbors.get(`${c.x+dx},${c.y+dy}`),a=corners[edge],b=corners[(edge+1)%4];
        if(n&&n.level===c.level&&!n.slope&&!c.slope&&!n.corners?.some(Boolean)&&!c.corners?.some(Boolean))continue;
        const pa=point(c,...a),pb=point(c,...b),na=n?point(n,a[0]-dx,a[1]-dy):new T.Vector3(pa.x,cutBottom,pa.z),nb=n?point(n,b[0]-dx,b[1]-dy):new T.Vector3(pb.x,cutBottom,pb.z);
        if(pa.y<=na.y&&pb.y<=nb.y)continue;
        const gameFacing=!!n&&(edge===1||edge===2),face=gameFacing&&c.walls?.[edge];
        // Only the game-facing sides have a painted projection. Use the
        // climate's actual rock texture on the other sides, with world lighting.
        const id=n?(face||c.wallFillTexture||c.wallTexture||n.wallTexture):null;
        const rect=face?c.wallsRect?.[edge]:c.wallFillTexture?null:c.wallTexture?c.wallTextureRect:n?.wallTextureRect;
        const unpainted=!!n&&!face;
        const matKey=unpainted?'rock-back':(id||'')+':'+(n?'front':'cut');
        if(unpainted){
         const shared=backRockMaterial(textures[id]?.image,rect);
         if(!wallMats.has(matKey)){
          const m=shared.clone();m.color=shared.color;materials.add(m);wallMats.set(matKey,m);
         }
        }
        else if(!wallMats.has(matKey)){
         const options={map:textures[id]||null,color:id?0xffffff:n?0x776f62:0x293945,side:T.FrontSide};
         const m=gameFacing&&id?new T.MeshBasicMaterial(options):new T.MeshLambertMaterial(options);materials.add(m);wallMats.set(matKey,m);
        }
        const addFace=(group,faceted)=>{
         const face=cliffFace(pa,pb,na,nb,dx,dy,faceted,rect);
         if(unpainted)for(let i=0;i<face.positions.length/3;i++){
          const j=3*i;face.uv[2*i]=(face.positions[j]+center[0]+face.positions[j+2]+center[1])/5;
          face.uv[2*i+1]=(face.positions[j+1]+baseLevel*H)/5;
         }
         // Faces have independent vertices, so batching preserves hard seams
         // and per-triangle picking without constructing intermediate meshes.
         const mat=wallMats.get(matKey),id=group.id+'/'+mat.id;
         let batch=cliffBatches.get(id);
         if(!batch){batch={group,mat,positions:[],uv:[],indices:[],faceCells:[]};cliffBatches.set(id,batch);}
         const base=batch.positions.length/3;
         batch.positions.push(...face.positions);batch.uv.push(...face.uv);
         for(const i of face.indices)batch.indices.push(base+i);
         for(let i=0;i<face.indices.length;i+=3)batch.faceCells.push(c);
        };
        if(n){addFace(coarse,false);addFace(relief,true);}else addFace(terrain,false);
       }
       for(const d of c.decorations){
        const voxelDrawn=d.voxel&&addVoxel(c,d);
        if(d.shadow)addVoxelShadow(c,d);
        if(voxelDrawn)continue;
        if(d.flat){
         // Fold art beyond the deck's lateral edge down its side instead of
         // stretching the fascia flat over the water. Move along the original
         // camera ray so its game-view projection and texture anchor stay fixed.
         const warp=d.bridge==='high'&&d.span?(p,u,v)=>{const delta=bridgeFold(c,d,u,v);p.x+=delta;p.z+=delta;p.y+=2*delta*H;}:null;
         const mesh=surface(decorationSurface(c,d),decorMaterial(d),d.bridge ? .018 : .012,0,warp,d.textureRect);
         decor.add(mesh);
         if(d.bridge==='high'){mesh.userData.cell=c;pickables.push(mesh);}
         addRails(c,d);
        }
        else {
         const id=(d.wallStrip?'wall:':d.object?'object:':'sprite:')+d.texture;
         if(!decorMats.has(id)){const m=groundedSpriteMaterial(T,textures[d.texture],d.wallStrip?wall:null);materials.add(m);decorMats.set(id,m);}
         const sprite=new T.Sprite(decorMats.get(id)),{u,v,cx,cy:pivot}=billboardPlacement(d);
         sprite.position.copy(point(c));
         sprite.position.x+=u-.5;sprite.position.z+=v-.5;
         // Native scenery is drawn at the saved cell level, including on ramps.
         sprite.position.y=((d.anchor?.level??c.level)-baseLevel)*H;
         sprite.scale.set(d.width/gamePixelsPerUnit,d.height/gamePixelsPerUnit,1);
         sprite.center.set(cx,pivot);
         if(pivot>0&&pivot<1){
          if(!spriteRows.has(pivot))spriteRows.set(pivot,geometry(groundedSpriteGeometry(T,pivot)));
          sprite.geometry=spriteRows.get(pivot);
         }
         if(d.object)unitMaterials.add(sprite.material);
         sprite.name=d.name||'';(d.object?unitArt:decor).add(sprite);
        }
       }
      }
      for(const batch of shadowBatches.values()){
       if(!batch.indices.length)continue;
       const mat=material({map:textures[batch.mask.texture],color:0x000000,transparent:true,depthWrite:false,alphaTest:.001,
        polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,
        stencilWrite:true,stencilRef:1,stencilFunc:T.NotEqualStencilFunc,stencilZPass:T.ReplaceStencilOp});
       mat.userData.objectShadow=true;unitMaterials.add(mat);
       const meshGeometry=geometry(surfaceBatch(batch));
       unitArt.add(new T.Mesh(meshGeometry,mat));
      }
      if(radiationBatch.indices.length){
       const blend=material({vertexColors:true,transparent:true,side:T.DoubleSide,depthWrite:false,
        blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneMinusSrcColorFactor});
       const mesh=new T.Mesh(geometry(surfaceBatch(radiationBatch)),blend);
       mesh.renderOrder=drawOrder.radiation;terrain.add(mesh);
      }
      for(const batch of cliffBatches.values()){
       const g=geometry(surfaceBatch(batch));g.computeVertexNormals();
       const mesh=new T.Mesh(g,batch.mat);mesh.userData.faceCells=batch.faceCells;
       batch.group.add(mesh);pickables.push(mesh);
      }
      for(const batch of tops.values()){
       const mesh=new T.Mesh(geometry(surfaceBatch(batch)),batch.mat);
       mesh.userData.faceCells=batch.faceCells;batch.group.add(mesh);pickables.push(mesh);
      }
      // All patch-local meshes below have translation-only transforms. Merge
      // within each visibility/material group without expanding indexed cliffs.
      if(streaming||data.simplified||data.batchStatic){
       const oldPickables=new Set(pickables),removed=new Set(),retired=new Set();
       for(const group of groups){
        const batches=new Map();
        for(const mesh of group.children){
         if(!mesh.isMesh||mesh.userData.voxel||mesh.userData.faceCells)continue;
         const id=mesh.material.uuid+':'+oldPickables.has(mesh);
         if(!batches.has(id))batches.set(id,[]);batches.get(id).push(mesh);
        }
        for(const meshes of batches.values()){
         if(meshes.length<2)continue;
         const positions=[],normals=[],uv=[],indices=[],faceCells=[];
         for(const mesh of meshes){
          const g=mesh.geometry,{position,normal,uv:tex}=g.attributes,base=positions.length/3;
          const offset=mesh.position;
          for(let v=0;v<position.count;v++){
           positions.push(position.getX(v)+offset.x,position.getY(v)+offset.y,position.getZ(v)+offset.z);
           normals.push(normal.getX(v),normal.getY(v),normal.getZ(v));uv.push(tex.getX(v),tex.getY(v));
          }
          const count=g.index?.count??position.count;
          for(let j=0;j<count;j++)indices.push(base+(g.index?g.index.getX(j):j));
          if(oldPickables.has(mesh))for(let j=0;j<count;j+=3)faceCells.push(mesh.userData.cell);
          group.remove(mesh);removed.add(mesh);retired.add(g);
         }
         const g=geometry(new T.BufferGeometry());
         g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
         g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);g.computeBoundingSphere();
         const mesh=new T.Mesh(g,meshes[0].material);group.add(mesh);
         if(faceCells.length){mesh.userData.faceCells=faceCells;pickables.push(mesh);}
        }
       }
       for(const group of groups)for(const mesh of group.children)retired.delete(mesh.geometry);
       for(const g of retired){g.dispose();geometries.delete(g);}
       for(let i=pickables.length-1;i>=0;i--)if(removed.has(pickables[i]))pickables.splice(i,1);
      }
      // Assign after batching so merged and unmerged geometry sort identically.
      for(const group of [terrain,coarse,relief])for(const mesh of group.children){
       if(mesh.renderOrder===0)mesh.renderOrder=drawOrder.terrain;
      }
      for(const mesh of decor.children)mesh.renderOrder=mesh.isSprite?drawOrder.sprite:drawOrder.decal;
      for(const mesh of unitArt.children)mesh.renderOrder=mesh.material.userData.objectShadow?drawOrder.decal+.5:drawOrder.sprite;
      const original=new Map([...materials].map(m=>[m,{opacity:m.opacity,transparent:m.transparent}]));
      function shadeUnits(){
       for(const m of unitMaterials)m.opacity=patchAlpha*objectAlpha;
      }
      unitArt.userData.shade=shadeUnits;
      function applyAlpha(value){
       patchAlpha=value;
       for(const [m,state] of original){
        m.opacity=state.opacity*value;
        m.transparent=value<1||state.transparent;
       }
       shadeUnits();
      }
      function show(visible,makeUnderlay){
       // Re-entering a cached patch can reverse an unfinished fade or start
       // from zero. Keep one opaque map preview until its detail is opaque.
       if(visible&&patchAlpha<1&&!underlay)underlay=makeUnderlay?.();
       if(visible)groups.forEach((group,i)=>{if(!group.parent&&group.children.length)terrainLayers[i].add(group);});
       fadeTo(terrain,patchAlpha,visible?1:0,applyAlpha,()=>{
        underlay?.hide();underlay=null;
        if(!visible)groups.forEach(group=>group.removeFromParent());
       });
      }
      // Inputs packed into an atlas no longer need individual GPU textures.
      const usedMaps=new Set([...materials].map(m=>m.map));
      for(const [id,t] of Object.entries(textures))if(!usedMaps.has(t)){releaseTexture(t);delete textures[id];}
      // Count both the buffer kept by Three and its GPU copy, plus texture
      // backing and mipmaps. Charge only to the offscreen LRU when detached.
      let bytes=2048+cells.length*512;
      for(const g of geometries){
       for(const attribute of Object.values(g.attributes))bytes+=2*attribute.array.byteLength;
       if(g.index)bytes+=2*g.index.array.byteLength;
      }
      for(const t of Object.values(textures))if(t.userData.refs===undefined)bytes+=t.image.width*t.image.height*(t.generateMipmaps?10:8);
      return {pickables,release,show,bytes,ready:prepareShaders(groups),get entering(){return patchAlpha<1;},missing:data.metadata.missing||[]};
     }catch(error){release();throw error;}
    }
    let syncViewport=()=>{};
    if(streaming)syncViewport=streamTerrain();
    else {const art=addArtwork(data,images,cells);art.show(true);chunks.set('fixed',{art});}
    function streamTerrain(){
     const tiles=new Map(),recent=new Map(),affected=new Map(),frustum=new T.Frustum(),projection=new T.Matrix4();
     const neighbors=[[0,-1],[1,0],[0,1],[-1,0]];
     const enabled=data.metadata.predictionEnabled;
     for(const c of context.data.cells){
      for(const [x,y] of c.higher||[]){
       const id=x+','+y;if(!affected.has(id))affected.set(id,[]);affected.get(id).push([c.x,c.y,c.level]);
      }
      const id=chunkKey(c);let tile=tiles.get(id);
      if(!tile){tile={id,source:[],box:new T.Box3()};tiles.set(id,tile);}
      tile.source.push(c);
      tile.box.expandByPoint(new T.Vector3(c.x-center[0],(c.level-baseLevel)*H,c.y-center[1]));
      bounds[0]=Math.min(bounds[0],c.x);bounds[1]=Math.min(bounds[1],c.y);
      bounds[2]=Math.max(bounds[2],c.x);bounds[3]=Math.max(bounds[3],c.y);
      terrainCeiling=Math.max(terrainCeiling,(c.level+2-baseLevel)*H);cutBottom=Math.min(cutBottom,(c.level-baseLevel)*H-.7);
     }
     // Include sloping tops, high bridge decks and billboards in the view test.
     for(const tile of tiles.values()){
      tile.mid=tile.box.getCenter(new T.Vector3());
      tile.box.min.add(new T.Vector3(-.5,-.7,-.5));tile.box.max.add(new T.Vector3(.5,4,.5));
      if(tile.source.some(c=>neighbors.some(([dx,dy])=>!context.lookup.has((c.x+dx)+','+(c.y+dy)))))tile.box.min.y=cutBottom;
     }
     const initialFocus=target.clone();
     const image=groundPreview?.(),rendering=context.data.rendering;
     if(image){
      const texture=new T.CanvasTexture(image);
      texture.colorSpace=T.SRGBColorSpace;texture.generateMipmaps=false;texture.minFilter=T.LinearFilter;
      textures.groundPreview=texture;
     }
     const previewMaterial=material({map:textures.groundPreview||null,vertexColors:!image,side:T.DoubleSide,alphaTest:image ? .01 : 0,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
     const landColors=[0x74805c,0x91897b,0x426880,0x716e66,0x81786f,0xad994e,0xb6a37b,0x827d65,0xa3bac0,0x776e63,0x68615a].map(v=>new T.Color(v));
     // A cut face has no pixels in the overhead map image. Give it the same
     // shape, colour and lighting as the matching detailed terrain edge.
     const cutMaterial=new T.MeshLambertMaterial({color:0x293945,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
     materials.add(cutMaterial);
     function preview(tiles){
      const positions=[],colors=[],uv=[],faceCells=[],cuts={positions:[],indices:[],faceCells:[]};
      function quad(vertices,cell,color){
       for(const i of [0,3,1,1,3,2]){
        const p=vertices[i];positions.push(p.x,p.y,p.z);
        if(image){
         const x=center[0]+p.x,y=center[1]+p.z,level=baseLevel+p.y/H;
         uv.push((rendering.origin[0]+30*(x-y))/rendering.width,
          1-(rendering.origin[1]+15*(x+y-level))/rendering.height);
        }else colors.push(color.r,color.g,color.b);
       }
       faceCells.push(cell,cell);
      }
      for(const c of tiles){
       const color=landColors[c.rawLand??c.land]||landColors[0];
       const vertices=corners.map(([u,v])=>point(c,u,v));
       quad(vertices,c,color);
       // Preview the exposed cliff face as well as its top, using the same
       // native projection on both. All chunks sample one map-wide texture.
       for(let edge=0;edge<4;edge++){
        const next=(edge+1)%4,[dx,dy]=neighbors[edge];
        const n=context.lookup.get((c.x+dx)+','+(c.y+dy));
        if(!n){
         const a=vertices[edge],b=vertices[next],start=cuts.positions.length/3;
         cuts.positions.push(a.x,a.y,a.z,b.x,b.y,b.z,b.x,cutBottom,b.z,a.x,cutBottom,a.z);
         cuts.indices.push(start,start+1,start+2,start,start+2,start+3);cuts.faceCells.push(c,c);
         continue;
        }
        const lower=i=>{const [u,v]=corners[i],p=vertices[i].clone();
         p.y=Math.min(p.y,(height(n,u-dx,v-dy)-baseLevel)*H);return p;};
        const a=lower(edge),b=lower(next);
        if(a.y<vertices[edge].y||b.y<vertices[next].y)quad([vertices[edge],vertices[next],b,a],c,color);
       }
      }
      const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
      if(image)g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
      else g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
      const mesh=new T.Mesh(g,previewMaterial);mesh.renderOrder=drawOrder.preview;mesh.userData.faceCells=faceCells;terrain.add(mesh);
      const pickables=[mesh];
      if(cuts.indices.length){
       const cutGeometry=surfaceBatch(cuts);cutGeometry.computeVertexNormals();
       const cut=new T.Mesh(cutGeometry,cutMaterial);cut.renderOrder=drawOrder.preview;
       cut.userData.faceCells=cuts.faceCells;terrain.add(cut);pickables.push(cut);
      }
      let bytes=0;
      for(const part of pickables){
       for(const attr of Object.values(part.geometry.attributes))bytes+=2*attr.array.byteLength;
       bytes+=2*(part.geometry.index?.array.byteLength||0);
      }
      return {pickables,bytes,show(){for(const part of pickables)terrain.add(part);},
       hide(){for(const part of pickables)part.removeFromParent();},
       release(){for(const part of pickables){part.removeFromParent();part.geometry.dispose();}}};
     }
     let recentBytes=0,visibleBytes=0;
     globalThis.CrateCacheDebug?.watch('3d.recent',recent,()=>({entries:recent.size,bytes:recentBytes}));
     let queue=[],work=[],cursor=0,complete=0,pending=null,timer=0,stamp='',changed=false;
     globalThis.CrateCacheDebug?.watch('3d.visible',chunks,()=>({entries:disposed?0:complete,bytes:disposed?0:visibleBytes}));
     lookup.clear();for(const category of Object.keys(riskCounts))riskCounts[category]=0;
     function indexCells(list,add){
      for(const c of list){
       if(add)lookup.set(key(c),c);else lookup.delete(key(c));
       const category=riskCategory(c);if(category)riskCounts[category]+=add?1:-1;
      }
     }
     function restoreCells(){
      const warnings=new Set();
      for(const tile of chunks.values())for(const warning of tile.art.missing||[])warnings.add(warning);
      if(selected)selected=lookup.get(key(selected))||selected;
      data.metadata.missing=[...warnings];
      visibleRevision++;update();
     }
     const store=cached;
     store.attachMemory('scene',{share:.25,total:()=>recentBytes+visibleBytes+voxelBytes+poolBytes+(image?image.width*image.height*8:0),size:()=>recentBytes,drop(){
      const [id,tile]=recent.entries().next().value;
      globalThis.CrateCacheDebug?.evict('3d.recent',tile.art.bytes);recentBytes-=tile.art.bytes;recent.delete(id);discard(tile);
     }});
     let ringKey='';
     function warmRing(){
      const neighbors=new Set();
      for(const tile of queue){
       const x=Math.floor(tile.source[0].x/root.CrateTerrain3DCache.width),y=Math.floor(tile.source[0].y/root.CrateTerrain3DCache.width);
       for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
        const id=(x+dx)+','+(y+dy);if(!chunks.has(id)&&tiles.has(id))neighbors.add(tiles.get(id));
       }
      }
      return [...neighbors].sort((a,b)=>a.mid.distanceToSquared(target)-b.mid.distanceToSquared(target));
     }
     function nextTile(){
      while(cursor<work.length&&(work[cursor].detailed||work[cursor].failed))cursor++;
      return work[cursor];
     }
     // Overlap the next visible native request with presentation of this
     // patch. Keep a single lookahead, including for an uncachable large tile.
     let ahead=null;
     async function next(){
      timer=0;if(disposed||!isOpen()||pending)return;
      let tile=nextTile();
      let started;
      while(tile){
       pending=tile;
       try{
        const reading=ahead?.tile===tile?ahead.ready:store.read(tile);
        if(ahead?.tile===tile)ahead=null;
        const {patch,owned,images:decoded}=await reading;
        if(disposed||!isOpen()||chunks.get(tile.id)!==tile)break;
        started??=performance.now();
        const artwork=addArtwork(patch,decoded,owned);
        if(artwork.ready){
         await artwork.ready;
         if(disposed||!isOpen()||chunks.get(tile.id)!==tile){artwork.release();break;}
        }
        const differs=(a,b)=>a.length!==b.length||a.some((v,i)=>v.some((n,j)=>n!==b[i][j]));
        // Exact artwork usually adds no new analytical information. Keep the
        // existing probability labels and risk geometry in that common case.
        for(const c of owned){
         const old=lookup.get(key(c));
         if(!old||old.level!==c.level||old.slope!==c.slope||old.land!==c.land||old.canPlace!==c.canPlace||
            riskCategory(old)!==riskCategory(c)||differs(old.higher,c.higher)||differs(old.affected,c.affected)){tile.revision=(tile.revision||0)+1;changed=true;break;}
        }
        if(artwork.missing.length)changed=true;
        indexCells(tile.cells,false);indexCells(owned,true);
        // Picking now uses the detailed mesh. The reusable underlay only
        // needs its GPU buffers, not references to the former preview cells.
        for(const mesh of tile.preview.pickables)delete mesh.userData.faceCells;
        artwork.bytes+=tile.preview.bytes;artwork.show(true,()=>tile.preview);tile.art=artwork;tile.cells=owned;tile.detailed=true;complete++;visibleBytes+=artwork.bytes;
       }catch(error){
        if(!disposed&&chunks.get(tile.id)===tile&&error.name!=='AbortError'){tile.failed=true;tile.error=error.message;}
        break;
       }finally{pending=null;}
       tile=nextTile();
       if(!tile||motionTime!==null||pointers.size||!(store.has(tile.id)||store.buffered(tile.id))||performance.now()-started>=5)break;
      }
      if(!disposed){
       if(ahead&&!chunks.has(ahead.tile.id))ahead=null;
       if(tile&&!tile.failed&&!tile.detailed&&chunks.has(tile.id)&&!ahead&&!pointers.size&&motionTime===null&&loadPatch===fetchPatch&&!store.has(tile.id)){
        store.prefetch(work.slice(cursor,cursor+16));
        const ready=store.read(tile);ready.catch(()=>{});ahead={tile,ready};
       }
       requestDraw();
      }
     }
     function discard(tile){
      tile.art.release();if(tile.preview!==tile.art)tile.preview?.release();tile.preview=null;tile.art=null;tile.cells=null;tile.detailed=false;tile.failed=false;tile.error='';
     }
     stopStreaming=()=>{clearTimeout(timer);store.attachMemory('scene',null);store.attachMemory('labels',null);store.warm(null);for(const tile of recent.values())discard(tile);recent.clear();recentBytes=0;};
     function sync(){
      const state=[width,heightPx,yaw,pitch,zoom,target.x,target.y,target.z,data.radius].join('/');
      if(backdrop&&!backdrop.hidden){
       if(yaw!==Math.PI/4||pitch!==Math.PI/6||zoom!==start.scale||target.distanceToSquared(initialFocus)>1e-12)clearBackdrop();
       else if(backdrop.width!==Math.round(width*pixelRatio)||backdrop.height!==Math.round(heightPx*pixelRatio))showBackdrop(start);
      }
      if(state!==stamp){
       stamp=state;projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);frustum.setFromProjectionMatrix(projection);
       const visible=[...tiles.values()].filter(t=>frustum.intersectsBox(t.box)).sort((a,b)=>a.mid.distanceToSquared(target)-b.mid.distanceToSquared(target));
       const wanted=new Set(visible);
       for(const [id,tile] of chunks)if(!wanted.has(tile)){
        indexCells(tile.cells,false);
        if(tile.detailed){tile.art.show(false);recent.set(id,tile);recentBytes+=tile.art.bytes;visibleBytes-=tile.art.bytes;}else discard(tile);
        chunks.delete(id);changed=true;
       }
       for(const tile of visible)if(!chunks.has(tile.id)){
        if(recent.delete(tile.id)){recentBytes-=tile.art.bytes;visibleBytes+=tile.art.bytes;tile.art.show(true,()=>{tile.preview.show();return tile.preview;});}
        else{
         tile.cells=tile.source.map(c=>({...previewCell(c,enabled),affected:affected.get(key(c))||[]}));
         tile.preview=tile.art=preview(tile.cells);
        }
        indexCells(tile.cells,true);chunks.set(tile.id,tile);changed=true;
       }
       store.trim();
       queue=visible;
       const warm=[],cold=[];
       for(const t of visible)if(!t.detailed&&!t.failed)(store.has(t.id)?warm:cold).push(t);
       work=warm.concat(cold);cursor=0;complete=visible.filter(t=>t.detailed).length;
       const nextKey='ring:'+visible.map(t=>t.id).sort().join(';');
       if(nextKey!==ringKey){ringKey=nextKey;store.warm(null);}
      }
      if(changed){changed=false;restoreCells();}
      if(complete===queue.length&&!queue.some(tile=>tile.art?.entering))clearBackdrop();
      previewMaterial.visible=!backdrop||backdrop.hidden;
      if(stage.dataset.visibleChunks!==String(queue.length))stage.dataset.visibleChunks=queue.length;
      if(stage.dataset.readyChunks!==String(complete))stage.dataset.readyChunks=complete;
      const error=queue.find(t=>t.failed),errorNode=$('terrain3dError'),message=error?.error||'';
      if(errorNode.textContent!==message)errorNode.textContent=message;
      const status=$('terrain3dSource'),hide=complete===queue.length||!!error;
      if(status.hidden!==hide)status.hidden=hide;
      const progress=hide?'':_t`正在加载视野内的地形细节 · ${complete} / ${queue.length}`;
      plainText(status,progress);
      if(queue.length&&complete===queue.length&&!pointers.size&&motionTime===null)store.warm(ringKey,warmRing,id=>chunks.has(id)||recent.has(id));
      if(!context.artPending&&!timer&&!pending&&nextTile())timer=setTimeout(next,0);
     }
     return sync;
    }
    let visibleRevision=0,fieldRevision=-1,probabilityDisplay=null,probabilityStamp='',labelStamp='';
    const staticTile={cells},staticTiles=new Map([['demo',staticTile]]);
    const visibleTiles=streaming?chunks:staticTiles,fields=new Map(),labelMaterials=new Map();
    let labelBytes=0; // Measured canvas sizes and matching GPU textures.
    globalThis.CrateCacheDebug?.watch('3d.labels',labelMaterials,()=>({entries:disposed?0:labelMaterials.size,bytes:disposed?0:labelBytes}));
    if(streaming)cached.attachMemory('labels',{share:.04,total:()=>labelBytes,
     size:()=>labelMaterials.size>probabilityLabels.children.length?labelBytes:0,drop(){
      const live=new Set(probabilityLabels.children.map(sprite=>sprite.material.map));
      for(const [id,m] of labelMaterials)if(!live.has(m.map)){
       const bytes=m.map.image.width*m.map.image.height*8;labelBytes-=bytes;
       globalThis.CrateCacheDebug?.evict('3d.labels',bytes);labelMaterials.delete(id);
       m.map.dispose();delete textures['probability:'+id];m.dispose();materials.delete(m);break;
      }
     }});
    const fillMaterial=material({vertexColors:true,transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true});
    function removePart(part){
     if(part.mesh){part.mesh.removeFromParent();part.mesh.geometry.dispose();geometries.delete(part.mesh.geometry);}
    }
    function probabilityContext(){return getContext()?.probability||context.probability;}
    function buildProbability(probability){
     if(!hasProbability||probabilityMode==='off')return false;
     if(probabilityMode==='buff')probability.buff?.refresh();
     const o=probability.options,stamp=JSON.stringify([probabilityMode,probabilityMode==='buff'?probability.buff?.status.revision:probabilityMode==='units'?probability.units?.status.completed:null,probabilityMode==='buff'?probability.buff?.maximum:probabilityMode==='units'?probability.units?.maximum:null,o.palette,o.paletteColors,o.pixelScale,o.labelWeight,o.labelSize,o.opacity,o.filter,o.ignoreImpassableBuff,o.threshold,o.baselineLayer,o.baselineValues,o.zeroLayer,o.zeroValues,o.colorText,o.difference,o.heatmap,o.values,o.showZeroPrices,probabilityMode==='price'?o.selectedPriceCell:null,o.roundedMultipliers,o.rawBaseMultiplier,o.cameraRect,probabilityMode==='units'?o.unitOnly:null]);
     const fieldSource=probabilityMode==='price'?o.objectAnnotations:probability.display;
     const reset=probabilityDisplay!==fieldSource||probabilityStamp!==stamp;
     if(!reset&&fieldRevision===visibleRevision)return false;
     probabilityDisplay=fieldSource;probabilityStamp=stamp;fieldRevision=visibleRevision;labelStamp='';
     for(const [id,part] of fields)if(reset||!visibleTiles.has(id)||part.revision!==visibleTiles.get(id).revision){
      removePart(part);fields.delete(id);
     }
     const tint=new T.Color();
     for(const [id,tile] of visibleTiles)if(!fields.has(id)){
      const entries=probabilityCells(tile.cells,{...probability,mode:probabilityMode});
      const part={revision:tile.revision,labels:[]},batch={positions:[],indices:[],colors:[]};let filled=0;
      for(const entry of entries){
       if(entry.alpha>0){appendSurface(batch,entry.cell,.016,.025,null,tint.set(entry.color),entry.alpha);filled++;}
       if(entry.label){
        const position=point(entry.cell,.5,.5,.04);
        if(entry.sale!==undefined)position.y=(entry.cell.level-baseLevel)*H;
        part.labels.push({entry,position});
       }
      }
      if(filled){
       part.mesh=new T.Mesh(geometry(surfaceBatch(batch)),fillMaterial);part.mesh.userData.cellCount=filled;
       probabilityLayer.add(part.mesh);
      }
      fields.set(id,part);
     }
     return true;
    }
    // The 2D renderer measures in logical canvas pixels, while the orthographic
    // camera uses CSS pixels. Use the same conversion as the 2D/3D viewport.
    function multiplierStyle(){
     const o=displayOptions||{},pixelScale=o.pixelScale||1,scale=zoom/pixelScale;
     const size=root.CrateProbability.labelSize(scale,o.labelSize||12,o.paletteColors);
     const buff=probabilityMode==='buff'||probabilityMode==='units';
     return {size:size*pixelScale,visible:root.CrateObjectAnnotations.labelsVisible(scale),
      weight:buff?700:o.labelWeight||400,ink:buff?'#10212d':'rgba(12,25,34,.8)',
      outline:Math.round(8*48*root.CrateProbability.labelStrokeWidth(size,o.paletteColors)/size)/8};
    }
    function labelMaterial(entry,style){
     const price=entry.sale!==undefined;
     const pixelScale=displayOptions.pixelScale||1;
     const rowOffset=entry.selectedPrice?(style.size+style.outline*style.size/48+pixelScale)/2
      :root.CrateObjectAnnotations.priceRowOffset(style.size,zoom);
     // Keep the glyph texture reusable during zoom. Row spacing is in 48px-font units.
     const gap=price?Math.round(48*rowOffset/style.size*4)/4:0;
     const id=[entry.label,entry.textColor,entry.sale,entry.struck,style.weight,style.outline,style.ink,gap].join('|'),hit=labelMaterials.get(id);
     if(hit){labelMaterials.delete(id);labelMaterials.set(id,hit);return hit;}
     const image=document.createElement('canvas'),ctx=image.getContext('2d');
     const font=style.weight+' 48px "Microsoft YaHei",sans-serif';
     ctx.font=font;
     const strikePad=entry.struck?ctx.measureText('0').width:0;
     const textWidth=Math.max(ctx.measureText(entry.label).width,price?ctx.measureText(entry.sale).width+strikePad:0);
     image.width=Math.ceil(textWidth+style.outline+6);image.height=Math.ceil(80+2*gap);
     ctx.font=font;ctx.textAlign='center';ctx.lineJoin='round';ctx.lineWidth=style.outline;ctx.strokeStyle=style.ink;
     const x=image.width/2,y=image.height/2+16;
     ctx.fillStyle=entry.textColor;ctx.strokeText(entry.label,x,y-gap);ctx.fillText(entry.label,x,y-gap);
     if(price){
      ctx.fillStyle='#39ff5f';ctx.strokeText(entry.sale,x,y+gap);ctx.fillText(entry.sale,x,y+gap);
      if(entry.struck){
       const half=(ctx.measureText(entry.sale).width+strikePad)/2;
       ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=Math.max(48*pixelScale/style.size,48*.12);
       ctx.beginPath();ctx.moveTo(x-half,y+gap-48*.34);ctx.lineTo(x+half,y+gap-48*.34);ctx.stroke();
      }
     }
     labelBytes+=image.width*image.height*8;
     const tex=new T.CanvasTexture(image);tex.colorSpace=T.SRGBColorSpace;textures['probability:'+id]=tex;
     const m=new T.SpriteMaterial({map:tex,transparent:true,depthTest:false,depthWrite:false});materials.add(m);labelMaterials.set(id,m);return m;
    }
    const labelProjection=new T.Matrix4(),screenPoint=new T.Vector3();
    function labelFocus(){
     const p=selected?point(selected).project(camera):{x:0,y:0};
     return {x:(1+p.x)*width/2,y:(1-p.y)*heightPx/2};
    }
    function labelViewKey(){
     return [width,heightPx,yaw,pitch,zoom,target.x,target.y,target.z,selected?.x,selected?.y,selected?.level,selected?.corners].join('/');
    }
    let previousPose=null,lastRank=-Infinity,holdRank=false;
    function updateRankingClock(now){
     const pose={time:now,yaw,pitch,zoom,target:target.clone()},last=previousPose;
     previousPose=pose;
     const moving=motionTime!==null||settleLabels!==0;
     if(!moving||!last){holdRank=false;lastRank=now;return;}
     const radius=Math.hypot(width,heightPx)/2;
     const pan=target.distanceTo(last.target)*heightPx/(camera.top-camera.bottom);
     const orbit=radius*(Math.abs(yaw-last.yaw)+Math.abs(pitch-last.pitch)+Math.abs(Math.log(zoom/last.zoom)));
     const speed=(pan+orbit)/Math.max(1,now-last.time);
     holdRank=speed>slowCameraPixelsPerMs||now-lastRank<labelInterval;
     if(!holdRank)lastRank=now;
    }
    function inView(p){return Math.abs(p.x)<=1&&Math.abs(p.y)<=1&&Math.abs(p.z)<=1;}
    const activeLabels=new Map();
    let wantedLabels=new Map(),syncLabels=false;
    function removeLabel(id,sprite){
     fades.delete(sprite);sprite.removeFromParent();activeLabels.delete(id);
     materials.delete(sprite.material);sprite.material.dispose();syncLabels=true;requestDraw();
    }
    function sizeLabel(sprite,style){
     const image=sprite.material.map.image,worldPixel=(camera.top-camera.bottom)/heightPx;
     const unit=style.size*worldPixel/48;
     sprite.scale.set(image.width*unit,image.height*unit,1);
    }
    function reconcileLabels(){
     syncLabels=false;
     for(const [id,sprite] of activeLabels)if(!wantedLabels.has(id)){
      if(!sprite.visible){removeLabel(id,sprite);continue;}
      fadeTo(sprite,sprite.material.opacity,0,v=>sprite.material.opacity=v,()=>removeLabel(id,sprite));
     }
     const style=multiplierStyle();
     for(const [id,label] of wantedLabels){
      let sprite=activeLabels.get(id);
      const visible=inView(screenPoint.copy(label.position).project(camera));
      if(!sprite&&(!visible||activeLabels.size>=defaultLabelLimit))continue;
      const base=labelMaterial(label.entry,style);
      if(!sprite){
       const m=base.clone();materials.add(m);m.opacity=0;
       sprite=new T.Sprite(m);probabilityLabels.add(sprite);activeLabels.set(id,sprite);
      }
      sprite.visible=visible;sprite.material.map=base.map;
      sprite.center.set(.5,.5);
      sizeLabel(sprite,style);
      sprite.position.copy(label.position);sprite.userData.cell=label.entry.cell;sprite.renderOrder=drawOrder.label;
      fadeTo(sprite,sprite.material.opacity,1,v=>sprite.material.opacity=v);
     }
     if(streaming)cached.trim();
    }
    function layoutProbabilityLabels(){
     if(!hasProbability)return;
     for(const sprite of activeLabels.values())sprite.visible=inView(screenPoint.copy(sprite.position).project(camera));
     if(probabilityMode==='off'){
      if(wantedLabels.size){wantedLabels.clear();syncLabels=true;labelStamp='';}
      if(syncLabels)reconcileLabels();
      probabilityLayer.visible=activeLabels.size>0;return;
     }
     const showOrdinary=probabilityMode==='price'||multiplierStyle().visible;
     if(holdRank&&showOrdinary){
      const style=multiplierStyle();
      for(const sprite of activeLabels.values())sizeLabel(sprite,style);
      if(syncLabels)reconcileLabels();return;
     }
     const limit=defaultLabelLimit,focus=labelFocus(),stamp=labelViewKey();
     if(stamp===labelStamp){if(syncLabels)reconcileLabels();return;}labelStamp=stamp;
     const projected=[];
     labelProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
     if(limit>0&&showOrdinary){
      for(const part of fields.values())for(const label of part.labels){
       const p=screenPoint.copy(label.position).applyMatrix4(labelProjection);
       if(!inView(p))continue;
       const x=(1+p.x)*width/2-focus.x,y=(1-p.y)*heightPx/2-focus.y;
       projected.push({label,distance:x*x+y*y,magnitude:label.entry.magnitude??Math.abs(label.entry.multiplier)});
      }
      if(projected.length>limit){
       const nearest=(a,b)=>a.distance-b.distance||a.label.entry.cell.x-b.label.entry.cell.x||a.label.entry.cell.y-b.label.entry.cell.y;
       projected.sort(nearest);
       const nearCount=Math.ceil(limit/2),remaining=projected.splice(nearCount);
       remaining.sort((a,b)=>b.magnitude-a.magnitude||nearest(a,b));
       projected.push(...remaining.slice(0,limit-nearCount));
      }
     }
     if(selected&&!projected.some(({label})=>key(label.entry.cell)===key(selected))){
      const position=point(selected,.5,.5,.04);
      if(probabilityMode==='price')position.y=(selected.level-baseLevel)*H;
      if(inView(screenPoint.copy(position).project(camera))){
       const entry=probabilityCells([selected],{...probabilityContext(),mode:probabilityMode,forceLabel:true})[0];
       if(entry?.label){if(projected.length>=limit)projected.pop();projected.push({label:{entry,position}});}
      }
     }
     wantedLabels=new Map(projected.map(({label})=>[key(label.entry.cell),label]));
     reconcileLabels();
    }
    function plainText(node,value){
     if(node.textContent===value)return;
     if(value&&node.firstChild)node.firstChild.data=value;else node.textContent=value;
    }
    function probabilityControls(p){
     const active=probabilityMode!=='off'&&hasProbability;
     probabilityLayer.visible=active||activeLabels.size>0;probabilityLayer.userData.mode=probabilityMode;
     for(const part of fields.values())if(part.mesh)part.mesh.visible=active;
     const pending=probabilityMode==='buff'?p?.buff?.status.pending:probabilityMode==='units'?p?.units?.status.pending:false;const note=$('terrain3dProbabilityNote');
     if(note.hidden!==!pending)note.hidden=!pending;
     plainText(note,pending?_t('正在计算 Buff期望…'):'');
    }
    // Batch grid and occupied foundations once per visible chunk. Camera
    // rotation then uses the same depth buffer as the terrain itself.
    const guides=new Map(),gridInk=new T.LineBasicMaterial({color:0xa8c5d1,transparent:true,opacity:.3,depthWrite:false});
    materials.add(gridInk);
    const occupiedInk=material({color:0x19cd70,transparent:true,opacity:.24,side:T.DoubleSide,depthWrite:false});
    function syncGuides(o){
     for(const [id,part] of guides){
      if(visibleTiles.has(id)&&part.revision===visibleTiles.get(id).revision&&part.grid===o.grid&&part.blocked===o.blocked)continue;
      for(const mesh of part.meshes)removePart({mesh});guides.delete(id);
     }
     if(!o.grid&&!o.blocked)return;
     for(const [id,tile] of visibleTiles){
      if(guides.has(id))continue;
      const meshes=[],lines=[],fill={positions:[],indices:[]};
      for(const c of tile.cells){
       const base=context.lookup?.get(key(c));
       if(o.blocked&&base&&root.CrateOccupancyOverlay.mapCell(base))appendSurface(fill,c,.025,.035);
       if(o.grid){
        const points=corners.map(([u,v])=>point(c,u,v,.015));
        for(let i=0;i<4;i++)lines.push(...points[i].toArray(),...points[(i+1)%4].toArray());
       }
      }
      if(lines.length){
       const g=geometry(new T.BufferGeometry());g.setAttribute('position',new T.Float32BufferAttribute(lines,3));
       meshes.push(new T.LineSegments(g,gridInk));
      }
      if(fill.indices.length)meshes.push(new T.Mesh(geometry(surfaceBatch(fill)),occupiedInk));
      for(const mesh of meshes)scene.add(mesh);
      guides.set(id,{meshes,revision:tile.revision,grid:o.grid,blocked:o.blocked});
     }
    }
    function syncDisplay(options){
     if(!options)return;
     displayOptions=options;
     const stamp=JSON.stringify([options.showFormationNumbers,options.players,options.playerRegionStyles,options.objects,options.objectOpacity,
      options.grid,options.coords,options.blocked,options.healthMode,options.unitRanks,options.scene,options.markers,
      options.healthAtlas?.naturalWidth,options.rankImages?.map(im=>im.naturalWidth)]);
     if(stamp===displayStamp)return false;
     syncGuides(options);displayStamp=stamp;
     const alpha=options.objects===false?0:options.objectOpacity??1;
     fadeTo(objects,objectAlpha,alpha,value=>{
      objectAlpha=value;objects.visible=value>0;
      for(const group of objects.children)group.userData.shade();
     });
     return true;
    }
    let coordinateStamp=null,coordinateLabels=new Map();
    const drawnCoordinates=new Map(),annotationAlphas=new Map();
    function annotationAlpha(name,enabled){
     if(!annotationAlphas.has(name))annotationAlphas.set(name,0);
     fadeTo(name,annotationAlphas.get(name),enabled?1:0,v=>annotationAlphas.set(name,v));
     return annotationAlphas.get(name);
    }
    function drawAnnotations(){
     const layer=$('terrain3dAnnotations');if(!layer||!context.lookup)return;
     const w=Math.round(width*pixelRatio),h=Math.round(heightPx*pixelRatio);
     if(layer.width!==w||layer.height!==h){layer.width=w;layer.height=h;}
     const ctx=layer.getContext('2d'),clip={x:0,y:0,w:width,h:heightPx},o=displayOptions;
     ctx.setTransform(w/width,0,0,h/heightPx,0,0);ctx.clearRect(0,0,width,heightPx);ctx.globalAlpha=1;
     function project(c,u=.5,v=.5){
      const p=point(c,u,v).project(camera);return {x:(1+p.x)*width/2,y:(1-p.y)*heightPx/2,visible:inView(p)};
     }
     const coords=o.coords&&root.CrateObjectAnnotations.labelsVisible(zoom/(o.pixelScale||1));
     if(coords||drawnCoordinates.size){
      const stamp=labelViewKey()+'/'+visibleRevision;
      if(!coords){coordinateLabels.clear();coordinateStamp=null;}
      else if(!holdRank&&stamp!==coordinateStamp){
       const focus=labelFocus(),visible=[];
       for(const c of lookup.values()){
        const p=project(c);if(!p.visible)continue;
        visible.push({c,d:(p.x-focus.x)**2+(p.y-focus.y)**2});
       }
       visible.sort((a,b)=>a.d-b.d||a.c.x-b.c.x||a.c.y-b.c.y);
       coordinateLabels=new Map(visible.slice(0,defaultLabelLimit).map(({c})=>[key(c),c]));
       coordinateStamp=stamp;
      }
      ctx.font='11px sans-serif';ctx.textAlign='center';ctx.fillStyle='#e2edf2';ctx.strokeStyle='#172935';ctx.lineWidth=2;
      for(const [id,row] of drawnCoordinates)if(!coordinateLabels.has(id)){
       if(!project(row.c).visible){fades.delete(row);drawnCoordinates.delete(id);}
       else fadeTo(row,row.alpha,0,v=>row.alpha=v,()=>drawnCoordinates.delete(id));
      }
      for(const [id,c] of coordinateLabels){
       let row=drawnCoordinates.get(id);
       if(!row){if(drawnCoordinates.size>=defaultLabelLimit)continue;row={c,alpha:0};drawnCoordinates.set(id,row);}
       row.c=c;fadeTo(row,row.alpha,1,v=>row.alpha=v);
      }
      for(const [id,row] of drawnCoordinates){
       const p=project(row.c);if(!p.visible)continue;
       ctx.globalAlpha=row.alpha;ctx.strokeText(id,p.x,p.y+4);ctx.fillText(id,p.x,p.y+4);
      }
      ctx.globalAlpha=1;
     }
     ctx.globalAlpha=annotationAlpha('players',o.players);
     if(ctx.globalAlpha>0){
      const scale=o.pixelScale||1;
      root.CratePlayerStarts.draw(ctx,context,{scale:zoom},{clip,radius:13*scale,offset:23*scale,regionStyles:o.playerRegionStyles,
       project:p=>project(context.lookup.get(key(p)))});
     }
     const ann=root.CrateObjectAnnotations,layout=o.objectAnnotations;
     if(!objects.visible||!ann)return;
     const view={x:0,y:0,scale:zoom,lookup:{get(id){
      const c=context.lookup.get(id);if(!c)return null;
      const p=project(c);return {x:c.x,y:c.y,px:p.x/zoom,py:p.y/zoom,bridge:c.bridge,visible:p.visible};
     }}};
     ctx.globalAlpha=objectAlpha;
     if(o.scene==='all'&&layout?.lamps?.length)ann.drawLamps(ctx,view,clip,layout);
     ctx.globalAlpha=objectAlpha*annotationAlpha('health',o.healthMode==='on'||o.healthMode==='auto'&&ann.labelsVisible(zoom/(o.pixelScale||1)));
     if(ctx.globalAlpha>0)
      ann.drawHealth(ctx,view,clip,layout,o.healthAtlas,{scene:o.scene,damagedOnly:o.healthMode==='auto'});
     ctx.globalAlpha=objectAlpha*annotationAlpha('ranks',o.unitRanks);
     if(ctx.globalAlpha>0)ann.drawRanks(ctx,view,clip,layout,o.rankImages,o.scene);
     ctx.globalAlpha=objectAlpha*annotationAlpha('formation',o.showFormationNumbers);
     if(ctx.globalAlpha>0)o.formationNumbers?.(ctx,view,clip,null,false);
    }
    function refreshProbability(probability){
     if(disposed||!hasProbability)return;
     probability??=probabilityContext();const mode=probability?.mode||'off';
     if(mode!==probabilityMode||displayOptions.markers!==probability?.options.markers||displayOptions.ghostKeys!==probability?.options.ghostKeys){update(probability);return;}
     if(syncDisplay(probability?.options)){
      if(backdrop&&!backdrop.hidden)showBackdrop(start);
      requestDraw();
     }
     if(displayOptions.showFormationNumbers)requestDraw();
     if(mode==='off')return;
     const changed=buildProbability(probability);probabilityControls(probability);if(changed)requestDraw();
    }
    function line(points,color,{group=marks,dashed=false,depthTest=true,opacity=1}={}){
     const g=geometry(new T.BufferGeometry().setFromPoints(points)),params={color,transparent:true,opacity,depthTest,depthWrite:false};
     const id=[color,dashed,depthTest,opacity].join('/');
     let m=selectionLines.get(id);
     if(!m){m=dashed?new T.LineDashedMaterial({...params,dashSize:.10,gapSize:.07}):new T.LineBasicMaterial(params);
      m.userData.selectionLine=true;selectionLines.set(id,m);materials.add(m);}
     const obj=new T.Line(g,m);if(dashed)obj.computeLineDistances();group.add(obj);return obj;
    }
    function perimeter(c,offset=.03,inset=.025){const points=[];for(let e=0;e<4;e++){const a=corners[e],b=corners[(e+1)%4];for(let j=0;j<6;j++){const t=j/6;points.push(point(c,inset+(1-2*inset)*(a[0]+(b[0]-a[0])*t),inset+(1-2*inset)*(a[1]+(b[1]-a[1])*t),offset));}}return [...points,points[0]];}
    const riskParts=new Map(),riskGroup=new T.Group();scene.add(riskGroup);
    const strokeOptions={vertexColors:true,transparent:true,depthWrite:false};
    const riskStroke=new T.LineBasicMaterial(strokeOptions),riskDash=new T.LineDashedMaterial({...strokeOptions,dashSize:.10,gapSize:.07});
    materials.add(riskStroke);materials.add(riskDash);
    function riskPart(tile,enabled,showRisks,ghostKeys){
     const fill={positions:[],indices:[],colors:[]},solid={positions:[],colors:[]},dots={positions:[],colors:[],distances:[]};
     const tint=new T.Color(),group=new T.Group();group.userData.revision=tile.revision;
     function stroke(batch,points,alpha){
      let distance=0;
      for(let i=1;i<points.length;i++){
       const a=points[i-1],b=points[i];batch.positions.push(a.x,a.y,a.z,b.x,b.y,b.z);
       batch.colors.push(tint.r,tint.g,tint.b,alpha,tint.r,tint.g,tint.b,alpha);
       if(batch.distances){batch.distances.push(distance);distance+=a.distanceTo(b);batch.distances.push(distance);}
      }
     }
     for(const c of tile.cells){
      const ghost=ghostKeys?.has(c.y*512+c.x);
      const style=ghost?{color:0xffbc61,alpha:.36,pattern:'dots'}:showRisks&&enabled&&riskStyles[riskCategory(c)];
      if(!style&&(!showRisks||!c.higher.length))continue;
      tint.set(style?style.color:0x60b7f0);
      appendSurface(fill,c,.022,.025,null,tint,style?style.alpha:.31);
      const shape=style?.pattern,edge=shape==='dots'?dots:solid;
      const outline=corners.map(([u,v])=>point(c,.025+u*.95,.025+v*.95,.03));outline.push(outline[0]);stroke(edge,outline,.85);
      if(shape==='dots')for(const u of [.25,.5,.75])for(const v of [.25,.5,.75])stroke(solid,[point(c,u-.025,v,.034),point(c,u+.025,v,.034)],.9);
      if(shape==='hatch')for(let t=-.6;t<=.61;t+=.25){
       const lo=Math.max(.05,t+.05),hi=Math.min(.95,t+.95),points=[];
       for(let k=0;k<=8;k++){const u=lo+(hi-lo)*k/8;points.push(point(c,u,u-t,.034));}
       stroke(solid,points,.8);
      }
     }
     if(fill.indices.length)group.add(new T.Mesh(geometry(surfaceBatch(fill)),fillMaterial));
     for(const batch of [solid,dots])if(batch.positions.length){
      const g=geometry(new T.BufferGeometry());g.setAttribute('position',new T.Float32BufferAttribute(batch.positions,3));g.setAttribute('color',new T.Float32BufferAttribute(batch.colors,4));
      if(batch.distances)g.setAttribute('lineDistance',new T.Float32BufferAttribute(batch.distances,1));
      group.add(new T.LineSegments(g,batch===dots?riskDash:riskStroke));
     }
     return group;
    }
    function syncRisk(showRisks,enabled,ghostKeys){
     const show=showRisks||!!ghostKeys?.size;
     riskGroup.visible=show;
     for(const [id,part] of riskParts)if(!visibleTiles.has(id)||part.userData.revision!==visibleTiles.get(id).revision||part.userData.showRisks!==showRisks||part.userData.ghostKeys!==ghostKeys){
      part.removeFromParent();for(const mesh of part.children){mesh.geometry.dispose();geometries.delete(mesh.geometry);}riskParts.delete(id);
     }
     if(show)for(const [id,tile] of visibleTiles)if(!riskParts.has(id)){
      const part=riskPart(tile,enabled,showRisks,ghostKeys);part.userData.showRisks=showRisks;part.userData.ghostKeys=ghostKeys;riskParts.set(id,part);riskGroup.add(part);
     }
    }
    function mark(c,color,alpha,pattern='solid'){
     marks.add(surface(c,material({color,transparent:true,opacity:alpha,depthWrite:false,side:T.DoubleSide}),.022,.025));line(perimeter(c),color,{opacity:.85,dashed:pattern==='dots'});
     if(pattern==='hatch')for(let t=-.6;t<=.61;t+=.25){const lo=Math.max(.05,t+.05),hi=Math.min(.95,t+.95),ps=[];for(let k=0;k<=8;k++){const u=lo+(hi-lo)*k/8;ps.push(point(c,u,u-t,.034));}line(ps,color,{opacity:.8});}
     if(pattern==='dots')for(const u of [.25,.5,.75])for(const v of [.25,.5,.75])line([point(c,u-.025,v,.034),point(c,u+.025,v,.034)],color,{opacity:.9});
    }
    const cellTags=new Map();
    function label(c,text,selectedLabel=false){
     const id=(selectedLabel?'selected:':'high:')+key(c);
     let rec=cellTags.get(id);
     if(!rec){
      const node=document.createElement('span');node.className='terrain3d-label'+(selectedLabel?' selected':'');node.style.left=node.style.top='0';node.hidden=true;
      $('terrain3dLabels').append(node);rec={node,alpha:0};cellTags.set(id,rec);
     }
     rec.used=true;if(rec.node.textContent!==text)rec.node.textContent=text;
     rec.position=point(c,.5,.5,selectedLabel?1:.25);
     fadeTo(rec,rec.alpha,1,v=>{rec.alpha=v;rec.node.style.opacity=v;});
    }
    let relationPose='';
    function updateRelations(){
     relationPose='';relationOverlay.replaceChildren();relationPaths=[];
     const settings=relationSettings,rel=relationships(selected,lookup),show=layerEnabled('terrain3dMarkers')&&displayOptions.markers!==false&&(data.metadata.predictionEnabled||data.metadata.relationsEnabled);
     const visible=show&&settings.enabled;relationOverlay.style.display=visible?'':'none';
     if(visible)for(const c of [...rel.higher,...rel.affected]){
      const a=point(selected,.5,.5,settings.endpointHeight),b=point(c,.5,.5,settings.endpointHeight),mid=a.clone().lerp(b,.5);mid.y=Math.max(a.y,b.y)+settings.arcHeight;
      const points=new T.QuadraticBezierCurve3(a,mid,b).getPoints(56),group=document.createElementNS(svgNS,'g');group.dataset.relation=String(relationPaths.length);relationOverlay.append(group);
      relationPaths.push({points,group,runs:[]});
     }
     requestDraw();
    }
    function drawRelations(){
     if(!relationPaths.length)return;
     const pose=[width,heightPx,yaw,pitch,zoom,target.x,target.y,target.z,visibleRevision].join('/');
     if(relationPose===pose)return;relationPose=pose;
     const viewBox=`0 0 ${width} ${heightPx}`;if(relationOverlay.getAttribute('viewBox')!==viewBox)relationOverlay.setAttribute('viewBox',viewBox);
     const settings=relationSettings,direction=camera.getWorldDirection(new T.Vector3()).negate();
     const hidden=p=>relationOccluded(p,direction,lookup,center,baseLevel,bounds,terrainCeiling);
     for(const record of relationPaths){const {points,group}=record;
      const projected=points.map(p=>p.clone().project(camera));
      const visible=projected.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Math.abs(p.z)<=1);
      group.style.display=visible?'':'none';if(!visible)continue;
      const screen=projected.map(p=>({x:(p.x+1)*width/2,y:(1-p.y)*heightPx/2})),spans=[];
      if(settings.occludedFactor===1)spans.push({hidden:false,points:screen,offset:0});
      else{
       const states=points.map(hidden);let length=0,span={hidden:states[0],points:[screen[0]],offset:0};spans.push(span);
       for(let i=1;i<points.length;i++){
        const a=screen[i-1],b=screen[i],distance=Math.hypot(b.x-a.x,b.y-a.y);
        if(states[i]!==states[i-1]){
         let lo=0,hi=1;for(let j=0;j<8;j++){const mid=(lo+hi)/2;if(hidden(points[i-1].clone().lerp(points[i],mid))===states[i-1])lo=mid;else hi=mid;}
         const fraction=(lo+hi)/2,boundary={x:a.x+(b.x-a.x)*fraction,y:a.y+(b.y-a.y)*fraction};span.points.push(boundary);
         span={hidden:states[i],points:[boundary],offset:length+distance*fraction};spans.push(span);
        }
        span.points.push(b);length+=distance;
       }
      }
      while(record.runs.length>spans.length)for(const node of record.runs.pop())node.remove();
      for(let i=0;i<spans.length;i++){
       const span=spans[i],path=span.points.map((p,j)=>(j?'L':'M')+p.x+','+p.y).join(' '),layers=settings.outline?[true,false]:[false];
       if(!record.runs[i])record.runs[i]=layers.map(()=>{const node=document.createElementNS(svgNS,'path');group.append(node);return node;});
       record.runs[i].forEach((node,j)=>{const outline=layers[j],factor=span.hidden?settings.occludedFactor:1;
        node.setAttribute('d',path);
        // A settings change rebuilds the paths. Panning only changes their
        // coordinates and dash phase unless a span crosses behind terrain.
        const dashed=settings.dashed&&settings.dashLength+settings.dashGap>0;
        if(node.dataset.occluded!==String(span.hidden)){
         node.dataset.occluded=String(span.hidden);node.dataset.layer=outline?'outline':'line';
         node.setAttribute('fill','none');node.setAttribute('stroke',outline?settings.outlineColor:settings.color);
         node.setAttribute('stroke-width',settings.width+(outline?2*settings.outlineWidth:0));
         node.setAttribute('stroke-opacity',Math.max(0,Math.min(1,(outline?settings.outlineOpacity:settings.opacity)*factor)));
         node.setAttribute('stroke-linecap','round');node.setAttribute('stroke-linejoin','round');
         if(dashed)node.setAttribute('stroke-dasharray',settings.dashLength+' '+settings.dashGap);
        }
        if(dashed)node.setAttribute('stroke-dashoffset',settings.dashOffset+span.offset);
       });
      }
     }
    }
    function update(probability=probabilityContext()){
     if(disposed)return;
     if(!selected?.canPlace)after=false;decor.visible=layerEnabled('terrain3dDecorations');
     const fine=layerEnabled('terrain3dRelief');relief.visible=fine;coarse.visible=!fine;
     probabilityMode=probability?.mode||'off';buildProbability(probability);probabilityControls(probability);
     if(!syncDisplay(probability?.options)&&probability)syncGuides(displayOptions);
     const enabled=data.metadata.predictionEnabled,show=layerEnabled('terrain3dMarkers')&&displayOptions.markers!==false;
     syncRisk(show&&(enabled||data.metadata.relationsEnabled),enabled,displayOptions.ghostKeys);
     updateSelection(enabled,show);
     if(!streaming){$('terrain3dSource').hidden=true;$('terrain3dSource').textContent='';}
     const warnings=data.metadata.missing;
     const warningBox=$('terrain3dWarnings');if(warningBox.hidden!==!warnings.length)warningBox.hidden=!warnings.length;
     plainText($('terrain3dWarningsText'),warnings.join('\n'));
     for(const category of Object.keys(riskCounts))plainText($(`terrain3dCount-${category}`),String(riskCounts[category]));
     $('terrain3dLegendOther').hidden=!riskCounts.other;
     $('terrain3dLegend').hidden=!enabled;canvas.setAttribute('aria-label',_t`可旋转的附近地形。${$('terrain3dDetail').textContent}`);requestDraw();
    }
    let selectedPresentation=null;
    function updateSelection(enabled,show){
     const rel=relationships(selected,lookup),prior=selectedPresentation;
     const sameCells=(a,b)=>a.length===b.length&&a.every((c,i)=>c===b[i]);
     if(prior&&prior.cell===selected&&prior.show===show&&prior.after===after&&prior.busy===busy&&
        sameCells(prior.higher,rel.higher)&&sameCells(prior.affected,rel.affected))return;
     selectedPresentation={cell:selected,show,after,busy,...rel};
     cleanupGroup(marks);cleanupGroup(links);for(const tag of cellTags.values())tag.used=false;
     if(show&&(enabled||data.metadata.relationsEnabled)){
      for(const c of rel.higher)mark(c,0x79e0b7,.42);
      if(rel.affected.length)mark(selected,0x79e0b7,.38);
      for(const c of rel.higher.slice(0,3))label(c,_t`高格 (${c.x}, ${c.y}) · L${c.level}`);
     }
     updateRelations();
     if(selected){
      line(perimeter(selected,.055,.01),0x8fffaf,{group:links,dashed:true,depthTest:false,opacity:.45});line(perimeter(selected,.06,.01),0x58f495,{group:links});
      if(after){mark(selected,selected.postLand===3?0xff77c6:0x79e0b7,.43);const g=geometry(new T.BoxGeometry(.27,.27,.27)),box=new T.Mesh(g,material({color:0xd9a85b}));box.position.copy(point(selected,.5,.5,.16));marks.add(box);const edges=geometry(new T.EdgesGeometry(g)),edge=new T.LineSegments(edges,new T.LineBasicMaterial({color:0x47311a}));materials.add(edge.material);edge.position.copy(box.position);marks.add(edge);}
      const selectedRisk=riskStyles[riskCategory(selected)];
      label(selected,_t`选中 (${selected.x}, ${selected.y}) · L${selected.level}${enabled&&selectedRisk?' · '+selectedRisk.label:''}`,true);
      if(embedded)$('terrain3dTitle').textContent=_t`3D 地形 · (${selected.x}, ${selected.y})`;
     }else if(embedded)$('terrain3dTitle').textContent=_t('3D 地形');
     for(const [id,rec] of cellTags)if(!rec.used)fadeTo(rec,rec.alpha,0,v=>{rec.alpha=v;rec.node.style.opacity=v;},()=>{
      rec.node.remove();cellTags.delete(id);
     });
     $('terrain3dCrate').disabled=busy||!selected?.canPlace;$('terrain3dCrate').setAttribute('aria-pressed',String(after));$('terrain3dCrate').textContent=after?_t('恢复放箱前'):_t('预览放箱后');
     $('terrain3dCrate').title=!selected?_t('选中此格'):data.metadata.demonstration==='single'?(selected.canPlace?_t('只比较放箱前后的地面类型，不代表已计算随机落点概率'):_t('此格地面已禁行，请选择 Rough 例外或普通可通行格')):selected.canPlace?_t('预览放箱后'):_t('此格无法预览放箱');
     if($('terrain3dMarkers'))$('terrain3dMarkers').disabled=!enabled&&!data.metadata.relationsEnabled;
     $('terrain3dDetail').textContent=selected?_t`(${selected.x}, ${selected.y}) · 高度 ${selected.level} · ${description(selected,data.metadata,after)}${selected.occupied?_t(' · 当前有对象占用'):''}`:'';
     $('terrain3dRelations').replaceChildren();
     const refs=selected?.higher.length?selected.higher:selected?.affected||[];
     if(refs.length){const prefix=document.createElement('span');prefix.textContent=selected.higher.length?_t('相关高格：'):_t('受此高格影响：');$('terrain3dRelations').append(prefix);}
     for(const[x,y,l]of refs){const button=document.createElement('button');button.textContent=`(${x}, ${y}) L${l}`;button.disabled=!lookup.has(`${x},${y}`);button.title=button.disabled?(embedded?_t('此格位于演示范围外'):_t('位于视野外，平移或缩小视图后查看')):_t('选中此格');button.onclick=()=>choose(lookup.get(`${x},${y}`));$('terrain3dRelations').append(button);}
    }
    function choose(c,notify=true){
     if(selected?.x===c?.x&&selected?.y===c?.y)return;
     selected=c||null;after=false;update();if(notify)onSelect(c?.x??null,c?.y??null);
    }
    function setCamera(){
     const focus=target,half=streaming?heightPx/(2*gamePixelsPerUnit*zoom):viewHalfSize(data.radius,zoom,width,heightPx);
     const heightSpan=Math.max(Math.abs(focus.y-cutBottom),Math.abs(terrainCeiling-focus.y));
     const distance=Math.max(35,(half+heightSpan+4)/Math.sin(pitch));
     camera.far=distance*2+40;
     camera.position.set(focus.x+distance*Math.cos(pitch)*Math.sin(yaw),focus.y+distance*Math.sin(pitch),focus.z+distance*Math.cos(pitch)*Math.cos(yaw));
     camera.lookAt(focus);camera.left=-half*width/heightPx;camera.right=half*width/heightPx;camera.top=half;camera.bottom=-half;
     camera.updateProjectionMatrix();camera.updateMatrixWorld();
    }
    function centerSurface(){
     const level=target.y/H+baseLevel,slope=H/Math.tan(pitch),dx=slope*Math.sin(yaw),dy=slope*Math.cos(yaw);
     // Empty map space uses the same level-zero grid as the 2D view.
     const anchor={x:target.x+center[0]-level*dx,y:target.z+center[1]-level*dy,level:0};
     return terrainFocus(context.lookup||lookup,anchor,dx,dy,baseLevel+cutBottom/H,baseLevel+terrainCeiling/H);
    }
    function pivotAtCenter(){
     focusFlight=null;
     const p=centerSurface();
     // Moving the pivot along the current viewing ray leaves the image fixed.
     target.set(p.x-center[0],(p.level-baseLevel)*H,p.y-center[1]);
     goal.focus.copy(target);
    }
    let viewportStamp='';
    function publishViewport(){
     if(!streaming)return;
     const stamp=[width,heightPx,yaw,pitch,zoom,target.x,target.y,target.z].join('/');
     if(stamp===viewportStamp)return;
     viewportStamp=stamp;
     const viewport=centerSurface(),level=viewport.level,planeY=(level-baseLevel)*H;
     const corners=[[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y])=>{
      ray.setFromCamera(new T.Vector2(x,y),camera);
      const position=ray.ray.at((planeY-ray.ray.origin.y)/ray.ray.direction.y,new T.Vector3());
      return {x:position.x+center[0],y:position.z+center[1],level};
     });
     onViewport(corners,{...viewport,scale:zoom});
    }
    function centerOn(c,duration,rankingOptions){
     if(!c||!streaming)return;
     const dest=lookup.get(key(c))||previewCell(c,data.metadata.predictionEnabled);
     goal.focus.copy(point(dest));
     if(duration>0&&rankingOptions){
      setCamera();
      const a=target.clone().project(camera),b=goal.focus.clone().project(camera);
      const distance=Math.hypot((b.x-a.x)*width/2,(b.y-a.y)*heightPx/2);
      target.lerp(goal.focus,root.CrateMapNavigation.rankingJumpFraction(distance,rankingOptions));
     }
     focusFlight=duration>0?{from:target.clone(),at:performance.now(),duration,rankingEase:rankingOptions?.rankingEase}:null;
     if(duration===0)target.copy(goal.focus);
     animateCamera();
    }
    function animateCamera(){
     clearTimeout(settleLabels);settleLabels=0;
     if(motionTime===null){
      motionTime=performance.now();
      if(streaming)root.CrateIdleWork?.setBusy(gestureBusy,true);
     }
     requestDraw();
    }
    function advanceCamera(time){
     if(motionTime===null)return;
     // Exponential easing allows new input to retarget the same motion mid-frame.
     const dt=Math.max(0,Math.min(64,time-motionTime)),step=-Math.expm1(-dt/65);
     motionTime=time;
     yaw+=(goal.yaw-yaw)*step;
     pitch+=(goal.pitch-pitch)*step;
     zoom+=(goal.zoom-zoom)*step;
     if(focusFlight){
      const k=root.CrateMapNavigation.focusProgress(time-focusFlight.at,focusFlight.duration,focusFlight.rankingEase);
      target.lerpVectors(focusFlight.from,goal.focus,k);if(k===1)focusFlight=null;
     }else target.lerp(goal.focus,step);
     if(!focusFlight&&Math.abs(goal.yaw-yaw)<.0001&&Math.abs(goal.pitch-pitch)<.0001&&Math.abs(goal.zoom-zoom)<.0001&&target.distanceToSquared(goal.focus)<.000001){
      yaw=goal.yaw;pitch=goal.pitch;zoom=goal.zoom;target.copy(goal.focus);
      motionTime=null;focusFlight=null;
      settleLabels=setTimeout(()=>{settleLabels=0;requestDraw();},120);
      if(streaming&&!pointers.size)root.CrateIdleWork?.setBusy(gestureBusy,false);
     }else requestDraw();
    }
    function draw(time){
     frame=0;if(disposed||!isOpen())return;
     advanceCamera(time);
     if(wall.advance(yaw,time))requestDraw();
     const nextWidth=Math.max(1,stage.clientWidth),nextHeight=Math.max(1,stage.clientHeight),nextRatio=Math.min(devicePixelRatio||1,2);
     if(width!==nextWidth||heightPx!==nextHeight||pixelRatio!==nextRatio){
      width=nextWidth;heightPx=nextHeight;pixelRatio=nextRatio;renderer.setDrawingBufferSize(width,heightPx,pixelRatio);
     }
     setCamera();updateRankingClock(time);syncViewport();publishViewport();advanceFades(time);layoutProbabilityLabels();renderer.render(scene,camera);drawAnnotations();drawRelations();layoutCellTags();
    }
    function layoutCellTags(){
     const visible=[];
     for(const l of cellTags.values()){
      const p=l.position.clone().project(camera),hidden=!inView(p);
      if(l.node.hidden!==hidden)l.node.hidden=hidden;
      if(!hidden)visible.push({node:l.node,p});
     }
     // Read all sizes together. Writing left/top between reads would force
     // the browser to lay out the map once for each visible tag.
     for(const tag of visible){tag.w=tag.node.offsetWidth;tag.h=tag.node.offsetHeight;}
     const placed=[];
     for(const {node,p,w,h} of visible){
      const x=Math.max(w/2+5,Math.min(width-w/2-5,(p.x+1)*width/2));
      let y=Math.max(h+5,Math.min(heightPx-28,(1-p.y)*heightPx/2));
      for(const b of placed)if(x+w/2>b.left-4&&x-w/2<b.right+4&&y>b.top-4&&y-h<b.bottom+4)y=b.top-6;
      if(y<h+4)y=h+4;
      placed.push({left:x-w/2,right:x+w/2,top:y-h,bottom:y});
      node.style.translate=x+'px '+y+'px';
     }
    }
    function requestDraw(){if(!frame&&!disposed)frame=requestAnimationFrame(draw);}
    function resize(){requestDraw();}
    function watchResolution(){
     const query=matchMedia(`(resolution: ${devicePixelRatio||1}dppx)`);
     query.addEventListener('change',()=>{resize();watchResolution();},{once:true,signal:events.signal});
    }
    function reset(){
     const angle=Math.PI/4-yaw;
     goal.yaw=yaw+Math.atan2(Math.sin(angle),Math.cos(angle));
     pivotAtCenter();
     goal.pitch=Math.PI/6;
     goal.zoom=streaming?boundedZoom(heightPx/(2*gamePixelsPerUnit*viewHalfSize(data.radius,1,width,heightPx))):1;
     animateCamera();
    }
    function boundedZoom(value){
     const [min,max]=streaming?context.zoomBounds():[.45,4];
     return Math.max(min,Math.min(max,value));
    }
    function panPixels(dx,dy){
     if(focusFlight){focusFlight=null;goal.focus.copy(target);}
     const scale=(camera.right-camera.left)/width;
     goal.focus.x-=dx*Math.cos(yaw)*scale;
     goal.focus.z+=dx*Math.sin(yaw)*scale;
     if(streaming){
      const along=dy*scale/Math.sin(pitch);
      goal.focus.x-=along*Math.sin(yaw);goal.focus.z-=along*Math.cos(yaw);
     }else goal.focus.y+=dy*scale;
    }
    function rotate(horizontal,vertical=0){
     if(motionTime===null||!goal.focus.equals(target))pivotAtCenter();
     goal.yaw+=horizontal;
     goal.pitch=Math.max(.16,Math.min(1.45,goal.pitch+vertical));
     animateCamera();
    }
    const pointers=new Map(),mapClicks=streaming?root.CrateMapNavigation.doubleClickTracker():null;let previous=null,travel=0;
    const gesture=()=>{const p=[...pointers.values()];return p.length?{x:p.reduce((n,p)=>n+p.x,0)/p.length,y:p.reduce((n,p)=>n+p.y,0)/p.length,n:p.length,d:p.length===2?Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y):0}:null;};
    const listen=(name,fn,options={})=>canvas.addEventListener(name,fn,{...options,signal:events.signal});
    listen('blur',()=>mapClicks?.clear());
    listen('webglcontextrestored',requestDraw);
    listen('contextmenu',e=>e.preventDefault());
    // Suppress browser autoscroll as well as the middle-button auxiliary click.
    listen('mousedown',e=>{if(e.button===1)e.preventDefault();});
    listen('auxclick',e=>{if(e.button===1)e.preventDefault();});
    listen('pointerdown',e=>{
     mapClicks?.begin();
     if(e.button===1){e.preventDefault();canvas.focus({preventScroll:true});reset();return;}
     if(![0,2].includes(e.button))return;
     if(streaming)root.CrateIdleWork?.setBusy(gestureBusy,true);
     pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId);
     previous=gesture();travel=pointers.size>1?100:0;canvas.classList.add('dragging');
    });
    listen('pointermove',e=>{
     if(!pointers.has(e.pointerId))return;
     pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
     const next=gesture();
     if(previous&&next.n===previous.n){
      const dx=next.x-previous.x,dy=next.y-previous.y;travel+=Math.abs(dx)+Math.abs(dy);
      if(next.n===2||e.shiftKey||e.buttons===2){
       panPixels(dx,dy);
       if(next.n===2&&previous.d)goal.zoom=boundedZoom(goal.zoom*next.d/previous.d);
       animateCamera();
      }else rotate(-dx*.008,dy*.006);
     }
     previous=next;
    });
    function release(e,cancel=false){
     const last=pointers.get(e.pointerId);if(!last)return;
     travel+=Math.hypot(e.clientX-last.x,e.clientY-last.y);
     pointers.delete(e.pointerId);previous=gesture();
     if(!pointers.size){
      if(streaming&&motionTime===null)root.CrateIdleWork?.setBusy(gestureBusy,false);
      requestDraw();canvas.classList.remove('dragging');
      if(!cancel&&travel<6){
       if(e.button===2)choose(null);
       else if(e.button===0){
        const r=canvas.getBoundingClientRect(),p=new T.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);
        setCamera();ray.setFromCamera(p,camera);
        const targets=[];
        for(const chunk of chunks.values())for(const o of chunk.art?.pickables||[])if(o.parent.visible&&o.parent.parent.visible)targets.push(o);
        const hit=ray.intersectObjects(targets,false)[0];
        if(hit){const c=hit.object.userData.faceCells?.[hit.faceIndex]||hit.object.userData.cell;if(c&&streaming&&mapClicks.pick(c,e,doubleClickInterval(),context)){choose(c);centerOn(c,doubleClickDuration());}
         else choose(c&&selected&&key(selected)===key(c)?null:c);}
       }
      }
     }
     if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
    }
    listen('pointerup',e=>release(e));listen('pointercancel',e=>release(e,true));
    listen('wheel',e=>{e.preventDefault();goal.zoom=boundedZoom(goal.zoom*Math.exp(-e.deltaY*.001));animateCamera();},{passive:false});
    const cameraKeys=embedded?dialog:dialog.closest('#canvasHost');
    cameraKeys.addEventListener('keydown',e=>{
     if(e.defaultPrevented||e.isComposing||e.altKey||e.ctrlKey||e.metaKey)return;
     if(e.target!==canvas&&!e.target.closest('.terrain3d-controls button,.terrain3d-controls input[type=checkbox],.map-3d-command,#probabilityToggle,#terrain3dClose'))return;
     const dx=(e.key==='ArrowRight')-(e.key==='ArrowLeft'),dy=(e.key==='ArrowDown')-(e.key==='ArrowUp');
     if(!dx&&!dy)return;
     e.preventDefault();
     if(!e.shiftKey){
      const stride=Math.min(width,heightPx)*.1;
      panPixels(-dx*stride,-dy*stride);animateCamera();
     }else rotate(dx*Math.PI/12,-dy*.1);
    },{signal:events.signal});
    observer=new ResizeObserver(resize);observer.observe(stage);watchResolution();resize();
    return {dispose,update,get angles(){return {yaw,pitch};},centerOn,redraw:requestDraw,updateRelations,refreshProbability,reset,rotate,toggleCrate(){if(selected?.canPlace){after=!after;update();}},select(c){if(!c){choose(null,false);return;}const cell=lookup.get(key(c))||(streaming?previewCell(c,data.metadata.predictionEnabled):null);if(cell)choose(cell,false);}};
   }catch(error){dispose();throw error;}
  }
  return {open:show,get angles(){return view?.angles||reloadAngles;},get active(){return isOpen();},centerOn(c,duration,rankingOptions){view?.centerOn(c,duration,rankingOptions);},sourceChanged,relationSettings,redraw(){view?.redraw();},refreshRelations(){view?.updateRelations();},refresh(probability){if(isOpen())view?.refreshProbability(probability);},warmViewport,select(c){if(isOpen())view?.select(c);},close(){cached?.warm(null);leave();},dispose(){close();cached?.dispose();cached=owner=null;}};
 }
 const api={create,height,terrainFocus,cliffFace,decorationSurface,bridgeFold,viewHalfSize,relationships,riskCategory,description,probabilityCells,relationDefaults,relationOccluded};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CrateTerrain3D=api;
})(typeof globalThis!=='undefined'?globalThis:this);
