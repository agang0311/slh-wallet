// A disposable database name prevents synthetic imports from reaching an actual journal.
import {info,uris,page,launch,close,connect,check,checkUrl,sh,sleep,api} from './moto.mjs';
import {randomBytes} from 'node:crypto';
const report={time:new Date().toISOString(),browser:info.Browser,sha256:uris.hot.sha256,status:'FAIL',
  scope:'Chrome content: with temporary IndexedDB name and synthetic File imports. No transactions or real node requests.'};
const db='n23-test-'+randomBytes(14).toString('hex');
const inject=`(()=>{if(location.href!==${JSON.stringify(uris.hot.url)})return;
 const open=IDBFactory.prototype.open;
 IDBFactory.prototype.open=function(name,v){if(name!=='slh-pay-v2-journal-testnet-10')throw Error();window.temporary=true;return open.call(this,'${db}',v);};
 window.WebSocket=class{constructor(){throw Error();}};})();`;
let client,stage='file intent';
async function fresh(){
  for(let n=0;n<6&&await page('hot');n++){await close('hot');await sleep(450);}
  check(!await page('hot'));launch('hot');await sleep(2400);client=await connect('hot');
  await client.rpc('Page.enable');await client.rpc('Page.addScriptToEvaluateOnNewDocument',{source:inject});
  await client.rpc('Page.reload',{ignoreCache:true});await sleep(2000);
  const probe=await client.ev(`({hook:window.temporary===true,persistent:document.querySelector('#storageMode')?.textContent.startsWith('Persistent'),count:document.querySelector('#journalCount')?.textContent})`);
  (report.probes??=[]).push(probe);check(probe.hook&&probe.persistent);
}
async function imports(){
  const hash=n=>n.toString(16).padStart(64,'0'),$=id=>document.getElementById(id),time='2026-01-01T00:00:00.000Z';
  if(!window.temporary || !$('journalCount').textContent.startsWith('0 recorded'))throw Error();
  const file=$('file');file.click=()=>{};const start=performance.now();
  for(let part=1;part<=20;part++){
    const records=Array.from({length:500},(_,i)=>{const n=(part-1)*500+i;return {txid:hash(n+1),outpoint:hash(n+20000)+':0',fingerprint:hash(5),cursor:hash(8),attemptedAt:time,updatedAt:time,accepting:null,archived:false,outcome:'unknown',status:'unknown'};});
    const data={format:'slh-pay-v2-journal-2',network:'testnet-10',batch:hash(6),part,parts:20,count:500,records};
    $('importJournal').click();const list=new DataTransfer();list.items.add(new File([JSON.stringify(data)],'journal.json'));file.files=list.files;await file.onchange();
    if(!$('journalCount').textContent.startsWith(`${part*500} recorded`))throw Error();
  }
  return performance.now()-start;
}
try{
  checkUrl('hot');const url='file://'+uris.hot.path;
  sh('am','start','-a','android.intent.action.VIEW','-d',url,'-t','text/html','-p','com.android.chrome');await sleep(1800);
  const target=(await api('list')).find(t=>t.url===url);
  report.fileIntent=target?'OPENED (not exercised)':'BLOCKED (no file: target for ACTION_VIEW text/html)';
  stage='content import';await fresh();report.importMs=await client.ev(`(${imports})()`);check(report.importMs>0);client.ws.close();
  stage='close and reopen same URI';await fresh();
  report.reopened=await client.ev(`document.querySelector('#journalCount').textContent.startsWith('10000 recorded')`);check(report.reopened);
  report.paging=await client.ev(`(async()=>{const rows=document.querySelector('#journalRows'),first=rows.value;document.querySelector('#journalNext').click();await new Promise(r=>setTimeout(r,700));return rows.options.length===50&&first!==rows.value;})()`);check(report.paging);
  report.status='PASS';
}catch(e){report.failed=stage;report.lines=e.stack?.match(/moto-journal\.mjs:\d+:\d+/g);process.exitCode=1;}
finally{
  client?.ws.close();await close('hot');await sleep(750);launch('hot');await sleep(2300);const c=await connect('hot');
  try{report.cleaned=await c.ev(`new Promise(r=>{const d=indexedDB.deleteDatabase('${db}');d.onsuccess=()=>r(true);d.onerror=d.onblocked=()=>r(false);})`);}
  finally{c.ws.close();await close('hot');}
  if(!report.cleaned){report.status='FAIL';process.exitCode=1;}
  console.log(JSON.stringify(report,null,2));
}
