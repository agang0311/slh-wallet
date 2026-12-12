import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
const work=(process.env.SLH_MOTO_DIR||'/tmp/slh-moto-chrome')+'/',port=readFileSync(work+'port','utf8').trim();
const adb=(...args)=>execFileSync('adb',args,{timeout:15000,encoding:'utf8',maxBuffer:3000000}).trim(),sh=(...args)=>adb('shell',...args);
const check=v=>{if(!v)throw Error('check failed');};
const api=async n=>await (await fetch(`http://127.0.0.1:${port}/json/${n}`)).json();
const info=await api('version');check(info['Android-Package']==='com.android.chrome');
const [action,key]=process.argv.slice(2),file=work+'uris.json';
const uris=existsSync(file)?JSON.parse(readFileSync(file)):{};
const page=async k=>(await api('list')).find(t=>t.url===uris[k]?.url);
const launch=k=>sh('am','start','--grant-read-uri-permission','-a','android.intent.action.VIEW','-d',uris[k].url,'-t','text/html','-p','com.android.chrome');
const checkUrl=k=>check(sh('sha256sum',uris[k].path).startsWith(uris[k].sha256));
const close=async k=>{const t=await page(k);if(t)await fetch(`http://127.0.0.1:${port}/json/close/`+t.id);};
async function connect(k){
 checkUrl(k);const t=await page(k);check(t);let seq=0;
 const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.onopen=ok;ws.onerror=no;});
 const rpc=(method,params={})=>new Promise((ok,no)=>{
 const id=++seq;const timeout=setTimeout(()=>no(Error('timeout')),180000);ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id!==id)return;clearTimeout(timeout);if(r.error||r.result.exceptionDetails)no(Error('CDP'));else ok(r.result);};ws.send(JSON.stringify({id,method,params}));});
 const ev=async expr=>(await rpc('Runtime.evaluate',{expression:`location.href===${JSON.stringify(uris[k].url)} && (${expr})`,returnByValue:true,awaitPromise:true})).result.value;
 const tap=async id=>{check(await ev(`!document.hidden&&(()=>{const b=document.getElementById('${id}');if(!b||b.disabled||b.hidden)return false;b.scrollIntoView({block:'center'});return true;})()`));await sleep(500);
  const xy=await ev(`(()=>{const b=document.getElementById('${id}'),r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return document.elementFromPoint(x,y)===b?{x,y}:null;})()`);check(xy);await rpc('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[xy]});await sleep(75);await rpc('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});};
 return {ws,rpc,ev,tap};
}
async function inspect(k){
 const c=await connect(k);try{return await c.ev(`(()=>{const f=document.querySelector('iframe'),d=f?.contentDocument||document;return {foreground:!document.hidden,state:document.readyState,secure:isSecureContext,subtle:!!crypto.subtle,worker:typeof Worker==='function',frame:!!f,started:d.querySelector('#start')?.hidden===false,selfCheck:d.querySelector('#security')?.textContent.includes('check passed'),online:d.querySelector('#welcome')?.hidden===false,error:!!d.querySelector('#notice')?.textContent,guard:document.body.innerText.includes('Unable to open')};})()`);}finally{c.ws.close();}
}
if(action==='stage'){
 const dir=(process.env.SLH_MOTO_DIST||'evidence/supply/candidate-v011/dist')+'/';
 const legacy=process.env.SLH_MOTO_V010||'../../slh-wallet/slh-wallet-cold.html';
 for(const [k,src] of Object.entries({legacy,hot:dir+'slh-wallet-hot.html',combined:dir+'slh-wallet.html',cold:dir+'slh-wallet-cold.html'})){
  if(uris[k]){checkUrl(k);continue;}
  const sha256=createHash('sha256').update(readFileSync(src)).digest('hex'),name=`slh-moto-${k}-${randomBytes(5).toString('hex')}.html`,path='/sdcard/Download/'+name;
  check(k==='legacy'?sha256==='d7a59f51fe6430aa483303e9a066e29eb65057d25bd99aedda004bf11fcf7dff':readFileSync(dir+'SHA256SUMS.txt','utf8').includes(sha256));
  adb('push',src,path);check(sh('sha256sum',path).startsWith(sha256));sh('am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+path);await sleep(1000);
  const id=sh(`content query --uri content://media/external/file --projection _id:_display_name --where "_display_name='${name}'"`).match(/_id=(\d+)/)?.[1];check(id);
  uris[k]={path,sha256,url:'content://media/external/file/'+id};writeFileSync(file,JSON.stringify(uris));
 }
}
if(action==='launch'){checkUrl(key);console.log(launch(key));await sleep(3200);console.log(await inspect(key));}
if(action==='status'){console.log((await api('list')).filter(t=>Object.values(uris).some(u=>u.url===t.url)).map(t=>[t.url,t.title.slice(0,36)]));console.log(sh('dumpsys window |grep mCurrentFocus'));}
if(action==='inspect')console.log(await inspect(key));
if(action==='close')await close(key);
if(action==='cleanup'){
 for(const [k,u] of Object.entries(uris)){
  check(/^\/sdcard\/Download\/slh-moto-(legacy|combined|hot|cold)-[0-9a-f]{10}\.html$/.test(u.path)&&/^content:\/\/media\/external\/file\/\d+$/.test(u.url));
  for(let i=0;i<10&&await page(k);i++){await close(k);await sleep(500);}
  check(!await page(k));checkUrl(k);sh('rm',u.path);console.log('Removed test copy',k);
 }
}
export {work,port,info,uris,page,launch,close,checkUrl,connect,inspect,check,adb,sh,api,sleep};
