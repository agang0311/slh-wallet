'use strict';
const hashes = __PRECACHE__;
const scope = self.registration.scope;
const cacheName = 'slh-wallet:' + scope;
const assets = new Map(Object.entries(hashes).map(([file,hash])=>[new URL(file,scope).href,hash]));
const index = new URL('index.html',scope).href;

// Only retain verified bytes and fixed headers, never a client request or server metadata.
async function verified(url,response) {
  if (response?.status!==200) throw Error('Static resource unavailable');
  const bytes = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const hex = Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
  if (hex!==assets.get(url)) throw Error('Static resource changed');
  const type = url.endsWith('.html') ? 'text/html; charset=utf-8' :
    url.endsWith('.png') ? 'image/png' : 'application/manifest+json';
  const headers={'Content-Type':type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
  if (url===index || url===new URL('tn10.html',scope).href) headers['Content-Security-Policy']="frame-ancestors 'none'";
  return new Response(bytes,{headers});
}

async function install() {
  // A different release must use a new scope, even after all old tabs close.
  if (scope!==new URL('./',self.location.href).href || self.registration.active) throw Error('A separate version directory is required');
  const entries = await Promise.all([...assets.keys()].map(async url=>{
    const response = await fetch(url,{mode:'same-origin',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
    return [url,await verified(url,response)];
  }));
  const cache = await caches.open(cacheName);
  try {
    for (const [url,response] of entries) await cache.put(url,response);
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
}
self.addEventListener('install',event=>event.waitUntil(install()));

async function cached(url) {
  return verified(url,await caches.match(url,{cacheName}));
}
self.addEventListener('fetch',event=>{
  if (event.request.method!=='GET') return;
  const url = event.request.url===scope ? index : event.request.url;
  if (!assets.has(url)) return;
  event.respondWith(cached(url).catch(()=>new Response('Offline files are missing or damaged. Reconnect and reinstall from the official release page.\n离线文件缺失或损坏。请联网后从官方新版本目录重新安装。',{
    status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}
  })));
});

self.addEventListener('message',event=>{
  const port = event.ports[0];
  if (event.data!=='offline-status' || !port || event.origin!==self.location.origin) return;
  event.waitUntil(Promise.all([...assets.keys()].map(cached)).then(
    ()=>port.postMessage(true),()=>port.postMessage(false)
  ));
});
