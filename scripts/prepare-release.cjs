// Manual setup includes the exact NSIS package downloaded by Tauri and Electron.
// Only the latter belongs in the signed update feed.
const fs=require('node:fs/promises'),path=require('node:path');
const yaml=require('js-yaml');
const {hashFile}=require('./update-trust.cjs');
const {installer:built,setup,setupName,sha256}=require('./build-setup.cjs');
(async()=>{
 const {version}=require('../package.json');
 const manifest=JSON.parse(await fs.readFile(setup+'.json','utf8'));
 if(await sha256(built)!==manifest.installerHash||await sha256(setup)!==manifest.setupHash)
  throw Error('Windows setup and NSIS packages no longer match. Run npm run build again.');
 const release=path.resolve(process.argv[2]||path.join(__dirname,'..','release'));
 const file=`Still-Notes-Setup-${version}.exe`,installer=path.join(release,file);
 await fs.mkdir(release,{recursive:true});
 await fs.copyFile(built,installer);
 await fs.copyFile(setup,path.join(release,setupName));
 const sha512=await hashFile(installer),{size}=await fs.stat(installer);
 const info={version,files:[{url:file,sha512,size}],path:file,sha512,releaseDate:new Date().toISOString()};
 await fs.writeFile(path.join(release,'latest.yml'),yaml.dump(info,{lineWidth:-1}));
 console.log(`Prepared ${setupName}, ${file} and latest.yml in ${release}.`);
})().catch(error=>{console.error(error.message);process.exitCode=1;});
