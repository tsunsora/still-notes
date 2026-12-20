// Keep the profile across app launches. A recorded handoff deliberately leaves
// the installed version unchanged, simulating an interrupted Windows update.
const {launch,stopWin32}=require('./tauri-app.cjs');
const {serveUpdates}=require('./update-feed.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const data=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-update-policy-')));
 const feed=await serveUpdates(),log=path.join(data,'handoff.json'),root=path.join(data,'Notes');
 let app;
 const open=async(source=feed)=>{
  app=await launch({STILL_TEST_DATA:data,...source.env(log)});
  await app.page.locator('#settings').click();
  await app.page.locator('#update-daily').waitFor();
 };
 const call=async(name,...args)=>{
  const result=await app.call(name,...args);
  assert(result.ok,result.error);
  return result.value;
 };
 const noInstall=async()=>assert.rejects(fs.stat(log),{code:'ENOENT'});
 const close=async()=>{assert.equal(await app.close(),0);app=null;};
 const toggle=async(key,on)=>{
  const input=app.page.locator('#update-'+key);
  await input.setChecked(on);
  await app.page.waitForFunction(key=>!document.querySelector('#update-'+key).disabled,key);
  const state=await call('update-state');
  assert.equal(state[key],on);
  return state;
 };
 try{
  await fs.mkdir(root);
  await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root}));
  await open();
  assert.equal((await toggle('daily',false)).automatic,false);
  assert.equal((await toggle('automatic',true)).daily,true);
  assert.equal((await toggle('daily',false)).automatic,false);
  assert.equal((await call('check-updates')).status,'available');
  // A small update can finish while Settings is still waiting for its preference
  // snapshot. Hold that response until the real host has announced "ready".
  feed.holdAt(.35);
  const page=app.page;
  await page.evaluate(()=>{
   const original=window.fetch;
   window.fetch=async function(url,init,...rest){
    const response=original.call(this,url,init,...rest);
    if(String(url).endsWith('/call')&&typeof init?.body==='string'&&JSON.parse(init.body).name==='update-state'){
     window.fetch=original;
     const snapshot=await response;
     await new Promise(resolve=>{window.releaseSnapshot=resolve;});
     return snapshot;
    }
    return response;
   };
  });
  await page.locator('#update-automatic').check();
  await page.waitForFunction(()=>!!window.releaseSnapshot,null,{timeout:5000});
  feed.release();
  await page.locator('#app-update[data-status=ready]').waitFor();
  await page.evaluate(()=>window.releaseSnapshot());
  await page.waitForFunction(()=>!document.querySelector('#update-automatic').disabled);
  assert.equal(await page.locator('#app-update').getAttribute('data-status'),'ready','A slow settings response must not overwrite a completed download');
  assert.equal(feed.checks(),1,'Enabling automatic downloads uses the fresh signed offer');
  assert.equal((await toggle('daily',false)).automatic,false);
  await close();await noInstall();

  await open();
  const remembered=await call('update-state');
  assert.equal(remembered.daily,false);assert.equal(remembered.automatic,false);
  assert.equal(remembered.status,'known');assert(remembered.lastChecked>0);
  assert.equal((await app.call('install-update')).ok,false);
  assert.equal((await call('download-update')).status,'known');
  assert.equal(feed.checks(),1);
  assert.equal((await call('check-updates')).status,'ready');
  assert.equal(feed.requests.filter(url=>url.endsWith('.exe')).length,1,'Reuse the verified download');
  await toggle('automatic',true);
  assert.match(await app.page.locator('#update-status').textContent(),/when you close/);
  await close();
  assert.equal(JSON.parse(await fs.readFile(log,'utf8')).relaunch,false);
  await fs.unlink(log);

  await open();
  assert.equal((await call('update-state')).failedInstall,true);
  assert.match(await app.page.locator('#update-status').textContent(),/didn.t install/);
  // A restart, a focus change and going online must respect the last successful check.
  await app.page.waitForTimeout(11000);
  await call('resume-updates');
  assert.equal(feed.checks(),2);
  await app.page.locator('#app-update').click();
  await app.page.locator('#app-update[data-status=ready]').waitFor();
  const failed=await call('update-state');
  assert(failed.automatic&&failed.daily&&failed.failedInstall);
  await close();await noInstall();

  await open();
  assert.equal((await call('check-updates')).status,'ready');
  await app.page.locator('#app-update[data-status=ready]').click();
  assert.equal(await app.waitExit(),0);app=null;
  assert.equal(JSON.parse(await fs.readFile(log,'utf8')).relaunch,true);
  await fs.unlink(log);
  // A later release with a different checksum must still install automatically.
  const newer=await serveUpdates({version:'99.0.1',contents:Buffer.from('Replacement installer')});
  try{
   await open(newer);
   const replacement=await call('check-updates');
   assert.equal(replacement.status,'ready');
   assert.equal(replacement.failedInstall,false);
   await close();
   const next=JSON.parse(await fs.readFile(log,'utf8'));
   assert.equal(next.relaunch,false);
   assert.equal(path.basename(next.installer),newer.file);
   await assert.rejects(fs.stat(feed.installer(data)),{code:'ENOENT'});
  }finally{await newer.close();}
  console.log('PASS: daily checks and opt-in installs persist, cached releases require fresh verification, and failed updates only retry on request.');
 }finally{
  if(app)await app.kill();
  await feed.close();stopWin32();
  await fs.rm(data,{recursive:true,force:true}).catch(()=>{});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
