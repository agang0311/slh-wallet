// Hot-only UTXO reads. Network ownership stays on the main thread, including
// cancellation, TN10 identity checks and RPC request/response correlation.
import {check} from '../../base/src/bytes.js';
import {TN10} from '../../base/src/networks.js';
import {assertNodeNetwork} from '../../base/src/node-identity.js';
import {JsonRpcClient,RpcError} from '../../base/src/rpc.js';
import {rpcUint} from '../../base/src/rpc-dto.js';
import {validateCoins} from './coins.js';

const retryDelays=[2000,5000,15000];
const stopped=()=>new Error('SYNC_STOPPED');
const publicWatch=({address,spk})=>({address,spk});

function decoder(watch,stream,target,onFailure) {
  let worker, url, closed=false;
  const jobs=[];
  function close(error=stopped()) {
    if(closed) return;
    closed=true;
    worker?.terminate();
    if(url) URL.revokeObjectURL(url);
    for(const job of jobs.splice(0)) { clearTimeout(job.timer); job.reject(error); }
  }
  function fail(error) {
    if(closed) return;
    close(error); onFailure?.(error);
  }
  function run(data) {
    return new Promise((resolve,reject)=>{
      check(!closed,'SYNC_STOPPED');
      if(!worker) {
        check(typeof Worker==='function' && typeof __COINS_WORKER__==='string','COINS_WORKER');
        url=URL.createObjectURL(new Blob([__COINS_WORKER__],{type:'text/javascript'}));
        worker=new Worker(url);
        worker.onerror=worker.onmessageerror=()=>fail(new Error('COINS_WORKER'));
        worker.onmessage=({data})=>{
          if(closed) return;
          if(!jobs.length || !data || !Object.hasOwn(data,'value')) return fail(new Error(data?.error || 'COINS_WORKER'));
          const job=jobs.shift(); clearTimeout(job.timer); job.resolve(data.value);
        };
      }
      const timer=setTimeout(()=>fail(new Error('COINS_WORKER_TIMEOUT')),10000);
      jobs.push({resolve,reject,timer});
      try { worker.postMessage(data); } catch(error) { fail(error); }
    });
  }
  return {
    parseFrame:(raw,request)=>run({type:'frame',raw,request,watch,stream,target}),
    view:()=>run({type:'view'}),close
  };
}

// One independent live read. Never consult the subscription cache, even for
// the same address. Validate the entire response before returning a target.
export async function fetchCoins(rpc,w,target=null) {
  const watch=publicWatch(w);
  const point=target && {transactionId:target.transactionId,index:target.index};
  const worker=decoder(watch,false,point);
  try {
    const data=await rpc.call('getUtxosByAddresses',{addresses:[watch.address]},undefined,{parseFrame:worker.parseFrame});
    // Unbundled unit-test RPC adapters supply already decoded DTOs directly.
    if(typeof __COINS_WORKER__==='undefined') return validateCoins(data.entries,watch,point);
    return data;
  } finally { worker.close(); }
}

// Each instance belongs to exactly one visible Hot watch and one endpoint.
// The application stops it on lifecycle changes. No automatic node failover.
export function createCoinSync({url,watch:w,onUpdate=()=>{},onStale=()=>{}}) {
  check(TN10.nodes.includes(url),'NETWORK');
  const watch=publicWatch(w);
  check(typeof watch.address==='string' && watch.address.startsWith('kaspatest:'),'NETWORK');
  let active,started=false,closed=false,ready=false,retry,failures=0;
  function dispose(reason=stopped()) {
    const session=active;
    active=null;
    if(!session) return;
    clearTimeout(session.reconcile); clearTimeout(session.render);
    session.worker.close(reason); session.client.close(reason);
  }
  function stop() {
    closed=true; clearTimeout(retry); dispose();
  }
  function invalidate(session,error) {
    if(active!==session) return;
    dispose(error);
    if(!ready) return; // start() surfaces initial failures to its caller.
    const retryMs=retryDelays[failures]??null;
    if(retryMs!==null) {
      failures++;
      retry=setTimeout(()=>connect(false).catch(()=>{}),retryMs);
    }
    onStale(error,retryMs===null);
  }
  async function connect(initial) {
    check(!closed,'SYNC_STOPPED');
    const session={};
    const fail=error=>invalidate(session,error);
    const worker=session.worker=decoder(watch,true,null,fail);
    const client=session.client=new JsonRpcClient({url,parseFrame:worker.parseFrame,
      allowedMethods:['getServerInfo','getBlockDagInfo','subscribe','getUtxosByAddresses']});
    active=session;
    const current=()=>check(active===session && client.ws?.readyState===1,'NODE_DISCONNECTED');
    const rpc={call(...args) { current(); return client.call(...args); }};
    let subscribed=false,observedAt,reading=false;
    const result=data=>({...data,observedAt,subscribed});
    client.addEventListener('disconnect',({reason})=>fail(reason));
    // Coalesce bursts. Only the bounded, validated rows cross back to the UI.
    client.addEventListener('utxos-changed',({data})=>{
      if(!data.changed || reading) return;
      observedAt=Date.now();
      if(session.render) return;
      session.render=setTimeout(async()=>{
        session.render=null;
        try {
          const data=await worker.view();
          if(active===session && !reading) onUpdate(result(data));
        } catch(error) { fail(error); }
      },250);
    });
    async function reconcile(first) {
      reading=true;
      clearTimeout(session.render); session.render=null;
      await assertNodeNetwork(rpc,TN10.networkId);
      if(first) {
        try {
          current();
          const ack=await client.subscribeUtxosChanged([watch.address]);
          rpcUint(ack?.id); subscribed=true;
        } catch(error) {
          // A peer may explicitly decline subscriptions but still support snapshots.
          if(!(error instanceof RpcError)) throw error;
        }
      }
      const data=await rpc.call('getUtxosByAddresses',{addresses:[watch.address]});
      current(); failures=0; observedAt=Date.now(); reading=false;
      // There is no atomic snapshot/notification cursor. Re-read even if silent.
      session.reconcile=setTimeout(()=>reconcile(false).then(data=>{
        current(); onUpdate(data);
      }).catch(fail),60000);
      return result(data);
    }
    try {
      await client.connect();
      const data=await reconcile(true);
      current(); ready=true;
      if(!initial) onUpdate(data);
      return data;
    } catch(error) { fail(error); throw error; }
  }
  return {start() { check(!started,'SYNC_STARTED'); started=true; return connect(true); },stop};
}
