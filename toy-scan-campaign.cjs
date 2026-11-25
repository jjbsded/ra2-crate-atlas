/* Build-time inventory. Follow the same start-of-map projection as browser imports. */
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const parser=require('./toy-live/parser.js'),sprite=require('./toy-live/sprite-state.js');
const [work,live]=process.argv.slice(2);
const stock=new Map();
for(const [version,filename] of JSON.parse(fs.readFileSync(path.join(work,'inputs.json')))){
 if(!stock.has(version))stock.set(version,JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(live,'stock-'+version+'.json.gz')))));
 const {cells,visualObjects,spriteSignatures}=parser.parse(fs.readFileSync(path.join(work,filename)),stock.get(version),version,true,filename,()=>{});
 const tiles=new Map(),sprites=new Map();
 for(const c of cells){
  if(!c.terrainError){if(!tiles.has(c.file))tiles.set(c.file,new Set());tiles.get(c.file).add(c.subTile);}
  for(const overlay of [false,true]){
   const name=overlay?(c.visualOverlay?.[0]??c.overlayName):c.terrain;
   if(!name||overlay&&name==='RUBBLE_OVERLAY')continue;
   const f=overlay?sprite.frame(c):0,key=sprite.key(overlay,name,f,spriteSignatures[name]);
   sprites.set(key,[name,overlay,f,key]);
  }
 }
 fs.writeFileSync(path.join(work,filename+'.json'),JSON.stringify({
  tiles:[...tiles].flatMap(([file,subs])=>[...subs].map(n=>[file,n])),sprites:[...sprites.values()],
  objects:visualObjects.map(({id,key})=>[id,key])}));
}
