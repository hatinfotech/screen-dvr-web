/* Public UI cache only. Requests to private POS services bypass this worker. */
'use strict';
const VERSION='dadcff87086f0440';
const STATIC_FILES=["./", "./index.html", "./dashboard.js", "./client.js", "./connect.css", "./talk-worklet.js", "./manifest.webmanifest", "./pwa/install.js", "./pwa/icon-180.png", "./pwa/icon-192.png", "./pwa/icon-512.png", "./pwa/icon-maskable-512.png"];
const BASE=new URL(self.registration.scope);
const PREFIX='screen-dvr-public-'+BASE.pathname+'-';
const CACHE=PREFIX+VERSION;
const urls=new Set(STATIC_FILES.map(p=>new URL(p,BASE).href));
self.addEventListener('install',event=>{
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(STATIC_FILES.map(p=>new Request(new URL(p,BASE),{cache:'reload',credentials:'omit'})))).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
 event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=='GET'||url.origin!==BASE.origin||!urls.has(url.href)||request.headers.has('Authorization')||request.headers.has('Range'))return;
 // Only immutable build output. Never cache runtime requests or responses.
 event.respondWith(caches.open(CACHE).then(cache=>cache.match(url.href)).then(response=>response||fetch(request,{cache:'no-store'})));
});
