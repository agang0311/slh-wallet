// Local candidate HTML, actual IndexedDB and workers. Reuse only already-public
// TN10 witnesses as fixtures. No network route is ever connected to a server.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {click,pick,wait,download,text,visible,background} from './browser.mjs';
import {jsonText,parseJson} from '../../base/src/json.js';
import {txFromRpc,txToRpc} from '../../base/src/rpc-dto.js';
import {TN10} from '../../base/src/networks.js';
const {chromium}=createRequire(import.meta.url)(process.env.SLH_PLAYWRIGHT||'playwright');
const file=resolve(process.argv[2]||'slh-wallet','slh-wallet-hot.html'),url=pathToFileURL(file).href;
const combined=resolve(process.argv[2]||'slh-wallet','slh-wallet.html'),shellUrl=pathToFileURL(combined).href;
const read=name=>parseJson(readFileSync('evidence/followup/'+name+'.json','utf8'));
const {address,spk}=read('identity'),source=read('repeat-vector-10.kaspa.green-0');
const spend=read('repeat-vector-10.kaspa.green-1').acceptedTransaction;
const id=spend.verboseData.transactionId,wire=txToRpc(txFromRpc(spend)),input=wire.inputs[0].previousOutpoint;
const entry={address,outpoint:input,utxoEntry:{amount:'100000000',blockDaaScore:1,scriptPublicKey:spk,covenantId:null,isCoinbase:false}};
const header=source.chainBlockHeader,block=header.hash,cursor='ab'.repeat(32);
const browser=await chromium.launch({executablePath:'/usr/bin/chromium'});
const report={time:new Date().toISOString(),browser:browser.version(),sha256:createHash('sha256').update(readFileSync(file)).digest('hex'),
  status:'FAIL',scope:'Local file, historical public witness, simulated RPC, no real submissions',checks:[],writes:0,denied:0};
let stage,mock,ctx;
const pass=()=>report.checks.push(stage);
const rows=n=>Array.from({length:n},(_,index)=>({...entry,outpoint:{...input,index}}));
function reply({method,params}) {
  switch(method){
    case 'getServerInfo':return {networkId:mock.wrong?'mainnet':'testnet-10',virtualDaaScore:1,isSynced:true,hasUtxoIndex:!mock.unindexed};
    case 'getBlockDagInfo':return {network:'testnet-10'};
    case 'subscribe':assert.deepEqual(params,{VirtualChainChanged:{include_accepted_transaction_ids:false}});return {id:1};
    case 'getFeeEstimate':return {estimate:{normalBuckets:[{feerate:100}]}};
    case 'getSink':return {sink:cursor};
    case 'getUtxosByAddresses':assert.deepEqual(params,{addresses:[address]});return {entries:mock.entries};
    case 'getBlock':return {block:{header:params.hash===block?header:{hash:params.hash,blueScore:header.blueScore},verboseData:{selectedParentHash:source.query.startHash,isChainBlock:true}}};
    case 'getSinkBlueScore':return {blueScore:header.blueScore+200};
    case 'getVirtualChainFromBlockV2':{
      assert.equal(params.startHash,source.query.startHash); assert.equal(params.dataVerbosityLevel,'Full'); mock.full++;
      const tx=structuredClone(source.acceptedTransaction);
      if(mock.incomplete)delete tx.outputs[0].covenant;
      return {removedChainBlockHashes:[],addedChainBlockHashes:[block],chainBlockAcceptedTransactions:[{chainBlockHeader:header,acceptedTransactions:[tx]}]};
    }
    case 'getVirtualChainFromBlock':{
      mock.scans??=[];mock.scans.push(params.startHash);
      return {removedChainBlockHashes:[],addedChainBlockHashes:[block,cursor],acceptedTransactionIds:[block,cursor].map(acceptingBlockHash=>({acceptingBlockHash,acceptedTransactionIds:[]}))};
    }
    case 'submitTransaction':{
      report.writes++;mock.writes++;assert.deepEqual(params,parseJson(jsonText({transaction:wire,allowOrphan:false})));
      return {transactionId:id};
    }
    default:throw Error('unrecognized method');
  }
}
async function start(deny=false) {
  await ctx?.close();ctx=await browser.newContext({offline:true,acceptDownloads:true});ctx.setDefaultTimeout(7000);
  mock={entries:[entry],writes:0,full:0};
  if(deny)await ctx.addInitScript(()=>Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('denied','SecurityError');}}));
  await ctx.route(/.*/,r=>{if([url,shellUrl].includes(r.request().url()))return r.continue();report.denied++;return r.abort();});
  await ctx.routeWebSocket(/.*/,ws=>{
    if(!TN10.nodes.includes(ws.url())){report.denied++;return ws.close();}
    ws.onMessage(data=>{
      const request=parseJson(data),{method,id:req}=request;
      try{
        if(method==='getMempoolEntry') {
          if(mock.reorg) ws.send(jsonText({method:'virtualChainChangedNotification',params:{VirtualChainChanged:{removedChainBlockHashes:[block]}}}));
          return ws.send(jsonText(mock.pending?{id:req,params:{mempoolEntry:{transaction:wire,fee:20000000,isOrphan:false}}}:
            {id:req,error:mock.uncertain?'unknown':`Transaction ${id} not found`}));
        }
        const params=reply(request);
        if(method==='submitTransaction') {
          if(mock.crash)return;
          if(mock.timeout)return ws.close();
          if(mock.reject)return ws.send(jsonText({id:req,error:`Rejected transaction ${id}: fixture rejection`}));
        }
        ws.send(jsonText({id:req,params}));
      }catch(e){console.error(method,e.name,e.message.slice(0,120));report.denied++;void ws.close();}
    });
  });
  return tab();
}
async function tab(){
  const page=await ctx.newPage();await page.goto(url);await page.waitForFunction(()=>document.querySelector('#journalCount').textContent.includes('recorded'));
  const f=page.mainFrame();assert.match(await text(f,'storageMode'),/Persistent journal|Session only/);return f;
}
async function open(f,tx=wire){await pick(f,'importSigned',Buffer.from(jsonText(tx)));await wait(f,'broadcast');await f.locator('#broadcast details').first().evaluate(d=>d.open=true);await f.fill('#accepting',block);}
async function advanced(f){
  await click(f,'verify');await f.waitForFunction(()=>!document.querySelector('#advancedReview').hidden || !document.querySelector('#notice').hidden);assert.equal(await visible(f,'advancedReview'),true,await text(f,'notice'));
  assert.match(await text(f,'verifyNote'),/current UTXO availability not verified/);
  assert.ok((await text(f,'sourceProof')).includes(id));assert.ok(await f.isDisabled('#send'));await f.check('#advancedConsent');
}
async function error(f){await wait(f,'notice',5000);assert.ok(await f.isDisabled('#send'));assert.equal(mock.writes,0);}
async function backup(f){return JSON.parse(await download(f,'exportJournal'));}
async function synthetic(f) {
  const begin=Date.now();
  await f.evaluate(async()=>{
    const hash=n=>n.toString(16).padStart(64,'0'),$=id=>document.getElementById(id),time='2026-01-01T00:00:00.000Z';
    const file=$('file');file.click=()=>{};
    for(let part=1;part<=20;part++) {
      const records=Array.from({length:500},(_,i)=>{const n=(part-1)*500+i;return {txid:hash(n+1),outpoint:hash(n+20000)+':0',fingerprint:hash(5),cursor:hash(8),attemptedAt:time,updatedAt:time,accepting:null,archived:false,outcome:'unknown',status:'unknown'};});
      const data={format:'slh-pay-v2-journal-2',network:'testnet-10',batch:hash(6),part,parts:20,count:500,records};
      $('importJournal').click();const list=new DataTransfer();list.items.add(new File([JSON.stringify(data)],'journal.json'));file.files=list.files;await file.onchange();
      if(!$('journalCount').textContent.startsWith(`${part*500} recorded`))throw Error('import');
    }
  });
  report.importMs=Date.now()-begin;
  const first=await f.inputValue('#journalRows');await click(f,'journalNext');await f.waitForFunction(first=>document.querySelector('#journalRows').value!==first,first);
  assert.equal(await f.locator('#journalRows option').count(),50);
  const a=await backup(f),b=JSON.parse(await download(f,'exportNext'));assert.equal(a.batch,b.batch);assert.equal(a.count,500);assert.equal(b.part,2);
  assert.equal(new Set([...a.records,...b.records].map(r=>r.outpoint)).size,1000);
}
try {
  stage='10,000 imports in 20 volumes, paging, two export volumes';let f=await start();assert.match(await text(f,'storageMode'),/Persistent/);
  // Restore native chooser behavior before loading a signed fixture.
  await synthetic(f);await f.page().close();f=await tab();assert.match(await text(f,'journalCount'),/^10000 recorded/);pass();
  stage='two tabs, simultaneous confirmation after 10,000 attempts';const g=await tab();
  await Promise.all([f,g].map(async t=>{await open(t);await click(t,'verify');await wait(t,'approval');}));
  await Promise.all([f,g].map(t=>click(t,'send')));await Promise.all([f,g].map(t=>t.waitForFunction(()=>!document.querySelector('#attempt').hidden||!document.querySelector('#notice').hidden)));
  assert.equal(mock.writes,1);const h=await tab();assert.match(await text(h,'journalCount'),/^10001 recorded/);pass();
  stage='quota abort before RPC';f=await start();await open(f);await click(f,'verify');await wait(f,'approval');
  await f.evaluate(()=>{IDBObjectStore.prototype.put=function(){throw new DOMException('quota','QuotaExceededError');};});
  await click(f,'send');await error(f);assert.match(await text(f,'notice'),/quota/);assert.equal((await backup(f)).count,0);pass();
  for(const mode of ['crash','update','timeout','reject']) {
    stage=`advanced 10,001 rows · ${mode} · reopen`;
    f=await start();mock.entries=rows(10001);mock[mode]=true;await open(f);await advanced(f);
    if(mode==='update')await f.evaluate(()=>{const fn=IDBObjectStore.prototype.put;let count=0;IDBObjectStore.prototype.put=function(...args){if(this.name==='records' && ++count===2)throw new DOMException('quota','QuotaExceededError');return fn.apply(this,args);};});
    await click(f,'send');
    if(mode==='crash'){
      for(let n=0;n<100&&!mock.writes;n++)await f.page().waitForTimeout(50);
      assert.equal(mock.writes,1);
    } else {await wait(f,'attempt',8000);if(mode==='update')assert.match(await text(f,'attempt'),/may have reached/);}
    await f.page().close();f=await tab();const b=await backup(f);assert.equal(b.count,1);assert.equal(b.records[0].txid,id);
    assert.equal(b.records[0].status,mode==='reject'?'rejected':'unknown');assert.equal(mock.writes,1);assert.equal(mock.full,2);pass();
  }
  stage='uncertain replay denied, fresh observations and explicit replay consent';
  mock.uncertain=true;await open(f);await click(f,'verify');await wait(f,'notice');assert.ok(await f.isDisabled('#send'));assert.equal(mock.writes,1);
  mock.uncertain=false;mock.reject=false;await advanced(f);assert.ok(await f.isDisabled('#send'));await f.check('#replayConsent');await click(f,'send');await wait(f,'attempt',8000);
  assert.equal(mock.writes,2);assert.equal((await backup(f)).records[0].outcome,'submitted');pass();
  stage='exact input from Full when index is unavailable';f=await start();mock.unindexed=true;await open(f);await click(f,'discard');
  await f.locator('#manual summary').click();await f.fill('#sourceId',input.transactionId);await f.fill('#sourceIndex','0');await f.fill('#sourceBlock',block);
  await click(f,'loadOne');await wait(f,'compose');assert.equal(await text(f,'balance'),'—');assert.match(await text(f,'manualWarning'),/may already be spent/);
  await f.fill('#to',read('spend-1-review').recipient);await f.fill('#pay','0.3');await click(f,'prepare');await wait(f,'draftBox');assert.ok((await text(f,'draftInfoDetails')).includes(id));pass();
  stage='hidden, canceled, expired, node switched and live missing revoke review';
  await pick(f,'loadSigned',Buffer.from(jsonText(wire)));await wait(f,'broadcast');await f.locator('#broadcast details').first().evaluate(d=>d.open=true);await f.fill('#accepting',block);
  for(const cancel of [async()=>{await background(f,true);await background(f,false);},()=>click(f,'cancelReview'),()=>f.selectOption('#node',{index:1}),async()=>{
    await f.evaluate(()=>{const now=Date.now;Date.now=()=>now()+121000;});await click(f,'send');await wait(f,'notice');await f.evaluate(()=>{delete Date.now;Date.now=()=>+new Date();});
  }]){await advanced(f);await cancel();assert.equal(mock.writes,0);assert.ok(!(await visible(f,'approval'))||await f.isDisabled('#send')||await visible(f,'notice'));if(await visible(f,'approval'))await click(f,'cancelReview');}
  await advanced(f);mock.unindexed=false;mock.entries=[];await click(f,'send');await error(f);pass();
  mock.unindexed=true;await click(f,'verify');await error(f);assert.match(await text(f,'notice'),/previous check/);
  stage='incomplete Full, wrong network, ineligible, missing and malformed live results';
  for (const change of [{unindexed:true,incomplete:true},{wrong:true},{entries:[]},{entries:[entry,entry]},...[
    {isCoinbase:true},{covenantId:cursor},{amount:'99999999'},{scriptPublicKey:'0000aa20'+cursor+'87'}].map(fields=>({entries:[{...entry,utxoEntry:{...entry.utxoEntry,...fields}}]}))]) {
    Object.assign(mock,{unindexed:false,incomplete:false,wrong:false,entries:[entry]},change);await click(f,'verify');await error(f);
  }pass();
  stage='pending observed before first submission survives node switch';
  f=await start();mock.unindexed=true;mock.pending=true;await open(f);await click(f,'verify');await error(f);
  assert.match(await text(f,'notice'),/pending/);mock.pending=false;await f.selectOption('#node',{index:1});await click(f,'verify');await error(f);
  assert.match(await text(f,'notice'),/pending/);pass();
  stage='observed removal after fresh Full verification blocks submission';
  f=await start();mock.unindexed=true;await open(f);await advanced(f);mock.reorg=true;await click(f,'send');await error(f);
  assert.match(await text(f,'notice'),/Chain view changed/);assert.equal((await backup(f)).count,0);pass();
  stage='session fallback, oversized frame, backup before mock write';f=await start(true);mock.entries=rows(24000);
  assert.match(await text(f,'storageMode'),/Session only/);await open(f);await advanced(f);assert.ok(await f.isDisabled('#send'));
  await f.check('#sessionConsent');const saved=JSON.parse(await download(f,'send'));assert.equal(saved.records[0].status,'unknown');
  await wait(f,'attempt');assert.equal(mock.writes,1);assert.equal((await backup(f)).records[0].status,'submitted');pass();
  stage='Combined session backup round trip, opaque Hot and no journal at Cold';
  const shell=await ctx.newPage();await shell.addInitScript(()=>window.addEventListener('message',e=>{
    if(e.data?.event==='enter')window.receivedJournal=!!e.data.data?.journal;
  }));await shell.goto(shellUrl);
  async function switchMode(name) {
    await shell.click('#'+name);
    const frame=shell.locator('iframe[title="'+(name==='hot'?'Online wallet':'Offline signing')+'"]');
    await frame.waitFor();const t=await (await frame.elementHandle()).contentFrame();
    if(name==='hot') {
      await t.waitForFunction(()=>document.querySelector('#journalCount')?.textContent.includes('recorded'));
      assert.equal(await t.evaluate(()=>origin),'null');assert.match(await text(t,'storageMode'),/Session only/);
    } else await wait(t,'start');
    return t;
  }
  let hot=await switchMode('hot');await pick(hot,'importJournal',Buffer.from(JSON.stringify(saved)));
  await hot.waitForFunction(()=>document.querySelector('#journalCount').textContent.startsWith('1 recorded'));
  const cold=await switchMode('cold');assert.equal(await cold.evaluate(()=>window.receivedJournal),false);
  hot=await switchMode('hot');assert.equal(await hot.evaluate(()=>window.receivedJournal),true);
  assert.deepEqual((await backup(hot)).records,saved.records);assert.equal(mock.writes,1);
  report.combinedSha256=createHash('sha256').update(readFileSync(combined)).digest('hex');pass();
  stage='restored cursor cannot start replay, Full funding parent required';
  f=await start();await pick(f,'importJournal',Buffer.from(JSON.stringify(saved)));await f.waitForFunction(()=>document.querySelector('#journalCount').textContent.startsWith('1 recorded'));
  await open(f);await click(f,'verify');await wait(f,'replayReview');assert.ok(await f.isDisabled('#send'));assert.equal(mock.writes,0);assert.deepEqual(mock.scans,[source.query.startHash]);pass();
  stage='imported acceptance unverified, locked input excluded from spending and linked to TXID';
  f=await start();const claim=structuredClone(saved);Object.assign(claim.records[0],{status:'accepted',accepting:block});
  await pick(f,'importJournal',Buffer.from(JSON.stringify(claim)));await f.waitForFunction(()=>document.querySelector('#journalCount').textContent.startsWith('1 recorded'));
  assert.match(await text(f,'journalRows'),/Imported · Unverified claim/);assert.doesNotMatch(await text(f,'journalInfo'),/Selected-chain acceptance observed/);
  await open(f);await click(f,'discard');await click(f,'refresh');await wait(f,'lockedInputs');
  assert.equal(await text(f,'balance'),'1');assert.match(await text(f,'breakdown'),/Spendable · 0 TKAS/);
  assert.equal(await text(f,'lockedId'),id);assert.equal(await visible(f,'compose'),false);await click(f,'viewLocked');
  assert.equal(await f.inputValue('#journalRows'),id);assert.equal(mock.writes,0);pass();
  assert.equal(report.denied,0);report.status='PASS';
} catch(e) {report.failed=stage;console.error(e.message.slice(0,280),e.stack?.match(/n23\.mjs:\d+:\d+/g));process.exitCode=1;}
finally {await browser.close();console.log(JSON.stringify(report,null,2));}
