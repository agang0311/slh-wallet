import {bridge,requirePage} from './bridge.js';
import {openJournal,encodeRecords,fingerprint} from './journal.js';
import {nodes,withNode,fetchCoins,status} from './network.js';
import {identify} from './inspect.js';
import {reviewSigned,selectPrevout,signedOutpoint} from './prevout.js';
import {check,abortIfNeeded} from '../../base/src/bytes.js';
import {RpcError} from '../../base/src/rpc.js';
import {mempoolEntry} from '../../base/src/acceptance.js';
import {jsonText} from '../../base/src/json.js';
import {sompiToKas} from '../../base/src/amount.js';
import {readPublic} from './public-json.js';
import {coinList,policyMessages} from './coin-list.js';
import {feeHint,estimateText,DEFAULT_FEE} from './policy.js';
import {bindAmount,changeRows} from './amount-entry.js';
import {readWatch,plan} from './payment.js';
import {chain} from './endpoints.js';
import {unit,prefix} from './domain.js';
import {explorerLinks} from '../../base/src/networks.js';

requirePage();
const $=id=>document.getElementById(id);
const text=(id,value)=>{ $(id).textContent=value; };
const show=(id,yes)=>{ $(id).hidden=!yes; };
const message=(id,value)=>{ text(id,value); show(id,!!value); };
const notice=(value='')=>message('notice',value);
const money=n=>`${sompiToKas(n)} ${unit}`;
const explorer=explorerLinks(chain);
const networkName=chain.networkId==='mainnet'?'Mainnet':'TN10';
const validId=id=>/^[a-f0-9]{64}$/.test(id);
const node=()=>$('node').value;
const field=id=>$(id).value.trim().toLowerCase();
const point=op=>`${op.transactionId}:${op.index}`;
const REVIEW_MS=120000;
let watch,snapshot,draft,raw,approved,busy,expiry,journal,ready=false,fileRun=0,revision=0;
const messages={
  VERSION:'Export watch.json from the V2 offline wallet. V1 addresses differ.',
  SIGNED:`Choose a complete V2 ${networkName} signed transaction. Check the witness, budget, amounts and change.`,
  TEMPLATE:'Unexpected redeem script.', SIGN:'SLH-DSA verification failed. Broadcast blocked.',
  WATCH:'Open a valid V2 watch.json file.', OWN:'Wallet mismatch. Close the wallet and check the address.',
  PUBLIC:'The public example wallet is disabled.', UTXO:'Invalid or inconsistent UTXOs. Try another synced, indexed node.',
  SPENT:'Input unavailable. It may be spent, pending or ineligible.', COIN:'Coinbase or covenant-bound inputs are ineligible.',
  PREVOUT:'Could not verify the previous output. Check the accepting block and index or try another synced node.',
  SELECT_INPUT:'Choose an eligible input before preparing a draft.',INDEX:'Check the transaction ID and output index.',
  NETWORK:`Choose a preset ${networkName} node.`,NODE_NETWORK_MISMATCH:'Wrong network.',NODE_DAG_NETWORK_MISMATCH:'Wrong DAG network.',
  NODE_UNSYNCED:'Node still syncing. Try another node.',NODE_UTXO_INDEX_REQUIRED:'UTXO index unavailable. Try another node or look up a historical output.',
  RECIPIENT:`Use another ${prefix}: P2PK or P2SH address.`,CHANGE:'Choose a larger input or reduce the payment.',
  FEE:`The fee must be positive and at most 0.25 ${unit}.`,...policyMessages,AMOUNT:'Enter a positive amount with up to 8 decimals.',
  FILE:'Choose a complete JSON file up to 1 MiB.',TXID:'Enter a 64-character hexadecimal transaction ID.',
  JOURNAL:`Invalid public ${networkName} records.`,JOURNAL_CONFLICT:'Duplicate transaction IDs in backup.',
  JOURNAL_LIMIT:'Limit of 1,000 records per import or temporary session. Save each page before clearing temporary records.',
  JOURNAL_STORAGE:'Cannot access local records. Check browser storage.',JOURNAL_QUOTA:'Storage full. Submission stopped.',
  DISPUTED:'Earlier input check failed. Verify on an indexed node first.',
  CHAIN_READ_CHANGED:'Chain changed during verification. Check status and verify again.',
  PENDING:'Transaction pending. Check its status before paying again.',
  CHANGED:'Review cancelled, expired or changed. Verify again.', COPY:'Select the address and copy it manually.'
};
function problem(e) {
  const m=String(e?.message??'');
  notice(Object.hasOwn(messages,m)?messages[m]:m.startsWith('ADDRESS_')?messages.RECIPIENT:
    /NODE|RPC|CONNECT|WEBSOCKET/.test(m)?'Node unavailable. Retry later or switch nodes.':'Check the file and inputs or try another node.');
}
function click(id,fn) {
  $(id).onclick=async()=>{
    if (!ready || busy || $(id).disabled) return;
    notice();
    try { await fn(); } catch(e) { problem(e); }
  };
}
function explorerLink(url,label) {
  const a=document.createElement('a');
  a.className='explorer'; a.target='_blank'; a.rel='noopener noreferrer'; a.referrerPolicy='no-referrer';
  a.href=url; a.textContent=`${label} · kaspa.stream ↗`; return a;
}
function fields(id,list) {
  $(id).replaceChildren();
  for (const [name,value] of list) {
    const dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=name; dd.textContent=value; $(id).append(dt,dd);
  }
}
function paymentInfo(id,p,extra=[]) {
  const [i]=p.tx.inputs;
  fields(id,[['Recipient',p.recipient],['Payment',money(p.pay)],['Fee',money(p.cost)],['Total spent',money(p.pay+p.cost)],...changeRows(p,watch.address)]);
  fields(id+'Details',[['Input',money(p.total)],['Outputs',String(p.tx.outputs.length)],['Outpoint',point(i)],['Sequence',i.sequence],
    ['Mass · compute / storage / transient',`${p.mass.computeMass} / ${p.mass.storageMass} / ${p.mass.transientMass}`],['Local transaction ID',p.txId],...extra]);
}
function download(name,data) {
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([data+'\n'],{type:'application/json'}));
  a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function fileAction(id,consume) {
  click(id,()=>{
    invalidate(); const file=$('file'),run=++fileRun; file.value='';
    file.onchange=async()=>{
      const f=file.files[0]; if (!f || busy || run!==fileRun) return;
      try {
        check(f.size && f.size<=1048576,'FILE');
        const data=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
        if (run===fileRun && !busy && ready) await consume(data);
      } catch(e) { problem(e.message==='JSON' ? new Error('FILE') : e); }
      finally { file.value=''; }
    };
    file.click();
  });
}
async function operation(label,fn) {
  check(!busy && ready,'CHANGED');
  const ctrl=busy=new AbortController(); fileRun++; modes.lock(true);
  text('connection',label); notice(); show('stop',true);
  const controls=document.querySelectorAll('button:not(#stop),select,input');
  controls.forEach(c=>c.disabled=true);
  try { await fn(ctrl.signal); text('connection','Request complete'); }
  catch(e) { text('connection','Request stopped'); throw e; }
  finally {
    ctrl.abort(); busy=null; modes.lock(false); show('stop',false);
    controls.forEach(c=>c.disabled=false); list.updatePages(); authorize();
  }
}
const query=(label,fn,write=false)=>operation(label,signal=>withNode(node(),signal,rpc=>fn(rpc,signal),write));
function cancel() { invalidate(); busy?.abort(); }
$('stop').onclick=cancel;
window.addEventListener('pagehide',cancel);
document.addEventListener('visibilitychange',()=>{ if (document.hidden) cancel(); });
function current(a) {
  const elapsed=Date.now()-a.time;
  return ready && !document.hidden && a.node===node() && a.revision===revision && elapsed>=0 && elapsed<REVIEW_MS && performance.now()-a.start<REVIEW_MS;
}
function authorize() {
  $('send').disabled=!!busy || !approved || !current(approved) || (!journal.persistent && !$('sessionConsent').checked) || (approved.advanced && !$('advancedConsent').checked);
}
$('sessionConsent').onchange=$('advancedConsent').onchange=authorize;
function invalidate() {
  revision++; approved=null; clearTimeout(expiry); show('approval',false);
  $('sessionConsent').checked=$('advancedConsent').checked=false;
  authorize(); text('verifyNote','Verify the input, payment and signature before broadcasting.');
}
click('cancelReview',invalidate); $('accepting').oninput=invalidate;
function editDraft() {
  draft=null; text('estimate',snapshot?estimateText(snapshot.hint):''); show('draftBox',false);
}
const list=coinList('coins',selectCoin);
const clearAmount=bindAmount(list.selected,click,editDraft);
function selectCoin() { clearAmount(); text('outpoint',list.selected()?point(list.selected()):''); }
$('coins').onchange=selectCoin; $('to').oninput=editDraft;
function renderBalance(data=null,previous=null) {
  snapshot=data; invalidate(); const single=data?.manual,coins=data?.coins??[];
  text('balanceTitle',single?'SINGLE OUTPUT · BALANCE UNAVAILABLE':`ADDRESS SNAPSHOT · ${networkName.toUpperCase()}`);
  text('balance',data && !single ? sompiToKas(data.balance) : '—');
  text('count',single?'One historical output only.':data?`${data.count} UTXOs · ${new Date().toLocaleTimeString()}`:'Refresh to load current UTXOs.');
  message('manualWarning',single?`${networkName} Full · ${single.accepting}. ${single.advanced?'Current UTXO availability not verified. It may already be spent.':'Also seen in the current address list.'}`:'');
  const index=previous?coins.findIndex(c=>point(c)===point(previous) && c.amount===previous.amount && c.spk===previous.spk):0;
  list.render(data?.rows??null,coins,Math.max(0,index));
  if (index<0) { $('coins').selectedIndex=-1; notice('Previous input unavailable. Check its status before selecting another.'); }
  selectCoin(); show('snapshot',!!data && !single); show('compose',!raw && !!coins.length);
}
function setWallet(w,signed=null) {
  watch=w; raw=signed; renderBalance();
  for (const id of ['sourceId','sourceIndex','sourceBlock','accepting','to','pay']) $(id).value='';
  $('manual').open=false; $('fee').value=DEFAULT_FEE;
  text('address',w?.address??''); show('account',!!w); show('welcome',!w);
  text('copyAddress','Copy address'); $('walletExplorer').replaceChildren();
  if (w) $('walletExplorer').append(explorerLink(explorer.address(w.address),'View wallet'));
  show('broadcast',!!signed); show('loadSigned',!signed); show('manual',!signed);
}
function loadSigned(data) { signedOutpoint(data); setWallet(identify(data,watch),data); }
fileAction('importWatch',s=>setWallet(readWatch(readPublic(s))));
for (const id of ['importSigned','loadSigned']) fileAction(id,s=>loadSigned(readPublic(s)));
click('clear',()=>{ fileRun++; modes.forget(); setWallet(null); track(''); notice('Wallet closed. Broadcast records retained.'); });
click('guide',()=>$('help').showModal()); click('close',()=>$('help').close());
click('discard',()=>setWallet(watch));
click('copyAddress',async()=>{
  const address=watch.address;
  try { await navigator.clipboard.writeText(address); } catch { throw new Error('COPY'); }
  if (watch?.address===address) text('copyAddress','Copied');
});
click('snapshot',()=>download('utxos.json',jsonText({...watch,utxos:snapshot.rows})));
click('prepare',()=>operation('Checking previous attempts…',async signal=>{
  editDraft(); const coin=list.selected(); check(coin,'SELECT_INPUT');
  const p=plan(watch,{coin,recipient:$('to').value.trim(),payment:$('pay').value,fee:$('fee').value,sequence:'0'});
  const warning=await journal.warnings({outpoint:coin,recipient:p.recipient,paymentSompi:String(p.pay)});
  abortIfNeeded(signal); draft=p; message('draftWarning',warning);
  text('estimate',estimateText(snapshot.hint,p)); paymentInfo('draftInfo',p); show('draftBox',true);
  $('draftBox').scrollIntoView({block:'nearest'});
}));
click('exportDraft',()=>download('unsigned.json',jsonText(draft.tx)));
for (const url of nodes) $('node').add(new Option(new URL(url).hostname,url));
$('node').onchange=()=>{cancel(); renderBalance(); show('status',false); text('connection','Node changed. Refresh to update.');};
click('refresh',()=>{
  const previous=list.selected(); renderBalance();
  return query('Loading UTXOs…',async(rpc,signal)=>{
    const data=await fetchCoins(rpc,watch); data.hint=await feeHint(rpc); abortIfNeeded(signal); renderBalance(data,previous);
  }).catch(error=>{text('count','Full balance unavailable.'); throw error;});
});

// A weaker read cannot override an explicit contradiction. A fresh live check can.
const disputed=new Set();
async function checkedInput(op,read) {
  const key=point(op);
  try {
    const result=await read();
    if (result.advanced) check(!disputed.has(key),'DISPUTED'); else disputed.delete(key);
    return result;
  } catch(e) {
    if (['SPENT','UTXO','COIN'].includes(e.message)) disputed.add(key);
    throw e;
  }
}
click('loadOne',()=>{
  const op={transactionId:field('sourceId'),index:field('sourceIndex')};
  check(validId(op.transactionId),'INDEX'); renderBalance();
  return query('Checking historical output…',async(rpc,signal)=>{
    const result=await checkedInput(op,()=>selectPrevout(rpc,watch,op,{signal,accepting:field('sourceBlock')}));
    abortIfNeeded(signal); renderBalance({manual:result,coins:[result.coin]}); $('manual').open=false;
  });
});
async function verify(rpc,signal,accepting) {
  const outpoint=signedOutpoint(raw);
  const result=await checkedInput(outpoint,()=>reviewSigned(rpc,raw,watch,{signal,accepting}));
  const {p}=result;
  const record={network:chain.networkId,txid:p.txId,outpoint,fingerprint:fingerprint(result.rpc),recipient:p.recipient,
    paymentSompi:String(p.pay),feeSompi:String(p.cost),lastAttemptAt:new Date().toISOString(),outcome:'unknown'};
  const warning=await journal.warnings(record);
  if ((result.advanced || warning) && await mempoolEntry(rpc,p.txId)) throw new Error('PENDING');
  abortIfNeeded(signal); rpc.guardChain(); return {...result,record,warning};
}
click('verify',()=>{
  invalidate(); const review={node:node(),revision,start:performance.now(),time:Date.now()};
  return query('Checking input and signature…',async(rpc,signal)=>{
    const result=await verify(rpc,signal,field('accepting'));
    check(current(review),'CHANGED'); approved={...review,...result};
    paymentInfo('paymentInfo',result.p,[['RPC SHA-256',result.record.fingerprint]]);
    message('priorAttempt',result.warning); show('sessionReview',!journal.persistent); show('advancedReview',result.advanced);
    if (result.advanced) fields('sourceProof',[[`${networkName} Full block`,result.accepting],['Observed',result.observedAt],['Address scan',result.reason==='LIMIT'?'Capacity exceeded':'Index unavailable']]);
    text('verifyNote',result.advanced?'Signature verified locally. Current UTXO availability not verified.':`Signature verified. Input seen in a fresh ${networkName} address query.`);
    text('send',`Confirm ${result.advanced?'advanced ':''}broadcast · ${money(result.p.pay)}`);
    show('approval',true); $('approval').scrollIntoView({block:'start'});
    expiry=setTimeout(()=>{ invalidate(); notice(messages.CHANGED); },REVIEW_MS-(performance.now()-review.start));
  });
});
click('saveAttempt',()=>download('attempt.json',encodeRecords([approved.record])));
click('send',async()=>{
  authorize(); const prev=approved; check(!$('send').disabled && !$('approval').hidden,'CHANGED');
  invalidate(); const confirmation={...prev,revision};
  let outcome='unknown',updateFailed=false;
  try {
    await query('Rechecking and submitting once…',async(rpc,signal)=>{
      const fresh=await verify(rpc,signal,prev.accepting),row=fresh.record;
      check(current(confirmation) && fresh.advanced===prev.advanced && fresh.accepting===prev.accepting && fresh.reason===prev.reason &&
        row.txid===prev.record.txid && fresh.p.digest===prev.p.digest && jsonText(fresh.rpc)===jsonText(prev.rpc),'CHANGED');
      await journal.put(row);
      abortIfNeeded(signal); rpc.guardChain(); check(current(confirmation),'CHANGED');
      show('stop',false); text('connection','Submitting once. Check the TXID if interrupted.');
      try {
        const reply=await rpc.call('submitTransaction',{transaction:fresh.rpc,allowOrphan:false},30000);
        if (reply?.transactionId===row.txid) outcome='submitted';
      } catch(e) {
        const reason=typeof e?.rpc==='string' ? e.rpc : e?.rpc?.message;
        const prefix=`Rejected transaction ${row.txid}: `;
        if (e instanceof RpcError && e.method==='submitTransaction' && typeof reason==='string' && reason.startsWith(prefix) && reason.slice(prefix.length).trim()) outcome='rejected';
      }
      if (outcome!=='unknown') try { await journal.put({...row,outcome}); } catch { updateFailed=true; }
    },true);
  } catch(e) {
    text('verifyNote','Not submitted in this review. Check status and verify again.'); throw e;
  }
  setWallet(watch); track(prev.record.txid);
  message('attempt',`${outcome} · ${updateFailed?'Record update failed. ':''}A reply does not prove acceptance. Check status. No automatic retries.`);
  $('tracking').scrollIntoView({block:'start'}); await renderRecords();
});

function track(id) {
  $('txid').value=id; $('txExplorer').replaceChildren();
  if (validId(id)) $('txExplorer').append(explorerLink(explorer.transaction(id),'View transaction'));
  show('status',false); show('attempt',false);
}
function lookup() {
  const id=field('txid'); check(validId(id),'TXID'); track(id); invalidate();
  return query('Checking this transaction…',async(rpc,signal)=>{
    const {label,hit}=await status(rpc,id,signal); abortIfNeeded(signal);
    const facts=[['Transaction ID',id],['Checked at',new Date().toLocaleString()]];
    if (hit) facts.push(['Accepting block',hit.accepting],['Blue score difference',hit.confirmations.toString()]);
    fields('proof',facts); text('state',label); show('status',true);
  });
}
$('txid').oninput=()=>track(field('txid')); click('lookup',lookup);
let page=[],offset=0;
const selected=()=>page[$('journalRows').selectedIndex];
function details() {
  const r=selected();
  fields('journalInfo',r?[['TXID',r.txid],['Outpoint',point(r.outpoint)],['RPC SHA-256',r.fingerprint],['Recipient',r.recipient],
    ['Payment',money(r.paymentSompi)],['Fee',money(r.feeSompi)],['Last attempt',r.lastAttemptAt],['Reported result',r.outcome]]:[]);
}
async function renderRecords(start=0) {
  const rows=await journal.page(start,51); page=rows.slice(0,50); offset=start;
  $('journalRows').replaceChildren(...page.map(r=>new Option(`${r.outcome} · ${r.txid}`,r.txid)));
  text('journalCount',page.length?`${start+1}–${start+page.length}`:'0 recorded');
  show('journalPrev',start>0); show('journalNext',rows.length>50); show('exportJournal',page.length);
  show('clearRecords',!journal.persistent && page.length); show('journalDetails',page.length); details();
}
$('journalRows').onchange=details;
click('journalPrev',()=>renderRecords(offset-50)); click('journalNext',()=>renderRecords(offset+50));
click('checkRecord',()=>{ track(selected().txid); $('tracking').scrollIntoView({block:'start'}); return lookup(); });
click('exportJournal',()=>download(`records-${offset+1}.json`,encodeRecords(page)));
fileAction('importJournal',s=>operation('Importing public records…',async()=>{
  editDraft(); const added=await journal.import(s); await renderRecords(); notice(`${added} added. Existing TXIDs kept. Check status independently.`);
}));
click('clearRecords',async()=>{
  if (!confirm('Save all pages first. Clearing records can hide uncertain payments and cannot cancel them. Clear temporary records?')) return;
  invalidate(); editDraft(); await journal.clear(); await renderRecords();
});
async function openRecords(temporary,backup=null) {
  journal=await openJournal(temporary);
  show('temporary',journal.persistent);
  text('storageMode',journal.persistent?'Persistent records · This browser only':'Temporary records · Lost on reload or close. Save your TXIDs.');
  if (backup) await journal.import(backup);
  await renderRecords();
}
click('temporary',()=>{
  if (!confirm('Use temporary records until reload? Saved records remain on this device but will no longer produce warnings in this tab.')) return;
  invalidate(); editDraft(); return operation('Opening temporary records…',()=>openRecords(true));
});
const modes=bridge('hot',async data=>{
  try {
    await openRecords(!__SOLO__,data?.journal);
    if (data?.watch) setWallet(readWatch(data.watch));
    if (data?.signed) loadSigned(readPublic(data.signed));
  } catch(e) { problem(e); }
  finally { ready=!!journal; modes.lock(false); }
},()=>{
  if (!ready || busy) return;
  const handoff={watch:watch && readWatch(watch),draft:draft?jsonText(draft.tx):null,journal:journal.sessionText()};
  ready=false; fileRun++; invalidate(); raw=null; return handoff;
});
if (!__SOLO__) click('toCold',modes.change);
