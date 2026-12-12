import {sha256} from '@noble/hashes/sha2.js';
import {ascii,check,hex} from '../../base/src/bytes.js';
import {jsonText} from '../../base/src/json.js';
import {RpcError} from '../../base/src/rpc.js';
import {hashId,journalFile,journalLimit,readJournal} from './journal-format.js';

export function signedOutpoint(raw) {
  const input=raw?.inputs?.[0];
  const op=input && Object.hasOwn(input,'previousOutpoint') ? input.previousOutpoint : input;
  check(Array.isArray(raw?.inputs) && raw.inputs.length===1 && hashId(op?.transactionId) && typeof op.index==='bigint' &&
    op.index>=0n && op.index<=0xffffffffn,'SIGNED');
  return {transactionId:op.transactionId,index:Number(op.index)};
}
const point = op => {
  check(hashId(op?.transactionId) && Number.isInteger(op.index) && op.index>=0 && op.index<=0xffffffff,'SIGNED');
  return `${op.transactionId}:${op.index}`;
};
const now = () => new Date().toISOString();

// Only acceptedAt supplies a Full record. Missing or ambiguous results cannot authorize a replay.
export function observation(id,result) {
  if (result?.hit!=null) {
    check(result.hit.txid===id && hashId(result.hit.accepting) && result.pending!==true,'STATUS');
    return 'accepted';
  }
  if (result?.pending===true) return 'pending';
  return result?.pending===false ? 'unconfirmed' : 'unavailable';
}
function match(rows,entry) {
  const old=rows.get(entry.outpoint);
  if (old) {
    check(old.txid===entry.txid,'CONFLICT');
    check(old.fingerprint===entry.fingerprint,'WITNESS_CONFLICT');
  } else {
    check(![...rows.values()].some(r=>r.txid===entry.txid),'JOURNAL_CONFLICT');
    check(rows.size<journalLimit,'JOURNAL_LIMIT');
  }
  return old;
}
export class Journal {
  #rows=new Map();
  #replay=null;
  records() { return [...this.#rows.values()]; }
  byId(id) { return this.records().find(r=>r.txid===id); }
  byPoint(op) { return this.#rows.get(point(op)); }
  file() { return journalFile(this.records()); }
  merge(file) {
    const next=new Map(this.#rows);
    for (const row of readJournal(file).records) {
      // A file cannot erase a local attempt, replace a fingerprint or grant permission.
      if (!match(next,row)) next.set(row.outpoint,row);
    }
    this.#rows=next;
    this.#replay=null;
  }
  // Hash the canonical rebuilt RPC object. Consensus TXIDs omit the witness, budget and mass.
  identify({p,rpc}) {
    const outpoint=point(p.tx.inputs[0]), txid=p.txId;
    check(hashId(txid) && p.tx.inputs.length===1 && rpc.inputs.length===1 &&
      outpoint===point(rpc.inputs[0].previousOutpoint),'SIGNED');
    const identity={outpoint,txid,fingerprint:hex(sha256(ascii(jsonText(rpc))))};
    const previous=match(this.#rows,identity);
    return {identity,previous};
  }
  observe(id,result) {
    this.#replay=null;
    const status=observation(id,result), row=this.byId(id);
    if (row) {
      // Retain the last accepting hash through reorgs and outages, even after a new attempt.
      const updated=Object.freeze({...row,status,updatedAt:now(),
        accepting:status==='accepted' ? result.hit.accepting : row.accepting});
      this.#rows.set(row.outpoint,updated);
      // An imported 'unconfirmed' status can never supply this live object reference.
      if (status==='unconfirmed') this.#replay=updated;
    }
    return status;
  }
  async submit(rpc,fresh,cursor,previous) {
    const live=this.#replay;
    this.#replay=null;
    const checked=this.identify(fresh);
    check(previous===checked.previous && (!previous || previous===live) && hashId(cursor),'CHANGED');
    const {identity}=checked, time=now();
    const row={...identity,cursor,attemptedAt:time,updatedAt:time,outcome:'unknown',status:'unknown',accepting:previous?.accepting ?? null};
    // The attempt boundary precedes the one write. Any ambiguous failure leaves it unknown.
    this.#rows.set(row.outpoint,Object.freeze(row));
    let outcome='unknown';
    try {
      const reply=await rpc.call('submitTransaction',{transaction:fresh.rpc,allowOrphan:false},30000);
      if (reply?.transactionId===row.txid) outcome='submitted';
    } catch(e) {
      const reason=typeof e?.rpc==='string' ? e.rpc : e?.rpc?.message;
      const prefix=`Rejected transaction ${row.txid}: `;
      if (e instanceof RpcError && e.method==='submitTransaction' && typeof reason==='string' &&
          reason.startsWith(prefix) && reason.slice(prefix.length).trim()) outcome='rejected';
    }
    const updated=Object.freeze({...row,updatedAt:now(),status:outcome,outcome});
    this.#rows.set(row.outpoint,updated);
    return updated;
  }
}
