'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.SIM_BASE||'http://127.0.0.1:8767/';
const edition=process.env.SIM_EDITION||'full';
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1600,height:1000}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const table=page.locator('#regionTable'),picker=page.locator('.region-column-picker');
  async function openMap(){
   await page.goto(base+'maps.html');
   if(edition==='full'){
    await page.locator('#loadHeck').click();await page.locator('#officialMapList button').first().waitFor();
    await page.locator('#officialMapSearch').fill('xmp32s8.map');await page.locator('#officialMapList button').first().dblclick();
   }
   await page.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy&&document.querySelectorAll('#regionRows>tr').length>2,null,{timeout:120000});
   await idle();
  }
  async function idle(){
   await page.waitForFunction(()=>{const v=window.CrateMapViewer;return v&&!v.state.regionPending&&!v.state.unitBuffPending&&!v.regionRefresh.pending&&!v.regionRefresh.thumbnails.pending;},null,{timeout:90000});
  }
  const renders=()=>page.evaluate(()=>CrateMapViewer.regionRefresh.thumbnails.renders);
  const groups=()=>table.locator('thead tr:first-child th').evaluateAll(heads=>heads.map(h=>h.dataset.dragColumn));
  const column=k=>table.locator('thead [data-drag-column="'+k+'"]');
  const choice=async(k,on)=>{
   await picker.locator('summary').click();
   await picker.locator('[data-column-choice="'+k+'"]').setChecked(on);
   await picker.locator('summary').click();
  };
  const key=async(k,way,metric)=>{
   const th=column(k),target=metric?th.locator('[data-sort-metric="'+metric+'"]'):th.locator('button').first();
   await target.focus();await page.keyboard.press('Alt+Arrow'+way);
  };
  // This sequence reorders visible locator and average columns, then hides them.
  await page.addInitScript(()=>{
   const key='crate-atlas.region-table.v1';
   if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify({hidden:[],compact:false}));
  });
  await openMap();
  const initial=await groups();
  await choice('land.average',false);
  await key('group:land','Right');
  const moved=await groups();console.log('hidden last child; Alt+Right',JSON.stringify(moved));
  assert.deepEqual(moved,[...initial.slice(0,2),'group:sea','group:land',...initial.slice(4)]);
  await choice('land.average',true);await choice('land.total',false);
  await key('group:land','Left');const restored=await groups();
  console.log('hidden first child; Alt+Left',JSON.stringify(restored));
  assert.deepEqual(restored,initial);
  await choice('land.total',true);
  await key('name','Right','name');
  const focus=await page.evaluate(()=>document.activeElement.dataset.sortMetric);
  const tab=await column('preview').evaluate(h=>h.tabIndex);
  console.log('focus after moving Name, locator tabIndex',focus,tab);
  assert.equal(focus,'name');assert.equal(tab,0);
  await column('preview').focus();await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await column('preview').evaluate(el=>el===document.activeElement),true);
  await page.keyboard.press('Alt+ArrowRight');
  assert.equal(await column('preview').evaluate(el=>el===document.activeElement),true);
  await column('group:land').dragTo(column('group:sea'));
  const leaves=await table.locator('tbody tr:first-child [data-column]').evaluateAll(nodes=>nodes.map(n=>n.dataset.column));
  assert.deepEqual(leaves,await page.evaluate(()=>JSON.parse(localStorage.getItem('crate-atlas.region-table.v1')).order));
  await key('land.total','Right');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.sortMetric),'land.total');
  // Move a single metric far away, hide it, then move across its visible sibling.
  await column('land.average').dragTo(column('hover.average'));
  await choice('land.average',false);
  const previous=await groups(),at=previous.indexOf('group:land'),neighbor=previous[at-1];
  await key(neighbor,'Right');const swapped=[...previous];
  [swapped[at-1],swapped[at]]=[swapped[at],swapped[at-1]];
  assert.deepEqual(await groups(),swapped);
  await choice('land.average',true);
  const headingOrder=await table.locator('thead tr:first-child th').evaluateAll(nodes=>{
   const lower=[...nodes[0].closest('thead').rows[1].cells];let at=0;
   return nodes.flatMap(h=>h.dataset.column?[h.dataset.column]:lower.slice(at,at+=h.colSpan).map(c=>c.dataset.column));
  });
  const bodyOrders=await table.locator('tbody tr').evaluateAll(rows=>rows.map(row=>[...row.cells].filter(c=>!c.hidden).map(c=>c.dataset.column)));
  for(const order of bodyOrders)assert.deepEqual(order,headingOrder);
  await page.evaluate(()=>{
   window.cellMoves=0;
   window.moveObserver=new MutationObserver(records=>{
    for(const r of records)if(r.target.matches('tbody tr'))window.cellMoves+=[...r.addedNodes].filter(n=>n.nodeName==='TD').length;
   });
   moveObserver.observe(document.querySelector('#regionRows'),{subtree:true,childList:true});
  });
  await choice('preview',false);await idle();
  const cellMoves=await page.evaluate(()=>{moveObserver.disconnect();return window.cellMoves;});
  console.log('table cells reinserted on hide',cellMoves);
  assert.equal(cellMoves,0);
  const before=await renders();await page.locator('#regionOverviewWidth').fill('150');await page.locator('#regionOverviewWidth').press('Tab');await idle();
  console.log('rendered while resizing hidden column',await renders()-before);
  assert.equal(await renders(),before);
  await openMap();
  const cold=await renders();const canvases=page.locator('#regionRows [data-column="preview"] canvas');
  console.log('hidden on next load',{renders:cold,canvases:await canvases.count()});
  assert.equal(cold,0);assert.equal(await canvases.count(),0);
  await choice('preview',true);await idle();
  const sizes=await canvases.evaluateAll(items=>items.map(e=>[e.width,e.height]));
  const painted=await canvases.evaluateAll(items=>items.every(canvas=>{
   const ctx=canvas.getContext('2d'),x=Math.floor(canvas.width/2),y=Math.floor(canvas.height/2);
   return ctx.getImageData(x,y,1,1).data[3]===255;
  }));
  const rows=await page.locator('#regionRows>tr').count();
  console.log('visible again',{rows,canvases:sizes.length,sample:sizes[0],errors});
  assert.equal(sizes.length,2*rows);assert(sizes.every(([w,h])=>w===405&&h===228));assert(painted);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
