// Production template slot replacement against frozen ddcbd75 references. No HTML build required.
import {registerHooks} from 'node:module';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {slh_dsa_sha2_128s as slh} from '@noble/post-quantum/slh-dsa.js';
import {fillTemplate} from './template-slots.mjs';
import {readPublic} from './public-json.js';
import {reconstruct} from './reconstruct.js';
import {parseJson,jsonText} from '../../base/src/json.js';
import {JsonRpcClient} from '../../base/src/rpc.js';
import {sompiToKas} from '../../base/src/amount.js';
import {encodeAddress} from '../../base/src/address.js';
const baseline=JSON.parse(readFileSync(new URL('./v2-baseline.json',import.meta.url)));
const python=code=>execFileSync('python3',['-B','-c',code],{cwd:new URL('../',import.meta.url),maxBuffer:2**20});
const generate=pk=>python(`from wallet.transaction import descriptor\nimport sys\nsys.stdout.buffer.write(descriptor('testnet-10',bytes.fromhex('${pk}'))[1])`);
const publicData=name=>new Uint8Array(readFileSync(new URL(`../wallet/fixtures/testnet-10-under1/${name}.bin`,import.meta.url)));
const template=generate(baseline[0].pk), slots=fillTemplate(template,Buffer.from(publicData('pk')));
const definitions={template:template.toString('base64'),slots,redeemBytes:template.length};
registerHooks({resolve(id,context,next){
  if(id!=='wallet:template') return next(id,context);
  return {url:'data:text/javascript;base64,'+Buffer.from('export const {template,slots,redeemBytes}='+JSON.stringify(definitions)).toString('base64'),shortCircuit:true};
}});
const {plan,watchOf,readWatch,readCoins,readDraft,redeem,exportSigned,maxPayment}=await import('./payment.js');
const {classify,maxShape,canSpendMax,minimumInput,feeHint,estimateText}=await import('./policy.js');
const {fetchCoins}=await import('./network.js');
const {inspect,identify}=await import('./inspect.js');
const watch=watchOf(Buffer.from(baseline[1].pk,'hex'));
const recipient=encodeAddress(0,new Uint8Array(32).fill(17),'kaspatest');
const txid=Buffer.from(Array.from({length:32},(_,i)=>i)).toString('hex');
const intent=(w=watch,amount='100000000',payment='0.4',fee='0.2')=>({coin:{transactionId:txid,index:2,amount,spk:w.spk},recipient,payment,fee,sequence:'7'});
const parse=value=>readPublic(jsonText(value));
for(const [i,b] of baseline.entries()) test(`V2 reference ${i} · script, address, SPK, two digests`,()=>{
  const pk=Buffer.from(b.pk,'hex'),r=redeem(pk),w=watchOf(pk);
  assert.equal(Buffer.compare(r,generate(b.pk)),0);
  assert.equal(createHash('sha256').update(r).digest('hex'),b.redeemHash);
  assert.equal(w.address,b.address); assert.equal(w.spk,b.spk);
  assert.deepEqual(['0.4','0.8'].map(pay=>plan(w,intent(w,'100000000',pay)).digest),b.digests);
});
test('public signature · noble and independent reconstruction, negative mutations',async()=>{
  const pk=publicData('pk'),sig=publicData('signature'),m=publicData('digest');
  for(const [data,index] of [[null,0],[sig,0],[sig,16],[sig,220],[sig,3000],[sig,7855],[m,2],[pk,22]]) {
    if(data) data[index]^=1;
    assert.equal(slh.verify(sig,m,pk),!data); assert.equal(await reconstruct(pk,sig,m),!data);
    if(data) data[index]^=1;
  }
});
for(const [cost,expected] of [[17964600n,19780953n],[20000000n,21832160n]]) test(`Max spend boundary at ${cost} sompi`,()=>{
  assert.equal(maxShape().relayFloor,17964600n); assert.equal(minimumInput(cost),expected);
  for (const n of [10000000n,15000000n,19000000n,20000000n,expected-1n,expected,expected+1n,22000000n,50000000n,100000000n]) {
    assert.equal(canSpendMax(n,cost),n>=expected);
    const values=intent(watch,String(n),'',sompiToKas(cost));
    const build=()=>plan(watch,{...values,payment:maxPayment(values.coin,values.fee)});
    if(n<expected) assert.throws(build,/MASS_LIMIT|CHANGE/);
    else { const p=build(); assert.equal(p.change,0n); assert.equal(p.tx.outputs.length,1); assert.equal(p.pay,n-cost); }
  }
});
test('P2SH to P2PK list classification matches full mass checks near rounding boundaries',()=>{
  for(const fee of [1n,17964600n,17964601n,20000000n,24999999n,25000000n,25000001n]) {
    const min=minimumInput(fee)??21832160n;
    for(const v of [1n,fee,fee+1n,min-2n,min-1n,min,min+1n,2900000000000000000n])
      assert.equal(classify([{amount:String(v)}],fee).availableCount,canSpendMax(v,fee)?1:0);
  }
});
test('fees, storage, dangerous change and unsigned import fail closed',()=>{
  assert.equal(minimumInput(17964599n),null);
  assert.equal(canSpendMax(50000000n,17964600n,'p2sh'),false);
  for(const [pay,fee,error] of [['0.1','0.25000001',/CAP/],['0.2','0.17',/FLOOR/],['0.8','0.20000001',/CHANGE/],['0.58167841','0.2',/DUST/],['0.00000001','0.2',/MASS_LIMIT/],['0.400000001','0.2',/AMOUNT/]])
    assert.throws(()=>plan(watch,intent(watch,'100000000',pay,fee)),error);
  const p=plan(watch,intent(watch,'100000000','0.5816784'));
  assert.equal(p.change,21832160n); assert.equal(p.tx.outputs.length,2);
  const tx=parse(p.tx); tx.outputs[0].amount='58167841';tx.outputs[1].amount='21832159';
  assert.throws(()=>plan(watch,readDraft(tx,watch)),/DUST/);
});
test('older browser cancellation blocks node writes before connect and while connecting',async()=>{
  const client=new JsonRpcClient({url:'wss://example.invalid',allowedMethods:['submitTransaction']});
  let writes=0;
  client.connect=async()=>{client.ws={readyState:1,send:()=>writes++};};
  assert.throws(()=>client.call('submitTransaction',{},100,{signal:{aborted:true}}),/RPC_ABORTED/);
  const controller=new AbortController();
  Object.defineProperty(controller.signal,'throwIfAborted',{value:undefined});
  const sent=client.call('submitTransaction',{},100,{signal:controller.signal});
  controller.abort(new Error('cancelled'));
  await assert.rejects(sent,/cancelled/);assert.equal(writes,0);assert.equal(client.pending.size,0);
});
test('fee at or above the input cannot produce a payment or a zero output',()=>{
  for (const value of ['19999999','20000000']) {
    const v=intent(watch,value,'0.00000001');
    assert.throws(()=>maxPayment(v.coin,v.fee),/CHANGE/);
    assert.throws(()=>plan(watch,v),/CHANGE/);
  }
  assert.throws(()=>plan(watch,intent(watch,'100000000','0')),/AMOUNT/);
});
test('small amounts cannot be combined and exclusions do not count twice',()=>{
  const totals=classify([{amount:'10000000'},{amount:'10000000'},{amount:'30000000'},{amount:'40000000',isCoinbase:true},{amount:'50000000',covenantId:'ff'.repeat(32)}],20000000n);
  assert.deepEqual(totals,{balance:140000000n,available:30000000n,availableCount:1,limited:20000000n,limitedCount:2,excluded:90000000n,excludedCount:2});
});
function entries(n,w=watch) {
  return Array.from({length:n},(_,index)=>({address:w.address,outpoint:{transactionId:txid,index},utxoEntry:{amount:'100000000',blockDaaScore:1,scriptPublicKey:w.spk,isCoinbase:index===0,covenantId:index===1?'44'.repeat(32):null}}));
}
const mock=entries=>({call:async method=>{assert.equal(method,'getUtxosByAddresses');return {entries};}});
for(const n of [999,1000,1001,10000]) test(`address scan + last input + snapshot · ${n}`,async()=>{
  const rows=entries(n),rpc=mock(rows), live=await fetchCoins(rpc,watch);
  assert.equal(live.balance,BigInt(n)*100000000n); assert.equal(live.coins.length,n-2);
  const cold=readCoins(readPublic(jsonText({...watch,utxos:live.rows}),{snapshot:true}),watch);
  assert.deepEqual(cold,live.rows);
  assert.deepEqual((await fetchCoins(rpc,watch,rows.at(-1).outpoint)).coins,[cold.at(-1)]);
  assert.equal((await fetchCoins(rpc,watch,rows[1].outpoint)).coins.length,0);
});
test('oversize, duplicate outpoint, malicious RPC and JSON input',async()=>{
  await assert.rejects(fetchCoins(mock(entries(10001)),watch),/LIMIT/);
  const rows=entries(1001); rows.push(rows.at(-1));
  await assert.rejects(fetchCoins(mock(rows),watch,rows[2].outpoint),/UTXO/);
  for(const change of [{amount:0},{amount:'2900000000000000001'},{scriptPublicKey:'000051'},{isCoinbase:1},{covenantId:'x'}]) {
    const r=entries(3);Object.assign(r[2].utxoEntry,change);await assert.rejects(fetchCoins(mock(r),watch));
  }
  for(const input of ['{"amount":1,"amount":2}','{"pk":"x","p\\u006b":"y"}']) {
    assert.throws(()=>readPublic(input));assert.throws(()=>parseJson(input));
  }
  for (const value of ['['.repeat(12)+'0'+']'.repeat(12),' '.repeat(1048577),'1e3','-1','1.1']) assert.throws(()=>readPublic(value));
  assert.equal(readPublic('9007199254740993'),9007199254740993n);
  assert.throws(()=>readWatch({...watch,unknown:'<script>alert(1)</script>'}));
  assert.throws(()=>readCoins({...watch,utxos:[{...intent().coin,index:0n,unknown:0}]},watch));
  const tx=parse(plan(watch,intent()).tx); tx.inputs[0].transactionId='<img src=x onerror=alert(1)>';
  assert.throws(()=>plan(watch,readDraft(tx,watch)),/INDEX/);
  const client=new JsonRpcClient({url:'wss://example.invalid'});
  let reason; client.pending.set(1,{method:'getUtxosByAddresses',finish:e=>{reason=e;}});
  client.handleMessage(' '.repeat(8388609)); assert.equal(reason.message,'LIMIT');
});
test('node rate hints are bounded, rounded upward and never change the fee',async()=>{
  const p=plan(watch,intent());
  const hint=rate=>feeHint({call:async method=>{assert.equal(method,'getFeeEstimate');return {estimate:{normalBuckets:[{feerate:rate}]}};}});
  for(const r of [0,Infinity,1e20,-1,'999']) assert.equal(await hint(r),null);
  assert.equal(await feeHint({call:async()=>{throw Error('offline');}}),null);
  assert.match(estimateText(await hint(100),p),/0.179752 TKAS/);
  assert.match(estimateText(await hint(100.000001),p),/0.17975201 TKAS/);
  assert.match(estimateText(await hint(200),p),/Above the wallet cap/);
  assert.match(estimateText(await hint(1),p),/0.179752 TKAS/); assert.equal(p.cost,20000000n);
});
test('noble signature and both exports · 1001st target before verify and submit, complete reconstruction',async()=>{
  const {secretKey,publicKey}=slh.keygen(crypto.getRandomValues(new Uint8Array(48)));
  const w=watchOf(publicKey), rows=entries(1001,w), rpc=mock(rows);
  const v=intent(w);v.coin.index=1000;
  const p=plan(w,v), sig=slh.sign(Buffer.from(p.digest,'hex'),secretKey);secretKey.fill(0);
  const out=exportSigned(p,w,sig);
  assert.equal(p.tx.inputs[0].signatureScript,'');
  assert.notEqual(out.signed.outputs[0],p.tx.outputs[0]);
  for(const file of [out.signed,out.rpc]) {
    const raw=parse(file);assert.deepEqual(identify(raw),w);
    const live=await fetchCoins(rpc,w,v.coin);
    const fresh=await inspect(raw,w,live.coins);assert.equal(fresh.p.txId,p.txId);assert.equal(fresh.p.digest,p.digest);
  }
  const {coins}=await fetchCoins(rpc,w,v.coin);
  for(const mutate of [x=>x.storageMass++,x=>x.inputs[0].computeBudget++,x=>x.outputs[0].value++,x=>x.extra=true,
    x=>x.inputs[0].signatureScript='4e'+x.inputs[0].signatureScript.slice(2),x=>x.outputs.reverse()]) {
    const raw=parse(out.rpc);mutate(raw);await assert.rejects(inspect(raw,w,coins));
  }
  rows.pop();await assert.rejects(inspect(parse(out.rpc),w,(await fetchCoins(rpc,w,v.coin)).coins),/SPENT/);
});
