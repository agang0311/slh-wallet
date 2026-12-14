// Only public values cross the boundary. Each operation gets its own channel.
import {chain,endpoint} from '../endpoints.js';
import {network} from '../domain.js';
import {mainnet} from '../profile.js';
import {check,abortIfNeeded} from '../../../base/src/bytes.js';
import {readWatch} from '../payment.js';
export const nodes=chain.nodes;

export function request(node,data,signal) {
  abortIfNeeded(signal);
  check(endpoint(node)===node && !document.hidden,'NETWORK');
  const message={network,node,action:data.action};
  if (['balance','input','submit'].includes(data.action)) message.watch=readWatch(data.watch);
  switch (data.action) {
    case 'probe':
    case 'fee':
    case 'balance': break;
    case 'history': message.address=data.address; message.offset=data.offset; break;
    case 'status': message.txid=data.txid; break;
    case 'input': message.op={transactionId:data.coin.transactionId,index:data.coin.index}; break;
    case 'submit': Object.assign(message,{wire:data.wire,expires:data.expires,txid:data.txid}); break;
    default: throw new Error('NETWORK');
  }
  return new Promise((resolve,reject)=>{
    const frame=document.createElement('iframe');
    frame.setAttribute('sandbox','allow-scripts');
    frame.setAttribute('allow',"camera 'none'; microphone 'none'; publickey-credentials-get 'none'; publickey-credentials-create 'none'");
    frame.hidden=true;
    frame.referrerPolicy='no-referrer';
    const {port1,port2}=new MessageChannel();
    const cancel=()=>finish('CANCELLED');
    let ready=false,done=false;
    const setup=setTimeout(()=>finish('RELAY_START'),12000);
    const timer=setTimeout(()=>finish('RPC_TIMEOUT'),60000);
    function finish(error,result) {
      if (done) return;
      done=true; clearTimeout(setup); clearTimeout(timer); signal.removeEventListener('abort',cancel);
      port1.close(); frame.remove();
      if (error) reject(new Error(error)); else resolve(result);
    }
    signal.addEventListener('abort',cancel,{once:true});
    port1.onmessage=({data})=>{
      if (data?.ready===true) { ready=true; clearTimeout(setup); return; }
      if (!ready) return finish('RELAY_PROTOCOL');
      finish(data?.error,data?.result);
    };
    frame.onerror=()=>finish('RELAY_LOAD');
    port1.onmessageerror=()=>finish('RELAY_PROTOCOL');
    frame.onload=()=>{
      frame.onload=null;
      if (done || signal.aborted) return;
      try { frame.contentWindow.postMessage(message,'*',[port2]); }
      catch { finish('RELAY_SEND'); }
    };
    frame.src=mainnet?'./mainnet-relay.html':'./relay.html';
    document.body.append(frame);
  });
}
