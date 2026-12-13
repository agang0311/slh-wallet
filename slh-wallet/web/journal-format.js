// Shared public allowlist for JSON volumes and the Combined shell. Local CAS
// metadata and replay capabilities never cross this boundary.
import {check,hex} from '../../base/src/bytes.js';

export const journalLimit=1500; // Per file and per memory session, never per database.
const format='slh-pay-v2-journal-2', network='testnet-10';
export const hashId=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
export const nonce=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
const outcomes=['unknown','submitted','rejected'];
const observations=['pending','accepted','unconfirmed','unavailable'];
function exact(obj,keys) {
  check(obj && typeof obj==='object' && !Array.isArray(obj) && Object.keys(obj).length===keys.length &&
    keys.every(k=>Object.hasOwn(obj,k)),'JOURNAL');
}
function timestamp(t) {
  return typeof t==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t) &&
    Number.isFinite(Date.parse(t)) && new Date(t).toISOString()===t;
}
export function publicRecord(row) {
  exact(row,['txid','outpoint','fingerprint','cursor','attemptedAt','outcome','updatedAt','status','accepting','archived']);
  const {txid,outpoint,fingerprint,cursor,attemptedAt,outcome,updatedAt,status,accepting,archived}=row;
  check(hashId(txid) && hashId(fingerprint) && hashId(cursor) &&
    typeof outpoint==='string' && /^[a-f0-9]{64}:(0|[1-9][0-9]{0,9})$/.test(outpoint) && Number(outpoint.slice(65))<=0xffffffff &&
    timestamp(attemptedAt) && timestamp(updatedAt) && outcomes.includes(outcome) &&
    (status===outcome || observations.includes(status)) && (accepting===null ? status!=='accepted' : hashId(accepting)) &&
    typeof archived==='boolean' && (!archived || status==='accepted'),'JOURNAL');
  return Object.freeze({txid,outpoint,fingerprint,cursor,attemptedAt,outcome,updatedAt,status,accepting,archived});
}
// readPublic uses bigint for all integer literals. The shell receives numbers.
function integer(value) {
  const n=typeof value==='bigint' ? Number(value) : value;
  check(Number.isSafeInteger(n) && n>=0,'JOURNAL'); return n;
}
export function journalFile(records,batch=nonce(),part=1,parts=1) {
  check(Array.isArray(records) && records.length<=journalLimit,'JOURNAL_LIMIT');
  part=integer(part); parts=integer(parts);
  check(hashId(batch) && part>0 && part<=parts && (records.length || parts===1) &&
    Object.keys(records).length===records.length,'JOURNAL');
  const points=new Set(), ids=new Set();
  return {format,network,batch,part,parts,count:records.length,records:Array.from(records,value=>{
    const row=publicRecord(value);
    check(!points.has(row.outpoint) && !ids.has(row.txid),'JOURNAL_CONFLICT');
    points.add(row.outpoint); ids.add(row.txid);
    return row;
  })};
}
export function readJournal(data) {
  exact(data,['format','network','batch','part','parts','count','records']);
  check(data.format===format && data.network===network && hashId(data.batch) &&
    integer(data.count)===data.records?.length,'JOURNAL');
  return journalFile(data.records,data.batch,integer(data.part),integer(data.parts));
}
