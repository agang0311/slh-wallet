// Offline worker. Only an authenticated vault session may sign transactions.
import {network} from './domain.js';
import {encryptVault,decryptVault} from './vault.js';
import {timeoutMs} from './vault-format.js';
import {xchacha20poly1305} from '@noble/ciphers/chacha.js';
import {slh_dsa_sha2_128s as slh} from '@noble/post-quantum/slh-dsa.js';
import {sha256,sha512} from '@noble/hashes/sha2.js';
import {pbkdf2} from '@noble/hashes/pbkdf2.js';
import {hkdf} from '@noble/hashes/hkdf.js';
import {hexToBytes as bytes, bytesToHex as hex} from '@noble/hashes/utils.js';
import {ascii, check, same} from '../../base/src/bytes.js';
import {blake2b256} from '../../base/src/hashes.js';
import {plan, readDraft, redeem, watchOf, WITNESS_BYTES, maxPayment} from './payment.js';
import {readPublic} from './public-json.js';
import {reconstruct} from './reconstruct.js';
import {fixture} from 'wallet:vectors';
import {words} from 'wallet:words';
import {mnemonic} from './mnemonic.js';

const untext = data => new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
function create() {
  const entropy = crypto.getRandomValues(new Uint8Array(32));
  try {
    let acc = 0, count = 0;
    const list = [];
    for (const b of [...entropy, sha256(entropy)[0]]) {
      acc = (acc<<8) | b; count += 8;
      if (count >= 11) { count -= 11; list.push(words[(acc>>count)&2047]); }
    }
    return {list, commitment:hex(sha256(ascii(list.join(' '))))};
  } finally { entropy.fill(0); }
}
async function derive(data, allowPublic=false) {
  let phrase, salt, seed, material;
  try {
    phrase = mnemonic(untext(data.phrase),allowPublic);
    if (data.op === 'backup') check(data.commitment === hex(sha256(phrase)), 'BACKUP');
    salt = ascii('mnemonic' + untext(data.pass).normalize('NFKD'));
    // The shared public known-answer signature uses the historical TN10 key.
    // Real backup and restoration always use this signer's compiled network.
    const domain = ascii('kaspa/slh-wallet/v1'), info = ascii(`FIPS205/keygen/${allowPublic?'testnet-10':network}`);
    if (crypto.subtle) {
      const password = await crypto.subtle.importKey('raw',phrase,'PBKDF2',false,['deriveBits']);
      seed = new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-512',iterations:2048,salt},password,512));
      const ikm = await crypto.subtle.importKey('raw',seed,'HKDF',false,['deriveBits']);
      material = new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt:domain,info},ikm,384));
    } else {
      // Android content URIs may have getRandomValues but no SubtleCrypto.
      seed = pbkdf2(sha512,phrase,salt,{c:2048,dkLen:64});
      material = hkdf(sha256,seed,domain,info,48);
    }
    const pair=slh.keygen(material);
    try {
      if (!allowPublic) pair.file=encryptVault(data.password,material,pair.publicKey);
      return pair;
    } catch (error) { pair.secretKey.fill(0); throw error; }
  } finally {
    for (const b of [phrase,salt,seed,material,data.phrase,data.pass]) b?.fill(0);
  }
}
async function selfCheck() {
  const {secretKey,publicKey} = await derive({phrase:ascii('abandon '.repeat(23)+'art'),pass:ascii('TREZOR')},true);
  secretKey.fill(0);
  const watch = watchOf(publicKey), sig = bytes(fixture.sig);
  const digest = bytes(fixture.digest);
  check(watch.address === fixture.address && watch.pk === fixture.pk &&
    slh.verify(sig,digest,publicKey) && await reconstruct(publicKey,sig,digest),'SELF');
  for (const [index,example] of fixture.examples.entries()) {
    const intent = readDraft(readPublic(example.tx),watch);
    const p = plan(watch,intent), full = index === 1;
    const size = BigInt(WITNESS_BYTES) + (full ? 200n : 253n);
    check(p.digest === example.digest && p.txId === example.txId && p.tx.outputs.length === (full ? 1 : 2) &&
      p.mass.storageMass === (full ? 555n : 40000n) && p.mass.size === size && p.mass.relayFloor === size*200n &&
      (!full || (p.change === 0n && intent.payment === maxPayment(intent.coin,intent.fee))),'SELF');
  }
  sig[7855] ^= 1;
  check(!slh.verify(sig,digest,publicKey) && !(await reconstruct(publicKey,sig,digest)), 'SELF');
  return {checked:true};
}
// A fresh in-memory wrapping key per worker. Prefer a non-extractable CryptoKey.
let session, timer, busy = false;
function close() {
  clearTimeout(timer);
  session?.fallbackKey?.fill(0); session=null;
  self.close();
}
function checkSession() {
  check(session && Date.now()<session.until && performance.now()<session.end,'LOCKED');
}
function arm(minutes) {
  const duration=timeoutMs(minutes);
  session.until=Date.now()+duration; session.end=performance.now()+duration;
  clearTimeout(timer);
  timer=setTimeout(()=>{ self.postMessage({expired:true}); close(); },duration);
}
async function seal(publicKey,secretKey,minutes) {
  if (crypto.subtle) {
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const sealed=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:publicKey},key,secretKey);
    session={publicKey,key,iv,sealed};
  } else {
    const fallbackKey=crypto.getRandomValues(new Uint8Array(32));
    const iv=crypto.getRandomValues(new Uint8Array(24));
    session={publicKey,fallbackKey,iv,sealed:xchacha20poly1305(fallbackKey,iv,publicKey).encrypt(secretKey)};
  }
  arm(minutes);
}
async function sign(data) {
  checkSession();
  const {publicKey,key,fallbackKey,iv,sealed}=session;
  check(data.pk===hex(publicKey),'MISMATCH');
  const p=plan(watchOf(publicKey),data.intent);
  check(p.digest===data.digest && p.txId===data.txId,'MISMATCH');
  const message=bytes(p.digest);
  const secretKey=fallbackKey ? xchacha20poly1305(fallbackKey,iv,publicKey).decrypt(sealed) :
    new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:publicKey},key,sealed));
  try {
    checkSession();
    const signature=slh.sign(message,secretKey);
    secretKey.fill(0);
    check(slh.verify(signature,message,publicKey) && await reconstruct(publicKey,signature,message),'SIGN');
    return {digest:p.digest,signature};
  } finally { secretKey.fill(0); }
}
function openFile(data) {
  const {material,pk}=decryptVault(data.password,data.file);
  try {
    const pair=slh.keygen(material);
    if (hex(pair.publicKey)!==pk) { pair.secretKey.fill(0); throw new Error('DECRYPT'); }
    return pair;
  } finally { material.fill(0); }
}
async function run(data) {
  check(typeof globalThis.crypto?.getRandomValues==='function','RANDOM');
  if (data.op==='sign') return sign(data);
  check(!session,'OP');
  if (data.op==='init') return selfCheck();
  if (data.op==='generate') return create();
  check(['backup','restore','unlock'].includes(data.op),'OP');
  const {publicKey,secretKey,file}=data.op==='unlock' ? openFile(data) : await derive(data);
  try {
    const watch=watchOf(publicKey);
    check(!data.pk || watch.pk===data.pk,'MISMATCH');
    check(watch.pk!==fixture.pk,'PUBLIC');
    check(same(blake2b256(redeem(publicKey)),bytes(watch.spk.slice(8,-2))),'TEMPLATE');
    await seal(publicKey,secretKey,data.minutes);
    return {watch,file};
  } finally { secretKey.fill(0); }
}
self.onmessage=async ({data})=>{
  if (busy) return;
  busy=true;
  try {
    if (data.op==='activity') { checkSession(); arm(data.minutes); return; }
    const result=await run(data);
    if (session) checkSession();
    self.postMessage({result,until:session?.until});
  } catch(e) {
    const code=['WORDS','CHECKSUM','BACKUP','PUBLIC','MISMATCH','SIGN','LOCKED','RANDOM','FILE','DECRYPT','PASSWORD','TIMEOUT'].includes(e.message) ? e.message : 'CRYPTO';
    self.postMessage({error:code}); close();
  } finally {
    for (const b of [data.password,data.phrase,data.pass]) b?.fill(0);
    busy=false;
    if (!session) self.close();
  }
};
