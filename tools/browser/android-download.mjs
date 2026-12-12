// Dedicated Android audit page only. Exercise the browser's native download path.
// The in-page password and generated words are never returned to the harness.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
const [file,port]=process.argv.slice(2);
const check=v=>{if(!v) throw Error('native download check failed');};
const hash=createHash('sha256').update(readFileSync(file)).digest('hex');
const path=`/sdcard/Download/audit-${hash.slice(0,10)}-slh-wallet-cold.html`;
const adb=(...args)=>execFileSync('adb',['shell',...args],{encoding:'utf8'}).trim();
check(/^\d+$/.test(port)&&adb('sha256sum',path).split(' ')[0]===hash);
const targets=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target=targets.find(t=>t.url===`file://${path}`&&t.title.startsWith('SLH Wallet 0.1.1'));
check(target);
const report={started:new Date().toISOString(),sha256:hash,status:'BLOCKED',operation:'native wallet download',reopen:'NOT_RUN'};
const ws=new WebSocket(target.webSocketDebuggerUrl);
const timer=setTimeout(()=>ws.close(),60000);
const evaluate=expression=>new Promise((resolve,reject)=>{
  ws.onclose=reject;ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id===1)r.result?.exceptionDetails?reject(Error()):resolve(r.result?.result.value);};
  ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression,returnByValue:true,awaitPromise:true,userGesture:true}}));
});
async function setup(){
  const $=id=>document.getElementById(id),click=id=>$(id).click();
  if(document.hidden||$('start').hidden||!$('security').textContent.includes('check passed'))return;
  const wait=async id=>{for(let i=0;i<300;i++){if(!$(id).hidden)return;await new Promise(r=>setTimeout(r,100));}throw Error();};
  click('new');click('keyGo');await wait('paper');
  const phrase=[...$('words').children].map(li=>li.textContent).join(' ');click('written');$('phrase').value=phrase;
  $('newPassword').value=$('confirmPassword').value=Array.from(crypto.getRandomValues(new Uint8Array(32))).join('-');
  click('keyGo');await wait('account');click('lockNow');
  return $('address').textContent.slice(-10);
}
try {
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
  const suffix=await evaluate(`(${setup})()`);check(/^[a-z0-9]{10}$/.test(suffix));
  const name=`slh-${suffix}.wallet.json`;
  const present=()=>adb('find','/sdcard/Download','-name',name,'-type','f').endsWith('/'+name);
  check(!present());
  check(await evaluate(`!document.hidden&&document.querySelector('#lockState').textContent==='Locked'&&(document.querySelector('#saveVault').click(),true)`));
  report.clicked=true;await sleep(10000);
  report.fileInDownloads=present(); report.status=report.fileInDownloads?'PASS':'FAIL';
  if(report.fileInDownloads)console.error('Remove the synthetic file after review:',name);
  await evaluate(`document.querySelector('#clear').click()`);
} catch {process.exitCode=1;}
finally{clearTimeout(timer);ws.close();report.finished=new Date().toISOString();console.log(JSON.stringify(report,null,2));if(report.status!=='PASS')process.exitCode=1;}
