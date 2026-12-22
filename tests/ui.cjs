const {launch,stopWin32}=require('./tauri-app.cjs');
const {serveUpdates}=require('./update-feed.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-ui-'))),root=path.join(temp,'Notes'),data=path.join(temp,'profile'),log=path.join(temp,'installation.json');
 await fs.mkdir(root);await fs.mkdir(data);
 await fs.writeFile(path.join(root,'Test.md'),'Original note');
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,last:'Test.md',browseOpen:true}));
 // Update states come from the real host, driven by a local feed (the page may not emit host events).
 const feed=await serveUpdates({contents:Buffer.alloc(1000,7)});
 const env={STILL_TEST_DATA:data,...feed.env(log)},note=path.join(root,'Shortcut folder','Context note.md');
 let app;
 try{
  feed.failing=true;
  app=await launch(env);
  const page=app.page;const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Test');
  assert.equal(await page.title(),'Still Notes');
  assert.equal((await app.win()).visible,true,'The native window is titled Still Notes');
  const versionLabel='v'+require('../package.json').version;
  // Updates live in Settings, opened from the title bar.
  await page.locator('#titlebar #settings').click();await page.locator('#updates-section').waitFor();
  assert.equal(await page.locator('#update-version').textContent(),`Still Notes ${versionLabel}`);
  assert.match(await page.locator('#update-label').textContent(),/^(Check for updates|Unavailable)$/);
  await page.keyboard.press('Escape');await page.locator('#settings-dialog').waitFor({state:'hidden'});
  assert.equal(await page.locator('#new-note, #new-folder, .side-actions').count(),0);
  await page.keyboard.press('Control+Shift+N');await page.locator('#modal-input').fill('Shortcut folder');await page.locator('#modal-submit').click();await page.locator('#modal').waitFor({state:'hidden'});
  await page.keyboard.press('Control+n');await page.locator('#modal-input').fill('Shortcut note');await page.locator('#modal-submit').click();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Shortcut note');
  assert.equal(await fs.readFile(path.join(root,'Shortcut folder','Shortcut note.md'),'utf8'),'');
  await page.locator('.tree-row[data-path="Shortcut folder"]').click({button:'right'});
  await page.getByRole('menuitem',{name:'New note',exact:true}).click();await page.locator('#modal-input').fill('Context note');await page.locator('#modal-submit').click();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Context note');
  assert.equal(await fs.readFile(note,'utf8'),'');
  // A failed automatic (background) check stays quiet: the button still offers a check.
  await page.locator('#settings').click();await page.locator('#settings-dialog').waitFor();
  for(let i=0;(await app.call('update-state')).value.status!=='error';i++){assert(i<300,'The automatic check never ran');await page.waitForTimeout(100);}
  await page.getByRole('button',{name:`Still Notes ${versionLabel} · Check for updates`,exact:true}).waitFor();
  assert.equal(await page.locator('#update-label').textContent(),'Check for updates');
  assert.equal(await page.locator('#toast').isVisible(),false);
  // A check only offers the signed release. Hold the explicit download at 37%.
  assert.equal(await page.locator('#update-daily').isChecked(),true);
  assert.equal(await page.locator('#update-automatic').isChecked(),false);
  feed.failing=false;feed.holdAt(0.37);
  await page.locator('#app-update').click();
  await page.getByRole('button',{name:`Still Notes ${versionLabel} · Download`,exact:true}).waitFor();
  assert.equal(feed.requests.some(url=>url.endsWith('.exe')),false);
  assert.match(await page.locator('#update-daily-hint').textContent(),/Last checked/);
  await page.locator('#app-update').click();
  await page.getByRole('button',{name:`Still Notes ${versionLabel} · Downloading update · 37%`,exact:true}).waitFor();assert.equal(await page.locator('#app-update').isDisabled(),true);
  assert.equal(await page.locator('#update-label').textContent(),'37%');
  assert(await page.locator('#update-label').isVisible(),'The percentage stays visible beside the progress ring');
  feed.release();
  await page.getByRole('button',{name:`Still Notes ${versionLabel} · Restart to update`,exact:true}).waitFor();
  assert.equal(await page.locator('#update-label').textContent(),'Restart to update');
  assert.match(await page.locator('#update-status').textContent(),/99\.0\.0 is ready/);
  assert.doesNotMatch(await page.locator('#update-status').textContent(),/when you close/);
  assert.match(await page.locator('#app-update').getAttribute('title'),/Still Notes 99\.0\.0/);
  assert.equal(await page.locator('#settings.has-update').count(),1);
  await page.keyboard.press('Escape');await page.locator('#settings-dialog').waitFor({state:'hidden'});
  assert.equal(await page.getByRole('button',{name:'Settings · Update ready'}).count(),1);
  // A conflicting disk edit must block both restart and normal close.
  await fs.writeFile(note,'External edit');
  await page.locator('#editor').fill('Keep my unsaved edit');await page.locator('#settings').click();await page.locator('#app-update').click();
  await page.getByRole('alert').filter({hasText:'This note changed in another app'}).waitFor();
  // Autosave can show this alert before the restart's own save finishes.
  await page.waitForFunction(()=>!document.querySelector('#settings-dialog').open&&!document.body.inert,null,{timeout:5000});
  assert.equal(await page.locator('#editor').inputValue(),'Keep my unsaved edit');
  await page.locator('#close').click();
  await page.locator('#modal').getByRole('button',{name:'Keep editing'}).click();
  await page.locator('#modal').waitFor({state:'hidden'});await page.waitForFunction(()=>!document.body.inert);
  assert.equal(await page.locator('#editor').inputValue(),'Keep my unsaved edit');
  assert.equal(await fs.readFile(note,'utf8'),'External edit');
  await fs.writeFile(note,'');
  // Restarting closes Settings first, so the outcome shows over the note. An installer
  // changed after download fails verification, which also checks UI recovery after failure.
  await fs.writeFile(feed.installer(data),'Tampered installer');
  await page.locator('#editor').fill('Saved before update');await page.locator('#settings').click();await page.locator('#app-update').click();
  await page.locator('#settings-dialog').waitFor({state:'hidden'});
  await page.getByRole('alert').filter({hasText:'did not pass release verification'}).waitFor();
  assert.equal(await fs.readFile(note,'utf8'),'Saved before update');
  assert.equal(await page.locator('body').evaluate(body=>body.inert),false);
  assert.equal((await app.call('update-state')).value.status,'error');
  await app.win('setBounds',{x:40,y:40,width:680,height:500});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('#editor').fill('Saved before close');await page.locator('#close').click();assert.equal(await app.waitExit(),0);
  assert.equal(await fs.readFile(note,'utf8'),'Saved before close');assert.deepEqual(errors,[]);
  assert.equal(await fs.stat(log).then(()=>true,()=>false),false,'A failed update must not install on close');
  console.log('PASS: installed version label, keyboard/context creation, quiet background failure, update progress, save-before-install, conflict blocking, install failure recovery, minimum layout, save-before-close.');
 }finally{await app?.close().catch(()=>app.kill());await feed.close();stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
