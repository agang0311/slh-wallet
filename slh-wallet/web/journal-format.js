// The shell and online page share this allowlist. The offline page never receives a journal.
import {check} from '../../base/src/bytes.js';

export const journalLimit = 1000;
const format = 'slh-pay-v2-journal-1';
const network = 'testnet-10';
export const hashId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const outcomes = ['unknown','submitted','rejected'];
const observations = ['pending','accepted','unconfirmed','unavailable'];
function exact(obj,keys) {
  check(obj && typeof obj==='object' && !Array.isArray(obj) && Object.keys(obj).length===keys.length &&
    keys.every(k=>Object.hasOwn(obj,k)), 'JOURNAL');
}
function timestamp(t) {
  return typeof t==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(t) &&
    Number.isFinite(Date.parse(t)) && new Date(t).toISOString()===t;
}
function record(row) {
  exact(row,['txid','outpoint','fingerprint','cursor','attemptedAt','outcome','updatedAt','status','accepting']);
  const {txid,outpoint,fingerprint,cursor,attemptedAt,outcome,updatedAt,status,accepting}=row;
  check(hashId(txid) && hashId(fingerprint) && hashId(cursor) &&
    typeof outpoint==='string' && /^[a-f0-9]{64}:(0|[1-9][0-9]{0,9})$/.test(outpoint) && Number(outpoint.slice(65))<=0xffffffff &&
    timestamp(attemptedAt) && timestamp(updatedAt) && outcomes.includes(outcome) &&
    (status===outcome || observations.includes(status)) && (accepting===null ? status!=='accepted' : hashId(accepting)), 'JOURNAL');
  return Object.freeze({txid,outpoint,fingerprint,cursor,attemptedAt,outcome,updatedAt,status,accepting});
}
export function journalFile(records) {
  check(Array.isArray(records) && records.length<=journalLimit,'JOURNAL_LIMIT');
  check(Object.keys(records).length===records.length,'JOURNAL');
  const points=new Set(), ids=new Set();
  return {format,network,records:Array.from(records,value=>{
    const row=record(value);
    check(!points.has(row.outpoint) && !ids.has(row.txid),'JOURNAL_CONFLICT');
    points.add(row.outpoint); ids.add(row.txid);
    return row;
  })};
}
export function readJournal(data) {
  exact(data,['format','network','records']);
  check(data.format===format && data.network===network,'JOURNAL');
  return journalFile(data.records);
}
