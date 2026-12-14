// Only the online document can submit. A large UTXO reply may close the
// isolated read-only socket. The action itself stays on one connection.
import {chain,endpoint} from './endpoints.js';
import {JsonRpcClient, READ_METHODS} from '../../base/src/rpc.js';
import {acceptedAt, mempoolEntry} from '../../base/src/acceptance.js';
import {assertNodeNetwork} from '../../base/src/node-identity.js';
import {check,key,abortIfNeeded} from '../../base/src/bytes.js';
import {parseJson} from '../../base/src/json.js';
import {validateCoins} from './coins.js';

export const nodes = chain.nodes;
export async function withNode(url, signal, action, write=false) {
  check(endpoint(url)===url, 'NETWORK');
  const client = new JsonRpcClient({url,allowedMethods:write ? [...READ_METHODS,'submitTransaction'] : READ_METHODS});
  const stop = () => client.close();
  const watched = new Set();
  let revision, invalid = false, submitted = false;
  const onRemoved = ({removed}) => {
    if (watched.size && (removed === null || removed.some(h => watched.has(h)))) invalid = true;
  };
  abortIfNeeded(signal); signal.addEventListener('abort',stop,{once:true});
  client.addEventListener('chain-removed', onRemoved);
  try {
    await client.connect();
    const epoch = client.epoch;
    const current = () => {
      abortIfNeeded(signal);
      check(epoch === client.epoch && client.ws?.readyState === 1,'NODE_DISCONNECTED');
    };
    function guardChain() {
      current();
      check(!invalid && (revision===undefined || revision===client.chainRevision),'CHAIN_READ_CHANGED');
    }
    const rpc = {
      guardChain,
      call(method,params,timeout) {
        if (method==='submitTransaction') {
          guardChain();
          check(write===true && !submitted && params?.transaction && params.allowOrphan===false,'RPC_METHOD');
          submitted=true;
          return client.call(method,params,timeout,{signal,beforeSend:guardChain});
        }
        current();
        return client.call(method,params,timeout,{signal});
      },
      async withChainRead(fn,watch=null) {
        current();
        // Keep the read's removal checks active through verification and commit.
        if (watch) for (const h of watch) watched.add(h);
        const result=await client.withChainRead(view=>fn({
          watch(h) { view.watch(h); if (watch) watched.add(h); },
          call(method,...args) {
            check(method!=='submitTransaction','RPC_METHOD');
            return view.call(method,...args);
          }
        }),watch);
        if (!watch) revision??=client.chainRevision;
        return result;
      },
      async withUtxoRead(fn) {
        current();
        const result=await withNode(url,signal,fn);
        current();
        return result;
      }
    };
    // A missing index can still support Full reads. Missing capability data,
    // wrong network and an unsynced node are never an advanced-mode shortcut.
    const info=await assertNodeNetwork(rpc,chain.networkId,{requireUtxoIndex:false});
    check(typeof info.hasUtxoIndex==='boolean','NODE_CAPABILITIES');
    rpc.hasUtxoIndex=info.hasUtxoIndex;
    current(); return await action(rpc);
  } finally { signal.removeEventListener('abort',stop); client.removeEventListener('chain-removed',onRemoved); client.close(); }
}

export async function fetchCoins(rpc,watch,target=null) {
  check(rpc.hasUtxoIndex!==false,'NODE_UTXO_INDEX_REQUIRED');
  const data=await rpc.call('getUtxosByAddresses',{addresses:[watch.address]});
  return validateCoins(data?.entries,watch,target);
}

// The indexer supplies a locator only. It cannot establish acceptance or absence.
export async function locateAccepting(id,signal) {
  key(id); abortIfNeeded(signal);
  const timer = new AbortController();
  const abort = () => timer.abort();
  signal?.addEventListener('abort',abort,{once:true});
  const timeout = setTimeout(abort,12000);
  try {
    const r = await fetch(`${chain.rest}/transactions/${id}?inputs=false&outputs=false`,
      {credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',signal:timer.signal});
    if (r.status === 404) { await r.body?.cancel(); return null; }
    check(r.ok && r.body,'REST');
    const reader = r.body.getReader(), decoder = new TextDecoder('utf-8',{fatal:true});
    let text='', size=0;
    try {
      for (;;) {
        const {value,done} = await reader.read(); if (done) break;
        size += value.length; check(size <= 4194304,'REST'); text += decoder.decode(value,{stream:true});
      }
      const tx=parseJson(text+decoder.decode());
      if (tx?.transaction_id===id && tx.is_accepted===true) return key(tx.accepting_block_hash);
      return null;
    } finally { await reader.cancel().catch(()=>{}); }
  } finally { clearTimeout(timeout); signal?.removeEventListener('abort',abort); }
}

export async function status(rpc,id,signal) {
  key(id); abortIfNeeded(signal);
  try {
    const pool=await mempoolEntry(rpc,id);
    abortIfNeeded(signal);
    if (pool) return {status:'mempool',pending:true,label:pool.isOrphan ? 'Orphan pool · Pending' : 'Mempool · Pending'};
    const accepting=await locateAccepting(id,signal);
    abortIfNeeded(signal);
    if (accepting) {
      const hit=await acceptedAt(rpc,id,accepting);
      abortIfNeeded(signal);
      rpc.guardChain?.();
      return {status:'accepted',label:'Node accepted · Selected chain',hit};
    }
  } catch { abortIfNeeded(signal); }
  return {status:'unknown',label:'Status unknown. Check again before paying.'};
}
