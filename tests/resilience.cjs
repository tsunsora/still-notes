// Situations that used to lose text, block saving or trap the window: edits made
// while files move, notes changed or removed by other programs, unusual encodings
// and damaged settings. Each scenario has its own profile, so they run together.
const {launch,stopWin32}=require('./tauri-app.cjs');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');

const exists=file=>fs.stat(file).then(()=>true,()=>false);
async function eventually(check,message){
 for(const deadline=Date.now()+5000;;){
  if(await check())return;
  assert(Date.now()<deadline,message);
  await new Promise(resolve=>setTimeout(resolve,50));
 }
}
async function fixture(files,run,settings={}){
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-resilience-')));
 const root=path.join(temp,'Notes'),data=path.join(temp,'profile');
 await fs.mkdir(root);await fs.mkdir(data);
 for(const [name,content] of Object.entries(files)){
  await fs.mkdir(path.dirname(path.join(root,name)),{recursive:true});await fs.writeFile(path.join(root,name),content);
 }
 await fs.writeFile(path.join(data,'settings.json'),typeof settings==='string'?settings:JSON.stringify({root,last:Object.keys(files)[0],browseOpen:true,mode:'edit',...settings}));
 let app;
 const start=async()=>{app=await launch({STILL_TEST_DATA:data,STILL_TEST_NOTES:root});await app.page.waitForFunction(()=>!document.querySelector('#home').hidden||document.querySelector('#note-title').value,null,{timeout:10000});return app;};
 try{await run({root,data,temp,start,read:name=>fs.readFile(path.join(root,name),'utf8')});}
 finally{await app?.kill();await new Promise(r=>setTimeout(r,300));await fs.rm(temp,{recursive:true,force:true,maxRetries:5}).catch(()=>{});}
}
// Holds the reply to one host request, as a slow disk would.
const hold=(page,name)=>page.evaluate(name=>{
 const original=window.fetch;
 window.fetch=async function(url,init,...rest){
  const held=String(url).endsWith('/call')&&typeof init?.body==='string'&&JSON.parse(init.body).name===name;
  const reply=await original.call(this,url,init,...rest);
  if(held){window.fetch=original;window.held=true;await new Promise(resolve=>{window.release=resolve;});}
  return reply;
 };
},name);
const saved=page=>page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Saved');
const type=async(page,text)=>{await page.locator('#editor').focus();await page.keyboard.press('Control+End');await page.keyboard.type(text);};
const row=(page,name)=>page.locator(`.tree-row[data-path="${name}"]`);

const scenarios={
 async 'typing while the open note is renamed'(){
  await fixture({'A.md':'Start'},async({start,root,read})=>{
   const {page}=await start();
   await hold(page,'rename');
   await page.locator('#note-title').fill('Renamed');await page.keyboard.press('Enter');
   await page.waitForFunction(()=>window.held);
   await type(page,' and more');await page.waitForTimeout(700);
   await page.evaluate(()=>window.release());
   await eventually(async()=>await read('Renamed.md')==='Start and more','Text typed during a rename reaches the renamed file');
   await saved(page);assert.equal(await exists(path.join(root,'A.md')),false);
   assert.equal(await page.locator('#note-title').inputValue(),'Renamed');
  });
 },
 async 'typing while another note is renamed'(){
  await fixture({'A.md':'Start','B.md':'Other'},async({start,read})=>{
   const {page}=await start();
   await row(page,'B.md').click({button:'right'});await page.getByRole('menuitem',{name:'Rename',exact:true}).click();
   await hold(page,'rename');
   await page.locator('#modal-input').fill('C');await page.locator('#modal-submit').click();
   await page.waitForFunction(()=>window.held);
   await type(page,' and more');await page.waitForTimeout(700);
   await page.evaluate(()=>window.release());
   await eventually(async()=>await read('A.md')==='Start and more','Renaming one note must not block saving another');
   await saved(page);
  });
 },
 async 'a pinned note deleted outside the app'(){
  await fixture({'A.md':'a','B.md':'b','C.md':'c'},async({start,root})=>{
   const app=await start();
   assert((await app.call('set-pins',['A.md','B.md'])).ok);
   await fs.unlink(path.join(root,'B.md'));
   const result=await app.call('set-pins',['A.md','B.md','C.md']);
   assert(result.ok,result.error);assert.deepEqual(result.value,['A.md','C.md']);
   assert.equal((await app.call('set-pins',['A.md','Missing.md'])).ok,false,'A missing note cannot be newly pinned');
  });
 },
 async 'Windows line endings and byte order marks'(){
  await fixture({'A.md':'\uFEFF# Title\r\nOne\r\nTwo\r\n','B.md':'One\nTwo\n'},async({start,read})=>{
   const {page}=await start();
   await page.locator('#preview-mode').click();
   assert.equal(await page.locator('#preview h1').textContent(),'Title','A byte order mark must not hide the first heading');
   await page.locator('#edit-mode').click();
   await type(page,'Three');await page.keyboard.press('Control+s');
   // A save briefly moves the original to recovery before linking its replacement.
   await saved(page);
   assert.equal(await read('A.md'),'\uFEFF# Title\r\nOne\r\nTwo\r\nThree');
   await page.keyboard.type('!');await page.keyboard.press('Backspace');await saved(page);
   await row(page,'B.md').locator('.tree-open').click();await page.waitForFunction(()=>document.querySelector('#note-title').value==='B');
   await type(page,'Three');await page.keyboard.press('Control+s');
   await saved(page);
   assert.equal(await read('B.md'),'One\nTwo\nThree','Unix line endings stay as they were');
  });
 },
 async 'a note in another text encoding'(){
  const bytes=Buffer.from([0x63,0x61,0x66,0xe9]); // "café" in Windows-1252
  await fixture({'A.md':bytes},async({start,root})=>{
   const {page}=await start();
   await type(page,'x');await page.locator('[data-format=bold]').click();await page.waitForTimeout(700);
   assert.deepEqual(await fs.readFile(path.join(root,'A.md')),bytes,'Characters the app cannot read must not be overwritten');
   assert.equal(await page.locator('#editor').evaluate(el=>el.readOnly),true);
  });
 },
 async 'closing after the open note was deleted elsewhere'(){
  await fixture({'A.md':'Start'},async({start,root})=>{
   const app=await start(),{page}=app;
   await fs.unlink(path.join(root,'A.md'));
   await type(page,' unsaved');
   await page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Not saved');
   await page.evaluate(()=>window.still.window('close'));
   await page.locator('#modal').waitFor({timeout:3000});
   await page.locator('#modal-cancel').click();
   assert.equal(await page.locator('#editor').inputValue(),'Start unsaved','Keep editing leaves the text alone');
   await page.evaluate(()=>window.still.window('close'));
   await page.locator('#modal-submit').click();
   assert.equal(await app.waitExit(),0);
   const files=(await fs.readdir(root)).filter(n=>n.endsWith('.md'));
   assert.deepEqual(files,['A (copy).md']);assert.equal(await fs.readFile(path.join(root,files[0]),'utf8'),'Start unsaved');
  });
 },
 async 'closing when edits conflict with another program'(){
  await fixture({'A.md':'Start'},async({start,root,read})=>{
   const app=await start(),{page}=app;
   await fs.writeFile(path.join(root,'A.md'),'Changed elsewhere');
   await type(page,' unsaved');
   await page.waitForFunction(()=>document.querySelector('#save-state').textContent==='Not saved');
   await page.locator('#conflict-compare').click();
   await page.locator('#compare-dialog').waitFor();
   await page.evaluate(()=>window.still.window('close'));
   await page.locator('#modal').waitFor();
   assert.equal(await page.locator('dialog[open]').count(),1);
   await page.locator('#modal-alternate').click({timeout:3000});
   assert.equal(await app.waitExit(),0);
   assert.equal(await read('A.md'),'Changed elsewhere');
  });
 },
 async 'refreshing after the open note was deleted elsewhere'(){
  await fixture({'A.md':'Start','B.md':'Other'},async({start,root})=>{
   const {page}=await start();
   await fs.unlink(path.join(root,'A.md'));
   await page.locator('#refresh').click();
   await page.locator('#home').waitFor({timeout:3000});
   assert.equal(await page.locator('.note-tab').count(),0);
  });
 },
 async 'settings that cannot be written'(){
  await fixture({'A.md':'Start'},async({start,data,read})=>{
   const app=await start(),{page}=app;
   await page.waitForTimeout(500);
   await fs.rm(path.join(data,'settings.json'));await fs.mkdir(path.join(data,'settings.json','blocked'),{recursive:true});
   await type(page,' kept');
   await page.evaluate(()=>window.still.window('close'));
   assert.equal(await app.waitExit(4000),0,'A settings problem must not trap the window');
   assert.equal(await read('A.md'),'Start kept');
  });
 },
 async 'damaged settings'(){
  await fixture({'A.md':'Start'},async({start,data})=>{
   await start();await new Promise(r=>setTimeout(r,400));
   const aside=(await fs.readdir(data)).filter(n=>/^settings\.damaged-.*\.json$/.test(n));
   assert.equal(aside.length,1,'Unreadable settings are set aside, not overwritten');
   assert.equal(await fs.readFile(path.join(data,aside[0]),'utf8'),'{"pins":');
  },'{"pins":');
 },
 async 'a folder Windows will not open'(){
  await fixture({'A.md':'Start','Locked/B.md':'Other'},async({start,root})=>{
   const locked=path.join(root,'Locked'),user=os.userInfo().username;
   execFileSync('icacls',[locked,'/deny',user+':(RD)'],{stdio:'ignore'});
   try{
    const {page}=await start();
    assert.equal(await row(page,'A.md').count(),1,'One protected folder must not hide the rest of the notebook');
   }finally{execFileSync('icacls',[locked,'/remove:d',user],{stdio:'ignore'});}
  });
 },
 async 'browser reload shortcuts and menu'(){
  await fixture({'A.md':'Start'},async({start})=>{
   const {page}=await start();
   const prevented=await page.evaluate(()=>[
    ...[{key:'F5'},{key:'r',ctrlKey:true},{key:'R',ctrlKey:true,shiftKey:true}].map(init=>!document.body.dispatchEvent(new KeyboardEvent('keydown',{...init,bubbles:true,cancelable:true}))),
    !document.querySelector('footer').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})),
    !document.querySelector('#editor').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})),
   ]);
   assert.deepEqual(prevented,[true,true,true,true,false],'A page reload would discard unsaved text; the editor keeps its spelling menu');
  });
 },
 async 'reading positions of every tab'(){
  const long=Array.from({length:200},(_,i)=>'Line '+i).join('\n');
  await fixture({'A.md':long,'B.md':long},async({start})=>{
   let app=await start(),page=app.page;
   await page.evaluate(()=>{document.querySelector('#editor').setSelectionRange(5,9);document.querySelector('#writing-area').scrollTop=900;});
   await row(page,'B.md').locator('.tree-open').click();await page.waitForFunction(()=>document.querySelector('#note-title').value==='B');
   await page.evaluate(()=>{document.querySelector('#writing-area').scrollTop=500;});
   await page.locator('#home-tab').click();await page.locator('#home').waitFor();
   await app.close();
   app=await start();page=app.page;
   for(const [name,top] of [['A',900],['B',500]]){
    await page.locator('.note-tab .tab-open',{hasText:name}).click();
    await page.waitForFunction(name=>document.querySelector('#note-title').value===name,name);
    assert.equal(await page.evaluate(()=>document.querySelector('#writing-area').scrollTop),top,name+' keeps its place after a restart');
   }
  });
 },
};

(async()=>{
 const only=process.argv[2],names=Object.keys(scenarios).filter(n=>!only||n.includes(only));
 const results=[];
 // Four windows at a time keeps CI runners comfortable.
 await Promise.all(Array.from({length:4},async()=>{
  for(let name;(name=names.shift());){
   try{await scenarios[name]();results.push([name]);}
   catch(error){results.push([name,error]);}
  }
 }));
 stopWin32();
 for(const [name,error] of results)console.log((error?'FAIL ':'ok   ')+name+(error?'\n     '+String(error.message).split('\n').slice(0,4).join('\n     '):''));
 if(results.some(r=>r[1]))process.exitCode=1;
 else console.log('PASS: edits survive renames, external changes, encodings, settings problems and restarts.');
})();
