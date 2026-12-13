// Disposable TN10 acceptance only. Use a dedicated empty tmpfs directory (mode 0700).
import {createRequire} from 'node:module';
import {createHash,randomBytes} from 'node:crypto';
import {realpathSync,statSync,writeFileSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {check,click,download,pick,wait,text,csp} from '../browser/browser.mjs';
export {check,click,download,pick,wait,text,csp};
process.umask(0o077);
for(const name of ['DEBUG','PWDEBUG','PLAYWRIGHT_DEBUG_LOG','DEBUG_FILE'])delete process.env[name];
const {chromium}=createRequire(import.meta.url)(process.env.SLH_PLAYWRIGHT || 'playwright');
export const scratch=process.env.SLH_TEST_DIR;
const n23=scratch?.startsWith('/dev/shm/slh-v012-');
export const reports=resolve(n23?'evidence/n23/tn10':'evidence/followup');
check(/^\/dev\/shm\/slh-v01[12]-[a-zA-Z0-9]+$/.test(scratch)&&realpathSync(scratch)===scratch);
const s=statSync(scratch);check(s.isDirectory()&&s.uid===process.getuid()&&!(s.mode&0o077));
export const read=name=>readFileSync(join(scratch,name));
export const save=(name,data)=>writeFileSync(join(scratch,name),data,{flag:'wx',mode:0o600});
export const sha=data=>createHash('sha256').update(data).digest('hex');
export const pins=n23?{cold:'9af9659358b1228c3fd8f5043cd395ae453ec996110191a257c5e0766d82506d',hot:'0456d4c6d5a9166c51f196e49554ecd04bad00996054fb8ae492b57747bb87a2'}:{cold:'3c4d5eae29196704a7e0f03872c44add455038be3b7601fe6fff2f5b31abc953',hot:'f6c6b16173287d25a0574e558997502b3e7d7fd562f77efda25b9a31a6e06e0f'};
export const now=()=>new Date().toISOString();
export async function launch(mode){
 const file=resolve(n23?'evidence/supply/candidate-v012/dist':'evidence/supply/candidate-v011/dist','slh-wallet-'+mode+'.html');check(sha(readFileSync(file))===pins[mode]);
 const cold=mode==='cold';check(cold||mode==='hot');
 return {url:pathToFileURL(file).href,browser:await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,downloadsPath:scratch,
 env:{HOME:scratch,TMPDIR:scratch,PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},
 args:['--disable-background-networking','--disable-component-update','--disable-sync','--disable-breakpad','--disable-quic',
 ...(cold?['--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:0','--proxy-bypass-list=<-loopback>']:[])]})};
}
export async function offline({browser,url}){
 const context=await browser.newContext({offline:true,acceptDownloads:true,serviceWorkers:'block'});
 await context.route(/.*/,r=>r.request().url()===url?r.continue():r.abort());
 await context.routeWebSocket(/.*/,socket=>socket.close());
 const page=await context.newPage();await page.goto(url);await wait(page,'start');await csp(page,true);
 return page.mainFrame();
}
export async function reopen(b){
 const p=await offline(b);const watch=JSON.parse(read('public.json'));
 await pick(p,'open',read('test.vault'));await wait(p,'login');check(await text(p,'loginAddress')===watch.address);
 await p.fill('#password',read('unlock').toString());await click(p,'loginGo');await wait(p,'account');
 check(await text(p,'lockState')==='Unlocked'&&await text(p,'address')===watch.address);
 check((await download(p,'watch')).equals(read('public.json')));return p;
}
export async function create(){
 const b=await launch('cold');let stage='startup';
 try{
  const p=await offline(b);stage='create';await click(p,'new');await click(p,'keyGo');await wait(p,'paper');
  const words=await p.locator('#words li').allTextContents();check(words.length===24);await click(p,'written');
  await p.fill('#phrase',words.join(' '));words.fill('');const pw=randomBytes(32).toString('hex');
  for(const f of ['#newPassword','#confirmPassword']) await p.fill(f,pw);
  await click(p,'keyGo');await wait(p,'account');stage='save';
  const vault=await download(p,'firstSave'),raw=await download(p,'watch'),watch=JSON.parse(raw);
  check(watch.network==='testnet-10'&&watch.contract==='slh-pay-v2'&&watch.address===await text(p,'address')&&watch.pk===JSON.parse(vault).pk);
  save('test.vault',vault);save('unlock',pw);save('public.json',raw);await p.page().context().close();
  stage='reopen';const fresh=await reopen(b);await click(fresh,'lockNow');check(await text(fresh,'lockState')==='Locked');await fresh.page().context().close();
  const report={time:now(),browser:b.browser.version(),html:pins.cold,network:watch.network,address:watch.address,spk:watch.spk,...(n23?{pk:watch.pk}:{}),createdSavedClosedReopenedLocked:true};
  writeFileSync(join(reports,'identity.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(report.address);
 }catch{console.error('FAIL',stage);process.exitCode=1;}finally{await b.browser.close();}
}
