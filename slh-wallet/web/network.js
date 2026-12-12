// Networking is only bundled into the online document. One physical connection
// per user action. Losing that connection must never silently retry a submission.
import {TN10} from '../../base/src/networks.js';
import {JsonRpcClient, READ_METHODS} from '../../base/src/rpc.js';
import {acceptedAt, mempoolEntry, searchAccepted} from '../../base/src/acceptance.js';
import {assertNodeNetwork} from '../../base/src/node-identity.js';
import {utxoFromRpc} from '../../base/src/rpc-dto.js';
import {spkText} from '../../base/src/spk.js';
import {check,key} from '../../base/src/bytes.js';
import {parseJson} from '../../base/src/json.js';

export const nodes = TN10.nodes;
export async function withNode(url, signal, action, write=false) {
  check(nodes.includes(url), 'NETWORK');
  const client = new JsonRpcClient({url,allowedMethods:write ? [...READ_METHODS,'submitTransaction'] : READ_METHODS});
  const stop = () => client.close();
  signal.throwIfAborted(); signal.addEventListener('abort',stop,{once:true});
  try {
    await client.connect();
    const epoch = client.epoch;
    const current = () => {
      signal.throwIfAborted();
      check(epoch === client.epoch && client.ws?.readyState === 1,'NODE_DISCONNECTED');
    };
    const rpc = {
      call(method,params,timeout) { current(); return client.call(method,params,timeout,{signal}); },
      withChainRead(fn) { current(); return client.withChainRead(fn); }
    };
    await assertNodeNetwork(rpc,TN10.networkId);
    current(); return await action(rpc);
  } finally { signal.removeEventListener('abort',stop); client.close(); }
}
export async function fetchCoins(rpc,w) {
  const {entries} = await rpc.call('getUtxosByAddresses',{addresses:[w.address]});
  check(Array.isArray(entries) && entries.length <= 1000,'UTXO');
  const seen = new Set(), coins = [];
  let balance = 0n;
  for (const entry of entries) {
    const u = utxoFromRpc(entry);
    const id = `${u.outpoint.transactionId}:${u.outpoint.index}`;
    check((u.address === null || u.address === w.address) && spkText(u.spk) === w.spk &&
      u.value > 0n && !seen.has(id),'UTXO');
    seen.add(id); balance += u.value;
    if (u.covenantId !== null || u.isCoinbase) continue;
    coins.push({...u.outpoint,amount:u.value.toString(),spk:w.spk});
  }
  return {coins,balance,count:entries.length};
}
async function api(path,signal) {
  const timer = new AbortController();
  const abort = () => timer.abort();
  signal.throwIfAborted(); signal.addEventListener('abort',abort,{once:true});
  const id = setTimeout(abort,12000);
  try {
    const r = await fetch(TN10.rest + path,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:timer.signal});
    if (r.status === 404) { await r.body?.cancel(); return null; }
    check(r.ok && r.body,'REST');
    const reader = r.body.getReader(), decoder = new TextDecoder('utf-8',{fatal:true});
    let text='', size=0;
    try {
      for (;;) {
        const {value,done} = await reader.read(); if (done) break;
        size += value.length; check(size <= 4194304,'REST'); text += decoder.decode(value,{stream:true});
      }
      return parseJson(text+decoder.decode());
    } finally { await reader.cancel().catch(()=>{}); }
  } finally { clearTimeout(id); signal.removeEventListener('abort',abort); }
}
export async function history(address, signal) {
  const data = await api(`/addresses/${encodeURIComponent(address)}/full-transactions?limit=10&offset=0`,signal);
  check(Array.isArray(data) && data.length<=10,'REST');
  return data.map(t => ({id:key(t.transaction_id),hint:t.is_accepted === true && /^[a-f0-9]{64}$/.test(t.accepting_block_hash)}));
}
// The indexer supplies a locator only. Check selected-chain membership and the
// exact txid in the node's Full accepted list before showing an acceptance.
export async function status(rpc,id,cursor,signal) {
  key(id);
  let accepting, hint=false;
  if (cursor) {
    try { accepting = (await searchAccepted(rpc,id,cursor,{pages:3})).accepting; }
    catch { signal.throwIfAborted(); }
  }
  if (!accepting) {
    try {
      const tx = await api(`/transactions/${id}?inputs=false&outputs=false`,signal);
      if (tx?.transaction_id === id && tx.is_accepted === true) { accepting = key(tx.accepting_block_hash); hint = true; }
    } catch { signal.throwIfAborted(); }
  }
  if (accepting) {
    try {
      const hit = await acceptedAt(rpc,id,accepting);
      return {label:'Node accepted · Selected chain',hit};
    } catch {
      signal.throwIfAborted();
      return {label:`${hint?'Indexer':'Node ID list'} reports acceptance. Full record unconfirmed. Check again later.`};
    }
  }
  try {
    const pool = await mempoolEntry(rpc,id);
    if (pool) return {label:pool.isOrphan ? 'Orphan pool · Pending' : 'Mempool · Pending'};
  } catch { signal.throwIfAborted(); }
  return {label:'No acceptance record yet. Indexing may be delayed or node history limited. Check again before paying.'};
}
