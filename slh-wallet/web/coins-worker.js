// Dedicated Hot worker. No I/O, key material, signing or transaction submission.
import {check} from '../../base/src/bytes.js';
import {parseJson} from '../../base/src/json.js';
import {validateCoins} from './coins.js';
import {MAX_COINS,MAX_SOMPI,SNAPSHOT_BYTES} from './policy.js';

const key=row=>`${row.transactionId}:${row.index}`;
const same=(a,b)=>a.amount===b.amount && a.spk===b.spk && a.isCoinbase===b.isCoinbase && a.covenantId===b.covenantId;
const index=new Map();
let balance=0n, buffered=[], pendingRows=0, snapshotId, subscription;

// wRPC UTXO payloads contain only unsigned integers. Reject decimal/exponent
// tokens before conversion could round them to an apparently valid integer.
function checkNumbers(raw) {
  let quoted=false;
  for(let i=0;i<raw.length;i++) {
    const c=raw[i];
    if(c==='"') quoted=!quoted;
    else if(quoted && c==='\\') i++;
    else if(!quoted && (c==='.' || c==='-' || ((c==='e'||c==='E') && raw[i-1]>='0' && raw[i-1]<='9'))) throw Error('RPC_INTEGER');
  }
}

// Bound work in the generic SPK hex decoder before it allocates a byte array.
// A matching wallet SPK always has the same encoded length as the watch.
function validate(entries,watch,target) {
  check(Array.isArray(entries),'UTXO');
  check(entries.length<=MAX_COINS,'LIMIT');
  for(const entry of entries) {
    const spk=entry?.utxoEntry?.scriptPublicKey;
    check(typeof spk==='string'?spk.length===watch.spk.length:
      typeof spk?.script==='string' && spk.script.length===watch.spk.length-4,'UTXO');
  }
  return validateCoins(entries,watch,target);
}

// Duplicate notifications (including ones already reflected by the snapshot)
// are idempotent. Never silently replace conflicting data for an outpoint.
function apply({removed,added}) {
  let changed=false;
  for(const row of removed) {
    const id=key(row), old=index.get(id);
    if(!old) continue;
    check(same(row,old),'UTXO_CONFLICT');
    index.delete(id); balance-=BigInt(row.amount); changed=true;
  }
  for(const row of added) {
    const id=key(row), old=index.get(id);
    if(old) { check(same(row,old),'UTXO_CONFLICT'); continue; }
    check(index.size<MAX_COINS,'LIMIT');
    index.set(id,row); balance+=BigInt(row.amount); changed=true;
    check(balance<=MAX_SOMPI,'UTXO');
  }
  return changed;
}
function view() {
  const rows=Array.from(index.values());
  return {rows,coins:rows.filter(r=>!r.isCoinbase && r.covenantId===null),balance,count:rows.length};
}
function delta(data,watch,request) {
  check(subscription || (subscription===undefined && request.method==='subscribe'),'UTXO_SUBSCRIPTION');
  check(Array.isArray(data?.added) && Array.isArray(data?.removed),'UTXO_DELTA');
  const n=data.added.length+data.removed.length;
  check(n<=2048,'UTXO_BACKLOG');
  // Detach string slices so one small cached row cannot pin a whole raw frame.
  const {added,removed}=structuredClone({added:validate(data.added,watch).rows,
    removed:validate(data.removed,watch).rows});
  const keys=new Set(removed.map(key));
  check(!added.some(r=>keys.has(key(r))),'UTXO_CONFLICT');
  // Arrival context is captured on the main thread. A notification queued just
  // after the snapshot frame may still have the same pending request id.
  if(buffered || (request.method==='getUtxosByAddresses' && request.id!==snapshotId)) {
    buffered ??= [];
    pendingRows+=n;
    check(buffered.length<64 && pendingRows<=2048,'UTXO_BACKLOG');
    buffered.push({added,removed});
    return false;
  }
  return apply({added,removed});
}
function snapshot(entries,watch,id) {
  const {rows}=validate(entries,watch);
  index.clear(); balance=0n;
  apply({removed:[],added:rows});
  for(const diff of buffered??[]) apply(diff);
  buffered=null; pendingRows=0; snapshotId=id;
  return view();
}
function frame({raw,request,watch,stream,target}) {
  check(typeof raw==='string' && raw.length<=SNAPSHOT_BYTES,'LIMIT');
  if(/[^\x00-\x7f]/.test(raw)) check(new TextEncoder().encode(raw).length<=SNAPSHOT_BYTES,'LIMIT');
  const m=parseJson(raw,160000);
  check(m && typeof m==='object' && !Array.isArray(m),'RPC_MESSAGE');
  if(m.id==null) {
    check(stream && m.error==null && m.method==='utxosChangedNotification','RPC_NOTIFICATION');
    checkNumbers(raw);
    const changed=delta(m.params?.UtxosChanged,watch,request);
    return {method:m.method,params:{UtxosChanged:{changed}}};
  }
  const {method,id}=request;
  check(id===m.id,'RPC_RESPONSE_ID');
  check(m.error==null || m.params==null,'RPC_MESSAGE');
  if(m.error!=null || method!=='getUtxosByAddresses') {
    check(raw.length<=65536,'RPC_CONTROL_SIZE');
    if(method==='subscribe') {
      subscription=m.error==null;
      check(subscription || !buffered.length,'UTXO_SUBSCRIPTION');
    }
    return m;
  }
  // Reject fractional literals before interpreting the parsed numeric fields.
  checkNumbers(raw);
  const entries=m.params?.entries;
  const params=stream?snapshot(entries,watch,id):validate(entries,watch,target);
  return {id,params};
}
self.onmessage=({data})=>{
  try {
    const value=data.type==='view'?view():frame(data);
    self.postMessage({value});
  } catch(error) {
    // A failed operation poisons this instance. The owner closes it and the socket.
    self.onmessage=null;
    self.postMessage({error:error.message});
  }
};
