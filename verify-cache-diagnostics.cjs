/* Verify diagnostics against the real field LRU, including promotions and replacement. */
const assert=require('node:assert/strict');
require('./cache-debug.js');
const {create}=require('./buff-field-cache.js');
const debug=globalThis.CrateCacheDebug;
const cache=create({maxBytes:600});
const field={values:new Float32Array(8),positive:new Set()};
const read=()=>debug.snapshot().find(r=>r.name==='buff.fields');

cache.put('a',field);
cache.put('b',field);
assert.equal(read().bytes,576);
assert.equal(cache.get('a'),field);
cache.put('a',field);
assert.equal(read().evicted,0);
cache.put('c',field);
assert.equal(cache.get('b'),null);
assert.equal(read().evictedBytes,288);
assert.equal(read().evicted,1);
cache.clear();
assert.equal(read().entries,0);
assert.equal(read().bytes,0);
assert.equal(read().evicted,1);

const map=new Map([[1,true]]);
debug.track('test.shared',map,4);
debug.track('test.shared',map,4);
assert.equal(debug.snapshot().find(r=>r.name==='test.shared').entries,1);
const same={width:2,height:3};
assert.deepEqual(debug.images([same,same,null]),{entries:1,bytes:24});
console.log('PASS browser cache size, ownership, capacity eviction and invalidation accounting');
