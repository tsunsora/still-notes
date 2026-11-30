// A local release feed for the test-hooks build: latest.yml, the installer and
// its Ed25519 .sig, signed with a throwaway key (STILL_TEST_UPDATE_KEY).
const http=require('node:http'),crypto=require('node:crypto'),path=require('node:path');
const {releaseDetails,signingPayload}=require('../scripts/update-trust.cjs');
// signer: sign with another key; sha512: publish a checksum that does not match the installer.
async function serveUpdates({version='99.0.0',contents=Buffer.from('Simulated installer - never executed'),signer,sha512}={}){
 const keys=crypto.generateKeyPairSync('ed25519');
 const file=`Still-Notes-Setup-${version}.exe`;
 const info={version,files:[{url:file,sha512:sha512||crypto.createHash('sha512').update(contents).digest('base64')}]};
 const details=releaseDetails(info);
 const signature=JSON.stringify({schema:1,...details,signature:crypto.sign(null,signingPayload(details),signer||keys.privateKey).toString('base64')});
 const feed={requests:[],failing:false,hold:null,held:null,
  // Send only this fraction of the installer until release() is called.
  holdAt(fraction){let release;feed.held=new Promise(r=>release=r);feed.hold=fraction;feed.release=()=>{feed.hold=null;release();};},
  release(){}};
 const server=http.createServer(async(req,res)=>{
  feed.requests.push(req.url);
  if(feed.failing){res.writeHead(500);res.end();return;}
  if(req.url==='/latest.yml'){res.writeHead(200,{'Content-Type':'text/yaml'});res.end(`version: ${version}\nfiles:\n  - url: ${file}\n    sha512: ${info.files[0].sha512}\n    size: ${contents.length}\npath: ${file}\nsha512: ${info.files[0].sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`);}
  else if(req.url===`/v${version}/${file}.sig`){res.writeHead(200,{'Content-Type':'application/json'});res.end(signature);}
  else if(req.url===`/v${version}/${file}`){
   res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':contents.length});
   if(feed.hold!=null){const held=feed.held,cut=Math.round(contents.length*feed.hold);res.write(contents.subarray(0,cut));await held;res.end(contents.subarray(cut));}
   else res.end(contents);
  }else{res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 return Object.assign(feed,{version,file,contents,info,url:`http://127.0.0.1:${server.address().port}`,
  key:keys.publicKey.export({type:'spki',format:'pem'}),
  env(log){return {STILL_TEST_UPDATE_FEED:feed.url,STILL_TEST_UPDATE_KEY:feed.key,...(log?{STILL_TEST_INSTALL_LOG:log}:{})};},
  // With STILL_TEST_DATA set, the app downloads into <STILL_TEST_DATA>\updates.
  installer:data=>path.join(data,'updates',file),
  checks:()=>feed.requests.filter(url=>url==='/latest.yml').length,
  close:()=>{feed.release();server.closeAllConnections?.();return new Promise(resolve=>server.close(resolve));}});
}
module.exports={serveUpdates};
