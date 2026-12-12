import {bridge,requirePage} from './bridge.js';
import {Journal,signedOutpoint} from './journal.js';
import {nodes,withNode,fetchCoins,history,status} from './network.js';
import {identify,inspect} from './inspect.js';
import {check,key,abortIfNeeded} from '../../base/src/bytes.js';
import {jsonText} from '../../base/src/json.js';
import {sompiToKas} from '../../base/src/amount.js';
import {readPublic} from './public-json.js';
import {coinList,policyMessages} from './coin-list.js';
import {feeHint,estimateText,DEFAULT_FEE} from './policy.js';
import {bindAmount,changeRows} from './amount-entry.js';
import {readWatch,plan} from './payment.js';
import {TN10,explorerLinks} from '../../base/src/networks.js';

requirePage();
const $ = id => document.getElementById(id);
const text = (id,v) => { $(id).textContent = v; };
const show = (id,yes) => { $(id).hidden = !yes; };
const money = n => sompiToKas(n)+' TKAS';
const explorer = explorerLinks(TN10);
const validId = id => /^[a-f0-9]{64}$/.test(id);
function explorerLink(url,label) {
  const link=document.createElement('a');
  link.className='explorer'; link.target='_blank'; link.rel='noopener noreferrer';
  link.referrerPolicy='no-referrer'; link.href=url;
  link.textContent=`${label} · kaspa.stream ↗`;
  return link;
}
function trackId() {
  const id=$('txid').value.trim().toLowerCase();
  $('txExplorer').replaceChildren();
  if (validId(id)) $('txExplorer').append(explorerLink(explorer.transaction(id),'View transaction'));
  show('status',false); show('attempt',false);
  return id;
}
const journal=new Journal();
let watch, snapshot, draft, raw, approved, busy, leaving=false, fileRun = 0;
const states={
  unknown:'Submission outcome unknown', submitted:'Node returned the expected ID · Acceptance unverified',
  rejected:'Node explicitly rejected this attempt', pending:'Pending in the node’s mempool or orphan pool',
  accepted:'Selected-chain acceptance observed · Full record', unconfirmed:'No pool entry or verified acceptance',
  unavailable:'Status uncertain · Check again'
};
const messages = {
  VERSION:'Export watch.json from the V2 offline wallet. V1 addresses differ.',
  SIGNED:'Choose a complete V2 TN10 signed transaction. Check the witness, budget, amounts and change.',
  TEMPLATE:'Unexpected redeem script.', SIGN:'SLH-DSA verification failed. Broadcast blocked.',
  WATCH:'Open a valid V2 watch.json file.', OWN:'Wallet mismatch. Clear the session and check the address.',
  PUBLIC:'The public example wallet is disabled.', UTXO:'Invalid or inconsistent UTXOs. Try another synced, indexed node.',
  SPENT:'Input unavailable. It may be spent, pending or ineligible.',
  NETWORK:'Choose a preset TN10 node.',NODE_NETWORK_MISMATCH:'Wrong network. Request stopped.',NODE_DAG_NETWORK_MISMATCH:'Wrong DAG network. Request stopped.',
  NODE_UNSYNCED:'Node still syncing. Try another node.',NODE_UTXO_INDEX_REQUIRED:'Choose a node with a UTXO index.',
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
  JOURNAL_LIMIT:'Journal limit reached (1,000 inputs). No records were dropped. Export and reconcile before continuing.',
  STATUS:'Status check inconclusive. Wait or try another node before rebroadcasting.',
  PENDING:'This transaction is pending at the node. Do not rebroadcast or pay again.',
  ACCEPTED:'The node currently reports selected-chain acceptance. Rebroadcast blocked. Recheck after a possible reorganization.',
  CHANGED:'Payment, input or node changed. Verify again.', COPY:'Select the address and copy it manually.'
};
function notice(message='') { text('notice',message); show('notice',!!message); }
function problem(e) {
  const m=String(e?.message ?? '');
  notice(Object.hasOwn(messages,m) ? messages[m] : m.startsWith('ADDRESS_') ? messages.RECIPIENT :
    /NODE|RPC|CONNECT|WEBSOCKET/.test(m) ? 'Node unavailable. Retry later or switch nodes.' : 'Check your file and inputs, or try another node.');
}
function click(id,fn) {
  $(id).onclick = async () => {
    if (busy || leaving) return;
    notice();
    try { await fn(); } catch(e) { problem(e); }
  };
}
function fields(id,list) {
  $(id).replaceChildren();
  for (const [name,value,link] of list) {
    const dt=document.createElement('dt'), dd=document.createElement('dd');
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
    ['Estimated mass · compute / storage / transient',`${p.mass.computeMass} / ${p.mass.storageMass} / ${p.mass.transientMass}`],
    ['Local transaction ID',p.txId]]);
}
function download(name,obj) {
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([jsonText(obj)+'\n'],{type:'application/json'}));
  a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function authorize() {
  $('send').disabled = !approved || !!busy || leaving || approved.node !== $('node').value ||
    (approved.replay && !$('replayConsent').checked);
}
$('replayConsent').onchange=authorize;
function invalidate() {
  approved=null; $('replayConsent').checked=false; show('replayReview',false); text('replayId',''); authorize();
  show('approval',false); $('paymentInfo').replaceChildren(); $('paymentInfoDetails').replaceChildren();
  text('send','Confirm broadcast');
  text('verifyNote','Verify the input, payment and signature before broadcasting.');
}
function editDraft() { draft=null; text('estimate',snapshot?estimateText(snapshot.hint):''); show('draftBox',false); $('draftInfo').replaceChildren(); $('draftInfoDetails').replaceChildren(); }
function renderBalance(data,previous=null) {
  snapshot=data; editDraft(); invalidate(); $('coins').replaceChildren();
  text('balance',data ? sompiToKas(data.balance) : '—');
  text('count',data ? `${data.count} UTXOs · ${new Date().toLocaleTimeString()}` : 'Refresh to load current UTXOs.');
  const sameIndex=previous ? data.coins.findIndex(c=>c.transactionId===previous.transactionId && c.index===previous.index && c.amount===previous.amount && c.spk===previous.spk) : -1;
  list.render(data?.rows??null,data?.coins??[],Math.max(0,sameIndex));
  selectCoin(sameIndex>=0); show('snapshot',!!data); show('compose',!raw && !!data?.coins.length);
  if (previous && sameIndex<0) notice('The previous input is unavailable. Choose an input and enter the amount again.');
}
const list=coinList('coins',selectCoin);
const clearAmount=bindAmount(list.selected,click,editDraft);
function selectCoin(preserve=false) {
  if (!preserve) clearAmount();
  const c=list.selected(); text('outpoint',c ? `${c.transactionId}:${c.index}` : '');
  $('sourceExplorer').replaceChildren();
  if (c) $('sourceExplorer').append(explorerLink(explorer.transaction(c.transactionId),'View source'));
}
$('coins').onchange=()=>selectCoin();
$('to').oninput=editDraft;
function setWallet(w,signed=null) {
  watch=w; raw=signed; renderBalance(null);
  text('address',w?.address ?? ''); show('account',!!w); show('welcome',!w); show('history',!!w);
  text('copyAddress','Copy address');
  $('walletExplorer').replaceChildren();
  if (w) $('walletExplorer').append(explorerLink(explorer.address(w.address),'View wallet'));
  show('broadcast',!!signed); show('loadSigned',!signed); priorWarning();
  $('to').value=$('pay').value=''; $('fee').value=DEFAULT_FEE;
}
function reset() {
  fileRun++; setWallet(null); $('txid').value=$('file').value='';
  trackId(); $('proof').replaceChildren();
  $('historyList').replaceChildren(); text('state',''); text('attempt',''); text('connection','Disconnected');
  $('help').close(); window.scrollTo(0,0);
}
function loadSigned(data) { signedOutpoint(data); setWallet(identify(data,watch),data); }
function priorWarning() {
  const row=raw && journal.byPoint(signedOutpoint(raw));
  text('priorAttempt',row ? `Already attempted for this input · ${row.txid}. Conflicting transactions are blocked. Verification and rebroadcast check this ID with the node and may query the indexer.` : '');
  show('priorAttempt',!!row);
}
function selectedRecord() { return journal.byId($('journalRows').value); }
function recordInfo() {
  const row=selectedRecord();
  if (!row) { $('journalInfo').replaceChildren(); return; }
  const list=[['Transaction ID',row.txid],['Outpoint',row.outpoint],['Last attempt',`${row.attemptedAt} · ${states[row.outcome]}`],
    ['Last recorded status · Verify independently',`${row.updatedAt} · ${states[row.status]}`]];
  if (row.accepting) list.push([row.status==='accepted' ? 'Recorded accepting block' : 'Earlier acceptance unverified · Possible reorganization or incomplete data',row.accepting]);
  fields('journalInfo',list);
}
$('journalRows').onchange=recordInfo;
function renderJournal(selected=$('journalRows').value) {
  const rows=journal.records().reverse(), select=$('journalRows');
  select.replaceChildren();
  for (const r of rows) select.add(new Option(`${r.txid.slice(0,12)}…${r.txid.slice(-8)} · ${states[r.status]}`,r.txid));
  if (journal.byId(selected)) select.value=selected;
  text('journalCount',`${rows.length} recorded inputs · Includes any imported records. Check current status before acting.`);
  show('journalDetails',!!rows.length); recordInfo(); priorWarning();
}
function fileAction(id,consume) {
  click(id,()=>{
    const file=$('file'), run=++fileRun; file.value='';
    file.onchange=async ()=>{
      const f=file.files[0]; if (!f || busy || run!==fileRun) return;
      try {
        check(f.size && f.size<=1048576,'FILE');
        const data=readPublic(new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()));
        if (run===fileRun && !busy) consume(data);
      } catch(e) { if (run===fileRun) problem(e.message==='JSON' ? new Error('FILE') : e); }
      finally { file.value=''; }
    };
    file.click();
  });
}
fileAction('importJournal',data=>{
  invalidate(); editDraft(); journal.merge(data); renderJournal();
  notice('Journal merged locally. Check current status before acting on any record.');
});
click('exportJournal',()=>download('slh-tn10-journal.json',journal.file()));
fileAction('importWatch',data=>setWallet(readWatch(data)));
fileAction('importSigned',loadSigned); fileAction('loadSigned',loadSigned);
click('clear',()=>{ modes.forget(); reset(); renderJournal(); notice('Wallet cleared. Broadcast records remain in this tab. Export before closing.'); }); click('guide',()=>$('help').showModal()); click('close',()=>$('help').close());
click('discard',()=>setWallet(watch));
click('watch',()=>download('watch.json',watch));
click('copyAddress',async ()=>{
  const address=watch.address;
  try { await navigator.clipboard.writeText(address); }
  catch {
    const range=document.createRange(); range.selectNodeContents($('address'));
    const selection=window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    throw new Error('COPY');
  }
  if (watch?.address===address) text('copyAddress','Copied');
});
const coinFile = () => ({...watch,utxos:snapshot.rows});
click('snapshot',()=>download('utxos.json',coinFile()));
click('prepare',()=>{
  editDraft();
  const coin=list.selected();
  check(!coin || !journal.byPoint(coin),'PRIOR');
  draft=plan(watch,{coin,recipient:$('to').value.trim(),payment:$('pay').value,fee:$('fee').value,sequence:'0'});
  text('estimate',estimateText(snapshot.hint,draft));
  paymentInfo('draftInfo',draft); show('draftBox',true); $('draftBox').scrollIntoView({block:'nearest'});
});
click('exportDraft',()=>download('unsigned.json',draft.tx));
for (const url of nodes) $('node').add(new Option(new URL(url).hostname,url));
$('node').onchange=()=>{renderBalance(null); show('status',false); text('connection','Node changed. Refresh to update.');};
async function operation(label,fn) {
  if (busy) return;
  const ctrl=busy=new AbortController(); fileRun++; modes.lock(true);
  text('connection',label); $('notice').hidden=true;
  const controls=[...document.querySelectorAll('button,select,input')];
  controls.forEach(c=>c.disabled=true);
  try { await fn(ctrl.signal); text('connection','Done · Disconnected'); }
  catch(e) { text('connection','Request failed · Disconnected'); throw e; }
  finally {
    ctrl.abort(); busy=null; modes.lock(false);
    controls.forEach(c=>c.disabled=false); list.updatePages(); authorize();
  }
}
function query(label,fn) {
  return operation(label,signal=>withNode($('node').value,signal,rpc=>fn(rpc,signal)));
}
click('refresh',()=>{
  const previous=!raw && snapshot ? list.selected() : null;
  editDraft(); invalidate();
  return query('Checking TN10 and loading UTXOs…',async rpc=>{
    const data=await fetchCoins(rpc,watch);
    data.hint=await feeHint(rpc);
    renderBalance(data,previous);
  })
    .catch(error=>{
      if (snapshot) text('count','Refresh failed. Displaying previous results.');
      throw error;
    });
});
async function observe(rpc,id,signal) {
  const prior=journal.byId(id);
  try {
    const result=await status(rpc,id,prior?.cursor,signal);
    abortIfNeeded(signal);
    const state=journal.observe(id,result);
    return {state,result,changed:prior?.accepting && prior.accepting!==result?.hit?.accepting};
  } catch(e) {
    journal.observe(id,null);
    throw e;
  } finally { if (prior) renderJournal(id); }
}
async function checkReplay(rpc,id,signal) {
  show('status',false);
  const {state}=await observe(rpc,id,signal);
  check(state!=='accepted','ACCEPTED'); check(state!=='pending','PENDING');
  check(state==='unconfirmed','STATUS');
  return journal.byId(id);
}
click('verify',()=>{
  invalidate();
  const op=signedOutpoint(raw);
  return query('Checking the input and SLH-DSA signature…',async (rpc,signal)=>{
    const live=await fetchCoins(rpc,watch,op);
    const result=await inspect(raw,watch,live.coins);
    const {previous}=journal.identify(result), replay=!!previous;
    if (replay) {
      await checkReplay(rpc,result.p.txId,signal);
      text('replayId',result.p.txId); show('replayReview',true);
    }
    abortIfNeeded(signal); check(!document.hidden,'CHANGED');
    paymentInfo('paymentInfo',result.p);
    approved={...result,node:$('node').value,replay};
    text('verifyNote','Signature and input verified. No submission yet in this review.');
    text('send',`Confirm ${replay?'rebroadcast':'broadcast'} · ${money(result.p.pay)}`); show('approval',true);
    $('approval').scrollIntoView({block:'start'});
  });
});
click('send',async ()=>{
  const prev=approved;
  check(prev && raw && !document.hidden && !$('approval').hidden && prev.node===$('node').value,'CHANGED');
  check(!prev.replay || (!$('replayReview').hidden && $('replayConsent').checked),'CHANGED');
  const id=prev.p.txId, op=signedOutpoint(raw);
  invalidate();
  let attempt;
  try {
    await operation('Rechecking the input and submitting once…',signal=>withNode(prev.node,signal,async rpc=>{
      const cursor=key((await rpc.call('getSink')).sink);
      const previous=prev.replay ? await checkReplay(rpc,id,signal) : undefined;
      check(!!previous===prev.replay,'CHANGED');
      const live=await fetchCoins(rpc,watch,op);
      const fresh=await inspect(raw,watch,live.coins);
      check(fresh.p.txId===id && fresh.p.digest===prev.p.digest && jsonText(fresh.rpc)===jsonText(prev.rpc),'CHANGED');
      check(!document.hidden && $('node').value===prev.node,'CHANGED');
      abortIfNeeded(signal);
      attempt=await journal.submit(rpc,fresh,cursor,previous);
    },true));
  } catch(e) {
    if (!attempt) {
      text('verifyNote','Not submitted in this review. Recheck status and verify again.');
      throw e;
    }
  }
  setWallet(watch); $('txid').value=id; trackId(); renderJournal(id);
  text('attempt',`${states[attempt.outcome]}. Export your journal and check status. No automatic retries.`);
  show('attempt',true);
  $('tracking').scrollIntoView({block:'start'});
});
function lookup() {
  const id=$('txid').value.trim().toLowerCase();
  check(validId(id),'TXID');
  show('status',false); invalidate();
  return query('Checking the mempool and selected chain…',async (rpc,signal)=>{
    const {result,state,changed}=await observe(rpc,id,signal);
    const hit=result?.hit;
    const warning=changed ? ' Earlier acceptance changed or could not be verified. A reorganization or incomplete data is possible.' : '';
    text('state',`${result?.label || states[state]}${warning}`);
    const facts=[['Transaction ID',id],['Checked at',new Date().toLocaleString()]];
    if (hit) facts.push(['Accepting block',hit.accepting,explorerLink(explorer.block(hit.accepting),'View block')],['Accepting DAA score',hit.acceptingDaa.toString()],['Blue score difference',hit.confirmations.toString()]);
    fields('proof',facts); show('status',true);
  }).catch(error=>{
    if (journal.byId(id)) { journal.observe(id,null); renderJournal(id); }
    throw error;
  });
}
click('checkRecord',()=>{
  $('txid').value=selectedRecord().txid; trackId(); $('tracking').scrollIntoView({block:'start'});
  return lookup();
});
$('txid').oninput=trackId;
click('lookup',lookup);
click('history',()=>operation('Loading indexed TN10 history…',async signal=>{
  const list=$('historyList'); list.replaceChildren();
  const records=await history(watch.address,signal);
  if (!records.length) list.textContent='No indexed records.';
  for (const row of records) {
    const item=document.createElement('button'); item.className='record';
    item.textContent=`${row.hint?'Indexed as accepted':'Pending in index'} · ${row.id}`;
    item.onclick=async ()=>{
      if (busy) return;
      $('txid').value=row.id; trackId();
      try { await lookup(); } catch(e) { problem(e); }
    };
    const record=document.createElement('div'); record.className='historyRow';
    record.append(item,explorerLink(explorer.transaction(row.id),'View transaction'));
    list.append(record);
  }
}));
const modes=bridge('hot',data=>{
  try {
    if (data?.journal!=null) journal.merge(data.journal);
    reset(); renderJournal(); if (data?.watch) setWallet(readWatch(data.watch));
    if (data?.signed) loadSigned(readPublic(data.signed));
  } catch(e) { problem(e); }
  finally { modes.lock(false); }
},()=>{
  if (busy || leaving) return;
  const handoff={watch:watch && readWatch(watch),draft:draft ? jsonText(draft.tx) : null,
    snapshot:!draft && snapshot && !raw ? jsonText(coinFile()) : null,journal:journal.file()};
  leaving=true; fileRun++; invalidate(); raw=null;
  return handoff;
});
if (!__SOLO__) click('toCold',modes.change);
window.addEventListener('pagehide',()=>busy?.abort());
