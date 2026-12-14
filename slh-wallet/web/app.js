import {bridge,requirePage} from './bridge.js';
import encodeQR from 'qr';
import {check,ascii,unhex} from '../../base/src/bytes.js';
import {sompiToKas} from '../../base/src/amount.js';
import {jsonText} from '../../base/src/json.js';
import {BUDGET,plan,readCoins,readWatch,readDraft,exportSigned,watchOf} from './payment.js';
import {coinList,policyMessages} from './coin-list.js';
import {DEFAULT_FEE,SNAPSHOT_BYTES,classify} from './policy.js';
import {bindAmount,changeRows} from './amount-entry.js';
import {readPublic} from './public-json.js';
import {mnemonic} from './mnemonic.js';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {passwordMin,network,prefix,unit} from './domain.js';
import {mainnet} from './profile.js';
import {readVault,timeoutMs} from './vault-format.js';
import workerSource from 'wallet:worker';

requirePage();
const $=id=>document.getElementById(id);
const text=(id,value)=>{ $(id).textContent=value; };
const visible=(id,on)=>{ $(id).hidden=!on; };
const amount=n=>`${sompiToKas(n)} ${unit}`;
const minutes=()=>Number($('minutes').value);
const messages={
  WORKER:'Cannot start an isolated signer. Open the standalone offline file with a current browser.',
  RANDOM:'Secure randomness unavailable. Use a different browser.', SELF:'Startup check failed. Close this file and do not enter secrets.',
  WORDS:'Enter all 24 recovery words in order.', PUBLIC:'The public example wallet is disabled.', CHECKSUM:'Check the spelling and order of your recovery words.',
  BACKUP:'The words do not match your new backup.', PASS:'The BIP39 passphrases must match and be at most 1,024 characters.',
  PASSWORD:`Use at least ${passwordMin} characters, up to 1,024 UTF-8 bytes. Avoid all-space passwords.`, CONFIRM:'Wallet passwords do not match.',
  DECRYPT:'Wrong password or damaged wallet file. Check both and try again.', FILE:`Choose a valid SLH Wallet encrypted JSON file for ${network}.`,
  VAULT_NETWORK:`This wallet file belongs to a different network. Open a ${network} backup.`,
  TIMEOUT:'Choose an auto-lock interval between 1 and 60 minutes.', LOCKED:'Wallet locked. Unlock with your password to continue.',
  MISMATCH:'This wallet or payment does not match the one under review.', SIGN:'Signature verification failed. Export blocked.',
  CRYPTO:'Local cryptographic operation failed. Check available memory and try a trusted browser.',
  VERSION:'Export a fresh V2 watch.json. Older contracts have a different address.', WATCH:'Choose a matching V2 watch.json file.',
  OWN:'Input or change belongs to a different wallet.', INDEX:'Invalid transaction ID or output index.', DUPLICATE:'Two entries spend the same input. Choose distinct UTXOs.',
  SEQ:'Invalid sequence.', COIN:'Select a non-coinbase input without a covenant.', RECIPIENT:`Use another ${prefix}: P2PK or P2SH address.`,
  SHAPE:'Choose a plain, unsigned one-input draft with one or two outputs and up to 400 CBU.', AMOUNT:'Enter a positive amount with up to 8 decimals.',
  CHANGE:'This input cannot cover the payment and fee.', FEE:`The fee must be positive and at most 0.25 ${unit}.`,
  SIZE:'Choose a wallet or public JSON within the file size limit, or up to 20 drafts.', ...policyMessages,
  JSON:'Invalid file. Check the network and file type.', COPY:'Select the address and copy it manually.'
};
function notify(message='') { text('notice',message); visible('notice',!!message); }
function problem(error) {
  const key=error?.code ?? error?.message ?? '';
  if (key==='CANCELLED') return;
  if (key==='WORDS' && error.position) return notify(`Check word ${error.position}. It is not in the BIP39 English list.`);
  notify(Object.hasOwn(messages,key) ? messages[key] : key.startsWith('ADDRESS_') ? messages.RECIPIENT : 'Could not complete this action. Check your file and browser permissions.');
}
function click(id,fn) { $(id).onclick=async()=>{ notify(); try { await fn(); } catch(error) { problem(error); } }; }
let screen='wait',ready=false,unavailable=false,generation=0,task=null,session=null;
let mode,commitment,account,vault,candidate,loginReturn,intent,payment,output,coins=[],queue=[],batchSize=0;
let idleTimer,idleUntil=0,idleEnd=0,clock;
const sensitive=()=>['keys','login','wait'].includes(screen);
const phraseField=()=>$('phraseVisible').hidden ? $('phrase') : $('phraseVisible');
const wordCount=value=>value.trim() ? value.trim().split(/\s+/u).length : 0;
function count() { text('wordCount',`${wordCount(phraseField().value)} / 24`); }
$('phrase').oninput=$('phraseVisible').oninput=count;
const reveals={showPass:['pass','pass2'],showNew:['newPassword','confirmPassword'],showPassword:['password']};
function reveal(id,on) {
  const label=on?'Hide':'Show';
  $(id).setAttribute('aria-pressed',String(on));
  if (id==='showPhrase') {
    const from=phraseField(),to=$(on?'phraseVisible':'phrase');
    if (from!==to) {
      const {selectionStart,selectionEnd}=from;
      to.value=on ? from.value : from.value.replace(/\n/g,' ');
      from.value=''; from.disabled=from.hidden=true; to.disabled=to.hidden=false;
      $('phraseLabel').htmlFor=to.id; to.setSelectionRange(selectionStart,selectionEnd);
    }
  } else for (const field of reveals[id]) $(field).type=on?'text':'password';
  text(id,label+(id==='showPass'?' passphrases':id==='showNew'?' passwords':''));
}
const toggles=['showPhrase',...Object.keys(reveals)];
for (const id of toggles) click(id,()=>{
  reveal(id,$(id).getAttribute('aria-pressed')!=='true');
  if (id==='showPhrase') phraseField().focus({preventScroll:true});
});
for (const id of ['words','secretBox','password']) {
  for (const event of ['copy','cut','dragstart']) $(id).addEventListener(event,e=>e.preventDefault());
}
if (!mainnet) $('secretBox').addEventListener('paste',()=>notify('Your clipboard or keyboard may keep a copy. Avoid syncing recovery words.'));
function wipe() {
  for (const id of ['phrase','phraseVisible',...Object.values(reveals).flat()]) $(id).value='';
  for (const id of toggles) reveal(id,false);
  $('words').replaceChildren(); $('advanced').open=false; count();
}
function sessionUI() {
  visible('sessionBar',!!account && !sensitive());
  visible('saveVault',!!vault); visible('lockNow',!!session); visible('openLogin',!session && screen==='account');
  text('lockState',session?'Unlocked':vault?'Locked':'Watch only');
  text('openLogin',vault?'Unlock':'Open wallet file');
  text('sign',session && payment ? `Sign ${amount(payment.pay)}` : vault?'Unlock to sign':'Open wallet file');
  if (!session) text('remaining','');
}
function show(name) {
  screen=name;
  for (const id of ['start','keys','account','check','result','wait','login']) visible(id,id===name);
  visible('settings',ready && name!=='wait'); visible('clear',ready && name!=='start');
  visible('guide',!sensitive()); modes.lock(sensitive()); sessionUI(); notify(); window.scrollTo(0,0);
}
function remaining() { return Math.min(idleUntil-Date.now(),idleEnd-performance.now()); }
function terminate() {
  clearInterval(clock); session?.worker.terminate(); session=null;
  sessionUI();
}
function disarm() { clearTimeout(idleTimer); idleUntil=idleEnd=0; }
function lock(message=messages.LOCKED) {
  if (!ready) return;
  task?.cancel(); terminate(); disarm(); wipe(); commitment=candidate=null;
  if (!account) { vault=null; show('start'); }
  else if (screen==='result') { output=null; payment=intent=null; queue=[]; $('receipt').replaceChildren(); renderCoins([]); show('account'); }
  else show(payment?'check':'account');
  notify(message);
}
function reset() {
  if (!ready) return;
  generation++; lock(''); list.render(null,[]); account=vault=mode=loginReturn=intent=payment=output=null; coins=[]; queue=[]; batchSize=0;
  for (const id of ['utxos','details','receipt','technical','address','outpoint','balance','count','origin','loginAddress','send']) $(id).replaceChildren();
  for (const id of ['pay','fee','to','importFile']) $(id).value='';
  $('qr').width=1; $('helpBox').close(); visible('saveNote',false); show('start');
}
function expire() {
  if (session || sensitive() || screen==='result') lock('Auto-locked after inactivity.');
  else disarm();
}
function tick() {
  if (!session) return;
  const seconds=Math.ceil(remaining()/1000);
  if (seconds<=0) { expire(); return; }
  text('remaining',`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`);
}
function arm(ms=timeoutMs(minutes())) {
  disarm(); idleUntil=Date.now()+ms; idleEnd=performance.now()+ms;
  idleTimer=setTimeout(expire,ms);
}
function activity(e) {
  if (!e.isTrusted || !ready || task || document.hidden || screen==='start') return;
  if (idleUntil && remaining()<=0) { expire(); return; }
  arm();
  if (session) { session.worker.postMessage({op:'activity',minutes:minutes()}); tick(); }
}
for (const event of ['keydown','pointerdown','input','change']) document.addEventListener(event,activity,true);
document.addEventListener('visibilitychange',()=>{
  if (!ready) return;
  if (document.hidden && (session || sensitive())) {
    // Keep an already signed export available when mobile browsers open the download UI.
    if (screen==='result') { terminate(); return; }
    lock('Locked when the page went into the background.');
  } else if (!document.hidden && idleUntil && remaining()<=0) expire();
});
window.addEventListener('pagehide',reset);
window.addEventListener('pageshow',e=>{ if(e.persisted) reset(); });
click('lockNow',()=>lock('Wallet locked.')); click('clear',reset); click('stop',()=>lock('Cancelled.'));
click('guide',()=>$('helpBox').showModal()); click('closeHelp',()=>$('helpBox').close());

// An unlock creates a dedicated worker. Only it can service later sign requests.
function dispatch(data) {
  check(!task && (data.op==='sign' ? session && remaining()>0 && data.pk===session.pk : !session),'LOCKED');
  return new Promise((resolve,reject)=>{
    let url,worker,done=false;
    function finish(error,result,until) {
      if (done) return;
      done=true; task=null;
      if(url) URL.revokeObjectURL(url);
      const opening=['unlock','restore','backup'].includes(data.op);
      if (!error && (opening || data.op==='sign')) {
        const left=until-Date.now();
        if (document.hidden || !Number.isSafeInteger(until) || left<=0 || (idleUntil && remaining()<=0)) error='LOCKED';
        else {
          if (opening) {
            session={worker,pk:result.watch.pk};
            arm(Math.min(left,timeoutMs(data.minutes)));
            clock=setInterval(tick,500); tick();
          }
          worker.onmessage=worker.onerror=worker.onmessageerror=()=>{ if(session?.worker===worker) lock(); };
        }
      } else if (!error) worker.terminate();
      if (error) { worker?.terminate(); terminate(); reject(new Error(error)); }
      else resolve(result);
    }
    try {
      if (session) worker=session.worker;
      else {
        url=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
        worker=new Worker(url);
      }
      task={cancel:()=>finish('CANCELLED')};
      worker.onmessage=e=>finish(e.data.expired?'LOCKED':e.data.error,e.data.result,e.data.until);
      worker.onerror=worker.onmessageerror=e=>{ e.preventDefault(); finish('WORKER'); };
      worker.postMessage(data,[data.phrase,data.pass,data.password].filter(Boolean).map(b=>b.buffer));
    } catch { finish('WORKER'); }
  });
}
async function operate(data,progress) {
  const previous=screen;
  check(!document.hidden && !task,'LOCKED');
  wipe(); text('progress',progress); visible('stop',true); show('wait');
  try {
    const result=await dispatch(data);
    if (document.hidden || remaining()<=0) { lock(); throw new Error('CANCELLED'); }
    return result;
  } catch(e) {
    if(e.message!=='CANCELLED') {
      terminate();
      if(previous==='keys' && mode!=='generate') { commitment=null; show('start'); }
      else show(previous);
    }
    throw e;
  }
}
function openKeys(op) {
  generation++; wipe(); mode=op; arm();
  const generate=op==='generate', backup=op==='backup';
  text('keyTitle',generate?'Create wallet':backup?'Check your backup':'Restore wallet');
  text('keyHint',generate?`Generate 24 recovery words for ${network}. You will enter them again to confirm your backup.`:backup?'Enter the words you wrote down. Set a password to protect the wallet file.':`Enter your ${network} backup, including the original BIP39 passphrase if used. Check the address after recovery.`);
  text('keyGo',generate?'Generate 24 words':'Create encrypted wallet');
  visible('secretBox',!generate); visible('paper',false); visible('keyGo',true); show('keys');
}
click('new',()=>openKeys('generate')); click('restore',()=>openKeys('restore'));
click('cancelKey',reset); click('written',()=>openKeys('backup'));
function passwordBytes(value) {
  check(value.trim() && Array.from(value).length>=passwordMin && value.length<=1024 && !/[\uD800-\uDFFF]/u.test(value),'PASSWORD');
  const encoded=ascii(value);
  if (encoded.length>1024) { encoded.fill(0); throw new Error('PASSWORD'); }
  return encoded;
}
function credentials() {
  const phrase=phraseField().value, pass=$('pass').value;
  check(phrase.length<=512 && wordCount(phrase)===24,'WORDS');
  check(pass.length<=1024 && pass===$('pass2').value,'PASS');
  check($('newPassword').value===$('confirmPassword').value,'CONFIRM');
  const normalized=mnemonic(phrase);
  try {
    if(mode==='backup') check(commitment===bytesToHex(sha256(normalized)),'BACKUP');
    return {op:mode,phrase:normalized,pass:ascii(pass),commitment,password:passwordBytes($('newPassword').value),minutes:minutes()};
  } catch(e) { normalized.fill(0); throw e; }
}
click('keyGo',async()=>{
  if(mode==='generate') {
    const result=await operate({op:mode},'Generating recovery words…');
    commitment=result.commitment;
    text('keyTitle','Write down these words'); text('keyHint','Keep them in order. Leaving the page or timing out clears this backup.');
    for (const word of result.list) { const li=document.createElement('li'); li.textContent=word; $('words').append(li); }
    visible('paper',true); visible('keyGo',false); show('keys'); return;
  }
  const result=await operate(credentials(),'Deriving keys and encrypting your wallet…');
  try {
    commitment=null; vault=result.file;
    check(readVault(vault).pk===result.watch.pk,'MISMATCH');
    openAccount(readWatch(result.watch),true); visible('saveNote',true);
  } catch(e) { reset(); throw e; }
});
function save(name,contents) {
  const url=URL.createObjectURL(new Blob([typeof contents==='string'?contents:jsonText(contents),'\n'],{type:'application/json'}));
  const link=document.createElement('a'); link.download=name; link.href=url;
  link.click(); setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function saveVault() {
  check(vault && account && readVault(vault).pk===account.pk,'FILE');
  save(`slh-${account.address.slice(-10)}.wallet.json`,vault); visible('saveNote',false);
  notify('Check that the encrypted wallet file downloaded before closing.');
}
click('saveVault',saveVault); click('firstSave',saveVault);
function drawQR(address) {
  const matrix=encodeQR(address,'raw',{border:4});
  const canvas=$('qr'); canvas.width=canvas.height=matrix.length*6;
  const ctx=canvas.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#09271c'; matrix.forEach((row,y)=>row.forEach((bit,x)=>{ if(bit) ctx.fillRect(x*6,y*6,6,6); }));
}
function openAccount(w,authenticated=false) {
  generation++; wipe(); account=w; mode=null;
  text('address',w.address); drawQR(w.address);
  text('origin',authenticated?'Verified locally. Compare with your backup.':'Watch only. Check against your offline address.');
  text('copy','Copy address'); renderCoins([]); show('account');
}
click('watch',()=>save('watch.json',account));
click('copy',async()=>{
  try { await navigator.clipboard.writeText(account.address); text('copy','Copied'); }
  catch { throw new Error('COPY'); }
});
function login(file) {
  check(!session && !task,'LOCKED');
  const {pk}=readVault(file);
  check(!account || account.pk===pk,'MISMATCH');
  const address=watchOf(unhex(pk,32)).address;
  candidate=file; loginReturn=payment?'check':account?'account':'start';
  wipe(); arm(); text('loginAddress',address); show('login'); $('password').focus();
}
function unlock() { if(vault) login(vault); else chooseWallet(); }
click('openLogin',unlock);
click('cancelLogin',()=>{ generation++; wipe(); candidate=null; show(loginReturn); });
click('loginGo',async()=>{
  const result=await operate({op:'unlock',password:passwordBytes($('password').value),file:candidate,pk:account?.pk,minutes:minutes()},'Unlocking and checking wallet identity…');
  try {
    const w=readWatch(result.watch);
    check((!account || w.pk===account.pk) && readVault(candidate).pk===w.pk,'MISMATCH');
    vault=candidate; candidate=null;
    if (!account) openAccount(w,true);
    else {
      text('origin','Verified locally. Compare with your backup.');
      if (payment) review(intent); else show('account');
    }
  } catch(e) { reset(); throw e; }
});
$('password').onkeydown=e=>{ if(e.key==='Enter' && !e.isComposing && !e.repeat) { e.preventDefault(); $('loginGo').click(); } };
const list=coinList('utxos',selectCoin);
const clearAmount=bindAmount(list.selected,click);
function selectCoin() {
  clearAmount(); const c=list.selected();
  text('outpoint',c?`${c.transactionId}:${c.index}`:'');
}
$('utxos').onchange=selectCoin;
function renderCoins(rows,loaded=false) {
  const totals=classify(rows,20000000n);
  coins=rows.filter(c=>!c.isCoinbase && c.covenantId==null);
  text('balance',loaded?sompiToKas(totals.balance):'—');
  text('count',loaded?`${rows.length} UTXOs · May be out of date`:'Import a snapshot or open a draft.');
  $('to').value=''; $('fee').value=DEFAULT_FEE; list.render(loaded?rows:null,coins); selectCoin(); visible('compose',!!coins.length);
}
function pick(consume,{multiple=false,encrypted=false,snapshot=false}={}) {
  const file=$('importFile'),run=++generation; file.value=''; file.multiple=multiple;
  file.onchange=async()=>{
    try {
      const files=Array.from(file.files); if(!files.length) return;
      check(files.length<=(multiple?20:1),'SIZE');
      const values=[];
      for (const f of files) {
        check(f.size && f.size<=(encrypted?4096:multiple?65536:snapshot?SNAPSHOT_BYTES:1048576),'SIZE');
        const raw=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
        values.push(encrypted?raw:readPublic(raw,{snapshot}));
      }
      // Android can hide the page while the system picker is open. The signer
      // has already locked. Resume only the import, never a signing request.
      if (document.hidden) await new Promise(resolve=>document.addEventListener('visibilitychange',resolve,{once:true}));
      if (run===generation && !document.hidden) consume(multiple?values:values[0]);
    } catch(e) { if(run===generation) problem(e instanceof TypeError || e instanceof SyntaxError?new Error('JSON'):e); }
    finally { file.value=''; }
  };
  file.click();
}
function chooseWallet() { wipe(); pick(login,{encrypted:true}); }
click('open',chooseWallet); click('replaceFile',chooseWallet);
click('observe',()=>pick(data=>openAccount(readWatch(data))));
click('snapshot',()=>pick(data=>renderCoins(readCoins(data,account),true),{snapshot:true}));
click('loadDraft',()=>pick(files=>{
  const drafts=files.map(data=>readDraft(data,account));
  const seen=new Set();
  for (const entry of drafts) {
    const key=`${entry.coin.transactionId}:${entry.coin.index}`;
    check(!seen.has(key),'DUPLICATE'); seen.add(key); plan(account,entry);
  }
  batchSize=drafts.length; queue=drafts.slice(1); review(drafts[0]);
},{multiple:true}));
function rows(id,pairs) {
  $(id).replaceChildren();
  for(const [name,value] of pairs) {
    const dt=document.createElement('dt'),dd=document.createElement('dd');
    dt.textContent=name; dd.textContent=value; $(id).append(dt,dd);
  }
}
function review(values) {
  const p=plan(account,values); generation++; intent={...values,coin:{...values.coin}}; payment=p;
  const [i]=p.tx.inputs;
  text('position',batchSize>1?`PAYMENT ${batchSize-queue.length} OF ${batchSize}`:'REVIEW PAYMENT');
  text('send',sompiToKas(p.pay));
  rows('details',[['Recipient',p.recipient],['Fee',amount(p.cost)],['Total spent',amount(p.pay+p.cost)],...changeRows(p,account.address),['Input',amount(p.total)]]);
  rows('technical',[['Outpoint',`${i.transactionId}:${i.index}`],['Sequence',i.sequence],['Transaction',`SLH V2 · Native v1 · 1 input / ${p.tx.outputs.length} output(s)`],['Compute budget',`${BUDGET} CBU`],['Mass · compute / storage / transient',`${p.mass.computeMass} / ${p.mass.storageMass} / ${p.mass.transientMass}`],['Estimated relay minimum',amount(p.mass.relayFloor)],['Message digest',p.digest],['Local transaction ID',p.txId]]);
  show('check');
}
click('review',()=>{
  batchSize=1; queue=[];
  review({coin:list.selected(),recipient:$('to').value.trim(),payment:$('pay').value,fee:$('fee').value,sequence:'0'});
});
click('draft',()=>save('unsigned.json',payment.tx));
click('back',()=>{ generation++; intent=payment=null; queue=[]; batchSize=0; show('account'); });
click('sign',async()=>{
  check(screen==='check' && payment && !document.hidden && !task,'LOCKED');
  if(!session) { unlock(); return; }
  const {digest,txId}=payment;
  const response=await operate({op:'sign',digest,txId,pk:account.pk,intent},'Signing and verifying locally…');
  try {
    const current=plan(account,intent);
    check(response.digest===current.digest && current.digest===digest && current.txId===txId,'MISMATCH');
    output=exportSigned(current,account,response.signature);
    rows('receipt',[['Recipient',current.recipient],['Payment',amount(current.pay)],['Fee',amount(current.cost)],...changeRows(current,account.address),['Local transaction ID',txId]]);
    text('finish',queue.length?'Review next draft':'Done');
    if (!__SOLO__) visible('toOnline',!queue.length);
    show('result');
  } catch(e) { reset(); throw e; }
});
function outputName(label) { return batchSize>1?`${label}-${payment.txId.slice(0,12)}.json`:`${label}.json`; }
click('vmFile',()=>save(outputName('signed'),output.signed)); click('rpcFile',()=>save(outputName('rpc-transaction'),output.rpc));
click('finish',()=>{
  output=payment=intent=null; $('receipt').replaceChildren();
  if (queue.length) { review(queue.shift()); return; }
  batchSize=0; renderCoins([]); show('account');
});
async function start(data) {
  try {
    wipe(); check(window.Worker,'WORKER');
    const init=await dispatch({op:'init'}); check(init?.checked===true,'SELF');
  } catch(e) {
    visible('wait',false); visible('guide',false); unavailable=['WORKER','RANDOM'].includes(e.message);
    problem(unavailable?e:new Error('SELF')); if(unavailable) modes.lock(false); return;
  }
  ready=true; text('security','Public vector check passed · Offline'); show('start');
  if (data?.watch) {
    try {
      const w=readWatch(data.watch);
      if (data.offline && readVault(data.offline.file).pk===w.pk) {
        timeoutMs(data.offline.minutes); vault=data.offline.file; $('minutes').value=String(data.offline.minutes);
      }
      openAccount(w);
      if(data.draft) review(readDraft(readPublic(data.draft),w));
      else if(data.snapshot) renderCoins(readCoins(readPublic(data.snapshot,{snapshot:true}),w),true);
    } catch(e) { problem(e); }
  }
}
const modes=bridge('cold',start,()=>{
  if(unavailable) return null;
  if(!ready || task || sensitive()) return;
  terminate(); disarm(); generation++; wipe();
  const handoff={watch:account && readWatch(account),signed:screen==='result'?jsonText(output.rpc):null,
    offline:vault && account ? {file:vault,minutes:minutes()} : null};
  vault=candidate=output=account=intent=payment=commitment=null; queue=[];
  return handoff;
});
if (!__SOLO__) { click('toOnline',modes.change); click('toBalance',modes.change); }
