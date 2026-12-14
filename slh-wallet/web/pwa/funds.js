import {check} from '../../../base/src/bytes.js';
import {kasToSompi,sompiToKas} from '../../../base/src/amount.js';
import {readCoins} from '../payment.js';
import {MAX_COINS,MAX_SOMPI,minimumInput,maxShape} from '../policy.js';
import {initScan} from './scan.js';
import {draftFields,pricedPlan} from './pricing.js';
import {nodes,request} from './connection.js';
import {endpoint} from '../endpoints.js';
import {network,networkKey,unit} from '../domain.js';
import {t,label,locale} from './i18n.js';
import {$,text,show,page,note} from './ui.js';

export const node=()=>$('node').value;
export const point=c=>`${c.transactionId}:${c.index}`;
export const money=n=>`${sompiToKas(n)} ${unit}`;
const minimum=minimumInput(maxShape().relayFloor);
const batch=10,freshMs=30000;
const ordinary=c=>!c.isCoinbase && c.covenantId===null;
const cacheKey=w=>`slh-${networkKey}-last-total:${w.pk}`;
export function forgetTotal(w) { try { localStorage.removeItem(cacheKey(w)); } catch {} }
function lastTotal(w) {
  try {
    const row=JSON.parse(localStorage.getItem(cacheKey(w)));
    if (row?.node===node() && Number.isSafeInteger(row.at) && row.at>0 && row.at<=Date.now() &&
        typeof row.amount==='string' && /^\d{1,19}$/.test(row.amount) && BigInt(row.amount)<=MAX_SOMPI) return row;
  } catch {}
  return null;
}
function why(error,stage) {
  const code=error?.message;
  if (code==='LIMIT') return t('Too many outputs to retrieve the full balance.','输出过多，无法获取完整余额');
  if (code==='NODE_UTXO_INDEX_REQUIRED') return t('This node has no UTXO index. Try another node.','节点缺少 UTXO 索引，请换节点');
  if (code==='NODE_UNSYNCED') return t('This node is out of sync. Try another node.','节点未同步，请换节点');
  if (code==='RPC_BUSY') return t('The connection is busy. Refresh again. (RPC_BUSY)','查询连接正忙，请重新刷新（RPC_BUSY）');
  if (code==='CONNECT_FAILED' || code==='NODE_DISCONNECTED') return t('Unable to connect or stay connected to the node. Check your connection or switch nodes.','节点连接失败或已断开，请检查网络或更换节点');
  if (code==='CONNECT_TIMEOUT' || code?.startsWith('RPC_TIMEOUT')) return t('The node timed out. Try again or switch nodes.','节点响应超时，请重试或更换节点');
  if (code==='NODE_NETWORK_MISMATCH' || code==='NODE_DAG_NETWORK_MISMATCH') return t(`Sync stopped because this node is not on ${label}.`,`节点不属于 ${label}，已停止同步`);
  if (code==='NODE_CAPABILITIES') return t('Unable to verify node capabilities. Try another node.','无法确认节点功能，请更换节点');
  if (code==='NODE_UTXO_REJECTED') return t('The node rejected the UTXO request. Try another node.','节点拒绝查询 UTXO，请换节点');
  if (code==='NODE_INFO_REJECTED' || code==='NODE_DAG_REJECTED') return t(`The node rejected the request for network information. (${code})`,`节点拒绝网络信息查询（${code}）`);
  if (code==='RELAY_SECURITY') return t('The browser blocked the node connection. (RELAY_SECURITY)','浏览器限制了节点连接（RELAY_SECURITY）');
  if (code==='RELAY_LOAD' || code==='RELAY_START') return t(`The relay page failed to start (${code}). Reopen the site when online.`,`联网页面未启动（${code}），请联网重新打开网址`);
  if (code==='RELAY_SEND' || code==='RELAY_PROTOCOL') return t(`Unable to communicate with the relay page. (${code})`,`联网页面通信失败（${code}）`);
  const id=/^[A-Z][A-Z0-9_]{1,47}$/.test(code)?code:error instanceof TypeError?'TYPE':'UNKNOWN';
  if (['UTXO','DUPLICATE','OWN','JSON','INTEGER'].includes(code) || id.startsWith('RPC_')) return t(`Node data validation failed (${id})`,`节点数据校验失败（${id}）`);
  return t(`${stage} failed (${id})`,`${stage}失败（${id}）`);
}
function decodeRows(reply,wallet) {
  check(Array.isArray(reply?.rows) && reply.rows.length<=MAX_COINS,'UTXO');
  const utxos=reply.rows.map(row=>{
    check(Number.isInteger(row?.index) && row.index>=0 && row.index<=0xffffffff &&
      typeof row.amount==='string' && typeof row.isCoinbase==='boolean' && Object.hasOwn(row,'covenantId'),'UTXO');
    return {...row,index:BigInt(row.index)};
  });
  return readCoins({...wallet,utxos},wallet);
}

export function funds({watch,on,run,call,active}) {
  let rows=[],eligible=[],byPoint=new Map(),offset=0;
  let at=0,loading=null,error='',staleTimer,total=null;
  let pinned=null,full=false;
  // A submitted input may still be visible on the node for a while.
  const attempted=new Set();
  const allowed=c=>ordinary(c) && !attempted.has(point(c)) && BigInt(c.amount)>=minimum;
  const fresh=()=>at && Date.now()>=at && Date.now()-at<freshMs;
  const picking=()=>!$('picker').hidden;
  const nodeKey=`slh-${networkKey}-node`,customKey=nodeKey+'-custom';
  let custom='';
  function menu(preferred) {
    $('node').replaceChildren();
    for (const url of nodes) $('node').add(new Option(new URL(url).host,url));
    if (custom) {
      const host=new URL(custom).host;
      $('node').add(new Option(t(`Custom · ${host}`,`自定义 · ${host}`),custom));
    }
    if (nodes.includes(preferred) || (custom && preferred===custom)) $('node').value=preferred;
    $('customNode').value=custom; show('removeNode',!!custom);
    nodeInfo();
  }
  function nodeInfo() {
    const host=new URL(node()).host;
    text('nodeLabel',t(`${label} node · ${host}`,`${label} 节点 · ${host}`));
    text('nodeURL',node());
  }
  let preferred;
  try {
    preferred=localStorage.getItem(nodeKey);
    const saved=localStorage.getItem(customKey);
    if (saved && !nodes.includes(saved) && endpoint(saved)===saved) custom=saved;
  } catch {}
  menu(preferred);
  function setPinned(id) {
    if (full) $('pay').value='';
    pinned=id; full=false; $('max').setAttribute('aria-pressed','false');
  }
  function clearDraft() {
    $('qrFile').onchange=null; $('qrFile').value='';
    setPinned(null); $('pay').value=$('to').value=''; text('point',''); text('match','');
  }
  function stop() {
    loading?.abort(); loading=null; clearTimeout(staleTimer);
  }
  function reset(keepAttempts=false) {
    stop(); clearDraft(); if (!keepAttempts) attempted.clear();
    rows=[]; eligible=[]; byPoint.clear();
    offset=at=0; error=''; total=null;
    $('utxos').replaceChildren(); $('homeList').append($('utxoPanel')); $('nodeSettings').open=false;
    for (const id of ['asOf','maximum','utxoMeta','utxoHint','utxoCount','range']) text(id,'');
    text('balance','—'); show('pages',false);
  }
  function status() {
    const cached=total && !at;
    const state=navigator.onLine===false?t('Offline','离线'):loading?t('Syncing','正在同步'):error || (fresh()?t('Synced','已同步'):t('Last synced','上次同步'));
    const when=total?new Date(total.at).toLocaleString(locale):'';
    text('asOf',[state,cached?t('Last known balance','上次余额'):'',when].filter(Boolean).join(' · '));
    text('balance',total?sompiToKas(total.amount):'—');
    const largest=eligible.length?money(eligible[0].amount):'';
    text('maximum',eligible.length?t(`Largest single input ${largest} · before fees`,`最大单个输入 ${largest} · 未扣手续费`):t('Largest single input —','最大单个输入 —'));
    $('refresh').disabled=!!loading; text('refresh',loading?t('Syncing…','同步中…'):t('Refresh','刷新'));
    nodeInfo();
    text('utxoHint',!at?(loading?t('Fetching available outputs…','正在获取可用输出…'):navigator.onLine===false?
      t('UTXOs will load automatically when you go online.','联网后自动获取 UTXO。'):
      t('The full list is unavailable. You can switch nodes below.','暂未取得完整列表，可在下方切换节点。')):
      !rows.length?t('This address has no unspent outputs.','此地址暂无未花费输出。'):navigator.onLine===false || error || !fresh()?
      t('Showing previous results. Go online to verify them before paying.','上次查询结果，付款前需联网核验。'):
      t('Each payment can use only one input. The fee is calculated when you review the payment.','每笔只能使用一个输入，手续费在核对付款时计算。'));
    if (!$('compose').hidden) suggest();
  }
  function display(start=offset) {
    offset=start>=rows.length?0:Math.max(0,start);
    const end=Math.min(rows.length,offset+batch);
    const list=$('utxos'); list.replaceChildren();
    text('utxoCount',at?String(rows.length):'');
    text('utxoMeta',at?t(`${eligible.length} available · highest amount first`,`${eligible.length} 个可选 · 金额从高到低`):'');
    for (const coin of rows.slice(offset,end)) {
      const id=point(coin),amount=BigInt(coin.amount);
      const reason=attempted.has(id)?t('Check status','待核对'):!ordinary(coin)?t('Unsupported','暂不支持'):amount<minimum?t('Too small','过小'):'';
      const item=document.createElement('details'),summary=document.createElement('summary');
      const value=document.createElement('strong'),short=document.createElement('small'),badge=document.createElement('span');
      value.textContent=money(amount); short.textContent=`${coin.transactionId.slice(0,9)}…${coin.transactionId.slice(-7)}:${coin.index}`;
      badge.textContent=reason || t('Available','可选'); badge.className=reason?'limited':'available';
      summary.append(value,short,badge); item.append(summary);
      const op=document.createElement('code'),help=document.createElement('p');
      op.textContent=id;
      help.textContent=attempted.has(id)?t('A broadcast was attempted with this input. Check your transaction history first.','此输入尝试过广播，请先核对收付款记录。'):
        coin.isCoinbase?t('Block reward outputs are not yet supported.','区块奖励输出暂不支持。'):
        coin.covenantId!==null?t('Outputs bound to a covenant are not yet supported.','合约绑定输出暂不支持。'):
        reason?t('This input is too small to use on its own, even at the minimum relay fee.','按最低转发费也无法单独使用。'):
        t('The fee and the amount you can send are calculated when you review the payment.','核对付款时计算手续费和实际可发送金额。');
      item.append(op,help);
      if (!reason) {
        const use=document.createElement('button'); use.textContent=picking()?t('Select this UTXO','选用这个 UTXO'):t('Send using this UTXO','使用这个 UTXO 发送');
        use.onclick=()=>run('',()=>{
          check(byPoint.get(id)===coin && allowed(coin),'SPENT');
          if (!picking()) clearDraft();
          setPinned(id); compose();
        });
        item.append(use);
      }
      list.append(item);
    }
    $('prev').disabled=offset===0; $('next').disabled=end>=rows.length;
    show('pages',rows.length>batch); text('range',`${offset+1}–${end} / ${rows.length}`);
    status();
  }
  function refresh(force=false) {
    const wallet=watch(),source=node();
    if (!wallet || document.hidden || loading || (!force && fresh() && !error)) return;
    if (!total) total=lastTotal(wallet);
    if (navigator.onLine===false) { error=t('Offline. Sync will resume automatically when you reconnect.','离线，联网后自动同步'); status(); return; }
    const task=loading=new AbortController(); error=''; status();
    const valid=()=>loading===task && watch()===wallet && source===node() && !document.hidden;
    const timeout=setTimeout(()=>task.abort(),18000);
    async function read() {
      let stage=t('Node connection','连接节点');
      try {
        const reply=await call({action:'balance'},task.signal);
        if (!valid()) return;
        stage=t('UTXO parsing','解析 UTXO');
        const all=decodeRows(reply,wallet);
        stage=t('Balance calculation','汇总余额');
        const amount=all.reduce((sum,c)=>sum+BigInt(c.amount),0n);
        check(amount<=MAX_SOMPI,'UTXO');
        rows=all.sort((a,b)=>BigInt(a.amount)>BigInt(b.amount)?-1:BigInt(a.amount)<BigInt(b.amount)?1:point(a).localeCompare(point(b)));
        byPoint=new Map(rows.map(c=>[point(c),c])); eligible=rows.filter(allowed);
        at=Date.now(); total={amount:String(amount),at,node:source};
        try { localStorage.setItem(cacheKey(wallet),JSON.stringify(total)); } catch {}
        clearTimeout(staleTimer); staleTimer=setTimeout(status,freshMs+50);
      } catch(e) {
        if (valid()) error=task.signal.aborted?t('Sync timed out. Check your connection or switch nodes.','同步超时，请检查网络或切换节点'):why(e,stage);
      } finally {
        clearTimeout(timeout);
        if (valid()) { loading=null; display(); }
      }
    }
    void read();
  }
  window.addEventListener('online',()=>{
    if (watch() && !document.hidden && (!$('home').hidden || !$('compose').hidden || picking())) refresh(true);
  });
  window.addEventListener('offline',()=>{
    if (watch()) { stop(); error=t('Offline. Sync will resume automatically when you reconnect.','离线，联网后自动同步'); status(); }
  });
  function changed() {
    try {
      if (custom) localStorage.setItem(customKey,custom); else localStorage.removeItem(customKey);
      localStorage.setItem(nodeKey,node());
    } catch { note(t('The browser could not save your node settings. They apply only to this session.','浏览器无法保存节点设置，仅本次有效。')); }
    nodeInfo();
    if (watch()) { reset(true); refresh(true); }
  }
  $('node').onchange=changed;
  on('useNode',async signal=>{
    const url=endpoint($('customNode').value.trim());
    check(await request(url,{action:'probe'},signal)===network && !signal.aborted && !document.hidden,'NETWORK');
    if (!nodes.includes(url)) custom=url;
    menu(url);
    const host=new URL(url).host;
    note(t(`Now using ${host} as the ${label} node.`,`已启用 ${label} 节点 ${host}。`)); changed();
  },t('Checking the node’s network, sync status, and UTXO index…','正在检查节点网络、同步状态和 UTXO 索引…'));
  on('removeNode',()=>{
    const next=node()===custom?nodes[0]:node();
    custom=''; menu(next); changed();
  });
  on('refresh',()=>refresh(true)); on('retryBalance',()=>refresh(true));
  on('prev',()=>{ display(offset-batch); $('utxoPanel').scrollIntoView(); });
  on('next',()=>{ display(offset+batch); $('utxoPanel').scrollIntoView(); });

  function suggest() {
    const manual=pinned && byPoint.get(pinned);
    text('inputMode',pinned?t('Selected UTXO','指定 UTXO'):t('Automatic UTXO selection','自动匹配 UTXO'));
    text('chooseInput',pinned?t('Change','更换'):t('Choose','选择'));
    const offline=navigator.onLine===false;
    show('retryBalance',!!error && !loading && !offline);
    let message='';
    if (offline) message=t('You’re offline. Enter the details now and review them when you reconnect.','离线，可先填写，联网后再核对。');
    else if (!at) message=loading?t('Syncing. You can enter the address and amount now.','正在同步，可以先填地址和金额。'):error || t('Waiting for the balance to sync.','等待同步余额。');
    else if (pinned && (!manual || !allowed(manual))) message=t('The selected input is no longer available. Choose another one.','指定的输入已不可用，请重新选择。');
    else if (!eligible.length) message=t('No inputs available. Check your balance and transaction history.','暂无可选输入。请检查余额与收付款记录。');
    else if (full) message=t(`The fee will come out of the full input of ${money(manual.amount)}. The next step shows how much the recipient will receive.`,`使用整个输入 ${money(manual.amount)}，从中扣费，下一步显示对方实收金额。`);
    else if (!$('pay').value) message=manual?t(`Selected ${money(manual.amount)}`,`已选择 ${money(manual.amount)}`):
      t('When you review the payment, the wallet will select one input that covers the amount and fee.','核对时自动匹配满足金额和手续费的单个输入。');
    else {
      try {
        const pay=kasToSompi($('pay').value);
        message=!pay?t('Enter an amount greater than zero.','请输入正数。'):pay>=BigInt((manual || eligible[0]).amount)?t('Leave enough for the fee or choose “Max”.','请预留手续费，或选择「全部」。'):
          manual?t(`Input ${money(manual.amount)}. Review your change in the next step.`,`输入 ${money(manual.amount)}，下一步核对找零。`):
          t('The wallet will automatically select one suitable input in the next step.','下一步自动选择合适的单个输入。');
      } catch { message=t('Check the amount. Use up to 8 decimal places.','请检查金额，最多 8 位小数。'); }
    }
    text('match',message); text('point',pinned || '');
    $('max').disabled=!at || !(pinned?manual:eligible.length);
    $('review').disabled=offline || !at || !eligible.length || !!(pinned && !manual);
  }
  function compose() {
    $('homeList').append($('utxoPanel')); page('compose'); suggest(); refresh();
  }
  initScan({on,run,watch,active,compose,clearDraft,apply(address) {
    // A new recipient must never inherit Max or a previous payment amount.
    setPinned(pinned); $('pay').value=''; $('to').value=address; suggest();
  }});
  on('send',()=>{ clearDraft(); compose(); });
  on('chooseInput',()=>{ $('pickList').append($('utxoPanel')); page('picker'); display(0); refresh(); });
  on('autoInput',()=>{ setPinned(null); compose(); }); on('closePicker',compose);
  $('pay').oninput=()=>{ full=false; $('max').setAttribute('aria-pressed','false'); suggest(); };
  on('max',()=>{
    const coin=pinned?byPoint.get(pinned):eligible[0]; check(coin && allowed(coin),'COIN');
    $('pay').value=sompiToKas(coin.amount); pinned=point(coin); full=true;
    $('max').setAttribute('aria-pressed','true'); suggest();
  });
  function showHome() {
    clearDraft(); $('homeList').append($('utxoPanel')); display(0); refresh();
  }
  function submitted(op) {
    stop(); attempted.add(point(op)); eligible=rows.filter(allowed);
    forgetTotal(watch()); error=t('Broadcast attempted. Waiting for a balance update.','已尝试广播，余额待更新'); status();
  }
  async function reviewIntent(signal) {
    const wallet=watch(),fields=draftFields($('to').value.trim(),$('pay').value,full);
    check(fields.recipient!==wallet.address,'RECIPIENT');
    const coins=pinned?[byPoint.get(pinned)]:eligible.slice().reverse();
    check(coins[0] && allowed(coins[0]),'SPENT');
    const {rate}=await call({action:'fee'},signal);
    check(!signal.aborted && wallet===watch() && !document.hidden,'LOCKED');
    return pricedPlan(wallet,fields,coins,rate);
  }
  function afterAcceptance() { stop(); refresh(true); }
  return {reset,refresh,showHome,submitted,afterAcceptance,reviewIntent};
}
