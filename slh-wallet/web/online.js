import {bridge,requirePage} from './bridge.js';
import {nodes,withNode,fetchCoins,history,status} from './network.js';
import {identify,inspect} from './inspect.js';
import {check,key} from '../../base/src/bytes.js';
import {jsonText} from '../../base/src/json.js';
import {sompiToKas} from '../../base/src/amount.js';
import {readPublic} from './public-json.js';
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
const attempted = new Map();
let watch, snapshot, draft, raw, approved, busy, fileRun = 0;
const messages = {
  VERSION:'Export watch.json from the V2 offline wallet. V1 addresses differ.',
  SIGNED:'Choose a complete V2 TN10 signed transaction. Check the witness, budget, amounts and change.',
  TEMPLATE:'Unexpected redeem script.', SIGN:'SLH-DSA verification failed. Broadcast blocked.',
  WATCH:'Open a valid V2 watch.json file.', OWN:'Wallet mismatch. Clear the session and check the address.',
  PUBLIC:'The public example wallet is disabled.', UTXO:'Invalid node response or over 1,000 UTXOs. Try another node.',
  SPENT:'Input unavailable. It may be spent, pending or ineligible.',
  NETWORK:'Choose a preset TN10 node.',NODE_NETWORK_MISMATCH:'Wrong network. Request stopped.',NODE_DAG_NETWORK_MISMATCH:'Wrong DAG network. Request stopped.',
  NODE_UNSYNCED:'Node still syncing. Try another node.',NODE_UTXO_INDEX_REQUIRED:'Choose a node with a UTXO index.',
  RECIPIENT:'Use another kaspatest: P2PK or P2SH address.',
  CHANGE:'Choose a larger input or reduce the payment.',FEE:'The fee must be positive and at most 0.25 TKAS.',
  FLOOR:'Fee below the estimated relay minimum.',AMOUNT:'Enter a positive amount with up to 8 decimals.',MASS_LIMIT:'Mass exceeds block limits. Adjust the amount.',
  REST:'History unavailable. Try again later.',FILE:'Select a complete JSON file up to 1 MiB.',
  TXID:'Enter a 64-character hexadecimal transaction ID.',DUPLICATE:'Already attempted to spend this input. Check acceptance before paying again.',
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
    if (busy) return;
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
  $('send').disabled = !approved || !!busy || approved.node !== $('node').value;
}
function invalidate() {
  approved=null; authorize();
  show('approval',false); $('paymentInfo').replaceChildren(); $('paymentInfoDetails').replaceChildren();
  text('send','Confirm broadcast');
  text('verifyNote','Verify the input, payment and signature before broadcasting.');
}
function editDraft() { draft=null; show('draftBox',false); $('draftInfo').replaceChildren(); $('draftInfoDetails').replaceChildren(); }
function renderBalance(data,previous=null) {
  snapshot=data; editDraft(); invalidate(); $('coins').replaceChildren();
  text('balance',data ? sompiToKas(data.balance) : '—');
  text('count',data ? `${data.count} UTXOs · ${data.coins.length} eligible · ${new Date().toLocaleTimeString()}` : 'Refresh to load current UTXOs.');
  for (const c of data?.coins ?? []) $('coins').add(new Option(`${money(c.amount)} · ${c.transactionId.slice(0,8)}…${c.transactionId.slice(-8)}:${c.index}`));
  const sameIndex=previous ? data.coins.findIndex(c=>c.transactionId===previous.transactionId && c.index===previous.index && c.amount===previous.amount && c.spk===previous.spk) : -1;
  if (sameIndex>=0) $('coins').selectedIndex=sameIndex;
  selectCoin(sameIndex>=0); show('snapshot',!!data); show('compose',!raw && !!data?.coins.length);
  if (previous && sameIndex<0) notice('The previous input is unavailable. Choose an input and enter the amount again.');
}
const clearAmount=bindAmount(()=>snapshot?.coins[$('coins').selectedIndex],click,editDraft);
function selectCoin(preserve=false) {
  if (!preserve) clearAmount();
  const c=snapshot?.coins[$('coins').selectedIndex]; text('outpoint',c ? `${c.transactionId}:${c.index}` : '');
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
  show('broadcast',!!signed); show('loadSigned',!signed);
  $('to').value=$('pay').value=''; $('fee').value='0.2';
}
function reset() {
  fileRun++; setWallet(null); $('txid').value=$('file').value='';
  trackId(); $('proof').replaceChildren();
  $('historyList').replaceChildren(); text('state',''); text('attempt',''); text('connection','Disconnected');
  $('help').close(); window.scrollTo(0,0);
}
function loadSigned(data) { setWallet(identify(data,watch),data); }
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
fileAction('importWatch',data=>setWallet(readWatch(data)));
fileAction('importSigned',loadSigned); fileAction('loadSigned',loadSigned);
click('clear',()=>{ modes.forget(); reset(); }); click('guide',()=>$('help').showModal()); click('close',()=>$('help').close());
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
const coinFile = () => ({...watch,utxos:snapshot.coins});
click('snapshot',()=>download('utxos.json',coinFile()));
click('prepare',()=>{
  editDraft();
  draft=plan(watch,{coin:snapshot.coins[$('coins').selectedIndex],recipient:$('to').value.trim(),payment:$('pay').value,fee:$('fee').value,sequence:'0'});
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
    controls.forEach(c=>c.disabled=false); authorize();
  }
}
function query(label,fn) {
  return operation(label,signal=>withNode($('node').value,signal,rpc=>fn(rpc,signal)));
}
click('refresh',()=>{
  const previous=!raw && snapshot ? snapshot.coins[$('coins').selectedIndex] : null;
  editDraft(); invalidate();
  return query('Checking TN10 and loading UTXOs…',async rpc=>renderBalance(await fetchCoins(rpc,watch),previous))
    .catch(error=>{
      if (snapshot) text('count','Refresh failed. Displaying previous results.');
      throw error;
    });
});
const point = p => `${p.tx.inputs[0].transactionId}:${p.tx.inputs[0].index}`;
click('verify',()=>{
  invalidate();
  return query('Checking the input and SLH-DSA signature…',async rpc=>{
    const live=await fetchCoins(rpc,watch); renderBalance(live);
    const result=await inspect(raw,watch,live.coins);
    check(!attempted.has(point(result.p)),'DUPLICATE');
    approved={...result,node:$('node').value}; paymentInfo('paymentInfo',approved.p);
    text('verifyNote','Signature and input verified.'); text('send',`Confirm broadcast · ${money(approved.p.pay)}`); show('approval',true);
    $('approval').scrollIntoView({block:'start'});
  });
});
click('send',async ()=>{
  const prev=approved;
  check(prev && raw && !document.hidden && !$('approval').hidden && prev.node===$('node').value,'CHANGED');
  const id=prev.p.txId, outpoint=point(prev.p);
  check(!attempted.has(outpoint),'DUPLICATE'); invalidate();
  let sent=false;
  try {
    await operation('Rechecking the input and submitting once…',signal=>withNode(prev.node,signal,async rpc=>{
      const cursor=key((await rpc.call('getSink')).sink);
      const live=await fetchCoins(rpc,watch);
      const fresh=await inspect(raw,watch,live.coins);
      check(fresh.p.txId===id && fresh.p.digest===prev.p.digest && jsonText(fresh.rpc)===jsonText(prev.rpc),'CHANGED');
      check(!document.hidden && $('node').value===prev.node,'CHANGED');
      signal.throwIfAborted();
      attempted.set(outpoint,{id,cursor}); sent=true;
      const result=await rpc.call('submitTransaction',{transaction:fresh.rpc,allowOrphan:false},30000);
      check(result?.transactionId===id,'CHANGED');
    },true));
    text('attempt','Node returned the expected transaction ID. Check status for acceptance.');
  } catch(e) {
    if (!sent) throw e;
    text('attempt',e.method==='submitTransaction' ? 'Node returned an error. Check status before paying again.' : 'Submission outcome unknown. Keep the ID and check status. No automatic retries.');
  }
  setWallet(watch); $('txid').value=id; trackId(); show('attempt',true);
  $('tracking').scrollIntoView({block:'start'});
});
function lookup() {
  const id=$('txid').value.trim().toLowerCase();
  check(validId(id),'TXID');
  show('status',false);
  const cursor=[...attempted.values()].find(v=>v.id===id)?.cursor;
  return query('Checking the mempool and selected chain…',async (rpc,signal)=>{
    const {label,hit}=await status(rpc,id,cursor,signal);
    text('state',label);
    const facts=[['Transaction ID',id],['Checked at',new Date().toLocaleString()]];
    if (hit) facts.push(['Accepting block',hit.accepting,explorerLink(explorer.block(hit.accepting),'View block')],['Accepting DAA score',hit.acceptingDaa.toString()],['Blue score difference',hit.confirmations.toString()]);
    fields('proof',facts); show('status',true);
  });
}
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
    reset(); if (data?.watch) setWallet(readWatch(data.watch));
    if (data?.signed) loadSigned(readPublic(data.signed));
  } catch(e) { problem(e); }
  finally { modes.lock(false); }
},()=>{
  if (busy) return;
  fileRun++;
  return {watch:watch && readWatch(watch),draft:draft ? jsonText(draft.tx) : null,
    snapshot:!draft && snapshot && !raw ? jsonText(coinFile()) : null};
});
if (!__SOLO__) click('toCold',modes.change);
window.addEventListener('pagehide',()=>busy?.abort());
