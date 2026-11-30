// An update-enabled build (no Windows certificate involved) checks automatically and
// on request, without warnings or external links, and notes save on close.
const {launch,stopWin32}=require('./tauri-app.cjs');
const {serveUpdates}=require('./update-feed.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-manual-updates-'))),data=path.join(temp,'profile'),root=path.join(temp,'Notes');
 await fs.mkdir(data);await fs.mkdir(root);
 await fs.writeFile(path.join(root,'Test.md'),'Original note');
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,last:'Test.md'}));
 const version=require('../package.json').version;
 // The feed's latest release is the running version, so every check ends "current".
 const feed=await serveUpdates({version});
 let app;
 try{
  app=await launch({STILL_TEST_DATA:data,...feed.env()});
  const page=app.page;
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Test');
  // Record every host call, so external links would show up.
  await page.evaluate(()=>{window.hostCalls=[];const original=window.fetch;window.fetch=function(url,init,...rest){if(String(url).endsWith('/call')&&typeof init?.body==='string')window.hostCalls.push(JSON.parse(init.body));return original.call(this,url,init,...rest);};});
  const initial=await page.evaluate(()=>window.still['update-state']());
  assert.equal(initial.ok,true);const state=initial.value;
  assert.equal(state.status,'idle');assert.equal(state.reason,'');assert.equal(state.message,'');
  const versionLabel='v'+state.currentVersion,button=page.locator('#app-update');
  await page.locator('#settings').click();await button.waitFor();assert.equal(await page.locator('#update-label').textContent(),'Check for updates');
  assert.equal(await button.getAttribute('aria-label'),`Still Notes ${versionLabel} · Check for updates`);
  // The first automatic check runs 10 s after start.
  for(let i=0;(await page.evaluate(()=>window.still['update-state']())).value.status!=='current';i++){assert(i<300,'The automatic check never finished');await page.waitForTimeout(100);}
  assert.equal(feed.checks(),1);assert.equal((await page.evaluate(()=>window.still['update-state']())).value.background,true);
  // Then two clicks and a direct call each check; resuming soon after a check does not.
  const checked=async n=>{for(let i=0;feed.checks()<n||(await page.evaluate(()=>window.still['update-state']())).value.status==='checking';i++){assert(i<100,'check '+n+' never finished');await page.waitForTimeout(50);}};
  await button.click();await checked(2);await button.click();await checked(3);
  await page.evaluate(async()=>{await window.still['check-updates']();await window.still['resume-updates']();window.dispatchEvent(new Event('online'));});
  await page.waitForTimeout(500);
  assert.equal(feed.checks(),4);
  assert.deepEqual(await page.evaluate(()=>window.hostCalls.filter(c=>c.name==='external')),[]);
  assert.equal((await page.evaluate(()=>window.still['update-state']())).value.status,'current');
  await page.waitForFunction(()=>document.querySelector('#update-label').textContent==='Check again');
  assert.equal(await page.locator('#toast').isVisible(),false);
  await page.keyboard.press('Escape');await page.locator('#settings-dialog').waitFor({state:'hidden'});
  await page.locator('#editor').fill('Automatic updates keep saving normally');
  await page.locator('#close').click();await app.waitExit();
  assert.equal(await fs.readFile(path.join(root,'Test.md'),'utf8'),'Automatic updates keep saving normally');
  console.log('PASS: update-enabled startup checks automatically and on request without warnings or external links, resuming does not re-check early, and notes save on close.');
 }finally{await app?.close().catch(()=>app.kill());await feed.close();stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
