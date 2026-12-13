import {bridge,requirePage} from './bridge.js';
import {signedOutpoint} from './journal.js';
import {journalView,states} from './journal-view.js';
import {nodes,withNode,fetchCoins,history,status} from './network.js';
import {createCoinSync} from './coin-sync.js';
import {identify} from './inspect.js';
import {reviewSigned,selectPrevout} from './prevout.js';
import {check,key,abortIfNeeded} from '../../base/src/bytes.js';
import {mempoolEntry} from '../../base/src/acceptance.js';
import {jsonText} from '../../base/src/json.js';
import {sompiToKas} from '../../base/src/amount.js';
import {readPublic} from './public-json.js';
import {coinList,policyMessages} from './coin-list.js';
import {feeHint,estimateText,DEFAULT_FEE} from './policy.js';
import {bindAmount,changeRows} from './amount-entry.js';
import {readWatch,plan} from './payment.js';
import {TN10,explorerLinks} from '../../base/src/networks.js';

requirePage();
const $=id=>document.getElementById(id);
const text=(id,v)=>{ $(id).textContent=v; };
const show=(id,yes)=>{ $(id).hidden=!yes; };
const money=n=>sompiToKas(n)+' TKAS';
const explorer=explorerLinks(TN10);
const validId=id=>/^[a-f0-9]{64}$/.test(id);
const node=()=>$('node').value;
const field=id=>$(id).value.trim().toLowerCase();
const REVIEW_MS=120000;
// Keep negative evidence for this Hot document, including across node changes
// and wallet resets. A weaker read can never clear a known contradiction.
const disputed=new Set(),knownPayments=new Map();
const pointId=op=>`${op.transactionId}:${op.index}`;
async function checkedInput(op,read) {
  const key=pointId(op);
  try {
    const result=await read();
    if (result.advanced) check(!disputed.has(key),'DISPUTED');
    else disputed.delete(key);
    return result;
  } catch(e) {
    if (['SPENT','UTXO','COIN'].includes(e.message)) disputed.add(key);
    throw e;
  }
}
async function firstAttempt(rpc,result) {
  const id=result.p.txId,known=knownPayments.get(id);
  check(!known,known==='pending'?'PENDING':'ACCEPTED');
  if (result.advanced && await mempoolEntry(rpc,id)) {
    knownPayments.set(id,'pending'); throw new Error('PENDING');
  }
}
let watch,snapshot,draft,raw,approved,busy,expiry,sync,leaving=false,ready=false,fileRun=0,revision=0;
const messages={
  VERSION:'Export watch.json from the V2 offline wallet. V1 addresses differ.',
  SIGNED:'Choose a complete V2 TN10 signed transaction. Check the witness, budget, amounts and change.',
  TEMPLATE:'Unexpected redeem script.', SIGN:'SLH-DSA verification failed. Broadcast blocked.',
  WATCH:'Open a valid V2 watch.json file.', OWN:'Wallet mismatch. Clear the session and check the address.',
  PUBLIC:'The public example wallet is disabled.', UTXO:'Invalid or inconsistent UTXOs. Try another synced, indexed node.',
  SPENT:'Input unavailable. It may be spent, pending or ineligible.', COIN:'Coinbase or covenant-bound inputs are ineligible.',
  PREVOUT:'Could not verify the previous output. Check its accepting block and index, or try another synced node.',
  SELECT_INPUT:'Choose an eligible input before preparing a draft.',
  INDEX:'Enter the exact transaction ID and a nonnegative output index.',
  NETWORK:'Choose a preset TN10 node.',NODE_NETWORK_MISMATCH:'Wrong network. Request stopped.',NODE_DAG_NETWORK_MISMATCH:'Wrong DAG network. Request stopped.',
  NODE_UNSYNCED:'Node still syncing. Try another node.',NODE_UTXO_INDEX_REQUIRED:'UTXO index unavailable. Try another node or check a historical output.',
  RECIPIENT:'Use another kaspatest: P2PK or P2SH address.',
  CHANGE:'Choose a larger input or reduce the payment.',FEE:'The fee must be positive and at most 0.25 TKAS.',
  ...policyMessages,AMOUNT:'Enter a positive amount with up to 8 decimals.',
  REST:'History unavailable. Try again later.',FILE:'Select a complete JSON file up to 1 MiB.',
  TXID:'Enter a 64-character hexadecimal transaction ID.',
  CONFLICT:'Conflict blocked. A different transaction already used this outpoint in the journal. Check the recorded ID.',
  WITNESS_CONFLICT:'Conflict blocked. Same transaction ID but different signed transaction. Reopen the original signed file.',
  PRIOR:'This outpoint already has a broadcast attempt. Check its status and use the original signed file.',
  JOURNAL:'Invalid TN10 journal. Only import your own public broadcast journal.',
  JOURNAL_CONFLICT:'Conflicting or duplicate journal entries. Import blocked. Check your original records.',
  JOURNAL_LIMIT:'Session or volume capacity reached. No records were dropped. Export and reconcile before continuing in a persistent journal.',
  DISPUTED:'A previous check found this input missing, inconsistent or ineligible. Verify it on an indexed node before continuing.',
  CHAIN_READ_CHANGED:'Chain view changed during verification. Check status and start a fresh review.',
  JOURNAL_CHANGED:'Journal changed during export. Discard this incomplete batch and restart the export.',
  JOURNAL_BUSY:'A submission is still being reconciled. Wait at least 45 seconds and check this transaction ID again.',
  JOURNAL_STORAGE:'Journal inaccessible or damaged. Stop and reconcile your backups. No automatic retries.',
  JOURNAL_QUOTA:'Storage quota exhausted. Do not clear unresolved attempts. Export and reconcile your journal.',
  JOURNAL_UPDATE:'Submission may have reached the node. Journal update failed. Check the recorded ID before doing anything else.',
  STATUS:'Status check inconclusive. Wait or try another node before rebroadcasting.',
  PENDING:'This transaction is pending at the node. Do not rebroadcast or pay again.',
  ACCEPTED:'Selected-chain acceptance observed. Rebroadcast blocked. Recheck after a possible reorganization.',
  CHANGED:'Review expired or payment, journal or node changed. Verify again.', COPY:'Select the address and copy it manually.'
};
function notice(message='') { text('notice',message); show('notice',!!message); }
function problem(e) {
  const m=String(e?.message??'');
  notice(Object.hasOwn(messages,m)?messages[m]:m.startsWith('ADDRESS_')?messages.RECIPIENT:
    /NODE|RPC|CONNECT|WEBSOCKET/.test(m)?'Node unavailable. Retry later or switch nodes.':'Check your file and inputs, or try another node.');
}
function click(id,fn) {
  $(id).onclick=async()=>{
    if (!ready || busy || leaving || $(id).disabled) return;
    notice();
    try { await fn(); } catch(e) { problem(e); }
  };
}
function explorerLink(url,label) {
  const link=document.createElement('a');
  link.className='explorer'; link.target='_blank'; link.rel='noopener noreferrer';
  link.referrerPolicy='no-referrer'; link.href=url; link.textContent=`${label} · kaspa.stream ↗`;
  return link;
}
function fields(id,list) {
  $(id).replaceChildren();
  for (const [name,value,link] of list) {
    const dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=name; dd.textContent=value;
    if (link) dd.append(link);
    $(id).append(dt,dd);
  }
}
function paymentInfo(id,p) {
  const [i]=p.tx.inputs;
  fields(id,[['Recipient',p.recipient,explorerLink(explorer.address(p.recipient),'View recipient')],['Payment',money(p.pay)],['Fee',money(p.cost)],
    ['Total spent',money(p.pay+p.cost)],...changeRows(p,watch.address)]);
  fields(id+'Details',[['Input',money(p.total)],['Outputs',String(p.tx.outputs.length)],
    ['Outpoint',`${i.transactionId}:${i.index}`,explorerLink(explorer.transaction(i.transactionId),'View source')],['Sequence',i.sequence],
    ['Estimated mass · compute / storage / transient',`${p.mass.computeMass} / ${p.mass.storageMass} / ${p.mass.transientMass}`],['Local transaction ID',p.txId]]);
}
function download(name,obj) {
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([jsonText(obj)+'\n'],{type:'application/json'}));
  a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function fileAction(id,consume) {
  click(id,()=>{
    const file=$('file'),run=++fileRun; file.value='';
    file.onchange=async()=>{
      const f=file.files[0]; if (!f || busy || run!==fileRun) return;
      try {
        check(f.size && f.size<=1048576,'FILE');
        const data=readPublic(new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()));
        if (run===fileRun && !busy && !leaving) await consume(data);
      } catch(e) { problem(e.message==='JSON' ? new Error('FILE') : e); }
      finally { file.value=''; }
    };
    file.click();
  });
}
async function operation(label,fn) {
  check(!busy && !leaving,'CHANGED');
  const ctrl=busy=new AbortController(); fileRun++; modes.lock(true);
  text('connection',label); notice();
  const controls=[...document.querySelectorAll('button,select,input')];
  controls.forEach(c=>c.disabled=true);
  try { await fn(ctrl.signal); text('connection','Request complete'); }
  catch(e) { text('connection','Request stopped'); throw e; }
  finally {
    ctrl.abort(); busy=null; modes.lock(false);
    controls.forEach(c=>c.disabled=false); list.updatePages(); authorize();
  }
}
function query(label,fn) {
  return operation(label,signal=>withNode(node(),signal,rpc=>fn(rpc,signal)));
}
const log=journalView({$,text,show,notice,fields,download,click,fileAction,operation,raw:()=>raw,changed:()=>{invalidate(); editDraft(); if(snapshot){stopSync(); stale();}}});
const {journal}=log;
const consents=['sessionConsent','replayConsent','advancedConsent'];
function current(a) {
  if (!a) return false;
  const elapsed=Date.now()-a.time;
  return !document.hidden && !leaving && a.node===node() && a.revision===revision && elapsed>=0 && elapsed<REVIEW_MS && performance.now()-a.start<REVIEW_MS;
}
function consented(a) {
  return (journal.persistent || $('sessionConsent').checked) && (!a.replay || $('replayConsent').checked) && (!a.advanced || $('advancedConsent').checked);
}
function authorize() { $('send').disabled=!approved || !!busy || !current(approved) || !consented(approved); }
for (const id of consents) $(id).onchange=authorize;
function invalidate() {
  revision++; approved=null; clearTimeout(expiry);
  for (const id of consents) $(id).checked=false;
  for (const id of ['replayReview','sessionReview','advancedReview','approval']) show(id,false);
  for (const id of ['paymentInfo','paymentInfoDetails','sourceProof']) $(id).replaceChildren();
  text('replayId',''); authorize(); text('send','Confirm broadcast');
  text('verifyNote','Verify the input, payment and signature before broadcasting.');
}
click('cancelReview',invalidate); $('accepting').oninput=invalidate;
function editDraft() {
  draft=null; text('estimate',snapshot?estimateText(snapshot.hint):''); show('draftBox',false);
  $('draftInfo').replaceChildren(); $('draftInfoDetails').replaceChildren();
}
const list=coinList('coins',selectCoin);
const clearAmount=bindAmount(list.selected,click,editDraft);
function selectCoin(preserve=false) {
  if (!preserve) clearAmount();
  const c=list.selected(); text('outpoint',c ? `${c.transactionId}:${c.index}` : '');
  $('sourceExplorer').replaceChildren();
  if (c) $('sourceExplorer').append(explorerLink(explorer.transaction(c.transactionId),'View source'));
}
$('coins').onchange=()=>selectCoin(); $('to').oninput=editDraft;
let balanceRun=0;
async function present(data,previous=null) {
  const run=++balanceRun;
  try {
    const locked=await journal.locks(data.coins);
    if(run===balanceRun) renderBalance(data,previous,locked);
  } catch(e) { if(run===balanceRun) {stale(); throw e;} }
}
click('viewLocked',async()=>{
  await log.render($('lockedId').textContent);
  $('journal').scrollIntoView({block:'start'});
});
function renderBalance(data,previous=null,locked=new Map()) {
  balanceRun++; snapshot=data; editDraft(); invalidate();
  const single=data?.manual, cache=data?.subscribed!==undefined;
  text('balanceTitle',single?'SINGLE OUTPUT · BALANCE UNAVAILABLE':cache?'PROVISIONAL CACHE · TN10':'ADDRESS SNAPSHOT · TN10');
  text('balance',data && !single ? sompiToKas(data.balance) : '—');
  text('count',single?'One historical output only.':data?`${data.count} UTXOs · ${new Date(data.observedAt??Date.now()).toLocaleTimeString()}`:'Refresh to load current UTXOs.');
  show('manualWarning',!!single);
  if (single) text('manualWarning',`TN10 Full record · ${single.observedAt} · ${single.accepting}. ${single.advanced?'Current UTXO availability not verified. This input may already be spent.':'Also observed in the current address list.'}`);
  const free=c=>!locked.has(pointId(c));
  const coins=locked.size?data.coins.filter(free):data?.coins??[];
  const rows=locked.size && !single?data.rows.filter(free):data?.rows;
  show('lockedInputs',!!locked.size);
  text('lockedId',locked.values().next().value??'');
  if(locked.size) {
    const sum=data.coins.reduce((n,c)=>free(c)?n:n+BigInt(c.amount),0n);
    text('lockedTotal',`${locked.size} input(s) excluded from drafting · ${money(sum)} with recorded attempts. Check the journal before paying again. First recorded transaction`);
  }
  const index=previous?coins.findIndex(c=>c.transactionId===previous.transactionId && c.index===previous.index && c.amount===previous.amount && c.spk===previous.spk):-1;
  list.render(single?null:rows??null,coins,Math.max(0,index));
  if (previous && index<0) { $('coins').selectedIndex=-1; notice('The previous input is unavailable. Choose an input and enter the amount again.'); }
  selectCoin(index>=0); show('snapshot',!!data && !single && !cache); show('compose',!raw && !!coins.length);
}
function stopSync() {
  const old=sync; sync=null; balanceRun++; old?.stop(); text('follow','Watch changes'); text('syncState','');
}
function stale(time=snapshot?.observedAt) {
  renderBalance(null);
  text('count',`Full balance unavailable · incomplete or stale${time?' · last cache update '+new Date(time).toLocaleTimeString():''}.`);
}
function setWallet(w,signed=null) {
  stopSync(); watch=w; raw=signed; renderBalance(null);
  for (const id of ['sourceId','sourceIndex','sourceBlock','accepting','to','pay']) $(id).value='';
  $('manual').open=false; $('fee').value=DEFAULT_FEE;
  text('address',w?.address??''); show('account',!!w); show('welcome',!w); show('history',!!w);
  text('copyAddress','Copy address'); $('walletExplorer').replaceChildren();
  if (w) $('walletExplorer').append(explorerLink(explorer.address(w.address),'View wallet'));
  show('broadcast',!!signed); show('loadSigned',!signed); show('manual',!signed); show('follow',!signed); show('priorAttempt',false);
}
function trackId() {
  const id=field('txid'); $('txExplorer').replaceChildren();
  if (validId(id)) $('txExplorer').append(explorerLink(explorer.transaction(id),'View transaction'));
  show('status',false); show('attempt',false); return id;
}
function reset() {
  fileRun++; setWallet(null); $('txid').value=$('file').value=''; trackId(); $('proof').replaceChildren();
  $('historyList').replaceChildren(); text('state',''); text('attempt',''); text('connection','Disconnected');
  $('help').close(); window.scrollTo(0,0);
}
async function loadSigned(data) { signedOutpoint(data); setWallet(identify(data,watch),data); await log.warning(); }
fileAction('importWatch',data=>setWallet(readWatch(data)));
fileAction('importSigned',loadSigned); fileAction('loadSigned',loadSigned);
click('clear',async()=>{ modes.forget(); reset(); await log.render(); notice('Wallet cleared. Journal retained. Back up before closing.'); });
click('guide',()=>$('help').showModal()); click('close',()=>$('help').close());
click('discard',()=>setWallet(watch)); click('watch',()=>download('watch.json',watch));
click('copyAddress',async()=>{
  const address=watch.address;
  try { await navigator.clipboard.writeText(address); }
  catch {
    const range=document.createRange(); range.selectNodeContents($('address'));
    const selection=window.getSelection(); selection.removeAllRanges(); selection.addRange(range); throw new Error('COPY');
  }
  if (watch?.address===address) text('copyAddress','Copied');
});
click('snapshot',()=>download('utxos.json',{...watch,utxos:snapshot.rows}));
click('prepare',async()=>{
  editDraft(); const coin=list.selected(),source=snapshot;
  check(coin,'SELECT_INPUT'); const recorded=await journal.byPoint(coin);
  if(recorded && source===snapshot) { await present(source,coin); throw new Error('PRIOR'); }
  check(coin===list.selected() && source===snapshot && !leaving && !busy,'CHANGED');
  draft=plan(watch,{coin,recipient:$('to').value.trim(),payment:$('pay').value,fee:$('fee').value,sequence:'0'});
  text('estimate',estimateText(snapshot.hint,draft)); paymentInfo('draftInfo',draft); show('draftBox',true);
  $('draftBox').scrollIntoView({block:'nearest'});
});
click('exportDraft',()=>download('unsigned.json',draft.tx));
for (const url of nodes) $('node').add(new Option(new URL(url).hostname,url));
$('node').onchange=()=>{busy?.abort(); stopSync(); renderBalance(null); show('status',false); text('connection','Node changed. Refresh to update.');};
click('refresh',()=>{
  const previous=!raw?list.selected():null;
  stopSync(); editDraft(); invalidate();
  return query('Checking TN10 and loading UTXOs…',async(rpc,signal)=>{
    const data=await fetchCoins(rpc,watch); data.hint=await feeHint(rpc); abortIfNeeded(signal);
    await present(data,previous);
  }).catch(error=>{stale(); throw error;});
});
click('loadOne',()=>{
  const op={transactionId:field('sourceId'),index:field('sourceIndex')};
  check(validId(op.transactionId),'INDEX'); stopSync(); renderBalance(null);
  return query('Checking the original output…',async(rpc,signal)=>{
    const result=await checkedInput(op,()=>selectPrevout(rpc,watch,op,{signal,accepting:field('sourceBlock')})); abortIfNeeded(signal);
    await present({manual:result,coins:[result.coin]}); $('manual').open=false;
  });
});
async function follow() {
  if (sync) { stopSync(); stale(); return; }
  let lastObservation=snapshot?.observedAt;
  const instance=createCoinSync({url:node(),watch,onUpdate:update,onStale(error,exhausted){
    if (sync!==instance) return;
    stale(lastObservation);
    if (exhausted) stopSync();
    text('syncState',exhausted?'Watching stopped. Start again to reconnect.':'Connection interrupted. Awaiting a new snapshot.');
  }});
  function update(data) {
    if (sync!==instance) return;
    lastObservation=data.observedAt;
    present(data,list.selected()).catch(problem);
    text('syncState',data.subscribed?'Read-only feed · Provisional until reconciliation. Notifications may be incomplete.':'Snapshot only · Subscription unavailable. Refresh to reconcile.');
  }
  sync=instance; text('follow','Stop watching'); text('syncState','Subscribing and loading a snapshot…');
  try { update(await instance.start()); }
  catch(e) { if (sync===instance) { stopSync(); stale(); throw e; } }
}
click('follow',follow);
async function observe(rpc,id,signal,prior,anchor=null) {
  let result;
  const known=knownPayments.get(id);
  const accepting=known && known!=='pending'?known:prior?.accepting;
  try {
    result=await status(rpc,id,prior?.imported?anchor:prior?.cursor,signal,accepting); abortIfNeeded(signal);
  } catch(e) { if (prior) await journal.observe(id,null,prior); throw e; }
  if (result?.hit) knownPayments.set(id,result.hit.accepting);
  else if (result?.pending && !knownPayments.has(id)) knownPayments.set(id,'pending');
  const state=await journal.observe(id,result,prior,anchor);
  if (prior) { log.restartBackup(); await log.render(id); }
  return {state,result,changed:prior?.accepting && prior.accepting!==result?.hit?.accepting};
}
async function checkReplay(rpc,id,signal,prior,anchor) {
  show('status',false);
  if (prior.imported) {
    check(validId(anchor),'PREVOUT');
    check(knownPayments.get(id)!=='pending','PENDING');
  }
  const {state}=await observe(rpc,id,signal,prior,anchor);
  check(!knownPayments.has(id) || knownPayments.get(id)==='pending','ACCEPTED');
  check(state!=='accepted','ACCEPTED'); check(state!=='pending','PENDING'); check(state==='unconfirmed','STATUS');
  const row=await journal.byId(id); check(row && row.status==='unconfirmed','CHANGED'); return row;
}
click('verify',()=>{
  invalidate(); const review={node:node(),revision,start:performance.now(),time:Date.now()};
  return query('Checking input evidence and SLH-DSA signature…',async(rpc,signal)=>{
    const op=signedOutpoint(raw),restore=(await journal.byPoint(op))?.imported;
    const result=await checkedInput(op,()=>reviewSigned(rpc,raw,watch,{signal,accepting:field('accepting'),restore}));
    const {previous}=await journal.identify(result), replay=!!previous;
    if (!replay) await firstAttempt(rpc,result);
    const prior=replay?await checkReplay(rpc,result.p.txId,signal,previous,result.anchor):undefined;
    abortIfNeeded(signal); rpc.guardChain(); check(current(review),'CHANGED'); paymentInfo('paymentInfo',result.p);
    approved={...review,...result,replay,prior};
    if (replay) { text('replayId',result.p.txId); show('replayReview',true); }
    show('sessionReview',!journal.persistent); show('advancedReview',result.advanced);
    if (result.advanced) {
      const i=result.p.tx.inputs[0];
      fields('sourceProof',[['Outpoint',`${i.transactionId}:${i.index}`],['Input',money(result.p.total)],['Transaction ID',result.p.txId],
        ['Previous output · TN10 Full',result.accepting],['Observed',result.observedAt],['Address scan',result.reason==='LIMIT'?'Capacity exceeded':'Index unavailable']]);
    }
    text('verifyNote',result.advanced?'Signature verified locally; current UTXO availability not verified':'Signature and input verified. No submission yet in this review.');
    text('send',`Confirm ${result.advanced?'advanced ':''}${replay?'rebroadcast':'broadcast'} · ${money(result.p.pay)}`);
    show('approval',true); $('approval').scrollIntoView({block:'start'});
    expiry=setTimeout(()=>{ invalidate(); notice(messages.CHANGED); },Math.max(0,REVIEW_MS-(performance.now()-review.start)));
  });
});
click('send',async()=>{
  const prev=approved;
  if (!current(prev)) { invalidate(); throw new Error('CHANGED'); }
  check(raw && consented(prev) && !$('approval').hidden,'CHANGED');
  const id=prev.p.txId;
  invalidate(); const confirmation={...prev,revision};
  let attempt;
  try {
    await operation('Rechecking the input and submitting once…',signal=>withNode(prev.node,signal,async rpc=>{
      function guard() { abortIfNeeded(signal); rpc.guardChain(); check(current(confirmation),'CHANGED'); }
      const cursor=key((await rpc.call('getSink')).sink);
      const fresh=await checkedInput(signedOutpoint(raw),()=>reviewSigned(rpc,raw,watch,{signal,accepting:prev.accepting,restore:prev.prior?.imported}));
      check(fresh.anchor===prev.anchor && fresh.advanced===prev.advanced && fresh.accepting===prev.accepting && fresh.reason===prev.reason &&
        fresh.p.txId===id && fresh.p.digest===prev.p.digest && jsonText(fresh.rpc)===jsonText(prev.rpc),'CHANGED');
      if (!prev.replay) await firstAttempt(rpc,fresh);
      const previous=prev.replay?await checkReplay(rpc,id,signal,prev.prior,fresh.anchor):undefined;
      guard(); log.restartBackup();
      attempt=await journal.submit(rpc,fresh,cursor,previous,guard,file=>{guard(); log.save(file); return true;});
    },true));
  } catch(e) {
    if (e.message!=='JOURNAL_UPDATE') {
      text('verifyNote','Not submitted in this review. Recheck status and verify again.');
      await log.render(id); throw e;
    }
  }
  setWallet(watch); $('txid').value=id; trackId();
  text('attempt',attempt?`${states[attempt.outcome]}. Export your journal and check status. No automatic retries.`:messages.JOURNAL_UPDATE);
  show('attempt',true); $('tracking').scrollIntoView({block:'start'}); await log.render(id);
});
function lookup() {
  const id=field('txid'); check(validId(id),'TXID'); show('status',false); invalidate();
  return operation('Checking the mempool and selected chain…',async signal=>{
    const prior=await journal.byId(id); let connected=false;
    try {
      await withNode(node(),signal,async rpc=>{
        connected=true; const {result,state,changed}=await observe(rpc,id,signal,prior); const hit=result?.hit;
        const warning=changed?' Earlier acceptance changed or could not be verified. A reorganization or incomplete data is possible.':'';
        text('state',`${result?.label || states[state]}${warning}`);
        const facts=[['Transaction ID',id],['Checked at',new Date().toLocaleString()]];
        if (hit) facts.push(['Accepting block',hit.accepting,explorerLink(explorer.block(hit.accepting),'View block')],['Accepting DAA score',hit.acceptingDaa.toString()],['Blue score difference',hit.confirmations.toString()]);
        fields('proof',facts); show('status',true);
      });
    } catch(e) {
      if (prior) { if (!connected) await journal.observe(id,null,prior); await log.render(id); }
      throw e;
    }
  });
}
click('checkRecord',()=>{ $('txid').value=log.selected().txid; trackId(); $('tracking').scrollIntoView({block:'start'}); return lookup(); });
$('txid').oninput=trackId; click('lookup',lookup);
click('history',()=>operation('Loading indexed TN10 history…',async signal=>{
  const list=$('historyList'); list.replaceChildren(); const records=await history(watch.address,signal);
  if (!records.length) list.textContent='No indexed records.';
  for (const row of records) {
    const item=document.createElement('button'); item.className='record'; item.textContent=`${row.hint?'Indexed as accepted':'Index acceptance unverified'} · ${row.id}`;
    item.onclick=async()=>{
      if (busy) return; $('txid').value=row.id; trackId(); try { await lookup(); } catch(e) { problem(e); }
    };
    const record=document.createElement('div'); record.className='historyRow';
    record.append(item,explorerLink(explorer.transaction(row.id),'View transaction')); list.append(record);
  }
}));
const modes=bridge('hot',async data=>{
  try {
    reset(); await log.open(data?.journal); ready=true;
    if (data?.watch) setWallet(readWatch(data.watch));
    if (data?.signed) await loadSigned(readPublic(data.signed));
  } catch(e) { problem(e); }
  finally { modes.lock(false); }
},()=>{
  if (!ready || busy || leaving) return;
  const handoff={watch:watch && readWatch(watch),draft:draft?jsonText(draft.tx):null,journal:journal.file()};
  leaving=true; fileRun++; stopSync(); invalidate(); raw=null; return handoff;
});
if (!__SOLO__) click('toCold',modes.change);
let resumeFeed=null;
function suspend() {
  invalidate(); busy?.abort();
  if (sync) resumeFeed={watch,url:node()};
  if (sync || snapshot) { stopSync(); stale(); }
}
function resume() {
  invalidate();
  const prior=resumeFeed; resumeFeed=null;
  if (prior && watch===prior.watch && node()===prior.url && !sync && !busy && !leaving && !raw) follow().catch(problem);
}
window.addEventListener('pagehide',suspend);
window.addEventListener('pageshow',e=>{if(e.persisted && !document.hidden) resume();});
document.addEventListener('visibilitychange',()=>{ if (document.hidden) suspend(); else resume(); });
