'use strict';
const hashes = {
  "manifest.webmanifest": "d3bf2a587118428377977a38b50e74cf64575787ae7c72df92cf0ac689d49779",
  "index.html": "e4e4b46052fa9101ca2b2e58f6caa3f06c6d4aa9ec71cfa4bde16d776318a0dd",
  "mainnet-relay.html": "f74683bb485d96c2e9de1745e8a2a9e85e00583392d87a1bb820087096d776bd",
  "tn10.html": "08d3ffdeb53badd1d3eb91d235ad0a85e0e0da91b91b2dac40037676d861a51d",
  "relay.html": "d91a0bfbf23a32097f5d714900d074b4ea4ac358015d7243c79641c9343dd0ad",
  "icon-180.png": "d6add35c7e08141af08b3641bc7ddd0a7deedfcf8e64291b92846dae410da1f6",
  "icon-192.png": "b5e41d2b7f9b7e66ccd8722ace26157e5aeecbc9fd4b986c980ddc8f56da72c0",
  "icon-512.png": "4c26449f65d8149064ac129b88585187d8b4a2e563ac2356e85590726a0d2255"
};
const scope = self.registration.scope;
const cacheName = 'slh-wallet:' + scope;
const assets = new Map(Object.entries(hashes).map(([file,hash])=>[new URL(file,scope).href,hash]));
const index = new URL('index.html',scope).href;
const tn10 = new URL('tn10.html',scope).href;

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
  if (url===index || url===tn10) headers['Content-Security-Policy']="frame-ancestors 'none'";
  return new Response(bytes,{headers});
}

// The manifest starts at the version directory. Store its exact bytes once for
// both that navigation and explicit index.html links, including network switches.
async function download(url) {
  if (!assets.has(url)) throw Error('Unknown asset');
  const response=await fetch(url===index?scope:url,{
    mode:'same-origin',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'
  });
  return verified(url,response);
}
async function install() {
  if (scope!==new URL('./',self.location.href).href || self.registration.active) throw Error('A separate version directory is required');
  const entries=await Promise.all([...assets.keys()].map(async url=>[url,await download(url)]));
  const cache=await caches.open(cacheName);
  try {
    for (const [url,response] of entries) await cache.put(url,response);
  } catch (error) {
    await caches.delete(cacheName);
    throw error;
  }
}
self.addEventListener('install',event=>event.waitUntil(install()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

async function cached(url,repair=false) {
  const cache=await caches.open(cacheName);
  try { return await verified(url,await cache.match(url)); }
  catch (error) {
    if (!repair) throw error;
    // Repair only a missing/damaged pinned file. Never cache arbitrary requests.
    await cache.put(url,await download(url));
    return verified(url,await cache.match(url));
  }
}
self.addEventListener('fetch',event=>{
  if (event.request.method!=='GET') return;
  const url = event.request.url===scope ? index : event.request.url;
  if (!assets.has(url)) return;
  event.respondWith(cached(url,true).catch(()=>new Response('Offline files are missing or damaged. Reconnect and reopen this icon to repair them.\n离线文件缺失或损坏。请联网后从此图标重新打开以修复。',{
    status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}
  })));
});

self.addEventListener('message',event=>{
  const port=event.ports[0];
  if (!port || !['offline-status','offline-repair'].includes(event.data) ||
      ![scope,index,tn10].includes(event.source?.url)) return;
  const repair=event.data==='offline-repair';
  event.waitUntil(Promise.all([...assets.keys()].map(url=>cached(url,repair))).then(
    ()=>port.postMessage(true),()=>port.postMessage(false)
  ));
});
