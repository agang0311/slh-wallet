import {t} from './i18n.js';

const unavailable = t('Offline storage is unavailable. Check your connection, browser storage permissions, and available space, then reopen the app while online.','离线缓存不可用。请检查网络、浏览器存储权限和可用空间，再联网重新打开。');

async function prepare(scope) {
  if (!('serviceWorker' in navigator) || !('caches' in window) || !window.MessageChannel) {
    return t('This browser does not support offline installation. Open the app in a regular Safari or Chrome window.','此浏览器不支持离线安装。请用 Safari 或 Chrome 的普通窗口打开。');
  }
  const service = navigator.serviceWorker;
  const script = new URL('sw.js',scope).href;
  let registration = await service.getRegistration(scope);
  // Reuse the installed worker on offline launches, including the first standalone launch.
  if (registration?.scope!==scope) {
    registration = await service.register(script,{scope,updateViaCache:'none'});
  }
  const worker = registration.active || registration.waiting || registration.installing;
  if (!worker || worker.scriptURL!==script || (registration.active && registration.waiting)) {
    return t('This directory already contains another version or has a pending update. Install the new version from a separate directory.','当前目录已有其他版本或有更新等待中。请从独立的新版本目录安装。');
  }
  return new Promise(resolve=>{
    const {port1,port2} = new MessageChannel();
    const timer = setTimeout(()=>finish(t('Offline setup timed out. Check your connection and available storage, then reopen the app.','离线准备超时。请检查网络和存储空间后重新打开。')),60000);
    function finish(error) {
      clearTimeout(timer);
      worker.removeEventListener('statechange',check);
      port1.close();
      resolve(error);
    }
    function check() {
      if (worker.state==='redundant') return finish(unavailable);
      if (worker.state!=='activated') return;
      worker.removeEventListener('statechange',check);
      port1.onmessage = event=>finish(event.data===true ? '' : t('Offline files are missing or damaged. Go online and reinstall from the official directory for the new version.','离线文件缺失或损坏。请联网后从官方新版本目录重新安装。'));
      port1.onmessageerror = ()=>finish(unavailable);
      try { worker.postMessage('offline-status',[port2]); } catch { finish(unavailable); }
    }
    worker.addEventListener('statechange',check);
    check();
  });
}

export function installApp() {
  const button = document.getElementById('install');
  const state = document.getElementById('installState');
  if (!button || !state) return;
  button.type = 'button';
  button.disabled = true;
  button.textContent = t('Install app','安装应用');
  state.setAttribute('aria-live','polite');
  if (location.protocol!=='https:') {
    state.textContent = t('Open the app over HTTPS to enable offline installation.','请通过 HTTPS 打开应用以启用离线安装。');
    return;
  }
  const scope = new URL('./',location.href).href;
  const page = location.href.split('#')[0];
  if (page!==scope && page!==scope+'index.html' && page!==scope+'tn10.html') {
    state.textContent = t('Open the release directory or index.html over HTTPS without query parameters.','请通过不带查询参数的 HTTPS 版本目录或 index.html 打开。');
    return;
  }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const guide = ios ? t('Open in Safari, tap “Share”, then “Add to Home Screen”. The first time you open the app from the Home Screen, stay online until it says “Ready for offline use”.','请用 Safari 打开，轻点“分享”→“添加到主屏幕”。首次从主屏幕打开时请保持联网，直至显示离线就绪。') :
    t('In the browser menu, select “Install app” or “Add to Home screen”.','请在浏览器菜单中选择“安装应用”或“添加到主屏幕”。');
  let installed = navigator.standalone===true || window.matchMedia?.('(display-mode: standalone)').matches;
  let promptEvent, ready = false, prompting = false;
  function show(note='') {
    if (!ready || prompting) return;
    button.disabled = installed;
    button.textContent = installed ? t('Installed','已安装') : promptEvent ? t('Install app','安装应用') : t('Show instructions','查看添加步骤');
    state.textContent = t('Ready for offline use. ','离线就绪。') + (installed ? t('Installed on your home screen.','已安装到主屏幕。') : note || (promptEvent ? t('You can install the app on your home screen.','可安装到主屏幕。') : t('You can add the app to your home screen manually.','可手动添加到主屏幕。')));
  }
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    promptEvent = event;
    show();
  });
  window.addEventListener('appinstalled',()=>{
    installed = true;
    promptEvent = null;
    prompting = false;
    show();
  });
  button.addEventListener('click',async ()=>{
    if (!ready || installed || prompting) return;
    if (!promptEvent) return show(guide);
    const request = promptEvent;
    promptEvent = null;
    prompting = true;
    button.disabled = true;
    state.textContent = t('Ready for offline use. Confirm installation when your device prompts you.','离线就绪。请在系统提示中确认安装。');
    let note;
    try {
      await request.prompt();
      const choice = await request.userChoice;
      note = choice.outcome==='accepted' ? t('Installation confirmed. Wait for your device to finish installing the app.','已确认安装，请等待系统完成。') : t('Installation canceled. ','已取消安装。')+guide;
    } catch {
      note = t('Unable to show the installation prompt. ','无法显示安装提示。')+guide;
    } finally {
      prompting = false;
      show(note);
    }
  });
  state.textContent = t('Preparing and checking offline files…','正在准备并核对离线文件…');
  prepare(scope).then(error=>{
    if (error) state.textContent = error;
    else { ready = true; show(); }
  }).catch(()=>{ state.textContent = unavailable; });
}
