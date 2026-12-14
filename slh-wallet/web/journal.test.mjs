import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {encodeAddress} from '../../base/src/address.js';
import {encodeRecords,fingerprint,openJournal} from './journal.js';

const hash=n=>n.toString(16).padStart(64,'0');
const recipient=encodeAddress(0,new Uint8Array(32),'kaspatest');
function row(n=1) {
  return {network:'testnet-10',txid:hash(n),outpoint:{transactionId:hash(10000+n),index:7},
    fingerprint:hash(20000+n),recipient,paymentSompi:'30000000',feeSompi:'20000000',
    lastAttemptAt:new Date(1700000000000+n).toISOString(),outcome:'unknown'};
}

test('fingerprint hashes the canonical RPC JSON with exact integers, witness, budget and mass',()=>{
  const input={signatureScript:'ab',computeBudget:400};
  const rpc={inputs:[input],storageMass:9007199254740993n};
  const text='{"inputs":[{"signatureScript":"ab","computeBudget":400}],"storageMass":9007199254740993}';
  const digest=createHash('sha256').update(text).digest('hex');
  assert.equal(fingerprint(rpc),digest);
  for(const patch of [{signatureScript:'cd'},{computeBudget:401}]) {
    assert.notEqual(fingerprint({...rpc,inputs:[{...input,...patch}]}),digest);
  }
  assert.notEqual(fingerprint({...rpc,storageMass:0n}),digest);
});

test('session handoff is synchronous, public and independent of caller mutations',async()=>{
  const j=await openJournal(true), attempt=row();
  assert.equal(j.persistent,false);
  assert.equal(j.sessionText(),null);
  await j.put(attempt);
  attempt.outpoint.index++;
  (await j.page())[0].outpoint.index++;
  assert.deepEqual(JSON.parse(j.sessionText()),[row()]);
  const restored=await openJournal(true);
  assert.equal(await restored.import(j.sessionText()),1);
  await j.clear();
  assert.equal(j.sessionText(),null);
  const result={...row(),outcome:'submitted'};
  await restored.put(result);
  assert.deepEqual(await restored.page(),[result]);
});

test('import appends only new TXIDs, keeps competing inputs and orders ties by descending TXID',async()=>{
  const j=await openJournal(true), a=row(), b={...row(2),outpoint:a.outpoint,lastAttemptAt:a.lastAttemptAt};
  await j.put(a);
  const text=encodeRecords([{...a,fingerprint:hash(42),outcome:'rejected'},b,row(3)]);
  assert.equal(await j.import(text),2);
  assert.equal(await j.import(text),0);
  assert.deepEqual(await j.page(0,2),[row(3),b]);
  assert.deepEqual(await j.page(2,2),[a]);
  assert.deepEqual(await j.page(3,2),[]);
  await assert.rejects(j.page(-1,2),/JOURNAL_LIMIT/);
  await assert.rejects(j.page(0,0),/JOURNAL_LIMIT/);
});

test('warnings distinguish exact replay, competing signatures, drafts and possible double payment',async()=>{
  const j=await openJournal(true), a=row(), b=row(2);
  const {outpoint,recipient,paymentSompi}=a;
  const draft={outpoint,recipient,paymentSompi};
  assert.equal(await j.warnings(draft),'');
  await j.put(a);
  assert.match(await j.warnings(a),new RegExp(`replay.*${a.txid}`));
  for(const value of [draft,{...a,fingerprint:b.fingerprint},{...a,txid:b.txid}]) {
    assert.match(await j.warnings(value),new RegExp(`Same input.*${a.txid}`));
  }
  assert.match(await j.warnings({...draft,outpoint:b.outpoint}),new RegExp(`Same recipient and amount.*${a.txid}`));
  assert.equal(await j.warnings({...b,paymentSompi:'1'}),'');
  await j.put({...a,outcome:'submitted'});
  assert.ok((await j.warnings(b)).includes(a.txid));
  await j.put({...a,outcome:'rejected'});
  assert.equal(await j.warnings(b),'');
  assert.ok((await j.warnings(draft)).includes(a.txid));
  await j.import(encodeRecords([b,row(3),{...row(4),outpoint},{...row(5),outpoint}]));
  const warnings=await j.warnings(a);
  assert.equal(warnings.split('\n').length,3);
  assert.match(warnings,/replay/);
  assert.match(warnings,/Same input/);
  assert.match(warnings,/Both payments/);
});

test('invalid data never enters a backup or partially imports',async()=>{
  const j=await openJournal(true), a=row();
  for(const patch of [{network:'mainnet'},{txid:'bad'},{fingerprint:'F'.repeat(64)},{recipient:'kaspatest:bad'},
    {paymentSompi:30000000},{paymentSompi:'00'},{feeSompi:'0'},{feeSompi:'18446744073709551616'},
    {outpoint:{...a.outpoint,index:2**32}},{outpoint:{...a.outpoint,index:'7'}},{outpoint:{...a.outpoint,secret:'x'}},
    {lastAttemptAt:123},{lastAttemptAt:'2026-02-30T00:00:00.000Z'},{outcome:'accepted'},{signatureScript:'ab'}]) {
    const bad={...a,...patch};
    assert.throws(()=>encodeRecords([bad]),/JOURNAL/);
    await assert.rejects(j.put(bad),/JOURNAL/);
    await assert.rejects(j.import(JSON.stringify([row(2),bad])),/JOURNAL/);
  }
  await assert.rejects(j.import(JSON.stringify([a,a])),/JOURNAL_CONFLICT/);
  await assert.rejects(j.import(encodeRecords([a]).replace('"index":7','"index":0,"index":7')),/JOURNAL/);
  await assert.rejects(j.import('{"records":[]}'),/JOURNAL/);
  await assert.rejects(j.import(' '.repeat(1024*1024)+'[]'),/JOURNAL_LIMIT/);
  assert.equal(j.sessionText(),null);
});

test('a full session still allows result updates, handoff and cleanup',async()=>{
  const j=await openJournal(true);
  await j.import(encodeRecords(Array.from({length:999},(_,i)=>row(i+1))));
  await assert.rejects(j.import(encodeRecords([row(1000),row(1001)])),/JOURNAL_LIMIT/);
  assert.deepEqual(await j.page(0,1),[row(999)]);
  await j.put(row(1000));
  await assert.rejects(j.put(row(1001)),/JOURNAL_LIMIT/);
  await j.put({...row(1000),outcome:'submitted'});
  assert.equal(await (await openJournal(true)).import(j.sessionText()),1000);
  await j.clear();
  await j.put(row(1001));
  assert.deepEqual(await j.page(),[row(1001)]);
});
