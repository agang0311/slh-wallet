// Run only on a dedicated test device with the three hash-named pages already open.
// All ephemeral credentials, ciphertext and signing data stay inside the local test page.
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {encodeAddress} from '../../base/src/address.js';
const [dir,port,media]=process.argv.slice(2);
const assert=v=>{if(!v) throw Error('check failed');};
if(import.meta.main)assert(/^\d+$/.test(port)&&/^\d+$/.test(media));
const adb=(...args)=>execFileSync('adb',['shell',...args],{encoding:'utf8'}).trim();
const files={},report={started:new Date().toISOString(),status:'FAIL',checks:{},sha256:{},
  limits:['Synthetic in-page File imports and captured download Blobs','No OS save/reopen assertion','No live RPC or submission']};
let step='device';
const api=async suffix=>(await fetch(`http://127.0.0.1:${port}/json/${suffix}`)).json();
async function run(url,fn) {
  const targets=(await api('list')).filter(t=>t.url===url && t.title.startsWith('SLH Wallet 0.1.1'));
  assert(targets.length>=1);
  const ws=new WebSocket(targets[0].webSocketDebuggerUrl);
  const timer=setTimeout(()=>ws.close(),240000);
  try {
    await new Promise((yes,no)=>{ws.onopen=yes;ws.onerror=no;});
    const evaluate=expression=>new Promise((yes,no)=>{
      ws.onclose=no;
      ws.onmessage=e=>{const r=JSON.parse(e.data); if(r.id===1) r.result?.exceptionDetails||!r.result?no(Error('evaluation failed')):yes(r.result.result.value);};
      ws.send(JSON.stringify({method:'Runtime.evaluate',id:1,params:{expression,returnByValue:true,awaitPromise:true}}));
    });
    const origin=await evaluate(`[location.href,document.title,document.hidden]`);
    assert(origin[0]===url&&origin[1].startsWith('SLH Wallet 0.1.1'));
    await fn(evaluate,origin[2]);
  } finally { clearTimeout(timer); ws.close(); }
}
// No values from the page are logged except the allowlisted booleans below.
export async function cold(recipient,extended=false) {
  const $=id=>document.getElementById(id),ok=v=>{if(!v) throw Error();};
  const click=id=>$(id).click(), text=id=>$(id).textContent;
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async id=>{for(let n=0;n<1200;n++){if(!$(id).hidden)return;await sleep(100);}throw Error();};
  const result={}; let stage='startup';
  const original=HTMLAnchorElement.prototype.click,chooser=HTMLInputElement.prototype.click;
  const create=URL.createObjectURL;
  try {
    ok(!document.hidden&&!$('start').hidden&&text('security').includes('check passed'));
    result.offlineStartup=true;
    stage='connectCsp'; let blocked=false;
    document.addEventListener('securitypolicyviolation',e=>{if(e.effectiveDirective==='connect-src'&&e.disposition==='enforce')blocked=true;});
    try{await fetch('data:text/plain,local');}catch{}
    await sleep(300);ok(blocked); result[stage]=true;
    let last;
    URL.createObjectURL=function(blob){if(blob.type==='application/json')last=blob;return create.call(URL,blob);};
    HTMLAnchorElement.prototype.click=function(){ok(this.href.startsWith('blob:'));};
    HTMLInputElement.prototype.click=function(){ok(this.type==='file');};
    const save=async id=>{last=null;click(id);return JSON.parse(await last.text());};
    const pick=async(id,...objects)=>{
      const dt=new DataTransfer();objects.forEach((x,i)=>dt.items.add(new File([JSON.stringify(x)],`sample-${i}.json`,{type:'application/json'})));
      click(id);$('importFile').files=dt.files;await $('importFile').onchange();
    };
    const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,'0')).join('');
    stage='generateAndBackup'; click('new');click('keyGo');await wait('paper');
    const words=[...$('words').children].map(e=>e.textContent);ok(words.length===24);click('written');
    const password=random(),pass=random();
    async function setup(pw){$('phrase').value=words.join(' ');$('pass').value=$('pass2').value=pass;
      $('newPassword').value=$('confirmPassword').value=pw;click('keyGo');await wait('account');
      ok(text('lockState')==='Unlocked');return save('firstSave');}
    const vault=await setup(password),w=await save('watch');ok(vault.pk===w.pk);result[stage]=true;
    stage='restoreNewPassword';click('clear');click('restore');const again=await setup(random());
    ok(again.pk===w.pk&&again.ciphertext!==vault.ciphertext&&text('address')===w.address);result[stage]=true;
    stage='manualLock';click('lockNow');ok(text('lockState')==='Locked');click('clear');result[stage]=true;
    for(const bad of ['wrongPassword','tamperedFile']){
      stage=bad;const altered={...vault,ciphertext:(vault.ciphertext[0]==='0'?'1':'0')+vault.ciphertext.slice(1)};
      await pick('open',bad==='wrongPassword'?vault:altered);ok(!$('login').hidden);
      $('password').value=bad==='wrongPassword'?random():password;click('loginGo');await wait('login');
      ok(/wrong password|damaged/i.test(text('notice'))&&$('account').hidden);click('cancelLogin');result[stage]=true;
    }
    if(extended){
      stage='wrongWatch';click('clear');await pick('observe',w);ok(text('lockState')==='Watch only');
      await pick('openLogin',{...vault,pk:'11'.repeat(32)});
      ok($('login').hidden&&text('lockState')==='Watch only'&&text('address')===w.address&&text('notice').includes('does not match'));
      click('clear');result[stage]=true;
    }
    stage='unlockFromBlob';await pick('open',vault);$('password').value=password;click('loginGo');await wait('account');
    ok(text('lockState')==='Unlocked'&&text('address')===w.address);result[stage]=true;
    const tx=n=>({version:1,lockTime:'0',gas:'0',subnetworkId:'00'.repeat(20),payload:'',
      inputs:[{transactionId:random()+random().slice(0,16),index:n,amount:n?'55000000':'100000000',sequence:'0',spk:w.spk,signatureScript:'',computeBudget:400}],
      outputs:[{amount:n?'35000000':'30000000',spk:'000020'+'11'.repeat(32)+'ac',covenant:null},...n?[]:[{amount:'50000000',spk:w.spk,covenant:null}]]});
    const drafts=[tx(0),tx(1)];stage='drafts';await pick('loadDraft',...drafts);ok(!$('check').hidden);result[stage]=true;
    stage='cancelSigning';click('sign');ok(!$('wait').hidden);click('stop');await sleep(300);
    ok($('result').hidden&&text('lockState')==='Locked');result[stage]=true;
    stage='unlockReview';click('sign');$('password').value=password;click('loginGo');await wait('check');result[stage]=true;
    if(extended){
      stage='clockJumpDuringSigning';click('sign');ok(!$('wait').hidden);
      const now=Date.now;
      try {Date.now=()=>now()+3600000;await sleep(1400);
        ok($('result').hidden&&text('lockState')==='Locked'&&$('wait').hidden);
      }finally{Date.now=now;}
      result[stage]=true;
      stage='unlockAfterTimeout';click('sign');$('password').value=password;click('loginGo');await wait('check');result[stage]=true;
    }
    for(let n=0;n<2;n++){
      stage=n?'singleApproval':'changeApproval';ok(!$('check').hidden&&$('result').hidden&&text('details').includes(recipient));
      click('sign');await wait('result');const out=await save('vmFile');
      ok(out.inputs[0].signatureScript.length===179246&&out.inputs[0].transactionId===drafts[n].inputs[0].transactionId&&JSON.stringify(out.outputs)===JSON.stringify(drafts[n].outputs));
      click('finish');result[stage]=true;
    }
    stage='readyForRealBackground';ok(text('lockState')==='Unlocked');result[stage]=true;
    if(extended){
      stage='signingBeforeBackground';await pick('loadDraft',tx(0));await wait('check');
      click('sign');ok(!$('wait').hidden&&$('result').hidden);result[stage]=true;
    }
    return {result};
  }catch{click('clear');return {result,failed:stage};}
  finally{URL.createObjectURL=create;HTMLAnchorElement.prototype.click=original;HTMLInputElement.prototype.click=chooser;}
}
if(import.meta.main){
try {
  const info=await api('version');assert(info['Android-Package']==='com.zui.browser');
  report.browser=info.Browser;report.android=adb('getprop','ro.build.version.release');report.model=adb('getprop','ro.product.model');
  for(const suffix of ['-hot','-cold','']){
    const name=`slh-wallet${suffix}.html`,hash=createHash('sha256').update(readFileSync(join(dir,name))).digest('hex');
    const path=`/sdcard/Download/audit-${hash.slice(0,10)}-${name}`;
    assert(adb('sha256sum',path).split(' ')[0]===hash);files[suffix]='file://'+path;report.sha256[name]=hash;
  }
  const content=`content://media/external/file/${media}`;
  assert(adb('content','query','--uri',content,'--projection','_display_name').endsWith(files['-cold'].split('/').pop()));
  for(const [suffix,expr] of [['-cold',`document.querySelector('#security').textContent.includes('check passed')`],['-hot',`!document.querySelector('#welcome').hidden&&document.querySelector('#node').options.length>0`],['',`document.querySelector('iframe').contentDocument.querySelector('#security').textContent.includes('check passed')`]]){
    step='fileStartup'+suffix;await run(files[suffix],async ev=>assert(await ev(expr)));report.checks[step]=true;
  }
  step='content';const recipient=encodeAddress(0,new Uint8Array(32).fill(17),'kaspatest');
  const testUrl=process.argv[5]==='file'?files['-cold']:content;
  report.testUrlScheme=testUrl.split(':')[0];step='openTestPage';
  await run(testUrl,async (ev,hidden)=>{
    assert(!hidden);
    const r=await ev(`(${cold})('${recipient}')`); Object.assign(report.checks,r.result);
    if(r.failed){step=r.failed;throw Error();}
    step='realBackgroundLock';
    adb('am','start','-a','android.intent.action.VIEW','-d',files['-hot'],'-t','text/html','-p','com.zui.browser');
    await sleep(1800);
    assert(await ev(`document.hidden && document.querySelector('#lockState').textContent==='Locked' && document.querySelector('#notice').textContent.includes('background')`));
    await ev(`document.querySelector('#clear').click()`);report.checks[step]=true;
  });
  report.status='PASS';
} catch { report.failed=step;process.exitCode=1; }
report.finished=new Date().toISOString();console.log(JSON.stringify(report,null,2));
}
