'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const code=fs.readFileSync(__dirname+'/resource-ui.js','utf8');

function harness(){
 const elements=new Map(),requests=[];
 function element(id){
  if(elements.has(id))return elements.get(id);
  const listeners=new Map(),e={value:'',textContent:'',disabled:false,open:false,children:[],
   classList:{toggle(){}},addEventListener(name,fn){listeners.set(name,fn);},
   replaceChildren(...children){this.children=children;},focus(){},
   emit(name){listeners.get(name)?.({});},showModal(){this.open=true;},
   close(){this.open=false;this.emit('close');}};
  elements.set(id,e);return e;
 }
 element('version').value='auto';
 const modes={builtin:'baseSourceBuiltin',directory:'baseSourceDirectory',auto:'baseSourceAuto'};
 for(const [mode,id] of Object.entries(modes)){element(id).value=mode;element(id).checked=mode==='builtin';}
 function chooseBase(mode){for(const [value,id] of Object.entries(modes))element(id).checked=value===mode;element(modes[mode]).emit('change');}
 const document={getElementById:element,createElement:()=>({}),activeElement:null,title:'Map calculator',hasFocus:()=>true};
 const window={dispatchEvent(){}};window.top=window;
 const context=vm.createContext({document,AbortController,Event:class{},window,crypto:{randomUUID},setTimeout,clearTimeout,fetch:(url,options)=>new Promise((resolve,reject)=>{
  requests.push({url,options,resolve:data=>resolve({ok:true,json:async()=>data}),reject});
 })});
 vm.runInContext(fs.readFileSync(__dirname+'/local-api.js','utf8'),context);
 vm.runInContext(code,context);
 const mod=root=>({root,ready:!!root,configured:!!root,reason:'目录：'+root});
 const state=root=>({ready:{ra2:true,yr:true},mod:mod(root)});
 return {element,document,requests,mod,state,chooseBase,api:context.window.CrateResourceUI};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));

async function main(){
 const shared=harness(),first=shared.requests.shift(),a=shared.api.resolve('auto'),b=shared.api.resolve('yr');
 assert.equal(shared.requests.length,0,'Startup and simultaneous analysis requests share one in-flight resource check');first.resolve(shared.state('new'));assert.equal(await a,'directory');assert.equal(await b,'yr');
 const h=harness(),e=h.element;
 h.requests.shift().resolve(h.state('old'));await settle();
 const resolving=h.api.resolve('auto');h.requests.shift().resolve(h.state('old'));
 assert.equal(await resolving,'directory','automatic mode must use the saved directory');
 const applying=[];h.api.onApplied=version=>applying.push(version);
 const opening=e('resourcesOpen').onclick(),refresh=h.requests.shift();
 e('modRoot').value='edited';e('modRoot').emit('input');
 h.document.activeElement=e('resourceClose'); // The user has left the input.
 refresh.resolve(h.state('old'));await opening;
 assert.equal(e('modRoot').value,'edited','a delayed refresh must not replace an edited draft after blur');

 e('resourceCancel').onclick();
 const reopening=e('resourcesOpen').onclick(),oldRead=h.requests.shift();
 e('modRoot').value='new';e('modRoot').emit('input');
 const saving=e('resourceClose').onclick(),write=h.requests.shift();
 assert.equal(JSON.parse(write.options.body).root,'new');
 write.resolve(h.mod('new'));await saving;
 assert.equal(e('version').value,'directory');
 assert.deepEqual(applying,['directory'],'saving must activate directory resources and reanalyze');
 assert.equal(e('resourceDialog').open,false);
 oldRead.resolve(h.state('old'));await reopening;
 assert.equal(e('modStatus').textContent,'目录：new','a pre-save read must not roll back the displayed saved state');
 const third=e('resourcesOpen').onclick(),thirdRead=h.requests.shift();
 assert.equal(e('modRoot').value,'new','reopening must use the saved directory');
 thirdRead.resolve(h.state('new'));await third;

 e('resourceCancel').onclick();
 const stale=e('resourcesOpen').onclick(),staleRead=h.requests.shift();
 e('resourceCancel').onclick();
 const current=e('resourcesOpen').onclick(),currentRead=h.requests.shift();
 currentRead.resolve(h.state('new'));await current;
 staleRead.reject(Error('old request failed'));await stale;
 assert.equal(e('resourceError').textContent,'','a closed dialog request must not overwrite the current dialog');

 const early=harness(),f=early.element,initial=early.requests.shift();
 const firstOpen=f('resourcesOpen').onclick(),firstRead=early.requests.shift();
 f('modRoot').value='new';f('modRoot').emit('input');
 const earlySave=f('resourceClose').onclick();early.requests.shift().resolve(early.mod('new'));await earlySave;
 initial.resolve(early.state('old'));await settle();
 firstRead.resolve(early.state('old'));await firstOpen;
 assert.equal(f('modStatus').textContent,'目录：new');
 f('version').value='yr';f('version').emit('change');
 assert.match(f('resourceSummary').textContent,/已就绪/,'saving before the first read must not lose stock-resource readiness');
 const browseOpen=e('resourcesOpen').onclick();h.requests.shift().resolve(h.state(''));await browseOpen;
 const folder=(path,parent='',folders=[])=>({path,parent,folders});
 const selecting=e('modBrowse').onclick(),pick=h.requests.shift();
 assert.equal(pick.url,'/api/resources/folders');
 assert.equal(e('resourceFolderDialog').open,true);
 assert.equal(e('resourceClose').disabled,true);
 pick.resolve(folder('',null,[{name:'D:',path:'D:\\'}]));await selecting;
 assert.equal(e('resourceFolderSelect').disabled,true);
 const intoDrive=e('resourceFolderList').children[0].onclick();
 assert.equal(JSON.parse(h.requests[0].options.body).path,'D:\\');
 h.requests.shift().resolve(folder('D:\\','',[{name:'时空',path:'D:\\游戏\\时空'}]));await intoDrive;
 const intoMod=e('resourceFolderList').children[0].onclick();h.requests.shift().resolve(folder('D:\\游戏\\时空','D:\\游戏'));await intoMod;
 e('resourceFolderSelect').onclick();
 assert.equal(e('modRoot').value,'D:\\游戏\\时空');
 assert.equal(h.requests.length,0,'choosing a folder must not implicitly save it');
 assert.equal(e('resourceClose').disabled,false);
 const cancelling=e('modBrowse').onclick(),cancelRequest=h.requests.shift();e('resourceFolderCancel').onclick();
 assert.equal(cancelRequest.options.signal.aborted,true);cancelRequest.resolve(folder('D:/Late'));await cancelling;
 assert.equal(e('modRoot').value,'D:\\游戏\\时空','cancelling the folder dialog preserves the draft');
 const failure=e('modBrowse').onclick();h.requests.shift().reject(TypeError('Failed to fetch'));await failure;
 assert.match(e('resourceFolderStatus').textContent,/无法连接本地工具服务/);
 assert.equal(e('modRoot').value,'D:\\游戏\\时空');
 e('resourceFolderCancel').onclick();assert.equal(e('modBrowse').disabled,false,'the picker can still close after a network error');
 const native=e('modBrowse').onclick({isTrusted:true}),nativeRequest=h.requests.shift();
 assert.equal(nativeRequest.url,'/api/resources/native-folder-picker');
 const nativeBody=JSON.parse(nativeRequest.options.body);assert.equal(nativeBody.initial,'D:\\游戏\\时空');assert.equal(nativeBody.target,'mod');assert(h.document.title.startsWith(nativeBody.marker));
 assert.equal(e('resourceFolderDialog').open,false);
 nativeRequest.resolve({available:true,path:'D:\\原生目录'});await native;
 assert.equal(h.document.title,'Map calculator');assert.equal(e('modRoot').value,'D:\\原生目录');assert.equal(h.requests.length,0);
 const nativeCancel=e('modBrowse').onclick({isTrusted:true});h.requests.shift().resolve({available:true,path:null});await nativeCancel;
 assert.equal(e('modRoot').value,'D:\\原生目录');assert.equal(e('resourceFolderDialog').open,false);
 const nativeFallback=e('modBrowse').onclick({isTrusted:true});h.requests.shift().resolve({available:false});await settle();
 assert.equal(e('resourceFolderDialog').open,true);h.requests.shift().resolve(folder('D:\\原生目录'));await nativeFallback;e('resourceFolderCancel').onclick();
 const lateOpen=e('resourcesOpen').onclick(),lateRead=h.requests.shift();
 const picking=e('modBrowse').onclick();h.requests.shift().resolve(folder('D:\\新的目录'));
 await picking;e('resourceFolderSelect').onclick();lateRead.resolve(h.state('old'));await lateOpen;
 assert.equal(e('modRoot').value,'D:\\新的目录','an earlier settings read must not erase the folder selection');
 const clearing=e('modClear').onclick();h.requests.shift().resolve(h.mod(''));await clearing;
 assert.equal(e('version').value,'yr');
 assert.deepEqual(applying,['directory','yr']);
 const stock=h.api.resolve('auto');h.requests.shift().resolve(h.state(''));
 assert.equal(await stock,'yr');
 const explicit=h.api.resolve('ra2');h.requests.shift().resolve(h.state('new'));
 assert.equal(await explicit,'ra2','explicit stock selection overrides the saved directory');
 const mpr=h.api.resolve('auto','ra2');h.requests.shift().resolve(h.state(''));assert.equal(await mpr,'ra2','Automatic stock resources follow an original-map hint');
 const directory=h.api.resolve('auto','ra2');h.requests.shift().resolve(h.state('new'));assert.equal(await directory,'directory','A map hint must not override a configured directory');
 const split=harness(),s=split.element;split.requests.shift().resolve(split.state('old'));await settle();
 const directoryChanges=[];split.api.onApplied=(_version,_resources,changed)=>directoryChanges.push(changed);
 const splitOpen=s('resourcesOpen').onclick(),splitRead=split.requests.shift();
 split.chooseBase('directory');s('baseRoot').value='D:/Shared';s('baseRoot').emit('input');
 splitRead.resolve(split.state('old'));await splitOpen;assert.equal(s('baseRoot').value,'D:/Shared');assert.equal(s('baseRoot').disabled,false);
 const basePick=s('baseBrowse').onclick(),baseRequest=split.requests.shift();assert.equal(JSON.parse(baseRequest.options.body).path,'D:/Shared');baseRequest.resolve(folder('D:/Shared'));await basePick;
 const baseUp=s('resourceFolderUp').onclick();split.requests.shift().resolve(folder('D:/Base'));await baseUp;s('resourceFolderSelect').onclick();
 const splitSave=s('resourceClose').onclick(),splitWrite=split.requests.shift();const selection=JSON.parse(splitWrite.options.body);assert.deepEqual(selection,{root:'old',baseSource:'directory',baseRoot:'D:/Base'});
 splitWrite.resolve({...split.mod('old'),selection});await splitSave;assert.equal(s('baseRoot').value,'D:/Base');
 const sameSave=s('resourceClose').onclick();split.requests.shift().resolve({...split.mod('old'),selection});await sameSave;
 assert.deepEqual(directoryChanges,[true,false],'changing only the base path counts, saving identical settings does not');
 split.chooseBase('builtin');assert.equal(s('baseRoot').disabled,true);assert.equal(s('baseBrowse').disabled,true);assert.equal(s('baseRoot').value,'D:/Base');
 split.api.setAnalyzing(true);split.api.setAnalyzing(false);assert.equal(s('baseRoot').disabled,true,'ending analysis must not enable an inactive base path');
 split.chooseBase('directory');assert.equal(s('baseRoot').disabled,false);assert.equal(s('baseRoot').value,'D:/Base');
 split.chooseBase('auto');assert.equal(s('baseRoot').disabled,true);split.chooseBase('builtin');
 const builtinSave=s('resourceClose').onclick(),builtinWrite=split.requests.shift();assert.equal(JSON.parse(builtinWrite.options.body).baseRoot,'');builtinWrite.resolve({...split.mod('old'),selection:{root:'old',baseSource:'builtin',baseRoot:''}});await builtinSave;
 console.log('PASS: MOD/base drafts, radio choices, disabled paths after busy states, base browse, and submitted selections.');
 console.log('PASS: directory drafts survive delayed reads; saves supersede stale reads; closed-dialog errors are ignored; initial stock checks are retained.');
 console.log('PASS: browser folder selection fills only the draft; cancellation/network failure preserve it; stale reads cannot overwrite it.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
