// Run the identical offline workload on a fresh desktop file: or Moto content: page.
import {installCoinStress} from '../../slh-wallet/web/coin-sync-stress.mjs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {strict as assert} from 'node:assert';
const moto=process.argv[2]==='moto', android=moto?await import('../acceptance/moto.mjs'):null;
const file=resolve(process.argv[2]||'slh-wallet','slh-wallet-hot.html');
const browser=moto?null:await createRequire(import.meta.url)(process.env.SLH_PLAYWRIGHT||'playwright').chromium.launch({executablePath:'/usr/bin/chromium',args:['--enable-precise-memory-info']});
const report={date:new Date().toISOString(),status:'FAIL',mode:moto?'XT2301-5 content:':'desktop file:',
  version:moto?android.info.Browser:browser.version(),sha256:moto?android.uris.hot.sha256:createHash('sha256').update(readFileSync(file)).digest('hex'),
  scope:'Synthetic address replies. Peak sampled performance.memory is main-realm only, excludes Worker and process RSS. Frame gaps include fixture delivery. No node requests.',runs:[]};
async function run(count,install) {
  const $=id=>document.getElementById(id),sleep=n=>new Promise(r=>setTimeout(r,n));
  for(let n=0;n<300 && !$('journalCount').textContent;n++)await sleep(20);
  if(document.hidden || !$('journalCount').textContent) throw Error('startup');
  const watch=install(count),picker=$('file');picker.click=()=>{};$('importWatch').click();
  const data=new DataTransfer();data.items.add(new File([JSON.stringify(watch)],'watch.json',{type:'application/json'}));picker.files=data.files;await picker.onchange();
  coinStress.run();
  for(let n=0;n<1500 && $('refresh').disabled;n++)await sleep(20);
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  return {...coinStress.finish(),storage:$('storageMode').textContent};
}
try {
  for(const count of [10000,10001,50000,100000]) {
    const source=`(${run})(${count},${installCoinStress})`;
    let r;
    if(moto) {
      const {launch,page,close,sleep,connect}=android;
      for(let i=0;i<5&&await page('hot');i++){await close('hot');await sleep(450);}
      launch('hot');await sleep(2500);const c=await connect('hot');
      try{r=await c.ev(source);}finally{c.ws.close();await close('hot');}
    } else {
      const context=await browser.newContext({offline:true});const p=await context.newPage();
      await p.goto(pathToFileURL(file).href);r=await p.evaluate(source);await context.close();
    }
    report.runs.push(r);assert.equal(r.denied,0);assert.ok(r.frameBytes>0);
    if(count===10000){assert.equal(r.balance,'10000');assert.equal(r.options,100);}
    else {assert.equal(r.balance,'—');assert.equal(r.options,0);assert.match(r.notice,/size limit/);}
  }
  report.status='PASS';
}finally{await browser?.close();console.log(JSON.stringify(report,null,2));}
