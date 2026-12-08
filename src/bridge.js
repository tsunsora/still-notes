// The Tauri bridge: the same window.still API the renderer used under Electron.
// Every request goes through the host's single `call` command and resolves to
// {ok, value} or {ok:false, error}.
(()=>{
 const {core,event}=window.__TAURI__;
 const call=(name,args)=>core.invoke('call',{name,args}).catch(error=>({ok:false,error:String(error?.message||error)}));
 const names=['init','choose','switch-repository','remove-repository','read','write','create','rename','move','place','set-icon','set-pins','preferences','trash','reveal','external','window','window-state','ready-close','update-state','check-updates','resume-updates','install-update','search-index'];
 const still=Object.fromEntries(names.map(name=>[name,(...args)=>call(name,args)]));
 const LIMIT=8*1024*1024;
 const base64=file=>new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).slice(String(reader.result).indexOf(',')+1));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
 // Dropped files arrive as File objects; the host receives their names and bytes.
 still.import=async(files,parent)=>{
  if(!Array.isArray(files)||files.length>100)return {ok:false,error:'Drop up to 100 Markdown files at a time.'};
  try{return await call('import',[await Promise.all(files.map(async file=>({name:file.name,data:file.size>LIMIT?'':await base64(file)}))),parent]);}
  catch{return {ok:false,error:'Could not read the dropped files.'};}
 };
 Object.defineProperty(window,'still',{value:Object.freeze(still)});
 const on=(name,cb)=>{event.listen(name,message=>cb(message.payload));};
 Object.defineProperty(window,'stillEvents',{value:Object.freeze({beforeClose:cb=>on('before-close',()=>cb()),windowState:cb=>on('window-state',cb),updateState:cb=>on('update-state',cb),accentColor:cb=>on('accent-color',cb)})});
 Object.defineProperty(window,'fileDrop',{value:Object.freeze({paths:files=>Array.from(files)})});
})();
