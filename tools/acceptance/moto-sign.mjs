import {cold} from '../browser/android.mjs';
import {encodeAddress} from '../../base/src/address.js';
import {info,uris,launch,connect,check,close,page,sleep} from './moto.mjs';
const report={started:new Date().toISOString(),browser:info.Browser,sha256:uris.cold.sha256,checks:{},scheme:'content:',limits:['In-page synthetic files and intercepted downloads','Simulated clock jump, real background while signing','No live RPC']};let stage='start',c;
try{
 for(let i=0;i<4&&await page('cold');i++){await close('cold');await sleep(600);}
 launch('cold');await sleep(3000);c=await connect('cold');
 const result=await c.ev(`(${cold})('${encodeAddress(0,new Uint8Array(32).fill(17),'kaspatest')}',true)`);
 report.checks=result.result;if(result.failed){stage=result.failed;throw Error();}
 stage='backgroundDuringSign';launch('hot');await sleep(2000);
 check(await c.ev(`document.hidden&&document.querySelector('#lockState').textContent==='Locked'&&document.querySelector('#notice').textContent.includes('background')&&document.querySelector('#result').hidden`));report.checks[stage]=true;
 report.status='PASS';
}catch{report.failed=stage;report.status='FAIL';process.exitCode=1;}
finally{if(c){await c.ev(`document.querySelector('#clear').click()`).catch(()=>{});c.ws.close();}report.finished=new Date().toISOString();console.log(JSON.stringify(report,null,2));}
