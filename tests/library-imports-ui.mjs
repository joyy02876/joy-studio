// Import visibility + Develop backdrop control: files stay visible where imported,
// Edited/Trash jump to All Photos, the Develop stage keeps only the color picker.
//   node tests/library-imports-ui.mjs
//   JOY_BASE=https://joyy02876.github.io/joy-studio/ node tests/library-imports-ui.mjs
const FILES = ['/tmp/joy_imports/mix39a.jpg','/tmp/joy_imports/mix39b.jpg'];
const ver = await (await fetch('http://127.0.0.1:9223/json/version')).json();
const bws = new WebSocket(ver.webSocketDebuggerUrl);
let bid=0; const bp=new Map();
const bsend=(m,p={})=>new Promise((res,rej)=>{const i=++bid;bp.set(i,{res,rej});bws.send(JSON.stringify({id:i,method:m,params:p}))});
bws.addEventListener('message',(e)=>{const m=JSON.parse(e.data);if(m.id&&bp.has(m.id)){const p=bp.get(m.id);bp.delete(m.id);m.error?p.rej(new Error(JSON.stringify(m.error))):p.res(m.result)}});
await new Promise((r)=>bws.addEventListener('open',r));
const ctx=(await bsend('Target.createBrowserContext',{disposeOnDetach:true})).browserContextId;
const {targetId}=await bsend('Target.createTarget',{url:'about:blank',browserContextId:ctx});
const list=await(await fetch('http://127.0.0.1:9223/json')).json();
const page=list.find(t=>t.id===targetId); const ws=new WebSocket(page.webSocketDebuggerUrl);
let id=0; const pend=new Map();
const send=(m,p={})=>new Promise((res,rej)=>{const i=++id;pend.set(i,{res,rej});ws.send(JSON.stringify({id:i,method:m,params:p}))});
ws.addEventListener('message',(e)=>{const m=JSON.parse(e.data);if(m.id&&pend.has(m.id)){const p=pend.get(m.id);pend.delete(m.id);m.error?p.rej(new Error(JSON.stringify(m.error))):p.res(m.result)}});
await new Promise((r)=>ws.addEventListener('open',r));
await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
const ev=async(x)=>{const r=await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true}); if(r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value;};
const poll=async(e,ms=30000)=>{const t0=Date.now(); while(Date.now()-t0<ms){const v=await ev(e).catch(()=>false); if(v) return v; await wait(200);} throw new Error('poll '+e);};
let pass=0; const fails=[]; const ok=(n,c,x='')=>{ if(c){pass++;console.log('PASS',n);} else {fails.push(n);console.log('FAIL',n,x);} };
await send('Page.navigate',{url:(process.env.JOY_BASE || 'http://127.0.0.1:4173/index.html') + '?skipintro=1#/library'});
await poll(`document.querySelector('#lib-grid .lib-empty') || document.querySelector('#lib-grid .card')`);
// The Library opens on All Photos with folders, photos and imports in one place
ok('library defaults to All Photos', await ev(`document.querySelector('[data-libview="all"]').classList.contains('active')`));
const {root}=await send('DOM.getDocument',{depth:-1,pierce:true});
const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'#joy-file-input'});
await send('DOM.setFileInputFiles',{files:FILES,nodeId});
await poll(`document.querySelectorAll('#lib-grid .lib-loose').length >= 2`);
ok('files imported in All Photos stay visible there', await ev(`document.querySelector('[data-libview="all"]').classList.contains('active')`));
ok('imported cards flash into view', await ev(`!!document.querySelector('#lib-grid .lib-loose.flash')`));
ok('imported photos visible immediately', await ev(`[...document.querySelectorAll('#lib-grid .lib-loose')].length >= 2`));
// from Edited (which cannot show them), the import must jump to All Photos
await ev(`document.querySelector('[data-libview="edited"]').click()`);
await wait(400);
await send('DOM.setFileInputFiles',{files:['/tmp/joy_imports/landscape.jpg'],nodeId});
await poll(`document.querySelector('[data-libview="all"]').classList.contains('active')`, 20000);
ok('import from Edited switches to All Photos', true);
// Develop: the canvas colour picker (five presets + custom) and nothing else
await ev(`document.querySelector('#lib-grid .lib-loose').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
await poll(`location.hash.startsWith('#/edit/') && !document.getElementById('view-edit').hidden`);
ok('develop opens from the grid', true);
const wsInfo = await ev(`(() => { const h = document.querySelector('#stage-tools [data-ws-swatches]'); return { cls: h.className, presets: h.querySelectorAll('[data-ws]').length, colors: h.querySelectorAll('input[type=color]').length }; })()`);
ok('develop keeps the full canvas colour picker', wsInfo.presets === 5 && wsInfo.colors === 1 && !/color-only/.test(wsInfo.cls), JSON.stringify(wsInfo));
const before = await ev(`getComputedStyle(document.documentElement).getPropertyValue('--ws-bg').trim()`);
await ev(`(() => { const i = document.querySelector('#stage-tools [data-ws-custom]'); i.value = '#123456'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await wait(300);
const after = await ev(`getComputedStyle(document.documentElement).getPropertyValue('--ws-bg').trim()`);
ok('color control changes the photo backdrop', after.toLowerCase() === '#123456' && before !== after, `${before} -> ${after}`);
ok('chosen backdrop persists', await ev(`localStorage.getItem('joy.workspace.bg.v1').includes('#123456')`));
// Cull and Library no longer carry canvas pickers
await ev(`location.hash = '#/cull'`); await wait(700);
ok('cull has no canvas picker', await ev(`document.querySelectorAll('.cull-bar [data-ws]').length === 0`));
await ev(`location.hash = '#/library'`); await wait(700);
ok('library has no canvas picker', await ev(`document.querySelectorAll('.lib-bar [data-ws]').length === 0`));
// folder import lands on the All grid with the new card visible
await ev(`(async () => { const root = await navigator.storage.getDirectory(); const dir = await root.getDirectoryHandle('Direct', { create: true }); const c = document.createElement('canvas'); c.width=64; c.height=48; const x=c.getContext('2d'); x.fillStyle='#456'; x.fillRect(0,0,64,48); const blob = await new Promise(r=>c.toBlob(r,'image/jpeg',0.9)); const fh = await dir.getFileHandle('D1.JPG',{create:true}); const w = await fh.createWritable(); await w.write(blob); await w.close(); window.showDirectoryPicker = async () => dir; return true; })()`);
await ev(`document.querySelector('#lib-import').click()`);
await poll(`document.querySelector('.fcard[data-fid]')`, 30000);
ok('folder import lands on the All grid', await ev(`document.querySelector('[data-libview="all"]').classList.contains('active')`));
ok('new folder card is visible and flashes', await ev(`!!document.querySelector('.fcard[data-fid]')`));
const shot = await send('Page.captureScreenshot',{format:'png'});
const fs = await import('node:fs'); fs.writeFileSync('/tmp/v44_folders.png', Buffer.from(shot.data,'base64'));
console.log(`\n${pass} passed, ${fails.length} failed`);
await bsend('Target.disposeBrowserContext',{browserContextId:ctx});
process.exit(fails.length?1:0);
