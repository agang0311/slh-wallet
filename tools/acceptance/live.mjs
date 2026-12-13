// One-time TN10 acceptance only. Prepare, manual review, explicit single submit and observation are separate invocations.
import {check,read,save,now,pins,sha,launch,click,download,pick,wait,text,reopen,scratch,reports} from './local.mjs';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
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
// Historical 0.1.1 runner. Its receipt schema and RPC allowlist only cover the standard path.
check(scratch.startsWith('/dev/shm/slh-v011-'));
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
async function hot(fn,wire=null){
 const {browser,url}=await launch('hot');const methods=[];let writes=0,blocked=false;
 try{
  const c=await browser.newContext({acceptDownloads:true,serviceWorkers:'block'});
  await c.route(/.*/,r=>r.request().url()===url?r.continue():r.abort());
  await c.routeWebSocket(/.*/,socket=>{
   if(socket.url()!==node){blocked=true;return socket.close();}
   const server=socket.connectToServer();
   socket.onMessage(raw=>{
    try{
     const {method,params}=parseJson(raw);methods.push(method);
     if(method==='submitTransaction'){
      check(wire!==null&&action==='submit'&&writes===0&&equal(params,{transaction:wire,allowOrphan:false}));
      save(label+'.attempt',now());writes++;
     }else if(method==='getUtxosByAddresses')check(equal(params,{addresses:[watch.address]}));
     else check(['getServerInfo','getBlockDagInfo','getSink','getFeeEstimate'].includes(method)&&equal(params,{}));
     server.send(raw);
    }catch{blocked=true;void socket.close();}
   });
  });
  const page=await c.newPage();await page.goto(url);const f=page.mainFrame();await wait(f,'welcome');
  check(await f.locator('#node').inputValue()===node);const answer=await fn(f,methods);check(!blocked&&writes===(wire?1:0));return answer;
 }finally{await browser.close();}
}
async function prepare(){
 check(!existsSync(join(scratch,label+'.attempt'))&&!existsSync(join(scratch,label+'.rpc')));
 stage='live-input';const draft=await hot(async(f,methods)=>{
  await pick(f,'importWatch',read('public.json'));await wait(f,'account');check(await text(f,'address')===watch.address);
  await click(f,'refresh');await wait(f,'compose');check(await text(f,'outpoint')===point);
  const snapshot=JSON.parse(await download(f,'snapshot'));const coin=snapshot.utxos.find(u=>u.transactionId===op.transactionId&&u.index===op.index);
  check(coin.amount===amount&&coin.spk===watch.spk&&!coin.isCoinbase&&coin.covenantId===null);
  stage='draft';await f.fill('#to',recipient);if(first)await f.fill('#pay','0.3');else await click(f,'max');
  check(await f.locator('#pay').inputValue()==='0.3'&&await f.locator('#fee').inputValue()==='0.2');
  await click(f,'prepare');await wait(f,'draftBox');await details(f,'draftInfo');
  const txid=await match(f,'draftInfoDetails');const data=await download(f,'exportDraft');check(equal(JSON.parse(data),expected));
  return {coin,txid,data,methods,estimate:await text(f,'estimate')};
 });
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
 const review={at:now(),version:'0.1.1',base:'ddcbd75a68aef9519fa0681788bb233b4ea3e520',network:'testnet-10',pins,node,methods:draft.methods,estimate:draft.estimate,
  txid:draft.txid,input:draft.coin,recipient,outputs,feeSompi:'20000000',computeBudget:400,max:!first,digest,signatureSHA256:sha(witness.subarray(3,7859)),redeemSHA256:sha(witness.subarray(7864)),rpcSHA256:sha(rpcBytes),vm};
 if(!first)check(review.redeemSHA256===load('spend-1-review').redeemSHA256);
 save(label+'.rpc',rpcBytes);record(label+'-review',review);console.log(jsonText(review));
}
async function submit(){
 const review=load(label+'-review');check(approval===review.txid&&equal(review.outputs,outputs)&&review.recipient===recipient&&review.vm.ok);
 const raw=read(label+'.rpc'),wire=parseJson(raw.toString());check(sha(raw)===review.rpcSHA256&&referenceTxId(txFromRpc(wire))===approval);
 check(!existsSync(join(scratch,label+'.attempt'))&&!existsSync(join(reports,label+'-submitted.json')));
 stage='hot-reconstruct';await hot(async(f,methods)=>{
  await pick(f,'importSigned',raw);await wait(f,'broadcast');check(await text(f,'address')===watch.address);
  await click(f,'verify');await wait(f,'approval');await details(f,'paymentInfo');check(await match(f,'paymentInfoDetails')===approval);
  check((await text(f,'send')).startsWith('Confirm broadcast')&&await f.locator('#send').isEnabled());
  stage='one-submit';await click(f,'send');await wait(f,'attempt',65000);
  const journal=JSON.parse(await download(f,'exportJournal'));const [row]=journal.records;
  check(row.txid===approval&&row.outpoint===point&&journal.records.length===1);
  const data={at:now(),node,methods,row};record(label+'-submitted',data);console.log(jsonText(data));
 },wire);
}
async function locate(c,id,cursor){
 for(let n=0;n<4;n++){
  try{const result=await searchAccepted(c,id,cursor);if(result.accepting)return result.accepting;}catch{}
  await new Promise(r=>setTimeout(r,1600));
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
   for(let n=1;n<=6;n++)try{hit=await acceptedAt(c,review.txid,accepting);break;}catch(e){if(n===6)throw e;await new Promise(r=>setTimeout(r,750));}
  }catch{console.error('No Full observation',new URL(url).hostname);continue;}finally{c.close();}
  stage='Full-record-match';check(equal(hit.tx,expectedTx)&&hit.txid===review.txid&&hit.inputs.length===1);
  check(hit.inputs[0]?.value===BigInt(amount)&&hit.inputs[0].spk===watch.spk&&hit.inputs[0].covenantId===null);
  check(hit.computeMass===null||hit.computeMass===BigInt(review.vm.mass.compute));
  const data={url,info,utc:now(),...hit};const path=join(reports,label+'-'+new URL(url).hostname+'.json');
  if(!existsSync(path))writeFileSync(path,jsonText(data)+'\n',{flag:'wx'});
  const {tx,inputs,...entry}=data;nodes.push(entry);console.log(jsonText(entry));if(nodes.length>=2)break;
 }
 check(nodes.length>=2);record(label+'-accepted',{...review,accepted:true,accepting,nodes});
}
try{if(action==='prepare')await prepare();else if(action==='submit')await submit();else if(action==='observe')await observe();else check(false);}
catch(e){console.error('FAIL',stage,e.name,e.stack?.match(/live\.mjs:\d+:\d+/g));process.exitCode=1;}
