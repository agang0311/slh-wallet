// Public broadcast attempts only. These records never authorize a payment.
import {network as networkId,prefix,isRecipient} from './domain.js';
import {sha256} from '@noble/hashes/sha2.js';
import {decodeAddress} from '../../base/src/address.js';
import {parseSompi} from '../../base/src/amount.js';
import {ascii,check,hex,KaspaError} from '../../base/src/bytes.js';
import {jsonText} from '../../base/src/json.js';
import {readPublic} from './public-json.js';

const limit=1000; // Per backup and per session, never per database.
const hash=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value);

// Hash the canonical DTO rebuilt by exportSigned, including witness, budget and mass.
export function fingerprint(rpcDTO) {
  return hex(sha256(ascii(jsonText(rpcDTO))));
}

function exact(obj,keys) {
  check(obj && typeof obj==='object' && !Array.isArray(obj) && Object.keys(obj).length===keys.length &&
    keys.every(key=>Object.hasOwn(obj,key)),'JOURNAL');
}
function record(row) {
  exact(row,['network','txid','outpoint','fingerprint','recipient','paymentSompi','feeSompi','lastAttemptAt','outcome']);
  const {network,txid,outpoint,fingerprint,recipient,paymentSompi,feeSompi,lastAttemptAt,outcome}=row;
  exact(outpoint,['transactionId','index']);
  const {transactionId}=outpoint;
  // readPublic preserves unquoted JSON integers as bigint.
  const index=typeof outpoint.index==='bigint' ? Number(outpoint.index) : outpoint.index;
  check(network===networkId && hash(txid) && hash(fingerprint) && hash(transactionId) &&
    Number.isInteger(index) && index>=0 && index<=0xffffffff &&
    isRecipient(recipient) &&
    typeof paymentSompi==='string' && typeof feeSompi==='string' &&
    typeof lastAttemptAt==='string' && lastAttemptAt.length===24 && Number.isFinite(Date.parse(lastAttemptAt)) &&
    new Date(lastAttemptAt).toISOString()===lastAttemptAt && ['unknown','submitted','rejected'].includes(outcome),'JOURNAL');
  try {
    decodeAddress(recipient,prefix);
    check(parseSompi(paymentSompi)>0n && parseSompi(feeSompi)>0n,'JOURNAL');
  } catch { throw new KaspaError('JOURNAL','JOURNAL'); }
  return {network,txid,outpoint:{transactionId,index},fingerprint,recipient,paymentSompi,feeSompi,lastAttemptAt,outcome};
}
function records(values) {
  check(Array.isArray(values),'JOURNAL');
  check(values.length<=limit,'JOURNAL_LIMIT');
  const rows=Array.from(values,record);
  check(new Set(rows.map(r=>r.txid)).size===rows.length,'JOURNAL_CONFLICT');
  return rows;
}
export function encodeRecords(values) {
  return JSON.stringify(records(values));
}
function decodeRecords(text) {
  check(typeof text==='string','JOURNAL');
  check(text.length<=1024*1024 && ascii(text).length<=1024*1024,'JOURNAL_LIMIT');
  let data;
  try { data=readPublic(text); } catch { throw new KaspaError('JOURNAL','JOURNAL'); }
  return records(data);
}

function connect(walletPk) {
  if (walletPk) check(hash(walletPk),'JOURNAL');
  const name=`slh-broadcast-${networkId}${walletPk?':'+walletPk:''}`;
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(name,1);
    req.onupgradeneeded=()=>{
      const store=req.result.createObjectStore('records',{keyPath:'txid'});
      store.createIndex('time','lastAttemptAt');
      const point=['outpoint.transactionId','outpoint.index'];
      store.createIndex('input',point);
      store.createIndex('payment',['recipient','paymentSompi','outcome',...point]);
    };
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result;
      db.onversionchange=()=>db.close();
      resolve(db);
    };
  });
}
// A successful request can still roll back. Only transaction completion releases put().
async function run(db,mode,enqueue) {
  try {
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('records',mode,{durability:'strict'});
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(tx.error);
      try { enqueue(tx.objectStore('records')); }
      catch(error) { tx.abort(); reject(error); }
    });
  } catch(error) {
    const code=error?.name==='QuotaExceededError' ? 'JOURNAL_QUOTA' : 'JOURNAL_STORAGE';
    throw new KaspaError(code,code);
  }
}

export async function openJournal(sessionOnly=false,walletPk='') {
  const db=sessionOnly ? null : await connect(walletPk).catch(()=>null);
  const memory=db ? null : new Map();
  return {
    persistent:!!db,
    close() { db?.close(); },
    sessionText() {
      return memory?.size ? encodeRecords([...memory.values()]) : null;
    },
    async clear() {
      check(memory,'JOURNAL_STORAGE');
      memory.clear();
    },
    async put(value) {
      const row=record(value);
      if(memory) {
        check(memory.has(row.txid) || memory.size<limit,'JOURNAL_LIMIT');
        memory.set(row.txid,row);
      } else await run(db,'readwrite',store=>store.put(row));
    },
    async import(text) {
      const rows=decodeRecords(text);
      if(memory) {
        const fresh=rows.filter(row=>!memory.has(row.txid));
        check(memory.size+fresh.length<=limit,'JOURNAL_LIMIT');
        for(const row of fresh) memory.set(row.txid,row);
        return fresh.length;
      }
      let added=0;
      await run(db,'readwrite',store=>{
        for(const row of rows) {
          const req=store.add(row);
          req.onsuccess=()=>added++;
          // Only a duplicate primary key is harmless. Other errors abort the whole import.
          req.onerror=event=>{ if(req.error.name==='ConstraintError') event.preventDefault(); };
        }
      });
      return added;
    },
    async page(offset=0,count=50) {
      check(Number.isSafeInteger(offset) && offset>=0 && offset<=0xffffffff &&
        Number.isSafeInteger(count) && count>0,'JOURNAL_LIMIT');
      if(memory) {
        const rows=[...memory.values()].sort((a,b)=>b.lastAttemptAt.localeCompare(a.lastAttemptAt) || b.txid.localeCompare(a.txid));
        return rows.slice(offset,offset+count).map(record);
      }
      const rows=[];
      await run(db,'readonly',store=>{
        const req=store.index('time').openCursor(null,'prev');
        req.onsuccess=()=>{
          const cursor=req.result;
          if(!cursor) return;
          if(offset) { cursor.advance(offset); offset=0; return; }
          rows.push(cursor.value);
          if(rows.length<count) cursor.continue();
        };
      });
      return rows.map(record);
    },
    async warnings({outpoint,recipient,paymentSompi,txid,fingerprint}) {
      let replay,competing,duplicate;
      function inspect(old) {
        if(!old) return;
        if(old.outpoint.transactionId===outpoint.transactionId && old.outpoint.index===outpoint.index) {
          if(old.txid===txid && old.fingerprint===fingerprint) replay=old.txid;
          else competing??=old.txid;
        } else if(old.recipient===recipient && old.paymentSompi===paymentSompi && old.outcome!=='rejected') {
          duplicate??=old.txid;
        }
      }
      if(memory) memory.forEach(inspect);
      else await run(db,'readonly',store=>{
        const point=[outpoint.transactionId,outpoint.index];
        if(txid) store.get(txid).onsuccess=e=>inspect(e.target.result);
        // At most one TXID can be an exact replay, so two hits suffice for competition.
        store.index('input').getAll(point,2).onsuccess=e=>e.target.result.forEach(inspect);
        const payment=store.index('payment');
        for(const outcome of ['unknown','submitted']) {
          // Seek on either side of this input, even if thousands of attempts share it.
          const prefix=[recipient,paymentSompi,outcome], here=[...prefix,...point];
          payment.get(IDBKeyRange.bound(prefix,here,true,true)).onsuccess=e=>inspect(e.target.result);
          payment.get(IDBKeyRange.bound(here,[...prefix,[]],true,true)).onsuccess=e=>inspect(e.target.result);
        }
      });
      check([replay,competing,duplicate].every(id=>id===undefined || hash(id)),'JOURNAL_STORAGE');
      return [
        replay && `Exact replay of the same signed transaction. Check original TXID ${replay}`,
        competing && `Same input as a previous attempt. A different transaction competes for that input and cannot cancel the original. Original TXID ${competing}`,
        duplicate && `Same recipient and amount on a different input. Both payments could succeed. Original TXID ${duplicate}`
      ].filter(Boolean).join('\n');
    }
  };
}
