// Collects the Tauri NSIS installer into release/ under the established name and
// writes electron-builder style latest.yml, which both this app's updater and
// Electron-era installs (1.x) read to find and verify the next version.
const fs=require('node:fs/promises'),path=require('node:path');
const yaml=require('js-yaml');
const {hashFile}=require('./update-trust.cjs');
(async()=>{
 const root=path.join(__dirname,'..'),{version}=require('../package.json');
 const bundle=path.join(root,'src-tauri','target','release','bundle','nsis');
 const built=(await fs.readdir(bundle)).filter(name=>name.endsWith(`_${version}_x64-setup.exe`));
 if(built.length!==1)throw Error(`Expected one ${version} installer in ${bundle}, found ${built.length}.`);
 const release=path.join(root,'release'),file=`Still-Notes-Setup-${version}.exe`,installer=path.join(release,file);
 await fs.rm(release,{recursive:true,force:true});await fs.mkdir(release);
 await fs.copyFile(path.join(bundle,built[0]),installer);
 const sha512=await hashFile(installer),{size}=await fs.stat(installer);
 const info={version,files:[{url:file,sha512,size}],path:file,sha512,releaseDate:new Date().toISOString()};
 await fs.writeFile(path.join(release,'latest.yml'),yaml.dump(info,{lineWidth:-1}));
 console.log(`Prepared ${file} and latest.yml in release/.`);
})().catch(error=>{console.error(error.message);process.exitCode=1;});
