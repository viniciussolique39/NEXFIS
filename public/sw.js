const CACHE = 'nexfis-estaticos-20261121-v1';
const ASSETS = ['/style.css','/favicon.png','/icons/icon-192.png','/icons/icon-512.png','/manifest.webmanifest'];
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(()=>self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k=>k.startsWith('nexfis-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch', event => { const req=event.request; if (req.method!=='GET'||req.mode==='navigate'||new URL(req.url).pathname.startsWith('/api/')) return; if (new URL(req.url).origin!==self.location.origin) return; event.respondWith(fetch(req).catch(()=>caches.match(req))); });
