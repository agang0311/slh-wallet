// Disposable vault. Use Chrome's real download and Android DocumentsUI. No file injection.
import {work,info,uris,page,launch,close,connect,inspect,check,adb,sh,sleep} from './moto.mjs';
import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const report={started:new Date().toISOString(),browser:info.Browser,scheme:'content:',checks:{},startup:{},sha256:{}};
let step='startup',c,path,hash;
const stage=k=>{step=k;console.error(k);};
async function create(pw){
 const $=id=>document.getElementById(id),click=id=>$(id).click();
 const wait=async id=>{for(let i=0;i<350;i++){if(!$(id).hidden)return;await new Promise(r=>setTimeout(r,100));}throw Error();};
 if(document.hidden||$('start').hidden||!$('security').textContent.includes('check passed'))return;
 click('new');click('keyGo');await wait('paper');const phrase=[...$('words').children].map(li=>li.textContent).join(' ');click('written');$('phrase').value=phrase;
 $('newPassword').value=$('confirmPassword').value=pw;click('keyGo');await wait('account');click('lockNow');return $('address').textContent;
}
const pauseUntil=async(fn,n=25)=>{for(let i=0;i<n;i++){if(await fn())return;await sleep(450);}throw Error('timeout');};
function picker(name){
 const xml=adb('exec-out','uiautomator','dump','/dev/tty');
 const nodes=[...xml.matchAll(/<node [^>]+>/g)].map(m=>m[0]);
 const docs=nodes.filter(s=>/package="com\.(android|google\.android)\.documentsui"/.test(s));
 const n=docs.filter(s=>s.includes(`text="${name}"`)&&s.includes('enabled="true"'));
 if(!n.length){
   const downloads=docs.find(s=>/text="(下载|Downloads)"/.test(s)&&s.includes('id/title"'));
   const drawer=docs.find(s=>/content-desc="(显示根目录|Show roots)"/.test(s));
   const button=downloads||(!docs.some(s=>/text="(下载|Downloads)"/.test(s))&&drawer);
   if(button){const b=button.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);check(b);sh('input','tap',String(Math.floor((+b[1]+ +b[3])/2)),String(Math.floor((+b[2]+ +b[4])/2)));}
   return false;
 }
 if(n.length!==1)return false;
 const m=n[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);check(m);
 sh('input','tap',String(Math.floor((+m[1]+ +m[3])/2)),String(Math.floor((+m[2]+ +m[4])/2)));return true;
}
try{
 report.model=sh('getprop','ro.product.model');report.android=sh('getprop','ro.build.version.release');
 for(const k of ['legacy','combined','hot','cold']){
  report.sha256[k]=uris[k].sha256;const s=report.startup[k]=await inspect(k);check(s.state==='complete'&&!s.guard&&(k==='hot'?s.online:s.selfCheck&&s.started));
 }
 report.checks.startup=true;
 stage('newLockedAccount');const pw=randomBytes(24).toString('hex');c=await connect('cold');
 const address=await c.ev(`(${create})('${pw}')`);check(/^kaspatest:[a-z0-9]{60,68}$/.test(address));
 check(await c.ev(`document.querySelector('#lockState').textContent==='Locked'`));report.checks[step]=true;
 const name=`slh-${address.slice(-10)}.wallet.json`;path='/sdcard/Download/'+name;
 check(sh(`if test -e ${path}; then echo present; fi`)==='');
 stage('chromeDownload');await c.tap('saveVault');
 await pauseUntil(()=>sh(`if test -f ${path}; then echo found; fi`)==='found',50);
 hash=sh('sha256sum',path).split(' ')[0];check(/^[a-f0-9]{64}$/.test(hash));writeFileSync(work+'cleanup-'+name+'.json',JSON.stringify({path,hash}),{mode:0o600});
 report.checks[step]=true;
 stage('closeAllTestColdTabs');c.ws.close();for(let i=0;i<5&&await page('cold');i++){await close('cold');await sleep(600);}check(!await page('cold'));report.checks[step]=true;
 stage('freshTab');launch('cold');await sleep(2800);c=await connect('cold');check(await c.ev(`!document.hidden&&!document.querySelector('#start').hidden`));report.checks[step]=true;
 stage('androidFilePicker');await c.tap('open');await sleep(2000);await pauseUntil(()=>picker(name),7);report.checks[step]=true;
 stage('addressFromSelectedFile');await pauseUntil(()=>c.ev(`!document.querySelector('#login').hidden&&document.querySelector('#loginAddress').textContent==='${address}'`));report.checks[step]=true;
 stage('unlockSameAddress');await c.ev(`(()=>{document.querySelector('#password').value='${pw}'; document.querySelector('#loginGo').click();})()`);
 await pauseUntil(()=>c.ev(`!document.querySelector('#account').hidden&&document.querySelector('#lockState').textContent==='Unlocked'&&document.querySelector('#address').textContent==='${address}'`),60);report.checks[step]=true;
 stage('realBackgroundLock');launch('hot');await sleep(1800);check(await c.ev(`document.hidden&&document.querySelector('#lockState').textContent==='Locked'&&document.querySelector('#notice').textContent.includes('background')`));report.checks[step]=true;
 report.status='PASS';
}catch{report.status='FAIL';report.failed=step;process.exitCode=1;}
finally{
 c?.ws.close();if(hash&&sh('sha256sum',path).startsWith(hash)){sh('rm',path);report.removedDisposableDownload=sh(`if test -e ${path}; then echo present; fi`)==='';}
 report.finished=new Date().toISOString();console.log(JSON.stringify(report,null,2));
}
