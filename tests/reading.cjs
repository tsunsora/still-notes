// Tasks, notebook images, the heading outline, list editing and settling a conflict.
const {launch,stopWin32}=require('./tauri-app.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const PIXEL=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-reading-'))),root=path.join(temp,'Notes'),data=path.join(temp,'profile'),file=path.join(root,'Beds.md');
 await fs.mkdir(path.join(root,'img'),{recursive:true});await fs.mkdir(data);await fs.writeFile(path.join(root,'img','a b.png'),PIXEL);
 const text='# Beds\n\n- [ ] one\n- [x] two\n\n```\n- [ ] code\n```\n\n![plan](img/a%20b.png) ![gone](img/none.png) ![out](../secret.png)\n\n## Soil\n\n'+'text\n\n'.repeat(60)+'## Tools\n\nend\n';
 await fs.writeFile(file,text.replaceAll('\n','\r\n'));
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,last:'Beds.md',mode:'preview'}));
 const app=await launch({STILL_TEST_DATA:data}),{page}=app,errors=[];page.on('pageerror',e=>errors.push(e.message));
 const $=s=>page.locator(s),read=()=>fs.readFile(file,'utf8');
 const eventually=async(check,message)=>{for(const end=Date.now()+5000;!await check();){assert(Date.now()<end,message);await page.waitForTimeout(40);}};
 try{
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Beds');
  await app.win('setBounds',{x:0,y:0,width:1240,height:800});
  // Read
  assert.equal(await $('#preview h1').isVisible(),false,'The title is not repeated');
  await $('#preview input').first().click();
  await eventually(async()=>(await read())===text.replace('[ ] one','[x] one').replaceAll('\n','\r\n'),'Ticking a task changes one character');
  await $('#preview input').nth(1).focus();await page.keyboard.press('Space');
  await eventually(async()=>(await read()).includes('- [ ] two'),'The keyboard ticks tasks too');
  assert((await read()).includes('- [ ] code'));
  await page.waitForFunction(()=>document.querySelector('img[alt=plan]').naturalWidth===1&&document.querySelector('img[alt=gone]').classList.contains('missing'));
  assert.equal(await $('img[alt=out]').getAttribute('src'),null,'Images outside the notebook are not requested');
  assert.equal((await app.call('image','..\\profile\\settings.json')).ok,false);
  assert.equal((await app.call('image','..\\x.png')).ok,false);
  await $('#outline').waitFor();
  await $('#outline-toggle').click();assert(await $('#outline').isHidden());
  assert.equal(await $('#outline-toggle').getAttribute('aria-expanded'),'false');
  await $('#outline-toggle').click();await $('#outline').waitFor();
  assert.deepEqual(await $('#outline button').allTextContents(),['Soil','Tools']);
  const fits=await page.evaluate(()=>document.querySelector('#outline').getBoundingClientRect().left>=document.querySelector('#preview').getBoundingClientRect().right+8);
  assert(fits,'The outline stays clear of the text');
  await $('#outline button').nth(1).click();
  await page.waitForFunction(()=>document.querySelector('#writing-area').scrollTop>300&&document.querySelector('#outline [aria-current]'));
  // Write
  await $('#edit-mode').click();
  await $('#outline button').nth(1).click();
  assert.equal(await $('#editor').evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'## Tools');
  const editor=$('#editor');
  await editor.fill('');await page.keyboard.type('1. one');await page.keyboard.press('Enter');await page.keyboard.type('two');
  await page.keyboard.press('Enter');await page.keyboard.press('Tab');await page.keyboard.type('deep');await page.keyboard.press('Shift+Tab');await page.keyboard.press('Shift+Tab');
  assert.equal(await editor.inputValue(),'1. one\n2. two\n3. deep');
  await page.keyboard.press('Enter');await page.keyboard.press('Enter');await page.keyboard.type('after');
  assert.equal(await editor.inputValue(),'1. one\n2. two\n3. deep\nafter');
  await page.keyboard.press('Control+z');await page.keyboard.press('Control+z');
  assert((await editor.inputValue()).startsWith('1. one\n2. two\n3. deep'),'List edits can be undone');
  await editor.fill('a\nmine\nc');await page.keyboard.press('Control+s');await page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Saved');
  // A conflict uses the status area without moving the text.
  const lineTop=await editor.evaluate(el=>el.getBoundingClientRect().top);
  await fs.writeFile(file,'a\ntheirs\nc');
  await page.keyboard.press('End');await page.keyboard.type('!');
  await $('#conflict').waitFor();assert.equal(await $('#toast').isVisible(),false,'The bar replaces the passing message');
  assert.equal(await editor.evaluate(el=>el.getBoundingClientRect().top),lineTop);
  assert(await $('#conflict').evaluate(bar=>bar.getBoundingClientRect().top>=document.querySelector('#writing-area').getBoundingClientRect().bottom-1));
  assert(await $('footer').isHidden());
  assert(await $('#format-bar').isVisible(),'A save conflict leaves editing tools available');
  await $('#conflict-compare').click();await $('#compare-dialog').waitFor();
  assert.deepEqual(await $('.compare-theirs span:last-child').allTextContents(),['theirs','c']);
  assert.equal(await $('.compare-mine').count(),2);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+s');await page.waitForTimeout(200);
  assert.equal(await read(),'a\ntheirs\nc','Comparing never lets a save overwrite the other version');
  await $('#conflict-copy').click();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Beds (copy)');
  assert.equal(await $('#conflict').isVisible(),false);
  assert.equal(await fs.readFile(path.join(root,'Beds (copy).md'),'utf8'),(await editor.inputValue()).replaceAll('\n','\r\n'),'A copy keeps the line endings');
  await $('.note-tab .tab-open').first().click();await page.waitForFunction(()=>document.querySelector('#editor').value==='a\ntheirs\nc');
  // In a compact window the warning wraps. It must not cover a partially visible last line.
  await app.win('setBounds',{x:0,y:0,width:680,height:480});
  await page.waitForFunction(()=>innerWidth<=700);
  await fs.writeFile(file,'newer');
  await editor.fill('Walking by the river.\n'.repeat(45)+'Final line.');
  await page.keyboard.press('Control+End');await page.keyboard.type('!');
  await $('#conflict').waitFor();
  assert(await editor.evaluate(el=>el.selectionStart===el.value.length&&
   el.getBoundingClientRect().bottom<=document.querySelector('#conflict').getBoundingClientRect().top+1),
   'The last line and cursor stay visible above the warning');
  await $('#conflict-theirs').click();await $('#modal-submit').click();
  await page.waitForFunction(()=>document.querySelector('#editor').value==='newer'&&document.querySelector('#conflict').hidden);
  assert.deepEqual(errors,[]);
  console.log('PASS: tasks, images, outline, list keys, comparing and settling conflicts.');
 }finally{await app.kill();stopWin32();await new Promise(r=>setTimeout(r,300));await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
