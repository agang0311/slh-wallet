// Android may expose content: as an opaque URL, so match the complete authority
// in the serialized URL. Never accept arbitrary apps, website URLs or parameters.
const androidLocal = /^content:\/\/(?:media|downloads|com\.android\.(?:externalstorage|providers\.(?:downloads|media))\.documents)\/[^?#]+$/;
function stop(message) {
  const main = document.createElement('main'), panel = document.createElement('section');
  main.className = 'wrap'; panel.className = 'card panel';
  const title = document.createElement('h2'), hint = document.createElement('p');
  title.textContent = 'Unable to open SLH Wallet'; hint.textContent = message;
  panel.append(title,hint); main.append(panel); document.body.replaceChildren(main);
  throw new Error('LOCAL');
}
export function requirePage(topLevel = __SOLO__) {
  if (topLevel) {
    const file = location.protocol === 'file:' && !location.host && !/[?#]/.test(location.href);
    const content = androidLocal.test(location.href);
    if (window !== window.top || !(file || content)) {
      stop('Save the trusted HTML file to Downloads and open it directly in a browser. Avoid website embeds, previews and URL parameters.');
    }
    if (file && (!window.isSecureContext || !globalThis.crypto?.subtle)) {
      stop('This browser does not offer a secure context for local files. Use an up-to-date browser.');
    }
  } else if (window === window.top || parent !== window.top || location.href !== 'about:srcdoc') {
    stop('Open the combined HTML file directly.');
  }
  if (!window.structuredClone || !Object.hasOwn || !window.HTMLDialogElement?.prototype.showModal) {
    stop('Update your browser to enable local file processing and dialogs.');
  }
}
export function bridge(mode, enter, leave) {
  if (__SOLO__) {
    queueMicrotask(() => enter(null));
    return {lock() {},forget() {}};
  }
  const send = (event, data) => parent.postMessage({mode,event,...data},'*');
  let entered = false;
  function lock(locked) { send('lock',{locked}); }
  function change() {
    if (!entered) return;
    const data = leave();
    if (data !== undefined) send('switch',{data});
  }
  window.addEventListener('message', e => {
    if (e.source !== parent) return;
    if (e.data?.event === 'enter' && !entered) {
      entered = true; enter(e.data.data);
    } else if (e.data?.event === 'leave') change();
  });
  send('ready');
  return {lock,change,forget:()=>send('forget')};
}
