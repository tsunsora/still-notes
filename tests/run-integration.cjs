// Runs the Tauri integration tests one at a time (each opens a real window) and
// exits non-zero if any fails. github-feed.cjs is a live check, run only with STILL_EXE.
const {spawnSync}=require('node:child_process');
const path=require('node:path'),fs=require('node:fs');
const {exe}=require('./tauri-app.cjs');
const tests=['regressions.cjs','ui.cjs','session.cjs','repositories.cjs','folders.cjs','identity.cjs','update-close.cjs','unsigned-updates.cjs','appearance.cjs','search.cjs','home.cjs',...(process.env.STILL_EXE?['github-feed.cjs']:[])];
// Only test builds: stop leftovers of this executable, never an installed "Still Notes.exe".
const killStray=()=>spawnSync('taskkill',['/F','/T','/IM',path.basename(exe)],{stdio:'ignore'});
if(!fs.existsSync(exe)){console.error(`Missing ${exe}. Run npm run build:frontend, then cargo build --features test-hooks --manifest-path src-tauri/Cargo.toml.`);process.exit(1);}
const failed=[];
for(const test of tests){
 killStray();
 const started=Date.now();
 const result=spawnSync(process.execPath,[path.join(__dirname,test)],{stdio:'inherit',timeout:10*60*1000});
 const ok=result.status===0;if(!ok)failed.push(test);
 console.log(`${ok?'ok  ':'FAIL'} ${test} (${((Date.now()-started)/1000).toFixed(1)} s)${result.error?' '+result.error.message:''}`);
}
killStray();
console.log(failed.length?`${failed.length} of ${tests.length} integration tests failed: ${failed.join(', ')}`:`All ${tests.length} integration tests passed.`);
process.exitCode=failed.length?1:0;
