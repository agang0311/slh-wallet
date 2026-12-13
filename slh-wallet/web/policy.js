// Single-input V2 availability is a wallet estimate. It never grants spending authority.
import {check} from '../../base/src/bytes.js';
import {kasToSompi,parseSompi,sompiToKas} from '../../base/src/amount.js';
import {quoteMass,storageMass,TOCCATA_V210,rateFraction} from '../../base/src/mass.js';
import {redeemBytes} from 'wallet:template';

export const BUDGET=400, SIGNATURE_BYTES=7856, REDEEM_OFFSET=3+SIGNATURE_BYTES+5;
export const WITNESS_BYTES=REDEEM_OFFSET+redeemBytes;
export const MAX_SOMPI=29_000_000_000n*100_000_000n, FEE_CAP=25000000n;
export const DEFAULT_FEE='0.2', MAX_COINS=10000, PAGE_SIZE=100;
export const SNAPSHOT_BYTES=8*1024*1024;
export function feeSompi(text) {
  let fee;
  try { fee=kasToSompi(text); } catch { throw new Error('FEE'); }
  check(fee>0n,'FEE'); check(fee<=FEE_CAP,'CAP'); return fee;
}
// Cache the shape-dependent quote once. For Max only storage varies with value.
const spk={version:0,script:'aa20'+'00'.repeat(32)+'87'};
const p2pk={version:0,script:'20'+'00'.repeat(32)+'ac'};
const shapes=new Map();
export function maxShape(kind='p2pk') {
  check(kind==='p2pk'||kind==='p2sh','RECIPIENT');
  if (!shapes.has(kind)) {
    const op={transactionId:'00'.repeat(32),index:0};
    const scriptPublicKey=kind==='p2pk'?p2pk:spk;
    const transaction={version:1,subnetworkId:'00'.repeat(20),lockTime:0n,gas:0n,storageMass:0n,payload:'',
      inputs:[{previousOutpoint:op,sequence:0n,signatureScript:'00'.repeat(WITNESS_BYTES),computeBudget:BUDGET}],
      outputs:[{value:80000000n,scriptPublicKey}]};
    const q=quoteMass({transaction,inputUtxos:[{outpoint:op,value:100000000n,spk}],authorizedInputIndices:[],fee:20000000n});
    shapes.set(kind,Object.freeze({relayFloor:q.relayFloor,scriptPublicKey:Object.freeze(scriptPublicKey)}));
  }
  return shapes.get(kind);
}
export function canSpendMax(input,fee,kind='p2pk') {
  const value=parseSompi(input), {relayFloor,scriptPublicKey}=maxShape(kind);
  check(typeof fee==='bigint','FEE');
  return value<=MAX_SOMPI && value>fee && fee>=relayFloor && fee<=FEE_CAP &&
    storageMass([{value,spk}],[{value:value-fee,scriptPublicKey}])<=TOCCATA_V210.storageLimit;
}
export function minimumInput(fee,kind='p2pk') {
  if(!canSpendMax(MAX_SOMPI,fee,kind)) return null;
  let lo=fee,hi=MAX_SOMPI;
  while (hi-lo>1n) {
    const mid=(hi+lo)/2n;
    if(canSpendMax(mid,fee,kind)) hi=mid; else lo=mid;
  }
  return hi;
}
export function classify(rows,fee) {
  check(rows.length<=MAX_COINS,'LIMIT');
  const totals={balance:0n,available:0n,limited:0n,excluded:0n,excludedCount:0,limitedCount:0,availableCount:0};
  // The fixed P2SH input and P2PK output both have plurality one. Apply the
  // two integer floors separately, as storageMass does. Avoid decoding both
  // scripts for every row on each fee edit. Drafts still use full quoteMass.
  const C=TOCCATA_V210.storageParameter;
  const relay=fee>=maxShape().relayFloor && fee<=FEE_CAP;
  const spendable=v=>relay && v>fee && C/(v-fee)-C/v<=TOCCATA_V210.storageLimit;
  for (const c of rows) {
    const value=parseSompi(c.amount);
    check(value>0n && value<=MAX_SOMPI,'AMOUNT');
    const category=c.isCoinbase || c.covenantId!=null?'excluded':spendable(value)?'available':'limited';
    totals[category]+=value; totals[category+'Count']++; totals.balance+=value;
    check(totals.balance<=MAX_SOMPI,'AMOUNT');
  }
  return totals;
}
// Untrusted rate for display only. All rounding, bounds and fees use integers.
export async function feeHint(rpc) {
  try {
    const rate=(await rpc.call('getFeeEstimate',{},5000))?.estimate?.normalBuckets?.[0]?.feerate;
    const ratio=rateFraction(rate);
    check(ratio.n<=1_000_000n*ratio.d,'RATE');
    return {...ratio,text:String(rate)};
  } catch { return null; }
}
export function estimateText(hint,p) {
  if(!hint) return 'Node fee estimate unavailable. Refresh or switch nodes. Fees stay manual.';
  const prefix=`Node normal estimate ${hint.text} sompi/g · uncertain. `;
  if(!p) return prefix+'Review a draft for its estimated fee.';
  const estimate=(p.mass.orderingMass*hint.n+hint.d-1n)/hint.d;
  const suggested=estimate<p.mass.relayFloor?p.mass.relayFloor:estimate;
  return prefix+`About ${sompiToKas(suggested)} TKAS for this draft. `+(suggested>FEE_CAP ?
    'Above the wallet cap. Wait and refresh. Do not create a second payment.' :
    suggested>p.cost?'May be delayed. Wait or adjust manually before signing.':'Inclusion time may vary.');
}
