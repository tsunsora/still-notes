// Copies the web app into dist/ for Tauri: src/ as is, and only the vendor files
// the pages load under dist/vendor/. Source files import from ../node_modules/,
// so those references are rewritten, and the import map's CSP hash is updated.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const root=path.join(__dirname,'..'),dist=path.join(root,'dist');
const vendor=['marked/lib','dompurify/dist','@material/material-color-utilities'];
const skip=new Set(['update-public-key.pem']);
(async()=>{
 await fs.rm(dist,{recursive:true,force:true});
 await fs.cp(path.join(root,'src'),path.join(dist,'src'),{recursive:true,filter:source=>!skip.has(path.basename(source))});
 for(const dir of vendor)await fs.cp(path.join(root,'node_modules',dir),path.join(dist,'vendor',dir),{recursive:true,filter:source=>!/\.(ts|map|md)$/.test(source)});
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
