'use strict';
const assert=require('node:assert/strict'),S=require('./selection-probability.js'),C=require('./sea-land-connections.js'),R=require('./map-renderer.js'),D=require('./probability-display.js'),{createCanvas}=require('@napi-rs/canvas');
assert.deepEqual(S.defaults,{outerEnabled:true,outerWidth:4,outerColor:'#174bba',outerDashed:true,innerEnabled:true,innerWidth:2,innerColor:'#76cfff',innerDashed:true});
assert.deepEqual(C.defaults,{landColor:'#44fe10',landOpacity:.35,waterColor:'#75adf5',waterOpacity:.35,lineOpacity:.8,lineWidth:3});
const box={x:100,y:100,w:100,h:22},point=(x,y,screenScale=1)=>({x,y,screenScale}),defaults=S.badgeDefaults;
assert.equal(S.badgeOpacity(box,null),.85);assert.equal(S.badgeOpacity(box,point(150,110)),0);assert.equal(S.badgeOpacity(box,point(225,110)),.85);
let previous=0;for(let x=201;x<=225;x++){const value=S.badgeOpacity(box,point(x,110));assert(value>=previous);previous=value;}
assert.equal(S.badgeOpacity(box,point(212.5,110,2)),S.badgeOpacity(box,point(225,110)),'distance uses CSS pixels, independent of map resolution');
assert.equal(S.badgeOpacity(box,point(150,110),{...defaults,badgeFadeEnabled:false}),.85);
assert.equal(S.badgeOpacity(box,point(150,110),{...defaults,badgeFadeRadius:0}),.85);
assert.equal(S.badgeOpacity(box,{x:NaN,y:100}),.85);
const raw={...defaults,badgeOpacity:1.7,badgeNearOpacity:1.2,badgeFadeRadius:1200};assert.equal(S.badgeOpacity(box,null,raw),1);assert.equal(raw.badgeOpacity,1.7,'only Canvas output is legalized; debug settings are not capped');
const anchor={x:250,y:200,left:220,right:280,top:185,bottom:215},size={w:100,h:22},area={x:0,y:0,w:500,h:400},normal=S.badgePosition(anchor,size,area,[]),label={x:normal.x+normal.w-5,y:normal.y,w:40,h:22};
assert.equal(normal.y+normal.h,anchor.top-defaults.badgeGap);const avoided=S.badgePosition(anchor,size,area,[label]);assert.notDeepEqual(avoided,normal,'badge avoids overlapping labels');assert.equal(avoided.count,0);
const crowded=[{x:195,y:100,w:110,h:65},{x:290,y:180,w:120,h:40},{x:195,y:230,w:110,h:65},{x:80,y:180,w:120,h:40}],far=S.badgePosition(anchor,size,area,crowded);assert.equal(far.count,0,'additional rings find space when all four near positions overlap');
const shape=[[[0,-15],[30,0],[0,15],[-30,0]]],cell=(x,y,more={})=>({x,y,px:250+(x-y)*30,py:150+(x+y)*15,level:0,slope:0,land:0,terms:[[0,1]],status:'crate',usable:true,terrain:null,higher:[],surface:shape,visibleSurface:shape,...more}),selected=cell(1,1,{terms:[],status:'retry'}),target=cell(2,1);
const data={cells:[selected,target],metadata:{},rendering:{origin:[250,150],width:500,height:400,missingSprites:[]},probability:{sampleCount:9,exact:{denominator:'9',coefficients:[{n:1,r:0,numerator:'1'}]}}},view={data,cells:data.cells,lookup:new Map(data.cells.map(c=>[c.x+','+c.y,c])),x:0,y:0,scale:2,selected,outgoing:{key:513,retryHere:false,destinations:[{cell:target,key:514,transferProbability:.13}]}};
const image=createCanvas(700,700),ctx=image.getContext('2d'),calls=[],stroke=ctx.stroke.bind(ctx),fillText=ctx.fillText.bind(ctx),options={scene:'off',filter:'all',heatmap:false,values:true,baselineValues:true,players:false,selectionBadge:{...defaults},regionLabels:ctx=>ctx.fillText('region label',100,100),unitBuffLayer:ctx=>ctx.fillText('unit label',100,120)};
ctx.stroke=(...args)=>{if(ctx.strokeStyle.toLowerCase()==='#46e86f')calls.push('arms');return stroke(...args);};ctx.fillText=(text,...args)=>{calls.push(String(text));return fillText(text,...args);};
const result=R.render(ctx,view,{x:0,y:0,w:700,h:700},D.map(data),options),arm=calls.indexOf('arms');assert(arm>=0);for(const label of ['region label','unit label','1.0×','(13%)','选中 1, 1'])assert(calls.indexOf(label)>arm,label+' must paint above green arms');
assert.equal(result.selectionBadge.opacity,.85);assert.equal(result.selectionBadge.count,0,'two-line destination text participates in badge avoidance');
const rectangles=S.render(ctx,view,{x:0,y:0,w:700,h:700},D.map(data),options,R.surface);
assert.equal(rectangles.length,2,'both the transfer origin and destination reserve space');
assert(calls.includes('0×(转移)'));assert(rectangles[1].h>rectangles[0].h,'the two-line destination reserves extra height');
const near=R.render(ctx,view,{x:0,y:0,w:700,h:700},D.map(data),{...options,selectionPointer:point(result.selectionBadge.x+4,result.selectionBadge.y+4)});assert.equal(near.selectionBadge.opacity,0);assert.equal(near.selectionBadge.x,result.selectionBadge.x);assert.equal(near.selectionBadge.y,result.selectionBadge.y,'fading cannot move the tooltip and cause pointer feedback');
selected.marked=true;calls.length=0;R.render(ctx,view,{x:0,y:0,w:700,h:700},D.map(data),{...options,markers:true});assert(calls.lastIndexOf('!')>calls.indexOf('arms'),'overlapping cached risk labels are restored above green arms');selected.marked=false;
function badgePixel(pointer){const canvas=createCanvas(700,700),context=canvas.getContext('2d');context.fillStyle='#dcdcdc';context.fillRect(0,0,700,700);const value=R.render(context,view,{x:0,y:0,w:700,h:700},D.map(data),{...options,selectionPointer:pointer});return {badge:value.selectionBadge,pixel:[...context.getImageData(Math.round(value.selectionBadge.x+8),Math.round(value.selectionBadge.y+8),1,1).data]};}
const farPixel=badgePixel(null),closePixel=badgePixel(point(farPixel.badge.x+8,farPixel.badge.y+8));for(let i=0;i<3;i++)assert(Math.abs(farPixel.pixel[i]-([23,44,54][i]*.85+220*.15))<3,'all tooltip pixels use base alpha');assert(closePixel.pixel[0]>farPixel.pixel[0],'nearby pointer reveals more of the background');assert.equal(closePixel.pixel[3],255);
console.log('PASS frozen screenshot settings, distance alpha/CSS scaling, no debug caps, padded/ring avoidance, two-line bounds, green-arm label order and stable badge geometry');
