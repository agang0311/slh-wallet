// Address index data is for display only. No input for a payment is sourced here.
import {chain} from '../endpoints.js';
import {prefix} from '../domain.js';
import {check,key} from '../../../base/src/bytes.js';
import {parseSompi} from '../../../base/src/amount.js';
import {addressToSpk,spkToAddress} from '../../../base/src/address.js';
import {MAX_SOMPI} from '../policy.js';
import {readPublic} from '../public-json.js';

function value(n) {
  const amount=parseSompi(n); check(amount<=MAX_SOMPI,'HISTORY_DATA'); return amount;
}
function address(raw,script) {
  const derived=typeof script==='string'?spkToAddress({version:0,script:script.toLowerCase()},prefix):null;
  if (derived && raw) check(derived===raw,'HISTORY_DATA');
  return derived || (typeof raw==='string' && raw.startsWith(prefix+':') && /^[a-z0-9]{61,64}$/.test(raw.slice(prefix.length+1))?raw:null);
}
function describe(tx,own) {
  const txid=key(tx.transaction_id);
  const time=tx.block_time??tx.accepting_block_time;
  const at=typeof time==='bigint' && time>0n && time<=8640000000000000n?Number(time):null;
  const base={txid,at,direction:'unknown',amount:null,fee:null,addresses:[]};
  const reward=tx.subnetwork_id==='01'+'00'.repeat(19);
  if ((!reward && !tx.inputs?.length) || !tx.outputs?.length) return base;
  const inputs=(tx.inputs??[]).map(i=>{
    const prev=i.previous_outpoint_resolved;
    const amount=i.previous_outpoint_amount??prev?.amount;
    return {address:address(i.previous_outpoint_address??prev?.script_public_key_address,prev?.script_public_key),
      amount:amount==null?null:value(amount)};
  });
  const outputs=tx.outputs.map(o=>({address:address(o.script_public_key_address,o.script_public_key),amount:value(o.amount)}));
  const sum=rows=>value(rows.reduce((n,r)=>n+r.amount,0n));
  const fromUs=inputs.filter(i=>i.address===own),toUs=outputs.filter(o=>o.address===own);
  if (!fromUs.length && !toUs.length) return base;
  const total=sum(outputs);
  let fee=null;
  if (inputs.length && inputs.every(i=>i.amount!==null)) {
    fee=sum(inputs)-total;
    check(fee>=0n,'HISTORY_DATA');
  }
  // The V2 wallet spends a single input. Do not describe change or a mixed
  // transaction with unresolved owners as a fresh payment to this address.
  if (fromUs.length) {
    if (fromUs.length!==inputs.length || outputs.some(o=>!o.address)) return base;
    const recipients=outputs.filter(o=>o.address!==own);
    return {...base,direction:recipients.length?'out':'self',amount:sum(recipients).toString(),
      fee:fee?.toString()??null,addresses:[...new Set(recipients.map(o=>o.address))].slice(0,8)};
  }
  if (!reward && inputs.length===1 && !inputs[0].address) return base;
  return {...base,direction:'in',amount:sum(toUs).toString(),reward,
    addresses:[...new Set(inputs.map(i=>i.address).filter(Boolean))].slice(0,8)};
}

export async function addressHistory({address:own,offset},signal) {
  addressToSpk(own,prefix);
  check(Number.isSafeInteger(offset) && offset>=0 && offset<=0xffffffff,'HISTORY_DATA');
  const fields='transaction_id,block_time,subnetwork_id,inputs,outputs';
  const url=`${chain.rest}/addresses/${encodeURIComponent(own)}/full-transactions?limit=11&offset=${offset}&resolve_previous_outpoints=full&fields=${fields}`;
  const response=await fetch(url,{signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',redirect:'error'});
  check(response.ok && response.body,'HISTORY_UNAVAILABLE');
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,body='';
  try {
    for (;;) {
      const {done,value}=await reader.read(); if (done) break;
      size+=value.length; check(size<=8*1024*1024,'HISTORY_LIMIT'); body+=decoder.decode(value,{stream:true});
    }
  } finally { await reader.cancel().catch(()=>{}); }
  const data=readPublic(body+decoder.decode(),{snapshot:true});
  check(Array.isArray(data) && data.length<=11,'HISTORY_DATA');
  const rows=data.slice(0,10).map(tx=>describe(tx,own));
  check(new Set(rows.map(r=>r.txid)).size===rows.length,'HISTORY_DATA');
  return {rows,more:data.length>10};
}
