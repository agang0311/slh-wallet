import {check} from '../../../base/src/bytes.js';
import {kasToSompi,sompiToKas} from '../../../base/src/amount.js';
import {readCoins} from '../payment.js';
import {MAX_COINS,MAX_SOMPI,minimumInput,maxShape} from '../policy.js';
import {draftFields,pricedPlan} from './pricing.js';
import {nodes,request} from './connection.js';
import {endpoint} from '../endpoints.js';
import {network,networkKey,label,unit} from '../domain.js';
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
  if (code==='LIMIT') return '输出过多，无法获取完整余额';
  if (code==='NODE_UTXO_INDEX_REQUIRED') return '节点缺少 UTXO 索引，请换节点';
  if (code==='NODE_UNSYNCED') return '节点未同步，请换节点';
  if (code==='RPC_BUSY') return '查询连接正忙，请重新刷新（RPC_BUSY）';
  if (code==='CONNECT_FAILED' || code==='NODE_DISCONNECTED') return '节点连接失败或已断开，请检查网络或更换节点';
  if (code==='CONNECT_TIMEOUT' || code?.startsWith('RPC_TIMEOUT')) return '节点响应超时，请重试或更换节点';
  if (code==='NODE_NETWORK_MISMATCH' || code==='NODE_DAG_NETWORK_MISMATCH') return `节点不属于 ${label}，已停止同步`;
  if (code==='NODE_CAPABILITIES') return '无法确认节点功能，请更换节点';
  if (code==='NODE_UTXO_REJECTED') return '节点拒绝查询 UTXO，请换节点';
  if (code==='NODE_INFO_REJECTED' || code==='NODE_DAG_REJECTED') return `节点拒绝网络信息查询（${code}）`;
  if (code==='RELAY_SECURITY') return '浏览器限制了节点连接（RELAY_SECURITY）';
  if (code==='RELAY_LOAD' || code==='RELAY_START') return `联网页面未启动（${code}），请联网重新打开网址`;
  if (code==='RELAY_SEND' || code==='RELAY_PROTOCOL') return `联网页面通信失败（${code}）`;
  const id=/^[A-Z][A-Z0-9_]{1,47}$/.test(code)?code:error instanceof TypeError?'TYPE':'UNKNOWN';
  if (['UTXO','DUPLICATE','OWN','JSON','INTEGER'].includes(code) || id.startsWith('RPC_')) return `节点数据校验失败（${id}）`;
  return `${stage}失败（${id}）`;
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

export function funds({watch,on,run,call}) {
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
    if (custom) $('node').add(new Option(`自定义 · ${new URL(custom).host}`,custom));
    if (nodes.includes(preferred) || (custom && preferred===custom)) $('node').value=preferred;
    $('customNode').value=custom; show('removeNode',!!custom);
    nodeInfo();
  }
  function nodeInfo() {
    text('nodeLabel',`${label} 节点 · ${new URL(node()).host}`);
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
    const state=navigator.onLine===false?'离线':loading?'正在同步':error || (fresh()?'已同步':'上次同步');
    const when=total?new Date(total.at).toLocaleString():'';
    text('asOf',[state,cached?'上次余额':'',when].filter(Boolean).join(' · '));
    text('balance',total?sompiToKas(total.amount):'—');
    text('maximum',eligible.length?`最大单个输入 ${money(eligible[0].amount)} · 未扣手续费`:'最大单个输入 —');
    $('refresh').disabled=!!loading; text('refresh',loading?'同步中…':'刷新');
    nodeInfo();
    text('utxoHint',!at?(loading?'正在获取可用输出…':navigator.onLine===false?'联网后自动获取 UTXO。':'暂未取得完整列表，可在下方切换节点。'):
      !rows.length?'此地址暂无未花费输出。':navigator.onLine===false || error || !fresh()?'上次查询结果，付款前需联网核验。':
      '每笔只能使用一个输入，手续费在核对付款时计算。');
    if (!$('compose').hidden) suggest();
  }
  function display(start=offset) {
    offset=start>=rows.length?0:Math.max(0,start);
    const end=Math.min(rows.length,offset+batch);
    const list=$('utxos'); list.replaceChildren();
    text('utxoCount',at?String(rows.length):'');
    text('utxoMeta',at?`${eligible.length} 个可选 · 金额从高到低`:'');
    for (const coin of rows.slice(offset,end)) {
      const id=point(coin),amount=BigInt(coin.amount);
      const reason=attempted.has(id)?'待核对':!ordinary(coin)?'暂不支持':amount<minimum?'过小':'';
      const item=document.createElement('details'),summary=document.createElement('summary');
      const value=document.createElement('strong'),short=document.createElement('small'),badge=document.createElement('span');
      value.textContent=money(amount); short.textContent=`${coin.transactionId.slice(0,9)}…${coin.transactionId.slice(-7)}:${coin.index}`;
      badge.textContent=reason || '可选'; badge.className=reason?'limited':'available';
      summary.append(value,short,badge); item.append(summary);
      const op=document.createElement('code'),help=document.createElement('p');
      op.textContent=id;
      help.textContent=attempted.has(id)?'此输入尝试过广播，请先核对收付款记录。':coin.isCoinbase?'区块奖励输出暂不支持。':coin.covenantId!==null?'合约绑定输出暂不支持。':
        reason?'按最低转发费也无法单独使用。':'核对付款时计算手续费和实际可发送金额。';
      item.append(op,help);
      if (!reason) {
        const use=document.createElement('button'); use.textContent=picking()?'选用这个 UTXO':'使用这个 UTXO 发送';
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
    if (navigator.onLine===false) { error='离线，联网后自动同步'; status(); return; }
    const task=loading=new AbortController(); error=''; status();
    const valid=()=>loading===task && watch()===wallet && source===node() && !document.hidden;
    const timeout=setTimeout(()=>task.abort(),18000);
    async function read() {
      let stage='连接节点';
      try {
        const reply=await call({action:'balance'},task.signal);
        if (!valid()) return;
        stage='解析 UTXO';
        const all=decodeRows(reply,wallet);
        stage='汇总余额';
        const amount=all.reduce((sum,c)=>sum+BigInt(c.amount),0n);
        check(amount<=MAX_SOMPI,'UTXO');
        rows=all.sort((a,b)=>BigInt(a.amount)>BigInt(b.amount)?-1:BigInt(a.amount)<BigInt(b.amount)?1:point(a).localeCompare(point(b)));
        byPoint=new Map(rows.map(c=>[point(c),c])); eligible=rows.filter(allowed);
        at=Date.now(); total={amount:String(amount),at,node:source};
        try { localStorage.setItem(cacheKey(wallet),JSON.stringify(total)); } catch {}
        clearTimeout(staleTimer); staleTimer=setTimeout(status,freshMs+50);
      } catch(e) {
        if (valid()) error=task.signal.aborted?'同步超时，请检查网络或切换节点':why(e,stage);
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
    if (watch()) { stop(); error='离线，联网后自动同步'; status(); }
  });
  function changed() {
    try {
      if (custom) localStorage.setItem(customKey,custom); else localStorage.removeItem(customKey);
      localStorage.setItem(nodeKey,node());
    } catch { note('浏览器无法保存节点设置，仅本次有效。'); }
    nodeInfo();
    if (watch()) { reset(true); refresh(true); }
  }
  $('node').onchange=changed;
  on('useNode',async signal=>{
    const url=endpoint($('customNode').value.trim());
    check(await request(url,{action:'probe'},signal)===network && !signal.aborted && !document.hidden,'NETWORK');
    if (!nodes.includes(url)) custom=url;
    menu(url); note(`已启用 ${label} 节点 ${new URL(url).host}。`); changed();
  },'正在检查节点网络、同步状态和 UTXO 索引…');
  on('removeNode',()=>{
    const next=node()===custom?nodes[0]:node();
    custom=''; menu(next); changed();
  });
  on('refresh',()=>refresh(true)); on('retryBalance',()=>refresh(true));
  on('prev',()=>{ display(offset-batch); $('utxoPanel').scrollIntoView(); });
  on('next',()=>{ display(offset+batch); $('utxoPanel').scrollIntoView(); });

  function suggest() {
    const manual=pinned && byPoint.get(pinned);
    text('inputMode',pinned?'指定 UTXO':'自动匹配 UTXO');
    text('chooseInput',pinned?'更换':'选择');
    const offline=navigator.onLine===false;
    show('retryBalance',!!error && !loading && !offline);
    let message='';
    if (offline) message='离线，可先填写，联网后再核对。';
    else if (!at) message=loading?'正在同步，可以先填地址和金额。':error || '等待同步余额。';
    else if (pinned && (!manual || !allowed(manual))) message='指定的输入已不可用，请重新选择。';
    else if (!eligible.length) message='暂无可选输入。请检查余额与收付款记录。';
    else if (full) message=`使用整个输入 ${money(manual.amount)}，从中扣费，下一步显示对方实收金额。`;
    else if (!$('pay').value) message=manual?`已选择 ${money(manual.amount)}`:'核对时自动匹配满足金额和手续费的单个输入。';
    else {
      try {
        const pay=kasToSompi($('pay').value);
        message=!pay?'请输入正数。':pay>=BigInt((manual || eligible[0]).amount)?'请预留手续费，或选择「全部」。':
          manual?`输入 ${money(manual.amount)}，下一步核对找零。`:'下一步自动选择合适的单个输入。';
      } catch { message='请检查金额，最多 8 位小数。'; }
    }
    text('match',message); text('point',pinned || '');
    $('max').disabled=!at || !(pinned?manual:eligible.length);
    $('review').disabled=offline || !at || !eligible.length || !!(pinned && !manual);
  }
  function compose() {
    $('homeList').append($('utxoPanel')); page('compose'); suggest(); refresh();
  }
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
    forgetTotal(watch()); error='已尝试广播，余额待更新'; status();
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
