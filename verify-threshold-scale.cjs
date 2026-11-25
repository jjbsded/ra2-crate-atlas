'use strict';
const assert=require('node:assert/strict'),S=require('./threshold-scale');
const near=(a,b)=>assert(Math.abs(a-b)<1e-10,`${a} != ${b}`);
const values=[0,1,1.11,1.12,1.21,3.01,9.99],copy=values.slice(),s=S.build(values);
assert.deepEqual(values,copy);assert.equal(s.count,4);near(s.median,2.1);near(s.maximum,9.99);
for(const [p,v]of [[0,0],[5,.5],[10,1],[30,1.55],[50,2.1],[75,6.045],[100,9.99]]){near(s.at(p),v);near(s.position(v),p);}
assert.equal(S.build([...values,...Array(5000).fill(1.11)]).median,s.median,'Occurrence counts cannot bias the median');
near(S.build([1.1,1.2]).median,1.15);near(S.build([1.1,1.2,3]).median,1.2);
near(S.build([1.01,1.04,2]).median,1.5);assert.equal(S.build([1.01,1.04,2]).count,2,'Filter >1 before rounding, then deduplicate');
const abs=S.build([-.1,-2,-3,6],{absolute:true});near(abs.median,3);near(abs.maximum,6);
for(const a of [[],[0],[.3,.7,1],[1.01],[1.05],[2,2,2],values]){const scale=S.build(a);let previous=0;for(let p=0;p<=100;p+=.1){const v=scale.at(p);assert(v>=previous-1e-12);near(scale.at(scale.position(v)),v);previous=v;}near(scale.at(10),1);near(scale.at(50),scale.median);near(scale.at(100),scale.maximum);}
near(s.position(1e6),100);const work=S.steps(Array(3000).fill(2));let yields=0,part;do{part=work.next();if(!part.done)yields++;}while(!part.done);assert(yields>=5);
const rounded=S.build([1.478,3.43,8.327],{baseMultiplier:1.5,displayed:v=>Math.round(v*10)/10});
near(rounded.at(10),1.5);near(rounded.position(1.5),10);near(rounded.at(100),8.3);
console.log('PASS threshold scale: three linear segments, rounded/deduplicated median, even median, absolute differences, inverse mapping, empty/degenerate distributions and cooperative traversal');
