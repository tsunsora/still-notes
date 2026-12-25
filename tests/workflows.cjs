// Common first-run, editing, and narrow-window journeys in an isolated notebook.
const {launch,stopWin32}=require('./tauri-app.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-workflows-')));
 const root=path.join(temp,'Notes'),other=path.join(temp,'Other'),data=path.join(temp,'profile');
 for(const dir of [root,other,data])await fs.mkdir(dir);
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,repositories:[root,other]}));
 const app=await launch({STILL_TEST_DATA:data});
 try{
  const page=app.page,errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const $=selector=>page.locator(selector);
  const focused=id=>page.waitForFunction(id=>document.activeElement?.id===id,id);
  const note=name=>page.waitForFunction(name=>document.querySelector('#note-title').value===name&&!document.querySelector('#editor').readOnly,name);
  const create=async(button,name)=>{
   await $(button).click();await $('#modal-input').fill(name);await $('#modal-submit').click();await note(name);
  };
  const switchTo=async name=>{
   await $('#open-folder').click();await $('.repository-option').filter({hasText:name}).click();
   await $('#repositories-dialog').waitFor({state:'hidden'});await $('#home').waitFor();
  };
  // Start in an empty notebook. A draft belongs to the notebook it was typed in.
  await $('#first-note').waitFor();assert(await $('#capture-add').isDisabled());
  assert(await $('#capture-target').isHidden(),'Only Inbox is available');
  await $('#capture-input').fill('Keep this for later');await switchTo('Other');
  assert.equal(await $('#capture-input').inputValue(),'');
  await switchTo('Notes');assert.equal(await $('#capture-input').inputValue(),'Keep this for later');
  await $('#capture-add').click();await $('#capture-status button').click();await note('Inbox');
  assert.equal(await $('#editor').inputValue(),'- Keep this for later\n');
  await $('#home-tab').click();await $('#home-recent .home-row').waitFor();
  assert(await $('#first-note').isHidden());
  // Hold a capture mid-read while requesting a notebook switch.
  await page.evaluate(()=>{
   const fetch=window.fetch;
   window.fetch=async function(url,init,...args){
    if(String(url).endsWith('/call')&&typeof init?.body==='string'&&JSON.parse(init.body).name==='read'){
     window.fetch=fetch;
     await new Promise(resolve=>window.resumeCapture=resolve);
    }
    return fetch.call(this,url,init,...args);
   };
  });
  await $('#capture-input').fill('This belongs in Notes');await $('#capture-add').click();
  await page.waitForFunction(()=>!!window.resumeCapture);
  await $('#open-folder').click();await $('.repository-option').filter({hasText:'Other'}).click();
  assert(await $('#repositories-dialog').isVisible());
  await page.evaluate(()=>window.resumeCapture());
  await $('#repositories-dialog').waitFor({state:'hidden'});
  assert.equal(await $('#workspace-name').textContent(),'Other');
  assert.equal(await fs.readFile(path.join(root,'Inbox.md'),'utf8'),'- Keep this for later\n- This belongs in Notes\n');
  assert.deepEqual(await fs.readdir(other),[]);
  await switchTo('Notes');
  await create('#home-new','Field journal');
  await focused('editor');await $('#editor').fill('oak\npine');
  assert.equal(await $('#word-count').textContent(),'2 words');
  await page.keyboard.press('Control+a');await $('[data-format="list"]').click();
  assert.equal(await $('#editor').inputValue(),'- oak\n- pine');
  await page.keyboard.press('Control+z');assert.equal(await $('#editor').inputValue(),'oak\npine');
  await $('#editor').evaluate(e=>e.setSelectionRange(0,3));
  await page.keyboard.press('Control+b');assert.equal(await $('#editor').inputValue(),'**oak**\npine');
  await page.keyboard.press('Control+b');assert.equal(await $('#editor').inputValue(),'oak\npine');
  await page.keyboard.press('Control+s');await $('#save-state').filter({hasText:'Saved'}).waitFor();
  assert.equal(await fs.readFile(path.join(root,'Field journal.md'),'utf8'),'oak\npine');
  await page.keyboard.press('Escape');await focused('edit-mode');
  await page.keyboard.press('Control+e');await $('#preview').waitFor();
  // Formatting must never insert (and autosave) placeholder text from another surface.
  await page.keyboard.press('Control+i');
  await page.keyboard.press('F6');await page.waitForFunction(()=>document.activeElement.matches('.tree-open'));
  await page.keyboard.press('Control+b');await page.keyboard.press('Control+i');
  assert(await $('#preview').isVisible());
  await page.keyboard.press('Control+s');
  assert.equal(await fs.readFile(path.join(root,'Field journal.md'),'utf8'),'oak\npine');
  await $('#browse-toggle').click();
  await page.keyboard.press('Control+e');await focused('editor');
  await $('#note-title').focus();await page.keyboard.press('Control+b');
  assert.equal(await $('#editor').inputValue(),'oak\npine');
  await $('#editor').focus();
  await page.keyboard.press('F1');await $('#shortcuts').waitFor();await page.keyboard.press('Escape');await focused('editor');
  await $('#note-pin').click();await $('#note-pin[aria-pressed=true]').waitFor();
  await $('#home-tab').click();await $('#home-pinned .home-row').waitFor();
  assert.deepEqual(await $('#capture-target option').allTextContents(),['Inbox','Field journal']);
  await $('#home-pinned .pin-toggle').focus();await page.keyboard.press('Enter');await $('#pinned-title').waitFor({state:'hidden'});
  assert.equal(await $('#home-recent .pin-toggle').first().getAttribute('aria-pressed'),'false');
  await $('#home-recent .pin-toggle').first().click();await $('#home-pinned .home-row').waitFor();
  await $('#home-browse').click();await $('#browse-toggle[aria-pressed=true]').waitFor();
  await $('#home-pinned .home-row').click();await note('Field journal');
  for(const name of ['Mountain trail','Campsite packing list','A very long title for a note about the lake'])await create('#tab-new',name);
  const area=(await app.win()).workArea;
  await app.win('setBounds',{x:area.x+10,y:area.y+10,width:680,height:520});
  await page.emulateMedia({reducedMotion:'reduce'});
  await $('#tab-overflow').click();await page.getByRole('menuitem',{name:'Mountain trail',exact:true}).click();await note('Mountain trail');
  await $('.tab.selected [role=tab]').press('ArrowRight');await note('Campsite packing list');
  await $('.tab.selected [role=tab]').press('Home');await $('#home').waitFor();
  await $('#sidebar-resize').press('End');
  const max=Number(await $('#sidebar-resize').getAttribute('aria-valuemax'));
  assert.equal(Number(await $('#sidebar-resize').getAttribute('aria-valuenow')),max);
  await $('#sidebar-resize').press('ArrowLeft');
  assert.equal(Number(await $('#sidebar-resize').getAttribute('aria-valuenow')),max-16);
  await $('#capture-target').selectOption({label:'Field journal'});
  const sizes=await page.evaluate(()=>['#titlebar','#home','#capture','#capture-input'].map(s=>{
   const el=document.querySelector(s);return [s,el.clientWidth,el.scrollWidth];
  }));
  for(const [s,width,content] of sizes)assert(content<=width+1&&width>=160,s+' overflow or too narrow: '+JSON.stringify(sizes));
  await $('#home-recent .home-row').first().click();await $('#editor').waitFor();
  await $('#editor').fill('A long paragraph of text that wraps over several lines. '.repeat(90));
  await $('#browse-toggle').click();await $('#browse-toggle').click();
  await page.waitForFunction(()=>{const e=document.querySelector('#editor');return e.scrollHeight<=e.clientHeight+1;});
  assert.equal(await $('#word-count').textContent(),'900 words');
  assert(await $('#editor').evaluate(e=>e.clientHeight>350));
  await $('#editor').fill('  one\t \n ');
  assert.equal(await $('#word-count').textContent(),'1 word');
  await $('#editor').fill('');
  assert.equal(await $('#word-count').textContent(),'0 words');
  assert.equal(await $('#editor').evaluate(e=>e.clientHeight),350);
  assert.deepEqual(errors,[]);
  console.log('PASS: first note, per-notebook capture, pin controls, formatting and undo, keyboard help, tab overflow, compact layout and editor reflow.');
 }finally{await app.page.evaluate(()=>window.resumeCapture?.()).catch(()=>{});await app.close().catch(()=>app.kill());stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exit(1);});
