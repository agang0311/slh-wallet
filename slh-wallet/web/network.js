// Only the online document can submit. Keep the action on one connection even
// if a large UTXO reply closes the isolated read-only socket. Never retry writes.
import {TN10} from '../../base/src/networks.js';
import {JsonRpcClient, READ_METHODS} from '../../base/src/rpc.js';
import {acceptedAt, mempoolEntry} from '../../base/src/acceptance.js';
import {rpcUint} from '../../base/src/rpc-dto.js';
import {assertNodeNetwork} from '../../base/src/node-identity.js';
import {check,key,abortIfNeeded} from '../../base/src/bytes.js';
import {parseJson} from '../../base/src/json.js';
export {fetchCoins} from './coin-sync.js';

export const nodes = TN10.nodes;
export async function withNode(url, signal, action, write=false) {
  check(nodes.includes(url), 'NETWORK');
  const client = new JsonRpcClient({url,allowedMethods:write ? [...READ_METHODS,'submitTransaction'] : READ_METHODS});
  const stop = () => client.close();
  let observedRevision, watchedBlocks = null, watchedInvalid = false;
  const onRemoved = ({removed}) => {
    if (watchedBlocks && (removed === null || removed.some(h => watchedBlocks.has(h)))) watchedInvalid = true;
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
      check(!watchedInvalid && (observedRevision===undefined || observedRevision===client.chainRevision),'CHAIN_READ_CHANGED');
    }
    const rpc = {
      guardChain,
      call(method,params,timeout,options) {
        if (method==='submitTransaction') guardChain(); else current();
        return client.call(method,params,timeout,{...options,signal});
      },
      async withChainRead(fn,watch=null) {
        current();
        if (watch) {
          watchedBlocks??=new Set();
          for (const h of watch) watchedBlocks.add(h);
          return client.withChainRead(view=>fn({
            watch:h=>{ view.watch(h); watchedBlocks.add(h); },
            call:view.call
          }),watch);
        }
        const result=await client.withChainRead(fn);
        // Do not submit if a removal was observed after any unscoped chain read.
        observedRevision??=client.chainRevision;
        return result;
      },
      async withUtxoRead(fn) {
        current();
        // The frame parser closes its connection on overflow. Isolate the bulk
        // read on the same preset, with its own identity check and no writes.
        const result=await withNode(url,signal,fn);
        current();
        return result;
      }
    };
    // A missing index can still support Full reads. Missing capability data,
    // wrong network and an unsynced node are never an advanced-mode shortcut.
    const info=await assertNodeNetwork(rpc,TN10.networkId,{requireUtxoIndex:false});
    check(typeof info.hasUtxoIndex==='boolean','NODE_CAPABILITIES');
    rpc.hasUtxoIndex=info.hasUtxoIndex;
    current(); return await action(rpc);
  } finally { signal.removeEventListener('abort',stop); client.removeEventListener('chain-removed',onRemoved); client.close(); }
}
async function api(path,signal=new AbortController().signal) {
  const timer = new AbortController();
  const abort = () => timer.abort();
  abortIfNeeded(signal); signal.addEventListener('abort',abort,{once:true});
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
// The indexer supplies a locator only. It cannot establish acceptance or absence.
export async function locateAccepting(id,signal) {
  key(id);
  const tx=await api(`/transactions/${id}?inputs=false&outputs=false`,signal);
  if (tx?.transaction_id===id && tx.is_accepted===true) return key(tx.accepting_block_hash);
  return null;
}

// Inspect the original node DTO before a base adapter normalizes optional
// fields. Keep every call inside the original chain read and reorg fence.
export function checkedChainRead(rpc,method,validate) {
  return {withChainRead(task,watch=null) {
    return rpc.withChainRead(view=>task({
      watch:view.watch,
      async call(name,params) {
        const reply=await view.call(name,params);
        if (name===method) validate(reply,params);
        return reply;
      }
    }),watch);
  }};
}

// Pin a finite search range inside one reorg fence. A moving chain may never
// yield an empty page. Conversely, an empty page can arrive before coverage.
function replaySearch(rpc,id,cursor) {
  key(cursor);
  return rpc.withChainRead(async view=>{
    const tip=key((await view.call('getSink')).sink);
    const start=(await view.call('getBlock',{hash:cursor,includeTransactions:false})).block;
    check(start?.header?.hash===cursor && start.verboseData?.isChainBlock===true,'CURSOR_REORG');
    const sinkScore=rpcUint((await view.call('getSinkBlueScore')).blueScore),score=rpcUint(start.header.blueScore);
    check(sinkScore>=score && sinkScore-score<=400_000n,'SEARCH_RANGE');
    if (cursor===tip) return {complete:true};
    const seen=new Set([cursor]);
    let startHash=cursor;
    for (let n=0;n<3;n++) {
      const page=await view.call('getVirtualChainFromBlock',{startHash,includeAcceptedTransactionIds:true});
      check(Array.isArray(page?.removedChainBlockHashes) && !page.removedChainBlockHashes.length,'CURSOR_REORG');
      const hashes=page.addedChainBlockHashes,rows=page.acceptedTransactionIds;
      check(Array.isArray(hashes) && hashes.length<=20000 && Array.isArray(rows) && rows.length===hashes.length,'SEARCH_PAGE');
      if (!hashes.length) break;
      for (const [i,hash] of hashes.entries()) {
        const row=rows[i];
        check(!seen.has(key(hash)) && row?.acceptingBlockHash===hash && Array.isArray(row.acceptedTransactionIds),'SEARCH_ROW');
        seen.add(hash);
        for (const txid of row.acceptedTransactionIds) {
          check(typeof txid==='string' && /^[a-f0-9]{64}$/.test(txid),'SEARCH_ROW');
          if (txid===id) return {accepting:hash};
        }
      }
      if (seen.has(tip)) return {complete:true};
      startHash=hashes.at(-1);
    }
    return {complete:false};
  });
}

export async function status(rpc,id,cursor,signal,previousAccepting=null) {
  key(id); abortIfNeeded(signal);
  const verified=async hash=>{
    try {
      const hit=await acceptedAt(rpc,id,hash);
      abortIfNeeded(signal);
      return {label:'Node accepted · Selected chain',hit};
    } catch { abortIfNeeded(signal); return null; }
  };
  if (previousAccepting) {
    const result=await verified(previousAccepting);
    if (result) return result;
  }
  // Read the pool first. A transaction leaving the pool for the chain during
  // observation should be visible to the subsequent selected-chain scan.
  let pool,scan;
  try { pool=await mempoolEntry(rpc,id); } catch { abortIfNeeded(signal); }
  if (cursor) {
    try { scan=await replaySearch(rpc,id,cursor); } catch { abortIfNeeded(signal); }
  }
  let accepting=scan?.accepting;
  // Keep complete node-only observations private. Use REST to locate a Full
  // record only if the cursor is inconclusive or prior acceptance was lost.
  if (!accepting && (!scan?.complete || previousAccepting)) {
    try { accepting=await locateAccepting(id,signal); } catch { abortIfNeeded(signal); }
  }
  abortIfNeeded(signal);
  if (accepting) {
    const result=await verified(accepting);
    if (result) return result;
    return {label:'Acceptance reported but the Full record is unconfirmed. Check again later.'};
  }
  if (pool) return {pending:true,label:pool.isOrphan ? 'Orphan pool · Pending' : 'Mempool · Pending'};
  if (pool===null && scan?.complete && !previousAccepting)
    return {pending:false,label:'No acceptance observed since the recorded cursor and no entry in this node’s pool. Check again before paying.'};
  return {label:'Selected-chain history or mempool status uncertain. Do not rebroadcast or pay again.'};
}
