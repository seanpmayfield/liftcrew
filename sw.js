// Offline support: serve the saved copy straight away, refresh it in the background when there is signal.
const CACHE = 'barbell-math-v2';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Google Sheet calls go straight to the network
  e.respondWith(caches.open(CACHE).then(async cache => {
    const key = url.origin + url.pathname; // one saved copy per file, whatever follows the "?"
    const hit = await cache.match(key);
    const net = fetch(key, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(key, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
