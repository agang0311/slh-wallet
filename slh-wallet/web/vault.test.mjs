// Synthetic bytes only. No wallet files, SLH signatures, browser or network needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readVault,timeoutMs} from './vault-format.js';
import {encryptVault,decryptVault} from './vault.js';

const bytes = value => new TextEncoder().encode(value);
const password = () => bytes('test-only password ⛵');
const material = Uint8Array.from({length:48},(_,i)=>i+1);
const pk = new Uint8Array(32).fill(0x5a);
const seal = () => encryptVault(password(),material,pk);
const change = s => (s[0]==='0'?'1':'0')+s.slice(1);

test('wallet file round trip and password buffer cleanup',()=>{
  const input=password(), text=encryptVault(input,material,pk);
  assert.ok(input.every(x=>x===0));
  const file=readVault(text), other=readVault(seal());
  for (const field of ['salt','nonce','ciphertext']) assert.notEqual(file[field],other[field]);
  const secret=password(), opened=decryptVault(secret,text);
  assert.equal(opened.pk,'5a'.repeat(32));
  assert.deepEqual(opened.material,material);
  assert.ok(secret.every(x=>x===0));
  opened.material.fill(0);
});

test('authentication covers public metadata and ciphertext',()=>{
  const text=seal(), file=readVault(text);
  const wrong=bytes('wrong password');
  assert.throws(()=>decryptVault(wrong,text),/DECRYPT/);
  assert.ok(wrong.every(x=>x===0));
  for (const field of ['pk','nonce','salt','ciphertext']) {
    const modified=JSON.stringify({...file,[field]:change(file[field])});
    assert.throws(()=>decryptVault(password(),modified),/DECRYPT/);
  }
});

test('file format rejects duplicates, unsupported parameters and noncanonical encodings',()=>{
  const text=seal(), file=readVault(text);
  for (const patch of [{network:'mainnet'},{contract:'slh-pay-v1'},{format:'slh-wallet/2'},
    {kdf:'m=4294967295'},{cipher:'none'},{pk:file.pk.toUpperCase()},{nonce:undefined},
    {salt:'zz'.repeat(16)},{ciphertext:file.ciphertext.slice(2)},{extra:true}]) {
    assert.throws(()=>readVault(JSON.stringify({...file,...patch})),/FILE/);
  }
  assert.throws(()=>readVault('{"salt":"'+file.salt+'",'+text.slice(1)),/FILE/);
  assert.throws(()=>readVault(text+' '.repeat(4096)),/FILE/);
});

test('only whole minutes from 1 through 60 are allowed',()=>{
  for (const n of [1,3,5,10,15,30,60]) assert.equal(timeoutMs(n),n*60000);
  for (const n of [0,61,-1,NaN,Infinity,1.5,'5',null]) assert.throws(()=>timeoutMs(n),/TIMEOUT/);
});
