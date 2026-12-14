// Selected-chain acceptance observations, derived from Kaswin chain/chain.mjs.
// A trusted node is the source of consensus facts. This is not independent consensus or finality.
import {check, key as hash32, uint as bigintUint} from './bytes.js';
import {rpcUint, txFromRpc} from './rpc-dto.js';
import {referenceTxId} from './transaction.js';
import {RpcError} from './rpc.js';

/** Pure Full-page parsing; alone this cannot establish fresh connection/chain context. */
export function acceptanceFromPage(v, txid, accepting, sink = null) {
  hash32(txid); hash32(accepting);
  check(Array.isArray(v?.removedChainBlockHashes) && v.removedChainBlockHashes.length === 0, 'REORG');
  check(Array.isArray(v.addedChainBlockHashes) && Array.isArray(v.chainBlockAcceptedTransactions), 'ACCEPTANCE_PAGE');
  const idx = v.addedChainBlockHashes.indexOf(accepting);
  check(idx >= 0 && v.addedChainBlockHashes.lastIndexOf(accepting) === idx &&
    v.chainBlockAcceptedTransactions.length === v.addedChainBlockHashes.length, 'NOT_CHAIN');
  const row = v.chainBlockAcceptedTransactions[idx];
  check(row?.chainBlockHeader?.hash === accepting && Array.isArray(row.acceptedTransactions), 'ACCEPTANCE_ROW');
  const hits = row.acceptedTransactions.filter(t => t.verboseData?.transactionId === txid);
  check(hits.length === 1, 'NOT_ACCEPTED');
  const raw = hits[0];
  // txFromRpc normalizes an omitted covenant to null. Full observations used
  // for funding must distinguish an explicit null from missing evidence.
  check(Array.isArray(raw.outputs) && raw.outputs.every(o => o?.covenant !== undefined && o.covenantId == null), 'ACCEPTANCE_OUTPUT');
  const tx = txFromRpc(raw);
  check(referenceTxId(tx) === txid, 'ACCEPTANCE_TXID');
  const score = rpcUint(row.chainBlockHeader.blueScore);
  if (sink !== null) { bigintUint(sink, 64); check(sink >= score, 'SINK_BEHIND'); }
  return {txid, accepting, acceptingDaa: rpcUint(row.chainBlockHeader.daaScore), acceptingBlueScore: score,
    confirmations: sink === null ? null : sink - score, tx,
    computeMass: raw.verboseData?.computeMass == null ? null : rpcUint(raw.verboseData.computeMass),
    inputs: raw.inputs.map(i => i.verboseData?.utxoEntry ? {
      value: rpcUint(i.verboseData.utxoEntry.amount), daa: rpcUint(i.verboseData.utxoEntry.blockDaaScore),
      covenantId: i.verboseData.utxoEntry.covenantId ?? null, spk: i.verboseData.utxoEntry.scriptPublicKey,
    } : null)};
}

/** Fresh Full acceptance read on one connection. A later reorg may invalidate the returned observation. */
export function acceptedAt(rpc, txid, accepting) {
  hash32(txid); hash32(accepting);
  check(typeof rpc?.withChainRead === 'function', 'CHAIN_READ_FENCE_REQUIRED');
  return rpc.withChainRead(async view => {
    const b = (await view.call('getBlock', {hash: accepting, includeTransactions: false})).block;
    check(b?.header?.hash === accepting && b.verboseData?.isChainBlock === true, 'NOT_CHAIN');
    const parent = hash32(b.verboseData.selectedParentHash);
    view.watch?.(parent);
    const sink = rpcUint((await view.call('getSinkBlueScore')).blueScore), score = rpcUint(b.header.blueScore);
    check(sink >= score, 'SINK_BEHIND');
    const v = await view.call('getVirtualChainFromBlockV2', {startHash: parent, dataVerbosityLevel: 'Full',
      minConfirmationCount: sink > score ? sink - score - 1n : 0n});
    return acceptanceFromPage(v, txid, accepting, sink);
  }, new Set([accepting]));
}
/** Pending != accepted. null is an exact node not-found; transport/method failures remain errors. */
export async function mempoolEntry(rpc, txid) {
  hash32(txid);
  try {
    const r = await rpc.call('getMempoolEntry', {transactionId: txid, includeOrphanPool: true, filterTransactionPool: false});
    // v2.1.0 serializes the nested RpcMempoolEntry with snake_case keys.
    const e = r?.mempoolEntry, isOrphan = e?.is_orphan ?? e?.isOrphan;
    check(typeof isOrphan === 'boolean' && referenceTxId(txFromRpc(e.transaction)) === txid, 'MEMPOOL_ENTRY');
    return {fee: rpcUint(e.fee), isOrphan};
  } catch (e) {
    const message = typeof e?.rpc === 'string' ? e.rpc : e?.rpc?.message;
    if (e instanceof RpcError && e.method === 'getMempoolEntry' && message === `Transaction ${txid} not found`) return null;
    throw e;
  }
}
