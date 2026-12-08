import {marked} from '../node_modules/marked/lib/marked.esm.js';
const $=s=>document.querySelector(s);
import {icons,iconCatalog} from './icons.js';
import {resolveNoteLink} from './note-links.mjs';
import {search as searchNotes,tokenize,highlight,normalize,plainLine} from './search.mjs';
import {upcoming} from './dates.mjs';
import {applyTheme,applyCachedTheme,currentAppearance,currentAccent,presets,paletteStyles,scheme,seedColor,isDark} from './theme.js';
applyCachedTheme();
function icon(name){return icons[name]||icons.note;}
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
let state={root:'',tree:[]}, active='', current='', dirty=false, timer, mode='edit', selectedFolder='', expanded=new Set(), saving=Promise.resolve(), busy=false, toastTimer;
let sessionTimer,sessionReady=false,restoringSession=false;
// Open notes show as tabs beside Home; each tab keeps its own scroll and selection.
const HOME=':home',MAX_TABS=12;let tabs=[],tabViews=new Map(),captureTarget='';
const editor=$('#editor');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
function animateContent(){if(!reduced.matches)$('.page').animate([{opacity:.3,transform:'translateY(7px)'},{opacity:1,transform:'translateY(0)'}],{duration:190,easing:'cubic-bezier(.2,.8,.2,1)'});}
function toggleSidebar(hide,persist=true){$('#app').classList.toggle('sidebar-hidden',hide);$('#sidebar').inert=hide;const toggle=$('#browse-toggle');toggle.setAttribute('aria-pressed',!hide);toggle.title=(hide?'Show':'Hide')+' notes list (Ctrl+\\)';toggle.setAttribute('aria-label',(hide?'Show':'Hide')+' notes list');if(persist){savePreferences({browseOpen:!hide});scheduleSessionSave();}}

async function api(name,...args){const r=await window.still[name](...args);if(!r.ok)throw Error(r.error);return r.value;}
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,9000);}
function attempt(fn){return async(...args)=>{try{await fn(...args);}catch(e){toast(e.message);}};}
function flatten(nodes=state.tree){return nodes.flatMap(n=>[n,...(n.children?flatten(n.children):[])]);}
function parentOf(p){return p.includes('\\')?p.slice(0,p.lastIndexOf('\\')):'';}
function displayName(p){return p.split(/[\\/]/).pop().replace(/\.md$/i,'');}
function status(text,error=false){const el=$('#save-state');el.textContent=text;el.classList.toggle('error',error);el.classList.toggle('pending',!error&&text!=='Saved');}
function resize(){editor.style.height='auto';editor.style.height=Math.max(350,editor.scrollHeight)+'px';}
function count(){const n=editor.value.trim()?editor.value.trim().split(/\s+/).length:0;$('#word-count').textContent=`${n.toLocaleString()} ${n===1?'word':'words'}`;}
function renderPreview(){const html=marked.parse(editor.value,{gfm:true,breaks:true});$('#preview').innerHTML=DOMPurify.sanitize(html,{FORBID_TAGS:['style','iframe','form','button'],FORBID_ATTR:['style']});$('#preview').querySelectorAll('input').forEach(input=>{if(input.type!=='checkbox')input.remove();else input.disabled=true;});}
function showMode(next){const changed=mode!==next;mode=next;if(changed)savePreferences({mode});$('#editor').hidden=next!=='edit';$('#preview').hidden=next!=='preview';$('#format-bar').hidden=next!=='edit';$('#edit-mode').classList.toggle('selected',next==='edit');$('#preview-mode').classList.toggle('selected',next==='preview');$('#edit-mode').setAttribute('aria-pressed',next==='edit');$('#preview-mode').setAttribute('aria-pressed',next==='preview');if(next==='preview')renderPreview();else resize();if(changed)animateContent();}
function renderTree(){
 const tree=$('#tree'),scroll=tree.scrollTop;tree.replaceChildren();
 function add(nodes,depth=0,container=tree){for(const n of nodes){
   const row=document.createElement('div');row.className='tree-row'+(n.path===active?' active':'')+(n.type==='folder'&&n.path===selectedFolder?' folder-selected':'');row.dataset.path=n.path;row.dataset.type=n.type;row.classList.toggle('custom-icon',n.type==='note'&&!!state.icons?.[n.path]);row.style.paddingLeft=(depth*26)+'px';row.draggable=true;
  const btn=document.createElement('button');btn.className='tree-open';btn.title=n.path;
  if(n.type==='folder'){const chevron=document.createElement('span');chevron.className='folder-chevron';chevron.innerHTML=icon(expanded.has(n.path)?'down':'right');btn.append(chevron);}else{const spacer=document.createElement('span');spacer.className='folder-chevron';btn.append(spacer);}
   const glyph=document.createElement('span');glyph.className='item-icon';glyph.innerHTML=icon(n.type==='folder'?'folder':state.icons?.[n.path]||'note');btn.append(glyph);
  let group;
  if(n.type==='folder'){
   row.classList.toggle('folder-expanded',expanded.has(n.path));
    glyph.classList.add('folder-glyph');glyph.innerHTML='<span class="folder-closed-icon">'+icon('folder')+'</span><span class="folder-open-icon">'+icon('folder-open')+'</span>';
  }
  const label=document.createElement('span');label.className='label';label.textContent=n.name;btn.append(label);
  if(n.type==='folder')btn.setAttribute('aria-expanded',expanded.has(n.path));else if(n.path===active)btn.setAttribute('aria-current','page');
  btn.onclick=attempt(async()=>{if(n.type==='folder'){
   selectedFolder=n.path;const open=!expanded.has(n.path);open?expanded.add(n.path):expanded.delete(n.path);
   tree.querySelectorAll('.folder-selected').forEach(el=>el.classList.remove('folder-selected'));row.classList.add('folder-selected');$('#folder-label').classList.remove('selected');row.classList.toggle('folder-expanded',open);btn.setAttribute('aria-expanded',open);
    group.classList.toggle('is-open',open);group.inert=!open;
    scheduleSessionSave();
  }else await openNote(n.path);});row.append(btn);
  const more=document.createElement('button');more.className='icon more';more.innerHTML=icon('more');more.setAttribute('aria-label','Options for '+n.name);more.onclick=e=>showMenu(e,n);row.append(more);row.oncontextmenu=e=>{e.preventDefault();showMenu(e,n);};
  row.ondragstart=e=>{draggedPath=n.path;e.dataTransfer.setData('application/x-still-path',n.path);e.dataTransfer.effectAllowed='move';row.classList.add('dragging');};
  row.ondragend=()=>{draggedPath='';clearDropIndicators();row.classList.remove('dragging');};
  row.ondragover=e=>{if(!acceptsDrop(e))return;e.preventDefault();e.stopPropagation();clearDropIndicators();const position=dropPosition(e,row,n);row.classList.add('drop-'+position);e.dataTransfer.dropEffect=draggedPath?'move':'copy';};
  row.ondragleave=e=>{if(!row.contains(e.relatedTarget))row.classList.remove('drop-before','drop-after','drop-into');};
  row.ondrop=attempt(async e=>{e.preventDefault();e.stopPropagation();const position=dropPosition(e,row,n);clearDropIndicators();await handleDrop(e,position==='into'?n.path:parentOf(n.path),position==='into'?'':n.path,position==='before'?'before':'after');});
  container.append(row);if(n.type==='folder'){
   group=document.createElement('div');group.className='folder-children'+(expanded.has(n.path)?' is-open':'');group.inert=!expanded.has(n.path);
   const inner=document.createElement('div');inner.className='folder-children-inner';group.append(inner);container.append(group);add(n.children||[],depth+1,inner);
  }
 }}
  add(state.tree);
  $('#refresh').disabled=!state.root;
 $('#folder-label').textContent='Notes';$('#folder-label').classList.toggle('selected',!selectedFolder);$('#folder-label').title='Click or drop here to use the top level';
  $('#workspace-name').textContent=state.name||'Open folder';$('#open-folder').title=state.root||'Open a notes folder';
  tree.scrollTop=scroll;
}
async function flush(){clearTimeout(timer);const task=saving.catch(()=>{}).then(async()=>{while(dirty&&active){const file=active,content=editor.value;status('Saving…');try{await api('write',file,content);current=content;dirty=editor.value!==content;status(dirty?'Unsaved':'Saved');}catch(e){status('Not saved',true);throw e;}}});saving=task;return task;}
async function openNote(rel,{reveal=true,preserveView=false}={}){if(busy)return;busy=true;editor.readOnly=true;$('#note-title').readOnly=true;const saved=preserveView?captureNoteView():tabViews.get(rel);try{await flush();const content=await api('read',rel);if(active&&active!==rel)tabViews.set(active,captureNoteView());addTab(rel);active=rel;current=content;editor.value=content;dirty=false;if(reveal){selectedFolder=parentOf(rel);for(let p=selectedFolder;p;p=parentOf(p))expanded.add(p);}$('#welcome').hidden=true;$('#home').hidden=true;$('#note-header').hidden=false;$('#document').hidden=false;$('#note-title').value=displayName(rel);$('#note-controls').hidden=false;$('#breadcrumb').textContent=parentOf(rel).replaceAll('\\',' / ');status('Saved');count();showMode(mode);renderTree();renderTabs();if(saved)restoreNoteView(saved);else{editor.setSelectionRange(0,0);$('#writing-area').scrollTop=0;}animateContent();scheduleSessionSave();}finally{busy=false;editor.readOnly=false;$('#note-title').readOnly=false;}}
function resetNote(){active='';current='';dirty=false;editor.value='';$('#document').hidden=true;$('#note-header').hidden=true;$('#note-controls').hidden=true;$('#breadcrumb').textContent='';}
// New tabs open beside the current one; past the limit the oldest other tab closes.
function addTab(rel){if(tabs.includes(rel))return;const at=active?tabs.indexOf(active)+1:tabs.length;tabs.splice(at||tabs.length,0,rel);while(tabs.length>MAX_TABS){const drop=tabs.find(p=>p!==rel&&p!==active);tabs.splice(tabs.indexOf(drop),1);tabViews.delete(drop);}}
function renderTabs(){
 const list=$('#tabs'),home=$('#home-tab');list.querySelectorAll('.note-tab').forEach(t=>t.remove());
 home.hidden=!state.root;home.classList.toggle('selected',!active);home.setAttribute('aria-selected',!active);
 for(const path of tabs){
  const tab=document.createElement('div');tab.className='tab note-tab'+(path===active?' selected':'');tab.dataset.path=path;tab.setAttribute('role','presentation');
  const open=document.createElement('button');open.type='button';open.className='tab-open';open.setAttribute('role','tab');open.setAttribute('aria-selected',path===active);open.title=path.replace(/\.md$/i,'').replaceAll('\\',' / ');
  const glyph=document.createElement('span');glyph.className='tab-icon';glyph.innerHTML=icon(state.icons?.[path]||'note');
  const label=document.createElement('span');label.className='tab-label';label.textContent=displayName(path);open.append(glyph,label);
  open.onclick=attempt(()=>path===active?null:openNote(path,{reveal:false}));
  const close=document.createElement('button');close.type='button';close.className='tab-close';close.tabIndex=-1;close.innerHTML=icon('x');close.title='Close tab (Ctrl+W)';close.setAttribute('aria-label','Close '+displayName(path));
  close.onclick=attempt(e=>{e.stopPropagation();return closeTab(path);});
  tab.onauxclick=e=>{if(e.button===1){e.preventDefault();attempt(closeTab)(path);}};
  tab.onmousedown=e=>{if(e.button===1)e.preventDefault();};
  tab.oncontextmenu=e=>showMenu(e,{path,name:displayName(path),type:'note'});
  tab.append(open,close);list.append(tab);
 }
 list.querySelector('.selected')?.scrollIntoView({block:'nearest',inline:'nearest'});
}
async function closeTab(path){
 const index=tabs.indexOf(path);if(index<0)return;
 if(path===active){await flush();const next=tabs[index+1]||tabs[index-1];tabs.splice(index,1);tabViews.delete(path);active='';if(next)await openNote(next,{reveal:false});else await showHome();}
 else{tabs.splice(index,1);tabViews.delete(path);renderTabs();}
 scheduleSessionSave();
}
async function cycleTab(step){const all=[HOME,...tabs],at=active?tabs.indexOf(active)+1:0,next=all[(at+step+all.length)%all.length];if(next===HOME)await showHome();else await openNote(next,{reveal:false});}
async function showHome(){
 if(busy)return;await flush();if(active)tabViews.set(active,captureNoteView());resetNote();
 $('#welcome').hidden=!!state.root;$('#home').hidden=!state.root;renderTabs();renderTree();scheduleSessionSave();
 if(state.root){$('#home').scrollTop=0;await renderHome();}
}

// Home: what's coming up (dates written in notes), pinned notes, recent changes,
// and a box that adds a line to Inbox or a pinned note.
let homeLoad=null,captureTimer;
function notePaths(){return new Set(flatten().filter(n=>n.type==='note').map(n=>n.path));}
function folderLabel(path){return parentOf(path).replaceAll('\\',' / ');}
function ago(ms){const minutes=Math.round((Date.now()-ms)/60000);if(minutes<1)return 'Just now';if(minutes<60)return `${minutes} min ago`;const hours=Math.round(minutes/60);if(hours<24)return `${hours} h ago`;const days=Math.round(hours/24);if(days===1)return 'Yesterday';if(days<7)return `${days} days ago`;return new Date(ms).toLocaleDateString('en-US',{month:'short',day:'numeric',...(new Date(ms).getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})});}
function firstLine(note){for(const raw of String(note?.text||'').split(/\r?\n/)){const line=plainLine(raw);if(line)return line.length>80?line.slice(0,79)+'…':line;}return '';}
function fillList(list,empty,rows){
 list=$(list);list.replaceChildren();$(empty).hidden=rows.length>0;
 for(const row of rows){
  const item=document.createElement('li'),button=document.createElement('button');button.type='button';button.className='home-row';
  if(row.badge){const badge=document.createElement('span');badge.className='home-badge'+(row.tone?' '+row.tone:'');badge.textContent=row.badge;button.append(badge);}
  else{const glyph=document.createElement('span');glyph.className='home-icon';glyph.innerHTML=icon(row.icon||'note');button.append(glyph);}
  const text=document.createElement('span');text.className='home-row-text';
  const primary=document.createElement('span');primary.className='home-primary';primary.textContent=row.primary;text.append(primary);
  if(row.secondary){const secondary=document.createElement('span');secondary.className='home-secondary';secondary.textContent=row.secondary;text.append(secondary);}
  button.append(text);button.title=row.title||row.primary;button.onclick=attempt(row.open);
  if(row.path)button.oncontextmenu=e=>showMenu(e,{path:row.path,name:displayName(row.path),type:'note'});
  item.append(button);list.append(item);
 }
}
function renderCaptureTargets(){
 const select=$('#capture-target'),notes=notePaths();
 const options=[['Inbox.md','Inbox'],...(state.pins||[]).filter(p=>p.toLowerCase()!=='inbox.md'&&notes.has(p)).map(p=>[p,displayName(p)])];
 select.replaceChildren(...options.map(([value,label])=>{const o=document.createElement('option');o.value=value;o.textContent=label;return o;}));
 select.value=options.some(o=>o[0]===captureTarget)?captureTarget:'Inbox.md';
}
async function renderHome(){
 $('#home-date').textContent=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
 $('#home-title').textContent=state.name||'Home';
 renderCaptureTargets();
 const request=homeLoad=api('search-index');const index=await request;
 if(homeLoad!==request||active)return;
 searchIndex=index;
 const notes=(index.find(b=>b.current)||{}).notes||[],byPath=new Map(notes.map(n=>[n.path,n])),paths=notePaths();
 const soon=upcoming(notes,{limit:8});
 fillList('#home-upcoming','#upcoming-empty',soon.items.map(item=>({badge:item.label,tone:item.days<0?'past':item.days<=7?'soon':'',primary:item.title,title:item.text,secondary:item.name,path:item.path,open:async()=>{await openNote(item.path);revealSearchLine({line:item.line,text:item.text},[]);}})));
 fillList('#home-pinned','#pinned-empty',(state.pins||[]).filter(p=>paths.has(p)).map(p=>({icon:state.icons?.[p]||'note',primary:displayName(p),secondary:firstLine(byPath.get(p))||folderLabel(p),path:p,open:()=>openNote(p)})));
 const recent=[...notes].sort((a,b)=>b.modified-a.modified).slice(0,6);
 fillList('#home-recent','#recent-empty',recent.map(n=>({icon:state.icons?.[n.path]||'note',primary:n.name,secondary:[folderLabel(n.path),ago(n.modified)].filter(Boolean).join(' · '),path:n.path,open:()=>openNote(n.path)})));
}
async function capture(){
 const input=$('#capture-input'),text=input.value.replace(/\s+/g,' ').trim();if(!text){input.focus();return;}
 let target=$('#capture-target').value;captureTarget=target;
 if(!notePaths().has(target)){const result=await api('create',parentOf(target),displayName(target),'note');state.tree=result.tree;target=result.path;renderTree();}
 const content=await api('read',target);
 await api('write',target,content+(content&&!content.endsWith('\n')?'\n':'')+'- '+text+'\n');
 input.value='';$('#capture-status').textContent=`Added to ${displayName(target)}`;clearTimeout(captureTimer);captureTimer=setTimeout(()=>$('#capture-status').textContent='',4000);
 await renderHome();input.focus();
}
async function togglePin(path){const pins=state.pins||[];state.pins=await api('set-pins',pins.includes(path)?pins.filter(p=>p!==path):[...pins,path]);if(!active&&state.root)await renderHome();}
async function refresh(){state=await api('init');pruneTreeState();renderTree();renderTabs();scheduleSessionSave();}
async function choose(){await flush();await persistSession();const result=await api('choose');if(result)await restoreWorkspace(result);}
let repositoryBusy=false;
async function repositoryAction(action){
 if(repositoryBusy)return;
 repositoryBusy=true;$('#repositories-error').hidden=true;
 $('#repositories-dialog').querySelectorAll('button').forEach(button=>button.disabled=true);
 try{await action();}
 catch(error){$('#repositories-error').textContent=error.message;$('#repositories-error').hidden=false;}
 finally{repositoryBusy=false;$('#repositories-dialog').querySelectorAll('button').forEach(button=>button.disabled=false);}
}
function renderRepositories(){
 const dialog=$('#repositories-dialog'),list=$('#repositories-list');list.replaceChildren();$('#repositories-error').hidden=true;
 const names=(state.repositories||[]).map(folder=>folder.split(/[\\/]/).pop().toLowerCase());
 for(const [index,folder] of (state.repositories||[]).entries()){
 const row=document.createElement('div');row.className='repository-row';
 const button=document.createElement('button');button.className='repository-option';button.setAttribute('aria-current',folder===state.root?'true':'false');
 const glyph=document.createElement('span');glyph.innerHTML=icon('folder');const text=document.createElement('span');const name=document.createElement('strong');name.textContent=folder.split(/[\\/]/).pop();button.title=folder;text.append(name);if(names.filter(n=>n===name.textContent.toLowerCase()).length>1){const location=document.createElement('small');location.textContent=folder;text.append(location);}button.append(glyph,text);
 button.onclick=()=>repositoryAction(async()=>{await flush();await persistSession();const next=await api('switch-repository',folder);await restoreWorkspace(next);dialog.close();});
 const remove=document.createElement('button');remove.type='button';remove.className='icon repository-remove';remove.innerHTML=icon('x');remove.title='Remove from list';remove.setAttribute('aria-label','Remove '+name.textContent+' from list');
 remove.onclick=async()=>{
  let removed=false;
   await repositoryAction(async()=>{
    const confirmed=await modal({title:'Remove repository?',description:`Remove “${name.textContent}” from the saved folders list? The folder and its notes will stay on disk.`,confirm:true,submit:'Remove'});
    if(!confirmed)return;
    if(folder===state.root){await flush();await persistSession();}
   const result=await api('remove-repository',folder);state.repositories=result.repositories;
   if(result.closed)await restoreWorkspace({...state,root:'',name:'',tree:[],last:'',icons:{},pins:[],session:null,mode});
   renderRepositories();removed=true;
  });
   if(removed){const options=list.querySelectorAll('.repository-option');(options[Math.min(index,options.length-1)]||$('#repository-add')).focus();}
   else remove.focus();
 };
 row.append(button,remove);list.append(row);
 }
 if(!list.children.length){const empty=document.createElement('p');empty.className='repositories-empty';empty.textContent='No saved folders';list.append(empty);}
}
function showRepositories(){renderRepositories();$('#repositories-dialog').showModal();}
$('#repositories-dialog').addEventListener('cancel',event=>{if(repositoryBusy)event.preventDefault();});
$('#repositories-close').onclick=()=>$('#repositories-dialog').close();
$('#repository-add').onclick=()=>repositoryAction(async()=>{await choose();$('#repositories-dialog').close();});
function modal({title,description='',prefix='',value='',submit='Create',folders=null,confirm=false,onSubmit=null}){return new Promise(resolve=>{
 const d=$('#modal');if(d.open){resolve(null);return;}
 $('#modal-title').textContent=title;$('#modal-description').textContent=description;$('#modal-description').hidden=!description;$('#modal-input').value=value;$('#modal-field').hidden=!!folders||confirm;$('#modal-prefix').textContent=prefix;$('#modal-prefix').hidden=!prefix;$('#modal-select').hidden=!folders;$('#modal-submit').textContent=submit;$('#modal-submit').classList.toggle('danger',confirm&&/Recycle|Remove|Reload/.test(submit));$('#modal-error').hidden=true;
 if(folders){$('#modal-select').replaceChildren();for(const p of folders){const o=document.createElement('option');o.value=p;o.textContent=p?p.replaceAll('\\',' / '):state.name+' (root)';$('#modal-select').append(o);}}
 let submitting=false;const finish=result=>{d.close();resolve(result);};
 $('#modal-form').onsubmit=async e=>{e.preventDefault();if(submitting)return;const result=confirm?true:folders?$('#modal-select').value:$('#modal-input').value;
 if(!confirm&&!folders&&!result.trim()){$('#modal-error').textContent='Enter a name';$('#modal-error').hidden=false;$('#modal-input').focus();return;}
 submitting=true;$('#modal-submit').disabled=true;$('#modal-cancel').disabled=true;$('#modal-submit').textContent=onSubmit?'Creating…':submit;
 try{const output=onSubmit?await onSubmit(result):result;finish(output);}catch(error){$('#modal-error').textContent=error.message;$('#modal-error').hidden=false;$('#modal-input').focus();}
 finally{submitting=false;$('#modal-submit').disabled=false;$('#modal-cancel').disabled=false;$('#modal-submit').textContent=submit;}
 };
 $('#modal-input').oninput=()=>$('#modal-error').hidden=true;$('#modal-cancel').onclick=()=>{if(!submitting)finish(null);};d.oncancel=e=>{e.preventDefault();if(!submitting)finish(null);};d.showModal();if(!folders&&!confirm){$('#modal-input').focus();$('#modal-input').select();}
 });}
async function create(type,parent=selectedFolder){
 if(!state.root){await choose();if(!state.root)return;parent='';}
 await flush();if(parent&&!flatten().some(n=>n.path===parent&&n.type==='folder'))parent='';
 const siblings=parent?flatten().find(n=>n.path===parent).children:state.tree;
 const stem=type==='note'?'Untitled':'New folder';let suggested=stem;let number=2;while(siblings.some(n=>n.name.toLowerCase()===suggested.toLowerCase()))suggested=stem+' '+number++;
 const result=await modal({title:type==='folder'?'New folder':'New note',prefix:(parent?parent.replaceAll('\\',' / '):state.name)+' /',value:suggested,onSubmit:name=>api('create',parent,name,type)});
 if(result===null)return;state.tree=result.tree;if(parent)expanded.add(parent);
 if(type==='note'){showMode('edit');await openNote(result.path);editor.focus();}
  else{selectedFolder=result.path;expanded.add(result.path);renderTree();scheduleSessionSave();}
}
async function rename(item, provided){await flush();const name=provided??await modal({title:'Rename '+(item.type==='folder'?'folder':'note'),value:item.name,submit:'Rename'});if(name===null)return;await persistSession();const next=await api('rename',item.path,name);const newActive=active===item.path?next:active.startsWith(item.path+'\\')?next+active.slice(item.path.length):active;remapTreeState(item.path,next);await refresh();if(newActive)await openNote(newActive,{reveal:false,preserveView:true});}
async function move(item){await flush();const folders=['',...flatten().filter(n=>n.type==='folder'&&n.path!==item.path&&!n.path.startsWith(item.path+'\\')).map(n=>n.path)];const parent=await modal({title:'Move '+item.name,submit:'Move',folders});if(parent===null)return;await persistSession();const next=await api('move',item.path,parent);const newActive=active===item.path?next:active.startsWith(item.path+'\\')?next+active.slice(item.path.length):active;remapTreeState(item.path,next);expanded.add(parent);await refresh();if(newActive)await openNote(newActive,{reveal:false,preserveView:true});}
async function trash(item){await flush();const answer=await modal({title:'Move to Recycle Bin?',description:item.type==='folder'?`“${item.name}” and everything inside it will be moved to the Recycle Bin.`:`“${item.name}” will be moved to the Recycle Bin.`,confirm:true,submit:'Move to Recycle Bin'});if(!answer)return;await persistSession();await api('trash',item.path);const inside=p=>p===item.path||p.startsWith(item.path+'\\');const closing=inside(active);tabs=tabs.filter(p=>!inside(p));if(closing){dirty=false;active='';}selectedFolder='';await refresh();if(closing)await showHome();else if(active)await openNote(active,{reveal:false,preserveView:true});else if(state.root)await renderHome();}
async function reload(item){if(dirty&&active===item.path){const answer=await modal({title:'Reload from disk?',description:'Unsaved edits in this note will be discarded. Copy anything you want to keep before continuing.',confirm:true,submit:'Reload'});if(!answer)return;clearTimeout(timer);await saving.catch(()=>{});dirty=false;}await openNote(item.path);}
let contextReturnFocus=null;
function showMenu(e,item=null){
 e.preventDefault();e.stopPropagation();contextReturnFocus=document.activeElement;
 const menu=$('#context');menu.replaceChildren();const parent=item?(item.type==='folder'?item.path:parentOf(item.path)):'';
 const items=[['New note',()=>create('note',parent),'compose'],['New folder',()=>create('folder',parent),'folder-plus']];
  if(item){if(item.type==='note'){const pinned=(state.pins||[]).includes(item.path);items.push([pinned?'Unpin from Home':'Pin to Home',()=>togglePin(item.path),'pin'],['Reload from disk',()=>reload(item),'refresh'],['Change icon…',()=>chooseIcon(item),'palette']);if(tabs.includes(item.path))items.push(['Close tab',()=>closeTab(item.path),'x']);}items.push(['Rename',()=>rename(item),'compose'],['Move to…',()=>move(item),'folder'],['Move to Recycle Bin',()=>trash(item),'archive']);}
 for(const [label,fn,glyph]of items){const button=document.createElement('button');button.innerHTML=icon(glyph);const text=document.createElement('span');text.textContent=label;button.append(text);button.setAttribute('role','menuitem');if(label.includes('Recycle'))button.className='danger';button.onclick=attempt(async()=>{menu.hidden=true;await fn();});menu.append(button);}
 menu.hidden=false;const bounds=e.target?.getBoundingClientRect?.();const x=e.clientX||bounds?.left||12,y=e.clientY||bounds?.bottom||80;
 menu.style.left=Math.max(8,Math.min(x,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(y,innerHeight-menu.offsetHeight-8))+'px';menu.querySelector('button').focus();
}
$('#sidebar').addEventListener('contextmenu',e=>{if(!e.target.closest('.tree-row'))showMenu(e);});
$('#context').addEventListener('keydown',e=>{const buttons=[...$('#context').querySelectorAll('button')],index=buttons.indexOf(document.activeElement);if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;buttons[next].focus();}else if(e.key==='Escape'){e.preventDefault();$('#context').hidden=true;contextReturnFocus?.focus();}});
document.addEventListener('click',e=>{if(!$('#context').contains(e.target))$('#context').hidden=true;});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('#context').hidden=true;});
editor.addEventListener('input',()=>{dirty=editor.value!==current;status(dirty?'Unsaved':'Saved');count();resize();clearTimeout(timer);timer=setTimeout(()=>flush().catch(e=>toast(e.message)),450);});
function format(type){if(!active||busy)return;showMode('edit');const start=editor.selectionStart,end=editor.selectionEnd,selection=editor.value.slice(start,end);const map={bold:['**','**','bold text'],italic:['_','_','italic text'],link:['[','](https://)','link text'],code:['\x60','\x60','code']};let text;if(map[type]){const [a,b,fallback]=map[type];text=a+(selection||fallback)+b;}else{const prefixes={heading:'# ',list:'- ',task:'- [ ] '};text=(start&&editor.value[start-1]!=='\n'?'\n':'')+prefixes[type]+selection;}editor.setRangeText(text,start,end,'end');editor.dispatchEvent(new Event('input'));editor.focus();}
$('#format-bar').querySelectorAll('button').forEach(b=>b.onclick=()=>format(b.dataset.format));
$('#note-title').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#note-title').blur();editor.focus();}if(e.key==='Escape'){$('#note-title').value=displayName(active);editor.focus();}});
$('#note-title').addEventListener('blur',attempt(async()=>{if(active&&$('#note-title').value!==displayName(active)){try{await rename({path:active,name:displayName(active),type:'note'},$('#note-title').value);}finally{$('#note-title').value=displayName(active);}}}));
$('#preview').addEventListener('click',attempt(async e=>{const link=e.target.closest('a');if(link){e.preventDefault();const href=link.getAttribute('href');if(/^https?:\/\//i.test(href))await api('external',href);else{const rel=resolveNoteLink(active,href);const target=rel&&flatten().find(n=>n.type==='note'&&n.path.toLowerCase()===rel.toLowerCase());if(target)await openNote(target.path);}}}));
$('#open-folder').onclick=showRepositories;$('#home-tab').onclick=attempt(()=>active?showHome():null);$('#browse-toggle').onclick=()=>toggleSidebar(!$('#app').classList.contains('sidebar-hidden'));$('#new-in-list').onclick=attempt(()=>create('note'));$('#capture').onsubmit=e=>{e.preventDefault();attempt(capture)();};$('#capture-target').onchange=()=>{captureTarget=$('#capture-target').value;};$('#welcome-open').onclick=attempt(choose);$('#welcome-new').onclick=attempt(()=>create('note',''));$('#folder-label').onclick=()=>{selectedFolder='';renderTree();scheduleSessionSave();};$('#refresh').onclick=attempt(async()=>{await flush();await persistSession();await refresh();if(active)await openNote(active,{reveal:false,preserveView:true});else if(state.root)await renderHome();});$('#edit-mode').onclick=()=>showMode('edit');$('#preview-mode').onclick=()=>showMode('preview');$('#note-menu').onclick=e=>{if(active)showMenu(e,{path:active,name:displayName(active),type:'note'});};
for(const action of ['minimize','maximize','close'])$('#'+action).onclick=attempt(()=>api('window',action));
let preparingToClose=false;
window.stillEvents.beforeClose(attempt(async()=>{
 if(preparingToClose||installingUpdate)return;
 preparingToClose=true;document.body.inert=true;
 try{await flush();await persistSession();await api('ready-close');}
 finally{preparingToClose=false;document.body.inert=false;}
}));
document.addEventListener('keydown',attempt(async e=>{if($('#modal').open||$('#icon-dialog').open||$('#repositories-dialog').open||$('#search-dialog').open)return;if(e.ctrlKey&&e.key==='Tab'){e.preventDefault();await cycleTab(e.shiftKey?-1:1);return;}if(e.altKey&&e.key==='Home'){e.preventDefault();if(active)await showHome();return;}if(e.ctrlKey&&!e.shiftKey&&e.key.toLowerCase()==='w'){e.preventDefault();if(active)await closeTab(active);return;}if(e.ctrlKey){const key=e.key.toLowerCase();if(key==='k'||key==='p'||(key==='f'&&e.shiftKey)){e.preventDefault();await openSearch();return;}if(['s','n','b','i','e','\\'].includes(key)){e.preventDefault();if(key==='s')await flush();if(key==='n')await create(e.shiftKey?'folder':'note');if(key==='b')format('bold');if(key==='i')format('italic');if(key==='e')showMode(mode==='edit'?'preview':'edit');if(key==='\\')toggleSidebar(!$('#app').classList.contains('sidebar-hidden'));}}if(e.key==='Tab'&&!e.ctrlKey&&e.target===editor&&!busy){e.preventDefault();editor.setRangeText('  ',editor.selectionStart,editor.selectionEnd,'end');editor.dispatchEvent(new Event('input'));}}));
window.addEventListener('resize',resize);

let preferencesPending=Promise.resolve(),sidebarWidth=280,draggedPath='',dropBusy=false;
function savePreferences(values){preferencesPending=preferencesPending.catch(()=>{}).then(()=>api('preferences',values));preferencesPending.catch(e=>toast(e.message));}
function captureNoteView(){return {path:active,scroll:$('#writing-area').scrollTop,selectionStart:editor.selectionStart,selectionEnd:editor.selectionEnd,selectionDirection:editor.selectionDirection};}
function restoreNoteView(view){const length=editor.value.length;editor.setSelectionRange(Math.min(view.selectionStart||0,length),Math.min(view.selectionEnd||0,length),view.selectionDirection||'none');$('#writing-area').scrollTop=view.scroll||0;}
function captureSession(){return {expanded:[...expanded],selectedFolder,treeScroll:$('#tree').scrollTop,tabs,view:active||HOME,note:captureNoteView()};}
async function persistSession(){
 clearTimeout(sessionTimer);
 if(sessionReady&&!restoringSession)savePreferences({mode,sidebarWidth,browseOpen:!$('#app').classList.contains('sidebar-hidden'),workspaceRoot:state.root,session:captureSession()});
 await preferencesPending;
}
function scheduleSessionSave(){if(!sessionReady||restoringSession)return;clearTimeout(sessionTimer);sessionTimer=setTimeout(()=>{persistSession().catch(()=>{});},250);}
function pruneTreeState(){const notes=notePaths();tabs=tabs.filter(p=>notes.has(p));for(const p of tabViews.keys())if(!notes.has(p))tabViews.delete(p);const folders=new Set(flatten().filter(n=>n.type==='folder').map(n=>n.path));expanded=new Set([...expanded].filter(p=>folders.has(p)));if(!folders.has(selectedFolder))selectedFolder='';}
function remapTreeState(old,next){const mapped=p=>p===old?next:p.startsWith(old+'\\')?next+p.slice(old.length):p;expanded=new Set([...expanded].map(mapped));selectedFolder=mapped(selectedFolder);tabs=tabs.map(mapped);tabViews=new Map([...tabViews].map(([p,v])=>[mapped(p),v]));captureTarget=mapped(captureTarget);}
async function restoreWorkspace(next){
 clearTimeout(sessionTimer);restoringSession=true;sessionReady=false;
 try{
  resetNote();tabs=[];tabViews.clear();state=next;mode=state.mode||mode;expanded=new Set(state.session?.expanded||[]);selectedFolder=state.session?.selectedFolder||'';pruneTreeState();renderTree();
  const notes=notePaths(),session=state.session,saved=session?.note;
  if(saved?.path&&notes.has(saved.path))tabViews.set(saved.path,saved);
  if(session?.view){
   // Tabs and the open view as they were.
   tabs=session.tabs.filter(p=>notes.has(p));
   if(session.view!==HOME&&tabs.includes(session.view))await openNote(session.view,{reveal:false});else await showHome();
  }else if(session){
   // Saved before tabs: start on Home, with the note that was open in a tab.
   const last=[saved?.path,state.last].find(p=>p&&notes.has(p));if(last)tabs=[last];
   await showHome();
  }else{
   const note=notes.has(state.last)?state.last:flatten().find(n=>n.type==='note')?.path;
   if(note)await openNote(note);else await showHome();
  }
  await new Promise(requestAnimationFrame);
  if(active&&saved?.path===active)restoreNoteView(saved);
  $('#tree').scrollTop=state.session?.treeScroll||0;
 }finally{restoringSession=false;sessionReady=true;}
 scheduleSessionSave();
}
for(const target of [$('#tree'),$('#writing-area')])target.addEventListener('scroll',scheduleSessionSave,{passive:true});
for(const event of ['select','keyup','click','input'])editor.addEventListener(event,scheduleSessionSave);
function applySidebarWidth(){const width=Math.max(220,Math.min(sidebarWidth,480,innerWidth-360));document.documentElement.style.setProperty('--sidebar-width',width+'px');$('#sidebar-resize').setAttribute('aria-valuenow',Math.round(width));}
const grip=$('#sidebar-resize');
grip.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();grip.setPointerCapture(e.pointerId);document.body.classList.add('resizing');};
grip.onpointermove=e=>{if(!grip.hasPointerCapture(e.pointerId))return;sidebarWidth=Math.round(Math.max(220,Math.min(480,innerWidth-360,e.clientX)));applySidebarWidth();};
function endResize(e){if(grip.hasPointerCapture(e.pointerId))grip.releasePointerCapture(e.pointerId);document.body.classList.remove('resizing');savePreferences({sidebarWidth});resize();}
grip.onpointerup=endResize;grip.onpointercancel=endResize;
grip.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();sidebarWidth=e.key==='Home'?220:e.key==='End'?480:Math.max(220,Math.min(480,sidebarWidth+(e.key==='ArrowRight'?16:-16)));applySidebarWidth();savePreferences({sidebarWidth});};
grip.ondblclick=()=>{sidebarWidth=280;applySidebarWidth();savePreferences({sidebarWidth});};
window.addEventListener('resize',applySidebarWidth);
function clearDropIndicators(){document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach(el=>el.classList.remove('drop-before','drop-after','drop-into'));}
function acceptsDrop(e){return [...e.dataTransfer.types].some(t=>t==='application/x-still-path'||t==='Files');}
function dropPosition(e,row,item){const box=row.getBoundingClientRect(),ratio=(e.clientY-box.top)/box.height;if(!draggedPath&&e.dataTransfer.types.includes('Files'))return item.type==='folder'?'into':'after';if(item.type==='folder'&&ratio>.24&&ratio<.76)return 'into';return ratio<.5?'before':'after';}
async function handleDrop(e,parent,anchor,position){
 const source=e.dataTransfer.getData('application/x-still-path');const imported=source?[]:window.fileDrop.paths([...e.dataTransfer.files]);
 if(dropBusy)return;dropBusy=true;try{await flush();await persistSession();
 if(source){const result=await api('place',source,parent,anchor,position);const next=result.path;const nextActive=active===source?next:active.startsWith(source+'\\')?next+active.slice(source.length):active;
 remapTreeState(source,next);if(parent)expanded.add(parent);await refresh();if(nextActive)await openNote(nextActive,{reveal:false,preserveView:true});else renderTree();}
 else if(imported.length){const result=await api('import',imported,parent);state.tree=result.tree;if(parent)expanded.add(parent);renderTree();if(result.paths[0])await openNote(result.paths[0]);}
 }finally{dropBusy=false;draggedPath='';clearDropIndicators();}
}
for(const zone of [$('#tree'),$('#folder-label')]){zone.ondragover=e=>{if(!acceptsDrop(e)||e.target.closest('.tree-row'))return;e.preventDefault();clearDropIndicators();zone.classList.add('drop-into');e.dataTransfer.dropEffect=draggedPath?'move':'copy';};zone.ondragleave=e=>{if(!zone.contains(e.relatedTarget))zone.classList.remove('drop-into');};zone.ondrop=attempt(async e=>{if(e.target.closest('.tree-row'))return;e.preventDefault();e.stopPropagation();clearDropIndicators();await handleDrop(e,'','','after');});}
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});document.addEventListener('drop',e=>{e.preventDefault();});
async function chooseIcon(item){if(item.type!=='note')return;const dialog=$('#icon-dialog');const grid=$('#icon-grid');grid.replaceChildren();for(const id of [null,...iconCatalog]){const b=document.createElement('button');b.type='button';b.className='icon-choice';b.innerHTML=icon(id||'note');b.title=id?id.charAt(0).toUpperCase()+id.slice(1):'Default';b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',(state.icons?.[item.path]||null)===id);b.onclick=attempt(async()=>{state.icons=await api('set-icon',item.path,id);renderTree();dialog.close();});grid.append(b);}$('#icon-close').onclick=()=>dialog.close();dialog.showModal();}
attempt(async()=>{const initial=await api('init');
 // init shows (and maybe maximizes) the window; ask again, since the change event can beat the listener.
 attempt(async()=>updateWindowControls(await api('window-state')))();applyTheme(initial.appearance,initial.accentColor);sidebarWidth=initial.sidebarWidth||280;applySidebarWidth();toggleSidebar(initial.browseOpen!==true,false);await restoreWorkspace(initial);})();

function updateWindowControls(state){const maximized=state.maximized;const button=$('#maximize');button.title=maximized?'Restore down':'Maximize';button.setAttribute('aria-label',button.title);button.innerHTML=maximized?'<svg class="caption-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 3.5v-2h6.5V8h-2"/><rect x="1.5" y="4" width="6.5" height="6.5"/></svg>':'<svg class="caption-icon" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9"/></svg>';document.body.classList.toggle('window-maximized',maximized);}
window.stillEvents.windowState(updateWindowControls);
attempt(async()=>updateWindowControls(await api('window-state')))();

// Updates live in Settings. The sidebar's settings button carries a dot once an update is
// ready; the dialog shows the version, what the updater is doing, and the one action.
let updateState={status:'idle'},installingUpdate=false,currentVersion='',confirmedUntil=0;
function renderUpdate(next){
 updateState=next;const button=$('#app-update');
 if(next.currentVersion)currentVersion=next.currentVersion;
 const status=installingUpdate?'installing':next.status==='error'&&next.background?'idle':next.status;
 const confirmed=status==='current'&&Date.now()<confirmedUntil,development=status==='disabled'&&next.reason==='development';
 $('#updates-section').hidden=!currentVersion;button.dataset.status=confirmed?'confirmed':status;
 button.style.setProperty('--progress',(status==='installing'?100:next.percent||0)+'%');
 button.disabled=['checking','downloading','installing'].includes(status)||development;
 const labels={idle:'Check for updates',checking:'Checking for updates…',current:'Up to date · Check again',downloading:`Downloading update · ${next.percent}%`,ready:'Restart to update',installing:'Installing update…',error:'Retry update check',disabled:development?'Development build':'Open releases on GitHub'};
 const short={idle:'Check for updates',checking:'Checking…',current:'Check again',confirmed:'Up to date',downloading:`${next.percent||0}%`,ready:'Restart to update',installing:'Installing…',error:'Try again',disabled:development?'Unavailable':'Open releases'};
 const statusText={idle:'Updates download in the background and install when you close.',checking:'Checking for updates…',current:'Still Notes is up to date.',downloading:`Downloading ${next.version?'version '+next.version:'an update'}…`,ready:`Version ${next.version} is ready. It installs when you close, or restart now.`,installing:'Installing update…',error:next.message||'Couldn’t check for updates.',disabled:development?'Updates are off in development builds.':'Automatic updates aren’t available for this copy.'};
 const versionLabel=`v${currentVersion}`,action=labels[status]||labels.idle;
 $('#update-version').textContent=`Still Notes ${versionLabel}`;
 $('#update-status').textContent=confirmed?statusText.current:statusText[status]||statusText.idle;
 $('#update-label').textContent=confirmed?short.confirmed:short[status]||short.idle;
 button.classList.toggle('primary',status==='ready'||status==='installing');
 button.setAttribute('aria-label',`Still Notes ${versionLabel} · ${action}`);
 button.title=status==='ready'?`Restart to install Still Notes ${next.version}. Otherwise it installs when you close.`:next.message||action;
 $('#settings').classList.toggle('has-update',status==='ready');
 $('#settings').setAttribute('aria-label',status==='ready'?'Settings · Update ready':'Settings');
}
window.stillEvents.updateState(renderUpdate);
$('#app-update').onclick=attempt(async()=>{
 if(updateState.status==='disabled'){await api('external','https://github.com/tsunsora/still-notes/releases/latest');return;}
 if(updateState.status==='ready'){
  // Close Settings first so save conflicts and install errors surface over the note, not behind a modal.
  $('#settings-dialog').close();
  installingUpdate=true;document.body.inert=true;renderUpdate(updateState);
  try{await flush();await persistSession();await api('install-update');}
  finally{installingUpdate=false;document.body.inert=false;renderUpdate(updateState);}
 }else{
  const next=await api('check-updates');
  if(next.status==='current'){confirmedUntil=Date.now()+2500;setTimeout(()=>renderUpdate(updateState),2600);}
  renderUpdate(next);if(next.status==='error'&&!$('#settings-dialog').open)toast(next.message);
 }
});
attempt(async()=>renderUpdate(await api('update-state')))();
window.addEventListener('online',()=>{api('resume-updates').catch(()=>{});});

// Appearance, after Metrolist: theme mode, pure black, a seed color and a palette style.
// Each swatch previews its own scheme the way Material You pickers do, primary over
// secondary and tertiary, in the palette style that is currently chosen.
function swatch(b,colors){b.style.setProperty('--seed-primary',colors.primary);b.style.setProperty('--seed-secondary',colors.secondaryContainer);b.style.setProperty('--seed-tertiary',colors.tertiaryContainer);}
function radio(b,name,on){b.type='button';b.setAttribute('role','radio');b.setAttribute('aria-checked',on);b.tabIndex=on?0:-1;if(name){b.setAttribute('aria-label',name);b.title=name;}}
function renderAppearance(){
 const value=currentAppearance(),dark=isDark(value),options={style:value.style};
 $('#theme-mode').querySelectorAll('button').forEach(b=>radio(b,'',b.dataset.mode===value.mode));
 const pureBlack=$('#pure-black');pureBlack.checked=value.pureBlack===true;pureBlack.disabled=!dark;
 $('#pure-black-hint').textContent=dark?'Black surfaces in the dark theme':'Available in the dark theme';
 const grid=$('#seed-grid');grid.replaceChildren();
 const accent=currentAccent(),seeds=[...(accent?[{id:'accent',name:'Windows accent',color:accent}]:[]),...presets.map(p=>({...p,color:p.id}))];
 for(const option of seeds){
  const b=document.createElement('button'),on=value.seed===option.id;
  radio(b,option.name,on);b.className='seed';swatch(b,scheme(option.color,dark,options));
  b.innerHTML='<span class="seed-swatch" aria-hidden="true"></span>'+(on?icon('checkmark'):'');
  b.onclick=()=>setAppearance({seed:option.id});grid.append(b);
  if(on)$('#seed-name').textContent=option.name;
 }
 const styles=$('#style-grid');styles.replaceChildren();
 for(const option of paletteStyles){
  const b=document.createElement('button'),on=value.style===option.id;
  radio(b,'',on);b.className='palette-style';b.dataset.style=option.id;swatch(b,scheme(seedColor(value),dark,{style:option.id}));
  b.innerHTML='<span class="seed-swatch" aria-hidden="true"></span><span class="palette-style-name"></span>';b.lastChild.textContent=option.name;
  b.onclick=()=>setAppearance({style:option.id});styles.append(b);
 }
}
function setAppearance(change){
 const value=applyTheme(change);savePreferences({appearance:value});renderAppearance();
 const target=change.seed?$('#seed-grid [aria-checked="true"]'):change.style?$('#style-grid [aria-checked="true"]'):change.mode?$('#theme-mode [aria-checked="true"]'):null;target?.focus();
}
function radioKeys(group,pick){group.addEventListener('keydown',e=>{const items=[...group.querySelectorAll('[role=radio]')],index=items.indexOf(document.activeElement);if(index<0)return;const step={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key];if(!step)return;e.preventDefault();pick(items[(index+step+items.length)%items.length]);});}
$('#theme-mode').querySelectorAll('button').forEach(b=>b.onclick=()=>setAppearance({mode:b.dataset.mode}));
$('#pure-black').onchange=e=>setAppearance({pureBlack:e.target.checked});
radioKeys($('#theme-mode'),b=>b.click());radioKeys($('#seed-grid'),b=>b.click());radioKeys($('#style-grid'),b=>b.click());
$('#settings').onclick=()=>{renderAppearance();renderUpdate(updateState);$('#settings-dialog').showModal();$('#theme-mode [aria-checked="true"]')?.focus();};
$('#settings-close').onclick=()=>$('#settings-dialog').close();
window.stillEvents.accentColor?.(color=>{applyTheme(undefined,color);if($('#settings-dialog').open)renderAppearance();});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if($('#settings-dialog').open)renderAppearance();});

// Search: Ctrl+K (or Ctrl+P, Ctrl+Shift+F) or the Search button in the title bar. It looks
// through every saved notebook by title, folder and text, including link addresses.
// With an empty query it lists recently changed notes. Enter opens the note at the
// matching line; Shift+Enter opens that line's link in the browser.
let searchIndex=[],searchResults=[],searchOptions=[],searchActive=0,searchReturnFocus=null,searchLoad=null;
function appendHighlighted(target,text,tokens){for(const part of highlight(text,tokens)){if(part.match){const mark=document.createElement('mark');mark.textContent=part.text;target.append(mark);}else target.append(part.text);}}
function siteName(url){try{return new URL(url).hostname.replace(/^www\./,'');}catch{return url;}}
function renderSearch(){
 const query=$('#search-input').value,tokens=tokenize(query),list=$('#search-results');
 searchResults=searchNotes(searchIndex,query);searchOptions=[];list.replaceChildren();
 $('#search-heading').textContent='Recently changed';$('#search-heading').hidden=!!tokens.length||!searchResults.length;
 const multiple=searchIndex.length>1;
 for(const result of searchResults){
  const add=(option,kind,line=null)=>{option.id='search-option-'+searchOptions.length;option.setAttribute('role','option');option.dataset.index=searchOptions.length;option.className='search-option '+kind;searchOptions.push({result,line});option.onpointermove=()=>{if(searchActive!==+option.dataset.index)setSearchActive(+option.dataset.index,false);};option.onclick=e=>{e.preventDefault();chooseSearch(+option.dataset.index,false);};list.append(option);return option;};
  const row=add(document.createElement('div'),'search-note');
  const glyph=document.createElement('span');glyph.className='search-icon';glyph.innerHTML=icon(result.icon||'note');
  const text=document.createElement('span');text.className='search-text';
  const title=document.createElement('span');title.className='search-title';appendHighlighted(title,result.name,tokens);
  const where=document.createElement('span');where.className='search-where';const location=[multiple?result.notebook:'',...(result.folder?result.folder.split('\\'):[])].filter(Boolean).join(' / ');appendHighlighted(where,location,tokens);
  text.append(title);if(location)text.append(where);row.append(glyph,text);
  for(const line of result.lines){
   const option=add(document.createElement('div'),'search-line',line);
   const snippet=document.createElement('span');snippet.className='search-snippet';appendHighlighted(snippet,line.text,tokens);option.append(snippet);
   if(line.links.length===1){const open=document.createElement('button');open.type='button';open.tabIndex=-1;open.className='icon search-link';open.innerHTML=icon('open-in-new');open.title='Open '+siteName(line.links[0])+' in your browser (Shift+Enter)';open.setAttribute('aria-label',open.title);open.onclick=e=>{e.preventDefault();e.stopPropagation();chooseSearch(+option.dataset.index,true);};option.append(open);}
  }
 }
 const empty=$('#search-empty');
 empty.textContent=searchResults.length?'':tokens.length?`No notes match “${query.trim()}”.`:searchIndex.some(b=>b.notes?.length)?'':'No notes yet. Open a notes folder to search it.';
 empty.hidden=!empty.textContent;
 setSearchActive(0,true);
}
function setSearchActive(index,scroll=true){
 searchActive=Math.max(0,Math.min(index,searchOptions.length-1));
 const options=$('#search-results').querySelectorAll('[role=option]');
 options.forEach((o,i)=>o.setAttribute('aria-selected',i===searchActive));
 const current=options[searchActive];
 if(current){$('#search-input').setAttribute('aria-activedescendant',current.id);if(scroll)current.scrollIntoView({block:'nearest'});}
 else $('#search-input').removeAttribute('aria-activedescendant');
}
async function loadSearchIndex(){
 const request=searchLoad=api('search-index');
 const next=await request;
 if(searchLoad!==request)return;
 searchIndex=next;if($('#search-dialog').open)renderSearch();
}
async function openSearch(){
 const dialog=$('#search-dialog');if(dialog.open)return;
 $('#context').hidden=true;searchReturnFocus=document.activeElement;
 $('#search-input').value='';renderSearch();dialog.showModal();$('#search-input').focus();
 // Save first so the current note's latest text is searchable.
 await flush().catch(()=>{});
 await loadSearchIndex();
}
function closeSearch(){const dialog=$('#search-dialog');if(dialog.open)dialog.close();}
$('#search-dialog').addEventListener('close',()=>{searchLoad=null;if(searchReturnFocus?.isConnected)searchReturnFocus.focus();searchReturnFocus=null;});
$('#search-close').onclick=closeSearch;
$('#search-open').onclick=attempt(openSearch);
$('#search-input').addEventListener('input',renderSearch);
$('#search-input').addEventListener('keydown',e=>{
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(searchOptions.length)setSearchActive((searchActive+(e.key==='ArrowDown'?1:-1)+searchOptions.length)%searchOptions.length);}
 else if(e.key==='PageDown'||e.key==='PageUp'){e.preventDefault();setSearchActive(searchActive+(e.key==='PageDown'?8:-8));}
 else if(e.key==='Enter'){e.preventDefault();if(searchOptions.length)chooseSearch(searchActive,e.shiftKey);}
});
// Click outside the panel closes it, like the other dialogs' backdrops.
$('#search-dialog').addEventListener('click',e=>{if(e.target!==$('#search-dialog'))return;const box=$('#search-dialog').getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)closeSearch();});
const chooseSearch=attempt(async(index,openLink)=>{
 const choice=searchOptions[index];if(!choice)return;
 const {result,line}=choice;
 const link=openLink?(line?line.links[0]:null):null;
 if(openLink){if(link)await api('external',link);return;}
 closeSearch();
 if(result.root.toLowerCase()!==state.root.toLowerCase()){
  await flush();await persistSession();
  const next=await api('switch-repository',result.root);await restoreWorkspace(next);
 }
 if(active!==result.path)await openNote(result.path);
 if(line)revealSearchLine(line,tokenize($('#search-input').value));
 else if(mode==='edit')editor.focus();
});
// Brings the matching line into view: selected in Write, briefly marked in Read.
function revealSearchLine(line,tokens){
 const area=$('#writing-area'),lines=editor.value.split('\n');
 if(line.line>=lines.length)return;
 if(mode==='edit'){
  const start=lines.slice(0,line.line).reduce((n,l)=>n+l.length+1,0),end=start+lines[line.line].length;
  editor.focus({preventScroll:true});editor.setSelectionRange(start,end);
  // The editor grows to fit its text, so the page scrolls rather than the textarea.
  const mirror=document.createElement('div'),style=getComputedStyle(editor);
  for(const p of ['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderLeftWidth','borderRightWidth','boxSizing','tabSize'])mirror.style[p]=style[p];
  Object.assign(mirror.style,{position:'absolute',visibility:'hidden',whiteSpace:'pre-wrap',overflowWrap:'break-word',width:editor.clientWidth+'px',top:'0',left:'-9999px'});
  mirror.textContent=editor.value.slice(0,start)+'\u200b';document.body.append(mirror);
  const offset=mirror.scrollHeight;mirror.remove();
  const top=editor.getBoundingClientRect().top-area.getBoundingClientRect().top+area.scrollTop+offset;
  area.scrollTop=Math.max(0,top-area.clientHeight/3);
  scheduleSessionSave();
 }else{
  const wanted=normalize(line.text.replace(/…/g,'')).trim();
  const blocks=[...$('#preview').querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,td,th,blockquote,pre')];
  const hit=blocks.find(b=>normalize(b.textContent).includes(wanted))||blocks.find(b=>tokens.every(t=>normalize(b.textContent).includes(t)));
  if(hit){hit.scrollIntoView({block:'center'});hit.classList.remove('search-hit');void hit.offsetWidth;hit.classList.add('search-hit');setTimeout(()=>hit.classList.remove('search-hit'),2200);}
 }
}
