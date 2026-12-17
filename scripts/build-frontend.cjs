// Copies the web app into dist/ for Tauri: src/ as is, and only the vendor files
// the pages load under dist/vendor/. Source files import from ../node_modules/,
// so those references are rewritten, and the import map's CSP hash is updated.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const root=path.join(__dirname,'..'),dist=path.join(root,'dist');
// Keep the browser entry points and licenses. Copying the full packages also
// shipped alternate module formats and DOMPurify's coverage-instrumented build.
const vendor=[
 'marked/lib/marked.esm.js','marked/LICENSE',
 'dompurify/dist/purify.min.js','dompurify/LICENSE','dompurify/LICENSE-MPL',
 '@material/material-color-utilities',
];
// The webview uses icon.svg. Rust embeds the icon catalog and updater key.
const skip=new Set(['update-public-key.pem','icon-catalog.json','icon.png','icon.ico']);
(async()=>{
 await fs.rm(dist,{recursive:true,force:true});
 await fs.cp(path.join(root,'src'),path.join(dist,'src'),{recursive:true,filter:source=>!skip.has(path.basename(source))});
 const lightLogo='docs/icon-light-mode.svg';
 await fs.cp(path.join(root,lightLogo),path.join(dist,lightLogo));
 for(const entry of vendor)await fs.cp(path.join(root,'node_modules',entry),path.join(dist,'vendor',entry),{recursive:true,filter:source=>!/\.(ts|map|md)$/.test(source)});
 for(const name of await fs.readdir(path.join(dist,'src'))){
  if(!/\.(html|js|mjs)$/.test(name))continue;
  const file=path.join(dist,'src',name);
  let text=(await fs.readFile(file,'utf8')).replaceAll('../node_modules/','../vendor/');
  if(name==='index.html'){
   const map=text.match(/<script type="importmap">([\s\S]*?)<\/script>/);
   if(!map)throw Error('index.html has no import map.');
   const digest=crypto.createHash('sha256').update(map[1]).digest('base64');
   text=text.replace(/'sha256-[A-Za-z0-9+/=]+'/,`'sha256-${digest}'`);
  }
  await fs.writeFile(file,text);
 }
 console.log('Built dist/');
})().catch(error=>{console.error(error);process.exitCode=1;});
