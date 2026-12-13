import {check} from './bytes.js';
import {rpcUint} from './rpc-dto.js';

/** Capability policy belongs to the caller; networkId is mandatory, never inferred from an address. */
export function checkServerIdentity(s, networkId, {requireSynced = true, requireUtxoIndex = true} = {}) {
  check(typeof networkId === 'string' && networkId.length > 0, 'NETWORK_REQUIRED');
  check(s?.networkId === networkId, 'NODE_NETWORK_MISMATCH');
  if (requireSynced) check(s.isSynced === true, 'NODE_UNSYNCED');
  if (requireUtxoIndex) check(s.hasUtxoIndex === true, 'NODE_UTXO_INDEX_REQUIRED');
  return {networkId: s.networkId, serverVersion: String(s.serverVersion ?? ''), virtualDaa: rpcUint(s.virtualDaaScore),
    hasUtxoIndex: s.hasUtxoIndex};
}
export async function assertNodeNetwork(rpc, networkId, options) {
  const id = checkServerIdentity(await rpc.call('getServerInfo'), networkId, options);
  check((await rpc.call('getBlockDagInfo'))?.network === networkId, 'NODE_DAG_NETWORK_MISMATCH');
  return id;
}
