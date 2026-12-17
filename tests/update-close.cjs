// Drives the Rust updater against a local signed feed. The test-hooks build records
// the installer launch in STILL_TEST_INSTALL_LOG instead of running it, then exits.
const {launch,stopWin32}=require('./tauri-app.cjs');
const {serveUpdates}=require('./update-feed.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),assert=require('node:assert/strict');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-update-close-')));
 const profile=async name=>{const data=path.join(temp,name),root=path.join(data,'Notes');await fs.mkdir(root,{recursive:true});await fs.writeFile(path.join(root,'Test.md'),'Original note');await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,last:'Test.md'}));return {data,root};};
 const open=async(env)=>{const app=await launch(env);await app.page.waitForFunction(()=>document.querySelector('#note-title').value==='Test');return app;};
 try{
  for(const relaunch of [false,true]){
   const feed=await serveUpdates(),{data,root}=await profile(relaunch?'restart':'close'),log=path.join(data,'installation.json');
   const app=await open({STILL_TEST_DATA:data,...feed.env(log)});
   try{
    const page=app.page,versionLabel='v'+(await app.call('update-state')).value.currentVersion;
    await page.locator('#settings').click();
    if(!relaunch)await page.locator('#update-automatic').check();
    await page.getByRole('button',{name:`Still Notes ${versionLabel} · Check for updates`,exact:true}).click();
    if(relaunch)await page.getByRole('button',{name:`Still Notes ${versionLabel} · Download`,exact:true}).click();
    await page.getByRole('button',{name:`Still Notes ${versionLabel} · Restart to update`,exact:true}).waitFor();
    assert.equal(await page.locator('#update-label').textContent(),'Restart to update');
    // The verified installer is cached in the profile's updates folder.
    assert.equal(crypto.createHash('sha512').update(await fs.readFile(feed.installer(data))).digest('base64'),feed.info.files[0].sha512);
    await page.keyboard.press('Escape');await page.locator('#settings-dialog').waitFor({state:'hidden'});
    // Restart/close directly from the input event, before the autosave timer fires.
    await page.evaluate(relaunch=>{
     const editor=document.querySelector('#editor');
     editor.value='Saved at installer launch';editor.dispatchEvent(new Event('input'));
     editor.setSelectionRange(4,9);
     document.querySelector(relaunch?'#app-update':'#close').click();
    },relaunch);
    assert.equal(await app.waitExit(),0);
    const installed=JSON.parse(await fs.readFile(log,'utf8'));
    assert.equal(installed.relaunch,relaunch);assert.equal(path.basename(installed.installer),feed.file);
    assert.equal(installed.note,'Saved at installer launch');
    assert.equal(await fs.readFile(path.join(root,'Test.md'),'utf8'),'Saved at installer launch');
    const session=Object.values(installed.settings.workspaces)[0].session;
    assert.equal(session.note.path,'Test.md');
    assert.equal(session.note.selectionStart,4);assert.equal(session.note.selectionEnd,9);
    assert(installed.settings.window.bounds.width>0);
   }finally{await app.close().catch(()=>app.kill());await feed.close();}
  }
  // A release signed by another key, or whose installer does not match the signed
  // checksum, never becomes ready; closing then just closes.
  for(const bad of ['signature','checksum']){
   const feed=await serveUpdates(bad==='signature'?{signer:crypto.generateKeyPairSync('ed25519').privateKey}:{sha512:crypto.createHash('sha512').update('Another installer').digest('base64')});
   const {data}=await profile('bad-'+bad),log=path.join(data,'installation.json');
   const app=await open({STILL_TEST_DATA:data,...feed.env(log)});
   try{
    assert((await app.call('update-preference','automatic',true)).ok);
    const state=(await app.call('check-updates')).value;
    assert.equal(state.status,'error',bad);assert.match(state.message,/did not pass release verification/);
    assert.equal(feed.requests.some(url=>url===`/v99.0.0/${feed.file}`),bad==='checksum','Only a verified signature allows the download');
    assert.equal(await fs.stat(feed.installer(data)).then(()=>true,()=>false),false);
    assert.equal(await app.close(),0);
    assert.equal(await fs.stat(log).then(()=>true,()=>false),false);
   }finally{await app.close().catch(()=>app.kill());await feed.close();}
  }
  console.log('PASS: signed update metadata and installer checksums are verified, notes/session/window state are saved before silent close/restart installation, and normal close does not relaunch.');
 }finally{stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
