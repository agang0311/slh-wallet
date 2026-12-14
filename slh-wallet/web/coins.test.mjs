// One-shot Hot reads over simulated WebSockets. No network or wallet keys.
import {test,afterEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {setImmediate as tick} from 'node:timers/promises';

registerHooks({resolve(id,context,next){
  if(id!=='wallet:template') return next(id,context);
  return {url:'data:text/javascript,export%20const%20redeemBytes=81759',shortCircuit:true};
}});
const {nodes,withNode,fetchCoins}=await import('./network.js');
const {coinList}=await import('./coin-list.js');
const watch=JSON.parse(readFileSync(new URL('v2-baseline.json',import.meta.url)))[1];
const entry=(index,changes={})=>({outpoint:{transactionId:'aa'.repeat(32),index},address:watch.address,
  utxoEntry:{amount:'100000000',scriptPublicKey:watch.spk,blockDaaScore:1,isCoinbase:false,covenantId:null,...changes}});
const many=n=>Array.from({length:n},(_,i)=>entry(i));
const server={networkId:'testnet-10',isSynced:true,hasUtxoIndex:true,virtualDaaScore:1234};
const original=globalThis.WebSocket,sockets=[],requests=[];
const method='getUtxosByAddresses';
let respond;
globalThis.WebSocket=class {
  constructor(endpoint) {
    assert.equal(endpoint,nodes[0]); sockets.push(this);
    queueMicrotask(()=>{this.readyState=1;this.onopen?.();});
  }
  send(raw) {
    const q=JSON.parse(raw); requests.push(q.method);
    if(q.method===method) assert.deepEqual(q.params,{addresses:[watch.address]});
    const result=respond?.(q,this);
    if(result===null) return;
    const params=result??({getServerInfo:server,getBlockDagInfo:{network:'testnet-10'},[method]:{entries:[]}})[q.method];
    assert.ok(params,q.method); this.receive(JSON.stringify({id:q.id,params}));
  }
  receive(data) { this.onmessage?.({data}); }
  close() { this.readyState=3; }
};
after(()=>{globalThis.WebSocket=original;});
afterEach(()=>{
  assert.ok(sockets.every(s=>s.readyState===3));
  assert.ok(requests.every(m=>['getServerInfo','getBlockDagInfo',method].includes(m)));
  requests.length=sockets.length=0; respond=null;
});
const live=(target,signal=new AbortController().signal)=>withNode(nodes[0],signal,rpc=>fetchCoins(rpc,watch,target));

test('10,000 exact rows, pagination and independent targeted reads',async t=>{
  const entries=many(10000),target=entries.at(-1).outpoint;
  entries[0]=entry(0,{isCoinbase:true}); entries[1]=entry(1,{covenantId:'ef'.repeat(32)});
  respond=(q,ws)=>{
    if(q.method===method) {
      ws.receive(JSON.stringify({id:q.id,params:{entries}}).replace('"100000000"','9007199254740993'));
      return null;
    }
  };
  const snapshot=await live();
  assert.equal(snapshot.count,10000); assert.equal(snapshot.coins.length,9998);
  assert.equal(snapshot.balance,9007199254740993n+9999n*100000000n);
  assert.equal(snapshot.rows[0].amount,'9007199254740993');
  const select={options:[],replaceChildren(){this.options=[];},add(o){this.options.push(o);}};
  const dom={coins:select,fee:{addEventListener(){}},breakdown:{},pages:{},prevPage:{},nextPage:{},range:{}};
  globalThis.document={getElementById:id=>dom[id]}; globalThis.Option=class {};
  t.after(()=>{delete globalThis.document; delete globalThis.Option;});
  const list=coinList('coins',()=>{});
  list.render(snapshot.rows,snapshot.coins);
  assert.equal(select.options.length,100); assert.equal(list.selected().index,2);
  for(let i=0;i<99;i++) dom.nextPage.onclick();
  assert.equal(select.options.length,98); assert.ok(dom.nextPage.disabled);
  select.selectedIndex=97; assert.equal(list.selected().index,9999);
  const result=await live(target);
  assert.equal(result.balance,snapshot.balance); assert.deepEqual(result.rows,[snapshot.rows.at(-1)]);
  entries.pop();
  assert.deepEqual((await live(target)).rows,[]);
  assert.equal(sockets.length,3);
  assert.deepEqual(requests,Array(3).fill(['getServerInfo','getBlockDagInfo',method]).flat());
});

test('target filtering cannot skip invalid siblings, duplicate keys, depth, node, byte or count limits',async()=>{
  const target=entry(0).outpoint;
  for(const [bad,message] of [
    [JSON.stringify({entries:[entry(0),entry(0)]}),/UTXO/],
    [JSON.stringify({entries:[entry(0),entry(1,{scriptPublicKey:'000051'})]}),/UTXO/],
    [JSON.stringify({entries:[entry(0)]}).replace('"100000000"','1.000000000000000000001'),/RPC_INTEGER/],
    [JSON.stringify({entries:[entry(0)]}).replace('"100000000"','1e8'),/RPC_INTEGER/],
    [JSON.stringify({entries:[entry(0)]}).replace('"index":0','"index":-0'),/RPC_INTEGER/],
    ['{"entries":[],"entries":[]}',/DUPLICATE/],
    ['['.repeat(257)+'1'+']'.repeat(257),/DEPTH/],
    ['{"entries":[],"pad":['+'0,'.repeat(160000)+'1]}',/LIMIT/],
    ['{"entries":[],"pad":"'+'界'.repeat(3000000)+'"}',/LIMIT/],
    [JSON.stringify({entries:many(10001)}),/LIMIT/],[' '.repeat(8388609),/LIMIT/]
  ]) {
    respond=(q,ws)=>{if(q.method===method){ws.receive(`{"id":${q.id},"params":${bad}}`);return null;}};
    await assert.rejects(live(target),message);
  }
});

test('unindexed, unsynced and wrong-network nodes cannot supply a snapshot',async()=>{
  for(const [change,error] of [[{hasUtxoIndex:false},/INDEX/],[{isSynced:false},/UNSYNCED/],[{networkId:'mainnet'},/NETWORK/]]) {
    respond=q=>q.method==='getServerInfo'?{...server,...change}:undefined;
    await assert.rejects(live(),error);
  }
  assert.ok(!requests.includes(method));
});

test('cancellation and disconnection stop a pending refresh without retries',async()=>{
  respond=q=>q.method===method?null:undefined;
  for(const cancel of [true,false]) {
    const controller=new AbortController(),pending=live(null,controller.signal); await tick();
    assert.equal(requests.at(-1),method);
    if(cancel) controller.abort(); else sockets.at(-1).onclose();
    await assert.rejects(pending);
  }
  assert.equal(sockets.length,2);
});
