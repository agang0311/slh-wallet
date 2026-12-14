// Public data only. Derive the funding script from the submitted witness, then
// rebuild the exact transaction using the independently observed previous output.
import {bytesToHex as hex, hexToBytes as bytes} from '@noble/hashes/utils.js';
import {check, cat, same} from '../../base/src/bytes.js';
import {jsonText} from '../../base/src/json.js';
import {prefix} from './domain.js';
import {spkToAddress} from '../../base/src/address.js';
import {sompiToKas, parseSompi} from '../../base/src/amount.js';
import {slots} from 'wallet:template';
import {plan, exportSigned, watchOf, redeem, WITNESS_BYTES, REDEEM_OFFSET, SIGNATURE_BYTES} from './payment.js';
import {readPublic} from './public-json.js';
import {reconstruct} from './reconstruct.js';

export function identify(raw, watch) {
  check(raw?.version === 1n && Array.isArray(raw.inputs) && raw.inputs.length === 1 &&
    Array.isArray(raw.outputs) && [1,2].includes(raw.outputs.length),'SIGNED');
  const witness = raw.inputs[0]?.signatureScript;
  check(typeof witness === 'string' && witness.length === WITNESS_BYTES*2 && /^[0-9a-f]+$/.test(witness), 'SIGNED');
  const script = bytes(witness.slice(REDEEM_OFFSET*2));
  const pk = cat(...[0,16].map(half => {
    const [offset] = slots.find(([,h]) => h === half);
    return script.subarray(offset,offset+16);
  }));
  check(same(redeem(pk),script),'TEMPLATE');
  const derived = watchOf(pk);
  check(!watch || derived.pk === watch.pk,'OWN');
  check(derived.pk !== 'ac20066689d4cf250b409dab0b3f6a07f2d5ecc56b5396e7215ed71e826e7997','PUBLIC');
  return derived;
}
function equal(a,b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && equal(a[k],b[k]));
}
// Local verification only. The caller must establish the origin of the coin.
// Imported amount, script and eligibility assertions cannot establish that origin.
export async function verifySignedWithPrevout(raw,coin,watch) {
  const derived=identify(raw,watch);
  check(!watch || (watch.network===derived.network && watch.spk===derived.spk && watch.address===derived.address),'OWN');
  check(coin?.isCoinbase===false && coin.covenantId===null,'COIN');
  return rebuild(raw,derived,coin);
}

// Legacy list adapter retained for callers testing the original inspect API.
export async function inspect(raw,watch,coins) {
  const [i]=raw.inputs,op=Object.hasOwn(i,'previousOutpoint') ? i.previousOutpoint : i;
  const coin=coins.find(c=>c.transactionId===op.transactionId && BigInt(c.index)===op.index);
  check(coin,'SPENT');
  return rebuild(raw,watch,coin);
}

async function rebuild(raw,watch,coin) {
  const [i]=raw.inputs,rpcFile=Object.hasOwn(i,'previousOutpoint');
  const op=rpcFile ? i.previousOutpoint : i;
  check(op?.transactionId===coin.transactionId && op.index===BigInt(coin.index),'SIGNED');
  const [pay,change] = raw.outputs;
  const value = o => parseSompi(rpcFile ? o.value : o.amount);
  const fee = BigInt(coin.amount) - value(pay) - (change ? value(change) : 0n);
  check(fee > 0n,'FEE');
  const spk = rpcFile ? pay.scriptPublicKey : pay.spk;
  check(typeof spk === 'string' && spk.startsWith('0000'),'SIGNED');
  const recipient = spkToAddress({version:0,script:spk.slice(4)},prefix);
  const p = plan(watch,{coin,recipient,payment:sompiToKas(value(pay)),fee:sompiToKas(fee),sequence:String(i.sequence)});
  const sig = bytes(i.signatureScript.slice(6,6+SIGNATURE_BYTES*2));
  const rebuilt = exportSigned(p,watch,sig);
  // Exact keys, types, canonical pushes, budget, storage, output order and witness.
  check(equal(raw,readPublic(jsonText(rpcFile ? rebuilt.rpc : rebuilt.signed))),'SIGNED');
  check(await reconstruct(bytes(watch.pk),sig,bytes(p.digest)),'SIGN');
  return {p,rpc:rebuilt.rpc};
}
