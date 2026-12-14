// Independent encrypted wallets. No password, raw PRF output or signing session in storage.
import {check,abortIfNeeded,ascii} from '../../../base/src/bytes.js';
import {networkKey,passwordMin} from '../domain.js';
import {readVault} from '../vault-format.js';
import workerSource from 'wallet:worker';

export function passwordBytes(text) {
  check(text.trim() && Array.from(text).length>=passwordMin && text.length<=1024 && !/[\uD800-\uDFFF]/u.test(text),'PASSWORD');
  const data=ascii(text);
  if (data.length<=1024) return data;
  data.fill(0); throw new Error('PASSWORD');
}

// Reuse the original offline signer unchanged. Kill it after one operation, including
// after a successful login. Only the signing action can request a signature.
export async function signer(request,signal,payment=null) {
  const secrets=[request.password,request.phrase,request.pass].filter(Boolean);
  let worker,url;
  try {
    abortIfNeeded(signal);
    url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
    worker=new Worker(url);
    const run=data=>new Promise((resolve,reject)=>{
      const cancel=()=>reject(new Error('CANCELLED'));
      signal.addEventListener('abort',cancel,{once:true});
      worker.onmessage=({data})=>{
        signal.removeEventListener('abort',cancel);
        if (data.error || !data.result) reject(new Error(data.error || 'LOCKED'));
        else resolve(data.result);
      };
      worker.onerror=worker.onmessageerror=()=>reject(new Error('WORKER'));
      worker.postMessage(data,data.op==='sign'?[]:secrets.map(b=>b.buffer));
    });
    const result=await run({...request,minutes:1});
    abortIfNeeded(signal);
    if (!payment) return result;
    check(request.op==='unlock' && result.watch.pk===request.pk && !document.hidden,'LOCKED');
    payment.assertCurrent();
    const {intent,digest,txId}=payment;
    const signed=await run({op:'sign',pk:request.pk,intent,digest,txId});
    abortIfNeeded(signal);
    check(signed.digest===digest,'MISMATCH');
    return signed.signature;
  } finally {
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
    for (const bytes of secrets) if (bytes.byteLength) bytes.fill(0);
  }
}

function database() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(`slh-pwa-${networkKey}-v1`,1);
    request.onupgradeneeded=()=>request.result.createObjectStore('vault');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('STORAGE'));
  });
}

// Keep version 1 and the original 'current' slot in place. New wallets use their
// own public key. The same read-write transaction checks duplicates and revisions.
export async function localWallet(signal,previous,next) {
  const writing=previous!==undefined;
  const db=await database();
  try {
    abortIfNeeded(signal);
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('vault',writing?'readwrite':'readonly');
      const store=tx.objectStore('vault');
      let result,error;
      const cancel=()=>{ try { tx.abort(); } catch {} };
      signal.addEventListener('abort',cancel,{once:true});
      tx.onabort=()=>{ signal.removeEventListener('abort',cancel); reject(error || new Error('STORAGE')); };
      tx.oncomplete=()=>{ signal.removeEventListener('abort',cancel); resolve(result); };
      const keys=store.getAllKeys(),req=store.getAll();
      req.onsuccess=()=>{
        try {
          const entries=req.result.map((row,i)=>{
            const key=keys.result[i],{pk}=readVault(row.file);
            check((key==='current' || key===pk) && typeof row.revision==='string','STORAGE');
            return {...row,key,pk,name:typeof row.name==='string'?row.name.slice(0,24):''};
          });
          result=entries;
          if (!writing) return;
          if (previous) {
            const existing=entries.find(w=>w.key===previous.key);
            check(existing && existing.file===previous.file && existing.revision===previous.revision,'CHANGED');
            if (next===null) { store.delete(previous.key); result=entries.filter(w=>w!==existing); return; }
            check(next.file===previous.file,'CHANGED');
          }
          const {pk}=readVault(next.file),key=previous?.key??pk;
          check(!entries.some(w=>w.pk===pk && w.key!==previous?.key),'DUPLICATE_WALLET');
          check(!next.binding || next.binding.pk===pk,'MISMATCH');
          const row={file:next.file,binding:next.binding??null,name:next.name??previous?.name??'',revision:crypto.randomUUID()};
          store.put(row,key);
          result=entries.filter(w=>w.key!==key).concat({...row,key,pk});
        } catch(e) { error=e; cancel(); }
      };
    });
  } finally { db.close(); }
}
