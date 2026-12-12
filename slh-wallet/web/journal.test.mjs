import test from 'node:test';
import assert from 'node:assert/strict';
import {Journal,observation,signedOutpoint} from './journal.js';
import {journalLimit,readJournal} from './journal-format.js';
import {readPublic} from './public-json.js';
import {RpcError} from '../../base/src/rpc.js';

const id='a'.repeat(64), cursor='b'.repeat(64), accepting='c'.repeat(64);
const op={transactionId:'d'.repeat(64),index:7};
function payment() {
  return {p:{txId:id,tx:{inputs:[op]}},rpc:{inputs:[{previousOutpoint:op,signatureScript:'synthetic',computeBudget:400}],storageMass:12n}};
}
const ok={call:async()=>({transactionId:id})};
async function recorded() {
  const j=new Journal();
  await j.submit(ok,payment(),cursor);
  return j;
}
test('both signed formats yield only a checked uint32 outpoint',()=>{
  const input={...op,index:7n};
  for (const i of [{...input,signatureScript:'synthetic'},{previousOutpoint:input}]) {
    assert.deepEqual(signedOutpoint({inputs:[i]}),op);
  }
  for (const index of [0n,0xffffffffn]) assert.equal(signedOutpoint({inputs:[{...op,index}]}).index,Number(index));
  for (const index of [null,'7',7,-1n,0x100000000n]) assert.throws(()=>signedOutpoint({inputs:[{...op,index}]}),/SIGNED/);
  for (const inputs of [[],{0:input,length:1},[input,input],[{...input,previousOutpoint:null}],[{...input,transactionId:id.toUpperCase()}]]) {
    assert.throws(()=>signedOutpoint({inputs}),/SIGNED/);
  }
});
test('timeout after receipt stays unknown until a fresh node observation, never retries',async()=>{
  const j=new Journal(), received=[];
  const rpc={async call(method,params,timeout) {
    received.push([method,params,timeout,j.byId(id).status]);
    throw new Error('RPC_TIMEOUT');
  }};
  const row=await j.submit(rpc,payment(),cursor);
  assert.equal(row.status,'unknown');
  assert.equal(j.observe(id,{pending:true}),'pending');
  assert.equal(j.observe(id,{hit:{txid:id,accepting}}),'accepted');
  assert.equal(j.byId(id).outcome,'unknown');
  assert.deepEqual(received,[['submitTransaction',{transaction:payment().rpc,allowOrphan:false},30000,'unknown']]);
});
test('only explicit rejection for this transaction counts as rejection',async()=>{
  const reason=`Rejected transaction ${id}: policy`;
  for (const [reply,expected] of [
    [{transactionId:id},'submitted'],[{transactionId:cursor},'unknown'],[{},'unknown'],
    [new RpcError('submitTransaction',reason),'rejected'],[new RpcError('submitTransaction',{message:reason}),'rejected'],
    [new RpcError('submitTransaction',reason.replace(id,cursor)),'unknown'],[new RpcError('getSink',reason),'unknown'],
    [new RpcError('submitTransaction',`Rejected transaction ${id}: `),'unknown'],
    [new RpcError('submitTransaction','Server error'),'unknown'],[new Error('NODE_DISCONNECTED'),'unknown']
  ]) {
    const row=await new Journal().submit({call(){ if(reply instanceof Error) throw reply; return reply; }},payment(),cursor);
    assert.equal(row.outcome,expected); assert.equal(row.status,expected); assert.equal(row.accepting,null);
  }
});
test('Full acceptance can disappear, become pending and move to another block',async()=>{
  const j=await recorded();
  j.observe(id,{hit:{txid:id,accepting}});
  for (const [reply,state] of [[null,'unavailable'],[{label:'Indexer hint'},'unavailable'],[{pending:true},'pending'],[{pending:false},'unconfirmed']]) {
    assert.equal(j.observe(id,reply),state); assert.equal(j.byId(id).accepting,accepting);
  }
  assert.equal(j.observe(id,{hit:{txid:id,accepting:cursor}}),'accepted');
  assert.equal(j.byId(id).accepting,cursor);
  for (const hit of [{txid:cursor,accepting},{txid:id,accepting:'bad'},false]) assert.throws(()=>observation(id,{hit,pending:false}),/STATUS/);
  assert.throws(()=>observation(id,{hit:{txid:id,accepting},pending:true}),/STATUS/);
  for (const pending of [undefined,null,0,'false']) assert.equal(observation(id,{pending}),'unavailable');
});
test('same outpoint blocks other TXIDs and changes omitted from consensus TXID',async()=>{
  const j=await recorded(), other=payment(); other.p.txId=cursor;
  assert.throws(()=>j.identify(other),/CONFLICT/);
  for (const change of [rpc=>rpc.inputs[0].signatureScript='other',rpc=>rpc.inputs[0].computeBudget++,rpc=>rpc.storageMass++]) {
    const copy=payment(); change(copy.rpc);
    assert.throws(()=>j.identify(copy),/WITNESS_CONFLICT/);
  }
});
test('stale or missing review cannot replay and a current review permits a single write',async()=>{
  const j=await recorded(); let count=0;
  const rpc={call(){ count++; return {transactionId:id}; }};
  await assert.rejects(j.submit(rpc,payment(),cursor),/CHANGED/);
  j.observe(id,{pending:false}); const old=j.byId(id);
  j.observe(id,{pending:true});
  for (const prior of [old,j.byId(id)]) await assert.rejects(j.submit(rpc,payment(),cursor,prior),/CHANGED/);
  assert.equal(count,0);
  j.observe(id,{pending:false}); const prior=j.byId(id);
  await j.submit(rpc,payment(),cursor,prior);
  await assert.rejects(j.submit(rpc,payment(),cursor,prior),/CHANGED/);
  assert.equal(count,1); assert.equal(j.records().length,1);
});
test('imported unconfirmed metadata cannot substitute for a live check',async()=>{
  const j=await recorded(); j.observe(id,{pending:false});
  const restored=new Journal(); restored.merge(j.file());
  let count=0;
  const rpc={call(){count++; return {transactionId:id};}};
  await assert.rejects(restored.submit(rpc,payment(),cursor,restored.byId(id)),/CHANGED/);
  j.merge(restored.file());
  await assert.rejects(j.submit(rpc,payment(),cursor,j.byId(id)),/CHANGED/);
  assert.equal(count,0);
});
test('restart restores metadata alone and a merge cannot overwrite local observations',async()=>{
  const j=await recorded(), wire=JSON.stringify(j.file());
  assert.doesNotMatch(wire,/synthetic|signature|script|wallet|recipient|password|amount|inputs|rpc/i);
  const fresh=new Journal(); fresh.merge(readPublic(wire));
  assert.deepEqual(fresh.file(),j.file()); assert.ok(fresh.identify(payment()).previous);
  fresh.observe(id,{pending:true}); fresh.merge(readPublic(wire));
  assert.equal(fresh.byId(id).status,'pending');
});
test('strict, bounded imports are atomic under conflicting, malformed and duplicate data',async()=>{
  const j=await recorded(), file=j.file(), [r]=file.records;
  const another={...r,txid:cursor,outpoint:`${id}:0`};
  for (const data of [null,{...file,network:'mainnet'},{...file,format:'other'},{...file,signed:true},
    ...[{txid:[]},{fingerprint:'bad'},{cursor:null},{outpoint:`${id}:00`},{outpoint:`${id}:4294967296`},
      {status:'accepted'},{status:'<script>'},{outcome:'accepted'},{outcome:[]},{accepting:'x'},
      {attemptedAt:'2026-02-30T12:34:56.123Z'},{updatedAt:0},{signatureScript:'bad'}]
      .map(patch=>({...file,records:[{...r,...patch}]})),
    {...file,records:new Array(1)},{...file,records:Object.assign([r],{signed:'bad'})},
    {...file,records:[r,r]},{...file,records:[another,{...r,fingerprint:cursor}]},
    {...file,records:[another,{...r,txid:accepting}]},{...file,records:[{...r,outpoint:`${id}:2`}]}]) {
    assert.throws(()=>j.merge(data)); assert.deepEqual(j.file(),file);
  }
  const text=JSON.stringify(file);
  assert.throws(()=>readPublic(text.replace('"txid":','"txid":"bad","txid":')),/JSON/);
  assert.throws(()=>readPublic('['.repeat(20)+']'.repeat(20)),/JSON/);
  const full={...file,records:Array.from({length:journalLimit},(_,index)=>({...r,txid:index.toString(16).padStart(64,'0'),outpoint:`${id}:${index}`,accepting}))};
  const restored=readJournal(readPublic(JSON.stringify(full)));
  assert.equal(restored.records.length,journalLimit);
  assert.throws(()=>j.merge(full),/JOURNAL_LIMIT/);
  assert.throws(()=>readJournal({...full,records:[...full.records,r]}),/JOURNAL_LIMIT/);
  assert.deepEqual(j.file(),file);
});
