// Exercise the actual WebView2 layout and focus behavior with a disposable notebook.
const {launch,stopWin32}=require('./tauri-app.cjs');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
(async()=>{
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-layout-')));
 const root=path.join(temp,'Field notes for a very long trip through the mountains'),data=path.join(temp,'profile');
 const folders=['Travel','Winter','Plans','Week one','Archive','Reference','Trains'];
 const deep=path.join(...folders,'The mountain railway timetable and seat reservations.md');
 await fs.mkdir(data);await fs.mkdir(path.join(root,...folders),{recursive:true});
 await fs.writeFile(path.join(root,deep),'Travel to Kyoto\n\n- [ ] Transfer at the station');
 for(let i=0;i<7;i++)await fs.writeFile(path.join(root,'Journal '+i+'.md'),'Entry '+i);
 await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root,last:deep,browseOpen:true}));
 const app=await launch({STILL_TEST_DATA:data});
 try{
  const page=app.page,errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  const $=selector=>page.locator(selector),key=name=>page.keyboard.press(name);
  const focus=selector=>page.waitForFunction(s=>document.activeElement.matches(s),selector);
  const checkFit=async selectors=>{
   const clipped=await page.evaluate(selectors=>selectors.filter(s=>{
    const el=document.querySelector(s);
    return !el?.clientWidth||el.scrollWidth>el.clientWidth+1;
   }),selectors);
   assert.deepEqual(clipped,[],'Containers must fit without horizontal scrolling');
  };
  const resize=async(width,height)=>{
   const {workArea}=await app.win();
   await app.win('setBounds',{x:workArea.x+10,y:workArea.y+10,width,height});
   await page.waitForFunction(w=>Math.abs(innerWidth-w)<35,width);
  };
  await $('.tree-row.active').waitFor();
  await page.emulateMedia({reducedMotion:'reduce'});
  await resize(680,480);
  await $('#sidebar-resize').press('Home');
  await checkFit(['#tree','.tree-row.active','.tree-row.active .tree-open']);
  assert(await $('.tree-row.active .label').evaluate(el=>el.clientWidth>=40),'The deepest note still has a legible label');
  await $('#sidebar-resize').press('End');
  await checkFit(['#titlebar','#note-header','#note-controls','#format-bar','#writing-area','footer']);
  assert(await $('#format-bar').evaluate(bar=>bar.getBoundingClientRect().top>=document.querySelector('#writing-area').getBoundingClientRect().bottom && bar.getBoundingClientRect().bottom<=innerHeight),
   'Formatting stays in reach below the document at the minimum size');
  await $('#note-menu').press('Tab');await focus('#format-bar button');
  await key('ArrowRight');await focus('[data-format=bold]');
  await key('Tab');await focus('#note-title');
  const folder=$('#breadcrumb span:last-child');
  assert.equal(await folder.textContent(),'Trains');
  assert(await folder.evaluate(el=>el.clientWidth>=el.scrollWidth),'The containing folder stays visible ahead of long ancestors');
  const gaps=await $('#note-controls').evaluate(el=>{
   const buttons=[...el.children].filter(b=>b.getClientRects().length).map(b=>b.getBoundingClientRect());
   return buttons.slice(1).map((b,i)=>b.left-buttons[i].right);
  });
  assert(gaps.length>=2&&gaps.every(g=>g>=6),'Adjacent note actions need space');
  await $('#editor').focus();
  await page.evaluate(()=>document.querySelector('#editor').setSelectionRange(2,8));
  await key('F6');await focus('.tree-row.active .tree-open');
  await key('Enter');await focus('#editor');
  assert.deepEqual(await $('#editor').evaluate(el=>[el.selectionStart,el.selectionEnd]),[2,8]);
  await key('F6');await key('ArrowLeft');await focus('[aria-expanded=true]');
  await key('ArrowLeft');await focus('[aria-expanded=false]');
  await key('ArrowDown');await focus('.tree-row[data-type=note]:not(.active) .tree-open');
  await key('ArrowUp');await key('ArrowRight');await key('ArrowRight');
  await focus('.tree-row.active .tree-open');
  await key('F6');await key('Control+e');await $('#preview').waitFor();
  assert.equal(await page.evaluate(()=>document.getAnimations().length),0,'Reduced motion applies to view changes');
  await key('Control+e');
  await $('#note-menu').click();await $('#context').waitFor();
  assert.equal(await $('#note-menu').getAttribute('aria-expanded'),'true');
  await key('Escape');await focus('#note-menu');
  assert.equal(await $('#note-menu').getAttribute('aria-expanded'),'false');
  await key('F1');await $('#shortcuts').waitFor();
  await focus('#shortcuts-close:focus-visible');
  assert(await $('#shortcuts-close').evaluate(button=>{
   const style=getComputedStyle(button),box=button.getBoundingClientRect();
   const panel=button.closest('#shortcuts').getBoundingClientRect();
   const ring=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset);
   return parseFloat(style.outlineWidth)>0 && box.top-ring>=panel.top && box.right+ring<=panel.right;
  }),'The shortcuts panel must show the entire close button focus ring');
  assert(await $('#shortcuts').evaluate(el=>el.scrollHeight<=el.clientHeight+1),'Keyboard commands fit at minimum height');
  await key('Escape');
  await $('#note-menu').click();await page.getByRole('menuitem',{name:'Change icon…'}).click();
  assert.equal(await $('#icon-grid .paper-icon').count(),1,'The default icon must not appear twice');
  await focus('.icon-choice[aria-pressed=true]');
  await key('ArrowDown');
  assert(await $('.icon-choice').nth(6).evaluate(el=>el===document.activeElement));
  await key('Escape');
  await $('#settings').click();
  await $('#show-shortcuts').click();await $('#shortcuts').waitFor();
  assert.equal(await $('dialog[open]').count(),1);
  assert(await $('.settings-body').isHidden());
  await key('Escape');await focus('#show-shortcuts');
  await $('#show-shortcuts').click();await $('#shortcuts-back').click();await focus('#show-shortcuts');
  await checkFit(['#settings-dialog','.settings-body','#style-grid','.settings-side']);
  assert(await $('.settings-body').evaluate(el=>el.scrollHeight<=el.clientHeight+1),'Default settings fit at the minimum height');
  await $('#style-grid [aria-checked=true]').press('ArrowDown');
  await focus('[data-style=fruitSalad][aria-checked=true]');
  await key('ArrowUp');await focus('[data-style=tonalSpot][aria-checked=true]');
  await key('Escape');
  const tab=await $('.note-tab').elementHandle();
  await $('#home-tab').click();await $('#home-recent li').first().waitFor();
  // Row hover backgrounds intentionally extend into the page padding.
  await checkFit(['#home','#capture','#home-recent .home-row']);
  await $('#home-recent .home-row').last().scrollIntoViewIfNeeded();
  const scroll=await $('#home').evaluate(el=>el.scrollTop);
  assert(scroll>0);
  await $('#home-recent .home-row').last().click();await $('#editor').waitFor();
  assert(await tab.evaluate(t=>t.isConnected),'Navigation retains existing tabs');
  await key('Alt+Home');await $('#home').waitFor();
  assert.equal(await $('#home').evaluate(el=>el.scrollTop),scroll);
  await $('#search-open').click();await $('#search-input').fill('Transfer');
  await $('.search-line').first().waitFor();
  await key('ArrowDown');await key('Enter');await focus('#editor');
  await page.waitForFunction(()=>!document.querySelector('#search-results').childElementCount);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'editor');
  // A wide search field and a long notebook name used to hide the beginning
  // of the selected tab at the two title-bar breakpoints.
  for(const width of [798,957,1000]){
   await resize(width,520);
   await page.waitForFunction(()=>{
    const strip=document.querySelector('#open-tabs').getBoundingClientRect();
    const tab=document.querySelector('.note-tab.selected').getBoundingClientRect();
    return tab.left>=strip.left-1&&tab.right<=strip.right+1;
   },null,{timeout:2500});
  }
  await resize(680,480);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const shift=await page.evaluate(()=>{
   const top=document.querySelector('#editor').getBoundingClientRect().top;
   document.querySelector('#preview-mode').click();
   const delta=document.querySelector('#preview').getBoundingClientRect().top-top;
   document.querySelector('#edit-mode').click();
   document.querySelector('#preview-mode').click();
   return delta;
  });
  assert.ok(Math.abs(shift)<1,'Read starts where the editor was on the first frame');
  assert.equal(await $('.page').evaluate(el=>el.getAnimations().length),0,'Read and Write do not move the title');
  await key('Control+e');await $('#format-bar').waitFor();
  await resize(1000,680);
  const jump=await page.evaluate(()=>{
   const title=document.querySelector('#note-title'),toggle=document.querySelector('#browse-toggle');
   const before=title.getBoundingClientRect().left;
   toggle.click();
   const delta=title.getBoundingClientRect().left-before;
   toggle.click();
   return delta;
  });
  assert.ok(Math.abs(jump)<1,'Changing sidebar width keeps the title in place on the first frame');
  await checkFit(['#titlebar','#note-header','#format-bar']);
  await $('#home-tab').click();await $('#home').waitFor();
  await checkFit(['#home','#capture','#home-recent .home-row']);
  const area=(await app.win()).workArea;
  if(area.width>=1240&&area.height>=840){
   await resize(1220,820);
   await $('#sidebar-resize').dblclick();
   const recent=await page.evaluate(()=>{
    const list=document.querySelector('#home-recent'),bottom=document.querySelector('#home').getBoundingClientRect().bottom;
    const last=list.lastElementChild;
    return {count:list.children.length,row:bottom-last.getBoundingClientRect().bottom,
     preview:bottom-last.querySelector('.home-secondary').getBoundingClientRect().bottom};
   });
   assert.equal(recent.count,6);
   assert(recent.row>=0&&recent.preview>=18,'The complete last row and its preview need room at the default size');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: compact layout, nested navigation, mode changes, focus, scroll and tab retention.');
 }finally{
  await app.close().catch(()=>app.kill());stopWin32();await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
