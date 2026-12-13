// One-time v0.1.2 TN10 acceptance only. Prepare, manual review, explicit single submit and observation are separate invocations.
// Spend 1 exercises standard live UTXO verification + read-only Watch changes observation.
// Spend 2 exercises manual historical input selection + advanced broadcast with ONLY getUtxosByAddresses returning 10,001 rows (LIMIT);
// all other RPC calls (identity, Full history, mempool, sink, single submitTransaction) hit the real TN10 node.
import {check,read,save,now,pins,sha,launch,click,download,pick,wait,text,reopen,scratch,reports} from './local.mjs';
import {visible} from '../browser/browser.mjs';
import {createRequire} from 'node:module';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {TN10} from '../../base/src/networks.js';
import {addressToSpk,spkToAddress} from '../../base/src/address.js';
import {spkText} from '../../base/src/spk.js';
import {parseJson,jsonText} from '../../base/src/json.js';
import {txFromRpc} from '../../base/src/rpc-dto.js';
import {referenceTxId} from '../../base/src/transaction.js';
import {JsonRpcClient} from '../../base/src/rpc.js';
import {assertNodeNetwork} from '../../base/src/node-identity.js';
import {acceptedAt,searchAccepted} from '../../base/src/acceptance.js';

check(scratch.startsWith('/dev/shm/slh-v012-'));
const {chromium}=createRequire(import.meta.url)(process.env.SLH_PLAYWRIGHT || 'playwright');
const watch=JSON.parse(read('public.json')),identity=JSON.parse(readFileSync(join(reports,'identity.json')));
check(watch.address===identity.address&&identity.html===pins.cold&&watch.network==='testnet-10');
const [action,num,approval]=process.argv.slice(2);check(['1','2'].includes(num));
const first=num==='1',label='spend-'+num,amount=first?'100000000':'50000000';
const record=(name,x)=>writeFileSync(join(reports,name+'.json'),jsonText(x)+'\n',{flag:'wx'});
const load=name=>parseJson(readFileSync(join(reports,name+'.json'),'utf8'));
const funding=load('funding');const recipient=funding.returnAddress;
const dest=addressToSpk(recipient,'kaspatest');check(spkToAddress(dest,'kaspatest')===recipient&&recipient!==watch.address);
const origin=first?funding:load('spend-1-accepted');
const op={transactionId:origin.txid,index:first?funding.index:1};
check(/^[0-9a-f]{64}$/.test(op.transactionId)&&Number.isSafeInteger(op.index)&&op.index>=0&&op.index<2**32);
if(!first)check(origin.nodes.length>=2&&origin.accepted===true&&origin.outputs[1].spk===watch.spk&&origin.outputs[1].amount===amount);
const point=op.transactionId+':'+op.index;
const outputs=[{amount:'30000000',spk:spkText(dest),covenant:null}];if(first)outputs.push({amount:'50000000',spk:watch.spk,covenant:null});
const expected={version:1,lockTime:'0',gas:'0',payload:'',subnetworkId:'00'.repeat(20),inputs:[{...op,amount,spk:watch.spk,sequence:'0',signatureScript:'',computeBudget:400}],outputs};
const node=TN10.nodes[0];const peers=[node,TN10.nodes[3],TN10.nodes[4]];
const fields=(f,id)=>f.locator('#'+id).evaluate(list=>Object.fromEntries([...list.querySelectorAll('dt')].map(k=>[k.textContent,k.nextElementSibling.firstChild.textContent])));
const details=async(f,id)=>{const t=await fields(f,id);check(t.Recipient===recipient&&t.Fee==='0.2 TKAS'&&t['Total spent']==='0.5 TKAS');
 if(id!=='details')check(t.Payment==='0.3 TKAS');else check(await text(f,'send')==='0.3');
 check(first?t.Change==='0.5 TKAS'&&t['Change address · This wallet']===watch.address:t.Change.startsWith('None'));};
const match=async(f,id)=>{const d=await fields(f,id);check(d.Outpoint===point&&d.Sequence==='0');return d['Local transaction ID'];};
let stage='init';

function buildOverflowBody(){
 const entry=i=>({address:watch.address,outpoint:{transactionId:'ab'.repeat(32),index:i},
  utxoEntry:{amount:100000000,blockDaaScore:1,scriptPublicKey:watch.spk,isCoinbase:false,covenantId:null}});
 let body='';
 for(let i=0;i<10001;i+=500) body+=(i?',':'')+Array.from({length:Math.min(500,10001-i)},(_,j)=>JSON.stringify(entry(i+j))).join(',');
 return body;
}
const overflowBody=first?null:buildOverflowBody();

const ALLOWED_READ=new Set(['getServerInfo','getBlockDagInfo','getSink','getSinkBlueScore','getFeeEstimate','getBlock',
 'getVirtualChainFromBlockV2','getVirtualChainFromBlock','getMempoolEntry','subscribe','unsubscribe','getUtxosByAddresses']);

async function openHot(fn,{wire=null,simulateLimit=false,watchFeed=false}={}){
 const file=resolve('slh-wallet','slh-wallet-hot.html');
 check(sha(readFileSync(file))===pins.hot);
 const url=pathToFileURL(file).href;
 const profileDir=join(scratch,'hot-profile');
 const context=await chromium.launchPersistentContext(profileDir,{
  executablePath:'/usr/bin/chromium',headless:true,downloadsPath:scratch,acceptDownloads:true,serviceWorkers:'block',
  env:{HOME:scratch,TMPDIR:scratch,PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--disable-breakpad','--disable-quic']
 });
 const methods=[];let writes=0,blocked=false,limitInjected=0;
 let watcherBrowser=null,watcherState=null;
 try{
  await context.route(/.*/,r=>r.request().url()===url?r.continue():r.abort());
  await context.routeWebSocket(/.*/,socket=>{
   if(socket.url()!==node){blocked=true;return socket.close();}
   const server=socket.connectToServer();
   socket.onMessage(raw=>{
    try{
     const req=parseJson(raw),{id,method,params}=req;
     methods.push(method);
     if(method==='submitTransaction'){
      check(wire!==null&&action==='submit'&&writes===0&&equal(params,{transaction:wire,allowOrphan:false}));
      save(label+'.attempt',now());writes++;
      server.send(raw);
      return;
     }
     check(ALLOWED_READ.has(method));
     if(method==='getUtxosByAddresses'){
      check(equal(params,{addresses:[watch.address]}));
      if(simulateLimit){
       limitInjected++;
       socket.send(`{"id":${id},"params":{"entries":[${overflowBody}]}}`);
       return;
      }
     }
     server.send(raw);
    }catch(e){console.error('WS block',e?.message);blocked=true;void socket.close();}
   });
  });

  if(watchFeed){
   watcherState={url:node,methods:[],notifications:0,removed:[],added:[],initialBalance:null,updatedBalance:null,subscribedText:null,denied:0};
   watcherBrowser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,
    env:{HOME:scratch,TMPDIR:scratch,PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},
    args:['--disable-background-networking','--disable-component-update','--disable-sync','--disable-breakpad','--disable-quic']});
   const wctx=await watcherBrowser.newContext({serviceWorkers:'block'});
   await wctx.route(/.*/,r=>r.request().url()===url?r.continue():r.abort());
   await wctx.routeWebSocket(/.*/,socket=>{
    if(socket.url()!==node){watcherState.denied++;return socket.close();}
    const server=socket.connectToServer();
    socket.onMessage(raw=>{
     try{
      const {method,params}=parseJson(raw);
      if(method==='submitTransaction'||!ALLOWED_READ.has(method)){watcherState.denied++;return socket.close();}
      watcherState.methods.push(method);
      server.send(raw);
     }catch{watcherState.denied++;void socket.close();}
    });
    server.onMessage(raw=>{
     try{
      const msg=parseJson(raw);
      if(msg.method==='utxosChangedNotification'||msg.params?.UtxosChanged){
       const ch=msg.params?.UtxosChanged??msg.params??{};
       watcherState.notifications++;
       for(const r of ch.removed??[]) watcherState.removed.push(`${r.outpoint?.transactionId}:${r.outpoint?.index}`);
       for(const a of ch.added??[]) watcherState.added.push({outpoint:`${a.outpoint?.transactionId}:${a.outpoint?.index}`,amount:String(a.utxoEntry?.amount)});
      }
     }catch{}
     socket.send(raw);
    });
   });
   const wp=await wctx.newPage();await wp.goto(url);const wf=wp.mainFrame();await wait(wf,'welcome');
   await pick(wf,'importWatch',read('public.json'));await wait(wf,'account');
   await click(wf,'follow');
   await wp.waitForFunction(()=>document.querySelector('#balance').textContent==='1'&&document.querySelector('#syncState').textContent.includes('Read-only feed'),{timeout:25000});
   watcherState.initialBalance=await text(wf,'balance');
   watcherState.subscribedText=await text(wf,'syncState');
   watcherState._page=wp;watcherState._frame=wf;
  }

  const page=context.pages()[0]??await context.newPage();
  await page.goto(url);const f=page.mainFrame();await wait(f,'welcome');
  await page.waitForFunction(()=>document.querySelector('#storageMode').textContent.startsWith('Persistent journal'));
  check(await f.locator('#node').inputValue()===node);
  const answer=await fn(f,{methods,getLimitInjected:()=>limitInjected,watcherState});
  check(!blocked&&writes===(wire?1:0));
  if(watcherState){
   const wp=watcherState._page,wf=watcherState._frame;
   try{
    await wp.waitForFunction(()=>document.querySelector('#balance').textContent==='0.5',{timeout:20000});
    watcherState.updatedBalance=await text(wf,'balance');
   }catch{watcherState.updatedBalance=await text(wf,'balance');}
   await click(wf,'follow');
   delete watcherState._page;delete watcherState._frame;
   check(watcherState.denied===0&&!watcherState.methods.includes('submitTransaction'));
  }
  return {...answer,limitInjected,watcherState};
 }finally{
  if(watcherBrowser) await watcherBrowser.close();
  await context.close();
 }
}

async function prepare(){
 check(!existsSync(join(scratch,label+'.attempt'))&&!existsSync(join(scratch,label+'.rpc')));
 stage=first?'live-input':'manual-historical-input';
 const draft=await openHot(async(f,{methods,getLimitInjected})=>{
  const storageMode=await text(f,'storageMode');
  const initialJournalCount=await text(f,'journalCount');
  await pick(f,'importWatch',read('public.json'));await wait(f,'account');check(await text(f,'address')===watch.address);
  let coin,estimate,limitNotice=null,manualWarning=null;
  if(first){
   await click(f,'refresh');await wait(f,'compose');check(await text(f,'outpoint')===point);
   const snapshot=JSON.parse(await download(f,'snapshot'));
   coin=snapshot.utxos.find(u=>u.transactionId===op.transactionId&&u.index===op.index);
   check(coin.amount===amount&&coin.spk===watch.spk&&!coin.isCoinbase&&coin.covenantId===null);
   estimate=await text(f,'estimate');
  }else{
   check(initialJournalCount.startsWith('1 recorded'));
   // First verify full address scan fails cleanly on 10,001 rows and hides balance.
   await click(f,'refresh');await wait(f,'notice',15000);
   limitNotice=await text(f,'notice');
   check(limitNotice.includes('10,000 entries')&&await text(f,'balance')==='—');
   // Now use manual single historical output backed by real TN10 Full record.
   await f.locator('#manual summary').click();
   await f.fill('#sourceId',op.transactionId);
   await f.fill('#sourceIndex',String(op.index));
   await f.fill('#sourceBlock',origin.accepting);
   for(let attempt=1;attempt<=8;attempt++){
    await click(f,'loadOne');
    await f.waitForFunction(()=>!document.querySelector('#compose').hidden||!document.querySelector('#notice').hidden,{timeout:25000});
    if(await visible(f,'compose')) break;
    const msg=await text(f,'notice');
    check(msg.includes('Chain view changed')&&attempt<8);
    await new Promise(r=>setTimeout(r,400));
   }
   check(await text(f,'balance')==='—'&&await text(f,'outpoint')===point);
   manualWarning=await text(f,'manualWarning');
   check(manualWarning.includes(origin.accepting)&&manualWarning.includes('Current UTXO availability not verified'));
   coin={...op,amount,spk:watch.spk,isCoinbase:false,covenantId:null};
   estimate=await text(f,'estimate');
  }
  stage='draft';await f.fill('#to',recipient);if(first)await f.fill('#pay','0.3');else await click(f,'max');
  check(await f.locator('#pay').inputValue()==='0.3'&&await f.locator('#fee').inputValue()==='0.2');
  await click(f,'prepare');await wait(f,'draftBox');await details(f,'draftInfo');
  const txid=await match(f,'draftInfoDetails');const data=await download(f,'exportDraft');check(equal(JSON.parse(data),expected));
  return {coin,txid,data,methods:[...methods],estimate,storageMode,initialJournalCount,limitNotice,manualWarning,limitInjected:getLimitInjected()};
 },{simulateLimit:!first});
 stage='offline-review';const b=await launch('cold');let rpcBytes,signed,digest;
 try{
  const f=await reopen(b);await pick(f,'loadDraft',draft.data);await wait(f,'check');await details(f,'details');
  check(await match(f,'technical')===draft.txid);const d=await fields(f,'technical');check(d['Compute budget']==='400 CBU');digest=d['Message digest'];
  stage='offline-sign';await click(f,'sign');await wait(f,'result',120000);check((await fields(f,'receipt'))['Local transaction ID']===draft.txid);
  signed=JSON.parse(await download(f,'vmFile'));rpcBytes=await download(f,'rpcFile');await click(f,'lockNow');
 }finally{await b.browser.close();}
 stage='canonical-witness';const wire=parseJson(rpcBytes.toString()),tx=txFromRpc(wire),hex=tx.inputs[0].signatureScript;
 check(equal({...signed,inputs:[{...signed.inputs[0],signatureScript:''}]},expected)&&signed.inputs[0].signatureScript===hex);
 check(referenceTxId(tx)===draft.txid&&hex.length===179246&&tx.inputs[0].computeBudget===400);
 const witness=Buffer.from(hex,'hex');check(witness[0]===77&&witness.readUInt16LE(1)===7856&&witness[7859]===78&&witness.readUInt32LE(7860)===81759);
 stage='VM';const vm=JSON.parse(execFileSync('vm/vm-probe',['check','-'],{input:JSON.stringify({...signed,storageMass:String(tx.storageMass)}),stdio:['pipe','pipe','pipe']}));
 check(vm.ok===true&&vm.vmOk===true&&vm.txId===draft.txid&&vm.mass.storageMatches&&vm.inputs[0].usedUnits<=2589626);
 const review={at:now(),version:'0.1.2',base:'3fa34331360e94a455a7c532f7864d8f6fe980ae',network:'testnet-10',
  mode:first?'standard':'advanced-simulated-limit',pins,node,methods:draft.methods,estimate:draft.estimate,
  storageMode:draft.storageMode,initialJournalCount:draft.initialJournalCount,limitNotice:draft.limitNotice,
  manualWarning:draft.manualWarning,limitInjected:draft.limitInjected,
  txid:draft.txid,input:draft.coin,recipient,outputs,feeSompi:'20000000',computeBudget:400,max:!first,
  digest,signatureSHA256:sha(witness.subarray(3,7859)),redeemSHA256:sha(witness.subarray(7864)),rpcSHA256:sha(rpcBytes),vm};
 if(!first)check(review.redeemSHA256===load('spend-1-review').redeemSHA256);
 save(label+'.rpc',rpcBytes);record(label+'-review',review);console.log(jsonText(review));
}

async function submit(){
 const review=load(label+'-review');check(approval===review.txid&&equal(review.outputs,outputs)&&review.recipient===recipient&&review.vm.ok);
 const raw=read(label+'.rpc'),wire=parseJson(raw.toString());check(sha(raw)===review.rpcSHA256&&referenceTxId(txFromRpc(wire))===approval);
 check(!existsSync(join(scratch,label+'.attempt'))&&!existsSync(join(reports,label+'-submitted.json')));
 stage='hot-reconstruct';
 const res=await openHot(async(f,{methods,getLimitInjected})=>{
  const storageMode=await text(f,'storageMode');
  const beforeJournalCount=await text(f,'journalCount');
  await pick(f,'importSigned',raw);await wait(f,'broadcast');check(await text(f,'address')===watch.address);
  if(!first){
   await f.locator('#broadcast details').first().evaluate(d=>d.open=true);
   await f.fill('#accepting',origin.accepting);
  }
  for(let attempt=1;attempt<=8;attempt++){
   await click(f,'verify');
   await f.waitForFunction(()=>!document.querySelector('#approval').hidden||!document.querySelector('#notice').hidden,{timeout:25000});
   if(await visible(f,'approval')) break;
   const msg=await text(f,'notice');
   console.error('verify attempt',attempt,msg);
   check(!first&&(msg.includes('Chain view changed')||msg.includes('Could not verify the previous output'))&&attempt<8);
   await new Promise(r=>setTimeout(r,400));
  }
  await details(f,'paymentInfo');check(await match(f,'paymentInfoDetails')===approval);
  const verifyNote=await text(f,'verifyNote');
  let sourceProof=null;
  if(first){
   check(!await visible(f,'advancedReview'));
   check((await text(f,'send')).startsWith('Confirm broadcast')&&await f.locator('#send').isEnabled());
  }else{
   check(await visible(f,'advancedReview'));
   check(verifyNote==='Signature verified locally; current UTXO availability not verified');
   sourceProof=await fields(f,'sourceProof');
   check(sourceProof.Outpoint===point&&sourceProof['Transaction ID']===approval&&sourceProof['Previous output · TN10 Full']===origin.accepting&&sourceProof['Address scan']==='Capacity exceeded');
   check(await f.isDisabled('#send'));
   await f.check('#advancedConsent');
   check((await text(f,'send')).startsWith('Confirm advanced broadcast')&&await f.locator('#send').isEnabled());
  }
  stage='one-submit';await click(f,'send');
  await f.waitForFunction(()=>!document.querySelector('#attempt').hidden||!document.querySelector('#notice').hidden,{timeout:65000});
  if(!await visible(f,'attempt')) { console.error('send notice:',await text(f,'notice')); check(false); }
  const attemptText=await text(f,'attempt');
  const journal=JSON.parse(await download(f,'exportJournal'));
  check(journal.format==='slh-pay-v2-journal-2'&&journal.network==='testnet-10'&&journal.part===1&&journal.parts===1);
  const row=journal.records.find(r=>r.txid===approval);
  check(row&&row.outpoint===point&&journal.records.length===(first?1:2));
  return {methods:[...methods],storageMode,beforeJournalCount,verifyNote,sourceProof,attemptText,journalCount:journal.records.length,row,journal,limitInjected:getLimitInjected()};
 },{wire,simulateLimit:!first,watchFeed:first});
 const data={at:now(),mode:first?'standard':'advanced-simulated-limit',pins,node,methods:res.methods,storageMode:res.storageMode,
  beforeJournalCount:res.beforeJournalCount,verifyNote:res.verifyNote,sourceProof:res.sourceProof,attemptText:res.attemptText,
  limitInjected:res.limitInjected,journalCount:res.journalCount,row:res.row,watchDelta:res.watcherState??null};
 record(label+'-submitted',data);console.log(jsonText(data));
}

async function locate(c,id,cursor){
 for(let n=0;n<6;n++){
  try{const result=await searchAccepted(c,id,cursor);if(result.accepting)return result.accepting;}catch{}
  await new Promise(r=>setTimeout(r,1800));
 }
 const reply=await fetch(TN10.rest+'/transactions/'+id+'?inputs=false&outputs=false',{signal:AbortSignal.timeout(12000),redirect:'error'});
 const hint=await reply.json();check(hint.transaction_id===id&&hint.is_accepted===true);return hint.accepting_block_hash;
}

async function observe(){
 stage='node-observation';const review=load(label+'-review'),submitted=load(label+'-submitted');const wire=read(label+'.rpc');
 check(review.rpcSHA256===sha(wire)&&submitted.row.txid===review.txid);const expectedTx=txFromRpc(parseJson(wire.toString()));
 const nodes=[];let accepting;
 for(const url of peers){
  const c=new JsonRpcClient({url,timeoutMs:25000});let hit,info;
  try{
   info=await assertNodeNetwork(c,TN10.networkId);accepting??=await locate(c,review.txid,submitted.row.cursor);
   for(let n=1;n<=8;n++)try{hit=await acceptedAt(c,review.txid,accepting);break;}catch(e){if(n===8)throw e;await new Promise(r=>setTimeout(r,850));}
  }catch{console.error('No Full observation',new URL(url).hostname);continue;}finally{c.close();}
  stage='Full-record-match';check(equal(hit.tx,expectedTx)&&hit.txid===review.txid&&hit.inputs.length===1);
  check(hit.inputs[0]?.value===BigInt(amount)&&hit.inputs[0].spk===watch.spk&&hit.inputs[0].covenantId===null);
  check(hit.computeMass===null||hit.computeMass===BigInt(review.vm.mass.compute));
  const data={url,info,utc:now(),...hit};const path=join(reports,label+'-'+new URL(url).hostname+'.json');
  if(!existsSync(path))writeFileSync(path,jsonText(data)+'\n',{flag:'wx'});
  const {tx,inputs,...entry}=data;nodes.push(entry);console.log(jsonText(entry));
 }
 check(nodes.length>=2);record(label+'-accepted',{...review,accepted:true,accepting,nodes});
}

try{if(action==='prepare')await prepare();else if(action==='submit')await submit();else if(action==='observe')await observe();else check(false);}
catch(e){console.error('FAIL',stage,e.name,e.message,e.stack?.match(/live-n23\.mjs:\d+:\d+/g));process.exitCode=1;}
