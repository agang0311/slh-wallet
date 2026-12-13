import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {JsonRpcClient,RpcError} from './rpc.js';
import {parseJson} from './json.js';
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

test('asynchronous frame parser preserves notification order and response ids',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const events=[];
  const rpc=client({parseFrame:async raw=>{if(raw==='1') await gate;
    return raw==='ack'?{id:1,params:{id:987}}:{method:'utxosChangedNotification',params:{UtxosChanged:raw}}; }});
  rpc.addEventListener('utxos-changed',event=>events.push(event.data));
  const call=rpc.subscribeUtxosChanged(['address']); await tick();
  assert.deepEqual(rpc.ws.sent,[{method:'subscribe',id:1,params:{UtxosChanged:{addresses:['address']}}}]);
  rpc.ws.receive('1'); rpc.ws.receive('2'); rpc.ws.receive('ack');
  await tick(); assert.deepEqual(events,[]);
  release(); assert.deepEqual(await call,{id:987}); assert.deepEqual(events,['1','2']);
  assert.throws(()=>rpc.call('submitTransaction'),/RPC_METHOD/);
  rpc.close();
});

test('exclusive single-call parser preserves errors, prior default and subsequent synchronous reads',async()=>{
  const rpc=client(); const first=rpc.call('getInfo'); await tick();
  assert.throws(()=>rpc.call(coins,{},100,{parseFrame:parseJson}),/RPC_PARSER_BUSY/);
  rpc.ws.receive('{"id":1,"params":{"ok":1}}'); assert.deepEqual(await first,{ok:1});
  const p=rpc.call(coins,{},1000,{parseFrame:async(raw,context)=>{
    assert.deepEqual(context,{method:coins,id:2}); return parseJson(raw);
  }});
  assert.throws(()=>rpc.call('getInfo'),/RPC_PARSER_BUSY/);
  await tick(); rpc.ws.receive('{"id":2,"error":"index unavailable"}');
  await assert.rejects(p,RpcError);
  const after=rpc.call('getInfo'); await tick();
  rpc.ws.receive('{"id":3,"params":{"n":9007199254740993}}');
  assert.equal((await after).n,'9007199254740993'); rpc.close();
});

test('closed epoch, asynchronous rejection and mismatched ids cannot complete another call',async()=>{
  const rpc=client(); let reject;
  const pending=rpc.call(coins,{},1000,{parseFrame:()=>new Promise((_,fail)=>{reject=fail;})});
  await tick(); rpc.ws.receive('delayed'); await tick(); rpc.close();
  await assert.rejects(pending,/NODE_CLOSED/);
  const fresh=rpc.call('getInfo'); await tick(); reject(Error('late')); await tick();
  rpc.ws.receive('{"id":2,"params":1}'); assert.equal(await fresh,1);
  const next=rpc.call(coins,{},1000,{parseFrame:async()=>({id:99})}); await tick();
  rpc.ws.receive('bad'); await assert.rejects(next,/RPC_RESPONSE_ID/); assert.equal(rpc.ws,null);
});

test('parser cancellation and timeout discard late notifications',async()=>{
  for(const abort of [true,false]) {
    const rpc=client(),controller=new AbortController(); let release,delivered=false;
    rpc.addEventListener('utxos-changed',()=>delivered=true);
    const p=rpc.call(coins,{},abort?1000:50,{signal:controller.signal,parseFrame:()=>new Promise(done=>{release=done;})});
    await tick(); rpc.ws.receive('late'); await tick(); if(abort) controller.abort(Error('cancelled'));
    await assert.rejects(p,abort?/cancelled/:/RPC_TIMEOUT/);
    release({method:'utxosChangedNotification'}); await tick(); assert.equal(delivered,false); rpc.close();
  }
});

test('a simultaneous result and error cannot prove rejection or an exact mempool miss',async()=>{
  const txid='ab'.repeat(32);
  for(const parseFrame of [null,async raw=>parseJson(raw)]) {
    for(const method of ['submitTransaction','getMempoolEntry']) {
      const rpc=client({allowedMethods:[method],parseFrame});
      const pool=method==='getMempoolEntry';
      const pending=pool?mempoolEntry(rpc,txid):rpc.call(method);
      await tick();
      const error=pool?`Transaction ${txid} not found`:`Rejected transaction ${txid}: simulated`;
      const params=pool?{mempoolEntry:{transaction:{},fee:1}}:{transactionId:txid};
      rpc.ws.receive(JSON.stringify({id:1,error,params}));
      await assert.rejects(pending,e=>e.message==='RPC_MESSAGE' && !(e instanceof RpcError));
      assert.equal(rpc.ws,null);
    }
  }
  const rpc=client();
  const exact=mempoolEntry(rpc,txid); await tick();
  rpc.ws.receive(JSON.stringify({id:1,error:`Transaction ${txid} not found`,params:null}));
  assert.equal(await exact,null); rpc.close();
});

test('address frames above the general 64 MiB ceiling still report LIMIT',async()=>{
  const huge=' '.repeat(64*1024*1024+1);
  for(const parseFrame of [null,async()=>assert.fail('unexpected parse')]) {
    const rpc=client(), read=rpc.call(coins,{},1000,{parseFrame}); await tick();
    rpc.ws.receive(huge); await assert.rejects(read,/^Error: LIMIT$/); assert.equal(rpc.ws,null);
  }
  const rpc=client(), regular=rpc.call('getInfo'); await tick();
  rpc.ws.receive(huge); await assert.rejects(regular,/RPC_FRAME/);
});

test('oversize, binary, count and aggregate queue overflow reject before decoding',async()=>{
  for(const [frame,count,message] of [[' '.repeat(8388609),1,/LIMIT/],[new Uint8Array(),1,/RPC_FRAME/],
    ['x',65,/RPC_BACKLOG/],[' '.repeat(7*1024*1024),2,/RPC_BACKLOG/]]) {
    let calls=0;
    const rpc=client({parseFrame:()=>calls++}),p=rpc.call(coins); await tick();
    for(let i=0;i<count;i++) rpc.ws.receive(frame);
    await assert.rejects(p,message); assert.equal(calls,0); assert.equal(rpc.ws,null);
  }
});
