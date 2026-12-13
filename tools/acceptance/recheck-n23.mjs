// Read-only check of the three recorded 0.1.2 TXIDs. Persist just their selected-chain Full records.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {JsonRpcClient} from '../../base/src/rpc.js';
import {assertNodeNetwork} from '../../base/src/node-identity.js';
import {TN10} from '../../base/src/networks.js';
import {acceptedAt} from '../../base/src/acceptance.js';
import {jsonText,parseJson} from '../../base/src/json.js';
import {spkText} from '../../base/src/spk.js';
import {check} from '../browser/browser.mjs';
const root='evidence/n23/tn10';
const load=n=>parseJson(readFileSync(join(root,n+'.json'),'utf8'));
const wallet=load('identity'),fund=load('funding');
const observed=[{txid:fund.txid,accepting:fund.primaryVerification.acceptingBlock},load('spend-1-accepted'),load('spend-2-accepted')];
const [,,out]=process.argv;check(/^[a-z0-9-]+$/.test(out));
async function observe(url){
 const rpc=new JsonRpcClient({url,timeoutMs:30000});
 const answer={node:url,rows:[]};
 try{
  answer.info=await assertNodeNetwork(rpc,'testnet-10');
  for(const [i,p] of observed.entries()){
   let selected,full;
   for(let n=0;n<10;n++)try{
    const capture={withChainRead:(fn,watch=null)=>rpc.withChainRead(view=>fn({
     watch:view.watch,
     async call(method,params){
      const reply=await view.call(method,params);
      if(method==='getVirtualChainFromBlockV2'&&params.dataVerbosityLevel==='Full'){
       const row=reply.chainBlockAcceptedTransactions.find(r=>r.chainBlockHeader.hash===p.accepting);
       const raw=row?.acceptedTransactions.find(t=>t.verboseData?.transactionId===p.txid);
       if(raw)selected={query:params,chainBlockHeader:row.chainBlockHeader,acceptedTransaction:raw};
      }
      return reply;
     }
    }),watch)};
    full=await acceptedAt(capture,p.txid,p.accepting);break;
   }catch(e){(answer.retries??=[]).push({i,code:e.code??e.name});if(n===9)throw e;await new Promise(r=>setTimeout(r,450));}
   check(selected&&full.txid===p.txid&&full.accepting===p.accepting);
   if(i===0){check(spkText(full.tx.outputs[0].scriptPublicKey)===wallet.spk&&full.tx.outputs[0].value===100000000n&&spkText(full.tx.outputs[1].scriptPublicKey)===fund.input.spk);}
   else{
    const prior=load(`spend-${i}-${new URL(p.nodes[0].url).hostname}`);
    check(equal(parseJson(jsonText(full.tx)),prior.tx)&&full.inputs[0].value===BigInt(p.input.amount));
   }
   const {tx,inputs,...meta}=full;const utc=new Date().toISOString();answer.rows.push({...meta,utc});
   writeFileSync(join(root,`${out}-${new URL(url).hostname}-${i}.json`),jsonText({url,utc,...selected})+'\n',{flag:'wx'});
  }
  const balance=await rpc.call('getUtxosByAddresses',{addresses:[wallet.address]});
  answer.remainingEntries=balance.entries.length;answer.utc=new Date().toISOString();answer.status='PASS';
 }catch(e){answer.status='BLOCKED';answer.error=e.code??e.name;}finally{rpc.close();}
 return answer;
}
const nodes=await Promise.all([TN10.nodes[0],TN10.nodes[3],TN10.nodes[4]].map(observe));
const passed=nodes.filter(n=>n.status==='PASS'&&n.remainingEntries===0).length;
console.log(jsonText({nodes,passed}));check(passed===3);
