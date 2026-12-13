// Browser protocol, simulated main-thread WebSocket, actual bundled JS in a
// separate worker_threads isolate. No node contact, signing or HTML generation.
import {test,afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolveObjectURL} from 'node:buffer';
import {Worker as Thread} from 'node:worker_threads';
import {setTimeout as sleep} from 'node:timers/promises';
import {build} from 'esbuild';
import {TN10} from '../../base/src/networks.js';

const here=fileURLToPath(new URL('.',import.meta.url));
async function bundle(contents,format,define={}) {
  const result=await build({absWorkingDir:here,stdin:{contents,resolveDir:here},format,define,
    bundle:true,write:false,platform:'browser',target:'es2022',plugins:[{name:'unused-template',setup(ctx){
      ctx.onResolve({filter:/^wallet:template$/},()=>({path:'template',namespace:'stub'}));
      ctx.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'export const template="",slots=[],redeemBytes=81759;'}));
    }}]});
  return result.outputFiles[0].text;
}
const source=await bundle(`import './coins-worker.js'`,'iife');
assert.doesNotMatch(source,/WebSocket|fetch\(|submitTransaction|wallet:words|slh_dsa/);
const hot=await bundle(`export {createCoinSync} from './coin-sync.js';
  export {withNode,fetchCoins} from './network.js'; export {checkLivePrevout} from './prevout.js';`,'esm',
  {__COINS_WORKER__:JSON.stringify(source)});
const {createCoinSync,withNode,fetchCoins,checkLivePrevout}=await import('data:text/javascript;base64,'+Buffer.from(hot).toString('base64'));
const url=TN10.nodes[0];
const watch=JSON.parse(readFileSync(new URL('v2-baseline.json',import.meta.url)))[1];
const entry=(index,changes={})=>({outpoint:{transactionId:'aa'.repeat(32),index},address:watch.address,
  utxoEntry:{amount:'100000000',scriptPublicKey:watch.spk,blockDaaScore:1,isCoinbase:false,covenantId:null,...changes}});
const many=n=>Array.from({length:n},(_,i)=>entry(i));
const server={networkId:'testnet-10',isSynced:true,hasUtxoIndex:true,virtualDaaScore:1234};
const threads=new Set(), sockets=[], requests=[], decoded=[], sessions=[];
let respond;
class Worker {
  constructor(url) {
    assert.equal(resolveObjectURL(url).size,Buffer.byteLength(source));
    this.thread=new Thread(`const {parentPort}=require('node:worker_threads');
      globalThis.self={postMessage:value=>parentPort.postMessage(value)};
      ${source}\nparentPort.on('message',data=>self.onmessage?.({data}));`,{eval:true});
    threads.add(this);
    this.thread.on('message',data=>this.onmessage({data}));
    this.thread.on('error',()=>this.onerror());
  }
  postMessage(data) {
    if(data.type==='frame') {
      assert.deepEqual(data.watch,{address:watch.address,spk:watch.spk});
      decoded.push(data.request.method);
    }
    this.thread.postMessage(data);
  }
  terminate() { threads.delete(this); this.thread.terminate(); }
}
class Socket {
  constructor(endpoint) {
    assert.equal(endpoint,url); sockets.push(this);
    queueMicrotask(()=>{if(this.readyState!==3){this.readyState=1;this.onopen();}});
  }
  send(raw) {
    const q=JSON.parse(raw); requests.push(q.method);
    if(q.method==='getUtxosByAddresses') assert.deepEqual(q.params,{addresses:[watch.address]});
    if(q.method==='subscribe') assert.deepEqual(q.params,{UtxosChanged:{addresses:[watch.address]}});
    const result=respond?.(q,this);
    if(result===null) return;
    const params=result??({getServerInfo:server,getBlockDagInfo:{network:'testnet-10'},subscribe:{id:1},getUtxosByAddresses:{entries:[]}})[q.method];
    assert.ok(params,q.method); this.receive({id:q.id,params});
  }
  receive(msg) { this.onmessage?.({data:typeof msg==='string'?msg:JSON.stringify(msg)}); }
  delta(added=[],removed=[]) { this.receive({method:'utxosChangedNotification',params:{UtxosChanged:{added,removed}}}); }
  disconnect() { this.readyState=3; this.onclose?.(); }
  close() { this.readyState=3; }
}
globalThis.Worker=Worker;
globalThis.WebSocket=Socket;
afterEach(()=>{
  for(const sync of sessions.splice(0)) sync.stop();
  assert.equal(threads.size,0);
  assert.ok(sockets.every(s=>s.readyState===3));
  assert.ok(!requests.includes('submitTransaction'));
  requests.length=sockets.length=decoded.length=0; respond=null;
});
function setup(t) {
  const updates=[],stale=[];
  const sync=createCoinSync({url,watch,onUpdate:x=>updates.push(x),onStale:e=>stale.push(e.message)});
  sessions.push(sync);
  return {sync,updates,stale};
}
async function until(condition) {
  for(let i=0;i<500;i++) { if(condition()) return; await sleep(10); }
  assert.fail('timed out waiting for worker');
}
const live=(target,action=fetchCoins)=>withNode(url,new AbortController().signal,rpc=>action(rpc,watch,target));

test('10,000 rows, target extraction, lossless amounts and fresh independent P0 read',async t=>{
  const entries=many(10000), target=entries.at(-1).outpoint;
  entries[0]=entry(0,{isCoinbase:true}); entries[1]=entry(1,{covenantId:'ef'.repeat(32)});
  respond=({method,id},ws)=>{
    if(method==='getUtxosByAddresses') {
      ws.receive(JSON.stringify({id,params:{entries}}).replace('"100000000"','9007199254740993'));
      return null;
    }
  };
  const {sync}=setup(t); const snapshot=await sync.start();
  assert.equal(snapshot.count,10000); assert.equal(snapshot.coins.length,9998);
  assert.equal(snapshot.balance,9007199254740993n+9999n*100000000n);
  assert.equal(snapshot.rows[0].amount,'9007199254740993');
  const result=await live(target);
  assert.equal(result.balance,snapshot.balance); assert.deepEqual(result.rows,[snapshot.rows.at(-1)]);
  entries.pop();
  assert.deepEqual(await live(target,checkLivePrevout),{status:'missing'});
  assert.equal(decoded.filter(m=>m==='getUtxosByAddresses').length,3);
  assert.equal(sockets.length,4); assert.equal(threads.size,1);
});

test('live target does not skip invalid siblings, duplicate keys, depth, node, byte or count limits',async()=>{
  const target=entry(0).outpoint;
  for(const [bad,message] of [
    [JSON.stringify({entries:[entry(0),entry(0)]}),/UTXO/],
    [JSON.stringify({entries:[entry(0),entry(1,{scriptPublicKey:'000051'})]}),/UTXO/],
    [JSON.stringify({entries:[entry(0)]}).replace('"100000000"','1.000000000000000000001'),/RPC_INTEGER/],
    [JSON.stringify({entries:[entry(0)]}).replace('"100000000"','1e8'),/RPC_INTEGER/],
    ['{"entries":[],"entries":[]}',/DUPLICATE/],
    ['['.repeat(257)+'1'+']'.repeat(257),/DEPTH/],
    ['{"entries":[],"pad":['+'0,'.repeat(160000)+'1]}',/LIMIT/],
    ['{"entries":[],"pad":"'+'界'.repeat(3000000)+'"}',/LIMIT/],
    [JSON.stringify({entries:many(10001)}),/LIMIT/],[' '.repeat(8388609),/LIMIT/]
  ]) {
    respond=({id,method},ws)=>{if(method==='getUtxosByAddresses'){ws.receive(`{"id":${id},"params":${bad}}`);return null;}};
    await assert.rejects(live(target),message);
  }
});

test('P0 classifies worker LIMIT only as unavailable and keeps action socket open',async()=>{
  respond=q=>q.method==='getUtxosByAddresses'?{entries:many(10001)}:undefined;
  await withNode(url,new AbortController().signal,async rpc=>{
    assert.deepEqual(await checkLivePrevout(rpc,watch,entry(0).outpoint),{status:'unavailable',reason:'LIMIT'});
    assert.deepEqual(await rpc.call('getServerInfo'),server);
  });
});

test('ordered subscribe race, duplicates, removal and reorg use validated Map without refetch',async t=>{
  respond=(q,s)=>{
    // v2.1.0 converts index notifications with no address prefix.
    if(q.method==='subscribe') s.delta([{...entry(1),address:null}]);
    if(q.method==='getUtxosByAddresses') {
      s.delta([entry(1)],[entry(0)]); s.receive({id:q.id,params:{entries:[entry(0)]}});
      s.delta([entry(2,{isCoinbase:true})]); return null;
    }
  };
  const {sync,updates,stale}=setup(t);
  const first=await sync.start(); assert.ok(first.subscribed && first.observedAt>0);
  assert.deepEqual(first.rows.map(r=>r.index),[1]);
  await until(()=>updates.length===1);
  assert.equal(updates[0].balance,200000000n); assert.equal(updates[0].coins.length,1);
  const ws=sockets[0];
  ws.delta([entry(1)]); ws.delta([],[entry(1)]); ws.delta([],[entry(1)]);
  ws.delta([entry(1)],[entry(2,{isCoinbase:true})]);
  await until(()=>updates.length===2);
  assert.deepEqual(updates[1].rows,first.rows); assert.equal(updates[1].balance,first.balance);
  assert.ok(updates[1].observedAt>first.observedAt);
  assert.deepEqual(requests,['getServerInfo','getBlockDagInfo','subscribe','getUtxosByAddresses']);
  assert.deepEqual(stale,[]);
});

test('explicit subscription error permits snapshot-only mode, malformed ack or identity does not',async t=>{
  respond=(q,s)=>{if(q.method==='subscribe'){s.receive({id:q.id,error:'unsupported'});return null;}};
  const {sync}=setup(t); assert.equal((await sync.start()).subscribed,false); sync.stop();
  for(const [method,value,error] of [['subscribe',{},/INTEGER/],['getServerInfo',{...server,networkId:'mainnet'},/NETWORK/],
    ['getBlockDagInfo',{network:'mainnet'},/NETWORK/],['getServerInfo',{...server,hasUtxoIndex:false},/INDEX/]]) {
    respond=q=>q.method===method?value:undefined;
    await assert.rejects(setup(t).sync.start(),error);
  }
  assert.equal(requests.filter(x=>x==='getUtxosByAddresses').length,1);
});

test('inconsistent or hostile deltas invalidate without exposing a partial update',async t=>{
  respond=q=>q.method==='getUtxosByAddresses'?{entries:[entry(0)]}:undefined;
  for(const [send,error] of [
    [s=>s.delta([entry(0,{amount:1})]),'UTXO_CONFLICT'],
    [s=>s.delta([entry(1)],[entry(1)]),'UTXO_CONFLICT'],
    [s=>s.delta([],[entry(0,{isCoinbase:true})]),'UTXO_CONFLICT'],
    [s=>s.delta([entry(1),entry(1)]),'UTXO'],
    [s=>s.delta([{...entry(1),address:'another'}]),'UTXO'],
    [s=>s.delta([entry(1,{scriptPublicKey:'000051'})]),'UTXO'],
    [s=>s.delta([entry(1,{amount:'2900000000000000000'})]),'UTXO'],
    [s=>s.delta(many(2049)),'UTXO_BACKLOG'],
    [s=>s.receive({method:'utxosChangedNotification',params:{UtxosChanged:{added:[]}}}),'UTXO_DELTA'],
    [s=>{for(let i=0;i<65;i++) s.delta([entry(i)]);},'RPC_BACKLOG']
  ]) {
    const {sync,stale,updates}=setup(t); await sync.start(); send(sockets.at(-1));
    await until(()=>stale.length); assert.deepEqual(stale,[error]); assert.deepEqual(updates,[]); sync.stop();
  }
});

test('snapshot and incremental cache caps fail without truncation, including buffered overflow',async t=>{
  for(const [cb,error] of [[()=>({entries:many(10001)}),/LIMIT/],
    [s=>{s.delta(many(1500));s.delta(many(550));return {entries:[]};},/UTXO_BACKLOG/],
    [s=>{s.delta([entry(10000)]);return {entries:many(10000)};},/LIMIT/]]) {
    respond=(q,s)=>q.method==='getUtxosByAddresses'?cb(s):undefined;
    const {sync,updates}=setup(t);
    await assert.rejects(sync.start(),error); assert.deepEqual(updates,[]);
  }
});

test('disconnect fences old socket, retries read-only on same node and reconciles silent losses',async t=>{
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,[2000,60000].includes(ms)?100:ms,...args));
  let snapshots=0;
  respond=q=>q.method==='getUtxosByAddresses'?{entries:[entry(++snapshots)]}:undefined;
  const {sync,updates,stale}=setup(t);
  await sync.start(); const late=sockets[0].onmessage; sockets[0].disconnect();
  late({data:'delayed invalid frame'});
  await until(()=>updates.length>=2);
  assert.deepEqual(stale,['NODE_DISCONNECTED']); assert.equal(sockets.length,2);
  assert.deepEqual(updates.slice(0,2).map(d=>d.rows[0].index),[2,3]);
  assert.equal(requests.filter(m=>m==='subscribe').length,2);
  sockets[1].disconnect(); sync.stop(); await sleep(150); assert.equal(sockets.length,2);
});

test('reconnected snapshots reset backoff immediately and only consecutive failures exhaust retries',async t=>{
  const timer=globalThis.setTimeout;
  const exhausted=[],updates=[];
  const sync=createCoinSync({url,watch,onStale:(error,last)=>exhausted.push(last),onUpdate:d=>updates.push(d)});
  sessions.push(sync); await sync.start();
  // Advance reconnect timers. The third delay equals the ordinary RPC timeout,
  // so keep that timeout intact until we switch to synchronous disconnects.
  let failing=false;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,
    ms===2000 || ms===5000 || (failing && ms===15000)?5:ms,...args));
  for(let i=1;i<=4;i++) {
    sockets.at(-1).disconnect(); await until(()=>updates.length===i);
  }
  assert.deepEqual(exhausted.splice(0),[false,false,false,false]);
  failing=true;
  respond=({method},s)=>{ if(method==='getServerInfo'){s.disconnect();return null;} };
  sockets.at(-1).disconnect(); await until(()=>exhausted.length===4);
  assert.deepEqual(exhausted,[false,false,false,true]); assert.equal(sockets.length,8);
  assert.equal(threads.size,0);
});

test('lost worker reply times out with no result or retry on initial scan',async t=>{
  const timer=globalThis.setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>timer(fn,ms===10000?20:ms,...args));
  try {
    globalThis.Worker=class { postMessage(){} terminate(){} };
    const {sync,updates,stale}=setup(t);
    await assert.rejects(sync.start(),/COINS_WORKER_TIMEOUT/);
    assert.deepEqual([updates,stale],[[],[]]); assert.equal(sockets.length,1);
  } finally { globalThis.Worker=Worker; }
});

test('stop while pending, abort, worker startup and worker crash all fail closed',async t=>{
  respond=q=>q.method==='getUtxosByAddresses'?null:undefined;
  const {sync,stale,updates}=setup(t);
  const p=sync.start(); await until(()=>requests.includes('getUtxosByAddresses'));
  sync.stop();sync.stop();await assert.rejects(p,/SYNC_STOPPED/);
  assert.deepEqual([stale,updates],[[],[]]);
  const controller=new AbortController();
  const pending=withNode(url,controller.signal,rpc=>fetchCoins(rpc,watch));
  await until(()=>requests.filter(m=>m==='getUtxosByAddresses').length===2);
  controller.abort(); await assert.rejects(pending);
  respond=null;
  try {
    globalThis.Worker=undefined; await assert.rejects(live(null),/COINS_WORKER/);
    globalThis.Worker=class { postMessage(){queueMicrotask(()=>this.onerror());} terminate(){} };
    await assert.rejects(live(null),/COINS_WORKER/);
  } finally { globalThis.Worker=Worker; }
});
