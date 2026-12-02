'use strict';
const path=require('node:path');

module.exports=async function loadMapFixture(page,filename){
 const file=path.resolve(filename);
 await page.waitForFunction(()=>!!document.querySelector('#mapFile')?.onchange);
 if(process.env.SIM_EDITION!=='toy')await page.locator('#version').selectOption('yr');
 await page.locator('#mapFile').setInputFiles(file);
 await page.waitForFunction(name=>{
  const viewer=window.CrateMapViewer;
  return viewer?.simulation.model&&viewer.state.data?.metadata.filename===name&&!viewer.state.busy;
 },path.basename(file),{timeout:120000});
};
