'use strict';
const hashes = {
  "manifest.webmanifest": "61b87eb5ccdd8eed8ca027f634332eaeaad7c29d3aa71e2531f8c299d8d0b673",
  "index.html": "23d34353b2be2f8b33acc5e7d9a16a95cc129ba041b20e0262859ca38795979f",
  "mainnet-relay.html": "ff7965c2821065447e99487c98ee12fbb7297bafffcfc2f3d117057626b26064",
  "tn10.html": "6b9733638fc0b3d71dd8d7564536edf9fc524b08c9ec6528003585cca08b7b50",
  "relay.html": "ac7c1c98366368ed4322e6914e6667d1e289f67f9202872c280ad3f6debc0e2e",
  "icon-180.png": "d6add35c7e08141af08b3641bc7ddd0a7deedfcf8e64291b92846dae410da1f6",
  "icon-192.png": "b5e41d2b7f9b7e66ccd8722ace26157e5aeecbc9fd4b986c980ddc8f56da72c0",
  "icon-512.png": "4c26449f65d8149064ac129b88585187d8b4a2e563ac2356e85590726a0d2255"
};
const scope = self.registration.scope;
const cacheName = 'slh-wallet:' + scope;
const assets = new Map(Object.entries(hashes).map(([file,hash])=>[new URL(file,scope).href,hash]));
const index = new URL('index.html',scope).href;

// Only retain verified bytes and fixed headers, never a client request or server metadata.
async function verified(url,response) {
  if (response?.status!==200) throw Error('静态资源不可用');
  const bytes = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const hex = Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
  if (hex!==assets.get(url)) throw Error('静态资源已改变');
  const type = url.endsWith('.html') ? 'text/html; charset=utf-8' :
    url.endsWith('.png') ? 'image/png' : 'application/manifest+json';
  const headers={'Content-Type':type,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
  if (url===index || url===new URL('tn10.html',scope).href) headers['Content-Security-Policy']="frame-ancestors 'none'";
  return new Response(bytes,{headers});
}

async function install() {
  // A different release must use a new scope, even after all old tabs close.
  if (scope!==new URL('./',self.location.href).href || self.registration.active) throw Error('需要独立的版本目录');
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
  event.respondWith(cached(url).catch(()=>new Response('离线文件缺失或损坏。请联网后从官方新版本目录重新安装。',{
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
