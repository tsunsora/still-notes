const {launch,stopWin32}=require('./tauri-app.cjs');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
(async()=>{
 // Without STILL_TEST_DATA the app keeps its real identifier, so an open Still Notes
 // would take the single-instance lock and this launch would only focus it.
 const running=execFileSync('tasklist',['/FO','CSV','/NH'],{encoding:'utf8'}).split(/\r?\n/).filter(line=>/^"(Still Notes|still-notes)\.exe"/i.test(line));
 if(running.length){console.log('SKIP: identity.cjs needs Still Notes closed (it uses the real app identifier); found '+running.map(l=>l.split('","')[0].slice(1)+' pid '+l.split('","')[1]).join(', ')+'.');return;}
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-identity-'))),appData=path.join(temp,'Roaming'),legacy=path.join(appData,'Still'),notes=path.join(temp,'Existing notes');
 await fs.mkdir(legacy,{recursive:true});await fs.mkdir(path.join(notes,'Folder'),{recursive:true});
 const last=path.join('Folder','Saved.md'),content='Existing notes survive the product rename.';
 await fs.writeFile(path.join(notes,last),content);
 const key=crypto.createHash('sha256').update((await fs.realpath(notes)).toLowerCase()).digest('hex');
 await fs.writeFile(path.join(legacy,'settings.json'),JSON.stringify({root:notes,last,repositories:[notes],mode:'preview',sidebarWidth:304,workspaces:{[key]:{icons:[],orders:[],session:{expanded:['Folder'],selectedFolder:'Folder',note:{path:last,selectionStart:4,selectionEnd:9}}}}}));
 // STILL_TEST_APPDATA (test-hooks builds) stands in for %APPDATA%. Do not use
 // STILL_TEST_DATA: this exercises the production legacy-profile path.
 const env={STILL_TEST_DATA:undefined,STILL_TEST_APPDATA:appData,WEBVIEW2_USER_DATA_FOLDER:path.join(temp,'webview'),STILL_TEST_NOTES:path.join(temp,'Unexpected notes')};
 const app=await launch(env);
 try{
  // A session saved before tabs opens on Home, with its note in a tab that
  // reopens at the saved selection.
  const page=app.page;await page.locator('#home').waitFor();
  assert.deepEqual(await page.locator('.note-tab').evaluateAll(tabs=>tabs.map(t=>t.dataset.path)),[last]);
  await page.locator('.note-tab .tab-open').click();await page.waitForFunction(()=>document.querySelector('#note-title').value==='Saved');
  // The native window title (found by Win32 as "Still Notes"), the page title and the brand.
  assert.equal((await app.win()).visible,true);
  assert.equal(await page.title(),'Still Notes');
  assert.equal(await page.locator('#preview').isVisible(),true);assert.equal(await page.locator('#editor').inputValue(),content);
  assert.equal(await page.locator('.tree-row[data-path="Folder"] .tree-open').getAttribute('aria-expanded'),'true');
  await page.waitForFunction(()=>document.querySelector('#editor').selectionStart===4&&document.querySelector('#editor').selectionEnd===9);
  await page.locator('#browse-toggle').click();
  await page.waitForFunction(()=>Math.round(document.querySelector('#sidebar').getBoundingClientRect().width)===304);
  await page.locator('#close').click();await app.waitExit();
  const saved=JSON.parse(await fs.readFile(path.join(legacy,'settings.json'),'utf8'));assert.deepEqual(saved.repositories,[notes]);assert.equal(saved.last,last);
  assert.equal(saved.mode,'preview');assert.equal(saved.sidebarWidth,304);assert.equal(saved.workspaces[key].session.expanded[0],'Folder');
  assert.equal(await fs.readFile(path.join(notes,last),'utf8'),content);
  assert.deepEqual(await fs.readdir(appData),['Still'],'The profile is %APPDATA%\\Still and no "Still Notes" profile is created');
  assert.equal(await fs.stat(path.join(appData,'Still Notes','settings.json')).then(()=>true,()=>false),false);
  assert.equal(await fs.stat(env.STILL_TEST_NOTES).then(()=>true,()=>false),false);
  console.log('PASS: Still Notes identity (window, page, brand) and reuse of the existing %APPDATA%\\Still profile, notes, repositories, view, folder expansion, sidebar width, and selection.');
 }finally{await app.close().catch(()=>app.kill());stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
