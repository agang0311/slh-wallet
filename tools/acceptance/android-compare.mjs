// Same-device comparison with the actual 0.1.0 and 0.1.1 artifacts. No wallet inputs.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8',timeout:18000}).trim();
const shell=(...args)=>adb('shell',...args);
const uri='content://media/external/file/';
const activity='com.zui.browser/com.lenovo.browser.BrowserActivity';
const require=v=>{if(!v) throw Error('comparison prerequisite');};
const port=adb('forward','tcp:0','localabstract:webview_devtools_remote_'+shell('pidof','com.zui.browser'));
const api=async name=>await (await fetch('http://127.0.0.1:'+port+'/json/'+name)).json();
const report={time:new Date().toISOString(),device:shell('getprop','ro.product.model'),android:shell('getprop','ro.build.version.release'),
 webview:shell('dumpsys','webviewupdate').match(/Current WebView package .*?\(com.google.android.webview, ([\d.]+)\)/)?.[1],records:[]};
const files=[];
async function observe(url){
 const t=(await api('list')).find(t=>t.url===url);if(!t)return {target:false};
 const ws=new WebSocket(t.webSocketDebuggerUrl);
 return new Promise(resolve=>{
   const timeout=setTimeout(()=>finish({timeout:true}),4000);
   function finish(r){clearTimeout(timeout);ws.close();resolve(r);}
   ws.onclose=()=>{clearTimeout(timeout);resolve({disconnected:true});};ws.onerror=()=>finish({error:true});
   ws.onopen=()=>ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{returnByValue:true,expression:`location.href===${JSON.stringify(url)} && ({
     documentState:document.readyState,foreground:!document.hidden,engine:navigator.userAgent.match(/Chrome\\/[0-9.]+/)?.[0],
     structuredClone:typeof structuredClone,hasOwn:typeof Object.hasOwn,dialog:typeof HTMLDialogElement.prototype.showModal,
     abort:typeof AbortSignal.prototype.throwIfAborted,worker:typeof Worker,subtle:!!crypto.subtle,
     guard:document.body?.textContent.includes('Update your browser to enable local file processing and dialogs.'),
     selfCheck:document.querySelector('#security')?.textContent.includes('check passed'),
     ready:document.querySelector('#start')?.hidden===false,offlineError:!!document.querySelector('#notice')?.textContent
   })`}}));
   ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id===1)finish(r.result?.result?.value??{failed:true});};
 });
}
try{
 const info=await api('version');report.engine=info.Browser;report.package=info['Android-Package'];require(report.package==='com.zui.browser');
 for(const [version,dir,hash] of [['0.1.0','../../slh-wallet','d7a59f51fe6430aa483303e9a066e29eb65057d25bd99aedda004bf11fcf7dff'],['0.1.1','evidence/supply/candidate-v011/dist','3c4d5eae29196704a7e0f03872c44add455038be3b7601fe6fff2f5b31abc953']]){
  const src=dir+'/slh-wallet-cold.html';require(createHash('sha256').update(readFileSync(src)).digest('hex')===hash);
  const name=`slh-compare-${hash.slice(0,8)}-${randomBytes(4).toString('hex')}.html`,path='/sdcard/Download/'+name;
  adb('push',src,path);require(shell('sha256sum',path).startsWith(hash));files.push({version,hash,path});
  shell('am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+path);
  await sleep(1500);
  const id=shell(`content query --uri content://media/external/file --projection _id:_display_name --where "_display_name='${name}'"`).match(/_id=(\d+)/)?.[1];require(id);
  files.at(-1).id=id;
 }
 for(const mode of ['file','content','viewer'])for(const {version,hash,path,id} of files){
  const url=mode==='file'?'file://'+path:uri+id,handler=mode==='viewer'?'com.android.htmlviewer/.HTMLViewerActivity':activity;
  const handlers=shell('cmd','package','query-activities','--brief','-a','android.intent.action.VIEW','-d',url,'-t','text/html');
  const r={version,hash,mode,handler,registered:handlers.includes(handler.split('/')[0])};report.records.push(r);
  const result=shell('am','start','-a','android.intent.action.VIEW','-d',url,'-t','text/html','--grant-read-uri-permission','-n',handler);
  if(result.includes('Error')){r.error=true;continue;}
  await sleep(6000);
  if(mode!=='viewer')r.cdp=await observe(url);
  const ui=adb('exec-out','uiautomator','dump','/dev/tty');
  r.ui={appVisible:ui.includes(handler.split('/')[0]),title:ui.includes('SLH Wallet'),guard:ui.includes('Update your browser to enable local file'),
   selfCheck:ui.includes('Public vector check passed'),create:ui.includes('Create wallet'),loading:ui.includes('Checking')};
  if(mode==='viewer'&&r.ui.appVisible)shell('input','keyevent','KEYCODE_BACK');
 }
}finally{
 adb('forward','--remove','tcp:'+port);
 for(const {path,hash} of files)if(shell('sha256sum',path).startsWith(hash))shell('rm',path);
 report.end=new Date().toISOString();console.log(JSON.stringify(report,null,2));
}
