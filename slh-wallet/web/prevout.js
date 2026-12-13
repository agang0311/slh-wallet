// Online read paths only. The UI supplies a fresh TN10 withNode session at
// review and again at confirmation. No cached or imported coin grants eligibility.
import {acceptedAt} from '../../base/src/acceptance.js';
import {abortIfNeeded,check} from '../../base/src/bytes.js';
import {RpcError} from '../../base/src/rpc.js';
import {spkText} from '../../base/src/spk.js';
import {signedOutpoint} from './journal.js';
import {verifySignedWithPrevout} from './inspect.js';
import {checkedChainRead,fetchCoins,locateAccepting} from './network.js';
import {readWatch} from './payment.js';
import {MAX_SOMPI} from './policy.js';

const noIndex='Method unavailable. Run the node with the --utxoindex argument.';
const hash=value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
function point(op) {
  const transactionId=op?.transactionId;
  let index=op?.index;
  if (typeof index==='string' && /^(0|[1-9][0-9]{0,9})$/.test(index)) index=Number(index);
  check(hash(transactionId) && Number.isInteger(index) && index>=0 && index<=0xffffffff,'INDEX');
  return {transactionId,index};
}

// Limit classification to the address RPC and its validator. Identity, transport,
// history, signature and cancellation failures must never enable a fallback.
export async function checkLivePrevout(rpc,watch,op,expected=null) {
  const target=point(op);
  const unindexed={status:'unavailable',reason:'NODE_UTXO_INDEX_REQUIRED'};
  if (rpc.hasUtxoIndex===false) return unindexed;
  async function read(reader) {
    if (reader.hasUtxoIndex===false) return unindexed;
    let data;
    try { data=await fetchCoins(reader,watch,target); }
    catch (e) {
      if (e instanceof RpcError) {
        const message=typeof e.rpc==='string' ? e.rpc : e.rpc?.message;
        if (e.method==='getUtxosByAddresses' && message===noIndex) return unindexed;
      } else if (e?.message==='LIMIT') return {status:'unavailable',reason:'LIMIT'};
      else if (e?.message==='UTXO') return {status:'mismatch'};
      throw e;
    }
    const [coin]=data.rows;
    if (!coin) return {status:'missing'};
    if (data.rows.length!==1 || coin.transactionId!==target.transactionId || coin.index!==target.index ||
        coin.spk!==watch.spk || (expected && (expected.spk!==coin.spk || expected.amount!==coin.amount)))
      return {status:'mismatch'};
    if (coin.isCoinbase!==false || coin.covenantId!==null) return {status:'ineligible'};
    return {status:'verified',coin};
  }
  return rpc.withUtxoRead ? rpc.withUtxoRead(read) : read(rpc);
}

function requireUsable(live) {
  check(live.status!=='missing','SPENT');
  check(live.status!=='ineligible','COIN');
  check(live.status==='verified' || live.status==='unavailable','UTXO');
}

async function historical(rpc,w,op,{signal,accepting}) {
  abortIfNeeded(signal);
  let hit,anchor;
  try {
    if (accepting==null || accepting==='') accepting=await locateAccepting(op.transactionId,signal);
    check(hash(accepting),'PREVOUT');
    abortIfNeeded(signal);
    // txFromRpc normalizes an omitted covenant to null. Require an explicit
    // field in this Full response before allowing that conversion for funding.
    const strict=checkedChainRead(rpc,'getVirtualChainFromBlockV2',(page,params)=>{
      // Include the accepting block itself in a restored payment's scan.
      anchor=params.startHash;
      const i=page.addedChainBlockHashes.indexOf(accepting);
      const row=page.chainBlockAcceptedTransactions[i];
      const raw=row?.acceptedTransactions.find(t=>t.verboseData?.transactionId===op.transactionId);
      const out=raw?.outputs?.[op.index];
      check(out?.covenant!==undefined && out.covenantId==null,'PREVOUT');
    });
    hit=await acceptedAt(strict,op.transactionId,accepting);
  } catch (cause) {
    abortIfNeeded(signal);
    throw new Error('PREVOUT',{cause});
  }
  abortIfNeeded(signal);
  const tx=hit.tx,output=tx.outputs[op.index];
  // rusty-kaspa v2.1.0 Transaction::is_coinbase uses the reserved subnetwork.
  check(tx.subnetworkId!=='01'+'00'.repeat(19) && tx.inputs.length>0 && output.covenant===null,'COIN');
  const spk=spkText(output.scriptPublicKey);
  check(spk===w.spk && output.value>0n && output.value<=MAX_SOMPI,'UTXO');
  return {coin:{...op,amount:output.value.toString(),spk,isCoinbase:false,covenantId:null},
    source:'full',accepting:hit.accepting,anchor,observedAt:new Date().toISOString()};
}

// Manual choice is always rooted in a Full transaction. Also check the live
// set whenever possible, even if the user supplied an accepting block hash.
export async function selectPrevout(rpc,watch,op,options={}) {
  const w=readWatch(watch),target=point(op);
  const source=await historical(rpc,w,target,options);
  const live=await checkLivePrevout(rpc,w,target,source.coin);
  abortIfNeeded(options.signal);
  requireUsable(live);
  // A removal may have arrived during the separate address read.
  rpc.guardChain?.();
  return {...source,advanced:live.status==='unavailable',reason:live.reason??null};
}

export async function reviewSigned(rpc,raw,watch,options={}) {
  const w=readWatch(watch),op=signedOutpoint(raw),[input]=raw.inputs;
  abortIfNeeded(options.signal);
  const live=await checkLivePrevout(rpc,w,op,Object.hasOwn(input,'previousOutpoint') ? null : input);
  abortIfNeeded(options.signal);
  requireUsable(live);
  const advanced=live.status==='unavailable';
  const source=advanced || options.restore ? await historical(rpc,w,op,options) :
    {coin:live.coin,source:'live',accepting:null,observedAt:new Date().toISOString()};
  if (!advanced && options.restore) check(live.coin.amount===source.coin.amount && live.coin.spk===source.coin.spk,'UTXO');
  const verified=await verifySignedWithPrevout(raw,source.coin,w);
  abortIfNeeded(options.signal);
  rpc.guardChain?.();
  return {...verified,...source,advanced,reason:live.reason??null};
}
