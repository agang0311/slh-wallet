// Node RPC DTO adapters derived from Kaswin chain/nodes.mjs; no I/O.
import {check, key, unhex} from './bytes.js';
import {uint} from './json.js';
import {normalizeSpk, spkText} from './spk.js';
import {validateTransaction} from './transaction.js';

const hash = v => { check(typeof v === 'string', 'HASH_FORMAT'); return key(v.toLowerCase()); };
const hex = v => { check(typeof v === 'string', 'HEX_FORMAT'); const h = v.toLowerCase(); unhex(h); return h; };
export function rpcUint(v, bits = 64) {
  const n = uint(v);
  check(Number.isInteger(bits) && bits > 0 && bits <= 64 && n < (1n << BigInt(bits)), 'RPC_INTEGER_RANGE');
  return n;
}
const small = (v, bits) => Number(rpcUint(v, bits));
const outpoint = o => ({transactionId: hash(o.transactionId), index: small(o.index, 32)});

/** Requires Full transaction data. Missing fields are never filled with consensus-looking zeros. */
export function txFromRpc(t) {
  check(t && Array.isArray(t.inputs) && Array.isArray(t.outputs), 'RPC_TRANSACTION');
  const version = small(t.version, 16);
  const tx = {
    version,
    inputs: t.inputs.map(i => ({
      previousOutpoint: outpoint(i.previousOutpoint), signatureScript: hex(i.signatureScript),
      sequence: rpcUint(i.sequence),
      ...(version === 1 ? {computeBudget: small(i.computeBudget, 16)} : {sigOpCount: small(i.sigOpCount, 8)}),
    })),
    outputs: t.outputs.map(o => ({value: rpcUint(o.value), scriptPublicKey: normalizeSpk(o.scriptPublicKey),
      covenant: o.covenant == null ? null : {covenantId: hash(o.covenant.covenantId), authorizingInput: small(o.covenant.authorizingInput, 16)}})),
    lockTime: rpcUint(t.lockTime), subnetworkId: hex(t.subnetworkId), gas: rpcUint(t.gas),
    payload: hex(t.payload), storageMass: rpcUint(t.storageMass ?? t.mass),
  };
  validateTransaction(tx);
  return tx;
}

/** Contains bigint: serialize with jsonText(), never native JSON.stringify(). */
export function txToRpc(t) {
  validateTransaction(t);
  return {
    version: t.version,
    inputs: t.inputs.map(i => ({previousOutpoint: {...i.previousOutpoint}, signatureScript: i.signatureScript,
      sequence: i.sequence, sigOpCount: i.sigOpCount ?? 0, computeBudget: i.computeBudget ?? 0, verboseData: null})),
    outputs: t.outputs.map(o => ({value: o.value, scriptPublicKey: spkText(o.scriptPublicKey), verboseData: null,
      covenant: o.covenant ? {...o.covenant} : null})),
    lockTime: t.lockTime, subnetworkId: t.subnetworkId, gas: t.gas, payload: t.payload,
    storageMass: t.storageMass, verboseData: null,
  };
}
export function utxoFromRpc(e) {
  const u = e?.utxoEntry;
  check(u && typeof u.isCoinbase === 'boolean', 'RPC_UTXO');
  return {outpoint: outpoint(e.outpoint), value: rpcUint(u.amount), spk: normalizeSpk(u.scriptPublicKey),
    daa: rpcUint(u.blockDaaScore), covenantId: u.covenantId == null ? null : hash(u.covenantId),
    isCoinbase: u.isCoinbase, address: e.address ?? null};
}
