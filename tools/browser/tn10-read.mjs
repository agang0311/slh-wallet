// Read-only live hot-page smoke check. Public synthetic baseline, no signing key.
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {TN10} from '../../base/src/networks.js';
const {chromium}=createRequire(import.meta.url)(process.env.SLH_PLAYWRIGHT || 'playwright');
const file=resolve(join(process.argv[2],'slh-wallet-hot.html'));
const disposable=process.argv[3]==='--disposable';
const {pk,spk,address}=disposable?JSON.parse(readFileSync('evidence/n23/tn10/identity.json','utf8')):
  JSON.parse(readFileSync(new URL('../../slh-wallet/web/v2-baseline.json',import.meta.url)))[1];
const watch={pk,address,spk,network:'testnet-10',contract:'slh-pay-v2',experimental:true};
const report={started:new Date().toISOString(),sha256:createHash('sha256').update(readFileSync(file)).digest('hex'),
  network:watch.network,fixture:disposable?'0.1.2 disposable public watch, read only':'public V2 baseline 1, no private key',denied:0,nodes:[]};
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--disable-background-networking','--disable-sync']});
try {
  for (const url of [TN10.nodes[0],TN10.nodes[3],TN10.nodes[4]]) {
    const context=await browser.newContext({serviceWorkers:'block'});
    const result={url,methods:[],status:'BLOCKED'};report.nodes.push(result);
    await context.route(/.*/,r=>r.request().url()===pathToFileURL(file).href?r.continue():r.abort());
    await context.routeWebSocket(/.*/,socket=>{
      if(socket.url()!==url){report.denied++;return socket.close();}
      const node=socket.connectToServer();
      socket.onMessage(raw=>{
        const {method,params}=JSON.parse(raw);
        const expected=method==='getUtxosByAddresses'?{addresses:[address]}:{};
        if(!['getServerInfo','getBlockDagInfo','getUtxosByAddresses','getFeeEstimate'].includes(method)||JSON.stringify(params)!==JSON.stringify(expected)){
          report.denied++;return socket.close();
        }
        result.methods.push(method);node.send(raw);
      });
      node.onMessage(raw=>{
        const {params}=JSON.parse(raw);
        if(params?.networkId==='testnet-10'&&typeof params.serverVersion==='string'&&/^[\d.]+$/.test(params.serverVersion))result.version=params.serverVersion;
        socket.send(raw);
      });
    });
    try {
      const page=await context.newPage();page.setDefaultTimeout(20000);
      await page.goto(pathToFileURL(file).href);
      const chooser=page.waitForEvent('filechooser');await page.click('#importWatch');
      await (await chooser).setFiles({name:'watch.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(watch))});
      await page.waitForSelector('#account');await page.selectOption('#node',url);await page.click('#refresh');
      await page.waitForFunction(()=>/Request complete|Request stopped/.test(document.querySelector('#connection').textContent));
      result.count=(await page.textContent('#count')).match(/^\d+ UTXOs/)?.[0];
      result.normal=(await page.textContent('#estimate')).match(/[\d.]+ sompi\/g/)?.[0];
      if(result.count&&result.normal&&result.version&&result.methods.join(',')==='getServerInfo,getBlockDagInfo,getUtxosByAddresses,getFeeEstimate')result.status='PASS';
    } finally {await context.close();}
  }
} finally {
  await browser.close();report.finished=new Date().toISOString();
  report.status=report.denied?'FAIL':report.nodes.some(n=>n.status==='PASS')?'PASS':'BLOCKED';
  console.log(JSON.stringify(report,null,2));if(report.status!=='PASS')process.exitCode=1;
}
