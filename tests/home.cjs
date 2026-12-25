// Home and tabs: dated lines in Coming up, pins, quick capture, tab keys, and
// tabs that follow renames, removals and restarts.
const {launch,stopWin32}=require('./tauri-app.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-home-'))),root=path.join(temp,'Notes'),data=path.join(temp,'profile');
 await fs.mkdir(path.join(root,'Lists'),{recursive:true});await fs.mkdir(data);
 const day=offset=>{const d=new Date();d.setDate(d.getDate()+offset);return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});};
 const subs=path.join('Lists','Subscriptions.md');
 await fs.writeFile(path.join(root,subs),`# Subscriptions\n- Music renews ${day(2)}\n- [x] Paid ${day(1)}\n- Domain ends ${day(400)}\n`);
 await fs.writeFile(path.join(root,'Gifts.md'),`${day(0)} - Gift for Sam\n`);
 await fs.writeFile(path.join(root,'Plain.md'),'No dates here');
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,last:'Plain.md'}));
 const errors=[];let app,page;
 const start=async()=>{app=await launch({STILL_TEST_DATA:data});page=app.page;page.on('pageerror',e=>errors.push(e.message));};
 const tabs=()=>page.locator('.note-tab').evaluateAll(list=>list.map(t=>t.dataset.path));
 const title=()=>page.locator('#note-title').inputValue();
 try{
  await start();
  // A fresh profile opens the last note in a tab; the notes list starts hidden.
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Plain');
  assert.deepEqual(await tabs(),['Plain.md']);
  assert.equal(await page.locator('#app').evaluate(el=>el.classList.contains('sidebar-hidden')),true);
  assert.equal(await page.locator('#browse-toggle').getAttribute('aria-pressed'),'false');

  // Home moves within the menu. Alt+Home belongs to the app even while the menu has focus.
  await page.locator('#note-menu').click();
  await page.keyboard.press('End');await page.keyboard.press('Home');
  assert(await page.locator('#context button').first().evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Alt+Home');await page.locator('#home').waitFor();
  assert(await page.locator('#context').isHidden());

  // Home lists dated lines soonest first without their dates, skipping finished tasks.
  await page.locator('#home-upcoming .home-row').nth(2).waitFor();
  const upcoming=await page.locator('#home-upcoming .home-row').evaluateAll(rows=>rows.map(r=>[r.querySelector('.home-day').textContent,r.querySelector('.home-primary').textContent,r.querySelector('.home-secondary').textContent]));
  assert.deepEqual(upcoming.map(r=>r.slice(1)),[['Gift for Sam','Gifts'],['Music renews','Subscriptions'],['Domain ends','Subscriptions']]);
  assert.deepEqual(upcoming.slice(0,2).map(r=>r[0]),['Today','In 2 days']);
  assert.equal(await page.locator('#pinned-title').isHidden(),true);
  assert.equal(await page.locator('#home-recent .home-row').count(),3);

  const targets=await page.locator('#home-recent li').first().evaluate(item=>{
   const note=item.querySelector('.home-row').getBoundingClientRect(),pin=item.querySelector('.pin-toggle').getBoundingClientRect();
   return [(note.right+pin.left)/2,pin.left+8].map(x=>document.elementFromPoint(x,pin.top+pin.height/2)?.closest('button')?.className);
  });
  assert.deepEqual(targets,['home-row','pin-toggle']);
  // A warm visit must pick up files changed outside the editor.
  await fs.writeFile(path.join(root,'Plain.md'),'Updated while reading another note');

  // Choosing a dated line opens its note at that line.
  await page.locator('#home-upcoming .home-row').nth(1).click();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Subscriptions');
  assert.equal(await page.locator('#editor').evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),`- Music renews ${day(2)}`);
  assert.deepEqual(await tabs(),['Plain.md',subs]);

  // Pin from the tab's menu; Home and the capture menu list it.
  await page.locator(`.note-tab[data-path="${subs.replaceAll('\\','\\\\')}"]`).click({button:'right'});
  await page.getByRole('menuitem',{name:'Pin to Home'}).click();
  await page.keyboard.press('Alt+Home');await page.locator('#home').waitFor();
  await page.locator('#home-pinned .home-row').first().waitFor();
  await page.locator('#home-recent .home-secondary').filter({hasText:'Updated while reading another note'}).waitFor();
  assert.equal(await page.locator('#home-recent .home-primary').count(),2);
  assert.equal(await page.locator('#home-recent .home-primary').filter({hasText:'Subscriptions'}).count(),0);
  assert.deepEqual(await page.locator('#home-pinned .home-primary').allTextContents(),['Subscriptions']);
  assert.deepEqual(await page.locator('#capture-target option').allTextContents(),['Inbox','Subscriptions']);

  // Quick capture creates Inbox on first use and appends a list item.
  await page.locator('#capture-input').fill('  Call the   dentist ');await page.keyboard.press('Enter');
  await page.locator('#capture-status').filter({hasText:'Added to Inbox'}).waitFor();
  assert.equal(await fs.readFile(path.join(root,'Inbox.md'),'utf8'),'- Call the dentist\n');
  await page.locator('#capture-input').fill('Second thought');await page.locator('#capture-add').click();
  await page.locator('#capture-target').selectOption({label:'Subscriptions'});
  await page.locator('#capture-input').fill('Cancel the trial');await page.keyboard.press('Enter');
  await page.locator('#capture-status').filter({hasText:'Added to Subscriptions'}).waitFor();
  assert.equal(await fs.readFile(path.join(root,'Inbox.md'),'utf8'),'- Call the dentist\n- Second thought\n');
  assert.match(await fs.readFile(path.join(root,subs),'utf8'),/Domain ends .*\n- Cancel the trial\n$/);
  assert.equal(await page.locator('#capture-input').inputValue(),'');

  // Tab keys: Ctrl+Tab cycles through Home and the tabs; Ctrl+W closes the current tab.
  await page.keyboard.press('Control+Tab');await page.waitForFunction(()=>document.querySelector('#note-title').value==='Plain');
  await page.keyboard.press('Control+Tab');await page.waitForFunction(()=>document.querySelector('#note-title').value==='Subscriptions');
  await page.locator('#editor').click();await page.keyboard.press('Control+Shift+Tab');await page.waitForFunction(()=>document.querySelector('#note-title').value==='Plain');
  await page.keyboard.press('Control+w');await page.waitForFunction(()=>document.querySelector('#note-title').value==='Subscriptions');
  assert.deepEqual(await tabs(),[subs]);

  // Renaming an open note renames its tab and keeps its pin.
  await page.locator('#note-title').fill('Renewals');await page.locator('#editor').click();
  const renewals=path.join('Lists','Renewals.md');
  await page.waitForFunction(rel=>document.querySelector('.note-tab')?.dataset.path===rel,renewals);
  await page.locator('#editor').fill('Edited in a tab');
  // A middle click closes a tab and saves it first.
  await page.locator('.note-tab').click({button:'middle'});await page.locator('#home').waitFor();
  assert.equal(await fs.readFile(path.join(root,renewals),'utf8'),'Edited in a tab');
  assert.deepEqual(await tabs(),[]);
  await page.locator('#home-pinned .home-primary').filter({hasText:'Renewals'}).waitFor();

  // Tabs and the open view come back after a restart.
  await page.locator('#home-recent .home-row').filter({hasText:'Gifts'}).click();await page.waitForFunction(()=>document.querySelector('#note-title').value==='Gifts');
  await page.locator('#home-tab').click();await page.locator('#home-pinned .home-row').first().click();await page.waitForFunction(()=>document.querySelector('#note-title').value==='Renewals');
  await page.locator('#close').click();await app.waitExit();
  await start();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Renewals');
  assert.deepEqual(await tabs(),['Gifts.md',renewals]);
  await page.locator('#home-tab').click();await page.locator('#home').waitFor();
  await page.locator('#close').click();await app.waitExit();
  await start();
  await page.locator('#home').waitFor();assert.deepEqual(await tabs(),['Gifts.md',renewals]);

  // Moving a note to the Recycle Bin closes its tab and drops its pin.
  await page.locator('.note-tab').nth(1).click({button:'right'});await page.getByRole('menuitem',{name:'Move to Recycle Bin'}).click();await page.locator('#modal-submit').click();
  await page.waitForFunction(()=>document.querySelectorAll('.note-tab').length===1);
  await page.locator('#pinned-title').waitFor({state:'hidden'});
  assert.deepEqual((await app.call('init')).value.pins,[]);
  assert(await page.locator('#capture-target').isHidden());
  assert.equal(await page.locator('#capture-input').getAttribute('aria-label'),'Add a line to Inbox');

  // Long lists start short and keyboard focus moves to the first revealed date.
  await fs.writeFile(path.join(root,'Schedule.md'),Array.from({length:6},(_,i)=>'Walk on '+day(i+3)).join('\n'));
  await page.keyboard.press('F5');
  const more=page.locator('[aria-controls="home-upcoming"]');
  const entries=page.locator('#home-upcoming .home-row:visible');
  await more.waitFor();
  assert.equal(await entries.count(),4);
  await more.press('Enter');
  assert.equal(await entries.count(),7);
  assert(await entries.nth(4).evaluate(el=>el===document.activeElement));
  assert.equal(await more.getAttribute('aria-expanded'),'true');
  await more.click();
  assert.equal(await entries.count(),4);
  assert.equal(await more.getAttribute('aria-expanded'),'false');
  // A past entry is still reachable, but never displaces upcoming lines.
  await fs.appendFile(path.join(root,'Schedule.md'),'\nReturned the keys on '+day(-1));
  await page.keyboard.press('F5');
  const past=page.locator('#past-week summary');
  await past.waitFor();
  assert.equal(await entries.count(),4);
  assert(await page.locator('#home-past').isHidden());
  await past.press('Enter');
  await page.locator('#home-past .home-row').click();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Schedule');
  assert.equal(await page.locator('#editor').evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'Returned the keys on '+day(-1));
  await page.locator('#editor').fill('A change before capture');
  await page.keyboard.press('Control+j');
  await page.locator('#capture-input:focus').waitFor();
  assert.equal(await fs.readFile(path.join(root,'Schedule.md'),'utf8'),'A change before capture');
  await past.waitFor({state:'hidden'});
  await page.locator('#home-recent .home-row').filter({hasText:'Schedule'}).click();
  await page.locator('#note-title').fill('New schedule');
  await page.keyboard.press('Control+j');
  await page.locator('#capture-input:focus').waitFor();
  await page.locator('#home-recent .home-row').filter({hasText:'New schedule'}).click();
  await page.locator('#editor').waitFor();
  assert.equal(await title(),'New schedule');
  assert.equal(await page.locator('#editor').inputValue(),'A change before capture');
  assert.deepEqual(errors,[]);
  await page.locator('#close').click();await app.waitExit();
  console.log('PASS: Home lists dated lines, opens them at the line, pins from a tab, captures to Inbox and pinned notes, Ctrl+Tab/Ctrl+W/Alt+Home/middle click, tabs follow renames and removals, and tabs and the view survive restarts.');
 }finally{await app?.close().catch(()=>app.kill());stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
