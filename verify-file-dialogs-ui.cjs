'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const p=await browser.newPage({acceptDownloads:true,viewport:{width:1500,height:960}});
  const errors=[],downloads=[];p.on('pageerror',e=>errors.push(e.message));p.on('download',e=>downloads.push(e));
  const el=id=>p.locator('#'+id);
  await p.goto(process.env.SIM_BASE+'maps.html');
  await p.waitForFunction(()=>document.getElementById('mapFile').onchange);
  if(process.env.SIM_EDITION==='toy')await p.waitForFunction(()=>window.CrateMapViewer?.simulation.model&&!CrateMapViewer.state.busy);
  // Real writable file handles; only the operating system's choice is substituted.
  await p.evaluate(async base64=>{
   const dir=await navigator.storage.getDirectory(),map=await dir.getFileHandle('dialog.map',{create:true});
   const stream=await map.createWritable();await stream.write(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)));await stream.close();
   const plan=await dir.getFileHandle('backup.json',{create:true});await (await plan.createWritable()).close();
   const log=window.pickerLog=[],selection=window.dialogTest={file:map,plan,cancel:false};
   function picked(method,options){
    log.push({method,...options,active:navigator.userActivation.isActive});
    if(selection.cancel)throw new DOMException('Cancelled','AbortError');
   }
   window.showOpenFilePicker=async opts=>{picked('open',opts);return [selection.file];};
   window.showSaveFilePicker=async opts=>{picked('save',opts);return plan;};
  },fs.readFileSync(process.env.SIM_FIXTURE).toString('base64'));
  await p.locator('label:has(#mapFile)').click();
  await p.waitForFunction(()=>window.CrateMapViewer?.state.data?.metadata.filename==='dialog.map'&&CrateMapViewer.simulation.model&&!CrateMapViewer.state.busy,null,{timeout:120000});
  await el('simulationExport').click();
  await p.waitForFunction(async()=>JSON.parse(await (await dialogTest.plan.getFile()).text()||'null')?.format==='crate-atlas-plan');
  await p.evaluate(()=>{dialogTest.file=dialogTest.plan;});
  await el('simulationImport').click();await el('mapBackupChoice').getByRole('button').first().click();
  await el('regionToggle').click();await el('regionEditorTab').click();
  await p.locator('label:has(#regionRestore)').click();await el('mapBackupChoice').getByRole('button').first().click();
  await el('regionBackup').click();await p.waitForFunction(()=>pickerLog.length===5);
  const [map,save,open,regionOpen,regionSave]=await p.evaluate(()=>pickerLog);
  assert.notEqual(map.id,save.id);assert.deepEqual([open.id,regionOpen.id,regionSave.id],Array(3).fill(save.id));
  assert.deepEqual(map.types[0].accept['application/octet-stream'],['.map','.yrm','.mpr']);
  assert.equal(save.suggestedName,'dialog.crate-atlas.json');assert.equal(regionSave.suggestedName,save.suggestedName);
  assert([map,save,open,regionOpen,regionSave].every(e=>e.active));
  // A slow getFile() from one toolbar may finish after a newer import from the other.
  await p.evaluate(()=>{
   const normal=window.showOpenFilePicker;
   window.showOpenFilePicker=async()=>{window.showOpenFilePicker=normal;return [{getFile:()=>new Promise(resolve=>{
    window.finishOldPicker=()=>resolve(new File(['{}'],'stale.json'));
   })}];};
  });
  await el('simulationImport').click();await p.waitForFunction(()=>!!window.finishOldPicker);
  await el('regionEditorTab').click();
  await p.locator('label:has(#regionRestore)').click();await el('mapBackupChoice').getByRole('button').first().click();
  await p.evaluate(()=>window.finishOldPicker());
  await p.evaluate(()=>new Promise(requestAnimationFrame));
  assert(!await el('error').textContent());
  await p.evaluate(()=>{dialogTest.cancel=true;});
  await el('regionBackup').click();await p.locator('label:has(#regionRestore)').click();
  assert.equal(await el('mapBackupChoice').count(),0);assert.equal(downloads.length,0);
  await p.evaluate(()=>{window.showOpenFilePicker=async()=>{throw new DOMException('Not allowed in this frame','SecurityError');};});
  const [blockedChooser]=await Promise.all([p.waitForEvent('filechooser'),el('simulationImport').click()]);await blockedChooser.setFiles([]);
  await p.evaluate(()=>{window.showSaveFilePicker=undefined;window.showOpenFilePicker=undefined;});
  const fileChooser=p.waitForEvent('filechooser');await el('simulationImport').click();await(await fileChooser).setFiles([]);
  const [download]=await Promise.all([p.waitForEvent('download'),el('simulationExport').click()]);
  const legacy=JSON.parse(fs.readFileSync(await download.path(),'utf8'));assert.equal(legacy.format,'crate-atlas-plan');
  assert.deepEqual(errors,[]);console.log('PASS '+process.env.SIM_EDITION+' independent map picker, shared plan Open/Save across toolbars, cancel, writable JSON and legacy fallback.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
