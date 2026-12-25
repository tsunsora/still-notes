import {marked} from '../node_modules/marked/lib/marked.esm.js';
const $=s=>document.querySelector(s);
import {icons,iconCatalog} from './icons.js';
import {resolveNoteLink,resolveNotePath} from './note-links.mjs';
import {wordCount,countTasks,taskEdit,headings,continueList,indentLines,diffLines} from './markdown.mjs';
import {search as searchNotes,tokenize,highlight,normalize,plainLine} from './search.mjs';
import {upcoming,dateOrder,pastOrder} from './dates.mjs';
import {applyTheme,applyCachedTheme,currentAppearance,currentAccent,presets,paletteStyles,scheme,seedColor,isDark} from './theme.js';
applyCachedTheme();
function icon(name){return icons[name]||icons.note;}
document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
let state={root:'',tree:[]}, active='', current='', dirty=false, timer, mode='edit', selectedFolder='', expanded=new Set(), saving=Promise.resolve(), busy=false, toastTimer;
let sessionTimer,sessionReady=false;
// A textarea always reports \n. Remember how the open file is written so that a
// one-word edit doesn't rewrite every line ending or drop its byte order mark.
let fileFormat={mark:'',crlf:false},unreadable=false;
function fromDisk(text){
 const breaks=text.split('\n').length-1,windows=text.split('\r\n').length-1;
 return {format:{mark:text.startsWith('\uFEFF')?'\uFEFF':'',crlf:windows>breaks/2},text:text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')};
}
function toDisk(text){return fileFormat.mark+(fileFormat.crlf?text.replaceAll('\n','\r\n'):text);}
// Open notes show as tabs beside Home; each tab keeps its own scroll and selection.
const HOME=':home',MAX_TABS=12;let tabs=[],tabViews=new Map(),captureTarget='';
const editor=$('#editor');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
// Only one entrance per surface. A faster second action supersedes the first.
const entrances=new Map();
function enter(element,x=0,y=0,duration=170,opacity=.64){
 entrances.get(element)?.cancel();
 if(reduced.matches)return;
 const animation=element.animate([
  {opacity,transform:'translate('+x+'px,'+y+'px)'},
  {opacity:1,transform:'none'}
 ],{duration,easing:'cubic-bezier(.2,.8,.2,1)'});
 entrances.set(element,animation);
 animation.onfinish=animation.oncancel=()=>{
  if(entrances.get(element)===animation)entrances.delete(element);
 };
}
reduced.addEventListener('change',()=>{
 if(reduced.matches)for(const animation of entrances.values())animation.cancel();
});
function toggleSidebar(hide,persist=true){
 const sidebar=$('#sidebar'),toggle=$('#browse-toggle');
 const surface=active?$('.page'):$('.home-page');
 const animate=persist&&!reduced.matches&&surface.getClientRects().length;
 const anchor=active?$('#note-title'):$('#home-title');
 const left=animate?anchor.getBoundingClientRect().left:0;
 if(hide&&(sidebar.contains(document.activeElement)||document.activeElement===grip))toggle.focus();
 $('#app').classList.toggle('sidebar-hidden',hide);
 sidebar.inert=hide;
 toggle.setAttribute('aria-pressed',!hide);
 toggle.title=(hide?'Show':'Hide')+' notes list (Ctrl+\\)';
 toggle.setAttribute('aria-label',(hide?'Show':'Hide')+' notes list');
 if(persist){
  // Set the final column width once so text never rewraps mid-transition.
  if(!hide)enter(sidebar,-12,0,190);
  if(animate){
   entrances.get(surface)?.cancel();
   enter(surface,left-anchor.getBoundingClientRect().left,0,220,1);
  }
  savePreferences({browseOpen:!hide});scheduleSessionSave();
 }
}

async function api(name,...args){const r=await window.still[name](...args);if(!r.ok)throw Error(r.error);return r.value;}
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,9000);}
function attempt(fn){return async(...args)=>{try{await fn(...args);}catch(e){toast(e.shown?'Choose what to do with your unsaved edits first.':e.message);}};}
function flatten(nodes=state.tree){return nodes.flatMap(n=>[n,...(n.children?flatten(n.children):[])]);}
function parentOf(p){return p.includes('\\')?p.slice(0,p.lastIndexOf('\\')):'';}
function displayName(p){return p.split(/[\\/]/).pop().replace(/\.md$/i,'');}
let savedTimer;
function status(text,error=false){
 const el=$('#save-state');
 clearTimeout(savedTimer);
 el.textContent=text;
 el.classList.remove('faded');
 el.classList.toggle('error',error);
 el.classList.toggle('pending',!error&&text!=='Saved'&&text!=='Read only');
 if(text==='Saved'&&!error)savedTimer=setTimeout(()=>el.classList.add('faded'),1800);
}
// Modern WebView2 grows the textarea with its content. Keep the measurement
// fallback for older runtimes, where wrapped lines would otherwise be clipped.
const nativeSizing=CSS.supports('field-sizing','content');
function resize(){
 if(nativeSizing||editor.hidden)return;
 editor.style.height='auto';editor.style.height=Math.max(350,editor.scrollHeight)+'px';
}
let counted=null;
function count(text,caret){
 counted=wordCount(text,counted,caret);
 const n=counted.count;
 $('#word-count').textContent=`${n.toLocaleString()} ${n===1?'word':'words'}`;
}
const sameText=(a,b)=>normalize(a).trim()===normalize(b).trim();
const headingText=el=>el.textContent.trim();
let previewTasks=[];
function renderPreview(){const html=marked.parse(editor.value,{gfm:true,breaks:true});
 const preview=$('#preview'),content=DOMPurify.sanitize(html,{FORBID_TAGS:['style','iframe','form','button'],FORBID_ATTR:['style'],RETURN_DOM_FRAGMENT:true});
 const local=[];
 for(const img of content.querySelectorAll('img')){
  const source=img.getAttribute('src')||'';
  if(/^(https?|data):/i.test(source))continue;
  // Files in the notebook come through the host, which checks where they are.
  img.removeAttribute('src');img.removeAttribute('srcset');
  const path=resolveNotePath(active,source);
  if(path)local.push([img,path]);
 }
 const boxes=[...content.querySelectorAll('input')].filter(input=>{if(input.type==='checkbox')return true;input.remove();return false;});
 // HTML checkboxes have no task behind them. If a note has any, leave them all alone.
 previewTasks=!unreadable&&boxes.length&&countTasks(editor.value,lex)===boxes.length?boxes:[];
 for(const box of boxes){
  box.disabled=!previewTasks.length;
  const item=box.closest('li')?.cloneNode(true);
  item?.querySelectorAll('ul,ol').forEach(list=>list.remove());
  box.setAttribute('aria-label',item?.textContent.trim()||'Task');
 }
 // The note's title is already at the top of the page.
 const first=content.firstElementChild;
 if(first?.matches('h1')&&sameText(first.textContent,displayName(active)))first.hidden=true;
 preview.replaceChildren(content);
 for(const [img,path] of local)loadImage(img,path);
}
const lex=text=>marked.lexer(text,{gfm:true,breaks:true});
const images=new Map();
async function loadImage(img,path){
 if(!images.has(path))images.set(path,api('image',path));
 try{img.src=await images.get(path);}
 catch(error){images.delete(path);img.title=error.message;img.classList.add('missing');if(!img.alt)img.alt=displayName(path);}
}
$('#preview').addEventListener('change',e=>{
 const box=e.target,index=previewTasks.indexOf(box);
 if(index<0)return;
 const edit=busy?null:taskEdit(editor.value,index,lex);
 if(!edit){box.checked=!box.checked;return;}
 editor.setRangeText(edit.mark,edit.at,edit.at+1,'preserve');
 editor.dispatchEvent(new Event('input'));
});

// Headings in the free margin of a wide window. Read uses the rendered headings;
// Write finds them in the source.
let outlineTimer,outlineItems=[];
const outline=$('#outline'),outlineToggle=$('#outline-toggle');
let outlineCollapsed=false;
try{outlineCollapsed=localStorage.getItem('outlineCollapsed')==='true';}catch{}
outlineToggle.onclick=()=>{
 outlineCollapsed=!outlineCollapsed;
 try{localStorage.setItem('outlineCollapsed',String(outlineCollapsed));}catch{}
 renderOutline();
};
function renderOutline(){
 clearTimeout(outlineTimer);
 outlineItems=[];
 if(active&&$('#document').clientWidth>=1060){
  if(mode==='preview')outlineItems=[...$('#preview').querySelectorAll(':scope>:is(h1,h2,h3,h4,h5,h6):not([hidden])')].map(el=>({el,depth:+el.tagName[1],text:headingText(el),open:()=>el.scrollIntoView({block:'start',behavior:reduced.matches?'auto':'smooth'})}));
  // Beyond this size, parsing on every pause in typing would be felt.
  else if(editor.value.length<300000)outlineItems=headings(editor.value,lex).filter((h,i)=>i||!sameText(h.text,displayName(active))).map(h=>({...h,open:()=>revealSearchLine(h,[])}));
 }
 outlineToggle.hidden=outlineItems.length<2;
 outlineToggle.title=outlineCollapsed?'Show outline':'Hide outline';
 outlineToggle.setAttribute('aria-label',outlineToggle.title);
 outlineToggle.setAttribute('aria-expanded',String(!outlineCollapsed));
 outline.hidden=outlineToggle.hidden||outlineCollapsed;
 if(outline.hidden){outline.replaceChildren();return;}
 const top=Math.min(...outlineItems.map(h=>h.depth));
 outline.replaceChildren(...outlineItems.map(h=>{
  const button=document.createElement('button');
  button.type='button';button.textContent=button.title=h.text||'Untitled';button.dataset.depth=Math.min(2,h.depth-top);
  button.onclick=h.open;
  return button;
 }));
 markHeading();
}
function markHeading(){
 if(outline.hidden)return;
 const edge=$('#writing-area').getBoundingClientRect().top+90;
 let current=mode==='preview'?0:-1;
 if(mode==='preview')outlineItems.forEach((h,i)=>{if(h.el.getBoundingClientRect().top<=edge)current=i;});
 [...outline.children].forEach((button,i)=>{if(i===current)button.setAttribute('aria-current','true');else button.removeAttribute('aria-current');});
}
let markQueued=false;
$('#writing-area').addEventListener('scroll',()=>{
 if(markQueued||mode!=='preview')return;
 markQueued=true;requestAnimationFrame(()=>{markQueued=false;markHeading();});
},{passive:true});
let outlineWide=false;
new ResizeObserver(([entry])=>{const wide=entry.contentRect.width>=1060;if(wide!==outlineWide){outlineWide=wide;renderOutline();}}).observe($('#document'));

function editorLineBottom(index){
 // The editor grows to fit its text, so the page scrolls rather than the textarea.
 const mirror=document.createElement('div'),style=getComputedStyle(editor);
 for(const p of ['fontFamily','fontSize','fontWeight','lineHeight','letterSpacing','paddingTop','paddingRight','paddingBottom','paddingLeft','borderTopWidth','borderLeftWidth','borderRightWidth','boxSizing','tabSize'])mirror.style[p]=style[p];
 Object.assign(mirror.style,{position:'absolute',visibility:'hidden',whiteSpace:'pre-wrap',overflowWrap:'break-word',width:editor.clientWidth+'px',top:'0',left:'-9999px'});
 mirror.textContent=editor.value.slice(0,index)+'\u200b';document.body.append(mirror);
 const offset=mirror.scrollHeight;mirror.remove();return offset;
}
// A save that another program got in the way of stays on screen until it's settled.
function showConflict(error){
 const changed=/changed in another app/.test(error.message);
 if(!changed&&!/no longer exists/.test(error.message))return false;
 const text=changed?'This note changed in another app. Your edits aren’t saved.':'This note was moved or deleted outside Still Notes. Your edits aren’t saved.';
 const bar=$('#conflict'),message=bar.querySelector('p');
 if(message.textContent!==text)message.textContent=text;
 $('#conflict-compare').hidden=$('#conflict-theirs').hidden=!changed;
 if(bar.hidden){
  const area=$('#writing-area'),bottom=area.getBoundingClientRect().bottom;
  bar.hidden=false;
  // Only scroll if the new bottom edge would cover the focused line.
  if(document.activeElement===editor){
   const index=editor.selectionDirection==='backward'?editor.selectionStart:editor.selectionEnd;
   const caret=editor.getBoundingClientRect().top+editorLineBottom(index);
   const edge=area.getBoundingClientRect().bottom;
   // WebView2 may leave the bottom of a visible line just outside the viewport.
   // Leave a deliberately scrolled-away caret alone.
   const lineHeight=parseFloat(getComputedStyle(editor).lineHeight);
   if(caret>edge&&caret-lineHeight<bottom)area.scrollTop+=caret-edge+6;
  }
 }
 return true;
}
function hideConflict(){$('#conflict').hidden=true;$('#conflict p').textContent='';}
async function compare(){
 const mine=editor.value,theirs=fromDisk(await api('peek',active)).text;
 const diff=diffLines(mine,theirs),list=$('#compare-lines');
 const counts={mine:0,theirs:0,same:0};for(const line of diff)counts[line.kind]++;
 const lines=n=>n+(n===1?' line':' lines');
 $('#compare-summary').textContent=counts.mine+counts.theirs?`${lines(counts.mine)} only in yours, ${lines(counts.theirs)} only in theirs.`:'Both versions have the same text.';
 // Show each change with three lines around it.
 const near=new Set();diff.forEach((line,i)=>{if(line.kind!=='same')for(let k=i-3;k<=i+3;k++)near.add(k);});
 const rows=[];let skipped=false;
 const add=(kind,label,text)=>{const row=document.createElement('div'),tag=document.createElement('span'),body=document.createElement('span');row.className='compare-'+kind;tag.textContent=label;body.textContent=text||' ';row.append(tag,body);rows.push(row);};
 for(const [i,line] of diff.entries()){
  if(!near.has(i)){skipped=true;continue;}
  if(skipped)add('gap','','⋯');
  skipped=false;
  add(line.kind,{mine:'Yours',theirs:'Theirs',same:''}[line.kind],line.text);
  if(rows.length>=2000){add('gap','','The rest is not shown.');break;}
 }
 list.replaceChildren(...rows);$('#compare-dialog').showModal();list.scrollTop=0;
}
function showMode(next){const changed=mode!==next;mode=next;if(changed)savePreferences({mode});$('#editor').hidden=next!=='edit';$('#preview').hidden=next!=='preview';$('#format-bar').hidden=next!=='edit';$('#edit-mode').classList.toggle('selected',next==='edit');$('#preview-mode').classList.toggle('selected',next==='preview');$('#edit-mode').setAttribute('aria-pressed',next==='edit');$('#preview-mode').setAttribute('aria-pressed',next==='preview');if(next==='preview')renderPreview();else resize();renderOutline();}
// Reuse sidebar rows while navigating. File and icon changes replace the
// corresponding objects and rebuild the tree.
const treeRows=new Map(),branches=new WeakMap();
let treeStop=null;
function setTreeStop(button){
 if(treeStop===button)return;
 if(treeStop)treeStop.tabIndex=-1;
 treeStop=button;
 if(button)button.tabIndex=0;
}
$('#tree').addEventListener('focusin',e=>{
 const row=e.target.closest('.tree-row');
 if(row)setTreeStop(row.querySelector('.tree-open'));
});
function releaseBranch(group){
 if(!group.inert||!group.isConnected)return;
 for(const child of group.querySelectorAll('.tree-row'))treeRows.delete(child.dataset.path);
 group.firstElementChild.replaceChildren();
}
let renderedTree,renderedIcons,shownNote='',shownFolder='';
function setFolderOpen(path,open){
 if(open)expanded.add(path);else expanded.delete(path);
 const row=treeRows.get(path);
 if(!row||row.dataset.type!=='folder')return;
 row.classList.toggle('folder-expanded',open);
 row.querySelector('.tree-open').setAttribute('aria-expanded',open);
 const group=row.nextElementSibling;
 if(open&&!group.firstElementChild.childElementCount)branches.get(group)();
 if(!open&&treeStop&&group.contains(treeStop))setTreeStop(row.querySelector('.tree-open'));
 group.classList.toggle('is-open',open);group.inert=!open;
 if(!open&&group.firstElementChild.childElementCount){
  // Keep children until disclosure settles, including rapid reversals.
  const closing=group.getAnimations().find(a=>a.transitionProperty==='grid-template-rows');
  if(closing)closing.finished.then(()=>releaseBranch(group),()=>releaseBranch(group));
  else releaseBranch(group);
 }
}
function syncTreeSelection(){
 const previous=treeRows.get(shownNote),next=treeRows.get(active);
 previous?.classList.remove('active');
 previous?.querySelector('.tree-open').removeAttribute('aria-current');
 next?.classList.add('active');
 next?.querySelector('.tree-open').setAttribute('aria-current','page');
 treeRows.get(shownFolder)?.classList.remove('folder-selected');
 treeRows.get(selectedFolder)?.classList.add('folder-selected');
 $('#folder-label').classList.toggle('selected',!selectedFolder);
 shownNote=active;shownFolder=selectedFolder;
}
function renderTree(){
 if(renderedTree===state.tree&&renderedIcons===state.icons)return syncTreeSelection();
 const tree=$('#tree'),scroll=tree.scrollTop;
 setTreeStop(null);tree.replaceChildren();treeRows.clear();
 function add(nodes,depth=0,container=tree){for(const n of nodes){
  const row=document.createElement('div');row.className='tree-row';
  row.dataset.path=n.path;row.dataset.type=n.type;row.style.paddingLeft='min('+(depth*20)+'px, 32%)';row.draggable=true;
  treeRows.set(n.path,row);
  const btn=document.createElement('button');btn.className='tree-open';btn.title=n.path;btn.tabIndex=-1;
  if(n.path===active){row.classList.add('active');btn.setAttribute('aria-current','page');}
  if(n.path===selectedFolder)row.classList.add('folder-selected');
  btn.onkeydown=e=>{
   if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10'))showMenu(e,n);
  };
  const glyph=document.createElement('span');glyph.className='item-icon';
  if(n.type==='folder'){
   const chevron=document.createElement('span');chevron.className='folder-chevron';chevron.innerHTML=icon('right');btn.append(chevron);
   glyph.classList.add('folder-glyph');
   glyph.innerHTML='<span class="folder-closed-icon">'+icon('folder')+'</span><span class="folder-open-icon">'+icon('folder-open')+'</span>';
  }else glyph.innerHTML=icon(state.icons?.[n.path]||'note');
  const label=document.createElement('span');label.className='label';label.textContent=n.name;btn.append(glyph,label);
  btn.onclick=attempt(async()=>{
   if(n.type==='note'){
    if(active===n.path)return focusDocument();
    return openNote(n.path);
   }
   selectedFolder=n.path;setFolderOpen(n.path,!expanded.has(n.path));
   syncTreeSelection();scheduleSessionSave();
  });
  row.append(btn);
  const more=document.createElement('button');more.className='icon more';more.tabIndex=-1;more.innerHTML=icon('more');more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-label','Options for '+n.name);more.onclick=e=>showMenu(e,n);row.append(more);row.oncontextmenu=e=>{e.preventDefault();showMenu(e,n);};
  row.ondragstart=e=>{draggedPath=n.path;e.dataTransfer.setData('application/x-still-path',n.path);e.dataTransfer.effectAllowed='move';row.classList.add('dragging');};
  row.ondragend=()=>{draggedPath='';clearDropIndicators();row.classList.remove('dragging');};
  row.ondragover=e=>{if(!acceptsDrop(e))return;e.preventDefault();e.stopPropagation();clearDropIndicators();const position=dropPosition(e,row,n);row.classList.add('drop-'+position);e.dataTransfer.dropEffect=draggedPath?'move':'copy';};
  row.ondragleave=e=>{if(!row.contains(e.relatedTarget))row.classList.remove('drop-before','drop-after','drop-into');};
  row.ondrop=attempt(async e=>{e.preventDefault();e.stopPropagation();const position=dropPosition(e,row,n);clearDropIndicators();await handleDrop(e,position==='into'?n.path:parentOf(n.path),position==='into'?'':n.path,position==='before'?'before':'after');});
  container.append(row);if(n.type==='folder'){
   const group=document.createElement('div');group.className='folder-children';
   const inner=document.createElement('div');inner.className='folder-children-inner';group.append(inner);container.append(group);
   branches.set(group,()=>add(n.children||[],depth+1,inner));
   setFolderOpen(n.path,expanded.has(n.path));
  }
 }}
 add(state.tree);
 setTreeStop(treeRows.get(active)?.querySelector('.tree-open')||tree.querySelector('.tree-open'));
 renderedTree=state.tree;renderedIcons=state.icons;syncTreeSelection();
 $('#refresh').disabled=!state.root;
 $('#folder-label').textContent='Notes';$('#folder-label').title='Click or drop here to use the top level';
 $('#workspace-name').textContent=state.name||'Open notebook';$('#open-folder').title=state.root||'Open notebook';
 tree.scrollTop=scroll;
}
// Use the visible rows in document order. A collapsed branch is inert even
// during its closing animation, so a fast second keystroke skips it.
$('#tree').addEventListener('keydown',e=>{
 if(!e.target.matches('.tree-open')||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
 if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
 e.preventDefault();
 const row=e.target.closest('.tree-row'),path=row.dataset.path;
 const folder=row.dataset.type==='folder',open=expanded.has(path);
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
  const right=e.key==='ArrowRight';
  if(folder&&open!==right){
   setFolderOpen(path,right);scheduleSessionSave();
  }else{
   const target=right
    ?folder&&row.nextElementSibling.querySelector('.tree-open')
    :treeRows.get(parentOf(path))?.querySelector('.tree-open');
   if(target)target.focus();
  }
  return;
 }
 const buttons=[...e.currentTarget.querySelectorAll('.tree-row:not([inert] .tree-row)')];
 const index=buttons.indexOf(row);
 const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:index+(e.key==='ArrowDown'?1:-1);
 buttons[next]?.querySelector('.tree-open').focus();
});
function focusDocument(){(mode==='edit'?editor:$('#writing-area')).focus({preventScroll:true});}
async function flush(){
 // Finish the whole Inbox read/append/write before switching the host's notebook or closing.
 if(captureWrite)await captureWrite;
 clearTimeout(timer);const task=saving.catch(()=>{}).then(async()=>{while(dirty&&active){const file=active,content=editor.value;status('Saving…');try{await api('write',file,toDisk(content));current=content;dirty=editor.value!==content;hideConflict();status(dirty?'Unsaved':'Saved');}catch(e){status('Not saved',true);e.shown=showConflict(e);throw e;}}});saving=task;return task;}
// Rename and move wait for a running save, and a save requested meanwhile waits
// for them, so text typed during the change is written to the note's new path.
async function relocate(old,change){
 const task=saving.catch(()=>{}).then(async()=>{
  const next=await change();
  if(active===old)active=next;
  else if(active.startsWith(old+'\\'))active=next+active.slice(old.length);
  remapTreeState(old,next);
  return next;
 });
 saving=task;
 const next=await task;
 await refresh();
 if(active){showLocation();if(mode==='preview')renderPreview();renderOutline();if(dirty)await flush();}
 else await renderHome();
 return next;
}
function showLocation(){
 $('#note-title').value=displayName(active);
 // Keep the containing folder visible when the full path won't fit.
 const path=[state.name,...parentOf(active).split('\\')].filter(Boolean);
 const folder=document.createElement('span'),crumb=$('#breadcrumb');
 folder.textContent=path.pop()||'';
 crumb.replaceChildren(folder);
 if(path.length){
  const ancestors=document.createElement('span');
  ancestors.textContent=path.join('  /  ');
  crumb.prepend(ancestors);
 }
 crumb.title=active;
 $('.note-location').classList.toggle('at-root',!parentOf(active));
}
async function openNote(rel,{reveal=true,preserveView=false,discard=false}={}){
 if(busy)return;
 busy=true;editor.readOnly=true;$('#note-title').readOnly=true;
 const saved=preserveView?captureNoteView():tabViews.get(rel);
 try{
  if(discard&&active===rel){
   clearTimeout(timer);
   await saving.catch(()=>{});
  }else await flush();
  // Keep the old document and its dirty flag intact until the read succeeds.
  const {format,text:content}=fromDisk(await api('read',rel));
  if(active&&active!==rel)tabViews.set(active,captureNoteView());
  addTab(rel);
  const direction=Math.sign(tabs.indexOf(rel)-tabs.indexOf(active));
  if(!$('#home').hidden)homeScroll=$('#home').scrollTop;
  active=rel;current=content;editor.value=content;dirty=false;
  hideConflict();images.clear();
  // The host replaces bytes it can't decode. Saving those would destroy the originals.
  fileFormat=format;unreadable=content.includes('\uFFFD');
  if(unreadable&&!preserveView)toast('This note isn’t saved as UTF-8, so some characters can’t be shown. It’s open read-only to protect the file. Save it as UTF-8 in another editor to edit it here.');
  if(reveal){
   selectedFolder=parentOf(rel);
   const ancestors=[];
   for(let p=selectedFolder;p;p=parentOf(p))ancestors.unshift(p);
   for(const p of ancestors)if(!expanded.has(p))setFolderOpen(p,true);
  }
  $('#welcome').hidden=true;$('#home').hidden=true;$('#note-header').hidden=false;
  $('#document').hidden=false;$('#note-controls').hidden=false;showLocation();
  status(unreadable?'Read only':'Saved');count(editor.value);showMode(mode);renderTree();renderTabs();
  if(saved)restoreNoteView(saved);
  else{editor.setSelectionRange(0,0);$('#writing-area').scrollTop=0;}
  if(direction&&!preserveView)enter($('.page'),direction*9);
  if(document.activeElement===document.body&&sessionReady&&!preserveView)focusDocument();
  scheduleSessionSave();
 }finally{
  busy=false;editor.readOnly=unreadable;$('#note-title').readOnly=false;
 }
}
function resetNote(){counted=null;hideConflict();active='';unreadable=false;current='';dirty=false;editor.value='';$('#document').hidden=true;$('#note-header').hidden=true;$('#note-controls').hidden=true;$('#breadcrumb').textContent='';}
// New tabs open beside the current one; past the limit the oldest other tab closes.
function addTab(rel){if(tabs.includes(rel))return;const at=active?tabs.indexOf(active)+1:tabs.length;tabs.splice(at||tabs.length,0,rel);while(tabs.length>MAX_TABS){const drop=tabs.find(p=>p!==rel&&p!==active);tabs.splice(tabs.indexOf(drop),1);tabViews.delete(drop);}}
function makeTab(path){
 const tab=document.createElement('div');tab.className='tab note-tab';tab.dataset.path=path;tab.setAttribute('role','presentation');
 const open=document.createElement('button');open.type='button';open.className='tab-open';open.setAttribute('role','tab');open.title=path.replace(/\.md$/i,'').replaceAll('\\',' / ');
 const glyph=document.createElement('span');glyph.className='tab-icon';
 const label=document.createElement('span');label.className='tab-label';label.textContent=displayName(path);open.append(glyph,label);
 open.onclick=attempt(()=>path===active?null:openNote(path,{reveal:false}));
 const close=document.createElement('button');close.type='button';close.className='tab-close';close.tabIndex=-1;close.innerHTML=icon('x');close.title='Close tab (Ctrl+W)';close.setAttribute('aria-label','Close '+displayName(path));
 close.onclick=attempt(e=>{e.stopPropagation();return closeTab(path);});
 tab.onauxclick=e=>{if(e.button===1){e.preventDefault();attempt(closeTab)(path);}};
 tab.onmousedown=e=>{if(e.button===1)e.preventDefault();};
 tab.oncontextmenu=e=>showMenu(e,{path,name:displayName(path),type:'note'});
 tab.append(open,close);
 return tab;
}
function renderTabs(){
 const list=$('#open-tabs'),home=$('#home-tab');
 $('#tab-new').hidden=!active;
 if(active)pinState($('#note-pin'),active);
 home.hidden=!state.root;home.tabIndex=active?-1:0;
 home.classList.toggle('selected',!active);home.setAttribute('aria-selected',!active);
 const existing=new Map([...list.children].map(t=>[t.dataset.path,t]));
 for(const [path,tab] of existing)if(!tabs.includes(path))tab.remove();
 // Keep focus and the position of the strip across selection changes.
 tabs.forEach((path,index)=>{
  const tab=existing.get(path)||makeTab(path),selected=path===active;
  if(list.children[index]!==tab)list.insertBefore(tab,list.children[index]||null);
  const open=tab.querySelector('.tab-open'),glyph=tab.querySelector('.tab-icon');
  const name=state.icons?.[path]||'note';
  if(glyph.dataset.name!==name){glyph.innerHTML=icon(name);glyph.dataset.name=name;}
  tab.classList.toggle('selected',selected);
  open.tabIndex=selected?0:-1;open.setAttribute('aria-selected',selected);
 });
 fitTabs();
}
// The overflow menu keeps every tab reachable when the title bar fills up.
const strip=$('#open-tabs'),overflow=$('#tab-overflow');
function fitTabs(){
 const style=getComputedStyle(strip),gap=parseFloat(style.columnGap);
 const padding=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight);
 const min=parseFloat(style.getPropertyValue('--tab-min'));
 const capacity=width=>Math.max(1,Math.floor((width-padding+gap)/(min+gap)));
 // Test the space without the menu first so showing it cannot cause a resize loop.
 const reserved=overflow.hidden?0:overflow.offsetWidth+parseFloat(getComputedStyle($('#titlebar')).columnGap);
 const paged=tabs.length>capacity(strip.clientWidth+reserved);
 overflow.hidden=!paged;
 strip.classList.toggle('paged',paged);
 if(!paged)return;
 const columns=capacity(strip.clientWidth);
 strip.style.setProperty('--columns',columns);
 const step=(strip.clientWidth-padding+gap)/columns;
 const first=Math.round(strip.scrollLeft/step);
 const selected=Math.max(0,tabs.indexOf(active));
 strip.scrollLeft=Math.max(selected-columns+1,Math.min(first,selected))*step;
}
new ResizeObserver(()=>requestAnimationFrame(fitTabs)).observe(strip);
strip.addEventListener('wheel',event=>{
 if(event.ctrlKey||event.deltaX||!event.deltaY||overflow.hidden)return;
 event.preventDefault();
 const step=strip.children[1].offsetLeft-strip.children[0].offsetLeft;
 strip.scrollLeft+=Math.sign(event.deltaY)*step;
},{passive:false});
$('#tabs').addEventListener('keydown',attempt(async e=>{
 if(e.ctrlKey||e.altKey||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
 e.preventDefault();
 const paths=[HOME,...tabs],i=paths.indexOf(active||HOME);
 const next=e.key==='Home'?HOME:e.key==='End'?paths.at(-1):paths[(i+(e.key==='ArrowLeft'?-1:1)+paths.length)%paths.length];
 if(next!==(active||HOME)){
  if(next===HOME)await showHome();else await openNote(next,{reveal:false});
 }
 $('#tabs [aria-selected=true]')?.focus();
}));
overflow.onclick=e=>{
 const options=[['Home',showHome,'home'],...tabs.map(path=>[
  displayName(path),()=>path===active?null:openNote(path,{reveal:false}),state.icons?.[path]||'note',null,folderLabel(path)
 ])];
 showOptions(e,options);
};
async function closeTab(path){
 const index=tabs.indexOf(path);
 if(busy||index<0)return;
 const hadFocus=document.activeElement.closest('.note-tab')?.dataset.path===path;
 if(path===active){
  const next=tabs[index+1]||tabs[index-1];
  // Only remove the tab once its replacement is ready. A missing neighbor
  // must not leave a visible editor without a file to save to.
  if(next)await openNote(next,{reveal:false});
  else await showHome();
 }
 tabs.splice(index,1);tabViews.delete(path);renderTabs();scheduleSessionSave();
 if(hadFocus)$('#tabs [aria-selected=true]')?.focus();
}
async function cycleTab(step){const all=[HOME,...tabs],at=active?tabs.indexOf(active)+1:0,next=all[(at+step+all.length)%all.length];if(next===HOME)await showHome();else await openNote(next,{reveal:false});}
let homeScroll=0;
async function showHome(){
 if(busy)return;
 busy=true;
 try{
  // Keyboard navigation can hide the title without firing blur first.
  if(document.activeElement===$('#note-title'))await commitTitle();
  await flush();
  if(active)tabViews.set(active,captureNoteView());
  resetNote();
 }finally{busy=false;}
 $('#welcome').hidden=!!state.root;$('#home').hidden=!state.root;renderTabs();renderTree();scheduleSessionSave();
 if(state.root){
  $('#home').scrollTop=homeScroll;
  if(sessionReady)enter($('.home-page'),-9);
  attempt(renderHome)();
 }
}

// Home: what's coming up (dates written in notes), pinned notes, recent changes,
// and a box that adds a line to Inbox or a pinned note.
let homeLoad=null,captureTimer,captureWrite=null;
let homeCache=new Map(),homeDay='',recentNotes=[];
function notePaths(){return new Set(flatten().filter(n=>n.type==='note').map(n=>n.path));}
function folderLabel(path){return parentOf(path).replaceAll('\\',' / ');}
function firstLine(note){
 for(const [raw] of (note.text||'').matchAll(/[^\r\n]+/g)){
  const line=plainLine(raw);
  if(line&&line.toLowerCase()!==note.name.toLowerCase())return line.length>120?line.slice(0,119)+'…':line;
 }
 return '';
}

function pinState(button,path){
 const pinned=state.pins.includes(path);
 button.setAttribute('aria-pressed',pinned);
 button.title=pinned?'Unpin from Home':'Pin to Home';
 button.setAttribute('aria-label',(pinned?'Unpin ':'Pin ')+displayName(path)+(pinned?' from Home':' to Home'));
}
function setSummary(list,expanded){
 const more=list.nextElementSibling;
 if(!more)return;
 more.hidden=list.children.length<=4;
 if(more.hidden)expanded=false;
 more.setAttribute('aria-expanded',String(expanded));
 more.textContent=expanded?'Show less':'Show more';
 more.setAttribute('aria-label',more.textContent+(list.id==='home-pinned'?' pinned notes':' dates'));
 for(const [i,item] of [...list.children].entries())item.hidden=i>=4&&!expanded;
}
for(const more of document.querySelectorAll('.home-more')){
 more.onclick=()=>{
  const list=more.previousElementSibling,expand=more.getAttribute('aria-expanded')!=='true';
  setSummary(list,expand);
  if(expand)list.children[4].querySelector('button').focus();
  else more.scrollIntoView({block:'nearest'});
 };
}
function fillList(selector,rows){
 const list=$(selector);
 list.replaceChildren();
 list.parentElement.hidden=!rows.length;
 for(const row of rows){
  const item=document.createElement('li'),button=document.createElement('button');
  button.type='button';button.className='home-row';
  const custom=state.icons?.[row.path];
  if(!row.date&&(custom||list.id==='home-recent')){
   const glyph=document.createElement('span');glyph.className='home-icon';glyph.innerHTML=icon(custom||'note');button.append(glyph);
  }
  const text=document.createElement('span');text.className='home-row-text';
  const primary=document.createElement('span');primary.className='home-primary';primary.textContent=row.primary;text.append(primary);
  if(row.secondary){
   const secondary=document.createElement('span');secondary.className='home-secondary';secondary.textContent=row.secondary;text.append(secondary);
  }
  button.append(text);
  if(row.date){
   const time=document.createElement('time');
   time.className='home-day'+(row.days===0?' today':'');
   time.textContent=row.label;
   time.dateTime=row.date.toLocaleDateString('sv-SE');
   button.prepend(time);
  }
  button.title=row.title||row.path;button.onclick=attempt(row.open);
  button.oncontextmenu=e=>showMenu(e,{path:row.path,name:displayName(row.path),type:'note'});
  item.append(button);
  if(!row.date){
   const pin=document.createElement('button');pin.className='pin-toggle';pin.type='button';pin.dataset.path=row.path;
   pin.innerHTML=icon('pin');pinState(pin,row.path);
   pin.onclick=attempt(async()=>{
    const hadFocus=pin.matches(':focus-visible');
    await togglePin(row.path);
    if(hadFocus&&!active&&document.activeElement===document.body){
     const samePath=b=>b.dataset.path===row.path;
     const replacement=[...list.querySelectorAll('.pin-toggle')].find(samePath)||[...document.querySelectorAll('.pin-toggle')].find(samePath);
     (replacement||list.querySelector('.pin-toggle')||$('#home-new')).focus();
    }
   });
   item.append(pin);
  }
  list.append(item);
 }
 setSummary(list,list.nextElementSibling?.getAttribute('aria-expanded')==='true');
}
function renderCaptureTargets(notes){
 const select=$('#capture-target');
 const inbox=[...notes].find(p=>p.toLowerCase()==='inbox.md')||'Inbox.md';
 const options=[[inbox,'Inbox'],...(state.pins||[]).filter(p=>p!==inbox&&notes.has(p)).map(p=>[p,displayName(p)])];
 select.replaceChildren(...options.map(([value,label])=>{
  const o=document.createElement('option');o.value=value;
  o.textContent=options.some(([p,n])=>p!==value&&n===label)&&folderLabel(value)?folderLabel(value)+' / '+label:label;
  return o;
 }));
 captureTarget=options.some(o=>o[0]===captureTarget)?captureTarget:inbox;
 select.value=captureTarget;
 const input=$('#capture-input'),onlyInbox=options.length===1;
 $('.capture-target').hidden=onlyInbox;
 input.placeholder=onlyInbox?'Add a line to Inbox…':'Quick note…';
 input.setAttribute('aria-label',onlyInbox?'Add a line to Inbox':'Quick note');
}
// One quiet placeholder for a cold list. Warm refreshes keep the real rows.
function listLoader(list){
 let timer;
 return pending=>{
  clearTimeout(timer);
  list.classList.remove('loading-rows');
  list.setAttribute('aria-busy',pending);
  if(pending&&!list.childElementCount)timer=setTimeout(()=>list.classList.add('loading-rows'),200);
 };
}
const homeLoading=listLoader($('#home-recent'));
window.addEventListener('focus',()=>{
 if(!$('#home').hidden&&!homeLoad&&homeDay!==new Date().toDateString())attempt(renderHome)();
});
async function renderHome(){
 $('#home-title').textContent=state.name||'Home';$('#home-title').title=state.name||'Home';
 const paths=notePaths(),empty=!paths.size;
 $('#home-folder').hidden=!empty;$('#home-browse').hidden=empty;
 $('#first-note').hidden=!empty;$('.home-grid').hidden=empty;
 $('#notes-location').textContent=state.root;$('#notes-location').title=state.root;
 renderCaptureTargets(paths);
 const today=new Date(),day=today.toDateString();
 const previous=homeDay===day?homeCache:new Map();
 const versions=Object.create(null);
 for(const [path,summary] of previous)if(summary.version)versions[path]=summary.version;
 const cold=!empty&&!homeCache.size;
 if(cold)$('#home-recent').parentElement.hidden=false;
 homeLoading(cold);
 const request=homeLoad=api('home-notes',versions);
 let notes;
 try{
  notes=await request;
  if(homeLoad!==request||active)return;
 }finally{
  if(homeLoad===request){homeLoad=null;homeLoading(false);}
 }
 // Limit each list separately so a busy past week never hides today's lines.
 const next=new Map(),dates=[],earlier=[];
 for(const note of notes){
  const summary=note.unchanged?previous.get(note.path):{
   version:note.version,preview:firstLine(note),empty:note.text?.trim()==='',
   dates:upcoming([note],{today,limit:8,separatePast:true})
  };
  next.set(note.path,summary);
  dates.push(...summary.dates.items);
  earlier.push(...summary.dates.earlier);
 }
 homeCache=next;homeDay=day;
 // Keep metadata for six rows plus up to 24 excluded pins, never the bodies.
 recentNotes=notes.sort((a,b)=>b.modified-a.modified).slice(0,30).map(({name,path,modified})=>({name,path,modified}));
 const dateRows=(items,order)=>items.sort(order).slice(0,8).map(item=>({
  date:item.date,days:item.days,label:item.label,primary:item.title,title:item.text,secondary:item.name,path:item.path,
  open:async()=>{await openNote(item.path);revealSearchLine({line:item.line,text:item.text},[]);}
 }));
 fillList('#home-upcoming',dateRows(dates,dateOrder));
 fillList('#home-past',dateRows(earlier,pastOrder));
 renderPins(paths);
}
function renderPins(paths){
 const pins=new Set(state.pins);
 const recent=recentNotes.filter(n=>!pins.has(n.path)).slice(0,6);
 fillList('#home-recent',recent.map(({name,path,modified})=>({
  primary:name,secondary:homeCache.get(path).preview||folderLabel(path)||(homeCache.get(path).empty?'Empty note':'Markdown note'),
  title:path+'\nEdited '+new Date(modified).toLocaleString(),path,open:()=>openNote(path)
 })));
 fillList('#home-pinned',state.pins.filter(p=>paths.has(p)).map(p=>({
  primary:displayName(p),secondary:folderLabel(p),title:homeCache.get(p)?.preview||p,path:p,open:()=>openNote(p)
 })));
}
function captureReady(){
 $('#capture-add').disabled=$('#capture-input').readOnly||!$('#capture-input').value.trim();
}
async function appendCapture(target,text){
 if(!notePaths().has(target)){
  const result=await api('create',parentOf(target),displayName(target),'note');
  state.tree=result.tree;target=result.path;renderTree();
 }
 const content=await api('read',target);
 const end=content.includes('\r\n')?'\r\n':'\n';
 await api('write',target,content+(content&&!content.endsWith('\n')?end:'')+'- '+text+end);
 return target;
}
async function capture(){
 const input=$('#capture-input'),text=input.value.replace(/\s+/g,' ').trim();
 if(!text||captureWrite)return;
 const select=$('#capture-target');
 captureTarget=select.value;input.readOnly=true;select.disabled=true;captureReady();
 try{
  captureWrite=appendCapture(captureTarget,text);
  const target=await captureWrite;
  input.value='';
  const status=$('#capture-status'),link=document.createElement('button');
  link.textContent=displayName(target);link.title='Open '+target;link.onclick=attempt(()=>openNote(target));
  status.replaceChildren('Added to ',link);clearTimeout(captureTimer);
  captureTimer=setTimeout(()=>{
   // Let keyboard users follow the link even after the confirmation expires.
   const clear=()=>{if(link.parentElement===status)status.replaceChildren();};
   if(document.activeElement===link)link.addEventListener('blur',clear,{once:true});
   else clear();
  },5000);
 }finally{
  captureWrite=null;input.readOnly=false;select.disabled=false;captureReady();
  if(!active&&!document.querySelector('dialog[open]'))input.focus();
 }
 // The field is ready for the next line while the notebook index refreshes.
 if(!active)await renderHome();
}
async function togglePin(path){
 // Pins whose notes were deleted elsewhere don't show, so they mustn't fill the list.
 const known=notePaths(),pins=(state.pins||[]).filter(p=>known.has(p)),removing=pins.includes(path);
 if(!removing&&pins.length>=24){toast('Unpin a note before adding another. Home holds up to 24 pins.');return;}
 state.pins=await api('set-pins',removing?pins.filter(p=>p!==path):[...pins,path]);
 if(active){
  pinState($('#note-pin'),active);
  if(active===path)enter($('#note-pin svg'),0,removing?2:-4,150);
 }else if(state.root){
  const paths=notePaths();
  renderCaptureTargets(paths);
  if(!removing&&state.pins.length>4)$('#home-pinned + .home-more').setAttribute('aria-expanded','true');
  renderPins(paths);
  const added=$('#home-pinned li:last-child');
  if(!removing&&added)enter(added,0,-5);
 }
}
async function refresh(){state=await api('init');pruneTreeState();renderTree();renderTabs();scheduleSessionSave();}
async function choose(){await flush();await persistSession();const result=await api('choose');if(result)await restoreWorkspace(result);}
let repositoryBusy=false;
const removal=$('#remove-notebook');
function cancelRemoval(restoreFocus=true){
 if(removal.hidden)return;
 const remove=removal.parentElement.querySelector('.repository-remove');
 removal.hidden=true;
 $('#repository-add').before(removal);
 $('#remove-confirm').onclick=null;
 if(restoreFocus)remove.focus();
}
$('#remove-cancel').onclick=()=>cancelRemoval();
$('#repositories-dialog').addEventListener('close',()=>cancelRemoval(false));
async function repositoryAction(action){
 if(repositoryBusy)return;
 cancelRemoval(false);
 repositoryBusy=true;$('#repositories-error').hidden=true;
 $('#repositories-dialog').querySelectorAll('button').forEach(button=>button.disabled=true);
 try{await action();}
 catch(error){$('#repositories-error').textContent=error.message;$('#repositories-error').hidden=false;}
 finally{repositoryBusy=false;$('#repositories-dialog').querySelectorAll('button').forEach(button=>button.disabled=false);}
}
// A drive opened as a notebook has no folder name, so show the drive itself.
function folderName(folder){return folder.split(/[\\/]/).pop()||folder;}
function renderRepositories(){
 cancelRemoval(false);
 const dialog=$('#repositories-dialog'),list=$('#repositories-list');list.replaceChildren();$('#repositories-error').hidden=true;
 const names=(state.repositories||[]).map(folder=>folderName(folder).toLowerCase());
 for(const [index,folder] of (state.repositories||[]).entries()){
 const row=document.createElement('div');row.className='repository-row';
 const button=document.createElement('button');button.className='repository-option';button.setAttribute('aria-current',folder===state.root?'true':'false');
 const glyph=document.createElement('span');glyph.innerHTML=icon('folder');const text=document.createElement('span');const name=document.createElement('strong');name.textContent=folderName(folder);button.title=folder;text.append(name);if(names.filter(n=>n===name.textContent.toLowerCase()).length>1){const location=document.createElement('small');location.textContent=folder;text.append(location);}button.append(glyph,text);
 button.onclick=()=>repositoryAction(async()=>{await flush();await persistSession();const next=await api('switch-repository',folder);await restoreWorkspace(next);dialog.close();});
 const remove=document.createElement('button');remove.type='button';remove.className='icon repository-remove';remove.innerHTML=icon('x');remove.title='Remove from list';remove.setAttribute('aria-label','Remove '+name.textContent+' from list');
 remove.onclick=()=>{
  cancelRemoval(false);
  $('#repositories-error').hidden=true;
  $('#remove-question').textContent='Remove “'+name.textContent+'” from the list? Your notes stay on disk.';
  row.append(removal);
  removal.hidden=false;
  $('#remove-cancel').focus();
  $('#remove-confirm').onclick=async()=>{
   let removed=false;
   await repositoryAction(async()=>{
    if(folder===state.root){await flush();await persistSession();}
    const result=await api('remove-repository',folder);
    state.repositories=result.repositories;
    captureDrafts.delete(folder);
    if(result.closed)await restoreWorkspace({...state,root:'',name:'',tree:[],last:'',icons:{},pins:[],session:null,mode});
    renderRepositories();
    removed=true;
   });
   if(!removed){remove.focus();return;}
   const options=list.querySelectorAll('.repository-option');
   (options[Math.min(index,options.length-1)]||$('#repository-add')).focus();
  };
 };
 row.append(button,remove);list.append(row);
 }
 if(!list.children.length){const empty=document.createElement('p');empty.className='repositories-empty';empty.textContent='No saved notebooks';list.append(empty);}
}
function showRepositories(){renderRepositories();$('#repositories-dialog').showModal();}
$('#repositories-dialog').addEventListener('cancel',event=>{
 if(repositoryBusy||!removal.hidden)event.preventDefault();
 if(!repositoryBusy)cancelRemoval();
});
$('#repositories-close').onclick=()=>$('#repositories-dialog').close();
$('#repository-add').onclick=()=>repositoryAction(async()=>{await choose();$('#repositories-dialog').close();});
function modal({title,description='',prefix='',value='',submit,cancel='Cancel',alternate='',folders=null,confirm=false,onSubmit=null}){return new Promise(resolve=>{
 const d=$('#modal');if(d.open){resolve(null);return;}
 $('#modal-title').textContent=title;$('#modal-description').textContent=description;$('#modal-description').hidden=!description;$('#modal-input').value=value;$('#modal-field').hidden=!!folders||confirm;$('#modal-prefix').textContent=prefix;$('#modal-prefix').hidden=!prefix;$('#modal-select').hidden=!folders;$('#modal-submit').textContent=submit;$('#modal-cancel').textContent=cancel;$('#modal-alternate').textContent=alternate;$('#modal-alternate').hidden=!alternate;$('#modal-alternate').onclick=()=>finish('alternate');$('#modal-submit').classList.toggle('danger',confirm&&/Recycle|Remove|Reload/.test(submit));$('#modal-error').hidden=true;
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
 const result=await modal({title:type==='folder'?'New folder':'New note',submit:type==='folder'?'Create folder':'Create note',prefix:(parent?parent.replaceAll('\\',' / '):state.name)+' /',value:suggested,onSubmit:name=>api('create',parent,name,type)});
 if(result===null)return;state.tree=result.tree;if(parent)expanded.add(parent);
 if(type==='note'){showMode('edit');await openNote(result.path);editor.focus();}
  else{selectedFolder=result.path;expanded.add(result.path);renderTree();scheduleSessionSave();}
}
async function rename(item, provided){await flush();const name=provided??await modal({title:'Rename '+(item.type==='folder'?'folder':'note'),value:item.name,submit:'Rename'});if(name===null)return;await persistSession();await relocate(item.path,()=>api('rename',item.path,name));}
async function move(item){await flush();const folders=['',...flatten().filter(n=>n.type==='folder'&&n.path!==item.path&&!n.path.startsWith(item.path+'\\')).map(n=>n.path)];const parent=await modal({title:'Move '+item.name,submit:'Move',folders});if(parent===null)return;await persistSession();if(parent)expanded.add(parent);await relocate(item.path,()=>api('move',item.path,parent));}
async function trash(item){await flush();const answer=await modal({title:'Move to Recycle Bin?',description:item.type==='folder'?`“${item.name}” and everything inside it will be moved to the Recycle Bin.`:`“${item.name}” will be moved to the Recycle Bin.`,confirm:true,submit:'Move to Recycle Bin'});if(!answer)return;await persistSession();await api('trash',item.path);const inside=p=>p===item.path||p.startsWith(item.path+'\\');const closing=inside(active);tabs=tabs.filter(p=>!inside(p));if(closing){dirty=false;active='';}selectedFolder='';await refresh();if(closing)await showHome();else if(!active&&state.root)await renderHome();}
// Writes the text on screen to a new note beside the original, for when the
// original can no longer be saved. Returns the new note's path.
async function saveCopy(){
 const text=toDisk(editor.value),stem=displayName(active)+' (copy';
 let parent=parentOf(active);
 for(let n=1;;n++){
  let path;
  try{path=(await api('create',parent,stem+(n>1?' '+n:'')+')','note')).path;}
  catch(error){
   if(/already used/.test(error.message)&&n<100)continue;
   // The folder can be gone too. Fall back to the top of the notebook.
   if(!parent)throw error;
   parent='';n=0;continue;
  }
  await api('read',path);await api('write',path,text);
  clearTimeout(timer);dirty=false;
  return path;
 }
}
async function keepCopy(){
 const path=await saveCopy();
 await refresh();await openNote(path);
}
async function reload(item){
 const discard=dirty&&active===item.path;
 if(discard){
  const answer=await modal({title:'Reload from disk?',description:'Unsaved edits in this note will be discarded. Copy anything you want to keep before continuing.',confirm:true,submit:'Reload'});
  if(!answer)return;
 }
 await openNote(item.path,{discard,preserveView:item.path===active});
}
let contextReturnFocus=null;
function hideMenu(restore=false){
 const menu=$('#context');
 if(menu.hidden)return;
 menu.hidden=true;
 if(contextReturnFocus?.hasAttribute('aria-haspopup'))contextReturnFocus.setAttribute('aria-expanded','false');
 if(restore)contextReturnFocus?.focus({preventScroll:true});
 contextReturnFocus=null;
}
function showMenu(e,item=null){
 const parent=item?(item.type==='folder'?item.path:parentOf(item.path)):'';
 const items=[['New note',()=>create('note',parent),'compose'],['New folder',()=>create('folder',parent),'folder-plus']];
 if(item?.type==='note'){
  const pinned=(state.pins||[]).includes(item.path);
  items.push(null,[pinned?'Unpin from Home':'Pin to Home',()=>togglePin(item.path),'pin'],
   ['Reload from disk',()=>reload(item),'refresh'],['Change icon…',()=>chooseIcon(item),'palette']);
  if(dirty&&item.path===active)items.push(['Save as a copy',keepCopy,'compose']);
  if(tabs.includes(item.path))items.push(['Close tab',()=>closeTab(item.path),'x']);
 }
 if(item)items.push(null,['Rename',()=>rename(item),'compose'],['Move to…',()=>move(item),'folder'],
  null,['Move to Recycle Bin',()=>trash(item),'archive','danger']);
 showOptions(e,items);
}
function showOptions(e,items){
 e.preventDefault();e.stopPropagation();
 hideMenu();
 const anchor=e.currentTarget;
 contextReturnFocus=anchor.matches('button')?anchor:anchor.querySelector('.tree-open,.tab-open')||document.activeElement;
 if(contextReturnFocus.hasAttribute('aria-haspopup'))contextReturnFocus.setAttribute('aria-expanded','true');
 const menu=$('#context');menu.replaceChildren();
 menu.classList.toggle('tab-menu',anchor===overflow);
 for(const item of items){
  if(!item){menu.append(document.createElement('hr'));continue;}
  const [label,fn,glyph,kind,folder]=item,button=document.createElement('button');
  button.innerHTML=icon(glyph);
  const text=document.createElement('span');text.textContent=label;button.append(text);
  if(folder){
   const location=document.createElement('small');
   location.textContent=folder;
   text.append(location);
   button.setAttribute('aria-label',folder+' / '+label);
  }
  button.setAttribute('role','menuitem');
  if(kind)button.className=kind;
  button.onclick=attempt(async()=>{hideMenu(true);await fn();});
  menu.append(button);
 }
 menu.hidden=false;
 const bounds=anchor.getBoundingClientRect(),pointer=e.type==='contextmenu'&&e.clientX;
 const x=pointer?e.clientX:bounds.left,y=pointer?e.clientY:bounds.bottom+6;
 const width=menu.offsetWidth,height=menu.offsetHeight;
 const left=Math.max(8,Math.min(x,innerWidth-width-8));
 const above=y+height>innerHeight-8&&(pointer?y:bounds.top)>height+12;
 const top=Math.max(8,Math.min(above?(pointer?y:bounds.top)-height-6:y,innerHeight-height-8));
 menu.style.left=left+'px';menu.style.top=top+'px';
 menu.style.transformOrigin=(x-left>width/2?'right':'left')+(above?' bottom':' top');
 menu.scrollTop=0;menu.querySelector('button').focus({preventScroll:true});
}
$('#context').addEventListener('focusout',e=>{
 if(e.relatedTarget&&!$('#context').contains(e.relatedTarget))hideMenu();
});
window.addEventListener('resize',()=>hideMenu(true));
$('#sidebar').addEventListener('contextmenu',e=>{if(!e.target.closest('.tree-row'))showMenu(e);});
$('#context').addEventListener('keydown',e=>{
 const menu=e.currentTarget;
 // Focus can remain on a menu item briefly after it closes. Leave global
 // shortcuts such as Alt+Home for the document handler in either state.
 if(menu.hidden||e.altKey||e.ctrlKey||e.metaKey)return;
 if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
  e.preventDefault();
  const buttons=[...menu.querySelectorAll('button')],index=buttons.indexOf(document.activeElement);
  const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
  buttons[next].focus();
 }else if(e.key==='Escape'){
  e.preventDefault();hideMenu(true);
 }
});
document.addEventListener('click',e=>{if(!$('#context').contains(e.target))hideMenu();});
document.addEventListener('keydown',e=>{if(e.key==='Escape')hideMenu(true);});
editor.addEventListener('input',()=>{const text=editor.value;dirty=text!==current;if(!dirty)hideConflict();status(dirty?'Unsaved':'Saved');count(text,editor.selectionStart);resize();clearTimeout(timer);timer=setTimeout(()=>flush().catch(e=>{if(!e.shown)toast(e.message);}),450);
 if(mode==='edit'){clearTimeout(outlineTimer);outlineTimer=setTimeout(renderOutline,400);}});
// Use the native editing transaction so toolbar and indent edits can be undone.
function replaceSelection(text){
 if(editor.readOnly)return;
 editor.focus({preventScroll:true});
 if(!document.execCommand('insertText',false,text)){
  editor.setRangeText(text,editor.selectionStart,editor.selectionEnd,'end');
  editor.dispatchEvent(new Event('input'));
 }
}
function replaceLines({from,to,text}){
 if(editor.value.slice(from,to)===text)return;
 editor.setSelectionRange(from,to);
 if(text)replaceSelection(text);
 else if(!document.execCommand('delete'))replaceSelection('');
}
function format(type){
 if(!active||busy||unreadable)return;
 if(mode!=='edit')showMode('edit');
 const start=editor.selectionStart,end=editor.selectionEnd,value=editor.value,selection=value.slice(start,end);
 const inline={bold:['**','**','bold text'],italic:['_','_','italic text'],link:['[','](https://)','link text'],code:['`','`','code']};
 if(inline[type]){
  const [a,b,fallback]=inline[type];
  if(selection&&value.slice(0,start).endsWith(a)&&value.slice(end).startsWith(b)){
   editor.setSelectionRange(start-a.length,end+b.length);
   replaceSelection(selection);editor.setSelectionRange(start-a.length,end-a.length);
  }else{
   const label=selection||fallback;
   replaceSelection(a+label+b);
   const from=start+a.length;
   if(type==='link'&&selection)editor.setSelectionRange(from+label.length+2,from+label.length+b.length-1);
   else editor.setSelectionRange(from,from+label.length);
  }
  return;
 }
 const prefix={heading:'# ',list:'- ',task:'- [ ] '}[type];
 const from=start===0?0:value.lastIndexOf('\n',start-1)+1;
 const lastBreak=value.indexOf('\n',end-(selection.endsWith('\n')?1:0));
 const to=lastBreak<0?value.length:lastBreak;
 const lines=value.slice(from,to).split('\n');
 const remove=lines.every(line=>line.startsWith(prefix));
 const text=lines.map(line=>remove?line.slice(prefix.length):prefix+line).join('\n');
 editor.setSelectionRange(from,to);
 replaceSelection(text);
 if(selection)editor.setSelectionRange(from,from+text.length);
 else{
  const caret=Math.max(from,start+(remove?-prefix.length:prefix.length));
  editor.setSelectionRange(caret,caret);
 }
}
const tools=[...$('#format-bar').querySelectorAll('button')];
tools.forEach((button,index)=>{
 button.tabIndex=index===0?0:-1;
 button.setAttribute('aria-label',button.title);
 button.onclick=()=>format(button.dataset.format);
 button.onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
  e.preventDefault();
  const next=e.key==='Home'?0:e.key==='End'?tools.length-1:(index+(e.key==='ArrowLeft'?-1:1)+tools.length)%tools.length;
  button.tabIndex=-1;tools[next].tabIndex=0;tools[next].focus();
 };
});
function switchMode(next){
 if(next===mode&&next==='preview')return;
 if(next===mode)return focusDocument();
 const area=$('#writing-area'),outgoing=mode==='edit'?editor:$('#preview');
 const incoming=next==='edit'?editor:$('#preview');
 const top=outgoing.getBoundingClientRect().top;
 const fraction=area.scrollTop/Math.max(1,area.scrollHeight-area.clientHeight);
 entrances.get(outgoing)?.cancel();entrances.get(incoming)?.cancel();
 showMode(next);
 area.scrollTop=fraction*Math.max(0,area.scrollHeight-area.clientHeight);
 // Preserve the text origin near the top. Deep in a document the origin
 // is offscreen, so don't drag the entire note.
 if(top>=area.getBoundingClientRect().top-1){
  const offset=top-incoming.getBoundingClientRect().top;
  enter(incoming,0,offset,190,.85);
 }
 focusDocument();
}
$('#note-title').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#note-title').blur();editor.focus();}if(e.key==='Escape'){$('#note-title').value=displayName(active);editor.focus();}});
async function commitTitle(){
 const title=$('#note-title');
 if(!active||title.readOnly||title.value===displayName(active))return;
 title.readOnly=true;
 try{await rename({path:active,name:displayName(active),type:'note'},title.value);}
 finally{title.value=displayName(active);title.readOnly=false;}
}
$('#note-title').addEventListener('blur',attempt(commitTitle));
const followLink=attempt(async e=>{
 const link=e.target.closest('a');
 if(!link||e.button>1)return;
 e.preventDefault();
 const href=link.getAttribute('href');
 if(!href||href.startsWith('#'))return;
 if(/^https?:\/\//i.test(href))return void await api('external',href);
 const rel=resolveNoteLink(active,href);
 const target=rel&&flatten().find(n=>n.type==='note'&&n.path.toLowerCase()===rel.toLowerCase());
 if(target)await openNote(target.path);
 else toast(rel?`“${displayName(rel)}” isn’t in this notebook.`:'This link doesn’t lead to a note or a web page.');
});
$('#preview').addEventListener('click',followLink);
// A middle click would otherwise open the address in a bare browser window.
$('#preview').addEventListener('auxclick',followLink);
$('#conflict-compare').onclick=attempt(compare);
const loadTheirs=attempt(()=>reload({path:active})),keepMine=attempt(keepCopy);
$('#conflict-theirs').onclick=loadTheirs;$('#conflict-copy').onclick=keepMine;
$('#compare-close').onclick=()=>$('#compare-dialog').close();
$('#compare-theirs').onclick=()=>{$('#compare-dialog').close();loadTheirs();};
$('#compare-copy').onclick=()=>{$('#compare-dialog').close();keepMine();};
$('#home-new').onclick=attempt(()=>create('note'));
$('#tab-new').onclick=attempt(()=>create('note'));
$('#folder-create').onclick=attempt(()=>create('folder'));
$('#home-folder').onclick=attempt(choose);
function focusNotesList(){
 const current=$('#tree .tree-open[aria-current]');
 const target=current&&!current.closest('[inert]')?current:treeStop||$('#new-in-list');
 target.focus();
}
$('#home-browse').onclick=()=>{toggleSidebar(false);focusNotesList();};
$('#note-pin').onclick=attempt(()=>togglePin(active));
$('#capture-input').oninput=captureReady;
$('#open-folder').onclick=showRepositories;$('#home-tab').onclick=attempt(()=>active?showHome():null);$('#browse-toggle').onclick=()=>toggleSidebar(!$('#app').classList.contains('sidebar-hidden'));$('#new-in-list').onclick=attempt(()=>create('note'));$('#capture').onsubmit=e=>{e.preventDefault();attempt(capture)();};$('#capture-target').onchange=()=>{captureTarget=$('#capture-target').value;};$('#welcome-open').onclick=attempt(choose);$('#welcome-new').onclick=attempt(()=>create('note',''));$('#folder-label').onclick=()=>{selectedFolder='';renderTree();scheduleSessionSave();};$('#refresh').onclick=attempt(async()=>{await flush();homeLoading(false);homeLoad=null;homeCache=new Map();recentNotes=[];await persistSession();await refresh();
 if(active&&!dirty&&!notePaths().has(active)){
  const gone=active;
  await showHome();
  tabs=tabs.filter(p=>p!==gone);tabViews.delete(gone);renderTabs();scheduleSessionSave();
  toast(`“${displayName(gone)}” is no longer in this notebook.`);
 }else if(active)await openNote(active,{reveal:false,preserveView:true});else if(state.root)await renderHome();});$('#edit-mode').onclick=()=>switchMode('edit');$('#preview-mode').onclick=()=>switchMode('preview');$('#note-menu').onclick=e=>{if(active)showMenu(e,{path:active,name:displayName(active),type:'note'});};
for(const action of ['minimize','maximize','close'])$('#'+action).onclick=attempt(()=>api('window',action));
let preparingToClose=false;
// Resolves to false when the user would rather keep editing.
async function saveBeforeClose(){
 try{await flush();return true;}
 catch(error){
  if(!active||!dirty)throw error;
  document.body.inert=false;$('#toast').hidden=true;
  // A native close request can arrive while comparing versions or in Settings.
  document.querySelector('dialog[open]:not(#modal)')?.close();
  const answer=await modal({title:`Couldn’t save “${displayName(active)}”`,description:error.message,
   confirm:true,submit:'Save a copy',alternate:'Discard edits',cancel:'Keep editing'});
  if(!answer)return false;
  document.body.inert=true;
  if(answer===true)await saveCopy();
  clearTimeout(timer);dirty=false;
  return true;
 }
}
// Reloading the page would drop unsaved text and drafts. F5 refreshes the notes
// instead, and only selected or editable text keeps the browser's own menu.
document.addEventListener('keydown',e=>{
 const refresh=e.key==='F5';
 if(!refresh&&!(e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='r'))return;
 e.preventDefault();
 if(refresh&&!e.repeat&&!document.querySelector('dialog[open]'))$('#refresh').click();
},true);
document.addEventListener('contextmenu',e=>{
 const selected=e.target.closest('#preview')&&!getSelection().isCollapsed;
 if(!e.target.closest('input,textarea')&&!selected)e.preventDefault();
});
window.addEventListener('beforeunload',e=>{if(dirty)e.preventDefault();});
window.stillEvents.beforeClose(attempt(async()=>{
 if(preparingToClose||installingUpdate)return;
 preparingToClose=true;document.body.inert=true;
 try{
  if(!await saveBeforeClose())return;
  // Session details are not worth trapping the window for.
  await persistSession().catch(()=>{});
  await api('ready-close');
 }
 finally{preparingToClose=false;document.body.inert=false;}
}));
document.addEventListener('keydown',attempt(async e=>{
 if(e.defaultPrevented||e.isComposing||document.querySelector('dialog[open]'))return;
 if(e.key==='F6'&&!e.ctrlKey&&!e.altKey){
  e.preventDefault();hideMenu();
  const inTree=$('#sidebar').contains(document.activeElement);
  if(inTree){
   if(active)focusDocument();
   else ($('#home').hidden?$('#welcome-new'):$('#capture-input')).focus();
  }else{
   if($('#sidebar').inert)toggleSidebar(false);
   focusNotesList();
  }
  return;
 }
 if(e.ctrlKey&&e.key==='Tab'){e.preventDefault();await cycleTab(e.shiftKey?-1:1);return;}
 if(e.altKey&&e.key==='Home'){e.preventDefault();hideMenu();if(active)await showHome();return;}
 if(e.ctrlKey&&!e.shiftKey&&e.key.toLowerCase()==='w'){e.preventDefault();if(active)await closeTab(active);return;}
 if(e.key==='F1'){e.preventDefault();showShortcuts();return;}
 if(e.ctrlKey&&!e.altKey){
  const key=e.key.toLowerCase();
  if(key==='j'&&!e.shiftKey&&state.root){
   e.preventDefault();hideMenu();
   if(active)await showHome();
   if(!active)$('#capture-input').focus();
   return;
  }
  if(key==='k'||key==='p'||(key==='f'&&e.shiftKey)){e.preventDefault();await openSearch();return;}
  if((key==='b'||key==='i')&&e.target===editor&&mode==='edit'&&!e.shiftKey&&!e.metaKey){
   e.preventDefault();format(key==='b'?'bold':'italic');return;
  }
  if(['s','n','e','\\'].includes(key)){
   e.preventDefault();
   if(key==='s')await flush();
   if(key==='n')await create(e.shiftKey?'folder':'note');
   if(key==='e'&&active)switchMode(mode==='edit'?'preview':'edit');
   if(key==='\\')toggleSidebar(!$('#app').classList.contains('sidebar-hidden'));
  }
 }
 if(e.target===editor&&!busy){
  if(e.key==='Escape'){e.preventDefault();$('#edit-mode').focus();}
  const start=editor.selectionStart,end=editor.selectionEnd;
  if(e.key==='Tab'&&!e.ctrlKey){
   e.preventDefault();
   const edit=indentLines(editor.value,start,end,e.shiftKey);
   if(!edit)replaceSelection('  ');
   else{replaceLines(edit);editor.setSelectionRange(edit.start,edit.end);}
  }
  if(e.key==='Enter'&&!e.ctrlKey&&!e.shiftKey&&start===end){
   const edit=continueList(editor.value,start);
   if(edit){e.preventDefault();replaceLines(edit);}
  }
 }
}));
function setShortcutsPage(show){
 $('#settings-heading').hidden=$('.settings-body').hidden=show;
 $('#shortcuts').hidden=!show;
 $('#settings-dialog').setAttribute('aria-labelledby',show?'shortcuts-title':'settings-title');
}
function showShortcuts(){
 const dialog=$('#settings-dialog');
 const fromSettings=dialog.open;
 $('#shortcuts-back').hidden=!fromSettings;
 setShortcutsPage(true);
 if(!fromSettings)dialog.showModal();
 $(fromSettings?'#shortcuts-back':'#shortcuts-close').focus();
}
function backToSettings(){
 setShortcutsPage(false);
 $('#show-shortcuts').focus();
}
$('#show-shortcuts').onclick=showShortcuts;
$('#shortcuts-back').onclick=backToSettings;
$('#settings-dialog').addEventListener('cancel',event=>{
 if(!$('#shortcuts').hidden&&!$('#shortcuts-back').hidden){event.preventDefault();backToSettings();}
});
$('#shortcuts-close').onclick=()=>$('#settings-dialog').close();

// Reflow wrapped lines after the sidebar opens, closes, or is resized.
let pageWidth=0;
if(!nativeSizing)new ResizeObserver(([entry])=>{
 if(entry.contentRect.width!==pageWidth){
  pageWidth=entry.contentRect.width;
  if(pageWidth&&mode==='edit')resize();
 }
}).observe($('.page'));
let preferencesPending=Promise.resolve(),sidebarWidth=280,draggedPath='',dropBusy=false;
function savePreferences(values){preferencesPending=preferencesPending.catch(()=>{}).then(()=>api('preferences',values));preferencesPending.catch(e=>toast(e.message));}
function captureNoteView(){return {path:active,scroll:$('#writing-area').scrollTop,selectionStart:editor.selectionStart,selectionEnd:editor.selectionEnd,selectionDirection:editor.selectionDirection};}
function restoreNoteView(view){const length=editor.value.length;editor.setSelectionRange(Math.min(view.selectionStart||0,length),Math.min(view.selectionEnd||0,length),view.selectionDirection||'none');$('#writing-area').scrollTop=view.scroll||0;}
function captureSession(){return {expanded:[...expanded],selectedFolder,treeScroll:$('#tree').scrollTop,tabs,view:active||HOME,note:captureNoteView(),
 views:tabs.map(p=>p===active?captureNoteView():tabViews.get(p)).filter(Boolean)};}
async function persistSession(){
 clearTimeout(sessionTimer);
 if(sessionReady)savePreferences({mode,sidebarWidth,browseOpen:!$('#app').classList.contains('sidebar-hidden'),workspaceRoot:state.root,session:captureSession()});
 await preferencesPending;
}
function scheduleSessionSave(){if(!sessionReady)return;clearTimeout(sessionTimer);sessionTimer=setTimeout(()=>{persistSession().catch(()=>{});},250);}
function pruneTreeState(){const notes=notePaths();tabs=tabs.filter(p=>notes.has(p)||p===active);for(const p of tabViews.keys())if(!notes.has(p))tabViews.delete(p);const folders=new Set(flatten().filter(n=>n.type==='folder').map(n=>n.path));expanded=new Set([...expanded].filter(p=>folders.has(p)));if(!folders.has(selectedFolder))selectedFolder='';}
function remapTreeState(old,next){const mapped=p=>p===old?next:p.startsWith(old+'\\')?next+p.slice(old.length):p;expanded=new Set([...expanded].map(mapped));selectedFolder=mapped(selectedFolder);tabs=tabs.map(mapped);tabViews=new Map([...tabViews].map(([p,v])=>[mapped(p),v]));captureTarget=mapped(captureTarget);}
const captureDrafts=new Map();
async function restoreWorkspace(next){
 if(state.root!==next.root){
  if(state.root&&next.root&&$('#capture-input').value)captureDrafts.set(state.root,{text:$('#capture-input').value,target:captureTarget});
  const draft=captureDrafts.get(next.root);captureDrafts.delete(next.root);
  $('#capture-input').value=draft?.text||'';captureTarget=draft?.target||'';
  clearTimeout(captureTimer);$('#capture-status').replaceChildren();captureReady();
  homeLoading(false);
  $('#past-week').open=false;
  $('#past-week').hidden=true;
  for(const more of document.querySelectorAll('.home-more')){
   more.setAttribute('aria-expanded','false');
   more.parentElement.hidden=true;
  }
  $('#home-recent').parentElement.hidden=false;
  homeLoad=null;homeScroll=0;homeCache=new Map();recentNotes=[];
  for(const list of document.querySelectorAll('.home-list'))list.replaceChildren();
 }
 clearTimeout(sessionTimer);sessionReady=false;
 try{
  resetNote();tabs=[];tabViews.clear();state=next;mode=state.mode||mode;expanded=new Set(state.session?.expanded||[]);selectedFolder=state.session?.selectedFolder||'';pruneTreeState();renderTree();
  const notes=notePaths(),session=state.session,saved=session?.note;
  for(const view of session?.views||[])if(notes.has(view.path))tabViews.set(view.path,view);
  if(saved?.path&&notes.has(saved.path))tabViews.set(saved.path,saved);
  let open='';
  if(session?.view){
   tabs=session.tabs.filter(p=>notes.has(p));
   if(tabs.includes(session.view))open=session.view;
  }else if(session){
   // Sessions from before tabs existed open on Home with the last note in a tab.
   const last=[saved?.path,state.last].find(p=>p&&notes.has(p));
   if(last)tabs=[last];
  }else{
   open=notes.has(state.last)?state.last:notes.values().next().value;
  }
  if(open){
   try{await openNote(open,{reveal:!session});}
   catch(error){
    // The file can still exist in the tree but be unreadable or over the size limit.
    if(active)throw error;
    await showHome();toast(error.message);
   }
  }else await showHome();
  $('#tree').scrollTop=state.session?.treeScroll||0;
 }finally{sessionReady=true;}
 scheduleSessionSave();
}
for(const target of [$('#tree'),$('#writing-area')])target.addEventListener('scroll',scheduleSessionSave,{passive:true});
for(const event of ['select','keyup','click','input'])editor.addEventListener(event,scheduleSessionSave);
function applySidebarWidth(){
 const max=Math.max(220,Math.min(480,innerWidth-360));
 grip.setAttribute('aria-valuemax',max);
 const width=Math.max(220,Math.min(sidebarWidth,max));document.documentElement.style.setProperty('--sidebar-width',width+'px');$('#sidebar-resize').setAttribute('aria-valuenow',Math.round(width));}
const grip=$('#sidebar-resize');
grip.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();grip.setPointerCapture(e.pointerId);document.body.classList.add('resizing');};
grip.onpointermove=e=>{if(!grip.hasPointerCapture(e.pointerId))return;sidebarWidth=Math.round(Math.max(220,Math.min(480,innerWidth-360,e.clientX)));applySidebarWidth();};
function endResize(e){if(grip.hasPointerCapture(e.pointerId))grip.releasePointerCapture(e.pointerId);document.body.classList.remove('resizing');savePreferences({sidebarWidth});resize();}
grip.onpointerup=endResize;grip.onpointercancel=endResize;
grip.onkeydown=e=>{
 if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
 e.preventDefault();
 const max=Number(grip.getAttribute('aria-valuemax')),width=Number(grip.getAttribute('aria-valuenow'));
 sidebarWidth=e.key==='Home'?220:e.key==='End'?max:Math.max(220,Math.min(max,width+(e.key==='ArrowRight'?16:-16)));
 applySidebarWidth();savePreferences({sidebarWidth});
};
grip.ondblclick=()=>{sidebarWidth=280;applySidebarWidth();savePreferences({sidebarWidth});};
window.addEventListener('resize',applySidebarWidth);
function clearDropIndicators(){document.querySelectorAll('.drop-before,.drop-after,.drop-into').forEach(el=>el.classList.remove('drop-before','drop-after','drop-into'));}
function acceptsDrop(e){return [...e.dataTransfer.types].some(t=>t==='application/x-still-path'||t==='Files');}
function dropPosition(e,row,item){const box=row.getBoundingClientRect(),ratio=(e.clientY-box.top)/box.height;if(!draggedPath&&e.dataTransfer.types.includes('Files'))return item.type==='folder'?'into':'after';if(item.type==='folder'&&ratio>.24&&ratio<.76)return 'into';return ratio<.5?'before':'after';}
async function handleDrop(e,parent,anchor,position){
 const source=e.dataTransfer.getData('application/x-still-path');const imported=source?[]:Array.from(e.dataTransfer.files);
 if(dropBusy)return;dropBusy=true;try{await flush();await persistSession();
 if(source){if(parent)expanded.add(parent);await relocate(source,async()=>(await api('place',source,parent,anchor,position)).path);}
 else if(imported.length){const result=await api('import',imported,parent);state.tree=result.tree;if(parent)expanded.add(parent);renderTree();if(result.paths[0])await openNote(result.paths[0]);}
 }finally{dropBusy=false;draggedPath='';clearDropIndicators();}
}
for(const zone of [$('#tree'),$('#folder-label')]){zone.ondragover=e=>{if(!acceptsDrop(e)||e.target.closest('.tree-row'))return;e.preventDefault();clearDropIndicators();zone.classList.add('drop-into');e.dataTransfer.dropEffect=draggedPath?'move':'copy';};zone.ondragleave=e=>{if(!zone.contains(e.relatedTarget))zone.classList.remove('drop-into');};zone.ondrop=attempt(async e=>{if(e.target.closest('.tree-row'))return;e.preventDefault();e.stopPropagation();clearDropIndicators();await handleDrop(e,'','','after');});}
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});document.addEventListener('drop',e=>{e.preventDefault();});
function chooseIcon(item){
 if(item.type!=='note')return;
 const dialog=$('#icon-dialog'),grid=$('#icon-grid');
 const current=state.icons?.[item.path]||'note';
 grid.replaceChildren();
 for(const id of iconCatalog){
  const button=document.createElement('button');
  button.type='button';button.className='icon-choice';
  button.innerHTML=icon(id);
  button.append(id==='note'?'Default':id.charAt(0).toUpperCase()+id.slice(1));
  button.setAttribute('aria-pressed',id===current);
  button.tabIndex=id===current?0:-1;
  button.onclick=attempt(async()=>{
   if(current===id){dialog.close();return;}
   // The paper icon restores the default. Keep the originating row focused
   // instead of rebuilding the whole tree after changing a single glyph.
   state.icons=await api('set-icon',item.path,id==='note'?null:id);
   const row=treeRows.get(item.path);
   if(row)row.querySelector('.item-icon').innerHTML=icon(id);
   renderedIcons=state.icons;
   renderTabs();dialog.close();
   if(!active)await renderHome();
  });
  grid.append(button);
 }
 dialog.showModal();grid.querySelector('[aria-pressed=true]')?.focus();
}
$('#icon-close').onclick=()=>$('#icon-dialog').close();
$('#icon-grid').addEventListener('keydown',e=>{
 const items=[...e.currentTarget.children],index=items.indexOf(e.target);
 if(index<0)return;
 const columns=getComputedStyle(e.currentTarget).gridTemplateColumns.split(' ').length;
 const next={ArrowRight:index+1,ArrowLeft:index-1,ArrowUp:index-columns,ArrowDown:index+columns,Home:0,End:items.length-1}[e.key];
 if(next===undefined)return;
 e.preventDefault();
 if(!items[next])return;
 e.target.tabIndex=-1;items[next].tabIndex=0;items[next].focus();
});
attempt(async()=>{const initial=await api('init');
 // init shows (and maybe maximizes) the window; ask again, since the change event can beat the listener.
 attempt(async()=>updateWindowControls(await api('window-state')))();applyTheme(initial.appearance,initial.accentColor);sidebarWidth=initial.sidebarWidth||280;applySidebarWidth();toggleSidebar(initial.browseOpen!==true,false);await restoreWorkspace(initial);})();

function updateWindowControls(state){const maximized=state.maximized;const button=$('#maximize');button.title=maximized?'Restore down':'Maximize';button.setAttribute('aria-label',button.title);button.innerHTML=maximized?'<svg class="caption-icon" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 3.5v-2h6.5V8h-2"/><rect x="1.5" y="4" width="6.5" height="6.5"/></svg>':'<svg class="caption-icon" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9"/></svg>';}
window.stillEvents.windowState(updateWindowControls);

// A remembered release needs a fresh signature check before it can be downloaded.
let updateState={status:'idle'},installingUpdate=false,savingUpdatePrefs=false;
function renderUpdate(next){
 updateState=next;
 const button=$('#app-update'),status=installingUpdate?'installing':next.status==='error'&&next.background?'idle':next.status;
 const development=next.reason==='development';
 const versionLabel=`v${next.currentVersion}`,version=`Version ${next.version}`;
 const disabledText=development?'Updates are off in development builds.':next.reason==='mismatch'
  ?'This copy doesn’t match the Windows installation. Open the installed copy or reinstall Still Notes.'
  :'Use the Windows installer to enable in-app updates.';
 const label={
  idle:'Check for updates',checking:'Checking…',current:'Check again',
  known:'Check again',available:'Download',downloading:`${next.percent}%`,ready:'Restart to update',
  installing:'Installing…',error:'Try again',disabled:development?'Unavailable':'Open releases'
 };
 const details={
  idle:'',checking:'',current:'Up to date',
  known:next.failedInstall?`${version} didn’t install. Check again to retry.`:`${version} was found. Check again to verify it.`,
  available:next.message||(next.failedInstall?`${version} didn’t install. Download it again to retry.`:`${version} is available.`),
  downloading:`Downloading version ${next.version}…`,
  ready:next.failedInstall?`${version} didn’t install. Restart to try again.`:next.automatic
   ?`${version} is ready. It will install when you close Still Notes.`:`${version} is ready.`,
  installing:'',error:next.message||'Couldn’t check for updates.',disabled:disabledText
 };
 const action=status==='downloading'?'Downloading update '+next.percent+'%':label[status];
 $('#updates-section').hidden=!next.currentVersion;
 $('#update-version').textContent=`Still Notes ${versionLabel}`;
 $('#update-status').textContent=details[status];
 $('#update-label').textContent=label[status];
 button.dataset.status=status;
 button.hidden=development;
 button.style.setProperty('--progress',(status==='installing'?100:next.percent||0)+'%');
 button.disabled=['checking','downloading','installing'].includes(status)||development||savingUpdatePrefs;
 button.classList.toggle('primary',['available','ready','installing'].includes(status));
 button.setAttribute('aria-label',action);
 button.setAttribute('aria-describedby','update-version update-status');
 button.title=status==='ready'?`Restart to install Still Notes ${next.version}.`:action;
 $('#update-check').hidden=!['available','ready'].includes(status);
 $('#update-check').disabled=savingUpdatePrefs;
 $('#update-preferences').hidden=status==='disabled';
 $('#update-daily-hint').textContent=next.lastChecked
  ?'Last checked '+new Date(next.lastChecked).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
  :'';
 $('#update-daily').parentElement.title=$('#update-daily-hint').textContent;
 for(const key of ['daily','automatic']){
  const input=$('#update-'+key);
  input.checked=!!next[key];input.disabled=savingUpdatePrefs||status==='installing';
 }
 const notice=['known','available','ready'].includes(status);
 $('#settings').classList.toggle('has-update',notice);
 $('#settings').setAttribute('aria-label',notice?(status==='ready'?'Settings with update ready':'Settings with update available'):'Settings');
}
window.stillEvents.updateState(renderUpdate);
async function readUpdateState(){
 // A progress or completion event can arrive while the IPC snapshot is in
 // flight. Each host event replaces the object, so discard a stale reply.
 const before=updateState;
 const snapshot=await api('update-state');
 if(updateState===before)renderUpdate(snapshot);
}
for(const key of ['daily','automatic']){
 $('#update-'+key).onchange=async event=>{
  const enabled=event.target.checked,previous=updateState;
  let failure;
  savingUpdatePrefs=true;
  renderUpdate({...updateState,[key]:enabled});
  try{
   await api('update-preference',key,enabled);
   await readUpdateState();
  }catch(error){
   updateState=previous;failure=error.message;
  }finally{
   savingUpdatePrefs=false;
   renderUpdate(updateState);
   if(failure)$('#update-status').textContent=failure;
  }
 };
}
async function requestUpdate(command){
 const next=await api(command);
 renderUpdate(next);if(next.status==='error'&&!$('#settings-dialog').open)toast(next.message);
}
$('#update-check').onclick=attempt(()=>requestUpdate('check-updates'));
$('#app-update').onclick=attempt(async()=>{
 if(updateState.status==='disabled'){await api('external','https://github.com/tsunsora/still-notes/releases/latest');return;}
 if(updateState.status==='ready'){
  // Close Settings first so save conflicts and install errors surface over the note.
  $('#settings-dialog').close();
  installingUpdate=true;document.body.inert=true;renderUpdate(updateState);
  try{await flush();await persistSession();await api('install-update');}
  finally{installingUpdate=false;document.body.inert=false;renderUpdate(updateState);}
 }else{
  await requestUpdate(updateState.status==='available'?'download-update':'check-updates');
 }
});
attempt(readUpdateState)();
window.addEventListener('online',()=>{api('resume-updates').catch(()=>{});});

// Appearance, after Metrolist: theme mode, pure black, a seed color and a palette style.
// Each swatch previews its own scheme the way Material You pickers do, primary over
// secondary and tertiary, in the palette style that is currently chosen.
function swatch(button,seed,dark,style){
 // Only generate palettes whose inputs changed. Switching among styles, for
 // instance, leaves all eight style previews valid.
 const key=[seed,dark,style].join('/');
 if(button.dataset.scheme===key)return;
 const colors=scheme(seed,dark,{style});
 button.style.setProperty('--seed-primary',colors.primary);
 button.style.setProperty('--seed-secondary',colors.secondaryContainer);
 button.style.setProperty('--seed-tertiary',colors.tertiaryContainer);
 button.dataset.scheme=key;
}
function radio(b,name,on){b.type='button';b.setAttribute('role','radio');b.setAttribute('aria-checked',on);b.tabIndex=on?0:-1;if(name){b.setAttribute('aria-label',name);b.title=name;}}
function renderAppearance(){
 const value=currentAppearance(),dark=isDark(value);
 $('#theme-mode').querySelectorAll('button').forEach(b=>radio(b,'',b.dataset.mode===value.mode));
 const pureBlack=$('#pure-black');pureBlack.checked=value.pureBlack===true;pureBlack.disabled=!dark;
 const grid=$('#seed-grid'),accent=currentAccent();
 const seeds=[...(accent?[{id:'accent',name:'Windows accent',color:accent}]:[]),...presets.map(p=>({...p,color:p.id}))];
 // Keep focused buttons in place, including when Windows changes its accent.
 if(grid.children.length!==seeds.length){
  grid.replaceChildren();
  for(const option of seeds){
   const b=document.createElement('button');b.className='seed';
   b.innerHTML='<span class="seed-swatch" aria-hidden="true"></span>'+icon('checkmark');
   b.onclick=()=>setAppearance({seed:option.id});grid.append(b);
  }
 }
 seeds.forEach((option,index)=>{
  const b=grid.children[index],on=value.seed===option.id;
  radio(b,option.name,on);swatch(b,option.color,dark,value.style);
  if(on)$('#seed-name').textContent=option.name;
 });
 const styles=$('#style-grid');
 if(!styles.children.length){
  for(const option of paletteStyles){
   const b=document.createElement('button');
   b.className='palette-style';b.dataset.style=option.id;
   b.innerHTML='<span class="seed-swatch" aria-hidden="true"></span><span class="palette-style-name"></span>';
   b.lastChild.textContent=option.name;
   b.onclick=()=>setAppearance({style:option.id});styles.append(b);
  }
 }
 paletteStyles.forEach((option,index)=>{
  const b=styles.children[index];
  radio(b,'',value.style===option.id);swatch(b,seedColor(value),dark,option.id);
 });
}
function setAppearance(change){
 const previous=currentAppearance();
 if(Object.keys(change).every(key=>change[key]===previous[key]))return;
 const value=applyTheme(change);savePreferences({appearance:value});renderAppearance();
 const target=change.seed?$('#seed-grid [aria-checked="true"]'):change.style?$('#style-grid [aria-checked="true"]'):change.mode?$('#theme-mode [aria-checked="true"]'):null;target?.focus();
}
function radioKeys(group,columns=1){
 group.addEventListener('keydown',e=>{
  const items=[...group.querySelectorAll('[role=radio]')],index=items.indexOf(e.target);
  if(index<0)return;
  const step={ArrowRight:1,ArrowDown:columns,ArrowLeft:-1,ArrowUp:-columns,Home:-index,End:items.length-index-1}[e.key];
  if(step===undefined)return;
  e.preventDefault();
  items[(index+step+items.length)%items.length].click();
 });
}
$('#theme-mode').querySelectorAll('button').forEach(b=>b.onclick=()=>setAppearance({mode:b.dataset.mode}));
$('#pure-black').onchange=e=>setAppearance({pureBlack:e.target.checked});
radioKeys($('#theme-mode'));radioKeys($('#seed-grid'));radioKeys($('#style-grid'),4);
$('#settings').onclick=()=>{setShortcutsPage(false);renderAppearance();renderUpdate(updateState);$('#settings-dialog').showModal();$('#theme-mode [aria-checked="true"]')?.focus();};
$('#settings-close').onclick=()=>$('#settings-dialog').close();
window.stillEvents.accentColor?.(color=>{applyTheme(undefined,color);if($('#settings-dialog').open)renderAppearance();});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if($('#settings-dialog').open)renderAppearance();});

// Search: Ctrl+K (or Ctrl+P, Ctrl+Shift+F) or the Search button in the title bar. It looks
// through every saved notebook by title, folder and text, including link addresses.
// With an empty query it lists recently changed notes. Enter opens the note at the
// matching line; Shift+Enter opens that line's link in the browser.
let searchIndex=[],searchOptions=[],searchActive=0,searchReturnFocus=null,searchLoad=null;
let searchWorker=null,workerBusy=false,searchRevision=0,searchPending=false,queuedEnter=null;
function stopSearchWorker(){
 searchWorker?.terminate();
 searchWorker=null;workerBusy=false;searchRevision++;queuedEnter=null;
 setSearchPending(false);
}
const searchLoading=listLoader($('#search-results'));
function setSearchPending(pending){
 searchPending=pending;
 const list=$('#search-results');
 list.inert=pending;searchLoading(pending);
 if(pending){
  $('#search-input').removeAttribute('aria-activedescendant');
  $('#search-empty').hidden=true;
  $('#search-empty').textContent='Searching notes…';
 }
}
// Keep at most one query in flight. Intermediate keystrokes need no scan.
function postQuery(){
 if(workerBusy)return;
 workerBusy=true;
 searchWorker.postMessage({id:searchRevision,query:$('#search-input').value});
}
function requestSearch(){
 searchRevision++;
 if(searchLoad)return;
 const query=$('#search-input').value;
 if(!query.trim()||!searchWorker)return renderSearch(searchNotes(searchIndex,query));
 setSearchPending(true);
 postQuery();
}
function startSearch(index){
 searchIndex=index;searchLoad=null;
 // Small notebooks are quick enough to filter inline without worker startup.
 const large=index.reduce((total,b)=>total+b.notes.length,0)>=100||index.reduce((total,b)=>
  total+b.notes.reduce((size,n)=>size+(n.text?.length||0),0),0)>128*1024;
 if(large){
  try{
   const worker=searchWorker=new Worker('./search-worker.mjs',{type:'module'});
   worker.onmessage=({data})=>{
    if(worker!==searchWorker||!$('#search-dialog').open)return;
    workerBusy=false;
    if(data.id===searchRevision)renderSearch(data.results);
    else if(searchPending)postQuery();
   };
   worker.onerror=event=>{
    event.preventDefault();
    if(worker!==searchWorker)return;
    worker.terminate();searchWorker=null;workerBusy=false;
    renderSearch(searchNotes(searchIndex,$('#search-input').value));
   };
   worker.postMessage({notebooks:index});
  }catch{stopSearchWorker();}
 }
 requestSearch();
}
function appendHighlighted(target,text,tokens){for(const part of highlight(text,tokens)){if(part.match){const mark=document.createElement('mark');mark.textContent=part.text;target.append(mark);}else target.append(part.text);}}
function siteName(url){try{return new URL(url).hostname.replace(/^www\./,'');}catch{return url;}}
function renderSearch(searchResults=[]){
 const tokens=tokenize($('#search-input').value),list=$('#search-results');
 setSearchPending(false);
 searchOptions=[];list.replaceChildren();
 const count=searchResults.length;
 $('#search-heading').textContent=tokens.length?(count===40?'Top 40 notes':count+' matching '+(count===1?'note':'notes')):'Recently changed';
 $('#search-heading').hidden=!count;
 const multiple=searchIndex.length>1;
 for(const result of searchResults){
  const add=(option,kind,line=null)=>{option.id='search-option-'+searchOptions.length;option.setAttribute('role','option');option.dataset.index=searchOptions.length;option.className='search-option '+kind;option.setAttribute('aria-selected','false');searchOptions.push({result,line,option});option.onpointermove=e=>{if((e.movementX||e.movementY)&&searchActive!==+option.dataset.index)setSearchActive(+option.dataset.index,false);};option.onclick=e=>{e.preventDefault();chooseSearch(+option.dataset.index,false);};list.append(option);return option;};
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
 empty.textContent=searchLoad?'Searching notes…':searchResults.length?'':tokens.length?'No matching notes.':searchIndex.some(b=>b.notes?.length)?'':'No notes to search.';
 empty.hidden=!empty.textContent;
 setSearchActive(0,true);
 if(queuedEnter!==null&&count)chooseSearch(0,queuedEnter);
 queuedEnter=null;
}
function setSearchActive(index,scroll=true){
 const previous=searchOptions[searchActive]?.option;
 previous?.setAttribute('aria-selected','false');
 searchActive=Math.max(0,Math.min(index,searchOptions.length-1));
 const current=searchOptions[searchActive]?.option;
 current?.setAttribute('aria-selected','true');
 $('#search-link-hint').hidden=searchOptions[searchActive]?.line?.links.length!==1;
 if(current){$('#search-input').setAttribute('aria-activedescendant',current.id);if(scroll)current.scrollIntoView({block:'nearest'});}
 else $('#search-input').removeAttribute('aria-activedescendant');
}
async function openSearch(){
 const dialog=$('#search-dialog');if(dialog.open)return;
 hideMenu(true);stopSearchWorker();searchReturnFocus=document.activeElement;
 const request=searchLoad={};
 searchIndex=[];
 $('#search-input').value='';renderSearch();setSearchPending(true);dialog.showModal();$('#search-input').focus();
 try{
  // Only search persisted text. A failed save must remain visible to the user.
  await flush();
  if(searchLoad!==request||!dialog.open)return;
  const index=await api('search-index');
  if(searchLoad!==request||!dialog.open)return;
  startSearch(index);
 }catch(error){
  if(searchLoad!==request)return;
  searchLoad=null;queuedEnter=null;setSearchPending(false);
  $('#search-empty').textContent=error.message;
  $('#search-empty').hidden=false;
 }
}
function closeSearch(){const dialog=$('#search-dialog');if(dialog.open)dialog.close();}
$('#search-dialog').addEventListener('close',()=>{
 if($('#search-dialog').open)return;
 stopSearchWorker();searchLoad=null;searchIndex=[];searchOptions=[];
 $('#search-results').replaceChildren();
 if(searchReturnFocus?.isConnected)searchReturnFocus.focus();
 searchReturnFocus=null;
});
$('#search-close').onclick=closeSearch;
$('#search-open').onclick=attempt(openSearch);
$('#search-input').addEventListener('input',()=>{queuedEnter=null;requestSearch();});
$('#search-input').addEventListener('keydown',e=>{
 if(e.isComposing)return;
 if(searchPending){
  if(e.key==='Enter'){e.preventDefault();queuedEnter=e.shiftKey;}
  return;
 }
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(searchOptions.length)setSearchActive((searchActive+(e.key==='ArrowDown'?1:-1)+searchOptions.length)%searchOptions.length);}
 else if(e.key==='PageDown'||e.key==='PageUp'){e.preventDefault();setSearchActive(searchActive+(e.key==='PageDown'?8:-8));}
 else if(e.key==='Enter'){e.preventDefault();if(searchOptions.length)chooseSearch(searchActive,e.shiftKey);}
});
// Click outside the panel closes it, like the other dialogs' backdrops.
$('#search-dialog').addEventListener('click',e=>{if(e.target!==$('#search-dialog'))return;const box=$('#search-dialog').getBoundingClientRect();if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)closeSearch();});
const chooseSearch=attempt(async(index,openLink)=>{
 const choice=searchOptions[index];if(!choice)return;
 const {result,line}=choice;
 const link=line?.links.length===1?line.links[0]:null;
 if(openLink){if(link)await api('external',link);return;}
 // Escape restores the opener. Accepting a result transfers focus to the note.
 searchReturnFocus=null;closeSearch();
 if(result.root.toLowerCase()!==state.root.toLowerCase()){
  await flush();await persistSession();
  const next=await api('switch-repository',result.root);await restoreWorkspace(next);
 }
 if(active!==result.path)await openNote(result.path);
 if(line)revealSearchLine(line,tokenize($('#search-input').value));
 if(!line||mode==='preview')focusDocument();
});
// Brings the matching line into view: selected in Write, briefly marked in Read.
function revealSearchLine(line,tokens){
 const area=$('#writing-area'),lines=editor.value.split('\n');
 if(line.line>=lines.length)return;
 if(mode==='edit'){
  const start=lines.slice(0,line.line).reduce((n,l)=>n+l.length+1,0),end=start+lines[line.line].length;
  editor.focus({preventScroll:true});editor.setSelectionRange(start,end);
  const offset=editorLineBottom(start);
  const top=editor.getBoundingClientRect().top-area.getBoundingClientRect().top+area.scrollTop+offset;
  area.scrollTop=Math.max(0,top-area.clientHeight/3);
  scheduleSessionSave();
 }else{
  const wanted=normalize(line.text.replace(/…/g,'')).trim();
  const blocks=[...$('#preview').querySelectorAll(':is(h1,h2,h3,h4,h5,h6,p,li,td,th,blockquote,pre):not([hidden])')];
  const hit=blocks.find(b=>normalize(b.textContent).includes(wanted))||(tokens.length&&blocks.find(b=>tokens.every(t=>normalize(b.textContent).includes(t))));
  if(hit){hit.scrollIntoView({block:'center'});hit.classList.remove('search-hit');void hit.offsetWidth;hit.classList.add('search-hit');setTimeout(()=>hit.classList.remove('search-hit'),2200);}
 }
}
