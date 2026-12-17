const {launch,exe,stopWin32}=require('./tauri-app.cjs');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');

async function fixture(files,run,ready=()=>document.querySelector('#editor').value.length>0&&!document.querySelector('#editor').readOnly){
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-regressions-')));
 const root=path.join(temp,'Notes'),data=path.join(temp,'profile');
 await fs.mkdir(root);await fs.mkdir(data);
 for(const [name,content]of Object.entries(files)){
  await fs.mkdir(path.dirname(path.join(root,name)),{recursive:true});await fs.writeFile(path.join(root,name),content);
 }
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,last:path.normalize(Object.keys(files)[0]),browseOpen:true}));
 const env={STILL_TEST_DATA:data};
 const app=await launch(env);
 try{
  const page=app.page;await page.waitForFunction(ready);
  await run({app,page,root,data,env});
 }finally{
  await app.page.evaluate(()=>window.releaseRead?.()).catch(()=>{});
  await app.close().catch(()=>app.kill());await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});
 }
}

(async()=>{
 await fixture({'A.md':'Original A','B.md':'Original B'},async({page,root})=>{
  // The window takes focus when shown, so typing elsewhere on this PC lands in it; name that instead of a guard failure.
  await page.evaluate(()=>{window.outsideKeys=[];document.addEventListener('keydown',e=>window.outsideKeys.push(e.key),true);});
  await page.locator('#editor').fill('Saved before switching');
  // Hold the read of B.md at the IPC boundary (Tauri posts each call with fetch).
  await page.evaluate(()=>{
   const original=window.fetch;
   window.fetch=async function(url,init,...rest){
    if(String(url).endsWith('/call')&&typeof init?.body==='string'&&JSON.parse(init.body).name==='read'&&JSON.parse(init.body).args[0]==='B.md'){
     window.fetch=original;window.readStarted=true;
     await new Promise(resolve=>{window.releaseRead=resolve;});
    }
    return original.call(this,url,init,...rest);
   };
  });
  const originalRow=await page.locator('.tree-row[data-path="B.md"]').elementHandle();
  await page.locator('.tree-row[data-path="B.md"] .tree-open').click();
  for(let i=0;!await page.evaluate(()=>window.readStarted);i++){assert(i<100);await page.waitForTimeout(10);}
  assert.equal(await page.locator('#editor').evaluate(el=>el.readOnly),true);
  assert.equal(await page.locator('#note-title').evaluate(el=>el.readOnly),true);
  assert.deepEqual(await page.evaluate(()=>window.outsideKeys),[],'Keys from outside the test reached the window (someone typed while it had focus)');
  await page.locator('#editor').focus();await page.keyboard.type('This must not modify the old note');await page.keyboard.press('Control+b');
  assert.equal(await page.locator('#editor').inputValue(),'Saved before switching');
  await page.evaluate(()=>window.releaseRead());await page.waitForFunction(()=>document.querySelector('#note-title').value==='B'&&!document.querySelector('#editor').readOnly);
  assert.equal(await fs.readFile(path.join(root,'A.md'),'utf8'),'Saved before switching');
  assert.equal(await page.locator('#editor').inputValue(),'Original B');
  assert(await originalRow.evaluate(el=>el.isConnected&&el.classList.contains('active')),'Navigating reuses sidebar rows');
  await fs.unlink(path.join(root,'A.md'));
  const failed=await page.evaluate(()=>window.still.read('A.md'));assert.equal(failed.ok,false);
  // Closing B tries to activate A. A failed read must leave B editable and saveable.
  await page.locator('.note-tab.selected .tab-close').click();
  await page.locator('#toast:not([hidden])').waitFor();
  await page.locator('#editor').fill('Still editing B');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Saved');
  assert.equal(await fs.readFile(path.join(root,'B.md'),'utf8'),'Still editing B');
  assert.equal(await page.locator('.note-tab.selected').getAttribute('data-path'),'B.md');
 });

 await fixture({'A.md':'Original'},async({page,root})=>{
  // A failed reload must keep the dirty flag as well as the unsaved text.
  const file=path.join(root,'A.md');
  await fs.rename(file,file+'.moved');
  await page.locator('#editor').fill('Keep this edit');
  await page.locator('#note-menu').click();
  await page.getByRole('menuitem',{name:'Reload from disk'}).click();
  await page.locator('#modal-submit').click();
  await page.locator('#toast:not([hidden])').waitFor();
  await fs.rename(file+'.moved',file);
  assert.equal(await page.locator('#editor').inputValue(),'Keep this edit');
  await page.keyboard.press('Control+s');
  await page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Saved');
  assert.equal(await fs.readFile(file,'utf8'),'Keep this edit');
 });

 await fixture({'Oversize.md':Buffer.alloc(8*1024*1024+1,65),'Small.md':'Still accessible'},async({page})=>{
  assert.match(await page.locator('#toast').textContent(),/8 MB/);
  assert.ok(await page.locator('#home').isVisible());
  await page.locator('#home-recent .home-row').filter({hasText:'Small'}).click();
  await page.locator('#editor').waitFor();
  assert.equal(await page.locator('#editor').inputValue(),'Still accessible');
 },()=>!document.querySelector('#toast').hidden);

 await fixture({'Folder/A.md':'[Sibling](./B.md)\n\n[Parent](../Root.md)','Folder/B.md':'[Back](./A.md)','Root.md':'Root note'},async({page})=>{
  await page.locator('#preview-mode').click();await page.locator('#preview a').filter({hasText:'Sibling'}).click();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='B');
  await page.locator('#preview a').filter({hasText:'Back'}).click();await page.waitForFunction(()=>document.querySelector('#note-title').value==='A');
  await page.locator('#preview a').filter({hasText:'Parent'}).click();await page.waitForFunction(()=>document.querySelector('#note-title').value==='Root');
 });

 await fixture({'A.md':'Original A','Folder/Child.md':'Child'},async({page,root})=>{
  // The host refuses these before reaching the Recycle Bin; nothing here can be mocked.
  for(const rel of ['', '.', '.\\', 'Folder\\..','Folder/../']){
   const result=await page.evaluate(rel=>window.still.trash(rel),rel);assert.equal(result.ok,false);assert.match(result.error,/Cannot remove/);
  }
  assert.equal(await fs.readFile(path.join(root,'A.md'),'utf8'),'Original A');
  await page.locator('#note-title').fill('a');await page.locator('#editor').focus();
  await page.waitForFunction(()=>document.querySelector('.tree-row[data-path="a.md"]')&&!document.querySelector('#editor').readOnly);
  assert.equal(await page.locator('#note-title').inputValue(),'a');assert.equal(await fs.readFile(path.join(root,'a.md'),'utf8'),'Original A');
  assert((await fs.readdir(root)).includes('a.md'));
  const renamed=await page.evaluate(()=>window.still.rename('Folder','folder'));assert.equal(renamed.ok,true);
  assert((await fs.readdir(root)).includes('folder'));
  await page.keyboard.press('Control+n');await page.locator('#modal-input').fill('.Hidden');await page.locator('#modal-submit').click();
  await page.locator('#modal-error:not([hidden])').waitFor();assert.match(await page.locator('#modal-error').textContent(),/start with a dot/);
  assert.equal(await fs.stat(path.join(root,'.Hidden.md')).then(()=>true,()=>false),false);await page.locator('#modal-cancel').click();
  const hiddenRename=await page.evaluate(()=>window.still.rename('a.md','.Hidden'));assert.equal(hiddenRename.ok,false);
  await fs.writeFile(path.join(root,'.Hidden.md'),'Existing hidden note');
  // Dropped files now reach the bridge as File objects rather than paths.
  const hiddenImport=await page.evaluate(()=>window.still.import([new File(['Imported'],'.Hidden.md')],''));assert.equal(hiddenImport.ok,false);assert.match(hiddenImport.error,/start with a dot/);
  assert.equal(await fs.readFile(path.join(root,'.Hidden.md'),'utf8'),'Existing hidden note');
 });

 await fixture({'A.md':'Original A'},async({app,page,env,data})=>{
  // Let the startup session save land first; a minimized window runs it late and it would overwrite the width below.
  const settled=async()=>{try{return Object.values(JSON.parse(await fs.readFile(path.join(data,'settings.json'),'utf8')).workspaces||{}).some(w=>w.session);}catch{return false;}};
  for(let i=0;!await settled();i++){assert(i<300,'startup session save never landed');await page.waitForTimeout(20);}
  await page.waitForTimeout(100);
  assert.equal((await app.win('minimize')).minimized,true);
  const duplicate=spawn(exe,[],{env:{...process.env,...env},windowsHide:true,stdio:'ignore'});
  const timeout=setTimeout(()=>duplicate.kill(),10000);
  try{const [code]=await once(duplicate,'exit');assert.equal(code,0);}finally{clearTimeout(timeout);}
  for(let i=0;(await app.win()).minimized;i++){assert(i<100,'The first window should be restored');await page.waitForTimeout(10);}
  assert.equal((await page.evaluate(()=>window.still.preferences({sidebarWidth:300}))).ok,true);
  assert.equal(JSON.parse(await fs.readFile(path.join(data,'settings.json'),'utf8')).sidebarWidth,300);
 });

 console.log('PASS: navigation editing guard, failed tab switch and reload recovery, sidebar reuse, relative note links, root-delete aliases, case-only note/folder renames, hidden-name rejection, duplicate-instance exit and window restoration.');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(stopWin32);
