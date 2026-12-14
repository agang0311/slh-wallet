// Validate every row before returning a balance or a single requested coin.
import {rpcUint} from '../../base/src/rpc-dto.js';
import {check} from '../../base/src/bytes.js';
import {MAX_COINS,MAX_SOMPI} from './policy.js';

const hash=v=>typeof v==='string' && /^[a-f0-9]{64}$/i.test(v);
export function validateCoins(entries,w,target=null) {
  check(Array.isArray(entries),'UTXO'); check(entries.length<=MAX_COINS,'LIMIT');
  const seen=new Set(),coins=[],rows=[];
  let balance=0n;
  for (const entry of entries) {
    const op=entry?.outpoint,u=entry?.utxoEntry,spk=u?.scriptPublicKey;
    check(hash(op?.transactionId) && (entry.address==null || entry.address===w.address),'UTXO');
    // Compare directly to the verified watch script. No hex decoding per row.
    const script=typeof spk==='string'?spk:spk?.version===0 && typeof spk.script==='string'?'0000'+spk.script:null;
    check(script?.length===w.spk.length && script.toLowerCase()===w.spk && typeof u.isCoinbase==='boolean' &&
      u.covenant==null && (u.covenantId===null || hash(u.covenantId)),'UTXO');
    const transactionId=op.transactionId.toLowerCase(),index=Number(rpcUint(op.index,32)),id=`${transactionId}:${index}`;
    const value=rpcUint(u.amount); rpcUint(u.blockDaaScore);
    check(value>0n && !seen.has(id),'UTXO');
    seen.add(id); balance+=value; check(balance<=MAX_SOMPI,'UTXO');
    if (target && (transactionId!==target.transactionId || index!==target.index)) continue;
    const row={transactionId,index,amount:value.toString(),spk:w.spk,isCoinbase:u.isCoinbase,covenantId:u.covenantId?.toLowerCase()??null};
    rows.push(row);
    if(!u.isCoinbase && u.covenantId===null) coins.push(row);
  }
  return {rows,coins,balance,count:entries.length};
}
