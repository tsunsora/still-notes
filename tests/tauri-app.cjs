// Launches the Tauri build with a throwaway profile and connects Playwright to
// its WebView2 page over the DevTools protocol.
const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const path=require('node:path'),net=require('node:net');
const exe=process.env.STILL_EXE||path.join(__dirname,'..','src-tauri','target','debug','still-notes.exe');
const freePort=()=>new Promise(resolve=>{const server=net.createServer();server.listen(0,'127.0.0.1',()=>{const {port}=server.address();server.close(()=>resolve(port));});});

// The main process is native now, so window-manager actions the tests used to
// run through Electron's BrowserWindow go through Win32 from one helper shell.
// Bounds are in device-independent pixels, like Electron's.
const WIN32=String.raw`
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;using System.Text;
public static class W{
 public delegate bool P(IntPtr h,IntPtr l);
 [DllImport("user32.dll")]public static extern bool EnumWindows(P p,IntPtr l);
 [DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetWindowText(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")]public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr h,int c);
 [DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
 [DllImport("user32.dll")]public static extern bool SetWindowPos(IntPtr h,IntPtr a,int x,int y,int cx,int cy,uint f);
 [DllImport("user32.dll")]public static extern uint GetDpiForWindow(IntPtr h);
 [DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
 [DllImport("user32.dll")]public static extern bool GetWindowPlacement(IntPtr h,ref WP p);
 [DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out R r);
 [DllImport("user32.dll")]public static extern IntPtr MonitorFromWindow(IntPtr h,uint f);
 [DllImport("user32.dll")]public static extern bool GetMonitorInfo(IntPtr m,ref MI i);
 [StructLayout(LayoutKind.Sequential)]public struct R{public int L,T,Ri,B;}
 [StructLayout(LayoutKind.Sequential)]public struct PT{public int X,Y;}
 [StructLayout(LayoutKind.Sequential)]public struct WP{public int len,flags,show;public PT min,max;public R normal;}
 [StructLayout(LayoutKind.Sequential)]public struct MI{public int size;public R mon,work;public int flags;}
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr w,string l);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 public static IntPtr FindDialog(uint pid){IntPtr best=IntPtr.Zero;EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(p!=pid||!IsWindowVisible(h))return true;var s=new StringBuilder(256);GetClassName(h,s,256);if(s.ToString()=="#32770"){best=h;return false;}return true;},IntPtr.Zero);return best;}
 public static IntPtr Find(uint pid){IntPtr best=IntPtr.Zero;EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);if(p!=pid)return true;var s=new StringBuilder(256);GetWindowText(h,s,256);if(s.ToString()=="Still Notes"){best=h;return false;}return true;},IntPtr.Zero);return best;}
 public static string Run(uint pid,string op,int x,int y,int w,int ht){
  SetThreadDpiAwarenessContext(new IntPtr(-4));
  var h=Find(pid);if(h==IntPtr.Zero)return "{\"error\":\"no window\"}";
  double s=GetDpiForWindow(h)/96.0;
  if(op=="minimize")ShowWindow(h,6);
  else if(op=="restore")ShowWindow(h,9);
  else if(op=="close")PostMessage(h,0x10,IntPtr.Zero,IntPtr.Zero);
  else if(op=="setBounds"){ShowWindow(h,9);SetWindowPos(h,IntPtr.Zero,(int)Math.Round(x*s),(int)Math.Round(y*s),(int)Math.Round(w*s),(int)Math.Round(ht*s),0x14);}
  var p=new WP();p.len=Marshal.SizeOf(p);GetWindowPlacement(h,ref p);
  R r;GetWindowRect(h,out r);
  var m=new MI();m.size=Marshal.SizeOf(m);GetMonitorInfo(MonitorFromWindow(h,1),ref m);
  // rcNormalPosition is in workspace coordinates; shift it to screen coordinates.
  int ox=m.work.L-m.mon.L,oy=m.work.T-m.mon.T;
  Func<double,long> d=v=>(long)Math.Round(v/s);
  return "{\"minimized\":"+(IsIconic(h)?"true":"false")+",\"maximized\":"+(IsZoomed(h)?"true":"false")+",\"visible\":"+(IsWindowVisible(h)?"true":"false")
   +",\"scale\":"+s.ToString(System.Globalization.CultureInfo.InvariantCulture)
   +",\"normal\":{\"x\":"+d(p.normal.L+ox)+",\"y\":"+d(p.normal.T+oy)+",\"width\":"+d(p.normal.Ri-p.normal.L)+",\"height\":"+d(p.normal.B-p.normal.T)+"}"
   +",\"bounds\":{\"x\":"+d(r.L)+",\"y\":"+d(r.T)+",\"width\":"+d(r.Ri-r.L)+",\"height\":"+d(r.B-r.T)+"}"
   +",\"workArea\":{\"x\":"+d(m.work.L)+",\"y\":"+d(m.work.T)+",\"width\":"+d(m.work.Ri-m.work.L)+",\"height\":"+d(m.work.B-m.work.T)+"}}";
 }
}
'@
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
# Answers the native folder picker: types the path into its Folder box and presses Select Folder.
function Pick([uint32]$procId,[string]$b64){
 $path=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
 $A=[System.Windows.Automation.AutomationElement];$P=[System.Windows.Automation.PropertyCondition]
 $h=[IntPtr]::Zero
 for($i=0;$i -lt 100 -and $h -eq [IntPtr]::Zero;$i++){$h=[W]::FindDialog($procId);if($h -eq [IntPtr]::Zero){Start-Sleep -Milliseconds 100}}
 if($h -eq [IntPtr]::Zero){return '{"error":"no folder dialog"}'}
 for($try=0;$try -lt 5 -and [W]::FindDialog($procId) -ne [IntPtr]::Zero;$try++){
  $dlg=$A::FromHandle($h);$edit=$null
  for($i=0;$i -lt 50 -and -not $edit;$i++){$edit=$dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants,(New-Object System.Windows.Automation.AndCondition((New-Object $P($A::AutomationIdProperty,'1152')),(New-Object $P($A::ClassNameProperty,'Edit')))));if(-not $edit){Start-Sleep -Milliseconds 100}}
  if(-not $edit){return '{"error":"no folder box"}'}
  [void][W]::SendMessage([IntPtr]$edit.Current.NativeWindowHandle,0x0C,[IntPtr]::Zero,$path)
  $button=$dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants,(New-Object System.Windows.Automation.AndCondition((New-Object $P($A::AutomationIdProperty,'1')),(New-Object $P($A::ClassNameProperty,'Button')))))
  [void][W]::PostMessage([IntPtr]$button.Current.NativeWindowHandle,0xF5,[IntPtr]::Zero,[IntPtr]::Zero)
  Start-Sleep -Milliseconds 400
 }
 '{"ok":true}'
}
[Console]::Out.WriteLine('ready')
while(($line=[Console]::In.ReadLine()) -ne $null){$a=$line.Split(' ');try{if($a[1] -eq 'pick'){$r=Pick $a[0] $a[2]}else{$r=[W]::Run([uint32]$a[0],$a[1],[int]$a[2],[int]$a[3],[int]$a[4],[int]$a[5])}}catch{$r='{"error":'+(ConvertTo-Json ([string]$_))+'}'};[Console]::Out.WriteLine($r)}
`;
let shell;
function win32(pid,op,{x=0,y=0,width=0,height=0,path:folder=''}={}){
 if(!shell){
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-Command','-'],{stdio:['pipe','pipe','inherit'],windowsHide:true});
  let buffer='';const waiting=[];
  child.stdout.on('data',chunk=>{buffer+=chunk;let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i).trim();buffer=buffer.slice(i+1);if(line)waiting.shift()?.(line);}});
  const ready=new Promise(resolve=>waiting.push(resolve));
  child.stdin.write(WIN32.replace(/\r?\n/g,'\r\n')+'\r\n');
  child.unref();child.stdout.unref?.();
  shell={child,waiting,ready,queue:Promise.resolve()};
 }
 const s=shell;
 const result=s.queue.then(()=>s.ready).then(()=>new Promise(resolve=>{s.waiting.push(resolve);s.child.stdin.write(op==='pick'?`${pid} pick ${Buffer.from(folder).toString('base64')}\r\n`:`${pid} ${op} ${Math.round(x)} ${Math.round(y)} ${Math.round(width)} ${Math.round(height)}\r\n`);})).then(line=>{const value=JSON.parse(line);if(value.error)throw Error(value.error);return value;});
 s.queue=result.catch(()=>{});
 return result;
}
// Lets the test process exit once nothing else is pending.
function stopWin32(){if(shell){shell.child.stdin.end();shell.child.kill();shell=null;}}

async function launch(env={}){
 const port=await freePort();
 // An undefined value removes that variable from the inherited environment.
 const merged={...process.env,...env};for(const key of Object.keys(merged))if(merged[key]===undefined)delete merged[key];
 const child=spawn(exe,[],{env:{...merged,STILL_TEST_DEBUG_PORT:String(port),...(env.STILL_TEST_DATA&&!env.WEBVIEW2_USER_DATA_FOLDER?{WEBVIEW2_USER_DATA_FOLDER:path.join(env.STILL_TEST_DATA,"webview")}:{})},stdio:['ignore','inherit','inherit']});
 const exited=new Promise(resolve=>child.once('exit',code=>resolve(code)));
 let browser;
 // CI runners start WebView2 cold, so allow 30 s for each stage, and stop the
 // app if launching fails so the test process can exit.
 const fail=message=>{child.kill();browser?.close().catch(()=>{});throw Error(message);};
 for(let i=0;i<300&&!browser;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);}catch{await new Promise(r=>setTimeout(r,100));}}
 if(!browser)fail('Still Notes did not start.');
 let page;
 for(let i=0;i<300&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().includes('index.html'));if(!page)await new Promise(r=>setTimeout(r,100));}
 if(!page)fail('The Still Notes window did not open.');
 await page.waitForFunction(()=>window.still&&document.readyState==='complete',null,{timeout:30000}).catch(()=>fail('The Still Notes page did not load.'));
 // Playwright emulates a light color scheme by default; let the page see the native window theme.
 await page.emulateMedia({colorScheme:null});
 const waitExit=async(ms=10000)=>{let timer;const code=await Promise.race([exited,new Promise(r=>{timer=setTimeout(()=>r('timeout'),ms);})]);clearTimeout(timer);if(code==='timeout'){child.kill();throw Error('Still Notes did not close.');}await browser.close().catch(()=>{});return code;};
 return {
  page,browser,child,exited,waitExit,
  call:(name,...args)=>page.evaluate(([name,args])=>window.still[name](...args),[name,args]),
  // Win32: 'state', 'minimize', 'restore', 'close' (as from the taskbar), 'setBounds'.
  win:(op='state',bounds)=>win32(child.pid,op,bounds),
  // Answers the native "Open a notes folder" picker with this folder.
  pickFolder:folder=>win32(child.pid,'pick',{path:folder}),
  // Closes through the app's own save-before-close handshake.
  async close(){await page.evaluate(()=>window.still.window('close')).catch(()=>{});return waitExit();},
  kill(){child.kill();return browser.close().catch(()=>{});}
 };
}
module.exports={launch,exe,stopWin32};
