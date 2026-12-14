import {check} from '../../../base/src/bytes.js';
import {explorerLinks} from '../../../base/src/networks.js';
import {chain} from '../endpoints.js';
import {label as chainLabel,networkKey} from '../domain.js';
import {money,node} from './funds.js';
import {$,text,show,note,page,save} from './ui.js';

const validId=id=>typeof id==='string' && /^[0-9a-f]{64}$/.test(id);
const labels={accepted:'已接受',mempool:'等待接受',unknown:'状态未知',pending:'待查询'};
const outcomes={submitted:'节点已回复',unknown:'未确认是否送达',rejected:'本次提交被拒绝'};
const short=id=>`${id.slice(0,9)}…${id.slice(-7)}`;
const date=value=>value?new Date(value).toLocaleString():'时间未知';
const size=10;
function title(row) {
  if (row.direction==='in') return `收款  +${money(row.amount)}`;
  if (row.direction==='out') return `付款  −${money(row.amount)}`;
  return row.direction==='self'?'转回本钱包':'收付方向待核对';
}

// REST provides the list, never acceptance. A status query uses the same
// selected-chain Full checks for an incoming payment as for an outgoing one.
export function walletHistory({on,run,active,watch,records,call,accepted,unresolved}) {
  let items=[],start=0,selected=null,scroll=0,session=null,loaded=false;
  function stop() {
    if (!session) return;
    clearTimeout(session.timer); session.task?.abort(); session=null;
  }
  function reset() {
    stop(); items=[]; selected=null; start=scroll=0; loaded=false;
    $('rows').replaceChildren(); $('sentDetails').replaceChildren();
    $('txid').value=$('signedFile').value=''; $('historyTools').open=false;
    $('explorer').removeAttribute('href');
    for (const id of ['historyTitle','detailId','acceptingBlock','outcome','detailTime','detailState','detailTip','syncHistory']) text(id,'');
    for (const id of ['historyPages','exportGroup','outcome','acceptance','checkInterrupted']) show(id,false);
  }
  function paint(item) {
    const obs=item.observation;
    const state=session?.checking===item?'pending':obs?.state??'pending';
    for (const el of [item.badge,selected===item?$('detailState'):null]) {
      if (!el) continue;
      el.dataset.state=state;
      el.textContent=session?.checking===item?'查询中…':labels[state];
    }
    if (selected!==item) return;
    text('detailTime',obs?.source && state!=='pending'?`${date(obs.at)} · ${new URL(obs.source).hostname}`:'');
    text('detailTip',state==='pending'?'正在核对交易 ID…':state==='accepted'?'节点在选中链上查到了该交易 ID，后续仍可能重组。':
      state==='mempool'?'交易池中，等待选中链接受。请勿重复付款。':'尚未确认链上结果，请稍后再查，避免重复付款。');
    show('acceptance',state==='accepted'); text('acceptingBlock',obs?.accepting||'');
  }
  function offline() {
    stop();
    for (const item of items) { item.observation={state:'unknown'}; paint(item); }
    text('syncHistory','当前离线，联网后自动查询。');
    if (selected) {
      selected.observation={state:'unknown'}; paint(selected);
      text('detailTip','当前离线，无法核对链上结果。请勿重复付款。');
    }
  }
  function begin(view) {
    stop();
    const owner=watch(),source=node(),batch=session={};
    batch.current=()=>session===batch && watch()===owner && node()===source && !document.hidden && !$(view).hidden;
    batch.query=async data=>{
      const task=batch.task=new AbortController();
      const timer=setTimeout(()=>task.abort(),20000);
      try { return await call(data,task.signal); }
      finally { clearTimeout(timer); }
    };
    return batch;
  }
  function refresh(targets=selected?[selected]:items) {
    if (!watch() || document.hidden || !targets.length) return;
    if (navigator.onLine===false) return offline();
    const batch=begin(selected?'recordDetail':'records');
    const queue=targets.map(item=>({item,due:0,attempt:0}));
    const delays=[3000,8000,16000];
    async function next() {
      if (!batch.current()) return;
      if (!queue.length) {
        session=null;
        if (!selected) text('syncHistory',`最近查询 ${new Date().toLocaleTimeString()} · ${new URL(node()).hostname}`);
        return;
      }
      const {item,due,attempt}=queue[0];
      const wait=due-performance.now();
      if (wait>0) {
        if (!selected) text('syncHistory','稍后自动更新待确认的交易…');
        batch.timer=setTimeout(next,wait); return;
      }
      queue.shift();
      if (!selected) text('syncHistory','正在向节点核对交易状态…');
      batch.checking=item; paint(item);
      let reply;
      try { reply=await batch.query({action:'status',txid:item.txid}); }
      catch { /* A failed lookup does not imply rejection. */ }
      if (!batch.current()) return;
      batch.checking=null;
      const confirmed=reply?.state==='accepted' && validId(reply.accepting);
      const state=confirmed?'accepted':reply?.state==='mempool'?'mempool':'unknown';
      item.observation={state,at:Date.now(),source:node(),accepting:confirmed?reply.accepting:null};
      paint(item);
      if (confirmed) {
        accepted(item.txid); show('checkInterrupted',!!unresolved());
        if (selected) show('outcome',false);
      } else if (attempt<delays.length && (state==='mempool' || (item.row?.outcome!=='rejected' &&
          (selected || Date.now()-item.row.at<600000)))) {
        queue.push({item,due:performance.now()+delays[attempt],attempt:attempt+1});
        queue.sort((a,b)=>a.due-b.due);
      }
      void next();
    }
    void next();
  }
  function detail(item,message='') {
    stop(); scroll=window.scrollY; selected=item;
    const {row,txid}=item;
    $('sentDetails').replaceChildren();
    text('outcome',message); show('outcome',!!message);
    if (row) {
      const fields=[['交易',title(row)]];
      if (row.direction==='in') {
        fields.push(['收款地址',watch().address],['输入来源',row.reward?'区块奖励':row.addresses.join('\n') || '未解析']);
      } else if (row.direction==='out') fields.push(['收款地址',row.addresses.join('\n')]);
      if (row.fee!=null) fields.push(['手续费',money(row.fee)]);
      if (row.outcome) fields.push(['本机广播时间',date(row.at)],['当时的广播结果',outcomes[row.outcome]]);
      else fields.push(['区块时间',date(row.at)],['交易信息来源',`${chainLabel} 地址索引，金额与地址仅供参考`]);
      for (const [label,value] of fields) {
        const dt=document.createElement('dt'),dd=document.createElement('dd');
        dt.textContent=label; dd.textContent=value; $('sentDetails').append(dt,dd);
      }
    }
    text('detailId',txid); $('explorer').href=explorerLinks(chain).transaction(txid);
    page('recordDetail'); paint(item); refresh();
  }
  function receipt(row,message='') {
    reset();
    detail({txid:row.txid,row:{direction:'out',amount:row.paymentSompi,addresses:[row.recipient],
      fee:row.feeSompi,at:row.lastAttemptAt,outcome:row.outcome}},message);
  }
  function entry(row) {
    const button=document.createElement('button'),badge=document.createElement('span');
    const item={row,txid:row.txid,badge}; badge.className='txState';
    const amount=document.createElement('strong'),time=document.createElement('small'),id=document.createElement('small');
    amount.textContent=title(row); if (row.direction==='in') amount.className='incoming';
    time.textContent=date(row.at); id.className='shortId'; id.textContent=short(row.txid);
    button.append(amount,badge,time,id); paint(item);
    button.onclick=()=>run('',()=>detail(item)); $('rows').append(button);
    return item;
  }
  function list(offset=0) {
    if (!watch() || document.hidden) return;
    reset(); start=offset; page('records');
    text('historyTitle',`钱包 …${watch().address.slice(-10)} · ${chainLabel}`);
    show('checkInterrupted',!!unresolved());
    show('historyPages',start>0); $('newer').disabled=!start; $('older').disabled=true;
    text('historyNumber',`第 ${start/size+1} 页`);
    if (navigator.onLine===false) return offline();
    text('syncHistory','正在获取地址的收付款记录…');
    const batch=begin('records');
    async function load() {
      try {
        const result=await batch.query({action:'history',address:watch().address,offset});
        if (!batch.current()) return;
        check(Array.isArray(result?.rows) && result.rows.length<=size && result.rows.every(r=>validId(r?.txid)),'HISTORY_DATA');
        items=result.rows.map(entry); loaded=true;
        show('historyPages',start>0 || result.more); $('older').disabled=!result.more;
        show('exportGroup',!!items.length);
        if (!items.length) text('syncHistory',start?'没有更早的交易。':'索引暂未返回该地址的收付款记录。');
        else refresh();
      } catch(e) {
        if (!batch.current()) return;
        $('rows').replaceChildren();
        text('syncHistory',e.message==='HISTORY_LIMIT'?'本页数据过大，请稍后再试。':
          `找不到 ${chainLabel} 地址记录，请稍后刷新。可在高级设置中按交易 ID 核对。`);
      }
    }
    void load();
  }
  on('history',()=>list());
  on('older',()=>list(start+size)); on('newer',()=>list(start-size));
  on('refreshRows',()=>list(start)); on('refreshDetail',()=>refresh());
  on('backToHistory',()=>{
    if (!loaded) return list(start);
    stop(); selected=null; page('records'); window.scrollTo(0,scroll);
    for (const item of items) paint(item);
    if (navigator.onLine===false) return offline();
    const remaining=items.filter(item=>item.observation?.state!=='accepted');
    if (remaining.length) refresh(remaining);
    else if (items.length) text('syncHistory','');
  });
  function lookup(txid) {
    check(validId(txid),'TXID');
    detail(items.find(item=>item.txid===txid)??{txid});
  }
  on('checkInterrupted',()=>lookup(unresolved()));
  on('lastBroadcast',async signal=>{
    const [last]=await (await records()).page(0,1); active(signal);
    if (last) receipt(last); else note('本机没有该钱包的广播记录。');
  });
  on('lookup',()=>lookup($('txid').value.trim().toLowerCase()));
  on('copyId',async signal=>{
    try { await navigator.clipboard.writeText(selected.txid); active(signal); note('交易 ID 已复制。'); }
    catch { if (!signal.aborted) note('请长按交易 ID 复制。'); }
  });
  on('exportRows',()=>save(`slh-${networkKey}-${watch().address.slice(-10)}-history-${start/size+1}.json`,JSON.stringify({
    network:chain.networkId,address:watch().address,unit:'sompi',source:chain.rest,transactions:items.map(item=>item.row)
  })));
  const visible=()=>watch() && !document.hidden && (!$('records').hidden || !$('recordDetail').hidden);
  window.addEventListener('online',()=>{ if (visible()) selected?refresh():list(start); });
  window.addEventListener('offline',()=>{ if (visible()) offline(); });
  return {receipt,reset};
}
