/* Real decoded pixels, optional ground references, stale work and recovery. */
'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),{createCanvas,loadImage}=require('@napi-rs/canvas');
let decoded=0,hold=null;
class TestImage{set src(value){this.source=value;}async decode(){decoded++;if(hold)await hold;const image=await loadImage(this.source),canvas=createCanvas(image.width,image.height);canvas.getContext('2d').drawImage(image,0,0);return Object.assign(this,{canvas});}}
// The browser accepts HTMLImageElement; this test substitutes a real Canvas
// after decode so the native test rasterizer can inspect the same pixels.
const context={console,clearTimeout,setTimeout,performance,Image:TestImage,document:{createElement:()=>createCanvas(1,1)},CrateMapArtwork:require('./map-artwork.js')};
vm.createContext(context);let source=fs.readFileSync('simulation-visual.js','utf8').replace('diagnostics.decoded++;return image;','diagnostics.decoded++;return image.canvas||image;');vm.runInContext(source,context);
const color=value=>{const c=createCanvas(8,8);c.getContext('2d').fillStyle=value;c.getContext('2d').fillRect(0,0,8,8);return c;},url=value=>color(value).toDataURL('image/png');
let state={image:color('#888'),objectImage:color('#888')},paints=0;
for(const image of [state.image,state.objectImage])image.prepareThumbnail=(crop,size)=>{const out=createCanvas(...size),ctx=out.getContext('2d');ctx.imageSmoothingEnabled=size[0]/crop[2]<1;ctx.drawImage(image,...crop,0,0,...size);return Promise.resolve(out);};
const visual=context.CrateSimulationVisual.create({getState:()=>state,schedule(){},onPaint(){paints++;}}),packet=(key,objects,ground)=>({patches:[{box:[0,0,8,8],groundKey:key,ground,objects}],done:1,total:1,plan:{}});
const pixels=image=>{const c=createCanvas(8,8);context.CrateMapArtwork.draw(c.getContext('2d'),image,0,0,8,8);return Buffer.from(c.getContext('2d').getImageData(0,0,8,8).data);};
(async()=>{
 const ground=url('#c7af8d'),red=url('red'),blue=url('blue');
 assert(await visual.installTiles(packet('g',red,ground),()=>true));assert.equal(decoded,2);
 const frozen=state.objectImage.snapshot(),before=pixels(frozen);
 const crop=[-1.25,-.5,10.5,9],size=[19,13],pendingThumbnail=state.objectImage.prepareThumbnail(crop,size);
 assert(await visual.installTiles(packet('g',blue),()=>true));assert.equal(decoded,3,'Unchanged ground is not decoded again');
 assert(pixels(state.objectImage).equals(pixels(color('blue'))));assert(pixels(frozen).equals(before),'Previously frozen pixels never change');
 const thumbnail=await pendingThumbnail,expected=createCanvas(...size);context.CrateMapArtwork.draw(expected.getContext('2d'),frozen,...crop,0,0,...size);assert(Buffer.from(thumbnail.getContext('2d').getImageData(0,0,...size).data).equals(Buffer.from(expected.getContext('2d').getImageData(0,0,...size).data)),'Async thumbnail must use its captured patch revision and sampling phase');
 const current=await state.objectImage.prepareThumbnail(crop,size);expected.getContext('2d').clearRect(0,0,...size);context.CrateMapArtwork.draw(expected.getContext('2d'),state.objectImage,...crop,0,0,...size);assert(Buffer.from(current.getContext('2d').getImageData(0,0,...size).data).equals(Buffer.from(expected.getContext('2d').getImageData(0,0,...size).data)),'Async thumbnail must composite all current patches');
 // Compare an edited layer at fractional opacity with a single blend of
 // its opaque raster, including a cropped and enlarged export.
 for(const image of [state.objectImage,frozen]){
  const width=1101,height=31,flat=createCanvas(width,height),direct=createCanvas(width,height),expected=createCanvas(width,height);
  const paint=(canvas,alpha)=>{
   const ctx=canvas.getContext('2d');ctx.setTransform(1.25,0,0,1.25,-.5,1.25);ctx.globalAlpha=alpha;
   context.CrateMapArtwork.draw(ctx,image,-.25,1,8,6,0,0,900,21);
  };
  paint(flat,1);
  for(const canvas of [direct,expected]){const ctx=canvas.getContext('2d');ctx.fillStyle='#246';ctx.fillRect(0,0,width,height);}
  const ctx=expected.getContext('2d');ctx.globalAlpha=.5;ctx.drawImage(flat,0,0);paint(direct,.5);
  const rgba=c=>c.getContext('2d').getImageData(0,0,width,height).data,a=rgba(direct),b=rgba(expected);
  assert(a.every((v,i)=>Math.abs(v-b[i])<=1),'Edited artwork opacity applies once across crops and tile boundaries');
 }
 assert.equal(visual.diagnostics.groundHits,1);
 await assert.rejects(()=>visual.installTiles(packet('missing',red),()=>true),{code:'ART_GROUND_MISSING'});
 visual.clearGrounds();assert(await visual.installTiles(packet('missing',red,ground),()=>true));
 const count=paints;let release;hold=new Promise(resolve=>release=resolve);
 const obsolete=visual.installTiles(packet('obsolete',blue,ground),()=>true);visual.reset();release();assert.equal(await obsolete,false);hold=null;
 assert.equal(paints,count);assert.equal(visual.groundKeys().length,0,'Resetting during decode cannot repopulate old checkpoints');
 assert(pixels(frozen).equals(before));
 for(let i=0;i<514;i++)await visual.installTiles(packet('g'+i,red,ground),()=>true);
 assert.equal(visual.groundKeys().length,512);assert(!visual.groundKeys().includes('g0'));
 const n=decoded;assert.equal(await visual.installTiles(packet('stale',blue,ground),()=>false),false);assert.equal(decoded,n);
 // Place a transparent deletion across a native-block boundary and leave an
 // opaque feature next to it. Resampling must match the independently edited map.
 const width=1050,height=20,base=createCanvas(width,height),sourceCtx=base.getContext('2d');
 sourceCtx.fillStyle='red';sourceCtx.fillRect(0,0,width,height);
 const replacement=createCanvas(80,height),rc=replacement.getContext('2d');
 rc.fillStyle='lime';rc.fillRect(25,2,11,15);
 const clean=createCanvas(width,height),cc=clean.getContext('2d');
 cc.drawImage(base,0,0);cc.clearRect(480,0,80,height);cc.drawImage(replacement,480,0);
 const scene={image:base,objectImage:base},edit=context.CrateSimulationVisual.create({getState:()=>scene,schedule(){},onPaint(){}});
 const png=replacement.toDataURL('image/png');
 await edit.installTiles({patches:[{box:[480,0,80,height],ground:png,objects:png}],done:1,total:1},()=>true);
 for(const opacity of [1,.5]){
  const render=image=>{
   const c=createCanvas(315,12),ctx=c.getContext('2d');ctx.fillStyle='#246';ctx.fillRect(0,0,c.width,c.height);
   ctx.globalAlpha=opacity;context.CrateMapArtwork.draw(ctx,image,18.5,1.75,1000,18,1,0,309,10);
   return ctx.getImageData(0,0,c.width,c.height).data;
  };
  const actual=render(scene.objectImage),expected=render(clean);
  assert(actual.every((v,i)=>Math.abs(v-expected[i])<=2),'Transparent deletions and partial draws must match a clean map across adjacent blocks');
 }
 console.log('PASS decoded tile pixels, async thumbnail revision/pixel parity, opacity, transparent deletions, fractional zoom, frozen snapshots, missing-reference recovery, stale/reset safety and bounded LRU');
})().catch(error=>{console.error(error);process.exitCode=1;});
