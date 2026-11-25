/* Logical region borders retain visible terrain contours, never whole cells. */
'use strict';
const assert=require('node:assert/strict'),R=require('./region-statistics.js'),M=require('./map-renderer.js'),A=require('./region-auto.js');
const diamond=[[0,-15],[30,0],[0,15],[-30,0]],closed=[...diamond,diamond[0]],key=(x,y)=>x*1024+y;
const count=members=>[...members].reduce((sum,k)=>sum+R.boundaryMask(members,k).toString(2).replace(/0/g,'').length,0);
assert.equal(count(new Set([key(1,1)])),4);
assert.equal(count(new Set([key(1,1),key(2,1)])),6,'The two shared sides disappear');
assert.equal(count(new Set([key(1,1),key(2,1),key(1,2),key(2,2)])),8,'No internal grid lines in a 2x2 region');
const ring=new Set();for(let x=1;x<=3;x++)for(let y=1;y<=3;y++)if(x!==2||y!==2)ring.add(key(x,y));assert.equal(count(ring),16,'Exterior and hole boundaries both remain');
assert.deepEqual(R.boundarySides([closed]).map(side=>side.length),[1,1,1,1]);
for(const slope of [1,2,3,4,5,6,7,8]){
 const corners=A.ramps[slope],polygon=[[0,-15-15*corners[0]],[30,-15*corners[1]],[0,15-15*corners[2]],[-30,-15*corners[3]]];
 assert.deepEqual(R.boundarySides([[...polygon,polygon[0]]],corners).map(side=>side.length),[1,1,1,1],'Terrain slope '+slope);
}
const partial={surface:[diamond],visibleSurface:[[diamond[0],diamond[1],diamond[2]]],surfaceVisibility:.5};
const visible=M.outlineParts(partial).visible,parts=R.boundarySides(visible);
assert(parts[0].length&&parts[1].length);for(const side of parts.slice(2))assert(side.reduce((sum,[a,b])=>sum+Math.hypot(a[0]-b[0],a[1]-b[1]),0)<=1.5,'Only the renderer\'s subpixel corner tolerance can reach an occluded side');
for(const side of parts)for(const [a,b]of side)assert(a[0]>=-1.31&&b[0]>=-1.31,'Clipping never adds the triangular cut as a region edge');
const many=new Set();for(let x=1;x<=200;x++)for(let y=1;y<=200;y++)many.add(key(x,y));const at=performance.now();assert.equal(count(many),800);console.log('PASS exact logical sides, holes, slopes, occlusion and 40,000-cell boundary scan:',(performance.now()-at).toFixed(1),'ms');
