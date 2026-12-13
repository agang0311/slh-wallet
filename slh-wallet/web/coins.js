// Pure validation shared by the online page and the snapshot worker. Filtering
// affects returned rows only. Every entry still contributes to checks and totals.
import {utxoFromRpc} from '../../base/src/rpc-dto.js';
import {spkText} from '../../base/src/spk.js';
import {check} from '../../base/src/bytes.js';
import {MAX_COINS,MAX_SOMPI} from './policy.js';

export function validateCoins(entries,w,target=null) {
  check(Array.isArray(entries),'UTXO'); check(entries.length<=MAX_COINS,'LIMIT');
  const seen=new Set(),coins=[],rows=[];
  let balance=0n;
  for (const entry of entries) {
    const raw=entry?.utxoEntry;
    check(raw && raw.covenant==null && (raw.covenantId===null || typeof raw.covenantId==='string' && raw.covenantId.length===64) &&
      typeof entry.outpoint?.transactionId==='string' && entry.outpoint.transactionId.length===64,'UTXO');
    const u=utxoFromRpc(entry);
    const id=`${u.outpoint.transactionId}:${u.outpoint.index}`;
    check((u.address===null || u.address===w.address) && spkText(u.spk)===w.spk &&
      u.value>0n && !seen.has(id),'UTXO');
    seen.add(id); balance+=u.value; check(balance<=MAX_SOMPI,'UTXO');
    if (target && (u.outpoint.transactionId!==target.transactionId || u.outpoint.index!==target.index)) continue;
    const row={...u.outpoint,amount:u.value.toString(),spk:w.spk,isCoinbase:u.isCoinbase,covenantId:u.covenantId};
    rows.push(row);
    if(!u.isCoinbase && u.covenantId===null) coins.push(row);
  }
  return {rows,coins,balance,count:entries.length};
}
