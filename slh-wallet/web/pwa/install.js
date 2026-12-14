import {t} from './i18n.js';

const unavailable=t('Offline setup failed. Check your connection, storage space and browser permissions, then retry.',
  '离线准备失败。请检查网络、存储空间和浏览器权限，然后重试。');
const timeout=t('Offline setup timed out. Stay online and retry from this icon.',
  '离线准备超时。请保持联网，从当前图标重试。');
const missing=t('Offline files are missing or damaged. Go online and tap Retry to restore them.',
  '离线文件缺失或损坏。请联网后点「重试」修复。');

// Registration alone says nothing about which worker controls this launch.
// Require the exact scope, a controlling worker and a full cache read-back.
async function prepare(scope,repair) {
  const service=navigator.serviceWorker;
  const script=new URL('sw.js',scope).href;
  let registration=await service.getRegistration(scope);
  if (registration?.scope!==scope || (!registration.active && !registration.installing && !registration.waiting)) {
    registration=await service.register(script,{scope,updateViaCache:'none'});
  }
  const worker=registration.active || registration.waiting || registration.installing;
  if (!worker || registration.scope!==scope || worker.scriptURL!==script || (registration.active && registration.waiting)) {
    return t('This directory has a different or pending version. Open the official version link.',
      '当前目录已有其他版本或有更新等待中。请打开官方版本链接。');
  }
  return new Promise(resolve=>{
    const {port1,port2}=new MessageChannel();
    let sent=false;
    const timer=setTimeout(()=>finish(timeout),60000);
    function finish(error) {
      clearTimeout(timer);
      worker.removeEventListener('statechange',check);
      service.removeEventListener('controllerchange',check);
      port1.close();
      resolve(error);
    }
    function check() {
      if (worker.state==='redundant') return finish(unavailable);
      if (sent || worker.state!=='activated' || service.controller?.scriptURL!==script) return;
      sent=true;
      port1.onmessage=event=>finish(event.data===true && service.controller?.scriptURL===script?'':missing);
      port1.onmessageerror=()=>finish(unavailable);
      try { service.controller.postMessage(repair?'offline-repair':'offline-status',[port2]); }
      catch { finish(unavailable); }
    }
    worker.addEventListener('statechange',check);
    service.addEventListener('controllerchange',check);
    check();
  });
}

export function installApp() {
  const panel=document.getElementById('offlinePanel');
  const button=document.getElementById('install');
  const state=document.getElementById('installState');
  const scope=new URL('./',location.href).href;
  const ios=/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const standalone=navigator.standalone===true || window.matchMedia?.('(display-mode: standalone)').matches;
  const iosTab=ios && !standalone;
  const guide=t('In Safari, tap Share → Add to Home Screen. Turn on “Open as Web App” if shown. Launch the new icon online and wait for “Home Screen app · Ready for offline use”.',
    '用 Safari 点「分享 → 添加到主屏幕」。若有「作为网页 App 打开」，请开启。首次点新图标时保持联网，等到显示「主屏幕应用 · 离线就绪」。');
  const mode=standalone?t('Home Screen app','主屏幕应用'):t('Browser tab','浏览器标签页');
  const ready=standalone?t('Ready for offline use','离线就绪'):t('Offline files saved in this browser','离线文件已保存在此浏览器');
  let busy=false,failed=false,promptEvent,installed=false;
  button.type='button';
  if (iosTab) document.getElementById('installTip').textContent=t(
    'Safari and the Home Screen app may store wallets separately.',
    'Safari 和主屏幕应用可能分开保存钱包。');
  if (ios || standalone) document.getElementById('notice').before(panel);
  function show(message,action='',error=false) {
    panel.toggleAttribute('data-error',error);
    state.textContent=`${mode} · ${message}`;
    button.disabled=!action;
    button.textContent=action;
    button.classList.toggle('noAction',!action);
  }
  function complete() {
    if (iosTab) return show(guide);
    if (standalone) return show(ready);
    if (installed) return show(t('Open the new icon online to finish offline setup.','请联网打开新图标以完成离线准备。'));
    show(ready,promptEvent?t('Install app','安装应用'):t('Show instructions','查看添加步骤'));
  }
  async function setup(repair=false) {
    if (busy) return;
    busy=true;
    show(iosTab?guide:t('Checking offline files…','正在检查离线文件…'));
    let error;
    try { error=await prepare(scope,repair); }
    catch { error=unavailable; }
    busy=false;
    failed=!!error;
    if (error) show(error,t('Retry','重试'),true);
    else complete();
  }
  if (!('serviceWorker' in navigator) || !('caches' in window) || !window.MessageChannel) {
    show(t('Offline storage is unavailable. Open the wallet in a regular Safari or Chrome window.',
      '离线存储不可用。请在 Safari 或 Chrome 的普通窗口中打开钱包。'),'',true);
    return;
  }
  if (location.protocol!=='https:' || ![scope,scope+'index.html',scope+'tn10.html'].includes(location.href)) {
    show(t('Open the original HTTPS version link without extra parameters.','请打开不带额外参数的 HTTPS 版本链接。'),'',true);
    return;
  }
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault(); promptEvent=event;
    if (!busy && !failed) complete();
  });
  window.addEventListener('appinstalled',()=>{
    installed=true; promptEvent=null;
    if (!busy && !failed) complete();
  });
  button.addEventListener('click',async ()=>{
    if (busy) return;
    if (failed) return setup(true);
    if (!promptEvent) return show(t('Select “Install app” or “Add to Home screen” in your browser menu.',
      '请在浏览器菜单中选择「安装应用」或「添加到主屏幕」。'));
    const request=promptEvent; promptEvent=null;
    button.disabled=true;
    try {
      await request.prompt();
      if ((await request.userChoice).outcome==='accepted') installed=true;
    } catch { /* Manual installation is still available. */ }
    complete();
  });
  void setup();
}
