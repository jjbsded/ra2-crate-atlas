'use strict';
const assert=require('node:assert/strict');
const {mask,polygonRows,alphaRows,draw}=require('./terrain-outline.js');
const ground=mask(96,160);
// Two disjoint components, an enclosed void, and an island inside the void.
// Rows cross both a 32-bit word boundary and the native 128-row strip boundary.
for(let y=96;y<145;y++)ground.add(y<104||y>=136?[0,4,72]:[0,4,16,0,60,72],0,y);
ground.add(polygonRows([[[26,111],[40,111],[40,127],[26,127]]]),0,0);
ground.add(polygonRows([[[75,111],[90,111],[90,127],[75,127]]]),0,0);
const path=[],ctx={save(){},restore(){},translate(){},scale(){},beginPath(){},stroke(){},closePath(){},
 moveTo(x,y){path.push([[x,y]]);},lineTo(x,y){path.at(-1).push([x,y]);}};
draw(ctx,{data:{rendering:{terrainOutline:ground.rings()}},x:0,y:0,scale:1});
assert.equal(path.length,2);
assert.deepEqual(path.map(r=>Math.min(...r.map(p=>p[0]))).sort((a,b)=>a-b),[4,75]);

// An inner row projects above the logical edge. Overlap must leave only the
// combined perimeter, including the new peak and excluding the buried peak.
const delta=polygonRows([[[0,-15],[30,0],[0,15],[-30,0]]]);
const overlap=mask(100,100);
overlap.add(delta,50,45);overlap.add(delta,50,30);
const [outline]=overlap.rings();
assert(outline.some(([x,y])=>Math.abs(x-50)<=2&&y<=16));
assert(outline.every(([x,y])=>!(Math.abs(x-50)<=2&&Math.abs(y-30)<=2)));
const rgba=Uint8Array.from([0,0,0,0, 0,0,0,255, 0,0,0,0, 0,0,0,96]);
assert.deepEqual(alphaRows(rgba,4,1),[0,1,2,0,3,4]);
console.log('PASS exterior terrain contour, disconnected islands, enclosed voids, raised interior row and transparent tile pixels');
