// Runs the Tauri integration tests one at a time (each opens a real window) and
// exits non-zero if any fails. github-feed.cjs is a live check, run only with STILL_EXE.
const {spawn,spawnSync}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs');
const {exe}=require('./tauri-app.cjs');
const tests=['regressions.cjs','ui.cjs','session.cjs','repositories.cjs','folders.cjs','identity.cjs','update-close.cjs','update-policy.cjs','unsigned-updates.cjs','appearance.cjs','search.cjs','home.cjs','workflows.cjs','layout.cjs','resilience.cjs','reading.cjs',...(process.env.STILL_EXE?['github-feed.cjs']:[])];
// A timeout must never close an unrelated Still Notes window, even when
// STILL_EXE points to a build with the same filename as the installed app.
function run(test){
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,[path.join(__dirname,test)],{stdio:'inherit'});
  const timer=setTimeout(()=>{
   console.error(test+' timed out');
   if(child.pid)spawnSync('taskkill',['/F','/T','/PID',String(child.pid)],{stdio:'ignore',windowsHide:true});
  },10*60*1000);
  child.once('error',error=>{clearTimeout(timer);reject(error);});
  child.once('exit',code=>{clearTimeout(timer);resolve(code===0);});
 });
}
if(!fs.existsSync(exe)){console.error(`Missing ${exe}. Run npm run build:frontend, then cargo build --features test-hooks --manifest-path src-tauri/Cargo.toml.`);process.exit(1);}
(async()=>{
const failed=[];
for(const test of tests){
 const started=Date.now();
 const ok=await run(test);
 if(!ok)failed.push(test);
 console.log(`${ok?'ok  ':'FAIL'} ${test} (${((Date.now()-started)/1000).toFixed(1)} s)`);
}
console.log(failed.length?`${failed.length} of ${tests.length} integration tests failed: ${failed.join(', ')}`:`All ${tests.length} integration tests passed.`);
process.exitCode=failed.length?1:0;
})().catch(error=>{console.error(error);process.exitCode=1;});
