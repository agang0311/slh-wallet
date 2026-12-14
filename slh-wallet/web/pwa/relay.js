// One request per opaque sandbox. No storage, vault, credential or signing code.
import {addressHistory} from './address-history.js';
import {withNode,fetchCoins,status} from '../network.js';
import {network} from '../domain.js';
import {chain,endpoint} from '../endpoints.js';
import {checkLivePrevout,signedOutpoint} from '../prevout.js';
import {verifySignedWithPrevout} from '../inspect.js';
import {readWatch} from '../payment.js';
import {feeHint} from '../policy.js';
import {readPublic} from '../public-json.js';
import {jsonText} from '../../../base/src/json.js';
import {check,key} from '../../../base/src/bytes.js';
import {RpcError} from '../../../base/src/rpc.js';
import {mempoolEntry} from '../../../base/src/acceptance.js';

async function input(rpc,watch,op) {
  const live=await checkLivePrevout(rpc,watch,op);
  if (live.status==='unavailable') throw new Error(live.reason);
  check(live.status==='verified','SPENT');
  return live.coin;
}
async function handle(request,signal) {
  const {action,node}=request;
  check(request.network===network && endpoint(node)===node,'NETWORK');
  // Narrow the relay's WSS policy before its first request. Only this node
  // and, for historical reads, the selected network's indexer are needed.
  const policy=document.createElement('meta');
  policy.httpEquiv='Content-Security-Policy';
  const sources=action==='history'?[chain.rest]:[new URL(node).origin];
  if (action==='status') sources.push(chain.rest);
  policy.content=`connect-src ${sources.join(' ')}`;
  document.head.append(policy);
  if (action==='history') return addressHistory(request,signal);
  return withNode(node,signal,async rpc=>{
    if (action==='probe') { check(rpc.hasUtxoIndex,'NODE_UTXO_INDEX_REQUIRED'); return network; }
    if (action==='status') {
      const {status:state,hit}=await status(rpc,key(request.txid),signal);
      return {state,accepting:hit?.accepting};
    }
    if (action==='fee') return {rate:await feeHint(rpc)};
    const watch=readWatch(request.watch);
    if (action==='balance') {
      const {rows}=await fetchCoins(rpc,watch);
      return {rows};
    }
    // This relay is already a one-operation, disposable read connection.
    if (action==='input') return input({...rpc,withUtxoRead:null},watch,request.op);
    check(action==='submit','NETWORK');
    const raw=readPublic(request.wire),txid=key(request.txid);
    const coin=await input(rpc,watch,signedOutpoint(raw));
    const {p,rpc:transaction}=await verifySignedWithPrevout(raw,coin,watch);
    check(p.txId===txid && jsonText(transaction)===request.wire,'MISMATCH');
    check(!await mempoolEntry(rpc,txid),'PENDING');
    const live=()=>{
      const left=request.expires-Date.now();
      check(!document.hidden && !signal.aborted && left>0 && left<=120000,'EXPIRED');
      rpc.guardChain();
    };
    live();
    try {
      const reply=await rpc.call('submitTransaction',{transaction,allowOrphan:false},30000);
      return reply?.transactionId===txid?'submitted':'unknown';
    } catch(e) {
      const reason=typeof e?.rpc==='string'?e.rpc:e?.rpc?.message;
      const prefix=`Rejected transaction ${txid}: `;
      if (e instanceof RpcError && e.method==='submitTransaction' && typeof reason==='string' &&
          reason.startsWith(prefix) && reason.slice(prefix.length).trim()) return 'rejected';
      return 'unknown';
    }
  },action==='submit');
}
// Return short diagnostic codes, never a node-supplied error body, address or URL.
function failureCode(error) {
  if (error instanceof RpcError) {
    if (error.method==='getUtxosByAddresses') return 'NODE_UTXO_REJECTED';
    if (error.method==='getServerInfo') return 'NODE_INFO_REJECTED';
    if (error.method==='getBlockDagInfo') return 'NODE_DAG_REJECTED';
    return 'RPC_REJECTED';
  }
  const code=error?.message;
  if (typeof code==='string' && /^[A-Z][A-Z0-9_]{1,47}$/.test(code)) return code;
  if (code?.startsWith('RPC_TIMEOUT:')) return 'RPC_TIMEOUT';
  if (code?.startsWith('JSON_')) return 'RPC_JSON';
  if (error?.name==='SecurityError') return 'RELAY_SECURITY';
  return error instanceof TypeError?'RELAY_TYPE':'RELAY_ERROR';
}
if (parent!==window && parent===top && self.origin==='null') {
  const controller=new AbortController();
  const stop=()=>controller.abort();
  addEventListener('pagehide',stop);
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) stop(); });
  async function receive(event) {
    const [port]=event.ports;
    if (event.source!==parent || event.origin!==new URL(location.href).origin || !port) return;
    removeEventListener('message',receive);
    port.postMessage({ready:true});
    try { port.postMessage({result:await handle(event.data,controller.signal)}); }
    catch(e) { port.postMessage({error:failureCode(e)}); }
    finally { stop(); port.close(); }
  }
  addEventListener('message',receive);
}
