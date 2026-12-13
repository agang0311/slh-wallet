// Offline storage integration. Bundle only the journal modules in memory and use a
// disposable Chromium file origin. No wallet page, credentials or live RPC.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const entry=new URL('../../slh-wallet/web/journal.js',import.meta.url);
const require=createRequire(entry);
const {chromium}=require(process.env.SLH_PLAYWRIGHT || 'playwright');
const {build}=require('esbuild');
const bundle=await build({stdin:{contents:`export * from './journal.js'; export * from './journal-format.js'; export * from './public-json.js';`,
  resolveDir:fileURLToPath(new URL('.',entry))},bundle:true,write:false,format:'iife',globalName:'api',target:'es2022'});
const source=bundle.outputFiles[0].text;
const browser=await chromium.launch({channel:'chromium',headless:true,args:['--disable-background-networking']});
const report={browser:browser.version(),node:process.version,origin:'file:',offline:true,rpc:'synthetic',checks:[]};
let blocked=0;
async function context() {
  const ctx=await browser.newContext({offline:true});
  await ctx.route(/.*/,route=>{
    if(route.request().url()===entry.href) return route.continue();
    blocked++; return route.abort();
  });
  await ctx.routeWebSocket(/.*/,ws=>{blocked++; return ws.close();});
  return ctx;
}
async function tab(ctx,mode='normal') {
  const page=await ctx.newPage(); await page.goto(entry.href);
  await page.addScriptTag({content:source});
  const state=await page.evaluate(async mode=>{
    Object.defineProperty(window,'structuredClone',{value:undefined});
    const original=IDBObjectStore.prototype.put;
    if(mode==='denied') Object.defineProperty(window,'indexedDB',{get(){throw new DOMException('Denied','SecurityError');}});
    if(mode==='probe') IDBObjectStore.prototype.put=function(...args){
      if(this.name==='probe') throw new DOMException('Full','QuotaExceededError');
      return original.apply(this,args);
    };
    const j=new api.Journal(); await j.open(mode!=='combined');
    IDBObjectStore.prototype.put=original;
    const hash=n=>n.toString(16).padStart(64,'0'), op=n=>({transactionId:hash(900000+n),index:7});
    function fresh(n,txid=hash(n)) {
      return {p:{txId:txid,tx:{inputs:[op(n)]}},rpc:{inputs:[{previousOutpoint:op(n),signatureScript:'synthetic-only'}],storageMass:42n}};
    }
    const calls=[];
    const rpc={async call(method,params,timeout){
      calls.push([method,params.allowOrphan,timeout]);
      return {transactionId:hash(Number.parseInt(params.transaction.inputs[0].previousOutpoint.transactionId,16)-900000)};
    }};
    const observe=async(n,result)=>j.observe(hash(n),result,await j.byId(hash(n)));
    const send=(n,previous,client=rpc,guard=()=>{})=>j.submit(client,fresh(n),hash(800000),previous,guard,()=>true);
    async function fails(fn,code){
      try { await fn(); } catch(e) { if(code.test(e.message)) return; throw e; }
      throw Error(`Expected failure ${code}`);
    }
    Object.assign(window,{j,hash,op,fresh,calls,rpc,observe,send,fails});
    return [j.persistent,j.openError];
  },mode);
  assert.deepEqual(state,mode==='normal'?[true,null]:[false,mode==='combined'?null:mode==='probe'?'JOURNAL_QUOTA':'JOURNAL_STORAGE']);
  return page;
}
function pass(check,details={}) { report.checks.push({check,status:'PASS',...details}); }
try {
  const ctx=await context();
  for(const mode of ['denied','probe','combined']) {
    const p=await tab(ctx,mode);
    assert.deepEqual(await p.evaluate(async()=>{
      await fails(()=>j.submit(rpc,fresh(1),hash(9),undefined,()=>{},()=>false),/CHANGED/);
      return [calls.length,j.file().records[0].outcome];
    }),[0,'unknown']); await p.close();
  }
  pass('permission denial, probe quota fault, explicit session mode, declined backup',{writes:0});
  let a=await tab(ctx); const b=await tab(ctx);
  await a.evaluate(()=>new Promise(resolve=>{
    const frame=document.createElement('iframe'); frame.setAttribute('sandbox','allow-scripts');
    frame.onload=()=>resolve(); frame.srcdoc='<!doctype html><title>Opaque storage test</title>'; document.body.append(frame);
  }));
  const frame=a.mainFrame().childFrames()[0];
  await frame.addScriptTag({content:source});
  assert.deepEqual(await frame.evaluate(async()=>{
    const log=new api.Journal(); await log.open(true);
    return [self.origin,log.persistent,log.openError];
  }),['null',false,'JOURNAL_STORAGE']);
  pass('opaque sandbox denies IndexedDB and falls back to session');
  assert.deepEqual(await a.evaluate(async()=>{
    const orig=IDBObjectStore.prototype.put;
    for(const fault of ['abort','quota']) {
      IDBObjectStore.prototype.put=function(...args){
        if(this.name!=='records') return orig.apply(this,args);
        if(fault==='quota') throw new DOMException('Full','QuotaExceededError');
        const req=orig.apply(this,args);
        req.addEventListener('success',()=>this.transaction.abort()); return req;
      };
      try { await fails(()=>send(1),fault==='quota'?/JOURNAL_QUOTA/:/JOURNAL_STORAGE/); }
      finally { IDBObjectStore.prototype.put=orig; }
      if(await j.byId(hash(1))) throw Error('partial precommit');
    }
    let committed=false,atGuard=false;
    const create=IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction=function(...args){
      // Register before the app installs oncomplete. Chromium can run promise
      // continuations between separate listeners on the same event.
      const tx=create.apply(this,args);
      if(tx.mode==='readwrite') tx.addEventListener('complete',()=>{committed=true;});
      return tx;
    };
    try { await fails(()=>send(1,undefined,rpc,()=>{atGuard=committed; throw Error('cancel');}),/cancel/); }
    finally { IDBDatabase.prototype.transaction=create; }
    return [calls.length,atGuard,(await j.byId(hash(1))).outcome];
  }),[0,true,'unknown']);
  pass('abort after put success, quota injection, synchronous cancellation after commit',{writes:0});
  const race=await Promise.all([a,b].map((page,k)=>page.evaluate(async k=>{
    try { await j.submit(rpc,fresh(2,hash(2+k)),hash(900),undefined,()=>{}); return 'ok'; }
    catch(e){return e.message;}
  },k)));
  assert.deepEqual(race.sort(),['CONFLICT','ok']);
  assert.equal((await a.evaluate(()=>calls.length))+(await b.evaluate(()=>calls.length)),1);
  pass('two tabs race conflicting TXIDs for one outpoint',{writes:1});
  const start=await a.evaluate(()=>j.volume(null,1));
  const reopened=await tab(ctx); await reopened.close();
  assert.deepEqual(await b.evaluate(async file=>{
    const before=calls.length, orig=IDBObjectStore.prototype.put;
    await j.merge(file); // A duplicate and the new tab's probe must leave the export intact.
    IDBObjectStore.prototype.put=function(...args){
      if(this.name==='probe' && args[1]==='generation') throw new DOMException('Full','QuotaExceededError');
      return orig.apply(this,args);
    };
    try { await fails(()=>send(9),/JOURNAL_QUOTA/); }
    finally { IDBObjectStore.prototype.put=orig; }
    return [calls.length-before,!!await j.byId(hash(9))];
  },start.file),[0,false]);
  const second=await a.evaluate(next=>j.volume(next),start.next);
  assert.deepEqual([second.file.batch,second.file.part,second.file.parts,second.next],[start.file.batch,2,2,null]);
  pass('generation write failure rolls back precommit, probes and duplicate-only merges preserve export',{writes:0});
  await b.evaluate(()=>observe(1,{pending:true}));
  await a.evaluate(next=>fails(()=>j.volume(next),/^JOURNAL_CHANGED$/),start.next);
  const restart=await a.evaluate(()=>j.volume(null,1));
  assert.notEqual(restart.file.batch,start.file.batch);
  assert.equal(restart.file.records[0].status,'pending');
  assert.notEqual(restart.next.generation,start.next.generation);
  pass('other tab updates an already exported row without changing count, stale continuation refused');
  await a.evaluate(()=>{
    window.waiting=send(4,undefined,{async call(...args){
      const reply=await rpc.call(...args); await new Promise(resolve=>window.release=resolve); return reply;
    }}).then(row=>row.outcome,e=>e.message);
  });
  await a.waitForFunction(()=>!!window.release);
  await b.evaluate(next=>fails(()=>j.volume(next),/^JOURNAL_CHANGED$/),restart.next);
  const during=await b.evaluate(()=>j.volume(null,1));
  assert.equal(during.file.parts,3);
  assert.deepEqual(await b.evaluate(async()=>{
    const prior=await j.byId(hash(4)), before=calls.length;
    await fails(()=>j.observe(hash(4),{pending:false},prior),/JOURNAL_BUSY/);
    await fails(()=>send(4,prior),/CHANGED|JOURNAL_BUSY/);
    return [prior.outcome,calls.length-before];
  }),['unknown',0]);
  assert.equal(await a.evaluate(()=>{release(); return waiting;}),'submitted');
  await b.evaluate(next=>fails(()=>j.volume(next),/^JOURNAL_CHANGED$/),during.next);
  pass('precommit and final outcome independently invalidate cross-tab volume cursors');
  await b.evaluate(async()=>{window.stale=await j.byId(hash(4));});
  await a.evaluate(async()=>{await observe(4,{pending:false}); window.prior=await j.byId(hash(4));});
  await b.evaluate(async()=>{
    await fails(()=>j.observe(hash(4),{pending:false},stale),/CHANGED/);
    await fails(async()=>send(4,await j.byId(hash(4))),/CHANGED/);
    await observe(4,{pending:false}); window.prior=await j.byId(hash(4));
  });
  await a.evaluate(()=>fails(()=>send(4,prior),/CHANGED/));
  assert.deepEqual(await b.evaluate(async()=>{
    const before=calls.length, row=await send(4,prior); await fails(()=>send(4,prior),/CHANGED/);
    return [calls.length-before,row.outcome,row.token!==prior.token,row.version>prior.version];
  }),[1,'submitted',true,true]);
  pass('pending lease, stale observation, cross-tab replay grant isolation and single-use version CAS');
  assert.deepEqual(await a.evaluate(async()=>{
    const before=calls.length, orig=IDBObjectStore.prototype.put;
    try {
      await fails(()=>send(5,undefined,{async call(...args){
        const ack=await rpc.call(...args);
        IDBObjectStore.prototype.put=function(...args){
          if(this.name==='records') throw new DOMException('Full','QuotaExceededError');
          return orig.apply(this,args);
        };
        return ack;
      }}),/JOURNAL_UPDATE/);
    } finally { IDBObjectStore.prototype.put=orig; }
    await send(6,undefined,{async call(...args){await rpc.call(...args); throw Error('timeout');}});
    return calls.slice(before);
  }),Array.from({length:2},()=>['submitTransaction',false,30000]));
  await a.evaluate(()=>{
    // Crash after the matching RPC reply, with the outcome write queued but
    // uncommitted. Keep the real transaction open until CDP kills the renderer.
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args){
      const req=put.call(this,value,...args);
      if(this.name==='records' && value.outcome==='submitted') {
        const hold=()=>{this.get(value.outpoint).onsuccess=hold;};
        hold(); window.received=true;
      }
      return req;
    };
    void send(7);
  });
  await a.waitForFunction(()=>window.received);
  const cdp=await ctx.newCDPSession(a), crashed=a.waitForEvent('crash',{timeout:10000});
  void cdp.send('Page.crash').catch(()=>{}); await crashed; await a.close();
  a=await tab(ctx);
  assert.deepEqual(await a.evaluate(async()=>{
    const outcomes=await Promise.all([5,6,7].map(async n=>(await j.byId(hash(n))).outcome));
    await fails(()=>observe(7,{pending:false}),/JOURNAL_BUSY/);
    const now=Date.now; Date.now=()=>now()+46000;
    try { await observe(7,{pending:false}); } finally { Date.now=now; }
    return [outcomes,calls.length];
  }),[['unknown','unknown','unknown'],0]);
  pass('post-ack quota fault, timeout and renderer crash during uncommitted success update, reopen and lease expiry',{automaticWrites:0,clockAdvanceMs:46000});
  await a.evaluate(()=>{
    window.late=send(8,undefined,{async call(...args){const reply=await rpc.call(...args); await new Promise(r=>window.release=r); return reply;}}).then(()=>'',e=>e.message);
  });
  await a.waitForFunction(()=>!!window.release);
  await b.evaluate(async()=>{
    const now=Date.now; Date.now=()=>now()+46000;
    try { await observe(8,{pending:false}); await send(8,await j.byId(hash(8)),{call(){throw Error('timeout');}}); }
    finally {Date.now=now;}
  });
  assert.equal(await a.evaluate(()=>{release(); return late;}),'JOURNAL_UPDATE');
  assert.equal(await b.evaluate(async()=>(await j.byId(hash(8))).outcome),'unknown');
  pass('late success cannot overwrite a newer attempt after simulated lease expiry');
  await ctx.close();
  const bulk=await context(), p=await tab(bulk);
  const metrics=await p.evaluate(async()=>{
    const time=performance.now(), stamp='2026-04-03T00:00:00.000Z';
    for(let first=1;first<=10000;first+=500) {
      await j.merge(api.journalFile(Array.from({length:500},(_,offset)=>{
        const n=first+offset;
        return {txid:hash(n),outpoint:op(n).transactionId+':7',fingerprint:hash(50),cursor:hash(51),attemptedAt:stamp,
          updatedAt:stamp,outcome:'submitted',status:'accepted',accepting:hash(52),archived:false};
      })));
    }
    const imported=performance.now(), ids=new Set(); let after=null,pages=0;
    do {
      const {records,next,total}=await j.page(after,100);
      if(total!==10000||records.length!==100) throw Error('page');
      records.forEach(row=>ids.add(row.txid)); after=next; pages++;
    } while(after);
    const paged=performance.now(); await send(10001);
    const end=performance.now();
    return {unique:ids.size,pages,writes:calls.length,importMs:Math.round(imported-time),pageMs:Math.round(paged-imported),submitMs:Math.round(end-paged)};
  });
  assert.equal(metrics.unique,10000); assert.equal(metrics.pages,100); assert.equal(metrics.writes,1);
  pass('10,000 imports, keyset pagination, new payment',metrics);
  assert.deepEqual(await p.evaluate(async()=>{
    const hit={txid:hash(10001),accepting:hash(52),confirmations:api.archiveDepth,tx:{inputs:[{previousOutpoint:op(10001)}]}};
    await observe(10001,{hit}); const archived=(await j.byPoint(op(10001))).archived;
    await fails(()=>j.submit(rpc,fresh(10001,hash(50000)),hash(900),undefined,()=>{}),/CONFLICT/);
    const first=(await j.page()).records[0]; await observe(10001,null);
    const row=await j.byId(hit.txid); return [archived,first.archived,row.archived,row.status,calls.length];
  }),[true,false,false,'unavailable',1]);
  pass('Full spend archive, active-first ordering, conflict retained, reactivation');
  const copy=await context(), dest=await tab(copy); let after=null, batch, part=0;
  do {
    const {file,next}=await p.evaluate(after=>j.volume(after),after); after=next;
    assert.equal(file.parts,21); assert.equal(file.part,++part); batch??=file.batch; assert.equal(file.batch,batch);
    const text=JSON.stringify(file); assert.doesNotMatch(text,/synthetic|signatureScript|token|version|generation/);
    await dest.evaluate(async text=>{
      const file=api.readPublic(text); await j.merge(file); await j.merge(file);
    },text);
  } while(after);
  assert.equal(part,21);
  assert.deepEqual(await dest.evaluate(async()=>{
    const {file}=await j.volume(null,2), [r,s]=file.records;
    const fresh={...r,txid:hash(70000),outpoint:hash(70001)+':1'};
    for(const patch of [{network:'other'},{count:1},{parts:0},{part:file.parts+1},{parts:'2'},{records:[r,r]},{records:[r,{...s,password:'bad'}]},
      {records:[fresh,{...s,fingerprint:hash(70000)}]},{records:[fresh,{...s,outpoint:hash(80000)+':0'}]}]) {
      await fails(()=>j.merge({...file,...patch}),/JOURNAL|CONFLICT/);
    }
    return [(await j.page()).total,!!await j.byId(fresh.txid),(await j.byId(hash(10001))).status];
  }),[10001,false,'unavailable']);
  pass('independent DB volume round-trip, duplicate merge, hostile data and atomic conflict rejection',{parts:part,records:10001});
  assert.deepEqual(await dest.evaluate(async()=>{
    const [r]=(await j.volume(null,1)).file.records;
    const file=api.journalFile([70001,70002].map(n=>({...r,txid:hash(n),outpoint:op(n).transactionId+':7'})));
    const orig=IDBObjectStore.prototype.put; let puts=0;
    IDBObjectStore.prototype.put=function(...args){
      if(this.name==='records' && ++puts===2) throw new DOMException('Full','QuotaExceededError');
      return orig.apply(this,args);
    };
    try { await fails(()=>j.merge(file),/JOURNAL_QUOTA/); }
    finally { IDBObjectStore.prototype.put=orig; }
    return [puts,(await j.page()).total,!!await j.byId(file.records[0].txid)];
  }),[2,10001,false]);
  pass('volume quota failure on second put rolls back first put');
  assert.deepEqual(await dest.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('slh-pay-v2-journal-testnet-10');
      req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
    });
    const tx=db.transaction('records','readwrite'), store=tx.objectStore('records');
    const req=store.get(op(10001).transactionId+':7');
    req.onsuccess=()=>store.put({...req.result,fingerprint:'corrupt'});
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve; tx.onabort=()=>reject(tx.error);});
    db.close();
    await fails(()=>j.byId(hash(10001)),/JOURNAL_STORAGE/);
    await fails(()=>send(10001),/JOURNAL_STORAGE/);
    return [j.persistent,calls.length];
  }),[true,0]);
  pass('corrupt record stops submission without automatic session fallback',{writes:0});
  assert.equal(blocked,0); report.externalRequests=blocked; report.status='PASS';
} catch(error) {
  report.status='FAIL'; report.failure=error.stack; process.exitCode=1;
} finally { await browser.close(); console.log(JSON.stringify(report,null,2)); }
