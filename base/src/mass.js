// Reference calculator for rusty-kaspa v2.1.0 POST-TOCCATA native v1 transactions.
// MAINNET_PARAMS and TESTNET_PARAMS share these constants; activation is a caller decision.
// No script execution, coin selection or standardness proof. Use SDK/Rust/node for authority.
import {check, integer, uint, unhex} from './bytes.js';
import {validateTransaction} from './transaction.js';

export const TOCCATA_V210 = Object.freeze({computeLimit: 500_000n, storageLimit: 500_000n,
  transientLimit: 1_000_000n, storageParameter: 1_000_000_000_000n,
  massPerTxByte: 1n, massPerSpkByte: 10n, gramsPerBudgetUnit: 100n, transientPerByte: 4n});
export const SIGNED_SCRIPT_BYTES = 66n;
const C = TOCCATA_V210.storageParameter, U64 = (1n << 64n) - 1n;
const MAX_SOMPI = 29_000_000_000n * 100_000_000n;
const bytesOf = h => BigInt(unhex(h).length);
const max = (...values) => values.reduce((a, b) => a > b ? a : b);
export const plurality = (script, covenant = false) => (63n + bytesOf(script) + (covenant ? 32n : 0n) + 99n) / 100n;

/** inputs: {value:bigint, spk, covenantId?}[]; outputs: {value:bigint, scriptPublicKey, covenant?}[]. */
export function storageMass(inputs, outputs) {
  const outs = outputs.map(o => ({p: plurality(o.scriptPublicKey.script, !!o.covenant), v: o.value}));
  const ins = inputs.map(i => ({p: plurality(i.spk.script, !!i.covenantId), v: i.value}));
  check(ins.length > 0 && outs.length > 0, 'MASS_INPUTS');
  for (const cell of [...ins, ...outs]) {
    uint(cell.v, 64); check(cell.v > 0n && C * cell.p * cell.p <= U64, 'MASS_CELL');
  }
  let op = 0n, harmonicOut = 0n;
  for (const o of outs) { op += o.p; harmonicOut += C * o.p * o.p / o.v; check(harmonicOut <= U64, 'MASS_OVERFLOW'); }
  const ip = ins.reduce((a, i) => a + i.p, 0n);
  const relaxed = op === 1n || (ins.length <= 2 && (ip === 1n || (op === 2n && ip === 2n)));
  if (relaxed) {
    let harmonicIn = ins.reduce((a, i) => a + C * i.p * i.p / i.v, 0n);
    if (harmonicIn > U64) harmonicIn = U64;
    return max(0n, harmonicOut - harmonicIn);
  }
  const sum = ins.reduce((a, i) => a + i.v, 0n), mean = max(1n, sum / ip);
  let arith = ip * (C / mean); if (arith > U64) arith = U64;
  return max(0n, harmonicOut - arith);
}

/** Node relay formula in sompi/kg. Unlike the old page policy, this has no unconditional 100,000-sompi floor. */
export function relayFee(feeMass, minimumRelayFee = 100_000n) {
  uint(feeMass, 64); uint(minimumRelayFee, 64);
  const product = feeMass * minimumRelayFee;
  let fee = (product > U64 ? U64 : product) / 1000n;
  if (fee === 0n) fee = minimumRelayFee;
  return fee > MAX_SOMPI ? MAX_SOMPI : fee;
}
function validateDraft(draft) {
  const {transaction: t, inputUtxos: inputs, authorizedInputIndices: indices} = draft;
  validateTransaction(t);
  check(t.version === 1 && t.subnetworkId === '00'.repeat(20) && t.gas === 0n, 'MASS_NATIVE_V1_ONLY');
  check(Array.isArray(inputs) && inputs.length === t.inputs.length && Array.isArray(indices), 'MASS_CONTEXT');
  check(new Set(indices).size === indices.length, 'DUPLICATE_SIGN_INDEX');
  for (const i of indices) integer(i, 0, t.inputs.length - 1);
  for (const i of t.inputs) integer(i.computeBudget, 0, 65535);
  inputs.forEach((u, i) => {
    uint(u.value, 64);
    check(u.outpoint?.transactionId === t.inputs[i].previousOutpoint.transactionId &&
      u.outpoint?.index === t.inputs[i].previousOutpoint.index, 'MASS_INPUT_ORDER');
  });
  uint(draft.fee, 64);
  check(inputs.reduce((sum, u) => sum + u.value, 0n) - t.outputs.reduce((sum, o) => sum + o.value, 0n) === draft.fee, 'MASS_FEE_MISMATCH');
}

/** Generic draft: {transaction, inputUtxos, authorizedInputIndices, fee}. No Profile/transition fields. */
export function massOf(draft, {minimumRelayFee = 100_000n} = {}) {
  validateDraft(draft);
  const t = draft.transaction, auth = new Set(draft.authorizedInputIndices);
  let size = 2n + 8n + 8n + 8n + 20n + 8n + 32n + 8n + bytesOf(t.payload), budget = 0n, spkBytes = 0n;
  t.inputs.forEach((i, n) => {
    const sig = auth.has(n) ? SIGNED_SCRIPT_BYTES : bytesOf(i.signatureScript);
    size += 32n + 4n + 8n + sig + 8n + 2n; budget += BigInt(i.computeBudget);
  });
  for (const o of t.outputs) {
    const len = bytesOf(o.scriptPublicKey.script);
    size += 8n + 2n + 8n + len + (o.covenant ? 34n : 0n); spkBytes += 2n + len;
  }
  const computeMass = size + spkBytes * 10n + budget * 100n;
  const transientMass = size * 4n, normalizedTransient = (transientMass + 1n) / 2n;
  const storage = storageMass(draft.inputUtxos, t.outputs), feeMass = max(computeMass, normalizedTransient);
  return {size, computeMass, transientMass, normalizedTransient, storageMass: storage, feeMass,
    orderingMass: max(feeMass, storage), relayFloor: relayFee(feeMass, minimumRelayFee)};
}
export class MassLimitError extends Error {
  constructor(quote) { super('MASS_LIMIT'); this.name = 'MassLimitError'; this.quote = quote; }
}
export function quoteMass(draft, options) {
  const q = massOf(draft, options);
  if (q.computeMass > TOCCATA_V210.computeLimit || q.transientMass > TOCCATA_V210.transientLimit || q.storageMass > TOCCATA_V210.storageLimit) throw new MassLimitError(q);
  return q;
}

/** Node's floating-point rate becomes an exact decimal rational before multiplying bigint mass. */
export function rateFraction(v) {
  check(typeof v === 'number' && Number.isFinite(v) && v > 0, 'FEE_RATE');
  const [m, e = '0'] = v.toString().toLowerCase().split('e'), [a, b = ''] = m.split('.'), scale = b.length - Number(e);
  check(Math.abs(scale) <= 30, 'FEE_RATE_RANGE');
  return scale > 0 ? {n: BigInt(a + b), d: 10n ** BigInt(scale)} : {n: BigInt(a + b) * 10n ** BigInt(-scale), d: 1n};
}

/** Caller supplies cap and builder. 'load' may clamp below the estimate; no acceptance promise.
 * Mutates only the returned draft's storageMass. minFee is policy, not an RBF sufficiency proof. */
export function convergeFee(makeDraft, feerate, {cap, mode = 'standard', minFee = 0n, minimumRelayFee = 100_000n} = {}) {
  uint(cap, 64); check(cap > 0n, 'FEE_CAP'); uint(minFee, 64);
  check(['standard', 'priority', 'load'].includes(mode), 'FEE_MODE');
  const {n, d} = rateFraction(feerate);
  let fee = minFee;
  for (let i = 0; i < 24; i++) {
    check(fee <= cap, 'FEE_CAP_EXCEEDED');
    const draft = makeDraft(fee); check(draft.fee === fee, 'FEE_BUILDER_MISMATCH');
    const q = quoteMass(draft, {minimumRelayFee}), ordering = q.orderingMass;
    const atRate = mass => max((mass * n + d - 1n) / d, q.relayFloor);
    const standard = atRate(q.feeMass), byOrdering = atRate(ordering);
    check(standard <= cap, 'FEE_CAP_EXCEEDED');
    let required = mode === 'standard' ? standard : byOrdering, clamped = false;
    if (mode === 'load' && required > cap) { required = cap; clamped = true; }
    required = max(required, minFee); check(required <= cap, 'FEE_CAP_EXCEEDED');
    if (fee >= required) {
      draft.transaction.storageMass = q.storageMass;
      const centi = fee * 100n / ordering;
      return {draft, fee, quote: q, feerate, iterations: i + 1, mode, orderingMass: ordering,
        orderingFeerate: `${centi / 100n}.${String(centi % 100n).padStart(2, '0')}`,
        standardFee: standard, loadFee: byOrdering, clamped: clamped && fee < byOrdering};
    }
    fee = required;
  }
  throw new Error('FEE_DID_NOT_CONVERGE');
}
