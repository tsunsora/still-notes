const {launch,stopWin32}=require('./tauri-app.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-search-'))),data=path.join(temp,'profile'),a=path.join(temp,'Alpha'),b=path.join(temp,'Beta');
 for(const p of [data,path.join(a,'Games'),path.join(a,'.hidden'),path.join(b,'Ideas')])await fs.mkdir(p,{recursive:true});
 await fs.writeFile(path.join(a,'Games','Palworld.md'),'<https://paldb.cc/en/>\n<https://palworld.gg/breeding-calculator>\n');
 const filler=Array.from({length:120},(_,i)=>`Line ${i} of the long note.`).join('\n');
 await fs.writeFile(path.join(a,'Long.md'),filler+'\n\nThe lighthouse keeper paragraph.\n');
 await fs.writeFile(path.join(a,'.hidden','Secret.md'),'lighthouse');
 await fs.writeFile(path.join(b,'Ideas','Café Arcade.md'),'Intro\nA crane game\n');
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root:a,last:'Long.md',repositories:[a,b],mode:'edit'}));
 const app=await launch({STILL_TEST_DATA:data});
 try{
  const page=app.page,errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Long');
  const home=await app.call('home-notes');
  assert.equal(home.ok,true);
  assert.deepEqual(home.value.map(n=>n.name).sort(),['Long','Palworld'],'Home reads only the open notebook');
  const options=()=>page.locator('#search-results [role=option]');
  const search=async query=>{await page.locator('#search-input').fill(query);await page.waitForFunction(q=>document.querySelector('#search-input').value===q&&document.querySelector('#search-empty').textContent!=='Searching notes…',query);};
  const open=async()=>{await page.keyboard.press('Control+k');await page.locator('#search-dialog[open]').waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('#search-input'));};

  // Delay a cold index. A placeholder must never be an actionable result.
  await page.evaluate(()=>{
   const fetch=window.fetch;
   window.fetch=async function(url,init,...args){
    if(String(url).endsWith('/call')&&typeof init?.body==='string'&&JSON.parse(init.body).name==='search-index'){
     window.fetch=fetch;
     await new Promise(resolve=>window.resumeIndex=resolve);
    }
    return fetch.call(this,url,init,...args);
   };
  });
  await open();
  await page.locator('#search-results.loading-rows').waitFor();
  assert.equal(await options().count(),0);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('#search-results').classList.contains('loading-rows'));
  await page.evaluate(()=>window.resumeIndex());
  // The title-bar button and Ctrl+K open it; an empty query lists recent notes from every notebook.
  await page.locator('#search-open').click();await page.locator('#search-dialog[open]').waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('#search-results .search-note').length===3);
  assert.equal(await page.locator('#search-heading').textContent(),'Recently changed');
  assert.equal(await page.locator('#search-results').getByText('Secret').count(),0,'Hidden folders stay out of search');
  await page.keyboard.press('Escape');await page.locator('#search-dialog').waitFor({state:'hidden'});
  await page.locator('#editor').click();await open();

  // A link is found by its address; Enter on the line opens the note with that line selected.
  await search('breeding');
  assert.equal(await options().count(),2);
  assert.equal(await options().nth(0).locator('.search-title').textContent(),'Palworld');
  assert.equal(await options().nth(0).locator('.search-where').textContent(),'Alpha / Games');
  assert.equal(await options().nth(1).locator('.search-snippet').textContent(),'https://palworld.gg/breeding-calculator');
  assert.match(await options().nth(1).locator('.search-link').getAttribute('title'),/^Open palworld\.gg in your browser/);
  assert.equal(await options().nth(1).locator('mark').textContent(),'breeding');
  await page.keyboard.press('ArrowDown');assert.equal(await options().nth(1).getAttribute('aria-selected'),'true');
  assert.equal(await options().nth(0).getAttribute('aria-selected'),'false');
  await page.keyboard.press('Enter');await page.locator('#search-dialog').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Palworld');
  assert.equal(await page.locator('#editor').evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),'<https://palworld.gg/breeding-calculator>');

  // Unsaved edits are saved first, so they are searchable straight away.
  await page.locator('#editor').press('End');await page.keyboard.type(' zebra unicorn');
  await open();await search('unicorn zebra');
  await page.waitForFunction(()=>document.querySelector('#search-results .search-snippet')?.textContent.includes('zebra unicorn'));
  await page.keyboard.press('Escape');

  // A match deep in a note scrolls into view in Write mode.
  await open();await search('lighthouse');
  assert.equal(await options().count(),2,'One note and one line; the hidden copy is skipped');
  await options().nth(1).click();
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Long');
  const view=await page.evaluate(()=>{const area=document.querySelector('#writing-area'),e=document.querySelector('#editor');return {scroll:area.scrollTop,selected:e.value.slice(e.selectionStart,e.selectionEnd)};});
  assert.equal(view.selected,'The lighthouse keeper paragraph.');assert.ok(view.scroll>200,'The page scrolls to the match');

  // In Read mode the matching paragraph is scrolled to and marked.
  await page.locator('#preview-mode').click();await page.locator('#writing-area').evaluate(el=>el.scrollTop=0);
  await open();await search('keeper');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  await page.locator('#preview .search-hit').waitFor();
  assert.equal(await page.locator('#preview .search-hit').textContent(),'The lighthouse keeper paragraph.');
  assert.ok(await page.locator('#writing-area').evaluate(el=>el.scrollTop>200));
  await page.locator('#edit-mode').click();

  // Words can split between title and text, accents don't matter, and other notebooks open in place.
  await open();await search('CAFE crane');
  assert.equal(await options().nth(0).locator('.search-where').textContent(),'Beta / Ideas');
  await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Café Arcade');
  assert.equal(await page.locator('#workspace-name').textContent(),'Beta');
  assert.equal(await page.locator('#editor').evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),'A crane game');
  assert.equal(await fs.readFile(path.join(a,'Games','Palworld.md'),'utf8'),'<https://paldb.cc/en/>\n<https://palworld.gg/breeding-calculator> zebra unicorn\n');

  // No matches, and Escape returns focus to where it was.
  await page.locator('#editor').click();await open();await search('nothing like this');
  assert.equal(await page.locator('#search-empty').textContent(),'No matching notes.');
  await app.win('setBounds',{width:680,height:480});
  const pasted='nonmatching-note-and-a-long-link'.repeat(50);
  await search(pasted);
  assert.equal(await page.locator('#search-input').inputValue(),pasted);
  assert(await page.locator('#search-dialog').evaluate(el=>el.scrollHeight<=el.clientHeight+1),
    'Pasted text must not push the search controls out of the dialog');
  await page.keyboard.press('Escape');await page.locator('#search-dialog').waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.activeElement.id),'editor');
  // Ctrl+P and Ctrl+Shift+F open the same search.
  await page.keyboard.press('Control+p');await page.locator('#search-dialog[open]').waitFor();await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+F');await page.locator('#search-dialog[open]').waitFor();await page.keyboard.press('Escape');

  // A burst of input should only activate the last query, even with Enter
  // pressed before a background scan completes.
  await fs.writeFile(path.join(b,'Archive.md'),'Maps and trails.\n'.repeat(10000)+'rareword summit');
  await open();
  await page.waitForFunction(()=>document.querySelectorAll('#search-results .search-note').length===4);
  const typeBurst=()=>page.evaluate(()=>{
   const input=document.querySelector('#search-input');
   for(const q of ['crane','lighthouse','rareword']){
    input.value=q;input.dispatchEvent(new Event('input',{bubbles:true}));
   }
   return document.querySelector('#search-results').inert;
  });
  assert.equal(await typeBurst(),true,'Old matches must be inert while filtering');
  await page.waitForFunction(()=>!document.querySelector('#search-results').inert);
  assert.equal(await options().first().locator('.search-title').textContent(),'Archive');
  await search('');
  assert.equal(await options().count(),4);
  assert.equal(await typeBurst(),true,'Background search remains available after the first scan');
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('#note-title').value==='Archive');
  assert.deepEqual(errors,[]);
  await app.close();
  console.log('PASS: search opens from the title bar and Ctrl+K/P/Shift+F, lists recent notes, matches titles, folders, text and link addresses across notebooks, skips hidden folders, includes unsaved edits, opens notes at the matching line in Write and Read, and restores focus.');
 }catch(error){console.error(error);await app.kill();process.exitCode=1;}
 finally{stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})();
