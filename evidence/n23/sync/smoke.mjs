import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {syncBuiltinESMExports} from 'node:module';
import fs from 'node:fs';
import {rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {resolve,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {installCoinStress} from '../../../slh-wallet/web/coin-sync-stress.mjs';
const dir=fs.mkdtempSync(resolve(tmpdir(),'slh-sync-smoke-'));
const original=fs.writeFileSync;
let p;
try {
  fs.writeFileSync=(file,data,...args)=>original(typeof file==='string' && file.startsWith(resolve('slh-wallet')+'/')?resolve(dir,basename(file)):file,data,...args);
  syncBuiltinESMExports();
  await import('../../../slh-wallet/web/pack.mjs');
  fs.writeFileSync=original;syncBuiltinESMExports();
  const file=resolve(dir,'slh-wallet-hot.html');
  const cold=fs.readFileSync(resolve(dir,'slh-wallet-cold.html'),'utf8');
  assert.match(cold,/connect-src 'none'/);assert.doesNotMatch(cold,/UTXO_BACKLOG|COINS_WORKER|new WebSocket/);
  p=spawn('/usr/bin/chromium',['--headless','--no-sandbox','--disable-background-networking','--disable-sync','--no-first-run','--disable-gpu','--remote-debugging-pipe',`--user-data-dir=${dir}/profile`,'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  let seq=0,text='',sid;
  const calls=new Map();
  function send(method,params={}){return new Promise((resolve,reject)=>{
    calls.set(++seq,{resolve,reject});p.stdio[3].write(JSON.stringify({method,params,sessionId:sid,id:seq})+'\0');
  });}
  p.stdio[4].setEncoding('utf8');p.stdio[4].on('data',chunk=>{
    const parts=(text+chunk).split('\0');text=parts.pop();for(const line of parts){const m=JSON.parse(line);if(m.id){const c=calls.get(m.id);if(m.error)c.reject(Error(m.error.message));else c.resolve(m.result);calls.delete(m.id);}}
  });
  const {product}=await send('Browser.getVersion');
  const {targetId}=await send('Target.createTarget',{url:'about:blank'});
  sid=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId;
  await send('Network.enable');await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await send('Page.navigate',{url:pathToFileURL(file).href});await sleep(600);
  async function run(install){
    const $=id=>document.getElementById(id);
    const until=async(fn)=>{for(let n=0;n<250;n++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,20));}throw Error('timeout '+$('notice')?.textContent+' '+$('syncState')?.textContent+' '+$('balance')?.textContent);};
    await until(()=>$('journalCount')?.textContent);
    const watch=install(3),picker=$('file');picker.click=()=>{};$('importWatch').click();
    const dt=new DataTransfer();dt.items.add(new File([JSON.stringify(watch)],'watch.json'));picker.files=dt.files;await picker.onchange();
    coinStress.run('follow');await until(()=>$('balance').textContent==='3');
    const cache=$('syncState').textContent;const metrics=coinStress.finish();
    coinStress.removeLast();await until(()=>$('balance').textContent==='2');
    $('follow').click();await until(()=>$('balance').textContent==='—');
    return {cache,methods:metrics.methods,denied:metrics.denied,balances:[3,2],afterStop:$('count').textContent};
  }
  const {result,exceptionDetails}=await send('Runtime.evaluate',{expression:`(${run})(${installCoinStress})`,awaitPromise:true,returnByValue:true});
  if(exceptionDetails)throw Error(exceptionDetails.exception.description);
  assert.equal(result.value.denied,0);assert.ok(result.value.methods.includes('subscribe'));
  const report={date:new Date().toISOString(),status:'PASS',scope:'Headless Hot file: offline mock WebSocket. Real Blob Worker. Cold static CSP and bundle checks only.',product,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),...result.value};
  console.log(report);original('evidence/n23/sync/chromium.json',JSON.stringify(report,null,2)+'\n');
} finally {
  if(p && p.exitCode===null && p.signalCode===null){const exited=once(p,'exit');p.kill();await exited;}
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:180});
}
