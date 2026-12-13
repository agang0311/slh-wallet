// Existing public TN10 evidence only. No key generation, signing or submit RPC.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {registerHooks} from 'node:module';
import {fillTemplate} from './template-slots.mjs';
import {readPublic} from './public-json.js';
import {jsonText,parseJson} from '../../base/src/json.js';
import {txFromRpc,txToRpc} from '../../base/src/rpc-dto.js';
import {referenceTxId} from '../../base/src/transaction.js';
import {RpcError} from '../../base/src/rpc.js';

const read=path=>readFileSync(new URL(path,import.meta.url));
const v2=JSON.parse(execFileSync('python3',['-B','template.py'],{cwd:new URL('.',import.meta.url)}));
const script=Buffer.from(v2.redeem,'hex');
const slots=fillTemplate(script,read('../wallet/fixtures/testnet-10-under1/pk.bin'));
const defs={slots,template:script.toString('base64'),redeemBytes:script.length};
registerHooks({resolve(id,context,next){
  if(id!=='wallet:template') return next(id,context);
  const code='export const {template,slots,redeemBytes}='+JSON.stringify(defs);
  return {url:'data:text/javascript;base64,'+Buffer.from(code).toString('base64'),shortCircuit:true};
}});
const {reviewSigned,selectPrevout,checkLivePrevout}=await import('./prevout.js');
const {verifySignedWithPrevout,identify,inspect}=await import('./inspect.js');
const {nodes,status,withNode}=await import('./network.js');
const {validateCoins}=await import('./coins.js');
const {plan}=await import('./payment.js');
const {MAX_COINS}=await import('./policy.js');
const evidence=name=>parseJson(read(`../../evidence/followup/${name}.json`).toString());
const [fund,spend,change]=[0,1,2].map(i=>evidence(`repeat-vector-10.kaspa.green-${i}`));
const rawOf=record=>readPublic(jsonText(txToRpc(txFromRpc(record.acceptedTransaction))));
const raw=rawOf(spend),watch=identify(raw),review=evidence('spend-1-review');
const coin=review.input,op={transactionId:coin.transactionId,index:coin.index};
const accepting=fund.chainBlockHeader.hash,zero='0'.repeat(64),cursor='a'.repeat(64);
const addressMethod='getUtxosByAddresses';
const entry=(patch={})=>({address:watch.address,outpoint:{...op},utxoEntry:{amount:coin.amount,
  scriptPublicKey:coin.spk,blockDaaScore:100,isCoinbase:false,covenantId:null,...patch}});
const limit=()=>{throw new Error('LIMIT');};
const miss=()=>{throw new RpcError('getMempoolEntry',`Transaction ${op.transactionId} not found`);};
const page=(hashes=[])=>({removedChainBlockHashes:[],addedChainBlockHashes:hashes,
  acceptedTransactionIds:hashes.map(acceptingBlockHash=>({acceptingBlockHash,acceptedTransactionIds:[]}))});
function mock({entries=[entry()],record=fund,chain=true,pool=miss,scan=()=>page(),removed=[],tip=cursor}={}) {
  const methods=[];
  const rpc={methods,withChainRead:task=>task(rpc),async call(method,params) {
    methods.push(method);
    const {chainBlockHeader:header,acceptedTransaction:tx}=record;
    switch(method) {
      case addressMethod: return {entries:typeof entries==='function'?entries():entries};
      case 'getBlock': return {block:{header:params.hash===cursor?{hash:cursor,blueScore:header.blueScore}:header,
        verboseData:{isChainBlock:chain,selectedParentHash:record.query.startHash}}};
      case 'getSink': return {sink:tip};
      case 'getSinkBlueScore': return {blueScore:header.blueScore+10};
      case 'getVirtualChainFromBlockV2':
        assert.equal(params.dataVerbosityLevel,'Full'); assert.equal(params.startHash,record.query.startHash);
        return {removedChainBlockHashes:removed,addedChainBlockHashes:[header.hash],
          chainBlockAcceptedTransactions:[{chainBlockHeader:header,acceptedTransactions:[tx]}]};
      case 'getVirtualChainFromBlock': return scan(params);
      case 'getMempoolEntry': assert.equal(params.includeOrphanPool,true); return pool();
      default: assert.fail(`unexpected RPC ${method}`);
    }
  }};
  return rpc;
}
function signedFile() {
  const input={...op,index:BigInt(op.index),amount:coin.amount,spk:coin.spk,sequence:'0',
    signatureScript:raw.inputs[0].signatureScript,computeBudget:400n};
  return {version:1n,inputs:[input],outputs:review.outputs,gas:'0',lockTime:'0',payload:'',subnetworkId:raw.subnetworkId};
}

test('restore anchors a new scan before funding even when live verification works',async()=>{
  const result=await reviewSigned(mock(),raw,watch,{accepting,restore:true});
  assert.equal(result.anchor,fund.query.startHash);assert.equal(result.advanced,false);
  await assert.rejects(reviewSigned(mock({chain:false}),raw,watch,{accepting,restore:true}),/PREVOUT/);
  await assert.rejects(reviewSigned(mock({entries:[entry({amount:'99999999'})]}),raw,watch,{accepting,restore:true}),/UTXO/);
});
test('shared validator checks excluded and non-target rows and keeps exact totals',()=>{
  const a=entry(),b=entry({isCoinbase:true}); b.outpoint.index=1;
  assert.deepEqual(validateCoins([a,b],watch,op),{rows:[coin],coins:[coin],count:2,balance:200000000n});
  assert.deepEqual(validateCoins([a,b],watch,b.outpoint).coins,[]);
  assert.throws(()=>validateCoins([a,b,b],watch,op),/UTXO/);
  delete b.utxoEntry.covenantId;
  assert.throws(()=>validateCoins([a,b],watch,op),/UTXO/);
});

test('recorded V2 signed file and RPC verify independently with live or historical output',async()=>{
  for(const file of [raw,signedFile()]) {
    const local=await verifySignedWithPrevout(file,coin,watch);
    assert.deepEqual(await inspect(file,watch,[coin]),local);
    await assert.rejects(inspect(file,watch,[]),/SPENT/);
    assert.equal(local.p.txId,review.txid); assert.equal(local.p.digest,review.digest);
    const rpc=mock(),live=await reviewSigned(rpc,file,watch,{accepting});
    assert.deepEqual(rpc.methods,[addressMethod]);
    assert.deepEqual(live.coin,coin); assert.equal(live.advanced,false); assert.equal(live.source,'live');
    assert.equal(live.accepting,null); assert.equal(live.reason,null);
    const large=mock({entries:new Array(MAX_COINS+1)});
    const full=await reviewSigned(large,file,watch,{accepting});
    assert.deepEqual(full.coin,coin); assert.equal(full.advanced,true); assert.equal(full.reason,'LIMIT');
    assert.equal(full.source,'full'); assert.equal(full.accepting,accepting); assert.ok(Date.parse(full.observedAt));
    assert.deepEqual(full.rpc,local.rpc); assert.deepEqual(full.p,live.p);
    assert.deepEqual(large.methods,[addressMethod,'getBlock','getSinkBlueScore','getVirtualChainFromBlockV2']);
  }
  const second=await reviewSigned(mock({record:spend,entries:limit}),rawOf(change),watch,{accepting:spend.chainBlockHeader.hash});
  assert.equal(second.coin.index,1); assert.equal(second.coin.amount,'50000000');
  assert.equal(second.p.txId,change.acceptedTransaction.verboseData.transactionId);
});

test('manual selection checks Full even with live UTXO, ignores supplied claims, and can reproduce the draft',async()=>{
  for (const entries of [[entry()],limit]) {
    const result=await selectPrevout(mock({entries}),watch,{...op,index:'0',amount:'1',spk:'000051'},{accepting});
    assert.equal(result.source,'full'); assert.deepEqual(result.coin,coin); assert.equal(result.advanced,entries===limit);
    assert.equal(plan(watch,{coin:result.coin,recipient:review.recipient,payment:'0.3',fee:'0.2',sequence:'0'}).digest,review.digest);
  }
  for(const index of ['',null,'00','0.0',' 0','1e0','-1','4294967296',-1,1.1])
    await assert.rejects(selectPrevout(mock(),watch,{...op,index},{accepting}),/INDEX/);
  await assert.rejects(selectPrevout(mock(),watch,{...op,transactionId:'a'},{accepting}),/INDEX/);
  await assert.rejects(selectPrevout(mock(),watch,{...op,index:2},{accepting}),/PREVOUT/);
  const changed={...mock(),guardChain(){throw Error('CHAIN_READ_CHANGED');}};
  await assert.rejects(selectPrevout(changed,watch,op,{accepting}),/CHAIN_READ_CHANGED/);
  await assert.rejects(selectPrevout(mock(),watch,{...op,index:1},{accepting}),/UTXO/);
});

test('live missing, mismatch, ineligible and malformed data all block both paths',async()=>{
  for(const [entries,state,error] of [[[],'missing',/SPENT/],[[entry({amount:1})],'mismatch',/UTXO/],
    [[entry({scriptPublicKey:'000051'})],'mismatch',/UTXO/],[[entry({isCoinbase:true})],'ineligible',/COIN/],
    [[entry({covenantId:zero})],'ineligible',/COIN/],[[entry({covenantId:undefined})],'mismatch',/UTXO/],
    [[entry(),entry()],'mismatch',/UTXO/]]) {
    assert.equal((await checkLivePrevout(mock({entries}),watch,op,coin)).status,state);
    const rpc=mock({entries});
    await assert.rejects(reviewSigned(rpc,signedFile(),watch,{accepting}),error);
    assert.deepEqual(rpc.methods,[addressMethod]);
    await assert.rejects(selectPrevout(mock({entries}),watch,op,{accepting}),error);
  }
  for(const entries of [null,[entry({isCoinbase:undefined})],[entry({amount:'x'})],[entry({covenantId:'bad'})]])
    await assert.rejects(reviewSigned(mock({entries}),raw,watch,{accepting}));
});

test('only a specific missing index or capacity error allows the Full fallback',async()=>{
  const message='Method unavailable. Run the node with the --utxoindex argument.';
  for(const rpc of [{...mock(),hasUtxoIndex:false},mock({entries:()=>{throw new RpcError(addressMethod,{message});}})]) {
    const result=await reviewSigned(rpc,raw,watch,{accepting});
    assert.equal(result.advanced,true); assert.equal(result.reason,'NODE_UTXO_INDEX_REQUIRED');
  }
  for(const e of [new RpcError('getServerInfo',message),new RpcError(addressMethod,message+'?'),
    new RpcError(addressMethod,'LIMIT'),...['RPC_TIMEOUT','NODE_DISCONNECTED','NETWORK','RPC_FRAME','RPC_ABORTED',
      'COINS_WORKER','COINS_WORKER_TIMEOUT','JSON_DEPTH','NODE_UTXO_INDEX_REQUIRED'].map(m=>Error(m))]) {
    const rpc=mock({entries:()=>{throw e;}});
    await assert.rejects(reviewSigned(rpc,raw,watch,{accepting}),e);
    assert.deepEqual(rpc.methods,[addressMethod]);
  }
  await assert.rejects(reviewSigned({...mock(),withUtxoRead:limit},raw,watch,{accepting}),/LIMIT/);
});

test('mandatory eligibility and exact Full txid, including omitted fields, coinbase and covenant binding',async()=>{
  for (const change of [{covenantId:undefined},{isCoinbase:undefined},{isCoinbase:true},{covenantId:zero}])
    await assert.rejects(verifySignedWithPrevout(raw,{...coin,...change},watch),/COIN/);
  for (const mutate of [tx=>delete tx.outputs[0].covenant,tx=>tx.outputs[0].value++,tx=>tx.outputs[0].scriptPublicKey='000051',
    tx=>tx.verboseData.transactionId=zero,tx=>delete tx.subnetworkId,tx=>tx.outputs[0].covenantId=zero]) {
    const record=structuredClone(fund); mutate(record.acceptedTransaction);
    await assert.rejects(reviewSigned(mock({record,entries:limit}),raw,watch,{accepting}),/PREVOUT/);
  }
  for (const mutate of [tx=>tx.subnetworkId='01'+'00'.repeat(19),tx=>tx.inputs=[],
    tx=>tx.outputs[0].covenant={authorizingInput:0,covenantId:zero}]) {
    const record=structuredClone(fund),tx=record.acceptedTransaction; mutate(tx);
    const transactionId=tx.verboseData.transactionId=referenceTxId(txFromRpc(tx));
    const forged={...coin,transactionId,isCoinbase:false,covenantId:null};
    await assert.rejects(selectPrevout(mock({record,entries:limit}),watch,forged,{accepting}),/COIN/);
  }
  for (const options of [{chain:false},{removed:[zero]}])
    await assert.rejects(reviewSigned(mock({...options,entries:limit}),raw,watch,{accepting}),/PREVOUT/);
});

test('REST provides only a locator. Explicit hash disables REST and is never silently replaced',async t=>{
  let calls=0;
  const hint={is_accepted:true,transaction_id:op.transactionId,accepting_block_hash:accepting,amount:'1',isCoinbase:true};
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls++; assert.equal(options.credentials,'omit'); assert.ok(url.includes(`/transactions/${op.transactionId}?`));
    return new Response(JSON.stringify(hint));
  });
  for(const value of [zero,'abc',1]) await assert.rejects(selectPrevout(mock(),watch,op,{accepting:value}),/PREVOUT/);
  assert.equal(calls,0);
  const verified=await selectPrevout(mock({entries:limit}),watch,op,{accepting:''});
  assert.equal(calls,1); assert.deepEqual(verified.coin,coin);
  await assert.rejects(selectPrevout(mock({chain:false}),watch,op),/PREVOUT/);
  hint.transaction_id=zero;
  await assert.rejects(selectPrevout(mock(),watch,op),/PREVOUT/);
});

test('advanced path rejects altered signatures, transaction structure and imported qualification claims',async()=>{
  for(const mutate of [t=>t.inputs[0].amount='100000001',t=>t.inputs[0].spk='000051',t=>t.inputs[0].index++,
    t=>t.inputs[0].transactionId=zero,t=>t.inputs[0].computeBudget++,t=>t.inputs[0].isCoinbase=false,
    t=>t.inputs[0].covenantId=null,t=>t.outputs[0].amount='30000001',t=>t.outputs.reverse(),t=>t.version++,
    t=>t.inputs[0].signatureScript='4e'+t.inputs[0].signatureScript.slice(2),t=>t.network='mainnet']) {
    const file=structuredClone(signedFile()); mutate(file);
    await assert.rejects(reviewSigned(mock({entries:limit}),file,watch,{accepting}));
  }
  const bad=structuredClone(raw),i=bad.inputs[0];
  i.signatureScript=i.signatureScript.slice(0,6)+(i.signatureScript[6]==='0'?'1':'0')+i.signatureScript.slice(7);
  await assert.rejects(reviewSigned(mock({entries:limit}),bad,watch,{accepting}),/^Error: SIGN$|^KaspaError: SIGN$/);
  const mass=structuredClone(raw); mass.storageMass++;
  await assert.rejects(reviewSigned(mock({entries:limit}),mass,watch,{accepting}),/SIGNED/);
  const reorg={...mock({entries:limit}),guardChain(){throw Error('CHAIN_READ_CHANGED');}};
  await assert.rejects(reviewSigned(reorg,raw,watch,{accepting}),/CHAIN_READ_CHANGED/);
  const controller=new AbortController(); controller.abort(Error('cancelled'));
  await assert.rejects(reviewSigned(mock(),raw,watch,{signal:controller.signal}),/cancelled/);
});

test('replay needs a complete, well-formed cursor scan and exact pool miss',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:404}));
  const id=op.transactionId;
  const complete=mock({tip:accepting,scan:({startHash})=>page(startHash===cursor?[accepting]:[])});
  assert.equal((await status(complete,id,cursor)).pending,false);
  assert.equal(complete.methods[0],'getMempoolEntry');
  assert.equal((await status(mock(),id,null)).pending,undefined);
  assert.equal((await status(mock(),id,cursor,undefined,zero)).pending,undefined);
  const stalled=()=>{throw Error('RPC_TIMEOUT');};
  const malformed=()=>{const p=page([accepting]); p.acceptedTransactionIds[0].acceptedTransactionIds=['x']; return p;};
  let count=0;
  for(const options of [{pool:stalled},{pool:()=>{throw new Error(`Transaction ${id} not found`);}},
    {pool:()=>{throw new RpcError('getMempoolEntry',`Transaction ${zero} not found`);}},
    {scan:stalled},{chain:false},{scan:()=>page()},{scan:()=>page([String(++count).repeat(64)])},
    {scan:()=>({...page([accepting]),acceptedTransactionIds:[]})},
    {scan:()=>({...page(),removedChainBlockHashes:[zero]})},{scan:()=>page([cursor])},{scan:malformed}]) {
    const result=await status(mock({tip:accepting,...options}),id,cursor);
    assert.equal(result.pending,undefined); assert.equal(result.hit,undefined);
  }
  assert.equal(count,3);
  const pending=mock({pool:()=>({mempoolEntry:{transaction:{},fee:1,isOrphan:true}})});
  assert.equal((await status(pending,id,cursor)).pending,true);
  const ctrl=new AbortController(); ctrl.abort(Error('cancelled'));
  await assert.rejects(status(mock(),id,cursor,ctrl.signal),/cancelled/);
});

test('one fence pins the sink before scanning, stops at coverage on a moving chain and rejects an early empty page',async t=>{
  const rest=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:404}));
  const id=op.transactionId,first='b'.repeat(64),next='c'.repeat(64);
  for (const early of [false,true]) {
    const calls=[],starts=[];
    const adapter=mock({tip:accepting,scan:({startHash})=>{
      starts.push(startHash);
      if (startHash===cursor) return page([first]);
      if (startHash===first) return early ? page() : page([accepting,next]);
      return page([zero]);
    }});
    let fences=0;
    const rpc={call(method){assert.equal(method,'getMempoolEntry'); return miss();},
      withChainRead(task){
        fences++;
        return task({call(method,params){calls.push(method); return adapter.call(method,params);}});
      }};
    const result=await status(rpc,id,cursor);
    assert.equal(result.pending,early?undefined:false);
    assert.equal(fences,1);
    assert.deepEqual(calls,['getSink','getBlock','getSinkBlueScore','getVirtualChainFromBlock','getVirtualChainFromBlock']);
    assert.deepEqual(starts,[cursor,first]); assert.equal(rest.mock.callCount(),early?1:0);
  }
  const same=mock({tip:cursor});
  assert.equal((await status(same,id,cursor)).pending,false);
  assert.deepEqual(same.methods,['getMempoolEntry','getSink','getBlock','getSinkBlueScore']);
});

test('replay checks historical acceptance and ID or REST hints against Full records',async t=>{
  const id=op.transactionId;
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify({transaction_id:id,is_accepted:true,accepting_block_hash:accepting})));
  const scan=()=>{const r=page([accepting]); r.acceptedTransactionIds[0].acceptedTransactionIds=[id]; return r;};
  assert.equal((await status(mock({tip:accepting}),id,cursor)).hit.accepting,accepting);
  for (const [at,prior] of [[cursor,accepting],[cursor,null],[null,null]]) {
    const rpc=mock({scan,tip:accepting});
    const result=await status(rpc,id,at,undefined,prior);
    assert.equal(result.hit.txid,id); assert.equal(result.hit.accepting,accepting);
    assert.equal(result.pending,undefined); assert.ok(rpc.methods.includes('getVirtualChainFromBlockV2'));
    const invalid=await status(mock({scan,removed:[cursor],tip:accepting}),id,at,undefined,prior);
    assert.equal(invalid.pending,undefined); assert.equal(invalid.hit,undefined);
  }
});

test('synchronous guardChain pins the first successful revision, detects later reorgs, cancellation and closure',async t=>{
  const original=globalThis.WebSocket;
  t.after(()=>{globalThis.WebSocket=original;});
  let socket;
  const methods=[];
  globalThis.WebSocket=class {
    constructor(){socket=this; this.readyState=1; queueMicrotask(()=>this.onopen());}
    close(){this.readyState=3;}
    send(text){
      const {id,method}=parseJson(text); methods.push(method);
      const server={networkId:'testnet-10',hasUtxoIndex:true,isSynced:true,virtualDaaScore:1};
      const params={getServerInfo:server,getBlockDagInfo:{network:'testnet-10'},subscribe:{id:1}}[method];
      this.onmessage({data:jsonText({id,params})});
    }
    change(removedChainBlockHashes){
      this.onmessage({data:jsonText({method:'virtualChainChangedNotification',params:{VirtualChainChanged:{removedChainBlockHashes}}})});
    }
  };
  const signal=new AbortController().signal;
  let closedGuard;
  await withNode(nodes[0],signal,async rpc=>{
    closedGuard=rpc.guardChain;
    assert.equal(rpc.guardChain(),undefined);
    await assert.rejects(rpc.withChainRead(async()=>{socket.change([cursor]);}),/CHAIN_READ_CHANGED/);
    await rpc.withChainRead(async()=>{});
    socket.change([]); assert.equal(rpc.guardChain(),undefined);
    socket.change([cursor]); assert.throws(rpc.guardChain,/CHAIN_READ_CHANGED/);
    await rpc.withChainRead(async()=>{});
    assert.throws(rpc.guardChain,/CHAIN_READ_CHANGED/);
    assert.throws(()=>rpc.call('submitTransaction'),/CHAIN_READ_CHANGED/);
  },true);
  assert.throws(closedGuard,/NODE_DISCONNECTED/);
  const controller=new AbortController();
  await withNode(nodes[0],controller.signal,rpc=>{
    controller.abort(Error('cancelled')); assert.throws(rpc.guardChain,/cancelled/);
  });
  const tip='f'.repeat(64), parent='e'.repeat(64);
  await withNode(nodes[0],signal,async rpc=>{
    await rpc.withChainRead(async view=>{
      view.watch(parent);
      socket.change([tip]);
    },new Set([accepting]));
    socket.change([tip]);
    assert.equal(rpc.guardChain(),undefined);
    socket.change([parent]);
    assert.throws(rpc.guardChain,/CHAIN_READ_CHANGED/);
    assert.throws(()=>rpc.call('submitTransaction'),/CHAIN_READ_CHANGED/);
  },true);
  await withNode(nodes[0],signal,async rpc=>{
    await rpc.withChainRead(async()=>{},new Set([accepting]));
    socket.change([accepting]);
    assert.throws(rpc.guardChain,/CHAIN_READ_CHANGED/);
  },true);
  await withNode(nodes[0],signal,async rpc=>{
    await rpc.withChainRead(async()=>{},new Set([accepting]));
    socket.change(['not-a-hash']);
    assert.throws(rpc.guardChain,/CHAIN_READ_CHANGED/);
  },true);
  assert.ok(!methods.includes('submitTransaction'));
});

test('8 MiB overflow only closes the isolated read. Identity failures on either connection stop review',async t=>{
  let connections=[],network='testnet-10',dag=network,index=true,synced=true,failReader=false;
  const info=()=>({networkId:network,isSynced:synced,hasUtxoIndex:index,virtualDaaScore:1});
  const original=globalThis.WebSocket;
  t.after(()=>{globalThis.WebSocket=original;});
  globalThis.WebSocket=class {
    constructor(url){
      assert.equal(url,nodes[0]); this.readyState=1; this.methods=[]; connections.push(this);
      queueMicrotask(()=>this.onopen());
    }
    close(){this.readyState=3;}
    send(text){
      const {id,method,params}=parseJson(text); this.methods.push(method);
      const reply=data=>this.onmessage({data:jsonText({id,params:data})});
      if(method==='getServerInfo') return reply(info());
      if(method==='getBlockDagInfo') return reply({network:failReader && connections.length===2?'mainnet':dag});
      if(method==='subscribe') return reply({id:1});
      if(method===addressMethod) return this.onmessage({data:' '.repeat(8*1024*1024+1)});
      return mock().call(method,params).then(reply);
    }
  };
  const run=()=>{
    connections=[];
    return withNode(nodes[0],new AbortController().signal,rpc=>reviewSigned(rpc,raw,watch,{accepting}));
  };
  const result=await run();
  assert.equal(result.reason,'LIMIT'); assert.equal(result.p.txId,review.txid);
  assert.equal(connections.length,2); assert.ok(connections.every(c=>c.readyState===3));
  assert.deepEqual(connections[1].methods,['getServerInfo','getBlockDagInfo',addressMethod]);
  assert.deepEqual(connections[0].methods,['getServerInfo','getBlockDagInfo','subscribe','getBlock','getSinkBlueScore','getVirtualChainFromBlockV2']);
  failReader=true; await assert.rejects(run(),/NODE_DAG_NETWORK_MISMATCH/); failReader=false;
  index=false; assert.equal((await run()).reason,'NODE_UTXO_INDEX_REQUIRED'); assert.equal(connections.length,1);
  index=undefined; await assert.rejects(run(),/NODE_CAPABILITIES/);
  index=false; synced=false; await assert.rejects(run(),/NODE_UNSYNCED/);
  synced=true; dag='mainnet'; await assert.rejects(run(),/NODE_DAG_NETWORK_MISMATCH/);
  network='mainnet'; await assert.rejects(run(),/NODE_NETWORK_MISMATCH/);
});

// Explicit opt-in. The recorded public output has already been spent. Separate
// read-only cases exercise actual live refusal and a simulated capacity failure.
if(process.env.N3_TN10_READ==='1') test('TN10 read-only · recorded funding output and V2 signature',async t=>{
  const node=nodes[0];
  t.diagnostic(`${new Date().toISOString()} ${node} ${op.transactionId}:${op.index} ${accepting}`);
  const current=await withNode(node,new AbortController().signal,async rpc=>{
    // Node lacks the Hot Worker. Request raw validated RPC data on this socket.
    const adapter={call:(method,params)=>rpc.call(method,params)};
    return checkLivePrevout(adapter,watch,op,coin);
  });
  assert.equal(current.status,'missing');
  t.diagnostic('PASS · live read found no such unspent output');
  const result=await withNode(node,new AbortController().signal,async rpc=>{
    const simulated={withChainRead:rpc.withChainRead,call(method){assert.equal(method,addressMethod); limit();}};
    // Each observation uses a new chain fence. Retry *only* this read-only
    // probe on a changing view, never production review or any submission.
    for(let observation=1;observation<=12;observation++) {
      try { return await reviewSigned(simulated,raw,watch,{accepting}); }
      catch(e) {
        t.diagnostic(`Observation ${observation} blocked · ${e.cause?.message??e.message}`);
        if(e.cause?.message!=='CHAIN_READ_CHANGED' || observation===12) throw e;
      }
    }
  });
  assert.equal(result.reason,'LIMIT'); assert.deepEqual(result.coin,coin);
  assert.equal(result.p.txId,review.txid); assert.equal(result.p.digest,review.digest);
  t.diagnostic(`PASS · real Full evidence, simulated LIMIT, signature verified ${result.p.txId} at ${result.observedAt}`);
});
