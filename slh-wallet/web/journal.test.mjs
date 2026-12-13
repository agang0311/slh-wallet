import test from 'node:test';
import assert from 'node:assert/strict';
import {Journal,archiveDepth,observation,signedOutpoint} from './journal.js';
import {journalFile,journalLimit,readJournal} from './journal-format.js';
import {readPublic} from './public-json.js';
import {RpcError} from '../../base/src/rpc.js';

const id='a'.repeat(64), cursor='b'.repeat(64), accepting='c'.repeat(64);
const op={transactionId:'d'.repeat(64),index:7};
const guard=()=>{}, consent=()=>true, ok={call:async()=>({transactionId:id})};
function payment() {
  return {p:{txId:id,tx:{inputs:[op]}},rpc:{inputs:[{previousOutpoint:op,signatureScript:'synthetic',computeBudget:400}],storageMass:12n}};
}
async function session(solo=false) {
  const j=new Journal(); await j.open(solo); assert.equal(j.persistent,false); return j;
}
const send=(j,rpc=ok,previous,check=guard,backup=consent)=>j.submit(rpc,payment(),cursor,previous,check,backup);
async function recorded() { const j=await session(); await send(j); return j; }
const observe=async(j,result)=>j.observe(id,result,await j.byId(id));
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
test('explicit session mode, fallback and mandatory consent/guard fail closed',async()=>{
  assert.equal((await session(true)).openError,'JOURNAL_STORAGE');
  let writes=0;
  const rpc={call(){writes++;}};
  for (const [check,backup] of [[guard,null],[null,consent],[guard,()=>false],[()=>false,consent],
    [async()=>true,consent],[()=>{throw Error('hidden');},consent]]) {
    const j=await session();
    await assert.rejects(send(j,rpc,undefined,check,backup),/CHANGED|hidden/);
    assert.equal(writes,0);
  }
});
test('unknown precedes session backup, synchronous guard and one timeout, never retries',async()=>{
  const j=await session(), order=[];
  const rpc={async call(method,params,timeout) {
    order.push([method,params,timeout,(await j.byId(id)).status]); throw new Error('RPC_TIMEOUT');
  }};
  const row=await send(j,rpc,undefined,()=>{order.push('guard');},async(file,attempt)=>{
    order.push([file.records[0].outcome,attempt.status,(await j.byPoint(op)).token===attempt.token]); return true;
  });
  assert.deepEqual(order,[['unknown','unknown',true],'guard',['submitTransaction',{transaction:payment().rpc,allowOrphan:false},30000,'unknown']]);
  assert.equal(row.status,'unknown'); assert.equal(await observe(j,{pending:true}),'pending');
  assert.equal(await observe(j,{hit:{txid:id,accepting}}),'accepted'); assert.equal((await j.byId(id)).outcome,'unknown');
});
test('canonical RPC copy pins nested data and bigint without structuredClone',async()=>{
  const fresh=payment(), expected=payment();
  for(const sample of [fresh,expected]) sample.rpc.outputs=[{value:9007199254740993n,covenant:null}];
  const other=await session(); let sent;
  const original=globalThis.structuredClone;
  try {
    globalThis.structuredClone=undefined;
    await other.submit({call(m,p){sent=p.transaction;}},fresh,cursor,undefined,guard,()=>{
      fresh.rpc.storageMass++; fresh.rpc.inputs[0].signatureScript='changed'; fresh.rpc.outputs[0].value++; return true;
    });
  } finally { globalThis.structuredClone=original; }
  assert.deepEqual(sent,expected.rpc);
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
    const row=await send(await session(),{call(){ if(reply instanceof Error) throw reply; return reply; }});
    assert.equal(row.outcome,expected); assert.equal(row.status,expected); assert.equal(row.accepting,null);
  }
});
test('archive requires depth and exact Full spend, keeps conflict index, reactivates on change or loss',async()=>{
  const j=await recorded(), hit={txid:id,accepting,confirmations:archiveDepth,tx:{inputs:[{previousOutpoint:op}]}};
  for (const patch of [{confirmations:archiveDepth-1n},{confirmations:null},{confirmations:1000},{tx:null},
    {tx:{inputs:[{previousOutpoint:{...op,index:0}}]}},{tx:{inputs:[...hit.tx.inputs,...hit.tx.inputs]}}]) {
    assert.equal(await observe(j,{hit:{...hit,...patch}}),'accepted'); assert.equal((await j.byId(id)).archived,false);
  }
  await observe(j,{hit}); assert.equal((await j.byPoint(op)).archived,true);
  const restored=await session(); await restored.merge(j.file()); assert.equal((await restored.byId(id)).archived,false);
  const other=payment(); other.p.txId=cursor; await assert.rejects(j.identify(other),/CONFLICT/);
  await observe(j,{hit:{...hit,accepting:cursor}}); assert.equal((await j.byId(id)).archived,false);
  await observe(j,{hit:{...hit,accepting:cursor}}); assert.equal((await j.byId(id)).archived,true);
  for (const [reply,state] of [[null,'unavailable'],[{label:'Indexer hint'},'unavailable'],[{pending:true},'pending'],[{pending:false},'unconfirmed']]) {
    assert.equal(await observe(j,reply),state); const row=await j.byId(id);
    assert.equal(row.accepting,cursor); assert.equal(row.archived,false);
  }
  for (const hit of [{txid:cursor,accepting},{txid:id,accepting:'bad'},false]) assert.throws(()=>observation(id,{hit,pending:false}),/STATUS/);
  assert.throws(()=>observation(id,{hit:{txid:id,accepting},pending:true}),/STATUS/);
  for (const pending of [undefined,null,0,'false']) assert.equal(observation(id,{pending}),'unavailable');
});
test('same outpoint blocks other TXIDs and changes omitted from consensus TXID',async()=>{
  const j=await recorded(), other=payment(); other.p.txId=cursor;
  await assert.rejects(j.identify(other),/CONFLICT/);
  for (const change of [rpc=>rpc.inputs[0].signatureScript='other',rpc=>rpc.inputs[0].computeBudget++,rpc=>rpc.storageMass++]) {
    const copy=payment(); change(copy.rpc); await assert.rejects(j.identify(copy),/WITNESS_CONFLICT/);
  }
});
test('stale review, stale observation and reused replay grant cannot write',async()=>{
  const j=await recorded(); let count=0;
  const rpc={call(){ count++; return {transactionId:id}; }};
  await assert.rejects(send(j,rpc),/CHANGED/);
  await observe(j,{pending:false}); const old=await j.byId(id);
  await observe(j,{pending:true}); await assert.rejects(j.observe(id,{pending:false},old),/CHANGED/);
  for (const prior of [old,await j.byId(id)]) await assert.rejects(send(j,rpc,prior),/CHANGED/);
  assert.equal(count,0);
  await observe(j,{pending:false}); const prior=await j.byId(id);
  const next=await send(j,rpc,prior); assert.notEqual(next.token,prior.token); assert.ok(next.version>prior.version);
  await assert.rejects(send(j,rpc,prior),/CHANGED/); assert.equal(count,1);
});
test('in-flight attempt blocks concurrent observations and replay even during session backup',async()=>{
  const j=await session(); let count=0;
  async function compete() {
    const prior=await j.byId(id);
    await assert.rejects(j.observe(id,{pending:false},prior),/JOURNAL_BUSY/);
    await assert.rejects(send(j,{call(){count++;}},prior),/JOURNAL_BUSY|CHANGED/);
    return true;
  }
  await send(j,{async call(){ count++; await compete(); return {transactionId:id}; }},undefined,guard,compete);
  assert.equal(count,1); assert.equal((await j.byId(id)).outcome,'submitted');
  assert.equal(await observe(j,{pending:false}),'unconfirmed');
});
test('public metadata cannot grant replay or replace local observations',async()=>{
  const j=await recorded(); await observe(j,{pending:false}); const wire=JSON.stringify(j.file());
  assert.doesNotMatch(wire,/synthetic|signature|script|wallet|recipient|password|amount|inputs|rpc|token|version/i);
  const restored=await session(); await restored.merge(readPublic(wire));
  assert.deepEqual(restored.file().records,j.file().records); assert.ok((await restored.identify(payment())).previous);
  let count=0; const rpc={call(){count++;}};
  await assert.rejects(send(restored,rpc,await restored.byId(id)),/CHANGED/);
  await j.merge(restored.file()); await assert.rejects(send(j,rpc,await j.byId(id)),/CHANGED/); assert.equal(count,0);
  await observe(restored,{pending:true}); await restored.merge(readPublic(wire)); assert.equal((await restored.byId(id)).status,'pending');
});
test('restored metadata stays private and an untrusted scan cursor cannot grant replay',async()=>{
  const original=await recorded(), j=await session();await j.merge(original.file());
  const row=await j.byId(id);assert.equal(row.imported,true);assert.equal(row.checked,false);
  assert.equal(await observe(j,{pending:false}),'unavailable');
  await assert.rejects(send(j,ok,await j.byId(id)),/CHANGED/);
  assert.equal((await j.byId(id)).checked,true);assert.doesNotMatch(JSON.stringify(j.file()),/imported|checked/);
  assert.equal(await j.observe(id,{pending:false},await j.byId(id),accepting),'unconfirmed');
  await send(j,ok,await j.byId(id));assert.equal((await j.byId(id)).imported,false);
  assert.deepEqual([...await j.locks([op,{...op,index:8}])],[[`${op.transactionId}:7`,id]]);
});
test('strict imports are atomic under conflicting, malformed and duplicate data',async()=>{
  const j=await recorded(), file=j.file(), [r]=file.records;
  const another={...r,txid:cursor,outpoint:`${id}:0`};
  for (const data of [null,{...file,network:'mainnet'},{...file,format:'other'},{...file,signed:true},
    {...file,count:0},{...file,count:'1'},{...file,part:0},{...file,batch:'invalid'},
    ...[{txid:[]},{fingerprint:'bad'},{cursor:null},{outpoint:`${id}:00`},{outpoint:`${id}:4294967296`},
      {status:'accepted'},{status:'<script>'},{outcome:'accepted'},{outcome:[]},{accepting:'x'},
      {attemptedAt:'2026-02-30T12:34:56.123Z'},{updatedAt:0},{signatureScript:'bad'},{archived:true},{token:id}]
      .map(patch=>({...file,records:[{...r,...patch}]})),
    {...file,records:new Array(1)},{...file,records:Object.assign([r],{signed:'bad'})},
    {...file,count:2,records:[r,r]},{...file,count:2,records:[another,{...r,fingerprint:cursor}]},
    {...file,count:2,records:[another,{...r,txid:accepting}]},{...file,records:[{...r,outpoint:`${id}:2`}]}]) {
    await assert.rejects(j.merge(data)); assert.deepEqual(j.file().records,file.records);
  }
  const text=JSON.stringify(file);
  assert.throws(()=>readPublic(text.replace('"txid":','"txid":"bad","txid":')),/JSON/);
  assert.throws(()=>readPublic('['.repeat(20)+']'.repeat(20)),/JSON/);
});
test('volume totals are required safe integers with one-based parts, including empty backups',async()=>{
  const j=await session();
  const {file,next}=await j.volume();
  assert.deepEqual([file.part,file.parts,file.count,next],[1,1,0,null]);
  assert.equal(j.file().parts,1);
  const {parts,...missing}=file;
  assert.throws(()=>readJournal(missing),/JOURNAL/);
  for(const invalid of [undefined,null,false,'1',0,-1,1.5,NaN,Infinity,9007199254740992n]) {
    assert.throws(()=>readJournal({...file,parts:invalid}),/JOURNAL/);
    assert.throws(()=>readJournal({...file,part:invalid}),/JOURNAL/);
  }
  assert.throws(()=>readJournal({...file,part:2n,parts:1n}),/JOURNAL/);
  const records=(await recorded()).file().records;
  const second=journalFile(records,cursor,2,3);
  const parsed=readPublic(JSON.stringify(second));
  assert.equal(parsed.parts,3n); assert.deepEqual(readJournal(parsed),second);
});
test('session export ties all parts to one generation and limit, surviving duplicate merges',async()=>{
  const j=await recorded(), [r]=j.file().records;
  const extra=n=>({...r,txid:n.toString(16).padStart(64,'0'),outpoint:`${id}:${n}`});
  await j.merge(journalFile([extra(1),extra(2)]));
  const {file,next}=await j.volume(null,2);
  assert.deepEqual([file.part,file.parts,file.count],[1,2,2]);
  assert.ok(next.generation); assert.equal(Object.hasOwn(file,'generation'),false);
  await assert.rejects(j.volume(next,1),/JOURNAL_CHANGED/);
  await j.merge(file);
  const last=await j.volume(next);
  assert.deepEqual([last.file.batch,last.file.part,last.file.parts,last.file.count,last.next],[file.batch,2,2,1,null]);
  await observe(j,{pending:true});
  await assert.rejects(j.volume(next),/JOURNAL_CHANGED/);
  const restart=await j.volume(null,2); assert.notEqual(restart.file.batch,file.batch);
  await j.merge(journalFile([extra(0)]));
  await assert.rejects(j.volume(restart.next),/JOURNAL_CHANGED/);
});
test('bounded session handoff, paged export and import beyond 1000, no eviction on overflow',async()=>{
  const [r]=(await recorded()).file().records;
  const full=journalFile(Array.from({length:journalLimit},(_,index)=>({...r,txid:index.toString(16).padStart(64,'0'),outpoint:`${id}:${index}`,accepting})));
  const j=await session(); await j.merge(readJournal(readPublic(JSON.stringify(full,null,2))));
  const restored=await session(); let next=null, batch, part=0;
  do {
    const volume=await j.volume(next); next=volume.next; batch??=volume.file.batch;
    assert.equal(volume.file.parts,Math.ceil(journalLimit/500));
    assert.equal(volume.file.batch,batch); assert.equal(volume.file.part,++part);
    await restored.merge(readPublic(JSON.stringify(volume.file)));
  } while(next);
  assert.ok(part>1); assert.equal((await restored.page()).total,journalLimit);
  const first=await j.volume();
  let writes=0; await assert.rejects(send(j,{call(){writes++;}}),/JOURNAL_LIMIT/); assert.equal(writes,0);
  assert.equal((await j.volume(first.next)).file.batch,first.file.batch);
  assert.equal(j.file().records.length,journalLimit);
  assert.throws(()=>journalFile([...full.records,r]),/JOURNAL_LIMIT/);
  for (const limit of [0,-1,1.1,201]) await assert.rejects(j.page(null,limit));
  await assert.rejects(j.volume(null,journalLimit+1));
});
