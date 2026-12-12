// Read only public accepted records. No signing, native socket or broadcast in this check.
import {readFileSync} from 'node:fs';
import {info,uris,launch,connect,check,close,page,sleep} from './moto.mjs';
import {parseJson,jsonText} from '../../base/src/json.js';
import {txFromRpc,txToRpc} from '../../base/src/rpc-dto.js';
const load=name=>parseJson(readFileSync(`evidence/followup/${name}.json`,'utf8'));
const report={started:new Date().toISOString(),browser:info.Browser,checks:{},source:'Saved TN10 transaction with simulated unspent input, no live RPC',sha256:{hot:uris.hot.sha256,combined:uris.combined.sha256}};
async function verify(raw,entry,id){
 const $=id=>document.getElementById(id),pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const methods=[];let available=true;
 window.WebSocket=class {
  constructor(){this.readyState=1;queueMicrotask(()=>this.onopen?.());}
  close(){this.readyState=3;}
  send(data){const req=JSON.parse(data);methods.push(req.method);
   const params={getServerInfo:{networkId:'testnet-10',isSynced:true,hasUtxoIndex:true,virtualDaaScore:647639492},getBlockDagInfo:{network:'testnet-10'},getUtxosByAddresses:{entries:available?[entry]:[]},getSink:{sink:'ab'.repeat(32)}}[req.method];
   if(!params)throw Error();queueMicrotask(()=>this.onmessage?.({data:JSON.stringify({id:req.id,params})}));
  }
 };
 if(document.hidden||$('welcome').hidden)return {};
 const f=$('file');f.click=()=>{};$('importSigned').click();const d=new DataTransfer();d.items.add(new File([raw],'test.json',{type:'application/json'}));f.files=d.files;await f.onchange();
 const ok={imported:!$('broadcast').hidden&&$('address').textContent===entry.address};
 $('verify').click();for(let i=0;i<200&&$('approval').hidden;i++)await pause(100);
 ok.reconstruction=!$('approval').hidden&&$('paymentInfoDetails').textContent.includes(id)&&$('paymentInfo').textContent.includes('0.3 TKAS')&&$('paymentInfo').textContent.includes('0.2 TKAS');
 ok.requiresApproval=!$('send').disabled&&$('send').textContent.includes('Confirm broadcast')&&!methods.includes('submitTransaction');
 if(ok.reconstruction&&ok.requiresApproval){available=false;$('send').click();for(let i=0;i<80&&!$('notice').textContent.includes('Input unavailable');i++)await pause(100);}
 ok.rejectedSpentInput=$('approval').hidden&&$('send').disabled&&$('notice').textContent.includes('Input unavailable')&&methods.filter(x=>x==='getUtxosByAddresses').length===2;
 ok.noSubmission=!methods.includes('submitTransaction');return {ok,methods};
}
async function modes(){
 const $=id=>document.getElementById(id),frame=()=>document.querySelector('iframe'),doc=()=>frame()?.contentDocument;
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const until=async fn=>{for(let i=0;i<500;i++){if(fn())return;await delay(100);}throw Error();};
 const d=doc(),elem=id=>d.getElementById(id),click=id=>elem(id).click();
 const state={};let stopped=0;const W=frame().contentWindow.Worker.prototype,terminate=W.terminate;
 W.terminate=function(){stopped++;return terminate.call(this);};
 click('new');click('keyGo');await until(()=>!elem('paper').hidden);const words=[...elem('words').children].map(x=>x.textContent);click('written');elem('phrase').value=words.join(' ');
 elem('newPassword').value=elem('confirmPassword').value=Array.from(crypto.getRandomValues(new Uint8Array(28))).join('-');click('keyGo');await until(()=>!elem('account').hidden&&!$('hot').disabled);
 const address=elem('address').textContent,prior=stopped,original=frame();state.unlocked=elem('lockState').textContent==='Unlocked';
 const originalFrame=frame().contentWindow;let bounded=false,publicOnly=false;
 window.addEventListener('message',e=>{if(e.source===frame()?.contentWindow&&e.data?.mobileAudit===true)publicOnly=true;});
 window.addEventListener('message',e=>{if(e.source===originalFrame&&e.data?.event==='switch'&&e.data?.mode==='cold')bounded=true;},true);
 click('toBalance');await until(()=>frame()!==original&&!$('cold').disabled);state.terminated=stopped>prior;state.sandboxed=bounded&&!original.isConnected&&frame().hasAttribute('sandbox')&&!frame().sandbox.contains('allow-same-origin');
 await delay(500);state.publicHandoff=publicOnly;
 $('cold').click();await until(()=>doc()?.querySelector('#account')?.hidden===false);
 state.sameAddress=doc().getElementById('address').textContent===address;state.locked=doc().getElementById('lockState').textContent==='Locked';doc().getElementById('clear').click();return state;
}
let stage='hot',c;
try{
 for(const k of ['hot','combined']){
  stage=k;for(let i=0;i<6&&await page(k);i++){await close(k);await sleep(400);}launch(k);await sleep(2800);c=await connect(k);
  if(k==='hot'){
   const m=load('spend-1-accepted'),tx=txFromRpc(load('repeat-vector-10.kaspa.green-1').acceptedTransaction);
   const entry={address:load('identity').address,outpoint:tx.inputs[0].previousOutpoint,utxoEntry:{amount:m.input.amount,scriptPublicKey:m.input.spk,blockDaaScore:647636816,isCoinbase:false,covenantId:null}};
   const r=await c.ev(`(${verify})(${JSON.stringify(jsonText(txToRpc(tx)))},${jsonText(entry)},'${m.txid}')`);
   report.methods=r.methods;report.checks.hot=r.ok;check(r.ok&&Object.values(r.ok).every(Boolean));
  }else{
   await c.rpc('Page.enable');
   await c.rpc('Page.addScriptToEvaluateOnNewDocument',{source:`
    if(parent!==window) addEventListener('message',event=>{
      if(event.source!==parent||event.data?.event!=='enter'||!document.body?.classList.contains('online'))return;
      const d=event.data.data,w=d?.watch;
      const mobileAudit=!!w&&Object.keys(d).sort().join(' ')==='journal signed watch'&&d.signed===null&&d.journal===null&&
        Object.keys(w).sort().join(' ')==='address contract experimental network pk spk'&&w.network==='testnet-10'&&w.contract==='slh-pay-v2'&&w.experimental===true&&
        /^kaspatest:[a-z0-9]+$/.test(w.address)&&/^[a-f0-9]{64}$/.test(w.pk)&&/^[a-f0-9]{74}$/.test(w.spk);
      parent.postMessage({mobileAudit},'*');
    });`});
   const r=await c.ev(`(${modes})()`);report.checks.combined=r;check(r&&Object.values(r).every(Boolean));
  }
  c.ws.close();await close(k);
 }
 report.status='PASS';
}catch(e){console.error(e.name,e.stack?.match(/moto-modes\.mjs:\d+:\d+/g));report.failed=stage;report.status='FAIL';process.exitCode=1;}
finally{c?.ws.close();report.finished=new Date().toISOString();console.log(JSON.stringify(report,null,2));}
