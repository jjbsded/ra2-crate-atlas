'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
const toy=!!process.env.POLICY_TOY,base=process.env.POLICY_BASE||'http://127.0.0.1:8781',result=process.env.POLICY_RESULT||'/output/opening-policy-map/result.json',language=process.env.UI_LANG||'zh-CN';
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{
 const p=await browser.newPage({viewport:{width:1900,height:1300}}),errors=[];p.on('pageerror',e=>errors.push(String(e)));p.on('requestfailed',r=>errors.push(r.url()+': '+r.failure()?.errorText));
 await p.route('**/language-settings.js*',r=>r.fulfill({contentType:'application/javascript',body:'globalThis.CrateLanguageSettings='+JSON.stringify({saved:language,system:language})}));
 await p.addInitScript(lang=>localStorage.setItem('crate-atlas.language.v1',lang),language);
 await p.goto(base+(toy?'/index.html':'/maps.html')+'?result='+encodeURIComponent(result));
 try{await p.waitForFunction(()=>window.CrateMapViewer?.state.data&&!CrateMapViewer.state.busy&&CrateMapViewer.simulation.model,null,{timeout:120000});}catch(error){console.error(errors);throw error;}
 const key=async k=>{await p.locator('#map').focus();await p.keyboard.press(k);};
 const policy=()=>p.locator('#probabilityPolicy').getAttribute('data-mode');
 const stable=()=>p.waitForFunction(()=>!CrateMapViewer.state.probabilityPolicyPending,null,{timeout:120000});
 assert.equal(await p.locator('#probabilityPolicy').evaluate(b=>b.tagName),'BUTTON');
 assert(await p.locator('#probabilityPolicy').evaluate(b=>b.nextElementSibling.id==='multiplierBasis'&&b.nextElementSibling.nextElementSibling.id==='probabilityToggle'));
 assert.equal(await policy(),'regular');
 const camera=()=>p.evaluate(()=>{const s=CrateMapViewer.state;return [s.x,s.y,s.scale,s.selected&&[s.selected.x,s.selected.y],s.editMode];});const initialCamera=await camera();
 for(const mode of ['opening','difference','regular']){await key('d');assert.equal(await policy(),mode);await stable();}
 for(const mode of ['difference','opening','regular']){await key('Shift+D');assert.equal(await policy(),mode);await stable();}
 await p.locator('#probabilityPolicy').click();assert.equal(await policy(),'opening');await p.locator('#probabilityPolicy').click({button:'right'});assert.equal(await policy(),'regular');await stable();
 await p.locator('#map').focus();await p.keyboard.down('d');await p.keyboard.down('d');await p.keyboard.up('d');assert.equal(await policy(),'opening','holding D changes once');await key('Shift+D');await stable();
 assert.deepEqual(await camera(),initialCamera,'probability basis preserves camera, selection and editor');
 await p.locator('#threshold').focus();await p.keyboard.press('d');assert.equal(await policy(),'regular','typing in a number field never cycles');
 await p.locator('#palette').focus();await p.keyboard.press('d');assert.equal(await policy(),'regular','native select handles its own keys');
 await p.evaluate(()=>{const d=document.createElement('dialog');d.id='shortcutTestDialog';document.body.append(d);d.showModal();});await p.keyboard.press('d');assert.equal(await policy(),'regular');await p.evaluate(()=>document.getElementById('shortcutTestDialog').remove());
 await key('Control+d');assert.equal(await policy(),'regular');
 await key('1');await p.waitForFunction(()=>CrateMapViewer.simulation.active);
 const operation=()=>p.locator('#simulationTool').inputValue(),object=()=>p.locator('#simulationObject').inputValue();
 const operations=await p.locator('#simulationTool').evaluate(s=>[...s.options].map(o=>o.value));const firstOperation=await operation(),firstObject=await object();
 for(let i=1;i<=operations.length;i++){await key('n');assert.equal(await operation(),operations[(operations.indexOf(firstOperation)+i)%operations.length]);}
 await key('m');assert.equal(await operation(),operations[(operations.indexOf(firstOperation)+operations.length-1)%operations.length]);await key('n');assert.equal(await operation(),firstOperation);
 assert.equal(firstOperation,'place');const objects=await p.locator('#simulationObject').evaluate(s=>[...s.options].filter(o=>!o.disabled&&!o.hidden&&!CrateMapViewer.simulation.model.choice(o.value)?.unplaceable).map(o=>o.value));
 await key('y');assert.equal(await object(),objects[(objects.indexOf(firstObject)+1)%objects.length]);await key('Shift+Y');assert.equal(await object(),firstObject);
 await key('Shift+Y');assert.equal(await object(),objects[(objects.indexOf(firstObject)+objects.length-1)%objects.length]);await key('y');assert.equal(await object(),firstObject);
 await key('n');const nonPlace=await operation();await key('y');await key('Shift+Y');assert.equal(await operation(),nonPlace);assert.equal(await object(),firstObject,'Y is ignored outside placement');await key('m');
 await p.locator('#simulationPlaceSize').focus();await p.keyboard.press('n');await p.keyboard.press('y');assert.equal(await operation(),'place');assert.equal(await object(),firstObject);
 await key('3');assert(await p.evaluate(()=>CrateMapViewer.regionsActive));
 const region=()=>p.locator('#regionToolbarActive').evaluate(b=>b.value),tool=()=>p.locator('#regionTool').inputValue();
 await key('c');assert.equal(await operation(),'selectBox');
 assert.equal(await p.locator('#regionColorOverlay').getAttribute('aria-pressed'),'true');
 assert(await p.locator('#simulationFilter').isVisible());assert(await p.locator('#simulationFilterAll').evaluate(el=>el.indeterminate));
 await p.keyboard.down('t');assert.equal(await p.locator('#regionEyedropper').getAttribute('aria-pressed'),'true');await p.keyboard.up('t');
 await p.keyboard.down('Control');assert.equal(await operation(),'normal');await p.keyboard.up('Control');assert.equal(await operation(),'selectBox');
 const map=p.locator('#map');await map.scrollIntoViewIfNeeded();await map.click({button:'right',position:{x:60,y:140}});
 assert(await p.evaluate(()=>CrateMapViewer.regionsActive));
 const regions=await p.locator('#regionToolbarOptions').evaluate(l=>[...l.children].filter(b=>b.value!=='add').map(b=>b.value));const firstRegion=await region(),firstTool=await tool();
 for(let i=1;i<=regions.length;i++){await key('n');assert.equal(await region(),regions[(regions.indexOf(firstRegion)+i)%regions.length]);}
 await key('m');assert.equal(await region(),regions[(regions.indexOf(firstRegion)+regions.length-1)%regions.length]);await key('n');assert.equal(await region(),firstRegion);
 assert.equal(await p.locator('#regionToolbarOptions').evaluate(l=>l.children.length),regions.length+1,'cycling never activates Add');
 const tools=await p.locator('#regionTool').evaluate(s=>[...s.options].map(o=>o.value));
 for(let i=1;i<=tools.length;i++){await key('y');assert.equal(await tool(),tools[(tools.indexOf(firstTool)+i)%tools.length]);}
 await key('Shift+Y');assert.equal(await tool(),tools[(tools.indexOf(firstTool)+tools.length-1)%tools.length]);await key('y');assert.equal(await tool(),firstTool);
 await key('2');await key('n');await key('y');assert.equal(await operation(),'place');assert.equal(await object(),firstObject);assert.equal(await region(),firstRegion);assert.equal(await tool(),firstTool);
 const positions=await p.evaluate(()=>['probabilityPolicy','probabilityToggle','fullscreen'].map(id=>{const b=document.getElementById(id),r=b.getBoundingClientRect(),host=document.getElementById('canvasHost').getBoundingClientRect();return {id,text:b.textContent.trim(),fits:r.left>=host.left&&r.right<=host.right+1,top:r.top};}));assert(positions.every(v=>v.fits),JSON.stringify(positions));assert.equal(positions[0].top,positions[1].top);
 assert.match(positions[0].text,language==='en'?/Spawn:\s*Regular spawns/:/刷新:\s*常规刷新/);
 assert.deepEqual(errors,[]);fs.mkdirSync('output/toolbar-cycles-qa',{recursive:true});await p.locator('#canvasHost .map-header').screenshot({path:`output/toolbar-cycles-qa/${toy?'toy':'full'}-${language}.png`});
 console.log('PASS',toy?'Toy':'Full',language,'D / Shift+D, reversible mouse cycles, N/M operations/regions, Y objects/tools, wraparound, inactive modes, typing/dialog/modifier/repeat guards and header fit');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
