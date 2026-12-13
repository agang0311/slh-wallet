// Explicit opt-in probe. No input address, arbitrary method, credential or write path.
import {encodeAddress} from '../../base/src/address.js';
import {TN10} from '../../base/src/networks.js';
import {assertNodeNetwork} from '../../base/src/node-identity.js';
import {rpcUint} from '../../base/src/rpc-dto.js';
import {JsonRpcClient} from '../../base/src/rpc.js';

const address=encodeAddress(8,new Uint8Array(32).fill(0x32),'kaspatest');
const report={started:new Date().toISOString(),address,network:TN10.networkId,
  fixture:'synthetic P2SH, 32 bytes of 0x32',nodes:[]};
for(const url of TN10.nodes) {
  const result={url,status:'BLOCKED',methods:[],notifications:0};
  report.nodes.push(result);
  const client=new JsonRpcClient({url,timeoutMs:8000,maxFrameChars:65536,
    allowedMethods:['getServerInfo','getBlockDagInfo','subscribe','getUtxosByAddresses','unsubscribe']});
  client.addEventListener('utxos-changed',()=>result.notifications++);
  try {
    const info=await assertNodeNetwork(client,TN10.networkId);
    result.methods.push('getServerInfo','getBlockDagInfo');
    result.serverVersion=info.serverVersion.slice(0,64);
    const ack=await client.subscribeUtxosChanged([address]);
    rpcUint(ack.id);
    result.methods.push('subscribe');
    const {entries}=await client.call('getUtxosByAddresses',{addresses:[address]});
    if(!Array.isArray(entries)) throw Error('UTXO');
    result.count=entries.length;
    result.methods.push('getUtxosByAddresses');
    await client.unsubscribeUtxosChanged([address]);
    result.methods.push('unsubscribe');
    result.status='PASS';
  } catch(error) {result.error=error.message.slice(0,120);}
  finally { client.close(); }
  if(result.status==='PASS') break;
}
report.status=report.nodes.some(r=>r.status==='PASS')?'PASS':'BLOCKED';
report.finished=new Date().toISOString();
console.log(JSON.stringify(report,null,2));
if(report.status!=='PASS') process.exitCode=1;
