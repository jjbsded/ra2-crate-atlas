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
 function viewHalfSize(radius,zoom,width,heightPx){const size=radius*1.15+2,horizontal=(2*radius+1)*Math.SQRT2/2+1;return Math.max(size*.68,horizontal/(Math.max(1,width)/Math.max(1,heightPx)))/zoom;}
 function height(c,u,v){const[a,b,d,e]=c.corners||[0,0,0,0];return c.level+a*(1-u)*(1-v)+b*u*(1-v)+d*u*v+e*(1-u)*v;}
 function decorationSurface(c,d){return d.bridge==='high'?{...c,level:d.level,slope:0,corners:[0,0,0,0]}:c;}
 function bridgeFold(c,d,u,v){
  if(d.bridge!=='high'||!d.span)return 0;
  const s=d.span,p=(s.axis==='x'?c.x+u:c.y+v)-s.origin;
  return Math.max(s.minimum,Math.min(s.maximum,p))-p;
 }
 function relationships(c,lookup){return {higher:(c.higher||[]).map(([x,y])=>lookup.get(`${x},${y}`)).filter(Boolean),affected:(c.affected||[]).map(([x,y])=>lookup.get(`${x},${y}`)).filter(Boolean)};}
 function probabilityCells(cells,{display,lookup,options,buff,units,mode='crate'}){
  const placed=mode==='units',expectation=mode==='buff'||placed,reference=root.CrateBuffReference||(typeof require==='function'?require('./buff-reference.js'):null),colors=root.CrateProbability||(typeof require==='function'?require('./probability.js'):null),alpha=root.CrateProbabilityDisplay||(typeof require==='function'?require('./probability-display.js'):null);
  if(mode==='off'||mode==='buff'&&!buff||placed&&!units)return [];
  if(placed&&options.unitOnly)options={...options,...options.unitOnly};
  const unitValues=placed?new Map(units.values().map(e=>[key(e.unit),e.value])):null,maximum=placed?units.maximum:expectation?buff.maximum:display.maxMultiplier,opacityAt=expectation?colors.opacityCurve(maximum,options.paletteColors):null,format=expectation?(root.CrateUnitBuff||(typeof require==='function'?require('./unit-buff.js'):null)).amount:null;
  return cells.flatMap(c=>{
   const source=lookup.get(key(c));
   if(!source||options.filter!=='all'&&(options.filter==='water'?source.land!==2:source.land===2))return [];
   const value=expectation?{multiplier:placed?unitValues.get(key(c))||0:buff.get(c.x,c.y)}:display.get(source);
   if(expectation?reference.displayed(value.multiplier,options.roundedMultipliers)<(options.threshold||0):!display.meetsThreshold(source,options.threshold||0))return [];
   if(placed&&!unitValues.has(key(c))||value.multiplier===0&&!options.zeroLayer&&!options.zeroValues)return [];
   const baseline=!options.difference&&(expectation?reference.isBaseline(value.multiplier,options.rawBaseMultiplier,options.roundedMultipliers):value.isBaseline);
   return [{cell:c,multiplier:value.multiplier,alpha:!value.multiplier&&!options.zeroLayer||placed&&options.heatmap===false||options.baselineLayer===false&&baseline?0:expectation?alpha.alpha((1-options.opacity/100)*opacityAt(value.multiplier),baseline,options.paletteColors?.baselineFactor):display.cellAlpha(source,{opacity:1-options.opacity/100,baselineFactor:options.paletteColors?.baselineFactor,includeZero:options.zeroLayer}),
    color:colors.color(value.multiplier,options.palette,maximum,options.paletteColors),textColor:colors.labelColor(value.multiplier,options.palette,maximum,options.colorText!==false,options.paletteColors),
    label:(!placed||options.values!==false)&&(value.multiplier!==0||options.zeroValues)&&(expectation?options.baselineValues||!baseline:display.showLabel(source,options.baselineValues,options.zeroValues))?(expectation?format(value.multiplier,options.difference,options.roundedMultipliers):(display.format?display.format(value.multiplier):value.multiplier.toFixed(1))+'×'):null}];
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
  const query=new URLSearchParams({result:context.result,x:context.cell.x,y:context.cell.y,radius});
  const response=await fetch('/api/maps/terrain3d?'+query,{signal}),text=await response.text();let data;
  try{data=JSON.parse(text);}catch{throw Error(_t('3D 接口尚未启动，请重新启动工具后重试'));}
  _i18n?.diagnostics(data);
  if(!response.ok)throw Error(data.error||_t('地形读取失败'));return data;
 }
 function create({getContext,onSelect,loadPatch=fetchPatch,embedded=false}){
  const $=id=>document.getElementById(id),dialog=$('terrain3dDialog'),stage=$('terrain3dStage'),canvas=$('terrain3dCanvas');
  let revision=0,controller=null,view=null,busy=false,probabilityMode='off';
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
  const controls=['terrain3dRecenter','terrain3dReset','terrain3dLeft','terrain3dRight','terrain3dCrate','terrain3dProbability'];
  function loading(value){busy=value;stage.classList.toggle('is-loading',value);$('terrain3dLoading').hidden=!value;for(const id of controls)$(id).disabled=value;}
  async function show(){
   const context=getContext();if(!context?.cell)return;
   if(!dialog.open){probabilityMode=['buff','units'].includes(context.probability?.mode)?context.probability.mode:'off';if(embedded)dialog.setAttribute('open','');else dialog.showModal();}if(!embedded)document.body.classList.add('terrain3d-open');
   const ticket=++revision;controller?.abort();controller=new AbortController();view?.dispose();view=null;
   loading(true);$('terrain3dError').textContent='';$('terrain3dLabels').replaceChildren();$('terrain3dRelations').replaceChildren();$('terrain3dSource').textContent='';$('terrain3dWarnings').hidden=true;$('terrain3dLegend').hidden=$('terrain3dRiskScope').hidden=true;canvas.setAttribute('aria-label',_t('正在读取选中格附近地形'));$('terrain3dCrate').textContent=_t('预览放箱后');$('terrain3dCrate').setAttribute('aria-pressed','false');
   $('terrain3dProbabilityNote').hidden=true;$('terrain3dTitle').textContent=_t`3D 地形 · (${context.cell.x}, ${context.cell.y})`;
   $('terrain3dDetail').textContent=context.data?.rendering?.simplified?_t('正在生成附近的简化 3D 地形…'):_t('正在读取选中格附近的原始地块…');
   try{
    const [T,data]=await Promise.all([loadLibrary(),loadPatch(context,{radius:$('terrain3dRadius').value,signal:controller.signal})]);
    if(ticket!==revision||!dialog.open)return;
    const images=await textureImages(data.textures);
    if(ticket!==revision||!dialog.open)return;
    view=makeView(T,data,context,images);loading(false);view.update();
   }catch(error){
    if(ticket!==revision||error.name==='AbortError')return;
    view?.dispose();view=null;loading(false);
    $('terrain3dError').textContent=/WebGL/i.test(error.message)?_t('3D 查看需要支持 WebGL 的浏览器。'):error.message;
    $('terrain3dDetail').textContent=embedded?_t('地形未能载入，可点击“重新加载演示”重试。'):_t('地形未能载入。关闭后可重新打开重试。');
    for(const id of controls)$(id).disabled=true;
   }
  }
  function close(){++revision;controller?.abort();view?.dispose();view=null;busy=false;$('terrain3dLabels').replaceChildren();document.body.classList.remove('terrain3d-open');}
  $('terrain3dClose').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{if(!dialog.open)close();});
  $('terrain3dRadius').onchange=show;$('terrain3dRecenter').onclick=show;
  $('terrain3dReset').onclick=()=>view?.reset();$('terrain3dLeft').onclick=()=>view?.rotate(-Math.PI/6);$('terrain3dRight').onclick=()=>view?.rotate(Math.PI/6);
  $('terrain3dCrate').onclick=()=>view?.toggleCrate();
  modes.reverseToggle($('terrain3dCrate'));
  $('terrain3dMarkers').onchange=()=>view?.update();$('terrain3dDecorations').onchange=()=>view?.update();
  $('terrain3dRelief').onchange=()=>view?.update();
  modes.bind($('terrain3dProbability'),direction=>{if(view&&!busy){const p=getContext()?.probability,available=modes.order.filter(mode=>mode==='crate'||mode==='off'||mode==='buff'&&p?.buff||mode==='units'&&p?.units);probabilityMode=modes.next(probabilityMode,direction,available);view.update();}});
  function makeView(T,data,context,images){
   const initial=context.cell,hasProbability=!!context.probability&&!data.metadata.previewOnly;
   const cells=data.cells,lookup=new Map(),bounds=[Infinity,Infinity,-Infinity,-Infinity];
   let baseLevel=Infinity,topLevel=-Infinity;
   for(const c of cells){
    lookup.set(key(c),c);
    bounds[0]=Math.min(bounds[0],c.x);bounds[1]=Math.min(bounds[1],c.y);
    bounds[2]=Math.max(bounds[2],c.x);bounds[3]=Math.max(bounds[3],c.y);
    baseLevel=Math.min(baseLevel,c.level);topLevel=Math.max(topLevel,c.level+Math.max(...(c.corners||[0])));
   }
   let selected=lookup.get(key(initial));
   if(!selected)throw Error(_t('地形读取失败'));
   const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true});renderer.outputColorSpace=T.SRGBColorSpace;
   const scene=new T.Scene(),terrain=new T.Group(),coarse=new T.Group(),relief=new T.Group(),marks=new T.Group(),decor=new T.Group(),links=new T.Group(),probabilityLayer=new T.Group(),probabilityLabels=new T.Group();scene.add(terrain,coarse,relief,marks,decor,links,probabilityLayer);probabilityLayer.add(probabilityLabels);probabilityLayer.visible=false;probabilityLayer.name='probability';
   // SVG strokes retain CSS-pixel widths on Windows WebGL implementations
   // that only support one-pixel GL lines. Existing links ignore depth too.
   const svgNS='http://www.w3.org/2000/svg',relationOverlay=document.createElementNS(svgNS,'svg');
   relationOverlay.classList.add('terrain3d-relations');relationOverlay.setAttribute('aria-hidden','true');stage.insertBefore(relationOverlay,$('terrain3dLabels'));
   let relationPaths=[];
   scene.add(new T.AmbientLight(0xffffff,.85));const sun=new T.DirectionalLight(0xffffff,.65);sun.position.set(-5,15,10);scene.add(sun);
   const textures={},materials=new Set(),geometries=new Set(),terrainCeiling=(topLevel-baseLevel)*H;
   let after=false,disposed=false,frame=0,width=1,heightPx=1,pixelRatio=0,yaw=Math.PI/4,pitch=Math.PI/6,zoom=1,labels=[];
   const camera=new T.OrthographicCamera(-8,8,8,-8,.1,150),pan=new T.Vector3(),center=data.center;
   const target=new T.Vector3(0,(height(selected,.5,.5)-baseLevel)*H,0),ray=new T.Raycaster(),pickables=[];
   const point=(c,u=.5,v=.5,offset=0)=>new T.Vector3(c.x-center[0]+u-.5,(height(c,u,v)-baseLevel)*H+offset,c.y-center[1]+v-.5);
   const material=options=>{const m=new T.MeshBasicMaterial(options);materials.add(m);return m;};
   const geometry=g=>{geometries.add(g);return g;};
   function cleanupGroup(group){for(const child of [...group.children]){group.remove(child);child.traverse(o=>{if(o.geometry){o.geometry.dispose();geometries.delete(o.geometry);}if(o.material){o.material.dispose();materials.delete(o.material);}});}}
   function dispose(){if(disposed)return;disposed=true;cancelAnimationFrame(frame);observer?.disconnect();events.abort();canvas.classList.remove('dragging');relationOverlay.remove();for(const g of geometries)g.dispose();for(const m of materials)m.dispose();for(const t of Object.values(textures))t.dispose();renderer.dispose();for(const l of labels)l.node.remove();}
   const events=new AbortController();let observer=null;
   try{
    const anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    for(const [id,image] of images){
     const tex=new T.Texture(image);tex.needsUpdate=true;tex.colorSpace=T.SRGBColorSpace;tex.magFilter=T.NearestFilter;
     if(data.originalArt){tex.minFilter=T.NearestFilter;tex.generateMipmaps=false;}
     tex.anisotropy=anisotropy;textures[id]=tex;
    }
    const textureUV=(u,v,r)=>r?[r[0]+u*r[2],1-r[1]-(1-v)*r[3]]:[u,v];
    function surface(c,mat,offset=0,inset=0,warp=null,rect=c.textureRect){
     const positions=[],uv=[],indices=[],n=c.slope?6:1;
     for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){const u=inset+(1-2*inset)*i/n,v=inset+(1-2*inset)*j/n,p=point(c,u,v,offset);if(warp)warp(p,u,v);positions.push(...p.toArray());uv.push(...textureUV(u,1-v,rect));}
     for(let j=0;j<n;j++)for(let i=0;i<n;i++){const a=j*(n+1)+i,b=a+1,d=a+n+1,e=d+1;indices.push(a,d,b,b,d,e);}
     const g=geometry(new T.BufferGeometry());g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setIndex(indices);g.computeVertexNormals();return new T.Mesh(g,mat);
    }
    const corners=[[0,0],[1,0],[1,1],[0,1]],steps=[[0,-1],[1,0],[0,1],[-1,0]];
    const topMats=new Map(),wallMats=new Map(),reliefAssets=new Map(),decorMats=new Map();
    const decorMaterial=(d)=>{if(!decorMats.has(d.texture))decorMats.set(d.texture,material({map:textures[d.texture],transparent:true,alphaTest:.05,depthWrite:!!d.bridge,side:T.DoubleSide}));return decorMats.get(d.texture);};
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
    function decode(encoded,Type){const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));return new Type(bytes.buffer);}
    for(const[id,detail]of Object.entries(data.reliefs||{})){
     const raw=decode(detail.vertices,Float32Array),positions=new Float32Array(detail.vertexCount*3),uv=new Float32Array(detail.vertexCount*2);
     for(let i=0;i<detail.vertexCount;i++){positions.set([raw[i*5]-.5,raw[i*5+1]*H,raw[i*5+2]-.5],i*3);uv.set([raw[i*5+3],raw[i*5+4]],i*2);}
     const g=geometry(new T.BufferGeometry());g.setAttribute('position',new T.BufferAttribute(positions,3));g.setAttribute('uv',new T.BufferAttribute(uv,2));g.setIndex(new T.BufferAttribute(decode(detail.indices,Uint32Array),1));g.computeVertexNormals();g.computeBoundingSphere();
     const rear=new T.MeshLambertMaterial({map:textures[detail.texture],alphaTest:.5,color:0xd3d4d0,side:T.BackSide});materials.add(rear);
     reliefAssets.set(id,{geometry:g,material:material({map:textures[detail.texture],alphaTest:.5,side:T.FrontSide}),rear});
    }
    for(const c of cells){
     if(!topMats.has(c.texture))topMats.set(c.texture,material({map:textures[c.texture]||null,color:c.texture?0xffffff:0x7c8990,alphaTest:data.originalArt?.05:0,side:T.DoubleSide}));
     const detail=reliefAssets.get(c.relief);
     const top=surface(c,topMats.get(c.texture));top.userData.cell=c;(detail?coarse:terrain).add(top);pickables.push(top);
     if(detail){
      for(const mat of [detail.material,detail.rear]){const mesh=new T.Mesh(detail.geometry,mat);mesh.position.set(c.x-center[0],(c.level-baseLevel)*H,c.y-center[1]);mesh.userData.cell=c;relief.add(mesh);pickables.push(mesh);}
      const backing=surface(c,topMats.get(c.texture),-.025);backing.userData.cell=c;relief.add(backing);pickables.push(backing);
     }
     for(let edge=0;edge<4;edge++){
      const [dx,dy]=steps[edge],n=lookup.get(`${c.x+dx},${c.y+dy}`),a=corners[edge],b=corners[(edge+1)%4];
      const pa=point(c,...a),pb=point(c,...b),na=n?point(n,a[0]-dx,a[1]-dy):new T.Vector3(pa.x,-.7,pa.z),nb=n?point(n,b[0]-dx,b[1]-dy):new T.Vector3(pb.x,-.7,pb.z);
      if(pa.y<=na.y+.005&&pb.y<=nb.y+.005)continue;
      na.y=Math.min(na.y,pa.y);nb.y=Math.min(nb.y,pb.y);
      const id=n?(c.walls?.[edge]||c.wallTexture):'cut';
      // The game camera looks from +X/+Z. Its visible cliff art already has
      // painted shading, so preserve those texels without darkening them again.
      // Keep the original Lambert light on rear faces and patch cut boundaries.
      const gameFacing=!!n&&(edge===1||edge===2),matKey=`${id}:${gameFacing?'game':'rear'}`;
      if(!wallMats.has(matKey)){const options={map:n?textures[id]||null:null,color:gameFacing?0xffffff:n?0xd3d4d0:0x293945,side:T.DoubleSide};const m=gameFacing?new T.MeshBasicMaterial(options):new T.MeshLambertMaterial(options);materials.add(m);wallMats.set(matKey,m);}
      const wallRect=c.wallsRect?.[edge]||c.wallTextureRect;
      const g=geometry(new T.BufferGeometry());g.setAttribute('position',new T.Float32BufferAttribute([...pa.toArray(),...pb.toArray(),...nb.toArray(),...na.toArray()],3));g.setAttribute('uv',new T.Float32BufferAttribute([[0,1],[1,1],[1,0],[0,0]].flatMap(([u,v])=>textureUV(u,v,wallRect)),2));g.setIndex([0,1,2,0,2,3]);g.computeVertexNormals();
      const wall=new T.Mesh(g,wallMats.get(matKey));wall.userData.cell=c;
      const detailedWall=n&&(detail||reliefAssets.has(n.relief));
      (detailedWall?coarse:terrain).add(wall);pickables.push(wall);
      // TMPs only paint what the game camera sees. A slightly recessed solid
      // backing closes unseen gaps when orbiting without flattening rock tips.
      if(detailedWall){
       const fillId=c.wallFillTexture||n.wallFillTexture||id,fillKey=`fill:${fillId}:${gameFacing}`;
       if(!wallMats.has(fillKey)){const options={map:textures[fillId]||null,color:gameFacing?0xffffff:0xd3d4d0,side:T.DoubleSide};const m=gameFacing?new T.MeshBasicMaterial(options):new T.MeshLambertMaterial(options);materials.add(m);wallMats.set(fillKey,m);}
       const backing=new T.Mesh(g,wallMats.get(fillKey));backing.position.set(-dx*.045,0,-dy*.045);backing.userData.cell=c;relief.add(backing);pickables.push(backing);
      }
     }
     for(const d of c.decorations){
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
      else {const id='sprite:'+d.texture;if(!decorMats.has(id)){const m=new T.SpriteMaterial({map:textures[d.texture],transparent:true,alphaTest:.12});materials.add(m);decorMats.set(id,m);}const sprite=new T.Sprite(decorMats.get(id)),pixels=30*Math.sqrt(2);sprite.position.copy(d.anchor?point({...c,level:d.anchor.level,corners:[0,0,0,0]},d.anchor.u,d.anchor.v,.02):point(c,.5,.5,.02));sprite.scale.set(d.width/pixels,d.height/pixels,1);sprite.center.set(.5-d.offset[0]/d.width,.5+d.offset[1]/d.height);decor.add(sprite);}
     }
    }
    // Toy uses a small shared palette. Batch static meshes by material while
    // retaining a face-to-cell table for picking, including elevated decks.
    // Original-art relief meshes retain their separate visibility groups.
    if(data.simplified||data.batchStatic)for(const group of [terrain,decor]){
     const batches=new Map(),oldPickables=new Set(pickables),removed=new Set();
     for(const mesh of group.children){
      if(!mesh.isMesh)continue;
      const id=mesh.material.uuid+':'+oldPickables.has(mesh);
      if(!batches.has(id))batches.set(id,[]);batches.get(id).push(mesh);
     }
     for(const meshes of batches.values()){
      if(meshes.length<2)continue;
      const positions=[],normals=[],uv=[],faceCells=[];
      for(const mesh of meshes){
       mesh.updateMatrix();const g=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone();g.applyMatrix4(mesh.matrix);
       for(const value of g.attributes.position.array)positions.push(value);
       for(const value of g.attributes.normal.array)normals.push(value);
       for(const value of g.attributes.uv.array)uv.push(value);
       if(oldPickables.has(mesh))for(let i=0;i<g.attributes.position.count/3;i++)faceCells.push(mesh.userData.cell);
       g.dispose();mesh.geometry.dispose();geometries.delete(mesh.geometry);group.remove(mesh);removed.add(mesh);
      }
      const g=geometry(new T.BufferGeometry());g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.computeBoundingSphere();
      const mesh=new T.Mesh(g,meshes[0].material);group.add(mesh);
      if(faceCells.length){mesh.userData.faceCells=faceCells;pickables.push(mesh);}
     }
     for(let i=pickables.length-1;i>=0;i--)if(removed.has(pickables[i]))pickables.splice(i,1);
    }
    let probabilityBuilt='',probabilityDisplay=null,probabilityStamp='';
    function probabilityContext(){return getContext()?.probability||context.probability;}
    function buildProbability(){
     if(!hasProbability||probabilityMode==='off')return false;
     const probability=probabilityContext();if(probabilityMode==='buff')probability.buff?.refresh();
     const o=probability.options,stamp=JSON.stringify([probabilityMode,probabilityMode==='buff'?probability.buff?.status.revision:probabilityMode==='units'?probability.units?.status.completed:null,probabilityMode==='buff'?probability.buff?.maximum:probabilityMode==='units'?probability.units?.maximum:null,o.palette,o.paletteColors,o.opacity,o.filter,o.threshold,o.baselineLayer,o.baselineValues,o.zeroLayer,o.zeroValues,o.colorText,probabilityMode==='units'?o.unitOnly:null]);
     if(probabilityDisplay===probability.display&&probabilityStamp===stamp)return false;probabilityDisplay=probability.display;probabilityStamp=stamp;
     const entries=probabilityCells(cells,{...probability,mode:probabilityMode}),signature=JSON.stringify([probabilityMode,entries.map(e=>[e.cell.x,e.cell.y,e.multiplier,e.alpha,e.color,e.textColor,e.label])]);
     if(probabilityBuilt===signature)return false;probabilityBuilt=signature;
     cleanupGroup(probabilityLabels);cleanupGroup(probabilityLayer);probabilityLayer.add(probabilityLabels);
     for(const id of Object.keys(textures))if(id.startsWith('probability:')){textures[id].dispose();delete textures[id];}
     const labelMaterials=new Map();
     for(const entry of entries){
      const c=entry.cell;
      if(entry.alpha>0)probabilityLayer.add(surface(c,material({color:entry.color,transparent:true,opacity:entry.alpha,depthWrite:false,side:T.DoubleSide}),.016,.025));
      if(!entry.label)continue;
      const labelKey=entry.label+'|'+entry.textColor;
      if(!labelMaterials.has(labelKey)){
       const image=document.createElement('canvas');image.width=192;image.height=64;const ctx=image.getContext('2d');
       ctx.font='bold 52px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';ctx.lineWidth=7;ctx.strokeStyle='#10212cee';ctx.fillStyle=entry.textColor;ctx.strokeText(entry.label,96,34,184);ctx.fillText(entry.label,96,34,184);
       const tex=new T.CanvasTexture(image);tex.colorSpace=T.SRGBColorSpace;textures['probability:'+labelKey]=tex;
       const m=new T.SpriteMaterial({map:tex,transparent:true,depthWrite:false,depthTest:probabilityMode!=='units'});materials.add(m);labelMaterials.set(labelKey,m);
      }
      const sprite=new T.Sprite(labelMaterials.get(labelKey));sprite.position.copy(point(c,.5,.5,.04));sprite.center.set(.5,0);sprite.scale.set(1.4,1.4/3,1);if(probabilityMode==='units')sprite.renderOrder=20;probabilityLabels.add(sprite);
     }
     return true;
    }
    function probabilityControls(){
     const active=probabilityMode!=='off'&&hasProbability;
     probabilityLayer.visible=active;probabilityLayer.userData.mode=probabilityMode;
     const button=$('terrain3dProbability');button.disabled=busy||!hasProbability;modes.label(button,_t('视图:'),_t(modes.names[probabilityMode]),modes.order.filter(mode=>mode!=='price').map(mode=>_t(modes.names[mode])),_t('空格'));button.dataset.mode=probabilityMode;button.setAttribute('aria-pressed',String(active));button.title=hasProbability?_t('左键或空格顺序切换，右键或 Shift+空格反向切换'):_t('本图未计算概率');
     const p=probabilityContext(),pending=probabilityMode==='buff'?p?.buff?.status.pending:probabilityMode==='units'?p?.units?.status.pending:false;$('terrain3dProbabilityNote').hidden=!pending;$('terrain3dProbabilityNote').textContent=pending?_t('正在计算 Buff期望…'):'';
    }
    function refreshProbability(){
     if(disposed||probabilityMode==='off')return;
     const changed=buildProbability();probabilityControls();if(changed)requestDraw();
    }
    function line(points,color,{group=marks,dashed=false,depthTest=true,opacity=1}={}){
     const g=geometry(new T.BufferGeometry().setFromPoints(points)),params={color,transparent:true,opacity,depthTest,depthWrite:false};
     const m=dashed?new T.LineDashedMaterial({...params,dashSize:.10,gapSize:.07}):new T.LineBasicMaterial(params);materials.add(m);
     const obj=new T.Line(g,m);if(dashed)obj.computeLineDistances();group.add(obj);return obj;
    }
    function perimeter(c,offset=.03,inset=.025){const points=[];for(let e=0;e<4;e++){const a=corners[e],b=corners[(e+1)%4];for(let j=0;j<6;j++){const t=j/6;points.push(point(c,inset+(1-2*inset)*(a[0]+(b[0]-a[0])*t),inset+(1-2*inset)*(a[1]+(b[1]-a[1])*t),offset));}}return [...points,points[0]];}
    function mark(c,color,alpha,pattern='solid'){
     marks.add(surface(c,material({color,transparent:true,opacity:alpha,depthWrite:false,side:T.DoubleSide}),.022,.025));line(perimeter(c),color,{opacity:.85,dashed:pattern==='dots'});
     if(pattern==='hatch')for(let t=-.6;t<=.61;t+=.25){const lo=Math.max(.05,t+.05),hi=Math.min(.95,t+.95),ps=[];for(let k=0;k<=8;k++){const u=lo+(hi-lo)*k/8;ps.push(point(c,u,u-t,.034));}line(ps,color,{opacity:.8});}
     if(pattern==='dots')for(const u of [.25,.5,.75])for(const v of [.25,.5,.75])line([point(c,u-.025,v,.034),point(c,u+.025,v,.034)],color,{opacity:.9});
    }
    function label(c,text,selectedLabel=false){const node=document.createElement('span');node.className='terrain3d-label'+(selectedLabel?' selected':'');node.textContent=text;node.hidden=true;$('terrain3dLabels').append(node);const offset=selectedLabel&&probabilityMode!=='off'?1:after&&selectedLabel?.62:.25;labels.push({node,position:point(c,.5,.5,offset)});}
    function updateRelations(){
     relationOverlay.replaceChildren();relationPaths=[];
     const settings=relationSettings,rel=relationships(selected,lookup),show=$('terrain3dMarkers').checked&&(data.metadata.predictionEnabled||data.metadata.relationsEnabled);
     const visible=show&&settings.enabled;relationOverlay.style.display=visible?'':'none';
     if(visible)for(const c of [...rel.higher,...rel.affected]){
      const a=point(selected,.5,.5,settings.endpointHeight),b=point(c,.5,.5,settings.endpointHeight),mid=a.clone().lerp(b,.5);mid.y=Math.max(a.y,b.y)+settings.arcHeight;
      const points=new T.QuadraticBezierCurve3(a,mid,b).getPoints(56),group=document.createElementNS(svgNS,'g');group.dataset.relation=String(relationPaths.length);relationOverlay.append(group);
      relationPaths.push({points,group,runs:[]});
     }
     requestDraw();
    }
    function drawRelations(){
     relationOverlay.setAttribute('viewBox',`0 0 ${width} ${heightPx}`);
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
        node.setAttribute('d',path);node.setAttribute('fill','none');node.setAttribute('stroke',outline?settings.outlineColor:settings.color);node.setAttribute('stroke-width',settings.width+(outline?2*settings.outlineWidth:0));node.setAttribute('stroke-opacity',Math.max(0,Math.min(1,(outline?settings.outlineOpacity:settings.opacity)*factor)));node.setAttribute('stroke-linecap','round');node.setAttribute('stroke-linejoin','round');node.dataset.layer=outline?'outline':'line';node.dataset.occluded=String(span.hidden);
        if(settings.dashed&&settings.dashLength+settings.dashGap>0){node.setAttribute('stroke-dasharray',settings.dashLength+' '+settings.dashGap);node.setAttribute('stroke-dashoffset',settings.dashOffset+span.offset);}else{node.removeAttribute('stroke-dasharray');node.removeAttribute('stroke-dashoffset');}
       });
      }
     }
    }
    function update(){
     if(disposed)return;cleanupGroup(marks);cleanupGroup(links);labels=[];$('terrain3dLabels').replaceChildren();
     if(!selected.canPlace)after=false;decor.visible=$('terrain3dDecorations').checked;
     const fine=$('terrain3dRelief').checked&&reliefAssets.size>0;relief.visible=fine;coarse.visible=!fine;
     buildProbability();probabilityControls();
     const enabled=data.metadata.predictionEnabled,show=$('terrain3dMarkers').checked;
     const rel=relationships(selected,lookup);
     if(show&&(enabled||data.metadata.relationsEnabled)){
      for(const c of cells){const style=enabled&&riskStyles[riskCategory(c)];if(style)mark(c,style.color,style.alpha,style.pattern);else if(c.higher.length)mark(c,0x60b7f0,.31);}
      for(const c of rel.higher)mark(c,0x79e0b7,.42);
      if(rel.affected.length)mark(selected,0x79e0b7,.38);
      for(const c of rel.higher.slice(0,3))label(c,_t`高格 (${c.x}, ${c.y}) · L${c.level}`);
     }
     line(perimeter(selected,.055,.01),0x8fffaf,{group:links,dashed:true,depthTest:false,opacity:.45});line(perimeter(selected,.06,.01),0x58f495,{group:links});
     if(after){mark(selected,selected.postLand===3?0xff77c6:0x79e0b7,.43);const g=geometry(new T.BoxGeometry(.27,.27,.27)),box=new T.Mesh(g,material({color:0xd9a85b}));box.position.copy(point(selected,.5,.5,.16));marks.add(box);const edges=geometry(new T.EdgesGeometry(g)),edge=new T.LineSegments(edges,new T.LineBasicMaterial({color:0x47311a}));materials.add(edge.material);edge.position.copy(box.position);marks.add(edge);}
     updateRelations();
     const selectedRisk=riskStyles[riskCategory(selected)];
     label(selected,_t`选中 (${selected.x}, ${selected.y}) · L${selected.level}${enabled&&selectedRisk?' · '+selectedRisk.label:''}`,true);
     $('terrain3dTitle').textContent=_t`3D 地形 · (${selected.x}, ${selected.y})`;
     $('terrain3dCrate').disabled=busy||!selected.canPlace;$('terrain3dCrate').setAttribute('aria-pressed',String(after));$('terrain3dCrate').textContent=after?_t('恢复放箱前'):_t('预览放箱后');
     $('terrain3dCrate').title=data.metadata.demonstration==='single'?(selected.canPlace?_t('只比较放箱前后的地面类型，不代表已计算随机落点概率'):_t('此格地面已禁行，请选择 Rough 例外或普通可通行格')):selected.canPlace?_t('预览放箱后'):_t('此格无法预览放箱');
     $('terrain3dMarkers').disabled=!enabled&&!data.metadata.relationsEnabled;
     $('terrain3dDetail').textContent=_t`(${selected.x}, ${selected.y}) · 高度 ${selected.level} · ${description(selected,data.metadata,after)}${selected.occupied?_t(' · 当前有对象占用'):''}`;
     $('terrain3dRelations').replaceChildren();
     const refs=selected.higher.length?selected.higher:selected.affected;
     const prefix=document.createElement('span');prefix.textContent=selected.higher.length?_t('相关高格：'):selected.affected.length?_t('受此高格影响：'):'';$('terrain3dRelations').append(prefix);
     for(const[x,y,l]of refs){const button=document.createElement('button');button.textContent=`(${x}, ${y}) L${l}`;button.disabled=!lookup.has(`${x},${y}`);button.title=button.disabled?_t('位于当前局部范围外，居中或扩大范围后查看'):_t('选中此格');button.onclick=()=>choose(lookup.get(`${x},${y}`));$('terrain3dRelations').append(button);}
     $('terrain3dSource').hidden=true;$('terrain3dSource').textContent='';
     const warnings=data.metadata.missing;
     $('terrain3dWarnings').hidden=!warnings.length;$('terrain3dWarningsText').textContent=warnings.join('\n');
     const counts={current:0,potential:0,zero:0,other:0};for(const c of cells){const category=riskCategory(c);if(category)counts[category]++;}
     for(const category of Object.keys(counts)){$(`terrain3dCount-${category}`).textContent=counts[category];}
     $('terrain3dLegendOther').hidden=!counts.other;
     $('terrain3dLegend').hidden=!enabled;$('terrain3dRiskScope').hidden=true;canvas.setAttribute('aria-label',_t`可旋转的附近地形。${$('terrain3dDetail').textContent}`);requestDraw();
    }
    function choose(c,notify=true){if(!c)return;selected=c;after=false;update();if(notify)onSelect(c.x,c.y);}
    function setCamera(){const focus=target.clone().add(pan),distance=35;camera.position.set(focus.x+distance*Math.cos(pitch)*Math.sin(yaw),focus.y+distance*Math.sin(pitch),focus.z+distance*Math.cos(pitch)*Math.cos(yaw));camera.lookAt(focus);const half=viewHalfSize(data.radius,zoom,width,heightPx);camera.left=-half*width/heightPx;camera.right=half*width/heightPx;camera.top=half;camera.bottom=-half;camera.updateProjectionMatrix();camera.updateMatrixWorld();}
    function draw(){
     frame=0;if(disposed||!dialog.open)return;
     const nextWidth=Math.max(1,stage.clientWidth),nextHeight=Math.max(1,stage.clientHeight),nextRatio=Math.min(devicePixelRatio||1,2);
     if(width!==nextWidth||heightPx!==nextHeight||pixelRatio!==nextRatio){
      width=nextWidth;heightPx=nextHeight;pixelRatio=nextRatio;renderer.setDrawingBufferSize(width,heightPx,pixelRatio);
     }
     setCamera();probabilityLabels.visible=heightPx/(camera.top-camera.bottom)>=22;renderer.render(scene,camera);drawRelations();const placed=[];for(const l of labels){const p=l.position.clone().project(camera);l.node.hidden=Math.abs(p.x)>1.05||Math.abs(p.y)>1.05||Math.abs(p.z)>1;if(l.node.hidden)continue;const w=l.node.offsetWidth,h=l.node.offsetHeight,x=Math.max(w/2+5,Math.min(width-w/2-5,(p.x+1)*width/2));let y=Math.max(h+5,Math.min(heightPx-28,(1-p.y)*heightPx/2));for(const b of placed)if(x+w/2>b.left-4&&x-w/2<b.right+4&&y>b.top-4&&y-h<b.bottom+4)y=b.top-6;if(y<h+4)y=h+4;placed.push({left:x-w/2,right:x+w/2,top:y-h,bottom:y});l.node.style.left=x+'px';l.node.style.top=y+'px';}
    }
    function requestDraw(){if(!frame&&!disposed)frame=requestAnimationFrame(draw);}
    function resize(){requestDraw();}
    function watchResolution(){
     const query=matchMedia(`(resolution: ${devicePixelRatio||1}dppx)`);
     query.addEventListener('change',()=>{resize();watchResolution();},{once:true,signal:events.signal});
    }
    function reset(){yaw=Math.PI/4;pitch=Math.PI/6;zoom=1;pan.set(0,0,0);requestDraw();}
    const pointers=new Map();let previous=null,travel=0;
    const gesture=()=>{const p=[...pointers.values()];return p.length?{x:p.reduce((n,p)=>n+p.x,0)/p.length,y:p.reduce((n,p)=>n+p.y,0)/p.length,n:p.length,d:p.length===2?Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y):0}:null;};
    const listen=(name,fn,options={})=>canvas.addEventListener(name,fn,{...options,signal:events.signal});
    listen('webglcontextrestored',requestDraw);
    listen('contextmenu',e=>e.preventDefault());
    listen('pointerdown',e=>{if(![0,2].includes(e.button))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId);previous=gesture();travel=pointers.size>1?100:0;canvas.classList.add('dragging');});
    listen('pointermove',e=>{if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});const next=gesture();if(previous&&next.n===previous.n){const dx=next.x-previous.x,dy=next.y-previous.y;travel+=Math.abs(dx)+Math.abs(dy);if(next.n===2||e.shiftKey||e.buttons===2){const speed=(camera.right-camera.left)/width;pan.x-=dx*Math.cos(yaw)*speed;pan.z+=dx*Math.sin(yaw)*speed;pan.y+=dy*speed;}else {yaw-=dx*.008;pitch=Math.max(.16,Math.min(1.45,pitch+dy*.006));}if(next.n===2&&previous.d)zoom=Math.max(.45,Math.min(4,zoom*next.d/previous.d));requestDraw();}previous=next;});
    function release(e,cancel=false){if(!pointers.has(e.pointerId))return;pointers.delete(e.pointerId);previous=gesture();if(!pointers.size){canvas.classList.remove('dragging');if(!cancel&&e.button===0&&travel<6){const r=canvas.getBoundingClientRect(),p=new T.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);setCamera();ray.setFromCamera(p,camera);const hit=ray.intersectObjects(pickables.filter(o=>o.parent.visible),false)[0];if(hit)choose(hit.object.userData.faceCells?.[hit.faceIndex]||hit.object.userData.cell);}if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);}}
    listen('pointerup',e=>release(e));listen('pointercancel',e=>release(e,true));
    listen('wheel',e=>{e.preventDefault();zoom=Math.max(.45,Math.min(4,zoom*Math.exp(-e.deltaY*.001)));requestDraw();},{passive:false});
    listen('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){yaw+=(e.key==='ArrowLeft'?-1:1)*Math.PI/12;e.preventDefault();requestDraw();}else if(['ArrowUp','ArrowDown'].includes(e.key)){pitch=Math.max(.16,Math.min(1.45,pitch+(e.key==='ArrowUp'?.1:-.1)));e.preventDefault();requestDraw();}});
    observer=new ResizeObserver(resize);observer.observe(stage);watchResolution();resize();
    return {dispose,update,redraw:requestDraw,updateRelations,refreshProbability,reset,rotate(delta){yaw+=delta;requestDraw();},toggleCrate(){if(selected.canPlace){after=!after;update();}},select(c){if(lookup.has(key(c))&&key(c)!==key(selected))choose(lookup.get(key(c)),false);}};
   }catch(error){dispose();throw error;}
  }
  return {open:show,relationSettings,redraw(){view?.redraw();},refreshRelations(){view?.updateRelations();},refresh(){if(dialog.open)view?.refreshProbability();},select(c){if(dialog.open)view?.select(c);},close(){if(dialog.open)dialog.close();},dispose:close};
 }
 const api={create,height,decorationSurface,bridgeFold,viewHalfSize,relationships,riskCategory,description,probabilityCells,relationDefaults,relationOccluded};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.CrateTerrain3D=api;
})(typeof globalThis!=='undefined'?globalThis:this);
