const unavailable = '离线缓存不可用。请检查网络、浏览器存储权限和可用空间，再联网重新打开。';

async function prepare(scope) {
  if (!('serviceWorker' in navigator) || !('caches' in window) || !window.MessageChannel) {
    return '此浏览器不支持离线安装。请用 Safari 或 Chrome 的普通窗口打开。';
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
    return '当前目录已有其他版本或有更新等待中。请从独立的新版本目录安装。';
  }
  return new Promise(resolve=>{
    const {port1,port2} = new MessageChannel();
    const timer = setTimeout(()=>finish('离线准备超时。请检查网络和存储空间后重新打开。'),60000);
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
      port1.onmessage = event=>finish(event.data===true ? '' : '离线文件缺失或损坏。请联网后从官方新版本目录重新安装。');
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
  button.textContent = '安装应用';
  state.setAttribute('aria-live','polite');
  if (location.protocol!=='https:') {
    state.textContent = '请通过 HTTPS 打开应用以启用离线安装。';
    return;
  }
  const scope = new URL('./',location.href).href;
  const page = location.href.split('#')[0];
  if (page!==scope && page!==scope+'index.html' && page!==scope+'tn10.html') {
    state.textContent = '请通过不带查询参数的 HTTPS 版本目录或 index.html 打开。';
    return;
  }
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
  const guide = ios ? '请用 Safari 打开，轻点“分享”→“添加到主屏幕”。首次从主屏幕打开时请保持联网，直至显示离线就绪。' :
    '请在浏览器菜单中选择“安装应用”或“添加到主屏幕”。';
  let installed = navigator.standalone===true || window.matchMedia?.('(display-mode: standalone)').matches;
  let promptEvent, ready = false, prompting = false;
  function show(note='') {
    if (!ready || prompting) return;
    button.disabled = installed;
    button.textContent = installed ? '已安装' : promptEvent ? '安装应用' : '查看添加步骤';
    state.textContent = '离线就绪。' + (installed ? '已安装到主屏幕。' : note || (promptEvent ? '可安装到主屏幕。' : '可手动添加到主屏幕。'));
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
    state.textContent = '离线就绪。请在系统提示中确认安装。';
    let note;
    try {
      await request.prompt();
      const choice = await request.userChoice;
      note = choice.outcome==='accepted' ? '已确认安装，请等待系统完成。' : '已取消安装。'+guide;
    } catch {
      note = '无法显示安装提示。'+guide;
    } finally {
      prompting = false;
      show(note);
    }
  });
  state.textContent = '正在准备并核对离线文件…';
  prepare(scope).then(error=>{
    if (error) state.textContent = error;
    else { ready = true; show(); }
  }).catch(()=>{ state.textContent = unavailable; });
}
