import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {JsonRpcClient,RpcError} from './rpc.js';
import {mempoolEntry} from './acceptance.js';

class Socket {
  sent=[];
  constructor() { queueMicrotask(()=>{this.readyState=1; this.onopen?.();}); }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() { this.readyState=3; }
  receive(raw) { this.onmessage?.({data:raw}); }
}
const client=opts=>new JsonRpcClient({url:'wss://example.invalid',WebSocketImpl:Socket,...opts});
const coins='getUtxosByAddresses';

test('read allowlist, concurrent response ids, lossless numbers and address isolation',async()=>{
  const rpc=client();
  assert.throws(()=>rpc.call('submitTransaction'),/RPC_METHOD/);
  const first=rpc.call('getInfo'),second=rpc.call('getSink'); await tick();
  assert.throws(()=>rpc.call(coins),/RPC_BUSY/);
  rpc.ws.receive('{"id":2,"params":2}');
  rpc.ws.receive('{"id":1,"params":{"n":9007199254740993}}');
  assert.equal((await first).n,'9007199254740993'); assert.equal(await second,2);
  const read=rpc.call(coins); await tick();
  assert.throws(()=>rpc.call('getInfo'),/RPC_BUSY/);
  rpc.ws.receive('{"id":3,"error":"index unavailable"}');
  await assert.rejects(read,RpcError);
  const next=rpc.call(coins); await tick();
  rpc.ws.receive('{"id":3,"params":{"entries":[]}}');
  await assert.rejects(next,/RPC_RESPONSE_ID/); assert.equal(rpc.ws,null);
});

test('closed sockets, cancelled requests and timeouts cannot complete later calls',async()=>{
  const rpc=client(),controller=new AbortController();
  const first=rpc.call('getInfo'); await tick();
  const late=rpc.ws.onmessage;
  rpc.close(); await assert.rejects(first,/NODE_CLOSED/);
  const second=rpc.call('getInfo',{},1000,{signal:controller.signal}); await tick();
  late({data:'{"id":2,"params":2}'});
  controller.abort(Error('cancelled')); await assert.rejects(second,/cancelled/);
  await assert.rejects(rpc.call('getInfo',{},10),/RPC_TIMEOUT/);
  const fresh=rpc.call('getInfo'); await tick();
  for(const id of [2,3,4]) rpc.ws.receive(JSON.stringify({id,params:id}));
  assert.equal(await fresh,4); assert.equal(rpc.pending.size,0); rpc.close();
});

test('a simultaneous result and error cannot prove rejection or an exact mempool miss',async()=>{
  const txid='ab'.repeat(32);
  for(const method of ['submitTransaction','getMempoolEntry']) {
    const rpc=client({allowedMethods:[method]});
    const pool=method==='getMempoolEntry';
    const pending=pool?mempoolEntry(rpc,txid):rpc.call(method);
    await tick();
    const error=pool?`Transaction ${txid} not found`:`Rejected transaction ${txid}: simulated`;
    const params=pool?{mempoolEntry:{transaction:{},fee:1}}:{transactionId:txid};
    rpc.ws.receive(JSON.stringify({id:1,error,params}));
    await assert.rejects(pending,e=>e.message==='RPC_MESSAGE' && !(e instanceof RpcError));
    assert.equal(rpc.ws,null);
  }
  const rpc=client();
  const exact=mempoolEntry(rpc,txid); await tick();
  rpc.ws.receive(JSON.stringify({id:1,error:`Transaction ${txid} not found`,params:null}));
  assert.equal(await exact,null); rpc.close();
});

test('bounded text frames and duplicate keys fail closed',async()=>{
  const huge=' '.repeat(64*1024*1024+1);
  for(const [method,raw,message] of [[coins,huge,/^Error: LIMIT$/],['getInfo',huge,/RPC_FRAME/],
    [coins,new Uint8Array(),/RPC_FRAME/],[coins,'{"id":1,"error":"'+'x'.repeat(65536)+'"}',/RPC_CONTROL_SIZE/],
    ['submitTransaction','{"id":1,"id":1,"error":"rejected"}',/JSON_DUPLICATE/]]) {
    const rpc=client({allowedMethods:[method]}),read=rpc.call(method); await tick();
    rpc.ws.receive(raw); await assert.rejects(read,message); assert.equal(rpc.ws,null);
  }
});

test('a missing chain subscription id cannot open a protected read',async()=>{
  const rpc=client();
  const pending=rpc.withChainRead(()=>assert.fail('unexpected chain read'));
  await tick(); rpc.ws.receive('{"id":1,"params":{}}');
  await assert.rejects(pending,/CHAIN_READ_CHANGED/); rpc.close();
});

test('scoped chain reads survive unrelated tip churn but fail on watched or malformed removals',async()=>{
  const a='1'.repeat(64), p='2'.repeat(64), tip='3'.repeat(64);
  const notify=(rpc,removed)=>rpc.ws.receive(JSON.stringify({method:'virtualChainChangedNotification',
    params:{VirtualChainChanged:{removedChainBlockHashes:removed}}}));
  const rpc=client();
  const pending=rpc.withChainRead(async view=>{
    view.watch(p);
    notify(rpc,[tip]);
    const call=view.call('getSinkBlueScore'); await tick();
    rpc.ws.receive(JSON.stringify({id:rpc.ws.sent.at(-1).id,params:{blueScore:10}}));
    return call;
  },new Set([a]));
  await tick(); rpc.ws.receive(JSON.stringify({id:rpc.ws.sent[0].id,params:{id:1}}));
  assert.deepEqual(await pending,{blueScore:10});
  for(const bad of [[a],[p],['bad'],null]) {
    await assert.rejects(rpc.withChainRead(async view=>{
      view.watch(p); notify(rpc,bad);
    },new Set([a])),/CHAIN_READ_CHANGED/);
  }
  await assert.rejects(rpc.withChainRead(async()=>{notify(rpc,[tip]);}),/CHAIN_READ_CHANGED/);
  rpc.close();
});
