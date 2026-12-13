import {sha256} from '@noble/hashes/sha2.js';
import {ascii,check,hex,KaspaError} from '../../base/src/bytes.js';
import {jsonText} from '../../base/src/json.js';
import {RpcError} from '../../base/src/rpc.js';
import {hashId,journalFile,journalLimit,nonce,readJournal} from './journal-format.js';
import {metadataFree,openDatabase,order,SessionStore} from './journal-store.js';

export const archiveDepth=100n; // Selected-chain blue score distance, not finality.
const rpcTimeout=30000, leaseMs=45000;
export function signedOutpoint(raw) {
  const input=raw?.inputs?.[0];
  const op=input && Object.hasOwn(input,'previousOutpoint') ? input.previousOutpoint : input;
  check(Array.isArray(raw?.inputs) && raw.inputs.length===1 && hashId(op?.transactionId) && typeof op.index==='bigint' &&
    op.index>=0n && op.index<=0xffffffffn,'SIGNED');
  return {transactionId:op.transactionId,index:Number(op.index)};
}
const point=op=>{
  check(hashId(op?.transactionId) && Number.isInteger(op.index) && op.index>=0 && op.index<=0xffffffff,'SIGNED');
  return `${op.transactionId}:${op.index}`;
};
const now=()=>new Date().toISOString();

// Only acceptedAt supplies a Full record. Missing or ambiguous results cannot authorize a replay.
export function observation(id,result) {
  if (result?.hit!=null) {
    check(result.hit.txid===id && hashId(result.hit.accepting) && result.pending!==true,'STATUS');
    return 'accepted';
  }
  if (result?.pending===true) return 'pending';
  return result?.pending===false ? 'unconfirmed' : 'unavailable';
}
function stableSpend(row,hit) {
  const inputs=hit?.tx?.inputs;
  const op=inputs?.[0]?.previousOutpoint;
  return typeof hit?.confirmations==='bigint' && hit.confirmations>=archiveDepth &&
    (!row.accepting || row.accepting===hit.accepting) && Array.isArray(inputs) && inputs.length===1 &&
    hashId(op?.transactionId) && Number.isInteger(op.index) && `${op.transactionId}:${op.index}`===row.outpoint;
}
// Copy only the rebuilt RPC DTO. Preserve bigint fields and property order
// on browsers without a native deep copy API.
function copyRpc(value) {
  if(Array.isArray(value)) return value.map(copyRpc);
  if(value===null || typeof value!=='object') return value;
  return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,copyRpc(item)]));
}
// The consensus ID alone does not bind witness, budget or mass.
function identity({p,rpc}) {
  const outpoint=point(p.tx.inputs[0]), txid=p.txId;
  check(hashId(txid) && p.tx.inputs.length===1 && rpc.inputs.length===1 &&
    outpoint===point(rpc.inputs[0].previousOutpoint),'SIGNED');
  return {outpoint,txid,fingerprint:hex(sha256(ascii(jsonText(rpc))))};
}
async function match(store,entry) {
  const [old,sameId]=await Promise.all([store.byPoint(entry.outpoint),store.byId(entry.txid)]);
  if(old) {
    check(old.txid===entry.txid,'CONFLICT');
    check(old.fingerprint===entry.fingerprint,'WITNESS_CONFLICT');
    check(sameId?.outpoint===old.outpoint,'JOURNAL_STORAGE');
  } else check(!sameId,'JOURNAL_CONFLICT');
  return old;
}
function same(row,prior) {
  return row===undefined ? prior===undefined : row.token===prior?.token && row.version===prior.version && row.txid===prior.txid;
}
function available(row) {
  check(!row || row.lease<=Date.now(),'JOURNAL_BUSY');
}
function limitCheck(limit,max) { check(Number.isInteger(limit) && limit>=1 && limit<=max,'JOURNAL_LIMIT'); }

export class Journal {
  #store;
  #opening;
  #openError=null;
  #replay=null;
  #epoch=0;
  get persistent() { return !!this.#store && !(this.#store instanceof SessionStore); }
  get openError() { return this.#openError; }
  open(solo) {
    return this.#opening??=this.#init(solo);
  }
  async #init(solo) {
    if(solo===true) {
      try { this.#store=await openDatabase(); return; }
      catch(error) { this.#openError=error.code; }
    }
    this.#store=new SessionStore();
  }
  async byId(id) {
    if(!hashId(id)) return;
    return this.#store.run(false,store=>store.byId(id));
  }
  async byPoint(op) {
    const key=point(op); return this.#store.run(false,store=>store.byPoint(key));
  }
  async locks(coins) {
    // Look up only the current address inputs, never enumerate the journal.
    return this.#store.run(false,async store=>{
      const matches=new Map();
      if(!await store.count()) return matches;
      for(let i=0;i<coins.length;i+=200) {
        const rows=await Promise.all(coins.slice(i,i+200).map(c=>store.byPoint(point(c))));
        for(const row of rows) if(row) matches.set(row.outpoint,row.txid);
      }
      return matches;
    });
  }
  async identify(fresh) {
    const entry=identity(fresh);
    return {identity:entry,previous:await this.#store.run(false,store=>match(store,entry))};
  }
  file() {
    check(this.#store instanceof SessionStore,'JOURNAL_STORAGE');
    return journalFile(this.#store.all().map(metadataFree));
  }
  async merge(file) {
    this.#replay=null; this.#epoch++;
    const {records}=readJournal(file);
    await this.#store.run(true,async store=>{
      const existing=await Promise.all(records.map(row=>match(store,row)));
      // Files never confer a live observation, a lease or a replay capability.
      await Promise.all(records.map(async(row,i)=>{
        if(!existing[i]) await store.put({...row,archived:false,imported:true,checked:false,token:nonce(),version:1,lease:0});
      }));
    });
  }
  async page(after=null,limit=50) {
    limitCheck(limit,200);
    return this.#store.run(false,async store=>{
      const [records,total]=await Promise.all([store.list(after,limit+1,false),store.count()]);
      const more=records.length>limit;
      if(more) records.pop();
      return {records,total,next:more ? order(records.at(-1)) : null};
    });
  }
  async volume(after=null,limit=after?.limit??500) {
    limitCheck(limit,journalLimit);
    const {batch,part,key,generation:expected}=after??{batch:nonce(),part:1,key:null};
    if(after!==null) check(after.limit===limit && hashId(batch) && Number.isSafeInteger(part) &&
      part>1 && typeof key==='string','JOURNAL_CHANGED');
    return this.#store.run(false,async store=>{
      // Read the generation, size and records in one snapshot across both stores.
      const generation=await store.generation();
      check(after===null || generation===expected,'JOURNAL_CHANGED');
      const [total,records]=await Promise.all([store.count(),store.list(key,limit,true)]);
      const parts=Math.max(1,Math.ceil(total/limit));
      check(part<=parts && records.length===Math.min(limit,total-(part-1)*limit),'JOURNAL_CHANGED');
      return {file:journalFile(records.map(metadataFree),batch,part,parts),
        next:part<parts ? {batch,part:part+1,key:records.at(-1).outpoint,limit,generation} : null};
    });
  }
  async observe(id,result,prior,anchor=null) {
    this.#replay=null; const epoch=++this.#epoch;
    check(hashId(id),'STATUS');
    const observed=observation(id,result);
    // A backup may supply a cursor after an earlier acceptance. Its negative
    // scan has no authority without an independent funding-chain anchor.
    const status=observed==='unconfirmed' && prior?.imported && !hashId(anchor) ? 'unavailable' : observed;
    const updated=await this.#store.run(true,async store=>{
      const row=await store.byId(id);
      check(same(row,prior),'CHANGED');
      if(!row) return;
      available(row);
      const next={...row,status,checked:true,updatedAt:now(),version:row.version+1,lease:0,
        accepting:status==='accepted' ? result.hit.accepting : row.accepting,
        archived:status==='accepted' && stableSpend(row,result.hit)};
      await store.put(next); return next;
    });
    if(updated && status==='unconfirmed' && !updated.accepting && epoch===this.#epoch) this.#replay=updated;
    return status;
  }
  async #finish(row,outcome) {
    return this.#store.run(true,async store=>{
      const current=await store.byPoint(row.outpoint);
      check(same(current,row),'CHANGED');
      const updated={...row,updatedAt:now(),status:outcome,outcome,version:row.version+1,lease:0};
      await store.put(updated); return updated;
    });
  }
  async submit(rpc,fresh,cursor,previous,guard,sessionBackup) {
    const live=this.#replay;
    this.#replay=null; this.#epoch++;
    check(typeof guard==='function' && (this.persistent || typeof sessionBackup==='function') && hashId(cursor),'CHANGED');
    // Pin the same canonical transaction across storage and user interaction.
    const transaction=copyRpc(fresh.rpc), entry=identity({p:fresh.p,rpc:transaction});
    const row=await this.#store.run(true,async store=>{
      const old=await match(store,entry);
      available(old);
      check(same(old,previous) && (!old || same(old,live)),'CHANGED');
      const time=now();
      const attempt={...entry,cursor,imported:false,checked:false,attemptedAt:time,updatedAt:time,outcome:'unknown',status:'unknown',
        accepting:old?.accepting??null,archived:false,version:(old?.version??0)+1,token:nonce(),
        lease:this.persistent ? Date.now()+leaseMs : Number.MAX_SAFE_INTEGER};
      await store.put(attempt); return attempt;
    });
    try {
      if(!this.persistent) check(await sessionBackup(this.file(),row)===true,'CHANGED');
      const allowed=guard();
      check(allowed===undefined || allowed===true,'CHANGED');
      // A suspended tab must not start a new write at the end of its lease.
      check(row.lease-Date.now()>=rpcTimeout,'CHANGED');
    } catch(error) {
      await this.#finish(row,'unknown').catch(()=>{}); // A failed release expires without retrying.
      throw error;
    }
    let outcome='unknown';
    try {
      const reply=await rpc.call('submitTransaction',{transaction,allowOrphan:false},rpcTimeout);
      if(reply?.transactionId===row.txid) outcome='submitted';
    } catch(e) {
      const reason=typeof e?.rpc==='string' ? e.rpc : e?.rpc?.message;
      const prefix=`Rejected transaction ${row.txid}: `;
      if(e instanceof RpcError && e.method==='submitTransaction' && typeof reason==='string' &&
          reason.startsWith(prefix) && reason.slice(prefix.length).trim()) outcome='rejected';
    }
    try { return await this.#finish(row,outcome); }
    catch { throw new KaspaError('JOURNAL_UPDATE','JOURNAL_UPDATE'); }
  }
}
