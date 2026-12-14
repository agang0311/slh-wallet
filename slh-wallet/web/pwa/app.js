import encodeQR from 'qr';
import {mainnet} from '../profile.js';
import {networkKey} from '../domain.js';
import {t,label,changeLanguage} from './i18n.js';
import {localizeMarkup} from './markup.js';
import {check,ascii,abortIfNeeded} from '../../../base/src/bytes.js';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex,hexToBytes} from '@noble/hashes/utils.js';
import {readVault} from '../vault-format.js';
import {readWatch,watchOf} from '../payment.js';
import {initWords,resetWords,phraseBytes} from './words.js';
import {localWallet,passwordBytes,signer} from './local.js';
import {canUsePasskey,createCredential,bindCredential,unlockCredential} from './passkey.js';
import {android,connectNative,nativeCall,fileDialog,pickFile,removeNativeKey} from './device.js';
import {installApp} from './install.js';
import {forgetTotal} from './funds.js';
import {payments} from './payments.js';
import {$,text,show,note,page,clearSecrets,problem,openJSON,save} from './ui.js';

localizeMarkup();
let wallets=[];
let wallet=null,account=null,pendingFile=null,commitment=null,credential=null,action=null;
let running=null,ready=false,timer,deadline=0,monotonic=0;
const idle=300000;
const expired=()=>deadline && (Date.now()>=deadline || performance.now()>=monotonic);
function arm() {
  clearTimeout(timer); deadline=Date.now()+idle; monotonic=performance.now()+idle;
  timer=setTimeout(()=>lock(t('Wallet locked after 5 minutes of inactivity.','闲置 5 分钟，钱包已锁定。')),idle);
}
function progress(label='') {
  text('busy',label); show('busy',!!label); show('stop',!!label && ready);
  $('language').disabled=$('switchNetwork').disabled=!!label || !ready || ['walletList','start','login','home'].every(id=>$(id).hidden);
  show('content',ready && !label); $('install').hidden=android || !!label;
}
function labelFor(row) {
  const address=watchOf(hexToBytes(row.pk)).address;
  return `${row.name || t('Wallet','钱包')} · ...${address.slice(-10)}`;
}
function chooseWallet() {
  if (!wallets.length) return addWallet();
  page('walletList'); $('walletRows').replaceChildren();
  for (const row of wallets) {
    const button=document.createElement('button');
    const method=android?t('Biometrics or password','本机生物识别 / 密码'):t('Passkey or password','通行密钥 / 密码');
    button.textContent=`${labelFor(row)}\n${row.binding?method:t('Wallet password','钱包密码')}  ›`;
    button.onclick=()=>run('',()=>{ wallet=row; login(); });
    $('walletRows').append(button);
  }
}
function addWallet() {
  wallet=null; page('start'); text('startTitle',wallets.length?t('Add a wallet','添加独立钱包'):t(`Your ${label} wallet`,`你的 ${label} 钱包`));
  show('backToList',!!wallets.length);
}
function login() {
  page('login');
  text('loginTitle',pendingFile?t('Open encrypted wallet','打开加密钱包'):labelFor(wallet));
  text('loginNote',pendingFile?t('After decryption, this device will store the encrypted file.','解密并确认后，将加密文件保存在此设备。'):
    t(`Unlock to check your balance with the selected ${label} node.`,`请验证身份以打开钱包。解锁后将向所选 ${label} 节点查询余额。`));
  text('unlock',pendingFile?t('Decrypt and import','解密并导入'):t('Unlock with password','用密码解锁'));
  show('quick',!pendingFile && !!wallet?.binding && canUsePasskey());
  show('cancelImport',!!pendingFile); show('chooseLocked',!pendingFile);
}
function lock(message='') {
  if (!ready) return;
  running?.abort(); running=null;
  clearTimeout(timer); deadline=monotonic=0;
  pendingFile=commitment=credential=action=account=null;
  transfer.reset(); clearSecrets();
  text('address',''); $('qr').width=1; show('lock',false);
  $('vaultFile').value=$('nickname').value=''; $('useFace').checked=false;
  text('manageAddress',''); text('currentName',''); text('faceWallet','');
  if (wallet) login(); else chooseWallet();
  progress(); note(message);
}
function active(signal) {
  abortIfNeeded(signal);
  if (document.hidden || expired()) { lock(); throw new Error('LOCKED'); }
}
// Start synchronously from the tap. WebAuthn needs transient user activation.
function run(label,fn) {
  if (!ready || running || document.hidden) return;
  if (expired()) return lock();
  note(); arm();
  const op=running=new AbortController();
  if (label) progress(label);
  async function perform() {
    try { await fn(op.signal); }
    catch(e) {
      if (!op.signal.aborted) {
        for (const id of ['password','authPassword','signPassword']) $(id).value='';
        if (e.message==='CHANGED') lock();
        problem(e);
      }
    } finally {
      if (running===op) { running=null; progress(); }
    }
  }
  void perform();
}
function on(id,fn,label='') {
  $(id).onclick=()=>{ if (!$(id).disabled && !$(id).closest('[hidden]')) run(label,fn); };
}
function home() {
  pendingFile=commitment=credential=action=null;
  if (!account) return lock();
  text('currentName',labelFor(wallet)); page('home'); show('lock',true); transfer.showHome();
}
const transfer=payments({on,run,active,home,watch:()=>account,authenticate,hasKey:()=>!!wallet?.binding && canUsePasskey()});
initWords();
for (const id of ['chooseHome','chooseManage','chooseLocked','backToList']) on(id,async signal=>{
  const rows=await localWallet(signal); active(signal);
  wallets=rows; wallet=null; lock();
},t('Opening wallet list…','正在打开钱包列表…'));
on('add',addWallet);
for (const back of document.querySelectorAll('[data-back]')) back.onclick=()=>run('',home);
$('lock').onclick=$('stop').onclick=()=>lock();
on('language',async ()=>{
  if ($('switchNetwork').disabled) return;
  if (account && !window.confirm(t('Switch to Chinese and lock this wallet?','切换到英语并锁定当前钱包？'))) return;
  if (pendingFile && !window.confirm(t('Switch to Chinese and cancel this import?','切换到英语并取消本次导入？'))) return;
  changeLanguage();
  lock();
  if (android) return nativeCall('switchLanguage',{});
  location.reload();
});
on('switchNetwork',async ()=>{
  if (!window.confirm(t(`Switch to ${mainnet?'TN10 testnet':'Kaspa Mainnet'}? This will lock the wallet.`,
    `切换到 ${mainnet?'TN10 测试网':'Kaspa 主网'}？当前钱包将锁定。`))) return;
  lock();
  if (android) return nativeCall('switchNetwork',{});
  location.replace(mainnet?'./tn10.html':'./index.html');
});
for (const type of ['pointerdown','keydown','input']) document.addEventListener(type,e=>{
  if (!ready || !e.isTrusted || document.hidden || running) return;
  if (expired()) lock(); else arm();
},true);
document.addEventListener('visibilitychange',()=>{
  if ((document.hidden && !fileDialog()) || expired()) lock();
});
addEventListener('pagehide',()=>lock());
addEventListener('pageshow',e=>{ if (e.persisted) lock(); });
for (const field of document.querySelectorAll('.secret')) {
  for (const type of ['copy','cut','dragstart']) field.addEventListener(type,e=>e.preventDefault());
}

function enter(w,signal) {
  active(signal);
  const verified=readWatch(w);
  check(verified.pk===readVault(wallet.file).pk,'MISMATCH');
  account=verified; home(); arm();
  if (transfer.unresolved()) note(t('Your previous transaction may have been sent. Check Transaction history before paying again.','上次广播可能已发出，请到「收付款记录」核对结果，避免重复付款。'));
}
async function keep(file,w,signal) {
  active(signal); check(!wallet && readVault(file).pk===readWatch(w).pk,'MISMATCH');
  const rows=await localWallet(signal,null,{file}); active(signal);
  wallets=rows; wallet=rows.find(row=>row.pk===w.pk);
  enter(w,signal);
}
on('create',async signal=>{
  const result=await signer({op:'generate'},signal); active(signal);
  commitment=result.commitment; page('backup');
  for (const word of result.list) {
    const li=document.createElement('li'); li.textContent=word; $('words').append(li);
  }
  result.list.fill('');
},t('Generating recovery words on this device…','正在本机生成助记词…'));
function setup(title) {
  text('setupTitle',title); page('setup'); resetWords();
  const enabled=canUsePasskey();
  $('useFace').checked=false; $('useFace').disabled=!enabled;
  text('faceHelp',enabled?
    t('After saving, create a passkey for a separate encrypted copy. This requires WebAuthn PRF. Your device may use its passcode. Keep your wallet password for recovery.','保存后可创建通行密钥，为这个钱包单独加密快捷副本。需支持 WebAuthn PRF，系统也可能使用锁屏密码。请保留钱包密码用于备份和恢复。'):
    t('Passkeys are unavailable. Use your wallet password or try a newer version of Safari or Chrome.','当前浏览器缺少通行密钥接口。请尝试使用新版 Safari 或 Chrome；可先使用钱包密码。'));
  if (android) text('faceHelp',enabled?
    t('Your password protects the original wallet. Strong biometrics protect a separate copy on this device. No Google account required.','钱包先用密码加密，再由本机指纹或其他强生物识别保护快捷副本。无需 Google 账号。'):
    t('Strong biometrics are unavailable. Use your wallet password.','当前设备未启用强生物识别，可先使用密码。'));
  const enable=android?t('Save and set up biometrics','保存并设置本机生物识别'):t('Save and set up Face ID or fingerprint','保存并设置 Face ID / 指纹');
  $('useFace').onchange=()=>text('save',$('useFace').checked?enable:t('Encrypt and save wallet','加密并保存钱包'));
  $('useFace').onchange();
}
on('written',()=>{ check(commitment,'BACKUP'); setup(t('Confirm recovery words','核对备份')); });
on('restore',()=>{ commitment=null; setup(t(`Restore ${label} wallet`,`恢复 ${label} 钱包`)); });
on('save',async signal=>{
  check($('newPassword').value===$('again').value,'CONFIRM');
  check($('pass').value===$('passAgain').value,'PASS');
  const face=$('useFace').checked,phrase=phraseBytes();
  let password,pass;
  try {
    if (commitment) check(commitment===bytesToHex(sha256(phrase)),'BACKUP');
    password=passwordBytes($('newPassword').value); pass=ascii($('pass').value);
    clearSecrets();
    const result=await signer({op:commitment?'backup':'restore',commitment,phrase,password,pass},signal);
    await keep(result.file,result.watch,signal); active(signal);
    if (face && android) setupNativeKey();
    else if (face) { page('faceSetup'); text('faceWallet',labelFor(wallet)); }
  } finally { for (const b of [phrase,password,pass]) if (b?.byteLength) b.fill(0); }
},t('Deriving keys and encrypting wallet…','正在派生密钥并加密钱包…'));
on('import',async signal=>{
  if (android) {
    const file=await pickFile('wallet',signal); active(signal); readVault(file); pendingFile=file; login(); return;
  }
  $('vaultFile').value=''; $('vaultFile').click();
});
$('vaultFile').onchange=()=>{
  if (!wallet && $('vaultFile').files.length) run(t('Opening file…','正在打开文件…'),async signal=>{
    const file=await openJSON($('vaultFile'),4096); active(signal); readVault(file); pendingFile=file; login();
  });
};

function takePassword(id) {
  try { return passwordBytes($(id).value); } finally { $(id).value=''; }
}
// An authenticated home screen holds only a public watch descriptor. Each signature
// opens its own worker, rechecks the exact reviewed plan and destroys the worker.
async function authenticate(signal,quick,payment=null) {
  const local=wallet,original=pendingFile || local.file;
  const pk=readVault(original).pk;
  check(!account || account.pk===pk,'MISMATCH');
  const file=quick?local.binding.file:original;
  const password=quick?await unlockCredential(local.binding,original,signal):takePassword(payment?'signPassword':'password');
  const clear=()=>{ if (password.byteLength) password.fill(0); };
  signal.addEventListener('abort',clear,{once:true});
  try {
    active(signal);
    if (local) check((await localWallet(signal)).some(row=>row.key===local.key && row.pk===pk && row.revision===local.revision && row.file===original),'CHANGED');
    active(signal); payment?.assertCurrent();
    const result=await signer({op:'unlock',password,file,pk},signal,payment);
    active(signal);
    if (payment) return result;
    if (pendingFile) await keep(original,result.watch,signal);
    else enter(result.watch,signal);
  } finally { signal.removeEventListener('abort',clear); clear(); }
}
on('unlock',signal=>authenticate(signal,false),t('Decrypting wallet…','正在解密钱包…'));
on('quick',signal=>authenticate(signal,true),t('Verify your identity on this device…','请在系统提示中验证身份…'));
on('receive',()=>{
  page('addressPage'); text('address',account.address);
  const matrix=encodeQR(account.address,'raw',{border:4});
  const canvas=$('qr'); canvas.width=canvas.height=matrix.length*6;
  const ctx=canvas.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#09271c'; matrix.forEach((row,y)=>row.forEach((bit,x)=>{ if (bit) ctx.fillRect(x*6,y*6,6,6); }));
});
on('copy',async signal=>{
  try { await navigator.clipboard.writeText(account.address); active(signal); note(t('Address copied.','地址已复制。')); }
  catch { if (!signal.aborted) note(t('Press and hold the address to copy it.','请长按地址复制。')); }
});
function manage() {
  page('manage'); const available=canUsePasskey();
  text('manageAddress',account.address); $('nickname').value=wallet.name;
  text('keyState',wallet.binding ? available?t('Enabled for unlock and individual signatures.','已启用，系统验证也可用于逐笔签名。'):t('A passkey is linked but unavailable in this browser.','已绑定，但此浏览器不支持系统验证。'):
    available?t('Your browser and device must both support WebAuthn PRF.','可尝试启用。需要设备和浏览器均支持 WebAuthn PRF。'):t('Device verification is unavailable. Use your wallet password.','系统验证不可用，使用钱包密码。'));
  if (android) text('keyState',!available?t('Strong biometrics are unavailable. Enroll a fingerprint in Settings, then reopen the wallet.','强生物识别不可用，请先在系统设置中录入指纹，然后重新打开钱包。'):
    wallet.binding?t('Biometrics are enabled for this wallet.','已为此钱包开启本机生物识别。'):t('You can use a fingerprint or other strong biometrics.','可使用本机指纹或其他强生物识别。'));
  show('enroll',!wallet.binding && available); show('unbind',!!wallet.binding);
}
on('settings',manage);
async function updateCurrent(signal,next) {
  const key=wallet.key;
  const rows=await localWallet(signal,wallet,next); active(signal);
  wallets=rows; wallet=rows.find(row=>row.key===key)??null;
}
on('rename',async signal=>{
  const name=$('nickname').value.trim();
  check(name && name.length<=24 && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name),'NAME');
  await updateCurrent(signal,{file:wallet.file,binding:wallet.binding,name});
  active(signal); manage(); note(t('Name saved on this device.','已保存本机名称。'));
},t('Saving name…','正在保存名称…'));
on('backupFile',async ()=>{
  await save(`slh-${networkKey}-${account.address.slice(-10)}.wallet.json`,wallet.file);
  note(t('Check that the file was saved. It uses the original password and excludes quick unlock.','请确认文件已保存。备份由原密码保护，不含通行密钥。'));
});
function authorize(kind,title,help,button) {
  action=kind; page('authorize'); text('actionTitle',title); text('actionHelp',help); text('confirmAction',button);
}
function setupNativeKey() {
  credential={pk:account.pk};
  authorize('bind',t('Set up biometrics','绑定本机生物识别'),t('Enter your wallet password again and follow the biometric prompt. Your password-protected wallet is already saved.','请再次输入钱包密码，然后在系统提示中验证指纹或其他强生物识别。备用密码钱包已保存。'),t('Verify and enable','验证并绑定'));
}
for (const id of ['enroll','createFace']) on(id,async signal=>{
  if (android) return setupNativeKey();
  check(!wallet.binding && canUsePasskey(),'PRF');
  const next=await createCredential(account.pk,signal); active(signal); credential=next;
  authorize('bind',t('Finish quick unlock setup','完成快捷解锁设置'),
    t('Enter your password and use the new passkey again to save an encrypted copy on this device. If you cancel, you can delete the unused passkey in system settings.','输入钱包密码并再次使用刚创建的通行密钥。此设备将保存额外的加密副本。取消后可在系统设置中删除未使用的通行密钥。'),t('Verify and enable','验证并绑定'));
},android?t('Preparing biometric verification…','正在准备本机验证…'):t('Create a passkey on this device…','请创建系统通行密钥…'));
on('unbind',()=>authorize('unbind',t('Turn off quick unlock','关闭快捷解锁'),android?
  t('Remove the quick unlock copy and its Android Keystore key.','删除此钱包的本机快捷副本和对应的密钥库密钥。'):
  t('Remove this app’s quick unlock copy. Delete the passkey separately in system settings.','删除此应用内的快捷解锁副本。系统通行密钥需在系统设置中另行删除。'),t('Turn off','确认关闭')));
on('forget',()=>authorize('forget',t('Remove this wallet','移除当前钱包'),
  t(`Remove only ${labelFor(wallet)}. Make sure you have the recovery words and any passphrase, or the encrypted file and password. Other wallets and broadcast records will stay on this device.`,`仅移除 ${labelFor(wallet)}。确认已备份助记词及附加口令，或加密文件和密码。其他钱包和公开广播记录会保留。`),t('I have a backup. Remove wallet','已备份，确认移除')));
on('confirmAction',async signal=>{
  const before=wallet,pk=account.pk,kind=action;
  check(['bind','unbind','forget'].includes(kind),'LOCKED');
  const password=takePassword('authPassword');
  let binding=null,quickPassword;
  try {
    if (kind==='bind') {
      // The binding worker authenticates the original vault. Verify the newly sealed
      // copy through the normal signer before committing any new unlock path.
      const bound=await bindCredential(credential,before.file,password,signal);
      binding=bound.binding; quickPassword=bound.password;
    }
    active(signal);
    const result=await signer({op:'unlock',file:binding?.file??before.file,password:quickPassword??password,pk},signal);
    active(signal); check(readWatch(result.watch).pk===pk,'MISMATCH');
    await updateCurrent(signal,kind==='forget'?null:{file:before.file,binding});
    active(signal);
    let warning='';
    if (android && before.binding && kind!=='bind') {
      try { await removeNativeKey(before.binding); } catch { warning=t('Encrypted copy removed. Could not confirm deletion of the device key.','加密副本已移除，但系统密钥清理未确认。'); }
    }
    active(signal);
    if (!wallet) { lock(warning || t('Wallet removed from this device.','已从本机移除该钱包。')); forgetTotal(before); return; }
    credential=action=null; manage(); note(warning || (binding?t('Quick unlock enabled.','已启用快捷解锁。'):t('Quick unlock disabled.','已关闭快捷解锁。')));
  } finally { for (const b of [password,quickPassword]) if (b?.byteLength) b.fill(0); }
},t('Verifying and updating your wallet…','正在核对身份并更新本机钱包…'));

async function start() {
  try {
    check(window===top && isSecureContext && location.protocol==='https:' && !location.search && !location.hash &&
      (mainnet?(location.pathname.endsWith('/') || location.pathname.endsWith('/index.html')):location.pathname.endsWith('/tn10.html')),'CONTEXT');
    text('switchNetwork',`${label} ▾`);
    if (mainnet) document.body.classList.add('mainnet');
    show('customSettings',true);
    check(crypto.subtle && window.Worker && window.indexedDB && crypto.randomUUID,'WORKER');
    if (android) {
      check(location.href==='https://appassets.androidplatform.net/'+(mainnet?'index.html':'tn10.html'),'CONTEXT');
      show('install',false); text('installState',t('Android · Built-in wallet files','Android · 内置离线资源'));
      text('quick',t('Unlock with biometrics','使用本机生物识别解锁')); text('enroll',t('Enable biometrics','启用本机生物识别'));
      $('useFace').nextElementSibling.textContent=t('Enable biometrics on this device','同时启用本机指纹 / 生物识别');
      $('keyState').previousElementSibling.textContent=t('Biometrics','本机生物识别');
      $('keyState').nextElementSibling.textContent=t('Android Keystore protects the quick unlock key. It stays on this device.','快捷密钥由本机 Android Keystore 保护，不随备份导出。');
      addEventListener('slh-lock',()=>lock());
      $('explorer').addEventListener('click',e=>{
        e.preventDefault();
        if (e.isTrusted && !$('recordDetail').hidden) run('',()=>nativeCall('explorer',{txid:$('detailId').textContent}));
      });
      await connectNative();
    }
    if (!android) {
      // Offline setup must not hold up access to local wallets or their backups.
      try { installApp(); }
      catch { text('installState',t('Offline setup unavailable. Reopen while online.','离线准备不可用，请联网后重新打开。')); }
    }
    const controller=new AbortController();
    check((await signer({op:'init'},controller.signal)).checked,'CRYPTO');
    wallets=await localWallet(controller.signal);
    wallet=wallets.length===1?wallets[0]:null;
    ready=true; lock();
  } catch(e) {
    text('busy',t('Unable to start the wallet.','启动失败，未开放钱包操作。')); problem(e); return;
  }
}
void start();
