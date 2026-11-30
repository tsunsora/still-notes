// Optional live smoke check: STILL_EXE must point to a build with --features test-hooks.
// Verifies the public feed and release signature, then lets the app check through a
// local relay to GitHub. STILL_FEED_DOWNLOAD_TEST=1 also downloads the real installer;
// nothing is ever installed (the app is killed, and installs are only logged).
const {launch,stopWin32}=require('./tauri-app.cjs');
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const yaml=require('js-yaml');
const {UPDATE_FEED,verifyReleaseTrust}=require('../scripts/update-trust.cjs');
(async()=>{
 assert(process.env.STILL_EXE,'Set STILL_EXE to a Still Notes build made with --features test-hooks.');
 const download=process.env.STILL_FEED_DOWNLOAD_TEST==='1',github=`https://github.com/${UPDATE_FEED.owner}/${UPDATE_FEED.repo}/releases`;
 const latest=await fetch(`${github}/latest/download/latest.yml`,{signal:AbortSignal.timeout(20000)});
 assert(latest.ok,`The latest GitHub release has no latest.yml (HTTP ${latest.status}).`);
 const text=await latest.text(),info=yaml.load(text),release=await verifyReleaseTrust(info);
 // The app reads <feed>/latest.yml and <feed>/v<version>/<file>[.sig]; relay those to GitHub.
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/latest.yml'){res.writeHead(200,{'Content-Type':'text/yaml'});res.end(text);return;}
  const target=`${github}/download${req.url}`;
  if(req.url.endsWith('.sig')){const sig=await fetch(target);res.writeHead(sig.status);res.end(Buffer.from(await sig.arrayBuffer()));return;}
  if(download){res.writeHead(302,{Location:target});res.end();return;}
  req.socket.setTimeout(0);// Hold the installer download: reaching it proves the signature verified.
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'still-feed-'))),root=path.join(temp,'Notes'),data=path.join(temp,'profile');
 await fs.mkdir(root);await fs.mkdir(data);await fs.writeFile(path.join(data,'settings.json'),JSON.stringify({root}));
 let app;
 try{
  app=await launch({STILL_TEST_DATA:data,STILL_TEST_UPDATE_FEED:`http://127.0.0.1:${server.address().port}`,STILL_TEST_UPDATE_KEY:await fs.readFile(path.join(__dirname,'..','src','update-public-key.pem'),'utf8'),STILL_TEST_INSTALL_LOG:path.join(temp,'installation.json')});
  let state;
  for(const deadline=Date.now()+(download?600000:60000);;){
   state=(await app.call('update-state')).value;
   if(state.status==='current'||state.status==='ready'||(!download&&state.status==='downloading'))break;
   assert(state.status!=='error',state.message);assert(Date.now()<deadline,'The automatic check did not finish: '+state.status);
   await app.page.waitForTimeout(250);
  }
  if(download&&state.status==='ready')assert.equal(path.basename((await fs.readdir(path.join(data,'updates')))[0]),release.file);
  console.log(`PASS: live GitHub release ${release.version} (app ${state.currentVersion}: ${state.status}), pinned release signature${download&&state.status==='ready'?' and real automatic installer download/checksum':''}; installation disabled.`);
 }finally{app?.kill();server.closeAllConnections?.();server.close();stopWin32();await new Promise(r=>setTimeout(r,500));await fs.rm(temp,{recursive:true,force:true}).catch(()=>{});}
})().catch(error=>{console.error(error);process.exitCode=1;});
