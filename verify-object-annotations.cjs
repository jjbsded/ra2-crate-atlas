'use strict';
const assert=require('node:assert/strict'),A=require('./object-annotations.js');
const source={rules:{GENERAL:{REFUNDPERCENT:'40%'},AUDIOVISUAL:{CONDITIONYELLOW:'60%',CONDITIONRED:'20%'},
 DEPOT:{COST:'901',STRENGTH:'1000'},TANK:{COST:'500',SOYLENT:'280',UNSELLABLE:'yes'},SOLDIER:{COST:'200',UNSELLABLE:'yes'}},
 art:{DEPOT:{FOUNDATION:'Custom','FOUNDATION.0':'0,0','FOUNDATION.1':'2,2',HEIGHT:'2',BUILDUP:'DEPOTMK'}}};
const depot={category:'STRUCTURES',type:'DEPOT',x:10,y:10,fields:['','',140]};
const infantry={category:'INFANTRY',type:'SOLDIER',x:11,y:11,fields:['','',40,'','',3]};
const tank={category:'UNITS',type:'TANK',x:12,y:12,placed:true};
const layout=A.build([depot,infantry,tank],source);
assert.deepEqual([...layout.prices.values()],[{x:10,y:10,cost:901,sale:360,count:1,unsellable:0,unavailableSale:0},
 {x:11,y:11,cost:200,sale:0,count:1,unsellable:1,unavailableSale:80}]);
const pricedTank={...tank,placed:false},anchorTank={...pricedTank,x:10,y:10};
const crowded=A.build([depot,infantry,anchorTank,pricedTank],source);
assert.deepEqual(crowded.prices.get('11,11'),{x:11,y:11,cost:1101,sale:360,count:2,unsellable:1,unavailableSale:80});
assert.equal(crowded.prices.size,3,'Do not relocate into holes in a custom foundation');
const regular={...source,art:{DEPOT:{...source.art.DEPOT,FOUNDATION:'3x3'}}};
assert.equal(A.build([infantry,depot],regular).prices.get('10,11').cost,901,'Prefer the nearest free cell, using visual order for ties');
const anchors=A.build([infantry,depot],regular).buildingPrices;
assert.deepEqual([...anchors.get('12,12')],['10,11']);
assert(!anchors.has('13,12'));
const eligible=new Set(['11,11','10,12']);
assert.equal(A.build([depot,infantry],regular,eligible).prices.get('10,12').cost,901,'Skip cells outside the map');
assert.equal(A.build([depot],regular).prices.get('11,11').cost,901,'A free center stays at the center');
assert.deepEqual([...A.build([{...depot,isRubble:true},infantry,{...tank,placed:false}],source).prices.values()],
 [{x:11,y:11,cost:200,sale:0,count:1,unsellable:1,unavailableSale:80},{x:12,y:12,cost:500,sale:280,count:1,unsellable:0,unavailableSale:0}]);
assert.equal(layout.health.length,3);assert.equal(layout.yellow,.6);assert.equal(layout.red,.2);
assert.equal(A.labelsVisible(.8),false);assert.equal(A.labelsVisible(.9),true);
const frames=[],ctx={save(){},restore(){},translate(){},scale(){},drawImage(im,x,y){frames.push([x,y]);}};
const view={x:0,y:0,scale:1,lookup:new Map([['10,10',{px:120,py:120}],['11,11',{px:120,py:150}],['12,12',{px:120,py:180}]])};
const area={x:0,y:0,w:250,h:270},atlas={naturalWidth:112};
A.drawHealth(ctx,view,area,layout,atlas,{scene:'all'});
assert(frames.some(([x,y])=>x===32&&y===0),'damaged building uses a yellow sloping pip');
assert(frames.some(([x,y])=>x===96&&y===0),'damaged infantry uses a red horizontal pip');
assert(frames.some(([x,y])=>x===36&&y===16),'infantry uses the short backdrop');
const fullFrameCount=frames.length;
frames.length=0;A.drawHealth(ctx,view,area,layout,atlas,{scene:'units'});assert.equal(frames.length,18);
frames.length=0;A.drawHealth(ctx,view,area,layout,atlas,{scene:'units',damagedOnly:true});assert.equal(frames.length,0);
A.drawHealth(ctx,view,area,layout,atlas,{scene:'all',damagedOnly:true});assert.equal(frames.length,fullFrameCount-18);
frames.length=0;A.drawHealth(ctx,view,area,layout,atlas,{scene:'off'});assert.equal(frames.length,0);
const mapObjects=[
 {category:'STRUCTURES',type:'MODWALL',x:10,y:10,fields:['','',128]},
 {category:'STRUCTURES',type:'GATE',x:11,y:10,fields:['','',128]},
 {category:'STRUCTURES',type:'HIDDENLIGHT',x:12,y:10,fields:['','',128]},
 {category:'STRUCTURES',type:'STREETLIGHT',x:13,y:10,fields:['','',128]},
 {category:'OVERLAY',type:'MODFENCE',x:14,y:10}
];
const mapSource={rules:{MODWALL:{WALL:'yes',COST:'100',IMAGE:'WALLART'},GATE:{GATE:'yes',COST:'250',UNSELLABLE:'yes'},
 HIDDENLIGHT:{INVISIBLEINGAME:'yes',COST:'100',IMAGE:'STREETLIGHT'},STREETLIGHT:{},MODFENCE:{WALL:'yes',COST:'50'}},
 art:{WALLART:{TOOVERLAY:'MODFENCE'},STREETLIGHT:{FOUNDATION:'1x1'}}};
const annotated=A.build(mapObjects,mapSource);
assert.deepEqual(annotated.health.map(o=>o.x),[11,13]);
assert.deepEqual([...annotated.prices.keys()],['11,10','13,10']);
assert.deepEqual(annotated.prices.get('11,10'),{x:11,y:10,cost:250,sale:0,count:1,unsellable:1,unavailableSale:125});
const specialSource={rules:{FREE:{UNSELLABLE:'yes',IMAGE:'FREEART'},BUNKER:{UNSELLABLE:'yes',COST:'200'},
 NOANIM:{UNSELLABLE:'yes',COST:'400'},CIVIL:{COST:'250'},FIREWALL:{COST:'100',FIRESTORMWALL:'yes'},TANK:source.rules.TANK},
 art:{FREEART:{BUILDUP:'FREEMK'},BUNKER:{BUILDUP:'BUNKMK'},NOANIM:{BUILDUP:'<none>'}}};
const special=A.build([
 {category:'STRUCTURES',type:'FREE',x:9,y:10},
 {category:'STRUCTURES',type:'BUNKER',x:10,y:10},
 {category:'STRUCTURES',type:'NOANIM',x:10,y:10},
 {...tank,x:10,y:10,placed:false},
 {category:'STRUCTURES',type:'NOANIM',x:11,y:10},
 {category:'STRUCTURES',type:'CIVIL',x:12,y:10},
 {category:'STRUCTURES',type:'FIREWALL',x:13,y:10},
 {category:'INFANTRY',type:'TANK',x:14,y:10}
],specialSource).prices;
assert.equal(special.get('9,10').conditionalSale,0);
assert.equal(special.get('10,10').conditionalSale,100);
assert.equal(special.get('10,10').sale,280);
assert.equal(special.get('11,10').conditionalSale,undefined);
assert.equal(special.get('12,10').unavailableSale,125);
assert.equal(A.saleAmount(special.get('12,10')),0);
assert.equal(A.saleAmount(special.get('13,10')),50);
const lookup=new Map([...special].map(([key,p])=>[key,{x:p.x,y:p.y,px:p.x*30,py:(p.x+p.y)*15}]));
const data={metadata:{}},ranks=require('./cell-rankings.js').create({getState:()=>({data,lookup}),getPrices:()=>special});
ranks.setActive('sale');
assert.deepEqual(ranks.status.result.keys,[5130,5133,5129]);
assert.deepEqual(ranks.status.result.values,{5130:380,5133:50,5129:0});
assert.deepEqual([...ranks.status.result.conditionalKeys],[5129,5130]);
ranks.setActive('cost');assert(!ranks.status.result.keys.includes(5129));
assert.equal(ranks.status.result.conditionalKeys.size,0);
console.log('PASS footprint centers, same-cell prices, live placement/rubble, refund rules and native health pip frames');
const rankSource={...source,version:'directory',insignia:{images:['veteran','elite'],byType:{SOLDIER:{1:0},TANK:{2:1}}}};
const veteran={...infantry,fields:['','',256,11,11,2,'Guard',64,'None',1]};
const elite={...tank,category:'AIRCRAFT',onBridge:true,fields:['','',256,12,12,64,'Guard','None',2]};
const insignias=A.build([veteran,elite,{...depot,fields:[0,0,256,0,0,0,0,0,2]},tank,infantry],rankSource);
assert.deepEqual(insignias.ranks.map(o=>[o.sprite.index,o.dx,o.dy]),[[0,20,2],[1,10,6]]);
const rankDraws=[],context={save(){},restore(){},drawImage(...args){rankDraws.push(args);}};
const rankView={scale:1,x:0,y:0,lookup:new Map([['11,11',{px:50,py:50}],['12,12',{px:70,py:90,bridge:{kind:'high'}}]])};
const extent={x:0,y:0,w:150,h:150},icons=[{naturalWidth:16,naturalHeight:16},{naturalWidth:24,naturalHeight:18}];
A.drawRanks(context,rankView,extent,insignias,icons,'off');assert.equal(rankDraws.length,0);
A.drawRanks(context,rankView,extent,insignias,icons,'units');assert.deepEqual(rankDraws.map(d=>d.slice(5)),[[68,27,24,18]]);
A.drawRanks(context,rankView,extent,insignias,icons,'all');assert.deepEqual(rankDraws[1].slice(5),[62,44,16,16]);
assert.equal(A.build([elite],{...source,version:'yr'}).ranks[0].sprite.frame,15);
assert.equal(A.build([veteran],{...source,version:'ra2'}).ranks[0].sprite.frame,13);
assert.equal(A.build([veteran],{...rankSource,insignia:{images:[],byType:{}}}).ranks.length,0);
console.log('PASS map and copied unit ranks, rookie/building exclusion, bridge/subcell anchors, scene filters and stock versus MOD art');
const lampRules={IMAGE:'POLE',LIGHTINTENSITY:'.01',LIGHTREDTINT:'50% ; custom',LIGHTGREENTINT:'0,01',LIGHTBLUETINT:'1'};
const lampSource={rules:{HIDDEN:{...lampRules,INVISIBLEINGAME:'yes'},POLE:lampRules,TRIGGER:{IMAGE:'NONE'}},art:{}};
const lampObject={category:'STRUCTURES',type:'HIDDEN',x:5,y:9};
const lampLayout=A.build([lampObject,{...lampObject,x:7,placed:true},{...lampObject,type:'POLE'},
 {...lampObject,type:'TRIGGER'},{...lampObject,isRubble:true}],lampSource);
assert.deepEqual(lampLayout.lamps.map(l=>[l.x,l.y,l.marker.color]),[[5,9,'rgb(128,0,255)'],[7,9,'rgb(128,0,255)']]);
assert.equal(A.lampMarker(lampSource,'HIDDEN'),lampLayout.lamps[0].marker);
assert.equal(A.lampMarker(lampSource,'POLE'),null);
console.log('PASS invisible native and copied lights share their configured RGB marker');
