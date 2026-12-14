// Shared offline / online UI. Keep the DOM bounded independently of the response limit.
import {classify,PAGE_SIZE,feeSompi,DEFAULT_FEE,minimumInput} from './policy.js';
import {unit} from './domain.js';
import {sompiToKas} from '../../base/src/amount.js';
const $=id=>document.getElementById(id);
export const policyMessages={
  DUST:'Change would be too small to spend at this fee. Choose Max, reduce the payment, select a larger input or reconsider the fee. No amount has been adjusted.',
  LIMIT:'Address query exceeds 10,000 entries or the size limit. The full balance is unavailable. Online, look up a single historical output or verify a signed transaction separately.',
  CAP:`Above the 0.25 ${unit} wallet fee cap. Wait for congestion to ease and refresh. Do not pay twice.`,
  FLOOR:`Below the estimated relay minimum. Review the fee before signing. Try 0.2 ${unit}.`,
  MASS_LIMIT:'Mass limit exceeded. For very small outputs, storage mass can be too high. Increase the output or use a different input.'
};
export function coinList(id,changed) {
  const select=$(id), fee=$('fee'), label=$('breakdown');
  let coins=[], all=null, offset=0;
  const selected=()=>select.selectedIndex<0?null:coins[offset+select.selectedIndex];
  function amounts() {
    label.textContent=''; if (!all) return;
    const feeText=fee.value;
    let cost;
    try { cost=feeSompi(feeText); } catch { label.textContent='Set a valid fee to estimate spendability.'; return; }
    const t=classify(all,cost), minimum=minimumInput(cost);
    const line=(title,value,n)=>`${title} · ${sompiToKas(value)} ${unit} (${n})`;
    label.textContent=[line('Spendable',t.available,t.availableCount),line('Amount / policy limited',t.limited,t.limitedCount),
      line('Excluded coinbase / covenant',t.excluded,t.excludedCount),
      `Input totals before fees. Max to P2PK at ${feeText} ${unit} per input. `+(minimum===null?'Fee below relay estimate.':`Estimated minimum ${sompiToKas(minimum)} ${unit}.`)].join('\n');
  }
  function updatePages() {
    $('pages').hidden=coins.length<=PAGE_SIZE; $('prevPage').disabled=offset===0; $('nextPage').disabled=offset+PAGE_SIZE>=coins.length;
  }
  function page(start,index=start) {
    offset=start; select.replaceChildren();
    const end=Math.min(offset+PAGE_SIZE,coins.length);
    for(const c of coins.slice(offset,end)) select.add(new Option(`${sompiToKas(c.amount)} ${unit} · ${c.transactionId.slice(0,8)}…${c.transactionId.slice(-8)}:${c.index}`));
    select.selectedIndex=index-offset;
    updatePages();
    $('range').textContent=coins.length?`${offset+1}–${end} of ${coins.length}`:'';
  }
  $('prevPage').onclick=()=>{ if(offset>0) { page(offset-PAGE_SIZE); changed(); } };
  $('nextPage').onclick=()=>{ if(offset+PAGE_SIZE<coins.length) { page(offset+PAGE_SIZE); changed(); } };
  fee.addEventListener('input',amounts);
  return {selected,updatePages,render(rows,eligible,index=0) {
    all=rows; coins=eligible; if(!fee.value && rows===null) fee.value=DEFAULT_FEE;
    page(index-index%PAGE_SIZE,index); amounts();
  }};
}
