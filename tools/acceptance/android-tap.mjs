// Native tap on the matched audit page. No secret, screenshot or UI dump leaves the process.
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {randomBytes} from 'node:crypto';
const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8',timeout:20000,maxBuffer:3000000}).trim();
const shell=(...args)=>adb('shell',...args);
const check=v=>{if(!v)throw Error('precondition');};
const hash='3c4d5eae29196704a7e0f03872c44add455038be3b7601fe6fff2f5b31abc953';
const path='/sdcard/Download/slh-native-'+randomBytes(5).toString('hex')+'.html';
const report={start:new Date().toISOString(),hash,mode:'file',observations:[]};
let stage='push',port,ws;
const dump=()=>adb('exec-out','uiautomator','dump','/dev/tty');
function locate(xml,label){
 const nodes=[...xml.matchAll(/<node [^>]+>/g)].map(m=>m[0]).filter(s=>s.includes('package="com.zui.browser"')&&s.includes(`text="${label}"`)&&s.includes('enabled="true"'));
 if(!nodes.length||nodes.length>1&&label!=='Save wallet file')return null;
 const m=nodes[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
 return m&&[Math.floor((+m[1]+ +m[3])/2),Math.floor((+m[2]+ +m[4])/2)];
}
async function disposable(){
 const $=id=>document.getElementById(id),click=id=>$(id).click();
 if(document.hidden||$('start').hidden||!$('security').textContent.includes('check passed'))return;
 const wait=async id=>{for(let i=0;i<400;i++){if(!$(id).hidden)return;await new Promise(r=>setTimeout(r,100));}throw Error();};
 click('new');click('keyGo');await wait('paper');
 const phrase=[...$('words').children].map(li=>li.textContent).join(' ');click('written');$('phrase').value=phrase;
 $('newPassword').value=$('confirmPassword').value=Array.from(crypto.getRandomValues(new Uint8Array(32))).join('-');
 click('keyGo');await wait('account');click('lockNow');$('saveVault').scrollIntoView({block:'center'});
 return $('address').textContent.slice(-10);
}
let seq=0;
function run(expression){return new Promise((resolve,reject)=>{
 const id=++seq;const alarm=setTimeout(()=>reject(Error('timeout')),50000);
 ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id===id){clearTimeout(alarm);if(r.result?.exceptionDetails)reject(Error('cdp'));else resolve(r.result?.result.value);}};
 ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression:`location.href==='file://${path}'&&(${expression})`,returnByValue:true,awaitPromise:true}}));
});}
try{
 adb('push','evidence/supply/candidate-v011/dist/slh-wallet-cold.html',path);check(shell('sha256sum',path).startsWith(hash));
 shell('am','start','-a','android.intent.action.VIEW','-d','file://'+path,'-t','text/html','-p','com.zui.browser');await sleep(6000);
 port=adb('forward','tcp:0','localabstract:webview_devtools_remote_'+shell('pidof','com.zui.browser'));
 const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 const t=targets.find(t=>t.url==='file://'+path&&t.title.startsWith('SLH Wallet 0.1.1'));check(t);
 ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((yes,no)=>{ws.onopen=yes;ws.onerror=no;});
 stage='setup';const suffix=await run(`(${disposable})()`);check(/^[a-z0-9]{10}$/.test(suffix));
 const name='slh-'+suffix+'.wallet.json';
 const media=()=>shell(`content query --uri content://media/external/file --projection _id:_display_name --where "_display_name='${name}'"`).includes(name);
 const file=()=>shell('find','/sdcard/Download','-name',name,'-type','f').endsWith('/'+name);
 check(!media()&&!file());stage='target';await sleep(800);
 const ui=dump();const pt=locate(ui,'Save wallet file');report.labels=['Save wallet file','Save file','Save wallet','Save encrypted file','Save','Locked'].filter(x=>ui.includes(`text="${x}"`));
 check(pt&&ui.includes('text="Locked"')&&await run(`!document.hidden&&document.querySelector('#lockState').textContent==='Locked'`));
 stage='tap';shell('input','tap',...pt.map(String));report.tapped=true;
 for(const delay of [300,4000,17000]){
  await sleep(delay);const status=dump();
  const row={at:new Date().toISOString(),saveHandler:status.includes('Check your download before closing'),prompt:status.includes(name),media:media(),download:file(),
    labels:['下载','立即下载','确定','保存','不支持','下载失败','取消','网络错误','打开方式','Download','Cancel','Save'].filter(x=>status.includes(`text="${x}"`))};
  report.observations.push(row);
  if(row.media||row.download)break;
  if(row.prompt){const button=locate(status,'下载')||locate(status,'立即下载');if(button){shell('input','tap',...button.map(String));row.confirmedDownload=true;}}
 }
 report.handlerFired=await run(`document.querySelector('#notice').textContent.includes('Check your download before closing')`);
 report.status=media()||file()?'PASS':'FAIL';
 if(report.status==='PASS')console.error('Disposable test file:',name);
}catch{report.stage=stage;report.status='BLOCKED';process.exitCode=1;}
finally{
 if(ws?.readyState===1)await run(`document.querySelector('#clear')?.click()`).catch(()=>{});
 ws?.close();if(port)adb('forward','--remove','tcp:'+port);
 if(shell('sha256sum',path).startsWith(hash))shell('rm',path);
 report.end=new Date().toISOString();console.log(JSON.stringify(report,null,2));
}
