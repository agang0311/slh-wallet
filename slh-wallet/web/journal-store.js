// TN10 has its own database, so the primary key and both unique lookups are
// network scoped. All decisions inside a transaction await only its IDB requests.
import {check,KaspaError} from '../../base/src/bytes.js';
import {hashId,journalLimit,nonce,publicRecord} from './journal-format.js';

const order=row=>[Number(row.archived),-Date.parse(row.updatedAt),row.outpoint];
const compare=(a,b)=>a[0]-b[0] || a[1]-b[1] || (a[2]<b[2] ? -1 : a[2]>b[2] ? 1 : 0);
export function metadataFree({token,version,lease,imported,checked,...fields}) { return fields; }
function validate(row) {
  check(typeof row.imported==='boolean' && typeof row.checked==='boolean' && hashId(row.token) && Number.isSafeInteger(row.version) && row.version>0 &&
    Number.isSafeInteger(row.lease) && row.lease>=0,'JOURNAL_STORAGE');
  publicRecord(metadataFree(row));
  return Object.freeze(row);
}

// The bounded session copy is also the rollback boundary for a failed merge.
export class SessionStore {
  #rows=new Map();
  #ids=new Map();
  #generation=null;
  #tail=Promise.resolve();
  all() { return [...this.#rows.values()]; }
  run(write,action) {
    const done=this.#tail.then(async()=>{
      const rows=write ? new Map(this.#rows) : this.#rows;
      const ids=write ? new Map(this.#ids) : this.#ids;
      let changed=false;
      const value=await action({
        generation:()=>this.#generation,
        byPoint:key=>rows.get(key), byId:id=>ids.get(id), count:()=>rows.size,
        put(row) {
          check(write && (rows.has(row.outpoint) || rows.size<journalLimit),'JOURNAL_LIMIT');
          validate(row); rows.set(row.outpoint,row); ids.set(row.txid,row); changed=true;
        },
        list(after,limit,volume) {
          const key=volume ? r=>[0,0,r.outpoint] : order;
          const lower=volume ? [0,0,after] : after;
          return [...rows.values()].filter(r=>after===null || compare(key(r),lower)>0)
            .sort((a,b)=>compare(key(a),key(b))).slice(0,limit);
        }
      });
      if(changed) { this.#generation=nonce(); this.#rows=rows; this.#ids=ids; }
      return value;
    });
    this.#tail=done.catch(()=>{}); return done;
  }
}

function failure(error) {
  if(error instanceof KaspaError) return error;
  const code=error?.name==='QuotaExceededError' ? 'JOURNAL_QUOTA' : 'JOURNAL_STORAGE';
  return new KaspaError(code,code);
}
function request(req) {
  return new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function transaction(db,name,write,action) {
  let tx,done;
  try {
    tx=write ? db.transaction(name,'readwrite',{durability:'strict'}) : db.transaction(name,'readonly');
    // A successful put can still roll back. Only complete releases the caller.
    done=new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error);
    });
    const value=await action(tx);
    await done; return value;
  } catch(error) {
    try { tx?.abort(); } catch { /* already aborted or finished */ }
    await done?.catch(()=>{});
    throw failure(error);
  }
}
function decode(value) {
  if(value===undefined) return;
  try {
    const {sort,...row}=value;
    check(Array.isArray(sort) && sort.length===3 && order(row).every((v,i)=>v===sort[i]),'JOURNAL_STORAGE');
    // Earlier local candidates did not record provenance. Treat those rows as untrusted.
    return validate({imported:true,checked:false,...row});
  } catch { throw failure(); }
}
class DatabaseStore {
  constructor(db) { this.db=db; }
  run(write,action) {
    return transaction(this.db,['records','probe'],write,async tx=>{
      const store=tx.objectStore('records'), probe=tx.objectStore('probe');
      let changed=false;
      const value=await action({
        byPoint:key=>request(store.get(key)).then(decode),
        byId:id=>request(store.index('txid').get(id)).then(decode),
        count:()=>request(store.count()),
        async generation() {
          const current=await request(probe.get('generation'));
          check(current===undefined || hashId(current),'JOURNAL_STORAGE');
          return current??null;
        },
        async put(row) {
          await request(store.put({...validate(row),sort:order(row)}));
          changed=true;
        },
        async list(after,limit,volume) {
          const source=volume ? store : store.index('active');
          const range=after===null ? null : IDBKeyRange.lowerBound(after,true);
          return (await request(source.getAll(range,limit))).map(decode);
        }
      });
      // Advance once per mutating transaction. An abort rolls back both stores.
      if(changed) await request(probe.put(nonce(),'generation'));
      return value;
    });
  }
}
function connect() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('slh-pay-v2-journal-testnet-10',1);
    let abandoned=false;
    const fail=()=>{ abandoned=true; reject(failure()); };
    const timer=setTimeout(fail,5000);
    req.onblocked=()=>{clearTimeout(timer); fail();};
    req.onerror=()=>{clearTimeout(timer); reject(req.error);};
    req.onupgradeneeded=()=>{
      if(abandoned) { req.transaction.abort(); return; }
      const store=req.result.createObjectStore('records',{keyPath:'outpoint'});
      store.createIndex('txid','txid',{unique:true});
      store.createIndex('active','sort',{unique:true});
      store.createIndex('status','status');
      req.result.createObjectStore('probe');
    };
    req.onsuccess=()=>{
      clearTimeout(timer);
      const db=req.result;
      if(abandoned) { db.close(); return; }
      db.onversionchange=()=>db.close(); resolve(db);
    };
  });
}
export async function openDatabase() {
  let db;
  try {
    db=await connect();
    const key=nonce();
    await transaction(db,'probe',true,tx=>request(tx.objectStore('probe').put(key,key)));
    await transaction(db,'probe',true,async tx=>{
      const store=tx.objectStore('probe');
      check(await request(store.get(key))===key,'JOURNAL_STORAGE');
      await request(store.delete(key));
    });
    const result=new DatabaseStore(db);
    await result.run(false,async store=>{ await store.byId(key); await store.list(null,1,false); });
    return result;
  } catch(error) { db?.close(); throw failure(error); }
}
export {order};
