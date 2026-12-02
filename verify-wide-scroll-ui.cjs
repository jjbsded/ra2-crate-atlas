/* Wide layout changes document geometry above and below the map. */
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  for(const mobile of [false,true]){
   const page=await browser.newPage({viewport:mobile?{width:412,height:844}:{width:1400,height:820},isMobile:mobile,hasTouch:mobile});
   const el=id=>page.locator('#'+id);
   await page.goto(process.env.SIM_BASE+'maps.html');
   await page.waitForFunction(()=>!!document.querySelector('#mapFile').onchange);
   if(process.env.SIM_EDITION!=='toy')await el('version').selectOption('yr');
   await el('mapFile').setInputFiles(process.env.SIM_FIXTURE);
   await page.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:90000});
   const button=el('wideView');
   const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))));
   const position=()=>page.evaluate(()=>{
    const map=document.getElementById('canvasHost').getBoundingClientRect();
    return {y:scrollY,max:document.scrollingElement.scrollHeight-document.scrollingElement.clientHeight,
     left:map.left,bottom:map.bottom,width:map.width};
   });
   let checkedTail=false;
   const initialSize=page.viewportSize();
   if(await button.getAttribute('aria-pressed')==='true')await button.evaluate(b=>b.click());
   await settle();await button.evaluate(b=>b.click());await settle();
   await page.setViewportSize(mobile?{width:844,height:412}:{width:740,height:680});await settle();
   const resized=await position();await button.evaluate(b=>b.click());await settle();
   const normal=await position();
   assert(Math.abs((resized.bottom+resized.y)-(normal.bottom+normal.y))<=1,JSON.stringify({mobile,resized,normal}));
   await page.setViewportSize(initialSize);await settle();
   for(const mode of ['2D','3D']){
    if(mode==='3D'){await el('terrain3dOpen').evaluate(e=>e.click());await el('terrain3dStage').waitFor({state:'visible'});}
    for(const top of [20,260,600]){
     for(const wide of [true,false]){
      if((await button.getAttribute('aria-pressed')==='true')===wide)await button.evaluate(b=>b.click());
      await settle();
      await button.evaluate((b,y)=>window.scrollBy(0,b.getBoundingClientRect().top-y),top);
      await settle();
      const before=await position(),box=await button.boundingBox();
      const x=box.x+box.width/2,y=box.y+box.height/2;
      if(mobile)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
      await settle();
      assert.equal(await button.getAttribute('aria-pressed'),String(wide));
      const after=await position();
      assert(Math.abs(after.y-before.y)<=1,JSON.stringify({mobile,mode,wide,before,after}));
      assert(Math.abs(after.left-before.left)<=1&&Math.abs(after.bottom-before.bottom)<=1,JSON.stringify({mobile,mode,wide,before,after}));
      if(wide&&!mobile)assert(after.width>before.width,'The anchored map still expands into the sidebar space');
      if(wide&&Math.abs(after.max-after.y)<=1&&after.y>100){
       await page.evaluate(()=>window.scrollBy(0,-40));await settle();
       const up=await position();assert(Math.abs(up.y-(after.y-40))<=1);
       if(up.max<after.max-2){
        await page.evaluate(()=>window.scrollTo(0,document.scrollingElement.scrollHeight));await settle();
        assert(Math.abs((await position()).y-up.max)<=1);checkedTail=true;
       }
      }
     }
    }
   }
   // A switch near the page bottom can still exhaust the native scroll range
   // when the sidebar is stacked below the map. Exercise that case explicitly.
   if(mobile&&!checkedTail){
    await page.evaluate(()=>window.scrollTo(0,document.scrollingElement.scrollHeight));await settle();
    const before=await position();await button.evaluate(b=>b.click());await settle();
    const after=await position();assert(Math.abs(after.y-before.y)<=1);
    await page.evaluate(()=>window.scrollBy(0,-40));await settle();
    const up=await position();assert(Math.abs(up.y-(after.y-40))<=1);
    if(process.env.SIM_EDITION==='full')assert(up.max<after.max-2);
   }
   console.log('PASS',process.env.SIM_EDITION,mobile?'mobile':'desktop','2D/3D wide toggle at three scroll positions');
   await page.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
