'use strict';
const assert=require('node:assert/strict'),M=require('./display-modes.js');
assert.deepEqual(M.order,['crate','buff','units','price','off']);
for(let i=0;i<M.order.length;i++){const mode=M.order[i];assert.equal(M.next(mode),M.order[(i+1)%M.order.length]);assert.equal(M.next(mode,-1),M.order.at(i-1));assert.equal(M.next(M.next(mode),-1),mode);}
assert.equal(M.next('crate',1,['crate','off']),'off');assert.equal(M.next('crate',-1,['crate','off']),'off');
const events={},button={disabled:false,addEventListener(name,fn){events[name]=fn;},click(){this.onclick();}};let direction=0;M.bind(button,d=>direction+=d);button.click();assert.equal(direction,1);
let prevented=0,stopped=0;const event={preventDefault(){prevented++;},stopPropagation(){stopped++;}};button.oncontextmenu(event);assert.equal(direction,0);assert.equal(prevented,1);assert.equal(stopped,1);button.disabled=true;button.click();button.oncontextmenu(event);assert.equal(direction,0);button.disabled=false;M.reverseToggle(button);events.contextmenu(event);assert.equal(direction,1);
console.log('PASS five-state forward/reverse order, reduced states, disabled controls and reversible two-state buttons');
