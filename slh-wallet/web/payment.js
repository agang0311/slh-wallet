import {blake2b} from '@noble/hashes/blake2.js';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex as hex, hexToBytes as bytes} from '@noble/hashes/utils.js';
import {ascii, cat, le, check} from '../../base/src/bytes.js';
import {encodeAddress, addressToSpk, spkToAddress} from '../../base/src/address.js';
import {parseSompi, sompiToKas, kasToSompi} from '../../base/src/amount.js';
import {referenceTxId} from '../../base/src/transaction.js';
import {quoteMass} from '../../base/src/mass.js';
import {template, slots} from 'wallet:template';
import {BUDGET,MAX_SOMPI,MAX_COINS,feeSompi,canSpendMax,maxShape,SIGNATURE_BYTES,REDEEM_OFFSET,WITNESS_BYTES} from './policy.js';
export {BUDGET,SIGNATURE_BYTES,REDEEM_OFFSET,WITNESS_BYTES};
const native = '00'.repeat(20), prefix = 'kaspatest';
const network = 'testnet-10', contract = 'slh-pay-v2';
const unpack = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
export function redeem(pk) {
  check(pk.length === 32, 'KEY');
  const script = unpack(template);
  for (const [position, half] of slots) script.set(pk.subarray(half, half + 16), position);
  check(script.length === WITNESS_BYTES-REDEEM_OFFSET && script.length > 65535, 'TEMPLATE');
  return script;
}
export function watchOf(pk) {
  const hash = blake2b(redeem(pk), {dkLen:32});
  return {network, contract, experimental:true, address:encodeAddress(8, hash, prefix),
    pk:hex(pk), spk:'0000aa20' + hex(hash) + '87'};
}
export function readWatch(obj) {
  check(obj?.contract === contract,'VERSION');
  check(obj.network === network && typeof obj.pk === 'string' && /^[a-f0-9]{64}$/.test(obj.pk), 'WATCH');
  exact(obj,'address contract experimental network pk spk'+(Object.hasOwn(obj,'status')?' status':''));
  check(obj.experimental===true && (!Object.hasOwn(obj,'status') || obj.status==='EXPERIMENTAL / TESTNET-10 ONLY / MANUAL OFFLINE EXPORT (NO AUTO-BROADCAST)'),'WATCH');
  const watch = watchOf(bytes(obj.pk));
  check(watch.address === obj.address && watch.spk === obj.spk, 'WATCH');
  return watch;
}
const amount = value => { const n = parseSompi(value); check(n > 0n && n <= MAX_SOMPI,'AMOUNT'); return n; };
export function maxPayment(coin,fee) {
  check(coin,'COIN');
  const available = amount(coin.amount) - feeSompi(fee);
  check(available > 0n,'CHANGE');
  return sompiToKas(available);
}
const indexOf = n => { check(typeof n === 'bigint' && n >= 0n && n <= 0xffffffffn,'INDEX'); return Number(n); };
export function readCoins(data, watch) {
  const rest = Array.isArray(data);
  if (!rest) {
    const {utxos,...descriptor}=data;
    check(readWatch(descriptor).pk===watch.pk,'OWN');
  }
  const rows = rest ? data : data.utxos;
  check(Array.isArray(rows) && rows.length<=MAX_COINS,'LIMIT');
  const seen = new Set();
  return rows.map(row => {
    const op = rest ? row.outpoint : row, entry = rest ? row.utxoEntry : row;
    check(row.address === undefined || row.address === watch.address, 'OWN');
    if(rest) {
      allowed(row,['address','outpoint','utxoEntry']); allowed(op,['transactionId','index']);
      allowed(entry,['amount','scriptPublicKey','blockDaaScore','isCoinbase','covenantId']);
      allowed(entry.scriptPublicKey,['scriptPublicKey','version']);
    } else allowed(row,['transactionId','index','amount','spk','isCoinbase','covenantId']);
    check(entry.covenantId==null || (typeof entry.covenantId==='string' && /^[a-f0-9]{64}$/.test(entry.covenantId)),'COIN');
    check(entry.isCoinbase===undefined || typeof entry.isCoinbase==='boolean','COIN');
    const script = rest ? entry.scriptPublicKey : null;
    if (rest) check((script.version === undefined || script.version === 0n) && typeof script.scriptPublicKey === 'string', 'OWN');
    const spk = rest ? '0000' + script.scriptPublicKey : entry.spk;
    check(spk === watch.spk, 'OWN');
    const transactionId = op.transactionId, index = indexOf(op.index === undefined && rest ? 0n : op.index);
    check(typeof transactionId === 'string' && /^[a-f0-9]{64}$/.test(transactionId), 'INDEX');
    const key = `${transactionId}:${index}`;
    check(!seen.has(key), 'DUPLICATE'); seen.add(key);
    return {transactionId,index,amount:amount(entry.amount).toString(),spk,isCoinbase:entry.isCoinbase??false,covenantId:entry.covenantId??null};
  });
}
function allowed(obj,keys) {
  check(obj && typeof obj==='object' && !Array.isArray(obj) && Object.keys(obj).every(k=>keys.includes(k)),'SHAPE');
}
function exact(obj, keys) {
  const fields=keys.split(' ');
  allowed(obj,fields);
  check(Object.keys(obj).length===fields.length,'SHAPE');
}
// Strict shell for the CLI's unsigned.json. Only canonical plain v1 payments are admitted.
export function readDraft(tx, watch) {
  exact(tx, 'gas inputs lockTime outputs payload subnetworkId version');
  check(tx.version === 1n && tx.lockTime === '0' && tx.subnetworkId === native && tx.gas === '0' && tx.payload === '' &&
    Array.isArray(tx.inputs) && tx.inputs.length === 1 && Array.isArray(tx.outputs) && [1,2].includes(tx.outputs.length), 'SHAPE');
  const [i] = tx.inputs, [pay, change] = tx.outputs;
  exact(i, 'amount computeBudget index sequence signatureScript spk transactionId');
  for (const o of tx.outputs) {
    exact(o,'amount covenant spk');
    check(o.covenant === null && typeof o.amount === 'string' && typeof o.spk === 'string' && o.spk.startsWith('0000'),'SHAPE');
  }
  check(i.signatureScript === '' && typeof i.amount === 'string' && typeof i.sequence === 'string' &&
    typeof i.computeBudget === 'bigint' && i.computeBudget <= BigInt(BUDGET), 'SHAPE');
  check(i.spk === watch.spk && (!change || change.spk === watch.spk), 'OWN');
  const recipient = spkToAddress({version:0,script:pay.spk.slice(4)},prefix);
  check(recipient,'RECIPIENT');
  const fee = amount(i.amount) - amount(pay.amount) - (change ? amount(change.amount) : 0n);
  check(fee > 0n,'FEE');
  return {coin:{transactionId:i.transactionId,index:indexOf(i.index),amount:i.amount,spk:i.spk},
    recipient, payment:sompiToKas(pay.amount), fee:sompiToKas(fee), sequence:i.sequence};
}
function draftDigest(i, outputs) {
  const spkHash = key => sha256(bytes(key));
  return sha256(cat(ascii('Kaspa/SLH-DSA-SHA2-128s/pay/v2\x00testnet-10\x00'),
    bytes(i.transactionId), le(BigInt(i.index),8), le(BigInt(i.sequence),8), le(amount(i.amount),8), spkHash(i.spk),
    Uint8Array.of(outputs.length), ...outputs.flatMap(o => [le(amount(o.amount),8),spkHash(o.spk)])));
}
export function plan(watch, {coin, recipient, payment, fee, sequence}) {
  check(coin && coin.spk === watch.spk, 'OWN');
  check(!coin.isCoinbase && coin.covenantId==null,'COIN');
  const {transactionId, index} = coin;
  check(typeof transactionId === 'string' && /^[a-f0-9]{64}$/.test(transactionId) &&
    Number.isInteger(index) && index >= 0 && index <= 0xffffffff, 'INDEX');
  check(typeof sequence === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(sequence) && BigInt(sequence) < 2n**64n, 'SEQ');
  check(typeof recipient === 'string' && /^kaspatest:[a-z0-9]{61}$/.test(recipient), 'RECIPIENT');
  const dest = addressToSpk(recipient,prefix);
  check(spkToAddress(dest,prefix) === recipient && recipient !== watch.address, 'RECIPIENT');
  let pay;
  try { pay = kasToSompi(payment); } catch { throw new Error('AMOUNT'); }
  check(pay > 0n,'AMOUNT');
  const total = amount(coin.amount), cost = feeSompi(fee), change = total - pay - cost;
  check(change >= 0n, 'CHANGE');
  check(cost>=maxShape().relayFloor,'FLOOR');
  check(change===0n || canSpendMax(change,cost),'DUST');
  const i = {transactionId,index,amount:total.toString(),sequence,spk:watch.spk,signatureScript:'',computeBudget:BUDGET};
  const outputs = [{amount:pay.toString(),spk:'0000'+dest.script,covenant:null}];
  if (change > 0n) outputs.push({amount:change.toString(),spk:watch.spk,covenant:null});
  const tx = {version:1,lockTime:'0',gas:'0',subnetworkId:native,payload:'',inputs:[i],outputs};
  const op = {transactionId,index}, own = {version:0,script:watch.spk.slice(4)};
  const transaction = {version:1,lockTime:0n,gas:0n,subnetworkId:native,payload:'',storageMass:0n,
    inputs:[{previousOutpoint:op,sequence:BigInt(sequence),computeBudget:BUDGET,signatureScript:'00'.repeat(WITNESS_BYTES)}],
    outputs:outputs.map(o=>({value:amount(o.amount),scriptPublicKey:{version:0,script:o.spk.slice(4)}}))};
  const mass = quoteMass({transaction,inputUtxos:[{outpoint:op,value:total,spk:own}],authorizedInputIndices:[],fee:cost});
  check(cost >= mass.relayFloor, 'FLOOR');
  return {tx, mass, total, pay, change, cost, recipient, digest:hex(draftDigest(i,outputs)), txId:referenceTxId(transaction)};
}
export function witness(pk, signature) {
  const script = redeem(pk);
  check(signature.length === SIGNATURE_BYTES, 'SIGN');
  return hex(cat(Uint8Array.of(0x4d),le(BigInt(signature.length),2),signature,Uint8Array.of(0x4e),le(BigInt(script.length),4),script));
}
export function exportSigned(p, watch, sig) {
  const signed = {...p.tx, inputs:p.tx.inputs.map(i=>({...i})), outputs:p.tx.outputs.map(o=>({...o}))};
  const [i] = signed.inputs;
  i.signatureScript = witness(bytes(watch.pk), sig);
  check(i.signatureScript.length === WITNESS_BYTES * 2,'SIGN');
  const rpc = {version:1,lockTime:0n,subnetworkId:native,gas:0n,payload:'',storageMass:p.mass.storageMass,verboseData:null,
    inputs:[{previousOutpoint:{transactionId:i.transactionId,index:i.index},signatureScript:i.signatureScript,
      sequence:BigInt(i.sequence),sigOpCount:0,computeBudget:BUDGET,verboseData:null}],
    outputs:signed.outputs.map(o => ({value:amount(o.amount),scriptPublicKey:o.spk,covenant:null,verboseData:null}))};
  return {signed,rpc};
}
