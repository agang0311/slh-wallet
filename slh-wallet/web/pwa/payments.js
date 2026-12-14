import {network,prefix} from '../domain.js';
import {t,label as chainLabel} from './i18n.js';
import {mainnet} from '../profile.js';
import {spkToAddress} from '../../../base/src/address.js';
import {check} from '../../../base/src/bytes.js';
import {jsonText} from '../../../base/src/json.js';
import {plan,exportSigned} from '../payment.js';
import {verifySignedWithPrevout,identify} from '../inspect.js';
import {readPublic} from '../public-json.js';
import {funds,point,money,node} from './funds.js';
import {openJournal,fingerprint} from '../journal.js';
import {walletHistory} from './history.js';
import {android,pickFile} from './device.js';
import {request} from './connection.js';
import {$,text,show,note,page,openJSON,save} from './ui.js';

const validId=s=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
const resultName={submitted:'',unknown:t('Broadcast status unknown. Do not pay again.','广播结果未知，请勿重付。'),
  rejected:t('Submission rejected. Check the on-chain status first.','本次提交被拒绝，请先核对链上状态。')};
const reviewTime=120000;

export function payments({on,run,active,home,watch,authenticate,hasKey}) {
  let current=null,expiry;
  const call=(data,signal)=>request(node(),['status','fee','history'].includes(data.action)?data:{...data,watch:watch()},signal);
  const balance=funds({watch,on,run,call,active});
  const interrupted=new Map(),journals=new Map();
  const submittedHere=new Set();
  const unresolved=()=>interrupted.get(watch()?.pk);
  const history=walletHistory({on,run,active,watch,records,call,unresolved,accepted(txid){
    if (interrupted.get(watch().pk)===txid) interrupted.delete(watch().pk);
    if (submittedHere.delete(txid)) balance.afterAcceptance();
  }});
  async function records(legacy=false) {
    const owner=watch(),key=legacy?'':owner.pk;
    if (!journals.has(key)) {
      const db=await openJournal(false,key);
      if (watch()!==owner) { db.close(); throw new Error('LOCKED'); }
      check(db.persistent,'JOURNAL_STORAGE');
      if (journals.has(key)) db.close(); else journals.set(key,db);
    }
    return journals.get(key);
  }
  async function priorAttempts(row) {
    // Version 01 had no owner field. Preserve its safety warnings without
    // attributing old payments to the wallet currently open.
    const own=await records();
    if (mainnet) return own.warnings(row);
    const old=await records(true);
    return [await own.warnings(row),await old.warnings(row)].filter(Boolean).join('\n');
  }
  function cancelReview() {
    current=null; clearTimeout(expiry); $('summary').replaceChildren();
    text('warning',''); $('signPassword').value='';
  }
  function reset() {
    history.reset(); submittedHere.clear(); cancelReview(); balance.reset();
    for (const db of journals.values()) db.close();
    journals.clear();
  }
  async function verifyInput(expected,signal) {
    const coin=await call({action:'input',coin:expected},signal);
    active(signal);
    check(coin && coin.transactionId===expected.transactionId && coin.index===expected.index &&
      coin.amount===expected.amount && coin.spk===expected.spk && coin.isCoinbase===false && coin.covenantId===null,'UTXO');
  }

  // Both views use the ordered outputs of the rebuilt V2 transaction. Never
  // read the destination or the change amount back from the send form.
  function describe(p,wire=null,rate=undefined) {
    const summary=$('summary'); summary.replaceChildren();
    function field(parent,tag,value) {
      const el=document.createElement(tag);
      el.textContent=value; parent.append(el); return el;
    }
    function card(kind,label,amount,address) {
      const box=document.createElement('div'); box.className=`flowCard ${kind}`;
      const line=document.createElement('div'); line.className='line'; box.append(line);
      field(line,'span',label); field(line,'strong',money(amount));
      if (address) field(box,'code',address);
      summary.append(box); return box;
    }
    card('flowInput',t('Input · My wallet','输入 · 我的钱包'),p.total,watch().address);
    const {outputs}=p.tx;
    field(summary,'h2',t(`Where the funds go · ${outputs.length} ${outputs.length===1?'output':'outputs'}`,`资金去向 · ${outputs.length} 个输出`));
    outputs.forEach((output,index)=>{
      const address=spkToAddress({version:0,script:output.spk.slice(4)},prefix);
      card(index===0?'flowPay':'flowChange',index===0?t('Output 0 · Recipient receives','输出 0 · 对方实收'):
        t('Output 1 · Change to my wallet','输出 1 · 找零回自己'),output.amount,address);
    });
    if (outputs.length===1) field(summary,'p',t('No change. The recipient gets the full amount after fees.','本笔无找零，扣除手续费后全部付给对方。'));
    const fee=card('flowFee',t('Network fee','网络手续费'),p.cost);
    if (rate!==undefined) field(fee,'p',rate?
      t(`Standard rate ${rate.text} sompi/g × ${p.mass.orderingMass} g · minimum fee ${money(p.mass.relayFloor)}`,
        `普通费率 ${rate.text} sompi/g × ${p.mass.orderingMass} g，最低 ${money(p.mass.relayFloor)}`):
      t('The node did not provide a fee rate. Using the minimum relay fee for this transaction may mean a longer wait.','节点未提供费率，采用本笔最低转发费，可能需要更长时间。'));
    card('flowTotal',t('Total spent (including fee)','总支出（含手续费）'),p.pay+p.cost);
    const more=document.createElement('details');
    field(more,'summary',t('View input ID, transaction mass, and transaction ID','查看输入编号、交易质量和交易 ID'));
    const list=document.createElement('dl'); more.append(list); summary.append(more);
    const details=[[t('Input UTXO','输入 UTXO'),point(p.tx.inputs[0])],
      [t('Compute / storage / transient mass','计算 / 存储 / 瞬时质量'),`${p.mass.computeMass} / ${p.mass.storageMass} / ${p.mass.transientMass}`],
      [t(`${chainLabel} node`,`${chainLabel} 节点`),node()],[t('Transaction ID','交易 ID'),p.txId]];
    if (wire) details.push(['RPC SHA-256',fingerprint(wire)]);
    for (const [label,value] of details) { field(list,'dt',label); field(list,'dd',value); }
  }
  function startReview(p,intent,signed=null) {
    cancelReview();
    const source=node(),until=Date.now()+reviewTime,end=performance.now()+reviewTime;
    const review={intent,txId:p.txId,digest:p.digest,expires:until,signed,verified:false,
      assertCurrent(){
        const left=until-Date.now();
        check(current===review && source===node() && !document.hidden && left>0 && left<=reviewTime && performance.now()<end,'EXPIRED');
      }};
    current=review;
    expiry=setTimeout(()=>{
      if (current!==review) return;
      if (review.signed) { review.verified=false; show('submit',false); show('retryCheck',true); }
      else home();
      note(t('This review has expired. Review the payment again.','本次审核已过期，请重新核对。'));
    },reviewTime);
    return review;
  }
  function attempt(p,rpc) {
    const {transactionId,index}=p.tx.inputs[0];
    return {network,txid:p.txId,outpoint:{transactionId,index},recipient:p.recipient,
      paymentSompi:String(p.pay),feeSompi:String(p.cost),lastAttemptAt:new Date().toISOString(),
      outcome:'unknown',fingerprint:rpc?fingerprint(rpc):undefined};
  }
  function warnings(message) {
    text('warning',message?t(`Previous payment records found. Check the original transaction first. If you pay again with a different input, both payments could go through.\n${message}`,
      `发现以前的付款记录。请先查询原交易。换输入重付可能让两笔都成功。\n${message}`):'');
    show('warning',!!message);
  }
  on('review',async signal=>{
    const {intent,p,rate}=await balance.reviewIntent(signal);
    active(signal);
    let warning;
    try {
      [warning]=await Promise.all([priorAttempts(attempt(p)),verifyInput(intent.coin,signal)]);
    } catch(e) {
      if (!signal.aborted && ['SPENT','UTXO'].includes(e.message)) balance.refresh(true);
      throw e;
    }
    active(signal);
    startReview(p,intent); page('payment'); describe(p,null,rate); warnings(warning);
    text('reviewTitle',t('Review payment','核对付款')); show('signing',true); show('quickSign',hasKey()); show('broadcast',false);
  },t('Calculating the fee and verifying the payment input…','正在计算手续费并核验付款输入…'));

  // Keep the signed transaction local until the distinct broadcast confirmation.
  async function verify(wire,signal,expected=null) {
    const signed=readPublic(wire),wallet=watch(); identify(signed,wallet);
    const op=signed.inputs[0].previousOutpoint;
    check(validId(op?.transactionId) && typeof op.index==='bigint' && op.index<=0xffffffffn,'SIGNED');
    const coin=await call({action:'input',coin:{transactionId:op.transactionId,index:Number(op.index)}},signal);
    active(signal);
    const {p,rpc}=await verifySignedWithPrevout(signed,coin,wallet);
    check(!expected || (expected.txId===p.txId && expected.digest===p.digest && jsonText(rpc)===wire),'MISMATCH');
    const row=attempt(p,rpc),warning=await priorAttempts(row);
    active(signal);
    if (expected) check(current===expected,'EXPIRED');
    history.reset();
    const review=startReview(p,null,jsonText(rpc));
    Object.assign(review,{row,verified:true});
    page('payment'); describe(p,rpc); warnings(warning); text('reviewTitle',t('Signature verified','签名已核验'));
    show('signing',false); show('broadcast',true); show('retryCheck',false); show('submit',true);
    text('signedHint',t('The input was checked against the node’s data and the full signature was verified. We recommend saving the transaction file first. Anyone with the file can broadcast the transaction. You have two minutes to confirm.',
      '已核对节点输入与完整签名。建议先保存交易文件。持有该文件的人可以广播交易。两分钟内确认有效。'));
    const amount=money(p.pay);
    text('submit',mainnet?t(`Confirm broadcast to ${chainLabel} · ${amount}`,`确认${chainLabel}广播 · ${amount}`):
      t(`Confirm broadcast · ${amount}`,`确认广播 · ${amount}`));
  }
  async function sign(signal,quick) {
    const review=current; review.assertCurrent(); check(review.intent && !review.signed,'EXPIRED');
    const signature=await authenticate(signal,quick,review);
    active(signal); review.assertCurrent();
    const p=plan(watch(),review.intent);
    check(p.digest===review.digest && p.txId===review.txId,'MISMATCH');
    review.signed=jsonText(exportSigned(p,watch(),signature).rpc);
    review.intent=null; clearTimeout(expiry);
    page('payment'); text('reviewTitle',t('Signed · Awaiting verification','已签名，待核验'));
    show('signing',false); show('broadcast',true); show('retryCheck',true); show('submit',false);
    text('signedHint',t('The transaction has not been broadcast. You can save the original signed transaction and verify it again when you reconnect.','尚未广播。可以保存原签名交易，恢复网络后重新核验。'));
    await verify(review.signed,signal,review);
  }
  on('sign',s=>sign(s,false),t('Signing and verifying on this device…','正在本机签名并核验…'));
  on('quickSign',s=>sign(s,true),t('Authenticating and signing on this device…','正在进行系统验证与本机签名…'));
  on('retryCheck',signal=>verify(current.signed,signal,current),t('Verifying again…','正在重新核验…'));
  on('exportSigned',()=>save(`${current.txId}.rpc.json`,current.signed));
  on('reopen',async signal=>{
    if (android) { const wire=await pickFile('signed',signal); active(signal); return verify(wire,signal); }
    $('signedFile').value=''; $('signedFile').click();
  });
  $('signedFile').onchange=()=>{
    if (watch() && $('signedFile').files.length) run(t('Verifying the original signed transaction…','正在核验原签名交易…'),async signal=>{
      const wire=await openJSON($('signedFile'),1048576); active(signal); await verify(wire,signal);
    });
  };

  on('submit',async signal=>{
    const tx=current; tx.assertCurrent(); check(tx.verified && tx.signed,'EXPIRED');
    tx.verified=false; show('submit',false); show('retryCheck',true);
    const db=await records(); active(signal); tx.assertCurrent();
    const row={...tx.row,lastAttemptAt:new Date().toISOString()};
    await db.put(row); active(signal); tx.assertCurrent();
    const owner=watch().pk;
    interrupted.set(owner,row.txid); submittedHere.add(row.txid);
    cancelReview(); balance.submitted(row.outpoint);
    let outcome='unknown';
    try {
      const result=await call({action:'submit',wire:tx.signed,txid:row.txid,expires:tx.expires},signal);
      if (result==='submitted' || result==='rejected') outcome=result;
    } catch { /* A transport failure cannot establish whether the node saw it. */ }
    active(signal);
    let failed=false;
    if (outcome!=='unknown') try { await db.put({...row,outcome}); } catch { failed=true; }
    active(signal); if (outcome!=='unknown') interrupted.delete(owner);
    balance.refresh(true);
    history.receipt({...row,outcome},failed?t('Could not update the broadcast record on this device. Check the transaction status first.','本机广播记录更新失败，请先核对交易状态。'):resultName[outcome]);
  },t('Verifying again and attempting to submit once. If interrupted, check the transaction status first.','正在复核并尝试提交一次。中断后请先查交易状态。'));

  function showHome() { history.reset(); cancelReview(); balance.showHome(); }
  return {showHome,reset,unresolved};
}
