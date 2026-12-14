// Both the offline editor and the online draft editor spend one selected UTXO.
import {unit} from './domain.js';
import {maxPayment} from './payment.js';
import {sompiToKas} from '../../base/src/amount.js';

export function bindAmount(selected,click,changed=()=>{}) {
  const pay=document.getElementById('pay'), fee=document.getElementById('fee');
  const max=document.getElementById('max');
  let full=false;
  function setFull(enabled) {
    full=enabled;
    max.setAttribute('aria-pressed',String(full));
    changed();
  }
  click('max',()=>{
    pay.value=''; setFull(false);
    pay.value=maxPayment(selected(),fee.value);
    setFull(true);
  });
  pay.oninput=()=>setFull(false);
  fee.oninput=()=>{
    changed();
    if (!full) return;
    try { pay.value=maxPayment(selected(),fee.value); }
    catch { pay.value=''; } // Never leave the old maximum when the fee is incomplete.
  };
  // A selection change must never increase the amount behind the user's back.
  return () => { pay.value=''; setFull(false); };
}

export function changeRows(p,address) {
  if (p.change===0n) return [['Change','None · Full input less fee']];
  return [['Change',`${sompiToKas(p.change)} ${unit}`],['Change address · This wallet',address]];
}
