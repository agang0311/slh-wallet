import {check} from '../../../base/src/bytes.js';
import {prefix} from '../domain.js';
import {addressToSpk} from '../../../base/src/address.js';
import {kasToSompi,sompiToKas} from '../../../base/src/amount.js';
import {massOf,TOCCATA_V210} from '../../../base/src/mass.js';
import {plan} from '../payment.js';
import {BUDGET,FEE_CAP,WITNESS_BYTES,MAX_SOMPI} from '../policy.js';

// V2 always has one input. Only the recipient script and presence of change
// affect feeMass. Compute it once per output shape using the actual scripts.
function shape(coin,dest,pay) {
  const value=BigInt(coin.amount),op={transactionId:coin.transactionId,index:coin.index};
  const spk={version:0,script:coin.spk.slice(4)};
  const outputs=[{value:pay,scriptPublicKey:dest}];
  if (value>pay) outputs.push({value:value-pay,scriptPublicKey:spk});
  return massOf({transaction:{version:1,subnetworkId:'00'.repeat(20),lockTime:0n,gas:0n,storageMass:0n,payload:'',
    inputs:[{previousOutpoint:op,signatureScript:'00'.repeat(WITNESS_BYTES),sequence:0n,computeBudget:BUDGET}],outputs},
    inputUtxos:[{outpoint:op,value,spk}],authorizedInputIndices:[],fee:0n});
}
function required(rate,mass,floor) {
  const quote=rate?(mass*rate.n+rate.d-1n)/rate.d:0n;
  return quote>floor?quote:floor;
}
export function draftFields(recipient,amount,full) {
  const dest=addressToSpk(recipient,prefix);
  let pay=null;
  if (!full) {
    try { pay=kasToSompi(amount); } catch { throw new Error('AMOUNT'); }
    check(pay>0n && pay<=MAX_SOMPI,'AMOUNT');
  }
  return {recipient,dest,pay};
}
export function pricedPlan(wallet,{recipient,dest,pay},coins,rate) {
  if (rate!==null) check(typeof rate?.n==='bigint' && typeof rate.d==='bigint' && rate.n>0n && rate.d>0n &&
    rate.d<=10n**30n && rate.n<=1000000n*rate.d && typeof rate.text==='string' && /^[0-9.e+-]{1,32}$/i.test(rate.text),'FEE_RATE');
  const {storageParameter:C,storageLimit}=TOCCATA_V210;
  let single,double,reason='NO_MATCH';
  // Smallest suitable input first. A fixed amount is never rounded down and
  // any leftover must be spendable change. Never absorb dust as a larger fee.
  for (const coin of coins) {
    const value=BigInt(coin.amount);
    if (pay!==null && value<=pay) continue;
    single??=shape(coin,dest,value);
    const remaining=pay===null?null:value-pay;
    const singleStorage=pay===null?0n:C/pay-C/value;
    const exact=pay===null || remaining===required(rate,single.feeMass>singleStorage?single.feeMass:singleStorage,single.relayFloor);
    const q=exact?single:(double??=shape(coin,dest,pay));
    let fee=exact && remaining!==null?remaining:required(rate,q.feeMass,q.relayFloor);
    // Every supported output has plurality one. Account for the change in
    // storage mass after deducting the updated fee, including for Max.
    for (let step=0;step<24;step++) {
      if (fee>FEE_CAP) { reason='CAP'; break; }
      const amount=pay??(value-fee),change=value-amount-fee;
      if (amount<=0n || change<0n || (!exact && !change)) break;
      if (change && (change<=fee || C/(change-fee)-C/change>storageLimit)) { reason='DUST'; break; }
      const storage=C/amount+(change?C/change:0n)-C/value;
      if (storage>storageLimit) { reason='MASS_LIMIT'; break; }
      const next=required(rate,storage>q.feeMass?storage:q.feeMass,q.relayFloor);
      if (next!==fee) { fee=next; if (step===23) reason='FEE_CONVERGE'; continue; }
      const intent={coin,recipient,payment:sompiToKas(amount),fee:sompiToKas(fee),sequence:'0'};
      const p=plan(wallet,intent);
      check(p.cost===required(rate,p.mass.orderingMass,p.mass.relayFloor),'FEE_CONVERGE');
      return {intent,p,rate};
    }
  }
  throw new Error(reason);
}
