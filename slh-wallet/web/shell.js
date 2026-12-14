// One live document at a time. The shell has no file, key, RPC or storage API of its own.
import pages from 'wallet:pages';
import {requirePage} from './bridge.js';
requirePage(true);
const cold = document.getElementById('cold'), hot = document.getElementById('hot');
let active, frame, handoff = null, locked = true, offline = null, journal = null;
function buttons(value) {
  locked = value;
  for (const btn of [cold,hot]) {
    btn.setAttribute('aria-pressed',String(btn.id === active));
    btn.disabled = value || btn.id === active;
  }
}
function openMode(mode, data = null) {
  frame?.remove();
  active = mode; handoff = data; buttons(true);
  frame = document.createElement('iframe');
  frame.title = mode === 'cold' ? 'Offline signing' : 'Online wallet';
  // Only the online frame opens explorer links. Keep its opaque origin and forbid top navigation.
  if (mode === 'hot') frame.setAttribute('sandbox','allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox');
  frame.referrerPolicy = 'no-referrer';
  frame.srcdoc = pages[mode];
  document.getElementById('frame').replaceChildren(frame);
}
window.addEventListener('message',e => {
  if (!frame || e.source !== frame.contentWindow || e.data?.mode !== active) return;
  switch (e.data.event) {
    case 'ready':
      frame.contentWindow.postMessage({event:'enter',data:handoff},'*');
      handoff = null; break;
    case 'lock': buttons(e.data.locked !== false); break;
    case 'forget': offline=null; break;
    case 'switch': {
      if (locked) break;
      const data=e.data.data;
      // Keep the two envelopes separate. Each child receives an explicit allowlist.
      if (active==='cold') {
        offline=data?.offline ?? null;
        openMode('hot',{watch:data?.watch,signed:data?.signed,journal});
        journal=null;
      } else {
        // Only Hot receives and validates its own bounded public record backup.
        journal=typeof data?.journal==='string' && data.journal.length<=1048576 ? data.journal : null;
        openMode('cold',{watch:data?.watch,draft:data?.draft,offline});
        offline=null;
      }
      break;
    }
  }
});
function request() { if (!locked) frame.contentWindow.postMessage({event:'leave'},'*'); }
cold.onclick = hot.onclick = request;
openMode('cold');
addEventListener('pagehide',() => { frame?.remove(); frame = handoff = offline = journal = null; buttons(true); });
addEventListener('pageshow',e => { if (e.persisted) openMode('cold'); });
